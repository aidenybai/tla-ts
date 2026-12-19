use std::borrow::Cow;
use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::rc::Rc;

use crate::ast::Point;

use super::bags;
use super::compile::{
    copy_inlined, is_simple_argument, Builtin, Callee, CompiledBound, CompiledDefinition, DefinitionId, ExceptStep, ExceptUpdate, LetDefinition,
    Level, Node, NodeKind, Pattern, StateCache, Substitution, Taint,
};
use super::errors::{eval_exception, evaluation_error, tlc_error, unsupported, value_error, CheckError, CheckErrorKind, CheckResult, Frame};
use super::failure::get_eval_exception_code;
use super::fingerprint::set_fingerprint_polynomial;
use super::format_location;
use super::fx_hash::FxHashMap;
use super::json::{self, to_json, to_json_array, to_json_object};
use super::messages::{format_nested_message, get_coded_message, MessagePrinter, CODE_EXCEPT_APPLIED_TO_UNKNOWN_FIELD, CODE_JAVA_OVERRIDE, LEVEL_WARNING};
use super::tlc_order::OrderedModule;
use super::pretty_print::pretty_print;
use super::successors::Runner;
use super::value::{
    apply_function, apply_function_like_tlc, apply_function_ref, check_printable, get_argument_list_error, collect_member_predicates, collect_ordered_predicates, contains_effectful, has_set_filter, is_effectful, create_enumerated_set, create_function, format_value, get_cardinality, get_domain, get_java_class_name, get_kind_string, get_message_text, get_value_error,
    find_except_index, get_interval_size, get_operation_elements, DEFAULT_SET_BOUND, get_sequence, get_sequence_elements, is_element_of, is_equal_like_tlc, is_finite_set, is_overridden_set, is_set_value, is_tlc_enumerable, is_tlc_integer,
    set_function_value, to_finite_set, values_equal, search_like_tlc, create_tuple, get_value_key, create_lazy, get_lambda_conversion_error, get_unnormalized, check_printed_unnormalized, contains_unnormalized, normalize_elements, sort_like_tlc, get_lambda_tuple_error, FunctionBody, FunctionClass, FunctionValue, InfiniteSet, Interner, LambdaDomain, LambdaValue, LazyKind, SetOperator, SetPredicate,
    Value,
};

pub struct Thunk {
    pub node: &'static Node,
    pub env: Env,
    pub is_cached: bool,
    pub value: RefCell<Option<ThunkValue>>,
    pub is_kept_lazy: Cell<bool>,
}

pub struct ThunkValue {
    value: Value,
    snapshot: Option<Box<StateSnapshot>>,
}

struct StateSnapshot {
    current: Option<Box<[Option<Value>]>>,
    next: Option<Box<[Option<Value>]>>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum LetCache {
    Always,
    PureOnly,
    Never,
}

fn copy_partial_state(state: StateRef) -> Option<Box<[Option<Value>]>> {
    match state {
        StateRef::Partial(values) => Some(values.into()),
        StateRef::Empty | StateRef::Full(_) => None,
    }
}

fn is_state_within(state: StateRef, cached: &Option<Box<[Option<Value>]>>) -> bool {
    let Some(cached) = cached else {
        return true;
    };
    cached.iter().enumerate().all(|(index, cached_value)| {
        let Some(cached_value) = cached_value else {
            return true;
        };
        let value = match state {
            StateRef::Empty => None,
            StateRef::Full(values) => values.get(index),
            StateRef::Partial(values) => values.get(index).and_then(Option::as_ref),
        };
        value.is_some_and(|value| values_equal(value, cached_value).unwrap_or(false))
    })
}

pub struct Closure {
    pub name: &'static str,
    pub module: &'static str,
    pub arity: usize,
    pub body: &'static Node,
    pub env: Env,
    pub is_recursive: bool,
}

#[derive(Clone)]
pub enum Binding {
    Value(Value),
    Thunk(Rc<Thunk>),
    Operator(Rc<Closure>),
    Function(Rc<Thunk>),
}

pub struct EnvNode {
    pub binding: Binding,
    pub parent: Env,
}

pub type Env = Option<Rc<EnvNode>>;

pub fn push(env: &Env, binding: Binding) -> Env {
    Some(Rc::new(EnvNode { binding, parent: env.clone() }))
}

fn get_permutations(elements: &[Value]) -> Vec<Vec<Value>> {
    if elements.is_empty() {
        return vec![vec![]];
    }
    let mut permutations = vec![];
    for index in 0..elements.len() {
        let mut rest = elements[..index].to_vec();
        rest.extend_from_slice(&elements[index + 1..]);
        for tail in get_permutations(&rest) {
            let mut permutation = Vec::with_capacity(elements.len());
            permutation.push(elements[index].clone());
            permutation.extend(tail);
            permutations.push(permutation);
        }
    }
    permutations
}

fn is_owned_chain(env: &Env, count: usize) -> bool {
    let mut current = env;
    for _ in 0..count {
        match current {
            Some(node) if Rc::strong_count(node) == 1 && Rc::weak_count(node) == 0 => current = &node.parent,
            _ => return false,
        }
    }
    true
}

pub fn get_binding(env: &Env, index: usize) -> &Binding {
    let mut current = env.as_ref().expect("a bound local");
    for _ in 0..index {
        current = current.parent.as_ref().expect("a bound local");
    }
    &current.binding
}

#[derive(Clone, Copy)]
pub enum StateRef<'s> {
    Empty,
    Full(&'s [Value]),
    Partial(&'s [Option<Value>]),
}

#[derive(Clone, Copy)]
pub struct EvalState<'s> {
    pub current: StateRef<'s>,
    pub next: StateRef<'s>,
    pub is_primed: bool,
}

impl<'s> EvalState<'s> {
    pub fn constant() -> EvalState<'s> {
        EvalState { current: StateRef::Empty, next: StateRef::Empty, is_primed: false }
    }
}

struct FilterTest {
    evaluator: *const Evaluator,
    pattern: Pattern,
    predicate: &'static Node,
    env: Env,
    state: Option<Box<[Value]>>,
    is_keeping_lazy: bool,
    has_effects: bool,
}

impl SetPredicate for FilterTest {
    fn test(&self, element: &Value) -> CheckResult<bool> {
        // HACK: the evaluator outlives every value, and a lazy filter reads at most the state it captured.
        let evaluator = unsafe { &*self.evaluator };
        let is_ordered = self.has_effects && evaluator.ordered_predicates.borrow().contains(&(self as *const FilterTest as *const ()));
        let value = evaluator.evaluate_deferred(!is_ordered, || {
            let bound = evaluator.bind_pattern(self.pattern, element, &self.env)?;
            let state = match &self.state {
                Some(current) => EvalState { current: StateRef::Full(current), next: StateRef::Empty, is_primed: false },
                None => EvalState::constant(),
            };
            evaluator.evaluate_with_control(self.is_keeping_lazy, self.predicate, &bound, &state)
        })
        .map_err(|error| evaluator.add_frame(error, Frame::ValueMethod))?;
        to_bool(value, "a predicate").map_err(|error| evaluator.add_frame(error, Frame::ValueMethod))
    }

    fn has_effects(&self) -> bool {
        self.has_effects
    }
}

struct LambdaBody {
    evaluator: *const Evaluator,
    body: &'static Node,
    env: Env,
    state: Option<Box<[Value]>>,
    is_keeping_lazy: bool,
}

impl FunctionBody for LambdaBody {
    fn apply(&self, argument: &Value, is_keeping_lazy: Option<bool>) -> CheckResult<Value> {
        // HACK: the evaluator outlives every value, and a lazy function reads at most the state it captured.
        let evaluator = unsafe { &*self.evaluator };
        let bound = push(&self.env, Binding::Value(argument.clone()));
        let state = match &self.state {
            Some(current) => EvalState { current: StateRef::Full(current), next: StateRef::Empty, is_primed: false },
            None => EvalState::constant(),
        };
        evaluator.check_stack()?;
        evaluator.evaluate_with_control(is_keeping_lazy.unwrap_or(self.is_keeping_lazy), self.body, &bound, &state)
    }

    fn describe(&self) -> CheckResult<String> {
        // HACK: the evaluator outlives every value.
        unsafe { &*self.evaluator }.describe_node(self.body)
    }
}

const TO_JSON_SIGNATURE: &str = "public static tlc2.value.impl.StringValue tlc2.module.Json.toJson(tlc2.value.IValue) throws java.io.IOException";
const TO_JSON_ARRAY_SIGNATURE: &str =
    "public static tlc2.value.impl.StringValue tlc2.module.Json.toJsonArray(tlc2.value.IValue) throws java.io.IOException";
const TO_JSON_OBJECT_SIGNATURE: &str =
    "public static tlc2.value.impl.StringValue tlc2.module.Json.toJsonObject(tlc2.value.IValue) throws java.io.IOException";
const CARDINALITY_SIGNATURE: &str = "public static tlc2.value.impl.IntValue tlc2.module.FiniteSets.Cardinality(tlc2.value.impl.Value)";
const IS_FINITE_SET_SIGNATURE: &str = "public static tlc2.value.IBoolValue tlc2.module.FiniteSets.IsFiniteSet(tlc2.value.impl.Value)";
const LEN_SIGNATURE: &str = "public static tlc2.value.impl.IntValue tlc2.module.Sequences.Len(tlc2.value.impl.Value)";
const APPEND_SIGNATURE: &str = "public static tlc2.value.impl.Value tlc2.module.Sequences.Append(tlc2.value.impl.Value,tlc2.value.impl.Value)";
const CONCAT_SIGNATURE: &str = "public static tlc2.value.impl.Value tlc2.module.Sequences.Concat(tlc2.value.impl.Value,tlc2.value.impl.Value)";
const HEAD_SIGNATURE: &str = "public static tlc2.value.impl.Value tlc2.module.Sequences.Head(tlc2.value.impl.Value)";
const TAIL_SIGNATURE: &str = "public static tlc2.value.impl.Value tlc2.module.Sequences.Tail(tlc2.value.impl.Value)";
const SUB_SEQ_SIGNATURE: &str =
    "public static tlc2.value.impl.Value tlc2.module.Sequences.SubSeq(tlc2.value.impl.Value,tlc2.value.impl.Value,tlc2.value.impl.Value)";
const SORT_SEQ_SIGNATURE: &str = "public static tlc2.value.impl.Value tlc2.module.TLC.SortSeq(tlc2.value.impl.Value,tlc2.value.impl.Value)";
const PERMUTATIONS_SIGNATURE: &str = "public static tlc2.value.impl.Value tlc2.module.TLC.Permutations(tlc2.value.impl.Value)";
const COMBINE_FCN_SIGNATURE: &str = "public static tlc2.value.impl.Value tlc2.module.TLC.CombineFcn(tlc2.value.impl.Value,tlc2.value.impl.Value)";
const WARSHALL_SIGNATURE: &str = "public static tlc2.value.impl.Value tlc2.module.TransitiveClosure.Warshall(tlc2.value.impl.Value)";
const TO_STRING_SIGNATURE: &str = "public static tlc2.value.impl.Value tlc2.module.TLC.ToString(tlc2.value.impl.Value)";
const PRINT_SIGNATURE: &str = "public static tlc2.value.impl.Value tlc2.module.TLC.Print(tlc2.value.impl.Value,tlc2.value.impl.Value)";
const PRINT_T_SIGNATURE: &str = "public static tlc2.value.impl.Value tlc2.module.TLC.PrintT(tlc2.value.impl.Value)";
const DEFERRED_EFFECT_MESSAGE: &str = "TLC's order of effects in an expression it evaluates lazily";
const SELECT_SEQ_SIGNATURE: &str = "public static tlc2.value.impl.Value tlc2.module.Sequences.SelectSeq(tlc2.value.impl.Value,tlc2.value.impl.Value)";
const JSON_DESERIALIZE_SIGNATURE: &str = "public static tlc2.value.IValue tlc2.module.Json.deserialize(tlc2.value.impl.StringValue) throws java.io.IOException";
const ND_JSON_DESERIALIZE_SIGNATURE: &str = "public static tlc2.value.IValue tlc2.module.Json.ndDeserialize(tlc2.value.impl.StringValue) throws java.io.IOException";
const JSON_SERIALIZE_SIGNATURE: &str =
    "public static synchronized tlc2.value.impl.BoolValue tlc2.module.Json.serialize(tlc2.value.impl.StringValue,tlc2.value.impl.Value) throws java.io.IOException";
const ND_JSON_SERIALIZE_SIGNATURE: &str =
    "public static synchronized tlc2.value.impl.BoolValue tlc2.module.Json.ndSerialize(tlc2.value.impl.StringValue,tlc2.value.impl.Value) throws java.io.IOException";
const TLC_FINGERPRINT_SIGNATURE: &str = "public static synchronized tlc2.value.impl.IntValue tlc2.module.TLCExt.tlcFingerprint(tlc2.value.impl.Value)";
const TEXT_SERIALIZE_SIGNATURE: &str = "public static synchronized tlc2.value.impl.Value tlc2.module.Json.textSerialize(tlc2.tool.impl.Tool,tla2sany.semantic.ExprOrOpArgNode[],tlc2.util.Context,tlc2.tool.TLCState,tlc2.tool.TLCState,int,tlc2.tool.coverage.CostModel)";
const TLC_GET_SIGNATURE: &str = "public static tlc2.value.impl.Value tlc2.module.TLCGetSet.TLCGetEval(tlc2.tool.impl.Tool,tla2sany.semantic.ExprOrOpArgNode[],tlc2.util.Context,tlc2.tool.TLCState,tlc2.tool.TLCState,int,tlc2.tool.coverage.CostModel)";

const CHECKER_KEYS: [&str; 8] = ["diameter", "generated", "distinct", "queue", "stats", "config", "all", "all:named"];

pub struct Evaluator {
    pub definitions: Vec<CompiledDefinition>,
    pub variables: Vec<&'static str>,
    pub enabled_variables: Vec<&'static str>,
    pub interner: Interner,
    partial_read: Cell<bool>,
    state_epoch: Cell<u64>,
    epoch_count: Cell<u64>,
    registers: RefCell<FxHashMap<i32, Value>>,
    is_deadlock_checked: bool,
    pub runners: RefCell<FxHashMap<(usize, u8), &'static Runner>>,
    pub system_properties: Vec<(String, String)>,
    pub composed_count: Cell<u64>,
    is_startup: Cell<bool>,
    is_keeping_lazy: Cell<bool>,
    ordered_predicates: RefCell<Vec<*const ()>>,
    is_converting: Cell<bool>,
    is_deferring_effects: Cell<bool>,
    did_defer_effect: Cell<bool>,
    effects: Cell<u64>,
    has_warned: Cell<bool>,
    is_formatting_definition: Cell<bool>,
    pub is_tracing: Cell<bool>,
    pub is_untraced: Cell<bool>,
    pub printer: Rc<MessagePrinter>,
    pub(super) ordered: &'static HashMap<&'static str, OrderedModule>,
    stack_limit: usize,
    is_integers_loaded: bool,
    module_names: Vec<&'static str>,
    has_unnormalized: Cell<bool>,
    pub fingerprint_index: usize,
}

pub fn get_closure_env(closure: &Rc<Closure>) -> Env {
    if closure.is_recursive {
        push(&closure.env, Binding::Operator(closure.clone()))
    } else {
        closure.env.clone()
    }
}

fn get_function_env(function: &Rc<Thunk>) -> Env {
    push(&function.env, Binding::Function(function.clone()))
}

pub type LazyFunction = (&'static [CompiledBound], &'static Node, Env, bool);

pub fn create_thunk(node: &'static Node, env: Env, is_cached: bool) -> Rc<Thunk> {
    Rc::new(Thunk { node, env, is_cached, value: RefCell::new(None), is_kept_lazy: Cell::new(false) })
}

#[cold]
fn hide_lazy_body_error(error: CheckError) -> CheckError {
    if error.kind != CheckErrorKind::Evaluation {
        return error;
    }
    unsupported("TLC's lazy evaluation of a function body that fails")
}

// TLC's MethodValue rethrows an EvalException from the method as it is and wraps any other exception.
#[cold]
fn get_select_seq_error(error: CheckError) -> CheckError {
    match get_coded_message(&error.message) {
        _ if error.kind != CheckErrorKind::Evaluation => error,
        Some(coded) if coded.0 == CODE_JAVA_OVERRIDE => unsupported("TLC's error raised by a Java override inside a SelectSeq test"),
        Some(coded) if coded.2 => error,
        _ => get_java_error(SELECT_SEQ_SIGNATURE, error),
    }
}

// MethodValue.java:155-157: a MethodValue override rethrows an EvalException unwrapped.
#[cold]
pub(super) fn get_java_error(signature: &str, error: CheckError) -> CheckError {
    if error.is_eval_exception || get_eval_exception_code(&error).is_some() {
        return error;
    }
    get_evaluating_java_error(signature, error)
}

// EvaluatingValue.java:92-93: an override that takes the Tool wraps every error.
fn get_evaluating_java_error(signature: &str, error: CheckError) -> CheckError {
    if error.kind != CheckErrorKind::Evaluation {
        return error;
    }
    let mut wrapped = evaluation_error(format!(
        "Attempted to apply the operator overridden by the Java method\n{signature},\nbut it produced the following error:\n{}",
        error.message
    ));
    if error.frames.0.iter().any(|frame| !matches!(frame, Frame::ValueMethod)) {
        wrapped.frames = error.frames;
    }
    wrapped
}

fn get_transitive_closure(relation: &Value) -> CheckResult<Value> {
    if !is_set_value(relation) || is_overridden_set(relation) {
        return Err(get_value_error("Applying TransitiveClosure to the following value,\nwhich is not an enumerable set:", relation));
    }
    // TLC sizes the relation, which normalizes it.
    get_cardinality(relation).map_err(|error| get_enumerating_java_error(WARSHALL_SIGNATURE, &[relation], error))?;
    let mut nodes: Vec<Value> = vec![];
    let mut node_indices = HashMap::new();
    let mut edges = vec![];
    for edge in to_finite_set(relation)?.iter() {
        let ends = match get_sequence_elements(edge) {
            Some(ends) if ends.len() == 2 => ends,
            None if let Value::Lambda(lambda) = edge => return Err(get_lambda_tuple_error(lambda)),
            _ => return Err(get_value_error("Attempted to apply TransitiveClosure to a set containing\nthe following value:", edge)),
        };
        let mut indices = [0; 2];
        for (slot, end) in ends.iter().enumerate() {
            indices[slot] = *node_indices.entry(get_value_key(end)?).or_insert_with(|| {
                nodes.push(end.clone());
                nodes.len() - 1
            });
        }
        edges.push(indices);
    }
    let mut matrix = vec![vec![false; nodes.len()]; nodes.len()];
    for edge in &edges {
        matrix[edge[0]][edge[1]] = true;
    }
    for middle in 0..nodes.len() {
        for from in 0..nodes.len() {
            if !matrix[from][middle] {
                continue;
            }
            for target in 0..nodes.len() {
                if matrix[middle][target] {
                    matrix[from][target] = true;
                }
            }
        }
    }
    let mut closure = vec![];
    for (from_index, from) in nodes.iter().enumerate() {
        for (target_index, target) in nodes.iter().enumerate() {
            if matrix[from_index][target_index] {
                closure.push(create_tuple(vec![from.clone(), target.clone()]));
            }
        }
    }
    create_enumerated_set(closure).map_err(|_error| unsupported("TLC's later normalization of the set Warshall returns"))
}

