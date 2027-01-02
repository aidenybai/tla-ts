mod allocator;
mod ast;
mod check;
mod dump;
mod errors;
mod js;
mod lexer;
mod parser;
mod pcal;
mod sany;

use std::fs;
use std::hint::black_box;
use std::path::Path;
use std::process::ExitCode;

#[global_allocator]
static ALLOCATOR: allocator::PoolAllocator = allocator::PoolAllocator::new();

fn read_source(path: &str) -> String {
    let bytes = fs::read(path).unwrap_or_else(|error| panic!("cannot read {path}: {error}"));
    String::from_utf8_lossy(&bytes).into_owned()
}

fn write_dumps(list_path: &str, out_directory: &str) {
    fs::create_dir_all(out_directory).unwrap_or_else(|error| panic!("cannot create {out_directory}: {error}"));
    let list = read_source(list_path);
    for (index, path) in list.lines().filter(|line| !line.is_empty()).enumerate() {
        let source = read_source(path);
        let dump = dump::dump_result(&parser::parse_module(&source));
        let out_path = Path::new(out_directory).join(format!("{index:04}.txt"));
        fs::write(&out_path, dump).unwrap_or_else(|error| panic!("cannot write {}: {error}", out_path.display()));
    }
}

const LIBRARY_DIRECTORIES: [&str; 2] =
    ["/Users/aidenybai/Developer/vendor/tlapm/library", "/Users/aidenybai/Developer/vendor/CommunityModules/modules"];

fn get_module_directories(path: &str) -> Vec<&Path> {
    let mut directories = vec![Path::new(path).parent().unwrap_or(Path::new(""))];
    directories.extend(LIBRARY_DIRECTORIES.iter().map(Path::new));
    directories
}

fn write_sany_xml(list_path: &str, out_directory: &str) {
    fs::create_dir_all(out_directory).unwrap_or_else(|error| panic!("cannot create {out_directory}: {error}"));
    let list = read_source(list_path);
    for (index, path) in list.lines().filter(|line| !line.is_empty()).enumerate() {
        let output = match sany::report::get_sany_xml_report(path, &get_module_directories(path), true) {
            sany::report::SanyXmlResult::Report(lines) => format!("{}\n", lines.join("\n")),
            sany::report::SanyXmlResult::Thrown { class, message } => format!("THROWN {class} {message}\n"),
            sany::report::SanyXmlResult::Unsupported(message) => format!("UNSUPPORTED {message}\n"),
        };
        let out_path = Path::new(out_directory).join(format!("{index:04}.txt"));
        fs::write(&out_path, output).unwrap_or_else(|error| panic!("cannot write {}: {error}", out_path.display()));
    }
}

fn get_front_end_verdict(path: &str) -> (String, Option<String>) {
    let entries = match sany::report::parse_specification_entries(path, &get_module_directories(path)).1 {
        Ok(entries) => entries,
        Err(sany::parse::SanyFailure::Fatal { .. }) => return ("unparsed\tSANY rejects the parse".to_string(), None),
        Err(sany::parse::SanyFailure::Unsupported(message)) => return (format!("unparsed\t{message}"), None),
    };
    let names: Vec<&'static str> = entries.iter().map(|entry| entry.source.module.name).collect();
    let linted: Vec<&'static str> = names.into_iter().filter(|name| !check::lint::UNLINTED_MODULES.contains(name)).collect();
    let is_clean = check::lint::is_lint_clean(&entries, &linted);
    let sources: Vec<_> = entries.into_iter().map(|entry| entry.source).collect();
    let front_end = check::front_end::check_front_end(&sources);
    let analyzed = check::lint::analyze_specification(&sources, is_clean);
    let full = match &analyzed {
        Ok(report) if report.is_failed => "errors",
        Ok(report) if report.text.contains("*** Warnings") => "warnings",
        Ok(report) if !report.lint_warnings.is_empty() => "lint",
        Ok(_) => "clean",
        Err(_) => "unsupported",
    };
    let verdict = match front_end {
        Err(reason) => return (format!("rejected\t{full}\t{reason}"), None),
        Ok(()) if !is_clean => return (format!("rejected\t{full}\tnot lint-clean"), None),
        Ok(()) => format!("accepted\t{full}"),
    };
    let text = check::lint::accept_specification(&sources).text;
    match analyzed {
        Ok(report) if !report.is_failed && report.text == text => (verdict, None),
        analyzed => {
            let analyzed = analyzed.map(|report| report.text).map_err(|error| error.message);
            (format!("unsound\t{full}"), Some(format!("{path}\n--- accept\n{text}--- analyze\n{analyzed:?}\n")))
        }
    }
}

