use std::cell::{Cell, OnceCell, RefCell};
use std::collections::HashMap;
use std::rc::Rc;

use super::compile::{Builtin, Callee, CompiledBound, DefinitionId, ExceptStep, ExceptUpdate, LetDefinition, Level, Node, NodeKind, Pattern, Taint};
use super::eval::{get_unary_function_class, Binding, Env, EvalState, Evaluator};
use super::errors::CheckResult;
use super::value::{
    apply_function_like_tlc, apply_function_ref, create_enumerated_set, find_key_index, create_tuple, find_except_index, get_domain, get_operation_elements, get_sequence_elements,
    is_effectful, is_element_of, is_equal_like_tlc, is_overridden_set, is_set_value, set_function_value, to_finite_set, values_equal, FunctionClass, FunctionValue,
    InfiniteSet, LazyKind, SetOperator, Value, create_lazy, DEFAULT_SET_BOUND,
};

const MAXIMUM_ARITY: usize = 4;
const MAXIMUM_SET: usize = 1 << 16;
const MAXIMUM_SEEN_KEYS: usize = 8;
const MAXIMUM_DEPTH: usize = 1000;
const MAXIMUM_STEPS: usize = 4096;
const MAXIMUM_SCANNED_KEYS: usize = 16;
const MAXIMUM_INLINED: usize = 4096;

type Tuple = [i32; MAXIMUM_ARITY];

pub struct Deopt;

type Run<T> = Result<T, Deopt>;
type Compiled<T> = Box<dyn Fn(&mut Frame) -> Run<T>>;
type StepCode = Box<dyn Fn(&mut Frame, &mut Vec<Rc<[Value]>>) -> Run<()>>;

#[derive(Clone, Copy, PartialEq)]
enum Scalar {
    Bool,
    Int,
    Str,
    Model,
    Mask,
}

const MASK_LIMIT: i32 = 16;

const STRING_ELEMENT: usize = MAXIMUM_ARITY + 1;
const MODEL_ELEMENT: usize = MAXIMUM_ARITY + 2;
const BOOL_ELEMENT: usize = MAXIMUM_ARITY + 3;

fn get_element_scalar(arity: usize) -> Option<Scalar> {
    match arity {
        0 => Some(Scalar::Int),
        STRING_ELEMENT => Some(Scalar::Str),
        MODEL_ELEMENT => Some(Scalar::Model),
        BOOL_ELEMENT => Some(Scalar::Bool),
        _ => None,
    }
}

fn get_scalar_element(scalar: Scalar) -> Option<usize> {
    match scalar {
        Scalar::Int => Some(0),
        Scalar::Str => Some(STRING_ELEMENT),
        Scalar::Model => Some(MODEL_ELEMENT),
        Scalar::Bool => Some(BOOL_ELEMENT),
        Scalar::Mask => None,
    }
}

fn get_mask(value: &Value) -> Run<i32> {
    let Value::Set(elements) = value else {
        return Err(Deopt);
    };
    let mut bits = 0;
    let mut previous = -1;
    for element in elements.iter() {
        let Value::Int(number) = element else {
            return Err(Deopt);
        };
        if *number <= previous || *number >= MASK_LIMIT {
            return Err(Deopt);
        }
        bits |= 1 << number;
        previous = *number;
    }
    Ok(bits)
}

fn get_mask_elements(bits: i32) -> Rc<Vec<Tuple>> {
    Rc::new((0..MASK_LIMIT).filter(|bit| bits & (1 << bit) != 0).map(|bit| [bit, 0, 0, 0]).collect())
}

fn get_width(arity: usize) -> usize {
    if get_element_scalar(arity).is_some() {
        1
    } else {
        arity
    }
}

#[derive(Default)]
struct Strings {
    values: RefCell<Vec<Option<Value>>>,
    masks: RefCell<Vec<Option<Value>>>,
}

impl Strings {
    #[inline]
    fn get_id(&self, value: &Value) -> Run<i32> {
        let id = match value {
            Value::Str(string) if string.rank >= 0 => string.rank.checked_mul(2).ok_or(Deopt)?,
            Value::Model(model) if model.rank >= 0 && model.model_type.is_none() => model.rank.checked_mul(2).ok_or(Deopt)? + 1,
            _ => return Err(Deopt),
        };
        let index = id as usize;
        if !self.values.borrow().get(index).is_some_and(Option::is_some) {
            let mut values = self.values.borrow_mut();
            if values.len() <= index {
                values.resize(index + 1, None);
            }
            values[index] = Some(value.clone());
        }
        Ok(id)
    }

    fn get_value(&self, id: i32) -> Run<Value> {
        self.values.borrow().get(id as usize).cloned().flatten().ok_or(Deopt)
    }

    fn get_mask_value(&self, bits: i32) -> Run<Value> {
        let index = usize::try_from(bits).map_err(|_| Deopt)?;
        if let Some(Some(value)) = self.masks.borrow().get(index) {
            return Ok(value.clone());
        }
        let value = Value::Set(Rc::new((0..MASK_LIMIT).filter(|bit| bits & (1 << bit) != 0).map(Value::Int).collect()));
        let mut masks = self.masks.borrow_mut();
        if masks.len() <= index {
            masks.resize(index + 1, None);
        }
        masks[index] = Some(value.clone());
        Ok(value)
    }
}

struct Domain {
    keys: Rc<Vec<Value>>,
    arity: usize,
    tuples: Vec<Tuple>,
    product: Option<(Tuple, [usize; MAXIMUM_ARITY])>,
    seen: RefCell<Vec<Rc<Vec<Value>>>>,
}

impl Domain {
    #[inline]
    fn index_of(&self, key: &Tuple) -> Run<usize> {
        if let Some((lows, sizes)) = &self.product {
            let width = get_width(self.arity);
            let mut index = 0usize;
            for position in 0..width {
                let offset = key[position].wrapping_sub(lows[position]);
                if offset < 0 || offset as usize >= sizes[position] {
                    return Err(Deopt);
                }
                index = index * sizes[position] + offset as usize;
            }
            return Ok(index);
        }
        self.tuples.binary_search(key).map_err(|_| Deopt)
    }

    fn is_domain_of(&self, keys: &Rc<Vec<Value>>) -> bool {
        if keys.len() != self.keys.len() {
            return false;
        }
        if self.seen.borrow().iter().any(|seen| Rc::ptr_eq(keys, seen)) {
            return true;
        }
        let is_equal = keys.iter().zip(self.keys.iter()).all(|(left, right)| values_equal(left, right).unwrap_or(false));
        if is_equal {
            let mut seen = self.seen.borrow_mut();
            if seen.len() < MAXIMUM_SEEN_KEYS {
                seen.push(keys.clone());
            } else {
                seen[MAXIMUM_SEEN_KEYS - 1] = keys.clone();
            }
        }
        is_equal
    }
}

#[derive(Clone)]
enum Type {
    Scalar(Scalar),
    Tuple(usize),
    Set(Option<usize>),
    Function(Rc<Domain>, Scalar),
    Value,
}

impl PartialEq for Type {
    fn eq(&self, other: &Type) -> bool {
        match (self, other) {
            (Type::Scalar(left), Type::Scalar(right)) => left == right,
            (Type::Tuple(left), Type::Tuple(right)) => left == right,
            (Type::Set(left), Type::Set(right)) => left == right,
            (Type::Function(left, left_range), Type::Function(right, right_range)) => Rc::ptr_eq(left, right) && left_range == right_range,
            (Type::Value, Type::Value) => true,
            _ => false,
        }
    }
}

enum PathStep {
    Constant(Value),
    Scalar(Scalar, Compiled<i32>),
    Key(Compiled<Value>),
}

fn is_identical_key(left: &Value, right: &Value) -> bool {
    match (left, right) {
        (Value::Str(left), Value::Str(right)) => Rc::ptr_eq(left, right),
        (Value::Model(left), Value::Model(right)) => Rc::ptr_eq(left, right),
        (Value::Int(left), Value::Int(right)) => left == right,
        (Value::Bool(left), Value::Bool(right)) => left == right,
        _ => false,
    }
}

struct Path {
    root: usize,
    is_primed: bool,
    steps: Vec<PathStep>,
}

impl PathStep {
    #[inline(always)]
    fn find(&self, frame: &mut Frame, function: &FunctionValue, find: impl Fn(&FunctionValue, &Value) -> CheckResult<Option<usize>>) -> Run<usize> {
        let index = match self {
            PathStep::Constant(key) if function.domain.len() <= MAXIMUM_SCANNED_KEYS && let Some(index) = function.domain.iter().position(|found| is_identical_key(found, key)) => {
                return Ok(index);
            }
            PathStep::Constant(key) => find(function, key),
            PathStep::Scalar(Scalar::Bool, key) => find(function, &Value::Bool(key(frame)? != 0)),
            PathStep::Scalar(Scalar::Int, key) => find(function, &Value::Int(key(frame)?)),
            PathStep::Scalar(_scalar, key) => {
                let id = key(frame)?;
                let values = frame.strings.values.borrow();
                find(function, values.get(id as usize).and_then(Option::as_ref).ok_or(Deopt)?)
            }
            PathStep::Key(key) => find(function, &key(frame)?),
        };
        index.map_err(|_| Deopt)?.ok_or(Deopt)
    }
}

impl Path {
    #[inline(always)]
    fn read<'s>(&self, frame: &mut Frame<'s>) -> Run<&'s Value> {
        let state = if self.is_primed { frame.primed } else { frame.state };
        let mut current = &state[self.root];
        for step in &self.steps {
            let Value::Function(function) = current else {
                return Err(Deopt);
            };
            current = &function.range[step.find(frame, function, find_key_index)?];
        }
        Ok(current)
    }

    fn into_code(self, hint: Option<Type>) -> Code {
        match hint {
            Some(Type::Scalar(scalar)) => Code::Scalar(
                scalar,
                Box::new(move |frame| {
                    let value = self.read(frame)?;
                    read_scalar(frame.strings, scalar, value)
                }),
            ),
            _ => Code::Value(Box::new(move |frame| Ok(self.read(frame)?.clone()))),
        }
    }
}

enum Code {
    Scalar(Scalar, Compiled<i32>),
    Tuple(usize, Compiled<Tuple>),
    Set(Option<usize>, Compiled<Rc<Vec<Tuple>>>),
    Function(Rc<Domain>, Scalar, Compiled<Rc<[i32]>>),
    Value(Compiled<Value>),
}

impl Code {
    fn get_type(&self) -> Type {
        match self {
            Code::Scalar(scalar, _) => Type::Scalar(*scalar),
            Code::Tuple(arity, _) => Type::Tuple(*arity),
            Code::Set(arity, _) => Type::Set(*arity),
            Code::Function(domain, range, _) => Type::Function(domain.clone(), *range),
            Code::Value(_) => Type::Value,
        }
    }

    fn into_slot(self) -> Compiled<Slot> {
        match self {
            Code::Scalar(_, code) => Box::new(move |frame| Ok(Slot::Scalar(code(frame)?))),
            Code::Tuple(_, code) => Box::new(move |frame| Ok(Slot::Tuple(code(frame)?))),
            Code::Set(_, code) => Box::new(move |frame| Ok(Slot::Set(code(frame)?))),
            Code::Function(_, _, code) => Box::new(move |frame| Ok(Slot::Function(code(frame)?))),
            Code::Value(code) => Box::new(move |frame| Ok(Slot::Value(code(frame)?))),
        }
    }

    fn into_element(self) -> Option<(usize, Compiled<Tuple>)> {
        match self {
            Code::Scalar(scalar, code) => Some((get_scalar_element(scalar)?, Box::new(move |frame| Ok([code(frame)?, 0, 0, 0])))),
            Code::Tuple(arity, code) => Some((arity, code)),
            _ => None,
        }
    }
}

#[derive(Clone)]
enum Slot {
    Scalar(i32),
    Tuple(Tuple),
    Set(Rc<Vec<Tuple>>),
    Function(Rc<[i32]>),
    Value(Value),
}

pub struct Frame<'s> {
    state: &'s [Value],
    primed: &'s [Value],
    strings: &'s Strings,
    locals: &'s mut Vec<Slot>,
    base: usize,
    top: usize,
    depth: usize,
    functions: &'s mut Vec<Option<Rc<[i32]>>>,
    primed_functions: &'s mut Vec<Option<Rc<[i32]>>>,
    next: &'s mut Vec<Value>,
    memo: &'s mut Vec<Option<Slot>>,
}

#[derive(Default)]
struct FrameBuffers {
    locals: Vec<Slot>,
    functions: Vec<Option<Rc<[i32]>>>,
    primed_functions: Vec<Option<Rc<[i32]>>>,
    next: Vec<Value>,
    memo: Vec<Option<Slot>>,
}

fn swap_primed(frame: &mut Frame) {
    std::mem::swap(&mut frame.state, &mut frame.primed);
    std::mem::swap(&mut frame.functions, &mut frame.primed_functions);
}

struct Body {
    size: Cell<usize>,
    result: RefCell<Option<Type>>,
    code: OnceCell<Code>,
}

impl Body {
    fn allocate(&self, count: usize) -> usize {
        let offset = self.size.get();
        self.size.set(offset + count);
        offset
    }
}

#[derive(Clone)]
struct Scope {
    entries: Vec<(Type, usize)>,
    env: Env,
    prime_floor: usize,
    operators: Vec<(usize, &'static Node, usize)>,
}

impl Scope {
    fn new() -> Scope {
        Scope { entries: vec![], env: None, prime_floor: 0, operators: vec![] }
    }

    fn get(&self, index: usize) -> Option<&(Type, usize)> {
        self.entries.len().checked_sub(index + 1).filter(|position| *position >= self.prime_floor).map(|position| &self.entries[position])
    }

    fn truncate(&mut self, depth: usize) {
        self.entries.truncate(depth);
        self.operators.retain(|operator| operator.0 < depth);
    }

    fn get_env_value(&self, index: usize) -> Option<&Value> {
        let mut current = self.env.as_ref()?;
        for _ in 0..index.checked_sub(self.entries.len())? {
            current = current.parent.as_ref()?;
        }
        match &current.binding {
            Binding::Value(value) => Some(value),
            _ => None,
        }
    }
}

#[derive(Clone)]
struct Item {
    node: &'static Node,
    scope: Scope,
    inlining: Vec<DefinitionId>,
}

impl Item {
    fn with_node(&self, node: &'static Node) -> Item {
        Item { node, scope: self.scope.clone(), inlining: self.inlining.clone() }
    }
}

struct StateFunction {
    domain: Rc<Domain>,
    range: Scalar,
    slot: usize,
    body: Rc<Body>,
}

enum Template {
    Fixed { domain: Rc<Vec<Value>>, class: Option<FunctionClass>, is_written: bool },
    Variable(usize),
}

impl Template {
    fn create_function(&self, frame: &Frame, range: Scalar, items: &[i32]) -> Run<Value> {
        let (domain, class, is_written) = match self {
            Template::Fixed { domain, class, is_written } => (domain.clone(), *class, *is_written),
            Template::Variable(index) => match &frame.state[*index] {
                Value::Function(base) => (base.domain.clone(), base.class, base.is_written),
                _ => return Err(Deopt),
            },
        };
        let range = items.iter().map(|item| get_scalar_value(frame.strings, range, *item)).collect::<Run<_>>()?;
        Ok(Value::Function(Rc::new(FunctionValue { domain, range, class, is_written })))
    }
}

type Update = (Key, usize, Compiled<i32>);

enum Key {
    Scalar(Compiled<i32>),
    Tuple(Compiled<Tuple>),
}

impl Key {
    #[inline(always)]
    fn find(&self, frame: &mut Frame, domain: &Domain) -> Run<usize> {
        match self {
            Key::Scalar(key) => domain.index_of(&[key(frame)?, 0, 0, 0]),
            Key::Tuple(key) => domain.index_of(&key(frame)?),
        }
    }
}

struct Enter {
    arguments: Vec<Compiled<Slot>>,
    callee: Rc<Body>,
}

impl Enter {
    #[inline(always)]
    fn run(&self, frame: &mut Frame) -> Run<usize> {
        if frame.depth == MAXIMUM_DEPTH {
            return Err(Deopt);
        }
        frame.depth += 1;
        let top = frame.top;
        for argument in &self.arguments {
            let slot = argument(frame)?;
            let index = frame.top;
            if index < frame.locals.len() {
                frame.locals[index] = slot;
            } else {
                frame.locals.push(slot);
            }
            frame.top = index + 1;
        }
        let end = top + self.callee.size.get();
        if frame.locals.len() < end {
            frame.locals.resize(end, Slot::Scalar(0));
        }
        frame.top = end;
        Ok(std::mem::replace(&mut frame.base, top))
    }
}

pub struct TypedAction {
    code: StepCode,
    strings: Rc<Strings>,
    domains: Vec<(usize, Rc<Domain>)>,
    size: usize,
    function_count: usize,
    buffers: RefCell<FrameBuffers>,
    scalars: Vec<Option<Scalar>>,
}

struct Compiler<'e> {
    evaluator: &'e Evaluator,
    strings: Rc<Strings>,
    variables: Vec<Option<Type>>,
    domains: Vec<Rc<Domain>>,
    bodies: HashMap<(DefinitionId, Vec<usize>, bool), Rc<Body>>,
    state_functions: HashMap<DefinitionId, Rc<StateFunction>>,
    memos: HashMap<*const Node, usize>,
    type_keys: Vec<Type>,
    step_count: usize,
    inlining: Vec<DefinitionId>,
    inlined_count: usize,
    target: Target,
    is_primed: bool,
    emitted: Emitted,
}

#[derive(Clone)]
enum Emitted {
    Successor,
    Enabled(Option<Rc<[usize]>>),
}

#[derive(Clone, Copy, PartialEq)]
enum Target {
    Action,
    StatePredicate,
    StepPredicate,
}

fn get_scalar(code: Code, expected: Scalar) -> Option<Compiled<i32>> {
    match code {
        Code::Scalar(scalar, code) if scalar == expected => Some(code),
        Code::Value(code) => Some(Box::new(move |frame| read_scalar(frame.strings, expected, &code(frame)?))),
        _ => None,
    }
}

fn get_element(strings: &Strings, value: &Value) -> Option<(usize, Tuple)> {
    match value {
        Value::Int(_) | Value::Function(_) => get_int_tuple(value),
        Value::Bool(boolean) => Some((BOOL_ELEMENT, [*boolean as i32, 0, 0, 0])),
        Value::Str(_) => Some((STRING_ELEMENT, [strings.get_id(value).ok()?, 0, 0, 0])),
        Value::Model(_) => Some((MODEL_ELEMENT, [strings.get_id(value).ok()?, 0, 0, 0])),
        _ => None,
    }
}

fn get_int_tuple(value: &Value) -> Option<(usize, Tuple)> {
    if let Value::Int(number) = value {
        return Some((0, [*number, 0, 0, 0]));
    }
    if !matches!(value, Value::Function(function) if function.class == Some(FunctionClass::Tuple)) {
        return None;
    }
    let elements = get_sequence_elements(value)?;
    if elements.is_empty() || elements.len() > MAXIMUM_ARITY {
        return None;
    }
    let mut tuple = [0; MAXIMUM_ARITY];
    for (index, element) in elements.iter().enumerate() {
        let Value::Int(number) = element else {
            return None;
        };
        tuple[index] = *number;
    }
    Some((elements.len(), tuple))
}

fn get_elements(strings: &Strings, values: &[Value]) -> Option<(Option<usize>, Vec<Tuple>)> {
    let mut arity = None;
    let mut tuples = Vec::with_capacity(values.len());
    for value in values {
        let (element_arity, tuple) = get_element(strings, value)?;
        if arity.is_some_and(|known| known != element_arity) {
            return None;
        }
        arity = Some(element_arity);
        tuples.push(tuple);
    }
    Some((arity, tuples))
}

