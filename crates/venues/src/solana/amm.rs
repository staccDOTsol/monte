//! Mint pairs inside Solana AMM accounts.
//!
//! Offsets are the ones checked in the untracked `vixen-stream` crate from
//! `jupjit/CLAUDE.only` on the MacBook Pro (mac1), against the public IDLs
//! named in that file. A pool is named `SOL.<label>.<mint A>.<mint B>`. The
//! account does not carry token symbols, so this is not a recorded instrument
//! id and it is not listed as a base-unit venue.

/// One AMM whose account layout we can read.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SolanaAmm {
    pub program: &'static str,
    pub label: &'static str,
    pub mint_a: usize,
    pub mint_b: usize,
}

/// Programs whose two mints sit at fixed offsets. Order-book programs in the
/// original stream (Lifinity, Phoenix, OpenBook) are omitted: that code
/// returned no mints for them.
pub const AMMS: &[SolanaAmm] = &[
    SolanaAmm {
        program: "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc",
        label: "WHIRLPOOL",
        mint_a: 101,
        mint_b: 181,
    },
    SolanaAmm {
        program: "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK",
        label: "RAYDIUM_CLMM",
        mint_a: 73,
        mint_b: 105,
    },
    SolanaAmm {
        program: "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8",
        label: "RAYDIUM_AMM_V4",
        mint_a: 400,
        mint_b: 432,
    },
    SolanaAmm {
        program: "CPMMoo8L3F4NbTegBCKVNunggL7H1ZpdTHKxQB5qKP1C",
        label: "RAYDIUM_CPMM",
        mint_a: 168,
        mint_b: 200,
    },
    SolanaAmm {
        program: "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo",
        label: "METEORA_DLMM",
        mint_a: 88,
        mint_b: 120,
    },
    SolanaAmm {
        program: "cpamdpZCGKUy5JxQXB4dcpGPiikHawvSWAd6mEn1sGG",
        label: "METEORA_DAMM_V2",
        mint_a: 168,
        mint_b: 200,
    },
];

/// A pool account that named both of its mints.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PoolTouch {
    pub label: &'static str,
    pub pool: [u8; 32],
    pub mint_a: [u8; 32],
    pub mint_b: [u8; 32],
    /// `SOL.<label>.<mint A>.<mint B>`.
    pub instrument: String,
}

/// `SOL.<label>.<mint A>.<mint B>`, mints in base58.
pub fn instrument_id(label: &str, mint_a: &[u8; 32], mint_b: &[u8; 32]) -> String {
    format!(
        "SOL.{label}.{}.{}",
        bs58::encode(mint_a).into_string(),
        bs58::encode(mint_b).into_string()
    )
}

fn program_bytes(program: &str) -> Option<[u8; 32]> {
    let bytes = bs58::decode(program).into_vec().ok()?;
    bytes.try_into().ok()
}

/// Read the two mints out of `data` when `owner` is one of [`AMMS`].
pub fn extract_pool(owner: &[u8; 32], pool: [u8; 32], data: &[u8]) -> Option<PoolTouch> {
    let amm = AMMS
        .iter()
        .find(|amm| program_bytes(amm.program) == Some(*owner))?;
    let end_a = amm.mint_a.checked_add(32)?;
    let end_b = amm.mint_b.checked_add(32)?;
    if data.len() < end_a.max(end_b) {
        return None;
    }
    let mut mint_a = [0u8; 32];
    let mut mint_b = [0u8; 32];
    mint_a.copy_from_slice(&data[amm.mint_a..end_a]);
    mint_b.copy_from_slice(&data[amm.mint_b..end_b]);
    let instrument = instrument_id(amm.label, &mint_a, &mint_b);
    Some(PoolTouch {
        label: amm.label,
        pool,
        mint_a,
        mint_b,
        instrument,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn owner(program: &str) -> [u8; 32] {
        bs58::decode(program)
            .into_vec()
            .unwrap()
            .try_into()
            .unwrap()
    }

    #[test]
    fn whirlpool_mints_become_a_sol_instrument() {
        let program = AMMS[0].program;
        let mut data = vec![0u8; 256];
        let mint_a = [1u8; 32];
        let mint_b = [2u8; 32];
        data[101..133].copy_from_slice(&mint_a);
        data[181..213].copy_from_slice(&mint_b);
        let pool = [9u8; 32];
        let touch = extract_pool(&owner(program), pool, &data).unwrap();
        assert_eq!(touch.label, "WHIRLPOOL");
        assert_eq!(touch.mint_a, mint_a);
        assert_eq!(touch.mint_b, mint_b);
        assert_eq!(
            touch.instrument,
            format!(
                "SOL.WHIRLPOOL.{}.{}",
                bs58::encode(mint_a).into_string(),
                bs58::encode(mint_b).into_string()
            )
        );
    }

    #[test]
    fn a_short_account_and_an_unknown_owner_are_not_pools() {
        let program = AMMS[0].program;
        assert!(extract_pool(&owner(program), [0; 32], &[0u8; 50]).is_none());
        assert!(extract_pool(&[3; 32], [0; 32], &[0u8; 256]).is_none());
    }

    #[test]
    fn every_listed_amm_decodes() {
        for amm in AMMS {
            let mut data = vec![0u8; amm.mint_b + 32];
            data[amm.mint_a] = 4;
            data[amm.mint_b] = 5;
            let touch = extract_pool(&owner(amm.program), [7; 32], &data).unwrap();
            assert_eq!(touch.label, amm.label);
            assert!(touch.instrument.starts_with(&format!("SOL.{}", amm.label)));
        }
    }
}
