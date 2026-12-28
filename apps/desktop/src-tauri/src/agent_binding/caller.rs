//! Injected native `WebviewWindow` caller seam (#349 §4).
//! Binds registry membership to each webview's private `ResourceTable` via
//! `Arc::ptr_eq`, so reusable window labels can never alias distinct instances.

use std::sync::Arc;
use tauri::{Manager, Resource, ResourceId, Runtime, WebviewWindow};

use super::{errors::BindingError as E, types::TrustedOriginPolicy};

pub(crate) struct NativeWindowToken {
    window_instance_id: String,
}

impl Resource for NativeWindowToken {}

#[derive(Clone)]
pub struct NativeWindowSlot {
    pub(crate) rid: ResourceId,
    pub(crate) token: Arc<NativeWindowToken>,
}

impl NativeWindowSlot {
    pub fn window_instance_id(&self) -> &str {
        &self.token.window_instance_id
    }
}

pub trait NativeCallerHandle {
    fn matches_slot(&self, slot: &NativeWindowSlot) -> bool;
    fn current_url(&self) -> Result<String, E>;
}

pub fn attach_native_window<R: Runtime>(
    window: &WebviewWindow<R>,
    window_instance_id: String,
) -> NativeWindowSlot {
    let token = Arc::new(NativeWindowToken { window_instance_id });
    let rid = window.resources_table().add_arc(Arc::clone(&token));
    NativeWindowSlot { rid, token }
}

pub fn detach_native_window<R: Runtime>(window: &WebviewWindow<R>, slot: &NativeWindowSlot) {
    let _ = window.resources_table().take::<NativeWindowToken>(slot.rid);
}

impl<R: Runtime> NativeCallerHandle for WebviewWindow<R> {
    fn matches_slot(&self, slot: &NativeWindowSlot) -> bool {
        self.resources_table()
            .get::<NativeWindowToken>(slot.rid)
            .is_ok_and(|found| Arc::ptr_eq(&found, &slot.token))
    }

    fn current_url(&self) -> Result<String, E> {
        self.url()
            .map(|u| u.to_string())
            .map_err(|_| E::Unauthenticated)
    }
}

pub fn verify_trusted_origin(url: &str, policy: &TrustedOriginPolicy) -> Result<(), E> {
    let origin = extract_origin(url).ok_or(E::PermissionDenied)?;
    if origin == "tauri://localhost" || origin == "http://tauri.localhost" {
        return Ok(());
    }
    if let Some(allowed) = policy.exact_dev_loopback_origin.as_deref() {
        if is_exact_loopback_origin(allowed) && origin == allowed {
            return Ok(());
        }
    }
    Err(E::PermissionDenied)
}

fn extract_origin(url: &str) -> Option<&str> {
    let scheme_end = url.find("://")?;
    let rest = &url[scheme_end + 3..];
    if rest.is_empty() {
        return None;
    }
    let auth_len = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    if auth_len == 0 || rest[..auth_len].contains('@') {
        return None;
    }
    Some(&url[..scheme_end + 3 + auth_len])
}

pub fn is_exact_loopback_origin(origin: &str) -> bool {
    let Some(authority) = origin.strip_prefix("http://") else {
        return false;
    };
    if authority.contains(['/', '?', '#', '@', '*']) {
        return false;
    }
    let Some((host, port)) = authority.rsplit_once(':') else {
        return false;
    };
    matches!(host, "127.0.0.1" | "localhost" | "[::1]") && port.parse::<u16>().is_ok_and(|p| p > 0)
}
