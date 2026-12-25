use std::cell::RefCell;
use std::rc::Rc;

use super::{create_pcal_bug_error, create_pcal_error, create_pcal_runtime_error, PcalResult};

pub(super) const PCAL_TOKEN_BUILTIN: i32 = 1;
pub(super) const PCAL_TOKEN_NUMBER: i32 = 2;
pub(super) const PCAL_TOKEN_STRING: i32 = 3;
pub(super) const PCAL_TOKEN_IDENT: i32 = 4;
pub(super) const PCAL_TOKEN_ADDED: i32 = 5;

#[derive(Debug, Clone)]
pub(super) struct PcalToken {
    pub string: String,
    pub column: i64,
    pub kind: i32,
}

pub(super) type PcalTokenRef = Rc<RefCell<PcalToken>>;

#[derive(Debug, Clone, Default)]
pub(super) struct PcalExpr {
    pub tokens: Vec<Vec<PcalTokenRef>>,
    pub anchor_tokens: Option<Vec<Option<PcalTokenRef>>>,
    pub anchor_tok_col: Option<Vec<i64>>,
}

#[derive(Debug, Clone, Copy)]
pub(super) struct PcalCoord {
    pub line: i64,
    pub item: i64,
}

#[derive(Debug, Clone)]
pub(super) struct PcalParams {
    pub label_flag: bool,
    pub label_root: String,
    pub fairness_option: String,
    pub check_termination: bool,
    pub spec_option: bool,
    pub myspec_option: bool,
    pub input_version_number: i64,
}

pub(super) const PCAL_VERSION_WEIGHT: i64 = 1903;

pub(super) fn create_pcal_params() -> PcalParams {
    PcalParams {
        label_flag: false,
        label_root: "Lbl_".to_string(),
        fairness_option: String::new(),
        check_termination: false,
        spec_option: false,
        myspec_option: false,
        input_version_number: PCAL_VERSION_WEIGHT,
    }
}

pub(super) fn get_pcal_version_number(text: &str) -> f64 {
    let mut result = 0.0;
    let mut digits_after_decimal = 0;
    let mut is_after_decimal = false;
    for character in text.chars() {
        if character == '.' {
            is_after_decimal = true;
            continue;
        }
        if !character.is_ascii_digit() {
            return -1.0;
        }
        result = 10.0 * result + f64::from(character as u32 - '0' as u32);
        if is_after_decimal {
            digits_after_decimal += 1;
        }
        if digits_after_decimal > 3 {
            return -1.0;
        }
    }
    result * 10f64.powi(0.max(3 - digits_after_decimal))
}

#[derive(Debug, Clone)]
pub struct PcalBase {
    pub col: i64,
    pub line: i64,
    pub macro_col: i64,
    pub macro_line: i64,
    pub lbl: String,
}

pub(super) fn create_pcal_base() -> PcalBase {
    PcalBase { col: 0, line: 0, macro_col: 0, macro_line: -1, lbl: String::new() }
}

pub(super) fn create_pcal_base_at(line: i64, col: i64) -> PcalBase {
    PcalBase { line, col, ..create_pcal_base() }
}

pub fn get_pcal_location(node: &PcalBase) -> String {
    if node.macro_line < 0 {
        format!("line {}, column {}", node.line, node.col)
    } else {
        format!(
            "line {}, column {} of macro called at line {}, column {}",
            node.line, node.col, node.macro_line, node.macro_col
        )
    }
}

pub(super) type PcalNames = Rc<RefCell<Vec<String>>>;

pub(super) fn create_pcal_names() -> PcalNames {
    Rc::new(RefCell::new(Vec::new()))
}

#[derive(Debug, Clone)]
pub(super) struct PcalVarDecl {
    pub base: PcalBase,
    pub var: String,
    pub is_eq: bool,
    pub val: PcalExpr,
}

#[derive(Debug, Clone)]
pub(super) struct PcalPVarDecl {
    pub base: PcalBase,
    pub var: String,
    pub val: PcalExpr,
}

#[derive(Debug, Clone)]
pub(super) struct PcalLhs {
    pub var: String,
    pub sub: PcalExpr,
}

#[derive(Debug, Clone)]
pub(super) struct PcalSingleAssign {
    pub base: PcalBase,
    pub lhs: PcalLhs,
    pub rhs: PcalExpr,
}

#[derive(Debug, Clone)]
pub(super) struct PcalClause {
    pub unlab_or: Vec<PcalStmtRef>,
    pub lab_or: Vec<PcalStmtRef>,
}

#[derive(Debug, Clone)]
pub(super) struct PcalMacro {
    pub name: String,
    pub params: Vec<String>,
    pub body: Vec<PcalStmtRef>,
}

#[derive(Debug, Clone)]
pub(super) struct PcalProcedure {
    pub base: PcalBase,
    pub name: String,
    pub minus_labels: PcalNames,
    pub plus_labels: PcalNames,
    pub procedures_called: PcalNames,
    pub params: Vec<PcalPVarDecl>,
    pub decls: Vec<PcalPVarDecl>,
    pub body: Vec<PcalStmtRef>,
}

const PCAL_FAIRNESS: [&str; 3] = ["unfair", "wf", "sf"];

#[derive(Debug, Clone)]
pub(super) struct PcalProcess {
    pub base: PcalBase,
    pub name: String,
    pub fairness: usize,
    pub minus_labels: PcalNames,
    pub plus_labels: PcalNames,
    pub procedures_called: PcalNames,
    pub is_eq: bool,
    pub id: PcalExpr,
    pub decls: Vec<PcalVarDecl>,
    pub body: Vec<PcalStmtRef>,
}

