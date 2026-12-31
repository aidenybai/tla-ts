//! Experiment: hosts a `tsrs --api` session inside the calling process, behind a C ABI.
//! A request runs on the caller's thread. A filesystem callback from a loader thread is handed back to it.

use std::ffi::c_void;
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex};
use std::thread::ThreadId;

use tsrs_api::adapter::ClientConnAdapter;
use tsrs_api::{Handler as _, Response, Session, SessionOptions};
use tsrs_api_transport::{CallbackConfig, CallbackFs, Caller, TransportError};
use tsrs_vfs::{FS, bundled, osvfs};


/// Runs a JS callback and passes its JSON result to `tsrs_reply`.
type Callback = extern "C" fn(user: *mut c_void, name: *const u8, name_len: usize, params: *const u8, params_len: usize);

enum Event {
    Call(String, Vec<u8>, Sender<Result<Vec<u8>, String>>),
    Done,
}

struct Host {
    callback: Callback,
    user: *mut c_void,
    thread: ThreadId,
    reply: Mutex<Result<Vec<u8>, String>>,
    events: Mutex<Sender<Event>>,
}
// SAFETY: `callback` and `user` are only touched on `thread`.
unsafe impl Send for Host {}
unsafe impl Sync for Host {}

impl Host {
    fn invoke(&self, name: &str, params: &[u8]) -> Result<Vec<u8>, String> {
        (self.callback)(self.user, name.as_ptr(), name.len(), params.as_ptr(), params.len());
        std::mem::replace(&mut *self.reply.lock().unwrap(), Ok(Vec::new()))
    }
}

struct HostCaller(Arc<Host>);
impl Caller for HostCaller {
    fn call(&self, method: &str, params: Option<&[u8]>) -> Result<Vec<u8>, TransportError> {
        let params = params.unwrap_or_default();
        let result = if std::thread::current().id() == self.0.thread {
            self.0.invoke(method, params)
        } else {
            let (reply, answer) = channel();
            let event = Event::Call(method.to_string(), params.to_vec(), reply);
            self.0.events.lock().unwrap().send(event).map_err(|_| TransportError::Closed(None))?;
            answer.recv().map_err(|_| TransportError::Closed(None))?
        };
        result.map_err(TransportError::Unexpected)
    }
    fn notify(&self, _method: &str, _params: Option<&[u8]>) -> Result<(), TransportError> {
        Ok(())
    }
}

pub struct Bridge {
    session: Arc<Session>,
    host: Arc<Host>,
    events: Receiver<Event>,
    has_callbacks: bool,
    result: Vec<u8>,
}

/// # Safety
/// `text` must point to `len` bytes of UTF-8.
unsafe fn view<'a>(text: *const u8, len: usize) -> &'a [u8] {
    if len == 0 { &[] } else { unsafe { std::slice::from_raw_parts(text, len) } }
}

/// `config` is the working directory, then a line of comma-separated callback names.
/// # Safety
/// `config` must point to `len` bytes of UTF-8; `user` must outlive the bridge.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tsrs_open(config: *const u8, len: usize, callback: Callback, user: *mut c_void) -> *mut Bridge {
    let config = String::from_utf8_lossy(unsafe { view(config, len) }).into_owned();
    let (cwd, names) = config.split_once('\n').unwrap_or((&config, ""));
    let names: Vec<String> = names.split(',').filter(|n| !n.is_empty()).map(str::to_string).collect();
    let Ok(callbacks) = CallbackConfig::parse(&names) else { return std::ptr::null_mut() };
    let base: Arc<dyn FS> = Arc::new(bundled::wrap_fs(osvfs::fs()));
    let case_sensitive = osvfs::fs().use_case_sensitive_file_names();
    let callback_fs = Arc::new(CallbackFs::new(base, &callbacks, Some(case_sensitive)));
    let (send, events) = channel();
    let host = Arc::new(Host {
        callback, user, thread: std::thread::current().id(),
        reply: Mutex::new(Ok(Vec::new())), events: Mutex::new(send),
    });
    let caller: Arc<dyn Caller> = Arc::new(HostCaller(Arc::clone(&host)));
    callback_fs.set_connection(Arc::clone(&caller));
    let fs: Arc<dyn FS> = callback_fs;
    let session = Session::new(SessionOptions::new(cwd.to_string(), bundled::default_lib_path(), fs, true));
    session.set_connection(Arc::new(ClientConnAdapter(caller)));
    Box::into_raw(Box::new(Bridge { session, host, events, has_callbacks: !names.is_empty(), result: Vec::new() }))
}

fn run(session: &Session, method: &str, params: &[u8]) -> (i32, Vec<u8>) {
    let answer = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| session.handle_request(method, params)));
    match answer {
        Ok(Ok(Response::Json(text))) => (0, text.into_bytes()),
        Ok(Ok(Response::Binary(bytes))) => (1, bytes),
        Ok(Err(error)) => (2, error.to_string().into_bytes()),
        Err(_) => (2, b"panic in tsrs".to_vec()),
    }
}

/// Returns 0 for JSON, 1 for bytes and 2 for an error. `*out` stays valid until the next request.
/// # Safety
/// All pointers must be valid; call it on the thread that called `tsrs_open`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tsrs_request(
    bridge: *mut Bridge, method: *const u8, method_len: usize, params: *const u8, params_len: usize,
    out: *mut *const u8, out_len: *mut usize,
) -> i32 {
    let bridge = unsafe { &mut *bridge };
    let method = std::str::from_utf8(unsafe { view(method, method_len) }).unwrap_or_default();
    let params = unsafe { view(params, params_len) };
    let is_loading = bridge.has_callbacks && matches!(method, "createSnapshot" | "updateSnapshot" | "parseConfigFile" | "batchRequests");
    let (status, result) = if is_loading {
        std::thread::scope(|scope| {
            let session = &bridge.session;
            let host = &bridge.host;
            let worker = std::thread::Builder::new().stack_size(256 << 20).spawn_scoped(scope, move || {
                let answer = run(session, method, params);
                let _ = host.events.lock().unwrap().send(Event::Done);
                answer
            }).expect("spawns a loader thread");
            while let Ok(Event::Call(name, params, reply)) = bridge.events.recv() {
                let _ = reply.send(bridge.host.invoke(&name, &params));
            }
            worker.join().unwrap_or_else(|_| (2, b"panic in tsrs".to_vec()))
        })
    } else {
        run(&bridge.session, method, params)
    };
    bridge.result = result;
    unsafe {
        *out = bridge.result.as_ptr();
        *out_len = bridge.result.len();
    }
    status
}

/// # Safety
/// Only call it from inside `Callback`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tsrs_reply(bridge: *mut Bridge, is_error: i32, text: *const u8, len: usize) {
    let bytes = unsafe { view(text, len) }.to_vec();
    let host = unsafe { &(*bridge).host };
    *host.reply.lock().unwrap() =
        if is_error == 0 { Ok(bytes) } else { Err(String::from_utf8_lossy(&bytes).into_owned()) };
}

/// # Safety
/// `bridge` must come from `tsrs_open` and not be used again.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tsrs_close(bridge: *mut Bridge) {
    let bridge = unsafe { Box::from_raw(bridge) };
    bridge.session.close();
}
