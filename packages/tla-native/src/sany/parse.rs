use std::cmp::Ordering;
use std::collections::{HashMap, HashSet};

use crate::ast::{
    AssumeProve, Definition, DefinitionUnit, ExceptPathStep, Expression, ExpressionKind, Facts, Fact,
    Hypothesis, Instance, Location, Module, ModuleUnit, Proof, Selector, Statement, StepBody,
};
use crate::errors::ParseError;
use crate::parser::parse_sany_module;
use crate::sany::generator::ParsedSource;

pub enum SanyFailure {
    Fatal { message: String, location: Option<String>, parse_error: Option<String> },
    Unsupported(String),
}

fn is_before(left: &Location, right: &Location) -> bool {
    left.line < right.line || (left.line == right.line && left.column < right.column)
}

fn compare_locations(left: &Location, right: &Location) -> Ordering {
    if is_before(left, right) {
        Ordering::Less
    } else if is_before(right, left) {
        Ordering::Greater
    } else {
        Ordering::Equal
    }
}

pub type Instances<'a> = Vec<&'a Instance<'static>>;

pub fn for_each_child<'a>(expression: &'a Expression<'static>, visit: &mut dyn FnMut(&'a Expression<'static>)) {
    match &expression.kind {
        ExpressionKind::Number { .. }
        | ExpressionKind::Decimal { .. }
        | ExpressionKind::String { .. }
        | ExpressionKind::Identifier { .. }
        | ExpressionKind::OperatorReference { .. }
        | ExpressionKind::ExceptAt => {}
        ExpressionKind::Apply { args, .. } | ExpressionKind::Bracket { args } => args.iter().for_each(visit),
        ExpressionKind::Lambda { body, .. }
        | ExpressionKind::UnboundedQuantifier { body, .. }
        | ExpressionKind::Label { body, .. } => visit(body),
        ExpressionKind::Junction { operands, .. } => operands.iter().for_each(visit),
        ExpressionKind::Prime(inner)
        | ExpressionKind::Unchanged(inner)
        | ExpressionKind::Enabled(inner)
        | ExpressionKind::Always(inner)
        | ExpressionKind::Eventually(inner) => visit(inner),
        ExpressionKind::If { condition, consequent, alternative } => {
            visit(condition);
            visit(consequent);
            visit(alternative);
        }
        ExpressionKind::Case { arms, other, .. } => {
            for arm in arms {
                visit(&arm.condition);
                visit(&arm.body);
            }
            if let Some(other) = other {
                visit(other);
            }
        }
        ExpressionKind::Let { definitions, body, .. } => {
            for definition in definitions {
                for_each_definition_expression(definition, visit);
            }
            visit(body);
        }
        ExpressionKind::Quantified { bounds, body, .. } | ExpressionKind::FunctionConstruction { bounds, body } => {
            for bound in bounds {
                visit(&bound.set);
            }
            visit(body);
        }
        ExpressionKind::Choose { set, body, .. } => {
            if let Some(set) = set {
                visit(set);
            }
            visit(body);
        }
        ExpressionKind::SetEnumeration { elements } | ExpressionKind::Tuple { elements } => {
            elements.iter().for_each(visit)
        }
        ExpressionKind::SetFilter { bound, predicate } => {
            visit(&bound.set);
            visit(predicate);
        }
        ExpressionKind::SetMap { expression, bounds } => {
            visit(expression);
            for bound in bounds {
                visit(&bound.set);
            }
        }
        ExpressionKind::FunctionSet { domain, range } => {
            visit(domain);
            visit(range);
        }
        ExpressionKind::Record { fields, .. } => {
            for field in fields {
                visit(&field.value);
            }
        }
        ExpressionKind::Except { function, updates } => {
            visit(function);
            for update in updates {
                for step in &update.path {
                    if let ExceptPathStep::Index { args, .. } = step {
                        args.iter().for_each(&mut *visit);
                    }
                }
                visit(&update.value);
            }
        }
        ExpressionKind::FunctionApplication { function, args } => {
            visit(function);
            args.iter().for_each(visit);
        }
        ExpressionKind::FieldAccess { record, .. } => visit(record),
        ExpressionKind::Product { factors } => factors.iter().for_each(visit),
        ExpressionKind::Action { action, subscript, .. } => {
            visit(action);
            visit(subscript);
        }
        ExpressionKind::Fairness { subscript, action, .. } => {
            visit(subscript);
            visit(action);
        }
        ExpressionKind::Subexpression { selectors, .. } => {
            for selector in selectors {
                if let Selector::Name { args, .. } | Selector::Bound { args } = selector {
                    args.iter().for_each(&mut *visit);
                }
            }
        }
    }
}

