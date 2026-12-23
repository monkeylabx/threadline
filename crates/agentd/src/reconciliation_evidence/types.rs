use std::fmt;

pub const EVIDENCE_FORMAT_VERSION_V1: u32 = 1;
pub const SYNTHETIC_NO_WORKER_PROFILE_ID: &str = "tl-slice-a-synthetic-no-worker";
pub const NATIVE_CONTAINMENT_PROFILE_V1_ID: &str = "tl-containment-v1";

/// Exact Run reconciliation assignment bound to one exclusively owned worker incarnation.
#[derive(Clone, Eq, PartialEq)]
pub struct ReconciliationBinding {
    pub tenant_id: String,
    pub run_id: String,
    pub runtime_id: String,
    pub runtime_generation: u64,
    pub owner_generation: u64,
    pub run_fence: u64,
    pub cancellation_intent_id: String,
    pub worker_incarnation_id: String,
}

impl ReconciliationBinding {
    pub fn validate(&self) -> Result<(), EvidenceError> {
        let pos = |n: u64| (1..=i64::MAX as u64).contains(&n);
        let ok = valid_identifier(&self.tenant_id)
            && valid_identifier(&self.run_id)
            && valid_identifier(&self.runtime_id)
            && valid_identifier(&self.cancellation_intent_id)
            && valid_identifier(&self.worker_incarnation_id)
            && pos(self.runtime_generation)
            && pos(self.owner_generation)
            && pos(self.run_fence);
        ok.then_some(()).ok_or(EvidenceError::InvalidInput)
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ContainmentProfile {
    SyntheticNoWorker,
    NativeContainmentV1,
}

impl ContainmentProfile {
    pub fn parse(id: &str) -> Result<Self, EvidenceError> {
        match id {
            SYNTHETIC_NO_WORKER_PROFILE_ID => Ok(Self::SyntheticNoWorker),
            NATIVE_CONTAINMENT_PROFILE_V1_ID => Ok(Self::NativeContainmentV1),
            _ => Err(EvidenceError::UnsupportedProfile),
        }
    }
}

/// 1-to-1 domain mirror of `threadline.task.v1.CleanupVerdict`.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum CleanupVerdict {
    SealedAndEmpty,
    SyntheticNoWorker,
    CleanupFailed,
}

/// 1-to-1 domain mirror of `threadline.task.v1.SafetyBarrierReason`.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum SafetyBarrierReason {
    CleanupFailed,
    UncertainActionOutcome,
    UnreconciledOwnerLoss,
}

/// 1-to-1 domain mirror of `threadline.task.v1.RunCleanupEvidence`.
#[derive(Clone, Eq, PartialEq)]
pub struct RunCleanupEvidence {
    pub evidence_id: String,
    pub worker_incarnation_id: String,
    pub containment_profile_id: String,
    pub evidence_format_version: u32,
    pub verdict: CleanupVerdict,
    pub minimized_reason: String,
}

/// Non-certifying signals disproved by #258/#328; none can ever prove `SealedAndEmpty`.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum InsufficientCleanupSignal {
    AcpDisconnect,
    RootProcessExit,
    ProcessGroupSignal,
    PidSnapshot,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ObservationBasis {
    SyntheticNoWorkerState,
    OwnedContainmentAccounting,
    Insufficient(InsufficientCleanupSignal),
}

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct AdmissionFenceFact {
    pub sealed_at_step: Option<u64>,
    pub drained_at_step: Option<u64>,
    pub post_seal_spawn_attempted: bool,
    pub descendants_inescapable: bool,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum UnconfirmedReason {
    UnknownOwnership,
    TimedOut,
    ObservationLost,
    WaitReleaseIncomplete,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ObservationOutcome {
    DrainedAndReleased,
    LiveMembersRemaining { count: u32 },
    Unconfirmed(UnconfirmedReason),
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum BindingField {
    Tenant,
    Run,
    Runtime,
    RuntimeGeneration,
    OwnerGeneration,
    RunFence,
    CancellationIntent,
    WorkerIncarnation,
}

/// Redacted verification failures; omits OS strings, paths, worker logs, and foreign subjects.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum EvidenceError {
    InvalidInput,
    UnsupportedFormatVersion,
    UnsupportedProfile,
    ProfileMismatch,
    SyntheticEvidenceRejected,
    NativeAttestorUnavailable,
    ForgedProof,
    BindingMismatch(BindingField),
    InsufficientSignal(InsufficientCleanupSignal),
    AdmissionUnsealed,
    DrainBeforeAdmissionSeal,
    PostSealAdmissionAttempt,
    DescendantEscapePossible,
}

impl fmt::Display for EvidenceError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("supervisor cleanup evidence rejected")
    }
}

impl std::error::Error for EvidenceError {}

redacted_debug!(ReconciliationBinding, RunCleanupEvidence);

pub(super) fn valid_identifier(v: &str) -> bool {
    !v.is_empty() && v.len() <= 128 && !v.chars().any(|c| c.is_control() || c.is_whitespace())
}

pub(super) fn valid_minimized_reason(v: &str) -> bool {
    let ok_byte = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_';
    !v.is_empty() && v.len() <= 64 && v.bytes().all(ok_byte)
}
