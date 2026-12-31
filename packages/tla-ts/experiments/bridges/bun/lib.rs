//! Experiment: a C ABI over `bun_sema`'s `Services`.
//!
//! `Services` borrows the checker and ends when `Request::after_file` returns. So the thread that checks doesn't
//! return: it answers calls from inside `after_file` until `tla_close`.

use bun_sema::check::Checker;
use bun_sema::check::services::tla::{TlaOut, TlaState};
use bun_sema::program::FileId;
use std::cell::UnsafeCell;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::thread::Thread;

const STARTING: u32 = 0;
const IDLE: u32 = 1;
const ASKED: u32 = 2;
const ANSWERED: u32 = 3;
const CLOSING: u32 = 4;
const ENDED: u32 = 5;

/// About 20 microseconds. A caller that asks again sooner never pays for a wake-up.
const SPINS: u32 = 20_000;

struct Call {
    op: u32,
    arguments: [u32; 4],
    text: *const u8,
    length: usize,
    result: i64,
}

pub struct Bridge {
    state: AtomicU32,
    is_parked: AtomicBool,
    call: UnsafeCell<Call>,
    out: *mut u8,
    capacity: usize,
    server: UnsafeCell<Option<Thread>>,
}

// SAFETY: `state` hands `call` and `out` from one thread to the other.
unsafe impl Sync for Bridge {}
unsafe impl Send for Bridge {}

impl Bridge {
    fn answer(&self, checker: &mut Checker<'_, '_>, file: FileId) {
        let mut state = TlaState::default();
        let mut out = TlaOut { words: Vec::new(), bytes: Vec::new() };
        // The driver may run this on a pool thread of its own.
        // SAFETY: the opener only reads this after the state leaves `STARTING`.
        unsafe { *self.server.get() = Some(std::thread::current()) };
        checker.with_services(file, None, |services| {
            self.state.store(IDLE, Ordering::Release);
            loop {
                let mut spins = 0;
                loop {
                    match self.state.load(Ordering::Acquire) {
                        ASKED => break,
                        CLOSING => return,
                        _ => {}
                    }
                    spins += 1;
                    if spins < SPINS {
                        std::hint::spin_loop();
                        continue;
                    }
                    self.is_parked.store(true, Ordering::SeqCst);
                    if !matches!(self.state.load(Ordering::SeqCst), ASKED | CLOSING) {
                        std::thread::park();
                    }
                    self.is_parked.store(false, Ordering::SeqCst);
                    spins = 0;
                }
                // SAFETY: the caller waits for `ANSWERED`.
                let call = unsafe { &mut *self.call.get() };
                let text = match call.length {
                    0 => &[][..],
                    // SAFETY: the caller keeps the text until the answer.
                    length => unsafe { std::slice::from_raw_parts(call.text, length) },
                };
                call.result = catch_unwind(AssertUnwindSafe(|| {
                    services.tla_query(&mut state, call.op, call.arguments, text, &mut out)
                }))
                .unwrap_or(-2);
                let words = out.words.len() * 4;
                if words + out.bytes.len() > self.capacity {
                    call.result = -4;
                } else {
                    // SAFETY: `out` has `capacity` bytes, and the words come first.
                    unsafe {
                        std::ptr::copy_nonoverlapping(out.words.as_ptr().cast(), self.out, words);
                        std::ptr::copy_nonoverlapping(out.bytes.as_ptr(), self.out.add(words), out.bytes.len());
                    }
                }
                self.state.store(ANSWERED, Ordering::Release);
            }
        });
    }

    fn wake(&self) {
        if self.is_parked.load(Ordering::SeqCst) {
            // SAFETY: written before the state left `STARTING`.
            if let Some(server) = unsafe { &*self.server.get() } {
                server.unpark();
            }
        }
    }
}

struct Lazy(bool);

