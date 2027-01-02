use std::collections::{HashMap, HashSet};
use std::ptr;

use crate::ast::{
    AssumeProve, Bound, Definition, DefinitionUnit, ExceptPathStep, Expression, ExpressionKind, Fact, Hypothesis, Instance,
    Module, ModuleUnit, Proof, ProofStep, RecordField, Selector, Statement, StepBody, Theorem, UseOrHide,
};
use crate::sany::builtins::BUILTIN_OPERATORS;
use crate::sany::generator::{generate_sany_specification, ParsedSource};
use crate::sany::levels::LevelChecker;
use crate::sany::linter::{lint_sany_module, SET_OPERATORS};
use crate::sany::nodes::format_sany_location;
use crate::sany::parse::{for_each_child, for_each_definition_expression, ParsedSanySource};
use crate::sany::report::format_message;
use crate::sany::source::SourceFile;

use super::errors::{unsupported, CheckResult};

pub const UNLINTED_MODULES: [&str; 9] =
    ["FiniteSets", "Sequences", "Bags", "Naturals", "Integers", "Reals", "RealTime", "Randomization", "TLC"];

type RecordDomain<'a> = (usize, Vec<&'a str>);

struct ModuleSyntax<'a> {
    records: Vec<&'a [RecordField<'static>]>,
    definitions: Vec<&'a Definition<'static>>,
    names: Vec<&'a str>,
}

struct LintEntry<'a> {
    module: &'a Module<'static>,
    dependencies: Vec<&'static str>,
    imports: Vec<&'static str>,
    names: Vec<&'static str>,
}

fn get_symbol_names(module: &Module<'static>) -> Vec<&'static str> {
    let mut names: Vec<&'static str> = vec![];
    let mut pending = vec![module];
    while let Some(current) = pending.pop() {
        names.extend(current.constants.iter().map(|declaration| declaration.name));
        names.extend(current.variables.iter().map(|declaration| declaration.name));
        names.extend(current.definitions.iter().map(|definition| match definition {
            Definition::Operator(operator) => operator.name,
            Definition::Function(function) => function.name,
        }));
        names.extend(current.instances.iter().filter_map(|instance| instance.name));
        names.extend(current.assumptions.iter().filter_map(|assumption| assumption.name));
        names.extend(current.theorems.iter().filter_map(|theorem| theorem.name));
        for unit in &current.units {
            if let ModuleUnit::Recursive { declarations, .. } = unit {
                names.extend(declarations.iter().map(|declaration| declaration.name));
            }
        }
        names.extend(current.modules.iter().map(|inner| inner.name));
        pending.extend(current.modules.iter().rev());
    }
    names
}

fn get_record_fields(module: &Module<'static>) -> Vec<&'static str> {
    let mut fields = vec![];
    let mut pending = vec![module];
    while let Some(current) = pending.pop() {
        fields.extend(current.record_fields.iter().copied());
        pending.extend(current.modules.iter().rev());
    }
    fields
}

fn get_closure<'e, 'a>(
    entries: &'e [LintEntry<'a>],
    entries_by_name: &HashMap<&str, usize>,
    entry: usize,
    get_names: impl Fn(&'e LintEntry<'a>) -> &'e [&'static str],
) -> Vec<&'e LintEntry<'a>> {
    let mut closure = vec![entry];
    let mut index = 0;
    while index < closure.len() {
        for name in get_names(&entries[closure[index]]) {
            if let Some(dependency) = entries_by_name.get(name) {
                if !closure.contains(dependency) {
                    closure.push(*dependency);
                }
            }
        }
        index += 1;
    }
    closure.into_iter().map(|index| &entries[index]).collect()
}

fn add_syntax_definition<'a>(
    syntax: &mut ModuleSyntax<'a>,
    pending: &mut Vec<&'a Expression<'static>>,
    definition: &'a Definition<'static>,
) {
    syntax.definitions.push(definition);
    syntax.names.push(definition.get_name());
    for_each_definition_expression(definition, &mut |expression| pending.push(expression));
}

