//! What the concentrated-liquidity venues (Uniswap v3 and v4) share in naming
//! a pool: `<VENUE>.<chain ID>.<BASE><QUOTE>_<fee>`, with `currency0`
//! (`token0`) the base and `currency1` the quote.
//!
//! The chain ID is the namespace: Uniswap runs on many chains, and the same
//! pair and fee on two of them are two pools. It is the chain's EIP-155 ID,
//! as `eth_chainId` gives it: Monad mainnet is `143`, so the MON/USDC pool
//! charging 0.05% on Uniswap v4 is `UNIV4.143.MONUSDC_500`.
//!
//! Each currency is named by its token's `symbol()`, uppercased with only
//! letters and digits kept; the native token and its wrapped form, WMON, are
//! both `MON`. The fee is the pool's fee in pips (millionths): a pair has one
//! pool per fee, and a fee in basis points can be fractional.
//!
//! A pool whose `currency0` is a quote currency and `currency1` is not
//! (USDC/WETH) is refused rather than named: it would need its prices
//! inverted to name the pair the usual way round.
use crate::evm::market_definition::{NATIVE_SYMBOL, Token, symbol_part};

/// Monad mainnet's chain ID.
pub const MONAD_CHAIN_ID: u64 = 143;

/// The chain's wrapped native token, WMON, named for the native token, as
/// Crystal names it: a WMON pool and a native MON pool trade the same thing.
pub const MONAD_WRAPPED_NATIVE: &str = "0x3bd359c1119da7da1d913d1c4d2b7c461115433a";

/// Refuse a chain whose tokens this rule cannot name. Naming knows Monad's
/// native token (`MON`, the zero address and WMON) and nothing else's, so a
/// pool on another chain would name its native token wrongly.
pub fn ensure_known_chain(venue: &str, chain_id: u64) -> Result<(), String> {
    if chain_id == MONAD_CHAIN_ID {
        return Ok(());
    }
    Err(format!(
        "{venue} on chain {chain_id} is not supported: only Monad ({MONAD_CHAIN_ID}) has its \
         native token and deployments known"
    ))
}

/// Currencies a pair is quoted in. A pool with one of these as `currency0`
/// and not as `currency1` would be named the wrong way round.
const QUOTE_CURRENCIES: &[&str] = &["USDC", "AUSD", "USDT", "USDT0"];

/// What a pool's two currencies are called.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PairName {
    /// The base's display name: its symbol, or `MON`.
    pub base: String,
    pub quote: String,
    /// The instrument ID: `<venue>.<chain ID>.<BASE><QUOTE>_<fee>`.
    pub instrument: String,
}

/// The name a token goes by.
fn display(token: &Token) -> String {
    if token.address.eq_ignore_ascii_case(MONAD_WRAPPED_NATIVE) {
        NATIVE_SYMBOL.to_owned()
    } else {
        token.symbol.clone()
    }
}

/// The name of `pool` on `venue` on chain `chain_id`, trading `currency0`
/// against `currency1` at `fee` pips.
pub fn pair_name(
    venue: &str,
    chain_id: u64,
    pool: &str,
    currency0: &Token,
    currency1: &Token,
    fee: u32,
) -> Result<PairName, String> {
    ensure_known_chain(venue, chain_id)?;
    let base = display(currency0);
    let quote = display(currency1);
    let base_part = symbol_part(venue, &base)?;
    let quote_part = symbol_part(venue, &quote)?;
    if QUOTE_CURRENCIES.contains(&base_part.as_str())
        && !QUOTE_CURRENCIES.contains(&quote_part.as_str())
    {
        return Err(format!(
            "{venue} pool {pool} trades {quote} for {base}, which would name it the wrong \
             way round; a pool whose base would be currency1 is not recorded"
        ));
    }
    Ok(PairName {
        instrument: format!("{venue}.{chain_id}.{base_part}{quote_part}_{fee}"),
        base,
        quote,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn token(address: &str, symbol: &str, decimals: u32) -> Token {
        Token {
            address: address.to_owned(),
            symbol: symbol.to_owned(),
            decimals,
        }
    }

    #[test]
    fn wrapped_mon_normalizes_case_insensitively_to_mon() {
        let wmon_upper = MONAD_WRAPPED_NATIVE.to_ascii_uppercase();
        let usdc = token("0x754704bc059f8c67012fed69bc8a327a5aafb603", "USDC", 6);
        let pair = pair_name(
            "UNIV3",
            MONAD_CHAIN_ID,
            "0x659bd0bc4167ba25c62e05656f78043e7ed4a9da",
            &token(&wmon_upper, "WMON", 18),
            &usdc,
            500,
        )
        .unwrap();
        assert_eq!(pair.base, "MON");
        assert_eq!(pair.quote, "USDC");
        assert_eq!(pair.instrument, "UNIV3.143.MONUSDC_500");
    }

    #[test]
    fn quote_as_currency0_is_refused_unless_both_are_quotes() {
        let usdc = token("0x754704bc059f8c67012fed69bc8a327a5aafb603", "USDC", 6);
        let weth = token("0xee8c0e9f1bffb4eb878d8f15f368a02a35481242", "WETH", 18);
        let usdt0 = token("0xe7cd86e13ac4309349f30b3435a9d337750fc82d", "USDT0", 6);
        assert!(pair_name("UNIV3", MONAD_CHAIN_ID, "0xpool", &usdc, &weth, 500).is_err());
        let stable = pair_name("UNIV3", MONAD_CHAIN_ID, "0xpool", &usdc, &usdt0, 100).unwrap();
        assert_eq!(stable.instrument, "UNIV3.143.USDCUSDT0_100");
    }

    #[test]
    fn unknown_chain_is_refused() {
        let err = ensure_known_chain("UNIV3", 1).unwrap_err();
        assert!(err.contains("chain 1 is not supported"), "{err}");
    }
}
