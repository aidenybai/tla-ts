use crate::ast::{Declaration, Definition, FunctionDefinition, Instance, Location as SourceLocation, OperatorDefinition};
use crate::sany::generation::{
    add_op_def, add_symbol, apply_builtin, create_formal_param, create_op_appl, create_op_arg, format_location_of,
    get_location, get_module, get_unit_location, get_unit_span, is_parameter_free, match_arguments, new_op_def,
    pop_labels, push_label_scope, resolve_symbol, set_recursion_fields, GenResult, Generation, OpApplBinding,
    TEMPORAL_LEVEL,
};
use crate::sany::generator_expressions::{
    generate_bounds, generate_expression, generate_operator_argument, generate_with_params,
    with_context, with_existing_context,
};
use crate::sany::nodes::{
    get_symbol_arity, DefKind, Location, NodeId, NodeKind, Subst, ThmOrAssumpDef, CONSTANT_DECL_KIND,
    VARIABLE_DECL_KIND,
};
use crate::sany::source::{
    find_token, get_expression_span, get_matching_index, get_pre_comments, get_span_location, get_token_index,
    get_token_location, get_token_source, is_token, SourceFile, TokenSpan,
};
use crate::sany::synonyms::resolve_synonym;

pub struct LocatedDefinition {
    location: SourceLocation,
    is_local: bool,
}

impl From<&Definition<'_>> for LocatedDefinition {
    fn from(definition: &Definition<'_>) -> Self {
        match definition {
            Definition::Operator(definition) => definition.into(),
            Definition::Function(definition) => definition.into(),
        }
    }
}

impl From<&OperatorDefinition<'_>> for LocatedDefinition {
    fn from(definition: &OperatorDefinition<'_>) -> Self {
        LocatedDefinition { location: definition.location, is_local: definition.is_local }
    }
}

impl From<&FunctionDefinition<'_>> for LocatedDefinition {
    fn from(definition: &FunctionDefinition<'_>) -> Self {
        LocatedDefinition { location: definition.location, is_local: definition.is_local }
    }
}

impl From<&Instance<'_>> for LocatedDefinition {
    fn from(instance: &Instance<'_>) -> Self {
        LocatedDefinition { location: instance.location, is_local: instance.is_local }
    }
}

