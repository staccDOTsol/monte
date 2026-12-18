//! One strategy cycle, one Solana transaction.
//!
//! [`monte_execution::ExecutionVenue::send_batch`] is the point a venue that
//! can combine a cycle's requests into one on-chain transaction overrides.
//! [`SolanaBatchVenue`] does that with a SIMD-0385 Transaction V1 packet.
//! When a flash-loan account set is configured, the packet is a Marginfi
//! bracket around one inner instruction per submit.

use super::flash::{FlashLoanAccounts, FlashLoanIx, flashloan_instructions};
use super::tx::{DecodedSolanaTx, V1Instruction, encode_v1};
use ed25519_dalek::SigningKey;
use monte_core::{Side, VenueOrderId};
#[cfg(test)]
use monte_core::{InstrumentId, InternalOrderId};
use monte_execution::{
    BatchSendError, CancelOrderRequest, ExecutionError, ExecutionVenue, OrderEvent, OrderRequest,
    ReplaceOrderRequest, SubmitOrderRequest,
};
use std::collections::VecDeque;

/// Packs each [`ExecutionVenue::send_batch`] into one signed v1 transaction.
pub struct SolanaBatchVenue {
    signer: SigningKey,
    blockhash: [u8; 32],
    flash: Option<(FlashLoanAccounts, u64)>,
    last_wire: Option<Vec<u8>>,
    events: VecDeque<OrderEvent>,
}

impl SolanaBatchVenue {
    pub fn new(signer: SigningKey, blockhash: [u8; 32]) -> Self {
        Self {
            signer,
            blockhash,
            flash: None,
            last_wire: None,
            events: VecDeque::new(),
        }
    }

    /// Wrap every later batch in a Marginfi flash-loan bracket for `amount`.
    pub fn with_flashloan(mut self, accounts: FlashLoanAccounts, amount: u64) -> Self {
        self.flash = Some((accounts, amount));
        self
    }

    /// The last packet [`ExecutionVenue::send_batch`] signed.
    pub fn last_wire(&self) -> Option<&[u8]> {
        self.last_wire.as_deref()
    }
}

impl ExecutionVenue for SolanaBatchVenue {
    fn submit(&mut self, request: SubmitOrderRequest) -> Result<(), ExecutionError> {
        self.send_batch(&[OrderRequest::Submit(request)])
            .map_err(|error| error.error)
    }

    fn cancel(&mut self, _request: CancelOrderRequest) -> Result<(), ExecutionError> {
        Err(ExecutionError::new(
            "Solana batch venue has no resting orders to cancel",
        ))
    }

    fn replace(&mut self, _request: ReplaceOrderRequest) -> Result<(), ExecutionError> {
        Err(ExecutionError::new(
            "Solana batch venue has no native modify",
        ))
    }

    fn poll(&mut self) -> Vec<OrderEvent> {
        self.events.drain(..).collect()
    }

    fn send_batch(&mut self, requests: &[OrderRequest]) -> Result<(), BatchSendError> {
        let submits = submits(requests).map_err(|error| BatchSendError {
            error,
            sent_internal_order_ids: Vec::new(),
        })?;
        let payer = self.signer.verifying_key().to_bytes();
        let instructions = match &self.flash {
            Some((accounts, amount)) => {
                let inner = submits.iter().map(|(_, ix)| ix.clone()).collect();
                flashloan_instructions(payer, accounts, *amount, inner).instructions
            }
            None => submits.iter().map(|(_, ix)| ix.clone()).collect(),
        };
        let wire =
            pack(&self.signer, self.blockhash, &instructions).map_err(|error| BatchSendError {
                error,
                sent_internal_order_ids: Vec::new(),
            })?;
        let decoded = DecodedSolanaTx::decode(&wire).map_err(|error| BatchSendError {
            error: ExecutionError::new(error.to_string()),
            sent_internal_order_ids: Vec::new(),
        })?;
        let signature = bs58::encode(decoded.signatures[0]).into_string();
        self.last_wire = Some(wire);
        for (request, _) in &submits {
            self.events.push_back(OrderEvent::Accepted {
                timestamp: request.timestamp,
                internal_order_id: request.internal_order_id.clone(),
                venue_order_id: VenueOrderId::from(signature.clone()),
                transaction_hash: Some(signature.clone()),
            });
        }
        Ok(())
    }
}

fn submits(
    requests: &[OrderRequest],
) -> Result<Vec<(SubmitOrderRequest, FlashLoanIx)>, ExecutionError> {
    let mut out = Vec::with_capacity(requests.len());
    for request in requests {
        match request {
            OrderRequest::Submit(submit) => out.push((submit.clone(), order_ix(submit))),
            OrderRequest::Cancel(_) | OrderRequest::Replace(_) => {
                return Err(ExecutionError::new("Solana batch venue only packs submits"));
            }
        }
    }
    if out.is_empty() {
        return Err(ExecutionError::new("Solana batch venue got an empty cycle"));
    }
    Ok(out)
}

