use crate::errors::{ParseError, ParseResult, SyntaxFailure};
use crate::js::get_json_code_unit;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum TokenKind {
    Identifier,
    Number,
    String,
    Operator,
    Keyword,
    Step,
    Separator,
    ModuleEnd,
    End,
}

#[derive(Clone, Copy, Debug)]
pub struct Token<'src> {
    pub kind: TokenKind,
    pub text: &'src str,
    pub spelling: Option<&'src str>,
    pub line: u32,
    pub column: u32,
    pub end_column: u32,
}

pub fn is_keyword(word: &str) -> bool {
    matches!(
        word,
        "ACTION"
            | "ACTIONS"
            | "ASSUME"
            | "ASSUMPTION"
            | "AXIOM"
            | "BY"
            | "CASE"
            | "CHOOSE"
            | "CONSTANT"
            | "CONSTANTS"
            | "COROLLARY"
            | "DEF"
            | "DEFINE"
            | "DEFS"
            | "DOMAIN"
            | "ELSE"
            | "ENABLED"
            | "EXCEPT"
            | "EXTENDS"
            | "HAVE"
            | "HIDE"
            | "IF"
            | "IN"
            | "INSTANCE"
            | "LAMBDA"
            | "LEMMA"
            | "LET"
            | "LOCAL"
            | "MODULE"
            | "NEW"
            | "OBVIOUS"
            | "OMITTED"
            | "ONLY"
            | "OTHER"
            | "PICK"
            | "PROOF"
            | "PROPOSITION"
            | "PROVE"
            | "QED"
            | "RECURSIVE"
            | "STATE"
            | "SUBSET"
            | "SUFFICES"
            | "TAKE"
            | "TEMPORAL"
            | "TEMPORALS"
            | "THEN"
            | "THEOREM"
            | "UNCHANGED"
            | "UNION"
            | "USE"
            | "VARIABLE"
            | "VARIABLES"
            | "WITH"
            | "WITNESS"
    )
}

fn get_backslash_operator(word: &str) -> Option<&'static str> {
    Some(match word {
        "in" => "\\in",
        "notin" => "\\notin",
        "subseteq" => "\\subseteq",
        "subset" => "\\subset",
        "supseteq" => "\\supseteq",
        "supset" => "\\supset",
        "cup" | "union" => "\\cup",
        "cap" | "intersect" => "\\cap",
        "X" | "times" => "\\X",
        "o" | "circ" => "\\o",
        "div" => "\\div",
        "land" => "/\\",
        "lor" => "\\/",
        "lnot" | "neg" => "~",
        "equiv" => "<=>",
        "leq" => "<=",
        "geq" => ">=",
        "A" | "forall" => "\\A",
        "E" | "exists" => "\\E",
        "AA" => "\\AA",
        "EE" => "\\EE",
        "cdot" => "\\cdot",
        "sqsubseteq" => "\\sqsubseteq",
        "sqsupseteq" => "\\sqsupseteq",
        "sqsubset" => "\\sqsubset",
        "sqsupset" => "\\sqsupset",
        "sqcap" => "\\sqcap",
        "sqcup" => "\\sqcup",
        "oplus" => "\\oplus",
        "ominus" => "\\ominus",
        "otimes" => "\\otimes",
        "oslash" => "\\oslash",
        "odot" => "\\odot",
        "uplus" => "\\uplus",
        "prec" => "\\prec",
        "preceq" => "\\preceq",
        "succ" => "\\succ",
        "succeq" => "\\succeq",
        "sim" => "\\sim",
        "simeq" => "\\simeq",
        "approx" => "\\approx",
        "cong" => "\\cong",
        "asymp" => "\\asymp",
        "doteq" => "\\doteq",
        "propto" => "\\propto",
        "wr" => "\\wr",
        "star" => "\\star",
        "bullet" => "\\bullet",
        "bigcirc" => "\\bigcirc",
        "ll" => "\\ll",
        "gg" => "\\gg",
        _ => return None,
    })
}

