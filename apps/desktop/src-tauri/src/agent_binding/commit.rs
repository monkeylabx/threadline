//! Lock-free Core reference issuance, client leaf minting, control ACK, and
//! bounded revocation helpers for `NativeCallerRegistry` (#349 §§3, 6).

use base64::Engine as _;
use std::{
    collections::BTreeSet,
    sync::{Arc, MutexGuard},
    time::Duration,
};

use super::{
    caller::NativeWindowSlot,
    errors::{BindingError as E, LeafPin, RngSource, MAX_BINDING_TTL},
    leaf::{mint_ephemeral_leaf, LeafRole},
    registry::{LaunchConfig, NativeCallerRegistry, RegistryState, WindowEntry},
    tls::build_pinned_client_config,
    types::{
        clock_now, is_valid_id, next_positive_bigint, BindingLinkage, ControlChannelPort,
        CoreIdentityVerifier, IssuedReference, ReferenceRequest, RegistrationReceipt,
        RevocationReason, VerifiedSession, MAX_LAUNCH_TOMBSTONES, MAX_LIVE_WINDOWS,
        OPERATION_DEADLINE, PURPOSE_AGENTD_LOCAL, REVOKE_ACK_DEADLINE,
    },
};

pub(crate) struct PendingCommit {
    pub(crate) slot: NativeWindowSlot,
    pub(crate) doc_gen: String,
    pub(crate) epoch: u64,
    pub(crate) binding_gen: u64,
    pub(crate) session: VerifiedSession,
    pub(crate) cfg: LaunchConfig,
}

pub(crate) fn lock_registry(
    reg: &NativeCallerRegistry,
) -> Result<MutexGuard<'_, RegistryState>, E> {
    reg.state.lock().map_err(|_| E::Unavailable)
}

pub(crate) fn mint_random_id(rng: &dyn RngSource) -> Result<String, E> {
    let mut raw = [0u8; 32];
    rng.fill_bytes(&mut raw)?;
    Ok(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(raw))
}

pub(crate) fn server_san_uri(agentd_incarnation_id: &str) -> String {
    format!("urn:threadline:local-ipc:server:{agentd_incarnation_id}")
}

pub(crate) fn dispatch_revoke(
    reg: &NativeCallerRegistry,
    linkage: &BindingLinkage,
    reason: RevocationReason,
    control: &dyn ControlChannelPort,
) -> Result<(), E> {
    let (start_mono, _) = clock_now(&reg.clock)?;
    let res = control.revoke_binding(linkage, reason);
    let (end_mono, _) = clock_now(&reg.clock).unwrap_or((start_mono + REVOKE_ACK_DEADLINE, 0));
    let timed_out = end_mono.saturating_sub(start_mono) >= REVOKE_ACK_DEADLINE;
    match res {
        Ok(ack) if ack.accepted && !timed_out => Ok(()),
        _ => {
            reg.fence_all();
            Err(E::Unavailable)
        }
    }
}

pub(crate) fn commit_binding(
    reg: &NativeCallerRegistry,
    p: PendingCommit,
    verifier: &dyn CoreIdentityVerifier,
    control: &dyn ControlChannelPort,
) -> Result<RegistrationReceipt, E> {
    let (issued, post_mono, post_wall, ttl) = request_and_validate_ref(reg, &p, verifier)?;
    let (entry, linkage, client_pin) =
        build_window_entry(reg, p, issued, (post_mono, post_wall, ttl))?;
    let channel_id = insert_disabled(reg, entry)?;
    acknowledge_registration(reg, &linkage, &client_pin, channel_id, control)
}

fn request_and_validate_ref(
    reg: &NativeCallerRegistry,
    p: &PendingCommit,
    verifier: &dyn CoreIdentityVerifier,
) -> Result<(IssuedReference, Duration, u64, u64), E> {
    let (start_mono, start_wall) = clock_now(&reg.clock)?;
    let req = ReferenceRequest {
        operation_id: mint_random_id(reg.rng.as_ref())?,
        target_runtime_id: p.cfg.target_runtime_id.clone(),
        host_incarnation_id: p.cfg.host_incarnation_id.clone(),
        agentd_incarnation_id: p.cfg.agentd_incarnation_id.clone(),
        window_instance_id: p.slot.window_instance_id().to_owned(),
        document_generation: p.doc_gen.clone(),
        session_epoch: p.epoch,
        binding_generation: p.binding_gen,
        session: p.session.clone(),
        requested_expires_at_unix_secs: start_wall + MAX_BINDING_TTL.as_secs(),
    };
    let issued = verifier.issue_reference(&req)?;
    let (post_mono, post_wall) = clock_now(&reg.clock)?;
    if post_mono.saturating_sub(start_mono) >= OPERATION_DEADLINE {
        return Err(E::Unavailable);
    }
    let ttl = validate_issued(&issued, &p.session, post_wall)?;
    Ok((issued, post_mono, post_wall, ttl))
}