fn get_params(
    generation: &mut Generation<'_>,
    params: &[Declaration<'static>],
    is_added: bool,
) -> Vec<NodeId> {
    let file = generation.file;
    params
        .iter()
        .map(|param| {
            let index = get_token_index(file, param.location.line, param.location.column);
            let param_span = get_operator_span(file, index, param.arity as i32);
            let is_prefix = param.arity == 1 && is_token(file, index + 1, "_");
            let name = if is_prefix {
                file.token(index).spelling.unwrap_or(param.name).to_string()
            } else {
                resolve_synonym(param.name).into_owned()
            };
            create_formal_param(generation, name, param.arity as i32, Some(get_span_location(file, param_span)), is_added)
        })
        .collect()
}

pub fn get_definition_span(file: &SourceFile<'_, 'static>, definition: LocatedDefinition) -> TokenSpan {
    let span = get_unit_span(file, definition.location);
    if definition.is_local && !is_token(file, span.start, "LOCAL") && is_token(file, span.start - 1, "LOCAL") {
        TokenSpan { start: span.start - 1, end: span.end }
    } else {
        span
    }
}

fn push_definition(generation: &mut Generation<'_>, node: NodeId) {
    let module = generation.state.current_module;
    generation.arena.node_mut(module).module_mut().expect("a module").definitions.push(node);
}

fn is_pending_recursive(generation: &Generation<'_>, existing: Option<NodeId>) -> bool {
    existing
        .and_then(|existing| generation.arena.node(existing).op_def())
        .is_some_and(|definition| definition.in_recursive && !definition.is_defined)
}

pub fn process_operator(
    generation: &mut Generation<'_>,
    definition: &OperatorDefinition<'static>,
    mut definitions: Option<&mut Vec<NodeId>>,
) -> GenResult<()> {
    let file = generation.file;
    let span = get_definition_span(file, definition.into());
    let location = get_span_location(file, span);
    let name = resolve_synonym(definition.name).into_owned();
    let (params, body, existing) = with_context(generation, |generation| {
        let params = get_params(generation, &definition.params, true);
        let existing = resolve_symbol(generation, &name);
        if is_pending_recursive(generation, existing) {
            let existing = existing.expect("an existing definition");
            let existing_definition = generation.arena.node(existing).op_def().expect("an operator definition");
            // Deviation from SANY: Generator#processOperator compares only the last parameter's arity with the RECURSIVE declaration's.
            let is_matching = existing_definition.params.as_ref().is_some_and(|existing_params| existing_params.len() == params.len())
                && params.iter().all(|param| get_symbol_arity(generation.arena.node(*param)) == 0);
            if existing_definition.let_in_level != generation.state.cur_level {
                generation.add_error_at(location, format!("Recursive operator {name} defined at wrong LET/IN level."));
            } else {
                if !is_matching {
                    let existing_name = existing_definition.name.clone();
                    generation.add_error_at(
                        location,
                        format!("Definition of {existing_name} has different arity than its RECURSIVE declaration."),
                    );
                }
                generation.arena.node_mut(existing).op_def_mut().expect("an operator definition").params =
                    Some(params.clone());
            }
        } else if existing.is_some() {
            generation.add_error_at(location, format!("Operator {name} already defined or declared."));
        }
        push_label_scope(generation);
        let body = generate_expression(generation, &definition.body)?;
        Ok((params, body, existing))
    })?;
    let labels = pop_labels(generation);
    let pre_comments = get_pre_comments(file, span.start);
    let cur_level = generation.state.cur_level;
    let recursive = existing.filter(|existing| {
        generation.arena.node(*existing).op_def().is_some_and(|existing| {
            existing.in_recursive && !existing.is_defined && existing.let_in_level == cur_level
        })
    });
    if let Some(existing) = recursive {
        let node = generation.arena.node_mut(existing).op_def_mut().expect("an operator definition");
        node.weights = vec![0; params.len()];
        node.max_levels = vec![TEMPORAL_LEVEL; params.len()];
        node.is_leibniz_arg = Some(vec![true; params.len()]);
        node.labels = labels;
        end_op_def_node(generation, existing, body, location, pre_comments, definition.is_local);
        push_definition(generation, existing);
        if let Some(definitions) = definitions.as_mut() {
            definitions.push(existing);
        }
        return Ok(());
    }
    let mut op_def = new_op_def(generation, name, location, Some(params));
    op_def.body = Some(body);
    op_def.is_local = definition.is_local;
    op_def.pre_comments = pre_comments;
    op_def.labels = labels;
    let node = add_op_def(generation, op_def);
    add_symbol(generation, node);
    set_recursion_fields(generation, node);
    push_definition(generation, node);
    if let Some(definitions) = definitions.as_mut() {
        definitions.push(node);
    }
    Ok(())
}

fn end_op_def_node(
    generation: &mut Generation<'_>,
    node: NodeId,
    body: NodeId,
    location: Location,
    pre_comments: Vec<String>,
    is_local: bool,
) {
    let definition = generation.arena.node_mut(node).op_def_mut().expect("an operator definition");
    definition.is_defined = true;
    definition.body = Some(body);
    definition.location = location;
    definition.pre_comments = pre_comments;
    // Deviation from SANY: Generator#startOpDefNode makes a RECURSIVE operator non-LOCAL, and endOpDefNode never applies its definition's LOCAL, so the operator leaks to every extending module.
    definition.is_local = is_local;
    // Deviation from SANY: Generator#endOpDefNode throws WrongInvocationException once unresolvedSum is negative, as after an inner module's checkForUndefinedRecursiveOps subtracted the outer module's open RECURSIVE operators.
    if definition.in_recursive {
        let level = generation.state.cur_level;
        let count = generation.recursion.get_unresolved(level);
        generation.recursion.set_unresolved(level, count - 1);
        generation.recursion.unresolved_sum -= 1;
    }
}

pub fn process_function(
    generation: &mut Generation<'_>,
    definition: &FunctionDefinition<'static>,
    mut definitions: Option<&mut Vec<NodeId>>,
) -> GenResult<()> {
    let file = generation.file;
    let span = get_definition_span(file, definition.into());
    let location = get_span_location(file, span);
    let context = generation.arena.new_context();
    let name_index = if definition.is_local { span.start + 1 } else { span.start };
    let bounds = with_existing_context(generation, context, |generation| {
        generate_bounds(generation, &definition.bounds, name_index + 1)
    })?;
    let existing = with_existing_context(generation, context, |generation| Ok(resolve_symbol(generation, definition.name)))?;
    let recursion_param = with_existing_context(generation, context, |generation| {
        Ok(create_formal_param(generation, definition.name.to_string(), 0, Some(location), existing.is_none()))
    })?;
    let flat_params = bounds.get_flat();
    let node = apply_builtin(
        generation,
        "$NonRecursiveFcnSpec",
        vec![],
        location,
        bounds.into_binding(Some(vec![recursion_param])),
    );
    let is_pending = is_pending_recursive(generation, existing);
    let cur_level = generation.state.cur_level;
    let is_recursive = is_pending
        && existing
            .and_then(|existing| generation.arena.node(existing).op_def())
            .is_some_and(|existing| existing.let_in_level == cur_level);
    if is_recursive {
        let existing_definition = generation.arena.node(existing.expect("a definition")).op_def().expect("a definition");
        if existing_definition.arity != 0 {
            let existing_name = existing_definition.name.clone();
            generation.add_error_at(
                location,
                format!("Function {existing_name} has operator arguments in its RECURSIVE declaration."),
            );
        }
    } else if is_pending {
        generation.add_error_at(location, format!("Recursive function {} defined at wrong LET/IN level.", definition.name));
    } else if existing.is_some() {
        generation.add_error_at(location, format!("Function name `{}' already defined or declared.", definition.name));
    }
    let pre_comments = get_pre_comments(file, span.start);
    let definition_node = match existing {
        None => {
            let mut op_def = new_op_def(generation, definition.name.to_string(), location, Some(vec![]));
            op_def.body = Some(node);
            op_def.is_local = definition.is_local;
            op_def.pre_comments = pre_comments.clone();
            Some(add_op_def(generation, op_def))
        }
        Some(existing)
            if generation.arena.node(existing).op_def().is_some() && (is_recursive || !is_pending) =>
        {
            Some(existing)
        }
        Some(_) => None,
    };
    if is_recursive {
        let existing = existing.expect("a definition");
        if generation.arena.node(existing).op_def().expect("a definition").arity == 0 {
            end_op_def_node(generation, existing, node, location, pre_comments, definition.is_local);
        }
    } else if let (None, Some(definition_node)) = (existing, definition_node) {
        add_symbol(generation, definition_node);
        set_recursion_fields(generation, definition_node);
    }
    if let Some(definition_node) = definition_node {
        push_definition(generation, definition_node);
        if let Some(definitions) = definitions.as_mut() {
            definitions.push(definition_node);
        }
    }
    generation.state.functions.push((definition.name.to_string(), node));
    push_label_scope(generation);
    let body = match definition_node {
        None => generate_with_params(generation, flat_params, &definition.body)?,
        Some(_) => with_existing_context(generation, context, |generation| {
            generate_with_params(generation, flat_params, &definition.body)
        })?,
    };
    let labels = pop_labels(generation);
    if let Some(definition_node) = definition_node {
        generation.arena.node_mut(definition_node).op_def_mut().expect("a definition").labels = labels;
    }
    generation.state.functions.pop();
    let application = generation.arena.node_mut(node).appl_mut().expect("an application");
    application.operands = vec![Some(body)];
    let operator = application.operator;
    if generation.arena.node(operator).get_name() == "$NonRecursiveFcnSpec" {
        generation.arena.node_mut(node).appl_mut().expect("an application").unbounded = None;
    }
    Ok(())
}

pub fn process_recursive(generation: &mut Generation<'_>, declarations: &[&Declaration<'static>]) {
    let file = generation.file;
    let level = generation.state.cur_level;
    if generation.recursion.unresolved_sum == 0 {
        generation.recursion.section_count += 1;
    }
    let count = generation.recursion.get_unresolved(level);
    generation.recursion.set_unresolved(level, count + declarations.len() as i64);
    generation.recursion.unresolved_sum += declarations.len() as i64;
    for declaration in declarations {
        let span = get_declaration_span(file, declaration);
        // SANY's buildParameter makes an OpDeclNode here, which takes an id.
        generation.get_id();
        let params: Vec<NodeId> = (0..declaration.arity)
            .map(|_index| create_formal_param(generation, String::new(), 0, None, false))
            .collect();
        let mut op_def = new_op_def(
            generation,
            resolve_synonym(declaration.name).into_owned(),
            get_span_location(file, span),
            Some(params),
        );
        op_def.is_defined = false;
        op_def.in_recursive = true;
        op_def.in_recursive_section = true;
        op_def.recursive_section = generation.recursion.section_count;
        op_def.let_in_level = generation.state.cur_level;
        let node = add_op_def(generation, op_def);
        add_symbol(generation, node);
        generation.state.recursive_declarations.push(node);
        let module = generation.state.current_module;
        generation.arena.node_mut(module).module_mut().expect("a module").op_defs_in_recursive_section.push(node);
    }
}

