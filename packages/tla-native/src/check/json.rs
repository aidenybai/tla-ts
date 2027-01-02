use std::fmt::Write;
use std::fs;
use std::io;
use std::path::Path;

use super::errors::{evaluation_error, unsupported, CheckError, CheckErrorKind, CheckResult};
use super::value::{
    create_function, format_value, get_java_class_name, get_lambda_conversion_error, get_module_argument_error, get_sequence_elements, is_overridden_set,
    is_printed_like_tlc, is_set_value, to_finite_set, FunctionClass, FunctionValue, Interner, Value,
};

fn to_json_string(text: &str) -> String {
    let mut output = String::with_capacity(text.len() + 2);
    output.push('"');
    for character in text.chars() {
        match character {
            '"' => output.push_str("\\\""),
            '\\' => output.push_str("\\\\"),
            '\u{8}' => output.push_str("\\b"),
            '\u{c}' => output.push_str("\\f"),
            '\n' => output.push_str("\\n"),
            '\r' => output.push_str("\\r"),
            '\t' => output.push_str("\\t"),
            '\u{2028}' | '\u{2029}' => {
                let _ = write!(output, "\\u{:04x}", character as u32);
            }
            _ if (character as u32) < 0x20 => {
                let _ = write!(output, "\\u{:04x}", character as u32);
            }
            _ => output.push(character),
        }
    }
    output.push('"');
    output
}

fn to_array_json(elements: &[Value]) -> CheckResult<String> {
    let mut parts = Vec::with_capacity(elements.len());
    for element in elements {
        parts.push(to_json(element)?);
    }
    Ok(format!("[{}]", parts.join(",")))
}

fn to_object_json(function: &FunctionValue) -> CheckResult<String> {
    let is_written_order = function.is_written && !function.domain.iter().all(|key| matches!(key, Value::Int(_)));
    if is_written_order {
        return Err(unsupported("TLC's written order of the keys of a function it converts to JSON"));
    }
    let mut parts = Vec::with_capacity(function.domain.len());
    for (key, value) in function.domain.iter().zip(function.range.iter()) {
        let name = match key {
            Value::Str(string) => to_json_string(&string.text),
            _ if is_printed_like_tlc(key) => to_json_string(&format_value(key)),
            _ => return Err(unsupported("TLC's printing of a key of a function it converts to JSON")),
        };
        parts.push(format!("{name}:{}", to_json(value)?));
    }
    Ok(format!("{{{}}}", parts.join(",")))
}

fn to_function_json(value: &Value, function: &FunctionValue) -> CheckResult<String> {
    match get_sequence_elements(value) {
        Some(elements) => to_array_json(elements),
        None => to_object_json(function),
    }
}

fn get_unsupported_type_error(value: &Value) -> CheckResult<String> {
    let class = get_java_class_name(value).ok_or_else(|| unsupported("TLC's Java class of a value it cannot convert to JSON"))?;
    Err(evaluation_error(format!("Cannot convert value: unsupported value type tlc2.value.impl.{class}")))
}

pub fn to_json(value: &Value) -> CheckResult<String> {
    match value {
        Value::Str(string) => Ok(to_json_string(&string.text)),
        Value::Int(number) => Ok(number.to_string()),
        Value::Bool(boolean) => Ok(boolean.to_string()),
        Value::Model(model) => Ok(to_json_string(&model.name)),
        Value::Function(function) if function.class == Some(FunctionClass::Record) => to_object_json(function),
        _ => to_json_array(value),
    }
}

pub fn to_json_array(value: &Value) -> CheckResult<String> {
    match value {
        Value::Lambda(lambda) => Err(get_lambda_conversion_error(lambda)),
        Value::Function(function) if function.class == Some(FunctionClass::Tuple) => to_array_json(&function.range),
        Value::Function(function) if function.class != Some(FunctionClass::Record) => to_function_json(value, function),
        _ if is_set_value(value) && !is_overridden_set(value) => {
            let elements = to_finite_set(value).map_err(|error| match error.kind {
                CheckErrorKind::Evaluation => unsupported("TLC's error raised while its Json module enumerates a set"),
                _ => error,
            })?;
            to_array_json(&elements)
        }
        _ => get_unsupported_type_error(value),
    }
}

