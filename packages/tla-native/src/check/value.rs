use std::borrow::Cow;
use std::cell::{OnceCell, RefCell};
use std::cmp::Ordering;
use std::fmt::Write;
use std::rc::Rc;

use super::errors::{evaluation_error, feature_error, tlc_error, unsupported, value_error, CheckError, CheckErrorKind, CheckResult};
use super::pretty_print::pretty_print;
use super::fx_hash::FxHashMap;

pub const MAXIMUM_INTEGER: i64 = 2147483647;
pub const MINIMUM_INTEGER: i64 = -2147483648;
pub const DEFAULT_SET_BOUND: usize = 1000000;
const MAXIMUM_EXPANDED_SUBSET_BASE: usize = 6;
const MAXIMUM_EXPANDED_PRODUCT: usize = 1999;

pub struct StringValue {
    pub text: Rc<str>,
    pub rank: i32,
}

pub struct ModelValue {
    pub name: Rc<str>,
    pub rank: i32,
    pub model_type: Option<char>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum FunctionClass {
    Tuple,
    Record,
    Enumerated,
    Lambda { domain: LambdaDomain },
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum LambdaDomain {
    Interval,
    Enumerated,
    Lazy,
    EnumeratedArgumentLists,
    LazyArgumentLists,
}

pub struct FunctionValue {
    pub domain: Rc<Vec<Value>>,
    pub range: Vec<Value>,
    pub class: Option<FunctionClass>,
    pub is_written: bool,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum SetOperator {
    Cup,
    Cap,
    Minus,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum InfiniteSet {
    Nat,
    Int,
    String,
    Any,
}

pub trait SetPredicate {
    fn test(&self, element: &Value) -> CheckResult<bool>;
    fn has_effects(&self) -> bool;
}

pub trait FunctionBody {
    fn apply(&self, argument: &Value, is_keeping_lazy: Option<bool>) -> CheckResult<Value>;
    fn describe(&self) -> CheckResult<String>;
}

pub struct LambdaValue {
    pub parameter: &'static str,
    pub domain: Value,
    pub body: Rc<dyn FunctionBody>,
    pub excepts: Vec<(Value, Value)>,
}

// TLC's FcnLambdaValue#toFcnRcd sizes the domain first, which fails for every domain a lambda value has.
#[cold]
pub fn get_lambda_conversion_error(lambda: &LambdaValue) -> CheckError {
    match get_cardinality(&lambda.domain) {
        Err(error) => error,
        Ok(_) => unsupported("TLC's conversion of a function over a domain it cannot enumerate"),
    }
}

// TLC's FcnLambdaValue#toTuple fails when its domain's toSetEnum is null.
#[cold]
pub fn get_lambda_tuple_error(lambda: &LambdaValue) -> CheckError {
    if is_overridden_set(&lambda.domain) {
        return value_error("To convert a function of form [x \\in S |-> f(x)] to a tuple, the set S must be enumerable.".to_string());
    }
    unsupported("TLC's conversion to a tuple of a function over a domain it cannot enumerate")
}

pub enum LazyKind {
    Filter(Value, Rc<dyn SetPredicate>),
    Subset(Value),
    FunctionSet(Value, Value),
    RecordSet(Vec<Rc<StringValue>>, Vec<Value>),
    Product(Vec<Value>),
    Operation(SetOperator, Value, Value),
    Infinite(InfiniteSet),
    Sequences(Value),
    Union(Value),
    Unnormalized(Vec<Value>, CheckError),
}

#[derive(Clone)]
pub enum Value {
    Bool(bool),
    Int(i32),
    Str(Rc<StringValue>),
    Model(Rc<ModelValue>),
    Set(Rc<Vec<Value>>),
    Interval(i32, i32),
    Function(Rc<FunctionValue>),
    Lazy(Rc<LazySet>),
    Lambda(Rc<LambdaValue>),
}

pub struct LazySet {
    pub kind: LazyKind,
    enumerated: OnceCell<Rc<Vec<Value>>>,
    pub has_effects: bool,
}

pub fn create_lazy(kind: LazyKind) -> Value {
    let has_effects = match &kind {
        LazyKind::Filter(base, predicate) => predicate.has_effects() || is_effectful(base),
        LazyKind::Subset(base) | LazyKind::Sequences(base) => is_effectful(base),
        LazyKind::Union(base) => is_effectful(base) || matches!(base, Value::Set(sets) if sets.iter().any(is_effectful)),
        LazyKind::FunctionSet(left, right) | LazyKind::Operation(_, left, right) => is_effectful(left) || is_effectful(right),
        LazyKind::RecordSet(_, sets) | LazyKind::Product(sets) => sets.iter().any(is_effectful),
        LazyKind::Infinite(_) => false,
        LazyKind::Unnormalized(elements, _) => elements.iter().any(is_effectful),
    };
    Value::Lazy(Rc::new(LazySet { kind, enumerated: OnceCell::new(), has_effects }))
}

pub fn get_unnormalized(value: &Value) -> Option<(&[Value], &CheckError)> {
    match value {
        Value::Lazy(lazy) => match &lazy.kind {
            LazyKind::Unnormalized(elements, error) => Some((elements, error)),
            _ => None,
        },
        _ => None,
    }
}

// TLC's SetEnumValue#compareTo and #equals normalize an unnormalized operand, and other set classes convert theirs first.
#[cold]
fn get_unnormalized_operand_error(left: &Value, right: &Value) -> Option<CheckError> {
    let unnormalized = get_unnormalized(left).or_else(|| get_unnormalized(right))?;
    let is_other_plain = |value: &Value| matches!(value, Value::Set(_) | Value::Interval(..)) || get_unnormalized(value).is_some();
    if !is_other_plain(left) || !is_other_plain(right) {
        return Some(tlc_error("TLC's comparison of an unnormalized set with a lazy set"));
    }
    Some(unnormalized.1.clone())
}

pub fn contains_effectful(value: &Value) -> bool {
    match value {
        Value::Set(elements) => elements.iter().any(contains_effectful),
        Value::Function(function) => function.domain.iter().chain(function.range.iter()).any(contains_effectful),
        _ => is_effectful(value),
    }
}

pub fn is_effectful(value: &Value) -> bool {
    matches!(value, Value::Lazy(lazy) if lazy.has_effects)
}

// TLC streams { x \in S : p }, SUBSET S and S \cup T in the order native enumerates them, unless two parts it streams have effects.
pub fn collect_ordered_predicates(value: &Value, predicates: &mut Vec<*const ()>) -> bool {
    let Value::Lazy(lazy) = value else {
        return true;
    };
    if !lazy.has_effects {
        return true;
    }
    if lazy.enumerated.get().is_some() {
        return false;
    }
    match &lazy.kind {
        LazyKind::Filter(base, predicate) => {
            predicates.push(Rc::as_ptr(predicate) as *const ());
            collect_filtered_predicates(base, predicates)
        }
        LazyKind::Subset(base) => collect_ordered_predicates(base, predicates),
        LazyKind::Operation(SetOperator::Cup, left, right) => {
            !(is_effectful(left) && is_effectful(right)) && collect_ordered_predicates(left, predicates) && collect_ordered_predicates(right, predicates)
        }
        _ => false,
    }
}

fn collect_filtered_predicates(source: &Value, predicates: &mut Vec<*const ()>) -> bool {
    let Value::Lazy(lazy) = source else {
        return true;
    };
    match &lazy.kind {
        LazyKind::Filter(base, predicate) if lazy.enumerated.get().is_none() => {
            predicates.push(Rc::as_ptr(predicate) as *const ());
            collect_filtered_predicates(base, predicates)
        }
        LazyKind::Subset(base) => collect_ordered_predicates(base, predicates),
        LazyKind::FunctionSet(..) | LazyKind::RecordSet(..) | LazyKind::Product(_) => !lazy.has_effects,
        _ => false,
    }
}

// TLC's member of an unconverted { x \in S : p } tests p on the element alone.
pub fn collect_member_predicates(value: &Value, predicates: &mut Vec<*const ()>) -> bool {
    let Value::Lazy(lazy) = value else {
        return true;
    };
    if !lazy.has_effects {
        return true;
    }
    match &lazy.kind {
        LazyKind::Filter(base, predicate) if lazy.enumerated.get().is_none() => {
            predicates.push(Rc::as_ptr(predicate) as *const ());
            collect_member_predicates(base, predicates)
        }
        _ => false,
    }
}

fn describe_kind(value: &Value) -> &'static str {
    match value {
        Value::Bool(_) => "boolean",
        Value::Int(_) => "integer",
        Value::Str(_) => "string",
        Value::Model(_) => "model value",
        Value::Function(_) | Value::Lambda(_) => "function",
        _ => "set",
    }
}

pub fn is_set_value(value: &Value) -> bool {
    matches!(value, Value::Set(_) | Value::Interval(..) | Value::Lazy(_))
}

pub fn is_tlc_integer(value: i64) -> bool {
    (MINIMUM_INTEGER..=MAXIMUM_INTEGER).contains(&value)
}

pub fn create_tuple(elements: Vec<Value>) -> Value {
    create_tuple_with_domain(Rc::new((1..=elements.len() as i32).map(Value::Int).collect()), elements)
}

fn create_tuple_with_domain(domain: Rc<Vec<Value>>, elements: Vec<Value>) -> Value {
    Value::Function(Rc::new(FunctionValue { domain, range: elements, class: Some(FunctionClass::Tuple), is_written: false }))
}

pub fn get_interval_size(low: i32, high: i32) -> CheckResult<usize> {
    if high < low {
        return Ok(0);
    }
    let size = high as i64 - low as i64 + 1;
    if size > MAXIMUM_INTEGER {
        return Err(unsupported("an interval with more than 2^31 - 1 elements"));
    }
    Ok(size as usize)
}

fn is_same_string(left: &StringValue, right: &StringValue) -> bool {
    if left.rank >= 0 && right.rank >= 0 {
        return left.rank == right.rank;
    }
    Rc::ptr_eq(&left.text, &right.text) || left.text == right.text
}

fn compare_strings(left: &StringValue, right: &StringValue) -> Ordering {
    if is_same_string(left, right) {
        return Ordering::Equal;
    }
    match (left.rank >= 0, right.rank >= 0) {
        (true, true) => left.rank.cmp(&right.rank),
        (true, false) => Ordering::Less,
        (false, true) => Ordering::Greater,
        (false, false) => {
            let left_units = left.text.encode_utf16();
            let right_units = right.text.encode_utf16();
            if left_units.lt(right_units) {
                Ordering::Less
            } else {
                Ordering::Greater
            }
        }
    }
}

fn create_comparison_error(left: &Value, right: &Value) -> CheckError {
    tlc_error(&format!(
        "TLC's error for comparing the {} {} with the {} {}",
        describe_kind(left),
        format_value(left),
        describe_kind(right),
        format_value(right)
    ))
}

fn check_model_value_types(left: &Value, right: &Value) -> CheckResult<()> {
    let left_type = if let Value::Model(model) = left { model.model_type } else { None };
    let right_type = if let Value::Model(model) = right { model.model_type } else { None };
    if left_type.is_none() && right_type.is_none() {
        return Ok(());
    }
    if let (Value::Model(_), Value::Model(_)) = (left, right) {
        if left_type.is_none() || right_type.is_none() || left_type == right_type {
            return Ok(());
        }
    }
    Err(tlc_error("TLC's error for comparing differently-typed model values"))
}

#[inline(always)]
pub fn compare_function_domains(left: &FunctionValue, right: &FunctionValue) -> CheckResult<Ordering> {
    if left.domain.len() != right.domain.len() {
        return Ok(left.domain.len().cmp(&right.domain.len()));
    }
    let is_same_domain = Rc::ptr_eq(&left.domain, &right.domain)
        || (left.class == Some(FunctionClass::Tuple) && right.class == Some(FunctionClass::Tuple));
    for index in 0..if is_same_domain { 0 } else { left.domain.len() } {
        let left_key = &left.domain[index];
        let right_key = &right.domain[index];
        if std::mem::discriminant(left_key) != std::mem::discriminant(right_key) {
            return Err(unsupported("TLC's comparison of functions whose domains differ in kind"));
        }
        let comparison = compare_values(left_key, right_key)?;
        if comparison != Ordering::Equal {
            return Ok(comparison);
        }
    }
    Ok(Ordering::Equal)
}

fn compare_functions(left: &FunctionValue, right: &FunctionValue) -> CheckResult<Ordering> {
    if left.class != right.class && (left.class == Some(FunctionClass::Record) || right.class == Some(FunctionClass::Record)) {
        let is_string_domain = |function: &FunctionValue| function.domain.iter().all(|key| matches!(key, Value::Str(_)));
        if !is_string_domain(left) || !is_string_domain(right) {
            return Err(unsupported("TLC's comparison of a record with a non-record"));
        }
    }
    if left.class == Some(FunctionClass::Tuple) && right.class == Some(FunctionClass::Tuple) {
        if left.range.len() != right.range.len() {
            return Ok(left.range.len().cmp(&right.range.len()));
        }
        for index in 0..left.range.len() {
            let comparison = match (&left.range[index], &right.range[index]) {
                (Value::Int(left_element), Value::Int(right_element)) => left_element.cmp(right_element),
                (left_element, right_element) => compare_values(left_element, right_element)?,
            };
            if comparison != Ordering::Equal {
                return Ok(comparison);
            }
        }
        return Ok(Ordering::Equal);
    }
    let comparison = compare_function_domains(left, right)?;
    if comparison != Ordering::Equal {
        return Ok(comparison);
    }
    for index in 0..left.range.len() {
        let comparison = compare_values(&left.range[index], &right.range[index])?;
        if comparison != Ordering::Equal {
            return Ok(comparison);
        }
    }
    Ok(Ordering::Equal)
}

fn compare_sets(left: &[Value], right: &[Value]) -> CheckResult<Ordering> {
    if left.len() != right.len() {
        return Ok(left.len().cmp(&right.len()));
    }
    for index in 0..left.len() {
        let comparison = compare_values(&left[index], &right[index])?;
        if comparison != Ordering::Equal {
            return Ok(comparison);
        }
    }
    Ok(Ordering::Equal)
}

pub fn compare_values(left: &Value, right: &Value) -> CheckResult<Ordering> {
    match (left, right) {
        (Value::Int(left), Value::Int(right)) => Ok(left.cmp(right)),
        (Value::Str(left), Value::Str(right)) => Ok(compare_strings(left, right)),
        (Value::Bool(left), Value::Bool(right)) => Ok(left.cmp(right)),
        (Value::Function(left), Value::Function(right)) => compare_functions(left, right),
        (Value::Set(left), Value::Set(right)) => compare_sets(left, right),
        (Value::Interval(left_low, left_high), Value::Interval(right_low, right_high)) => {
            let size = get_interval_size(*left_low, *left_high)?;
            let other_size = get_interval_size(*right_low, *right_high)?;
            Ok(if size != other_size || size == 0 { size.cmp(&other_size) } else { left_low.cmp(right_low) })
        }
        (Value::Model(left_model), Value::Model(right_model)) => {
            if left_model.model_type.is_some() && right_model.model_type.is_some() {
                check_model_value_types(left, right)?;
            }
            Ok(left_model.rank.cmp(&right_model.rank))
        }
        (Value::Lambda(_), _) | (_, Value::Lambda(_)) => Err(create_comparison_error(left, right)),
        (Value::Model(_), _) | (_, Value::Model(_)) => {
            check_model_value_types(left, right)?;
            Ok(if matches!(left, Value::Model(_)) { Ordering::Less } else { Ordering::Greater })
        }
        _ if is_set_value(left) && is_set_value(right) => {
            if let Some(error) = get_unnormalized_operand_error(left, right) {
                return Err(error);
            }
            let left_set = to_finite_set(left)?;
            let right_set = to_finite_set(right)?;
            compare_sets(&left_set, &right_set)
        }
        _ => Err(create_comparison_error(left, right)),
    }
}

#[inline]
pub fn is_equal_like_tlc(left: &Value, right: &Value) -> CheckResult<bool> {
    match values_equal(left, right) {
        Err(error) if error.kind == CheckErrorKind::Tlc => get_equality_like_tlc(left, right, error),
        result => result,
    }
}

#[cold]
fn get_equality_like_tlc(left: &Value, right: &Value, error: CheckError) -> CheckResult<bool> {
    match equals_like_tlc(left, right)? {
        Some(is_equal) => Ok(is_equal),
        None => Err(error),
    }
}

fn get_mismatch_error(message: &str, left: &Value, separator: &str, right: &Value) -> CheckError {
    match (get_message_text(left), get_message_text(right)) {
        (Ok(left_text), Ok(right_text)) => value_error(format!("{message}{left_text}{separator}{right_text}")),
        (Err(error), _) | (_, Err(error)) => error,
    }
}

fn equals_like_tlc(left: &Value, right: &Value) -> CheckResult<Option<bool>> {
    if matches!(left, Value::Model(_)) || matches!(right, Value::Model(_)) {
        return Ok(None);
    }
    if let Some((_, error)) = get_unnormalized(left).or_else(|| get_unnormalized(right)) {
        let is_other_lazy = |value: &Value| matches!(value, Value::Lazy(_)) && get_unnormalized(value).is_none();
        return match left {
            Value::Lambda(lambda) => Err(get_lambda_conversion_error(lambda)),
            _ if is_other_lazy(left) || is_other_lazy(right) => Ok(None),
            _ => Err(error.clone()),
        };
    }
    match (left, right) {
        (Value::Int(_), Value::Int(_)) | (Value::Str(_), Value::Str(_)) | (Value::Bool(_), Value::Bool(_)) => {
            values_equal(left, right).map(Some)
        }
        (Value::Int(_), _) => Err(get_mismatch_error("Attempted to check equality of integer ", left, " with non-integer:\n", right)),
        (Value::Str(_), _) => Err(get_mismatch_error("Attempted to check equality of string ", left, " with non-string:\n", right)),
        (Value::Bool(_), _) => Err(get_mismatch_error("Attempted to compare equality of boolean ", left, " with non-boolean:\n", right)),
        (Value::Lambda(lambda), _) => Err(get_lambda_conversion_error(lambda)),
        (Value::Function(function), Value::Lambda(lambda)) => Err(match function.class {
            Some(FunctionClass::Tuple) => get_lambda_tuple_error(lambda),
            _ => get_lambda_conversion_error(lambda),
        }),
        (Value::Function(function), Value::Function(other)) => match function.class {
            Some(FunctionClass::Record) => {
                if !other.domain.iter().all(|key| matches!(key, Value::Str(_))) {
                    return Err(get_mismatch_error("Attempted to check equality of record:\n", left, "\nwith non-record\n", right));
                }
                if function.domain.len() != other.domain.len() {
                    return Ok(Some(false));
                }
                match are_elements_equal_like_tlc(&function.domain, &other.domain)? {
                    Some(true) => are_elements_equal_like_tlc(&function.range, &other.range),
                    result => Ok(result),
                }
            }
            Some(FunctionClass::Tuple) => match get_sequence_elements(right) {
                Some(elements) if elements.len() != function.range.len() => Ok(Some(false)),
                Some(elements) => are_elements_equal_like_tlc(&function.range, elements),
                None => Ok(None),
            },
            _ => equals_fcn_rcd_like_tlc(&get_fcn_rcd_view(function), &get_fcn_rcd_view(other)),
        },
        (Value::Function(function), _) => Err(match function.class {
            Some(FunctionClass::Record) => get_mismatch_error("Attempted to check equality of record:\n", left, "\nwith non-record\n", right),
            _ => get_mismatch_error("Attempted to check equality of the function ", left, " with the value:\n", right),
        }),
        (Value::Set(_) | Value::Interval(..), _) if !is_set_value(right) => {
            let set = Value::Set(to_finite_set(left)?);
            Err(get_mismatch_error("Attempted to check equality of the set ", &set, " with the value:\n", right))
        }
        (Value::Set(_) | Value::Interval(..), Value::Set(_) | Value::Interval(..)) => {
            let elements = to_finite_set(left)?;
            let other = to_finite_set(right)?;
            if elements.len() != other.len() {
                return Ok(Some(false));
            }
            are_elements_equal_like_tlc(&elements, &other)
        }
        (Value::Lazy(lazy), _) => match &lazy.kind {
            LazyKind::Infinite(set @ (InfiniteSet::Nat | InfiniteSet::Int | InfiniteSet::String)) => {
                compare_user_value(*set, left, right).map(|ordering| Some(ordering == Ordering::Equal))
            }
            LazyKind::Infinite(_) | LazyKind::Sequences(_) => Ok(None),
            _ => get_set_equality_error(left, right),
        },
        (Value::Set(_) | Value::Interval(..), Value::Lazy(_)) => get_set_equality_error(left, right),
        _ => Ok(None),
    }
}

// FcnRcdValue.java:261-333 compares the domains, through their intervals when they have them, before the values.
fn equals_fcn_rcd_like_tlc(view: &FcnRcdView, other: &FcnRcdView) -> CheckResult<Option<bool>> {
    if view.range.len() != other.range.len() {
        return Ok(Some(false));
    }
    match (view.low, other.low) {
        (Some(low), Some(other_low)) => {
            if !view.range.is_empty() && low != other_low {
                return Ok(Some(false));
            }
        }
        (Some(low), None) | (None, Some(low)) => {
            let domain = if view.low.is_some() { other.domain } else { view.domain };
            for (index, key) in domain.iter().enumerate() {
                let Value::Int(key) = key else {
                    return Err(value_error(format!("Attempted to compare an integer with non-integer:\n{}.", get_message_text(key)?)));
                };
                if *key as i64 != low as i64 + index as i64 {
                    return Ok(Some(false));
                }
            }
        }
        (None, None) => match are_elements_equal_like_tlc(view.domain, other.domain)? {
            Some(true) => {}
            result => return Ok(result),
        },
    }
    are_elements_equal_like_tlc(view.range, other.range)
}

// SetEnumValue.java:131-136: a UserValue has no toSetEnum, so the set converts itself and fails.
fn get_set_equality_error(left: &Value, right: &Value) -> CheckResult<Option<bool>> {
    if !matches!(right, Value::Lazy(other) if is_user_value(&other.kind)) {
        return Ok(None);
    }
    let set = Value::Set(to_finite_set(left)?);
    Err(get_mismatch_error("Attempted to check equality of the set ", &set, " with the value:\n", right))
}

fn is_user_value(kind: &LazyKind) -> bool {
    matches!(kind, LazyKind::Infinite(_) | LazyKind::Sequences(_))
}

// UserValue.java:24-31 hands another UserValue to Naturals.java:224, Integers.java:214 or Strings.java:29, which rank Nat below Int.
fn compare_user_value(set: InfiniteSet, left: &Value, right: &Value) -> CheckResult<Ordering> {
    let Value::Lazy(other) = right else {
        return match right {
            Value::Model(_) => Ok(Ordering::Greater),
            _ => Err(get_mismatch_error("Attempted to compare overridden value ", left, " with non-overridden value:\n", right)),
        };
    };
    match &other.kind {
        LazyKind::Infinite(other_set) if *other_set == set => Ok(Ordering::Equal),
        LazyKind::Infinite(InfiniteSet::Int) if set == InfiniteSet::Nat => Ok(Ordering::Less),
        LazyKind::Infinite(InfiniteSet::Nat) if set == InfiniteSet::Int => Ok(Ordering::Greater),
        kind if is_user_value(kind) => Err(match (get_message_text(left), get_message_text(right)) {
            (Ok(left_text), Ok(right_text)) => value_error(format!("Attempted to compare {left_text} with the value\n{right_text}")),
            (Err(error), _) | (_, Err(error)) => error,
        }),
        LazyKind::Unnormalized(..) => Err(tlc_error("TLC's comparison of an overridden value with a set it cannot normalize")),
        _ => Err(get_mismatch_error("Attempted to compare overridden value ", left, " with non-overridden value:\n", right)),
    }
}

fn are_elements_equal_like_tlc(elements: &[Value], other: &[Value]) -> CheckResult<Option<bool>> {
    for (element, other_element) in elements.iter().zip(other) {
        match equals_like_tlc(element, other_element)? {
            Some(true) => {}
            result => return Ok(result),
        }
    }
    Ok(Some(true))
}

pub fn values_equal(left: &Value, right: &Value) -> CheckResult<bool> {
    match (left, right) {
        (Value::Int(left), Value::Int(right)) => Ok(left == right),
        (Value::Bool(left), Value::Bool(right)) => Ok(left == right),
        (Value::Str(left), Value::Str(right)) => Ok(is_same_string(left, right)),
        (Value::Model(left_model), Value::Model(right_model)) => {
            check_model_value_types(left, right)?;
            Ok(Rc::ptr_eq(left_model, right_model) || left_model.name == right_model.name)
        }
        (Value::Function(left), Value::Function(right)) => {
            if Rc::ptr_eq(left, right) {
                return Ok(true);
            }
            if left.class == Some(FunctionClass::Record) && !right.domain.iter().all(|key| matches!(key, Value::Str(_))) {
                return Err(tlc_error("TLC's error for checking equality of a record with a non-record"));
            }
            if left.domain.len() != right.domain.len() {
                return Ok(false);
            }
            let is_same_domain = Rc::ptr_eq(&left.domain, &right.domain)
                || (left.class == Some(FunctionClass::Tuple) && right.class == Some(FunctionClass::Tuple));
            for index in 0..if is_same_domain { 0 } else { left.domain.len() } {
                if !values_equal(&left.domain[index], &right.domain[index])? {
                    return Ok(false);
                }
            }
            for index in 0..left.range.len() {
                if !values_equal(&left.range[index], &right.range[index])? {
                    return Ok(false);
                }
            }
            Ok(true)
        }
        (Value::Set(left), Value::Set(right)) => {
            if Rc::ptr_eq(left, right) {
                return Ok(true);
            }
            if left.len() != right.len() {
                return Ok(false);
            }
            for index in 0..left.len() {
                if !values_equal(&left[index], &right[index])? {
                    return Ok(false);
                }
            }
            Ok(true)
        }
        (Value::Lambda(_), _) | (_, Value::Lambda(_)) => Err(create_comparison_error(left, right)),
        (Value::Model(_), _) | (_, Value::Model(_)) => {
            check_model_value_types(left, right)?;
            Ok(false)
        }
        (Value::Interval(left_low, left_high), Value::Interval(right_low, right_high)) => {
            let size = get_interval_size(*left_low, *left_high)?;
            Ok(size == get_interval_size(*right_low, *right_high)? && (size == 0 || left_low == right_low))
        }
        (Value::Lazy(left_lazy), Value::Lazy(right_lazy)) if is_compared_by_parts(&left_lazy.kind, &right_lazy.kind) => {
            are_sets_equal_by_parts(left, right, &left_lazy.kind, &right_lazy.kind)
        }
        (Value::Lazy(left_lazy), Value::Lazy(right_lazy)) if matches!((&left_lazy.kind, &right_lazy.kind), (LazyKind::Infinite(_), LazyKind::Infinite(_))) => {
            match (&left_lazy.kind, &right_lazy.kind) {
                (LazyKind::Infinite(left_set), LazyKind::Infinite(right_set)) if left_set == right_set && *left_set != InfiniteSet::Any => Ok(true),
                _ => Err(tlc_error("TLC's error for comparing two different infinite sets")),
            }
        }
        _ if is_set_value(left) && is_set_value(right) => {
            if let Some(error) = get_unnormalized_operand_error(left, right) {
                return Err(error);
            }
            let left_set = to_finite_set(left)?;
            let right_set = to_finite_set(right)?;
            if left_set.len() != right_set.len() {
                return Ok(false);
            }
            for index in 0..left_set.len() {
                if !values_equal(&left_set[index], &right_set[index])? {
                    return Ok(false);
                }
            }
            Ok(true)
        }
        _ => Err(create_comparison_error(left, right)),
    }
}

fn is_compared_by_parts(left: &LazyKind, right: &LazyKind) -> bool {
    matches!(
        (left, right),
        (LazyKind::Subset(_), LazyKind::Subset(_))
            | (LazyKind::FunctionSet(..), LazyKind::FunctionSet(..))
            | (LazyKind::RecordSet(..), LazyKind::RecordSet(..))
            | (LazyKind::Product(_), LazyKind::Product(_))
    )
}

fn get_sorted_fields<'a>(names: &'a [Rc<StringValue>], sets: &'a [Value]) -> Vec<(&'a Rc<StringValue>, &'a Value)> {
    let mut fields: Vec<(&Rc<StringValue>, &Value)> = names.iter().zip(sets.iter()).collect();
    fields.sort_by(|left, right| compare_strings(left.0, right.0));
    fields
}

fn are_sets_equal_by_parts(left: &Value, right: &Value, left_kind: &LazyKind, right_kind: &LazyKind) -> CheckResult<bool> {
    match (left_kind, right_kind) {
        (LazyKind::Subset(left_base), LazyKind::Subset(right_base)) => values_equal(left_base, right_base),
        (LazyKind::FunctionSet(left_domain, left_range), LazyKind::FunctionSet(right_domain, right_range)) => {
            let is_unit = is_empty_set(left_domain)?;
            let is_other_unit = is_empty_set(right_domain)?;
            if is_unit || is_other_unit {
                return Ok(is_unit == is_other_unit);
            }
            let is_empty = is_empty_set(left_range)?;
            let is_other_empty = is_empty_set(right_range)?;
            if is_empty || is_other_empty {
                return Ok(is_empty == is_other_empty);
            }
            Ok(values_equal(left_domain, right_domain)? && values_equal(left_range, right_range)?)
        }
        (LazyKind::RecordSet(left_names, left_sets), LazyKind::RecordSet(right_names, right_sets)) => {
            if is_empty_set(left)? {
                return is_empty_set(right);
            }
            if is_empty_set(right)? || left_names.len() != right_names.len() {
                return Ok(false);
            }
            for (left_field, right_field) in get_sorted_fields(left_names, left_sets).into_iter().zip(get_sorted_fields(right_names, right_sets)) {
                if left_field.0.text != right_field.0.text || !values_equal(left_field.1, right_field.1)? {
                    return Ok(false);
                }
            }
            Ok(true)
        }
        (LazyKind::Product(left_factors), LazyKind::Product(right_factors)) => {
            if is_empty_set(left)? {
                return is_empty_set(right);
            }
            if is_empty_set(right)? || left_factors.len() != right_factors.len() {
                return Ok(false);
            }
            for (left_factor, right_factor) in left_factors.iter().zip(right_factors.iter()) {
                if !values_equal(left_factor, right_factor)? {
                    return Ok(false);
                }
            }
            Ok(true)
        }
        _ => Err(unsupported("comparing these sets by their parts")),
    }
}

pub fn sort_like_tlc(elements: &[Value]) -> CheckResult<Vec<Value>> {
    let mut sorted: Vec<Value> = Vec::with_capacity(elements.len());
    for element in elements {
        let mut comparison = Ordering::Less;
        let mut position = 0;
        let mut low = 0;
        let mut high = sorted.len();
        while low < high {
            position = low + ((high - low) >> 1);
            comparison = compare_like_tlc(element, &sorted[position])?;
            match comparison {
                Ordering::Equal => break,
                Ordering::Less => high = position,
                Ordering::Greater => low = position + 1,
            }
        }
        if comparison != Ordering::Equal {
            sorted.insert(if comparison == Ordering::Less { position } else { position + 1 }, element.clone());
        }
    }
    Ok(sorted)
}

// TLC's ValueVec#search: binary search with the element as compareTo's receiver in a normalized set, else equals in stored order with the set's element as receiver.
pub fn search_like_tlc(elements: &[Value], element: &Value, is_normalized: bool) -> CheckResult<bool> {
    if !is_normalized {
        for item in elements {
            if is_equal_like_tlc(item, element)? {
                return Ok(true);
            }
        }
        return Ok(false);
    }
    let mut low = 0;
    let mut high = elements.len();
    while low < high {
        let middle = low + ((high - low) >> 1);
        match compare_like_tlc(element, &elements[middle])? {
            Ordering::Equal => return Ok(true),
            Ordering::Less => high = middle,
            Ordering::Greater => low = middle + 1,
        }
    }
    Ok(false)
}

fn compare_like_tlc(left: &Value, right: &Value) -> CheckResult<Ordering> {
    match compare_values(left, right) {
        Err(error) if error.kind != CheckErrorKind::Evaluation => compare_exactly(left, right),
        result => result,
    }
}

#[cold]
fn compare_exactly(left: &Value, right: &Value) -> CheckResult<Ordering> {
    match left {
        Value::Int(_) => compare_scalar_exactly(left, right, "integer"),
        Value::Str(_) => compare_scalar_exactly(left, right, "string"),
        Value::Bool(_) => compare_scalar_exactly(left, right, "boolean"),
        Value::Model(model) => match right {
            Value::Model(other) if model.model_type.is_some() && other.model_type.is_some() && model.model_type != other.model_type => {
                Err(get_mismatch_error("Attempted to compare the differently-typed model values ", left, " and ", right))
            }
            Value::Model(_) => compare_values(left, right),
            _ if model.model_type.is_none() => Ok(Ordering::Less),
            _ => Err(get_mismatch_error("Attempted to compare the typed model value ", left, " and non-model value\n", right)),
        },
        Value::Set(_) | Value::Interval(..) => compare_set_exactly(left, right),
        Value::Function(function) => match function.class {
            Some(FunctionClass::Tuple) => match get_sequence_elements(right) {
                Some(elements) => {
                    if function.range.len() != elements.len() {
                        return Ok(function.range.len().cmp(&elements.len()));
                    }
                    compare_elements_exactly(&function.range, elements)
                }
                None => match right {
                    Value::Lambda(lambda) => Err(get_lambda_tuple_error(lambda)),
                    _ => compare_fcn_rcd_exactly(&get_fcn_rcd_view(function), left, right),
                },
            },
            Some(FunctionClass::Record) => compare_record_exactly(function, left, right),
            _ => compare_fcn_rcd_exactly(&get_fcn_rcd_view(function), left, right),
        },
        Value::Lambda(lambda) => Err(get_lambda_conversion_error(lambda)),
        Value::Lazy(lazy) => match (get_unnormalized(left), right) {
            (Some(_), Value::Model(model)) => compare_with_model(model, right, left),
            (Some((_, error)), _) => Err(error.clone()),
            (None, _) => match &lazy.kind {
                LazyKind::Infinite(set @ (InfiniteSet::Nat | InfiniteSet::Int | InfiniteSet::String)) => compare_user_value(*set, left, right),
                LazyKind::Infinite(_) | LazyKind::Sequences(_) => Err(tlc_error("TLC's comparison of a lazy set")),
                _ if matches!(right, Value::Lazy(other) if is_user_value(&other.kind)) => compare_set_exactly(left, right),
                _ => Err(tlc_error("TLC's comparison of a lazy set")),
            },
        },
    }
}

fn compare_with_model(model: &ModelValue, model_value: &Value, receiver: &Value) -> CheckResult<Ordering> {
    if model.model_type.is_some() {
        return Err(get_mismatch_error("Attempted to compare the typed model value ", model_value, " and the non-model value\n", receiver));
    }
    Ok(Ordering::Greater)
}

fn compare_scalar_exactly(left: &Value, right: &Value, kind: &str) -> CheckResult<Ordering> {
    if std::mem::discriminant(left) == std::mem::discriminant(right) {
        return compare_values(left, right);
    }
    if let Value::Model(model) = right {
        return compare_with_model(model, right, left);
    }
    Err(get_mismatch_error(&format!("Attempted to compare {kind} "), left, &format!(" with non-{kind}:\n"), right))
}

fn compare_elements_exactly(elements: &[Value], other: &[Value]) -> CheckResult<Ordering> {
    for (element, other_element) in elements.iter().zip(other) {
        let comparison = compare_like_tlc(element, other_element)?;
        if comparison != Ordering::Equal {
            return Ok(comparison);
        }
    }
    Ok(Ordering::Equal)
}

fn compare_set_exactly(left: &Value, right: &Value) -> CheckResult<Ordering> {
    if let (Value::Interval(..), Value::Interval(..)) = (left, right) {
        return compare_values(left, right);
    }
    let set = Value::Set(to_finite_set(left)?);
    let other = match right {
        Value::Set(_) | Value::Interval(..) => to_finite_set(right)?,
        Value::Model(model) => return compare_with_model(model, right, &set),
        Value::Lazy(lazy) if is_user_value(&lazy.kind) => {
            return Err(get_mismatch_error("Attempted to compare the set ", &set, " with the value:\n", right))
        }
        Value::Lazy(_) => {
            return Err(match get_unnormalized(right) {
                Some((_, error)) => error.clone(),
                None => tlc_error("TLC's comparison of a set with a lazy set"),
            })
        }
        _ => return Err(get_mismatch_error("Attempted to compare the set ", &set, " with the value:\n", right)),
    };
    let elements = to_finite_set(&set)?;
    if elements.len() != other.len() {
        return Ok(elements.len().cmp(&other.len()));
    }
    compare_elements_exactly(&elements, &other)
}

struct FcnRcdView<'a> {
    low: Option<i32>,
    domain: &'a [Value],
    range: &'a [Value],
}

fn get_fcn_rcd_view(function: &FunctionValue) -> FcnRcdView<'_> {
    let is_interval = matches!(function.class, None | Some(FunctionClass::Tuple) | Some(FunctionClass::Lambda { domain: LambdaDomain::Interval }));
    let low = match function.domain.first() {
        Some(Value::Int(low)) if is_interval => Some(*low),
        _ if is_interval => Some(1),
        _ => None,
    };
    FcnRcdView { low, domain: &function.domain, range: &function.range }
}