#[cold]
fn get_enumerating_java_error(signature: &str, values: &[&Value], error: CheckError) -> CheckError {
    if error.kind == CheckErrorKind::Evaluation && values.iter().any(|value| has_set_filter(value)) {
        return unsupported("TLC's error raised by a set filter that a Java override enumerates");
    }
    get_java_error(signature, error)
}

const LINEAR_SEARCH_THRESHOLD: usize = 32;

struct SetOrder {
    elements: Vec<Value>,
    is_normalized: bool,
}

// TLC keeps a set enumeration or set map as a SetEnumValue that it normalizes only when an operation needs it.
fn create_literal_set(values: Vec<Value>, has_unnormalized: &Cell<bool>) -> CheckResult<Value> {
    let has_lazy = values.iter().any(|value| {
        matches!(value, Value::Lazy(lazy) if !matches!(lazy.kind, LazyKind::Unnormalized(..) | LazyKind::Infinite(InfiniteSet::Nat | InfiniteSet::Int | InfiniteSet::String)))
    });
    let is_comparable = values.len() < 2
        || values.iter().all(|value| matches!(value, Value::Int(_)))
        || values.iter().all(|value| matches!(value, Value::Str(_)))
        || values.iter().all(|value| matches!(value, Value::Bool(_)));
    if has_lazy || is_comparable {
        return create_enumerated_set(values).map_err(|error| {
            if !has_lazy || error.kind != CheckErrorKind::Evaluation {
                return error;
            }
            unsupported("TLC's comparison of lazy sets in a set it has not normalized yet")
        });
    }
    let written = values.clone();
    match normalize_elements(values) {
        Ok(elements) => Ok(Value::Set(Rc::new(elements))),
        Err(_) => match sort_like_tlc(&written) {
            Ok(elements) => Ok(Value::Set(Rc::new(elements))),
            Err(error) if error.kind == CheckErrorKind::Evaluation => {
                has_unnormalized.set(true);
                Ok(create_lazy(LazyKind::Unnormalized(written, error)))
            }
            Err(error) => Err(error),
        },
    }
}

#[cold]
fn hide_lazy_domain_error(set: &Value, error: CheckError) -> CheckError {
    if error.kind != CheckErrorKind::Evaluation || !matches!(set, Value::Lazy(_)) || get_unnormalized(set).is_some() {
        return error;
    }
    unsupported("TLC's lazy enumeration of the domain of a function")
}

pub fn get_unary_function_class(set: &Value, is_lambda: bool) -> Option<FunctionClass> {
    match set {
        Value::Lazy(_) if get_unnormalized(set).is_none() => Some(FunctionClass::Lambda { domain: LambdaDomain::Lazy }),
        Value::Interval(..) if is_lambda => Some(FunctionClass::Lambda { domain: LambdaDomain::Interval }),
        Value::Interval(..) => None,
        _ if is_lambda => Some(FunctionClass::Lambda { domain: LambdaDomain::Enumerated }),
        _ => Some(FunctionClass::Enumerated),
    }
}

fn is_fresh_unary_function(node: &Node) -> bool {
    match &node.kind {
        NodeKind::FunctionConstruction { bounds, .. } => bounds.len() == 1,
        NodeKind::Except { function, .. } | NodeKind::Hoisted { node: function, .. } => is_fresh_unary_function(function),
        _ => false,
    }
}

#[cold]
fn get_fresh_lambda_error(function: &Node, function_value: &Value, argument: &Value, error: CheckError) -> CheckError {
    let Value::Function(lambda) = function_value else {
        return error;
    };
    let is_comparable = lambda.domain.iter().all(|key| matches!((key, argument), (Value::Int(_), Value::Int(_)) | (Value::Str(_), Value::Str(_))));
    if !matches!(lambda.class, Some(FunctionClass::Lambda { .. })) || !is_comparable || !is_fresh_unary_function(function) {
        return error;
    }
    match (get_message_text(function_value), get_message_text(argument)) {
        (Ok(function_text), Ok(argument_text)) => value_error(format!(
            "In applying the function\n{function_text},\nthe first argument is:\n{argument_text}\nwhich is not in its domain.\n"
        )),
        (Err(error), _) | (_, Err(error)) => error,
    }
}

pub fn to_bool(value: Value, what: &str) -> CheckResult<bool> {
    match value {
        Value::Bool(boolean) => Ok(boolean),
        other => Err(tlc_error(&format!("TLC's error for the non-boolean {} in {what}", format_value(&other)))),
    }
}

#[inline(always)]
fn compare_integers(left: &Value, right: &Value, name: &str, compare: fn(i32, i32) -> bool) -> CheckResult<Value> {
    match (left, right) {
        (Value::Int(left), Value::Int(right)) => Ok(Value::Bool(compare(*left, *right))),
        _ => Err(get_comparison_argument_error(left, right, name)),
    }
}

#[cold]
fn get_comparison_argument_error(left: &Value, right: &Value, name: &str) -> CheckError {
    let (position, value) = if matches!(left, Value::Int(_)) { ("second", right) } else { ("first", left) };
    get_value_error(&format!("The {position} argument of {name} should be an integer, but instead it is:"), value)
}

fn create_int(number: i64) -> CheckResult<Value> {
    if !is_tlc_integer(number) {
        return Err(unsupported("TLC's integer overflow error"));
    }
    Ok(Value::Int(number as i32))
}

fn get_sequence_argument<'value>(value: &'value Value, message: &str, signature: &str) -> CheckResult<&'value [Value]> {
    get_sequence_elements(value).ok_or_else(|| get_java_value_error(signature, message, value))
}

// Tool.java:2674 calls member on the set, and an interval that .. just built has no source. Nat, Int and STRING are shared objects that Tool.java:2576 gives the source of any DOMAIN over them.
#[cold]
fn get_member_error(set_node: &Node, element: &Value, error: CheckError) -> CheckError {
    let node = match &set_node.kind {
        NodeKind::Hoisted { node, .. } | NodeKind::StateHoisted { node, .. } => node,
        _ => set_node,
    };
    match &node.kind {
        NodeKind::Builtin { builtin: Builtin::Interval, .. } => get_sourceless_error(element, error),
        _ => error,
    }
}

// Tool.java:2589, :1373 and :776 call equals on the left value, and integers, strings and booleans have no source.
#[cold]
pub fn get_equality_error(left: &Value, right: &Value, error: CheckError) -> CheckError {
    match left {
        Value::Int(_) | Value::Str(_) | Value::Bool(_) => get_sourceless_error(right, error),
        _ => error,
    }
}

// A value without a source adds no frame to TLC's trace unless printing the other value failed.
#[cold]
fn get_sourceless_error(other: &Value, mut error: CheckError) -> CheckError {
    if get_message_text(other).is_ok() {
        error.frames.0.retain(|frame| !matches!(frame, Frame::ValueMethod));
    }
    error
}

#[cold]
fn get_java_value_error(signature: &str, message: &str, value: &Value) -> CheckError {
    if let Value::Lambda(lambda) = value {
        return get_java_error(signature, get_lambda_tuple_error(lambda));
    }
    match get_unnormalized(value) {
        Some((_, error)) => get_java_error(signature, error.clone()),
        None => get_value_error(message, value),
    }
}

#[cold]
fn get_except_error(value: &Value) -> CheckError {
    match get_message_text(value) {
        Ok(text) => value_error(format!("Attempted to apply EXCEPT construct to the value {text}.")),
        Err(error) => error,
    }
}

fn get_string_length(text: &str) -> usize {
    text.encode_utf16().count()
}

#[cold]
fn get_subsequence_domain_error(position: &str, sequence: &Value, index: i32) -> CheckError {
    match get_message_text(sequence) {
        Ok(text) => evaluation_error(format!(
            "The {position} argument of SubSeq must be in the domain of its first argument:\n{text}\n, but instead it is\n{index}"
        )),
        Err(error) => error,
    }
}

const STACK_BUDGET: usize = super::STACK_SIZE / 2;

#[inline]
fn get_stack_address() -> usize {
    let marker = 0u8;
    std::hint::black_box(&marker) as *const u8 as usize
}

impl Evaluator {
    pub fn new(
        definitions: Vec<CompiledDefinition>,
        variables: Vec<&'static str>,
        interner: Interner,
        is_deadlock_checked: bool,
        printer: Rc<MessagePrinter>,
        ordered: &'static HashMap<&'static str, OrderedModule>,
        module_names: Vec<&'static str>,
    ) -> Evaluator {
        Evaluator {
            definitions,
            variables,
            interner,
            partial_read: Cell::new(false),
            state_epoch: Cell::new(0),
            epoch_count: Cell::new(0),
            registers: RefCell::new(FxHashMap::default()),
            is_deadlock_checked,
            runners: RefCell::new(FxHashMap::default()),
            system_properties: vec![],
            enabled_variables: vec![],
            composed_count: Cell::new(0),
            is_startup: Cell::new(false),
            is_keeping_lazy: Cell::new(false),
            ordered_predicates: RefCell::new(vec![]),
            is_converting: Cell::new(false),
            is_deferring_effects: Cell::new(false),
            did_defer_effect: Cell::new(false),
            effects: Cell::new(0),
            has_warned: Cell::new(false),
            is_formatting_definition: Cell::new(false),
            is_tracing: Cell::new(false),
            is_untraced: Cell::new(false),
            printer,
            ordered,
            stack_limit: get_stack_address() - STACK_BUDGET,
            is_integers_loaded: ordered.contains_key("Integers"),
            module_names,
            has_unnormalized: Cell::new(false),
            fingerprint_index: 0,
        }
    }

    // TLC's UnionValue#union merges set enumerations in their current order, testing each element with SetEnumValue#member.
    fn combine_sets(&self, sets: &[Value]) -> CheckResult<Value> {
        let get_elements = |set: &Value| match set {
            Value::Set(elements) => elements.to_vec(),
            _ => get_unnormalized(set).map_or_else(Vec::new, |(elements, _)| elements.to_vec()),
        };
        let all: Vec<Value> = sets.iter().flat_map(get_elements).collect();
        if all.iter().all(|value| matches!(value, Value::Int(_))) || all.iter().all(|value| matches!(value, Value::Str(_))) {
            return Ok(Value::Set(Rc::new(normalize_elements(all)?)));
        }
        let is_order_known = sets.iter().all(|set| !matches!(set, Value::Set(elements) if elements.len() > 1));
        let mut combined: Vec<Value> = vec![];
        for element in all {
            let mut is_member = false;
            for kept in &combined {
                match is_equal_like_tlc(kept, &element) {
                    Ok(true) => {
                        is_member = true;
                        break;
                    }
                    Ok(false) => {}
                    Err(error) if is_order_known || error.kind != CheckErrorKind::Evaluation => return Err(error),
                    Err(_) => return Err(unsupported("TLC's order of the elements of a set it has not normalized yet")),
                }
            }
            if !is_member {
                combined.push(element);
            }
        }
        create_literal_set(combined, &self.has_unnormalized)
    }

    pub(super) fn check_lazy_operands(&self, operands: &[&Value]) -> CheckResult<()> {
        if self.has_unnormalized.get() && operands.iter().any(|operand| contains_unnormalized(operand)) {
            return Err(unsupported("TLC's lazy set over a set it cannot normalize"));
        }
        Ok(())
    }

    #[inline]
    pub fn check_stack(&self) -> CheckResult<()> {
        if get_stack_address() < self.stack_limit {
            return Err(unsupported("TLC's StackOverflowError"));
        }
        Ok(())
    }

    pub fn begin_state(&self) -> u64 {
        let epoch = self.epoch_count.get() + 1;
        self.epoch_count.set(epoch);
        self.state_epoch.set(epoch);
        epoch
    }

    pub fn get_state_epoch(&self) -> u64 {
        self.state_epoch.get()
    }

    pub fn is_side_effect_free(&self) -> bool {
        self.definitions.iter().all(|definition| definition.taint < Taint::Impure)
    }

    pub fn evaluate_reading_next(&self, node: &'static Node, env: &Env, state: &EvalState) -> CheckResult<(Value, bool)> {
        let outer = self.partial_read.replace(false);
        let result = self.evaluate(node, env, state);
        let did_read = self.partial_read.get();
        self.partial_read.set(outer || did_read);
        Ok((result?, did_read))
    }

    pub fn resume_state(&self, epoch: u64) {
        self.state_epoch.set(epoch);
    }

    fn get_state_key(&self, is_keeping_lazy: bool) -> u64 {
        self.state_epoch.get() * 2 + u64::from(is_keeping_lazy)
    }

    fn is_state_cacheable(&self, state: &EvalState) -> bool {
        !state.is_primed && matches!(state.current, StateRef::Full(_)) && self.state_epoch.get() != 0
    }

    fn is_state_cached(&self, definition: &CompiledDefinition, state: &EvalState) -> bool {
        definition.level == Level::State && definition.taint == Taint::Pure && self.is_state_cacheable(state)
    }

    fn read_variable(&self, index: usize, node: Option<&'static Node>, state: &EvalState) -> CheckResult<Value> {
        self.read_variable_ref(index, node, state).cloned()
    }

    #[inline]
    fn read_variable_ref<'state>(&self, index: usize, node: Option<&'static Node>, state: &EvalState<'state>) -> CheckResult<&'state Value> {
        let source = if state.is_primed {
            self.partial_read.set(true);
            state.next
        } else {
            state.current
        };
        let value = match source {
            StateRef::Empty => None,
            StateRef::Full(values) => Some(&values[index]),
            StateRef::Partial(values) => {
                self.partial_read.set(true);
                values[index].as_ref()
            }
        };
        value.ok_or_else(|| self.create_unassigned_error(index, node.filter(|_| !matches!(source, StateRef::Empty)), state.is_primed))
    }

    #[cold]
    #[inline(never)]
    fn create_unassigned_error(&self, index: usize, node: Option<&'static Node>, is_primed: bool) -> CheckError {
        let name = self.variables.get(index).copied().unwrap_or_else(|| self.enabled_variables[index - self.variables.len()]);
        match node {
            Some(node) => self.get_located_error(format!("In evaluation, the identifier {name} is either undefined or not an operator."), "\n", self.format_node_location(node)),
            None => tlc_error(&format!("TLC's error for reading the unassigned variable {name}{}", if is_primed { "'" } else { "" })),
        }
    }

    #[inline(never)]
    fn evaluate_enabled_variable(&self, slot: usize, substitution: &'static Node, env: &Env, state: &EvalState) -> CheckResult<Value> {
        if state.is_primed || matches!(state.next, StateRef::Empty) {
            return self.read_variable(slot, None, &EvalState { current: state.next, ..*state });
        }
        self.evaluate(substitution, env, state)
    }

    pub fn check_recursive_domain_at_startup(&self, id: DefinitionId) -> CheckResult<()> {
        let definition = &self.definitions[id];
        let NodeKind::FunctionConstruction { bounds, is_recursive: true, .. } = &definition.body.kind else {
            return Ok(());
        };
        if definition.level != Level::Constant || definition.taint < Taint::Reading {
            return Ok(());
        }
        // TLC evaluates the domain of a recursive constant function at startup and its body lazily.
        match self.evaluate_deferred(true, || self.evaluate_bound_sets(bounds, &None, &EvalState::constant())) {
            Err(error) if error.kind == CheckErrorKind::Unsupported => Err(error),
            _ => Ok(()),
        }
    }

    pub fn evaluate_at_startup(&self, id: DefinitionId) -> CheckResult<()> {
        let definition = &self.definitions[id];
        if let NodeKind::FunctionConstruction { bounds, .. } = &definition.body.kind {
            let sets = self.evaluate_bound_sets(bounds, &None, &EvalState::constant())?;
            if !sets.iter().all(|set| matches!(set, Value::Set(_) | Value::Interval(..))) {
                return Ok(());
            }
        }
        self.is_startup.set(true);
        let result = self.evaluate(definition.body, &None, &EvalState::constant());
        self.is_startup.set(false);
        match result {
            Ok(value) => {
                let _ = definition.constant.set(value);
                Ok(())
            }
            Err(error) if error.kind == CheckErrorKind::Evaluation => Ok(()),
            Err(error) => Err(error),
        }
    }

    pub fn is_effectful_at_startup(&self, id: DefinitionId) -> CheckResult<bool> {
        let is_deferring = self.is_deferring_effects.replace(true);
        self.did_defer_effect.set(false);
        let result = self.evaluate_at_startup(id);
        self.is_deferring_effects.set(is_deferring);
        if self.did_defer_effect.get() {
            return Ok(true);
        }
        result.map(|_| false)
    }

    pub fn has_warned(&self) -> bool {
        self.has_warned.get()
    }

    pub fn evaluate_definition(&self, id: DefinitionId, state: &EvalState) -> CheckResult<Value> {
        let definition = &self.definitions[id];
        if let Some(value) = definition.constant.get() {
            return Ok(value.clone());
        }
        let is_constant_function = definition.is_function && matches!(definition.body.kind, NodeKind::FunctionConstruction { .. });
        if definition.level == Level::Constant && (matches!(definition.taint, Taint::Pure | Taint::PureRecursive) || is_constant_function) {
            let effects = self.effects.get();
            let value = self.evaluate_with_control(false, definition.body, &None, &EvalState::constant())?;
            if is_constant_function || self.effects.get() == effects {
                let _ = definition.constant.set(value.clone());
            }
            return Ok(value);
        }
        if self.is_state_cached(definition, state) {
            let epoch = self.state_epoch.get();
            let slot = &definition.state_value[usize::from(self.is_keeping_lazy.get())];
            if let StateCache::Value(cached_epoch, value) = &*slot.borrow() {
                if *cached_epoch == epoch {
                    return Ok(value.clone());
                }
            }
            let effects = self.effects.get();
            let value = self.evaluate(definition.body, &None, state)?;
            if self.effects.get() == effects {
                *slot.borrow_mut() = StateCache::Value(epoch, value.clone());
            }
            return Ok(value);
        }
        self.evaluate(definition.body, &None, state)
    }