fn get_product(arity: usize, tuples: &[Tuple]) -> Option<(Tuple, [usize; MAXIMUM_ARITY])> {
    let width = get_width(arity);
    let mut lows = [0; MAXIMUM_ARITY];
    let mut sizes = [1; MAXIMUM_ARITY];
    for position in 0..width {
        let low = tuples.iter().map(|tuple| tuple[position]).min()?;
        let high = tuples.iter().map(|tuple| tuple[position]).max()?;
        lows[position] = low;
        sizes[position] = (high as i64 - low as i64 + 1) as usize;
    }
    if sizes[..width].iter().product::<usize>() != tuples.len() {
        return None;
    }
    let mut expected = lows;
    for tuple in tuples {
        if tuple[..width] != expected[..width] {
            return None;
        }
        for position in (0..width).rev() {
            expected[position] += 1;
            if (expected[position] - lows[position]) as usize == sizes[position] {
                expected[position] = lows[position];
                continue;
            }
            break;
        }
    }
    Some((lows, sizes))
}

#[inline(always)]
fn read_local<'f>(frame: &'f Frame, offset: usize) -> &'f Slot {
    &frame.locals[frame.base + offset]
}

#[inline(always)]
fn write_local(frame: &mut Frame, offset: usize, slot: Slot) {
    let index = frame.base + offset;
    match (&mut frame.locals[index], slot) {
        (Slot::Scalar(old), Slot::Scalar(new)) => *old = new,
        (target, slot) => *target = slot,
    }
}

fn bind_arguments(bindings: Vec<(usize, Compiled<Slot>)>, code: Code) -> Code {
    if bindings.is_empty() {
        return code;
    }
    let bind = move |frame: &mut Frame| -> Run<()> {
        for (offset, code) in &bindings {
            let slot = code(frame)?;
            write_local(frame, *offset, slot);
        }
        Ok(())
    };
    match code {
        Code::Scalar(scalar, code) => Code::Scalar(scalar, Box::new(move |frame| {
            bind(frame)?;
            code(frame)
        })),
        Code::Tuple(arity, code) => Code::Tuple(arity, Box::new(move |frame| {
            bind(frame)?;
            code(frame)
        })),
        Code::Set(arity, code) => Code::Set(arity, Box::new(move |frame| {
            bind(frame)?;
            code(frame)
        })),
        Code::Function(domain, range, code) => Code::Function(domain, range, Box::new(move |frame| {
            bind(frame)?;
            code(frame)
        })),
        Code::Value(code) => Code::Value(Box::new(move |frame| {
            bind(frame)?;
            code(frame)
        })),
    }
}

fn wrap_primed(code: Code) -> Code {
    macro_rules! primed {
        ($code:ident) => {
            Box::new(move |frame| {
                swap_primed(frame);
                let result = $code(frame);
                swap_primed(frame);
                result
            })
        };
    }
    match code {
        Code::Scalar(scalar, code) => Code::Scalar(scalar, primed!(code)),
        Code::Tuple(arity, code) => Code::Tuple(arity, primed!(code)),
        Code::Set(arity, code) => Code::Set(arity, primed!(code)),
        Code::Function(domain, range, code) => Code::Function(domain, range, primed!(code)),
        Code::Value(code) => Code::Value(primed!(code)),
    }
}

fn visit_bounds(frame: &mut Frame, sets: &[Rc<Vec<Tuple>>], binders: &[(Pattern, usize, usize)], level: usize, predicate: &Compiled<i32>, is_exists: bool) -> Run<bool> {
    if level == 0 {
        return Ok((predicate(frame)? != 0) == is_exists);
    }
    let (pattern, arity, offset) = binders[level - 1];
    for element in sets[level - 1].iter() {
        bind_element(frame, pattern, arity, offset, element);
        if visit_bounds(frame, sets, binders, level - 1, predicate, is_exists)? {
            return Ok(true);
        }
    }
    Ok(false)
}

fn visit_step_bounds(frame: &mut Frame, found: &mut Vec<Rc<[Value]>>, sets: &[Rc<Vec<Tuple>>], binders: &[(Pattern, usize, usize)], level: usize, body: &StepCode) -> Run<()> {
    if level == 0 {
        return body(frame, found);
    }
    let (pattern, arity, offset) = binders[level - 1];
    for element in sets[level - 1].iter() {
        bind_element(frame, pattern, arity, offset, element);
        visit_step_bounds(frame, found, sets, binders, level - 1, body)?;
    }
    Ok(())
}

fn check_reverse_bounds(frame: &mut Frame, sets: &[Rc<Vec<Tuple>>], binders: &[(Pattern, usize, usize)], level: usize, is_first: bool, predicate: &Compiled<i32>) -> Run<bool> {
    if level == 0 {
        return Ok(is_first || predicate(frame)? != 0);
    }
    let (pattern, arity, offset) = binders[level - 1];
    for position in (0..sets[level - 1].len()).rev() {
        bind_element(frame, pattern, arity, offset, &sets[level - 1][position]);
        if !check_reverse_bounds(frame, sets, binders, level - 1, is_first && position == 0, predicate)? {
            return Ok(false);
        }
    }
    Ok(true)
}

fn visit_step_value_bounds(frame: &mut Frame, found: &mut Vec<Rc<[Value]>>, sets: &[Rc<Vec<Value>>], binders: &[(Pattern, usize)], level: usize, body: &StepCode) -> Run<()> {
    if level == 0 {
        return body(frame, found);
    }
    let (pattern, offset) = binders[level - 1];
    for element in sets[level - 1].iter() {
        bind_value(frame, pattern, offset, element)?;
        visit_step_value_bounds(frame, found, sets, binders, level - 1, body)?;
    }
    Ok(())
}

fn bind_element(frame: &mut Frame, pattern: Pattern, arity: usize, offset: usize, element: &Tuple) {
    match pattern {
        Pattern::Name if get_element_scalar(arity).is_some() => write_local(frame, offset, Slot::Scalar(element[0])),
        Pattern::Name => write_local(frame, offset, Slot::Tuple(*element)),
        Pattern::Tuple(count) => {
            for position in 0..count {
                write_local(frame, offset + position, Slot::Scalar(element[position]));
            }
        }
    }
}

fn get_scalar_value(strings: &Strings, scalar: Scalar, value: i32) -> Run<Value> {
    match scalar {
        Scalar::Bool => Ok(Value::Bool(value != 0)),
        Scalar::Int => Ok(Value::Int(value)),
        Scalar::Str | Scalar::Model => strings.get_value(value),
        Scalar::Mask => strings.get_mask_value(value),
    }
}

fn read_scalar(strings: &Strings, scalar: Scalar, value: &Value) -> Run<i32> {
    match (scalar, value) {
        (Scalar::Bool, Value::Bool(boolean)) => Ok(*boolean as i32),
        (Scalar::Int, Value::Int(number)) => Ok(*number),
        (Scalar::Str, Value::Str(_)) | (Scalar::Model, Value::Model(_)) => strings.get_id(value),
        (Scalar::Mask, _) => get_mask(value),
        _ => Err(Deopt),
    }
}

fn get_scalar_kind(value: &Value) -> Option<Scalar> {
    match value {
        Value::Bool(_) => Some(Scalar::Bool),
        Value::Int(_) => Some(Scalar::Int),
        Value::Str(_) => Some(Scalar::Str),
        Value::Model(model) if model.model_type.is_none() => Some(Scalar::Model),
        Value::Set(_) if get_mask(value).is_ok() => Some(Scalar::Mask),
        _ => None,
    }
}

fn normalize(mut elements: Vec<Tuple>) -> Rc<Vec<Tuple>> {
    elements.sort_unstable();
    elements.dedup();
    Rc::new(elements)
}

fn get_element_value(strings: &Strings, arity: usize, tuple: &Tuple) -> Run<Value> {
    match get_element_scalar(arity) {
        Some(scalar) => get_scalar_value(strings, scalar, tuple[0]),
        None => Ok(create_tuple(tuple[..arity].iter().map(|number| Value::Int(*number)).collect())),
    }
}

fn to_value(code: Code) -> Option<Compiled<Value>> {
    Some(match code {
        Code::Value(code) => code,
        Code::Scalar(scalar, code) => Box::new(move |frame| get_scalar_value(frame.strings, scalar, code(frame)?)),
        Code::Tuple(arity, code) => Box::new(move |frame| get_element_value(frame.strings, arity, &code(frame)?)),
        Code::Set(arity, code) => Box::new(move |frame| {
            let elements = code(frame)?;
            let Some(arity) = arity else {
                return if elements.is_empty() { Ok(Value::Set(Rc::new(vec![]))) } else { Err(Deopt) };
            };
            let mut values = Vec::with_capacity(elements.len());
            for element in elements.iter() {
                values.push(get_element_value(frame.strings, arity, element)?);
            }
            create_enumerated_set(values).map_err(|_| Deopt)
        }),
        Code::Function(..) => return None,
    })
}

fn get_size_bound(value: &Value) -> Option<usize> {
    match value {
        Value::Set(elements) => Some(elements.len()),
        Value::Interval(low, high) => usize::try_from(*high as i64 - *low as i64 + 1).ok().or(Some(0)),
        Value::Lazy(lazy) => match &lazy.kind {
            LazyKind::Subset(base) => u32::try_from(get_size_bound(base)?).ok().and_then(|size| 1usize.checked_shl(size)),
            LazyKind::FunctionSet(domain, range) => get_size_bound(range)?.checked_pow(u32::try_from(get_size_bound(domain)?).ok()?),
            LazyKind::RecordSet(_, sets) | LazyKind::Product(sets) => sets.iter().try_fold(1usize, |size, set| size.checked_mul(get_size_bound(set)?)),
            LazyKind::Operation(SetOperator::Cup, left, right) => get_size_bound(left)?.checked_add(get_size_bound(right)?),
            LazyKind::Operation(_, left, _) | LazyKind::Filter(left, _) => get_size_bound(left),
            LazyKind::Union(Value::Set(sets)) => sets.iter().try_fold(0usize, |size, set| size.checked_add(get_size_bound(set)?)),
            LazyKind::Union(_) | LazyKind::Infinite(_) | LazyKind::Sequences(_) | LazyKind::Unnormalized(..) => None,
        },
        _ => None,
    }
}

fn to_small_set(value: &Value) -> Option<Rc<Vec<Value>>> {
    get_size_bound(value).filter(|size| *size <= MAXIMUM_SET)?;
    to_finite_set(value).ok()
}

fn is_same_state_identity(known: &[Value], state: &[Value]) -> bool {
    known.len() == state.len()
        && known.iter().zip(state).all(|pair| match pair {
            (Value::Bool(left), Value::Bool(right)) => left == right,
            (Value::Int(left), Value::Int(right)) => left == right,
            (Value::Interval(left_low, left_high), Value::Interval(right_low, right_high)) => left_low == right_low && left_high == right_high,
            (Value::Str(left), Value::Str(right)) => Rc::ptr_eq(left, right),
            (Value::Model(left), Value::Model(right)) => Rc::ptr_eq(left, right),
            (Value::Set(left), Value::Set(right)) => Rc::ptr_eq(left, right),
            (Value::Function(left), Value::Function(right)) => Rc::ptr_eq(left, right),
            (Value::Lazy(left), Value::Lazy(right)) => Rc::ptr_eq(left, right),
            _ => false,
        })
}

fn get_value_elements(value: &Value) -> Run<Rc<Vec<Value>>> {
    match value {
        Value::Set(elements) => Ok(elements.clone()),
        Value::Interval(low, high) if (*high as i64) - (*low as i64) < MAXIMUM_SET as i64 => Ok(Rc::new((*low..=*high).map(Value::Int).collect())),
        _ => Err(Deopt),
    }
}

fn visit_value_bounds(frame: &mut Frame, sets: &[Rc<Vec<Value>>], binders: &[(Pattern, usize)], level: usize, predicate: &Compiled<i32>, is_exists: bool) -> Run<bool> {
    if level == 0 {
        return Ok((predicate(frame)? != 0) == is_exists);
    }
    let (pattern, offset) = binders[level - 1];
    for element in sets[level - 1].iter() {
        bind_value(frame, pattern, offset, element)?;
        if visit_value_bounds(frame, sets, binders, level - 1, predicate, is_exists)? {
            return Ok(true);
        }
    }
    Ok(false)
}

fn bind_value(frame: &mut Frame, pattern: Pattern, offset: usize, element: &Value) -> Run<()> {
    match pattern {
        Pattern::Name => write_local(frame, offset, Slot::Value(element.clone())),
        Pattern::Tuple(count) => {
            let items = get_sequence_elements(element).filter(|items| items.len() == count).ok_or(Deopt)?;
            for (position, item) in items.iter().enumerate() {
                write_local(frame, offset + position, Slot::Value(item.clone()));
            }
        }
    }
    Ok(())
}

fn is_member(element: &Value, set: &Value) -> Run<i32> {
    if is_effectful(set) {
        return Err(Deopt);
    }
    is_element_of(element, set).map(|is_member| is_member as i32).map_err(|_| Deopt)
}

fn get_sequence(value: &Value) -> Run<&[Value]> {
    get_sequence_elements(value).ok_or(Deopt)
}

fn update_value(frame: &mut Frame, function: &Value, steps: &[PathStep], offset: usize, value: &Compiled<Value>) -> Run<Value> {
    let Some((step, rest)) = steps.split_first() else {
        write_local(frame, offset, Slot::Value(function.clone()));
        return value(frame);
    };
    let Value::Function(function_value) = function else {
        return Err(Deopt);
    };
    let index = step.find(frame, function_value, find_except_index)?;
    let updated = update_value(frame, &function_value.range[index], rest, offset, value)?;
    Ok(set_function_value(function_value, index, updated))
}

fn apply_set_operator(operator: SetOperator, left: Value, right: Value) -> Run<Value> {
    let is_reducible = |value: &Value| matches!(value, Value::Set(_) | Value::Interval(..));
    let (left, right) = if operator != SetOperator::Minus && !is_reducible(&left) && is_reducible(&right) { (right, left) } else { (left, right) };
    let is_empty_reducible = match &left {
        Value::Set(elements) => elements.is_empty(),
        Value::Interval(low, high) => low > high,
        _ => false,
    };
    if operator == SetOperator::Cup && is_empty_reducible {
        return Ok(right);
    }
    if !is_reducible(&left) || operator == SetOperator::Cup && !is_reducible(&right) {
        return Err(Deopt);
    }
    Ok(Value::Set(Rc::new(get_operation_elements(operator, &left, &right).map_err(|_| Deopt)?)))
}

impl<'e> Compiler<'e> {
    fn get_domain(&mut self, keys: &Rc<Vec<Value>>) -> Option<Rc<Domain>> {
        let (arity, tuples) = get_elements(&self.strings, keys)?;
        let arity = arity?;
        if !tuples.windows(2).all(|pair| pair[0] < pair[1]) {
            return None;
        }
        if let Some(domain) = self.domains.iter().find(|domain| domain.arity == arity && domain.tuples == tuples) {
            return Some(domain.clone());
        }
        let product = get_product(arity, &tuples);
        let domain = Rc::new(Domain { keys: keys.clone(), arity, tuples, product, seen: RefCell::new(vec![keys.clone()]) });
        self.domains.push(domain.clone());
        Some(domain)
    }

    fn get_type_key(&mut self, value: &Type) -> usize {
        if let Some(index) = self.type_keys.iter().position(|known| known == value) {
            return index;
        }
        self.type_keys.push(value.clone());
        self.type_keys.len() - 1
    }

    fn get_value_type(&mut self, value: &Value) -> Option<Type> {
        match value {
            Value::Set(elements) if elements.is_empty() => Some(Type::Value),
            Value::Function(function) => {
                let range = function.range.first().and_then(get_scalar_kind);
                if let Some(range) = range.filter(|range| function.range.iter().all(|item| get_scalar_kind(item) == Some(*range))) {
                    if let Some(domain) = self.get_domain(&function.domain) {
                        return Some(Type::Function(domain, range));
                    }
                }
                Some(Type::Value)
            }
            Value::Lazy(_) | Value::Lambda(_) => None,
            _ => Some(get_scalar_kind(value).map_or(Type::Value, Type::Scalar)),
        }
    }

    fn get_constant(&mut self, value: &Value, hint: Option<Type>) -> Option<Code> {
        if let (Some(Type::Scalar(Scalar::Mask)), Ok(bits)) = (hint, get_mask(value)) {
            return Some(Code::Scalar(Scalar::Mask, Box::new(move |_frame| Ok(bits))));
        }
        match value {
            Value::Bool(boolean) => {
                let boolean = *boolean as i32;
                Some(Code::Scalar(Scalar::Bool, Box::new(move |_frame| Ok(boolean))))
            }
            Value::Int(number) => {
                let number = *number;
                Some(Code::Scalar(Scalar::Int, Box::new(move |_frame| Ok(number))))
            }
            Value::Str(_) | Value::Model(_) => {
                let scalar = get_scalar_kind(value)?;
                let id = self.strings.get_id(value).ok()?;
                Some(Code::Scalar(scalar, Box::new(move |_frame| Ok(id))))
            }
            Value::Function(function) => {
                if let Some((arity, tuple)) = get_int_tuple(value).filter(|(arity, _)| *arity > 0) {
                    return Some(Code::Tuple(arity, Box::new(move |_frame| Ok(tuple))));
                }
                let Some(Type::Function(domain, range)) = self.get_value_type(value) else {
                    let value = value.clone();
                    return Some(Code::Value(Box::new(move |_frame| Ok(value.clone()))));
                };
                let items: Rc<[i32]> = function.range.iter().map(|item| read_scalar(&self.strings, range, item)).collect::<Run<_>>().ok()?;
                Some(Code::Function(domain, range, Box::new(move |_frame| Ok(items.clone()))))
            }
            Value::Set(_) | Value::Interval(..) | Value::Lazy(_) if !is_effectful(value) => {
                let typed = to_small_set(value).and_then(|elements| get_elements(&self.strings, &elements));
                let Some((arity, tuples)) = typed else {
                    let value = value.clone();
                    return Some(Code::Value(Box::new(move |_frame| Ok(value.clone()))));
                };
                let set = normalize(tuples);
                Some(Code::Set(arity, Box::new(move |_frame| Ok(set.clone()))))
            }
            _ => None,
        }
    }

    fn is_closed(&self, node: &'static Node) -> bool {
        match &node.kind {
            NodeKind::Value(_) | NodeKind::Literal(_) | NodeKind::Hoisted { .. } => true,
            NodeKind::Definition(id) => {
                let definition = &self.evaluator.definitions[*id];
                definition.level == Level::Constant && definition.arities.is_empty() && matches!(definition.taint, Taint::Pure | Taint::PureRecursive)
            }
            NodeKind::Builtin { builtin, args } => {
                matches!(builtin, Builtin::Interval | Builtin::Add | Builtin::Subtract | Builtin::Cup | Builtin::Cap | Builtin::SetMinus)
                    && args.iter().all(|argument| self.is_closed(argument))
            }
            NodeKind::Product(nodes) | NodeKind::SetEnumeration(nodes) | NodeKind::Tuple(nodes) => nodes.iter().all(|item| self.is_closed(item)),
            _ => false,
        }
    }

    fn get_closed_value(&self, node: &'static Node) -> Option<Value> {
        if !self.is_closed(node) {
            return None;
        }
        self.evaluator.evaluate_deferred(true, || self.evaluator.evaluate(node, &None, &EvalState::constant())).ok().filter(|value| !is_effectful(value))
    }

    fn compile_unchanged(&mut self, inner: &'static Node, scope: &mut Scope, body: &Rc<Body>) -> Option<Compiled<i32>> {
        if let Some(variables) = self.evaluator.get_subscript_variables(inner) {
            return Some(Box::new(move |frame| {
                for variable in &variables {
                    if !values_equal(&frame.state[*variable], &frame.primed[*variable]).map_err(|_| Deopt)? {
                        return Ok(0);
                    }
                }
                Ok(1)
            }));
        }
        let after = wrap_primed(self.compile_primed(inner, scope, body, None)?);
        let before = self.compile(inner, scope, body, Some(after.get_type()))?;
        Self::equate(after, before)
    }

