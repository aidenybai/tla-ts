use std::collections::{HashMap, HashSet};

use crate::ast::{Expression, Location as SourceLocation};
use crate::sany::builtins::BUILTIN_LOCATION;
use crate::sany::nodes::{
    add_sany_message, format_sany_location, get_symbol_arity, Arena, ContextId, DefKind, Labels,
    Location, MessageLocation, NodeId, NodeKind, NullKind, OpAppl, OpDef, SanyMessage,
    CONSTANT_DECL_KIND, VARIABLE_DECL_KIND,
};
use crate::sany::source::{
    get_expression_span, get_range_span, get_span_location, get_token_index, SourceFile, TokenSpan,
};
use crate::sany::synonyms::resolve_synonym;

pub const TEMPORAL_LEVEL: i32 = 3;

#[derive(Debug)]
pub enum GenerationError {
    Syntax(String),
}

pub type GenResult<T> = Result<T, GenerationError>;

#[derive(Clone, Debug)]
pub struct AssumeProveScope {
    pub is_declared_before: Vec<bool>,
    pub has_goal: bool,
    pub is_suffices: bool,
    pub is_in_proof: bool,
}

#[derive(Clone, Debug, Default)]
pub struct AssumeProveState {
    pub depth: usize,
    pub is_declared: Vec<bool>,
    pub goal: Option<usize>,
    pub goal_clause: usize,
}

#[derive(Clone, Copy, Debug)]
pub struct LabelGoal {
    pub scope: usize,
    pub clause: usize,
}

#[derive(Default)]
pub struct OpApplBinding {
    pub unbounded: Option<Vec<NodeId>>,
    pub bounded: Option<Vec<Vec<NodeId>>>,
    pub tuple_ors: Option<Vec<bool>>,
    pub ranges: Option<Vec<NodeId>>,
}

#[derive(Default)]
pub struct LabelScope {
    pub labels: Labels,
    pub params: Vec<Vec<NodeId>>,
}

#[derive(Clone, Debug)]
pub struct Recursion {
    pub section_count: i32,
    pub unresolved_count: Vec<i64>,
    pub unresolved_sum: i64,
}

impl Recursion {
    pub fn new() -> Self {
        Recursion { section_count: 0, unresolved_count: vec![0], unresolved_sum: 0 }
    }

    pub fn get_unresolved(&self, level: usize) -> i64 {
        self.unresolved_count.get(level).copied().unwrap_or(0)
    }

    pub fn set_unresolved(&mut self, level: usize, value: i64) {
        if self.unresolved_count.len() <= level {
            self.unresolved_count.resize(level + 1, 0);
        }
        self.unresolved_count[level] = value;
    }
}

#[derive(Default)]
pub struct ModuleState {
    pub contexts: Vec<ContextId>,
    pub current_module: NodeId,
    pub cur_level: usize,
    pub functions: Vec<(String, NodeId)>,
    pub except_stack: Vec<NodeId>,
    pub except_spec_stack: Vec<NodeId>,
    pub label_scopes: Vec<LabelScope>,
    pub assume_contexts: HashSet<ContextId>,
    pub assume_prove_state: AssumeProveState,
    pub recursive_declarations: Vec<NodeId>,
}

pub struct Generation<'f> {
    pub arena: Arena,
    pub messages: Vec<SanyMessage>,
    last_id: i32,
    pub builtins_by_name: HashMap<&'static str, NodeId>,
    pub external_modules: HashMap<String, NodeId>,
    pub scopes: Vec<AssumeProveScope>,
    pub assume_prove_scopes: HashMap<NodeId, usize>,
    pub label_goals: HashMap<NodeId, LabelGoal>,
    pub null_application_id: i32,
    pub file: &'f SourceFile<'f, 'static>,
    pub recursion: Recursion,
    pub state: ModuleState,
}

impl<'f> Generation<'f> {
    pub fn new(file: &'f SourceFile<'f, 'static>) -> Self {
        Generation {
            arena: Arena::new(),
            messages: vec![],
            last_id: 0,
            builtins_by_name: HashMap::new(),
            external_modules: HashMap::new(),
            scopes: vec![],
            assume_prove_scopes: HashMap::new(),
            label_goals: HashMap::new(),
            null_application_id: 0,
            file,
            recursion: Recursion::new(),
            state: ModuleState::default(),
        }
    }

    pub fn get_id(&mut self) -> i32 {
        self.last_id += 1;
        self.last_id
    }

    pub fn add_error(&mut self, location: MessageLocation, text: String) {
        add_sany_message(&mut self.messages, SanyMessage { location, text, is_warning: false, code: None });
    }