pub fn check_for_undefined_recursive_ops(generation: &mut Generation<'_>) {
    let level = generation.state.cur_level;
    let count = generation.recursion.get_unresolved(level);
    if count <= 0 {
        return;
    }
    let undefined: Vec<NodeId> = generation
        .state
        .recursive_declarations
        .iter()
        .copied()
        .filter(|node| {
            let definition = generation.arena.node(*node).op_def().expect("a definition");
            definition.let_in_level == level && !definition.is_defined
        })
        .collect();
    for node in undefined {
        let definition = generation.arena.node(node).op_def().expect("a definition");
        let location = definition.location;
        let text = format!("Symbol {} declared in RECURSIVE statement but not defined.", definition.name);
        generation.add_error_at(location, text);
    }
    generation.recursion.unresolved_sum -= count;
}

fn get_decl(generation: &Generation<'_>, node: NodeId) -> (String, i32, i32) {
    match &generation.arena.node(node).kind {
        NodeKind::OpDecl { name, arity, decl_kind, .. } => (name.clone(), *arity, *decl_kind),
        _ => unreachable!("a declaration"),
    }
}

fn check_arity(generation: &mut Generation<'_>, target: NodeId, substitute: NodeId) {
    let (target_name, target_arity, _decl_kind) = get_decl(generation, target);
    let substitute_node = generation.arena.node(substitute);
    let operator = match substitute_node.kind {
        NodeKind::OpArg { op, .. } => Some(op),
        _ => None,
    };
    let arity = operator.map_or(0, |operator| get_symbol_arity(generation.arena.node(operator)));
    let operator_definition = operator.and_then(|operator| generation.arena.node(operator).op_def());
    // Deviation from SANY: Generator#generateSubst checks only the arity of an operator it substitutes and skips OpDefNode#matchingOpArgOperand's check for an operator parameter, so TLC binds that parameter to a value.
    let has_operator_param = operator_definition.is_some_and(|definition| {
        definition
            .params
            .as_ref()
            .is_some_and(|params| params.iter().any(|param| get_symbol_arity(generation.arena.node(*param)) > 0))
    });
    // Deviation from SANY: Generator#checkSubstitutionForCorrectArity accepts a module instance of the right arity, and level checking the substitute then throws a NullPointerException.
    let is_instance = operator_definition.is_some_and(|definition| definition.def_kind == DefKind::ModuleInstance);
    if arity != target_arity || has_operator_param || is_instance {
        let location = substitute_node.get_location().expect("a location");
        generation.add_error_at(
            location,
            format!(
                "An operator must be substituted for symbol '{target_name}', and it must have arity {target_arity}."
            ),
        );
    }
}

