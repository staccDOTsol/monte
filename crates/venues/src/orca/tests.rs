use super::{
    IncreaseLiquidityV2, InitializeDynamicTickArray, InitializePoolV2,
    OpenPositionWithTokenExtensions, POSITION_DISCRIMINATOR, WHIRLPOOL_DISCRIMINATOR,
    WHIRLPOOL_PROGRAM, amounts_from_liquidity, decode_position, decode_whirlpool,
    increase_liquidity_v2, initialize_dynamic_tick_array, initialize_pool_v2,
    open_position_with_token_extensions, sqrt_price_from_tick_index,
};

fn pubkey(byte: u8) -> [u8; 32] {
    let mut out = [0u8; 32];
    out[0] = byte;
    out
}

#[test]
fn tick_zero_is_one_in_q64() {
    assert_eq!(sqrt_price_from_tick_index(0).unwrap(), 1u128 << 64);
    assert_eq!(
        sqrt_price_from_tick_index(1).unwrap(),
        18_447_666_387_855_959_850
    );
    assert_eq!(
        sqrt_price_from_tick_index(-1).unwrap(),
        18_445_821_805_675_392_311
    );
    assert_eq!(
        sqrt_price_from_tick_index(256).unwrap(),
        18_684_368_066_214_940_582
    );
    assert_eq!(
        sqrt_price_from_tick_index(-256).unwrap(),
        18_212_142_134_806_087_854
    );
    assert!(sqrt_price_from_tick_index(443_637).is_err());
}

#[test]
fn symmetric_range_around_zero_splits_liquidity() {
    let sqrt = sqrt_price_from_tick_index(0).unwrap();
    let amounts = amounts_from_liquidity(sqrt, 0, -100, 100, 1_000_000_000).unwrap();
    assert_eq!(amounts.amount_a, 4_987_272);
    assert_eq!(amounts.amount_b, 4_987_272);
    let below = amounts_from_liquidity(sqrt, -200, -100, 100, 1_000_000_000).unwrap();
    assert_eq!(below.amount_a, 9_999_541);
    assert_eq!(below.amount_b, 0);
    let above = amounts_from_liquidity(sqrt, 200, -100, 100, 1_000_000_000).unwrap();
    assert_eq!(above.amount_a, 0);
    assert_eq!(above.amount_b, 9_999_541);
    assert!(amounts_from_liquidity(sqrt, 0, 10, 10, 1).is_err());
}

#[test]
fn whirlpool_and_position_round_trip_the_documented_offsets() {
    let mut pool = vec![0u8; 213];
    pool[..8].copy_from_slice(&WHIRLPOOL_DISCRIMINATOR);
    pool[41..43].copy_from_slice(&64u16.to_le_bytes());
    pool[45..47].copy_from_slice(&3000u16.to_le_bytes());
    pool[49..65].copy_from_slice(&9u128.to_le_bytes());
    pool[65..81].copy_from_slice(&(1u128 << 64).to_le_bytes());
    pool[81..85].copy_from_slice(&7i32.to_le_bytes());
    pool[101..133].copy_from_slice(&pubkey(1));
    pool[181..213].copy_from_slice(&pubkey(2));
    let decoded = decode_whirlpool(&pool).unwrap();
    assert_eq!(decoded.tick_spacing, 64);
    assert_eq!(decoded.fee_rate, 3000);
    assert_eq!(decoded.liquidity, 9);
    assert_eq!(decoded.sqrt_price_x64, 1u128 << 64);
    assert_eq!(decoded.tick_current_index, 7);
    assert_eq!(decoded.token_mint_a, pubkey(1));
    assert_eq!(decoded.token_mint_b, pubkey(2));

    let mut position = vec![0u8; 96];
    position[..8].copy_from_slice(&POSITION_DISCRIMINATOR);
    position[8..40].copy_from_slice(&pubkey(3));
    let liquidity = (1u128 << 64) + 5;
    position[72..88].copy_from_slice(&liquidity.to_le_bytes());
    position[88..92].copy_from_slice(&(-128i32).to_le_bytes());
    position[92..96].copy_from_slice(&128i32.to_le_bytes());
    let decoded = decode_position(&position).unwrap();
    assert_eq!(decoded.whirlpool, pubkey(3));
    assert_eq!(decoded.liquidity, liquidity);
    assert_eq!(decoded.tick_lower_index, -128);
    assert_eq!(decoded.tick_upper_index, 128);
    assert!(decode_whirlpool(&[0u8; 8]).is_err());
}

