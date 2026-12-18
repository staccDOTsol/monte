//! Whirlpool instruction payloads.
//!
//! Account order and data match the Whirlpool program's Anchor layouts for
//! `initialize_pool_v2`, `initialize_dynamic_tick_array`,
//! `open_position_with_token_extensions`, and `increase_liquidity_v2`.
//! Discriminators are `sha256("global:<name>")[..8]`, the same bytes the
//! portfolio seeder hard-coded. Callers pass every account; this module does
//! not derive PDAs and does not sign.

use super::WHIRLPOOL_PROGRAM;

/// SPL Token program.
pub const TOKEN_PROGRAM: [u8; 32] = [
    6, 221, 246, 225, 215, 101, 161, 147, 217, 203, 225, 70, 206, 235, 121, 172, 28, 180, 133, 237,
    95, 91, 55, 145, 58, 140, 245, 133, 126, 255, 0, 169,
];
/// Token-2022 program.
pub const TOKEN_2022_PROGRAM: [u8; 32] = [
    6, 221, 246, 225, 238, 117, 143, 222, 24, 66, 93, 188, 228, 108, 205, 218, 182, 26, 252, 77,
    131, 185, 13, 39, 254, 189, 249, 40, 216, 161, 139, 252,
];
/// Associated Token Account program.
pub const ASSOCIATED_TOKEN_PROGRAM: [u8; 32] = [
    140, 151, 37, 143, 78, 36, 137, 241, 187, 61, 16, 41, 20, 142, 13, 131, 11, 90, 19, 153, 218,
    255, 16, 132, 4, 142, 123, 216, 219, 233, 248, 89,
];
/// Memo program.
pub const MEMO_PROGRAM: [u8; 32] = [
    5, 74, 83, 90, 153, 41, 33, 6, 77, 36, 232, 113, 96, 218, 56, 124, 124, 53, 181, 221, 188, 146,
    187, 129, 228, 31, 168, 64, 65, 5, 68, 141,
];
/// System program.
pub const SYSTEM_PROGRAM: [u8; 32] = [0u8; 32];
/// Rent sysvar.
pub const RENT_SYSVAR: [u8; 32] = [
    6, 167, 213, 23, 25, 44, 92, 81, 33, 140, 201, 76, 61, 74, 241, 127, 88, 218, 238, 8, 155, 161,
    253, 68, 227, 219, 217, 138, 0, 0, 0, 0,
];
/// Orca's metadata update authority for position NFTs,
/// `3axbTs2z5GBy6usVbNVoqEgZMng3vZvMnAoX29BFfwhr`.
pub const ORCA_POSITION_UPDATE_AUTHORITY: [u8; 32] = [
    38, 106, 102, 174, 221, 151, 229, 240, 68, 113, 214, 8, 228, 198, 153, 57, 215, 122, 157, 153,
    179, 205, 208, 147, 17, 137, 254, 107, 145, 10, 210, 105,
];

