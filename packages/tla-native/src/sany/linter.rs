use std::collections::HashSet;

use crate::sany::nodes::{format_location, Arena, MessageLocation, NodeId, NodeKind, SanyMessage};

fn get_node_children(node: &NodeKind) -> Vec<Option<NodeId>> {
    match node {
        NodeKind::OpAppl(application) => {
            application.ranges.iter().map(|range| Some(*range)).chain(application.operands.iter().copied()).collect()
        }
        NodeKind::OpDef(definition) => vec![definition.body],
        NodeKind::ThmOrAssumpDef(definition) => vec![Some(definition.body)],
        NodeKind::Label { body, .. } => vec![Some(*body)],
        NodeKind::LetIn { op_defs, instances, body, .. } => {
            op_defs.iter().chain(instances).map(|child| Some(*child)).chain([Some(*body)]).collect()
        }
        NodeKind::SubstIn { body, substs, .. } => [Some(*body)].into_iter().chain(substs.iter().map(|subst| Some(subst.expr))).collect(),
        NodeKind::Instance { substs, .. } => substs.iter().map(|subst| Some(subst.expr)).collect(),
        NodeKind::AssumeProve { assumptions, goal, .. } => {
            assumptions.iter().map(|child| Some(*child)).chain([Some(*goal)]).collect()
        }
        NodeKind::NewSymb { set, .. } => vec![*set],
        _ => vec![],
    }
}

// SANY compares the name of the definition with the module's, so no definition of Reals counts.
pub const SET_OPERATORS: [(&str, &str); 3] = [("Integers", "Int"), ("Naturals", "Nat"), ("Reals", "Reals")];

fn is_built_from_declarations(arena: &Arena, node: NodeId) -> bool {
    let mut visited = HashSet::new();
    visit_declarations(arena, Some(node), &mut visited)
}

fn visit_declarations(arena: &Arena, current: Option<NodeId>, visited: &mut HashSet<NodeId>) -> bool {
    let Some(current) = current else {
        return false;
    };
    if !visited.insert(current) {
        return false;
    }
    if let NodeKind::OpAppl(application) = &arena.node(current).kind {
        let operator = arena.node(application.operator);
        match &operator.kind {
            NodeKind::OpDecl { .. } | NodeKind::FormalParam { .. } => return true,
            NodeKind::OpDef(definition) => {
                if definition.name == "BOOLEAN" {
                    return true;
                }
                let module_name = definition.module.map(|module| arena.node(module).get_name().to_string());
                if module_name.is_some_and(|module_name| {
                    SET_OPERATORS.iter().any(|(module, name)| *module == module_name && *name == definition.name)
                }) {
                    return true;
                }
                if visit_declarations(arena, Some(application.operator), visited) {
                    return true;
                }
            }
            _ => {}
        }
    }
    get_node_children(&arena.node(current).kind).into_iter().any(|child| visit_declarations(arena, child, visited))
}

fn get_field_pairs(arena: &Arena, record: NodeId) -> Vec<NodeId> {
    let NodeKind::OpAppl(application) = &arena.node(record).kind else {
        return vec![];
    };
    application
        .operands
        .iter()
        .flatten()
        .copied()
        .filter(|operand| matches!(arena.node(*operand).kind, NodeKind::OpAppl(_)))
        .collect()
}

fn get_field_name(arena: &Arena, pair: NodeId) -> Option<NodeId> {
    let NodeKind::OpAppl(application) = &arena.node(pair).kind else {
        return None;
    };
    let name = application.operands.first().copied().flatten()?;
    matches!(arena.node(name).kind, NodeKind::String { .. }).then_some(name)
}

fn get_domain(arena: &Arena, record: NodeId) -> (usize, Vec<Option<String>>) {
    let NodeKind::OpAppl(application) = &arena.node(record).kind else {
        return (0, vec![]);
    };
    let mut names: Vec<Option<String>> = get_field_pairs(arena, record)
        .into_iter()
        .map(|pair| {
            get_field_name(arena, pair).map(|name| match &arena.node(name).kind {
                NodeKind::String { value, .. } => value.clone(),
                _ => unreachable!("a field name is a string"),
            })
        })
        .collect();
    names.sort_by(|left, right| match (left, right) {
        (Some(left), Some(right)) => left.encode_utf16().cmp(right.encode_utf16()),
        (Some(_), None) => std::cmp::Ordering::Less,
        (None, Some(_)) => std::cmp::Ordering::Greater,
        (None, None) => std::cmp::Ordering::Equal,
    });
    (application.operands.len(), names)
}

fn get_extended_modules(arena: &Arena, module: NodeId, found: &mut Vec<NodeId>) {
    let extendees = arena.node(module).module().expect("a module").extendees.clone();
    for extendee in extendees {
        if found.contains(&extendee) {
            continue;
        }
        found.push(extendee);
        get_extended_modules(arena, extendee, found);
    }
}

pub fn lint_sany_module(arena: &Arena, module: NodeId) -> Vec<SanyMessage> {
    let data = arena.node(module).module().expect("a module");
    let linted: Vec<((usize, Vec<Option<String>>), Vec<SanyMessage>)> = data
        .records
        .iter()
        .map(|record| {
            let warnings = get_field_pairs(arena, *record)
                .into_iter()
                .filter_map(|pair| {
                    let name = get_field_name(arena, pair)?;
                    let NodeKind::String { value, location } = &arena.node(name).kind else {
                        return None;
                    };
                    let symbol = arena.get_context_symbol(data.context, value)?;
                    Some(SanyMessage {
                        location: MessageLocation::Location(*location),
                        text: format!(
                            "The field name \"{value}\" in the record constructor is identical to the existing definition or declaration\nnamed {value}, located at {}.\nThe field in the record will not take the value of the {value} definition or declaration.\nIn TLA+, field names in records are strings, regardless of any similarly named declarations or definitions.\nTherefore, DOMAIN [{value} |-> ...] = {{\"{value}\"}} holds true.",
                            format_location(arena.node(symbol).get_location().as_ref())
                        ),
                        is_warning: true,
                        code: None,
                    })
                })
                .collect();
            (get_domain(arena, *record), warnings)
        })
        .collect();
    let warned_domains: Vec<&(usize, Vec<Option<String>>)> =
        linted.iter().filter(|item| !item.1.is_empty()).map(|item| &item.0).collect();
    let mut exempt_domains: Vec<(usize, Vec<Option<String>>)> = vec![];
    let mut extended = vec![];
    get_extended_modules(arena, module, &mut extended);
    let mut records: Vec<NodeId> = vec![];
    for extendee in extended {
        records.extend(arena.node(extendee).module().expect("a module").records.iter().copied());
    }
    records.extend(data.records.iter().copied());
    for record in records {
        let domain = get_domain(arena, record);
        if warned_domains.contains(&&domain)
            && !exempt_domains.contains(&domain)
            && get_field_pairs(arena, record).into_iter().any(|pair| is_built_from_declarations(arena, pair))
        {
            exempt_domains.push(domain);
        }
    }
    linted.into_iter().filter(|item| !exempt_domains.contains(&item.0)).flat_map(|item| item.1).collect()
}
