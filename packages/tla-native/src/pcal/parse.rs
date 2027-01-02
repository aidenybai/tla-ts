use std::collections::HashSet;
use std::rc::Rc;

use super::ast::{
    clone_pcal_expr, create_normalized_pcal_expr, create_pcal_base, create_pcal_base_at, create_pcal_expr,
    create_pcal_names, create_pcal_params, create_pcal_stmt, create_pcal_token, get_element,
    get_pcal_location, get_pcal_token_at, get_substituted_pcal_expr, is_one_token_pcal_expr, normalize_pcal_expr,
    prepend_pcal_expr, step_pcal_coord, substitute_pcal_exprs, PcalAlgorithm, PcalAlgorithmKind, PcalBase, PcalClause,
    PcalCoord, PcalExpr, PcalLhs, PcalMacro, PcalNames, PcalPVarDecl, PcalParams, PcalProcedure, PcalProcess,
    PcalSingleAssign, PcalStmtKind, PcalStmtRef, PcalVarDecl, PCAL_TOKEN_IDENT,
};
use super::tokenize::{
    create_pcal_tokenizer_state, get_pcal_algorithm_token, peek_pcal_reader, tokenize_pcal_expr, PcalCharReader,
    PcalTokenizerState,
};
use super::{
    create_pcal_bug_error, create_pcal_error, create_pcal_node_error, create_pcal_runtime_error, PcalException,
    PcalResult,
};

pub(super) struct PcalLookahead {
    pub tokens: Vec<String>,
    pub columns: Vec<i64>,
    pub lines: Vec<i64>,
}

pub(super) struct PcalLastToken {
    pub column: i64,
    pub line: i64,
}

pub struct PcalSession {
    pub(super) params: PcalParams,
    pub(super) tokenizer: PcalTokenizerState,
    pub(super) lookahead: PcalLookahead,
    pub(super) last_token: PcalLastToken,
    pub(super) is_in_macro: bool,
    pub(super) log: Vec<String>,
}

impl PcalSession {
    pub fn take_log(&mut self) -> Vec<String> {
        std::mem::take(&mut self.log)
    }
}

pub fn create_pcal_session() -> PcalSession {
    PcalSession {
        params: create_pcal_params(),
        tokenizer: create_pcal_tokenizer_state(),
        lookahead: PcalLookahead { tokens: vec![String::new(); 10], columns: vec![0; 10], lines: vec![0; 10] },
        last_token: PcalLastToken { column: 0, line: 0 },
        is_in_macro: false,
        log: Vec::new(),
    }
}

pub(super) struct PcalParseResult {
    pub ast: PcalAlgorithm,
    pub should_omit_pc: bool,
    pub has_default_initialization: bool,
}

fn create_default_var_init() -> PcalExpr {
    create_normalized_pcal_expr(vec![vec![create_pcal_token("defaultInitValue", 0, 0)]])
}

fn get_union(first: &[String], second: &[String]) -> Vec<String> {
    let mut result = first.to_vec();
    for (index, name) in second.iter().enumerate() {
        if !first.contains(name) && second.iter().position(|other| other == name) == Some(index) {
            result.push(name.clone());
        }
    }
    result
}

fn is_disjoint(first: &[String], second: &[String]) -> bool {
    !second.iter().any(|name| first.contains(name))
}

fn copy_into(source: &[String], target: &mut Vec<String>) {
    let copy = source.to_vec();
    *target = copy;
}

struct PcalParser<'a> {
    session: &'a mut PcalSession,
    reader: PcalCharReader,
    lookahead_size: usize,
    added_labels: Vec<String>,
    added_labels_locs: Vec<String>,
    next_label_num: i64,
    all_labels: HashSet<String>,
    has_label: bool,
    has_default_initialization: bool,
    current_procedure: Option<String>,
    procedures: Vec<PcalProcedure>,
    is_c_syntax: bool,
    plus_labels: PcalNames,
    minus_labels: PcalNames,
    procedures_called: PcalNames,
    is_goto_used: bool,
    is_goto_done_used: bool,
    should_omit_pc: bool,
}

pub(super) fn parse_pcal_algorithm(
    session: &mut PcalSession,
    reader: PcalCharReader,
    is_fair_algorithm: bool,
) -> PcalResult<PcalParseResult> {
    let should_omit_pc = session.params.input_version_number >= 1500;
    let mut parser = PcalParser {
        session,
        reader,
        lookahead_size: 0,
        added_labels: Vec::new(),
        added_labels_locs: Vec::new(),
        next_label_num: 1,
        all_labels: HashSet::new(),
        has_label: false,
        has_default_initialization: false,
        current_procedure: None,
        procedures: Vec::new(),
        is_c_syntax: false,
        plus_labels: create_pcal_names(),
        minus_labels: create_pcal_names(),
        procedures_called: create_pcal_names(),
        is_goto_used: false,
        is_goto_done_used: false,
        should_omit_pc,
    };
    // HACK: getAlgorithm turns any RuntimeException into a parsing error at the last token.
    match parser.parse(is_fair_algorithm) {
        Ok(ast) => Ok(PcalParseResult {
            ast,
            should_omit_pc: parser.should_omit_pc,
            has_default_initialization: parser.has_default_initialization,
        }),
        Err(PcalException::Runtime(_)) => Err(parser.create_parsing_error("Unknown error at or before")),
        Err(error) => Err(error),
    }
}

