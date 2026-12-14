use std::fmt::Write;

use super::errors::{evaluation_error, unsupported, CheckErrorKind, CheckResult};
use super::value::{
    format_value, get_java_class_name, get_lambda_conversion_error, get_sequence_elements, is_overridden_set, is_printed_like_tlc, is_set_value, to_finite_set, FunctionClass,
    FunctionValue, Value,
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
