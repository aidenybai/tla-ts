use std::cell::{OnceCell, RefCell};
use std::collections::HashMap;
use std::rc::Rc;

use crate::ast::{
    Bound, BoundPattern, Definition, ExceptPathStep, Expression, ExpressionKind, FunctionDefinition, Instance, Junction, Location,
    Module, Operand, OperatorDefinition, Point, Quantifier, Selector, Statement,
};

use crate::sany::parse::for_each_child;

use super::bags::create_empty_bag;
use super::config::{ConfigValue, ModelConfig};
use super::errors::{tlc_error, unsupported, CheckError, CheckResult};
use super::fx_hash::FxHashMap;
use super::value::{
    create_enumerated_set, create_lazy, get_record_order, is_tlc_integer, InfiniteSet, Interner, LazyKind, StringValue, Value,
};

pub type ContextId = usize;
pub type DefinitionId = usize;

pub const STANDARD_MODULES: [&str; 8] =
    ["Naturals", "Integers", "Sequences", "FiniteSets", "TLC", "TLCExt", "_TLCTrace", "Reals"];

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub enum Level {
    Constant,
    State,
    Action,
    Temporal,
}

pub struct Node {
    pub kind: NodeKind,
    pub level: Level,
    pub location: Location,
    pub module: u16,
}

pub const NO_MODULE: u16 = u16::MAX;

#[derive(Clone, Copy)]
pub enum Pattern {
    Name,
    Tuple(usize),
}

pub struct CompiledBound {
    pub pattern: Pattern,
    pub set: Node,
    pub shares_set: bool,
    pub name: &'static str,
}

pub enum ExceptStep {
    Field(Value),
    Index(Node),
}

pub struct ExceptUpdate {
    pub path: Box<[ExceptStep]>,
    pub value: Node,
}

