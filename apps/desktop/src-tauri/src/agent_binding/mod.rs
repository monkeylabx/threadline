//! Native Desktop local IPC per-window caller registry and TLS 1.3 leaf/pin
//! modules under `desktop-agentd-binding/1` (#377 slices 1–2b: #492, #493, #495).

pub mod caller;
mod commit;
mod der;
pub mod errors;
pub mod leaf;
pub mod registry;
pub mod tls;
pub mod types;

#[cfg(test)]
mod caller_tests;
#[cfg(test)]
mod registry_tests;
#[cfg(test)]
mod tls_tests;

pub use caller::{verify_trusted_origin, NativeCallerHandle, NativeWindowSlot};
pub use errors::{BindingError, LeafPin, OsRngSource, RngSource};
pub use leaf::{
    compute_spki_sha256, mint_ephemeral_leaf, validate_leaf_pin, EphemeralLeaf, LeafRole,
    StrictSingleEku,
};
pub use registry::{LaunchConfig, NativeCallerRegistry};
pub use tls::{build_pinned_client_config, narrow_crypto_provider, PinnedServerCertVerifier};
pub use types::{
    BindingLinkage, Clock, ControlAck, ControlChannelPort, CoreIdentityVerifier, IssuedReference,
    ReferenceRequest, RegistrationReceipt, RevocationReason, SystemClock, TrustedOriginPolicy,
    VerifiedSession,
};
