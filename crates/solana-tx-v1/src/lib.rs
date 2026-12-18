//! Unsigned Solana Transaction v1 builder (SIMD-0385, version byte `0x81`).
//!
//! The wire layout follows the activated proposal
//! <https://github.com/solana-foundation/solana-improvement-documents/blob/main/proposals/0385-transaction-v1.md>:
//! version byte, legacy header, config mask, blockhash, addresses, config
//! values, instruction headers and payloads, then signatures. Priority fee
//! uses mask bits `[0, 1]` (`0x03`, one little-endian `u64`). Compute-unit
//! limit, loaded-accounts data size, and heap size are bits 2, 3, and 4.
//!
//! This is a port of Jarett Dunn's (`staccDOTsol`) unsigned serializer in
//! `sdk/src/tx/v1.ts` (and the sibling `agents/core/tx-v1.ts`) from
//! `~/.gemini/antigravity/scratch/kash-longtail-stack` on his MacBook Pro.
//! That tree was not a git repository. The builder never signs, never reads a
//! key, and never talks to an RPC. The original TypeScript checked address
//! and instruction counts against 255; the activated SIMD sanitizes at 64
//! addresses, 64 instructions, and 12 signatures, and this builder enforces
//! those limits so it does not emit a transaction the cluster rejects.
//!
//! v0 `VersionedTransaction` fallbacks from the TypeScript packer are not
//! ported: they need a Solana message encoder, and the v1 payload is the
//! format this crate exists to build.

use std::fmt;

/// Version byte `129`. Legacy and v0 transactions do not start with this byte.
pub const VERSION_PREFIX: u8 = 0x81;
/// Maximum serialized v1 transaction size, including signatures.
pub const MAX_TX_BYTES: usize = 4_096;
/// Legacy / v0 packet ceiling. Reported for size estimates; this crate does
/// not emit v0 transactions.
pub const MAX_LEGACY_TX_BYTES: usize = 1_232;
pub const MAX_ADDRESSES: usize = 64;
pub const MAX_INSTRUCTIONS: usize = 64;
pub const MAX_SIGNATURES: usize = 12;

/// Mask bits `[0, 1]`: total priority fee in lamports, one `u64`.
pub const CFG_PRIORITY_FEE: u32 = 0x03;
/// Mask bit `[2]`: compute-unit limit, `u32`.
pub const CFG_CU_LIMIT: u32 = 0x04;
/// Mask bit `[3]`: loaded accounts data size limit, `u32`.
pub const CFG_LOADED_ACCOUNTS_DATA_SIZE: u32 = 0x08;
/// Mask bit `[4]`: heap frame size, `u32`.
pub const CFG_HEAP_SIZE: u32 = 0x10;

/// Value the original serializer writes when the caller does not set bit 3.
/// The SIMD treats an *unset* bit 3 as a zero request (cost-modelled as one
/// 32 KiB page). This builder sets the bit, matching `sdk/src/tx/v1.ts`.
pub const DEFAULT_LOADED_ACCOUNTS_DATA_SIZE_LIMIT: u32 = 67_108_864;

/// `ComputeBudget111111111111111111111111111111`.
pub const COMPUTE_BUDGET_PROGRAM_ID: [u8; 32] = [
    3, 6, 70, 111, 229, 33, 23, 50, 255, 236, 173, 186, 114, 195, 155, 231, 188, 140, 229, 187,
    197, 247, 18, 107, 44, 67, 155, 58, 64, 0, 0, 0,
];

const BASE58_ALPHABET: &[u8; 58] = b"123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/// A 32-byte account address.
pub type Address = [u8; 32];

/// One account reference on an instruction.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AccountMeta {
    pub pubkey: Address,
    pub is_signer: bool,
    pub is_writable: bool,
}

/// An instruction before it is compiled into the v1 message.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Instruction {
    pub program_id: Address,
    pub accounts: Vec<AccountMeta>,
    pub data: Vec<u8>,
}