fn compare_fcn_rcd_exactly(view: &FcnRcdView, left: &Value, right: &Value) -> CheckResult<Ordering> {
    let other = match right {
        Value::Function(function) => get_fcn_rcd_view(function),
        Value::Lambda(lambda) => return Err(get_lambda_conversion_error(lambda)),
        Value::Model(model) => return compare_with_model(model, right, left),
        _ => return Err(get_mismatch_error("Attempted to compare the function ", left, " with the value:\n", right)),
    };
    if view.range.len() != other.range.len() {
        return Ok(view.range.len().cmp(&other.range.len()));
    }
    match (view.low, other.low) {
        (Some(_), _) if view.range.is_empty() => return Ok(Ordering::Equal),
        (Some(low), Some(other_low)) if low != other_low => return Ok(low.cmp(&other_low)),
        (Some(_), Some(_)) => {}
        (Some(low), None) => {
            for (index, key) in other.domain.iter().enumerate() {
                let Value::Int(key) = key else {
                    return Err(value_error(format!("Attempted to compare integer with non-integer:\n{}.", get_message_text(key)?)));
                };
                let comparison = (low as i64 + index as i64).cmp(&(*key as i64));
                if comparison != Ordering::Equal {
                    return Ok(comparison);
                }
            }
        }
        (None, Some(other_low)) => {
            for (index, key) in view.domain.iter().enumerate() {
                let Value::Int(key) = key else {
                    return Err(value_error(format!("Attempted to compare integer with non-integer\n{}.", get_message_text(key)?)));
                };
                let comparison = (*key as i64).cmp(&(other_low as i64 + index as i64));
                if comparison != Ordering::Equal {
                    return Ok(comparison);
                }
            }
        }
        (None, None) => {
            let comparison = compare_elements_exactly(view.domain, other.domain)?;
            if comparison != Ordering::Equal {
                return Ok(comparison);
            }
        }
    }
    compare_elements_exactly(view.range, other.range)
}

