//! Shared error vocabulary, constant-time dual pin, RNG seam, and pinned TLS
//! constants for `desktop-agentd-binding/1` (#349 §7, #379 §§2–3).

use std::{fmt, time::Duration};
use subtle::ConstantTimeEq;

pub const SERVER_DNS_NAME: &str = "agentd.local.threadline.internal";
pub const MAX_LEAF_DER_BYTES: usize = 2048;
pub const MAX_BINDING_TTL: Duration = Duration::from_secs(300);
pub const MAX_SERVER_KEY_TTL: Duration = Duration::from_secs(1800);

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum BindingError {
    Unauthenticated,
    PermissionDenied,
    TenantMismatch,
    InvalidArgument,
    Unavailable,
    ResourceExhausted,
    AlreadyExists,
    Unimplemented,
}

impl BindingError {
    pub const fn grpc_status(self) -> &'static str {
        match self {
            Self::Unauthenticated => "UNAUTHENTICATED",
            Self::PermissionDenied | Self::TenantMismatch => "PERMISSION_DENIED",
            Self::InvalidArgument => "INVALID_ARGUMENT",
            Self::Unavailable => "UNAVAILABLE",
            Self::ResourceExhausted => "RESOURCE_EXHAUSTED",
            Self::AlreadyExists => "ALREADY_EXISTS",
            Self::Unimplemented => "UNIMPLEMENTED",
        }
    }

    pub const fn error_code(self) -> &'static str {
        match self {
            Self::PermissionDenied => "PERMISSION_DENIED",
            Self::TenantMismatch => "TENANT_MISMATCH",
            Self::ResourceExhausted => "RATE_LIMITED",
            Self::AlreadyExists => "IDEMPOTENCY_CONFLICT",
            Self::Unimplemented => "ENVELOPE_VERSION_UNSUPPORTED",
            Self::Unauthenticated | Self::InvalidArgument | Self::Unavailable => "UNSPECIFIED",
        }
    }
}

impl fmt::Display for BindingError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "agent_binding: {} ({})",
            self.grpc_status(),
            self.error_code()
        )
    }
}

impl std::error::Error for BindingError {}

#[derive(Clone, Eq, PartialEq)]
pub struct LeafPin {
    pub spki_sha256: [u8; 32],
    pub leaf_der: Vec<u8>,
}

impl LeafPin {
    pub fn ct_matches(&self, spki_sha256: &[u8; 32], leaf_der: &[u8]) -> bool {
        let spki_ok = bool::from(self.spki_sha256.ct_eq(spki_sha256));
        let der_ok = self.leaf_der.len() == leaf_der.len()
            && bool::from(self.leaf_der.as_slice().ct_eq(leaf_der));
        spki_ok && der_ok
    }
}

impl fmt::Debug for LeafPin {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("LeafPin")
            .field("der_len", &self.leaf_der.len())
            .finish()
    }
}

pub trait RngSource: Send + Sync {
    fn fill_bytes(&self, out: &mut [u8]) -> Result<(), BindingError>;
}

#[derive(Default)]
pub struct OsRngSource;

impl RngSource for OsRngSource {
    fn fill_bytes(&self, out: &mut [u8]) -> Result<(), BindingError> {
        getrandom::fill(out).map_err(|_| BindingError::Unavailable)
    }
}