fn add_syntax_instance<'a>(
    syntax: &mut ModuleSyntax<'a>,
    pending: &mut Vec<&'a Expression<'static>>,
    instance: &'a Instance<'static>,
) {
    if let Some(name) = instance.name {
        syntax.names.push(name);
    }
    for substitution in &instance.substitutions {
        pending.push(&substitution.expression);
    }
}

enum ProofObject<'a> {
    Theorem(&'a Theorem<'static>),
    UseOrHide(&'a UseOrHide<'static>),
    Proof(&'a Proof<'static>),
    Step(&'a ProofStep<'static>),
    Statement(&'a Statement<'static>),
    AssumeProve(&'a AssumeProve<'static>),
    Definition(&'a Definition<'static>),
    Instance(&'a Instance<'static>),
    Expression(&'a Expression<'static>),
}

fn push_facts<'a>(proof_objects: &mut Vec<ProofObject<'a>>, facts: &'a [Fact<'static>]) {
    for fact in facts {
        if let Fact::Expression(expression) = fact {
            proof_objects.push(ProofObject::Expression(expression));
        }
    }
}

fn push_bound_sets<'a>(proof_objects: &mut Vec<ProofObject<'a>>, bounds: &'a [Bound<'static>]) {
    // tla-ts's walk skips objects it has visited, so it visits a set that bounds share once, at the last bound.
    for (index, bound) in bounds.iter().enumerate() {
        if !bounds.get(index + 1).is_some_and(|next| next.shares_set) {
            proof_objects.push(ProofObject::Expression(&bound.set));
        }
    }
}

fn push_expressions<'a>(proof_objects: &mut Vec<ProofObject<'a>>, expressions: &'a [Expression<'static>]) {
    proof_objects.extend(expressions.iter().map(ProofObject::Expression));
}

fn push_definition<'a>(proof_objects: &mut Vec<ProofObject<'a>>, definition: &'a Definition<'static>) {
    match definition {
        Definition::Operator(operator) => proof_objects.push(ProofObject::Expression(&operator.body)),
        Definition::Function(function) => {
            push_bound_sets(proof_objects, &function.bounds);
            proof_objects.push(ProofObject::Expression(&function.body));
        }
    }
}