fn process_substitutions(
    generation: &mut Generation<'_>,
    instance: &Instance<'static>,
    instancee_context: crate::sany::nodes::ContextId,
    location: Location,
) -> GenResult<Vec<Subst>> {
    let file = generation.file;
    // SANY's processSubst makes a SubstInNode here, which takes an id.
    generation.get_id();
    let declarations: Vec<NodeId> = generation
        .arena
        .context(instancee_context)
        .get_values()
        .into_iter()
        .filter(|symbol| matches!(generation.arena.node(*symbol).kind, NodeKind::OpDecl { .. }))
        .collect();
    let mut substs: Vec<Subst> = vec![];
    for declaration in &declarations {
        let (name, arity, decl_kind) = get_decl(generation, *declaration);
        let Some(symbol) = resolve_symbol(generation, &name) else {
            continue;
        };
        let is_expression = decl_kind == VARIABLE_DECL_KIND || (decl_kind == CONSTANT_DECL_KIND && arity == 0);
        if is_expression {
            match_arguments(generation, symbol, &[], location);
        }
        let expr = if is_expression {
            create_op_appl(generation, symbol, vec![], location, OpApplBinding::default())
        } else {
            create_op_arg(generation, symbol, location)
        };
        substs.push(Subst { op: *declaration, expr, is_implicit: true });
    }
    let span = get_definition_span(file, instance.into());
    let mut cursor = find_token(file, span.start, span.end, "WITH") + 1;
    for substitution in &instance.substitutions {
        let target_index = find_token(file, cursor, span.end, substitution.name);
        if target_index != -1 {
            cursor = get_expression_span(file, &substitution.expression).end + 1;
        }
        // Deviation from SANY: Generator#generateSubst looks a target up as spelled, so it rejects `<= <- G` for a CONSTANT _ <= _.
        let target = generation
            .arena
            .get_context_symbol(instancee_context, &resolve_synonym(substitution.name))
            .filter(|target| matches!(generation.arena.node(*target).kind, NodeKind::OpDecl { .. }));
        let Some(target) = target else {
            let (error_location, identifier) = if target_index == -1 {
                (location, substitution.name.to_string())
            } else {
                (get_token_location(file, target_index), get_token_source(file, target_index).to_string())
            };
            generation.add_error_at(
                error_location,
                format!(
                    "Identifier '{identifier}' is not a legal target of a substitution. \nA legal target must be a declared CONSTANT or VARIABLE in the module being instantiated. \n(Also, check for warnings about multiple declarations of this same identifier.)"
                ),
            );
            continue;
        };
        let (target_name, target_arity, _decl_kind) = get_decl(generation, target);
        let substitute = if target_arity == 0 {
            generate_expression(generation, &substitution.expression)?
        } else {
            generate_operator_argument(generation, &substitution.expression, target)?
        };
        check_arity(generation, target, substitute);
        let existing = substs.iter().position(|subst| get_decl(generation, subst.op).0 == target_name);
        match existing {
            Some(position) if !substs[position].is_implicit => {
                generation.add_error_at(
                    get_location(file, &substitution.expression),
                    format!("Multiple substitutions for symbol '{target_name}' in substitution."),
                );
            }
            Some(position) => {
                substs[position].expr = substitute;
                substs[position].is_implicit = false;
            }
            None => substs.push(Subst { op: target, expr: substitute, is_implicit: false }),
        }
    }
    let implicit: Vec<Subst> = substs.iter().copied().filter(|subst| subst.is_implicit).collect();
    for subst in implicit {
        check_arity(generation, subst.op, subst.expr);
    }
    let module_name = generation.node_name(generation.state.current_module).to_string();
    for declaration in declarations {
        let name = get_decl(generation, declaration).0;
        if substs.iter().any(|subst| get_decl(generation, subst.op).0 == name) {
            continue;
        }
        let declaration_location = format_location_of(&generation.arena, declaration);
        generation.add_error_at(
            location,
            format!(
                "Substitution missing for symbol {name} declared at {declaration_location} \nand instantiated in module {module_name}."
            ),
        );
    }
    Ok(substs)
}

