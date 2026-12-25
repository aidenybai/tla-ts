use std::borrow::Cow;

use crate::ast::{Expression, ExpressionKind, Operand, Selector};
use crate::js::format_number;
use crate::sany::generation::{
    create_formal_param, create_null_node, create_op_appl, create_op_arg, get_builtin, match_arguments, new_op_def,
    add_op_def, resolve_symbol, GenResult, Generation, OpApplBinding,
};
use crate::sany::generator_definitions::create_subst_in;
use crate::sany::generator_expressions::{generate_argument, generate_expression};
use crate::sany::nodes::{
    get_label, get_symbol_arity, DefKind, Location, NodeId, NodeKind, NullKind, CONSTANT_DECL_KIND,
};
use crate::sany::source::{get_pre_comments, get_token_index};
use crate::sany::synonyms::resolve_synonym;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum SelectorOp {
    Number(f64),
    Name,
    Null,
    Close,
    Open,
    Colon,
    At,
}

#[derive(Clone)]
pub struct SelectorItem<'f> {
    pub op: SelectorOp,
    pub name: Cow<'f, str>,
    pub args: Option<&'f [Expression<'static>]>,
    pub location: Option<Location>,
    pub args_location: Option<Location>,
}

fn get_proof_step_operator(name: &str) -> Option<&'static str> {
    Some(match name {
        "$Qed" => "QED step",
        "$Pfcase" => "CASE",
        "$Have" => "HAVE",
        "$Take" => "TAKE",
        "$Pick" => "PICK",
        "$Witness" => "WITNESS",
        "$Suffices" => "SUFFICES",
        _ => return None,
    })
}

fn get_name_parts(name: &str) -> Vec<Cow<'_, str>> {
    if name.len() > 3 && name.ends_with("!!!") {
        let mut parts = get_name_parts(&name[..name.len() - 3]);
        parts.push(Cow::Borrowed("!!"));
        return parts;
    }
    let parts: Vec<&str> = name.split('!').collect();
    if parts.iter().any(|part| part.is_empty()) {
        vec![Cow::Borrowed(name)]
    } else {
        parts.into_iter().map(Cow::Borrowed).collect()
    }
}

fn create_item<'f>(op: SelectorOp, name: Cow<'f, str>, args: Option<&'f [Expression<'static>]>) -> SelectorItem<'f> {
    SelectorItem { op, name, args, location: None, args_location: None }
}

pub fn get_selector_items<'f>(expression: &'f Expression<'static>) -> Option<Vec<SelectorItem<'f>>> {
    match &expression.kind {
        ExpressionKind::Identifier { name, .. } => Some(
            get_name_parts(name).into_iter().map(|name| create_item(SelectorOp::Name, name, None)).collect(),
        ),
        ExpressionKind::Apply { operator, args, argument_counts, .. } => {
            let parts = get_name_parts(operator);
            let counts: Vec<usize> = match argument_counts {
                Some(counts) => counts.clone(),
                None => (0..parts.len()).map(|index| if index == parts.len() - 1 { args.len() } else { 0 }).collect(),
            };
            let mut cursor = 0;
            Some(
                parts
                    .into_iter()
                    .enumerate()
                    .map(|(index, name)| {
                        let end = (cursor + counts[index]).min(args.len());
                        let start = cursor.min(args.len());
                        let slice = &args[start..end];
                        cursor += counts[index];
                        create_item(SelectorOp::Name, name, (!slice.is_empty()).then_some(slice))
                    })
                    .collect(),
            )
        }
        ExpressionKind::Subexpression { selectors, .. } => Some(
            selectors
                .iter()
                .map(|selector| match selector {
                    Selector::Name { name, args } => create_item(
                        SelectorOp::Name,
                        Cow::Borrowed(name.as_ref()),
                        (!args.is_empty()).then_some(args.as_slice()),
                    ),
                    Selector::Operand(Operand::Number(value)) => {
                        create_item(SelectorOp::Number(*value), Cow::Owned(format_number(*value)), None)
                    }
                    Selector::Operand(Operand::Symbol(symbol)) => create_item(
                        match *symbol {
                            "<<" => SelectorOp::Open,
                            ">>" => SelectorOp::Close,
                            ":" => SelectorOp::Colon,
                            "@" => SelectorOp::At,
                            _ => SelectorOp::Null,
                        },
                        Cow::Borrowed(symbol),
                        None,
                    ),
                    Selector::Bound { args } => create_item(SelectorOp::Null, Cow::Borrowed("!(...)"), Some(args.as_slice())),
                    Selector::At => create_item(SelectorOp::At, Cow::Borrowed("@"), None),
                    Selector::Colon => create_item(SelectorOp::Colon, Cow::Borrowed(":"), None),
                })
                .collect(),
        ),
        _ => None,
    }
}