pub fn to_json_object(value: &Value) -> CheckResult<String> {
    match value {
        Value::Lambda(lambda) => Err(get_lambda_conversion_error(lambda)),
        Value::Function(function) if function.class == Some(FunctionClass::Record) => to_object_json(function),
        Value::Function(function) if function.class == Some(FunctionClass::Tuple) => {
            let mut parts = Vec::with_capacity(function.range.len());
            for (index, element) in function.range.iter().enumerate() {
                parts.push(format!("\"{index}\":{}", to_json(element)?));
            }
            Ok(format!("{{{}}}", parts.join(",")))
        }
        Value::Function(function) => to_function_json(value, function),
        _ => get_unsupported_type_error(value),
    }
}

enum JsonElement {
    Null,
    Bool(bool),
    Str(Vec<u16>),
    Number(String),
    Array(Vec<JsonElement>),
    Object(Vec<(Vec<u16>, JsonElement)>),
}

const SCOPE_EMPTY_ARRAY: u8 = 1;
const SCOPE_NONEMPTY_ARRAY: u8 = 2;
const SCOPE_EMPTY_OBJECT: u8 = 3;
const SCOPE_DANGLING_NAME: u8 = 4;
const SCOPE_NONEMPTY_OBJECT: u8 = 5;
const SCOPE_EMPTY_DOCUMENT: u8 = 6;
const SCOPE_NONEMPTY_DOCUMENT: u8 = 7;

const PEEKED_NONE: u8 = 0;
const PEEKED_BEGIN_OBJECT: u8 = 1;
const PEEKED_END_OBJECT: u8 = 2;
const PEEKED_BEGIN_ARRAY: u8 = 3;
const PEEKED_END_ARRAY: u8 = 4;
const PEEKED_TRUE: u8 = 5;
const PEEKED_FALSE: u8 = 6;
const PEEKED_NULL: u8 = 7;
const PEEKED_SINGLE_QUOTED: u8 = 8;
const PEEKED_DOUBLE_QUOTED: u8 = 9;
const PEEKED_UNQUOTED: u8 = 10;
const PEEKED_SINGLE_QUOTED_NAME: u8 = 12;
const PEEKED_DOUBLE_QUOTED_NAME: u8 = 13;
const PEEKED_UNQUOTED_NAME: u8 = 14;
const PEEKED_NUMBER: u8 = 16;
const PEEKED_EOF: u8 = 17;

const NUMBER_CHAR_NONE: u8 = 0;
const NUMBER_CHAR_SIGN: u8 = 1;
const NUMBER_CHAR_DIGIT: u8 = 2;
const NUMBER_CHAR_DECIMAL: u8 = 3;
const NUMBER_CHAR_FRACTION_DIGIT: u8 = 4;
const NUMBER_CHAR_EXPONENT_E: u8 = 5;
const NUMBER_CHAR_EXPONENT_SIGN: u8 = 6;
const NUMBER_CHAR_EXPONENT_DIGIT: u8 = 7;

const KEYWORDS: [(&str, &str, u8); 3] = [("true", "TRUE", PEEKED_TRUE), ("false", "FALSE", PEEKED_FALSE), ("null", "NULL", PEEKED_NULL)];

const BUFFER_SIZE: usize = 1024;
const NESTING_LIMIT: usize = 255;
const NON_EXECUTE_PREFIX: &str = ")]}'\n";
const MALFORMED_JSON_GUIDE: &str = "\nSee https://github.com/google/gson/blob/main/Troubleshooting.md#malformed-json";

fn is_unit(unit: Option<u16>, characters: &str) -> bool {
    unit.is_some_and(|unit| characters.encode_utf16().any(|character| character == unit))
}

fn to_text(units: &[u16]) -> CheckResult<String> {
    String::from_utf16(units).map_err(|_| unsupported("TLC's conversion of a JSON string with an unpaired surrogate"))
}