fn compare_record_exactly(record: &FunctionValue, left: &Value, right: &Value) -> CheckResult<Ordering> {
    let other = match right {
        Value::Function(function) => match function.class {
            Some(FunctionClass::Record) => Some(function),
            Some(FunctionClass::Tuple) => function.domain.is_empty().then_some(function),
            _ if get_fcn_rcd_view(function).low.is_some() => None,
            _ => function.domain.iter().all(|key| matches!(key, Value::Str(_))).then_some(function),
        },
        Value::Lambda(lambda) => return Err(get_lambda_conversion_error(lambda)),
        _ => None,
    };
    let Some(other) = other else {
        if let Value::Model(model) = right {
            return compare_with_model(model, right, left);
        }
        return Err(get_mismatch_error("Attempted to compare record:\n", left, "\nwith non-record\n", right));
    };
    if record.domain.len() != other.domain.len() {
        return Ok(record.domain.len().cmp(&other.domain.len()));
    }
    let comparison = compare_elements_exactly(&record.domain, &other.domain)?;
    if comparison != Ordering::Equal {
        return Ok(comparison);
    }
    compare_elements_exactly(&record.range, &other.range)
}

pub fn normalize_elements(mut elements: Vec<Value>) -> CheckResult<Vec<Value>> {
    let mut error = None;
    elements.sort_by(|left, right| match compare_values(left, right) {
        Ok(ordering) => ordering,
        Err(failure) => {
            error.get_or_insert(failure);
            Ordering::Equal
        }
    });
    if let Some(error) = error {
        return Err(error);
    }
    let mut unique: Vec<Value> = Vec::with_capacity(elements.len());
    for element in elements {
        if let Some(last) = unique.last() {
            if compare_values(last, &element)? == Ordering::Equal {
                continue;
            }
        }
        unique.push(element);
    }
    Ok(unique)
}

fn merge_sorted_sets(left: &[Value], right: &[Value]) -> Option<Vec<Value>> {
    let mut merged = Vec::with_capacity(left.len() + right.len());
    let mut left_index = 0;
    let mut right_index = 0;
    while left_index < left.len() && right_index < right.len() {
        match compare_values(&left[left_index], &right[right_index]).ok()? {
            Ordering::Less => {
                merged.push(left[left_index].clone());
                left_index += 1;
            }
            Ordering::Greater => {
                merged.push(right[right_index].clone());
                right_index += 1;
            }
            Ordering::Equal => {
                merged.push(left[left_index].clone());
                left_index += 1;
                right_index += 1;
            }
        }
    }
    merged.extend(left[left_index..].iter().cloned());
    merged.extend(right[right_index..].iter().cloned());
    Some(merged)
}

pub fn create_enumerated_set(elements: Vec<Value>) -> CheckResult<Value> {
    Ok(Value::Set(Rc::new(normalize_elements(elements)?)))
}

pub fn get_record_order(names: &[Rc<StringValue>]) -> Vec<usize> {
    let mut order: Vec<usize> = (0..names.len()).collect();
    order.sort_by(|left, right| compare_strings(&names[*left], &names[*right]));
    order
}

