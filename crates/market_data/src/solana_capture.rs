//! Import and replay explicitly sparse, finalized on-chain AMM captures.
//! This does not prove contiguous coverage or provide a live RPC recorder.

use crate::{
    avro_files,
    replay::continuation::ReplayContinuation,
    replay::segments::Segments,
    rotating_writer::{RotatingAvroWriter, RotatingWriterSpec},
};
use anyhow::{Context, Result, bail, ensure};
use apache_avro::{Codec, Schema, types::Value};
use monte_core::{InstrumentId, Side, Timestamp};
use monte_engine::{
    MarketDataPacket, MarketDataUpdate, MarketDataUpdatePayload, MarketUpdateHeader,
    PublicTradeUpdate, SourceEventType, solana::SolanaSourceEventType,
};
use monte_feed::TradeUpdate;
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashMap},
    fs::{self, File},
    io::{BufRead, BufReader},
    path::Path,
    sync::OnceLock,
    time::Duration,
};

const ORCA: &str = "whirLbMiicVdio4qvUfM5KAg6Ct8VwpYzGff3uctyCc";
const RAYDIUM_CLMM: &str = "CAMMCzo5YL8w4VFF8KVHrK22GGUsp5VTaW7grrKgrWqK";
const RAYDIUM_AMM: &str = "675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8";
const METEORA: &str = "LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo";
const JUPITER: &str = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
const SEGMENT_SECONDS: u64 = 900;

#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct Event {
    timestamp_ns: Timestamp,
    block_time_sec: u64,
    received_timestamp_ns: Option<Timestamp>,
    slot: u64,
    parent_slot: Option<u64>,
    tx_index_in_slot: Option<u32>,
    signature: String,
    commitment: String,
    tx_status: String,
    instruction_index: u32,
    inner_instruction_index: Option<u32>,
    log_or_event_index: u32,
    event_discriminator_hex: Option<String>,
    instruction_discriminator_hex: String,
    dedup_key: String,
    venue: String,
    instrument_id: String,
    program_id: String,
    pool_address: String,
    pool_model: String,
    is_supported_venue: bool,
    is_jupiter_routed: bool,
    router_program_id: Option<String>,
    unsupported_reason: Option<String>,
    event_type: String,
    token_mint_a: Option<String>,
    token_mint_b: Option<String>,
    decimals_a: Option<u8>,
    decimals_b: Option<u8>,
    a_to_b: Option<bool>,
    amount_in_raw: Option<String>,
    amount_out_raw: Option<String>,
    delta_token_a_raw: Option<String>,
    delta_token_b_raw: Option<String>,
    execution_price_b_per_a: Option<String>,
}

fn base58(value: &str, min: usize, max: usize) -> bool {
    (min..=max).contains(&value.len())
        && value
            .bytes()
            .all(|b| b"123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz".contains(&b))
}

