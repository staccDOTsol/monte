//! Constant-product quote for a Solana bonding curve.
//!
//! The account layout and the uncapped quote math are the curve client from
//! `~/triton/curve-launchpad` on Jarett's MacBook Pro (2026-05, branch
//! `feature/stacc-rewrite`, remote `github.com/staccDOTsol/curve-launchpad`).
//! `web/src/lib/curveSim.ts` there is a port of
//! `staccana_meme_nav::ConstantProductMarket`: virtual reserves, then real
//! reserves, then supply, then a completion flag, then an optional quote mint.
//!
//! This is the quote. It does not speak to a Solana RPC, and it does not
//! submit orders. [`crate::solana_cpmm`] stays free of keys and endpoints.
//! The book a strategy reads is built in `monte_market_data::solana_cpmm`.

/// Wrapped SOL, the quote mint a legacy curve implies when the account is
/// too short to carry one, or the mint field is all zeros.
pub const WSOL_MINT: [u8; 32] = [
    0x06, 0x9b, 0x88, 0x57, 0xfe, 0xab, 0x81, 0x84, 0xfb, 0x68, 0x7f, 0x63, 0x46, 0x18, 0xc0, 0x35,
    0xda, 0xc4, 0x39, 0xdc, 0x1a, 0xeb, 0x3b, 0x55, 0x98, 0xa0, 0xf0, 0x00, 0x00, 0x00, 0x00, 0x01,
];

const MIN_LEN: usize = 49;
const QUOTE_MINT_OFFSET: usize = 81;
const QUOTE_MINT_LEN: usize = 32;

/// Reserves of one bonding curve, in raw atoms.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct CurveState {
    pub virtual_base: u128,
    pub virtual_quote: u128,
    pub real_base: u128,
    pub real_quote: u128,
    pub total_supply: u128,
    pub complete: bool,
    pub quote_mint: [u8; 32],
}

impl CurveState {
    pub fn effective_base(&self) -> u128 {
        self.virtual_base.saturating_add(self.real_base)
    }

    pub fn effective_quote(&self) -> u128 {
        self.virtual_quote.saturating_add(self.real_quote)
    }
}

/// Read a curve account. `None` when the buffer is shorter than the reserve
/// prefix. A missing or all-zero quote mint is wrapped SOL.
pub fn parse_curve_account(data: &[u8]) -> Option<CurveState> {
    if data.len() < MIN_LEN {
        return None;
    }
    let quote_mint = if data.len() >= QUOTE_MINT_OFFSET + QUOTE_MINT_LEN {
        let mut mint = [0u8; QUOTE_MINT_LEN];
        mint.copy_from_slice(&data[QUOTE_MINT_OFFSET..QUOTE_MINT_OFFSET + QUOTE_MINT_LEN]);
        if mint == [0u8; QUOTE_MINT_LEN] {
            WSOL_MINT
        } else {
            mint
        }
    } else {
        WSOL_MINT
    };
    Some(CurveState {
        virtual_base: read_u64(data, 8),
        virtual_quote: read_u64(data, 16),
        real_base: read_u64(data, 24),
        real_quote: read_u64(data, 32),
        total_supply: read_u64(data, 40),
        complete: data[48] != 0,
        quote_mint,
    })
}

fn read_u64(data: &[u8], offset: usize) -> u128 {
    u128::from(u64::from_le_bytes(
        data[offset..offset + 8].try_into().unwrap(),
    ))
}

fn mul_u128_wide(a: u128, b: u128) -> (u128, u128) {
    const MASK64: u128 = (1u128 << 64) - 1;
    let a_lo = a & MASK64;
    let a_hi = a >> 64;
    let b_lo = b & MASK64;
    let b_hi = b >> 64;
    let p0 = a_lo * b_lo;
    let p1 = a_lo * b_hi;
    let p2 = a_hi * b_lo;
    let p3 = a_hi * b_hi;
    let mid = (p0 >> 64) + (p1 & MASK64) + (p2 & MASK64);
    let lo = (p0 & MASK64) | ((mid & MASK64) << 64);
    let hi = p3 + (p1 >> 64) + (p2 >> 64) + (mid >> 64);
    (hi, lo)
}