fn push_expression_children<'a>(proof_objects: &mut Vec<ProofObject<'a>>, expression: &'a Expression<'static>) {
    match &expression.kind {
        ExpressionKind::Number { .. }
        | ExpressionKind::Decimal { .. }
        | ExpressionKind::String { .. }
        | ExpressionKind::Identifier { .. }
        | ExpressionKind::OperatorReference { .. }
        | ExpressionKind::ExceptAt => {}
        ExpressionKind::Apply { args, .. } | ExpressionKind::Bracket { args } => push_expressions(proof_objects, args),
        ExpressionKind::Lambda { body, .. }
        | ExpressionKind::UnboundedQuantifier { body, .. }
        | ExpressionKind::Label { body, .. } => proof_objects.push(ProofObject::Expression(body)),
        ExpressionKind::Junction { operands, .. } => push_expressions(proof_objects, operands),
        ExpressionKind::Prime(inner)
        | ExpressionKind::Unchanged(inner)
        | ExpressionKind::Enabled(inner)
        | ExpressionKind::Always(inner)
        | ExpressionKind::Eventually(inner) => proof_objects.push(ProofObject::Expression(inner)),
        ExpressionKind::If { condition, consequent, alternative } => {
            proof_objects.push(ProofObject::Expression(condition));
            proof_objects.push(ProofObject::Expression(consequent));
            proof_objects.push(ProofObject::Expression(alternative));
        }
        ExpressionKind::Case { arms, other, .. } => {
            for arm in arms {
                proof_objects.push(ProofObject::Expression(&arm.condition));
                proof_objects.push(ProofObject::Expression(&arm.body));
            }
            if let Some(other) = other {
                proof_objects.push(ProofObject::Expression(other));
            }
        }
        ExpressionKind::Let { definitions, instances, body, .. } => {
            proof_objects.extend(definitions.iter().map(ProofObject::Definition));
            proof_objects.extend(instances.iter().flatten().map(ProofObject::Instance));
            proof_objects.push(ProofObject::Expression(body));
        }
        ExpressionKind::Quantified { bounds, body, .. } | ExpressionKind::FunctionConstruction { bounds, body } => {
            push_bound_sets(proof_objects, bounds);
            proof_objects.push(ProofObject::Expression(body));
        }
        ExpressionKind::Choose { set, body, .. } => {
            if let Some(set) = set {
                proof_objects.push(ProofObject::Expression(set));
            }
            proof_objects.push(ProofObject::Expression(body));
        }
        ExpressionKind::SetEnumeration { elements } | ExpressionKind::Tuple { elements } => {
            push_expressions(proof_objects, elements)
        }
        ExpressionKind::SetFilter { bound, predicate } => {
            proof_objects.push(ProofObject::Expression(&bound.set));
            proof_objects.push(ProofObject::Expression(predicate));
        }
        ExpressionKind::SetMap { expression, bounds } => {
            proof_objects.push(ProofObject::Expression(expression));
            push_bound_sets(proof_objects, bounds);
        }
        ExpressionKind::FunctionSet { domain, range } => {
            proof_objects.push(ProofObject::Expression(domain));
            proof_objects.push(ProofObject::Expression(range));
        }
        ExpressionKind::Record { fields, .. } => {
            proof_objects.extend(fields.iter().map(|field| ProofObject::Expression(&field.value)));
        }
        ExpressionKind::Except { function, updates } => {
            proof_objects.push(ProofObject::Expression(function));
            for update in updates {
                for step in &update.path {
                    if let ExceptPathStep::Index { args, .. } = step {
                        push_expressions(proof_objects, args);
                    }
                }
                proof_objects.push(ProofObject::Expression(&update.value));
            }
        }
        ExpressionKind::FunctionApplication { function, args } => {
            proof_objects.push(ProofObject::Expression(function));
            push_expressions(proof_objects, args);
        }
        ExpressionKind::FieldAccess { record, .. } => proof_objects.push(ProofObject::Expression(record)),
        ExpressionKind::Product { factors } => push_expressions(proof_objects, factors),
        ExpressionKind::Action { action, subscript, .. } => {
            proof_objects.push(ProofObject::Expression(action));
            proof_objects.push(ProofObject::Expression(subscript));
        }
        ExpressionKind::Fairness { subscript, action, .. } => {
            proof_objects.push(ProofObject::Expression(subscript));
            proof_objects.push(ProofObject::Expression(action));
        }
        ExpressionKind::Subexpression { selectors, .. } => {
            for selector in selectors {
                if let Selector::Name { args, .. } | Selector::Bound { args } = selector {
                    push_expressions(proof_objects, args);
                }
            }
        }
    }
}