    fn compile_primed(&mut self, inner: &'static Node, scope: &mut Scope, body: &Rc<Body>, hint: Option<Type>) -> Option<Code> {
        self.is_primed = true;
        let floor = std::mem::replace(&mut scope.prime_floor, scope.entries.len());
        let code = self.compile(inner, scope, body, hint);
        scope.prime_floor = floor;
        self.is_primed = false;
        code
    }

    fn compile_bool(&mut self, node: &'static Node, scope: &mut Scope, body: &Rc<Body>) -> Option<Compiled<i32>> {
        let code = self.compile(node, scope, body, Some(Type::Scalar(Scalar::Bool)))?;
        get_scalar(code, Scalar::Bool)
    }

    fn compile_int(&mut self, node: &'static Node, scope: &mut Scope, body: &Rc<Body>) -> Option<Compiled<i32>> {
        let code = self.compile(node, scope, body, Some(Type::Scalar(Scalar::Int)))?;
        get_scalar(code, Scalar::Int)
    }

    fn compile_set(&mut self, node: &'static Node, scope: &mut Scope, body: &Rc<Body>) -> Option<(Option<usize>, Compiled<Rc<Vec<Tuple>>>)> {
        match self.compile(node, scope, body, None)? {
            Code::Set(arity, code) => Some((arity, code)),
            Code::Scalar(Scalar::Mask, code) => Some((Some(0), Box::new(move |frame| Ok(get_mask_elements(code(frame)?))))),
            _ => None,
        }
    }

    fn compile_value(&mut self, node: &'static Node, scope: &mut Scope, body: &Rc<Body>) -> Option<Compiled<Value>> {
        if let Some(value) = self.compile_state_value(node) {
            return Some(value);
        }
        let code = self.compile(node, scope, body, None)?;
        self.into_value(node, code)
    }

    fn into_value(&mut self, node: &'static Node, code: Code) -> Option<Compiled<Value>> {
        let Code::Function(_, range, items) = code else {
            return to_value(code);
        };
        if let Some(value) = self.compile_state_value(node) {
            return Some(value);
        }
        if let Some(value) = self.get_closed_value(node) {
            return Some(Box::new(move |_frame| Ok(value.clone())));
        }
        let template = self.get_template(node)?;
        Some(Box::new(move |frame| {
            let items = items(frame)?;
            template.create_function(frame, range, &items)
        }))
    }

    fn compile_state_value(&self, node: &'static Node) -> Option<Compiled<Value>> {
        match &get_unhoisted(node).kind {
            NodeKind::Variable(index) => {
                let index = *index;
                Some(Box::new(move |frame| Ok(frame.state[index].clone())))
            }
            NodeKind::Prime(inner) if self.target != Target::Action && !self.is_primed => match get_unhoisted(inner).kind {
                NodeKind::Variable(index) => Some(Box::new(move |frame| Ok(frame.primed[index].clone()))),
                _ => None,
            },
            _ => None,
        }
    }

    fn compile_value_set(&mut self, node: &'static Node, scope: &mut Scope, body: &Rc<Body>) -> Option<Compiled<Rc<Vec<Value>>>> {
        let set = self.compile_value(node, scope, body)?;
        Some(Box::new(move |frame| get_value_elements(&set(frame)?)))
    }

    fn bind_value_pattern(pattern: Pattern, scope: &mut Scope, body: &Rc<Body>) -> usize {
        let count = match pattern {
            Pattern::Name => 1,
            Pattern::Tuple(count) => count,
        };
        let offset = body.allocate(count);
        for position in 0..count {
            scope.entries.push((Type::Value, offset + position));
        }
        offset
    }

    fn compile_value_except(&mut self, base: Compiled<Value>, updates: &'static [ExceptUpdate], scope: &mut Scope, body: &Rc<Body>) -> Option<Code> {
        let mut compiled = Vec::with_capacity(updates.len());
        for update in updates.iter() {
            let mut steps = Vec::with_capacity(update.path.len());
            for step in update.path.iter() {
                steps.push(match step {
                    ExceptStep::Field(name) => PathStep::Constant(name.clone()),
                    ExceptStep::Index(key) => self.compile_key_step(key, scope, body)?,
                });
            }
            let offset = body.allocate(1);
            scope.entries.push((Type::Value, offset));
            let value = self.compile_value(&update.value, scope, body);
            scope.entries.pop();
            compiled.push((steps, offset, value?));
        }
        Some(Code::Value(Box::new(move |frame| {
            let mut result = base(frame)?;
            for (steps, offset, value) in &compiled {
                result = update_value(frame, &result, steps, *offset, value)?;
            }
            Ok(result)
        })))
    }

    fn compile_value_binder(&mut self, bound: &'static CompiledBound, inner: &'static Node, scope: &mut Scope, body: &Rc<Body>, is_bool: bool) -> Option<(Compiled<Rc<Vec<Value>>>, usize, Code)> {
        let set = self.compile_value_set(&bound.set, scope, body)?;
        let offset = Self::bind_value_pattern(bound.pattern, scope, body);
        let code = if is_bool { self.compile_bool(inner, scope, body).map(|code| Code::Scalar(Scalar::Bool, code)) } else { self.compile_value(inner, scope, body).map(Code::Value) };
        Self::unbind_pattern(scope, bound.pattern);
        Some((set, offset, code?))
    }

    fn compile_value_quantifier(&mut self, is_exists: bool, bound: &'static CompiledBound, predicate: &'static Node, scope: &mut Scope, body: &Rc<Body>) -> Option<Code> {
        let (set, offset, predicate) = self.compile_value_binder(bound, predicate, scope, body, true)?;
        let predicate = get_scalar(predicate, Scalar::Bool)?;
        let pattern = bound.pattern;
        Some(Code::Scalar(
            Scalar::Bool,
            Box::new(move |frame| {
                let elements = set(frame)?;
                for element in elements.iter() {
                    bind_value(frame, pattern, offset, element)?;
                    if (predicate(frame)? != 0) == is_exists {
                        return Ok(is_exists as i32);
                    }
                }
                Ok(!is_exists as i32)
            }),
        ))
    }

    fn compile_value_bounds(&mut self, is_exists: bool, bounds: &'static [CompiledBound], predicate: &'static Node, scope: &mut Scope, body: &Rc<Body>) -> Option<Code> {
        let mut sets = Vec::with_capacity(bounds.len());
        for (position, bound) in bounds.iter().enumerate() {
            sets.push(if bound.shares_set && position > 0 { None } else { Some(self.compile_value_set(&bound.set, scope, body)?) });
        }
        let mut binders = vec![(Pattern::Name, 0); bounds.len()];
        for position in (0..bounds.len()).rev() {
            binders[position] = (bounds[position].pattern, Self::bind_value_pattern(bounds[position].pattern, scope, body));
        }
        let predicate = self.compile_bool(predicate, scope, body);
        for bound in bounds.iter() {
            Self::unbind_pattern(scope, bound.pattern);
        }
        let predicate = predicate?;
        Some(Code::Scalar(
            Scalar::Bool,
            Box::new(move |frame| {
                let mut values: Vec<Rc<Vec<Value>>> = Vec::with_capacity(sets.len());
                for set in &sets {
                    let value = match set {
                        Some(set) => set(frame)?,
                        None => values.last().cloned().ok_or(Deopt)?,
                    };
                    values.push(value);
                }
                let is_stopped = visit_value_bounds(frame, &values, &binders, binders.len(), &predicate, is_exists)?;
                Ok((is_stopped == is_exists) as i32)
            }),
        ))
    }

    fn compile_value_choose(&mut self, pattern: Pattern, set: &'static Node, predicate: &'static Node, scope: &mut Scope, body: &Rc<Body>) -> Option<Code> {
        let set = self.compile_value_set(set, scope, body)?;
        let offset = Self::bind_value_pattern(pattern, scope, body);
        let predicate = self.compile_bool(predicate, scope, body);
        Self::unbind_pattern(scope, pattern);
        let predicate = predicate?;
        Some(Code::Value(Box::new(move |frame| {
            let elements = set(frame)?;
            for element in elements.iter() {
                bind_value(frame, pattern, offset, element)?;
                if predicate(frame)? != 0 {
                    return Ok(element.clone());
                }
            }
            Err(Deopt)
        })))
    }

    fn compile_value_function(&mut self, bound: &'static CompiledBound, set: Option<&Value>, inner: &'static Node, scope: &mut Scope, body: &Rc<Body>) -> Option<Code> {
        let domain: Compiled<(Rc<Vec<Value>>, Option<FunctionClass>)> = match set {
            Some(Value::Lazy(_)) => return None,
            Some(set) => {
                let keys = self.evaluator.get_quantifier_elements(set).ok()?;
                let class = get_unary_function_class(set, false);
                Box::new(move |_frame| Ok((keys.clone(), class)))
            }
            None => {
                let set = self.compile_value(&bound.set, scope, body)?;
                Box::new(move |frame| {
                    let set = set(frame)?;
                    match set {
                        Value::Set(..) | Value::Interval(..) => Ok((get_value_elements(&set)?, get_unary_function_class(&set, false))),
                        _ => Err(Deopt),
                    }
                })
            }
        };
        let offset = Self::bind_value_pattern(bound.pattern, scope, body);
        let code = self.compile_value(inner, scope, body);
        Self::unbind_pattern(scope, bound.pattern);
        let code = code?;
        let pattern = bound.pattern;
        Some(Code::Value(Box::new(move |frame| {
            let (keys, class) = domain(frame)?;
            let mut range = Vec::with_capacity(keys.len());
            for key in keys.iter() {
                bind_value(frame, pattern, offset, key)?;
                range.push(code(frame)?);
            }
            Ok(Value::Function(Rc::new(FunctionValue { domain: keys.clone(), range, class, is_written: false })))
        })))
    }

    fn compile_value_filter(&mut self, bound: &'static CompiledBound, predicate: &'static Node, scope: &mut Scope, body: &Rc<Body>) -> Option<Code> {
        let (set, offset, predicate) = self.compile_value_binder(bound, predicate, scope, body, true)?;
        let predicate = get_scalar(predicate, Scalar::Bool)?;
        let pattern = bound.pattern;
        Some(Code::Value(Box::new(move |frame| {
            let elements = set(frame)?;
            let mut kept = Vec::with_capacity(elements.len());
            for element in elements.iter() {
                bind_value(frame, pattern, offset, element)?;
                if predicate(frame)? != 0 {
                    kept.push(element.clone());
                }
            }
            Ok(Value::Set(Rc::new(kept)))
        })))
    }

    fn compile_value_map(&mut self, bound: &'static CompiledBound, mapped_node: &'static Node, scope: &mut Scope, body: &Rc<Body>) -> Option<Code> {
        let (set, offset, mapped) = self.compile_value_binder(bound, mapped_node, scope, body, false)?;
        let mapped = self.into_value(mapped_node, mapped)?;
        let pattern = bound.pattern;
        Some(Code::Value(Box::new(move |frame| {
            let elements = set(frame)?;
            if elements.len() >= DEFAULT_SET_BOUND {
                return Err(Deopt);
            }
            let mut items = Vec::with_capacity(elements.len());
            for element in elements.iter() {
                bind_value(frame, pattern, offset, element)?;
                let item = mapped(frame)?;
                if matches!(item, Value::Lazy(_)) {
                    return Err(Deopt);
                }
                items.push(item);
            }
            create_enumerated_set(items).map_err(|_| Deopt)
        })))
    }

    fn bind_pattern(pattern: Pattern, arity: usize, scope: &mut Scope, body: &Rc<Body>) -> Option<usize> {
        match pattern {
            Pattern::Name => {
                let offset = body.allocate(1);
                let bound_type = match get_element_scalar(arity) {
                    Some(scalar) => Type::Scalar(scalar),
                    None => Type::Tuple(arity),
                };
                scope.entries.push((bound_type, offset));
                Some(offset)
            }
            Pattern::Tuple(count) if count == arity && get_element_scalar(arity).is_none() => {
                let offset = body.allocate(count);
                for position in 0..count {
                    scope.entries.push((Type::Scalar(Scalar::Int), offset + position));
                }
                Some(offset)
            }
            Pattern::Tuple(_) => None,
        }
    }

    fn unbind_pattern(scope: &mut Scope, pattern: Pattern) {
        let count = match pattern {
            Pattern::Name => 1,
            Pattern::Tuple(count) => count,
        };
        scope.entries.truncate(scope.entries.len() - count);
    }

    fn compile_local_call(&mut self, index: usize, args: &'static [Node], scope: &mut Scope, body: &Rc<Body>, hint: Option<Type>) -> Option<Code> {
        let position = scope.entries.len().checked_sub(index + 1).filter(|position| *position >= scope.prime_floor)?;
        let &(_, operator, arity) = scope.operators.iter().find(|operator| operator.0 == position)?;
        if arity != args.len() {
            return None;
        }
        let mut entries = scope.entries[..position].to_vec();
        let mut bindings = Vec::with_capacity(args.len());
        for argument in args.iter() {
            let code = self.compile(argument, scope, body, None)?;
            let offset = body.allocate(1);
            entries.push((code.get_type(), offset));
            bindings.push((offset, code.into_slot()));
        }
        let operators = scope.operators.iter().filter(|operator| operator.0 < position).copied().collect();
        let mut inner = Scope { entries, env: scope.env.clone(), prime_floor: scope.prime_floor, operators };
        let result = self.compile(operator, &mut inner, body, hint)?;
        Some(bind_arguments(bindings, result))
    }

    fn compile_call(&mut self, id: DefinitionId, args: &'static [Node], scope: &mut Scope, body: &Rc<Body>, hint: Option<Type>) -> Option<Code> {
        let definition = &self.evaluator.definitions[id];
        if args.is_empty() && definition.level == Level::State && definition.taint == Taint::Pure {
            let code = self.compile_definition_call(id, args, scope, body, hint)?;
            return Some(self.memoize(definition.body, code, scope));
        }
        if self.inlining.contains(&id) || self.inlined_count >= MAXIMUM_INLINED {
            return self.compile_definition_call(id, args, scope, body, hint);
        }
        if definition.taint >= Taint::Reading || definition.arities.iter().any(|arity| *arity != 0) || definition.arities.len() != args.len() {
            return None;
        }
        let mut inner = Scope::new();
        let mut bindings = Vec::with_capacity(args.len());
        for argument in args.iter() {
            if let Some(entry) = match argument.kind {
                NodeKind::Local(index) => scope.get(index),
                _ => None,
            } {
                inner.entries.push(entry.clone());
                continue;
            }
            let code = self.compile(argument, scope, body, None)?;
            let offset = body.allocate(1);
            inner.entries.push((code.get_type(), offset));
            bindings.push((offset, code.into_slot()));
        }
        self.inlining.push(id);
        let result = self.compile(definition.body, &mut inner, body, hint);
        self.inlining.pop();
        Some(bind_arguments(bindings, result?))
    }

    fn memoize(&mut self, node: &'static Node, code: Code, scope: &Scope) -> Code {
        if self.target == Target::Action || self.is_primed || self.target == Target::StatePredicate && scope.entries.is_empty() {
            return code;
        }
        let count = self.memos.len();
        let index = *self.memos.entry(node as *const Node).or_insert(count);
        macro_rules! memoized {
            ($variant:ident, $code:ident, $read:expr) => {
                Box::new(move |frame| {
                    if frame.memo[index].is_none() {
                        let value = $code(frame)?;
                        frame.memo[index] = Some(Slot::$variant(value));
                    }
                    match &frame.memo[index] {
                        Some(Slot::$variant(value)) => Ok($read(value)),
                        _ => Err(Deopt),
                    }
                })
            };
        }
        match code {
            Code::Scalar(scalar, code) => Code::Scalar(scalar, memoized!(Scalar, code, |value: &i32| *value)),
            Code::Tuple(arity, code) => Code::Tuple(arity, memoized!(Tuple, code, |value: &Tuple| *value)),
            Code::Set(arity, code) => Code::Set(arity, memoized!(Set, code, |value: &Rc<Vec<Tuple>>| value.clone())),
            Code::Function(domain, range, code) => Code::Function(domain, range, memoized!(Function, code, |value: &Rc<[i32]>| value.clone())),
            Code::Value(code) => Code::Value(memoized!(Value, code, |value: &Value| value.clone())),
        }
    }

    fn compile_definition_call(&mut self, id: DefinitionId, args: &'static [Node], scope: &mut Scope, body: &Rc<Body>, hint: Option<Type>) -> Option<Code> {
        let definition = &self.evaluator.definitions[id];
        if definition.taint >= Taint::Reading || definition.arities.iter().any(|arity| *arity != 0) || definition.arities.len() != args.len() {
            return None;
        }
        let mut arguments = Vec::with_capacity(args.len());
        let mut key = Vec::with_capacity(args.len());
        let mut types = Vec::with_capacity(args.len());
        for argument in args.iter() {
            let code = self.compile(argument, scope, body, None)?;
            let argument_type = code.get_type();
            key.push(self.get_type_key(&argument_type));
            types.push(argument_type);
            arguments.push(code.into_slot());
        }
        let callee = match self.bodies.get(&(id, key.clone(), self.is_primed)) {
            Some(callee) => callee.clone(),
            None => {
                let callee = Rc::new(Body { size: Cell::new(args.len()), result: RefCell::new(None), code: OnceCell::new() });
                self.bodies.insert((id, key, self.is_primed), callee.clone());
                let mut inner = Scope {
                    entries: types.into_iter().enumerate().map(|(offset, argument_type)| (argument_type, offset)).collect(),
                    env: None,
                    prime_floor: 0,
                    operators: vec![],
                };
                let code = self.compile(definition.body, &mut inner, &callee, None)?;
                let result = code.get_type();
                if callee.result.borrow().as_ref().is_some_and(|assumed| *assumed != result) {
                    return None;
                }
                *callee.result.borrow_mut() = Some(result);
                let _ = callee.code.set(code);
                callee
            }
        };
        let result = match callee.code.get() {
            Some(code) => code.get_type(),
            None => {
                let assumed = callee.result.borrow().clone().or(hint)?;
                *callee.result.borrow_mut() = Some(assumed.clone());
                assumed
            }
        };
        Some(match result {
            Type::Scalar(scalar) => {
                let code_body = callee.clone();
                let enter = Self::create_enter(arguments, callee.clone());
                Code::Scalar(
                    scalar,
                    Box::new(move |frame| {
                        let saved = enter.run(frame)?;
                        let Some(Code::Scalar(_, code)) = code_body.code.get() else {
                            return Err(Deopt);
                        };
                        let result = code(frame);
                        Self::leave(frame, saved);
                        result
                    }),
                )
            }
            Type::Tuple(arity) => {
                let code_body = callee.clone();
                let enter = Self::create_enter(arguments, callee.clone());
                Code::Tuple(
                    arity,
                    Box::new(move |frame| {
                        let saved = enter.run(frame)?;
                        let Some(Code::Tuple(_, code)) = code_body.code.get() else {
                            return Err(Deopt);
                        };
                        let result = code(frame);
                        Self::leave(frame, saved);
                        result
                    }),
                )
            }
            Type::Set(arity) => {
                let code_body = callee.clone();
                let enter = Self::create_enter(arguments, callee.clone());
                Code::Set(
                    arity,
                    Box::new(move |frame| {
                        let saved = enter.run(frame)?;
                        let Some(Code::Set(_, code)) = code_body.code.get() else {
                            return Err(Deopt);
                        };
                        let result = code(frame);
                        Self::leave(frame, saved);
                        result
                    }),
                )
            }
            Type::Function(domain, range) => {
                let code_body = callee.clone();
                let enter = Self::create_enter(arguments, callee.clone());
                Code::Function(
                    domain,
                    range,
                    Box::new(move |frame| {
                        let saved = enter.run(frame)?;
                        let Some(Code::Function(_, _, code)) = code_body.code.get() else {
                            return Err(Deopt);
                        };
                        let result = code(frame);
                        Self::leave(frame, saved);
                        result
                    }),
                )
            }
            Type::Value => {
                let code_body = callee.clone();
                let enter = Self::create_enter(arguments, callee.clone());
                Code::Value(Box::new(move |frame| {
                    let saved = enter.run(frame)?;
                    let Some(Code::Value(code)) = code_body.code.get() else {
                        return Err(Deopt);
                    };
                    let result = code(frame);
                    Self::leave(frame, saved);
                    result
                }))
            }
        })
    }