struct JsonReader {
    text: Vec<u16>,
    position: usize,
    line_number: usize,
    line_start: usize,
    is_lenient: bool,
    peeked: u8,
    peeked_number_length: usize,
    stack: Vec<u8>,
    path_names: Vec<Option<Vec<u16>>>,
    path_indices: Vec<usize>,
}

impl JsonReader {
    fn new(text: Vec<u16>) -> JsonReader {
        let byte_order_mark_length = usize::from(text.first() == Some(&0xfeff));
        JsonReader {
            text,
            position: byte_order_mark_length,
            line_number: 0,
            line_start: byte_order_mark_length,
            is_lenient: true,
            peeked: PEEKED_NONE,
            peeked_number_length: 0,
            stack: vec![SCOPE_EMPTY_DOCUMENT],
            path_names: vec![None],
            path_indices: vec![0],
        }
    }

    fn at(&self, index: usize) -> Option<u16> {
        self.text.get(index).copied()
    }

    fn get_path(&self) -> String {
        let mut path = String::from("$");
        for (index, scope) in self.stack.iter().enumerate() {
            match *scope {
                SCOPE_EMPTY_ARRAY | SCOPE_NONEMPTY_ARRAY => {
                    let _ = write!(path, "[{}]", self.path_indices[index]);
                }
                SCOPE_EMPTY_DOCUMENT | SCOPE_NONEMPTY_DOCUMENT => {}
                _ => {
                    path.push('.');
                    if let Some(name) = &self.path_names[index] {
                        path.push_str(&String::from_utf16_lossy(name));
                    }
                }
            }
        }
        path
    }

    fn get_location(&self) -> String {
        format!(" at line {} column {} path {}", self.line_number + 1, self.position - self.line_start + 1, self.get_path())
    }

    fn create_syntax_error(&self, message: &str) -> CheckError {
        evaluation_error(format!("com.google.gson.stream.MalformedJsonException: {message}{}{MALFORMED_JSON_GUIDE}", self.get_location()))
    }

    fn create_end_of_input_error(&self) -> CheckError {
        evaluation_error(format!("java.io.EOFException: End of input{}", self.get_location()))
    }

    fn check_lenient(&self) -> CheckResult<()> {
        if !self.is_lenient {
            return Err(self.create_syntax_error("Use JsonReader.setStrictness(Strictness.LENIENT) to accept malformed JSON"));
        }
        Ok(())
    }

    fn is_literal(&self, unit: Option<u16>) -> CheckResult<bool> {
        if is_unit(unit, "/\\;#=") {
            self.check_lenient()?;
            return Ok(false);
        }
        Ok(!is_unit(unit, "{}[]:, \t\u{c}\r\n"))
    }

    fn skip_to_end_of_line(&mut self) {
        while self.position < self.text.len() {
            let unit = self.text[self.position];
            self.position += 1;
            if unit == u16::from(b'\n') {
                self.line_number += 1;
                self.line_start = self.position;
                return;
            }
            if unit == u16::from(b'\r') {
                return;
            }
        }
    }

    fn skip_to(&mut self, target: &[u16]) -> bool {
        while self.position + target.len() <= self.text.len() {
            if self.text[self.position] == u16::from(b'\n') {
                self.line_number += 1;
                self.line_start = self.position + 1;
            } else if self.text[self.position..].starts_with(target) {
                return true;
            }
            self.position += 1;
        }
        false
    }

    fn next_non_whitespace(&mut self) -> CheckResult<Option<u16>> {
        while self.position < self.text.len() {
            let unit = self.text[self.position];
            self.position += 1;
            if unit == u16::from(b'\n') {
                self.line_number += 1;
                self.line_start = self.position;
            } else if unit == u16::from(b'/') {
                if self.position == self.text.len() {
                    return Ok(Some(unit));
                }
                self.check_lenient()?;
                let next = self.text[self.position];
                if next != u16::from(b'*') && next != u16::from(b'/') {
                    return Ok(Some(unit));
                }
                self.position += 1;
                if next == u16::from(b'/') {
                    self.skip_to_end_of_line();
                } else if self.skip_to(&[u16::from(b'*'), u16::from(b'/')]) {
                    self.position += 2;
                } else {
                    return Err(self.create_syntax_error("Unterminated comment"));
                }
            } else if unit == u16::from(b'#') {
                self.check_lenient()?;
                self.skip_to_end_of_line();
            } else if unit != u16::from(b' ') && unit != u16::from(b'\r') && unit != u16::from(b'\t') {
                return Ok(Some(unit));
            }
        }
        Ok(None)
    }

