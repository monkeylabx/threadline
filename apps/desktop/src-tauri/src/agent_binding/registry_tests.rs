//! Deterministic `MockRuntime` lifecycle, bounds, and fencing tests (#495).

use rustls::time_provider::TimeProvider;
use rustls_pki_types::UnixTime;
use std::{
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};
use tauri::{test::MockRuntime, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use super::{
    commit::server_san_uri,
    errors::{BindingError as E, LeafPin, RngSource},
    leaf::{mint_ephemeral_leaf, LeafRole},
    registry::{LaunchConfig, NativeCallerRegistry},
    types::*,
};

const BASE_WALL: u64 = 1_893_456_000;

#[derive(Debug)]
struct FakeClock(Mutex<(Option<Duration>, Option<u64>)>);

impl FakeClock {
    fn new() -> Arc<Self> {
        Arc::new(Self(Mutex::new((
            Some(Duration::from_secs(100)),
            Some(BASE_WALL),
        ))))
    }
    fn advance(&self, secs: u64) {
        let mut g = self.0.lock().unwrap();
        if let Some(m) = &mut g.0 {
            *m += Duration::from_secs(secs);
        }
        if let Some(w) = &mut g.1 {
            *w += secs;
        }
    }
}

impl Clock for FakeClock {
    fn now_mono(&self) -> Option<Duration> {
        self.0.lock().unwrap().0
    }
    fn now_wall_unix(&self) -> Option<u64> {
        self.0.lock().unwrap().1
    }
}

impl TimeProvider for FakeClock {
    fn current_time(&self) -> Option<UnixTime> {
        self.now_wall_unix()
            .map(|s| UnixTime::since_unix_epoch(Duration::from_secs(s)))
    }
}

struct FakeRng(AtomicU64, Mutex<bool>);

impl RngSource for FakeRng {
    fn fill_bytes(&self, out: &mut [u8]) -> Result<(), E> {
        if *self.1.lock().unwrap() {
            return Err(E::Unavailable);
        }
        let n = self.0.fetch_add(1, Ordering::Relaxed);
        for (i, b) in out.iter_mut().enumerate() {
            *b = ((n as usize + i * 31) & 0xff) as u8;
        }
        Ok(())
    }
}

struct Stubs {
    clock: Arc<FakeClock>,
    rng: Arc<FakeRng>,
    reg: Arc<NativeCallerRegistry>,
    reg_ack: Mutex<Option<Result<ControlAck, E>>>,
    revoke_step: Mutex<u64>,
}

impl Stubs {
    fn new() -> Self {
        let clock = FakeClock::new();
        let rng = Arc::new(FakeRng(AtomicU64::new(1), Mutex::new(false)));
        let uri = server_san_uri("agentd-1");
        let srv = mint_ephemeral_leaf(
            LeafRole::Server,
            &uri,
            BASE_WALL,
            BASE_WALL + 1800,
            rng.as_ref(),
        )
        .unwrap();
        let cfg = LaunchConfig {
            host_incarnation_id: "host-1".into(),
            agentd_incarnation_id: "agentd-1".into(),
            target_runtime_id: "rt-1".into(),
            server_pin: srv.pin,
            server_key_expires_at_unix: BASE_WALL + 1800,
            origin_policy: TrustedOriginPolicy::default(),
        };
        let reg = Arc::new(
            NativeCallerRegistry::new(cfg, clock.clone(), clock.clone(), rng.clone()).unwrap(),
        );
        Self {
            clock,
            rng,
            reg,
            reg_ack: Mutex::new(None),
            revoke_step: Mutex::new(0),
        }
    }

    fn reg_win(&self, w: &WebviewWindow<MockRuntime>, sid: &str) -> Result<RegistrationReceipt, E> {
        let s = VerifiedSession {
            tenant_id: "t-1".into(),
            actor_id: "a-1".into(),
            device_id: "d-1".into(),
            session_id: sid.into(),
            expires_at_unix_secs: BASE_WALL + 3600,
        };
        self.reg.register_window(w, s, self, self)
    }

    fn tls_ok(&self, id: &str) -> Result<(), E> {
        self.reg.client_tls_config(id).map(|_| ())
    }

    fn tick_hb(&self, count: usize) {
        for _ in 0..count {
            self.clock.advance(2);
            self.reg.record_heartbeat().unwrap();
        }
    }
}

impl CoreIdentityVerifier for Stubs {
    fn issue_reference(&self, req: &ReferenceRequest) -> Result<IssuedReference, E> {
        Ok(IssuedReference {
            caller_reference: format!("opaque-ref-{}", req.binding_generation),
            reference_version: 1,
            purpose: PURPOSE_AGENTD_LOCAL.into(),
            expires_at_unix_secs: req
                .requested_expires_at_unix_secs
                .min(req.session.expires_at_unix_secs),
            session: req.session.clone(),
        })
    }
    fn verify_current(&self, l: &BindingLinkage, _: &str) -> Result<VerifiedSession, E> {
        Ok(l.session.clone())
    }
}

impl ControlChannelPort for Stubs {
    fn register_binding(&self, l: &BindingLinkage, _: &LeafPin) -> Result<ControlAck, E> {
        if let Some(res) = *self.reg_ack.lock().unwrap() {
            return res;
        }
        Ok(ControlAck {
            accepted: true,
            same_receipt: false,
            acked_generation: l.binding_generation,
        })
    }
    fn revoke_binding(&self, l: &BindingLinkage, _: RevocationReason) -> Result<ControlAck, E> {
        let s = *self.revoke_step.lock().unwrap();
        if s > 0 {
            self.clock.advance(s);
        }
        Ok(ControlAck {
            accepted: true,
            same_receipt: false,
            acked_generation: l.binding_generation,
        })
    }
}

fn win(app: &tauri::App<MockRuntime>, label: &str) -> WebviewWindow<MockRuntime> {
    WebviewWindowBuilder::new(app, label, WebviewUrl::default())
        .build()
        .unwrap()
}

#[test]
fn two_windows_unacked_rng_conflict_and_fence() {
    let s = Stubs::new();
    let app = tauri::test::mock_app();
    let (wa, wb) = (win(&app, "wa"), win(&app, "wb"));
    assert_eq!(s.reg_win(&wa, ""), Err(E::Unauthenticated));
    *s.rng.1.lock().unwrap() = true;
    assert_eq!(s.reg_win(&wa, "s-1"), Err(E::Unavailable));
    *s.rng.1.lock().unwrap() = false;
    let no_ack = ControlAck {
        accepted: false,
        same_receipt: false,
        acked_generation: 1,
    };
    *s.reg_ack.lock().unwrap() = Some(Ok(no_ack));
    assert_eq!(s.reg_win(&wa, "s-1"), Err(E::Unauthenticated));
    assert!(s
        .reg
        .state
        .lock()
        .unwrap()
        .active
        .values()
        .all(|e| !e.enabled));
    *s.reg_ack.lock().unwrap() = None;
    let (ra, rb) = (
        s.reg_win(&wa, "s-1").unwrap(),
        s.reg_win(&wb, "s-1").unwrap(),
    );
    assert_ne!(ra.window_instance_id, rb.window_instance_id);
    assert_ne!(ra.channel_id, rb.channel_id);
    assert_eq!(s.tls_ok(&ra.window_instance_id), Ok(()));
    s.reg
        .fence_window(
            Some(&wa),
            &ra.window_instance_id,
            RevocationReason::NavigationOrReload,
            &s,
        )
        .unwrap();
    assert_eq!(s.tls_ok(&ra.window_instance_id), Err(E::Unauthenticated));
    *s.reg_ack.lock().unwrap() = Some(Err(E::AlreadyExists));
    assert_eq!(s.reg_win(&win(&app, "wc"), "s-1"), Err(E::AlreadyExists));
    assert_eq!(s.tls_ok(&rb.window_instance_id), Err(E::Unauthenticated));
}

#[test]
fn bounds_no_eviction_rotation_monotonic_expiry_and_reauth() {
    let s = Stubs::new();
    let app = tauri::test::mock_app();
    let recs: Vec<_> = (0..MAX_LIVE_WINDOWS)
        .map(|i| s.reg_win(&win(&app, &format!("w-{i}")), "s-1").unwrap())
        .collect();
    assert_eq!(
        s.reg_win(&win(&app, "w-over"), "s-1"),
        Err(E::ResourceExhausted)
    );
    let id0 = &recs[0].window_instance_id;
    assert_eq!(s.tls_ok(id0), Ok(()));
    s.tick_hb(120);
    assert_eq!(s.reg.needs_rotation(id0), Ok(true));
    let rot = s.reg.rotate_binding(id0, &s, &s).unwrap();
    assert_eq!(rot.binding_generation, 2);
    assert_ne!(rot.channel_id, recs[0].channel_id);
    s.tick_hb(30);
    // Backward wall jump cannot extend monotonic 300s expiry of unrotated window 1.
    s.clock.0.lock().unwrap().1 = Some(BASE_WALL + 10);
    assert_eq!(
        s.tls_ok(&recs[1].window_instance_id),
        Err(E::Unauthenticated)
    );
    s.clock.0.lock().unwrap().1 = Some(BASE_WALL + 300);
    for _ in (MAX_LIVE_WINDOWS + 1)..MAX_LAUNCH_TOMBSTONES {
        s.reg.rotate_binding(id0, &s, &s).unwrap();
    }
    assert_eq!(s.reg.rotate_binding(id0, &s, &s), Err(E::ResourceExhausted));
    assert_eq!(s.tls_ok(id0), Ok(()));
    assert_eq!(s.reg.fence_session_reauth(&s), Ok(2));
    assert_eq!(s.tls_ok(id0), Err(E::Unauthenticated));
}

#[test]
fn heartbeat_loss_and_revoke_timeout_fence_all() {
    let s = Stubs::new();
    let app = tauri::test::mock_app();
    let r = s.reg_win(&win(&app, "w1"), "s-1").unwrap();
    s.clock.advance(3);
    assert_eq!(s.tls_ok(&r.window_instance_id), Err(E::Unauthenticated));
    let s2 = Stubs::new();
    let (w1, w2) = (win(&app, "a"), win(&app, "b"));
    let (r1, r2) = (
        s2.reg_win(&w1, "s-1").unwrap(),
        s2.reg_win(&w2, "s-1").unwrap(),
    );
    *s2.revoke_step.lock().unwrap() = 1;
    let res = s2.reg.fence_window(
        Some(&w1),
        &r1.window_instance_id,
        RevocationReason::WindowClosed,
        &s2,
    );
    assert_eq!(res, Err(E::Unavailable));
    assert_eq!(s2.tls_ok(&r2.window_instance_id), Err(E::Unauthenticated));
}
