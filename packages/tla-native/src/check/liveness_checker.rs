use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

use super::compile::{Builtin, Callee, DefinitionId, Level, Node, NodeKind};
use super::errors::{stopped, tlc_error, CheckResult};
use super::eval::{get_binding, get_closure_env, Binding, Env, EvalState, Evaluator};
use super::fx_hash::FxHashMap;
use super::liveness::{are_variables_unchanged, LiveAtoms};
use super::successors::{is_complete, Partial, Run, Runner, SpecAction};
use super::tableau::{ErrorModel, Live, LiveAction, LiveExpression, Solution, Tableau};
use super::typed::{compile_action, is_same_successor, TypedAction};
use super::value::{contains_lazy, values_equal, FunctionClass, Value};

pub struct LiveSuccessor {
    pub index: usize,
    pub state: Rc<[Value]>,
    pub action: Option<u32>,
    pub fingerprint: u64,
}

pub struct LiveSource<'s> {
    pub index: usize,
    pub state: &'s Rc<[Value]>,
}

pub struct Lasso {
    pub prefix: Vec<usize>,
    pub cycle: Vec<usize>,
    pub is_cycle_constrained: bool,
}

struct Expansion {
    state: Option<Rc<[Value]>>,
    is_taken: bool,
    has_failed_step: bool,
    enabled: Vec<u8>,
    steps: Vec<Vec<Rc<[Value]>>>,
}

struct EnabledTaker {
    position: usize,
    atom: Live,
}

enum Check {
    Boolean(bool),
    State { id: usize, position: usize },
    Action(usize),
    Not(Box<Check>),
    And(Vec<Check>),
    Or(Vec<Check>),
    Next(Box<Check>),
    Temporal,
}

enum NodeChecks {
    Literals(Vec<usize>),
    Checks(Vec<Check>),
}

struct BehaviorChecks {
    states: Vec<Check>,
    actions: Vec<Check>,
    nodes: Vec<NodeChecks>,
}

const NO_NODE: i64 = -1;

const UNWRITTEN: i64 = -1;

struct BehaviorGraph {
    solution: Solution,
    checks: BehaviorChecks,
    action_ids: Vec<usize>,
    node_states: Vec<usize>,
    node_tableaux: Vec<i64>,
    edge_starts: Vec<i64>,
    edge_counts: Vec<usize>,
    self_edges: Vec<i64>,
    edge_targets: Vec<usize>,
    edge_actions: Vec<u32>,
    fulfillments: Vec<u8>,
    node_results: Vec<u32>,
    state_results: Vec<u32>,
    initial: Vec<usize>,
    first_nodes: Vec<i64>,
    last_nodes: Vec<i64>,
    next_siblings: Vec<i64>,
    node_ids: FxHashMap<(usize, i64), usize>,
    is_done: Vec<bool>,
    state_count: usize,
    error_node: Option<usize>,
}

const SUCCESSOR_CAPACITY: usize = 16;

const SCC_MARKER: f64 = -42.0;

const UNVISITED: i64 = -1;

const MAXIMUM_LINK: i64 = 0x7fffffff;

fn contains_always(expression: &LiveExpression) -> bool {
    match expression {
        LiveExpression::Always(_) => true,
        LiveExpression::Eventually(body) | LiveExpression::Not(body) | LiveExpression::Next(body) => contains_always(body),
        LiveExpression::And(operands) | LiveExpression::Or(operands) => operands.iter().any(|operand| contains_always(operand)),
        _ => false,
    }
}

fn is_empty_model(model: &ErrorModel) -> bool {
    model.eventually_always.is_empty() && model.infinitely_often_states.is_empty() && model.infinitely_often_actions.is_empty()
}

fn is_cycle_constrained(solution: &Solution) -> bool {
    solution.promises.iter().any(|promise| match &**promise {
        LiveExpression::Eventually(body) => contains_always(body),
        _ => false,
    }) || solution.models.iter().any(|model| !is_empty_model(model))
}

fn is_same_state(left: &[Value], right: &[Value]) -> CheckResult<bool> {
    for (left_value, right_value) in left.iter().zip(right) {
        if !values_equal(left_value, right_value)? {
            return Ok(false);
        }
    }
    Ok(true)
}

fn remove_repeats(path: Vec<usize>) -> Vec<usize> {
    let mut result: Vec<usize> = Vec::with_capacity(path.len());
    for node in path {
        if result.last() != Some(&node) {
            result.push(node);
        }
    }
    result
}

fn get_action_words(solution: &Solution) -> usize {
    (solution.action_checks.len() + 31) >> 5
}

fn get_action_mask(solution: &Solution, positions: &[usize]) -> Vec<u32> {
    let mut mask = vec![0u32; get_action_words(solution)];
    for position in positions {
        mask[position >> 5] |= 1 << (position & 31);
    }
    mask
}

fn has_actions(actions: &[u32], offset: usize, mask: &[u32]) -> bool {
    for word in 0..mask.len() {
        if actions[offset + word] & mask[word] != mask[word] {
            return false;
        }
    }
    true
}

fn collect_atoms(expression: &Live, atoms: &mut Vec<Live>) {
    match &**expression {
        LiveExpression::Boolean(_) => {}
        LiveExpression::State(_) | LiveExpression::Enabled(_) | LiveExpression::Action(_) => {
            if !atoms.iter().any(|atom| Rc::ptr_eq(atom, expression)) {
                atoms.push(expression.clone());
            }
        }
        LiveExpression::And(operands) | LiveExpression::Or(operands) => {
            for operand in operands {
                collect_atoms(operand, atoms);
            }
        }
        LiveExpression::Not(body) | LiveExpression::Always(body) | LiveExpression::Eventually(body) | LiveExpression::Next(body) => {
            collect_atoms(body, atoms)
        }
    }
}

pub fn get_live_atoms(solutions: &[Solution]) -> Vec<Live> {
    let mut atoms = vec![];
    for solution in solutions {
        for check in &solution.state_checks {
            collect_atoms(check, &mut atoms);
        }
        for check in &solution.action_checks {
            collect_atoms(check, &mut atoms);
        }
        if let Some(tableau) = &solution.tableau {
            for node in &tableau.nodes {
                for check in &node.state_predicates {
                    collect_atoms(check, &mut atoms);
                }
            }
        }
    }
    atoms
}

fn find_call_actions(evaluator: &Evaluator, node: &'static Node, env: &Env, actions: &[SpecAction]) -> Vec<usize> {
    match &node.kind {
        NodeKind::Hoisted { node: inner, .. } | NodeKind::StateHoisted { node: inner, .. } => {
            return find_call_actions(evaluator, inner, env, actions)
        }
        NodeKind::Junction { is_and: false, operands, .. } => {
            let mut found = vec![];
            for operand in operands.iter() {
                let called = find_call_actions(evaluator, operand, env, actions);
                if called.is_empty() {
                    return vec![];
                }
                found.extend(called);
            }
            return found;
        }
        NodeKind::Quantified { is_exists: true, bounds, body } => {
            let mut found = vec![];
            let mut is_missing = false;
            let result = evaluator.for_each_binding(bounds, env, &EvalState::constant(), |bound_env: &Env| {
                let called = find_call_actions(evaluator, body, bound_env, actions);
                is_missing = called.is_empty();
                found.extend(called);
                Ok(is_missing)
            });
            return if result.is_err() || is_missing { vec![] } else { found };
        }
        _ => {}
    }
    let (body, target, args): (&'static Node, Env, &'static [Node]) = match &node.kind {
        NodeKind::Definition(id) => {
            let definition = &evaluator.definitions[*id];
            if definition.is_function {
                return vec![];
            }
            (definition.body, None, &[])
        }
        NodeKind::Call { callee: Callee::Definition(id), args, .. } => (evaluator.definitions[*id].body, None, args),
        NodeKind::Call { callee: Callee::Local(index), args, .. } => match get_binding(env, *index) {
            Binding::Operator(closure) if closure.arity == args.len() => (closure.body, get_closure_env(closure), args),
            _ => return vec![],
        },
        NodeKind::Local(index) => match get_binding(env, *index) {
            Binding::Operator(closure) if closure.arity == 0 => (closure.body, get_closure_env(closure), &[]),
            _ => return vec![],
        },
        _ => return vec![],
    };
    if args.iter().any(|argument| argument.level != Level::Constant) {
        return vec![];
    }
    let mut values = Vec::with_capacity(args.len());
    for argument in args {
        let Ok(value) = evaluator.evaluate(argument, env, &EvalState::constant()) else {
            return vec![];
        };
        values.push(value);
    }
    let is_called = |action: &SpecAction| -> bool {
        let mut bound = action.env.clone();
        for value in values.iter().rev() {
            let Some(frame) = bound else {
                return false;
            };
            let Binding::Value(bound_value) = &frame.binding else {
                return false;
            };
            if !values_equal(bound_value, value).unwrap_or(false) {
                return false;
            }
            bound = frame.parent.clone();
        }
        match (&bound, &target) {
            (None, None) => true,
            (Some(left), Some(right)) => Rc::ptr_eq(left, right),
            _ => false,
        }
    };
    (0..actions.len()).filter(|position| std::ptr::eq(actions[*position].node, body) && is_called(&actions[*position])).collect()
}

fn is_same_split_env(left: &Env, right: &Env) -> bool {
    let mut left = left;
    let mut right = right;
    loop {
        match (left, right) {
            (None, None) => return true,
            (Some(left_node), Some(right_node)) if Rc::ptr_eq(left_node, right_node) => return true,
            (Some(left_node), Some(right_node)) => {
                let is_same = match (&left_node.binding, &right_node.binding) {
                    (Binding::Value(left_value), Binding::Value(right_value)) => values_equal(left_value, right_value).unwrap_or(false),
                    (Binding::Thunk(left_thunk), Binding::Thunk(right_thunk)) | (Binding::Function(left_thunk), Binding::Function(right_thunk)) => {
                        std::ptr::eq(left_thunk.node, right_thunk.node)
                            && is_same_captured_env(&left_thunk.env, &right_thunk.env, &left_node.parent, &right_node.parent)
                    }
                    (Binding::Operator(left_closure), Binding::Operator(right_closure)) => {
                        std::ptr::eq(left_closure.body, right_closure.body)
                            && left_closure.arity == right_closure.arity
                            && left_closure.is_recursive == right_closure.is_recursive
                            && is_same_captured_env(&left_closure.env, &right_closure.env, &left_node.parent, &right_node.parent)
                    }
                    _ => false,
                };
                if !is_same {
                    return false;
                }
                left = &left_node.parent;
                right = &right_node.parent;
            }
            _ => return false,
        }
    }
}

