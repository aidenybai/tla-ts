use std::collections::{HashMap, HashSet};
use std::hash::Hash;

use crate::ast::SanyLocation;

pub type Location = SanyLocation<'static>;
pub type NodeId = u32;
pub type SetId = u32;
pub type ConstraintsId = u32;
pub type ArgConstraintsId = u32;
pub type ArgParamsId = u32;
pub type LeibnizId = u32;
pub type ContextId = u32;

#[derive(Clone, PartialEq, Debug)]
pub enum MessageLocation {
    Unknown,
    Module(String),
    Location(Location),
}

#[derive(Clone, PartialEq, Debug)]
pub struct SanyMessage {
    pub location: MessageLocation,
    pub text: String,
    pub is_warning: bool,
    pub code: Option<&'static str>,
}

pub fn add_sany_message(messages: &mut Vec<SanyMessage>, message: SanyMessage) {
    if !messages.contains(&message) {
        messages.push(message);
    }
}

pub fn format_location(location: Option<&Location>) -> String {
    match location {
        None => "Unknown location".to_string(),
        Some(location) => format_sany_location(&MessageLocation::Location(*location)),
    }
}

pub fn format_sany_location(location: &MessageLocation) -> String {
    match location {
        MessageLocation::Unknown => "Unknown location".to_string(),
        MessageLocation::Module(name) => format!("In module {name}"),
        MessageLocation::Location(location) => {
            if location.begin_line == 0
                && location.begin_column == 0
                && location.end_line == 0
                && location.end_column == 0
            {
                return format!("In module {}", location.file);
            }
            format!(
                "line {}, col {} to line {}, col {} of module {}",
                location.begin_line,
                location.begin_column,
                location.end_line,
                location.end_column,
                location.file
            )
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct ArgLevelParam {
    pub op: NodeId,
    pub index: i32,
    pub param: NodeId,
}

#[derive(Clone, Copy, Debug)]
pub struct ArgLevelConstraint {
    pub param: NodeId,
    pub position: i32,
    pub level: i32,
}

#[derive(Clone, Debug)]
pub struct RequiredLeibnizArg {
    pub param: NodeId,
    pub position: i32,
    pub module: String,
    pub constant: String,
}

pub const NO_REQUIRED_LEIBNIZ_ARGS: LeibnizId = 0;

#[derive(Clone, Copy, Debug)]
pub struct LevelFields {
    pub id: i32,
    pub level_checked: i32,
    pub level: i32,
    pub level_params: SetId,
    pub all_params: SetId,
    pub non_leibniz_params: SetId,
    pub applied_params: Option<SetId>,
    pub required_leibniz_args: LeibnizId,
    pub arg_level_params: ArgParamsId,
    pub level_correct: bool,
    pub level_constraints: ConstraintsId,
    pub arg_level_constraints: ArgConstraintsId,
}

pub const CONSTANT_DECL_KIND: i32 = 2;
pub const VARIABLE_DECL_KIND: i32 = 3;
pub const NEW_CONSTANT_KIND: i32 = 24;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum DefKind {
    UserDefined,
    BuiltIn,
    ModuleInstance,
    NumberedProofStep,
}

pub type Labels = Vec<(String, NodeId)>;

pub fn get_label(labels: &Labels, name: &str) -> Option<NodeId> {
    labels.iter().find(|entry| entry.0 == name).map(|entry| entry.1)
}

#[derive(Clone, Debug)]
pub struct OpDef {
    pub def_kind: DefKind,
    pub name: String,
    pub arity: i32,
    pub params: Option<Vec<NodeId>>,
    pub body: Option<NodeId>,
    pub is_local: bool,
    pub location: Location,
    pub module: Option<NodeId>,
    pub source: Option<NodeId>,
    pub pre_comments: Vec<String>,
    pub is_defined: bool,
    pub in_recursive: bool,
    pub in_recursive_section: bool,
    pub recursive_section: i32,
    pub let_in_level: usize,
    pub weights: Vec<i32>,
    pub is_leibniz_arg: Option<Vec<bool>>,
    pub is_leibniz: bool,
    pub op_level_cond: Option<Vec<Vec<Vec<bool>>>>,
    pub max_levels: Vec<i32>,
    pub min_max_level: Option<Vec<Vec<i32>>>,
    pub labels: Labels,
    pub step: Option<NodeId>,
}

#[derive(Clone, Debug)]
pub struct ThmOrAssumpDef {
    pub name: String,
    pub is_theorem: bool,
    pub body: NodeId,
    pub params: Vec<NodeId>,
    pub is_local: bool,
    pub location: Location,
    pub module: NodeId,
    pub source: Option<NodeId>,
    pub labels: Labels,
    pub is_leibniz_arg: Vec<bool>,
    pub is_leibniz: bool,
    pub op_level_cond: Vec<Vec<Vec<bool>>>,
    pub max_levels: Vec<i32>,
    pub weights: Vec<i32>,
    pub min_max_level: Vec<Vec<i32>>,
}

#[derive(Clone, Debug)]
pub struct ModuleData {
    pub name: String,
    pub location: Location,
    pub extendees: Vec<NodeId>,
    pub context: ContextId,
    pub constant_decls: Option<Vec<NodeId>>,
    pub variable_decls: Option<Vec<NodeId>>,
    pub op_defs: Option<Vec<NodeId>>,
    pub thm_or_ass_defs: Option<Vec<NodeId>>,
    pub top_level: Vec<NodeId>,
    pub definitions: Vec<NodeId>,
    pub op_defs_in_recursive_section: Vec<NodeId>,
    pub is_level_checked: bool,
    pub records: Vec<NodeId>,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum NullKind {
    None,
    Null,
    Absent,
}

#[derive(Clone, Debug)]
pub struct OpAppl {
    pub operator: NodeId,
    pub operands: Vec<Option<NodeId>>,
    pub unbounded: Option<Vec<NodeId>>,
    pub bounded: Option<Vec<Vec<NodeId>>>,
    pub tuple_ors: Option<Vec<bool>>,
    pub ranges: Vec<NodeId>,
    pub location: Location,
    pub null_kind: NullKind,
}

#[derive(Clone, Copy, Debug)]
pub struct Subst {
    pub op: NodeId,
    pub expr: NodeId,
    pub is_implicit: bool,
}

#[derive(Clone, Debug)]
pub enum NodeKind {
    FormalParam { name: String, arity: i32, location: Option<Location> },
    OpDecl { name: String, arity: i32, decl_kind: i32, location: Location },
    OpDef(Box<OpDef>),
    ThmOrAssumpDef(Box<ThmOrAssumpDef>),
    Module(Box<ModuleData>),
    OpAppl(Box<OpAppl>),
    Numeral { value: String, location: Location },
    String { value: String, location: Location },
    Decimal {
        mantissa: String,
        exponent: String,
        integral_part: String,
        fractional_part: String,
        location: Location,
    },
    LetIn { op_defs: Vec<NodeId>, instances: Vec<NodeId>, body: NodeId, context: ContextId, location: Location },
    Label {
        name: String,
        params: Vec<NodeId>,
        body: NodeId,
        labels: Labels,
        is_assume_prove: bool,
        location: Location,
    },
    OpArg { op: NodeId, location: Location },
    At { except: NodeId, component: NodeId, location: Location },
    SubstIn {
        is_ap: bool,
        substs: Vec<Subst>,
        body: NodeId,
        instantiating_module: NodeId,
        instantiated_module: NodeId,
        location: Location,
    },
    Instance {
        name: Option<String>,
        is_local: bool,
        params: Vec<NodeId>,
        module: NodeId,
        substs: Vec<Subst>,
        location: Location,
    },
    Assume { definition: Option<NodeId>, body: NodeId, location: Location },
    Theorem {
        definition: Option<NodeId>,
        body: NodeId,
        proof: Option<NodeId>,
        is_suffices: bool,
        location: Location,
    },
    LeafProof { facts: Vec<NodeId>, defs: Vec<NodeId>, is_omitted: bool, is_only: bool, location: Location },
    DefStep { defs: Vec<NodeId>, location: Location },
    NonLeafProof { steps: Vec<NodeId>, instances: Vec<NodeId>, proof_level: f64, location: Location },
    NewSymb { declaration: NodeId, set: Option<NodeId>, location: Location },
    AssumeProve {
        assumptions: Vec<NodeId>,
        goal: NodeId,
        is_suffices: bool,
        is_boxed: bool,
        location: Location,
    },
    UseOrHide { facts: Vec<NodeId>, defs: Vec<NodeId>, is_only: bool, is_hide: bool, location: Location },
}

#[derive(Clone, Debug)]
pub struct Node {
    pub fields: LevelFields,
    pub kind: NodeKind,
}

impl Node {
    pub fn get_location(&self) -> Option<Location> {
        Some(match &self.kind {
            NodeKind::FormalParam { location, .. } => return *location,
            NodeKind::OpDecl { location, .. }
            | NodeKind::Numeral { location, .. }
            | NodeKind::String { location, .. }
            | NodeKind::Decimal { location, .. }
            | NodeKind::LetIn { location, .. }
            | NodeKind::Label { location, .. }
            | NodeKind::OpArg { location, .. }
            | NodeKind::At { location, .. }
            | NodeKind::SubstIn { location, .. }
            | NodeKind::Instance { location, .. }
            | NodeKind::Assume { location, .. }
            | NodeKind::Theorem { location, .. }
            | NodeKind::LeafProof { location, .. }
            | NodeKind::DefStep { location, .. }
            | NodeKind::NonLeafProof { location, .. }
            | NodeKind::NewSymb { location, .. }
            | NodeKind::AssumeProve { location, .. }
            | NodeKind::UseOrHide { location, .. } => *location,
            NodeKind::OpDef(definition) => definition.location,
            NodeKind::ThmOrAssumpDef(definition) => definition.location,
            NodeKind::Module(module) => module.location,
            NodeKind::OpAppl(application) => application.location,
        })
    }

    pub fn get_name(&self) -> &str {
        match &self.kind {
            NodeKind::FormalParam { name, .. } | NodeKind::OpDecl { name, .. } => name,
            NodeKind::OpDef(definition) => &definition.name,
            NodeKind::ThmOrAssumpDef(definition) => &definition.name,
            NodeKind::Module(module) => &module.name,
            _ => panic!("the node has no name"),
        }
    }

    pub fn is_symbol(&self) -> bool {
        matches!(
            self.kind,
            NodeKind::FormalParam { .. }
                | NodeKind::OpDecl { .. }
                | NodeKind::OpDef(_)
                | NodeKind::ThmOrAssumpDef(_)
                | NodeKind::Module(_)
        )
    }

    pub fn is_module(&self) -> bool {
        matches!(self.kind, NodeKind::Module(_))
    }

    pub fn op_def(&self) -> Option<&OpDef> {
        match &self.kind {
            NodeKind::OpDef(definition) => Some(definition),
            _ => None,
        }
    }

    pub fn op_def_mut(&mut self) -> Option<&mut OpDef> {
        match &mut self.kind {
            NodeKind::OpDef(definition) => Some(definition),
            _ => None,
        }
    }

    pub fn thm_def(&self) -> Option<&ThmOrAssumpDef> {
        match &self.kind {
            NodeKind::ThmOrAssumpDef(definition) => Some(definition),
            _ => None,
        }
    }

    pub fn module(&self) -> Option<&ModuleData> {
        match &self.kind {
            NodeKind::Module(module) => Some(module),
            _ => None,
        }
    }

    pub fn module_mut(&mut self) -> Option<&mut ModuleData> {
        match &mut self.kind {
            NodeKind::Module(module) => Some(module),
            _ => None,
        }
    }

    pub fn appl(&self) -> Option<&OpAppl> {
        match &self.kind {
            NodeKind::OpAppl(application) => Some(application),
            _ => None,
        }
    }

    pub fn appl_mut(&mut self) -> Option<&mut OpAppl> {
        match &mut self.kind {
            NodeKind::OpAppl(application) => Some(application),
            _ => None,
        }
    }

    pub fn is_def_kind(&self, def_kind: DefKind) -> bool {
        self.op_def().is_some_and(|definition| definition.def_kind == def_kind)
    }

    pub fn is_absent(&self) -> bool {
        self.appl().is_some_and(|application| application.null_kind == NullKind::Absent)
    }
}

pub fn get_symbol_arity(node: &Node) -> i32 {
    match &node.kind {
        NodeKind::ThmOrAssumpDef(definition) => definition.params.len() as i32,
        NodeKind::Module(_) => 0,
        NodeKind::FormalParam { arity, .. } | NodeKind::OpDecl { arity, .. } => *arity,
        NodeKind::OpDef(definition) => definition.arity,
        _ => panic!("the node is not a symbol"),
    }
}

#[derive(Default, Clone, Debug)]
pub struct NodeSet {
    pub items: Vec<NodeId>,
    lookup: Option<HashSet<NodeId>>,
}

const SET_LOOKUP_THRESHOLD: usize = 16;

impl NodeSet {
    pub fn from_items(items: &[NodeId]) -> Self {
        let mut set = NodeSet::default();
        for item in items {
            set.add(*item);
        }
        set
    }

    pub fn has(&self, item: NodeId) -> bool {
        match &self.lookup {
            Some(lookup) => lookup.contains(&item),
            None => self.items.contains(&item),
        }
    }

    pub fn add(&mut self, item: NodeId) {
        if self.has(item) {
            return;
        }
        self.items.push(item);
        match &mut self.lookup {
            Some(lookup) => {
                lookup.insert(item);
            }
            None if self.items.len() > SET_LOOKUP_THRESHOLD => {
                self.lookup = Some(self.items.iter().copied().collect());
            }
            None => {}
        }
    }

    pub fn delete(&mut self, item: NodeId) -> bool {
        if !self.has(item) {
            return false;
        }
        let position = self.items.iter().position(|candidate| *candidate == item).unwrap_or(0);
        self.items.remove(position);
        if let Some(lookup) = &mut self.lookup {
            lookup.remove(&item);
        }
        true
    }

    pub fn len(&self) -> usize {
        self.items.len()
    }
}

#[derive(Clone, Debug)]
pub struct OrderedMap<Key, Value> {
    pub entries: Vec<(Key, Value)>,
    lookup: Option<HashMap<Key, usize>>,
}

impl<Key, Value> Default for OrderedMap<Key, Value> {
    fn default() -> Self {
        OrderedMap { entries: vec![], lookup: None }
    }
}

const MAP_LOOKUP_THRESHOLD: usize = 16;

impl<Key: Eq + Hash + Copy, Value> OrderedMap<Key, Value> {
    fn get_position(&self, key: Key) -> Option<usize> {
        match &self.lookup {
            Some(lookup) => lookup.get(&key).copied(),
            None => self.entries.iter().position(|entry| entry.0 == key),
        }
    }

    fn rebuild_lookup(&mut self) {
        self.lookup = (self.entries.len() > MAP_LOOKUP_THRESHOLD)
            .then(|| self.entries.iter().enumerate().map(|(position, entry)| (entry.0, position)).collect());
    }

    pub fn get(&self, key: Key) -> Option<&Value> {
        self.get_position(key).map(|position| &self.entries[position].1)
    }

    pub fn has(&self, key: Key) -> bool {
        self.get_position(key).is_some()
    }

    pub fn set(&mut self, key: Key, value: Value) {
        if let Some(position) = self.get_position(key) {
            self.entries[position].1 = value;
            return;
        }
        self.entries.push((key, value));
        match &mut self.lookup {
            Some(lookup) => {
                lookup.insert(key, self.entries.len() - 1);
            }
            None if self.entries.len() > MAP_LOOKUP_THRESHOLD => self.rebuild_lookup(),
            None => {}
        }
    }

    pub fn delete(&mut self, key: Key) {
        if let Some(position) = self.get_position(key) {
            self.entries.remove(position);
            if self.lookup.is_some() {
                self.rebuild_lookup();
            }
        }
    }
}

pub type ArgParamKey = (i32, i32, i32);
pub type ArgConstraintKey = (i32, i32);

struct HashtableEntry {
    hash: i32,
    is_module: bool,
    name: String,
    value: NodeId,
}

pub struct Context {
    buckets: Vec<Vec<HashtableEntry>>,
    count: usize,
    threshold: usize,
    pub symbols: Vec<NodeId>,
}

impl Context {
    fn new() -> Self {
        Context {
            buckets: (0..11).map(|_index| Vec::new()).collect(),
            count: 0,
            threshold: 8,
            symbols: vec![],
        }
    }

    fn rehash(&mut self) {
        let capacity = self.buckets.len() * 2 + 1;
        let mut buckets: Vec<Vec<HashtableEntry>> = (0..capacity).map(|_index| Vec::new()).collect();
        let old = std::mem::take(&mut self.buckets);
        for bucket in old.into_iter().rev() {
            for entry in bucket.into_iter().rev() {
                let index = get_bucket_index(entry.hash, capacity);
                buckets[index].push(entry);
            }
        }
        self.buckets = buckets;
        self.threshold = capacity * 3 / 4;
    }

    fn get(&self, is_module: bool, name: &str) -> Option<NodeId> {
        let bucket = &self.buckets[get_bucket_index(get_java_hash_code(name), self.buckets.len())];
        bucket
            .iter()
            .find(|entry| entry.is_module == is_module && entry.name == name)
            .map(|entry| entry.value)
    }

    fn put(&mut self, is_module: bool, name: &str, value: NodeId) {
        let hash = get_java_hash_code(name);
        let index = get_bucket_index(hash, self.buckets.len());
        if let Some(existing) =
            self.buckets[index].iter_mut().find(|entry| entry.is_module == is_module && entry.name == name)
        {
            existing.value = value;
            return;
        }
        if self.count >= self.threshold {
            self.rehash();
        }
        let index = get_bucket_index(hash, self.buckets.len());
        self.buckets[index].push(HashtableEntry { hash, is_module, name: name.to_string(), value });
        self.count += 1;
    }

    pub fn get_values(&self) -> Vec<NodeId> {
        let mut values = Vec::with_capacity(self.count);
        for bucket in self.buckets.iter().rev() {
            for entry in bucket.iter().rev() {
                values.push(entry.value);
            }
        }
        values
    }
}

fn get_bucket_index(hash: i32, length: usize) -> usize {
    ((hash & 0x7fff_ffff) as usize) % length
}

pub fn get_java_hash_code(text: &str) -> i32 {
    let mut hash: i32 = 0;
    for unit in text.encode_utf16() {
        hash = hash.wrapping_mul(31).wrapping_add(unit as i32);
    }
    hash
}

pub struct Arena {
    pub nodes: Vec<Node>,
    pub sets: Vec<NodeSet>,
    pub constraints: Vec<OrderedMap<NodeId, i32>>,
    pub arg_constraints: Vec<OrderedMap<ArgConstraintKey, ArgLevelConstraint>>,
    pub arg_params: Vec<OrderedMap<ArgParamKey, ArgLevelParam>>,
    pub leibniz: Vec<OrderedMap<ArgConstraintKey, RequiredLeibnizArg>>,
    pub contexts: Vec<Context>,
}

impl Arena {
    pub fn new() -> Self {
        Arena {
            nodes: vec![],
            sets: vec![],
            constraints: vec![],
            arg_constraints: vec![],
            arg_params: vec![],
            leibniz: vec![OrderedMap::default()],
            contexts: vec![],
        }
    }

    pub fn create_level_fields(&mut self, id: i32) -> LevelFields {
        LevelFields {
            id,
            level_checked: 0,
            level: 0,
            level_params: self.new_set(),
            all_params: self.new_set(),
            non_leibniz_params: self.new_set(),
            applied_params: None,
            required_leibniz_args: NO_REQUIRED_LEIBNIZ_ARGS,
            arg_level_params: self.new_arg_params(),
            level_correct: true,
            level_constraints: self.new_constraints(),
            arg_level_constraints: self.new_arg_constraints(),
        }
    }

    pub fn add(&mut self, fields: LevelFields, kind: NodeKind) -> NodeId {
        self.nodes.push(Node { fields, kind });
        (self.nodes.len() - 1) as NodeId
    }

    pub fn create(&mut self, id: i32, kind: NodeKind) -> NodeId {
        let fields = self.create_level_fields(id);
        self.add(fields, kind)
    }

    pub fn node(&self, id: NodeId) -> &Node {
        &self.nodes[id as usize]
    }

    pub fn node_mut(&mut self, id: NodeId) -> &mut Node {
        &mut self.nodes[id as usize]
    }

    pub fn fields(&self, id: NodeId) -> &LevelFields {
        &self.nodes[id as usize].fields
    }

    pub fn fields_mut(&mut self, id: NodeId) -> &mut LevelFields {
        &mut self.nodes[id as usize].fields
    }

    pub fn new_set(&mut self) -> SetId {
        self.sets.push(NodeSet::default());
        (self.sets.len() - 1) as SetId
    }

    pub fn new_set_from(&mut self, set: NodeSet) -> SetId {
        self.sets.push(set);
        (self.sets.len() - 1) as SetId
    }

    pub fn new_constraints(&mut self) -> ConstraintsId {
        self.constraints.push(OrderedMap::default());
        (self.constraints.len() - 1) as ConstraintsId
    }

    pub fn new_arg_constraints(&mut self) -> ArgConstraintsId {
        self.arg_constraints.push(OrderedMap::default());
        (self.arg_constraints.len() - 1) as ArgConstraintsId
    }

    pub fn new_arg_params(&mut self) -> ArgParamsId {
        self.arg_params.push(OrderedMap::default());
        (self.arg_params.len() - 1) as ArgParamsId
    }

    pub fn new_context(&mut self) -> ContextId {
        self.contexts.push(Context::new());
        (self.contexts.len() - 1) as ContextId
    }

    pub fn context(&self, id: ContextId) -> &Context {
        &self.contexts[id as usize]
    }

    pub fn add_to_context(&mut self, context: ContextId, symbol: NodeId) {
        let node = &self.nodes[symbol as usize];
        let is_module = node.is_module();
        let name = node.get_name().to_string();
        let context = &mut self.contexts[context as usize];
        context.put(is_module, &name, symbol);
        context.symbols.push(symbol);
    }

    pub fn get_context_symbol(&self, context: ContextId, name: &str) -> Option<NodeId> {
        self.contexts[context as usize].get(false, name)
    }

    pub fn get_context_module(&self, context: ContextId, name: &str) -> Option<NodeId> {
        self.contexts[context as usize].get(true, name)
    }

    pub fn get_op_defs(&mut self, module: NodeId) -> Vec<NodeId> {
        let data = self.node(module).module().expect("a module");
        if let Some(op_defs) = &data.op_defs {
            return op_defs.clone();
        }
        let op_defs: Vec<NodeId> = self
            .context(data.context)
            .symbols
            .iter()
            .copied()
            .filter(|symbol| self.node(*symbol).is_def_kind(DefKind::UserDefined))
            .collect();
        self.node_mut(module).module_mut().expect("a module").op_defs = Some(op_defs.clone());
        op_defs
    }

    pub fn get_declarations(&mut self, module: NodeId, decl_kind: i32) -> Vec<NodeId> {
        let data = self.node(module).module().expect("a module");
        let cached = if decl_kind == CONSTANT_DECL_KIND { &data.constant_decls } else { &data.variable_decls };
        if let Some(declarations) = cached {
            return declarations.clone();
        }
        let mut declarations: Vec<NodeId> = self
            .context(data.context)
            .get_values()
            .into_iter()
            .filter(|symbol| {
                matches!(self.node(*symbol).kind, NodeKind::OpDecl { decl_kind: kind, .. } if kind == decl_kind)
            })
            .collect();
        declarations.reverse();
        let data = self.node_mut(module).module_mut().expect("a module");
        if decl_kind == CONSTANT_DECL_KIND {
            data.constant_decls = Some(declarations.clone());
        } else {
            data.variable_decls = Some(declarations.clone());
        }
        declarations
    }

    pub fn get_thm_or_assump_defs(&mut self, module: NodeId) -> Vec<NodeId> {
        let data = self.node(module).module().expect("a module");
        if let Some(definitions) = &data.thm_or_ass_defs {
            return definitions.clone();
        }
        let definitions: Vec<NodeId> = self
            .context(data.context)
            .symbols
            .iter()
            .copied()
            .filter(|symbol| matches!(self.node(*symbol).kind, NodeKind::ThmOrAssumpDef(_)))
            .collect();
        self.node_mut(module).module_mut().expect("a module").thm_or_ass_defs = Some(definitions.clone());
        definitions
    }
}