    fn create_enter(arguments: Vec<Compiled<Slot>>, callee: Rc<Body>) -> Enter {
        Enter { arguments, callee }
    }

    fn leave(frame: &mut Frame, saved: usize) {
        frame.depth -= 1;
        frame.top = frame.base;
        frame.base = saved;
    }

    fn compile_state_function(&mut self, id: DefinitionId) -> Option<Rc<StateFunction>> {
        if let Some(function) = self.state_functions.get(&id) {
            return Some(function.clone());
        }
        let definition = &self.evaluator.definitions[id];
        let NodeKind::FunctionConstruction { bounds, body: inner, is_recursive: false } = &definition.body.kind else {
            return None;
        };
        if bounds.len() != 1 || definition.level == Level::Action {
            return None;
        }
        let keys = Rc::new(to_finite_set(&self.get_closed_value(&bounds[0].set)?).ok()?.to_vec());
        let domain = self.get_domain(&keys)?;
        let callee = Rc::new(Body { size: Cell::new(0), result: RefCell::new(None), code: OnceCell::new() });
        let mut scope = Scope::new();
        let offset = Self::bind_pattern(bounds[0].pattern, domain.arity, &mut scope, &callee)?;
        let Code::Scalar(range, code) = self.compile(inner, &mut scope, &callee, None)? else {
            return None;
        };
        let pattern = bounds[0].pattern;
        let element_domain = domain.clone();
        let _ = callee.code.set(Code::Function(
            domain.clone(),
            range,
            Box::new(move |frame| {
                let mut items = Vec::with_capacity(element_domain.tuples.len());
                for element in &element_domain.tuples {
                    bind_element(frame, pattern, element_domain.arity, offset, element);
                    items.push(code(frame)?);
                }
                Ok(Rc::from(items))
            }),
        ));
        let function = Rc::new(StateFunction { domain, range, slot: self.state_functions.len(), body: callee });
        self.state_functions.insert(id, function.clone());
        Some(function)
    }

    fn compile_key(&mut self, argument: &'static Node, domain: &Domain, scope: &mut Scope, body: &Rc<Body>) -> Option<Key> {
        match self.compile(argument, scope, body, None)? {
            Code::Value(key) => {
                let scalar = get_element_scalar(domain.arity)?;
                Some(Key::Scalar(Box::new(move |frame| read_scalar(frame.strings, scalar, &key(frame)?))))
            }
            Code::Scalar(scalar, key) => (get_scalar_element(scalar)? == domain.arity).then_some(Key::Scalar(key)),
            code => {
                let (arity, key) = code.into_element()?;
                (arity == domain.arity).then_some(Key::Tuple(key))
            }
        }
    }

    fn compile_path(&mut self, node: &'static Node, scope: &mut Scope, body: &Rc<Body>) -> Option<Path> {
        let mut parts = vec![];
        let mut current = node;
        let (root, is_primed) = loop {
            match &get_unhoisted(current).kind {
                NodeKind::FieldAccess { record, field } => {
                    parts.push(Err(field));
                    current = record;
                }
                NodeKind::FunctionApplication { function, argument } => {
                    parts.push(Ok(&**argument));
                    current = function;
                }
                NodeKind::Variable(index) => break (*index, false),
                NodeKind::Prime(inner) if self.target != Target::Action && !self.is_primed => match get_unhoisted(inner).kind {
                    NodeKind::Variable(index) => break (index, true),
                    _ => return None,
                },
                _ => return None,
            }
        };
        if !matches!(self.variables.get(root)?, Some(Type::Value)) {
            return None;
        }
        let mut steps = Vec::with_capacity(parts.len());
        for part in parts.into_iter().rev() {
            steps.push(match part {
                Err(field) => PathStep::Constant(field.clone()),
                Ok(argument) => self.compile_key_step(argument, scope, body)?,
            });
        }
        Some(Path { root, is_primed, steps })
    }

    fn compile_key_step(&mut self, argument: &'static Node, scope: &mut Scope, body: &Rc<Body>) -> Option<PathStep> {
        if let Some(key) = self.get_key_constant(argument, scope) {
            return Some(PathStep::Constant(key));
        }
        if let Some(key) = self.compile_state_value(argument) {
            return Some(PathStep::Key(key));
        }
        Some(match self.compile(argument, scope, body, None)? {
            Code::Scalar(scalar, key) if scalar != Scalar::Mask => PathStep::Scalar(scalar, key),
            code => PathStep::Key(self.into_value(argument, code)?),
        })
    }

    fn get_key_constant(&self, argument: &'static Node, scope: &Scope) -> Option<Value> {
        match &argument.kind {
            NodeKind::Local(index) if scope.get(*index).is_none() => scope.get_env_value(*index).filter(|value| !is_effectful(value)).cloned(),
            _ => self.get_closed_value(argument),
        }
    }

    fn compile_application(&mut self, function: &'static Node, argument: &'static Node, scope: &mut Scope, body: &Rc<Body>) -> Option<Code> {
        let variable = match &function.kind {
            NodeKind::Variable(index) => Some((*index, false)),
            NodeKind::Prime(inner) if self.target != Target::Action && !self.is_primed => match inner.kind {
                NodeKind::Variable(index) => Some((index, true)),
                _ => None,
            },
            _ => None,
        };
        if let Some((index, is_primed, Some(Type::Function(domain, range)))) = variable.map(|(index, is_primed)| (index, is_primed, self.variables.get(index).cloned().flatten())) {
            let key = self.compile_key(argument, &domain, scope, body)?;
            return Some(Code::Scalar(
                range,
                Box::new(move |frame| {
                    let position = key.find(frame, &domain)?;
                    match &if is_primed { frame.primed } else { frame.state }[index] {
                        Value::Function(function) => read_scalar(frame.strings, range, function.range.get(position).ok_or(Deopt)?),
                        _ => Err(Deopt),
                    }
                }),
            ));
        }
        if let NodeKind::Local(index) = function.kind {
            if let Some((Type::Function(domain, range), offset)) = scope.get(index).cloned() {
                let key = self.compile_key(argument, &domain, scope, body)?;
                return Some(Code::Scalar(
                    range,
                    Box::new(move |frame| {
                        let position = key.find(frame, &domain)?;
                        match read_local(frame, offset) {
                            Slot::Function(items) => items.get(position).copied().ok_or(Deopt),
                            _ => Err(Deopt),
                        }
                    }),
                ));
            }
        }
        match self.compile(function, scope, body, None)? {
            Code::Tuple(arity, tuple) => {
                let index = self.compile_int(argument, scope, body)?;
                Some(Code::Scalar(
                    Scalar::Int,
                    Box::new(move |frame| {
                        let position = index(frame)?;
                        if position < 1 || position as usize > arity {
                            return Err(Deopt);
                        }
                        Ok(tuple(frame)?[position as usize - 1])
                    }),
                ))
            }
            Code::Function(domain, range, items) => {
                let key = self.compile_key(argument, &domain, scope, body)?;
                Some(Code::Scalar(
                    range,
                    Box::new(move |frame| {
                        let items = items(frame)?;
                        let position = key.find(frame, &domain)?;
                        items.get(position).copied().ok_or(Deopt)
                    }),
                ))
            }
            Code::Value(function) => {
                let key = self.compile_value(argument, scope, body)?;
                Some(Code::Value(Box::new(move |frame| {
                    let function = function(frame)?;
                    let key = key(frame)?;
                    apply_function_like_tlc(&function, &key).cloned().map_err(|_| Deopt)
                })))
            }
            _ => None,
        }
    }

    fn compile_equality(&mut self, left: &'static Node, right: &'static Node, scope: &mut Scope, body: &Rc<Body>) -> Option<Compiled<i32>> {
        if let (NodeKind::Prime(primed), NodeKind::Except { function, updates }) = (&get_unhoisted(left).kind, &get_unhoisted(right).kind) {
            if let (NodeKind::Variable(target), NodeKind::Variable(source), true, false) = (&primed.kind, &get_unhoisted(function).kind, self.target != Target::Action, self.is_primed) {
                if let Some(equal) = self.compile_except_equality(*target, *source, updates, scope, body) {
                    return Some(equal);
                }
            }
        }
        if let Some(equal) = self.compile_function_constant_equality(left, right).or_else(|| self.compile_function_constant_equality(right, left)) {
            return Some(equal);
        }
        let path = match left.kind {
            NodeKind::FunctionApplication { .. } | NodeKind::FieldAccess { .. } => self.compile_path(left, scope, body),
            _ => None,
        };
        let (left_code, right_code) = match path {
            Some(path) => {
                let right_code = self.compile(right, scope, body, Some(Type::Value))?;
                let hint = match right_code {
                    Code::Scalar(scalar, _) => Some(Type::Scalar(scalar)),
                    _ => None,
                };
                (path.into_code(hint), right_code)
            }
            None => {
                let left_code = self.compile(left, scope, body, None)?;
                let right_code = self.compile(right, scope, body, Some(left_code.get_type()))?;
                (left_code, right_code)
            }
        };
        if let Some(equal) = Self::equate(left_code, right_code) {
            return Some(equal);
        }
        let left = self.compile_value(left, scope, body)?;
        let right = self.compile_value(right, scope, body)?;
        Self::equate(Code::Value(left), Code::Value(right))
    }

    fn compile_function_constant_equality(&self, variable: &'static Node, constant: &'static Node) -> Option<Compiled<i32>> {
        let NodeKind::Variable(index) = get_unhoisted(variable).kind else {
            return None;
        };
        let Some(Type::Function(..)) = self.variables.get(index)? else {
            return None;
        };
        let value = self.get_closed_value(constant)?;
        Some(Box::new(move |frame| is_equal_like_tlc(&frame.state[index], &value).map(|is_equal| is_equal as i32).map_err(|_| Deopt)))
    }

    fn equate(left: Code, right: Code) -> Option<Compiled<i32>> {
        Some(match (left, right) {
            (Code::Scalar(left_scalar, left), Code::Scalar(right_scalar, right)) if left_scalar == right_scalar => {
                Box::new(move |frame| Ok((left(frame)? == right(frame)?) as i32))
            }
            (Code::Tuple(left_arity, left), Code::Tuple(right_arity, right)) if left_arity == right_arity => {
                Box::new(move |frame| Ok((left(frame)? == right(frame)?) as i32))
            }
            (Code::Set(left_arity, left), Code::Set(right_arity, right)) if left_arity == right_arity || left_arity.is_none() || right_arity.is_none() => {
                Box::new(move |frame| Ok((left(frame)? == right(frame)?) as i32))
            }
            (Code::Function(left_domain, left_range, left), Code::Function(right_domain, right_range, right))
                if Rc::ptr_eq(&left_domain, &right_domain) && left_range == right_range =>
            {
                Box::new(move |frame| Ok((left(frame)? == right(frame)?) as i32))
            }
            (Code::Scalar(scalar, left), Code::Value(right)) => Box::new(move |frame| {
                let left = left(frame)?;
                Ok((left == read_scalar(frame.strings, scalar, &right(frame)?)?) as i32)
            }),
            (Code::Value(left), Code::Scalar(scalar, right)) => Box::new(move |frame| {
                let left = read_scalar(frame.strings, scalar, &left(frame)?)?;
                Ok((left == right(frame)?) as i32)
            }),
            (left, right) if matches!(left, Code::Value(_)) || matches!(right, Code::Value(_)) => {
                let left = to_value(left)?;
                let right = to_value(right)?;
                Box::new(move |frame| {
                    let left = left(frame)?;
                    let right = right(frame)?;
                    is_equal_like_tlc(&left, &right).map(|is_equal| is_equal as i32).map_err(|_| Deopt)
                })
            }
            _ => return None,
        })
    }

    fn compile_membership(&mut self, element: &'static Node, set: &'static Node, scope: &mut Scope, body: &Rc<Body>) -> Option<Compiled<i32>> {
        let element_node = element;
        if let Some(Value::Lazy(lazy)) = self.get_closed_value(set) {
            if let LazyKind::FunctionSet(domain_set, range_set) = &lazy.kind {
                let element_code = self.compile(element, scope, body, None)?;
                if matches!(element_code, Code::Function(..)) {
                    return self.compile_function_membership(element_code, domain_set, range_set);
                }
            }
        }
        if let (NodeKind::FunctionSet(nodes), Some(Code::Function(domain, range, items))) = (&get_unhoisted(set).kind, self.compile(element, scope, body, None)) {
            let (domain_arity, domain_set) = self.compile_set(&nodes[0], scope, body)?;
            let (range_arity, range_set) = self.compile_set(&nodes[1], scope, body)?;
            let range_element = get_scalar_element(range)?;
            if domain_arity.is_some_and(|known| known != domain.arity) || range_arity.is_some_and(|known| known != range_element) {
                return None;
            }
            return Some(Box::new(move |frame| {
                let items = items(frame)?;
                let keys = domain_set(frame)?;
                let members = range_set(frame)?;
                if *keys != domain.tuples {
                    return Ok(0);
                }
                Ok(items.iter().all(|item| members.binary_search(&[*item, 0, 0, 0]).is_ok()) as i32)
            }));
        }
        if let NodeKind::FunctionApplication { .. } | NodeKind::FieldAccess { .. } = element.kind {
            if let Some(path) = self.compile_path(element, scope, body) {
                let set_node = set;
                return match self.compile(set_node, scope, body, None)? {
                    Code::Set(Some(arity), set) if let Some(scalar) = get_element_scalar(arity) => Some(Box::new(move |frame| {
                        let value = path.read(frame)?;
                        let id = read_scalar(frame.strings, scalar, value)?;
                        Ok(set(frame)?.binary_search(&[id, 0, 0, 0]).is_ok() as i32)
                    })),
                    set_code => {
                        let set = match self.compile_state_value(set_node) {
                            Some(set) => set,
                            None => self.into_value(set_node, set_code)?,
                        };
                        Some(Box::new(move |frame| {
                            let element = path.read(frame)?;
                            is_member(element, &set(frame)?)
                        }))
                    }
                };
            }
        }
        let element_code = match self.compile(element, scope, body, None)? {
            Code::Set(arity, element) => {
                if let Some(member) = self.compile_subset_membership(arity, element, set) {
                    return Some(member);
                }
                self.compile(element_node, scope, body, None)?
            }
            code => code,
        };
        if matches!(element_code, Code::Tuple(..)) || matches!(element_code, Code::Scalar(scalar, _) if scalar != Scalar::Mask) {
            let (arity, element) = element_code.into_element()?;
            return match self.compile(set, scope, body, None)? {
                Code::Scalar(Scalar::Mask, bits) if arity == 0 => Some(Box::new(move |frame| {
                    let element = element(frame)?[0];
                    let bits = bits(frame)?;
                    Ok(((0..MASK_LIMIT).contains(&element) && bits & (1 << element) != 0) as i32)
                })),
                Code::Set(set_arity, set) if set_arity.is_none_or(|known| known == arity) => Some(Box::new(move |frame| {
                    let element = element(frame)?;
                    Ok(set(frame)?.binary_search(&element).is_ok() as i32)
                })),
                Code::Value(set) => Some(Box::new(move |frame| {
                    let element = get_element_value(frame.strings, arity, &element(frame)?)?;
                    is_member(&element, &set(frame)?)
                })),
                _ => None,
            };
        }
        let element = self.into_value(element_node, element_code)?;
        let set = self.compile_value(set, scope, body)?;
        Some(Box::new(move |frame| {
            let element = element(frame)?;
            is_member(&element, &set(frame)?)
        }))
    }

    fn compile_subset_membership(&mut self, arity: Option<usize>, element: Compiled<Rc<Vec<Tuple>>>, set: &'static Node) -> Option<Compiled<i32>> {
        let sets = to_small_set(&self.get_closed_value(set)?)?;
        let mut common = arity;
        let mut members = Vec::with_capacity(sets.len());
        for member in sets.iter() {
            if !matches!(member, Value::Set(_) | Value::Interval(..)) {
                return None;
            }
            let (member_arity, tuples) = get_elements(&self.strings, &to_finite_set(member).ok()?)?;
            if common.is_some() && member_arity.is_some() && common != member_arity {
                return None;
            }
            common = common.or(member_arity);
            members.push(normalize(tuples).to_vec());
        }
        members.sort_unstable();
        Some(Box::new(move |frame| {
            let element = element(frame)?;
            Ok(members.binary_search_by(|member| member.as_slice().cmp(element.as_slice())).is_ok() as i32)
        }))
    }

    fn compile_function_membership(&mut self, element: Code, domain_set: &Value, range_set: &Value) -> Option<Compiled<i32>> {
        let Code::Function(domain, range, items) = element else {
            return None;
        };
        if !values_equal(&Value::Set(domain.keys.clone()), domain_set).ok()? {
            return Some(Box::new(|_frame| Ok(0)));
        }
        if let Value::Lazy(lazy) = range_set {
            match (&lazy.kind, range) {
                (LazyKind::Infinite(InfiniteSet::Nat), Scalar::Int) => {
                    return Some(Box::new(move |frame| Ok(items(frame)?.iter().all(|item| *item >= 0) as i32)));
                }
                (LazyKind::Infinite(InfiniteSet::Int), Scalar::Int) => return Some(Box::new(move |frame| items(frame).map(|_items| 1))),
                (LazyKind::Infinite(_), _) => return None,
                _ => {}
            }
        }
        let elements = to_small_set(range_set)?;
        let mut members = Vec::with_capacity(elements.len());
        for element in elements.iter() {
            if get_scalar_kind(element) != Some(range) {
                return None;
            }
            members.push(read_scalar(&self.strings, range, element).ok()?);
        }
        members.sort_unstable();
        Some(Box::new(move |frame| Ok(items(frame)?.iter().all(|item| members.binary_search(item).is_ok()) as i32)))
    }

