use super::AuthoredFieldError;

const STD_ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BAD: AuthoredFieldError = AuthoredFieldError::MalformedWrapper;

pub fn encode_canonical_base64(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = u32::from(chunk[0]);
        let b1 = u32::from(*chunk.get(1).unwrap_or(&0));
        let b2 = u32::from(*chunk.get(2).unwrap_or(&0));
        let n = (b0 << 16) | (b1 << 8) | b2;
        let ch = |shift: u32| STD_ALPHABET[((n >> shift) & 0x3f) as usize] as char;
        out.push(ch(18));
        out.push(ch(12));
        out.push(if chunk.len() > 1 { ch(6) } else { '=' });
        out.push(if chunk.len() > 2 { ch(0) } else { '=' });
    }
    out
}

pub fn decode_strict_base64(input: &str) -> Result<Vec<u8>, AuthoredFieldError> {
    if input.is_empty() {
        return Ok(Vec::new());
    }
    let trimmed = input.trim_end_matches('=');
    let pad_len = input.len() - trimmed.len();
    if pad_len > 2
        || (pad_len > 0 && !input.len().is_multiple_of(4))
        || trimmed.is_empty()
        || trimmed.len() % 4 == 1
    {
        return Err(BAD);
    }
    let sextets = parse_sextets(trimmed.as_bytes())?;
    let mut out = Vec::with_capacity((sextets.len() * 3) / 4);
    for q in sextets.chunks_exact(4) {
        out.push((q[0] << 2) | (q[1] >> 4));
        out.push((q[1] << 4) | (q[2] >> 2));
        out.push((q[2] << 6) | q[3]);
    }
    flush_remainder(sextets.chunks_exact(4).remainder(), &mut out)?;
    Ok(out)
}

fn parse_sextets(trimmed: &[u8]) -> Result<Vec<u8>, AuthoredFieldError> {
    let (mut alphabets, mut out) = (0u8, Vec::with_capacity(trimmed.len()));
    for &byte in trimmed {
        let (val, mask) = classify_b64_byte(byte).ok_or(BAD)?;
        alphabets |= mask;
        out.push(val);
    }
    (alphabets != 0b11).then_some(out).ok_or(BAD)
}

fn classify_b64_byte(byte: u8) -> Option<(u8, u8)> {
    match byte {
        b'A'..=b'Z' => Some((byte - b'A', 0)),
        b'a'..=b'z' => Some((byte - b'a' + 26, 0)),
        b'0'..=b'9' => Some((byte - b'0' + 52, 0)),
        b'+' => Some((62, 0b01)),
        b'/' => Some((63, 0b01)),
        b'-' => Some((62, 0b10)),
        b'_' => Some((63, 0b10)),
        _ => None,
    }
}

fn flush_remainder(rem: &[u8], out: &mut Vec<u8>) -> Result<(), AuthoredFieldError> {
    match rem {
        [] => Ok(()),
        [s0, s1] if (s1 & 0x0f) == 0 => {
            out.push((s0 << 2) | (s1 >> 4));
            Ok(())
        }
        [s0, s1, s2] if (s2 & 0x03) == 0 => {
            out.extend_from_slice(&[(s0 << 2) | (s1 >> 4), (s1 << 4) | (s2 >> 2)]);
            Ok(())
        }
        _ => Err(BAD),
    }
}