fn mul_div_rem(a: u128, b: u128, den: u128) -> Option<(u128, u128)> {
    if den == 0 {
        return None;
    }
    if let Some(prod) = a.checked_mul(b) {
        return Some((prod / den, prod % den));
    }
    let (hi, lo) = mul_u128_wide(a, b);
    if hi >= den {
        return None;
    }
    let mut rem = hi;
    let mut q = 0u128;
    for bit in (0..128).rev() {
        let rem_overflow = (rem >> 127) != 0;
        rem = (rem << 1) | ((lo >> bit) & 1);
        if rem_overflow || rem >= den {
            rem = rem.wrapping_sub(den);
            q |= 1u128 << bit;
        }
    }
    Some((q, rem))
}

fn mul_div_floor(a: u128, b: u128, den: u128) -> Option<u128> {
    mul_div_rem(a, b, den).map(|(q, _)| q)
}

fn mul_div_ceil(a: u128, b: u128, den: u128) -> Option<u128> {
    let (q, rem) = mul_div_rem(a, b, den)?;
    if rem == 0 { Some(q) } else { q.checked_add(1) }
}

/// Uncapped quote atoms a sale of `base_in` base atoms would return.
/// Theoretical curve proceeds, not capped by the real quote reserve.
pub fn cumulative_quote_out(state: &CurveState, base_in: u128) -> Option<u128> {
    if base_in == 0 {
        return Some(0);
    }
    let base = state.effective_base();
    let quote = state.effective_quote();
    if base == 0 || quote == 0 {
        return Some(0);
    }
    // Identical to `quote - ceil(base * quote / (base + base_in))`, without
    // overflowing `u128` when `base * quote >= 2^128`.
    let base_after = base.checked_add(base_in)?;
    mul_div_floor(quote, base_in, base_after)
}

/// Quote atoms required to buy `base_out` base atoms from the curve.
pub fn quote_in_for_base_out(state: &CurveState, base_out: u128) -> Option<u128> {
    if base_out == 0 {
        return Some(0);
    }
    let base = state.effective_base();
    let quote = state.effective_quote();
    if base == 0 || quote == 0 || base_out >= base {
        return None;
    }
    // Identical to `ceil(base * quote / (base - base_out)) - quote`, without
    // overflowing `u128` when `base * quote >= 2^128`.
    let base_after = base - base_out;
    mul_div_ceil(quote, base_out, base_after)
}

/// How much a deposit of `deposit` base atoms adds to the curve's valuation
/// of a vault that already holds `vault_amount`.
pub fn preview_deposit_quote(
    state: &CurveState,
    vault_amount: u128,
    deposit: u128,
) -> Option<u128> {
    if deposit == 0 {
        return Some(0);
    }
    let before = cumulative_quote_out(state, vault_amount)?;
    let after = cumulative_quote_out(state, vault_amount.checked_add(deposit)?)?;
    Some(after.saturating_sub(before))
}

