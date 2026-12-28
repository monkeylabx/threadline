//! Ephemeral Ed25519 X.509 v3 leaf minting and strict single-OID EKU + pin
//! validation (#379 §3).

use std::{fmt, time::Duration};

use rcgen::{
    CertificateParams, DistinguishedName, DnType, ExtendedKeyUsagePurpose as Eku, IsCa, KeyPair,
    KeyUsagePurpose, SanType, SerialNumber, PKCS_ED25519,
};
use rustls_pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer, ServerName, UnixTime};
use sha2::{Digest, Sha256};
use webpki::{
    anchor_from_trusted_cert, EndEntityCert, ExtendedKeyUsageValidator, KeyPurposeId,
    KeyPurposeIdIter,
};
use zeroize::Zeroizing;

use super::{
    der::verify_der_extensions,
    errors::{
        BindingError as E, LeafPin, RngSource, MAX_BINDING_TTL, MAX_LEAF_DER_BYTES,
        MAX_SERVER_KEY_TTL, SERVER_DNS_NAME,
    },
};

const OID_SERVER_AUTH: &[u8] = &[0x2b, 0x06, 0x01, 0x05, 0x05, 0x07, 0x03, 0x01];
const OID_CLIENT_AUTH: &[u8] = &[0x2b, 0x06, 0x01, 0x05, 0x05, 0x07, 0x03, 0x02];

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum LeafRole {
    Server,
    Client,
}

pub struct EphemeralLeaf {
    pub pin: LeafPin,
    key_pkcs8_der: Zeroizing<Vec<u8>>,
}

impl EphemeralLeaf {
    pub(crate) fn private_key_der(&self) -> PrivateKeyDer<'static> {
        PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(self.key_pkcs8_der.to_vec()))
    }
}

impl fmt::Debug for EphemeralLeaf {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("EphemeralLeaf")
            .field("pin", &self.pin)
            .finish_non_exhaustive()
    }
}