pub fn for_each_definition_expression<'a>(
    definition: &'a Definition<'static>,
    visit: &mut dyn FnMut(&'a Expression<'static>),
) {
    match definition {
        Definition::Function(function) => {
            for bound in &function.bounds {
                visit(&bound.set);
            }
            visit(&function.body);
        }
        Definition::Operator(operator) => visit(&operator.body),
    }
}

fn add_instances<'a>(instances: &mut Instances<'a>, instance: &'a Instance<'static>) {
    instances.push(instance);
    for substitution in &instance.substitutions {
        add_let_instances(instances, &substitution.expression);
    }
}

enum LetUnit<'a> {
    Definition(&'a Definition<'static>),
    Instance(&'a Instance<'static>),
}

fn get_definition_location<'a>(definition: &'a Definition<'static>) -> &'a Location {
    match definition {
        Definition::Operator(operator) => &operator.location,
        Definition::Function(function) => &function.location,
    }
}

fn add_let_instances<'a>(instances: &mut Instances<'a>, expression: &'a Expression<'static>) {
    if let ExpressionKind::Let { definitions, instances: let_instances, body, .. } = &expression.kind {
        let mut units: Vec<(&Location, LetUnit<'a>)> = definitions
            .iter()
            .map(|definition| (get_definition_location(definition), LetUnit::Definition(definition)))
            .chain(
                let_instances
                    .iter()
                    .flatten()
                    .map(|instance| (&instance.location, LetUnit::Instance(instance))),
            )
            .collect();
        units.sort_by(|left, right| compare_locations(left.0, right.0));
        for unit in units {
            match unit.1 {
                LetUnit::Definition(definition) => add_definition_instances(instances, definition),
                LetUnit::Instance(instance) => add_instances(instances, instance),
            }
        }
        return add_let_instances(instances, body);
    }
    for_each_child(expression, &mut |child| add_let_instances(instances, child));
}

fn add_definition_instances<'a>(instances: &mut Instances<'a>, definition: &'a Definition<'static>) {
    for_each_definition_expression(definition, &mut |expression| add_let_instances(instances, expression));
}

fn add_definition_unit_instances<'a>(instances: &mut Instances<'a>, unit: &'a DefinitionUnit<'static>) {
    match unit {
        DefinitionUnit::Instance(instance) => add_instances(instances, instance),
        DefinitionUnit::Definition(definition) => add_definition_instances(instances, definition),
    }
}

fn add_fact_instances<'a>(instances: &mut Instances<'a>, facts: &'a Facts<'static>) {
    for fact in facts.facts.iter().chain(&facts.defs) {
        if let Fact::Expression(expression) = fact {
            add_let_instances(instances, expression);
        }
    }
}

fn add_assume_prove_instances<'a>(instances: &mut Instances<'a>, statement: &'a AssumeProve<'static>) {
    for assumption in &statement.assumptions {
        match assumption {
            Hypothesis::NewSymbol(symbol) => {
                if let Some(set) = &symbol.set {
                    add_let_instances(instances, set);
                }
            }
            Hypothesis::Expression(expression) => add_let_instances(instances, expression),
            Hypothesis::AssumeProve(inner) => add_assume_prove_instances(instances, inner),
        }
    }
    add_let_instances(instances, &statement.conclusion);
}

fn add_statement_instances<'a>(instances: &mut Instances<'a>, statement: &'a Statement<'static>) {
    match statement {
        Statement::Expression(expression) => add_let_instances(instances, expression),
        Statement::AssumeProve(assume_prove) => add_assume_prove_instances(instances, assume_prove),
    }
}

