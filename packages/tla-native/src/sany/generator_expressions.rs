use crate::ast::{Bound, BoundPattern, ExceptPathStep, Expression, ExpressionKind, Junction, Quantifier};
use crate::js::format_number;
use crate::lexer::TokenKind;
use crate::sany::generation::{
    add_op_def, apply_builtin, create_absent_node, create_formal_param, create_null_node, create_op_arg, create_string,
    format_location_of, get_builtin, get_location, new_op_def, pop_labels, push_label_scope, resolve_symbol,
    GenResult, Generation, GenerationError, LabelGoal, OpApplBinding,
};
use crate::sany::generator_def_entries::get_operand_span;
use crate::sany::generator_let::generate_let;
use crate::sany::nodes::{
    get_symbol_arity, DefKind, Location, NodeId, NodeKind, NodeSet, NullKind,
};
use crate::sany::numbers::{get_decimal_digits, is_long, parse_big_integer};
use crate::sany::selectors::{get_selector_items, is_general_id, selector_to_node, SelectorItem, SelectorOp};
use crate::sany::source::{
    find_name_tokens, find_token, get_argument_span, get_expression_span, get_matching_index,
    get_parenthesized_span, get_pre_comments, get_range_span, get_span_location, get_token_index,
    get_token_location, get_token_source, is_token, SourceFile, TokenSpan,
};
use crate::sany::synonyms::resolve_synonym;

fn is_identifier(name: &str) -> bool {
    !name.is_empty() && name.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
}

fn is_selector(name: &str) -> bool {
    name != "!!" && name.contains('!')
}

pub struct BoundSymbols {
    pub bounded: Vec<Vec<NodeId>>,
    pub tuple_ors: Vec<bool>,
    pub ranges: Vec<NodeId>,
}

impl BoundSymbols {
    pub fn get_flat(&self) -> Vec<NodeId> {
        self.bounded.iter().flatten().copied().collect()
    }

    pub fn into_binding(self, unbounded: Option<Vec<NodeId>>) -> OpApplBinding {
        OpApplBinding {
            unbounded,
            bounded: Some(self.bounded),
            tuple_ors: Some(self.tuple_ors),
            ranges: Some(self.ranges),
        }
    }
}

fn get_numeral_digits(text: &str) -> String {
    match text.strip_prefix('\\') {
        None => parse_big_integer(text, 10),
        Some(rest) => {
            let (radix, digits) = match rest.as_bytes()[0] {
                b'b' | b'B' => (2, &rest[1..]),
                b'o' | b'O' => (8, &rest[1..]),
                b'h' | b'H' => (16, &rest[1..]),
                _ => (10, rest),
            };
            parse_big_integer(digits, radix)
        }
    }
}

pub fn get_kind_name(expression: &Expression<'_>) -> &'static str {
    match &expression.kind {
        ExpressionKind::Number { .. } => "Number",
        ExpressionKind::Decimal { .. } => "Decimal",
        ExpressionKind::String { .. } => "String",
        ExpressionKind::Identifier { .. } => "Identifier",
        ExpressionKind::Apply { .. } => "Apply",
        ExpressionKind::OperatorReference { .. } => "OperatorReference",
        ExpressionKind::Lambda { .. } => "Lambda",
        ExpressionKind::Junction { junction: Junction::And, .. } => "And",
        ExpressionKind::Junction { junction: Junction::Or, .. } => "Or",
        ExpressionKind::Prime(_) => "Prime",
        ExpressionKind::Unchanged(_) => "Unchanged",
        ExpressionKind::Enabled(_) => "Enabled",
        ExpressionKind::Always(_) => "Always",
        ExpressionKind::Eventually(_) => "Eventually",
        ExpressionKind::If { .. } => "If",
        ExpressionKind::Case { .. } => "Case",
        ExpressionKind::Let { .. } => "Let",
        ExpressionKind::Quantified { quantifier: Quantifier::Forall, .. } => "Forall",
        ExpressionKind::Quantified { quantifier: Quantifier::Exists, .. } => "Exists",
        ExpressionKind::UnboundedQuantifier { .. } => "UnboundedQuantifier",
        ExpressionKind::Choose { .. } => "Choose",
        ExpressionKind::SetEnumeration { .. } => "SetEnumeration",
        ExpressionKind::SetFilter { .. } => "SetFilter",
        ExpressionKind::SetMap { .. } => "SetMap",
        ExpressionKind::Tuple { .. } => "Tuple",
        ExpressionKind::FunctionConstruction { .. } => "FunctionConstruction",
        ExpressionKind::FunctionSet { .. } => "FunctionSet",
        ExpressionKind::Record { is_set: false, .. } => "Record",
        ExpressionKind::Record { is_set: true, .. } => "RecordSet",
        ExpressionKind::Except { .. } => "Except",
        ExpressionKind::ExceptAt => "ExceptAt",
        ExpressionKind::FunctionApplication { .. } => "FunctionApplication",
        ExpressionKind::Bracket { .. } => "Bracket",
        ExpressionKind::FieldAccess { .. } => "FieldAccess",
        ExpressionKind::Product { .. } => "Product",
        ExpressionKind::Action { is_angle: false, .. } => "BoxAction",
        ExpressionKind::Action { is_angle: true, .. } => "AngleAction",
        ExpressionKind::Fairness { is_strong: false, .. } => "WeakFairness",
        ExpressionKind::Fairness { is_strong: true, .. } => "StrongFairness",
        ExpressionKind::Label { .. } => "Label",
        ExpressionKind::Subexpression { .. } => "Subexpression",
    }
}

fn is_operator_argument(argument: &Expression<'static>) -> bool {
    let is_general = matches!(argument.kind, ExpressionKind::Apply { .. })
        && get_selector_items(argument).is_some_and(|items| is_general_id(&items));
    matches!(
        argument.kind,
        ExpressionKind::Identifier { .. }
            | ExpressionKind::Subexpression { .. }
            | ExpressionKind::OperatorReference { .. }
            | ExpressionKind::Lambda { .. }
    ) || is_general
}

fn locate_selector_items<'e>(
    file: &SourceFile<'_, 'static>,
    items: Vec<SelectorItem<'e>>,
    span: TokenSpan,
) -> Vec<SelectorItem<'e>> {
    let mut cursor = span.start;
    items
        .into_iter()
        .map(|item| {
            let text = match item.op {
                SelectorOp::Name => item.name.to_string(),
                SelectorOp::Null => "(".to_string(),
                SelectorOp::Number(value) => format_number(value),
                SelectorOp::Open => "<<".to_string(),
                SelectorOp::Close => ">>".to_string(),
                SelectorOp::Colon => ":".to_string(),
                SelectorOp::At => "@".to_string(),
            };
            let index = find_token(file, cursor, span.end, &text);
            if index == -1 {
                return item;
            }
            if item.op == SelectorOp::Null {
                let close = get_matching_index(file, index);
                cursor = close + 1;
                return SelectorItem {
                    location: Some(get_span_location(file, TokenSpan { start: index, end: close })),
                    ..item
                };
            }
            cursor = index + 1;
            let location = get_token_location(file, index);
            if item.args.is_none() || !is_token(file, index + 1, "(") {
                return SelectorItem { location: Some(location), ..item };
            }
            let close = get_matching_index(file, index + 1);
            cursor = close + 1;
            SelectorItem {
                location: Some(location),
                args_location: Some(get_span_location(file, TokenSpan { start: index + 1, end: close })),
                ..item
            }
        })
        .collect()
}