pub enum LetDefinition {
    Thunk { body: Node, is_impure: bool },
    Operator { name: &'static str, arity: usize, body: Node, is_recursive: bool },
    Function { node: Node, is_impure: bool },
}

#[derive(Clone, Copy)]
pub enum Callee {
    Definition(DefinitionId),
    Local(usize),
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Builtin {
    And,
    Or,
    Implies,
    Equivalent,
    Not,
    Equal,
    ConvertedEqual,
    NotEqual,
    In,
    NotIn,
    Subseteq,
    Cup,
    Cap,
    SetMinus,
    Subset,
    Union,
    Domain,
    Add,
    Subtract,
    Multiply,
    Divide,
    Modulo,
    Power,
    Negate,
    Less,
    Greater,
    LessEqual,
    GreaterEqual,
    Interval,
    Cardinality,
    IsFiniteSet,
    Seq,
    Len,
    Append,
    Concat,
    Head,
    Tail,
    SubSeq,
    SingletonFunction,
    Merge,
    Assert,
    ToString,
    Print,
    PrintT,
    TlcGet,
    TlcSet,
    TlcGetOrDefault,
    TlcNoOp,
    TlcModelValue,
    TlcFingerprint,
    AssertError,
    Permutations,
    SelectSeq,
    SortSeq,
    IsABag,
    BagCardinality,
    BagIn,
    CopiesIn,
    BagCup,
    BagDiff,
    BagUnion,
    BagSubseteq,
    BagOfAll,
    BagToSet,
    SetToBag,
    ToJson,
    ToJsonArray,
    ToJsonObject,
    JsonDeserialize,
    NdJsonDeserialize,
    JsonSerialize,
    NdJsonSerialize,
    TextSerialize,
    Warshall,
}

const BUILTINS: [(&str, usize, Builtin); 53] = [
    ("/\\", 2, Builtin::And),
    ("\\/", 2, Builtin::Or),
    ("=>", 2, Builtin::Implies),
    ("<=>", 2, Builtin::Equivalent),
    ("~", 1, Builtin::Not),
    ("=", 2, Builtin::Equal),
    ("#", 2, Builtin::NotEqual),
    ("\\in", 2, Builtin::In),
    ("\\notin", 2, Builtin::NotIn),
    ("\\subseteq", 2, Builtin::Subseteq),
    ("\\cup", 2, Builtin::Cup),
    ("\\cap", 2, Builtin::Cap),
    ("\\", 2, Builtin::SetMinus),
    ("SUBSET", 1, Builtin::Subset),
    ("UNION", 1, Builtin::Union),
    ("DOMAIN", 1, Builtin::Domain),
    ("+", 2, Builtin::Add),
    ("-", 2, Builtin::Subtract),
    ("*", 2, Builtin::Multiply),
    ("\\div", 2, Builtin::Divide),
    ("%", 2, Builtin::Modulo),
    ("^", 2, Builtin::Power),
    ("-.", 1, Builtin::Negate),
    ("<", 2, Builtin::Less),
    (">", 2, Builtin::Greater),
    ("<=", 2, Builtin::LessEqual),
    (">=", 2, Builtin::GreaterEqual),
    ("..", 2, Builtin::Interval),
    ("Cardinality", 1, Builtin::Cardinality),
    ("IsFiniteSet", 1, Builtin::IsFiniteSet),
    ("Seq", 1, Builtin::Seq),
    ("Len", 1, Builtin::Len),
    ("Append", 2, Builtin::Append),
    ("\\o", 2, Builtin::Concat),
    ("Head", 1, Builtin::Head),
    ("Tail", 1, Builtin::Tail),
    ("SubSeq", 3, Builtin::SubSeq),
    (":>", 2, Builtin::SingletonFunction),
    ("@@", 2, Builtin::Merge),
    ("Assert", 2, Builtin::Assert),
    ("ToString", 1, Builtin::ToString),
    ("Print", 2, Builtin::Print),
    ("PrintT", 1, Builtin::PrintT),
    ("TLCGet", 1, Builtin::TlcGet),
    ("TLCSet", 2, Builtin::TlcSet),
    ("TLCGetOrDefault", 2, Builtin::TlcGetOrDefault),
    ("TLCNoOp", 1, Builtin::TlcNoOp),
    ("TLCModelValue", 1, Builtin::TlcModelValue),
    ("TLCFP", 1, Builtin::TlcFingerprint),
    ("AssertError", 2, Builtin::AssertError),
    ("Permutations", 1, Builtin::Permutations),
    ("SelectSeq", 2, Builtin::SelectSeq),
    ("SortSeq", 2, Builtin::SortSeq),
];

const OPERATOR_ARGUMENT_REFUSALS: [Builtin; 8] = [
    Builtin::Print,
    Builtin::PrintT,
    Builtin::TlcGet,
    Builtin::TlcSet,
    Builtin::TlcGetOrDefault,
    Builtin::SelectSeq,
    Builtin::SortSeq,
    Builtin::AssertError,
];

const TLC_EXT_DEFINITIONS: [&str; 2] = ["AssertEq", "TLCGetAndSet"];

const BAGS_BUILTINS: [(&str, Builtin); 11] = [
    ("IsABag", Builtin::IsABag),
    ("BagCardinality", Builtin::BagCardinality),
    ("BagIn", Builtin::BagIn),
    ("CopiesIn", Builtin::CopiesIn),
    ("\\oplus", Builtin::BagCup),
    ("\\ominus", Builtin::BagDiff),
    ("BagUnion", Builtin::BagUnion),
    ("\\sqsubseteq", Builtin::BagSubseteq),
    ("BagOfAll", Builtin::BagOfAll),
    ("BagToSet", Builtin::BagToSet),
    ("SetToBag", Builtin::SetToBag),
];

const JSON_FILES: [(&str, usize, Builtin); 4] = [
    ("JsonDeserialize", 1, Builtin::JsonDeserialize),
    ("ndJsonDeserialize", 1, Builtin::NdJsonDeserialize),
    ("JsonSerialize", 2, Builtin::JsonSerialize),
    ("ndJsonSerialize", 2, Builtin::NdJsonSerialize),
];

const JSON_OUTPUTS: [(&str, Builtin); 3] =
    [("ToJson", Builtin::ToJson), ("ToJsonArray", Builtin::ToJsonArray), ("ToJsonObject", Builtin::ToJsonObject)];

const JAVA_OVERRIDES: [(&str, &[&str]); 5] = [
    (
        "Bags",
        &[
            "EmptyBag",
            "BagOfAll",
            "\\ominus",
            "\\oplus",
            "\\sqsubseteq",
            "BagCardinality",
            "BagIn",
            "BagToSet",
            "BagUnion",
            "CopiesIn",
            "IsABag",
            "SetToBag",
        ],
    ),
    ("Json", &["JsonSerialize", "ndJsonSerialize", "ToJson", "ToJsonArray", "ToJsonObject"]),
    ("Randomization", &["RandomSetOfSubsets", "RandomSubset", "RandomSubsetSet"]),
    ("TransitiveClosure", &["Warshall"]),
    ("AnySet", &["ANY"]),
];

const SYNONYMS: [(&str, &str); 14] = [
    ("\\lnot", "~"),
    ("\\neg", "~"),
    ("\\land", "/\\"),
    ("\\lor", "\\/"),
    ("/=", "#"),
    ("\\union", "\\cup"),
    ("\\intersect", "\\cap"),
    ("=<", "<="),
    ("\\leq", "<="),
    ("\\geq", ">="),
    ("\\equiv", "<=>"),
    ("\\circ", "\\o"),
    ("\\notin", "\\notin"),
    ("\\times", "\\X"),
];

fn get_builtin(name: &str, arity: usize) -> Option<Builtin> {
    let canonical = SYNONYMS.iter().find(|pair| pair.0 == name).map_or(name, |pair| pair.1);
    BUILTINS.iter().find(|entry| entry.0 == canonical && entry.1 == arity).map(|entry| entry.2)
}

pub enum Substitution<'a> {
    Locals(&'a [Node]),
    Expressions(&'a [Node]),
    Shift(usize),
}

pub enum NodeKind {
    Value(Value),
    Literal(Value),
    Local(usize),
    Variable(usize),
    Definition(DefinitionId),
    Call { callee: Callee, args: Box<[Node]>, inlined: OnceCell<Option<&'static Node>> },
    Lambda { arity: usize, body: Box<Node> },
    OperatorReference(Callee),
    Builtin { builtin: Builtin, args: Box<[Node]> },
    Junction { is_and: bool, operands: Box<[Node]>, prefix_ends: Box<[Point]> },
    Prime(Box<Node>),
    Unchanged(Box<Node>),
    If(Box<[Node; 3]>),
    Case { arms: Box<[(Node, Node)]>, other: Option<Box<Node>> },
    Let { definitions: Box<[LetDefinition]>, body: Box<Node> },
    Quantified { is_exists: bool, bounds: Box<[CompiledBound]>, body: Box<Node> },
    Choose { pattern: Pattern, set: Box<Node>, body: Box<Node> },
    SetEnumeration(Box<[Node]>),
    SetFilter { bound: Box<CompiledBound>, predicate: Box<Node>, is_effectful: bool },
    SetMap { bounds: Box<[CompiledBound]>, mapped: Box<Node> },
    Tuple(Box<[Node]>),
    FunctionConstruction { bounds: Box<[CompiledBound]>, body: Box<Node>, is_recursive: bool },
    FunctionSet(Box<[Node; 2]>),
    Record { domain: Rc<Vec<Value>>, order: Box<[usize]>, values: Box<[Node]>, is_written: bool },
    RecordSet { names: Box<[Rc<StringValue>]>, values: Box<[Node]> },
    Except { function: Box<Node>, updates: Box<[ExceptUpdate]> },
    FunctionApplication { function: Box<Node>, argument: Box<Node> },
    FieldAccess { record: Box<Node>, field: Value },
    Product(Box<[Node]>),
    Always(Box<Node>),
    Eventually(Box<Node>),
    LeadsTo(Box<[Node; 2]>),
    Composition(Box<[Node; 2]>),
    Fairness { is_strong: bool, step: Box<Node>, enabled: Option<Box<Node>> },
    EnabledVariable { slot: usize, substitution: Box<Node> },
    Enabled(Box<Node>),
    Action { is_angle: bool, action: Box<Node>, subscript: Box<Node> },
    Temporal,
    Hoisted { node: Box<Node>, value: [OnceCell<Value>; 2] },
    StateHoisted { node: Box<Node>, value: RefCell<StateCache> },
    Fail(CheckError),
}

pub struct CompiledDefinition {
    pub name: &'static str,
    pub module: &'static str,
    pub arities: Box<[usize]>,
    pub body: &'static Node,
    pub level: Level,
    pub is_function: bool,
    pub taint: Taint,
    pub is_substituted: bool,
    pub constant: OnceCell<Value>,
    pub state_value: [RefCell<StateCache>; 2],
}

pub enum StateCache {
    Empty,
    Applied(u64),
    Failed(u64),
    Value(u64, Value),
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Taint {
    Pure,
    PureRecursive,
    Cyclic,
    Recursive,
    Reading,
    Impure,
    Printing,
}

impl Taint {
    pub fn is_recursive(self) -> bool {
        matches!(self, Taint::PureRecursive | Taint::Recursive)
    }
}

struct DefinitionSlot {
    name: &'static str,
    module: &'static str,
    arities: Box<[usize]>,
    body: Option<&'static Node>,
    level: Option<Level>,
    is_function: bool,
    taint: Taint,
    root: DefinitionId,
    is_substituted: bool,
}

#[derive(Clone, Copy)]
pub enum DefinitionEntry {
    Operator(&'static OperatorDefinition<'static>, ContextId, &'static str),
    Function(&'static FunctionDefinition<'static>, ContextId, &'static str),
    Instance(ContextId),
}

fn is_referenced(expression: &'static Expression<'static>, name: &str) -> bool {
    let mut stack = vec![expression];
    while let Some(expression) = stack.pop() {
        if matches!(&expression.kind, ExpressionKind::Identifier { name: identifier, .. } if &**identifier == name) {
            return true;
        }
        for_each_child(expression, &mut |child| stack.push(child));
    }
    false
}

fn is_self_referencing(definition: &'static FunctionDefinition<'static>) -> bool {
    is_referenced(&definition.body, definition.name) || definition.bounds.iter().any(|bound| is_referenced(&bound.set, definition.name))
}

fn create_synthesized(kind: ExpressionKind<'static>, location: Location) -> &'static Expression<'static> {
    Box::leak(Box::new(Expression { kind, location, parenthesized: None }))
}

fn get_operands(expression: &'static Expression<'static>) -> CheckResult<Option<Vec<&'static Expression<'static>>>> {
    let location = expression.location;
    Ok(Some(match &expression.kind {
        ExpressionKind::Apply { args, .. } => args.iter().collect(),
        ExpressionKind::Junction { operands, is_bulleted, .. } => {
            if !is_bulleted && operands.len() > 2 {
                return Err(unsupported("a subexpression of an infix junction of more than two operands"));
            }
            operands.iter().collect()
        }
        ExpressionKind::If { condition, consequent, alternative } => vec![&**condition, &**consequent, &**alternative],
        ExpressionKind::Tuple { elements } | ExpressionKind::SetEnumeration { elements } => elements.iter().collect(),
        ExpressionKind::Record { fields, .. } => fields.iter().map(|field| &field.value).collect(),
        ExpressionKind::FunctionApplication { function, args } => vec![
            &**function,
            if args.len() == 1 { &args[0] } else { create_synthesized(ExpressionKind::Tuple { elements: args.clone() }, location) },
        ],
        ExpressionKind::FieldAccess { record, field } => {
            vec![&**record, create_synthesized(ExpressionKind::String { value: field }, location)]
        }
        ExpressionKind::Prime(inner)
        | ExpressionKind::Unchanged(inner)
        | ExpressionKind::Enabled(inner)
        | ExpressionKind::Always(inner)
        | ExpressionKind::Eventually(inner) => vec![&**inner],
        ExpressionKind::Action { action, subscript, .. } => vec![&**action, &**subscript],
        ExpressionKind::Fairness { subscript, action, .. } => vec![&**subscript, &**action],
        ExpressionKind::FunctionSet { domain, range } => vec![&**domain, &**range],
        ExpressionKind::Product { factors } => factors.iter().collect(),
        ExpressionKind::Except { function, .. } => vec![&**function],
        _ => return Ok(None),
    }))
}

fn is_local_entry(entry: &DefinitionEntry) -> bool {
    match entry {
        DefinitionEntry::Operator(definition, ..) => definition.is_local,
        DefinitionEntry::Function(definition, ..) => definition.is_local,
        DefinitionEntry::Instance(_) => false,
    }
}

#[derive(Clone, Copy)]
enum SubstituteEntry {
    Expression(&'static Expression<'static>, ContextId, &'static str),
    SameName(ContextId),
}

#[derive(Default)]
struct ModuleContext {
    definitions: FxHashMap<&'static str, DefinitionEntry>,
    substitutes: FxHashMap<&'static str, SubstituteEntry>,
    theorems: FxHashMap<&'static str, &'static Expression<'static>>,
    parent: Option<ContextId>,
    variables: Vec<&'static str>,
    is_substituted: bool,
}

#[derive(Clone)]
enum LocalKind {
    Value,
    Thunk,
    Operator(Rc<[usize]>),
    LetOperator(Rc<[usize]>),
    Function,
}

struct LocalEntry {
    name: &'static str,
    kind: LocalKind,
    level: Level,
}

pub struct Compiler<'c> {
    modules: &'static HashMap<&'static str, Module<'static>>,
    interner: &'c Interner,
    contexts: Vec<ModuleContext>,
    variable_index: FxHashMap<&'static str, usize>,
    constants: FxHashMap<String, Value>,
    constant_substitutions: FxHashMap<String, String>,
    scoped_constants: FxHashMap<(String, String), Value>,
    scoped_substitutions: FxHashMap<(String, String), String>,
    current_module: &'static str,
    module_names: Vec<&'static str>,
    definitions: Vec<DefinitionSlot>,
    definition_ids: FxHashMap<(usize, ContextId, Box<[(ContextId, bool)]>), DefinitionId>,
    enabled_modes: Vec<(ContextId, bool)>,
    enabled_variables: Vec<&'static str>,
    locals: Vec<LocalEntry>,
    min_reference: usize,
    taint: Taint,
    lowlink: DefinitionId,
    open_definitions: Vec<DefinitionId>,
    function_names: Vec<&'static str>,
}

fn get_member_name(name: &str) -> &str {
    match split_instance_name(name) {
        Some((_, member)) => get_member_name(member),
        None => name,
    }
}

pub fn split_instance_name(name: &str) -> Option<(&str, &str)> {
    let separator = name.match_indices('!').map(|(index, _)| index).find(|index| name[..*index].ends_with(|character: char| character.is_alphanumeric() || character == '_'))?;
    Some((&name[..separator], &name[separator + 1..]))
}

fn leak<T>(value: T) -> &'static T {
    Box::leak(Box::new(value))
}

fn get_max_level<'n>(nodes: impl IntoIterator<Item = &'n Node>) -> Level {
    nodes.into_iter().map(|node| node.level).max().unwrap_or(Level::Constant)
}

fn get_bounds_level(bounds: &[CompiledBound]) -> Level {
    get_max_level(bounds.iter().map(|bound| &bound.set))
}

fn get_pattern_size(pattern: Pattern) -> usize {
    match pattern {
        Pattern::Name => 1,
        Pattern::Tuple(count) => count,
    }
}

fn copy_bounds(bounds: &[CompiledBound], depth: usize, substitution: &Substitution) -> Option<Box<[CompiledBound]>> {
    bounds
        .iter()
        .map(|bound| Some(CompiledBound { pattern: bound.pattern, set: copy_inlined(&bound.set, depth, substitution)?, shares_set: bound.shares_set, name: bound.name }))
        .collect()
}

fn copy_nodes(nodes: &[Node], depth: usize, substitution: &Substitution) -> Option<Box<[Node]>> {
    nodes.iter().map(|node| copy_inlined(node, depth, substitution)).collect()
}

fn copy_boxed(node: &Node, depth: usize, substitution: &Substitution) -> Option<Box<Node>> {
    copy_inlined(node, depth, substitution).map(Box::new)
}

pub fn is_simple_argument(node: &Node) -> bool {
    match &node.kind {
        NodeKind::Local(_) | NodeKind::Variable(_) | NodeKind::Literal(_) | NodeKind::Value(_) => true,
        NodeKind::FunctionApplication { function, argument } => is_simple_argument(function) && is_simple_argument(argument),
        NodeKind::FieldAccess { record, .. } => is_simple_argument(record),
        _ => false,
    }
}

fn is_arithmetic(kind: &NodeKind) -> bool {
    match kind {
        NodeKind::Local(_)
        | NodeKind::Variable(_)
        | NodeKind::Literal(_)
        | NodeKind::Value(_)
        | NodeKind::If(_)
        | NodeKind::FunctionApplication { .. }
        | NodeKind::FieldAccess { .. } => true,
        NodeKind::Builtin { builtin, .. } => matches!(
            builtin,
            Builtin::Add
                | Builtin::Subtract
                | Builtin::Multiply
                | Builtin::Negate
                | Builtin::Less
                | Builtin::Greater
                | Builtin::LessEqual
                | Builtin::GreaterEqual
                | Builtin::Equal
                | Builtin::NotEqual
        ),
        _ => false,
    }
}

pub fn copy_inlined(node: &Node, depth: usize, substitution: &Substitution) -> Option<Node> {
    if matches!(substitution, Substitution::Expressions(_)) && !is_arithmetic(&node.kind) {
        return None;
    }
    let kind = match &node.kind {
        NodeKind::Value(value) => NodeKind::Value(value.clone()),
        NodeKind::Literal(value) => NodeKind::Literal(value.clone()),
        NodeKind::Local(index) if *index < depth => NodeKind::Local(*index),
        NodeKind::Local(index) => match substitution {
            Substitution::Shift(amount) => NodeKind::Local(index + amount),
            Substitution::Locals(args) | Substitution::Expressions(args) => {
                let argument = &args[args.len().checked_sub(index - depth + 1)?];
                match argument.kind {
                    NodeKind::Local(argument_index) => NodeKind::Local(argument_index + depth),
                    _ => return copy_inlined(argument, 0, &Substitution::Shift(depth)),
                }
            }
        },
        NodeKind::Variable(index) => NodeKind::Variable(*index),
        NodeKind::Definition(id) => NodeKind::Definition(*id),
        NodeKind::Call { callee: Callee::Definition(id), args: call_args, .. } => {
            NodeKind::Call { callee: Callee::Definition(*id), args: copy_nodes(call_args, depth, substitution)?, inlined: OnceCell::new() }
        }
        NodeKind::Builtin { builtin, args: builtin_args } => NodeKind::Builtin { builtin: *builtin, args: copy_nodes(builtin_args, depth, substitution)? },
        NodeKind::Junction { is_and, operands, prefix_ends } => {
            NodeKind::Junction { is_and: *is_and, operands: copy_nodes(operands, depth, substitution)?, prefix_ends: prefix_ends.clone() }
        }
        NodeKind::Prime(inner) => NodeKind::Prime(copy_boxed(inner, depth, substitution)?),
        NodeKind::Unchanged(inner) => NodeKind::Unchanged(copy_boxed(inner, depth, substitution)?),
        NodeKind::If(nodes) => NodeKind::If(Box::new([
            copy_inlined(&nodes[0], depth, substitution)?,
            copy_inlined(&nodes[1], depth, substitution)?,
            copy_inlined(&nodes[2], depth, substitution)?,
        ])),
        NodeKind::Case { arms, other } => NodeKind::Case {
            arms: arms.iter().map(|arm| Some((copy_inlined(&arm.0, depth, substitution)?, copy_inlined(&arm.1, depth, substitution)?))).collect::<Option<_>>()?,
            other: match other {
                Some(other) => Some(copy_boxed(other, depth, substitution)?),
                None => None,
            },
        },
        NodeKind::Quantified { is_exists, bounds, body } => {
            let bound_depth = depth + bounds.iter().map(|bound| get_pattern_size(bound.pattern)).sum::<usize>();
            NodeKind::Quantified { is_exists: *is_exists, bounds: copy_bounds(bounds, depth, substitution)?, body: copy_boxed(body, bound_depth, substitution)? }
        }
        NodeKind::Choose { pattern, set, body } => NodeKind::Choose {
            pattern: *pattern,
            set: copy_boxed(set, depth, substitution)?,
            body: copy_boxed(body, depth + get_pattern_size(*pattern), substitution)?,
        },
        NodeKind::SetEnumeration(elements) => NodeKind::SetEnumeration(copy_nodes(elements, depth, substitution)?),
        NodeKind::SetFilter { bound, predicate, is_effectful } => NodeKind::SetFilter {
            bound: Box::new(CompiledBound { pattern: bound.pattern, set: copy_inlined(&bound.set, depth, substitution)?, shares_set: bound.shares_set, name: bound.name }),
            predicate: copy_boxed(predicate, depth + get_pattern_size(bound.pattern), substitution)?,
            is_effectful: *is_effectful,
        },
        NodeKind::SetMap { bounds, mapped } => {
            let bound_depth = depth + bounds.iter().map(|bound| get_pattern_size(bound.pattern)).sum::<usize>();
            NodeKind::SetMap { bounds: copy_bounds(bounds, depth, substitution)?, mapped: copy_boxed(mapped, bound_depth, substitution)? }
        }
        NodeKind::Tuple(elements) => NodeKind::Tuple(copy_nodes(elements, depth, substitution)?),
        NodeKind::FunctionSet(nodes) => NodeKind::FunctionSet(Box::new([copy_inlined(&nodes[0], depth, substitution)?, copy_inlined(&nodes[1], depth, substitution)?])),
        NodeKind::Record { domain, order, values, is_written } => NodeKind::Record {
            domain: domain.clone(),
            order: order.clone(),
            values: copy_nodes(values, depth, substitution)?,
            is_written: *is_written,
        },
        NodeKind::RecordSet { names, values } => NodeKind::RecordSet { names: names.clone(), values: copy_nodes(values, depth, substitution)? },
        NodeKind::FunctionApplication { function, argument } => {
            NodeKind::FunctionApplication { function: copy_boxed(function, depth, substitution)?, argument: copy_boxed(argument, depth, substitution)? }
        }
        NodeKind::FieldAccess { record, field } => NodeKind::FieldAccess { record: copy_boxed(record, depth, substitution)?, field: field.clone() },
        NodeKind::Product(elements) => NodeKind::Product(copy_nodes(elements, depth, substitution)?),
        NodeKind::Hoisted { node: inner, .. } => NodeKind::Hoisted { node: copy_boxed(inner, depth, substitution)?, value: [OnceCell::new(), OnceCell::new()] },
        NodeKind::StateHoisted { node: inner, .. } => {
            NodeKind::StateHoisted { node: copy_boxed(inner, depth, substitution)?, value: RefCell::new(StateCache::Empty) }
        }
        _ => return None,
    };
    Some(Node { kind, level: node.level, location: node.location, module: node.module })
}

fn is_startup_effect(kind: &NodeKind) -> bool {
    matches!(kind, NodeKind::Except { .. } | NodeKind::Builtin { builtin: Builtin::JsonDeserialize | Builtin::NdJsonDeserialize, .. })
}

fn is_file_write(kind: &NodeKind) -> bool {
    matches!(kind, NodeKind::Builtin { builtin: Builtin::JsonSerialize | Builtin::NdJsonSerialize, .. })
}

fn is_hoistable(kind: &NodeKind) -> bool {
    !matches!(
        kind,
        NodeKind::Value(_)
            | NodeKind::Literal(_)
            | NodeKind::Local(_)
            | NodeKind::Variable(_)
            | NodeKind::EnabledVariable { .. }
            | NodeKind::Definition(_)
            | NodeKind::Lambda { .. }
            | NodeKind::OperatorReference(_)
            | NodeKind::Hoisted { .. }
            | NodeKind::StateHoisted { .. }
            | NodeKind::Temporal
            | NodeKind::Fail(_)
    )
}

fn get_pattern(pattern: &'static BoundPattern<'static>) -> (Pattern, Vec<&'static str>) {
    match pattern {
        BoundPattern::Name { name, .. } => (Pattern::Name, vec![name]),
        BoundPattern::Tuple { names, .. } => (Pattern::Tuple(names.len()), names.clone()),
    }
}

impl<'c> Compiler<'c> {
    pub fn new(
        modules: &'static HashMap<&'static str, Module<'static>>,
        root: &'static str,
        variables: &[&'static str],
        config: &ModelConfig,
        interner: &'c Interner,
    ) -> CheckResult<Compiler<'c>> {
        let mut compiler = Compiler {
            modules,
            interner,
            contexts: vec![],
            variable_index: variables.iter().enumerate().map(|(index, name)| (*name, index)).collect(),
            constants: FxHashMap::default(),
            constant_substitutions: FxHashMap::default(),
            scoped_constants: FxHashMap::default(),
            scoped_substitutions: FxHashMap::default(),
            current_module: root,
            module_names: vec![],
            definitions: vec![],
            definition_ids: FxHashMap::default(),
            enabled_modes: vec![],
            enabled_variables: vec![],
            locals: vec![],
            min_reference: usize::MAX,
            taint: Taint::Pure,
            lowlink: DefinitionId::MAX,
            open_definitions: vec![],
            function_names: vec![],
        };
        compiler.create_context(root, FxHashMap::default())?;
        for constant in &config.constants {
            if !constant.args.is_empty() {
                return Err(unsupported("configuration constants with arguments"));
            }
            let value = compiler.create_config_value(&constant.value)?;
            let is_substituted = constant.module.is_none()
                && config.substitutions.iter().any(|substitution| substitution.module.is_none() && substitution.name == constant.name);
            if is_substituted {
                if compiler.get_definition(0, &constant.name).is_some() {
                    return Err(unsupported("a definition the configuration both assigns and substitutes"));
                }
                continue;
            }
            match &constant.module {
                Some(module) => compiler.scoped_constants.insert((module.clone(), constant.name.clone()), value),
                None => compiler.constants.insert(constant.name.clone(), value),
            };
        }
        for substitution in &config.substitutions {
            match &substitution.module {
                Some(module) => compiler.scoped_substitutions.insert((module.clone(), substitution.name.clone()), substitution.target.clone()),
                None => compiler.constant_substitutions.insert(substitution.name.clone(), substitution.target.clone()),
            };
        }
        Ok(compiler)
    }

    fn create_context(&mut self, name: &'static str, substitutes: FxHashMap<&'static str, SubstituteEntry>) -> CheckResult<ContextId> {
        let id = self.contexts.len();
        self.contexts.push(ModuleContext::default());
        let mut definitions = FxHashMap::default();
        let mut visited = vec![];
        self.collect_definitions(name, id, &mut definitions, &mut visited)?;
        self.contexts[id].is_substituted = id != 0
            && visited.iter().any(|visited_name| self.modules.get(visited_name).is_some_and(|module| !module.constants.is_empty() || !module.variables.is_empty()));
        self.contexts[id].definitions = definitions;
        self.contexts[id].substitutes = substitutes;
        Ok(id)
    }

    fn collect_definitions(
        &mut self,
        name: &'static str,
        id: ContextId,
        definitions: &mut FxHashMap<&'static str, DefinitionEntry>,
        visited: &mut Vec<&'static str>,
    ) -> CheckResult<()> {
        if name == "TLCExt" && !visited.contains(&name) {
            visited.push(name);
            if let Some(module) = self.modules.get(name) {
                for definition in &module.definitions {
                    if let Definition::Operator(operator) = definition {
                        if TLC_EXT_DEFINITIONS.contains(&operator.name) {
                            definitions.entry(operator.name).or_insert(DefinitionEntry::Operator(operator, id, module.name));
                        }
                    }
                }
            }
            return Ok(());
        }
        if visited.contains(&name) || STANDARD_MODULES.contains(&name) {
            return Ok(());
        }
        visited.push(name);
        let Some(module) = self.modules.get(name) else {
            return Err(unsupported(&format!("the module {name}, which TLC implements in Java")));
        };
        for extendee in &module.extends {
            self.collect_definitions(extendee, id, definitions, visited)?;
        }
        for theorem in &module.theorems {
            if let (Some(theorem_name), Statement::Expression(statement)) = (theorem.name, &theorem.statement) {
                self.contexts[id].theorems.insert(theorem_name, statement);
            }
        }
        for definition in &module.definitions {
            let (entry, is_local) = match definition {
                Definition::Operator(operator) => (DefinitionEntry::Operator(operator, id, module.name), operator.is_local),
                Definition::Function(function) => (DefinitionEntry::Function(function, id, module.name), function.is_local),
            };
            match definitions.get(definition.get_name()) {
                Some(existing) if is_local || is_local_entry(existing) => {
                    return Err(unsupported("a LOCAL definition whose name another module defines"));
                }
                Some(_) => {}
                None => {
                    definitions.insert(definition.get_name(), entry);
                }
            }
        }
        for instance in &module.instances {
            if !instance.params.is_empty() {
                return Err(unsupported("parameterized instances"));
            }
            let instanced = self.modules.get(instance.module).ok_or_else(|| unsupported("a missing instanced module"))?;
            let mut substitutes = FxHashMap::default();
            for declaration in instanced.constants.iter().chain(&instanced.variables) {
                substitutes.insert(declaration.name, SubstituteEntry::SameName(id));
            }
            for substitution in &instance.substitutions {
                substitutes.insert(substitution.name, SubstituteEntry::Expression(&substitution.expression, id, name));
            }
            if instanced.extends.iter().any(|extendee| {
                !STANDARD_MODULES.contains(extendee)
                    && self.modules.get(extendee).is_some_and(|module| !module.constants.is_empty() || !module.variables.is_empty())
            }) {
                return Err(unsupported("instances of modules that extend modules with declarations"));
            }
            let instance_id = self.create_context(instance.module, substitutes)?;
            self.contexts[instance_id].parent = Some(id);
            self.contexts[instance_id].variables = instanced.variables.iter().map(|declaration| declaration.name).collect();
            match instance.name {
                Some(instance_name) => {
                    definitions.insert(instance_name, DefinitionEntry::Instance(instance_id));
                }
                None => {
                    // Generator.java:4856 imports no LOCAL definition, and SymbolTable.java:207-222 keeps the first of two definitions with one name.
                    let entries: Vec<(&'static str, DefinitionEntry)> = self.contexts[instance_id]
                        .definitions
                        .iter()
                        .filter(|(_key, entry)| !is_local_entry(entry))
                        .map(|(key, entry)| (*key, *entry))
                        .collect();
                    for (key, entry) in entries {
                        definitions.entry(key).or_insert(entry);
                    }
                }
            }
        }
        Ok(())
    }

    fn create_config_value(&self, value: &ConfigValue) -> CheckResult<Value> {
        match value {
            ConfigValue::Number(number) => {
                if !is_tlc_integer(*number) {
                    return Err(unsupported("TLC's integer overflow error"));
                }
                Ok(Value::Int(*number as i32))
            }
            ConfigValue::String(text) => Ok(self.interner.create_string(Box::leak(text.clone().into_boxed_str()))),
            ConfigValue::Boolean(boolean) => Ok(Value::Bool(*boolean)),
            ConfigValue::ModelValue(name) => self.interner.create_model_value(name),
            ConfigValue::Set(elements) => {
                let values = elements.iter().map(|element| self.create_config_value(element)).collect::<CheckResult<_>>()?;
                create_enumerated_set(values)
            }
        }
    }

    pub fn get_definition(&self, context: ContextId, name: &str) -> Option<DefinitionEntry> {
        if let Some((instance, rest)) = split_instance_name(name) {
            let DefinitionEntry::Instance(instance_context) = self.contexts[context].definitions.get(instance)? else {
                return None;
            };
            return self.get_definition(*instance_context, rest);
        }
        self.contexts[context].definitions.get(name).copied()
    }

    fn is_overridden_definition(&self, name: &str, context: ContextId) -> bool {
        if !self.has_constant(name) {
            return false;
        }
        let entry = self.get_definition(context, name);
        let root_entry = self.get_definition(0, name);
        match (entry, root_entry) {
            (Some(DefinitionEntry::Operator(definition, ..)), Some(DefinitionEntry::Operator(root_definition, ..))) => {
                std::ptr::eq(definition, root_definition)
            }
            (Some(DefinitionEntry::Function(definition, ..)), Some(DefinitionEntry::Function(root_definition, ..))) => {
                std::ptr::eq(definition, root_definition)
            }
            (None, None) => {
                let canonical = SYNONYMS.iter().find(|pair| pair.0 == name).map_or(name, |pair| pair.1);
                BUILTINS.iter().any(|entry| entry.0 == canonical)
            }
            _ => false,
        }
    }

    pub fn is_root_theorem(&self, name: &str) -> bool {
        self.contexts[0].theorems.contains_key(name)
    }

    pub fn get_constant(&self, name: &str) -> Option<Value> {
        self.constants.get(name).cloned()
    }

    pub fn has_constant(&self, name: &str) -> bool {
        self.constants.contains_key(name) || self.constant_substitutions.contains_key(name)
    }

    pub fn get_root_operator(&mut self, name: &str) -> CheckResult<DefinitionId> {
        let target = self.constant_substitutions.get(name).map_or(name.to_string(), String::clone);
        match self.get_definition(0, &target) {
            Some(DefinitionEntry::Operator(definition, context, module)) => Ok(self.compile_definition(definition, context, module)),
            _ => Err(tlc_error(&format!("TLC's error for the missing configuration operator {name}"))),
        }
    }

    pub fn get_root_definition(&self, name: &str) -> Option<(&'static OperatorDefinition<'static>, ContextId)> {
        let target = self.constant_substitutions.get(name).map_or(name.to_string(), String::clone);
        match self.get_definition(0, &target) {
            Some(DefinitionEntry::Operator(definition, context, _module)) => Some((definition, context)),
            _ => None,
        }
    }

    pub fn get_operator(&mut self, context: ContextId, name: &str) -> Option<DefinitionId> {
        match self.get_definition(context, name)? {
            DefinitionEntry::Operator(definition, definition_context, module) => {
                Some(self.compile_definition(definition, definition_context, module))
            }
            _ => None,
        }
    }

    pub fn get_definition_slot(&self, id: DefinitionId) -> (&'static Node, &'static str, usize) {
        let slot = &self.definitions[id];
        (slot.body.expect("a compiled definition"), slot.module, slot.arities.len())
    }

    pub fn is_function_definition(&self, id: DefinitionId) -> bool {
        self.definitions[id].is_function
    }

    pub fn is_substituted_definition(&self, id: DefinitionId) -> bool {
        self.definitions[id].is_substituted
    }

    pub fn get_definition_level(&self, id: DefinitionId) -> Level {
        self.definitions[id].level.unwrap_or(Level::Constant)
    }

    pub fn compile_root(&mut self, expression: &'static Expression<'static>, context: ContextId) -> &'static Node {
        leak(self.with_empty_locals(|compiler| compiler.compile_expression(expression, context)))
    }

    pub fn get_startup_effect_definitions(&self, printing: &[DefinitionId]) -> Vec<DefinitionId> {
        let mut startup_effects = vec![];
        for (id, slot) in self.definitions.iter().enumerate() {
            let (Some(body), Some(Level::Constant)) = (slot.body, slot.level) else {
                continue;
            };
            if slot.arities.is_empty() && !printing.contains(&id) && self.contains_node(body, &mut vec![id], is_startup_effect) {
                startup_effects.push(id);
            }
        }
        startup_effects
    }

    pub fn is_writing_file(&self, id: DefinitionId) -> bool {
        self.definitions[id].body.is_some_and(|body| self.contains_node(body, &mut vec![id], is_file_write))
    }

    fn contains_node(&self, node: &Node, visited: &mut Vec<DefinitionId>, predicate: fn(&NodeKind) -> bool) -> bool {
        if predicate(&node.kind) {
            return true;
        }
        let mut children: Vec<&Node> = vec![];
        let referenced = match &node.kind {
            NodeKind::Definition(id) | NodeKind::OperatorReference(Callee::Definition(id)) => Some(*id),
            NodeKind::Call { callee, args, .. } => {
                children.extend(args.iter());
                match callee {
                    Callee::Definition(id) => Some(*id),
                    Callee::Local(_) => None,
                }
            }
            NodeKind::Value(_) | NodeKind::Literal(_) | NodeKind::Local(_) | NodeKind::Variable(_) | NodeKind::OperatorReference(_) | NodeKind::Temporal | NodeKind::Fail(_) => None,
            NodeKind::Lambda { body: child, .. }
            | NodeKind::Prime(child)
            | NodeKind::Unchanged(child)
            | NodeKind::Always(child)
            | NodeKind::Eventually(child)
            | NodeKind::Enabled(child)
            | NodeKind::Hoisted { node: child, .. }
            | NodeKind::StateHoisted { node: child, .. }
            | NodeKind::FieldAccess { record: child, .. }
            | NodeKind::EnabledVariable { substitution: child, .. } => {
                children.push(child);
                None
            }
            NodeKind::Builtin { args: nodes, .. }
            | NodeKind::Junction { operands: nodes, .. }
            | NodeKind::SetEnumeration(nodes)
            | NodeKind::Tuple(nodes)
            | NodeKind::Record { values: nodes, .. }
            | NodeKind::RecordSet { values: nodes, .. }
            | NodeKind::Product(nodes) => {
                children.extend(nodes.iter());
                None
            }
            NodeKind::If(nodes) => {
                children.extend(nodes.iter());
                None
            }
            NodeKind::FunctionSet(nodes) | NodeKind::LeadsTo(nodes) | NodeKind::Composition(nodes) => {
                children.extend(nodes.iter());
                None
            }
            NodeKind::Case { arms, other } => {
                for (condition, value) in arms.iter() {
                    children.push(condition);
                    children.push(value);
                }
                children.extend(other.as_deref());
                None
            }
            NodeKind::Let { definitions, body } => {
                for definition in definitions.iter() {
                    children.push(match definition {
                        LetDefinition::Thunk { body, .. } | LetDefinition::Operator { body, .. } => body,
                        LetDefinition::Function { node, .. } => node,
                    });
                }
                children.push(body);
                None
            }
            NodeKind::Quantified { bounds, body, .. } | NodeKind::FunctionConstruction { bounds, body, .. } => {
                children.extend(bounds.iter().map(|bound| &bound.set));
                children.push(body);
                None
            }
            NodeKind::SetMap { bounds, mapped } => {
                children.extend(bounds.iter().map(|bound| &bound.set));
                children.push(mapped);
                None
            }
            NodeKind::Choose { set, body, .. } => {
                children.push(set);
                children.push(body);
                None
            }
            NodeKind::SetFilter { bound, predicate, .. } => {
                children.push(&bound.set);
                children.push(predicate);
                None
            }
            NodeKind::FunctionApplication { function, argument } => {
                children.push(function);
                children.push(argument);
                None
            }
            NodeKind::Except { function, updates } => {
                children.push(function);
                for update in updates.iter() {
                    children.extend(update.path.iter().filter_map(|step| match step {
                        ExceptStep::Index(index) => Some(index),
                        ExceptStep::Field(_) => None,
                    }));
                    children.push(&update.value);
                }
                None
            }
            NodeKind::Fairness { step, enabled, .. } => {
                children.push(step);
                children.extend(enabled.as_deref());
                None
            }
            NodeKind::Action { action, subscript, .. } => {
                children.push(action);
                children.push(subscript);
                None
            }
        };
        if let Some(id) = referenced {
            if !visited.contains(&id) {
                visited.push(id);
                if let Some(body) = self.definitions[id].body {
                    children.push(body);
                }
            }
        }
        children.into_iter().any(|child| self.contains_node(child, visited, predicate))
    }

    pub fn get_printing_constant_definitions(&mut self) -> Vec<DefinitionId> {
        let mut entries = vec![];
        for context in &self.contexts {
            entries.extend(context.definitions.values().copied());
        }
        let mut printing = vec![];
        for entry in entries {
            let id = match entry {
                DefinitionEntry::Operator(definition, context, module) if definition.params.is_empty() => {
                    self.compile_definition(definition, context, module)
                }
                DefinitionEntry::Function(definition, context, module) => {
                    let id = self.compile_function_definition(definition, context, module);
                    if is_self_referencing(definition) {
                        continue;
                    }
                    id
                }
                _ => continue,
            };
            let slot = &self.definitions[id];
            if slot.taint == Taint::Printing && slot.level == Some(Level::Constant) && !printing.contains(&id) {
                printing.push(id);
            }
        }
        printing
    }

    pub fn get_enabled_variables(&self) -> Vec<&'static str> {
        self.enabled_variables.clone()
    }

    fn get_enabled_mode(&self, context: ContextId) -> Option<bool> {
        self.enabled_modes.iter().rev().find(|entry| entry.0 == context).map(|entry| entry.1)
    }

    fn with_enabled_mode<T>(&mut self, context: ContextId, compile: impl FnOnce(&mut Self) -> T) -> T {
        let saved_count = self.enabled_modes.len();
        let mut cursor = self.contexts[context].parent.map(|_| context);
        while let Some(instance) = cursor {
            if self.get_enabled_mode(instance).is_none() {
                self.enabled_modes.push((instance, false));
            }
            cursor = self.contexts[instance].parent.filter(|parent| self.contexts[*parent].parent.is_some());
        }
        let result = compile(self);
        self.enabled_modes.truncate(saved_count);
        result
    }

    fn is_variable_in(&self, context: ContextId, name: &str) -> bool {
        if self.contexts[context].definitions.contains_key(name) {
            return false;
        }
        match self.contexts[context].parent {
            None => self.variable_index.contains_key(name),
            Some(_) => self.contexts[context].variables.contains(&name),
        }
    }

    fn is_substituted_variable(&self, context: ContextId, name: &str, substitute: SubstituteEntry) -> bool {
        if !self.contexts[context].variables.contains(&name) {
            return false;
        }
        let (is_same_name, parent) = match substitute {
            SubstituteEntry::SameName(parent) => (true, parent),
            SubstituteEntry::Expression(expression, parent, _) => {
                (matches!(&expression.kind, ExpressionKind::Identifier { name: target, .. } if *target == name), parent)
            }
        };
        !(is_same_name && self.is_variable_in(parent, name))
    }

    fn get_enabled_slot(&mut self, name: &'static str) -> usize {
        let position = match self.enabled_variables.iter().position(|entry| *entry == name) {
            Some(position) => position,
            None => {
                self.enabled_variables.push(name);
                self.enabled_variables.len() - 1
            }
        };
        self.variable_index.len() + position
    }

    pub fn finish(self) -> Vec<CompiledDefinition> {
        self.definitions
            .into_iter()
            .map(|slot| CompiledDefinition {
                name: slot.name,
                module: slot.module,
                arities: slot.arities,
                body: slot.body.expect("a compiled definition"),
                level: slot.level.unwrap_or(Level::Constant),
                is_function: slot.is_function,
                taint: slot.taint,
                is_substituted: slot.is_substituted,
                constant: OnceCell::new(),
                state_value: [RefCell::new(StateCache::Empty), RefCell::new(StateCache::Empty)],
            })
            .collect()
    }

    fn compile_definition(
        &mut self,
        definition: &'static OperatorDefinition<'static>,
        context: ContextId,
        module: &'static str,
    ) -> DefinitionId {
        let key = (definition as *const OperatorDefinition<'static> as usize, context, self.enabled_modes.clone().into_boxed_slice());
        if let Some(id) = self.definition_ids.get(&key) {
            return *id;
        }
        let id = self.definitions.len();
        self.definitions.push(DefinitionSlot {
            name: definition.name,
            module,
            arities: definition.params.iter().map(|param| param.arity).collect(),
            body: None,
            level: None,
            is_function: false,
            taint: Taint::Pure,
            root: id,
            is_substituted: self.contexts[context].is_substituted,
        });
        self.definition_ids.insert(key, id);
        self.open_definitions.push(id);
        let saved_lowlink = std::mem::replace(&mut self.lowlink, id);
        let saved_module = std::mem::replace(&mut self.current_module, module);
        let (body, taint) = self.with_empty_locals(|compiler| {
            for param in &definition.params {
                let kind = if param.arity > 0 { LocalKind::Operator(vec![0; param.arity].into()) } else { LocalKind::Thunk };
                compiler.locals.push(LocalEntry { name: param.name, kind, level: Level::Constant });
            }
            let body = compiler.compile_expression(&definition.body, context);
            (body, compiler.taint)
        });
        self.current_module = saved_module;
        self.definitions[id].level = Some(body.level);
        let is_overridden = JAVA_OVERRIDES.iter().any(|entry| entry.0 == module && entry.1.contains(&definition.name));
        let body = if is_overridden {
            Node {
                kind: NodeKind::Fail(unsupported(&format!("TLC's Java override of {module}!{}", definition.name))),
                level: body.level,
                location: body.location,
                module: body.module,
            }
        } else {
            body
        };
        self.definitions[id].body = Some(leak(body));
        self.definitions[id].taint = taint;
        let lowlink = std::mem::replace(&mut self.lowlink, saved_lowlink);
        self.close_definition(id, lowlink);
        id
    }

    fn compile_function_definition(
        &mut self,
        definition: &'static FunctionDefinition<'static>,
        context: ContextId,
        module: &'static str,
    ) -> DefinitionId {
        let key = (definition as *const FunctionDefinition<'static> as usize, context, self.enabled_modes.clone().into_boxed_slice());
        if let Some(id) = self.definition_ids.get(&key) {
            return *id;
        }
        let id = self.definitions.len();
        self.definitions.push(DefinitionSlot {
            name: definition.name,
            module,
            arities: Box::new([]),
            body: None,
            level: None,
            is_function: true,
            taint: Taint::Pure,
            root: id,
            is_substituted: self.contexts[context].is_substituted,
        });
        self.definition_ids.insert(key, id);
        self.open_definitions.push(id);
        let saved_lowlink = std::mem::replace(&mut self.lowlink, id);
        let saved_module = std::mem::replace(&mut self.current_module, module);
        let (body, taint) = self.with_empty_locals(|compiler| {
            compiler.function_names.push(definition.name);
            let body = compiler.compile_function_construction(&definition.bounds, &definition.body, context, definition.location);
            (body, compiler.taint)
        });
        self.current_module = saved_module;
        self.definitions[id].level = Some(body.level);
        self.definitions[id].body = Some(leak(body));
        self.definitions[id].taint = taint;
        let lowlink = std::mem::replace(&mut self.lowlink, saved_lowlink);
        self.close_definition(id, lowlink);
        id
    }

    fn note_definition(&mut self, id: DefinitionId) {
        let slot = &self.definitions[id];
        let taint = if slot.body.is_none() { Taint::Cyclic } else { slot.taint };
        self.lowlink = self.lowlink.min(slot.root);
        self.taint = self.taint.max(taint);
    }

    fn close_definition(&mut self, id: DefinitionId, lowlink: DefinitionId) {
        if lowlink < id {
            self.definitions[id].root = lowlink;
            return;
        }
        let position = self.open_definitions.iter().rposition(|open| *open == id).expect("an open definition");
        let members = self.open_definitions.split_off(position);
        let is_pure = members.iter().all(|member| self.definitions[*member].taint <= Taint::Cyclic && self.definitions[*member].level == Some(Level::Constant));
        let resolved = if is_pure { Taint::PureRecursive } else { Taint::Recursive };
        for member in members {
            let slot = &mut self.definitions[member];
            slot.root = DefinitionId::MAX;
            if slot.taint == Taint::Cyclic {
                slot.taint = resolved;
            }
        }
    }

    fn find_local(&mut self, name: &str) -> Option<(usize, LocalKind, Level)> {
        let (index, entry) = self.locals.iter().rev().enumerate().find(|(_, entry)| entry.name == name)?;
        let found = (index, entry.kind.clone(), entry.level);
        self.min_reference = self.min_reference.min(self.locals.len() - 1 - index);
        Some(found)
    }

    fn create_node(kind: NodeKind, level: Level, location: Location) -> Node {
        Node { kind, level, location, module: NO_MODULE }
    }

    fn fail(error: CheckError, location: Location) -> Node {
        Node { kind: NodeKind::Fail(error), level: Level::Constant, location, module: NO_MODULE }
    }

    fn get_module_index(&mut self) -> u16 {
        match self.module_names.iter().position(|name| *name == self.current_module) {
            Some(index) => index as u16,
            None => {
                self.module_names.push(self.current_module);
                (self.module_names.len() - 1) as u16
            }
        }
    }

    pub fn get_module_names(&self) -> Vec<&'static str> {
        self.module_names.clone()
    }

    fn with_empty_locals<T>(&mut self, compile: impl FnOnce(&mut Self) -> T) -> T {
        let saved = std::mem::take(&mut self.locals);
        let saved_reference = std::mem::replace(&mut self.min_reference, usize::MAX);
        let saved_taint = std::mem::replace(&mut self.taint, Taint::Pure);
        let saved_names = std::mem::take(&mut self.function_names);
        let result = compile(self);
        self.function_names = saved_names;
        self.locals = saved;
        self.min_reference = saved_reference;
        self.taint = self.taint.max(saved_taint);
        result
    }

    fn compile_identifier(&mut self, name: &'static str, context: ContextId, location: Location) -> Node {
        if let Some((index, _, level)) = self.find_local(name) {
            return Self::create_node(NodeKind::Local(index), level, location);
        }
        if self.is_overridden_definition(name, context) {
            if let Some(value) = self.constants.get(name) {
                return Self::create_node(NodeKind::Value(value.clone()), Level::Constant, location);
            }
            let target: &'static str = Box::leak(self.constant_substitutions[name].clone().into_boxed_str());
            return self.with_empty_locals(|compiler| compiler.compile_identifier(target, 0, location));
        }
        let scope = match self.get_definition(context, name) {
            Some(DefinitionEntry::Operator(_, _, module) | DefinitionEntry::Function(_, _, module)) => module,
            _ => self.current_module,
        };
        let scoped_key = (scope.to_string(), get_member_name(name).to_string());
        if let Some(value) = self.scoped_constants.get(&scoped_key) {
            return Self::create_node(NodeKind::Value(value.clone()), Level::Constant, location);
        }
        if let Some(target) = self.scoped_substitutions.get(&scoped_key).cloned() {
            let target: &'static str = Box::leak(target.into_boxed_str());
            return self.with_empty_locals(|compiler| compiler.compile_identifier(target, 0, location));
        }
        if let Some(entry) = self.get_definition(context, name) {
            return match entry {
                DefinitionEntry::Operator(definition, definition_context, module) => {
                    if module == "Bags" && definition.name == "EmptyBag" {
                        return Self::create_node(NodeKind::Value(create_empty_bag()), Level::Constant, location);
                    }
                    if !definition.params.is_empty() {
                        return Self::fail(
                            unsupported(&format!("a reference to the operator {} without arguments", definition.name)),
                            location,
                        );
                    }
                    let id = self.compile_definition(definition, definition_context, module);
                    self.note_definition(id);
                    Self::create_node(NodeKind::Definition(id), self.get_definition_level(id), location)
                }
                DefinitionEntry::Function(definition, definition_context, module) => {
                    let id = self.compile_function_definition(definition, definition_context, module);
                    self.note_definition(id);
                    Self::create_node(NodeKind::Definition(id), self.get_definition_level(id), location)
                }
                DefinitionEntry::Instance(_) => Self::fail(unsupported("an instance used as a value"), location),
            };
        }
        if let Some(substitute) = self.contexts[context].substitutes.get(name).copied() {
            // TLC's Tool#enabled binds an instance's primed variable by name, so inside ENABLED it gets a slot instead of its substitution.
            let enabled_mode = self.get_enabled_mode(context).filter(|_| self.is_substituted_variable(context, name, substitute));
            if enabled_mode == Some(true) {
                let slot = self.get_enabled_slot(name);
                return Self::create_node(NodeKind::Variable(slot), Level::State, location);
            }
            let substitution = match substitute {
                SubstituteEntry::Expression(expression, parent, module) => {
                    let saved_module = std::mem::replace(&mut self.current_module, module);
                    let compiled = self.with_empty_locals(|compiler| compiler.compile_expression(expression, parent));
                    self.current_module = saved_module;
                    compiled
                }
                SubstituteEntry::SameName(parent) => {
                    self.with_empty_locals(|compiler| compiler.compile_identifier(name, parent, location))
                }
            };
            if enabled_mode.is_none() {
                return substitution;
            }
            let slot = self.get_enabled_slot(name);
            return Self::create_node(NodeKind::EnabledVariable { slot, substitution: Box::new(substitution) }, Level::State, location);
        }
        if let Some(index) = self.variable_index.get(name) {
            return Self::create_node(NodeKind::Variable(*index), Level::State, location);
        }
        if let Some(value) = self.constants.get(name) {
            return Self::create_node(NodeKind::Value(value.clone()), Level::Constant, location);
        }
        if let Some(target) = self.constant_substitutions.get(name).cloned() {
            let target: &'static str = Box::leak(target.into_boxed_str());
            let node = self.with_empty_locals(|compiler| compiler.compile_identifier(target, 0, location));
            if node.level > Level::Constant {
                return Self::fail(unsupported("TLC's error for substituting a constant with a non-constant definition"), location);
            }
            return node;
        }
        let value = match name {
            "TRUE" => Value::Bool(true),
            "FALSE" => Value::Bool(false),
            "BOOLEAN" => self.interner.create_boolean_set(),
            "Nat" => create_lazy(LazyKind::Infinite(InfiniteSet::Nat)),
            "Int" => create_lazy(LazyKind::Infinite(InfiniteSet::Int)),
            "STRING" => create_lazy(LazyKind::Infinite(InfiniteSet::String)),
            "Any" => create_lazy(LazyKind::Infinite(InfiniteSet::Any)),
            _ => return Self::fail(unsupported(&format!("the identifier {name}")), location),
        };
        Self::create_node(NodeKind::Value(value), Level::Constant, location)
    }

    fn resolve_global_callee(&mut self, name: &str, context: ContextId) -> Option<(Callee, Rc<[usize]>, Level)> {
        if let Some(entry) = self.get_definition(context, name) {
            return match entry {
                DefinitionEntry::Operator(definition, definition_context, module) => {
                    let id = self.compile_definition(definition, definition_context, module);
                    self.note_definition(id);
                    let arities: Rc<[usize]> = definition.params.iter().map(|param| param.arity).collect();
                    Some((Callee::Definition(id), arities, self.get_definition_level(id)))
                }
                _ => None,
            };
        }
        if let Some(substitute) = self.contexts[context].substitutes.get(name).copied() {
            return match substitute {
                SubstituteEntry::SameName(parent) => self.resolve_global_callee(name, parent),
                SubstituteEntry::Expression(expression, parent, _) => match &expression.kind {
                    ExpressionKind::Identifier { name: target, .. } => self.resolve_global_callee(target, parent),
                    _ => None,
                },
            };
        }
        if context == 0 && !self.variable_index.contains_key(name) && !self.constants.contains_key(name) {
            if let Some(target) = self.constant_substitutions.get(name).cloned() {
                if let Some(DefinitionEntry::Operator(definition, definition_context, module)) = self.get_definition(0, &target) {
                    let id = self.compile_definition(definition, definition_context, module);
                    self.note_definition(id);
                    let arities: Rc<[usize]> = definition.params.iter().map(|param| param.arity).collect();
                    return Some((Callee::Definition(id), arities, self.get_definition_level(id)));
                }
            }
        }
        None
    }

    fn compile_apply(
        &mut self,
        operator: &'static str,
        args: &'static [Expression<'static>],
        context: ContextId,
        location: Location,
    ) -> Node {
        let callee = match self.find_local(operator) {
            Some((index, kind, level)) => match kind {
                LocalKind::Operator(arities) | LocalKind::LetOperator(arities) => Some((Callee::Local(index), arities, level)),
                _ => {
                    return Self::fail(unsupported("applying a function definition, instance or value as an operator"), location)
                }
            },
            None => {
                let (operator, lookup_context) =
                    if self.constant_substitutions.contains_key(operator) && self.is_overridden_definition(operator, context) {
                        (&*Box::leak(self.constant_substitutions[operator].clone().into_boxed_str()), 0)
                    } else {
                        (operator, context)
                    };
                if self
                    .get_definition(lookup_context, operator)
                    .is_some_and(|entry| !matches!(entry, DefinitionEntry::Operator(..)))
                {
                    return Self::fail(unsupported("applying a function definition, instance or value as an operator"), location);
                }
                match self.resolve_global_callee(operator, lookup_context) {
                    None if operator == "~>" && args.len() == 2 => {
                        let operands = [self.compile_expression(&args[0], context), self.compile_expression(&args[1], context)];
                        return Self::create_node(NodeKind::LeadsTo(Box::new(operands)), Level::Temporal, location);
                    }
                    None if operator == "\\cdot" && args.len() == 2 => {
                        let operands = [self.compile_expression(&args[0], context), self.compile_expression(&args[1], context)];
                        let level = get_max_level(operands.iter()).max(Level::Action);
                        return Self::create_node(NodeKind::Composition(Box::new(operands)), level, location);
                    }
                    None => {
                        let Some(builtin) = get_builtin(operator, args.len()) else {
                            return Self::fail(unsupported(&format!("the operator {operator} with {} arguments", args.len())), location);
                        };
                        return self.compile_builtin(builtin, args, context, location);
                    }
                    Some((Callee::Definition(id), ..))
                        if self.definitions[id].module == "Json"
                            && JSON_FILES.iter().any(|entry| entry.0 == self.definitions[id].name && entry.1 == args.len()) =>
                    {
                        let builtin = JSON_FILES.iter().find(|entry| entry.0 == self.definitions[id].name).map_or(Builtin::JsonDeserialize, |entry| entry.2);
                        return self.compile_builtin(builtin, args, context, location);
                    }
                    Some((Callee::Definition(id), ..))
                        if self.definitions[id].module == "Bags" && BAGS_BUILTINS.iter().any(|entry| entry.0 == self.definitions[id].name) =>
                    {
                        let builtin = BAGS_BUILTINS.iter().find(|entry| entry.0 == self.definitions[id].name).map_or(Builtin::SetToBag, |entry| entry.1);
                        return self.compile_builtin(builtin, args, context, location);
                    }
                    Some((Callee::Definition(id), ..))
                        if self.definitions[id].module == "TransitiveClosure" && self.definitions[id].name == "Warshall" && args.len() == 1 =>
                    {
                        return self.compile_builtin(Builtin::Warshall, args, context, location);
                    }
                    Some((Callee::Definition(id), ..))
                        if self.definitions[id].module == "Json"
                            && JSON_OUTPUTS.iter().any(|entry| entry.0 == self.definitions[id].name)
                            && args.len() == 1 =>
                    {
                        let builtin = JSON_OUTPUTS.iter().find(|entry| entry.0 == self.definitions[id].name).map_or(Builtin::ToJson, |entry| entry.1);
                        return self.compile_builtin(builtin, args, context, location);
                    }
                    Some((Callee::Definition(id), _, callee_level))
                        if self.definitions[id].module == "IOUtils" && self.definitions[id].name == "Serialize" && args.len() == 3 =>
                    {
                        let options = self.compile_expression(&args[2], context);
                        let compiled: Vec<Node> = args.iter().map(|argument| self.compile_expression(argument, context)).collect();
                        let level = callee_level.max(get_max_level(&compiled));
                        let replaced = Self::create_node(NodeKind::Call { callee: Callee::Definition(id), args: compiled.into(), inlined: OnceCell::new() }, level, location);
                        let level = level.max(options.level);
                        return Self::create_node(NodeKind::Builtin { builtin: Builtin::TextSerialize, args: vec![options, replaced].into() }, level, location);
                    }
                    callee => callee,
                }
            }
        };
        if let Some((callee, arities, callee_level)) = callee {
            if arities.len() != args.len() {
                return Self::fail(tlc_error("TLC's error for an operator applied to the wrong number of arguments"), location);
            }
            let compiled: Vec<Node> = arities
                .iter()
                .zip(args)
                .map(|(arity, argument)| {
                    if *arity > 0 {
                        self.compile_operator_argument(argument, *arity, context)
                    } else {
                        self.compile_expression(argument, context)
                    }
                })
                .collect();
            let level = callee_level.max(get_max_level(&compiled));
            let inlined = match callee {
                Callee::Local(index) if !matches!(self.locals[self.locals.len() - 1 - index].kind, LocalKind::LetOperator(_)) => OnceCell::from(None),
                _ => OnceCell::new(),
            };
            return Self::create_node(NodeKind::Call { callee, args: compiled.into(), inlined }, level, location);
        }
        unreachable!("a global operator resolves to a definition or a builtin")
    }

    fn compile_builtin(&mut self, builtin: Builtin, args: &'static [Expression<'static>], context: ContextId, location: Location) -> Node {
        let mut right_taint = Taint::Pure;
        let compiled: Vec<Node> = args
            .iter()
            .enumerate()
            .map(|(index, argument)| match (builtin, index) {
                (Builtin::SelectSeq, 1) => self.compile_operator_argument(argument, 1, context),
                (Builtin::SortSeq, 1) => self.compile_operator_argument(argument, 2, context),
                (Builtin::BagOfAll, 0) => self.compile_operator_argument(argument, 1, context),
                (Builtin::Equal, 1) => {
                    let saved_taint = std::mem::replace(&mut self.taint, Taint::Pure);
                    let node = self.compile_expression(argument, context);
                    right_taint = self.taint;
                    self.taint = self.taint.max(saved_taint);
                    node
                }
                _ => self.compile_expression(argument, context),
            })
            .collect();
        let level = get_max_level(&compiled);
        let builtin = match (builtin, &compiled[..]) {
            (Builtin::Equal, [Node { kind: NodeKind::Definition(id), .. }, right])
                if self.definitions[*id].is_function
                    && (right_taint <= Taint::PureRecursive || matches!(right.kind, NodeKind::Definition(other) if other == *id)) =>
            {
                Builtin::ConvertedEqual
            }
            _ => builtin,
        };
        match builtin {
            Builtin::Print | Builtin::PrintT | Builtin::JsonSerialize | Builtin::NdJsonSerialize => self.taint = Taint::Printing,
            Builtin::TlcGet | Builtin::TlcSet | Builtin::TlcGetOrDefault => self.taint = self.taint.max(Taint::Impure),
            Builtin::JsonDeserialize | Builtin::NdJsonDeserialize => self.taint = self.taint.max(Taint::Reading),
            _ => {}
        }
        Self::create_node(NodeKind::Builtin { builtin, args: compiled.into() }, level, location)
    }

    fn compile_operator_argument(&mut self, argument: &'static Expression<'static>, arity: usize, context: ContextId) -> Node {
        let location = argument.location;
        match &argument.kind {
            ExpressionKind::Lambda { params, body, .. } => {
                for param in params {
                    self.locals.push(LocalEntry { name: param, kind: LocalKind::Thunk, level: Level::Constant });
                }
                let body = self.compile_expression(body, context);
                self.locals.truncate(self.locals.len() - params.len());
                let level = body.level;
                Self::create_node(NodeKind::Lambda { arity: params.len(), body: Box::new(body) }, level, location)
            }
            ExpressionKind::Identifier { name, .. } => {
                let name: &'static str = name;
                if let Some((index, LocalKind::Operator(_) | LocalKind::LetOperator(_), level)) = self.find_local(name) {
                    return Self::create_node(NodeKind::OperatorReference(Callee::Local(index)), level, location);
                }
                self.compile_definition_reference(name, arity, context, location)
            }
            ExpressionKind::OperatorReference { operator, .. } => self.compile_definition_reference(operator, arity, context, location),
            _ => Self::fail(unsupported("this operator argument"), location),
        }
    }

    fn compile_definition_reference(&mut self, name: &'static str, arity: usize, context: ContextId, location: Location) -> Node {
        match self.get_definition(context, name) {
            Some(DefinitionEntry::Operator(definition, definition_context, module)) if definition.params.len() == arity => {
                let id = self.compile_definition(definition, definition_context, module);
                self.note_definition(id);
                Self::create_node(NodeKind::OperatorReference(Callee::Definition(id)), self.get_definition_level(id), location)
            }
            None => match get_builtin(name, arity).filter(|builtin| !OPERATOR_ARGUMENT_REFUSALS.contains(builtin)) {
                Some(builtin) => {
                    let args: Vec<Node> = (0..arity).rev().map(|index| Self::create_node(NodeKind::Local(index), Level::Constant, location)).collect();
                    let body = Self::create_node(NodeKind::Builtin { builtin, args: args.into() }, Level::Constant, location);
                    Self::create_node(NodeKind::Lambda { arity, body: Box::new(body) }, Level::Constant, location)
                }
                None => Self::fail(unsupported(&format!("the operator argument {name}")), location),
            },
            _ => Self::fail(unsupported(&format!("the operator argument {name}")), location),
        }
    }

    fn compile_bounds(&mut self, bounds: &'static [Bound<'static>], context: ContextId) -> (Box<[CompiledBound]>, usize) {
        let compiled: Vec<CompiledBound> = bounds
            .iter()
            .map(|bound| CompiledBound {
                pattern: get_pattern(&bound.pattern).0,
                set: self.compile_expression(&bound.set, context),
                shares_set: bound.shares_set,
                name: match &bound.pattern {
                    BoundPattern::Name { name, .. } => name,
                    BoundPattern::Tuple { .. } => "",
                },
            })
            .collect();
        let mut count = 0;
        for bound in bounds.iter().rev() {
            for name in get_pattern(&bound.pattern).1 {
                self.locals.push(LocalEntry { name, kind: LocalKind::Value, level: Level::Constant });
                count += 1;
            }
        }
        (compiled.into(), count)
    }

    fn compile_function_construction(
        &mut self,
        bounds: &'static [Bound<'static>],
        body: &'static Expression<'static>,
        context: ContextId,
        location: Location,
    ) -> Node {
        let is_recursive = self.function_names.iter().any(|name| is_referenced(body, name));
        let (compiled, count) = self.compile_bounds(bounds, context);
        let body = self.compile_expression(body, context);
        self.locals.truncate(self.locals.len() - count);
        let level = get_bounds_level(&compiled).max(body.level);
        Self::create_node(NodeKind::FunctionConstruction { bounds: compiled, body: Box::new(body), is_recursive }, level, location)
    }

