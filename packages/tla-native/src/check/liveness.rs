use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::rc::Rc;

use super::compile::{Builtin, Callee, Level, Node, NodeKind};
use super::errors::{tlc_error, unsupported, CheckResult};
use super::tlc_order::OrderedModule;
use super::typed::{compile_enabled, compile_predicate, TypedCheck};
use super::{format_location, get_written_call_name};
use super::eval::{create_thunk, get_binding, get_closure_env, push, Binding, Env, EvalState, Evaluator, LetCache, StateRef, Thunk};
use super::tableau::{
    create_boolean, create_junction, create_pair, create_unary, get_live_level, JunctionKind, Live, LiveAction, LiveEnabled,
    LiveExpression, LiveState, UnaryKind,
};
use super::value::{values_equal, Value};

const MAXIMUM_EXPANSION_DEPTH: usize = 100;

pub struct ExpandedItem {
    pub node: &'static Node,
    pub env: Env,
    pub name: Option<String>,
    pub module: &'static str,
}

pub struct TemporalProperty {
    pub name: String,
    pub node: &'static Node,
    pub env: Env,
}

pub fn create_tautology_error() -> super::errors::CheckError {
    tlc_error("Temporal formula is a tautology (its negation is unsatisfiable).")
}

fn create_cannot_handle_error(node: &'static Node) -> super::errors::CheckError {
    tlc_error(&format!("TLC cannot handle the temporal formula at line {}", node.location.line))
}

pub struct LiveConverter<'e> {
    evaluator: &'e Evaluator,
    definition_thunks: RefCell<Vec<Rc<Thunk>>>,
    expansion_depth: Cell<usize>,
}

