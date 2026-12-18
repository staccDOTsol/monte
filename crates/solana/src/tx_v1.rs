//! SIMD-0385 transaction v1 encoder and decoder.
//!
//! Wire order, from the activated proposal: version byte 129, legacy header,
//! config mask, lifetime, instruction count, address count, addresses, config
//! values, instruction headers, payloads, then exactly `num_required_signatures`
//! 64-byte signatures and nothing after them. Version 1 has no address lookup
//! tables. Signature bytes are caller-supplied; this crate does not generate keys.

pub const VERSION_BYTE: u8 = 129;
pub const MAX_WIRE_BYTES: usize = 4096;
pub const MAX_SIGNATURES: usize = 12;
pub const MAX_ACCOUNTS: usize = 64;
pub const MAX_INSTRUCTIONS: usize = 64;
pub const MIN_HEAP_BYTES: u32 = 32 * 1024;
pub const MAX_HEAP_BYTES: u32 = 256 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TxError {
    TooManySignatures,
    TooManyAccounts,
    TooManyInstructions,
    AccountIndex,
    DuplicateAccount,
    ReadonlyFeePayer,
    TooFewAccounts,
    InstructionAccounts,
    InstructionData,
    WireTooLarge,
    Truncated,
    TrailingBytes,
    BadVersion,
    SplitPriorityFee,
    UnknownConfigBit,
    HeapSize,
    SignatureCount,
    EmptySignerSet,
}

