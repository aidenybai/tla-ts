use super::ast::{format_pcal_algorithm, get_pcal_location, get_pcal_version_number, PcalAlgorithm, PCAL_VERSION_WEIGHT};
use super::parse::{parse_pcal_algorithm, PcalSession};
use super::tokenize::create_pcal_char_reader;
use super::translate::translate_pcal_algorithm;
use super::unicode::{is_decimal_digit, is_letter};
use super::{PcalError, PcalException, PcalFatalError, PcalRuntimeError};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PcalValidationResult {
    NoPluscalExists,
    NoTranslationExists,
    NoPcalChecksumsExist,
    TlaDivergenceExists,
    PcalDivergenceExists,
    ErrorEncountered,
    NoDivergence,
}

fn add_result(results: &mut Vec<PcalValidationResult>, result: PcalValidationResult) {
    if !results.contains(&result) {
        results.push(result);
    }
}

fn is_space(byte: u8) -> bool {
    matches!(byte, b' ' | b'\t' | b'\n' | 0x0b | 0x0c | b'\r')
}

struct PcalPatternCursor<'a> {
    bytes: &'a [u8],
    position: usize,
}

impl PcalPatternCursor<'_> {
    fn skip_spaces(&mut self) -> usize {
        let start = self.position;
        while self.position < self.bytes.len() && is_space(self.bytes[self.position]) {
            self.position += 1;
        }
        self.position - start
    }

    fn accept_literal(&mut self, literal: &str) -> bool {
        if self.bytes[self.position..].starts_with(literal.as_bytes()) {
            self.position += literal.len();
            return true;
        }
        false
    }

    fn accept_letters(&mut self, letters: &str) -> bool {
        let end = self.position + letters.len();
        if end > self.bytes.len() || !self.bytes[self.position..end].eq_ignore_ascii_case(letters.as_bytes()) {
            return false;
        }
        self.position = end;
        true
    }

    fn accept_checksum_name(&mut self, argument: &str, optional: &str) -> bool {
        if !self.accept_letters("ch") {
            return false;
        }
        self.accept_letters("ec");
        if !self.accept_letters("ksum") || !self.accept_literal("(") {
            return false;
        }
        let (first, rest) = argument.split_at(1);
        if !self.accept_letters(first) {
            return false;
        }
        self.accept_letters(optional);
        if !self.accept_letters(rest) {
            return false;
        }
        if argument == "tla" {
            self.accept_literal("+");
        }
        self.accept_literal(")")
    }

    fn accept_checksum_value(&mut self) -> Option<Option<String>> {
        if self.accept_literal("=") {
            self.skip_spaces();
            if !self.accept_literal("\"") {
                return None;
            }
            let start = self.position;
            while self.position < self.bytes.len() && self.bytes[self.position].is_ascii_hexdigit() {
                self.position += 1;
            }
            let value = String::from_utf8_lossy(&self.bytes[start..self.position]).into_owned();
            return if self.accept_literal("\"") { Some(Some(value)) } else { None };
        }
        if self.accept_literal("\\in") {
            self.skip_spaces();
            return if self.accept_literal("STRING") { Some(None) } else { None };
        }
        None
    }
}

struct PcalChecksums {
    pcal: Option<String>,
    tla: Option<String>,
}

fn match_checksum_pattern_at(bytes: &[u8], start: usize) -> Option<PcalChecksums> {
    let mut cursor = PcalPatternCursor { bytes, position: start };
    if !cursor.accept_literal("\\* BEGIN TRANSLATION") || cursor.skip_spaces() == 0 || !cursor.accept_literal("(") {
        return None;
    }
    cursor.skip_spaces();
    if !cursor.accept_checksum_name("pcal", "lus") {
        return None;
    }
    cursor.skip_spaces();
    let pcal = cursor.accept_checksum_value()?;
    cursor.skip_spaces();
    if !cursor.accept_literal("/\\") {
        return None;
    }
    cursor.skip_spaces();
    if !cursor.accept_checksum_name("tla", "") {
        return None;
    }
    cursor.skip_spaces();
    let tla = cursor.accept_checksum_value()?;
    cursor.skip_spaces();
    if !cursor.accept_literal(")") {
        return None;
    }
    Some(PcalChecksums { pcal, tla })
}