pub fn create_sorted_record(names: &[Rc<StringValue>], values: Vec<Value>) -> Value {
    let order = get_record_order(names);
    let domain = Rc::new(order.iter().map(|index| Value::Str(names[*index].clone())).collect());
    let range = order.iter().map(|index| values[*index].clone()).collect();
    Value::Function(Rc::new(FunctionValue { domain, range, class: Some(FunctionClass::Record), is_written: false }))
}

pub fn create_function(keys: Vec<Value>, values: Vec<Value>, class: Option<FunctionClass>, is_written: bool) -> CheckResult<Value> {
    let is_sorted = keys.windows(2).all(|pair| matches!(compare_values(&pair[0], &pair[1]), Ok(Ordering::Less)));
    if is_sorted {
        return Ok(Value::Function(Rc::new(FunctionValue { domain: Rc::new(keys), range: values, class, is_written })));
    }
    let mut pairs: Vec<(Value, Value)> = keys.into_iter().zip(values).collect();
    let mut error = None;
    pairs.sort_by(|left, right| match compare_values(&left.0, &right.0) {
        Ok(ordering) => ordering,
        Err(failure) => {
            error.get_or_insert(failure);
            Ordering::Equal
        }
    });
    if let Some(error) = error {
        return Err(error);
    }
    let (domain, range): (Vec<Value>, Vec<Value>) = pairs.into_iter().unzip();
    Ok(Value::Function(Rc::new(FunctionValue { domain: Rc::new(domain), range, class, is_written: true })))
}

fn get_cartesian_product(sets: &[Rc<Vec<Value>>], visit: &mut dyn FnMut(&[Value]) -> CheckResult<()>) -> CheckResult<()> {
    if sets.iter().any(|set| set.is_empty()) {
        return Ok(());
    }
    let mut indexes = vec![0usize; sets.len()];
    let mut current: Vec<Value> = sets.iter().map(|set| set[0].clone()).collect();
    loop {
        visit(&current)?;
        let mut position = sets.len();
        loop {
            if position == 0 {
                return Ok(());
            }
            position -= 1;
            indexes[position] += 1;
            if indexes[position] < sets[position].len() {
                current[position] = sets[position][indexes[position]].clone();
                break;
            }
            indexes[position] = 0;
            current[position] = sets[position][0].clone();
        }
    }
}

pub fn is_tlc_enumerable(value: &Value) -> bool {
    match value {
        Value::Set(_) | Value::Interval(..) => true,
        Value::Lazy(lazy) => match &lazy.kind {
            LazyKind::Infinite(_) | LazyKind::Sequences(_) => false,
            LazyKind::Filter(base, _) => is_tlc_enumerable(base),
            LazyKind::Operation(SetOperator::Cup, left, right) => is_tlc_enumerable(left) && is_tlc_enumerable(right),
            // TLC's SetCapValue enumerates its first operand whenever that operand's class is enumerable, even if enumerating it fails.
            LazyKind::Operation(SetOperator::Cap, left, right) => is_tlc_enumerable(if is_enumerable_class(left) { left } else { right }),
            LazyKind::Operation(SetOperator::Minus, left, _) => is_tlc_enumerable(left),
            _ => true,
        },
        _ => false,
    }
}

fn is_enumerable_class(value: &Value) -> bool {
    matches!(value, Value::Set(_) | Value::Interval(..) | Value::Lazy(_)) && !is_overridden_set(value)
}

pub fn is_overridden_set(value: &Value) -> bool {
    matches!(value, Value::Lazy(lazy) if matches!(lazy.kind, LazyKind::Infinite(_) | LazyKind::Sequences(_)))
}

pub fn has_set_filter(value: &Value) -> bool {
    match value {
        Value::Set(elements) => elements.iter().any(has_set_filter),
        Value::Function(function) => function.domain.iter().chain(function.range.iter()).any(has_set_filter),
        Value::Lambda(lambda) => has_set_filter(&lambda.domain),
        Value::Lazy(lazy) => match &lazy.kind {
            LazyKind::Filter(..) => true,
            LazyKind::Unnormalized(elements, _) => elements.iter().any(has_set_filter),
            LazyKind::Infinite(_) => false,
            LazyKind::Sequences(base) | LazyKind::Subset(base) | LazyKind::Union(base) => has_set_filter(base),
            LazyKind::FunctionSet(domain, range) => has_set_filter(domain) || has_set_filter(range),
            LazyKind::RecordSet(_, sets) | LazyKind::Product(sets) => sets.iter().any(has_set_filter),
            LazyKind::Operation(_, left, right) => has_set_filter(left) || has_set_filter(right),
        },
        _ => false,
    }
}

pub fn check_printable(value: &Value) -> CheckResult<()> {
    match value {
        Value::Set(elements) => elements.iter().try_for_each(check_printable),
        Value::Function(function) => function.domain.iter().chain(function.range.iter()).try_for_each(check_printable),
        // TLC's FcnLambdaValue#toString prints its domain with Value#toString, which swallows the domain's errors.
        Value::Lambda(_) if is_printed_like_tlc(value) => Ok(()),
        Value::Lambda(_) => Err(unsupported("TLC's printing of a function it cannot enumerate")),
        Value::Lazy(lazy) => {
            if let LazyKind::Operation(operator, left, right) = &lazy.kind {
                check_enumerable_operands(*operator, left, right)?;
            }
            let elements = match get_printed_elements(lazy) {
                Ok(Some(elements)) => Ok(Some(Rc::new(elements))),
                Ok(None) => get_strict_expansion(lazy, value),
                Err(error) => Err(error),
            };
            match elements {
                Ok(Some(elements)) => elements.iter().try_for_each(check_printable),
                Ok(None) => Ok(()),
                Err(error) if error.kind == CheckErrorKind::Evaluation => Err(error),
                Err(_) => Err(tlc_error("TLC's error for printing a set it cannot enumerate")),
            }
        }
        _ => Ok(()),
    }
}

// TLC's Print and PrintT deep-normalize their arguments, so every set that these toSetEnum calls enumerate is normalized.
fn get_printed_elements(lazy: &LazySet) -> CheckResult<Option<Vec<Value>>> {
    match &lazy.kind {
        LazyKind::Operation(SetOperator::Cup, left, right)
            if is_enumerated_in_normalized_order(left, true) && is_enumerated_in_normalized_order(right, true) =>
        {
            let mut elements = to_finite_set(left)?.to_vec();
            elements.extend(to_finite_set(right)?.iter().cloned());
            sort_like_tlc(&elements).map(Some)
        }
        LazyKind::Operation(operator @ (SetOperator::Cap | SetOperator::Minus), left, right) => {
            let is_cap = *operator == SetOperator::Cap;
            let (enumerated, other) = if !is_cap || is_enumerable_class(left) { (left, right) } else { (right, left) };
            if !is_enumerated_in_normalized_order(enumerated, true) {
                return Ok(None);
            }
            let mut elements = vec![];
            for element in to_finite_set(enumerated)?.iter() {
                let is_member = match other {
                    Value::Set(items) => search_like_tlc(items, element, true)?,
                    _ => is_element_of(element, other)?,
                };
                if is_member == is_cap {
                    elements.push(element.clone());
                }
            }
            Ok(Some(elements))
        }
        LazyKind::Union(base) => {
            check_union_enumerable(base)?;
            Ok(None)
        }
        LazyKind::Filter(base, _) => {
            let mut source = base;
            while let Value::Lazy(inner) = source {
                let LazyKind::Filter(inner_base, _) = &inner.kind else {
                    break;
                };
                source = inner_base;
            }
            if !is_enumerable_class(source) {
                return Err(value_error(format!(
                    "Attempted to enumerate {{ x \\in S : p(x) }} when S:\n{}\nis not enumerable",
                    get_message_text(source)?
                )));
            }
            Ok(None)
        }
        _ => Ok(None),
    }
}

// UnionValue.java:343-350: TLC's enumerator rejects a nonenumerable set, then a nonenumerable first element.
fn check_union_enumerable(base: &Value) -> CheckResult<()> {
    if !is_enumerable_class(base) {
        get_message_text(base)?;
        return Err(value_error(format!(
            "Attempted to enumerate the nonenumerable set:\n{}",
            pretty_print(format!("UNION({})", format_value(base)))
        )));
    }
    let sets = to_finite_set(base)?;
    let Some(first) = sets.first() else {
        return Ok(());
    };
    let is_first_enumerable = is_enumerable_class(first);
    let is_uniform = sets.iter().all(|set| is_enumerable_class(set) == is_first_enumerable);
    if !is_uniform && !is_enumerated_in_normalized_order(base, true) {
        return Err(unsupported("TLC's order of the sets of a UNION"));
    }
    if !is_first_enumerable {
        return Err(value_error("Attempted to enumerate UNION(s), but some element of s is nonenumerable.".to_string()));
    }
    if !is_uniform {
        return Err(unsupported("TLC's message for a later nonenumerable set of a UNION, which prints its enumerator object"));
    }
    Ok(())
}

// TLC enumerates these sets in normalized order once their element sets are: SubsetValue#elementsNormalized and the enumerators of SetOfTuplesValue, SetOfRcdsValue and SetOfFcnsValue.
fn is_enumerated_in_normalized_order(value: &Value, is_deep_normalized: bool) -> bool {
    match value {
        Value::Set(elements) => is_deep_normalized || elements.len() <= 1,
        Value::Interval(..) => true,
        Value::Lazy(lazy) => match &lazy.kind {
            LazyKind::Subset(_) => true,
            LazyKind::Product(sets) | LazyKind::RecordSet(_, sets) => {
                sets.iter().all(|set| is_enumerated_in_normalized_order(set, is_deep_normalized))
            }
            LazyKind::FunctionSet(_, range) => is_enumerated_in_normalized_order(range, is_deep_normalized),
            _ => false,
        },
        _ => false,
    }
}

fn check_enumerable_operands(operator: SetOperator, left: &Value, right: &Value) -> CheckResult<()> {
    let is_enumerable = |value: &Value| is_set_value(value) && !is_overridden_set(value);
    let message = match operator {
        SetOperator::Cup if !is_enumerable(left) || !is_enumerable(right) => format!(
            "Attempted to enumerate S \\cup T when S:\n{}\nand T:\n{}\nare not both enumerable",
            get_message_text(left)?,
            get_message_text(right)?
        ),
        SetOperator::Cap if !is_enumerable(left) && !is_enumerable(right) => format!(
            "Attempted to enumerate S \\cap T when neither S:\n{}\nnor T:\n{}\nis enumerable",
            get_message_text(left)?,
            get_message_text(right)?
        ),
        SetOperator::Minus if !is_enumerable(left) => {
            format!("Attempted to enumerate S \\ T when S:\n{}\nis not enumerable.", get_message_text(left)?)
        }
        _ => return Ok(()),
    };
    Err(value_error(message))
}

fn get_strict_expansion(lazy: &LazySet, value: &Value) -> CheckResult<Option<Rc<Vec<Value>>>> {
    let get_product_size = |sets: &[Value]| -> CheckResult<usize> {
        let mut size = 1usize;
        for set in sets {
            if size == 0 {
                return Ok(0);
            }
            size = size.saturating_mul(get_cardinality(set)?);
        }
        Ok(size)
    };
    let is_expanded = match &lazy.kind {
        LazyKind::Operation(..) | LazyKind::Union(_) | LazyKind::Filter(..) | LazyKind::Unnormalized(..) => true,
        LazyKind::Subset(base) => get_cardinality(base)? <= MAXIMUM_EXPANDED_SUBSET_BASE,
        LazyKind::FunctionSet(domain, range) => {
            let domain_size = if is_empty_set(domain)? { 0 } else { get_cardinality(domain)? };
            let size = if domain_size == 0 { 1 } else { get_cardinality(range)?.saturating_pow(domain_size as u32) };
            size <= MAXIMUM_EXPANDED_PRODUCT
        }
        LazyKind::RecordSet(_, sets) => get_product_size(sets)? <= MAXIMUM_EXPANDED_PRODUCT,
        LazyKind::Product(factors) => get_product_size(factors)? <= MAXIMUM_EXPANDED_PRODUCT,
        LazyKind::Infinite(_) | LazyKind::Sequences(_) => false,
    };
    if !is_expanded {
        return Ok(None);
    }
    Ok(Some(to_finite_set(value)?))
}

pub fn is_finite_set(value: &Value) -> CheckResult<bool> {
    let Value::Lazy(lazy) = value else {
        return match value {
            Value::Set(_) | Value::Interval(..) | Value::Function(_) => Ok(true),
            Value::Lambda(_) => Err(match get_message_text(value) {
                Ok(text) => value_error(format!("Attempted to check if the function:\n{text}\nis a finite set.")),
                Err(error) => error,
            }),
            _ => Err(tlc_error(&format!("TLC's error for checking whether {} is a finite set", format_value(value)))),
        };
    };
    match &lazy.kind {
        LazyKind::Infinite(_) => Ok(false),
        LazyKind::Unnormalized(..) => Ok(true),
        LazyKind::Sequences(base) => Ok(is_finite_set(base)? && is_empty_set(base)?),
        LazyKind::Subset(base) => is_finite_set(base),
        LazyKind::FunctionSet(domain, range) => {
            let is_finite_domain = is_finite_set(domain)?;
            if is_finite_domain && is_empty_set(domain)? {
                return Ok(true);
            }
            let is_finite_range = is_finite_set(range)?;
            if is_finite_range && is_empty_set(range)? {
                return Ok(true);
            }
            Ok(is_finite_range && (is_finite_domain || get_cardinality(range)? == 1))
        }
        LazyKind::RecordSet(_, parts) | LazyKind::Product(parts) => {
            let mut is_all_finite = true;
            for part in parts.iter() {
                if !is_finite_set(part)? {
                    is_all_finite = false;
                } else if is_empty_set(part)? {
                    return Ok(true);
                }
            }
            Ok(is_all_finite)
        }
        LazyKind::Union(base) => {
            if !is_tlc_enumerable(base) {
                return Err(tlc_error("TLC's error for checking whether a nonenumerable UNION is a finite set"));
            }
            for set in to_finite_set(base)?.iter() {
                if !is_finite_set(set)? {
                    return Ok(false);
                }
            }
            Ok(true)
        }
        LazyKind::Operation(SetOperator::Cup, left, right) => Ok(is_finite_set(left)? && is_finite_set(right)?),
        LazyKind::Operation(SetOperator::Cap, left, right) => {
            if !is_finite_set(left)? && !is_finite_set(right)? {
                return Err(tlc_error("TLC's error for checking whether an intersection of infinite sets is a finite set"));
            }
            Ok(true)
        }
        LazyKind::Operation(SetOperator::Minus, left, right) => {
            if is_finite_set(left)? {
                return Ok(true);
            }
            if !is_finite_set(right)? {
                return Err(tlc_error("TLC's error for checking whether a difference of infinite sets is a finite set"));
            }
            Ok(false)
        }
        LazyKind::Filter(base, _) => {
            if !is_finite_set(base)? {
                return Err(tlc_error("TLC's error for checking whether a filter of an infinite set is a finite set"));
            }
            Ok(true)
        }
    }
}

