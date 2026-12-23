use std::collections::BTreeMap;

use serde_json::Value;
use threadline_client_proto::threadline::r#type::v1::{EncryptedField, ErrorCode};
use threadline_core_client::task_authored::*;
use threadline_core_client::ConnectCode;
use AuthoredFieldError::*;
use AuthoredSlot::*;

fn scenarios_by_id() -> BTreeMap<String, Value> {
    let raw = include_str!("../../../test/fixtures/proto/slice-a-authored-fields/scenarios.json");
    let doc: Value = serde_json::from_str(raw).unwrap();
    doc["cases"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| (r["id"].as_str().unwrap().to_owned(), r.clone()))
        .collect()
}

fn encode_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn decode_hex(hex: &str) -> Vec<u8> {
    (0..hex.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&hex[i..i + 2], 16).unwrap())
        .collect()
}

fn wrap_opaque_binary(slot: AuthoredSlot, payload: &[u8], reverse_tags: bool) -> Vec<u8> {
    let t1 = [&[0x0a, PROFILE_ID.len() as u8][..], PROFILE_ID.as_bytes()].concat();
    let (t2, t3) = (vec![0x10, FORMAT_VERSION as u8], vec![0x18, slot as u8]);
    let t4 = [&[0x22, payload.len() as u8][..], payload].concat();
    if reverse_tags {
        [t4, t3, t2, t1].concat()
    } else {
        [t1, t2, t3, t4].concat()
    }
}

#[test]
fn scenarios_client_utf8_utf16_and_emoji_byte_ceilings_match() {
    let cases = scenarios_by_id();
    assert_eq!(cases["utf8-title-256-bytes"]["then"]["status"], "OK");
    assert_eq!(
        cases["utf8-title-260-bytes"]["then"]["code"],
        "PAYLOAD_TOO_LARGE"
    );
    let (e64, e65) = ("😀".repeat(64), "😀".repeat(65));
    let u64s: Vec<u16> = e64.encode_utf16().collect();
    let u65s: Vec<u16> = e65.encode_utf16().collect();
    let ok = InertAuthoredText::from_str_strict(TaskTitle, &e64).unwrap();
    assert_eq!(ok.byte_len(), 256);
    assert_eq!(
        InertAuthoredText::from_utf16_units(TaskTitle, &u64s),
        Ok(ok)
    );
    let over = InertAuthoredText::from_str_strict(TaskTitle, &e65).unwrap_err();
    assert_eq!(over, PayloadTooLarge);
    assert_eq!(over.error_code(), Some(ErrorCode::PayloadTooLarge));
    assert_eq!(
        InertAuthoredText::from_utf16_units(TaskTitle, &u65s),
        Err(PayloadTooLarge)
    );

    assert_eq!(
        cases["unpaired-utf16"]["then"]["status"],
        "INVALID_ARGUMENT"
    );
    for bad in [
        &[0xD800u16][..],
        &[0xDC00][..],
        &[0xD800, 0x0041][..],
        &[0xDC00, 0xD800][..],
    ] {
        assert_eq!(
            InertAuthoredText::from_utf16_units(TaskGoal, bad),
            Err(InvalidTextEncoding)
        );
    }
    let inert = decode_hex(
        cases["inert-text"]["given"]["field.payloadHex"]
            .as_str()
            .unwrap(),
    );
    let decoded = InertAuthoredText::from_utf8_bytes(TaskGoal, &inert).unwrap();
    assert_eq!(decoded.as_inert_str(), "<b>x&)</b>");
}

#[test]
fn malicious_opaque_wire_payloads_fail_atomically_without_replacement() {
    let (cases, dev) = (scenarios_by_id(), ClientAuthoredPolicy::dedicated_dev());
    for id in [
        "client-rejects-overlong",
        "client-rejects-surrogate",
        "client-rejects-above-unicode",
        "client-rejects-truncated",
        "client-rejects-stray-tail",
    ] {
        let bad = decode_hex(cases[id]["given"]["field.payloadHex"].as_str().unwrap());
        assert_eq!(
            InertAuthoredText::from_utf8_bytes(TaskGoal, &bad),
            Err(InvalidTextEncoding)
        );
        let wire = wrap_opaque_binary(TaskGoal, &bad, false);
        let err = decode_binary_wrapper(dev, TaskGoal, &wire).unwrap_err();
        assert_eq!(err, InvalidTextEncoding);
        assert_eq!(
            (err.connect_code(), err.error_code()),
            (ConnectCode::InvalidArgument, None)
        );
    }
    for extra in [
        &[0xe0u8, 0x80, 0x80][..],
        &[0xf0, 0x80, 0x80, 0x80][..],
        &[0xed, 0xbf, 0xbf][..],
    ] {
        assert_eq!(
            InertAuthoredText::from_utf8_bytes(TaskGoal, extra),
            Err(InvalidTextEncoding)
        );
    }
}

