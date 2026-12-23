use threadline_client_proto::threadline::r#type::v1::EncryptedField;

use super::projection::{validate_and_decode_raw, RawWrapper};
use super::{
    AuthoredFieldError, AuthoredSlot, ClientAuthoredPolicy, DecodedAuthoredField,
    InertAuthoredText, FORMAT_VERSION, MAX_BINARY_WRAPPER_BYTES, PROFILE_ID,
};

const BAD: AuthoredFieldError = AuthoredFieldError::MalformedWrapper;

#[derive(Default)]
struct PartialBinary<'a> {
    seen: u8,
    profile_id: &'a str,
    format_version: u32,
    kind: u32,
    opaque_payload: &'a [u8],
}

pub const fn check_binary_wrapper_bound(byte_len: usize) -> Result<(), AuthoredFieldError> {
    if byte_len > MAX_BINARY_WRAPPER_BYTES {
        return Err(AuthoredFieldError::PayloadTooLarge);
    }
    Ok(())
}

pub const fn ensure_sibling_exclusivity(
    any_legacy: bool,
    any_dev: bool,
) -> Result<(), AuthoredFieldError> {
    if any_legacy && any_dev {
        return Err(AuthoredFieldError::MixedRepresentation);
    }
    if any_legacy {
        return Err(AuthoredFieldError::UnsupportedProfile);
    }
    Ok(())
}

pub fn encode_binary_wrapper(
    policy: ClientAuthoredPolicy,
    text: &InertAuthoredText,
) -> Result<Vec<u8>, AuthoredFieldError> {
    if !policy.admits_dev_authored() {
        return Err(AuthoredFieldError::UnsupportedProfile);
    }
    let (profile, payload) = (PROFILE_ID.as_bytes(), text.as_utf8_bytes());
    let mut out = Vec::with_capacity(profile.len() + payload.len() + 12);
    out.extend_from_slice(&[0x0a, profile.len() as u8]);
    out.extend_from_slice(profile);
    out.extend_from_slice(&[0x10, FORMAT_VERSION as u8, 0x18, text.slot() as u8, 0x22]);
    push_varint(&mut out, payload.len());
    out.extend_from_slice(payload);
    check_binary_wrapper_bound(out.len())?;
    Ok(out)
}

pub fn decode_binary_wrapper(
    policy: ClientAuthoredPolicy,
    slot: AuthoredSlot,
    bytes: &[u8],
) -> Result<DecodedAuthoredField, AuthoredFieldError> {
    check_binary_wrapper_bound(bytes.len())?;
    validate_and_decode_raw(policy, slot, parse_binary_fields(bytes)?)
}

pub fn decode_binary_slot(
    policy: ClientAuthoredPolicy,
    slot: AuthoredSlot,
    legacy: Option<&EncryptedField>,
    dev_bytes: Option<&[u8]>,
) -> Result<Option<DecodedAuthoredField>, AuthoredFieldError> {
    ensure_sibling_exclusivity(legacy.is_some(), dev_bytes.is_some())?;
    if !policy.admits_dev_authored() {
        return Err(AuthoredFieldError::UnsupportedProfile);
    }
    match dev_bytes {
        Some(bytes) => decode_binary_wrapper(policy, slot, bytes).map(Some),
        None if slot.allows_absence() => Ok(None),
        None => Err(AuthoredFieldError::MissingOrEmptyRequired),
    }
}

fn parse_binary_fields(bytes: &[u8]) -> Result<RawWrapper<'_>, AuthoredFieldError> {
    let (mut state, mut offset) = (PartialBinary::default(), 0usize);
    while offset < bytes.len() {
        record_field(bytes, &mut offset, &mut state)?;
    }
    if state.seen != 0b1111 {
        return Err(BAD);
    }
    Ok(RawWrapper {
        profile_id: state.profile_id,
        format_version: state.format_version,
        kind: state.kind,
        opaque_payload: state.opaque_payload,
    })
}

fn record_field<'a>(
    bytes: &'a [u8],
    offset: &mut usize,
    state: &mut PartialBinary<'a>,
) -> Result<(), AuthoredFieldError> {
    let tag = read_varint(bytes, offset)?;
    let bit = match (tag >> 3, tag & 0x07) {
        (1, 2) => 0b0001,
        (2, 0) => 0b0010,
        (3, 0) => 0b0100,
        (4, 2) => 0b1000,
        _ => return Err(BAD),
    };
    if state.seen & bit != 0 {
        return Err(BAD);
    }
    state.seen |= bit;
    match bit {
        0b0001 => {
            state.profile_id =
                std::str::from_utf8(read_len_delimited(bytes, offset)?).map_err(|_| BAD)?;
        }
        0b0010 => {
            state.format_version = u32::try_from(read_varint(bytes, offset)?).map_err(|_| BAD)?
        }
        0b0100 => state.kind = u32::try_from(read_varint(bytes, offset)?).map_err(|_| BAD)?,
        _ => state.opaque_payload = read_len_delimited(bytes, offset)?,
    }
    Ok(())
}

fn read_len_delimited<'a>(
    bytes: &'a [u8],
    offset: &mut usize,
) -> Result<&'a [u8], AuthoredFieldError> {
    let len = usize::try_from(read_varint(bytes, offset)?).map_err(|_| BAD)?;
    let end = offset
        .checked_add(len)
        .filter(|&end| end <= bytes.len())
        .ok_or(BAD)?;
    let slice = &bytes[*offset..end];
    *offset = end;
    Ok(slice)
}

fn read_varint(bytes: &[u8], offset: &mut usize) -> Result<u64, AuthoredFieldError> {
    let mut value = 0u64;
    for step in 0..10usize {
        let byte = *bytes.get(*offset + step).ok_or(BAD)?;
        if step == 9 && byte > 1 {
            return Err(BAD);
        }
        value |= u64::from(byte & 0x7f) << (step * 7);
        if byte & 0x80 == 0 {
            *offset += step + 1;
            return Ok(value);
        }
    }
    Err(BAD)
}

fn push_varint(out: &mut Vec<u8>, mut value: usize) {
    while value >= 0x80 {
        out.push(((value & 0x7f) as u8) | 0x80);
        value >>= 7;
    }
    out.push(value as u8);
}