const SUBST_IN_ERROR: &str = "Substitution error, probably due to error \nin module being instantiated.";

pub fn create_subst_in(
    generation: &mut Generation<'_>,
    is_ap: bool,
    substs: Vec<Subst>,
    body: NodeId,
    instantiated_module: NodeId,
    location: Location,
    instantiating_module: Option<NodeId>,
) -> NodeId {
    let instantiating_module = instantiating_module.unwrap_or(generation.state.current_module);
    if generation.arena.node(body).is_absent() {
        generation.add_error_at(
            location,
            if is_ap {
                "Substitution error, probably due to error in module being instantiated.".to_string()
            } else {
                SUBST_IN_ERROR.to_string()
            },
        );
    }
    let id = generation.get_id();
    generation.arena.create(
        id,
        NodeKind::SubstIn { is_ap, substs, body, instantiating_module, instantiated_module, location },
    )
}

fn substitute_body(
    generation: &mut Generation<'_>,
    substs: &[Subst],
    body: Option<NodeId>,
    instantiated_module: NodeId,
    location: Location,
) -> Option<NodeId> {
    match body {
        Some(body) => Some(create_subst_in(generation, false, substs.to_vec(), body, instantiated_module, location, None)),
        None => {
            generation.add_error_at(location, SUBST_IN_ERROR.to_string());
            None
        }
    }
}

