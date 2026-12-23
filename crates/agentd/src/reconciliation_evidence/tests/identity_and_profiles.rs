use super::*;

type BindingMutation = (fn(&mut Binding), BindingField);

#[test]
fn positive_synthetic_no_worker_flow_confirms_only_synthetic_verdict() {
    let (dev, exp, mut adapter) = dev_fixture();
    adapter.admit_synthetic_turn().unwrap();
    adapter.seal_admission();
    adapter.finish_active_turns();
    adapter.observe_drain_and_release();

    let claim = adapter.emit_claim("evid-701", "stop_confirmed").unwrap();
    let res = dev.verify(&exp, &claim).unwrap();
    assert!(res.confirms_cleanup() && !res.confirms_native_sealed_and_empty());
    let ev = res.cleanup_evidence().unwrap();
    let expected_profile = SYNTHETIC_NO_WORKER_PROFILE_ID;
    assert_eq!(ev.evidence_id, "evid-701");
    assert_eq!(ev.worker_incarnation_id, "worker-inc-1");
    assert_eq!(ev.containment_profile_id, expected_profile);
    assert_eq!(ev.evidence_format_version, EVIDENCE_FORMAT_VERSION_V1);
    assert_eq!(ev.verdict, SyntheticNoWorker);
    assert_eq!(ev.minimized_reason, "stop_confirmed");
}

#[test]
fn synthetic_and_native_profiles_enforce_strict_mode_separation() {
    let (dev, exp, _, synth) = sealed_fixture();
    let closed = Verifier::native_production_closed();
    let rev = reviewed_native();
    assert_eq!(closed.verify(&exp, &synth), Err(SyntheticEvidenceRejected));
    assert_eq!(rev.verify(&exp, &synth), Err(SyntheticEvidenceRejected));

    let (nb, nc) = native_claim(sealed_fence(), OwnedContainmentAccounting);
    assert_eq!(dev.verify(&nb, &nc), Err(ProfileMismatch));
    assert_eq!(closed.verify(&nb, &nc), Err(NativeAttestorUnavailable));
    let nat_res = rev.verify(&nb, &nc).unwrap();
    assert!(nat_res.confirms_native_sealed_and_empty());
}

#[test]
fn wrong_binding_tuple_fields_fail_closed() {
    let (dev, exp, _, claim) = sealed_fixture();
    let cases: &[BindingMutation] = &[
        (|b| b.tenant_id.push('x'), Tenant),
        (|b| b.run_id.push('x'), Run),
        (|b| b.runtime_id.push('x'), Runtime),
        (|b| b.runtime_generation = 9, RuntimeGeneration),
        (|b| b.owner_generation = 9, OwnerGeneration),
        (|b| b.run_fence = 9, RunFence),
        (|b| b.cancellation_intent_id.push('x'), CancellationIntent),
        (|b| b.worker_incarnation_id.push('x'), WorkerIncarnation),
    ];
    for (mutate, field) in cases {
        let mut alt = exp.clone();
        mutate(&mut alt);
        assert_eq!(dev.verify(&alt, &claim), Err(BindingMismatch(*field)));
    }
}

#[test]
fn invalid_identifiers_generations_versions_profiles_and_reasons_fail_closed() {
    let (dev, exp, adapter, claim) = sealed_fixture();
    let bad: &[fn(&mut Binding)] = &[
        |b| b.run_id.clear(),
        |b| b.run_id = "bad id".into(),
        |b| b.run_id = "x".repeat(129),
        |b| b.run_fence = 0,
        |b| b.owner_generation = (i64::MAX as u64) + 1,
    ];
    for mutate in bad {
        let mut alt = exp.clone();
        mutate(&mut alt);
        assert_eq!(dev.verify(&alt, &claim), Err(InvalidInput));
    }
    let bad_reason = adapter.emit_claim("evid-704", "/Users/secret/log").unwrap();
    assert_eq!(dev.verify(&exp, &bad_reason), Err(InvalidInput));

    let mut bad_ver = claim.clone();
    bad_ver.facts.evidence_format_version = 2;
    assert_eq!(dev.verify(&exp, &bad_ver), Err(UnsupportedFormatVersion));

    let mut bad_prof = claim;
    bad_prof.facts.containment_profile_id = "macos-launchd-unreviewed".into();
    assert_eq!(dev.verify(&exp, &bad_prof), Err(UnsupportedProfile));
}

#[test]
fn caller_flags_bearers_reused_pids_foreign_authorities_and_tampering_fail_as_forged() {
    let (dev, exp, _, claim) = sealed_fixture();
    let mut wrong_fence = exp.clone();
    wrong_fence.run_fence = 999;
    for src in [CallerAssertedFlag, OrdinaryRuntimeBearer, ReusedPid] {
        let mut forged = claim.clone();
        forged.proof = SupervisorProof::untrusted(src);
        assert_eq!(dev.verify(&wrong_fence, &forged), Err(ForgedProof));
    }
    let (foreign, _, _) = dev_fixture();
    assert_eq!(foreign.verify(&exp, &claim), Err(ForgedProof));

    let mut tampered = claim;
    tampered.facts.minimized_reason = "clean_exit".into();
    assert_eq!(dev.verify(&exp, &tampered), Err(ForgedProof));
}

#[test]
fn debug_and_display_redact_identifiers_reasons_and_proof_tokens() {
    let (_, exp, adapter, claim) = sealed_fixture();
    let proof = SupervisorProof::native_token(b"secret-tok".to_vec());
    let out = format!("{exp:?} {adapter:?} {claim:?} {ForgedProof} {proof:?}");
    for secret in "tenant-acme run-101 worker-inc-1 evid-701 secret-tok".split_whitespace() {
        assert!(!out.contains(secret), "leaked {secret}");
    }
}
