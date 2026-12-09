//! Borrow and repay inside one transaction v1 message.
//!
//! Ordering follows the 2026-10-30 atomic flash-loan playbook in
//! `~/perps/birth-image/playbooks/atomic-flashloans.md`: Kamino refresh, one
//! Kamino borrow, optional Jupiter Lend borrow, the body, Jupiter payback,
//! then Kamino repay. A second Kamino borrow is rejected. Kamino's repay
//! argument is the original principal; the fee is recorded separately.
//! `klend_flash_fee` uses scale 2^60, half-up rounding, a one-unit minimum
//! when the rate is nonzero, and `u64::MAX` as disabled. A zero scale factor
//! is the 0% fee path: repayment due equals principal.
//!
//! Marginfi's origination formula lived in `mfi-isolated.mjs`, which was not
//! in the export. The isolated composer therefore accepts only equal borrow
//! and repay amounts.

use crate::tx_v1::{SolAccount, SolInstruction, TxError, V1Config, V1Message, decode_v1};

/// Compute Budget program. Version 1 carries the budget in the message config,
/// so a legacy ComputeBudget instruction is rejected by the composer.
pub const COMPUTE_BUDGET_PROGRAM: [u8; 32] = [
    3, 6, 70, 111, 229, 33, 23, 50, 255, 236, 173, 186, 114, 195, 155, 231, 188, 140, 229, 187,
    197, 247, 18, 107, 44, 67, 155, 58, 64, 0, 0, 0,
];

pub const FLASH_MAX_COMPUTE_UNITS: u32 = 1_400_000;
pub const KLEND_FEE_DISABLED: u64 = u64::MAX;
const FEE_SCALE: u128 = 1 << 60;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FlashError {
    Tx(TxError),
    ZeroPrincipal,
    FeeDisabled,
    FeeOverflow,
    FeeNotZero,
    TwoKaminoBorrows,
    MissingRepay,
    UnexpectedRepay,
    Order,
    RepayPrincipal,
    JupiterFee,
    ComputeBudgetInstruction,
    ComputeLimit,
    Empty,
    MarginfiPair,
}

impl From<TxError> for FlashError {
    fn from(error: TxError) -> Self {
        Self::Tx(error)
    }
}