/// Compute-budget fields stored in the v1 header instead of
/// `ComputeBudget` instructions.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct TransactionConfig {
    /// Total priority fee in lamports (mask `0x03`).
    pub priority_fee_lamports: Option<u64>,
    /// Compute-unit limit (mask `0x04`).
    pub compute_unit_limit: Option<u32>,
    /// Loaded accounts data size in bytes (mask `0x08`).
    /// `None` becomes [`DEFAULT_LOADED_ACCOUNTS_DATA_SIZE_LIMIT`] while folding.
    pub loaded_accounts_data_size_limit: Option<u32>,
    /// Heap frame in bytes (mask `0x10`). When set, the SIMD requires a
    /// multiple of 1 KiB in `32 KiB ..= 256 KiB`.
    pub heap_size: Option<u32>,
}

/// Inputs to the unsigned encoder.
#[derive(Clone, Debug)]
pub struct EncodeParams<'a> {
    pub fee_payer: Address,
    pub recent_blockhash: Address,
    pub instructions: &'a [Instruction],
    pub config: TransactionConfig,
    /// Fold `ComputeBudget` instructions into the header. Default in the
    /// TypeScript serializer is `true`.
    pub absorb_compute_budget: bool,
    /// Reject a payload larger than [`MAX_TX_BYTES`].
    pub enforce_limit: bool,
}

impl<'a> EncodeParams<'a> {
    pub fn new(fee_payer: Address, instructions: &'a [Instruction]) -> Self {
        Self {
            fee_payer,
            recent_blockhash: [0u8; 32],
            instructions,
            config: TransactionConfig::default(),
            absorb_compute_budget: true,
            enforce_limit: true,
        }
    }
}

/// A compiled unsigned v1 transaction.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UnsignedTransactionV1 {
    pub message: Vec<u8>,
    /// Message followed by `num_signers * 64` zero signature bytes.
    pub unsigned_tx: Vec<u8>,
    pub num_signers: u8,
    pub num_readonly_signers: u8,
    pub num_readonly_unsigned: u8,
    pub num_addresses: u8,
    pub num_instructions: u8,
    pub config_mask: u32,
    pub ordered_addresses: Vec<Address>,
    pub folded_compute_budget_count: usize,
    pub fits_v1_limit: bool,
    pub fits_legacy_limit: bool,
}

/// Byte breakdown of one unsigned transaction, including when it does not fit.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SizeEstimate {
    pub message_bytes: usize,
    pub signature_bytes: usize,
    pub total_bytes: usize,
    pub num_signers: u8,
    pub num_addresses: u8,
    pub num_instructions: u8,
    pub config_mask: u32,
    pub fits_v1_limit: bool,
    pub fits_legacy_limit: bool,
    pub folded_compute_budget_count: usize,
}

/// Several unsigned transactions produced by greedy packing.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PackedTransactions {
    pub transactions: Vec<UnsignedTransactionV1>,
    pub total_instructions: usize,
    pub total_wire_bytes: usize,
}

/// Shallow read of a v1 payload. `ok` requires the version byte, the size
/// ceiling, at least one signer, and at least one address.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct WireInspection {
    pub ok: bool,
    pub version_byte: u8,
    pub is_v1: bool,
    pub total_bytes: usize,
    pub fits_v1_limit: bool,
    pub num_signers: u8,
    pub num_readonly_signers: u8,
    pub num_readonly_unsigned: u8,
    pub num_instructions: u8,
    pub num_addresses: u8,
    pub config_mask: u32,
    pub fee_payer: Option<Address>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TxV1Error {
    pub message: &'static str,
}

impl fmt::Display for TxV1Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.message)
    }
}

impl std::error::Error for TxV1Error {}

fn err(message: &'static str) -> TxV1Error {
    TxV1Error { message }
}

struct Meta {
    pubkey: Address,
    is_signer: bool,
    is_writable: bool,
}

