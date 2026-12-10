//! Validation for [`crate::SolanaVenueConfig`].

use crate::{SUPPORTED_SOLANA_VENUE_PREFIXES, SolanaVenueConfig, ValidationError};

fn is_env_var_name(name: &str) -> bool {
    let mut chars = name.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    (first.is_ascii_alphabetic() || first == '_')
        && chars.all(|ch| ch.is_ascii_alphanumeric() || ch == '_')
}

fn is_base58_chars(value: &str) -> bool {
    !value.is_empty()
        && value.len() >= 32
        && value.len() <= 44
        && value
            .bytes()
            .all(|b| matches!(b, b'1'..=b'9' | b'A'..=b'H' | b'J'..=b'N' | b'P'..=b'Z' | b'a'..=b'k' | b'm'..=b'z'))
}

fn validate_opt_positive(value: Option<f64>, path: &str, errors: &mut Vec<ValidationError>) {
    if let Some(v) = value
        && (!v.is_finite() || v <= 0.0)
    {
        errors.push(ValidationError::new(path, "must be a positive finite number"));
    }
}

pub(crate) fn validate_solana_venue(
    venue: &SolanaVenueConfig,
    errors: &mut Vec<ValidationError>,
) {
    match venue.instrument.as_ref() {
        None => errors.push(ValidationError::new(
            "venue.instrument",
            "missing instrument",
        )),
        Some(instrument) => match instrument.as_str().split_once('.') {
            Some((prefix, symbol))
                if !symbol.is_empty() && SUPPORTED_SOLANA_VENUE_PREFIXES.contains(&prefix) => {}
            Some((prefix, "")) => errors.push(ValidationError::new(
                "venue.instrument",
                format!("Solana instrument {prefix}. has an empty symbol"),
            )),
            Some((prefix, _)) => errors.push(ValidationError::new(
                "venue.instrument",
                format!(
                    "unsupported Solana venue prefix `{prefix}` (supported: {})",
                    SUPPORTED_SOLANA_VENUE_PREFIXES.join(", ")
                ),
            )),
            None => errors.push(ValidationError::new(
                "venue.instrument",
                "Solana instrument must have `<VENUE>.<SYMBOL>` format",
            )),
        },
    }

    if !venue.dry_run {
        errors.push(ValidationError::new(
            "venue.dry_run",
            "must be true: Solana execution stops strictly at the unsigned/dry-run boundary (zero signing or mainnet broadcast)",
        ));
    }

    if let Some(env_name) = venue.rpc_url_env.as_deref()
        && !is_env_var_name(env_name)
    {
        errors.push(ValidationError::new(
            "venue.rpc_url_env",
            "must name an environment variable (never embed raw RPC URLs or API keys in config)",
        ));
    }

    validate_opt_positive(venue.tick_size, "venue.tick_size", errors);
    validate_opt_positive(venue.max_order_quantity, "venue.max_order_quantity", errors);
    validate_opt_positive(
        venue.max_order_quote_notional,
        "venue.max_order_quote_notional",
        errors,
    );

    if let Some(cu) = venue.compute_unit_limit
        && (cu == 0 || cu > 1_400_000)
    {
        errors.push(ValidationError::new(
            "venue.compute_unit_limit",
            "must be in 1..=1_400_000",
        ));
    }

    for (addr, path) in [
        (venue.fee_payer.as_deref(), "venue.fee_payer"),
        (venue.recent_blockhash.as_deref(), "venue.recent_blockhash"),
        (venue.kamino_program.as_deref(), "venue.kamino_program"),
    ] {
        if let Some(value) = addr
            && !is_base58_chars(value)
        {
            errors.push(ValidationError::new(
                path,
                "must be a valid 32-byte base58 public key/hash",
            ));
        }
    }

    if let Some(flash) = venue.marginfi_flash.as_ref() {
        if flash.borrow_amount == 0 {
            errors.push(ValidationError::new(
                "venue.marginfi_flash.borrow_amount",
                "must be positive",
            ));
        }
        for (addr, field) in [
            (flash.group.as_str(), "group"),
            (flash.marginfi_account.as_str(), "marginfi_account"),
            (flash.bank.as_str(), "bank"),
            (flash.liquidity_vault.as_str(), "liquidity_vault"),
            (
                flash.liquidity_vault_authority.as_str(),
                "liquidity_vault_authority",
            ),
            (flash.token_program.as_str(), "token_program"),
            (flash.user_token_account.as_str(), "user_token_account"),
        ] {
            if !is_base58_chars(addr) {
                errors.push(ValidationError::new(
                    format!("venue.marginfi_flash.{field}"),
                    "must be a valid 32-byte base58 address",
                ));
            }
        }
    }

    if venue.kamino_program.is_some() && venue.marginfi_flash.is_some() {
        errors.push(ValidationError::new(
            "venue.marginfi_flash",
            "configure at most one flash-loan wrapper (kamino_program or marginfi_flash)",
        ));
    }
}