    fn next_non_whitespace_before_end(&mut self) -> CheckResult<u16> {
        match self.next_non_whitespace()? {
            Some(unit) => Ok(unit),
            None => Err(self.create_end_of_input_error()),
        }
    }

    fn peek_keyword(&mut self) -> CheckResult<u8> {
        let first = self.at(self.position);
        let Some(keyword) = KEYWORDS.iter().find(|keyword| {
            first == Some(u16::from(keyword.0.as_bytes()[0])) || first == Some(u16::from(keyword.1.as_bytes()[0]))
        }) else {
            return Ok(PEEKED_NONE);
        };
        let length = keyword.0.len();
        for index in 0..length {
            let unit = self.at(self.position + index);
            if unit != Some(u16::from(keyword.0.as_bytes()[index])) && unit != Some(u16::from(keyword.1.as_bytes()[index])) {
                return Ok(PEEKED_NONE);
            }
        }
        if self.position + length < self.text.len() && self.is_literal(self.at(self.position + length))? {
            return Ok(PEEKED_NONE);
        }
        self.position += length;
        Ok(keyword.2)
    }

    fn peek_number(&mut self) -> CheckResult<u8> {
        let mut last = NUMBER_CHAR_NONE;
        let mut is_leading_zero = false;
        let mut index = 0;
        while self.position + index < self.text.len() {
            if index == BUFFER_SIZE {
                return Ok(PEEKED_NONE);
            }
            let unit = self.text[self.position + index];
            if unit == u16::from(b'-') {
                if last == NUMBER_CHAR_NONE {
                    last = NUMBER_CHAR_SIGN;
                } else if last == NUMBER_CHAR_EXPONENT_E {
                    last = NUMBER_CHAR_EXPONENT_SIGN;
                } else {
                    return Ok(PEEKED_NONE);
                }
            } else if unit == u16::from(b'+') {
                if last != NUMBER_CHAR_EXPONENT_E {
                    return Ok(PEEKED_NONE);
                }
                last = NUMBER_CHAR_EXPONENT_SIGN;
            } else if unit == u16::from(b'e') || unit == u16::from(b'E') {
                if last != NUMBER_CHAR_DIGIT && last != NUMBER_CHAR_FRACTION_DIGIT {
                    return Ok(PEEKED_NONE);
                }
                last = NUMBER_CHAR_EXPONENT_E;
            } else if unit == u16::from(b'.') {
                if last != NUMBER_CHAR_DIGIT {
                    return Ok(PEEKED_NONE);
                }
                last = NUMBER_CHAR_DECIMAL;
            } else if unit < u16::from(b'0') || unit > u16::from(b'9') {
                if self.is_literal(Some(unit))? {
                    return Ok(PEEKED_NONE);
                }
                break;
            } else if last == NUMBER_CHAR_SIGN || last == NUMBER_CHAR_NONE {
                is_leading_zero = unit == u16::from(b'0');
                last = NUMBER_CHAR_DIGIT;
            } else if last == NUMBER_CHAR_DIGIT {
                if is_leading_zero {
                    return Ok(PEEKED_NONE);
                }
            } else if last == NUMBER_CHAR_DECIMAL {
                last = NUMBER_CHAR_FRACTION_DIGIT;
            } else if last == NUMBER_CHAR_EXPONENT_E || last == NUMBER_CHAR_EXPONENT_SIGN {
                last = NUMBER_CHAR_EXPONENT_DIGIT;
            }
            index += 1;
        }
        if index == BUFFER_SIZE {
            return Ok(PEEKED_NONE);
        }
        if last != NUMBER_CHAR_DIGIT && last != NUMBER_CHAR_FRACTION_DIGIT && last != NUMBER_CHAR_EXPONENT_DIGIT {
            return Ok(PEEKED_NONE);
        }
        self.peeked_number_length = index;
        Ok(PEEKED_NUMBER)
    }