fn is_same_env_node(left: &Env, right: &Env) -> bool {
    match (left, right) {
        (None, None) => true,
        (Some(left_node), Some(right_node)) => Rc::ptr_eq(left_node, right_node),
        _ => false,
    }
}

fn is_same_captured_env(left: &Env, right: &Env, left_parent: &Env, right_parent: &Env) -> bool {
    is_same_env_node(left, left_parent) && is_same_env_node(right, right_parent) || is_same_split_env(left, right)
}

fn find_split_actions(evaluator: &Evaluator, node: &'static Node, env: &Env, actions: &[SpecAction]) -> Vec<usize> {
    let mut leaves = vec![];
    if evaluator.get_next_actions(node, env, "", &mut leaves).is_err() {
        return vec![];
    }
    let mut found = vec![];
    for leaf in &leaves {
        let start = found.len();
        found.extend(
            (0..actions.len())
                .filter(|position| std::ptr::eq(actions[*position].node, leaf.node) && is_same_split_env(&actions[*position].env, &leaf.env)),
        );
        if found.len() == start {
            return vec![];
        }
    }
    found
}

struct LateBranches<'e> {
    evaluator: &'e Evaluator,
    visited: Vec<*const Node>,
}

impl LateBranches<'_> {
    fn is_value(&self, operand: &'static Node) -> bool {
        match &operand.kind {
            NodeKind::Builtin { builtin: super::compile::Builtin::Equal, args } => {
                self.evaluator.get_assignable_index(&args[0], false).is_some() || self.evaluator.is_guard(operand, false)
            }
            NodeKind::Unchanged(inner) => self.evaluator.get_subscript_variables(inner).is_some(),
            _ => self.evaluator.is_guard(operand, false),
        }
    }

    fn get_called(&self, inner: &'static Node, env: Option<&Env>) -> Option<(&'static Node, Option<Env>)> {
        if self.is_value(inner) {
            return None;
        }
        match &inner.kind {
            NodeKind::Definition(id) => Some((self.evaluator.definitions[*id].body, Some(None))),
            NodeKind::Call { callee: Callee::Definition(id), .. } => Some((self.evaluator.definitions[*id].body, None)),
            NodeKind::Call { callee: Callee::Local(index), .. } | NodeKind::Local(index) => match get_binding(env?, *index) {
                Binding::Operator(closure) => Some((closure.body, None)),
                Binding::Thunk(thunk) => Some((thunk.node, Some(thunk.env.clone()))),
                _ => None,
            },
            _ => None,
        }
    }

    fn is_local_application(inner: &'static Node) -> bool {
        matches!(inner.kind, NodeKind::Call { callee: Callee::Local(_), .. })
    }

    fn get_parts(&self, inner: &'static Node) -> Vec<&'static Node> {
        match &inner.kind {
            NodeKind::Hoisted { node, .. } | NodeKind::StateHoisted { node, .. } => vec![node],
            NodeKind::Junction { is_and: true, operands, .. } => operands.iter().filter(|operand| !self.is_value(operand)).collect(),
            NodeKind::Junction { is_and: false, operands, .. } => operands.iter().collect(),
            NodeKind::Quantified { body, .. } | NodeKind::Let { body, .. } => vec![body],
            NodeKind::If(nodes) => vec![&nodes[1], &nodes[2]],
            NodeKind::Case { arms, other } => {
                let mut parts: Vec<&'static Node> = arms.iter().map(|arm| &arm.1).collect();
                if let Some(other) = other {
                    parts.push(other);
                }
                parts
            }
            NodeKind::Action { action, .. } => vec![action],
            _ => vec![],
        }
    }

    fn is_branching(&self, inner: &'static Node, env: Option<&Env>, seen: &mut Vec<*const Node>) -> bool {
        if matches!(
            inner.kind,
            NodeKind::Junction { is_and: false, .. }
                | NodeKind::Quantified { is_exists: true, .. }
                | NodeKind::Action { is_angle: false, .. }
                | NodeKind::FunctionApplication { .. }
        ) {
            return true;
        }
        let called = self.get_called(inner, env);
        if called.is_none() && Self::is_local_application(inner) && !self.is_value(inner) {
            return true;
        }
        if let Some((body, body_env)) = called {
            if !seen.contains(&(body as *const Node)) {
                seen.push(body);
                if self.is_branching(body, body_env.as_ref(), seen) {
                    return true;
                }
            }
        }
        let part_env = if matches!(inner.kind, NodeKind::Let { .. } | NodeKind::Quantified { .. }) { None } else { env };
        self.get_parts(inner).into_iter().any(|part| self.is_branching(part, part_env, seen))
    }

    fn is_late(&mut self, inner: &'static Node, env: Option<&Env>) -> bool {
        if let NodeKind::Junction { is_and: true, operands, .. } = &inner.kind {
            // Tool.java:1006 evaluates the rest of an action once every variable is assigned, so only a branch after a conjunct that can assign differs from Tool#enabled.
            let first_assigning = operands.iter().position(|operand| !self.evaluator.is_guard(operand, false)).unwrap_or(operands.len());
            if operands.iter().skip(first_assigning + 1).any(|operand| !self.is_value(operand) && self.is_branching(operand, env, &mut vec![])) {
                return true;
            }
        }
        if let Some((body, body_env)) = self.get_called(inner, env) {
            if !self.visited.contains(&(body as *const Node)) {
                self.visited.push(body);
                if self.is_late(body, body_env.as_ref()) {
                    return true;
                }
            }
        }
        let part_env = if matches!(inner.kind, NodeKind::Let { .. } | NodeKind::Quantified { .. }) { None } else { env };
        self.get_parts(inner).into_iter().any(|part| self.is_late(part, part_env))
    }
}

fn has_late_branches(evaluator: &Evaluator, action: &SpecAction) -> bool {
    LateBranches { evaluator, visited: vec![] }.is_late(action.node, Some(&action.env))
}

struct StepTakers {
    takers: Vec<Vec<usize>>,
    enabled_takers: HashMap<usize, Vec<EnabledTaker>>,
    leaves: Vec<Option<EdgeLeaf>>,
    leaf_enabled: Vec<Option<usize>>,
    edges: EdgeTakers,
}

struct EdgeLeaf {
    node: &'static Node,
    env: Env,
    runner: &'static Runner,
    typed: RefCell<LeafTyped>,
}

enum LeafTyped {
    Untried,
    Armed(TypedAction),
    Disabled,
}

struct LeafSteps {
    state: Option<Rc<[Value]>>,
    steps: Vec<Vec<Rc<[Value]>>>,
    generated: Vec<Option<bool>>,
}

struct EdgeTakers {
    slots: Vec<Option<usize>>,
    actions: Vec<EdgeAction>,
    atom_slots: Vec<Vec<usize>>,
    box_subscripts: Vec<Option<Vec<usize>>>,
}

#[derive(Clone, Default)]
struct EdgeAction {
    variables: Vec<usize>,
    has_late_guard: bool,
    is_branching: bool,
    is_quantified: bool,
}

impl EdgeAction {
    fn add_conjunct(&mut self, evaluator: &Evaluator, node: &'static Node, frame: Option<&'static [Node]>, visited: &mut Vec<DefinitionId>) -> Option<()> {
        let is_state_level = |inner: &Node| inner.level <= Level::State && frame.is_none_or(|args| !references_primed(inner, args));
        let variables = match &node.kind {
            _ if is_state_level(node) => {
                self.has_late_guard |= !self.variables.is_empty();
                return Some(());
            }
            NodeKind::Let { body, .. } if frame.is_none() => return self.add_conjunct(evaluator, body, frame, visited),
            NodeKind::Junction { is_and: true, operands, .. } => {
                for operand in operands.iter() {
                    self.add_conjunct(evaluator, operand, frame, visited)?;
                }
                return Some(());
            }
            NodeKind::Definition(id) if !evaluator.definitions[*id].is_function => return self.add_body(evaluator, *id, None, visited),
            NodeKind::Call { callee: Callee::Definition(id), args, .. } => {
                if args.iter().all(is_state_level) {
                    return self.add_body(evaluator, *id, None, visited);
                }
                if frame.is_some() || !args.iter().all(|argument| argument.level <= Level::State || evaluator.get_assignable_index(argument, false).is_some()) {
                    return None;
                }
                return self.add_body(evaluator, *id, Some(args), visited);
            }
            NodeKind::If(nodes) if is_state_level(&nodes[0]) => return self.add_branches(evaluator, &[&nodes[1], &nodes[2]], frame, visited),
            NodeKind::Case { arms, other } if arms.iter().all(|arm| is_state_level(&arm.0)) => {
                let mut branches: Vec<&'static Node> = arms.iter().map(|arm| &arm.1).collect();
                branches.extend(other.as_deref());
                return self.add_branches(evaluator, &branches, frame, visited);
            }
            NodeKind::Quantified { is_exists: true, bounds, body }
                if frame.is_none() && self.variables.is_empty() && !self.is_quantified && bounds.iter().all(|bound| bound.set.level <= Level::State) =>
            {
                self.add_conjunct(evaluator, body, frame, visited)?;
                self.is_quantified = true;
                return Some(());
            }
            NodeKind::Builtin { builtin: Builtin::Equal, args } if is_state_level(&args[1]) => {
                let assigned = match (&args[0].kind, frame) {
                    (NodeKind::Local(index), Some(call_args)) => &call_args[call_args.len().checked_sub(index + 1)?],
                    _ => &args[0],
                };
                vec![evaluator.get_assignable_index(assigned, false)?]
            }
            NodeKind::Unchanged(inner) if is_state_level(inner) => evaluator.get_subscript_variables(inner)?,
            _ => return None,
        };
        for variable in variables {
            if self.variables.contains(&variable) {
                return None;
            }
            self.variables.push(variable);
        }
        Some(())
    }

    fn add_body(&mut self, evaluator: &Evaluator, id: DefinitionId, frame: Option<&'static [Node]>, visited: &mut Vec<DefinitionId>) -> Option<()> {
        if visited.contains(&id) {
            return None;
        }
        visited.push(id);
        let result = self.add_conjunct(evaluator, evaluator.definitions[id].body, frame, visited);
        visited.pop();
        result
    }