pub fn generate_selector(
    generation: &mut Generation<'_>,
    expression: &Expression<'static>,
    expected_arity: i32,
    is_fact: bool,
    is_def: bool,
    location: Option<Location>,
) -> GenResult<NodeId> {
    let file = generation.file;
    let location = location.unwrap_or_else(|| get_location(file, expression));
    let Some(items) = get_selector_items(expression) else {
        return Err(GenerationError::Syntax(format!("Expected a name, found {}", get_kind_name(expression))));
    };
    let items = locate_selector_items(file, items, get_expression_span(file, expression));
    selector_to_node(generation, items, expected_arity, is_fact, is_def, location)
}

fn generate_selector_expression(generation: &mut Generation<'_>, expression: &Expression<'static>) -> GenResult<NodeId> {
    let node = generate_selector(generation, expression, 0, false, false, None)?;
    if !matches!(generation.arena.node(node).kind, NodeKind::OpAppl(_)) {
        return Err(GenerationError::Syntax("Expected an expression".to_string()));
    }
    Ok(node)
}

fn check_recursion(generation: &mut Generation<'_>, node: NodeId) {
    let Some(application) = generation.arena.node(node).appl() else {
        return;
    };
    let name = generation.node_name(application.operator);
    let recursive = generation.state.functions.iter().rev().find(|entry| entry.0 == name).map(|entry| entry.1);
    if let Some(recursive) = recursive {
        let operator = get_builtin(generation, "$RecursiveFcnSpec");
        generation.arena.node_mut(recursive).appl_mut().expect("an application").operator = operator;
    }
}

fn is_name_pattern(pattern: &BoundPattern<'_>) -> bool {
    matches!(pattern, BoundPattern::Name { .. })
}

fn get_bound_groups<'b>(bounds: &'b [Bound<'static>]) -> Vec<Vec<&'b Bound<'static>>> {
    let mut groups: Vec<Vec<&Bound<'static>>> = vec![];
    for bound in bounds {
        let is_same_group = groups.last().is_some_and(|last| {
            bound.shares_set && is_name_pattern(&bound.pattern) && is_name_pattern(&last[0].pattern)
        });
        match groups.last_mut() {
            Some(last) if is_same_group => last.push(bound),
            _ => groups.push(vec![bound]),
        }
    }
    groups
}

fn get_pattern_names<'b>(pattern: &'b BoundPattern<'static>) -> Vec<&'b str> {
    match pattern {
        BoundPattern::Name { name, .. } => vec![name],
        BoundPattern::Tuple { names, .. } => names.to_vec(),
    }
}