// SANY's ThmOrAssumpDefNode constructor calls addSymbol before it sets the node's params, so the symbol table compares arity 0.
fn add_thm_or_assump_def(generation: &mut Generation<'_>, node: NodeId, params: Vec<NodeId>) {
    add_symbol(generation, node);
    if let NodeKind::ThmOrAssumpDef(definition) = &mut generation.arena.node_mut(node).kind {
        definition.params = params;
    }
}

fn get_source(generation: &Generation<'_>, symbol: NodeId) -> NodeId {
    match &generation.arena.node(symbol).kind {
        NodeKind::OpDef(definition) => definition.source.unwrap_or(symbol),
        NodeKind::ThmOrAssumpDef(definition) => definition.source.unwrap_or(symbol),
        _ => symbol,
    }
}

pub fn process_module_definition(
    generation: &mut Generation<'_>,
    instance: &Instance<'static>,
    mut definitions: Option<&mut Vec<NodeId>>,
    instances: Option<&mut Vec<NodeId>>,
) -> GenResult<()> {
    let file = generation.file;
    let span = get_definition_span(file, instance.into());
    let location = get_span_location(file, span);
    let pre_comments = get_pre_comments(file, span.start);
    let name = instance.name.unwrap_or("").to_string();
    let parameter_context = generation.arena.new_context();
    let has_params = !instance.params.is_empty();
    if has_params {
        generation.state.contexts.push(parameter_context);
    }
    let args = get_params(generation, &instance.params, has_params);
    let instancee_module = get_module(generation, instance.module)?;
    let instancee_context = generation.arena.node(instancee_module).module().expect("a module").context;
    let substs = process_substitutions(generation, instance, instancee_context, location)?;
    if has_params {
        generation.state.contexts.pop();
    }
    for symbol in generation.arena.context(instancee_context).get_values() {
        let Some(definition) = generation.arena.node(symbol).op_def() else {
            continue;
        };
        if definition.is_local {
            continue;
        }
        if definition.def_kind != DefKind::UserDefined && definition.def_kind != DefKind::ModuleInstance {
            continue;
        }
        let is_user_defined = definition.def_kind == DefKind::UserDefined;
        let mut params = args.clone();
        params.extend(definition.params.clone().unwrap_or_default());
        let qualified_name = format!("{name}!{}", definition.name);
        let symbol_body = definition.body;
        let symbol_labels = definition.labels.clone();
        let symbol_module = definition.module;
        let source = get_source(generation, symbol);
        let node = if is_user_defined {
            let body = if substs.is_empty() {
                symbol_body
            } else {
                substitute_body(generation, &substs, symbol_body, instancee_module, location)
            };
            let mut op_def = new_op_def(generation, qualified_name, location, Some(params));
            op_def.body = body;
            op_def.is_local = instance.is_local;
            op_def.source = Some(source);
            op_def.pre_comments = pre_comments.clone();
            op_def.labels = symbol_labels;
            add_op_def(generation, op_def)
        } else {
            let mut op_def = new_op_def(generation, qualified_name, location, Some(params));
            op_def.def_kind = DefKind::ModuleInstance;
            op_def.is_local = instance.is_local;
            op_def.module = symbol_module;
            op_def.source = Some(source);
            op_def.pre_comments = pre_comments.clone();
            add_op_def(generation, op_def)
        };
        add_symbol(generation, node);
        if is_user_defined {
            set_recursion_fields(generation, node);
        }
        match definitions.as_mut() {
            Some(definitions) => definitions.push(node),
            None => push_definition(generation, node),
        }
    }
    for symbol in generation.arena.context(instancee_context).get_values() {
        let Some(definition) = generation.arena.node(symbol).thm_def() else {
            continue;
        };
        if definition.is_local {
            continue;
        }
        let symbol_body = definition.body;
        let mut params = args.clone();
        params.extend(definition.params.iter().copied());
        let qualified_name = format!("{name}!{}", definition.name);
        let is_theorem = definition.is_theorem;
        let labels = definition.labels.clone();
        let source = get_source(generation, symbol);
        // SANY creates the APSubstInNode before the ThmOrAssumpDefNode that holds it.
        let body = if substs.is_empty() {
            symbol_body
        } else {
            create_subst_in(generation, true, substs.clone(), symbol_body, instancee_module, location, None)
        };
        let id = generation.get_id();
        let module = generation.state.current_module;
        let node = generation.arena.create(
            id,
            NodeKind::ThmOrAssumpDef(Box::new(ThmOrAssumpDef {
                name: qualified_name,
                is_theorem,
                body,
                params: vec![],
                is_local: instance.is_local,
                location,
                module,
                source: Some(source),
                labels,
                is_leibniz_arg: vec![],
                is_leibniz: false,
                op_level_cond: vec![],
                max_levels: vec![],
                weights: vec![],
                min_max_level: vec![],
            })),
        );
        add_thm_or_assump_def(generation, node, params);
        match definitions.as_mut() {
            Some(definitions) => definitions.push(node),
            None => push_definition(generation, node),
        }
    }
    let id = generation.get_id();
    let instance_node = generation.arena.create(
        id,
        NodeKind::Instance {
            name: Some(name.clone()),
            is_local: instance.is_local,
            params: args.clone(),
            module: instancee_module,
            substs,
            location,
        },
    );
    match instances {
        Some(instances) => instances.push(instance_node),
        None => {
            let module = generation.state.current_module;
            generation.arena.node_mut(module).module_mut().expect("a module").top_level.push(instance_node);
        }
    }
    let mut op_def = new_op_def(generation, name, location, Some(args));
    op_def.def_kind = DefKind::ModuleInstance;
    op_def.is_local = instance.is_local;
    op_def.pre_comments = pre_comments;
    let module_definition = add_op_def(generation, op_def);
    add_symbol(generation, module_definition);
    if let Some(definitions) = definitions.as_mut() {
        definitions.push(module_definition);
    }
    Ok(())
}

