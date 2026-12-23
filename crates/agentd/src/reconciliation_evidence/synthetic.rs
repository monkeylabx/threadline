use super::{attestation::*, types::*};
use std::sync::Arc;
use ObservationBasis::SyntheticNoWorkerState;
use ObservationOutcome::{DrainedAndReleased, LiveMembersRemaining};

type ClaimResult = Result<SupervisorCleanupClaim, EvidenceError>;

/// NOT PRODUCTION: bounded fake-engine supervisor adapter for one synthetic no-worker incarnation.
pub struct SyntheticNoWorkerAdapter {
    binding: ReconciliationBinding,
    authority: Arc<SyntheticAttestationAuthority>,
    step: u64,
    active_turns: u32,
    fence: AdmissionFenceFact,
}

impl SyntheticNoWorkerAdapter {
    pub fn new(
        binding: ReconciliationBinding,
        authority: Arc<SyntheticAttestationAuthority>,
    ) -> Result<Self, EvidenceError> {
        binding.validate()?;
        let fence = AdmissionFenceFact {
            descendants_inescapable: true,
            ..Default::default()
        };
        Ok(Self {
            binding,
            authority,
            step: 0,
            active_turns: 0,
            fence,
        })
    }

    pub fn admit_synthetic_turn(&mut self) -> Result<(), EvidenceError> {
        self.step = self.step.saturating_add(1);
        if self.fence.sealed_at_step.is_some() {
            self.fence.post_seal_spawn_attempted = true;
            return Err(EvidenceError::PostSealAdmissionAttempt);
        }
        self.active_turns = self.active_turns.saturating_add(1);
        self.fence.drained_at_step = None;
        Ok(())
    }

    /// Irreversibly fences synthetic turn admission; must precede final drainage observation.
    pub fn seal_admission(&mut self) {
        if self.fence.sealed_at_step.is_none() {
            self.step = self.step.saturating_add(1);
            self.fence.sealed_at_step = Some(self.step);
        }
    }

    pub fn finish_active_turns(&mut self) {
        self.active_turns = 0;
    }

    pub fn observe_drain_and_release(&mut self) {
        self.step = self.step.saturating_add(1);
        if self.active_turns == 0 {
            self.fence.drained_at_step = Some(self.step);
        }
    }

    pub fn emit_claim(&self, id: &str, reason: &str) -> ClaimResult {
        let count = self.active_turns;
        let outcome = if count == 0 {
            DrainedAndReleased
        } else {
            LiveMembersRemaining { count }
        };
        self.emit_custom_claim(id, SyntheticNoWorkerState, outcome, reason)
    }

    pub fn emit_custom_claim(
        &self,
        id: &str,
        basis: ObservationBasis,
        outcome: ObservationOutcome,
        reason: &str,
    ) -> ClaimResult {
        let facts = ClaimFacts {
            binding: self.binding.clone(),
            evidence_id: id.to_owned(),
            containment_profile_id: SYNTHETIC_NO_WORKER_PROFILE_ID.to_owned(),
            evidence_format_version: EVIDENCE_FORMAT_VERSION_V1,
            basis,
            fence: self.fence,
            outcome,
            minimized_reason: reason.to_owned(),
        };
        let proof = self.authority.issue(&facts)?;
        Ok(SupervisorCleanupClaim { facts, proof })
    }
}

redacted_debug!(SyntheticNoWorkerAdapter);
