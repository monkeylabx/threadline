use std::collections::BTreeSet;

use serde_json::Value;

use super::json_scan::scan_json_object;
use super::projection::{validate_and_decode_raw, RawWrapper};
use super::*;

const BAD: AuthoredFieldError = AuthoredFieldError::MalformedWrapper;

#[derive(Default)]
struct OuterScan<'a> {
    seen_keys: BTreeSet<String>,
    seen: u8,
    any_legacy: bool,
    any_dev: bool,
    target: Option<&'a str>,
}

pub const fn check_protojson_wrapper_bound(byte_len: usize) -> Result<(), AuthoredFieldError> {
    if byte_len > MAX_PROTOJSON_WRAPPER_BYTES {
        return Err(AuthoredFieldError::PayloadTooLarge);
    }
    Ok(())
}

pub fn encode_protojson_wrapper(
    policy: ClientAuthoredPolicy,
    text: &InertAuthoredText,
) -> Result<String, AuthoredFieldError> {
    if !policy.admits_dev_authored() {
        return Err(AuthoredFieldError::UnsupportedProfile);
    }
    let b64 = encode_canonical_base64(text.as_utf8_bytes());
    let out = format!(
        r#"{{"profile_id":"{PROFILE_ID}","format_version":{FORMAT_VERSION},"kind":{},"opaque_payload":"{b64}"}}"#,
        text.slot().kind_id(),
    );
    check_protojson_wrapper_bound(out.len())?;
    Ok(out)
}

pub fn decode_protojson_wrapper(
    policy: ClientAuthoredPolicy,
    slot: AuthoredSlot,
    raw_json: &[u8],
) -> Result<DecodedAuthoredField, AuthoredFieldError> {
    check_protojson_wrapper_bound(raw_json.len())?;
    let src = std::str::from_utf8(raw_json).map_err(|_| BAD)?;
    let [p, v, k, b] = collect_inner_members(src)?;
    let profile_id: String = serde_json::from_str(p).map_err(|_| BAD)?;
    let format_version: u32 = serde_json::from_str(v).map_err(|_| BAD)?;
    let kind = parse_json_kind(k)?;
    let b64: String = serde_json::from_str(b).map_err(|_| BAD)?;
    let opaque_payload = decode_strict_base64(&b64)?;
    validate_and_decode_raw(
        policy,
        slot,
        RawWrapper {
            profile_id: &profile_id,
            format_version,
            kind,
            opaque_payload: &opaque_payload,
        },
    )
}

pub fn decode_outer_protojson_slot(
    policy: ClientAuthoredPolicy,
    slot: AuthoredSlot,
    outer_json: &[u8],
) -> Result<Option<DecodedAuthoredField>, AuthoredFieldError> {
    if outer_json.len() > MAX_PROTOJSON_WRAPPER_BYTES * 2 {
        return Err(AuthoredFieldError::PayloadTooLarge);
    }
    let src = std::str::from_utf8(outer_json).map_err(|_| BAD)?;
    let mut state = OuterScan::default();
    for (key, raw_val) in scan_json_object(src)? {
        record_outer_entry(&mut state, slot, &key, raw_val)?;
    }
    ensure_sibling_exclusivity(state.any_legacy, state.any_dev)?;
    if !policy.admits_dev_authored() {
        return Err(AuthoredFieldError::UnsupportedProfile);
    }
    match state.target {
        Some(raw) => decode_protojson_wrapper(policy, slot, raw.as_bytes()).map(Some),
        None if slot.allows_absence() => Ok(None),
        None => Err(AuthoredFieldError::MissingOrEmptyRequired),
    }
}

fn record_outer_entry<'a>(
    state: &mut OuterScan<'a>,
    slot: AuthoredSlot,
    key: &str,
    raw_val: &'a str,
) -> Result<(), AuthoredFieldError> {
    if !state.seen_keys.insert(key.to_owned()) {
        return Err(BAD);
    }
    let parsed: Value = serde_json::from_str(raw_val).map_err(|_| BAD)?;
    let Some((k_slot, is_dev)) = classify_outer_key(key) else {
        return Ok(());
    };
    let bit = 1u8 << (((k_slot as u8 - 1) * 2) + u8::from(is_dev));
    if state.seen & bit != 0 || parsed.is_null() {
        return Err(BAD);
    }
    state.seen |= bit;
    state.any_dev |= is_dev;
    state.any_legacy |= !is_dev;
    if is_dev && k_slot == slot {
        state.target = Some(raw_val);
    }
    Ok(())
}

fn collect_inner_members(src: &str) -> Result<[&str; 4], AuthoredFieldError> {
    let mut slots = [None; 4];
    for (key, raw_val) in scan_json_object(src)? {
        let idx = match key.as_str() {
            "profile_id" | "profileId" => 0,
            "format_version" | "formatVersion" => 1,
            "kind" => 2,
            "opaque_payload" | "opaquePayload" => 3,
            _ => return Err(BAD),
        };
        if slots[idx].replace(raw_val).is_some() || raw_val == "null" {
            return Err(BAD);
        }
    }
    let [Some(p), Some(v), Some(k), Some(b)] = slots else {
        return Err(BAD);
    };
    Ok([p, v, k, b])
}

fn parse_json_kind(raw: &str) -> Result<u32, AuthoredFieldError> {
    let value: Value = serde_json::from_str(raw).map_err(|_| BAD)?;
    if let Some(num) = value.as_u64() {
        return u32::try_from(num).map_err(|_| BAD);
    }
    match value.as_str() {
        Some("DEV_AUTHORED_FIELD_KIND_UNSPECIFIED") => Ok(0),
        Some("DEV_AUTHORED_FIELD_KIND_TASK_TITLE") => Ok(1),
        Some("DEV_AUTHORED_FIELD_KIND_TASK_GOAL") => Ok(2),
        Some("DEV_AUTHORED_FIELD_KIND_APPROVAL_JUSTIFICATION") => Ok(3),
        Some("DEV_AUTHORED_FIELD_KIND_APPROVAL_DECISION_NOTE") => Ok(4),
        _ => Err(BAD),
    }
}

fn classify_outer_key(key: &str) -> Option<(AuthoredSlot, bool)> {
    match key {
        "dev_title" | "devTitle" => Some((AuthoredSlot::TaskTitle, true)),
        "dev_goal" | "devGoal" => Some((AuthoredSlot::TaskGoal, true)),
        "dev_justification" | "devJustification" => {
            Some((AuthoredSlot::ApprovalJustification, true))
        }
        "dev_decision_note" | "devDecisionNote" => Some((AuthoredSlot::ApprovalDecisionNote, true)),
        "title" => Some((AuthoredSlot::TaskTitle, false)),
        "goal" => Some((AuthoredSlot::TaskGoal, false)),
        "justification" => Some((AuthoredSlot::ApprovalJustification, false)),
        "decision_note" | "decisionNote" => Some((AuthoredSlot::ApprovalDecisionNote, false)),
        _ => None,
    }
}