pub fn is_general_id(items: &[SelectorItem<'_>]) -> bool {
    let last = &items[items.len() - 1];
    last.op != SelectorOp::Name || last.args.is_none()
}

fn get_selector_item_name(item: &SelectorItem<'_>) -> String {
    match item.op {
        SelectorOp::Number(_) => format!("argument selector {}", item.name),
        _ => item.name.to_string(),
    }
}

fn get_arg_number(selector: SelectorOp, arity: i64) -> i64 {
    match selector {
        SelectorOp::Number(value) => {
            if value > 0.0 && value <= arity as f64 {
                value as i64
            } else {
                -1
            }
        }
        SelectorOp::Open => {
            if arity > 0 {
                1
            } else {
                -1
            }
        }
        SelectorOp::Close => {
            if arity == 2 {
                2
            } else {
                -1
            }
        }
        _ => -1,
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Mode {
    FindingOpName,
    FollowingLabels,
    FindingSubExpr,
}

fn is_declaration_like(generation: &Generation<'_>, node: NodeId) -> bool {
    let node = generation.arena.node(node);
    matches!(node.kind, NodeKind::OpDecl { .. } | NodeKind::FormalParam { .. })
        || node.op_def().is_some_and(|definition| {
            definition.def_kind == DefKind::BuiltIn || definition.def_kind == DefKind::NumberedProofStep
        })
}

fn get_quantifier_symbols(generation: &Generation<'_>, node: NodeId) -> Vec<NodeId> {
    let application = generation.arena.node(node).appl().expect("an application");
    match &application.bounded {
        Some(bounded) if !bounded.is_empty() => bounded.iter().flatten().copied().collect(),
        _ => application.unbounded.clone().unwrap_or_default(),
    }
}

fn extend_location(name: Option<Location>, part: Location) -> Location {
    match name {
        None => part,
        Some(name) => Location { end_line: part.end_line, end_column: part.end_column, ..name },
    }
}

fn add_error(generation: &mut Generation<'_>, location: Location, text: String) -> NodeId {
    generation.add_error_at(location, text);
    create_null_node(generation)
}

fn create_selector_appl(generation: &mut Generation<'_>, operator: NodeId, operands: Vec<NodeId>, location: Location) -> NodeId {
    let node = create_op_appl(
        generation,
        operator,
        operands.iter().map(|operand| Some(*operand)).collect(),
        location,
        OpApplBinding::default(),
    );
    match_arguments(generation, operator, &operands, location);
    node
}

fn get_labels<'g>(generation: &'g Generation<'_>, owner: Option<NodeId>) -> Option<&'g Vec<(String, NodeId)>> {
    let owner = generation.arena.node(owner?);
    match &owner.kind {
        NodeKind::OpDef(definition) => Some(&definition.labels),
        NodeKind::ThmOrAssumpDef(definition) => Some(&definition.labels),
        NodeKind::Label { labels, .. } => Some(labels),
        _ => None,
    }
}

fn is_out_of_label_scope(generation: &Generation<'_>, label: NodeId) -> bool {
    let Some(goal) = generation.label_goals.get(&label) else {
        return false;
    };
    let scope = &generation.scopes[goal.scope];
    scope.is_declared_before.get(goal.clause).copied().unwrap_or(false) && scope.is_suffices == scope.is_in_proof
}

fn is_out_of_clause_scope(generation: &Generation<'_>, assume_prove: NodeId, position: i64) -> bool {
    let Some(scope) = generation.assume_prove_scopes.get(&assume_prove) else {
        return false;
    };
    let scope = &generation.scopes[*scope];
    scope.is_declared_before.get((position - 1) as usize).copied().unwrap_or(false)
        && (!scope.has_goal || scope.is_suffices == scope.is_in_proof)
}

fn get_definition_params(generation: &Generation<'_>, definition: NodeId) -> Vec<NodeId> {
    match &generation.arena.node(definition).kind {
        NodeKind::OpDef(definition) => definition.params.clone().unwrap_or_default(),
        NodeKind::ThmOrAssumpDef(definition) => definition.params.clone(),
        _ => vec![],
    }
}

fn get_definition_body(generation: &Generation<'_>, definition: NodeId) -> Option<NodeId> {
    match &generation.arena.node(definition).kind {
        NodeKind::OpDef(definition) => definition.body,
        NodeKind::ThmOrAssumpDef(definition) => Some(definition.body),
        _ => None,
    }
}

pub fn selector_to_node(
    generation: &mut Generation<'_>,
    items: Vec<SelectorItem<'_>>,
    expected_arity: i32,
    is_fact: bool,
    is_def: bool,
    location: Location,
) -> GenResult<NodeId> {
    let mut subst_in_prefix: Vec<NodeId> = vec![];
    let mut params: Vec<NodeId> = vec![];
    let mut all_args: Vec<NodeId> = vec![];
    let mut walk_name: Option<String> = None;
    let mut walk_name_location: Option<Location> = None;
    let mut walk_node: Option<NodeId> = None;
    let mut walk_index: i64 = 0;
    let mut mode = Mode::FindingOpName;
    let mut previous_mode: Option<Mode> = None;
    let mut let_in_context = None;
    let mut definition_arity_found: i32 = 0;
    let mut definition_args: Vec<NodeId> = vec![];
    let mut is_in_suffices = false;
    let length = items.len() as i64;
    let get_item_location = |index: i64| items[index as usize].location.unwrap_or(location);

    while walk_index < length {
        let item = items[walk_index as usize].clone();
        if ((item.op != SelectorOp::Name && item.op != SelectorOp::Null) || expected_arity != 0) && item.args.is_some() {
            return Ok(add_error(
                generation,
                get_item_location(walk_index),
                format!("Selector `{}' should not have argument(s).", item.name),
            ));
        }
        match mode {
            Mode::FindingOpName => {
                let mut symbol: Option<NodeId> = None;
                let mut new_name: Option<String> = None;
                let mut collected_args: Vec<&Expression<'static>> = vec![];
                while symbol.is_none() && walk_index < length {
                    let current = &items[walk_index as usize];
                    new_name = (current.op == SelectorOp::Name).then(|| match &walk_name {
                        None => resolve_synonym(&current.name).into_owned(),
                        Some(name) => format!("{name}!{}", resolve_synonym(&current.name)),
                    });
                    if walk_name.is_none() && current.op != SelectorOp::Name {
                        return Ok(add_error(
                            generation,
                            get_item_location(walk_index),
                            format!("Need name or step number here, not `{}'.", current.name),
                        ));
                    }
                    if let Some(name) = &new_name {
                        symbol = match let_in_context {
                            None => resolve_symbol(generation, name),
                            Some(context) => generation.arena.get_context_symbol(context, name),
                        };
                    }
                    if symbol.is_none() {
                        if let Some(name) = &new_name {
                            walk_name = Some(name.clone());
                            walk_name_location = Some(extend_location(walk_name_location, get_item_location(walk_index)));
                        }
                        for argument in current.args.unwrap_or(&[]) {
                            collected_args.push(argument);
                        }
                        walk_index += 1;
                    }
                }
                let Some(symbol) = symbol else {
                    return Ok(add_error(
                        generation,
                        walk_name_location.unwrap_or(location),
                        format!("Unknown operator: `{}'.", walk_name.unwrap_or_default()),
                    ));
                };
                if generation.arena.node(symbol).is_module() {
                    return Ok(add_error(
                        generation,
                        get_item_location(walk_index),
                        format!("Module name ({}) not allowed here.", items[walk_index as usize].name),
                    ));
                }
                walk_node = Some(symbol);
                walk_name_location = Some(extend_location(walk_name_location, get_item_location(walk_index)));
                walk_name = new_name;
                let name = walk_name.clone().unwrap_or_default();
                if is_declaration_like(generation, symbol) && length != 1 {
                    return Ok(add_error(
                        generation,
                        get_item_location(walk_index),
                        format!("Cannot take subexpression of `{name}'."),
                    ));
                }
                let node_arity = get_symbol_arity(generation.arena.node(symbol));
                if expected_arity == 0 {
                    for argument in items[walk_index as usize].args.unwrap_or(&[]) {
                        collected_args.push(argument);
                    }
                    if definition_arity_found + collected_args.len() as i32 != node_arity {
                        return Ok(add_error(
                            generation,
                            items[walk_index as usize].args_location.unwrap_or(location),
                            format!("The operator {name} requires {} arguments.", node_arity - definition_arity_found),
                        ));
                    }
                    for (argument_index, argument) in collected_args.iter().enumerate() {
                        let node = generate_argument(
                            generation,
                            symbol,
                            argument_index as i32 + definition_arity_found,
                            argument,
                            get_item_location(walk_index),
                        )?;
                        definition_args.push(node);
                    }
                }
                definition_arity_found = node_arity;
                let symbol_node = generation.arena.node(symbol);
                if symbol_node.is_def_kind(DefKind::ModuleInstance) {
                    if walk_index == length - 1 && !(is_def || is_fact) {
                        return Ok(add_error(
                            generation,
                            get_item_location(walk_index),
                            format!("Operator name {name} is incomplete."),
                        ));
                    }
                } else {
                    let is_user_defined = symbol_node.is_def_kind(DefKind::UserDefined);
                    let definition = (is_user_defined || matches!(symbol_node.kind, NodeKind::ThmOrAssumpDef(_))).then_some(symbol);
                    let is_undefined = symbol_node.op_def().is_some_and(|definition| !definition.is_defined);
                    if is_user_defined && is_undefined && length != 1 {
                        return Ok(add_error(
                            generation,
                            get_item_location(walk_index),
                            format!("Subexpression of  `{name}' used inside the operator's definition."),
                        ));
                    }
                    if let (true, Some(definition)) = (walk_index != length - 1, definition) {
                        params.extend(get_definition_params(generation, definition));
                        walk_name = None;
                        walk_name_location = None;
                        mode = if items[(walk_index + 1) as usize].op == SelectorOp::Name {
                            Mode::FollowingLabels
                        } else {
                            Mode::FindingSubExpr
                        };
                        all_args.append(&mut definition_args);
                        definition_arity_found = 0;
                        // Deviation from SANY: Generator#selectorToNode throws NullPointerException on an instance's substitutions around a definition whose body failed; tla-ts fails the selection as SANY does without the instance.
                        let mut body = get_definition_body(generation, definition);
                        while let Some(current) = body.filter(|current| {
                            matches!(generation.arena.node(*current).kind, NodeKind::SubstIn { is_ap: false, .. })
                        }) {
                            subst_in_prefix.push(current);
                            body = get_subst_in_body(generation, current);
                        }
                        while let Some(current) = body.filter(|current| {
                            matches!(generation.arena.node(*current).kind, NodeKind::SubstIn { is_ap: true, .. })
                        }) {
                            subst_in_prefix.push(current);
                            body = get_subst_in_body(generation, current);
                        }
                        if mode == Mode::FindingSubExpr {
                            walk_node = body;
                        }
                    }
                }
                previous_mode = Some(Mode::FindingOpName);
            }
            Mode::FollowingLabels => {
                let label = get_labels(generation, walk_node).and_then(|labels| get_label(labels, &item.name));
                let Some(label) = label else {
                    return Ok(add_error(
                        generation,
                        get_item_location(walk_index),
                        format!("Cannot find label `{}'.", item.name),
                    ));
                };
                walk_node = Some(label);
                if is_out_of_label_scope(generation, label) {
                    return Ok(add_error(
                        generation,
                        get_item_location(walk_index),
                        format!(
                            "Accessing subexpression labeled `{}' of ASSUME/PROVE clause within the scope of a declaration\n from outside that declaration's scope.",
                            item.name
                        ),
                    ));
                }
                let (label_params, label_body) = match &generation.arena.node(label).kind {
                    NodeKind::Label { params, body, .. } => (params.clone(), *body),
                    _ => unreachable!("a label"),
                };
                if expected_arity == 0 {
                    let args = item.args.unwrap_or(&[]);
                    if label_params.len() != args.len() {
                        return Ok(add_error(
                            generation,
                            get_item_location(walk_index),
                            format!("Label `{}' used with wrong number of arguments.", item.name),
                        ));
                    }
                    for argument in args {
                        let node = generate_expression(generation, argument)?;
                        all_args.push(node);
                    }
                }
                params.extend(label_params);
                if walk_index < length - 1 && items[(walk_index + 1) as usize].op != SelectorOp::Name {
                    mode = Mode::FindingSubExpr;
                }
                if mode == Mode::FindingSubExpr {
                    walk_node = Some(label_body);
                }
                previous_mode = Some(Mode::FollowingLabels);
            }
            Mode::FindingSubExpr => {
                let node = walk_node;
                let nonexistent = format!("Nonexistent operand specified by `{}'.", get_selector_item_name(&item));
                let item_location = get_item_location(walk_index);
                if item.op == SelectorOp::Colon {
                    let is_allowed = previous_mode != Some(Mode::FindingSubExpr)
                        && ((walk_index == length - 1 && previous_mode == Some(Mode::FindingOpName))
                            || (walk_index < length - 1 && items[(walk_index + 1) as usize].op == SelectorOp::Name));
                    if !is_allowed {
                        return Ok(add_error(
                            generation,
                            item_location,
                            "`!:' can be used only after a name and either at the end after an\noperator name or before an operator name.".to_string(),
                        ));
                    }
                } else if node.is_none_or(|node| generation.arena.node(node).is_absent()) {
                    return Ok(add_error(
                        generation,
                        item_location,
                        "Subexpression selection failed, probably due to an error in the selected expression.".to_string(),
                    ));
                } else {
                    let node = node.expect("a node");
                    let kind = generation.arena.node(node).kind.clone();
                    match kind {
                        NodeKind::LetIn { body, .. } => {
                            if get_arg_number(item.op, 1) != 1 {
                                return Ok(add_error(generation, item_location, "A LET/IN expression has only one operand.".to_string()));
                            }
                            walk_node = Some(body);
                        }
                        NodeKind::OpAppl(application) => {
                            let operator = generation.arena.node(application.operator);
                            let operands = &application.operands;
                            let is_user_operator = matches!(operator.kind, NodeKind::FormalParam { .. })
                                || matches!(operator.kind, NodeKind::OpDecl { decl_kind, .. } if decl_kind == CONSTANT_DECL_KIND)
                                || operator.is_def_kind(DefKind::UserDefined);
                            let operand_number = get_arg_number(item.op, operands.len() as i64);
                            let not_pair = "Internal error: Expecting $Pair and didn't find it.";
                            let get_pair = |pair: Option<NodeId>| {
                                pair.filter(|pair| {
                                    generation.arena.node(*pair).appl().is_some_and(|application| {
                                        generation.arena.node(application.operator).get_name() == "$Pair"
                                    })
                                })
                            };
                            if is_user_operator {
                                let number = get_arg_number(item.op, get_symbol_arity(operator) as i64);
                                if number == -1 {
                                    return Ok(add_error(generation, item_location, nonexistent));
                                }
                                walk_node = operands.get((number - 1) as usize).copied().flatten();
                            } else if operator.is_def_kind(DefKind::BuiltIn) && application.null_kind != NullKind::Null {
                                let operator_name = operator.get_name().to_string();
                                if operator_name == "$RcdConstructor" || operator_name == "$SetOfRcds" {
                                    if operand_number == -1 {
                                        return Ok(add_error(generation, item_location, nonexistent));
                                    }
                                    let Some(pair) = get_pair(operands[(operand_number - 1) as usize]) else {
                                        return Ok(add_error(generation, item_location, not_pair.to_string()));
                                    };
                                    walk_node = get_operand(generation, pair, 1);
                                } else if operator_name == "$Case" {
                                    if walk_index == length - 1 {
                                        return Ok(add_error(generation, item_location, "Subexpression of CASE must have form !i!j.".to_string()));
                                    }
                                    if operand_number == -1 {
                                        return Ok(add_error(generation, item_location, nonexistent));
                                    }
                                    let Some(pair) = get_pair(operands[(operand_number - 1) as usize]) else {
                                        return Ok(add_error(generation, item_location, not_pair.to_string()));
                                    };
                                    walk_index += 1;
                                    let number = get_arg_number(items[walk_index as usize].op, 2);
                                    if number == -1 {
                                        return Ok(add_error(
                                            generation,
                                            get_item_location(walk_index),
                                            "Second selector for CASE subexpression must specify  one of two operands.".to_string(),
                                        ));
                                    }
                                    walk_node = get_operand(generation, pair, (number - 1) as usize);
                                    if walk_node.is_none_or(|node| generation.arena.node(node).is_absent()) {
                                        return Ok(add_error(
                                            generation,
                                            get_item_location(walk_index),
                                            "Selecting OTHER in a CASE statement.".to_string(),
                                        ));
                                    }
                                } else if operator_name == "$Except" {
                                    if operand_number > 1 {
                                        return Ok(add_error(
                                            generation,
                                            item_location,
                                            "Selecting subexpression of an EXCEPT not yet implemented.".to_string(),
                                        ));
                                    }
                                    if operand_number == -1 {
                                        return Ok(add_error(generation, item_location, nonexistent));
                                    }
                                    walk_node = operands[(operand_number - 1) as usize];
                                } else if application.bounded.as_ref().is_none_or(Vec::is_empty)
                                    && application.unbounded.as_ref().is_none_or(Vec::is_empty)
                                {
                                    if operand_number == -1 {
                                        return Ok(add_error(generation, item_location, nonexistent));
                                    }
                                    walk_node = operands[(operand_number - 1) as usize];
                                } else if item.op == SelectorOp::Null || item.op == SelectorOp::At {
                                    let symbols = get_quantifier_symbols(generation, node);
                                    params.extend(symbols.iter().copied());
                                    if item.op == SelectorOp::Null {
                                        let args = item.args.unwrap_or(&[]);
                                        if args.len() != symbols.len() {
                                            return Ok(add_error(
                                                generation,
                                                item_location,
                                                format!(
                                                    "Selector with {} argument(s) used for quantifier with {} bound identifier(s).",
                                                    args.len(),
                                                    symbols.len()
                                                ),
                                            ));
                                        }
                                        for argument in args {
                                            let node = generate_expression(generation, argument)?;
                                            all_args.push(node);
                                        }
                                    }
                                    walk_node = operands.first().copied().flatten();
                                } else {
                                    let number = get_arg_number(item.op, application.ranges.len() as i64);
                                    if number == -1 {
                                        return Ok(add_error(generation, item_location, nonexistent));
                                    }
                                    walk_node = Some(application.ranges[(number - 1) as usize]);
                                }
                            } else {
                                return Ok(add_error(
                                    generation,
                                    item_location,
                                    format!(
                                        "Choosing operand `{}' of subexpression with no operands.",
                                        get_selector_item_name(&item)
                                    ),
                                ));
                            }
                        }
                        NodeKind::AssumeProve { assumptions, goal, is_suffices, .. } => {
                            if is_suffices && !is_in_suffices {
                                if get_arg_number(item.op, 1) != 1 {
                                    return Ok(add_error(
                                        generation,
                                        item_location,
                                        "Accessing non-existent subexpression of a SUFFICES".to_string(),
                                    ));
                                }
                                is_in_suffices = true;
                            } else {
                                is_in_suffices = false;
                                let number = get_arg_number(item.op, 1 + assumptions.len() as i64);
                                if number == -1 {
                                    return Ok(add_error(generation, item_location, nonexistent));
                                }
                                if is_out_of_clause_scope(generation, node, number) {
                                    return Ok(add_error(
                                        generation,
                                        item_location,
                                        "Accessing ASSUME/PROVE clause within the scope of a declaration\n from outside that declaration's scope.".to_string(),
                                    ));
                                }
                                if number as usize <= assumptions.len() {
                                    let assumption = assumptions[(number - 1) as usize];
                                    walk_node = Some(assumption);
                                    if matches!(generation.arena.node(assumption).kind, NodeKind::NewSymb { .. })
                                        && walk_index != length - 1
                                    {
                                        return Ok(add_error(
                                            generation,
                                            item_location,
                                            "Selected a subexpression of a NEW clause of an ASSUME.".to_string(),
                                        ));
                                    }
                                } else {
                                    walk_node = Some(goal);
                                }
                            }
                        }
                        NodeKind::OpArg { op: lambda, .. } => {
                            let lambda_node = generation.arena.node(lambda);
                            let lambda_definition = lambda_node.op_def().filter(|definition| definition.name == "LAMBDA").cloned();
                            let Some(lambda_definition) = lambda_definition else {
                                return Ok(add_error(
                                    generation,
                                    item_location,
                                    "Trying to select subexpression of an operator argument.".to_string(),
                                ));
                            };
                            if item.op != SelectorOp::Null && item.op != SelectorOp::At {
                                // Deviation from SANY: Generator#selectorToNode names a numbered selector here by its syntax node, N_StructOp; tla-ts names it by its number.
                                return Ok(add_error(
                                    generation,
                                    item_location,
                                    format!("Cannot use !{} to select subexpression of a LAMBDA.", item.name),
                                ));
                            }
                            if item.op == SelectorOp::Null {
                                let args = item.args.unwrap_or(&[]);
                                if lambda_definition.arity != args.len() as i32 {
                                    return Ok(add_error(
                                        generation,
                                        item_location,
                                        format!(
                                            "Selector with {} arguments used for LAMBDA expression taking {} arguments.",
                                            args.len(),
                                            lambda_definition.arity
                                        ),
                                    ));
                                }
                                for argument in args {
                                    let node = generate_expression(generation, argument)?;
                                    all_args.push(node);
                                }
                            }
                            params.extend(lambda_definition.params.clone().unwrap_or_default());
                            walk_node = lambda_definition.body;
                        }
                        NodeKind::Label { body, .. } => {
                            walk_node = Some(body);
                            walk_index -= 1;
                        }
                        _ => {
                            return Ok(add_error(
                                generation,
                                item_location,
                                "Selecting subexpression of expression that has none.".to_string(),
                            ));
                        }
                    }
                }
                if walk_node.is_none_or(|node| generation.arena.node(node).is_absent()) {
                    return Ok(add_error(
                        generation,
                        get_item_location(walk_index),
                        format!(
                            "An unexpected null node specified by '{}'.\nThis is probably due to a previous error.",
                            get_selector_item_name(&items[walk_index as usize])
                        ),
                    ));
                }
                if walk_index != length - 1 {
                    let next = &items[(walk_index + 1) as usize];
                    if next.op == SelectorOp::Name {
                        while let Some(NodeKind::Label { body, .. }) = walk_node.map(|node| &generation.arena.node(node).kind) {
                            walk_node = Some(*body);
                        }
                        let context = match walk_node.map(|node| &generation.arena.node(node).kind) {
                            Some(NodeKind::LetIn { context, .. }) => *context,
                            _ => {
                                return Ok(add_error(
                                    generation,
                                    get_item_location(walk_index),
                                    "A name selector here must be from a LET clause.".to_string(),
                                ));
                            }
                        };
                        let_in_context = Some(context);
                        mode = Mode::FindingOpName;
                    } else if next.op == SelectorOp::Colon {
                        return Ok(add_error(
                            generation,
                            get_item_location(walk_index),
                            "!: should not follow an operand selector.".to_string(),
                        ));
                    }
                }
                previous_mode = Some(Mode::FindingSubExpr);
            }
        }
        walk_index += 1;
    }

    let Some(node) = walk_node else {
        return Ok(add_error(
            generation,
            location,
            "Subexpression selection failed, probably due to an error in the selected expression.".to_string(),
        ));
    };
    let node_kind = &generation.arena.node(node).kind;
    if matches!(node_kind, NodeKind::AssumeProve { .. } | NodeKind::NewSymb { .. }) {
        if is_fact {
            return Ok(node);
        }
        let text = if matches!(node_kind, NodeKind::AssumeProve { .. }) {
            "Selected ASSUME/PROVE instead of expression."
        } else {
            "Selected a NEW declaration as an expression or operator."
        };
        return Ok(add_error(generation, location, text.to_string()));
    }
    if expected_arity < 0 {
        let node_ref = generation.arena.node(node);
        let is_definition = node_ref.op_def().is_some_and(|definition| {
            definition.def_kind == DefKind::UserDefined
                || definition.def_kind == DefKind::NumberedProofStep
                || (definition.def_kind == DefKind::ModuleInstance && is_def)
        }) || matches!(node_ref.kind, NodeKind::ThmOrAssumpDef(_));
        if previous_mode != Some(Mode::FindingOpName) || !is_definition {
            return Ok(add_error(generation, location, "DEF clause entry should describe a defined operator.".to_string()));
        }
        let step = node_ref.op_def().and_then(|definition| definition.step);
        if let Some(step) = step {
            if !matches!(generation.arena.node(step).kind, NodeKind::DefStep { .. }) {
                return Ok(add_error(generation, location, "DEF clause entry refers to a non-definition step.".to_string()));
            }
        }
        return Ok(node);
    }
    if generation.arena.node(node).is_def_kind(DefKind::NumberedProofStep) {
        let text = if is_fact {
            "Step number of non-fact used as a fact"
        } else {
            "Step number of non-expression step used as an expression."
        };
        return Ok(add_error(generation, location, text.to_string()));
    }
    if expected_arity > 0 {
        let node_ref = generation.arena.node(node);
        let found = params.len() as i32
            + match node_ref.kind {
                NodeKind::OpArg { op, .. } => get_symbol_arity(generation.arena.node(op)),
                _ if previous_mode == Some(Mode::FindingOpName) && node_ref.is_symbol() => get_symbol_arity(node_ref),
                _ => 0,
            };
        if expected_arity != found {
            return Ok(add_error(
                generation,
                location,
                format!("Expected arity {expected_arity} but found operator of arity {found}."),
            ));
        }
    }
    let mut current = node;
    if previous_mode == Some(Mode::FindingOpName) && params.len() + subst_in_prefix.len() > 0 {
        let current_node = generation.arena.node(current);
        if !matches!(current_node.kind, NodeKind::OpDef(_) | NodeKind::ThmOrAssumpDef(_)) {
            return Ok(add_error(
                generation,
                items[items.len() - 1].location.unwrap_or(location),
                "Internal Error: Found unexpected node kind after FindingOpName".to_string(),
            ));
        }
        all_args.append(&mut definition_args.clone());
        let current_params = get_definition_params(generation, current);
        let mut operands = vec![];
        for param in current_params {
            let (name, arity, param_location) = match &generation.arena.node(param).kind {
                NodeKind::FormalParam { name, arity, location } => (name.clone(), *arity, *location),
                _ => unreachable!("a formal parameter"),
            };
            let copy = create_formal_param(generation, name, arity, param_location, false);
            params.push(copy);
            operands.push(if arity == 0 {
                create_selector_appl(generation, copy, vec![], location)
            } else {
                create_op_arg(generation, copy, location)
            });
        }
        current = create_selector_appl(generation, current, operands, location);
    }
    if let NodeKind::OpArg { op: operator, .. } = generation.arena.node(current).kind {
        if expected_arity == 0 {
            return Ok(add_error(generation, location, "Selected operator argument when expression expected.".to_string()));
        }
        if params.len() + subst_in_prefix.len() > 0 {
            let arity = get_symbol_arity(generation.arena.node(operator));
            let new_params: Vec<NodeId> = (0..arity)
                .map(|param_index| create_formal_param(generation, format!("NewParam{param_index}"), 0, None, false))
                .collect();
            params.extend(new_params.iter().copied());
            // Deviation from SANY: Generator#selectorToNode applies the operator to opDefArgArray, empty here, instead of its new parameters, so it rejects every operator argument selected behind an instance or a definition's parameters.
            let operands: Vec<NodeId> =
                new_params.iter().map(|param| create_selector_appl(generation, *param, vec![], location)).collect();
            current = create_selector_appl(generation, operator, operands, location);
        }
    }
    if !is_fact {
        let current_node = generation.arena.node(current);
        let is_assume_prove = match &current_node.kind {
            NodeKind::ThmOrAssumpDef(definition) => {
                matches!(generation.arena.node(definition.body).kind, NodeKind::AssumeProve { .. })
            }
            NodeKind::Label { is_assume_prove, .. } => *is_assume_prove,
            _ => false,
        };
        if is_assume_prove {
            return Ok(add_error(generation, location, "ASSUME/PROVE used where an expression is required.".to_string()));
        }
        if let NodeKind::ThmOrAssumpDef(definition) = &current_node.kind {
            if let Some(application) = generation.arena.node(definition.body).appl() {
                if let Some(step) = get_proof_step_operator(generation.arena.node(application.operator).get_name()) {
                    return Ok(add_error(generation, location, format!("{step} proof step selected instead of expression.")));
                }
            }
        }
    }
    let current_node = generation.arena.node(current);
    let is_applicable = matches!(
        current_node.kind,
        NodeKind::FormalParam { .. } | NodeKind::OpDecl { .. } | NodeKind::ThmOrAssumpDef(_)
    ) || current_node.op_def().is_some_and(|definition| {
        definition.def_kind == DefKind::UserDefined || definition.def_kind == DefKind::BuiltIn
    });
    if is_applicable {
        return Ok(if expected_arity > 0 {
            create_op_arg(generation, current, location)
        } else {
            create_selector_appl(generation, current, definition_args, location)
        });
    }
    if matches!(current_node.kind, NodeKind::OpArg { .. }) {
        return Ok(current);
    }
    if matches!(current_node.kind, NodeKind::OpDef(_) | NodeKind::Module(_)) {
        if (is_fact || is_def) && matches!(current_node.kind, NodeKind::OpDef(_)) {
            return Ok(current);
        }
        return Ok(add_error(generation, location, "Module instantiation selected instead of expression.".to_string()));
    }
    let mut expression = current;
    for prefix in subst_in_prefix.iter().rev() {
        let (substs, instantiated_module, prefix_location, instantiating_module) = match &generation.arena.node(*prefix).kind {
            NodeKind::SubstIn { substs, instantiated_module, location, instantiating_module, .. } => {
                (substs.clone(), *instantiated_module, *location, *instantiating_module)
            }
            _ => unreachable!("a substitution"),
        };
        expression = create_subst_in(
            generation,
            false,
            substs,
            expression,
            instantiated_module,
            prefix_location,
            Some(instantiating_module),
        );
    }
    let lambda = if params.is_empty() {
        None
    } else {
        let file = generation.file;
        let pre_comments = get_pre_comments(file, get_token_index(file, location.begin_line, location.begin_column));
        let mut definition = new_op_def(generation, "LAMBDA".to_string(), location, Some(params.clone()));
        definition.body = Some(expression);
        definition.pre_comments = pre_comments;
        Some(add_op_def(generation, definition))
    };
    if expected_arity > 0 {
        let Some(lambda) = lambda.filter(|_lambda| params.len() as i32 == expected_arity) else {
            return Ok(add_error(
                generation,
                location,
                format!(
                    "Expected operator argument with arity {expected_arity} but found one of arity {}.",
                    params.len()
                ),
            ));
        };
        return Ok(create_op_arg(generation, lambda, location));
    }
    if params.len() != all_args.len() {
        return Ok(add_error(
            generation,
            location,
            format!("Expected {} arguments but found {}.", params.len(), all_args.len()),
        ));
    }
    Ok(match lambda {
        None => {
            let operator = get_builtin(generation, "$Nop");
            create_selector_appl(generation, operator, vec![expression], location)
        }
        Some(lambda) => create_selector_appl(generation, lambda, all_args, location),
    })
}

fn get_subst_in_body(generation: &Generation<'_>, node: NodeId) -> Option<NodeId> {
    match generation.arena.node(node).kind {
        NodeKind::SubstIn { body, .. } => Some(body),
        _ => None,
    }
}

fn get_operand(generation: &Generation<'_>, node: NodeId, index: usize) -> Option<NodeId> {
    generation.arena.node(node).appl().and_then(|application| application.operands.get(index).copied().flatten())
}