struct OrderedAccounts {
    ordered_addresses: Vec<Address>,
    index_of: Vec<(Address, u8)>,
    num_signers: u8,
    num_readonly_signers: u8,
    num_readonly_unsigned: u8,
    num_addresses: u8,
}

fn find_meta<'a>(metas: &'a mut [Meta], pubkey: &Address) -> Option<&'a mut Meta> {
    metas.iter_mut().find(|meta| &meta.pubkey == pubkey)
}

fn upsert(metas: &mut Vec<Meta>, pubkey: Address, is_signer: bool, is_writable: bool) {
    if let Some(existing) = find_meta(metas, &pubkey) {
        existing.is_signer |= is_signer;
        existing.is_writable |= is_writable;
    } else {
        metas.push(Meta {
            pubkey,
            is_signer,
            is_writable,
        });
    }
}

fn order_accounts(
    fee_payer: Address,
    instructions: &[Instruction],
) -> Result<OrderedAccounts, TxV1Error> {
    let mut metas = vec![Meta {
        pubkey: fee_payer,
        is_signer: true,
        is_writable: true,
    }];
    for ix in instructions {
        for key in &ix.accounts {
            upsert(&mut metas, key.pubkey, key.is_signer, key.is_writable);
        }
        if find_meta(&mut metas, &ix.program_id).is_none() {
            metas.push(Meta {
                pubkey: ix.program_id,
                is_signer: false,
                is_writable: false,
            });
        }
    }

    let mut writable_signers = Vec::new();
    let mut readonly_signers = Vec::new();
    let mut writable_non_signers = Vec::new();
    let mut readonly_non_signers = Vec::new();
    for meta in metas.into_iter().skip(1) {
        match (meta.is_signer, meta.is_writable) {
            (true, true) => writable_signers.push(meta.pubkey),
            (true, false) => readonly_signers.push(meta.pubkey),
            (false, true) => writable_non_signers.push(meta.pubkey),
            (false, false) => readonly_non_signers.push(meta.pubkey),
        }
    }

    let mut ordered_signers =
        Vec::with_capacity(1 + writable_signers.len() + readonly_signers.len());
    ordered_signers.push(fee_payer);
    ordered_signers.extend(writable_signers);
    let num_readonly_signers =
        u8::try_from(readonly_signers.len()).map_err(|_| err("too many signers"))?;
    ordered_signers.extend(readonly_signers);
    let num_signers = u8::try_from(ordered_signers.len()).map_err(|_| err("too many signers"))?;
    if num_signers as usize > MAX_SIGNATURES {
        return Err(err("TransactionV1 signature count exceeds 12"));
    }
    if num_readonly_signers >= num_signers {
        return Err(err("fee payer would be read-only"));
    }

    let mut ordered_addresses = ordered_signers;
    ordered_addresses.extend(writable_non_signers);
    let num_readonly_unsigned =
        u8::try_from(readonly_non_signers.len()).map_err(|_| err("too many addresses"))?;
    ordered_addresses.extend(readonly_non_signers);
    if ordered_addresses.len() > MAX_ADDRESSES {
        return Err(err("TransactionV1 address count exceeds 64"));
    }
    let num_addresses =
        u8::try_from(ordered_addresses.len()).map_err(|_| err("too many addresses"))?;
    let index_of = ordered_addresses
        .iter()
        .enumerate()
        .map(|(index, address)| (*address, index as u8))
        .collect();
    Ok(OrderedAccounts {
        ordered_addresses,
        index_of,
        num_signers,
        num_readonly_signers,
        num_readonly_unsigned,
        num_addresses,
    })
}

fn index_of(accounts: &OrderedAccounts, address: &Address) -> Result<u8, TxV1Error> {
    accounts
        .index_of
        .iter()
        .find(|(key, _)| key == address)
        .map(|(_, index)| *index)
        .ok_or(err("account missing from v1 address list"))
}

fn read_u32_le(data: &[u8], offset: usize) -> u32 {
    u32::from_le_bytes(data[offset..offset + 4].try_into().expect("u32"))
}

