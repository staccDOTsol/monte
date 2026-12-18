//! `WhirlpoolSqrt` signal.
//!
//! Parameters:
//! - `tick`: Orca Whirlpool tick, from `-443636` to `443636`.
//!
//! Behavior:
//! - Emits the Q64.64 square root of the price at `tick`, from
//!   [`monte_core::orca::tick_sqrt_q64`].
//! - Starts valid and remains valid.
//! - Has no dependencies or feed subscriptions. The tick is a parameter,
//!   not a book.

use monte_config::SignalConfig;
use monte_core::SignalId;
use monte_core::orca::{TickOutOfRange, tick_sqrt_q64};

use crate::{BuildError, Signal, SignalContext, SignalUpdate, SignalValue, required_id};

#[derive(Clone, Debug)]
struct WhirlpoolSqrtSignal {
    id: SignalId,
    sqrt_q64: i128,
}

impl Signal for WhirlpoolSqrtSignal {
    fn id(&self) -> &SignalId {
        &self.id
    }

    fn dependencies(&self) -> &[SignalId] {
        &[]
    }

    fn on_signal_update(&mut self, _ctx: &SignalContext) -> SignalUpdate {
        SignalUpdate::none()
    }

    fn value(&self) -> SignalValue {
        SignalValue::Integer(self.sqrt_q64)
    }

    fn is_valid(&self) -> bool {
        true
    }
}

pub(crate) fn build_whirlpool_sqrt_signal(
    config: &SignalConfig,
) -> Result<Box<dyn Signal>, BuildError> {
    let tick = required_tick(config)?;
    let sqrt_q64 =
        tick_sqrt_q64(tick).map_err(|TickOutOfRange(tick)| BuildError::InvalidField {
            signal: config.id.clone(),
            field: "tick".to_owned(),
            message: format!("tick {tick} is outside -443636..=443636"),
        })?;
    Ok(Box::new(WhirlpoolSqrtSignal {
        id: required_id(config)?,
        sqrt_q64: i128::try_from(sqrt_q64).expect("Q64 sqrt fits in i128"),
    }))
}

fn required_tick(config: &SignalConfig) -> Result<i32, BuildError> {
    let Some(value) = config.params.get("tick") else {
        return Err(BuildError::MissingField {
            signal: config.id.clone(),
            field: "tick".to_owned(),
        });
    };
    let Some(tick) = value.as_i64() else {
        return Err(BuildError::InvalidField {
            signal: config.id.clone(),
            field: "tick".to_owned(),
            message: "must be an integer".to_owned(),
        });
    };
    i32::try_from(tick).map_err(|_| BuildError::InvalidField {
        signal: config.id.clone(),
        field: "tick".to_owned(),
        message: "must fit in i32".to_owned(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::SignalRegistry;
    use crate::test_support::signal_config;
    use serde_json::json;

    #[test]
    fn the_registry_builds_the_zero_tick_sqrt() {
        let registry = SignalRegistry::with_builtins();
        let signal = registry
            .build(&signal_config(
                "WhirlpoolSqrt:test",
                "WhirlpoolSqrt",
                vec![("tick", json!(0))],
            ))
            .unwrap();
        assert!(signal.is_valid());
        assert_eq!(signal.value(), SignalValue::Integer(1i128 << 64));
        assert!(signal.dependencies().is_empty());
    }

    #[test]
    fn the_registry_builds_the_whirlpool_endpoints() {
        let registry = SignalRegistry::with_builtins();
        let cases = [
            (-443_636, 4_295_048_016i128),
            (-1, 18_445_821_805_675_392_311),
            (443_636, 79_226_673_515_401_279_992_447_579_055),
        ];
        for (tick, sqrt_q64) in cases {
            let signal = registry
                .build(&signal_config(
                    "WhirlpoolSqrt:test",
                    "WhirlpoolSqrt",
                    vec![("tick", json!(tick))],
                ))
                .unwrap();
            assert_eq!(
                signal.value(),
                SignalValue::Integer(sqrt_q64),
                "tick {tick}"
            );
        }
    }

    #[test]
    fn a_tick_past_the_limit_does_not_build() {
        let registry = SignalRegistry::with_builtins();
        assert!(
            registry
                .build(&signal_config(
                    "WhirlpoolSqrt:test",
                    "WhirlpoolSqrt",
                    vec![("tick", json!(443_637))],
                ))
                .is_err()
        );
    }
}