// SetOfFcnsValue.java:119: TLC prints the element without pretty-printing it.
fn get_non_function_member_error(element: &Value, set: &Value) -> CheckError {
    if get_unnormalized(element).is_some() || get_unnormalized(set).is_some() {
        return unsupported("TLC's error for printing a set it cannot normalize in a membership error");
    }
    match (get_message_text(element), get_message_text(set)) {
        (Ok(_), Ok(set_text)) => {
            value_error(format!("Attempted to check if \n{}\nwhich is not a TLC function value, is in the set of functions:\n{set_text}", format_value(element)))
        }
        (Err(error), _) | (_, Err(error)) => error,
    }
}

// SetOfRcdsValue.java:104: TLC prints the element without pretty-printing it.
fn get_non_record_error(element: &Value, set: &Value) -> CheckError {
    match (get_message_text(element), get_message_text(set)) {
        (Ok(_), Ok(set_text)) => value_error(format!("Attempted to check if non-record\n{}\nis in the set of records:\n{set_text}", format_value(element))),
        (Err(error), _) | (_, Err(error)) => error,
    }
}

// ModelValue.java:258 fails for a typed model value.
fn get_model_value_member(element: &Value, set: &Value) -> CheckResult<bool> {
    if matches!(element, Value::Model(model) if model.model_type.is_none()) {
        return Ok(false);
    }
    match (get_message_text(element), get_message_text(set)) {
        (Ok(text), Ok(set_text)) => Err(value_error(format!("Attempted to check if the typed model value {text} is an element of\n{set_text}"))),
        (Err(error), _) | (_, Err(error)) => Err(error),
    }
}

pub fn is_empty_set(value: &Value) -> CheckResult<bool> {
    match value {
        Value::Set(elements) => Ok(elements.is_empty()),
        Value::Interval(low, high) => Ok(get_interval_size(*low, *high)? == 0),
        Value::Lazy(lazy) => match &lazy.kind {
            LazyKind::Infinite(InfiniteSet::Any) => Err(value_error("Shouldn't call isEmpty() on value ANY".to_string())),
            LazyKind::Unnormalized(elements, _) => Ok(elements.is_empty()),
            LazyKind::Infinite(_) | LazyKind::Subset(_) | LazyKind::Sequences(_) => Ok(false),
            LazyKind::Product(sets) | LazyKind::RecordSet(_, sets) => {
                for set in sets {
                    if is_empty_set(set)? {
                        return Ok(true);
                    }
                }
                Ok(false)
            }
            LazyKind::FunctionSet(domain, range) => Ok(!is_empty_set(domain)? && is_empty_set(range)?),
            LazyKind::Union(_) | LazyKind::Operation(..) | LazyKind::Filter(..) => Ok(to_finite_set(value)?.is_empty()),
        },
        _ => Err(get_emptiness_error(value)),
    }
}

#[cold]
fn get_size_error(kind: &str, value: &Value) -> CheckError {
    match get_message_text(value) {
        Ok(text) => value_error(format!("Attempted to compute the number of elements in the {kind} {text}.")),
        Err(error) => error,
    }
}

#[cold]
fn get_emptiness_error(value: &Value) -> CheckError {
    if !is_printed_like_tlc(value) {
        return unsupported("TLC's printing of this value in an error message");
    }
    value_error(format!("Shouldn't call isEmpty() on value {}", format_value(value)))
}

fn describe_unenumerable_function_set(part: &str, set: &Value) -> String {
    format!("Attempted to enumerate a set of the form [D -> R],but the {part}:\n{}\ncannot be enumerated.", pretty_print(format_value(set)))
}

fn get_component_elements(sets: &[Value], describe: impl Fn(usize, &Value) -> String) -> CheckResult<Vec<Rc<Vec<Value>>>> {
    let mut lists = Vec::with_capacity(sets.len());
    for (index, set) in sets.iter().enumerate() {
        if is_overridden_set(set) {
            return Err(value_error(describe(index, set)));
        }
        lists.push(to_finite_set(set)?);
    }
    Ok(lists)
}

// TLC's SetEnumValue#cap and #diff test elements in the order they were written, and its lazy sets in their own enumeration order.
fn hide_unordered_membership_error(error: CheckError, enumerated: &Value, other: &Value) -> CheckError {
    if error.kind != CheckErrorKind::Evaluation
        || is_enumerated_in_normalized_order(enumerated, false)
        || is_same_membership_error(&error, enumerated, other)
    {
        return error;
    }
    unsupported("TLC's order of the elements of a set it tests for membership")
}

#[cold]
fn is_same_membership_error(error: &CheckError, enumerated: &Value, other: &Value) -> bool {
    if has_set_filter(enumerated) || has_set_filter(other) {
        return false;
    }
    let Ok(elements) = to_finite_set(enumerated) else {
        return false;
    };
    elements.iter().all(|element| match is_element_of(element, other) {
        Ok(_) => true,
        Err(failure) => failure.kind == error.kind && failure.message == error.message,
    })
}

pub fn to_finite_set(value: &Value) -> CheckResult<Rc<Vec<Value>>> {
    match value {
        Value::Set(elements) => Ok(elements.clone()),
        Value::Interval(low, high) => {
            let size = get_interval_size(*low, *high)?;
            if size > DEFAULT_SET_BOUND {
                return Err(unsupported("an interval larger than TLC's set bound"));
            }
            Ok(Rc::new((0..size as i32).map(|offset| Value::Int(low + offset)).collect()))
        }
        Value::Lazy(lazy) => {
            if let Some(elements) = lazy.enumerated.get() {
                if lazy.has_effects {
                    return Err(unsupported("TLC's choice between keeping and re-enumerating a lazy set whose predicate has effects"));
                }
                return Ok(elements.clone());
            }
            let elements = match &lazy.kind {
                LazyKind::Unnormalized(_, error) => return Err(error.clone()),
                LazyKind::Subset(base @ Value::Function(function)) => {
                    // SubsetValue.java:535-547: TLC sizes the base before it enumerates it, so an empty function counts as an empty set.
                    if !function.domain.is_empty() {
                        return Err(value_error(format!(
                            "Attempted to compute the value of an expression of form\nSUBSET S, but S is a non-enumerable value:\n{}",
                            get_message_text(base)?
                        )));
                    }
                    vec![Value::Set(Rc::new(vec![]))]
                }
                LazyKind::Subset(base) => {
                    let base = to_finite_set(base)?;
                    if base.len() > 20 {
                        return Err(unsupported("SUBSET of a set with more than 20 elements"));
                    }
                    // TLC's SubsetValue#elementsNormalized yields the subsets already sorted, by size and then by index.
                    let count = base.len();
                    let mut subsets = Vec::with_capacity(1 << count);
                    let mut indices = Vec::with_capacity(count);
                    for size in 0..=count {
                        indices.clear();
                        indices.extend(0..size);
                        loop {
                            subsets.push(Value::Set(Rc::new(indices.iter().map(|index| base[*index].clone()).collect())));
                            let Some(position) = (0..size).rev().find(|position| indices[*position] < count - size + position) else {
                                break;
                            };
                            indices[position] += 1;
                            for next in position + 1..size {
                                indices[next] = indices[next - 1] + 1;
                            }
                        }
                    }
                    subsets
                }
                LazyKind::FunctionSet(_, _) if is_empty_set(value)? => vec![],
                LazyKind::FunctionSet(domain_set, range_set) => {
                    if is_overridden_set(domain_set) {
                        return Err(value_error(describe_unenumerable_function_set("domain D", domain_set)));
                    }
                    let domain = to_finite_set(domain_set)?;
                    if !domain.is_empty() && is_overridden_set(range_set) {
                        return Err(value_error(describe_unenumerable_function_set("range R", range_set)));
                    }
                    let range = if domain.is_empty() { Rc::new(vec![]) } else { to_finite_set(range_set)? };
                    let sets: Vec<Rc<Vec<Value>>> = domain.iter().map(|_| range.clone()).collect();
                    let class = (!matches!(domain_set, Value::Interval(..))).then_some(FunctionClass::Enumerated);
                    let mut functions = vec![];
                    get_cartesian_product(&sets, &mut |values| {
                        functions.push(Value::Function(Rc::new(FunctionValue {
                            domain: domain.clone(),
                            range: values.to_vec(),
                            class,
                            is_written: false,
                        })));
                        Ok(())
                    })?;
                    functions
                }
                LazyKind::RecordSet(..) | LazyKind::Product(_) if is_empty_set(value)? => vec![],
                LazyKind::RecordSet(names, sets) => {
                    let sets = get_component_elements(sets, |index, set| {
                        format!(
                            "Attempted to enumerate a set of the form [l1 : v1, ..., ln : vn],\nbut can't enumerate the value of the `{}' field:\n{}",
                            names[index].text,
                            pretty_print(format_value(set))
                        )
                    })?;
                    let mut records = vec![];
                    get_cartesian_product(&sets, &mut |values| {
                        records.push(create_sorted_record(names, values.to_vec()));
                        Ok(())
                    })?;
                    normalize_elements(records)?
                }
                LazyKind::Product(factors) => {
                    let sets = get_component_elements(factors, |index, set| {
                        format!(
                            "Attempted to enumerate a set of the form s1 \\X s2 ... \\X sn,\nbut can't enumerate s{index}:\n{}",
                            pretty_print(format_value(set))
                        )
                    })?;
                    let mut tuples = vec![];
                    let domain: Rc<Vec<Value>> = Rc::new((1..=sets.len() as i32).map(Value::Int).collect());
                    get_cartesian_product(&sets, &mut |values| {
                        tuples.push(create_tuple_with_domain(domain.clone(), values.to_vec()));
                        Ok(())
                    })?;
                    tuples
                }
                LazyKind::Operation(operator, left, right) => get_operation_elements(*operator, left, right)?,
                LazyKind::Union(base) => {
                    let mut elements = vec![];
                    for set in to_finite_set(base)?.iter() {
                        elements.extend(to_finite_set(set)?.iter().cloned());
                    }
                    normalize_elements(elements)?
                }
                LazyKind::Filter(base, predicate) => {
                    // TLC's SetPredValue enumerates an unconverted inner filter element by element.
                    let mut predicates = vec![predicate];
                    let mut source = base;
                    while let Value::Lazy(inner) = source {
                        match (&inner.kind, inner.enumerated.get()) {
                            (LazyKind::Filter(inner_base, inner_predicate), None) => {
                                predicates.push(inner_predicate);
                                source = inner_base;
                            }
                            _ => break,
                        }
                    }
                    let is_interleaved = matches!(source, Value::Lazy(inner) if matches!(inner.kind, LazyKind::Operation(..)) && inner.enumerated.get().is_none());
                    if is_interleaved && (is_effectful(source) || predicates.iter().any(|predicate| predicate.has_effects())) {
                        return Err(unsupported(INTERLEAVED_FILTER));
                    }
                    let mut elements = vec![];
                    'elements: for element in to_finite_set(source).map_err(|error| get_interleaved_error(is_interleaved, error))?.iter() {
                        for predicate in predicates.iter().rev() {
                            if !predicate.test(element).map_err(|error| get_interleaved_error(is_interleaved, error))? {
                                continue 'elements;
                            }
                        }
                        elements.push(element.clone());
                    }
                    elements
                }
                LazyKind::Infinite(_) | LazyKind::Sequences(_) => {
                    return Err(tlc_error(&format!("TLC's error for enumerating {}", format_value(value))))
                }
            };
            let elements = Rc::new(elements);
            let _ = lazy.enumerated.set(elements.clone());
            Ok(elements)
        }
        _ => Err(tlc_error(&format!("TLC's error for enumerating the non-set {}", format_value(value)))),
    }
}

const INTERLEAVED_FILTER: &str = "TLC's order of evaluation in a set filter over a lazy set operation, which its enumerators interleave";

fn get_interleaved_error(is_interleaved: bool, error: CheckError) -> CheckError {
    if is_interleaved && error.is_evaluation() {
        unsupported(INTERLEAVED_FILTER)
    } else {
        error
    }
}

pub fn get_operation_elements(operator: SetOperator, left: &Value, right: &Value) -> CheckResult<Vec<Value>> {
    Ok(match operator {
        SetOperator::Cup => {
            let left = to_finite_set(left)?;
            let right = to_finite_set(right)?;
            match merge_sorted_sets(&left, &right) {
                Some(elements) => elements,
                None => {
                    let mut elements = left.to_vec();
                    elements.extend(right.iter().cloned());
                    normalize_elements(elements)?
                }
            }
        }
        SetOperator::Cap => {
            let (enumerated, other) = if is_enumerable_class(left) { (left, right) } else { (right, left) };
            let mut elements = vec![];
            for element in to_finite_set(enumerated)?.iter() {
                if is_element_of(element, other).map_err(|error| hide_unordered_membership_error(error, enumerated, other))? {
                    elements.push(element.clone());
                }
            }
            elements
        }
        SetOperator::Minus => {
            let mut elements = vec![];
            for element in to_finite_set(left)?.iter() {
                if !is_element_of(element, right).map_err(|error| hide_unordered_membership_error(error, left, right))? {
                    elements.push(element.clone());
                }
            }
            elements
        }
    })
}

fn get_product_cardinality(sets: &[Value]) -> CheckResult<usize> {
    let mut product = 1usize;
    for set in sets {
        product = product.saturating_mul(get_cardinality(set)?);
        if product as i64 > MAXIMUM_INTEGER {
            return Err(tlc_error("TLC's overflow error for the number of elements in a set"));
        }
    }
    Ok(product)
}