/// How much redeeming `redeem` base atoms removes from that valuation.
pub fn preview_redeem_quote(state: &CurveState, vault_amount: u128, redeem: u128) -> Option<u128> {
    if redeem == 0 || vault_amount == 0 {
        return Some(0);
    }
    let capped = redeem.min(vault_amount);
    let before = cumulative_quote_out(state, vault_amount)?;
    let after = cumulative_quote_out(state, vault_amount - capped)?;
    Some(before.saturating_sub(after))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pump() -> CurveState {
        CurveState {
            virtual_base: 1_073_000_000_000_000,
            virtual_quote: 30_000_000_000,
            real_base: 0,
            real_quote: 0,
            total_supply: 1_000_000_000_000_000,
            complete: false,
            quote_mint: WSOL_MINT,
        }
    }

    fn account(state: &CurveState, mint: Option<[u8; 32]>) -> Vec<u8> {
        let mut data = vec![0u8; if mint.is_some() { 113 } else { 49 }];
        data[8..16].copy_from_slice(&u64::try_from(state.virtual_base).unwrap().to_le_bytes());
        data[16..24].copy_from_slice(&u64::try_from(state.virtual_quote).unwrap().to_le_bytes());
        data[24..32].copy_from_slice(&u64::try_from(state.real_base).unwrap().to_le_bytes());
        data[32..40].copy_from_slice(&u64::try_from(state.real_quote).unwrap().to_le_bytes());
        data[40..48].copy_from_slice(&u64::try_from(state.total_supply).unwrap().to_le_bytes());
        data[48] = u8::from(state.complete);
        if let Some(mint) = mint {
            data[81..113].copy_from_slice(&mint);
        }
        data
    }

    #[test]
    fn a_short_account_is_refused_and_a_legacy_curve_quotes_wrapped_sol() {
        assert!(parse_curve_account(&[0u8; 48]).is_none());
        let parsed = parse_curve_account(&account(&pump(), None)).unwrap();
        assert_eq!(parsed, pump());
        assert!(!parsed.complete);
    }

    #[test]
    fn an_all_zero_quote_mint_is_wrapped_sol() {
        let parsed = parse_curve_account(&account(&pump(), Some([0u8; 32]))).unwrap();
        assert_eq!(parsed.quote_mint, WSOL_MINT);
        let mut other = [0u8; 32];
        other[0] = 1;
        let parsed = parse_curve_account(&account(&pump(), Some(other))).unwrap();
        assert_eq!(parsed.quote_mint, other);
    }

    #[test]
    fn selling_base_returns_less_quote_than_buying_it_costs() {
        let state = pump();
        let out = cumulative_quote_out(&state, 1_000_000).unwrap();
        let inn = quote_in_for_base_out(&state, 1_000_000).unwrap();
        assert!(out > 0);
        assert!(inn > out);
        assert_eq!(cumulative_quote_out(&state, 0).unwrap(), 0);
        assert_eq!(preview_deposit_quote(&state, 0, 0).unwrap(), 0);
        assert_eq!(preview_redeem_quote(&state, 0, 5).unwrap(), 0);
    }

    #[test]
    fn a_deposit_raises_valuation_by_the_marginal_slice() {
        let state = pump();
        let held = 1_000_000_u128;
        let deposit = 250_000_u128;
        let before = cumulative_quote_out(&state, held).unwrap();
        let after = cumulative_quote_out(&state, held + deposit).unwrap();
        assert_eq!(
            preview_deposit_quote(&state, held, deposit).unwrap(),
            after - before
        );
        assert_eq!(
            preview_redeem_quote(&state, held + deposit, deposit).unwrap(),
            after - before
        );
    }

    #[test]
    fn large_reserves_do_not_overflow_intermediate_u128_product() {
        // Two u64::MAX reserves give effective_base * effective_quote > u128::MAX.
        let state = CurveState {
            virtual_base: u128::from(u64::MAX),
            virtual_quote: u128::from(u64::MAX),
            real_base: u128::from(u64::MAX),
            real_quote: u128::from(u64::MAX),
            total_supply: u128::from(u64::MAX),
            complete: false,
            quote_mint: WSOL_MINT,
        };
        assert!(state.effective_base().checked_mul(state.effective_quote()).is_none());
        let amount = state.effective_base();
        // Selling an amount equal to effective_base yields floor(quote / 2).
        assert_eq!(
            cumulative_quote_out(&state, amount).unwrap(),
            state.effective_quote() / 2
        );
        // Buying half of effective_base costs exactly effective_quote.
        let half = state.effective_base() / 2;
        assert_eq!(
            quote_in_for_base_out(&state, half).unwrap(),
            state.effective_quote()
        );
        // Buying the entire base reserve or more is impossible.
        assert!(quote_in_for_base_out(&state, state.effective_base()).is_none());
    }
}
