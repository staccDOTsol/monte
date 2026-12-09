//! Unified Jupiter Metis V8 `Amm` & OKX PR #4 Router Adapter for the 10-Module
//! `kash_protocol` Solana Monolith (`KshPro1111111111111111111111111111111111111`).
//!
//! Standalone, zero-external-dependency Rust crate/module that compiles cleanly in
//! `rustc` test mode (zero warnings) and exposes exact
//! deterministic integer quote engines and wire-exact instruction builders across:
//! - `0x01 kash_wrap`: `WRAP_FROM_BUY` (1), `UNWRAP_AND_SELL` (4), `HARVEST_AND_BURN_FEES` (7),
//!   ERC-4626 virtual-offset (`1_000` / `10^15` WAD) share pricing, Token-2022 `TransferFeeConfig`
//!   ceiling math, and exempt wrap/unwrap (`tau_m = 0`) vs taxable secondary transfers.
//! - `0x02 kash_tranche`: `DEPOSIT_KSH_TRANCHE` (3), `MERGE_TRANCHE` (4), `MINT_KSET_FROM_USDC` (11),
//!   `REDEEM_KSET_PRE_FREEZE` (13), exact `kSET` unconditional floor `floor(R * q / ceil(sqrt(A * n)))`,
//!   and `sKSH + jKSH = kSH` split/merge parity quotes.
//! - `0x03 kash_lending`: `FLASH_LOOP_OPEN_BEGIN` (11) and `FLASH_LOOP_OPEN_END` (12) `0 bps`
//!   fee-surface-gated atomic flash-arb wrapper hooks (collision-free seed `lend_usdc`).
//! - `0x07 toro_protocol`: PR #4 `lst_mint_from_wsol` (34), `lst_redeem_to_wsol` (35),
//!   `swap_lst_to_lst` (36), PR #694 `wrap_route` (37) / `unwrap_route` (38), and exact
//!   `FeeLever` + PR #1508 `SlotReferenceFee` additive cap `min(min(base, 500) + slot_ref, 5000)`.
//! - `0x0A blender_binary`: `split_mint` (1), `merge_burn` (2), `buy_outcome_amm` (5),
//!   `sell_outcome_amm` (6), exact integer Paradigm Gaussian `pm-AMM` PDF/CDF quote engine
//!   (`WAD = 10^9`, Abramowitz & Stegun 7.1.26), and Kash L2 cross-venue basis calculator.
//!
//! Strictly read-only / unsigned-instruction construction: zero private keys, zero network I/O.

#![deny(warnings)]

use std::collections::HashMap;
use std::convert::{TryFrom, TryInto};
use std::fmt;

// =============================================================================
// Minimal Zero-Dependency Solana Primitives (Pubkey, AccountMeta, Instruction)
// =============================================================================

const BASE58_ALPHABET: &[u8; 58] =
    b"123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/// Minimal 32-byte Solana public key with exact Base58 codec.
#[derive(Clone, Copy, PartialEq, Eq, Hash, Default)]
pub struct Pubkey(pub [u8; 32]);

impl Pubkey {
    pub const fn new_from_array(bytes: [u8; 32]) -> Self {
        Self(bytes)
    }

    pub const fn to_bytes(self) -> [u8; 32] {
        self.0
    }

    pub fn as_ref_bytes(&self) -> &[u8; 32] {
        &self.0
    }

    pub fn from_base58(input: &str) -> Result<Self, AdapterError> {
        if input.is_empty() || input.len() > 44 {
            return Err(AdapterError::InvalidBase58);
        }
        let mut num = [0u8; 32];
        let mut leading_zeros = 0usize;
        for b in input.bytes() {
            if b == b'1' {
                leading_zeros += 1;
            } else {
                break;
            }
        }
        for b in input.bytes() {
            let digit = BASE58_ALPHABET
                .iter()
                .position(|&c| c == b)
                .ok_or(AdapterError::InvalidBase58)? as u32;
            let mut carry = digit;
            for byte in num.iter_mut().rev() {
                let acc = (*byte as u32) * 58 + carry;
                *byte = (acc & 0xff) as u8;
                carry = acc >> 8;
            }
            if carry != 0 {
                return Err(AdapterError::InvalidBase58);
            }
        }
        let actual_leading_zeros = num.iter().take_while(|&&x| x == 0).count();
        if actual_leading_zeros < leading_zeros {
            return Err(AdapterError::InvalidBase58);
        }
        Ok(Self(num))
    }

    pub fn to_base58(self) -> String {
        let leading_zeros = self.0.iter().take_while(|&&x| x == 0).count();
        let mut digits = Vec::<u8>::with_capacity(44);
        for &byte in &self.0 {
            let mut carry = byte as u32;
            for d in digits.iter_mut() {
                carry += (*d as u32) << 8;
                *d = (carry % 58) as u8;
                carry /= 58;
            }
            while carry > 0 {
                digits.push((carry % 58) as u8);
                carry /= 58;
            }
        }
        let mut out = String::with_capacity(leading_zeros + digits.len());
        for _ in 0..leading_zeros {
            out.push('1');
        }
        for &d in digits.iter().rev() {
            out.push(BASE58_ALPHABET[d as usize] as char);
        }
        out
    }
}

impl fmt::Debug for Pubkey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Pubkey({})", self.to_base58())
    }
}

impl fmt::Display for Pubkey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.to_base58())
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct AccountMeta {
    pub pubkey: Pubkey,
    pub is_signer: bool,
    pub is_writable: bool,
}

impl AccountMeta {
    pub const fn new(pubkey: Pubkey, is_signer: bool) -> Self {
        Self {
            pubkey,
            is_signer,
            is_writable: true,
        }
    }

    pub const fn new_readonly(pubkey: Pubkey, is_signer: bool) -> Self {
        Self {
            pubkey,
            is_signer,
            is_writable: false,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Instruction {
    pub program_id: Pubkey,
    pub accounts: Vec<AccountMeta>,
    pub data: Vec<u8>,
}

impl Instruction {
    pub fn new_with_bytes(program_id: Pubkey, data: &[u8], accounts: Vec<AccountMeta>) -> Self {
        Self {
            program_id,
            accounts,
            data: data.to_vec(),
        }
    }
}

// =============================================================================
// Error Types
// =============================================================================

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AdapterError {
    InvalidBase58,
    InvalidDomain,
    ZeroAmount,
    ZeroDivisor,
    Overflow,
    Underflow,
    ExceedsSupply,
    PostBurnAZero,
    InsufficientLiquidity,
    InsufficientCollateral,
    SolvencyViolation,
    UnpinnedStakePoolProgram,
    UnsupportedMintPair,
    InvalidAccountData,
    FlashSurfaceGateNotMet,
    InvalidInstruction,
}

impl fmt::Display for AdapterError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{self:?}")
    }
}

impl std::error::Error for AdapterError {}

// =============================================================================
// Unified 10-Module Monolith Program Constants, Prefixes, & Collision-Free Seeds
// =============================================================================

/// Unified 10-module monolith program ID (`programs/kash_protocol/`).
pub const KASH_PROTOCOL_MONOLITH_STR: &str = "KshPro1111111111111111111111111111111111111";

/// Live mainnet external dependencies ONLY (matching `LIVE_MAINNET_DEPENDENCIES`).
pub const KASH_MARKET_PROGRAM_STR: &str = "Jr8Bd8efPfNYHW65vZrVzeLbYkzy1oo3QB3i8cYdDcy";
pub const KASH_CONFIG_PDA_STR: &str = "BafXkWXNvhbW1fbtAgXfYVL1JUQG8QaxEoEq9aEV9x6Y";
pub const USDC_MINT_STR: &str = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
pub const WSOL_MINT_STR: &str = "So11111111111111111111111111111111111111112";
pub const TOROSOL_MINT_STR: &str = "Gmd2K22WVRjhMH7eFfAWNa2y782zKSgHcgd8Gd457Mzt";
pub const SPL_TOKEN_PROGRAM_STR: &str = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
pub const TOKEN_2022_PROGRAM_STR: &str = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
pub const SYSTEM_PROGRAM_STR: &str = "11111111111111111111111111111111";
pub const STAKE_PROGRAM_STR: &str = "Stake11111111111111111111111111111111111111";
pub const INSTRUCTIONS_SYSVAR_STR: &str = "Sysvar1nstructions1111111111111111111111111";
pub const CLOCK_SYSVAR_STR: &str = "SysvarC1ock11111111111111111111111111111111";
pub const STAKE_HISTORY_SYSVAR_STR: &str = "SysvarStakeHistory1111111111111111111111111";
pub const ORCA_WHIRLPOOL_PROGRAM_STR: &str = "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc";
pub const MEMO_PROGRAM_STR: &str = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
pub const KAMINO_LEND_PROGRAM_STR: &str = "KLend2g3cP87fffoy8q1mQqGKjrxjC8boSyAYavgmjD";

/// Canonical Orca Whirlpool account & instruction discriminators (byte-exact with `whirlpool.rs`).
pub const ORCA_WHIRLPOOL_DISC: [u8; 8] = [63, 149, 209, 12, 225, 128, 99, 9];
pub const ORCA_IX_SWAP_V2: [u8; 8] = [43, 4, 237, 11, 26, 201, 30, 98];
pub const ORCA_WHIRLPOOL_MIN_LEN: usize = 653;
/// Orca `Whirlpool.fee_rate` denominator (`1_000_000`; e.g., `100` = `1 bps`, `2_500` = `25 bps`).
pub const ORCA_FEE_RATE_DENOM: u128 = 1_000_000;
/// Min/max Orca Q64.64 sqrt price limits for unbounded directional `swap_v2`.
pub const ORCA_MIN_SQRT_PRICE_X64: u128 = 4_295_048_016;
pub const ORCA_MAX_SQRT_PRICE_X64: u128 = 79_226_673_515_401_279_992_447_579_055;

/// Pinned SPL-family StakePool program IDs (exact PR #4 security pinning).
pub const SPL_STAKE_POOL_PROGRAM_STR: &str = "SPoo1Ku8WFXoNDMHPsrGSTSG1Y47rzgn41SLUNakuHy";
pub const SANCTUM_SPL_STAKE_POOL_PROGRAM_STR: &str = "SP12tWFxD9oJsVWNavTTBZvMbA6gkAmxtVgxdqvyvhY";
pub const SANCTUM_SPL_MULTI_STAKE_POOL_PROGRAM_STR: &str =
    "SPMBzsVUuoHA4Jm6KunbsotaahvVikZs1JyTW6iJvbn";

/// 1-byte module dispatch prefixes for `[module_id, inner_tag, ...payload]`.
pub mod module_id {
    pub const KASH_WRAP: u8 = 0x01;
    pub const KASH_TRANCHE: u8 = 0x02;
    pub const KASH_LENDING: u8 = 0x03;
    pub const KASH_PERP: u8 = 0x04;
    pub const KASH_BLENDER_BRIDGE: u8 = 0x05;
    pub const KASH_LONGTAIL: u8 = 0x06;
    pub const TORO_PROTOCOL: u8 = 0x07;
    pub const BLENDER_VAULTS: u8 = 0x08;
    pub const BLENDER_VENUE: u8 = 0x09;
    pub const BLENDER_BINARY: u8 = 0x0A;
}

/// Collision-free PDA seed prefixes and account discriminators locked across all 10 modules.
pub mod monolith_seeds {
    // 0x01 kash_wrap
    pub const WRAP_VAULT: &[u8] = b"wrap_vault";
    pub const KSH_MINT: &[u8] = b"ksh_mint";
    pub const WRAP_USDC: &[u8] = b"wrap_usdc";
    pub const WRAP_FEE: &[u8] = b"wrap_fee";

    // 0x02 kash_tranche
    pub const TRANCHE_VAULT: &[u8] = b"tranche_vault";
    pub const SENIOR_MINT: &[u8] = b"senior_mint";
    pub const JUNIOR_MINT: &[u8] = b"junior_mint";
    pub const TRANCHE_USDC: &[u8] = b"tranche_usdc";
    pub const TRANCHE_KSH: &[u8] = b"tranche_ksh";
    pub const KSET_VAULT: &[u8] = b"kset_vault";
    pub const KSET_MINT: &[u8] = b"kset_mint";
    pub const KSET_USDC: &[u8] = b"kset_usdc";
    pub const KSET_KSH: &[u8] = b"kset_ksh";

    // 0x03 kash_lending (renamed from usdc_vault to lend_usdc for monolith disjointness)
    pub const LENDING_POOL: &[u8] = b"lending_pool";
    pub const LEND_USDC: &[u8] = b"lend_usdc";
    pub const COLL_VAULT: &[u8] = b"coll_vault";
    pub const LENDER_POS: &[u8] = b"lender_pos";
    pub const OBLIGATION: &[u8] = b"obligation";

    // 0x04 kash_perp (renamed from usdc_vault to perp_usdc for monolith disjointness)
    pub const PERP_USDC: &[u8] = b"perp_usdc";

    // 0x06 kash_longtail (DISPUTE_POLICY = 0x18 avoids collision with toro ActorRefCounter 0x14)
    pub const DISC_DISPUTE_POLICY: u8 = 0x18;
    pub const MAX_BASKET_LEGS: usize = 16;

    // 0x07 toro_protocol
    pub const ROUTER_CONFIG: &[u8] = b"router-config";
    pub const ROUTER_FEE_VAULT: &[u8] = b"router-fee-vault";
    pub const TOROSOL_SINK: &[u8] = b"torosol-sink";
    pub const ROUTER_REFERRAL: &[u8] = b"fee";
    pub const SOL_BRIDGE: &[u8] = b"sol";
    pub const WSOL_BRIDGE: &[u8] = b"wsol";
    pub const LST_BRIDGE: &[u8] = b"lst-bridge";
    pub const TORO_WRAP_VAULT: &[u8] = b"wrap-vault";

    // 0x09 blender_venue (renamed to avoid collision with 0x04 kash_perp)
    pub const VENUE_PERP_POS: &[u8] = b"venue_perp_pos";
    pub const VENUE_LP_POS: &[u8] = b"venue_lp_pos";

    // 0x0A blender_binary
    pub const BINARY_MARKET: &[u8] = b"binary_market";
}

/// Inner instruction tags per monolith module.
pub mod ix_tags {
    // 0x01 kash_wrap
    pub const WRAP_INIT_VAULT: u8 = 0;
    pub const WRAP_FROM_BUY: u8 = 1;
    pub const WRAP_TRANSFER: u8 = 2;
    pub const UNWRAP_TO_POSITION: u8 = 3;
    pub const UNWRAP_AND_SELL: u8 = 4;
    pub const WRAP_CRANK_REDEEM: u8 = 5;
    pub const WRAP_CLAIM_USDC: u8 = 6;
    pub const HARVEST_AND_BURN_FEES: u8 = 7;

    // 0x02 kash_tranche
    pub const DEPOSIT_KSH_TRANCHE: u8 = 3;
    pub const MERGE_TRANCHE: u8 = 4;
    pub const MINT_KSET_FROM_USDC: u8 = 11;
    pub const REDEEM_KSET_PRE_FREEZE: u8 = 13;

    // 0x03 kash_lending
    pub const FLASH_LOOP_OPEN_BEGIN: u8 = 11;
    pub const FLASH_LOOP_OPEN_END: u8 = 12;
    pub const FLASH_LOOP_CLOSE_BEGIN: u8 = 14;
    pub const FLASH_LOOP_CLOSE_END: u8 = 15;
    pub const CRANK_LIQUIDATE: u8 = 17;

    // 0x07 toro_protocol
    pub const TORO_INIT_REFERRAL: u8 = 33;
    pub const TORO_LST_MINT_FROM_WSOL: u8 = 34;
    pub const TORO_LST_REDEEM_TO_WSOL: u8 = 35;
    pub const TORO_SWAP_LST_TO_LST: u8 = 36;
    pub const TORO_WRAP_ROUTE: u8 = 37;
    pub const TORO_UNWRAP_ROUTE: u8 = 38;

    // 0x0A blender_binary
    pub const BINARY_SPLIT_MINT: u8 = 1;
    pub const BINARY_MERGE_BURN: u8 = 2;
    pub const BINARY_BUY_OUTCOME_AMM: u8 = 5;
    pub const BINARY_SELL_OUTCOME_AMM: u8 = 6;
}

/// Packs a unified monolith instruction payload: `[module_id, inner_tag, ...payload]`.
pub fn pack_monolith_ix(module: u8, inner_tag: u8, payload: &[u8]) -> Vec<u8> {
    let mut data = Vec::with_capacity(2 + payload.len());
    data.push(module);
    data.push(inner_tag);
    data.extend_from_slice(payload);
    data
}

pub fn monolith_program_id() -> Pubkey {
    Pubkey::from_base58(KASH_PROTOCOL_MONOLITH_STR).expect("valid monolith pubkey")
}

pub fn is_pinned_stake_pool_program(program_id: &Pubkey) -> bool {
    let spl = Pubkey::from_base58(SPL_STAKE_POOL_PROGRAM_STR).expect("valid spl pool");
    let sp12 = Pubkey::from_base58(SANCTUM_SPL_STAKE_POOL_PROGRAM_STR).expect("valid sp12");
    let spmb = Pubkey::from_base58(SANCTUM_SPL_MULTI_STAKE_POOL_PROGRAM_STR).expect("valid spmb");
    *program_id == spl || *program_id == sp12 || *program_id == spmb
}

// =============================================================================
// Exact 256-Bit & 512-Bit Unsigned Arithmetic (Bit-Exact Kash L2 Curve Engine)
// =============================================================================

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Default)]
pub struct U256(pub [u64; 4]); // little-endian limbs: [lo, ..., hi]

impl U256 {
    pub const ZERO: Self = Self([0, 0, 0, 0]);
    pub const ONE: Self = Self([1, 0, 0, 0]);

    pub const fn from_u64(v: u64) -> Self {
        Self([v, 0, 0, 0])
    }

    pub const fn from_u128(v: u128) -> Self {
        Self([v as u64, (v >> 64) as u64, 0, 0])
    }

    pub const fn is_zero(self) -> bool {
        (self.0[0] | self.0[1] | self.0[2] | self.0[3]) == 0
    }

    pub fn to_u64_checked(self) -> Option<u64> {
        if (self.0[1] | self.0[2] | self.0[3]) == 0 {
            Some(self.0[0])
        } else {
            None
        }
    }

    pub fn to_u128_checked(self) -> Option<u128> {
        if (self.0[2] | self.0[3]) == 0 {
            Some((self.0[0] as u128) | ((self.0[1] as u128) << 64))
        } else {
            None
        }
    }

    pub fn cmp_val(self, other: Self) -> std::cmp::Ordering {
        for i in (0..4).rev() {
            if self.0[i] != other.0[i] {
                return self.0[i].cmp(&other.0[i]);
            }
        }
        std::cmp::Ordering::Equal
    }

    pub fn checked_add(self, rhs: Self) -> Option<Self> {
        let mut out = [0u64; 4];
        let mut carry = 0u128;
        for i in 0..4 {
            let s = (self.0[i] as u128) + (rhs.0[i] as u128) + carry;
            out[i] = s as u64;
            carry = s >> 64;
        }
        if carry != 0 {
            None
        } else {
            Some(Self(out))
        }
    }

    pub fn checked_sub(self, rhs: Self) -> Option<Self> {
        let mut out = [0u64; 4];
        let mut borrow = 0u128;
        for i in 0..4 {
            let a = self.0[i] as u128;
            let b = (rhs.0[i] as u128) + borrow;
            if a >= b {
                out[i] = (a - b) as u64;
                borrow = 0;
            } else {
                out[i] = ((1u128 << 64) + a - b) as u64;
                borrow = 1;
            }
        }
        if borrow != 0 {
            None
        } else {
            Some(Self(out))
        }
    }

    pub fn full_mul(self, rhs: Self) -> [u64; 8] {
        let mut out = [0u64; 8];
        for i in 0..4 {
            let mut carry = 0u128;
            let a = self.0[i] as u128;
            for j in 0..4 {
                let prod = a * (rhs.0[j] as u128) + (out[i + j] as u128) + carry;
                out[i + j] = prod as u64;
                carry = prod >> 64;
            }
            out[i + 4] = carry as u64;
        }
        out
    }

    pub fn checked_mul(self, rhs: Self) -> Option<Self> {
        let full = self.full_mul(rhs);
        if (full[4] | full[5] | full[6] | full[7]) != 0 {
            None
        } else {
            Some(Self([full[0], full[1], full[2], full[3]]))
        }
    }

    pub fn bit_len(self) -> u32 {
        for i in (0..4).rev() {
            if self.0[i] != 0 {
                return (i as u32) * 64 + (64 - self.0[i].leading_zeros());
            }
        }
        0
    }

    pub fn get_bit(self, idx: u32) -> bool {
        let limb = (idx / 64) as usize;
        let bit = idx % 64;
        if limb >= 4 {
            return false;
        }
        ((self.0[limb] >> bit) & 1) != 0
    }

    pub fn set_bit(&mut self, idx: u32) {
        let limb = (idx / 64) as usize;
        let bit = idx % 64;
        if limb < 4 {
            self.0[limb] |= 1u64 << bit;
        }
    }

    pub fn shl1(self) -> (Self, bool) {
        let mut out = [0u64; 4];
        let mut carry = 0u64;
        for i in 0..4 {
            let next_carry = self.0[i] >> 63;
            out[i] = (self.0[i] << 1) | carry;
            carry = next_carry;
        }
        (Self(out), carry != 0)
    }

    pub fn shr1(self) -> Self {
        let mut out = [0u64; 4];
        let mut carry = 0u64;
        for i in (0..4).rev() {
            let next_carry = self.0[i] << 63;
            out[i] = (self.0[i] >> 1) | carry;
            carry = next_carry;
        }
        Self(out)
    }

    /// Exact floor division of 512-bit dividend by 256-bit divisor, returning `U256` quotient.
    pub fn div_u512_by_u256(num: [u64; 8], den: Self) -> Result<(Self, Self), AdapterError> {
        if den.is_zero() {
            return Err(AdapterError::ZeroDivisor);
        }
        // Binary long division across all 512 bits (deterministic, zero-dependency, exact).
        let mut highest_bit: Option<usize> = None;
        for i in (0..8).rev() {
            if num[i] != 0 {
                highest_bit = Some(i * 64 + (63 - num[i].leading_zeros() as usize));
                break;
            }
        }
        let Some(top) = highest_bit else {
            return Ok((Self::ZERO, Self::ZERO));
        };

        let mut rem = Self::ZERO;
        let mut quot = [0u64; 8];

        for bit in (0..=top).rev() {
            let (shifted, rem_overflow) = rem.shl1();
            rem = shifted;
            let limb = bit / 64;
            let off = bit % 64;
            if ((num[limb] >> off) & 1) != 0 {
                rem.0[0] |= 1;
            }
            if rem_overflow || rem.cmp_val(den) != std::cmp::Ordering::Less {
                rem = if rem_overflow {
                    // (2^256 + rem) - den = rem + (2^256 - den)
                    let mut out = [0u64; 4];
                    let mut borrow = 0u128;
                    for i in 0..4 {
                        let a = rem.0[i] as u128;
                        let b = (den.0[i] as u128) + borrow;
                        if a >= b {
                            out[i] = (a - b) as u64;
                            borrow = 0;
                        } else {
                            out[i] = ((1u128 << 64) + a - b) as u64;
                            borrow = 1;
                        }
                    }
                    Self(out)
                } else {
                    rem.checked_sub(den).ok_or(AdapterError::Underflow)?
                };
                quot[limb] |= 1u64 << off;
            }
        }

        if (quot[4] | quot[5] | quot[6] | quot[7]) != 0 {
            return Err(AdapterError::Overflow);
        }
        Ok((Self([quot[0], quot[1], quot[2], quot[3]]), rem))
    }

    pub fn mul_div(self, rhs: Self, den: Self) -> Result<Self, AdapterError> {
        let wide = self.full_mul(rhs);
        let (q, _) = Self::div_u512_by_u256(wide, den)?;
        Ok(q)
    }

    /// Exact integer floor square root of a `U256`.
    pub fn isqrt(self) -> Self {
        if self.is_zero() {
            return Self::ZERO;
        }
        let bits = self.bit_len();
        let half = bits.div_ceil(2);
        let mut x = Self::ZERO;
        if half < 256 {
            x.set_bit(half);
        } else {
            x = Self([u64::MAX, u64::MAX, u64::MAX, u64::MAX]);
        }
        loop {
            let (q, _) = Self::div_u512_by_u256([self.0[0], self.0[1], self.0[2], self.0[3], 0, 0, 0, 0], x)
                .unwrap_or((Self::ZERO, Self::ZERO));
            let sum = match x.checked_add(q) {
                Some(s) => s.shr1(),
                None => {
                    // (x + q) / 2 without overflow: (x >> 1) + (q >> 1) + ((x & q) & 1)
                    let carry = (x.0[0] & q.0[0]) & 1;
                    x.shr1()
                        .checked_add(q.shr1())
                        .and_then(|v| v.checked_add(Self::from_u64(carry)))
                        .unwrap_or(x)
                }
            };
            if sum.cmp_val(x) != std::cmp::Ordering::Less {
                return x;
            }
            x = sum;
        }
    }

