use super::{attestation::ClaimFacts, types::*, verifier::VerificationResolution};
use BindingField::*;
use ContainmentProfile::*;
use EvidenceError::*;
use ObservationBasis::*;
use ObservationOutcome::*;
use SafetyBarrierReason::{CleanupFailed as BarrierCleanupFailed, UnreconciledOwnerLoss};
use UnconfirmedReason::*;

type CheckResult = Result<(), EvidenceError>;
type ProfileResult = Result<ContainmentProfile, EvidenceError>;
type PolicyResult = Result<VerificationResolution, EvidenceError>;

pub(super) fn validate_claim_facts(facts: &ClaimFacts) -> ProfileResult {
    facts.binding.validate()?;
    if facts.evidence_format_version != EVIDENCE_FORMAT_VERSION_V1 {
        return Err(UnsupportedFormatVersion);
    }
    if !valid_identifier(&facts.evidence_id) || !valid_minimized_reason(&facts.minimized_reason) {
        return Err(InvalidInput);
    }
    ContainmentProfile::parse(&facts.containment_profile_id)
}

pub(super) fn check_binding(
    exp: &ReconciliationBinding,
    act: &ReconciliationBinding,
) -> CheckResult {
    let diff = if act.tenant_id != exp.tenant_id {
        Some(Tenant)
    } else if act.run_id != exp.run_id {
        Some(Run)
    } else if act.runtime_id != exp.runtime_id {
        Some(Runtime)
    } else if act.runtime_generation != exp.runtime_generation {
        Some(RuntimeGeneration)
    } else if act.owner_generation != exp.owner_generation {
        Some(OwnerGeneration)
    } else if act.run_fence != exp.run_fence {
        Some(RunFence)
    } else if act.cancellation_intent_id != exp.cancellation_intent_id {
        Some(CancellationIntent)
    } else if act.worker_incarnation_id != exp.worker_incarnation_id {
        Some(WorkerIncarnation)
    } else {
        None
    };
    diff.map_or(Ok(()), |field| Err(BindingMismatch(field)))
}

pub(super) fn check_basis(profile: ContainmentProfile, basis: ObservationBasis) -> CheckResult {
    match (profile, basis) {
        (_, Insufficient(signal)) => Err(InsufficientSignal(signal)),
        (SyntheticNoWorker, SyntheticNoWorkerState)
        | (NativeContainmentV1, OwnedContainmentAccounting) => Ok(()),
        _ => Err(ProfileMismatch),
    }
}

pub(super) fn resolve_outcome(profile: ContainmentProfile, facts: &ClaimFacts) -> PolicyResult {
    if facts.fence.post_seal_spawn_attempted {
        return Err(PostSealAdmissionAttempt);
    }
    match facts.outcome {
        DrainedAndReleased => resolve_drained(profile, facts),
        LiveMembersRemaining { count } => {
            if count == 0 {
                return Err(InvalidInput);
            }
            facts.fence.sealed_at_step.ok_or(AdmissionUnsealed)?;
            Ok(VerificationResolution::CleanupFailed {
                evidence: build_evidence(facts, CleanupVerdict::CleanupFailed),
                required_barrier: BarrierCleanupFailed,
            })
        }
        Unconfirmed(reason) => {
            let preserve_barrier = match reason {
                UnknownOwnership | ObservationLost => UnreconciledOwnerLoss,
                TimedOut | WaitReleaseIncomplete => BarrierCleanupFailed,
            };
            Ok(VerificationResolution::Unconfirmed {
                evidence_id: facts.evidence_id.clone(),
                worker_incarnation_id: facts.binding.worker_incarnation_id.clone(),
                reason,
                preserve_barrier,
            })
        }
    }
}

fn resolve_drained(profile: ContainmentProfile, facts: &ClaimFacts) -> PolicyResult {
    let fence = &facts.fence;
    if !fence.descendants_inescapable {
        return Err(DescendantEscapePossible);
    }
    let seal = fence.sealed_at_step.ok_or(AdmissionUnsealed)?;
    let drain = fence.drained_at_step.ok_or(DrainBeforeAdmissionSeal)?;
    if seal >= drain {
        return Err(DrainBeforeAdmissionSeal);
    }
    let verdict = match profile {
        SyntheticNoWorker => CleanupVerdict::SyntheticNoWorker,
        NativeContainmentV1 => CleanupVerdict::SealedAndEmpty,
    };
    let evidence = build_evidence(facts, verdict);
    Ok(VerificationResolution::Confirmed(evidence))
}

fn build_evidence(facts: &ClaimFacts, verdict: CleanupVerdict) -> RunCleanupEvidence {
    RunCleanupEvidence {
        evidence_id: facts.evidence_id.clone(),
        worker_incarnation_id: facts.binding.worker_incarnation_id.clone(),
        containment_profile_id: facts.containment_profile_id.clone(),
        evidence_format_version: facts.evidence_format_version,
        verdict,
        minimized_reason: facts.minimized_reason.clone(),
    }
}