#[test]
fn fake_encrypted_markers_and_default_or_prod_policies_fail_closed() {
    let dev = ClientAuthoredPolicy::dedicated_dev();
    for fake_p in [PROFILE_ID, "tl-plaintext-slice-a"] {
        let fake = EncryptedField {
            crypto_profile: fake_p.to_owned(),
            ..Default::default()
        };
        let err = decode_binary_slot(dev, TaskGoal, Some(&fake), None).unwrap_err();
        assert_eq!(err, UnsupportedProfile);
        assert_eq!(err.error_code(), Some(ErrorCode::CryptoProfileUnsupported));
    }
    let valid = InertAuthoredText::from_str_strict(TaskGoal, "go").unwrap();
    let prod = ClientAuthoredPolicy {
        deployment_class: DeploymentClass::Production,
        mode: AuthoredMode::DevAuthored,
        dev_enabled: true,
    };
    let enc = ClientAuthoredPolicy {
        deployment_class: DeploymentClass::DedicatedDev,
        mode: AuthoredMode::EncryptedOnly,
        dev_enabled: true,
    };
    for denied in [ClientAuthoredPolicy::default(), prod, enc] {
        assert_eq!(
            PersistedAuthoredField::prepare(denied, TaskGoal, Some(&valid)),
            Err(UnsupportedProfile)
        );
        assert_eq!(
            decode_binary_slot(denied, ApprovalDecisionNote, None, None),
            Err(UnsupportedProfile)
        );
    }
}

#[test]
fn persisted_retry_reuses_exact_bytes_and_distinguishes_semantic_changes() {
    let dev = ClientAuthoredPolicy::dedicated_dev();
    let rev = wrap_opaque_binary(TaskGoal, b"go", true);
    let restored =
        PersistedAuthoredField::from_persisted_binary(dev, TaskGoal, Some(&rev)).unwrap();
    assert_eq!(restored.retry_binary_wrapper(), Some(rev.as_slice()));
    let goal = InertAuthoredText::from_str_strict(TaskGoal, "go").unwrap();
    let canonical = PersistedAuthoredField::prepare(dev, TaskGoal, Some(&goal)).unwrap();
    assert_ne!(
        restored.retry_binary_wrapper(),
        canonical.retry_binary_wrapper()
    );
    assert_eq!(restored.subprojection(), canonical.subprojection());

    let absent =
        PersistedAuthoredField::from_persisted_binary(dev, ApprovalDecisionNote, None).unwrap();
    let empty_t = InertAuthoredText::from_str_strict(ApprovalDecisionNote, "").unwrap();
    let empty = PersistedAuthoredField::prepare(dev, ApprovalDecisionNote, Some(&empty_t)).unwrap();
    assert_eq!(absent.retry_binary_wrapper(), None);
    assert_ne!(absent.subprojection(), empty.subprojection());

    for (a, b) in [
        ("go", "gp"),
        ("\u{00e9}", "e\u{0301}"),
        ("a\nb", "a\r\nb"),
        ("\u{feff}\0", ""),
    ] {
        let ta = InertAuthoredText::from_str_strict(ApprovalDecisionNote, a).unwrap();
        let tb = InertAuthoredText::from_str_strict(ApprovalDecisionNote, b).unwrap();
        assert_ne!(project_present_field(&ta), project_present_field(&tb));
    }
}

