use crate::ast::{Declaration, Definition, Expression, ExpressionKind, Instance};
use crate::sany::generation::{get_location, GenResult, Generation};
use crate::sany::generator_def_entries::get_operand_span;
use crate::sany::generator_definitions::{
    check_for_undefined_recursive_ops, get_definition_span, process_function, process_module_definition,
    process_operator, process_recursive,
};
use crate::sany::generator_expressions::{generate_expression, with_existing_context};
use crate::sany::nodes::{NodeId, NodeKind};
use crate::sany::source::{get_expression_span, get_token_index, is_token, SourceFile, TokenSpan};

enum LetUnit<'e> {
    Recursive(Vec<&'e Declaration<'static>>),
    Instance(&'e Instance<'static>),
    Definition(&'e Definition<'static>),
}

fn get_let_units<'e>(file: &SourceFile<'_, 'static>, expression: &'e Expression<'static>) -> Vec<LetUnit<'e>> {
    let ExpressionKind::Let { definitions, instances, recursive, body } = &expression.kind else {
        unreachable!("a LET expression");
    };
    let mut units: Vec<(LetUnit<'e>, TokenSpan)> = definitions
        .iter()
        .map(|definition| (LetUnit::Definition(definition), get_definition_span(file, definition.into())))
        .collect();
    for instance in instances.as_deref().unwrap_or(&[]) {
        units.push((LetUnit::Instance(instance), get_definition_span(file, instance.into())));
    }
    let let_start = get_expression_span(file, expression).start;
    let body_start = get_operand_span(file, body).start;
    let mut recursive_indexes = vec![];
    for index in let_start + 1..body_start {
        let is_in_unit = units.iter().any(|entry| entry.1.start <= index && index <= entry.1.end);
        if is_token(file, index, "RECURSIVE") && !is_in_unit {
            recursive_indexes.push(index);
        }
    }
    let declarations = recursive.as_deref().unwrap_or(&[]);
    for (position, start) in recursive_indexes.iter().enumerate() {
        let end = recursive_indexes.get(position + 1).copied().unwrap_or(body_start);
        let selected = declarations
            .iter()
            .filter(|declaration| {
                let index = get_token_index(file, declaration.location.line, declaration.location.column);
                *start < index && index < end
            })
            .collect();
        units.push((LetUnit::Recursive(selected), TokenSpan { start: *start, end: *start }));
    }
    units.sort_by_key(|entry| entry.1.start);
    units.into_iter().map(|entry| entry.0).collect()
}

pub fn generate_let(generation: &mut Generation<'_>, expression: &Expression<'static>) -> GenResult<NodeId> {
    let ExpressionKind::Let { body, .. } = &expression.kind else {
        unreachable!("a LET expression");
    };
    let context = generation.arena.new_context();
    with_existing_context(generation, context, |generation| {
        generation.state.cur_level += 1;
        let level = generation.state.cur_level;
        generation.recursion.set_unresolved(level, 0);
        let mut op_defs = vec![];
        let mut instances = vec![];
        for unit in get_let_units(generation.file, expression) {
            match unit {
                LetUnit::Recursive(declarations) => process_recursive(generation, &declarations),
                LetUnit::Instance(instance) => {
                    process_module_definition(generation, instance, Some(&mut op_defs), Some(&mut instances))?
                }
                LetUnit::Definition(Definition::Function(definition)) => {
                    process_function(generation, definition, Some(&mut op_defs))?
                }
                LetUnit::Definition(Definition::Operator(definition)) => {
                    process_operator(generation, definition, Some(&mut op_defs))?
                }
            }
        }
        check_for_undefined_recursive_ops(generation);
        generation.state.cur_level = generation.state.cur_level.saturating_sub(1);
        let body = generate_expression(generation, body)?;
        let id = generation.get_id();
        let location = get_location(generation.file, expression);
        Ok(generation.arena.create(id, NodeKind::LetIn { op_defs, instances, body, context, location }))
    })
}
