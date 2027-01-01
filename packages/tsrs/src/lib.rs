//! Runs a `tsrs --api` session inside Node.

use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;

use napi::bindgen_prelude::{Buffer, Either, FnArgs, FunctionRef};
use napi::{Env, Error, Result};
use napi_derive::napi;
use tsrs_api::adapter::ClientConnAdapter;
use tsrs_api::{Handler as _, Response, Session, SessionOptions};
use tsrs_api_transport::{CallbackConfig, CallbackFs, Caller, TransportError};
use tsrs_vfs::{FS, bundled, osvfs};

#[global_allocator]
static ALLOCATOR: mimalloc_safe::MiMalloc = mimalloc_safe::MiMalloc;

/// The stack tsrs gives its own checker threads, whose recursion follows the types of the program.
const STACK_SIZE: usize = 512 << 20;

type Answer = std::result::Result<Response, String>;

struct Call {
    name: String,
    params: String,
    reply: Sender<std::result::Result<String, String>>,
}

enum Event {
    Call(Call),
    /// The answer of the request at a depth.
    Done(usize, Answer),
}

struct Request {
    method: String,
    params: Vec<u8>,
}

/// Hands the callbacks of tsrs's threads to the thread that runs JavaScript.
struct HostCaller(Mutex<Sender<Event>>);

impl Caller for HostCaller {
    fn call(
        &self,
        name: &str,
        params: Option<&[u8]>,
    ) -> std::result::Result<Vec<u8>, TransportError> {
        let (reply, answer) = channel();
        let params = String::from_utf8_lossy(params.unwrap_or_default()).into_owned();
        self.0
            .lock()
            .map_err(|_| TransportError::Closed(None))?
            .send(Event::Call(Call {
                name: name.to_string(),
                params,
                reply,
            }))
            .map_err(|_| TransportError::Closed(None))?;
        answer
            .recv()
            .map_err(|_| TransportError::Closed(None))?
            .map(String::into_bytes)
            .map_err(TransportError::Unexpected)
    }

    fn notify(
        &self,
        _name: &str,
        _params: Option<&[u8]>,
    ) -> std::result::Result<(), TransportError> {
        Ok(())
    }
}

struct Worker {
    requests: Sender<Request>,
    thread: JoinHandle<()>,
}

#[napi]
pub struct Host {
    session: Arc<Session>,
    /// One thread for each depth of requests: a callback may ask for more while its own request waits.
    workers: RefCell<Vec<Worker>>,
    depth: Cell<usize>,
    /// Answers that came while a request inside the one they belong to waited for its own.
    finished: RefCell<HashMap<usize, Answer>>,
    send_event: Sender<Event>,
    events: Receiver<Event>,
    callback: FunctionRef<FnArgs<(String, String)>, String>,
}

fn start_session(cwd: String, names: &[String], events: &Sender<Event>) -> Result<Arc<Session>> {
    let callbacks =
        CallbackConfig::parse(names).map_err(|error| Error::from_reason(error.to_string()))?;
    let is_case_sensitive = osvfs::fs().use_case_sensitive_file_names();
    let base: Arc<dyn FS> = Arc::new(bundled::wrap_fs(osvfs::fs()));
    let files = Arc::new(CallbackFs::new(base, &callbacks, Some(is_case_sensitive)));
    let caller: Arc<dyn Caller> = Arc::new(HostCaller(Mutex::new(events.clone())));
    files.set_connection(Arc::clone(&caller));
    let session = Session::new(SessionOptions::new(
        cwd,
        bundled::default_lib_path(),
        files,
        true,
    ));
    session.set_connection(Arc::new(ClientConnAdapter(caller)));
    Ok(session)
}

fn start_worker(session: Arc<Session>, events: Sender<Event>, depth: usize) -> Result<Worker> {
    let (requests, received) = channel::<Request>();
    let nesting = u32::try_from(depth).map_err(|error| Error::from_reason(error.to_string()))?;
    let thread = std::thread::Builder::new()
        .name("tsrs".to_string())
        .stack_size(STACK_SIZE)
        .spawn(move || {
            while let Ok(request) = received.recv() {
                let answer = catch_unwind(AssertUnwindSafe(|| {
                    session.handle_nested_request(&request.method, &request.params, nesting)
                }))
                .map_or_else(
                    |_| Err(format!("tsrs panicked in {}", request.method)),
                    |answer| answer.map_err(|error| error.to_string()),
                );
                if events.send(Event::Done(depth, answer)).is_err() {
                    break;
                }
            }
        })?;
    Ok(Worker { requests, thread })
}

fn get_closed_error() -> Error {
    Error::from_reason("tsrs stopped")
}

#[napi]
impl Host {
    /// Opens a session whose file system asks `callback` about each name in `callback_names`.
    #[napi(constructor)]
    pub fn new(
        cwd: String,
        callback_names: Vec<String>,
        callback: FunctionRef<FnArgs<(String, String)>, String>,
    ) -> Result<Self> {
        let (send_event, events) = channel();
        let session = start_session(cwd, &callback_names, &send_event)?;
        Ok(Self {
            session,
            workers: RefCell::default(),
            depth: Cell::new(0),
            finished: RefCell::default(),
            send_event,
            events,
            callback,
        })
    }

    /// Answers a request with JSON text or, for a syntax tree, with bytes.
    #[napi]
    pub fn request(
        &self,
        env: Env,
        method: String,
        params: String,
    ) -> Result<Either<String, Buffer>> {
        let depth = self.depth.get();
        if depth == self.workers.borrow().len() {
            let worker = start_worker(Arc::clone(&self.session), self.send_event.clone(), depth)?;
            self.workers.borrow_mut().push(worker);
        }
        self.workers.borrow()[depth]
            .requests
            .send(Request {
                method,
                params: params.into_bytes(),
            })
            .map_err(|_| get_closed_error())?;
        self.depth.set(depth + 1);
        let answer = self.wait(&env, depth);
        self.depth.set(depth);
        match answer? {
            Response::Json(text) => Ok(Either::A(text)),
            Response::Binary(bytes) => Ok(Either::B(bytes.into())),
        }
    }

    /// Runs the callbacks of every request until the answer of the one at `depth` comes. tsrs loads files on many
    /// threads, so the callback of an outer request may run, and ask for more, before an inner one ends.
    fn wait(&self, env: &Env, depth: usize) -> Result<Response> {
        let mut failure = None;
        loop {
            if let Some(answer) = self.finished.borrow_mut().remove(&depth) {
                return failure.map_or_else(|| answer.map_err(Error::from_reason), Err);
            }
            match self.events.recv().map_err(|_| get_closed_error())? {
                Event::Call(call) => {
                    let result = self
                        .callback
                        .borrow_back(env)
                        .and_then(|callback| callback.call(FnArgs::from((call.name, call.params))));
                    let reply = result.map_err(|error| {
                        let reason = error.to_string();
                        failure.get_or_insert(error);
                        reason
                    });
                    call.reply.send(reply).map_err(|_| get_closed_error())?;
                }
                Event::Done(finished, answer) => {
                    self.finished.borrow_mut().insert(finished, answer);
                }
            }
        }
    }

    /// Frees every program of the session.
    #[napi]
    pub fn close(&self) -> Result<()> {
        for worker in self.workers.take() {
            drop(worker.requests);
            worker.thread.join().map_err(|_| get_closed_error())?;
        }
        self.session.close();
        Ok(())
    }
}
