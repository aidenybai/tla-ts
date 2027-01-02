use std::collections::HashMap;
use std::mem::discriminant;

use crate::ast::{Definition, Module, ModuleUnit};
use crate::sany::builtins::{create_builtins, BUILTIN_OPERATORS};
use crate::sany::generation::{
    format_location_of, get_module, get_unit_location, is_same_origin, resolve_module, GenResult, Generation,
    ModuleState, Recursion,
};
use crate::sany::generator_definitions::{
    check_for_undefined_recursive_ops, check_recursive_section, create_declaration, generate_instance,
    process_function, process_module_definition, process_operator, process_recursive,
};
use crate::sany::generator_proofs::{generate_use_or_hide, process_assumption, process_theorem};
use crate::sany::nodes::{
    ModuleData, MessageLocation, NodeId, NodeKind, CONSTANT_DECL_KIND, VARIABLE_DECL_KIND,
};
use crate::sany::source::SourceFile;

fn get_kind_name(kind: &NodeKind) -> &'static str {
    match kind {
        NodeKind::OpDef(_) | NodeKind::FormalParam { .. } => "definition",
        _ => "declaration",
    }
}

fn get_message_location(generation: &Generation<'_>, node: NodeId) -> MessageLocation {
    generation.arena.node(node).get_location().map_or(MessageLocation::Unknown, MessageLocation::Location)
}

fn is_local_symbol(kind: &NodeKind) -> bool {
    match kind {
        NodeKind::OpDef(definition) => definition.is_local,
        NodeKind::ThmOrAssumpDef(definition) => definition.is_local,
        _ => false,
    }
}

fn add_extendee(generation: &mut Generation<'_>, current_module: NodeId, name: &str) -> GenResult<()> {
    let extendee = get_module(generation, name)?;
    generation.arena.node_mut(current_module).module_mut().expect("a module").extendees.push(extendee);
    let context = generation.get_top_context();
    let extendee_data = generation.arena.node(extendee).module().expect("a module");
    let symbols = generation.arena.context(extendee_data.context).symbols.clone();
    let top_level = extendee_data.top_level.clone();
    for symbol in symbols {
        let symbol_node = generation.arena.node(symbol);
        if is_local_symbol(&symbol_node.kind) {
            continue;
        }
        let symbol_name = symbol_node.get_name().to_string();
        let existing = if symbol_node.is_module() {
            generation.arena.get_context_module(context, &symbol_name)
        } else {
            generation.arena.get_context_symbol(context, &symbol_name)
        };
        let Some(existing) = existing else {
            generation.arena.add_to_context(context, symbol);
            continue;
        };
        if existing == symbol {
            continue;
        }
        let existing_kind = &generation.arena.node(existing).kind;
        let symbol_kind = &generation.arena.node(symbol).kind;
        let existing_kind_name = get_kind_name(existing_kind);
        let existing_location = format_location_of(&generation.arena, existing);
        let location = get_message_location(generation, symbol);
        if discriminant(existing_kind) != discriminant(symbol_kind) {
            let symbol_kind_name = get_kind_name(symbol_kind);
            generation.add_error(
                location,
                format!(
                    "The {symbol_kind_name} of '{symbol_name}' conflicts with \nits {existing_kind_name} at {existing_location}."
                ),
            );
        } else if !is_same_origin(&mut generation.arena, existing, symbol) {
            // SANY's Context.mergeExtendContext names the kind of the existing symbol twice.
            generation.add_warning_at(
                location,
                format!(
                    "Warning: the {existing_kind_name} of '{symbol_name}' conflicts with \nits {existing_kind_name} at {existing_location}."
                ),
            );
        }
    }
    generation.arena.node_mut(current_module).module_mut().expect("a module").top_level.extend(top_level);
    Ok(())
}

