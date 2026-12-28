//! Injected-caller admission gate and post-I/O / per-frame generation rechecks
//! (#349 §§4–5, #377). Never holds the registry lock across Core verification.

use std::{sync::Arc, time::Duration};

use super::{
    caller::{verify_trusted_origin, NativeCallerHandle},
    commit::lock_registry,
    errors::BindingError as E,
    registry::{NativeCallerRegistry, WindowEntry},
    types::{
        clock_now, is_valid_id, next_positive_bigint, AdmittedWatch, BindingLinkage,
        CallerRequestMeta, CoreIdentityVerifier, TrustedBinding, VerifiedSession,
        MAX_WATCHES_PER_WINDOW, OPERATION_DEADLINE, PURPOSE_AGENTD_LOCAL,
    },
};

#[derive(Clone, Copy)]
struct EntryExpectation<'a> {
    doc_gen: &'a str,
    epoch: u64,
    binding_gen: u64,
    channel_id: u64,
    session_id: Option<&'a str>,
    watch_id: Option<u64>,
}

pub struct CallerGate {
    registry: Arc<NativeCallerRegistry>,
    verifier: Arc<dyn CoreIdentityVerifier>,
}

impl CallerGate {
    pub fn new(
        registry: Arc<NativeCallerRegistry>,
        verifier: Arc<dyn CoreIdentityVerifier>,
    ) -> Self {
        Self { registry, verifier }
    }

    pub fn admit_call(
        &self,
        caller: &dyn NativeCallerHandle,
        meta: &CallerRequestMeta,
    ) -> Result<TrustedBinding, E> {
        validate_caller_meta(meta)?;
        let url = caller.current_url()?;
        let (linkage, channel_id, rt_id) =
            self.snapshot_for_caller(caller, &url, &meta.document_tag)?;
        let verified = self.verify_current_with_deadline(&linkage, &rt_id)?;
        let exp = EntryExpectation {
            doc_gen: &linkage.document_generation,
            epoch: linkage.session_epoch,
            binding_gen: linkage.binding_generation,
            channel_id,
            session_id: Some(&linkage.session.session_id),
            watch_id: None,
        };
        self.recheck_and_build(&linkage.window_instance_id, exp, verified)
    }

    pub fn recheck_async_result(&self, binding: &TrustedBinding) -> Result<(), E> {
        let (now_mono, now_wall) = clock_now(&self.registry.clock)?;
        let mut st = lock_registry(&self.registry)?;
        st.check_liveness(now_mono, now_wall)?;
        let entry = st
            .active
            .get(&binding.window_instance_id)
            .ok_or(E::Unauthenticated)?;
        verify_entry_live(
            entry,
            st.current_session_epoch,
            expect_binding(binding),
            (now_mono, now_wall),
        )
    }

    pub fn open_watch(
        &self,
        caller: &dyn NativeCallerHandle,
        meta: &CallerRequestMeta,
    ) -> Result<AdmittedWatch, E> {
        let binding = self.admit_call(caller, meta)?;
        let (now_mono, now_wall) = clock_now(&self.registry.clock)?;
        let mut st = lock_registry(&self.registry)?;
        st.check_liveness(now_mono, now_wall)?;
        let cur_epoch = st.current_session_epoch;
        let watch_id = next_positive_bigint(st.next_watch_id)?;
        let entry = st
            .active
            .get_mut(&binding.window_instance_id)
            .ok_or(E::Unauthenticated)?;
        verify_entry_live(
            entry,
            cur_epoch,
            expect_binding(&binding),
            (now_mono, now_wall),
        )?;
        if entry.active_watches.len() >= MAX_WATCHES_PER_WINDOW {
            return Err(E::ResourceExhausted);
        }
        entry.active_watches.insert(watch_id);
        st.next_watch_id = watch_id;
        Ok(AdmittedWatch {
            watch_id,
            window_instance_id: binding.window_instance_id,
            document_generation: binding.document_generation,
            session_epoch: binding.session_epoch,
            binding_generation: binding.binding_generation,
            channel_id: binding.channel_id,
        })
    }

    pub fn recheck_watch_frame(&self, watch: &AdmittedWatch) -> Result<TrustedBinding, E> {
        let exp = EntryExpectation {
            doc_gen: &watch.document_generation,
            epoch: watch.session_epoch,
            binding_gen: watch.binding_generation,
            channel_id: watch.channel_id,
            session_id: None,
            watch_id: Some(watch.watch_id),
        };
        let (linkage, rt_id) = {
            let (now_mono, now_wall) = clock_now(&self.registry.clock)?;
            let mut st = lock_registry(&self.registry)?;
            st.check_liveness(now_mono, now_wall)?;
            let entry = st
                .active
                .get(&watch.window_instance_id)
                .ok_or(E::Unauthenticated)?;
            verify_entry_live(entry, st.current_session_epoch, exp, (now_mono, now_wall))?;
            (entry.linkage.clone(), st.cfg.target_runtime_id.clone())
        };
        let verified = self.verify_current_with_deadline(&linkage, &rt_id)?;
        self.recheck_and_build(&watch.window_instance_id, exp, verified)
    }

    pub fn close_watch(&self, watch: &AdmittedWatch) {
        if let Ok(mut st) = self.registry.state.lock() {
            if let Some(entry) = st.active.get_mut(&watch.window_instance_id) {
                entry.active_watches.remove(&watch.watch_id);
            }
        }
    }