fn read_u64_le(data: &[u8], offset: usize) -> u64 {
    u64::from_le_bytes(data[offset..offset + 8].try_into().expect("u64"))
}

fn push_u16(out: &mut Vec<u8>, value: u16) {
    out.extend_from_slice(&value.to_le_bytes());
}

fn push_u32(out: &mut Vec<u8>, value: u32) {
    out.extend_from_slice(&value.to_le_bytes());
}

fn push_u64(out: &mut Vec<u8>, value: u64) {
    out.extend_from_slice(&value.to_le_bytes());
}

/// Move `ComputeBudget` instructions into header fields.
///
/// A compute-unit price (micro-lamports per CU) becomes a total lamport fee
/// with the same ceiling division the TypeScript serializer uses:
/// `(price * cu + 999_999) / 1_000_000`, and `cu` defaults to
/// `min(1_400_000, max(200_000, instruction_count * 200_000))` when the
/// limit was not set.
pub fn absorb_compute_budget(
    instructions: &[Instruction],
    base: &TransactionConfig,
) -> (Vec<Instruction>, TransactionConfig, usize) {
    let mut compute_unit_limit = base.compute_unit_limit;
    let mut heap_size = base.heap_size;
    let mut loaded = base
        .loaded_accounts_data_size_limit
        .unwrap_or(DEFAULT_LOADED_ACCOUNTS_DATA_SIZE_LIMIT);
    let mut priority_fee = base.priority_fee_lamports;
    let mut micro_lamports_per_cu: Option<u64> = None;
    let mut remaining = Vec::new();
    let mut folded = 0usize;

    for ix in instructions {
        if ix.program_id != COMPUTE_BUDGET_PROGRAM_ID {
            remaining.push(ix.clone());
            continue;
        }
        let data = &ix.data;
        if data.len() == 5 && data[0] == 1 {
            heap_size = Some(read_u32_le(data, 1));
            folded += 1;
        } else if data.len() == 5 && data[0] == 2 {
            compute_unit_limit = Some(read_u32_le(data, 1));
            folded += 1;
        } else if data.len() == 9 && data[0] == 3 {
            micro_lamports_per_cu = Some(read_u64_le(data, 1));
            folded += 1;
        } else if data.len() == 5 && data[0] == 4 {
            loaded = read_u32_le(data, 1);
            folded += 1;
        } else {
            remaining.push(ix.clone());
        }
    }

    if priority_fee.is_none()
        && let Some(price) = micro_lamports_per_cu
    {
        let cu = u64::from(compute_unit_limit.unwrap_or_else(|| {
            let guess = remaining
                .len()
                .saturating_mul(200_000)
                .clamp(200_000, 1_400_000);
            u32::try_from(guess).unwrap_or(1_400_000)
        }));
        priority_fee = Some(price.saturating_mul(cu).saturating_add(999_999) / 1_000_000);
    }

    let config = TransactionConfig {
        priority_fee_lamports: priority_fee,
        compute_unit_limit,
        loaded_accounts_data_size_limit: Some(loaded),
        heap_size,
    };
    (remaining, config, folded)
}

fn encode_config(config: &TransactionConfig) -> Result<(u32, Vec<u8>), TxV1Error> {
    if let Some(heap) = config.heap_size
        && (!(32 * 1024..=256 * 1024).contains(&heap) || heap % 1024 != 0)
    {
        return Err(err(
            "heap size must be a multiple of 1 KiB between 32 KiB and 256 KiB",
        ));
    }
    let mut mask = 0u32;
    let mut bytes = Vec::new();
    if let Some(fee) = config.priority_fee_lamports {
        mask |= CFG_PRIORITY_FEE;
        push_u64(&mut bytes, fee);
    }
    if let Some(limit) = config.compute_unit_limit {
        mask |= CFG_CU_LIMIT;
        push_u32(&mut bytes, limit);
    }
    if let Some(loaded) = config.loaded_accounts_data_size_limit {
        mask |= CFG_LOADED_ACCOUNTS_DATA_SIZE;
        push_u32(&mut bytes, loaded);
    }
    if let Some(heap) = config.heap_size {
        mask |= CFG_HEAP_SIZE;
        push_u32(&mut bytes, heap);
    }
    Ok((mask, bytes))
}