    pub fn add_error_at(&mut self, location: Location, text: String) {
        self.add_error(MessageLocation::Location(location), text);
    }

    pub fn add_warning_at(&mut self, location: MessageLocation, text: String) {
        add_sany_message(&mut self.messages, SanyMessage { location, text, is_warning: true, code: None });
    }

    pub fn get_top_context(&self) -> ContextId {
        *self.state.contexts.last().expect("a context")
    }

    pub fn node_name(&self, id: NodeId) -> &str {
        self.arena.node(id).get_name()
    }
}

pub fn resolve_symbol(generation: &Generation<'_>, name: &str) -> Option<NodeId> {
    for context in generation.state.contexts.iter().rev() {
        if let Some(symbol) = generation.arena.get_context_symbol(*context, name) {
            return Some(symbol);
        }
    }
    None
}

fn get_symbol_kind(arena: &Arena, symbol: NodeId) -> (u8, i32) {
    match &arena.node(symbol).kind {
        NodeKind::OpDecl { decl_kind, .. } => (0, *decl_kind),
        NodeKind::OpDef(definition) => (1, definition.def_kind as i32),
        NodeKind::FormalParam { .. } => (2, 0),
        NodeKind::ThmOrAssumpDef(_) => (3, 0),
        NodeKind::Module(_) => (4, 0),
        _ => (5, 0),
    }
}

pub fn is_same_origin(arena: &mut Arena, symbol: NodeId, other: NodeId) -> bool {
    match (&arena.node(symbol).kind, &arena.node(other).kind) {
        (NodeKind::OpDef(left), NodeKind::OpDef(right)) => {
            let source = left.source.unwrap_or(symbol);
            if source != right.source.unwrap_or(other) {
                return false;
            }
            match arena.node(source).op_def().and_then(|definition| definition.module) {
                None => true,
                Some(module) => is_parameter_free(arena, module),
            }
        }
        (NodeKind::ThmOrAssumpDef(left), NodeKind::ThmOrAssumpDef(right)) => {
            let source = left.source.unwrap_or(symbol);
            if source != right.source.unwrap_or(other) {
                return false;
            }
            let module = arena.node(source).thm_def().expect("a theorem definition").module;
            is_parameter_free(arena, module)
        }
        _ => false,
    }
}

pub fn is_parameter_free(arena: &mut Arena, module: NodeId) -> bool {
    arena.get_declarations(module, CONSTANT_DECL_KIND).is_empty()
        && arena.get_declarations(module, VARIABLE_DECL_KIND).is_empty()
}

pub fn add_symbol(generation: &mut Generation<'_>, symbol: NodeId) {
    let name = generation.node_name(symbol).to_string();
    let Some(binding) = resolve_symbol(generation, &name) else {
        let context = generation.get_top_context();
        generation.arena.add_to_context(context, symbol);
        return;
    };
    if binding == symbol {
        return;
    }
    let arena = &generation.arena;
    let is_conflict = matches!(arena.node(symbol).kind, NodeKind::FormalParam { .. })
        || get_symbol_kind(arena, binding) != get_symbol_kind(arena, symbol)
        || get_symbol_arity(arena.node(binding)) != get_symbol_arity(arena.node(symbol));
    let is_built_in = arena.node(binding).is_def_kind(DefKind::BuiltIn);
    let location = arena.node(symbol).get_location();
    let binding_location = format_location_of(arena, binding);
    let message_location = location.map_or(MessageLocation::Unknown, MessageLocation::Location);
    if is_built_in {
        generation.add_error(
            message_location.clone(),
            format!("Symbol {name} is a built-in operator, and cannot be redefined."),
        );
        return;
    }
    if is_conflict {
        generation.add_error(
            message_location.clone(),
            format!(
                "Multiply-defined symbol '{name}': this definition or declaration conflicts \nwith the one at {binding_location}."
            ),
        );
    } else if !is_same_origin(&mut generation.arena, symbol, binding) {
        generation.add_warning_at(
            message_location,
            format!(
                "Multiple declarations or definitions for symbol {name}.  \nThis duplicates the one at {binding_location}."
            ),
        );
    }
}

pub fn format_location_of(arena: &Arena, node: NodeId) -> String {
    format_sany_location(&arena.node(node).get_location().map_or(MessageLocation::Unknown, MessageLocation::Location))
}

pub fn push_label_scope(generation: &mut Generation<'_>) {
    generation.state.label_scopes.push(LabelScope::default());
}

pub fn pop_labels(generation: &mut Generation<'_>) -> Labels {
    generation.state.label_scopes.pop().map(|scope| scope.labels).unwrap_or_default()
}

