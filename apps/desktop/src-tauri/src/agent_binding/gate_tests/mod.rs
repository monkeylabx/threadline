//! Deterministic `MockRuntime` and `#[tauri::command]` injected-caller tests
//! for `CallerGate` (#349 §§4–5, #377).

mod edge;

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
    gate::CallerGate,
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

struct SeqRng(AtomicU64);

impl RngSource for SeqRng {
    fn fill_bytes(&self, out: &mut [u8]) -> Result<(), E> {
        let n = self.0.fetch_add(1, Ordering::Relaxed);
        for (i, b) in out.iter_mut().enumerate() {
            *b = ((n as usize + i * 29) & 0xff) as u8;
        }
        Ok(())
    }
}

struct FakeCore {
    clock: Arc<FakeClock>,
    override_verify: Mutex<Option<Result<VerifiedSession, E>>>,
    step_secs: Mutex<u64>,
}

impl CoreIdentityVerifier for FakeCore {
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
        let s = *self.step_secs.lock().unwrap();
        if s > 0 {
            self.clock.advance(s);
        }
        if let Some(res) = self.override_verify.lock().unwrap().clone() {
            return res;
        }
        Ok(l.session.clone())
    }
}

impl ControlChannelPort for FakeCore {
    fn register_binding(&self, l: &BindingLinkage, _: &LeafPin) -> Result<ControlAck, E> {
        Ok(ControlAck {
            accepted: true,
            same_receipt: false,
            acked_generation: l.binding_generation,
        })
    }
    fn revoke_binding(&self, l: &BindingLinkage, _: RevocationReason) -> Result<ControlAck, E> {
        Ok(ControlAck {
            accepted: true,
            same_receipt: false,
            acked_generation: l.binding_generation,
        })
    }
}

struct Env {
    clock: Arc<FakeClock>,
    core: Arc<FakeCore>,
    reg: Arc<NativeCallerRegistry>,
    gate: CallerGate,
}

impl Env {
    fn new(dev_origin: Option<&str>) -> Self {
        let clock = FakeClock::new();
        let rng = Arc::new(SeqRng(AtomicU64::new(1)));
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
            origin_policy: TrustedOriginPolicy {
                exact_dev_loopback_origin: dev_origin.map(str::to_owned),
            },
        };
        let reg =
            Arc::new(NativeCallerRegistry::new(cfg, clock.clone(), clock.clone(), rng).unwrap());
        let core = Arc::new(FakeCore {
            clock: clock.clone(),
            override_verify: Mutex::new(None),
            step_secs: Mutex::new(0),
        });
        let gate = CallerGate::new(reg.clone(), core.clone());
        Self {
            clock,
            core,
            reg,
            gate,
        }
    }

    fn reg_win(&self, w: &WebviewWindow<MockRuntime>, sid: &str) -> RegistrationReceipt {
        let s = VerifiedSession {
            tenant_id: "t-1".into(),
            actor_id: "a-1".into(),
            device_id: "d-1".into(),
            session_id: sid.into(),
            expires_at_unix_secs: BASE_WALL + 3600,
        };
        self.reg
            .register_window(w, s, self.core.as_ref(), self.core.as_ref())
            .unwrap()
    }
}

fn meta(tag: &str) -> CallerRequestMeta {
    CallerRequestMeta {
        document_tag: tag.into(),
        is_subframe: false,
        capability_allowed: true,
        has_extra_identity_fields: false,
        claimed_auth_flag: false,
    }
}

fn mk_win(app: &tauri::App<MockRuntime>, label: &str) -> WebviewWindow<MockRuntime> {
    let w = WebviewWindowBuilder::new(app, label, WebviewUrl::default())
        .build()
        .unwrap();
    w.navigate("tauri://localhost/".parse().unwrap()).unwrap();
    w
}

#[tauri::command]
fn probe_injected_caller(
    window: WebviewWindow<MockRuntime>,
    gate: tauri::State<'_, CallerGate>,
    request: tauri::ipc::Request<'_>,
) -> Result<(String, u64), String> {
    let raw = match request.body() {
        tauri::ipc::InvokeBody::Raw(b) => std::str::from_utf8(b).unwrap_or(""),
        _ => "",
    };
    let (tag, extra) = raw.split_once('|').unwrap_or(("", "false"));
    let mut m = meta(tag);
    m.has_extra_identity_fields = extra == "true";
    gate.admit_call(&window, &m)
        .map(|b| (b.window_instance_id, b.channel_id))
        .map_err(|e| e.grpc_status().to_owned())
}

fn invoke_probe(
    w: &WebviewWindow<MockRuntime>,
    tag: &str,
    extra: bool,
) -> Result<(String, u64), String> {
    let req = tauri::webview::InvokeRequest {
        cmd: "probe_injected_caller".into(),
        callback: tauri::ipc::CallbackFn(0),
        error: tauri::ipc::CallbackFn(1),
        url: "tauri://localhost/".parse().unwrap(),
        body: tauri::ipc::InvokeBody::Raw(format!("{tag}|{extra}").into_bytes()),
        headers: Default::default(),
        invoke_key: tauri::test::INVOKE_KEY.to_owned(),
    };
    match tauri::test::get_ipc_response(w, req) {
        Ok(v) => Ok(v.deserialize().unwrap()),
        Err(v) => Err(v.as_str().unwrap_or("").to_owned()),
    }
}

#[test]
fn tauri_command_two_windows_same_actor_device_and_meta_denials() {
    let e = Env::new(Some("http://127.0.0.1:1420"));
    let app = tauri::test::mock_builder()
        .manage(CallerGate::new(e.reg.clone(), e.core.clone()))
        .invoke_handler(tauri::generate_handler![probe_injected_caller])
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .unwrap();
    let (wa, wb) = (mk_win(&app, "win-a"), mk_win(&app, "win-b"));
    let (ra, _rb) = (e.reg_win(&wa, "s-1"), e.reg_win(&wb, "s-1"));
    assert_eq!(
        invoke_probe(&wa, &ra.document_generation, false),
        Ok((ra.window_instance_id.clone(), ra.channel_id))
    );
    assert_eq!(
        invoke_probe(&wb, &ra.document_generation, false),
        Err("PERMISSION_DENIED".into())
    );
    assert_eq!(
        invoke_probe(&wa, &ra.document_generation, true),
        Err("INVALID_ARGUMENT".into())
    );
    wa.navigate("tauri://localhost/channels/7".parse().unwrap())
        .unwrap();
    assert!(e
        .gate
        .admit_call(&wa, &meta(&ra.document_generation))
        .is_ok());
    wa.navigate("http://127.0.0.1:1420/".parse().unwrap())
        .unwrap();
    assert!(e
        .gate
        .admit_call(&wa, &meta(&ra.document_generation))
        .is_ok());
    wa.navigate("https://evil.example/".parse().unwrap())
        .unwrap();
    assert_eq!(
        e.gate.admit_call(&wa, &meta(&ra.document_generation)),
        Err(E::PermissionDenied)
    );
    wa.navigate("tauri://localhost/".parse().unwrap()).unwrap();
    let mut sub = meta(&ra.document_generation);
    sub.is_subframe = true;
    assert_eq!(e.gate.admit_call(&wa, &sub), Err(E::PermissionDenied));
    let mut flag = meta(&ra.document_generation);
    flag.claimed_auth_flag = true;
    assert_eq!(e.gate.admit_call(&wa, &flag), Err(E::InvalidArgument));
}
