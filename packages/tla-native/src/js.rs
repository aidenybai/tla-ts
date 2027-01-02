use std::fmt::Write;

fn push_unicode_escape(out: &mut String, unit: u32) {
    write!(out, "\\u{unit:04x}").unwrap_or_default();
}

pub fn push_json_string(out: &mut String, text: &str) {
    out.push('"');
    for character in text.chars() {
        match character {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{8}' => out.push_str("\\b"),
            '\u{c}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            control if (control as u32) < 0x20 => push_unicode_escape(out, control as u32),
            other => out.push(other),
        }
    }
    out.push('"');
}

pub fn get_json_string(text: &str) -> String {
    let mut out = String::with_capacity(text.len() + 2);
    push_json_string(&mut out, text);
    out
}

// JSON.stringify of `source[index]`, one UTF-16 code unit, so an astral character prints as a lone high surrogate.
pub fn get_json_code_unit(character: char) -> String {
    let mut units = [0u16; 2];
    let encoded = character.encode_utf16(&mut units);
    if encoded.len() == 1 {
        return get_json_string(character.encode_utf8(&mut [0u8; 4]));
    }
    let mut out = String::from("\"");
    push_unicode_escape(&mut out, u32::from(units[0]));
    out.push('"');
    out
}

pub fn format_number(value: f64) -> String {
    if value.is_nan() {
        return "NaN".to_string();
    }
    if value.is_infinite() {
        return if value > 0.0 { "Infinity" } else { "-Infinity" }.to_string();
    }
    if value == 0.0 {
        return "0".to_string();
    }
    let sign = if value < 0.0 { "-" } else { "" };
    let scientific = format!("{:e}", value.abs());
    let (mantissa, exponent) = scientific.split_once('e').unwrap_or((&scientific, "0"));
    let digits: String = mantissa.chars().filter(|character| *character != '.').collect();
    let point = exponent.parse::<i32>().unwrap_or(0) + 1;
    let digit_count = digits.len() as i32;
    let body = if digit_count <= point && point <= 21 {
        format!("{digits}{}", "0".repeat((point - digit_count) as usize))
    } else if 0 < point && point <= 21 {
        format!("{}.{}", &digits[..point as usize], &digits[point as usize..])
    } else if -6 < point && point <= 0 {
        format!("0.{}{digits}", "0".repeat((-point) as usize))
    } else {
        let exponent_sign = if point - 1 < 0 { "-" } else { "+" };
        let fraction = if digit_count > 1 { format!(".{}", &digits[1..]) } else { String::new() };
        format!("{}{fraction}e{exponent_sign}{}", &digits[..1], (point - 1).abs())
    };
    format!("{sign}{body}")
}
