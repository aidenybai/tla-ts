use std::collections::HashMap;
use std::rc::Rc;

use crate::ast::{
    AssumeProve, Bound, BoundPattern, Declaration, Definition, DefinitionUnit, ExceptPathStep, Expression, ExpressionKind, Fact,
    Facts, FunctionDefinition, Hypothesis, Instance, Junction, Module, ModuleUnit, NewSymbol, Operand, OperatorDefinition, Proof,
    ProofStep, Quantifier, Selector, Statement, StepBody, SymbolLevel,
};
use crate::check::compile::split_instance_name;
use crate::lexer::scan_tokens;
use crate::sany::builtins::BUILTIN_OPERATORS;
use crate::sany::generator::ParsedSource;
use crate::sany::standard::get_standard_module;
use crate::sany::synonyms::resolve_synonym;

const ACTION_LEVEL: u8 = 2;
const TEMPORAL_LEVEL: u8 = 3;
const MAXIMUM_PARAMS: usize = 64;

type FrontEndResult<T> = Result<T, &'static str>;
type BuiltinOperator = (&'static str, i32, i32, Option<&'static [i32]>, Option<&'static [i32]>);

#[derive(Clone, Copy, Default)]
struct Level {
    base: u8,
    params: u64,
}

fn join(left: Level, right: Level) -> Level {
    Level { base: left.base.max(right.base), params: left.params | right.params }
}

#[derive(Clone, Copy)]
enum Symbol<'a> {
    Constant(usize),
    Variable,
    Operator(&'a OperatorDefinition<'static>, &'static str),
    Function(&'a FunctionDefinition<'static>, &'static str),
    Instance(&'a Instance<'static>),
    Fact,
}

#[derive(Clone, Copy, PartialEq, Eq)]
struct Origin {
    node: usize,
    instance: usize,
}

#[derive(Clone, Copy)]
struct Entry<'a> {
    symbol: Symbol<'a>,
    origin: Origin,
    is_local: bool,
}

#[derive(Default)]
struct ModuleScope<'a> {
    entries: HashMap<String, Entry<'a>>,
    is_parameter_free: bool,
    is_checked: bool,
}

struct Summary {
    level: Level,
    flows: Vec<bool>,
    maxima: Vec<u8>,
    operators: Vec<Option<Vec<Level>>>,
    crossings: Vec<(usize, usize, u64)>,
}

enum Argument {
    Value(Level),
    Definition(Level, Rc<Summary>),
    Param(usize),
}

fn get_argument_level(argument: &Argument) -> Level {
    match argument {
        Argument::Value(level) | Argument::Definition(level, _) => *level,
        Argument::Param(bit) => Level { base: 0, params: 1 << bit },
    }
}

#[derive(Clone)]
enum Local {
    Bound,
    Param(usize),
    OperatorParam(usize, usize),
    Operator(Rc<Summary>),
    Function(Level, usize),
    Declared(u8, usize),
    Instance(&'static str),
}

enum LetUnit<'e> {
    Definition(&'e Definition<'static>),
    Instance(&'e Instance<'static>),
    Recursive(&'e Declaration<'static>),
}

enum Resolved<'a> {
    Local(Local),
    Entry(Symbol<'a>),
    Builtin(&'static BuiltinOperator),
}

fn get_address<T>(node: &T) -> usize {
    node as *const T as usize
}

fn get_builtin(name: &str) -> Option<&'static BuiltinOperator> {
    BUILTIN_OPERATORS.iter().find(|operator| operator.0 == name)
}

fn get_pattern_names<'b>(pattern: &'b BoundPattern<'static>) -> &'b [&'static str] {
    match pattern {
        BoundPattern::Name { name, .. } => std::slice::from_ref(name),
        BoundPattern::Tuple { names, .. } => names,
    }
}

fn is_standard_module(source: &ParsedSource) -> bool {
    let Some(standard) = get_standard_module(source.module.name) else {
        return false;
    };
    standard == source.text
        || scan_tokens(standard).is_ok_and(|tokens| {
            tokens.len() == source.tokens.len()
                && tokens.iter().zip(&source.tokens).all(|(token, other)| token.kind == other.kind && token.text == other.text)
        })
}

fn is_mixed(levels: &[Level]) -> bool {
    levels.iter().any(|level| level.base == TEMPORAL_LEVEL) && levels.iter().any(|level| level.base == ACTION_LEVEL)
}

fn create_entry(symbol: Symbol<'_>, node: usize, is_local: bool) -> Entry<'_> {
    Entry { symbol, origin: Origin { node, instance: 0 }, is_local }
}

fn add_entry<'a>(scope: &mut ModuleScope<'a>, name: String, entry: Entry<'a>) -> FrontEndResult<()> {
    if get_builtin(&name).is_some() {
        return Err("a redefined built-in operator");
    }
    match scope.entries.get(&name) {
        Some(existing) if existing.origin == entry.origin => Ok(()),
        Some(_) => Err("a symbol defined twice"),
        None => {
            scope.entries.insert(name, entry);
            Ok(())
        }
    }
}

struct LabelScope {
    depth: usize,
    names: Vec<String>,
}

struct FrontEnd<'a> {
    sources: HashMap<&'static str, &'a ParsedSource>,
    scopes: HashMap<&'static str, Rc<ModuleScope<'a>>>,
    summaries: HashMap<usize, Rc<Summary>>,
    function_levels: HashMap<usize, Level>,
    pending: Vec<usize>,
    recursive: Vec<usize>,
    locals: Vec<(String, Local)>,
    excepts: Vec<Level>,
    maxima: Vec<u8>,
    operator_arguments: Vec<Option<Vec<Level>>>,
    steps: Vec<(String, bool)>,
    label_scopes: Vec<Option<LabelScope>>,
}

pub fn check_front_end(sources: &[ParsedSource]) -> FrontEndResult<()> {
    let mut front_end = FrontEnd {
        sources: sources.iter().map(|source| (source.module.name, source)).collect(),
        scopes: HashMap::new(),
        summaries: HashMap::new(),
        function_levels: HashMap::new(),
        pending: vec![],
        recursive: vec![],
        locals: vec![],
        excepts: vec![],
        maxima: vec![],
        operator_arguments: vec![],
        steps: vec![],
        label_scopes: vec![],
    };
    for source in sources {
        front_end.get_scope(source.module.name)?;
    }
    Ok(())
}

