use std::collections::HashSet;
use std::sync::OnceLock;

use super::ast::{
    create_normalized_pcal_expr, create_pcal_token, PcalExpr, PcalTokenRef, PCAL_TOKEN_BUILTIN, PCAL_TOKEN_IDENT,
    PCAL_TOKEN_NUMBER, PCAL_TOKEN_STRING,
};
use super::{create_pcal_bug_error, create_pcal_error, PcalResult};

pub(super) struct PcalCharReader {
    lines: Vec<Vec<char>>,
    pub line: usize,
    pub column: usize,
    pub vcolumn: i64,
}

fn get_code_points(units: &[u16]) -> Vec<char> {
    char::decode_utf16(units.iter().copied())
        .map(|unit| unit.unwrap_or(char::REPLACEMENT_CHARACTER))
        .collect()
}

pub(super) fn create_pcal_char_reader(lines: &[Vec<u16>], first_line: usize, first_column: usize) -> PcalCharReader {
    let vcolumn = lines.get(first_line).map_or(0, |line| {
        get_code_points(&line[..first_column.min(line.len())]).len() as i64
    });
    PcalCharReader {
        lines: lines.iter().map(|line| get_code_points(line)).collect(),
        line: first_line,
        column: first_column,
        vcolumn,
    }
}

fn get_next_pcal_char(reader: &mut PcalCharReader) -> Option<char> {
    let Some(current_line) = reader.lines.get(reader.line) else { return Some('\t') };
    if current_line.len() == reader.column {
        reader.line += 1;
        reader.column = 0;
        reader.vcolumn = 0;
        return Some('\n');
    }
    let character = current_line.get(reader.column).copied();
    reader.column += 1;
    reader.vcolumn += 1;
    character
}

fn backspace_pcal_reader(reader: &mut PcalCharReader) -> PcalResult<()> {
    if reader.column > 0 {
        reader.column -= 1;
        reader.vcolumn -= 1;
        return Ok(());
    }
    if reader.line == 0 {
        return Err(create_pcal_bug_error("PcalCharReader.backspace trying to move past beginning of reader"));
    }
    reader.line -= 1;
    reader.column = reader.lines[reader.line].len().saturating_sub(1);
    reader.vcolumn = reader.column as i64;
    Ok(())
}

pub(super) fn peek_pcal_reader(reader: &mut PcalCharReader) -> PcalResult<String> {
    loop {
        let next = get_next_pcal_char(reader);
        if next == Some('\t') {
            return Ok("\t".to_string());
        }
        if next != Some(' ') && next != Some('\n') {
            break;
        }
    }
    backspace_pcal_reader(reader)?;
    let mut rest: String = reader
        .lines
        .get(reader.line)
        .and_then(|line| line.get(reader.column..))
        .map(|characters| characters.iter().collect())
        .unwrap_or_default();
    rest.push('\n');
    Ok(rest)
}

const LEFT_PARENS: [&str; 5] = ["(", "[", "{", "<<", "⟨"];
const RIGHT_PARENS: [&str; 8] = [">>_", "⟩_", "]_", ")", "}", "]", ">>", "⟩"];