fn add_step_instances<'a>(instances: &mut Instances<'a>, body: &'a StepBody<'static>) {
    match body {
        StepBody::UseOrHide(use_or_hide) => add_fact_instances(instances, &use_or_hide.facts),
        StepBody::Instance(instance) => add_instances(instances, instance),
        StepBody::Define { definitions, .. } => {
            for definition in definitions {
                add_definition_unit_instances(instances, definition);
            }
        }
        StepBody::Have(expression) | StepBody::Case(expression) => add_let_instances(instances, expression),
        StepBody::Witness(expressions) => {
            for expression in expressions {
                add_let_instances(instances, expression);
            }
        }
        StepBody::Take { bounds, .. } => {
            for bound in bounds {
                add_let_instances(instances, &bound.set);
            }
        }
        StepBody::Pick { bounds, body, .. } => {
            for bound in bounds {
                add_let_instances(instances, &bound.set);
            }
            add_let_instances(instances, body);
        }
        StepBody::Assert { statement, .. } => add_statement_instances(instances, statement),
        StepBody::Qed => {}
    }
}

fn add_proof_instances<'a>(instances: &mut Instances<'a>, proof: Option<&'a Proof<'static>>) {
    match proof {
        Some(Proof::By { facts, .. }) => add_fact_instances(instances, facts),
        Some(Proof::Steps { steps, .. }) => {
            for step in steps {
                add_step_instances(instances, &step.body);
                add_proof_instances(instances, step.proof.as_deref());
            }
        }
        _ => {}
    }
}

fn is_internal_instance(module: &Module<'static>, instance: &Instance<'static>) -> bool {
    let mut seen = HashSet::new();
    for unit in &module.units {
        match unit {
            ModuleUnit::Module(index) => {
                seen.insert(module.modules[*index].name);
            }
            ModuleUnit::Instance(index) if module.instances[*index].module == instance.module => {
                return seen.contains(instance.module);
            }
            _ => {}
        }
    }
    // Deviation from SANY: SpecObj#instanceResolvesToInternalModule reads only top-level INSTANCEs, so SANY loads an inner module that only a LET instantiates a second time. MonolithSpecExtractor#module copies it from the root file up to the first ==== line, so SANY rejects it as multiply defined, or fails to parse it when it has an inner module of its own.
    module
        .modules
        .iter()
        .any(|inner| inner.name == instance.module && is_before(&inner.location, &instance.location))
}

pub struct Dependencies {
    pub extendees: Vec<&'static str>,
    pub instancees: Vec<&'static str>,
    importers: HashMap<&'static str, &'static str>,
}

type ModuleContext<'a> = Vec<(&'static str, &'a Module<'static>)>;

fn get_context_module<'a>(context: &ModuleContext<'a>, name: &str) -> Option<&'a Module<'static>> {
    context.iter().find(|entry| entry.0 == name).map(|entry| entry.1)
}

fn set_context_module<'a>(context: &mut ModuleContext<'a>, name: &'static str, module: &'a Module<'static>) {
    match context.iter_mut().find(|entry| entry.0 == name) {
        Some(entry) => entry.1 = module,
        None => context.push((name, module)),
    }
}

fn add_imports(
    dependencies: &mut Dependencies,
    is_instancees: bool,
    names: impl Iterator<Item = &'static str>,
    current: &'static str,
) {
    for name in names {
        if is_instancees {
            dependencies.instancees.push(name);
        } else {
            dependencies.extendees.push(name);
        }
        dependencies.importers.entry(name).or_insert(current);
    }
}