pub fn end_proof(generation: &mut Generation<'_>, statement: NodeId) {
    if !matches!(generation.arena.node(statement).kind, NodeKind::AssumeProve { .. }) {
        return;
    }
    if let Some(scope) = generation.assume_prove_scopes.get(&statement) {
        generation.scopes[*scope].is_in_proof = false;
    }
}

pub fn get_location(file: &SourceFile<'_, 'static>, expression: &Expression<'_>) -> Location {
    get_span_location(file, get_expression_span(file, expression))
}

pub fn get_unit_span(file: &SourceFile<'_, '_>, location: SourceLocation) -> TokenSpan {
    match location.range {
        Some(range) => get_range_span(file, range),
        None => {
            let index = get_token_index(file, location.line, location.column);
            TokenSpan { start: index, end: index }
        }
    }
}

pub fn get_unit_location(file: &SourceFile<'_, 'static>, location: SourceLocation) -> Location {
    get_span_location(file, get_unit_span(file, location))
}

pub fn resolve_module(generation: &Generation<'_>, name: &str) -> Option<NodeId> {
    for context in generation.state.contexts.iter().rev() {
        if let Some(module) = generation.arena.get_context_module(*context, name) {
            if generation.arena.node(module).is_module() {
                return Some(module);
            }
        }
    }
    generation.external_modules.get(name).copied()
}

pub fn get_module(generation: &Generation<'_>, name: &str) -> GenResult<NodeId> {
    resolve_module(generation, name).ok_or_else(|| GenerationError::Syntax(format!("Could not find module {name}")))
}

pub fn create_formal_param(
    generation: &mut Generation<'_>,
    name: String,
    arity: i32,
    location: Option<Location>,
    is_added: bool,
) -> NodeId {
    let id = generation.get_id();
    let param = generation.arena.create(id, NodeKind::FormalParam { name, arity, location });
    if is_added {
        add_symbol(generation, param);
    }
    param
}

pub fn new_op_def(generation: &Generation<'_>, name: String, location: Location, params: Option<Vec<NodeId>>) -> OpDef {
    let count = params.as_ref().map_or(0, Vec::len);
    OpDef {
        def_kind: DefKind::UserDefined,
        name,
        arity: count as i32,
        params: Some(params.unwrap_or_default()),
        body: None,
        is_local: false,
        location,
        module: Some(generation.state.current_module),
        source: None,
        pre_comments: vec![],
        is_defined: true,
        in_recursive: false,
        in_recursive_section: false,
        recursive_section: -1,
        let_in_level: 0,
        weights: vec![0; count],
        is_leibniz_arg: Some(vec![true; count]),
        is_leibniz: true,
        op_level_cond: None,
        max_levels: vec![TEMPORAL_LEVEL; count],
        min_max_level: None,
        labels: vec![],
        step: None,
    }
}

pub fn add_op_def(generation: &mut Generation<'_>, definition: OpDef) -> NodeId {
    let id = generation.get_id();
    generation.arena.create(id, NodeKind::OpDef(Box::new(definition)))
}

pub fn set_recursion_fields(generation: &mut Generation<'_>, definition: NodeId) {
    let cur_level = generation.state.cur_level;
    let recursion = &generation.recursion;
    let is_pending = recursion.unresolved_sum > 0;
    let section_count = recursion.section_count;
    let in_section = recursion.get_unresolved(cur_level) > 0;
    let node = generation.arena.node_mut(definition).op_def_mut().expect("an operator definition");
    node.let_in_level = cur_level;
    if is_pending {
        node.recursive_section = section_count;
        node.in_recursive_section = in_section;
        let module = generation.state.current_module;
        generation.arena.node_mut(module).module_mut().expect("a module").op_defs_in_recursive_section.push(definition);
    }
}

pub fn create_op_appl_with_id(
    generation: &mut Generation<'_>,
    operator: NodeId,
    operands: Vec<Option<NodeId>>,
    location: Location,
    binding: OpApplBinding,
    id: i32,
) -> NodeId {
    let application = OpAppl {
        operator,
        operands,
        unbounded: binding.unbounded,
        bounded: binding.bounded,
        tuple_ors: binding.tuple_ors,
        ranges: binding.ranges.unwrap_or_default(),
        location,
        null_kind: NullKind::None,
    };
    generation.arena.create(id, NodeKind::OpAppl(Box::new(application)))
}

pub fn create_op_appl(
    generation: &mut Generation<'_>,
    operator: NodeId,
    operands: Vec<Option<NodeId>>,
    location: Location,
    binding: OpApplBinding,
) -> NodeId {
    let id = generation.get_id();
    create_op_appl_with_id(generation, operator, operands, location, binding, id)
}