    /// Exact ceiling square root of a 512-bit integer (`ceil(sqrt(wide))`) returned as `U256`.
    pub fn isqrt_ceil_u512(wide: [u64; 8]) -> Result<Self, AdapterError> {
        if wide.iter().all(|&w| w == 0) {
            return Ok(Self::ZERO);
        }
        // Binary search over [1, 2^256 - 1] since sqrt(wide) < 2^256.
        let mut lo = Self::ONE;
        let mut hi = Self([u64::MAX, u64::MAX, u64::MAX, u64::MAX]);
        let cmp_u512 = |a: [u64; 8], b: [u64; 8]| -> std::cmp::Ordering {
            for i in (0..8).rev() {
                if a[i] != b[i] {
                    return a[i].cmp(&b[i]);
                }
            }
            std::cmp::Ordering::Equal
        };
        while lo.cmp_val(hi) == std::cmp::Ordering::Less {
            let diff = hi.checked_sub(lo).ok_or(AdapterError::Underflow)?;
            let mid = lo
                .checked_add(diff.shr1())
                .ok_or(AdapterError::Overflow)?;
            let sq = mid.full_mul(mid);
            match cmp_u512(sq, wide) {
                std::cmp::Ordering::Less => {
                    lo = mid.checked_add(Self::ONE).ok_or(AdapterError::Overflow)?;
                }
                std::cmp::Ordering::Equal => return Ok(mid),
                std::cmp::Ordering::Greater => {
                    hi = mid;
                }
            }
        }
        Ok(lo)
    }
}

pub fn isqrt_u128(n: u128) -> u128 {
    if n < 2 {
        return n;
    }
    let mut x = 1u128 << ((128 - n.leading_zeros()).div_ceil(2));
    loop {
        let y = (x + n / x) >> 1;
        if y >= x {
            return x;
        }
        x = y;
    }
}

// =============================================================================
// Exact Kash Pythagorean L2 Curve Math (Bit-Exact with `kash_exact.py`)
// =============================================================================

pub const KASH_WAD: u128 = 1_000_000_000_000_000_000;
pub const KASH_USDC_TO_WAD: u128 = 1_000_000_000_000;
pub const KASH_BPS: u128 = 10_000;
pub const KASH_MAX_OUTCOMES: usize = 100;
pub const KASH_SUPPLY_CAP_WAD: u128 = (1u128 << 127) - 1;
pub const KASH_DEFAULT_PROTOCOL_FEE_BPS: u16 = 100;
pub const KASH_MAX_PROTOCOL_FEE_BPS: u16 = 500;
pub const KASH_DEFAULT_SELL_FEE_BPS: u16 = 50;

pub fn kash_weight(n: usize, outcome: usize) -> Result<u128, AdapterError> {
    if !(2..=KASH_MAX_OUTCOMES).contains(&n) || outcome >= n {
        return Err(AdapterError::InvalidDomain);
    }
    let base = KASH_WAD / (n as u128);
    if outcome < n - 1 {
        Ok(base)
    } else {
        Ok(KASH_WAD - base * ((n - 1) as u128))
    }
}

pub fn kash_term(coeff: u128, supply: u128) -> Result<U256, AdapterError> {
    if coeff == 0 || coeff > KASH_WAD || supply > KASH_SUPPLY_CAP_WAD {
        return Err(AdapterError::InvalidDomain);
    }
    let s = U256::from_u128(supply);
    let s2 = s.checked_mul(s).ok_or(AdapterError::Overflow)?;
    U256::from_u128(coeff).mul_div(s2, U256::from_u128(KASH_WAD))
}

pub fn kash_aggregate(supplies: &[u128]) -> Result<U256, AdapterError> {
    let n = supplies.len();
    let _ = kash_weight(n, 0)?;
    let mut sum = U256::ZERO;
    for (i, &s) in supplies.iter().enumerate() {
        let w = kash_weight(n, i)?;
        let t = kash_term(w, s)?;
        sum = sum.checked_add(t).ok_or(AdapterError::Overflow)?;
    }
    Ok(sum)
}

pub fn kash_replace_term(
    total: U256,
    coeff: u128,
    before: u128,
    after: u128,
) -> Result<U256, AdapterError> {
    let old = kash_term(coeff, before)?;
    let without = total.checked_sub(old).ok_or(AdapterError::Underflow)?;
    let new = kash_term(coeff, after)?;
    without.checked_add(new).ok_or(AdapterError::Overflow)
}

pub fn kash_liquidity_coeff(reserve_wad: u128, total_a: U256) -> Result<u128, AdapterError> {
    let norm = total_a.isqrt();
    if norm.is_zero() {
        return Err(AdapterError::ZeroDivisor);
    }
    U256::from_u128(reserve_wad)
        .mul_div(U256::from_u128(KASH_WAD), norm)?
        .to_u128_checked()
        .ok_or(AdapterError::Overflow)
}

pub fn kash_marginal_price(
    reserve_wad: u128,
    total_a: U256,
    coeff: u128,
    supply_wad: u128,
) -> Result<u128, AdapterError> {
    if total_a.is_zero() {
        return Err(AdapterError::ZeroDivisor);
    }
    let cs = U256::from_u128(coeff)
        .checked_mul(U256::from_u128(supply_wad))
        .ok_or(AdapterError::Overflow)?;
    U256::from_u128(reserve_wad)
        .mul_div(cs, total_a)?
        .to_u128_checked()
        .ok_or(AdapterError::Overflow)
}