    fn get_state_cached_function(&self, function: &'static Node, env: &Env, state: &EvalState) -> Option<Value> {
        match &function.kind {
            NodeKind::Definition(id) => {
                let definition = &self.definitions[*id];
                if !matches!(definition.body.kind, NodeKind::FunctionConstruction { .. }) || !self.is_state_cached(definition, state) {
                    return None;
                }
                let epoch = self.state_epoch.get();
                let slot = &definition.state_value[1];
                let is_applied = match &*slot.borrow() {
                    StateCache::Value(cached_epoch, value) if *cached_epoch == epoch => return Some(value.clone()),
                    StateCache::Applied(cached_epoch) => *cached_epoch == epoch,
                    StateCache::Failed(cached_epoch) if *cached_epoch == epoch => return None,
                    _ => false,
                };
                if !is_applied {
                    drop(slot.replace(StateCache::Applied(epoch)));
                    return None;
                }
                let Ok(value) = self.evaluate_deferred(true, || self.evaluate_with_control(true, definition.body, &None, state)) else {
                    drop(slot.replace(StateCache::Failed(epoch)));
                    return None;
                };
                drop(slot.replace(StateCache::Value(epoch, value.clone())));
                Some(value)
            }
            NodeKind::Local(index) => match get_binding(env, *index) {
                Binding::Thunk(thunk) if thunk.value.borrow().is_none() => {
                    let value = self.get_state_cached_function(thunk.node, &thunk.env, state)?;
                    thunk.is_kept_lazy.set(thunk.is_cached);
                    Some(value)
                }
                _ => None,
            },
            _ => None,
        }
    }

    #[inline(always)]
    pub fn evaluate_ref<'env>(&self, node: &'static Node, env: &'env Env, state: &EvalState) -> CheckResult<Cow<'env, Value>> {
        match &node.kind {
            NodeKind::Value(value) | NodeKind::Literal(value) => Ok(Cow::Borrowed(value)),
            NodeKind::Local(index) => match get_binding(env, *index) {
                Binding::Value(value) => Ok(Cow::Borrowed(value)),
                binding => Ok(Cow::Owned(self.read_binding(binding, state).map_err(|error| self.add_frame(error, Frame::Node(node)))?)),
            },
            _ => Ok(Cow::Owned(self.evaluate(node, env, state)?)),
        }
    }

