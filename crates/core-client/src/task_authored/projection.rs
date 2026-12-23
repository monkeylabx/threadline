use std::fmt;

use super::*;

pub(crate) struct RawWrapper<'a> {
    pub profile_id: &'a str,
    pub format_version: u32,
    pub kind: u32,
    pub opaque_payload: &'a [u8],
}

/// Versioned transport-independent retry subprojection (`threadline.authored-field/1\0`).
#[derive(Clone, Eq, PartialEq)]
pub struct AuthoredSubprojection(Vec<u8>);

impl AuthoredSubprojection {
    pub fn as_bytes(&self) -> &[u8] {
        &self.0
    }
}

impl fmt::Debug for AuthoredSubprojection {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "AuthoredSubprojection({}B)", self.0.len())
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DecodedAuthoredField {
    pub text: InertAuthoredText,
    pub subprojection: AuthoredSubprojection,
}

/// Durable client retry carrier reusing exact persisted wrapper bytes verbatim.
#[derive(Clone, Eq, PartialEq)]
pub struct PersistedAuthoredField {
    slot: AuthoredSlot,
    binary_wrapper: Option<Vec<u8>>,
    subprojection: AuthoredSubprojection,
}

impl PersistedAuthoredField {
    pub fn prepare(
        policy: ClientAuthoredPolicy,
        slot: AuthoredSlot,
        text: Option<&InertAuthoredText>,
    ) -> Result<Self, AuthoredFieldError> {
        if !policy.admits_dev_authored() {
            return Err(AuthoredFieldError::UnsupportedProfile);
        }
        let Some(value) = text else {
            let subprojection = project_absent_slot(slot)?;
            return Ok(Self {
                slot,
                binary_wrapper: None,
                subprojection,
            });
        };
        if value.slot() != slot {
            return Err(AuthoredFieldError::KindMismatch);
        }
        let binary_wrapper = Some(encode_binary_wrapper(policy, value)?);
        Ok(Self {
            slot,
            binary_wrapper,
            subprojection: project_present_field(value),
        })
    }

    pub fn from_persisted_binary(
        policy: ClientAuthoredPolicy,
        slot: AuthoredSlot,
        persisted_wrapper: Option<&[u8]>,
    ) -> Result<Self, AuthoredFieldError> {
        let subprojection = match decode_binary_slot(policy, slot, None, persisted_wrapper)? {
            Some(field) => field.subprojection,
            None => project_absent_slot(slot)?,
        };
        Ok(Self {
            slot,
            binary_wrapper: persisted_wrapper.map(<[u8]>::to_vec),
            subprojection,
        })
    }

    pub fn retry_binary_wrapper(&self) -> Option<&[u8]> {
        self.binary_wrapper.as_deref()
    }

    pub fn subprojection(&self) -> &AuthoredSubprojection {
        &self.subprojection
    }
}

impl fmt::Debug for PersistedAuthoredField {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "PersistedAuthoredField({:?}, present={})",
            self.slot,
            self.binary_wrapper.is_some()
        )
    }
}

pub fn project_absent_slot(
    slot: AuthoredSlot,
) -> Result<AuthoredSubprojection, AuthoredFieldError> {
    if !slot.allows_absence() {
        return Err(AuthoredFieldError::MissingOrEmptyRequired);
    }
    let mut out = Vec::with_capacity(SUBPROJECTION_DOMAIN.len() + 2);
    out.extend_from_slice(SUBPROJECTION_DOMAIN);
    out.extend_from_slice(&[slot as u8, 0x00]);
    Ok(AuthoredSubprojection(out))
}

pub fn project_present_field(text: &InertAuthoredText) -> AuthoredSubprojection {
    let (payload, profile) = (text.as_utf8_bytes(), PROFILE_ID.as_bytes());
    let mut out =
        Vec::with_capacity(SUBPROJECTION_DOMAIN.len() + profile.len() + payload.len() + 18);
    out.extend_from_slice(SUBPROJECTION_DOMAIN);
    out.extend_from_slice(&[text.slot() as u8, 0x01]);
    out.extend_from_slice(&(profile.len() as u32).to_be_bytes());
    out.extend_from_slice(profile);
    out.extend_from_slice(&FORMAT_VERSION.to_be_bytes());
    out.extend_from_slice(&text.slot().kind_id().to_be_bytes());
    out.extend_from_slice(&(payload.len() as u32).to_be_bytes());
    out.extend_from_slice(payload);
    AuthoredSubprojection(out)
}

pub(crate) fn validate_and_decode_raw(
    policy: ClientAuthoredPolicy,
    expected_slot: AuthoredSlot,
    raw: RawWrapper<'_>,
) -> Result<DecodedAuthoredField, AuthoredFieldError> {
    if !policy.admits_dev_authored() || raw.profile_id != PROFILE_ID {
        return Err(AuthoredFieldError::UnsupportedProfile);
    }
    if raw.format_version != FORMAT_VERSION {
        return Err(AuthoredFieldError::UnsupportedFormatVersion);
    }
    if AuthoredSlot::from_u32(raw.kind) != Some(expected_slot) {
        return Err(AuthoredFieldError::KindMismatch);
    }
    let text = InertAuthoredText::from_utf8_bytes(expected_slot, raw.opaque_payload)?;
    let subprojection = project_present_field(&text);
    Ok(DecodedAuthoredField {
        text,
        subprojection,
    })
}