#[derive(Clone, Copy, Debug)]
pub struct StrictSingleEku(KeyPurposeId<'static>);

impl StrictSingleEku {
    pub const fn for_role(role: LeafRole) -> Self {
        match role {
            LeafRole::Server => Self(KeyPurposeId::new(OID_SERVER_AUTH)),
            LeafRole::Client => Self(KeyPurposeId::new(OID_CLIENT_AUTH)),
        }
    }
}

impl ExtendedKeyUsageValidator for StrictSingleEku {
    fn validate(&self, mut iter: KeyPurposeIdIter<'_, '_>) -> Result<(), webpki::Error> {
        match (iter.next(), iter.next()) {
            (Some(Ok(oid)), None) if oid == self.0 => Ok(()),
            (Some(Err(err)), _) => Err(err),
            _ => Err(webpki::Error::ExtensionValueInvalid),
        }
    }
}

pub fn mint_ephemeral_leaf(
    role: LeafRole,
    san_uri: &str,
    wall_now: u64,
    expires_at: u64,
    rng: &dyn RngSource,
) -> Result<EphemeralLeaf, E> {
    let cap = if role == LeafRole::Server {
        MAX_SERVER_KEY_TTL
    } else {
        MAX_BINDING_TTL
    };
    if wall_now < 60 || expires_at <= wall_now || expires_at - wall_now > cap.as_secs() {
        return Err(E::InvalidArgument);
    }
    let mut serial = [0u8; 16];
    rng.fill_bytes(&mut serial)?;
    serial[0] &= 0x7f;
    if serial.iter().all(|&b| b == 0) {
        serial[15] = 1;
    }
    let params = build_leaf_params(role, san_uri, wall_now, expires_at, serial)?;
    let key_pair = KeyPair::generate_for(&PKCS_ED25519).map_err(|_| E::Unavailable)?;
    let der = params
        .self_signed(&key_pair)
        .map_err(|_| E::Unavailable)?
        .der()
        .to_vec();
    let pin = LeafPin {
        spki_sha256: compute_spki_sha256(&der)?,
        leaf_der: der,
    };
    validate_leaf_pin(&pin, role, san_uri, wall_now)?;
    Ok(EphemeralLeaf {
        pin,
        key_pkcs8_der: Zeroizing::new(key_pair.serialize_der()),
    })
}

fn build_leaf_params(
    role: LeafRole,
    san_uri: &str,
    wall_now: u64,
    expires_at: u64,
    serial: [u8; 16],
) -> Result<CertificateParams, E> {
    let mut p = CertificateParams::default();
    let epoch = rcgen::date_time_ymd(1970, 1, 1);
    p.not_before = epoch + Duration::from_secs(wall_now - 60);
    p.not_after = epoch + Duration::from_secs(expires_at);
    p.serial_number = Some(SerialNumber::from_slice(&serial));
    p.is_ca = IsCa::ExplicitNoCa;
    p.key_usages = vec![KeyUsagePurpose::DigitalSignature];
    let (cn, eku) = match role {
        LeafRole::Server => ("threadline-agentd-local", Eku::ServerAuth),
        LeafRole::Client => ("threadline-desktop-window", Eku::ClientAuth),
    };
    let mut dn = DistinguishedName::new();
    dn.push(DnType::CommonName, cn);
    p.distinguished_name = dn;
    p.extended_key_usages = vec![eku];
    if role == LeafRole::Server {
        p.subject_alt_names.push(SanType::DnsName(
            SERVER_DNS_NAME.try_into().map_err(|_| E::InvalidArgument)?,
        ));
    }
    p.subject_alt_names.push(SanType::URI(
        san_uri
            .to_owned()
            .try_into()
            .map_err(|_| E::InvalidArgument)?,
    ));
    Ok(p)
}

pub fn compute_spki_sha256(leaf_der: &[u8]) -> Result<[u8; 32], E> {
    if leaf_der.is_empty() || leaf_der.len() > MAX_LEAF_DER_BYTES {
        return Err(E::Unauthenticated);
    }
    let der = CertificateDer::from(leaf_der);
    let ee = EndEntityCert::try_from(&der).map_err(|_| E::Unauthenticated)?;
    Ok(Sha256::digest(ee.subject_public_key_info().as_ref()).into())
}

pub fn validate_leaf_pin(
    pin: &LeafPin,
    role: LeafRole,
    san_uri: &str,
    wall_now: u64,
) -> Result<(), E> {
    if pin.leaf_der.is_empty() || pin.leaf_der.len() > MAX_LEAF_DER_BYTES {
        return Err(E::Unauthenticated);
    }
    let der = CertificateDer::from(pin.leaf_der.as_slice());
    let ee = EndEntityCert::try_from(&der).map_err(|_| E::Unauthenticated)?;
    let spki: [u8; 32] = Sha256::digest(ee.subject_public_key_info().as_ref()).into();
    if !pin.ct_matches(&spki, &pin.leaf_der) {
        return Err(E::Unauthenticated);
    }
    verify_der_extensions(&pin.leaf_der, role, san_uri)?;
    let anchor = anchor_from_trusted_cert(&der).map_err(|_| E::Unauthenticated)?;
    let now = UnixTime::since_unix_epoch(Duration::from_secs(wall_now));
    let eku = StrictSingleEku::for_role(role);
    ee.verify_for_usage(
        &[webpki::ring::ED25519],
        &[anchor],
        &[],
        now,
        eku,
        None,
        None,
    )
    .map_err(|_| E::Unauthenticated)?;
    if role == LeafRole::Server {
        let name = ServerName::try_from(SERVER_DNS_NAME).map_err(|_| E::Unauthenticated)?;
        ee.verify_is_valid_for_subject_name(&name)
            .map_err(|_| E::Unauthenticated)?;
    }
    Ok(())
}
