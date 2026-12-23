use super::types::*;
use std::sync::{atomic::AtomicU64, atomic::Ordering, Arc, Mutex};

static NEXT_AUTHORITY_ID: AtomicU64 = AtomicU64::new(1);
type CheckResult = Result<(), EvidenceError>;

/// Immutable supervisor observation payload protected by a `SupervisorProof`.
#[derive(Clone, Eq, PartialEq)]
pub struct ClaimFacts {
    pub binding: ReconciliationBinding,
    pub evidence_id: String,
    pub containment_profile_id: String,
    pub evidence_format_version: u32,
    pub basis: ObservationBasis,
    pub fence: AdmissionFenceFact,
    pub outcome: ObservationOutcome,
    pub minimized_reason: String,
}

/// Caller-supplied artifacts that #348 §7 explicitly forbids as supervisor proof.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum UntrustedProofSource {
    CallerAssertedFlag,
    OrdinaryRuntimeBearer,
    ReusedPid,
}

#[derive(Clone, Eq, PartialEq)]
enum ProofRepr {
    SyntheticIssued(u64, usize),
    NativeToken(Vec<u8>),
    Untrusted(UntrustedProofSource),
}

#[derive(Clone, Eq, PartialEq)]
pub struct SupervisorProof(ProofRepr);

impl SupervisorProof {
    pub fn untrusted(source: UntrustedProofSource) -> Self {
        Self(ProofRepr::Untrusted(source))
    }

    pub fn native_token(token: Vec<u8>) -> Self {
        Self(ProofRepr::NativeToken(token))
    }

    pub(super) fn native_token_bytes(&self) -> Option<&[u8]> {
        match &self.0 {
            ProofRepr::NativeToken(bytes) if !bytes.is_empty() => Some(bytes),
            _ => None,
        }
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SupervisorCleanupClaim {
    pub facts: ClaimFacts,
    pub proof: SupervisorProof,
}

/// Security-reviewed OS/helper containment attestor seam; unimplemented in Slice A.
pub trait NativeContainmentAttestor: Send + Sync {
    fn verify_native_proof(&self, facts: &ClaimFacts, token: &[u8]) -> Result<(), EvidenceError>;
}

/// NOT PRODUCTION: in-memory provenance registry shared between host fake adapter and dev verifier.
pub struct SyntheticAttestationAuthority {
    authority_id: u64,
    issued: Mutex<Vec<ClaimFacts>>,
}

impl SyntheticAttestationAuthority {
    pub fn new() -> Arc<Self> {
        let authority_id = NEXT_AUTHORITY_ID.fetch_add(1, Ordering::Relaxed);
        Arc::new(Self {
            authority_id,
            issued: Mutex::new(Vec::new()),
        })
    }

    pub(super) fn issue(&self, facts: &ClaimFacts) -> Result<SupervisorProof, EvidenceError> {
        let mut records = self.issued.lock().map_err(|_| EvidenceError::ForgedProof)?;
        let (id, slot) = (self.authority_id, records.len());
        records.push(facts.clone());
        Ok(SupervisorProof(ProofRepr::SyntheticIssued(id, slot)))
    }

    pub(super) fn verify(&self, facts: &ClaimFacts, proof: &SupervisorProof) -> CheckResult {
        let ProofRepr::SyntheticIssued(auth_id, slot) = proof.0 else {
            return Err(EvidenceError::ForgedProof);
        };
        let records = self.issued.lock().map_err(|_| EvidenceError::ForgedProof)?;
        let ok = auth_id == self.authority_id && records.get(slot) == Some(facts);
        ok.then_some(()).ok_or(EvidenceError::ForgedProof)
    }
}

redacted_debug!(ClaimFacts, SupervisorProof, SyntheticAttestationAuthority);