fn get_symbol_alias(symbol: &'static str) -> &'static str {
    match symbol {
        "/=" => "#",
        "=<" => "<=",
        "(+)" => "\\oplus",
        "(-)" => "\\ominus",
        "(.)" => "\\odot",
        "(/)" => "\\oslash",
        "(\\X)" => "\\otimes",
        _ => symbol,
    }
}

// tla-ts's SYMBOL_OPERATORS by first character; the first candidate that matches wins, so order matters.
fn get_symbol_candidates(start: u8) -> &'static [&'static str] {
    match start {
        b'-' => &["-+->", "->", "-|", "--", "-.", "-"],
        b'(' => &["(\\X)", "(+)", "(-)", "(.)", "(/)", "("],
        b'<' => &["<=>", "<<", "<=", "<>", "<-", "<:", "<"],
        b'|' => &["|->", "|-", "|=", "||", "|"],
        b'.' => &["...", "..", "."],
        b':' => &["::=", "::", ":=", ":>", ":"],
        b'>' => &[">>_", ">>", ">=", ">"],
        b'=' => &["==", "=>", "=<", "=|", "="],
        b'/' => &["/\\", "/=", "//", "/"],
        b'\\' => &["\\/"],
        b'[' => &["[]", "["],
        b']' => &["]_", "]"],
        b'~' => &["~>", "~"],
        b'@' => &["@@", "@"],
        b'+' => &["++", "+"],
        b'*' => &["**", "*"],
        b'^' => &["^^", "^+", "^*", "^#", "^"],
        b'%' => &["%%", "%"],
        b'#' => &["##", "#"],
        b'&' => &["&&", "&"],
        b'$' => &["$$", "$"],
        b'?' => &["??", "?"],
        b'!' => &["!!", "!"],
        b')' => &[")"],
        b'{' => &["{"],
        b'}' => &["}"],
        b',' => &[","],
        b'\'' => &["'"],
        _ => &[],
    }
}

fn get_unicode_operator(character: char) -> Option<&'static str> {
    Some(match character {
        '∃' => "\\E",
        '∀' => "\\A",
        '∷' => "::",
        '≜' => "==",
        '⟨' => "<<",
        '⟩' => ">>",
        '→' => "->",
        '←' => "<-",
        '↦' => "|->",
        '⁺' => "^+",
        '¬' => "~",
        '□' => "[]",
        '◇' => "<>",
        '∧' => "/\\",
        '∨' => "\\/",
        '∈' => "\\in",
        '≈' => "\\approx",
        '≔' => ":=",
        '≍' => "\\asymp",
        '◯' => "\\bigcirc",
        '⩴' => "::=",
        '●' => "\\bullet",
        '∩' => "\\cap",
        '⋅' => "\\cdot",
        '∘' => "\\o",
        '≅' => "\\cong",
        '∪' => "\\cup",
        '÷' => "\\div",
        '≐' => "\\doteq",
        '‥' => "..",
        '…' => "...",
        '≡' => "<=>",
        '‼' => "!!",
        '≥' => ">=",
        '≫' => "\\gg",
        '⇔' => "<=>",
        '⇒' => "=>",
        '⫤' => "=|",
        '↝' => "~>",
        '≤' => "<=",
        '≪' => "\\ll",
        '⊣' => "-|",
        '≠' => "#",
        '∉' => "\\notin",
        '⊙' => "\\odot",
        '⊖' => "\\ominus",
        '⊕' => "\\oplus",
        '⊘' => "\\oslash",
        '⊗' => "\\otimes",
        '⇸' => "-+->",
        '≺' => "\\prec",
        '⪯' => "\\preceq",
        '∝' => "\\propto",
        '⁇' => "??",
        '⊨' => "|=",
        '⊢' => "|-",
        '∼' => "\\sim",
        '≃' => "\\simeq",
        '⊓' => "\\sqcap",
        '⊔' => "\\sqcup",
        '⊏' => "\\sqsubset",
        '⊑' => "\\sqsubseteq",
        '⊐' => "\\sqsupset",
        '⊒' => "\\sqsupseteq",
        '⋆' => "\\star",
        '⊂' => "\\subset",
        '⊆' => "\\subseteq",
        '≻' => "\\succ",
        '⪰' => "\\succeq",
        '⊃' => "\\supset",
        '⊇' => "\\supseteq",
        '×' => "\\X",
        '⊎' => "\\uplus",
        '‖' => "||",
        '≀' => "\\wr",
        _ => return None,
    })
}