fn match_checksum_pattern(line: &str) -> Option<PcalChecksums> {
    let bytes = line.as_bytes();
    (0..bytes.len()).find_map(|start| match_checksum_pattern_at(bytes, start))
}

fn get_crc32(bytes: &[u8]) -> u32 {
    let mut table = [0u32; 256];
    for (index, entry) in table.iter_mut().enumerate() {
        let mut value = index as u32;
        for _bit in 0..8 {
            value = if value & 1 == 1 { 0xedb8_8320 ^ (value >> 1) } else { value >> 1 };
        }
        *entry = value;
    }
    let mut crc = 0xffff_ffffu32;
    for byte in bytes {
        crc = table[((crc ^ u32::from(*byte)) & 0xff) as usize] ^ (crc >> 8);
    }
    crc ^ 0xffff_ffff
}

fn get_checksum(text: &str) -> String {
    format!("{:x}", get_crc32(text.as_bytes()))
}

fn report_unrecoverable_error(session: &mut PcalSession, message: &str) {
    session.log.push(format!("\nUnrecoverable error:\n -- {message}.\n"));
}

fn report_pcal_error(session: &mut PcalSession, error: &PcalError) {
    let message = match &error.node {
        Some(node) if node.line != 0 => format!("{}\n    at {}", error.message, get_pcal_location(node)),
        _ => error.message.clone(),
    };
    report_unrecoverable_error(session, &message);
}

fn get_utf16(text: &str) -> Vec<u16> {
    text.encode_utf16().collect()
}

fn remove_tabs(lines: &[String]) -> Vec<Vec<u16>> {
    lines
        .iter()
        .map(|line| {
            let mut result: Vec<u16> = Vec::with_capacity(line.len() + 1);
            if line.contains('\t') {
                for character in line.chars() {
                    if character == '\t' {
                        let spaces = 8 - (result.len() % 8);
                        result.extend(std::iter::repeat_n(u16::from(b' '), spaces));
                    } else {
                        result.extend(character.encode_utf16(&mut [0; 2]).iter());
                    }
                }
            } else {
                result.extend(line.encode_utf16());
            }
            result.push(u16::from(b' '));
            result
        })
        .collect()
}

fn get_index_of(line: &[u16], text: &str) -> Option<usize> {
    let needle = get_utf16(text);
    if needle.len() > line.len() {
        return None;
    }
    (0..=line.len() - needle.len()).find(|start| line[*start..].starts_with(&needle))
}

fn find_token_pair(lines: &[Vec<u16>], start: i64, first: &str, second: &str) -> i64 {
    for index in start.max(0) as usize..lines.len() {
        let line = &lines[index];
        let Some(column) = get_index_of(line, first) else { continue };
        let after_first = column + first.len();
        let spaces = line[after_first..].iter().position(|unit| *unit != u16::from(b' '));
        if spaces.is_some_and(|spaces| Some(after_first + spaces) == get_index_of(line, second)) {
            return index as i64;
        }
    }
    -1
}

struct PcalSearchLocation {
    line: usize,
    column: usize,
}

fn goto_next_non_space<'a>(lines: &'a [Vec<u16>], location: &mut PcalSearchLocation) -> &'a [u16] {
    while location.line < lines.len() {
        let line = &lines[location.line];
        while location.column < line.len() && line[location.column] == u16::from(b' ') {
            location.column += 1;
        }
        if location.column < line.len() {
            return line;
        }
        location.line += 1;
        location.column = 0;
    }
    &[]
}

fn get_next_delimiter(line: &[u16], column: usize, delimiters: &str) -> usize {
    let delimiters = get_utf16(delimiters);
    let mut end = column;
    while end < line.len() && !delimiters.contains(&line[end]) {
        end += 1;
    }
    end
}

fn is_id_char(character: char) -> bool {
    let code_point = character as u32;
    is_letter(code_point) || is_decimal_digit(code_point) || character == '_'
}

fn is_letter_unit(unit: u16) -> bool {
    !(0xd800..=0xdfff).contains(&unit) && (unit == u16::from(b'_') || is_letter(u32::from(unit)))
}

fn find_token(lines: &[Vec<u16>], location: &mut PcalSearchLocation, token: &str) -> bool {
    let token = get_utf16(token);
    while location.line < lines.len() {
        let line = goto_next_non_space(lines, location);
        if line.get(location.column..).is_some_and(|rest| rest.starts_with(&token)) {
            let end = location.column + token.len();
            if end >= line.len() || !is_letter_unit(line[end]) {
                location.column = get_next_delimiter(line, end, " ");
                return true;
            }
        }
        location.column = get_next_delimiter(line, location.column, " ");
    }
    false
}