/// Kamino flash-loan fee in raw token units.
pub fn klend_flash_fee(amount: u64, fee_sf: u64) -> Result<u64, FlashError> {
    if amount == 0 {
        return Err(FlashError::ZeroPrincipal);
    }
    if fee_sf == KLEND_FEE_DISABLED {
        return Err(FlashError::FeeDisabled);
    }
    if fee_sf == 0 {
        return Ok(0);
    }
    let product = u128::from(amount) * u128::from(fee_sf);
    let rounded = (product + FEE_SCALE / 2) / FEE_SCALE;
    if rounded == 0 {
        return Ok(1);
    }
    u64::try_from(rounded).map_err(|_| FlashError::FeeOverflow)
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ProvidedIx {
    pub program: [u8; 32],
    pub accounts: Vec<SolAccount>,
    pub data: Vec<u8>,
}

impl ProvidedIx {
    fn sol(&self) -> SolInstruction {
        SolInstruction {
            program: self.program,
            accounts: self.accounts.clone(),
            data: self.data.clone(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SplitPiece {
    Setup(ProvidedIx),
    KaminoRefresh(ProvidedIx),
    KaminoBorrow {
        principal: u64,
        fee_sf: u64,
        ix: ProvidedIx,
    },
    JupiterBorrow {
        principal: u64,
        fee_amount: u64,
        ix: ProvidedIx,
    },
    Body(ProvidedIx),
    JupiterRepay(ProvidedIx),
    KaminoRepay {
        principal: u64,
        ix: ProvidedIx,
    },
    Cleanup(ProvidedIx),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SplitFlashPlan {
    pub message: V1Message,
    pub wire: Vec<u8>,
    pub kamino_borrow_index: Option<u8>,
    pub kamino_fee: u64,
    pub kamino_repay_argument: u64,
    pub kamino_repayment_due: u64,
    pub jupiter_fee: u64,
    pub jupiter_repayment_due: u64,
}

fn phase(piece: &SplitPiece) -> u8 {
    match piece {
        SplitPiece::Setup(_) => 0,
        SplitPiece::KaminoRefresh(_) => 1,
        SplitPiece::KaminoBorrow { .. } => 2,
        SplitPiece::JupiterBorrow { .. } => 3,
        SplitPiece::Body(_) => 4,
        SplitPiece::JupiterRepay(_) => 5,
        SplitPiece::KaminoRepay { .. } => 6,
        SplitPiece::Cleanup(_) => 7,
    }
}

fn require_config(config: &V1Config) -> Result<(), FlashError> {
    match config.compute_unit_limit {
        Some(limit) if (1..=FLASH_MAX_COMPUTE_UNITS).contains(&limit) => Ok(()),
        _ => Err(FlashError::ComputeLimit),
    }
}

fn reject_budget(ix: &ProvidedIx) -> Result<(), FlashError> {
    if ix.program == COMPUTE_BUDGET_PROGRAM {
        Err(FlashError::ComputeBudgetInstruction)
    } else {
        Ok(())
    }
}

pub fn compose_split_flash(
    fee_payer: [u8; 32],
    pieces: &[SplitPiece],
    lifetime: [u8; 32],
    config: V1Config,
    zero_fee_only: bool,
) -> Result<SplitFlashPlan, FlashError> {
    require_config(&config)?;
    if pieces.is_empty() {
        return Err(FlashError::Empty);
    }
    let mut last = 0u8;
    let mut kamino_borrows = 0u8;
    let mut jupiter_borrows = 0u8;
    let mut kamino_repays = 0u8;
    let mut jupiter_repays = 0u8;
    let mut kamino_principal = 0u64;
    let mut kamino_fee_sf = 0u64;
    let mut jupiter_principal = 0u64;
    let mut jupiter_fee = 0u64;
    let mut kamino_borrow_index = None;
    for (index, piece) in pieces.iter().enumerate() {
        let step = phase(piece);
        if step < last {
            return Err(FlashError::Order);
        }
        last = step;
        let ix = match piece {
            SplitPiece::Setup(ix)
            | SplitPiece::KaminoRefresh(ix)
            | SplitPiece::Body(ix)
            | SplitPiece::JupiterRepay(ix)
            | SplitPiece::Cleanup(ix) => ix,
            SplitPiece::KaminoBorrow { ix, .. }
            | SplitPiece::JupiterBorrow { ix, .. }
            | SplitPiece::KaminoRepay { ix, .. } => ix,
        };
        reject_budget(ix)?;
        match piece {
            SplitPiece::KaminoBorrow {
                principal, fee_sf, ..
            } => {
                kamino_borrows += 1;
                if kamino_borrows > 1 {
                    return Err(FlashError::TwoKaminoBorrows);
                }
                kamino_principal = *principal;
                kamino_fee_sf = *fee_sf;
                kamino_borrow_index = Some(u8::try_from(index).map_err(|_| FlashError::Order)?);
            }
            SplitPiece::JupiterBorrow {
                principal,
                fee_amount,
                ..
            } => {
                jupiter_borrows += 1;
                if jupiter_borrows > 1 {
                    return Err(FlashError::Order);
                }
                jupiter_principal = *principal;
                jupiter_fee = *fee_amount;
            }
            SplitPiece::KaminoRepay { principal, .. } => {
                kamino_repays += 1;
                if *principal != kamino_principal {
                    return Err(FlashError::RepayPrincipal);
                }
            }
            SplitPiece::JupiterRepay(_) => jupiter_repays += 1,
            SplitPiece::KaminoRefresh(_) if kamino_borrows > 0 => return Err(FlashError::Order),
            _ => {}
        }
    }
    if kamino_borrows == 0 && jupiter_borrows == 0 {
        return Err(FlashError::Empty);
    }
    if kamino_borrows != kamino_repays {
        return Err(if kamino_borrows > kamino_repays {
            FlashError::MissingRepay
        } else {
            FlashError::UnexpectedRepay
        });
    }
    if jupiter_borrows != jupiter_repays {
        return Err(if jupiter_borrows > jupiter_repays {
            FlashError::MissingRepay
        } else {
            FlashError::UnexpectedRepay
        });
    }
    let kamino_fee = if kamino_borrows == 1 {
        klend_flash_fee(kamino_principal, kamino_fee_sf)?
    } else {
        0
    };
    if zero_fee_only && (kamino_fee != 0 || jupiter_fee != 0) {
        return Err(FlashError::FeeNotZero);
    }
    if jupiter_borrows == 1 && jupiter_principal == 0 {
        return Err(FlashError::ZeroPrincipal);
    }
    let kamino_repayment_due = kamino_principal
        .checked_add(kamino_fee)
        .ok_or(FlashError::FeeOverflow)?;
    let jupiter_repayment_due = jupiter_principal
        .checked_add(jupiter_fee)
        .ok_or(FlashError::FeeOverflow)?;
    let instructions: Vec<_> = pieces
        .iter()
        .map(|piece| match piece {
            SplitPiece::Setup(ix)
            | SplitPiece::KaminoRefresh(ix)
            | SplitPiece::Body(ix)
            | SplitPiece::JupiterRepay(ix)
            | SplitPiece::Cleanup(ix) => ix.sol(),
            SplitPiece::KaminoBorrow { ix, .. }
            | SplitPiece::JupiterBorrow { ix, .. }
            | SplitPiece::KaminoRepay { ix, .. } => ix.sol(),
        })
        .collect();
    let message = V1Message::from_instructions(fee_payer, &instructions, lifetime, config)?;
    let placeholders = vec![[0u8; 64]; message.num_required_signatures as usize];
    let wire = message.clone().compile(&placeholders)?;
    decode_v1(&wire)?;
    Ok(SplitFlashPlan {
        message,
        wire,
        kamino_borrow_index,
        kamino_fee,
        kamino_repay_argument: kamino_principal,
        kamino_repayment_due,
        jupiter_fee,
        jupiter_repayment_due,
    })
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum IsolatedPiece {
    Setup(ProvidedIx),
    Initialize(ProvidedIx),
    Start(ProvidedIx),
    Borrow { amount: u64, ix: ProvidedIx },
    Body(ProvidedIx),
    Repay { amount: u64, ix: ProvidedIx },
    End(ProvidedIx),
    Close(ProvidedIx),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct IsolatedFlashPlan {
    pub message: V1Message,
    pub wire: Vec<u8>,
    pub start_index: u8,
    pub end_index: u8,
    pub borrows: Vec<u64>,
}

fn isolated_phase(piece: &IsolatedPiece) -> u8 {
    match piece {
        IsolatedPiece::Setup(_) => 0,
        IsolatedPiece::Initialize(_) => 1,
        IsolatedPiece::Start(_) => 2,
        IsolatedPiece::Borrow { .. } => 3,
        IsolatedPiece::Body(_) => 4,
        IsolatedPiece::Repay { .. } => 5,
        IsolatedPiece::End(_) => 6,
        IsolatedPiece::Close(_) => 7,
    }
}

/// Marginfi isolated flash: setup, initialize, start, borrows, body, repays,
/// end, close. Borrow and repay amounts must match in order. That is the 0%
/// path available without the missing origination formula.
pub fn compose_isolated_flash(
    fee_payer: [u8; 32],
    pieces: &[IsolatedPiece],
    lifetime: [u8; 32],
    config: V1Config,
) -> Result<IsolatedFlashPlan, FlashError> {
    require_config(&config)?;
    let mut last = 0u8;
    let mut counts = [0u8; 8];
    let mut borrows = Vec::new();
    let mut repays = Vec::new();
    let mut start_index = None;
    let mut end_index = None;
    for (index, piece) in pieces.iter().enumerate() {
        let step = isolated_phase(piece);
        if step < last {
            return Err(FlashError::Order);
        }
        last = step;
        counts[step as usize] = counts[step as usize].saturating_add(1);
        let ix = match piece {
            IsolatedPiece::Setup(ix)
            | IsolatedPiece::Initialize(ix)
            | IsolatedPiece::Start(ix)
            | IsolatedPiece::Body(ix)
            | IsolatedPiece::End(ix)
            | IsolatedPiece::Close(ix) => ix,
            IsolatedPiece::Borrow { ix, .. } | IsolatedPiece::Repay { ix, .. } => ix,
        };
        reject_budget(ix)?;
        match piece {
            IsolatedPiece::Start(_) => {
                start_index = Some(u8::try_from(index).map_err(|_| FlashError::Order)?);
            }
            IsolatedPiece::End(_) => {
                end_index = Some(u8::try_from(index).map_err(|_| FlashError::Order)?);
            }
            IsolatedPiece::Borrow { amount, .. } => {
                if *amount == 0 {
                    return Err(FlashError::ZeroPrincipal);
                }
                borrows.push(*amount);
            }
            IsolatedPiece::Repay { amount, .. } => repays.push(*amount),
            _ => {}
        }
    }
    if counts[1] != 1 || counts[2] != 1 || counts[6] != 1 || counts[7] != 1 || borrows.is_empty() {
        return Err(FlashError::MarginfiPair);
    }
    if borrows != repays {
        return Err(FlashError::MarginfiPair);
    }
    let instructions: Vec<_> = pieces
        .iter()
        .map(|piece| match piece {
            IsolatedPiece::Setup(ix)
            | IsolatedPiece::Initialize(ix)
            | IsolatedPiece::Start(ix)
            | IsolatedPiece::Body(ix)
            | IsolatedPiece::End(ix)
            | IsolatedPiece::Close(ix) => ix.sol(),
            IsolatedPiece::Borrow { ix, .. } | IsolatedPiece::Repay { ix, .. } => ix.sol(),
        })
        .collect();
    let message = V1Message::from_instructions(fee_payer, &instructions, lifetime, config)?;
    let placeholders = vec![[0u8; 64]; message.num_required_signatures as usize];
    let wire = message.clone().compile(&placeholders)?;
    decode_v1(&wire)?;
    Ok(IsolatedFlashPlan {
        message,
        wire,
        start_index: start_index.unwrap(),
        end_index: end_index.unwrap(),
        borrows,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ix(byte: u8) -> ProvidedIx {
        ProvidedIx {
            program: [byte; 32],
            accounts: vec![],
            data: vec![byte],
        }
    }

    fn config() -> V1Config {
        V1Config {
            compute_unit_limit: Some(1_400_000),
            ..V1Config::default()
        }
    }

    #[test]
    fn zero_scale_is_a_zero_fee_and_nonzero_rounds_half_up() {
        assert_eq!(klend_flash_fee(1_000_000, 0).unwrap(), 0);
        assert_eq!(
            klend_flash_fee(1, KLEND_FEE_DISABLED),
            Err(FlashError::FeeDisabled)
        );
        assert_eq!(klend_flash_fee(1_000, 1 << 58).unwrap(), 250);
        assert_eq!(klend_flash_fee(1, 1).unwrap(), 1);
        assert_eq!(klend_flash_fee(0, 0), Err(FlashError::ZeroPrincipal));
    }

    #[test]
    fn zero_fee_kamino_and_jupiter_share_one_v1_message() {
        let payer = [3u8; 32];
        let plan = compose_split_flash(
            payer,
            &[
                SplitPiece::KaminoRefresh(ix(10)),
                SplitPiece::KaminoBorrow {
                    principal: 5_000,
                    fee_sf: 0,
                    ix: ix(11),
                },
                SplitPiece::JupiterBorrow {
                    principal: 7_000,
                    fee_amount: 0,
                    ix: ix(12),
                },
                SplitPiece::Body(ix(13)),
                SplitPiece::JupiterRepay(ix(14)),
                SplitPiece::KaminoRepay {
                    principal: 5_000,
                    ix: ix(15),
                },
            ],
            [4u8; 32],
            config(),
            true,
        )
        .unwrap();
        assert_eq!(plan.kamino_fee, 0);
        assert_eq!(plan.kamino_repayment_due, 5_000);
        assert_eq!(plan.kamino_repay_argument, 5_000);
        assert_eq!(plan.jupiter_repayment_due, 7_000);
        assert_eq!(plan.kamino_borrow_index, Some(1));
        assert_eq!(plan.wire[0], 129);
        let decoded = decode_v1(&plan.wire).unwrap();
        assert_eq!(decoded.message.instructions.len(), 6);
        assert_eq!(decoded.message.instructions[1].data, vec![11]);
        assert_eq!(decoded.message.instructions[5].data, vec![15]);
    }

    #[test]
    fn a_second_kamino_borrow_and_a_missing_repay_are_rejected() {
        let payer = [3u8; 32];
        let borrow = SplitPiece::KaminoBorrow {
            principal: 5,
            fee_sf: 0,
            ix: ix(1),
        };
        let err = compose_split_flash(
            payer,
            &[
                borrow.clone(),
                SplitPiece::KaminoBorrow {
                    principal: 6,
                    fee_sf: 0,
                    ix: ix(2),
                },
                SplitPiece::KaminoRepay {
                    principal: 5,
                    ix: ix(3),
                },
            ],
            [0u8; 32],
            config(),
            true,
        );
        assert_eq!(err.unwrap_err(), FlashError::TwoKaminoBorrows);
        let err = compose_split_flash(
            payer,
            &[borrow, SplitPiece::Body(ix(9))],
            [0u8; 32],
            config(),
            true,
        );
        assert_eq!(err.unwrap_err(), FlashError::MissingRepay);
        let budget = ProvidedIx {
            program: COMPUTE_BUDGET_PROGRAM,
            accounts: vec![],
            data: vec![2],
        };
        let err = compose_split_flash(
            payer,
            &[
                SplitPiece::Setup(budget),
                SplitPiece::KaminoBorrow {
                    principal: 5,
                    fee_sf: 0,
                    ix: ix(1),
                },
                SplitPiece::KaminoRepay {
                    principal: 5,
                    ix: ix(2),
                },
            ],
            [0u8; 32],
            config(),
            true,
        );
        assert_eq!(err.unwrap_err(), FlashError::ComputeBudgetInstruction);
    }

    #[test]
    fn marginfi_zero_fee_order_records_the_end_index() {
        let payer = [8u8; 32];
        let plan = compose_isolated_flash(
            payer,
            &[
                IsolatedPiece::Initialize(ix(1)),
                IsolatedPiece::Start(ix(2)),
                IsolatedPiece::Borrow {
                    amount: 10,
                    ix: ix(3),
                },
                IsolatedPiece::Borrow {
                    amount: 20,
                    ix: ix(4),
                },
                IsolatedPiece::Body(ix(5)),
                IsolatedPiece::Repay {
                    amount: 10,
                    ix: ix(6),
                },
                IsolatedPiece::Repay {
                    amount: 20,
                    ix: ix(7),
                },
                IsolatedPiece::End(ix(8)),
                IsolatedPiece::Close(ix(9)),
            ],
            [1u8; 32],
            config(),
        )
        .unwrap();
        assert_eq!(plan.borrows, vec![10, 20]);
        assert_eq!(plan.start_index, 1);
        assert_eq!(plan.end_index, 7);
        assert_eq!(plan.wire[0], 129);
        assert!(
            compose_isolated_flash(
                payer,
                &[
                    IsolatedPiece::Initialize(ix(1)),
                    IsolatedPiece::Start(ix(2)),
                    IsolatedPiece::Borrow {
                        amount: 10,
                        ix: ix(3)
                    },
                    IsolatedPiece::Repay {
                        amount: 11,
                        ix: ix(4)
                    },
                    IsolatedPiece::End(ix(5)),
                    IsolatedPiece::Close(ix(6)),
                ],
                [1u8; 32],
                config(),
            )
            .is_err()
        );
    }
}