impl PcalParser<'_> {
    fn create_parsing_error(&self, message: &str) -> PcalException {
        let last_token = &self.session.last_token;
        create_pcal_error(format!("{message}\n    line {}, column {}", last_token.line, last_token.column))
    }

    fn get_alg_token(&mut self) -> PcalResult<String> {
        if self.lookahead_size == 0 {
            peek_pcal_reader(&mut self.reader)?;
            self.session.last_token.column = self.reader.vcolumn + 1;
            self.session.last_token.line = self.reader.line as i64 + 1;
            return get_pcal_algorithm_token(&mut self.session.tokenizer, &mut self.reader);
        }
        let lookahead = &mut self.session.lookahead;
        self.session.last_token.column = lookahead.columns[0] + 1;
        self.session.last_token.line = lookahead.lines[0] + 1;
        let result = lookahead.tokens[0].clone();
        for index in 1..self.lookahead_size {
            lookahead.tokens[index - 1] = lookahead.tokens[index].clone();
            lookahead.columns[index - 1] = lookahead.columns[index];
            lookahead.lines[index - 1] = lookahead.lines[index];
        }
        self.lookahead_size -= 1;
        Ok(result)
    }

    fn peek_at_alg_token(&mut self, token_number: usize) -> PcalResult<String> {
        while self.lookahead_size < token_number {
            let size = self.lookahead_size;
            if peek_pcal_reader(&mut self.reader)? == "\t" {
                let lookahead = &self.session.lookahead;
                return Err(create_pcal_error(format!(
                    "Premature end of file, perhaps because of unclosed comment, near\n    line {}, column {}",
                    lookahead.lines[size] + 1,
                    lookahead.columns[size] + 1
                )));
            }
            self.session.lookahead.columns[size] = self.reader.vcolumn;
            self.session.lookahead.lines[size] = self.reader.line as i64;
            self.session.lookahead.tokens[size] =
                get_pcal_algorithm_token(&mut self.session.tokenizer, &mut self.reader)?;
            self.lookahead_size += 1;
        }
        Ok(self.session.lookahead.tokens[token_number - 1].clone())
    }

    fn peek_past_alg_token(&mut self, token_number: usize) -> PcalResult<String> {
        if token_number < self.lookahead_size {
            return Err(create_pcal_bug_error(
                "ParseAlgorithm.PeekPastAlgToken called to peek after a token\n    it has already peeked at",
            ));
        }
        while token_number > self.lookahead_size {
            self.session.lookahead.tokens[self.lookahead_size] =
                get_pcal_algorithm_token(&mut self.session.tokenizer, &mut self.reader)?;
            self.lookahead_size += 1;
        }
        peek_pcal_reader(&mut self.reader)
    }

    fn get_expr(&mut self, is_define_block: bool) -> PcalResult<PcalExpr> {
        if self.lookahead_size != 0 {
            return Err(create_pcal_bug_error("ParseAlgorithm: GetExpr called after lookahead"));
        }
        let result = tokenize_pcal_expr(&mut self.session.tokenizer, &mut self.reader, is_define_block)?;
        let lookahead = &mut self.session.lookahead;
        lookahead.tokens[0] = self.session.tokenizer.delimiter.clone();
        lookahead.columns[0] = self.session.tokenizer.delimiter_col;
        lookahead.lines[0] = self.session.tokenizer.delimiter_line;
        self.lookahead_size = 1;
        Ok(result)
    }

    fn must_gobble_this(&mut self, expected: &str, alternate: Option<&str>) -> PcalResult<()> {
        let token = self.get_alg_token()?;
        if token != expected && Some(token.as_str()) != alternate {
            return Err(self.create_parsing_error(&format!("Expected \"{expected}\" but found \"{token}\"")));
        }
        Ok(())
    }

    fn gobble_this(&mut self, expected: &str) -> PcalResult<()> {
        self.gobble_this_or(expected, None)
    }

    fn gobble_this_or(&mut self, expected: &str, alternate: Option<&str>) -> PcalResult<()> {
        if expected == ";" {
            let next = self.peek_at_alg_token(1)?;
            let endings = "end begin else elsif or do macro procedure process fair define } {";
            if endings.split(' ').any(|ending| ending == next) {
                return Ok(());
            }
            let statements = "if either while with call return goto print assert skip";
            if statements.split(' ').any(|statement| statement == next) {
                let lookahead = &self.session.lookahead;
                return Err(create_pcal_error(format!(
                    "Missing `;' before line {}, column {}",
                    lookahead.lines[0] + 1,
                    lookahead.columns[0] + 1
                )));
            }
        }
        self.must_gobble_this(expected, alternate)
    }

    fn gobble_equal_or_if(&mut self) -> PcalResult<bool> {
        let token = self.get_alg_token()?;
        if token == "=" {
            return Ok(true);
        }
        if token == "\\in" || token == "∈" {
            return Ok(false);
        }
        Err(self.create_parsing_error(&format!("Expected \"=\" or \"\\in\"  but found \"{token}\"")))
    }

    fn gobble_comma_or_semicolon(&mut self) -> PcalResult<()> {
        let expected = if self.peek_at_alg_token(1)? == "," { "," } else { ";" };
        self.gobble_this(expected)
    }

    fn gobble_begin_or_left_brace(&mut self) -> PcalResult<()> {
        self.gobble_this(if self.is_c_syntax { "{" } else { "begin" })
    }

    fn gobble_end_or_right_brace(&mut self, name: &str) -> PcalResult<()> {
        if self.is_c_syntax {
            return self.gobble_this("}");
        }
        self.gobble_this("end")?;
        self.gobble_this(name)
    }

    fn gobble_variables(&mut self) -> PcalResult<()> {
        if self.peek_at_alg_token(1)? == "variables" {
            self.must_gobble_this("variables", None)
        } else {
            self.gobble_this("variable")
        }
    }

    fn get_var_decl(&mut self) -> PcalResult<PcalVarDecl> {
        let var = self.get_alg_token()?;
        let mut declaration = PcalVarDecl {
            base: create_pcal_base_at(self.session.last_token.line, self.session.last_token.column),
            var,
            is_eq: true,
            val: create_default_var_init(),
        };
        if !["=", "\\in", "∈"].contains(&self.peek_at_alg_token(1)?.as_str()) {
            self.has_default_initialization = true;
            return Ok(declaration);
        }
        declaration.is_eq = self.gobble_equal_or_if()?;
        declaration.val = self.get_expr(false)?;
        if declaration.val.tokens.is_empty() {
            return Err(create_pcal_runtime_error("NullPointerException"));
        }
        Ok(declaration)
    }

    fn get_var_decls(&mut self) -> PcalResult<Vec<PcalVarDecl>> {
        self.gobble_variables()?;
        let mut result = Vec::new();
        let ends = ["begin", "{", "procedure", "process", "fair", "define", "macro"];
        while !ends.contains(&self.peek_at_alg_token(1)?.as_str()) {
            result.push(self.get_var_decl()?);
            self.gobble_comma_or_semicolon()?;
        }
        Ok(result)
    }

    fn get_pvar_decl(&mut self) -> PcalResult<PcalPVarDecl> {
        let var = self.get_alg_token()?;
        let mut declaration = PcalPVarDecl {
            base: create_pcal_base_at(self.session.last_token.line, self.session.last_token.column),
            var,
            val: create_default_var_init(),
        };
        if self.peek_at_alg_token(1)? != "=" {
            self.has_default_initialization = true;
            return Ok(declaration);
        }
        self.gobble_this("=")?;
        declaration.val = self.get_expr(false)?;
        if declaration.val.tokens.is_empty() {
            return Err(create_pcal_runtime_error("NullPointerException"));
        }
        Ok(declaration)
    }

    fn get_pvar_decls(&mut self) -> PcalResult<Vec<PcalPVarDecl>> {
        self.gobble_variables()?;
        let mut result = Vec::new();
        while !(self.peek_at_alg_token(1)? == "begin" || self.peek_at_alg_token(1)? == "{") {
            result.push(self.get_pvar_decl()?);
            self.gobble_comma_or_semicolon()?;
        }
        Ok(result)
    }

    fn is_label_next(&mut self) -> PcalResult<bool> {
        let keywords = "while if assert print else elsif either or end with when await skip call return goto";
        let next = self.peek_at_alg_token(1)?;
        if keywords.split(' ').any(|keyword| keyword == next) {
            return Ok(false);
        }
        let rest = peek_pcal_reader(&mut self.reader)?;
        let mut characters = rest.chars();
        Ok(characters.next() == Some(':') && characters.next() != Some('='))
    }

    fn get_label(&mut self) -> PcalResult<String> {
        if !self.is_label_next()? {
            return Ok(String::new());
        }
        let label = self.get_alg_token()?;
        if self.session.is_in_macro {
            return Err(self.create_parsing_error("A label may not appear in a macro."));
        }
        if label == "Done" {
            return Err(self.create_parsing_error("Cannot use `Done' as a label."));
        }
        if label == "Error" {
            return Err(self.create_parsing_error("Cannot use `Error' as a label."));
        }
        self.gobble_this(":")?;
        self.has_label = true;
        self.all_labels.insert(label.clone());
        let modifier = self.peek_at_alg_token(1)?;
        if modifier != "+" && modifier != "-" {
            return Ok(label);
        }
        self.gobble_this(&modifier)?;
        let labels = if modifier == "+" { &self.plus_labels } else { &self.minus_labels };
        labels.borrow_mut().push(label.clone());
        self.should_omit_pc = false;
        Ok(label)
    }

    fn is_end(&self, token: &str) -> bool {
        (!self.is_c_syntax && ["end", "else", "elsif", "or"].contains(&token)) || (self.is_c_syntax && token == "}")
    }

    fn get_stmt_seq(&mut self) -> PcalResult<Vec<PcalStmtRef>> {
        let mut result = Vec::new();
        loop {
            let next = self.peek_at_alg_token(1)?;
            if self.is_end(&next) {
                break;
            }
            result.extend(self.get_c_stmt()?);
        }
        if self.is_c_syntax && result.is_empty() {
            return Err(self.create_parsing_error("Empty statement list"));
        }
        Ok(result)
    }

    fn get_c_stmt_seq(&mut self, label: String) -> PcalResult<Vec<PcalStmtRef>> {
        self.must_gobble_this("{", None)?;
        let result = self.get_stmt_seq()?;
        self.gobble_this("}")?;
        self.gobble_this(";")?;
        if !label.is_empty() {
            let mut first = result[0].borrow_mut();
            if !first.base.lbl.is_empty() {
                return Err(create_pcal_node_error("Duplicate labeling of statement", &first.base));
            }
            first.base.lbl = label;
        }
        Ok(result)
    }

    fn get_c_stmt(&mut self) -> PcalResult<Vec<PcalStmtRef>> {
        let label = self.get_label()?;
        if self.is_c_syntax && self.peek_at_alg_token(1)? == "{" {
            return self.get_c_stmt_seq(label);
        }
        let statement = self.get_stmt()?;
        statement.borrow_mut().base.lbl = label;
        Ok(vec![statement])
    }

    fn get_last_token_base(&self) -> PcalBase {
        create_pcal_base_at(self.session.last_token.line, self.session.last_token.column)
    }

    fn get_stmt(&mut self) -> PcalResult<PcalStmtRef> {
        let next = self.peek_at_alg_token(1)?;
        if next == "if" {
            return self.get_if(0);
        }
        if next == "either" {
            return self.get_either();
        }
        if next == "with" {
            return self.get_with(0);
        }
        if next == "when" || next == "await" {
            self.must_gobble_this(&next, None)?;
            let base = self.get_last_token_base();
            let exp = self.get_expr(false)?;
            if exp.tokens.is_empty() {
                return Err(create_pcal_runtime_error("NullPointerException"));
            }
            self.gobble_this(";")?;
            return Ok(create_pcal_stmt(base, PcalStmtKind::When { exp }));
        }
        if next == "print" || next == "assert" {
            self.must_gobble_this(&next, None)?;
            let base = self.get_last_token_base();
            let exp = self.get_expr(false)?;
            if exp.tokens.is_empty() {
                return Err(self.create_parsing_error(&format!("Empty expression in {next} statement at ")));
            }
            self.gobble_this(";")?;
            let kind = if next == "print" { PcalStmtKind::PrintS { exp } } else { PcalStmtKind::Assert { exp } };
            return Ok(create_pcal_stmt(base, kind));
        }
        if next == "skip" {
            self.must_gobble_this("skip", None)?;
            let skip = create_pcal_stmt(self.get_last_token_base(), PcalStmtKind::Skip);
            self.gobble_this(";")?;
            return Ok(skip);
        }
        if next == "call" {
            return self.get_call_or_call_return_or_call_goto();
        }
        if next == "return" {
            self.must_gobble_this("return", None)?;
            let result = create_pcal_stmt(
                self.get_last_token_base(),
                PcalStmtKind::Return { from: self.current_procedure.clone() },
            );
            self.gobble_this(";")?;
            return Ok(result);
        }
        if next == "goto" {
            self.must_gobble_this("goto", None)?;
            let base = self.get_last_token_base();
            let target = self.get_alg_token()?;
            self.is_goto_used = true;
            if target == "Done" || target == "\"Done\"" {
                self.is_goto_done_used = true;
            }
            self.gobble_this(";")?;
            return Ok(create_pcal_stmt(base, PcalStmtKind::Goto { to: target }));
        }
        if next == "while" {
            return self.get_while();
        }
        if self.peek_past_alg_token(1)?.starts_with('(') {
            return self.get_macro_call();
        }
        self.get_assign()
    }

    fn get_while(&mut self) -> PcalResult<PcalStmtRef> {
        self.must_gobble_this("while", None)?;
        let base = self.get_last_token_base();
        if self.is_c_syntax {
            self.gobble_this("(")?;
        }
        let test = self.get_expr(false)?;
        if self.is_c_syntax {
            self.gobble_this(")")?;
        }
        if test.tokens.is_empty() {
            return Err(self.create_parsing_error("Empty while test at "));
        }
        if !self.is_c_syntax {
            self.gobble_this("do")?;
        }
        let unlab_do = if self.is_c_syntax { self.get_c_stmt()? } else { self.get_stmt_seq()? };
        if !self.is_c_syntax {
            self.gobble_this("end")?;
            self.gobble_this("while")?;
            self.gobble_this(";")?;
        }
        if unlab_do.is_empty() {
            return Err(self.create_parsing_error("Missing body of while statement at"));
        }
        Ok(create_pcal_stmt(base, PcalStmtKind::While { test, unlab_do, lab_do: Vec::new() }))
    }

    fn get_if(&mut self, depth: usize) -> PcalResult<PcalStmtRef> {
        self.must_gobble_this(if depth == 0 { "if" } else { "elsif" }, None)?;
        let base = self.get_last_token_base();
        if self.is_c_syntax {
            self.gobble_this("(")?;
        }
        let test = self.get_expr(false)?;
        if self.is_c_syntax {
            self.gobble_this(")")?;
        }
        if test.tokens.is_empty() {
            return Err(self.create_parsing_error("Empty if test at "));
        }
        if !self.is_c_syntax {
            self.gobble_this("then")?;
        }
        let unlab_then = if self.is_c_syntax { self.get_c_stmt()? } else { self.get_stmt_seq()? };
        let mut unlab_else = Vec::new();
        let next = self.peek_at_alg_token(1)?;
        if next == "else" {
            self.must_gobble_this("else", None)?;
            unlab_else = if self.is_c_syntax { self.get_c_stmt()? } else { self.get_stmt_seq()? };
        }
        if !self.is_c_syntax && next == "elsif" {
            unlab_else = vec![self.get_if(depth + 1)?];
        }
        if !self.is_c_syntax && !["else", "elsif", "end"].contains(&next.as_str()) {
            return Err(self.create_parsing_error("Expecting \"else\", \"elsif\", or \"end\""));
        }
        if !self.is_c_syntax && depth == 0 {
            self.gobble_this("end")?;
            self.gobble_this("if")?;
            self.gobble_this(";")?;
        }
        if unlab_else.is_empty() {
            get_element(&unlab_then, unlab_then.len() as i64 - 1)?;
        }
        Ok(create_pcal_stmt(
            base,
            PcalStmtKind::LabelIf { test, unlab_then, lab_then: Vec::new(), unlab_else, lab_else: Vec::new() },
        ))
    }

    fn get_either(&mut self) -> PcalResult<PcalStmtRef> {
        self.must_gobble_this("either", None)?;
        let base = self.get_last_token_base();
        let mut clauses = Vec::new();
        loop {
            let clause = PcalClause {
                unlab_or: if self.is_c_syntax { self.get_c_stmt()? } else { self.get_stmt_seq()? },
                lab_or: Vec::new(),
            };
            if clause.unlab_or.is_empty() {
                return Err(create_pcal_node_error("`either' statement with empty `or' clause", &base));
            }
            clauses.push(clause);
            if self.peek_at_alg_token(1)? != "or" {
                break;
            }
            self.must_gobble_this("or", None)?;
        }
        if !self.is_c_syntax {
            self.must_gobble_this("end", None)?;
            self.gobble_this("either")?;
            self.gobble_this(";")?;
        }
        if clauses.len() == 1 {
            return Err(create_pcal_node_error("`either' statement has no `or'", &base));
        }
        Ok(create_pcal_stmt(base, PcalStmtKind::LabelEither { clauses }))
    }

    fn get_with(&mut self, depth: usize) -> PcalResult<PcalStmtRef> {
        if depth == 0 {
            self.gobble_this("with")?;
            if self.is_c_syntax {
                self.gobble_this("(")?;
            }
        }
        let base = self.get_last_token_base();
        let var = self.get_alg_token()?;
        let is_eq = self.gobble_equal_or_if()?;
        let exp = self.get_expr(false)?;
        if !self.is_c_syntax || self.peek_at_alg_token(1)? != ")" {
            self.gobble_comma_or_semicolon()?;
        }
        if exp.tokens.is_empty() {
            return Err(self.create_parsing_error("Empty with expression at "));
        }
        let is_block_body = !self.is_c_syntax && self.peek_at_alg_token(1)? == "do";
        let is_brace_body = self.is_c_syntax && self.peek_at_alg_token(1)? == ")";
        if is_block_body {
            self.gobble_this("do")?;
        }
        if is_brace_body {
            self.must_gobble_this(")", None)?;
        }
        let do_stmts = if is_block_body {
            self.get_stmt_seq()?
        } else if is_brace_body {
            self.get_c_stmt()?
        } else {
            vec![self.get_with(depth + 1)?]
        };
        if is_block_body {
            self.gobble_this("end")?;
            self.gobble_this("with")?;
            self.gobble_this(";")?;
        }
        if do_stmts.is_empty() {
            return Err(create_pcal_node_error("Missing body of with statement", &base));
        }
        Ok(create_pcal_stmt(base, PcalStmtKind::With { var, is_eq, exp, do_stmts }))
    }

    fn get_single_assign(&mut self) -> PcalResult<PcalSingleAssign> {
        let col = self.session.lookahead.columns[0] + 1;
        let line = self.session.lookahead.lines[0] + 1;
        let var = self.get_alg_token()?;
        let sub = self.get_expr(false)?;
        let lhs = PcalLhs { var, sub };
        self.gobble_this_or(":=", Some("≔"))?;
        let rhs = self.get_expr(false)?;
        if rhs.tokens.is_empty() {
            return Err(self.create_parsing_error("Empty right-hand side of assignment at "));
        }
        Ok(PcalSingleAssign { base: create_pcal_base_at(line, col), lhs, rhs })
    }

    fn get_assign(&mut self) -> PcalResult<PcalStmtRef> {
        let base =
            create_pcal_base_at(self.session.lookahead.lines[0] + 1, self.session.lookahead.columns[0] + 1);
        let mut ass = vec![self.get_single_assign()?];
        while self.peek_at_alg_token(1)? == "||" || self.peek_at_alg_token(1)? == "‖" {
            self.get_alg_token()?;
            // HACK: ParseAlgorithm.GetAssign replaces a later assignment's error with its own.
            match self.get_single_assign() {
                Ok(assign) => ass.push(assign),
                Err(PcalException::Error(_)) => return Err(self.create_parsing_error("Bad assignment statement at ")),
                Err(error) => return Err(error),
            }
        }
        self.gobble_this(";")?;
        Ok(create_pcal_stmt(base, PcalStmtKind::Assign { ass }))
    }

    fn get_call_args(&mut self) -> PcalResult<Vec<PcalExpr>> {
        let mut args = Vec::new();
        if !self.peek_past_alg_token(0)?.starts_with(')') {
            loop {
                let inner_argument = self.get_expr(false)?;
                let is_empty = inner_argument.tokens.is_empty();
                args.push(inner_argument);
                if is_empty {
                    return Err(self.create_parsing_error("Empty argument in call statement at "));
                }
                if self.peek_at_alg_token(1)? == ")" {
                    break;
                }
                self.gobble_this(",")?;
            }
        }
        self.gobble_this(")")?;
        self.gobble_this(";")?;
        Ok(args)
    }

    fn get_call(&mut self) -> PcalResult<(PcalBase, String, Vec<PcalExpr>)> {
        self.must_gobble_this("call", None)?;
        let base = self.get_last_token_base();
        let to = self.get_alg_token()?;
        self.gobble_this("(")?;
        let args = self.get_call_args()?;
        let is_called = self.procedures_called.borrow().contains(&to);
        if !is_called {
            self.procedures_called.borrow_mut().push(to.clone());
        }
        Ok((base, to, args))
    }

    fn get_call_or_call_return_or_call_goto(&mut self) -> PcalResult<PcalStmtRef> {
        let (call_base, to, args) = self.get_call()?;
        if self.peek_at_alg_token(1)? == "return" {
            self.must_gobble_this("return", None)?;
            self.gobble_this(";")?;
            return Ok(create_pcal_stmt(
                create_pcal_base_at(call_base.line, call_base.col),
                PcalStmtKind::CallReturn { from: self.current_procedure.clone(), to, args },
            ));
        }
        if self.peek_at_alg_token(1)? != "goto" {
            return Ok(create_pcal_stmt(call_base, PcalStmtKind::Call { return_to: String::new(), to, args }));
        }
        self.must_gobble_this("goto", None)?;
        let after = self.get_alg_token()?;
        self.is_goto_used = true;
        if to == "Done" || to == "\"Done\"" {
            self.is_goto_done_used = true;
        }
        let result =
            create_pcal_stmt(create_pcal_base_at(call_base.line, call_base.col), PcalStmtKind::CallGoto { after, to, args });
        self.gobble_this(";")?;
        Ok(result)
    }

    fn get_macro_call(&mut self) -> PcalResult<PcalStmtRef> {
        let name = self.get_alg_token()?;
        let base = self.get_last_token_base();
        self.must_gobble_this("(", None)?;
        let args = self.get_call_args()?;
        Ok(create_pcal_stmt(base, PcalStmtKind::MacroCall { name, args }))
    }

    fn get_macro(&mut self, macros: &[PcalMacro]) -> PcalResult<PcalMacro> {
        self.session.is_in_macro = true;
        self.must_gobble_this("macro", None)?;
        let name = self.get_alg_token()?;
        let mut params = Vec::new();
        self.gobble_this("(")?;
        while self.peek_at_alg_token(1)? != ")" {
            if !params.is_empty() {
                self.gobble_this(",")?;
            }
            params.push(self.get_alg_token()?);
        }
        self.must_gobble_this(")", None)?;
        self.gobble_begin_or_left_brace()?;
        let mut body = self.get_stmt_seq()?;
        self.gobble_end_or_right_brace("macro")?;
        if self.peek_at_alg_token(1)? == ";" {
            self.get_alg_token()?;
        }
        self.expand_macros_in_stmt_seq(&mut body, macros)?;
        self.session.is_in_macro = false;
        Ok(PcalMacro { name, params, body })
    }

    fn get_procedure(&mut self) -> PcalResult<PcalProcedure> {
        self.gobble_this("procedure")?;
        let base = self.get_last_token_base();
        let name = self.get_alg_token()?;
        self.current_procedure = Some(name.clone());
        self.plus_labels = create_pcal_names();
        self.minus_labels = create_pcal_names();
        self.procedures_called = create_pcal_names();
        let mut params = Vec::new();
        self.gobble_this("(")?;
        while self.peek_at_alg_token(1)? != ")" {
            if !params.is_empty() {
                self.gobble_this(",")?;
            }
            params.push(self.get_pvar_decl()?);
        }
        self.must_gobble_this(")", None)?;
        let mut decls = Vec::new();
        if !(self.peek_at_alg_token(1)? == "begin" || self.peek_at_alg_token(1)? == "{") {
            decls = self.get_pvar_decls()?;
        }
        self.gobble_begin_or_left_brace()?;
        let body = self.get_stmt_seq()?;
        self.gobble_end_or_right_brace("procedure")?;
        if self.peek_at_alg_token(1)? == ";" {
            self.get_alg_token()?;
        }
        self.current_procedure = None;
        Ok(PcalProcedure {
            base,
            name,
            minus_labels: Rc::clone(&self.minus_labels),
            plus_labels: Rc::clone(&self.plus_labels),
            procedures_called: Rc::clone(&self.procedures_called),
            params,
            decls,
            body,
        })
    }

    fn get_process(&mut self, fairness: usize) -> PcalResult<PcalProcess> {
        self.gobble_this("process")?;
        let base = self.get_last_token_base();
        if self.is_c_syntax {
            self.gobble_this("(")?;
        }
        let name = self.get_alg_token()?;
        let is_eq = self.gobble_equal_or_if()?;
        let id = self.get_expr(false)?;
        self.plus_labels = create_pcal_names();
        self.minus_labels = create_pcal_names();
        self.procedures_called = create_pcal_names();
        if self.is_c_syntax {
            self.gobble_this(")")?;
        }
        if id.tokens.is_empty() {
            return Err(self.create_parsing_error("Empty process id at "));
        }
        let decls = if self.peek_at_alg_token(1)? == "begin" || self.peek_at_alg_token(1)? == "{" {
            Vec::new()
        } else {
            self.get_var_decls()?
        };
        self.gobble_begin_or_left_brace()?;
        let body = self.get_stmt_seq()?;
        self.gobble_end_or_right_brace("process")?;
        if self.peek_at_alg_token(1)? == ";" {
            self.get_alg_token()?;
        }
        Ok(PcalProcess {
            base,
            name,
            fairness,
            minus_labels: Rc::clone(&self.minus_labels),
            plus_labels: Rc::clone(&self.plus_labels),
            procedures_called: Rc::clone(&self.procedures_called),
            is_eq,
            id,
            decls,
            body,
        })
    }

    fn get_unused_label(&mut self) -> String {
        let label = format!("{}{}", self.session.params.label_root, self.next_label_num);
        self.next_label_num += 1;
        if self.all_labels.contains(&label) {
            self.get_unused_label()
        } else {
            label
        }
    }

    fn ensure_label(&mut self, statement: &mut PcalBase) {
        if !statement.lbl.is_empty() {
            return;
        }
        statement.lbl = self.get_unused_label();
        self.added_labels.push(statement.lbl.clone());
        self.added_labels_locs.push(get_pcal_location(statement));
    }

    fn start_step(&mut self, statement: &mut PcalBase, has_step_label: &mut bool, out_assigned: &mut Vec<String>) {
        self.ensure_label(statement);
        *has_step_label = true;
        out_assigned.clear();
    }

    fn get_procedure_vars(&self) -> Vec<String> {
        self.procedures
            .iter()
            .flat_map(|procedure| procedure.params.iter().chain(&procedure.decls).map(|declaration| declaration.var.clone()))
            .collect()
    }

    fn add_labels(
        &mut self,
        stmts: &[PcalStmtRef],
        is_first_labeled: bool,
        is_in_with: bool,
        in_assigned: &[String],
        out_assigned: &mut Vec<String>,
    ) -> PcalResult<bool> {
        copy_into(in_assigned, out_assigned);
        let mut is_next_labeled = is_first_labeled;
        let mut has_step_label = false;
        for inner_statement in stmts {
            let mut node = inner_statement.borrow_mut();
            let node = &mut *node;
            if !node.base.lbl.is_empty() {
                has_step_label = true;
                out_assigned.clear();
                if is_in_with {
                    return Err(create_pcal_node_error("Label in `with' statement", &node.base));
                }
            }
            if is_next_labeled {
                if is_in_with {
                    return Err(create_pcal_node_error(
                        "Statement follows `call' or `return' inside a `with' statement.",
                        &node.base,
                    ));
                }
                self.start_step(&mut node.base, &mut has_step_label, out_assigned);
                is_next_labeled = false;
            }
            match &mut node.kind {
                PcalStmtKind::LabelIf { unlab_then, unlab_else, .. } => {
                    let mut then_assigned = Vec::new();
                    let mut else_assigned = Vec::new();
                    let assigned = out_assigned.clone();
                    let is_then_labeled = self.add_labels(unlab_then, false, is_in_with, &assigned, &mut then_assigned)?;
                    is_next_labeled =
                        self.add_labels(unlab_else, false, is_in_with, &assigned, &mut else_assigned)? || is_then_labeled;
                    copy_into(&get_union(&then_assigned, &else_assigned), out_assigned);
                    continue;
                }
                PcalStmtKind::LabelEither { clauses } => {
                    let mut either_assigned = Vec::new();
                    for clause in clauses.iter() {
                        let mut or_assigned = Vec::new();
                        let assigned = out_assigned.clone();
                        is_next_labeled = self.add_labels(&clause.unlab_or, false, is_in_with, &assigned, &mut or_assigned)?
                            || is_next_labeled;
                        copy_into(&get_union(&or_assigned, &either_assigned), &mut either_assigned);
                    }
                    copy_into(&either_assigned, out_assigned);
                    continue;
                }
                PcalStmtKind::While { unlab_do, .. } => {
                    if is_in_with {
                        return Err(create_pcal_node_error("`while' inside a `with' statement", &node.base));
                    }
                    self.start_step(&mut node.base, &mut has_step_label, out_assigned);
                    let assigned = out_assigned.clone();
                    self.add_labels(unlab_do, false, false, &assigned, &mut Vec::new())?;
                    is_next_labeled = false;
                    continue;
                }
                PcalStmtKind::With { do_stmts, .. } => {
                    let mut with_assigned = Vec::new();
                    let assigned = if is_in_with { in_assigned.to_vec() } else { Vec::new() };
                    is_next_labeled = self.add_labels(do_stmts, false, true, &assigned, &mut with_assigned)?;
                    copy_into(&with_assigned, out_assigned);
                    if !is_in_with && !is_disjoint(in_assigned, out_assigned) {
                        self.start_step(&mut node.base, &mut has_step_label, out_assigned);
                    }
                    continue;
                }
                _ => {}
            }
            let is_call = matches!(node.kind, PcalStmtKind::Call { .. } | PcalStmtKind::CallGoto { .. });
            let is_return = matches!(node.kind, PcalStmtKind::Return { .. } | PcalStmtKind::CallReturn { .. });
            let assigned = match &node.kind {
                PcalStmtKind::Assign { ass } => {
                    get_union(&[], &ass.iter().map(|assign| assign.lhs.var.clone()).collect::<Vec<_>>())
                }
                _ if is_call || is_return => {
                    let is_recursive = is_return
                        || match &node.kind {
                            PcalStmtKind::Call { to, .. } | PcalStmtKind::CallGoto { to, .. } => {
                                self.current_procedure.as_ref() == Some(to)
                            }
                            _ => false,
                        };
                    let mut assigned = vec!["stack".to_string()];
                    if is_recursive {
                        assigned.extend(self.get_procedure_vars());
                    }
                    assigned
                }
                _ => Vec::new(),
            };
            is_next_labeled = is_call || is_return || matches!(node.kind, PcalStmtKind::Goto { .. });
            if is_disjoint(out_assigned, &assigned) {
                copy_into(&get_union(out_assigned, &assigned), out_assigned);
                continue;
            }
            if is_in_with {
                return Err(create_pcal_node_error(
                    if matches!(node.kind, PcalStmtKind::Assign { .. }) {
                        "Second assignment to same variable inside a `with' statement"
                    } else {
                        "Call or return makes second assignment to a variable inside a `with' statement"
                    },
                    &node.base,
                ));
            }
            self.start_step(&mut node.base, &mut has_step_label, out_assigned);
            copy_into(&assigned, out_assigned);
        }
        Ok(has_step_label || is_next_labeled)
    }

    fn split_stmt_seq(&mut self, mut sequence: Vec<PcalStmtRef>) -> PcalResult<(Vec<PcalStmtRef>, Vec<PcalStmtRef>)> {
        let index = sequence.iter().position(|statement| !statement.borrow().base.lbl.is_empty());
        let labeled = match index {
            Some(index) => sequence.split_off(index),
            None => Vec::new(),
        };
        self.fix_stmt_seq(&sequence)?;
        Ok((sequence, self.make_labeled_stmts(labeled)?))
    }

    fn fix_stmt_seq(&mut self, stmts: &[PcalStmtRef]) -> PcalResult<()> {
        for statement in stmts {
            let mut node = statement.borrow_mut();
            match &mut node.kind {
                PcalStmtKind::LabelIf { unlab_then, lab_then, unlab_else, lab_else, .. } => {
                    let (unlabeled, labeled) = self.split_stmt_seq(std::mem::take(unlab_then))?;
                    *unlab_then = unlabeled;
                    *lab_then = labeled;
                    let (unlabeled, labeled) = self.split_stmt_seq(std::mem::take(unlab_else))?;
                    *unlab_else = unlabeled;
                    *lab_else = labeled;
                }
                PcalStmtKind::LabelEither { clauses } => {
                    for clause in clauses.iter_mut() {
                        let (unlabeled, labeled) = self.split_stmt_seq(std::mem::take(&mut clause.unlab_or))?;
                        clause.unlab_or = unlabeled;
                        clause.lab_or = labeled;
                    }
                }
                PcalStmtKind::While { unlab_do, lab_do, .. } => {
                    let (unlabeled, labeled) = self.split_stmt_seq(std::mem::take(unlab_do))?;
                    *unlab_do = unlabeled;
                    *lab_do = labeled;
                }
                _ => {}
            }
        }
        Ok(())
    }

    fn make_labeled_stmts(&mut self, stmts: Vec<PcalStmtRef>) -> PcalResult<Vec<PcalStmtRef>> {
        let mut result: Vec<PcalStmtRef> = Vec::new();
        for statement in stmts {
            let (is_unlabeled, base) = {
                let node = statement.borrow();
                (node.base.lbl.is_empty(), node.base.clone())
            };
            if is_unlabeled {
                let Some(last) = result.last() else {
                    return Err(create_pcal_bug_error("Failure of assertion: Missing Label in MakeLabeledStmtSeq"));
                };
                if let PcalStmtKind::LabeledStmt { stmts, .. } = &mut last.borrow_mut().kind {
                    stmts.push(statement);
                }
                continue;
            }
            result.push(create_pcal_stmt(
                PcalBase {
                    col: base.col,
                    line: base.line,
                    macro_col: base.macro_col,
                    macro_line: base.macro_line,
                    ..create_pcal_base()
                },
                PcalStmtKind::LabeledStmt { label: base.lbl, stmts: vec![statement] },
            ));
        }
        for labeled in &result {
            if let PcalStmtKind::LabeledStmt { stmts, .. } = &labeled.borrow().kind {
                self.fix_stmt_seq(stmts)?;
            }
        }
        Ok(result)
    }

    fn classify_labeled_stmts(&mut self, labeled_stmts: &[PcalStmtRef]) -> PcalResult<()> {
        for statement in labeled_stmts {
            if let PcalStmtKind::LabeledStmt { stmts, .. } = &mut statement.borrow_mut().kind {
                self.classify_stmt_seq(stmts)?;
            }
        }
        Ok(())
    }

    fn classify_stmt(&mut self, stmts: &mut [PcalStmtRef], index: usize) -> PcalResult<i32> {
        let node_ref = Rc::clone(&stmts[index]);
        let mut node = node_ref.borrow_mut();
        let node = &mut *node;
        match &mut node.kind {
            PcalStmtKind::LabelIf { test, unlab_then, lab_then, unlab_else, lab_else } => {
                let then_class = self.classify_stmt_seq(unlab_then)?;
                self.classify_labeled_stmts(lab_then)?;
                let else_class = self.classify_stmt_seq(unlab_else)?;
                self.classify_labeled_stmts(lab_else)?;
                let is_labeled = !lab_then.is_empty() || !lab_else.is_empty();
                if is_labeled || then_class == 2 || else_class == 2 {
                    return Ok(2);
                }
                stmts[index] = create_pcal_stmt(
                    create_pcal_base(),
                    PcalStmtKind::If {
                        test: std::mem::take(test),
                        then_stmts: std::mem::take(unlab_then),
                        else_stmts: std::mem::take(unlab_else),
                    },
                );
                Ok(if then_class + else_class > 0 { 1 } else { 0 })
            }
            PcalStmtKind::LabelEither { clauses } => {
                let mut either_class = 0;
                for clause in clauses.iter_mut() {
                    let unlabeled_class = either_class.max(self.classify_stmt_seq(&mut clause.unlab_or)?);
                    self.classify_labeled_stmts(&clause.lab_or)?;
                    either_class = if clause.lab_or.is_empty() { unlabeled_class } else { 2 };
                }
                if either_class == 2 {
                    return Ok(2);
                }
                let ors = clauses.iter_mut().map(|clause| std::mem::take(&mut clause.unlab_or)).collect();
                stmts[index] = create_pcal_stmt(create_pcal_base(), PcalStmtKind::Either { ors });
                Ok(either_class)
            }
            PcalStmtKind::With { do_stmts, .. } => {
                let with_class = self.classify_stmt_seq(do_stmts)?;
                if with_class == 2 {
                    return Err(create_pcal_error(format!(
                        "with statement at {} contains a labeled statement",
                        get_pcal_location(&node.base)
                    )));
                }
                Ok(with_class)
            }
            PcalStmtKind::While { unlab_do, lab_do, .. } => {
                if index != 0 {
                    return Err(create_pcal_bug_error(
                        "ParseAlgorithm.ClassifyStmtSeq encountered `while' not at beginning of StmtSeq.",
                    ));
                }
                self.classify_stmt_seq(unlab_do)?;
                self.classify_labeled_stmts(lab_do)?;
                Ok(0)
            }
            PcalStmtKind::Call { .. } => {
                let is_return_next = stmts
                    .get(index + 1)
                    .is_some_and(|next| matches!(next.borrow().kind, PcalStmtKind::Return { .. }));
                Ok(if is_return_next { 0 } else { 1 })
            }
            PcalStmtKind::Return { .. } | PcalStmtKind::CallReturn { .. } => {
                if self.current_procedure.is_none() {
                    return Err(create_pcal_error(format!(
                        "return statement not in a procedure at {}",
                        get_pcal_location(&node.base)
                    )));
                }
                Ok(1)
            }
            PcalStmtKind::Goto { .. } | PcalStmtKind::CallGoto { .. } => Ok(1),
            PcalStmtKind::Assign { .. }
            | PcalStmtKind::When { .. }
            | PcalStmtKind::PrintS { .. }
            | PcalStmtKind::Assert { .. }
            | PcalStmtKind::Skip
            | PcalStmtKind::MacroCall { .. } => Ok(0),
            other => Err(create_pcal_bug_error(&format!(
                "ParseAlgorithm.ClassifyStmtSeq encountered the unexpected statement type {}",
                other.get_kind_name()
            ))),
        }
    }

    fn classify_stmt_seq(&mut self, stmts: &mut [PcalStmtRef]) -> PcalResult<i32> {
        for index in 0..stmts.len() {
            let stmt_class = self.classify_stmt(stmts, index)?;
            if stmt_class == 0 {
                continue;
            }
            if index == stmts.len() - 1 {
                return Ok(stmt_class);
            }
            return Err(create_pcal_bug_error(&format!(
                "Translator discovered later than it should have  that\n  Statement at {} must have a label",
                get_pcal_location(&stmts[index + 1].borrow().base)
            )));
        }
        Ok(0)
    }

    fn make_labeled_stmt_seq(&mut self, stmts: Vec<PcalStmtRef>) -> PcalResult<Vec<PcalStmtRef>> {
        self.add_labels(&stmts, true, false, &[], &mut Vec::new())?;
        let result = self.make_labeled_stmts(stmts)?;
        self.classify_labeled_stmts(&result)?;
        Ok(result)
    }

    fn substitute_in_stmt(
        &mut self,
        inner_statement: &PcalStmtRef,
        args: &[PcalExpr],
        names: &[String],
        macro_line: i64,
        macro_col: i64,
    ) -> PcalResult<PcalStmtRef> {
        let node = inner_statement.borrow();
        let base = PcalBase {
            col: node.base.col,
            line: node.base.line,
            macro_col: if macro_line > 0 { macro_col } else { node.base.macro_col },
            macro_line: if macro_line > 0 { macro_line } else { node.base.macro_line },
            ..create_pcal_base()
        };
        let kind = match &node.kind {
            PcalStmtKind::Assign { ass } => PcalStmtKind::Assign {
                ass: ass
                    .iter()
                    .map(|assign| self.substitute_in_single_assign(assign, args, names, macro_line, macro_col))
                    .collect::<PcalResult<_>>()?,
            },
            PcalStmtKind::If { test, then_stmts, else_stmts } => PcalStmtKind::If {
                test: get_substituted_pcal_expr(test, args, names)?,
                then_stmts: self.substitute_all(then_stmts, args, names, macro_line, macro_col)?,
                else_stmts: self.substitute_all(else_stmts, args, names, macro_line, macro_col)?,
            },
            PcalStmtKind::Either { ors } => PcalStmtKind::Either {
                ors: ors
                    .iter()
                    .map(|or_stmts| self.substitute_all(or_stmts, args, names, macro_line, macro_col))
                    .collect::<PcalResult<_>>()?,
            },
            PcalStmtKind::With { var, is_eq, exp, do_stmts } => PcalStmtKind::With {
                var: var.clone(),
                is_eq: *is_eq,
                exp: get_substituted_pcal_expr(exp, args, names)?,
                do_stmts: self.substitute_all(do_stmts, args, names, macro_line, macro_col)?,
            },
            PcalStmtKind::When { exp } => PcalStmtKind::When { exp: get_substituted_pcal_expr(exp, args, names)? },
            PcalStmtKind::Assert { exp } => PcalStmtKind::Assert { exp: get_substituted_pcal_expr(exp, args, names)? },
            PcalStmtKind::PrintS { exp } => PcalStmtKind::PrintS { exp: get_substituted_pcal_expr(exp, args, names)? },
            PcalStmtKind::Skip => {
                return Ok(create_pcal_stmt(
                    PcalBase {
                        macro_col: if macro_line > 0 { macro_col } else { 0 },
                        macro_line: if macro_line > 0 { macro_line } else { -1 },
                        ..base
                    },
                    PcalStmtKind::Skip,
                ));
            }
            PcalStmtKind::While { test, unlab_do, lab_do } => PcalStmtKind::While {
                test: get_substituted_pcal_expr(test, args, names)?,
                unlab_do: self.substitute_all(unlab_do, args, names, macro_line, macro_col)?,
                lab_do: self.substitute_labeled(lab_do, args, names)?,
            },
            PcalStmtKind::LabelIf { test, unlab_then, lab_then, unlab_else, lab_else } => PcalStmtKind::LabelIf {
                test: get_substituted_pcal_expr(test, args, names)?,
                unlab_then: self.substitute_all(unlab_then, args, names, macro_line, macro_col)?,
                lab_then: self.substitute_labeled(lab_then, args, names)?,
                unlab_else: self.substitute_all(unlab_else, args, names, macro_line, macro_col)?,
                lab_else: self.substitute_labeled(lab_else, args, names)?,
            },
            PcalStmtKind::LabelEither { clauses } => {
                let mut substituted = Vec::with_capacity(clauses.len());
                for clause in clauses {
                    let lab_or = self.substitute_labeled(&clause.lab_or, args, names)?;
                    let unlab_or = self.substitute_all(&clause.unlab_or, args, names, macro_line, macro_col)?;
                    substituted.push(PcalClause { unlab_or, lab_or });
                }
                PcalStmtKind::LabelEither { clauses: substituted }
            }
            PcalStmtKind::Call { return_to, to, args: call_args } => PcalStmtKind::Call {
                to: to.clone(),
                return_to: return_to.clone(),
                args: substitute_pcal_exprs(call_args, args, names)?,
            },
            PcalStmtKind::Return { from } => PcalStmtKind::Return { from: from.clone() },
            PcalStmtKind::CallReturn { from, to, args: call_args } => PcalStmtKind::CallReturn {
                to: to.clone(),
                from: from.clone(),
                args: substitute_pcal_exprs(call_args, args, names)?,
            },
            PcalStmtKind::CallGoto { after, to, args: call_args } => PcalStmtKind::CallGoto {
                to: to.clone(),
                after: after.clone(),
                args: substitute_pcal_exprs(call_args, args, names)?,
            },
            PcalStmtKind::Goto { to } => PcalStmtKind::Goto { to: to.clone() },
            PcalStmtKind::LabeledStmt { .. } | PcalStmtKind::MacroCall { .. } => {
                return Err(create_pcal_bug_error(&format!(
                    "Found unexpected statement type in macro at{}",
                    get_pcal_location(&node.base)
                )));
            }
        };
        Ok(create_pcal_stmt(base, kind))
    }

    fn substitute_all(
        &mut self,
        stmts: &[PcalStmtRef],
        args: &[PcalExpr],
        names: &[String],
        macro_line: i64,
        macro_col: i64,
    ) -> PcalResult<Vec<PcalStmtRef>> {
        stmts.iter().map(|inner| self.substitute_in_stmt(inner, args, names, macro_line, macro_col)).collect()
    }

    fn substitute_labeled(
        &mut self,
        stmts: &[PcalStmtRef],
        args: &[PcalExpr],
        names: &[String],
    ) -> PcalResult<Vec<PcalStmtRef>> {
        let mut result = Vec::with_capacity(stmts.len());
        for inner in stmts {
            let (label, labeled_stmts) = match &inner.borrow().kind {
                PcalStmtKind::LabeledStmt { label, stmts } => (label.clone(), stmts.clone()),
                other => unreachable!("labeled statement expected, found {}", other.get_kind_name()),
            };
            let stmts = self.substitute_all(&labeled_stmts, args, names, -1, 0)?;
            result.push(create_pcal_stmt(create_pcal_base(), PcalStmtKind::LabeledStmt { label, stmts }));
        }
        Ok(result)
    }

    fn substitute_in_single_assign(
        &mut self,
        assign: &PcalSingleAssign,
        args: &[PcalExpr],
        names: &[String],
        macro_line: i64,
        macro_col: i64,
    ) -> PcalResult<PcalSingleAssign> {
        let rhs = get_substituted_pcal_expr(&assign.rhs, args, names)?;
        let sub = if assign.lhs.sub.tokens.is_empty() {
            assign.lhs.sub.clone()
        } else {
            get_substituted_pcal_expr(&assign.lhs.sub, args, names)?
        };
        let mut result = PcalSingleAssign {
            base: PcalBase {
                col: assign.base.col,
                line: assign.base.line,
                macro_col: if macro_line > 0 { macro_col } else { assign.base.macro_col },
                macro_line: if macro_line > 0 { macro_line } else { assign.base.macro_line },
                ..create_pcal_base()
            },
            lhs: PcalLhs { var: assign.lhs.var.clone(), sub },
            rhs,
        };
        let Some(index) = names.iter().position(|name| *name == result.lhs.var) else { return Ok(result) };
        let argument = &args[index];
        let var_token = get_pcal_token_at(argument, PcalCoord { line: 0, item: 0 })?;
        let var_token = var_token.borrow().clone();
        if var_token.kind != PCAL_TOKEN_IDENT {
            return Err(create_pcal_error(format!(
                "Macro expansion substitutes `{}' for assignment variable\n    at {}",
                var_token.string,
                get_pcal_location(&result.base)
            )));
        }
        result.lhs.var = var_token.string;
        if step_pcal_coord(argument, PcalCoord { line: 0, item: 0 }, 1)?.is_none() {
            return Ok(result);
        }
        let mut copy = clone_pcal_expr(argument);
        copy.tokens[0].remove(0);
        normalize_pcal_expr(&mut copy);
        if result.lhs.sub.tokens.is_empty() {
            result.lhs.sub = copy;
        } else {
            prepend_pcal_expr(&mut result.lhs.sub, copy, 0)?;
        }
        Ok(result)
    }

    fn expand_macros_in_stmt_seq(&mut self, stmts: &mut Vec<PcalStmtRef>, macros: &[PcalMacro]) -> PcalResult<()> {
        let mut expanded = Vec::with_capacity(stmts.len());
        for node_ref in stmts.iter() {
            let mut node = node_ref.borrow_mut();
            match &mut node.kind {
                PcalStmtKind::LabelIf { unlab_then, unlab_else, .. } => {
                    self.expand_macros_in_stmt_seq(unlab_then, macros)?;
                    self.expand_macros_in_stmt_seq(unlab_else, macros)?;
                }
                PcalStmtKind::LabelEither { clauses } => {
                    for clause in clauses.iter_mut() {
                        self.expand_macros_in_stmt_seq(&mut clause.unlab_or, macros)?;
                    }
                }
                PcalStmtKind::With { do_stmts, .. } => self.expand_macros_in_stmt_seq(do_stmts, macros)?,
                PcalStmtKind::While { unlab_do, .. } => self.expand_macros_in_stmt_seq(unlab_do, macros)?,
                PcalStmtKind::MacroCall { .. } => {
                    drop(node);
                    expanded.extend(self.expand_macro_call(node_ref, macros)?);
                    continue;
                }
                _ => {}
            }
            expanded.push(Rc::clone(node_ref));
        }
        *stmts = expanded;
        Ok(())
    }

    fn expand_macro_call(&mut self, call: &PcalStmtRef, macros: &[PcalMacro]) -> PcalResult<Vec<PcalStmtRef>> {
        let node = call.borrow();
        let PcalStmtKind::MacroCall { name, args } = &node.kind else { unreachable!("macro call expected") };
        let Some(definition) = macros.iter().rev().find(|definition| definition.name == *name) else {
            return Err(create_pcal_error(format!("Macro {name} undefined,\n    at {}", get_pcal_location(&node.base))));
        };
        if definition.params.len() != args.len() {
            return Err(create_pcal_error(format!(
                "Macro {name} called with wrong number of arguments at \n    {}",
                get_pcal_location(&node.base)
            )));
        }
        let result: Vec<PcalStmtRef> = definition
            .body
            .iter()
            .map(|statement| self.substitute_in_stmt(statement, args, &definition.params, node.base.line, node.base.col))
            .collect::<PcalResult<_>>()?;
        if let Some(first) = result.first() {
            first.borrow_mut().base.lbl = node.base.lbl.clone();
        }
        Ok(result)
    }

    fn check_for_duplicate_macros(&self, macros: &[PcalMacro]) -> PcalResult<()> {
        for (index, definition) in macros.iter().enumerate() {
            if macros[index + 1..].iter().any(|other| other.name == definition.name) {
                return Err(create_pcal_error(format!("Multiple definitions of macro name `{}'", definition.name)));
            }
        }
        Ok(())
    }

    fn check_body(&mut self, body: &[PcalStmtRef]) {
        let Some(labeled) = body.first() else { return };
        let labeled = labeled.borrow();
        let PcalStmtKind::LabeledStmt { stmts, .. } = &labeled.kind else {
            self.should_omit_pc = false;
            return;
        };
        if body.len() > 1 {
            self.should_omit_pc = false;
            return;
        }
        let Some(while_stmt) = stmts.first() else { return };
        let while_stmt = while_stmt.borrow();
        let PcalStmtKind::While { test, unlab_do, lab_do } = &while_stmt.kind else {
            self.should_omit_pc = false;
            return;
        };
        if stmts.len() > 1 {
            self.should_omit_pc = false;
            return;
        }
        if !is_one_token_pcal_expr(test) || test.tokens[0][0].borrow().string != "TRUE" {
            self.should_omit_pc = false;
            return;
        }
        if !lab_do.is_empty() {
            self.should_omit_pc = false;
        }
        let has_labeled = unlab_do.iter().any(|statement| {
            matches!(
                statement.borrow().kind,
                PcalStmtKind::LabelIf { .. } | PcalStmtKind::LabelEither { .. } | PcalStmtKind::LabeledStmt { .. }
            )
        });
        if has_labeled {
            self.should_omit_pc = false;
        }
    }

    fn throw_added_labels(&self) -> PcalException {
        let header = if self.added_labels.len() > 1 {
            "Missing labels at the following locations:"
        } else {
            "Missing label at the following location:"
        };
        let mut parts = vec![header.to_string()];
        parts.extend(self.added_labels_locs.iter().cloned());
        create_pcal_error(parts.join("\n     "))
    }

    fn fix_procedures(&mut self, macros: &[PcalMacro]) -> PcalResult<()> {
        for index in 0..self.procedures.len() {
            self.current_procedure = Some(self.procedures[index].name.clone());
            let mut body = std::mem::take(&mut self.procedures[index].body);
            self.expand_macros_in_stmt_seq(&mut body, macros)?;
            self.procedures[index].body = self.make_labeled_stmt_seq(body)?;
        }
        Ok(())
    }

    fn parse(&mut self, is_fair_algorithm: bool) -> PcalResult<PcalAlgorithm> {
        if is_fair_algorithm && self.get_alg_token()? != "algorithm" {
            return Err(self.create_parsing_error("`--fair' not followed by `algorithm'"));
        }
        let name = self.get_alg_token()?;
        self.is_c_syntax = self.peek_at_alg_token(1)? == "{";
        if self.is_c_syntax {
            self.must_gobble_this("{", None)?;
        }
        let decls = if self.peek_at_alg_token(1)? == "variable" || self.peek_at_alg_token(1)? == "variables" {
            self.get_var_decls()?
        } else {
            Vec::new()
        };
        let mut defs = create_pcal_expr(Vec::new());
        if self.peek_at_alg_token(1)? == "define" {
            self.must_gobble_this("define", None)?;
            if self.is_c_syntax {
                self.gobble_this("{")?;
            }
            defs = self.get_expr(true)?;
            self.gobble_end_or_right_brace("define")?;
            self.gobble_this(";")?;
        }
        let mut macros = Vec::new();
        while self.peek_at_alg_token(1)? == "macro" {
            let definition = self.get_macro(&macros)?;
            macros.push(definition);
        }
        while self.peek_at_alg_token(1)? == "procedure" {
            let procedure = self.get_procedure()?;
            self.procedures.push(procedure);
            self.should_omit_pc = false;
        }
        let is_multiprocess = (self.peek_at_alg_token(1)? == "fair"
            && (self.peek_at_alg_token(2)? == "process"
                || (self.peek_at_alg_token(2)? == "+" && self.peek_at_alg_token(3)? == "process")))
            || self.peek_at_alg_token(1)? == "process";
        if is_multiprocess {
            let mut procs = Vec::new();
            while self.peek_at_alg_token(1)? == "fair" || self.peek_at_alg_token(1)? == "process" {
                let is_fair = self.peek_at_alg_token(1)? == "fair";
                if is_fair {
                    self.must_gobble_this("fair", None)?;
                }
                let is_strongly_fair = is_fair && self.peek_at_alg_token(1)? == "+";
                if is_strongly_fair {
                    self.must_gobble_this("+", None)?;
                }
                let fairness_option = self.session.params.fairness_option.as_str();
                let fairness = if is_strongly_fair || (!is_fair && fairness_option == "sf") {
                    2
                } else if is_fair || fairness_option == "wf" {
                    1
                } else {
                    0
                };
                procs.push(self.get_process(fairness)?);
            }
            self.gobble_end_or_right_brace("algorithm")?;
            self.check_for_duplicate_macros(&macros)?;
            for proc in &mut procs {
                self.expand_macros_in_stmt_seq(&mut proc.body, &macros)?;
                proc.body = self.make_labeled_stmt_seq(std::mem::take(&mut proc.body))?;
                self.check_body(&proc.body);
            }
            self.fix_procedures(&macros)?;
            if !self.added_labels.is_empty() {
                if !self.session.params.label_flag {
                    return Err(self.throw_added_labels());
                }
                self.session.log.push("Labels added.".to_string());
            }
            if self.is_goto_done_used || self.is_goto_used {
                self.should_omit_pc = false;
            }
            return Ok(PcalAlgorithm {
                base: create_pcal_base(),
                name,
                decls,
                defs,
                prcds: std::mem::take(&mut self.procedures),
                kind: PcalAlgorithmKind::Multiprocess { procs },
            });
        }
        if self.session.params.input_version_number == 1500 && self.peek_at_alg_token(1)? == "fair" {
            self.gobble_this("fair")?;
            if self.peek_at_alg_token(1)? == "+" {
                self.gobble_this("+")?;
            }
            self.session.params.fairness_option = "wf".to_string();
        }
        if is_fair_algorithm {
            let fairness_option = &self.session.params.fairness_option;
            if !["", "wf", "wfNext"].contains(&fairness_option.as_str()) {
                let warning = format!("Warning: Option `{fairness_option}' specified for --fair algorithm.");
                self.session.log.push(warning);
            }
            self.session.params.fairness_option = "wf".to_string();
        }
        self.gobble_begin_or_left_brace()?;
        let mut body = self.get_stmt_seq()?;
        self.check_for_duplicate_macros(&macros)?;
        self.expand_macros_in_stmt_seq(&mut body, &macros)?;
        self.fix_procedures(&macros)?;
        if self.is_c_syntax {
            self.gobble_this("}")?;
        }
        self.gobble_end_or_right_brace("algorithm")?;
        let labeled_body = self.make_labeled_stmt_seq(body)?;
        if !self.added_labels.is_empty() {
            if self.has_label && !self.session.params.label_flag {
                return Err(self.throw_added_labels());
            }
            self.session.log.push("Labels added.".to_string());
        }
        if self.is_goto_used || self.is_goto_done_used {
            self.should_omit_pc = false;
        }
        self.check_body(&labeled_body);
        Ok(PcalAlgorithm {
            base: create_pcal_base(),
            name,
            decls,
            defs,
            prcds: std::mem::take(&mut self.procedures),
            kind: PcalAlgorithmKind::Uniprocess { body: labeled_body },
        })
    }
}