    fn compile_builtin(&mut self, builtin: Builtin, args: &'static [Node], scope: &mut Scope, body: &Rc<Body>) -> Option<Code> {
        let boolean = |code: Compiled<i32>| Some(Code::Scalar(Scalar::Bool, code));
        let integer = |code: Compiled<i32>| Some(Code::Scalar(Scalar::Int, code));
        match builtin {
            Builtin::Not => {
                let operand = self.compile_bool(&args[0], scope, body)?;
                boolean(Box::new(move |frame| Ok(1 - operand(frame)?)))
            }
            Builtin::And | Builtin::Or | Builtin::Implies => {
                let left = self.compile_bool(&args[0], scope, body)?;
                let right = self.compile_bool(&args[1], scope, body)?;
                boolean(match builtin {
                    Builtin::And => Box::new(move |frame| Ok(if left(frame)? == 0 { 0 } else { right(frame)? })),
                    Builtin::Or => Box::new(move |frame| Ok(if left(frame)? != 0 { 1 } else { right(frame)? })),
                    _ => Box::new(move |frame| Ok(if left(frame)? == 0 { 1 } else { right(frame)? })),
                })
            }
            Builtin::Equivalent => {
                let left = self.compile_bool(&args[0], scope, body)?;
                let right = self.compile_bool(&args[1], scope, body)?;
                boolean(Box::new(move |frame| Ok((left(frame)? == right(frame)?) as i32)))
            }
            Builtin::Equal => boolean(self.compile_equality(&args[0], &args[1], scope, body)?),
            Builtin::NotEqual => {
                let equal = self.compile_equality(&args[0], &args[1], scope, body)?;
                boolean(Box::new(move |frame| Ok(1 - equal(frame)?)))
            }
            Builtin::In => boolean(self.compile_membership(&args[0], &args[1], scope, body)?),
            Builtin::NotIn => {
                let member = self.compile_membership(&args[0], &args[1], scope, body)?;
                boolean(Box::new(move |frame| Ok(1 - member(frame)?)))
            }
            Builtin::Add | Builtin::Subtract | Builtin::Multiply | Builtin::Divide | Builtin::Modulo => {
                let left = self.compile_int(&args[0], scope, body)?;
                let right = self.compile_int(&args[1], scope, body)?;
                integer(match builtin {
                    Builtin::Add => Box::new(move |frame| left(frame)?.checked_add(right(frame)?).ok_or(Deopt)),
                    Builtin::Subtract => Box::new(move |frame| left(frame)?.checked_sub(right(frame)?).ok_or(Deopt)),
                    Builtin::Multiply => Box::new(move |frame| left(frame)?.checked_mul(right(frame)?).ok_or(Deopt)),
                    Builtin::Divide => Box::new(move |frame| {
                        let left = left(frame)? as i64;
                        let right = right(frame)? as i64;
                        if right == 0 {
                            return Err(Deopt);
                        }
                        let quotient = left / right;
                        i32::try_from(if left % right != 0 && (left < 0) != (right < 0) { quotient - 1 } else { quotient }).map_err(|_| Deopt)
                    }),
                    _ => Box::new(move |frame| {
                        let left = left(frame)?;
                        let right = right(frame)?;
                        if right <= 0 {
                            return Err(Deopt);
                        }
                        Ok(left.rem_euclid(right))
                    }),
                })
            }
            Builtin::Power => {
                let left = self.compile_int(&args[0], scope, body)?;
                let right = self.compile_int(&args[1], scope, body)?;
                integer(Box::new(move |frame| {
                    let base = left(frame)?;
                    let exponent = right(frame)?;
                    if exponent < 0 || base == 0 && exponent == 0 {
                        return Err(Deopt);
                    }
                    let mut power: i32 = 1;
                    for _ in 0..exponent {
                        power = power.checked_mul(base).ok_or(Deopt)?;
                    }
                    Ok(power)
                }))
            }
            Builtin::Negate => {
                let operand = self.compile_int(&args[0], scope, body)?;
                integer(Box::new(move |frame| operand(frame)?.checked_neg().ok_or(Deopt)))
            }
            Builtin::Less | Builtin::Greater | Builtin::LessEqual | Builtin::GreaterEqual => {
                let left = self.compile_int(&args[0], scope, body)?;
                let right = self.compile_int(&args[1], scope, body)?;
                boolean(match builtin {
                    Builtin::Less => Box::new(move |frame| Ok((left(frame)? < right(frame)?) as i32)),
                    Builtin::Greater => Box::new(move |frame| Ok((left(frame)? > right(frame)?) as i32)),
                    Builtin::LessEqual => Box::new(move |frame| Ok((left(frame)? <= right(frame)?) as i32)),
                    _ => Box::new(move |frame| Ok((left(frame)? >= right(frame)?) as i32)),
                })
            }
            Builtin::SetMinus | Builtin::Cup | Builtin::Cap => {
                let typed = self.compile_set(&args[0], scope, body).zip(self.compile_set(&args[1], scope, body));
                let Some(((left_arity, left), (right_arity, right))) = typed.filter(|((left, _), (right, _))| left.is_none() || right.is_none() || left == right) else {
                    let left = self.compile_value(&args[0], scope, body)?;
                    let right = self.compile_value(&args[1], scope, body)?;
                    let operator = match builtin {
                        Builtin::Cup => SetOperator::Cup,
                        Builtin::Cap => SetOperator::Cap,
                        _ => SetOperator::Minus,
                    };
                    return Some(Code::Value(Box::new(move |frame| {
                        let left = left(frame)?;
                        apply_set_operator(operator, left, right(frame)?)
                    })));
                };
                let arity = left_arity.or(right_arity);
                Some(Code::Set(
                    arity,
                    match builtin {
                        Builtin::SetMinus | Builtin::Cap => {
                            let is_kept_inside = builtin == Builtin::Cap;
                            Box::new(move |frame| {
                                let left = left(frame)?;
                                let right = right(frame)?;
                                let mut kept = Vec::with_capacity(left.len());
                                for element in left.iter() {
                                    if right.binary_search(element).is_ok() == is_kept_inside {
                                        kept.push(*element);
                                    }
                                }
                                Ok(Rc::new(kept))
                            })
                        }
                        _ => Box::new(move |frame| {
                            let mut elements = left(frame)?.to_vec();
                            elements.extend(right(frame)?.iter().copied());
                            Ok(normalize(elements))
                        }),
                    },
                ))
            }
            Builtin::Interval => {
                let low = self.compile_int(&args[0], scope, body)?;
                let high = self.compile_int(&args[1], scope, body)?;
                Some(Code::Set(
                    Some(0),
                    Box::new(move |frame| {
                        let low = low(frame)?;
                        let high = high(frame)?;
                        if high as i64 - low as i64 >= MAXIMUM_SET as i64 {
                            return Err(Deopt);
                        }
                        Ok(Rc::new((low..=high).map(|number| [number, 0, 0, 0]).collect()))
                    }),
                ))
            }
            Builtin::Cardinality => {
                if let Some((_arity, set)) = self.compile_set(&args[0], scope, body) {
                    return integer(Box::new(move |frame| i32::try_from(set(frame)?.len()).map_err(|_| Deopt)));
                }
                let set = self.compile_value(&args[0], scope, body)?;
                integer(Box::new(move |frame| match set(frame)? {
                    Value::Set(elements) if !elements.iter().any(is_effectful) => i32::try_from(elements.len()).map_err(|_| Deopt),
                    _ => Err(Deopt),
                }))
            }
            Builtin::Len => {
                let sequence = self.compile_value(&args[0], scope, body)?;
                integer(Box::new(move |frame| i32::try_from(get_sequence(&sequence(frame)?)?.len()).map_err(|_| Deopt)))
            }
            Builtin::Append => {
                let sequence = self.compile_value(&args[0], scope, body)?;
                let element = self.compile_value(&args[1], scope, body)?;
                Some(Code::Value(Box::new(move |frame| {
                    let sequence = sequence(frame)?;
                    let element = element(frame)?;
                    let items = get_sequence(&sequence)?;
                    let mut elements = Vec::with_capacity(items.len() + 1);
                    elements.extend_from_slice(items);
                    elements.push(element);
                    Ok(create_tuple(elements))
                })))
            }
            Builtin::Concat => {
                let left = self.compile_value(&args[0], scope, body)?;
                let right = self.compile_value(&args[1], scope, body)?;
                Some(Code::Value(Box::new(move |frame| {
                    let left = left(frame)?;
                    let right = right(frame)?;
                    let (left, right) = (get_sequence(&left)?, get_sequence(&right)?);
                    let mut elements = Vec::with_capacity(left.len() + right.len());
                    elements.extend_from_slice(left);
                    elements.extend_from_slice(right);
                    Ok(create_tuple(elements))
                })))
            }
            Builtin::Head => {
                let sequence = self.compile_value(&args[0], scope, body)?;
                Some(Code::Value(Box::new(move |frame| get_sequence(&sequence(frame)?)?.first().cloned().ok_or(Deopt))))
            }
            Builtin::Tail => {
                let sequence = self.compile_value(&args[0], scope, body)?;
                Some(Code::Value(Box::new(move |frame| {
                    let sequence = sequence(frame)?;
                    let items = get_sequence(&sequence)?;
                    if items.is_empty() {
                        return Err(Deopt);
                    }
                    Ok(create_tuple(items[1..].to_vec()))
                })))
            }
            Builtin::SubSeq => {
                let sequence = self.compile_value(&args[0], scope, body)?;
                let low = self.compile_int(&args[1], scope, body)?;
                let high = self.compile_int(&args[2], scope, body)?;
                Some(Code::Value(Box::new(move |frame| {
                    let sequence = sequence(frame)?;
                    let items = get_sequence(&sequence)?;
                    let low = low(frame)?;
                    let high = high(frame)?;
                    if low > high {
                        return Ok(create_tuple(vec![]));
                    }
                    if low < 1 || low as usize > items.len() || high < 1 || high as usize > items.len() {
                        return Err(Deopt);
                    }
                    Ok(create_tuple(items[low as usize - 1..high as usize].to_vec()))
                })))
            }
            Builtin::Domain if !matches!(get_unhoisted(&args[0]).kind, NodeKind::FunctionConstruction { .. }) => {
                let function = self.compile_value(&args[0], scope, body)?;
                Some(Code::Value(Box::new(move |frame| {
                    let function = function(frame)?;
                    let Value::Function(lambda) = &function else {
                        return Err(Deopt);
                    };
                    if matches!(lambda.class, Some(FunctionClass::Lambda { .. })) {
                        return Err(Deopt);
                    }
                    get_domain(&function).map_err(|_| Deopt)
                })))
            }
            Builtin::Subseteq => {
                let left = self.compile_value(&args[0], scope, body)?;
                let right = self.compile_value(&args[1], scope, body)?;
                boolean(Box::new(move |frame| {
                    let left = left(frame)?;
                    let right = right(frame)?;
                    if !is_set_value(&left) || is_overridden_set(&left) || matches!(left, Value::Lazy(_)) {
                        return Err(Deopt);
                    }
                    for element in to_finite_set(&left).map_err(|_| Deopt)?.iter() {
                        if is_member(element, &right)? == 0 {
                            return Ok(0);
                        }
                    }
                    Ok(1)
                }))
            }
            Builtin::SelectSeq => {
                let NodeKind::Lambda { arity: 1, body: test } = &get_unhoisted(&args[1]).kind else {
                    return None;
                };
                let sequence = self.compile_value(&args[0], scope, body)?;
                let offset = Self::bind_value_pattern(Pattern::Name, scope, body);
                let test = self.compile_bool(test, scope, body);
                Self::unbind_pattern(scope, Pattern::Name);
                let test = test?;
                Some(Code::Value(Box::new(move |frame| {
                    let value = sequence(frame)?;
                    let elements = get_sequence(&value)?;
                    let mut selected = vec![];
                    for element in elements {
                        bind_value(frame, Pattern::Name, offset, element)?;
                        if test(frame)? != 0 {
                            selected.push(element.clone());
                        }
                    }
                    Ok(create_tuple(selected))
                })))
            }
            Builtin::Seq => {
                let set = self.compile_value(&args[0], scope, body)?;
                Some(Code::Value(Box::new(move |frame| Ok(create_lazy(LazyKind::Sequences(set(frame)?))))))
            }
            _ => None,
        }
    }

    fn compile_branches(&mut self, conditions: Vec<Compiled<i32>>, values: Vec<(&'static Node, Code)>, other: Option<(&'static Node, Code)>) -> Option<Code> {
        let mut result = values.first()?.1.get_type();
        let (values, other) = if values.iter().chain(other.iter()).any(|value| value.1.get_type() != result) {
            result = Type::Value;
            let mut converted = Vec::with_capacity(values.len());
            for (node, value) in values {
                converted.push(Code::Value(self.into_value(node, value)?));
            }
            let other = match other {
                Some((node, other)) => Some(Code::Value(self.into_value(node, other)?)),
                None => None,
            };
            (converted, other)
        } else {
            let values = values.into_iter().map(|value| value.1).collect();
            let other = other.map(|other| other.1);
            (values, other)
        };
        macro_rules! select {
            ($variant:ident, $($prefix:expr),*) => {{
                let values: Vec<_> = values.into_iter().map(|value| match value { Code::$variant(.., code) => code, _ => unreachable!() }).collect();
                let other = other.map(|value| match value { Code::$variant(.., code) => code, _ => unreachable!() });
                Code::$variant($($prefix,)* Box::new(move |frame| {
                    for (condition, value) in conditions.iter().zip(&values) {
                        if condition(frame)? != 0 {
                            return value(frame);
                        }
                    }
                    match &other {
                        Some(other) => other(frame),
                        None => Err(Deopt),
                    }
                }))
            }};
        }
        Some(match result {
            Type::Scalar(scalar) => select!(Scalar, scalar),
            Type::Tuple(arity) => select!(Tuple, arity),
            Type::Set(arity) => select!(Set, arity),
            Type::Function(domain, range) => select!(Function, domain, range),
            Type::Value => select!(Value,),
        })
    }