/// `arguments`: the working directory, the directory of `lib.*.d.ts`, and then `tsc`'s arguments, one to a line.
/// `lazy`: checks nothing up front, like `createProgram`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tla_open(
    arguments: *const u8,
    length: usize,
    lazy: u32,
    out: *mut u8,
    capacity: usize,
) -> *mut Bridge {
    // SAFETY: the caller passes a slice.
    let arguments = unsafe { std::slice::from_raw_parts(arguments, length) }.to_vec();
    let bridge: &'static Bridge = Box::leak(Box::new(Bridge {
        state: AtomicU32::new(STARTING),
        is_parked: AtomicBool::new(false),
        call: UnsafeCell::new(Call { op: 0, arguments: [0; 4], text: std::ptr::null(), length: 0, result: 0 }),
        out,
        capacity,
        server: UnsafeCell::new(None),
    }));
    let lazy = Lazy(lazy != 0);
    let spawned = std::thread::Builder::new().stack_size(64 << 20).spawn(move || {
        bun_sema_standalone::native::set_stack_size(63 << 20);
        run(bridge, &arguments, &lazy);
        bridge.state.store(ENDED, Ordering::Release);
    });
    if spawned.is_err() {
        return std::ptr::null_mut();
    }
    loop {
        match bridge.state.load(Ordering::Acquire) {
            STARTING => std::thread::yield_now(),
            ENDED => return std::ptr::null_mut(),
            _ => return std::ptr::from_ref(bridge).cast_mut(),
        }
    }
}

fn run(bridge: &'static Bridge, arguments: &[u8], lazy: &Lazy) {
    let mut lines = arguments.split(|&it| it == b'\n');
    let (cwd, libs) = (lines.next().unwrap_or_default(), lines.next().unwrap_or_default());
    let flags: Vec<&[u8]> = lines.filter(|it| !it.is_empty()).collect();
    let command_line = bun_sema_driver::parse_command_line(&flags, cwd);
    let has_answered = AtomicBool::new(false);
    let after_file = |checker: &mut Checker<'_, '_>, file: FileId| {
        if !has_answered.swap(true, Ordering::Relaxed) {
            bridge.answer(checker, file);
        }
    };
    let request = bun_sema_driver::Request {
        compiler_options: &command_line.compiler_options,
        cwd,
        project: command_line.project.as_deref(),
        listed_projects: None,
        build: false,
        errors: &command_line.errors,
        paths: &command_line.paths,
        are_entry_points: false,
        threads: 1,
        libs: bun_sema_driver::Libs::Directory(libs),
        progress: None,
        order: 1,
        plan_options: bun_sema_driver::PlanOptions {
            checks_only_requested_paths: true,
            skips_file_diagnostics: lazy.0,
            ..Default::default()
        },
        script_kinds: &[],
        script_kinds_by_extension: &[],
        conditions: &[],
        stops_like_tsc: false,
        uses_typescript_wording: true,
        after_file: Some(&after_file),
    };
    let provided = bun_sema_driver::host::Provided::default();
    let report = catch_unwind(AssertUnwindSafe(|| {
        bun_sema_driver::check_provided_then(&request, provided, |report| report.files_loaded)
    }));
    if !has_answered.load(Ordering::Relaxed) {
        eprintln!("tla_sema_bridge: no file was checked: {report:?}");
    }
}

/// # Safety
/// Only from one thread at a time.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tla_call(
    bridge: *mut Bridge,
    op: u32,
    a: u32,
    b: u32,
    c: u32,
    d: u32,
    text: *const u8,
    length: usize,
) -> i64 {
    // SAFETY: `tla_open` returned it.
    let bridge = unsafe { &*bridge };
    if bridge.state.load(Ordering::Acquire) != IDLE {
        return -5;
    }
    // SAFETY: the server doesn't read `call` in `IDLE`.
    let call = unsafe { &mut *bridge.call.get() };
    (call.op, call.arguments, call.text, call.length) = (op, [a, b, c, d], text, length);
    bridge.state.store(ASKED, Ordering::SeqCst);
    bridge.wake();
    loop {
        match bridge.state.load(Ordering::Acquire) {
            ANSWERED => break,
            ENDED => return -5,
            _ => std::hint::spin_loop(),
        }
    }
    let result = call.result;
    bridge.state.store(IDLE, Ordering::Release);
    result
}

/// # Safety
/// `tla_open` returned `bridge`, and no call is running.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tla_close(bridge: *mut Bridge) {
    // SAFETY: as above.
    let bridge = unsafe { &*bridge };
    bridge.state.store(CLOSING, Ordering::SeqCst);
    bridge.wake();
    while bridge.state.load(Ordering::Acquire) != ENDED {
        std::thread::yield_now();
    }
}