fn generate_module(generation: &mut Generation<'_>, ast: &Module<'static>, parent: Option<NodeId>) -> GenResult<NodeId> {
    let id = generation.get_id();
    let location = get_unit_location(generation.file, ast.location);
    let context = generation.get_top_context();
    let fields = generation.arena.create_level_fields(id);
    let current_module = generation.arena.add(
        fields,
        NodeKind::Module(Box::new(ModuleData {
            name: ast.name.to_string(),
            location,
            extendees: vec![],
            context,
            constant_decls: None,
            variable_decls: None,
            op_defs: None,
            thm_or_ass_defs: None,
            top_level: vec![],
            definitions: vec![],
            op_defs_in_recursive_section: vec![],
            is_level_checked: false,
            records: vec![],
        })),
    );
    if let Some(parent) = parent {
        generation.arena.node_mut(parent).module_mut().expect("a module").definitions.push(current_module);
    }
    generation.state.current_module = current_module;
    for name in &ast.extends {
        add_extendee(generation, current_module, name)?;
    }
    for unit in &ast.units {
        match unit {
            ModuleUnit::Variables { first, count, location } => {
                check_recursive_section(generation, *location, "A VARIABLE declaration");
                for declaration in &ast.variables[*first..*first + *count] {
                    create_declaration(generation, declaration, VARIABLE_DECL_KIND);
                }
            }
            ModuleUnit::Constants { first, count, location } => {
                check_recursive_section(generation, *location, "A declaration");
                for declaration in &ast.constants[*first..*first + *count] {
                    create_declaration(generation, declaration, CONSTANT_DECL_KIND);
                }
            }
            ModuleUnit::Recursive { declarations, .. } => {
                let declarations: Vec<_> = declarations.iter().collect();
                process_recursive(generation, &declarations);
            }
            ModuleUnit::Definition(index) => match &ast.definitions[*index] {
                Definition::Function(definition) => process_function(generation, definition, None)?,
                Definition::Operator(definition) => process_operator(generation, definition, None)?,
            },
            ModuleUnit::Instance(index) => {
                let instance = &ast.instances[*index];
                if instance.name.is_none() {
                    generate_instance(generation, instance, true, None)?;
                } else {
                    process_module_definition(generation, instance, None, None)?;
                }
            }
            ModuleUnit::Assumption(index) => {
                let assumption = &ast.assumptions[*index];
                check_recursive_section(generation, assumption.location, "An ASSUME");
                process_assumption(generation, assumption)?;
            }
            ModuleUnit::Theorem(index) => {
                let theorem = &ast.theorems[*index];
                check_recursive_section(generation, theorem.location, "A THEOREM");
                process_theorem(generation, theorem)?;
            }
            ModuleUnit::Use(index) => {
                let use_or_hide = &ast.uses[*index];
                check_recursive_section(generation, use_or_hide.location, "A USE or HIDE");
                let node = generate_use_or_hide(generation, use_or_hide, None)?;
                generation.arena.node_mut(current_module).module_mut().expect("a module").top_level.push(node);
            }
            ModuleUnit::Module(index) => {
                let inner_ast = &ast.modules[*index];
                check_recursive_section(generation, inner_ast.location, "A MODULE ");
                let mut contexts = generation.state.contexts.clone();
                contexts.push(generation.arena.new_context());
                let saved = std::mem::replace(&mut generation.state, ModuleState { contexts, ..ModuleState::default() });
                let inner = generate_module(generation, inner_ast, Some(current_module));
                generation.state = saved;
                let inner = inner?;
                let inner_definitions =
                    generation.arena.node(inner).module().expect("a module").op_defs_in_recursive_section.clone();
                generation
                    .arena
                    .node_mut(current_module)
                    .module_mut()
                    .expect("a module")
                    .op_defs_in_recursive_section
                    .extend(inner_definitions);
                let inner_name = generation.node_name(inner).to_string();
                match resolve_module(generation, &inner_name) {
                    None => {
                        let context = generation.get_top_context();
                        generation.arena.add_to_context(context, inner);
                    }
                    Some(binding) if binding != inner => {
                        let binding_location = format_location_of(&generation.arena, binding);
                        let location = get_message_location(generation, inner);
                        generation.add_error(
                            location,
                            format!(
                                "Multiply-defined module '{inner_name}': this definition or declaration conflicts \nwith the one at {binding_location}."
                            ),
                        );
                    }
                    Some(_) => {}
                }
            }
        }
    }
    check_for_undefined_recursive_ops(generation);
    Ok(current_module)
}

pub struct ParsedSource {
    pub text: &'static str,
    pub module: Module<'static>,
    pub tokens: Vec<crate::lexer::Token<'static>>,
}

pub fn generate_sany_specification<'f>(
    sources: &'f [ParsedSource],
    files: &'f [SourceFile<'f, 'static>],
    mut on_module: impl FnMut(&mut Generation<'f>, NodeId),
) -> GenResult<(Generation<'f>, Vec<NodeId>)> {
    let mut generation = Generation::new(&files[0]);
    // SANY creates the builtins twice, in Context's static initializer and in frontEndInitialize.
    create_builtins(&mut generation);
    let builtins = create_builtins(&mut generation);
    generation.get_id();
    let mut builtins_by_name = HashMap::new();
    for (operator, builtin) in BUILTIN_OPERATORS.iter().zip(&builtins) {
        builtins_by_name.insert(operator.0, *builtin);
    }
    generation.builtins_by_name = builtins_by_name;
    let mut modules = Vec::with_capacity(sources.len());
    for (index, source) in sources.iter().enumerate() {
        // SANY's Generator creates nullODN, nullOAN, nullOpArg and nullLabelNode for each module.
        let ids: Vec<i32> = (0..4).map(|_index| generation.get_id()).collect();
        generation.null_application_id = ids[1];
        let context = generation.arena.new_context();
        for builtin in builtins.iter().rev() {
            generation.arena.add_to_context(context, *builtin);
        }
        generation.file = &files[index];
        generation.recursion = Recursion::new();
        generation.state = ModuleState { contexts: vec![context], ..ModuleState::default() };
        let module = generate_module(&mut generation, &source.module, None)?;
        generation.external_modules.insert(source.module.name.to_string(), module);
        on_module(&mut generation, module);
        modules.push(module);
    }
    Ok((generation, modules))
}