    fn do_peek(&mut self) -> CheckResult<u8> {
        let top = self.stack.len() - 1;
        let peek_stack = self.stack[top];
        if peek_stack == SCOPE_EMPTY_ARRAY {
            self.stack[top] = SCOPE_NONEMPTY_ARRAY;
        } else if peek_stack == SCOPE_NONEMPTY_ARRAY {
            let unit = self.next_non_whitespace_before_end()?;
            if unit == u16::from(b']') {
                return Ok(PEEKED_END_ARRAY);
            }
            if unit == u16::from(b';') {
                self.check_lenient()?;
            } else if unit != u16::from(b',') {
                return Err(self.create_syntax_error("Unterminated array"));
            }
        } else if peek_stack == SCOPE_EMPTY_OBJECT || peek_stack == SCOPE_NONEMPTY_OBJECT {
            self.stack[top] = SCOPE_DANGLING_NAME;
            if peek_stack == SCOPE_NONEMPTY_OBJECT {
                let separator = self.next_non_whitespace_before_end()?;
                if separator == u16::from(b'}') {
                    return Ok(PEEKED_END_OBJECT);
                }
                if separator == u16::from(b';') {
                    self.check_lenient()?;
                } else if separator != u16::from(b',') {
                    return Err(self.create_syntax_error("Unterminated object"));
                }
            }
            let unit = self.next_non_whitespace_before_end()?;
            if unit == u16::from(b'"') {
                return Ok(PEEKED_DOUBLE_QUOTED_NAME);
            }
            if unit == u16::from(b'\'') {
                self.check_lenient()?;
                return Ok(PEEKED_SINGLE_QUOTED_NAME);
            }
            if unit == u16::from(b'}') {
                if peek_stack != SCOPE_NONEMPTY_OBJECT {
                    return Ok(PEEKED_END_OBJECT);
                }
                return Err(self.create_syntax_error("Expected name"));
            }
            self.check_lenient()?;
            self.position -= 1;
            if self.is_literal(Some(unit))? {
                return Ok(PEEKED_UNQUOTED_NAME);
            }
            return Err(self.create_syntax_error("Expected name"));
        } else if peek_stack == SCOPE_DANGLING_NAME {
            self.stack[top] = SCOPE_NONEMPTY_OBJECT;
            let unit = self.next_non_whitespace_before_end()?;
            if unit == u16::from(b'=') {
                self.check_lenient()?;
                if self.at(self.position) == Some(u16::from(b'>')) {
                    self.position += 1;
                }
            } else if unit != u16::from(b':') {
                return Err(self.create_syntax_error("Expected ':'"));
            }
        } else if peek_stack == SCOPE_EMPTY_DOCUMENT {
            if self.next_non_whitespace()?.is_none() {
                return Ok(PEEKED_EOF);
            }
            self.position -= 1;
            let prefix: Vec<u16> = NON_EXECUTE_PREFIX.encode_utf16().collect();
            if self.text[self.position..].starts_with(&prefix) {
                self.position += prefix.len();
            }
            self.stack[top] = SCOPE_NONEMPTY_DOCUMENT;
        } else if peek_stack == SCOPE_NONEMPTY_DOCUMENT {
            if self.next_non_whitespace()?.is_none() {
                return Ok(PEEKED_EOF);
            }
            self.check_lenient()?;
            self.position -= 1;
        }
        let Some(unit) = self.next_non_whitespace()? else {
            if peek_stack == SCOPE_EMPTY_DOCUMENT {
                return Ok(PEEKED_EOF);
            }
            return Err(self.create_end_of_input_error());
        };
        if unit == u16::from(b']') && peek_stack == SCOPE_EMPTY_ARRAY {
            return Ok(PEEKED_END_ARRAY);
        }
        if unit == u16::from(b']') || unit == u16::from(b';') || unit == u16::from(b',') {
            if peek_stack != SCOPE_EMPTY_ARRAY && peek_stack != SCOPE_NONEMPTY_ARRAY {
                return Err(self.create_syntax_error("Unexpected value"));
            }
            self.check_lenient()?;
            self.position -= 1;
            return Ok(PEEKED_NULL);
        }
        if unit == u16::from(b'\'') {
            self.check_lenient()?;
            return Ok(PEEKED_SINGLE_QUOTED);
        }
        if unit == u16::from(b'"') {
            return Ok(PEEKED_DOUBLE_QUOTED);
        }
        if unit == u16::from(b'[') {
            return Ok(PEEKED_BEGIN_ARRAY);
        }
        if unit == u16::from(b'{') {
            return Ok(PEEKED_BEGIN_OBJECT);
        }
        self.position -= 1;
        let keyword = self.peek_keyword()?;
        if keyword != PEEKED_NONE {
            return Ok(keyword);
        }
        let number = self.peek_number()?;
        if number != PEEKED_NONE {
            return Ok(number);
        }
        if !self.is_literal(self.at(self.position))? {
            return Err(self.create_syntax_error("Expected value"));
        }
        self.check_lenient()?;
        Ok(PEEKED_UNQUOTED)
    }

