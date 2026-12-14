use std::borrow::Cow;
use std::collections::HashMap;

use crate::ast::{Location, Module, ModuleUnit};
use crate::lexer::{Token, TokenKind};

use super::config::{ConfigValue, ModelConfig};
use super::errors::{unsupported, CheckResult};
use super::fx_hash::{FxHashMap, FxHashSet};
use super::leak;
use super::jar_data::{SANY_BUILTINS, SANY_NODE_NAMES, SANY_OPERATOR_SYNONYMS, TLC_STARTUP_STRINGS};

pub struct OrderedModule {
    pub tokens: Vec<Token<'static>>,
    pub module: &'static Module<'static>,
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

struct ModuleReferences {
    extends: Vec<&'static str>,
    instances: Vec<&'static str>,
    all_extends: FxHashSet<&'static str>,
}

fn get_module_references(tokens: &[Token<'static>]) -> CheckResult<ModuleReferences> {
    let mut references = ModuleReferences { extends: vec![], instances: vec![], all_extends: FxHashSet::default() };
    for index in 1..tokens.len() {
        let kind = tokens[index].kind;
        let text = get_text(tokens, index).unwrap_or("");
        if kind == TokenKind::ModuleEnd {
            return Ok(references);
        }
        if kind == TokenKind::Separator && get_text(tokens, index + 1) == Some("MODULE") {
            return Err(unsupported("TLC's order of a module that holds inner modules"));
        }
        if get_text(tokens, index - 1) == Some(".") {
            continue;
        }
        if text == "EXTENDS" && index >= 3 && get_text(tokens, index - 3) == Some("MODULE") {
            for name in get_declarations(tokens, index + 1) {
                references.all_extends.insert(name);
                references.extends.push(name);
            }
        } else if text == "INSTANCE" && get_kind(tokens, index + 1) == Some(TokenKind::Identifier) {
            references.instances.push(get_text(tokens, index + 1).unwrap_or(""));
        }
    }
    Ok(references)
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

pub struct TlcOrder<'m> {
    modules: &'m HashMap<&'static str, OrderedModule>,
    root: &'static str,
}

impl<'m> TlcOrder<'m> {
    pub fn new(modules: &'m HashMap<&'static str, OrderedModule>, root: &'static str) -> TlcOrder<'m> {
        TlcOrder { modules, root }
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
        let mut references: FxHashMap<&'static str, ModuleReferences> = FxHashMap::default();
        for (name, module) in self.modules.iter() {
            references.insert(name, get_module_references(&module.tokens)?);
        }
        let root_references = references.get_mut(self.root).expect("the root's references");
        for name in root_extendees {
            root_references.extends.push(name);
            root_references.all_extends.insert(name);
        }
        let mut relations: FxHashSet<(&'static str, &'static str)> = FxHashSet::default();
        let mut parsed_units: FxHashSet<&'static str> = FxHashSet::default();
        let mut dependencies: FxHashMap<&'static str, Vec<&'static str>> = FxHashMap::default();
        loop {
            let found = self
                .find_unresolved(&references, &relations, self.root, true, &mut FxHashSet::default())
                .or_else(|| self.find_unresolved(&references, &relations, self.root, false, &mut FxHashSet::default()));
            let Some((module, name)) = found else {
                break;
            };
            relations.insert((module, name));
            dependencies.entry(module).or_default().push(name);
            if !parsed_units.insert(name) {
                continue;
            }
            let Some(loaded) = self.modules.get(name) else {
                return Err(unsupported(&format!("TLC's error for the missing module {name}")));
            };
            for text in get_token_texts(&loaded.tokens) {
                intern(text);
            }
        }
        for text in SEMANTIC_PRELUDE {
            intern(Cow::Borrowed(text));
        }
        let mut analyzed: FxHashSet<&'static str> = FxHashSet::default();
        self.analyze(self.root, &references, &dependencies, &mut analyzed, &mut intern);
        Ok(order)
    }

    fn analyze(
        &self,
        name: &'static str,
        references: &FxHashMap<&'static str, ModuleReferences>,
        dependencies: &FxHashMap<&'static str, Vec<&'static str>>,
        analyzed: &mut FxHashSet<&'static str>,
        intern: &mut dyn FnMut(Cow<'static, str>),
    ) {
        if !analyzed.insert(name) {
            return;
        }
        let empty = vec![];
        let unit_dependencies = dependencies.get(name).unwrap_or(&empty);
        let extendees = &references[name].all_extends;
        let ordered: Vec<&'static str> = unit_dependencies
            .iter()
            .filter(|item| extendees.contains(*item))
            .chain(unit_dependencies.iter().filter(|item| !extendees.contains(*item)))
            .copied()
            .collect();
        for dependency in ordered {
            self.analyze(dependency, references, dependencies, analyzed, intern);
        }
        for token in &self.modules[name].tokens {
            if token.kind == TokenKind::String {
                intern(Cow::Borrowed(token.text));
            }
        }
    }

    fn find_unresolved(
        &self,
        references: &FxHashMap<&'static str, ModuleReferences>,
        relations: &FxHashSet<(&'static str, &'static str)>,
        module: &'static str,
        is_extension: bool,
        visited: &mut FxHashSet<&'static str>,
    ) -> Option<(&'static str, &'static str)> {
        if !visited.insert(module) {
            return None;
        }
        let module_references = references.get(module)?;
        let is_resolved = |name: &'static str| relations.contains(&(module, name));
        let names = if is_extension { &module_references.extends } else { &module_references.instances };
        if let Some(name) = names.iter().find(|name| !is_resolved(name)) {
            return Some((module, *name));
        }
        let nested: Vec<&'static str> = module_references
            .extends
            .iter()
            .chain(module_references.instances.iter().filter(|name| is_resolved(name)))
            .copied()
            .collect();
        for item in nested {
            if let Some(found) = self.find_unresolved(references, relations, item, is_extension, visited) {
                return Some(found);
            }
        }
        None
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
            let module = &self.modules[name];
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
