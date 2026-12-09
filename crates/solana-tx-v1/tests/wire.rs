use monte_solana_tx_v1::{
    AccountMeta, Address, CFG_CU_LIMIT, CFG_LOADED_ACCOUNTS_DATA_SIZE, CFG_PRIORITY_FEE,
    COMPUTE_BUDGET_PROGRAM_ID, DEFAULT_LOADED_ACCOUNTS_DATA_SIZE_LIMIT, EncodeParams, Instruction,
    TransactionConfig, VERSION_PREFIX, address_from_base58, build_unsigned_transaction_v1,
    encode_base58, inspect_transaction_v1_wire, pack_instructions_v1,
};

fn address(byte: u8) -> Address {
    let mut out = [0u8; 32];
    out[0] = byte;
    out
}

fn cu_limit(limit: u32) -> Instruction {
    let mut data = vec![2];
    data.extend_from_slice(&limit.to_le_bytes());
    Instruction {
        program_id: COMPUTE_BUDGET_PROGRAM_ID,
        accounts: Vec::new(),
        data,
    }
}

fn price(micro_lamports: u64) -> Instruction {
    let mut data = vec![3];
    data.extend_from_slice(&micro_lamports.to_le_bytes());
    Instruction {
        program_id: COMPUTE_BUDGET_PROGRAM_ID,
        accounts: Vec::new(),
        data,
    }
}

#[test]
fn system_program_is_thirty_two_zero_bytes() {
    let decoded = address_from_base58("11111111111111111111111111111111").unwrap();
    assert_eq!(decoded, [0u8; 32]);
    assert_eq!(
        encode_base58(&[0u8; 32]),
        "11111111111111111111111111111111"
    );
    assert_eq!(
        address_from_base58("ComputeBudget111111111111111111111111111111").unwrap(),
        COMPUTE_BUDGET_PROGRAM_ID
    );
}

#[test]
fn folds_compute_budget_and_appends_zero_signatures() {
    let fee_payer = address(1);
    let program = address(2);
    let writable = address(3);
    let memo = Instruction {
        program_id: program,
        accounts: vec![AccountMeta {
            pubkey: writable,
            is_signer: false,
            is_writable: true,
        }],
        data: vec![9, 9],
    };
    let instructions = vec![cu_limit(400_000), price(1_000), memo];
    let built = build_unsigned_transaction_v1(EncodeParams {
        fee_payer,
        recent_blockhash: [0u8; 32],
        instructions: &instructions,
        config: TransactionConfig::default(),
        absorb_compute_budget: true,
        enforce_limit: true,
    })
    .unwrap();

    assert_eq!(built.unsigned_tx[0], VERSION_PREFIX);
    assert_eq!(built.num_signers, 1);
    assert_eq!(built.num_instructions, 1);
    assert_eq!(built.folded_compute_budget_count, 2);
    assert_eq!(
        built.config_mask,
        CFG_PRIORITY_FEE | CFG_CU_LIMIT | CFG_LOADED_ACCOUNTS_DATA_SIZE
    );
    assert_eq!(built.ordered_addresses[0], fee_payer);
    assert_eq!(built.ordered_addresses[1], writable);
    assert_eq!(built.ordered_addresses[2], program);
    assert!(built.unsigned_tx.ends_with(&[0u8; 64]));
    assert_eq!(built.unsigned_tx.len(), built.message.len() + 64);

    let inspected = inspect_transaction_v1_wire(&built.unsigned_tx);
    assert!(inspected.ok);
    assert_eq!(inspected.fee_payer, Some(fee_payer));
    assert_eq!(inspected.num_instructions, 1);
    assert_eq!(inspected.config_mask, built.config_mask);

    let loaded = u32::from_le_bytes(
        built.message[42 + 32 * 3 + 8 + 4..][..4]
            .try_into()
            .unwrap(),
    );
    assert_eq!(loaded, DEFAULT_LOADED_ACCOUNTS_DATA_SIZE_LIMIT);
    // Byte-for-byte with sdk/src/tx/v1.ts buildUnsignedTransactionV1 on these inputs.
    let expected = "810100010f000000000000000000000000000000000000000000000000000000000000000000000001030100000000000000000000000000000000000000000000000000000000000000030000000000000000000000000000000000000000000000000000000000000002000000000000000000000000000000000000000000000000000000000000009001000000000000801a0600000000040201020001090900000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000";
    assert_eq!(hex(built.unsigned_tx.as_slice()), expected);
}

fn hex(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push(ALPHABET[(byte >> 4) as usize] as char);
        out.push(ALPHABET[(byte & 0x0f) as usize] as char);
    }
    out
}

#[test]
fn rejects_a_heap_outside_the_simd_range() {
    let fee_payer = address(1);
    let err = build_unsigned_transaction_v1(EncodeParams {
        fee_payer,
        recent_blockhash: [0u8; 32],
        instructions: &[],
        config: TransactionConfig {
            heap_size: Some(1_000),
            ..TransactionConfig::default()
        },
        absorb_compute_budget: true,
        enforce_limit: true,
    });
    assert!(err.is_err());
}

#[test]
fn packs_two_transactions_when_the_ceiling_is_tight() {
    let fee_payer = address(1);
    let mut instructions = Vec::new();
    for index in 0..3u8 {
        instructions.push(Instruction {
            program_id: address(9),
            accounts: vec![AccountMeta {
                pubkey: address(20 + index),
                is_signer: false,
                is_writable: true,
            }],
            data: vec![index; 200],
        });
    }
    let packed = pack_instructions_v1(
        fee_payer,
        [0u8; 32],
        &instructions,
        &TransactionConfig::default(),
        500,
    )
    .unwrap();
    assert!(packed.transactions.len() > 1);
    assert_eq!(packed.total_instructions, 3);
    assert!(
        packed
            .transactions
            .iter()
            .all(|tx| tx.unsigned_tx.len() <= 500)
    );
}