pub fn get_numeral_value(text: &str) -> f64 {
    if !text.starts_with('\\') {
        return text.parse::<f64>().unwrap_or(f64::NAN);
    }
    let radix = match text.as_bytes()[1].to_ascii_lowercase() {
        b'b' => 2,
        b'o' => 8,
        _ => 16,
    };
    let mut value = 0u128;
    let mut overflow = 0.0f64;
    for character in text[2..].chars() {
        let digit = character.to_digit(radix).unwrap_or(0);
        if overflow > 0.0 {
            overflow = overflow * f64::from(radix) + f64::from(digit);
            continue;
        }
        match value.checked_mul(u128::from(radix)) {
            Some(shifted) => value = shifted + u128::from(digit),
            None => overflow = value as f64 * f64::from(radix) + f64::from(digit),
        }
    }
    if overflow > 0.0 {
        overflow
    } else {
        value as f64
    }
}

const CODE_TAB: u8 = 9;
const TAB_SIZE: u32 = 8;

const DIGIT: u8 = 1;
const LETTER: u8 = 2;
const UNDERSCORE: u8 = 4;
const BINARY_DIGIT: u8 = 8;
const OCTAL_DIGIT: u8 = 16;
const HEX_DIGIT: u8 = 32;
const IDENTIFIER: u8 = DIGIT | LETTER | UNDERSCORE;

const fn get_character_classes() -> [u8; 128] {
    let mut classes = [0u8; 128];
    let mut code = 0;
    while code < 128 {
        let byte = code as u8;
        let mut class = 0;
        if byte.is_ascii_digit() {
            class |= DIGIT | HEX_DIGIT;
        }
        if byte.is_ascii_alphabetic() {
            class |= LETTER;
        }
        if byte == b'_' {
            class |= UNDERSCORE;
        }
        if byte == b'0' || byte == b'1' {
            class |= BINARY_DIGIT;
        }
        if byte >= b'0' && byte <= b'7' {
            class |= OCTAL_DIGIT;
        }
        if (byte >= b'a' && byte <= b'f') || (byte >= b'A' && byte <= b'F') {
            class |= HEX_DIGIT;
        }
        classes[code] = class;
        code += 1;
    }
    classes
}

const CHARACTER_CLASSES: [u8; 128] = get_character_classes();

fn is_in_class(code: u8, character_class: u8) -> bool {
    code < 128 && (CHARACTER_CLASSES[code as usize] & character_class) != 0
}

fn get_byte(bytes: &[u8], index: usize) -> u8 {
    bytes.get(index).copied().unwrap_or(0)
}

fn skip_class(bytes: &[u8], index: usize, character_class: u8) -> usize {
    let mut end = index;
    while end < bytes.len() && is_in_class(bytes[end], character_class) {
        end += 1;
    }
    end
}

fn skip_byte(bytes: &[u8], index: usize, byte: u8) -> usize {
    let mut end = index;
    while end < bytes.len() && bytes[end] == byte {
        end += 1;
    }
    end
}

struct OperatorMatch {
    text: &'static str,
    byte_length: usize,
    unit_length: u32,
}

fn match_symbol_operator(source: &str, index: usize) -> Option<&'static str> {
    let rest = &source.as_bytes()[index..];
    get_symbol_candidates(rest[0])
        .iter()
        .copied()
        .find(|candidate| rest.starts_with(candidate.as_bytes()))
}

fn match_unicode_operator(source: &str, index: usize) -> Option<OperatorMatch> {
    if source.as_bytes()[index] < 128 {
        return None;
    }
    let character = source[index..].chars().next()?;
    let byte_length = character.len_utf8();
    if character == '⟩' && get_byte(source.as_bytes(), index + byte_length) == b'_' {
        return Some(OperatorMatch { text: ">>_", byte_length: byte_length + 1, unit_length: 2 });
    }
    get_unicode_operator(character).map(|text| OperatorMatch { text, byte_length, unit_length: 1 })
}

