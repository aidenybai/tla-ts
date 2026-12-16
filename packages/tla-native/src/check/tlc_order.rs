use std::borrow::Cow;
use std::collections::HashMap;

use crate::ast::{Location, Module, ModuleUnit};
use crate::sany::parse::get_module_instances;
use crate::lexer::{Token, TokenKind};

use super::config::{ConfigValue, ModelConfig};
use super::errors::{unsupported, CheckResult};
use super::fx_hash::{FxHashMap, FxHashSet};
use super::leak;
use super::jar_data::{SANY_BUILTINS, SANY_NODE_NAMES, SANY_OPERATOR_SYNONYMS, TLC_STARTUP_STRINGS};

pub struct OrderedModule {
    pub tokens: Vec<Token<'static>>,
    pub module: &'static Module<'static>,
    // TLAplusParser.java:1602: every node of a file carries the name of the file's first module.
    pub file: &'static str,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum SymbolKind {
    Builtin,
    Constant,
    Variable,
    Definition,
    Theorem,
}

#[derive(Clone, Copy)]
struct SymbolEntry {
    name: &'static str,
    hash: u32,
    kind: SymbolKind,
    is_local: bool,
}

struct SymbolTable {
    buckets: Vec<Vec<SymbolEntry>>,
    threshold: usize,
    keys: FxHashSet<&'static str>,
    inserted: Vec<SymbolEntry>,
}

const SEMANTIC_PRELUDE: [&str; 5] = ["LAMBDA", "$$InAssume", "nullODN", "nullOpArg", "nullLabelNode"];

const THEOREM_KEYWORDS: [&str; 4] = ["THEOREM", "LEMMA", "COROLLARY", "PROPOSITION"];

pub fn get_java_hash_code(text: &str) -> i32 {
    let mut hash: i32 = 0;
    for unit in text.encode_utf16() {
        hash = hash.wrapping_mul(31).wrapping_add(unit as i32);
    }
    hash
}