    fn peek(&mut self) -> CheckResult<u8> {
        if self.peeked == PEEKED_NONE {
            self.peeked = self.do_peek()?;
        }
        Ok(self.peeked)
    }

    fn read_escape_character(&mut self) -> CheckResult<u16> {
        if self.position == self.text.len() {
            return Err(self.create_syntax_error("Unterminated escape sequence"));
        }
        let escaped = self.text[self.position];
        self.position += 1;
        if escaped == u16::from(b'u') {
            if self.position + 4 > self.text.len() {
                return Err(self.create_syntax_error("Unterminated escape sequence"));
            }
            let digits = &self.text[self.position..self.position + 4];
            let value = String::from_utf16(digits).ok().filter(|text| text.bytes().all(|byte| byte.is_ascii_hexdigit())).and_then(|text| u16::from_str_radix(&text, 16).ok());
            let Some(value) = value else {
                return Err(self.create_syntax_error(&format!("Malformed Unicode escape \\u{}", String::from_utf16_lossy(digits))));
            };
            self.position += 4;
            return Ok(value);
        }
        let replacement = match escaped {
            0x74 => Some(0x09),
            0x62 => Some(0x08),
            0x6e => Some(0x0a),
            0x72 => Some(0x0d),
            0x66 => Some(0x0c),
            _ => None,
        };
        if let Some(replacement) = replacement {
            return Ok(replacement);
        }
        if escaped == u16::from(b'\n') {
            self.line_number += 1;
            self.line_start = self.position;
            return Ok(escaped);
        }
        if is_unit(Some(escaped), "'\"\\/") {
            return Ok(escaped);
        }
        Err(self.create_syntax_error("Invalid escape sequence"))
    }

    fn next_quoted_value(&mut self, quote: u8) -> CheckResult<Vec<u16>> {
        let mut result = vec![];
        let mut start = self.position;
        while self.position < self.text.len() {
            let unit = self.text[self.position];
            self.position += 1;
            if unit == u16::from(quote) {
                result.extend_from_slice(&self.text[start..self.position - 1]);
                return Ok(result);
            }
            if unit == u16::from(b'\\') {
                result.extend_from_slice(&self.text[start..self.position - 1]);
                result.push(self.read_escape_character()?);
                start = self.position;
            } else if unit == u16::from(b'\n') {
                self.line_number += 1;
                self.line_start = self.position;
            }
        }
        Err(self.create_syntax_error("Unterminated string"))
    }

    fn next_unquoted_value(&mut self) -> CheckResult<Vec<u16>> {
        let start = self.position;
        while self.position < self.text.len() && self.is_literal(self.at(self.position))? {
            self.position += 1;
        }
        Ok(self.text[start..self.position].to_vec())
    }

    fn push(&mut self, scope: u8) -> CheckResult<()> {
        if self.stack.len() - 1 >= NESTING_LIMIT {
            return Err(evaluation_error(format!(
                "com.google.gson.stream.MalformedJsonException: Nesting limit {NESTING_LIMIT} reached{}",
                self.get_location()
            )));
        }
        self.stack.push(scope);
        self.path_names.push(None);
        self.path_indices.push(0);
        self.peeked = PEEKED_NONE;
        Ok(())
    }