    fn snapshot_for_caller(
        &self,
        caller: &dyn NativeCallerHandle,
        url: &str,
        doc_tag: &str,
    ) -> Result<(BindingLinkage, u64, String), E> {
        let (now_mono, now_wall) = clock_now(&self.registry.clock)?;
        let mut st = lock_registry(&self.registry)?;
        verify_trusted_origin(url, &st.cfg.origin_policy)?;
        st.check_liveness(now_mono, now_wall)?;
        let entry = st
            .active
            .values()
            .find(|e| caller.matches_slot(&e.slot))
            .ok_or(E::PermissionDenied)?;
        if !entry.enabled
            || now_mono >= entry.expires_at_mono
            || now_wall >= entry.linkage.expires_at_unix_secs
        {
            return Err(E::Unauthenticated);
        }
        if entry.linkage.document_generation != doc_tag
            || entry.linkage.session_epoch != st.current_session_epoch
        {
            return Err(E::PermissionDenied);
        }
        entry.linkage.session.validate_complete()?;
        Ok((
            entry.linkage.clone(),
            entry.channel_id,
            st.cfg.target_runtime_id.clone(),
        ))
    }

    fn verify_current_with_deadline(
        &self,
        linkage: &BindingLinkage,
        rt_id: &str,
    ) -> Result<VerifiedSession, E> {
        let (start_mono, _) = clock_now(&self.registry.clock)?;
        let verified = self.verifier.verify_current(linkage, rt_id)?;
        let (end_mono, now_wall) = clock_now(&self.registry.clock)?;
        if end_mono.saturating_sub(start_mono) >= OPERATION_DEADLINE {
            return Err(E::Unavailable);
        }
        verified.validate_complete()?;
        if now_wall >= verified.expires_at_unix_secs || linkage.purpose != PURPOSE_AGENTD_LOCAL {
            return Err(E::Unauthenticated);
        }
        if verified.tenant_id != linkage.session.tenant_id {
            return Err(E::TenantMismatch);
        }
        let same = verified.actor_id == linkage.session.actor_id
            && verified.device_id == linkage.session.device_id
            && verified.session_id == linkage.session.session_id;
        if !same {
            return Err(E::PermissionDenied);
        }
        Ok(verified)
    }

    fn recheck_and_build(
        &self,
        win_id: &str,
        exp: EntryExpectation<'_>,
        verified: VerifiedSession,
    ) -> Result<TrustedBinding, E> {
        let (now_mono, now_wall) = clock_now(&self.registry.clock)?;
        let mut st = lock_registry(&self.registry)?;
        st.check_liveness(now_mono, now_wall)?;
        let entry = st.active.get(win_id).ok_or(E::Unauthenticated)?;
        verify_entry_live(entry, st.current_session_epoch, exp, (now_mono, now_wall))?;
        if now_wall >= verified.expires_at_unix_secs {
            return Err(E::Unauthenticated);
        }
        Ok(TrustedBinding {
            window_instance_id: entry.linkage.window_instance_id.clone(),
            document_generation: entry.linkage.document_generation.clone(),
            session_epoch: entry.linkage.session_epoch,
            binding_generation: entry.linkage.binding_generation,
            channel_id: entry.channel_id,
            purpose: entry.linkage.purpose.clone(),
            session: verified,
            expires_at_mono: entry.expires_at_mono,
            expires_at_unix_secs: entry.linkage.expires_at_unix_secs,
        })
    }
}

fn expect_binding(b: &TrustedBinding) -> EntryExpectation<'_> {
    EntryExpectation {
        doc_gen: &b.document_generation,
        epoch: b.session_epoch,
        binding_gen: b.binding_generation,
        channel_id: b.channel_id,
        session_id: Some(&b.session.session_id),
        watch_id: None,
    }
}

fn validate_caller_meta(meta: &CallerRequestMeta) -> Result<(), E> {
    if meta.has_extra_identity_fields || meta.claimed_auth_flag {
        return Err(E::InvalidArgument);
    }
    if meta.is_subframe || !meta.capability_allowed || !is_valid_id(&meta.document_tag) {
        return Err(E::PermissionDenied);
    }
    Ok(())
}

fn verify_entry_live(
    entry: &WindowEntry,
    cur_epoch: u64,
    exp: EntryExpectation<'_>,
    now: (Duration, u64),
) -> Result<(), E> {
    if !entry.enabled
        || now.0 >= entry.expires_at_mono
        || now.1 >= entry.linkage.expires_at_unix_secs
    {
        return Err(E::Unauthenticated);
    }
    let watch_ok = exp
        .watch_id
        .is_none_or(|id| entry.active_watches.contains(&id));
    let sess_ok = exp
        .session_id
        .is_none_or(|s| entry.linkage.session.session_id == s);
    let actual = (
        entry.channel_id,
        entry.linkage.document_generation.as_str(),
        entry.linkage.binding_generation,
        entry.linkage.session_epoch,
    );
    let expected = (exp.channel_id, exp.doc_gen, exp.binding_gen, exp.epoch);
    if watch_ok && sess_ok && actual == expected && exp.epoch == cur_epoch {
        Ok(())
    } else {
        Err(E::PermissionDenied)
    }
}