// ParseUnit.java:607 and 660: getInstances collects the INSTANCEs of every body unit but the inner modules.
pub fn get_module_instances<'a>(current: &'a Module<'static>) -> Instances<'a> {
    let mut instances = Instances::new();
    for unit in &current.units {
        match unit {
            ModuleUnit::Instance(index) => add_instances(&mut instances, &current.instances[*index]),
            ModuleUnit::Definition(index) => add_definition_instances(&mut instances, &current.definitions[*index]),
            ModuleUnit::Theorem(index) => {
                let theorem = &current.theorems[*index];
                add_statement_instances(&mut instances, &theorem.statement);
                add_proof_instances(&mut instances, theorem.proof.as_ref());
            }
            ModuleUnit::Assumption(index) => add_let_instances(&mut instances, &current.assumptions[*index].expression),
            ModuleUnit::Use(index) => add_fact_instances(&mut instances, &current.uses[*index].facts),
            _ => {}
        }
    }
    instances
}

fn visit_dependencies<'a>(dependencies: &mut Dependencies, current: &'a Module<'static>, context: ModuleContext<'a>) {
    let is_external = |name: &str| get_context_module(&context, name).is_none();
    add_imports(dependencies, false, current.extends.iter().copied().filter(|name| is_external(name)), current.name);
    let instances = get_module_instances(current);
    let instancees: Vec<&'static str> = instances
        .iter()
        .filter(|instance| is_external(instance.module) && !is_internal_instance(current, instance))
        .map(|instance| instance.module)
        .collect();
    add_imports(dependencies, true, instancees.into_iter(), current.name);
    let mut peers = context.clone();
    for inner in &current.modules {
        let mut inner_context = peers.clone();
        let mut extenders: Vec<*const Module<'static>> = vec![];
        add_extended_inner_modules(inner, &mut inner_context, &mut extenders);
        visit_dependencies(dependencies, inner, inner_context);
        set_context_module(&mut peers, inner.name, inner);
    }
}

fn add_extended_inner_modules<'a>(
    extender: &'a Module<'static>,
    inner_context: &mut ModuleContext<'a>,
    extenders: &mut Vec<*const Module<'static>>,
) {
    let pointer: *const Module<'static> = extender;
    if extenders.contains(&pointer) {
        return;
    }
    extenders.push(pointer);
    for name in &extender.extends {
        let Some(extendee) = get_context_module(inner_context, name) else {
            continue;
        };
        for extendee_inner in &extendee.modules {
            if get_context_module(inner_context, extendee_inner.name).is_none() {
                inner_context.push((extendee_inner.name, extendee_inner));
            }
        }
        add_extended_inner_modules(extendee, inner_context, extenders);
    }
}

fn get_dependencies(module: &Module<'static>) -> Dependencies {
    let mut dependencies = Dependencies { extendees: vec![], instancees: vec![], importers: HashMap::new() };
    visit_dependencies(&mut dependencies, module, vec![]);
    dependencies
}

pub struct ParsedSanySource {
    pub source: ParsedSource,
    pub dependencies: Dependencies,
}

struct UnresolvedName {
    name: &'static str,
    importer: &'static str,
    naming_module: &'static str,
}

struct SpecificationParser<'l> {
    root_source: &'static str,
    root_file_name: &'static str,
    root_file_path: String,
    load_module: &'l mut dyn FnMut(&str) -> Option<&'static str>,
    root_extendees: &'l [&'static str],
    on_parse: &'l mut dyn FnMut(&str),
    parsed_sources: &'l mut dyn FnMut(&str) -> Option<ParsedSource>,
    sources: HashMap<&'static str, ParsedSanySource>,
    order: Vec<&'static str>,
    visiting: HashSet<&'static str>,
    path: Vec<&'static str>,
    resolutions: HashMap<&'static str, HashSet<&'static str>>,
}

