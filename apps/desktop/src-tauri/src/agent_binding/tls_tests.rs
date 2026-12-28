//! Mutual TLS 1.3 handshake and `#379 §7` negative X.509/pin/time tests.

use std::{io, sync::Arc, time::Duration};

use rcgen::{
    BasicConstraints, CertificateParams, DistinguishedName, DnType, ExtendedKeyUsagePurpose as Eku,
    IsCa, KeyPair, KeyUsagePurpose, SanType, SerialNumber, PKCS_ECDSA_P256_SHA256, PKCS_ED25519,
};
use rustls::{
    client::danger::ServerCertVerifier, server::NoServerSessionStorage,
    time_provider::TimeProvider, ClientConnection, ProtocolVersion, ServerConfig, ServerConnection,
    SignatureScheme,
};
use rustls_pki_types::{CertificateDer, ServerName, UnixTime};

use super::{
    errors::{BindingError as E, LeafPin, OsRngSource, RngSource, SERVER_DNS_NAME},
    leaf::{compute_spki_sha256, mint_ephemeral_leaf, validate_leaf_pin, EphemeralLeaf, LeafRole},
    tls::{build_pinned_client_config, narrow_crypto_provider, PinnedServerCertVerifier},
};

const NOW: u64 = 1_893_456_000;
const SRV_URI: &str = "urn:threadline:local-ipc:server:agentd-inc-01";
const CLI_URI: &str = "urn:threadline:local-ipc:binding:host-inc-01:win-01:1";

#[derive(Debug)]
struct FixedTime(Option<u64>);

impl TimeProvider for FixedTime {
    fn current_time(&self) -> Option<UnixTime> {
        self.0
            .map(|s| UnixTime::since_unix_epoch(Duration::from_secs(s)))
    }
}

struct FailingRng;

impl RngSource for FailingRng {
    fn fill_bytes(&self, _: &mut [u8]) -> Result<(), E> {
        Err(E::Unavailable)
    }
}

fn pair() -> (EphemeralLeaf, EphemeralLeaf) {
    let srv =
        mint_ephemeral_leaf(LeafRole::Server, SRV_URI, NOW, NOW + 1800, &OsRngSource).unwrap();
    let cli = mint_ephemeral_leaf(LeafRole::Client, CLI_URI, NOW, NOW + 300, &OsRngSource).unwrap();
    (srv, cli)
}

fn srv_params(is_ca: IsCa, has_ku: bool, eku: Vec<Eku>) -> CertificateParams {
    let mut p = CertificateParams::default();
    let epoch = rcgen::date_time_ymd(1970, 1, 1);
    p.not_before = epoch + Duration::from_secs(NOW - 60);
    p.not_after = epoch + Duration::from_secs(NOW + 300);
    p.is_ca = is_ca;
    p.key_usages = if has_ku {
        vec![KeyUsagePurpose::DigitalSignature]
    } else {
        vec![]
    };
    p.extended_key_usages = eku;
    p.subject_alt_names = vec![
        SanType::DnsName(SERVER_DNS_NAME.try_into().unwrap()),
        SanType::URI(SRV_URI.to_owned().try_into().unwrap()),
    ];
    let mut dn = DistinguishedName::new();
    dn.push(DnType::CommonName, "threadline-agentd-local");
    p.distinguished_name = dn;
    p
}

fn drive_handshake(c: &mut ClientConnection, s: &mut ServerConnection) {
    let mut buf = Vec::new();
    while c.is_handshaking() || s.is_handshaking() {
        buf.clear();
        while c.wants_write() {
            c.write_tls(&mut buf).unwrap();
        }
        if !buf.is_empty() {
            s.read_tls(&mut io::Cursor::new(&buf)).unwrap();
            s.process_new_packets().unwrap();
        }
        buf.clear();
        while s.wants_write() {
            s.write_tls(&mut buf).unwrap();
        }
        if !buf.is_empty() {
            c.read_tls(&mut io::Cursor::new(&buf)).unwrap();
            c.process_new_packets().unwrap();
        }
    }
}

#[test]
fn pinned_tls13_handshake_and_profile_settings() {
    let (srv, cli) = pair();
    let tp: Arc<dyn TimeProvider> = Arc::new(FixedTime(Some(NOW)));
    let cli_cfg = build_pinned_client_config(&srv.pin, SRV_URI, &cli, tp.clone()).unwrap();
    assert!(
        !cli_cfg.enable_early_data
            && !cli_cfg.enable_sni
            && cli_cfg.alpn_protocols == vec![b"h2".to_vec()]
    );
    let cert = vec![CertificateDer::from(srv.pin.leaf_der.clone())];
    let mut srv_cfg = ServerConfig::builder_with_details(narrow_crypto_provider(), tp)
        .with_protocol_versions(&[&rustls::version::TLS13])
        .unwrap()
        .with_no_client_auth()
        .with_single_cert(cert, srv.private_key_der())
        .unwrap();
    srv_cfg.alpn_protocols = vec![b"h2".to_vec()];
    srv_cfg.max_early_data_size = 0;
    srv_cfg.send_tls13_tickets = 0;
    srv_cfg.session_storage = Arc::new(NoServerSessionStorage {});
    let mut c =
        ClientConnection::new(cli_cfg, ServerName::try_from(SERVER_DNS_NAME).unwrap()).unwrap();
    let mut s = ServerConnection::new(Arc::new(srv_cfg)).unwrap();
    drive_handshake(&mut c, &mut s);
    assert_eq!(c.protocol_version(), Some(ProtocolVersion::TLSv1_3));
    assert_eq!(c.alpn_protocol(), Some(b"h2".as_slice()));
}