#[derive(Debug, Clone)]
pub(super) enum PcalAlgorithmKind {
    Uniprocess { body: Vec<PcalStmtRef> },
    Multiprocess { procs: Vec<PcalProcess> },
}

#[derive(Debug, Clone)]
pub(super) struct PcalAlgorithm {
    pub base: PcalBase,
    pub name: String,
    pub decls: Vec<PcalVarDecl>,
    pub defs: PcalExpr,
    pub prcds: Vec<PcalProcedure>,
    pub kind: PcalAlgorithmKind,
}

pub(super) type PcalStmtRef = Rc<RefCell<PcalStmt>>;

#[derive(Debug)]
pub(super) struct PcalStmt {
    pub base: PcalBase,
    pub kind: PcalStmtKind,
}

#[derive(Debug)]
pub(super) enum PcalStmtKind {
    LabeledStmt { label: String, stmts: Vec<PcalStmtRef> },
    While { test: PcalExpr, unlab_do: Vec<PcalStmtRef>, lab_do: Vec<PcalStmtRef> },
    Assign { ass: Vec<PcalSingleAssign> },
    If { test: PcalExpr, then_stmts: Vec<PcalStmtRef>, else_stmts: Vec<PcalStmtRef> },
    Either { ors: Vec<Vec<PcalStmtRef>> },
    With { var: String, is_eq: bool, exp: PcalExpr, do_stmts: Vec<PcalStmtRef> },
    When { exp: PcalExpr },
    PrintS { exp: PcalExpr },
    Assert { exp: PcalExpr },
    Skip,
    LabelIf {
        test: PcalExpr,
        unlab_then: Vec<PcalStmtRef>,
        lab_then: Vec<PcalStmtRef>,
        unlab_else: Vec<PcalStmtRef>,
        lab_else: Vec<PcalStmtRef>,
    },
    LabelEither { clauses: Vec<PcalClause> },
    Call { return_to: String, to: String, args: Vec<PcalExpr> },
    Return { from: Option<String> },
    CallReturn { from: Option<String>, to: String, args: Vec<PcalExpr> },
    CallGoto { after: String, to: String, args: Vec<PcalExpr> },
    Goto { to: String },
    MacroCall { name: String, args: Vec<PcalExpr> },
}

impl PcalStmtKind {
    pub fn get_kind_name(&self) -> &'static str {
        match self {
            PcalStmtKind::LabeledStmt { .. } => "LabeledStmt",
            PcalStmtKind::While { .. } => "While",
            PcalStmtKind::Assign { .. } => "Assign",
            PcalStmtKind::If { .. } => "If",
            PcalStmtKind::Either { .. } => "Either",
            PcalStmtKind::With { .. } => "With",
            PcalStmtKind::When { .. } => "When",
            PcalStmtKind::PrintS { .. } => "PrintS",
            PcalStmtKind::Assert { .. } => "Assert",
            PcalStmtKind::Skip => "Skip",
            PcalStmtKind::LabelIf { .. } => "LabelIf",
            PcalStmtKind::LabelEither { .. } => "LabelEither",
            PcalStmtKind::Call { .. } => "Call",
            PcalStmtKind::Return { .. } => "Return",
            PcalStmtKind::CallReturn { .. } => "CallReturn",
            PcalStmtKind::CallGoto { .. } => "CallGoto",
            PcalStmtKind::Goto { .. } => "Goto",
            PcalStmtKind::MacroCall { .. } => "MacroCall",
        }
    }
}

pub(super) fn create_pcal_stmt(base: PcalBase, kind: PcalStmtKind) -> PcalStmtRef {
    Rc::new(RefCell::new(PcalStmt { base, kind }))
}

pub(super) fn to_labeled_stmt(node: &PcalStmtRef) -> PcalResult<&PcalStmtRef> {
    let kind_name = node.borrow().kind.get_kind_name();
    if kind_name != "LabeledStmt" {
        return Err(create_pcal_runtime_error(format!("ClassCastException: {kind_name}")));
    }
    Ok(node)
}

pub(super) fn get_labeled_label(node: &PcalStmtRef) -> String {
    match &node.borrow().kind {
        PcalStmtKind::LabeledStmt { label, .. } => label.clone(),
        other => unreachable!("labeled statement expected, found {}", other.get_kind_name()),
    }
}

pub(super) fn get_element<Item>(vector: &[Item], index: i64) -> PcalResult<&Item> {
    if index < 0 || index >= vector.len() as i64 {
        return Err(create_pcal_runtime_error(format!("ArrayIndexOutOfBoundsException: {index}")));
    }
    Ok(&vector[index as usize])
}

pub(super) fn get_utf16_length(text: &str) -> i64 {
    text.encode_utf16().count() as i64
}

pub(super) fn create_pcal_token(string: &str, column: i64, kind: i32) -> PcalTokenRef {
    Rc::new(RefCell::new(PcalToken { string: string.to_string(), column, kind }))
}

pub(super) fn get_pcal_token_width(token: &PcalToken) -> i64 {
    if token.kind == PCAL_TOKEN_STRING {
        get_utf16_length(&token.string) + 2
    } else {
        get_utf16_length(&token.string)
    }
}

pub(super) fn create_pcal_expr(tokens: Vec<Vec<PcalTokenRef>>) -> PcalExpr {
    PcalExpr { tokens, anchor_tokens: None, anchor_tok_col: None }
}

