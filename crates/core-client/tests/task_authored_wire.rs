use std::path::PathBuf;
use std::{fmt, fs};

use serde_json::Value;
use threadline_client_proto::threadline::r#type::v1::{EncryptedField, ErrorCode};
use threadline_core_client::task_authored::*;
use threadline_core_client::ConnectCode;
use AuthoredFieldError::*;
use AuthoredSlot::*;

fn fixture_json(name: &str) -> Value {
    let p = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../test/fixtures/proto/slice-a-authored-fields")
        .join(name);
    serde_json::from_str(&fs::read_to_string(p).unwrap()).unwrap()
}

fn decode_hex(hex: &str) -> Vec<u8> {
    assert!(hex.len().is_multiple_of(2));
    (0..hex.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap())
        .collect()
}

fn encode_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn raw_wire(profile: &str, ver: u32, kind: u32, payload: &[u8]) -> Vec<u8> {
    let mut out = vec![0x0a, profile.len() as u8];
    out.extend_from_slice(profile.as_bytes());
    out.extend_from_slice(&[0x10, ver as u8, 0x18, kind as u8, 0x22]);
    let mut len = payload.len();
    while len >= 0x80 {
        out.push(((len & 0x7f) as u8) | 0x80);
        len >>= 7;
    }
    out.push(len as u8);
    out.extend_from_slice(payload);
    out
}

fn assert_outcome<T: fmt::Debug>(
    res: Result<T, AuthoredFieldError>,
    expect: &Value,
    id: &str,
) -> Option<T> {
    let status = expect["status"].as_str().unwrap();
    if status == "OK" {
        return Some(res.unwrap_or_else(|e| panic!("{id}: {e:?}")));
    }
    let err = res.expect_err(id);
    let st = match err.connect_code() {
        ConnectCode::InvalidArgument => "INVALID_ARGUMENT",
        ConnectCode::FailedPrecondition => "FAILED_PRECONDITION",
        ConnectCode::ResourceExhausted => "RESOURCE_EXHAUSTED",
        other => panic!("{id}: {other:?}"),
    };
    let code = err.error_code().map(|c| match c {
        ErrorCode::CryptoProfileUnsupported => "CRYPTO_PROFILE_UNSUPPORTED",
        ErrorCode::EnvelopeVersionUnsupported => "ENVELOPE_VERSION_UNSUPPORTED",
        ErrorCode::PayloadTooLarge => "PAYLOAD_TOO_LARGE",
        other => panic!("{id}: {other:?}"),
    });
    assert_eq!((st, code), (status, expect["code"].as_str()), "{id}");
    None
}

#[test]
fn golden_encoding_vectors_round_trip_all_transports_and_utf16() {
    let (doc, dev) = (
        fixture_json("encoding-vectors.json"),
        ClientAuthoredPolicy::dedicated_dev(),
    );
    assert_eq!(doc["profileId"].as_str(), Some(PROFILE_ID));
    assert_eq!(
        doc["authoredFormatVersion"].as_u64(),
        Some(u64::from(FORMAT_VERSION))
    );
    assert_eq!(
        doc["domainHex"].as_str(),
        Some(encode_hex(SUBPROJECTION_DOMAIN).as_str())
    );
    for vec in doc["vectors"].as_array().unwrap() {
        let slot = AuthoredSlot::from_u32(vec["slot"].as_u64().unwrap() as u32).unwrap();
        let proj = vec["projectionHex"].as_str().unwrap();
        if !vec["present"].as_bool().unwrap() {
            assert_eq!(
                encode_hex(project_absent_slot(slot).unwrap().as_bytes()),
                proj
            );
            assert_eq!(decode_outer_protojson_slot(dev, slot, b"{}"), Ok(None));
            continue;
        }
        let s = vec["text"].as_str().unwrap();
        let raw = decode_hex(vec["payloadHex"].as_str().unwrap());
        let u16s: Vec<u16> = s.encode_utf16().collect();
        let t = InertAuthoredText::from_utf8_bytes(slot, &raw).unwrap();
        assert_eq!(t, InertAuthoredText::from_str_strict(slot, s).unwrap());
        assert_eq!(t, InertAuthoredText::from_utf16_units(slot, &u16s).unwrap());
        assert_eq!(t.byte_len(), vec["payloadBytes"].as_u64().unwrap() as usize);
        assert_eq!(
            encode_canonical_base64(&raw),
            vec["payloadBase64"].as_str().unwrap()
        );
        let bin =
            decode_binary_wrapper(dev, slot, &encode_binary_wrapper(dev, &t).unwrap()).unwrap();
        let js_str = encode_protojson_wrapper(dev, &t).unwrap();
        let js = decode_protojson_wrapper(dev, slot, js_str.as_bytes()).unwrap();
        assert_eq!(bin.text.as_utf8_bytes(), raw.as_slice());
        assert_eq!(js.text.as_utf8_bytes(), raw.as_slice());
        assert_eq!(encode_hex(bin.subprojection.as_bytes()), proj);
        assert_eq!(encode_hex(js.subprojection.as_bytes()), proj);
    }
}