    fn compile_list(&mut self, expressions: &'static [Expression<'static>], context: ContextId) -> Box<[Node]> {
        expressions.iter().map(|expression| self.compile_expression(expression, context)).collect()
    }

    fn compile_argument(&mut self, args: &'static [Expression<'static>], context: ContextId, location: Location) -> Node {
        if args.len() == 1 {
            return self.compile_expression(&args[0], context);
        }
        let elements = self.compile_list(args, context);
        let level = get_max_level(elements.iter());
        Self::create_node(NodeKind::Tuple(elements), level, location)
    }

    pub fn compile_expression(&mut self, expression: &'static Expression<'static>, context: ContextId) -> Node {
        let base = self.locals.len();
        let saved_reference = std::mem::replace(&mut self.min_reference, usize::MAX);
        let saved_taint = std::mem::replace(&mut self.taint, Taint::Pure);
        let mut node = self.compile_expression_kind(expression, context);
        if node.module == NO_MODULE {
            node.module = self.get_module_index();
        }
        let is_closed = self.min_reference >= base && self.taint == Taint::Pure;
        self.min_reference = self.min_reference.min(saved_reference);
        self.taint = self.taint.max(saved_taint);
        if !is_closed || !is_hoistable(&node.kind) {
            return node;
        }
        let level = node.level;
        let location = node.location;
        let module = node.module;
        let kind = match level {
            Level::Constant => NodeKind::Hoisted { node: Box::new(node), value: [OnceCell::new(), OnceCell::new()] },
            Level::State if !matches!(node.kind, NodeKind::FunctionConstruction { .. }) => {
                NodeKind::StateHoisted { node: Box::new(node), value: RefCell::new(StateCache::Empty) }
            }
            _ => return node,
        };
        Node { kind, level, location, module }
    }

    fn compile_expression_kind(&mut self, expression: &'static Expression<'static>, context: ContextId) -> Node {
        let location = expression.location;
        match &expression.kind {
            ExpressionKind::Number { text, .. } => match text.parse::<i64>() {
                Ok(number) if is_tlc_integer(number) => Self::create_node(NodeKind::Literal(Value::Int(number as i32)), Level::Constant, location),
                Ok(_) => Self::fail(unsupported("TLC's integer overflow error"), location),
                Err(_) => Self::fail(unsupported(&format!("the number {text}")), location),
            },
            ExpressionKind::String { value } => {
                Self::create_node(NodeKind::Literal(self.interner.create_string(value)), Level::Constant, location)
            }
            ExpressionKind::Identifier { name, .. } => self.compile_identifier(name, context, location),
            ExpressionKind::Apply { operator, args, .. } => self.compile_apply(operator, args, context, location),
            ExpressionKind::Junction { junction, operands, prefix_ends, .. } => {
                let operands = self.compile_list(operands, context);
                let level = get_max_level(operands.iter());
                let prefix_ends = prefix_ends.as_deref().unwrap_or_default().into();
                Self::create_node(NodeKind::Junction { is_and: *junction == Junction::And, operands, prefix_ends }, level, location)
            }
            ExpressionKind::Prime(inner) => {
                let inner = if self.enabled_modes.is_empty() {
                    self.compile_expression(inner, context)
                } else {
                    let saved_modes = self.enabled_modes.clone();
                    for mode in &mut self.enabled_modes {
                        mode.1 = true;
                    }
                    let inner = self.compile_expression(inner, context);
                    self.enabled_modes = saved_modes;
                    inner
                };
                let level = inner.level.max(Level::Action);
                Self::create_node(NodeKind::Prime(Box::new(inner)), level, location)
            }
            ExpressionKind::Unchanged(inner) => {
                let inner = self.compile_expression(inner, context);
                let level = inner.level.max(Level::Action);
                Self::create_node(NodeKind::Unchanged(Box::new(inner)), level, location)
            }
            ExpressionKind::Enabled(inner) => {
                let inner = self.with_enabled_mode(context, |compiler| compiler.compile_expression(inner, context));
                Self::create_node(NodeKind::Enabled(Box::new(inner)), Level::State, location)
            }
            ExpressionKind::Always(inner) => {
                let inner = self.compile_expression(inner, context);
                Self::create_node(NodeKind::Always(Box::new(inner)), Level::Temporal, location)
            }
            ExpressionKind::Eventually(inner) => {
                let inner = self.compile_expression(inner, context);
                Self::create_node(NodeKind::Eventually(Box::new(inner)), Level::Temporal, location)
            }
            ExpressionKind::Fairness { is_strong, subscript: subscript_expression, action: action_expression } => {
                let action = self.compile_expression(action_expression, context);
                let subscript = self.compile_expression(subscript_expression, context);
                let step_location = action.location;
                let step = Self::create_node(
                    NodeKind::Action { is_angle: true, action: Box::new(action), subscript: Box::new(subscript) },
                    Level::Action,
                    step_location,
                );
                let enabled = self.contexts[context].parent.map(|_| {
                    let (enabled_action, enabled_subscript) = self.with_enabled_mode(context, |compiler| {
                        (compiler.compile_expression(action_expression, context), compiler.compile_expression(subscript_expression, context))
                    });
                    Box::new(Self::create_node(
                        NodeKind::Action { is_angle: true, action: Box::new(enabled_action), subscript: Box::new(enabled_subscript) },
                        Level::Action,
                        step_location,
                    ))
                });
                Self::create_node(NodeKind::Fairness { is_strong: *is_strong, step: Box::new(step), enabled }, Level::Temporal, location)
            }
            ExpressionKind::UnboundedQuantifier { is_temporal: true, .. } => {
                Self::create_node(NodeKind::Temporal, Level::Temporal, location)
            }
            ExpressionKind::Action { is_angle, action, subscript } => {
                let action = self.compile_expression(action, context);
                let subscript = self.compile_expression(subscript, context);
                Self::create_node(
                    NodeKind::Action { is_angle: *is_angle, action: Box::new(action), subscript: Box::new(subscript) },
                    Level::Action,
                    location,
                )
            }
            ExpressionKind::If { condition, consequent, alternative } => {
                let nodes = [
                    self.compile_expression(condition, context),
                    self.compile_expression(consequent, context),
                    self.compile_expression(alternative, context),
                ];
                let level = get_max_level(nodes.iter());
                Self::create_node(NodeKind::If(Box::new(nodes)), level, location)
            }
            ExpressionKind::Case { arms, other, .. } => {
                let arms: Box<[(Node, Node)]> = arms
                    .iter()
                    .map(|arm| (self.compile_expression(&arm.condition, context), self.compile_expression(&arm.body, context)))
                    .collect();
                let other = other.as_ref().map(|other| Box::new(self.compile_expression(other, context)));
                let mut level = other.as_ref().map_or(Level::Constant, |other| other.level);
                for arm in arms.iter() {
                    level = level.max(arm.0.level).max(arm.1.level);
                }
                Self::create_node(NodeKind::Case { arms, other }, level, location)
            }
            ExpressionKind::Let { definitions, instances, recursive, body } => {
                let instances = instances.as_deref().unwrap_or(&[]);
                let is_declared = |instance: &Instance| {
                    self.modules.get(instance.module).is_none_or(|module| !module.constants.is_empty() || !module.variables.is_empty())
                };
                if instances.iter().any(|instance| instance.name.is_none() || !instance.params.is_empty() || is_declared(instance)) {
                    return Self::fail(unsupported("LET instances of modules with declarations"), location);
                }
                let recursive: Vec<&str> = recursive.iter().flatten().map(|declaration| declaration.name).collect();
                if recursive.len() > 1 {
                    return Self::fail(unsupported("mutually recursive LET operators"), location);
                }
                let mut shadowed = vec![];
                for instance in instances {
                    let instance_id = match self.create_context(instance.module, FxHashMap::default()) {
                        Ok(instance_id) => instance_id,
                        Err(error) => return Self::fail(error, location),
                    };
                    self.contexts[instance_id].parent = Some(context);
                    let name = instance.name.unwrap_or_default();
                    shadowed.push((name, self.contexts[context].definitions.insert(name, DefinitionEntry::Instance(instance_id))));
                }
                let mut compiled = Vec::with_capacity(definitions.len());
                let mut level = Level::Constant;
                for definition in definitions {
                    let (compiled_definition, entry) = self.compile_let_definition(definition, context, &recursive);
                    level = level.max(entry.level);
                    compiled.push(compiled_definition);
                    self.locals.push(entry);
                }
                let body = self.compile_expression(body, context);
                self.locals.truncate(self.locals.len() - definitions.len());
                for (name, previous) in shadowed.into_iter().rev() {
                    match previous {
                        Some(entry) => self.contexts[context].definitions.insert(name, entry),
                        None => self.contexts[context].definitions.remove(name),
                    };
                }
                let level = level.max(body.level);
                Self::create_node(NodeKind::Let { definitions: compiled.into(), body: Box::new(body) }, level, location)
            }
            ExpressionKind::Quantified { quantifier, bounds, body } => {
                let (compiled, count) = self.compile_bounds(bounds, context);
                let body = self.compile_expression(body, context);
                self.locals.truncate(self.locals.len() - count);
                let level = get_bounds_level(&compiled).max(body.level);
                Self::create_node(
                    NodeKind::Quantified { is_exists: *quantifier == Quantifier::Exists, bounds: compiled, body: Box::new(body) },
                    level,
                    location,
                )
            }
            ExpressionKind::Choose { pattern, set: Some(set), body } => {
                let set = self.compile_expression(set, context);
                let (pattern, names) = get_pattern(pattern);
                for name in &names {
                    self.locals.push(LocalEntry { name, kind: LocalKind::Value, level: Level::Constant });
                }
                let body = self.compile_expression(body, context);
                self.locals.truncate(self.locals.len() - names.len());
                let level = set.level.max(body.level);
                Self::create_node(NodeKind::Choose { pattern, set: Box::new(set), body: Box::new(body) }, level, location)
            }
            ExpressionKind::SetEnumeration { elements } => {
                let elements = self.compile_list(elements, context);
                let level = get_max_level(elements.iter());
                Self::create_node(NodeKind::SetEnumeration(elements), level, location)
            }
            ExpressionKind::SetFilter { bound, predicate } => {
                let (mut compiled, count) = self.compile_bounds(std::slice::from_ref(bound.as_ref()), context);
                let saved_taint = std::mem::replace(&mut self.taint, Taint::Pure);
                let predicate = self.compile_expression(predicate, context);
                let is_effectful = self.taint >= Taint::Impure;
                self.taint = self.taint.max(saved_taint);
                self.locals.truncate(self.locals.len() - count);
                let level = get_bounds_level(&compiled).max(predicate.level);
                let bound = std::mem::take(&mut compiled).into_vec().pop().expect("a set filter bound");
                Self::create_node(NodeKind::SetFilter { bound: Box::new(bound), predicate: Box::new(predicate), is_effectful }, level, location)
            }
            ExpressionKind::SetMap { expression: mapped, bounds } => {
                let (compiled, count) = self.compile_bounds(bounds, context);
                let mapped = self.compile_expression(mapped, context);
                self.locals.truncate(self.locals.len() - count);
                let level = get_bounds_level(&compiled).max(mapped.level);
                Self::create_node(NodeKind::SetMap { bounds: compiled, mapped: Box::new(mapped) }, level, location)
            }
            ExpressionKind::Tuple { elements } => {
                let elements = self.compile_list(elements, context);
                let level = get_max_level(elements.iter());
                Self::create_node(NodeKind::Tuple(elements), level, location)
            }
            ExpressionKind::FunctionConstruction { bounds, body } => {
                self.compile_function_construction(bounds, body, context, location)
            }
            ExpressionKind::FunctionSet { domain, range } => {
                let nodes = [self.compile_expression(domain, context), self.compile_expression(range, context)];
                let level = get_max_level(nodes.iter());
                Self::create_node(NodeKind::FunctionSet(Box::new(nodes)), level, location)
            }
            ExpressionKind::Record { is_set, fields } => {
                let names: Vec<Rc<StringValue>> = fields.iter().map(|field| self.interner.create_string_value(field.name)).collect();
                let values: Box<[Node]> = fields.iter().map(|field| self.compile_expression(&field.value, context)).collect();
                let level = get_max_level(values.iter());
                if *is_set {
                    return Self::create_node(NodeKind::RecordSet { names: names.into(), values }, level, location);
                }
                let order = get_record_order(&names);
                let is_written = order.iter().enumerate().any(|(index, position)| index != *position)
                    || order.windows(2).any(|pair| names[pair[0]].text == names[pair[1]].text);
                let domain = Rc::new(order.iter().map(|index| Value::Str(names[*index].clone())).collect());
                Self::create_node(NodeKind::Record { domain, order: order.into(), values, is_written }, level, location)
            }
            ExpressionKind::Except { function, updates } => {
                let function = self.compile_expression(function, context);
                let mut level = function.level;
                let mut compiled = Vec::with_capacity(updates.len());
                for update in updates {
                    let path: Box<[ExceptStep]> = update
                        .path
                        .iter()
                        .map(|step| match step {
                            ExceptPathStep::Field { name } => ExceptStep::Field(self.interner.create_string(name)),
                            ExceptPathStep::Index { args, .. } => ExceptStep::Index(self.compile_argument(args, context, location)),
                        })
                        .collect();
                    for step in path.iter() {
                        if let ExceptStep::Index(node) = step {
                            level = level.max(node.level);
                        }
                    }
                    self.locals.push(LocalEntry { name: "@", kind: LocalKind::Value, level: Level::Constant });
                    let value = self.compile_expression(&update.value, context);
                    self.locals.pop();
                    level = level.max(value.level);
                    compiled.push(ExceptUpdate { path, value });
                }
                Self::create_node(
                    NodeKind::Except { function: Box::new(function), updates: compiled.into() },
                    level,
                    location,
                )
            }
            ExpressionKind::ExceptAt => match self.find_local("@") {
                Some((index, _, _)) => Self::create_node(NodeKind::Local(index), Level::Constant, location),
                None => Self::fail(unsupported("@ outside EXCEPT"), location),
            },
            ExpressionKind::FunctionApplication { function, args } => {
                let function = self.compile_expression(function, context);
                let argument = self.compile_argument(args, context, location);
                let level = function.level.max(argument.level);
                Self::create_node(
                    NodeKind::FunctionApplication { function: Box::new(function), argument: Box::new(argument) },
                    level,
                    location,
                )
            }
            ExpressionKind::FieldAccess { record, field } => {
                let record = self.compile_expression(record, context);
                let level = record.level;
                Self::create_node(
                    NodeKind::FieldAccess { record: Box::new(record), field: self.interner.create_string(field) },
                    level,
                    location,
                )
            }
            ExpressionKind::Product { factors } => {
                let factors = self.compile_list(factors, context);
                let level = get_max_level(factors.iter());
                Self::create_node(NodeKind::Product(factors), level, location)
            }
            ExpressionKind::Label { body, .. } => self.compile_expression(body, context),
            ExpressionKind::Subexpression { selectors, .. }
                if selectors.len() == 2
                    && matches!(selectors[1], Selector::Colon)
                    && matches!(&selectors[0], Selector::Name { name, args } if args.is_empty() && self.contexts[context].theorems.contains_key(&**name)) =>
            {
                let Selector::Name { name, .. } = &selectors[0] else {
                    return Self::fail(unsupported("a malformed theorem reference"), location);
                };
                let statement = self.contexts[context].theorems[&**name];
                self.compile_expression(statement, context)
            }
            ExpressionKind::Subexpression { selectors, .. } if selectors.len() == 2 => {
                let (Selector::Name { name, args }, Selector::Operand(operand)) = (&selectors[0], &selectors[1]) else {
                    return Self::fail(unsupported(&format!("evaluating the subexpression selector at line {}", location.line)), location);
                };
                let Some(DefinitionEntry::Operator(definition, definition_context, module)) = self.get_definition(context, name) else {
                    return Self::fail(unsupported("a subexpression of a name that is not a definition"), location);
                };
                let mut body = &definition.body;
                while let ExpressionKind::Label { body: labeled, .. } = &body.kind {
                    body = labeled;
                }
                let operands = match get_operands(body) {
                    Ok(Some(operands)) => operands,
                    Ok(None) => return Self::fail(unsupported("a subexpression of an expression without operands"), location),
                    Err(error) => return Self::fail(error, location),
                };
                let index = match operand {
                    Operand::Number(position) if *position >= 1.0 && *position as usize <= operands.len() => *position as usize,
                    Operand::Symbol("<<") if !operands.is_empty() => 1,
                    Operand::Symbol(">>") if operands.len() == 2 => 2,
                    _ => 0,
                };
                if !args.is_empty() || !definition.params.is_empty() || index == 0 {
                    return Self::fail(unsupported("this subexpression selector"), location);
                }
                if let ExpressionKind::Apply { operator, argument_counts, .. } = &body.kind {
                    let is_operator_argument = match self.get_definition(definition_context, operator) {
                        Some(DefinitionEntry::Operator(callee, ..)) => callee.params.get(index - 1).is_some_and(|param| param.arity > 0),
                        _ => false,
                    };
                    if argument_counts.is_some() || operator.contains('!') || is_operator_argument {
                        return Self::fail(unsupported("a subexpression of an instance or operator argument"), location);
                    }
                }
                let saved_module = std::mem::replace(&mut self.current_module, module);
                let node = self.with_empty_locals(|compiler| compiler.compile_expression(operands[index - 1], definition_context));
                self.current_module = saved_module;
                node
            }
            kind => {
                let description = format!("{kind:?}");
                let name = description.split([' ', '(', '{']).next().unwrap_or_default();
                Self::fail(unsupported(&format!("evaluating the {name} expression at line {}", location.line)), location)
            }
        }
    }

    fn compile_let_definition(
        &mut self,
        definition: &'static Definition<'static>,
        context: ContextId,
        recursive: &[&str],
    ) -> (LetDefinition, LocalEntry) {
        match definition {
            Definition::Operator(operator) if operator.params.is_empty() => {
                let saved_taint = std::mem::replace(&mut self.taint, Taint::Pure);
                let body = self.compile_expression(&operator.body, context);
                let is_impure = self.taint >= Taint::Impure;
                self.taint = self.taint.max(saved_taint);
                let level = body.level;
                (LetDefinition::Thunk { body, is_impure }, LocalEntry { name: operator.name, kind: LocalKind::Thunk, level })
            }
            Definition::Operator(operator) => {
                let arities: Rc<[usize]> = operator.params.iter().map(|param| param.arity).collect();
                let is_recursive = recursive.contains(&operator.name);
                if is_recursive {
                    self.locals.push(LocalEntry {
                        name: operator.name,
                        kind: LocalKind::Operator(arities.clone()),
                        level: Level::Constant,
                    });
                }
                for param in &operator.params {
                    let kind = if param.arity > 0 { LocalKind::Operator(vec![0; param.arity].into()) } else { LocalKind::Thunk };
                    self.locals.push(LocalEntry { name: param.name, kind, level: Level::Constant });
                }
                let body = self.compile_expression(&operator.body, context);
                self.locals.truncate(self.locals.len() - operator.params.len() - usize::from(is_recursive));
                let level = body.level;
                (
                    LetDefinition::Operator { name: operator.name, arity: operator.params.len(), body, is_recursive },
                    LocalEntry { name: operator.name, kind: LocalKind::LetOperator(arities), level },
                )
            }
            Definition::Function(function) => {
                self.locals.push(LocalEntry { name: function.name, kind: LocalKind::Function, level: Level::Constant });
                self.function_names.push(function.name);
                let saved_taint = std::mem::replace(&mut self.taint, Taint::Pure);
                let node = self.compile_function_construction(&function.bounds, &function.body, context, function.location);
                let is_impure = self.taint >= Taint::Impure;
                self.taint = self.taint.max(saved_taint);
                self.function_names.pop();
                self.locals.pop();
                let level = node.level;
                (LetDefinition::Function { node, is_impure }, LocalEntry { name: function.name, kind: LocalKind::Function, level })
            }
        }
    }
}
