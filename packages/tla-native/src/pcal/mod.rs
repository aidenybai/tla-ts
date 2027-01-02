mod ast;
mod parse;
mod tokenize;
mod translate;
mod unicode;
mod validate;

pub use parse::{create_pcal_session, PcalSession};
pub use validate::{validate_pcal_module, PcalValidationResult};

use ast::PcalBase;

#[derive(Debug, Clone)]
pub(crate) struct PcalError {
    pub message: String,
    pub node: Option<PcalBase>,
}

#[derive(Debug, Clone)]
pub struct PcalRuntimeError {
    pub message: String,
}

#[derive(Debug, Clone)]
pub struct PcalBugError {
    pub message: String,
}

#[derive(Debug, Clone)]
pub(crate) enum PcalException {
    Error(PcalError),
    Runtime(PcalRuntimeError),
    Bug(PcalBugError),
}

#[derive(Debug, Clone)]
pub enum PcalFatalError {
    Runtime(PcalRuntimeError),
    Bug(PcalBugError),
}

impl PcalFatalError {
    pub fn get_message(&self) -> &str {
        match self {
            PcalFatalError::Runtime(error) => &error.message,
            PcalFatalError::Bug(error) => &error.message,
        }
    }
}

pub(crate) type PcalResult<T> = Result<T, PcalException>;

pub(crate) fn create_pcal_error(message: impl Into<String>) -> PcalException {
    PcalException::Error(PcalError { message: message.into(), node: None })
}

pub(crate) fn create_pcal_node_error(message: impl Into<String>, node: &PcalBase) -> PcalException {
    PcalException::Error(PcalError { message: message.into(), node: Some(node.clone()) })
}

pub(crate) fn create_pcal_runtime_error(message: impl Into<String>) -> PcalException {
    PcalException::Runtime(PcalRuntimeError { message: message.into() })
}

pub(crate) fn create_pcal_bug_error(message: &str) -> PcalException {
    PcalException::Bug(PcalBugError {
        message: format!(
            "You have discovered a bug in pcal.trans.\nSend the following information and the\ninput file to the current maintainer(s).\n\n -- {message}."
        ),
    })
}