#[test]
fn subprojection_mutations_and_c3_redaction_hold() {
    let secret = "C3-SECRET-PAYLOAD-\u{feff}42";
    let text = InertAuthoredText::from_str_strict(TaskTitle, secret).unwrap();
    let good = project_present_field(&text).as_bytes().to_vec();
    let (d, p, pay) = (
        SUBPROJECTION_DOMAIN,
        PROFILE_ID.as_bytes(),
        secret.as_bytes(),
    );
    let (pb, tb, ob) = (
        &(p.len() as u32).to_be_bytes()[..],
        &(pay.len() as u32).to_be_bytes()[..],
        &1u32.to_be_bytes()[..],
    );
    let (pl, tl, ol) = (
        &(p.len() as u32).to_le_bytes()[..],
        &(pay.len() as u32).to_le_bytes()[..],
        &1u32.to_le_bytes()[..],
    );
    let cat = |parts: &[&[u8]]| parts.concat();
    for mutated in [
        cat(&[b"threadline.authored-field/1", &good[d.len()..]]),
        cat(&[d, &[2, 1], &good[d.len() + 2..]]),
        cat(&[d, &[1, 0], &good[d.len() + 2..]]),
        cat(&[d, &[1, 1], ob, pb, p, ob, tb, pay]),
        cat(&[d, &[1, 1], pl, p, ol, ol, tl, pay]),
        cat(&[d, &[1, 1], p, ob, ob, pay]),
    ] {
        assert_ne!(mutated, good);
    }
    assert_eq!(project_absent_slot(TaskTitle), Err(MissingOrEmptyRequired));

    let dev = ClientAuthoredPolicy::dedicated_dev();
    let per = PersistedAuthoredField::prepare(dev, TaskTitle, Some(&text)).unwrap();
    let dump = format!("{text:?} {:?} {per:?}", per.subprojection());
    assert!(!dump.contains("C3-SECRET") && !dump.contains(&encode_hex(pay)));
    for e in [
        MissingOrEmptyRequired,
        InvalidTextEncoding,
        MalformedWrapper,
        KindMismatch,
        MixedRepresentation,
        PayloadTooLarge,
        UnsupportedProfile,
        UnsupportedFormatVersion,
    ] {
        assert!(!format!("{e:?} {e}").contains("C3-SECRET"));
    }
}

#[test]
fn golden_encoding_vectors_and_binary_wire_boundaries_match() {
    let doc: Value = serde_json::from_str(include_str!(
        "../../../test/fixtures/proto/slice-a-authored-fields/encoding-vectors.json"
    ))
    .unwrap();
    let dev = ClientAuthoredPolicy::dedicated_dev();
    assert_eq!(doc["profileId"].as_str(), Some(PROFILE_ID));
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
            assert_eq!(decode_binary_slot(dev, slot, None, None), Ok(None));
            continue;
        }
        let (s, raw) = (
            vec["text"].as_str().unwrap(),
            decode_hex(vec["payloadHex"].as_str().unwrap()),
        );
        let u16s: Vec<u16> = s.encode_utf16().collect();
        let t = InertAuthoredText::from_utf8_bytes(slot, &raw).unwrap();
        assert_eq!(t, InertAuthoredText::from_str_strict(slot, s).unwrap());
        assert_eq!(t, InertAuthoredText::from_utf16_units(slot, &u16s).unwrap());
        let bin =
            decode_binary_wrapper(dev, slot, &encode_binary_wrapper(dev, &t).unwrap()).unwrap();
        assert_eq!(bin.text.as_utf8_bytes(), raw.as_slice());
        assert_eq!(encode_hex(bin.subprojection.as_bytes()), proj);
    }
    assert_eq!(check_binary_wrapper_bound(MAX_BINARY_WRAPPER_BYTES), Ok(()));
    assert_eq!(
        check_binary_wrapper_bound(MAX_BINARY_WRAPPER_BYTES + 1),
        Err(PayloadTooLarge)
    );
    let legacy = EncryptedField::default();
    let title = InertAuthoredText::from_str_strict(TaskTitle, "t").unwrap();
    let w = encode_binary_wrapper(dev, &title).unwrap();
    assert_eq!(
        decode_binary_slot(dev, TaskTitle, Some(&legacy), Some(&w)),
        Err(MixedRepresentation)
    );
    assert_eq!(
        decode_binary_slot(dev, TaskTitle, None, None),
        Err(MissingOrEmptyRequired)
    );
}
