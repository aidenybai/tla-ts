#[derive(Debug, Clone)]
pub struct SyntaxFailure {
    pub reason: String,
    pub line: u32,
    pub column: u32,
    pub is_end: bool,
}

#[derive(Debug, Clone)]
pub enum ParseError {
    Syntax {
        message: String,
        failure: Option<SyntaxFailure>,
    },
    Unsupported {
        message: String,
    },
}

pub type ParseResult<T> = Result<T, ParseError>;