#[test]
fn role_swap_expiry_rng_and_unknown_time_fail_closed() {
    let (srv, cli) = pair();
    assert_eq!(
        mint_ephemeral_leaf(LeafRole::Client, CLI_URI, NOW, NOW + 300, &FailingRng).unwrap_err(),
        E::Unavailable
    );
    assert_eq!(
        mint_ephemeral_leaf(LeafRole::Client, CLI_URI, NOW, NOW + 301, &OsRngSource).unwrap_err(),
        E::InvalidArgument
    );
    let none_tp: Arc<dyn TimeProvider> = Arc::new(FixedTime(None));
    assert_eq!(
        build_pinned_client_config(&srv.pin, SRV_URI, &cli, none_tp).unwrap_err(),
        E::Unavailable
    );
    assert_eq!(
        validate_leaf_pin(&cli.pin, LeafRole::Server, SRV_URI, NOW),
        Err(E::Unauthenticated)
    );
    assert_eq!(
        validate_leaf_pin(&srv.pin, LeafRole::Client, CLI_URI, NOW),
        Err(E::Unauthenticated)
    );
    assert_eq!(
        validate_leaf_pin(&cli.pin, LeafRole::Client, CLI_URI, NOW + 301),
        Err(E::Unauthenticated)
    );
    assert_eq!(E::TenantMismatch.error_code(), "TENANT_MISMATCH");
}

#[test]
fn malformed_x509_extensions_and_eku_matrix_fail_closed() {
    let cases = [
        (
            &PKCS_ECDSA_P256_SHA256,
            IsCa::ExplicitNoCa,
            true,
            vec![Eku::ServerAuth],
        ),
        (
            &PKCS_ED25519,
            IsCa::Ca(BasicConstraints::Unconstrained),
            true,
            vec![Eku::ServerAuth],
        ),
        (&PKCS_ED25519, IsCa::NoCa, true, vec![Eku::ServerAuth]),
        (
            &PKCS_ED25519,
            IsCa::ExplicitNoCa,
            false,
            vec![Eku::ServerAuth],
        ),
        (&PKCS_ED25519, IsCa::ExplicitNoCa, true, vec![]),
        (
            &PKCS_ED25519,
            IsCa::ExplicitNoCa,
            true,
            vec![Eku::ServerAuth, Eku::ClientAuth],
        ),
        (&PKCS_ED25519, IsCa::ExplicitNoCa, true, vec![Eku::Any]),
    ];
    for (alg, is_ca, has_ku, eku) in cases {
        let kp = KeyPair::generate_for(alg).unwrap();
        let der = srv_params(is_ca, has_ku, eku)
            .self_signed(&kp)
            .unwrap()
            .der()
            .to_vec();
        let pin = LeafPin {
            spki_sha256: compute_spki_sha256(&der).unwrap(),
            leaf_der: der,
        };
        assert_eq!(
            validate_leaf_pin(&pin, LeafRole::Server, SRV_URI, NOW),
            Err(E::Unauthenticated)
        );
    }
}

#[test]
fn dual_pin_chain_altered_der_and_tls13_only_provider() {
    let (srv, cli) = pair();
    let v = PinnedServerCertVerifier::new(srv.pin.clone());
    let name = ServerName::try_from(SERVER_DNS_NAME).unwrap();
    let now = UnixTime::since_unix_epoch(Duration::from_secs(NOW));
    let ee = CertificateDer::from(srv.pin.leaf_der.as_slice());
    let other = CertificateDer::from(cli.pin.leaf_der.as_slice());
    assert!(v.verify_server_cert(&ee, &[], &name, &[], now).is_ok());
    assert!(v
        .verify_server_cert(&ee, std::slice::from_ref(&other), &name, &[], now)
        .is_err());
    assert!(v.verify_server_cert(&other, &[], &name, &[], now).is_err());
    assert!(v
        .verify_server_cert(&CertificateDer::from(vec![0u8; 2049]), &[], &name, &[], now)
        .is_err());
    assert_eq!(v.supported_verify_schemes(), vec![SignatureScheme::ED25519]);
    let prov = narrow_crypto_provider();
    assert_eq!((prov.cipher_suites.len(), prov.kx_groups.len()), (3, 1));
    assert!(prov
        .cipher_suites
        .iter()
        .all(|s| s.version() == &rustls::version::TLS13));
    let kp = KeyPair::generate_for(&PKCS_ED25519).unwrap();
    let mut p1 = srv_params(IsCa::ExplicitNoCa, true, vec![Eku::ServerAuth]);
    let mut p2 = p1.clone();
    p1.serial_number = Some(SerialNumber::from_slice(&[1; 16]));
    p2.serial_number = Some(SerialNumber::from_slice(&[2; 16]));
    let d1 = p1.self_signed(&kp).unwrap().der().to_vec();
    let d2 = p2.self_signed(&kp).unwrap().der().to_vec();
    let pin1 = LeafPin {
        spki_sha256: compute_spki_sha256(&d1).unwrap(),
        leaf_der: d1,
    };
    assert!(PinnedServerCertVerifier::new(pin1)
        .verify_server_cert(&CertificateDer::from(d2), &[], &name, &[], now)
        .is_err());
}