    fn pop(&mut self) {
        self.stack.pop();
        self.path_names.pop();
        self.path_indices.pop();
        let top = self.stack.len() - 1;
        self.path_indices[top] += 1;
        self.peeked = PEEKED_NONE;
    }

    fn has_next(&mut self) -> CheckResult<bool> {
        let token = self.peek()?;
        Ok(token != PEEKED_END_OBJECT && token != PEEKED_END_ARRAY && token != PEEKED_EOF)
    }

    fn next_name(&mut self) -> CheckResult<Vec<u16>> {
        let token = self.peek()?;
        let name = if token == PEEKED_UNQUOTED_NAME {
            self.next_unquoted_value()?
        } else {
            self.next_quoted_value(if token == PEEKED_SINGLE_QUOTED_NAME { b'\'' } else { b'"' })?
        };
        self.peeked = PEEKED_NONE;
        let top = self.stack.len() - 1;
        self.path_names[top] = Some(name.clone());
        Ok(name)
    }

    fn next_terminal(&mut self, token: u8) -> CheckResult<JsonElement> {
        match token {
            PEEKED_TRUE | PEEKED_FALSE => Ok(JsonElement::Bool(token == PEEKED_TRUE)),
            PEEKED_NULL => Ok(JsonElement::Null),
            PEEKED_NUMBER => {
                self.position += self.peeked_number_length;
                Ok(JsonElement::Number(String::from_utf16_lossy(&self.text[self.position - self.peeked_number_length..self.position])))
            }
            PEEKED_UNQUOTED => Ok(JsonElement::Str(self.next_unquoted_value()?)),
            _ => Ok(JsonElement::Str(self.next_quoted_value(if token == PEEKED_SINGLE_QUOTED { b'\'' } else { b'"' })?)),
        }
    }

    fn read_element(&mut self) -> CheckResult<JsonElement> {
        let token = self.peek()?;
        if token == PEEKED_BEGIN_ARRAY {
            self.push(SCOPE_EMPTY_ARRAY)?;
            let mut elements = vec![];
            while self.has_next()? {
                elements.push(self.read_element()?);
            }
            self.pop();
            return Ok(JsonElement::Array(elements));
        }
        if token == PEEKED_BEGIN_OBJECT {
            self.push(SCOPE_EMPTY_OBJECT)?;
            let mut members: Vec<(Vec<u16>, JsonElement)> = vec![];
            while self.has_next()? {
                let name = self.next_name()?;
                let element = self.read_element()?;
                match members.iter_mut().find(|member| member.0 == name) {
                    Some(member) => member.1 = element,
                    None => members.push((name, element)),
                }
            }
            self.pop();
            return Ok(JsonElement::Object(members));
        }
        let element = self.next_terminal(token)?;
        self.peeked = PEEKED_NONE;
        let top = self.stack.len() - 1;
        self.path_indices[top] += 1;
        Ok(element)
    }
}

fn read_json(text: Vec<u16>) -> CheckResult<JsonElement> {
    let mut reader = JsonReader::new(text);
    if reader.peek()? == PEEKED_EOF {
        return Ok(JsonElement::Null);
    }
    let element = reader.read_element()?;
    reader.is_lenient = false;
    if !matches!(element, JsonElement::Null) {
        reader.peek()?;
    }
    Ok(element)
}

