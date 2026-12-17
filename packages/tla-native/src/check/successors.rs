use crate::ast::Location;

use super::compile::{Builtin, Callee, DefinitionId, Level, Node, NodeKind};
use super::errors::{stopped, tlc_error, unsupported, CheckError, CheckErrorKind, CheckResult, Frame};
use super::eval::{get_binding, get_closure_env, get_equality_error, Binding, Env, EvalState, Evaluator, LetCache, StateRef};
use super::value::{create_lazy, is_equal_like_tlc, is_tlc_enumerable, to_finite_set, values_equal, LazyKind, Value};
use super::get_written_call_name;

pub struct SpecAction {
    pub name: Option<&'static str>,
    pub module: &'static str,
    pub location: Location,
    pub parameters: Vec<Value>,
    pub node: &'static Node,
    pub env: Env,
    pub is_instanced: bool,
}

struct SplitClosure {
    name: &'static str,
    parameters: Vec<Value>,
    is_instanced: bool,
}

struct Called {
    name: &'static str,
    module: &'static str,
    body: &'static Node,
    env: Env,
    args: &'static [Node],
    is_substituted: bool,
}

fn is_tlc_failure<T>(result: &CheckResult<T>) -> bool {
    matches!(result, Err(error) if error.is_evaluation())
}

