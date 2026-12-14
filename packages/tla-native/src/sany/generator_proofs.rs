use std::borrow::Cow;
use std::collections::HashMap;

use crate::ast::{
    Assumption, AssumeProve, BoundPattern, DefErrors, Definition, DefinitionUnit, Expression, ExpressionKind, Fact,
    Hypothesis, Junction, Location as SourceLocation, NewSymbol, Proof, ProofStep, Statement, StepBody, SymbolLevel,
    Theorem, UseOrHide,
};
use crate::sany::generation::{
    add_op_def, add_symbol, apply_builtin, create_formal_param, create_op_appl, end_proof, get_location,
    get_unit_location, get_unit_span, new_op_def, pop_labels, push_label_scope, resolve_module, resolve_name,
    AssumeProveScope, GenResult, Generation, GenerationError, OpApplBinding,
};
use crate::sany::generator_definitions::{
    generate_instance, get_operator_span, process_function, process_module_definition, process_operator,
};
use crate::sany::generator_expressions::{
    find_name_or_keyword, generate_bounds, generate_expression, generate_label, generate_selector,
    generate_with_params, with_existing_context,
};
use crate::sany::nodes::{DefKind, Labels, Location, NodeId, NodeKind, ThmOrAssumpDef, NEW_CONSTANT_KIND};
use crate::sany::selectors::{get_selector_items, is_general_id};
use crate::sany::source::{
    find_name_tokens, get_range_span, get_range_start, get_span_location, get_token_index, get_token_location,
    SourceFile, TokenSpan,
};
use crate::sany::synonyms::resolve_synonym;

fn get_new_symbol_kind(level: SymbolLevel) -> (i32, i32) {
    match level {
        SymbolLevel::Constant => (NEW_CONSTANT_KIND, 0),
        SymbolLevel::Variable => (25, 1),
        SymbolLevel::State => (26, 1),
        SymbolLevel::Action => (27, 2),
        SymbolLevel::Temporal => (28, 3),
    }
}

fn create_identifier(name: &'static str, location: SourceLocation) -> Expression<'static> {
    Expression {
        kind: ExpressionKind::Identifier { name: Cow::Borrowed(name), spelling: None, selector_ranges: None },
        location,
        parenthesized: None,
    }
}

fn get_fact_modules(generation: &mut Generation<'_>, name: &str, location: SourceLocation) -> Vec<NodeId> {
    let current_module = generation.state.current_module;
    let module = resolve_module(generation, name)
        .or_else(|| (name == generation.node_name(current_module)).then_some(current_module));
    if let Some(module) = module {
        return vec![module];
    }
    let file = generation.file;
    generation.add_error_at(
        get_token_location(file, get_token_index(file, location.line, location.column) + 1),
        format!("Module `{name}' used without being extended or instantiated."),
    );
    vec![]
}

fn generate_facts(generation: &mut Generation<'_>, facts: &[Fact<'static>]) -> GenResult<Vec<NodeId>> {
    let mut nodes = vec![];
    for fact in facts {
        let expression = match fact {
            Fact::Module { name, location } => {
                nodes.extend(get_fact_modules(generation, name, *location));
                continue;
            }
            Fact::Expression(expression) => expression,
        };
        let at_reference;
        let reference = if matches!(expression.kind, ExpressionKind::ExceptAt) {
            at_reference = create_identifier("@", expression.location);
            &at_reference
        } else {
            expression
        };
        let is_general = get_selector_items(reference).is_some_and(|items| is_general_id(&items));
        if !is_general {
            nodes.push(generate_expression(generation, expression)?);
            continue;
        }
        let node = generate_selector(generation, reference, 0, true, false, None)?;
        if matches!(generation.arena.node(node).kind, NodeKind::ThmOrAssumpDef(_)) {
            return Err(GenerationError::Syntax("Expected a fact".to_string()));
        }
        nodes.push(node);
    }
    Ok(nodes)
}

