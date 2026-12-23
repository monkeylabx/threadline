//! Strict Slice A dedicated-dev Task and Approval authored-field client codec
//! and versioned retry subprojection (`docs/contracts/slice-a-authored-fields.md`).
//!
//! **NOT PRODUCTION.** Codec or subprojection success never confers authorization,
//! Runtime identity, Capability Grants, or dev-mode enablement.

mod base64;
mod json_scan;
mod projection;
mod protojson;
mod text;
mod wire;

use std::fmt;

use threadline_client_proto::threadline::r#type::v1::ErrorCode;

use crate::ConnectCode;

pub use base64::*;
pub use projection::*;
pub use protojson::*;
pub use text::*;
pub use wire::*;

pub const PROFILE_ID: &str = "tl-slice-a-dev-authored";
pub const FORMAT_VERSION: u32 = 1;
pub const SUBPROJECTION_DOMAIN: &[u8] = b"threadline.authored-field/1\0";
pub const MAX_BINARY_WRAPPER_BYTES: usize = 65_536;
pub const MAX_PROTOJSON_WRAPPER_BYTES: usize = 131_072;
pub const MAX_TASK_TITLE_BYTES: usize = 256;
pub const MAX_TASK_GOAL_BYTES: usize = 61_440;
pub const MAX_APPROVAL_JUSTIFICATION_BYTES: usize = 8_192;
pub const MAX_APPROVAL_DECISION_NOTE_BYTES: usize = 8_192;

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub enum DeploymentClass {
    #[default]
    Unspecified,
    Production,
    DedicatedDev,
}

#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub enum AuthoredMode {
    #[default]
    Unspecified,
    EncryptedOnly,
    DevAuthored,
}

/// Explicit local policy gate (`Default` and `Production + dev_enabled` fail closed).
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct ClientAuthoredPolicy {
    pub deployment_class: DeploymentClass,
    pub mode: AuthoredMode,
    pub dev_enabled: bool,
}

impl ClientAuthoredPolicy {
    pub const fn dedicated_dev() -> Self {
        Self {
            deployment_class: DeploymentClass::DedicatedDev,
            mode: AuthoredMode::DevAuthored,
            dev_enabled: true,
        }
    }

    pub const fn admits_dev_authored(self) -> bool {
        matches!(self.deployment_class, DeploymentClass::DedicatedDev)
            && matches!(self.mode, AuthoredMode::DevAuthored)
            && self.dev_enabled
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Hash)]
#[repr(u8)]
pub enum AuthoredSlot {
    TaskTitle = 1,
    TaskGoal = 2,
    ApprovalJustification = 3,
    ApprovalDecisionNote = 4,
}

impl AuthoredSlot {
    pub const fn kind_id(self) -> u32 {
        self as u32
    }

    pub const fn from_u32(value: u32) -> Option<Self> {
        match value {
            1 => Some(Self::TaskTitle),
            2 => Some(Self::TaskGoal),
            3 => Some(Self::ApprovalJustification),
            4 => Some(Self::ApprovalDecisionNote),
            _ => None,
        }
    }

    pub const fn payload_bounds(self) -> (usize, usize) {
        match self {
            Self::TaskTitle => (1, MAX_TASK_TITLE_BYTES),
            Self::TaskGoal => (1, MAX_TASK_GOAL_BYTES),
            Self::ApprovalJustification => (1, MAX_APPROVAL_JUSTIFICATION_BYTES),
            Self::ApprovalDecisionNote => (0, MAX_APPROVAL_DECISION_NOTE_BYTES),
        }
    }

    pub const fn allows_absence(self) -> bool {
        matches!(self, Self::ApprovalDecisionNote)
    }
}

/// Pure codec failure vocabulary carrying zero C3 payload material.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum AuthoredFieldError {
    MissingOrEmptyRequired,
    InvalidTextEncoding,
    MalformedWrapper,
    KindMismatch,
    MixedRepresentation,
    PayloadTooLarge,
    UnsupportedProfile,
    UnsupportedFormatVersion,
}

impl AuthoredFieldError {
    pub const fn connect_code(self) -> ConnectCode {
        match self {
            Self::PayloadTooLarge => ConnectCode::ResourceExhausted,
            Self::UnsupportedProfile | Self::UnsupportedFormatVersion => {
                ConnectCode::FailedPrecondition
            }
            _ => ConnectCode::InvalidArgument,
        }
    }

    pub const fn error_code(self) -> Option<ErrorCode> {
        match self {
            Self::PayloadTooLarge => Some(ErrorCode::PayloadTooLarge),
            Self::UnsupportedProfile => Some(ErrorCode::CryptoProfileUnsupported),
            Self::UnsupportedFormatVersion => Some(ErrorCode::EnvelopeVersionUnsupported),
            _ => None,
        }
    }
}

impl fmt::Display for AuthoredFieldError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let code = match self {
            Self::MissingOrEmptyRequired => "authored_field_missing_or_empty",
            Self::InvalidTextEncoding => "authored_field_invalid_text_encoding",
            Self::MalformedWrapper => "authored_field_malformed_wrapper",
            Self::KindMismatch => "authored_field_kind_mismatch",
            Self::MixedRepresentation => "authored_field_mixed_representation",
            Self::PayloadTooLarge => "authored_field_payload_too_large",
            Self::UnsupportedProfile => "authored_field_profile_unsupported",
            Self::UnsupportedFormatVersion => "authored_field_version_unsupported",
        };
        formatter.write_str(code)
    }
}

impl std::error::Error for AuthoredFieldError {}
