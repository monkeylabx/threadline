//! Trusted supervisor cleanup-evidence verifier seam and dedicated-dev fake adapter (#348 §7).
//!
//! `SyntheticNoWorkerAdapter` is NOT PRODUCTION: it emits synthetic no-worker evidence only and
//! grants no Goose, macOS, Linux, or Windows worker containment admission. Native worker
//! execution remains gated on separately bounded Security-reviewed containment/attestation tasks.

#![forbid(unsafe_code)]

macro_rules! redacted_debug {
    ($($ty:ty),+ $(,)?) => {
        $(impl std::fmt::Debug for $ty {
            fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.debug_struct(stringify!($ty)).finish_non_exhaustive()
            }
        })+
    };
}

mod attestation;
mod policy;
mod synthetic;
mod types;
mod verifier;

pub use attestation::*;
pub use synthetic::SyntheticNoWorkerAdapter;
pub use types::*;
pub use verifier::*;

#[cfg(test)]
mod tests;
