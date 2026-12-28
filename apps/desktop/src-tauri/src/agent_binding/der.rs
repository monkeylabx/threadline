//! Minimal zero-`unsafe` ASN.1 DER X.509 v3 extension inspector (#379 §3).
//! Enforces explicit critical `BasicConstraints` (`CA:FALSE`), critical
//! `KeyUsage` (`digitalSignature` only), and exact SANs without duplicate
//! extension spoofing.

use super::{
    errors::{BindingError, SERVER_DNS_NAME},
    leaf::LeafRole,
};

const OID_BASIC_CONSTRAINTS: &[u8] = &[0x55, 0x1d, 0x13];
const OID_KEY_USAGE: &[u8] = &[0x55, 0x1d, 0x0f];
const OID_SAN: &[u8] = &[0x55, 0x1d, 0x11];
const DER_CA_FALSE: &[u8] = &[0x30, 0x00];
const DER_DIGITAL_SIGNATURE_ONLY: &[u8] = &[0x03, 0x02, 0x07, 0x80];

#[derive(Default)]
struct ExtensionFlags {
    has_bc: bool,
    has_ku: bool,
    has_san: bool,
}

pub(crate) fn verify_der_extensions(
    der: &[u8],
    role: LeafRole,
    expected_uri: &str,
) -> Result<(), BindingError> {
    let (cert_body, tail) = read_tlv(der, 0x30)?;
    if !tail.is_empty() {
        return Err(BindingError::Unauthenticated);
    }
    let (mut tbs, _) = read_tlv(cert_body, 0x30)?;
    let (ver_wrap, next) = read_tlv(tbs, 0xa0)?;
    let (ver, v_tail) = read_tlv(ver_wrap, 0x02)?;
    if ver != [0x02] || !v_tail.is_empty() {
        return Err(BindingError::Unauthenticated);
    }
    tbs = next;
    for _ in 0..6 {
        tbs = read_any_tlv(tbs)?.1;
    }
    let exts = find_extensions_der(tbs)?;
    check_extension_set(exts, role, expected_uri)
}

fn find_extensions_der(mut tbs: &[u8]) -> Result<&[u8], BindingError> {
    while let Some(&tag) = tbs.first() {
        let (val, after) = read_any_tlv(tbs)?;
        if tag == 0xa3 {
            let (exts, tail) = read_tlv(val, 0x30)?;
            return if tail.is_empty() {
                Ok(exts)
            } else {
                Err(BindingError::Unauthenticated)
            };
        }
        tbs = after;
    }
    Err(BindingError::Unauthenticated)
}

fn check_extension_set(
    mut exts: &[u8],
    role: LeafRole,
    expected_uri: &str,
) -> Result<(), BindingError> {
    let mut flags = ExtensionFlags::default();
    while !exts.is_empty() {
        let (ext, rest) = read_tlv(exts, 0x30)?;
        exts = rest;
        apply_extension(ext, role, expected_uri, &mut flags)?;
    }
    if flags.has_bc && flags.has_ku && flags.has_san {
        Ok(())
    } else {
        Err(BindingError::Unauthenticated)
    }
}

fn apply_extension(
    ext: &[u8],
    role: LeafRole,
    expected_uri: &str,
    flags: &mut ExtensionFlags,
) -> Result<(), BindingError> {
    let (oid, critical, val) = parse_extension(ext)?;
    match oid {
        OID_BASIC_CONSTRAINTS => mark_once(&mut flags.has_bc, critical && val == DER_CA_FALSE),
        OID_KEY_USAGE => mark_once(
            &mut flags.has_ku,
            critical && val == DER_DIGITAL_SIGNATURE_ONLY,
        ),
        OID_SAN => mark_once(
            &mut flags.has_san,
            check_san_values(val, role, expected_uri)?,
        ),
        _ => Ok(()),
    }
}

fn mark_once(slot: &mut bool, valid: bool) -> Result<(), BindingError> {
    if *slot || !valid {
        return Err(BindingError::Unauthenticated);
    }
    *slot = true;
    Ok(())
}

fn parse_extension(ext: &[u8]) -> Result<(&[u8], bool, &[u8]), BindingError> {
    let (oid, after_oid) = read_tlv(ext, 0x06)?;
    let (critical, after_crit) = match after_oid.first() {
        Some(0x01) => {
            let (b, r) = read_tlv(after_oid, 0x01)?;
            if b != [0x00] && b != [0xff] {
                return Err(BindingError::Unauthenticated);
            }
            (b == [0xff], r)
        }
        _ => (false, after_oid),
    };
    let (val, tail) = read_tlv(after_crit, 0x04)?;
    if !tail.is_empty() {
        return Err(BindingError::Unauthenticated);
    }
    Ok((oid, critical, val))
}

fn check_san_values(
    san_der: &[u8],
    role: LeafRole,
    expected_uri: &str,
) -> Result<bool, BindingError> {
    let (mut seq, tail) = read_tlv(san_der, 0x30)?;
    if !tail.is_empty() {
        return Err(BindingError::Unauthenticated);
    }
    let (mut found_uri, mut found_dns) = (false, role == LeafRole::Client);
    while !seq.is_empty() {
        let tag = seq[0];
        let (val, rest) = read_any_tlv(seq)?;
        seq = rest;
        let matched = match tag {
            0x86 => mark_once(&mut found_uri, val == expected_uri.as_bytes()).is_ok(),
            0x82 if role == LeafRole::Server => {
                mark_once(&mut found_dns, val == SERVER_DNS_NAME.as_bytes()).is_ok()
            }
            _ => false,
        };
        if !matched {
            return Ok(false);
        }
    }
    Ok(found_uri && found_dns)
}

fn read_tlv(input: &[u8], expected_tag: u8) -> Result<(&[u8], &[u8]), BindingError> {
    if input.first() != Some(&expected_tag) {
        return Err(BindingError::Unauthenticated);
    }
    read_any_tlv(input)
}

fn read_any_tlv(input: &[u8]) -> Result<(&[u8], &[u8]), BindingError> {
    if input.len() < 2 {
        return Err(BindingError::Unauthenticated);
    }
    let (len, hdr): (usize, usize) = match input[1] {
        n if n < 0x80 => (usize::from(n), 2),
        0x81 if input.len() >= 3 && input[2] >= 0x80 => (usize::from(input[2]), 3),
        0x82 if input.len() >= 4 => {
            let n = usize::from(u16::from_be_bytes([input[2], input[3]]));
            if n < 0x100 {
                return Err(BindingError::Unauthenticated);
            }
            (n, 4)
        }
        _ => return Err(BindingError::Unauthenticated),
    };
    let end = hdr.checked_add(len).ok_or(BindingError::Unauthenticated)?;
    if end > input.len() {
        return Err(BindingError::Unauthenticated);
    }
    Ok((&input[hdr..end], &input[end..]))
}
