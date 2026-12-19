use crate::ast::Point;

use super::compile::Node;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CheckErrorKind {
    Unsupported,
    Tlc,
    Evaluation,
    Feature,
    Config,
    Stopped,
}

#[derive(Clone, Copy)]
pub enum Frame {
    Node(&'static Node),
    Prefix(&'static Node, Point),
    ValueMethod,
}

#[derive(Clone, Default)]
pub struct Frames(pub Vec<Frame>);

impl std::fmt::Debug for Frames {
    fn fmt(&self, formatter: &mut std::fmt::Formatter) -> std::fmt::Result {
        write!(formatter, "{} frames", self.0.len())
    }
}

#[derive(Debug, Clone)]
pub struct CheckFailure {
    pub kind: CheckErrorKind,
    pub message: String,
    pub frames: Frames,
    pub is_eval_exception: bool,
}

impl CheckFailure {
    pub fn is_evaluation(&self) -> bool {
        matches!(self.kind, CheckErrorKind::Tlc | CheckErrorKind::Evaluation)
    }
}

pub type CheckError = Box<CheckFailure>;

pub type CheckResult<T> = Result<T, CheckError>;

pub fn unsupported(message: &str) -> CheckError {
    Box::new(CheckFailure { kind: CheckErrorKind::Unsupported, message: format!("tla-native has no port of {message}"), frames: Frames::default(), is_eval_exception: false })
}

pub fn tlc_error(message: &str) -> CheckError {
    Box::new(CheckFailure { kind: CheckErrorKind::Tlc, message: format!("tla-native has no port of {message}"), frames: Frames::default(), is_eval_exception: false })
}

pub fn feature_error(message: String) -> CheckError {
    Box::new(CheckFailure { kind: CheckErrorKind::Feature, message, frames: Frames::default(), is_eval_exception: false })
}

pub fn config_error(message: String) -> CheckError {
    Box::new(CheckFailure { kind: CheckErrorKind::Config, message, frames: Frames::default(), is_eval_exception: false })
}

pub fn evaluation_error(message: String) -> CheckError {
    Box::new(CheckFailure { kind: CheckErrorKind::Evaluation, message, frames: Frames::default(), is_eval_exception: false })
}

pub fn stopped() -> CheckError {
    Box::new(CheckFailure { kind: CheckErrorKind::Stopped, message: String::new(), frames: Frames::default(), is_eval_exception: false })
}

pub fn eval_exception(message: String) -> CheckError {
    Box::new(CheckFailure { kind: CheckErrorKind::Evaluation, message, frames: Frames::default(), is_eval_exception: true })
}

pub fn value_error(message: String) -> CheckError {
    Box::new(CheckFailure { kind: CheckErrorKind::Evaluation, message, frames: Frames(vec![Frame::ValueMethod]), is_eval_exception: false })
}