    fn compile(&mut self, node: &'static Node, scope: &mut Scope, body: &Rc<Body>, hint: Option<Type>) -> Option<Code> {
        if !self.inlining.is_empty() {
            self.inlined_count += 1;
        }
        match &node.kind {
            NodeKind::Value(value) | NodeKind::Literal(value) => self.get_constant(value, hint),
            NodeKind::Hoisted { .. } => {
                let value = self.evaluator.evaluate_deferred(true, || self.evaluator.evaluate(node, &None, &EvalState::constant())).ok()?;
                self.get_constant(&value, hint)
            }
            NodeKind::StateHoisted { node: inner, .. } => {
                let code = self.compile(inner, scope, body, hint)?;
                Some(self.memoize(node, code, scope))
            }
            NodeKind::Local(index) => {
                let Some((local_type, offset)) = scope.get(*index).cloned() else {
                    let value = scope.get_env_value(*index)?.clone();
                    return self.get_constant(&value, hint);
                };
                if offset == OPERATOR_SLOT {
                    return None;
                }
                Some(match local_type {
                    Type::Scalar(scalar) => Code::Scalar(
                        scalar,
                        Box::new(move |frame| match read_local(frame, offset) {
                            Slot::Scalar(value) => Ok(*value),
                            _ => Err(Deopt),
                        }),
                    ),
                    Type::Tuple(arity) => Code::Tuple(
                        arity,
                        Box::new(move |frame| match read_local(frame, offset) {
                            Slot::Tuple(value) => Ok(*value),
                            _ => Err(Deopt),
                        }),
                    ),
                    Type::Set(arity) => Code::Set(
                        arity,
                        Box::new(move |frame| match read_local(frame, offset) {
                            Slot::Set(value) => Ok(value.clone()),
                            _ => Err(Deopt),
                        }),
                    ),
                    Type::Function(domain, range) => Code::Function(
                        domain,
                        range,
                        Box::new(move |frame| match read_local(frame, offset) {
                            Slot::Function(value) => Ok(value.clone()),
                            _ => Err(Deopt),
                        }),
                    ),
                    Type::Value => Code::Value(Box::new(move |frame| match read_local(frame, offset) {
                        Slot::Value(value) => Ok(value.clone()),
                        _ => Err(Deopt),
                    })),
                })
            }
            NodeKind::Variable(index) => {
                let index = *index;
                match self.variables.get(index)?.clone()? {
                    Type::Scalar(scalar) => Some(Code::Scalar(scalar, Box::new(move |frame| read_scalar(frame.strings, scalar, &frame.state[index])))),
                    Type::Function(domain, range) => Some(Code::Function(
                        domain,
                        range,
                        Box::new(move |frame| match &frame.state[index] {
                            Value::Function(function) => function.range.iter().map(|item| read_scalar(frame.strings, range, item)).collect(),
                            _ => Err(Deopt),
                        }),
                    )),
                    Type::Value => Some(Code::Value(Box::new(move |frame| Ok(frame.state[index].clone())))),
                    _ => None,
                }
            }
            NodeKind::Definition(id) => {
                let definition = &self.evaluator.definitions[*id];
                if !definition.arities.is_empty() || definition.taint >= Taint::Reading {
                    return None;
                }
                if definition.level == Level::Constant {
                    let value = self.evaluator.evaluate_deferred(true, || self.evaluator.evaluate_definition(*id, &EvalState::constant())).ok()?;
                    return self.get_constant(&value, hint);
                }
                if definition.is_function {
                    let function = self.compile_state_function(*id)?;
                    let slot = function.slot;
                    let callee = function.body.clone();
                    let enter = Self::create_enter(vec![], callee.clone());
                    return Some(Code::Function(
                        function.domain.clone(),
                        function.range,
                        Box::new(move |frame| {
                            if let Some(items) = &frame.functions[slot] {
                                return Ok(items.clone());
                            }
                            let saved = enter.run(frame)?;
                            let Some(Code::Function(_, _, code)) = callee.code.get() else {
                                return Err(Deopt);
                            };
                            let items = code(frame);
                            Self::leave(frame, saved);
                            let items = items?;
                            frame.functions[slot] = Some(items.clone());
                            Ok(items)
                        }),
                    ));
                }
                let is_memoized = definition.level == Level::State && definition.taint == Taint::Pure;
                let code = self.compile(definition.body, &mut Scope::new(), body, hint)?;
                Some(if is_memoized { self.memoize(definition.body, code, scope) } else { code })
            }
            NodeKind::Call { callee: Callee::Definition(id), args, .. } => self.compile_call(*id, args, scope, body, hint),
            NodeKind::Call { callee: Callee::Local(index), args, .. } => self.compile_local_call(*index, args, scope, body, hint),
            NodeKind::Builtin { builtin, args } => self.compile_builtin(*builtin, args, scope, body),
            NodeKind::Prime(inner) => {
                if self.target == Target::Action || self.is_primed {
                    return None;
                }
                Some(wrap_primed(self.compile_primed(inner, scope, body, hint)?))
            }
            NodeKind::Unchanged(inner) => {
                if self.target == Target::Action || self.is_primed {
                    return None;
                }
                Some(Code::Scalar(Scalar::Bool, self.compile_unchanged(inner, scope, body)?))
            }
            NodeKind::Action { is_angle, action, subscript } => {
                if self.target == Target::Action || self.is_primed {
                    return None;
                }
                let action = self.compile_bool(action, scope, body)?;
                let unchanged = self.compile_unchanged(subscript, scope, body)?;
                let is_angle = *is_angle;
                Some(Code::Scalar(
                    Scalar::Bool,
                    Box::new(move |frame| {
                        let is_taken = action(frame)? != 0;
                        if is_taken != is_angle {
                            return Ok(is_taken as i32);
                        }
                        Ok(((unchanged(frame)? != 0) != is_angle) as i32)
                    }),
                ))
            }
            NodeKind::Quantified { is_exists, bounds, body: predicate } if bounds.len() > 1 => {
                let mut sets = Vec::with_capacity(bounds.len());
                let mut arities: Vec<usize> = Vec::with_capacity(bounds.len());
                for bound in bounds.iter() {
                    if let (true, Some(arity)) = (bound.shares_set, arities.last().copied()) {
                        sets.push(None);
                        arities.push(arity);
                        continue;
                    }
                    let Some((Some(arity), set)) = self.compile_set(&bound.set, scope, body) else {
                        return self.compile_value_bounds(*is_exists, bounds, predicate, scope, body);
                    };
                    sets.push(Some(set));
                    arities.push(arity);
                }
                let mut binders = vec![(Pattern::Name, 0, 0); bounds.len()];
                let mut bound_count = 0;
                for position in (0..bounds.len()).rev() {
                    let Some(offset) = Self::bind_pattern(bounds[position].pattern, arities[position], scope, body) else {
                        for unbound in (position + 1..bounds.len()).rev() {
                            Self::unbind_pattern(scope, bounds[unbound].pattern);
                        }
                        return None;
                    };
                    binders[position] = (bounds[position].pattern, arities[position], offset);
                    bound_count += 1;
                }
                let predicate = self.compile_bool(predicate, scope, body);
                for bound in bounds.iter().take(bound_count) {
                    Self::unbind_pattern(scope, bound.pattern);
                }
                let predicate = predicate?;
                let is_exists = *is_exists;
                Some(Code::Scalar(
                    Scalar::Bool,
                    Box::new(move |frame| {
                        let mut values: Vec<Rc<Vec<Tuple>>> = Vec::with_capacity(sets.len());
                        for set in &sets {
                            let value = match set {
                                Some(set) => set(frame)?,
                                None => values.last().cloned().ok_or(Deopt)?,
                            };
                            values.push(value);
                        }
                        let is_stopped = visit_bounds(frame, &values, &binders, binders.len(), &predicate, is_exists)?;
                        Ok((is_stopped == is_exists) as i32)
                    }),
                ))
            }
            NodeKind::Junction { is_and, operands, .. } => {
                let mut compiled = Vec::with_capacity(operands.len());
                for operand in operands.iter() {
                    compiled.push(self.compile_bool(operand, scope, body)?);
                }
                let is_and = *is_and;
                Some(Code::Scalar(
                    Scalar::Bool,
                    Box::new(move |frame| {
                        for operand in &compiled {
                            if (operand(frame)? != 0) != is_and {
                                return Ok(!is_and as i32);
                            }
                        }
                        Ok(is_and as i32)
                    }),
                ))
            }
            NodeKind::If(parts) => {
                let condition = self.compile_bool(&parts[0], scope, body)?;
                let then = self.compile(&parts[1], scope, body, hint.clone());
                let otherwise = match &then {
                    Some(then) => self.compile(&parts[2], scope, body, Some(then.get_type()))?,
                    None => self.compile(&parts[2], scope, body, hint)?,
                };
                let then = match then {
                    Some(then) => then,
                    None => self.compile(&parts[1], scope, body, Some(otherwise.get_type()))?,
                };
                self.compile_branches(vec![condition], vec![(&parts[1], then)], Some((&parts[2], otherwise)))
            }
            NodeKind::Case { arms, other } => {
                let mut conditions = Vec::with_capacity(arms.len());
                let mut values = Vec::with_capacity(arms.len());
                for (condition, value) in arms.iter() {
                    conditions.push(self.compile_bool(condition, scope, body)?);
                    values.push((value, self.compile(value, scope, body, hint.clone())?));
                }
                let other = match other {
                    Some(other) => Some((&**other, self.compile(other, scope, body, hint)?)),
                    None => None,
                };
                self.compile_branches(conditions, values, other)
            }
            NodeKind::Let { definitions, body: inner } => {
                let depth = scope.entries.len();
                let mut bindings = Vec::with_capacity(definitions.len());
                for definition in definitions.iter() {
                    let value = match definition {
                        LetDefinition::Thunk { body: value, is_impure: false } => value,
                        LetDefinition::Operator { arity, body: operator, is_recursive: false, .. } => {
                            scope.operators.push((scope.entries.len(), operator, *arity));
                            scope.entries.push((Type::Value, OPERATOR_SLOT));
                            continue;
                        }
                        _ => {
                            scope.truncate(depth);
                            return None;
                        }
                    };
                    let Some(code) = self.compile(value, scope, body, None) else {
                        scope.truncate(depth);
                        return None;
                    };
                    let offset = body.allocate(1);
                    scope.entries.push((code.get_type(), offset));
                    bindings.push((offset, code.into_slot()));
                }
                let result = self.compile(inner, scope, body, hint);
                scope.truncate(depth);
                let result = result?;
                let bind = move |frame: &mut Frame| -> Run<()> {
                    for (offset, code) in &bindings {
                        let slot = code(frame)?;
                        write_local(frame, *offset, slot);
                    }
                    Ok(())
                };
                Some(match result {
                    Code::Scalar(scalar, code) => Code::Scalar(scalar, Box::new(move |frame| {
                        bind(frame)?;
                        code(frame)
                    })),
                    Code::Tuple(arity, code) => Code::Tuple(arity, Box::new(move |frame| {
                        bind(frame)?;
                        code(frame)
                    })),
                    Code::Set(arity, code) => Code::Set(arity, Box::new(move |frame| {
                        bind(frame)?;
                        code(frame)
                    })),
                    Code::Function(domain, range, code) => Code::Function(domain, range, Box::new(move |frame| {
                        bind(frame)?;
                        code(frame)
                    })),
                    Code::Value(code) => Code::Value(Box::new(move |frame| {
                        bind(frame)?;
                        code(frame)
                    })),
                })
            }
            NodeKind::SetFilter { bound, predicate, is_effectful: false } => {
                let Some((Some(arity), set)) = self.compile_set(&bound.set, scope, body) else {
                    return self.compile_value_filter(bound, predicate, scope, body);
                };
                let offset = Self::bind_pattern(bound.pattern, arity, scope, body)?;
                let predicate = self.compile_bool(predicate, scope, body);
                Self::unbind_pattern(scope, bound.pattern);
                let predicate = predicate?;
                let pattern = bound.pattern;
                Some(Code::Set(
                    Some(arity),
                    Box::new(move |frame| {
                        let elements = set(frame)?;
                        let mut kept = Vec::with_capacity(elements.len());
                        for element in elements.iter() {
                            bind_element(frame, pattern, arity, offset, element);
                            if predicate(frame)? != 0 {
                                kept.push(*element);
                            }
                        }
                        Ok(Rc::new(kept))
                    }),
                ))
            }
            NodeKind::Choose { pattern, set: set_node, body: predicate } => {
                let Some((Some(arity), set)) = self.compile_set(set_node, scope, body) else {
                    return self.compile_value_choose(*pattern, set_node, predicate, scope, body);
                };
                let offset = Self::bind_pattern(*pattern, arity, scope, body)?;
                let predicate = self.compile_bool(predicate, scope, body);
                Self::unbind_pattern(scope, *pattern);
                let predicate = predicate?;
                let pattern = *pattern;
                let choose = move |frame: &mut Frame| -> Run<Tuple> {
                    let elements = set(frame)?;
                    for element in elements.iter() {
                        bind_element(frame, pattern, arity, offset, element);
                        if predicate(frame)? != 0 {
                            return Ok(*element);
                        }
                    }
                    Err(Deopt)
                };
                Some(match get_element_scalar(arity) {
                    Some(scalar) => Code::Scalar(scalar, Box::new(move |frame| Ok(choose(frame)?[0]))),
                    None => Code::Tuple(arity, Box::new(choose)),
                })
            }
            NodeKind::Quantified { is_exists, bounds, body: predicate } if bounds.len() == 1 => {
                let Some((Some(arity), set)) = self.compile_set(&bounds[0].set, scope, body) else {
                    return self.compile_value_quantifier(*is_exists, &bounds[0], predicate, scope, body);
                };
                let offset = Self::bind_pattern(bounds[0].pattern, arity, scope, body)?;
                let predicate = self.compile_bool(predicate, scope, body);
                Self::unbind_pattern(scope, bounds[0].pattern);
                let predicate = predicate?;
                let pattern = bounds[0].pattern;
                let is_exists = *is_exists;
                Some(Code::Scalar(
                    Scalar::Bool,
                    Box::new(move |frame| {
                        let elements = set(frame)?;
                        for element in elements.iter() {
                            bind_element(frame, pattern, arity, offset, element);
                            if (predicate(frame)? != 0) == is_exists {
                                return Ok(is_exists as i32);
                            }
                        }
                        Ok(!is_exists as i32)
                    }),
                ))
            }
            NodeKind::SetFilter { bound, predicate, .. } => {
                let Some((Some(arity), set)) = self.compile_set(&bound.set, scope, body) else {
                    return self.compile_value_filter(bound, predicate, scope, body);
                };
                let offset = Self::bind_pattern(bound.pattern, arity, scope, body)?;
                let predicate = self.compile_bool(predicate, scope, body);
                Self::unbind_pattern(scope, bound.pattern);
                let predicate = predicate?;
                let pattern = bound.pattern;
                Some(Code::Set(
                    Some(arity),
                    Box::new(move |frame| {
                        let elements = set(frame)?;
                        let mut items = Vec::with_capacity(elements.len());
                        for element in elements.iter() {
                            bind_element(frame, pattern, arity, offset, element);
                            if predicate(frame)? != 0 {
                                items.push(*element);
                            }
                        }
                        Ok(Rc::new(items))
                    }),
                ))
            }
            NodeKind::SetEnumeration(elements) => {
                let mut compiled = Vec::with_capacity(elements.len());
                let mut arity = None;
                for element in elements.iter() {
                    let typed = self.compile(element, scope, body, None).and_then(Code::into_element);
                    let Some((element_arity, code)) = typed.filter(|(element_arity, _)| arity.is_none_or(|known| known == *element_arity)) else {
                        let mut values = Vec::with_capacity(elements.len());
                        for element in elements.iter() {
                            values.push(self.compile_value(element, scope, body)?);
                        }
                        return Some(Code::Value(Box::new(move |frame| {
                            let mut items = Vec::with_capacity(values.len());
                            for value in &values {
                                let item = value(frame)?;
                                if matches!(item, Value::Lazy(_)) {
                                    return Err(Deopt);
                                }
                                items.push(item);
                            }
                            create_enumerated_set(items).map_err(|_| Deopt)
                        })));
                    };
                    arity = Some(element_arity);
                    compiled.push(code);
                }
                Some(Code::Set(
                    arity,
                    Box::new(move |frame| {
                        let mut items = Vec::with_capacity(compiled.len());
                        for element in &compiled {
                            items.push(element(frame)?);
                        }
                        Ok(normalize(items))
                    }),
                ))
            }
            NodeKind::SetMap { bounds, mapped: mapped_node } if bounds.len() == 1 => {
                let Some((Some(arity), set)) = self.compile_set(&bounds[0].set, scope, body) else {
                    return self.compile_value_map(&bounds[0], mapped_node, scope, body);
                };
                let offset = Self::bind_pattern(bounds[0].pattern, arity, scope, body)?;
                let mapped = self.compile(mapped_node, scope, body, None);
                Self::unbind_pattern(scope, bounds[0].pattern);
                let Some((mapped_arity, mapped)) = mapped.and_then(Code::into_element) else {
                    return self.compile_value_map(&bounds[0], mapped_node, scope, body);
                };
                let pattern = bounds[0].pattern;
                Some(Code::Set(
                    Some(mapped_arity),
                    Box::new(move |frame| {
                        let elements = set(frame)?;
                        let mut items = Vec::with_capacity(elements.len());
                        for element in elements.iter() {
                            bind_element(frame, pattern, arity, offset, element);
                            items.push(mapped(frame)?);
                        }
                        Ok(normalize(items))
                    }),
                ))
            }
            NodeKind::Tuple(elements) => {
                let mut compiled = Vec::with_capacity(elements.len());
                if !elements.is_empty() && elements.len() <= MAXIMUM_ARITY {
                    for element in elements.iter() {
                        let Some(Code::Scalar(Scalar::Int, code)) = self.compile(element, scope, body, Some(Type::Scalar(Scalar::Int))) else {
                            break;
                        };
                        compiled.push(code);
                    }
                }
                if compiled.len() != elements.len() || elements.is_empty() {
                    let mut values = Vec::with_capacity(elements.len());
                    for element in elements.iter() {
                        values.push(self.compile_value(element, scope, body)?);
                    }
                    return Some(Code::Value(Box::new(move |frame| {
                        let mut items = Vec::with_capacity(values.len());
                        for value in &values {
                            items.push(value(frame)?);
                        }
                        Ok(create_tuple(items))
                    })));
                }
                Some(Code::Tuple(
                    compiled.len(),
                    Box::new(move |frame| {
                        let mut tuple = [0; MAXIMUM_ARITY];
                        for (index, element) in compiled.iter().enumerate() {
                            tuple[index] = element(frame)?;
                        }
                        Ok(tuple)
                    }),
                ))
            }
            NodeKind::FunctionConstruction { bounds, body: inner, is_recursive: false } if bounds.len() == 1 => {
                let Some(set) = self.get_closed_value(&bounds[0].set) else {
                    return self.compile_value_function(&bounds[0], None, inner, scope, body);
                };
                let keys = Rc::new(to_finite_set(&set).ok()?.to_vec());
                let Some(domain) = self.get_domain(&keys) else {
                    return self.compile_value_function(&bounds[0], Some(&set), inner, scope, body);
                };
                let Some(offset) = Self::bind_pattern(bounds[0].pattern, domain.arity, scope, body) else {
                    return self.compile_value_function(&bounds[0], Some(&set), inner, scope, body);
                };
                let code = self.compile(inner, scope, body, None);
                Self::unbind_pattern(scope, bounds[0].pattern);
                let pattern = bounds[0].pattern;
                let (range, code) = match code {
                    Some(Code::Scalar(range, code)) => (range, code),
                    Some(code) => {
                        let value = self.into_value(inner, code)?;
                        let order = self.evaluator.get_quantifier_elements(&set).ok()?;
                        if order.len() != keys.len() || order.iter().zip(keys.iter()).any(|(left, right)| !values_equal(left, right).unwrap_or(false)) {
                            return None;
                        }
                        let class = get_unary_function_class(&set, false);
                        return Some(Code::Value(Box::new(move |frame| {
                            let mut range = Vec::with_capacity(domain.tuples.len());
                            for element in &domain.tuples {
                                bind_element(frame, pattern, domain.arity, offset, element);
                                range.push(value(frame)?);
                            }
                            Ok(Value::Function(Rc::new(FunctionValue { domain: order.clone(), range, class, is_written: false })))
                        })));
                    }
                    None => return self.compile_value_function(&bounds[0], Some(&set), inner, scope, body),
                };
                let element_domain = domain.clone();
                Some(Code::Function(
                    domain,
                    range,
                    Box::new(move |frame| {
                        let mut items = Vec::with_capacity(element_domain.tuples.len());
                        for element in &element_domain.tuples {
                            bind_element(frame, pattern, element_domain.arity, offset, element);
                            items.push(code(frame)?);
                        }
                        Ok(Rc::from(items))
                    }),
                ))
            }
            NodeKind::FunctionApplication { function, argument } => match self.compile_path(node, scope, body) {
                Some(path) => Some(path.into_code(hint)),
                None => self.compile_application(function, argument, scope, body),
            },
            NodeKind::RecordSet { names, values } => {
                let mut compiled = Vec::with_capacity(values.len());
                for value in values.iter() {
                    compiled.push(self.compile_value(value, scope, body)?);
                }
                Some(Code::Value(Box::new(move |frame| {
                    let mut sets = Vec::with_capacity(compiled.len());
                    for value in &compiled {
                        sets.push(value(frame)?);
                    }
                    Ok(create_lazy(LazyKind::RecordSet(names.to_vec(), sets)))
                })))
            }
            NodeKind::FunctionSet(nodes) => {
                let domain = self.compile_value(&nodes[0], scope, body)?;
                let range = self.compile_value(&nodes[1], scope, body)?;
                Some(Code::Value(Box::new(move |frame| {
                    let domain = domain(frame)?;
                    Ok(create_lazy(LazyKind::FunctionSet(domain, range(frame)?)))
                })))
            }
            NodeKind::FieldAccess { .. } if let Some(path) = self.compile_path(node, scope, body) => Some(path.into_code(hint)),
            NodeKind::FieldAccess { record, field } => match self.compile(record, scope, body, None)? {
                Code::Value(record) => {
                    let field = field.clone();
                    Some(Code::Value(Box::new(move |frame| apply_function_ref(&record(frame)?, &field).cloned().map_err(|_| Deopt))))
                }
                Code::Function(domain, range, items) => {
                    let (arity, key) = get_element(&self.strings, field)?;
                    if arity != domain.arity {
                        return None;
                    }
                    let position = domain.index_of(&key).ok()?;
                    Some(Code::Scalar(range, Box::new(move |frame| items(frame)?.get(position).copied().ok_or(Deopt))))
                }
                _ => None,
            },
            NodeKind::Record { domain, order, values, is_written } => {
                let mut compiled = Vec::with_capacity(values.len());
                for value in values.iter() {
                    compiled.push(self.compile_value(value, scope, body)?);
                }
                let is_written = *is_written;
                Some(Code::Value(Box::new(move |frame| {
                    let mut items = Vec::with_capacity(compiled.len());
                    for value in &compiled {
                        items.push(value(frame)?);
                    }
                    let range = order.iter().map(|index| items[*index].clone()).collect();
                    Ok(Value::Function(Rc::new(FunctionValue { domain: domain.clone(), range, class: Some(FunctionClass::Record), is_written })))
                })))
            }
            NodeKind::Except { function, updates } => {
                let base = match self.compile(function, scope, body, None)? {
                    Code::Function(domain, range, base) => (domain, range, base),
                    code => return self.compile_value_except(to_value(code)?, updates, scope, body),
                };
                let (domain, range, base) = base;
                let Some(compiled) = self.compile_updates(&domain, range, updates, scope, body) else {
                    let base = self.compile_state_value(function)?;
                    return self.compile_value_except(base, updates, scope, body);
                };
                let element_domain = domain.clone();
                Some(Code::Function(
                    domain,
                    range,
                    Box::new(move |frame| {
                        let mut items = base(frame)?.to_vec();
                        for (key, offset, value) in &compiled {
                            let position = key.find(frame, &element_domain)?;
                            write_local(frame, *offset, Slot::Scalar(items[position]));
                            items[position] = value(frame)?;
                        }
                        Ok(Rc::from(items))
                    }),
                ))
            }
            _ => None,
        }
    }
}