pub fn get_cardinality(value: &Value) -> CheckResult<usize> {
    let Value::Lazy(lazy) = value else {
        return match value {
            Value::Interval(low, high) => get_interval_size(*low, *high),
            Value::Set(elements) => Ok(elements.len()),
            Value::Function(function) => Ok(function.domain.len()),
            Value::Lambda(lambda) => get_cardinality(&lambda.domain),
            Value::Model(_) => Err(get_size_error("model value", value)),
            Value::Bool(_) => Err(get_size_error("boolean", value)),
            Value::Int(_) => Err(get_size_error("integer", value)),
            _ => Err(get_size_error("string", value)),
        };
    };
    match &lazy.kind {
        LazyKind::Infinite(_) | LazyKind::Sequences(_) => Err(get_size_error("overridden value", value)),
        LazyKind::Subset(base) => {
            let size = get_cardinality(base)?;
            if size >= 31 {
                return Err(tlc_error("TLC's overflow error for the number of elements in a set"));
            }
            Ok(1 << size)
        }
        LazyKind::FunctionSet(domain, range) => {
            if is_empty_set(domain)? {
                return Ok(1);
            }
            if is_empty_set(range)? {
                return Ok(0);
            }
            if get_cardinality(range)? == 1 {
                return Ok(1);
            }
            let domain_size = get_cardinality(domain)?;
            let range_size = get_cardinality(range)?;
            let mut size = 1usize;
            for _ in 0..domain_size {
                size = size.saturating_mul(range_size);
                if size as i64 > MAXIMUM_INTEGER {
                    return Err(tlc_error("TLC's overflow error for the number of elements in a set"));
                }
            }
            Ok(size)
        }
        LazyKind::RecordSet(_, sets) | LazyKind::Product(sets) => {
            if is_empty_set(value)? {
                return Ok(0);
            }
            get_product_cardinality(sets)
        }
        _ => Ok(to_finite_set(value)?.len()),
    }
}

pub fn is_sequence_domain(domain: &[Value]) -> bool {
    domain.iter().enumerate().all(|(index, key)| matches!(key, Value::Int(number) if *number == index as i32 + 1))
}

pub fn get_sequence_elements(value: &Value) -> Option<&[Value]> {
    match value {
        Value::Function(function) if is_sequence_domain(&function.domain) => Some(&function.range),
        _ => None,
    }
}

pub fn get_sequence(value: &Value) -> Option<Vec<Value>> {
    get_sequence_elements(value).map(<[Value]>::to_vec)
}

fn get_int_pair(function: &FunctionValue) -> Option<(i32, i32)> {
    match (function.class, function.range.as_slice()) {
        (Some(FunctionClass::Tuple), [Value::Int(first), Value::Int(second)]) => Some((*first, *second)),
        _ => None,
    }
}

pub fn find_key_index(function: &FunctionValue, key: &Value) -> CheckResult<Option<usize>> {
    match (key, function.domain.first()) {
        (Value::Int(number), Some(Value::Int(first))) => {
            let index = *number as i64 - *first as i64;
            if index >= 0
                && (index as usize) < function.domain.len()
                && matches!(function.domain[index as usize], Value::Int(found) if found == *number)
            {
                return Ok(Some(index as usize));
            }
        }
        (Value::Model(model), Some(Value::Model(first))) => {
            let index = model.rank as i64 - first.rank as i64;
            if index >= 0
                && (index as usize) < function.domain.len()
                && matches!(&function.domain[index as usize], Value::Model(found) if Rc::ptr_eq(found, model))
            {
                return Ok(Some(index as usize));
            }
        }
        (Value::Function(tuple), Some(Value::Function(first))) => {
            if let (Some((row, column)), Some((first_row, first_column)), Some(Value::Function(last))) =
                (get_int_pair(tuple), get_int_pair(first), function.domain.last())
            {
                if let Some((_last_row, last_column)) = get_int_pair(last) {
                    let width = last_column as i64 - first_column as i64 + 1;
                    let column_offset = column as i64 - first_column as i64;
                    let index = (row as i64 - first_row as i64) * width + column_offset;
                    if (0..width).contains(&column_offset)
                        && index >= 0
                        && (index as usize) < function.domain.len()
                        && matches!(&function.domain[index as usize], Value::Function(found) if get_int_pair(found) == Some((row, column)))
                    {
                        return Ok(Some(index as usize));
                    }
                }
            }
        }
        (Value::Str(string), _) if function.domain.len() <= 16 => {
            for (index, domain_key) in function.domain.iter().enumerate() {
                if matches!(domain_key, Value::Str(found) if Rc::ptr_eq(found, string)) {
                    return Ok(Some(index));
                }
            }
        }
        _ => {}
    }
    let mut low = 0usize;
    let mut high = function.domain.len();
    while low < high {
        let middle = (low + high) / 2;
        match compare_values(&function.domain[middle], key) {
            Ok(Ordering::Less) => low = middle + 1,
            Ok(Ordering::Greater) => high = middle,
            Ok(Ordering::Equal) => return Ok(Some(middle)),
            Err(_) => {
                for (index, domain_key) in function.domain.iter().enumerate() {
                    if values_equal(domain_key, key)? {
                        return Ok(Some(index));
                    }
                }
                return Ok(None);
            }
        }
    }
    Ok(None)
}

pub fn apply_function(function: &Value, argument: &Value) -> CheckResult<Value> {
    apply_function_ref(function, argument).cloned()
}

pub fn apply_function_ref<'function>(function: &'function Value, argument: &Value) -> CheckResult<&'function Value> {
    let Value::Function(function_value) = function else {
        return Err(tlc_error(&format!("TLC's error for applying the non-function {}", format_value(function))));
    };
    match find_key_index(function_value, argument)? {
        Some(index) => Ok(&function_value.range[index]),
        None => Err(tlc_error(&format!(
            "TLC's error for applying {} to {}, which is outside its domain",
            format_value(function),
            format_value(argument)
        ))),
    }
}

#[inline(always)]
pub fn apply_function_like_tlc<'function>(function: &'function Value, argument: &Value) -> CheckResult<&'function Value> {
    let Value::Function(function_value) = function else {
        return apply_function_ref(function, argument);
    };
    match find_key_index(function_value, argument) {
        Ok(Some(index)) => Ok(&function_value.range[index]),
        Ok(None) => Err(get_application_error(function, function_value, argument, None)),
        Err(error) => Err(get_application_error(function, function_value, argument, Some(error))),
    }
}

#[cold]
fn get_application_error(function: &Value, function_value: &FunctionValue, argument: &Value, lookup_error: Option<CheckError>) -> CheckError {
    let is_missing = lookup_error.is_none();
    let message = match (function_value.class, argument) {
        (Some(FunctionClass::Tuple), Value::Int(index)) if *index <= 0 || *index as usize > function_value.range.len() => {
            get_message_text(function).map(|text| format!("Attempted to access index {index} of tuple\n{text}\nwhich is out of bounds."))
        }
        (Some(FunctionClass::Tuple), value) if !matches!(value, Value::Int(_)) => {
            get_message_text(argument).map(|text| format!("Attempted to access tuple at a non integral index: {text}"))
        }
        (Some(FunctionClass::Record), Value::Str(name)) if !function_value.domain.iter().any(|key| matches!(key, Value::Str(key) if key.text == name.text)) => {
            get_message_text(function).map(|text| format!("Attempted to access nonexistent field '{}' of record\n{text}", name.text))
        }
        (Some(FunctionClass::Record), value) if !matches!(value, Value::Str(_)) => {
            get_message_text(argument).map(|text| format!("Attempted to access record by a non-string argument: {text}"))
        }
        (Some(FunctionClass::Lambda { domain: LambdaDomain::EnumeratedArgumentLists | LambdaDomain::LazyArgumentLists }), _) if get_sequence_elements(argument).is_none() => {
            get_argument_list_text(function, argument)
        }
        (Some(FunctionClass::Lambda { .. }), _) => Err(unsupported("TLC's error for applying a function it keeps lazy outside its domain")),
        (None, Value::Int(_)) | (Some(FunctionClass::Enumerated), _) if is_missing => get_message_text(function).and_then(|function_text| {
            Ok(format!(
                "Attempted to apply function:\n{function_text}\nto argument {}, which is not in the domain of the function.",
                get_message_text(argument)?
            ))
        }),
        _ => Err(lookup_error.unwrap_or_else(|| {
            tlc_error(&format!("TLC's error for applying {} to {}, which is outside its domain", format_value(function), format_value(argument)))
        })),
    };
    match message {
        Ok(message) => value_error(message),
        Err(error) => error,
    }
}

fn get_argument_list_text(function: &Value, argument: &Value) -> CheckResult<String> {
    Ok(format!(
        "In applying the function\n{},\nthe argument list is:\n{}\nwhich does not match its formal parameter.\n",
        get_message_text(function)?,
        get_message_text(argument)?
    ))
}

#[cold]
pub fn get_argument_list_error(function: &Value, argument: &Value) -> CheckError {
    match get_argument_list_text(function, argument) {
        Ok(message) => value_error(message),
        Err(error) => error,
    }
}

pub fn set_function_value(function: &FunctionValue, index: usize, value: Value) -> Value {
    let mut range = function.range.clone();
    range[index] = value;
    Value::Function(Rc::new(FunctionValue { domain: function.domain.clone(), range, class: function.class, is_written: function.is_written }))
}

fn get_type_name(value: &Value) -> &'static str {
    match value {
        Value::Int(_) => "number",
        Value::Str(_) => "string",
        Value::Bool(_) => "boolean",
        _ => "object",
    }
}

pub fn find_except_index(function: &FunctionValue, key: &Value) -> CheckResult<Option<usize>> {
    if function.domain.first().map(get_type_name) != Some(get_type_name(key)) {
        check_printed_unnormalized(key)?;
        let shown = || pretty_print(format_value(key));
        match function.class {
            Some(FunctionClass::Tuple) if !matches!(key, Value::Int(_)) => {
                return Err(value_error(format!("Attempted to access tuple at a non integral index: {}", shown())));
            }
            Some(FunctionClass::Record) if !matches!(key, Value::Str(_)) => {
                return Err(value_error(format!("Attempted to access record by a non-string argument: {}", shown())));
            }
            Some(_) => {}
            None if !matches!(key, Value::Int(_)) && matches!(function.domain.first(), None | Some(Value::Int(_))) => {
                return Err(unsupported("TLC's lookup of a non-integer key in a function that may have an interval domain"));
            }
            None => {}
        }
    }
    find_key_index(function, key)
}

pub fn get_domain(function: &Value) -> CheckResult<Value> {
    match function {
        Value::Function(function_value) => {
            let is_interval = match function_value.class {
                Some(FunctionClass::Tuple) | None => true,
                Some(FunctionClass::Lambda { domain }) => domain == LambdaDomain::Interval,
                Some(FunctionClass::Enumerated | FunctionClass::Record) => false,
            };
            if !is_interval {
                return Ok(Value::Set(function_value.domain.clone()));
            }
            match (function_value.domain.first(), function_value.domain.last()) {
                (Some(Value::Int(low)), Some(Value::Int(high))) => Ok(Value::Interval(*low, *high)),
                _ => Ok(Value::Interval(1, 0)),
            }
        }
        Value::Lambda(lambda) => Ok(lambda.domain.clone()),
        _ => Err(tlc_error("TLC's error for DOMAIN of a non-function")),
    }
}

fn is_element_of_function_set(element: &Value, set: &Value, domain: &Value, range: &Value) -> CheckResult<bool> {
    let Value::Function(function) = element else {
        return match element {
            Value::Lambda(lambda) => Err(get_lambda_conversion_error(lambda)),
            Value::Model(_) => get_model_value_member(element, set),
            _ => Err(get_non_function_member_error(element, set)),
        };
    };
    let domain_set = to_finite_set(domain)?;
    if domain_set.len() != function.domain.len() {
        return Ok(false);
    }
    for index in 0..function.domain.len() {
        if !values_equal(&domain_set[index], &function.domain[index])? {
            return Ok(false);
        }
        if !is_element_of(&function.range[index], range)? {
            return Ok(false);
        }
    }
    Ok(true)
}