impl<'a> FrontEnd<'a> {
    fn get_scope(&mut self, name: &str) -> FrontEndResult<Rc<ModuleScope<'a>>> {
        if let Some(scope) = self.scopes.get(name) {
            return Ok(scope.clone());
        }
        let source = *self.sources.get(name).ok_or("a module outside the specification")?;
        let module = &source.module;
        if !module.modules.is_empty() {
            return Err("an inner module");
        }
        let mut is_checked = !is_standard_module(source);
        for instance in &module.instances {
            is_checked |= self.get_scope(instance.module)?.is_checked;
        }
        let mut scope = ModuleScope::default();
        for extendee in &module.extends {
            let extended = self.get_scope(extendee)?;
            is_checked |= extended.is_checked;
            for (symbol_name, entry) in &extended.entries {
                if !entry.is_local {
                    add_entry(&mut scope, symbol_name.clone(), *entry)?;
                }
            }
        }
        for (unit_index, unit) in module.units.iter().enumerate() {
            match unit {
                ModuleUnit::Constants { first, count, .. } => {
                    for declaration in &module.constants[*first..*first + *count] {
                        let entry = create_entry(Symbol::Constant(declaration.arity), get_address(declaration), false);
                        add_entry(&mut scope, resolve_synonym(declaration.name).into_owned(), entry)?;
                    }
                }
                ModuleUnit::Variables { first, count, .. } => {
                    for declaration in &module.variables[*first..*first + *count] {
                        let entry = create_entry(Symbol::Variable, get_address(declaration), false);
                        add_entry(&mut scope, resolve_synonym(declaration.name).into_owned(), entry)?;
                    }
                }
                ModuleUnit::Definition(index) => match &module.definitions[*index] {
                    Definition::Operator(definition) => {
                        if is_checked && self.recursive.contains(&get_address(definition)) {
                            let summary = self.check_operator(definition, &scope)?;
                            let is_constant = summary.level.base == 0 && summary.level.params == 0;
                            if !is_constant || summary.maxima.iter().any(|maximum| *maximum < ACTION_LEVEL) {
                                return Err("a non-constant recursive operator");
                            }
                        } else if is_checked {
                            let summary = self.check_operator(definition, &scope)?;
                            self.summaries.insert(get_address(definition), Rc::new(summary));
                        }
                        let symbol = Symbol::Operator(definition, module.name);
                        let entry = create_entry(symbol, get_address(definition), definition.is_local);
                        add_entry(&mut scope, resolve_synonym(definition.name).into_owned(), entry)?;
                    }
                    Definition::Function(definition) => {
                        if is_checked {
                            let level = self.check_function(definition, &scope)?;
                            self.function_levels.insert(get_address(definition), level);
                        }
                        let symbol = Symbol::Function(definition, module.name);
                        let entry = create_entry(symbol, get_address(definition), definition.is_local);
                        add_entry(&mut scope, resolve_synonym(definition.name).into_owned(), entry)?;
                    }
                },
                ModuleUnit::Instance(index) => {
                    let instance = &module.instances[*index];
                    if !instance.params.is_empty() {
                        return Err("an instance with parameters");
                    }
                    let target = self.get_scope(instance.module)?;
                    if is_checked {
                        self.check_substitutions(instance, &target, &scope)?;
                    }
                    match instance.name {
                        Some(instance_name) => {
                            let entry = create_entry(Symbol::Instance(instance), get_address(instance), instance.is_local);
                            add_entry(&mut scope, instance_name.to_string(), entry)?;
                        }
                        None => self.import_instance(instance, &target, &mut scope)?,
                    }
                }
                ModuleUnit::Assumption(index) => {
                    let assumption = &module.assumptions[*index];
                    if is_checked {
                        self.label_scopes.push(assumption.name.map(|_name| LabelScope { depth: self.locals.len(), names: vec![] }));
                        let level = self.check_expression(&assumption.expression, &scope)?;
                        self.label_scopes.pop();
                        if level.base > 0 {
                            return Err("a non-constant assumption");
                        }
                    }
                    if let Some(assumption_name) = assumption.name {
                        let entry = create_entry(Symbol::Fact, get_address(assumption), false);
                        add_entry(&mut scope, assumption_name.to_string(), entry)?;
                    }
                }
                ModuleUnit::Theorem(index) => {
                    let theorem = &module.theorems[*index];
                    let depth = self.locals.len();
                    // Generator.java:5657 and 5741: SANY allows labels only in a named theorem or assumption, and pops the theorem's scope before its proof.
                    let is_labeled = theorem.name.is_some() && matches!(theorem.statement, Statement::Expression(_));
                    self.label_scopes.push(is_labeled.then(|| LabelScope { depth, names: vec![] }));
                    let level = if is_checked { self.check_statement(&theorem.statement, &scope)? } else { Level::default() };
                    self.label_scopes.pop();
                    self.label_scopes.push(None);
                    if let Some(theorem_name) = theorem.name {
                        let entry = create_entry(Symbol::Fact, get_address(theorem), false);
                        add_entry(&mut scope, theorem_name.to_string(), entry)?;
                    }
                    if let Some(proof) = theorem.proof.as_ref().filter(|_proof| is_checked) {
                        self.check_proof(proof, level.base == TEMPORAL_LEVEL, &scope)?;
                    }
                    self.label_scopes.pop();
                    self.locals.truncate(depth);
                }
                ModuleUnit::Recursive { declarations, .. } if is_checked => {
                    self.declare_recursive(module, unit_index, declarations, &mut scope)?;
                }
                ModuleUnit::Recursive { .. } => {}
                ModuleUnit::Use(index) if is_checked => {
                    let use_or_hide = &module.uses[*index];
                    self.check_facts(&use_or_hide.facts, use_or_hide.is_hide, &scope)?;
                }
                ModuleUnit::Use(_) => {}
                ModuleUnit::Module(_) => return Err("an inner module"),
            }
        }
        scope.is_parameter_free =
            !scope.entries.values().any(|entry| matches!(entry.symbol, Symbol::Constant(_) | Symbol::Variable));
        scope.is_checked = is_checked;
        let scope = Rc::new(scope);
        self.scopes.insert(module.name, scope.clone());
        Ok(scope)
    }

    fn check_statement(&mut self, statement: &Statement<'static>, scope: &ModuleScope<'a>) -> FrontEndResult<Level> {
        match statement {
            Statement::Expression(expression) => self.check_expression(expression, scope),
            Statement::AssumeProve(assume_prove) => self.check_assume_prove(assume_prove, scope),
        }
    }

    fn check_assume_prove(&mut self, assume_prove: &AssumeProve<'static>, scope: &ModuleScope<'a>) -> FrontEndResult<Level> {
        if assume_prove.label.is_some() || assume_prove.is_boxed || assume_prove.is_prove_boxed {
            return Err("a labeled or boxed ASSUME/PROVE");
        }
        let mut level = Level::default();
        for hypothesis in &assume_prove.assumptions {
            let hypothesis_level = match hypothesis {
                Hypothesis::Expression(expression) => self.check_expression(expression, scope)?,
                Hypothesis::NewSymbol(symbol) => self.declare_new_symbol(symbol, scope)?,
                Hypothesis::AssumeProve(inner) => {
                    let depth = self.locals.len();
                    let inner_level = self.check_assume_prove(inner, scope)?;
                    self.locals.truncate(depth);
                    inner_level
                }
            };
            level = join(level, hypothesis_level);
        }
        Ok(join(level, self.check_expression(&assume_prove.conclusion, scope)?))
    }

    fn declare_new_symbol(&mut self, symbol: &NewSymbol<'static>, scope: &ModuleScope<'a>) -> FrontEndResult<Level> {
        let base = match symbol.level {
            SymbolLevel::Constant => 0,
            SymbolLevel::Variable | SymbolLevel::State => 1,
            SymbolLevel::Action => ACTION_LEVEL,
            SymbolLevel::Temporal => TEMPORAL_LEVEL,
        };
        if symbol.arity > 0 && (base > 0 || symbol.set.is_some()) {
            return Err("a NEW operator that is not a constant");
        }
        let level = match &symbol.set {
            Some(set) => join(Level { base, params: 0 }, self.check_expression(set, scope)?),
            None => Level { base, params: 0 },
        };
        if symbol.set.is_some() && level.base == TEMPORAL_LEVEL {
            return Err("a temporal NEW set");
        }
        self.declare(symbol.name, Local::Declared(base, symbol.arity), scope)?;
        Ok(level)
    }

    fn check_proof(&mut self, proof: &Proof<'static>, is_temporal: bool, scope: &ModuleScope<'a>) -> FrontEndResult<()> {
        match proof {
            Proof::Obvious { .. } | Proof::Omitted { .. } => Ok(()),
            Proof::By { facts, .. } => self.check_facts(facts, false, scope),
            Proof::Steps { steps, .. } => {
                let depth = self.locals.len();
                let step_depth = self.steps.len();
                for step in steps {
                    self.check_step(step, is_temporal, scope)?;
                }
                self.locals.truncate(depth);
                self.steps.truncate(step_depth);
                Ok(())
            }
        }
    }

    fn check_step(&mut self, step: &ProofStep<'static>, is_temporal: bool, scope: &ModuleScope<'a>) -> FrontEndResult<()> {
        if step.name.is_some() && (step.token.starts_with("<*>") || step.token.starts_with("<+>")) {
            return Err("a named step with an implicit number");
        }
        let depth = self.locals.len();
        let level = match &step.body {
            StepBody::UseOrHide(use_or_hide) => {
                self.check_facts(&use_or_hide.facts, use_or_hide.is_hide, scope)?;
                return self.name_step(step, false);
            }
            StepBody::Define { definitions, .. } => {
                for definition in definitions {
                    match definition {
                        DefinitionUnit::Definition(Definition::Operator(operator)) => {
                            let summary = self.check_operator(operator, scope)?;
                            self.declare(operator.name, Local::Operator(Rc::new(summary)), scope)?;
                        }
                        DefinitionUnit::Definition(Definition::Function(function)) => {
                            let level = self.check_function(function, scope)?;
                            self.declare(function.name, Local::Function(level, function.bounds.len()), scope)?;
                        }
                        DefinitionUnit::Instance(_) => return Err("a DEFINE step with an instance"),
                    }
                }
                return self.name_step(step, false);
            }
            StepBody::Instance(_) => return Err("an INSTANCE step"),
            StepBody::Assert { statement, .. } => self.check_statement(statement, scope)?,
            StepBody::Qed => Level::default(),
            StepBody::Case(expression) | StepBody::Have(expression) => self.check_expression(expression, scope)?,
            StepBody::Witness(expressions) => {
                let levels = self.check_all(expressions, scope)?;
                self.apply_builtin("$Witness", &levels)?
            }
            StepBody::Take { names, bounds, .. } => self.declare_step_names(names, bounds, scope)?,
            StepBody::Pick { names, bounds, body, .. } => {
                let range = self.declare_step_names(names, bounds, scope)?;
                join(range, self.check_expression(body, scope)?)
            }
        };
        let is_constant_step =
            matches!(step.body, StepBody::Case(_) | StepBody::Have(_) | StepBody::Take { .. } | StepBody::Witness(_));
        if is_temporal && is_constant_step && level.base > 0 {
            return Err("a non-constant step for a temporal goal");
        }
        if matches!(step.body, StepBody::Pick { .. }) && level.base == TEMPORAL_LEVEL {
            return Err("a temporal PICK");
        }
        let declared = self.locals.split_off(depth);
        let is_sufficed = matches!(step.body, StepBody::Assert { is_suffices: true, statement: Statement::AssumeProve(_) });
        let is_hidden_in_proof = is_sufficed || matches!(step.body, StepBody::Pick { .. });
        let is_kept = is_hidden_in_proof || matches!(step.body, StepBody::Take { .. });
        self.name_step(step, true)?;
        if let Some(proof) = &step.proof {
            if !is_hidden_in_proof {
                self.locals.extend(declared.iter().cloned());
            }
            let is_temporal_proof =
                level.base == TEMPORAL_LEVEL || is_temporal && matches!(step.body, StepBody::Case(_) | StepBody::Qed);
            self.check_proof(proof, is_temporal_proof, scope)?;
            self.locals.truncate(depth);
        }
        if is_kept {
            self.locals.extend(declared);
        }
        Ok(())
    }

    fn declare_step_names(
        &mut self,
        names: &[&'static str],
        bounds: &[Bound<'static>],
        scope: &ModuleScope<'a>,
    ) -> FrontEndResult<Level> {
        if bounds.is_empty() {
            for name in names {
                self.declare(name, Local::Bound, scope)?;
            }
            return Ok(Level::default());
        }
        let (range, _is_action_range) = self.check_ranges(bounds, scope)?;
        self.declare_bounds(bounds, scope)?;
        Ok(range)
    }

    fn name_step(&mut self, step: &ProofStep<'static>, is_fact: bool) -> FrontEndResult<()> {
        let Some(name) = &step.name else {
            return Ok(());
        };
        if self.steps.iter().any(|(existing, _)| existing == name) {
            return Err("a step name defined twice");
        }
        self.steps.push((name.clone(), is_fact));
        Ok(())
    }

    fn check_facts(&mut self, facts: &Facts<'static>, is_hide: bool, scope: &ModuleScope<'a>) -> FrontEndResult<()> {
        if facts.facts.is_empty() && facts.defs.is_empty() {
            return Err("an empty BY, USE or HIDE");
        }
        if facts.def_errors.is_some() {
            return Err("a DEF entry that is not a name");
        }
        for fact in &facts.facts {
            let Fact::Expression(expression) = fact else {
                return Err("a module cited as a fact");
            };
            match &expression.kind {
                ExpressionKind::Identifier { name, .. } if expression.parenthesized.is_none() => {
                    self.check_fact_name(name, is_hide, scope)?
                }
                _ if is_hide => return Err("a hidden fact that is not a name"),
                ExpressionKind::Identifier { .. }
                | ExpressionKind::Subexpression { .. }
                | ExpressionKind::OperatorReference { .. }
                | ExpressionKind::ExceptAt => return Err("a fact outside the front end's subset"),
                _ => {
                    self.check_expression(expression, scope)?;
                }
            }
        }
        for definition in &facts.defs {
            let Fact::Expression(Expression { kind: ExpressionKind::Identifier { name, .. }, parenthesized: None, .. }) =
                definition
            else {
                return Err("a DEF entry outside the front end's subset");
            };
            self.check_def_name(name, scope)?;
        }
        Ok(())
    }

    fn check_fact_name(&mut self, name: &str, is_hide: bool, scope: &ModuleScope<'a>) -> FrontEndResult<()> {
        if name.starts_with('<') {
            return match self.steps.iter().any(|(step, is_fact)| step == name && *is_fact) {
                true => Ok(()),
                false => Err("a step that is not a fact"),
            };
        }
        if split_instance_name(name).is_some() {
            return Err("a fact through an instance");
        }
        match self.resolve(name, scope)? {
            Resolved::Entry(Symbol::Fact) => Ok(()),
            _ if is_hide => Err("a hidden fact that is not a theorem, an assumption or a step"),
            Resolved::Local(Local::Declared(_, 0) | Local::Function(..))
            | Resolved::Entry(Symbol::Function(..) | Symbol::Constant(0) | Symbol::Variable) => Ok(()),
            Resolved::Local(Local::Operator(summary)) if summary.flows.is_empty() => Ok(()),
            Resolved::Entry(Symbol::Operator(definition, _)) if definition.params.is_empty() => Ok(()),
            _ => Err("a fact that is not a fact, a definition or a declaration"),
        }
    }

    fn check_def_name(&mut self, name: &str, scope: &ModuleScope<'a>) -> FrontEndResult<()> {
        if let Some((instance_name, member)) = split_instance_name(name) {
            let (target, member) = self.get_instance_member(instance_name, member, scope)?;
            return match target.entries.get(resolve_synonym(member).as_ref()) {
                Some(Entry { symbol: Symbol::Operator(..) | Symbol::Function(..), is_local: false, .. }) => Ok(()),
                _ => Err("a DEF entry that is not a definition"),
            };
        }
        if name.starts_with('<') {
            return Err("a DEF entry that is a step");
        }
        match self.resolve(name, scope)? {
            Resolved::Entry(Symbol::Operator(..) | Symbol::Function(..) | Symbol::Fact)
            | Resolved::Local(Local::Operator(_) | Local::Function(..)) => Ok(()),
            _ => Err("a DEF entry that is not a definition"),
        }
    }

    fn declare_recursive(
        &mut self,
        module: &'a Module<'static>,
        unit_index: usize,
        declarations: &[Declaration<'static>],
        scope: &mut ModuleScope<'a>,
    ) -> FrontEndResult<()> {
        let mut section_end = unit_index + 1;
        for declaration in declarations {
            let name = resolve_synonym(declaration.name);
            let defined = module.units.iter().enumerate().skip(unit_index + 1).find_map(|(index, unit)| match unit {
                ModuleUnit::Definition(definition_index) => match &module.definitions[*definition_index] {
                    Definition::Operator(definition) if resolve_synonym(definition.name) == name => Some((index, definition)),
                    _ => None,
                },
                _ => None,
            });
            let Some((index, definition)) = defined else {
                return Err("a RECURSIVE declaration without a definition");
            };
            if definition.params.len() != declaration.arity || definition.params.iter().any(|param| param.arity > 0) {
                return Err("a recursive definition whose parameters differ from its declaration");
            }
            section_end = section_end.max(index);
            let arity = declaration.arity;
            let summary = Summary {
                level: Level::default(),
                flows: vec![true; arity],
                maxima: vec![ACTION_LEVEL; arity],
                operators: vec![None; arity],
                crossings: vec![],
            };
            let address = get_address(definition);
            self.summaries.insert(address, Rc::new(summary));
            self.recursive.push(address);
            let entry = create_entry(Symbol::Operator(definition, module.name), address, definition.is_local);
            add_entry(scope, name.into_owned(), entry)?;
        }
        if module.units[unit_index + 1..section_end].iter().any(|unit| !matches!(unit, ModuleUnit::Definition(_))) {
            return Err("a recursive section that holds more than definitions");
        }
        Ok(())
    }

    fn check_substitutions(
        &mut self,
        instance: &Instance<'static>,
        target: &ModuleScope<'a>,
        scope: &ModuleScope<'a>,
    ) -> FrontEndResult<()> {
        let mut substituted: Vec<String> = vec![];
        for substitution in &instance.substitutions {
            let name = resolve_synonym(substitution.name).into_owned();
            let declared = match target.entries.get(&name).map(|entry| entry.symbol) {
                Some(Symbol::Constant(0)) => 0,
                Some(Symbol::Variable) => 1,
                _ => return Err("a substitution for a symbol that is not a declaration"),
            };
            if substituted.contains(&name) {
                return Err("a repeated substitution");
            }
            if self.check_expression(&substitution.expression, scope)?.base != declared {
                return Err("a substitution whose level differs from its declaration's");
            }
            substituted.push(name);
        }
        for (name, entry) in &target.entries {
            let declared = match entry.symbol {
                Symbol::Constant(0) => 0,
                Symbol::Constant(_) => return Err("an instance of a module with an operator constant"),
                Symbol::Variable => 1,
                _ => continue,
            };
            if substituted.contains(name) {
                continue;
            }
            let level = match scope.entries.get(name).map(|entry| entry.symbol) {
                Some(Symbol::Constant(0)) => 0,
                Some(Symbol::Variable) => 1,
                Some(Symbol::Operator(definition, module)) if definition.params.is_empty() => {
                    self.get_summary(definition, module)?.level.base
                }
                _ => return Err("an implicit substitution of a symbol that is not visible"),
            };
            if level != declared {
                return Err("an implicit substitution whose level differs from its declaration's");
            }
        }
        Ok(())
    }

    fn import_instance(
        &mut self,
        instance: &'a Instance<'static>,
        target: &ModuleScope<'a>,
        scope: &mut ModuleScope<'a>,
    ) -> FrontEndResult<()> {
        for (name, entry) in &target.entries {
            if entry.is_local {
                continue;
            }
            let is_origin_parameter_free = match entry.symbol {
                Symbol::Operator(_, module) | Symbol::Function(_, module) => self.get_scope(module)?.is_parameter_free,
                Symbol::Fact => false,
                Symbol::Instance(_) => return Err("an instance of a module that names instances"),
                Symbol::Constant(_) | Symbol::Variable => continue,
            };
            let instance_address =
                if target.is_parameter_free || is_origin_parameter_free { 0 } else { get_address(instance) };
            let origin = Origin { node: entry.origin.node, instance: instance_address.max(entry.origin.instance) };
            add_entry(scope, name.clone(), Entry { symbol: entry.symbol, origin, is_local: instance.is_local })?;
        }
        Ok(())
    }

    fn get_summary(&mut self, definition: &'a OperatorDefinition<'static>, module: &str) -> FrontEndResult<Rc<Summary>> {
        let address = get_address(definition);
        if let Some(summary) = self.summaries.get(&address) {
            return Ok(summary.clone());
        }
        if self.pending.contains(&address) {
            return Err("a recursive operator");
        }
        let scope = self.get_scope(module)?;
        self.pending.push(address);
        let locals = std::mem::take(&mut self.locals);
        let excepts = std::mem::take(&mut self.excepts);
        let label_scopes = std::mem::take(&mut self.label_scopes);
        let summary = self.check_operator(definition, &scope);
        self.locals = locals;
        self.excepts = excepts;
        self.label_scopes = label_scopes;
        self.pending.pop();
        let summary = Rc::new(summary?);
        self.summaries.insert(address, summary.clone());
        Ok(summary)
    }

    fn get_function_level(&mut self, definition: &'a FunctionDefinition<'static>, module: &str) -> FrontEndResult<Level> {
        let address = get_address(definition);
        if let Some(level) = self.function_levels.get(&address) {
            return Ok(*level);
        }
        if self.pending.contains(&address) {
            return Err("a recursive operator");
        }
        let scope = self.get_scope(module)?;
        self.pending.push(address);
        let locals = std::mem::take(&mut self.locals);
        let excepts = std::mem::take(&mut self.excepts);
        let label_scopes = std::mem::take(&mut self.label_scopes);
        let level = self.check_function(definition, &scope);
        self.locals = locals;
        self.excepts = excepts;
        self.label_scopes = label_scopes;
        self.pending.pop();
        let level = level?;
        self.function_levels.insert(address, level);
        Ok(level)
    }

    fn declare(&mut self, name: &str, local: Local, scope: &ModuleScope<'a>) -> FrontEndResult<()> {
        let name = resolve_synonym(name).into_owned();
        if get_builtin(&name).is_some()
            || scope.entries.contains_key(&name)
            || self.locals.iter().any(|(existing, _)| *existing == name)
        {
            return Err("a symbol defined twice");
        }
        self.locals.push((name, local));
        Ok(())
    }

    fn check_operator(
        &mut self,
        definition: &OperatorDefinition<'static>,
        scope: &ModuleScope<'a>,
    ) -> FrontEndResult<Summary> {
        let name = resolve_synonym(definition.name);
        if definition.params.iter().any(|param| resolve_synonym(param.name) == name) {
            return Err("a parameter named as its operator");
        }
        let params: Vec<(&str, usize)> = definition.params.iter().map(|param| (param.name, param.arity)).collect();
        self.push_label_scope();
        let summary = self.summarize(&params, &definition.body, scope);
        self.label_scopes.pop();
        summary
    }

    fn push_label_scope(&mut self) {
        let label_scope = (!self.label_scopes.iter().any(Option::is_none))
            .then(|| LabelScope { depth: self.locals.len(), names: vec![] });
        self.label_scopes.push(label_scope);
    }

    fn summarize(
        &mut self,
        params: &[(&str, usize)],
        body: &Expression<'static>,
        scope: &ModuleScope<'a>,
    ) -> FrontEndResult<Summary> {
        let first = self.maxima.len();
        if first + params.len() > MAXIMUM_PARAMS {
            return Err("too many parameters");
        }
        let depth = self.locals.len();
        let level = self.check_summarized_body(params, body, scope);
        self.locals.truncate(depth);
        let maxima = self.maxima.split_off(first);
        let operator_arguments = self.operator_arguments.split_off(first);
        let level = level?;
        let own = (first..first + maxima.len()).fold(0u64, |mask, bit| mask | 1 << bit);
        if operator_arguments.iter().flatten().flatten().any(|argument| argument.params & !own != 0) {
            return Err("an operator parameter whose arguments hold an outer parameter");
        }
        let mut crossings = vec![];
        for (bit, arguments) in self.operator_arguments.iter_mut().enumerate() {
            for (position, argument) in arguments.iter_mut().flatten().enumerate() {
                if argument.params & own != 0 {
                    crossings.push((bit, position, (argument.params & own) >> first));
                    argument.params &= !own;
                }
            }
        }
        let operators = operator_arguments
            .into_iter()
            .map(|arguments| {
                arguments.map(|arguments| {
                    arguments.into_iter().map(|argument| Level { base: argument.base, params: argument.params >> first }).collect()
                })
            })
            .collect();
        Ok(Summary {
            level: Level { base: level.base, params: level.params & !own },
            flows: (first..first + maxima.len()).map(|bit| level.params & 1 << bit != 0).collect(),
            maxima,
            operators,
            crossings,
        })
    }

    fn check_summarized_body(
        &mut self,
        params: &[(&str, usize)],
        body: &Expression<'static>,
        scope: &ModuleScope<'a>,
    ) -> FrontEndResult<Level> {
        for (name, arity) in params {
            let bit = self.maxima.len();
            self.maxima.push(TEMPORAL_LEVEL);
            let local = if *arity == 0 {
                self.operator_arguments.push(None);
                Local::Param(bit)
            } else {
                self.operator_arguments.push(Some(vec![Level::default(); *arity]));
                Local::OperatorParam(bit, *arity)
            };
            self.declare(name, local, scope)?;
        }
        self.check_expression(body, scope)
    }

    fn check_let_unit(&mut self, unit: LetUnit, pending: &mut Vec<(String, usize)>, scope: &ModuleScope<'a>) -> FrontEndResult<()> {
        match unit {
            LetUnit::Recursive(declaration) => {
                let arity = declaration.arity;
                let summary =
                    Summary { level: Level::default(), flows: vec![true; arity], maxima: vec![ACTION_LEVEL; arity], operators: vec![None; arity], crossings: vec![] };
                self.declare(declaration.name, Local::Operator(Rc::new(summary)), scope)?;
                pending.push((resolve_synonym(declaration.name).into_owned(), arity));
            }
            LetUnit::Definition(Definition::Operator(operator)) => {
                let name = resolve_synonym(operator.name).into_owned();
                let Some(position) = pending.iter().position(|(declared, _)| *declared == name) else {
                    let summary = self.check_operator(operator, scope)?;
                    return self.declare(operator.name, Local::Operator(Rc::new(summary)), scope);
                };
                if operator.params.len() != pending[position].1 || operator.params.iter().any(|param| param.arity > 0) {
                    return Err("a recursive definition whose parameters differ from its declaration");
                }
                pending.remove(position);
                let summary = self.check_operator(operator, scope)?;
                let is_constant = summary.level.base == 0 && summary.level.params == 0;
                if !is_constant || summary.maxima.iter().any(|maximum| *maximum < ACTION_LEVEL) {
                    return Err("a non-constant recursive operator");
                }
            }
            LetUnit::Definition(Definition::Function(function)) => {
                if pending.iter().any(|(declared, _)| *declared == resolve_synonym(function.name)) {
                    return Err("a function definition of a RECURSIVE declaration");
                }
                let level = self.check_function(function, scope)?;
                self.declare(function.name, Local::Function(level, function.bounds.len()), scope)?;
            }
            LetUnit::Instance(instance) => {
                let Some(instance_name) = instance.name.filter(|_name| instance.params.is_empty() && instance.substitutions.is_empty()) else {
                    return Err("a LET instance with parameters or substitutions");
                };
                if !self.get_scope(instance.module)?.is_parameter_free {
                    return Err("a LET instance of a module with declarations");
                }
                self.declare(instance_name, Local::Instance(instance.module), scope)?;
            }
        }
        Ok(())
    }

    fn check_function(&mut self, definition: &FunctionDefinition<'static>, scope: &ModuleScope<'a>) -> FrontEndResult<Level> {
        let depth = self.locals.len();
        self.push_label_scope();
        let level = self.check_function_body(definition, scope);
        self.label_scopes.pop();
        self.locals.truncate(depth);
        level
    }

    fn check_function_body(
        &mut self,
        definition: &FunctionDefinition<'static>,
        scope: &ModuleScope<'a>,
    ) -> FrontEndResult<Level> {
        let (ranges, _is_action_range) = self.check_ranges(&definition.bounds, scope)?;
        self.declare(definition.name, Local::Function(Level::default(), definition.bounds.len()), scope)?;
        self.declare_bounds(&definition.bounds, scope)?;
        let body = self.check_expression(&definition.body, scope)?;
        Ok(join(self.apply_builtin("$FcnConstructor", &[body])?, ranges))
    }

    fn check_ranges(&mut self, bounds: &[Bound<'static>], scope: &ModuleScope<'a>) -> FrontEndResult<(Level, bool)> {
        let mut level = Level::default();
        let mut is_action_range = false;
        for bound in bounds {
            if bound.shares_set {
                continue;
            }
            let range = self.check_expression(&bound.set, scope)?;
            if range.base > ACTION_LEVEL {
                return Err("a level error");
            }
            is_action_range |= range.base == ACTION_LEVEL;
            level = join(level, range);
        }
        Ok((level, is_action_range))
    }

    fn declare_bounds(&mut self, bounds: &[Bound<'static>], scope: &ModuleScope<'a>) -> FrontEndResult<()> {
        for bound in bounds {
            for name in get_pattern_names(&bound.pattern) {
                self.declare(name, Local::Bound, scope)?;
            }
        }
        Ok(())
    }

    fn place(&mut self, level: Level, maximum: u8) -> FrontEndResult<()> {
        if level.base > maximum {
            return Err("a level error");
        }
        for (bit, constraint) in self.maxima.iter_mut().enumerate() {
            if level.params & 1 << bit != 0 {
                *constraint = (*constraint).min(maximum);
            }
        }
        Ok(())
    }

    fn apply_builtin(&mut self, name: &str, args: &[Level]) -> FrontEndResult<Level> {
        let (_, arity, level, maxima, weights) = *get_builtin(name).ok_or("an unknown built-in operator")?;
        let (Some(maxima), Some(weights)) = (maxima, weights) else {
            return Err("a built-in operator without levels");
        };
        if arity >= 0 && args.len() != arity as usize {
            return Err("a built-in operator applied to the wrong number of arguments");
        }
        let mut result = Level { base: level as u8, params: 0 };
        for (index, argument) in args.iter().enumerate() {
            let position = if arity < 0 { 0 } else { index };
            self.place(*argument, maxima[position] as u8)?;
            if weights[position] > 0 {
                result = join(result, *argument);
            }
        }
        Ok(result)
    }

    fn apply_summary(
        &mut self,
        summary: &Summary,
        args: &[Expression<'static>],
        scope: &ModuleScope<'a>,
    ) -> FrontEndResult<Level> {
        if args.len() != summary.flows.len() {
            return Err("an operator applied to the wrong number of arguments");
        }
        let mut arguments = Vec::with_capacity(args.len());
        for (argument, operator) in args.iter().zip(&summary.operators) {
            arguments.push(match operator {
                None => Argument::Value(self.check_expression(argument, scope)?),
                Some(positions) => self.check_operator_argument(argument, positions.len(), scope)?,
            });
        }
        let mut result = summary.level;
        for (index, argument) in arguments.iter().enumerate() {
            let level = get_argument_level(argument);
            self.place(level, summary.maxima[index])?;
            if summary.flows[index] {
                result = join(result, level);
            }
            let Some(positions) = &summary.operators[index] else {
                continue;
            };
            for (position, required) in positions.iter().enumerate() {
                match argument {
                    Argument::Definition(_, operator_summary) => {
                        let maximum = operator_summary.maxima[position];
                        if required.base > maximum {
                            return Err("a level error in an operator argument");
                        }
                        for (other_index, other) in arguments.iter().enumerate() {
                            if required.params & 1 << other_index != 0 {
                                self.place(get_argument_level(other), maximum)?;
                            }
                        }
                    }
                    Argument::Param(bit) => {
                        let mut passed = Level { base: required.base, params: 0 };
                        for (other_index, other) in arguments.iter().enumerate() {
                            if required.params & 1 << other_index != 0 {
                                passed = join(passed, get_argument_level(other));
                            }
                        }
                        let passed_arguments = self.operator_arguments[*bit].as_mut().ok_or("an operator parameter without arguments")?;
                        passed_arguments[position] = join(passed_arguments[position], passed);
                    }
                    Argument::Value(_) => return Err("a value passed for an operator parameter"),
                }
            }
        }
        for (bit, position, mask) in &summary.crossings {
            let mut passed = Level::default();
            for (index, argument) in arguments.iter().enumerate() {
                if mask & 1 << index != 0 {
                    passed = join(passed, get_argument_level(argument));
                }
            }
            let passed_arguments = self.operator_arguments[*bit].as_mut().ok_or("an operator parameter without arguments")?;
            passed_arguments[*position] = join(passed_arguments[*position], passed);
        }
        Ok(result)
    }

    fn check_operator_argument(
        &mut self,
        argument: &Expression<'static>,
        arity: usize,
        scope: &ModuleScope<'a>,
    ) -> FrontEndResult<Argument> {
        if argument.parenthesized.is_some() {
            return Err("a parenthesized operator argument");
        }
        let summary = match &argument.kind {
            ExpressionKind::Identifier { name, selector_ranges: None, .. } => match self.resolve(name, scope)? {
                Resolved::Entry(Symbol::Operator(definition, module)) => self.get_summary(definition, module)?,
                Resolved::Local(Local::Operator(summary)) => summary,
                Resolved::Local(Local::OperatorParam(bit, param_arity)) if param_arity == arity => {
                    return Ok(Argument::Param(bit));
                }
                Resolved::Local(Local::Declared(0, declared_arity)) if declared_arity == arity && arity > 0 => Rc::new(Summary {
                    level: Level::default(),
                    flows: vec![true; arity],
                    maxima: vec![TEMPORAL_LEVEL; arity],
                    operators: vec![None; arity],
                    crossings: vec![],
                }),
                _ => return Err("an operator argument that is not a definition"),
            },
            ExpressionKind::Lambda { params, body, operator: None, .. } if argument.location.range.is_some() => {
                let params: Vec<(&str, usize)> = params.iter().map(|name| (*name, 0)).collect();
                self.label_scopes.push(None);
                let summary = self.summarize(&params, body, scope);
                self.label_scopes.pop();
                Rc::new(summary?)
            }
            ExpressionKind::OperatorReference { operator, .. } => match self.resolve(operator, scope)? {
                Resolved::Entry(Symbol::Operator(definition, module)) => self.get_summary(definition, module)?,
                _ => return Err("an operator argument that is not a definition"),
            },
            _ => return Err("an operator argument outside the front end's subset"),
        };
        if summary.flows.len() != arity || summary.operators.iter().any(Option::is_some) {
            return Err("an operator argument of the wrong arity");
        }
        Ok(Argument::Definition(summary.level, summary))
    }

    fn get_instance_member<'n>(
        &mut self,
        instance_name: &str,
        member: &'n str,
        scope: &ModuleScope<'a>,
    ) -> FrontEndResult<(Rc<ModuleScope<'a>>, &'n str)> {
        let module = match self.locals.iter().rev().find(|(existing, _)| existing == instance_name) {
            Some((_, Local::Instance(module))) => *module,
            Some(_) => return Err("an instance reference through a local name"),
            None => match scope.entries.get(instance_name) {
                Some(Entry { symbol: Symbol::Instance(instance), .. }) => instance.module,
                _ => return Err("a reference through a name that is not an instance"),
            },
        };
        let mut target = self.get_scope(module)?;
        let mut member = member;
        while let Some((inner_name, inner_member)) = split_instance_name(member) {
            let inner = match target.entries.get(inner_name) {
                Some(Entry { symbol: Symbol::Instance(inner), is_local: false, .. }) => *inner,
                _ => return Err("a reference through a name that is not an instance"),
            };
            target = self.get_scope(inner.module)?;
            member = inner_member;
        }
        Ok((target, member))
    }

    fn resolve(&mut self, name: &str, scope: &ModuleScope<'a>) -> FrontEndResult<Resolved<'a>> {
        if let Some((instance_name, member)) = split_instance_name(name) {
            let (target, member) = self.get_instance_member(instance_name, member, scope)?;
            return match target.entries.get(resolve_synonym(member).as_ref()) {
                Some(Entry { symbol: symbol @ (Symbol::Operator(..) | Symbol::Function(..)), is_local: false, .. }) => {
                    Ok(Resolved::Entry(*symbol))
                }
                _ => Err("an instance member that is not a definition"),
            };
        }
        let name = resolve_synonym(name);
        if let Some((_, local)) = self.locals.iter().rev().find(|(existing, _)| *existing == name) {
            return Ok(Resolved::Local(local.clone()));
        }
        if let Some(entry) = scope.entries.get(name.as_ref()) {
            return Ok(Resolved::Entry(entry.symbol));
        }
        get_builtin(&name).map(Resolved::Builtin).ok_or("an unknown symbol")
    }

    fn check_identifier(&mut self, name: &str, scope: &ModuleScope<'a>) -> FrontEndResult<Level> {
        match self.resolve(name, scope)? {
            Resolved::Local(Local::Bound) => Ok(Level::default()),
            Resolved::Local(Local::Param(bit)) => Ok(Level { base: 0, params: 1 << bit }),
            Resolved::Local(Local::Operator(summary)) if summary.flows.is_empty() => Ok(summary.level),
            Resolved::Local(Local::Function(level, _)) => Ok(level),
            Resolved::Local(Local::Declared(base, 0)) => Ok(Level { base, params: 0 }),
            Resolved::Entry(Symbol::Constant(0)) => Ok(Level::default()),
            Resolved::Entry(Symbol::Variable) => Ok(Level { base: 1, params: 0 }),
            Resolved::Entry(Symbol::Operator(definition, module)) if definition.params.is_empty() => {
                Ok(self.get_summary(definition, module)?.level)
            }
            Resolved::Entry(Symbol::Function(definition, module)) => self.get_function_level(definition, module),
            Resolved::Builtin(operator) if operator.1 == 0 => self.apply_builtin(operator.0, &[]),
            _ => Err("an operator used without its arguments"),
        }
    }

    fn check_apply(
        &mut self,
        operator: &str,
        args: &[Expression<'static>],
        scope: &ModuleScope<'a>,
    ) -> FrontEndResult<Level> {
        match self.resolve(operator, scope)? {
            Resolved::Builtin(builtin) => {
                let levels = self.check_all(args, scope)?;
                let name = builtin.0;
                if matches!(name, "[]" | "<>" | "'" | "ENABLED" | "UNCHANGED") {
                    return Err("a temporal or action operator in application form");
                }
                if matches!(name, "\\land" | "\\lor" | "=>" | "\\equiv") && is_mixed(&levels) {
                    return Err("a temporal formula and an action under one connective");
                }
                if matches!(name, "~>" | "-+->") && levels.iter().any(|level| level.base == ACTION_LEVEL) {
                    return Err("an action under a temporal operator");
                }
                self.apply_builtin(name, &levels)
            }
            Resolved::Entry(Symbol::Operator(definition, module)) => {
                let summary = self.get_summary(definition, module)?;
                self.apply_summary(&summary, args, scope)
            }
            Resolved::Local(Local::Operator(summary)) => self.apply_summary(&summary, args, scope),
            Resolved::Local(Local::Declared(0, arity)) if arity > 0 => {
                let levels = self.check_all(args, scope)?;
                if levels.len() != arity {
                    return Err("a NEW operator applied to the wrong number of arguments");
                }
                Ok(levels.into_iter().fold(Level::default(), join))
            }
            Resolved::Entry(Symbol::Constant(arity)) if arity > 0 => {
                let levels = self.check_all(args, scope)?;
                if levels.len() != arity {
                    return Err("an operator constant applied to the wrong number of arguments");
                }
                Ok(levels.into_iter().fold(Level::default(), join))
            }
            Resolved::Local(Local::OperatorParam(bit, arity)) => {
                let levels = self.check_all(args, scope)?;
                if levels.len() != arity {
                    return Err("an operator parameter applied to the wrong number of arguments");
                }
                let mut result = Level { base: 0, params: 1 << bit };
                for (position, level) in levels.iter().enumerate() {
                    result = join(result, *level);
                    let arguments = self.operator_arguments[bit].as_mut().ok_or("an operator parameter without arguments")?;
                    arguments[position] = join(arguments[position], *level);
                }
                Ok(result)
            }
            _ => Err("an application of a symbol that is not an operator"),
        }
    }

    fn check_all(&mut self, expressions: &[Expression<'static>], scope: &ModuleScope<'a>) -> FrontEndResult<Vec<Level>> {
        expressions.iter().map(|expression| self.check_expression(expression, scope)).collect()
    }

    fn check_expression(&mut self, expression: &Expression<'static>, scope: &ModuleScope<'a>) -> FrontEndResult<Level> {
        let depth = self.locals.len();
        let level = self.check_expression_kind(expression, scope);
        self.locals.truncate(depth);
        level
    }

    fn check_expression_kind(
        &mut self,
        expression: &Expression<'static>,
        scope: &ModuleScope<'a>,
    ) -> FrontEndResult<Level> {
        match &expression.kind {
            ExpressionKind::Number { .. } | ExpressionKind::Decimal { .. } | ExpressionKind::String { .. } => {
                Ok(Level::default())
            }
            ExpressionKind::Identifier { name, .. } => self.check_identifier(name, scope),
            ExpressionKind::Apply { operator, args, argument_counts, .. } => {
                if argument_counts.is_some() {
                    return Err("an application through an instance with parameters");
                }
                self.check_apply(operator, args, scope)
            }
            ExpressionKind::Junction { junction, operands, is_bulleted, .. } => {
                let levels = self.check_all(operands, scope)?;
                if *is_bulleted {
                    if is_mixed(&levels) {
                        return Err("a temporal formula and an action in one junction list");
                    }
                    return self.apply_builtin(if *junction == Junction::And { "$ConjList" } else { "$DisjList" }, &levels);
                }
                let name = if *junction == Junction::And { "\\land" } else { "\\lor" };
                let mut result = levels[0];
                for level in &levels[1..] {
                    if is_mixed(&[result, *level]) {
                        return Err("a temporal formula and an action under one connective");
                    }
                    result = self.apply_builtin(name, &[result, *level])?;
                }
                Ok(result)
            }
            ExpressionKind::Prime(inner) => {
                let level = self.check_expression(inner, scope)?;
                self.apply_builtin("'", &[level])
            }
            ExpressionKind::Unchanged(inner) => {
                let level = self.check_expression(inner, scope)?;
                self.apply_builtin("UNCHANGED", &[level])
            }
            ExpressionKind::Enabled(inner) => {
                let level = self.check_expression(inner, scope)?;
                self.apply_builtin("ENABLED", &[level])
            }
            ExpressionKind::Always(inner) | ExpressionKind::Eventually(inner) => {
                let is_always = matches!(expression.kind, ExpressionKind::Always(_));
                let level = self.check_expression(inner, scope)?;
                let is_action_form = matches!(inner.kind, ExpressionKind::Action { is_angle, .. } if is_angle != is_always);
                if level.base == ACTION_LEVEL && !is_action_form {
                    return Err("[] or <> followed by an action");
                }
                self.apply_builtin(if is_always { "[]" } else { "<>" }, &[level])
            }
            ExpressionKind::If { condition, consequent, alternative } => {
                let levels = [
                    self.check_expression(condition, scope)?,
                    self.check_expression(consequent, scope)?,
                    self.check_expression(alternative, scope)?,
                ];
                self.apply_builtin("$IfThenElse", &levels)
            }
            ExpressionKind::Case { arms, other, .. } => {
                let mut pairs = Vec::with_capacity(arms.len() + 1);
                for arm in arms {
                    let levels = [self.check_expression(&arm.condition, scope)?, self.check_expression(&arm.body, scope)?];
                    pairs.push(self.apply_builtin("$Pair", &levels)?);
                }
                if let Some(other) = other {
                    let levels = [Level::default(), self.check_expression(other, scope)?];
                    pairs.push(self.apply_builtin("$Pair", &levels)?);
                }
                self.apply_builtin("$Case", &pairs)
            }
            ExpressionKind::Let { definitions, instances, recursive, body } => {
                let mut units: Vec<(u32, u32, LetUnit)> = definitions
                    .iter()
                    .map(|definition| {
                        let location = match definition {
                            Definition::Operator(operator) => operator.location,
                            Definition::Function(function) => function.location,
                        };
                        (location.line, location.column, LetUnit::Definition(definition))
                    })
                    .collect();
                for instance in instances.iter().flatten() {
                    units.push((instance.location.line, instance.location.column, LetUnit::Instance(instance)));
                }
                for declaration in recursive.iter().flatten() {
                    units.push((declaration.location.line, declaration.location.column, LetUnit::Recursive(declaration)));
                }
                units.sort_by_key(|unit| (unit.0, unit.1));
                let mut pending: Vec<(String, usize)> = vec![];
                for (_line, _column, unit) in units {
                    self.check_let_unit(unit, &mut pending, scope)?;
                }
                if !pending.is_empty() {
                    return Err("a RECURSIVE declaration without a definition");
                }
                self.check_expression_kind(body, scope)
            }
            ExpressionKind::Quantified { quantifier, bounds, body } => {
                let (ranges, is_action_range) = self.check_ranges(bounds, scope)?;
                self.declare_bounds(bounds, scope)?;
                let body = self.check_expression_kind(body, scope)?;
                let name = if *quantifier == Quantifier::Exists { "$BoundedExists" } else { "$BoundedForall" };
                let level = join(self.apply_builtin(name, &[body])?, ranges);
                if level.base == TEMPORAL_LEVEL && is_action_range {
                    return Err("an action-level bound of a temporal formula");
                }
                Ok(level)
            }
            ExpressionKind::UnboundedQuantifier { quantifier, names, body, is_temporal, .. } => {
                for name in names {
                    self.declare(name, Local::Bound, scope)?;
                }
                let body = self.check_expression_kind(body, scope)?;
                let name = match (quantifier, is_temporal) {
                    (Quantifier::Exists, false) => "$UnboundedExists",
                    (Quantifier::Forall, false) => "$UnboundedForall",
                    (Quantifier::Exists, true) => "$TemporalExists",
                    (Quantifier::Forall, true) => "$TemporalForall",
                };
                self.apply_builtin(name, &[body])
            }
            ExpressionKind::Choose { pattern, set, body } => {
                let range = match set {
                    Some(set) => self.check_expression(set, scope)?,
                    None => Level::default(),
                };
                if range.base > ACTION_LEVEL {
                    return Err("a level error");
                }
                for name in get_pattern_names(pattern) {
                    self.declare(name, Local::Bound, scope)?;
                }
                let body = self.check_expression_kind(body, scope)?;
                let name = if set.is_some() { "$BoundedChoose" } else { "$UnboundedChoose" };
                Ok(join(self.apply_builtin(name, &[body])?, range))
            }
            ExpressionKind::SetEnumeration { elements } => {
                let levels = self.check_all(elements, scope)?;
                self.apply_builtin("$SetEnumerate", &levels)
            }
            ExpressionKind::SetFilter { bound, predicate } => {
                let bounds = std::slice::from_ref(&**bound);
                let (range, _is_action_range) = self.check_ranges(bounds, scope)?;
                self.declare_bounds(bounds, scope)?;
                let predicate = self.check_expression_kind(predicate, scope)?;
                Ok(join(self.apply_builtin("$SubsetOf", &[predicate])?, range))
            }
            ExpressionKind::SetMap { expression: mapped, bounds } => {
                let (ranges, _is_action_range) = self.check_ranges(bounds, scope)?;
                self.declare_bounds(bounds, scope)?;
                let mapped = self.check_expression_kind(mapped, scope)?;
                Ok(join(self.apply_builtin("$SetOfAll", &[mapped])?, ranges))
            }
            ExpressionKind::Tuple { elements } => {
                let levels = self.check_all(elements, scope)?;
                self.apply_builtin("$Tuple", &levels)
            }
            ExpressionKind::FunctionConstruction { bounds, body } => {
                let (ranges, _is_action_range) = self.check_ranges(bounds, scope)?;
                self.declare_bounds(bounds, scope)?;
                let body = self.check_expression_kind(body, scope)?;
                Ok(join(self.apply_builtin("$FcnConstructor", &[body])?, ranges))
            }
            ExpressionKind::FunctionSet { domain, range } => {
                let levels = [self.check_expression(domain, scope)?, self.check_expression(range, scope)?];
                self.apply_builtin("$SetOfFcns", &levels)
            }
            ExpressionKind::Record { is_set, fields } => {
                let mut pairs = Vec::with_capacity(fields.len());
                for (index, field) in fields.iter().enumerate() {
                    if fields[..index].iter().any(|other| other.name == field.name) {
                        return Err("non-unique record fields");
                    }
                    let levels = [Level::default(), self.check_expression(&field.value, scope)?];
                    pairs.push(self.apply_builtin("$Pair", &levels)?);
                }
                self.apply_builtin(if *is_set { "$SetOfRcds" } else { "$RcdConstructor" }, &pairs)
            }
            ExpressionKind::Except { function, updates } => {
                let function = self.check_expression(function, scope)?;
                let mut operands = Vec::with_capacity(updates.len() + 1);
                operands.push(function);
                let mut prior = function;
                for update in updates {
                    let mut steps = Vec::with_capacity(update.path.len());
                    for step in &update.path {
                        steps.push(match step {
                            ExceptPathStep::Field { .. } => Level::default(),
                            ExceptPathStep::Index { args, .. } => {
                                let levels = self.check_all(args, scope)?;
                                if levels.len() == 1 { levels[0] } else { self.apply_builtin("$Tuple", &levels)? }
                            }
                        });
                    }
                    let path = self.apply_builtin("$Seq", &steps)?;
                    self.excepts.push(prior);
                    let value = self.check_expression(&update.value, scope);
                    self.excepts.pop();
                    let pair = self.apply_builtin("$Pair", &[path, value?])?;
                    prior = join(prior, pair);
                    operands.push(pair);
                }
                self.apply_builtin("$Except", &operands)
            }
            ExpressionKind::ExceptAt => self.excepts.last().copied().ok_or("@ outside EXCEPT"),
            ExpressionKind::FunctionApplication { function, args } => {
                if let ExpressionKind::Identifier { name, .. } = &function.kind {
                    let count = match self.resolve(name, scope)? {
                        Resolved::Entry(Symbol::Function(definition, _)) => Some(definition.bounds.len()),
                        Resolved::Local(Local::Function(_, count)) => Some(count),
                        _ => None,
                    };
                    if count.is_some_and(|count| args.len() >= 2 && count != args.len()) {
                        return Err("a function applied to the wrong number of arguments");
                    }
                }
                let function = self.check_expression(function, scope)?;
                let levels = self.check_all(args, scope)?;
                let argument = if levels.len() == 1 { levels[0] } else { self.apply_builtin("$Tuple", &levels)? };
                self.apply_builtin("$FcnApply", &[function, argument])
            }
            ExpressionKind::FieldAccess { record, .. } => {
                let record = self.check_expression(record, scope)?;
                self.apply_builtin("$RcdSelect", &[record, Level::default()])
            }
            ExpressionKind::Product { factors } => {
                let levels = self.check_all(factors, scope)?;
                self.apply_builtin("$CartesianProd", &levels)
            }
            ExpressionKind::Action { is_angle, action, subscript } => {
                let levels = [self.check_expression(action, scope)?, self.check_expression(subscript, scope)?];
                self.apply_builtin(if *is_angle { "$AngleAct" } else { "$SquareAct" }, &levels)
            }
            ExpressionKind::Fairness { is_strong, subscript, action } => {
                let levels = [self.check_expression(subscript, scope)?, self.check_expression(action, scope)?];
                self.apply_builtin(if *is_strong { "$SF" } else { "$WF" }, &levels)
            }
            ExpressionKind::Label { name, params, body, .. } => {
                let Some(Some(label_scope)) = self.label_scopes.last() else {
                    return Err("a label outside a definition");
                };
                if !self.excepts.is_empty() {
                    return Err("a label inside EXCEPT");
                }
                let bound: Vec<&str> = self.locals[label_scope.depth..]
                    .iter()
                    .filter(|(_, local)| matches!(local, Local::Bound))
                    .map(|(bound_name, _)| bound_name.as_str())
                    .collect();
                let is_exact = params.len() == bound.len()
                    && params.iter().enumerate().all(|(index, param)| bound.contains(param) && !params[..index].contains(param));
                if !is_exact || label_scope.names.iter().any(|existing| existing == name) {
                    return Err("a label whose parameters or name SANY rejects");
                }
                self.label_scopes.push(Some(LabelScope { depth: self.locals.len(), names: vec![] }));
                let level = self.check_expression(body, scope);
                self.label_scopes.pop();
                if let Some(Some(label_scope)) = self.label_scopes.last_mut() {
                    label_scope.names.push(name.to_string());
                }
                level
            }
            ExpressionKind::Subexpression { selectors, .. } => {
                let [Selector::Name { name, args }, Selector::Operand(Operand::Number(number))] = selectors.as_slice() else {
                    return Err("an expression outside the front end's subset");
                };
                if !args.is_empty() || split_instance_name(name).is_some() {
                    return Err("an expression outside the front end's subset");
                }
                let Resolved::Entry(Symbol::Operator(definition, _)) = self.resolve(name, scope)? else {
                    return Err("a subexpression of a symbol that is not a definition");
                };
                if scope.entries.get(resolve_synonym(name).as_ref()).is_none_or(|entry| entry.origin.instance != 0) {
                    return Err("a subexpression of an instantiated definition");
                }
                let ExpressionKind::Junction { operands, is_bulleted: true, .. } = &definition.body.kind else {
                    return Err("a subexpression of a definition that is not a bulleted list");
                };
                let index = *number as usize;
                let is_operand = number.fract() == 0.0 && (1..=operands.len()).contains(&index);
                if !definition.params.is_empty() || definition.is_recursive || definition.body.parenthesized.is_some() || !is_operand {
                    return Err("a subexpression the front end does not select");
                }
                let locals = std::mem::take(&mut self.locals);
                let excepts = std::mem::take(&mut self.excepts);
                let label_scopes = std::mem::take(&mut self.label_scopes);
                let level = self.check_expression(&operands[index - 1], scope);
                self.locals = locals;
                self.excepts = excepts;
                self.label_scopes = label_scopes;
                self.apply_builtin("$Nop", &[level?])
            }
            _ => Err("an expression outside the front end's subset"),
        }
    }
}