pub(super) fn normalize_pcal_expr(expression: &mut PcalExpr) {
    while !expression.tokens.is_empty() && expression.tokens[0].is_empty() {
        expression.tokens.remove(0);
    }
    while expression.tokens.last().is_some_and(Vec::is_empty) {
        expression.tokens.pop();
    }
    let mut min_column = 999999;
    for line in &expression.tokens {
        if let Some(first) = line.first() {
            min_column = min_column.min(first.borrow().column);
        }
    }
    for line in &expression.tokens {
        for token in line {
            token.borrow_mut().column -= min_column;
        }
    }
    let mut anchor_tokens: Vec<Option<PcalTokenRef>> = Vec::with_capacity(expression.tokens.len());
    let mut anchor_tok_col: Vec<i64> = Vec::with_capacity(expression.tokens.len());
    for (index, line) in expression.tokens.iter().enumerate() {
        anchor_tok_col.push(0);
        anchor_tokens.push(None);
        let Some(first) = line.first() else { continue };
        let first_column = first.borrow().column;
        let anchor_line = expression.tokens[..index]
            .iter()
            .rev()
            .find(|candidate| candidate.first().is_some_and(|token| token.borrow().column <= first_column));
        let Some(anchor_line) = anchor_line else { continue };
        let stop = anchor_line
            .iter()
            .enumerate()
            .position(|(item, token)| item > 0 && token.borrow().column > first_column)
            .unwrap_or(anchor_line.len());
        let anchor = &anchor_line[stop - 1];
        anchor_tok_col[index] = anchor.borrow().column;
        anchor_tokens[index] = Some(Rc::clone(anchor));
    }
    expression.anchor_tokens = Some(anchor_tokens);
    expression.anchor_tok_col = Some(anchor_tok_col);
}

pub(super) fn create_normalized_pcal_expr(tokens: Vec<Vec<PcalTokenRef>>) -> PcalExpr {
    let mut expression = create_pcal_expr(tokens);
    normalize_pcal_expr(&mut expression);
    expression
}

fn renormalize_pcal_expr(expression: &mut PcalExpr) -> PcalResult<()> {
    let (Some(anchor_tokens), Some(anchor_tok_col)) =
        (expression.anchor_tokens.as_ref(), expression.anchor_tok_col.as_mut())
    else {
        return Err(create_pcal_runtime_error("NullPointerException: TLAExpr.renormalize"));
    };
    for (index, line) in expression.tokens.iter().enumerate() {
        let Some(Some(anchor)) = anchor_tokens.get(index) else { continue };
        let anchor_column = anchor.borrow().column;
        let shift = anchor_column - anchor_tok_col[index];
        anchor_tok_col[index] = anchor_column;
        if shift < 0 {
            return Err(create_pcal_error("TLAExpr.renormalize() found anchor has moved to left."));
        }
        for token in line {
            token.borrow_mut().column += shift;
        }
    }
    Ok(())
}

pub(super) fn clone_pcal_expr(expression: &PcalExpr) -> PcalExpr {
    create_normalized_pcal_expr(
        expression
            .tokens
            .iter()
            .map(|line| line.iter().map(|token| Rc::new(RefCell::new(token.borrow().clone()))).collect())
            .collect(),
    )
}

pub(super) fn prepend_pcal_expr(expression: &mut PcalExpr, prefix: PcalExpr, spaces: i64) -> PcalResult<()> {
    let prefix_lines = prefix.tokens.len();
    let mut prefix_tokens = prefix.tokens;
    let prefix_line = prefix_tokens.pop().expect("prefix of TLAExpr.prepend has a line");
    expression.tokens.splice(0..0, prefix_tokens);
    let shift = {
        let last = prefix_line.last().expect("prefix line of TLAExpr.prepend has a token").borrow();
        last.column + get_pcal_token_width(&last) + spaces
    };
    let expression_line = &mut expression.tokens[prefix_lines - 1];
    for token in expression_line.iter() {
        token.borrow_mut().column += shift;
    }
    expression_line.splice(0..0, prefix_line);
    let mut anchor_tokens = prefix.anchor_tokens.unwrap_or_default();
    let mut anchor_tok_col = prefix.anchor_tok_col.unwrap_or_default();
    for index in prefix_lines..expression.tokens.len() {
        let original = index - prefix_lines + 1;
        anchor_tokens.push(expression.anchor_tokens.as_ref().and_then(|anchors| anchors.get(original).cloned().flatten()));
        anchor_tok_col.push(expression.anchor_tok_col.as_ref().and_then(|columns| columns.get(original).copied()).unwrap_or(0));
    }
    expression.anchor_tokens = Some(anchor_tokens);
    expression.anchor_tok_col = Some(anchor_tok_col);
    renormalize_pcal_expr(expression)
}

pub(super) fn is_one_token_pcal_expr(expression: &PcalExpr) -> bool {
    expression.tokens.len() == 1 && expression.tokens[0].len() == 1
}

pub(super) fn get_pcal_token_at(expression: &PcalExpr, coord: PcalCoord) -> PcalResult<PcalTokenRef> {
    Ok(Rc::clone(get_element(get_element(&expression.tokens, coord.line)?, coord.item)?))
}

fn get_line_length(expression: &PcalExpr, line: i64) -> i64 {
    let line = usize::try_from(line).expect("TLAExpr line index is not negative");
    expression.tokens[line].len() as i64
}

pub(super) fn step_pcal_coord(expression: &PcalExpr, coord: PcalCoord, steps: i64) -> PcalResult<Option<PcalCoord>> {
    if expression.tokens.len() as i64 <= coord.line {
        return Err(create_pcal_bug_error("TLAExpr.StepCoord called with line too big"));
    }
    if get_line_length(expression, coord.line) <= coord.item {
        return Err(create_pcal_bug_error("TLAExpr.StepCoord called with col too big"));
    }
    let mut result = coord;
    for _step in 0..steps {
        result.item += 1;
        if get_line_length(expression, result.line) == result.item {
            result.item = 0;
            result.line += 1;
            while result.line < expression.tokens.len() as i64 && get_line_length(expression, result.line) == 0 {
                result.line += 1;
            }
            if result.line == expression.tokens.len() as i64 {
                return Ok(None);
            }
        }
    }
    Ok(Some(result))
}