    fn evaluate_plain_function<'scope>(
        &self,
        node: &'static Node,
        env: &'scope Env,
        state: &EvalState<'scope>,
    ) -> CheckResult<Option<Cow<'scope, Value>>> {
        let (function, argument) = match &node.kind {
            NodeKind::Variable(index) => return Ok(Some(Cow::Borrowed(self.read_variable_ref(*index, Some(node), state)?))),
            NodeKind::Local(index) => {
                return Ok(match get_binding(env, *index) {
                    Binding::Value(value) => Some(Cow::Borrowed(value)),
                    _ => None,
                })
            }
            NodeKind::FunctionApplication { function, argument } => (function, Some(argument)),
            NodeKind::FieldAccess { record, .. } => (record, None),
            _ => return Ok(None),
        };
        let function_value = match (argument, &function.kind) {
            (Some(_), NodeKind::FunctionApplication { .. } | NodeKind::FieldAccess { .. }) => {
                self.evaluate_kept_lazy(|| self.evaluate_plain_function(function, env, state))?
            }
            _ => self.evaluate_plain_function(function, env, state)?,
        };
        let Some(function_value) = function_value else {
            return Ok(None);
        };
        let is_application = argument.is_some();
        let argument = match (argument, &node.kind) {
            (Some(argument), _) if !matches!(&*function_value, Value::Function(_)) => {
                return self.apply_non_function(node, &function_value, argument, env, state).map(|value| Some(Cow::Owned(value)))
            }
            (Some(argument), _) => self.evaluate_ref(argument, env, state)?,
            (None, NodeKind::FieldAccess { field, .. }) => Cow::Borrowed(field),
            _ => return Ok(None),
        };
        Ok(Some(match function_value {
            Cow::Borrowed(function_value) if is_application => Cow::Borrowed(apply_function_like_tlc(function_value, &argument)?),
            Cow::Borrowed(function_value) => Cow::Borrowed(
                apply_function_ref(function_value, &argument).map_err(|error| self.get_field_error(node, function_value, &argument, error))?,
            ),
            Cow::Owned(function_value) if is_application => Cow::Owned(apply_function_like_tlc(&function_value, &argument)?.clone()),
            Cow::Owned(function_value) => Cow::Owned(
                apply_function_ref(&function_value, &argument).map_err(|error| self.get_field_error(node, &function_value, &argument, error))?.clone(),
            ),
        }))
    }

    pub fn read_binding(&self, binding: &Binding, state: &EvalState) -> CheckResult<Value> {
        match binding {
            Binding::Value(value) => Ok(value.clone()),
            Binding::Thunk(thunk) => self.force_thunk(thunk, &thunk.env, state),
            Binding::Function(function) => self.force_function(function, state),
            Binding::Operator(closure) => {
                if closure.arity != 0 {
                    return Err(unsupported("an operator argument used as a value"));
                }
                self.evaluate(closure.body, &get_closure_env(closure), state)
            }
        }
    }

    #[inline(never)]
    fn force_function(&self, function: &Rc<Thunk>, state: &EvalState) -> CheckResult<Value> {
        self.force_thunk(function, &get_function_env(function), state)
    }

    #[inline(always)]
    fn force_thunk(&self, thunk: &Thunk, env: &Env, state: &EvalState) -> CheckResult<Value> {
        if state.is_primed {
            // TLC's Tool#evalAppl evaluates a LazyValue afresh where s1 is TLCState.Null.
            return self.evaluate(thunk.node, env, state);
        }
        if let Some(cached) = thunk.value.borrow().as_ref() {
            match &cached.snapshot {
                None => return Ok(cached.value.clone()),
                Some(snapshot) if is_state_within(state.current, &snapshot.current) && is_state_within(state.next, &snapshot.next) => {
                    self.partial_read.set(true);
                    return Ok(cached.value.clone());
                }
                Some(_) => {}
            }
        }
        let outer = self.partial_read.replace(false);
        let result = if thunk.is_kept_lazy.get() { self.evaluate_with_control(true, thunk.node, env, state) } else { self.evaluate(thunk.node, env, state) };
        let did_read = self.partial_read.get();
        self.partial_read.set(outer || did_read);
        let value = result?;
        if thunk.is_cached {
            let snapshot = did_read.then(|| {
                Box::new(StateSnapshot { current: copy_partial_state(state.current), next: copy_partial_state(state.next) })
            });
            *thunk.value.borrow_mut() = Some(ThunkValue { value: value.clone(), snapshot });
        }
        Ok(value)
    }

    pub fn create_definition_closure(&self, id: DefinitionId) -> Rc<Closure> {
        let definition = &self.definitions[id];
        Rc::new(Closure {
            name: definition.name,
            module: definition.module,
            arity: definition.arities.len(),
            body: definition.body,
            env: None,
            is_recursive: false,
        })
    }

    pub fn bind_let(&self, definitions: &'static [LetDefinition], env: &Env, cache: LetCache) -> Env {
        let mut current = env.clone();
        for definition in definitions {
            let binding = match definition {
                LetDefinition::Thunk { body, is_impure } => {
                    let is_cached = cache == LetCache::Always || cache == LetCache::PureOnly && !is_impure;
                    Binding::Thunk(create_thunk(body, current.clone(), is_cached))
                }
                LetDefinition::Operator { name, arity, body, is_recursive } => Binding::Operator(Rc::new(Closure {
                    name,
                    module: "",
                    arity: *arity,
                    body,
                    env: current.clone(),
                    is_recursive: *is_recursive,
                })),
                LetDefinition::Function { node, is_impure } => {
                    let is_cached = cache == LetCache::Always || cache == LetCache::PureOnly && !is_impure;
                    Binding::Function(create_thunk(node, current.clone(), is_cached))
                }
            };
            current = push(&current, binding);
        }
        current
    }

    pub fn bind_argument(&self, argument: &'static Node, env: &Env) -> Binding {
        match &argument.kind {
            NodeKind::Lambda { arity, body } => {
                Binding::Operator(Rc::new(Closure {
                    name: "LAMBDA",
                    module: "",
                    arity: *arity,
                    body,
                    env: env.clone(),
                    is_recursive: false,
                }))
            }
            NodeKind::OperatorReference(Callee::Definition(id)) => Binding::Operator(self.create_definition_closure(*id)),
            NodeKind::OperatorReference(Callee::Local(index)) => get_binding(env, *index).clone(),
            NodeKind::Local(index) if !self.is_tracing.get() => get_binding(env, *index).clone(),
            NodeKind::Value(value) | NodeKind::Literal(value) => Binding::Value(value.clone()),
            _ => Binding::Thunk(create_thunk(argument, env.clone(), true)),
        }
    }

    pub fn bind_arguments(&self, args: &'static [Node], env: &Env, target: Env) -> Env {
        let mut bound = target;
        for argument in args.iter() {
            bound = push(&bound, self.bind_argument(argument, env));
        }
        bound
    }

    #[cold]
    #[inline(never)]
    fn get_inlined_body(&self, callee: Callee, args: &[Node], env: &Env) -> Option<&'static Node> {
        let source = match callee {
            Callee::Definition(id) => {
                let definition = &self.definitions[id];
                if definition.taint != Taint::Pure || definition.arities.iter().any(|arity| *arity != 0) {
                    return None;
                }
                definition.body
            }
            Callee::Local(index) => match get_binding(env, index) {
                Binding::Operator(closure) if !closure.is_recursive && closure.arity == args.len() => closure.body,
                _ => return None,
            },
        };
        let substitution = if args.iter().all(|argument| matches!(argument.kind, NodeKind::Local(_))) {
            Substitution::Locals(args)
        } else if args.iter().all(is_simple_argument) {
            Substitution::Expressions(args)
        } else {
            return None;
        };
        Some(Box::leak(Box::new(copy_inlined(source, 0, &substitution)?)))
    }

    pub fn resolve_callee(&self, callee: Callee, arity: usize, env: &Env) -> CheckResult<(&'static Node, Env)> {
        match callee {
            Callee::Definition(id) => {
                let definition = &self.definitions[id];
                if definition.taint != Taint::Pure {
                    self.check_stack()?;
                }
                Ok((definition.body, None))
            }
            Callee::Local(index) => match get_binding(env, index) {
                Binding::Operator(closure) => {
                    if closure.arity != arity {
                        return Err(tlc_error("TLC's error for an operator applied to the wrong number of arguments"));
                    }
                    if closure.is_recursive {
                        self.check_stack()?;
                    }
                    Ok((closure.body, get_closure_env(closure)))
                }
                _ => Err(unsupported("applying a function definition, instance or value as an operator")),
            },
        }
    }

    fn evaluate_with_control(&self, is_keeping_lazy: bool, node: &'static Node, env: &Env, state: &EvalState) -> CheckResult<Value> {
        let is_outer_kept_lazy = self.is_keeping_lazy.replace(is_keeping_lazy);
        let result = self.evaluate(node, env, state);
        self.is_keeping_lazy.set(is_outer_kept_lazy);
        result
    }

    // Tool.java:2331 evaluates the function of an application with KeepLazy, which reaches its domains at Tool.java:2365 and the arguments of the applications inside it.
    #[inline(always)]
    pub(super) fn evaluate_kept_lazy<T>(&self, evaluate: impl FnOnce() -> CheckResult<T>) -> CheckResult<T> {
        let is_outer_kept_lazy = self.is_keeping_lazy.replace(true);
        let result = evaluate();
        self.is_keeping_lazy.set(is_outer_kept_lazy);
        result
    }

    pub fn holds(&self, node: &'static Node, env: &Env, state: &EvalState) -> CheckResult<bool> {
        to_bool(self.evaluate(node, env, state)?, "a predicate")
    }

    pub fn is_valid(&self, node: &'static Node, env: &Env, state: &EvalState) -> CheckResult<bool> {
        match self.evaluate(node, env, state)? {
            Value::Bool(value) => Ok(value),
            _ => Err(self.get_expected_boolean_error(node)),
        }
    }

    pub fn get_quantifier_elements(&self, set: &Value) -> CheckResult<Rc<Vec<Value>>> {
        if let Value::Set(elements) = set {
            return Ok(elements.clone());
        }
        if !is_set_value(set) || !is_tlc_enumerable(set) {
            return Err(tlc_error(&format!("TLC's error for the non-enumerable quantifier bound {}", format_value(set))));
        }
        if let Value::Interval(low, high) = set {
            let size = get_interval_size(*low, *high)?;
            if size > DEFAULT_SET_BOUND {
                return Err(unsupported("TLC's lazy iteration over an interval larger than its set bound"));
            }
            return Ok(Rc::new((0..size as i32).map(|offset| Value::Int(low + offset)).collect()));
        }
        if is_effectful(set) {
            return self.with_ordered_predicates(set, collect_ordered_predicates, || to_finite_set(set));
        }
        to_finite_set(set)
    }

    #[cold]
    fn with_ordered_predicates<T>(
        &self,
        set: &Value,
        collect: fn(&Value, &mut Vec<*const ()>) -> bool,
        evaluate: impl FnOnce() -> CheckResult<T>,
    ) -> CheckResult<T> {
        let mut predicates = vec![];
        if !collect(set, &mut predicates) {
            return evaluate();
        }
        let length = self.ordered_predicates.borrow().len();
        self.ordered_predicates.borrow_mut().extend(predicates);
        let result = evaluate();
        self.ordered_predicates.borrow_mut().truncate(length);
        result
    }

    fn get_bound_elements(&self, bound: &CompiledBound, set: &Value) -> CheckResult<Rc<Vec<Value>>> {
        if !is_set_value(set) || is_overridden_set(set) {
            return Err(self.get_bound_error(bound, set));
        }
        self.get_quantifier_elements(set)
    }

    #[cold]
    fn get_bound_error(&self, bound: &CompiledBound, set: &Value) -> CheckError {
        let described = get_message_text(set).and_then(|text| Ok((text, self.describe_node(&bound.set)?)));
        let (text, node) = match described {
            Ok(described) => described,
            Err(error) => return error,
        };
        let quantified = format!(
            "universally (\\A) or existentially (\\E) quantify over {text}, because this would require checking an\ninfinite number of cases."
        );
        let explanation = match set {
            Value::Lazy(lazy) => match &lazy.kind {
                LazyKind::Infinite(InfiniteSet::Nat) => Some(format!("The set Nat contains infinitely many elements. As a result, TLC cannot evaluate expressions that\n{quantified} Note that TLC handles set membership like T \\subseteq Nat for any finite set T.")),
                LazyKind::Infinite(InfiniteSet::Int) => Some(format!("The set Int contains infinitely many elements. As a result, TLC cannot evaluate expressions that\n{quantified} Note that TLC handles set membership like T \\subseteq Int for any finite set T.")),
                LazyKind::Sequences(_) => Some(format!("In TLA+, Seq(S) represents the set of all finite sequences whose elements come from the set S. Even when S\nis a finite set, the number of possible sequences in Seq(S) is unbounded because sequences can have any\nfinite length (e.g., length 0, 1, 2, and so on). As a result, TLC cannot evaluate expressions that\n{quantified} Note that for a finite set of sequences s, TLC handles s \\subseteq Seq(S).\nSee https://explain.tlapl.us/seq-unenumerable for additional details.")),
                _ => None,
            },
            _ => None,
        };
        evaluation_error(match explanation {
            Some(explanation) => format!("TLC encountered the non-enumerable quantifier bound\n{text}\n{node}\n{explanation}"),
            None => format!("TLC encountered a non-enumerable quantifier bound\n{text}.\n{node}"),
        })
    }

    fn get_node_module(&self, node: &Node) -> CheckResult<&'static str> {
        self.module_names.get(node.module as usize).copied().ok_or_else(|| unsupported("an expression outside any module"))
    }

    pub fn format_frames(&self, frames: &[Frame]) -> CheckResult<String> {
        if frames.is_empty() {
            return Ok("    The error call stack is empty.\n".to_string());
        }
        let mut lines: Vec<String> = vec![];
        let mut previous = String::new();
        for frame in frames.iter().rev() {
            let (node, end) = match frame {
                Frame::Node(node) => (*node, None),
                Frame::Prefix(node, end) => (*node, Some(*end)),
                Frame::ValueMethod => return Err(unsupported("TLC's report of an error in a value method")),
            };
            let module = self.get_node_module(node)?;
            let Some(range) = node.location.range else {
                return Err(unsupported("a call stack frame without a source range"));
            };
            let ordered = &self.ordered[module];
            let tokens = &ordered.tokens;
            let start = &tokens[range.start as usize];
            let end = end.unwrap_or_else(|| Point { line: tokens[range.end as usize].line, column: tokens[range.end as usize].end_column });
            let line = format!("Line {}, column {} to line {}, column {} in {}", start.line, start.column, end.line, end.column, ordered.file);
            if line != previous {
                lines.push(format!("{}. {line}\n", lines.len()));
                previous = line;
            }
        }
        Ok(format!("{}\n", lines.concat()))
    }

    fn format_node_location(&self, node: &Node) -> CheckResult<String> {
        format_location(self.ordered, &node.location, self.get_node_module(node)?)
    }

    pub fn describe_node(&self, node: &Node) -> CheckResult<String> {
        if let (NodeKind::Literal(Value::Int(_)), Some(range)) = (&node.kind, node.location.range) {
            return Ok(self.ordered[self.get_node_module(node)?].tokens[range.start as usize].text.to_string());
        }
        self.format_node_location(node)
    }

    #[cold]
    fn get_located_error(&self, message: String, separator: &str, location: CheckResult<String>) -> CheckError {
        match location {
            Ok(location) => evaluation_error(format!("{message}{separator}{location}")),
            Err(error) => error,
        }
    }

    #[cold]
    fn get_expected_boolean_error(&self, node: &Node) -> CheckError {
        self.get_located_error("TLC expected a boolean value, but did not find one.".to_string(), " ", self.describe_node(node))
    }

    #[cold]
    fn get_operand_error(&self, node: &Node, form: &str, operand: &str, value: &Value) -> CheckError {
        let message = format!("Attempted to evaluate an expression of form {form} when {operand} was\n{}.", get_kind_string(value));
        self.get_located_error(message, "\n", self.format_node_location(node))
    }

    #[cold]
    #[allow(clippy::too_many_arguments)]
    fn get_outside_domain_error(
        &self,
        bound: &'static CompiledBound,
        body: &'static Node,
        set: &Value,
        argument: &Value,
        env: &Env,
        state: &EvalState,
        action_function: Option<&Node>,
    ) -> CheckError {
        if self.is_formatting_definition.replace(true) {
            return unsupported("TLC's printing of a function definition that fails while TLC prints it");
        }
        let function = self.construct_unary_function(bound, set, body, false, true, env, state);
        self.is_formatting_definition.set(false);
        let function = match function {
            Ok(function) => function,
            Err(error) if error.kind == CheckErrorKind::Stopped => return error,
            Err(_) => return unsupported("TLC's printing of a function definition it cannot enumerate"),
        };
        let (function_text, argument_text) = match (get_message_text(&function), get_message_text(argument)) {
            (Ok(function_text), Ok(argument_text)) => (function_text, argument_text),
            (Err(error), _) | (_, Err(error)) => return error,
        };
        let message = format!("In applying the function\n{function_text},\nthe first argument is:\n{argument_text}\nwhich is not in its domain.\n");
        match action_function {
            None => value_error(message),
            Some(function) => self.get_located_error(message, "", self.format_node_location(function)),
        }
    }

    #[cold]
    fn get_cast_error(&self, builtin: Builtin, left: &Value, right: &Value) -> CheckError {
        let module = if self.is_integers_loaded { "Integers" } else { "Naturals" };
        let (module, method, result) = match builtin {
            Builtin::Add => (module, "Plus", "IntValue"),
            Builtin::Subtract => (module, "Minus", "IntValue"),
            Builtin::Multiply => (module, "Times", "IntValue"),
            Builtin::Divide => (module, "Divide", "IntValue"),
            Builtin::Modulo => (module, "Mod", "IntValue"),
            Builtin::Power => (module, "Expt", "IntValue"),
            Builtin::Interval => (module, "DotDot", "IntervalValue"),
            _ => ("Integers", "Neg", "IntValue"),
        };
        let parameters = if builtin == Builtin::Negate { "tlc2.value.impl.IntValue" } else { "tlc2.value.impl.IntValue,tlc2.value.impl.IntValue" };
        // TLC's MethodHandle casts the last argument first.
        let value = if matches!(right, Value::Int(_)) { left } else { right };
        let Some(class) = get_java_class_name(value) else {
            return unsupported("TLC's class of a function value");
        };
        evaluation_error(format!(
            "Attempted to apply the operator overridden by the Java method\npublic static tlc2.value.impl.{result} tlc2.module.{module}.{method}({parameters}),\nbut it produced the following error:\nCannot cast tlc2.value.impl.{class} to tlc2.value.impl.IntValue"
        ))
    }

    #[cold]
    fn get_filter_error(&self, predicate: &Node, set: &Value, value: &Value) -> CheckError {
        match set {
            Value::Set(_) | Value::Interval(..) => self.get_located_error(
                format!("Attempted to evaluate an expression of form {{x \\in S : P(x)}} when P was {}.", get_kind_string(value)),
                "\n",
                self.describe_node(predicate),
            ),
            _ => tlc_error(&format!("TLC's error for the non-boolean {} in a set filter", format_value(value))),
        }
    }

    #[cold]
    fn get_field_error(&self, node: &Node, record: &Value, field: &Value, error: CheckError) -> CheckError {
        if let Value::Lambda(lambda) = record {
            return get_lambda_conversion_error(lambda);
        }
        let texts = get_message_text(field).and_then(|field_text| Ok((field_text, get_message_text(record)?)));
        let (field_text, record_text) = match texts {
            Ok(texts) => texts,
            Err(error) => return error,
        };
        match record {
            Value::Function(function) => match function.class {
                Some(FunctionClass::Record) if !function.domain.iter().any(|key| values_equal(key, field).unwrap_or(false)) => self.get_located_error(
                    format!("Attempted to select nonexistent field {field_text} from the record\n{record_text}"),
                    "\n",
                    self.format_node_location(node),
                ),
                Some(FunctionClass::Tuple) => {
                    value_error(format!("Attempted to apply function with integer domain to the non-integer argument {field_text}"))
                }
                _ => error,
            },
            _ => self.get_located_error(
                format!("Attempted to select field {field_text} from a non-record value {record_text}"),
                "\n",
                self.format_node_location(node),
            ),
        }
    }

    #[cold]
    fn apply_non_function(&self, node: &Node, function: &Value, argument: &'static Node, env: &Env, state: &EvalState) -> CheckResult<Value> {
        let Value::Lambda(lambda) = function else {
            return Err(self.get_non_function_error(node, function));
        };
        let argument = self.evaluate_ref(argument, env, state)?;
        self.apply_lambda(function, lambda, &argument)
    }

    // TLC's SetEnumValue keeps the order it was built in until something normalizes it in place, so only the expression that builds a set shows that order.
    #[cold]
    fn get_set_order(&self, node: &'static Node, env: &Env, state: &EvalState) -> CheckResult<Option<SetOrder>> {
        match &node.kind {
            NodeKind::Hoisted { node: inner, .. } => self.get_set_order(inner, &None, &EvalState::constant()),
            NodeKind::StateHoisted { node: inner, .. } => self.get_set_order(inner, env, state),
            NodeKind::Value(Value::Set(elements)) if self.interner.is_boolean_set(elements) => Ok(Some(SetOrder { elements: elements.to_vec(), is_normalized: true })),
            NodeKind::SetEnumeration(elements) => Ok(Some(SetOrder { elements: self.evaluate_list(elements, env, state)?, is_normalized: false })),
            NodeKind::SetMap { bounds, mapped } => {
                let mut elements = vec![];
                self.for_each_binding(bounds, env, state, |bound_env: &Env| {
                    elements.push(self.evaluate(mapped, bound_env, state)?);
                    Ok(false)
                })?;
                Ok(Some(SetOrder { elements, is_normalized: false }))
            }
            NodeKind::SetFilter { bound, .. } => {
                if !matches!(self.evaluate(&bound.set, env, state)?, Value::Set(_) | Value::Interval(..)) {
                    return Ok(None);
                }
                Ok(match self.evaluate(node, env, state)? {
                    Value::Set(elements) => Some(SetOrder { elements: elements.to_vec(), is_normalized: true }),
                    _ => None,
                })
            }
            NodeKind::Builtin { builtin: builtin @ (Builtin::Cup | Builtin::Cap | Builtin::SetMinus), args } => self.get_operation_order(*builtin, args, env, state),
            NodeKind::Builtin { builtin: Builtin::Union, args } => {
                let sets = match &args[0].kind {
                    NodeKind::SetEnumeration(sets) => sets,
                    NodeKind::Hoisted { node: inner, .. } | NodeKind::StateHoisted { node: inner, .. } => match &inner.kind {
                        NodeKind::SetEnumeration(sets) => sets,
                        _ => return Ok(None),
                    },
                    _ => return Ok(None),
                };
                let mut elements: Vec<Value> = vec![];
                for set in sets.iter() {
                    let Some(order) = self.get_set_order(set, env, state)? else {
                        return Ok(None);
                    };
                    for element in order.elements {
                        if !search_like_tlc(&elements, &element, false)? {
                            elements.push(element);
                        }
                    }
                }
                Ok(Some(SetOrder { elements, is_normalized: false }))
            }
            _ => Ok(None),
        }
    }

    #[cold]
    fn get_operation_order(&self, builtin: Builtin, args: &'static [Node], env: &Env, state: &EvalState) -> CheckResult<Option<SetOrder>> {
        let left = self.evaluate(&args[0], env, state)?;
        let right = self.evaluate(&args[1], env, state)?;
        let is_reducible = |value: &Value| matches!(value, Value::Set(_) | Value::Interval(..)) || get_unnormalized(value).is_some();
        let receiver = match (is_reducible(&left), is_reducible(&right)) {
            (true, _) => 0,
            (false, true) if builtin != Builtin::SetMinus => 1,
            _ => return Ok(None),
        };
        if !matches!([&left, &right][receiver], Value::Set(_)) {
            return Ok(None);
        }
        let Some(order) = self.get_set_order(&args[receiver], env, state)? else {
            return Ok(None);
        };
        let other = if receiver == 0 { &right } else { &left };
        if builtin == Builtin::Cup {
            if order.elements.is_empty() {
                return self.get_set_order(&args[1 - receiver], env, state);
            }
            let Value::Set(added) = other else {
                return Ok(None);
            };
            let mut elements = order.elements.clone();
            for element in added.iter() {
                if !search_like_tlc(&order.elements, element, order.is_normalized)? {
                    elements.push(element.clone());
                }
            }
            return Ok(Some(SetOrder { elements, is_normalized: false }));
        }
        let other_order = self.get_set_order(&args[1 - receiver], env, state)?;
        let mut elements = vec![];
        for element in order.elements {
            let is_member = match &other_order {
                Some(other_order) => search_like_tlc(&other_order.elements, &element, other_order.is_normalized)?,
                None => is_element_of(&element, other)?,
            };
            if is_member == (builtin == Builtin::Cap) {
                elements.push(element);
            }
        }
        Ok(Some(SetOrder { elements, is_normalized: order.is_normalized }))
    }

    #[cold]
    fn search_in_order(&self, error: CheckError, elements: &[Value], set: &'static Node, env: &Env, state: &EvalState) -> CheckResult<bool> {
        if error.kind == CheckErrorKind::Evaluation {
            return Err(error);
        }
        let Ok(Some(order)) = self.evaluate_deferred(true, || self.get_set_order(set, env, state)) else {
            return Err(error);
        };
        for element in elements {
            match search_like_tlc(&order.elements, element, order.is_normalized) {
                Ok(true) => {}
                Ok(false) => return Ok(false),
                Err(failure) if failure.kind == CheckErrorKind::Evaluation => return Err(failure),
                Err(_) => return Err(error),
            }
        }
        Ok(true)
    }

    // TLC's FcnRcdValue#select tests the keys of a short domain with equals in stored order, which @@ builds from its operands' orders.
    #[cold]
    fn get_ordered_application_error(&self, error: CheckError, node: &'static Node, function: &Value, argument: &Value, env: &Env, state: &EvalState) -> CheckError {
        let Value::Function(function) = function else {
            return error;
        };
        if function.class != Some(FunctionClass::Enumerated) || function.domain.len() >= LINEAR_SEARCH_THRESHOLD {
            return error;
        }
        self.get_ordered_failure(error, || {
            let Some(keys) = self.get_domain_order(node, env, state)? else {
                return Ok(());
            };
            for key in &keys {
                if is_equal_like_tlc(key, argument)? {
                    break;
                }
            }
            Ok(())
        })
    }

    #[cold]
    fn get_domain_order(&self, node: &'static Node, env: &Env, state: &EvalState) -> CheckResult<Option<Vec<Value>>> {
        match &node.kind {
            NodeKind::Hoisted { node: inner, .. } => self.get_domain_order(inner, &None, &EvalState::constant()),
            NodeKind::StateHoisted { node: inner, .. } => self.get_domain_order(inner, env, state),
            NodeKind::Builtin { builtin: Builtin::SingletonFunction, args } => Ok(Some(vec![self.evaluate(&args[0], env, state)?])),
            NodeKind::Builtin { builtin: Builtin::SetToBag, .. } => Ok(match self.evaluate(node, env, state)? {
                Value::Function(bag) => Some(bag.domain.to_vec()),
                _ => None,
            }),
            NodeKind::Builtin { builtin: Builtin::Merge, args } => {
                let (Some(mut keys), Some(added)) = (self.get_domain_order(&args[0], env, state)?, self.get_domain_order(&args[1], env, state)?) else {
                    return Ok(None);
                };
                let length = keys.len();
                for key in added {
                    let mut is_present = false;
                    for existing in &keys[..length] {
                        if is_equal_like_tlc(&key, existing)? {
                            is_present = true;
                            break;
                        }
                    }
                    if !is_present {
                        keys.push(key);
                    }
                }
                Ok(Some(keys))
            }
            _ => Ok(None),
        }
    }

    fn apply_set_operator(&self, builtin: Builtin, args: &'static [Node], left: Value, right: Value, env: &Env, state: &EvalState) -> CheckResult<Value> {
        let set_operator = match builtin {
            Builtin::Cup => SetOperator::Cup,
            Builtin::Cap => SetOperator::Cap,
            _ => SetOperator::Minus,
        };
        let is_reducible = |value: &Value| matches!(value, Value::Set(_) | Value::Interval(..)) || get_unnormalized(value).is_some();
        let (left, right) = if set_operator != SetOperator::Minus && !is_reducible(&left) && is_reducible(&right) {
            (right, left)
        } else {
            (left, right)
        };
        let is_empty_reducible = match &left {
            Value::Set(elements) => elements.is_empty(),
            Value::Interval(low, high) => low > high,
            _ => false,
        };
        if set_operator == SetOperator::Cup && is_empty_reducible {
            return Ok(right);
        }
        if !is_reducible(&left) || set_operator == SetOperator::Cup && !is_reducible(&right) {
            return Ok(create_lazy(LazyKind::Operation(set_operator, left, right)));
        }
        let Some((elements, _)) = get_unnormalized(&left) else {
            return match get_operation_elements(set_operator, &left, &right) {
                Ok(elements) => Ok(Value::Set(Rc::new(elements))),
                Err(error) => Err(self.get_ordered_failure(error, || self.get_operation_order(builtin, args, env, state).map(|_order| ()))),
            };
        };
        // TLC's SetEnumValue#cup, #cap and #diff walk an unnormalized set in written order and leave the result unnormalized.
        let mut kept = vec![];
        if set_operator == SetOperator::Cup {
            kept.extend_from_slice(elements);
            for element in to_finite_set(&right)?.iter() {
                if !is_element_of(element, &left)? {
                    kept.push(element.clone());
                }
            }
        } else {
            for element in elements {
                if is_element_of(element, &right)? == (set_operator == SetOperator::Cap) {
                    kept.push(element.clone());
                }
            }
        }
        create_literal_set(kept, &self.has_unnormalized)
    }

    // TLC.java:89 deep-normalizes PrintT's argument, so a lazy set over a set TLC cannot normalize fails only there.
    fn evaluate_printed(&self, node: &'static Node, env: &Env, state: &EvalState) -> CheckResult<Value> {
        let value = match &node.kind {
            NodeKind::Hoisted { node: inner, .. } => self.evaluate_printed(inner, &None, &EvalState::constant()),
            NodeKind::StateHoisted { node: inner, .. } => self.evaluate_printed(inner, env, state),
            NodeKind::Product(factors) => self.evaluate_list(factors, env, state).map(|sets| create_lazy(LazyKind::Product(sets))),
            NodeKind::FunctionSet(nodes) => self
                .evaluate(&nodes[0], env, state)
                .and_then(|domain| Ok(create_lazy(LazyKind::FunctionSet(domain, self.evaluate(&nodes[1], env, state)?)))),
            NodeKind::RecordSet { names, values } => {
                self.evaluate_list(values, env, state).map(|sets| create_lazy(LazyKind::RecordSet(names.to_vec(), sets)))
            }
            NodeKind::Builtin { builtin: builtin @ (Builtin::Cup | Builtin::Cap | Builtin::SetMinus), args } => self.evaluate(&args[0], env, state).and_then(|left| {
                let right = self.evaluate(&args[1], env, state)?;
                self.apply_set_operator(*builtin, args, left, right, env, state)
            }),
            _ => return self.evaluate(node, env, state),
        };
        value.map_err(|error| self.add_frame(error, Frame::Node(node)))
    }

    #[cold]
    fn get_ordered_failure(&self, error: CheckError, find: impl FnOnce() -> CheckResult<()>) -> CheckError {
        if error.kind == CheckErrorKind::Evaluation {
            return error;
        }
        match self.evaluate_deferred(true, find) {
            Err(failure) if failure.kind == CheckErrorKind::Evaluation => failure,
            _ => error,
        }
    }

    #[cold]
    fn get_non_function_error(&self, node: &Node, value: &Value) -> CheckError {
        let message = format!("A non-function ({}) was applied as a function.", get_kind_string(value));
        self.get_located_error(message, "\n", self.format_node_location(node))
    }

    #[cold]
    fn get_junction_error(&self, node: &Node, is_and: bool, prefix_ends: &[Point], index: usize, operand: &Node, value: &Value) -> CheckError {
        let (module, range) = match (self.get_node_module(node), node.location.range) {
            (Ok(module), Some(range)) => (module, range),
            (Err(error), _) => return error,
            (_, None) => return unsupported("an expression without a source range"),
        };
        let ordered = &self.ordered[module];
        let tokens = &ordered.tokens;
        let start = &tokens[range.start as usize];
        if start.line == node.location.line && start.column == node.location.column {
            let form = if is_and { "a formula in a conjunction" } else { "a formula in a disjunction" };
            return self.get_non_boolean_error(value, form, "\n", self.describe_node(operand));
        }
        let end = prefix_ends.get(index.max(1) - 1).copied().unwrap_or_else(|| {
            let token = &tokens[range.end as usize];
            Point { line: token.line, column: token.end_column }
        });
        evaluation_error(format!(
            "Attempted to evaluate an expression of form P {} Q when {} was\n{}.\nline {}, col {} to line {}, col {} of module {}",
            if is_and { "/\\" } else { "\\/" },
            if index == 0 { "P" } else { "Q" },
            get_kind_string(value),
            start.line,
            start.column,
            end.line,
            end.column,
            ordered.file
        ))
    }

    #[cold]
    fn get_non_boolean_error(&self, value: &Value, form: &str, separator: &str, location: CheckResult<String>) -> CheckError {
        let message = format!("A non-boolean expression ({}) was used as {form}.", get_kind_string(value));
        self.get_located_error(message, separator, location)
    }

    pub fn get_bound_sets(&self, bounds: &'static [CompiledBound], env: &Env, state: &EvalState) -> CheckResult<Vec<Rc<Vec<Value>>>> {
        self.collect_bound_sets(bounds, env, state, Self::get_bound_elements)
    }

    fn collect_bound_sets(
        &self,
        bounds: &'static [CompiledBound],
        env: &Env,
        state: &EvalState,
        get_elements: fn(&Self, &CompiledBound, &Value) -> CheckResult<Rc<Vec<Value>>>,
    ) -> CheckResult<Vec<Rc<Vec<Value>>>> {
        let mut sets: Vec<Rc<Vec<Value>>> = Vec::with_capacity(bounds.len());
        for bound in bounds {
            if let (true, Some(shared)) = (bound.shares_set, sets.last()) {
                sets.push(shared.clone());
                continue;
            }
            let set = self.evaluate(&bound.set, env, state)?;
            sets.push(get_elements(self, bound, &set)?);
        }
        Ok(sets)
    }

    pub fn evaluate_bound_sets(&self, bounds: &'static [CompiledBound], env: &Env, state: &EvalState) -> CheckResult<Vec<Value>> {
        let mut sets: Vec<Value> = Vec::with_capacity(bounds.len());
        for bound in bounds {
            let set = match (bound.shares_set, sets.last()) {
                (true, Some(shared)) => shared.clone(),
                _ => self.evaluate(&bound.set, env, state)?,
            };
            sets.push(set);
        }
        Ok(sets)
    }

    pub fn for_each_binding<Visit: FnMut(&Env) -> CheckResult<bool>>(
        &self,
        bounds: &'static [CompiledBound],
        env: &Env,
        state: &EvalState,
        mut visit: Visit,
    ) -> CheckResult<bool> {
        if bounds.len() == 1 {
            let set = self.evaluate(&bounds[0].set, env, state)?;
            return self.visit_elements(&bounds[0], &set, env, visit);
        }
        let sets = self.get_bound_sets(bounds, env, state)?;
        self.visit_bindings(bounds, &sets, bounds.len(), env, &mut visit)
    }

    fn visit_elements<Visit: FnMut(&Env) -> CheckResult<bool>>(
        &self,
        bound: &CompiledBound,
        set: &Value,
        env: &Env,
        mut visit: Visit,
    ) -> CheckResult<bool> {
        let pattern = bound.pattern;
        let mut bound_env = None;
        if let Value::Interval(low, high) = set {
            let size = get_interval_size(*low, *high)?;
            for offset in 0..size as i32 {
                self.rebind_pattern(pattern, &Value::Int(low + offset), env, &mut bound_env)?;
                if visit(&bound_env)? {
                    return Ok(true);
                }
            }
            return Ok(false);
        }
        for element in self.get_bound_elements(bound, set)?.iter() {
            self.rebind_pattern(pattern, element, env, &mut bound_env)?;
            if visit(&bound_env)? {
                return Ok(true);
            }
        }
        Ok(false)
    }

    pub fn visit_bindings(
        &self,
        bounds: &'static [CompiledBound],
        sets: &[Rc<Vec<Value>>],
        index: usize,
        env: &Env,
        visit: &mut dyn FnMut(&Env) -> CheckResult<bool>,
    ) -> CheckResult<bool> {
        if index == 0 {
            return visit(env);
        }
        let mut bound_env = None;
        for element in sets[index - 1].iter() {
            self.rebind_pattern(bounds[index - 1].pattern, element, env, &mut bound_env)?;
            if self.visit_bindings(bounds, sets, index - 1, &bound_env, visit)? {
                return Ok(true);
            }
        }
        Ok(false)
    }

    pub fn bind_pattern(&self, pattern: Pattern, element: &Value, env: &Env) -> CheckResult<Env> {
        match pattern {
            Pattern::Name => Ok(push(env, Binding::Value(element.clone()))),
            Pattern::Tuple(count) => {
                let Some(elements) = get_sequence_elements(element).filter(|elements| elements.len() == count) else {
                    return Err(tlc_error("TLC's error for a tuple pattern that does not match"));
                };
                let mut current = env.clone();
                for item in elements {
                    current = push(&current, Binding::Value(item.clone()));
                }
                Ok(current)
            }
        }
    }

    pub fn rebind_pattern(&self, pattern: Pattern, element: &Value, env: &Env, bound_env: &mut Env) -> CheckResult<()> {
        match pattern {
            Pattern::Name => {
                if let Some(node) = bound_env.as_mut().and_then(Rc::get_mut) {
                    node.binding = Binding::Value(element.clone());
                    return Ok(());
                }
            }
            Pattern::Tuple(count) => {
                if let Some(elements) = get_sequence_elements(element).filter(|elements| elements.len() == count) {
                    if is_owned_chain(bound_env, count) {
                        let mut current = bound_env;
                        for item in elements.iter().rev() {
                            let node = current.as_mut().and_then(Rc::get_mut).expect("an owned binding");
                            node.binding = Binding::Value(item.clone());
                            current = &mut node.parent;
                        }
                        return Ok(());
                    }
                }
            }
        }
        *bound_env = self.bind_pattern(pattern, element, env)?;
        Ok(())
    }

    fn visit_function_bindings(
        &self,
        bounds: &'static [CompiledBound],
        sets: &[Rc<Vec<Value>>],
        index: usize,
        env: &Env,
        elements: &mut Vec<Value>,
        visit: &mut dyn FnMut(&Env, &[Value]) -> CheckResult<()>,
    ) -> CheckResult<()> {
        if index == 0 {
            return visit(env, elements);
        }
        let mut bound_env = None;
        for element in sets[index - 1].iter() {
            self.rebind_pattern(bounds[index - 1].pattern, element, env, &mut bound_env)?;
            elements[index - 1] = element.clone();
            self.visit_function_bindings(bounds, sets, index - 1, &bound_env, elements, visit)?;
        }
        Ok(())
    }

    #[inline]
    #[allow(clippy::too_many_arguments)]
    fn construct_unary_function(
        &self,
        bound: &'static CompiledBound,
        set: &Value,
        body: &'static Node,
        is_recursive: bool,
        is_converted: bool,
        env: &Env,
        state: &EvalState,
    ) -> CheckResult<Value> {
        let class = get_unary_function_class(set, is_recursive || self.is_keeping_lazy.get());
        if !is_recursive && matches!(bound.pattern, Pattern::Name) && matches!(set, Value::Lazy(_)) && !is_tlc_enumerable(set) && !is_effectful(set) {
            if let Some(lambda) = self.create_lambda(bound, set, body, env, state) {
                return Ok(lambda);
            }
        }
        let is_deferred = matches!(class, Some(FunctionClass::Lambda { .. })) && !(is_converted && class == Some(FunctionClass::Lambda { domain: LambdaDomain::Interval }));
        if is_deferred && get_unnormalized(set).is_some() {
            return Err(unsupported("TLC's lazy function over a set it cannot normalize"));
        }
        let (domain, values) = self.evaluate_deferred(is_deferred, || {
            let domain = self.get_quantifier_elements(set).map_err(|error| hide_lazy_domain_error(set, error))?;
            let mut values = Vec::with_capacity(domain.len());
            let mut bound_env = None;
            for element in domain.iter() {
                self.rebind_pattern(bound.pattern, element, env, &mut bound_env)?;
                values.push(self.evaluate(body, &bound_env, state).map_err(hide_lazy_body_error)?);
            }
            Ok((domain, values))
        })?;
        Ok(Value::Function(Rc::new(FunctionValue { domain, range: values, class, is_written: false })))
    }

    fn create_lambda(&self, bound: &'static CompiledBound, set: &Value, body: &'static Node, env: &Env, state: &EvalState) -> Option<Value> {
        let captured = match (body.level, state.current, state.next, state.is_primed) {
            (Level::Constant, ..) => None,
            (Level::State, StateRef::Full(current), StateRef::Empty, false) => Some(current.into()),
            _ => return None,
        };
        let body = LambdaBody { evaluator: self as *const Evaluator, body, env: env.clone(), state: captured, is_keeping_lazy: self.is_keeping_lazy.get() };
        Some(Value::Lambda(Rc::new(LambdaValue { parameter: bound.name, domain: set.clone(), body: Rc::new(body), excepts: vec![] })))
    }

    fn apply_lambda(&self, function: &Value, lambda: &LambdaValue, argument: &Value) -> CheckResult<Value> {
        for (key, value) in lambda.excepts.iter().rev() {
            if is_equal_like_tlc(key, argument)? {
                return Ok(value.clone());
            }
        }
        if !is_element_of(argument, &lambda.domain)? {
            let texts = get_message_text(function).and_then(|function_text| Ok((function_text, get_message_text(argument)?)));
            return Err(match texts {
                Ok((function_text, argument_text)) => value_error(format!(
                    "In applying the function\n{function_text},\nthe first argument is:\n{argument_text}\nwhich is not in its domain.\n"
                )),
                Err(error) => error,
            });
        }
        lambda.body.apply(argument, Some(self.is_keeping_lazy.get()))
    }

    #[cold]
    #[allow(clippy::too_many_arguments)]
    fn update_lambda_except(
        &self,
        function: &Value,
        lambda: &LambdaValue,
        keys: &[Value],
        update: &'static ExceptUpdate,
        env: &Env,
        state: &EvalState,
        is_found: &mut bool,
    ) -> CheckResult<Value> {
        let Some(selected) = self.select_lambda(lambda, &keys[0])? else {
            return Ok(function.clone());
        };
        let new = self.update_except(&selected, &keys[1..], update, env, state, is_found)?;
        if !*is_found {
            return Ok(function.clone());
        }
        let mut excepts = lambda.excepts.clone();
        excepts.push((keys[0].clone(), new));
        Ok(Value::Lambda(Rc::new(LambdaValue { parameter: lambda.parameter, domain: lambda.domain.clone(), body: lambda.body.clone(), excepts })))
    }

    // TLC's EXCEPT reads the old value with FcnLambdaValue#select, which skips a key outside the domain instead of failing.
    fn select_lambda(&self, lambda: &LambdaValue, argument: &Value) -> CheckResult<Option<Value>> {
        for (key, value) in lambda.excepts.iter().rev() {
            if is_equal_like_tlc(key, argument)? {
                return Ok(Some(value.clone()));
            }
        }
        if !is_element_of(argument, &lambda.domain)? {
            return Ok(None);
        }
        lambda.body.apply(argument, None).map(Some)
    }

    fn get_constructed_domain(&self, node: &'static Node, env: &Env, state: &EvalState) -> CheckResult<Option<Value>> {
        let (construction, is_hoisted) = match &node.kind {
            NodeKind::Hoisted { node: inner, value } => match value[usize::from(self.is_keeping_lazy.get())].get() {
                Some(Value::Function(function)) if !matches!(function.class, Some(FunctionClass::Lambda { .. })) => return Ok(None),
                _ => (&**inner, true),
            },
            _ => (node, false),
        };
        let NodeKind::FunctionConstruction { bounds, body, is_recursive } = &construction.kind else {
            return Ok(None);
        };
        if bounds.len() != 1 {
            return Ok(None);
        }
        let constant = EvalState::constant();
        let (env, state) = if is_hoisted { (&None, &constant) } else { (env, state) };
        let set = self.evaluate(&bounds[0].set, env, state).map_err(|error| self.add_domain_frame(error, node))?;
        if *is_recursive || self.is_keeping_lazy.get() || matches!(set, Value::Lazy(_)) && get_unnormalized(&set).is_none() {
            return Ok(Some(set));
        }
        if is_hoisted {
            return Ok(None);
        }
        let function = self.construct_unary_function(&bounds[0], &set, body, false, false, env, state)?;
        get_domain(&function).map(Some)
    }

    fn get_excepted_domain(&self, node: &'static Node, env: &Env, state: &EvalState) -> CheckResult<Option<Value>> {
        match &node.kind {
            NodeKind::Hoisted { node: inner, .. } => self.get_excepted_domain(inner, env, state),
            NodeKind::Except { function, .. } => match &function.kind {
                NodeKind::Except { .. } => self.get_excepted_domain(function, env, state),
                _ => self.get_constructed_domain(function, env, state),
            },
            _ => Ok(None),
        }
    }

    // TLC's FcnLambdaValue#equals converts its left operand only after evaluating both operands.
    fn evaluate_converted_equality(&self, args: &'static [Node], env: &Env, state: &EvalState) -> CheckResult<Value> {
        let NodeKind::Definition(id) = args[0].kind else {
            unreachable!("a converted equality compares a function definition");
        };
        let definition = &self.definitions[id];
        if definition.level != Level::Constant || definition.constant.get().is_some() || !matches!(definition.body.kind, NodeKind::FunctionConstruction { .. }) {
            return Ok(Value::Bool(is_equal_like_tlc(&*self.evaluate_ref(&args[0], env, state)?, &*self.evaluate_ref(&args[1], env, state)?)?));
        }
        let effects = self.effects.get();
        self.is_converting.set(true);
        let left = self.evaluate(&args[0], env, state);
        self.is_converting.set(false);
        let left = left?;
        let converted_effects = self.effects.get();
        let right = self.evaluate_ref(&args[1], env, state)?;
        if converted_effects != effects && self.effects.get() != converted_effects {
            return Err(unsupported("TLC's lazy evaluation of a function whose body or domain has effects"));
        }
        Ok(Value::Bool(is_equal_like_tlc(&left, &right)?))
    }

    #[cold]
    fn construct_converted_function(&self, bound: &'static CompiledBound, body: &'static Node, is_recursive: bool, env: &Env, state: &EvalState) -> CheckResult<Value> {
        let set = self.evaluate_deferred(true, || self.evaluate(&bound.set, env, state))?;
        self.construct_unary_function(bound, &set, body, is_recursive, true, env, state)
    }

    #[inline(always)]
    pub(super) fn evaluate_deferred<T>(&self, is_deferred: bool, evaluate: impl FnOnce() -> CheckResult<T>) -> CheckResult<T> {
        let saved = self.is_deferring_effects.get();
        self.is_deferring_effects.set(saved || is_deferred);
        let result = evaluate();
        self.is_deferring_effects.set(saved);
        result
    }

    #[cold]
    #[inline(never)]
    fn get_ordered_membership(&self, element: &Value, set: &Value) -> CheckResult<bool> {
        self.with_ordered_predicates(set, collect_member_predicates, || is_element_of(element, set))
    }

    // TLC's SetPredValue.equals enumerates a filter in place, so an equality that stopped at a deferred effect runs again in that order.
    #[cold]
    fn get_ordered_equality(&self, left: &Value, right: &Value, error: CheckError) -> CheckResult<bool> {
        match (left, right) {
            (Value::Lazy(_), set) | (set, Value::Lazy(_)) if error.kind == CheckErrorKind::Unsupported && error.message.ends_with(DEFERRED_EFFECT_MESSAGE) && !matches!(set, Value::Lazy(_)) => {
                let lazy = if matches!(left, Value::Lazy(_)) { left } else { right };
                self.with_ordered_predicates(lazy, collect_ordered_predicates, || is_equal_like_tlc(left, right))
            }
            _ => Err(error),
        }
    }

    fn record_effect(&self) -> CheckResult<()> {
        if self.is_deferring_effects.get() {
            self.did_defer_effect.set(true);
            return Err(unsupported(DEFERRED_EFFECT_MESSAGE));
        }
        self.effects.set(self.effects.get() + 1);
        Ok(())
    }

    #[inline(never)]
    pub fn construct_function(
        &self,
        bounds: &'static [CompiledBound],
        body: &'static Node,
        is_recursive: bool,
        env: &Env,
        state: &EvalState,
    ) -> CheckResult<Value> {
        if bounds.len() == 1 {
            let set = self.evaluate(&bounds[0].set, env, state)?;
            return self.construct_unary_function(&bounds[0], &set, body, is_recursive, false, env, state);
        }
        let set_values = self.evaluate_bound_sets(bounds, env, state)?;
        // Tool.java:2366 converts a function eagerly only when every domain is Reducible, and an unnormalized SetEnumValue is.
        let is_lazy = set_values.iter().any(|set| matches!(set, Value::Lazy(_)) && get_unnormalized(set).is_none());
        let is_lambda = is_recursive || self.is_keeping_lazy.get() || is_lazy;
        if is_lambda && set_values.iter().any(|set| get_unnormalized(set).is_some()) {
            return Err(unsupported("TLC's lazy function over a set it cannot normalize"));
        }
        let mut keys = vec![];
        let mut values = vec![];
        self.evaluate_deferred(is_lambda, || {
            let mut sets: Vec<Rc<Vec<Value>>> = Vec::with_capacity(bounds.len());
            for (bound, set) in bounds.iter().zip(set_values.iter()) {
                if let (true, Some(shared)) = (bound.shares_set, sets.last()) {
                    sets.push(shared.clone());
                    continue;
                }
                sets.push(self.get_quantifier_elements(set).map_err(|error| hide_lazy_domain_error(set, error))?);
            }
            let mut elements = vec![Value::Bool(false); bounds.len()];
            self.visit_function_bindings(bounds, &sets, bounds.len(), env, &mut elements, &mut |bound_env, elements| {
                keys.push(if elements.len() == 1 { elements[0].clone() } else { self.interner.create_tuple(elements.to_vec()) });
                values.push(self.evaluate(body, bound_env, state).map_err(hide_lazy_body_error)?);
                Ok(())
            })
        })?;
        let domain = if is_lazy { LambdaDomain::LazyArgumentLists } else { LambdaDomain::EnumeratedArgumentLists };
        create_function(keys, values, Some(if is_lambda { FunctionClass::Lambda { domain } } else { FunctionClass::Enumerated }), false)
    }

    pub fn get_lazy_function(&self, function: &'static Node, env: &Env) -> Option<LazyFunction> {
        match &function.kind {
            NodeKind::FunctionConstruction { bounds, body, .. } => Some((bounds, body, env.clone(), true)),
            NodeKind::Hoisted { node, value } if value[1].get().is_none() => self.get_lazy_function(node, env),
            NodeKind::Definition(id) => {
                let definition = &self.definitions[*id];
                if definition.level == Level::Constant && definition.taint == Taint::Pure || definition.constant.get().is_some() {
                    return None;
                }
                let (bounds, body, function_env, is_fresh) = self.get_lazy_function(definition.body, &None)?;
                Some((bounds, body, function_env, is_fresh && definition.level != Level::Constant))
            }
            NodeKind::Local(index) => {
                let (thunk, thunk_env) = match get_binding(env, *index) {
                    Binding::Thunk(thunk) => (thunk, thunk.env.clone()),
                    Binding::Function(function) => (function, get_function_env(function)),
                    _ => return None,
                };
                if thunk.value.borrow().is_some() {
                    return None;
                }
                let found = self.get_lazy_function(thunk.node, &thunk_env)?;
                thunk.is_kept_lazy.set(thunk.is_cached);
                Some(found)
            }
            _ => None,
        }
    }

    pub fn apply_lazy_function(
        &self,
        application: &'static Node,
        env: &Env,
        state: &EvalState,
    ) -> CheckResult<Option<LazyFunction>> {
        let NodeKind::FunctionApplication { function, argument } = &application.kind else {
            return Ok(None);
        };
        let found = match self.get_lazy_function(function, env) {
            Some(found) => Some(found),
            None => self.apply_lazy_function(function, env, state)?,
        };
        let Some((bounds, body, function_env, is_fresh)) = found else {
            return Ok(None);
        };
        let NodeKind::FunctionConstruction { bounds: inner_bounds, body: inner_body, .. } = &body.kind else {
            return Ok(None);
        };
        let sets = self.evaluate_bound_sets(bounds, &function_env, state)?;
        let argument = self.evaluate(argument, env, state)?;
        let bound_env = self.bind_lazy_argument(bounds, body, &sets, &argument, &function_env, state, is_fresh, None)?;
        Ok(Some((inner_bounds, inner_body, bound_env, is_fresh)))
    }

    #[allow(clippy::too_many_arguments)]
    pub fn bind_lazy_argument(
        &self,
        bounds: &'static [CompiledBound],
        body: &'static Node,
        sets: &[Value],
        argument: &Value,
        env: &Env,
        state: &EvalState,
        is_fresh: bool,
        action_function: Option<&Node>,
    ) -> CheckResult<Env> {
        let outside = || tlc_error("TLC's error for applying a function definition outside its domain");
        if bounds.len() == 1 {
            let is_member = match is_element_of(argument, &sets[0]) {
                Err(error) if is_fresh => self.search_in_order(error, std::slice::from_ref(argument), &bounds[0].set, env, state)?,
                is_member => is_member?,
            };
            if !is_member {
                if !is_fresh {
                    return Err(unsupported("TLC's error for applying a function it may have converted outside its domain"));
                }
                return Err(self.get_outside_domain_error(&bounds[0], body, &sets[0], argument, env, state, action_function));
            }
            return self.bind_pattern(bounds[0].pattern, argument, env);
        }
        let Some(elements) = get_sequence(argument).filter(|elements| elements.len() == bounds.len()) else {
            return Err(outside());
        };
        for (set, element) in sets.iter().zip(&elements) {
            if !is_element_of(element, set)? {
                return Err(outside());
            }
        }
        let mut bound_env = env.clone();
        for index in (0..bounds.len()).rev() {
            bound_env = self.bind_pattern(bounds[index].pattern, &elements[index], &bound_env)?;
        }
        Ok(bound_env)
    }

    fn evaluate_list(&self, nodes: &'static [Node], env: &Env, state: &EvalState) -> CheckResult<Vec<Value>> {
        let mut values = Vec::with_capacity(nodes.len());
        for node in nodes {
            values.push(self.evaluate(node, env, state)?);
        }
        Ok(values)
    }

    pub fn evaluate(&self, node: &'static Node, env: &Env, state: &EvalState) -> CheckResult<Value> {
        if self.is_tracing.get() {
            return self.evaluate_traced(node, env, state);
        }
        self.evaluate_node::<false>(node, env, state)
    }

    #[cold]
    #[inline(never)]
    fn evaluate_traced(&self, node: &'static Node, env: &Env, state: &EvalState) -> CheckResult<Value> {
        self.evaluate_node::<true>(node, env, state).map_err(|error| self.add_frame(error, Frame::Node(node)))
    }

    #[cold]
    #[inline(never)]
    pub fn add_frame(&self, mut error: CheckError, frame: Frame) -> CheckError {
        if self.is_tracing.get() {
            error.frames.0.push(frame);
        }
        error
    }

    #[cold]
    #[inline(never)]
    pub(super) fn add_domain_frame(&self, error: CheckError, function: &'static Node) -> CheckError {
        let construction = match &function.kind {
            NodeKind::Hoisted { node, .. } => &**node,
            _ => function,
        };
        if matches!(construction.kind, NodeKind::FunctionConstruction { .. }) {
            return self.add_frame(error, Frame::Node(construction));
        }
        if self.is_tracing.get() {
            self.is_untraced.set(true);
        }
        error
    }

    #[cold]
    #[inline(never)]
    pub fn add_prefix_frames(&self, mut error: CheckError, node: &'static Node, prefix_ends: &[Point], index: usize) -> CheckError {
        if self.is_tracing.get() {
            for end in prefix_ends.iter().take(prefix_ends.len().saturating_sub(1)).skip(index.max(1) - 1) {
                error.frames.0.push(Frame::Prefix(node, *end));
            }
        }
        error
    }

    #[inline(always)]
    fn evaluate_node<const IS_TRACED: bool>(&self, node: &'static Node, env: &Env, state: &EvalState) -> CheckResult<Value> {
        match &node.kind {
            NodeKind::Value(value) | NodeKind::Literal(value) => Ok(value.clone()),
            NodeKind::Local(index) => self.read_binding(get_binding(env, *index), state),
            NodeKind::Variable(index) => self.read_variable(*index, Some(node), state),
            NodeKind::EnabledVariable { slot, substitution } => self.evaluate_enabled_variable(*slot, substitution, env, state),
            NodeKind::Definition(id) => self.evaluate_definition(*id, state),
            NodeKind::Call { callee, args, inlined } => {
                if !IS_TRACED {
                    if let Some(body) = inlined.get_or_init(|| self.get_inlined_body(*callee, args, env)) {
                        return self.evaluate(body, env, state);
                    }
                }
                let (body, target) = self.resolve_callee(*callee, args.len(), env)?;
                let bound = self.bind_arguments(args, env, target);
                self.evaluate(body, &bound, state)
            }
            NodeKind::Lambda { .. } | NodeKind::OperatorReference(_) => Err(unsupported("an operator argument used as a value")),
            NodeKind::Builtin { builtin, args } => self.evaluate_builtin(node, *builtin, args, env, state),
            NodeKind::Junction { is_and, operands, prefix_ends } => {
                for (index, operand) in operands.iter().enumerate() {
                    match self.evaluate(operand, env, state) {
                        Ok(Value::Bool(value)) if value != *is_and => return Ok(Value::Bool(!is_and)),
                        Ok(Value::Bool(_)) => {}
                        Ok(value) => {
                            let error = self.get_junction_error(node, *is_and, prefix_ends, index, operand, &value);
                            return Err(if IS_TRACED { self.add_prefix_frames(error, node, prefix_ends, index) } else { error });
                        }
                        Err(error) if IS_TRACED => return Err(self.add_prefix_frames(error, node, prefix_ends, index)),
                        Err(error) => return Err(error),
                    }
                }
                Ok(Value::Bool(*is_and))
            }
            NodeKind::Prime(inner) => {
                if state.is_primed {
                    return Err(unsupported("a doubly primed expression"));
                }
                let primed = EvalState { is_primed: true, ..*state };
                self.evaluate(inner, env, &primed)
            }
            NodeKind::Unchanged(inner) => {
                let before = self.evaluate(inner, env, state)?;
                let primed = EvalState { is_primed: true, ..*state };
                let after = self.evaluate(inner, env, &primed)?;
                Ok(Value::Bool(values_equal(&before, &after)?))
            }
            NodeKind::If(nodes) => match self.evaluate(&nodes[0], env, state)? {
                Value::Bool(true) => self.evaluate(&nodes[1], env, state),
                Value::Bool(false) => self.evaluate(&nodes[2], env, state),
                value => Err(self.get_non_boolean_error(&value, "the condition of an IF", "\n", self.format_node_location(node))),
            },
            NodeKind::Case { arms, other } => {
                for arm in arms.iter() {
                    match self.evaluate(&arm.0, env, state)? {
                        Value::Bool(true) => return self.evaluate(&arm.1, env, state),
                        Value::Bool(false) => {}
                        value => return Err(self.get_non_boolean_error(&value, "a condition of a CASE", " ", self.describe_node(&arm.0))),
                    }
                }
                match other {
                    Some(other) => self.evaluate(other, env, state),
                    None => Err(self.get_located_error(
                        "Attempted to evaluate a CASE with no conditions true.".to_string(),
                        "\n",
                        self.format_node_location(node),
                    )),
                }
            }
            NodeKind::Let { definitions, body } => {
                let bound = self.bind_let(definitions, env, LetCache::Always);
                self.evaluate(body, &bound, state)
            }
            NodeKind::Quantified { is_exists, bounds, body } => {
                let is_exists = *is_exists;
                let found = self.for_each_binding(bounds, env, state, |bound_env: &Env| match self.evaluate(body, bound_env, state)? {
                    Value::Bool(value) => Ok(value == is_exists),
                    _ => Err(self.get_expected_boolean_error(node)),
                })?;
                Ok(Value::Bool(found == is_exists))
            }
            NodeKind::Choose { pattern, set, body } => {
                let set_value = self.evaluate(set, env, state)?;
                if !is_set_value(&set_value) || is_overridden_set(&set_value) {
                    return Err(evaluation_error(format!(
                        "Attempted to compute the value of an expression of\nform CHOOSE x \\in S: P, but S was not enumerable.\n{}",
                        self.format_node_location(node)?
                    )));
                }
                let mut bound_env = None;
                for element in self.get_quantifier_elements(&set_value)?.iter() {
                    self.rebind_pattern(*pattern, element, env, &mut bound_env)?;
                    match self.evaluate(body, &bound_env, state)? {
                        Value::Bool(true) => return Ok(element.clone()),
                        Value::Bool(false) => {}
                        _ => return Err(self.get_expected_boolean_error(node)),
                    }
                }
                Err(evaluation_error(format!(
                    "Attempted to compute the value of an expression of form\nCHOOSE x \\in S: P, but no element of S satisfied P.\n{}",
                    self.format_node_location(node)?
                )))
            }
            NodeKind::SetEnumeration(elements) => create_literal_set(self.evaluate_list(elements, env, state)?, &self.has_unnormalized),
            NodeKind::SetFilter { bound, predicate, is_effectful } => {
                let set_value = self.evaluate(&bound.set, env, state)?;
                if matches!(set_value, Value::Lazy(_)) && get_unnormalized(&set_value).is_none() {
                    let captured = match (predicate.level, state.current, state.next, state.is_primed) {
                        (Level::Constant, ..) => Some(None),
                        (Level::State, StateRef::Full(current), StateRef::Empty, false) => Some(Some(current.into())),
                        _ => None,
                    };
                    if let Some(captured) = captured {
                        let test = FilterTest {
                            evaluator: self as *const Evaluator,
                            pattern: bound.pattern,
                            predicate,
                            env: env.clone(),
                            state: captured,
                            is_keeping_lazy: self.is_keeping_lazy.get(),
                            has_effects: *is_effectful,
                        };
                        self.check_lazy_operands(&[&set_value])?;
                        return Ok(create_lazy(LazyKind::Filter(set_value, Rc::new(test))));
                    }
                    if !is_tlc_enumerable(&set_value) {
                        return Err(unsupported("a lazy set filter that reads the state"));
                    }
                }
                self.evaluate_deferred(matches!(set_value, Value::Lazy(_)), || {
                    let mut kept = vec![];
                    let mut bound_env = None;
                    for element in self.get_quantifier_elements(&set_value)?.iter() {
                        self.rebind_pattern(bound.pattern, element, env, &mut bound_env)?;
                        match self.evaluate(predicate, &bound_env, state)? {
                            Value::Bool(true) => kept.push(element.clone()),
                            Value::Bool(false) => {}
                            value => return Err(self.get_filter_error(predicate, &set_value, &value)),
                        }
                    }
                    Ok(Value::Set(Rc::new(kept)))
                })
            }
            NodeKind::SetMap { bounds, mapped } => {
                let mut values = vec![];
                self.for_each_binding(bounds, env, state, |bound_env: &Env| {
                    if values.len() == DEFAULT_SET_BOUND {
                        return Err(tlc_error("TLC's error for constructing a set with too many elements"));
                    }
                    values.push(self.evaluate(mapped, bound_env, state)?);
                    Ok(false)
                })?;
                create_literal_set(values, &self.has_unnormalized)
            }
            NodeKind::Tuple(elements) => Ok(self.interner.create_tuple(self.evaluate_list(elements, env, state)?)),
            NodeKind::FunctionConstruction { bounds, body, is_recursive } => {
                if self.is_converting.replace(false) && bounds.len() == 1 {
                    return self.construct_converted_function(&bounds[0], body, *is_recursive, env, state);
                }
                let effects = self.effects.get();
                let function = self.construct_function(bounds, body, *is_recursive, env, state)?;
                let is_lambda = matches!(&function, Value::Function(constructed) if matches!(constructed.class, Some(FunctionClass::Lambda { .. })));
                if is_lambda && self.effects.get() != effects {
                    return Err(unsupported("TLC's lazy evaluation of a function whose body or domain has effects"));
                }
                Ok(function)
            }
            NodeKind::FunctionSet(nodes) => {
                let domain = self.evaluate(&nodes[0], env, state)?;
                let range = self.evaluate(&nodes[1], env, state)?;
                self.check_lazy_operands(&[&domain, &range])?;
                Ok(create_lazy(LazyKind::FunctionSet(domain, range)))
            }
            NodeKind::Record { domain, order, values, is_written } => {
                let values = self.evaluate_list(values, env, state)?;
                let range = order.iter().map(|index| values[*index].clone()).collect();
                Ok(Value::Function(Rc::new(FunctionValue { domain: domain.clone(), range, class: Some(FunctionClass::Record), is_written: *is_written })))
            }
            NodeKind::RecordSet { names, values } => {
                let sets = self.evaluate_list(values, env, state)?;
                self.check_lazy_operands(&sets.iter().collect::<Vec<_>>())?;
                Ok(create_lazy(LazyKind::RecordSet(names.to_vec(), sets)))
            }
            NodeKind::Except { function, updates } => {
                let mut result = self.evaluate(function, env, state)?;
                for update in updates.iter() {
                    let mut is_found = false;
                    result = if update.path.len() == 1 {
                        let key = self.evaluate_except_key(&update.path[0], env, state)?;
                        self.update_except(&result, std::slice::from_ref(&key), update, env, state, &mut is_found)?
                    } else {
                        let mut keys = Vec::with_capacity(update.path.len());
                        for step in update.path.iter() {
                            keys.push(self.evaluate_except_key(step, env, state)?);
                        }
                        self.update_except(&result, &keys, update, env, state, &mut is_found)?
                    };
                    if !is_found {
                        self.record_effect()?;
                        self.has_warned.set(true);
                        self.printer.print(
                            CODE_EXCEPT_APPLIED_TO_UNKNOWN_FIELD,
                            LEVEL_WARNING,
                            &format!(
                                "The EXCEPT was applied to non-existing fields of the value at\n{}",
                                self.format_node_location(function)?
                            ),
                        );
                    }
                }
                Ok(result)
            }
            NodeKind::FunctionApplication { function, argument } => {
                match function.kind {
                    NodeKind::Local(index) => {
                        if let Binding::Value(function_value) = get_binding(env, index) {
                            if !matches!(function_value, Value::Function(_)) {
                                return self.apply_non_function(node, function_value, argument, env, state);
                            }
                            let argument = self.evaluate_ref(argument, env, state)?;
                            return apply_function_like_tlc(function_value, &argument).cloned();
                        }
                    }
                    NodeKind::Variable(_) | NodeKind::FunctionApplication { .. } | NodeKind::FieldAccess { .. } if !IS_TRACED => {
                        if let Some(value) = self.evaluate_plain_function(node, env, state)? {
                            return Ok(value.into_owned());
                        }
                    }
                    _ => {}
                }
                if let Some(function_value) = self.get_state_cached_function(function, env, state) {
                    if !matches!(function_value, Value::Function(_)) {
                        let Value::Lambda(lambda) = &function_value else {
                            return Err(self.get_non_function_error(node, &function_value));
                        };
                        let argument = self.evaluate(argument, env, state)?;
                        return self.apply_lambda(&function_value, lambda, &argument);
                    }
                    let argument = self.evaluate(argument, env, state)?;
                    return apply_function_like_tlc(&function_value, &argument).cloned();
                }
                if let Some((bounds, body, function_env, is_fresh)) = self.get_lazy_function(function, env) {
                    let sets = self.evaluate_kept_lazy(|| self.evaluate_bound_sets(bounds, &function_env, state)).map_err(|error| self.add_domain_frame(error, function))?;
                    let argument = self.evaluate(argument, env, state)?;
                    let bound_env = self.bind_lazy_argument(bounds, body, &sets, &argument, &function_env, state, is_fresh, None)?;
                    self.check_stack()?;
                    // FcnLambdaValue.java:153 evaluates the body under the application's own control (Tool.java:2336).
                    return self.evaluate(body, &bound_env, state);
                }
                if let Some((bounds, body, function_env, is_fresh)) = self.evaluate_kept_lazy(|| self.apply_lazy_function(function, env, state))? {
                    let sets = self.evaluate_kept_lazy(|| self.evaluate_bound_sets(bounds, &function_env, state)).map_err(|error| self.add_domain_frame(error, function))?;
                    let argument = self.evaluate(argument, env, state)?;
                    let bound_env = self.bind_lazy_argument(bounds, body, &sets, &argument, &function_env, state, is_fresh, None)?;
                    return self.evaluate(body, &bound_env, state);
                }
                let function_value = self.evaluate_with_control(true, function, env, state)?;
                if !matches!(function_value, Value::Function(_)) {
                    return self.apply_non_function(node, &function_value, argument, env, state);
                }
                let argument = self.evaluate_ref(argument, env, state)?;
                apply_function_like_tlc(&function_value, &argument)
                    .map_err(|error| self.get_ordered_application_error(get_fresh_lambda_error(function, &function_value, &argument, error), function, &function_value, &argument, env, state))
                    .cloned()
            }
            NodeKind::FieldAccess { record, field } => {
                if let NodeKind::Builtin { builtin: Builtin::TlcGet, args } = &record.kind {
                    if let NodeKind::Literal(Value::Str(key)) | NodeKind::Value(Value::Str(key)) = &args[0].kind {
                        if &*key.text == "config" && !self.is_startup.get() {
                            return self.get_tlc_config_field(field);
                        }
                    }
                }
                let record_value = self.evaluate_ref(record, env, state)?;
                apply_function(&record_value, field).map_err(|error| self.get_field_error(node, &record_value, field, error))
            }
            NodeKind::Product(factors) => {
                let sets = self.evaluate_list(factors, env, state)?;
                self.check_lazy_operands(&sets.iter().collect::<Vec<_>>())?;
                Ok(create_lazy(LazyKind::Product(sets)))
            }
            NodeKind::Enabled(inner) => {
                if state.is_primed {
                    let StateRef::Full(next) = state.next else {
                        return Err(unsupported("ENABLED outside a complete state"));
                    };
                    self.partial_read.set(true);
                    let epoch = self.state_epoch.replace(0);
                    let result = self.is_enabled(inner, env, next);
                    self.state_epoch.set(epoch);
                    return Ok(Value::Bool(result?));
                }
                let StateRef::Full(current) = state.current else {
                    return Err(unsupported("ENABLED outside a complete state"));
                };
                Ok(Value::Bool(self.is_enabled(inner, env, current)?))
            }
            NodeKind::Action { is_angle, action, subscript } => {
                let Value::Bool(is_taken) = self.evaluate(action, env, state)? else {
                    let form = if *is_angle { "<A>_e" } else { "[A]_e" };
                    let message = format!("Attempted to evaluate an expression of form {form}, but A was not a boolean.");
                    return Err(self.get_located_error(message, "\n", self.format_node_location(node)));
                };
                if is_taken != *is_angle {
                    return Ok(Value::Bool(is_taken));
                }
                let before = self.evaluate(subscript, env, state)?;
                let primed = EvalState { is_primed: true, ..*state };
                let after = self.evaluate(subscript, env, &primed)?;
                Ok(Value::Bool(values_equal(&before, &after)? != *is_angle))
            }
            NodeKind::Always(_)
            | NodeKind::Eventually(_)
            | NodeKind::LeadsTo(_)
            | NodeKind::Composition(_)
            | NodeKind::Fairness { .. }
            | NodeKind::Temporal => Err(unsupported(&format!("evaluating the temporal expression at line {}", node.location.line))),
            NodeKind::StateHoisted { node: inner, value } => {
                if !self.is_state_cacheable(state) {
                    return self.evaluate(inner, env, state);
                }
                let key = self.get_state_key(self.is_keeping_lazy.get());
                if let StateCache::Value(cached_key, cached) = &*value.borrow() {
                    if *cached_key == key {
                        return Ok(cached.clone());
                    }
                }
                let effects = self.effects.get();
                let computed = self.evaluate(inner, env, state)?;
                if self.effects.get() == effects {
                    drop(value.replace(StateCache::Value(key, computed.clone())));
                }
                Ok(computed)
            }
            NodeKind::Hoisted { node, value } => {
                let slot = &value[usize::from(self.is_keeping_lazy.get())];
                if let Some(value) = slot.get() {
                    return Ok(value.clone());
                }
                let effects = self.effects.get();
                let computed = self.evaluate(node, &None, &EvalState::constant())?;
                if self.effects.get() == effects {
                    let _ = slot.set(computed.clone());
                }
                Ok(computed)
            }
            NodeKind::Fail(error) => Err(error.clone()),
        }
    }

    fn evaluate_except_key(&self, step: &'static ExceptStep, env: &Env, state: &EvalState) -> CheckResult<Value> {
        match step {
            ExceptStep::Field(name) => Ok(name.clone()),
            ExceptStep::Index(node) => self.evaluate(node, env, state),
        }
    }

    fn update_except(
        &self,
        function: &Value,
        keys: &[Value],
        update: &'static ExceptUpdate,
        env: &Env,
        state: &EvalState,
        is_found: &mut bool,
    ) -> CheckResult<Value> {
        if keys.is_empty() {
            *is_found = true;
            let at_env = push(env, Binding::Value(function.clone()));
            return self.evaluate(&update.value, &at_env, state);
        }
        let Value::Function(function_value) = function else {
            let Value::Lambda(lambda) = function else {
                return Err(get_except_error(function));
            };
            return self.update_lambda_except(function, lambda, keys, update, env, state, is_found);
        };
        let Some(index) = find_except_index(function_value, &keys[0])? else {
            if matches!(function_value.class, Some(FunctionClass::Lambda { domain: LambdaDomain::EnumeratedArgumentLists | LambdaDomain::LazyArgumentLists }))
                && get_sequence_elements(&keys[0]).is_none()
            {
                return Err(get_argument_list_error(function, &keys[0]));
            }
            let is_scalar = matches!(keys[0], Value::Int(_) | Value::Str(_) | Value::Bool(_));
            if matches!(function_value.class, Some(FunctionClass::Lambda { domain: LambdaDomain::Lazy | LambdaDomain::LazyArgumentLists }))
                && (function_value.domain.is_empty() || !is_scalar)
            {
                return Err(unsupported("TLC's membership test of an EXCEPT key in the lazy domain of a function"));
            }
            return Ok(function.clone());
        };
        let new = self.update_except(&function_value.range[index], &keys[1..], update, env, state, is_found)?;
        Ok(set_function_value(function_value, index, new))
    }

    fn evaluate_builtin(&self, node: &Node, builtin: Builtin, args: &'static [Node], env: &Env, state: &EvalState) -> CheckResult<Value> {
        match builtin {
            Builtin::And | Builtin::Or | Builtin::Implies => {
                let form = match builtin {
                    Builtin::And => "P /\\ Q",
                    Builtin::Or => "P \\/ Q",
                    _ => "P => Q",
                };
                let left = match self.evaluate(&args[0], env, state)? {
                    Value::Bool(left) => left,
                    left => return Err(self.get_operand_error(node, form, "P", &left)),
                };
                match (builtin, left) {
                    (Builtin::And, false) => return Ok(Value::Bool(false)),
                    (Builtin::Or, true) | (Builtin::Implies, false) => return Ok(Value::Bool(true)),
                    _ => {}
                }
                match self.evaluate(&args[1], env, state)? {
                    Value::Bool(right) => Ok(Value::Bool(right)),
                    right => Err(self.get_operand_error(node, form, "Q", &right)),
                }
            }
            Builtin::Equivalent => match (self.evaluate(&args[0], env, state)?, self.evaluate(&args[1], env, state)?) {
                (Value::Bool(left), Value::Bool(right)) => Ok(Value::Bool(left == right)),
                _ => Err(self.get_located_error(
                    "Attempted to evaluate an expression of form P <=> Q when P or Q was not a boolean.".to_string(),
                    "\n",
                    self.format_node_location(node),
                )),
            },
            Builtin::Not => match self.evaluate(&args[0], env, state)? {
                Value::Bool(value) => Ok(Value::Bool(!value)),
                value => Err(self.get_located_error(
                    format!("Attempted to apply the operator ~ to a non-boolean\n({})", get_kind_string(&value)),
                    "\n",
                    self.format_node_location(node),
                )),
            },
            Builtin::ConvertedEqual => self.evaluate_converted_equality(args, env, state),
            Builtin::Equal | Builtin::NotEqual => {
                let left = self.evaluate_ref(&args[0], env, state)?;
                let right = self.evaluate_ref(&args[1], env, state)?;
                let is_equal = match is_equal_like_tlc(&left, &right) {
                    Ok(is_equal) => is_equal,
                    Err(error) => self.get_ordered_equality(&left, &right, error).map_err(|error| get_equality_error(&left, &right, error))?,
                };
                Ok(Value::Bool(is_equal == (builtin == Builtin::Equal)))
            }
            Builtin::In | Builtin::NotIn => {
                let element = self.evaluate_ref(&args[0], env, state)?;
                let set = self.evaluate_ref(&args[1], env, state)?;
                let is_member = if is_effectful(&set) {
                    self.get_ordered_membership(&element, &set)?
                } else {
                    is_element_of(&element, &set)
                        .or_else(|error| self.search_in_order(error, std::slice::from_ref(&*element), &args[1], env, state))
                        .map_err(|error| get_member_error(&args[1], &element, error))?
                };
                Ok(Value::Bool(is_member == (builtin == Builtin::In)))
            }
            Builtin::Subseteq => {
                let left = self.evaluate(&args[0], env, state)?;
                let right = self.evaluate(&args[1], env, state)?;
                if !is_set_value(&left) || is_overridden_set(&left) {
                    return Err(self.get_located_error(
                        "Attempted to evaluate an expression of form S \\subseteq T, but S was not enumerable.".to_string(),
                        "\n",
                        self.format_node_location(node),
                    ));
                }
                let is_subset = to_finite_set(&left).and_then(|elements| {
                    for element in elements.iter() {
                        if !is_element_of(element, &right)? {
                            return Ok(false);
                        }
                    }
                    Ok(true)
                });
                match is_subset {
                    Err(error) if error.kind == CheckErrorKind::Evaluation && matches!(left, Value::Lazy(_)) && get_unnormalized(&left).is_none() => {
                        Err(unsupported("TLC's enumeration order of a lazy set in S \\subseteq T"))
                    }
                    Err(error) if matches!(left, Value::Set(_) | Value::Interval(..)) => {
                        let elements = to_finite_set(&left)?;
                        Ok(Value::Bool(self.search_in_order(error, &elements, &args[1], env, state)?))
                    }
                    is_subset => Ok(Value::Bool(is_subset?)),
                }
            }
            Builtin::Cup | Builtin::Cap | Builtin::SetMinus => {
                let left = self.evaluate(&args[0], env, state)?;
                let right = self.evaluate(&args[1], env, state)?;
                let value = self.apply_set_operator(builtin, args, left, right, env, state)?;
                if let Value::Lazy(lazy) = &value {
                    if let LazyKind::Operation(_, left, right) = &lazy.kind {
                        self.check_lazy_operands(&[left, right])?;
                    }
                }
                Ok(value)
            }
            Builtin::Subset => {
                let base = self.evaluate(&args[0], env, state)?;
                self.check_lazy_operands(&[&base])?;
                Ok(create_lazy(LazyKind::Subset(base)))
            }
            Builtin::Union => {
                let literal = match &args[0].kind {
                    NodeKind::Hoisted { node, .. } => &node.kind,
                    kind => kind,
                };
                let (base, is_combined) = if let NodeKind::SetEnumeration(elements) = literal {
                    let sets = self.evaluate_list(elements, env, state).map_err(|error| self.add_frame(error, Frame::Node(&args[0])))?;
                    if sets.iter().all(|set| matches!(set, Value::Set(_)) || get_unnormalized(set).is_some()) {
                        return self.combine_sets(&sets);
                    }
                    (create_literal_set(sets, &self.has_unnormalized)?, false)
                } else {
                    let base = self.evaluate(&args[0], env, state)?;
                    let is_combined = matches!(&base, Value::Set(sets) if sets.iter().all(|set| matches!(set, Value::Set(_))));
                    (base, is_combined)
                };
                self.check_lazy_operands(&[&base])?;
                let union = create_lazy(LazyKind::Union(base));
                if !is_combined {
                    return Ok(union);
                }
                Ok(Value::Set(to_finite_set(&union)?))
            }
            Builtin::Domain => {
                if let Some(domain) = self.get_constructed_domain(&args[0], env, state)? {
                    return Ok(domain);
                }
                let function = self.evaluate_ref(&args[0], env, state)?;
                let is_converted = matches!(args[0].kind, NodeKind::Variable(_));
                if let Value::Function(lambda) = &*function {
                    if matches!(lambda.class, Some(FunctionClass::Lambda { domain: LambdaDomain::Lazy | LambdaDomain::LazyArgumentLists })) && !is_converted {
                        return self.get_excepted_domain(&args[0], env, state)?.ok_or_else(|| unsupported("TLC's domain of a function it may not have converted yet"));
                    }
                }
                if !matches!(&*function, Value::Function(_) | Value::Lambda(_)) {
                    return Err(self.get_located_error(
                        format!("Attempted to apply the operator DOMAIN to a non-function\n({})", get_kind_string(&function)),
                        "\n",
                        self.format_node_location(node),
                    ));
                }
                get_domain(&function)
            }
            Builtin::Add | Builtin::Subtract | Builtin::Multiply | Builtin::Divide | Builtin::Modulo | Builtin::Power => {
                let left_value = self.evaluate_ref(&args[0], env, state)?;
                let right_value = self.evaluate_ref(&args[1], env, state)?;
                let (left, right) = match (&*left_value, &*right_value) {
                    (Value::Int(left), Value::Int(right)) => (*left as i64, *right as i64),
                    _ => return Err(self.get_cast_error(builtin, &left_value, &right_value)),
                };
                let result = match builtin {
                    Builtin::Add => left + right,
                    Builtin::Subtract => left - right,
                    Builtin::Multiply => left * right,
                    Builtin::Divide if right == 0 => return Err(evaluation_error("The second argument of \\div is 0.".to_string())),
                    Builtin::Modulo if right <= 0 => {
                        return Err(evaluation_error(format!(
                            "The second argument of % should be a positive number, but instead it is:\n{right}"
                        )))
                    }
                    Builtin::Divide => {
                        let quotient = left / right;
                        if left % right != 0 && ((left < 0) != (right < 0)) {
                            quotient - 1
                        } else {
                            quotient
                        }
                    }
                    Builtin::Modulo => left.rem_euclid(right),
                    _ => {
                        if right < 0 {
                            return Err(evaluation_error(format!(
                                "The second argument of ^ should be a natural number, but instead it is:\n{right}"
                            )));
                        }
                        if left == 0 && right == 0 {
                            return Err(evaluation_error("0^0 is undefined.".to_string()));
                        }
                        let mut power: i64 = 1;
                        for _ in 0..right {
                            power = power
                                .checked_mul(left)
                                .filter(|value| is_tlc_integer(*value))
                                .ok_or_else(|| eval_exception(format!("Overflow when computing {left}^{right}")))?;
                        }
                        power
                    }
                };
                if !is_tlc_integer(result) {
                    let computation = match builtin {
                        Builtin::Add => format!("{left}+{right}"),
                        Builtin::Subtract => format!("{left}-{right}"),
                        Builtin::Multiply => format!("{left}*{right}"),
                        _ => format!("{left} \\div {right}"),
                    };
                    return Err(eval_exception(format!("Overflow when computing {computation}")));
                }
                Ok(Value::Int(result as i32))
            }
            Builtin::Negate => {
                let value = match self.evaluate(&args[0], env, state)? {
                    Value::Int(value) => value as i64,
                    other => return Err(self.get_cast_error(builtin, &other, &other)),
                };
                if !is_tlc_integer(-value) {
                    return Err(eval_exception(format!("Overflow when computing -{value}")));
                }
                Ok(Value::Int(-value as i32))
            }
            Builtin::Less => compare_integers(&*self.evaluate_ref(&args[0], env, state)?, &*self.evaluate_ref(&args[1], env, state)?, "<", |left, right| left < right),
            Builtin::Greater => compare_integers(&*self.evaluate_ref(&args[0], env, state)?, &*self.evaluate_ref(&args[1], env, state)?, ">", |left, right| left > right),
            Builtin::LessEqual => compare_integers(&*self.evaluate_ref(&args[0], env, state)?, &*self.evaluate_ref(&args[1], env, state)?, "<=", |left, right| left <= right),
            Builtin::GreaterEqual => {
                // TLC's Naturals#GEQ names itself > in its errors, and Integers#GEQ overrides it when Integers is loaded.
                let name = if self.is_integers_loaded { ">=" } else { ">" };
                compare_integers(&*self.evaluate_ref(&args[0], env, state)?, &*self.evaluate_ref(&args[1], env, state)?, name, |left, right| left >= right)
            }
            Builtin::Interval => {
                let low_value = self.evaluate(&args[0], env, state)?;
                let high_value = self.evaluate(&args[1], env, state)?;
                let (low, high) = match (&low_value, &high_value) {
                    (Value::Int(low), Value::Int(high)) => (*low as i64, *high as i64),
                    _ => return Err(self.get_cast_error(builtin, &low_value, &high_value)),
                };
                get_interval_size(low as i32, high as i32)?;
                Ok(Value::Interval(low as i32, high as i32))
            }
            Builtin::Cardinality => {
                let set = self.evaluate_ref(&args[0], env, state)?;
                let is_overridden = matches!(&*set, Value::Lazy(lazy) if matches!(lazy.kind, LazyKind::Infinite(_) | LazyKind::Sequences(_)));
                if !is_set_value(&set) || is_overridden {
                    return Err(get_value_error("Attempted to compute cardinality of the value", &set));
                }
                let cardinality = if is_effectful(&set) {
                    self.with_ordered_predicates(&set, collect_ordered_predicates, || get_cardinality(&set))
                } else {
                    get_cardinality(&set)
                };
                create_int(cardinality.map_err(|error| get_enumerating_java_error(CARDINALITY_SIGNATURE, &[&set], error))? as i64)
            }
            Builtin::IsFiniteSet => Ok(Value::Bool(is_finite_set(&*self.evaluate_ref(&args[0], env, state)?).map_err(|error| get_java_error(IS_FINITE_SET_SIGNATURE, error))?)),
            Builtin::Seq => {
                let base = self.evaluate(&args[0], env, state)?;
                self.check_lazy_operands(&[&base])?;
                Ok(create_lazy(LazyKind::Sequences(base)))
            }
            Builtin::Len => {
                let value = self.evaluate_ref(&args[0], env, state)?;
                if let Value::Str(text) = &*value {
                    return create_int(get_string_length(&text.text) as i64);
                }
                create_int(get_sequence_argument(&value, "The argument of Len should be a sequence, but instead it is:", LEN_SIGNATURE)?.len() as i64)
            }
            Builtin::Append => {
                let value = self.evaluate_ref(&args[0], env, state)?;
                let element = self.evaluate(&args[1], env, state)?;
                let sequence =
                    get_sequence_argument(&value, "Evaluating an expression of the form Append(s, v) when s is not a sequence:", APPEND_SIGNATURE)?;
                let mut elements = Vec::with_capacity(sequence.len() + 1);
                elements.extend_from_slice(sequence);
                elements.push(element);
                Ok(self.interner.create_tuple(elements))
            }
            Builtin::Concat => {
                let left = self.evaluate_ref(&args[0], env, state)?;
                let right = self.evaluate_ref(&args[1], env, state)?;
                if let Value::Str(left_text) = &*left {
                    let Value::Str(right_text) = &*right else {
                        return Err(get_value_error("Evaluating an expression of the form t \\o s when s is not a string:", &right));
                    };
                    return Ok(self.interner.create_ranked_string(format!("{}{}", left_text.text, right_text.text)));
                }
                let left_sequence =
                    get_sequence_argument(&left, "Evaluating an expression of the form s \\o t when s is not a sequence:", CONCAT_SIGNATURE)?;
                let right_sequence =
                    get_sequence_argument(&right, "Evaluating an expression of the form t \\o s when s is not a sequence:", CONCAT_SIGNATURE)?;
                let mut elements = Vec::with_capacity(left_sequence.len() + right_sequence.len());
                elements.extend_from_slice(left_sequence);
                elements.extend_from_slice(right_sequence);
                Ok(self.interner.create_tuple(elements))
            }
            Builtin::Head => {
                let value = self.evaluate_ref(&args[0], env, state)?;
                let sequence = get_sequence_argument(&value, "The argument of Head should be a sequence, but instead it is:", HEAD_SIGNATURE)?;
                sequence.first().cloned().ok_or_else(|| evaluation_error("Attempted to apply Head to the empty sequence.".to_string()))
            }
            Builtin::Tail => {
                let value = self.evaluate_ref(&args[0], env, state)?;
                if let Value::Str(text) = &*value {
                    let length = get_string_length(&text.text);
                    if length == 0 {
                        return Err(evaluation_error("Attempted to apply Tail to the empty sequence.".to_string()));
                    }
                    return self.slice_string(&text.text, 1, length);
                }
                let sequence = get_sequence_argument(&value, "The argument of Tail should be a sequence, but instead it is:", TAIL_SIGNATURE)?;
                if sequence.is_empty() {
                    return Err(evaluation_error("Attempted to apply Tail to the empty sequence.".to_string()));
                }
                Ok(self.interner.create_tuple(sequence[1..].to_vec()))
            }
            Builtin::SubSeq => {
                let value = self.evaluate_ref(&args[0], env, state)?;
                let low = self.evaluate_ref(&args[1], env, state)?;
                let high = self.evaluate_ref(&args[2], env, state)?;
                let (text, sequence) = match &*value {
                    Value::Str(text) => (Some(text), &[][..]),
                    _ => (None, get_sequence_argument(&value, "The first argument of SubSeq should be a sequence, but instead it is:", SUB_SEQ_SIGNATURE)?),
                };
                let length = text.map_or(sequence.len(), |text| get_string_length(&text.text));
                let Value::Int(low) = *low else {
                    return Err(get_value_error("The second argument of SubSeq should be a natural number, but instead it is:", &low));
                };
                let Value::Int(high) = *high else {
                    return Err(get_value_error("The third argument of SubSeq should be a natural number, but instead it is:", &high));
                };
                if low > high {
                    return Ok(match text {
                        Some(_) => self.interner.create_ranked_string(String::new()),
                        None => self.interner.create_tuple(vec![]),
                    });
                }
                if low < 1 || low as usize > length {
                    return Err(get_subsequence_domain_error("second", &value, low));
                }
                if high < 1 || high as usize > length {
                    return Err(get_subsequence_domain_error("third", &value, high));
                }
                match text {
                    Some(text) => self.slice_string(&text.text, low as usize - 1, high as usize),
                    None => Ok(self.interner.create_tuple(sequence[low as usize - 1..high as usize].to_vec())),
                }
            }
            Builtin::SingletonFunction => {
                let key = self.evaluate(&args[0], env, state)?;
                create_function(vec![key], vec![self.evaluate(&args[1], env, state)?], Some(FunctionClass::Enumerated), false)
            }
            Builtin::Merge => {
                let left = self.evaluate(&args[0], env, state)?;
                let right = self.evaluate(&args[1], env, state)?;
                for operand in [&left, &right] {
                    if let Value::Lambda(lambda) = operand {
                        return Err(get_java_error(COMBINE_FCN_SIGNATURE, get_lambda_conversion_error(lambda)));
                    }
                }
                let Value::Function(left) = left else {
                    return Err(get_java_value_error(COMBINE_FCN_SIGNATURE, "The first argument of @@ should be a function, but instead it is:", &left));
                };
                let Value::Function(right) = right else {
                    return Err(get_java_value_error(COMBINE_FCN_SIGNATURE, "The second argument of @@ should be a function, but instead it is:", &right));
                };
                let mut keys = left.domain.to_vec();
                let mut values = left.range.clone();
                for (key, item) in right.domain.iter().zip(right.range.iter()) {
                    let mut is_present = false;
                    for existing in left.domain.iter() {
                        if values_equal(existing, key)? {
                            is_present = true;
                            break;
                        }
                    }
                    if !is_present {
                        keys.push(key.clone());
                        values.push(item.clone());
                    }
                }
                create_function(keys, values, Some(FunctionClass::Enumerated), left.is_written || right.is_written)
            }
            _ => self.evaluate_rare_builtin(builtin, args, env, state),
        }
    }

    #[inline(never)]
    fn evaluate_rare_builtin(&self, builtin: Builtin, args: &'static [Node], env: &Env, state: &EvalState) -> CheckResult<Value> {
        match builtin {
            Builtin::Assert => {
                let condition = self.evaluate(&args[0], env, state)?;
                self.evaluate(&args[1], env, state)?;
                if to_bool(condition, "Assert")? {
                    return Ok(Value::Bool(true));
                }
                Err(tlc_error("TLC's error for a failed Assert"))
            }
            Builtin::ToString => {
                let value = self.evaluate(&args[0], env, state)?;
                if contains_effectful(&value) {
                    return Err(unsupported(DEFERRED_EFFECT_MESSAGE));
                }
                check_printed_unnormalized(&value).map_err(|error| get_java_error(TO_STRING_SIGNATURE, error))?;
                Ok(self.interner.create_runtime_string(format_value(&value)))
            }
            Builtin::Print => {
                self.record_effect()?;
                let output = self.evaluate(&args[0], env, state)?;
                let value = self.evaluate(&args[1], env, state)?;
                // TLC's Print deep-normalizes both values before it prints either.
                check_printed_unnormalized(&output)
                    .and_then(|_| check_printed_unnormalized(&value))
                    .and_then(|_| check_printable(&output))
                    .and_then(|_| check_printable(&value))
                    .map_err(|error| get_enumerating_java_error(PRINT_SIGNATURE, &[&output, &value], error))?;
                println!("{}  {}", pretty_print(format_value(&output)), pretty_print(format_value(&value)));
                Ok(value)
            }
            Builtin::PrintT => {
                self.record_effect()?;
                let value = self.evaluate_printed(&args[0], env, state)?;
                check_printed_unnormalized(&value)
                    .and_then(|_| check_printable(&value))
                    .map_err(|error| get_enumerating_java_error(PRINT_T_SIGNATURE, &[&value], error))?;
                println!("{}", pretty_print(format_value(&value)));
                Ok(Value::Bool(true))
            }
            Builtin::TlcGet => {
                self.record_effect()?;
                // TLCGetSet.java:163 evaluates the argument inside the EvaluatingValue, which wraps its error.
                match self.evaluate(&args[0], env, state).map_err(|error| get_evaluating_java_error(TLC_GET_SIGNATURE, error))? {
                    Value::Int(key) if key >= 0 && self.is_startup.get() => Err(evaluation_error(format!("TLCGet({key}) was undefined."))),
                    Value::Str(key) if self.is_startup.get() && CHECKER_KEYS.contains(&&*key.text) => {
                        Err(evaluation_error(format!("TLCGet({}) was undefined.", key.text)))
                    }
                    Value::Int(key) if key >= 0 => {
                        self.registers.borrow().get(&key).cloned().ok_or_else(|| unsupported("TLC's error for an unset TLCGet register"))
                    }
                    Value::Str(key) if key.text.starts_with("-D") => {
                        let name = &key.text[2..];
                        let value = self.system_properties.iter().find(|entry| entry.0 == name).map_or(&*key.text, |entry| &entry.1);
                        Ok(self.interner.create_runtime_string(value.to_string()))
                    }
                    Value::Str(_) => Err(unsupported("TLCGet of a value other than a register or a field of TLCGet(\"config\")")),
                    key => Err(get_evaluating_java_error(
                        TLC_GET_SIGNATURE,
                        get_value_error("The argument of TLCGet should be a nonnegative integer, but instead it is:", &key),
                    )),
                }
            }
            Builtin::TlcGetOrDefault => {
                self.record_effect()?;
                let key = self.evaluate(&args[0], env, state)?;
                let default = self.evaluate(&args[1], env, state)?;
                match key {
                    Value::Int(key) => Ok(self.registers.borrow().get(&key).cloned().unwrap_or(default)),
                    _ => Ok(default),
                }
            }
            Builtin::TlcNoOp => self.evaluate(&args[0], env, state),
            Builtin::AssertError => {
                let NodeKind::Literal(Value::Str(expected)) = &args[0].kind else {
                    return Err(unsupported("TLC's error for an AssertError message that is not a string literal"));
                };
                match self.evaluate(&args[1], env, state) {
                    Ok(_) => Ok(Value::Bool(false)),
                    Err(error) if error.kind == CheckErrorKind::Evaluation => {
                        Ok(Value::Bool(format_nested_message(&error.message, self.printer.is_tool) == *expected.text))
                    }
                    Err(mut error) => {
                        if error.kind == CheckErrorKind::Tlc {
                            error.kind = CheckErrorKind::Unsupported;
                        }
                        Err(error)
                    }
                }
            }
            Builtin::TlcModelValue => match self.evaluate(&args[0], env, state)? {
                Value::Str(name) => self.interner.create_model_value(&name.text),
                value => Err(get_value_error("The argument of ModelValue should be a string, but instead it is:", &value)),
            },
            Builtin::TlcFingerprint => {
                let value = self.evaluate(&args[0], env, state)?;
                let fingerprint = set_fingerprint_polynomial(self.fingerprint_index).get_tlc_fingerprint(std::slice::from_ref(&value));
                Ok(Value::Int(fingerprint.map_err(|error| get_java_error(TLC_FINGERPRINT_SIGNATURE, error))? as i32))
            }
            Builtin::TlcSet => {
                self.record_effect()?;
                let key = self.evaluate(&args[0], env, state)?;
                let value = self.evaluate(&args[1], env, state)?;
                let Value::Int(key) = key else {
                    return Err(unsupported("TLCSet of a named register, exit or pause"));
                };
                if key < 0 {
                    return Err(unsupported("TLC's error for a negative TLCSet register"));
                }
                // Deviation from TLC: TLCGetSet#TLCSet throws a NullPointerException on a numbered register before any checker exists.
                if self.is_startup.get() {
                    return Err(evaluation_error(format!("TLCSet can't set {key} before model checking starts.")));
                }
                self.registers.borrow_mut().insert(key, value);
                Ok(Value::Bool(true))
            }
            Builtin::TextSerialize => {
                let options = self.evaluate(&args[0], env, state)?;
                let Value::Function(function) = &options else {
                    return Err(unsupported("TLC's error for IOUtils Serialize options that are not a record"));
                };
                if !function.domain.iter().all(|key| matches!(key, Value::Str(_))) {
                    return Err(unsupported("TLC's error for IOUtils Serialize options that are not a record"));
                }
                match apply_function(&options, &self.interner.create_string("format"))? {
                    Value::Str(text) if &*text.text == "NDJSON" => return Err(unsupported("writing a file with IOUtils Serialize")),
                    Value::Str(_) => {}
                    _ => return Err(unsupported("TLC's cast error for an IOUtils Serialize format that is not a string")),
                }
                self.evaluate(&args[1], env, state).map_err(|error| get_evaluating_java_error(TEXT_SERIALIZE_SIGNATURE, error))
            }
            Builtin::JsonDeserialize | Builtin::NdJsonDeserialize => {
                let path = self.evaluate(&args[0], env, state)?;
                let is_newline_delimited = matches!(builtin, Builtin::NdJsonDeserialize);
                let signature = if is_newline_delimited { ND_JSON_DESERIALIZE_SIGNATURE } else { JSON_DESERIALIZE_SIGNATURE };
                json::deserialize(&path, is_newline_delimited, &self.interner).map_err(|error| get_java_error(signature, error))
            }
            Builtin::JsonSerialize | Builtin::NdJsonSerialize => {
                self.record_effect()?;
                let path = self.evaluate(&args[0], env, state)?;
                let value = self.evaluate(&args[1], env, state)?;
                if matches!(value, Value::Lambda(_)) {
                    return Err(unsupported("TLC's conversion of a lazy function that its Json module serializes"));
                }
                let is_newline_delimited = matches!(builtin, Builtin::NdJsonSerialize);
                if let (Value::Str(_), Some(error)) = (&path, json::get_serialize_argument_error(&value, is_newline_delimited)) {
                    return Err(error);
                }
                let signature = if is_newline_delimited { ND_JSON_SERIALIZE_SIGNATURE } else { JSON_SERIALIZE_SIGNATURE };
                json::serialize(&path, &value, is_newline_delimited).map_err(|error| get_java_error(signature, error))
            }
            Builtin::SelectSeq => {
                let value = self.evaluate(&args[0], env, state)?;
                let sequence =
                    get_sequence_argument(&value, "The first argument of SelectSeq should be a sequence, but instead it is:", SELECT_SEQ_SIGNATURE)?.to_vec();
                let Binding::Operator(test) = self.bind_argument(&args[1], env) else {
                    return Err(unsupported("a SelectSeq test that is not an operator"));
                };
                let test_env = get_closure_env(&test);
                let mut selected = vec![];
                for element in sequence {
                    let bound = push(&test_env, Binding::Value(element.clone()));
                    let result = self.evaluate(test.body, &bound, state).map_err(get_select_seq_error)?;
                    let Value::Bool(is_selected) = result else {
                        return Err(tlc_error("TLC's error for a SelectSeq test that is not boolean"));
                    };
                    if is_selected {
                        selected.push(element);
                    }
                }
                Ok(self.interner.create_tuple(selected))
            }
            Builtin::SortSeq => {
                let value = self.evaluate(&args[0], env, state)?;
                let elements = get_sequence_argument(&value, "The first argument of SortSeq should be a natural number, but instead it is:", SORT_SEQ_SIGNATURE)?;
                let Binding::Operator(comparator) = self.bind_argument(&args[1], env) else {
                    return Err(unsupported("a SortSeq comparator that is not an operator"));
                };
                let comparator_env = get_closure_env(&comparator);
                let mut sorted: Vec<Value> = Vec::with_capacity(elements.len());
                for element in elements {
                    let mut position = sorted.len();
                    while position > 0 {
                        let bound = push(&push(&comparator_env, Binding::Value(element.clone())), Binding::Value(sorted[position - 1].clone()));
                        let result = self.evaluate(comparator.body, &bound, state).map_err(|error| match error.kind {
                            CheckErrorKind::Evaluation => unsupported("TLC's error raised inside a SortSeq comparator"),
                            _ => error,
                        })?;
                        match result {
                            Value::Bool(true) => position -= 1,
                            Value::Bool(false) => break,
                            _ => return Err(get_value_error("The second argument of SortSeq should be a boolean function, but instead it is:", &result)),
                        }
                    }
                    sorted.insert(position, element.clone());
                }
                Ok(self.interner.create_tuple(sorted))
            }
            Builtin::IsABag => Ok(Value::Bool(bags::is_a_bag(&self.evaluate(&args[0], env, state)?)?)),
            Builtin::BagCardinality => bags::get_bag_cardinality(&self.evaluate(&args[0], env, state)?),
            Builtin::BagIn => Ok(Value::Bool(bags::is_in_bag(&self.evaluate(&args[0], env, state)?, &self.evaluate(&args[1], env, state)?)?)),
            Builtin::CopiesIn => bags::get_copies_in(&self.evaluate(&args[0], env, state)?, &self.evaluate(&args[1], env, state)?),
            Builtin::BagCup => bags::add_bags(&self.evaluate(&args[0], env, state)?, &self.evaluate(&args[1], env, state)?),
            Builtin::BagDiff => bags::subtract_bags(&self.evaluate(&args[0], env, state)?, &self.evaluate(&args[1], env, state)?),
            Builtin::BagUnion => bags::get_bag_union(&self.evaluate(&args[0], env, state)?),
            Builtin::BagSubseteq => Ok(Value::Bool(bags::is_sub_bag(&self.evaluate(&args[0], env, state)?, &self.evaluate(&args[1], env, state)?)?)),
            Builtin::BagOfAll => {
                let value = self.evaluate(&args[1], env, state)?;
                let Binding::Operator(operator) = self.bind_argument(&args[0], env) else {
                    return Err(unsupported("a BagOfAll argument that is not an operator"));
                };
                let operator_env = get_closure_env(&operator);
                bags::get_bag_of_all(&value, &mut |element| self.evaluate(operator.body, &push(&operator_env, Binding::Value(element.clone())), state))
            }
            Builtin::BagToSet => bags::get_bag_to_set(&self.evaluate(&args[0], env, state)?),
            Builtin::Warshall => get_transitive_closure(&self.evaluate(&args[0], env, state)?),
            Builtin::SetToBag => bags::set_to_bag(&self.evaluate(&args[0], env, state)?),
            Builtin::ToJson | Builtin::ToJsonArray | Builtin::ToJsonObject => {
                let value = self.evaluate(&args[0], env, state)?;
                let (signature, text) = match builtin {
                    Builtin::ToJson => (TO_JSON_SIGNATURE, to_json(&value)),
                    Builtin::ToJsonArray => (TO_JSON_ARRAY_SIGNATURE, to_json_array(&value)),
                    _ => (TO_JSON_OBJECT_SIGNATURE, to_json_object(&value)),
                };
                Ok(self.interner.create_runtime_string(text.map_err(|error| get_java_error(signature, error))?))
            }
            Builtin::Permutations => {
                let set = self.evaluate(&args[0], env, state)?;
                let elements = to_finite_set(&set)
                    .map_err(|error| if get_unnormalized(&set).is_some() { get_java_error(PERMUTATIONS_SIGNATURE, error) } else { error })?;
                let mut functions = vec![];
                for permutation in get_permutations(&elements) {
                    functions.push(create_function(elements.to_vec(), permutation, Some(FunctionClass::Enumerated), false)?);
                }
                create_enumerated_set(functions)
            }
            _ => unreachable!(),
        }
    }

    fn slice_string(&self, text: &str, start: usize, end: usize) -> CheckResult<Value> {
        let units: Vec<u16> = text.encode_utf16().collect();
        let slice = String::from_utf16(&units[start..end]).map_err(|_| unsupported("a substring that splits a UTF-16 surrogate pair"))?;
        Ok(self.interner.create_ranked_string(slice))
    }

    fn get_tlc_config_field(&self, field: &Value) -> CheckResult<Value> {
        let Value::Str(name) = field else {
            return Err(unsupported("a field of TLCGet(\"config\") that is not a string"));
        };
        match &*name.text {
            "mode" => Ok(self.interner.create_string("bfs")),
            "deadlock" => Ok(Value::Bool(self.is_deadlock_checked)),
            "worker" => Ok(Value::Int(1)),
            "install" => Ok(self.interner.create_string("unknown")),
            _ => Err(unsupported(&format!("the field {} of TLCGet(\"config\")", name.text))),
        }
    }
}