pub fn is_element_of(element: &Value, set: &Value) -> CheckResult<bool> {
    match set {
        Value::Set(elements) => {
            let mut low = 0usize;
            let mut high = elements.len();
            while low < high {
                let middle = (low + high) / 2;
                match compare_values(&elements[middle], element) {
                    Ok(Ordering::Less) => low = middle + 1,
                    Ok(Ordering::Greater) => high = middle,
                    Ok(Ordering::Equal) => return Ok(true),
                    Err(error) => {
                        if elements.is_empty() {
                            return Ok(false);
                        }
                        return Err(error);
                    }
                }
            }
            Ok(false)
        }
        Value::Interval(low, high) => match element {
            Value::Int(number) => Ok(number >= low && number <= high),
            Value::Model(model) if model.model_type.is_none() => Ok(false),
            _ if low > high => Ok(false),
            _ => Err(get_interval_membership_error(element, set)),
        },
        Value::Lazy(lazy) => match &lazy.kind {
            // TLC's ValueVec#search tests an unnormalized set's elements in written order with equals.
            LazyKind::Unnormalized(elements, _) => {
                for item in elements {
                    if is_equal_like_tlc(item, element)? {
                        return Ok(true);
                    }
                }
                Ok(false)
            }
            LazyKind::Infinite(InfiniteSet::Nat) => match element {
                Value::Int(number) => Ok(*number >= 0),
                Value::Model(_) => get_model_value_member(element, set),
                _ => Err(get_membership_error(element, "Nat")),
            },
            LazyKind::Infinite(InfiniteSet::Int) => match element {
                Value::Int(_) => Ok(true),
                Value::Model(_) => get_model_value_member(element, set),
                _ => Err(get_membership_error(element, "Int")),
            },
            LazyKind::Infinite(InfiniteSet::String) => match element {
                Value::Str(_) => Ok(true),
                Value::Model(_) => get_model_value_member(element, set),
                _ => Err(get_membership_error(element, "STRING")),
            },
            LazyKind::Infinite(InfiniteSet::Any) => Ok(true),
            LazyKind::Subset(base) => {
                if !is_set_value(element) || is_overridden_set(element) {
                    return Err(get_mismatch_error("Attempted to check if the non-enumerable value\n", element, "\nis element of\n", set));
                }
                for item in to_finite_set(element)?.iter() {
                    if !is_element_of(item, base)? {
                        return Ok(false);
                    }
                }
                Ok(true)
            }
            LazyKind::FunctionSet(domain, range) => is_element_of_function_set(element, set, domain, range),
            LazyKind::RecordSet(names, sets) => {
                let Value::Function(function) = element else {
                    return match element {
                        Value::Lambda(lambda) => Err(get_lambda_conversion_error(lambda)),
                        Value::Model(_) => get_model_value_member(element, set),
                        _ => Err(get_non_record_error(element, set)),
                    };
                };
                if !function.domain.iter().all(|key| matches!(key, Value::Str(_))) {
                    return Err(get_non_record_error(element, set));
                }
                if function.domain.len() != names.len() {
                    return Ok(false);
                }
                let mut sorted: Vec<(Rc<StringValue>, &Value)> = names.iter().cloned().zip(sets.iter()).collect();
                sorted.sort_by(|left, right| compare_strings(&left.0, &right.0));
                for (index, (name, set)) in sorted.iter().enumerate() {
                    let Value::Str(key) = &function.domain[index] else {
                        return Ok(false);
                    };
                    if key.text != name.text || !is_element_of(&function.range[index], set)? {
                        return Ok(false);
                    }
                }
                Ok(true)
            }
            LazyKind::Product(factors) => {
                let Some(elements) = get_sequence_elements(element) else {
                    return match element {
                        Value::Function(function) if function.domain.iter().all(|key| matches!(key, Value::Int(_))) => Ok(false),
                        Value::Lambda(lambda) => Err(get_lambda_tuple_error(lambda)),
                        Value::Model(_) => get_model_value_member(element, set),
                        _ => Err(get_mismatch_error("Attempted to check if non-tuple\n", element, "\nis in the set of tuples:\n", set)),
                    };
                };
                if elements.len() != factors.len() {
                    return Ok(false);
                }
                for (item, factor) in elements.iter().zip(factors) {
                    if !is_element_of(item, factor)? {
                        return Ok(false);
                    }
                }
                Ok(true)
            }
            LazyKind::Operation(operator, left, right) => match operator {
                SetOperator::Cup => Ok(is_element_of(element, left)? || is_element_of(element, right)?),
                SetOperator::Cap => Ok(is_element_of(element, left)? && is_element_of(element, right)?),
                SetOperator::Minus => Ok(is_element_of(element, left)? && !is_element_of(element, right)?),
            },
            LazyKind::Sequences(base) => {
                let Some(elements) = get_sequence_elements(element) else {
                    return match element {
                        Value::Lambda(lambda) => Err(get_lambda_tuple_error(lambda)),
                        Value::Model(_) => get_model_value_member(element, set),
                        _ if get_unnormalized(element).is_some() || get_unnormalized(set).is_some() => {
                            Err(unsupported("TLC's error for printing a set it cannot normalize in a membership error"))
                        }
                        _ => Err(get_message_text(set).map_or_else(|error| error, |text| get_membership_error(element, &text))),
                    };
                };
                for item in elements {
                    if !is_element_of(item, base)? {
                        return Ok(false);
                    }
                }
                Ok(true)
            }
            LazyKind::Union(base) => {
                for set in to_finite_set(base)?.iter() {
                    if is_element_of(element, set)? {
                        return Ok(true);
                    }
                }
                Ok(false)
            }
            LazyKind::Filter(base, predicate) => {
                if lazy.has_effects && lazy.enumerated.get().is_some() {
                    return Err(unsupported("TLC's choice between keeping and re-enumerating a lazy set whose predicate has effects"));
                }
                match is_element_of(element, base).and_then(|is_member| Ok(is_member && predicate.test(element)?)) {
                    Err(error) if error.kind == CheckErrorKind::Evaluation => Err(unsupported("TLC's error for deciding membership in a set filter")),
                    is_member => is_member,
                }
            }
        },
        _ => Err(get_non_set_membership_error(element, set)),
    }
}

#[cold]
fn get_non_set_membership_error(element: &Value, set: &Value) -> CheckError {
    let kind = match set {
        Value::Bool(_) => "boolean",
        Value::Int(_) => "integer",
        Value::Str(_) => "string",
        Value::Model(_) => "model value",
        Value::Function(function) if function.class == Some(FunctionClass::Tuple) => {
            return value_error("Attempted to check set membership in a tuple value.".to_string());
        }
        Value::Function(function) if function.class == Some(FunctionClass::Record) => {
            return get_mismatch_error("Attempted to check if element:\n", element, "\nis in the record:\n", set);
        }
        _ => "function",
    };
    get_mismatch_error("Attempted to check if the value:\n", element, &format!("\nis an element of the {kind} "), set)
}

pub fn contains_lazy(value: &Value) -> bool {
    match value {
        Value::Lazy(_) | Value::Lambda(_) => true,
        Value::Set(elements) => elements.iter().any(contains_lazy),
        Value::Function(function) => function.range.iter().any(contains_lazy),
        _ => false,
    }
}

pub fn has_lazy_print_form(value: &Value) -> bool {
    match value {
        Value::Lazy(lazy) => is_expanded_lazy_set(lazy) != Some(true),
        Value::Lambda(_) => true,
        Value::Set(elements) => elements.iter().any(has_lazy_print_form),
        Value::Function(function) => function.range.iter().any(has_lazy_print_form),
        _ => false,
    }
}

pub fn canonicalize(value: Value) -> CheckResult<Value> {
    if !contains_lazy(&value) {
        return Ok(value);
    }
    match &value {
        Value::Lazy(_) if get_unnormalized(&value).is_some() => Err(tlc_error("TLC's error for a state that holds a set it cannot normalize")),
        Value::Lazy(_) => {
            let elements = to_finite_set(&value)?;
            canonicalize(Value::Set(elements))
        }
        Value::Lambda(_) => Err(tlc_error("TLC's error for a state that holds a function it cannot enumerate")),
        Value::Set(elements) => {
            let canonical: Vec<Value> = elements.iter().map(|element| canonicalize(element.clone())).collect::<CheckResult<_>>()?;
            Ok(Value::Set(Rc::new(normalize_elements(canonical)?)))
        }
        Value::Function(function) => {
            let range: Vec<Value> = function.range.iter().map(|item| canonicalize(item.clone())).collect::<CheckResult<_>>()?;
            Ok(Value::Function(Rc::new(FunctionValue { domain: function.domain.clone(), range, class: function.class, is_written: function.is_written })))
        }
        _ => Ok(value),
    }
}

const SHARED_TUPLE_DOMAINS: usize = 32;

const MAXIMUM_MODEL_VALUES: usize = 32768;

pub struct Interner {
    string_ranks: RefCell<FxHashMap<Cow<'static, str>, i32>>,
    strings: RefCell<FxHashMap<&'static str, Rc<StringValue>>>,
    model_values: RefCell<FxHashMap<String, Rc<ModelValue>>>,
    tuple_domains: RefCell<Vec<Rc<Vec<Value>>>>,
    boolean_set: Rc<Vec<Value>>,
}

impl Interner {
    pub fn new(string_order: Vec<Cow<'static, str>>) -> Interner {
        let mut ranks = FxHashMap::default();
        for (index, text) in string_order.into_iter().enumerate() {
            ranks.insert(text, index as i32);
        }
        Interner {
            string_ranks: RefCell::new(ranks),
            strings: RefCell::new(FxHashMap::default()),
            model_values: RefCell::new(FxHashMap::default()),
            tuple_domains: RefCell::new(vec![]),
            boolean_set: Rc::new(vec![Value::Bool(false), Value::Bool(true)]),
        }
    }

    pub fn create_boolean_set(&self) -> Value {
        Value::Set(self.boolean_set.clone())
    }

    pub fn is_boolean_set(&self, elements: &Rc<Vec<Value>>) -> bool {
        Rc::ptr_eq(elements, &self.boolean_set)
    }

    pub fn create_tuple(&self, elements: Vec<Value>) -> Value {
        if elements.len() > SHARED_TUPLE_DOMAINS {
            return create_tuple(elements);
        }
        let mut domains = self.tuple_domains.borrow_mut();
        while domains.len() <= elements.len() {
            let length = domains.len() as i32;
            domains.push(Rc::new((1..=length).map(Value::Int).collect()));
        }
        create_tuple_with_domain(domains[elements.len()].clone(), elements)
    }

    pub fn create_string_value(&self, text: &'static str) -> Rc<StringValue> {
        if let Some(string) = self.strings.borrow().get(text) {
            return string.clone();
        }
        let rank = self.string_ranks.borrow().get(text).copied().unwrap_or(-1);
        let string = Rc::new(StringValue { text: Rc::from(text), rank });
        self.strings.borrow_mut().insert(text, string.clone());
        string
    }

    pub fn create_string(&self, text: &'static str) -> Value {
        Value::Str(self.create_string_value(text))
    }

    pub fn create_runtime_string(&self, text: String) -> Value {
        let rank = self.string_ranks.borrow().get(text.as_str()).copied().unwrap_or(-1);
        Value::Str(Rc::new(StringValue { text: Rc::from(text.as_str()), rank }))
    }

    pub fn create_ranked_string(&self, text: String) -> Value {
        let rank = self.rank_string(&text);
        Value::Str(Rc::new(StringValue { text: Rc::from(text), rank }))
    }

    fn rank_string(&self, text: &str) -> i32 {
        let mut ranks = self.string_ranks.borrow_mut();
        let count = ranks.len() as i32;
        *ranks.entry(Cow::Owned(text.to_string())).or_insert(count)
    }

    pub fn create_model_value(&self, name: &str) -> CheckResult<Value> {
        if let Some(model) = self.model_values.borrow().get(name) {
            return Ok(Value::Model(model.clone()));
        }
        if self.model_values.borrow().len() == MAXIMUM_MODEL_VALUES {
            return Err(feature_error(format!(
                "TLC supports at most {MAXIMUM_MODEL_VALUES} model values, but model value {name} exceeds this limit."
            )));
        }
        let characters: Vec<char> = name.chars().collect();
        let model_type = if characters.len() > 2 && characters[1] == '_' { Some(characters[0]) } else { None };
        let model = Rc::new(ModelValue { name: Rc::from(name), rank: self.rank_string(name), model_type });
        self.model_values.borrow_mut().insert(name.to_string(), model.clone());
        Ok(Value::Model(model))
    }
}

fn format_string(text: &str, output: &mut String) {
    output.push('"');
    for character in text.chars() {
        match character {
            '"' => output.push_str("\\\""),
            '\\' => output.push_str("\\\\"),
            '\t' => output.push_str("\\t"),
            '\n' => output.push_str("\\n"),
            '\u{c}' => output.push_str("\\f"),
            '\r' => output.push_str("\\r"),
            _ => output.push(character),
        }
    }
    output.push('"');
}

fn is_field_name(name: &str) -> bool {
    name.chars().all(|character| character.is_alphanumeric() || character == '_')
        && name.chars().any(char::is_alphabetic)
        && (name.len() < 4 || !(name.starts_with("WF_") || name.starts_with("SF_")))
}

fn is_parenthesized_operand(value: &Value) -> bool {
    matches!(value, Value::Set(_) | Value::Interval(..))
        || matches!(value, Value::Lazy(lazy) if !matches!(&lazy.kind, LazyKind::Infinite(_) | LazyKind::Sequences(_)))
}

fn write_items(items: &[Value], separator: &str, output: &mut String) {
    for (index, item) in items.iter().enumerate() {
        if index > 0 {
            output.push_str(separator);
        }
        write_value(item, output);
    }
}

fn get_expanded_lazy_set(lazy: &LazySet, value: &Value) -> Option<Rc<Vec<Value>>> {
    if !is_expanded_lazy_set(lazy)? {
        return None;
    }
    if let Some(elements) = lazy.enumerated.get() {
        return Some(elements.clone());
    }
    to_finite_set(value).ok().or_else(|| get_printed_elements(lazy).ok().flatten().map(Rc::new))
}

fn is_expanded_lazy_set(lazy: &LazySet) -> Option<bool> {
    let product_size = |sets: &[Value]| -> Option<usize> {
        let mut size = 1usize;
        for set in sets {
            if size == 0 {
                return Some(0);
            }
            size = size.saturating_mul(get_cardinality(set).ok()?);
        }
        Some(size)
    };
    let is_expanded = match &lazy.kind {
        LazyKind::Operation(..) | LazyKind::Union(_) | LazyKind::Unnormalized(..) => true,
        LazyKind::Filter(base, _) => is_tlc_enumerable(base),
        LazyKind::Subset(base) => get_cardinality(base).ok()? <= MAXIMUM_EXPANDED_SUBSET_BASE,
        LazyKind::FunctionSet(domain, range) => {
            let domain_size = get_cardinality(domain).ok()?;
            let size = if domain_size == 0 { 1 } else { get_cardinality(range).ok()?.saturating_pow(domain_size as u32) };
            size <= MAXIMUM_EXPANDED_PRODUCT
        }
        LazyKind::RecordSet(_, sets) => product_size(sets)? <= MAXIMUM_EXPANDED_PRODUCT,
        LazyKind::Product(factors) => product_size(factors)? <= MAXIMUM_EXPANDED_PRODUCT,
        LazyKind::Infinite(_) | LazyKind::Sequences(_) => false,
    };
    Some(is_expanded)
}

