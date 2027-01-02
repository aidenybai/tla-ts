use std::fs;
use std::path::Path;

use crate::sany::generation::GenerationError;
use crate::sany::generator::{generate_sany_specification, ParsedSource};
use crate::sany::levels::LevelChecker;
use crate::sany::nodes::{format_sany_location, MessageLocation, SanyMessage};
use crate::ast::Module;
use crate::parser::parse_sany_module;
use crate::pcal::{create_pcal_session, validate_pcal_module, PcalSession, PcalValidationResult};
use crate::sany::parse::{extract_module, parse_sany_specification, split_lines, ParsedSanySource, SanyFailure};
use crate::sany::source::SourceFile;
use crate::sany::standard::get_standard_module;
use crate::sany::xml::export_sany_xml;

fn leak(text: String) -> &'static str {
    Box::leak(text.into_boxed_str())
}

pub fn read_text(path: &Path) -> Option<String> {
    fs::read(path).ok().map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
}

pub fn format_message(message: &SanyMessage) -> String {
    format!("{}\n\n{}", format_sany_location(&message.location), message.text)
}

fn format_errors(messages: &[SanyMessage]) -> String {
    let errors: Vec<&SanyMessage> = messages.iter().filter(|message| !message.is_warning).collect();
    let warnings: Vec<&SanyMessage> = messages.iter().filter(|message| message.is_warning).collect();
    let mut text = String::new();
    if !errors.is_empty() {
        text.push_str(&format!("*** Errors: {}\n\n", errors.len()));
    }
    for error in errors {
        text.push_str(&format!("{}\n\n\n", format_message(error)));
    }
    if !warnings.is_empty() {
        text.push_str(&format!("*** Warnings: {}\n\n", warnings.len()));
    }
    for warning in warnings {
        text.push_str(&format!("{}\n\n\n", format_message(warning)));
    }
    text
}

pub enum SanyXmlResult {
    Report(Vec<String>),
    Thrown { class: &'static str, message: String },
    Unsupported(String),
}

pub fn parse_specification_file(
    path: &str,
    directories: &[&Path],
) -> (&'static str, Result<Vec<ParsedSource>, SanyFailure>) {
    let (name, parsed) = parse_specification_entries(path, directories);
    (name, parsed.map(|sources| sources.into_iter().map(|entry| entry.source).collect()))
}

pub fn parse_specification_entries(
    path: &str,
    directories: &[&Path],
) -> (&'static str, Result<Vec<ParsedSanySource>, SanyFailure>) {
    let name = Path::new(path).file_name().and_then(|name| name.to_str()).unwrap_or(path);
    let name: &'static str = leak(name.strip_suffix(".tla").unwrap_or(name).to_string());
    let source = leak(read_text(Path::new(path)).unwrap_or_else(|| panic!("cannot read {path}")));
    let mut load_module = |module_name: &str| -> Option<&'static str> {
        let standard = get_standard_module(module_name);
        let file = directories
            .iter()
            .map(|directory| directory.join(format!("{module_name}.tla")))
            .find(|candidate| candidate.exists())
            .and_then(|candidate| read_text(&candidate))
            .map(leak);
        let extracted = if file.is_none() && standard.is_none() { extract_module(source, module_name).map(leak) } else { None };
        file.or(extracted).or(standard)
    };
    (name, parse_sany_specification(source, name, &mut load_module, &[], &mut |_name| {}, &mut |_name| None))
}

pub fn get_sany_xml_report(path: &str, directories: &[&Path], is_exported: bool) -> SanyXmlResult {
    let (name, parsed) = parse_specification_file(path, directories);
    let mut text = String::new();
    let mut is_failed = false;
    let parsed = match parsed {
        Ok(parsed) => parsed,
        Err(SanyFailure::Unsupported(message)) => return SanyXmlResult::Unsupported(message),
        Err(SanyFailure::Fatal { message, location, parse_error }) => {
            if let Some(parse_error) = parse_error {
                text.push_str(&format!("{parse_error}\n"));
            }
            let fatal = SanyMessage {
                location: location.map_or(MessageLocation::Unknown, MessageLocation::Module),
                text: message,
                is_warning: false,
                code: None,
            };
            text.push_str(&format!("\nFatal errors while parsing TLA+ spec in file {name}\n\n"));
            text.push_str(&format!("{}\n", format_message(&fatal)));
            text.push_str(&format!("{}\n", format_errors(&[fatal])));
            return SanyXmlResult::Report(vec!["FAILED true".to_string(), "TEXT".to_string(), text]);
        }
    };
    let files: Vec<SourceFile<'_, 'static>> =
        parsed.iter().map(|source| SourceFile::new(source.module.name, source.text, &source.tokens)).collect();
    let generated = generate_sany_specification(&parsed, &files, |generation, module| {
        if generation.messages.iter().all(|message| message.is_warning) {
            LevelChecker { arena: &mut generation.arena, messages: &mut generation.messages }.check_module_levels(module);
        }
        let messages = &generation.messages;
        if messages.iter().any(|message| !message.is_warning) {
            is_failed = true;
        }
        let errors: Vec<&SanyMessage> = messages.iter().filter(|message| !message.is_warning).collect();
        if errors.is_empty() {
            return;
        }
        text.push_str(&format!("Semantic errors:\n\n*** Errors: {}\n\n", errors.len()));
        for error in errors {
            text.push_str(&format!("{}\n\n\n", format_message(error)));
        }
    });
    let (mut generation, modules) = match generated {
        Ok(generated) => generated,
        Err(GenerationError::Syntax(message)) => return SanyXmlResult::Thrown { class: "TlaSyntaxError", message },
    };
    let mut lines = vec![format!("FAILED {is_failed}"), "TEXT".to_string(), text, "MESSAGES".to_string()];
    for message in &generation.messages {
        lines.push(format!(
            "{}{} {}\n{}",
            if message.is_warning { "warning" } else { "error" },
            message.code.map(|code| format!(" {code}")).unwrap_or_default(),
            format_sany_location(&message.location),
            message.text
        ));
    }
    if !is_failed && is_exported {
        match export_sany_xml(&mut generation.arena, &modules) {
            Ok(xml) => {
                lines.push("XML".to_string());
                lines.push(xml);
            }
            Err(error) => lines.push(format!("XML ERROR {} {}", error.class, error.message)),
        }
    }
    SanyXmlResult::Report(lines)
}