pub fn create_null_node(generation: &mut Generation<'_>) -> NodeId {
    let operator = get_builtin(generation, "$Nop");
    let id = generation.null_application_id;
    let node = create_op_appl_with_id(generation, operator, vec![], BUILTIN_LOCATION, OpApplBinding::default(), id);
    generation.arena.node_mut(node).appl_mut().expect("an application").null_kind = NullKind::Null;
    node
}

pub fn create_absent_node(generation: &mut Generation<'_>) -> NodeId {
    let node = create_null_node(generation);
    generation.arena.node_mut(node).appl_mut().expect("an application").null_kind = NullKind::Absent;
    node
}

pub fn get_builtin(generation: &Generation<'_>, name: &str) -> NodeId {
    *generation
        .builtins_by_name
        .get(name)
        .unwrap_or_else(|| panic!("SANY has no builtin operator {name}"))
}

pub fn apply_builtin(
    generation: &mut Generation<'_>,
    name: &str,
    operands: Vec<Option<NodeId>>,
    location: Location,
    binding: OpApplBinding,
) -> NodeId {
    let operator = get_builtin(generation, name);
    create_op_appl(generation, operator, operands, location, binding)
}

pub fn create_string(generation: &mut Generation<'_>, value: String, location: Location) -> NodeId {
    let id = generation.get_id();
    generation.arena.create(id, NodeKind::String { value, location })
}

pub fn create_op_arg(generation: &mut Generation<'_>, operator: NodeId, location: Location) -> NodeId {
    let id = generation.get_id();
    generation.arena.create(id, NodeKind::OpArg { op: operator, location })
}

pub fn resolve_name(generation: &Generation<'_>, name: &str, location: Location) -> GenResult<NodeId> {
    match resolve_symbol(generation, &resolve_synonym(name)) {
        Some(symbol) if !generation.arena.node(symbol).is_module() => Ok(symbol),
        _ => Err(GenerationError::Syntax(format!(
            "Unknown operator: `{name}' at line {}, column {} of module {}",
            location.begin_line, location.begin_column, location.file
        ))),
    }
}

pub fn match_arguments(generation: &mut Generation<'_>, operator: NodeId, operands: &[NodeId], location: Location) {
    let node = generation.arena.node(operator);
    if let NodeKind::OpDecl { arity, .. } = node.kind {
        if arity != operands.len() as i32 {
            generation.add_error_at(location, "Operator used with the wrong number of arguments.".to_string());
        }
    }
    let node = generation.arena.node(operator);
    if node.is_def_kind(DefKind::ModuleInstance) {
        generation.add_error_at(location, "Module instance identifier where operator should be.".to_string());
    }
    let node = generation.arena.node(operator);
    let Some(definition) = node.op_def().filter(|definition| definition.def_kind == DefKind::UserDefined) else {
        return;
    };
    let params = definition.params.clone().unwrap_or_default();
    let operator_name = definition.name.clone();
    if params.len() != operands.len() {
        generation.add_error_at(
            location,
            format!(
                "Wrong number of arguments ({}) given to operator '{operator_name}', \nwhich requires {} arguments.",
                operands.len(),
                params.len()
            ),
        );
        return;
    }
    for index in 0..params.len() {
        let param_arity = get_symbol_arity(generation.arena.node(params[index]));
        let operand = generation.arena.node(operands[index]);
        let operand_op = match operand.kind {
            NodeKind::OpArg { op, .. } => Some(op),
            _ => None,
        };
        if param_arity == 0 && operand_op.is_some() {
            generation.add_error_at(
                location,
                format!("Operator used in argument number {} has incorrect number of arguments.", index + 1),
            );
        }
        let is_matching = operand_op.is_some_and(|op| {
            let op_node = generation.arena.node(op);
            get_symbol_arity(op_node) == param_arity
                && !op_node.op_def().is_some_and(|definition| {
                    // Deviation from SANY: OpDefNode#matchingOpArgOperand reads as many parameters as a RECURSIVE declaration gives and crashes when the definition has fewer.
                    definition
                        .params
                        .as_ref()
                        .is_some_and(|params| params.iter().any(|param| get_symbol_arity(generation.arena.node(*param)) > 0))
                })
        });
        if param_arity > 0 && !is_matching {
            generation.add_error_at(
                location,
                format!(
                    "Argument number {} to operator '{operator_name}' \nshould be a {param_arity}-parameter operator.",
                    index + 1
                ),
            );
        }
    }
}
