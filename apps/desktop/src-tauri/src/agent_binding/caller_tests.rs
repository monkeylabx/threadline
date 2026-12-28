//! Deterministic `MockRuntime` tests for native window `ResourceTable`
//! identity isolation, trusted origin policy, and DTO invariants (#493).

use std::{sync::Arc, time::Duration};
use tauri::{test::MockRuntime, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use super::{
    caller::{
        attach_native_window, detach_native_window, is_exact_loopback_origin,
        verify_trusted_origin, NativeCallerHandle,
    },
    errors::BindingError as E,
    types::{
        clock_now, is_valid_id, next_positive_bigint, BindingLinkage, Clock, IssuedReference,
        SystemClock, TrustedOriginPolicy, VerifiedSession, MAX_SIGNED_BIGINT, PURPOSE_AGENTD_LOCAL,
    },
};

struct FixedClock(Option<Duration>, Option<u64>);

impl Clock for FixedClock {
    fn now_mono(&self) -> Option<Duration> {
        self.0
    }
    fn now_wall_unix(&self) -> Option<u64> {
        self.1
    }
}

fn mk_win(app: &tauri::App<MockRuntime>, label: &str) -> WebviewWindow<MockRuntime> {
    let w = WebviewWindowBuilder::new(app, label, WebviewUrl::default())
        .build()
        .unwrap();
    w.navigate("tauri://localhost/".parse().unwrap()).unwrap();
    w
}

#[test]
fn native_window_slot_isolates_instances_and_label_reuse() {
    let (app1, app2) = (tauri::test::mock_app(), tauri::test::mock_app());
    let (wa, wb) = (mk_win(&app1, "main"), mk_win(&app1, "win-b"));
    let slot_a = attach_native_window(&wa, "win-inst-a".into());
    assert_eq!(slot_a.window_instance_id(), "win-inst-a");
    assert!(wa.matches_slot(&slot_a));
    assert!(!wb.matches_slot(&slot_a));
    // Brand-new window reusing exact label "main" never matches old window slot.
    let w_reused = mk_win(&app2, "main");
    assert_eq!(wa.label(), w_reused.label());
    assert!(!w_reused.matches_slot(&slot_a));
    assert_eq!(wa.current_url().unwrap(), "tauri://localhost/");
    detach_native_window(&wa, &slot_a);
    assert!(!wa.matches_slot(&slot_a));
}

#[test]
fn trusted_origin_policy_rejects_wildcards_ports_and_remote_hosts() {
    let pol = TrustedOriginPolicy {
        exact_dev_loopback_origin: Some("http://127.0.0.1:1420".into()),
    };
    assert!(verify_trusted_origin("tauri://localhost/channels/1", &pol).is_ok());
    assert!(verify_trusted_origin("http://tauri.localhost/app", &pol).is_ok());
    assert!(verify_trusted_origin("http://127.0.0.1:1420/app", &pol).is_ok());
    for bad in [
        "http://127.0.0.1:1421/app",
        "http://localhost:1420/app",
        "https://evil.example/app",
        "http://user@127.0.0.1:1420/",
        "file:///etc/passwd",
        "",
    ] {
        assert_eq!(
            verify_trusted_origin(bad, &pol),
            Err(E::PermissionDenied),
            "{bad}"
        );
    }
    let wildcard = TrustedOriginPolicy {
        exact_dev_loopback_origin: Some("http://localhost:*".into()),
    };
    assert!(!is_exact_loopback_origin("http://localhost:*"));
    assert!(!is_exact_loopback_origin("https://127.0.0.1:1420"));
    assert!(!is_exact_loopback_origin("http://127.0.0.1:0"));
    assert_eq!(
        verify_trusted_origin("http://localhost:1420/", &wildcard),
        Err(E::PermissionDenied)
    );
}

#[test]
fn session_validation_bigint_clock_and_secret_redaction() {
    let good = VerifiedSession {
        tenant_id: "t-1".into(),
        actor_id: "a-1".into(),
        device_id: "d-1".into(),
        session_id: "secret-session-42".into(),
        expires_at_unix_secs: 1_893_459_600,
    };
    assert!(good.validate_complete().is_ok());
    assert_eq!(
        VerifiedSession {
            session_id: "".into(),
            ..good.clone()
        }
        .validate_complete(),
        Err(E::Unauthenticated)
    );
    assert_eq!(
        VerifiedSession {
            expires_at_unix_secs: 0,
            ..good.clone()
        }
        .validate_complete(),
        Err(E::Unauthenticated)
    );
    assert!(!is_valid_id("bad space"));
    assert_eq!(next_positive_bigint(0), Ok(1));
    assert_eq!(
        next_positive_bigint(MAX_SIGNED_BIGINT),
        Err(E::Unauthenticated)
    );
    let none_c: Arc<dyn Clock> = Arc::new(FixedClock(None, Some(100)));
    let low_wall: Arc<dyn Clock> = Arc::new(FixedClock(Some(Duration::from_secs(1)), Some(59)));
    assert_eq!(clock_now(&none_c), Err(E::Unavailable));
    assert_eq!(clock_now(&low_wall), Err(E::Unavailable));
    let sys: Arc<dyn Clock> = Arc::new(SystemClock::default());
    assert!(clock_now(&sys).is_ok());
    let issued = IssuedReference {
        caller_reference: "secret-ref-99".into(),
        reference_version: 1,
        purpose: PURPOSE_AGENTD_LOCAL.into(),
        expires_at_unix_secs: 1_893_459_600,
        session: good.clone(),
    };
    let linkage = BindingLinkage {
        binding_id: "b-1".into(),
        window_instance_id: "w-1".into(),
        document_generation: "doc-1".into(),
        session_epoch: 1,
        binding_generation: 1,
        caller_reference: "secret-ref-99".into(),
        purpose: PURPOSE_AGENTD_LOCAL.into(),
        session: good.clone(),
        expires_at_unix_secs: 1_893_459_600,
    };
    let dbg = format!("{good:?}|{issued:?}|{linkage:?}");
    assert!(!dbg.contains("secret-session-42") && !dbg.contains("secret-ref-99"));
}