fn report_command_line_error(session: &mut PcalSession, message: &str) {
    report_unrecoverable_error(session, &format!("Command-line error: {message}."));
}

fn is_label_root(argument: &str) -> bool {
    let mut characters = argument.chars();
    characters.next().is_some_and(|first| first.is_ascii_alphabetic())
        && characters.all(|character| character.is_ascii_alphanumeric() || character == '_')
}

fn is_integer(argument: &str) -> bool {
    let digits = argument.strip_prefix(['+', '-']).unwrap_or(argument);
    !digits.is_empty() && digits.chars().all(|character| character.is_ascii_digit())
}

fn set_fairness(session: &mut PcalSession, is_first_fairness: &mut bool, option: &str) -> bool {
    if *is_first_fairness {
        session.params.fairness_option = String::new();
        *is_first_fairness = false;
    }
    if !session.params.fairness_option.is_empty() {
        report_command_line_error(session, "Can only have one of -wf, -sf, -wfNext, and -nof options");
        return false;
    }
    session.params.fairness_option = option.to_string();
    true
}

fn process_option_arguments(session: &mut PcalSession, args: &[String]) {
    let mut is_first_fairness = true;
    let mut is_explicit_nof = false;
    let mut index = 0;
    while index < args.len() {
        let option = args[index].as_str();
        let argument = args.get(index + 1);
        match option {
            "-spec" | "spec" | "-myspec" | "myspec" => {
                let is_myspec = option.ends_with("myspec");
                if is_myspec {
                    session.params.myspec_option = true;
                } else {
                    session.params.spec_option = true;
                }
                if session.params.spec_option && session.params.myspec_option {
                    report_command_line_error(
                        session,
                        "\nCan have at most one of the options -spec, -myspec, -spec2, -myspec2, writeAST",
                    );
                    return;
                }
                if argument.is_none() {
                    let name = if is_myspec { "myspec" } else { "spec" };
                    report_command_line_error(session, &format!("Specification name must follow `-{name}' option"));
                    return;
                }
                index += 1;
            }
            "-termination" | "termination" => session.params.check_termination = true,
            "-noold" | "-nocfg" | "-noDoneDisjunct" | "noDoneDisjunct" => {}
            "-wf" | "wf" | "-sf" | "sf" | "-wfNext" | "wfNext" | "-nof" | "nof" => {
                if !set_fairness(session, &mut is_first_fairness, option.strip_prefix('-').unwrap_or(option)) {
                    return;
                }
                if option.ends_with("nof") {
                    is_explicit_nof = true;
                }
            }
            "-label" | "label" => session.params.label_flag = true,
            "-labelRoot" | "labelRoot" => {
                let Some(argument) = argument else {
                    report_command_line_error(session, "Label root must follow `-labelRoot' option");
                    return;
                };
                if !is_label_root(argument) {
                    report_command_line_error(
                        session,
                        "Label root must be a valid PlusCal identifier (must start with a letter and contain only letters, numbers, and underscores)",
                    );
                    return;
                }
                session.params.label_root = argument.clone();
                index += 1;
            }
            "-version" | "version" => {
                let Some(argument) = argument else {
                    report_command_line_error(session, "Version number must follow `-version' option");
                    return;
                };
                let version = get_pcal_version_number(argument);
                if version < 0.0 || version > PCAL_VERSION_WEIGHT as f64 {
                    let message = if version < 0.0 {
                        format!("Illegal version {argument} specified.")
                    } else {
                        format!("Specified version {argument} later than current version 1.12")
                    };
                    report_unrecoverable_error(session, &message);
                    report_command_line_error(session, "Bad version number");
                    return;
                }
                session.params.input_version_number = version as i64;
                index += 1;
            }
            "-lineWidth" => {
                let is_wide = argument.is_some_and(|argument| {
                    is_integer(argument) && argument.parse::<f64>().is_ok_and(|width| width >= 60.0)
                });
                if !is_wide {
                    report_command_line_error(session, "Integer value at least 60 must follow `-lineWidth' option");
                    return;
                }
                index += 1;
            }
            _ => {
                report_command_line_error(session, &format!("Unknown or illegal option in options statement: {option}"));
                return;
            }
        }
        index += 1;
    }
    if session.params.check_termination && session.params.fairness_option.is_empty() && !is_explicit_nof {
        session.params.fairness_option = "wf".to_string();
    }
}