fn path_component(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

impl Event {
    fn order(&self) -> (u64, u32, &str, u32, Option<u32>, u32) {
        (
            self.slot,
            self.tx_index_in_slot.unwrap_or(u32::MAX),
            &self.signature,
            self.instruction_index,
            self.inner_instruction_index,
            self.log_or_event_index,
        )
    }

    fn validate(&self) -> Result<()> {
        ensure!(self.is_supported_venue, "unsupported Solana program");
        let prefix = match (self.venue.as_str(), self.program_id.as_str()) {
            ("ORCA_WHIRLPOOL", ORCA) => "ORCA",
            ("RAYDIUM_CLMM", RAYDIUM_CLMM) | ("RAYDIUM_AMM_V4", RAYDIUM_AMM) => "RAYDIUM",
            ("METEORA_DLMM", METEORA) => "METEORA",
            ("JUPITER_V6_ROUTED", ORCA | RAYDIUM_CLMM | RAYDIUM_AMM | METEORA)
                if self.is_jupiter_routed && self.router_program_id.as_deref() == Some(JUPITER) =>
            {
                "JUPITER"
            }
            _ => bail!("unsupported or contradictory Solana venue/program"),
        };
        ensure!(
            self.is_jupiter_routed == (prefix == "JUPITER"),
            "contradictory Jupiter routing label"
        );
        ensure!(
            self.instrument_id
                .split_once('.')
                .is_some_and(|(p, s)| p == prefix && path_component(s)),
            "Solana instrument does not match the venue"
        );
        ensure!(
            base58(&self.signature, 64, 90) && base58(&self.pool_address, 32, 44),
            "invalid Solana signature or pool identity"
        );
        ensure!(
            self.commitment == "finalized" && self.tx_status == "ok",
            "Solana event is not a successful finalized transaction"
        );
        ensure!(
            self.block_time_sec.checked_mul(1_000_000_000) == Some(self.timestamp_ns)
                && i64::try_from(self.timestamp_ns).is_ok(),
            "invalid Solana block timestamp"
        );
        ensure!(
            self.received_timestamp_ns.is_none(),
            "sparse historical captures must use block time"
        );
        let event_discriminator = self
            .event_discriminator_hex
            .as_ref()
            .unwrap_or(&self.instruction_discriminator_hex);
        ensure!(
            [event_discriminator, &self.instruction_discriminator_hex]
                .iter()
                .all(|disc| !disc.is_empty()
                    && disc.len() <= 64
                    && disc.len() % 2 == 0
                    && disc.bytes().all(|b| b.is_ascii_hexdigit())),
            "invalid event discriminator"
        );
        let discriminator = if self.program_id == RAYDIUM_AMM {
            format!(
                "{}:{event_discriminator}",
                self.instruction_discriminator_hex
            )
        } else {
            event_discriminator.clone()
        };
        let inner = self
            .inner_instruction_index
            .map_or_else(|| "outer".into(), |n| n.to_string());
        ensure!(
            self.dedup_key
                == format!(
                    "{}:{}:{}:{inner}:{}:{}:{discriminator}",
                    self.slot,
                    self.signature,
                    self.instruction_index,
                    self.log_or_event_index,
                    self.program_id
                ),
            "Solana event identity mismatch"
        );
        self.normalize().map(|_| ())
    }

    fn normalize(&self) -> Result<Option<MarketDataUpdate>> {
        match self.event_type.as_str() {
            "LiquidityAdd" | "LiquidityRemove" | "PoolStateSync" => return Ok(None),
            "Swap" => {}
            _ => bail!("unsupported Solana event type"),
        }
        let a_to_b = self.a_to_b.context("missing swap direction")?;
        let a_dec = self.decimals_a.context("missing base precision")?;
        let b_dec = self.decimals_b.context("missing quote precision")?;
        ensure!(a_dec <= 19 && b_dec <= 19, "invalid Solana swap precision");
        let parse_amount = |s: Option<&str>| -> Result<u64> {
            let s = s.context("missing raw swap amount")?;
            ensure!(
                !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()),
                "invalid raw swap amount"
            );
            let amount: u64 = s.parse().context("invalid raw swap amount")?;
            ensure!(amount > 0, "zero Solana swap amount");
            Ok(amount)
        };
        let input = parse_amount(self.amount_in_raw.as_deref())?;
        let output = parse_amount(self.amount_out_raw.as_deref())?;
        let (base, quote, side) = if a_to_b {
            (input, output, Side::Sell)
        } else {
            (output, input, Side::Buy)
        };
        let size = base as f64 / 10_f64.powi(a_dec.into());
        let price = (quote as f64 / 10_f64.powi(b_dec.into())) / size;
        let mut header = MarketUpdateHeader::new(
            self.timestamp_ns,
            self.instrument_id.as_str(),
            SourceEventType::Solana(SolanaSourceEventType::Swap),
        );
        header.source_sequence = Some(self.slot);
        header.source_message_id = Some(self.dedup_key.clone());
        Ok(Some(MarketDataUpdate::new(
            header,
            MarketDataUpdatePayload::PublicTrade(PublicTradeUpdate::TradeUpdate(TradeUpdate::new(
                self.timestamp_ns,
                side,
                price,
                size,
            ))),
        )))
    }
}

#[derive(Deserialize)]
struct Row {
    #[serde(rename = "eventJson")]
    event_json: String,
}