fn find_next_instance(expression: &PcalExpr, id: &str, start: PcalCoord) -> PcalResult<Option<PcalCoord>> {
    let mut coord = if expression.tokens.is_empty() { None } else { Some(start) };
    while let Some(current) = coord {
        let token = get_pcal_token_at(expression, current)?;
        let token = token.borrow();
        let is_string = token.kind == PCAL_TOKEN_STRING;
        if !is_string && token.string == id {
            return Ok(Some(current));
        }
        let after_next = if !is_string && (token.string == "[" || token.string == ",") {
            step_pcal_coord(expression, current, 2)?
        } else {
            None
        };
        let is_field_name = match after_next {
            Some(after_next) => {
                let field_end = get_pcal_token_at(expression, after_next)?;
                let field_end = field_end.borrow();
                field_end.kind != PCAL_TOKEN_STRING && [":", "|->", "↦"].contains(&field_end.string.as_str())
            }
            None => false,
        };
        let steps = if is_string {
            1
        } else if token.string == "." {
            2
        } else if is_field_name {
            3
        } else {
            1
        };
        coord = step_pcal_coord(expression, current, steps)?;
    }
    Ok(None)
}

fn substitute_at(
    expression: &mut PcalExpr,
    replacement: &PcalExpr,
    coord: PcalCoord,
    is_parenthesized: bool,
) -> PcalResult<Option<PcalCoord>> {
    let token = get_pcal_token_at(expression, coord)?;
    if is_one_token_pcal_expr(expression) {
        let cloned = clone_pcal_expr(replacement);
        expression.tokens = cloned.tokens;
        expression.anchor_tokens = cloned.anchor_tokens;
        expression.anchor_tok_col = cloned.anchor_tok_col;
        return Ok(None);
    }
    let coord_line = coord.line as usize;
    let coord_item = coord.item as usize;
    let token_line = &mut expression.tokens[coord_line];
    let spaces = if coord_item + 1 < token_line.len() {
        let token = token.borrow();
        token_line[coord_item + 1].borrow().column - (token.column + get_pcal_token_width(&token))
    } else {
        0
    };
    let rest_of_line = token_line.split_off(coord_item + 1);
    let mut line_index = coord_line;
    let mut indent = i64::from(is_parenthesized) + token.borrow().column;
    let mut is_inserting = !is_parenthesized;
    if is_one_token_pcal_expr(replacement) {
        let replacement_token = replacement.tokens[0][0].borrow();
        let mut token = token.borrow_mut();
        token.string = replacement_token.string.clone();
        token.kind = replacement_token.kind;
    } else {
        if is_parenthesized {
            let mut token = token.borrow_mut();
            token.string = "(".to_string();
            token.kind = PCAL_TOKEN_BUILTIN;
        }
        let new_expr = clone_pcal_expr(replacement);
        for (index, replacement_line) in new_expr.tokens.iter().enumerate() {
            for next_token in replacement_line {
                next_token.borrow_mut().column += indent;
                if !is_inserting {
                    expression.tokens[line_index].push(Rc::clone(next_token));
                    continue;
                }
                let next_token = next_token.borrow();
                let mut token = token.borrow_mut();
                token.string = next_token.string.clone();
                token.kind = next_token.kind;
                is_inserting = false;
            }
            if index + 1 >= new_expr.tokens.len() {
                continue;
            }
            indent = 0;
            line_index += 1;
            let current_line = line_index;
            expression.tokens.insert(current_line, Vec::new());
            let old_anchors = expression.anchor_tokens.take().unwrap_or_default();
            let old_columns = expression.anchor_tok_col.take().unwrap_or_default();
            let line_count = expression.tokens.len();
            expression.anchor_tokens = Some(
                (0..line_count)
                    .map(|item| {
                        if item < current_line {
                            old_anchors.get(item).cloned().flatten()
                        } else if item == current_line {
                            new_expr.anchor_tokens.as_ref().and_then(|anchors| anchors.get(index + 1).cloned().flatten())
                        } else {
                            old_anchors.get(item - 1).cloned().flatten()
                        }
                    })
                    .collect(),
            );
            expression.anchor_tok_col = Some(
                (0..line_count)
                    .map(|item| {
                        if item < current_line {
                            old_columns.get(item).copied().unwrap_or(0)
                        } else if item == current_line {
                            new_expr.anchor_tok_col.as_ref().and_then(|columns| columns.get(index + 1).copied()).unwrap_or(0)
                        } else {
                            old_columns.get(item - 1).copied().unwrap_or(0)
                        }
                    })
                    .collect(),
            );
        }
        if is_parenthesized {
            let line = &mut expression.tokens[line_index];
            let column = {
                let last = line.last().expect("substituted line has a token").borrow();
                last.column + get_pcal_token_width(&last)
            };
            line.push(create_pcal_token(")", column, PCAL_TOKEN_BUILTIN));
        }
    }
    let line = &mut expression.tokens[line_index];
    let result = PcalCoord { line: line_index as i64, item: line.len() as i64 - 1 };
    if !rest_of_line.is_empty() {
        let shift = {
            let previous = line.last().expect("substituted line has a token").borrow();
            previous.column + get_pcal_token_width(&previous) + spaces - rest_of_line[0].borrow().column
        };
        for old_token in rest_of_line {
            old_token.borrow_mut().column += shift;
            line.push(old_token);
        }
    }
    renormalize_pcal_expr(expression)?;
    step_pcal_coord(expression, result, 1)
}