pub fn kash_protocol_fee(amount_usdc: u64, fee_bps: u16) -> Result<u64, AdapterError> {
    if fee_bps > KASH_MAX_PROTOCOL_FEE_BPS {
        return Err(AdapterError::Overflow);
    }
    Ok(((amount_usdc as u128) * (fee_bps as u128) / KASH_BPS) as u64)
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct KashBuyQuote {
    pub quote_aggregate: U256,
    pub discriminant: U256,
    pub tokens_wad: u128,
    pub protocol_fee_usdc: u64,
    pub incoming_wad: u128,
}

/// Exact Kash L2 buy quote from gross atomic USDC (`6dp`).
pub fn kash_buy_quote_usdc(
    total_a: U256,
    reserve_wad: u128,
    n: usize,
    outcome: usize,
    supply_wad: u128,
    gross_usdc: u64,
    protocol_fee_bps: u16,
) -> Result<KashBuyQuote, AdapterError> {
    if gross_usdc == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    let coeff = kash_weight(n, outcome)?;
    let fee = kash_protocol_fee(gross_usdc, protocol_fee_bps)?;
    let net_usdc = gross_usdc.checked_sub(fee).ok_or(AdapterError::Underflow)?;
    let input_wad = (net_usdc as u128)
        .checked_mul(KASH_USDC_TO_WAD)
        .ok_or(AdapterError::Overflow)?;
    if input_wad == 0 || total_a.is_zero() || reserve_wad == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    let enlarged = reserve_wad
        .checked_add(input_wad)
        .ok_or(AdapterError::Overflow)?;
    if enlarged > KASH_SUPPLY_CAP_WAD {
        return Err(AdapterError::Overflow);
    }
    let r256 = U256::from_u128(reserve_wad);
    let e256 = U256::from_u128(enlarged);
    let first = total_a.mul_div(e256, r256)?;
    let quoted = first.mul_div(e256, r256)?;
    let delta_a = quoted.checked_sub(total_a).ok_or(AdapterError::Underflow)?;
    let s256 = U256::from_u128(supply_wad);
    let s_sq = s256.checked_mul(s256).ok_or(AdapterError::Overflow)?;
    let add_term = delta_a.mul_div(U256::from_u128(KASH_WAD), U256::from_u128(coeff))?;
    let disc = s_sq.checked_add(add_term).ok_or(AdapterError::Overflow)?;
    let new_supply = disc.isqrt().to_u128_checked().ok_or(AdapterError::Overflow)?;
    let tokens_wad = new_supply
        .checked_sub(supply_wad)
        .ok_or(AdapterError::Underflow)?;
    Ok(KashBuyQuote {
        quote_aggregate: quoted,
        discriminant: disc,
        tokens_wad,
        protocol_fee_usdc: fee,
        incoming_wad: input_wad,
    })
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct KashSellQuote {
    pub quote_aggregate: U256,
    pub release_wad: u128,
    pub after_sell_fee_wad: u128,
    pub gross_usdc: u64,
    pub protocol_fee_usdc: u64,
    pub net_usdc: u64,
}

/// Exact Kash L2 sell quote from `tokens_wad` to net atomic USDC (`6dp`).
#[allow(clippy::too_many_arguments)]
pub fn kash_sell_quote_usdc(
    total_a: U256,
    reserve_wad: u128,
    n: usize,
    outcome: usize,
    supply_wad: u128,
    tokens_wad: u128,
    sell_fee_bps: u16,
    protocol_fee_bps: u16,
) -> Result<KashSellQuote, AdapterError> {
    if tokens_wad == 0 || total_a.is_zero() || reserve_wad == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    if tokens_wad > supply_wad {
        return Err(AdapterError::ExceedsSupply);
    }
    let coeff = kash_weight(n, outcome)?;
    let two_s_minus_t = supply_wad
        .checked_mul(2)
        .ok_or(AdapterError::Overflow)?
        .checked_sub(tokens_wad)
        .ok_or(AdapterError::Underflow)?;
    let delta_sq = U256::from_u128(tokens_wad)
        .checked_mul(U256::from_u128(two_s_minus_t))
        .ok_or(AdapterError::Overflow)?;
    let removed = U256::from_u128(coeff).mul_div(delta_sq, U256::from_u128(KASH_WAD))?;
    let quoted = total_a
        .checked_sub(removed)
        .ok_or(AdapterError::Underflow)?;
    if quoted.is_zero() {
        return Err(AdapterError::PostBurnAZero);
    }
    let norm = total_a.isqrt();
    let q_norm = quoted.isqrt();
    let delta_norm = norm.checked_sub(q_norm).ok_or(AdapterError::Underflow)?;
    let release_wad = U256::from_u128(reserve_wad)
        .mul_div(delta_norm, norm)?
        .to_u128_checked()
        .ok_or(AdapterError::Overflow)?;
    let sell_fee_wad = U256::from_u128(release_wad)
        .mul_div(U256::from_u64(sell_fee_bps as u64), U256::from_u128(KASH_BPS))?
        .to_u128_checked()
        .ok_or(AdapterError::Overflow)?;
    let after_sell_fee_wad = release_wad
        .checked_sub(sell_fee_wad)
        .ok_or(AdapterError::Underflow)?;
    let gross_usdc =
        u64::try_from(after_sell_fee_wad / KASH_USDC_TO_WAD).map_err(|_| AdapterError::Overflow)?;
    let protocol_fee_usdc = kash_protocol_fee(gross_usdc, protocol_fee_bps)?;
    let net_usdc = gross_usdc
        .checked_sub(protocol_fee_usdc)
        .ok_or(AdapterError::Underflow)?;
    Ok(KashSellQuote {
        quote_aggregate: quoted,
        release_wad,
        after_sell_fee_wad,
        gross_usdc,
        protocol_fee_usdc,
        net_usdc,
    })
}

/// Unconditional equal-share complete-set `kSET` floor:
/// `floor_wad = floor(R * q / ceil(sqrt(A * n)))`, `floor_usdc = floor(floor_wad / 10^12)`.
pub fn kash_complete_set_floor(
    reserve_wad: u128,
    total_a: U256,
    num_outcomes: usize,
    kset_units_e6: u64,
) -> Result<(u128, u64, u64), AdapterError> {
    let _ = kash_weight(num_outcomes, 0)?;
    if total_a.is_zero() {
        return Err(AdapterError::ZeroDivisor);
    }
    if kset_units_e6 == 0 {
        return Ok((0, 0, 0));
    }
    let q_wad = (kset_units_e6 as u128)
        .checked_mul(KASH_USDC_TO_WAD)
        .ok_or(AdapterError::Overflow)?;
    let wide_an = total_a.full_mul(U256::from_u64(num_outcomes as u64));
    let denom = U256::isqrt_ceil_u512(wide_an)?;
    let floor_wad = U256::from_u128(reserve_wad)
        .mul_div(U256::from_u128(q_wad), denom)?
        .to_u128_checked()
        .ok_or(AdapterError::Overflow)?;
    let floor_usdc =
        u64::try_from(floor_wad / KASH_USDC_TO_WAD).map_err(|_| AdapterError::Overflow)?;
    let conservative_floor_usdc = floor_usdc.saturating_sub(num_outcomes as u64);
    Ok((floor_wad, floor_usdc, conservative_floor_usdc))
}

// =============================================================================
// Surface (a): `0x01 kash_wrap` ERC-4626 Virtual-Offset + Token-2022 Fee Math
// =============================================================================

pub const WRAP_VIRTUAL_SHARES: u64 = 1_000;
pub const WRAP_UNIT_SCALE_WAD: u64 = 1_000_000_000_000;
pub const WRAP_VIRTUAL_ASSETS_WAD: u128 =
    (WRAP_VIRTUAL_SHARES as u128) * (WRAP_UNIT_SCALE_WAD as u128);
pub const WRAP_MIN_INITIAL_SHARES: u64 = 1_000;
pub const WRAP_MAX_TRANSFER_FEE_BPS: u16 = 500;

/// Exact Token-2022 `TransferFeeConfig` ceiling fee (`ceil(amount * fee_bps / 10_000)` capped at `max_fee`).
pub fn calc_t22_transfer_fee(amount: u64, fee_bps: u16, max_fee: u64) -> u64 {
    if fee_bps == 0 || amount == 0 {
        return 0;
    }
    if fee_bps >= 10_000 {
        return amount.min(max_fee);
    }
    let raw = u128::from(amount)
        .saturating_mul(u128::from(fee_bps))
        .saturating_add(9_999)
        / 10_000;
    let fee = u64::try_from(raw).unwrap_or(u64::MAX);
    fee.min(max_fee).min(amount)
}

/// ERC-4626 virtual-offset floor share minting (`1_000` virtual shares / `10^15` virtual WAD).
pub fn wrap_mint_shares_virtual_floor(
    delta_pos_wad: u128,
    wrapped_supply: u64,
    tracked_pos_before_wad: u128,
) -> Result<u64, AdapterError> {
    if delta_pos_wad == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    let eff_supply = (wrapped_supply as u128)
        .checked_add(WRAP_VIRTUAL_SHARES as u128)
        .ok_or(AdapterError::Overflow)?;
    let eff_assets = tracked_pos_before_wad
        .checked_add(WRAP_VIRTUAL_ASSETS_WAD)
        .ok_or(AdapterError::Overflow)?;
    let q = U256::from_u128(delta_pos_wad)
        .mul_div(U256::from_u128(eff_supply), U256::from_u128(eff_assets))?
        .to_u64_checked()
        .ok_or(AdapterError::Overflow)?;
    if q == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    Ok(q)
}

/// ERC-4626 virtual-offset floor position redemption (`min(tracked_pos_wad, floor(...))`).
pub fn wrap_redeem_pos_virtual_floor(
    burn_shares: u64,
    wrapped_supply: u64,
    tracked_pos_wad: u128,
) -> Result<u128, AdapterError> {
    if burn_shares == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    if wrapped_supply == 0 {
        return Err(AdapterError::ZeroDivisor);
    }
    if burn_shares > wrapped_supply {
        return Err(AdapterError::ExceedsSupply);
    }
    let eff_supply = (wrapped_supply as u128)
        .checked_add(WRAP_VIRTUAL_SHARES as u128)
        .ok_or(AdapterError::Overflow)?;
    let eff_assets = tracked_pos_wad
        .checked_add(WRAP_VIRTUAL_ASSETS_WAD)
        .ok_or(AdapterError::Overflow)?;
    let raw = U256::from_u128(burn_shares as u128)
        .mul_div(U256::from_u128(eff_assets), U256::from_u128(eff_supply))?
        .to_u128_checked()
        .ok_or(AdapterError::Overflow)?;
    Ok(raw.min(tracked_pos_wad))
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct KashWrapMarketSnapshot {
    pub vault: Pubkey,
    pub ksh_mint: Pubkey,
    pub usdc_mint: Pubkey,
    pub kash_market: Pubkey,
    pub kash_config: Pubkey,
    pub kash_collateral: Pubkey,
    pub vault_position: Pubkey,
    pub kash_event_auth: Pubkey,
    pub fee_vault: Option<Pubkey>,
    pub market_id: u64,
    pub outcome: u8,
    pub num_outcomes: usize,
    pub reserve_wad: u128,
    pub aggregate_a: U256,
    pub outcome_supply_wad: u128,
    pub genesis_leg_wad: u128,
    pub protocol_fee_bps: u16,
    pub sell_fee_bps: u16,
    pub wrapped_supply: u64,
    pub tracked_position_wad: u128,
    pub transfer_fee_bps: u16,
    pub max_transfer_fee: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct KashWrapQuote {
    pub in_amount: u64,
    pub out_amount: u64,
    pub position_wad_delta: u128,
    pub kash_protocol_fee_usdc: u64,
    pub wrap_mint_or_burn_fee_tokens: u64, // always 0 (exempt primary rail tau_m = 0)
    pub secondary_transfer_fee_if_swapped: u64,
}

/// Exempt primary `WRAP_FROM_BUY` quote (`tau_m = 0` on `mint_to`): USDC -> `kSH` / `toro-kSH`.
pub fn quote_kash_wrap_from_buy(
    snap: &KashWrapMarketSnapshot,
    amount_usdc: u64,
) -> Result<KashWrapQuote, AdapterError> {
    let buy = kash_buy_quote_usdc(
        snap.aggregate_a,
        snap.reserve_wad,
        snap.num_outcomes,
        snap.outcome as usize,
        snap.outcome_supply_wad,
        amount_usdc,
        snap.protocol_fee_bps,
    )?;
    let shares_out = wrap_mint_shares_virtual_floor(
        buy.tokens_wad,
        snap.wrapped_supply,
        snap.tracked_position_wad,
    )?;
    if snap.wrapped_supply == 0 && shares_out < WRAP_MIN_INITIAL_SHARES {
        return Err(AdapterError::ZeroAmount);
    }
    let secondary_t22_fee =
        calc_t22_transfer_fee(shares_out, snap.transfer_fee_bps, snap.max_transfer_fee);
    Ok(KashWrapQuote {
        in_amount: amount_usdc,
        out_amount: shares_out,
        position_wad_delta: buy.tokens_wad,
        kash_protocol_fee_usdc: buy.protocol_fee_usdc,
        wrap_mint_or_burn_fee_tokens: 0,
        secondary_transfer_fee_if_swapped: secondary_t22_fee,
    })
}

/// Exempt primary `UNWRAP_AND_SELL` quote (`tau_m = 0` on `token_burn`): `kSH` / `toro-kSH` -> USDC.
pub fn quote_kash_unwrap_and_sell(
    snap: &KashWrapMarketSnapshot,
    shares_in: u64,
) -> Result<KashWrapQuote, AdapterError> {
    let pos_out_wad = wrap_redeem_pos_virtual_floor(
        shares_in,
        snap.wrapped_supply,
        snap.tracked_position_wad,
    )?;
    let user_supply = snap
        .outcome_supply_wad
        .checked_sub(snap.genesis_leg_wad)
        .ok_or(AdapterError::Underflow)?;
    if pos_out_wad > user_supply {
        return Err(AdapterError::ExceedsSupply);
    }
    let sell = kash_sell_quote_usdc(
        snap.aggregate_a,
        snap.reserve_wad,
        snap.num_outcomes,
        snap.outcome as usize,
        snap.outcome_supply_wad,
        pos_out_wad,
        snap.sell_fee_bps,
        snap.protocol_fee_bps,
    )?;
    let secondary_t22_fee =
        calc_t22_transfer_fee(shares_in, snap.transfer_fee_bps, snap.max_transfer_fee);
    Ok(KashWrapQuote {
        in_amount: shares_in,
        out_amount: sell.net_usdc,
        position_wad_delta: pos_out_wad,
        kash_protocol_fee_usdc: sell.protocol_fee_usdc,
        wrap_mint_or_burn_fee_tokens: 0,
        secondary_transfer_fee_if_swapped: secondary_t22_fee,
    })
}

/// Quotes a secondary-market transfer of `toro-kSH` (taxed at `transfer_fee_bps`, feeding burn ratchet).
pub fn quote_secondary_ksh_transfer(
    amount_ksh: u64,
    transfer_fee_bps: u16,
    max_transfer_fee: u64,
) -> (u64, u64) {
    let fee = calc_t22_transfer_fee(amount_ksh, transfer_fee_bps, max_transfer_fee);
    (amount_ksh.saturating_sub(fee), fee)
}

/// Builds `0x01 kash_wrap::WRAP_FROM_BUY` (51 bytes: `[0x01, 0x01, ...49B payload]`, 13 accounts).
#[allow(clippy::too_many_arguments)]
pub fn build_kash_wrap_from_buy_ix(
    monolith_program: Pubkey,
    snap: &KashWrapMarketSnapshot,
    trader: Pubkey,
    trader_usdc_ata: Pubkey,
    trader_ksh_ata: Pubkey,
    amount_usdc: u64,
    min_tokens_out_wad: u128,
    deadline: i64,
    min_ksh_out: u64,
) -> Instruction {
    let mut payload = Vec::with_capacity(49);
    payload.extend_from_slice(&snap.market_id.to_le_bytes());
    payload.push(snap.outcome);
    payload.extend_from_slice(&amount_usdc.to_le_bytes());
    payload.extend_from_slice(&min_tokens_out_wad.to_le_bytes());
    payload.extend_from_slice(&deadline.to_le_bytes());
    payload.extend_from_slice(&min_ksh_out.to_le_bytes());
    let data = pack_monolith_ix(module_id::KASH_WRAP, ix_tags::WRAP_FROM_BUY, &payload);

    let kash_prog = Pubkey::from_base58(KASH_MARKET_PROGRAM_STR).expect("kash prog");
    let t22 = Pubkey::from_base58(TOKEN_2022_PROGRAM_STR).expect("t22");
    let spl = Pubkey::from_base58(SPL_TOKEN_PROGRAM_STR).expect("spl");
    Instruction::new_with_bytes(
        monolith_program,
        &data,
        vec![
            AccountMeta::new(trader, true),
            AccountMeta::new(snap.vault, false),
            AccountMeta::new(snap.ksh_mint, false),
            AccountMeta::new(trader_usdc_ata, false),
            AccountMeta::new(trader_ksh_ata, false),
            AccountMeta::new_readonly(snap.kash_config, false),
            AccountMeta::new(snap.kash_market, false),
            AccountMeta::new(snap.kash_collateral, false),
            AccountMeta::new(snap.vault_position, false),
            AccountMeta::new_readonly(snap.kash_event_auth, false),
            AccountMeta::new_readonly(kash_prog, false),
            AccountMeta::new_readonly(t22, false),
            AccountMeta::new_readonly(spl, false),
        ],
    )
}

/// Builds `0x01 kash_wrap::UNWRAP_AND_SELL` (35 bytes: `[0x01, 0x04, ...33B payload]`, 13 accounts).
#[allow(clippy::too_many_arguments)]
pub fn build_kash_unwrap_and_sell_ix(
    monolith_program: Pubkey,
    snap: &KashWrapMarketSnapshot,
    owner: Pubkey,
    owner_ksh_ata: Pubkey,
    owner_usdc_ata: Pubkey,
    shares_in: u64,
    min_usdc_out: u64,
    deadline: i64,
) -> Instruction {
    let mut payload = Vec::with_capacity(33);
    payload.extend_from_slice(&snap.market_id.to_le_bytes());
    payload.push(snap.outcome);
    payload.extend_from_slice(&shares_in.to_le_bytes());
    payload.extend_from_slice(&min_usdc_out.to_le_bytes());
    payload.extend_from_slice(&deadline.to_le_bytes());
    let data = pack_monolith_ix(module_id::KASH_WRAP, ix_tags::UNWRAP_AND_SELL, &payload);

    let kash_prog = Pubkey::from_base58(KASH_MARKET_PROGRAM_STR).expect("kash prog");
    let t22 = Pubkey::from_base58(TOKEN_2022_PROGRAM_STR).expect("t22");
    let spl = Pubkey::from_base58(SPL_TOKEN_PROGRAM_STR).expect("spl");
    Instruction::new_with_bytes(
        monolith_program,
        &data,
        vec![
            AccountMeta::new(owner, true),
            AccountMeta::new(snap.vault, false),
            AccountMeta::new(snap.ksh_mint, false),
            AccountMeta::new(owner_ksh_ata, false),
            AccountMeta::new(owner_usdc_ata, false),
            AccountMeta::new_readonly(snap.kash_config, false),
            AccountMeta::new(snap.kash_market, false),
            AccountMeta::new(snap.kash_collateral, false),
            AccountMeta::new(snap.vault_position, false),
            AccountMeta::new_readonly(snap.kash_event_auth, false),
            AccountMeta::new_readonly(kash_prog, false),
            AccountMeta::new_readonly(t22, false),
            AccountMeta::new_readonly(spl, false),
        ],
    )
}

/// Builds `0x01 kash_wrap::HARVEST_AND_BURN_FEES` (11 bytes: `[0x01, 0x07, market_id:u64, outcome:u8]`).
pub fn build_kash_harvest_and_burn_fees_ix(
    monolith_program: Pubkey,
    vault: Pubkey,
    ksh_mint: Pubkey,
    fee_vault: Pubkey,
    market_id: u64,
    outcome: u8,
    source_accounts: &[Pubkey],
) -> Instruction {
    let mut payload = [0u8; 9];
    payload[0..8].copy_from_slice(&market_id.to_le_bytes());
    payload[8] = outcome;
    let data = pack_monolith_ix(
        module_id::KASH_WRAP,
        ix_tags::HARVEST_AND_BURN_FEES,
        &payload,
    );

    let t22 = Pubkey::from_base58(TOKEN_2022_PROGRAM_STR).expect("t22");
    let mut accounts = Vec::with_capacity(4 + source_accounts.len());
    accounts.push(AccountMeta::new(vault, false));
    accounts.push(AccountMeta::new(ksh_mint, false));
    accounts.push(AccountMeta::new(fee_vault, false));
    accounts.push(AccountMeta::new_readonly(t22, false));
    for &src in source_accounts {
        accounts.push(AccountMeta::new(src, false));
    }
    Instruction::new_with_bytes(monolith_program, &data, accounts)
}

// =============================================================================
// Surface (b): `0x02 kash_tranche` (`sKSH + jKSH = kSH` Parity & `kSET` Floor)
// =============================================================================

pub const TRANCHE_EXIT_TO_UNDERLYING: u8 = 0;
pub const TRANCHE_EXIT_SELL_TO_USDC: u8 = 1;
pub const KSET_DEFAULT_MAX_EXCESS_BPS: u16 = 100;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TrancheParityQuote {
    pub ksh_in: u64,
    pub transfer_fee_withheld: u64,
    pub paired_units_out: u64, // minted equally as sKSH and jKSH (1:1 parity on net kSH)
    pub merge_ksh_out_gross: u64,
    pub merge_ksh_out_net: u64,
}

/// Quotes `0x02 kash_tranche` `sKSH + jKSH = kSH` split/merge parity accounting for `toro-kSH` transfer fee.
pub fn quote_tranche_split_merge_parity(
    ksh_amount: u64,
    ksh_transfer_fee_bps: u16,
    ksh_max_fee: u64,
) -> Result<TrancheParityQuote, AdapterError> {
    if ksh_amount == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    let deposit_fee = calc_t22_transfer_fee(ksh_amount, ksh_transfer_fee_bps, ksh_max_fee);
    let paired_units_out = ksh_amount
        .checked_sub(deposit_fee)
        .ok_or(AdapterError::Underflow)?;
    if paired_units_out == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    let merge_fee = calc_t22_transfer_fee(paired_units_out, ksh_transfer_fee_bps, ksh_max_fee);
    let merge_ksh_out_net = paired_units_out
        .checked_sub(merge_fee)
        .ok_or(AdapterError::Underflow)?;
    Ok(TrancheParityQuote {
        ksh_in: ksh_amount,
        transfer_fee_withheld: deposit_fee,
        paired_units_out,
        merge_ksh_out_gross: paired_units_out,
        merge_ksh_out_net,
    })
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct KsetMintQuote {
    pub target_kset_units: u64,
    pub usdc_per_outcome: Vec<u64>,
    pub total_usdc_in: u64,
    pub floor_wad: u128,
    pub floor_usdc: u64,
    pub conservative_floor_usdc: u64,
    pub lambda_wad: u128,
}

/// Quotes sequential per-outcome gross USDC legs to mint `target_kset_units` via `MINT_KSET_FROM_USDC`
/// alongside the exact unconditional `kSET` floor `floor(R * q / ceil(sqrt(A * n)))`.
pub fn quote_kset_mint_from_usdc(
    supplies_wad: &[u128],
    reserve_wad: u128,
    protocol_fee_bps: u16,
    target_kset_units: u64,
) -> Result<KsetMintQuote, AdapterError> {
    if target_kset_units == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    let n = supplies_wad.len();
    let mut cur_r = reserve_wad;
    let mut cur_a = kash_aggregate(supplies_wad)?;
    let target_wad = (target_kset_units as u128)
        .checked_mul(KASH_USDC_TO_WAD)
        .ok_or(AdapterError::Overflow)?;
    let mut usdc_per_outcome = Vec::with_capacity(n);
    let mut total_usdc_in = 0u64;

    for (i, &s) in supplies_wad.iter().enumerate() {
        let coeff = kash_weight(n, i)?;
        let mut lo = 1u64;
        let mut hi = target_kset_units.saturating_mul(4).max(1_000_000);
        loop {
            if let Ok(q) = kash_buy_quote_usdc(cur_a, cur_r, n, i, s, hi, protocol_fee_bps) {
                if q.tokens_wad >= target_wad {
                    break;
                }
            }
            hi = hi.checked_mul(2).ok_or(AdapterError::Overflow)?;
        }
        while lo < hi {
            let mid = lo + (hi - lo) / 2;
            let ok = kash_buy_quote_usdc(cur_a, cur_r, n, i, s, mid, protocol_fee_bps)
                .map(|q| q.tokens_wad >= target_wad)
                .unwrap_or(false);
            if ok {
                hi = mid;
            } else {
                lo = mid + 1;
            }
        }
        let chosen = lo;
        let q = kash_buy_quote_usdc(cur_a, cur_r, n, i, s, chosen, protocol_fee_bps)?;
        cur_a = kash_replace_term(cur_a, coeff, s, s + q.tokens_wad)?;
        cur_r = cur_r
            .checked_add(q.incoming_wad)
            .ok_or(AdapterError::Overflow)?;
        usdc_per_outcome.push(chosen);
        total_usdc_in = total_usdc_in
            .checked_add(chosen)
            .ok_or(AdapterError::Overflow)?;
    }

    let lambda_wad = kash_liquidity_coeff(cur_r, cur_a)?;
    let (floor_wad, floor_usdc, conservative_floor_usdc) =
        kash_complete_set_floor(cur_r, cur_a, n, target_kset_units)?;

    Ok(KsetMintQuote {
        target_kset_units,
        usdc_per_outcome,
        total_usdc_in,
        floor_wad,
        floor_usdc,
        conservative_floor_usdc,
        lambda_wad,
    })
}

#[derive(Clone, Debug)]
pub struct DepositKshTrancheAccounts {
    pub user: Pubkey,
    pub tranche_vault: Pubkey,
    pub senior_mint: Pubkey,
    pub junior_mint: Pubkey,
    pub user_senior: Pubkey,
    pub user_junior: Pubkey,
    pub kash_market: Pubkey,
    pub ksh_mint: Pubkey,
    pub user_ksh: Pubkey,
    pub vault_ksh: Pubkey,
    pub ksh_token_program: Pubkey,
}

/// Builds `0x02 kash_tranche::DEPOSIT_KSH_TRANCHE` (18 bytes: `[0x02, 0x03, ksh_amount:u64, min_units_out:u64]`).
pub fn build_deposit_ksh_tranche_ix(
    monolith_program: Pubkey,
    acc: &DepositKshTrancheAccounts,
    ksh_amount: u64,
    min_units_out: u64,
) -> Instruction {
    let mut payload = [0u8; 16];
    payload[0..8].copy_from_slice(&ksh_amount.to_le_bytes());
    payload[8..16].copy_from_slice(&min_units_out.to_le_bytes());
    let data = pack_monolith_ix(
        module_id::KASH_TRANCHE,
        ix_tags::DEPOSIT_KSH_TRANCHE,
        &payload,
    );
    let t22 = Pubkey::from_base58(TOKEN_2022_PROGRAM_STR).expect("t22");
    Instruction::new_with_bytes(
        monolith_program,
        &data,
        vec![
            AccountMeta::new(acc.user, true),
            AccountMeta::new(acc.tranche_vault, false),
            AccountMeta::new(acc.senior_mint, false),
            AccountMeta::new(acc.junior_mint, false),
            AccountMeta::new(acc.user_senior, false),
            AccountMeta::new(acc.user_junior, false),
            AccountMeta::new_readonly(acc.kash_market, false),
            AccountMeta::new_readonly(acc.ksh_mint, false),
            AccountMeta::new(acc.user_ksh, false),
            AccountMeta::new(acc.vault_ksh, false),
            AccountMeta::new_readonly(acc.ksh_token_program, false),
            AccountMeta::new_readonly(t22, false),
        ],
    )
}

/// Builds `0x02 kash_tranche::MERGE_TRANCHE` (`WrappedKsh + EXIT_TO_UNDERLYING`, 27 bytes).
pub fn build_merge_tranche_ksh_ix(
    monolith_program: Pubkey,
    acc: &DepositKshTrancheAccounts,
    units: u64,
    min_usdc_out: u64,
    deadline: i64,
) -> Instruction {
    let mut payload = [0u8; 25];
    payload[0..8].copy_from_slice(&units.to_le_bytes());
    payload[8] = TRANCHE_EXIT_TO_UNDERLYING;
    payload[9..17].copy_from_slice(&min_usdc_out.to_le_bytes());
    payload[17..25].copy_from_slice(&deadline.to_le_bytes());
    let data = pack_monolith_ix(module_id::KASH_TRANCHE, ix_tags::MERGE_TRANCHE, &payload);
    let t22 = Pubkey::from_base58(TOKEN_2022_PROGRAM_STR).expect("t22");
    Instruction::new_with_bytes(
        monolith_program,
        &data,
        vec![
            AccountMeta::new(acc.user, true),
            AccountMeta::new(acc.tranche_vault, false),
            AccountMeta::new(acc.senior_mint, false),
            AccountMeta::new(acc.junior_mint, false),
            AccountMeta::new(acc.user_senior, false),
            AccountMeta::new(acc.user_junior, false),
            AccountMeta::new_readonly(acc.kash_market, false),
            AccountMeta::new_readonly(t22, false),
            AccountMeta::new_readonly(acc.ksh_mint, false),
            AccountMeta::new(acc.vault_ksh, false),
            AccountMeta::new(acc.user_ksh, false),
            AccountMeta::new_readonly(acc.ksh_token_program, false),
        ],
    )
}

#[derive(Clone, Debug)]
pub struct KsetUsdcAccounts {
    pub user: Pubkey,
    pub user_usdc: Pubkey,
    pub kset_vault: Pubkey,
    pub kset_mint: Pubkey,
    pub user_kset: Pubkey,
    pub kash_config: Pubkey,
    pub kash_market: Pubkey,
    pub kash_collateral: Pubkey,
    pub kash_event_authority: Pubkey,
    pub vault_positions: Vec<Pubkey>,
}

/// Builds `0x02 kash_tranche::MINT_KSET_FROM_USDC` (`21 + 8*n` bytes, `12 + n` accounts).
pub fn build_mint_kset_from_usdc_ix(
    monolith_program: Pubkey,
    acc: &KsetUsdcAccounts,
    min_kset_out: u64,
    deadline: i64,
    max_excess_bps: u16,
    usdc_per_outcome: &[u64],
) -> Result<Instruction, AdapterError> {
    if usdc_per_outcome.is_empty() || usdc_per_outcome.len() != acc.vault_positions.len() {
        return Err(AdapterError::InvalidInstruction);
    }
    let mut payload = Vec::with_capacity(19 + 8 * usdc_per_outcome.len());
    payload.extend_from_slice(&min_kset_out.to_le_bytes());
    payload.extend_from_slice(&deadline.to_le_bytes());
    payload.extend_from_slice(&max_excess_bps.to_le_bytes());
    payload.push(usdc_per_outcome.len() as u8);
    for &u in usdc_per_outcome {
        payload.extend_from_slice(&u.to_le_bytes());
    }
    let data = pack_monolith_ix(
        module_id::KASH_TRANCHE,
        ix_tags::MINT_KSET_FROM_USDC,
        &payload,
    );

    let spl = Pubkey::from_base58(SPL_TOKEN_PROGRAM_STR).expect("spl");
    let t22 = Pubkey::from_base58(TOKEN_2022_PROGRAM_STR).expect("t22");
    let kash_prog = Pubkey::from_base58(KASH_MARKET_PROGRAM_STR).expect("kash");
    let mut metas = Vec::with_capacity(12 + acc.vault_positions.len());
    metas.extend_from_slice(&[
        AccountMeta::new(acc.user, true),
        AccountMeta::new(acc.user_usdc, false),
        AccountMeta::new(acc.kset_vault, false),
        AccountMeta::new(acc.kset_mint, false),
        AccountMeta::new(acc.user_kset, false),
        AccountMeta::new_readonly(acc.kash_config, false),
        AccountMeta::new(acc.kash_market, false),
        AccountMeta::new(acc.kash_collateral, false),
        AccountMeta::new_readonly(spl, false),
        AccountMeta::new_readonly(t22, false),
        AccountMeta::new_readonly(acc.kash_event_authority, false),
        AccountMeta::new_readonly(kash_prog, false),
    ]);
    for &vp in &acc.vault_positions {
        metas.push(AccountMeta::new(vp, false));
    }
    Ok(Instruction::new_with_bytes(monolith_program, &data, metas))
}

/// Builds `0x02 kash_tranche::REDEEM_KSET_PRE_FREEZE` (`EXIT_SELL_TO_USDC`, 27 bytes, `12 + n` accounts).
pub fn build_redeem_kset_pre_freeze_sell_ix(
    monolith_program: Pubkey,
    acc: &KsetUsdcAccounts,
    units: u64,
    min_total_usdc_out: u64,
    deadline: i64,
) -> Instruction {
    let mut payload = [0u8; 25];
    payload[0..8].copy_from_slice(&units.to_le_bytes());
    payload[8] = TRANCHE_EXIT_SELL_TO_USDC;
    payload[9..17].copy_from_slice(&min_total_usdc_out.to_le_bytes());
    payload[17..25].copy_from_slice(&deadline.to_le_bytes());
    let data = pack_monolith_ix(
        module_id::KASH_TRANCHE,
        ix_tags::REDEEM_KSET_PRE_FREEZE,
        &payload,
    );

    let spl = Pubkey::from_base58(SPL_TOKEN_PROGRAM_STR).expect("spl");
    let t22 = Pubkey::from_base58(TOKEN_2022_PROGRAM_STR).expect("t22");
    let kash_prog = Pubkey::from_base58(KASH_MARKET_PROGRAM_STR).expect("kash");
    let mut metas = Vec::with_capacity(12 + acc.vault_positions.len());
    metas.extend_from_slice(&[
        AccountMeta::new(acc.user, true),
        AccountMeta::new(acc.kset_vault, false),
        AccountMeta::new(acc.kset_mint, false),
        AccountMeta::new(acc.user_kset, false),
        AccountMeta::new(acc.kash_market, false),
        AccountMeta::new_readonly(t22, false),
        AccountMeta::new_readonly(acc.kash_config, false),
        AccountMeta::new(acc.kash_collateral, false),
        AccountMeta::new(acc.user_usdc, false),
        AccountMeta::new_readonly(spl, false),
        AccountMeta::new_readonly(acc.kash_event_authority, false),
        AccountMeta::new_readonly(kash_prog, false),
    ]);
    for &vp in &acc.vault_positions {
        metas.push(AccountMeta::new(vp, false));
    }
    Instruction::new_with_bytes(monolith_program, &data, metas)
}

// =============================================================================
// Surface (c): `0x03 kash_lending` `0 bps` Fee-Surface-Gated Atomic Flash-Arb Hook
// =============================================================================

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct FlashArbGatePolicy {
    /// Minimum distinct monolith fee surfaces touched inside the atomic bracket for `0 bps` rebate.
    pub min_fee_surfaces_touched: u8,
    /// Fallback flash fee bps if an un-gated route does not cross enough fee surfaces.
    pub ungated_flash_fee_bps: u16,
}

impl Default for FlashArbGatePolicy {
    fn default() -> Self {
        Self {
            min_fee_surfaces_touched: 2,
            ungated_flash_fee_bps: 9,
        }
    }
}

#[derive(Clone, Debug)]
pub struct FlashArbAccounts {
    pub owner: Pubkey,
    pub pool: Pubkey,
    pub obligation: Pubkey,
    /// Derived from collision-free seed `b"lend_usdc"` in the unified monolith.
    pub lend_usdc_vault: Pubkey,
    pub owner_usdc_ata: Pubkey,
    pub usdc_mint: Pubkey,
    pub coll_vault: Pubkey,
    pub owner_coll_ata: Pubkey,
    pub coll_mint: Pubkey,
    pub coll_token_program: Pubkey,
    pub kash_config: Pubkey,
    pub kash_market: Pubkey,
    pub coll_vault_source: Pubkey,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct FlashArbQuote {
    pub borrow_usdc: u64,
    pub effective_flash_fee_bps: u16,
    pub flash_fee_usdc: u64,
    pub disburse_usdc: u64,
    pub distinct_fee_surfaces: u8,
    pub zero_bps_unlocked: bool,
}

/// Counts distinct monolith fee-generating module IDs touched by `inner_instructions`.
pub fn count_monolith_fee_surfaces(
    monolith_program: Pubkey,
    inner_instructions: &[Instruction],
) -> u8 {
    let mut mask = 0u16;
    for ix in inner_instructions {
        if ix.program_id == monolith_program {
            if let Some(&mod_id) = ix.data.first() {
                if (module_id::KASH_WRAP..=module_id::BLENDER_BINARY).contains(&mod_id)
                    && mod_id != module_id::KASH_LENDING
                {
                    mask |= 1u16 << mod_id;
                }
            }
        }
    }
    mask.count_ones() as u8
}

/// Computes `0 bps` fee-surface-gated atomic flash borrow and fee matching `kash_lending::flash_loop`.
pub fn quote_flash_arb_borrow(
    monolith_program: Pubkey,
    inner_instructions: &[Instruction],
    equity_usdc: u64,
    target_leverage_bps: u32,
    policy: FlashArbGatePolicy,
) -> Result<FlashArbQuote, AdapterError> {
    if equity_usdc == 0 || target_leverage_bps <= 10_000 || target_leverage_bps > 200_000 {
        return Err(AdapterError::InvalidDomain);
    }
    let surfaces = count_monolith_fee_surfaces(monolith_program, inner_instructions);
    let zero_bps_unlocked = surfaces >= policy.min_fee_surfaces_touched;
    let effective_flash_fee_bps = if zero_bps_unlocked {
        0
    } else {
        policy.ungated_flash_fee_bps
    };
    let extra_bps = (target_leverage_bps - 10_000) as u128;
    let borrow_usdc = u64::try_from((equity_usdc as u128) * extra_bps / KASH_BPS)
        .map_err(|_| AdapterError::Overflow)?;
    if borrow_usdc == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    let flash_fee_usdc = if effective_flash_fee_bps == 0 {
        0
    } else {
        u64::try_from(
            ((borrow_usdc as u128) * (effective_flash_fee_bps as u128) + (KASH_BPS - 1)) / KASH_BPS,
        )
        .map_err(|_| AdapterError::Overflow)?
    };
    let disburse_usdc = borrow_usdc
        .checked_sub(flash_fee_usdc)
        .ok_or(AdapterError::Underflow)?;
    Ok(FlashArbQuote {
        borrow_usdc,
        effective_flash_fee_bps,
        flash_fee_usdc,
        disburse_usdc,
        distinct_fee_surfaces: surfaces,
        zero_bps_unlocked,
    })
}

/// Wraps an inner multi-surface arb route in `[FLASH_LOOP_OPEN_BEGIN, ...inner, FLASH_LOOP_OPEN_END]`.
/// Enforces strict fee-surface gating when `require_zero_bps_gate` is true.
#[allow(clippy::too_many_arguments)]
pub fn build_flash_arb_wrapped_route(
    monolith_program: Pubkey,
    acc: &FlashArbAccounts,
    market_id: u64,
    outcome: u8,
    equity_usdc: u64,
    target_leverage_bps: u32,
    min_collateral_out: u64,
    deposit_collateral_amount: u64,
    inner_instructions: Vec<Instruction>,
    policy: FlashArbGatePolicy,
    require_zero_bps_gate: bool,
) -> Result<(Vec<Instruction>, FlashArbQuote), AdapterError> {
    let quote = quote_flash_arb_borrow(
        monolith_program,
        &inner_instructions,
        equity_usdc,
        target_leverage_bps,
        policy,
    )?;
    if require_zero_bps_gate && !quote.zero_bps_unlocked {
        return Err(AdapterError::FlashSurfaceGateNotMet);
    }

    let spl = Pubkey::from_base58(SPL_TOKEN_PROGRAM_STR).expect("spl");
    let ix_sysvar = Pubkey::from_base58(INSTRUCTIONS_SYSVAR_STR).expect("ix sysvar");

    // FLASH_LOOP_OPEN_BEGIN payload: 29 bytes + 2 prefix bytes = 31 bytes.
    let mut begin_payload = [0u8; 29];
    begin_payload[0..8].copy_from_slice(&market_id.to_le_bytes());
    begin_payload[8] = outcome;
    begin_payload[9..17].copy_from_slice(&equity_usdc.to_le_bytes());
    begin_payload[17..21].copy_from_slice(&target_leverage_bps.to_le_bytes());
    begin_payload[21..29].copy_from_slice(&min_collateral_out.to_le_bytes());
    let begin_data = pack_monolith_ix(
        module_id::KASH_LENDING,
        ix_tags::FLASH_LOOP_OPEN_BEGIN,
        &begin_payload,
    );
    let begin_ix = Instruction::new_with_bytes(
        monolith_program,
        &begin_data,
        vec![
            AccountMeta::new_readonly(acc.owner, true),
            AccountMeta::new(acc.pool, false),
            AccountMeta::new(acc.obligation, false),
            AccountMeta::new(acc.lend_usdc_vault, false),
            AccountMeta::new(acc.owner_usdc_ata, false),
            AccountMeta::new_readonly(acc.usdc_mint, false),
            AccountMeta::new_readonly(spl, false),
            AccountMeta::new_readonly(acc.kash_config, false),
            AccountMeta::new_readonly(acc.kash_market, false),
            AccountMeta::new_readonly(ix_sysvar, false),
            AccountMeta::new_readonly(acc.coll_vault_source, false),
        ],
    );

    // FLASH_LOOP_OPEN_END payload: 8 bytes + 2 prefix bytes = 10 bytes.
    let end_data = pack_monolith_ix(
        module_id::KASH_LENDING,
        ix_tags::FLASH_LOOP_OPEN_END,
        &deposit_collateral_amount.to_le_bytes(),
    );
    let end_ix = Instruction::new_with_bytes(
        monolith_program,
        &end_data,
        vec![
            AccountMeta::new_readonly(acc.owner, true),
            AccountMeta::new(acc.pool, false),
            AccountMeta::new(acc.obligation, false),
            AccountMeta::new(acc.coll_vault, false),
            AccountMeta::new(acc.owner_coll_ata, false),
            AccountMeta::new_readonly(acc.coll_mint, false),
            AccountMeta::new_readonly(acc.coll_token_program, false),
            AccountMeta::new_readonly(acc.kash_config, false),
            AccountMeta::new_readonly(acc.kash_market, false),
            AccountMeta::new_readonly(acc.coll_vault_source, false),
        ],
    );

    let mut out = Vec::with_capacity(inner_instructions.len() + 2);
    out.push(begin_ix);
    out.extend(inner_instructions);
    out.push(end_ix);
    Ok((out, quote))
}

// =============================================================================
// Surface (d): `0x07 toro_protocol` PR #4 Router + PR #694 Wrap + PR #1508 Cap
// =============================================================================

pub const TORO_MAX_ROUTER_FEE_BPS: u16 = 500;
pub const TORO_MAX_COMBINED_ROUTER_FEE_BPS: u16 = 5_000;
pub const TORO_PR4_AGGREGATOR_MIN_OUT: u64 = 1;

/// Exact additive `FeeLever` + PR #1508 `SlotReferenceFee` composition:
/// `min(min(base_bps, 500) + slot_ref_bps, 5_000)`.
#[inline]
pub const fn compose_router_effective_bps(base_bps: u16, slot_ref_bps: u16) -> u16 {
    let base = if base_bps > TORO_MAX_ROUTER_FEE_BPS {
        TORO_MAX_ROUTER_FEE_BPS
    } else {
        base_bps
    };
    let sum = base.saturating_add(slot_ref_bps);
    if sum > TORO_MAX_COMBINED_ROUTER_FEE_BPS {
        TORO_MAX_COMBINED_ROUTER_FEE_BPS
    } else {
        sum
    }
}

/// Exact PR #1508 quadratic repetition fee schedule (`floor * n^2` after `free` refs, capped).
#[inline]
pub fn slot_ref_schedule_bps(floor: u16, cap: u16, free: u16, n: u64) -> u16 {
    if n <= u64::from(free) {
        return 0;
    }
    let raw = u128::from(floor)
        .saturating_mul(u128::from(n))
        .saturating_mul(u128::from(n));
    let hard_cap = u128::from(cap).min(10_000);
    raw.min(hard_cap) as u16
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct StakePoolQuoteState {
    pub total_lamports: u64,
    pub pool_token_supply: u64,
    pub sol_deposit_fee: (u64, u64),
    pub sol_referral_fee_pct: u8,
    pub sol_withdrawal_fee: (u64, u64),
    pub t22_transfer_fee_bps: u16,
    pub t22_max_fee: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ToroWrapVaultQuoteState {
    pub escrow_balance: u64,
    pub wrapped_supply: u64,
    pub min_initial_wrap: u64,
    pub wrap_referral_bps: u16,
    pub unwrap_fee_bps: u16,
    pub underlying_t22_fee_bps: u16,
    pub underlying_t22_max_fee: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ToroQuoteBreakdown {
    pub amount_in: u64,
    pub amount_out: u64,
    pub router_fee_lamports: u64,
    pub referral_fee_tokens: u64,
    pub t22_transfer_fee_withheld: u64,
    pub intermediate_sol_lamports: u64,
}

fn spl_fee_floor(amount: u64, (num, den): (u64, u64)) -> u64 {
    if den == 0 || num == 0 || amount == 0 {
        return 0;
    }
    let v = (u128::from(amount) * u128::from(num)) / u128::from(den);
    u64::try_from(v).unwrap_or(u64::MAX).min(amount)
}

fn spl_fee_ceil(amount: u64, (num, den): (u64, u64)) -> u64 {
    if den == 0 || num == 0 || amount == 0 {
        return 0;
    }
    let num128 = u128::from(amount) * u128::from(num);
    let den128 = u128::from(den);
    let v = (num128 + den128 - 1) / den128;
    u64::try_from(v).unwrap_or(u64::MAX).min(amount)
}

pub fn quote_toro_lst_mint_from_wsol(
    amount_in_lamports: u64,
    pool: &StakePoolQuoteState,
    base_router_fee_bps: u16,
    slot_ref_bps: u16,
) -> Result<ToroQuoteBreakdown, AdapterError> {
    if amount_in_lamports == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    let effective_bps = compose_router_effective_bps(base_router_fee_bps, slot_ref_bps);
    let router_fee_lamports =
        u64::try_from(u128::from(amount_in_lamports) * u128::from(effective_bps) / 10_000)
            .map_err(|_| AdapterError::Overflow)?;
    let net_sol = amount_in_lamports
        .checked_sub(router_fee_lamports)
        .ok_or(AdapterError::Underflow)?;
    if net_sol == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    let gross_lst = if pool.total_lamports == 0 || pool.pool_token_supply == 0 {
        net_sol
    } else {
        u64::try_from(
            u128::from(net_sol)
                .checked_mul(u128::from(pool.pool_token_supply))
                .ok_or(AdapterError::Overflow)?
                / u128::from(pool.total_lamports),
        )
        .map_err(|_| AdapterError::Overflow)?
    };
    let deposit_fee = spl_fee_floor(gross_lst, pool.sol_deposit_fee);
    let referral_fee_tokens =
        u64::try_from(u128::from(deposit_fee) * u128::from(pool.sol_referral_fee_pct) / 100)
            .map_err(|_| AdapterError::Overflow)?;
    let amount_out = gross_lst
        .checked_sub(deposit_fee)
        .ok_or(AdapterError::Underflow)?;
    if amount_out == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    Ok(ToroQuoteBreakdown {
        amount_in: amount_in_lamports,
        amount_out,
        router_fee_lamports,
        referral_fee_tokens,
        t22_transfer_fee_withheld: 0,
        intermediate_sol_lamports: net_sol,
    })
}

pub fn quote_toro_lst_redeem_to_wsol(
    amount_in_lst: u64,
    pool: &StakePoolQuoteState,
    base_router_fee_bps: u16,
    slot_ref_bps: u16,
) -> Result<ToroQuoteBreakdown, AdapterError> {
    if amount_in_lst == 0 || pool.pool_token_supply == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    let effective_bps = compose_router_effective_bps(base_router_fee_bps, slot_ref_bps);
    let withdrawal_fee = spl_fee_ceil(amount_in_lst, pool.sol_withdrawal_fee);
    let burned_lst = amount_in_lst
        .checked_sub(withdrawal_fee)
        .ok_or(AdapterError::Underflow)?;
    if burned_lst == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    let gross_sol = u64::try_from(
        u128::from(burned_lst)
            .checked_mul(u128::from(pool.total_lamports))
            .ok_or(AdapterError::Overflow)?
            / u128::from(pool.pool_token_supply),
    )
    .map_err(|_| AdapterError::Overflow)?;
    let router_fee_lamports =
        u64::try_from(u128::from(gross_sol) * u128::from(effective_bps) / 10_000)
            .map_err(|_| AdapterError::Overflow)?;
    let amount_out = gross_sol
        .checked_sub(router_fee_lamports)
        .ok_or(AdapterError::Underflow)?;
    if amount_out == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    Ok(ToroQuoteBreakdown {
        amount_in: amount_in_lst,
        amount_out,
        router_fee_lamports,
        referral_fee_tokens: 0,
        t22_transfer_fee_withheld: 0,
        intermediate_sol_lamports: gross_sol,
    })
}

pub fn quote_toro_swap_lst_to_lst(
    amount_in_lst_a: u64,
    pool_a: &StakePoolQuoteState,
    pool_b: &StakePoolQuoteState,
    base_router_fee_bps: u16,
    slot_ref_bps: u16,
) -> Result<ToroQuoteBreakdown, AdapterError> {
    let redeem =
        quote_toro_lst_redeem_to_wsol(amount_in_lst_a, pool_a, base_router_fee_bps, slot_ref_bps)?;
    let mint = quote_toro_lst_mint_from_wsol(redeem.amount_out, pool_b, 0, 0)?;
    Ok(ToroQuoteBreakdown {
        amount_in: amount_in_lst_a,
        amount_out: mint.amount_out,
        router_fee_lamports: redeem.router_fee_lamports,
        referral_fee_tokens: mint.referral_fee_tokens,
        t22_transfer_fee_withheld: 0,
        intermediate_sol_lamports: redeem.intermediate_sol_lamports,
    })
}

pub fn quote_toro_wrap_route(
    amount_in: u64,
    vault: &ToroWrapVaultQuoteState,
) -> Result<ToroQuoteBreakdown, AdapterError> {
    if amount_in == 0 || vault.wrap_referral_bps > 100 {
        return Err(AdapterError::InvalidDomain);
    }
    let t22_fee = calc_t22_transfer_fee(
        amount_in,
        vault.underlying_t22_fee_bps,
        vault.underlying_t22_max_fee,
    );
    let actual_in = amount_in
        .checked_sub(t22_fee)
        .ok_or(AdapterError::Underflow)?;
    if actual_in == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    let total_minted = if vault.wrapped_supply == 0 {
        if actual_in < vault.min_initial_wrap {
            return Err(AdapterError::ZeroAmount);
        }
        actual_in
    } else {
        if vault.escrow_balance == 0 {
            return Err(AdapterError::ZeroDivisor);
        }
        u64::try_from(
            u128::from(actual_in)
                .checked_mul(u128::from(vault.wrapped_supply))
                .ok_or(AdapterError::Overflow)?
                / u128::from(vault.escrow_balance),
        )
        .map_err(|_| AdapterError::Overflow)?
    };
    if total_minted == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    let referral_fee_tokens =
        u64::try_from(u128::from(total_minted) * u128::from(vault.wrap_referral_bps) / 10_000)
            .map_err(|_| AdapterError::Overflow)?;
    let amount_out = total_minted
        .checked_sub(referral_fee_tokens)
        .ok_or(AdapterError::Underflow)?;
    if amount_out == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    Ok(ToroQuoteBreakdown {
        amount_in,
        amount_out,
        router_fee_lamports: 0,
        referral_fee_tokens,
        t22_transfer_fee_withheld: t22_fee,
        intermediate_sol_lamports: 0,
    })
}

pub fn quote_toro_unwrap_route(
    amount_in: u64,
    vault: &ToroWrapVaultQuoteState,
) -> Result<ToroQuoteBreakdown, AdapterError> {
    if amount_in == 0 || vault.wrapped_supply == 0 || vault.escrow_balance == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    let gross_unwrapped = u64::try_from(
        u128::from(amount_in)
            .checked_mul(u128::from(vault.escrow_balance))
            .ok_or(AdapterError::Overflow)?
            / u128::from(vault.wrapped_supply),
    )
    .map_err(|_| AdapterError::Overflow)?;
    let retained_fee =
        u64::try_from(u128::from(gross_unwrapped) * u128::from(vault.unwrap_fee_bps) / 10_000)
            .map_err(|_| AdapterError::Overflow)?;
    let sent_from_escrow = gross_unwrapped
        .checked_sub(retained_fee)
        .ok_or(AdapterError::Underflow)?;
    let t22_fee = calc_t22_transfer_fee(
        sent_from_escrow,
        vault.underlying_t22_fee_bps,
        vault.underlying_t22_max_fee,
    );
    let amount_out = sent_from_escrow
        .checked_sub(t22_fee)
        .ok_or(AdapterError::Underflow)?;
    if amount_out == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    Ok(ToroQuoteBreakdown {
        amount_in,
        amount_out,
        router_fee_lamports: 0,
        referral_fee_tokens: 0,
        t22_transfer_fee_withheld: t22_fee,
        intermediate_sol_lamports: 0,
    })
}

fn pack_toro_two_u64_ix(inner_tag: u8, amount_in: u64, min_out: u64) -> Vec<u8> {
    let mut payload = [0u8; 16];
    payload[0..8].copy_from_slice(&amount_in.to_le_bytes());
    payload[8..16].copy_from_slice(&min_out.to_le_bytes());
    pack_monolith_ix(module_id::TORO_PROTOCOL, inner_tag, &payload)
}

#[derive(Clone, Debug)]
pub struct ToroMintRouteAccounts {
    pub payer: Pubkey,
    pub swap_authority: Pubkey,
    pub wsol_source: Pubkey,
    pub lst_destination: Pubkey,
    pub wsol_mint: Pubkey,
    pub lst_mint: Pubkey,
    pub referral_token_account: Pubkey,
    pub native_token_program: Pubkey,
    pub lst_token_program: Pubkey,
    pub system_program: Pubkey,
    pub stake_pool_program: Pubkey,
    pub stake_pool: Pubkey,
    pub withdraw_authority: Pubkey,
    pub reserve_stake: Pubkey,
    pub manager_fee_account: Pubkey,
    pub sol_bridge: Pubkey,
    pub wsol_bridge: Pubkey,
}

/// Builds `0x07 toro_protocol::lst_mint_from_wsol` (18 bytes: `[0x07, 34, amount_in, min_out]`).
pub fn build_toro_lst_mint_ix(
    monolith_program: Pubkey,
    acc: &ToroMintRouteAccounts,
    amount_in: u64,
    min_out: u64,
) -> Result<Instruction, AdapterError> {
    if !is_pinned_stake_pool_program(&acc.stake_pool_program) {
        return Err(AdapterError::UnpinnedStakePoolProgram);
    }
    let data = pack_toro_two_u64_ix(ix_tags::TORO_LST_MINT_FROM_WSOL, amount_in, min_out);
    Ok(Instruction::new_with_bytes(
        monolith_program,
        &data,
        vec![
            AccountMeta::new(acc.payer, true),
            AccountMeta::new_readonly(acc.swap_authority, true),
            AccountMeta::new(acc.wsol_source, false),
            AccountMeta::new(acc.lst_destination, false),
            AccountMeta::new_readonly(acc.wsol_mint, false),
            AccountMeta::new(acc.lst_mint, false),
            AccountMeta::new(acc.referral_token_account, false),
            AccountMeta::new_readonly(acc.native_token_program, false),
            AccountMeta::new_readonly(acc.lst_token_program, false),
            AccountMeta::new_readonly(acc.system_program, false),
            AccountMeta::new_readonly(acc.stake_pool_program, false),
            AccountMeta::new(acc.stake_pool, false),
            AccountMeta::new_readonly(acc.withdraw_authority, false),
            AccountMeta::new(acc.reserve_stake, false),
            AccountMeta::new(acc.manager_fee_account, false),
            AccountMeta::new(acc.sol_bridge, false),
            AccountMeta::new(acc.wsol_bridge, false),
        ],
    ))
}

#[derive(Clone, Debug)]
pub struct ToroRedeemRouteAccounts {
    pub swap_authority: Pubkey,
    pub lst_source: Pubkey,
    pub wsol_destination: Pubkey,
    pub wsol_mint: Pubkey,
    pub lst_mint: Pubkey,
    pub lst_token_program: Pubkey,
    pub native_token_program: Pubkey,
    pub stake_pool_program: Pubkey,
    pub stake_pool: Pubkey,
    pub withdraw_authority: Pubkey,
    pub reserve_stake: Pubkey,
    pub manager_fee_account: Pubkey,
    pub clock: Pubkey,
    pub stake_history: Pubkey,
    pub stake_program: Pubkey,
}

/// Builds `0x07 toro_protocol::lst_redeem_to_wsol` (18 bytes: `[0x07, 35, amount_in, min_out]`).
pub fn build_toro_lst_redeem_ix(
    monolith_program: Pubkey,
    acc: &ToroRedeemRouteAccounts,
    amount_in: u64,
    min_out: u64,
) -> Result<Instruction, AdapterError> {
    if !is_pinned_stake_pool_program(&acc.stake_pool_program) {
        return Err(AdapterError::UnpinnedStakePoolProgram);
    }
    let data = pack_toro_two_u64_ix(ix_tags::TORO_LST_REDEEM_TO_WSOL, amount_in, min_out);
    Ok(Instruction::new_with_bytes(
        monolith_program,
        &data,
        vec![
            AccountMeta::new_readonly(acc.swap_authority, true),
            AccountMeta::new(acc.lst_source, false),
            AccountMeta::new(acc.wsol_destination, false),
            AccountMeta::new_readonly(acc.wsol_mint, false),
            AccountMeta::new(acc.lst_mint, false),
            AccountMeta::new_readonly(acc.lst_token_program, false),
            AccountMeta::new_readonly(acc.native_token_program, false),
            AccountMeta::new_readonly(acc.stake_pool_program, false),
            AccountMeta::new(acc.stake_pool, false),
            AccountMeta::new_readonly(acc.withdraw_authority, false),
            AccountMeta::new(acc.reserve_stake, false),
            AccountMeta::new(acc.manager_fee_account, false),
            AccountMeta::new_readonly(acc.clock, false),
            AccountMeta::new_readonly(acc.stake_history, false),
            AccountMeta::new_readonly(acc.stake_program, false),
        ],
    ))
}

#[derive(Clone, Debug)]
pub struct ToroSwapLstAccounts {
    pub swap_authority: Pubkey,
    pub lst_a_source: Pubkey,
    pub lst_b_destination: Pubkey,
    pub sol_bridge: Pubkey,
    pub system_program: Pubkey,
    pub clock: Pubkey,
    pub stake_history: Pubkey,
    pub stake_program: Pubkey,
    pub lst_a_mint: Pubkey,
    pub lst_a_token_program: Pubkey,
    pub pool_a_program: Pubkey,
    pub pool_a: Pubkey,
    pub pool_a_withdraw_authority: Pubkey,
    pub pool_a_reserve_stake: Pubkey,
    pub pool_a_manager_fee_account: Pubkey,
    pub lst_b_mint: Pubkey,
    pub lst_b_token_program: Pubkey,
    pub pool_b_program: Pubkey,
    pub pool_b: Pubkey,
    pub pool_b_withdraw_authority: Pubkey,
    pub pool_b_reserve_stake: Pubkey,
    pub pool_b_manager_fee_account: Pubkey,
    pub pool_b_referral_token_account: Pubkey,
}

/// Builds `0x07 toro_protocol::swap_lst_to_lst` (18 bytes: `[0x07, 36, amount_in, min_out]`).
pub fn build_toro_swap_lst_to_lst_ix(
    monolith_program: Pubkey,
    acc: &ToroSwapLstAccounts,
    amount_in: u64,
    min_out: u64,
) -> Result<Instruction, AdapterError> {
    if !is_pinned_stake_pool_program(&acc.pool_a_program)
        || !is_pinned_stake_pool_program(&acc.pool_b_program)
    {
        return Err(AdapterError::UnpinnedStakePoolProgram);
    }
    let data = pack_toro_two_u64_ix(ix_tags::TORO_SWAP_LST_TO_LST, amount_in, min_out);
    Ok(Instruction::new_with_bytes(
        monolith_program,
        &data,
        vec![
            AccountMeta::new_readonly(acc.swap_authority, true),
            AccountMeta::new(acc.lst_a_source, false),
            AccountMeta::new(acc.lst_b_destination, false),
            AccountMeta::new(acc.sol_bridge, false),
            AccountMeta::new_readonly(acc.system_program, false),
            AccountMeta::new_readonly(acc.clock, false),
            AccountMeta::new_readonly(acc.stake_history, false),
            AccountMeta::new_readonly(acc.stake_program, false),
            AccountMeta::new(acc.lst_a_mint, false),
            AccountMeta::new_readonly(acc.lst_a_token_program, false),
            AccountMeta::new_readonly(acc.pool_a_program, false),
            AccountMeta::new(acc.pool_a, false),
            AccountMeta::new_readonly(acc.pool_a_withdraw_authority, false),
            AccountMeta::new(acc.pool_a_reserve_stake, false),
            AccountMeta::new(acc.pool_a_manager_fee_account, false),
            AccountMeta::new(acc.lst_b_mint, false),
            AccountMeta::new_readonly(acc.lst_b_token_program, false),
            AccountMeta::new_readonly(acc.pool_b_program, false),
            AccountMeta::new(acc.pool_b, false),
            AccountMeta::new_readonly(acc.pool_b_withdraw_authority, false),
            AccountMeta::new(acc.pool_b_reserve_stake, false),
            AccountMeta::new(acc.pool_b_manager_fee_account, false),
            AccountMeta::new(acc.pool_b_referral_token_account, false),
        ],
    ))
}

#[derive(Clone, Debug)]
pub struct ToroWrapRouteAccounts {
    pub swap_authority: Pubkey,
    pub wrap_vault: Pubkey,
    pub unwrapped_mint: Pubkey,
    pub unwrapped_token_program: Pubkey,
    pub wrapped_mint: Pubkey,
    pub wrapped_token_program: Pubkey,
    pub escrow: Pubkey,
    pub user_unwrapped_account: Pubkey,
    pub user_wrapped_account: Pubkey,
    pub referrer_wrapped_account: Pubkey,
}

/// Builds `0x07 toro_protocol::wrap_route` (18 bytes: `[0x07, 37, amount_in, min_out]`, 10 accounts).
pub fn build_toro_wrap_route_ix(
    monolith_program: Pubkey,
    acc: &ToroWrapRouteAccounts,
    amount_in: u64,
    min_out: u64,
) -> Instruction {
    let data = pack_toro_two_u64_ix(ix_tags::TORO_WRAP_ROUTE, amount_in, min_out);
    Instruction::new_with_bytes(
        monolith_program,
        &data,
        vec![
            AccountMeta::new_readonly(acc.swap_authority, true),
            AccountMeta::new(acc.wrap_vault, false),
            AccountMeta::new(acc.unwrapped_mint, false),
            AccountMeta::new_readonly(acc.unwrapped_token_program, false),
            AccountMeta::new(acc.wrapped_mint, false),
            AccountMeta::new_readonly(acc.wrapped_token_program, false),
            AccountMeta::new(acc.escrow, false),
            AccountMeta::new(acc.user_unwrapped_account, false),
            AccountMeta::new(acc.user_wrapped_account, false),
            AccountMeta::new(acc.referrer_wrapped_account, false),
        ],
    )
}

/// Builds `0x07 toro_protocol::unwrap_route` (18 bytes: `[0x07, 38, amount_in, min_out]`, 9 accounts).
pub fn build_toro_unwrap_route_ix(
    monolith_program: Pubkey,
    acc: &ToroWrapRouteAccounts,
    amount_in: u64,
    min_out: u64,
) -> Instruction {
    let data = pack_toro_two_u64_ix(ix_tags::TORO_UNWRAP_ROUTE, amount_in, min_out);
    Instruction::new_with_bytes(
        monolith_program,
        &data,
        vec![
            AccountMeta::new_readonly(acc.swap_authority, true),
            AccountMeta::new(acc.wrap_vault, false),
            AccountMeta::new_readonly(acc.unwrapped_mint, false),
            AccountMeta::new_readonly(acc.unwrapped_token_program, false),
            AccountMeta::new(acc.wrapped_mint, false),
            AccountMeta::new_readonly(acc.wrapped_token_program, false),
            AccountMeta::new(acc.escrow, false),
            AccountMeta::new(acc.user_wrapped_account, false),
            AccountMeta::new(acc.user_unwrapped_account, false),
        ],
    )
}

// =============================================================================
// Surface (e): `0x0A blender_binary` Gaussian `pm-AMM` + Kash Cross-Venue Basis
// =============================================================================

pub const PM_WAD: u64 = 1_000_000_000;
const PM_WAD_U128: u128 = PM_WAD as u128;
const PM_WAD_I128: i128 = PM_WAD as i128;
const PM_BPS: u64 = 10_000;
const LN2_WAD: u128 = 693_147_181;
const INV_SQRT_2PI_WAD: u128 = 398_942_280;

// Abramowitz & Stegun 7.1.26 constants scaled by 10^9 (matching `blender-math/src/pm_amm.rs`).
const AS_P: u128 = 231_641_900;
const AS_B1: i128 = 319_381_530;
const AS_B2: i128 = -356_563_782;
const AS_B3: i128 = 1_781_477_937;
const AS_B4: i128 = -1_821_255_978;
const AS_B5: i128 = 1_330_274_429;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PmAmmBuyQuote {
    pub pairs_minted: u64,
    pub swap_out: u64,
    pub total_outcome_out: u64,
    pub fee_tokens: u64,
    pub new_r_target: u64,
    pub new_r_other: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PmAmmSellQuote {
    pub pairs_merged: u64,
    pub collateral_out: u64,
    pub fee_tokens: u64,
    pub new_r_in: u64,
    pub new_r_other: u64,
}

pub fn check_pm_amm_solvency(
    escrow_balance: u64,
    pass_circ: u64,
    fail_circ: u64,
    unit_collateral: u64,
) -> Result<(), AdapterError> {
    let max_circ = pass_circ.max(fail_circ) as u128;
    let required = max_circ
        .checked_mul(unit_collateral as u128)
        .ok_or(AdapterError::Overflow)?;
    if (escrow_balance as u128) < required {
        return Err(AdapterError::SolvencyViolation);
    }
    Ok(())
}

/// Deterministic integer `exp(-u)` scaled by `PM_WAD = 10^9` (exact match to `blender-math`).
pub fn exp_neg_wad(u_wad: u128) -> u64 {
    if u_wad == 0 {
        return PM_WAD;
    }
    if u_wad >= 21u128.wrapping_mul(PM_WAD_U128) {
        return 0;
    }
    let k = u_wad.wrapping_div(LN2_WAD);
    if k >= 31 {
        return 0;
    }
    let r = u_wad.wrapping_rem(LN2_WAD);
    let r2 = r.wrapping_mul(r).wrapping_div(PM_WAD_U128);
    let r3 = r2.wrapping_mul(r).wrapping_div(PM_WAD_U128);
    let r4 = r3.wrapping_mul(r).wrapping_div(PM_WAD_U128);
    let r5 = r4.wrapping_mul(r).wrapping_div(PM_WAD_U128);
    let r6 = r5.wrapping_mul(r).wrapping_div(PM_WAD_U128);
    let r7 = r6.wrapping_mul(r).wrapping_div(PM_WAD_U128);

    let pos = PM_WAD_U128
        .wrapping_add(r2.wrapping_div(2))
        .wrapping_add(r4.wrapping_div(24))
        .wrapping_add(r6.wrapping_div(720));
    let neg = r
        .wrapping_add(r3.wrapping_div(6))
        .wrapping_add(r5.wrapping_div(120))
        .wrapping_add(r7.wrapping_div(5040));

    let exp_r = pos.saturating_sub(neg);
    (exp_r >> (k as u32)) as u64
}

/// Deterministic Standard Normal PDF `phi(z)` scaled by `10^9`.
pub fn normal_pdf_wad(z_wad: i128) -> u64 {
    let abs_z = z_wad.unsigned_abs();
    if abs_z >= 6_500_000_000 {
        return 0;
    }
    let z2_half = abs_z
        .wrapping_mul(abs_z)
        .wrapping_div(PM_WAD_U128.wrapping_mul(2));
    let e = exp_neg_wad(z2_half) as u128;
    e.wrapping_mul(INV_SQRT_2PI_WAD).wrapping_div(PM_WAD_U128) as u64
}

/// Deterministic Standard Normal CDF `Phi(z)` scaled by `10^9` via Abramowitz & Stegun 7.1.26.
pub fn normal_cdf_wad(z_wad: i128) -> u64 {
    if z_wad == 0 {
        return PM_WAD / 2;
    }
    let is_neg = z_wad < 0;
    let abs_z = z_wad.unsigned_abs();
    if abs_z >= 6_500_000_000 {
        return if is_neg { 0 } else { PM_WAD };
    }
    let pz = abs_z.wrapping_mul(AS_P).wrapping_div(PM_WAD_U128);
    let denom = PM_WAD_U128.wrapping_add(pz);
    let t = (PM_WAD_U128.wrapping_mul(PM_WAD_U128)).wrapping_div(denom) as i128;

    let mut acc = AS_B5;
    acc = AS_B4.wrapping_add(acc.wrapping_mul(t) / PM_WAD_I128);
    acc = AS_B3.wrapping_add(acc.wrapping_mul(t) / PM_WAD_I128);
    acc = AS_B2.wrapping_add(acc.wrapping_mul(t) / PM_WAD_I128);
    acc = AS_B1.wrapping_add(acc.wrapping_mul(t) / PM_WAD_I128);
    let poly = acc.wrapping_mul(t) / PM_WAD_I128;

    let pdf = normal_pdf_wad(abs_z as i128) as i128;
    let tail = (pdf.wrapping_mul(poly) / PM_WAD_I128).clamp(0, PM_WAD_I128 / 2) as u64;
    let phi_pos = PM_WAD.saturating_sub(tail);
    if is_neg {
        PM_WAD.saturating_sub(phi_pos)
    } else {
        phi_pos
    }
}

pub fn dynamic_pm_amm_liquidity(
    l0: u64,
    remaining_secs: u64,
    initial_span_secs: u64,
    l_min: u64,
) -> Result<u64, AdapterError> {
    if l0 == 0 {
        return Err(AdapterError::InvalidDomain);
    }
    let span = initial_span_secs.max(1) as u128;
    let rem = remaining_secs.clamp(1, span as u64) as u128;
    let ratio_12 = rem.wrapping_mul(1_000_000_000_000).wrapping_div(span);
    let sqrt_6 = isqrt_u128(ratio_12);
    let l_t = (l0 as u128).wrapping_mul(sqrt_6).wrapping_div(1_000_000) as u64;
    Ok(l_t.max(l_min.min(l0)).max(1))
}

pub fn gaussian_pm_amm_invariant_wad(
    x: u64,
    y: u64,
    liquidity_l: u64,
) -> Result<i128, AdapterError> {
    if liquidity_l == 0 {
        return Err(AdapterError::InvalidDomain);
    }
    let diff = (y as i128).wrapping_sub(x as i128);
    let l = liquidity_l as i128;
    let z_wad = diff
        .checked_mul(PM_WAD_I128)
        .ok_or(AdapterError::Overflow)?
        / l;
    let cdf = normal_cdf_wad(z_wad) as i128;
    let pdf = normal_pdf_wad(z_wad) as i128;
    let term1 = diff.checked_mul(cdf).ok_or(AdapterError::Overflow)?;
    let term2 = l.checked_mul(pdf).ok_or(AdapterError::Overflow)?;
    let term3 = (y as i128)
        .checked_mul(PM_WAD_I128)
        .ok_or(AdapterError::Overflow)?;
    term1
        .checked_add(term2)
        .and_then(|v| v.checked_sub(term3))
        .ok_or(AdapterError::Overflow)
}

pub fn gaussian_pm_amm_prob_pass_wad(
    r_pass: u64,
    r_fail: u64,
    liquidity_l: u64,
) -> Result<u64, AdapterError> {
    if liquidity_l == 0 {
        return Err(AdapterError::InvalidDomain);
    }
    let diff = (r_fail as i128).wrapping_sub(r_pass as i128);
    let z_wad = diff
        .checked_mul(PM_WAD_I128)
        .ok_or(AdapterError::Overflow)?
        / (liquidity_l as i128);
    Ok(normal_cdf_wad(z_wad))
}

fn mul_div_ceil_u64(a: u64, b: u64, den: u64) -> Result<u64, AdapterError> {
    if den == 0 {
        return Err(AdapterError::ZeroDivisor);
    }
    let prod = (a as u128) * (b as u128);
    let q = (prod + (den as u128) - 1) / (den as u128);
    u64::try_from(q).map_err(|_| AdapterError::Overflow)
}

pub fn gaussian_pm_amm_buy_outcome(
    collateral_in: u64,
    unit_collateral: u64,
    r_target: u64,
    r_other: u64,
    liquidity_l: u64,
    fee_bps: u16,
) -> Result<PmAmmBuyQuote, AdapterError> {
    if unit_collateral == 0 || liquidity_l == 0 || fee_bps as u64 >= PM_BPS {
        return Err(AdapterError::InvalidDomain);
    }
    if r_target == 0 || r_other == 0 {
        return Err(AdapterError::InsufficientLiquidity);
    }
    let pairs = collateral_in / unit_collateral;
    if pairs == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    let fee_tokens = mul_div_ceil_u64(pairs, fee_bps as u64, PM_BPS)?;
    let d_eff = pairs
        .checked_sub(fee_tokens)
        .ok_or(AdapterError::Underflow)?;

    let f_init = gaussian_pm_amm_invariant_wad(r_target, r_other, liquidity_l)?;
    let y_new = r_other.checked_add(d_eff).ok_or(AdapterError::Overflow)?;

    let mut lo = 0u64;
    let mut hi = r_target;
    if gaussian_pm_amm_invariant_wad(0, y_new, liquidity_l)? <= f_init {
        lo = r_target;
    } else {
        let mut iter = 0u8;
        while lo.wrapping_add(1) < hi && iter < 8 {
            iter += 1;
            let mid = lo + (hi - lo) / 2;
            let x_mid = r_target - mid;
            let f_mid = gaussian_pm_amm_invariant_wad(x_mid, y_new, liquidity_l)?;
            if f_mid <= f_init {
                lo = mid;
                let diff = (y_new as i128).wrapping_sub(x_mid as i128);
                let z = diff.saturating_mul(PM_WAD_I128) / (liquidity_l as i128);
                let slope = (normal_cdf_wad(z) as i128).max(1);
                let gap = f_init.wrapping_sub(f_mid);
                let step = (gap / slope) as u64;
                let cand = mid.saturating_add(step).min(hi - 1);
                if cand > lo {
                    let f_cand = gaussian_pm_amm_invariant_wad(r_target - cand, y_new, liquidity_l)?;
                    if f_cand <= f_init {
                        lo = cand;
                    } else {
                        hi = cand;
                    }
                }
            } else {
                hi = mid;
            }
        }
        while lo.wrapping_add(1) < hi {
            let mid = lo + (hi - lo) / 2;
            let f_mid = gaussian_pm_amm_invariant_wad(r_target - mid, y_new, liquidity_l)?;
            if f_mid <= f_init {
                lo = mid;
            } else {
                hi = mid;
            }
        }
    }

    let swap_out = lo;
    let total_outcome_out = pairs
        .checked_add(swap_out)
        .ok_or(AdapterError::Overflow)?;
    let new_r_target = r_target
        .checked_sub(swap_out)
        .ok_or(AdapterError::Underflow)?;
    let new_r_other = r_other.checked_add(pairs).ok_or(AdapterError::Overflow)?;
    Ok(PmAmmBuyQuote {
        pairs_minted: pairs,
        swap_out,
        total_outcome_out,
        fee_tokens,
        new_r_target,
        new_r_other,
    })
}

pub fn gaussian_pm_amm_sell_outcome(
    outcome_in: u64,
    unit_collateral: u64,
    r_in: u64,
    r_other: u64,
    liquidity_l: u64,
    fee_bps: u16,
) -> Result<PmAmmSellQuote, AdapterError> {
    if outcome_in == 0 || unit_collateral == 0 || liquidity_l == 0 || fee_bps as u64 >= PM_BPS {
        return Err(AdapterError::InvalidDomain);
    }
    if r_in == 0 || r_other == 0 {
        return Err(AdapterError::InsufficientLiquidity);
    }
    let fee_tokens = mul_div_ceil_u64(outcome_in, fee_bps as u64, PM_BPS)?;
    let d_eff = outcome_in
        .checked_sub(fee_tokens)
        .ok_or(AdapterError::Underflow)?;
    let f_init = gaussian_pm_amm_invariant_wad(r_in, r_other, liquidity_l)?;
    let x_after_in = r_in.checked_add(d_eff).ok_or(AdapterError::Overflow)?;
    let f_after_in = gaussian_pm_amm_invariant_wad(x_after_in, r_other, liquidity_l)?;
    let delta_f = f_init.saturating_sub(f_after_in);
    let k = if delta_f <= 0 {
        0u64
    } else {
        ((delta_f / PM_WAD_I128) as u64)
            .min(r_other)
            .min(outcome_in)
    };
    let collateral_out = k
        .checked_mul(unit_collateral)
        .ok_or(AdapterError::Overflow)?;
    let new_r_in = r_in
        .checked_add(outcome_in)
        .and_then(|v| v.checked_sub(k))
        .ok_or(AdapterError::Overflow)?;
    let new_r_other = r_other.checked_sub(k).ok_or(AdapterError::Underflow)?;
    Ok(PmAmmSellQuote {
        pairs_merged: k,
        collateral_out,
        fee_tokens,
        new_r_in,
        new_r_other,
    })
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CrossVenueBasisDirection {
    BuyKashSellPmAmm,
    BuyPmAmmSellKash,
    NoArb,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CrossVenueBasisSpread {
    pub kash_prob_bps: u16,
    pub pm_amm_prob_bps: u16,
    pub gross_spread_bps: u16,
    pub total_fee_hurdle_bps: u16,
    pub net_edge_bps: i32,
    pub direction: CrossVenueBasisDirection,
}

/// Computes exact Kash L2 vs `0x0A blender_binary` Gaussian `pm-AMM` cross-venue basis spread.
pub fn compute_kash_vs_pm_amm_basis(
    kash_l2_prob_pass_wad_1e18: u128,
    pm_amm_prob_pass_wad_1e9: u64,
    kash_entry_fee_bps: u16,
    pm_amm_fee_bps: u16,
) -> CrossVenueBasisSpread {
    let kash_prob_bps = ((kash_l2_prob_pass_wad_1e18 * 10_000) / KASH_WAD).min(10_000) as u16;
    let pm_amm_prob_bps = (((pm_amm_prob_pass_wad_1e9 as u128) * 10_000) / PM_WAD_U128).min(10_000) as u16;
    let gross_spread_bps = kash_prob_bps.abs_diff(pm_amm_prob_bps);
    let total_fee_hurdle_bps = kash_entry_fee_bps.saturating_add(pm_amm_fee_bps);
    let net_edge_bps = (gross_spread_bps as i32) - (total_fee_hurdle_bps as i32);
    let direction = if net_edge_bps <= 0 {
        CrossVenueBasisDirection::NoArb
    } else if kash_prob_bps < pm_amm_prob_bps {
        CrossVenueBasisDirection::BuyKashSellPmAmm
    } else {
        CrossVenueBasisDirection::BuyPmAmmSellKash
    };
    CrossVenueBasisSpread {
        kash_prob_bps,
        pm_amm_prob_bps,
        gross_spread_bps,
        total_fee_hurdle_bps,
        net_edge_bps,
        direction,
    }
}

#[derive(Clone, Debug)]
pub struct BinarySplitMergeAccounts {
    pub user: Pubkey,
    pub binary_market: Pubkey,
    pub collateral_mint: Pubkey,
    pub collateral_escrow: Pubkey,
    pub pass_mint: Pubkey,
    pub fail_mint: Pubkey,
    pub user_collateral_account: Pubkey,
    pub user_pass_account: Pubkey,
    pub user_fail_account: Pubkey,
    pub token_program: Pubkey,
}

/// Builds `0x0A blender_binary::split_mint` (10 bytes: `[0x0A, 0x01, pairs:u64]`, 10 accounts).
pub fn build_binary_split_mint_ix(
    monolith_program: Pubkey,
    acc: &BinarySplitMergeAccounts,
    pairs: u64,
) -> Instruction {
    let data = pack_monolith_ix(
        module_id::BLENDER_BINARY,
        ix_tags::BINARY_SPLIT_MINT,
        &pairs.to_le_bytes(),
    );
    Instruction::new_with_bytes(
        monolith_program,
        &data,
        vec![
            AccountMeta::new_readonly(acc.user, true),
            AccountMeta::new(acc.binary_market, false),
            AccountMeta::new_readonly(acc.collateral_mint, false),
            AccountMeta::new(acc.collateral_escrow, false),
            AccountMeta::new(acc.pass_mint, false),
            AccountMeta::new(acc.fail_mint, false),
            AccountMeta::new(acc.user_collateral_account, false),
            AccountMeta::new(acc.user_pass_account, false),
            AccountMeta::new(acc.user_fail_account, false),
            AccountMeta::new_readonly(acc.token_program, false),
        ],
    )
}

/// Builds `0x0A blender_binary::merge_burn` (10 bytes: `[0x0A, 0x02, pairs:u64]`, 10 accounts).
pub fn build_binary_merge_burn_ix(
    monolith_program: Pubkey,
    acc: &BinarySplitMergeAccounts,
    pairs: u64,
) -> Instruction {
    let data = pack_monolith_ix(
        module_id::BLENDER_BINARY,
        ix_tags::BINARY_MERGE_BURN,
        &pairs.to_le_bytes(),
    );
    Instruction::new_with_bytes(
        monolith_program,
        &data,
        vec![
            AccountMeta::new_readonly(acc.user, true),
            AccountMeta::new(acc.binary_market, false),
            AccountMeta::new_readonly(acc.collateral_mint, false),
            AccountMeta::new(acc.collateral_escrow, false),
            AccountMeta::new(acc.pass_mint, false),
            AccountMeta::new(acc.fail_mint, false),
            AccountMeta::new(acc.user_collateral_account, false),
            AccountMeta::new(acc.user_pass_account, false),
            AccountMeta::new(acc.user_fail_account, false),
            AccountMeta::new_readonly(acc.token_program, false),
        ],
    )
}

#[derive(Clone, Debug)]
pub struct BinaryAmmTradeAccounts {
    pub trader: Pubkey,
    pub binary_market: Pubkey,
    pub collateral_mint: Pubkey,
    pub collateral_escrow: Pubkey,
    pub pass_mint: Pubkey,
    pub fail_mint: Pubkey,
    pub amm_pass_vault: Pubkey,
    pub amm_fail_vault: Pubkey,
    pub trader_collateral_account: Pubkey,
    pub trader_outcome_account: Pubkey,
    pub token_program: Pubkey,
}

/// Builds `0x0A blender_binary::buy_outcome_amm` (19 bytes: `[0x0A, 0x05, collateral_in:u64, buy_pass:u8, min_outcome_out:u64]`).
pub fn build_binary_buy_outcome_amm_ix(
    monolith_program: Pubkey,
    acc: &BinaryAmmTradeAccounts,
    collateral_in: u64,
    buy_pass: bool,
    min_outcome_out: u64,
) -> Instruction {
    let mut payload = [0u8; 17];
    payload[0..8].copy_from_slice(&collateral_in.to_le_bytes());
    payload[8] = u8::from(buy_pass);
    payload[9..17].copy_from_slice(&min_outcome_out.to_le_bytes());
    let data = pack_monolith_ix(
        module_id::BLENDER_BINARY,
        ix_tags::BINARY_BUY_OUTCOME_AMM,
        &payload,
    );
    Instruction::new_with_bytes(
        monolith_program,
        &data,
        vec![
            AccountMeta::new_readonly(acc.trader, true),
            AccountMeta::new(acc.binary_market, false),
            AccountMeta::new_readonly(acc.collateral_mint, false),
            AccountMeta::new(acc.collateral_escrow, false),
            AccountMeta::new(acc.pass_mint, false),
            AccountMeta::new(acc.fail_mint, false),
            AccountMeta::new(acc.amm_pass_vault, false),
            AccountMeta::new(acc.amm_fail_vault, false),
            AccountMeta::new(acc.trader_collateral_account, false),
            AccountMeta::new(acc.trader_outcome_account, false),
            AccountMeta::new_readonly(acc.token_program, false),
        ],
    )
}

/// Builds `0x0A blender_binary::sell_outcome_amm` (19 bytes: `[0x0A, 0x06, outcome_in:u64, sell_pass:u8, min_collateral_out:u64]`).
pub fn build_binary_sell_outcome_amm_ix(
    monolith_program: Pubkey,
    acc: &BinaryAmmTradeAccounts,
    outcome_in: u64,
    sell_pass: bool,
    min_collateral_out: u64,
) -> Instruction {
    let mut payload = [0u8; 17];
    payload[0..8].copy_from_slice(&outcome_in.to_le_bytes());
    payload[8] = u8::from(sell_pass);
    payload[9..17].copy_from_slice(&min_collateral_out.to_le_bytes());
    let data = pack_monolith_ix(
        module_id::BLENDER_BINARY,
        ix_tags::BINARY_SELL_OUTCOME_AMM,
        &payload,
    );
    Instruction::new_with_bytes(
        monolith_program,
        &data,
        vec![
            AccountMeta::new_readonly(acc.trader, true),
            AccountMeta::new(acc.binary_market, false),
            AccountMeta::new_readonly(acc.collateral_mint, false),
            AccountMeta::new(acc.collateral_escrow, false),
            AccountMeta::new(acc.pass_mint, false),
            AccountMeta::new(acc.fail_mint, false),
            AccountMeta::new(acc.amm_pass_vault, false),
            AccountMeta::new(acc.amm_fail_vault, false),
            AccountMeta::new(acc.trader_collateral_account, false),
            AccountMeta::new(acc.trader_outcome_account, false),
            AccountMeta::new_readonly(acc.token_program, false),
        ],
    )
}

// =============================================================================
// Custom `WhirlpoolsConfig` Discovery & Direct Routing Hook (100% Fee Retention)
// =============================================================================

/// Decoded live header of an Orca `Whirlpool` account for custom `WhirlpoolsConfig` discovery.
/// Matches `programs/kash_blender_bridge/src/adapters/whirlpool.rs` offsets byte-for-byte.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DecodedWhirlpoolHeader {
    pub whirlpools_config: Pubkey,
    pub tick_spacing: u16,
    /// Fee rate scaled by `1_000_000` (`100` = `1 bps`; mutable in 1 slot on custom configs!).
    pub fee_rate: u16,
    /// Protocol fee share scaled by `10_000` (100% retained by custom `collect_protocol_fees_authority`).
    pub protocol_fee_rate: u16,
    pub liquidity: u128,
    pub sqrt_price_x64: u128,
    pub tick_current_index: i32,
    pub token_mint_a: Pubkey,
    pub token_vault_a: Pubkey,
    pub token_mint_b: Pubkey,
    pub token_vault_b: Pubkey,
}

impl DecodedWhirlpoolHeader {
    pub fn decode(data: &[u8]) -> Result<Self, AdapterError> {
        if data.len() < ORCA_WHIRLPOOL_MIN_LEN || data[0..8] != ORCA_WHIRLPOOL_DISC {
            return Err(AdapterError::InvalidAccountData);
        }
        let rd_pk = |off: usize| -> Pubkey {
            let mut b = [0u8; 32];
            b.copy_from_slice(&data[off..off + 32]);
            Pubkey(b)
        };
        Ok(Self {
            whirlpools_config: rd_pk(8),
            tick_spacing: u16::from_le_bytes(data[41..43].try_into().unwrap()),
            fee_rate: u16::from_le_bytes(data[45..47].try_into().unwrap()),
            protocol_fee_rate: u16::from_le_bytes(data[47..49].try_into().unwrap()),
            liquidity: u128::from_le_bytes(data[49..65].try_into().unwrap()),
            sqrt_price_x64: u128::from_le_bytes(data[65..81].try_into().unwrap()),
            tick_current_index: i32::from_le_bytes(data[81..85].try_into().unwrap()),
            token_mint_a: rd_pk(101),
            token_vault_a: rd_pk(133),
            token_mint_b: rd_pk(181),
            token_vault_b: rd_pk(213),
        })
    }
}

/// Custom `WhirlpoolsConfig` discovery filter so Jupiter/OKX indexers pick up all pools under
/// grandfathered custom `WhirlpoolsConfig`s (0% Orca DAO cut, 1-slot `set_fee_rate`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CustomWhirlpoolsConfigFilter {
    pub allowed_configs: Vec<Pubkey>,
    pub allow_token_2022_transfer_fee: bool,
}

impl CustomWhirlpoolsConfigFilter {
    pub fn matches_pool_bytes(&self, data: &[u8]) -> Result<DecodedWhirlpoolHeader, AdapterError> {
        let hdr = DecodedWhirlpoolHeader::decode(data)?;
        if !self.allowed_configs.contains(&hdr.whirlpools_config) {
            return Err(AdapterError::UnsupportedMintPair);
        }
        Ok(hdr)
    }
}

#[derive(Clone, Debug)]
pub struct CustomWhirlpoolAmmSnapshot {
    pub pool: Pubkey,
    pub whirlpools_config: Pubkey,
    pub fee_authority: Pubkey,
    pub collect_protocol_fees_authority: Pubkey,
    pub is_custom_config: bool,
    pub token_mint_a: Pubkey,
    pub token_mint_b: Pubkey,
    pub token_program_a: Pubkey,
    pub token_program_b: Pubkey,
    pub token_vault_a: Pubkey,
    pub token_vault_b: Pubkey,
    pub tick_arrays: [Pubkey; 3],
    pub oracle: Pubkey,
    pub fee_rate: u16,
    pub protocol_fee_rate: u16,
    pub liquidity: u128,
    pub sqrt_price_x64: u128,
    pub t22_fee_a_bps: u16,
    pub t22_max_fee_a: u64,
    pub t22_fee_b_bps: u16,
    pub t22_max_fee_b: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CustomWhirlpoolQuote {
    pub in_amount: u64,
    pub out_amount: u64,
    pub input_t22_fee: u64,
    pub pool_fee_in: u64,
    pub output_t22_fee: u64,
    pub effective_total_bps: u16,
    /// Retained protocol + LP fee share in bps of total fee (`10_000` = 100.00% on custom config).
    pub fee_retention_bps: u16,
}

/// Deterministic constant-liquidity Q64.64 single-tick quote for custom `WhirlpoolsConfig` pools
/// (accounting for Token-2022 transfer fees on both input and output mints plus 1-slot `fee_rate`).
pub fn quote_custom_whirlpool_swap(
    snap: &CustomWhirlpoolAmmSnapshot,
    amount_in: u64,
    a_to_b: bool,
) -> Result<CustomWhirlpoolQuote, AdapterError> {
    if amount_in == 0 || snap.liquidity == 0 || snap.sqrt_price_x64 == 0 {
        return Err(AdapterError::InsufficientLiquidity);
    }
    let (in_t22_bps, in_t22_max, out_t22_bps, out_t22_max) = if a_to_b {
        (
            snap.t22_fee_a_bps,
            snap.t22_max_fee_a,
            snap.t22_fee_b_bps,
            snap.t22_max_fee_b,
        )
    } else {
        (
            snap.t22_fee_b_bps,
            snap.t22_max_fee_b,
            snap.t22_fee_a_bps,
            snap.t22_max_fee_a,
        )
    };
    let input_t22_fee = calc_t22_transfer_fee(amount_in, in_t22_bps, in_t22_max);
    let net_in_after_t22 = amount_in
        .checked_sub(input_t22_fee)
        .ok_or(AdapterError::Underflow)?;
    if net_in_after_t22 == 0 {
        return Err(AdapterError::ZeroAmount);
    }
    let pool_fee_u128 = ((net_in_after_t22 as u128)
        .checked_mul(snap.fee_rate as u128)
        .ok_or(AdapterError::Overflow)?
        + (ORCA_FEE_RATE_DENOM - 1))
        / ORCA_FEE_RATE_DENOM;
    let pool_fee_in = u64::try_from(pool_fee_u128).map_err(|_| AdapterError::Overflow)?;
    let dx = net_in_after_t22
        .checked_sub(pool_fee_in)
        .ok_or(AdapterError::Underflow)?;
    if dx == 0 {
        return Err(AdapterError::ZeroAmount);
    }

    let q64 = U256::from_u128(1u128 << 64);
    let l256 = U256::from_u128(snap.liquidity);
    let sp256 = U256::from_u128(snap.sqrt_price_x64);
    let dx256 = U256::from_u64(dx);

    let gross_out_u256 = if a_to_b {
        let dx_sp_q64 = dx256.mul_div(sp256, q64)?;
        let denom = l256.checked_add(dx_sp_q64).ok_or(AdapterError::Overflow)?;
        let next_sp = l256.mul_div(sp256, denom)?;
        let delta_sp = sp256.checked_sub(next_sp).ok_or(AdapterError::Underflow)?;
        l256.mul_div(delta_sp, q64)?
    } else {
        let delta_sp = dx256.mul_div(q64, l256)?;
        let next_sp = sp256.checked_add(delta_sp).ok_or(AdapterError::Overflow)?;
        let step1 = l256.mul_div(delta_sp, next_sp)?;
        step1.mul_div(q64, sp256)?
    };
    let gross_out = gross_out_u256
        .to_u64_checked()
        .ok_or(AdapterError::Overflow)?;
    let output_t22_fee = calc_t22_transfer_fee(gross_out, out_t22_bps, out_t22_max);
    let out_amount = gross_out
        .checked_sub(output_t22_fee)
        .ok_or(AdapterError::Underflow)?;
    if out_amount == 0 {
        return Err(AdapterError::ZeroAmount);
    }

    let pool_fee_bps = (snap.fee_rate as u32) / 100;
    let total_fee_bps = (in_t22_bps as u32) + (out_t22_bps as u32) + pool_fee_bps;
    let fee_retention_bps = if snap.is_custom_config || total_fee_bps == 0 {
        10_000u16
    } else {
        let total_x100 = total_fee_bps * 10_000;
        let orca_cut_x100 = pool_fee_bps * (snap.protocol_fee_rate as u32);
        (((total_x100.saturating_sub(orca_cut_x100)) * 10_000) / total_x100) as u16
    };

    Ok(CustomWhirlpoolQuote {
        in_amount: amount_in,
        out_amount,
        input_t22_fee,
        pool_fee_in,
        output_t22_fee,
        effective_total_bps: total_fee_bps.min(10_000) as u16,
        fee_retention_bps,
    })
}

/// Builds exact Orca `swap_v2` instruction (43 bytes, 15 accounts) for any custom `WhirlpoolsConfig` pool.
#[allow(clippy::too_many_arguments)]
pub fn build_custom_whirlpool_swap_v2_ix(
    snap: &CustomWhirlpoolAmmSnapshot,
    token_authority: Pubkey,
    token_owner_account_a: Pubkey,
    token_owner_account_b: Pubkey,
    amount: u64,
    other_amount_threshold: u64,
    a_to_b: bool,
) -> Instruction {
    let sqrt_price_limit = if a_to_b {
        ORCA_MIN_SQRT_PRICE_X64
    } else {
        ORCA_MAX_SQRT_PRICE_X64
    };
    let mut data = [0u8; 43];
    data[0..8].copy_from_slice(&ORCA_IX_SWAP_V2);
    data[8..16].copy_from_slice(&amount.to_le_bytes());
    data[16..24].copy_from_slice(&other_amount_threshold.to_le_bytes());
    data[24..40].copy_from_slice(&sqrt_price_limit.to_le_bytes());
    data[40] = 1; // amount_specified_is_input = true
    data[41] = u8::from(a_to_b);
    data[42] = 0; // remaining_accounts_info = None

    let whirlpool_prog = Pubkey::from_base58(ORCA_WHIRLPOOL_PROGRAM_STR).expect("whirlpool prog");
    let memo_prog = Pubkey::from_base58(MEMO_PROGRAM_STR).expect("memo prog");
    Instruction::new_with_bytes(
        whirlpool_prog,
        &data,
        vec![
            AccountMeta::new_readonly(snap.token_program_a, false),
            AccountMeta::new_readonly(snap.token_program_b, false),
            AccountMeta::new_readonly(memo_prog, false),
            AccountMeta::new_readonly(token_authority, true),
            AccountMeta::new(snap.pool, false),
            AccountMeta::new_readonly(snap.token_mint_a, false),
            AccountMeta::new_readonly(snap.token_mint_b, false),
            AccountMeta::new(token_owner_account_a, false),
            AccountMeta::new(snap.token_vault_a, false),
            AccountMeta::new(token_owner_account_b, false),
            AccountMeta::new(snap.token_vault_b, false),
            AccountMeta::new(snap.tick_arrays[0], false),
            AccountMeta::new(snap.tick_arrays[1], false),
            AccountMeta::new(snap.tick_arrays[2], false),
            AccountMeta::new(snap.oracle, false),
        ],
    )
}

// =============================================================================
// Jupiter Metis V8 `Amm`-Compatible Trait & Unified Monolith Adapter
// =============================================================================

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct JupiterQuoteParams {
    pub input_mint: Pubkey,
    pub output_mint: Pubkey,
    pub amount: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct JupiterQuote {
    pub in_amount: u64,
    pub out_amount: u64,
    pub fee_amount: u64,
    pub fee_mint: Pubkey,
    pub fee_bps: u16,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct JupiterSwapParams {
    pub source_mint: Pubkey,
    pub destination_mint: Pubkey,
    pub source_token_account: Pubkey,
    pub destination_token_account: Pubkey,
    pub token_transfer_authority: Pubkey,
    pub in_amount: u64,
    pub min_out_amount: u64,
    pub deadline: i64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SwapAndAccountMetas {
    pub module_id: u8,
    pub inner_tag: u8,
    pub instruction: Instruction,
    pub account_metas: Vec<AccountMeta>,
}

/// Jupiter `jupiter-amm-interface::Amm`-compatible trait for Metis V8 / DFlow / Titan integration.
pub trait JupiterAmm {
    fn label(&self) -> String;
    fn program_id(&self) -> Pubkey;
    fn key(&self) -> Pubkey;
    fn get_reserve_mints(&self) -> Vec<Pubkey>;
    fn get_accounts_to_update(&self) -> Vec<Pubkey>;
    fn update(&mut self, account_map: &HashMap<Pubkey, Vec<u8>>) -> Result<(), AdapterError>;
    fn quote(&self, quote_params: &JupiterQuoteParams) -> Result<JupiterQuote, AdapterError>;
    fn get_swap_and_account_metas(
        &self,
        swap_params: &JupiterSwapParams,
    ) -> Result<SwapAndAccountMetas, AdapterError>;
}

#[derive(Clone, Debug)]
pub struct BinaryPmAmmSnapshot {
    pub binary_market: Pubkey,
    pub collateral_mint: Pubkey,
    pub collateral_escrow: Pubkey,
    pub pass_mint: Pubkey,
    pub fail_mint: Pubkey,
    pub amm_pass_vault: Pubkey,
    pub amm_fail_vault: Pubkey,
    pub token_program: Pubkey,
    pub unit_collateral: u64,
    pub amm_pass_reserve: u64,
    pub amm_fail_reserve: u64,
    pub liquidity_l: u64,
    pub amm_fee_bps: u16,
    pub circulation: u64,
    pub escrow_balance: u64,
}

#[derive(Clone, Debug)]
pub struct ToroWrapAmmSnapshot {
    pub wrap_vault: Pubkey,
    pub unwrapped_mint: Pubkey,
    pub unwrapped_token_program: Pubkey,
    pub wrapped_mint: Pubkey,
    pub wrapped_token_program: Pubkey,
    pub escrow: Pubkey,
    pub referrer_wrapped_account: Pubkey,
    pub state: ToroWrapVaultQuoteState,
}

#[derive(Clone, Debug)]
pub struct ToroLstAmmSnapshot {
    pub stake_pool: Pubkey,
    pub stake_pool_program: Pubkey,
    pub withdraw_authority: Pubkey,
    pub reserve_stake: Pubkey,
    pub manager_fee_account: Pubkey,
    pub referral_token_account: Pubkey,
    pub sol_bridge: Pubkey,
    pub wsol_bridge: Pubkey,
    pub wsol_mint: Pubkey,
    pub lst_mint: Pubkey,
    pub lst_token_program: Pubkey,
    pub pool_state: StakePoolQuoteState,
    pub base_router_fee_bps: u16,
    pub slot_ref_bps: u16,
}

/// Unified multi-surface Jupiter `Amm` implementation for the 10-module `kash_protocol` monolith.
#[derive(Clone, Debug)]
pub enum MonolithAmm {
    KashWrap {
        program_id: Pubkey,
        snap: KashWrapMarketSnapshot,
    },
    ToroWrap {
        program_id: Pubkey,
        snap: ToroWrapAmmSnapshot,
    },
    ToroLst {
        program_id: Pubkey,
        snap: ToroLstAmmSnapshot,
    },
    BlenderBinaryPmAmm {
        program_id: Pubkey,
        snap: BinaryPmAmmSnapshot,
    },
    /// Direct Jupiter/OKX routing hook for grandfathered custom `WhirlpoolsConfig` pools
    /// (bypassing canonical Orca config filters; 0% Orca DAO cut and 1-slot `set_fee_rate`).
    CustomWhirlpool {
        snap: CustomWhirlpoolAmmSnapshot,
    },
}

impl JupiterAmm for MonolithAmm {
    fn label(&self) -> String {
        match self {
            Self::KashWrap { .. } => "KashMonolithWrap0x01".to_string(),
            Self::ToroWrap { .. } => "ToroMonolithWrap0x07".to_string(),
            Self::ToroLst { .. } => "ToroMonolithLst0x07".to_string(),
            Self::BlenderBinaryPmAmm { .. } => "BlenderMonolithPmAmm0x0A".to_string(),
            Self::CustomWhirlpool { .. } => "StaccCustomWhirlpoolConfig".to_string(),
        }
    }

    fn program_id(&self) -> Pubkey {
        match self {
            Self::KashWrap { program_id, .. }
            | Self::ToroWrap { program_id, .. }
            | Self::ToroLst { program_id, .. }
            | Self::BlenderBinaryPmAmm { program_id, .. } => *program_id,
            Self::CustomWhirlpool { .. } => {
                Pubkey::from_base58(ORCA_WHIRLPOOL_PROGRAM_STR).expect("whirlpool prog")
            }
        }
    }

    fn key(&self) -> Pubkey {
        match self {
            Self::KashWrap { snap, .. } => snap.vault,
            Self::ToroWrap { snap, .. } => snap.wrap_vault,
            Self::ToroLst { snap, .. } => snap.stake_pool,
            Self::BlenderBinaryPmAmm { snap, .. } => snap.binary_market,
            Self::CustomWhirlpool { snap } => snap.pool,
        }
    }

    fn get_reserve_mints(&self) -> Vec<Pubkey> {
        match self {
            Self::KashWrap { snap, .. } => vec![snap.usdc_mint, snap.ksh_mint],
            Self::ToroWrap { snap, .. } => vec![snap.unwrapped_mint, snap.wrapped_mint],
            Self::ToroLst { snap, .. } => vec![snap.wsol_mint, snap.lst_mint],
            Self::BlenderBinaryPmAmm { snap, .. } => {
                vec![snap.collateral_mint, snap.pass_mint, snap.fail_mint]
            }
            Self::CustomWhirlpool { snap } => vec![snap.token_mint_a, snap.token_mint_b],
        }
    }

    fn get_accounts_to_update(&self) -> Vec<Pubkey> {
        match self {
            Self::KashWrap { snap, .. } => vec![snap.vault, snap.ksh_mint, snap.kash_market],
            Self::ToroWrap { snap, .. } => {
                vec![snap.wrap_vault, snap.escrow, snap.wrapped_mint]
            }
            Self::ToroLst { snap, .. } => vec![snap.stake_pool],
            Self::BlenderBinaryPmAmm { snap, .. } => {
                vec![snap.binary_market, snap.collateral_escrow]
            }
            Self::CustomWhirlpool { snap } => vec![snap.pool],
        }
    }

    fn update(&mut self, account_map: &HashMap<Pubkey, Vec<u8>>) -> Result<(), AdapterError> {
        match self {
            Self::KashWrap { snap, .. } => {
                if let Some(mint_bytes) = account_map.get(&snap.ksh_mint) {
                    if mint_bytes.len() < 44 {
                        return Err(AdapterError::InvalidAccountData);
                    }
                    snap.wrapped_supply =
                        u64::from_le_bytes(mint_bytes[36..44].try_into().unwrap());
                }
                if let Some(vault_bytes) = account_map.get(&snap.vault) {
                    if vault_bytes.len() >= 272 {
                        snap.tracked_position_wad =
                            u128::from_le_bytes(vault_bytes[256..272].try_into().unwrap());
                    }
                }
                Ok(())
            }
            Self::ToroWrap { snap, .. } => {
                if let Some(escrow_bytes) = account_map.get(&snap.escrow) {
                    if escrow_bytes.len() < 72 {
                        return Err(AdapterError::InvalidAccountData);
                    }
                    snap.state.escrow_balance =
                        u64::from_le_bytes(escrow_bytes[64..72].try_into().unwrap());
                }
                if let Some(mint_bytes) = account_map.get(&snap.wrapped_mint) {
                    if mint_bytes.len() < 44 {
                        return Err(AdapterError::InvalidAccountData);
                    }
                    snap.state.wrapped_supply =
                        u64::from_le_bytes(mint_bytes[36..44].try_into().unwrap());
                }
                Ok(())
            }
            Self::ToroLst { snap, .. } => {
                if let Some(pool_bytes) = account_map.get(&snap.stake_pool) {
                    if pool_bytes.len() < 274 {
                        return Err(AdapterError::InvalidAccountData);
                    }
                    snap.pool_state.total_lamports =
                        u64::from_le_bytes(pool_bytes[258..266].try_into().unwrap());
                    snap.pool_state.pool_token_supply =
                        u64::from_le_bytes(pool_bytes[266..274].try_into().unwrap());
                }
                Ok(())
            }
            Self::BlenderBinaryPmAmm { snap, .. } => {
                if let Some(escrow_bytes) = account_map.get(&snap.collateral_escrow) {
                    if escrow_bytes.len() < 72 {
                        return Err(AdapterError::InvalidAccountData);
                    }
                    snap.escrow_balance =
                        u64::from_le_bytes(escrow_bytes[64..72].try_into().unwrap());
                }
                Ok(())
            }
            Self::CustomWhirlpool { snap } => {
                if let Some(pool_bytes) = account_map.get(&snap.pool) {
                    let hdr = DecodedWhirlpoolHeader::decode(pool_bytes)?;
                    if hdr.whirlpools_config != snap.whirlpools_config {
                        return Err(AdapterError::InvalidAccountData);
                    }
                    snap.fee_rate = hdr.fee_rate;
                    snap.protocol_fee_rate = hdr.protocol_fee_rate;
                    snap.liquidity = hdr.liquidity;
                    snap.sqrt_price_x64 = hdr.sqrt_price_x64;
                }
                Ok(())
            }
        }
    }

    fn quote(&self, params: &JupiterQuoteParams) -> Result<JupiterQuote, AdapterError> {
        match self {
            Self::KashWrap { snap, .. } => {
                if params.input_mint == snap.usdc_mint && params.output_mint == snap.ksh_mint {
                    let q = quote_kash_wrap_from_buy(snap, params.amount)?;
                    Ok(JupiterQuote {
                        in_amount: q.in_amount,
                        out_amount: q.out_amount,
                        fee_amount: q.kash_protocol_fee_usdc,
                        fee_mint: snap.usdc_mint,
                        fee_bps: snap.protocol_fee_bps,
                    })
                } else if params.input_mint == snap.ksh_mint && params.output_mint == snap.usdc_mint
                {
                    let q = quote_kash_unwrap_and_sell(snap, params.amount)?;
                    Ok(JupiterQuote {
                        in_amount: q.in_amount,
                        out_amount: q.out_amount,
                        fee_amount: q.kash_protocol_fee_usdc,
                        fee_mint: snap.usdc_mint,
                        fee_bps: snap.protocol_fee_bps + snap.sell_fee_bps,
                    })
                } else {
                    Err(AdapterError::UnsupportedMintPair)
                }
            }
            Self::ToroWrap { snap, .. } => {
                if params.input_mint == snap.unwrapped_mint
                    && params.output_mint == snap.wrapped_mint
                {
                    let q = quote_toro_wrap_route(params.amount, &snap.state)?;
                    Ok(JupiterQuote {
                        in_amount: q.amount_in,
                        out_amount: q.amount_out,
                        fee_amount: q.t22_transfer_fee_withheld + q.referral_fee_tokens,
                        fee_mint: snap.unwrapped_mint,
                        fee_bps: snap.state.underlying_t22_fee_bps + snap.state.wrap_referral_bps,
                    })
                } else if params.input_mint == snap.wrapped_mint
                    && params.output_mint == snap.unwrapped_mint
                {
                    let q = quote_toro_unwrap_route(params.amount, &snap.state)?;
                    Ok(JupiterQuote {
                        in_amount: q.amount_in,
                        out_amount: q.amount_out,
                        fee_amount: q.t22_transfer_fee_withheld,
                        fee_mint: snap.unwrapped_mint,
                        fee_bps: snap.state.unwrap_fee_bps + snap.state.underlying_t22_fee_bps,
                    })
                } else {
                    Err(AdapterError::UnsupportedMintPair)
                }
            }
            Self::ToroLst { snap, .. } => {
                let eff_bps =
                    compose_router_effective_bps(snap.base_router_fee_bps, snap.slot_ref_bps);
                if params.input_mint == snap.wsol_mint && params.output_mint == snap.lst_mint {
                    let q = quote_toro_lst_mint_from_wsol(
                        params.amount,
                        &snap.pool_state,
                        snap.base_router_fee_bps,
                        snap.slot_ref_bps,
                    )?;
                    Ok(JupiterQuote {
                        in_amount: q.amount_in,
                        out_amount: q.amount_out,
                        fee_amount: q.router_fee_lamports,
                        fee_mint: snap.wsol_mint,
                        fee_bps: eff_bps,
                    })
                } else if params.input_mint == snap.lst_mint && params.output_mint == snap.wsol_mint
                {
                    let q = quote_toro_lst_redeem_to_wsol(
                        params.amount,
                        &snap.pool_state,
                        snap.base_router_fee_bps,
                        snap.slot_ref_bps,
                    )?;
                    Ok(JupiterQuote {
                        in_amount: q.amount_in,
                        out_amount: q.amount_out,
                        fee_amount: q.router_fee_lamports,
                        fee_mint: snap.wsol_mint,
                        fee_bps: eff_bps,
                    })
                } else {
                    Err(AdapterError::UnsupportedMintPair)
                }
            }
            Self::BlenderBinaryPmAmm { snap, .. } => {
                if params.input_mint == snap.collateral_mint
                    && (params.output_mint == snap.pass_mint
                        || params.output_mint == snap.fail_mint)
                {
                    let buy_pass = params.output_mint == snap.pass_mint;
                    let (r_t, r_o) = if buy_pass {
                        (snap.amm_pass_reserve, snap.amm_fail_reserve)
                    } else {
                        (snap.amm_fail_reserve, snap.amm_pass_reserve)
                    };
                    let q = gaussian_pm_amm_buy_outcome(
                        params.amount,
                        snap.unit_collateral,
                        r_t,
                        r_o,
                        snap.liquidity_l,
                        snap.amm_fee_bps,
                    )?;
                    Ok(JupiterQuote {
                        in_amount: params.amount,
                        out_amount: q.total_outcome_out,
                        fee_amount: q.fee_tokens,
                        fee_mint: params.output_mint,
                        fee_bps: snap.amm_fee_bps,
                    })
                } else if (params.input_mint == snap.pass_mint
                    || params.input_mint == snap.fail_mint)
                    && params.output_mint == snap.collateral_mint
                {
                    let sell_pass = params.input_mint == snap.pass_mint;
                    let (r_in, r_o) = if sell_pass {
                        (snap.amm_pass_reserve, snap.amm_fail_reserve)
                    } else {
                        (snap.amm_fail_reserve, snap.amm_pass_reserve)
                    };
                    let q = gaussian_pm_amm_sell_outcome(
                        params.amount,
                        snap.unit_collateral,
                        r_in,
                        r_o,
                        snap.liquidity_l,
                        snap.amm_fee_bps,
                    )?;
                    Ok(JupiterQuote {
                        in_amount: params.amount,
                        out_amount: q.collateral_out,
                        fee_amount: q.fee_tokens,
                        fee_mint: params.input_mint,
                        fee_bps: snap.amm_fee_bps,
                    })
                } else {
                    Err(AdapterError::UnsupportedMintPair)
                }
            }
            Self::CustomWhirlpool { snap } => {
                let a_to_b = if params.input_mint == snap.token_mint_a
                    && params.output_mint == snap.token_mint_b
                {
                    true
                } else if params.input_mint == snap.token_mint_b
                    && params.output_mint == snap.token_mint_a
                {
                    false
                } else {
                    return Err(AdapterError::UnsupportedMintPair);
                };
                let q = quote_custom_whirlpool_swap(snap, params.amount, a_to_b)?;
                Ok(JupiterQuote {
                    in_amount: q.in_amount,
                    out_amount: q.out_amount,
                    fee_amount: q.input_t22_fee + q.pool_fee_in,
                    fee_mint: params.input_mint,
                    fee_bps: q.effective_total_bps,
                })
            }
        }
    }

    fn get_swap_and_account_metas(
        &self,
        swap: &JupiterSwapParams,
    ) -> Result<SwapAndAccountMetas, AdapterError> {
        match self {
            Self::KashWrap { program_id, snap } => {
                if swap.source_mint == snap.usdc_mint && swap.destination_mint == snap.ksh_mint {
                    let ix = build_kash_wrap_from_buy_ix(
                        *program_id,
                        snap,
                        swap.token_transfer_authority,
                        swap.source_token_account,
                        swap.destination_token_account,
                        swap.in_amount,
                        1,
                        swap.deadline,
                        swap.min_out_amount,
                    );
                    Ok(SwapAndAccountMetas {
                        module_id: module_id::KASH_WRAP,
                        inner_tag: ix_tags::WRAP_FROM_BUY,
                        account_metas: ix.accounts.clone(),
                        instruction: ix,
                    })
                } else if swap.source_mint == snap.ksh_mint
                    && swap.destination_mint == snap.usdc_mint
                {
                    let ix = build_kash_unwrap_and_sell_ix(
                        *program_id,
                        snap,
                        swap.token_transfer_authority,
                        swap.source_token_account,
                        swap.destination_token_account,
                        swap.in_amount,
                        swap.min_out_amount,
                        swap.deadline,
                    );
                    Ok(SwapAndAccountMetas {
                        module_id: module_id::KASH_WRAP,
                        inner_tag: ix_tags::UNWRAP_AND_SELL,
                        account_metas: ix.accounts.clone(),
                        instruction: ix,
                    })
                } else {
                    Err(AdapterError::UnsupportedMintPair)
                }
            }
            Self::ToroWrap { program_id, snap } => {
                let is_wrap = swap.source_mint == snap.unwrapped_mint
                    && swap.destination_mint == snap.wrapped_mint;
                let is_unwrap = swap.source_mint == snap.wrapped_mint
                    && swap.destination_mint == snap.unwrapped_mint;
                if !is_wrap && !is_unwrap {
                    return Err(AdapterError::UnsupportedMintPair);
                }
                let acc = ToroWrapRouteAccounts {
                    swap_authority: swap.token_transfer_authority,
                    wrap_vault: snap.wrap_vault,
                    unwrapped_mint: snap.unwrapped_mint,
                    unwrapped_token_program: snap.unwrapped_token_program,
                    wrapped_mint: snap.wrapped_mint,
                    wrapped_token_program: snap.wrapped_token_program,
                    escrow: snap.escrow,
                    user_unwrapped_account: if is_wrap {
                        swap.source_token_account
                    } else {
                        swap.destination_token_account
                    },
                    user_wrapped_account: if is_wrap {
                        swap.destination_token_account
                    } else {
                        swap.source_token_account
                    },
                    referrer_wrapped_account: snap.referrer_wrapped_account,
                };
                let (tag, ix) = if is_wrap {
                    (
                        ix_tags::TORO_WRAP_ROUTE,
                        build_toro_wrap_route_ix(
                            *program_id,
                            &acc,
                            swap.in_amount,
                            swap.min_out_amount.max(1),
                        ),
                    )
                } else {
                    (
                        ix_tags::TORO_UNWRAP_ROUTE,
                        build_toro_unwrap_route_ix(
                            *program_id,
                            &acc,
                            swap.in_amount,
                            swap.min_out_amount.max(1),
                        ),
                    )
                };
                Ok(SwapAndAccountMetas {
                    module_id: module_id::TORO_PROTOCOL,
                    inner_tag: tag,
                    account_metas: ix.accounts.clone(),
                    instruction: ix,
                })
            }
            Self::ToroLst { program_id, snap } => {
                let spl = Pubkey::from_base58(SPL_TOKEN_PROGRAM_STR).expect("spl");
                let sys = Pubkey::from_base58(SYSTEM_PROGRAM_STR).expect("sys");
                let clk = Pubkey::from_base58(CLOCK_SYSVAR_STR).expect("clk");
                let hist = Pubkey::from_base58(STAKE_HISTORY_SYSVAR_STR).expect("hist");
                let stk = Pubkey::from_base58(STAKE_PROGRAM_STR).expect("stk");
                if swap.source_mint == snap.wsol_mint && swap.destination_mint == snap.lst_mint {
                    let acc = ToroMintRouteAccounts {
                        payer: swap.token_transfer_authority,
                        swap_authority: swap.token_transfer_authority,
                        wsol_source: swap.source_token_account,
                        lst_destination: swap.destination_token_account,
                        wsol_mint: snap.wsol_mint,
                        lst_mint: snap.lst_mint,
                        referral_token_account: snap.referral_token_account,
                        native_token_program: spl,
                        lst_token_program: snap.lst_token_program,
                        system_program: sys,
                        stake_pool_program: snap.stake_pool_program,
                        stake_pool: snap.stake_pool,
                        withdraw_authority: snap.withdraw_authority,
                        reserve_stake: snap.reserve_stake,
                        manager_fee_account: snap.manager_fee_account,
                        sol_bridge: snap.sol_bridge,
                        wsol_bridge: snap.wsol_bridge,
                    };
                    let ix = build_toro_lst_mint_ix(
                        *program_id,
                        &acc,
                        swap.in_amount,
                        swap.min_out_amount.max(TORO_PR4_AGGREGATOR_MIN_OUT),
                    )?;
                    Ok(SwapAndAccountMetas {
                        module_id: module_id::TORO_PROTOCOL,
                        inner_tag: ix_tags::TORO_LST_MINT_FROM_WSOL,
                        account_metas: ix.accounts.clone(),
                        instruction: ix,
                    })
                } else if swap.source_mint == snap.lst_mint
                    && swap.destination_mint == snap.wsol_mint
                {
                    let acc = ToroRedeemRouteAccounts {
                        swap_authority: swap.token_transfer_authority,
                        lst_source: swap.source_token_account,
                        wsol_destination: swap.destination_token_account,
                        wsol_mint: snap.wsol_mint,
                        lst_mint: snap.lst_mint,
                        lst_token_program: snap.lst_token_program,
                        native_token_program: spl,
                        stake_pool_program: snap.stake_pool_program,
                        stake_pool: snap.stake_pool,
                        withdraw_authority: snap.withdraw_authority,
                        reserve_stake: snap.reserve_stake,
                        manager_fee_account: snap.manager_fee_account,
                        clock: clk,
                        stake_history: hist,
                        stake_program: stk,
                    };
                    let ix = build_toro_lst_redeem_ix(
                        *program_id,
                        &acc,
                        swap.in_amount,
                        swap.min_out_amount.max(TORO_PR4_AGGREGATOR_MIN_OUT),
                    )?;
                    Ok(SwapAndAccountMetas {
                        module_id: module_id::TORO_PROTOCOL,
                        inner_tag: ix_tags::TORO_LST_REDEEM_TO_WSOL,
                        account_metas: ix.accounts.clone(),
                        instruction: ix,
                    })
                } else {
                    Err(AdapterError::UnsupportedMintPair)
                }
            }
            Self::BlenderBinaryPmAmm { program_id, snap } => {
                if swap.source_mint == snap.collateral_mint
                    && (swap.destination_mint == snap.pass_mint
                        || swap.destination_mint == snap.fail_mint)
                {
                    let buy_pass = swap.destination_mint == snap.pass_mint;
                    let acc = BinaryAmmTradeAccounts {
                        trader: swap.token_transfer_authority,
                        binary_market: snap.binary_market,
                        collateral_mint: snap.collateral_mint,
                        collateral_escrow: snap.collateral_escrow,
                        pass_mint: snap.pass_mint,
                        fail_mint: snap.fail_mint,
                        amm_pass_vault: snap.amm_pass_vault,
                        amm_fail_vault: snap.amm_fail_vault,
                        trader_collateral_account: swap.source_token_account,
                        trader_outcome_account: swap.destination_token_account,
                        token_program: snap.token_program,
                    };
                    let ix = build_binary_buy_outcome_amm_ix(
                        *program_id,
                        &acc,
                        swap.in_amount,
                        buy_pass,
                        swap.min_out_amount,
                    );
                    Ok(SwapAndAccountMetas {
                        module_id: module_id::BLENDER_BINARY,
                        inner_tag: ix_tags::BINARY_BUY_OUTCOME_AMM,
                        account_metas: ix.accounts.clone(),
                        instruction: ix,
                    })
                } else if (swap.source_mint == snap.pass_mint
                    || swap.source_mint == snap.fail_mint)
                    && swap.destination_mint == snap.collateral_mint
                {
                    let sell_pass = swap.source_mint == snap.pass_mint;
                    let acc = BinaryAmmTradeAccounts {
                        trader: swap.token_transfer_authority,
                        binary_market: snap.binary_market,
                        collateral_mint: snap.collateral_mint,
                        collateral_escrow: snap.collateral_escrow,
                        pass_mint: snap.pass_mint,
                        fail_mint: snap.fail_mint,
                        amm_pass_vault: snap.amm_pass_vault,
                        amm_fail_vault: snap.amm_fail_vault,
                        trader_collateral_account: swap.destination_token_account,
                        trader_outcome_account: swap.source_token_account,
                        token_program: snap.token_program,
                    };
                    let ix = build_binary_sell_outcome_amm_ix(
                        *program_id,
                        &acc,
                        swap.in_amount,
                        sell_pass,
                        swap.min_out_amount,
                    );
                    Ok(SwapAndAccountMetas {
                        module_id: module_id::BLENDER_BINARY,
                        inner_tag: ix_tags::BINARY_SELL_OUTCOME_AMM,
                        account_metas: ix.accounts.clone(),
                        instruction: ix,
                    })
                } else {
                    Err(AdapterError::UnsupportedMintPair)
                }
            }
            Self::CustomWhirlpool { snap } => {
                let a_to_b = if swap.source_mint == snap.token_mint_a
                    && swap.destination_mint == snap.token_mint_b
                {
                    true
                } else if swap.source_mint == snap.token_mint_b
                    && swap.destination_mint == snap.token_mint_a
                {
                    false
                } else {
                    return Err(AdapterError::UnsupportedMintPair);
                };
                let (acct_a, acct_b) = if a_to_b {
                    (swap.source_token_account, swap.destination_token_account)
                } else {
                    (swap.destination_token_account, swap.source_token_account)
                };
                let ix = build_custom_whirlpool_swap_v2_ix(
                    snap,
                    swap.token_transfer_authority,
                    acct_a,
                    acct_b,
                    swap.in_amount,
                    swap.min_out_amount,
                    a_to_b,
                );
                Ok(SwapAndAccountMetas {
                    module_id: module_id::KASH_BLENDER_BRIDGE,
                    inner_tag: 0xFE,
                    account_metas: ix.accounts.clone(),
                    instruction: ix,
                })
            }
        }
    }
}

// =============================================================================
// OKX PR #4 `MonolithRouterDex` Adapter Enum & Dispatch Helper
// =============================================================================

/// OKX PR #4 DEX variants routing natively into the unified 10-module monolith.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MonolithRouterDex {
    KashWrapBuy,
    KashUnwrapSell,
    KashHarvestBurn,
    KashTrancheDepositKsh,
    KashTrancheMerge,
    KashKsetMintUsdc,
    KashKsetRedeemPreFreeze,
    KashLendingFlashOpenBegin,
    KashLendingFlashOpenEnd,
    ToroPermissionlessLstMint,
    ToroPermissionlessLstRedeem,
    ToroSwapLstToLst,
    ToroWrapRoute,
    ToroUnwrapRoute,
    BlenderBinarySplitMint,
    BlenderBinaryMergeBurn,
    BlenderBinaryBuyOutcomeAmm,
    BlenderBinarySellOutcomeAmm,
    /// Direct Orca `swap_v2` passthrough for grandfathered custom `WhirlpoolsConfig` pools.
    CustomWhirlpoolSwapV2,
}

impl MonolithRouterDex {
    pub const fn module_and_tag(self) -> (u8, u8) {
        match self {
            Self::KashWrapBuy => (module_id::KASH_WRAP, ix_tags::WRAP_FROM_BUY),
            Self::KashUnwrapSell => (module_id::KASH_WRAP, ix_tags::UNWRAP_AND_SELL),
            Self::KashHarvestBurn => (module_id::KASH_WRAP, ix_tags::HARVEST_AND_BURN_FEES),
            Self::KashTrancheDepositKsh => {
                (module_id::KASH_TRANCHE, ix_tags::DEPOSIT_KSH_TRANCHE)
            }
            Self::KashTrancheMerge => (module_id::KASH_TRANCHE, ix_tags::MERGE_TRANCHE),
            Self::KashKsetMintUsdc => (module_id::KASH_TRANCHE, ix_tags::MINT_KSET_FROM_USDC),
            Self::KashKsetRedeemPreFreeze => {
                (module_id::KASH_TRANCHE, ix_tags::REDEEM_KSET_PRE_FREEZE)
            }
            Self::KashLendingFlashOpenBegin => {
                (module_id::KASH_LENDING, ix_tags::FLASH_LOOP_OPEN_BEGIN)
            }
            Self::KashLendingFlashOpenEnd => {
                (module_id::KASH_LENDING, ix_tags::FLASH_LOOP_OPEN_END)
            }
            Self::ToroPermissionlessLstMint => {
                (module_id::TORO_PROTOCOL, ix_tags::TORO_LST_MINT_FROM_WSOL)
            }
            Self::ToroPermissionlessLstRedeem => {
                (module_id::TORO_PROTOCOL, ix_tags::TORO_LST_REDEEM_TO_WSOL)
            }
            Self::ToroSwapLstToLst => (module_id::TORO_PROTOCOL, ix_tags::TORO_SWAP_LST_TO_LST),
            Self::ToroWrapRoute => (module_id::TORO_PROTOCOL, ix_tags::TORO_WRAP_ROUTE),
            Self::ToroUnwrapRoute => (module_id::TORO_PROTOCOL, ix_tags::TORO_UNWRAP_ROUTE),
            Self::BlenderBinarySplitMint => {
                (module_id::BLENDER_BINARY, ix_tags::BINARY_SPLIT_MINT)
            }
            Self::BlenderBinaryMergeBurn => {
                (module_id::BLENDER_BINARY, ix_tags::BINARY_MERGE_BURN)
            }
            Self::BlenderBinaryBuyOutcomeAmm => {
                (module_id::BLENDER_BINARY, ix_tags::BINARY_BUY_OUTCOME_AMM)
            }
            Self::BlenderBinarySellOutcomeAmm => {
                (module_id::BLENDER_BINARY, ix_tags::BINARY_SELL_OUTCOME_AMM)
            }
            Self::CustomWhirlpoolSwapV2 => (module_id::KASH_BLENDER_BRIDGE, 0xFE),
        }
    }

    /// Packs OKX PR #4 aggregator-mode payload `[mod_id, tag, amount_in:u64, min_out=1:u64]` for
    /// 2-u64 Toro routes (`tags 34..=38`).
    pub fn pack_okx_pr4_aggregator_args(self, amount_in: u64) -> Option<Vec<u8>> {
        let (m, t) = self.module_and_tag();
        if m == module_id::TORO_PROTOCOL
            && (ix_tags::TORO_LST_MINT_FROM_WSOL..=ix_tags::TORO_UNWRAP_ROUTE).contains(&t)
        {
            Some(pack_toro_two_u64_ix(t, amount_in, TORO_PR4_AGGREGATOR_MIN_OUT))
        } else {
            None
        }
    }
}

// =============================================================================
// Comprehensive Self-Test Suite (rustc unit test harness)
// =============================================================================

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    fn pk(seed: u8) -> Pubkey {
        let mut b = [0u8; 32];
        b[0] = seed;
        b[31] = seed.wrapping_mul(37).wrapping_add(1);
        Pubkey(b)
    }

    #[test]
    fn monolith_program_ids_and_collision_free_seeds_are_exact() {
        let mono = Pubkey::from_base58(KASH_PROTOCOL_MONOLITH_STR).unwrap();
        assert_eq!(mono.to_base58(), KASH_PROTOCOL_MONOLITH_STR);
        let kash = Pubkey::from_base58(KASH_MARKET_PROGRAM_STR).unwrap();
        assert_eq!(kash.to_base58(), KASH_MARKET_PROGRAM_STR);
        let usdc = Pubkey::from_base58(USDC_MINT_STR).unwrap();
        assert_eq!(usdc.to_base58(), USDC_MINT_STR);
        let wsol = Pubkey::from_base58(WSOL_MINT_STR).unwrap();
        assert_eq!(wsol.to_base58(), WSOL_MINT_STR);

        // Verify all key collision-free seeds locked across 0x01..0x0A are strictly pairwise disjoint.
        let seeds: [&[u8]; 28] = [
            monolith_seeds::WRAP_VAULT,
            monolith_seeds::KSH_MINT,
            monolith_seeds::WRAP_USDC,
            monolith_seeds::WRAP_FEE,
            monolith_seeds::TRANCHE_VAULT,
            monolith_seeds::SENIOR_MINT,
            monolith_seeds::JUNIOR_MINT,
            monolith_seeds::TRANCHE_USDC,
            monolith_seeds::TRANCHE_KSH,
            monolith_seeds::KSET_VAULT,
            monolith_seeds::KSET_MINT,
            monolith_seeds::KSET_USDC,
            monolith_seeds::KSET_KSH,
            monolith_seeds::LENDING_POOL,
            monolith_seeds::LEND_USDC,
            monolith_seeds::COLL_VAULT,
            monolith_seeds::LENDER_POS,
            monolith_seeds::OBLIGATION,
            monolith_seeds::PERP_USDC,
            monolith_seeds::ROUTER_CONFIG,
            monolith_seeds::ROUTER_FEE_VAULT,
            monolith_seeds::TOROSOL_SINK,
            monolith_seeds::ROUTER_REFERRAL,
            monolith_seeds::SOL_BRIDGE,
            monolith_seeds::WSOL_BRIDGE,
            monolith_seeds::VENUE_PERP_POS,
            monolith_seeds::VENUE_LP_POS,
            monolith_seeds::BINARY_MARKET,
        ];
        let set: HashSet<&[u8]> = seeds.iter().copied().collect();
        assert_eq!(set.len(), seeds.len());
        assert_eq!(monolith_seeds::LEND_USDC, b"lend_usdc");
        assert_eq!(monolith_seeds::PERP_USDC, b"perp_usdc");
        assert_eq!(monolith_seeds::VENUE_PERP_POS, b"venue_perp_pos");
        assert_eq!(monolith_seeds::VENUE_LP_POS, b"venue_lp_pos");
        assert_eq!(monolith_seeds::DISC_DISPUTE_POLICY, 0x18);
        assert_eq!(monolith_seeds::MAX_BASKET_LEGS, 16);
    }

    #[test]
    fn kash_l2_buy_sell_and_248_005_bps_round_trip_parity() {
        // Large pool benchmark: R0 = $10,000, n = 2 equal supplies, 100 bps protocol + 50 bps sell fee.
        let r0: u128 = 10_000_000_000u128 * KASH_USDC_TO_WAD; // 10,000 USDC in WAD
        let supplies = [r0, r0];
        let a0 = kash_aggregate(&supplies).unwrap();
        let gross_in: u64 = 100_000_000; // $100.000000 USDC

        let buy = kash_buy_quote_usdc(
            a0,
            r0,
            2,
            0,
            supplies[0],
            gross_in,
            KASH_DEFAULT_PROTOCOL_FEE_BPS,
        )
        .unwrap();
        assert_eq!(buy.protocol_fee_usdc, 1_000_000);
        let s0_after = supplies[0] + buy.tokens_wad;
        let a1 = kash_replace_term(a0, kash_weight(2, 0).unwrap(), supplies[0], s0_after).unwrap();
        let r1 = r0 + buy.incoming_wad;

        let sell = kash_sell_quote_usdc(
            a1,
            r1,
            2,
            0,
            s0_after,
            buy.tokens_wad,
            KASH_DEFAULT_SELL_FEE_BPS,
            KASH_DEFAULT_PROTOCOL_FEE_BPS,
        )
        .unwrap();

        // Exact analytical round-trip retention: 0.99 * 0.995 * 0.99 = 0.9751995 -> loss = 248.005 bps!
        // On $100,000,000 atomic USDC: expected net ~= 97,519,950 (loss ~= 2,480,050).
        let rt_loss_bps_x1000 = ((gross_in - sell.net_usdc) as u128) * 10_000_000 / (gross_in as u128);
        assert!(
            (248_000..=248_020).contains(&rt_loss_bps_x1000),
            "expected ~248.005 bps, got {}.{:03} bps",
            rt_loss_bps_x1000 / 1000,
            rt_loss_bps_x1000 % 1000
        );

        // Also match kash_exact.py n=3 self-check: genesis(3, $20), buy(0, $50), buy(1, $10), sell(0, t0/2).
        let seed_r = 20_000_000u128 * KASH_USDC_TO_WAD;
        let mut s3 = [seed_r, seed_r, seed_r];
        let mut a3 = kash_aggregate(&s3).unwrap();
        let mut r3 = seed_r;

        let b0 = kash_buy_quote_usdc(a3, r3, 3, 0, s3[0], 50_000_000, 100).unwrap();
        a3 = kash_replace_term(a3, kash_weight(3, 0).unwrap(), s3[0], s3[0] + b0.tokens_wad).unwrap();
        s3[0] += b0.tokens_wad;
        r3 += b0.incoming_wad;

        let b1 = kash_buy_quote_usdc(a3, r3, 3, 1, s3[1], 10_000_000, 100).unwrap();
        a3 = kash_replace_term(a3, kash_weight(3, 1).unwrap(), s3[1], s3[1] + b1.tokens_wad).unwrap();
        s3[1] += b1.tokens_wad;
        r3 += b1.incoming_wad;

        assert_eq!(b0.tokens_wad, 97_007_478_393_477_055_622u128);
        assert_eq!(b1.tokens_wad, 49_442_998_207_162_685_872u128);

        let sl = kash_sell_quote_usdc(a3, r3, 3, 0, s3[0], b0.tokens_wad / 2, 50, 100).unwrap();
        assert_eq!(sl.net_usdc, 21_583_040u64);
        // Verify lambda rises monotonically on sell and matches kash_exact.py to the last wei.
        let lam_before = kash_liquidity_coeff(r3, a3).unwrap();
        let a3_after =
            kash_replace_term(a3, kash_weight(3, 0).unwrap(), s3[0], s3[0] - b0.tokens_wad / 2)
                .unwrap();
        let r3_after = r3 - (sl.gross_usdc as u128) * KASH_USDC_TO_WAD;
        let lam_after = kash_liquidity_coeff(r3_after, a3_after).unwrap();
        assert!(lam_after > lam_before);
        assert_eq!(lam_after, 1_001_905_621_888_138_619u128);
    }

    #[test]
    fn kash_wrap_virtual_offset_exempt_vs_taxable_and_wire_prefix() {
        let r0 = 110_574_922u128 * KASH_USDC_TO_WAD;
        let supplies = [
            150_956_866_989_952_404_533u128,
            24_744_158_265_518_810_635u128,
        ];
        let a0 = kash_aggregate(&supplies).unwrap();
        let snap = KashWrapMarketSnapshot {
            vault: pk(10),
            ksh_mint: pk(11),
            usdc_mint: Pubkey::from_base58(USDC_MINT_STR).unwrap(),
            kash_market: pk(12),
            kash_config: Pubkey::from_base58(KASH_CONFIG_PDA_STR).unwrap(),
            kash_collateral: pk(13),
            vault_position: pk(14),
            kash_event_auth: pk(15),
            fee_vault: Some(pk(16)),
            market_id: 1153,
            outcome: 1,
            num_outcomes: 2,
            reserve_wad: r0,
            aggregate_a: a0,
            outcome_supply_wad: supplies[1],
            genesis_leg_wad: 20_000_000 * KASH_USDC_TO_WAD,
            protocol_fee_bps: 100,
            sell_fee_bps: 50,
            wrapped_supply: 0,
            tracked_position_wad: 0,
            transfer_fee_bps: 20, // 20 bps toro-kSH secondary transfer fee
            max_transfer_fee: u64::MAX,
        };

        // Primary wrap is strictly exempt (tau_m = 0), matching 1:1 on launch via 1000 / 10^15 offset.
        let q_buy = quote_kash_wrap_from_buy(&snap, 5_000_000).unwrap();
        assert_eq!(q_buy.wrap_mint_or_burn_fee_tokens, 0);
        assert_eq!(
            q_buy.out_amount as u128,
            q_buy.position_wad_delta / KASH_USDC_TO_WAD
        );

        // Secondary transfer taxes at exact ceiling 20 bps, feeding burn ratchet!
        let (net_sec, fee_sec) = quote_secondary_ksh_transfer(q_buy.out_amount, 20, u64::MAX);
        assert_eq!(fee_sec, q_buy.secondary_transfer_fee_if_swapped);
        assert_eq!(net_sec + fee_sec, q_buy.out_amount);
        assert!(fee_sec > 0);

        // After fee harvest burns `fee_sec` from supply while `tracked_position_wad` is unchanged,
        // each remaining `toro-kSH` share redeems strictly MORE Kash Position WAD!
        let mut snap_after_burn = snap.clone();
        snap_after_burn.wrapped_supply = q_buy.out_amount - fee_sec;
        snap_after_burn.tracked_position_wad = q_buy.position_wad_delta;
        let redeemed_wad = wrap_redeem_pos_virtual_floor(
            1_000_000,
            snap_after_burn.wrapped_supply,
            snap_after_burn.tracked_position_wad,
        )
        .unwrap();
        assert!(redeemed_wad > 1_000_000 * KASH_USDC_TO_WAD);

        // Check exact wire prefixes [0x01, tag, ...] and lengths.
        let mono = monolith_program_id();
        let buy_ix = build_kash_wrap_from_buy_ix(
            mono,
            &snap,
            pk(1),
            pk(2),
            pk(3),
            5_000_000,
            1,
            1_800_000_000,
            1,
        );
        assert_eq!(buy_ix.data.len(), 51);
        assert_eq!(&buy_ix.data[0..2], &[module_id::KASH_WRAP, ix_tags::WRAP_FROM_BUY]);
        assert_eq!(buy_ix.accounts.len(), 13);

        let sell_ix = build_kash_unwrap_and_sell_ix(
            mono,
            &snap,
            pk(1),
            pk(3),
            pk(2),
            1_000_000,
            1,
            1_800_000_000,
        );
        assert_eq!(sell_ix.data.len(), 35);
        assert_eq!(&sell_ix.data[0..2], &[module_id::KASH_WRAP, ix_tags::UNWRAP_AND_SELL]);

        let harvest_ix = build_kash_harvest_and_burn_fees_ix(
            mono,
            snap.vault,
            snap.ksh_mint,
            pk(16),
            1153,
            1,
            &[pk(30), pk(31)],
        );
        assert_eq!(harvest_ix.data.len(), 11);
        assert_eq!(
            &harvest_ix.data[0..2],
            &[module_id::KASH_WRAP, ix_tags::HARVEST_AND_BURN_FEES]
        );
        assert_eq!(harvest_ix.accounts.len(), 6);
    }

    #[test]
    fn kash_tranche_kset_floor_and_sksh_jksh_parity() {
        // Live #1153 skewed binary state: lambda ~= 1.02226, n = 2 -> floor per 1.0 share ~= 0.722847 USDC.
        let r0 = 110_574_922u128 * KASH_USDC_TO_WAD;
        let supplies = [
            150_956_866_989_952_404_533u128,
            24_744_158_265_518_810_635u128,
        ];
        let a0 = kash_aggregate(&supplies).unwrap();
        let (_, floor_1, cons_1) = kash_complete_set_floor(r0, a0, 2, 1_000_000).unwrap();
        assert!(
            (722_840..=722_855).contains(&floor_1),
            "expected ~722_847 micro-USDC floor on #1153, got {}",
            floor_1
        );
        assert_eq!(cons_1, floor_1 - 2);

        // Mint 1.0 kSET from USDC sequentially and verify cost > floor (no free lunch) & wire format.
        let mint_q = quote_kset_mint_from_usdc(&supplies, r0, 100, 1_000_000).unwrap();
        assert_eq!(mint_q.usdc_per_outcome.len(), 2);
        assert!(mint_q.total_usdc_in > mint_q.floor_usdc);

        // sKSH + jKSH = kSH parity: 0-fee kSH is exact 1:1 round trip; 20 bps toro-kSH charges 20 bps each leg.
        let p0 = quote_tranche_split_merge_parity(10_000_000, 0, 0).unwrap();
        assert_eq!(p0.paired_units_out, 10_000_000);
        assert_eq!(p0.merge_ksh_out_net, 10_000_000);
        let p20 = quote_tranche_split_merge_parity(10_000_000, 20, u64::MAX).unwrap();
        assert_eq!(p20.transfer_fee_withheld, 20_000);
        assert_eq!(p20.paired_units_out, 9_980_000);
        assert_eq!(p20.merge_ksh_out_net, 9_960_040);

        let mono = monolith_program_id();
        let kset_acc = KsetUsdcAccounts {
            user: pk(1),
            user_usdc: pk(2),
            kset_vault: pk(3),
            kset_mint: pk(4),
            user_kset: pk(5),
            kash_config: pk(6),
            kash_market: pk(7),
            kash_collateral: pk(8),
            kash_event_authority: pk(9),
            vault_positions: vec![pk(10), pk(11)],
        };
        let mint_ix = build_mint_kset_from_usdc_ix(
            mono,
            &kset_acc,
            1_000_000,
            1_800_000_000,
            KSET_DEFAULT_MAX_EXCESS_BPS,
            &mint_q.usdc_per_outcome,
        )
        .unwrap();
        assert_eq!(mint_ix.data.len(), 21 + 8 * 2);
        assert_eq!(
            &mint_ix.data[0..2],
            &[module_id::KASH_TRANCHE, ix_tags::MINT_KSET_FROM_USDC]
        );
        assert_eq!(mint_ix.accounts.len(), 14);

        let redeem_ix =
            build_redeem_kset_pre_freeze_sell_ix(mono, &kset_acc, 1_000_000, 700_000, 1_800_000_000);
        assert_eq!(redeem_ix.data.len(), 27);
        assert_eq!(
            &redeem_ix.data[0..2],
            &[module_id::KASH_TRANCHE, ix_tags::REDEEM_KSET_PRE_FREEZE]
        );
    }

    #[test]
    fn kash_lending_zero_bps_fee_surface_gated_flash_hook() {
        let mono = monolith_program_id();
        let acc = FlashArbAccounts {
            owner: pk(1),
            pool: pk(2),
            obligation: pk(3),
            lend_usdc_vault: pk(4),
            owner_usdc_ata: pk(5),
            usdc_mint: Pubkey::from_base58(USDC_MINT_STR).unwrap(),
            coll_vault: pk(6),
            owner_coll_ata: pk(7),
            coll_mint: pk(8),
            coll_token_program: Pubkey::from_base58(TOKEN_2022_PROGRAM_STR).unwrap(),
            kash_config: pk(9),
            kash_market: pk(10),
            coll_vault_source: pk(11),
        };
        let policy = FlashArbGatePolicy::default();

        // Single fee surface fails strict 0 bps gate (falls back to 9 bps if non-strict).
        let one_surface = vec![Instruction::new_with_bytes(
            mono,
            &pack_monolith_ix(module_id::KASH_WRAP, ix_tags::WRAP_FROM_BUY, &[0u8; 8]),
            vec![],
        )];
        assert_eq!(
            build_flash_arb_wrapped_route(
                mono,
                &acc,
                1153,
                0,
                100_000_000,
                50_000,
                1,
                1,
                one_surface.clone(),
                policy,
                true,
            )
            .unwrap_err(),
            AdapterError::FlashSurfaceGateNotMet
        );
        let (_, q_ungated) = build_flash_arb_wrapped_route(
            mono,
            &acc,
            1153,
            0,
            100_000_000,
            50_000,
            1,
            1,
            one_surface,
            policy,
            false,
        )
        .unwrap();
        assert!(!q_ungated.zero_bps_unlocked);
        assert_eq!(q_ungated.effective_flash_fee_bps, 9);
        assert_eq!(q_ungated.borrow_usdc, 400_000_000);
        assert_eq!(q_ungated.flash_fee_usdc, 360_000);

        // Two distinct monolith fee surfaces (0x01 wrap + 0x07 toro) unlock strict 0 bps flash liquidity!
        let two_surfaces = vec![
            Instruction::new_with_bytes(
                mono,
                &pack_monolith_ix(module_id::KASH_WRAP, ix_tags::WRAP_FROM_BUY, &[0u8; 8]),
                vec![],
            ),
            Instruction::new_with_bytes(
                mono,
                &pack_monolith_ix(module_id::TORO_PROTOCOL, ix_tags::TORO_WRAP_ROUTE, &[0u8; 16]),
                vec![],
            ),
        ];
        let (wrapped, q_zero) = build_flash_arb_wrapped_route(
            mono,
            &acc,
            1153,
            0,
            100_000_000,
            50_000,
            1,
            1,
            two_surfaces,
            policy,
            true,
        )
        .unwrap();
        assert!(q_zero.zero_bps_unlocked);
        assert_eq!(q_zero.effective_flash_fee_bps, 0);
        assert_eq!(q_zero.flash_fee_usdc, 0);
        assert_eq!(q_zero.disburse_usdc, 400_000_000);
        assert_eq!(wrapped.len(), 4);
        assert_eq!(
            &wrapped[0].data[0..2],
            &[module_id::KASH_LENDING, ix_tags::FLASH_LOOP_OPEN_BEGIN]
        );
        assert_eq!(wrapped[0].data.len(), 31);
        assert_eq!(
            &wrapped[3].data[0..2],
            &[module_id::KASH_LENDING, ix_tags::FLASH_LOOP_OPEN_END]
        );
        assert_eq!(wrapped[3].data.len(), 10);
    }

    #[test]
    fn toro_pr4_pr694_quotes_and_slot_reference_fee_cap() {
        // Exact PR #1508 + FeeLever cap: min(min(base, 500) + slot_ref, 5000).
        assert_eq!(compose_router_effective_bps(10, 0), 10);
        assert_eq!(compose_router_effective_bps(999, 0), 500);
        assert_eq!(compose_router_effective_bps(999, 1_500), 2_000);
        assert_eq!(compose_router_effective_bps(500, 10_000), 5_000);
        assert_eq!(slot_ref_schedule_bps(15, 2_500, 2, 2), 0);
        assert_eq!(slot_ref_schedule_bps(15, 2_500, 2, 3), 135);
        assert_eq!(slot_ref_schedule_bps(15, 2_500, 2, 20), 2_500);

        // Exact reference vector from toro_router.rs: swap 1_000_000 LST_A -> LST_B @ 10 bps -> 1_983_040.
        let pool_a = StakePoolQuoteState {
            total_lamports: 2_000_000_000,
            pool_token_supply: 1_000_000_000,
            sol_deposit_fee: (0, 10_000),
            sol_referral_fee_pct: 50,
            sol_withdrawal_fee: (50, 10_000),
            t22_transfer_fee_bps: 200,
            t22_max_fee: 100_000_000_000,
        };
        let pool_b = StakePoolQuoteState {
            total_lamports: 1_000_000_000,
            pool_token_supply: 1_000_000_000,
            sol_deposit_fee: (25, 10_000),
            sol_referral_fee_pct: 50,
            sol_withdrawal_fee: (0, 10_000),
            t22_transfer_fee_bps: 100,
            t22_max_fee: 100_000_000_000,
        };
        let q = quote_toro_swap_lst_to_lst(1_000_000, &pool_a, &pool_b, 10, 0).unwrap();
        assert_eq!(q.intermediate_sol_lamports, 1_990_000);
        assert_eq!(q.router_fee_lamports, 1_990);
        assert_eq!(q.amount_out, 1_983_040);
        assert_eq!(q.referral_fee_tokens, 2_485);

        // PR #694 appreciating floor vector: escrow=150_001, supply=100_000 -> wrap(750)=499, unwrap(500)=750.
        let vault = ToroWrapVaultQuoteState {
            escrow_balance: 150_001,
            wrapped_supply: 100_000,
            min_initial_wrap: 1_000,
            wrap_referral_bps: 0,
            unwrap_fee_bps: 0,
            underlying_t22_fee_bps: 0,
            underlying_t22_max_fee: 0,
        };
        assert_eq!(quote_toro_wrap_route(750, &vault).unwrap().amount_out, 499);
        assert_eq!(quote_toro_unwrap_route(500, &vault).unwrap().amount_out, 750);
        assert!(quote_toro_wrap_route(1, &vault).is_err());

        // OKX PR #4 aggregator wire format with 0x07 monolith prefix.
        let okx_data = MonolithRouterDex::ToroPermissionlessLstMint
            .pack_okx_pr4_aggregator_args(1_000_000_000)
            .unwrap();
        assert_eq!(okx_data.len(), 18);
        assert_eq!(okx_data[0], module_id::TORO_PROTOCOL);
        assert_eq!(okx_data[1], ix_tags::TORO_LST_MINT_FROM_WSOL);
        assert_eq!(u64::from_le_bytes(okx_data[2..10].try_into().unwrap()), 1_000_000_000);
        assert_eq!(u64::from_le_bytes(okx_data[10..18].try_into().unwrap()), 1);
    }

    #[test]
    fn blender_binary_gaussian_pm_amm_solvency_and_kash_basis() {
        // Abramowitz & Stegun 7.1.26 accuracy checks.
        assert_eq!(normal_pdf_wad(0), 398_942_280);
        assert_eq!(normal_cdf_wad(0), 500_000_000);
        let cdf_1 = normal_cdf_wad(1_000_000_000);
        assert!(
            (841_344_000..=841_345_500).contains(&cdf_1),
            "Phi(1) out of range: {}",
            cdf_1
        );
        let cdf_neg1 = normal_cdf_wad(-1_000_000_000);
        assert_eq!(cdf_1 + cdf_neg1, PM_WAD);

        // Solvency check through buy + sell round trip.
        let unit = 1_000_000u64;
        let mut r_pass = 10_000u64;
        let mut r_fail = 10_000u64;
        let mut circ = 10_000u64;
        let mut escrow = circ * unit;
        let l = 10_000u64;

        let buy_in = 1_000 * unit;
        let buy = gaussian_pm_amm_buy_outcome(buy_in, unit, r_pass, r_fail, l, 30).unwrap();
        escrow += buy_in;
        circ += buy.pairs_minted;
        r_pass = buy.new_r_target;
        r_fail = buy.new_r_other;
        check_pm_amm_solvency(escrow, circ, circ, unit).unwrap();
        assert!(buy.total_outcome_out > buy.pairs_minted);

        let sell = gaussian_pm_amm_sell_outcome(
            buy.total_outcome_out,
            unit,
            r_pass,
            r_fail,
            l,
            30,
        )
        .unwrap();
        escrow -= sell.collateral_out;
        circ -= sell.pairs_merged;
        check_pm_amm_solvency(escrow, circ, circ, unit).unwrap();
        // Round trip must strictly lose fees + rounding (zero free money / strict pool solvency).
        assert!(sell.collateral_out < buy_in);

        // Cross-venue basis: Kash L2 prob = 62% vs pm-AMM prob = 50% (1200 bps gross > 130 bps fees).
        let prob_pm = gaussian_pm_amm_prob_pass_wad(10_000, 10_000, 10_000).unwrap();
        let basis = compute_kash_vs_pm_amm_basis(620_000_000_000_000_000, prob_pm, 100, 30);
        assert_eq!(basis.kash_prob_bps, 6_200);
        assert_eq!(basis.pm_amm_prob_bps, 5_000);
        assert_eq!(basis.gross_spread_bps, 1_200);
        assert_eq!(basis.net_edge_bps, 1_070);
        assert_eq!(basis.direction, CrossVenueBasisDirection::BuyPmAmmSellKash);
    }

    #[test]
    fn jupiter_amm_trait_dispatch_across_all_surfaces() {
        let mono = monolith_program_id();
        let usdc = Pubkey::from_base58(USDC_MINT_STR).unwrap();
        let wsol = Pubkey::from_base58(WSOL_MINT_STR).unwrap();

        // 1. KashWrap 0x01
        let r0 = 100_000_000u128 * KASH_USDC_TO_WAD;
        let supplies = [r0, r0];
        let mut amm_wrap = MonolithAmm::KashWrap {
            program_id: mono,
            snap: KashWrapMarketSnapshot {
                vault: pk(1),
                ksh_mint: pk(2),
                usdc_mint: usdc,
                kash_market: pk(3),
                kash_config: pk(4),
                kash_collateral: pk(5),
                vault_position: pk(6),
                kash_event_auth: pk(7),
                fee_vault: None,
                market_id: 1153,
                outcome: 0,
                num_outcomes: 2,
                reserve_wad: r0,
                aggregate_a: kash_aggregate(&supplies).unwrap(),
                outcome_supply_wad: r0,
                genesis_leg_wad: 20_000_000 * KASH_USDC_TO_WAD,
                protocol_fee_bps: 100,
                sell_fee_bps: 50,
                wrapped_supply: 0,
                tracked_position_wad: 0,
                transfer_fee_bps: 0,
                max_transfer_fee: 0,
            },
        };
        assert_eq!(amm_wrap.program_id(), mono);
        assert_eq!(amm_wrap.label(), "KashMonolithWrap0x01");
        let q1 = amm_wrap
            .quote(&JupiterQuoteParams {
                input_mint: usdc,
                output_mint: pk(2),
                amount: 10_000_000,
            })
            .unwrap();
        assert!(q1.out_amount > 0);
        let sw1 = amm_wrap
            .get_swap_and_account_metas(&JupiterSwapParams {
                source_mint: usdc,
                destination_mint: pk(2),
                source_token_account: pk(20),
                destination_token_account: pk(21),
                token_transfer_authority: pk(22),
                in_amount: 10_000_000,
                min_out_amount: q1.out_amount,
                deadline: 1_800_000_000,
            })
            .unwrap();
        assert_eq!(sw1.module_id, module_id::KASH_WRAP);
        assert_eq!(sw1.inner_tag, ix_tags::WRAP_FROM_BUY);
        assert_eq!(sw1.instruction.program_id, mono);

        // Exercise update() on KashWrap mint supply.
        let mut acct_map = HashMap::new();
        let mut fake_mint = vec![0u8; 82];
        fake_mint[36..44].copy_from_slice(&5_000_000u64.to_le_bytes());
        acct_map.insert(pk(2), fake_mint);
        amm_wrap.update(&acct_map).unwrap();

        // 2. ToroLst 0x07
        let amm_lst = MonolithAmm::ToroLst {
            program_id: mono,
            snap: ToroLstAmmSnapshot {
                stake_pool: pk(40),
                stake_pool_program: Pubkey::from_base58(SANCTUM_SPL_STAKE_POOL_PROGRAM_STR).unwrap(),
                withdraw_authority: pk(41),
                reserve_stake: pk(42),
                manager_fee_account: pk(43),
                referral_token_account: pk(44),
                sol_bridge: pk(45),
                wsol_bridge: pk(46),
                wsol_mint: wsol,
                lst_mint: Pubkey::from_base58(TOROSOL_MINT_STR).unwrap(),
                lst_token_program: Pubkey::from_base58(TOKEN_2022_PROGRAM_STR).unwrap(),
                pool_state: StakePoolQuoteState {
                    total_lamports: 2_000_000_000,
                    pool_token_supply: 1_000_000_000,
                    sol_deposit_fee: (0, 10_000),
                    sol_referral_fee_pct: 50,
                    sol_withdrawal_fee: (0, 10_000),
                    t22_transfer_fee_bps: 0,
                    t22_max_fee: 0,
                },
                base_router_fee_bps: 10,
                slot_ref_bps: 0,
            },
        };
        let torosol = Pubkey::from_base58(TOROSOL_MINT_STR).unwrap();
        let q2 = amm_lst
            .quote(&JupiterQuoteParams {
                input_mint: wsol,
                output_mint: torosol,
                amount: 1_000_000_000,
            })
            .unwrap();
        assert_eq!(q2.out_amount, 499_500_000);
        let sw2 = amm_lst
            .get_swap_and_account_metas(&JupiterSwapParams {
                source_mint: wsol,
                destination_mint: torosol,
                source_token_account: pk(50),
                destination_token_account: pk(51),
                token_transfer_authority: pk(52),
                in_amount: 1_000_000_000,
                min_out_amount: 1,
                deadline: 0,
            })
            .unwrap();
        assert_eq!(sw2.module_id, module_id::TORO_PROTOCOL);
        assert_eq!(sw2.inner_tag, ix_tags::TORO_LST_MINT_FROM_WSOL);
        assert_eq!(sw2.instruction.data.len(), 18);

        // 3. BlenderBinaryPmAmm 0x0A
        let amm_bin = MonolithAmm::BlenderBinaryPmAmm {
            program_id: mono,
            snap: BinaryPmAmmSnapshot {
                binary_market: pk(60),
                collateral_mint: usdc,
                collateral_escrow: pk(61),
                pass_mint: pk(62),
                fail_mint: pk(63),
                amm_pass_vault: pk(64),
                amm_fail_vault: pk(65),
                token_program: Pubkey::from_base58(TOKEN_2022_PROGRAM_STR).unwrap(),
                unit_collateral: 1_000_000,
                amm_pass_reserve: 5_000,
                amm_fail_reserve: 5_000,
                liquidity_l: 5_000,
                amm_fee_bps: 30,
                circulation: 5_000,
                escrow_balance: 5_000 * 1_000_000,
            },
        };
        let q3 = amm_bin
            .quote(&JupiterQuoteParams {
                input_mint: usdc,
                output_mint: pk(62),
                amount: 100_000_000,
            })
            .unwrap();
        assert!(q3.out_amount > 100);
        let sw3 = amm_bin
            .get_swap_and_account_metas(&JupiterSwapParams {
                source_mint: usdc,
                destination_mint: pk(62),
                source_token_account: pk(70),
                destination_token_account: pk(71),
                token_transfer_authority: pk(72),
                in_amount: 100_000_000,
                min_out_amount: q3.out_amount,
                deadline: 0,
            })
            .unwrap();
        assert_eq!(sw3.module_id, module_id::BLENDER_BINARY);
        assert_eq!(sw3.inner_tag, ix_tags::BINARY_BUY_OUTCOME_AMM);
        assert_eq!(sw3.instruction.data.len(), 19);

        // 4. ToroWrap 0x07 via JupiterAmm + update()
        let mut amm_toro_wrap = MonolithAmm::ToroWrap {
            program_id: mono,
            snap: ToroWrapAmmSnapshot {
                wrap_vault: pk(80),
                unwrapped_mint: usdc,
                unwrapped_token_program: Pubkey::from_base58(SPL_TOKEN_PROGRAM_STR).unwrap(),
                wrapped_mint: pk(81),
                wrapped_token_program: Pubkey::from_base58(TOKEN_2022_PROGRAM_STR).unwrap(),
                escrow: pk(82),
                referrer_wrapped_account: pk(83),
                state: ToroWrapVaultQuoteState {
                    escrow_balance: 150_001,
                    wrapped_supply: 100_000,
                    min_initial_wrap: 1_000,
                    wrap_referral_bps: 0,
                    unwrap_fee_bps: 0,
                    underlying_t22_fee_bps: 0,
                    underlying_t22_max_fee: 0,
                },
            },
        };
        assert_eq!(amm_toro_wrap.label(), "ToroMonolithWrap0x07");
        let q4 = amm_toro_wrap
            .quote(&JupiterQuoteParams {
                input_mint: usdc,
                output_mint: pk(81),
                amount: 750,
            })
            .unwrap();
        assert_eq!(q4.out_amount, 499);
        let sw4 = amm_toro_wrap
            .get_swap_and_account_metas(&JupiterSwapParams {
                source_mint: usdc,
                destination_mint: pk(81),
                source_token_account: pk(84),
                destination_token_account: pk(85),
                token_transfer_authority: pk(86),
                in_amount: 750,
                min_out_amount: 499,
                deadline: 0,
            })
            .unwrap();
        assert_eq!(sw4.module_id, module_id::TORO_PROTOCOL);
        assert_eq!(sw4.inner_tag, ix_tags::TORO_WRAP_ROUTE);
        assert_eq!(sw4.instruction.data.len(), 18);
        assert_eq!(sw4.account_metas.len(), 10);

        let mut tw_map = HashMap::new();
        let mut fake_escrow = vec![0u8; 165];
        fake_escrow[64..72].copy_from_slice(&200_000u64.to_le_bytes());
        tw_map.insert(pk(82), fake_escrow);
        amm_toro_wrap.update(&tw_map).unwrap();
        let q4_after = amm_toro_wrap
            .quote(&JupiterQuoteParams {
                input_mint: pk(81),
                output_mint: usdc,
                amount: 500,
            })
            .unwrap();
        assert_eq!(q4_after.out_amount, 1_000);
    }

    #[test]
    fn tranche_and_binary_split_merge_wire_builders_are_exact() {
        let mono = monolith_program_id();
        let tranche_acc = DepositKshTrancheAccounts {
            user: pk(1),
            tranche_vault: pk(2),
            senior_mint: pk(3),
            junior_mint: pk(4),
            user_senior: pk(5),
            user_junior: pk(6),
            kash_market: pk(7),
            ksh_mint: pk(8),
            user_ksh: pk(9),
            vault_ksh: pk(10),
            ksh_token_program: Pubkey::from_base58(TOKEN_2022_PROGRAM_STR).unwrap(),
        };
        let dep_ix = build_deposit_ksh_tranche_ix(mono, &tranche_acc, 5_000_000, 4_990_000);
        assert_eq!(dep_ix.data.len(), 18);
        assert_eq!(
            &dep_ix.data[0..2],
            &[module_id::KASH_TRANCHE, ix_tags::DEPOSIT_KSH_TRANCHE]
        );
        assert_eq!(dep_ix.accounts.len(), 12);

        let merge_ix = build_merge_tranche_ksh_ix(mono, &tranche_acc, 4_990_000, 0, 1_800_000_000);
        assert_eq!(merge_ix.data.len(), 27);
        assert_eq!(
            &merge_ix.data[0..2],
            &[module_id::KASH_TRANCHE, ix_tags::MERGE_TRANCHE]
        );
        assert_eq!(merge_ix.accounts.len(), 12);

        let bin_acc = BinarySplitMergeAccounts {
            user: pk(1),
            binary_market: pk(2),
            collateral_mint: pk(3),
            collateral_escrow: pk(4),
            pass_mint: pk(5),
            fail_mint: pk(6),
            user_collateral_account: pk(7),
            user_pass_account: pk(8),
            user_fail_account: pk(9),
            token_program: Pubkey::from_base58(TOKEN_2022_PROGRAM_STR).unwrap(),
        };
        let sp_ix = build_binary_split_mint_ix(mono, &bin_acc, 250);
        assert_eq!(sp_ix.data.len(), 10);
        assert_eq!(
            &sp_ix.data[0..2],
            &[module_id::BLENDER_BINARY, ix_tags::BINARY_SPLIT_MINT]
        );
        assert_eq!(sp_ix.accounts.len(), 10);

        let mb_ix = build_binary_merge_burn_ix(mono, &bin_acc, 250);
        assert_eq!(mb_ix.data.len(), 10);
        assert_eq!(
            &mb_ix.data[0..2],
            &[module_id::BLENDER_BINARY, ix_tags::BINARY_MERGE_BURN]
        );
        assert_eq!(mb_ix.accounts.len(), 10);
    }

    #[test]
    fn custom_whirlpools_config_discovery_routing_and_100pct_retention() {
        let cfg_pk = pk(90);
        let other_cfg_pk = pk(91);
        let mint_a = pk(92);
        let mint_b = pk(93);
        let vault_a = pk(94);
        let vault_b = pk(95);

        // Construct exact 653-byte Orca Whirlpool account snapshot under a custom WhirlpoolsConfig.
        let mut raw = vec![0u8; ORCA_WHIRLPOOL_MIN_LEN];
        raw[0..8].copy_from_slice(&ORCA_WHIRLPOOL_DISC);
        raw[8..40].copy_from_slice(cfg_pk.as_ref_bytes());
        raw[41..43].copy_from_slice(&64u16.to_le_bytes());
        raw[45..47].copy_from_slice(&100u16.to_le_bytes()); // fee_rate = 100 -> 1 bps
        raw[47..49].copy_from_slice(&2_500u16.to_le_bytes()); // protocol_fee_rate = 25% (0% Orca DAO cut)
        raw[49..65].copy_from_slice(&10_000_000_000u128.to_le_bytes());
        raw[65..81].copy_from_slice(&(1u128 << 64).to_le_bytes());
        raw[101..133].copy_from_slice(mint_a.as_ref_bytes());
        raw[133..165].copy_from_slice(vault_a.as_ref_bytes());
        raw[181..213].copy_from_slice(mint_b.as_ref_bytes());
        raw[213..245].copy_from_slice(vault_b.as_ref_bytes());

        let filter = CustomWhirlpoolsConfigFilter {
            allowed_configs: vec![cfg_pk],
            allow_token_2022_transfer_fee: true,
        };
        let hdr = filter.matches_pool_bytes(&raw).unwrap();
        assert_eq!(hdr.whirlpools_config, cfg_pk);
        assert_eq!(hdr.fee_rate, 100);
        assert_eq!(hdr.protocol_fee_rate, 2_500);

        let wrong_filter = CustomWhirlpoolsConfigFilter {
            allowed_configs: vec![other_cfg_pk],
            allow_token_2022_transfer_fee: true,
        };
        assert_eq!(
            wrong_filter.matches_pool_bytes(&raw).unwrap_err(),
            AdapterError::UnsupportedMintPair
        );

        let snap_custom = CustomWhirlpoolAmmSnapshot {
            pool: pk(96),
            whirlpools_config: cfg_pk,
            fee_authority: pk(97),
            collect_protocol_fees_authority: pk(98),
            is_custom_config: true,
            token_mint_a: mint_a,
            token_mint_b: mint_b,
            token_program_a: Pubkey::from_base58(TOKEN_2022_PROGRAM_STR).unwrap(),
            token_program_b: Pubkey::from_base58(SPL_TOKEN_PROGRAM_STR).unwrap(),
            token_vault_a: vault_a,
            token_vault_b: vault_b,
            tick_arrays: [pk(99), pk(100), pk(101)],
            oracle: pk(102),
            fee_rate: hdr.fee_rate,
            protocol_fee_rate: hdr.protocol_fee_rate,
            liquidity: hdr.liquidity,
            sqrt_price_x64: hdr.sqrt_price_x64,
            t22_fee_a_bps: 20,
            t22_max_fee_a: u64::MAX,
            t22_fee_b_bps: 0,
            t22_max_fee_b: 0,
        };
        let q_custom = quote_custom_whirlpool_swap(&snap_custom, 10_000_000, true).unwrap();
        assert_eq!(q_custom.input_t22_fee, 20_000);
        assert_eq!(q_custom.effective_total_bps, 21);
        assert_eq!(q_custom.fee_retention_bps, 10_000); // 100.00% retained on custom WhirlpoolsConfig!

        let mut snap_canonical = snap_custom.clone();
        snap_canonical.is_custom_config = false;
        snap_canonical.protocol_fee_rate = 1_300;
        let q_canon = quote_custom_whirlpool_swap(&snap_canonical, 10_000_000, true).unwrap();
        assert_eq!(q_canon.fee_retention_bps, 9_938); // 99.38% retained on canonical 1 bp Orca + 20 bp T22!

        let mut amm = MonolithAmm::CustomWhirlpool { snap: snap_custom };
        assert_eq!(amm.label(), "StaccCustomWhirlpoolConfig");
        assert_eq!(
            amm.program_id(),
            Pubkey::from_base58(ORCA_WHIRLPOOL_PROGRAM_STR).unwrap()
        );
        // Simulate 1-slot real-time set_fee_rate ratchet from 1 bps (100) to 25 bps (2_500)!
        raw[45..47].copy_from_slice(&2_500u16.to_le_bytes());
        let mut map = HashMap::new();
        map.insert(pk(96), raw);
        amm.update(&map).unwrap();
        let jq = amm
            .quote(&JupiterQuoteParams {
                input_mint: mint_a,
                output_mint: mint_b,
                amount: 10_000_000,
            })
            .unwrap();
        assert_eq!(jq.fee_bps, 45); // 20 bps T22 + 25 bps 1-slot ratcheted custom pool fee!
        let sw = amm
            .get_swap_and_account_metas(&JupiterSwapParams {
                source_mint: mint_a,
                destination_mint: mint_b,
                source_token_account: pk(103),
                destination_token_account: pk(104),
                token_transfer_authority: pk(105),
                in_amount: 10_000_000,
                min_out_amount: jq.out_amount,
                deadline: 0,
            })
            .unwrap();
        assert_eq!(sw.instruction.data.len(), 43);
        assert_eq!(&sw.instruction.data[0..8], &ORCA_IX_SWAP_V2);
        assert_eq!(sw.account_metas.len(), 15);
    }
}