#[derive(Clone, Copy)]
enum Item {
    Node(&'static Node),
    UnchangedOf(&'static Node),
}

enum ConjunctKind {
    Guard,
    Assign { index: usize, value: &'static Node },
    Unchanged(Box<[usize]>),
    Branch(&'static Runner),
}

pub struct Conjunct {
    item: Item,
    kind: ConjunctKind,
}

pub enum Runner {
    Conjunction { junction: Option<&'static Node>, conjuncts: Box<[Conjunct]> },
    Disjunction { node: &'static Node, runners: Box<[&'static Runner]> },
    Exists { node: &'static Node, body: &'static Runner },
    Forall { node: &'static Node, body: &'static Runner },
    If { node: &'static Node, consequent: &'static Runner, alternative: &'static Runner },
    Case { node: &'static Node, arms: Box<[&'static Runner]>, other: Option<&'static Runner> },
    Let { node: &'static Node, body: &'static Runner },
    UnchangedOf(&'static Node),
    Identifier(&'static Node),
    FunctionAction(&'static Node),
    Membership { node: &'static Node, index: Option<usize> },
    DynamicAssignment(&'static Node),
    Implies { node: &'static Node, right: &'static Runner },
    AngleAction { node: &'static Node, body: &'static Runner, variables: Option<Box<[usize]>> },
    Composition { first: &'static Runner, second: &'static Runner },
    Call(&'static Node),
    Guard(&'static Node),
    Fail(CheckError),
}

const INIT_RUNNER: u8 = 0;
const NEXT_RUNNER: u8 = 1;
const UNCHANGED_RUNNER: u8 = 2;

pub type Partial = Vec<Option<Value>>;

type Continuation<'c> = dyn FnMut(&mut Partial) -> CheckResult<()> + 'c;

#[derive(Clone, Copy)]
pub struct Run<'r> {
    pub is_init: bool,
    pub is_enabled: bool,
    pub current: Option<&'r [Value]>,
}

pub fn is_complete(partial: &[Option<Value>]) -> bool {
    partial.iter().all(Option::is_some)
}

fn get_state<'s>(run: &Run<'s>, partial: &'s [Option<Value>]) -> EvalState<'s> {
    match run.current {
        Some(current) if !run.is_init => EvalState { current: StateRef::Full(current), next: StateRef::Partial(partial), is_primed: false },
        _ => EvalState { current: StateRef::Partial(partial), next: StateRef::Empty, is_primed: false },
    }
}

const INLINE_ASSIGNED: usize = 8;

struct Assigned {
    inline: [u32; INLINE_ASSIGNED],
    count: usize,
    spilled: Vec<u32>,
}

impl Assigned {
    fn new() -> Assigned {
        Assigned { inline: [0; INLINE_ASSIGNED], count: 0, spilled: Vec::new() }
    }

    fn push(&mut self, variable: usize) {
        if self.count < INLINE_ASSIGNED {
            self.inline[self.count] = variable as u32;
            self.count += 1;
            return;
        }
        self.spilled.push(variable as u32);
    }

    fn clear(&self, partial: &mut Partial) {
        for variable in &self.inline[..self.count] {
            partial[*variable as usize] = None;
        }
        for variable in &self.spilled {
            partial[*variable as usize] = None;
        }
    }
}

fn leak<T>(value: T) -> &'static T {
    Box::leak(Box::new(value))
}

fn assign_and_continue(index: usize, value: Value, partial: &mut Partial, on_complete: &mut Continuation) -> CheckResult<()> {
    partial[index] = Some(value);
    let result = on_complete(partial);
    partial[index] = None;
    result
}

impl Evaluator {
    pub fn get_next_actions(&self, node: &'static Node, env: &Env, module: &'static str, actions: &mut Vec<SpecAction>) -> CheckResult<()> {
        self.get_actions(node, env, None, module, actions)
    }

    pub fn get_definition_actions(&self, id: DefinitionId, actions: &mut Vec<SpecAction>) -> CheckResult<()> {
        let definition = &self.definitions[id];
        if !definition.arities.is_empty() || definition.level == Level::Constant {
            return Err(unsupported("a NEXT operator with parameters or a constant body"));
        }
        let split = SplitClosure { name: definition.name, parameters: vec![], is_instanced: definition.is_substituted };
        let result = self.get_actions(definition.body, &None, Some(&split), definition.module, actions);
        if is_tlc_failure(&result) {
            return Err(unsupported("a NEXT whose split fails"));
        }
        result
    }

    fn create_split_action(&self, node: &'static Node, env: &Env, closure: Option<&SplitClosure>, module: &'static str) -> SpecAction {
        SpecAction {
            name: closure.map(|item| item.name),
            module,
            location: node.location,
            parameters: closure.map(|item| item.parameters.clone()).unwrap_or_default(),
            node,
            env: env.clone(),
            is_instanced: closure.is_some_and(|item| item.is_instanced),
        }
    }

    fn get_actions(
        &self,
        node: &'static Node,
        env: &Env,
        closure: Option<&SplitClosure>,
        module: &'static str,
        actions: &mut Vec<SpecAction>,
    ) -> CheckResult<()> {
        match &node.kind {
            NodeKind::Hoisted { node: inner, .. } | NodeKind::StateHoisted { node: inner, .. } => {
                return self.get_actions(inner, env, closure, module, actions)
            }
            NodeKind::Let { definitions, body } => {
                let bound = self.bind_let(definitions, env, LetCache::Never);
                return self.get_actions(body, &bound, closure, module, actions);
            }
            NodeKind::Junction { is_and: false, operands, .. } => {
                for operand in operands.iter() {
                    self.get_actions(operand, env, closure, module, actions)?;
                }
                return Ok(());
            }
            NodeKind::Quantified { is_exists: true, bounds, body } => {
                let count = actions.len();
                let result = self.for_each_binding(bounds, env, &EvalState::constant(), |bound_env: &Env| {
                    self.get_actions(body, bound_env, closure, module, actions)?;
                    Ok(false)
                });
                if is_tlc_failure(&result) {
                    actions.truncate(count);
                    actions.push(self.create_split_action(node, env, closure, module));
                    return Ok(());
                }
                result?;
                if actions.len() == count {
                    actions.push(self.create_split_action(node, env, closure, module));
                }
                return Ok(());
            }
            NodeKind::Local(index) if matches!(get_binding(env, *index), Binding::Thunk(_)) => {
                return Err(unsupported("a LET definition in action position of the next-state relation"));
            }
            _ => {}
        }
        let Some(called) = self.resolve_called(node, env) else {
            actions.push(self.create_split_action(node, env, closure, module));
            return Ok(());
        };
        let called_module = if called.module.is_empty() { module } else { called.module };
        // Generator.java's instantiated definitions are named I!Op, and Tool.java's getActions keeps a SubstInNode body whole at the INSTANCE's location.
        let is_instanced = closure.is_some_and(|item| item.is_instanced)
            || called.is_substituted
            || get_written_call_name(self.ordered, node, module).is_ok_and(|written_name| written_name.contains('!'));
        let call_action = SpecAction { name: Some(called.name), module, location: node.location, parameters: vec![], node, env: env.clone(), is_instanced };
        let is_constant_definition = called.args.is_empty() && called.body.level == Level::Constant;
        let has_constant_arguments = called.args.iter().all(|argument| argument.level == Level::Constant);
        if is_constant_definition || !has_constant_arguments {
            actions.push(call_action);
            return Ok(());
        }
        let result = self.bind_split_arguments(&called, env).and_then(|(bound, parameters)| {
            let split = SplitClosure { name: called.name, parameters, is_instanced };
            self.get_actions(called.body, &bound, Some(&split), called_module, actions)
        });
        if is_tlc_failure(&result) {
            actions.push(call_action);
            return Ok(());
        }
        result
    }

    fn resolve_called(&self, node: &'static Node, env: &Env) -> Option<Called> {
        match &strip_state_hoisted(node).kind {
            NodeKind::Definition(id) => {
                let definition = &self.definitions[*id];
                (!definition.is_function).then_some(Called {
                    name: definition.name,
                    module: definition.module,
                    body: definition.body,
                    env: None,
                    args: &[],
                    is_substituted: definition.is_substituted,
                })
            }
            NodeKind::Call { callee: Callee::Definition(id), args, .. } => {
                let definition = &self.definitions[*id];
                Some(Called { name: definition.name, module: definition.module, body: definition.body, env: None, args, is_substituted: definition.is_substituted })
            }
            NodeKind::Call { callee: Callee::Local(index), args, .. } => match get_binding(env, *index) {
                Binding::Operator(closure) => {
                    Some(Called { name: closure.name, module: closure.module, body: closure.body, env: get_closure_env(closure), args, is_substituted: false })
                }
                _ => None,
            },
            NodeKind::Local(index) => match get_binding(env, *index) {
                Binding::Operator(closure) if closure.arity == 0 => {
                    Some(Called {
                        name: closure.name,
                        module: closure.module,
                        body: closure.body,
                        env: get_closure_env(closure),
                        args: &[],
                        is_substituted: false,
                    })
                }
                _ => None,
            },
            _ => None,
        }
    }

    fn bind_split_arguments(&self, called: &Called, env: &Env) -> CheckResult<(Env, Vec<Value>)> {
        let mut bound = called.env.clone();
        let mut parameters = vec![];
        for argument in called.args.iter() {
            if matches!(argument.kind, NodeKind::Lambda { .. } | NodeKind::OperatorReference(_)) {
                bound = super::eval::push(&bound, self.bind_argument(argument, env));
                continue;
            }
            let value = self.evaluate(argument, env, &EvalState::constant())?;
            parameters.push(value.clone());
            bound = super::eval::push(&bound, Binding::Value(value));
        }
        Ok((bound, parameters))
    }

    fn get_static_variable_index(&self, node: &'static Node, is_primed: bool, visited: &mut Vec<DefinitionId>) -> Option<usize> {
        match &strip_state_hoisted(node).kind {
            NodeKind::Prime(inner) if is_primed => self.get_static_variable_index(inner, false, visited),
            NodeKind::Variable(index) => (!is_primed).then_some(*index),
            NodeKind::Definition(id) => {
                let definition = &self.definitions[*id];
                if definition.is_function || visited.contains(id) {
                    return None;
                }
                visited.push(*id);
                self.get_static_variable_index(definition.body, is_primed, visited)
            }
            _ => None,
        }
    }

    pub fn get_assignable_index(&self, target: &'static Node, is_init: bool) -> Option<usize> {
        self.get_static_variable_index(target, !is_init, &mut vec![])
    }

    fn get_runtime_variable_index(&self, node: &'static Node, env: &Env, run: &Run, is_primed: bool) -> Option<usize> {
        match &strip_state_hoisted(node).kind {
            NodeKind::Prime(inner) if is_primed => self.get_runtime_variable_index(inner, env, run, false),
            NodeKind::Let { definitions, body } => {
                let bound = self.bind_let(definitions, env, LetCache::Always);
                self.get_runtime_variable_index(body, &bound, run, is_primed)
            }
            NodeKind::Local(index) => match get_binding(env, *index) {
                Binding::Thunk(thunk) => self.get_runtime_variable_index(thunk.node, &thunk.env, run, is_primed),
                Binding::Operator(closure) if closure.arity == 0 => {
                    self.get_runtime_variable_index(closure.body, &get_closure_env(closure), run, is_primed)
                }
                _ => None,
            },
            NodeKind::Variable(index) => (!is_primed).then_some(*index),
            NodeKind::EnabledVariable { slot, .. } => (!is_primed).then_some(*slot),
            NodeKind::Definition(id) => {
                let definition = &self.definitions[*id];
                if definition.is_function {
                    return None;
                }
                self.get_runtime_variable_index(definition.body, &None, run, is_primed)
            }
            _ => None,
        }
    }

    fn is_possibly_assignable(target: &'static Node, is_init: bool) -> bool {
        match &strip_state_hoisted(target).kind {
            NodeKind::Let { .. } | NodeKind::Local(_) => true,
            NodeKind::Variable(_) | NodeKind::Definition(_) => is_init,
            NodeKind::Prime(_) => !is_init,
            _ => false,
        }
    }

    pub fn is_guard(&self, node: &'static Node, is_init: bool) -> bool {
        match &node.kind {
            NodeKind::Hoisted { node: inner, .. } | NodeKind::StateHoisted { node: inner, .. } => self.is_guard(inner, is_init),
            NodeKind::Junction { .. }
            | NodeKind::Quantified { .. }
            | NodeKind::If(_)
            | NodeKind::Case { .. }
            | NodeKind::Let { .. }
            | NodeKind::Unchanged(_)
            | NodeKind::Action { .. }
            | NodeKind::FunctionApplication { .. } => false,
            NodeKind::Variable(_) => !is_init,
            NodeKind::Local(_) | NodeKind::Definition(_) | NodeKind::Call { .. } => false,
            NodeKind::Builtin { builtin: Builtin::Implies, .. } => false,
            NodeKind::Builtin { builtin: Builtin::Equal | Builtin::In | Builtin::Subseteq, args } => {
                !Self::is_possibly_assignable(&args[0], is_init) && self.get_assignable_index(&args[0], is_init).is_none()
            }
            _ => true,
        }
    }

    fn get_unchanged_variables(&self, node: &'static Node, visited: &mut Vec<DefinitionId>) -> Option<Vec<usize>> {
        match &strip_state_hoisted(node).kind {
            NodeKind::Tuple(elements) => {
                let mut variables = vec![];
                for element in elements.iter() {
                    variables.extend(self.get_unchanged_variables(element, visited)?);
                }
                Some(variables)
            }
            NodeKind::Variable(index) => Some(vec![*index]),
            NodeKind::Definition(id) => {
                let definition = &self.definitions[*id];
                if definition.is_function || visited.contains(id) {
                    return None;
                }
                visited.push(*id);
                self.get_unchanged_variables(definition.body, visited)
            }
            _ => None,
        }
    }

    pub fn get_subscript_variables(&self, node: &'static Node) -> Option<Vec<usize>> {
        self.get_unchanged_variables(node, &mut vec![])
    }

    pub fn get_runner(&self, node: &'static Node, is_init: bool) -> &'static Runner {
        let key = (node as *const Node as usize, if is_init { INIT_RUNNER } else { NEXT_RUNNER });
        if let Some(runner) = self.runners.borrow().get(&key) {
            return runner;
        }
        let runner = leak(self.compile_action(node, is_init));
        self.runners.borrow_mut().insert(key, runner);
        runner
    }

    fn get_unchanged_runner(&self, node: &'static Node) -> &'static Runner {
        let key = (node as *const Node as usize, UNCHANGED_RUNNER);
        if let Some(runner) = self.runners.borrow().get(&key) {
            return runner;
        }
        let runner = leak(self.compile_unchanged(node));
        self.runners.borrow_mut().insert(key, runner);
        runner
    }

    fn compile_unchanged(&self, node: &'static Node) -> Runner {
        if self.get_unchanged_variables(node, &mut vec![]).is_some() {
            return Runner::Conjunction { junction: None, conjuncts: Box::new([self.to_conjunct(Item::UnchangedOf(node), false)]) };
        }
        if let NodeKind::Tuple(elements) = &strip_state_hoisted(node).kind {
            return Runner::Conjunction {
                junction: None,
                conjuncts: elements.iter().map(|element| self.to_conjunct(Item::UnchangedOf(element), false)).collect(),
            };
        }
        Runner::UnchangedOf(node)
    }

    fn to_conjunct(&self, item: Item, is_init: bool) -> Conjunct {
        let kind = match item {
            Item::Node(node) => match &strip_state_hoisted(node).kind {
                NodeKind::Builtin { builtin: Builtin::Equal, args } if self.get_assignable_index(&args[0], is_init).is_some() => {
                    let index = self.get_assignable_index(&args[0], is_init).unwrap_or(0);
                    ConjunctKind::Assign { index, value: &args[1] }
                }
                NodeKind::Unchanged(inner) if !is_init && self.get_unchanged_variables(inner, &mut vec![]).is_some() => {
                    ConjunctKind::Unchanged(self.get_unchanged_variables(inner, &mut vec![]).unwrap_or_default().into())
                }
                _ if self.is_guard(node, is_init) => ConjunctKind::Guard,
                _ => ConjunctKind::Branch(self.get_runner(node, is_init)),
            },
            Item::UnchangedOf(inner) => match self.get_unchanged_variables(inner, &mut vec![]) {
                Some(variables) => ConjunctKind::Unchanged(variables.into()),
                None => ConjunctKind::Branch(self.get_unchanged_runner(inner)),
            },
        };
        Conjunct { item, kind }
    }

    pub fn compile_conjunction(&self, junction: Option<&'static Node>, nodes: &[&'static Node], is_init: bool) -> Runner {
        Runner::Conjunction { junction, conjuncts: nodes.iter().map(|node| self.to_conjunct(Item::Node(node), is_init)).collect() }
    }

    fn compile_action(&self, node: &'static Node, is_init: bool) -> Runner {
        match &node.kind {
            NodeKind::Hoisted { node: inner, .. } | NodeKind::StateHoisted { node: inner, .. } => self.compile_action(inner, is_init),
            NodeKind::Junction { is_and: true, operands, .. } => {
                let nodes: Vec<&'static Node> = operands.iter().collect();
                self.compile_conjunction(Some(node), &nodes, is_init)
            }
            NodeKind::Junction { is_and: false, operands, .. } => {
                Runner::Disjunction { node, runners: operands.iter().map(|operand| self.get_runner(operand, is_init)).collect() }
            }
            NodeKind::Quantified { is_exists: true, body, .. } => Runner::Exists { node, body: self.get_runner(body, is_init) },
            NodeKind::Quantified { is_exists: false, body, .. } => Runner::Forall { node, body: self.get_runner(body, is_init) },
            NodeKind::If(nodes) => Runner::If {
                node,
                consequent: self.get_runner(&nodes[1], is_init),
                alternative: self.get_runner(&nodes[2], is_init),
            },
            NodeKind::Case { arms, other } => Runner::Case {
                node,
                arms: arms.iter().map(|arm| self.get_runner(&arm.1, is_init)).collect(),
                other: other.as_ref().map(|other| self.get_runner(other, is_init)),
            },
            NodeKind::Let { body, .. } => Runner::Let { node, body: self.get_runner(body, is_init) },
            NodeKind::Unchanged(inner) => {
                if is_init {
                    return Runner::Fail(tlc_error("TLC's error for UNCHANGED in an initial predicate"));
                }
                self.compile_unchanged(inner)
            }
            NodeKind::Action { is_angle: false, action, subscript } => {
                Runner::Disjunction { node, runners: Box::new([self.get_runner(action, is_init), self.get_unchanged_runner(subscript)]) }
            }
            NodeKind::Action { is_angle: true, action, subscript } => Runner::AngleAction {
                node,
                body: self.get_runner(action, is_init),
                variables: self.get_unchanged_variables(subscript, &mut vec![]).map(Vec::into_boxed_slice),
            },
            NodeKind::Composition(operands) if !is_init => {
                if !self.system_properties.iter().any(|entry| entry.0 == "tlc2.tool.impl.Tool.cdot" && entry.1 == "true") {
                    return Runner::Fail(unsupported("\\cdot without -Dtlc2.tool.impl.Tool.cdot=true"));
                }
                Runner::Composition { first: self.get_runner(&operands[0], false), second: self.get_runner(&operands[1], false) }
            }
            NodeKind::Local(_) | NodeKind::Definition(_) => Runner::Identifier(node),
            NodeKind::Variable(_) if is_init => Runner::Identifier(node),
            NodeKind::FunctionApplication { .. } => Runner::FunctionAction(node),
            NodeKind::Builtin { builtin: builtin @ (Builtin::Equal | Builtin::In | Builtin::Subseteq), args } => {
                if let Some(index) = self.get_assignable_index(&args[0], is_init) {
                    if *builtin == Builtin::Equal {
                        return self.compile_conjunction(None, &[node], is_init);
                    }
                    return Runner::Membership { node, index: Some(index) };
                }
                if Self::is_possibly_assignable(&args[0], is_init) {
                    return Runner::DynamicAssignment(node);
                }
                Runner::Guard(node)
            }
            NodeKind::Builtin { builtin: Builtin::Implies, args } => Runner::Implies { node, right: self.get_runner(&args[1], is_init) },
            NodeKind::Call { .. } => Runner::Call(node),
            _ => Runner::Guard(node),
        }
    }

    fn holds_item(&self, item: Item, env: &Env, state: &EvalState) -> CheckResult<bool> {
        match item {
            Item::Node(node) => self.holds(node, env, state),
            Item::UnchangedOf(inner) => {
                let primed = EvalState { is_primed: true, ..*state };
                let after = self.evaluate(inner, env, &primed)?;
                let before = self.evaluate(inner, env, state)?;
                values_equal(&before, &after)
            }
        }
    }

    fn run_guard(&self, node: &'static Node, run: &Run, env: &Env, partial: &mut Partial, on_complete: &mut Continuation) -> CheckResult<()> {
        if self.holds(node, env, &get_state(run, partial))? {
            return on_complete(partial);
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn run_from(
        &self,
        conjuncts: &'static [Conjunct],
        start: usize,
        run: &Run,
        env: &Env,
        partial: &mut Partial,
        on_complete: &mut Continuation,
        assigned: &mut Assigned,
    ) -> CheckResult<()> {
        let is_shortcut = !run.is_enabled && (run.is_init || self.printer.is_warning_enabled);
        for index in start..conjuncts.len() {
            if index > 0 && is_shortcut && is_complete(partial) {
                let state = get_state(run, partial);
                for (offset, conjunct) in conjuncts[index..].iter().enumerate() {
                    if let (ConjunctKind::Unchanged(variables), Some(current)) = (&conjunct.kind, run.current) {
                        for variable in variables.iter() {
                            if let Some(value) = &partial[*variable] {
                                if !values_equal(&current[*variable], value)? {
                                    return Err(unsupported("TLC's warning for a variable that UNCHANGED says is changed"));
                                }
                            }
                        }
                    }
                    match self.holds_item(conjunct.item, env, &state) {
                        Ok(true) => {}
                        Ok(false) => return Ok(()),
                        Err(error) => {
                            let error = self.add_conjunct_frames(error, &conjuncts[index + offset..=index + offset]);
                            return Err(self.add_conjunct_frames(error, &conjuncts[start..index]));
                        }
                    }
                }
                if self.is_tracing.get() {
                    return on_complete(partial).map_err(|error| self.add_conjunct_frames(error, &conjuncts[start..index]));
                }
                return on_complete(partial);
            }
            let conjunct = &conjuncts[index];
            let with_frames = |error| self.add_conjunct_frames(error, &conjuncts[start..=index]);
            match &conjunct.kind {
                ConjunctKind::Guard => {
                    if !self.holds_item(conjunct.item, env, &get_state(run, partial)).map_err(with_frames)? {
                        return Ok(());
                    }
                }
                ConjunctKind::Assign { index: variable, value } => {
                    let value = self.evaluate(value, env, &get_state(run, partial)).map_err(with_frames)?;
                    match &partial[*variable] {
                        None => {
                            partial[*variable] = Some(value);
                            assigned.push(*variable);
                        }
                        Some(existing) => {
                            if !is_equal_like_tlc(existing, &value).map_err(|error| with_frames(get_equality_error(existing, &value, error)))? {
                                return Ok(());
                            }
                        }
                    }
                }
                ConjunctKind::Unchanged(variables) => {
                    let Some(current) = run.current else {
                        return Ok(());
                    };
                    for variable in variables.iter() {
                        match &partial[*variable] {
                            None => {
                                partial[*variable] = Some(current[*variable].clone());
                                assigned.push(*variable);
                            }
                            Some(existing) => {
                                if !values_equal(&current[*variable], existing).map_err(|error| self.untrace(error))? {
                                    return Err(unsupported("TLC's warning for a variable that UNCHANGED says is changed"));
                                }
                            }
                        }
                    }
                }
                ConjunctKind::Branch(runner) => {
                    let next = index + 1;
                    return self
                        .run(runner, run, env, partial, &mut |next_partial| {
                            let mut inner_assigned = Assigned::new();
                            let result = self.run_from(conjuncts, next, run, env, next_partial, on_complete, &mut inner_assigned);
                            inner_assigned.clear(next_partial);
                            result
                        })
                        .map_err(with_frames);
                }
            }
        }
        if self.is_tracing.get() {
            return on_complete(partial).map_err(|error| self.add_conjunct_frames(error, &conjuncts[start..]));
        }
        on_complete(partial)
    }

    #[cold]
    fn untrace(&self, error: CheckError) -> CheckError {
        if self.is_tracing.get() {
            self.is_untraced.set(true);
        }
        error
    }

    #[cold]
    fn add_conjunct_frames(&self, mut error: CheckError, conjuncts: &[Conjunct]) -> CheckError {
        if !self.is_tracing.get() {
            return error;
        }
        for conjunct in conjuncts.iter().rev() {
            match (conjunct.item, &conjunct.kind) {
                (Item::Node(node), ConjunctKind::Unchanged(_)) => {
                    let NodeKind::Unchanged(inner) = &strip_state_hoisted(node).kind else {
                        self.is_untraced.set(true);
                        return error;
                    };
                    self.add_unchanged_frames(&mut error, inner);
                    error.frames.0.push(Frame::Node(node));
                }
                (Item::UnchangedOf(inner), ConjunctKind::Unchanged(_)) => self.add_unchanged_frames(&mut error, inner),
                (Item::UnchangedOf(_), _) => self.is_untraced.set(true),
                (Item::Node(node), _) => error.frames.0.push(Frame::Node(node)),
            }
        }
        error
    }

    // TLC's processUnchanged pushes each subexpression of UNCHANGED e in preorder and keeps them while it continues.
    fn add_unchanged_frames(&self, error: &mut CheckError, target: &'static Node) {
        let target = strip_state_hoisted(target);
        if self.get_static_variable_index(target, false, &mut vec![]).is_some() {
            error.frames.0.push(Frame::Node(target));
            return;
        }
        match &target.kind {
            NodeKind::Tuple(elements) => {
                for element in elements.iter().rev() {
                    self.add_unchanged_frames(error, element);
                }
            }
            NodeKind::Definition(id) if !self.definitions[*id].is_function => self.add_unchanged_frames(error, self.definitions[*id].body),
            _ => self.is_untraced.set(true),
        }
        error.frames.0.push(Frame::Node(target));
    }

    #[cold]
    fn add_disjunct_frames(&self, error: CheckError, node: &'static Node, index: usize) -> CheckError {
        match &node.kind {
            NodeKind::Junction { operands, prefix_ends, .. } => {
                let error = self.add_frame(error, Frame::Node(&operands[index]));
                self.add_prefix_frames(error, node, prefix_ends, index)
            }
            NodeKind::Action { action, subscript, .. } => self.add_frame(error, Frame::Node(if index == 0 { action } else { subscript })),
            _ => self.untrace(error),
        }
    }

    fn with_frame<T>(&self, result: CheckResult<T>, node: &'static Node) -> CheckResult<T> {
        result.map_err(|error| self.add_frame(error, Frame::Node(node)))
    }

    pub fn run(&self, runner: &'static Runner, run: &Run, env: &Env, partial: &mut Partial, on_complete: &mut Continuation) -> CheckResult<()> {
        match runner {
            Runner::Conjunction { junction, conjuncts } => {
                let mut assigned = Assigned::new();
                let result = self.run_from(conjuncts, 0, run, env, partial, on_complete, &mut assigned);
                assigned.clear(partial);
                match (result, junction) {
                    (Err(error), Some(node @ Node { kind: NodeKind::Junction { prefix_ends, .. }, .. })) => {
                        Err(self.add_prefix_frames(error, node, prefix_ends, 0))
                    }
                    (result, _) => result,
                }
            }
            Runner::Disjunction { node, runners } => {
                for (index, runner) in runners.iter().enumerate() {
                    if let Err(error) = self.run(runner, run, env, partial, on_complete) {
                        return Err(self.add_disjunct_frames(error, node, index));
                    }
                }
                Ok(())
            }
            Runner::Exists { node, body } => {
                let NodeKind::Quantified { bounds, body: body_node, .. } = &node.kind else {
                    return Err(unsupported("a malformed \\E runner"));
                };
                let sets = self.get_bound_sets(bounds, env, &get_state(run, partial))?;
                self.run_exists(bounds, &sets, bounds.len(), body, body_node, run, env, partial, on_complete)
            }
            Runner::Forall { node, body } => {
                let NodeKind::Quantified { bounds, body: body_node, .. } = &node.kind else {
                    return Err(unsupported("a malformed \\A runner"));
                };
                let mut bound_envs = vec![];
                self.for_each_binding(bounds, env, &get_state(run, partial), |bound_env: &Env| {
                    bound_envs.push(bound_env.clone());
                    Ok(false)
                })?;
                if bound_envs.len() > 1 {
                    bound_envs[1..].reverse();
                }
                self.run_forall(&bound_envs, 0, body, body_node, run, partial, on_complete)
            }
            Runner::If { node, consequent, alternative } => {
                let NodeKind::If(nodes) = &node.kind else {
                    return Err(unsupported("a malformed IF runner"));
                };
                let condition = self.evaluate(&nodes[0], env, &get_state(run, partial))?;
                let Value::Bool(is_true) = condition else {
                    return Err(tlc_error("TLC's error for a non-boolean IF condition"));
                };
                let result = self.run(if is_true { consequent } else { alternative }, run, env, partial, on_complete);
                self.with_frame(result, &nodes[if is_true { 1 } else { 2 }])
            }
            Runner::Case { node, arms, other } => {
                let NodeKind::Case { arms: arm_nodes, other: other_node } = &node.kind else {
                    return Err(unsupported("a malformed CASE runner"));
                };
                for (index, arm) in arm_nodes.iter().enumerate() {
                    let value = self.evaluate(&arm.0, env, &get_state(run, partial))?;
                    match value {
                        Value::Bool(true) => return self.with_frame(self.run(arms[index], run, env, partial, on_complete), &arm.1),
                        Value::Bool(false) => {}
                        _ => return Err(tlc_error("TLC's error for a non-boolean CASE guard")),
                    }
                }
                match (other, other_node) {
                    (Some(other), Some(other_node)) => self.with_frame(self.run(other, run, env, partial, on_complete), other_node),
                    _ => Err(tlc_error("TLC's error for a CASE with no true guard")),
                }
            }
            Runner::Let { node, body } => {
                let NodeKind::Let { definitions, body: body_node } = &node.kind else {
                    return Err(unsupported("a malformed LET runner"));
                };
                // TLC's Tool#getNextStates and getInitStates evaluate a LET's definitions at every use, where Tool#enabled caches them.
                let bound = self.bind_let(definitions, env, if run.is_enabled { LetCache::Always } else { LetCache::PureOnly });
                self.with_frame(self.run(body, run, &bound, partial, on_complete), body_node)
            }
            Runner::UnchangedOf(node) => self.run_unchanged_of(node, run, env, partial, on_complete).map_err(|error| self.untrace(error)),
            Runner::Identifier(node) => self.run_identifier(node, run, env, partial, on_complete),
            Runner::FunctionAction(node) => {
                let NodeKind::FunctionApplication { function, argument } = &node.kind else {
                    return Err(unsupported("a malformed function action"));
                };
                let state = get_state(run, partial);
                if !run.is_init {
                    let lazy = match self.get_lazy_function(function, env) {
                        Some(found) => Some(found),
                        None => self.evaluate_kept_lazy(|| self.apply_lazy_function(function, env, &state))?,
                    };
                    if let Some((bounds, body, function_env, is_fresh)) = lazy {
                        let sets = self.evaluate_kept_lazy(|| self.evaluate_bound_sets(bounds, &function_env, &state)).map_err(|error| self.add_domain_frame(error, function))?;
                        let argument = self.evaluate(argument, env, &state)?;
                        let bound_env = self.bind_lazy_argument(bounds, body, &sets, &argument, &function_env, &state, is_fresh, Some(function))?;
                        let runner = self.get_runner(body, false);
                        return self.with_frame(self.run(runner, run, &bound_env, partial, on_complete), body);
                    }
                }
                // Tool.java:729 evaluates the function of an initial predicate under Init, and Tool.java:1265 the next state's under KeepLazy.
                let function_value = if run.is_init { self.evaluate(function, env, &state)? } else { self.evaluate_kept_lazy(|| self.evaluate(function, env, &state))? };
                if !matches!(function_value, Value::Function(_)) {
                    return Err(tlc_error("TLC's error for applying a non-function in an action"));
                }
                let argument = self.evaluate(argument, env, &state)?;
                let result = super::value::apply_function(&function_value, &argument)?;
                let Value::Bool(holds) = result else {
                    return Err(tlc_error("TLC's error for a non-boolean function result in an action"));
                };
                if holds {
                    return on_complete(partial);
                }
                Ok(())
            }
            Runner::Membership { node, index } => {
                let NodeKind::Builtin { args, .. } = &node.kind else {
                    return Err(unsupported("a malformed membership runner"));
                };
                let index = match index {
                    Some(index) => *index,
                    None => match self.get_runtime_variable_index(&args[0], env, run, !run.is_init) {
                        Some(index) => index,
                        None => return self.run_guard(node, run, env, partial, on_complete),
                    },
                };
                self.run_membership(node, index, run, env, partial, on_complete)
            }
            Runner::DynamicAssignment(node) => {
                let NodeKind::Builtin { builtin, args } = &node.kind else {
                    return Err(unsupported("a malformed assignment runner"));
                };
                let index = self.get_runtime_variable_index(&args[0], env, run, !run.is_init);
                let Some(index) = index.filter(|index| partial[*index].is_none()) else {
                    return self.run_guard(node, run, env, partial, on_complete);
                };
                if *builtin != Builtin::Equal {
                    return self.run_membership(node, index, run, env, partial, on_complete);
                }
                let value = self.evaluate(&args[1], env, &get_state(run, partial))?;
                assign_and_continue(index, value, partial, on_complete)
            }
            Runner::Implies { node, right } => {
                let NodeKind::Builtin { args, .. } = &node.kind else {
                    return Err(unsupported("a malformed implication runner"));
                };
                let condition = self.evaluate(&args[0], env, &get_state(run, partial))?;
                let Value::Bool(condition) = condition else {
                    return Err(tlc_error("TLC's error for a non-boolean implication condition"));
                };
                if !condition {
                    return on_complete(partial);
                }
                self.with_frame(self.run(right, run, env, partial, on_complete), &args[1])
            }
            Runner::AngleAction { node, body, variables } => {
                let NodeKind::Action { action, subscript, .. } = &node.kind else {
                    return Err(unsupported("a malformed <<A>>_v runner"));
                };
                let result = self.run(body, run, env, partial, &mut |next_partial| {
                    let is_same = match (variables, run.current) {
                        (Some(variables), Some(current)) => {
                            if variables.iter().any(|variable| next_partial[*variable].is_none()) {
                                return Err(tlc_error("TLC's error for a subscript the action leaves unspecified"));
                            }
                            let mut is_same = true;
                            for variable in variables.iter() {
                                if let Some(value) = &next_partial[*variable] {
                                    if !values_equal(&current[*variable], value)? {
                                        is_same = false;
                                        break;
                                    }
                                }
                            }
                            is_same
                        }
                        _ => self.holds_item(Item::UnchangedOf(subscript), env, &get_state(run, next_partial))?,
                    };
                    if is_same {
                        return Ok(());
                    }
                    on_complete(next_partial)
                });
                self.with_frame(result, action)
            }
            Runner::Composition { first, second } => {
                if self.is_tracing.get() {
                    self.is_untraced.set(true);
                }
                let Some(state) = run.current else {
                    return Err(unsupported("\\cdot without a current state"));
                };
                let mut first_partial: Partial =
                    partial.iter().enumerate().map(|(index, value)| value.as_ref().map(|_| state[index].clone())).collect();
                let mut intermediates: Vec<Vec<Value>> = vec![];
                self.run(first, &Run { is_init: false, is_enabled: run.is_enabled, current: Some(state) }, env, &mut first_partial, &mut |next| {
                    let mut intermediate = Vec::with_capacity(next.len());
                    for value in next.iter() {
                        let Some(value) = value else {
                            return Err(unsupported("an incomplete intermediate state of \\cdot"));
                        };
                        intermediate.push(value.clone());
                    }
                    intermediates.push(intermediate);
                    Ok(())
                })?;
                // Deviation from TLC: Worker finds no deadlock where only A takes a step, since it counts the intermediate states as generated.
                self.composed_count.set(self.composed_count.get() + intermediates.len() as u64);
                let state_epoch = self.get_state_epoch();
                for intermediate in &intermediates {
                    let intermediate_epoch = self.begin_state();
                    self.run(second, &Run { is_init: false, is_enabled: run.is_enabled, current: Some(intermediate) }, env, partial, &mut |next_partial| {
                        // Deviation from TLC: Tool#getNextStates checks the action items after A \cdot B in both s -A-> t and t -B-> u, where tla-ts checks them in s -> u.
                        self.resume_state(state_epoch);
                        on_complete(next_partial)?;
                        self.resume_state(intermediate_epoch);
                        Ok(())
                    })?;
                }
                self.resume_state(state_epoch);
                Ok(())
            }
            Runner::Call(node) => self.run_call(node, run, env, partial, on_complete),
            Runner::Guard(node) => self.run_guard(node, run, env, partial, on_complete),
            Runner::Fail(error) => Err(error.clone()),
        }
    }

    pub fn is_enabled(&self, node: &'static Node, env: &Env, current: &[Value]) -> CheckResult<bool> {
        let runner = self.get_runner(node, false);
        let run = Run { is_init: false, is_enabled: true, current: Some(current) };
        let mut partial: Partial = vec![None; self.variables.len() + self.enabled_variables.len()];
        match self.run(runner, &run, env, &mut partial, &mut |_partial| Err(stopped())) {
            Ok(()) => Ok(false),
            Err(error) if error.kind == CheckErrorKind::Stopped => Ok(true),
            Err(error) => Err(error),
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn run_exists(
        &self,
        bounds: &'static [super::compile::CompiledBound],
        sets: &[std::rc::Rc<Vec<Value>>],
        index: usize,
        body: &'static Runner,
        body_node: &'static Node,
        run: &Run,
        env: &Env,
        partial: &mut Partial,
        on_complete: &mut Continuation,
    ) -> CheckResult<()> {
        if index == 0 {
            if self.is_tracing.get() {
                return self.with_frame(self.run(body, run, env, partial, on_complete), body_node);
            }
            return self.run(body, run, env, partial, on_complete);
        }
        let mut bound_env = None;
        for element in sets[index - 1].iter() {
            self.rebind_pattern(bounds[index - 1].pattern, element, env, &mut bound_env)?;
            self.run_exists(bounds, sets, index - 1, body, body_node, run, &bound_env, partial, on_complete)?;
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn run_forall(
        &self,
        bound_envs: &[Env],
        index: usize,
        body: &'static Runner,
        body_node: &'static Node,
        run: &Run,
        partial: &mut Partial,
        on_complete: &mut Continuation,
    ) -> CheckResult<()> {
        if index == bound_envs.len() {
            return on_complete(partial);
        }
        if index > 0 && run.is_init && is_complete(partial) {
            let state = get_state(run, partial);
            for bound_env in &bound_envs[index..] {
                if !self.holds(body_node, bound_env, &state)? {
                    return Ok(());
                }
            }
            return self.with_frame(on_complete(partial), body_node);
        }
        let result = self.run(body, run, &bound_envs[index], partial, &mut |next_partial| {
            self.run_forall(bound_envs, index + 1, body, body_node, run, next_partial, on_complete)
        });
        self.with_frame(result, body_node)
    }

    fn run_membership(
        &self,
        node: &'static Node,
        index: usize,
        run: &Run,
        env: &Env,
        partial: &mut Partial,
        on_complete: &mut Continuation,
    ) -> CheckResult<()> {
        let NodeKind::Builtin { builtin, args } = &node.kind else {
            return Err(unsupported("a malformed membership runner"));
        };
        if partial[index].is_some() {
            return self.run_guard(node, run, env, partial, on_complete);
        }
        let evaluated = self.evaluate(&args[1], env, &get_state(run, partial))?;
        if *builtin == Builtin::Subseteq {
            self.check_lazy_operands(&[&evaluated])?;
        }
        let value = if *builtin == Builtin::Subseteq { create_lazy(LazyKind::Subset(evaluated)) } else { evaluated };
        if !is_tlc_enumerable(&value) {
            return Err(tlc_error("TLC's error for a non-enumerable set in x' \\in S"));
        }
        if let Value::Interval(low, high) = value {
            for element in low..=high {
                assign_and_continue(index, Value::Int(element), partial, on_complete)?;
            }
            return Ok(());
        }
        for element in to_finite_set(&value)?.iter() {
            assign_and_continue(index, element.clone(), partial, on_complete)?;
        }
        Ok(())
    }

    fn run_unchanged_of(&self, node: &'static Node, run: &Run, env: &Env, partial: &mut Partial, on_complete: &mut Continuation) -> CheckResult<()> {
        if let Some(index) = self.get_runtime_variable_index(node, env, run, false) {
            let Some(current) = run.current else {
                return Ok(());
            };
            let value = match current.get(index) {
                Some(value) => value.clone(),
                None => self.evaluate(node, env, &get_state(run, partial))?,
            };
            return match &partial[index] {
                None => assign_and_continue(index, value, partial, on_complete),
                Some(existing) => {
                    if !values_equal(&value, existing)? {
                        return Err(unsupported("TLC's warning for a variable that UNCHANGED says is changed"));
                    }
                    on_complete(partial)
                }
            };
        }
        if let NodeKind::Local(index) = &node.kind {
            match get_binding(env, *index) {
                Binding::Thunk(thunk) => {
                    return self.run(self.get_unchanged_runner(thunk.node), run, &thunk.env, partial, on_complete);
                }
                Binding::Operator(closure) if closure.arity == 0 => {
                    return self.run(self.get_unchanged_runner(closure.body), run, &get_closure_env(closure), partial, on_complete);
                }
                _ => {}
            }
        }
        if self.holds_item(Item::UnchangedOf(node), env, &get_state(run, partial))? {
            return on_complete(partial);
        }
        Ok(())
    }

    fn run_identifier(&self, node: &'static Node, run: &Run, env: &Env, partial: &mut Partial, on_complete: &mut Continuation) -> CheckResult<()> {
        match &node.kind {
            NodeKind::Local(index) => {
                let binding = get_binding(env, *index);
                match binding {
                    Binding::Thunk(thunk) if !matches!(thunk.node.kind, NodeKind::Literal(_)) => {
                        return self.with_frame(self.run(self.get_runner(thunk.node, run.is_init), run, &thunk.env, partial, on_complete), thunk.node);
                    }
                    Binding::Operator(closure) if closure.arity == 0 => {
                        let result = self.run(self.get_runner(closure.body, run.is_init), run, &get_closure_env(closure), partial, on_complete);
                        return self.with_frame(result, closure.body);
                    }
                    Binding::Value(value) if !matches!(value, Value::Bool(_)) => {
                        return Err(tlc_error("TLC's error for a non-boolean value in action position"));
                    }
                    Binding::Thunk(thunk) => {
                        if let NodeKind::Literal(value) = &thunk.node.kind {
                            if !matches!(value, Value::Bool(_)) {
                                return Err(tlc_error("TLC's error for a non-boolean value in action position"));
                            }
                        }
                    }
                    _ => {}
                }
                self.run_guard(node, run, env, partial, on_complete)
            }
            NodeKind::Definition(id) => {
                let definition = &self.definitions[*id];
                if definition.is_function || definition.level == Level::Constant || matches!(definition.body.kind, NodeKind::Literal(_)) {
                    return self.run_guard(node, run, env, partial, on_complete);
                }
                self.with_frame(self.run(self.get_runner(definition.body, run.is_init), run, &None, partial, on_complete), definition.body)
            }
            NodeKind::Variable(index) => {
                if partial[*index].is_none() {
                    return Err(tlc_error("TLC's error for a conjunct that reads an unassigned variable"));
                }
                self.run_guard(node, run, env, partial, on_complete)
            }
            _ => self.run_guard(node, run, env, partial, on_complete),
        }
    }

    fn run_call(&self, node: &'static Node, run: &Run, env: &Env, partial: &mut Partial, on_complete: &mut Continuation) -> CheckResult<()> {
        let NodeKind::Call { callee, args, .. } = &node.kind else {
            return Err(unsupported("a malformed call runner"));
        };
        self.check_stack()?;
        let (body, target) = match callee {
            Callee::Definition(id) => (self.definitions[*id].body, None),
            Callee::Local(index) => match get_binding(env, *index) {
                Binding::Operator(closure) if closure.arity == args.len() => (closure.body, get_closure_env(closure)),
                _ => return self.run_guard(node, run, env, partial, on_complete),
            },
        };
        if matches!(body.kind, NodeKind::Literal(_)) {
            return self.run_guard(node, run, env, partial, on_complete);
        }
        let bound = self.bind_arguments(args, env, target);
        self.with_frame(self.run(self.get_runner(body, run.is_init), run, &bound, partial, on_complete), body)
    }
}

fn strip_state_hoisted(node: &'static Node) -> &'static Node {
    match &node.kind {
        NodeKind::StateHoisted { node: inner, .. } => inner,
        _ => node,
    }
}