fn get_unhoisted(node: &'static Node) -> &'static Node {
    match &node.kind {
        NodeKind::Hoisted { node: inner, .. } | NodeKind::StateHoisted { node: inner, .. } => get_unhoisted(inner),
        _ => node,
    }
}

fn is_guard_definition(evaluator: &Evaluator, id: DefinitionId) -> bool {
    let definition = &evaluator.definitions[id];
    definition.is_function || definition.level == Level::Constant || matches!(definition.body.kind, NodeKind::Literal(_))
}

fn is_boolean_conjunct(evaluator: &Evaluator, node: &'static Node, visited: &mut Vec<DefinitionId>) -> bool {
    match &node.kind {
        NodeKind::Hoisted { node: inner, .. } | NodeKind::StateHoisted { node: inner, .. } => is_boolean_conjunct(evaluator, inner, visited),
        NodeKind::Junction { is_and: true, operands, .. } => operands.iter().all(|operand| is_boolean_conjunct(evaluator, operand, visited)),
        NodeKind::If(nodes) => is_boolean_conjunct(evaluator, &nodes[1], visited) && is_boolean_conjunct(evaluator, &nodes[2], visited),
        NodeKind::Case { arms, other } => {
            arms.iter().all(|arm| is_boolean_conjunct(evaluator, &arm.1, visited))
                && other.as_ref().is_none_or(|other| is_boolean_conjunct(evaluator, other, visited))
        }
        NodeKind::Let { body, .. } => is_boolean_conjunct(evaluator, body, visited),
        NodeKind::Builtin { builtin: Builtin::Implies, args } => is_boolean_conjunct(evaluator, &args[1], visited),
        NodeKind::Definition(id) if is_guard_definition(evaluator, *id) => true,
        NodeKind::Definition(id) | NodeKind::Call { callee: Callee::Definition(id), .. } => {
            let body = evaluator.definitions[*id].body;
            if matches!(body.kind, NodeKind::Literal(_)) {
                return true;
            }
            if visited.contains(id) {
                return false;
            }
            visited.push(*id);
            let is_boolean = is_boolean_conjunct(evaluator, body, visited);
            visited.pop();
            is_boolean
        }
        NodeKind::FunctionApplication { function, .. } => is_variable_rooted(function),
        NodeKind::Builtin { builtin: Builtin::Equal | Builtin::In | Builtin::Subseteq, args } => {
            node.level != Level::Action && !matches!(get_unhoisted(&args[0]).kind, NodeKind::Let { .. } | NodeKind::Local(_))
        }
        NodeKind::Junction { .. }
        | NodeKind::Quantified { .. }
        | NodeKind::Unchanged(_)
        | NodeKind::Action { .. }
        | NodeKind::Composition(_)
        | NodeKind::Local(_)
        | NodeKind::Call { .. }
        | NodeKind::Builtin { builtin: Builtin::And | Builtin::Or, .. } => false,
        _ => node.level != Level::Action,
    }
}

fn is_variable_rooted(node: &'static Node) -> bool {
    match &get_unhoisted(node).kind {
        NodeKind::Variable(_) => true,
        NodeKind::FieldAccess { record, .. } => is_variable_rooted(record),
        NodeKind::FunctionApplication { function, .. } => is_variable_rooted(function),
        _ => false,
    }
}

fn emit(frame: &mut Frame, found: &mut Vec<Rc<[Value]>>) -> Run<()> {
    found.push(frame.next.iter().cloned().collect());
    Ok(())
}

// TLC's Tool#enabled stops at the first successor, past those that leave the subscript of <<A>>_v unchanged.
fn emit_enabled(frame: &mut Frame, found: &mut Vec<Rc<[Value]>>, variables: Option<&[usize]>) -> Run<()> {
    if let Some(variables) = variables {
        let mut is_changed = false;
        for variable in variables {
            if !values_equal(&frame.next[*variable], &frame.state[*variable]).map_err(|_| Deopt)? {
                is_changed = true;
                break;
            }
        }
        if !is_changed {
            return Ok(());
        }
    }
    found.push(Rc::from([]));
    Err(Deopt)
}

impl<'e> Compiler<'e> {
    fn compile_next(&mut self, rest: &[Item], assigned: &[bool], top: &Rc<Body>) -> Option<StepCode> {
        let is_complete = assigned.iter().all(|is_assigned| *is_assigned);
        let Some((first, others)) = rest.split_first() else {
            if !is_complete {
                return Some(Box::new(|_frame, _found| Err(Deopt)));
            }
            return Some(self.create_emit());
        };
        // TLC's getNextStates0 evaluates the rest of an action as plain booleans once every variable is assigned, with warnings on.
        if is_complete && self.evaluator.printer.is_warning_enabled {
            let mut guards = Vec::with_capacity(rest.len());
            for item in rest {
                if item.node.level == Level::Action {
                    return None;
                }
                guards.push(self.compile_bool(item.node, &mut item.scope.clone(), top)?);
            }
            let emit = self.create_emit();
            return Some(Box::new(move |frame, found| {
                for guard in &guards {
                    if guard(frame)? == 0 {
                        return Ok(());
                    }
                }
                emit(frame, found)
            }));
        }
        self.compile_item(first, others, assigned, top)
    }

    fn create_emit(&self) -> StepCode {
        match &self.emitted {
            Emitted::Successor => Box::new(emit),
            Emitted::Enabled(variables) => {
                let variables = variables.clone();
                Box::new(move |frame, found| emit_enabled(frame, found, variables.as_deref()))
            }
        }
    }

    fn compile_guard_step(&mut self, item: &Item, rest: &[Item], assigned: &[bool], top: &Rc<Body>) -> Option<StepCode> {
        if item.node.level == Level::Action {
            return None;
        }
        let guard = self.compile_bool(item.node, &mut item.scope.clone(), top)?;
        let next = self.compile_next(rest, assigned, top)?;
        Some(Box::new(move |frame, found| if guard(frame)? != 0 { next(frame, found) } else { Ok(()) }))
    }

    fn compile_item(&mut self, item: &Item, rest: &[Item], assigned: &[bool], top: &Rc<Body>) -> Option<StepCode> {
        self.step_count += 1;
        if self.step_count > MAXIMUM_STEPS {
            return None;
        }
        let evaluator = self.evaluator;
        match &item.node.kind {
            NodeKind::Hoisted { node: inner, .. } | NodeKind::StateHoisted { node: inner, .. } => self.compile_item(&item.with_node(inner), rest, assigned, top),
            NodeKind::Junction { is_and: true, operands, .. } => {
                let mut continuation = Vec::with_capacity(operands.len() - 1 + rest.len());
                continuation.extend(operands[1..].iter().map(|operand| item.with_node(operand)));
                continuation.extend(rest.iter().cloned());
                self.compile_item(&item.with_node(&operands[0]), &continuation, assigned, top)
            }
            NodeKind::Junction { is_and: false, operands, .. } => {
                let mut branches = Vec::with_capacity(operands.len());
                for operand in operands.iter() {
                    branches.push(self.compile_item(&item.with_node(operand), rest, assigned, top)?);
                }
                Some(Box::new(move |frame, found| {
                    for branch in &branches {
                        branch(frame, found)?;
                    }
                    Ok(())
                }))
            }
            NodeKind::Quantified { is_exists: true, bounds, body } if bounds.len() == 1 => {
                let mut scope = item.scope.clone();
                let Some((Some(arity), set)) = self.compile_set(&bounds[0].set, &mut scope, top) else {
                    let set = self.compile_value_set(&bounds[0].set, &mut scope, top)?;
                    let offset = Self::bind_value_pattern(bounds[0].pattern, &mut scope, top);
                    let body = self.compile_item(&Item { node: body, scope, inlining: item.inlining.clone() }, rest, assigned, top)?;
                    let pattern = bounds[0].pattern;
                    return Some(Box::new(move |frame, found| {
                        let elements = set(frame)?;
                        for element in elements.iter() {
                            bind_value(frame, pattern, offset, element)?;
                            body(frame, found)?;
                        }
                        Ok(())
                    }));
                };
                let offset = Self::bind_pattern(bounds[0].pattern, arity, &mut scope, top)?;
                let body = self.compile_item(&Item { node: body, scope, inlining: item.inlining.clone() }, rest, assigned, top)?;
                let pattern = bounds[0].pattern;
                Some(Box::new(move |frame, found| {
                    let elements = set(frame)?;
                    for element in elements.iter() {
                        bind_element(frame, pattern, arity, offset, element);
                        body(frame, found)?;
                    }
                    Ok(())
                }))
            }
            NodeKind::Quantified { is_exists: true, bounds, body } => {
                let mut scope = item.scope.clone();
                let mut sets = Vec::with_capacity(bounds.len());
                let mut arities: Vec<usize> = Vec::with_capacity(bounds.len());
                for bound in bounds.iter() {
                    if let (true, Some(arity)) = (bound.shares_set, arities.last().copied()) {
                        sets.push(None);
                        arities.push(arity);
                        continue;
                    }
                    let Some((Some(arity), set)) = self.compile_set(&bound.set, &mut scope, top) else {
                        break;
                    };
                    sets.push(Some(set));
                    arities.push(arity);
                }
                if sets.len() == bounds.len() {
                    let mut binders = vec![(Pattern::Name, 0, 0); bounds.len()];
                    for position in (0..bounds.len()).rev() {
                        binders[position] = (bounds[position].pattern, arities[position], Self::bind_pattern(bounds[position].pattern, arities[position], &mut scope, top)?);
                    }
                    let body = self.compile_item(&Item { node: body, scope, inlining: item.inlining.clone() }, rest, assigned, top)?;
                    return Some(Box::new(move |frame, found| {
                        let mut values: Vec<Rc<Vec<Tuple>>> = Vec::with_capacity(sets.len());
                        for set in &sets {
                            let value = match set {
                                Some(set) => set(frame)?,
                                None => values.last().cloned().ok_or(Deopt)?,
                            };
                            values.push(value);
                        }
                        visit_step_bounds(frame, found, &values, &binders, binders.len(), &body)
                    }));
                }
                let mut scope = item.scope.clone();
                let mut sets = Vec::with_capacity(bounds.len());
                for (position, bound) in bounds.iter().enumerate() {
                    sets.push(if bound.shares_set && position > 0 { None } else { Some(self.compile_value_set(&bound.set, &mut scope, top)?) });
                }
                let mut binders = vec![(Pattern::Name, 0); bounds.len()];
                for position in (0..bounds.len()).rev() {
                    binders[position] = (bounds[position].pattern, Self::bind_value_pattern(bounds[position].pattern, &mut scope, top));
                }
                let body = self.compile_item(&Item { node: body, scope, inlining: item.inlining.clone() }, rest, assigned, top)?;
                Some(Box::new(move |frame, found| {
                    let mut values: Vec<Rc<Vec<Value>>> = Vec::with_capacity(sets.len());
                    for set in &sets {
                        let value = match set {
                            Some(set) => set(frame)?,
                            None => values.last().cloned().ok_or(Deopt)?,
                        };
                        values.push(value);
                    }
                    visit_step_value_bounds(frame, found, &values, &binders, binders.len(), &body)
                }))
            }
            NodeKind::Quantified { is_exists: false, bounds, body } if bounds.len() > 1 && is_boolean_conjunct(evaluator, body, &mut vec![]) => {
                let mut scope = item.scope.clone();
                let mut sets = Vec::with_capacity(bounds.len());
                let mut arities: Vec<usize> = Vec::with_capacity(bounds.len());
                for bound in bounds.iter() {
                    if let (true, Some(arity)) = (bound.shares_set, arities.last().copied()) {
                        sets.push(None);
                        arities.push(arity);
                        continue;
                    }
                    let (Some(arity), set) = self.compile_set(&bound.set, &mut scope, top)? else {
                        return None;
                    };
                    sets.push(Some(set));
                    arities.push(arity);
                }
                let mut binders = vec![(Pattern::Name, 0, 0); bounds.len()];
                for position in (0..bounds.len()).rev() {
                    binders[position] = (bounds[position].pattern, arities[position], Self::bind_pattern(bounds[position].pattern, arities[position], &mut scope, top)?);
                }
                let predicate = self.compile_bool(body, &mut scope, top)?;
                let next = self.compile_next(rest, assigned, top)?;
                Some(Box::new(move |frame, found| {
                    let mut values: Vec<Rc<Vec<Tuple>>> = Vec::with_capacity(sets.len());
                    for set in &sets {
                        let value = match set {
                            Some(set) => set(frame)?,
                            None => values.last().cloned().ok_or(Deopt)?,
                        };
                        values.push(value);
                    }
                    if values.iter().all(|set| !set.is_empty()) {
                        for (position, set) in values.iter().enumerate() {
                            let (pattern, arity, offset) = binders[position];
                            bind_element(frame, pattern, arity, offset, &set[0]);
                        }
                        if predicate(frame)? == 0 || !check_reverse_bounds(frame, &values, &binders, binders.len(), true, &predicate)? {
                            return Ok(());
                        }
                    }
                    next(frame, found)
                }))
            }
            NodeKind::Quantified { is_exists: false, bounds, body } if bounds.len() == 1 && is_boolean_conjunct(evaluator, body, &mut vec![]) => {
                let mut scope = item.scope.clone();
                let Some((Some(arity), set)) = self.compile_set(&bounds[0].set, &mut scope, top) else {
                    let set = self.compile_value_set(&bounds[0].set, &mut scope, top)?;
                    let offset = Self::bind_value_pattern(bounds[0].pattern, &mut scope, top);
                    let predicate = self.compile_bool(body, &mut scope, top)?;
                    let next = self.compile_next(rest, assigned, top)?;
                    let pattern = bounds[0].pattern;
                    return Some(Box::new(move |frame, found| {
                        let elements = set(frame)?;
                        if let Some((first, others)) = elements.split_first() {
                            bind_value(frame, pattern, offset, first)?;
                            if predicate(frame)? == 0 {
                                return Ok(());
                            }
                            for element in others.iter().rev() {
                                bind_value(frame, pattern, offset, element)?;
                                if predicate(frame)? == 0 {
                                    return Ok(());
                                }
                            }
                        }
                        next(frame, found)
                    }));
                };
                let offset = Self::bind_pattern(bounds[0].pattern, arity, &mut scope, top)?;
                let predicate = self.compile_bool(body, &mut scope, top)?;
                let next = self.compile_next(rest, assigned, top)?;
                let pattern = bounds[0].pattern;
                Some(Box::new(move |frame, found| {
                    let elements = set(frame)?;
                    // TLC's getNextStates checks the first \A instance, then conses the rest, so it checks them in reverse.
                    if let Some((first, others)) = elements.split_first() {
                        bind_element(frame, pattern, arity, offset, first);
                        if predicate(frame)? == 0 {
                            return Ok(());
                        }
                        for element in others.iter().rev() {
                            bind_element(frame, pattern, arity, offset, element);
                            if predicate(frame)? == 0 {
                                return Ok(());
                            }
                        }
                    }
                    next(frame, found)
                }))
            }
            NodeKind::If(nodes) => {
                let condition = self.compile_bool(&nodes[0], &mut item.scope.clone(), top)?;
                let consequent = self.compile_item(&item.with_node(&nodes[1]), rest, assigned, top)?;
                let alternative = self.compile_item(&item.with_node(&nodes[2]), rest, assigned, top)?;
                Some(Box::new(move |frame, found| if condition(frame)? != 0 { consequent(frame, found) } else { alternative(frame, found) }))
            }
            NodeKind::Case { arms, other } => {
                let mut conditions = Vec::with_capacity(arms.len());
                let mut bodies = Vec::with_capacity(arms.len());
                for arm in arms.iter() {
                    conditions.push(self.compile_bool(&arm.0, &mut item.scope.clone(), top)?);
                    bodies.push(self.compile_item(&item.with_node(&arm.1), rest, assigned, top)?);
                }
                let other = match other {
                    Some(other) => Some(self.compile_item(&item.with_node(other), rest, assigned, top)?),
                    None => None,
                };
                Some(Box::new(move |frame, found| {
                    for (condition, body) in conditions.iter().zip(&bodies) {
                        if condition(frame)? != 0 {
                            return body(frame, found);
                        }
                    }
                    match &other {
                        Some(other) => other(frame, found),
                        None => Err(Deopt),
                    }
                }))
            }
            NodeKind::Let { definitions, body } => {
                let mut scope = item.scope.clone();
                let mut bindings = Vec::with_capacity(definitions.len());
                for definition in definitions.iter() {
                    let value = match definition {
                        LetDefinition::Thunk { body: value, is_impure: false } => value,
                        LetDefinition::Operator { arity, body: operator, is_recursive: false, .. } => {
                            scope.operators.push((scope.entries.len(), operator, *arity));
                            scope.entries.push((Type::Value, OPERATOR_SLOT));
                            continue;
                        }
                        _ => return None,
                    };
                    let code = self.compile(value, &mut scope, top, None)?;
                    let offset = top.allocate(1);
                    scope.entries.push((code.get_type(), offset));
                    bindings.push((offset, code.into_slot()));
                }
                let body = self.compile_item(&Item { node: body, scope, inlining: item.inlining.clone() }, rest, assigned, top)?;
                Some(Box::new(move |frame, found| {
                    for (offset, code) in &bindings {
                        let slot = code(frame)?;
                        write_local(frame, *offset, slot);
                    }
                    body(frame, found)
                }))
            }
            NodeKind::Builtin { builtin: Builtin::Implies, args } => {
                let condition = self.compile_bool(&args[0], &mut item.scope.clone(), top)?;
                let right = self.compile_item(&item.with_node(&args[1]), rest, assigned, top)?;
                let next = self.compile_next(rest, assigned, top)?;
                Some(Box::new(move |frame, found| if condition(frame)? != 0 { right(frame, found) } else { next(frame, found) }))
            }
            NodeKind::Definition(id) if is_guard_definition(evaluator, *id) => self.compile_guard_step(item, rest, assigned, top),
            NodeKind::Definition(id) => {
                if item.inlining.contains(id) {
                    return None;
                }
                let mut inlining = item.inlining.clone();
                inlining.push(*id);
                self.compile_item(&Item { node: evaluator.definitions[*id].body, scope: Scope::new(), inlining }, rest, assigned, top)
            }
            NodeKind::Call { callee: Callee::Definition(id), args, .. } => {
                let definition = &evaluator.definitions[*id];
                if matches!(definition.body.kind, NodeKind::Literal(_)) {
                    return self.compile_guard_step(item, rest, assigned, top);
                }
                if item.inlining.contains(id)
                    || definition.taint >= Taint::Reading
                    || definition.arities.iter().any(|arity| *arity != 0)
                    || definition.arities.len() != args.len()
                {
                    return None;
                }
                let mut scope = Scope::new();
                let mut bindings = Vec::with_capacity(args.len());
                for argument in args.iter() {
                    let code = self.compile(argument, &mut item.scope.clone(), top, None)?;
                    let offset = top.allocate(1);
                    scope.entries.push((code.get_type(), offset));
                    bindings.push((offset, code.into_slot()));
                }
                let mut inlining = item.inlining.clone();
                inlining.push(*id);
                let body = self.compile_item(&Item { node: definition.body, scope, inlining }, rest, assigned, top)?;
                Some(Box::new(move |frame, found| {
                    for (offset, code) in &bindings {
                        let slot = code(frame)?;
                        write_local(frame, *offset, slot);
                    }
                    body(frame, found)
                }))
            }
            NodeKind::FunctionApplication { function, .. } if is_variable_rooted(function) => self.compile_guard_step(item, rest, assigned, top),
            NodeKind::Builtin { builtin: Builtin::Equal, args } if evaluator.get_assignable_index(&args[0], false).is_some() => {
                let index = evaluator.get_assignable_index(&args[0], false)?;
                if assigned[index] {
                    return None;
                }
                let mut next_assigned = assigned.to_vec();
                next_assigned[index] = true;
                if let NodeKind::Variable(source) = get_unhoisted(&args[1]).kind {
                    let next = self.compile_next(rest, &next_assigned, top)?;
                    return Some(Box::new(move |frame, found| {
                        frame.next[index] = frame.state[source].clone();
                        next(frame, found)
                    }));
                }
                let variable = self.variables[index].clone()?;
                if let (NodeKind::Except { function, updates }, Type::Function(..)) = (&get_unhoisted(&args[1]).kind, &variable) {
                    let source = match get_unhoisted(function).kind {
                        NodeKind::Variable(source) if Some(&variable) == self.variables[source].as_ref() => Some(source),
                        _ => None,
                    };
                    if let Some(update) = source.and_then(|source| self.compile_variable_except(source, updates, &mut item.scope.clone(), top)) {
                        let next = self.compile_next(rest, &next_assigned, top)?;
                        return Some(Box::new(move |frame, found| {
                            frame.next[index] = update(frame)?;
                            next(frame, found)
                        }));
                    }
                }
                let code = self.compile(&args[1], &mut item.scope.clone(), top, Some(variable.clone()))?;
                if matches!(code, Code::Tuple(..) | Code::Set(..)) || matches!(code, Code::Function(..)) && code.get_type() != variable {
                    let value = self.into_value(&args[1], code)?;
                    let next = self.compile_next(rest, &next_assigned, top)?;
                    return Some(Box::new(move |frame, found| {
                        frame.next[index] = value(frame)?;
                        next(frame, found)
                    }));
                }
                match code {
                    Code::Value(code) => {
                        let next = self.compile_next(rest, &next_assigned, top)?;
                        Some(Box::new(move |frame, found| {
                            frame.next[index] = code(frame)?;
                            next(frame, found)
                        }))
                    }
                    Code::Scalar(scalar, code) => {
                        let next = self.compile_next(rest, &next_assigned, top)?;
                        Some(Box::new(move |frame, found| {
                            let value = code(frame)?;
                            frame.next[index] = get_scalar_value(frame.strings, scalar, value)?;
                            next(frame, found)
                        }))
                    }
                    Code::Function(_, range, code) => {
                        let template = self.get_template(&args[1])?;
                        let next = self.compile_next(rest, &next_assigned, top)?;
                        Some(Box::new(move |frame, found| {
                            let items = code(frame)?;
                            frame.next[index] = template.create_function(frame, range, &items)?;
                            next(frame, found)
                        }))
                    }
                    _ => None,
                }
            }
            NodeKind::Unchanged(inner) => {
                let variables = evaluator.get_subscript_variables(inner)?;
                let mut next_assigned = assigned.to_vec();
                for index in &variables {
                    if next_assigned[*index] {
                        return None;
                    }
                    next_assigned[*index] = true;
                }
                let next = self.compile_next(rest, &next_assigned, top)?;
                Some(Box::new(move |frame, found| {
                    for index in &variables {
                        frame.next[*index] = frame.state[*index].clone();
                    }
                    next(frame, found)
                }))
            }
            NodeKind::Builtin { builtin: Builtin::Equal | Builtin::In | Builtin::Subseteq, args }
                if matches!(get_unhoisted(&args[0]).kind, NodeKind::Local(index) if item.scope.get(index).is_some() || item.scope.get_env_value(index).is_some()) =>
            {
                self.compile_guard_step(item, rest, assigned, top)
            }
            _ if is_boolean_conjunct(evaluator, item.node, &mut vec![]) => self.compile_guard_step(item, rest, assigned, top),
            _ => None,
        }
    }

    fn compile_updates(&mut self, domain: &Domain, range: Scalar, updates: &'static [ExceptUpdate], scope: &mut Scope, body: &Rc<Body>) -> Option<Vec<Update>> {
        let mut compiled = Vec::with_capacity(updates.len());
        for update in updates.iter() {
            let [ExceptStep::Index(key)] = &*update.path else {
                return None;
            };
            let key = self.compile_key(key, domain, scope, body)?;
            let offset = body.allocate(1);
            scope.entries.push((Type::Scalar(range), offset));
            let value = self.compile(&update.value, scope, body, Some(Type::Scalar(range)));
            scope.entries.pop();
            compiled.push((key, offset, get_scalar(value?, range)?));
        }
        Some(compiled)
    }

    fn compile_except_equality(&mut self, target: usize, source: usize, updates: &'static [ExceptUpdate], scope: &mut Scope, body: &Rc<Body>) -> Option<Compiled<i32>> {
        let Some(Type::Function(domain, range)) = self.variables.get(source)?.clone() else {
            return None;
        };
        if self.variables.get(target)?.as_ref() != Some(&Type::Function(domain.clone(), range)) || updates.len() > MAXIMUM_ARITY {
            return None;
        }
        let compiled = self.compile_updates(&domain, range, updates, scope, body)?;
        Some(Box::new(move |frame| {
            let (Value::Function(base), Value::Function(after)) = (&frame.state[source], &frame.primed[target]) else {
                return Err(Deopt);
            };
            let mut positions = [usize::MAX; MAXIMUM_ARITY];
            let mut values = [0; MAXIMUM_ARITY];
            for (slot, (key, offset, value)) in compiled.iter().enumerate() {
                let position = key.find(frame, &domain)?;
                let current = match positions[..slot].iter().rposition(|earlier| *earlier == position) {
                    Some(earlier) => values[earlier],
                    None => read_scalar(frame.strings, range, base.range.get(position).ok_or(Deopt)?)?,
                };
                write_local(frame, *offset, Slot::Scalar(current));
                positions[slot] = position;
                values[slot] = value(frame)?;
            }
            for (position, item) in base.range.iter().enumerate() {
                let next = after.range.get(position).ok_or(Deopt)?;
                let is_equal = match positions[..compiled.len()].iter().rposition(|updated| *updated == position) {
                    Some(slot) => read_scalar(frame.strings, range, next)? == values[slot],
                    None => values_equal(next, item).map_err(|_| Deopt)?,
                };
                if !is_equal {
                    return Ok(0);
                }
            }
            Ok(1)
        }))
    }

    fn compile_variable_except(&mut self, source: usize, updates: &'static [ExceptUpdate], scope: &mut Scope, body: &Rc<Body>) -> Option<Compiled<Value>> {
        let Some(Type::Function(domain, range)) = self.variables.get(source)?.clone() else {
            return None;
        };
        let compiled = self.compile_updates(&domain, range, updates, scope, body)?;
        Some(Box::new(move |frame| {
            let Value::Function(base) = &frame.state[source] else {
                return Err(Deopt);
            };
            let mut items = base.range.clone();
            for (key, offset, value) in &compiled {
                let position = key.find(frame, &domain)?;
                write_local(frame, *offset, Slot::Scalar(read_scalar(frame.strings, range, &items[position])?));
                items[position] = get_scalar_value(frame.strings, range, value(frame)?)?;
            }
            Ok(Value::Function(Rc::new(FunctionValue { domain: base.domain.clone(), range: items, class: base.class, is_written: base.is_written })))
        }))
    }

    fn get_template(&mut self, node: &'static Node) -> Option<Template> {
        match &node.kind {
            NodeKind::StateHoisted { node: inner, .. } => self.get_template(inner),
            NodeKind::Hoisted { .. } => match self.evaluator.evaluate_deferred(true, || self.evaluator.evaluate(node, &None, &EvalState::constant())).ok()? {
                Value::Function(function) => Some(Template::Fixed { domain: function.domain.clone(), class: function.class, is_written: function.is_written }),
                _ => None,
            },
            NodeKind::FunctionConstruction { bounds, is_recursive: false, .. } if bounds.len() == 1 => {
                let set = self.get_closed_value(&bounds[0].set)?;
                let domain = self.evaluator.get_quantifier_elements(&set).ok()?;
                Some(Template::Fixed { domain, class: get_unary_function_class(&set, false), is_written: false })
            }
            NodeKind::Except { function, .. } => match get_unhoisted(function).kind {
                NodeKind::Variable(index) => Some(Template::Variable(index)),
                _ => self.get_template(function),
            },
            NodeKind::Variable(index) => Some(Template::Variable(*index)),
            NodeKind::If(parts) => match (self.get_template(&parts[1])?, self.get_template(&parts[2])?) {
                (Template::Variable(left), Template::Variable(right)) if left == right => Some(Template::Variable(left)),
                _ => None,
            },
            _ => None,
        }
    }
}

impl<'e> Compiler<'e> {
    fn new(evaluator: &'e Evaluator, current: &[Value], widened: &[usize], target: Target) -> Compiler<'e> {
        let mut compiler = Compiler {
            evaluator,
            strings: Rc::new(Strings::default()),
            variables: vec![],
            domains: vec![],
            bodies: HashMap::new(),
            state_functions: HashMap::new(),
            memos: HashMap::new(),
            type_keys: vec![],
            step_count: 0,
            inlining: vec![],
            inlined_count: 0,
            target,
            is_primed: false,
            emitted: Emitted::Successor,
        };
        let mut variables = Vec::with_capacity(current.len());
        for (index, value) in current.iter().enumerate() {
            variables.push(if widened.contains(&index) { Some(Type::Value) } else { compiler.get_value_type(value) });
        }
        compiler.variables = variables;
        compiler
    }

    fn get_variable_domains(&self) -> Vec<(usize, Rc<Domain>)> {
        self.variables
            .iter()
            .enumerate()
            .filter_map(|(index, variable)| match variable {
                Some(Type::Function(domain, _)) => Some((index, domain.clone())),
                _ => None,
            })
            .collect()
    }

    fn get_variable_scalars(&self) -> Vec<Option<Scalar>> {
        self.variables
            .iter()
            .map(|variable| match variable {
                Some(Type::Scalar(scalar)) => Some(*scalar),
                _ => None,
            })
            .collect()
    }

    fn has_unfinished_bodies(&self) -> bool {
        self.bodies.values().any(|callee| callee.code.get().is_none())
    }
}

fn has_domains(values: &[Value], domains: &[(usize, Rc<Domain>)]) -> bool {
    domains.iter().all(|(index, domain)| matches!(&values[*index], Value::Function(function) if domain.is_domain_of(&function.domain)))
}

pub fn compile_action(evaluator: &Evaluator, node: &'static Node, env: &Env, current: &[Value], widened: &[usize]) -> Option<TypedAction> {
    compile_emitting_action(evaluator, node, env, current, widened, Emitted::Successor)
}

fn compile_emitting_action(evaluator: &Evaluator, node: &'static Node, env: &Env, current: &[Value], widened: &[usize], emitted: Emitted) -> Option<TypedAction> {
    let mut compiler = Compiler::new(evaluator, current, widened, Target::Action);
    compiler.emitted = emitted;
    let top = Rc::new(Body { size: Cell::new(0), result: RefCell::new(None), code: OnceCell::new() });
    let item = Item { node, scope: Scope { entries: vec![], env: env.clone(), prime_floor: 0, operators: vec![] }, inlining: vec![] };
    let code = compiler.compile_item(&item, &[], &vec![false; current.len()], &top)?;
    if compiler.has_unfinished_bodies() {
        return None;
    }
    Some(TypedAction {
        code,
        strings: compiler.strings.clone(),
        domains: compiler.get_variable_domains(),
        size: top.size.get(),
        function_count: compiler.state_functions.len(),
        buffers: RefCell::default(),
        scalars: compiler.get_variable_scalars(),
    })
}

impl TypedAction {
    #[inline(never)]
    pub fn run(&self, current: &[Value], found: &mut Vec<Rc<[Value]>>) -> Run<()> {
        if !has_domains(current, &self.domains) {
            return Err(Deopt);
        }
        let mut buffers = self.buffers.borrow_mut();
        let buffers = &mut *buffers;
        if buffers.locals.len() < self.size {
            buffers.locals.resize(self.size, Slot::Scalar(0));
        }
        if self.function_count > 0 {
            buffers.functions.clear();
            buffers.functions.resize(self.function_count, None);
        }
        if buffers.next.len() != current.len() {
            buffers.next.resize(current.len(), Value::Bool(false));
        }
        let mut frame = Frame {
            state: current,
            primed: current,
            strings: &self.strings,
            locals: &mut buffers.locals,
            base: 0,
            top: self.size,
            depth: 0,
            functions: &mut buffers.functions,
            primed_functions: &mut buffers.primed_functions,
            next: &mut buffers.next,
            memo: &mut buffers.memo,
        };
        (self.code)(&mut frame, found)
    }
}

struct TypedPredicate {
    code: Compiled<i32>,
    strings: Rc<Strings>,
    domains: Vec<(usize, Rc<Domain>)>,
    size: usize,
    function_count: usize,
    memo_count: usize,
    buffers: RefCell<PredicateBuffers>,
    scalars: Vec<Option<Scalar>>,
}

#[derive(Default)]
struct PredicateBuffers {
    frame: FrameBuffers,
    memo_state: Vec<Value>,
}

pub struct CheckRunner {
    run: Box<dyn Fn(&[Value], &[Value]) -> Run<bool>>,
    scalars: Vec<Option<Scalar>>,
}

pub fn compile_predicate(evaluator: &Evaluator, node: &'static Node, env: &Env, current: &[Value], widened: &[usize]) -> Option<CheckRunner> {
    let predicate = compile_typed_predicate(evaluator, node, env, current, widened)?;
    let scalars = predicate.scalars.clone();
    Some(CheckRunner { run: Box::new(move |current, next| predicate.run(current, next)), scalars })
}

pub fn compile_enabled(evaluator: &Evaluator, step: &'static Node, env: &Env, current: &[Value], widened: &[usize]) -> Option<CheckRunner> {
    let (action, variables) = match &step.kind {
        NodeKind::Action { is_angle: true, action, subscript } => (&**action, Some(evaluator.get_subscript_variables(subscript)?)),
        NodeKind::Action { .. } => return None,
        _ => (step, None),
    };
    let typed = compile_emitting_action(evaluator, action, env, current, widened, Emitted::Enabled(variables.map(Rc::from)))?;
    let scalars = typed.scalars.clone();
    let found = RefCell::new(vec![]);
    let run = Box::new(move |current: &[Value], _next: &[Value]| {
        let mut found = found.borrow_mut();
        found.clear();
        match typed.run(current, &mut found) {
            Ok(()) => Ok(false),
            Err(Deopt) if !found.is_empty() => Ok(true),
            Err(Deopt) => Err(Deopt),
        }
    });
    Some(CheckRunner { run, scalars })
}

fn compile_typed_predicate(evaluator: &Evaluator, node: &'static Node, env: &Env, current: &[Value], widened: &[usize]) -> Option<TypedPredicate> {
    let target = if node.level == Level::Action { Target::StepPredicate } else { Target::StatePredicate };
    let mut compiler = Compiler::new(evaluator, current, widened, target);
    let top = Rc::new(Body { size: Cell::new(0), result: RefCell::new(None), code: OnceCell::new() });
    let code = compiler.compile_bool(node, &mut Scope { entries: vec![], env: env.clone(), prime_floor: 0, operators: vec![] }, &top)?;
    if compiler.has_unfinished_bodies() {
        return None;
    }
    Some(TypedPredicate {
        code,
        strings: compiler.strings.clone(),
        domains: compiler.get_variable_domains(),
        size: top.size.get(),
        function_count: compiler.state_functions.len(),
        memo_count: compiler.memos.len(),
        buffers: RefCell::default(),
        scalars: compiler.get_variable_scalars(),
    })
}

impl TypedPredicate {
    #[inline(never)]
    fn run(&self, current: &[Value], next: &[Value]) -> Run<bool> {
        if !has_domains(current, &self.domains) || !std::ptr::eq(current, next) && !has_domains(next, &self.domains) {
            return Err(Deopt);
        }
        let mut buffers = self.buffers.borrow_mut();
        let buffers = &mut *buffers;
        if buffers.frame.locals.len() < self.size {
            buffers.frame.locals.resize(self.size, Slot::Scalar(0));
        }
        let is_action = !std::ptr::eq(current, next);
        if !is_action || !is_same_state_identity(&buffers.memo_state, current) {
            buffers.memo_state.clear();
            if is_action {
                buffers.memo_state.extend_from_slice(current);
            }
            buffers.frame.functions.clear();
            buffers.frame.functions.resize(self.function_count, None);
            buffers.frame.memo.clear();
            buffers.frame.memo.resize_with(self.memo_count, || None);
        }
        if self.function_count > 0 {
            buffers.frame.primed_functions.clear();
            buffers.frame.primed_functions.resize(self.function_count, None);
        }
        let frame_buffers = &mut buffers.frame;
        let mut frame = Frame {
            state: current,
            primed: next,
            strings: &self.strings,
            locals: &mut frame_buffers.locals,
            base: 0,
            top: self.size,
            depth: 0,
            functions: &mut frame_buffers.functions,
            primed_functions: &mut frame_buffers.primed_functions,
            next: &mut frame_buffers.next,
            memo: &mut frame_buffers.memo,
        };
        (self.code)(&mut frame).map(|value| value != 0)
    }
}

const ARMING_MATCHES: u8 = 4;
const ARMING_TRIES: u8 = 64;
const OPERATOR_SLOT: usize = usize::MAX;
const MAXIMUM_RETRY_CALLS: u32 = 1 << 20;

#[derive(Clone, Copy, Default)]
enum CheckPhase {
    #[default]
    Untried,
    Trying { matches: u8, tries: u8 },
    Armed,
    Disabled,
}

#[derive(Default)]
pub struct TypedCheck {
    phase: Cell<CheckPhase>,
    predicate: RefCell<Option<CheckRunner>>,
    empties: Cell<usize>,
    calls: Cell<u32>,
    widened: RefCell<Vec<usize>>,
}

impl TypedCheck {
    #[inline(always)]
    pub fn holds(
        &self,
        compile: impl FnOnce(&[usize]) -> Option<CheckRunner>,
        current: &[Value],
        next: &[Value],
        interpret: impl FnOnce() -> CheckResult<bool>,
    ) -> CheckResult<bool> {
        match self.phase.get() {
            CheckPhase::Disabled if self.empties.get() == 0 => interpret(),
            CheckPhase::Armed if self.empties.get() == 0 => match self.predicate.borrow().as_ref().map(|predicate| (predicate.run)(current, next)) {
                Some(Ok(value)) => Ok(value),
                _ => {
                    self.widen(current, next);
                    interpret()
                }
            },
            CheckPhase::Armed | CheckPhase::Disabled => self.retry_predicate(compile, current, next, interpret),
            CheckPhase::Untried | CheckPhase::Trying { .. } => self.try_predicate(compile, current, next, interpret),
        }
    }

    #[inline(never)]
    fn retry_predicate(
        &self,
        compile: impl FnOnce(&[usize]) -> Option<CheckRunner>,
        current: &[Value],
        next: &[Value],
        interpret: impl FnOnce() -> CheckResult<bool>,
    ) -> CheckResult<bool> {
        let calls = self.calls.get() + 1;
        self.calls.set(calls);
        let empties = self.empties.get();
        let is_retried = calls.is_power_of_two() && count_empty(current, empties) + count_empty(next, empties) < empties;
        if is_retried && matches!(self.phase.get(), CheckPhase::Disabled) {
            self.phase.set(CheckPhase::Untried);
            return self.try_predicate(compile, current, next, interpret);
        }
        if is_retried {
            self.empties.set(count_empty(current, usize::MAX) + count_empty(next, usize::MAX));
            self.calls.set(0);
            let compiled = compile(&self.widened.borrow());
            if let Some(predicate) = compiled {
                *self.predicate.borrow_mut() = Some(predicate);
                self.phase.set(CheckPhase::Trying { matches: 0, tries: 0 });
                return self.try_predicate(|_widened| None, current, next, interpret);
            }
        }
        if calls >= MAXIMUM_RETRY_CALLS {
            self.empties.set(0);
        }
        match (self.phase.get(), self.predicate.borrow().as_ref()) {
            (CheckPhase::Armed, Some(predicate)) => match (predicate.run)(current, next) {
                Ok(value) => Ok(value),
                Err(Deopt) => {
                    self.widen(current, next);
                    interpret()
                }
            },
            _ => interpret(),
        }
    }

    #[inline(never)]
    fn try_predicate(
        &self,
        compile: impl FnOnce(&[usize]) -> Option<CheckRunner>,
        current: &[Value],
        next: &[Value],
        interpret: impl FnOnce() -> CheckResult<bool>,
    ) -> CheckResult<bool> {
        if matches!(self.phase.get(), CheckPhase::Untried) {
            self.empties.set(count_empty(current, usize::MAX) + count_empty(next, usize::MAX));
            self.calls.set(0);
            let Some(predicate) = compile(&self.widened.borrow()) else {
                self.phase.set(CheckPhase::Disabled);
                return interpret();
            };
            *self.predicate.borrow_mut() = Some(predicate);
            self.phase.set(CheckPhase::Trying { matches: 0, tries: 0 });
        }
        let value = interpret()?;
        let CheckPhase::Trying { matches, tries } = self.phase.get() else {
            return Ok(value);
        };
        let Some(typed) = self.predicate.borrow().as_ref().map(|predicate| (predicate.run)(current, next)) else {
            return Ok(value);
        };
        let matches = match typed {
            Ok(typed) if typed == value => matches + 1,
            Ok(_) => {
                self.empties.set(0);
                self.phase.set(CheckPhase::Disabled);
                return Ok(value);
            }
            Err(Deopt) if self.widen(current, next) => return Ok(value),
            Err(Deopt) => matches,
        };
        let tries = tries + 1;
        self.phase.set(if matches >= ARMING_MATCHES {
            CheckPhase::Armed
        } else if tries >= ARMING_TRIES {
            CheckPhase::Disabled
        } else {
            CheckPhase::Trying { matches, tries }
        });
        Ok(value)
    }

    #[cold]
    fn widen(&self, current: &[Value], next: &[Value]) -> bool {
        let predicate = self.predicate.borrow();
        let Some(predicate) = predicate.as_ref() else {
            return false;
        };
        let mut widened = self.widened.borrow_mut();
        let known = widened.len();
        for (index, scalar) in predicate.scalars.iter().enumerate() {
            if scalar.is_some_and(|scalar| get_scalar_kind(&current[index]) != Some(scalar) || get_scalar_kind(&next[index]) != Some(scalar)) {
                widened.push(index);
            }
        }
        if widened.len() == known {
            return false;
        }
        self.phase.set(CheckPhase::Untried);
        true
    }
}

pub fn count_empty(values: &[Value], limit: usize) -> usize {
    let mut count = 0;
    let mut pending: Vec<&Value> = values.iter().collect();
    while let Some(value) = pending.pop() {
        if count >= limit {
            break;
        }
        match value {
            Value::Function(function) if function.domain.is_empty() => count += 1,
            Value::Function(function) => pending.extend(function.range.iter()),
            Value::Set(elements) if elements.is_empty() => count += 1,
            Value::Set(elements) => pending.extend(elements.iter()),
            _ => {}
        }
    }
    count
}

pub fn is_same_successor(typed: &[Value], interpreted: &[Value]) -> bool {
    typed.iter().zip(interpreted).all(|(left, right)| is_same_value(left, right))
}

fn is_same_value(left: &Value, right: &Value) -> bool {
    match (left, right) {
        (Value::Function(left), Value::Function(right)) => {
            left.class == right.class
                && left.is_written == right.is_written
                && left.domain.len() == right.domain.len()
                && left.domain.iter().zip(right.domain.iter()).all(|(left, right)| is_same_value(left, right))
                && left.range.iter().zip(&right.range).all(|(left, right)| is_same_value(left, right))
        }
        (Value::Set(left), Value::Set(right)) => left.len() == right.len() && left.iter().zip(right.iter()).all(|(left, right)| is_same_value(left, right)),
        _ => values_equal(left, right).unwrap_or(false),
    }
}
