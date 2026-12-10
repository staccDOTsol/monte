//! Configuration for the canonical unsigned/dry-run Solana execution venue.
//!
//! All RPC URLs are referenced strictly by environment variable name
//! (`rpc_url_env`, defaulting to `SOLANA_RPC_URL`), never embedded as raw
//! endpoint strings or API keys in config files. Execution stops strictly at
//! the unsigned SIMD-0385 Transaction v1 (`0x81`) / dry-run boundary: no
//! private keys are read, no transactions are signed, and nothing is broadcast.

use monte_core::InstrumentId;
use serde::Deserialize;

/// Default environment variable carrying the server-side Solana RPC URL.
pub const DEFAULT_SOLANA_RPC_URL_ENV: &str = "SOLANA_RPC_URL";

/// Supported Solana venue prefixes accepted by the canonical adapter.
pub const SUPPORTED_SOLANA_VENUE_PREFIXES: &[&str] = &[
    "ORCA", "RAYDIUM", "METEORA", "JUPITER", "KAMINO", "MARGINFI", "KASH",
];

fn default_dry_run() -> bool {
    true
}

/// Optional Marginfi v2 flash-loan bracket account addresses (all public
/// addresses, never private keys).
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SolanaMarginfiFlashConfig {
    pub group: String,
    pub marginfi_account: String,
    pub bank: String,
    pub liquidity_vault: String,
    pub liquidity_vault_authority: String,
    pub token_program: String,
    pub user_token_account: String,
    pub borrow_amount: u64,
}

/// Optional Kash freeze-cliff gate parameters checked before packing a batch.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SolanaKashFlashGateConfig {
    pub now_sec: i128,
    pub freeze_time_sec: i128,
    pub freeze_buffer_sec: i128,
    pub ramp_window_sec: i128,
    pub base_max_ltv_bps: u32,
}

/// Runtime config for `venue.type == "Solana"`.
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SolanaVenueConfig {
    #[serde(default)]
    pub instrument: Option<InstrumentId>,
    #[serde(default)]
    pub tick_size: Option<f64>,
    /// Environment variable name holding the read-only/server-side RPC URL.
    /// Defaults to [`DEFAULT_SOLANA_RPC_URL_ENV`]. Never store raw URLs or
    /// API keys here.
    #[serde(default)]
    pub rpc_url_env: Option<String>,
    /// Dry-run unsigned boundary flag. Must remain `true`; live signing and
    /// mainnet broadcast are explicitly refused.
    #[serde(default = "default_dry_run")]
    pub dry_run: bool,
    /// Public base58 fee-payer address written into unsigned v1 messages.
    #[serde(default)]
    pub fee_payer: Option<String>,
    /// Optional base58 recent blockhash (lifetime) for offline deterministic
    /// compilation; defaults to a zeroed dry-run placeholder when unset.
    #[serde(default)]
    pub recent_blockhash: Option<String>,
    /// Optional Kamino lending program base58 address for 0% flash-loan wrap.
    #[serde(default)]
    pub kamino_program: Option<String>,
    /// Optional Marginfi v2 flash-loan bracket config (reconciled from PR #61).
    #[serde(default)]
    pub marginfi_flash: Option<SolanaMarginfiFlashConfig>,
    /// Optional Kash freeze-cliff gate checked before packing (reconciled from PR #65).
    #[serde(default)]
    pub kash_flash_gate: Option<SolanaKashFlashGateConfig>,
    /// Delegate unsigned monolith bundle packing to `monte-kash-quote` (PR #62).
    #[serde(default)]
    pub kash_bundle_mode: bool,
    #[serde(default)]
    pub compute_unit_limit: Option<u32>,
    #[serde(default)]
    pub priority_fee_lamports: Option<u64>,
    #[serde(default)]
    pub target_base_quantity: Option<f64>,
    #[serde(default)]
    pub max_order_quantity: Option<f64>,
    #[serde(default)]
    pub max_order_quote_notional: Option<f64>,
}

impl SolanaVenueConfig {
    pub fn rpc_url_env(&self) -> &str {
        self.rpc_url_env
            .as_deref()
            .unwrap_or(DEFAULT_SOLANA_RPC_URL_ENV)
    }

    /// Extract the Solana venue prefix (e.g. `ORCA`, `RAYDIUM`, `METEORA`,
    /// `JUPITER`, `KAMINO`, `MARGINFI`, `KASH`) from `instrument`.
    pub fn venue_prefix(&self) -> Option<&str> {
        self.instrument
            .as_ref()
            .and_then(|id| id.as_str().split_once('.'))
            .map(|(prefix, _)| prefix)
    }
}