fn compile(
    fee_payer: Address,
    recent_blockhash: Address,
    instructions: &[Instruction],
    config: &TransactionConfig,
    folded: usize,
    enforce_limit: bool,
) -> Result<UnsignedTransactionV1, TxV1Error> {
    if instructions.len() > MAX_INSTRUCTIONS {
        return Err(err("TransactionV1 instruction count exceeds 64"));
    }
    let accounts = order_accounts(fee_payer, instructions)?;
    let (config_mask, config_bytes) = encode_config(config)?;

    let mut message = vec![
        VERSION_PREFIX,
        accounts.num_signers,
        accounts.num_readonly_signers,
        accounts.num_readonly_unsigned,
    ];
    push_u32(&mut message, config_mask);
    message.extend_from_slice(&recent_blockhash);
    message.push(instructions.len() as u8);
    message.push(accounts.num_addresses);
    for address in &accounts.ordered_addresses {
        message.extend_from_slice(address);
    }
    message.extend_from_slice(&config_bytes);

    for ix in instructions {
        if ix.accounts.len() > 255 {
            return Err(err("instruction account count exceeds 255"));
        }
        if ix.data.len() > u16::MAX as usize {
            return Err(err("instruction data exceeds 65535 bytes"));
        }
        message.push(index_of(&accounts, &ix.program_id)?);
        message.push(ix.accounts.len() as u8);
        push_u16(&mut message, ix.data.len() as u16);
    }
    for ix in instructions {
        for key in &ix.accounts {
            message.push(index_of(&accounts, &key.pubkey)?);
        }
        message.extend_from_slice(&ix.data);
    }

    let signature_bytes = accounts.num_signers as usize * 64;
    let total = message.len() + signature_bytes;
    if enforce_limit && total > MAX_TX_BYTES {
        return Err(err("TransactionV1 wire size exceeds 4096 bytes"));
    }
    let mut unsigned_tx = message.clone();
    unsigned_tx.resize(total, 0);
    Ok(UnsignedTransactionV1 {
        message,
        unsigned_tx,
        num_signers: accounts.num_signers,
        num_readonly_signers: accounts.num_readonly_signers,
        num_readonly_unsigned: accounts.num_readonly_unsigned,
        num_addresses: accounts.num_addresses,
        num_instructions: instructions.len() as u8,
        config_mask,
        ordered_addresses: accounts.ordered_addresses,
        folded_compute_budget_count: folded,
        fits_v1_limit: total <= MAX_TX_BYTES,
        fits_legacy_limit: total <= MAX_LEGACY_TX_BYTES,
    })
}

/// Encode one unsigned v1 transaction.
pub fn build_unsigned_transaction_v1(
    params: EncodeParams<'_>,
) -> Result<UnsignedTransactionV1, TxV1Error> {
    let (instructions, config, folded) = if params.absorb_compute_budget {
        absorb_compute_budget(params.instructions, &params.config)
    } else {
        let mut config = params.config.clone();
        if config.loaded_accounts_data_size_limit.is_none() {
            config.loaded_accounts_data_size_limit = Some(DEFAULT_LOADED_ACCOUNTS_DATA_SIZE_LIMIT);
        }
        (params.instructions.to_vec(), config, 0)
    };
    compile(
        params.fee_payer,
        params.recent_blockhash,
        &instructions,
        &config,
        folded,
        params.enforce_limit,
    )
}