fn write_value(value: &Value, output: &mut String) {
    match value {
        Value::Bool(boolean) => output.push_str(if *boolean { "TRUE" } else { "FALSE" }),
        Value::Int(number) => {
            let _ = write!(output, "{number}");
        }
        Value::Str(string) => format_string(&string.text, output),
        Value::Model(model) => output.push_str(&model.name),
        Value::Set(elements) => {
            output.push('{');
            write_items(elements, ", ", output);
            output.push('}');
        }
        Value::Interval(low, high) => {
            if low <= high {
                let _ = write!(output, "{low}..{high}");
            } else {
                output.push_str("{}");
            }
        }
        Value::Lazy(lazy) => {
            if let Some(expanded) = get_expanded_lazy_set(lazy, value) {
                output.push('{');
                write_items(&expanded, ", ", output);
                output.push('}');
                return;
            }
            match &lazy.kind {
                LazyKind::Unnormalized(elements, _) => {
                    output.push('{');
                    write_items(elements, ", ", output);
                    output.push('}');
                }
                LazyKind::Infinite(InfiniteSet::Nat) => output.push_str("Nat"),
                LazyKind::Infinite(InfiniteSet::Int) => output.push_str("Int"),
                LazyKind::Infinite(InfiniteSet::String) => output.push_str("STRING"),
                LazyKind::Infinite(InfiniteSet::Any) => output.push_str("ANY"),
                LazyKind::Sequences(base) => {
                    output.push_str("Seq(");
                    write_value(base, output);
                    output.push(')');
                }
                LazyKind::Subset(base) => {
                    output.push_str("SUBSET ");
                    let is_parenthesized = matches!(base, Value::Interval(..))
                        || matches!(base, Value::Lazy(inner) if matches!(&inner.kind, LazyKind::Operation(..)));
                    if is_parenthesized {
                        output.push('(');
                    }
                    write_value(base, output);
                    if is_parenthesized {
                        output.push(')');
                    }
                }
                LazyKind::FunctionSet(domain, range) => {
                    output.push('[');
                    write_value(domain, output);
                    output.push_str(" -> ");
                    write_value(range, output);
                    output.push(']');
                }
                LazyKind::RecordSet(names, sets) => {
                    output.push('[');
                    for (index, (name, set)) in names.iter().zip(sets).enumerate() {
                        let _ = write!(output, "{}{}: ", if index > 0 { ", " } else { "" }, name.text);
                        write_value(set, output);
                    }
                    output.push(']');
                }
                LazyKind::Product(factors) => {
                    output.push('(');
                    write_items(factors, " \\X ", output);
                    output.push(')');
                }
                LazyKind::Operation(operator, left, right) => {
                    for (index, operand) in [left, right].into_iter().enumerate() {
                        if index == 1 {
                            output.push_str(match operator {
                                SetOperator::Cup => " \\cup ",
                                SetOperator::Cap => " \\cap ",
                                SetOperator::Minus => " \\ ",
                            });
                        }
                        let is_parenthesized = is_parenthesized_operand(operand);
                        if is_parenthesized {
                            output.push('(');
                        }
                        write_value(operand, output);
                        if is_parenthesized {
                            output.push(')');
                        }
                    }
                }
                LazyKind::Union(base) => {
                    output.push_str("UNION(");
                    write_value(base, output);
                    output.push(')');
                }
                LazyKind::Filter(base, _) => {
                    output.push_str("{x \\in ");
                    write_value(base, output);
                    output.push_str(" : ...}");
                }
            }
        }
        Value::Function(function) => {
            if function.domain.is_empty() && function.class == Some(FunctionClass::Record) {
                output.push_str("[]");
                return;
            }
            if is_sequence_domain(&function.domain) {
                output.push_str("<<");
                write_items(&function.range, ", ", output);
                output.push_str(">>");
                return;
            }
            let is_record = function.class == Some(FunctionClass::Record)
                || function.domain.iter().all(|key| matches!(key, Value::Str(string) if is_field_name(&string.text)));
            if is_record {
                output.push('[');
                for (index, (key, item)) in function.domain.iter().zip(&function.range).enumerate() {
                    if index > 0 {
                        output.push_str(", ");
                    }
                    if let Value::Str(string) = key {
                        output.push_str(&string.text);
                    }
                    output.push_str(" |-> ");
                    write_value(item, output);
                }
                output.push(']');
                return;
            }
            output.push('(');
            for (index, (key, item)) in function.domain.iter().zip(&function.range).enumerate() {
                if index > 0 {
                    output.push_str(" @@ ");
                }
                write_value(key, output);
                output.push_str(" :> ");
                write_value(item, output);
            }
            output.push(')');
        }
        Value::Lambda(lambda) => {
            let _ = write!(output, "[{} \\in ", lambda.parameter);
            write_value(&lambda.domain, output);
            let _ = write!(output, " |-> <expression {}>]", lambda.body.describe().unwrap_or_default());
        }
    }
}

pub fn is_printed_like_tlc(value: &Value) -> bool {
    match value {
        Value::Set(elements) => elements.iter().all(is_printed_like_tlc),
        Value::Function(function) => {
            // TLC's FcnRcdValue#toString and RecordValue#toString print an unnormalized record or non-integer domain in written order.
            let is_written_order = function.is_written && !function.domain.iter().all(|key| matches!(key, Value::Int(_)));
            !is_written_order && function.domain.iter().chain(function.range.iter()).all(is_printed_like_tlc)
        }
        Value::Lazy(lazy) => match &lazy.kind {
            LazyKind::Infinite(_) => true,
            LazyKind::Sequences(base) => is_printed_like_tlc(base),
            // TLC's SubsetValue#toString enumerates a function base, which fails unless the function is empty.
            LazyKind::Subset(base) => !matches!(base, Value::Function(_) | Value::Lambda(_)) && is_printed_like_tlc(base),
            LazyKind::FunctionSet(domain, range) => is_sorted_product(lazy, &[domain, range]),
            LazyKind::RecordSet(_, sets) | LazyKind::Product(sets) => is_sorted_product(lazy, &sets.iter().collect::<Vec<_>>()),
            _ => false,
        },
        Value::Lambda(lambda) => is_printed_like_tlc(&lambda.domain) && lambda.body.describe().is_ok(),
        _ => true,
    }
}

// TLC's toSetEnum of [S -> T], [l : S] or S \X T keeps its enumeration order when its sets read as normalized.
fn is_sorted_product(lazy: &LazySet, sets: &[&Value]) -> bool {
    is_expanded_lazy_set(lazy) == Some(true)
        && sets.iter().all(|set| matches!(set, Value::Set(_) | Value::Interval(..)) && is_printed_like_tlc(set))
}

pub fn get_java_class_name(value: &Value) -> Option<&'static str> {
    let class = match value {
        Value::Bool(_) => "BoolValue",
        Value::Int(_) => "IntValue",
        Value::Str(_) => "StringValue",
        Value::Model(_) => "ModelValue",
        Value::Set(_) => "SetEnumValue",
        Value::Interval(..) => "IntervalValue",
        Value::Function(function) => match function.class {
            Some(FunctionClass::Tuple) => "TupleValue",
            Some(FunctionClass::Record) => "RecordValue",
            Some(FunctionClass::Lambda { .. }) => "FcnLambdaValue",
            _ => "FcnRcdValue",
        },
        Value::Lazy(lazy) => match &lazy.kind {
            LazyKind::Unnormalized(..) => "SetEnumValue",
            LazyKind::Filter(..) => "SetPredValue",
            LazyKind::Subset(_) => "SubsetValue",
            LazyKind::FunctionSet(..) => "SetOfFcnsValue",
            LazyKind::RecordSet(..) => "SetOfRcdsValue",
            LazyKind::Product(_) => "SetOfTuplesValue",
            LazyKind::Operation(SetOperator::Cup, ..) => "SetCupValue",
            LazyKind::Operation(SetOperator::Cap, ..) => "SetCapValue",
            LazyKind::Operation(SetOperator::Minus, ..) => "SetDiffValue",
            LazyKind::Infinite(_) | LazyKind::Sequences(_) => "UserValue",
            LazyKind::Union(_) => "UnionValue",
        },
        Value::Lambda(_) => "FcnLambdaValue",
    };
    Some(class)
}

pub fn get_kind_string(value: &Value) -> &'static str {
    match value {
        Value::Bool(_) => "a Boolean value",
        Value::Int(_) => "an integer",
        Value::Str(_) => "a string",
        Value::Model(_) => "a model value",
        Value::Set(_) => "a set of the form {e1, ... ,eN}",
        Value::Interval(..) => "a set of the form i..j",
        Value::Function(function) => match function.class {
            Some(FunctionClass::Tuple) => "a tuple",
            Some(FunctionClass::Record) => "a record",
            Some(FunctionClass::Lambda { .. }) => "a function of the form  [x \\in S |-> expr]",
            _ => "a function  of the form (d1 :> e1 @@ ... @@ dN :> eN)",
        },
        Value::Lazy(lazy) => match &lazy.kind {
            LazyKind::Unnormalized(..) => "a set of the form {e1, ... ,eN}",
            LazyKind::Filter(..) => "a set of the form {x \\in S : expr}",
            LazyKind::Subset(_) => "a set of the form SUBSET S",
            LazyKind::FunctionSet(..) => "a set of the form [S -> T]",
            LazyKind::RecordSet(..) => "a set of the form [d1 : S1, ... , dN : SN]",
            LazyKind::Product(_) => "a cartesian product",
            LazyKind::Operation(SetOperator::Cup, ..) => "a set of the form S \\cup T",
            LazyKind::Operation(SetOperator::Cap, ..) => "a set of the form S \\cap T",
            LazyKind::Operation(SetOperator::Minus, ..) => "a set of the form S \\ T",
            LazyKind::Infinite(_) | LazyKind::Sequences(_) => "a special set constant",
            LazyKind::Union(_) => "a set of the form UNION  S",
        },
        Value::Lambda(_) => "a function of the form  [x \\in S |-> expr]",
    }
}

pub fn get_message_text(value: &Value) -> CheckResult<String> {
    if let Some((_, error)) = get_unnormalized(value) {
        return Err(error.clone());
    }
    if !is_printed_like_tlc(value) {
        return Err(unsupported("TLC's printing of this value in an error message"));
    }
    Ok(pretty_print(format_value(value)))
}

#[cold]
pub fn get_value_key(value: &Value) -> CheckResult<String> {
    Ok(match value {
        Value::Bool(value) => (if *value { "T" } else { "F" }).to_string(),
        Value::Int(number) => number.to_string(),
        Value::Str(text) => format!("{:?}", text.text),
        Value::Model(model) => format!("@{}", model.name),
        Value::Lazy(_) => return Err(unsupported("TLC's fingerprint of a lazy set")),
        Value::Lambda(_) => return Err(unsupported("TLC's fingerprint of a function it cannot enumerate")),
        Value::Set(_) | Value::Interval(..) => {
            let keys = to_finite_set(value)?.iter().map(get_value_key).collect::<CheckResult<Vec<String>>>()?;
            format!("{{{}}}", keys.join(","))
        }
        Value::Function(function) => {
            let mut pairs = Vec::with_capacity(function.domain.len());
            for (key, element) in function.domain.iter().zip(function.range.iter()) {
                pairs.push(format!("{}:{}", get_value_key(key)?, get_value_key(element)?));
            }
            format!("({})", pairs.join(","))
        }
    })
}

#[cold]
pub fn get_module_argument_error(position: &str, name: &str, expected: &str, value: &Value) -> CheckError {
    get_value_error(&format!("The {position} argument of {name} should be a {expected}, but instead it is:"), value)
}

pub fn get_value_error(message: &str, value: &Value) -> CheckError {
    if get_unnormalized(value).is_some() {
        return unsupported("TLC's error for printing a set it cannot normalize in a Java override's message");
    }
    match get_message_text(value) {
        Ok(text) => evaluation_error(format!("{message}\n{text}")),
        Err(error) => error,
    }
}

pub fn contains_unnormalized(value: &Value) -> bool {
    match value {
        Value::Set(elements) => elements.iter().any(contains_unnormalized),
        Value::Function(function) => function.domain.iter().chain(function.range.iter()).any(contains_unnormalized),
        Value::Lambda(lambda) => contains_unnormalized(&lambda.domain) || lambda.excepts.iter().any(|(key, value)| contains_unnormalized(key) || contains_unnormalized(value)),
        Value::Lazy(lazy) => match &lazy.kind {
            LazyKind::Unnormalized(..) => true,
            LazyKind::Filter(base, _) | LazyKind::Subset(base) | LazyKind::Sequences(base) | LazyKind::Union(base) => contains_unnormalized(base),
            LazyKind::FunctionSet(left, right) | LazyKind::Operation(_, left, right) => contains_unnormalized(left) || contains_unnormalized(right),
            LazyKind::RecordSet(_, sets) | LazyKind::Product(sets) => sets.iter().any(contains_unnormalized),
            LazyKind::Infinite(_) => false,
        },
        _ => false,
    }
}

// TLC's SetEnumValue#toString normalizes the set before it prints it.
pub fn check_printed_unnormalized(value: &Value) -> CheckResult<()> {
    let Value::Lazy(lazy) = value else {
        return check_printed_operand(value);
    };
    // SetOfTuplesValue.java:336, SetOfFcnsValue.java:326, SetOfRcdsValue.java:275, SetCupValue.java:151 and SetDiffValue.java:158 deep-normalize their operands in order, and SetOfRcdsValue sorts them by name first.
    match &lazy.kind {
        LazyKind::Product(sets) => sets.iter().try_for_each(check_printed_operand),
        LazyKind::FunctionSet(left, right) | LazyKind::Operation(_, left, right) => check_printed_operand(left).and_then(|_| check_printed_operand(right)),
        LazyKind::RecordSet(names, sets) => get_record_order(names).iter().try_for_each(|index| check_printed_operand(&sets[*index])),
        _ => check_printed_operand(value),
    }
}

fn check_printed_operand(value: &Value) -> CheckResult<()> {
    match get_unnormalized(value) {
        Some((elements, _)) if elements.iter().any(contains_unnormalized) => Err(unsupported("TLC's printing of nested sets it cannot normalize")),
        Some((_, error)) => Err(error.clone()),
        None if contains_unnormalized(value) => Err(unsupported("TLC's printing of a value that holds a set it cannot normalize")),
        None => Ok(()),
    }
}

#[cold]
fn get_interval_membership_error(element: &Value, interval: &Value) -> CheckError {
    match (get_message_text(element), get_message_text(interval)) {
        (Ok(element_text), Ok(interval_text)) => {
            value_error(format!("Attempted to check if the value:\n{element_text}\nis in the integer interval {interval_text}"))
        }
        (Err(error), _) | (_, Err(error)) => error,
    }
}

#[cold]
fn get_membership_error(element: &Value, set: &str) -> CheckError {
    match get_message_text(element) {
        Ok(text) => value_error(format!("Attempted to check if the value:\n{text}\nis an element of {set}.")),
        Err(error) => error,
    }
}

pub fn format_value(value: &Value) -> String {
    let mut output = String::new();
    write_value(value, &mut output);
    output
}
