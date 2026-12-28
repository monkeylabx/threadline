//! Native Desktop local IPC TLS 1.3 leaf/pin foundation under
//! `desktop-agentd-binding/1` and `local-ipc-platform/1` (#377 slice 1 / #492).

mod der;
pub mod errors;
pub mod leaf;
pub mod tls;

#[cfg(test)]
mod tls_tests;

pub use errors::{BindingError, LeafPin, OsRngSource, RngSource};
pub use leaf::{
    compute_spki_sha256, mint_ephemeral_leaf, validate_leaf_pin, EphemeralLeaf, LeafRole,
    StrictSingleEku,
};
pub use tls::{build_pinned_client_config, narrow_crypto_provider, PinnedServerCertVerifier};
