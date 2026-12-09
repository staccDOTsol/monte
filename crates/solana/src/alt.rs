//! Version-0 address lookup table section.
//!
//! SIMD-0385 version 1 transactions do not carry lookup tables. This module
//! builds the v0 lookup tail used by older Kamino routes that did not fit in
//! a legacy packet. A flash loop that must stay atomic on transaction v1
//! should not call it.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AltError {
    Missing,
    IndexTooLarge,
    CompactOverflow,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AddressTableLookup {
    pub table: [u8; 32],
    pub writable_indexes: Vec<u8>,
    pub readonly_indexes: Vec<u8>,
}

pub fn encode_compact_u16(value: u16) -> Vec<u8> {
    let mut out = Vec::new();
    let mut rest = u32::from(value);
    loop {
        let mut elem = (rest & 0x7f) as u8;
        rest >>= 7;
        if rest == 0 {
            out.push(elem);
            break;
        }
        elem |= 0x80;
        out.push(elem);
    }
    out
}

pub fn decode_compact_u16(bytes: &[u8]) -> Result<(u16, usize), AltError> {
    let mut value = 0u32;
    let mut shift = 0;
    for (i, byte) in bytes.iter().enumerate() {
        if shift > 14 {
            return Err(AltError::CompactOverflow);
        }
        value |= u32::from(byte & 0x7f) << shift;
        if byte & 0x80 == 0 {
            if value > u32::from(u16::MAX) {
                return Err(AltError::CompactOverflow);
            }
            return Ok((value as u16, i + 1));
        }
        shift += 7;
    }
    Err(AltError::CompactOverflow)
}

pub fn encode_v0_lookups(lookups: &[AddressTableLookup]) -> Result<Vec<u8>, AltError> {
    let count = u16::try_from(lookups.len()).map_err(|_| AltError::CompactOverflow)?;
    let mut out = encode_compact_u16(count);
    for lookup in lookups {
        out.extend_from_slice(&lookup.table);
        let writable =
            u16::try_from(lookup.writable_indexes.len()).map_err(|_| AltError::CompactOverflow)?;
        let readonly =
            u16::try_from(lookup.readonly_indexes.len()).map_err(|_| AltError::CompactOverflow)?;
        out.extend(encode_compact_u16(writable));
        out.extend_from_slice(&lookup.writable_indexes);
        out.extend(encode_compact_u16(readonly));
        out.extend_from_slice(&lookup.readonly_indexes);
    }
    Ok(out)
}

/// Map wanted addresses onto indexes in one lookup table. A address that is
/// writable in any use is placed only in the writable index list.
pub fn resolve_table(
    table_key: [u8; 32],
    stored: &[[u8; 32]],
    wanted: &[([u8; 32], bool)],
) -> Result<Option<AddressTableLookup>, AltError> {
    if stored.len() > 256 {
        return Err(AltError::IndexTooLarge);
    }
    let mut writable_indexes = Vec::new();
    let mut readonly_indexes = Vec::new();
    for (address, writable) in wanted {
        let Some(index) = stored.iter().position(|item| item == address) else {
            return Err(AltError::Missing);
        };
        let index = u8::try_from(index).map_err(|_| AltError::IndexTooLarge)?;
        if *writable {
            if !writable_indexes.contains(&index) {
                writable_indexes.push(index);
            }
            readonly_indexes.retain(|item| *item != index);
        } else if !writable_indexes.contains(&index) && !readonly_indexes.contains(&index) {
            readonly_indexes.push(index);
        }
    }
    if writable_indexes.is_empty() && readonly_indexes.is_empty() {
        return Ok(None);
    }
    Ok(Some(AddressTableLookup {
        table: table_key,
        writable_indexes,
        readonly_indexes,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compact_u16_matches_solana_shortvec() {
        assert_eq!(encode_compact_u16(0), vec![0]);
        assert_eq!(encode_compact_u16(127), vec![127]);
        assert_eq!(encode_compact_u16(128), vec![0x80, 0x01]);
        assert_eq!(encode_compact_u16(255), vec![0xff, 0x01]);
        assert_eq!(encode_compact_u16(16383), vec![0xff, 0x7f]);
        assert_eq!(encode_compact_u16(16384), vec![0x80, 0x80, 0x01]);
        for value in [0u16, 1, 127, 128, 255, 16383, 16384, u16::MAX] {
            let bytes = encode_compact_u16(value);
            assert_eq!(decode_compact_u16(&bytes).unwrap(), (value, bytes.len()));
        }
    }

    #[test]
    fn one_table_round_trips_and_writable_wins() {
        let stored = vec![[1u8; 32], [2u8; 32], [3u8; 32]];
        let table = [9u8; 32];
        let resolved = resolve_table(
            table,
            &stored,
            &[([2u8; 32], false), ([1u8; 32], true), ([2u8; 32], true)],
        )
        .unwrap()
        .unwrap();
        assert_eq!(resolved.writable_indexes, vec![0, 1]);
        assert!(resolved.readonly_indexes.is_empty());
        let bytes = encode_v0_lookups(std::slice::from_ref(&resolved)).unwrap();
        assert_eq!(bytes[0], 1);
        assert_eq!(&bytes[1..33], &table);
        assert_eq!(decode_compact_u16(&bytes[33..]).unwrap().0, 2);
        assert!(resolve_table(table, &stored, &[([4u8; 32], false)]).is_err());
    }
}
