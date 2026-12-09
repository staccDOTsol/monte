//! Marginfi v2 flash-loan instruction bodies.
//!
//! The account order and the Anchor discriminators follow
//! `programs/marginfi/src/instructions/marginfi_account/flashloan.rs` in
//! marginfi-v2. The bytes are what [`super::batch::SolanaBatchVenue`] puts
//! inside the one transaction a strategy cycle sends.

use sha2::{Digest, Sha256};

/// Marginfi v2 program id, mainnet.
pub const MARGINFI_V2: &str = "MFv2hWf31Z9kbCa1snEPYctwafyhdvnV7FZnsebVacA";

/// First 8 bytes of `sha256("global:<method>")`.
pub fn anchor_discriminator(method: &str) -> [u8; 8] {
    let digest = Sha256::digest(format!("global:{method}").as_bytes());
    let mut out = [0u8; 8];
    out.copy_from_slice(&digest[..8]);
    out
}

/// Accounts a flash-loan bracket names. All of them are public addresses the
/// caller already resolved. None of them is a key.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FlashLoanAccounts {
    pub group: [u8; 32],
    pub marginfi_account: [u8; 32],
    pub bank: [u8; 32],
    pub liquidity_vault: [u8; 32],
    pub liquidity_vault_authority: [u8; 32],
    pub token_program: [u8; 32],
    pub user_token_account: [u8; 32],
}

/// One compiled instruction before it is packed into a transaction.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FlashLoanIx {
    pub program: [u8; 32],
    pub accounts: Vec<[u8; 32]>,
    pub data: Vec<u8>,
}

/// `start` → `borrow` → `inner` → `repay` → `end`.
///
/// `end_index` on the start instruction is the index of `end` in this list.
pub struct FlashLoanLeg {
    pub instructions: Vec<FlashLoanIx>,
    pub end_index: u64,
}

pub fn flashloan_instructions(
    payer: [u8; 32],
    accounts: &FlashLoanAccounts,
    amount: u64,
    inner: Vec<FlashLoanIx>,
) -> FlashLoanLeg {
    let program = decode_pubkey(MARGINFI_V2);
    let end_index = (2 + inner.len() + 1) as u64;
    let mut instructions = Vec::with_capacity(inner.len() + 4);
    instructions.push(ix_start(&program, accounts, payer, end_index));
    instructions.push(ix_borrow(&program, accounts, payer, amount));
    instructions.extend(inner);
    instructions.push(ix_repay(&program, accounts, payer, amount));
    instructions.push(ix_end(&program, accounts, payer));
    debug_assert_eq!(instructions.len() as u64 - 1, end_index);
    FlashLoanLeg {
        instructions,
        end_index,
    }
}

fn decode_pubkey(text: &str) -> [u8; 32] {
    bs58::decode(text)
        .into_vec()
        .expect("marginfi program id")
        .try_into()
        .expect("32 bytes")
}

fn ix_start(
    program: &[u8; 32],
    accounts: &FlashLoanAccounts,
    payer: [u8; 32],
    end_index: u64,
) -> FlashLoanIx {
    let mut data = anchor_discriminator("lending_account_start_flashloan").to_vec();
    data.extend_from_slice(&end_index.to_le_bytes());
    FlashLoanIx {
        program: *program,
        accounts: vec![accounts.marginfi_account, payer],
        data,
    }
}

fn ix_borrow(
    program: &[u8; 32],
    accounts: &FlashLoanAccounts,
    payer: [u8; 32],
    amount: u64,
) -> FlashLoanIx {
    let mut data = anchor_discriminator("lending_account_borrow").to_vec();
    data.extend_from_slice(&amount.to_le_bytes());
    FlashLoanIx {
        program: *program,
        accounts: vec![
            accounts.group,
            accounts.marginfi_account,
            payer,
            accounts.bank,
            accounts.user_token_account,
            accounts.liquidity_vault_authority,
            accounts.liquidity_vault,
            accounts.token_program,
        ],
        data,
    }
}

fn ix_repay(
    program: &[u8; 32],
    accounts: &FlashLoanAccounts,
    payer: [u8; 32],
    amount: u64,
) -> FlashLoanIx {
    let mut data = anchor_discriminator("lending_account_repay").to_vec();
    data.extend_from_slice(&amount.to_le_bytes());
    data.push(0);
    FlashLoanIx {
        program: *program,
        accounts: vec![
            accounts.group,
            accounts.marginfi_account,
            payer,
            accounts.bank,
            accounts.user_token_account,
            accounts.liquidity_vault,
            accounts.token_program,
        ],
        data,
    }
}

fn ix_end(program: &[u8; 32], accounts: &FlashLoanAccounts, payer: [u8; 32]) -> FlashLoanIx {
    FlashLoanIx {
        program: *program,
        accounts: vec![accounts.marginfi_account, payer],
        data: anchor_discriminator("lending_account_end_flashloan").to_vec(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn start_discriminator_is_the_anchor_prefix() {
        // sha256("global:lending_account_start_flashloan")[..8]
        assert_eq!(
            anchor_discriminator("lending_account_start_flashloan"),
            [0x0e, 0x83, 0x21, 0xdc, 0x51, 0xba, 0xb4, 0x6b]
        );
    }

    #[test]
    fn the_start_instruction_names_the_end_instruction() {
        let accounts = FlashLoanAccounts {
            group: [1; 32],
            marginfi_account: [2; 32],
            bank: [3; 32],
            liquidity_vault: [4; 32],
            liquidity_vault_authority: [5; 32],
            token_program: [6; 32],
            user_token_account: [7; 32],
        };
        let inner = vec![FlashLoanIx {
            program: [8; 32],
            accounts: vec![[9; 32]],
            data: vec![1, 2, 3],
        }];
        let leg = flashloan_instructions([10; 32], &accounts, 1_000, inner);
        assert_eq!(leg.instructions.len(), 5);
        assert_eq!(leg.end_index, 4);
        let tail = &leg.instructions[0].data[leg.instructions[0].data.len() - 8..];
        assert_eq!(u64::from_le_bytes(tail.try_into().unwrap()), 4);
        assert_eq!(leg.instructions[2].data, vec![1, 2, 3]);
    }
}