fn match_operator(source: &str, index: usize) -> Option<OperatorMatch> {
    let bytes = source.as_bytes();
    let code = bytes[index];
    if code == b'\\' && is_in_class(get_byte(bytes, index + 1), LETTER) {
        let word = &source[index + 1..skip_class(bytes, index + 1, LETTER)];
        let mut length = word.len();
        while length > 0 && get_backslash_operator(&word[..length]).is_none() {
            length -= 1;
        }
        return Some(match get_backslash_operator(&word[..length]) {
            Some(text) => OperatorMatch { text, byte_length: length + 1, unit_length: length as u32 + 1 },
            None => OperatorMatch { text: "\\", byte_length: 1, unit_length: 1 },
        });
    }
    if let Some(unicode) = match_unicode_operator(source, index) {
        return Some(unicode);
    }
    if let Some(symbol) = match_symbol_operator(source, index) {
        return Some(OperatorMatch {
            text: get_symbol_alias(symbol),
            byte_length: symbol.len(),
            unit_length: symbol.len() as u32,
        });
    }
    (code == b'\\').then_some(OperatorMatch { text: "\\", byte_length: 1, unit_length: 1 })
}

fn is_unicode_name(character: char) -> bool {
    matches!(character, 'ℕ' | 'ℤ' | 'ℝ')
}

fn match_step(bytes: &[u8], index: usize) -> usize {
    let is_implicit = matches!(get_byte(bytes, index + 1), b'+' | b'*');
    let level_end = if is_implicit { index + 2 } else { skip_class(bytes, index + 1, DIGIT) };
    if level_end == index + 1 || get_byte(bytes, level_end) != b'>' {
        return 0;
    }
    let name_end = skip_class(bytes, level_end + 1, IDENTIFIER);
    let is_dash = name_end == level_end + 1 && matches!(get_byte(bytes, name_end), b'*' | b'-');
    skip_byte(bytes, if is_dash { name_end + 1 } else { name_end }, b'.') - index
}

pub fn read_at_as_identifier(token: Token<'_>) -> Token<'_> {
    if token.kind == TokenKind::Operator && token.text == "@" {
        Token { kind: TokenKind::Identifier, ..token }
    } else {
        token
    }
}

fn get_width_after(width: u32, code: u8) -> u32 {
    if code == CODE_TAB {
        width + TAB_SIZE - (width % TAB_SIZE)
    } else {
        width + 1
    }
}

fn match_based_number(bytes: &[u8], index: usize) -> usize {
    if get_byte(bytes, index) != b'\\' {
        return 0;
    }
    let digits = match get_byte(bytes, index + 1).to_ascii_lowercase() {
        b'b' => BINARY_DIGIT,
        b'o' => OCTAL_DIGIT,
        b'h' => HEX_DIGIT,
        _ => return 0,
    };
    let end = skip_class(bytes, index + 2, digits);
    if end == index + 2 {
        0
    } else {
        end - index
    }
}

fn count_code_units(bytes: &[u8]) -> u32 {
    let mut count = 0;
    for &byte in bytes {
        count += u32::from(byte & 0xC0 != 0x80) + u32::from(byte >= 0xF0);
    }
    count
}

fn get_tab_stop(column: u32) -> u32 {
    column + 8 - (column % 8)
}

// SANY's JavaCC lexer places the end of the file at the file's last character.
fn get_end_of_file(source: &str) -> (u32, u32) {
    let mut line = 1;
    let mut column = 0;
    let mut is_after_cr = false;
    let mut is_after_lf = false;
    let mut last = (0, 0);
    for character in source.chars() {
        for _unit in 0..character.len_utf16() {
            column += 1;
            if is_after_lf {
                is_after_lf = false;
                line += 1;
                column = 1;
            } else if is_after_cr {
                is_after_cr = false;
                if character == '\n' {
                    is_after_lf = true;
                } else {
                    line += 1;
                    column = 1;
                }
            }
            if character == '\r' {
                is_after_cr = true;
            } else if character == '\n' {
                is_after_lf = true;
            } else if character == '\t' {
                column = get_tab_stop(column - 1);
            }
            last = (line, column);
        }
    }
    last
}

fn find_module_header(bytes: &[u8]) -> Option<usize> {
    let mut index = 0;
    while index + 4 <= bytes.len() {
        if !bytes[index..].starts_with(b"----") {
            index += 1;
            continue;
        }
        let dashes_end = skip_byte(bytes, index, b'-');
        let keyword = skip_byte(bytes, dashes_end, b' ');
        if bytes[keyword..].starts_with(b"MODULE") {
            return Some(index);
        }
        index = dashes_end;
    }
    None
}

enum CommentMark {
    Open,
    Close,
    Newline,
}

fn find_comment_mark(bytes: &[u8], start: usize) -> Option<(usize, CommentMark, usize)> {
    let mut position = start;
    while position < bytes.len() {
        let next = get_byte(bytes, position + 1);
        match bytes[position] {
            b'(' if next == b'*' => return Some((position, CommentMark::Open, 2)),
            b'*' if next == b')' => return Some((position, CommentMark::Close, 2)),
            b'\n' => return Some((position, CommentMark::Newline, 1)),
            b'\r' if next != b'\n' => return Some((position, CommentMark::Newline, 1)),
            _ => position += 1,
        }
    }
    None
}

struct Lexer<'src> {
    tokens: Vec<Token<'src>>,
    source: &'src str,
    index: usize,
    line: u32,
    line_start: usize,
    scan_line_start: isize,
    scan_position: usize,
    scan_width: u32,
    next_tab: isize,
}

