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
        if actual_leading_zeros != leading_zeros {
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

#[derive(Clone, Copy, Debug, PartialEq, Eq, Default)]
pub struct U256(pub [u64; 4]); // little-endian limbs: [lo, ..., hi]

impl Ord for U256 {
    fn cmp(&self, other: &Self) -> std::cmp::Ordering {
        self.cmp_val(*other)
    }
}

impl PartialOrd for U256 {
    fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }
}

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
        if cmp_u512(lo.full_mul(lo), wide) == std::cmp::Ordering::Less {
            return Err(AdapterError::Overflow);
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