    fn add_branches(&mut self, evaluator: &Evaluator, branches: &[&'static Node], frame: Option<&'static [Node]>, visited: &mut Vec<DefinitionId>) -> Option<()> {
        let mut merged: Option<EdgeAction> = None;
        for branch in branches {
            let mut edge_action = self.clone();
            edge_action.add_conjunct(evaluator, branch, frame, visited)?;
            match &mut merged {
                None => merged = Some(edge_action),
                Some(first) => {
                    if edge_action.variables.len() != first.variables.len()
                        || edge_action.variables.iter().any(|variable| !first.variables.contains(variable))
                    {
                        return None;
                    }
                    first.has_late_guard |= edge_action.has_late_guard;
                }
            }
        }
        *self = merged?;
        self.is_branching = true;
        Some(())
    }
}

fn references_primed(node: &Node, args: &[Node]) -> bool {
    let operands: &[Node] = match &node.kind {
        NodeKind::Value(_) | NodeKind::Literal(_) | NodeKind::Variable(_) | NodeKind::Definition(_) => return false,
        NodeKind::Local(index) => return args.len().checked_sub(index + 1).is_none_or(|position| args[position].level > Level::State),
        NodeKind::Prime(inner) | NodeKind::Hoisted { node: inner, .. } | NodeKind::StateHoisted { node: inner, .. } => return references_primed(inner, args),
        NodeKind::FieldAccess { record, .. } => return references_primed(record, args),
        NodeKind::FunctionApplication { function, argument } => return references_primed(function, args) || references_primed(argument, args),
        NodeKind::Builtin { args: operands, .. }
        | NodeKind::Junction { operands, .. }
        | NodeKind::Tuple(operands)
        | NodeKind::SetEnumeration(operands)
        | NodeKind::Record { values: operands, .. }
        | NodeKind::Call { callee: Callee::Definition(_), args: operands, .. } => operands,
        NodeKind::If(nodes) => &nodes[..],
        _ => return true,
    };
    operands.iter().any(|operand| references_primed(operand, args))
}

// Mirrors the order in which TLC's equals methods compare elements, and is None where one of them may throw.
fn compare_like_tlc(left: &Value, right: &Value) -> Option<bool> {
    match (left, right) {
        (Value::Int(left_number), Value::Int(right_number)) => Some(left_number == right_number),
        (Value::Bool(left_bool), Value::Bool(right_bool)) => Some(left_bool == right_bool),
        (Value::Str(_), Value::Str(_)) | (Value::Model(_), Value::Model(_)) => values_equal(left, right).ok(),
        // ModelValue.java:188 and :239 make an untyped model value differ from every value that is not a model value.
        (Value::Model(model), other) | (other, Value::Model(model)) if model.model_type.is_none() && is_enumerated_kind(other) => Some(false),
        (Value::Set(left_elements), Value::Set(right_elements)) => {
            if Rc::ptr_eq(left_elements, right_elements) {
                return Some(true);
            }
            if left_elements.len() != right_elements.len() {
                return Some(false);
            }
            for (left_element, right_element) in left_elements.iter().zip(right_elements.iter()) {
                if !compare_like_tlc(left_element, right_element)? {
                    return Some(false);
                }
            }
            Some(true)
        }
        (Value::Function(left_function), Value::Function(right_function)) => {
            if Rc::ptr_eq(left_function, right_function) {
                return Some(true);
            }
            let is_same_class = matches!(
                (&left_function.class, &right_function.class),
                (None, None)
                    | (Some(FunctionClass::Tuple), Some(FunctionClass::Tuple))
                    | (Some(FunctionClass::Record), Some(FunctionClass::Record))
                    | (Some(FunctionClass::Enumerated), Some(FunctionClass::Enumerated))
            );
            if !is_same_class {
                return None;
            }
            if left_function.domain.len() != right_function.domain.len() {
                return Some(false);
            }
            if !Rc::ptr_eq(&left_function.domain, &right_function.domain) {
                for (left_key, right_key) in left_function.domain.iter().zip(right_function.domain.iter()) {
                    if !compare_like_tlc(left_key, right_key)? {
                        return Some(false);
                    }
                }
            }
            for (left_element, right_element) in left_function.range.iter().zip(right_function.range.iter()) {
                if !compare_like_tlc(left_element, right_element)? {
                    return Some(false);
                }
            }
            Some(true)
        }
        _ => None,
    }
}

fn is_enumerated_kind(value: &Value) -> bool {
    match value {
        Value::Int(_) | Value::Bool(_) | Value::Str(_) | Value::Set(_) => true,
        Value::Function(function) => {
            matches!(function.class, None | Some(FunctionClass::Tuple) | Some(FunctionClass::Record) | Some(FunctionClass::Enumerated))
        }
        _ => false,
    }
}

fn compare_step(edge_action: &EdgeAction, next: &Rc<[Value]>, step: &Rc<[Value]>) -> Option<bool> {
    if Rc::ptr_eq(next, step) {
        return Some(true);
    }
    let mut is_equal = true;
    for variable in &edge_action.variables {
        let is_variable_equal = compare_like_tlc(&next[*variable], &step[*variable])?;
        if !is_variable_equal && !edge_action.is_branching {
            return Some(false);
        }
        is_equal &= is_variable_equal;
    }
    Some(is_equal)
}

fn get_edge_action(evaluator: &Evaluator, action: &SpecAction) -> Option<EdgeAction> {
    let mut edge_action = EdgeAction::default();
    edge_action.add_conjunct(evaluator, action.node, None, &mut vec![])?;
    (!edge_action.is_quantified || !edge_action.has_late_guard).then_some(edge_action)
}

// Tool.java:273 splits no conjunction, so an atom over part of one next-state action has no action of its own. Its steps from each state decide it instead where each of its split actions assigns every variable and checks no guard after an assignment.
fn get_edge_leaf(evaluator: &Evaluator, node: &'static Node, env: &Env) -> Option<EdgeLeaf> {
    let mut leaves = vec![];
    evaluator.get_next_actions(node, env, "", &mut leaves).ok()?;
    for leaf in &leaves {
        let edge_action = get_edge_action(evaluator, leaf)?;
        if has_late_branches(evaluator, leaf) || edge_action.has_late_guard || edge_action.variables.len() < evaluator.variables.len() {
            return None;
        }
    }
    (!leaves.is_empty()).then(|| EdgeLeaf { node, env: env.clone(), runner: evaluator.get_runner(node, false), typed: RefCell::new(LeafTyped::Untried) })
}

fn get_step_takers(evaluator: &Evaluator, live_atoms: &[Live], actions: &[SpecAction]) -> StepTakers {
    let mut takers: Vec<Vec<usize>> = live_atoms.iter().map(|_atom| vec![]).collect();
    let mut enabled_takers: HashMap<usize, Vec<EnabledTaker>> = HashMap::new();
    let mut leaves: Vec<Option<EdgeLeaf>> = live_atoms.iter().map(|_atom| None).collect();
    let mut leaf_enabled = vec![None; live_atoms.len()];
    let mut edges = EdgeTakers {
        slots: vec![None; actions.len()],
        actions: vec![],
        atom_slots: live_atoms.iter().map(|_atom| vec![]).collect(),
        box_subscripts: live_atoms.iter().map(|_atom| None).collect(),
    };
    let is_side_effect_free = evaluator.is_side_effect_free();
    for (position, atom) in live_atoms.iter().enumerate() {
        let LiveExpression::Action(action_atom) = &**atom else {
            continue;
        };
        let (action_node, box_subscript) = match &action_atom.node.kind {
            _ if action_atom.subscript_variables.is_some() => (action_atom.node, None),
            NodeKind::Action { is_angle: false, action, subscript } => match evaluator.get_subscript_variables(subscript) {
                Some(variables) => (&**action, Some(variables)),
                None => continue,
            },
            _ => continue,
        };
        let called = find_call_actions(evaluator, action_node, &action_atom.env, actions);
        let called = if called.is_empty() { find_split_actions(evaluator, action_node, &action_atom.env, actions) } else { called };
        if called.is_empty() && is_side_effect_free {
            leaves[position] = get_edge_leaf(evaluator, action_node, &action_atom.env);
            if leaves[position].is_some() {
                edges.box_subscripts[position] = box_subscript;
                if let Some(enabled_position) = action_atom.enabled.as_ref().and_then(|enabled| live_atoms.iter().position(|candidate| Rc::ptr_eq(candidate, enabled))) {
                    leaf_enabled[enabled_position] = Some(position);
                }
            }
            continue;
        }
        if called.is_empty() || called.iter().any(|action| has_late_branches(evaluator, &actions[*action])) {
            continue;
        }
        let edge_actions: Option<Vec<EdgeAction>> = called.iter().map(|action| get_edge_action(evaluator, &actions[*action])).collect();
        if let Some(edge_actions) = edge_actions.filter(|_edge_actions| is_side_effect_free) {
            for (action, edge_action) in called.iter().zip(edge_actions) {
                let slot = *edges.slots[*action].get_or_insert_with(|| {
                    edges.actions.push(edge_action);
                    edges.actions.len() - 1
                });
                edges.atom_slots[position].push(slot);
            }
            takers[position] = called.clone();
            edges.box_subscripts[position] = box_subscript;
        }
        let Some(enabled) = &action_atom.enabled else {
            continue;
        };
        let Some(enabled_position) = live_atoms.iter().position(|candidate| Rc::ptr_eq(candidate, enabled)) else {
            continue;
        };
        for action in &called {
            enabled_takers.entry(*action).or_default().push(EnabledTaker { position: enabled_position, atom: atom.clone() });
        }
        takers[enabled_position] = called;
    }
    StepTakers { takers, enabled_takers, leaves, leaf_enabled, edges }
}

pub struct LivenessChecker<'e> {
    atoms: LiveAtoms<'e>,
    live_atoms: Vec<Live>,
    takers: Vec<Vec<usize>>,
    enabled_takers: HashMap<usize, Vec<EnabledTaker>>,
    leaves: Vec<Option<EdgeLeaf>>,
    leaf_enabled: Vec<Option<usize>>,
    edges: EdgeTakers,
    expansion: RefCell<Expansion>,
    leaf_steps: RefCell<LeafSteps>,
    behaviors: Vec<BehaviorGraph>,
    action_id_count: usize,
    atom_count: usize,
    atom_positions: Vec<usize>,
    capacity_multiplier: usize,
    successor_slots: Vec<u32>,
    pub is_taking_steps: bool,
    kept_atoms: Vec<usize>,
    state_rows: Vec<i8>,
}

struct CheckCompiler {
    positions: HashMap<*const LiveExpression, usize>,
    state_atoms: HashMap<*const LiveExpression, usize>,
    atom_positions: Vec<usize>,
}

