use super::{attestation::*, policy::*, types::*};
use std::sync::Arc;
use ContainmentProfile::*;
use EvidenceError::*;

type CheckResult = Result<(), EvidenceError>;
type VerifyResult = Result<VerificationResolution, EvidenceError>;

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum VerificationResolution {
    /// Containment is irreversibly sealed, inescapable, drained, and released.
    Confirmed(RunCleanupEvidence),
    /// Observation lost, timed out, unknown ownership, or wait/release incomplete.
    Unconfirmed {
        evidence_id: String,
        worker_incarnation_id: String,
        reason: UnconfirmedReason,
        preserve_barrier: SafetyBarrierReason,
    },
    /// Sealed stop finished with live survivors; permits only `FAILED` (`cleanup_failed`).
    CleanupFailed {
        evidence: RunCleanupEvidence,
        required_barrier: SafetyBarrierReason,
    },
}

impl VerificationResolution {
    pub fn confirms_cleanup(&self) -> bool {
        matches!(self, Self::Confirmed(_))
    }

    pub fn confirms_native_sealed_and_empty(&self) -> bool {
        matches!(self, Self::Confirmed(ev) if ev.verdict == CleanupVerdict::SealedAndEmpty)
    }

    pub fn cleanup_evidence(&self) -> Option<&RunCleanupEvidence> {
        match self {
            Self::Confirmed(ev) | Self::CleanupFailed { evidence: ev, .. } => Some(ev),
            Self::Unconfirmed { .. } => None,
        }
    }
}

/// Trusted supervisor cleanup-evidence verifier contract (#348 §7).
pub trait SupervisorEvidenceVerifier {
    fn verify(&self, exp: &ReconciliationBinding, claim: &SupervisorCleanupClaim) -> VerifyResult;
}

enum VerifierMode {
    DedicatedDevSynthetic(Arc<SyntheticAttestationAuthority>),
    NativeProduction(Option<Arc<dyn NativeContainmentAttestor>>),
}

/// Policy-configured supervisor cleanup verifier enforcing strict synthetic-vs-native separation.
pub struct PolicyEvidenceVerifier(VerifierMode);

impl PolicyEvidenceVerifier {
    /// NOT PRODUCTION: accepts only attested `SyntheticNoWorker` fake-engine claims.
    pub fn dedicated_dev_synthetic(authority: Arc<SyntheticAttestationAuthority>) -> Self {
        Self(VerifierMode::DedicatedDevSynthetic(authority))
    }

    /// Production/native default: rejects synthetic claims and fails closed without an OS attestor.
    pub fn native_production_closed() -> Self {
        Self(VerifierMode::NativeProduction(None))
    }

    /// Native verifier wired to a separately Security-reviewed platform containment attestor.
    pub fn native_with_reviewed_attestor(attestor: Arc<dyn NativeContainmentAttestor>) -> Self {
        Self(VerifierMode::NativeProduction(Some(attestor)))
    }

    fn verify_mode(
        &self,
        profile: ContainmentProfile,
        claim: &SupervisorCleanupClaim,
    ) -> CheckResult {
        match &self.0 {
            VerifierMode::DedicatedDevSynthetic(authority) => {
                if profile != SyntheticNoWorker {
                    return Err(ProfileMismatch);
                }
                check_basis(profile, claim.facts.basis)?;
                authority.verify(&claim.facts, &claim.proof)
            }
            VerifierMode::NativeProduction(attestor) => {
                if profile == SyntheticNoWorker {
                    return Err(SyntheticEvidenceRejected);
                }
                check_basis(profile, claim.facts.basis)?;
                let token = claim.proof.native_token_bytes().ok_or(ForgedProof)?;
                let reviewed = attestor.as_ref().ok_or(NativeAttestorUnavailable)?;
                reviewed.verify_native_proof(&claim.facts, token)
            }
        }
    }
}

impl SupervisorEvidenceVerifier for PolicyEvidenceVerifier {
    fn verify(&self, exp: &ReconciliationBinding, claim: &SupervisorCleanupClaim) -> VerifyResult {
        exp.validate()?;
        let profile = validate_claim_facts(&claim.facts)?;
        // Authenticate supervisor profile and proof before comparing expected Run binding fields.
        self.verify_mode(profile, claim)?;
        check_binding(exp, &claim.facts.binding)?;
        resolve_outcome(profile, &claim.facts)
    }
}