#[test]
fn wire_vectors_binary_cases_match_contract_outcomes() {
    let wire = fixture_json("wire-vectors.json");
    for item in wire["binaryCases"].as_array().unwrap() {
        let id = item["id"].as_str().unwrap();
        let slot = AuthoredSlot::from_u32(item["slot"].as_u64().unwrap() as u32).unwrap();
        if item["boundOnly"].as_bool() == Some(true) {
            let n = item["rawBytes"].as_u64().unwrap() as usize;
            assert_outcome(check_binary_wrapper_bound(n), &item["expect"], id);
            continue;
        }
        let ctx = &item["ctx"];
        let pol = ClientAuthoredPolicy {
            deployment_class: if ctx["deploymentClass"] == "production" {
                DeploymentClass::Production
            } else {
                DeploymentClass::DedicatedDev
            },
            mode: if ctx["policyMode"] == "encrypted-only" {
                AuthoredMode::EncryptedOnly
            } else {
                AuthoredMode::DevAuthored
            },
            dev_enabled: ctx["devEnabled"].as_bool().unwrap_or(true),
        };
        let bytes = item["hex"].as_str().map(decode_hex).unwrap_or_else(|| {
            let w = &item["buildWrapper"];
            let fill = decode_hex(w["repeatHex"].as_str().unwrap_or("61"))
                .repeat(w["count"].as_u64().unwrap() as usize);
            raw_wire(
                w["profileId"].as_str().unwrap(),
                w["formatVersion"].as_u64().unwrap() as u32,
                w["kind"].as_u64().unwrap() as u32,
                &fill,
            )
        });
        let dec = assert_outcome(
            decode_binary_wrapper(pol, slot, &bytes),
            &item["expect"],
            id,
        );
        if let (Some(d), Some(p)) = (dec, item["expect"]["projectionHex"].as_str()) {
            assert_eq!(encode_hex(d.subprojection.as_bytes()), p, "{id}");
        }
    }
}

#[test]
fn wire_vectors_protojson_cases_match_contract_outcomes() {
    let (wire, dev) = (
        fixture_json("wire-vectors.json"),
        ClientAuthoredPolicy::dedicated_dev(),
    );
    for item in wire["jsonCases"].as_array().unwrap() {
        let id = item["id"].as_str().unwrap();
        let slot = AuthoredSlot::from_u32(item["slot"].as_u64().unwrap() as u32).unwrap();
        if item["boundOnly"].as_bool() == Some(true) {
            let n = item["totalBytes"].as_u64().unwrap() as usize;
            assert_outcome(check_protojson_wrapper_bound(n), &item["expect"], id);
            continue;
        }
        let raw = item["json"].as_str().map(|s| s.as_bytes().to_vec()).unwrap_or_else(|| {
            let tot = item["totalBytes"].as_u64().unwrap() as usize;
            let b = format!(r#"{{"profile_id":"{PROFILE_ID}","format_version":1,"kind":2,"opaque_payload":"Z28=""#);
            format!("{b}{}}}", " ".repeat(tot - b.len() - 1)).into_bytes()
        });
        if item["outer"].as_bool() == Some(true) {
            assert_outcome(
                decode_outer_protojson_slot(dev, slot, &raw),
                &item["expect"],
                id,
            );
            continue;
        }
        let Some(d) = assert_outcome(
            decode_protojson_wrapper(dev, slot, &raw),
            &item["expect"],
            id,
        ) else {
            continue;
        };
        if let Some(p) = item["expect"]["payloadHex"].as_str() {
            assert_eq!(encode_hex(d.text.as_utf8_bytes()), p, "{id}");
        }
        if let Some(c) = item["expect"]["canonicalBase64"].as_str() {
            assert_eq!(encode_canonical_base64(d.text.as_utf8_bytes()), c, "{id}");
        }
    }
}

#[test]
fn wire_vectors_pairing_and_strict_b64_edge_cases_match() {
    let (wire, dev) = (
        fixture_json("wire-vectors.json"),
        ClientAuthoredPolicy::dedicated_dev(),
    );
    let t = InertAuthoredText::from_str_strict(TaskTitle, "Task").unwrap();
    let (title, leg_f) = (
        encode_binary_wrapper(dev, &t).unwrap(),
        EncryptedField::default(),
    );
    for item in wire["pairingCases"].as_array().unwrap() {
        let leg = item["legacyPresent"].as_bool().unwrap()
            || item["titleRep"].as_str() == Some("encrypted");
        let dv = item["devPresent"].as_bool().unwrap();
        let res = ensure_sibling_exclusivity(leg, dv).and_then(|()| {
            decode_binary_slot(dev, TaskTitle, leg.then_some(&leg_f), dv.then_some(&title))
        });
        assert_outcome(res, &item["expect"], item["id"].as_str().unwrap());
    }
    for b in ["AB==", "AAB=", "8J+/vx==", "====", "=", "=="] {
        assert_eq!(decode_strict_base64(b), Err(MalformedWrapper));
    }
    for bad in [
        r#"{"devDecisionNote":null}"#,
        r#"{"decision_note":{},"dev_decision_note":{"profile_id":"tl-slice-a-dev-authored","format_version":1,"kind":4,"opaque_payload":""}}"#,
        r#"{"title":{},"dev_goal":{"profile_id":"tl-slice-a-dev-authored","format_version":1,"kind":2,"opaque_payload":"Z28="}}"#,
        r#"{"dev_decision_note":{"profile_id":"tl-slice-a-dev-authored","format_version":1,"kind":4,"opaque_payload":"",}}"#,
        r#"{"task_id":"a","task_id":"b","dev_decision_note":{"profile_id":"tl-slice-a-dev-authored","format_version":1,"kind":4,"opaque_payload":""}}"#,
    ] {
        assert!(decode_outer_protojson_slot(dev, ApprovalDecisionNote, bad.as_bytes()).is_err());
    }
    assert_eq!(
        decode_outer_protojson_slot(ClientAuthoredPolicy::default(), ApprovalDecisionNote, b"{}"),
        Err(UnsupportedProfile)
    );
}
