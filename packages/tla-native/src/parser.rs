// A port of packages/tla-ts/src/parser.ts for parse(source, "tlc"), the path parseModule takes.
// tlapm mode is left out, so attempt(), commit(), withRestorePoint() and withBracketLayout(),
// which only act in tlapm mode, are inlined as plain calls, and isTlapm is false throughout.

use std::borrow::Cow;

use crate::ast::{
    AssumeProve, AssumeProveLabel, Assumption, Bound, BoundPattern, CaseArm, Declaration,
    Definition, DefinitionUnit, ExceptPathStep, ExceptUpdate, Expression, ExpressionKind, Fact,
    Facts, FunctionDefinition, Hypothesis, Instance, Junction, Location, Module, ModuleUnit,
    NewSymbol, Operand, OperatorDefinition, Point, Proof, ProofStep, Quantifier, Range,
    RecordField, Selector, StepBody, Statement, Substitution, SymbolLevel, Text,
    UseOrHide,
};
use crate::sany::generator_def_entries::get_def_entry_errors;
use crate::sany::source::SourceFile;
use crate::errors::{ParseError, ParseResult, SyntaxFailure};
use crate::js::{format_number, get_json_string};
use crate::lexer::{get_numeral_value, read_at_as_identifier, scan_tokens, Token, TokenKind};

#[derive(Clone, Copy)]
struct Precedence {
    low: u32,
    high: u32,
}

#[derive(Clone, Copy)]
struct InfixOperator {
    low: u32,
    high: u32,
    is_associative: bool,
}

const POSTFIX_PRECEDENCE: Precedence = Precedence { low: 15, high: 15 };
const FUNCTION_PRECEDENCE: Precedence = Precedence { low: 16, high: 16 };
const NEGATION_PRECEDENCE: u32 = 12;
const NO_OFFSIDE: i64 = -1;

fn get_infix_operator(text: &str) -> Option<InfixOperator> {
    let (low, high, is_associative) = match text {
        "=>" => (1, 1, false),
        "<=>" | "~>" | "-+->" => (2, 2, false),
        "/\\" | "\\/" => (3, 3, true),
        "=" | "#" | "<" | ">" | "<=" | ">=" | "\\in" | "\\notin" | "\\subseteq" | "\\subset"
        | "\\supseteq" | "\\supset" | "\\sqsubseteq" | "\\sqsupseteq" | "\\sqsubset"
        | "\\sqsupset" | "\\prec" | "\\preceq" | "\\succ" | "\\succeq" | "\\sim" | "\\simeq"
        | "\\approx" | "\\cong" | "\\asymp" | "\\doteq" | "\\propto" | "\\ll" | "\\gg" | "|-"
        | "-|" | "|=" | "=|" | ":=" | "::=" => (5, 5, false),
        "\\cdot" => (5, 14, true),
        "@@" => (6, 6, true),
        ":>" | "<:" => (7, 7, false),
        "\\cup" | "\\cap" => (8, 8, true),
        "\\" => (8, 8, false),
        ".." | "..." => (9, 9, false),
        "##" | "$" | "$$" | "??" => (9, 13, true),
        "!!" => (9, 13, false),
        "\\sqcap" | "\\sqcup" | "\\uplus" => (9, 13, true),
        "\\wr" => (9, 14, false),
        "+" | "++" | "(+)" | "\\oplus" => (10, 10, true),
        "%" => (10, 11, false),
        "%%" | "|" | "||" => (10, 11, true),
        "\\X" => (10, 13, false),
        "-" | "--" | "(-)" | "\\ominus" => (11, 11, true),
        "*" | "**" => (13, 13, true),
        "/" | "//" | "\\div" => (13, 13, false),
        "\\o" | "(.)" | "\\odot" => (13, 13, true),
        "(/)" | "\\oslash" => (13, 13, false),
        "(\\X)" | "\\otimes" | "&" | "&&" | "\\star" | "\\bullet" | "\\bigcirc" => (13, 13, true),
        "^" | "^^" => (14, 14, false),
        _ => return None,
    };
    Some(InfixOperator { low, high, is_associative })
}

fn is_infix_operator(text: &str) -> bool {
    get_infix_operator(text).is_some()
}

fn is_postfix_operator(text: &str) -> bool {
    matches!(text, "^+" | "^*" | "^#")
}

fn is_definable_postfix_operator(text: &str) -> bool {
    is_postfix_operator(text) || text == "'"
}

fn is_prefix_operator_reference(text: &str) -> bool {
    matches!(text, "-" | "~" | "-.")
}

fn is_definable_prefix_operator(text: &str) -> bool {
    matches!(
        text,
        "-." | "~" | "[]" | "<>" | "ENABLED" | "UNCHANGED" | "SUBSET" | "UNION" | "DOMAIN"
    )
}

fn is_expression_prefix(text: &str) -> bool {
    matches!(
        text,
        "-" | "~" | "/\\" | "\\/" | "SUBSET" | "UNION" | "DOMAIN" | "ENABLED" | "UNCHANGED" | "[]" | "<>"
    )
}

fn is_operator_argument(text: &str) -> bool {
    matches!(text, "SUBSET" | "UNION" | "DOMAIN" | "ENABLED" | "UNCHANGED" | "[]" | "<>")
        || is_definable_postfix_operator(text)
}

fn is_selector_symbol(text: &str) -> bool {
    matches!(text, "<<" | ">>" | ":" | "@" | "(")
}

// Deviation from SANY: TLAplusParser#OpOrExpr's lookahead omits PROPOSITION, LEMMA and COROLLARY, so SANY parses an operator argument before them as an expression.
fn is_unit_keyword(text: &str) -> bool {
    matches!(
        text,
        "ASSUME"
            | "ASSUMPTION"
            | "AXIOM"
            | "CONSTANT"
            | "CONSTANTS"
            | "COROLLARY"
            | "INSTANCE"
            | "LEMMA"
            | "LOCAL"
            | "PROPOSITION"
            | "RECURSIVE"
            | "THEOREM"
            | "VARIABLE"
            | "VARIABLES"
    )
}

fn is_theorem_keyword(text: &str) -> bool {
    matches!(text, "THEOREM" | "LEMMA" | "COROLLARY" | "PROPOSITION")
}

fn is_proof_start_keyword(text: &str) -> bool {
    matches!(text, "BY" | "PROOF" | "OBVIOUS" | "OMITTED")
}

fn is_provable_step(body: &StepBody<'_>) -> bool {
    matches!(body, StepBody::Qed | StepBody::Pick { .. } | StepBody::Case(_) | StepBody::Assert { .. })
}

fn is_unnamed_step_label(label: &str) -> bool {
    matches!(label, "" | "*" | "-")
}

fn is_fact_keyword(text: &str) -> bool {
    matches!(
        text,
        "CASE"
            | "CHOOSE"
            | "DOMAIN"
            | "ENABLED"
            | "IF"
            | "LAMBDA"
            | "LET"
            | "MODULE"
            | "SF_"
            | "SUBSET"
            | "UNCHANGED"
            | "UNION"
            | "WF_"
    )
}

fn get_new_symbol_level(text: &str) -> Option<SymbolLevel> {
    Some(match text {
        "CONSTANT" | "CONSTANTS" => SymbolLevel::Constant,
        "VARIABLE" | "VARIABLES" => SymbolLevel::Variable,
        "STATE" => SymbolLevel::State,
        "ACTION" | "ACTIONS" => SymbolLevel::Action,
        "TEMPORAL" | "TEMPORALS" => SymbolLevel::Temporal,
        _ => return None,
    })
}

fn is_new_symbol_start(text: &str) -> bool {
    text == "NEW" || get_new_symbol_level(text).is_some()
}

fn is_opening_bracket(text: &str) -> bool {
    matches!(text, "(" | "[" | "{" | "<<")
}

fn is_closing_bracket(text: &str) -> bool {
    matches!(text, ")" | "]" | "}" | ">>" | "]_" | ">>_")
}

fn create_expression<'src>(kind: ExpressionKind<'src>, location: Location) -> Expression<'src> {
    Expression { kind, location, parenthesized: None }
}

fn is_operator_expression(expression: &Expression<'_>) -> bool {
    match &expression.kind {
        ExpressionKind::Prime(_) | ExpressionKind::Product { .. } => true,
        ExpressionKind::Junction { is_bulleted, .. } => !is_bulleted,
        ExpressionKind::Apply { operator, args, .. } => {
            if args.len() == 2 {
                is_infix_operator(operator)
            } else {
                is_postfix_operator(operator)
            }
        }
        _ => false,
    }
}

fn is_bullet(token: Token<'_>) -> bool {
    (token.text == "/\\" || token.text == "\\/")
        && token.spelling != Some("\\land")
        && token.spelling != Some("\\lor")
}

fn is_operator_name(text: &str) -> bool {
    is_infix_operator(text) || is_postfix_operator(text) || text == "-."
}

fn get_operator_application<'src>(
    operator: &'src str,
    argument: Expression<'src>,
    location: Location,
) -> Expression<'src> {
    let argument = Box::new(argument);
    let kind = match operator {
        "ENABLED" => ExpressionKind::Enabled(argument),
        "UNCHANGED" => ExpressionKind::Unchanged(argument),
        "[]" => ExpressionKind::Always(argument),
        "<>" => ExpressionKind::Eventually(argument),
        "'" => ExpressionKind::Prime(argument),
        _ => ExpressionKind::Apply {
            operator: Cow::Borrowed(operator),
            spelling: None,
            args: vec![*argument],
            argument_counts: None,
            arguments_range: None,
            selector_ranges: None,
            argument_ranges: None,
        },
    };
    create_expression(kind, location)
}

const FIRST_ARGUMENT_NAME: &str = "#0";

fn describe_token(token: Token<'_>) -> String {
    if token.kind == TokenKind::End {
        "end of input".to_string()
    } else {
        get_json_string(token.text)
    }
}

fn join_names<'src>(mut names: Vec<Text<'src>>) -> Text<'src> {
    if names.len() == 1 {
        return names.pop().unwrap_or_default();
    }
    Cow::Owned(names.join("!"))
}

struct RangedName<'src> {
    name: &'src str,
    range: Range,
}

fn get_names<'src>(names: Vec<RangedName<'src>>) -> (Vec<&'src str>, Vec<Range>) {
    names.into_iter().map(|named| (named.name, named.range)).unzip()
}

enum ExceptComponent<'src> {
    Field(&'src str),
    Index(Vec<Expression<'src>>),
}

struct StepStart<'src> {
    name: Option<String>,
    token: &'src str,
    location: Location,
}

struct OpenModule<'src> {
    record_fields: Vec<&'src str>,
    has_recursive_let: bool,
}

pub struct ParsedModule<'src> {
    pub module: Module<'src>,
    pub tokens: Vec<Token<'src>>,
}

struct Parser<'src> {
    source: &'src str,
    tokens: Vec<Token<'src>>,
    cursor: usize,
    offside_columns: Vec<i64>,
    last_operator: Option<Precedence>,
    preceding_operator: Option<Precedence>,
    recursive_scopes: Vec<Vec<&'src str>>,
    open_modules: Vec<OpenModule<'src>>,
    root_name: &'src str,
    last_arguments_range: Option<Range>,
    is_keyword_module_name: bool,
    proof_levels: Vec<f64>,
    is_tlc: bool,
}

impl<'src> Parser<'src> {
    fn is_recursive_name(&self, name: &str) -> bool {
        self.recursive_scopes.last().is_some_and(|scope| scope.contains(&name))
    }