pub(super) fn substitute_pcal_expr(
    inner_expression: &mut PcalExpr,
    exprs: &[PcalExpr],
    names: &[String],
    is_parenthesized: bool,
) -> PcalResult<()> {
    let mut next = Vec::with_capacity(names.len());
    for name in names {
        next.push(find_next_instance(inner_expression, name, PcalCoord { line: 0, item: 0 })?);
    }
    loop {
        let mut nearest: Option<(usize, PcalCoord)> = None;
        for (index, position) in next.iter().enumerate() {
            let Some(position) = *position else { continue };
            let is_nearer = match nearest {
                None => true,
                Some((_index, best)) => {
                    position.line < best.line || (position.line == best.line && position.item < best.item)
                }
            };
            if is_nearer {
                nearest = Some((index, position));
            }
        }
        let Some((nearest_index, nearest_position)) = nearest else { return Ok(()) };
        let after_next = step_pcal_coord(inner_expression, nearest_position, 1)?;
        let new_position =
            substitute_at(inner_expression, &exprs[nearest_index], nearest_position, is_parenthesized)?;
        next[nearest_index] = match new_position {
            None => None,
            Some(new_position) => find_next_instance(inner_expression, &names[nearest_index], new_position)?,
        };
        for (index, position) in next.iter_mut().enumerate() {
            if index == nearest_index {
                continue;
            }
            let (Some(position), Some(new_position)) = (position.as_mut(), new_position) else { continue };
            // HACK: TLAExpr.substituteForAll throws an NPE when the substituted token ends the expression.
            let Some(after_next) = after_next else {
                return Err(create_pcal_runtime_error("NullPointerException: TLAExpr.substituteForAll"));
            };
            if position.line == nearest_position.line {
                position.item += new_position.item - after_next.item;
            }
            position.line += new_position.line - after_next.line;
        }
    }
}

pub(super) fn get_substituted_pcal_expr(expression: &PcalExpr, args: &[PcalExpr], params: &[String]) -> PcalResult<PcalExpr> {
    let mut result = clone_pcal_expr(expression);
    substitute_pcal_expr(&mut result, args, params, true)?;
    Ok(result)
}

pub(super) fn substitute_pcal_exprs(exprs: &[PcalExpr], args: &[PcalExpr], params: &[String]) -> PcalResult<Vec<PcalExpr>> {
    exprs.iter().map(|expression| get_substituted_pcal_expr(expression, args, params)).collect()
}

fn format_pcal_expr(expression: &PcalExpr) -> String {
    let tokens: Vec<Vec<String>> = expression
        .tokens
        .iter()
        .map(|line| {
            line.iter()
                .map(|token| {
                    let token = token.borrow();
                    if token.kind == PCAL_TOKEN_STRING {
                        format!("\"\\\"\", \"{}\", \"\\\"\"", token.string)
                    } else if token.string == "\\/" {
                        format!("\"(col{}) \\\\/\"", token.column)
                    } else if token.string.starts_with('\\') {
                        format!("\"\\{}\"", token.string)
                    } else if token.string == "/\\" {
                        format!("\"(col{}) /\\\\\"", token.column)
                    } else {
                        format!("\"{}\"", token.string)
                    }
                })
                .collect()
        })
        .collect();
    let first_token_line = tokens.iter().position(|line| !line.is_empty());
    let text = tokens
        .iter()
        .enumerate()
        .map(|(index, line)| {
            let is_after_token = first_token_line.is_some_and(|first| index > first);
            line.iter()
                .enumerate()
                .map(|(item, token)| if is_after_token || item > 0 { format!(", {token}") } else { token.clone() })
                .collect::<String>()
        })
        .collect::<Vec<_>>()
        .join("\n");
    format!("<< {text} >>")
}

struct PcalFormatter {
    columns: Vec<i64>,
    depth: usize,
    is_old_version: bool,
}

impl PcalFormatter {
    fn indent(&mut self, text: &str) -> String {
        let column = self.columns[self.depth] + get_utf16_length(text);
        if self.columns.len() <= self.depth + 1 {
            self.columns.resize(self.depth + 2, 0);
        }
        self.columns[self.depth + 1] = column;
        self.depth += 1;
        text.to_string()
    }