const BUILT_IN_SYMBOL_GROUPS: [&str; 6] = [
    "_ ASSUME ASSUMPTION AXIOM BOOLEAN CASE CONSTANT CONSTANTS EXCEPT EXTENDS FALSE IF INSTANCE LOCAL MODULE OTHER STRING THEOREM TRUE VARIABLE VARIABLES WITH WF_ SF_",
    "\\A ∀ \\forall \\E ∃ \\exists \\AA \\EE ~ ¬ \\lnot \\neg <> ◇ CHOOSE ENABLED UNCHANGED SUBSET UNION DOMAIN ' ^+ ⁺ ^* ^#",
    "=> ⇒ \\cdot ⋅ <=> ⇔ \\equiv ≡ ~> ↝ -+-> ⇸ \\subseteq ⊆ \\subset ⊂ \\supset ⊃ \\supseteq ⊇ \\ll ≪ \\gg ≫ \\ \\cap \\intersect ∩ \\cup \\union ∪ /\\ ∧ \\/ ∨ \\land \\lor \\X × - + * / ^ | || ‖ & && ++ -- ** // ^^ |- ⊢ |= ⊨ -| ⊣ =| ⫤ <: :> := ≔ ::= ⩴",
    "(+) ⊕ (-) ⊖ \\oplus \\ominus (.) ⊙ \\odot (/) ⊘ \\oslash (\\X) ⊗ \\otimes \\uplus ⊎ \\sqcap ⊓ \\sqcup ⊔ \\div ÷ \\star ⋆ \\o ∘ \\circ \\bigcirc ◯ \\bullet ●",
    "\\in ∈ \\notin ∉ = # /= ≠ < > =< <= ≤ >= ≥ \\prec ≺ \\succ ≻ \\preceq ⪯ \\succeq ⪰ \\sim ∼ \\simeq ≃ \\approx ≈ \\doteq ≐ \\asymp ≍ \\sqsubset ⊏ \\sqsupset ⊐ \\sqsubseteq ⊑ \\sqsupseteq ⊒ \\propto ∝",
    ": -> → |-> ↦ <- ← == ≜ ELSE THEN LET IN [] □ .. ‥ ... … $ $$ ? ?? ⁇ % %% ## @@ !! ‼ \\times \\leq \\geq \\mod \\wr ≀ ≅ ! ; , . -. @",
];

fn get_built_in_symbols() -> &'static HashSet<&'static str> {
    static SYMBOLS: OnceLock<HashSet<&'static str>> = OnceLock::new();
    SYMBOLS.get_or_init(|| {
        LEFT_PARENS
            .into_iter()
            .chain(RIGHT_PARENS)
            .chain(BUILT_IN_SYMBOL_GROUPS.iter().flat_map(|group| group.split(' ')))
            .collect()
    })
}

fn is_letter(character: Option<char>) -> bool {
    character.is_some_and(|character| character.is_ascii_alphabetic() || character == '_')
}

fn is_digit(character: Option<char>) -> bool {
    character.is_some_and(|character| character.is_ascii_digit())
}

fn is_space(character: Option<char>) -> bool {
    matches!(character, Some(' ' | '\u{c}' | '\r'))
}

fn get_built_in_prefixes() -> &'static HashSet<String> {
    static PREFIXES: OnceLock<HashSet<String>> = OnceLock::new();
    PREFIXES.get_or_init(|| {
        let mut prefixes = HashSet::new();
        for symbol in get_built_in_symbols() {
            let mut characters = symbol.chars();
            let first = characters.next();
            let second = characters.next();
            if is_letter(first) || (first == Some('\\') && is_letter(second)) {
                continue;
            }
            let units: Vec<u16> = symbol.encode_utf16().collect();
            for index in 0..symbol.chars().count() {
                prefixes.insert(String::from_utf16_lossy(&units[..units.len() - index]));
            }
        }
        prefixes
    })
}

fn is_built_in_prefix(text: &str) -> bool {
    get_built_in_prefixes().contains(text)
}

const STRING_CHARS: &str =
    "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ ~!@#$%^&*()_-+={}[]|:;<,>.?/`'0123456789";

const DELIMITERS: [&str; 28] = [
    ";", "do", "then", ":=", "≔", "begin", "variable", "variables", "||", "‖", "end", "else", "elsif", "if", "either",
    "or", "while", "with", "call", "return", "goto", "print", "assert", "skip", "procedure", "define", "process", "fair",
];

const TOKEN_TYPE_DASHES: i32 = 6;
const TOKEN_TYPE_END_MODULE: i32 = 7;

#[derive(Debug, Clone)]
pub(super) struct PcalTokenizerState {
    pub delimiter: String,
    pub delimiter_line: i64,
    pub delimiter_col: i64,
    pub comment_depth: i64,
}

pub(super) fn create_pcal_tokenizer_state() -> PcalTokenizerState {
    PcalTokenizerState { delimiter: String::new(), delimiter_line: 0, delimiter_col: 0, comment_depth: 0 }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum ScanState {
    Start,
    Id,
    NumOrId,
    Bs,
    NumOrBi,
    Num,
    BsBuiltIn,
    BuiltIn,
    Dash1,
    Dash2,
    Dash3,
    Dashes,
    Eq1,
    Eq2,
    Eq3,
    Eqs,
    LeftParen,
    String,
    EscString,
    LineComment,
    LineComParen,
    LineComStar,
    Comment,
    OrComment,
    CommentStar,
    OrCommentStar,
    CommentParen,
    OrCommentParen,
    Done,
}

struct PcalTokenizer<'a> {
    state: &'a mut PcalTokenizerState,
    reader: &'a mut PcalCharReader,
    is_expr: bool,
    is_in_define_block: bool,
    lines: Vec<Vec<PcalTokenRef>>,
    line: Vec<PcalTokenRef>,
    token: String,
    scan_state: ScanState,
    column: i64,
    next_column: i64,
    next_char: Option<char>,
    paren_depth: i64,
    is_in_quantifier: bool,
    is_expr_end: bool,
    previous_token: String,
}