fn push_proof_children<'a>(proof_objects: &mut Vec<ProofObject<'a>>, current: &ProofObject<'a>) {
    match *current {
        ProofObject::Theorem(theorem) => {
            proof_objects.push(ProofObject::Statement(&theorem.statement));
            if let Some(proof) = &theorem.proof {
                proof_objects.push(ProofObject::Proof(proof));
            }
        }
        ProofObject::UseOrHide(use_or_hide) => {
            push_facts(proof_objects, &use_or_hide.facts.facts);
            push_facts(proof_objects, &use_or_hide.facts.defs);
        }
        ProofObject::Proof(proof) => match proof {
            Proof::Obvious { .. } | Proof::Omitted { .. } => {}
            Proof::By { facts, .. } => {
                push_facts(proof_objects, &facts.facts);
                push_facts(proof_objects, &facts.defs);
            }
            Proof::Steps { steps, .. } => proof_objects.extend(steps.iter().map(ProofObject::Step)),
        },
        ProofObject::Step(step) => {
            match &step.body {
                StepBody::UseOrHide(use_or_hide) => proof_objects.push(ProofObject::UseOrHide(use_or_hide)),
                StepBody::Instance(instance) => proof_objects.push(ProofObject::Instance(instance)),
                StepBody::Define { definitions, .. } => {
                    proof_objects.extend(definitions.iter().map(|unit| match unit {
                        DefinitionUnit::Definition(definition) => ProofObject::Definition(definition),
                        DefinitionUnit::Instance(instance) => ProofObject::Instance(instance),
                    }));
                }
                StepBody::Have(expression) | StepBody::Case(expression) => {
                    proof_objects.push(ProofObject::Expression(expression));
                }
                StepBody::Take { bounds, .. } => push_bound_sets(proof_objects, bounds),
                StepBody::Witness(expressions) => push_expressions(proof_objects, expressions),
                StepBody::Pick { bounds, body, .. } => {
                    push_bound_sets(proof_objects, bounds);
                    proof_objects.push(ProofObject::Expression(body));
                }
                StepBody::Assert { statement, .. } => proof_objects.push(ProofObject::Statement(statement)),
                StepBody::Qed => {}
            }
            if let Some(proof) = &step.proof {
                proof_objects.push(ProofObject::Proof(proof));
            }
        }
        ProofObject::Statement(Statement::Expression(expression)) => proof_objects.push(ProofObject::Expression(expression)),
        ProofObject::Statement(Statement::AssumeProve(assume_prove)) | ProofObject::AssumeProve(assume_prove) => {
            for assumption in &assume_prove.assumptions {
                match assumption {
                    Hypothesis::Expression(expression) => proof_objects.push(ProofObject::Expression(expression)),
                    Hypothesis::NewSymbol(symbol) => {
                        if let Some(set) = &symbol.set {
                            proof_objects.push(ProofObject::Expression(set));
                        }
                    }
                    Hypothesis::AssumeProve(inner) => proof_objects.push(ProofObject::AssumeProve(inner)),
                }
            }
            proof_objects.push(ProofObject::Expression(&assume_prove.conclusion));
        }
        ProofObject::Definition(definition) => push_definition(proof_objects, definition),
        ProofObject::Instance(instance) => {
            proof_objects.extend(instance.substitutions.iter().map(|substitution| ProofObject::Expression(&substitution.expression)));
        }
        ProofObject::Expression(expression) => push_expression_children(proof_objects, expression),
    }
}

fn get_module_syntax<'a>(module: &'a Module<'static>) -> ModuleSyntax<'a> {
    let mut syntax = ModuleSyntax { records: vec![], definitions: vec![], names: vec![] };
    let mut pending = vec![];
    let mut proof_objects = vec![];
    for unit in &module.units {
        match unit {
            ModuleUnit::Definition(index) => add_syntax_definition(&mut syntax, &mut pending, &module.definitions[*index]),
            ModuleUnit::Instance(index) => add_syntax_instance(&mut syntax, &mut pending, &module.instances[*index]),
            ModuleUnit::Assumption(index) => pending.push(&module.assumptions[*index].expression),
            ModuleUnit::Theorem(index) => proof_objects.push(ProofObject::Theorem(&module.theorems[*index])),
            ModuleUnit::Use(index) => proof_objects.push(ProofObject::UseOrHide(&module.uses[*index])),
            _ => {}
        }
    }
    while let Some(current) = proof_objects.pop() {
        match current {
            ProofObject::Expression(Expression { kind: ExpressionKind::Record { fields, .. }, .. }) => {
                syntax.records.push(fields);
            }
            ProofObject::Definition(definition) => {
                syntax.definitions.push(definition);
                syntax.names.push(definition.get_name());
            }
            ProofObject::Instance(instance) => syntax.names.extend(instance.name),
            _ => {}
        }
        push_proof_children(&mut proof_objects, &current);
    }
    while let Some(current) = pending.pop() {
        match &current.kind {
            ExpressionKind::Record { fields, .. } => syntax.records.push(fields),
            ExpressionKind::Let { definitions, instances, body, .. } => {
                for definition in definitions {
                    add_syntax_definition(&mut syntax, &mut pending, definition);
                }
                for instance in instances.iter().flatten() {
                    add_syntax_instance(&mut syntax, &mut pending, instance);
                }
                pending.push(body);
                continue;
            }
            _ => {}
        }
        for_each_child(current, &mut |child| pending.push(child));
    }
    syntax
}