fn process_options(session: &mut PcalSession, lines: &[Vec<u16>], location: &mut PcalSearchLocation) {
    goto_next_non_space(lines, location);
    location.column += "options".len();
    let after_options = goto_next_non_space(lines, location);
    if !after_options.get(location.column..).is_some_and(|rest| rest.first() == Some(&u16::from(b'('))) {
        report_unrecoverable_error(session, "`PlusCal options' not followed by '('");
        return;
    }
    location.column += 1;
    let mut args = Vec::new();
    loop {
        let line = goto_next_non_space(lines, location);
        if location.line >= lines.len() || line[location.column] == u16::from(b')') {
            break;
        }
        if line[location.column] == u16::from(b',') {
            location.column += 1;
            continue;
        }
        let end = get_next_delimiter(line, location.column, " ,)");
        args.push(String::from_utf16_lossy(&line[location.column..end]));
        location.column = end;
    }
    if location.line >= lines.len() {
        report_unrecoverable_error(session, "No closing ')' found in options statement");
        return;
    }
    process_option_arguments(session, &args);
}

fn uncomment(lines: &mut [Vec<u16>], start_line: usize, start_column: usize) -> Option<PcalError> {
    let open_comment = get_utf16("(*");
    let close_comment = get_utf16("*)");
    let line_comment = get_utf16("\\*");
    let space = u16::from(b' ');
    let backslash = u16::from(b'\\');
    let quote = u16::from(b'"');
    let mut depth = 0;
    let mut is_done = false;
    let mut index = start_line;
    while !is_done && index < lines.len() {
        let line = &lines[index];
        let start = if index == start_line { start_column } else { 0 };
        let mut output: Vec<u16> = line[..start.min(line.len())].to_vec();
        let mut is_in_string = false;
        let mut column = start;
        while !is_done && column < line.len() {
            let character = line[column];
            let pair = &line[column..(column + 2).min(line.len())];
            if pair == open_comment.as_slice() && !is_in_string {
                depth += 1;
                output.extend([space, space]);
                column += 2;
                continue;
            }
            if pair == close_comment.as_slice() && !is_in_string && depth == 0 {
                output.extend_from_slice(pair);
                is_done = true;
                column += 1;
                continue;
            }
            if pair == close_comment.as_slice() && !is_in_string {
                depth -= 1;
                output.extend([space, space]);
                column += 2;
                continue;
            }
            if depth > 0 {
                output.push(space);
                column += 1;
                continue;
            }
            if is_in_string && character == backslash && pair.len() == 2 {
                output.extend_from_slice(pair);
                column += 2;
                continue;
            }
            if !is_in_string && pair == line_comment.as_slice() {
                output.push(space);
                break;
            }
            if character == quote {
                is_in_string = !is_in_string;
            }
            output.push(character);
            column += 1;
        }
        if is_in_string {
            return Some(PcalError { message: format!("Unterminated string in line {}", index + 1), node: None });
        }
        lines[index] = output;
        index += 1;
    }
    None
}

fn throw_index_out_of_bounds(index: i64, size: usize) -> PcalFatalError {
    let capacity = 10.0 * 2f64.powf(0f64.max((size as f64 / 10.0).log2().ceil()));
    PcalFatalError::Runtime(PcalRuntimeError {
        message: format!(
            "java.lang.ArrayIndexOutOfBoundsException: Index {index} out of bounds for length {}",
            capacity as i64
        ),
    })
}

fn is_module_end(line: &[u16]) -> bool {
    !line.is_empty() && line.iter().all(|unit| *unit == u16::from(b'='))
}