fn get_def_entry_binder(file: &SourceFile<'_, 'static>, expression: &Expression<'static>) -> Option<Expression<'static>> {
    if expression.parenthesized.is_some() {
        return None;
    }
    let (name, range) = match &expression.kind {
        ExpressionKind::UnboundedQuantifier { names, name_ranges, .. } => (names[0], name_ranges.first().copied()),
        ExpressionKind::Choose { pattern: BoundPattern::Name { name, ranges }, .. } => (*name, ranges.first().copied()),
        ExpressionKind::SetFilter { bound, .. } => match &bound.pattern {
            BoundPattern::Name { name, ranges } => (*name, ranges.first().copied()),
            BoundPattern::Tuple { .. } => return None,
        },
        _ => return None,
    };
    let range = range?;
    let (line, column) = get_range_start(file, range);
    Some(Expression {
        kind: ExpressionKind::Identifier { name: Cow::Borrowed(name), spelling: None, selector_ranges: None },
        location: SourceLocation { line, column, range: Some(range) },
        parenthesized: None,
    })
}

fn generate_defs(
    generation: &mut Generation<'_>,
    defs: &[Fact<'static>],
    def_errors: Option<&DefErrors<'static>>,
) -> GenResult<Vec<NodeId>> {
    let file = generation.file;
    let mut nodes = vec![];
    for (index, fact) in defs.iter().enumerate() {
        let expression = match fact {
            Fact::Module { name, location } => {
                nodes.extend(get_fact_modules(generation, name, *location));
                continue;
            }
            Fact::Expression(expression) => expression,
        };
        let entry_errors = def_errors
            .and_then(|errors| errors.iter().find(|entry| entry.0 == index))
            .map_or(&[][..], |entry| entry.1.as_slice());
        for error in entry_errors {
            generation.add_error_at(error.location, error.message.clone());
        }
        if !entry_errors.is_empty() {
            continue;
        }
        let location = get_location(file, expression);
        let binder = get_def_entry_binder(file, expression);
        let reference = match (&binder, &expression.kind) {
            (Some(binder), _) => binder.clone(),
            (None, ExpressionKind::OperatorReference { operator, .. }) => create_identifier(operator, expression.location),
            (None, _) => expression.clone(),
        };
        // Deviation from SANY: Generator#genIdToSelector throws an internal error on the arguments of a name after a prefix, as in DEF A!B(1); tla-ts passes them to the selector, which rejects them.
        let symbol = generate_selector(generation, &reference, -1, false, true, Some(location))?;
        let is_definition = match &generation.arena.node(symbol).kind {
            NodeKind::OpDef(_) => true,
            NodeKind::ThmOrAssumpDef(definition) => !definition.name.starts_with('<'),
            _ => false,
        };
        if !is_definition {
            generation.add_error_at(location, "DEF clause entry should describe a defined operator.".to_string());
            continue;
        }
        nodes.push(symbol);
    }
    Ok(nodes)
}

fn check_keyword_only(generation: &mut Generation<'_>, is_only: bool, count: usize, location: Location) {
    if is_only || count > 0 {
        return;
    }
    generation.add_error_at(location, "Empty BY, USE, or HIDE".to_string());
}

pub fn generate_use_or_hide(
    generation: &mut Generation<'_>,
    use_or_hide: &UseOrHide<'static>,
    step_location: Option<Location>,
) -> GenResult<NodeId> {
    let location = get_unit_location(generation.file, use_or_hide.location);
    let facts = &use_or_hide.facts;
    check_keyword_only(generation, use_or_hide.is_only, facts.facts.len() + facts.defs.len(), location);
    let fact_nodes = generate_facts(generation, &facts.facts)?;
    let defs = generate_defs(generation, &facts.defs, facts.def_errors.as_ref())?;
    if fact_nodes.len() + defs.len() == 0 {
        generation.add_error_at(location, "Empty USE or HIDE statement.".to_string());
    }
    if use_or_hide.is_hide {
        for fact in &fact_nodes {
            let node = generation.arena.node(*fact);
            let Some(application) = node.appl() else {
                continue;
            };
            if matches!(generation.arena.node(application.operator).kind, NodeKind::ThmOrAssumpDef(_)) {
                continue;
            }
            // Deviation from SANY: UseOrHideNode#factCheck crashes on a fact whose operator Generator#generateExpression could not resolve, where tla-ts reports it like a null node.
            let fact_location = application.location;
            generation.add_error_at(
                fact_location,
                "The only expression allowed as a fact in a HIDE is \nthe name of a theorem, assumption, or step.".to_string(),
            );
        }
    }
    let id = generation.get_id();
    Ok(generation.arena.create(
        id,
        NodeKind::UseOrHide {
            facts: fact_nodes,
            defs,
            is_only: use_or_hide.is_only,
            is_hide: use_or_hide.is_hide,
            location: step_location.unwrap_or(location),
        },
    ))
}

fn generate_new_symbol(generation: &mut Generation<'_>, symbol: &NewSymbol<'static>) -> GenResult<NodeId> {
    let file = generation.file;
    let span = get_unit_span(file, symbol.location);
    let set = match &symbol.set {
        Some(set) => Some(generate_expression(generation, set)?),
        None => None,
    };
    let name_index = find_name_or_keyword(file, span.start, symbol.name);
    let (decl_kind, level) = get_new_symbol_kind(symbol.level);
    let id = generation.get_id();
    let mut fields = generation.arena.create_level_fields(id);
    fields.level_checked = 1;
    fields.level = level;
    let declaration = generation.arena.add(
        fields,
        NodeKind::OpDecl {
            name: resolve_synonym(symbol.name).into_owned(),
            arity: symbol.arity as i32,
            decl_kind,
            location: get_span_location(file, get_operator_span(file, name_index, symbol.arity as i32)),
        },
    );
    add_symbol(generation, declaration);
    let id = generation.get_id();
    Ok(generation.arena.create(id, NodeKind::NewSymb { declaration, set, location: get_span_location(file, span) }))
}

fn generate_assume_prove(
    generation: &mut Generation<'_>,
    assume_prove: &AssumeProve<'static>,
    depth: usize,
    goal: Option<bool>,
) -> GenResult<NodeId> {
    let file = generation.file;
    let span = get_unit_span(file, assume_prove.location);
    let is_boxed = assume_prove.is_boxed;
    let assume_location =
        get_span_location(file, TokenSpan { start: span.start, end: if is_boxed { span.start + 1 } else { span.start } });
    if is_boxed != assume_prove.is_prove_boxed {
        generation.add_error_at(
            assume_location,
            if is_boxed {
                "[]ASSUME matched by PROVE instead of []PROVE".to_string()
            } else {
                "ASSUME matched by []PROVE instead of PROVE".to_string()
            },
        );
    }
    // SANY numbers the AssumeProveNode before it generates its clauses.
    let id = generation.get_id();
    if depth > 1 {
        let context = generation.arena.new_context();
        generation.state.contexts.push(context);
    }
    if is_boxed
        && generation.state.contexts.iter().any(|context| generation.state.assume_contexts.contains(context))
    {
        generation.add_error_at(
            assume_location,
            "[]ASSUME used within the scope of an ordinary ASSUME's assumptions".to_string(),
        );
    }
    if !is_boxed {
        let context = generation.get_top_context();
        generation.state.assume_contexts.insert(context);
    }
    generation.scopes.push(AssumeProveScope {
        is_declared_before: vec![false],
        has_goal: goal.is_some(),
        is_suffices: goal.unwrap_or(false),
        is_in_proof: true,
    });
    let scope = generation.scopes.len() - 1;
    set_depth(generation, depth);
    set_declared(generation, depth, false);
    if depth == 1 {
        generation.state.assume_prove_state.goal = goal.map(|_is_suffices| scope);
        generation.state.assume_prove_state.goal_clause = 0;
    }
    let mut assumptions = Vec::with_capacity(assume_prove.assumptions.len());
    for (index, assumption) in assume_prove.assumptions.iter().enumerate() {
        let is_new = matches!(assumption, Hypothesis::NewSymbol(_));
        let node = match assumption {
            Hypothesis::AssumeProve(inner) => match &inner.label {
                Some(label) => generate_label(
                    generation,
                    label.name,
                    get_unit_location(file, label.location),
                    |generation| generate_assume_prove(generation, inner, depth + 1, None),
                    |_generation| Ok(vec![]),
                )?,
                None => generate_assume_prove(generation, inner, depth + 1, None)?,
            },
            Hypothesis::NewSymbol(symbol) => generate_new_symbol(generation, symbol)?,
            Hypothesis::Expression(expression) => generate_expression(generation, expression)?,
        };
        set_depth(generation, depth);
        if is_new {
            set_declared(generation, depth, true);
        }
        let before = &mut generation.scopes[scope].is_declared_before;
        let previous = before[index];
        before.push(previous || is_new);
        if depth == 1 {
            generation.state.assume_prove_state.goal_clause += 1;
        }
        assumptions.push(node);
    }
    let conclusion = generate_expression(generation, &assume_prove.conclusion)?;
    if depth > 1 {
        generation.state.contexts.pop();
    }
    set_depth(generation, depth - 1);
    if depth == 1 {
        generation.state.assume_prove_state.goal = None;
    }
    let is_suffices = generation.scopes[scope].is_suffices;
    let node = generation.arena.create(
        id,
        NodeKind::AssumeProve {
            assumptions,
            goal: conclusion,
            is_suffices,
            is_boxed,
            location: get_span_location(file, span),
        },
    );
    generation.assume_prove_scopes.insert(node, scope);
    Ok(node)
}

fn set_depth(generation: &mut Generation<'_>, depth: usize) {
    generation.state.assume_prove_state.depth = depth;
}

fn set_declared(generation: &mut Generation<'_>, depth: usize, is_declared: bool) {
    let declared = &mut generation.state.assume_prove_state.is_declared;
    if declared.len() <= depth {
        declared.resize(depth + 1, false);
    }
    declared[depth] = is_declared;
}

fn create_theorem_definition(
    generation: &mut Generation<'_>,
    id: i32,
    name: &str,
    body: NodeId,
    location: Location,
    labels: Labels,
    is_theorem: bool,
) -> NodeId {
    let module = generation.state.current_module;
    generation.arena.create(
        id,
        NodeKind::ThmOrAssumpDef(Box::new(ThmOrAssumpDef {
            name: name.to_string(),
            is_theorem,
            body,
            params: vec![],
            is_local: false,
            location,
            module,
            source: None,
            labels,
            is_leibniz_arg: vec![],
            is_leibniz: false,
            op_level_cond: vec![],
            max_levels: vec![],
            weights: vec![],
            min_max_level: vec![],
        })),
    )
}

fn generate_leaf_proof(generation: &mut Generation<'_>, proof: &Proof<'static>) -> GenResult<NodeId> {
    let (location, by) = match proof {
        Proof::By { is_only, facts, location, .. } => (*location, Some((*is_only, facts))),
        Proof::Obvious { location, .. } | Proof::Omitted { location, .. } => (*location, None),
        Proof::Steps { .. } => unreachable!("a leaf proof"),
    };
    let location = get_unit_location(generation.file, location);
    let mut facts = vec![];
    let mut defs = vec![];
    if let Some((is_only, by_facts)) = by {
        check_keyword_only(generation, is_only, by_facts.facts.len() + by_facts.defs.len(), location);
        facts = generate_facts(generation, &by_facts.facts)?;
        defs = generate_defs(generation, &by_facts.defs, by_facts.def_errors.as_ref())?;
        // The UseOrHideNode SANY makes of a BY proof's facts and definitions.
        generation.get_id();
        if facts.len() + defs.len() == 0 {
            generation.add_error_at(location, "Empty BY".to_string());
        }
    }
    let id = generation.get_id();
    Ok(generation.arena.create(
        id,
        NodeKind::LeafProof {
            facts,
            defs,
            is_omitted: matches!(proof, Proof::Omitted { .. }),
            is_only: by.is_some_and(|by| by.0),
            location,
        },
    ))
}

fn generate_step_body(
    generation: &mut Generation<'_>,
    body: &StepBody<'static>,
    body_span: TokenSpan,
) -> GenResult<Option<NodeId>> {
    let file = generation.file;
    let body_location = get_span_location(file, body_span);
    let unary = |generation: &mut Generation<'_>, name: &str, expression: &Expression<'static>| {
        let operand = generate_expression(generation, expression)?;
        Ok(Some(apply_builtin(generation, name, vec![Some(operand)], body_location, OpApplBinding::default())))
    };
    match body {
        StepBody::Have(expression) => unary(generation, "$Have", expression),
        StepBody::Case(expression) => unary(generation, "$Pfcase", expression),
        StepBody::Witness(expressions) => {
            let mut operands = Vec::with_capacity(expressions.len());
            for witness in expressions {
                operands.push(Some(generate_expression(generation, witness)?));
            }
            Ok(Some(apply_builtin(generation, "$Witness", operands, body_location, OpApplBinding::default())))
        }
        StepBody::Qed => Ok(Some(apply_builtin(generation, "$Qed", vec![], body_location, OpApplBinding::default()))),
        StepBody::Take { names, bounds, .. } | StepBody::Pick { names, bounds, .. } => {
            let pick_body = match body {
                StepBody::Pick { body, .. } => Some(body),
                _ => None,
            };
            let name = if pick_body.is_some() { "$Pick" } else { "$Take" };
            if pick_body.is_some() {
                let context = generation.arena.new_context();
                generation.state.contexts.push(context);
            }
            let get_operands = |generation: &mut Generation<'_>, params: Vec<NodeId>| -> GenResult<Vec<Option<NodeId>>> {
                match pick_body {
                    Some(pick_body) => Ok(vec![Some(generate_with_params(generation, params, pick_body)?)]),
                    None => Ok(vec![]),
                }
            };
            if !bounds.is_empty() {
                let symbols = generate_bounds(generation, bounds, body_span.start)?;
                let operands = get_operands(generation, symbols.get_flat())?;
                return Ok(Some(apply_builtin(generation, name, operands, body_location, symbols.into_binding(None))));
            }
            let indexes = find_name_tokens(file, body_span.start, body_span.end + 1, names);
            let unbounded: Vec<NodeId> = names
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
            let operands = get_operands(generation, unbounded.clone())?;
            Ok(Some(apply_builtin(
                generation,
                name,
                operands,
                body_location,
                OpApplBinding { unbounded: Some(unbounded), ..OpApplBinding::default() },
            )))
        }
        _ => Ok(None),
    }
}

struct AtStep<'e> {
    operator: Cow<'static, str>,
    at: &'e Expression<'static>,
    right: &'e Expression<'static>,
}

