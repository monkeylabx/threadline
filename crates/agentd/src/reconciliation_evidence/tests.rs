use super::{
    BindingField::*, CleanupVerdict::*, EvidenceError::*, InsufficientCleanupSignal::*,
    ObservationBasis::*, ObservationOutcome::*, SafetyBarrierReason::*, UnconfirmedReason::*,
    UntrustedProofSource::*, *,
};
use std::sync::Arc;

mod fence_and_signals;
mod identity_and_profiles;

const VALID_NATIVE_TOKEN: &[u8] = b"reviewed-native-attestation-v1";
type Verifier = PolicyEvidenceVerifier;
type Binding = ReconciliationBinding;
type Adapter = SyntheticNoWorkerAdapter;
type Claim = SupervisorCleanupClaim;

struct StubNativeAttestor;

impl NativeContainmentAttestor for StubNativeAttestor {
    fn verify_native_proof(&self, _facts: &ClaimFacts, token: &[u8]) -> Result<(), EvidenceError> {
        (token == VALID_NATIVE_TOKEN)
            .then_some(())
            .ok_or(ForgedProof)
    }
}

fn fixture_binding() -> Binding {
    Binding {
        tenant_id: "tenant-acme".into(),
        run_id: "run-101".into(),
        runtime_id: "runtime-desk-1".into(),
        runtime_generation: 2,
        owner_generation: 3,
        run_fence: 7,
        cancellation_intent_id: "cint-501".into(),
        worker_incarnation_id: "worker-inc-1".into(),
    }
}

fn dev_fixture() -> (Verifier, Binding, Adapter) {
    let auth = SyntheticAttestationAuthority::new();
    let dev = Verifier::dedicated_dev_synthetic(Arc::clone(&auth));
    let exp = fixture_binding();
    (dev, exp.clone(), Adapter::new(exp, auth).unwrap())
}

fn sealed_fixture() -> (Verifier, Binding, Adapter, Claim) {
    let (dev, exp, mut adapter) = dev_fixture();
    adapter.seal_admission();
    adapter.observe_drain_and_release();
    let claim = adapter.emit_claim("evid-701", "stop_confirmed").unwrap();
    (dev, exp, adapter, claim)
}

fn reviewed_native() -> Verifier {
    Verifier::native_with_reviewed_attestor(Arc::new(StubNativeAttestor))
}

fn sealed_fence() -> AdmissionFenceFact {
    AdmissionFenceFact {
        sealed_at_step: Some(1),
        drained_at_step: Some(2),
        post_seal_spawn_attempted: false,
        descendants_inescapable: true,
    }
}

fn native_claim(fence: AdmissionFenceFact, basis: ObservationBasis) -> (Binding, Claim) {
    let binding = fixture_binding();
    let facts = ClaimFacts {
        binding: binding.clone(),
        evidence_id: "evid-native-1".into(),
        containment_profile_id: NATIVE_CONTAINMENT_PROFILE_V1_ID.into(),
        evidence_format_version: EVIDENCE_FORMAT_VERSION_V1,
        basis,
        fence,
        outcome: DrainedAndReleased,
        minimized_reason: "stop_confirmed".into(),
    };
    let proof = SupervisorProof::native_token(VALID_NATIVE_TOKEN.to_vec());
    (binding, Claim { facts, proof })
}