impl CheckCompiler {
    fn get_position(&self, atom: &Live) -> usize {
        self.positions.get(&Rc::as_ptr(atom)).copied().unwrap_or(usize::MAX)
    }

    fn get_atom_id(&mut self, atom: &Live) -> usize {
        let size = self.state_atoms.len();
        let id = *self.state_atoms.entry(Rc::as_ptr(atom)).or_insert(size);
        let position = self.get_position(atom);
        if id == self.atom_positions.len() {
            self.atom_positions.push(position);
        } else {
            self.atom_positions[id] = position;
        }
        id
    }

    fn get_literals(&mut self, expression: &Live, literals: &mut Vec<usize>) -> bool {
        match &**expression {
            LiveExpression::State(_) | LiveExpression::Enabled(_) => {
                literals.push(self.get_atom_id(expression) * 2 + 1);
                true
            }
            LiveExpression::Not(body) => match &**body {
                LiveExpression::State(_) | LiveExpression::Enabled(_) => {
                    literals.push(self.get_atom_id(body) * 2);
                    true
                }
                _ => false,
            },
            LiveExpression::And(operands) => {
                let mut is_literal = true;
                for operand in operands {
                    is_literal = self.get_literals(operand, literals) && is_literal;
                }
                is_literal
            }
            _ => false,
        }
    }

    fn compile_check(&mut self, expression: &Live) -> Check {
        match &**expression {
            LiveExpression::Boolean(value) => Check::Boolean(*value),
            LiveExpression::State(_) | LiveExpression::Enabled(_) => {
                let id = self.get_atom_id(expression);
                Check::State { id, position: self.get_position(expression) }
            }
            LiveExpression::Action(_) => Check::Action(self.get_position(expression)),
            LiveExpression::Not(body) => Check::Not(Box::new(self.compile_check(body))),
            LiveExpression::And(operands) => Check::And(operands.iter().map(|operand| self.compile_check(operand)).collect()),
            LiveExpression::Or(operands) => Check::Or(operands.iter().map(|operand| self.compile_check(operand)).collect()),
            LiveExpression::Next(body) => Check::Next(Box::new(self.compile_check(body))),
            LiveExpression::Always(_) | LiveExpression::Eventually(_) => Check::Temporal,
        }
    }
}

impl<'e> LivenessChecker<'e> {
    pub fn new(evaluator: &'e Evaluator, solutions: Vec<Solution>, actions: Option<&[SpecAction]>) -> LivenessChecker<'e> {
        let live_atoms = get_live_atoms(&solutions);
        let step_takers = match actions {
            Some(actions) => get_step_takers(evaluator, &live_atoms, actions),
            None => StepTakers {
                takers: live_atoms.iter().map(|_atom| vec![]).collect(),
                enabled_takers: HashMap::new(),
                leaves: vec![],
                leaf_enabled: vec![],
                edges: EdgeTakers { slots: vec![], actions: vec![], atom_slots: vec![], box_subscripts: vec![] },
            },
        };
        let takers = step_takers.takers;
        let mut compiler = CheckCompiler {
            positions: live_atoms.iter().enumerate().map(|(position, atom)| (Rc::as_ptr(atom), position)).collect(),
            state_atoms: HashMap::new(),
            atom_positions: vec![],
        };
        let mut action_ids: HashMap<Rc<str>, usize> = HashMap::new();
        let mut behaviors = vec![];
        for solution in solutions {
            let states = solution.state_checks.iter().map(|check| compiler.compile_check(check)).collect();
            let actions = solution.action_checks.iter().map(|check| compiler.compile_check(check)).collect();
            let nodes = match &solution.tableau {
                Some(tableau) => tableau
                    .nodes
                    .iter()
                    .map(|node| {
                        let mut literals = vec![];
                        let mut is_literal = true;
                        for predicate in &node.state_predicates {
                            is_literal = compiler.get_literals(predicate, &mut literals) && is_literal;
                        }
                        if is_literal {
                            NodeChecks::Literals(literals)
                        } else {
                            NodeChecks::Checks(node.state_predicates.iter().map(|predicate| compiler.compile_check(predicate)).collect())
                        }
                    })
                    .collect(),
                None => vec![],
            };
            let solution_action_ids = solution
                .action_keys
                .iter()
                .map(|key| {
                    let size = action_ids.len();
                    *action_ids.entry(key.clone()).or_insert(size)
                })
                .collect();
            let mut fulfillments = vec![];
            if let Some(tableau) = &solution.tableau {
                for node in &tableau.nodes {
                    for promise in &solution.promises {
                        fulfillments.push(u8::from(solution.is_fulfilling(&node.particle, promise)));
                    }
                }
            }
            let state_words = (solution.state_checks.len() + 31) >> 5;
            behaviors.push(BehaviorGraph {
                checks: BehaviorChecks { states, actions, nodes },
                action_ids: solution_action_ids,
                solution,
                node_states: vec![],
                node_tableaux: vec![],
                edge_starts: vec![],
                edge_counts: vec![],
                self_edges: vec![],
                edge_targets: vec![],
                edge_actions: vec![],
                fulfillments,
                node_results: vec![],
                state_results: vec![0; state_words],
                initial: vec![],
                first_nodes: vec![],
                last_nodes: vec![],
                next_siblings: vec![],
                node_ids: FxHashMap::default(),
                is_done: vec![],
                state_count: 0,
                error_node: None,
            });
        }
        let is_taking_steps = takers.iter().any(|taken| !taken.is_empty());
        let atom_count = compiler.state_atoms.len();
        let atoms = LiveAtoms::new(evaluator);
        let is_kept = actions.is_some() && atoms.is_side_effect_free && behaviors.iter().any(|behavior| behavior.solution.tableau.is_some());
        let kept_atoms = (0..atom_count).filter(|id| is_kept && takers[compiler.atom_positions[*id]].is_empty()).collect();
        LivenessChecker {
            atoms,
            expansion: RefCell::new(Expansion {
                state: None,
                is_taken: false,
                has_failed_step: false,
                enabled: vec![0; live_atoms.len()],
                steps: vec![vec![]; step_takers.edges.actions.len()],
            }),
            leaf_steps: RefCell::new(LeafSteps { state: None, steps: vec![vec![]; live_atoms.len()], generated: vec![None; live_atoms.len()] }),
            live_atoms,
            takers,
            enabled_takers: step_takers.enabled_takers,
            leaves: step_takers.leaves,
            leaf_enabled: step_takers.leaf_enabled,
            edges: step_takers.edges,
            behaviors,
            action_id_count: action_ids.len(),
            atom_count,
            atom_positions: compiler.atom_positions,
            capacity_multiplier: 1,
            successor_slots: vec![],
            is_taking_steps,
            kept_atoms,
            state_rows: vec![],
        }
    }

    fn load_row(&self, index: usize, row: &mut [i8]) {
        let start = index * self.kept_atoms.len();
        if start + self.kept_atoms.len() > self.state_rows.len() {
            return;
        }
        for (kept, id) in self.kept_atoms.iter().enumerate() {
            row[*id] = self.state_rows[start + kept];
        }
    }

    fn store_row(&mut self, index: usize, row: &[i8]) {
        let start = index * self.kept_atoms.len();
        if self.state_rows.len() < start + self.kept_atoms.len() {
            self.state_rows.resize(start + self.kept_atoms.len(), -1);
        }
        for (kept, id) in self.kept_atoms.iter().enumerate() {
            if row[*id] != -1 {
                self.state_rows[start + kept] = row[*id];
            }
        }
    }

    pub fn branches(&self) -> usize {
        self.behaviors.len()
    }

    pub fn get_state_counts(&self) -> Vec<usize> {
        self.behaviors.iter().map(|behavior| behavior.state_count).collect()
    }

    fn start_expansion(&self, state: &Rc<[Value]>) {
        let mut expansion = self.expansion.borrow_mut();
        if expansion.state.as_ref().is_some_and(|known| Rc::ptr_eq(known, state)) {
            return;
        }
        expansion.state = Some(state.clone());
        expansion.has_failed_step = false;
        expansion.enabled.fill(0);
        for steps in &mut expansion.steps {
            steps.clear();
        }
    }

    pub fn record_step(&self, action: usize, step: &Rc<[Value]>) {
        if let Some(Some(slot)) = self.edges.slots.get(action) {
            self.expansion.borrow_mut().steps[*slot].push(step.clone());
        }
    }

    pub fn take_step(&self, state: &Rc<[Value]>, next: &Rc<[Value]>, action: usize) {
        self.start_expansion(state);
        if self.expansion.borrow().has_failed_step {
            return;
        }
        let Some(takers) = self.enabled_takers.get(&action) else {
            return;
        };
        for taker in takers {
            let LiveExpression::Action(atom) = &*taker.atom else {
                continue;
            };
            match self.atoms.is_unchanged_step(atom, state, next) {
                Ok(false) => self.expansion.borrow_mut().enabled[taker.position] = 1,
                Ok(true) => {}
                Err(_) => {
                    self.expansion.borrow_mut().has_failed_step = true;
                    return;
                }
            }
        }
    }

    // LNAction.java:81 evaluates the atom's action on the step, comparing it with each step of the action in the order the action assigns, and is None where a comparison may throw.
    fn take_edge(&self, position: usize, steps: &[Vec<Rc<[Value]>>], next: &Rc<[Value]>) -> Option<bool> {
        for slot in &self.edges.atom_slots[position] {
            let edge_action = &self.edges.actions[*slot];
            if steps[*slot].is_empty() && edge_action.has_late_guard {
                return None;
            }
            for step in &steps[*slot] {
                if compare_step(edge_action, next, step)? {
                    return Some(true);
                }
            }
        }
        Some(false)
    }

    fn generate_leaf(&self, leaf: &EdgeLeaf, state: &Rc<[Value]>, steps: &mut Vec<Rc<[Value]>>) -> bool {
        steps.clear();
        if let LeafTyped::Armed(typed) = &*leaf.typed.borrow() {
            if typed.run(state, steps).is_ok() {
                return true;
            }
            steps.clear();
        }
        let evaluator = self.atoms.evaluator;
        self.atoms.enter_state(state);
        evaluator.composed_count.set(0);
        let run = Run { is_init: false, is_enabled: false, current: Some(state) };
        let mut partial: Partial = vec![None; evaluator.variables.len()];
        let result = evaluator.run(leaf.runner, &run, &leaf.env, &mut partial, &mut |successor| {
            if !is_complete(successor) || successor.iter().flatten().any(contains_lazy) {
                return Err(stopped());
            }
            steps.push(successor.iter().flatten().cloned().collect());
            Ok(())
        });
        if result.is_err() || evaluator.composed_count.get() > 0 {
            return false;
        }
        if matches!(*leaf.typed.borrow(), LeafTyped::Untried) && !steps.is_empty() {
            let mut typed_steps = vec![];
            let typed = match compile_action(evaluator, leaf.node, &leaf.env, state, &[]) {
                Some(typed)
                    if typed.run(state, &mut typed_steps).is_ok()
                        && typed_steps.len() == steps.len()
                        && typed_steps.iter().zip(steps.iter()).all(|(typed_step, step)| is_same_successor(typed_step, step)) =>
                {
                    LeafTyped::Armed(typed)
                }
                _ => LeafTyped::Disabled,
            };
            *leaf.typed.borrow_mut() = typed;
        }
        true
    }

    fn get_leaf_steps(&self, position: usize, state: &Rc<[Value]>) -> Option<std::cell::RefMut<'_, LeafSteps>> {
        let mut leaf_steps = self.leaf_steps.borrow_mut();
        if !leaf_steps.state.as_ref().is_some_and(|known| Rc::ptr_eq(known, state)) {
            leaf_steps.state = Some(state.clone());
            leaf_steps.generated.fill(None);
        }
        if leaf_steps.generated[position].is_none() {
            let leaf_steps = &mut *leaf_steps;
            leaf_steps.generated[position] = Some(self.leaves[position].as_ref().is_some_and(|leaf| self.generate_leaf(leaf, state, &mut leaf_steps.steps[position])));
        }
        (leaf_steps.generated[position] == Some(true)).then_some(leaf_steps)
    }