/// Size of the unsigned transaction `params` would build.
pub fn estimate_transaction_v1_size(params: EncodeParams<'_>) -> Result<SizeEstimate, TxV1Error> {
    let mut params = params;
    params.enforce_limit = false;
    let built = build_unsigned_transaction_v1(params)?;
    Ok(SizeEstimate {
        message_bytes: built.message.len(),
        signature_bytes: built.num_signers as usize * 64,
        total_bytes: built.unsigned_tx.len(),
        num_signers: built.num_signers,
        num_addresses: built.num_addresses,
        num_instructions: built.num_instructions,
        config_mask: built.config_mask,
        fits_v1_limit: built.fits_v1_limit,
        fits_legacy_limit: built.fits_legacy_limit,
        folded_compute_budget_count: built.folded_compute_budget_count,
    })
}

/// Greedily pack `instructions` into the fewest unsigned v1 transactions that
/// each fit in `max_bytes` (capped at [`MAX_TX_BYTES`]).
pub fn pack_instructions_v1(
    fee_payer: Address,
    recent_blockhash: Address,
    instructions: &[Instruction],
    config: &TransactionConfig,
    max_bytes: usize,
) -> Result<PackedTransactions, TxV1Error> {
    let ceiling = max_bytes.min(MAX_TX_BYTES);
    let (folded_ixs, folded_config, _) = absorb_compute_budget(instructions, config);
    let mut transactions = Vec::new();
    if folded_ixs.is_empty() {
        transactions.push(build_unsigned_transaction_v1(EncodeParams {
            fee_payer,
            recent_blockhash,
            instructions: &[],
            config: folded_config,
            absorb_compute_budget: false,
            enforce_limit: true,
        })?);
    } else {
        let mut cursor = 0usize;
        while cursor < folded_ixs.len() {
            let mut batch: Vec<Instruction> = Vec::new();
            while cursor < folded_ixs.len() && batch.len() < MAX_INSTRUCTIONS {
                let mut candidate = batch.clone();
                candidate.push(folded_ixs[cursor].clone());
                let estimate = estimate_transaction_v1_size(EncodeParams {
                    fee_payer,
                    recent_blockhash,
                    instructions: &candidate,
                    config: folded_config.clone(),
                    absorb_compute_budget: false,
                    enforce_limit: false,
                })?;
                if estimate.total_bytes <= ceiling
                    && estimate.num_addresses as usize <= MAX_ADDRESSES
                {
                    batch.push(folded_ixs[cursor].clone());
                    cursor += 1;
                } else if batch.is_empty() {
                    return Err(err(
                        "single instruction exceeds the transaction byte ceiling",
                    ));
                } else {
                    break;
                }
            }
            transactions.push(build_unsigned_transaction_v1(EncodeParams {
                fee_payer,
                recent_blockhash,
                instructions: &batch,
                config: folded_config.clone(),
                absorb_compute_budget: false,
                enforce_limit: true,
            })?);
        }
    }
    let total_wire_bytes = transactions.iter().map(|tx| tx.unsigned_tx.len()).sum();
    let total_instructions = transactions
        .iter()
        .map(|tx| tx.num_instructions as usize)
        .sum();
    Ok(PackedTransactions {
        transactions,
        total_instructions,
        total_wire_bytes,
    })
}