pub fn generate_bounds(
    generation: &mut Generation<'_>,
    bounds: &[Bound<'static>],
    search_start: isize,
) -> GenResult<BoundSymbols> {
    let mut ranges = vec![];
    for group in get_bound_groups(bounds) {
        ranges.push(generate_expression(generation, &group[0].set)?);
    }
    generate_bounds_with_ranges(generation, bounds, search_start, ranges)
}

pub fn generate_with_params(
    generation: &mut Generation<'_>,
    params: Vec<NodeId>,
    expression: &Expression<'static>,
) -> GenResult<NodeId> {
    let scope = generation.state.label_scopes.len().checked_sub(1);
    if let Some(scope) = scope {
        generation.state.label_scopes[scope].params.push(params);
    }
    let node = generate_expression(generation, expression)?;
    if let Some(scope) = scope {
        generation.state.label_scopes[scope].params.pop();
    }
    Ok(node)
}

pub fn with_context<Result>(
    generation: &mut Generation<'_>,
    generate: impl FnOnce(&mut Generation<'_>) -> GenResult<Result>,
) -> GenResult<Result> {
    let context = generation.arena.new_context();
    with_existing_context(generation, context, generate)
}

pub fn with_existing_context<Result>(
    generation: &mut Generation<'_>,
    context: crate::sany::nodes::ContextId,
    generate: impl FnOnce(&mut Generation<'_>) -> GenResult<Result>,
) -> GenResult<Result> {
    generation.state.contexts.push(context);
    let result = generate(generation)?;
    generation.state.contexts.pop();
    Ok(result)
}

fn generate_bound_application(
    generation: &mut Generation<'_>,
    name: &str,
    bounds: &[Bound<'static>],
    search_start: isize,
    body: &Expression<'static>,
    location: Location,
) -> GenResult<NodeId> {
    with_context(generation, |generation| {
        let symbols = generate_bounds(generation, bounds, search_start)?;
        let operand = generate_with_params(generation, symbols.get_flat(), body)?;
        Ok(apply_builtin(generation, name, vec![Some(operand)], location, symbols.into_binding(None)))
    })
}

fn generate_lambda(generation: &mut Generation<'_>, expression: &Expression<'static>) -> GenResult<NodeId> {
    let ExpressionKind::Lambda { params: names, body, .. } = &expression.kind else {
        unreachable!("a LAMBDA expression");
    };
    let file = generation.file;
    let span = get_expression_span(file, expression);
    let name_indexes = find_name_tokens(file, span.start, span.end, names);
    with_context(generation, |generation| {
        let params: Vec<NodeId> = names
            .iter()
            .enumerate()
            .map(|(index, name)| {
                create_formal_param(
                    generation,
                    name.to_string(),
                    0,
                    Some(get_token_location(file, name_indexes[index])),
                    true,
                )
            })
            .collect();
        let body = generate_with_params(generation, params.clone(), body)?;
        let mut definition = new_op_def(generation, "LAMBDA".to_string(), get_span_location(file, span), Some(params));
        definition.body = Some(body);
        definition.pre_comments = get_pre_comments(file, span.start);
        Ok(add_op_def(generation, definition))
    })
}

fn get_operator_argument_name(file: &SourceFile<'_, 'static>, argument: &Expression<'static>) -> String {
    match &argument.kind {
        ExpressionKind::OperatorReference { operator, .. } => operator.to_string(),
        ExpressionKind::Lambda { body, .. } if matches!(body.kind, ExpressionKind::Apply { .. }) => {
            let ExpressionKind::Apply { operator, .. } = &body.kind else { unreachable!() };
            operator.to_string()
        }
        _ => file.token(get_token_index(file, argument.location.line, argument.location.column)).text.to_string(),
    }
}

fn resolve_operator_argument(
    generation: &mut Generation<'_>,
    argument: &Expression<'static>,
    location: Location,
) -> NodeId {
    let name = get_operator_argument_name(generation.file, argument);
    if let Some(symbol) = resolve_symbol(generation, &resolve_synonym(&name)) {
        return create_op_arg(generation, symbol, location);
    }
    generation.add_error_at(location, format!("Could not find declaration or definition of symbol '{name}'."));
    create_null_node(generation)
}

fn is_unnamed_lambda(argument: &Expression<'static>) -> bool {
    matches!(argument.kind, ExpressionKind::Lambda { operator: None, .. }) && argument.location.range.is_some()
}

pub fn generate_operator_argument(
    generation: &mut Generation<'_>,
    argument: &Expression<'static>,
    target: NodeId,
) -> GenResult<NodeId> {
    let file = generation.file;
    let span = get_expression_span(file, argument);
    let parenthesized_span = get_parenthesized_span(file, span);
    let location = get_span_location(file, parenthesized_span);
    let is_parenthesized = parenthesized_span != span;
    if matches!(argument.kind, ExpressionKind::Lambda { .. }) && !is_parenthesized {
        if is_unnamed_lambda(argument) {
            let lambda = generate_lambda(generation, argument)?;
            return Ok(create_op_arg(generation, lambda, location));
        }
        return Ok(resolve_operator_argument(generation, argument, location));
    }
    let (target_name, target_arity) = match &generation.arena.node(target).kind {
        NodeKind::OpDecl { name, arity, .. } => (name.clone(), *arity),
        _ => unreachable!("a declaration"),
    };
    if is_parenthesized || !is_operator_argument(argument) {
        generation.add_error_at(
            location,
            format!(
                "Arity {target_arity} operator (not an expression) is expected \nto substitute for CONSTANT '{target_name}'."
            ),
        );
        return Ok(create_null_node(generation));
    }
    if matches!(argument.kind, ExpressionKind::OperatorReference { .. }) {
        return Ok(resolve_operator_argument(generation, argument, location));
    }
    let node = generate_selector(generation, argument, target_arity, false, false, None)?;
    let node_ref = generation.arena.node(node);
    let is_operator = matches!(node_ref.kind, NodeKind::OpArg { .. })
        || node_ref.appl().is_some_and(|application| application.null_kind != NullKind::None);
    if is_operator {
        return Ok(node);
    }
    Err(GenerationError::Syntax(format!(
        "Expected an operator argument at line {}, column {}",
        location.begin_line, location.begin_column
    )))
}

pub fn generate_argument(
    generation: &mut Generation<'_>,
    operator: NodeId,
    index: i32,
    argument: &Expression<'static>,
    operator_location: Location,
) -> GenResult<NodeId> {
    let operator_node = generation.arena.node(operator);
    let params = operator_node
        .op_def()
        .filter(|definition| {
            definition.def_kind == DefKind::UserDefined || definition.def_kind == DefKind::ModuleInstance
        })
        .map(|definition| definition.params.clone().unwrap_or_default());
    if params.as_ref().is_some_and(|params| params.len() <= index as usize) {
        return Ok(create_null_node(generation));
    }
    let expected_arity = params
        .as_ref()
        .and_then(|params| params.get(index as usize))
        .map_or(0, |param| get_symbol_arity(generation.arena.node(*param)));
    if expected_arity == 0 {
        return generate_expression(generation, argument);
    }
    let operator_name = generation.node_name(operator).to_string();
    let file = generation.file;
    let span = get_expression_span(file, argument);
    let location = get_span_location(file, span);
    let position = format!("{} (counting from 1)", index + 1);
    let argument_span = get_argument_span(file, span);
    if argument_span != span || !is_operator_argument(argument) {
        generation.add_error_at(
            get_span_location(file, argument_span),
            format!(
                "An expression appears as argument number {position} to operator '{operator_name}', in a position an operator is required."
            ),
        );
        return Ok(create_null_node(generation));
    }
    if matches!(
        argument.kind,
        ExpressionKind::Identifier { .. } | ExpressionKind::Subexpression { .. } | ExpressionKind::Apply { .. }
    ) {
        let node = generate_selector(generation, argument, expected_arity, false, false, None)?;
        if matches!(generation.arena.node(node).kind, NodeKind::OpArg { .. } | NodeKind::OpAppl(_)) {
            return Ok(node);
        }
        return Err(GenerationError::Syntax(format!(
            "Expected an operator argument at {}",
            crate::sany::nodes::format_location(Some(&location))
        )));
    }
    if is_unnamed_lambda(argument) {
        let lambda = generate_lambda(generation, argument)?;
        let arity = get_symbol_arity(generation.arena.node(lambda));
        if arity == expected_arity {
            return Ok(create_op_arg(generation, lambda, location));
        }
        generation.add_error_at(
            operator_location,
            format!(
                "Lambda expression with arity {arity} used as argument {} of operator `{operator_name}', \nbut an operator of arity {expected_arity} is required.",
                index + 1
            ),
        );
        return Ok(create_null_node(generation));
    }
    let name = get_operator_argument_name(file, argument);
    let Some(symbol) = resolve_symbol(generation, &resolve_synonym(&name)) else {
        generation.add_error_at(location, format!("Could not find declaration or definition of symbol '{name}'."));
        return Ok(create_null_node(generation));
    };
    let arity = get_symbol_arity(generation.arena.node(symbol));
    if arity == expected_arity {
        return Ok(create_op_arg(generation, symbol, location));
    }
    let symbol_name = generation.node_name(symbol).to_string();
    let operator_location_text = format_location_of(&generation.arena, operator);
    generation.add_error_at(
        operator_location,
        format!(
            "Operator with incorrect arity passed as argument. \nOperator '{symbol_name}' of arity {arity} is argument number {position} to operator `{operator_location_text}', \nbut an operator of arity {expected_arity} was expected."
        ),
    );
    Ok(create_null_node(generation))
}

fn generate_junction(generation: &mut Generation<'_>, expression: &Expression<'static>) -> GenResult<NodeId> {
    let ExpressionKind::Junction { junction, operands, is_bulleted, .. } = &expression.kind else {
        unreachable!("a junction");
    };
    let file = generation.file;
    let location = get_location(file, expression);
    if *is_bulleted {
        let mut nodes = Vec::with_capacity(operands.len());
        for operand in operands {
            nodes.push(Some(generate_expression(generation, operand)?));
        }
        let name = if *junction == Junction::And { "$ConjList" } else { "$DisjList" };
        return Ok(apply_builtin(generation, name, nodes, location, OpApplBinding::default()));
    }
    let span = get_expression_span(file, expression);
    let name = if *junction == Junction::And { "\\land" } else { "\\lor" };
    let rest = &operands[1..];
    let mut left = generate_expression(generation, &operands[0])?;
    for (index, operand) in rest.iter().enumerate() {
        let operand_span = get_operand_span(file, operand);
        let end = if index == rest.len() - 1 { span.end } else { operand_span.end };
        let right = generate_expression(generation, operand)?;
        left = apply_builtin(
            generation,
            name,
            vec![Some(left), Some(right)],
            get_span_location(file, TokenSpan { start: span.start, end }),
            OpApplBinding::default(),
        );
    }
    Ok(left)
}

fn find_token_before(file: &SourceFile<'_, '_>, index: isize, text: &str) -> isize {
    let mut current = index;
    while current >= 0 {
        if is_token(file, current, text) {
            return current;
        }
        current -= 1;
    }
    index
}

fn generate_case(generation: &mut Generation<'_>, expression: &Expression<'static>) -> GenResult<NodeId> {
    let ExpressionKind::Case { arms, other, .. } = &expression.kind else {
        unreachable!("a CASE expression");
    };
    let file = generation.file;
    let span = get_expression_span(file, expression);
    let mut pairs = Vec::with_capacity(arms.len() + 1);
    for (index, arm) in arms.iter().enumerate() {
        let condition = get_operand_span(file, &arm.condition);
        let is_last = index == arms.len() - 1 && other.is_none();
        let body = get_operand_span(file, &arm.body);
        let condition_node = generate_expression(generation, &arm.condition)?;
        let body_node = generate_expression(generation, &arm.body)?;
        pairs.push(Some(apply_builtin(
            generation,
            "$Pair",
            vec![Some(condition_node), Some(body_node)],
            get_span_location(file, TokenSpan { start: condition.start, end: if is_last { span.end } else { body.end } }),
            OpApplBinding::default(),
        )));
    }
    if let Some(other) = other {
        let body = get_operand_span(file, other);
        let other_index = find_token_before(file, body.start, "OTHER");
        let other_node = generate_expression(generation, other)?;
        pairs.push(Some(apply_builtin(
            generation,
            "$Pair",
            vec![None, Some(other_node)],
            get_span_location(file, TokenSpan { start: other_index, end: span.end }),
            OpApplBinding::default(),
        )));
    }
    Ok(apply_builtin(generation, "$Case", pairs, get_span_location(file, span), OpApplBinding::default()))
}

fn push_operand(generation: &mut Generation<'_>, application: NodeId, operand: NodeId) {
    generation.arena.node_mut(application).appl_mut().expect("an application").operands.push(Some(operand));
}

fn generate_except(generation: &mut Generation<'_>, expression: &Expression<'static>) -> GenResult<NodeId> {
    let ExpressionKind::Except { function, updates } = &expression.kind else {
        unreachable!("an EXCEPT expression");
    };
    let file = generation.file;
    let span = get_expression_span(file, expression);
    let location = get_span_location(file, span);
    let function_node = generate_expression(generation, function)?;
    let except_node = apply_builtin(generation, "$Except", vec![Some(function_node)], location, OpApplBinding::default());
    let function_span = get_expression_span(file, function);
    let mut cursor = find_token(file, function_span.end + 1, span.end, "EXCEPT") + 1;
    for update in updates {
        let bang = find_token(file, cursor, span.end, "!");
        let value_span = get_operand_span(file, &update.value);
        let spec_location = get_span_location(file, TokenSpan { start: bang, end: value_span.end });
        let mut path_cursor = bang + 1;
        let mut components = Vec::with_capacity(update.path.len());
        for step in &update.path {
            let component = match step {
                ExceptPathStep::Field { name } => {
                    let name_index = find_name_or_keyword(file, path_cursor, name);
                    path_cursor = name_index + 1;
                    create_string(generation, name.to_string(), get_token_location(file, name_index))
                }
                ExceptPathStep::Index { args, tuple_range } => {
                    let open = find_token(file, path_cursor, span.end, "[");
                    path_cursor = get_matching_index(file, open) + 1;
                    if args.len() == 1 {
                        generate_expression(generation, &args[0])?
                    } else {
                        let mut elements = Vec::with_capacity(args.len());
                        for argument in args {
                            elements.push(Some(generate_expression(generation, argument)?));
                        }
                        apply_builtin(
                            generation,
                            "$Tuple",
                            elements,
                            get_span_location(file, get_range_span(file, *tuple_range)),
                            OpApplBinding::default(),
                        )
                    }
                }
            };
            components.push(Some(component));
        }
        let sequence = apply_builtin(generation, "$Seq", components, spec_location, OpApplBinding::default());
        let pair = apply_builtin(generation, "$Pair", vec![Some(sequence)], spec_location, OpApplBinding::default());
        generation.state.except_spec_stack.push(pair);
        generation.state.except_stack.push(except_node);
        let value = generate_expression(generation, &update.value)?;
        push_operand(generation, pair, value);
        generation.state.except_spec_stack.pop();
        generation.state.except_stack.pop();
        push_operand(generation, except_node, pair);
        cursor = value_span.end + 1;
    }
    Ok(except_node)
}

pub fn find_name_or_keyword(file: &SourceFile<'_, '_>, start: isize, name: &str) -> isize {
    let mut index = start.max(0);
    while (index as usize) < file.tokens.len() {
        let token = file.tokens[index as usize];
        if token.text == name && token.kind != TokenKind::String {
            return index;
        }
        index += 1;
    }
    start
}

fn generate_record_fields(
    generation: &mut Generation<'_>,
    operator: &str,
    expression: &Expression<'static>,
) -> GenResult<NodeId> {
    let ExpressionKind::Record { fields, .. } = &expression.kind else {
        unreachable!("a record expression");
    };
    let file = generation.file;
    let span = get_expression_span(file, expression);
    let mut cursor = span.start + 1;
    let mut pairs = Vec::with_capacity(fields.len());
    for (field_index, field) in fields.iter().enumerate() {
        let name_index = find_name_or_keyword(file, cursor, field.name);
        let value_span = get_operand_span(file, &field.value);
        cursor = value_span.end + 1;
        if fields[..field_index].iter().any(|other| other.name == field.name) {
            generation.add_error_at(get_token_location(file, name_index), "Non-unique fields in constructor.".to_string());
        }
        let name = create_string(generation, field.name.to_string(), get_token_location(file, name_index));
        let value = generate_expression(generation, &field.value)?;
        pairs.push(Some(apply_builtin(
            generation,
            "$Pair",
            vec![Some(name), Some(value)],
            get_span_location(file, TokenSpan { start: name_index, end: value_span.end }),
            OpApplBinding::default(),
        )));
    }
    let record = apply_builtin(generation, operator, pairs, get_span_location(file, span), OpApplBinding::default());
    let module = generation.state.current_module;
    generation.arena.node_mut(module).module_mut().expect("a module").records.push(record);
    Ok(record)
}

fn generate_choose(generation: &mut Generation<'_>, expression: &Expression<'static>) -> GenResult<NodeId> {
    let ExpressionKind::Choose { pattern, set, body } = &expression.kind else {
        unreachable!("a CHOOSE expression");
    };
    let file = generation.file;
    let span = get_expression_span(file, expression);
    let location = get_span_location(file, span);
    with_context(generation, |generation| {
        let names = get_pattern_names(pattern);
        let is_name = is_name_pattern(pattern);
        let Some(set) = set else {
            let indexes = find_name_tokens(file, span.start, span.end, &names);
            let params: Vec<NodeId> = names
                .iter()
                .enumerate()
                .map(|(index, name)| {
                    let token = if is_name { span.start } else { indexes[index] };
                    create_formal_param(generation, name.to_string(), 0, Some(get_token_location(file, token)), true)
                })
                .collect();
            let body = generate_with_params(generation, params.clone(), body)?;
            return Ok(apply_builtin(
                generation,
                "$UnboundedChoose",
                vec![Some(body)],
                location,
                OpApplBinding { unbounded: Some(params), ..OpApplBinding::default() },
            ));
        };
        let range = generate_expression(generation, set)?;
        let set_span = get_expression_span(file, set);
        let indexes = find_name_tokens(file, span.start, set_span.start, &names);
        let params: Vec<NodeId> = names
            .iter()
            .enumerate()
            .map(|(index, name)| {
                create_formal_param(generation, name.to_string(), 0, Some(get_token_location(file, indexes[index])), true)
            })
            .collect();
        let body = generate_with_params(generation, params.clone(), body)?;
        Ok(apply_builtin(
            generation,
            "$BoundedChoose",
            vec![Some(body)],
            location,
            OpApplBinding {
                unbounded: None,
                bounded: Some(vec![params]),
                tuple_ors: Some(vec![!is_name]),
                ranges: Some(vec![range]),
            },
        ))
    })
}

struct UnresolvedOperator {
    index: isize,
    name: String,
    fixity: &'static str,
}

fn get_unresolved_operator(generation: &Generation<'_>, expression: &Expression<'static>) -> Option<UnresolvedOperator> {
    let ExpressionKind::Apply { operator, args, .. } = &expression.kind else {
        unreachable!("an application");
    };
    if is_identifier(operator) || is_selector(operator) || args.len() > 2 {
        return None;
    }
    if resolve_symbol(generation, &resolve_synonym(operator)).is_some() {
        return None;
    }
    let file = generation.file;
    let span = get_expression_span(file, expression);
    if file.token(span.start).text == operator.as_ref() && is_token(file, span.start + 1, "(") {
        return None;
    }
    let first_span = get_operand_span(file, &args[0]);
    let is_prefix = args.len() == 1 && first_span.start != span.start;
    let index = if is_prefix { span.start } else { first_span.end + 1 };
    let text = get_token_source(file, index);
    Some(UnresolvedOperator {
        index,
        name: if is_prefix && text == "-" { "-.".to_string() } else { text.to_string() },
        fixity: if is_prefix {
            "prefix"
        } else if args.len() == 2 {
            "infix"
        } else {
            "postfix"
        },
    })
}

fn apply_unary(
    generation: &mut Generation<'_>,
    name: &str,
    operand: &Expression<'static>,
    location: Location,
) -> GenResult<NodeId> {
    let node = generate_expression(generation, operand)?;
    Ok(apply_builtin(generation, name, vec![Some(node)], location, OpApplBinding::default()))
}

fn apply_all(
    generation: &mut Generation<'_>,
    name: &str,
    operands: &[&Expression<'static>],
    location: Location,
) -> GenResult<NodeId> {
    let mut nodes = Vec::with_capacity(operands.len());
    for operand in operands {
        nodes.push(Some(generate_expression(generation, operand)?));
    }
    Ok(apply_builtin(generation, name, nodes, location, OpApplBinding::default()))
}

pub fn generate_expression(generation: &mut Generation<'_>, expression: &Expression<'static>) -> GenResult<NodeId> {
    let file = generation.file;
    let location = get_location(file, expression);
    match &expression.kind {
        ExpressionKind::Number { text, .. } => {
            let id = generation.get_id();
            Ok(generation.arena.create(id, NodeKind::Numeral { value: get_numeral_digits(text), location }))
        }
        ExpressionKind::Decimal { text } => {
            let mut parts = text.split('.');
            let integral_part = parts.next().unwrap_or("").to_string();
            let fractional_part = parts.next().unwrap_or("").to_string();
            let id = generation.get_id();
            let digits = get_decimal_digits(&format!("{integral_part}{fractional_part}"));
            let length = fractional_part.len() as i64;
            let exponent = if is_long(&digits) { -length } else { length };
            Ok(generation.arena.create(
                id,
                NodeKind::Decimal {
                    mantissa: digits,
                    exponent: exponent.to_string(),
                    integral_part,
                    fractional_part,
                    location,
                },
            ))
        }
        ExpressionKind::String { value } => Ok(create_string(generation, value.to_string(), location)),
        ExpressionKind::Identifier { .. } => {
            let node = generate_selector_expression(generation, expression)?;
            check_recursion(generation, node);
            Ok(node)
        }
        ExpressionKind::Apply { operator, .. } => {
            if let Some(unresolved) = get_unresolved_operator(generation, expression) {
                generation.add_error_at(
                    get_token_location(file, unresolved.index),
                    format!("Could not find declaration or definition of symbol '{}'.", unresolved.name),
                );
                generation.add_error_at(
                    location,
                    format!("Couldn't resolve {} operator symbol `{}'.", unresolved.fixity, unresolved.name),
                );
                return Ok(create_absent_node(generation));
            }
            let node = generate_selector_expression(generation, expression)?;
            if is_selector(operator) || is_identifier(operator) {
                check_recursion(generation, node);
            }
            Ok(node)
        }
        ExpressionKind::Bracket { .. } => {
            generation.add_error_at(
                get_token_location(file, get_expression_span(file, expression).start),
                "Unsupported expression type `['.".to_string(),
            );
            Ok(create_absent_node(generation))
        }
        ExpressionKind::OperatorReference { .. } | ExpressionKind::Lambda { .. } => {
            let token = file.token(get_expression_span(file, expression).start);
            let operator = match &expression.kind {
                ExpressionKind::OperatorReference { operator, .. } => Some(*operator),
                ExpressionKind::Lambda { operator, .. } => *operator,
                _ => None,
            };
            let name = operator.unwrap_or(token.text);
            // Deviation from SANY: Generator#generateExpression names its internal node kind here, where tla-ts words it as for a name.
            let symbol = resolve_symbol(generation, &resolve_synonym(name));
            let text = if token.text == "LAMBDA" {
                "LAMBDA expression used where an expression is required.".to_string()
            } else {
                match symbol {
                    None => format!(
                        "Could not find declaration or definition of symbol '{}'.",
                        token.spelling.unwrap_or(name)
                    ),
                    Some(symbol) => format!(
                        "The operator {} requires {} arguments.",
                        resolve_synonym(name),
                        get_symbol_arity(generation.arena.node(symbol))
                    ),
                }
            };
            generation.add_error_at(location, text);
            Ok(create_absent_node(generation))
        }
        ExpressionKind::Junction { .. } => generate_junction(generation, expression),
        ExpressionKind::Prime(operand) => apply_unary(generation, "'", operand, location),
        ExpressionKind::Unchanged(operand) => apply_unary(generation, "UNCHANGED", operand, location),
        ExpressionKind::Enabled(operand) => apply_unary(generation, "ENABLED", operand, location),
        ExpressionKind::Always(operand) => apply_unary(generation, "[]", operand, location),
        ExpressionKind::Eventually(operand) => apply_unary(generation, "<>", operand, location),
        ExpressionKind::If { condition, consequent, alternative } => {
            apply_all(generation, "$IfThenElse", &[condition, consequent, alternative], location)
        }
        ExpressionKind::Case { .. } => generate_case(generation, expression),
        ExpressionKind::Let { .. } => generate_let(generation, expression),
        ExpressionKind::Quantified { quantifier, bounds, body } => generate_bound_application(
            generation,
            if *quantifier == Quantifier::Forall { "$BoundedForall" } else { "$BoundedExists" },
            bounds,
            get_expression_span(file, expression).start,
            body,
            location,
        ),
        ExpressionKind::UnboundedQuantifier { quantifier, names, body, is_temporal, .. } => {
            let span = get_expression_span(file, expression);
            let body_span = get_expression_span(file, body);
            let indexes = find_name_tokens(file, span.start, body_span.start, names);
            let name = match (is_temporal, quantifier) {
                (true, Quantifier::Forall) => "$TemporalForall",
                (true, Quantifier::Exists) => "$TemporalExists",
                (false, Quantifier::Forall) => "$UnboundedForall",
                (false, Quantifier::Exists) => "$UnboundedExists",
            };
            with_context(generation, |generation| {
                let params: Vec<NodeId> = names
                    .iter()
                    .enumerate()
                    .map(|(index, param_name)| {
                        create_formal_param(
                            generation,
                            param_name.to_string(),
                            0,
                            Some(get_token_location(file, indexes[index])),
                            true,
                        )
                    })
                    .collect();
                let body = generate_with_params(generation, params.clone(), body)?;
                Ok(apply_builtin(
                    generation,
                    name,
                    vec![Some(body)],
                    location,
                    OpApplBinding { unbounded: Some(params), ..OpApplBinding::default() },
                ))
            })
        }
        ExpressionKind::Choose { .. } => generate_choose(generation, expression),
        ExpressionKind::SetEnumeration { elements } => {
            let elements: Vec<&Expression<'static>> = elements.iter().collect();
            apply_all(generation, "$SetEnumerate", &elements, location)
        }
        ExpressionKind::Tuple { elements } => {
            let elements: Vec<&Expression<'static>> = elements.iter().collect();
            apply_all(generation, "$Tuple", &elements, location)
        }
        ExpressionKind::SetFilter { bound, predicate } => {
            let range = generate_expression(generation, &bound.set)?;
            let span = get_expression_span(file, expression);
            with_context(generation, |generation| {
                let bounds =
                    generate_bounds_with_ranges(generation, std::slice::from_ref(bound.as_ref()), span.start, vec![range])?;
                let body = generate_with_params(generation, bounds.get_flat(), predicate)?;
                Ok(apply_builtin(generation, "$SubsetOf", vec![Some(body)], location, bounds.into_binding(None)))
            })
        }
        ExpressionKind::SetMap { expression: mapped, bounds } => generate_bound_application(
            generation,
            "$SetOfAll",
            bounds,
            get_expression_span(file, mapped).end + 1,
            mapped,
            location,
        ),
        ExpressionKind::FunctionConstruction { bounds, body } => generate_bound_application(
            generation,
            "$FcnConstructor",
            bounds,
            get_expression_span(file, expression).start,
            body,
            location,
        ),
        ExpressionKind::FunctionSet { domain, range } => apply_all(generation, "$SetOfFcns", &[domain, range], location),
        ExpressionKind::Record { is_set, .. } => generate_record_fields(
            generation,
            if *is_set { "$SetOfRcds" } else { "$RcdConstructor" },
            expression,
        ),
        ExpressionKind::Except { .. } => generate_except(generation, expression),
        ExpressionKind::ExceptAt => {
            let except = generation.state.except_stack.last().copied();
            let component = generation.state.except_spec_stack.last().copied();
            let (Some(except), Some(component)) = (except, component) else {
                generation.add_error_at(location, "@ used where its meaning is not defined.".to_string());
                return Ok(create_null_node(generation));
            };
            let id = generation.get_id();
            let component_location = generation.arena.node(component).get_location().expect("a location");
            Ok(generation.arena.create(id, NodeKind::At { except, component, location: component_location }))
        }
        ExpressionKind::FunctionApplication { function, args } => {
            let function_node = generate_expression(generation, function)?;
            if generation.arena.node(function_node).is_absent() {
                return Ok(function_node);
            }
            check_recursion(generation, function_node);
            let operator = generation.arena.node(function_node).appl().map(|application| application.operator);
            let body = operator
                .and_then(|operator| generation.arena.node(operator).op_def())
                .filter(|definition| definition.def_kind == DefKind::UserDefined)
                .and_then(|definition| definition.body);
            let function_spec = body.and_then(|body| generation.arena.node(body).appl()).filter(|application| {
                let name = generation.arena.node(application.operator).get_name();
                name == "$NonRecursiveFcnSpec" || name == "$RecursiveFcnSpec"
            });
            if let Some(function_spec) = function_spec {
                let bounded = function_spec.bounded.as_deref().unwrap_or(&[]);
                let param_count: usize = bounded
                    .iter()
                    .enumerate()
                    .map(|(index, params)| {
                        if function_spec.tuple_ors.as_ref().is_some_and(|tuple_ors| tuple_ors.get(index) == Some(&true)) {
                            1
                        } else {
                            params.len()
                        }
                    })
                    .sum();
                if args.len() >= 2 && param_count != args.len() {
                    let operator_name = generation.node_name(operator.expect("an operator")).to_string();
                    generation.add_error_at(
                        location,
                        format!(
                            "Function '{operator_name}' is defined with {param_count} parameters, but is applied to {} arguments.",
                            args.len()
                        ),
                    );
                    return Ok(create_null_node(generation));
                }
            }
            let argument = if args.len() == 1 {
                generate_expression(generation, &args[0])?
            } else {
                let elements: Vec<&Expression<'static>> = args.iter().collect();
                apply_all(generation, "$Tuple", &elements, location)?
            };
            Ok(apply_builtin(
                generation,
                "$FcnApply",
                vec![Some(function_node), Some(argument)],
                location,
                OpApplBinding::default(),
            ))
        }
        ExpressionKind::FieldAccess { record, field } => {
            let record = generate_expression(generation, record)?;
            let span = get_expression_span(file, expression);
            let field = create_string(generation, field.to_string(), get_token_location(file, span.end));
            Ok(apply_builtin(generation, "$RcdSelect", vec![Some(record), Some(field)], location, OpApplBinding::default()))
        }
        ExpressionKind::Product { factors } => {
            let factors: Vec<&Expression<'static>> = factors.iter().collect();
            apply_all(generation, "$CartesianProd", &factors, location)
        }
        ExpressionKind::Action { is_angle, action, subscript } => apply_all(
            generation,
            if *is_angle { "$AngleAct" } else { "$SquareAct" },
            &[action, subscript],
            location,
        ),
        ExpressionKind::Fairness { is_strong, subscript, action } => {
            apply_all(generation, if *is_strong { "$SF" } else { "$WF" }, &[subscript, action], location)
        }
        ExpressionKind::Label { name, params, body, .. } => generate_label(
            generation,
            name,
            location,
            |generation| generate_expression(generation, body),
            |generation| {
                let param_indexes = find_name_tokens(
                    file,
                    get_expression_span(file, expression).start,
                    get_expression_span(file, body).start,
                    params,
                );
                let mut nodes = Vec::with_capacity(params.len());
                for (index, param_name) in params.iter().enumerate() {
                    let symbol = resolve_symbol(generation, param_name)
                        .filter(|symbol| matches!(generation.arena.node(*symbol).kind, NodeKind::FormalParam { .. }));
                    if let Some(symbol) = symbol {
                        nodes.push(symbol);
                        continue;
                    }
                    let param_location = get_token_location(file, param_indexes[index]);
                    generation.add_error_at(param_location, format!("Illegal parameter {param_name} of label `{name}'."));
                    nodes.push(create_formal_param(generation, param_name.to_string(), 0, Some(param_location), false));
                }
                Ok(nodes)
            },
        ),
        ExpressionKind::Subexpression { .. } => generate_selector_expression(generation, expression),
    }
}

fn generate_bounds_with_ranges(
    generation: &mut Generation<'_>,
    bounds: &[Bound<'static>],
    search_start: isize,
    ranges: Vec<NodeId>,
) -> GenResult<BoundSymbols> {
    let file = generation.file;
    let groups = get_bound_groups(bounds);
    let mut cursor = search_start;
    let mut bounded = Vec::with_capacity(groups.len());
    for group in &groups {
        let set_span = get_expression_span(file, &group[0].set);
        let names: Vec<&str> = group.iter().flat_map(|bound| get_pattern_names(&bound.pattern)).collect();
        let indexes = find_name_tokens(file, cursor, set_span.start, &names);
        cursor = set_span.end + 1;
        bounded.push(
            names
                .iter()
                .enumerate()
                .map(|(index, name)| {
                    create_formal_param(generation, name.to_string(), 0, Some(get_token_location(file, indexes[index])), true)
                })
                .collect(),
        );
    }
    Ok(BoundSymbols {
        bounded,
        tuple_ors: groups.iter().map(|group| !is_name_pattern(&group[0].pattern)).collect(),
        ranges,
    })
}

fn create_null_label(generation: &mut Generation<'_>) -> NodeId {
    let body = create_null_node(generation);
    let fields = *generation.arena.fields(body);
    let label_fields = generation.arena.create_level_fields(fields.id);
    let location = generation.arena.node(body).get_location().expect("a location");
    generation.arena.add(
        label_fields,
        NodeKind::Label {
            name: "nullLabelNode".to_string(),
            params: vec![],
            body,
            labels: vec![],
            is_assume_prove: false,
            location,
        },
    )
}

pub fn generate_label<'f>(
    generation: &mut Generation<'f>,
    name: &str,
    location: Location,
    generate_body: impl FnOnce(&mut Generation<'f>) -> GenResult<NodeId>,
    generate_params: impl FnOnce(&mut Generation<'f>) -> GenResult<Vec<NodeId>>,
) -> GenResult<NodeId> {
    let Some(scope) = generation.state.label_scopes.len().checked_sub(1) else {
        generation.add_error_at(location, "Label not in definition or proof step.".to_string());
        return Ok(create_null_label(generation));
    };
    let state = &generation.state.assume_prove_state;
    if state.is_declared.iter().take(state.depth + 1).skip(2).any(|is_declared| *is_declared) {
        generation.add_error_at(
            location,
            "Label not allowed within scope of declaration in nested ASSUME/PROVE.".to_string(),
        );
        return Ok(create_null_label(generation));
    }
    if !generation.state.except_stack.is_empty() && !generation.state.except_spec_stack.is_empty() {
        generation.add_error_at(location, "Labels inside EXCEPT clauses are not yet implemented.".to_string());
        return Ok(create_null_label(generation));
    }
    push_label_scope(generation);
    let body = generate_body(generation)?;
    let labels = pop_labels(generation);
    let params = generate_params(generation)?;
    let id = generation.get_id();
    let is_assume_prove = matches!(generation.arena.node(body).kind, NodeKind::AssumeProve { .. });
    let label = generation.arena.create(
        id,
        NodeKind::Label { name: name.to_string(), params: params.clone(), body, labels, is_assume_prove, location },
    );
    let mut named = NodeSet::default();
    for param in &params {
        if named.has(*param) {
            let param_name = generation.node_name(*param).to_string();
            generation.add_error_at(location, format!("Repeated formal parameter {param_name} \nin label `{name}'."));
        }
        named.add(*param);
    }
    let scope_params: Vec<NodeId> = generation.state.label_scopes[scope].params.iter().flatten().copied().collect();
    for param in scope_params {
        if !named.delete(param) {
            let param_name = generation.node_name(param).to_string();
            generation.add_error_at(location, format!("Label {name} must contain formal parameter `{param_name}'."));
        }
    }
    if named.len() > 0 {
        let extras: String = named.items.iter().map(|param| format!("{}  ", generation.node_name(*param))).collect();
        generation.add_error_at(location, format!("Label {name} declares extra parameter(s)  {extras}"));
    }
    let scope_labels = &mut generation.state.label_scopes[scope].labels;
    if scope_labels.iter().any(|entry| entry.0 == name) {
        generation.add_error_at(location, format!("Duplicate label `{name}'."));
    } else {
        scope_labels.push((name.to_string(), label));
    }
    if let Some(goal) = generation.state.assume_prove_state.goal {
        let clause = generation.state.assume_prove_state.goal_clause;
        generation.label_goals.insert(label, LabelGoal { scope: goal, clause });
    }
    Ok(label)
}