    // Tool.java:3060 ends ENABLED's search at the first step of the action that changes the subscript, and the search evaluates the action as generating its steps does.
    fn take_leaf_enabled(&self, position: usize, state: &Rc<[Value]>) -> Option<bool> {
        let LiveExpression::Action(action) = &*self.live_atoms[position] else {
            return None;
        };
        let leaf_steps = self.get_leaf_steps(position, state)?;
        for step in &leaf_steps.steps[position] {
            if !self.atoms.is_unchanged_step(action, state, step).ok()? {
                return Some(true);
            }
        }
        Some(false)
    }

    // LNAction.java:81 compares the step with each step of the atom's action in order. Comparing every variable of each step, rather than those of one split action in its order, is None wherever that order may throw.
    fn take_leaf_edge(&self, position: usize, action: &LiveAction, state: &Rc<[Value]>, next: &Rc<[Value]>) -> CheckResult<Option<bool>> {
        let box_subscript = &self.edges.box_subscripts[position];
        if box_subscript.is_none() && self.atoms.is_unchanged_step(action, state, next)? {
            return Ok(Some(false));
        }
        let Some(leaf_steps) = self.get_leaf_steps(position, state) else {
            return Ok(None);
        };
        let mut is_taken = false;
        for step in &leaf_steps.steps[position] {
            let mut is_equal = true;
            for (value, stepped) in next.iter().zip(step.iter()) {
                let Some(is_variable_equal) = compare_like_tlc(value, stepped) else {
                    return Ok(None);
                };
                is_equal &= is_variable_equal;
            }
            if is_equal {
                is_taken = true;
                break;
            }
        }
        Ok(Some(match box_subscript {
            Some(variables) if !is_taken => are_variables_unchanged(variables, state, next)?,
            _ => is_taken,
        }))
    }

    fn holds(&self, position: usize, state: &Rc<[Value]>, next: &Rc<[Value]>) -> CheckResult<bool> {
        let atom = &self.live_atoms[position];
        if let Some(Some(action_position)) = self.leaf_enabled.get(position) {
            return match self.take_leaf_enabled(*action_position, state) {
                Some(is_enabled) => Ok(is_enabled),
                None => self.atoms.holds_state(atom, state),
            };
        }
        if let (LiveExpression::Action(action), Some(Some(_leaf))) = (&**atom, self.leaves.get(position)) {
            return match self.take_leaf_edge(position, action, state, next)? {
                Some(is_taken) => Ok(is_taken),
                None => self.atoms.holds_action(action, state, next),
            };
        }
        {
            let expansion = self.expansion.borrow();
            if expansion.is_taken
                && expansion.state.as_ref().is_some_and(|known| Rc::ptr_eq(known, state))
                && !self.takers[position].is_empty()
            {
                match &**atom {
                    LiveExpression::Action(action) => match &self.edges.box_subscripts[position] {
                        // Tool.java:2760 evaluates A in [A]_e before it compares e in both states.
                        Some(variables) => {
                            if let Some(is_taken) = self.take_edge(position, &expansion.steps, next) {
                                return if is_taken { Ok(true) } else { are_variables_unchanged(variables, state, next) };
                            }
                        }
                        None => {
                            if self.atoms.is_unchanged_step(action, state, next)? {
                                return Ok(false);
                            }
                            if let Some(is_taken) = self.take_edge(position, &expansion.steps, next) {
                                return Ok(is_taken);
                            }
                        }
                    },
                    _ => return Ok(expansion.enabled[position] == 1),
                }
            }
        }
        match &**atom {
            LiveExpression::Action(action) => self.atoms.holds_action(action, state, next),
            _ => self.atoms.holds_state(atom, state),
        }
    }

    fn create_rows(&self, count: usize) -> Vec<i8> {
        vec![-1; count * self.atom_count]
    }

    fn run_check(&self, check: &Check, state: &Rc<[Value]>, row: &mut [i8], offset: usize, next: Option<&Rc<[Value]>>) -> CheckResult<bool> {
        match check {
            Check::Boolean(value) => Ok(*value),
            Check::State { id, position } => {
                if row[offset + id] == -1 {
                    row[offset + id] = i8::from(self.holds(*position, state, state)?);
                }
                Ok(row[offset + id] == 1)
            }
            Check::Action(position) => match next {
                Some(next) => self.holds(*position, state, next),
                None => Ok(false),
            },
            Check::Not(body) => Ok(!self.run_check(body, state, row, offset, next)?),
            Check::And(operands) => {
                for operand in operands {
                    if !self.run_check(operand, state, row, offset, next)? {
                        return Ok(false);
                    }
                }
                Ok(true)
            }
            Check::Or(operands) => {
                for operand in operands {
                    if self.run_check(operand, state, row, offset, next)? {
                        return Ok(true);
                    }
                }
                Ok(false)
            }
            Check::Next(body) => {
                let mut fresh = self.create_rows(1);
                self.run_check(body, next.unwrap_or(state), &mut fresh, 0, None)
            }
            Check::Temporal => Err(tlc_error("TLC cannot evaluate a temporal formula in a single step")),
        }
    }