const INIT_POOL_V2: [u8; 8] = [207, 45, 87, 242, 27, 63, 204, 67];
const INIT_DYNAMIC_TICK_ARRAY: [u8; 8] = [41, 33, 165, 200, 120, 231, 142, 50];
const OPEN_POSITION_T22: [u8; 8] = [212, 47, 95, 92, 114, 102, 131, 250];
const INCREASE_LIQUIDITY_V2: [u8; 8] = [133, 29, 89, 223, 69, 238, 176, 10];

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AccountMeta {
    pub pubkey: [u8; 32],
    pub is_signer: bool,
    pub is_writable: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WhirlpoolInstruction {
    pub program_id: [u8; 32],
    pub accounts: Vec<AccountMeta>,
    pub data: Vec<u8>,
}

fn meta(pubkey: [u8; 32], is_signer: bool, is_writable: bool) -> AccountMeta {
    AccountMeta {
        pubkey,
        is_signer,
        is_writable,
    }
}

fn push_u16(out: &mut Vec<u8>, value: u16) {
    out.extend_from_slice(&value.to_le_bytes());
}

fn push_i32(out: &mut Vec<u8>, value: i32) {
    out.extend_from_slice(&value.to_le_bytes());
}

fn push_u64(out: &mut Vec<u8>, value: u64) {
    out.extend_from_slice(&value.to_le_bytes());
}

fn push_u128(out: &mut Vec<u8>, value: u128) {
    out.extend_from_slice(&value.to_le_bytes());
}

pub struct InitializePoolV2 {
    pub config: [u8; 32],
    pub token_mint_a: [u8; 32],
    pub token_mint_b: [u8; 32],
    pub token_badge_a: [u8; 32],
    pub token_badge_b: [u8; 32],
    pub funder: [u8; 32],
    pub whirlpool: [u8; 32],
    pub token_vault_a: [u8; 32],
    pub token_vault_b: [u8; 32],
    pub fee_tier: [u8; 32],
    pub token_program_a: [u8; 32],
    pub token_program_b: [u8; 32],
    pub tick_spacing: u16,
    pub initial_sqrt_price_x64: u128,
}

pub fn initialize_pool_v2(args: InitializePoolV2) -> WhirlpoolInstruction {
    let mut data = Vec::with_capacity(8 + 2 + 16);
    data.extend_from_slice(&INIT_POOL_V2);
    push_u16(&mut data, args.tick_spacing);
    push_u128(&mut data, args.initial_sqrt_price_x64);
    WhirlpoolInstruction {
        program_id: WHIRLPOOL_PROGRAM,
        accounts: vec![
            meta(args.config, false, false),
            meta(args.token_mint_a, false, false),
            meta(args.token_mint_b, false, false),
            meta(args.token_badge_a, false, false),
            meta(args.token_badge_b, false, false),
            meta(args.funder, true, true),
            meta(args.whirlpool, false, true),
            meta(args.token_vault_a, true, true),
            meta(args.token_vault_b, true, true),
            meta(args.fee_tier, false, false),
            meta(args.token_program_a, false, false),
            meta(args.token_program_b, false, false),
            meta(SYSTEM_PROGRAM, false, false),
            meta(RENT_SYSVAR, false, false),
        ],
        data,
    }
}

pub struct InitializeDynamicTickArray {
    pub whirlpool: [u8; 32],
    pub funder: [u8; 32],
    pub tick_array: [u8; 32],
    pub start_tick: i32,
}

pub fn initialize_dynamic_tick_array(args: InitializeDynamicTickArray) -> WhirlpoolInstruction {
    let mut data = Vec::with_capacity(8 + 4 + 1);
    data.extend_from_slice(&INIT_DYNAMIC_TICK_ARRAY);
    push_i32(&mut data, args.start_tick);
    data.push(1);
    WhirlpoolInstruction {
        program_id: WHIRLPOOL_PROGRAM,
        accounts: vec![
            meta(args.whirlpool, false, false),
            meta(args.funder, true, true),
            meta(args.tick_array, false, true),
            meta(SYSTEM_PROGRAM, false, false),
        ],
        data,
    }
}

pub struct OpenPositionWithTokenExtensions {
    pub funder: [u8; 32],
    pub owner: [u8; 32],
    pub position: [u8; 32],
    pub position_mint: [u8; 32],
    pub position_token_account: [u8; 32],
    pub whirlpool: [u8; 32],
    pub tick_lower: i32,
    pub tick_upper: i32,
    pub with_token_metadata: bool,
}

pub fn open_position_with_token_extensions(
    args: OpenPositionWithTokenExtensions,
) -> WhirlpoolInstruction {
    let mut data = Vec::with_capacity(8 + 4 + 4 + 1);
    data.extend_from_slice(&OPEN_POSITION_T22);
    push_i32(&mut data, args.tick_lower);
    push_i32(&mut data, args.tick_upper);
    data.push(u8::from(args.with_token_metadata));
    WhirlpoolInstruction {
        program_id: WHIRLPOOL_PROGRAM,
        accounts: vec![
            meta(args.funder, true, true),
            meta(args.owner, false, false),
            meta(args.position, false, true),
            meta(args.position_mint, true, true),
            meta(args.position_token_account, false, true),
            meta(args.whirlpool, false, false),
            meta(TOKEN_2022_PROGRAM, false, false),
            meta(SYSTEM_PROGRAM, false, false),
            meta(ASSOCIATED_TOKEN_PROGRAM, false, false),
            meta(ORCA_POSITION_UPDATE_AUTHORITY, false, false),
        ],
        data,
    }
}

pub struct IncreaseLiquidityV2 {
    pub whirlpool: [u8; 32],
    pub token_program_a: [u8; 32],
    pub token_program_b: [u8; 32],
    pub position_authority: [u8; 32],
    pub position: [u8; 32],
    pub position_token_account: [u8; 32],
    pub token_mint_a: [u8; 32],
    pub token_mint_b: [u8; 32],
    pub token_owner_account_a: [u8; 32],
    pub token_owner_account_b: [u8; 32],
    pub token_vault_a: [u8; 32],
    pub token_vault_b: [u8; 32],
    pub tick_array_lower: [u8; 32],
    pub tick_array_upper: [u8; 32],
    pub liquidity_amount: u128,
    pub token_max_a: u64,
    pub token_max_b: u64,
}

pub fn increase_liquidity_v2(args: IncreaseLiquidityV2) -> WhirlpoolInstruction {
    let mut data = Vec::with_capacity(8 + 16 + 8 + 8 + 1);
    data.extend_from_slice(&INCREASE_LIQUIDITY_V2);
    push_u128(&mut data, args.liquidity_amount);
    push_u64(&mut data, args.token_max_a);
    push_u64(&mut data, args.token_max_b);
    data.push(0);
    WhirlpoolInstruction {
        program_id: WHIRLPOOL_PROGRAM,
        accounts: vec![
            meta(args.whirlpool, false, true),
            meta(args.token_program_a, false, false),
            meta(args.token_program_b, false, false),
            meta(MEMO_PROGRAM, false, false),
            meta(args.position_authority, true, false),
            meta(args.position, false, true),
            meta(args.position_token_account, false, false),
            meta(args.token_mint_a, false, false),
            meta(args.token_mint_b, false, false),
            meta(args.token_owner_account_a, false, true),
            meta(args.token_owner_account_b, false, true),
            meta(args.token_vault_a, false, true),
            meta(args.token_vault_b, false, true),
            meta(args.tick_array_lower, false, true),
            meta(args.tick_array_upper, false, true),
        ],
        data,
    }
}
