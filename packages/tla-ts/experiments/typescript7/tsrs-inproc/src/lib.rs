//! The tsrs API session behind a C ABI: one request is one direct call on the caller's thread.
use std::cell::RefCell;
use std::sync::Arc;
use tsrs_api::{Handler, Response, Session, SessionOptions};
use tsrs_api_transport::{CallbackConfig, CallbackFs};
use tsrs_vfs::{FS, bundled, osvfs};

thread_local! {
    static SESSION: RefCell<Option<Arc<Session>>> = const { RefCell::new(None) };
    static RESPONSE: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

/// # Safety
/// `cwd` points to `len` readable bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ts_start(cwd: *const u8, len: u32) -> u32 {
    let cwd = String::from_utf8_lossy(unsafe { std::slice::from_raw_parts(cwd, len as usize) }).into_owned();
    let base: Arc<dyn FS> = Arc::new(bundled::wrap_fs(osvfs::fs()));
    let Ok(config) = CallbackConfig::parse::<String>(&[]) else { return 1 };
    let fs: Arc<dyn FS> = Arc::new(CallbackFs::new(base, &config, Some(cfg!(target_os = "linux"))));
    let mut options = SessionOptions::new(cwd, bundled::default_lib_path(), fs, true);
    options.content_mapper_spawner = Some(Arc::new(tsrs_contentmapper::ProcessSpawner));
    SESSION.with(|slot| *slot.borrow_mut() = Some(Session::new(options)));
    0
}

/// Returns 4 for a response and 5 for an error; `ts_response_length` and `ts_copy_response` read the bytes.
/// # Safety
/// `buffer` points to `method_length + payload_length` readable bytes: the method name, then the JSON parameters.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ts_request(buffer: *const u8, method_length: u32, payload_length: u32) -> u32 {
    let bytes = unsafe { std::slice::from_raw_parts(buffer, (method_length + payload_length) as usize) };
    let (method, payload) = bytes.split_at(method_length as usize);
    let session = SESSION.with(|slot| slot.borrow().clone()).expect("ts_start runs first");
    let (kind, body) = match session.handle_request(std::str::from_utf8(method).expect("method is UTF-8"), payload) {
        Ok(Response::Json(text)) => (4, text.into_bytes()),
        Ok(Response::Binary(data)) => (4, data),
        Err(error) => (5, error.to_string().into_bytes()),
    };
    RESPONSE.with(|slot| *slot.borrow_mut() = body);
    kind
}

#[unsafe(no_mangle)]
pub extern "C" fn ts_response_length() -> u32 { RESPONSE.with(|slot| slot.borrow().len() as u32) }

/// # Safety
/// `target` has room for `ts_response_length()` bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn ts_copy_response(target: *mut u8) {
    RESPONSE.with(|slot| { let body = slot.borrow(); unsafe { std::ptr::copy_nonoverlapping(body.as_ptr(), target, body.len()) } });
}
