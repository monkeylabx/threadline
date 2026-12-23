use std::fmt;

use super::{AuthoredFieldError, AuthoredSlot};

/// Bounded, strictly validated UTF-8 authored text for one `AuthoredSlot`.
///
/// Preserves valid Unicode, BOM (`U+FEFF`), control code points (`U+0000`),
/// NFC/NFD sequences, and LF/CRLF line endings byte-for-byte. `Debug` redacts
/// C3 text and `Display` is omitted so callers render inert text explicitly.
#[derive(Clone, Eq, PartialEq)]
pub struct InertAuthoredText {
    slot: AuthoredSlot,
    text: String,
}

impl InertAuthoredText {
    pub fn from_utf8_bytes(slot: AuthoredSlot, bytes: &[u8]) -> Result<Self, AuthoredFieldError> {
        validate_payload_len(slot, bytes.len())?;
        let text = std::str::from_utf8(bytes)
            .map_err(|_| AuthoredFieldError::InvalidTextEncoding)?
            .to_owned();
        Ok(Self { slot, text })
    }

    pub fn from_str_strict(slot: AuthoredSlot, value: &str) -> Result<Self, AuthoredFieldError> {
        Self::from_utf8_bytes(slot, value.as_bytes())
    }

    /// Rejects unpaired UTF-16 surrogates atomically without `U+FFFD` replacement.
    pub fn from_utf16_units(slot: AuthoredSlot, units: &[u16]) -> Result<Self, AuthoredFieldError> {
        let mut utf8_len = 0usize;
        for decoded in char::decode_utf16(units.iter().copied()) {
            let ch = decoded.map_err(|_| AuthoredFieldError::InvalidTextEncoding)?;
            utf8_len = utf8_len.saturating_add(ch.len_utf8());
        }
        validate_payload_len(slot, utf8_len)?;
        let text = char::decode_utf16(units.iter().copied())
            .collect::<Result<String, _>>()
            .map_err(|_| AuthoredFieldError::InvalidTextEncoding)?;
        Ok(Self { slot, text })
    }

    pub const fn slot(&self) -> AuthoredSlot {
        self.slot
    }

    pub fn as_inert_str(&self) -> &str {
        &self.text
    }

    pub fn as_utf8_bytes(&self) -> &[u8] {
        self.text.as_bytes()
    }

    pub fn byte_len(&self) -> usize {
        self.text.len()
    }
}

impl fmt::Debug for InertAuthoredText {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "InertAuthoredText({:?}, {}B)",
            self.slot,
            self.text.len()
        )
    }
}

fn validate_payload_len(slot: AuthoredSlot, len: usize) -> Result<(), AuthoredFieldError> {
    let (min, max) = slot.payload_bounds();
    if len < min {
        return Err(AuthoredFieldError::MissingOrEmptyRequired);
    }
    if len > max {
        return Err(AuthoredFieldError::PayloadTooLarge);
    }
    Ok(())
}
