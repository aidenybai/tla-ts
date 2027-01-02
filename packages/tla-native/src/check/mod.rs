pub mod bags;
pub mod compile;
pub mod config;
pub mod errors;
pub mod eval;
mod failure;
pub mod fingerprint;
pub mod front_end;
pub mod fx_hash;
pub mod jar_data;
pub mod java_overrides;
pub mod json;
pub mod pretty_print;
pub mod lint;
pub mod liveness;
pub mod liveness_checker;
pub mod messages;
pub mod successors;
pub mod symmetry;
pub mod tableau;
pub mod tlc_order;
mod typed;
pub mod value;

use std::cell::{Cell, RefCell};
use std::collections::hash_map::RandomState;
use std::collections::HashMap;
use std::hash::{BuildHasher, Hasher};
use std::fs;
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use crate::ast::{Definition, Expression, ExpressionKind, Module, Statement};
use crate::lexer::{Token, TokenKind};
use crate::parser::parse_module;
use crate::sany::parse::{extract_module, for_each_child, for_each_definition_expression, parse_sany_specification, SanyFailure};
use crate::sany::report::{read_text, PcalValidator};
use crate::sany::standard::get_standard_module;

use compile::{Callee, CompiledDefinition, Compiler, DefinitionEntry, DefinitionId, Level, Node, NodeKind, Taint, STANDARD_MODULES};
use java_overrides::read_class_file;
use config::parse_config;
use errors::{config_error, feature_error, tlc_error, unsupported, CheckResult};
use eval::{Env, EvalState, Evaluator, StateRef};
use failure::{FailedCheck, NextFailure};
use errors::{stopped, CheckError, CheckErrorKind};
use typed::{compile_action, compile_predicate, count_empty, is_same_successor, TypedAction, TypedCheck};
use messages::{get_coded_message, get_unexpected_exception, CODE_CONSTANT_LEVEL_INVARIANT, CODE_SUBSCRIPT_UNDETERMINED, CODE_SUBSCRIPT_MISSING_VARIABLE, with_unexpected_exception, format_nested_message, CODE_GENERAL, CODE_ASSUMPTION_FALSE, CODE_ASSUMPTION_EVALUATION_ERROR, CODE_INITIAL_STATE, CODE_INVARIANT_VIOLATED_INITIAL, CODE_PROPERTY_VIOLATED_INITIAL, CODE_INVARIANT_VIOLATED_BEHAVIOR, CODE_INCOMPLETE_SUCCESSOR, CODE_ACTION_PROPERTY_VIOLATED_BEHAVIOR, CODE_DEADLOCK_REACHED, CODE_TEMPORAL_PROPERTY_VIOLATED, CODE_FAIRNESS_TAUTOLOGY, CODE_BEHAVIOR_UP_TO_THIS_POINT, CODE_BACK_TO_STATE, CODE_JAVA_OVERRIDE_LOADED, CODE_STARTING, CODE_FINISHED, CODE_MODEL_CHECKING, CODE_COMPUTING_INIT, CODE_INIT_GENERATED_1, CODE_INIT_GENERATED_2, CODE_CHECKING_TEMPORAL, CODE_SUCCESS, CODE_SEARCH_DEPTH, CODE_STATS, CODE_PROGRESS, CODE_TEMPORAL_BRANCHES, CODE_STATE_PRINT_2, CODE_STATE_PRINT_3, CODE_SANY_FINISHED, CODE_STARTING_SANY, CODE_STATE_LEVEL_PROPERTY, CODE_NO_SPECIFICATION_BUT_PROPERTY, CODE_NO_FAIRNESS_BUT_PROPERTY, CODE_VERSION, CODE_COUNTER_EXAMPLE, CODE_CHECKING_TEMPORAL_END, CODE_STATE_GRAPH_OUTDEGREE, CODE_COMPUTING_INIT_PROGRESS, CODE_LIVENESS_SYMMETRY, CODE_JAVA_OVERRIDE_MISMATCH, CODE_TRACE_SPEC_WRITTEN, CODE_PARSING_FAILED, LEVEL_NONE, LEVEL_ERROR, LEVEL_WARNING, LEVEL_STATE, format_inner_message, MessagePrinter};
use front_end::check_front_end;
use lint::{accept_specification, analyze_specification, is_lint_clean, UNLINTED_MODULES};
use liveness::{create_tautology_error, get_live_formula, get_violated_properties, LiveAtoms, LiveConverter, TemporalProperty};
use liveness_checker::{Lasso, LiveSource, LiveSuccessor, LivenessChecker};
use fingerprint::{get_actual_probability, get_fingerprint_distance, set_fingerprint_polynomial, Fingerprinter, FINGERPRINT_POLYNOMIALS};
use successors::{is_complete, Partial, Run, Runner, SpecAction};
use symmetry::{get_checked_operand, get_permuted_sets, get_representative, get_symmetry_group, Permutation};
use tlc_order::{OrderedModule, SymbolKind, TlcOrder};
use value::{canonicalize, contains_lazy, format_value, has_lazy_print_form, values_equal, Interner, Value};

const OUT_DEGREE_BUCKETS: usize = 32;

const UNSUPPORTED_EXIT: u8 = 150;
const EXIT_ASSUMPTION_VIOLATION: u8 = 10;
const EXIT_SAFETY_VIOLATION: u8 = 12;
const EXIT_CONFIG_PARSE_ERROR: u8 = 151;
const EXIT_SPEC_PARSE_ERROR: u8 = 150;
const EXIT_LIVENESS_VIOLATION: u8 = 13;
const EXIT_ERROR: u8 = 255;
const ALIAS_EVAL_ERROR: &str = "_ALIASEvalError";

fn leak(text: String) -> &'static str {
    Box::leak(text.into_boxed_str())
}

struct Arguments {
    config: String,
    spec: String,
    jar: String,
    libraries: Vec<String>,
    fingerprint_index: Option<usize>,
    seed: Option<i64>,
    properties: Vec<(String, String)>,
    is_tool: bool,
    is_periodic: bool,
    is_deadlock_checked: bool,
    is_warning_enabled: bool,
    is_trace_spec_disabled: bool,
}

fn parse_arguments(args: &[String]) -> CheckResult<Arguments> {
    let mut parsed = Arguments {
        config: String::new(),
        spec: String::new(),
        jar: String::new(),
        libraries: vec![],
        fingerprint_index: None,
        seed: None,
        properties: vec![],
        is_tool: false,
        is_periodic: true,
        is_deadlock_checked: true,
        is_warning_enabled: true,
        is_trace_spec_disabled: false,
    };
    let mut index = 0;
    while index < args.len() {
        let argument = args[index].as_str();
        match argument {
            "-cp" => {
                parsed.jar = args.get(index + 1).cloned().unwrap_or_default();
                index += 2;
            }
            "tlc2.TLC" | "-modelcheck" | "-cleanup" | "-gzip" | "-debug" => index += 1,
            "-tool" => {
                parsed.is_tool = true;
                index += 1;
            }
            "-deadlock" => {
                parsed.is_deadlock_checked = false;
                index += 1;
            }
            "-nowarning" => {
                parsed.is_warning_enabled = false;
                index += 1;
            }
            "-noGenerateSpecTE" => {
                parsed.is_trace_spec_disabled = true;
                index += 1;
            }
            _ if argument.eq_ignore_ascii_case("-note") => {
                parsed.is_trace_spec_disabled = true;
                index += 1;
            }
            "-metadir" if index + 1 < args.len() => index += 2,
            "-lncheck" if index + 1 < args.len() => {
                let strategy = args[index + 1].to_lowercase();
                if strategy == "off" {
                    return Err(unsupported("-lncheck off"));
                }
                parsed.is_periodic = strategy != "final" && strategy != "seqfinal";
                index += 2;
            }
            "-workers" => {
                if args.get(index + 1).map(String::as_str) != Some("1") {
                    return Err(unsupported("more than one worker"));
                }
                index += 2;
            }
            "-config" => {
                parsed.config = args.get(index + 1).cloned().unwrap_or_default();
                index += 2;
            }
            "-fp" => {
                let fingerprint_index = args.get(index + 1).and_then(|text| text.parse::<usize>().ok());
                parsed.fingerprint_index =
                    Some(fingerprint_index.filter(|value| *value < FINGERPRINT_POLYNOMIALS).ok_or_else(|| unsupported("TLC's error for a bad -fp"))?);
                index += 2;
            }
            "-seed" => {
                parsed.seed = Some(args.get(index + 1).and_then(|text| text.parse::<i64>().ok()).ok_or_else(|| unsupported("TLC's error for a bad -seed"))?);
                index += 2;
            }
            _ if argument.starts_with("-DTLA-Library=") => {
                parsed.libraries = argument["-DTLA-Library=".len()..].split(':').map(str::to_string).collect();
                parsed.properties.push(("TLA-Library".to_string(), argument["-DTLA-Library=".len()..].to_string()));
                index += 1;
            }
            "-Dtlc2.tool.impl.Tool.cdot=true" => {
                parsed.properties.push(("tlc2.tool.impl.Tool.cdot".to_string(), "true".to_string()));
                index += 1;
            }
            _ if !argument.starts_with('-') && parsed.spec.is_empty() => {
                parsed.spec = argument.to_string();
                index += 1;
            }
            _ => return Err(unsupported(&format!("the TLC option {argument}"))),
        }
    }
    if parsed.spec.is_empty() || parsed.config.is_empty() {
        return Err(unsupported("a run without -config and a spec"));
    }
    Ok(parsed)
}

fn zero_pad(value: u64) -> String {
    format!("{value:02}")
}

