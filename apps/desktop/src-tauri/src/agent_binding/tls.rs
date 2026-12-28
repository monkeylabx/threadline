//! Pinned TLS 1.3 `rustls::ClientConfig` builder and constant-time dual-pin
//! `ServerCertVerifier` (`local-ipc-platform/1`, #379 §2).

use std::sync::Arc;

use rustls::{
    client::{
        danger::{HandshakeSignatureValid, ServerCertVerified, ServerCertVerifier},
        Resumption,
    },
    crypto::{ring as rring, verify_tls13_signature, CryptoProvider, WebPkiSupportedAlgorithms},
    time_provider::TimeProvider,
    CertificateError as CE, ClientConfig, DigitallySignedStruct, Error as TlsError,
    SignatureScheme,
};
use rustls_pki_types::{CertificateDer, ServerName, UnixTime};
use sha2::{Digest, Sha256};
use webpki::{anchor_from_trusted_cert, EndEntityCert};

use super::{
    errors::{BindingError as E, LeafPin, MAX_LEAF_DER_BYTES},
    leaf::{validate_leaf_pin, EphemeralLeaf, LeafRole, StrictSingleEku},
};

const ED25519_ALGOS: WebPkiSupportedAlgorithms = WebPkiSupportedAlgorithms {
    all: &[webpki::ring::ED25519],
    mapping: &[(SignatureScheme::ED25519, &[webpki::ring::ED25519])],
};

#[derive(Debug)]
pub struct PinnedServerCertVerifier {
    server_pin: LeafPin,
}

impl PinnedServerCertVerifier {
    pub fn new(server_pin: LeafPin) -> Self {
        Self { server_pin }
    }
}

impl ServerCertVerifier for PinnedServerCertVerifier {
    fn verify_server_cert(
        &self,
        ee_der: &CertificateDer<'_>,
        intermediates: &[CertificateDer<'_>],
        server_name: &ServerName<'_>,
        _ocsp: &[u8],
        now: UnixTime,
    ) -> Result<ServerCertVerified, TlsError> {
        if !intermediates.is_empty() || ee_der.is_empty() || ee_der.len() > MAX_LEAF_DER_BYTES {
            return Err(TlsError::InvalidCertificate(CE::BadEncoding));
        }
        let ee = EndEntityCert::try_from(ee_der)
            .map_err(|_| TlsError::InvalidCertificate(CE::BadEncoding))?;
        let spki: [u8; 32] = Sha256::digest(ee.subject_public_key_info().as_ref()).into();
        if !self.server_pin.ct_matches(&spki, ee_der.as_ref()) {
            return Err(TlsError::InvalidCertificate(CE::UnknownIssuer));
        }
        let anchor = anchor_from_trusted_cert(ee_der)
            .map_err(|_| TlsError::InvalidCertificate(CE::BadEncoding))?;
        let eku = StrictSingleEku::for_role(LeafRole::Server);
        ee.verify_for_usage(
            &[webpki::ring::ED25519],
            &[anchor],
            &[],
            now,
            eku,
            None,
            None,
        )
        .map_err(|_| TlsError::InvalidCertificate(CE::ApplicationVerificationFailure))?;
        ee.verify_is_valid_for_subject_name(server_name)
            .map_err(|_| TlsError::InvalidCertificate(CE::NotValidForName))?;
        Ok(ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        _: &[u8],
        _: &CertificateDer<'_>,
        _: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, TlsError> {
        Err(TlsError::PeerIncompatible(
            rustls::PeerIncompatible::Tls12NotOffered,
        ))
    }

    fn verify_tls13_signature(
        &self,
        msg: &[u8],
        cert: &CertificateDer<'_>,
        dss: &DigitallySignedStruct,
    ) -> Result<HandshakeSignatureValid, TlsError> {
        verify_tls13_signature(msg, cert, dss, &ED25519_ALGOS)
    }

    fn supported_verify_schemes(&self) -> Vec<SignatureScheme> {
        vec![SignatureScheme::ED25519]
    }
}

pub fn narrow_crypto_provider() -> Arc<CryptoProvider> {
    let mut p = rring::default_provider();
    p.cipher_suites = vec![
        rring::cipher_suite::TLS13_AES_256_GCM_SHA384,
        rring::cipher_suite::TLS13_CHACHA20_POLY1305_SHA256,
        rring::cipher_suite::TLS13_AES_128_GCM_SHA256,
    ];
    p.kx_groups = vec![rring::kx_group::X25519];
    p.signature_verification_algorithms = ED25519_ALGOS;
    Arc::new(p)
}

pub fn build_pinned_client_config(
    server_pin: &LeafPin,
    expected_server_uri: &str,
    client_leaf: &EphemeralLeaf,
    time_provider: Arc<dyn TimeProvider>,
) -> Result<Arc<ClientConfig>, E> {
    let now_wall = time_provider
        .current_time()
        .ok_or(E::Unavailable)?
        .as_secs();
    validate_leaf_pin(server_pin, LeafRole::Server, expected_server_uri, now_wall)?;
    let verifier = Arc::new(PinnedServerCertVerifier::new(server_pin.clone()));
    let cert = vec![CertificateDer::from(client_leaf.pin.leaf_der.clone())];
    let mut cfg = ClientConfig::builder_with_details(narrow_crypto_provider(), time_provider)
        .with_protocol_versions(&[&rustls::version::TLS13])
        .map_err(|_| E::Unavailable)?
        .dangerous()
        .with_custom_certificate_verifier(verifier)
        .with_client_auth_cert(cert, client_leaf.private_key_der())
        .map_err(|_| E::Unauthenticated)?;
    cfg.enable_early_data = false;
    cfg.enable_sni = false;
    cfg.resumption = Resumption::disabled();
    cfg.alpn_protocols = vec![b"h2".to_vec()];
    Ok(Arc::new(cfg))
}