fn from_json(element: &JsonElement, interner: &Interner) -> CheckResult<Value> {
    match element {
        JsonElement::Null => Err(evaluation_error("Cannot convert value: unsupported JSON value null".to_string())),
        JsonElement::Bool(boolean) => Ok(Value::Bool(*boolean)),
        JsonElement::Str(units) => Ok(interner.create_ranked_string(to_text(units)?)),
        JsonElement::Array(elements) => {
            let mut values = Vec::with_capacity(elements.len());
            for element in elements {
                values.push(from_json(element, interner)?);
            }
            Ok(interner.create_tuple(values))
        }
        JsonElement::Object(members) => {
            let mut keys = Vec::with_capacity(members.len());
            let mut values = Vec::with_capacity(members.len());
            for (name, member) in members {
                keys.push(interner.create_ranked_string(to_text(name)?));
                values.push(from_json(member, interner)?);
            }
            create_function(keys, values, Some(FunctionClass::Record), false)
        }
        JsonElement::Number(literal) => {
            let digits = literal.strip_prefix('-').unwrap_or(literal);
            match literal.parse::<i32>() {
                Ok(number) if !digits.is_empty() && digits.bytes().all(|byte| byte.is_ascii_digit()) => Ok(Value::Int(number)),
                _ => Err(evaluation_error(format!("Cannot convert value: expected a 32-bit integer JSON number, but found {literal}"))),
            }
        }
    }
}

fn get_file_error(path: &str, error: &io::Error) -> CheckError {
    let reason = match error.raw_os_error() {
        Some(2) => "No such file or directory",
        Some(13) => "Permission denied",
        Some(21) => "Is a directory",
        _ => return unsupported("TLC's message for this error of a file its Json module opens"),
    };
    evaluation_error(format!("{path} ({reason})"))
}

fn get_path(value: &Value) -> CheckResult<&str> {
    match value {
        Value::Str(string) => Ok(&string.text),
        _ => {
            let class = get_java_class_name(value).ok_or_else(|| unsupported("TLC's Java class of a value it casts to a string"))?;
            Err(evaluation_error(format!("Cannot cast tlc2.value.impl.{class} to tlc2.value.impl.StringValue")))
        }
    }
}

fn read_text(path: &str) -> CheckResult<String> {
    let bytes = fs::read(path).map_err(|error| get_file_error(path, &error))?;
    String::from_utf8(bytes).map_err(|_| unsupported("TLC's decoding of a JSON file that is not UTF-8"))
}

fn is_java_whitespace(character: char) -> bool {
    character <= ' '
}

pub fn deserialize(path: &Value, is_newline_delimited: bool, interner: &Interner) -> CheckResult<Value> {
    let path = get_path(path)?;
    let text = read_text(path)?;
    if !is_newline_delimited {
        return from_json(&read_json(text.encode_utf16().collect())?, interner);
    }
    let mut values = vec![];
    for line in text.split("\r\n").flat_map(|part| part.split(['\r', '\n'])) {
        let line = line.trim_matches(is_java_whitespace);
        if !line.is_empty() {
            values.push(from_json(&read_json(line.encode_utf16().collect())?, interner)?);
        }
    }
    Ok(interner.create_tuple(values))
}

fn make_parent_directory(path: &str) {
    if let Some(parent) = Path::new(path).parent().filter(|parent| !parent.as_os_str().is_empty()) {
        let _ = fs::create_dir_all(parent);
    }
}

pub fn get_serialize_argument_error(value: &Value, is_newline_delimited: bool) -> Option<CheckError> {
    let is_record = || matches!(value, Value::Function(function) if function.domain.iter().all(|key| matches!(key, Value::Str(_))));
    match (get_sequence_elements(value).is_some(), is_newline_delimited) {
        (true, _) => None,
        (false, true) => Some(get_module_argument_error("second", "ndJsonSerialize", "sequence", value)),
        (false, false) if is_record() => None,
        (false, false) => Some(get_module_argument_error("second", "JsonSerialize", "sequence or record", value)),
    }
}

pub fn serialize(path: &Value, value: &Value, is_newline_delimited: bool) -> CheckResult<Value> {
    let path = get_path(path)?;
    make_parent_directory(path);
    fs::write(path, "").map_err(|error| get_file_error(path, &error))?;
    let mut text = String::new();
    let converted = if is_newline_delimited {
        get_sequence_elements(value).unwrap_or_default().iter().try_for_each(|element| {
            text.push_str(&to_json(element)?);
            text.push('\n');
            Ok(())
        })
    } else {
        to_json(value).map(|json| text.push_str(&json))
    };
    fs::write(path, &text).map_err(|error| get_file_error(path, &error))?;
    converted.map(|_| Value::Bool(true))
}