impl SpecificationParser<'_> {
    fn parse_source(&mut self, name: &str, text: &'static str) -> Result<ParsedSource, SanyFailure> {
        if let Some(parsed) = (self.parsed_sources)(name).filter(|parsed| parsed.text == text) {
            return Ok(parsed);
        }
        let file = if name == self.root_file_name { self.root_file_path.clone() } else { format!("{name}.tla") };
        match parse_sany_module(text) {
            Ok(parsed) => Ok(ParsedSource { text, module: parsed.module, tokens: parsed.tokens }),
            Err(ParseError::Unsupported { message }) => Err(SanyFailure::Unsupported(message)),
            Err(ParseError::Syntax { .. }) => Err(SanyFailure::Unsupported(format!(
                "tla-native has no port of getSanyParseError, which reports why module {name} from file {file} does not parse"
            ))),
        }
    }

    fn get_source(&mut self, name: &'static str, text: Option<&'static str>, importer: Option<&'static str>) -> Result<(), SanyFailure> {
        if self.sources.contains_key(name) {
            return Ok(());
        }
        let Some(text) = text else {
            return Err(SanyFailure::Fatal {
                message: format!(
                    "Cannot find source file for module {name} imported in module {}.",
                    importer.unwrap_or("undefined")
                ),
                location: importer.map(str::to_string),
                parse_error: None,
            });
        };
        (self.on_parse)(name);
        let source = self.parse_source(name, text)?;
        if source.module.name != name {
            return Err(SanyFailure::Fatal {
                message: format!(
                    "File name '{name}' does not match the name '{}' of the top level module it contains.",
                    source.module.name
                ),
                location: None,
                parse_error: None,
            });
        }
        let dependencies = self.get_module_dependencies(name, &source.module);
        self.sources.insert(name, ParsedSanySource { source, dependencies });
        Ok(())
    }

    fn get_module_dependencies(&self, name: &'static str, module: &Module<'static>) -> Dependencies {
        let mut dependencies = get_dependencies(module);
        if name != self.root_file_name || self.root_extendees.is_empty() {
            return dependencies;
        }
        let position = module.extends.len().min(dependencies.extendees.len());
        for (offset, extendee) in self.root_extendees.iter().enumerate() {
            dependencies.extendees.insert(position + offset, extendee);
        }
        for extendee in self.root_extendees {
            dependencies.importers.entry(extendee).or_insert(name);
        }
        dependencies
    }

    fn calculate_dependencies(
        &mut self,
        name: &'static str,
        text: Option<&'static str>,
        importer: Option<&'static str>,
    ) -> Result<(), SanyFailure> {
        if let Some(cycle_start) = self.path.iter().position(|item| *item == name) {
            let files: Vec<String> =
                self.path[cycle_start..].iter().chain([&name]).map(|file| format!("{file}.tla")).collect();
            return Err(SanyFailure::Fatal {
                message: format!("Circular dependency among .tla files; dependency cycle is:\n\n  {}", files.join(" --> ")),
                location: None,
                parse_error: None,
            });
        }
        if self.visiting.contains(name) {
            return Ok(());
        }
        self.visiting.insert(name);
        self.path.push(name);
        self.get_source(name, text, importer)?;
        let dependencies = &self.sources[name].dependencies;
        let names: Vec<&'static str> =
            dependencies.extendees.iter().chain(&dependencies.instancees).copied().collect();
        for dependency in names {
            let text = if self.sources.contains_key(dependency) { None } else { (self.load_module)(dependency) };
            self.calculate_dependencies(dependency, text, Some(name))?;
        }
        self.path.pop();
        self.order.push(name);
        Ok(())
    }

    fn is_resolved(&self, importer: &str, name: &str) -> bool {
        self.resolutions.get(importer).is_some_and(|resolved| resolved.contains(name))
    }

    fn find_unresolved(
        &self,
        name: &'static str,
        is_instancees: bool,
        visited: &mut HashSet<&'static str>,
    ) -> Option<UnresolvedName> {
        let entry = self.sources.get(name)?;
        if !visited.insert(name) {
            return None;
        }
        let dependencies = &entry.dependencies;
        let candidates = if is_instancees { &dependencies.instancees } else { &dependencies.extendees };
        if let Some(unresolved) = candidates.iter().find(|dependency| !self.is_resolved(name, dependency)) {
            let naming_module = dependencies.importers.get(unresolved).copied().unwrap_or(name);
            return Some(UnresolvedName { name: unresolved, importer: name, naming_module });
        }
        for dependency in dependencies.extendees.iter().chain(&dependencies.instancees) {
            if !self.is_resolved(name, dependency) {
                continue;
            }
            if let Some(found) = self.find_unresolved(dependency, is_instancees, visited) {
                return Some(found);
            }
        }
        None
    }

    fn load_specification(&mut self, root_name: &'static str) -> Result<(), SanyFailure> {
        self.get_source(root_name, Some(self.root_source), None)?;
        loop {
            let next = self
                .find_unresolved(root_name, false, &mut HashSet::new())
                .or_else(|| self.find_unresolved(root_name, true, &mut HashSet::new()));
            let Some(next) = next else {
                return Ok(());
            };
            if !self.sources.contains_key(next.name) {
                let text = (self.load_module)(next.name);
                self.get_source(next.name, text, Some(next.naming_module))?;
            }
            self.resolutions.entry(next.importer).or_default().insert(next.name);
        }
    }
}