/// Read the fixed header fields of a serialized v1 transaction.
pub fn inspect_transaction_v1_wire(raw: &[u8]) -> WireInspection {
    let too_short = raw.len() < 42 + 32 + 64;
    let version_byte = raw.first().copied().unwrap_or(0);
    if too_short {
        return WireInspection {
            ok: false,
            version_byte,
            is_v1: version_byte == VERSION_PREFIX,
            total_bytes: raw.len(),
            fits_v1_limit: false,
            num_signers: 0,
            num_readonly_signers: 0,
            num_readonly_unsigned: 0,
            num_instructions: 0,
            num_addresses: 0,
            config_mask: 0,
            fee_payer: None,
        };
    }
    let num_signers = raw[1];
    let num_readonly_signers = raw[2];
    let num_readonly_unsigned = raw[3];
    let config_mask = read_u32_le(raw, 4);
    let num_instructions = raw[40];
    let num_addresses = raw[41];
    let fee_payer = (num_addresses >= 1 && raw.len() >= 74).then(|| {
        let mut address = [0u8; 32];
        address.copy_from_slice(&raw[42..74]);
        address
    });
    let is_v1 = version_byte == VERSION_PREFIX;
    let fits_v1_limit = raw.len() <= MAX_TX_BYTES;
    WireInspection {
        ok: is_v1 && fits_v1_limit && num_signers >= 1 && num_addresses >= 1,
        version_byte,
        is_v1,
        total_bytes: raw.len(),
        fits_v1_limit,
        num_signers,
        num_readonly_signers,
        num_readonly_unsigned,
        num_instructions,
        num_addresses,
        config_mask,
        fee_payer,
    }
}

/// Encode `bytes` as base58 (Bitcoin alphabet), used for signature display
/// and tests. Empty input encodes as an empty string; a run of zero bytes
/// encodes as the same number of `'1'` characters.
pub fn encode_base58(bytes: &[u8]) -> String {
    let mut zeros = 0usize;
    while zeros < bytes.len() && bytes[zeros] == 0 {
        zeros += 1;
    }
    let mut value = num_from_be(&bytes[zeros..]);
    let mut chars = Vec::new();
    if !value.is_empty() {
        while !value.iter().all(|limb| *limb == 0) {
            let mut rem = 0u32;
            for limb in value.iter_mut().rev() {
                let acc = (rem as u64) << 32 | u64::from(*limb);
                *limb = (acc / 58) as u32;
                rem = (acc % 58) as u32;
            }
            chars.push(BASE58_ALPHABET[rem as usize] as char);
            while value.last() == Some(&0) {
                value.pop();
            }
        }
    }
    chars.extend(std::iter::repeat_n('1', zeros));
    chars.iter().rev().collect()
}

fn num_from_be(bytes: &[u8]) -> Vec<u32> {
    if bytes.is_empty() {
        return Vec::new();
    }
    let mut limbs = Vec::new();
    for byte in bytes {
        let mut carry = u32::from(*byte);
        for limb in &mut limbs {
            let acc = (u64::from(*limb) << 8) | u64::from(carry);
            *limb = acc as u32;
            carry = (acc >> 32) as u32;
        }
        if carry != 0 {
            limbs.push(carry);
        }
    }
    limbs
}

/// Decode a base58 address into 32 bytes.
pub fn address_from_base58(text: &str) -> Result<Address, TxV1Error> {
    let decoded = decode_base58(text)?;
    let mut address = [0u8; 32];
    if decoded.len() > 32 {
        return Err(err("base58 address is longer than 32 bytes"));
    }
    address[32 - decoded.len()..].copy_from_slice(&decoded);
    Ok(address)
}

fn decode_base58(text: &str) -> Result<Vec<u8>, TxV1Error> {
    let mut zeros = 0usize;
    let bytes = text.as_bytes();
    while zeros < bytes.len() && bytes[zeros] == b'1' {
        zeros += 1;
    }
    let mut limbs: Vec<u32> = Vec::new();
    for byte in &bytes[zeros..] {
        let digit = BASE58_ALPHABET
            .iter()
            .position(|candidate| candidate == byte)
            .ok_or(err("invalid base58 character"))? as u32;
        let mut carry = digit;
        for limb in &mut limbs {
            let acc = u64::from(*limb) * 58 + u64::from(carry);
            *limb = acc as u32;
            carry = (acc >> 32) as u32;
        }
        if carry != 0 {
            limbs.push(carry);
        }
    }
    let mut out = Vec::new();
    for limb in limbs.iter().rev() {
        out.extend_from_slice(&limb.to_be_bytes());
    }
    while out.first() == Some(&0) {
        out.remove(0);
    }
    out.splice(0..0, std::iter::repeat_n(0, zeros));
    Ok(out)
}
