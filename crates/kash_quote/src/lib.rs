//! Unsigned Kash monolith quotes and a bundle execution backend.
//!
//! The quote engine is the research adapter from
//! `kash-longtail-stack/research/arb-incentives/adapters`. It builds
//! instructions and does not sign or broadcast. [`venue::KashBundleVenue`]
//! implements [`monte_execution::ExecutionVenue`] so a strategy batch becomes
//! one unsigned monolith payload through `send_batch`.

#![deny(warnings)]
// The included quote engine keeps its original integer loops and ceiling
// divisions. Rewriting them to satisfy style lints would risk the bit-exact
// formulas the adapter tests lock.
#![allow(clippy::needless_range_loop, clippy::manual_div_ceil)]

use std::collections::HashMap;
use std::convert::{TryFrom, TryInto};
use std::fmt;

include!("quote_a.rs");
include!("quote_b.rs");
include!("quote_c.rs");
include!("quote_d.rs");
include!("quote_e.rs");

pub mod venue;

#[cfg(test)]
include!("adapter_tests.rs");