fn get_record_domain<'a>(fields: &'a [RecordField<'static>]) -> RecordDomain<'a> {
    let mut names: Vec<&str> = fields.iter().map(|field| field.name).collect();
    names.sort_by(|left, right| left.encode_utf16().cmp(right.encode_utf16()));
    (fields.len(), names)
}

fn is_inner_built_from_declarations<'a>(
    expression: &'a Expression<'static>,
    known: &mut HashSet<&'a str>,
    declared: &HashSet<&str>,
    definitions: &HashMap<&'a str, Option<&'a Definition<'static>>>,
    set_operators: &[&'a Definition<'static>],
) -> bool {
    let mut visited: Vec<&Definition<'static>> = vec![];
    let mut pending = vec![expression];
    while let Some(current) = pending.pop() {
        let name = match &current.kind {
            ExpressionKind::Lambda { .. } | ExpressionKind::OperatorReference { .. } | ExpressionKind::Subexpression { .. } => {
                continue;
            }
            ExpressionKind::Let { definitions, instances, .. } => {
                known.extend(definitions.iter().map(|definition| definition.get_name()));
                known.extend(instances.iter().flatten().filter_map(|instance| instance.name));
                None
            }
            ExpressionKind::Identifier { name, .. } | ExpressionKind::Apply { operator: name, .. } => Some(name.as_ref()),
            _ => None,
        };
        if let Some(name) = name {
            if name == "BOOLEAN" || declared.contains(name) {
                return true;
            }
            if !known.contains(name) && !name.is_empty() && name.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_') {
                return true;
            }
            if let Some(definition) = definitions.get(name).copied().flatten() {
                if set_operators.iter().any(|operator| ptr::eq(*operator, definition)) {
                    return true;
                }
                if !visited.iter().any(|item| ptr::eq(*item, definition)) {
                    visited.push(definition);
                    for_each_definition_expression(definition, &mut |child| pending.push(child));
                }
            }
        }
        for_each_child(current, &mut |child| pending.push(child));
    }
    false
}