    fn get_location(&self, token: Token<'src>) -> Location {
        Location { line: token.line, column: token.column, range: None }
    }

    fn get_range(&self, start: usize, end: i64) -> Range {
        Range { start: start as i32, end: end as i32 }
    }

    fn get_range_to_cursor(&self, start: usize) -> Range {
        self.get_range(start, self.cursor as i64 - 1)
    }

    fn set_range(&self, location: &mut Location, start: usize, end: i64) {
        location.range = Some(self.get_range(start, end));
    }

    fn with_range(&self, location: &mut Location, start: usize) {
        self.set_range(location, start, self.cursor as i64 - 1);
    }

    fn get_range_end(&self, start: usize) -> Point {
        let token = self.tokens[self.get_range_to_cursor(start).end as usize];
        Point { line: token.line, column: token.end_column }
    }

    fn peek_raw(&self, offset: usize) -> Token<'src> {
        self.tokens[(self.cursor + offset).min(self.tokens.len() - 1)]
    }

    fn peek(&self, offset: usize) -> Token<'src> {
        let token = self.peek_raw(offset);
        let Some(&offside_column) = self.offside_columns.last() else {
            return token;
        };
        if offside_column == NO_OFFSIDE || token.kind == TokenKind::End {
            return token;
        }
        if i64::from(token.column) <= offside_column {
            Token { kind: TokenKind::End, text: "", ..token }
        } else {
            token
        }
    }

    fn create_error(&self, message: String, line: u32, column: u32) -> ParseError {
        let end = self.tokens[self.tokens.len() - 1];
        let is_end = line == end.line && column == end.column;
        ParseError::Syntax {
            message: format!("{message} at line {line}, column {column}"),
            failure: Some(SyntaxFailure { reason: message, line, column, is_end }),
        }
    }

    fn create_error_at(&self, message: String, token: Token<'src>) -> ParseError {
        self.create_error(message, token.line, token.column)
    }

    fn create_unexpected(&self, message: String) -> ParseError {
        self.create_error_at(message, self.peek_raw(0))
    }

    // Deviation from SANY: TLAplusParser#belchDEF reads a field named THEOREM, AXIOM, DOMAIN or a like keyword as that keyword, so SANY rejects the definition after it.
    fn is_field_name(&self, token: Token<'src>) -> bool {
        token.kind == TokenKind::Identifier
            || token.kind == TokenKind::Keyword
            || (token.kind == TokenKind::Operator && token.text == "_")
    }

    fn is_at(&self, text: &str, offset: usize) -> bool {
        let token = self.peek(offset);
        token.text == text && token.kind != TokenKind::String && token.kind != TokenKind::End
    }

    // SANY's lexer reads a [] right before ASSUME or PROVE as one token, []ASSUME or []PROVE; tlapm has neither.
    fn is_box_at(&self, keyword: &str, offset: usize) -> bool {
        let boxed = self.peek(offset);
        let next = self.peek(offset + 1);
        boxed.kind == TokenKind::Operator
            && boxed.text == "[]"
            && next.kind == TokenKind::Keyword
            && next.text == keyword
            && next.line == boxed.line
            && next.column == boxed.end_column + 1
    }

    fn is_assume_at(&self, offset: usize) -> bool {
        self.is_at("ASSUME", offset) || self.is_box_at("ASSUME", offset)
    }

    fn advance(&mut self) -> ParseResult<Token<'src>> {
        let token = self.peek(0);
        if token.kind == TokenKind::End {
            return Err(self.create_unexpected("Unexpected end of expression".to_string()));
        }
        self.cursor += 1;
        Ok(token)
    }

    fn accept(&mut self, text: &str) -> bool {
        if !self.is_at(text, 0) {
            return false;
        }
        self.cursor += 1;
        true
    }

    fn expect(&mut self, text: &str) -> ParseResult<Token<'src>> {
        if !self.is_at(text, 0) {
            let message = format!(
                "Expected {} but found {}",
                get_json_string(text),
                describe_token(self.peek(0))
            );
            return Err(self.create_unexpected(message));
        }
        self.advance()
    }

    fn expect_expression_identifier(&mut self) -> ParseResult<&'src str> {
        let token = self.peek(0);
        if token.kind != TokenKind::Identifier {
            let message = format!("Expected an identifier but found {}", describe_token(token));
            return Err(self.create_unexpected(message));
        }
        self.cursor += 1;
        Ok(token.text)
    }

    fn reject_at(&self, usage: &str, token: Token<'src>) -> ParseResult<()> {
        if token.kind == TokenKind::Identifier && token.text == "@" {
            let message = format!(
                "The @ symbol has special syntactic meaning and cannot be used as {usage}"
            );
            return Err(self.create_error_at(message, token));
        }
        Ok(())
    }

    fn expect_identifier(&mut self) -> ParseResult<&'src str> {
        self.reject_at("an ordinary declared identifier", self.peek(0))?;
        self.expect_expression_identifier()
    }

    fn expect_name(&mut self) -> ParseResult<RangedName<'src>> {
        let start = self.cursor;
        let name = self.expect_identifier()?;
        Ok(RangedName { name, range: self.get_range_to_cursor(start) })
    }

    fn expect_substitution_target(&mut self) -> ParseResult<&'src str> {
        let token = self.peek(0);
        let is_operator = token.kind != TokenKind::String
            && (is_definable_prefix_operator(token.text)
                || is_infix_operator(token.text)
                || is_definable_postfix_operator(token.text));
        if !is_operator {
            return self.expect_identifier();
        }
        self.cursor += 1;
        Ok(token.text)
    }

    fn expect_module_name(&mut self) -> ParseResult<&'src str> {
        if self.peek(0).kind == TokenKind::Identifier || !self.is_field_name(self.peek(0)) {
            return self.expect_identifier();
        }
        self.is_keyword_module_name = true;
        Ok(self.advance()?.text)
    }

    fn parse_separated<Item>(
        &mut self,
        separator: &str,
        mut parse_item: impl FnMut(&mut Self) -> ParseResult<Item>,
    ) -> ParseResult<Vec<Item>> {
        let mut items = vec![parse_item(self)?];
        while self.accept(separator) {
            items.push(parse_item(self)?);
        }
        Ok(items)
    }

    fn is_bindable_at(&self, offset: usize) -> bool {
        self.peek(offset).kind == TokenKind::Identifier && !self.is_at("@", offset)
    }

    fn is_bound_ahead(&self, start: usize) -> bool {
        if self.is_at("<<", start) {
            let mut offset = start + 1;
            while self.is_bindable_at(offset) || self.is_at(",", offset) {
                offset += 1;
            }
            return self.is_at(">>", offset) && self.is_at("\\in", offset + 1);
        }
        let mut offset = start;
        while self.is_bindable_at(offset) {
            if self.is_at("\\in", offset + 1) {
                return true;
            }
            if !self.is_at(",", offset + 1) {
                return false;
            }
            offset += 2;
        }
        false
    }

    fn is_label_ahead(&self) -> bool {
        if self.is_at("::", 0) {
            return true;
        }
        if !self.is_at("(", 0) {
            return false;
        }
        let mut offset = 1;
        while self.peek(offset).kind == TokenKind::Identifier && self.is_at(",", offset + 1) {
            offset += 2;
        }
        self.peek(offset).kind == TokenKind::Identifier
            && self.is_at(")", offset + 1)
            && self.is_at("::", offset + 2)
    }

    fn parse_pattern(&mut self) -> ParseResult<BoundPattern<'src>> {
        if !self.accept("<<") {
            let named = self.expect_name()?;
            return Ok(BoundPattern::Name { name: named.name, ranges: vec![named.range] });
        }
        let named = if self.is_at(">>", 0) {
            vec![]
        } else {
            self.parse_separated(",", Self::expect_name)?
        };
        let (names, ranges) = get_names(named);
        self.expect(">>")?;
        Ok(BoundPattern::Tuple { names, ranges })
    }

    fn parse_bound(&mut self) -> ParseResult<Vec<Bound<'src>>> {
        let patterns = self.parse_separated(",", Self::parse_pattern)?;
        self.expect("\\in")?;
        let set = self.parse_expression(0)?;
        Ok(patterns
            .into_iter()
            .enumerate()
            .map(|(index, pattern)| Bound { pattern, set: set.clone(), shares_set: index > 0 })
            .collect())
    }

    // tlapm's func_boundeds reads another bound only where names and \in follow the comma.
    fn parse_bounds(&mut self) -> ParseResult<Vec<Bound<'src>>> {
        let mut bounds = self.parse_bound()?;
        while self.is_at(",", 0) {
            self.advance()?;
            bounds.extend(self.parse_bound()?);
        }
        Ok(bounds)
    }

    fn parse_subscript(
        &mut self,
        is_fairness: bool,
    ) -> ParseResult<(Expression<'src>, Vec<Expression<'src>>)> {
        let token = self.peek(0);
        if token.kind == TokenKind::Identifier {
            let start = self.cursor;
            let mut names: Vec<Text<'src>> = vec![];
            let mut selector_ranges = vec![];
            let mut last_selector = self.cursor;
            let mut element_args: Vec<Vec<Expression<'src>>> = vec![];
            loop {
                if !element_args.is_empty() {
                    if !(self.is_at("!", 0) && self.peek(1).kind == TokenKind::Identifier) {
                        break;
                    }
                    self.advance()?;
                }
                last_selector = self.cursor;
                selector_ranges.push(self.get_range(self.cursor, self.cursor as i64));
                names.push(Cow::Borrowed(self.expect_expression_identifier()?));
                let args = if self.is_at("(", 0) { self.parse_arguments()? } else { vec![] };
                element_args.push(args);
            }
            let is_hooked = is_fairness
                && element_args.last().is_some_and(|args| !args.is_empty())
                && self.is_at("(", 0);
            let last_args = if is_hooked {
                vec![]
            } else {
                let last_args = element_args.pop().unwrap_or_default();
                element_args.push(vec![]);
                last_args
            };
            let argument_counts: Vec<usize> = element_args.iter().map(Vec::len).collect();
            let mut location = self.get_location(token);
            let end = if is_hooked { self.cursor as i64 - 1 } else { last_selector as i64 };
            self.set_range(&mut location, start, end);
            let name = join_names(names);
            let subscript = if argument_counts.iter().all(|count| *count == 0) {
                if name == "@" {
                    ExpressionKind::ExceptAt
                } else {
                    ExpressionKind::Identifier { name, spelling: None, selector_ranges: None }
                }
            } else {
                let has_counts =
                    argument_counts[..argument_counts.len() - 1].iter().any(|count| *count > 0);
                ExpressionKind::Apply {
                    operator: name,
                    spelling: None,
                    args: element_args.into_iter().flatten().collect(),
                    argument_counts: has_counts.then_some(argument_counts),
                    arguments_range: if is_hooked { self.last_arguments_range } else { location.range },
                    selector_ranges: Some(selector_ranges),
                    argument_ranges: None,
                }
            };
            return Ok((create_expression(subscript, location), last_args));
        }
        if self.is_at("<<", 0) || self.is_at("(", 0) || self.is_at("{", 0) || self.is_at("[", 0) {
            let start = self.cursor;
            let mut subscript = self.parse_primary(None)?;
            if subscript.location.range.is_none() {
                self.with_range(&mut subscript.location, start);
            }
            return Ok((subscript, vec![]));
        }
        Err(self.create_unexpected(format!("Expected a subscript but found {}", describe_token(token))))
    }

    fn is_definition_ahead(&self, operator: Token<'src>) -> bool {
        let token = self.peek(1);
        let next = self.peek(2);
        if token.kind == TokenKind::Identifier && next.text == "==" {
            return true;
        }
        if token.line == operator.line {
            return false;
        }
        if token.text == "-." {
            return true;
        }
        token.kind == TokenKind::Identifier
            && (next.text == "("
                || next.text == "["
                || (next.kind == TokenKind::Operator
                    && self.is_at(
                        "==",
                        if is_definable_postfix_operator(next.text) { 3 } else { 4 },
                    )))
    }

    fn is_standalone(&self, operator: Token<'src>) -> bool {
        let token = self.peek(1);
        token.kind == TokenKind::End
            || token.kind == TokenKind::ModuleEnd
            || token.kind == TokenKind::Separator
            || self.is_at(",", 1)
            || self.is_at(")", 1)
            || (token.kind == TokenKind::Keyword && is_unit_keyword(token.text))
            || self.is_definition_ahead(operator)
    }

    fn parse_argument(&mut self) -> ParseResult<Expression<'src>> {
        let token = self.peek(0);
        let is_operator_alone = token.kind == TokenKind::Operator
            && (is_infix_operator(token.text) || is_prefix_operator_reference(token.text))
            && self.is_standalone(token);
        if is_operator_alone && token.text == "\\X" && token.spelling != Some("×") {
            return Err(self.create_error_at(
                "\\X may not be used as an infix operator".to_string(),
                token,
            ));
        }
        if is_operator_alone {
            self.cursor += 1;
            let mut reference = create_expression(
                ExpressionKind::OperatorReference { operator: token.text, spelling: token.spelling },
                self.get_location(token),
            );
            self.with_range(&mut reference.location, self.cursor - 1);
            return Ok(reference);
        }
        let is_prefix_alone = token.kind != TokenKind::String
            && is_operator_argument(token.text)
            && self.is_standalone(token);
        if is_prefix_alone {
            self.cursor += 1;
            let location = self.get_location(token);
            if is_postfix_operator(token.text) {
                let mut reference = create_expression(
                    ExpressionKind::OperatorReference {
                        operator: token.text,
                        spelling: token.spelling,
                    },
                    location,
                );
                self.with_range(&mut reference.location, self.cursor - 1);
                return Ok(reference);
            }
            let name = FIRST_ARGUMENT_NAME;
            let argument = create_expression(
                ExpressionKind::Identifier {
                    name: Cow::Borrowed(name),
                    spelling: None,
                    selector_ranges: None,
                },
                location,
            );
            let mut lambda = create_expression(
                ExpressionKind::Lambda {
                    params: vec![name],
                    param_ranges: None,
                    body: Box::new(get_operator_application(token.text, argument, location)),
                    operator: Some(token.text),
                },
                self.get_location(token),
            );
            self.with_range(&mut lambda.location, self.cursor - 1);
            return Ok(lambda);
        }
        if self.is_at("LAMBDA", 0) {
            let start = self.cursor;
            self.advance()?;
            let (params, param_ranges) = get_names(self.parse_separated(",", Self::expect_name)?);
            self.expect(":")?;
            let body = self.parse_expression(0)?;
            let mut lambda = create_expression(
                ExpressionKind::Lambda {
                    params,
                    param_ranges: Some(param_ranges),
                    body: Box::new(body),
                    operator: None,
                },
                self.get_location(token),
            );
            self.with_range(&mut lambda.location, start);
            return Ok(lambda);
        }
        self.parse_expression(0)
    }

    fn parse_arguments(&mut self) -> ParseResult<Vec<Expression<'src>>> {
        let start = self.cursor;
        self.expect("(")?;
        let args = self.parse_separated(",", Self::parse_argument)?;
        self.expect(")")?;
        self.last_arguments_range = Some(self.get_range_to_cursor(start));
        Ok(args)
    }

    fn parse_junction_list(&mut self) -> ParseResult<Expression<'src>> {
        let bullet = self.advance()?;
        self.offside_columns.push(i64::from(bullet.column));
        let mut operands = vec![self.parse_expression(0)?];
        loop {
            let next = self.peek_raw(0);
            if !(is_bullet(next) && next.text == bullet.text && next.column == bullet.column) {
                break;
            }
            self.cursor += 1;
            operands.push(self.parse_expression(0)?);
        }
        self.offside_columns.pop();
        let junction = if bullet.text == "/\\" { Junction::And } else { Junction::Or };
        Ok(create_expression(
            ExpressionKind::Junction { junction, operands, is_bulleted: true, prefix_ends: None },
            self.get_location(bullet),
        ))
    }

    fn parse_record_field(
        &mut self,
        is_record: bool,
        read_name: impl FnOnce(&mut Self) -> ParseResult<&'src str>,
    ) -> ParseResult<RecordField<'src>> {
        let field_start = self.cursor;
        let mut field_location = self.get_location(self.peek(0));
        let name = read_name(self)?;
        if let Some(open) = self.open_modules.last_mut() {
            open.record_fields.push(name);
        }
        self.with_range(&mut field_location, field_start);
        self.expect(if is_record { "|->" } else { ":" })?;
        let value = self.parse_expression(0)?;
        Ok(RecordField { name, value, location: field_location })
    }

    fn parse_except_update(&mut self) -> ParseResult<ExceptUpdate<'src>> {
        let mut heir_starts = vec![self.cursor];
        self.expect("!")?;
        let mut components = vec![];
        while self.is_at(".", 0) || self.is_at("[", 0) {
            heir_starts.push(self.cursor);
            if self.accept(".") {
                if !self.is_field_name(self.peek(0)) {
                    let message =
                        format!("Expected a field name but found {}", describe_token(self.peek(0)));
                    return Err(self.create_unexpected(message));
                }
                self.reject_at("a record field selector", self.peek(0))?;
                components.push(ExceptComponent::Field(self.advance()?.text));
                continue;
            }
            self.expect("[")?;
            components.push(ExceptComponent::Index(
                self.parse_separated(",", |parser| parser.parse_expression(0))?,
            ));
            self.expect("]")?;
        }
        heir_starts.push(self.cursor);
        heir_starts.push(self.cursor + 1);
        self.expect("=")?;
        let value = self.parse_expression(0)?;
        heir_starts.push(self.cursor);
        let get_heir_range = |index: usize| Range {
            start: heir_starts[index] as i32,
            end: heir_starts[index + 1] as i32 - 1,
        };
        let path = components
            .into_iter()
            .enumerate()
            .map(|(index, component)| match component {
                ExceptComponent::Field(name) => ExceptPathStep::Field { name },
                ExceptComponent::Index(args) => ExceptPathStep::Index {
                    args,
                    // Deviation from SANY: past the last heir it throws; tla-ts locates the $Tuple at the component.
                    tuple_range: get_heir_range(if 2 * index + 1 < heir_starts.len() - 1 {
                        2 * index + 1
                    } else {
                        index + 1
                    }),
                },
            })
            .collect();
        Ok(ExceptUpdate { path, value, range: self.get_range_to_cursor(heir_starts[0]) })
    }

    fn parse_bracket(&mut self, start: Token<'src>) -> ParseResult<Expression<'src>> {
        let location = self.get_location(start);
        let is_identifier = self.peek(0).kind == TokenKind::Identifier;
        let is_record = self.is_at("|->", 1) && (is_identifier || self.is_field_name(self.peek(0)));
        if is_record || (is_identifier && self.is_at(":", 1)) {
            let mut fields = vec![self.parse_record_field(is_record, |parser| {
                if is_identifier {
                    parser.expect_identifier()
                } else {
                    Ok(parser.advance()?.text)
                }
            })?];
            if self.accept(",") {
                fields.extend(self.parse_separated(",", |parser| {
                    parser.parse_record_field(is_record, Self::expect_identifier)
                })?);
            }
            self.expect("]")?;
            return Ok(create_expression(
                ExpressionKind::Record { is_set: !is_record, fields },
                location,
            ));
        }
        if self.is_bound_ahead(0) {
            let bounds = self.parse_bounds()?;
            self.expect("|->")?;
            let body = self.parse_expression(0)?;
            self.expect("]")?;
            return Ok(create_expression(
                ExpressionKind::FunctionConstruction { bounds, body: Box::new(body) },
                location,
            ));
        }
        let expression = self.parse_expression(0)?;
        if self.accept("->") {
            let range = self.parse_expression(0)?;
            self.expect("]")?;
            return Ok(create_expression(
                ExpressionKind::FunctionSet { domain: Box::new(expression), range: Box::new(range) },
                location,
            ));
        }
        if self.accept("EXCEPT") {
            let updates = self.parse_separated(",", Self::parse_except_update)?;
            self.expect("]")?;
            return Ok(create_expression(
                ExpressionKind::Except { function: Box::new(expression), updates },
                location,
            ));
        }
        if !self.is_at("]_", 0) {
            let mut args = vec![expression];
            while self.accept(",") {
                args.push(self.parse_expression(0)?);
            }
            self.expect("]")?;
            return Ok(create_expression(ExpressionKind::Bracket { args }, location));
        }
        self.expect("]_")?;
        let subscript = self.parse_subscript(false)?.0;
        Ok(create_expression(
            ExpressionKind::Action {
                is_angle: false,
                action: Box::new(expression),
                subscript: Box::new(subscript),
            },
            location,
        ))
    }

    fn parse_set_membership(&mut self) -> ParseResult<Expression<'src>> {
        let start = self.cursor;
        let mut element = self.parse_prefix()?;
        self.with_range(&mut element.location, start);
        let operator = self.advance()?;
        let location = self.get_location(operator);
        let set = self.parse_expression(0)?;
        let mut membership = create_expression(
            ExpressionKind::Apply {
                operator: Cow::Borrowed("\\in"),
                spelling: None,
                args: vec![element, set],
                argument_counts: None,
                arguments_range: None,
                selector_ranges: None,
                argument_ranges: None,
            },
            location,
        );
        self.with_range(&mut membership.location, start);
        Ok(membership)
    }

    fn parse_brace(&mut self, start: Token<'src>) -> ParseResult<Expression<'src>> {
        let location = self.get_location(start);
        if self.accept("}") {
            return Ok(create_expression(ExpressionKind::SetEnumeration { elements: vec![] }, location));
        }
        if self.is_bound_ahead(0) && (self.peek(1).text == "\\in" || self.is_at("<<", 0)) {
            let checkpoint = self.cursor;
            let pattern = self.parse_pattern()?;
            self.expect("\\in")?;
            let set = self.parse_expression(0)?;
            if self.accept(":") {
                let predicate = self.parse_expression(0)?;
                self.expect("}")?;
                return Ok(create_expression(
                    ExpressionKind::SetFilter {
                        bound: Box::new(Bound { pattern, set, shares_set: false }),
                        predicate: Box::new(predicate),
                    },
                    location,
                ));
            }
            self.cursor = checkpoint;
        }
        // Deviation from SANY: TLAplusParser#matchFcnConst reads the a, e in {a, e \in S} or the <<1, 2>> in {<<1, 2>> \in S} as a bound, a bug its comment names; tla-ts reads a set enumeration, as the grammar does.
        let first = if self.peek(0).kind == TokenKind::Identifier && self.is_at("\\in", 1) {
            self.parse_set_membership()?
        } else {
            self.parse_expression(0)?
        };
        // Deviation from SANY: TLAplusParser#BraceCases rejects {e \in S : x \in T} for an e that binds no name, as in {1 \in S : x \in T} or {@ \in S : x \in T}, an incorrect error its comment names; tla-ts reads a set of all.
        if self.accept(":") {
            let bounds = self.parse_bounds()?;
            self.expect("}")?;
            return Ok(create_expression(
                ExpressionKind::SetMap { expression: Box::new(first), bounds },
                location,
            ));
        }
        let mut elements = vec![first];
        while self.accept(",") {
            elements.push(self.parse_expression(0)?);
        }
        self.expect("}")?;
        Ok(create_expression(ExpressionKind::SetEnumeration { elements }, location))
    }

    fn parse_tuple(&mut self, start: Token<'src>) -> ParseResult<Expression<'src>> {
        let location = self.get_location(start);
        let mut elements = if self.is_at(">>", 0) || self.is_at(">>_", 0) {
            vec![]
        } else {
            self.parse_separated(",", |parser| parser.parse_expression(0))?
        };
        if self.accept(">>_") {
            // Deviation from SANY: Generator#processAction reads <<A, B>>_v as <<A>>_B and throws on <<>>_v.
            if elements.len() != 1 {
                return Err(self.create_error_at(
                    "Expected a single action inside <<A>>_v".to_string(),
                    start,
                ));
            }
            let action = elements.remove(0);
            let subscript = self.parse_subscript(false)?.0;
            return Ok(create_expression(
                ExpressionKind::Action {
                    is_angle: true,
                    action: Box::new(action),
                    subscript: Box::new(subscript),
                },
                location,
            ));
        }
        self.expect(">>")?;
        Ok(create_expression(ExpressionKind::Tuple { elements }, location))
    }

    fn parse_quantifier(&mut self, start: Token<'src>) -> ParseResult<Expression<'src>> {
        let location = self.get_location(start);
        let quantifier = if start.text == "\\A" { Quantifier::Forall } else { Quantifier::Exists };
        let is_temporal = start.text == "\\AA" || start.text == "\\EE";
        if !is_temporal && self.is_bound_ahead(0) {
            let bounds = self.parse_bounds()?;
            self.expect(":")?;
            let body = self.parse_expression(0)?;
            return Ok(create_expression(
                ExpressionKind::Quantified { quantifier, bounds, body: Box::new(body) },
                location,
            ));
        }
        let (names, name_ranges) = get_names(self.parse_separated(",", Self::expect_name)?);
        self.expect(":")?;
        let quantifier = if start.text == "\\A" || start.text == "\\AA" {
            Quantifier::Forall
        } else {
            Quantifier::Exists
        };
        let body = self.parse_expression(0)?;
        Ok(create_expression(
            ExpressionKind::UnboundedQuantifier {
                quantifier,
                names,
                name_ranges,
                body: Box::new(body),
                is_temporal,
            },
            location,
        ))
    }

    fn parse_case(&mut self, start: Token<'src>) -> ParseResult<Expression<'src>> {
        let mut arms = vec![];
        loop {
            let other_start = self.cursor;
            if self.accept("OTHER") {
                self.expect("->")?;
                let other = self.parse_expression(0)?;
                return Ok(create_expression(
                    ExpressionKind::Case {
                        arms,
                        other: Some(Box::new(other)),
                        other_range: Some(self.get_range_to_cursor(other_start)),
                    },
                    self.get_location(start),
                ));
            }
            let condition = self.parse_expression(0)?;
            self.expect("->")?;
            let body = self.parse_expression(0)?;
            arms.push(CaseArm { condition, body });
            if !(!self.is_box_at("PROVE", 0) && self.accept("[]")) {
                break;
            }
        }
        Ok(create_expression(
            ExpressionKind::Case { arms, other: None, other_range: None },
            self.get_location(start),
        ))
    }

    fn is_selector_ahead(&self) -> bool {
        let next = self.peek(1);
        self.is_at("!", 0)
            && (next.kind == TokenKind::Identifier
                || next.kind == TokenKind::Number
                || is_selector_symbol(next.text)
                || (next.kind == TokenKind::Operator
                    && (is_infix_operator(next.text) || is_definable_postfix_operator(next.text)))
                || ((next.kind == TokenKind::Operator || next.kind == TokenKind::Keyword)
                    && is_definable_prefix_operator(next.text)))
    }

    fn parse_selector(&mut self) -> ParseResult<Selector<'src>> {
        let token = self.advance()?;
        if token.kind == TokenKind::Number {
            return Ok(Selector::Operand(Operand::Number(get_numeral_value(token.text))));
        }
        match token.text {
            "<<" | ">>" => return Ok(Selector::Operand(Operand::Symbol(token.text))),
            ":" => return Ok(Selector::Colon),
            "@" => return Ok(Selector::At),
            "(" => {
                self.cursor -= 1;
                return Ok(Selector::Bound { args: self.parse_arguments()? });
            }
            _ => {}
        }
        let args = if self.is_at("(", 0) { self.parse_arguments()? } else { vec![] };
        Ok(Selector::Name { name: Cow::Borrowed(token.text), args })
    }

    fn parse_selections(
        &mut self,
        name: Text<'src>,
        args: Vec<Expression<'src>>,
        arguments_range: Option<Range>,
        start: usize,
        location: Location,
    ) -> ParseResult<Expression<'src>> {
        let mut selectors = vec![Selector::Name { name, args }];
        let mut selector_ranges = vec![self.get_range(start, start as i64)];
        let mut argument_ranges = vec![arguments_range];
        while self.is_selector_ahead() {
            self.advance()?;
            let selector_start = self.cursor;
            self.last_arguments_range = None;
            let selector = self.parse_selector()?;
            selector_ranges.push(if matches!(selector, Selector::Bound { .. }) {
                self.get_range_to_cursor(selector_start)
            } else {
                self.get_range(selector_start, selector_start as i64)
            });
            selectors.push(selector);
            argument_ranges.push(self.last_arguments_range);
        }
        let name_count = selectors
            .iter()
            .filter(|selector| matches!(selector, Selector::Name { .. }))
            .count();
        if name_count < selectors.len() {
            return Ok(create_expression(
                ExpressionKind::Subexpression { selectors, selector_ranges, argument_ranges },
                location,
            ));
        }
        let argument_counts: Vec<usize> = selectors
            .iter()
            .map(|selector| match selector {
                Selector::Name { args, .. } | Selector::Bound { args } => args.len(),
                _ => 0,
            })
            .collect();
        let mut names = Vec::with_capacity(selectors.len());
        let mut qualified_args = vec![];
        for selector in selectors {
            if let Selector::Name { name, args } = selector {
                names.push(name);
                qualified_args.extend(args);
            }
        }
        let operator = join_names(names);
        if qualified_args.is_empty() {
            return Ok(create_expression(
                ExpressionKind::Identifier {
                    name: operator,
                    spelling: None,
                    selector_ranges: Some(selector_ranges),
                },
                location,
            ));
        }
        let has_counts = argument_counts[..argument_counts.len() - 1].iter().any(|count| *count > 0);
        let arguments_range = argument_ranges
            .last()
            .copied()
            .flatten()
            .unwrap_or_else(|| self.get_range_to_cursor(start));
        Ok(create_expression(
            ExpressionKind::Apply {
                operator,
                spelling: None,
                args: qualified_args,
                argument_counts: has_counts.then_some(argument_counts),
                arguments_range: Some(arguments_range),
                selector_ranges: Some(selector_ranges),
                argument_ranges: Some(argument_ranges),
            },
            location,
        ))
    }

    fn parse_label(
        &mut self,
        token: Token<'src>,
        name: Text<'src>,
        start: usize,
        preceding: Option<Precedence>,
        location: Location,
    ) -> ParseResult<Expression<'src>> {
        let named = if self.accept("(") {
            self.parse_separated(",", |parser| {
                parser.reject_at("a label parameter", parser.peek(0))?;
                parser.expect_name()
            })?
        } else {
            vec![]
        };
        let (params, param_ranges) = get_names(named);
        if !params.is_empty() {
            self.expect(")")?;
        }
        self.reject_at("a label name", token)?;
        self.expect("::")?;
        let head = self.get_range_to_cursor(start);
        let body = self.parse_expression(0)?;
        if let (Some(preceding), Some(last_operator)) = (preceding, self.last_operator) {
            if is_operator_expression(&body) && preceding.high >= last_operator.low {
                return Err(self.create_error_at(
                    "Removing the label would change expression parsing".to_string(),
                    token,
                ));
            }
        }
        Ok(create_expression(
            ExpressionKind::Label { name, params, param_ranges, head, body: Box::new(body) },
            location,
        ))
    }

    fn parse_let(&mut self, location: Location) -> ParseResult<Expression<'src>> {
        let mut definitions = vec![];
        let mut instances = vec![];
        let mut recursive = vec![];
        self.recursive_scopes.push(vec![]);
        loop {
            if self.accept("RECURSIVE") {
                recursive.extend(self.declare_recursive()?);
                if let Some(open) = self.open_modules.last_mut() {
                    open.has_recursive_let = true;
                }
            } else {
                let is_local = self.accept("LOCAL");
                match self.parse_definition(is_local)? {
                    DefinitionUnit::Instance(instance) => instances.push(instance),
                    DefinitionUnit::Definition(definition) => definitions.push(definition),
                }
            }
            if self.accept("IN") {
                break;
            }
        }
        self.recursive_scopes.pop();
        let instances = (!instances.is_empty()).then_some(instances);
        let recursive = (!recursive.is_empty()).then_some(recursive);
        let body = self.parse_expression(0)?;
        Ok(create_expression(
            ExpressionKind::Let { definitions, instances, recursive, body: Box::new(body) },
            location,
        ))
    }

    fn parse_primary(&mut self, preceding: Option<Precedence>) -> ParseResult<Expression<'src>> {
        let start = self.cursor;
        let token = self.advance()?;
        let location = self.get_location(token);
        if token.kind == TokenKind::Number {
            // SANY's Number() reads NUMBER_LITERAL [DOT NUMBER_LITERAL], so spaces and comments may surround the point.
            if !self.is_at(".", 0) || self.peek(1).kind != TokenKind::Number {
                return Ok(create_expression(
                    ExpressionKind::Number { value: get_numeral_value(token.text), text: token.text },
                    location,
                ));
            }
            self.advance()?;
            let fraction = self.advance()?;
            let based = if token.text.starts_with('\\') { token } else { fraction };
            // Deviation from SANY: DecimalNode throws NumberFormatException on a based part, as in \b1.1; tla-ts rejects the part as a syntax error.
            if based.text.starts_with('\\') {
                return Err(self.create_error_at(
                    format!("Expected decimal digits but found {}", based.text),
                    based,
                ));
            }
            return Ok(create_expression(
                ExpressionKind::Decimal { text: format!("{}.{}", token.text, fraction.text) },
                location,
            ));
        }
        if token.kind == TokenKind::String {
            return Ok(create_expression(ExpressionKind::String { value: token.text }, location));
        }
        let is_step = token.kind == TokenKind::Step && self.is_step_reference(token);
        if is_step && self.get_proof_level() < 0.0 && self.proof_levels.len() <= 1 {
            return Err(self.create_error_at("Step number used outside proof".to_string(), token));
        }
        if is_step && token.text.as_bytes()[1] == b'+' {
            return Err(
                self.create_error_at("<+> step number used in an expression".to_string(), token)
            );
        }
        if token.kind == TokenKind::Identifier || is_step {
            let name = if is_step {
                self.get_step_name(token).map_or(Cow::Borrowed(token.text), Cow::Owned)
            } else {
                Cow::Borrowed(token.text)
            };
            if self.is_label_ahead() {
                return self.parse_label(token, name, start, preceding, location);
            }
            let has_arguments = self.is_at("(", 0);
            if name == "@" && !has_arguments && !self.is_selector_ahead() {
                return Ok(create_expression(ExpressionKind::ExceptAt, location));
            }
            let args = if has_arguments { self.parse_arguments()? } else { vec![] };
            if !self.is_selector_ahead() {
                let kind = if has_arguments {
                    ExpressionKind::Apply {
                        operator: name,
                        spelling: None,
                        args,
                        argument_counts: None,
                        arguments_range: self.last_arguments_range,
                        selector_ranges: None,
                        argument_ranges: None,
                    }
                } else {
                    ExpressionKind::Identifier { name, spelling: None, selector_ranges: None }
                };
                return Ok(create_expression(kind, location));
            }
            let arguments_range = if has_arguments { self.last_arguments_range } else { None };
            return self.parse_selections(name, args, arguments_range, start, location);
        }
        let is_operator_named =
            token.kind == TokenKind::Operator && (is_operator_name(token.text) || token.text == "'");
        if is_operator_named && self.is_at("(", 0) {
            let args = self.parse_arguments()?;
            if self.is_selector_ahead() {
                let arguments_range = self.last_arguments_range;
                return self.parse_selections(
                    Cow::Borrowed(token.text),
                    args,
                    arguments_range,
                    start,
                    location,
                );
            }
            // Deviation from TLC: SANY's built-in \X has no definition for TLC to evaluate, a TLC bug.
            if self.is_tlc && token.text == "\\X" && args.len() == 2 {
                return Ok(create_expression(ExpressionKind::Product { factors: args }, location));
            }
            let mut args = args;
            if token.text == "'" && args.len() == 1 {
                let operand = Box::new(args.remove(0));
                return Ok(create_expression(ExpressionKind::Prime(operand), location));
            }
            return Ok(create_expression(
                ExpressionKind::Apply {
                    operator: Cow::Borrowed(token.text),
                    spelling: token.spelling,
                    args,
                    argument_counts: None,
                    arguments_range: self.last_arguments_range,
                    selector_ranges: None,
                    argument_ranges: None,
                },
                location,
            ));
        }
        if is_operator_named {
            if self.is_selector_ahead() {
                return self.parse_selections(Cow::Borrowed(token.text), vec![], None, start, location);
            }
            return Ok(create_expression(
                ExpressionKind::Identifier {
                    name: Cow::Borrowed(token.text),
                    spelling: token.spelling,
                    selector_ranges: None,
                },
                location,
            ));
        }
        match token.text {
            "(" => {
                let mut expression = self.parse_expression(0)?;
                self.expect(")")?;
                expression.parenthesized = Some(self.get_range_to_cursor(start));
                return Ok(expression);
            }
            "[" => return self.parse_bracket(token),
            "{" => return self.parse_brace(token),
            "<<" => return self.parse_tuple(token),
            "@" => return Ok(create_expression(ExpressionKind::ExceptAt, location)),
            "\\A" | "\\E" | "\\AA" | "\\EE" => return self.parse_quantifier(token),
            "IF" => {
                let condition = self.parse_expression(0)?;
                self.expect("THEN")?;
                let consequent = self.parse_expression(0)?;
                self.expect("ELSE")?;
                let alternative = self.parse_expression(0)?;
                return Ok(create_expression(
                    ExpressionKind::If {
                        condition: Box::new(condition),
                        consequent: Box::new(consequent),
                        alternative: Box::new(alternative),
                    },
                    location,
                ));
            }
            "CASE" => return self.parse_case(token),
            "LET" => return self.parse_let(location),
            "CHOOSE" => {
                let pattern = self.parse_pattern()?;
                let set = if self.accept("\\in") {
                    Some(Box::new(self.parse_expression(0)?))
                } else {
                    None
                };
                self.expect(":")?;
                let body = self.parse_expression(0)?;
                return Ok(create_expression(
                    ExpressionKind::Choose { pattern, set, body: Box::new(body) },
                    location,
                ));
            }
            "WF_" | "SF_" => {
                let (subscript, mut last_args) = self.parse_subscript(true)?;
                let action = if !self.is_at("(", 0) && last_args.len() == 1 {
                    last_args.remove(0)
                } else {
                    self.expect("(")?;
                    let expression = self.parse_expression(0)?;
                    self.expect(")")?;
                    expression
                };
                return Ok(create_expression(
                    ExpressionKind::Fairness {
                        is_strong: token.text == "SF_",
                        subscript: Box::new(subscript),
                        action: Box::new(action),
                    },
                    location,
                ));
            }
            _ => {}
        }
        Err(self.create_error_at(format!("Unexpected {}", describe_token(token)), token))
    }

    fn parse_prefix_operand(
        &mut self,
        operator: Token<'src>,
        low: u32,
        high: u32,
    ) -> ParseResult<Expression<'src>> {
        let precedence = Precedence { low, high };
        self.last_operator = Some(precedence);
        self.preceding_operator = Some(precedence);
        let operand = self.parse_expression(high + 1)?;
        let next = self.peek(0);
        let next_high = if is_definable_postfix_operator(next.text) {
            Some(POSTFIX_PRECEDENCE.high)
        } else {
            get_infix_operator(next.text).map(|infix| infix.high)
        };
        if next.kind == TokenKind::Operator && next_high.is_some_and(|high| high >= low) {
            let message = format!("Precedence conflict between {} and {}", operator.text, next.text);
            return Err(self.create_error_at(message, next));
        }
        Ok(operand)
    }

    fn create_prefix_apply(
        operator: &'src str,
        operand: Expression<'src>,
        location: Location,
    ) -> Expression<'src> {
        create_expression(
            ExpressionKind::Apply {
                operator: Cow::Borrowed(operator),
                spelling: None,
                args: vec![operand],
                argument_counts: None,
                arguments_range: None,
                selector_ranges: None,
                argument_ranges: None,
            },
            location,
        )
    }

    fn parse_prefix(&mut self) -> ParseResult<Expression<'src>> {
        let preceding = self.preceding_operator.take();
        let token = self.peek(0);
        let location = self.get_location(token);
        if token.kind == TokenKind::Operator && is_bullet(token) {
            return self.parse_junction_list();
        }
        if token.kind == TokenKind::Operator || token.kind == TokenKind::Keyword {
            match token.text {
                "~" => {
                    self.advance()?;
                    let operand = self.parse_prefix_operand(token, 4, 4)?;
                    return Ok(Self::create_prefix_apply("~", operand, location));
                }
                "-" => {
                    self.advance()?;
                    let operand =
                        self.parse_prefix_operand(token, NEGATION_PRECEDENCE, NEGATION_PRECEDENCE)?;
                    return Ok(Self::create_prefix_apply("-.", operand, location));
                }
                "[]" | "<>" | "ENABLED" | "UNCHANGED" => {
                    self.advance()?;
                    let operand = self.parse_prefix_operand(token, 4, 15)?;
                    return Ok(get_operator_application(token.text, operand, location));
                }
                "SUBSET" | "UNION" | "DOMAIN" => {
                    self.advance()?;
                    // Deviation from SANY 1.7.4: it gives SUBSET, UNION and DOMAIN precedence 10-13, not the documented 8-8 and 9-9, so it reads SUBSET 1..2 as (SUBSET 1)..2.
                    let precedence = if token.text == "DOMAIN" { 9 } else { 8 };
                    let operand = self.parse_prefix_operand(token, precedence, precedence)?;
                    return Ok(Self::create_prefix_apply(token.text, operand, location));
                }
                _ => {}
            }
        }
        self.parse_primary(preceding)
    }

    fn get_infix_application(
        &self,
        token: Token<'src>,
        mut left: Expression<'src>,
        right: Expression<'src>,
        is_chained: bool,
        prefix_end: Point,
    ) -> Expression<'src> {
        let location = self.get_location(token);
        if token.text == "/\\" || token.text == "\\/" {
            let junction = if token.text == "/\\" { Junction::And } else { Junction::Or };
            if is_chained {
                if let ExpressionKind::Junction { junction: left_junction, operands, prefix_ends, .. } =
                    &mut left.kind
                {
                    if *left_junction == junction {
                        operands.push(right);
                        prefix_ends.get_or_insert_with(Vec::new).push(prefix_end);
                        left.parenthesized = None;
                        return left;
                    }
                }
            }
            return create_expression(
                ExpressionKind::Junction {
                    junction,
                    operands: vec![left, right],
                    is_bulleted: false,
                    prefix_ends: Some(vec![prefix_end]),
                },
                location,
            );
        }
        if token.text == "\\X" {
            if is_chained {
                if let ExpressionKind::Product { factors } = &mut left.kind {
                    factors.push(right);
                    left.parenthesized = None;
                    return left;
                }
            }
            return create_expression(ExpressionKind::Product { factors: vec![left, right] }, location);
        }
        create_expression(
            ExpressionKind::Apply {
                operator: Cow::Borrowed(token.text),
                spelling: token.spelling,
                args: vec![left, right],
                argument_counts: None,
                arguments_range: None,
                selector_ranges: None,
                argument_ranges: None,
            },
            location,
        )
    }

    fn get_postfix_application(
        &self,
        token: Token<'src>,
        operand: Expression<'src>,
    ) -> Expression<'src> {
        let location = self.get_location(token);
        if token.text == "'" {
            return create_expression(ExpressionKind::Prime(Box::new(operand)), location);
        }
        create_expression(
            ExpressionKind::Apply {
                operator: Cow::Borrowed(token.text),
                spelling: token.spelling,
                args: vec![operand],
                argument_counts: None,
                arguments_range: None,
                selector_ranges: None,
                argument_ranges: None,
            },
            location,
        )
    }

    fn parse_function_arguments(&mut self) -> ParseResult<Vec<Expression<'src>>> {
        self.advance()?;
        let args = self.parse_separated(",", |parser| parser.parse_expression(0))?;
        self.expect("]")?;
        Ok(args)
    }

    fn parse_expression(&mut self, minimum_precedence: u32) -> ParseResult<Expression<'src>> {
        let start = self.cursor;
        let mut left = self.parse_prefix()?;
        if left.location.range.is_none() {
            self.with_range(&mut left.location, start);
        }
        let mut previous: Option<(InfixOperator, &'src str)> = None;
        loop {
            let token = self.peek(0);
            if token.kind != TokenKind::Operator {
                break;
            }
            let location = self.get_location(token);
            if is_definable_postfix_operator(token.text) && minimum_precedence <= 15 {
                self.advance()?;
                self.last_operator = Some(POSTFIX_PRECEDENCE);
                left = self.get_postfix_application(token, left);
                self.with_range(&mut left.location, start);
                continue;
            }
            if token.text == "[" {
                let args = self.parse_function_arguments()?;
                self.last_operator = Some(FUNCTION_PRECEDENCE);
                left = create_expression(
                    ExpressionKind::FunctionApplication { function: Box::new(left), args },
                    location,
                );
                self.with_range(&mut left.location, start);
                continue;
            }
            if token.text == "." && self.is_field_name(self.peek(1)) {
                self.advance()?;
                self.reject_at("a record field selector", self.peek(0))?;
                let field = self.advance()?.text;
                left = create_expression(
                    ExpressionKind::FieldAccess { record: Box::new(left), field },
                    location,
                );
                self.with_range(&mut left.location, start);
                continue;
            }
            let Some(infix) = get_infix_operator(token.text) else {
                break;
            };
            if infix.low < minimum_precedence {
                break;
            }
            if let Some((previous_infix, previous_text)) = previous {
                let is_overlapping =
                    !(previous_infix.low > infix.high || previous_infix.high < infix.low);
                let is_chain = previous_text == token.text && infix.is_associative;
                if is_overlapping && !is_chain && !(previous_text == "\\X" && token.text == "\\X") {
                    let message =
                        format!("Precedence conflict between {previous_text} and {}", token.text);
                    return Err(self.create_error_at(message, token));
                }
            }
            self.advance()?;
            if infix.low > NEGATION_PRECEDENCE && self.is_at("-", 0) {
                let message = format!("Precedence conflict between {} and -", token.text);
                return Err(self.create_error_at(message, self.peek(0)));
            }
            let precedence = Precedence { low: infix.low, high: infix.high };
            self.last_operator = Some(precedence);
            self.preceding_operator = Some(precedence);
            let right = self.parse_expression(infix.high + 1)?;
            let is_chained = previous.is_some_and(|(_, previous_text)| previous_text == token.text);
            let prefix_end = self.get_range_end(start);
            left = self.get_infix_application(token, left, right, is_chained, prefix_end);
            self.with_range(&mut left.location, start);
            previous = Some((infix, token.text));
        }
        Ok(left)
    }

    fn parse_params(&mut self) -> ParseResult<Vec<Declaration<'src>>> {
        if !self.accept("(") {
            return Ok(vec![]);
        }
        let params = self.parse_declarations()?;
        self.expect(")")?;
        Ok(params)
    }

    fn parse_definition(&mut self, is_local: bool) -> ParseResult<DefinitionUnit<'src>> {
        let start = self.cursor;
        let mut unit = self.parse_definition_unit(is_local)?;
        self.with_range(unit.get_location_mut(), start);
        Ok(unit)
    }

    fn to_param(&self, named: RangedName<'src>) -> Declaration<'src> {
        let token = self.tokens[named.range.start as usize];
        Declaration {
            name: named.name,
            arity: 0,
            location: Location { line: token.line, column: token.column, range: Some(named.range) },
        }
    }

    fn parse_operator(
        &mut self,
        name: &'src str,
        params: Vec<Declaration<'src>>,
        start: usize,
        is_local: bool,
        location: Location,
    ) -> ParseResult<DefinitionUnit<'src>> {
        let head = self.get_range(start, self.cursor as i64 - 2);
        let body_start = self.cursor;
        let body = self.parse_expression(0)?;
        let body_range = self.get_range_to_cursor(body_start);
        Ok(DefinitionUnit::Definition(Definition::Operator(OperatorDefinition {
            name,
            params,
            head: Some(head),
            body,
            body_range: Some(body_range),
            is_local,
            is_recursive: self.is_recursive_name(name),
            location,
        })))
    }

    fn parse_definition_unit(&mut self, is_local: bool) -> ParseResult<DefinitionUnit<'src>> {
        let token = self.peek(0);
        let start = self.cursor;
        let location = self.get_location(token);
        if token.kind == TokenKind::Identifier
            && self.peek(1).kind == TokenKind::Operator
            && is_infix_operator(self.peek(1).text)
            && self.peek(2).kind == TokenKind::Identifier
            && self.is_at("==", 3)
        {
            let left = self.expect_name()?;
            let operator = self.advance()?.text;
            let right = self.expect_name()?;
            self.expect("==")?;
            let params = vec![self.to_param(left), self.to_param(right)];
            return self.parse_operator(operator, params, start, is_local, location);
        }
        let is_prefix_definition =
            token.kind != TokenKind::String && is_definable_prefix_operator(token.text);
        let is_postfix_definition = token.kind == TokenKind::Identifier
            && is_definable_postfix_operator(self.peek(1).text)
            && self.is_at("==", 2);
        if is_prefix_definition || is_postfix_definition {
            let operator = if is_prefix_definition { token.text } else { self.peek(1).text };
            if is_prefix_definition {
                self.advance()?;
            }
            let param = self.expect_name()?;
            if is_postfix_definition {
                self.advance()?;
            }
            self.expect("==")?;
            let params = vec![self.to_param(param)];
            return self.parse_operator(operator, params, start, is_local, location);
        }
        let name = self.expect_identifier()?;
        if self.accept("[") {
            // Deviation from SANY: TLAplusParser#belchDEF takes the LET's == in f[v \in LET N == 1 IN {N}] == v for the definition's and rejects it; tla-ts reads it as the grammar does.
            let bounds = self.parse_bounds()?;
            self.expect("]")?;
            self.expect("==")?;
            let body = self.parse_expression(0)?;
            return Ok(DefinitionUnit::Definition(Definition::Function(FunctionDefinition {
                name,
                bounds,
                body,
                is_local,
                is_recursive: self.is_recursive_name(name),
                location,
            })));
        }
        let definition_start = self.cursor;
        let params = self.parse_params()?;
        self.expect("==")?;
        if self.is_at("INSTANCE", 0) {
            let head = self.get_range(start, self.cursor as i64 - 2);
            let mut instance = self.parse_instance(Some(name), params, is_local, location)?;
            instance.definition_range = Some(self.get_range_to_cursor(definition_start));
            instance.head = Some(head);
            return Ok(DefinitionUnit::Instance(instance));
        }
        self.parse_operator(name, params, start, is_local, location)
    }

    fn parse_substitution(&mut self) -> ParseResult<Substitution<'src>> {
        let target_start = self.cursor;
        let name = self.expect_substitution_target()?;
        let name_range = self.get_range_to_cursor(target_start);
        self.expect("<-")?;
        let expression = self.parse_argument()?;
        Ok(Substitution { name, name_range, expression })
    }

    fn parse_instance(
        &mut self,
        name: Option<&'src str>,
        params: Vec<Declaration<'src>>,
        is_local: bool,
        location: Location,
    ) -> ParseResult<Instance<'src>> {
        let start = self.cursor;
        self.expect("INSTANCE")?;
        let module = self.expect_module_name()?;
        let substitutions = if self.accept("WITH") {
            self.parse_separated(",", Self::parse_substitution)?
        } else {
            vec![]
        };
        Ok(Instance {
            name,
            params,
            module,
            substitutions,
            is_local,
            location,
            instance_range: self.get_range_to_cursor(start),
            definition_range: None,
            head: None,
        })
    }

    fn parse_declaration(&mut self) -> ParseResult<Declaration<'src>> {
        let start = self.cursor;
        let mut declaration = self.parse_declaration_unit()?;
        self.with_range(&mut declaration.location, start);
        Ok(declaration)
    }

    fn parse_declaration_unit(&mut self) -> ParseResult<Declaration<'src>> {
        let location = self.get_location(self.peek(0));
        let is_operator_declaration = self.is_at("_", 0)
            && self.peek(1).kind == TokenKind::Operator
            && (is_infix_operator(self.peek(1).text)
                || is_definable_postfix_operator(self.peek(1).text));
        if is_operator_declaration {
            self.advance()?;
            let name = self.advance()?.text;
            let is_infix = is_infix_operator(name);
            if is_infix {
                self.expect("_")?;
            }
            return Ok(Declaration { name, arity: if is_infix { 2 } else { 1 }, location });
        }
        let is_prefix_operator = self.peek(0).kind != TokenKind::String
            && is_definable_prefix_operator(self.peek(0).text);
        if is_prefix_operator && self.is_at("_", 1) {
            let operator = self.advance()?.text;
            self.advance()?;
            return Ok(Declaration { name: operator, arity: 1, location });
        }
        let name = self.expect_identifier()?;
        if !self.accept("(") {
            return Ok(Declaration { name, arity: 0, location });
        }
        let placeholders = self.parse_separated(",", |parser| parser.expect("_"))?;
        self.expect(")")?;
        Ok(Declaration { name, arity: placeholders.len(), location })
    }

    fn parse_declarations(&mut self) -> ParseResult<Vec<Declaration<'src>>> {
        self.parse_separated(",", Self::parse_declaration)
    }

    fn declare_recursive(&mut self) -> ParseResult<Vec<Declaration<'src>>> {
        let declarations = self.parse_declarations()?;
        if let Some(scope) = self.recursive_scopes.last_mut() {
            scope.extend(declarations.iter().map(|declaration| declaration.name));
        }
        Ok(declarations)
    }

    fn get_closing_offset(&self, start: usize) -> usize {
        let mut depth = 0;
        let mut offset = start;
        loop {
            let token = self.peek(offset);
            if token.kind == TokenKind::End {
                return offset;
            }
            if token.kind == TokenKind::Operator && is_opening_bracket(token.text) {
                depth += 1;
            }
            if token.kind == TokenKind::Operator && is_closing_bracket(token.text) {
                depth -= 1;
            }
            offset += 1;
            if depth <= 0 {
                break;
            }
        }
        offset
    }

    fn is_definition_start(&self) -> bool {
        let token = self.peek(0);
        let next = self.peek(1);
        if token.kind != TokenKind::Identifier {
            return token.kind != TokenKind::String
                && is_definable_prefix_operator(token.text)
                && next.kind == TokenKind::Identifier
                && self.is_at("==", 2);
        }
        if self.is_at("(", 1) || self.is_at("[", 1) {
            return self.is_at("==", self.get_closing_offset(1));
        }
        if next.kind == TokenKind::Operator && is_definable_postfix_operator(next.text) {
            return self.is_at("==", 2);
        }
        if next.kind == TokenKind::Operator && is_infix_operator(next.text) {
            return self.peek(2).kind == TokenKind::Identifier && self.is_at("==", 3);
        }
        self.is_at("==", 1)
    }

    fn get_proof_level(&self) -> f64 {
        self.proof_levels.last().copied().unwrap_or(-1.0)
    }

    fn get_step_level(step: Token<'src>) -> f64 {
        match step.text.as_bytes()[1] {
            b'*' => -1.0,
            b'+' => -2.0,
            _ => {
                let end = step.text.find('>').unwrap_or(step.text.len());
                step.text[1..end].parse::<f64>().unwrap_or(f64::NAN)
            }
        }
    }

    fn get_step_label(step: Token<'src>) -> &'src str {
        let label = &step.text[step.text.find('>').map_or(0, |index| index + 1)..];
        label.trim_end_matches('.')
    }

    fn is_step_reference(&self, step: Token<'src>) -> bool {
        !step.text.ends_with('.') && !is_unnamed_step_label(Self::get_step_label(step))
    }

    fn get_step_name(&self, step: Token<'src>) -> Option<String> {
        let label = Self::get_step_label(step);
        if is_unnamed_step_label(label) {
            return None;
        }
        let level = Self::get_step_level(step);
        if level >= 0.0 {
            return Some(format!("<{}>{label}", format_number(level)));
        }
        let current = self.get_proof_level();
        let outer = self.proof_levels.len().checked_sub(2).map(|index| self.proof_levels[index]);
        let shown = match outer {
            Some(outer) if current < 0.0 => outer,
            _ => current,
        };
        Some(format!("<{}>{label}", format_number(shown)))
    }

    fn is_proof_start(&self, token: Token<'src>) -> bool {
        if token.kind == TokenKind::Keyword {
            return is_proof_start_keyword(token.text);
        }
        if token.kind != TokenKind::Step {
            return false;
        }
        let implicit = token.text.as_bytes()[1];
        if implicit == b'*' {
            return self.proof_levels.is_empty();
        }
        if implicit == b'+' || self.proof_levels.is_empty() {
            return true;
        }
        let level = self.get_proof_level();
        level >= 0.0 && Self::get_step_level(token) > level
    }

    fn is_correct_level(&mut self, step: Token<'src>) -> bool {
        let level = Self::get_step_level(step);
        let top = self.proof_levels.len().checked_sub(1);
        let outer = top
            .and_then(|top| top.checked_sub(1))
            .map_or(-1.0, |index| self.proof_levels[index]);
        let is_first = top.is_some_and(|top| self.proof_levels[top] < 0.0);
        if is_first {
            if let Some(top) = top {
                self.proof_levels[top] = if level < 0.0 { outer + 1.0 } else { level };
            }
        }
        if level == -1.0 {
            return true;
        }
        if level == -2.0 {
            return is_first;
        }
        if is_first {
            level > outer
        } else {
            top.is_some_and(|top| self.proof_levels[top] == level)
        }
    }

    fn is_fact_ahead(&self) -> bool {
        let token = self.peek(0);
        if token.kind == TokenKind::Step {
            return self.is_step_reference(token);
        }
        if token.kind == TokenKind::Keyword {
            return is_fact_keyword(token.text);
        }
        if matches!(token.kind, TokenKind::End | TokenKind::ModuleEnd | TokenKind::Separator) {
            return false;
        }
        !self.is_definition_start()
    }

    fn parse_fact(&mut self) -> ParseResult<Fact<'src>> {
        let start = self.cursor;
        let token = self.peek(0);
        if token.kind == TokenKind::Operator
            && !is_expression_prefix(token.text)
            && is_operator_name(token.text)
        {
            self.cursor += 1;
            let mut reference = create_expression(
                ExpressionKind::OperatorReference { operator: token.text, spelling: token.spelling },
                self.get_location(token),
            );
            self.with_range(&mut reference.location, start);
            return Ok(Fact::Expression(reference));
        }
        if !self.accept("MODULE") {
            return Ok(Fact::Expression(self.parse_expression(0)?));
        }
        let name = self.expect_identifier()?;
        let mut location = self.get_location(token);
        self.with_range(&mut location, start);
        Ok(Fact::Module { name, location })
    }

    fn parse_defs(&mut self) -> ParseResult<(Vec<Fact<'src>>, Option<crate::ast::DefErrors<'src>>)> {
        let mut def_errors = vec![];
        let mut count = 0;
        let defs = self.parse_separated(",", |parser| {
            let fact = parser.parse_fact()?;
            if let Fact::Expression(expression) = &fact {
                let is_name = matches!(
                    expression.kind,
                    ExpressionKind::Identifier { .. }
                        | ExpressionKind::Subexpression { .. }
                        | ExpressionKind::OperatorReference { .. }
                ) && expression.parenthesized.is_none();
                if !is_name {
                    let file = SourceFile::new(parser.root_name, parser.source, &parser.tokens);
                    let errors = get_def_entry_errors(&file, expression);
                    if !errors.is_empty() {
                        def_errors.push((count, errors));
                    }
                }
            }
            count += 1;
            Ok(fact)
        })?;
        Ok((defs, (!def_errors.is_empty()).then_some(def_errors)))
    }

    fn parse_facts(&mut self) -> ParseResult<Facts<'src>> {
        let facts = if self.is_fact_ahead() {
            self.parse_separated(",", Self::parse_fact)?
        } else {
            vec![]
        };
        let is_def = self.accept("DEF") || self.accept("DEFS");
        if !is_def {
            return Ok(Facts { facts, defs: vec![], def_errors: None });
        }
        let (defs, def_errors) = self.parse_defs()?;
        Ok(Facts { facts, defs, def_errors })
    }

    fn parse_use_or_hide(&mut self) -> ParseResult<UseOrHide<'src>> {
        let start = self.cursor;
        let keyword = self.advance()?;
        let is_only = keyword.text == "USE" && self.accept("ONLY");
        let keyword_range = self.get_range_to_cursor(start);
        let facts = self.parse_facts()?;
        let mut location = self.get_location(keyword);
        self.with_range(&mut location, start);
        Ok(UseOrHide {
            is_hide: keyword.text != "USE",
            is_only,
            facts,
            keyword: keyword_range,
            location,
        })
    }

    fn parse_new_symbol(&mut self) -> ParseResult<NewSymbol<'src>> {
        let start = self.cursor;
        let mut location = self.get_location(self.peek(0));
        let is_new = self.accept("NEW");
        let level = if self.peek(0).kind == TokenKind::Keyword {
            get_new_symbol_level(self.peek(0).text)
        } else {
            None
        };
        if !is_new && level.is_none() {
            let message = format!("Expected a declaration but found {}", describe_token(self.peek(0)));
            return Err(self.create_unexpected(message));
        }
        if level.is_some() {
            self.advance()?;
        }
        if level == Some(SymbolLevel::Variable) {
            let named = self.expect_name()?;
            self.with_range(&mut location, start);
            return Ok(NewSymbol {
                name: named.name,
                arity: 0,
                level: SymbolLevel::Variable,
                set: None,
                name_range: Some(named.range),
                location,
            });
        }
        let declaration = self.parse_declaration()?;
        let is_bounded = level.unwrap_or(SymbolLevel::Constant) == SymbolLevel::Constant
            && self.is_at("\\in", 0);
        if is_bounded && declaration.arity > 0 {
            return Err(
                self.create_unexpected("declared symbol with arguments before \\in".to_string())
            );
        }
        if is_bounded {
            self.advance()?;
        }
        let set = if is_bounded { Some(self.parse_expression(0)?) } else { None };
        self.with_range(&mut location, start);
        Ok(NewSymbol {
            name: declaration.name,
            arity: declaration.arity,
            level: level.unwrap_or(SymbolLevel::Constant),
            set,
            name_range: declaration.location.range,
            location,
        })
    }

    fn parse_hypothesis(&mut self) -> ParseResult<Hypothesis<'src>> {
        if self.peek(0).kind == TokenKind::Identifier && self.is_at("::", 1) && self.is_assume_at(2)
        {
            let start = self.cursor;
            self.reject_at("an ordinary declared identifier", self.peek(0))?;
            let name = self.advance()?;
            self.advance()?;
            let mut assume_prove = self.parse_assume_prove()?;
            let mut location = self.get_location(name);
            self.with_range(&mut location, start);
            assume_prove.label = Some(AssumeProveLabel { name: name.text, location });
            return Ok(Hypothesis::AssumeProve(assume_prove));
        }
        if self.is_assume_at(0) {
            return Ok(Hypothesis::AssumeProve(self.parse_assume_prove()?));
        }
        if self.peek(0).kind == TokenKind::Keyword && is_new_symbol_start(self.peek(0).text) {
            return Ok(Hypothesis::NewSymbol(self.parse_new_symbol()?));
        }
        Ok(Hypothesis::Expression(self.parse_expression(0)?))
    }

    fn parse_assume_prove(&mut self) -> ParseResult<AssumeProve<'src>> {
        let start = self.cursor;
        let mut location = self.get_location(self.peek(0));
        let is_boxed = self.is_box_at("ASSUME", 0);
        if is_boxed {
            self.advance()?;
        }
        self.expect("ASSUME")?;
        let assumptions = self.parse_separated(",", Self::parse_hypothesis)?;
        let is_prove_boxed = self.is_box_at("PROVE", 0);
        if is_prove_boxed {
            self.advance()?;
        }
        self.expect("PROVE")?;
        let conclusion = self.parse_expression(0)?;
        self.with_range(&mut location, start);
        Ok(AssumeProve { label: None, is_boxed, is_prove_boxed, assumptions, conclusion, location })
    }

    fn is_name_list_ahead(&self, terminator: &str) -> bool {
        let mut offset = 0;
        while self.peek(offset).kind == TokenKind::Identifier && self.is_at(",", offset + 1) {
            offset += 2;
        }
        self.peek(offset).kind == TokenKind::Identifier && self.is_at(terminator, offset + 1)
    }

    fn parse_step_body(&mut self) -> ParseResult<StepBody<'src>> {
        let token = self.peek(0);
        if self.is_at("USE", 0) || self.is_at("HIDE", 0) {
            return Ok(StepBody::UseOrHide(self.parse_use_or_hide()?));
        }
        if self.is_at("INSTANCE", 0) {
            let start = self.cursor;
            let location = self.get_location(token);
            let mut instance = self.parse_instance(None, vec![], false, location)?;
            self.with_range(&mut instance.location, start);
            return Ok(StepBody::Instance(instance));
        }
        if self.is_at("DEFINE", 0) || self.is_definition_start() {
            let start = self.cursor;
            self.accept("DEFINE");
            self.recursive_scopes.push(vec![]);
            let mut definitions = vec![self.parse_definition(false)?];
            while self.is_definition_start() {
                definitions.push(self.parse_definition(false)?);
            }
            self.recursive_scopes.pop();
            let mut location = self.get_location(token);
            self.with_range(&mut location, start);
            return Ok(StepBody::Define { definitions, location });
        }
        if self.accept("HAVE") {
            return Ok(StepBody::Have(self.parse_expression(0)?));
        }
        if self.accept("TAKE") {
            let is_bounded = self.is_bound_ahead(0);
            let named = if is_bounded { vec![] } else { self.parse_separated(",", Self::expect_name)? };
            let (names, name_ranges) = get_names(named);
            let bounds = if is_bounded { self.parse_bounds()? } else { vec![] };
            return Ok(StepBody::Take { names, name_ranges, bounds });
        }
        if self.accept("WITNESS") {
            return Ok(StepBody::Witness(
                self.parse_separated(",", |parser| parser.parse_expression(0))?,
            ));
        }
        if self.accept("PICK") {
            let is_names = self.is_name_list_ahead(":");
            let named = if is_names { self.parse_separated(",", Self::expect_name)? } else { vec![] };
            let (names, name_ranges) = get_names(named);
            let bounds = if is_names { vec![] } else { self.parse_bounds()? };
            self.expect(":")?;
            let body = self.parse_expression(0)?;
            return Ok(StepBody::Pick { names, name_ranges, bounds, body });
        }
        if self.accept("CASE") {
            return Ok(StepBody::Case(self.parse_expression(0)?));
        }
        let is_suffices = self.accept("SUFFICES");
        let statement = if self.is_assume_at(0) {
            Statement::AssumeProve(self.parse_assume_prove()?)
        } else {
            Statement::Expression(self.parse_expression(0)?)
        };
        Ok(StepBody::Assert { is_suffices, statement })
    }

    fn parse_step_start(&mut self, is_qed: bool) -> ParseResult<StepStart<'src>> {
        let step = self.peek(0);
        if step.kind != TokenKind::Step {
            let message = format!("Expected a step number but found {}", describe_token(step));
            return Err(self.create_error_at(message, step));
        }
        if !self.is_correct_level(step) {
            let message = format!("{}'s number has bad level", if is_qed { "QED step" } else { "step" });
            return Err(self.create_error_at(message, step));
        }
        self.cursor += 1;
        Ok(StepStart { name: self.get_step_name(step), token: step.text, location: self.get_location(step) })
    }

    fn parse_step(&mut self) -> ParseResult<ProofStep<'src>> {
        let start = self.cursor;
        let is_qed = self.is_at("QED", 1);
        let step = self.parse_step_start(is_qed)?;
        let statement_start = self.cursor;
        let body = if self.accept("QED") { StepBody::Qed } else { self.parse_step_body()? };
        let head = self.get_range_to_cursor(start);
        let statement = self.get_range_to_cursor(statement_start);
        let has_proof = self.is_proof_start(self.peek(0));
        if has_proof && !is_provable_step(&body) {
            return Err(self.create_unexpected("Proof of a step that does not take a proof".to_string()));
        }
        let proof = if has_proof { Some(Box::new(self.parse_proof()?)) } else { None };
        let mut location = step.location;
        self.with_range(&mut location, start);
        Ok(ProofStep { name: step.name, token: step.token, body, head, statement, proof, location })
    }

    fn parse_leaf_proof(&mut self, location: Location) -> ParseResult<Option<Proof<'src>>> {
        if self.accept("BY") {
            let keyword = self.get_range_to_cursor(self.cursor - 1);
            let is_only = self.accept("ONLY");
            let facts = self.parse_facts()?;
            return Ok(Some(Proof::By { is_only, facts, keyword, location }));
        }
        let terminal = self.peek(0);
        if terminal.kind != TokenKind::Keyword
            || (terminal.text != "OBVIOUS" && terminal.text != "OMITTED")
        {
            return Ok(None);
        }
        self.advance()?;
        let keyword = self.get_range_to_cursor(self.cursor - 1);
        Ok(Some(if terminal.text == "OBVIOUS" {
            Proof::Obvious { keyword, location }
        } else {
            Proof::Omitted { keyword, location }
        }))
    }

    fn parse_proof_body(&mut self) -> ParseResult<Proof<'src>> {
        let location = self.get_location(self.peek(0));
        self.accept("PROOF");
        if let Some(leaf) = self.parse_leaf_proof(location)? {
            return Ok(leaf);
        }
        let mut steps = vec![self.parse_step()?];
        while !matches!(steps.last().map(|step| &step.body), Some(StepBody::Qed)) {
            steps.push(self.parse_step()?);
        }
        Ok(Proof::Steps { level: self.get_proof_level(), steps, location })
    }

    fn parse_proof(&mut self) -> ParseResult<Proof<'src>> {
        let start = self.cursor;
        self.proof_levels.push(-1.0);
        let mut proof = self.parse_proof_body()?;
        self.proof_levels.pop();
        self.with_range(proof.get_location_mut(), start);
        Ok(proof)
    }

    fn add_fact_definition(
        module: &mut Module<'src>,
        name: &'src str,
        body: Expression<'src>,
        location: Location,
    ) {
        if module.definitions.iter().any(|other| other.get_name() == name) {
            return;
        }
        module.definitions.push(Definition::Operator(OperatorDefinition {
            name,
            params: vec![],
            head: None,
            body,
            body_range: None,
            is_local: false,
            is_recursive: false,
            location,
        }));
    }

    fn parse_fact_name(&mut self) -> ParseResult<Option<&'src str>> {
        if self.peek(0).kind != TokenKind::Identifier || !self.is_at("==", 1) {
            return Ok(None);
        }
        let name = self.expect_identifier()?;
        self.advance()?;
        Ok(Some(name))
    }

    fn parse_theorem(&mut self, module: &mut Module<'src>) -> ParseResult<()> {
        let start = self.cursor;
        let keyword = self.advance()?;
        let name = self.parse_fact_name()?;
        let statement = if self.is_assume_at(0) {
            Statement::AssumeProve(self.parse_assume_prove()?)
        } else {
            Statement::Expression(self.parse_expression(0)?)
        };
        let proof = if self.is_proof_start(self.peek(0)) { Some(self.parse_proof()?) } else { None };
        let mut location = self.get_location(keyword);
        self.with_range(&mut location, start);
        let fact = match (&name, &statement) {
            (Some(name), Statement::Expression(expression)) => Some((*name, expression.clone())),
            _ => None,
        };
        module.theorems.push(crate::ast::Theorem { name, statement, proof, location });
        module.units.push(ModuleUnit::Theorem(module.theorems.len() - 1));
        if let Some((name, expression)) = fact {
            Self::add_fact_definition(module, name, expression, location);
        }
        Ok(())
    }

    fn parse_assumption(&mut self) -> ParseResult<Assumption<'src>> {
        let start = self.cursor;
        let keyword = self.advance()?;
        let name = self.parse_fact_name()?;
        let expression = self.parse_expression(0)?;
        let mut location = self.get_location(keyword);
        self.with_range(&mut location, start);
        Ok(Assumption { name, expression, is_axiom: keyword.text == "AXIOM", location })
    }

    fn parse_variable(&mut self) -> ParseResult<Declaration<'src>> {
        let start = self.cursor;
        let mut location = self.get_location(self.peek(0));
        let name = self.expect_identifier()?;
        self.with_range(&mut location, start);
        Ok(Declaration { name, arity: 0, location })
    }

    fn parse_module_body(&mut self) -> ParseResult<Module<'src>> {
        let module_start = self.cursor;
        let header = self.expect("----")?;
        let location = self.get_location(header);
        self.expect("MODULE")?;
        let name = self.expect_module_name()?;
        self.expect("----")?;
        let mut module = Module {
            name,
            modules: vec![],
            extends: vec![],
            extends_ranges: vec![],
            constants: vec![],
            variables: vec![],
            definitions: vec![],
            instances: vec![],
            assumptions: vec![],
            location,
            theorems: vec![],
            uses: vec![],
            units: vec![],
            has_recursive_let: false,
            record_fields: vec![],
        };
        if self.open_modules.is_empty() {
            self.root_name = name;
        }
        self.open_modules.push(OpenModule { record_fields: vec![], has_recursive_let: false });
        self.recursive_scopes.push(vec![]);
        if self.accept("EXTENDS") {
            self.parse_separated(",", |parser| {
                let start = parser.cursor;
                module.extends.push(parser.expect_module_name()?);
                module.extends_ranges.push(parser.get_range_to_cursor(start));
                Ok(())
            })?;
        }
        loop {
            let token_index = self.cursor;
            let token = self.peek(0);
            if token.kind == TokenKind::ModuleEnd {
                self.set_range(&mut module.location, module_start, token_index as i64);
                if let Some(open) = self.open_modules.pop() {
                    let mut record_fields = open.record_fields;
                    record_fields.sort_unstable();
                    record_fields.dedup();
                    module.record_fields = record_fields;
                    module.has_recursive_let = open.has_recursive_let;
                }
                self.recursive_scopes.pop();
                return Ok(module);
            }
            if token.kind == TokenKind::Separator {
                if self.is_at("MODULE", 1) {
                    let submodule = self.parse_module_body()?;
                    module.modules.push(submodule);
                    module.units.push(ModuleUnit::Module(module.modules.len() - 1));
                    self.expect("====")?;
                    continue;
                }
                self.advance()?;
                continue;
            }
            match token.text {
                "CONSTANT" | "CONSTANTS" => {
                    let keyword = self.advance()?;
                    let mut unit_location = self.get_location(keyword);
                    let declarations = self.parse_declarations()?;
                    let first = module.constants.len();
                    let count = declarations.len();
                    module.constants.extend(declarations);
                    self.with_range(&mut unit_location, token_index);
                    module.units.push(ModuleUnit::Constants { first, count, location: unit_location });
                    continue;
                }
                "VARIABLE" | "VARIABLES" => {
                    let keyword = self.advance()?;
                    let mut unit_location = self.get_location(keyword);
                    let declarations = self.parse_separated(",", Self::parse_variable)?;
                    let first = module.variables.len();
                    let count = declarations.len();
                    module.variables.extend(declarations);
                    self.with_range(&mut unit_location, token_index);
                    module.units.push(ModuleUnit::Variables { first, count, location: unit_location });
                    continue;
                }
                "ASSUME" | "ASSUMPTION" | "AXIOM" => {
                    let assumption = self.parse_assumption()?;
                    let fact = assumption
                        .name
                        .map(|name| (name, assumption.expression.clone(), assumption.location));
                    module.assumptions.push(assumption);
                    module.units.push(ModuleUnit::Assumption(module.assumptions.len() - 1));
                    if let Some((name, expression, location)) = fact {
                        Self::add_fact_definition(&mut module, name, expression, location);
                    }
                    continue;
                }
                "USE" | "HIDE" => {
                    if self.is_at("USE", 0) && self.is_at("ONLY", 1) {
                        let message =
                            format!("Expected a module unit but found {}", describe_token(token));
                        return Err(self.create_unexpected(message));
                    }
                    let usage = self.parse_use_or_hide()?;
                    module.uses.push(usage);
                    module.units.push(ModuleUnit::Use(module.uses.len() - 1));
                    continue;
                }
                "RECURSIVE" => {
                    let keyword = self.advance()?;
                    let mut unit_location = self.get_location(keyword);
                    let declarations = self.declare_recursive()?;
                    self.with_range(&mut unit_location, token_index);
                    module.units.push(ModuleUnit::Recursive { declarations, location: unit_location });
                    continue;
                }
                "INSTANCE" => {
                    let location = self.get_location(token);
                    let mut instance = self.parse_instance(None, vec![], false, location)?;
                    self.with_range(&mut instance.location, token_index);
                    Self::add_definition_unit(&mut module, DefinitionUnit::Instance(instance));
                    continue;
                }
                "LOCAL" => {
                    self.advance()?;
                    if self.is_at("INSTANCE", 0) {
                        let location = self.get_location(token);
                        let mut instance = self.parse_instance(None, vec![], true, location)?;
                        self.with_range(&mut instance.location, token_index);
                        Self::add_definition_unit(&mut module, DefinitionUnit::Instance(instance));
                        continue;
                    }
                    let mut unit = self.parse_definition_unit(true)?;
                    self.with_range(unit.get_location_mut(), token_index);
                    Self::add_definition_unit(&mut module, unit);
                    continue;
                }
                _ => {}
            }
            if token.kind == TokenKind::Keyword && is_theorem_keyword(token.text) {
                self.parse_theorem(&mut module)?;
                continue;
            }
            let unit = self.parse_definition(false)?;
            Self::add_definition_unit(&mut module, unit);
        }
    }

    fn add_definition_unit(module: &mut Module<'src>, unit: DefinitionUnit<'src>) {
        match unit {
            DefinitionUnit::Instance(instance) => {
                module.instances.push(instance);
                module.units.push(ModuleUnit::Instance(module.instances.len() - 1));
            }
            DefinitionUnit::Definition(definition) => {
                module.definitions.push(definition);
                module.units.push(ModuleUnit::Definition(module.definitions.len() - 1));
            }
        }
    }
}

pub fn parse_module(source: &str) -> ParseResult<ParsedModule<'_>> {
    parse_module_in_mode(source, true)
}

pub fn parse_sany_module(source: &str) -> ParseResult<ParsedModule<'_>> {
    parse_module_in_mode(source, false)
}

fn parse_module_in_mode(source: &str, is_tlc: bool) -> ParseResult<ParsedModule<'_>> {
    let mut tokens = scan_tokens(source)?;
    for token in &mut tokens {
        *token = read_at_as_identifier(*token);
    }
    let mut parser = Parser {
        source,
        tokens,
        cursor: 0,
        offside_columns: vec![],
        last_operator: None,
        preceding_operator: None,
        recursive_scopes: vec![],
        open_modules: vec![],
        root_name: "",
        last_arguments_range: None,
        is_keyword_module_name: false,
        proof_levels: vec![],
        is_tlc,
    };
    let module = parser.parse_module_body()?;
    if parser.is_keyword_module_name {
        return Err(ParseError::Unsupported {
            message: "tla-native has no port of getSanyParseError, which checks a module named by a keyword"
                .to_string(),
        });
    }
    Ok(ParsedModule { module, tokens: parser.tokens })
}