fn write_front_end_diff(list_path: &str, out_directory: &str) {
    fs::create_dir_all(out_directory).unwrap_or_else(|error| panic!("cannot create {out_directory}: {error}"));
    let list = read_source(list_path);
    let mut verdicts = String::new();
    let mut counts: std::collections::BTreeMap<String, usize> = std::collections::BTreeMap::new();
    for (index, path) in list.lines().filter(|line| !line.is_empty()).enumerate() {
        let (verdict, report) = std::panic::catch_unwind(|| get_front_end_verdict(path))
            .unwrap_or_else(|_panic| ("panic".to_string(), Some(format!("{path}\n"))));
        if let Some(report) = report {
            let report_path = Path::new(out_directory).join(format!("{index:05}.report"));
            fs::write(&report_path, report).unwrap_or_else(|error| panic!("cannot write {}: {error}", report_path.display()));
        }
        *counts.entry(verdict.split('\t').next().unwrap_or_default().to_string()).or_default() += 1;
        verdicts.push_str(&format!("{path}\t{verdict}\n"));
    }
    let verdicts_path = Path::new(out_directory).join("verdicts.tsv");
    fs::write(&verdicts_path, verdicts).unwrap_or_else(|error| panic!("cannot write {}: {error}", verdicts_path.display()));
    println!("{counts:?}");
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(String::as_str) == Some("--dump") {
        write_dumps(&args[1], &args[2]);
        return ExitCode::SUCCESS;
    }
    if args.first().map(String::as_str) == Some("--sany-xml") {
        write_sany_xml(&args[1], &args[2]);
        return ExitCode::SUCCESS;
    }
    if args.first().map(String::as_str) == Some("--front-end-diff") {
        let (list, out) = (args[1].clone(), args[2].clone());
        let differ = std::thread::Builder::new().stack_size(check::STACK_SIZE).spawn(move || write_front_end_diff(&list, &out));
        return if differ.map(|handle| handle.join().is_ok()).unwrap_or(false) { ExitCode::SUCCESS } else { ExitCode::FAILURE };
    }
    if args.first().map(String::as_str) == Some("--sany-parse") {
        for path in &args[1..] {
            black_box(sany::report::parse_specification_file(path, &get_module_directories(path)).1.is_ok());
        }
        return ExitCode::SUCCESS;
    }
    if args.first().map(String::as_str) == Some("--sany") {
        for path in &args[1..] {
            black_box(sany::report::get_sany_xml_report(path, &get_module_directories(path), false));
        }
        return ExitCode::SUCCESS;
    }
    if args.first().map(String::as_str) != Some("--parse") {
        let checker = std::thread::Builder::new().stack_size(check::STACK_SIZE).spawn(move || check::run_tlc(&args));
        return match checker.map(|handle| handle.join()) {
            Ok(Ok(code)) => ExitCode::from(code),
            _ => ExitCode::from(101),
        };
    }
    let mut failures = 0;
    for path in &args[1..] {
        let source = read_source(path);
        if black_box(parser::parse_module(&source)).is_err() {
            failures += 1;
        }
    }
    if failures > 0 {
        ExitCode::FAILURE
    } else {
        ExitCode::SUCCESS
    }
}
