//! Lifecycle fencing, watch capacity, verifier outage, and redaction tests
//! for `CallerGate` (#377).

use super::{
    meta, mk_win, Env, RevocationReason, VerifiedSession, BASE_WALL, E, MAX_WATCHES_PER_WINDOW,
};

#[test]
fn label_reuse_reload_and_reauth_drop_late_callbacks_and_frames() {
    let e = Env::new(None);
    let (app1, app2) = (tauri::test::mock_app(), tauri::test::mock_app());
    let w1 = mk_win(&app1, "main");
    let r1 = e.reg_win(&w1, "s-1");
    let b1 = e
        .gate
        .admit_call(&w1, &meta(&r1.document_generation))
        .unwrap();
    let wt1 = e
        .gate
        .open_watch(&w1, &meta(&r1.document_generation))
        .unwrap();
    assert!(e.gate.recheck_async_result(&b1).is_ok() && e.gate.recheck_watch_frame(&wt1).is_ok());
    e.reg
        .fence_window(
            Some(&w1),
            &r1.window_instance_id,
            RevocationReason::NavigationOrReload,
            e.core.as_ref(),
        )
        .unwrap();
    assert_eq!(e.gate.recheck_async_result(&b1), Err(E::Unauthenticated));
    assert_eq!(e.gate.recheck_watch_frame(&wt1), Err(E::Unauthenticated));
    let w2 = mk_win(&app2, "main");
    assert_eq!(
        e.gate.admit_call(&w2, &meta(&r1.document_generation)),
        Err(E::PermissionDenied)
    );
    let r2 = e.reg_win(&w2, "s-1");
    let b2 = e
        .gate
        .admit_call(&w2, &meta(&r2.document_generation))
        .unwrap();
    let wt2 = e
        .gate
        .open_watch(&w2, &meta(&r2.document_generation))
        .unwrap();
    assert_eq!(e.reg.fence_session_reauth(e.core.as_ref()), Ok(2));
    assert_eq!(e.gate.recheck_async_result(&b2), Err(E::Unauthenticated));
    assert_eq!(e.gate.recheck_watch_frame(&wt2), Err(E::Unauthenticated));
    let r3 = e.reg_win(&w2, "s-2");
    assert_eq!(
        e.gate.admit_call(&w2, &meta(&r2.document_generation)),
        Err(E::PermissionDenied)
    );
    assert!(e
        .gate
        .admit_call(&w2, &meta(&r3.document_generation))
        .is_ok());
}

#[test]
fn watch_capacity_close_and_rotation_invalidate_old_binding() {
    let e = Env::new(None);
    let app = tauri::test::mock_app();
    let w = mk_win(&app, "main");
    let r = e.reg_win(&w, "s-1");
    let b_old = e
        .gate
        .admit_call(&w, &meta(&r.document_generation))
        .unwrap();
    let watches: Vec<_> = (0..MAX_WATCHES_PER_WINDOW)
        .map(|_| {
            e.gate
                .open_watch(&w, &meta(&r.document_generation))
                .unwrap()
        })
        .collect();
    assert_eq!(
        e.gate.open_watch(&w, &meta(&r.document_generation)),
        Err(E::ResourceExhausted)
    );
    e.gate.close_watch(&watches[0]);
    let w_new = e
        .gate
        .open_watch(&w, &meta(&r.document_generation))
        .unwrap();
    let rot = e
        .reg
        .rotate_binding(&r.window_instance_id, e.core.as_ref(), e.core.as_ref())
        .unwrap();
    assert_eq!(rot.binding_generation, 2);
    assert_eq!(
        e.gate.recheck_async_result(&b_old),
        Err(E::PermissionDenied)
    );
    assert_eq!(e.gate.recheck_watch_frame(&w_new), Err(E::PermissionDenied));
}

#[test]
fn verifier_mismatch_outage_deadline_clock_and_redaction() {
    let e = Env::new(None);
    let app = tauri::test::mock_app();
    let w = mk_win(&app, "main");
    let r = e.reg_win(&w, "secret-sess-77");
    let b = e
        .gate
        .admit_call(&w, &meta(&r.document_generation))
        .unwrap();
    assert!(!format!("{b:?}").contains("secret-sess-77"));
    let base = VerifiedSession {
        tenant_id: "t-1".into(),
        actor_id: "a-1".into(),
        device_id: "d-1".into(),
        session_id: "secret-sess-77".into(),
        expires_at_unix_secs: BASE_WALL + 3600,
    };
    *e.core.override_verify.lock().unwrap() = Some(Ok(VerifiedSession {
        tenant_id: "t-other".into(),
        ..base.clone()
    }));
    assert_eq!(
        e.gate.admit_call(&w, &meta(&r.document_generation)),
        Err(E::TenantMismatch)
    );
    *e.core.override_verify.lock().unwrap() = Some(Ok(VerifiedSession {
        session_id: "s-other".into(),
        ..base
    }));
    assert_eq!(
        e.gate.admit_call(&w, &meta(&r.document_generation)),
        Err(E::PermissionDenied)
    );
    *e.core.override_verify.lock().unwrap() = Some(Err(E::Unavailable));
    assert_eq!(
        e.gate.admit_call(&w, &meta(&r.document_generation)),
        Err(E::Unavailable)
    );
    *e.core.override_verify.lock().unwrap() = None;
    *e.core.step_secs.lock().unwrap() = 5;
    assert_eq!(
        e.gate.admit_call(&w, &meta(&r.document_generation)),
        Err(E::Unavailable)
    );
    *e.core.step_secs.lock().unwrap() = 0;
    *e.clock.0.lock().unwrap() = (None, Some(BASE_WALL));
    assert_eq!(
        e.gate.admit_call(&w, &meta(&r.document_generation)),
        Err(E::Unavailable)
    );
}