impl<'src> Lexer<'src> {
    fn new(source: &'src str, index: usize, line: u32, line_start: usize) -> Self {
        Lexer {
            tokens: Vec::with_capacity(source.len() / 4 + 16),
            source,
            index,
            line,
            line_start,
            scan_line_start: -1,
            scan_position: 0,
            scan_width: 0,
            next_tab: -1,
        }
    }

    fn get_column(&mut self) -> u32 {
        let bytes = self.source.as_bytes();
        let index = self.index;
        if self.scan_line_start != self.line_start as isize {
            self.scan_line_start = self.line_start as isize;
            self.scan_position = self.line_start;
            self.scan_width = 0;
        }
        while self.scan_position < index {
            if self.next_tab < self.scan_position as isize {
                let tab = bytes[self.scan_position..].iter().position(|&byte| byte == CODE_TAB);
                self.next_tab = tab.map_or(bytes.len(), |offset| self.scan_position + offset) as isize;
            }
            let next_tab = self.next_tab as usize;
            if next_tab >= index {
                self.scan_width += count_code_units(&bytes[self.scan_position..index]);
                self.scan_position = index;
            } else {
                self.scan_width = get_width_after(
                    self.scan_width + count_code_units(&bytes[self.scan_position..next_tab]),
                    CODE_TAB,
                );
                self.scan_position = next_tab + 1;
            }
        }
        get_width_after(self.scan_width, get_byte(bytes, index))
    }

    fn push_token(
        &mut self,
        kind: TokenKind,
        text: &'src str,
        byte_length: usize,
        unit_length: u32,
        spelling: Option<&'src str>,
    ) {
        let column = self.get_column();
        self.tokens.push(Token {
            kind,
            text,
            spelling,
            line: self.line,
            column,
            end_column: column + unit_length - 1,
        });
        self.index += byte_length;
    }

    fn advance_over(&mut self, length: usize) {
        let bytes = self.source.as_bytes();
        for _offset in 0..length {
            let code = get_byte(bytes, self.index);
            if code == b'\n' || (code == b'\r' && get_byte(bytes, self.index + 1) != b'\n') {
                self.line += 1;
                self.line_start = self.index + 1;
            }
            self.index += 1;
        }
    }

    fn create_error(&mut self, message: &str) -> ParseError {
        let column = self.get_column();
        ParseError::Syntax {
            message: format!("{message} at line {}, column {column}", self.line),
            failure: Some(SyntaxFailure {
                reason: message.to_string(),
                line: self.line,
                column,
                is_end: self.index >= self.source.len(),
            }),
        }
    }
}