fn order_ix(submit: &SubmitOrderRequest) -> FlashLoanIx {
    let mut data = Vec::new();
    let instrument = submit.instrument.as_str().as_bytes();
    data.extend_from_slice(&(instrument.len() as u32).to_le_bytes());
    data.extend_from_slice(instrument);
    data.push(match submit.side {
        Side::Buy => 0,
        Side::Sell => 1,
    });
    data.extend_from_slice(&submit.price.to_le_bytes());
    data.extend_from_slice(&submit.quantity.to_le_bytes());
    FlashLoanIx {
        program: [0; 32],
        accounts: Vec::new(),
        data,
    }
}

fn pack(
    signer: &SigningKey,
    blockhash: [u8; 32],
    instructions: &[FlashLoanIx],
) -> Result<Vec<u8>, ExecutionError> {
    let payer = signer.verifying_key().to_bytes();
    let mut keys = vec![payer];
    let mut compiled = Vec::with_capacity(instructions.len());
    for instruction in instructions {
        let program_id_index = index_of(&mut keys, instruction.program);
        let mut account_indices = Vec::with_capacity(instruction.accounts.len());
        for account in &instruction.accounts {
            account_indices.push(index_of(&mut keys, *account));
        }
        compiled.push(V1Instruction {
            program_id_index,
            account_indices,
            data: instruction.data.clone(),
        });
    }
    encode_v1(signer, 0, blockhash, &keys, &[1_400_000, 50_000], &compiled)
        .map_err(|error| ExecutionError::new(error.to_string()))
}

fn index_of(keys: &mut Vec<[u8; 32]>, key: [u8; 32]) -> u8 {
    if let Some(index) = keys.iter().position(|have| *have == key) {
        return index as u8;
    }
    keys.push(key);
    (keys.len() - 1) as u8
}

/// A submit the batch tests use. The instrument is whatever the caller names.
#[cfg(test)]
fn test_submit(instrument: &str, quantity: f64) -> SubmitOrderRequest {
    SubmitOrderRequest {
        timestamp: 1_700_000_000_000_000_000,
        internal_order_id: InternalOrderId::from("Strategy:sol|Quoter:q1|buy|1"),
        actor_id: monte_core::ActorId::from("Quoter:q1"),
        instrument: InstrumentId::from(instrument),
        side: Side::Buy,
        order_type: monte_core::OrderType::Limit,
        time_in_force: monte_core::TimeInForce::Ioc,
        price: 1.0,
        quantity,
        post_only: false,
        reference_price: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::solana::AMMS;
    use crate::solana::extract_pool;

    fn signer() -> SigningKey {
        SigningKey::from_bytes(&[11u8; 32])
    }

    #[test]
    fn send_batch_packs_one_signed_v1_transaction() {
        let owner = bs58::decode(AMMS[0].program)
            .into_vec()
            .unwrap()
            .try_into()
            .unwrap();
        let mut data = vec![0u8; 256];
        data[101..133].copy_from_slice(&[4u8; 32]);
        data[181..213].copy_from_slice(&[5u8; 32]);
        let pool = extract_pool(&owner, [6; 32], &data).unwrap();

        let mut venue = SolanaBatchVenue::new(signer(), [8; 32]);
        let request = OrderRequest::Submit(test_submit(&pool.instrument, 1.5));
        ExecutionVenue::send_batch(&mut venue, &[request]).unwrap();

        let decoded = DecodedSolanaTx::decode(venue.last_wire().unwrap()).unwrap();
        assert!(decoded.is_v1);
        decoded.verify_signatures(None).unwrap();
        assert_eq!(decoded.instructions.len(), 1);
        let payload = &decoded.instructions[0].data;
        let instrument = pool.instrument.as_bytes();
        assert!(
            payload
                .windows(instrument.len())
                .any(|window| window == instrument)
        );

        let events = venue.poll();
        assert_eq!(events.len(), 1);
        match &events[0] {
            OrderEvent::Accepted {
                transaction_hash, ..
            } => {
                assert_eq!(
                    transaction_hash.as_deref(),
                    Some(bs58::encode(decoded.signatures[0]).into_string()).as_deref()
                );
            }
            other => panic!("expected an accept, got {other:?}"),
        }
    }

    #[test]
    fn send_batch_wraps_the_cycle_in_a_flashloan_bracket() {
        let accounts = FlashLoanAccounts {
            group: [1; 32],
            marginfi_account: [2; 32],
            bank: [3; 32],
            liquidity_vault: [4; 32],
            liquidity_vault_authority: [5; 32],
            token_program: [6; 32],
            user_token_account: [7; 32],
        };
        let mut venue = SolanaBatchVenue::new(signer(), [8; 32]).with_flashloan(accounts, 1_000);
        ExecutionVenue::send_batch(
            &mut venue,
            &[OrderRequest::Submit(test_submit("SOL.WHIRLPOOL.A.B", 1.0))],
        )
        .unwrap();
        let decoded = DecodedSolanaTx::decode(venue.last_wire().unwrap()).unwrap();
        decoded.verify_signatures(None).unwrap();
        assert_eq!(decoded.instructions.len(), 5);
        let start = &decoded.instructions[0].data;
        let end_index = u64::from_le_bytes(start[start.len() - 8..].try_into().unwrap());
        assert_eq!(end_index, 4);
        assert_eq!(venue.poll().len(), 1);
    }
}