impl PcalTokenizer<'_> {
    fn skip_next_char(&mut self) {
        self.next_column = self.reader.vcolumn;
        self.next_char = get_next_pcal_char(self.reader);
    }

    fn add_next_char(&mut self) {
        match self.next_char {
            Some(character) => self.token.push(character),
            None => self.token.push_str("undefined"),
        }
        self.skip_next_char();
    }

    fn goto_start(&mut self) {
        self.scan_state = ScanState::Start;
        self.column = self.next_column;
    }

    fn start_new_line(&mut self) {
        self.lines.push(std::mem::take(&mut self.line));
        self.column = 0;
    }

    fn create_tokenizing_error(&self, message: &str) -> super::PcalException {
        create_pcal_error(format!(
            "{message} `{}' found at\n    line {}, column {}",
            self.token,
            self.reader.line + 1,
            self.column + 1
        ))
    }

    fn end_expression(&mut self) {
        self.is_expr_end = true;
        self.state.delimiter = self.token.clone();
        self.state.delimiter_col = self.column;
        self.state.delimiter_line = self.reader.line as i64 - i64::from(self.next_char == Some('\n'));
    }

    fn emit_token(&mut self, kind: i32) -> PcalResult<()> {
        if !self.is_expr {
            self.end_expression();
            self.token.clear();
            return Ok(());
        }
        if kind > PCAL_TOKEN_IDENT {
            return Err(self.create_tokenizing_error("Illegal token in an expression"));
        }
        let token = self.token.as_str();
        let is_delimiter = kind != PCAL_TOKEN_STRING
            && ((DELIMITERS.contains(&token)
                && !(kind == PCAL_TOKEN_IDENT && [".", "[", ","].contains(&self.previous_token.as_str())))
                || (((token == "," && !self.is_in_quantifier && !self.is_in_define_block) || token == ")" || token == "}")
                    && self.paren_depth == 0));
        let is_left_paren = kind == PCAL_TOKEN_BUILTIN && LEFT_PARENS.contains(&token);
        let is_right_paren = kind == PCAL_TOKEN_BUILTIN && RIGHT_PARENS.contains(&token);
        if is_delimiter {
            if self.paren_depth != 0 {
                return Err(self.create_tokenizing_error("Expression with an unmatched (, [, {, or << followed by"));
            }
            if self.is_in_quantifier {
                return Err(self.create_tokenizing_error("Expression with \\A or \\E but no following `:` followed by"));
            }
            self.end_expression();
            if !self.line.is_empty() {
                self.start_new_line();
            }
            return Ok(());
        }
        if is_left_paren {
            self.paren_depth += 1;
        }
        if is_right_paren {
            self.paren_depth -= 1;
            if self.paren_depth < 0 {
                return Err(self.create_tokenizing_error("Extra (unmatching)"));
            }
        }
        self.previous_token = if kind == PCAL_TOKEN_STRING { " ".to_string() } else { self.token.clone() };
        let token = self.token.as_str();
        if ["\\A", "∀", "\\E", "∃"].contains(&token) && self.paren_depth == 0 {
            self.is_in_quantifier = true;
        }
        if self.is_in_quantifier && token == ":" && self.paren_depth == 0 {
            self.is_in_quantifier = false;
        }
        if !token.is_empty() || kind == PCAL_TOKEN_STRING {
            self.line.push(create_pcal_token(token, self.column, kind));
        }
        self.token.clear();
        Ok(())
    }

    fn output_token(&mut self, kind: i32) -> PcalResult<()> {
        self.emit_token(kind)?;
        self.goto_start();
        Ok(())
    }

    fn add_and_goto(&mut self, next_state: ScanState) {
        self.add_next_char();
        self.scan_state = next_state;
    }

    fn skip_and_goto(&mut self, next_state: ScanState) {
        self.skip_next_char();
        self.scan_state = next_state;
    }

    fn step(&mut self, next: Option<char>) -> PcalResult<()> {
        match self.scan_state {
            ScanState::Start => {
                if is_space(next) {
                    self.skip_next_char();
                    self.goto_start();
                    return Ok(());
                }
                if is_letter(next) {
                    self.add_and_goto(ScanState::Id);
                    return Ok(());
                }
                if matches!(next, Some('ℕ' | 'ℤ' | 'ℝ')) {
                    self.add_next_char();
                    return self.output_token(PCAL_TOKEN_IDENT);
                }
                if is_digit(next) {
                    self.add_and_goto(ScanState::NumOrId);
                    return Ok(());
                }
                match next {
                    Some('\\') => self.add_and_goto(ScanState::Bs),
                    Some('-') => self.add_and_goto(ScanState::Dash1),
                    Some('=') => self.add_and_goto(ScanState::Eq1),
                    Some('(') => self.skip_and_goto(ScanState::LeftParen),
                    Some('"') => self.skip_and_goto(ScanState::String),
                    Some('\n') => {
                        self.skip_next_char();
                        self.start_new_line();
                        self.goto_start();
                    }
                    Some(character) if is_built_in_prefix(character.encode_utf8(&mut [0; 4])) => {
                        self.add_and_goto(ScanState::BuiltIn);
                    }
                    Some('\t') => self.scan_state = ScanState::Done,
                    _ => {
                        self.add_next_char();
                        return Err(self.create_tokenizing_error("Illegal lexeme"));
                    }
                }
                Ok(())
            }
            ScanState::Id => {
                if self.token == "WF_" || self.token == "SF_" {
                    return self.output_token(PCAL_TOKEN_BUILTIN);
                }
                if is_letter(next) || is_digit(next) {
                    self.add_next_char();
                    return Ok(());
                }
                let kind =
                    if get_built_in_symbols().contains(self.token.as_str()) { PCAL_TOKEN_BUILTIN } else { PCAL_TOKEN_IDENT };
                self.output_token(kind)
            }
            ScanState::NumOrId => {
                if is_digit(next) {
                    self.add_next_char();
                    return Ok(());
                }
                if is_letter(next) {
                    self.add_and_goto(ScanState::Id);
                    return Ok(());
                }
                self.output_token(PCAL_TOKEN_NUMBER)
            }
            ScanState::Bs => {
                if matches!(next, Some('b' | 'B' | 'o' | 'O' | 'h' | 'H')) {
                    self.add_and_goto(ScanState::NumOrBi);
                    return Ok(());
                }
                if is_letter(next) {
                    self.scan_state = ScanState::BsBuiltIn;
                    return Ok(());
                }
                if next == Some('*') {
                    self.skip_next_char();
                    self.token.clear();
                    self.scan_state = ScanState::LineComment;
                    return Ok(());
                }
                self.scan_state = ScanState::BuiltIn;
                Ok(())
            }
            ScanState::NumOrBi => {
                self.scan_state = if is_digit(next) { ScanState::Num } else { ScanState::BsBuiltIn };
                Ok(())
            }
            ScanState::Num => {
                if is_digit(next) {
                    self.add_next_char();
                    return Ok(());
                }
                if !is_letter(next) {
                    return self.output_token(PCAL_TOKEN_NUMBER);
                }
                self.add_next_char();
                if self.token.starts_with('\\') {
                    return Err(self.create_tokenizing_error("Illegal lexeme"));
                }
                self.scan_state = ScanState::Id;
                Ok(())
            }
            ScanState::BsBuiltIn => {
                if is_letter(next) && next != Some('_') {
                    self.add_next_char();
                    return Ok(());
                }
                if get_built_in_symbols().contains(self.token.as_str()) {
                    return self.output_token(PCAL_TOKEN_BUILTIN);
                }
                Err(self.create_tokenizing_error("Illegal lexeme "))
            }
            ScanState::BuiltIn => {
                let is_prefix = next.is_some_and(|character| {
                    let mut candidate = self.token.clone();
                    candidate.push(character);
                    is_built_in_prefix(&candidate)
                });
                if is_prefix {
                    self.add_next_char();
                    return Ok(());
                }
                if !get_built_in_symbols().contains(self.token.as_str()) {
                    backspace_pcal_reader(self.reader)?;
                    while !get_built_in_symbols().contains(self.token.as_str()) {
                        backspace_pcal_reader(self.reader)?;
                        if self.token.is_empty() {
                            return Err(self.create_tokenizing_error("Illegal lexeme"));
                        }
                        self.token.pop();
                    }
                    self.skip_next_char();
                }
                self.output_token(PCAL_TOKEN_BUILTIN)
            }
            ScanState::Dash1 | ScanState::Dash2 => {
                if next == Some('-') {
                    let next_state = if self.scan_state == ScanState::Dash1 { ScanState::Dash2 } else { ScanState::Dash3 };
                    self.add_and_goto(next_state);
                    return Ok(());
                }
                self.scan_state = ScanState::BuiltIn;
                Ok(())
            }
            ScanState::Dash3 => {
                if next != Some('-') {
                    return Err(self.create_tokenizing_error("Illegal lexeme"));
                }
                self.add_and_goto(ScanState::Dashes);
                Ok(())
            }
            ScanState::Dashes => {
                if next == Some('-') {
                    self.add_next_char();
                    return Ok(());
                }
                self.output_token(TOKEN_TYPE_DASHES)
            }
            ScanState::Eq1 | ScanState::Eq2 => {
                if next == Some('=') {
                    let next_state = if self.scan_state == ScanState::Eq1 { ScanState::Eq2 } else { ScanState::Eq3 };
                    self.add_and_goto(next_state);
                    return Ok(());
                }
                self.scan_state = ScanState::BuiltIn;
                Ok(())
            }
            ScanState::Eq3 => {
                if next != Some('=') {
                    return Err(self.create_tokenizing_error("Illegal lexeme"));
                }
                self.add_and_goto(ScanState::Eqs);
                Ok(())
            }
            ScanState::Eqs => {
                if next == Some('=') {
                    self.add_next_char();
                    return Ok(());
                }
                self.output_token(TOKEN_TYPE_END_MODULE)
            }
            ScanState::LeftParen => {
                if next == Some('*') {
                    self.state.comment_depth = 1;
                    self.skip_and_goto(ScanState::Comment);
                    return Ok(());
                }
                self.token = "(".to_string();
                self.scan_state = ScanState::BuiltIn;
                Ok(())
            }
            ScanState::String => {
                if next == Some('\\') {
                    self.add_and_goto(ScanState::EscString);
                    return Ok(());
                }
                if next == Some('"') {
                    self.skip_next_char();
                    return self.output_token(PCAL_TOKEN_STRING);
                }
                self.add_next_char();
                if !next.is_some_and(|character| STRING_CHARS.contains(character)) {
                    return Err(self.create_tokenizing_error("Illegal character in string"));
                }
                Ok(())
            }
            ScanState::EscString => {
                self.add_next_char();
                if !matches!(next, Some('"' | '\\' | 't' | 'n' | 'f' | 'r')) {
                    return Err(self.create_tokenizing_error("Illegal character following \\ in string"));
                }
                self.scan_state = ScanState::String;
                Ok(())
            }
            ScanState::LineComment => {
                if next == Some('(') {
                    self.skip_and_goto(ScanState::LineComParen);
                    return Ok(());
                }
                if next == Some('*') && self.state.comment_depth > 0 {
                    self.skip_and_goto(ScanState::LineComStar);
                    return Ok(());
                }
                if next == Some('\n') || next == Some('\t') {
                    self.token.clear();
                    self.state.comment_depth = 0;
                    self.goto_start();
                    return Ok(());
                }
                if self.state.comment_depth == 0 {
                    self.add_next_char();
                } else {
                    self.skip_next_char();
                }
                Ok(())
            }
            ScanState::LineComParen => {
                if next == Some('*') {
                    self.state.comment_depth += 1;
                    self.skip_and_goto(ScanState::LineComment);
                    return Ok(());
                }
                if self.state.comment_depth == 0 {
                    self.token.push('(');
                }
                self.scan_state = ScanState::LineComment;
                Ok(())
            }
            ScanState::LineComStar => {
                if next == Some(')') {
                    self.state.comment_depth -= 1;
                    if self.state.comment_depth < 0 {
                        return Err(create_pcal_bug_error("Failure of assertion: case LINE_COM_STAR"));
                    }
                    self.skip_and_goto(ScanState::LineComment);
                    return Ok(());
                }
                if self.state.comment_depth == 0 {
                    self.token.push('*');
                }
                self.scan_state = ScanState::LineComment;
                Ok(())
            }
            ScanState::Comment | ScanState::OrComment => {
                let is_first_line = self.scan_state == ScanState::Comment;
                if next == Some('*') {
                    self.skip_and_goto(if is_first_line { ScanState::CommentStar } else { ScanState::OrCommentStar });
                    return Ok(());
                }
                if next == Some('(') {
                    self.skip_and_goto(if is_first_line { ScanState::CommentParen } else { ScanState::OrCommentParen });
                    return Ok(());
                }
                if next == Some('\n') {
                    self.token.clear();
                    self.skip_next_char();
                    self.start_new_line();
                    self.scan_state = ScanState::OrComment;
                    return Ok(());
                }
                if next == Some('\t') {
                    return Err(create_pcal_error(if is_first_line {
                        "Input ended in the middle of a comment"
                    } else {
                        "Input ended in the middle of a multi-line comment"
                    }));
                }
                if self.state.comment_depth == 1 {
                    self.add_next_char();
                } else {
                    self.skip_next_char();
                }
                Ok(())
            }
            ScanState::CommentStar | ScanState::OrCommentStar => {
                let comment_state =
                    if self.scan_state == ScanState::CommentStar { ScanState::Comment } else { ScanState::OrComment };
                if next != Some(')') {
                    if self.state.comment_depth == 1 {
                        self.token.push('*');
                    }
                    self.scan_state = comment_state;
                    return Ok(());
                }
                self.skip_next_char();
                self.state.comment_depth -= 1;
                if comment_state == ScanState::OrComment && self.state.comment_depth < 0 {
                    return Err(create_pcal_bug_error("Assertion failure"));
                }
                if self.state.comment_depth != 0 {
                    self.scan_state = comment_state;
                    return Ok(());
                }
                self.token.clear();
                self.goto_start();
                Ok(())
            }
            ScanState::CommentParen | ScanState::OrCommentParen => {
                let comment_state =
                    if self.scan_state == ScanState::CommentParen { ScanState::Comment } else { ScanState::OrComment };
                if next == Some('*') {
                    self.state.comment_depth += 1;
                    self.skip_and_goto(comment_state);
                    return Ok(());
                }
                if self.state.comment_depth == 1 {
                    self.token.push('(');
                }
                self.scan_state = comment_state;
                Ok(())
            }
            ScanState::Done => Ok(()),
        }
    }
}