fn schema() -> &'static Schema {
    static SCHEMA: OnceLock<Schema> = OnceLock::new();
    SCHEMA.get_or_init(|| Schema::parse_str(r#"{"type":"record","name":"SolanaSparseEventV1","fields":[{"name":"timestampNs","type":"long"},{"name":"eventJson","type":"string"}]}"#).expect("static Solana archive schema"))
}

fn track_unique(seen: &mut HashMap<String, Event>, event: &Event) -> Result<bool> {
    if let Some(prior) = seen.get(&event.dedup_key) {
        ensure!(
            prior == event,
            "conflicting rows for one Solana event identity"
        );
        return Ok(false);
    }
    seen.insert(event.dedup_key.clone(), event.clone());
    Ok(true)
}

/// Import a sparse capture into a new offline-only archive. Explicitly marked
/// unsupported observations are counted, not admitted into a market partition.
pub fn import_sparse_capture(input: &Path, root: &Path) -> Result<(usize, usize)> {
    ensure!(
        avro_files::require_segment_spool()?.is_none(),
        "sparse Solana imports require MARKET_DATA_SEGMENT_SPOOL=none"
    );
    let file = File::open(input)?;
    let mut batches: BTreeMap<(String, String), Vec<Event>> = BTreeMap::new();
    let mut seen = HashMap::new();
    let mut unsupported = 0;
    for (i, row) in BufReader::new(file).lines().enumerate() {
        let event: Event = serde_json::from_str(&row?)
            .with_context(|| format!("invalid Solana capture row {}", i + 1))?;
        if !event.is_supported_venue
            && event.venue == "UNSUPPORTED"
            && event.event_type == "UnsupportedVenueEvent"
            && event
                .unsupported_reason
                .as_ref()
                .is_some_and(|s| !s.is_empty())
        {
            unsupported += 1;
            continue;
        }
        event
            .validate()
            .with_context(|| format!("invalid Solana capture row {}", i + 1))?;
        if track_unique(&mut seen, &event)? {
            batches
                .entry((event.instrument_id.clone(), event.pool_address.clone()))
                .or_default()
                .push(event);
        }
    }
    ensure!(
        !seen.is_empty(),
        "capture contains no admitted Solana events"
    );
    fs::create_dir(root)
        .context("output must be a new archive directory with an existing parent")?;
    for ((instrument, pool), mut rows) in batches {
        rows.sort_by(|a, b| (a.timestamp_ns, a.order()).cmp(&(b.timestamp_ns, b.order())));
        let first = &rows[0];
        let definition = serde_json::json!({"instrument_id": instrument, "venue": first.venue,
            "program_id": first.program_id, "pool_address": pool, "pool_model": first.pool_model,
            "token_mint_a": first.token_mint_a, "token_mint_b": first.token_mint_b,
            "decimals_a": first.decimals_a, "decimals_b": first.decimals_b, "sparse_capture": true});
        let mut writer = RotatingAvroWriter::new(RotatingWriterSpec {
            schema: schema(),
            codec: Codec::Null,
            dataset_dir: root.join("solana-sparse").join(&instrument),
            market_dir: pool,
            metadata: vec![("market_definition".into(), definition.to_string())],
            recording_start_ns: first.timestamp_ns as i64,
            segment_duration: Some(Duration::from_secs(SEGMENT_SECONDS)),
            label: "Solana sparse capture",
        });
        let stop = (rows.last().expect("non-empty batch").timestamp_ns as i64).saturating_add(1);
        for event in rows {
            writer.append(
                event.timestamp_ns as i64,
                Value::Record(vec![
                    ("timestampNs".into(), Value::Long(event.timestamp_ns as i64)),
                    (
                        "eventJson".into(),
                        Value::String(serde_json::to_string(&event)?),
                    ),
                ]),
            )?;
        }
        writer.close_at(stop)?;
    }
    Ok((seen.len(), unsupported))
}

pub(crate) fn load_packets(
    root: &Path,
    instrument: &InstrumentId,
    start: Timestamp,
    end: Timestamp,
    require_coverage: bool,
    continuation: Option<&mut ReplayContinuation>,
) -> Result<Vec<MarketDataPacket>> {
    ensure!(
        !require_coverage,
        "Solana sparse captures cannot prove continuous coverage"
    );
    let (venue, symbol) = instrument
        .as_str()
        .split_once('.')
        .context("expected Solana venue.symbol")?;
    ensure!(
        matches!(venue, "ORCA" | "RAYDIUM" | "METEORA" | "JUPITER") && path_component(symbol),
        "invalid Solana instrument"
    );
    let start_i = i64::try_from(start)?;
    let end_i = i64::try_from(end)?;
    let partition = root.join("solana-sparse").join(instrument.as_str());
    let mut paths = Vec::new();
    for dir in fs::read_dir(&partition)
        .with_context(|| format!("no Solana sparse archive for {instrument}"))?
    {
        let dir = dir?;
        if dir.file_type()?.is_dir() {
            paths.extend(avro_files::discover_avro_files(
                &dir.path(),
                start_i,
                end_i,
            )?);
        }
    }
    paths.sort_unstable();
    let mut standalone = Segments::transient();
    let segments = continuation.map_or(&mut standalone, ReplayContinuation::segments);
    segments.retain(&paths);
    let mut seen = HashMap::new();
    let mut ordered = Vec::new();
    for path in paths {
        for event in segments.rows_as(&path, |row: Row| {
            Ok(serde_json::from_str::<Event>(&row.event_json)?)
        })? {
            if !(start..end).contains(&event.timestamp_ns) {
                continue;
            }
            event.validate()?;
            ensure!(
                event.instrument_id == instrument.as_str(),
                "Solana archive instrument mismatch"
            );
            if track_unique(&mut seen, event)? {
                ordered.push(event.clone());
            }
        }
    }
    ordered.sort_by(|a, b| (a.timestamp_ns, a.order()).cmp(&(b.timestamp_ns, b.order())));
    let mut groups = BTreeMap::<_, Vec<_>>::new();
    for event in ordered {
        if let Some(update) = event.normalize()? {
            groups.entry(event.timestamp_ns).or_default().push(update);
        }
    }
    Ok(groups.into_values().map(MarketDataPacket::new).collect())
}