    fn check_state(
        &self,
        behavior: usize,
        source: &LiveSource,
        row: &mut [i8],
        offset: usize,
        results: &mut [u32],
    ) -> CheckResult<()> {
        let checks = &self.behaviors[behavior].checks.states;
        results.fill(0);
        for (position, check) in checks.iter().enumerate() {
            if self.run_check(check, source.state, row, offset, None)? {
                results[position >> 5] |= 1 << (position & 31);
            }
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn check_action(
        &self,
        behavior: usize,
        source: &LiveSource,
        row: &mut [i8],
        offset: usize,
        successor: &Rc<[Value]>,
        edges: &mut [i8],
        edge_offset: usize,
        results: &mut [u8],
        result_offset: usize,
    ) -> CheckResult<()> {
        let graph = &self.behaviors[behavior];
        for (position, check) in graph.checks.actions.iter().enumerate() {
            let edge = edge_offset + graph.action_ids[position];
            if edges[edge] == -1 {
                edges[edge] = i8::from(self.run_check(check, source.state, row, offset, Some(successor))?);
            }
            results[result_offset + position] = edges[edge] as u8;
        }
        Ok(())
    }

    fn holds_node(&self, behavior: usize, node: usize, state: &Rc<[Value]>, row: &mut [i8], offset: usize) -> CheckResult<bool> {
        match &self.behaviors[behavior].checks.nodes[node] {
            NodeChecks::Checks(checks) => {
                for check in checks {
                    if !self.run_check(check, state, row, offset, None)? {
                        return Ok(false);
                    }
                }
                Ok(true)
            }
            NodeChecks::Literals(literals) => {
                for literal in literals {
                    let cell = offset + (literal >> 1);
                    if row[cell] == -1 {
                        row[cell] = i8::from(self.holds(self.atom_positions[literal >> 1], state, state)?);
                    }
                    if row[cell] != (literal & 1) as i8 {
                        return Ok(false);
                    }
                }
                Ok(true)
            }
        }
    }

    fn is_accepting(tableau: &Tableau, node: usize) -> bool {
        let tableau_node = &tableau.nodes[node];
        tableau_node.particle.is_empty() && tableau_node.successors.len() == 1 && tableau_node.successors[0] == node
    }

    fn get_node_id(&self, behavior: usize, state: usize, tableau_node: usize) -> Option<usize> {
        let graph = &self.behaviors[behavior];
        if graph.solution.tableau.is_none() {
            return Some(state);
        }
        graph.node_ids.get(&(state, tableau_node as i64)).copied()
    }

    fn push_node(&mut self, behavior: usize, state: usize, tableau_node: i64) -> usize {
        let graph = &mut self.behaviors[behavior];
        graph.node_states.push(state);
        graph.node_tableaux.push(tableau_node);
        graph.edge_starts.push(UNWRITTEN);
        graph.edge_counts.push(0);
        graph.self_edges.push(NO_NODE);
        graph.next_siblings.push(NO_NODE);
        let words = graph.state_results.len();
        graph.node_results.resize(graph.node_states.len() * words, 0);
        graph.node_states.len() - 1
    }

    fn link_node(&mut self, behavior: usize, state: usize, tableau_node: i64, node: usize) -> usize {
        let graph = &mut self.behaviors[behavior];
        graph.node_ids.insert((state, tableau_node), node);
        if graph.first_nodes.len() <= state {
            graph.first_nodes.resize(state + 1, NO_NODE);
            graph.last_nodes.resize(state + 1, NO_NODE);
        }
        let last = graph.last_nodes[state];
        if last == NO_NODE {
            graph.first_nodes[state] = node as i64;
        } else {
            graph.next_siblings[last as usize] = node as i64;
        }
        graph.last_nodes[state] = node as i64;
        node
    }

    fn has_state(&self, behavior: usize, state: usize) -> bool {
        let graph = &self.behaviors[behavior];
        graph.is_done.get(state).copied().unwrap_or(false) || graph.first_nodes.get(state).is_some_and(|node| *node != NO_NODE)
    }

    fn record_node(&mut self, behavior: usize, state: usize, tableau_node: usize) -> usize {
        if !self.has_state(behavior, state) {
            self.behaviors[behavior].state_count += 1;
        }
        let node = self.push_node(behavior, state, tableau_node as i64);
        self.link_node(behavior, state, tableau_node as i64, node)
    }

    fn get_state_nodes(&self, behavior: usize, state: usize) -> Vec<usize> {
        let graph = &self.behaviors[behavior];
        let mut nodes = vec![];
        let mut node = graph.first_nodes.get(state).copied().unwrap_or(NO_NODE);
        while node != NO_NODE {
            nodes.push(node as usize);
            node = graph.next_siblings[node as usize];
        }
        nodes
    }

    fn is_written(graph: &BehaviorGraph, node: usize) -> bool {
        graph.edge_starts.get(node).copied().unwrap_or(UNWRITTEN) != UNWRITTEN
    }

    fn write_node(&mut self, behavior: usize, node: usize, targets: &[usize], action_results: &[u8], actions: &[usize]) {
        let graph = &mut self.behaviors[behavior];
        let start = graph.edge_targets.len();
        let action_count = graph.solution.action_checks.len();
        let words = get_action_words(&graph.solution);
        graph.edge_targets.extend_from_slice(targets);
        graph.edge_actions.resize((start + actions.len()) * words, 0);
        for (edge, action) in actions.iter().enumerate() {
            let results = action * action_count;
            for position in 0..action_count {
                if action_results[results + position] == 1 {
                    graph.edge_actions[(start + edge) * words + (position >> 5)] |= 1 << (position & 31);
                }
            }
        }
        graph.edge_starts[node] = start as i64;
        graph.edge_counts[node] = targets.len();
        graph.self_edges[node] = match targets.iter().position(|target| *target == node) {
            Some(position) => (start + position) as i64,
            None => NO_NODE,
        };
    }

    fn insert_successor(&mut self, successors: &[LiveSuccessor], own: &LiveSuccessor, position: usize) -> CheckResult<bool> {
        let length = self.successor_slots.len();
        let candidate = if position == successors.len() { own } else { &successors[position] };
        let mut slot = ((candidate.fingerprint as u32) & 0x7fffffff) as usize % length;
        loop {
            let entry = self.successor_slots[slot];
            if entry == 0 {
                self.successor_slots[slot] = position as u32 + 1;
                return Ok(true);
            }
            let stored_position = entry as usize - 1;
            let stored = if stored_position == successors.len() { own } else { &successors[stored_position] };
            if stored.index == candidate.index && is_same_state(&stored.state, &candidate.state)? {
                return Ok(false);
            }
            slot = (slot + 1) % length;
        }
    }

    fn get_successor_set(&mut self, own: &LiveSuccessor, successors: &[LiveSuccessor]) -> CheckResult<Vec<usize>> {
        let capacity = SUCCESSOR_CAPACITY * self.capacity_multiplier;
        if self.successor_slots.len() == capacity {
            self.successor_slots.fill(0);
        } else {
            self.successor_slots = vec![0; capacity];
        }
        let mut count = 0;
        for position in 0..=successors.len() {
            if count >= self.successor_slots.len() >> 1 {
                let grown = 2 * self.successor_slots.len() + 1;
                let old = std::mem::replace(&mut self.successor_slots, vec![0; grown]);
                for entry in old {
                    if entry != 0 {
                        self.insert_successor(successors, own, entry as usize - 1)?;
                    }
                }
            }
            if self.insert_successor(successors, own, position)? {
                count += 1;
            }
        }
        Ok(self.successor_slots.iter().filter(|entry| **entry != 0).map(|entry| *entry as usize - 1).collect())
    }

    #[allow(clippy::too_many_arguments)]
    fn expand_late(
        &mut self,
        behavior: usize,
        source: &LiveSource,
        node: usize,
        row: &mut [i8],
        offset: usize,
        search: &mut dyn FnMut(&LiveSource, &mut dyn FnMut(Vec<LiveSuccessor>) -> CheckResult<()>) -> CheckResult<()>,
    ) -> CheckResult<()> {
        let index = source.index;
        let words = self.behaviors[behavior].state_results.len();
        let mut results = vec![0u32; words];
        self.check_state(behavior, source, row, offset, &mut results)?;
        self.behaviors[behavior].node_results[node * words..(node + 1) * words].copy_from_slice(&results);
        let tableau_node_index = self.behaviors[behavior].node_tableaux[node] as usize;
        let tableau_successors: Vec<usize> = match &self.behaviors[behavior].solution.tableau {
            Some(tableau) => tableau.nodes[tableau_node_index].successors.clone(),
            None => vec![],
        };
        let action_count = self.behaviors[behavior].checks.actions.len();
        let mut actions: Vec<usize> = vec![];
        let mut successors: Vec<usize> = vec![];
        let mut self_results = vec![0u8; action_count];
        if !tableau_successors.is_empty() {
            let mut edges = vec![-1i8; self.action_id_count];
            self.check_action(behavior, source, row, offset, source.state, &mut edges, 0, &mut self_results, 0)?;
        }
        for next in &tableau_successors {
            if !self.holds_node(behavior, *next, source.state, row, offset)? {
                continue;
            }
            let is_accepting = match &self.behaviors[behavior].solution.tableau {
                Some(tableau) => Self::is_accepting(tableau, *next),
                None => false,
            };
            let graph = &self.behaviors[behavior];
            if is_accepting && graph.error_node.is_none() && graph.solution.models.iter().any(is_empty_model) {
                self.behaviors[behavior].error_node = Some(node);
                return Ok(());
            }
            let existing = self.get_node_id(behavior, index, *next);
            if existing.is_some_and(|existing| successors.contains(&existing)) {
                continue;
            }
            let target = match existing {
                Some(existing) => existing,
                None => self.record_node(behavior, index, *next),
            };
            successors.push(target);
            actions.push(0);
            if existing.is_none() {
                self.expand_late(behavior, source, target, row, offset, search)?;
            }
        }
        let mut action_batches: Vec<Vec<u8>> = vec![self_results];
        let mut step_count = 1;
        let mut batches: Vec<Vec<LiveSuccessor>> = vec![];
        search(source, &mut |next_states| {
            batches.push(next_states);
            Ok(())
        })?;
        for next_states in batches {
            let mut edges = vec![-1i8; next_states.len() * self.action_id_count];
            let mut results = vec![0u8; next_states.len() * action_count];
            for (position, successor) in next_states.iter().enumerate() {
                let mut successor_row = self.create_rows(1);
                self.check_action(
                    behavior,
                    source,
                    row,
                    offset,
                    &successor.state,
                    &mut edges,
                    position * self.action_id_count,
                    &mut results,
                    position * action_count,
                )?;
                let is_done = self.behaviors[behavior].is_done.get(successor.index).copied().unwrap_or(false);
                for next in &tableau_successors {
                    if !self.holds_node(behavior, *next, &successor.state, &mut successor_row, 0)? {
                        continue;
                    }
                    let existing = self.get_node_id(behavior, successor.index, *next);
                    if existing.is_some_and(|existing| successors.contains(&existing)) {
                        continue;
                    }
                    let target = match existing {
                        Some(existing) => existing,
                        None => self.record_node(behavior, successor.index, *next),
                    };
                    successors.push(target);
                    actions.push(step_count + position);
                    if existing.is_none() && is_done {
                        let successor_source = LiveSource { index: successor.index, state: &successor.state };
                        self.expand_late(behavior, &successor_source, target, &mut successor_row, 0, search)?;
                    }
                }
            }
            step_count += next_states.len();
            action_batches.push(results);
        }
        if !successors.is_empty() {
            let action_results: Vec<u8> = action_batches.concat();
            self.write_node(behavior, node, &successors, &action_results, &actions);
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn add_tableau_state(
        &mut self,
        behavior: usize,
        set: &[&LiveSuccessor],
        rows: &mut [i8],
        action_results: &[u8],
        source: &LiveSource,
        search: &mut dyn FnMut(&LiveSource, &mut dyn FnMut(Vec<LiveSuccessor>) -> CheckResult<()>) -> CheckResult<()>,
    ) -> CheckResult<Option<Vec<usize>>> {
        let index = source.index;
        let atom_count = self.atom_count;
        let node_count = self.behaviors[behavior].checks.nodes.len();
        let mut consistency = vec![0u8; node_count * set.len()];
        for node in 0..node_count {
            for (position, successor) in set.iter().enumerate() {
                if self.holds_node(behavior, node, &successor.state, rows, position * atom_count)? {
                    consistency[node * set.len() + position] = 1;
                }
            }
        }
        if !self.has_state(behavior, index) {
            self.behaviors[behavior].state_count += 1;
        }
        let graph = &mut self.behaviors[behavior];
        if graph.is_done.len() <= index {
            graph.is_done.resize(index + 1, false);
        }
        graph.is_done[index] = true;
        // TLC expands the nodes recorded before the loop, not the ones the loop records.
        for node in self.get_state_nodes(behavior, index) {
            let graph = &mut self.behaviors[behavior];
            let words = graph.state_results.len();
            let state_results = graph.state_results.clone();
            graph.node_results[node * words..(node + 1) * words].copy_from_slice(&state_results);
            let tableau_node = graph.node_tableaux[node] as usize;
            let tableau_successors: Vec<usize> = match &graph.solution.tableau {
                Some(tableau) => tableau.nodes[tableau_node].successors.clone(),
                None => vec![],
            };
            let mut successors: Vec<usize> = vec![];
            let mut actions: Vec<usize> = vec![];
            for (position, successor) in set.iter().enumerate() {
                let is_done = self.behaviors[behavior].is_done.get(successor.index).copied().unwrap_or(false);
                for next in &tableau_successors {
                    if consistency[next * set.len() + position] == 0 {
                        continue;
                    }
                    let existing = self.get_node_id(behavior, successor.index, *next);
                    if existing.is_some_and(|existing| successors.contains(&existing)) {
                        continue;
                    }
                    let target = match existing {
                        Some(existing) => existing,
                        None => self.record_node(behavior, successor.index, *next),
                    };
                    successors.push(target);
                    actions.push(position);
                    if existing.is_none() && is_done {
                        let successor_source = LiveSource { index: successor.index, state: &successor.state };
                        self.expand_late(
                            behavior,
                            &successor_source,
                            target,
                            &mut rows[position * atom_count..(position + 1) * atom_count],
                            0,
                            search,
                        )?;
                    }
                }
            }
            self.write_node(behavior, node, &successors, action_results, &actions);
        }
        match self.behaviors[behavior].error_node {
            Some(error_node) => Ok(Some(self.get_state_path(behavior, error_node)?)),
            None => Ok(None),
        }
    }

    fn add_plain_state(&mut self, behavior: usize, set: &[&LiveSuccessor], action_results: &[u8], index: usize) {
        while self.behaviors[behavior].node_states.len() <= index {
            let state = self.behaviors[behavior].node_states.len();
            self.push_node(behavior, state, -1);
        }
        let graph = &mut self.behaviors[behavior];
        let words = graph.state_results.len();
        let state_results = graph.state_results.clone();
        graph.node_results[index * words..(index + 1) * words].copy_from_slice(&state_results);
        let mut successors: Vec<usize> = vec![];
        let mut actions: Vec<usize> = vec![];
        for (position, successor) in set.iter().enumerate() {
            if Self::is_written(graph, successor.index) && successors.contains(&successor.index) {
                continue;
            }
            successors.push(successor.index);
            actions.push(position);
        }
        if !Self::is_written(graph, index) {
            graph.state_count += 1;
        }
        self.write_node(behavior, index, &successors, action_results, &actions);
    }

    fn get_node_successors(graph: &BehaviorGraph, node: usize) -> &[usize] {
        let start = graph.edge_starts[node] as usize;
        &graph.edge_targets[start..start + graph.edge_counts[node]]
    }

    fn get_path(&self, behavior: usize, target: usize) -> CheckResult<Vec<usize>> {
        let graph = &self.behaviors[behavior];
        if graph.initial.contains(&target) {
            return Ok(vec![target]);
        }
        let mut parents: HashMap<usize, i64> = HashMap::new();
        let mut queue: Vec<usize> = vec![];
        for node in &graph.initial {
            if !Self::is_written(graph, *node) {
                continue;
            }
            queue.push(*node);
            parents.insert(*node, -1);
        }
        let mut position = 0;
        while position < queue.len() {
            let current = queue[position];
            for next in Self::get_node_successors(graph, current) {
                if *next == current && graph.solution.tableau.is_some() {
                    continue;
                }
                if *next == target {
                    let mut path = vec![target];
                    let mut node = current as i64;
                    while node != -1 {
                        path.push(node as usize);
                        node = parents.get(&(node as usize)).copied().unwrap_or(-1);
                    }
                    return Ok(path);
                }
                if !Self::is_written(graph, *next) || parents.contains_key(next) {
                    continue;
                }
                parents.insert(*next, current as i64);
                queue.push(*next);
            }
            position += 1;
        }
        Err(tlc_error(&format!("Couldn't re-create liveness trace (path) starting at: {target}")))
    }

    fn get_state_path(&self, behavior: usize, target: usize) -> CheckResult<Vec<usize>> {
        let mut path = self.get_path(behavior, target)?;
        path.reverse();
        let graph = &self.behaviors[behavior];
        Ok(remove_repeats(path.into_iter().map(|node| graph.node_states[node]).collect()))
    }

    pub fn add_initial_state(&mut self, index: usize, state: &Rc<[Value]>) -> CheckResult<()> {
        let mut row = self.create_rows(1);
        self.load_row(index, &mut row);
        for behavior in 0..self.behaviors.len() {
            let initial_count = match &self.behaviors[behavior].solution.tableau {
                Some(tableau) => tableau.initial_count,
                None => {
                    self.behaviors[behavior].initial.push(index);
                    continue;
                }
            };
            for node in 0..initial_count {
                if !self.holds_node(behavior, node, state, &mut row, 0)? {
                    continue;
                }
                let target = match self.get_node_id(behavior, index, node) {
                    Some(existing) => existing,
                    None => self.record_node(behavior, index, node),
                };
                self.behaviors[behavior].initial.push(target);
            }
        }
        self.store_row(index, &row);
        Ok(())
    }

    pub fn add_state(
        &mut self,
        own: &LiveSuccessor,
        successors: &[LiveSuccessor],
        is_expanded: bool,
        search: &mut dyn FnMut(&LiveSource, &mut dyn FnMut(Vec<LiveSuccessor>) -> CheckResult<()>) -> CheckResult<()>,
    ) -> CheckResult<Option<Vec<usize>>> {
        self.start_expansion(&own.state);
        {
            let mut expansion = self.expansion.borrow_mut();
            expansion.is_taken =
                is_expanded && !expansion.has_failed_step && successors.iter().all(|successor| successor.action.is_some());
        }
        let result = self.add_expanded_state(own, successors, search);
        self.expansion.borrow_mut().is_taken = false;
        result
    }

    fn add_expanded_state(
        &mut self,
        own: &LiveSuccessor,
        successors: &[LiveSuccessor],
        search: &mut dyn FnMut(&LiveSource, &mut dyn FnMut(Vec<LiveSuccessor>) -> CheckResult<()>) -> CheckResult<()>,
    ) -> CheckResult<Option<Vec<usize>>> {
        let index = own.index;
        let state = &own.state;
        let positions = self.get_successor_set(own, successors)?;
        let set: Vec<&LiveSuccessor> =
            positions.iter().map(|position| if *position == successors.len() { own } else { &successors[*position] }).collect();
        let mut own_position = set.len();
        // TLC's Worker keeps a step that Next takes back to the state at one level more than the state.
        for (position, successor) in set.iter().enumerate() {
            if successor.index == index && (Rc::ptr_eq(&successor.state, state) || is_same_state(&successor.state, state)?) {
                own_position = position;
                break;
            }
        }
        let mut rows = self.create_rows(if own_position == set.len() { set.len() + 1 } else { set.len() });
        let offset = own_position * self.atom_count;
        let atom_count = self.atom_count;
        for (position, successor) in set.iter().enumerate() {
            self.load_row(successor.index, &mut rows[position * atom_count..(position + 1) * atom_count]);
        }
        if own_position == set.len() {
            self.load_row(index, &mut rows[offset..offset + atom_count]);
        }
        let mut edges = vec![-1i8; set.len() * self.action_id_count];
        let source = LiveSource { index, state };
        for behavior in 0..self.behaviors.len() {
            let action_count = self.behaviors[behavior].checks.actions.len();
            let mut action_results = vec![0u8; set.len() * action_count];
            for (position, successor) in set.iter().enumerate() {
                self.check_action(
                    behavior,
                    &source,
                    &mut rows,
                    offset,
                    &successor.state,
                    &mut edges,
                    position * self.action_id_count,
                    &mut action_results,
                    position * action_count,
                )?;
            }
            let mut state_results = vec![0u32; self.behaviors[behavior].state_results.len()];
            self.check_state(behavior, &source, &mut rows, offset, &mut state_results)?;
            self.behaviors[behavior].state_results = state_results;
            if self.behaviors[behavior].solution.tableau.is_none() {
                self.add_plain_state(behavior, &set, &action_results, index);
                continue;
            }
            if let Some(accepted) = self.add_tableau_state(behavior, &set, &mut rows, &action_results, &source, search)? {
                return Ok(Some(accepted));
            }
        }
        for (position, successor) in set.iter().enumerate() {
            self.store_row(successor.index, &rows[position * atom_count..(position + 1) * atom_count]);
        }
        if own_position == set.len() {
            self.store_row(index, &rows[offset..offset + atom_count]);
        }
        // TLC's Worker#doNextCheckLiveness grows the next SetOfStates only once LiveCheck#addNextState returns, so its rerun for a call stack sees the same order.
        if self.successor_slots.len() > SUCCESSOR_CAPACITY * self.capacity_multiplier {
            self.capacity_multiplier += 1;
        }
        Ok(None)
    }

    pub fn find_violation(&self) -> CheckResult<Option<Lasso>> {
        for behavior in 0..self.behaviors.len() {
            for model in &self.behaviors[behavior].solution.models {
                if let Some(lasso) = self.find_lasso_in_model(behavior, model)? {
                    return Ok(Some(lasso));
                }
            }
        }
        Ok(None)
    }

    fn find_lasso_in_model(&self, behavior: usize, model: &ErrorModel) -> CheckResult<Option<Lasso>> {
        let graph = &self.behaviors[behavior];
        let solution = &graph.solution;
        let words = get_action_words(solution);
        let edge_actions = &graph.edge_actions;
        let targets = &graph.edge_targets;
        let allowed = get_action_mask(solution, &model.eventually_always);
        let node_count = graph.node_states.len();
        let mut links = vec![UNVISITED; node_count];
        let mut roots = vec![NO_NODE; node_count];
        let mut taken = vec![0u32; words];
        let mut is_queued = vec![false; node_count];
        let mut queue: Vec<usize> = Vec::with_capacity(node_count);
        for node in &graph.initial {
            if Self::is_written(graph, *node) && !is_queued[*node] {
                is_queued[*node] = true;
                queue.push(*node);
            }
        }
        let mut stack: Vec<f64> = Vec::with_capacity(1024);
        let mut components: Vec<usize> = vec![];
        let mut component: Vec<usize> = vec![];
        let promise_count = solution.promises.len();
        let is_stuttering = |node: usize| {
            let edge = graph.self_edges[node];
            edge != NO_NODE && has_actions(edge_actions, edge as usize * words, &allowed)
        };
        let is_fulfilled =
            |node: usize, promise: usize| graph.fulfillments[graph.node_tableaux[node] as usize * promise_count + promise] == 1;
        let get_state_result = |node: usize, position: usize| {
            let state_words = graph.state_results.len();
            graph.node_results[node * state_words + (position >> 5)] & (1 << (position & 31)) != 0
        };
        let mut position = 0;
        while position < queue.len() {
            let start_node = queue[position];
            position += 1;
            if links[start_node] != UNVISITED {
                continue;
            }
            stack.clear();
            stack.push(start_node as f64);
            stack.push(UNVISITED as f64);
            stack.push(0.0);
            let mut next_link: i64 = 0;
            while stack.len() >= 3 {
                let low_link = stack.pop().unwrap_or(0.0);
                let location = stack.pop().unwrap_or(0.0);
                let node = stack.pop().unwrap_or(0.0) as usize;
                if location == SCC_MARKER {
                    if links[node] as f64 == low_link {
                        let root = node;
                        let inner_top = components.pop().unwrap_or(root);
                        let mut lasso = None;
                        if inner_top == root && !is_stuttering(inner_top) {
                            links[inner_top] = MAXIMUM_LINK;
                        } else {
                            let mut size = 0;
                            let mut member = inner_top;
                            loop {
                                if size == component.len() {
                                    component.push(member);
                                } else {
                                    component[size] = member;
                                }
                                size += 1;
                                roots[member] = root as i64;
                                links[member] = MAXIMUM_LINK;
                                if member == root {
                                    break;
                                }
                                member = components.pop().unwrap_or(root);
                            }
                            lasso = self.check_component(
                                behavior,
                                model,
                                root,
                                &component[..size],
                                &roots,
                                &allowed,
                                &mut taken,
                                &is_fulfilled,
                                &get_state_result,
                            )?;
                        }
                        if lasso.is_some() {
                            return Ok(lasso);
                        }
                    }
                    if stack.is_empty() {
                        stack.push(low_link);
                    } else {
                        let last = stack.len() - 1;
                        stack[last] = stack[last].min(low_link);
                    }
                    continue;
                }
                if links[node] != UNVISITED {
                    stack.push(low_link.min(links[node] as f64));
                    continue;
                }
                links[node] = next_link;
                stack.push(low_link);
                stack.push(node as f64);
                stack.push(SCC_MARKER);
                components.push(node);
                let mut next_low_link = next_link as f64;
                next_link += 1;
                let start = graph.edge_starts[node] as usize;
                let end = start + graph.edge_counts[node];
                for edge in start..end {
                    let next = targets[edge];
                    if !Self::is_written(graph, next) {
                        continue;
                    }
                    if !has_actions(edge_actions, edge * words, &allowed) {
                        if links[next] == UNVISITED && !is_queued[next] {
                            is_queued[next] = true;
                            queue.push(next);
                        }
                        continue;
                    }
                    if links[next] == UNVISITED {
                        stack.push(next as f64);
                        stack.push(UNVISITED as f64);
                    } else {
                        next_low_link = next_low_link.min(links[next] as f64);
                    }
                }
                stack.push(next_low_link);
            }
        }
        Ok(None)
    }

    #[allow(clippy::too_many_arguments)]
    fn check_component(
        &self,
        behavior: usize,
        model: &ErrorModel,
        root: usize,
        component: &[usize],
        roots: &[i64],
        allowed: &[u32],
        taken: &mut [u32],
        is_fulfilled: &dyn Fn(usize, usize) -> bool,
        get_state_result: &dyn Fn(usize, usize) -> bool,
    ) -> CheckResult<Option<Lasso>> {
        let graph = &self.behaviors[behavior];
        let solution = &graph.solution;
        let words = get_action_words(solution);
        for state_check in &model.infinitely_often_states {
            if !component.iter().any(|member| get_state_result(*member, *state_check)) {
                return Ok(None);
            }
        }
        taken.fill(0);
        for member in component {
            let start = graph.edge_starts[*member] as usize;
            let end = start + graph.edge_counts[*member];
            for edge in start..end {
                if roots.get(graph.edge_targets[edge]).copied() != Some(root as i64) || !has_actions(&graph.edge_actions, edge * words, allowed) {
                    continue;
                }
                for word in 0..words {
                    taken[word] |= graph.edge_actions[edge * words + word];
                }
            }
        }
        for action in &model.infinitely_often_actions {
            if (taken[action >> 5] >> (action & 31)) & 1 == 0 {
                return Ok(None);
            }
        }
        for promise in 0..solution.promises.len() {
            if !component.iter().any(|member| is_fulfilled(*member, promise)) {
                return Ok(None);
            }
        }
        let mut members: Vec<usize> = vec![];
        for member in component {
            if !members.contains(member) {
                members.push(*member);
            }
        }
        let mut members_by_state: Vec<(usize, Vec<usize>)> = vec![];
        for member in &members {
            let state = graph.node_states[*member];
            match members_by_state.iter_mut().find(|entry| entry.0 == state) {
                Some(entry) => entry.1.push(*member),
                None => members_by_state.push((state, vec![*member])),
            }
        }
        let member_set: std::collections::HashSet<usize> = members.iter().copied().collect();
        let state_members: HashMap<usize, Vec<usize>> = members_by_state.into_iter().collect();
        self.get_lasso(behavior, model, root, &member_set, &state_members, allowed, is_fulfilled, get_state_result).map(Some)
    }

    #[allow(clippy::too_many_arguments)]
    fn get_lasso(
        &self,
        behavior: usize,
        model: &ErrorModel,
        root: usize,
        members: &std::collections::HashSet<usize>,
        members_by_state: &HashMap<usize, Vec<usize>>,
        allowed: &[u32],
        is_fulfilled: &dyn Fn(usize, usize) -> bool,
        get_state_result: &dyn Fn(usize, usize) -> bool,
    ) -> CheckResult<Lasso> {
        let graph = &self.behaviors[behavior];
        let solution = &graph.solution;
        let words = get_action_words(solution);
        let get_action = |node: usize, edge: usize, position: usize| {
            (graph.edge_actions[(graph.edge_starts[node] as usize + edge) * words + (position >> 5)] >> (position & 31)) & 1 == 1
        };
        let is_allowed = |node: usize, edge: usize| has_actions(&graph.edge_actions, (graph.edge_starts[node] as usize + edge) * words, allowed);
        let prefix = self.get_state_path(behavior, root)?;
        let mut cycle_stack: Vec<usize> = vec![];
        let mut seen: std::collections::HashSet<usize> = std::collections::HashSet::new();
        seen.insert(root);
        let mut state_done = vec![false; model.infinitely_often_states.len()];
        let mut action_done = vec![false; model.infinitely_often_actions.len()];
        let mut promise_done = vec![false; solution.promises.len()];
        let mut remaining_count = state_done.len() + action_done.len() + promise_done.len();
        let mut current_node = root;
        while remaining_count > 0 {
            let count_at_start = remaining_count;
            loop {
                for (slot, position) in model.infinitely_often_states.iter().enumerate() {
                    if !state_done[slot] && get_state_result(current_node, *position) {
                        state_done[slot] = true;
                        remaining_count -= 1;
                    }
                }
                for (position, done) in promise_done.iter_mut().enumerate() {
                    if !*done && is_fulfilled(current_node, position) {
                        *done = true;
                        remaining_count -= 1;
                    }
                }
                if remaining_count == 0 {
                    break;
                }
                let mut last_next: i64 = -1;
                let mut unvisited_next: i64 = -1;
                let count_before_actions = remaining_count;
                let mut is_taken = false;
                for (edge, next) in Self::get_node_successors(graph, current_node).iter().enumerate() {
                    let next = *next;
                    if graph.node_states.get(next).is_some_and(|state| members_by_state.contains_key(state)) {
                        if !members.contains(&next) || !is_allowed(current_node, edge) {
                            continue;
                        }
                        last_next = next as i64;
                        for (slot, position) in model.infinitely_often_actions.iter().enumerate() {
                            if !action_done[slot] && get_action(current_node, edge, *position) {
                                action_done[slot] = true;
                                remaining_count -= 1;
                            }
                        }
                    }
                    if remaining_count < count_before_actions {
                        cycle_stack.push(current_node);
                        current_node = next;
                        seen.clear();
                        is_taken = true;
                        break;
                    }
                    if members.contains(&next) && !seen.contains(&next) {
                        unvisited_next = next as i64;
                    }
                }
                if is_taken {
                    break;
                }
                if remaining_count < count_at_start {
                    if last_next == -1 {
                        return Err(tlc_error("TLC failed to build the counterexample of a liveness property"));
                    }
                    cycle_stack.push(current_node);
                    current_node = last_next as usize;
                    seen.clear();
                    break;
                }
                while unvisited_next == -1 {
                    let Some(previous) = cycle_stack.pop() else {
                        return Err(tlc_error("TLC failed to build the counterexample of a liveness property"));
                    };
                    current_node = previous;
                    unvisited_next = Self::get_node_successors(graph, previous)
                        .iter()
                        .find(|next| members.contains(next) && !seen.contains(next))
                        .map_or(-1, |next| *next as i64);
                }
                cycle_stack.push(current_node);
                current_node = unvisited_next as usize;
                seen.insert(unvisited_next as usize);
            }
        }
        let mut postfix = self.get_closing_path(behavior, root, current_node, members_by_state, &is_allowed)?;
        for position in (0..cycle_stack.len()).rev() {
            let state = graph.node_states[cycle_stack[position]];
            if postfix.last() != Some(&state) {
                postfix.push(state);
            }
        }
        let cycle_state = *prefix.last().unwrap_or(&0);
        if postfix.last() == Some(&cycle_state) {
            postfix.pop();
        }
        postfix.reverse();
        let mut cycle = vec![cycle_state];
        cycle.extend(postfix);
        Ok(Lasso { prefix: prefix[..prefix.len() - 1].to_vec(), cycle, is_cycle_constrained: is_cycle_constrained(solution) })
    }

    fn get_closing_path(
        &self,
        behavior: usize,
        root: usize,
        end: usize,
        members_by_state: &HashMap<usize, Vec<usize>>,
        is_allowed: &dyn Fn(usize, usize) -> bool,
    ) -> CheckResult<Vec<usize>> {
        if end == root {
            return Ok(vec![]);
        }
        let graph = &self.behaviors[behavior];
        let start = graph.node_states[end];
        let mut parents: HashMap<usize, i64> = HashMap::new();
        let mut seen: std::collections::HashSet<usize> = std::collections::HashSet::new();
        seen.insert(start);
        let mut inner_queue: Vec<(usize, i64)> = vec![];
        let mut state = start;
        let mut parent: i64 = -1;
        let mut position = 0;
        loop {
            if let Some(nodes) = members_by_state.get(&state) {
                for node in nodes {
                    for (edge, next) in Self::get_node_successors(graph, *node).iter().enumerate() {
                        if *next == *node || !is_allowed(*node, edge) {
                            continue;
                        }
                        if *next == root {
                            let mut path = vec![];
                            let mut item = state;
                            let mut item_parent = parent;
                            while item != start {
                                path.push(item);
                                item = item_parent as usize;
                                item_parent = parents.get(&item).copied().unwrap_or(-1);
                            }
                            path.push(start);
                            return Ok(path);
                        }
                        let Some(&next_state) = graph.node_states.get(*next) else {
                            continue;
                        };
                        if !members_by_state.contains_key(&next_state) || seen.contains(&next_state) {
                            continue;
                        }
                        seen.insert(next_state);
                        inner_queue.push((next_state, state as i64));
                    }
                }
            }
            parents.insert(state, parent);
            let Some(item) = inner_queue.get(position) else {
                return Err(tlc_error("TLC failed to build the counterexample of a liveness property"));
            };
            state = item.0;
            parent = item.1;
            position += 1;
        }
    }
}