fn get_canonical_name(name: &'static str) -> &'static str {
    for synonyms in SANY_OPERATOR_SYNONYMS.iter() {
        if synonyms.contains(&name) {
            return synonyms[0];
        }
    }
    name
}

impl SymbolTable {
    fn new() -> SymbolTable {
        SymbolTable { buckets: vec![vec![]; 11], threshold: 8, keys: FxHashSet::default(), inserted: vec![] }
    }

    fn for_each_entry(&self, visit: &mut dyn FnMut(&SymbolEntry)) {
        for bucket in self.buckets.iter().rev() {
            for entry in bucket.iter().rev() {
                visit(entry);
            }
        }
    }

    fn rehash(&mut self) {
        let capacity = self.buckets.len() * 2 + 1;
        let mut rehashed: Vec<Vec<SymbolEntry>> = vec![vec![]; capacity];
        self.for_each_entry(&mut |entry| rehashed[entry.hash as usize % capacity].push(*entry));
        self.buckets = rehashed;
        self.threshold = (capacity as f64 * 0.75).floor() as usize;
    }

    fn put(&mut self, entry: SymbolEntry) {
        if !self.keys.insert(entry.name) {
            return;
        }
        if self.inserted.len() >= self.threshold {
            self.rehash();
        }
        let bucket = entry.hash as usize % self.buckets.len();
        self.buckets[bucket].push(entry);
        self.inserted.push(entry);
    }

    fn enumerate(&self) -> Vec<SymbolEntry> {
        let mut entries = vec![];
        self.for_each_entry(&mut |entry| entries.push(*entry));
        entries
    }
}

fn create_entry(name: &'static str, kind: SymbolKind, is_local: bool) -> SymbolEntry {
    SymbolEntry { name, hash: (get_java_hash_code(name) & 0x7fffffff) as u32, kind, is_local }
}

fn get_text(tokens: &[Token<'static>], index: usize) -> Option<&'static str> {
    tokens.get(index).map(|token| if matches!(token.kind, TokenKind::Separator | TokenKind::ModuleEnd) {
        token.spelling.unwrap_or(token.text)
    } else {
        token.text
    })
}

fn get_kind(tokens: &[Token<'static>], index: usize) -> Option<TokenKind> {
    tokens.get(index).map(|token| token.kind)
}

struct DeclaredName {
    name: &'static str,
    end: usize,
}

fn get_declared_name(tokens: &[Token<'static>], start: usize) -> DeclaredName {
    let first = get_text(tokens, start).unwrap_or("");
    let second = get_text(tokens, start + 1);
    if first == "_" && get_kind(tokens, start + 1) == Some(TokenKind::Operator) {
        return if get_text(tokens, start + 2) == Some("_") {
            DeclaredName { name: get_canonical_name(second.unwrap_or("")), end: start + 3 }
        } else {
            DeclaredName { name: second.unwrap_or(""), end: start + 2 }
        };
    }
    if get_kind(tokens, start) == Some(TokenKind::Operator) {
        return DeclaredName { name: if first == "-" { "-." } else { get_canonical_name(first) }, end: start + 2 };
    }
    if second != Some("(") {
        return DeclaredName { name: first, end: start + 1 };
    }
    let mut close = start + 2;
    while close < tokens.len() && get_text(tokens, close) != Some(")") {
        close += 1;
    }
    DeclaredName { name: first, end: close + 1 }
}

fn get_declarations(tokens: &[Token<'static>], start: usize) -> Vec<&'static str> {
    let mut names = vec![];
    let mut index = start;
    loop {
        let declared = get_declared_name(tokens, index);
        names.push(declared.name);
        if get_text(tokens, declared.end) != Some(",") {
            return names;
        }
        index = declared.end + 1;
    }
}

fn is_adjacent(tokens: &[Token<'static>], left: usize, right: usize) -> bool {
    right < tokens.len()
        && tokens[right].line == tokens[left].line
        && tokens[right].column == tokens[left].column + get_text(tokens, left).unwrap_or("").encode_utf16().count() as u32
}

fn escape_string(text: &str) -> String {
    let mut escaped = String::from("\"");
    for character in text.chars() {
        match character {
            '\\' => escaped.push_str("\\\\"),
            '"' => escaped.push_str("\\\""),
            '\n' => escaped.push_str("\\n"),
            '\t' => escaped.push_str("\\t"),
            '\r' => escaped.push_str("\\r"),
            '\u{c}' => escaped.push_str("\\f"),
            _ => escaped.push(character),
        }
    }
    escaped.push('"');
    escaped
}

fn is_step_number(text: &str) -> bool {
    text == "*" || text == "+" || (!text.is_empty() && text.bytes().all(|byte| byte.is_ascii_digit()))
}

fn get_token_texts(tokens: &[Token<'static>]) -> Vec<Cow<'static, str>> {
    let mut texts = vec![];
    let mut index = 0;
    while index < tokens.len() {
        let text = get_text(tokens, index).unwrap_or("");
        let is_step_label = text == "<"
            && is_adjacent(tokens, index, index + 1)
            && is_step_number(get_text(tokens, index + 1).unwrap_or(""))
            && get_text(tokens, index + 2) == Some(">")
            && is_adjacent(tokens, index + 1, index + 2);
        if is_step_label {
            index += if is_adjacent(tokens, index + 2, index + 3) { 3 } else { 2 };
            index += 1;
            continue;
        }
        let is_header = text == "MODULE" && index > 0 && get_kind(tokens, index - 1) == Some(TokenKind::Separator);
        if !is_header {
            texts.push(if tokens[index].kind == TokenKind::String { Cow::Owned(escape_string(text)) } else { Cow::Borrowed(text) });
        }
        index += 1;
    }
    texts
}

fn intern_config_value(value: &ConfigValue, intern: &mut dyn FnMut(Cow<'static, str>)) {
    match value {
        ConfigValue::ModelValue(name) => intern(Cow::Owned(name.clone())),
        ConfigValue::String(text) => intern(Cow::Owned(text.clone())),
        ConfigValue::Set(elements) => {
            for element in elements {
                intern_config_value(element, intern);
            }
        }
        _ => {}
    }
}

struct ModulePointer {
    name: &'static str,
    unit: &'static str,
    module: &'static Module<'static>,
    outer: Option<usize>,
    inner: Vec<usize>,
    extends: Vec<&'static str>,
    instances: Vec<&'static str>,
    context: Vec<(&'static str, usize)>,
}

struct ParseUnit {
    root: usize,
    extendees: Vec<&'static str>,
    instancees: Vec<&'static str>,
}

// SpecObj.java:888-994 and ParseUnit.java:377-666: SANY loads modules in the order it resolves each module's EXTENDS and INSTANCE names, inner modules included.
struct SpecObj {
    pointers: Vec<ModulePointer>,
    units: FxHashMap<&'static str, ParseUnit>,
}

impl SpecObj {
    fn resolve(&self, pointer: usize, name: &str) -> Option<usize> {
        self.pointers[pointer].context.iter().find(|entry| entry.0 == name).map(|entry| entry.1)
    }

    fn bind_if_not_bound(&mut self, pointer: usize, name: &'static str, target: usize) {
        if self.resolve(pointer, name).is_none() {
            self.pointers[pointer].context.push((name, target));
        }
    }

    fn create_parse_unit(&mut self, name: &'static str, module: &'static Module<'static>, extra_extends: &[&'static str]) -> CheckResult<usize> {
        let root = self.determine_module_relationships(name, module, None, extra_extends)?;
        self.units.insert(name, ParseUnit { root, extendees: vec![], instancees: vec![] });
        Ok(root)
    }

    fn determine_module_relationships(
        &mut self,
        unit: &'static str,
        module: &'static Module<'static>,
        outer: Option<usize>,
        extra_extends: &[&'static str],
    ) -> CheckResult<usize> {
        let index = self.pointers.len();
        let mut extends = module.extends.clone();
        extends.extend_from_slice(extra_extends);
        self.pointers.push(ModulePointer { name: module.name, unit, module, outer, inner: vec![], extends, instances: vec![], context: vec![] });
        if let Some(outer) = outer {
            self.pointers[outer].inner.push(index);
        }
        self.calculate_context_within_parse_unit(index)?;
        for body_unit in &module.units {
            if let ModuleUnit::Module(inner) = body_unit {
                self.determine_module_relationships(unit, &module.modules[*inner], Some(index), &[])?;
            }
        }
        self.pointers[index].instances = get_module_instances(module).iter().map(|instance| instance.module).collect();
        Ok(index)
    }

    fn calculate_context_within_parse_unit(&mut self, current: usize) -> CheckResult<()> {
        let mut ancestor = current;
        while let Some(outer) = self.pointers[ancestor].outer {
            for (name, target) in self.pointers[outer].context.clone() {
                self.bind_if_not_bound(current, name, target);
            }
            let peers = self.pointers[outer].inner.clone();
            for peer in &peers[..peers.len() - 1] {
                self.bind_if_not_bound(current, self.pointers[*peer].name, *peer);
            }
            ancestor = outer;
        }
        self.handle_extensions(current, current, &mut vec![])
    }

    fn handle_extensions(&mut self, current: usize, other: usize, path: &mut Vec<usize>) -> CheckResult<()> {
        path.push(other);
        for name in self.pointers[other].extends.clone() {
            let Some(resolvant) = self.resolve(current, name) else {
                continue;
            };
            for inner in self.pointers[resolvant].inner.clone() {
                self.bind_if_not_bound(current, self.pointers[inner].name, inner);
                if path.contains(&resolvant) {
                    return Err(unsupported("SANY's StackOverflowError for inner modules that extend each other"));
                }
                self.handle_extensions(current, resolvant, path)?;
            }
        }
        path.pop();
        Ok(())
    }

    fn load_spec(
        &mut self,
        modules: &HashMap<&'static str, OrderedModule>,
        root: &'static str,
        root_extendees: &[&'static str],
        on_parse: &mut dyn FnMut(&'static str),
    ) -> CheckResult<()> {
        let root_module = self.create_parse_unit(root, modules[root].module, root_extendees)?;
        let mut is_instantiation_found = false;
        loop {
            let mut next = self.find_next_unresolved_extension(root_module, &mut vec![]);
            let is_extension_found = next.is_some();
            if !is_extension_found {
                next = self.find_next_unresolved_instantiation(root_module, &mut vec![]);
                is_instantiation_found = next.is_some();
            }
            let Some((name, extender)) = next else {
                return Ok(());
            };
            if !self.units.contains_key(name) {
                let Some(loaded) = modules.get(name) else {
                    return Err(unsupported(&format!("TLC's error for the missing module {name}")));
                };
                on_parse(name);
                self.create_parse_unit(name, loaded.module, &[])?;
            }
            let extender_unit = self.pointers[extender].unit;
            let relatives = self.units.get_mut(extender_unit).expect("the extender's parse unit");
            if is_extension_found {
                relatives.extendees.push(name);
            }
            if is_instantiation_found {
                relatives.instancees.push(name);
            }
            self.check_non_circularity(name, name, &mut vec![])?;
            let extendee_root = self.units[name].root;
            if is_extension_found {
                self.bind_if_not_bound(extender, name, extendee_root);
                for module in self.get_modules_indirectly_extending(extender) {
                    self.resolve_names_between_module_and_extension(module, extendee_root);
                }
            }
            if is_instantiation_found {
                self.bind_if_not_bound(extender, name, extendee_root);
            }
        }
    }

    fn find_next_unresolved_extension(&self, current: usize, visited: &mut Vec<usize>) -> Option<(&'static str, usize)> {
        if visited.contains(&current) {
            return None;
        }
        visited.push(current);
        let pointer = &self.pointers[current];
        if let Some(name) = pointer.extends.iter().find(|name| self.resolve(current, name).is_none()) {
            return Some((name, current));
        }
        let resolved = pointer.extends.iter().chain(&pointer.instances).filter_map(|name| self.resolve(current, name));
        for module in resolved.chain(pointer.inner.iter().copied()) {
            if let Some(found) = self.find_next_unresolved_extension(module, visited) {
                return Some(found);
            }
        }
        None
    }

    fn find_next_unresolved_instantiation(&self, current: usize, visited: &mut Vec<usize>) -> Option<(&'static str, usize)> {
        if visited.contains(&current) {
            return None;
        }
        visited.push(current);
        let pointer = &self.pointers[current];
        let unresolved = pointer.instances.iter().find(|name| self.resolve(current, name).is_none() && !self.is_internal_instance(current, name));
        if let Some(name) = unresolved {
            return Some((name, current));
        }
        let resolved = pointer.extends.iter().chain(&pointer.instances).filter_map(|name| self.resolve(current, name));
        for module in resolved.chain(pointer.inner.iter().copied()) {
            if let Some(found) = self.find_next_unresolved_instantiation(module, visited) {
                return Some(found);
            }
        }
        None
    }

    // SpecObj.java:528: instanceResolvesToInternalModule reads only the module's top-level INSTANCEs.
    fn is_internal_instance(&self, current: usize, name: &str) -> bool {
        let module = self.pointers[current].module;
        let mut seen = vec![];
        for unit in &module.units {
            match unit {
                ModuleUnit::Module(index) => seen.push(module.modules[*index].name),
                ModuleUnit::Instance(index) if module.instances[*index].module == name => return seen.contains(&name),
                _ => {}
            }
        }
        false
    }

    // SpecObj.java:369: nonCircularityBody appends each unit's instancees to its extendees.
    fn check_non_circularity(&mut self, unit: &'static str, candidate: &'static str, visited: &mut Vec<&'static str>) -> CheckResult<()> {
        if visited.contains(&candidate) {
            return Ok(());
        }
        visited.push(candidate);
        let relatives = self.units.get_mut(candidate).expect("a parsed unit");
        for instancee in relatives.instancees.clone() {
            if !relatives.extendees.contains(&instancee) {
                relatives.extendees.push(instancee);
            }
        }
        for referencee in relatives.extendees.clone() {
            if referencee == unit {
                return Err(unsupported("SANY's error for a circular dependency among modules"));
            }
            self.check_non_circularity(unit, referencee, visited)?;
        }
        Ok(())
    }

    fn get_modules_indirectly_extending(&self, module: usize) -> Vec<usize> {
        let mut extenders = vec![module];
        let mut index = 0;
        while index < extenders.len() {
            let extendee = extenders[index];
            for candidate in 0..self.pointers.len() {
                let is_extender = self.pointers[candidate].extends.iter().any(|name| self.resolve(candidate, name) == Some(extendee));
                if is_extender && !extenders.contains(&candidate) {
                    extenders.push(candidate);
                }
            }
            index += 1;
        }
        extenders
    }

    fn resolve_names_between_module_and_extension(&mut self, extender: usize, extendee_root: usize) {
        let inner_modules = self.pointers[extendee_root].inner.clone();
        let pointer = &self.pointers[extender];
        let names: Vec<&'static str> = pointer.extends.iter().chain(&pointer.instances).copied().collect();
        for name in names {
            if let Some(inner) = inner_modules.iter().find(|inner| self.pointers[**inner].name == name) {
                self.bind_if_not_bound(extender, name, *inner);
            }
        }
        for nested in self.pointers[extender].inner.clone() {
            self.resolve_names_between_module_and_extension(nested, extendee_root);
        }
    }

    fn calculate_dependencies(&self, unit: &'static str, order: &mut Vec<&'static str>) {
        if order.contains(&unit) {
            return;
        }
        let relatives = &self.units[unit];
        for dependency in relatives.extendees.iter().chain(&relatives.instancees) {
            self.calculate_dependencies(*dependency, order);
        }
        if !order.contains(&unit) {
            order.push(unit);
        }
    }
}

pub struct TlcOrder<'m> {
    modules: &'m HashMap<&'static str, OrderedModule>,
    inner_modules: FxHashMap<&'static str, OrderedModule>,
    root: &'static str,
}

fn add_inner_modules(
    tokens: &[Token<'static>],
    module: &'static Module<'static>,
    file: &'static str,
    modules: &HashMap<&'static str, OrderedModule>,
    inner_modules: &mut FxHashMap<&'static str, OrderedModule>,
) -> CheckResult<()> {
    for inner in &module.modules {
        if modules.contains_key(inner.name) || inner_modules.contains_key(inner.name) {
            return Err(unsupported("TLC's order of an inner module that shares its name with another module"));
        }
        let start = tokens
            .iter()
            .position(|token| token.kind == TokenKind::Separator && token.line == inner.location.line && token.column == inner.location.column)
            .expect("the inner module's header");
        let mut depth = 0;
        let mut end = start;
        for (index, token) in tokens.iter().enumerate().skip(start) {
            if token.kind == TokenKind::Separator && get_text(tokens, index + 1) == Some("MODULE") {
                depth += 1;
            }
            if token.kind == TokenKind::ModuleEnd {
                depth -= 1;
                if depth == 0 {
                    end = index;
                    break;
                }
            }
        }
        let inner_tokens = tokens[start..=end].to_vec();
        add_inner_modules(&inner_tokens, inner, file, modules, inner_modules)?;
        inner_modules.insert(inner.name, OrderedModule { tokens: inner_tokens, module: inner, file });
    }
    Ok(())
}

impl<'m> TlcOrder<'m> {
    pub fn new(modules: &'m HashMap<&'static str, OrderedModule>, root: &'static str) -> CheckResult<TlcOrder<'m>> {
        let mut inner_modules = FxHashMap::default();
        for ordered in modules.values() {
            add_inner_modules(&ordered.tokens, ordered.module, ordered.file, modules, &mut inner_modules)?;
        }
        Ok(TlcOrder { modules, inner_modules, root })
    }

    fn get_module(&self, name: &str) -> &OrderedModule {
        self.modules.get(name).or_else(|| self.inner_modules.get(name)).expect("a loaded module")
    }

    pub fn get_string_order(&self, config: &ModelConfig, root_extendees: &[&'static str]) -> CheckResult<Vec<Cow<'static, str>>> {
        let mut order: Vec<Cow<'static, str>> = vec![];
        let mut seen: FxHashSet<Cow<'static, str>> = FxHashSet::default();
        let mut intern = |text: Cow<'static, str>| {
            if !seen.contains(text.as_ref()) {
                seen.insert(text.clone());
                order.push(text);
            }
        };
        for constant in &config.constants {
            for argument in &constant.args {
                intern_config_value(argument, &mut intern);
            }
            intern_config_value(&constant.value, &mut intern);
        }
        for text in TLC_STARTUP_STRINGS {
            intern(Cow::Borrowed(text));
        }
        let root_tokens = &self.modules[self.root].tokens;
        for (index, text) in get_token_texts(root_tokens).into_iter().enumerate() {
            if index == 3 {
                for name in SANY_NODE_NAMES {
                    intern(Cow::Borrowed(name));
                }
            }
            intern(text);
        }
        let mut spec = SpecObj { pointers: vec![], units: FxHashMap::default() };
        spec.load_spec(self.modules, self.root, root_extendees, &mut |name| {
            for text in get_token_texts(&self.modules[name].tokens) {
                intern(text);
            }
        })?;
        for text in SEMANTIC_PRELUDE {
            intern(Cow::Borrowed(text));
        }
        let mut analyzed = vec![];
        spec.calculate_dependencies(self.root, &mut analyzed);
        for name in analyzed {
            for token in &self.modules[name].tokens {
                if token.kind == TokenKind::String {
                    intern(Cow::Borrowed(token.text));
                }
            }
        }
        Ok(order)
    }

    fn get_units(&self, module: &OrderedModule, contexts: &mut FxHashMap<&'static str, SymbolTable>) -> Vec<(Location, Vec<SymbolEntry>)> {
        let tokens = &module.tokens;
        let ast = &module.module;
        let mut units: Vec<(Location, Vec<SymbolEntry>)> = vec![];
        let mut statement_locations: Vec<Location> = vec![];
        let recursive_names: FxHashSet<&str> =
            ast.definitions.iter().filter(|definition| is_recursive(definition)).map(|definition| definition.get_name()).collect();
        let declaration_keywords: FxHashSet<(u32, u32)> = ast
            .units
            .iter()
            .filter_map(|unit| match unit {
                ModuleUnit::Constants { location, .. } | ModuleUnit::Variables { location, .. } => {
                    Some((location.line, location.column))
                }
                _ => None,
            })
            .collect();
        let get_location = |index: usize| Location { line: tokens[index].line, column: tokens[index].column, range: None };
        let mut depth = 0;
        for index in 0..tokens.len() {
            let kind = tokens[index].kind;
            let text = get_text(tokens, index).unwrap_or("");
            if kind == TokenKind::Separator && get_text(tokens, index + 1) == Some("MODULE") {
                depth += 1;
                continue;
            }
            if kind == TokenKind::ModuleEnd {
                depth -= 1;
            }
            if depth != 1 || kind != TokenKind::Keyword {
                continue;
            }
            let declared_kind = match text {
                "CONSTANT" | "CONSTANTS" => Some(SymbolKind::Constant),
                "VARIABLE" | "VARIABLES" => Some(SymbolKind::Variable),
                _ => None,
            };
            if let Some(declared_kind) = declared_kind {
                if declaration_keywords.contains(&(tokens[index].line, tokens[index].column)) {
                    let names = get_declarations(tokens, index + 1);
                    units.push((get_location(index), names.iter().map(|name| create_entry(name, declared_kind, false)).collect()));
                }
            }
            if text == "RECURSIVE" {
                let names = get_declarations(tokens, index + 1);
                if names.iter().all(|name| recursive_names.contains(name)) {
                    units.push((get_location(index), names.iter().map(|name| create_entry(name, SymbolKind::Definition, false)).collect()));
                }
            }
            let is_named_theorem = THEOREM_KEYWORDS.contains(&text)
                && get_kind(tokens, index + 1) == Some(TokenKind::Identifier)
                && get_text(tokens, index + 2) == Some("==");
            if is_named_theorem {
                let name = get_text(tokens, index + 1).unwrap_or("");
                statement_locations.push(get_location(index));
                units.push((get_location(index), vec![create_entry(name, SymbolKind::Theorem, false)]));
            }
        }
        for assumption in &ast.assumptions {
            statement_locations.push(assumption.location);
            if let Some(name) = assumption.name {
                units.push((assumption.location, vec![create_entry(name, SymbolKind::Theorem, false)]));
            }
        }
        let is_statement = |location: &Location| {
            statement_locations.iter().any(|statement| statement.line == location.line && statement.column == location.column)
        };
        for definition in &ast.definitions {
            let location = get_definition_location(definition);
            if is_statement(&location) {
                continue;
            }
            let name = get_canonical_name(get_definition_name(definition));
            units.push((location, vec![create_entry(name, SymbolKind::Definition, is_local(definition))]));
        }
        for instance in &ast.instances {

            let mut entries = vec![];
            let context = self.get_context(instance.module, contexts);
            let enumerated = context.enumerate();
            for entry in enumerated
                .iter()
                .filter(|entry| entry.kind == SymbolKind::Definition)
                .chain(enumerated.iter().filter(|entry| entry.kind == SymbolKind::Theorem))
            {
                if entry.is_local {
                    continue;
                }
                let name = match instance.name {
                    Some(prefix) => leak(format!("{prefix}!{}", entry.name)),
                    None => entry.name,
                };
                entries.push(create_entry(name, entry.kind, instance.is_local));
            }
            if let Some(name) = instance.name {
                entries.push(create_entry(name, SymbolKind::Definition, instance.is_local));
            }
            units.push((instance.location, entries));
        }
        units.sort_by(|left, right| (left.0.line, left.0.column).cmp(&(right.0.line, right.0.column)));
        units
    }

    fn get_context<'c>(&self, name: &'static str, contexts: &'c mut FxHashMap<&'static str, SymbolTable>) -> &'c SymbolTable {
        if !contexts.contains_key(name) {
            let module = self.get_module(name);
            let mut table = SymbolTable::new();
            for builtin in SANY_BUILTINS.iter().rev() {
                table.put(create_entry(builtin, SymbolKind::Builtin, false));
            }
            for extendee in module.module.extends.iter().copied() {
                let inserted: Vec<SymbolEntry> = self.get_context(extendee, contexts).inserted.clone();
                for entry in inserted {
                    if !entry.is_local {
                        table.put(entry);
                    }
                }
            }
            for (_, entries) in self.get_units(module, contexts) {
                for entry in entries {
                    table.put(entry);
                }
            }
            contexts.insert(name, table);
        }
        &contexts[name]
    }

    pub fn get_declaration_order(&self, kind: SymbolKind) -> Vec<&'static str> {
        let mut contexts = FxHashMap::default();
        let context = self.get_context(self.root, &mut contexts);
        let mut names: Vec<&'static str> =
            context.enumerate().into_iter().filter(|entry| entry.kind == kind).map(|entry| entry.name).collect();
        names.reverse();
        names
    }
}

fn get_definition_name(definition: &crate::ast::Definition<'static>) -> &'static str {
    match definition {
        crate::ast::Definition::Operator(operator) => operator.name,
        crate::ast::Definition::Function(function) => function.name,
    }
}

fn is_recursive(definition: &crate::ast::Definition<'static>) -> bool {
    match definition {
        crate::ast::Definition::Operator(operator) => operator.is_recursive,
        crate::ast::Definition::Function(function) => function.is_recursive,
    }
}

fn is_local(definition: &crate::ast::Definition<'static>) -> bool {
    match definition {
        crate::ast::Definition::Operator(operator) => operator.is_local,
        crate::ast::Definition::Function(function) => function.is_local,
    }
}

fn get_definition_location(definition: &crate::ast::Definition<'static>) -> Location {
    match definition {
        crate::ast::Definition::Operator(operator) => operator.location,
        crate::ast::Definition::Function(function) => function.location,
    }
}
