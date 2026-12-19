use std::cell::Cell;
use std::rc::Rc;

use super::errors::{stopped, unsupported, CheckError, CheckErrorKind, CheckResult, Frame};
use super::eval::{EvalState, StateRef};
use super::messages::{
    format_inner_message, format_nested_message, get_coded_message, get_unexpected_exception, MessagePrinter, CODE_COMPUTING_INIT_PROGRESS, CODE_GENERAL,
    CODE_INITIAL_STATE, LEVEL_ERROR, LEVEL_NONE,
};
use super::successors::{is_complete, Partial, Run, Runner};
use super::value::Value;
use super::{Checker, DefinitionId, LiveStep, StateLookup, TraceSuccessor, OUT_DEGREE_BUCKETS};

const CODE_NESTED_EXPRESSION: u32 = 2103;
const CODE_INVARIANT_EVALUATION_FAILED: u32 = 2111;
const CODE_ACTION_PROPERTY_EVALUATION_FAILED: u32 = 2113;
const CODE_ASSERT: u32 = 2132;
const EXIT_ASSERT_VIOLATION: u8 = 14;
const EXIT_SPEC_EVALUATION_FAILURE: u8 = 75;
const EXIT_SAFETY_EVALUATION_FAILURE: u8 = 76;
const EXIT_LIVENESS_VIOLATION: u8 = 13;
const EXIT_ERROR: u8 = 255;

pub(super) enum FailedCheck {
    Next,
    Constraint,
    Invariant(String),
    ActionProperty(String),
}

pub(super) struct NextFailure {
    pub error: CheckError,
    pub index: usize,
    pub successor: Option<(Rc<[Value]>, u32)>,
    pub check: FailedCheck,
    pub seen: Option<u64>,
    pub out_degree: usize,
    pub live: Option<LiveStep>,
}

struct Replayed {
    fingerprints: Vec<u64>,
    enqueued: u64,
}

pub(super) fn get_eval_exception_code(error: &CheckError) -> Option<u32> {
    get_coded_message(&error.message).filter(|coded| coded.2 || error.is_eval_exception).map(|coded| coded.0)
}

fn is_traced(error: &CheckError) -> bool {
    error.kind == CheckErrorKind::Evaluation && !error.frames.0.iter().any(|frame| matches!(frame, Frame::ValueMethod))
}

fn get_replay_exit_code(error: &CheckError) -> u8 {
    match get_eval_exception_code(error) {
        Some(CODE_ASSERT) => EXIT_ASSERT_VIOLATION,
        Some(_) => EXIT_ERROR,
        None => EXIT_SPEC_EVALUATION_FAILURE,
    }
}