fn reuse_symbol(generation: &mut Generation<'_>, symbol: NodeId) -> NodeId {
    add_symbol(generation, symbol);
    symbol
}

pub fn generate_instance(
    generation: &mut Generation<'_>,
    instance: &Instance<'static>,
    is_top_level: bool,
    step_location: Option<Location>,
) -> GenResult<NodeId> {
    let file = generation.file;
    let span = get_definition_span(file, instance.into());
    let location = step_location.unwrap_or_else(|| get_span_location(file, span));
    let pre_comments = get_pre_comments(file, span.start);
    let instancee_module = get_module(generation, instance.module)?;
    let instancee_context = generation.arena.node(instancee_module).module().expect("a module").context;
    let substs = process_substitutions(generation, instance, instancee_context, location)?;
    let is_local = instance.is_local;
    let is_instancee_parameter_free = is_parameter_free(&mut generation.arena, instancee_module);
    for symbol in generation.arena.context(instancee_context).get_values() {
        let Some(definition) = generation.arena.node(symbol).op_def() else {
            continue;
        };
        if definition.def_kind != DefKind::UserDefined || definition.is_local {
            continue;
        }
        let symbol_module = definition.module;
        let symbol_body = definition.body;
        let copy_from = |generation: &mut Generation<'_>, module: Option<NodeId>, body: Option<NodeId>| {
            let definition = generation.arena.node(symbol).op_def().expect("a definition");
            let mut op_def = new_op_def(generation, definition.name.clone(), location, definition.params.clone());
            op_def.params = definition.params.clone();
            op_def.body = body;
            op_def.is_local = is_local;
            op_def.module = module;
            op_def.source = Some(get_source(generation, symbol));
            op_def.pre_comments = pre_comments.clone();
            op_def.labels = definition.labels.clone();
            let node = add_op_def(generation, op_def);
            add_symbol(generation, node);
            node
        };
        let is_origin_parameter_free = match symbol_module {
            None => true,
            Some(module) => is_parameter_free(&mut generation.arena, module),
        };
        let node = if is_instancee_parameter_free || is_origin_parameter_free {
            if is_local {
                copy_from(generation, symbol_module, symbol_body)
            } else {
                reuse_symbol(generation, symbol)
            }
        } else {
            let body = substitute_body(generation, &substs, symbol_body, instancee_module, location);
            let module = generation.state.current_module;
            copy_from(generation, Some(module), body)
        };
        push_definition(generation, node);
        // Deviation from SANY: Generator#generateInstance shares a parameter-free module's OpDefNode (newOdn = odn), so an INSTANCE in a recursive section raises its level everywhere.
        if node != symbol {
            set_recursion_fields(generation, node);
        }
    }
    for symbol in generation.arena.context(instancee_context).get_values() {
        let Some(definition) = generation.arena.node(symbol).thm_def() else {
            continue;
        };
        if definition.is_local {
            continue;
        }
        let symbol_module = definition.module;
        let symbol_body = definition.body;
        let copy_from = |generation: &mut Generation<'_>, module: NodeId, body: NodeId| {
            let mut copy = generation.arena.node(symbol).thm_def().expect("a definition").clone();
            let params = std::mem::take(&mut copy.params);
            let id = generation.get_id();
            copy.body = body;
            copy.is_local = is_local;
            copy.location = location;
            copy.module = module;
            copy.source = Some(get_source(generation, symbol));
            let node = generation.arena.create(id, NodeKind::ThmOrAssumpDef(Box::new(copy)));
            add_thm_or_assump_def(generation, node, params);
            node
        };
        let current_module = generation.state.current_module;
        let node = if !is_instancee_parameter_free {
            if is_parameter_free(&mut generation.arena, symbol_module) {
                if is_local {
                    copy_from(generation, current_module, symbol_body)
                } else {
                    symbol
                }
            } else {
                let body =
                    create_subst_in(generation, true, substs.clone(), symbol_body, instancee_module, location, None);
                copy_from(generation, current_module, body)
            }
        } else if is_local {
            copy_from(generation, symbol_module, symbol_body)
        } else {
            reuse_symbol(generation, symbol)
        };
        if is_top_level {
            push_definition(generation, node);
        }
    }
    let id = generation.get_id();
    let instance_node = generation.arena.create(
        id,
        NodeKind::Instance { name: None, is_local, params: vec![], module: instancee_module, substs, location },
    );
    if is_top_level {
        let module = generation.state.current_module;
        generation.arena.node_mut(module).module_mut().expect("a module").top_level.push(instance_node);
    }
    Ok(instance_node)
}