pub fn validate_pcal_module(
    session: &mut PcalSession,
    specification_text: &[String],
) -> Result<Vec<PcalValidationResult>, PcalFatalError> {
    if !specification_text.iter().any(|line| line.find("algorithm").is_some_and(|index| index > 0)) {
        return Ok(vec![PcalValidationResult::NoPluscalExists]);
    }
    let mut lines = remove_tabs(specification_text);
    let mut search_location = PcalSearchLocation { line: 0, column: 0 };
    while find_token(&lines, &mut search_location, "PlusCal") {
        let line = goto_next_non_space(&lines, &mut search_location);
        let rest = String::from_utf16_lossy(&line[search_location.column.min(line.len())..]);
        let rest_length = rest.encode_utf16().count();
        let id_end = rest.chars().position(|character| !is_id_char(character)).unwrap_or(rest_length);
        if rest.starts_with("options") && id_end == 7 {
            process_options(session, &lines, &mut search_location);
            break;
        }
    }
    let mut begin_line = 0;
    let mut begin_column: i64 = -1;
    let mut is_fair = false;
    while begin_line < lines.len() {
        let line = &lines[begin_line];
        if is_module_end(line) {
            break;
        }
        let algorithm_column = get_index_of(line, "--algorithm");
        let fair_column = get_index_of(line, "--fair");
        if let Some(algorithm_column) = algorithm_column {
            begin_column = (algorithm_column + "--algorithm".len()) as i64;
            break;
        }
        if let Some(fair_column) = fair_column {
            begin_column = (fair_column + "--fair".len()) as i64;
            is_fair = true;
            break;
        }
        begin_line += 1;
    }
    let mut results = Vec::new();
    let translation_line = find_token_pair(&lines, 0, "BEGIN", "TRANSLATION");
    if translation_line == -1 {
        add_result(&mut results, PcalValidationResult::NoTranslationExists);
    }
    let end_translation_line = find_token_pair(&lines, translation_line + 1, "END", "TRANSLATION");
    if end_translation_line == -1 {
        add_result(&mut results, PcalValidationResult::NoTranslationExists);
    }
    if translation_line == -1 && end_translation_line == -1 {
        return Ok(results);
    }
    if begin_column == -1 {
        add_result(&mut results, PcalValidationResult::NoPluscalExists);
        return Ok(results);
    }
    let begin_column = begin_column as usize;
    if let Some(uncomment_error) = uncomment(&mut lines, begin_line, begin_column) {
        report_pcal_error(session, &uncomment_error);
        return Ok(vec![PcalValidationResult::ErrorEncountered]);
    }
    let mut ast: Option<PcalAlgorithm> = None;
    // HACK: Validator reports these exceptions and goes on to compare the checksums.
    let outcome = match parse_pcal_algorithm(session, create_pcal_char_reader(&lines, begin_line, begin_column), is_fair)
    {
        Ok(mut result) => {
            let outcome = translate_pcal_algorithm(&mut result, &mut session.log);
            ast = Some(result.ast);
            outcome
        }
        Err(error) => Err(error),
    };
    match outcome {
        Ok(()) => {}
        Err(PcalException::Error(error)) => report_pcal_error(session, &error),
        Err(PcalException::Runtime(error)) => return Err(PcalFatalError::Runtime(error)),
        Err(PcalException::Bug(error)) => return Err(PcalFatalError::Bug(error)),
    }
    if translation_line == -1 {
        return Err(throw_index_out_of_bounds(-1, lines.len()));
    }
    let translation_text = String::from_utf16_lossy(&lines[translation_line as usize]);
    let Some(checksums) = match_checksum_pattern(&translation_text) else {
        add_result(&mut results, PcalValidationResult::NoPcalChecksumsExist);
        return Ok(results);
    };
    // pcal.trans checksums the string "fair" for a --fair algorithm.
    let algorithm_text = if is_fair {
        Some("fair".to_string())
    } else {
        ast.as_ref().map(|ast| format_pcal_algorithm(ast, session.params.input_version_number))
    };
    if let Some(pcal_checksum) = &checksums.pcal {
        if algorithm_text.is_none_or(|text| *pcal_checksum != get_checksum(&text)) {
            add_result(&mut results, PcalValidationResult::PcalDivergenceExists);
        }
    }
    if let Some(tla_checksum) = &checksums.tla {
        if end_translation_line == -1 {
            return Err(PcalFatalError::Runtime(PcalRuntimeError {
                message: format!(
                    "java.lang.IllegalArgumentException: fromIndex({}) > toIndex(-1)",
                    translation_line + 1
                ),
            }));
        }
        let translation = specification_text[(translation_line + 1) as usize..end_translation_line as usize].concat();
        if *tla_checksum != get_checksum(&translation) {
            add_result(&mut results, PcalValidationResult::TlaDivergenceExists);
        }
    }
    Ok(if results.is_empty() { vec![PcalValidationResult::NoDivergence] } else { results })
}