pub fn is_lint_clean(sources: &[ParsedSanySource], linted_names: &[&'static str]) -> bool {
    let entries: Vec<LintEntry<'_>> = sources
        .iter()
        .map(|parsed_source| {
            let module = &parsed_source.source.module;
            let mut dependencies = parsed_source.dependencies.extendees.clone();
            dependencies.extend(parsed_source.dependencies.instancees.iter().copied());
            let mut imports = module.extends.clone();
            imports.extend(module.instances.iter().filter(|instance| instance.name.is_none()).map(|instance| instance.module));
            LintEntry { module, dependencies, imports, names: get_symbol_names(module) }
        })
        .collect();
    let entries_by_name: HashMap<&str, usize> =
        entries.iter().enumerate().map(|(index, entry)| (entry.module.name, index)).collect();
    for (entry_index, entry) in entries.iter().enumerate() {
        if !linted_names.contains(&entry.module.name) {
            continue;
        }
        let module = entry.module;
        let fields = get_record_fields(module);
        if fields.is_empty() {
            continue;
        }
        let closure = get_closure(&entries, &entries_by_name, entry_index, |current| &current.dependencies);
        let mut known: HashSet<&str> = BUILTIN_OPERATORS.iter().map(|operator| operator.0).collect();
        for current in &closure {
            known.extend(current.names.iter().copied());
        }
        if !fields.iter().any(|field| known.contains(field)) {
            continue;
        }
        let syntax = get_module_syntax(module);
        let mut warned_domains: Vec<RecordDomain<'_>> = vec![];
        for record in &syntax.records {
            if record.iter().any(|field| known.contains(field.name)) {
                let domain = get_record_domain(record);
                if !warned_domains.contains(&domain) {
                    warned_domains.push(domain);
                }
            }
        }
        if warned_domains.is_empty() {
            continue;
        }
        known.extend(syntax.names.iter().copied());
        let declared: HashSet<&str> = get_closure(&entries, &entries_by_name, entry_index, |current| &current.module.extends)
            .iter()
            .flat_map(|current| current.module.constants.iter().chain(&current.module.variables))
            .map(|declaration| declaration.name)
            .collect();
        let imported: Vec<&Module<'static>> =
            get_closure(&entries, &entries_by_name, entry_index, |current| &current.imports).iter().map(|current| current.module).collect();
        let mut definitions: HashMap<&str, Option<&Definition<'static>>> = HashMap::new();
        for definition in imported.iter().flat_map(|current| &current.definitions).chain(syntax.definitions.iter().copied()) {
            let entry = match definitions.get(definition.get_name()) {
                Some(other) => other.filter(|other| ptr::eq(*other, definition)),
                None => Some(definition),
            };
            definitions.insert(definition.get_name(), entry);
        }
        let set_operators: Vec<&Definition<'static>> = imported
            .iter()
            .flat_map(|current| {
                current.definitions.iter().filter(|definition| {
                    SET_OPERATORS.iter().any(|operator| operator.0 == current.name && operator.1 == definition.get_name())
                })
            })
            .collect();
        for domain in &warned_domains {
            let mut is_exempt = false;
            for record in &syntax.records {
                if get_record_domain(record) == *domain
                    && record.iter().any(|field| {
                        is_inner_built_from_declarations(&field.value, &mut known, &declared, &definitions, &set_operators)
                    })
                {
                    is_exempt = true;
                    break;
                }
            }
            if !is_exempt {
                return false;
            }
        }
    }
    true
}

pub struct SemanticReport {
    pub text: String,
    pub is_failed: bool,
    pub lint_warnings: Vec<String>,
}

pub fn accept_specification(sources: &[ParsedSource]) -> SemanticReport {
    let text = sources.iter().map(|source| format!("Semantic processing of module {}\n", source.module.name)).collect();
    SemanticReport { text, is_failed: false, lint_warnings: vec![] }
}

pub fn analyze_specification(sources: &[ParsedSource], is_lint_clean: bool) -> CheckResult<SemanticReport> {
    let files: Vec<SourceFile<'_, 'static>> =
        sources.iter().map(|source| SourceFile::new(source.module.name, source.text, &source.tokens)).collect();
    let mut text = String::new();
    let mut is_failed = false;
    let generated = generate_sany_specification(sources, &files, |generation, module| {
        text.push_str(&format!("Semantic processing of module {}\n", generation.arena.node(module).get_name()));
        if generation.messages.iter().all(|message| message.is_warning) {
            LevelChecker { arena: &mut generation.arena, messages: &mut generation.messages }.check_module_levels(module);
        }
        let messages = &generation.messages;
        if messages.iter().any(|message| !message.is_warning) {
            is_failed = true;
        }
        let warning_count = messages.iter().filter(|message| message.is_warning).count();
        if warning_count > 0 {
            text.push_str(&format!("*** Warnings: {warning_count}\n\n"));
            for warning in messages.iter().filter(|message| message.is_warning) {
                text.push_str(&format!("{}\n\n\n\n", format_message(warning)));
            }
        }
        let error_count = messages.len() - warning_count;
        if error_count == 0 {
            return;
        }
        text.push_str(&format!("Semantic errors:\n\n*** Errors: {error_count}\n\n"));
        for error in messages.iter().filter(|message| !message.is_warning) {
            text.push_str(&format!("{}\n\n\n", format_message(error)));
        }
    });
    let Ok((generation, modules)) = generated else {
        return Err(unsupported("a SANY syntax error"));
    };
    let mut lint_warnings = vec![];
    if is_failed || is_lint_clean {
        return Ok(SemanticReport { text, is_failed, lint_warnings });
    }
    for module in modules {
        if UNLINTED_MODULES.contains(&generation.arena.node(module).get_name()) {
            continue;
        }
        for warning in lint_sany_module(&generation.arena, module) {
            lint_warnings.push(format!("{}\n\n{}", format_sany_location(&warning.location), warning.text));
        }
    }
    Ok(SemanticReport { text, is_failed, lint_warnings })
}