fn format_date() -> String {
    let seconds = SystemTime::now().duration_since(UNIX_EPOCH).map(|duration| duration.as_secs()).unwrap_or(0);
    let days = seconds / 86400;
    let mut year = 1970;
    let mut remaining = days;
    loop {
        let length = if year % 4 == 0 && (year % 100 != 0 || year % 400 == 0) { 366 } else { 365 };
        if remaining < length {
            break;
        }
        remaining -= length;
        year += 1;
    }
    let is_leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let months = [31, if is_leap { 29 } else { 28 }, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    let mut month = 0;
    while remaining >= months[month] {
        remaining -= months[month];
        month += 1;
    }
    let time = seconds % 86400;
    format!(
        "{year}-{}-{} {}:{}:{}",
        zero_pad(month as u64 + 1),
        zero_pad(remaining + 1),
        zero_pad(time / 3600),
        zero_pad(time / 60 % 60),
        zero_pad(time % 60)
    )
}

fn format_duration(milliseconds: u128) -> String {
    let seconds = (milliseconds / 1000 % 60) as u64;
    let minutes = (milliseconds / 60_000 % 60) as u64;
    if milliseconds > 60_000 {
        return format!("{}min {}s", zero_pad(minutes), zero_pad(seconds));
    }
    format!("{}s", zero_pad(seconds))
}

fn with_decimal_point(text: String) -> String {
    if text.contains('.') {
        text
    } else {
        format!("{text}.0")
    }
}

fn to_java_string(value: f64) -> String {
    let magnitude = value.abs();
    if (1e-3..1e7).contains(&magnitude) {
        return with_decimal_point(format!("{value}"));
    }
    let exponential = format!("{value:e}");
    let (mantissa, exponent) = exponential.split_once('e').unwrap_or((&exponential, "0"));
    format!("{}E{exponent}", with_decimal_point(mantissa.to_string()))
}

fn round_up(digits: &str) -> String {
    if digits.is_empty() {
        return "1".to_string();
    }
    let position = digits.len() - 1;
    let last = digits.as_bytes()[position];
    let front = &digits[..position];
    if last == b'.' {
        return format!("{}.", round_up(front));
    }
    if last == b'9' {
        return format!("{}0", round_up(front));
    }
    format!("{front}{}", (last - b'0' + 1))
}

fn format_probability(value: f64) -> String {
    if value == 0.0 {
        return "0.0".to_string();
    }
    let text: Vec<char> = to_java_string(value).chars().collect();
    let is_digit = |index: usize| text.get(index).is_some_and(char::is_ascii_digit);
    let mut next = 0;
    let mut digits = 0;
    let mut result = String::new();
    while text.get(next) == Some(&'0') {
        next += 1;
    }
    while is_digit(next) {
        result.push(text[next]);
        next += 1;
        digits += 1;
    }
    if next == text.len() {
        return result;
    }
    if text[next] != '.' {
        return text.iter().collect();
    }
    next += 1;
    if digits >= 2 {
        while is_digit(next) {
            next += 1;
        }
    } else {
        result.push('.');
        if digits == 0 {
            while text.get(next) == Some(&'0') {
                result.push('0');
                next += 1;
            }
        }
        while is_digit(next) && digits < 2 {
            result.push(text[next]);
            next += 1;
            digits += 1;
        }
        if is_digit(next) && text[next] >= '5' {
            result = round_up(&result);
        }
        while is_digit(next) {
            next += 1;
        }
    }
    if next >= text.len() {
        return result;
    }
    if text[next] == 'E' {
        return format!("{result}{}", text[next..].iter().collect::<String>());
    }
    text.iter().collect()
}

fn get_out_degree_summary(buckets: &[u64]) -> Option<String> {
    let observations: u64 = buckets.iter().sum();
    if observations == 0 {
        return None;
    }
    let degrees: Vec<usize> = (0..buckets.len()).filter(|degree| buckets[*degree] > 0).collect();
    let total: u64 = buckets.iter().enumerate().map(|(degree, count)| degree as u64 * count).sum();
    let position = (observations as f64 * 0.95).floor() as u64;
    let mut cumulative = 0;
    let percentile = degrees.iter().find(|degree| {
        cumulative += buckets[**degree];
        cumulative > position
    });
    Some(format!(
        "The average outdegree of the complete state graph is {} (minimum is {}, the maximum {} and the 95th percentile is {}).",
        (total as f64 / observations as f64).round(),
        degrees[0],
        degrees[degrees.len() - 1],
        percentile.copied().unwrap_or(0)
    ))
}

fn get_spec_name(spec: &str) -> String {
    let path = Path::new(spec);
    if path.is_absolute() {
        return path.file_stem().and_then(|stem| stem.to_str()).unwrap_or("").to_string();
    }
    spec.strip_suffix(".tla").unwrap_or(spec).to_string()
}

fn get_unit_tokens(tokens: &[Token<'static>]) -> Vec<Token<'static>> {
    let mut depth = 0;
    for (index, token) in tokens.iter().enumerate() {
        if token.kind == TokenKind::Separator && tokens.get(index + 1).is_some_and(|next| next.text == "MODULE") {
            depth += 1;
        }
        if token.kind == TokenKind::ModuleEnd {
            depth -= 1;
            if depth == 0 {
                return tokens[..=index].to_vec();
            }
        }
    }
    tokens.to_vec()
}

struct StoredState {
    values: Rc<[Value]>,
    parent: u32,
    action: u32,
}

const EMPTY_SLOT: u32 = u32::MAX;

struct NamedCheck {
    name: String,
    node: &'static Node,
    env: Env,
    typed: TypedCheck,
}

struct Periodic {
    at: u128,
    checked_counts: Vec<usize>,
    runtime_ratio: f64,
}

const PERIODIC_START: u128 = 3000;
const PROGRESS_INTERVAL: u128 = 60_000;
const LIVENESS_GROWTH: f64 = 0.1;
const LIVENESS_RATIO: f64 = 0.2;

enum StateLookup {
    Existing(usize),
    Slot(usize),
}

struct Checker<'c> {
    evaluator: &'c Evaluator,
    fingerprinter: Fingerprinter,
    ordered: &'c HashMap<&'static str, OrderedModule>,
    init_runner: Option<&'static Runner>,
    actions: Vec<SpecAction>,
    runners: Vec<&'static Runner>,
    invariants: Vec<NamedCheck>,
    initial_predicates: Vec<NamedCheck>,
    action_properties: Vec<NamedCheck>,
    liveness: Option<RefCell<LivenessChecker<'c>>>,
    symmetry: Option<Vec<Permutation>>,
    view: Option<&'static Node>,
    is_fingerprint_keyed: bool,
    is_replay_printing: bool,
    has_lazy_state_value: Cell<bool>,
    periodic: Periodic,
    start_time: Instant,
    constraints: Vec<(&'static Node, TypedCheck)>,
    action_constraints: Vec<&'static Node>,
    states: Vec<StoredState>,
    fingerprints: Vec<u64>,
    slots: Vec<u32>,
    generated: u64,
    distinct: u64,
    diameter: u64,
    queue_size: u64,
    out_degrees: Vec<u64>,
    typed: Vec<TypedSlot>,
}

enum TypedSlot {
    Untried,
    Armed(TypedAction, usize),
    Disabled(usize),
}

enum InitialViolation {
    Illegal(Partial),
    Violated { is_invariant: bool, name: String, values: Rc<[Value]> },
}

enum Outcome {
    Success,
    InvariantViolation { name: String, trace: Vec<(Rc<[Value]>, Option<u32>)>, successor: (Rc<[Value]>, u32), live: Option<LiveStep> },
    ActionPropertyViolation { name: String, trace: Vec<(Rc<[Value]>, Option<u32>)>, successor: (Rc<[Value]>, u32), live: Option<LiveStep> },
    Deadlock { trace: Vec<(Rc<[Value]>, Option<u32>)>, live: Option<LiveStep> },
    IncompleteSuccessor { trace: Vec<(Rc<[Value]>, Option<u32>)>, values: Partial, action: u32 },
    PropertyViolation { path: Vec<usize> },
    Lasso(Lasso),
    Failure(NextFailure),
}

struct Expansion<'e> {
    current: &'e Rc<[Value]>,
    index: usize,
    depth: u64,
    epoch: u64,
    new_state_count: usize,
    successor_count: u64,
    live_successors: &'e mut Vec<LiveSuccessor>,
}

struct LiveStep {
    own: LiveSuccessor,
    successors: Vec<LiveSuccessor>,
    is_expanded: bool,
}

fn get_slot(fingerprint: u64, mask: usize) -> usize {
    (fingerprint ^ (fingerprint >> 32)) as usize & mask
}

impl Checker<'_> {
    fn find_violated_invariant(&self, state: &[Value]) -> Result<Option<String>, (CheckError, String)> {
        let eval_state = EvalState { current: StateRef::Full(state), next: StateRef::Empty, is_primed: false };
        for invariant in &self.invariants {
            let is_holding = invariant
                .typed
                .holds(|widened| compile_predicate(self.evaluator, invariant.node, &invariant.env, state, widened), state, state, || {
                    self.evaluator.is_valid(invariant.node, &invariant.env, &eval_state)
                })
                .map_err(|error| (error, invariant.name.clone()))?;
            if !is_holding {
                return Ok(Some(invariant.name.clone()));
            }
        }
        Ok(None)
    }

    fn find_failed_initial_predicate(&self, state: &[Value]) -> CheckResult<Option<String>> {
        let eval_state = EvalState { current: StateRef::Full(state), next: StateRef::Empty, is_primed: false };
        for predicate in &self.initial_predicates {
            if !self.evaluator.is_valid(predicate.node, &predicate.env, &eval_state)? {
                return Ok(Some(predicate.name.clone()));
            }
        }
        Ok(None)
    }

    fn find_violated_action_property(&self, state: &[Value], next: &[Value]) -> Result<Option<String>, (CheckError, String)> {
        let eval_state = EvalState { current: StateRef::Full(state), next: StateRef::Full(next), is_primed: false };
        for property in &self.action_properties {
            let is_holding = property
                .typed
                .holds(|widened| compile_predicate(self.evaluator, property.node, &property.env, state, widened), state, next, || {
                    self.evaluator.holds(property.node, &property.env, &eval_state)
                })
                .map_err(|error| (error, property.name.clone()))?;
            if !is_holding {
                return Ok(Some(property.name.clone()));
            }
        }
        Ok(None)
    }

    fn satisfies_constraints(&self, state: &[Value]) -> CheckResult<bool> {
        let eval_state = EvalState { current: StateRef::Full(state), next: StateRef::Empty, is_primed: false };
        for (body, typed) in &self.constraints {
            if !typed.holds(|widened| compile_predicate(self.evaluator, body, &None, state, widened), state, state, || self.evaluator.is_valid(body, &None, &eval_state))? {
                return Ok(false);
            }
        }
        Ok(true)
    }

    fn satisfies_action_constraints(&self, current: &[Value], next: &[Value], current_epoch: u64) -> CheckResult<bool> {
        if self.action_constraints.is_empty() {
            return Ok(true);
        }
        let next_epoch = self.evaluator.get_state_epoch();
        self.evaluator.resume_state(current_epoch);
        let eval_state = EvalState { current: StateRef::Full(current), next: StateRef::Full(next), is_primed: false };
        let mut is_satisfied = true;
        for body in &self.action_constraints {
            if !self.evaluator.is_valid(body, &None, &eval_state)? {
                is_satisfied = false;
                break;
            }
        }
        self.evaluator.resume_state(next_epoch);
        Ok(is_satisfied)
    }

    fn get_state_fingerprint(&self, values: &[Value]) -> CheckResult<u64> {
        let representative = match &self.symmetry {
            Some(permutations) => get_representative(values, permutations)?,
            None => None,
        };
        let state = representative.as_deref().unwrap_or(values);
        match self.view {
            Some(view) => {
                let eval_state = EvalState { current: StateRef::Full(state), next: StateRef::Empty, is_primed: false };
                let value = canonicalize(self.evaluator.evaluate(view, &None, &eval_state)?)?;
                self.fingerprinter.get_tlc_fingerprint(&[value])
            }
            None => self.fingerprinter.get_tlc_fingerprint(state),
        }
    }

    // TLC's FPSet keys a state by its fingerprint alone, so states whose fingerprints collide count as one.
    fn find_state(&self, fingerprint: u64) -> StateLookup {
        let mask = self.slots.len() - 1;
        let mut slot = get_slot(fingerprint, mask);
        loop {
            let entry = self.slots[slot];
            if entry == EMPTY_SLOT {
                return StateLookup::Slot(slot);
            }
            if self.fingerprints[entry as usize] == fingerprint {
                return StateLookup::Existing(entry as usize);
            }
            slot = (slot + 1) & mask;
        }
    }

    fn insert_state(&mut self, slot: usize, fingerprint: u64, state: StoredState) {
        self.slots[slot] = self.states.len() as u32;
        self.states.push(state);
        self.fingerprints.push(fingerprint);
        if self.states.len() * 4 <= self.slots.len() * 3 {
            return;
        }
        let mut slots = vec![EMPTY_SLOT; self.slots.len() * 2];
        let mask = slots.len() - 1;
        for (index, fingerprint) in self.fingerprints.iter().enumerate() {
            let mut slot = get_slot(*fingerprint, mask);
            while slots[slot] != EMPTY_SLOT {
                slot = (slot + 1) & mask;
            }
            slots[slot] = index as u32;
        }
        self.slots = slots;
    }

    fn get_trace(&self, index: u32) -> Vec<(Rc<[Value]>, Option<u32>)> {
        let mut trace = vec![];
        let mut current = index;
        loop {
            let stored = &self.states[current as usize];
            trace.push((stored.values.clone(), if stored.action == u32::MAX { None } else { Some(stored.action) }));
            if stored.parent == u32::MAX {
                break;
            }
            current = stored.parent;
        }
        trace.reverse();
        trace
    }

    fn format_range(&self, action: &SpecAction) -> CheckResult<String> {
        format_location(self.ordered, &action.location, action.module)
    }

    fn get_action_label(&self, action: &SpecAction) -> CheckResult<String> {
        if action.is_instanced {
            return Err(unsupported("TLC's name and location of an action through an INSTANCE"));
        }
        let parameters = if action.parameters.is_empty() {
            String::new()
        } else {
            format!("({})", action.parameters.iter().map(format_value).collect::<Vec<_>>().join(","))
        };
        Ok(format!("{}{} {}", action.name.unwrap_or("Action"), parameters, self.format_range(action)?))
    }

    fn add_initial_state(&mut self, printer: &MessagePrinter, values: Partial) -> CheckResult<Option<InitialViolation>> {
        if self.generated > 1 && self.generated & (self.generated - 1) == 0 {
            printer.print(CODE_COMPUTING_INIT_PROGRESS, LEVEL_NONE, &format!("Computed {} initial states...", self.generated));
        }
        self.generated += 1;
        if !is_complete(&values) {
            return Ok(Some(InitialViolation::Illegal(values)));
        }
        let values = self.complete_state(&values)?;
        self.evaluator.begin_state();
        let is_in_model = self.satisfies_constraints(&values)?;
        let mut stored = None;
        if is_in_model {
            let fingerprint = self.get_state_fingerprint(&values)?;
            let StateLookup::Slot(slot) = self.find_state(fingerprint) else {
                return Ok(None);
            };
            self.distinct = self.states.len() as u64 + 1;
            self.diameter = self.diameter.max(1);
            self.queue_size += 1;
            if let Some(liveness) = &self.liveness {
                liveness.borrow_mut().add_initial_state(self.states.len(), &values)?;
                self.evaluator.begin_state();
            }
            stored = Some((slot, fingerprint));
        }
        if let Some(name) = self.find_violated_invariant(&values).map_err(|failure| failure.0)? {
            return Ok(Some(InitialViolation::Violated { is_invariant: true, name, values }));
        }
        if let Some(name) = self.find_failed_initial_predicate(&values)? {
            return Ok(Some(InitialViolation::Violated { is_invariant: false, name, values }));
        }
        if let Some((slot, fingerprint)) = stored {
            self.insert_state(slot, fingerprint, StoredState { values, parent: u32::MAX, action: u32::MAX });
        }
        Ok(None)
    }

    fn complete_state(&self, values: &[Option<Value>]) -> CheckResult<Rc<[Value]>> {
        let mut is_canonical = true;
        for (index, value) in values.iter().enumerate() {
            let Some(value) = value else {
                return Err(errors::tlc_error(&format!(
                    "TLC's error for a state that does not assign the variable {}",
                    self.evaluator.variables[index]
                )));
            };
            is_canonical = is_canonical && !contains_lazy(value);
        }
        if is_canonical {
            return Ok(values.iter().map(|value| value.clone().unwrap_or(Value::Bool(false))).collect());
        }
        let mut complete = Vec::with_capacity(values.len());
        for value in values.iter().flatten() {
            if !self.has_lazy_state_value.get() && has_lazy_print_form(value) {
                self.has_lazy_state_value.set(true);
            }
            complete.push(canonicalize(value.clone())?);
        }
        Ok(Rc::from(complete))
    }

    #[cold]
    fn arm_typed(&mut self, action_index: usize, current: &[Value], successors: &[Rc<[Value]>]) {
        let action = &self.actions[action_index];
        let mut typed_successors = vec![];
        let empties = count_empty(current, usize::MAX);
        let armed = match compile_action(self.evaluator, action.node, &action.env, current, &[]) {
            Some(typed)
                if typed.run(current, &mut typed_successors).is_ok()
                    && typed_successors.len() == successors.len()
                    && typed_successors.iter().zip(successors).all(|(typed, interpreted)| is_same_successor(typed, interpreted)) =>
            {
                Some(typed)
            }
            _ => None,
        };
        self.typed[action_index] = match (armed, std::mem::replace(&mut self.typed[action_index], TypedSlot::Untried)) {
            (Some(typed), _) | (None, TypedSlot::Armed(typed, _)) => TypedSlot::Armed(typed, empties),
            (None, _) => TypedSlot::Disabled(empties),
        };
        if self.typed.iter().all(|slot| matches!(slot, TypedSlot::Disabled(0))) {
            self.typed.clear();
        }
    }

    fn search(&mut self, printer: &MessagePrinter, check_deadlock: bool, is_periodic: bool) -> CheckResult<Outcome> {
        let evaluator = self.evaluator;
        let mut index = 0;
        let mut found: Vec<Rc<[Value]>> = vec![];
        let mut partial: Partial = vec![None; evaluator.variables.len()];
        let mut live_successors: Vec<LiveSuccessor> = vec![];
        while index < self.states.len() {
            self.queue_size = (self.states.len() - index - 1) as u64;
            let current = self.states[index].values.clone();
            let mut expansion = Expansion {
                current: &current,
                index,
                depth: self.get_depth(index),
                epoch: evaluator.begin_state(),
                new_state_count: 0,
                successor_count: 0,
                live_successors: &mut live_successors,
            };
            for action_index in 0..self.actions.len() {
                let run = Run { is_init: false, is_enabled: false, current: Some(&current) };
                evaluator.resume_state(expansion.epoch);
                evaluator.composed_count.set(0);
                let is_retried = match self.typed.get(action_index) {
                    Some(TypedSlot::Untried) => true,
                    Some(TypedSlot::Armed(_, empties) | TypedSlot::Disabled(empties)) => {
                        *empties > 0 && index.is_power_of_two() && count_empty(&current, *empties) < *empties
                    }
                    None => false,
                };
                let is_typed = match self.typed.get(action_index) {
                    Some(TypedSlot::Armed(typed, _)) if !is_retried => typed.run(&current, &mut found).is_ok() || {
                        found.clear();
                        false
                    },
                    _ => false,
                };
                if is_typed {
                    for values in found.drain(..) {
                        if let Some(outcome) = self.add_successor(&mut expansion, values, action_index)? {
                            return Ok(outcome);
                        }
                    }
                    continue;
                }
                let runner = self.runners[action_index];
                let env = self.actions[action_index].env.clone();
                let mut incomplete = None;
                let mut stop = None;
                let result = evaluator.run(runner, &run, &env, &mut partial, &mut |successor| {
                    if !is_complete(successor) {
                        incomplete = Some(successor.clone());
                        return Err(stopped());
                    }
                    let values = self.complete_state(successor).map_err(|error| match error.is_evaluation() {
                        true => unsupported("TLC's report of an error in a successor's value"),
                        false => error,
                    })?;
                    if is_retried {
                        found.push(values.clone());
                    }
                    match self.add_successor(&mut expansion, values, action_index) {
                        Ok(None) => Ok(()),
                        Ok(Some(outcome)) => {
                            stop = Some(Ok(outcome));
                            Err(stopped())
                        }
                        Err(error) => {
                            stop = Some(Err(error));
                            Err(stopped())
                        }
                    }
                });
                self.generated += evaluator.composed_count.get();
                if let Some(outcome) = stop {
                    return outcome;
                }
                match result {
                    Err(error) if error.kind == CheckErrorKind::Stopped && incomplete.is_some() => {}
                    Err(error) if error.kind == CheckErrorKind::Evaluation => return Ok(self.get_next_failure(&mut expansion, error, None, FailedCheck::Next, None)),
                    result => result?,
                }
                if !found.is_empty() && is_retried && incomplete.is_none() && evaluator.composed_count.get() == 0 {
                    self.arm_typed(action_index, &current, &found);
                }
                found.clear();
                if let Some(values) = incomplete {
                    if self.liveness.is_some() {
                        return Err(unsupported("TLC's liveness check of a state with an incomplete successor"));
                    }
                    self.generated += 1;
                    return Ok(Outcome::IncompleteSuccessor { trace: self.get_trace(index as u32), values, action: action_index as u32 });
                }
            }
            if expansion.successor_count == 0 && check_deadlock {
                let trace = self.get_trace(index as u32);
                let live = self.get_live_step(index, &current, expansion.live_successors, true);
                return Ok(Outcome::Deadlock { trace, live });
            }
            let new_state_count = expansion.new_state_count;
            if let Some(liveness) = &self.liveness {
                let own = LiveSuccessor { index, state: current.clone(), action: None, fingerprint: self.fingerprints[index] };
                let this = &*self;
                let accepted = liveness.borrow_mut().add_state(&own, &live_successors, true, &mut |source, on_successors| {
                    this.for_each_action_successors(source, on_successors)
                })?;
                live_successors.clear();
                if let Some(path) = accepted {
                    return Ok(Outcome::PropertyViolation { path });
                }
            }
            self.out_degrees[new_state_count.min(OUT_DEGREE_BUCKETS - 1)] += 1;
            index += 1;
            if self.liveness.is_some() && is_periodic && self.start_time.elapsed().as_millis() >= self.periodic.at {
                if let Some(lasso) = self.find_periodic_violation(printer)? {
                    return Ok(Outcome::Lasso(lasso));
                }
                self.periodic.at = self.start_time.elapsed().as_millis() + PROGRESS_INTERVAL;
            }
        }
        Ok(Outcome::Success)
    }

    // Port of Worker#addElement: TLC checks each successor as the action generates it, and a violation stops the action.
    fn add_successor(&mut self, expansion: &mut Expansion, values: Rc<[Value]>, action_index: usize) -> CheckResult<Option<Outcome>> {
        let index = expansion.index;
        let current = expansion.current;
        expansion.successor_count += 1;
        self.generated += 1;
        if let Some(liveness) = &self.liveness {
            let liveness = liveness.borrow();
            if liveness.is_taking_steps {
                liveness.take_step(current, &values, action_index);
            }
        }
        self.evaluator.begin_state();
        let is_in_model = match self
            .satisfies_constraints(&values)
            .and_then(|is_satisfied| Ok(is_satisfied && self.satisfies_action_constraints(current, &values, expansion.epoch)?))
        {
            Ok(is_in_model) => is_in_model,
            Err(error) => return Ok(Some(self.get_next_failure(expansion, error, Some((values, action_index as u32)), FailedCheck::Constraint, None))),
        };
        let mut lookup = None;
        if is_in_model {
            let fingerprint = self.get_state_fingerprint(&values)?;
            let found_state = self.find_state(fingerprint);
            if let Some(liveness) = &self.liveness {
                let (successor_index, state) = match found_state {
                    StateLookup::Existing(existing) if existing != index => {
                        let stored = &self.states[existing].values;
                        if self.is_fingerprint_keyed && !is_same_values(stored, &values)? {
                            (existing, values.clone())
                        } else {
                            (existing, stored.clone())
                        }
                    }
                    StateLookup::Existing(existing) => (existing, values.clone()),
                    StateLookup::Slot(_) => (self.states.len(), values.clone()),
                };
                liveness.borrow().record_step(action_index, &state);
                expansion.live_successors.push(LiveSuccessor { index: successor_index, state, action: Some(action_index as u32), fingerprint });
            }
            lookup = Some((fingerprint, found_state));
        } else if let Some(liveness) = &self.liveness {
            liveness.borrow().record_step(action_index, &values);
        }
        let is_seen = matches!(lookup, Some((_, StateLookup::Existing(_))));
        if matches!(lookup, Some((_, StateLookup::Slot(_)))) {
            self.distinct = self.states.len() as u64 + 1;
            self.diameter = self.diameter.max(expansion.depth + 1);
            expansion.new_state_count += 1;
        }
        let seen = match lookup {
            Some((fingerprint, StateLookup::Slot(_))) => Some(fingerprint),
            _ => None,
        };
        if !is_seen {
            let violated = match self.find_violated_invariant(&values) {
                Ok(violated) => violated,
                Err((error, name)) => return Ok(Some(self.get_next_failure(expansion, error, Some((values, action_index as u32)), FailedCheck::Invariant(name), seen))),
            };
            if let Some(name) = violated {
                let trace = self.get_trace(index as u32);
                let live = self.get_live_step(index, current, expansion.live_successors, false);
                return Ok(Some(Outcome::InvariantViolation { name, trace, successor: (values, action_index as u32), live }));
            }
        }
        if !self.action_properties.is_empty() {
            self.evaluator.resume_state(expansion.epoch);
        }
        let violated = match self.find_violated_action_property(current, &values) {
            Ok(violated) => violated,
            Err((error, name)) => return Ok(Some(self.get_next_failure(expansion, error, Some((values, action_index as u32)), FailedCheck::ActionProperty(name), seen))),
        };
        if let Some(name) = violated {
            let trace = self.get_trace(index as u32);
            let live = self.get_live_step(index, current, expansion.live_successors, false);
            return Ok(Some(Outcome::ActionPropertyViolation { name, trace, successor: (values, action_index as u32), live }));
        }
        if let Some((fingerprint, StateLookup::Slot(slot))) = lookup {
            self.insert_state(slot, fingerprint, StoredState { values, parent: index as u32, action: action_index as u32 });
            self.queue_size += 1;
        }
        self.evaluator.resume_state(expansion.epoch);
        Ok(None)
    }

    #[cold]
    fn get_next_failure(&self, expansion: &mut Expansion, error: CheckError, successor: Option<(Rc<[Value]>, u32)>, check: FailedCheck, seen: Option<u64>) -> Outcome {
        let live = self.get_live_step(expansion.index, expansion.current, expansion.live_successors, false);
        Outcome::Failure(NextFailure { error, index: expansion.index, successor, check, seen, out_degree: expansion.new_state_count, live })
    }

    fn print_statistics(&self, printer: &MessagePrinter, start_time: Instant) {
        let depth = if self.generated == 0 { 0 } else { self.diameter.max(1) };
        if printer.is_tool {
            let minutes = start_time.elapsed().as_millis().max(1) as f64 / 60_000.0;
            printer.print(
                CODE_PROGRESS,
                LEVEL_NONE,
                &format!(
                    "Progress({}) at {}: {} states generated ({} s/min), {} distinct states found ({} ds/min), {} states left on queue.",
                    depth.max(1),
                    format_date(),
                    format_count(self.generated),
                    format_count((self.generated as f64 / minutes).floor() as u64),
                    format_count(self.distinct),
                    format_count((self.distinct as f64 / minutes).floor() as u64),
                    format_count(self.queue_size)
                ),
            );
        }
        printer.print(
            CODE_STATS,
            LEVEL_NONE,
            &format!("{} states generated, {} distinct states found, {} states left on queue.", self.generated, self.distinct, self.queue_size),
        );
        printer.print(CODE_SEARCH_DEPTH, LEVEL_NONE, &format!("The depth of the complete state graph search is {depth}."));
    }

    fn get_live_step(&self, index: usize, current: &Rc<[Value]>, successors: &mut Vec<LiveSuccessor>, is_expanded: bool) -> Option<LiveStep> {
        self.liveness.as_ref()?;
        let own = LiveSuccessor { index, state: current.clone(), action: None, fingerprint: self.fingerprints[index] };
        Some(LiveStep { own, successors: std::mem::take(successors), is_expanded })
    }

    fn take_live_step(&self, step: &LiveStep) -> CheckResult<Option<Vec<usize>>> {
        let Some(liveness) = &self.liveness else {
            return Ok(None);
        };
        liveness
            .borrow_mut()
            .add_state(&step.own, &step.successors, step.is_expanded, &mut |source, on_successors| self.for_each_action_successors(source, on_successors))
            .map_err(|_error| unsupported("TLC's report of a failed liveness step after a violation"))
    }

    fn for_each_action_successors(
        &self,
        source: &LiveSource,
        on_successors: &mut dyn FnMut(Vec<LiveSuccessor>) -> CheckResult<()>,
    ) -> CheckResult<()> {
        let mut partial: Partial = vec![None; self.evaluator.variables.len()];
        for action_index in 0..self.actions.len() {
            let action = &self.actions[action_index];
            let run = Run { is_init: false, is_enabled: false, current: Some(source.state) };
            let mut generated: Vec<Rc<[Value]>> = vec![];
            let source_epoch = self.evaluator.begin_state();
            self.evaluator.run(self.runners[action_index], &run, &action.env, &mut partial, &mut |successor| {
                generated.push(self.complete_state(successor)?);
                Ok(())
            })?;
            let mut successors = Vec::with_capacity(generated.len());
            for values in generated {
                self.evaluator.begin_state();
                if !self.satisfies_constraints(&values)? || !self.satisfies_action_constraints(source.state, &values, source_epoch)? {
                    continue;
                }
                let fingerprint = self.get_state_fingerprint(&values)?;
                let StateLookup::Existing(existing) = self.find_state(fingerprint) else {
                    return Err(unsupported("a liveness successor that the search has not stored"));
                };
                successors.push(LiveSuccessor { index: existing, state: values, action: Some(action_index as u32), fingerprint });
            }
            on_successors(successors)?;
        }
        Ok(())
    }

    fn get_graph_states(&self) -> usize {
        self.liveness.as_ref().map_or(0, |liveness| liveness.borrow().get_state_counts().iter().sum())
    }

    fn update_runtime_ratio(&mut self, delta: f64) {
        let total_runtime = self.start_time.elapsed().as_millis() as f64 - PROGRESS_INTERVAL as f64 - delta;
        let liveness_runtime = (total_runtime * self.periodic.runtime_ratio).max(0.0);
        self.periodic.runtime_ratio = (delta + liveness_runtime) / (total_runtime + PROGRESS_INTERVAL as f64 + delta);
    }

    fn find_periodic_violation(&mut self, printer: &MessagePrinter) -> CheckResult<Option<Lasso>> {
        let Some(liveness) = &self.liveness else {
            return Ok(None);
        };
        let counts = liveness.borrow().get_state_counts();
        let checked = &self.periodic.checked_counts;
        let is_grown = counts
            .iter()
            .zip(checked)
            .any(|(count, checked)| (*count as f64 - *checked as f64) / *checked as f64 > LIVENESS_GROWTH);
        if self.periodic.runtime_ratio > LIVENESS_RATIO || !is_grown {
            self.update_runtime_ratio(0.0);
            return Ok(None);
        }
        // Here TLC checks below 0.2 and updates above it, so a ratio of exactly 0.2 stays.
        if self.periodic.runtime_ratio == LIVENESS_RATIO {
            return Ok(None);
        }
        let checked_at = self.start_time.elapsed().as_millis();
        self.periodic.checked_counts = counts;
        let branches = liveness.borrow().branches();
        printer.print(
            CODE_CHECKING_TEMPORAL,
            LEVEL_NONE,
            &format!(
                "Checking {}temporal properties for the current state space with {} total distinct states at ({})",
                if branches > 1 { format!("{branches} branches of ") } else { String::new() },
                self.get_graph_states(),
                format_date()
            ),
        );
        let liveness_start = Instant::now();
        if let Some(lasso) = liveness.borrow().find_violation()? {
            return Ok(Some(lasso));
        }
        print_liveness_end(printer, liveness_start);
        let delta = (self.start_time.elapsed().as_millis() - checked_at) as f64;
        self.update_runtime_ratio(delta);
        Ok(None)
    }

    fn find_step_action(&self, previous: &Rc<[Value]>, target: usize) -> CheckResult<Option<(usize, Rc<[Value]>)>> {
        let target_fingerprint = self.fingerprints[target];
        let target_values = self.states[target].values.clone();
        let mut partial: Partial = vec![None; self.evaluator.variables.len()];
        for action_index in 0..self.actions.len() {
            let action = &self.actions[action_index];
            let run = Run { is_init: false, is_enabled: false, current: Some(previous) };
            let mut matched = None;
            self.evaluator.begin_state();
            let result = self.evaluator.run(self.runners[action_index], &run, &action.env, &mut partial, &mut |successor| {
                let values = self.complete_state(successor)?;
                let epoch = self.evaluator.get_state_epoch();
                self.evaluator.begin_state();
                let fingerprint = self.get_state_fingerprint(&values);
                self.evaluator.resume_state(epoch);
                if fingerprint? == target_fingerprint && (self.is_fingerprint_keyed || is_same_values(&values, &target_values)?) {
                    matched = Some(values);
                    return Err(stopped());
                }
                Ok(())
            });
            match result {
                Err(error) if error.kind == CheckErrorKind::Stopped => {}
                result => result?,
            }
            if let Some(values) = matched {
                return Ok(Some((action_index, values)));
            }
        }
        Ok(None)
    }

    fn get_path_steps(&self, path: &[usize]) -> CheckResult<Vec<(Rc<[Value]>, Option<String>)>> {
        if self.is_replay_printing || self.evaluator.has_warned() {
            return Err(unsupported("TLC's output while it rebuilds an error trace"));
        }
        let mut steps: Vec<(Rc<[Value]>, Option<String>)> = vec![(self.states[path[0]].values.clone(), None)];
        for position in 1..path.len() {
            let previous = steps[position - 1].0.clone();
            if path[position - 1] == path[position] {
                steps.push((previous, Some("Stuttering".to_string())));
                continue;
            }
            let Some((action_index, values)) = self.find_step_action(&previous, path[position])? else {
                return Err(unsupported("TLC's failure to recover the next state of a liveness trace"));
            };
            steps.push((values, Some(self.get_action_label(&self.actions[action_index])?)));
        }
        Ok(steps)
    }

    fn print_counter_example(&self, printer: &MessagePrinter, steps: &[(Rc<[Value]>, Option<String>)]) -> CheckResult<()> {
        printer.print(CODE_COUNTER_EXAMPLE, LEVEL_ERROR, "The following behavior constitutes a counter-example:\n");
        for (index, (values, label)) in steps.iter().enumerate() {
            printer.print(
                CODE_STATE_PRINT_2,
                LEVEL_STATE,
                &format!("{}: <{}>\n{}", index + 1, label.as_deref().unwrap_or("Initial predicate"), self.format_state(values)?),
            );
        }
        Ok(())
    }

    fn get_violated_names(&self, properties: &[TemporalProperty], path: &[Rc<[Value]>], cycle_start: usize) -> CheckResult<Vec<String>> {
        let converter = LiveConverter::new(self.evaluator);
        let atoms = LiveAtoms::new(self.evaluator);
        get_violated_properties(&converter, properties, path, cycle_start, &atoms)
    }

    fn get_depth(&self, index: usize) -> u64 {
        let mut depth = 1;
        let mut current = index;
        while self.states[current].parent != u32::MAX {
            depth += 1;
            current = self.states[current].parent as usize;
        }
        depth
    }

    fn format_illegal_state(&self, values: &[Option<Value>]) -> CheckResult<String> {
        let mut formatted = Vec::with_capacity(values.len());
        for value in values {
            formatted.push(match value {
                Some(value) if contains_lazy(value) => return Err(unsupported("TLC's printing of an illegal state that holds a lazy value")),
                Some(value) => pretty_print::pretty_print(format_value(value)),
                None => "null".to_string(),
            });
        }
        Ok(self.join_variables(formatted))
    }

    fn format_state(&self, values: &[Value]) -> CheckResult<String> {
        if self.has_lazy_state_value.get() {
            return Err(unsupported("TLC's printing of a state that holds a set it keeps lazy"));
        }
        Ok(self.join_variables(values.iter().map(|value| pretty_print::pretty_print(format_value(value))).collect()))
    }

    fn join_variables(&self, formatted: Vec<String>) -> String {
        let names = &self.evaluator.variables;
        let mut text = String::new();
        for (name, formatted) in names.iter().zip(formatted) {
            if names.len() == 1 {
                text.push_str(&format!("{name} = {formatted}\n"));
            } else {
                text.push_str(&format!("/\\ {name} = {formatted}\n"));
            }
        }
        text
    }

    fn get_alias_state(&self, alias: DefinitionId, values: &[Value], next: &[Value]) -> CheckResult<String> {
        self.evaluator.begin_state();
        let eval_state = EvalState { current: StateRef::Full(values), next: StateRef::Full(next), is_primed: false };
        match self.evaluator.evaluate(self.evaluator.definitions[alias].body, &None, &eval_state) {
            Ok(_) => Err(unsupported("an ALIAS record in an error trace")),
            Err(error) if error.kind == CheckErrorKind::Evaluation => {
                let mut text = String::new();
                for (name, value) in self.evaluator.variables.iter().zip(values) {
                    text.push_str(&format!("/\\ {name} = {}\n", pretty_print::pretty_print(format_value(value))));
                }
                let nested = format_nested_message(&error.message, self.evaluator.printer.is_tool);
                let message = format_value(&self.evaluator.interner.create_runtime_string(nested));
                text.push_str(&format!("/\\ {ALIAS_EVAL_ERROR} = {}\n", pretty_print::pretty_print(message)));
                Ok(text)
            }
            Err(error) => Err(error),
        }
    }

    fn print_trace(&self, printer: &MessagePrinter, trace: &[(Rc<[Value]>, Option<u32>)], successor: Option<TraceSuccessor>, alias: Option<DefinitionId>) -> CheckResult<()> {
        if self.is_fingerprint_keyed {
            return Err(unsupported("an error trace under SYMMETRY or VIEW"));
        }
        match self.print_rebuilt_trace(printer, trace, successor, alias) {
            Err(error) if error.kind == CheckErrorKind::Evaluation => {
                let exception = if failure::get_eval_exception_code(&error).is_some() { "tlc2.tool.EvalException" } else { "java.lang.RuntimeException" };
                printer.print(CODE_GENERAL, LEVEL_ERROR, &format!("{}{}", get_unexpected_exception(exception), format_nested_message(&error.message, printer.is_tool)));
                Ok(())
            }
            result => result,
        }
    }

    // Port of TLCTrace#printTrace(s1, s2), which gets each state again with Tool#getState; without effects only the step the search cut short can print or fail.
    fn print_rebuilt_trace(&self, printer: &MessagePrinter, trace: &[(Rc<[Value]>, Option<u32>)], successor: Option<TraceSuccessor>, alias: Option<DefinitionId>) -> CheckResult<()> {
        let is_effectful = !self.evaluator.is_side_effect_free();
        let last = trace.len() - 1;
        if last > 0 && is_effectful {
            self.rebuild_initial_state()?;
            for position in 1..last {
                if let Some(action) = trace[position].1 {
                    self.rebuild_state(&trace[position - 1].0, 0, action)?;
                }
            }
        }
        printer.print(CODE_BEHAVIOR_UP_TO_THIS_POINT, LEVEL_ERROR, "The behavior up to this point is:");
        for position in 0..last {
            self.print_trace_state(printer, position, &trace[position], alias, &trace[position + 1].0)?;
        }
        if let (true, Some(action)) = (is_effectful, trace[last].1) {
            self.rebuild_state(&trace[last - 1].0, 0, action)?;
        }
        let current = &trace[last];
        match successor {
            None if last == 0 => self.print_trace_state(printer, last, current, None, &current.0),
            None => self.print_trace_state(printer, last, current, alias, &current.0),
            Some(TraceSuccessor::Legal(values, action)) => {
                self.print_trace_state(printer, last, current, alias, values)?;
                self.rebuild_state(&current.0, if is_effectful { 0 } else { action }, action)?;
                self.print_trace_state(printer, last + 1, &(values.clone(), Some(action)), alias, values)
            }
            Some(TraceSuccessor::Illegal(values, action)) => {
                self.print_trace_state(printer, last, current, None, &current.0)?;
                self.rebuild_state(&current.0, if is_effectful { 0 } else { action }, action)?;
                let text = self.format_illegal_state(values)?;
                printer.print(CODE_STATE_PRINT_2, LEVEL_STATE, &format!("{}: <{}>\n{text}", last + 2, self.get_action_label(&self.actions[action as usize])?));
                Ok(())
            }
        }
    }

    fn print_trace_state(&self, printer: &MessagePrinter, position: usize, step: &(Rc<[Value]>, Option<u32>), alias: Option<DefinitionId>, next: &[Value]) -> CheckResult<()> {
        let label = match step.1 {
            None => "Initial predicate".to_string(),
            Some(action) => self.get_action_label(&self.actions[action as usize])?,
        };
        let text = match alias {
            Some(alias) => self.get_alias_state(alias, &step.0, next)?,
            None => self.format_state(&step.0)?,
        };
        printer.print(CODE_STATE_PRINT_2, LEVEL_STATE, &format!("{}: <{label}>\n{text}", position + 1));
        Ok(())
    }

    // Port of Worker#doPostCondition, which gets the trace again after TLC printed it and drops an error it raises.
    fn rebuild_post_condition_trace(&self, trace: &[(Rc<[Value]>, Option<u32>)], successor: Option<(&Rc<[Value]>, u32)>, alias: Option<DefinitionId>) -> CheckResult<()> {
        if self.evaluator.is_side_effect_free() {
            return Ok(());
        }
        let rebuilt = self.rebuild_initial_state().and_then(|()| {
            for position in 1..trace.len() {
                if let Some(action) = trace[position].1 {
                    self.rebuild_state(&trace[position - 1].0, 0, action)?;
                }
            }
            match successor {
                Some((_values, action)) => self.rebuild_state(&trace[trace.len() - 1].0, 0, action),
                None => Ok(()),
            }
        });
        match rebuilt {
            Err(error) if error.kind == CheckErrorKind::Evaluation => return Ok(()),
            rebuilt => rebuilt?,
        }
        let Some(alias) = alias else {
            return Ok(());
        };
        let states: Vec<&[Value]> = trace.iter().map(|step| &*step.0).chain(successor.map(|step| &**step.0)).collect();
        for (position, values) in states.iter().enumerate() {
            self.evaluator.begin_state();
            let next = states.get(position + 1).unwrap_or(values);
            let eval_state = EvalState { current: StateRef::Full(values), next: StateRef::Full(next), is_primed: false };
            match self.evaluator.evaluate(self.evaluator.definitions[alias].body, &None, &eval_state) {
                Err(error) if error.kind != CheckErrorKind::Evaluation => return Err(error),
                _ => {}
            }
        }
        Ok(())
    }

    fn rebuild_initial_state(&self) -> CheckResult<()> {
        let Some(runner) = self.init_runner else {
            return Ok(());
        };
        let run = Run { is_init: true, is_enabled: false, current: None };
        let mut partial: Partial = vec![None; self.evaluator.variables.len()];
        self.evaluator.begin_state();
        self.evaluator.run(runner, &run, &None, &mut partial, &mut |_state| Ok(()))
    }

    // TLC's Tool#getState generates every successor of each action before the one that reaches the state, and of that action.
    fn rebuild_state(&self, source: &[Value], first_action: u32, action: u32) -> CheckResult<()> {
        let run = Run { is_init: false, is_enabled: false, current: Some(source) };
        let mut partial: Partial = vec![None; self.evaluator.variables.len()];
        let epoch = self.evaluator.begin_state();
        for action_index in first_action as usize..=action as usize {
            self.evaluator.resume_state(epoch);
            self.evaluator.run(self.runners[action_index], &run, &self.actions[action_index].env, &mut partial, &mut |_successor| Ok(()))?;
        }
        Ok(())
    }
}

enum TraceSuccessor<'t> {
    Legal(&'t Rc<[Value]>, u32),
    Illegal(&'t [Option<Value>], u32),
}

pub(super) fn format_location(ordered: &HashMap<&'static str, OrderedModule>, location: &crate::ast::Location, module: &str) -> CheckResult<String> {
    let Some(range) = location.range else {
        return Err(unsupported("an expression without a source range"));
    };
    let tokens = &ordered[module].tokens;
    let start = &tokens[range.start as usize];
    let end = &tokens[range.end as usize];
    Ok(format!("line {}, col {} to line {}, col {} of module {}", start.line, start.column, end.line, end.end_column, ordered[module].file))
}

fn is_same_values(left: &[Value], right: &[Value]) -> CheckResult<bool> {
    for (left_value, right_value) in left.iter().zip(right) {
        if !values_equal(left_value, right_value)? {
            return Ok(false);
        }
    }
    Ok(true)
}

fn format_count(count: u64) -> String {
    let digits = count.to_string();
    let mut text = String::new();
    for (position, digit) in digits.chars().enumerate() {
        if position > 0 && (digits.len() - position) % 3 == 0 {
            text.push(',');
        }
        text.push(digit);
    }
    text
}

fn get_temporal_headline(names: &[String]) -> String {
    match names.len() {
        0 => "Temporal properties were violated.\n".to_string(),
        1 => format!("Temporal property {} was violated.\n", names[0]),
        count => format!(
            "Temporal properties {}{} and {} were violated.\n",
            names[..count - 1].join(", "),
            if count > 2 { "," } else { "" },
            names[count - 1]
        ),
    }
}

fn strip_hoisted(node: &'static Node) -> &'static Node {
    match &node.kind {
        NodeKind::Hoisted { node: inner, .. } | NodeKind::StateHoisted { node: inner, .. } => strip_hoisted(inner),
        _ => node,
    }
}

struct Properties {
    initial_predicates: Vec<NamedCheck>,
    invariants: Vec<NamedCheck>,
    action_properties: Vec<NamedCheck>,
    liveness: Vec<TemporalProperty>,
}

fn get_properties(
    evaluator: &Evaluator,
    converter: &LiveConverter,
    startup: &StartupScope,
    property_ids: &[(String, DefinitionId)],
    ordered: &HashMap<&'static str, OrderedModule>,
    printer: &MessagePrinter,
) -> CheckResult<Properties> {
    let config = startup.config;
    let mut properties = Properties { initial_predicates: vec![], invariants: vec![], action_properties: vec![], liveness: vec![] };
    for (name, id) in property_ids {
        match get_startup_value(evaluator, startup, *id, name)? {
            Some(Value::Bool(true)) => continue,
            Some(value) => return Err(config_error(format!("The property of {name} is equal to {}", format_value(&value)))),
            None => {}
        }
        let definition = &evaluator.definitions[*id];
        if definition.level == Level::State {
            printer.print(CODE_STATE_LEVEL_PROPERTY, LEVEL_WARNING, &format!(
                "The formula {name} is a state-level formula, but it was used as a PROPERTY (or PROPERTIES), where a temporal formula is typically expected. State-level formulas used as PROPERTY or PROPERTIES are only checked in the initial state. To verify that the formula {name} holds in all states of every behavior, use INVARIANT {name} instead. Alternatively, applying the \"always\" temporal operator ([]) to the state-level formula {name} changes it into a temporal formula, asserting that {name} holds in all states of every behavior. See https://explain.tlapl.us/invariants-and-properties for additional details."
            ));
        }
        let mut items = vec![];
        converter.expand_temporal(definition.body, &None, definition.module, None, definition.is_substituted, &mut vec![*id], ordered, &mut items)?;
        for item in items {
            let node = item.node;
            let identifier = get_identifier_text(ordered, node, item.module);
            if converter.get_level(node, &item.env) == Level::Constant {
                match identifier {
                    Some(identifier) => {
                        if is_constant_true(&evaluator.evaluate(node, &item.env, &EvalState::constant())?, identifier, "property")? {
                            continue;
                        }
                    }
                    None if matches!(strip_hoisted(node).kind, NodeKind::Definition(_)) => {
                        return Err(unsupported("a constant PROPERTY conjunct that is not a plain identifier"));
                    }
                    None => {}
                }
            }
            let part_name = item.name.clone().unwrap_or_else(|| name.clone());
            if let NodeKind::Always(inner) = &node.kind {
                if let NodeKind::Action { is_angle: false, .. } = &inner.kind {
                    properties.action_properties.push(NamedCheck { name: part_name, node: inner, env: item.env, typed: TypedCheck::default() });
                    continue;
                }
                if converter.get_level(inner, &item.env) <= Level::State {
                    let invariant_name = match (&strip_hoisted(inner).kind, get_identifier_text(ordered, inner, item.module)) {
                        (NodeKind::Definition(id), _) => match get_written_call_name(ordered, inner, item.module) {
                            Ok(written_name) if written_name.contains('!') => written_name,
                            _ => evaluator.definitions[*id].name.to_string(),
                        },
                        (_, Some(identifier)) => identifier.to_string(),
                        _ => part_name,
                    };
                    properties.invariants.push(NamedCheck { name: invariant_name, node: inner, env: item.env, typed: TypedCheck::default() });
                    continue;
                }
            }
            let level = converter.get_level(node, &item.env);
            if level < Level::Action {
                properties.initial_predicates.push(NamedCheck { name: part_name, node, env: item.env, typed: TypedCheck::default() });
                continue;
            }
            if level == Level::Action {
                return Err(unsupported("TLC's error for an action-level PROPERTY"));
            }
            properties.liveness.push(TemporalProperty { name: name.clone(), node, env: item.env });
        }
    }
    let _ = config;
    Ok(properties)
}

pub(super) fn get_written_call_name(ordered: &HashMap<&'static str, OrderedModule>, node: &Node, module: &str) -> CheckResult<String> {
    let range = node.location.range.ok_or_else(|| unsupported("an expression without a source range"))?;
    let unit = ordered.get(module).ok_or_else(|| unsupported("an expression without a module"))?;
    let mut name = String::new();
    for token in &unit.tokens[range.start as usize..=range.end as usize] {
        match token.kind {
            TokenKind::Identifier => name.push_str(token.text),
            _ if token.text == "!" => name.push('!'),
            _ => break,
        }
    }
    Ok(name)
}

fn get_identifier_text(ordered: &HashMap<&'static str, OrderedModule>, node: &Node, module: &str) -> Option<&'static str> {
    let range = node.location.range?;
    if range.start != range.end {
        return None;
    }
    let token = ordered.get(module)?.tokens.get(range.start as usize)?;
    (token.kind == TokenKind::Identifier || matches!(token.text, "TRUE" | "FALSE")).then_some(token.text)
}

enum SpecCheck {
    Constant(&'static str, &'static Node),
    TemporalQuantifier,
}

fn create_temporal_quantifier_error() -> CheckError {
    feature_error("TLC does not support temporal existential, nor universal, quantification over state variables.".to_string())
}

fn is_constant_true(value: &Value, name: &str, usage: &str) -> CheckResult<bool> {
    match value {
        Value::Bool(true) => Ok(true),
        Value::Bool(false) => Err(config_error(format!("The spec is trivially false because {name} is false."))),
        _ => Err(config_error(format!("The operator {name}, which equals {},\ncannot be used as a {usage}", format_value(value)))),
    }
}

fn get_module_location(directories: &[PathBuf], name: &str) -> Option<PathBuf> {
    directories.iter().map(|directory| directory.join(format!("{name}.tla"))).find(|candidate| candidate.exists())
}

pub const STACK_SIZE: usize = 1 << 27;

pub fn run_tlc(args: &[String]) -> u8 {
    let arguments = match parse_arguments(args) {
        Ok(arguments) => arguments,
        Err(error) => {
            eprintln!("UNSUPPORTED {}", error.message);
            return UNSUPPORTED_EXIT;
        }
    };
    let start_time = Instant::now();
    let printer = Rc::new(MessagePrinter::new(arguments.is_tool, arguments.is_warning_enabled));
    match check(arguments, &printer, start_time) {
        Err(error) if matches!(error.kind, CheckErrorKind::Feature | CheckErrorKind::Config) => {
            print_error(&printer, &error.message);
            print_finished(&printer, start_time);
            if error.kind == CheckErrorKind::Config { EXIT_CONFIG_PARSE_ERROR } else { EXIT_ERROR }
        }
        Ok(code) => code,
        Err(error) if error.kind == CheckErrorKind::Evaluation => {
            eprintln!("UNSUPPORTED tla-native has no port of TLC's report of the evaluation error {}", error.message);
            UNSUPPORTED_EXIT
        }
        Err(error) => {
            eprintln!("UNSUPPORTED {}", error.message);
            UNSUPPORTED_EXIT
        }
    }
}

fn draw_random() -> u64 {
    RandomState::new().build_hasher().finish()
}

fn check(arguments: Arguments, printer: &Rc<MessagePrinter>, start_time: Instant) -> CheckResult<u8> {
    printer.print(CODE_VERSION, LEVEL_NONE, "TLC2 Version 0.0.20 (rev: tla-ts)");
    let fingerprint_index = arguments.fingerprint_index.unwrap_or((draw_random() % FINGERPRINT_POLYNOMIALS as u64) as usize);
    let seed = arguments.seed.unwrap_or(draw_random() as i64);
    printer.print(
        CODE_MODEL_CHECKING,
        LEVEL_NONE,
        &format!(
            "Running breadth-first search Model-Checking with fp {fingerprint_index} and seed {seed} with 1 worker on 1 cores with 0MB heap and 64MB offheap memory [pid: {}] (tla-native, MSBDiskFPSet, DiskStateQueue).",
            std::process::id()
        ),
    );
    let config_source = read_text(Path::new(&arguments.config)).ok_or_else(|| unsupported("a missing configuration file"))?;
    let mut config = parse_config(&config_source)?;
    if printer.is_tool {
        printer.print(CODE_STARTING_SANY, LEVEL_NONE, "Starting SANY...");
    }
    let spec_path = Path::new(&arguments.spec);
    let root_name: &'static str = leak(spec_path.file_stem().and_then(|stem| stem.to_str()).unwrap_or("").to_string());
    let is_trace_spec_generated = !arguments.is_trace_spec_disabled && !arguments.is_tool && !root_name.contains("_TTrace");
    let root_extendees: &[&'static str] = if is_trace_spec_generated { &["_TLCTrace"] } else { &[] };
    let root_source = leak(read_text(spec_path).ok_or_else(|| tlc_error("TLC's error for a missing spec file"))?);
    let mut directories: Vec<PathBuf> = vec![std::env::current_dir().unwrap_or_default()];
    if let Some(parent) = spec_path.parent().filter(|parent| !parent.as_os_str().is_empty()) {
        directories.push(parent.to_path_buf());
    }
    directories.extend(arguments.libraries.iter().map(PathBuf::from));
    let mut origins: HashMap<String, String> = HashMap::new();
    let real_spec = fs::canonicalize(spec_path).unwrap_or_else(|_| spec_path.to_path_buf());
    origins.insert(root_name.to_string(), real_spec.display().to_string());
    let temporary = fs::canonicalize(std::env::temp_dir()).unwrap_or_else(|_| std::env::temp_dir());
    let validator = RefCell::new(PcalValidator::new());
    let mut validation_failure: Option<String> = None;
    if let Err(message) = validator.borrow_mut().load_validated_module(root_name, root_source) {
        return Err(unsupported(&format!("the PlusCal validation failure {message}")));
    }
    let origins = RefCell::new(origins);
    let mut load_module = |name: &str| -> Option<&'static str> {
        let standard = get_standard_module(name);
        let file = get_module_location(&directories, name).map(|location| {
            let real = fs::canonicalize(&location).unwrap_or_else(|_| location.clone());
            origins.borrow_mut().insert(name.to_string(), real.display().to_string());
            read_text(&location).map(leak)
        });
        if let Some(file) = file {
            if let Some(text) = file {
                if let Err(message) = validator.borrow_mut().load_validated_module(name, text) {
                    validation_failure.get_or_insert(message);
                }
            }
            return file;
        }
        if standard.is_none() {
            let extracted = extract_module(root_source, name).map(leak);
            if let Some(text) = extracted {
                if let Err(message) = validator.borrow_mut().load_validated_module(name, text) {
                    validation_failure.get_or_insert(message);
                }
            }
            return extracted;
        }
        origins.borrow_mut().insert(
            name.to_string(),
            format!(
                "{}/tlc-0/{name}.tla (jar:file:{}!/tla2sany/StandardModules/{name}.tla)",
                temporary.display(),
                arguments.jar
            ),
        );
        standard
    };
    let mut parse_failure: Option<String> = None;
    let parsed = parse_sany_specification(root_source, root_name, &mut load_module, root_extendees, &mut |name| {
        let origin = origins.borrow().get(name).cloned().unwrap_or_default();
        let mut validator = validator.borrow_mut();
        validator.output.push(format!("Parsing file {origin}\n"));
        if name == root_name {
            if let Err(message) = validator.validate(root_name) {
                parse_failure.get_or_insert(message);
            }
        }
    }, &mut |name| validator.borrow_mut().take_parsed_source(name));
    let validator = validator.into_inner();
    for text in &validator.output {
        print!("{text}");
    }
    if let Some(message) = validation_failure.or(parse_failure) {
        return Err(unsupported(&format!("TLC's report of the PlusCal validation failure {message}")));
    }
    let sources = match parsed {
        Ok(sources) => sources,
        Err(SanyFailure::Unsupported(message)) => return Err(unsupported(&message)),
        Err(SanyFailure::Fatal { message, .. }) => return Err(unsupported(&format!("the SANY fatal error {message}"))),
    };
    if validator.parse_messages.iter().any(|message| !message.is_warning) {
        return Err(unsupported("TLC's report of a PlusCal validation error"));
    }
    let names: Vec<&'static str> = sources.iter().map(|entry| entry.source.module.name).collect();
    let linted: Vec<&'static str> = names.iter().copied().filter(|name| !UNLINTED_MODULES.contains(name)).collect();
    let is_clean = is_lint_clean(&sources, &linted);
    let instantiated: Vec<&'static str> =
        sources.iter().flat_map(|entry| entry.dependencies.instancees.iter().copied()).collect();
    let sources: Vec<_> = sources.into_iter().map(|entry| entry.source).collect();
    let semantics = if is_clean && check_front_end(&sources).is_ok() {
        accept_specification(&sources)
    } else {
        analyze_specification(&sources, is_clean)?
    };
    if let Some(warnings) = validator.get_parse_warnings(&get_spec_name(&arguments.spec)) {
        print!("{warnings}");
    }
    print!("{}", semantics.text);
    if semantics.is_failed {
        if printer.is_tool {
            printer.print(CODE_SANY_FINISHED, LEVEL_NONE, "SANY finished.");
        }
        printer.print(CODE_STARTING, LEVEL_NONE, &format!("Starting... ({})", format_date()));
        printer.print(CODE_PARSING_FAILED, LEVEL_ERROR, "Parsing or semantic analysis failed.");
        print_finished(printer, start_time);
        return Ok(EXIT_SPEC_PARSE_ERROR);
    }
    for name in &linted {
        println!("Linting of module {name}");
    }
    for warning in &semantics.lint_warnings {
        println!("{warning}\n\n\n");
    }
    let mut modules: HashMap<&'static str, Module<'static>> = HashMap::new();
    let mut unit_tokens = vec![];
    let mut inner_modules = vec![];
    for source in sources {
        let name: &'static str = source.module.name;
        let is_product_read =
            source.tokens.windows(2).any(|pair| pair[0].text == "\\X" && pair[1].text == "(");
        let (module, tokens) = if is_product_read {
            let tlc_parsed = parse_module(source.text).map_err(|_| unsupported("a module the TLC-mode parser rejects"))?;
            (tlc_parsed.module, tlc_parsed.tokens)
        } else {
            (source.module, source.tokens)
        };
        unit_tokens.push((name, get_unit_tokens(&tokens)));
        let is_parameterized = |outer: &Module<'static>| !outer.constants.is_empty() || !outer.variables.is_empty();
        let mut pending: Vec<(&Module<'static>, bool)> = module.modules.iter().map(|inner| (inner, name != root_name && is_parameterized(&module))).collect();
        while let Some((inner, is_inside_parameters)) = pending.pop() {
            if get_standard_module(inner.name).is_some() {
                return Err(unsupported("an inner module named like a standard module"));
            }
            if is_inside_parameters {
                return Err(unsupported("an inner module inside a module that declares constants or variables other than the root"));
            }
            pending.extend(inner.modules.iter().map(|nested| (nested, is_parameterized(inner))));
            inner_modules.push((inner.clone(), name));
        }
        modules.insert(name, module);
    }
    let inner_files: Vec<(&'static str, &'static str)> = inner_modules.iter().map(|(inner, file)| (inner.name, *file)).collect();
    for (inner, _) in inner_modules {
        modules.entry(inner.name).or_insert(inner);
    }
    let modules: &'static HashMap<&'static str, Module<'static>> = Box::leak(Box::new(modules));
    let ordered: &'static HashMap<&'static str, OrderedModule> = Box::leak(Box::new(
        unit_tokens.into_iter().map(|(name, tokens)| (name, OrderedModule { tokens, module: &modules[name], file: name })).collect(),
    ));
    if !arguments.is_deadlock_checked {
        config.check_deadlock = false;
    }
    if config.symmetry.is_some() && config.view.is_some() {
        return Err(unsupported("SYMMETRY together with VIEW"));
    }
    let order = TlcOrder::new(ordered, root_name)?;
    let is_scoped_to_inner = |module: &Option<String>| module.as_deref().is_some_and(|name| inner_files.iter().any(|(inner, _)| *inner == name));
    if config.constants.iter().any(|constant| is_scoped_to_inner(&constant.module))
        || config.substitutions.iter().any(|substitution| is_scoped_to_inner(&substitution.module))
    {
        return Err(unsupported("a configuration entry scoped to an inner module"));
    }
    let ordered: &'static HashMap<&'static str, OrderedModule> = if inner_files.is_empty() {
        ordered
    } else {
        let mut located: HashMap<&'static str, OrderedModule> =
            ordered.iter().map(|(name, unit)| (*name, OrderedModule { tokens: unit.tokens.clone(), module: unit.module, file: name })).collect();
        for (inner, file) in &inner_files {
            located.insert(inner, OrderedModule { tokens: ordered[file].tokens.clone(), module: &modules[inner], file });
        }
        Box::leak(Box::new(located))
    };
    let string_order = order.get_string_order(&config, root_extendees)?;
    let variables: Vec<&'static str> = order.get_declaration_order(SymbolKind::Variable);
    let interner = Interner::new(string_order);
    let mut compiler = Compiler::new(modules, root_name, &variables, &config, &interner)?;
    reject_literals(modules)?;
    let constants = collect_constants(modules, root_name);
    if let Some(declaration) = constants.iter().find(|declaration| !compiler.has_constant(declaration)) {
        let mut ordered = order.get_declaration_order(SymbolKind::Constant);
        let first = ordered.iter().find(|declaration| !compiler.has_constant(declaration)).copied();
        ordered.sort_unstable();
        let mut declared = constants.clone();
        declared.sort_unstable();
        if ordered != declared {
            return Err(unsupported(&format!("TLC's order of the unassigned constants such as {declaration}")));
        }
        return Err(config_error(format!(
            "The constant parameter {} is not assigned a value by the configuration file.",
            first.unwrap_or(declaration)
        )));
    }
    validate_substitutions(&compiler, modules, root_name, &config)?;
    let assumptions = compile_assumptions(&mut compiler, modules, root_name);
    let specification = get_specification(&mut compiler, &config, &variables, ordered);
    let fairness_warning = match (&specification, config.properties.first(), &config.specification) {
        (Ok(found), Some(live), Some(spec_name)) if found.is_property_fairness => {
            let describe = |name: &str| match compiler.get_definition(0, name) {
                Some(DefinitionEntry::Operator(definition, _, module)) => Some(format_location(ordered, &definition.location, module)),
                Some(DefinitionEntry::Function(definition, _, module)) => Some(format_location(ordered, &definition.location, module)),
                _ => None,
            };
            match (describe(live), describe(spec_name)) {
                (Some(live_range), Some(spec_range)) => Some(format!(
                    "Implied-temporal checking is a tautology.\nThe temporal formula {live} at {} equals\nthe fairness constraints of the behavior specification {spec_name} at {}.\nTherefore, checking whether {spec_name} => {live} using TLC will never result in a violation of {live}.",
                    live_range?, spec_range?
                )),
                _ => None,
            }
        }
        _ => None,
    };
    let specification_location = config.specification.as_ref().map(|name| match compiler.get_definition(0, name) {
        Some(DefinitionEntry::Operator(definition, 0, module)) => format_location(ordered, &definition.location, module),
        _ => Err(unsupported("TLC's warning for a stuttering counterexample of an instantiated specification")),
    });
    let invariants: CheckResult<Vec<(String, DefinitionId)>> =
        config.invariants.iter().map(|name| Ok((name.clone(), get_config_operator(&mut compiler, "invariant", name)?))).collect();
    let property_ids: CheckResult<Vec<(String, DefinitionId)>> =
        config.properties.iter().map(|name| Ok((name.clone(), get_config_operator(&mut compiler, "property", name)?))).collect();
    let constraints: CheckResult<Vec<(String, DefinitionId)>> =
        config.constraints.iter().map(|name| Ok((name.clone(), get_config_operator(&mut compiler, "constraint", name)?))).collect();
    let action_constraints: CheckResult<Vec<(String, DefinitionId)>> = config
        .action_constraints
        .iter()
        .map(|name| Ok((name.clone(), get_config_operator(&mut compiler, "action constraint", name)?)))
        .collect();
    let view_id = config.view.as_ref().map(|name| get_config_operator(&mut compiler, "view function", name)).transpose();
    let alias_id = config.alias.as_ref().map(|name| {
        let id = compiler.get_root_operator(name)?;
        if compiler.get_definition_slot(id).2 > 0 {
            return Err(unsupported("TLC's ALIAS error for an alias with arguments"));
        }
        Ok(id)
    });
    let mut symmetry_source = None;
    if let Some(name) = &config.symmetry {
        let Some((definition, context)) = compiler.get_root_definition(name) else {
            return Err(unsupported("TLC's error for a missing or non-operator symmetry definition"));
        };
        if !definition.params.is_empty() {
            return Err(unsupported("TLC's error for a symmetry operator with parameters"));
        }
        let id = compiler.get_root_operator(name)?;
        let mut operands = vec![];
        for node in get_permuted_sets(&definition.body) {
            if let Some(operand) = get_checked_operand(node, &config.substitutions) {
                operands.push((operand, compiler.compile_root(operand, context)));
            }
        }
        symmetry_source = Some((&definition.body, id, operands));
    }
    let java_overrides = get_java_overrides(&compiler, modules, &names, root_name, spec_path)?;
    let printing = compiler.get_printing_constant_definitions();
    let startup_effects = compiler.get_startup_effect_definitions(&printing);
    let extended = collect_extended(modules, root_name);
    let enabled_variables = compiler.get_enabled_variables();
    let mut constant_substitutes = vec![];
    for substitution in config.substitutions.iter().filter(|substitution| substitution.module.is_none()) {
        if classify_root_name(&compiler, modules, root_name, &substitution.name) == RootName::Constant(0) {
            constant_substitutes.extend(compiler.get_operator(0, &substitution.target));
        }
    }
    let config_values: HashMap<&str, Value> = config
        .constants
        .iter()
        .filter(|constant| constant.module.is_none())
        .filter_map(|constant| Some((constant.name.as_str(), compiler.get_constant(&constant.name)?)))
        .collect();
    let module_names = compiler.get_module_names();
    let has_startup_write = printing.iter().any(|id| compiler.is_writing_file(*id));
    let definitions = compiler.finish();
    let is_startup_candidate = |definition: &CompiledDefinition| {
        extended.contains(&definition.module)
            && !instantiated.contains(&definition.module)
            && !config.substitutions.iter().any(|substitution| substitution.name == definition.name)
    };
    for id in constant_substitutes {
        let definition = &definitions[id];
        let is_read_at_startup =
            definition.taint == Taint::Reading && !has_startup_write && startup_effects.contains(&id) && is_startup_candidate(definition);
        if definition.arities.is_empty() && (definition.level != Level::Constant || definition.taint >= Taint::Reading && !is_read_at_startup) {
            return Err(unsupported("TLC's startup evaluation of a definition that substitutes a constant"));
        }
    }
    let mut evaluator = Evaluator::new(definitions, variables, interner, config.check_deadlock, printer.clone(), ordered, module_names);
    evaluator.system_properties = arguments.properties.clone();
    evaluator.fingerprint_index = fingerprint_index;
    evaluator.enabled_variables = enabled_variables;
    for &id in &printing {
        let definition = &evaluator.definitions[id];
        let is_processed_at_startup = extended.contains(&definition.module) && !instantiated.contains(&definition.module);
        if !is_processed_at_startup || config.substitutions.iter().any(|substitution| substitution.name == definition.name) {
            return Err(unsupported("TLC's startup evaluation of a constant definition that prints outside the root's EXTENDS"));
        }
    }
    let mut candidates = printing.clone();
    candidates.extend(startup_effects.iter().copied().filter(|id| is_startup_candidate(&evaluator.definitions[*id])));
    let is_root_ordered = candidates.iter().all(|id| evaluator.definitions[*id].module == root_name);
    if printing.len() > 1 && !is_root_ordered {
        return Err(unsupported("TLC's startup evaluation of more than one constant definition that prints"));
    }
    if has_startup_write && !is_root_ordered {
        return Err(unsupported("TLC's startup order of a constant definition that writes a file"));
    }
    if printer.is_tool {
        printer.print(CODE_SANY_FINISHED, LEVEL_NONE, "SANY finished.");
    }
    printer.print(CODE_STARTING, LEVEL_NONE, &format!("Starting... ({})", format_date()));
    for (operator, location, signature, is_matched) in java_overrides {
        printer.print(
            if is_matched { CODE_JAVA_OVERRIDE_LOADED } else { CODE_JAVA_OVERRIDE_MISMATCH },
            if is_matched { LEVEL_NONE } else { LEVEL_WARNING },
            &format!(
                "{} {operator} operator override from {location} with signature: <Java Method: {signature}>.",
                if is_matched { "Loading" } else { "Failed to match" }
            ),
        );
    }
    for id in 0..evaluator.definitions.len() {
        evaluator.check_recursive_domain_at_startup(id)?;
    }
    let mut effectful = vec![];
    if is_root_ordered {
        candidates.sort_by_key(|id| (evaluator.definitions[*id].body.location.line, evaluator.definitions[*id].body.location.column));
        for id in candidates {
            if printing.contains(&id) || evaluator.is_effectful_at_startup(id)? {
                evaluator.evaluate_at_startup(id)?;
                effectful.push(id);
            }
        }
    } else {
        for id in candidates {
            if printing.contains(&id) || evaluator.is_effectful_at_startup(id)? {
                effectful.push(id);
            }
        }
        if effectful.len() > 1 {
            return Err(unsupported("TLC's startup evaluation of more than one constant definition that prints"));
        }
        for &id in &effectful {
            evaluator.evaluate_at_startup(id)?;
        }
    }
    let startup = StartupScope { config: &config, config_values: &config_values, extended: &extended, instantiated: &instantiated, printing: &effectful };
    let mut checked_invariants = vec![];
    for (name, id) in invariants? {
        let definition = &evaluator.definitions[id];
        match get_startup_value(&evaluator, &startup, id, &name)? {
            Some(Value::Bool(true)) => {
                printer.print(
                    CODE_CONSTANT_LEVEL_INVARIANT,
                    LEVEL_WARNING,
                    &format!("The invariant {name} is a constant-level formula (i.e., it contains no variables, primes, or temporal operators) and evaluates to TRUE. To assert constant-level formulas in your spec, use ASSUME ConstInv. If you optionally want to give the assumption a name, write ASSUME YourAssumption == ConstInv instead. See https://explain.tlapl.us/assumptions-and-invariants for additional details."),
                );
                continue;
            }
            Some(value) => return Err(config_error(format!("The invariant of {name} is equal to {}", format_value(&value)))),
            None => {}
        }
        if definition.level > Level::State {
            return Err(unsupported("an action-level invariant"));
        }
        checked_invariants.push(NamedCheck { name, node: definition.body, env: None, typed: TypedCheck::default() });
    }
    let specification = specification?;
    match (&config.specification, &specification.definitions[..]) {
        (Some(name), [id]) => {
            if let Some(value) = get_startup_value(&evaluator, &startup, *id, name)? {
                return Err(config_error(format!("The value of {name} is equal to {}", format_value(&value))));
            }
        }
        (None, ids) => {
            let names = [(&config.init, "initial predicate"), (&config.next, "next state action")];
            let named = names.iter().filter_map(|(name, description)| Some((name.as_deref()?, *description)));
            for ((name, description), id) in named.zip(ids) {
                if get_startup_value(&evaluator, &startup, *id, name)?.is_some() {
                    return Err(config_error(format!("The {description} {name} cannot be a constant.")));
                }
            }
        }
        _ => {}
    }
    for check in &specification.constant_conjuncts {
        match check {
            SpecCheck::Constant(name, node) => {
                is_constant_true(&evaluator.evaluate(node, &None, &EvalState::constant())?, name, "spec")?;
            }
            SpecCheck::TemporalQuantifier => return Err(create_temporal_quantifier_error()),
        }
    }
    for (code, text) in &specification.subscript_warnings {
        printer.print(*code, LEVEL_WARNING, text);
    }
    let mut actions = vec![];
    match specification.next {
        Some(NextRelation::Definition(id)) => evaluator.get_definition_actions(id, &mut actions)?,
        Some(NextRelation::Expression(node, module, is_substituted)) => {
            evaluator.get_next_actions(node, &None, module, &mut actions)?;
            // SpecProcessor.java:1263 wraps a next-state relation found through an INSTANCE in Specs.addSubsts's SubstInNode.
            actions.iter_mut().for_each(|action| action.is_instanced |= is_substituted);
        }
        None => {}
    }
    let converter = LiveConverter::new(&evaluator);
    let properties = get_properties(&evaluator, &converter, &startup, &property_ids?, ordered, &printer)?;
    if let Some(warning) = fairness_warning {
        printer.print(CODE_FAIRNESS_TAUTOLOGY, LEVEL_WARNING, &warning);
    }
    let is_checking_behaviors =
        !checked_invariants.is_empty() || !properties.invariants.is_empty() || !properties.action_properties.is_empty() || !properties.liveness.is_empty();
    if specification.init.is_none() && (is_checking_behaviors || !properties.initial_predicates.is_empty() || !evaluator.variables.is_empty()) {
        return Err(config_error("The configuration file did not specify the initial state predicate.".to_string()));
    }
    if specification.next.is_none() && is_checking_behaviors {
        return Err(config_error("The configuration file did not specify the next state predicate.".to_string()));
    }
    if specification.init.is_some() && specification.next.is_none() {
        return Err(unsupported("a configuration with only one of INIT and NEXT"));
    }
    checked_invariants.extend(properties.invariants);
    let mut checked_constraints = vec![];
    for (name, id) in constraints? {
        let definition = &evaluator.definitions[id];
        match get_startup_value(&evaluator, &startup, id, &name)? {
            Some(Value::Bool(true)) => continue,
            Some(value) => return Err(config_error(format!("The constraint of {name} is equal to {}", format_value(&value)))),
            None => {}
        }
        if definition.level > Level::State {
            return Err(unsupported("an action-level constraint"));
        }
        checked_constraints.push((definition.body, TypedCheck::default()));
    }
    let mut checked_action_constraints = vec![];
    for (name, id) in action_constraints? {
        match get_startup_value(&evaluator, &startup, id, &name)? {
            Some(Value::Bool(true)) => continue,
            Some(value) => return Err(config_error(format!("The action constraint of {name} is equal to {}", format_value(&value)))),
            None => checked_action_constraints.push(evaluator.definitions[id].body),
        }
    }
    let view_id = view_id?;
    if let (Some(id), Some(name)) = (view_id, &config.view) {
        if get_startup_value(&evaluator, &startup, id, name)?.is_some() {
            return Err(config_error(format!("The view function {name} cannot be a constant.")));
        }
    }
    let runners = actions.iter().map(|action| evaluator.get_runner(action.node, false)).collect();
    let init_runner = match specification.init {
        Some(InitPredicate::Definition(node)) => Some(evaluator.get_runner(node, true)),
        Some(InitPredicate::Conjuncts(nodes)) => Some(&*Box::leak(Box::new(evaluator.compile_conjunction(None, &nodes, true)))),
        None => None,
    };
    let mut checker = Checker {
        evaluator: &evaluator,
        init_runner,
        fingerprinter: set_fingerprint_polynomial(fingerprint_index),
        ordered: ordered,
        actions,
        runners,
        invariants: checked_invariants,
        initial_predicates: properties.initial_predicates,
        action_properties: properties.action_properties,
        liveness: None,
        symmetry: None,
        view: None,
        is_fingerprint_keyed: false,
        is_replay_printing: specification.definitions.iter().any(|id| evaluator.definitions[*id].taint == Taint::Printing),
        has_lazy_state_value: Cell::new(false),
        periodic: Periodic { at: PERIODIC_START, checked_counts: vec![], runtime_ratio: 0.0 },
        start_time,
        constraints: checked_constraints,
        action_constraints: checked_action_constraints,
        states: vec![],
        fingerprints: vec![],
        slots: vec![EMPTY_SLOT; 1 << 10],
        generated: 0,
        distinct: 0,
        diameter: 0,
        queue_size: 0,
        out_degrees: vec![0; OUT_DEGREE_BUCKETS],
        typed: vec![],
    };
    checker.typed = checker.actions.iter().map(|_action| TypedSlot::Untried).collect();
    let mut symmetry = None;
    if let Some((body, id, operands)) = symmetry_source {
        let value = evaluator.evaluate_definition(id, &EvalState::constant())?;
        let mut checked_operands = vec![];
        for (operand, node) in operands {
            checked_operands.push((operand, evaluator.evaluate(node, &None, &EvalState::constant())?));
        }
        symmetry = get_symmetry_group(body, &value, &config.substitutions, &checked_operands, &printer)?;
    }
    checker.is_fingerprint_keyed = symmetry.is_some() || view_id.is_some();
    checker.symmetry = symmetry;
    checker.view = view_id.map(|id| evaluator.definitions[id].body);
    let temporal_properties = properties.liveness;
    if !temporal_properties.is_empty() {
        if config.symmetry.is_some() {
            printer.print(CODE_LIVENESS_SYMMETRY, LEVEL_WARNING, "Declaring symmetry during liveness checking is dangerous. It might cause TLC to miss violations of the stated liveness properties. Please check liveness without symmetry defined.");
        }
        let step_actions = if checker.is_fingerprint_keyed { None } else { Some(&checker.actions[..]) };
        let created = with_unexpected_exception((|| {
            let formula = get_live_formula(&converter, &temporal_properties, &specification.temporals)?;
            let solutions = tableau::get_solutions(&formula)?;
            Ok(LivenessChecker::new(&evaluator, solutions, step_actions))
        })());
        let liveness = match created {
            Err(error) if error.kind == CheckErrorKind::Evaluation => {
                print_error(&printer, &error.message);
                print_finished(&printer, start_time);
                return Ok(EXIT_ERROR);
            }
            created => created?,
        };
        if liveness.branches() == 0 {
            return Err(create_tautology_error());
        }
        printer.print(
            CODE_TEMPORAL_BRANCHES,
            LEVEL_NONE,
            &format!("Implied-temporal checking--satisfiability problem has {} branches.", liveness.branches()),
        );
        checker.periodic.checked_counts = vec![1; liveness.branches()];
        checker.liveness = Some(RefCell::new(liveness));
    }
    for (node, expression, module) in assumptions {
        let (code, headline) = match evaluator.is_valid(node, &None, &EvalState::constant()) {
            Ok(true) => continue,
            Ok(false) => (CODE_ASSUMPTION_FALSE, format!("Assumption {} is false.", format_location(ordered, &expression.location, module)?)),
            Err(error) if error.kind == CheckErrorKind::Evaluation => (
                CODE_ASSUMPTION_EVALUATION_ERROR,
                format_inner_message(
                    CODE_ASSUMPTION_EVALUATION_ERROR,
                    &format!(
                        "Evaluating assumption {} failed.\n{}",
                        match node.kind {
                            NodeKind::Literal(Value::Int(_)) => evaluator.describe_node(node)?,
                            _ => format_location(ordered, &expression.location, module)?,
                        },
                        error.message
                    ),
                    printer.is_tool,
                ),
            ),
            Err(error) => return Err(error),
        };
        printer.print(code, LEVEL_ERROR, &headline);
        print_finished(&printer, start_time);
        return Ok(EXIT_ASSUMPTION_VIOLATION);
    }
    if !config.postconditions.is_empty() {
        return Err(unsupported("postconditions"));
    }
    printer.print(CODE_COMPUTING_INIT, LEVEL_NONE, "Computing initial states...");
    let mut partial: Partial = vec![None; evaluator.variables.len()];
    let mut initial_violation = None;
    let run = Run { is_init: true, is_enabled: false, current: None };
    if let Some(init_runner) = init_runner {
        let init_epoch = evaluator.get_state_epoch();
        let mut failed = None;
        let result = evaluator.run(init_runner, &run, &None, &mut partial, &mut |state| {
            initial_violation = match checker.add_initial_state(printer, state.clone()) {
                Ok(violation) => violation,
                Err(error) => {
                    failed = Some(state.clone());
                    return Err(error);
                }
            };
            evaluator.resume_state(init_epoch);
            if initial_violation.is_some() {
                return Err(stopped());
            }
            Ok(())
        });
        if let Err(error) = result {
            if error.kind != CheckErrorKind::Stopped {
                let exit_code = checker.report_init_failure(printer, init_runner, error, failed)?;
                checker.print_statistics(printer, start_time);
                print_finished(printer, start_time);
                return Ok(exit_code);
            }
        }
    }
    if let Some(violation) = initial_violation {
        if config.alias.is_some() {
            return Err(unsupported("ALIAS in an initial state's violation"));
        }
        let (is_invariant, name, values) = match violation {
            InitialViolation::Illegal(values) => {
                printer.print(
                    CODE_INITIAL_STATE,
                    LEVEL_ERROR,
                    &format!("current state is not a legal state\nWhile working on the initial state:\n{}", checker.format_illegal_state(&values)?),
                );
                print_finished(&printer, start_time);
                return Ok(EXIT_ERROR);
            }
            InitialViolation::Violated { is_invariant, name, values } => (is_invariant, name, values),
        };
        let (code, kind, exit_code) = if is_invariant {
            (CODE_INVARIANT_VIOLATED_INITIAL, "Invariant", EXIT_SAFETY_VIOLATION)
        } else {
            (CODE_PROPERTY_VIOLATED_INITIAL, "Property", EXIT_LIVENESS_VIOLATION)
        };
        printer.print(
            code,
            LEVEL_ERROR,
            &format!("{kind} {name} is violated by the initial state:\n{}", checker.format_state(&values)?),
        );
        print_finished(&printer, start_time);
        return Ok(exit_code);
    }
    let date = format_date();
    if checker.generated == checker.distinct {
        printer.print(
            CODE_INIT_GENERATED_1,
            LEVEL_NONE,
            &format!(
                "Finished computing initial states: {} distinct state{} generated at {date}.",
                checker.distinct,
                if checker.distinct == 1 { "" } else { "s" }
            ),
        );
    } else {
        printer.print(
            CODE_INIT_GENERATED_2,
            LEVEL_NONE,
            &format!(
                "Finished computing initial states: {} state{} generated, with {} of them distinct at {date}.",
                checker.generated,
                if checker.generated == 1 { "" } else { "s" },
                checker.distinct
            ),
        );
    }
    let mut outcome = checker.search(&printer, config.check_deadlock, arguments.is_periodic)?;
    if let (Outcome::Success, Some(liveness)) = (&outcome, &checker.liveness) {
        let depth = if checker.generated == 0 { 0 } else { checker.diameter.max(1) };
        printer.print(
            CODE_PROGRESS,
            LEVEL_NONE,
            &format!(
                "Progress({depth}) at {}: {} states generated, {} distinct states found, 0 states left on queue.",
                format_date(),
                format_count(checker.generated),
                format_count(checker.distinct)
            ),
        );
        let branches = liveness.borrow().branches();
        printer.print(
            CODE_CHECKING_TEMPORAL,
            LEVEL_NONE,
            &format!(
                "Checking {}temporal properties for the complete state space with {} total distinct states at ({})",
                if branches > 1 { format!("{branches} branches of ") } else { String::new() },
                checker.get_graph_states(),
                format_date()
            ),
        );
        let liveness_start = Instant::now();
        let lasso = liveness.borrow().find_violation()?;
        match lasso {
            Some(lasso) => outcome = Outcome::Lasso(lasso),
            None => print_liveness_end(&printer, liveness_start),
        }
    }
    if config.alias.is_some() && matches!(outcome, Outcome::PropertyViolation { .. } | Outcome::Lasso(_)) {
        return Err(unsupported("ALIAS in a liveness error trace"));
    }
    let alias = || alias_id.map_or(Ok(None), |id| id.map(Some));
    let print_path_violation = |path: &[usize]| -> CheckResult<()> {
        let steps = checker.get_path_steps(path)?;
        let states: Vec<Rc<[Value]>> = steps.iter().map(|step| step.0.clone()).collect();
        let names = checker.get_violated_names(&temporal_properties, &states, states.len() - 1)?;
        printer.print(CODE_TEMPORAL_PROPERTY_VIOLATED, LEVEL_ERROR, &get_temporal_headline(&names));
        checker.print_counter_example(&printer, &steps)
    };
    let print_live_step = |live: &Option<LiveStep>| -> CheckResult<()> {
        match live.as_ref().map(|step| checker.take_live_step(step)).transpose()?.flatten() {
            Some(path) => print_path_violation(&path),
            None => Ok(()),
        }
    };
    let mut failure_out_degrees = None;
    let exit_code = match &outcome {
        Outcome::Success => {
            let optimistic = fingerprint::get_optimistic_probability(checker.distinct, checker.generated);
            let mut run: Vec<i64> = checker.fingerprints.iter().map(|fingerprint| *fingerprint as i64).collect();
            let actual = get_fingerprint_distance(checker.distinct, checker.generated, &mut run)
                .map(|distance| format!("\n  based on the actual fingerprints:  val = {}", format_probability(get_actual_probability(distance))))
                .unwrap_or_default();
            printer.print(
                CODE_SUCCESS,
                LEVEL_NONE,
                &format!(
                    "Model checking completed. No error has been found.\n  Estimates of the probability that TLC did not check all reachable states\n  because two distinct states had the same fingerprint:\n  calculated (optimistic):  val = {}{actual}",
                    format_probability(optimistic)
                ),
            );
            0
        }
        Outcome::InvariantViolation { name, trace, successor, live } => {
            printer.print(CODE_INVARIANT_VIOLATED_BEHAVIOR, LEVEL_ERROR, &format!("Invariant {name} is violated."));
            let alias = alias()?;
            checker.print_trace(&printer, trace, Some(TraceSuccessor::Legal(&successor.0, successor.1)), alias)?;
            checker.rebuild_post_condition_trace(trace, Some((&successor.0, successor.1)), alias)?;
            print_live_step(live)?;
            12
        }
        Outcome::Deadlock { trace, live } => {
            printer.print(CODE_DEADLOCK_REACHED, LEVEL_ERROR, "Deadlock reached.");
            let alias = alias()?;
            checker.print_trace(&printer, trace, None, alias)?;
            checker.rebuild_post_condition_trace(trace, None, alias)?;
            print_live_step(live)?;
            11
        }
        Outcome::IncompleteSuccessor { trace, values, action } => {
            if config.alias.is_some() {
                return Err(unsupported("ALIAS in the trace of an incomplete successor"));
            }
            let mut unassigned: Vec<&str> =
                checker.evaluator.variables.iter().zip(values).filter(|(_name, value)| value.is_none()).map(|(name, _value)| *name).collect();
            unassigned.sort_unstable();
            let verb = if unassigned.len() > 1 { "s are" } else { " is" };
            if checker.actions.iter().any(|action| action.is_instanced) {
                return Err(unsupported("TLC's count of the actions of an INSTANCE"));
            }
            let message = if checker.actions.len() == 1 {
                format!("Successor state is not completely specified by the next-state action. The following variable{verb} not defined: {}.\n", unassigned.join(", "))
            } else {
                format!(
                    "Successor state is not completely specified by action {} of the next-state relation. The following variable{verb} not defined: {}.\n",
                    checker.actions[*action as usize].name.unwrap_or("UnnamedAction"),
                    unassigned.join(", ")
                )
            };
            printer.print(CODE_INCOMPLETE_SUCCESSOR, LEVEL_ERROR, &message);
            checker.print_trace(&printer, trace, Some(TraceSuccessor::Illegal(values, *action)), None)?;
            75
        }
        Outcome::Failure(failure) => {
            checker.print_next_failure(&printer, failure, alias()?)?;
            print_live_step(&failure.live)?;
            let (exit_code, out_degrees) = checker.replay_next_failure(&printer, failure)?;
            failure_out_degrees = out_degrees;
            exit_code
        }
        Outcome::ActionPropertyViolation { name, trace, successor, live } => {
            printer.print(CODE_ACTION_PROPERTY_VIOLATED_BEHAVIOR, LEVEL_ERROR, &format!("Action property {name} is violated."));
            let alias = alias()?;
            checker.print_trace(&printer, trace, Some(TraceSuccessor::Legal(&successor.0, successor.1)), alias)?;
            checker.rebuild_post_condition_trace(trace, Some((&successor.0, successor.1)), alias)?;
            print_live_step(live)?;
            13
        }
        Outcome::PropertyViolation { path } => {
            print_path_violation(path)?;
            12
        }
        Outcome::Lasso(lasso) => {
            let liveness_start = Instant::now();
            let path: Vec<usize> = lasso.prefix.iter().chain(lasso.cycle.iter()).copied().collect();
            let loop_start = lasso.prefix.len();
            let steps = checker.get_path_steps(&path)?;
            let states: Vec<Rc<[Value]>> = steps.iter().map(|step| step.0.clone()).collect();
            let names = checker.get_violated_names(&temporal_properties, &states, loop_start)?;
            let cycle_start = path[loop_start];
            let cycle_end = path[path.len() - 1];
            let is_stuttering = cycle_start == cycle_end;
            let loop_label = if is_stuttering {
                None
            } else {
                match checker.find_step_action(&states[states.len() - 1], cycle_start)? {
                    Some((action_index, _)) => Some(checker.get_action_label(&checker.actions[action_index])?),
                    None => return Err(unsupported("TLC's failure to recover the back edge of a liveness trace")),
                }
            };
            printer.print(CODE_TEMPORAL_PROPERTY_VIOLATED, LEVEL_ERROR, &get_temporal_headline(&names));
            checker.print_counter_example(&printer, &steps)?;
            let label = loop_label.map(|label| format!(": <{label}>\n")).unwrap_or_default();
            if loop_start == steps.len() - 1 {
                printer.print(CODE_STATE_PRINT_3, LEVEL_STATE, &format!("{}: Stuttering", loop_start + 2));
            } else if printer.is_tool {
                printer.print(CODE_BACK_TO_STATE, LEVEL_STATE, &format!("{}: Back to state{label}", loop_start + 1));
            } else {
                println!("Back to state {}{label}", loop_start + 1);
            }
            if is_stuttering && lasso.is_cycle_constrained {
                match (&config.specification, &specification_location) {
                    (None, _) => printer.print(CODE_NO_SPECIFICATION_BUT_PROPERTY, LEVEL_WARNING, "The stuttering counterexample above may be caused by the absence of a behavior specification (SPECIFICATION). Only INIT and NEXT have been provided, so TLC permits infinite stuttering. To rule out such counterexamples, use SPECIFICATION Spec, with Spec asserting a suitable fairness constraint (compare Chapter 8, page 87ff of Specifying Systems at https://lamport.azurewebsites.net/tla/book.html)."),
                    (Some(name), Some(location)) if specification.temporals.is_empty() => {
                        let location = location.clone()?;
                        printer.print(
                            CODE_NO_FAIRNESS_BUT_PROPERTY,
                            LEVEL_WARNING,
                            &format!("The stuttering counterexample above may be caused by the absence of a fairness constraint in the behavior specification {name} defined at {location}. To rule out such counterexamples, conjoin a suitable fairness constraint to {name} (compare Chapter 8, page 87ff of Specifying Systems at https://lamport.azurewebsites.net/tla/book.html)."),
                        );
                    }
                    _ => {}
                }
            }
            print_liveness_end(&printer, liveness_start);
            13
        }
    };
    checker.print_statistics(&printer, start_time);
    if let Some(out_degrees) = failure_out_degrees.as_ref().or(matches!(outcome, Outcome::Success).then_some(&checker.out_degrees)) {
        if let Some(summary) = get_out_degree_summary(out_degrees) {
            printer.print(CODE_STATE_GRAPH_OUTDEGREE, LEVEL_NONE, &summary);
        }
    }
    print_finished(&printer, start_time);
    if !matches!(outcome, Outcome::Success) && is_trace_spec_generated {
        let directory = spec_path.parent().map(|parent| parent.display().to_string()).unwrap_or_default();
        printer.print(
            CODE_TRACE_SPEC_WRITTEN,
            LEVEL_NONE,
            &format!(
                "Trace exploration spec path: {directory}/{root_name}_TTrace_{}.tla",
                SystemTime::now().duration_since(UNIX_EPOCH).map(|duration| duration.as_secs()).unwrap_or(0)
            ),
        );
    }
    Ok(exit_code)
}

type JavaOverride = (String, String, String, bool);

fn get_java_overrides(
    compiler: &Compiler,
    modules: &'static HashMap<&'static str, Module<'static>>,
    names: &[&'static str],
    root_name: &'static str,
    spec_path: &Path,
) -> CheckResult<Vec<JavaOverride>> {
    let directory = std::env::current_dir().unwrap_or_default().join(spec_path.parent().unwrap_or(Path::new("")));
    let classes: Vec<(&'static str, PathBuf)> = names
        .iter()
        .map(|name| (*name, directory.join(format!("{name}.class"))))
        .filter(|entry| entry.1.exists())
        .collect();
    if classes.len() > 1 {
        return Err(unsupported("the link order of more than one Java override class"));
    }
    let mut overrides = vec![];
    for (name, class_path) in classes {
        if STANDARD_MODULES.contains(&name) {
            return Err(unsupported("a Java override class for a standard module"));
        }
        let module = &modules[name];
        let bytes = fs::read(&class_path).map_err(|_| unsupported("an unreadable Java override class"))?;
        let mut normalized = PathBuf::new();
        for component in class_path.components() {
            match component {
                std::path::Component::ParentDir => {
                    normalized.pop();
                }
                std::path::Component::CurDir => {}
                other => normalized.push(other),
            }
        }
        let location = format!("file:{}", normalized.display());
        if !location.bytes().all(|byte| byte.is_ascii_alphanumeric() || b":/._-".contains(&byte)) {
            return Err(unsupported("a Java override path that needs URL escaping"));
        }
        let is_exported = |is_local: bool| !is_local || name == root_name;
        let get_root_arity = |operator: &str| match compiler.get_definition(0, operator) {
            Some(DefinitionEntry::Operator(definition, _, origin))
                if origin == name
                    && is_exported(definition.is_local)
                    && module.definitions.iter().any(|own| matches!(own, Definition::Operator(own) if std::ptr::eq(own, definition))) =>
            {
                Some((definition.params.len(), true))
            }
            Some(DefinitionEntry::Function(definition, _, origin))
                if origin == name
                    && is_exported(definition.is_local)
                    && module.definitions.iter().any(|own| matches!(own, Definition::Function(own) if std::ptr::eq(own, definition))) =>
            {
                Some((0, false))
            }
            _ => None,
        };
        for method in read_class_file(&bytes)? {
            let root_arity = get_root_arity(&method.name);
            let is_matched = root_arity.is_some_and(|entry| entry.0 == method.arity);
            if is_matched && root_arity.is_some_and(|entry| entry.1) {
                return Err(unsupported("a Java override that replaces an operator's value"));
            }
            overrides.push((method.name, location.clone(), method.signature, is_matched));
        }
    }
    Ok(overrides)
}

fn collect_extended(modules: &'static HashMap<&'static str, Module<'static>>, root: &'static str) -> Vec<&'static str> {
    let mut visited = vec![];
    let mut pending = vec![root];
    while let Some(name) = pending.pop() {
        if visited.contains(&name) || STANDARD_MODULES.contains(&name) {
            continue;
        }
        let Some(module) = modules.get(name) else {
            continue;
        };
        visited.push(name);
        pending.extend(module.extends.iter().copied());
    }
    visited
}

fn collect_constants(modules: &'static HashMap<&'static str, Module<'static>>, root: &'static str) -> Vec<&'static str> {
    collect_extended(modules, root)
        .into_iter()
        .flat_map(|name| modules[name].constants.iter().map(|declaration| declaration.name))
        .collect()
}

fn print_finished(printer: &MessagePrinter, start_time: Instant) {
    let runtime = start_time.elapsed().as_millis();
    let duration = if printer.is_tool { format!("{runtime}ms") } else { format_duration(runtime) };
    printer.print(CODE_FINISHED, LEVEL_NONE, &format!("Finished in {duration} at ({})", format_date()));
}

fn print_liveness_end(printer: &MessagePrinter, liveness_start: Instant) {
    printer.print(
        CODE_CHECKING_TEMPORAL_END,
        LEVEL_NONE,
        &format!("Finished checking temporal properties in {} at {}", format_duration(liveness_start.elapsed().as_millis()), format_date()),
    );
}

fn reject_literals(modules: &'static HashMap<&'static str, Module<'static>>) -> CheckResult<()> {
    let mut stack: Vec<&'static Expression<'static>> = vec![];
    for module in modules.values() {
        for definition in &module.definitions {
            for_each_definition_expression(definition, &mut |expression| stack.push(expression));
        }
        stack.extend(module.assumptions.iter().map(|assumption| &assumption.expression));
        for theorem in &module.theorems {
            if let Statement::Expression(statement) = &theorem.statement {
                stack.push(statement);
            }
        }
        for instance in &module.instances {
            stack.extend(instance.substitutions.iter().map(|substitution| &substitution.expression));
        }
    }
    while let Some(expression) = stack.pop() {
        match &expression.kind {
            ExpressionKind::Decimal { .. } => return Err(unsupported("TLC's startup errors for decimals and numbers past 2^31 - 1")),
            ExpressionKind::Number { value, .. } if *value > i32::MAX as f64 => {
                return Err(unsupported("TLC's startup errors for decimals and numbers past 2^31 - 1"))
            }
            _ => for_each_child(expression, &mut |child| stack.push(child)),
        }
    }
    Ok(())
}

#[derive(Clone, Copy, PartialEq)]
enum RootName {
    Definition(usize),
    Constant(usize),
    Theorem,
    Unknown,
}

fn get_definition_arity(definition: &Definition) -> usize {
    match definition {
        Definition::Operator(operator) => operator.params.len(),
        Definition::Function(_) => 0,
    }
}

fn get_standard_arity(modules: &'static HashMap<&'static str, Module<'static>>, module: &'static str, name: &str) -> Option<usize> {
    let mut visited = vec![];
    let mut pending = vec![module];
    while let Some(current) = pending.pop() {
        if visited.contains(&current) {
            continue;
        }
        let Some(extended) = modules.get(current) else {
            continue;
        };
        visited.push(current);
        pending.extend(extended.extends.iter().copied());
        let instances = extended.instances.iter().filter(|instance| instance.name.is_none() && (current == module || !instance.is_local));
        pending.extend(instances.map(|instance| instance.module));
        if !STANDARD_MODULES.contains(&current) {
            continue;
        }
        if let Some(definition) = extended.definitions.iter().find(|definition| definition.get_name() == name) {
            return Some(get_definition_arity(definition));
        }
    }
    None
}

fn classify_root_name(compiler: &Compiler, modules: &'static HashMap<&'static str, Module<'static>>, root: &'static str, name: &str) -> RootName {
    match compiler.get_definition(0, name) {
        Some(DefinitionEntry::Operator(definition, ..)) => return RootName::Definition(definition.params.len()),
        Some(DefinitionEntry::Function(..)) => return RootName::Definition(0),
        Some(DefinitionEntry::Instance(_)) => return RootName::Unknown,
        None => {}
    }
    let declared = collect_extended(modules, root).into_iter().flat_map(|extended| modules[extended].constants.iter()).find(|constant| constant.name == name);
    if let Some(constant) = declared {
        return RootName::Constant(constant.arity);
    }
    if let Some(arity) = get_standard_arity(modules, root, name) {
        return RootName::Definition(arity);
    }
    if matches!(name, "TRUE" | "FALSE" | "BOOLEAN" | "STRING") {
        return RootName::Definition(0);
    }
    if compiler.is_root_theorem(name) {
        return RootName::Theorem;
    }
    RootName::Unknown
}

fn get_single_failure(failures: Vec<String>) -> CheckResult<()> {
    match failures.len() {
        0 => Ok(()),
        1 => Err(config_error(failures.into_iter().next().unwrap_or_default())),
        _ => Err(unsupported("TLC's order of several configuration substitution errors")),
    }
}

fn validate_substitutions(
    compiler: &Compiler,
    modules: &'static HashMap<&'static str, Module<'static>>,
    root: &'static str,
    config: &config::ModelConfig,
) -> CheckResult<()> {
    let mut overrides: Vec<(&str, &str)> = vec![];
    for substitution in config.substitutions.iter().filter(|substitution| substitution.module.is_none()) {
        match overrides.iter_mut().find(|entry| entry.0 == substitution.name) {
            Some(entry) => entry.1 = &substitution.target,
            None => overrides.push((&substitution.name, &substitution.target)),
        }
    }
    let is_assigned = |name: &str| config.constants.iter().any(|constant| constant.module.is_none() && constant.name == name);
    let get_target_arity = |target: &str| match classify_root_name(compiler, modules, root, target) {
        RootName::Definition(arity) if !is_assigned(target) => Some(arity),
        _ => None,
    };
    let check_target = |name: &str, target: &str, arity: Option<usize>| -> CheckResult<Option<String>> {
        if overrides.iter().any(|entry| entry.0 == target) {
            return Ok(Some(format!(
                "In the configuration file, the identifier {target} appears\non the right-hand side of a <- after already appearing on the\nleft-hand side of one."
            )));
        }
        match classify_root_name(compiler, modules, root, target) {
            RootName::Theorem => {
                return Ok(Some(format!("The configuration file substitutes for {name} with the undefined identifier {target}.")))
            }
            RootName::Unknown => {
                if compiler.get_definition(0, target).is_some() {
                    return Err(unsupported("a configuration substitution by an instance"));
                }
                return Ok(Some(format!("The configuration file substitutes for {name} with the undefined identifier {target}.")));
            }
            RootName::Definition(_) | RootName::Constant(_) => {}
        }
        Ok(match (arity, get_target_arity(target)) {
            (Some(arity), Some(target_arity)) if arity != target_arity => {
                Some(format!("The configuration file substitutes for {name} with {target} of different number of arguments."))
            }
            _ => None,
        })
    };
    let mut constant_failures = vec![];
    let mut definition_failures = vec![];
    let mut missing = vec![];
    for (name, target) in &overrides {
        match classify_root_name(compiler, modules, root, name) {
            RootName::Constant(_) => constant_failures.extend(check_target(name, target, None)?),
            RootName::Definition(arity) => definition_failures.extend(check_target(name, target, Some(arity))?),
            RootName::Theorem | RootName::Unknown => {
                missing.push(format!("In the configuration file, the identifier {name} does not appear in the specification."))
            }
        }
    }
    get_single_failure(constant_failures)?;
    get_single_failure(definition_failures)?;
    get_single_failure(missing)?;
    for substitution in config.substitutions.iter().filter(|substitution| substitution.module.is_some()) {
        let module = substitution.module.as_deref().unwrap_or_default();
        let Some(scoped) = modules.get(module) else {
            return Err(unsupported("a configuration substitution in a module outside the specification"));
        };
        let lhs_arity = scoped
            .definitions
            .iter()
            .find(|definition| definition.get_name() == substitution.name)
            .map(get_definition_arity)
            .or_else(|| get_standard_arity(modules, scoped.name, &substitution.name));
        let is_reused = config.substitutions.iter().any(|other| other.module == substitution.module && other.name == substitution.target);
        let is_simple = lhs_arity == Some(0) && get_target_arity(&substitution.target) == Some(0) && !is_reused;
        if !is_simple {
            return Err(unsupported("TLC's checks of a module-scoped configuration substitution"));
        }
    }
    let mut arity_failures = vec![];
    for (name, target) in &overrides {
        if let (RootName::Constant(arity), Some(target_arity)) = (classify_root_name(compiler, modules, root, name), get_target_arity(target)) {
            if arity != target_arity {
                arity_failures.push(format!("The configuration file substitutes for {name} with {target} of different number of arguments."));
            }
        }
    }
    get_single_failure(arity_failures)
}

struct StartupScope<'s> {
    config: &'s config::ModelConfig,
    config_values: &'s HashMap<&'s str, Value>,
    extended: &'s [&'static str],
    instantiated: &'s [&'static str],
    printing: &'s [DefinitionId],
}

fn get_startup_value(evaluator: &Evaluator, startup: &StartupScope, id: DefinitionId, name: &str) -> CheckResult<Option<Value>> {
    if let Some(value) = startup.config_values.get(name) {
        return Ok(Some(value.clone()));
    }
    let definition = &evaluator.definitions[id];
    let is_startup_definition = definition.level == Level::Constant
        && definition.arities.is_empty()
        && startup.extended.contains(&definition.module)
        && !startup.instantiated.contains(&definition.module)
        && !matches!(definition.body.kind, NodeKind::Literal(_))
        && !startup.config.substitutions.iter().any(|substitution| substitution.name == name);
    if !is_startup_definition {
        return Ok(None);
    }
    if !startup.printing.contains(&id) {
        evaluator.evaluate_at_startup(id)?;
    }
    Ok(definition.constant.get().cloned())
}

fn get_config_operator(compiler: &mut Compiler, kind: &str, name: &str) -> CheckResult<DefinitionId> {
    let id = compiler.get_root_operator(name)?;
    if compiler.get_definition_slot(id).2 > 0 {
        return Err(config_error(if kind == "name" || kind == "property" {
            format!("TLC requires {name} not to take any argument.")
        } else {
            format!("TLC requires {kind} not to take any argument, but one was given: {name}")
        }));
    }
    Ok(id)
}

fn print_error(printer: &MessagePrinter, message: &str) {
    let code = match get_coded_message(message) {
        Some(coded) if !coded.2 => coded.0,
        _ => CODE_GENERAL,
    };
    printer.print(code, LEVEL_ERROR, &format_inner_message(code, message, printer.is_tool));
}

type CompiledAssumption = (&'static Node, &'static Expression<'static>, &'static str);

fn compile_assumptions(
    compiler: &mut Compiler,
    modules: &'static HashMap<&'static str, Module<'static>>,
    root: &'static str,
) -> Vec<CompiledAssumption> {
    let mut assumptions = vec![];
    let mut visited = vec![root];
    let mut pending: Vec<(&'static str, usize)> = vec![(root, 0)];
    while let Some((name, next)) = pending.pop() {
        let module = &modules[name];
        if let Some(extended) = module.extends.get(next) {
            pending.push((name, next + 1));
            if !visited.contains(extended) && !STANDARD_MODULES.contains(extended) && modules.contains_key(extended) {
                visited.push(extended);
                pending.push((extended, 0));
            }
            continue;
        }
        for assumption in module.assumptions.iter().filter(|assumption| !assumption.is_axiom) {
            assumptions.push((compiler.compile_root(&assumption.expression, 0), &assumption.expression, name));
        }
    }
    assumptions
}

enum NextRelation {
    Definition(DefinitionId),
    Expression(&'static Node, &'static str, bool),
}

enum InitPredicate {
    Definition(&'static Node),
    Conjuncts(Vec<&'static Node>),
}

struct Specification {
    init: Option<InitPredicate>,
    next: Option<NextRelation>,
    temporals: Vec<(&'static Node, Env)>,
    is_property_fairness: bool,
    constant_conjuncts: Vec<SpecCheck>,
    subscript_warnings: Vec<(u32, String)>,
    definitions: Vec<DefinitionId>,
}

struct SubscriptArgument<'a> {
    node: &'static Node,
    scope: &'a [SubscriptArgument<'a>],
}

fn collect_subscript_variables(
    compiler: &Compiler,
    node: &'static Node,
    scope: &[SubscriptArgument],
    variables: &[&'static str],
    collected: &mut Vec<&'static str>,
) -> CheckResult<bool> {
    match &node.kind {
        NodeKind::Hoisted { node: inner, .. } | NodeKind::StateHoisted { node: inner, .. } => {
            collect_subscript_variables(compiler, inner, scope, variables, collected)
        }
        NodeKind::Literal(_) => Ok(false),
        NodeKind::Tuple(elements) => {
            for element in elements.iter() {
                if !collect_subscript_variables(compiler, element, scope, variables, collected)? {
                    return Ok(false);
                }
            }
            Ok(true)
        }
        NodeKind::Variable(slot) => {
            collected.push(variables[*slot]);
            Ok(true)
        }
        NodeKind::Local(index) => {
            let Some(argument) = scope.len().checked_sub(index + 1).map(|position| &scope[position]) else {
                return Err(unsupported("a subscript that reads a bound identifier"));
            };
            collect_subscript_variables(compiler, argument.node, argument.scope, variables, collected)
        }
        NodeKind::Definition(id) if compiler.get_definition_level(*id) == Level::Constant => {
            Err(unsupported("a subscript that reads a constant definition"))
        }
        NodeKind::Definition(id) => collect_subscript_variables(compiler, compiler.get_definition_slot(*id).0, &[], variables, collected),
        NodeKind::Call { callee: Callee::Definition(id), args, .. } => {
            let arguments: Vec<SubscriptArgument> = args.iter().map(|argument| SubscriptArgument { node: argument, scope }).collect();
            collect_subscript_variables(compiler, compiler.get_definition_slot(*id).0, &arguments, variables, collected)
        }
        NodeKind::Call { .. } | NodeKind::Let { .. } => Err(unsupported("TLC's subscript collector on this expression")),
        _ => Ok(true),
    }
}

fn get_subscript_warnings(compiler: &Compiler, subscript: &'static Node, variables: &[&'static str]) -> CheckResult<Vec<(u32, String)>> {
    let mut collected = vec![];
    if !collect_subscript_variables(compiler, subscript, &[], variables, &mut collected)? {
        return Ok(vec![(
            CODE_SUBSCRIPT_UNDETERMINED,
            "TLC could not determine if the subscript of the next-state relation contains\nall state variables. Proceed with fingers crossed.".to_string(),
        )]);
    }
    Ok(variables
        .iter()
        .filter(|name| !collected.contains(name))
        .map(|name| {
            (
                CODE_SUBSCRIPT_MISSING_VARIABLE,
                format!("The subscript of the next-state relation specified by the specification\ndoes not seem to contain the state variable {name}"),
            )
        })
        .collect())
}

fn get_specification(
    compiler: &mut Compiler,
    config: &config::ModelConfig,
    variables: &[&'static str],
    ordered: &HashMap<&'static str, OrderedModule>,
) -> CheckResult<Specification> {
    if let Some(specification) = &config.specification {
        if config.init.is_some() || config.next.is_some() {
            return Err(unsupported("SPECIFICATION together with INIT or NEXT"));
        }
        let Ok(id) = compiler.get_root_operator(specification) else {
            return Err(unsupported("a SPECIFICATION that is not an operator"));
        };
        if compiler.get_definition_slot(id).2 > 0 {
            return Err(config_error(format!("TLC requires {specification} not to take any argument.")));
        }
        let (body, module, _) = compiler.get_definition_slot(id);
        let tag = match config.properties.as_slice() {
            [property] => compiler.get_operator(0, property),
            _ => None,
        };
        let mut conjuncts = vec![];
        expand_conjuncts(compiler, body, module, tag, false, false, &mut conjuncts);
        let mut init = vec![];
        let mut next = None;
        let mut temporals = vec![];
        let mut subscript_warnings = vec![];
        let mut is_untagged_found = false;
        let mut constant_conjuncts = vec![];
        for SpecConjunct { node: conjunct, module: conjunct_module, is_tagged, is_substituted } in conjuncts {
            if let NodeKind::Always(inner) = &conjunct.kind {
                if let NodeKind::Action { is_angle: false, action, subscript } = &inner.kind {
                    subscript_warnings.extend(get_subscript_warnings(compiler, subscript, variables)?);
                    if next.is_some() {
                        return Err(unsupported("more than one [][Next]_v"));
                    }
                    next = Some(NextRelation::Expression(action, conjunct_module, is_substituted));
                    continue;
                }
            }
            if let NodeKind::Always(inner) = &conjunct.kind {
                if inner.level < Level::Action {
                    return Err(tlc_error("TLC cannot handle the temporal formula"));
                }
            }
            if matches!(conjunct.kind, NodeKind::Temporal) {
                if constant_conjuncts.is_empty() {
                    return Err(create_temporal_quantifier_error());
                }
                constant_conjuncts.push(SpecCheck::TemporalQuantifier);
                continue;
            }
            match conjunct.level {
                Level::Temporal => {
                    is_untagged_found |= !is_tagged;
                    temporals.push((conjunct, None));
                }
                Level::Action => return Err(tlc_error("TLC's error for an action-level conjunct of the spec")),
                Level::Constant => match get_identifier_text(ordered, conjunct, conjunct_module) {
                    Some(identifier) => constant_conjuncts.push(SpecCheck::Constant(identifier, conjunct)),
                    None if matches!(conjunct.kind, NodeKind::Definition(_)) => {
                        return Err(unsupported("a constant spec conjunct that is not a plain identifier"))
                    }
                    None => init.push(conjunct),
                },
                Level::State => init.push(conjunct),
            }
        }
        return Ok(Specification {
            init: (!init.is_empty()).then_some(InitPredicate::Conjuncts(init)),
            next: Some(next.ok_or_else(|| unsupported("a spec without a next-state relation"))?),
            is_property_fairness: !temporals.is_empty() && !is_untagged_found,
            constant_conjuncts,
            temporals,
            subscript_warnings,
            definitions: vec![id],
        });
    }
    let mut definitions = vec![];
    let init = match &config.init {
        Some(name) => {
            let id = get_config_operator(compiler, "initial predicate", name)?;
            definitions.push(id);
            let (body, _, _) = compiler.get_definition_slot(id);
            let node = Node { kind: NodeKind::Definition(id), level: compiler.get_definition_level(id), location: body.location, module: body.module };
            Some(InitPredicate::Definition(Box::leak(Box::new(node))))
        }
        None => None,
    };
    let next = match &config.next {
        Some(name) => {
            let id = get_config_operator(compiler, "next state action", name)?;
            definitions.push(id);
            Some(NextRelation::Definition(id))
        }
        None => None,
    };
    Ok(Specification { init, next, temporals: vec![], is_property_fairness: false, constant_conjuncts: vec![], subscript_warnings: vec![], definitions })
}

struct SpecConjunct {
    node: &'static Node,
    module: &'static str,
    is_tagged: bool,
    is_substituted: bool,
}

fn expand_conjuncts(
    compiler: &Compiler,
    node: &'static Node,
    module: &'static str,
    tag: Option<DefinitionId>,
    is_tagged: bool,
    is_substituted: bool,
    conjuncts: &mut Vec<SpecConjunct>,
) {
    match &node.kind {
        NodeKind::StateHoisted { node: inner, .. } => expand_conjuncts(compiler, inner, module, tag, is_tagged, is_substituted, conjuncts),
        NodeKind::Junction { is_and: true, operands, .. } => {
            for operand in operands.iter() {
                expand_conjuncts(compiler, operand, module, tag, is_tagged, is_substituted, conjuncts);
            }
        }
        NodeKind::Definition(id) if node.level != Level::Constant && !compiler.is_function_definition(*id) => {
            let (body, definition_module, _) = compiler.get_definition_slot(*id);
            let is_substituted = is_substituted || compiler.is_substituted_definition(*id);
            if node.level == Level::State {
                conjuncts.push(SpecConjunct { node: body, module: definition_module, is_tagged, is_substituted });
                return;
            }
            expand_conjuncts(compiler, body, definition_module, tag, is_tagged || tag == Some(*id), is_substituted, conjuncts);
        }
        _ => conjuncts.push(SpecConjunct { node, module, is_tagged, is_substituted }),
    }
}