fn get_at_steps<'e>(steps: &'e [ProofStep<'static>]) -> HashMap<usize, AtStep<'e>> {
    let mut at_steps = HashMap::new();
    let mut is_previous_infix = false;
    for (index, step) in steps.iter().enumerate() {
        let StepBody::Assert { is_suffices, statement: Statement::Expression(statement) } = &step.body else {
            is_previous_infix = false;
            continue;
        };
        // SANY keeps the right side of the step before a SUFFICES step for an @ after it.
        if *is_suffices {
            continue;
        }
        let infix: Option<(Cow<'static, str>, &[Expression<'static>])> = if statement.parenthesized.is_some() {
            None
        } else {
            match &statement.kind {
                ExpressionKind::Apply { operator, args, arguments_range: None, .. } if args.len() == 2 => {
                    Some((operator.clone(), args.as_slice()))
                }
                ExpressionKind::Junction { junction, operands, is_bulleted: false, .. } => Some((
                    Cow::Borrowed(if *junction == Junction::And { "\\land" } else { "\\lor" }),
                    operands.as_slice(),
                )),
                _ => None,
            }
        };
        if let Some((operator, operands)) = &infix {
            let left_operand = (operands.len() == 2).then(|| &operands[0]);
            if let Some(left_operand) = left_operand {
                if is_previous_infix
                    && matches!(left_operand.kind, ExpressionKind::ExceptAt)
                    && left_operand.parenthesized.is_none()
                {
                    at_steps.insert(index, AtStep { operator: operator.clone(), at: left_operand, right: &operands[1] });
                }
            }
        }
        is_previous_infix = infix.is_some();
    }
    at_steps
}