impl Checker<'_> {
    fn check_traceable(&self) -> CheckResult<()> {
        if !self.evaluator.is_side_effect_free() || self.is_replay_printing || self.is_fingerprint_keyed {
            return Err(unsupported("TLC's replay of an evaluation error in a spec with side effects, SYMMETRY or VIEW"));
        }
        if self.evaluator.definitions.iter().any(|definition| definition.is_substituted) {
            return Err(unsupported("TLC's call stack through the substitutions of an INSTANCE"));
        }
        Ok(())
    }

    fn trace<T>(&self, replay: impl FnOnce() -> T) -> CheckResult<T> {
        self.check_traceable()?;
        self.evaluator.is_tracing.set(true);
        self.evaluator.is_untraced.set(false);
        let result = replay();
        self.evaluator.is_tracing.set(false);
        Ok(result)
    }

    fn untrace(&self, error: CheckError) -> CheckError {
        self.evaluator.is_untraced.set(true);
        error
    }

    fn is_reproduced(&self, replayed: &Option<CheckError>, error: &CheckError) -> bool {
        matches!(replayed, Some(replayed) if replayed.message == error.message && is_traced(replayed))
    }

    fn print_call_stack(&self, printer: &MessagePrinter, replayed: &CheckError) -> CheckResult<()> {
        let frames = self.evaluator.format_frames(&replayed.frames.0)?;
        printer.print(CODE_NESTED_EXPRESSION, LEVEL_ERROR, &format!("The error occurred when TLC was evaluating the nested\nexpressions at the following positions:\n{frames}"));
        Ok(())
    }

    pub(super) fn report_init_failure(&self, printer: &MessagePrinter, runner: &'static Runner, error: CheckError, failed: Option<Partial>) -> CheckResult<u8> {
        if error.kind != CheckErrorKind::Evaluation {
            return Err(error);
        }
        let generated = Cell::new(0u64);
        let replayed = self.trace(|| {
            let mut partial: Partial = vec![None; self.evaluator.variables.len()];
            let run = Run { is_init: true, is_enabled: false, current: None };
            match self.evaluator.run(runner, &run, &None, &mut partial, &mut |state| {
                let count = generated.get();
                generated.set(count + 1);
                self.replay_initial_state(state, count)
            }) {
                Err(error) if error.kind != CheckErrorKind::Stopped => Some(error),
                _ => None,
            }
        })?;
        if self.evaluator.is_untraced.get() || !self.is_reproduced(&replayed, &error) || generated.get() != self.generated {
            return Err(unsupported("TLC's call stack for this evaluation error"));
        }
        let text = format_nested_message(&error.message, printer.is_tool);
        match failed {
            Some(values) if get_eval_exception_code(&error).is_none() => {
                let state = self.format_illegal_state(&values)?;
                printer.print(CODE_INITIAL_STATE, LEVEL_ERROR, &format!("{text}\nWhile working on the initial state:\n{state}"));
            }
            _ => printer.print(CODE_GENERAL, LEVEL_ERROR, &text),
        }
        for count in 2..generated.get() {
            if count.is_power_of_two() {
                printer.print(CODE_COMPUTING_INIT_PROGRESS, LEVEL_NONE, &format!("Computed {count} initial states..."));
            }
        }
        if let Some(replayed) = &replayed {
            self.print_call_stack(printer, replayed)?;
        }
        Ok(EXIT_SPEC_EVALUATION_FAILURE)
    }

    fn replay_initial_state(&self, state: &mut Partial, count: u64) -> CheckResult<()> {
        if count + 1 >= self.generated {
            if !is_complete(state) {
                self.evaluator.is_untraced.set(true);
                return Err(stopped());
            }
            let values = self.complete_state(state).map_err(|error| self.untrace(error))?;
            self.evaluator.begin_state();
            let eval_state = EvalState { current: StateRef::Full(&values), next: StateRef::Empty, is_primed: false };
            for (body, _typed) in &self.constraints {
                if !self.evaluator.is_valid(body, &None, &eval_state)? {
                    break;
                }
            }
            for check in self.invariants.iter().chain(&self.initial_predicates) {
                if !self.evaluator.is_valid(check.node, &check.env, &eval_state)? {
                    return Err(self.untrace(stopped()));
                }
            }
        }
        Ok(())
    }

    pub(super) fn print_next_failure(&self, printer: &MessagePrinter, failure: &NextFailure, alias: Option<DefinitionId>) -> CheckResult<()> {
        let error = &failure.error;
        if error.kind != CheckErrorKind::Evaluation {
            return Err(error.clone());
        }
        self.check_traceable()?;
        let text = format_nested_message(&error.message, printer.is_tool);
        match &failure.check {
            FailedCheck::Invariant(name) => printer.print(CODE_INVARIANT_EVALUATION_FAILED, LEVEL_ERROR, &format!("Evaluating invariant {name} failed.\n{text}")),
            FailedCheck::ActionProperty(name) => printer.print(CODE_ACTION_PROPERTY_EVALUATION_FAILED, LEVEL_ERROR, &format!("Evaluating action property {name} failed.\n{text}")),
            FailedCheck::Next | FailedCheck::Constraint => match get_eval_exception_code(error) {
                Some(code) => printer.print(code, LEVEL_ERROR, &format_inner_message(code, &error.message, printer.is_tool)),
                None => printer.print(CODE_GENERAL, LEVEL_ERROR, &format!("{}{text}", get_unexpected_exception("java.lang.RuntimeException"))),
            },
        }
        let trace = self.get_trace(failure.index as u32);
        let successor = failure.successor.as_ref().map(|(values, action)| TraceSuccessor::Legal(values, *action));
        self.print_trace(printer, &trace, successor, alias)
    }

    pub(super) fn replay_next_failure(&mut self, printer: &MessagePrinter, failure: &NextFailure) -> CheckResult<(u8, Option<Vec<u64>>)> {
        let mut replayed = Replayed { fingerprints: failure.seen.into_iter().collect(), enqueued: 0 };
        let replay_error = self.trace(|| self.replay_next(failure.index, &mut replayed))?;
        // TLC's replay generates each action whole before it checks the successors, and finds the failed successor already seen.
        let is_replayed = match &replay_error {
            Some(replayed) if failure.successor.is_some() => is_traced(replayed),
            Some(_) => self.is_reproduced(&replay_error, &failure.error),
            None => matches!(failure.check, FailedCheck::Invariant(_) | FailedCheck::ActionProperty(_)),
        };
        if self.evaluator.is_untraced.get() || !is_replayed {
            return Err(unsupported("TLC's call stack for this evaluation error"));
        }
        let added = replayed.fingerprints.len() - failure.seen.into_iter().count();
        self.distinct += added as u64;
        self.queue_size += replayed.enqueued;
        match replay_error {
            Some(replay_error) => {
                self.print_call_stack(printer, &replay_error)?;
                Ok((get_replay_exit_code(&replay_error), None))
            }
            None => {
                let mut out_degrees = self.out_degrees.clone();
                out_degrees[failure.out_degree.min(OUT_DEGREE_BUCKETS - 1)] += 1;
                let exit_code = match failure.check {
                    FailedCheck::Invariant(_) => EXIT_SAFETY_EVALUATION_FAILURE,
                    _ => EXIT_LIVENESS_VIOLATION,
                };
                Ok((exit_code, Some(out_degrees)))
            }
        }
    }

    fn replay_next(&self, index: usize, replayed: &mut Replayed) -> Option<CheckError> {
        let current = self.states[index].values.clone();
        for (action_index, action) in self.actions.iter().enumerate() {
            let run = Run { is_init: false, is_enabled: false, current: Some(&current) };
            let current_epoch = self.evaluator.begin_state();
            let mut partial: Partial = vec![None; self.evaluator.variables.len()];
            let mut found: Vec<Partial> = vec![];
            let result = self.evaluator.run(self.runners[action_index], &run, &action.env, &mut partial, &mut |successor| {
                found.push(successor.clone());
                Ok(())
            });
            if let Err(error) = result {
                return Some(self.evaluator.add_frame(error, Frame::Node(action.node)));
            }
            for successor in found {
                if !is_complete(&successor) {
                    return None;
                }
                let values = match self.complete_state(&successor) {
                    Ok(values) => values,
                    Err(error) => return Some(self.untrace(error)),
                };
                if let Err(error) = self.replay_successor(&current, &values, current_epoch, replayed) {
                    return (error.kind != CheckErrorKind::Stopped).then_some(error);
                }
            }
        }
        None
    }

    fn replay_successor(&self, current: &Rc<[Value]>, values: &Rc<[Value]>, current_epoch: u64, replayed: &mut Replayed) -> CheckResult<()> {
        self.evaluator.begin_state();
        let eval_state = EvalState { current: StateRef::Full(values), next: StateRef::Empty, is_primed: false };
        let mut is_in_model = true;
        for (body, _typed) in &self.constraints {
            if !self.evaluator.is_valid(body, &None, &eval_state)? {
                is_in_model = false;
                break;
            }
        }
        if is_in_model {
            let next_epoch = self.evaluator.get_state_epoch();
            self.evaluator.resume_state(current_epoch);
            let action_state = EvalState { current: StateRef::Full(current), next: StateRef::Full(values), is_primed: false };
            for body in &self.action_constraints {
                if !self.evaluator.is_valid(body, &None, &action_state)? {
                    is_in_model = false;
                    break;
                }
            }
            self.evaluator.resume_state(next_epoch);
        }
        let mut is_seen = false;
        if is_in_model {
            let fingerprint = self.get_state_fingerprint(values).map_err(|error| self.untrace(error))?;
            is_seen = replayed.fingerprints.contains(&fingerprint) || matches!(self.find_state(fingerprint), StateLookup::Existing(_));
            if !is_seen {
                replayed.fingerprints.push(fingerprint);
            }
        }
        if !is_seen {
            for invariant in &self.invariants {
                if !self.evaluator.is_valid(invariant.node, &invariant.env, &eval_state)? {
                    return Err(stopped());
                }
            }
        }
        self.evaluator.resume_state(current_epoch);
        let action_state = EvalState { current: StateRef::Full(current), next: StateRef::Full(values), is_primed: false };
        for property in &self.action_properties {
            if !self.evaluator.is_valid(property.node, &property.env, &action_state)? {
                return Err(stopped());
            }
        }
        if is_in_model && !is_seen {
            replayed.enqueued += 1;
        }
        Ok(())
    }
}