pub fn parse_sany_specification(
    root_source: &'static str,
    root_file_name: &'static str,
    load_module: &mut dyn FnMut(&str) -> Option<&'static str>,
    root_extendees: &[&'static str],
    on_parse: &mut dyn FnMut(&str),
    parsed_sources: &mut dyn FnMut(&str) -> Option<ParsedSource>,
) -> Result<Vec<ParsedSanySource>, SanyFailure> {
    let mut parser = SpecificationParser {
        root_source,
        root_file_name,
        root_file_path: format!("{root_file_name}.tla"),
        load_module,
        root_extendees,
        on_parse,
        parsed_sources,
        sources: HashMap::new(),
        order: vec![],
        visiting: HashSet::new(),
        path: vec![],
        resolutions: HashMap::new(),
    };
    parser.load_specification(root_file_name)?;
    parser.calculate_dependencies(root_file_name, Some(root_source), None)?;
    let order = std::mem::take(&mut parser.order);
    Ok(order
        .into_iter()
        .map(|name| parser.sources.remove(name).expect("a parsed module"))
        .collect())
}

pub fn extract_module(source: &str, name: &str) -> Option<String> {
    let trimmed = source
        .strip_suffix("\r\n")
        .or_else(|| source.strip_suffix('\n'))
        .or_else(|| source.strip_suffix('\r'))
        .unwrap_or(source);
    let lines = split_lines(trimmed);
    let start = lines.iter().position(|line| get_module_header_name(line) == Some(name))?;
    let end = lines
        .iter()
        .enumerate()
        .position(|(index, line)| index > start && is_module_end(line));
    let section = &lines[start..end.map_or(lines.len(), |end| end + 1)];
    Some(format!("{}\n", section.join("\n")))
}

pub fn split_lines(text: &str) -> Vec<&str> {
    let mut lines = vec![];
    let bytes = text.as_bytes();
    let mut start = 0;
    let mut index = 0;
    while index < bytes.len() {
        match bytes[index] {
            b'\r' => {
                lines.push(&text[start..index]);
                index += if bytes.get(index + 1) == Some(&b'\n') { 2 } else { 1 };
                start = index;
            }
            b'\n' => {
                lines.push(&text[start..index]);
                index += 1;
                start = index;
            }
            _ => index += 1,
        }
    }
    lines.push(&text[start..]);
    lines
}

fn is_header_space(character: char) -> bool {
    matches!(character, ' ' | '\t' | '\u{b}' | '\u{c}')
}

fn get_module_header_name(line: &str) -> Option<&str> {
    let rest = line.trim_start_matches('-');
    if line.len() - rest.len() < 4 {
        return None;
    }
    let rest = rest.trim_start_matches(is_header_space).strip_prefix("MODULE")?;
    let name_start = rest.trim_start_matches(is_header_space);
    if name_start.len() == rest.len() {
        return None;
    }
    let name_end = name_start.trim_start_matches(|character: char| character.is_ascii_alphanumeric() || character == '_');
    let name = &name_start[..name_start.len() - name_end.len()];
    if name.is_empty() {
        return None;
    }
    let dashes = name_end.trim_start_matches(is_header_space);
    (dashes.len() >= 3 && dashes.bytes().all(|byte| byte == b'-')).then_some(name)
}

fn is_module_end(line: &str) -> bool {
    line.starts_with("====") && !line.contains(['\u{85}', '\u{2028}', '\u{2029}'])
}
