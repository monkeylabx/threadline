//! Native Desktop local IPC per-window caller registry, TLS 1.3 leaf/pin
//! verifier, and injected-caller gate under `desktop-agentd-binding/1` (#377).
//!
//! Launch, command, and UI wiring remain separately owned (#380).

pub mod caller;
mod commit;
mod der;
pub mod errors;
pub mod gate;
pub mod leaf;
pub mod registry;
pub mod tls;
pub mod types;

#[cfg(test)]
mod caller_tests;
#[cfg(test)]
mod gate_tests;
#[cfg(test)]
mod registry_tests;
#[cfg(test)]
mod tls_tests;

pub use caller::{verify_trusted_origin, NativeCallerHandle, NativeWindowSlot};
pub use errors::{BindingError, LeafPin, OsRngSource, RngSource};
pub use gate::CallerGate;
pub use leaf::{
    compute_spki_sha256, mint_ephemeral_leaf, validate_leaf_pin, EphemeralLeaf, LeafRole,
    StrictSingleEku,
};
pub use registry::{LaunchConfig, NativeCallerRegistry};
pub use tls::{build_pinned_client_config, narrow_crypto_provider, PinnedServerCertVerifier};
pub use types::{
    AdmittedWatch, BindingLinkage, CallerRequestMeta, Clock, ControlAck, ControlChannelPort,
    CoreIdentityVerifier, IssuedReference, ReferenceRequest, RegistrationReceipt, RevocationReason,
    SystemClock, TrustedBinding, TrustedOriginPolicy, VerifiedSession,
};