struct ValidatedModule {
    name: &'static str,
    text: &'static str,
    lines: Option<(usize, usize)>,
    extendees: Vec<&'static str>,
    source: Option<ParsedSource>,
}

pub struct PcalValidator {
    session: PcalSession,
    loaded_modules: Vec<ValidatedModule>,
    pub parse_messages: Vec<SanyMessage>,
    pub output: Vec<String>,
}

fn get_extendees<'m>(module: &Module<'m>) -> Vec<&'m str> {
    let mut inner_names = vec![];
    let mut extendees = vec![];
    let mut pending = vec![module];
    while let Some(current) = pending.pop() {
        inner_names.push(current.name);
        extendees.extend(current.extends.iter().copied());
        pending.extend(current.modules.iter().rev());
    }
    extendees.into_iter().filter(|extendee| !inner_names.contains(extendee)).collect()
}

impl PcalValidator {
    pub fn new() -> PcalValidator {
        PcalValidator { session: create_pcal_session(), loaded_modules: vec![], parse_messages: vec![], output: vec![] }
    }

    pub fn validate(&mut self, module_name: &str) -> Result<(), String> {
        let Some(loaded) = self.loaded_modules.iter().find(|loaded| loaded.name == module_name) else {
            return Ok(());
        };
        let Some((start_line, end_line)) = loaded.lines else {
            return Ok(());
        };
        let file_lines = split_lines(loaded.text);
        let end = end_line.min(file_lines.len());
        let lines: Vec<String> =
            file_lines[(start_line - 1).min(end)..end].iter().map(|line| line.to_string()).collect();
        let results = validate_pcal_module(&mut self.session, &lines);
        for line in self.session.take_log() {
            self.output.push(format!("{line}\n"));
        }
        let results = results.map_err(|error| error.get_message().to_string())?;
        let is_tla_changed = results.contains(&PcalValidationResult::TlaDivergenceExists);
        let is_pcal_changed = results.contains(&PcalValidationResult::PcalDivergenceExists);
        let is_error = results.contains(&PcalValidationResult::ErrorEncountered);
        let one_change = if is_tla_changed == is_pcal_changed {
            None
        } else {
            Some(format!(
                "The {} in module {module_name} has changed since its last translation.",
                if is_tla_changed { "TLA+ translation" } else { "PlusCal algorithm" }
            ))
        };
        let text = if is_tla_changed && is_pcal_changed {
            Some(format!(
                "Both the PlusCal algorithm and its TLA+ translation in module {module_name} have changed since the last translation."
            ))
        } else {
            one_change.or_else(|| {
                is_error.then(|| format!("An unexpected problem was encountered attempting to validate the specification for {module_name}"))
            })
        };
        let Some(text) = text else {
            return Ok(());
        };
        let is_warning = !is_error || is_tla_changed || is_pcal_changed;
        if self.parse_messages.iter().any(|message| message.text == text) {
            return Ok(());
        }
        self.parse_messages.push(SanyMessage {
            location: MessageLocation::Module(module_name.to_string()),
            text,
            is_warning,
            code: None,
        });
        Ok(())
    }

    pub fn load_validated_module(&mut self, module_name: &str, text: &'static str) -> Result<(), String> {
        if self.loaded_modules.iter().any(|loaded| loaded.name == module_name) {
            return Ok(());
        }
        let Ok(parsed) = parse_sany_module(text) else {
            return Ok(());
        };
        if parsed.module.name != module_name {
            return Ok(());
        }
        let extender_count =
            self.loaded_modules.iter().filter(|loaded| loaded.extendees.contains(&module_name)).count();
        let lines = parsed.module.location.range.map(|range| {
            (parsed.tokens[range.start as usize].line as usize, parsed.tokens[range.end as usize].line as usize)
        });
        let extendees = get_extendees(&parsed.module);
        self.loaded_modules.push(ValidatedModule {
            name: parsed.module.name,
            text,
            lines,
            extendees: extendees.clone(),
            source: Some(ParsedSource { text, module: parsed.module, tokens: parsed.tokens }),
        });
        for _ in 0..extender_count {
            self.validate(module_name)?;
        }
        for item in extendees {
            if item != module_name && self.loaded_modules.iter().any(|loaded| loaded.name == item) {
                self.validate(item)?;
            }
        }
        Ok(())
    }

    pub fn take_parsed_source(&mut self, module_name: &str) -> Option<ParsedSource> {
        self.loaded_modules.iter_mut().find(|loaded| loaded.name == module_name)?.source.take()
    }

    pub fn get_parse_warnings(&self, name: &str) -> Option<String> {
        let warnings: Vec<&SanyMessage> = self.parse_messages.iter().filter(|message| message.is_warning).collect();
        if warnings.is_empty() {
            return None;
        }
        let mut text = format!("Warnings ({}) during syntax parsing of {name}:\n\n\n", warnings.len());
        for warning in warnings {
            text.push_str(&format!("{}\n\n\n\n", format_message(warning)));
        }
        Some(text)
    }
}