impl<'e> LiveConverter<'e> {
    pub fn new(evaluator: &'e Evaluator) -> LiveConverter<'e> {
        LiveConverter { evaluator, definition_thunks: RefCell::new(vec![]), expansion_depth: Cell::new(0) }
    }

    fn is_definition_thunk(&self, thunk: &Rc<Thunk>) -> bool {
        self.definition_thunks.borrow().iter().any(|known| Rc::ptr_eq(known, thunk))
    }

    pub fn bind_let_definitions(&self, definitions: &'static [super::compile::LetDefinition], env: &Env) -> Env {
        let bound = self.evaluator.bind_let(definitions, env, LetCache::Never);
        let mut current = bound.clone();
        for _definition in definitions {
            let Some(node) = current else {
                break;
            };
            if let Binding::Thunk(thunk) = &node.binding {
                self.definition_thunks.borrow_mut().push(thunk.clone());
            }
            current = node.parent.clone();
        }
        bound
    }

    fn bind_uncached_arguments(&self, args: &'static [Node], env: &Env, target: Env) -> Env {
        let mut bound = target;
        for argument in args.iter() {
            let binding = match &argument.kind {
                NodeKind::Lambda { .. } | NodeKind::OperatorReference(_) | NodeKind::Value(_) | NodeKind::Literal(_) | NodeKind::Local(_) => {
                    self.evaluator.bind_argument(argument, env)
                }
                _ => Binding::Thunk(create_thunk(argument, env.clone(), false)),
            };
            bound = push(&bound, binding);
        }
        bound
    }

    pub fn get_level(&self, node: &'static Node, env: &Env) -> Level {
        match &node.kind {
            NodeKind::Local(index) => match get_binding(env, *index) {
                Binding::Thunk(thunk) => node.level.max(self.get_level(thunk.node, &thunk.env)),
                Binding::Operator(closure) if closure.arity == 0 => node.level.max(closure.body.level),
                _ => node.level,
            },
            _ => node.level,
        }
    }

    fn evaluate_constant(&self, node: &'static Node, env: &Env) -> CheckResult<Value> {
        self.evaluator.evaluate(node, env, &EvalState::constant())
    }

    fn to_atom(&self, node: &'static Node, env: &Env, level: Level) -> CheckResult<Live> {
        let atom_level = if level == Level::Constant { self.get_level(node, env) } else { level };
        if atom_level == Level::Constant {
            let Value::Bool(value) = self.evaluate_constant(node, env)? else {
                return Err(tlc_error("TLC expected a boolean value, but did not find one."));
            };
            return Ok(create_boolean(value));
        }
        if atom_level == Level::State {
            return Ok(Rc::new(LiveExpression::State(LiveState { node, env: env.clone(), typed: TypedCheck::default() })));
        }
        if let NodeKind::Action { is_angle: true, action, subscript } = &node.kind {
            return Ok(Rc::new(LiveExpression::Action(LiveAction {
                node: action,
                subscript: Some(subscript),
                subscript_variables: self.evaluator.get_subscript_variables(subscript),
                env: env.clone(),
                enabled: None,
                typed: TypedCheck::default(),
            })));
        }
        Ok(Rc::new(LiveExpression::Action(LiveAction { node, subscript: None, subscript_variables: None, env: env.clone(), enabled: None, typed: TypedCheck::default() })))
    }

    fn expand(&self, body: &'static Node, body_env: &Env, node: &'static Node, env: &Env) -> CheckResult<Live> {
        if self.expansion_depth.get() >= MAXIMUM_EXPANSION_DEPTH {
            return Err(unsupported("TLC's stack overflow while expanding a temporal formula"));
        }
        self.expansion_depth.set(self.expansion_depth.get() + 1);
        let result = self.convert(body, body_env);
        self.expansion_depth.set(self.expansion_depth.get() - 1);
        let result = result?;
        let level = get_live_level(&result);
        // Deviation from TLC: Liveness#astToLive takes a temporal call with a constant body for an action, which classifyExpr rejects.
        let is_constant_temporal = level == Level::Constant && self.get_level(node, env) > Level::Action;
        if level > Level::Action || is_constant_temporal {
            return Ok(result);
        }
        self.to_atom(node, env, level)
    }

    fn convert_call(&self, node: &'static Node, env: &Env) -> CheckResult<Live> {
        let (body, body_env, is_recursive) = match &node.kind {
            NodeKind::Local(index) => match get_binding(env, *index) {
                Binding::Thunk(thunk) if self.is_definition_thunk(thunk) => {
                    let thunk = thunk.clone();
                    return self.expand_call(node, env, false, || self.expand(thunk.node, &thunk.env, node, env));
                }
                Binding::Operator(closure) if closure.arity == 0 => (closure.body, get_closure_env(closure), closure.is_recursive),
                _ => return self.to_call_atom(node, env),
            },
            NodeKind::Definition(id) => {
                let definition = &self.evaluator.definitions[*id];
                if definition.is_function || definition.level == Level::Constant {
                    return self.to_call_atom(node, env);
                }
                (definition.body, None, definition.taint.is_recursive())
            }
            NodeKind::Call { callee, args, .. } => {
                let (body, target, is_recursive) = match callee {
                    Callee::Definition(id) => {
                        let definition = &self.evaluator.definitions[*id];
                        (definition.body, None, definition.taint.is_recursive())
                    }
                    Callee::Local(index) => match get_binding(env, *index) {
                        Binding::Operator(closure) if closure.arity == args.len() => {
                            (closure.body, get_closure_env(closure), closure.is_recursive)
                        }
                        _ => return self.to_call_atom(node, env),
                    },
                };
                (body, self.bind_uncached_arguments(args, env, target), is_recursive)
            }
            _ => return self.to_call_atom(node, env),
        };
        if is_recursive && self.get_level(node, env) <= Level::Action {
            return self.to_call_atom(node, env);
        }
        self.expand_call(node, env, is_recursive, || self.expand(body, &body_env, node, env))
    }

    fn to_call_atom(&self, node: &'static Node, env: &Env) -> CheckResult<Live> {
        let level = self.get_level(node, env);
        if level > Level::Action {
            return Err(create_cannot_handle_error(node));
        }
        self.to_atom(node, env, level)
    }

    fn expand_call(
        &self,
        node: &'static Node,
        env: &Env,
        is_recursive: bool,
        expand_body: impl FnOnce() -> CheckResult<Live>,
    ) -> CheckResult<Live> {
        match expand_body() {
            Err(error) if error.is_evaluation() && !is_recursive => self.to_call_atom(node, env),
            result => result,
        }
    }

    fn convert_quantifier(&self, node: &'static Node, env: &Env) -> CheckResult<Live> {
        let NodeKind::Quantified { is_exists, bounds, body } = &node.kind else {
            return Err(unsupported("a malformed quantifier"));
        };
        let level = self.get_level(node, env);
        let mut operands = vec![];
        let result = self.evaluator.for_each_binding(bounds, env, &EvalState::constant(), |bound_env: &Env| {
            operands.push(self.convert(body, bound_env)?);
            Ok(false)
        });
        if let Err(error) = result {
            if !error.is_evaluation() {
                return Err(error);
            }
            if level <= Level::Action {
                return self.to_atom(node, env, level);
            }
            return Err(create_cannot_handle_error(node));
        }
        if operands.is_empty() {
            return Ok(create_boolean(!is_exists));
        }
        let kind = if *is_exists { JunctionKind::Or } else { JunctionKind::And };
        self.to_whole(node, env, create_junction(kind, operands))
    }

    fn to_whole(&self, node: &'static Node, env: &Env, parts: Live) -> CheckResult<Live> {
        let level = get_live_level(&parts);
        if level > Level::Action {
            return Ok(parts);
        }
        self.to_atom(node, env, level)
    }

    pub fn convert(&self, node: &'static Node, env: &Env) -> CheckResult<Live> {
        let level = self.get_level(node, env);
        match &node.kind {
            NodeKind::Let { definitions, body } => {
                let bound = self.bind_let_definitions(definitions, env);
                return self.convert(body, &bound);
            }
            NodeKind::Builtin { builtin: Builtin::Not, args } => {
                let body = self.convert(&args[0], env)?;
                return self.to_whole(node, env, create_unary(UnaryKind::Not, body));
            }
            NodeKind::Builtin { builtin: Builtin::Implies, args } => {
                let left = create_unary(UnaryKind::Not, self.convert(&args[0], env)?);
                let right = self.convert(&args[1], env)?;
                return self.to_whole(node, env, create_pair(JunctionKind::Or, left, right));
            }
            NodeKind::Junction { is_and, operands, .. } => {
                let mut converted = Vec::with_capacity(operands.len());
                for operand in operands.iter() {
                    converted.push(self.convert(operand, env)?);
                }
                let kind = if *is_and { JunctionKind::And } else { JunctionKind::Or };
                return self.to_whole(node, env, create_junction(kind, converted));
            }
            NodeKind::Quantified { .. } => return self.convert_quantifier(node, env),
            NodeKind::If(nodes) => {
                if self.get_level(&nodes[0], env) == Level::Constant {
                    if let Value::Bool(condition) = self.evaluate_constant(&nodes[0], env)? {
                        return self.convert(if condition { &nodes[1] } else { &nodes[2] }, env);
                    }
                }
                let condition = self.convert(&nodes[0], env)?;
                let consequent = create_pair(JunctionKind::And, condition.clone(), self.convert(&nodes[1], env)?);
                let alternative =
                    create_pair(JunctionKind::And, create_unary(UnaryKind::Not, condition), self.convert(&nodes[2], env)?);
                return self.to_whole(node, env, create_pair(JunctionKind::Or, consequent, alternative));
            }
            _ => {}
        }
        if level <= Level::Action {
            return match &node.kind {
                NodeKind::Local(_) | NodeKind::Definition(_) | NodeKind::Call { .. } => self.convert_call(node, env),
                _ => self.to_atom(node, env, level),
            };
        }
        match &node.kind {
            NodeKind::Local(_) | NodeKind::Definition(_) | NodeKind::Call { .. } => self.convert_call(node, env),
            NodeKind::LeadsTo(operands) => {
                let left = create_unary(UnaryKind::Not, self.convert(&operands[0], env)?);
                let right = create_unary(UnaryKind::Eventually, self.convert(&operands[1], env)?);
                Ok(create_unary(UnaryKind::Always, create_pair(JunctionKind::Or, left, right)))
            }
            NodeKind::Always(inner) => Ok(create_unary(UnaryKind::Always, self.convert(inner, env)?)),
            NodeKind::Eventually(inner) => Ok(create_unary(UnaryKind::Eventually, self.convert(inner, env)?)),
            NodeKind::Fairness { is_strong, step, enabled } => {
                let NodeKind::Action { action, subscript, .. } = &step.kind else {
                    return Err(unsupported("a malformed fairness step"));
                };
                let enabled: Live =
                    Rc::new(LiveExpression::Enabled(LiveEnabled { step: enabled.as_deref().unwrap_or(step), env: env.clone(), typed: TypedCheck::default() }));
                let disabled = create_unary(UnaryKind::Not, enabled.clone());
                let taken: Live = Rc::new(LiveExpression::Action(LiveAction {
                    node: action,
                    subscript: Some(subscript),
                    subscript_variables: self.evaluator.get_subscript_variables(subscript),
                    env: env.clone(),
                    enabled: Some(enabled),
                    typed: TypedCheck::default(),
                }));
                if !is_strong {
                    return Ok(create_unary(
                        UnaryKind::Always,
                        create_unary(UnaryKind::Eventually, create_pair(JunctionKind::Or, disabled, taken)),
                    ));
                }
                Ok(create_pair(
                    JunctionKind::Or,
                    create_unary(UnaryKind::Eventually, create_unary(UnaryKind::Always, disabled)),
                    create_unary(UnaryKind::Always, create_unary(UnaryKind::Eventually, taken)),
                ))
            }
            _ => Err(create_cannot_handle_error(node)),
        }
    }

    pub fn expand_temporal(
        &self,
        node: &'static Node,
        env: &Env,
        module: &'static str,
        name: Option<String>,
        is_substituted: bool,
        expanding: &mut Vec<usize>,
        ordered: &HashMap<&'static str, OrderedModule>,
        items: &mut Vec<ExpandedItem>,
    ) -> CheckResult<()> {
        match &node.kind {
            NodeKind::StateHoisted { node: inner, .. } => {
                return self.expand_temporal(inner, env, module, name, is_substituted, expanding, ordered, items);
            }
            NodeKind::Junction { is_and: true, operands, .. } => {
                for operand in operands.iter() {
                    let operand_name = format_location(ordered, &operand.location, module)?;
                    self.expand_temporal(operand, env, module, Some(operand_name), is_substituted, expanding, ordered, items)?;
                }
                return Ok(());
            }
            NodeKind::Let { definitions, body } => {
                let bound = self.bind_let_definitions(definitions, env);
                return self.expand_temporal(body, &bound, module, name, is_substituted, expanding, ordered, items);
            }
            NodeKind::Local(index) => match get_binding(env, *index) {
                Binding::Thunk(thunk) if self.is_definition_thunk(thunk) => {
                    let thunk = thunk.clone();
                    return self.expand_temporal(thunk.node, &thunk.env, module, name, is_substituted, expanding, ordered, items);
                }
                Binding::Operator(closure) if closure.arity == 0 => {
                    let closure_module = if closure.module.is_empty() { module } else { closure.module };
                    let closure_env = get_closure_env(closure);
                    return self.expand_temporal(
                        closure.body,
                        &closure_env,
                        closure_module,
                        Some(closure.name.to_string()),
                        is_substituted,
                        expanding,
                        ordered,
                        items,
                    );
                }
                _ => {}
            },
            NodeKind::Definition(id) => {
                let definition = &self.evaluator.definitions[*id];
                if !definition.is_function && definition.level != Level::Constant {
                    if expanding.contains(id) {
                        return Err(unsupported("TLC's stack overflow while expanding a temporal formula"));
                    }
                    expanding.push(*id);
                    let part_name = match get_written_call_name(ordered, node, module) {
                        Ok(written_name) if written_name.contains('!') => written_name,
                        _ => definition.name.to_string(),
                    };
                    let result = self.expand_temporal(
                        definition.body,
                        &None,
                        definition.module,
                        Some(part_name),
                        is_substituted || definition.is_substituted,
                        expanding,
                        ordered,
                        items,
                    );
                    expanding.pop();
                    return result;
                }
            }
            NodeKind::Call { callee, args, .. } if !is_substituted => {
                let resolved = match callee {
                    Callee::Definition(id) => {
                        let definition = &self.evaluator.definitions[*id];
                        (!definition.taint.is_recursive() && definition.arities.len() == args.len())
                            .then_some((definition.body, None, definition.module, definition.is_substituted))
                    }
                    Callee::Local(index) => match get_binding(env, *index) {
                        Binding::Operator(closure) if closure.arity == args.len() && !closure.is_recursive => Some((
                            closure.body,
                            get_closure_env(closure),
                            if closure.module.is_empty() { module } else { closure.module },
                            false,
                        )),
                        _ => None,
                    },
                };
                if let Some((body, target, callee_module, is_callee_substituted)) = resolved {
                    if !matches!(body.kind, NodeKind::Literal(_) | NodeKind::Value(_)) {
                        let callee_name = get_written_call_name(ordered, node, module)?;
                        let bound = self.bind_uncached_arguments(args, env, target);
                        return self.expand_temporal(body, &bound, callee_module, Some(callee_name), is_callee_substituted, expanding, ordered, items);
                    }
                }
            }
            NodeKind::Quantified { is_exists: false, bounds, body } => {
                if bounds.iter().all(|bound| self.get_level(&bound.set, env) == Level::Constant) {
                    let count = items.len();
                    let body_name = format_location(ordered, &body.location, module)?;
                    self.evaluator.for_each_binding(bounds, env, &EvalState::constant(), |bound_env: &Env| {
                        self.expand_temporal(body, bound_env, module, Some(body_name.clone()), is_substituted, expanding, ordered, items)?;
                        Ok(false)
                    })?;
                    if items.len() == count {
                        return Err(create_tautology_error());
                    }
                    return Ok(());
                }
            }
            _ => {}
        }
        items.push(ExpandedItem { node, env: env.clone(), name, module });
        Ok(())
    }
}

pub fn get_live_formula(
    converter: &LiveConverter,
    properties: &[TemporalProperty],
    temporals: &[(&'static Node, Env)],
) -> CheckResult<Live> {
    let mut fairness = Vec::with_capacity(temporals.len());
    for (node, env) in temporals {
        fairness.push(converter.convert(node, env)?);
    }
    let mut negations = Vec::with_capacity(properties.len());
    for property in properties {
        negations.push(create_unary(UnaryKind::Not, converter.convert(property.node, &property.env)?));
    }
    let violation = if negations.len() == 1 { negations.pop().unwrap_or_else(|| create_boolean(false)) } else { create_junction(JunctionKind::Or, negations) };
    if fairness.is_empty() {
        return Ok(violation);
    }
    fairness.push(violation);
    Ok(create_junction(JunctionKind::And, fairness))
}

pub struct LiveAtoms<'e> {
    pub evaluator: &'e Evaluator,
    current: RefCell<Option<(Rc<[Value]>, u64)>>,
    pub is_side_effect_free: bool,
    befores: RefCell<Vec<SubscriptValue>>,
    afters: RefCell<Vec<SubscriptValue>>,
    guards: RefCell<Vec<GuardValue>>,
}

struct SubscriptValue {
    subscript: *const Node,
    env: Env,
    state: Rc<[Value]>,
    value: Value,
}

struct GuardValue {
    node: *const Node,
    env: Env,
    state: Rc<[Value]>,
    value: bool,
}

pub fn are_variables_unchanged(variables: &[usize], state: &[Value], next: &[Value]) -> CheckResult<bool> {
    for variable in variables {
        if !values_equal(&state[*variable], &next[*variable])? {
            return Ok(false);
        }
    }
    Ok(true)
}

fn is_same_env(left: &Env, right: &Env) -> bool {
    match (left, right) {
        (None, None) => true,
        (Some(left), Some(right)) => Rc::ptr_eq(left, right),
        _ => false,
    }
}

impl<'e> LiveAtoms<'e> {
    pub fn new(evaluator: &'e Evaluator) -> LiveAtoms<'e> {
        LiveAtoms {
            evaluator,
            current: RefCell::new(None),
            is_side_effect_free: evaluator.is_side_effect_free(),
            befores: RefCell::new(vec![]),
            afters: RefCell::new(vec![]),
            guards: RefCell::new(vec![]),
        }
    }

    pub fn enter_state(&self, state: &Rc<[Value]>) {
        let mut current = self.current.borrow_mut();
        if let Some((known, epoch)) = current.as_ref() {
            if Rc::ptr_eq(known, state) && *epoch == self.evaluator.get_state_epoch() {
                return;
            }
        }
        let epoch = self.evaluator.begin_state();
        *current = Some((state.clone(), epoch));
    }

    pub fn holds_state(&self, atom: &LiveExpression, state: &Rc<[Value]>) -> CheckResult<bool> {
        match atom {
            LiveExpression::State(atom) => atom.typed.holds(|widened| compile_predicate(self.evaluator, atom.node, &atom.env, state, widened), state, state, || {
                self.enter_state(state);
                let eval_state = EvalState { current: StateRef::Full(state), next: StateRef::Empty, is_primed: false };
                match self.evaluator.evaluate(atom.node, &atom.env, &eval_state)? {
                    Value::Bool(value) => Ok(value),
                    _ => Err(tlc_error("A state predicate was evaluated to a non-boolean value.")),
                }
            }),
            LiveExpression::Enabled(atom) => atom.typed.holds(|widened| compile_enabled(self.evaluator, atom.step, &atom.env, state, widened), state, state, || {
                self.enter_state(state);
                self.evaluator.is_enabled(atom.step, &atom.env, state)
            }),
            _ => Err(unsupported("a malformed state atom")),
        }
    }

    pub fn holds_action(&self, atom: &LiveAction, state: &Rc<[Value]>, next: &Rc<[Value]>) -> CheckResult<bool> {
        if self.is_unchanged_step(atom, state, next)? {
            return Ok(false);
        }
        atom.typed.holds(|widened| compile_predicate(self.evaluator, atom.node, &atom.env, state, widened), state, next, || self.evaluate_action(atom, state, next))
    }

    fn evaluate_action(&self, atom: &LiveAction, state: &Rc<[Value]>, next: &Rc<[Value]>) -> CheckResult<bool> {
        let is_key = |guard: &GuardValue| std::ptr::eq(guard.node, atom.node) && is_same_env(&guard.env, &atom.env);
        if let Some(guard) = self.guards.borrow().iter().find(|guard| is_key(guard)) {
            if Rc::ptr_eq(&guard.state, state) {
                return Ok(guard.value);
            }
        }
        self.enter_state(state);
        let eval_state = EvalState { current: StateRef::Full(state), next: StateRef::Full(next), is_primed: false };
        let (Value::Bool(value), did_read) = self.evaluator.evaluate_reading_next(atom.node, &atom.env, &eval_state)? else {
            return Err(tlc_error("Encountered an action predicate that's not a boolean."));
        };
        if self.is_side_effect_free && !did_read {
            let mut guards = self.guards.borrow_mut();
            match guards.iter_mut().find(|guard| is_key(guard)) {
                Some(guard) => {
                    guard.state = state.clone();
                    guard.value = value;
                }
                None => guards.push(GuardValue { node: atom.node, env: atom.env.clone(), state: state.clone(), value }),
            }
        }
        Ok(value)
    }

    pub fn is_unchanged_step(&self, atom: &LiveAction, state: &Rc<[Value]>, next: &Rc<[Value]>) -> CheckResult<bool> {
        let Some(subscript) = atom.subscript else {
            return Ok(false);
        };
        if let Some(variables) = &atom.subscript_variables {
            return are_variables_unchanged(variables, state, next);
        }
        let before = self.evaluate_subscript(subscript, &atom.env, state, &self.befores)?;
        let after = self.evaluate_subscript(subscript, &atom.env, next, &self.afters)?;
        values_equal(&before, &after)
    }

    fn evaluate_subscript(
        &self,
        subscript: &'static Node,
        env: &Env,
        state: &Rc<[Value]>,
        slots: &RefCell<Vec<SubscriptValue>>,
    ) -> CheckResult<Value> {
        let is_global = matches!(subscript.kind, NodeKind::Definition(_));
        let position = slots
            .borrow()
            .iter()
            .position(|slot| std::ptr::eq(slot.subscript, subscript) && (is_global || is_same_env(&slot.env, env)));
        if let Some(position) = position {
            let slot = &slots.borrow()[position];
            if Rc::ptr_eq(&slot.state, state) {
                return Ok(slot.value.clone());
            }
        }
        self.enter_state(state);
        let value = self.evaluator.evaluate(
            subscript,
            env,
            &EvalState { current: StateRef::Full(state), next: StateRef::Empty, is_primed: false },
        )?;
        if self.is_side_effect_free {
            let slot = SubscriptValue { subscript, env: env.clone(), state: state.clone(), value: value.clone() };
            match position {
                Some(position) => slots.borrow_mut()[position] = slot,
                None => slots.borrow_mut().push(slot),
            }
        }
        Ok(value)
    }
}

fn get_next_position(path: &[Rc<[Value]>], cycle_start: usize, position: usize) -> usize {
    if position + 1 < path.len() {
        position + 1
    } else {
        cycle_start
    }
}

pub fn evaluate_on_lasso(
    expression: &LiveExpression,
    path: &[Rc<[Value]>],
    cycle_start: usize,
    position: usize,
    atoms: &LiveAtoms,
) -> CheckResult<bool> {
    match expression {
        LiveExpression::Not(body) => Ok(!evaluate_on_lasso(body, path, cycle_start, position, atoms)?),
        LiveExpression::And(operands) => {
            for operand in operands {
                if !evaluate_on_lasso(operand, path, cycle_start, position, atoms)? {
                    return Ok(false);
                }
            }
            Ok(true)
        }
        LiveExpression::Or(operands) => {
            for operand in operands {
                if evaluate_on_lasso(operand, path, cycle_start, position, atoms)? {
                    return Ok(true);
                }
            }
            Ok(false)
        }
        LiveExpression::Next(body) => {
            evaluate_on_lasso(body, path, cycle_start, get_next_position(path, cycle_start, position), atoms)
        }
        LiveExpression::Always(body) => {
            for index in position.min(cycle_start)..path.len() {
                if !evaluate_on_lasso(body, path, cycle_start, index, atoms)? {
                    return Ok(false);
                }
            }
            Ok(true)
        }
        LiveExpression::Eventually(body) => {
            for index in position.min(cycle_start)..path.len() {
                if evaluate_on_lasso(body, path, cycle_start, index, atoms)? {
                    return Ok(true);
                }
            }
            Ok(false)
        }
        LiveExpression::Boolean(value) => Ok(*value),
        LiveExpression::State(_) | LiveExpression::Enabled(_) => atoms.holds_state(expression, &path[position]),
        LiveExpression::Action(atom) => {
            atoms.holds_action(atom, &path[position], &path[get_next_position(path, cycle_start, position)])
        }
    }
}

pub fn get_violated_properties(
    converter: &LiveConverter,
    properties: &[TemporalProperty],
    path: &[Rc<[Value]>],
    cycle_start: usize,
    atoms: &LiveAtoms,
) -> CheckResult<Vec<String>> {
    let mut names: Vec<String> = vec![];
    for property in properties {
        let expression = converter.convert(property.node, &property.env)?;
        if !evaluate_on_lasso(&expression, path, cycle_start, 0, atoms)? && !names.contains(&property.name) {
            names.push(property.name.clone());
        }
    }
    Ok(names)
}