fn build_window_entry(
    reg: &NativeCallerRegistry,
    p: PendingCommit,
    issued: IssuedReference,
    timing: (Duration, u64, u64),
) -> Result<(WindowEntry, BindingLinkage, LeafPin), E> {
    let (post_mono, post_wall, ttl) = timing;
    let win_id = p.slot.window_instance_id().to_owned();
    let cli_uri = format!(
        "urn:threadline:local-ipc:binding:{}:{win_id}:{}",
        p.cfg.host_incarnation_id, p.binding_gen
    );
    let leaf = mint_ephemeral_leaf(
        LeafRole::Client,
        &cli_uri,
        post_wall,
        post_wall + ttl,
        reg.rng.as_ref(),
    )?;
    let srv_uri = server_san_uri(&p.cfg.agentd_incarnation_id);
    let tls_cfg = build_pinned_client_config(
        &p.cfg.server_pin,
        &srv_uri,
        &leaf,
        Arc::clone(&reg.time_provider),
    )?;
    let linkage = BindingLinkage {
        binding_id: mint_random_id(reg.rng.as_ref())?,
        window_instance_id: win_id,
        document_generation: p.doc_gen,
        session_epoch: p.epoch,
        binding_generation: p.binding_gen,
        caller_reference: issued.caller_reference,
        purpose: issued.purpose,
        session: p.session,
        expires_at_unix_secs: post_wall + ttl,
    };
    let pin = leaf.pin.clone();
    let entry = WindowEntry {
        slot: p.slot,
        linkage: linkage.clone(),
        channel_id: 0,
        _client_leaf: leaf,
        client_config: tls_cfg,
        issued_at_mono: post_mono,
        expires_at_mono: post_mono + Duration::from_secs(ttl),
        enabled: false,
        active_watches: BTreeSet::new(),
    };
    Ok((entry, linkage, pin))
}

fn insert_disabled(reg: &NativeCallerRegistry, mut entry: WindowEntry) -> Result<u64, E> {
    let mut st = lock_registry(reg)?;
    if st.fenced_all || !st.control_alive || st.current_session_epoch != entry.linkage.session_epoch
    {
        return Err(E::Unauthenticated);
    }
    if st.active.len() >= MAX_LIVE_WINDOWS || st.tombstones.len() >= MAX_LAUNCH_TOMBSTONES {
        return Err(E::ResourceExhausted);
    }
    let channel_id = next_positive_bigint(st.next_channel_id)?;
    st.next_channel_id = channel_id;
    entry.channel_id = channel_id;
    st.tombstones.insert(entry.linkage.binding_id.clone());
    st.active
        .insert(entry.linkage.window_instance_id.clone(), entry);
    Ok(channel_id)
}

fn acknowledge_registration(
    reg: &NativeCallerRegistry,
    linkage: &BindingLinkage,
    client_pin: &LeafPin,
    channel_id: u64,
    control: &dyn ControlChannelPort,
) -> Result<RegistrationReceipt, E> {
    let (ctrl_start, _) = clock_now(&reg.clock)?;
    let ack = match control.register_binding(linkage, client_pin) {
        Ok(a) => a,
        Err(E::AlreadyExists) => {
            reg.fence_all();
            return Err(E::AlreadyExists);
        }
        Err(err) => return Err(err),
    };
    let (ctrl_end, _) = clock_now(&reg.clock)?;
    if ctrl_end.saturating_sub(ctrl_start) >= OPERATION_DEADLINE
        || !ack.accepted
        || ack.acked_generation != linkage.binding_generation
    {
        return Err(E::Unauthenticated);
    }
    let mut st = lock_registry(reg)?;
    let (fenced, cur_epoch) = (st.fenced_all, st.current_session_epoch);
    let entry = st
        .active
        .get_mut(&linkage.window_instance_id)
        .ok_or(E::Unauthenticated)?;
    if fenced
        || entry.linkage.binding_generation != linkage.binding_generation
        || entry.linkage.session_epoch != cur_epoch
    {
        return Err(E::Unauthenticated);
    }
    entry.enabled = true;
    Ok(RegistrationReceipt {
        window_instance_id: linkage.window_instance_id.clone(),
        document_generation: linkage.document_generation.clone(),
        session_epoch: linkage.session_epoch,
        binding_generation: linkage.binding_generation,
        channel_id,
    })
}

fn validate_issued(
    issued: &IssuedReference,
    expected: &VerifiedSession,
    now_wall: u64,
) -> Result<u64, E> {
    issued.session.validate_complete()?;
    if !is_valid_id(&issued.caller_reference) || issued.purpose != PURPOSE_AGENTD_LOCAL {
        return Err(E::Unauthenticated);
    }
    if issued.session.tenant_id != expected.tenant_id {
        return Err(E::TenantMismatch);
    }
    if issued.session.actor_id != expected.actor_id
        || issued.session.device_id != expected.device_id
        || issued.session.session_id != expected.session_id
    {
        return Err(E::Unauthenticated);
    }
    let exp = issued
        .expires_at_unix_secs
        .min(issued.session.expires_at_unix_secs)
        .min(expected.expires_at_unix_secs);
    let rem = exp.checked_sub(now_wall).ok_or(E::Unauthenticated)?;
    if rem == 0 {
        return Err(E::Unauthenticated);
    }
    Ok(rem.min(MAX_BINDING_TTL.as_secs()))
}