#[derive(Clone, Debug, PartialEq, Eq, Default)]
pub struct V1Config {
    pub priority_fee_lamports: Option<u64>,
    pub compute_unit_limit: Option<u32>,
    pub loaded_accounts_data_size_limit: Option<u32>,
    pub heap_size: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct V1Instruction {
    pub program_index: u8,
    pub accounts: Vec<u8>,
    pub data: Vec<u8>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct V1Message {
    pub num_required_signatures: u8,
    pub num_readonly_signed: u8,
    pub num_readonly_unsigned: u8,
    pub config: V1Config,
    pub lifetime: [u8; 32],
    pub addresses: Vec<[u8; 32]>,
    pub instructions: Vec<V1Instruction>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct V1Transaction {
    pub message: V1Message,
    pub signatures: Vec<[u8; 64]>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SolAccount {
    pub address: [u8; 32],
    pub signer: bool,
    pub writable: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SolInstruction {
    pub program: [u8; 32],
    pub accounts: Vec<SolAccount>,
    pub data: Vec<u8>,
}

impl V1Config {
    fn encode(&self) -> Result<(u32, Vec<u8>), TxError> {
        let mut mask = 0u32;
        let mut values = Vec::new();
        if let Some(fee) = self.priority_fee_lamports {
            mask |= 0b11;
            values.extend_from_slice(&fee.to_le_bytes());
        }
        if let Some(limit) = self.compute_unit_limit {
            mask |= 1 << 2;
            values.extend_from_slice(&limit.to_le_bytes());
        }
        if let Some(limit) = self.loaded_accounts_data_size_limit {
            mask |= 1 << 3;
            values.extend_from_slice(&limit.to_le_bytes());
        }
        if let Some(heap) = self.heap_size {
            validate_heap(heap)?;
            mask |= 1 << 4;
            values.extend_from_slice(&heap.to_le_bytes());
        }
        Ok((mask, values))
    }
}

fn validate_heap(heap: u32) -> Result<(), TxError> {
    if (MIN_HEAP_BYTES..=MAX_HEAP_BYTES).contains(&heap) && heap.is_multiple_of(1024) {
        Ok(())
    } else {
        Err(TxError::HeapSize)
    }
}

impl V1Message {
    pub fn sanitize(&self) -> Result<(), TxError> {
        let required = self.num_required_signatures as usize;
        let readonly_signed = self.num_readonly_signed as usize;
        let readonly_unsigned = self.num_readonly_unsigned as usize;
        if required == 0 || required > MAX_SIGNATURES {
            return Err(if required == 0 {
                TxError::EmptySignerSet
            } else {
                TxError::TooManySignatures
            });
        }
        if readonly_signed >= required {
            return Err(TxError::ReadonlyFeePayer);
        }
        if self.addresses.len() > MAX_ACCOUNTS {
            return Err(TxError::TooManyAccounts);
        }
        if self.addresses.len() < required + readonly_unsigned {
            return Err(TxError::TooFewAccounts);
        }
        if self.instructions.len() > MAX_INSTRUCTIONS {
            return Err(TxError::TooManyInstructions);
        }
        for i in 0..self.addresses.len() {
            for j in (i + 1)..self.addresses.len() {
                if self.addresses[i] == self.addresses[j] {
                    return Err(TxError::DuplicateAccount);
                }
            }
        }
        let n = self.addresses.len();
        for ix in &self.instructions {
            if ix.program_index as usize >= n || ix.accounts.iter().any(|a| *a as usize >= n) {
                return Err(TxError::AccountIndex);
            }
            if ix.accounts.len() > 255 {
                return Err(TxError::InstructionAccounts);
            }
            if ix.data.len() > u16::MAX as usize {
                return Err(TxError::InstructionData);
            }
        }
        if let Some(heap) = self.config.heap_size {
            validate_heap(heap)?;
        }
        Ok(())
    }

    pub fn encode_message(&self) -> Result<Vec<u8>, TxError> {
        self.sanitize()?;
        let (mask, values) = self.config.encode()?;
        let mut out = vec![
            VERSION_BYTE,
            self.num_required_signatures,
            self.num_readonly_signed,
            self.num_readonly_unsigned,
        ];
        out.extend_from_slice(&mask.to_le_bytes());
        out.extend_from_slice(&self.lifetime);
        out.push(u8::try_from(self.instructions.len()).map_err(|_| TxError::TooManyInstructions)?);
        out.push(u8::try_from(self.addresses.len()).map_err(|_| TxError::TooManyAccounts)?);
        for address in &self.addresses {
            out.extend_from_slice(address);
        }
        out.extend_from_slice(&values);
        for ix in &self.instructions {
            out.push(ix.program_index);
            out.push(u8::try_from(ix.accounts.len()).map_err(|_| TxError::InstructionAccounts)?);
            let data_len = u16::try_from(ix.data.len()).map_err(|_| TxError::InstructionData)?;
            out.extend_from_slice(&data_len.to_le_bytes());
        }
        for ix in &self.instructions {
            out.extend_from_slice(&ix.accounts);
            out.extend_from_slice(&ix.data);
        }
        Ok(out)
    }

    /// Bytes covered by each signature: everything before the signature tail.
    pub fn message_to_sign(&self) -> Result<Vec<u8>, TxError> {
        self.encode_message()
    }

    pub fn compile(self, signatures: &[[u8; 64]]) -> Result<Vec<u8>, TxError> {
        if signatures.len() != self.num_required_signatures as usize {
            return Err(TxError::SignatureCount);
        }
        let mut out = self.encode_message()?;
        for signature in signatures {
            out.extend_from_slice(signature);
        }
        if out.len() > MAX_WIRE_BYTES {
            return Err(TxError::WireTooLarge);
        }
        Ok(out)
    }

    pub fn from_instructions(
        fee_payer: [u8; 32],
        instructions: &[SolInstruction],
        lifetime: [u8; 32],
        config: V1Config,
    ) -> Result<Self, TxError> {
        let mut order = Vec::<[u8; 32]>::new();
        let mut flags = Vec::<(bool, bool)>::new();
        let mut touch = |address: [u8; 32], signer: bool, writable: bool| {
            if let Some(index) = order.iter().position(|item| *item == address) {
                flags[index].0 |= signer;
                flags[index].1 |= writable;
            } else {
                order.push(address);
                flags.push((signer, writable));
            }
        };
        touch(fee_payer, true, true);
        for ix in instructions {
            touch(ix.program, false, false);
            for account in &ix.accounts {
                touch(account.address, account.signer, account.writable);
            }
        }
        let mut writable_signers = Vec::new();
        let mut readonly_signers = Vec::new();
        let mut writable = Vec::new();
        let mut readonly = Vec::new();
        for (address, (signer, is_writable)) in order.into_iter().zip(flags) {
            match (signer, is_writable) {
                (true, true) => writable_signers.push(address),
                (true, false) => readonly_signers.push(address),
                (false, true) => writable.push(address),
                (false, false) => readonly.push(address),
            }
        }
        let mut addresses = writable_signers;
        let num_readonly_signed =
            u8::try_from(readonly_signers.len()).map_err(|_| TxError::TooManySignatures)?;
        addresses.extend(readonly_signers);
        let num_required_signatures =
            u8::try_from(addresses.len()).map_err(|_| TxError::TooManySignatures)?;
        addresses.extend(writable);
        let unsigned_start = addresses.len();
        addresses.extend(readonly);
        let num_readonly_unsigned =
            u8::try_from(addresses.len() - unsigned_start).map_err(|_| TxError::TooManyAccounts)?;
        let index_of = |address: &[u8; 32]| -> Result<u8, TxError> {
            addresses
                .iter()
                .position(|item| item == address)
                .and_then(|index| u8::try_from(index).ok())
                .ok_or(TxError::AccountIndex)
        };
        let mut compiled = Vec::with_capacity(instructions.len());
        for ix in instructions {
            let mut accounts = Vec::with_capacity(ix.accounts.len());
            for account in &ix.accounts {
                accounts.push(index_of(&account.address)?);
            }
            compiled.push(V1Instruction {
                program_index: index_of(&ix.program)?,
                accounts,
                data: ix.data.clone(),
            });
        }
        let message = Self {
            num_required_signatures,
            num_readonly_signed,
            num_readonly_unsigned,
            config,
            lifetime,
            addresses,
            instructions: compiled,
        };
        message.sanitize()?;
        Ok(message)
    }
}

struct Cursor<'a> {
    buf: &'a [u8],
    at: usize,
}

impl<'a> Cursor<'a> {
    fn rest(&self) -> usize {
        self.buf.len().saturating_sub(self.at)
    }
    fn u8(&mut self) -> Result<u8, TxError> {
        let byte = *self.buf.get(self.at).ok_or(TxError::Truncated)?;
        self.at += 1;
        Ok(byte)
    }
    fn u16(&mut self) -> Result<u16, TxError> {
        let bytes = self.take(2)?;
        Ok(u16::from_le_bytes(bytes.try_into().unwrap()))
    }
    fn u32(&mut self) -> Result<u32, TxError> {
        let bytes = self.take(4)?;
        Ok(u32::from_le_bytes(bytes.try_into().unwrap()))
    }
    fn arr<const N: usize>(&mut self) -> Result<[u8; N], TxError> {
        let bytes = self.take(N)?;
        let mut out = [0u8; N];
        out.copy_from_slice(bytes);
        Ok(out)
    }
    fn take(&mut self, n: usize) -> Result<&'a [u8], TxError> {
        let end = self.at.checked_add(n).ok_or(TxError::Truncated)?;
        let slice = self.buf.get(self.at..end).ok_or(TxError::Truncated)?;
        self.at = end;
        Ok(slice)
    }
}

pub fn decode_v1(bytes: &[u8]) -> Result<V1Transaction, TxError> {
    if bytes.len() > MAX_WIRE_BYTES {
        return Err(TxError::WireTooLarge);
    }
    let mut cur = Cursor { buf: bytes, at: 0 };
    if cur.u8()? != VERSION_BYTE {
        return Err(TxError::BadVersion);
    }
    let num_required_signatures = cur.u8()?;
    let num_readonly_signed = cur.u8()?;
    let num_readonly_unsigned = cur.u8()?;
    let mask = cur.u32()?;
    if mask & !0b1_1111 != 0 {
        return Err(TxError::UnknownConfigBit);
    }
    if mask & 0b11 == 0b01 || mask & 0b11 == 0b10 {
        return Err(TxError::SplitPriorityFee);
    }
    let lifetime = cur.arr::<32>()?;
    let n_ix = cur.u8()? as usize;
    let n_addr = cur.u8()? as usize;
    let mut addresses = Vec::with_capacity(n_addr);
    for _ in 0..n_addr {
        addresses.push(cur.arr::<32>()?);
    }
    let mut config = V1Config::default();
    if mask & 0b11 == 0b11 {
        config.priority_fee_lamports = Some(u64::from_le_bytes(cur.arr::<8>()?));
    }
    if mask & (1 << 2) != 0 {
        config.compute_unit_limit = Some(cur.u32()?);
    }
    if mask & (1 << 3) != 0 {
        config.loaded_accounts_data_size_limit = Some(cur.u32()?);
    }
    if mask & (1 << 4) != 0 {
        let heap = cur.u32()?;
        validate_heap(heap)?;
        config.heap_size = Some(heap);
    }
    let mut headers = Vec::with_capacity(n_ix);
    for _ in 0..n_ix {
        let program_index = cur.u8()?;
        let n_accounts = cur.u8()? as usize;
        let n_data = cur.u16()? as usize;
        headers.push((program_index, n_accounts, n_data));
    }
    let mut instructions = Vec::with_capacity(n_ix);
    for (program_index, n_accounts, n_data) in headers {
        let accounts = cur.take(n_accounts)?.to_vec();
        let data = cur.take(n_data)?.to_vec();
        instructions.push(V1Instruction {
            program_index,
            accounts,
            data,
        });
    }
    let message = V1Message {
        num_required_signatures,
        num_readonly_signed,
        num_readonly_unsigned,
        config,
        lifetime,
        addresses,
        instructions,
    };
    message.sanitize()?;
    let mut signatures = Vec::with_capacity(num_required_signatures as usize);
    for _ in 0..num_required_signatures {
        signatures.push(cur.arr::<64>()?);
    }
    if cur.rest() != 0 {
        return Err(TxError::TrailingBytes);
    }
    Ok(V1Transaction {
        message,
        signatures,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sig(byte: u8) -> [u8; 64] {
        [byte; 64]
    }

    #[test]
    fn minimal_message_matches_the_simd_layout() {
        let payer = [1u8; 32];
        let message = V1Message {
            num_required_signatures: 1,
            num_readonly_signed: 0,
            num_readonly_unsigned: 0,
            config: V1Config::default(),
            lifetime: [2u8; 32],
            addresses: vec![payer],
            instructions: vec![V1Instruction {
                program_index: 0,
                accounts: vec![],
                data: vec![0xab],
            }],
        };
        let wire = message.clone().compile(&[sig(3)]).unwrap();
        let mut expected = vec![129, 1, 0, 0, 0, 0, 0, 0];
        expected.extend_from_slice(&[2u8; 32]);
        expected.extend_from_slice(&[1, 1]);
        expected.extend_from_slice(&[1u8; 32]);
        expected.extend_from_slice(&[0, 0, 1, 0, 0xab]);
        expected.extend_from_slice(&[3u8; 64]);
        assert_eq!(wire, expected);
        let decoded = decode_v1(&wire).unwrap();
        assert_eq!(decoded.message, message);
        assert_eq!(decoded.signatures, vec![sig(3)]);
    }

    #[test]
    fn config_bits_follow_address_bytes_and_reject_a_split_fee() {
        let payer = [4u8; 32];
        let message = V1Message::from_instructions(
            payer,
            &[SolInstruction {
                program: [9u8; 32],
                accounts: vec![SolAccount {
                    address: payer,
                    signer: true,
                    writable: true,
                }],
                data: vec![1, 2],
            }],
            [8u8; 32],
            V1Config {
                priority_fee_lamports: Some(1_000),
                compute_unit_limit: Some(1_400_000),
                loaded_accounts_data_size_limit: None,
                heap_size: Some(32 * 1024),
            },
        )
        .unwrap();
        let wire = message.compile(&[sig(1)]).unwrap();
        assert_eq!(wire[0], VERSION_BYTE);
        assert_eq!(u32::from_le_bytes(wire[4..8].try_into().unwrap()), 0b1_0111);
        let decoded = decode_v1(&wire).unwrap();
        assert_eq!(decoded.message.config.priority_fee_lamports, Some(1_000));
        assert_eq!(decoded.message.config.compute_unit_limit, Some(1_400_000));
        assert_eq!(decoded.message.config.heap_size, Some(32 * 1024));
        assert_eq!(decoded.message.addresses[0], payer);
        assert!(decoded.message.addresses.contains(&[9u8; 32]));

        let mut split = wire.clone();
        split[4] = 0b01;
        assert_eq!(decode_v1(&split), Err(TxError::SplitPriorityFee));
    }

    #[test]
    fn sanitizer_rejects_oversize_duplicates_and_a_readonly_fee_payer() {
        let mut message = V1Message {
            num_required_signatures: 1,
            num_readonly_signed: 1,
            num_readonly_unsigned: 0,
            config: V1Config::default(),
            lifetime: [0u8; 32],
            addresses: vec![[1u8; 32]],
            instructions: vec![],
        };
        assert_eq!(message.sanitize(), Err(TxError::ReadonlyFeePayer));
        message.num_readonly_signed = 0;
        message.addresses = vec![[1u8; 32], [1u8; 32]];
        message.num_readonly_unsigned = 1;
        assert_eq!(message.sanitize(), Err(TxError::DuplicateAccount));
        message.addresses = (0..65).map(|i| [i as u8; 32]).collect();
        message.num_readonly_unsigned = 64;
        assert_eq!(message.sanitize(), Err(TxError::TooManyAccounts));
        let huge = V1Message {
            num_required_signatures: 1,
            num_readonly_signed: 0,
            num_readonly_unsigned: 0,
            config: V1Config::default(),
            lifetime: [0u8; 32],
            addresses: vec![[1u8; 32]],
            instructions: vec![V1Instruction {
                program_index: 0,
                accounts: vec![],
                data: vec![0; 4000],
            }],
        };
        assert_eq!(huge.clone().compile(&[sig(1)]), Err(TxError::WireTooLarge));
        let small = V1Message {
            instructions: vec![V1Instruction {
                program_index: 0,
                accounts: vec![],
                data: vec![1],
            }],
            ..huge
        };
        let mut wire = small.compile(&[sig(1)]).unwrap();
        wire.push(0);
        assert_eq!(decode_v1(&wire), Err(TxError::TrailingBytes));
        assert_eq!(
            V1Config {
                heap_size: Some(1000),
                ..V1Config::default()
            }
            .encode(),
            Err(TxError::HeapSize)
        );
    }
}