pub fn get_operator_span(file: &SourceFile<'_, '_>, start: isize, arity: i32) -> TokenSpan {
    if arity == 0 {
        return TokenSpan { start, end: start };
    }
    if is_token(file, start, "_") {
        return TokenSpan { start, end: if is_token(file, start + 2, "_") { start + 2 } else { start + 1 } };
    }
    if is_token(file, start + 1, "(") {
        return TokenSpan { start, end: get_matching_index(file, start + 1) };
    }
    TokenSpan { start, end: if is_token(file, start + 1, "_") { start + 1 } else { start } }
}

fn get_declaration_span(file: &SourceFile<'_, 'static>, declaration: &Declaration<'static>) -> TokenSpan {
    get_operator_span(file, get_unit_span(file, declaration.location).start, declaration.arity as i32)
}

pub fn create_declaration(generation: &mut Generation<'_>, declaration: &Declaration<'static>, decl_kind: i32) {
    let file = generation.file;
    let span = get_declaration_span(file, declaration);
    let id = generation.get_id();
    let mut fields = generation.arena.create_level_fields(id);
    fields.level_checked = 1;
    fields.level = if decl_kind == VARIABLE_DECL_KIND { 1 } else { 0 };
    let node = generation.arena.add(
        fields,
        NodeKind::OpDecl {
            name: resolve_synonym(declaration.name).into_owned(),
            arity: declaration.arity as i32,
            decl_kind,
            location: get_span_location(file, span),
        },
    );
    if decl_kind == CONSTANT_DECL_KIND {
        generation.arena.sets[fields.level_params as usize].add(node);
        generation.arena.sets[fields.all_params as usize].add(node);
    }
    add_symbol(generation, node);
}

pub fn check_recursive_section(generation: &mut Generation<'_>, location: SourceLocation, kind: &str) {
    if generation.recursion.unresolved_sum <= 0 {
        return;
    }
    let location = get_unit_location(generation.file, location);
    generation.add_error_at(location, format!("{kind} may not appear within a recursive definition section."));
}
