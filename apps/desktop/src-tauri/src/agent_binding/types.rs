//! Registry constants, redacted session/linkage DTOs, and injectable seams for
//! `desktop-agentd-binding/1` (#349 §§2–6).

use std::{
    fmt,
    sync::Arc,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use super::errors::{BindingError as E, LeafPin};

pub const PROTOCOL_PROFILE: &str = "desktop-agentd-binding/1";
pub const PURPOSE_AGENTD_LOCAL: &str = "agentd-local/1";

pub const MAX_LIVE_WINDOWS: usize = 8;
pub const MAX_LAUNCH_TOMBSTONES: usize = 64;
pub const MAX_WATCHES_PER_WINDOW: usize = 4;
pub const MAX_ID_BYTES: usize = 128;
pub const MAX_SIGNED_BIGINT: u64 = i64::MAX as u64;

pub const ROTATE_BINDING_AFTER: Duration = Duration::from_secs(240);
pub const OPERATION_DEADLINE: Duration = Duration::from_secs(5);
pub const HEARTBEAT_LOSS_FENCE: Duration = Duration::from_secs(3);
pub const REVOKE_ACK_DEADLINE: Duration = Duration::from_secs(1);

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RevocationReason {
    WindowClosed,
    NavigationOrReload,
    SessionReauthenticated,
    SessionOrDeviceRevoked,
    KeyRotation,
    HostShutdown,
    SecurityFence,
}

#[derive(Clone, Eq, PartialEq)]
pub struct VerifiedSession {
    pub tenant_id: String,
    pub actor_id: String,
    pub device_id: String,
    pub session_id: String,
    pub expires_at_unix_secs: u64,
}

impl VerifiedSession {
    pub fn validate_complete(&self) -> Result<(), E> {
        let fields = [
            &self.tenant_id,
            &self.actor_id,
            &self.device_id,
            &self.session_id,
        ];
        if fields.iter().all(|v| is_valid_id(v)) && self.expires_at_unix_secs > 0 {
            Ok(())
        } else {
            Err(E::Unauthenticated)
        }
    }
}

impl fmt::Debug for VerifiedSession {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("VerifiedSession").finish_non_exhaustive()
    }
}

#[derive(Clone)]
pub struct ReferenceRequest {
    pub operation_id: String,
    pub target_runtime_id: String,
    pub host_incarnation_id: String,
    pub agentd_incarnation_id: String,
    pub window_instance_id: String,
    pub document_generation: String,
    pub session_epoch: u64,
    pub binding_generation: u64,
    pub session: VerifiedSession,
    pub requested_expires_at_unix_secs: u64,
}

#[derive(Clone)]
pub struct IssuedReference {
    pub caller_reference: String,
    pub reference_version: u64,
    pub purpose: String,
    pub expires_at_unix_secs: u64,
    pub session: VerifiedSession,
}

impl fmt::Debug for IssuedReference {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("IssuedReference")
            .field("version", &self.reference_version)
            .finish_non_exhaustive()
    }
}

#[derive(Clone)]
pub struct BindingLinkage {
    pub binding_id: String,
    pub window_instance_id: String,
    pub document_generation: String,
    pub session_epoch: u64,
    pub binding_generation: u64,
    pub caller_reference: String,
    pub purpose: String,
    pub session: VerifiedSession,
    pub expires_at_unix_secs: u64,
}

impl fmt::Debug for BindingLinkage {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("BindingLinkage")
            .field("epoch", &self.session_epoch)
            .field("gen", &self.binding_generation)
            .finish_non_exhaustive()
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RegistrationReceipt {
    pub window_instance_id: String,
    pub document_generation: String,
    pub session_epoch: u64,
    pub binding_generation: u64,
    pub channel_id: u64,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CallerRequestMeta {
    pub document_tag: String,
    pub is_subframe: bool,
    pub capability_allowed: bool,
    pub has_extra_identity_fields: bool,
    pub claimed_auth_flag: bool,
}

#[derive(Clone, Eq, PartialEq)]
pub struct TrustedBinding {
    pub window_instance_id: String,
    pub document_generation: String,
    pub session_epoch: u64,
    pub binding_generation: u64,
    pub channel_id: u64,
    pub purpose: String,
    pub session: VerifiedSession,
    pub expires_at_mono: Duration,
    pub expires_at_unix_secs: u64,
}

impl fmt::Debug for TrustedBinding {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("TrustedBinding")
            .field("channel_id", &self.channel_id)
            .field("epoch", &self.session_epoch)
            .field("gen", &self.binding_generation)
            .finish_non_exhaustive()
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AdmittedWatch {
    pub watch_id: u64,
    pub window_instance_id: String,
    pub document_generation: String,
    pub session_epoch: u64,
    pub binding_generation: u64,
    pub channel_id: u64,
}

#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct TrustedOriginPolicy {
    pub exact_dev_loopback_origin: Option<String>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct ControlAck {
    pub accepted: bool,
    pub same_receipt: bool,
    pub acked_generation: u64,
}

pub trait Clock: Send + Sync {
    fn now_mono(&self) -> Option<Duration>;
    fn now_wall_unix(&self) -> Option<u64>;
}

pub trait CoreIdentityVerifier: Send + Sync {
    fn issue_reference(&self, req: &ReferenceRequest) -> Result<IssuedReference, E>;
    fn verify_current(&self, linkage: &BindingLinkage, rt_id: &str) -> Result<VerifiedSession, E>;
}

pub trait ControlChannelPort: Send + Sync {
    fn register_binding(&self, linkage: &BindingLinkage, pin: &LeafPin) -> Result<ControlAck, E>;
    fn revoke_binding(
        &self,
        linkage: &BindingLinkage,
        reason: RevocationReason,
    ) -> Result<ControlAck, E>;
}

pub struct SystemClock {
    origin: Instant,
}

impl Default for SystemClock {
    fn default() -> Self {
        Self {
            origin: Instant::now(),
        }
    }
}

impl Clock for SystemClock {
    fn now_mono(&self) -> Option<Duration> {
        Some(self.origin.elapsed())
    }

    fn now_wall_unix(&self) -> Option<u64> {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .ok()
            .map(|d| d.as_secs())
    }
}

pub fn is_valid_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= MAX_ID_BYTES
        && value.bytes().all(|b| (0x21..=0x7e).contains(&b))
}

pub fn next_positive_bigint(current: u64) -> Result<u64, E> {
    let next = current.checked_add(1).ok_or(E::Unauthenticated)?;
    if next == 0 || next > MAX_SIGNED_BIGINT {
        return Err(E::Unauthenticated);
    }
    Ok(next)
}

pub fn clock_now(clock: &Arc<dyn Clock>) -> Result<(Duration, u64), E> {
    match (clock.now_mono(), clock.now_wall_unix()) {
        (Some(mono), Some(wall)) if wall >= 60 => Ok((mono, wall)),
        _ => Err(E::Unavailable),
    }
}
