//! Base58 Solana addresses. Used to pin program ids that appear in the
//! exported source. This is not a key decoder: it rejects any value that is
//! not 32 bytes.

const ALPHABET: &[u8] = b"123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AddressError {
    Character,
    Length,
}

pub fn decode_pubkey(text: &str) -> Result<[u8; 32], AddressError> {
    let mut value = [0u8; 32];
    for byte in text.bytes() {
        let digit = ALPHABET
            .iter()
            .position(|c| *c == byte)
            .ok_or(AddressError::Character)? as u32;
        let mut carry = digit;
        for limb in value.iter_mut().rev() {
            let acc = u32::from(*limb) * 58 + carry;
            *limb = (acc & 0xff) as u8;
            carry = acc >> 8;
        }
        if carry != 0 {
            return Err(AddressError::Length);
        }
    }
    let mut zeros = 0usize;
    for byte in text.bytes() {
        if byte == b'1' {
            zeros += 1;
        } else {
            break;
        }
    }
    let first = value.iter().position(|b| *b != 0).unwrap_or(value.len());
    if zeros > first {
        return Err(AddressError::Length);
    }
    Ok(value)
}

pub fn encode_pubkey(bytes: &[u8; 32]) -> String {
    let mut zeros = 0usize;
    while zeros < bytes.len() && bytes[zeros] == 0 {
        zeros += 1;
    }
    let mut digits = Vec::new();
    let mut value = bytes[zeros..].to_vec();
    while !value.is_empty() {
        let mut remainder = 0u32;
        let mut next = Vec::new();
        for byte in value {
            let acc = (remainder << 8) | u32::from(byte);
            let quot = acc / 58;
            remainder = acc % 58;
            if !next.is_empty() || quot != 0 {
                next.push(quot as u8);
            }
        }
        digits.push(ALPHABET[remainder as usize] as char);
        value = next;
    }
    let mut out = "1".repeat(zeros);
    for digit in digits.into_iter().rev() {
        out.push(digit);
    }
    if out.is_empty() {
        out.push('1');
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn system_program_is_thirty_two_zero_bytes() {
        let text = "11111111111111111111111111111111";
        let decoded = decode_pubkey(text).unwrap();
        assert_eq!(decoded, [0u8; 32]);
        assert_eq!(encode_pubkey(&decoded), text);
    }

    #[test]
    fn token_program_round_trips() {
        let text = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
        let decoded = decode_pubkey(text).unwrap();
        assert_eq!(
            decoded,
            [
                6, 221, 246, 225, 215, 101, 161, 147, 217, 203, 225, 70, 206, 235, 121, 172, 28,
                180, 133, 237, 95, 91, 55, 145, 58, 140, 245, 133, 126, 255, 0, 169
            ]
        );
        assert_eq!(encode_pubkey(&decoded), text);
    }

    #[test]
    fn rejects_a_bad_character_and_a_short_value() {
        assert_eq!(decode_pubkey("0"), Err(AddressError::Character));
        assert_eq!(decode_pubkey(&"z".repeat(44)), Err(AddressError::Length));
    }
}