pub fn scan_tokens(source: &str) -> ParseResult<Vec<Token<'_>>> {
    let bytes = source.as_bytes();
    let length = bytes.len();
    let Some(header) = find_module_header(bytes) else {
        // SANY skips the text before a module header, so it fails at the end of the file.
        let (line, column) = get_end_of_file(source);
        let reason = "Expected a module header such as ---- MODULE Name ----";
        return Err(ParseError::Syntax {
            message: format!("{reason} at line {line}, column {column}"),
            failure: Some(SyntaxFailure { reason: reason.to_string(), line, column, is_end: true }),
        });
    };
    let mut prefix_lines = 1;
    let mut line_start = 0;
    let mut position = 0;
    while position < header {
        match bytes[position] {
            b'\r' => {
                prefix_lines += 1;
                position += if get_byte(bytes, position + 1) == b'\n' { 2 } else { 1 };
                line_start = position;
            }
            b'\n' => {
                prefix_lines += 1;
                position += 1;
                line_start = position;
            }
            _ => position += 1,
        }
    }
    let mut lexer = Lexer::new(source, header, prefix_lines, line_start);
    let mut module_depth = 0;

    while lexer.index < length {
        let index = lexer.index;
        let code = bytes[index];

        if code == b' ' || code == CODE_TAB {
            let mut end = index + 1;
            while end < length && (bytes[end] == b' ' || bytes[end] == CODE_TAB) {
                end += 1;
            }
            lexer.index = end;
            continue;
        }
        if code == b'\n' || code == b'\r' {
            lexer.advance_over(1);
            continue;
        }
        if code == b'\\' && get_byte(bytes, index + 1) == b'*' {
            let mut end = index;
            while end < length && bytes[end] != b'\n' && bytes[end] != b'\r' {
                end += 1;
            }
            lexer.index = end;
            continue;
        }
        if code == b'(' && get_byte(bytes, index + 1) == b'*' {
            let mut depth = 0;
            loop {
                let Some((mark_position, mark, mark_length)) = find_comment_mark(bytes, lexer.index)
                else {
                    lexer.index = length;
                    return Err(lexer.create_error("Unterminated comment"));
                };
                lexer.index = mark_position + mark_length;
                match mark {
                    CommentMark::Open => depth += 1,
                    CommentMark::Close => depth -= 1,
                    CommentMark::Newline => {
                        lexer.line += 1;
                        lexer.line_start = lexer.index;
                    }
                }
                if depth <= 0 {
                    break;
                }
            }
            continue;
        }
        if code == b'-' && bytes[index..].starts_with(b"----") {
            let dash_count = skip_byte(bytes, index, b'-') - index;
            let keyword = skip_byte(bytes, index + dash_count, b' ');
            let is_header = bytes[keyword..].starts_with(b"MODULE");
            let image = &source[index..if is_header { keyword + 6 } else { index + dash_count }];
            let spelling = if image == "----" { None } else { Some(image) };
            lexer.push_token(TokenKind::Separator, "----", dash_count, dash_count as u32, spelling);
            if !is_header {
                continue;
            }
            // SANY and tlapm lex a module header through MODULE, so a name may follow it without a space.
            module_depth += 1;
            lexer.advance_over(keyword - lexer.index);
            lexer.push_token(TokenKind::Keyword, "MODULE", 6, 6, None);
            continue;
        }
        if code == b'=' && bytes[index..].starts_with(b"====") {
            let equals_count = skip_byte(bytes, index, b'=') - index;
            let spelling = if equals_count == 4 { None } else { Some(&source[index..index + equals_count]) };
            lexer.push_token(TokenKind::ModuleEnd, "====", equals_count, equals_count as u32, spelling);
            module_depth -= 1;
            if module_depth <= 0 {
                break;
            }
            continue;
        }
        if code == b'"' {
            let start_line = lexer.line;
            let column = lexer.get_column();
            let content_start = index + 1;
            let mut escaped: Option<String> = None;
            lexer.advance_over(1);
            while get_byte(bytes, lexer.index) != b'"' {
                let next = get_byte(bytes, lexer.index);
                if lexer.index >= length || next == b'\n' || next == b'\r' {
                    return Err(lexer.create_error("Unterminated string"));
                }
                if next == b'\\' {
                    let replacement = match get_byte(bytes, lexer.index + 1) {
                        b'n' => '\n',
                        b't' => '\t',
                        b'r' => '\r',
                        b'f' => '\u{c}',
                        b'\\' => '\\',
                        b'"' => '"',
                        _ => return Err(lexer.create_error("Invalid escape in string")),
                    };
                    escaped
                        .get_or_insert_with(|| source[content_start..lexer.index].to_string())
                        .push(replacement);
                    lexer.advance_over(2);
                    continue;
                }
                let mut end = lexer.index + 1;
                while end < length && !matches!(bytes[end], b'"' | b'\\' | b'\n' | b'\r') {
                    end += 1;
                }
                if let Some(buffer) = escaped.as_mut() {
                    buffer.push_str(&source[lexer.index..end]);
                }
                lexer.index = end;
            }
            let content_end = lexer.index;
            lexer.advance_over(1);
            let text: &str = match escaped {
                Some(buffer) => Box::leak(buffer.into_boxed_str()),
                None => &source[content_start..content_end],
            };
            let end_column = lexer.get_column() - 1;
            lexer.tokens.push(Token {
                kind: TokenKind::String,
                text,
                spelling: None,
                line: start_line,
                column,
                end_column,
            });
            continue;
        }
        let based_length = match_based_number(bytes, index);
        if based_length > 0 {
            let text = &source[index..index + based_length];
            lexer.push_token(TokenKind::Number, text, based_length, based_length as u32, None);
            continue;
        }
        if is_in_class(code, IDENTIFIER) {
            let word_end = skip_class(bytes, index, IDENTIFIER);
            let word = &source[index..word_end];
            let digits_end = skip_class(bytes, index, DIGIT);
            if digits_end == word_end {
                lexer.push_token(TokenKind::Number, word, word.len(), word.len() as u32, None);
                continue;
            }
            if !word.bytes().any(|byte| byte.is_ascii_alphabetic()) {
                let part = if code == b'_' { "_" } else { &source[index..digits_end] };
                let kind = if part == "_" { TokenKind::Operator } else { TokenKind::Number };
                lexer.push_token(kind, part, part.len(), part.len() as u32, None);
                continue;
            }
            if word.starts_with("WF_") || word.starts_with("SF_") {
                lexer.push_token(TokenKind::Keyword, &word[..3], 3, 3, None);
                continue;
            }
            let kind = if is_keyword(word) { TokenKind::Keyword } else { TokenKind::Identifier };
            lexer.push_token(kind, word, word.len(), word.len() as u32, None);
            continue;
        }
        let character = source[index..].chars().next().unwrap_or('\0');
        if code >= 128 && is_unicode_name(character) {
            let text = &source[index..index + character.len_utf8()];
            lexer.push_token(TokenKind::Identifier, text, character.len_utf8(), 1, None);
            continue;
        }
        if code == b'<' {
            let step_length = match_step(bytes, index);
            if step_length > 0 {
                let text = &source[index..index + step_length];
                lexer.push_token(TokenKind::Step, text, step_length, step_length as u32, None);
                continue;
            }
        }
        if let Some(operator) = match_operator(source, index) {
            let spelling = &source[index..index + operator.byte_length];
            let spelling = if spelling == operator.text { None } else { Some(spelling) };
            lexer.push_token(
                TokenKind::Operator,
                operator.text,
                operator.byte_length,
                operator.unit_length,
                spelling,
            );
            continue;
        }
        let message = format!("Unexpected character {}", get_json_code_unit(character));
        return Err(lexer.create_error(&message));
    }

    let end_column = lexer.get_column();
    lexer.tokens.push(Token {
        kind: TokenKind::End,
        text: "",
        spelling: None,
        line: lexer.line,
        column: end_column,
        end_column,
    });
    Ok(lexer.tokens)
}