fn get_step_kind_name(body: &StepBody<'_>) -> &'static str {
    match body {
        StepBody::UseOrHide(use_or_hide) => {
            if use_or_hide.is_hide {
                "Hide"
            } else {
                "Use"
            }
        }
        StepBody::Instance(_) => "Instance",
        StepBody::Define { .. } => "Define",
        StepBody::Have(_) => "Have",
        StepBody::Take { .. } => "Take",
        StepBody::Witness(_) => "Witness",
        StepBody::Pick { .. } => "Pick",
        StepBody::Case(_) => "Case",
        StepBody::Assert { .. } => "Assert",
        StepBody::Qed => "Qed",
    }
}

fn generate_other_step(
    generation: &mut Generation<'_>,
    body: &StepBody<'static>,
    step_span: TokenSpan,
    body_span: TokenSpan,
    instances: &mut Vec<NodeId>,
) -> GenResult<Option<NodeId>> {
    let file = generation.file;
    match body {
        StepBody::Define { definitions, .. } => {
            let mut defs = Vec::with_capacity(definitions.len());
            for definition in definitions {
                let mut defined = vec![];
                let is_instance = matches!(definition, DefinitionUnit::Instance(_));
                match definition {
                    DefinitionUnit::Instance(instance) => {
                        process_module_definition(generation, instance, Some(&mut defined), Some(instances))?
                    }
                    DefinitionUnit::Definition(Definition::Function(function)) => {
                        process_function(generation, function, Some(&mut defined))?
                    }
                    DefinitionUnit::Definition(Definition::Operator(operator)) => {
                        process_operator(generation, operator, Some(&mut defined))?
                    }
                }
                let last = if is_instance { defined.last() } else { defined.first() };
                let last = last.copied().filter(|last| matches!(generation.arena.node(*last).kind, NodeKind::OpDef(_)));
                let Some(last) = last else {
                    return Err(GenerationError::Syntax("A DEFINE step defines no operator".to_string()));
                };
                defs.push(last);
            }
            let id = generation.get_id();
            Ok(Some(generation.arena.create(id, NodeKind::DefStep { defs, location: get_span_location(file, body_span) })))
        }
        StepBody::UseOrHide(use_or_hide) => {
            Ok(Some(generate_use_or_hide(generation, use_or_hide, Some(get_span_location(file, step_span)))?))
        }
        StepBody::Instance(instance) => {
            Ok(Some(generate_instance(generation, instance, false, Some(get_span_location(file, body_span)))?))
        }
        _ => Ok(None),
    }
}

fn get_operand(generation: &Generation<'_>, node: NodeId, index: usize) -> Option<NodeId> {
    generation.arena.node(node).appl().and_then(|application| application.operands.get(index).copied().flatten())
}

fn generate_proof(generation: &mut Generation<'_>, proof: &Proof<'static>) -> GenResult<NodeId> {
    let Proof::Steps { level, steps, location } = proof else {
        return generate_leaf_proof(generation, proof);
    };
    let file = generation.file;
    let proof_context = generation.arena.new_context();
    generation.state.contexts.push(proof_context);
    let mut instances = vec![];
    let mut suffices_contexts = vec![];
    let at_steps = get_at_steps(steps);
    let mut previous_right: Option<NodeId> = None;
    let mut step_nodes = Vec::with_capacity(steps.len());
    for (step_index, step) in steps.iter().enumerate() {
        let step_span = get_unit_span(file, step.location);
        let head_span = get_range_span(file, step.head);
        let body_span = TokenSpan { start: head_span.start + 1, end: head_span.end };
        let body = &step.body;
        if step.name.is_some() && (step.token.starts_with("<*>") || step.token.starts_with("<+>")) {
            generation.add_error_at(
                get_token_location(file, step_span.start),
                "<*> and <+> cannot be used for a named step.".to_string(),
            );
        }
        if step.name.is_some() {
            push_label_scope(generation);
        }
        let definition_id = step.name.as_ref().map(|_name| generation.get_id());
        if !matches!(body, StepBody::Assert { .. }) {
            previous_right = None;
        }
        if let Some(other_step) = generate_other_step(generation, body, step_span, body_span, &mut instances)? {
            if let Some(name) = &step.name {
                let labels = pop_labels(generation);
                let mut op_def = new_op_def(generation, name.clone(), get_span_location(file, step_span), None);
                op_def.def_kind = DefKind::NumberedProofStep;
                op_def.labels = labels;
                op_def.step = Some(other_step);
                let node = add_op_def(generation, op_def);
                add_symbol(generation, node);
            }
            step_nodes.push(other_step);
            continue;
        }
        let (is_assume_prove, is_suffices) = match body {
            StepBody::Assert { is_suffices, statement } => {
                (matches!(statement, Statement::AssumeProve(_)), *is_suffices)
            }
            _ => (false, false),
        };
        if is_assume_prove {
            previous_right = None;
        }
        let assume_context = generation.arena.new_context();
        let step_body = match body {
            StepBody::Assert { statement: Statement::AssumeProve(statement), .. } => {
                let goal = step.name.as_ref().map(|_name| is_suffices);
                let node = with_existing_context(generation, assume_context, |generation| {
                    generate_assume_prove(generation, statement, 1, goal)
                })?;
                if let NodeKind::AssumeProve { is_suffices: node_is_suffices, .. } = &mut generation.arena.node_mut(node).kind
                {
                    *node_is_suffices = is_suffices;
                }
                Some(node)
            }
            StepBody::Assert { statement: Statement::Expression(statement), .. } if is_suffices => {
                let expression = generate_expression(generation, statement)?;
                Some(apply_builtin(
                    generation,
                    "$Suffices",
                    vec![Some(expression)],
                    get_span_location(file, body_span),
                    OpApplBinding::default(),
                ))
            }
            StepBody::Assert { statement: Statement::Expression(statement), .. } => {
                let at_step = at_steps.get(&step_index).filter(|_at_step| previous_right.is_some());
                // SANY generates an @ step's right side before the $Nop that stands for its @.
                let expression = match at_step {
                    Some(at_step) => {
                        let at_right = generate_expression(generation, at_step.right)?;
                        let statement_location = get_location(file, statement);
                        let operator = resolve_name(generation, &at_step.operator, statement_location)?;
                        let nop = apply_builtin(
                            generation,
                            "$Nop",
                            vec![previous_right],
                            get_location(file, at_step.at),
                            OpApplBinding::default(),
                        );
                        create_op_appl(
                            generation,
                            operator,
                            vec![Some(nop), Some(at_right)],
                            statement_location,
                            OpApplBinding::default(),
                        )
                    }
                    None => generate_expression(generation, statement)?,
                };
                previous_right = get_operand(generation, expression, 1);
                Some(expression)
            }
            _ => generate_step_body(generation, body, body_span)?,
        };
        let Some(step_body) = step_body else {
            return Err(GenerationError::Syntax(format!("Unexpected proof step {}", get_step_kind_name(body))));
        };
        let pick_context =
            if matches!(body, StepBody::Pick { .. }) { generation.state.contexts.pop() } else { None };
        let definition = match (&step.name, definition_id) {
            (Some(name), Some(definition_id)) => {
                let location =
                    get_token_location(file, get_token_index(file, step.location.line, step.location.column));
                let labels = pop_labels(generation);
                Some(create_theorem_definition(generation, definition_id, name, step_body, location, labels, true))
            }
            _ => None,
        };
        if let Some(definition) = definition {
            add_symbol(generation, definition);
        }
        let is_scoped = is_assume_prove && !is_suffices;
        if is_scoped {
            generation.state.contexts.push(assume_context);
        }
        let step_proof = match &step.proof {
            Some(proof) => Some(generate_proof(generation, proof)?),
            None => None,
        };
        if is_scoped {
            generation.state.contexts.pop();
        }
        end_proof(generation, step_body);
        if is_assume_prove && is_suffices {
            suffices_contexts.push(assume_context);
            generation.state.contexts.push(assume_context);
        }
        if let Some(pick_context) = pick_context {
            for symbol in generation.arena.context(pick_context).symbols.clone() {
                add_symbol(generation, symbol);
            }
        }
        let id = generation.get_id();
        step_nodes.push(generation.arena.create(
            id,
            NodeKind::Theorem {
                definition,
                body: step_body,
                proof: step_proof,
                is_suffices,
                location: get_span_location(file, step_span),
            },
        ));
    }
    for _context in &suffices_contexts {
        if let Some(context) = generation.state.contexts.pop() {
            for symbol in generation.arena.context(context).symbols.clone() {
                generation.arena.add_to_context(proof_context, symbol);
            }
        }
    }
    generation.state.contexts.pop();
    let id = generation.get_id();
    Ok(generation.arena.create(
        id,
        NodeKind::NonLeafProof {
            steps: step_nodes,
            instances,
            proof_level: *level,
            location: get_unit_location(file, *location),
        },
    ))
}

pub fn process_theorem(generation: &mut Generation<'_>, theorem: &Theorem<'static>) -> GenResult<()> {
    let file = generation.file;
    let location = get_unit_location(file, theorem.location);
    let assume_context = generation.arena.new_context();
    let is_assume_prove = matches!(theorem.statement, Statement::AssumeProve(_));
    if theorem.name.is_some() {
        push_label_scope(generation);
    }
    let definition_id = theorem.name.map(|_name| generation.get_id());
    if is_assume_prove {
        generation.state.contexts.push(assume_context);
    }
    let body = match &theorem.statement {
        Statement::AssumeProve(statement) => {
            generate_assume_prove(generation, statement, 1, theorem.name.map(|_name| false))?
        }
        Statement::Expression(expression) => generate_expression(generation, expression)?,
    };
    let definition = match (theorem.name, definition_id) {
        (Some(name), Some(definition_id)) => {
            let labels = pop_labels(generation);
            Some(create_theorem_definition(generation, definition_id, name, body, location, labels, true))
        }
        _ => None,
    };
    if let Some(definition) = definition {
        if is_assume_prove {
            generation.state.contexts.pop();
        }
        add_symbol(generation, definition);
        push_module_definition(generation, definition);
        if is_assume_prove {
            generation.state.contexts.push(assume_context);
        }
    }
    let proof = match &theorem.proof {
        Some(proof) => Some(generate_proof(generation, proof)?),
        None => None,
    };
    if is_assume_prove {
        generation.state.contexts.pop();
    }
    end_proof(generation, body);
    let id = generation.get_id();
    let node =
        generation.arena.create(id, NodeKind::Theorem { definition, body, proof, is_suffices: false, location });
    push_top_level(generation, node);
    Ok(())
}

fn push_module_definition(generation: &mut Generation<'_>, node: NodeId) {
    let module = generation.state.current_module;
    generation.arena.node_mut(module).module_mut().expect("a module").definitions.push(node);
}

fn push_top_level(generation: &mut Generation<'_>, node: NodeId) {
    let module = generation.state.current_module;
    generation.arena.node_mut(module).module_mut().expect("a module").top_level.push(node);
}

pub fn process_assumption(generation: &mut Generation<'_>, assumption: &Assumption<'static>) -> GenResult<()> {
    let location = get_unit_location(generation.file, assumption.location);
    if assumption.name.is_some() {
        push_label_scope(generation);
    }
    let body = generate_expression(generation, &assumption.expression)?;
    let definition = match assumption.name {
        Some(name) => {
            let id = generation.get_id();
            let labels = pop_labels(generation);
            Some(create_theorem_definition(generation, id, name, body, location, labels, false))
        }
        None => None,
    };
    if let Some(definition) = definition {
        add_symbol(generation, definition);
        push_module_definition(generation, definition);
    }
    let id = generation.get_id();
    let node = generation.arena.create(id, NodeKind::Assume { definition, body, location });
    push_top_level(generation, node);
    Ok(())
}
