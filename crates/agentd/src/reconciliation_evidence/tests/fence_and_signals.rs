use super::*;
use SafetyBarrierReason::CleanupFailed as BarrierFailed;

#[test]
fn unsealed_and_drain_before_seal_deny_confirmed_cleanup() {
    let (dev, exp, unsealed) = dev_fixture();
    let c1 = unsealed.emit_claim("evid-u1", "stop_confirmed").unwrap();
    assert_eq!(dev.verify(&exp, &c1), Err(AdmissionUnsealed));

    let (dev2, exp2, mut inv) = dev_fixture();
    inv.observe_drain_and_release();
    inv.seal_admission();
    let c2 = inv.emit_claim("evid-u2", "stop_confirmed").unwrap();
    assert_eq!(dev2.verify(&exp2, &c2), Err(DrainBeforeAdmissionSeal));
}

#[test]
fn post_fence_spawn_and_descendant_escape_deny_sealed_and_empty() {
    let (dev, exp, mut adapter) = dev_fixture();
    adapter.seal_admission();
    assert_eq!(
        adapter.admit_synthetic_turn(),
        Err(PostSealAdmissionAttempt)
    );
    adapter.observe_drain_and_release();
    let breach = adapter.emit_claim("evid-breach", "stop_confirmed").unwrap();
    assert_eq!(dev.verify(&exp, &breach), Err(PostSealAdmissionAttempt));

    let mut esc = sealed_fence();
    esc.descendants_inescapable = false;
    let (nb, nc) = native_claim(esc, OwnedContainmentAccounting);
    assert_eq!(
        reviewed_native().verify(&nb, &nc),
        Err(DescendantEscapePossible)
    );
}

#[test]
fn timeout_observation_loss_unknown_ownership_and_incomplete_wait_stay_unconfirmed() {
    let (dev, exp, mut adapter) = dev_fixture();
    adapter.seal_admission();
    for (reason, barrier) in [
        (TimedOut, BarrierFailed),
        (ObservationLost, UnreconciledOwnerLoss),
        (UnknownOwnership, UnreconciledOwnerLoss),
        (WaitReleaseIncomplete, BarrierFailed),
    ] {
        let out = Unconfirmed(reason);
        let c = adapter
            .emit_custom_claim("ev-u", SyntheticNoWorkerState, out, "pending")
            .unwrap();
        let res = dev.verify(&exp, &c).unwrap();
        assert!(!res.confirms_cleanup() && res.cleanup_evidence().is_none());
        let ok = matches!(
            res,
            VerificationResolution::Unconfirmed { reason: r, preserve_barrier: b, .. }
            if r == reason && b == barrier
        );
        assert!(ok);
    }
}

#[test]
fn surviving_live_members_produce_cleanup_failed_with_active_barrier() {
    let (dev, exp, mut adapter) = dev_fixture();
    adapter.admit_synthetic_turn().unwrap();
    adapter.seal_admission();
    let claim = adapter
        .emit_claim("evid-fail", "descendant_still_alive")
        .unwrap();
    let res = dev.verify(&exp, &claim).unwrap();
    assert!(!res.confirms_cleanup());
    assert_eq!(
        res.cleanup_evidence().unwrap().verdict,
        CleanupVerdict::CleanupFailed
    );
    assert!(matches!(
        res,
        VerificationResolution::CleanupFailed {
            required_barrier: BarrierFailed,
            ..
        }
    ));
}

#[test]
fn acp_root_exit_process_group_and_pid_snapshot_never_certify_cleanup() {
    let (dev, exp, adapter, _) = sealed_fixture();
    let rev = reviewed_native();
    for sig in [
        AcpDisconnect,
        RootProcessExit,
        ProcessGroupSignal,
        PidSnapshot,
    ] {
        let basis = Insufficient(sig);
        let sc = adapter
            .emit_custom_claim("ev-s", basis, DrainedAndReleased, "stopped")
            .unwrap();
        assert_eq!(dev.verify(&exp, &sc), Err(InsufficientSignal(sig)));
        let (nb, nc) = native_claim(sealed_fence(), basis);
        assert_eq!(rev.verify(&nb, &nc), Err(InsufficientSignal(sig)));
    }
}