    fn end_indent(&mut self) -> &'static str {
        self.depth -= 1;
        ""
    }

    fn get_new_line(&self) -> String {
        format!("\n{}", " ".repeat(self.columns[self.depth] as usize))
    }

    fn format_seq<Item>(&mut self, vector: &[Item], format: fn(&mut Self, &Item) -> String) -> String {
        let mut out = self.indent("<<");
        for (index, element) in vector.iter().enumerate() {
            if index > 0 {
                out.push_str(", ");
                out.push_str(&self.get_new_line());
            }
            out.push_str(&format(self, element));
        }
        out.push_str(">>");
        out.push_str(self.end_indent());
        out
    }

    fn format_quoted_seq(&mut self, vector: &PcalNames) -> String {
        let mut out = self.indent("<<");
        let quoted: Vec<String> = vector.borrow().iter().map(|element| format!("\"{element}\"")).collect();
        out.push_str(&quoted.join(", "));
        out.push_str(">>");
        out.push_str(self.end_indent());
        out
    }

    fn format_seq_of_seqs(&mut self, vectors: &[Vec<PcalStmtRef>]) -> String {
        let mut out = self.indent("<< ");
        for (index, vector) in vectors.iter().enumerate() {
            if index > 0 {
                out.push_str(", ");
                out.push_str(&self.get_new_line());
            }
            out.push_str(&self.format_seq(vector, Self::format_stmt));
        }
        out.push_str(" >>");
        out.push_str(self.end_indent());
        out
    }

    fn format_expr(&mut self, expression: &PcalExpr) -> String {
        format_pcal_expr(expression)
    }

    fn format_eq_or_in(is_eq: bool) -> &'static str {
        if is_eq {
            "\"=\""
        } else {
            "\"\\\\in\""
        }
    }

    fn format_algorithm(&mut self, node: &PcalAlgorithm) -> String {
        let mut out = self.indent("");
        match &node.kind {
            PcalAlgorithmKind::Uniprocess { body } => {
                out.push_str("[type     |-> \"uniprocess\", ");
                out.push_str(&self.get_new_line());
                out.push_str(&format!(" name  |-> \"{}\", ", node.name));
                out.push_str(&self.get_new_line());
                out.push_str(&self.indent(" decls  |-> "));
                out.push_str(&self.format_seq(&node.decls, Self::format_var_decl));
                out.push(',');
                out.push_str(self.end_indent());
                out.push_str(&self.get_new_line());
                out.push_str(&self.indent(" defs   |-> "));
                out.push_str(&self.format_expr(&node.defs));
                out.push(',');
                out.push_str(self.end_indent());
                out.push_str(&self.get_new_line());
                out.push_str(&self.indent(" prcds  |-> "));
                out.push_str(&self.format_seq(&node.prcds, Self::format_procedure));
                out.push(',');
                out.push_str(self.end_indent());
                out.push_str(&self.get_new_line());
                out.push_str(&self.indent(" body  |-> "));
                out.push_str(&self.format_seq(body, Self::format_stmt));
            }
            PcalAlgorithmKind::Multiprocess { procs } => {
                out.push_str("[type    |-> \"multiprocess\", ");
                out.push_str(&self.get_new_line());
                out.push_str(&format!(" name  |-> \"{}\", ", node.name));
                out.push_str(&self.get_new_line());
                out.push_str(&self.indent(" decls |-> "));
                out.push_str(&self.format_seq(&node.decls, Self::format_var_decl));
                out.push(',');
                out.push_str(self.end_indent());
                out.push_str(&self.get_new_line());
                out.push_str(&self.indent(" defs  |-> "));
                out.push_str(&self.format_expr(&node.defs));
                out.push(',');
                out.push_str(self.end_indent());
                out.push_str(&self.get_new_line());
                out.push_str(&self.indent(" prcds |-> "));
                out.push_str(&self.format_seq(&node.prcds, Self::format_procedure));
                out.push(',');
                out.push_str(self.end_indent());
                out.push_str(&self.get_new_line());
                out.push_str(&self.indent(" procs |-> "));
                out.push_str(&self.format_seq(procs, Self::format_process));
            }
        }
        out.push(']');
        out.push_str(self.end_indent());
        out.push_str(self.end_indent());
        out
    }

    fn format_procedure(&mut self, node: &PcalProcedure) -> String {
        let mut out = self.indent("");
        out.push_str(&format!("[name   |-> \"{}\", ", node.name));
        out.push_str(&self.get_new_line());
        if !self.is_old_version {
            out.push_str("minusLabels |-> ");
            out.push_str(&self.format_quoted_seq(&node.minus_labels));
            out.push_str(", plusLabels |->");
            out.push_str(&self.format_quoted_seq(&node.plus_labels));
            out.push_str(", proceduresCalled |->");
            out.push_str(&self.format_quoted_seq(&node.procedures_called));
            out.push(',');
            out.push_str(&self.get_new_line());
        }
        out.push_str(&self.indent(" params |-> "));
        out.push_str(&self.format_seq(&node.params, Self::format_pvar_decl));
        out.push(',');
        out.push_str(self.end_indent());
        out.push_str(&self.get_new_line());
        out.push_str(&self.indent(" decls  |-> "));
        out.push_str(&self.format_seq(&node.decls, Self::format_pvar_decl));
        out.push(',');
        out.push_str(self.end_indent());
        out.push_str(&self.get_new_line());
        out.push_str(&self.indent(" body   |-> "));
        out.push_str(&self.format_seq(&node.body, Self::format_stmt));
        out.push(']');
        out.push_str(self.end_indent());
        out.push_str(self.end_indent());
        out
    }

    fn format_process(&mut self, node: &PcalProcess) -> String {
        let mut out = self.indent("");
        if self.is_old_version {
            out.push_str(&format!("[name   |-> \"{}\", ", node.name));
            out.push_str(&self.get_new_line());
        } else {
            out.push_str(&format!("[name   |-> \"{}\",", node.name));
            out.push_str(&self.get_new_line());
            out.push_str(&format!(" fairness |-> \"{}\", minusLabels |-> ", PCAL_FAIRNESS[node.fairness]));
            out.push_str(&self.format_quoted_seq(&node.minus_labels));
            out.push_str(", plusLabels |->");
            out.push_str(&self.format_quoted_seq(&node.plus_labels));
            out.push_str(", proceduresCalled |->");
            out.push_str(&self.format_quoted_seq(&node.procedures_called));
            out.push(',');
            out.push_str(&self.get_new_line());
        }
        out.push_str(&format!(" eqOrIn |-> {},", Self::format_eq_or_in(node.is_eq)));
        out.push_str(&self.get_new_line());
        out.push_str(" id     |-> ");
        out.push_str(&self.format_expr(&node.id));
        out.push(',');
        out.push_str(&self.get_new_line());
        out.push_str(&self.indent(" decls  |-> "));
        out.push_str(&self.format_seq(&node.decls, Self::format_var_decl));
        out.push(',');
        out.push_str(self.end_indent());
        out.push_str(&self.get_new_line());
        out.push_str(&self.indent(" body   |-> "));
        out.push_str(&self.format_seq(&node.body, Self::format_stmt));
        out.push(']');
        out.push_str(self.end_indent());
        out.push_str(self.end_indent());
        out
    }

    fn format_var_decl(&mut self, node: &PcalVarDecl) -> String {
        let mut out = self.indent("");
        out.push_str(&format!(
            "[var |-> \"{}\", eqOrIn |-> {}, val |-> {}]",
            node.var,
            Self::format_eq_or_in(node.is_eq),
            self.format_expr(&node.val)
        ));
        out.push_str(self.end_indent());
        out
    }

    fn format_pvar_decl(&mut self, node: &PcalPVarDecl) -> String {
        let mut out = self.indent("");
        out.push_str(&format!("[var |-> \"{}\", eqOrIn |-> \"=\", val |-> {}]", node.var, self.format_expr(&node.val)));
        out.push_str(self.end_indent());
        out
    }

    fn format_single_assign(&mut self, node: &PcalSingleAssign) -> String {
        let mut out = self.indent("");
        out.push_str("[lhs |-> ");
        out.push_str(&self.format_lhs(&node.lhs));
        out.push(',');
        out.push_str(&self.get_new_line());
        out.push_str(" rhs |-> ");
        out.push_str(&self.format_expr(&node.rhs));
        out.push(']');
        out.push_str(self.end_indent());
        out
    }

    fn format_lhs(&mut self, node: &PcalLhs) -> String {
        format!("[var |-> \"{}\", sub |-> {}]", node.var, self.format_expr(&node.sub))
    }

    fn format_clause(&mut self, node: &PcalClause) -> String {
        let mut out = self.indent("");
        out.push_str(&self.indent("[unlabOr |-> "));
        out.push_str(&self.format_seq(&node.unlab_or, Self::format_stmt));
        out.push(',');
        out.push_str(self.end_indent());
        out.push_str(&self.get_new_line());
        out.push_str(&self.indent(" labOr   |-> "));
        out.push_str(&self.format_seq(&node.lab_or, Self::format_stmt));
        out.push(']');
        out.push_str(self.end_indent());
        out.push_str(&self.get_new_line());
        out.push_str(self.end_indent());
        out
    }

    fn format_stmt(&mut self, node: &PcalStmtRef) -> String {
        let node = node.borrow();
        match &node.kind {
            PcalStmtKind::LabeledStmt { label, stmts } => {
                let mut out = self.indent("");
                out.push_str(&format!("[label |-> \"{label}\","));
                out.push_str(&self.get_new_line());
                out.push_str(&self.indent(" stmts |-> "));
                out.push_str(&self.format_seq(stmts, Self::format_stmt));
                out.push(']');
                out.push_str(self.end_indent());
                out.push_str(self.end_indent());
                out
            }
            PcalStmtKind::While { test, unlab_do, lab_do } => {
                let mut out = self.indent("");
                out.push_str("[type    |-> \"while\", ");
                out.push_str(&self.get_new_line());
                out.push_str(" test    |-> ");
                out.push_str(&self.format_expr(test));
                out.push(',');
                out.push_str(&self.get_new_line());
                out.push_str(&self.indent(" labDo   |-> "));
                out.push_str(&self.format_seq(lab_do, Self::format_stmt));
                out.push(',');
                out.push_str(self.end_indent());
                out.push_str(&self.get_new_line());
                out.push_str(&self.indent(" unlabDo |-> "));
                out.push_str(&self.format_seq(unlab_do, Self::format_stmt));
                out.push(']');
                out.push_str(self.end_indent());
                out.push_str(self.end_indent());
                out
            }
            PcalStmtKind::Assign { ass } => {
                let mut out = self.indent("");
                out.push_str("[type |-> \"assignment\",");
                out.push_str(&self.get_new_line());
                out.push_str(&self.indent(" ass  |-> "));
                out.push_str(&self.format_seq(ass, Self::format_single_assign));
                out.push(']');
                out.push_str(self.end_indent());
                out.push_str(self.end_indent());
                out
            }
            PcalStmtKind::If { test, then_stmts, else_stmts } => {
                let mut out = self.indent("");
                out.push_str("[type    |-> \"if\", ");
                out.push_str(&self.get_new_line());
                out.push_str(" test    |-> ");
                out.push_str(&self.format_expr(test));
                out.push(',');
                out.push_str(&self.get_new_line());
                out.push_str(&self.indent(" then |-> "));
                out.push_str(&self.format_seq(then_stmts, Self::format_stmt));
                out.push(',');
                out.push_str(self.end_indent());
                out.push_str(&self.get_new_line());
                out.push_str(&self.indent(" else |-> "));
                out.push_str(&self.format_seq(else_stmts, Self::format_stmt));
                out.push(']');
                out.push_str(self.end_indent());
                out.push_str(self.end_indent());
                out
            }
            PcalStmtKind::Either { ors } => {
                let mut out = self.indent("");
                out.push_str("[type |-> \"either\", ");
                out.push_str(&self.get_new_line());
                out.push_str(&self.indent(" ors  |-> "));
                out.push_str(&self.format_seq_of_seqs(ors));
                out.push(']');
                out.push_str(self.end_indent());
                out.push_str(self.end_indent());
                out
            }
            PcalStmtKind::With { var, is_eq, exp, do_stmts } => {
                let mut out = self.indent("");
                out.push_str("[type   |-> \"with\", ");
                out.push_str(&self.get_new_line());
                out.push_str(&format!(" var    |-> \"{var}\","));
                out.push_str(&self.get_new_line());
                out.push_str(&format!(" eqOrIn |-> {},", Self::format_eq_or_in(*is_eq)));
                out.push_str(&self.get_new_line());
                out.push_str(" exp    |-> ");
                out.push_str(&self.format_expr(exp));
                out.push(',');
                out.push_str(&self.get_new_line());
                out.push_str(&self.indent(" do     |-> "));
                out.push_str(&self.format_seq(do_stmts, Self::format_stmt));
                out.push(']');
                out.push_str(self.end_indent());
                out.push_str(self.end_indent());
                out
            }
            PcalStmtKind::When { exp } | PcalStmtKind::PrintS { exp } | PcalStmtKind::Assert { exp } => {
                let type_name = match &node.kind {
                    PcalStmtKind::When { .. } => "when",
                    PcalStmtKind::PrintS { .. } => "print",
                    _ => "assert",
                };
                let mut out = self.indent("");
                out.push_str(&format!("[type |-> \"{type_name}\", "));
                out.push_str(&self.get_new_line());
                out.push_str(" exp |-> ");
                out.push_str(&self.format_expr(exp));
                out.push(']');
                out.push_str(self.end_indent());
                out
            }
            PcalStmtKind::Skip => "[type |-> \"skip\"]".to_string(),
            PcalStmtKind::LabelIf { test, unlab_then, lab_then, unlab_else, lab_else } => {
                let mut out = self.indent("");
                out.push_str("[type      |-> \"labelIf\",");
                out.push_str(&self.get_new_line());
                out.push_str(" test      |-> ");
                out.push_str(&self.format_expr(test));
                out.push(',');
                out.push_str(&self.get_new_line());
                out.push_str(&self.indent(" unlabThen |-> "));
                out.push_str(&self.format_seq(unlab_then, Self::format_stmt));
                out.push(',');
                out.push_str(self.end_indent());
                out.push_str(&self.get_new_line());
                out.push_str(&self.indent(" labThen   |-> "));
                out.push_str(&self.format_seq(lab_then, Self::format_stmt));
                out.push(',');
                out.push_str(self.end_indent());
                out.push_str(&self.get_new_line());
                out.push_str(&self.indent(" unlabElse |-> "));
                out.push_str(&self.format_seq(unlab_else, Self::format_stmt));
                out.push(',');
                out.push_str(self.end_indent());
                out.push_str(&self.get_new_line());
                out.push_str(&self.indent(" labElse   |-> "));
                out.push_str(&self.format_seq(lab_else, Self::format_stmt));
                out.push(']');
                out.push_str(self.end_indent());
                out.push_str(&self.get_new_line());
                out.push_str(self.end_indent());
                out
            }
            PcalStmtKind::LabelEither { clauses } => {
                let mut out = self.indent("");
                out.push_str("[type    |-> \"labelEither\",");
                out.push_str(&self.get_new_line());
                out.push_str(&self.indent(" clauses |-> "));
                out.push_str(&self.format_seq(clauses, Self::format_clause));
                out.push(']');
                out.push_str(self.end_indent());
                out.push_str(&self.get_new_line());
                out.push_str(self.end_indent());
                out
            }
            PcalStmtKind::Call { return_to, to, args } => {
                let mut out = self.indent("");
                out.push_str("[type     |-> \"call\",");
                out.push_str(&self.get_new_line());
                out.push_str(&format!(" returnTo |-> \"{return_to}\","));
                out.push_str(&self.get_new_line());
                out.push_str(&format!(" to       |-> \"{to}\","));
                out.push_str(&self.get_new_line());
                out.push_str(&self.indent(" args     |-> "));
                out.push_str(&self.format_seq(args, Self::format_expr));
                out.push(']');
                out.push_str(self.end_indent());
                out.push_str(self.end_indent());
                out
            }
            PcalStmtKind::Return { from } => {
                format!("[type |-> \"return\", from |-> \"{}\"]", from.as_deref().unwrap_or("null"))
            }
            PcalStmtKind::CallReturn { from, to, args } => {
                let mut out = self.indent("");
                out.push_str("[type     |-> \"callReturn\",");
                out.push_str(&self.get_new_line());
                out.push_str(&format!(" from     |-> \"{}\",", from.as_deref().unwrap_or("null")));
                out.push_str(&self.get_new_line());
                out.push_str(&format!(" to       |-> \"{to}\","));
                out.push_str(&self.get_new_line());
                out.push_str(&self.indent("args     |-> "));
                out.push_str(&self.format_seq(args, Self::format_expr));
                out.push(']');
                out.push_str(&self.get_new_line());
                out.push_str(self.end_indent());
                out.push_str(self.end_indent());
                out
            }
            PcalStmtKind::CallGoto { after, to, args } => {
                let mut out = self.indent("");
                out.push_str("[type     |-> \"callGoto\",");
                out.push_str(&self.get_new_line());
                out.push_str(&format!(" after    |-> \"{after}\","));
                out.push_str(&self.get_new_line());
                out.push_str(&format!(" to       |-> \"{to}\","));
                out.push_str(&self.get_new_line());
                out.push_str(&self.indent("args     |-> "));
                out.push_str(&self.format_seq(args, Self::format_expr));
                out.push(']');
                out.push_str(&self.get_new_line());
                out.push_str(self.end_indent());
                out.push_str(self.end_indent());
                out
            }
            PcalStmtKind::Goto { to } => format!("[type |-> \"goto\",  to |-> \"{to}\"]"),
            PcalStmtKind::MacroCall { name, args } => {
                let mut out = self.indent("");
                out.push_str("[type |-> \"macrocall\",");
                out.push_str(&self.get_new_line());
                out.push_str(&format!(" name |-> \"{name}\","));
                out.push_str(&self.get_new_line());
                out.push_str(&self.indent(" args     |-> "));
                out.push_str(&self.format_seq(args, Self::format_expr));
                out.push(']');
                out.push_str(self.end_indent());
                out.push_str(self.end_indent());
                out
            }
        }
    }
}

pub(super) fn format_pcal_algorithm(node: &PcalAlgorithm, input_version_number: i64) -> String {
    let mut formatter = PcalFormatter { columns: vec![0], depth: 0, is_old_version: input_version_number < 1500 };
    formatter.format_algorithm(node)
}
