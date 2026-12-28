//! Native per-window/document/Session caller registry and lifecycle fencing
//! (#349 §§3–6). Never holds its internal mutex across Core or Control I/O.

use rustls::{time_provider::TimeProvider, ClientConfig};
use std::{
    collections::{BTreeMap, BTreeSet},
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{Runtime, WebviewWindow};

use super::{
    caller::{attach_native_window, detach_native_window, NativeWindowSlot},
    commit::{
        commit_binding, dispatch_revoke, lock_registry, mint_random_id, server_san_uri,
        PendingCommit,
    },
    errors::{BindingError as E, LeafPin, RngSource, MAX_SERVER_KEY_TTL},
    leaf::{validate_leaf_pin, EphemeralLeaf, LeafRole},
    types::{
        clock_now, is_valid_id, next_positive_bigint, BindingLinkage, Clock, ControlChannelPort,
        CoreIdentityVerifier, RegistrationReceipt, RevocationReason, TrustedOriginPolicy,
        VerifiedSession, HEARTBEAT_LOSS_FENCE, MAX_LAUNCH_TOMBSTONES, MAX_LIVE_WINDOWS,
        ROTATE_BINDING_AFTER,
    },
};

#[derive(Clone, Debug)]
pub struct LaunchConfig {
    pub host_incarnation_id: String,
    pub agentd_incarnation_id: String,
    pub target_runtime_id: String,
    pub server_pin: LeafPin,
    pub server_key_expires_at_unix: u64,
    pub origin_policy: TrustedOriginPolicy,
}

pub(crate) struct WindowEntry {
    pub(crate) slot: NativeWindowSlot,
    pub(crate) linkage: BindingLinkage,
    pub(crate) channel_id: u64,
    pub(crate) _client_leaf: EphemeralLeaf,
    pub(crate) client_config: Arc<ClientConfig>,
    pub(crate) issued_at_mono: Duration,
    pub(crate) expires_at_mono: Duration,
    pub(crate) enabled: bool,
    pub(crate) active_watches: BTreeSet<u64>,
}

pub(crate) struct RegistryState {
    pub(crate) cfg: LaunchConfig,
    pub(crate) current_session_epoch: u64,
    pub(crate) next_channel_id: u64,
    pub(crate) next_watch_id: u64,
    pub(crate) server_key_deadline_mono: Duration,
    pub(crate) last_heartbeat_mono: Duration,
    pub(crate) control_alive: bool,
    pub(crate) fenced_all: bool,
    pub(crate) active: BTreeMap<String, WindowEntry>,
    pub(crate) tombstones: BTreeSet<String>,
}

impl RegistryState {
    pub(crate) fn check_liveness(&mut self, now_mono: Duration, now_wall: u64) -> Result<(), E> {
        if self.fenced_all || !self.control_alive {
            return Err(E::Unauthenticated);
        }
        let elapsed = now_mono
            .checked_sub(self.last_heartbeat_mono)
            .ok_or(E::Unavailable)?;
        if elapsed >= HEARTBEAT_LOSS_FENCE {
            self.fence_all_locked();
            return Err(E::Unauthenticated);
        }
        if now_mono >= self.server_key_deadline_mono
            || now_wall >= self.cfg.server_key_expires_at_unix
        {
            return Err(E::Unauthenticated);
        }
        Ok(())
    }

    pub(crate) fn fence_all_locked(&mut self) {
        self.fenced_all = true;
        self.control_alive = false;
        self.active.clear();
    }
}

pub struct NativeCallerRegistry {
    pub(crate) state: Mutex<RegistryState>,
    pub(crate) clock: Arc<dyn Clock>,
    pub(crate) time_provider: Arc<dyn TimeProvider>,
    pub(crate) rng: Arc<dyn RngSource>,
}

impl NativeCallerRegistry {
    pub fn new(
        cfg: LaunchConfig,
        clock: Arc<dyn Clock>,
        time_provider: Arc<dyn TimeProvider>,
        rng: Arc<dyn RngSource>,
    ) -> Result<Self, E> {
        let (now_mono, now_wall) = clock_now(&clock)?;
        let ids_ok = is_valid_id(&cfg.host_incarnation_id)
            && is_valid_id(&cfg.agentd_incarnation_id)
            && is_valid_id(&cfg.target_runtime_id);
        if !ids_ok {
            return Err(E::InvalidArgument);
        }
        let ttl = cfg
            .server_key_expires_at_unix
            .checked_sub(now_wall)
            .ok_or(E::Unauthenticated)?;
        if ttl == 0 || ttl > MAX_SERVER_KEY_TTL.as_secs() {
            return Err(E::Unauthenticated);
        }
        let uri = server_san_uri(&cfg.agentd_incarnation_id);
        validate_leaf_pin(&cfg.server_pin, LeafRole::Server, &uri, now_wall)?;
        let state = RegistryState {
            cfg,
            current_session_epoch: 1,
            next_channel_id: 0,
            next_watch_id: 0,
            server_key_deadline_mono: now_mono + Duration::from_secs(ttl),
            last_heartbeat_mono: now_mono,
            control_alive: true,
            fenced_all: false,
            active: BTreeMap::new(),
            tombstones: BTreeSet::new(),
        };
        Ok(Self {
            state: Mutex::new(state),
            clock,
            time_provider,
            rng,
        })
    }

    pub fn register_window<R: Runtime>(
        &self,
        window: &WebviewWindow<R>,
        session: VerifiedSession,
        verifier: &dyn CoreIdentityVerifier,
        control: &dyn ControlChannelPort,
    ) -> Result<RegistrationReceipt, E> {
        session.validate_complete()?;
        let (start_mono, start_wall) = clock_now(&self.clock)?;
        let (cfg, epoch) = {
            let mut st = lock_registry(self)?;
            st.check_liveness(start_mono, start_wall)?;
            if st.active.len() >= MAX_LIVE_WINDOWS || st.tombstones.len() >= MAX_LAUNCH_TOMBSTONES {
                return Err(E::ResourceExhausted);
            }
            (st.cfg.clone(), st.current_session_epoch)
        };
        let slot = attach_native_window(window, mint_random_id(self.rng.as_ref())?);
        let doc_gen = mint_random_id(self.rng.as_ref())?;
        let p = PendingCommit {
            slot: slot.clone(),
            doc_gen,
            epoch,
            binding_gen: 1,
            session,
            cfg,
        };
        let res = commit_binding(self, p, verifier, control);
        let kept = self
            .state
            .lock()
            .is_ok_and(|s| s.active.contains_key(slot.window_instance_id()));
        if res.is_err() && !kept {
            detach_native_window(window, &slot);
        }
        res
    }

    pub fn rotate_binding(
        &self,
        window_instance_id: &str,
        verifier: &dyn CoreIdentityVerifier,
        control: &dyn ControlChannelPort,
    ) -> Result<RegistrationReceipt, E> {
        let (now_mono, now_wall) = clock_now(&self.clock)?;
        let (pending, old_linkage) = {
            let mut st = lock_registry(self)?;
            st.check_liveness(now_mono, now_wall)?;
            let cur_gen = st
                .active
                .get(window_instance_id)
                .ok_or(E::Unauthenticated)?
                .linkage
                .binding_generation;
            let next_gen = next_positive_bigint(cur_gen).inspect_err(|_| st.fence_all_locked())?;
            if st.tombstones.len() >= MAX_LAUNCH_TOMBSTONES {
                return Err(E::ResourceExhausted);
            }
            let old = st
                .active
                .remove(window_instance_id)
                .ok_or(E::Unauthenticated)?;
            let p = PendingCommit {
                slot: old.slot,
                doc_gen: old.linkage.document_generation.clone(),
                epoch: old.linkage.session_epoch,
                binding_gen: next_gen,
                session: old.linkage.session.clone(),
                cfg: st.cfg.clone(),
            };
            (p, old.linkage)
        };
        dispatch_revoke(self, &old_linkage, RevocationReason::KeyRotation, control)?;
        commit_binding(self, pending, verifier, control)
    }

    pub fn fence_window<R: Runtime>(
        &self,
        window: Option<&WebviewWindow<R>>,
        window_instance_id: &str,
        reason: RevocationReason,
        control: &dyn ControlChannelPort,
    ) -> Result<(), E> {
        let Some(entry) = lock_registry(self)?.active.remove(window_instance_id) else {
            return Ok(());
        };
        if let Some(win) = window {
            detach_native_window(win, &entry.slot);
        }
        dispatch_revoke(self, &entry.linkage, reason, control)
    }

    pub fn fence_session_reauth(&self, control: &dyn ControlChannelPort) -> Result<u64, E> {
        let (new_epoch, drained) = {
            let mut st = lock_registry(self)?;
            let next = next_positive_bigint(st.current_session_epoch)
                .inspect_err(|_| st.fence_all_locked())?;
            st.current_session_epoch = next;
            (
                next,
                std::mem::take(&mut st.active)
                    .into_values()
                    .collect::<Vec<_>>(),
            )
        };
        for entry in drained {
            dispatch_revoke(
                self,
                &entry.linkage,
                RevocationReason::SessionReauthenticated,
                control,
            )?;
        }
        Ok(new_epoch)
    }

    pub fn fence_all(&self) {
        if let Ok(mut st) = self.state.lock() {
            st.fence_all_locked();
        }
    }

    pub fn record_heartbeat(&self) -> Result<(), E> {
        let (now_mono, now_wall) = clock_now(&self.clock)?;
        let mut st = lock_registry(self)?;
        st.check_liveness(now_mono, now_wall)?;
        st.last_heartbeat_mono = now_mono;
        Ok(())
    }

    pub fn needs_rotation(&self, window_instance_id: &str) -> Result<bool, E> {
        let (now_mono, now_wall) = clock_now(&self.clock)?;
        let mut st = lock_registry(self)?;
        st.check_liveness(now_mono, now_wall)?;
        let entry = st
            .active
            .get(window_instance_id)
            .ok_or(E::Unauthenticated)?;
        Ok(now_mono.saturating_sub(entry.issued_at_mono) >= ROTATE_BINDING_AFTER)
    }

    pub fn client_tls_config(&self, window_instance_id: &str) -> Result<Arc<ClientConfig>, E> {
        let (now_mono, now_wall) = clock_now(&self.clock)?;
        let mut st = lock_registry(self)?;
        st.check_liveness(now_mono, now_wall)?;
        let entry = st
            .active
            .get(window_instance_id)
            .ok_or(E::Unauthenticated)?;
        if !entry.enabled
            || now_mono >= entry.expires_at_mono
            || now_wall >= entry.linkage.expires_at_unix_secs
        {
            return Err(E::Unauthenticated);
        }
        Ok(Arc::clone(&entry.client_config))
    }
}