fn tokenize(
    state: &mut PcalTokenizerState,
    reader: &mut PcalCharReader,
    is_expr: bool,
    is_in_define_block: bool,
) -> PcalResult<PcalExpr> {
    let column = reader.vcolumn;
    let next_char = get_next_pcal_char(reader);
    let mut tokenizer = PcalTokenizer {
        state,
        reader,
        is_expr,
        is_in_define_block,
        lines: Vec::new(),
        line: Vec::new(),
        token: String::new(),
        scan_state: ScanState::Start,
        column,
        next_column: column,
        next_char,
        paren_depth: 0,
        is_in_quantifier: false,
        is_expr_end: false,
        previous_token: " ".to_string(),
    };
    while tokenizer.scan_state != ScanState::Done && !tokenizer.is_expr_end {
        tokenizer.step(tokenizer.next_char)?;
    }
    if tokenizer.next_char != Some('\n') {
        backspace_pcal_reader(tokenizer.reader)?;
    }
    Ok(create_normalized_pcal_expr(tokenizer.lines))
}

pub(super) fn tokenize_pcal_expr(
    state: &mut PcalTokenizerState,
    reader: &mut PcalCharReader,
    is_in_define_block: bool,
) -> PcalResult<PcalExpr> {
    tokenize(state, reader, true, is_in_define_block)
}

pub(super) fn get_pcal_algorithm_token(state: &mut PcalTokenizerState, reader: &mut PcalCharReader) -> PcalResult<String> {
    tokenize(state, reader, false, false)?;
    Ok(state.delimiter.clone())
}