#[test]
fn instruction_payloads_keep_anchor_discriminators() {
    let pool = initialize_pool_v2(InitializePoolV2 {
        config: pubkey(1),
        token_mint_a: pubkey(2),
        token_mint_b: pubkey(3),
        token_badge_a: pubkey(4),
        token_badge_b: pubkey(5),
        funder: pubkey(6),
        whirlpool: pubkey(7),
        token_vault_a: pubkey(8),
        token_vault_b: pubkey(9),
        fee_tier: pubkey(10),
        token_program_a: pubkey(11),
        token_program_b: pubkey(12),
        tick_spacing: 128,
        initial_sqrt_price_x64: 1u128 << 64,
    });
    assert_eq!(pool.program_id, WHIRLPOOL_PROGRAM);
    assert_eq!(pool.accounts.len(), 14);
    assert_eq!(&pool.data[..8], &[207, 45, 87, 242, 27, 63, 204, 67]);
    assert_eq!(
        u16::from_le_bytes(pool.data[8..10].try_into().unwrap()),
        128
    );
    assert!(pool.accounts[5].is_signer && pool.accounts[5].is_writable);

    let ticks = initialize_dynamic_tick_array(InitializeDynamicTickArray {
        whirlpool: pubkey(1),
        funder: pubkey(2),
        tick_array: pubkey(3),
        start_tick: -11264,
    });
    assert_eq!(&ticks.data[..8], &[41, 33, 165, 200, 120, 231, 142, 50]);
    assert_eq!(
        i32::from_le_bytes(ticks.data[8..12].try_into().unwrap()),
        -11264
    );
    assert_eq!(ticks.data[12], 1);

    let open = open_position_with_token_extensions(OpenPositionWithTokenExtensions {
        funder: pubkey(1),
        owner: pubkey(2),
        position: pubkey(3),
        position_mint: pubkey(4),
        position_token_account: pubkey(5),
        whirlpool: pubkey(6),
        tick_lower: -256,
        tick_upper: 256,
        with_token_metadata: false,
    });
    assert_eq!(&open.data[..8], &[212, 47, 95, 92, 114, 102, 131, 250]);
    assert_eq!(open.data.last().copied(), Some(0));
    assert_eq!(open.accounts.len(), 10);

    let add = increase_liquidity_v2(IncreaseLiquidityV2 {
        whirlpool: pubkey(1),
        token_program_a: pubkey(2),
        token_program_b: pubkey(3),
        position_authority: pubkey(4),
        position: pubkey(5),
        position_token_account: pubkey(6),
        token_mint_a: pubkey(7),
        token_mint_b: pubkey(8),
        token_owner_account_a: pubkey(9),
        token_owner_account_b: pubkey(10),
        token_vault_a: pubkey(11),
        token_vault_b: pubkey(12),
        tick_array_lower: pubkey(13),
        tick_array_upper: pubkey(14),
        liquidity_amount: 42,
        token_max_a: 7,
        token_max_b: 8,
    });
    assert_eq!(&add.data[..8], &[133, 29, 89, 223, 69, 238, 176, 10]);
    assert_eq!(add.accounts.len(), 15);
    assert_eq!(add.data.last().copied(), Some(0));
    assert_eq!(u128::from_le_bytes(add.data[8..24].try_into().unwrap()), 42);
}

#[test]
fn increase_liquidity_packs_through_the_execution_backend() {
    let authority = pubkey(4);
    let add = increase_liquidity_v2(IncreaseLiquidityV2 {
        whirlpool: pubkey(1),
        token_program_a: pubkey(2),
        token_program_b: pubkey(3),
        position_authority: authority,
        position: pubkey(5),
        position_token_account: pubkey(6),
        token_mint_a: pubkey(7),
        token_mint_b: pubkey(8),
        token_owner_account_a: pubkey(9),
        token_owner_account_b: pubkey(10),
        token_vault_a: pubkey(11),
        token_vault_b: pubkey(12),
        tick_array_lower: pubkey(13),
        tick_array_upper: pubkey(14),
        liquidity_amount: 42,
        token_max_a: 7,
        token_max_b: 8,
    });
    let instruction = monte_execution::solana_v1::Instruction {
        program_id: add.program_id,
        accounts: add
            .accounts
            .iter()
            .map(|account| monte_execution::solana_v1::AccountMeta {
                pubkey: account.pubkey,
                is_signer: account.is_signer,
                is_writable: account.is_writable,
            })
            .collect(),
        data: add.data,
    };
    let packed = monte_execution::solana_v1::pack_unsigned_batch(
        authority,
        [0u8; 32],
        &[instruction],
        4_096,
    )
    .unwrap();
    assert_eq!(packed.transactions.len(), 1);
    assert_eq!(packed.total_instructions, 1);
    assert_eq!(
        packed.transactions[0].unsigned_tx[0],
        monte_execution::solana_v1::VERSION_PREFIX
    );
    assert_eq!(packed.transactions[0].ordered_addresses[0], authority);
}
