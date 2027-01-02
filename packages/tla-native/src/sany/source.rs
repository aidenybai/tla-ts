use crate::ast::{Expression, Range, SanyLocation};
use crate::lexer::{Token, TokenKind};

pub struct SourceFile<'file, 'src> {
    pub name: &'src str,
    pub source: &'src str,
    pub tokens: &'file [Token<'src>],
    range_tokens: &'file [Token<'src>],
    line_offsets: Vec<usize>,
}

impl<'file, 'src> SourceFile<'file, 'src> {
    pub fn new(name: &'src str, source: &'src str, tokens: &'file [Token<'src>]) -> Self {
        let bytes = source.as_bytes();
        let mut line_offsets = vec![0, 0];
        for index in 0..bytes.len() {
            let is_break = bytes[index] == b'\n'
                || (bytes[index] == b'\r' && bytes.get(index + 1) != Some(&b'\n'));
            if is_break {
                line_offsets.push(index + 1);
            }
        }
        let range_tokens = tokens;
        let tokens = match tokens.last() {
            Some(last) if last.kind == TokenKind::End => &tokens[..tokens.len() - 1],
            _ => tokens,
        };
        SourceFile { name, source, tokens, range_tokens, line_offsets }
    }

    pub fn get_token(&self, index: isize) -> Option<Token<'src>> {
        usize::try_from(index).ok().and_then(|index| self.tokens.get(index).copied())
    }

    pub fn token(&self, index: isize) -> Token<'src> {
        self.get_token(index).unwrap_or_else(|| panic!("no token at index {index}"))
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct TokenSpan {
    pub start: isize,
    pub end: isize,
}

fn get_closer(opener: &str) -> Option<&'static str> {
    match opener {
        "(" => Some(")"),
        "[" => Some("]"),
        "{" => Some("}"),
        "<<" => Some(">>"),
        _ => None,
    }
}

pub fn is_token(file: &SourceFile<'_, '_>, index: isize, text: &str) -> bool {
    file.get_token(index)
        .is_some_and(|token| token.text == text && token.kind != TokenKind::String)
}

fn count_tokens_before(file: &SourceFile<'_, '_>, line: u32, column: u32, is_at_counted: bool) -> isize {
    let mut low = 0;
    let mut high = file.tokens.len();
    while low < high {
        let middle = (low + high) / 2;
        let token = file.tokens[middle];
        let is_before = token.line < line
            || (token.line == line
                && if is_at_counted { token.column <= column } else { token.column < column });
        if is_before {
            low = middle + 1;
        } else {
            high = middle;
        }
    }
    low as isize
}

pub fn get_token_index(file: &SourceFile<'_, '_>, line: u32, column: u32) -> isize {
    count_tokens_before(file, line, column, false).min(file.tokens.len() as isize - 1)
}

fn get_end_token_index(file: &SourceFile<'_, '_>, line: u32, column: u32) -> isize {
    (count_tokens_before(file, line, column, true) - 1).max(0)
}

pub fn get_matching_index(file: &SourceFile<'_, '_>, open_index: isize) -> isize {
    let opener = file.token(open_index).text;
    let Some(closer) = get_closer(opener) else {
        return open_index;
    };
    let mut depth = 0;
    for index in open_index..file.tokens.len() as isize {
        if is_token(file, index, opener) {
            depth += 1;
        } else if is_token(file, index, closer) {
            depth -= 1;
            if depth == 0 {
                return index;
            }
        }
    }
    open_index
}

pub fn get_range_span(file: &SourceFile<'_, '_>, range: Range) -> TokenSpan {
    let start = file.range_tokens[range.start as usize];
    let end = file.range_tokens[range.end as usize];
    TokenSpan {
        start: get_token_index(file, start.line, start.column),
        end: get_end_token_index(file, end.line, end.end_column),
    }
}

pub fn get_expression_span(file: &SourceFile<'_, '_>, expression: &Expression<'_>) -> TokenSpan {
    let location = expression.location;
    if let Some(range) = location.range {
        return get_range_span(file, range);
    }
    let start = get_token_index(file, location.line, location.column);
    TokenSpan { start, end: get_matching_index(file, start) }
}

pub fn get_parenthesized_span(file: &SourceFile<'_, '_>, span: TokenSpan) -> TokenSpan {
    let start = span.start - 1;
    let end = span.end + 1;
    if is_token(file, start, "(") && is_token(file, end, ")") && get_matching_index(file, start) == end {
        return get_parenthesized_span(file, TokenSpan { start, end });
    }
    span
}

pub fn get_argument_span(file: &SourceFile<'_, '_>, span: TokenSpan) -> TokenSpan {
    let start = span.start - 1;
    let end = span.end + 1;
    let is_parenthesized = is_token(file, start, "(")
        && get_matching_index(file, start) == end
        && (is_token(file, start - 1, "(") || is_token(file, start - 1, ","));
    if is_parenthesized {
        get_argument_span(file, TokenSpan { start, end })
    } else {
        span
    }
}

pub fn get_span_location<'src>(file: &SourceFile<'_, 'src>, span: TokenSpan) -> SanyLocation<'src> {
    let start = file.token(span.start);
    let end = file.token(span.end);
    SanyLocation {
        file: file.name,
        begin_line: start.line,
        begin_column: start.column,
        end_line: end.line,
        end_column: end.end_column,
    }
}

pub fn get_token_location<'src>(file: &SourceFile<'_, 'src>, index: isize) -> SanyLocation<'src> {
    get_span_location(file, TokenSpan { start: index, end: index })
}

fn get_offset(file: &SourceFile<'_, '_>, line: u32, column: u32) -> usize {
    let mut width = 0;
    let mut offset = file.line_offsets.get(line as usize).copied().unwrap_or(file.source.len());
    while offset < file.source.len() {
        let character = file.source[offset..].chars().next().unwrap_or('\0');
        width = if character == '\t' { width + 8 - (width % 8) } else { width + 1 };
        if width >= column {
            return offset;
        }
        offset += character.len_utf8();
    }
    offset
}

pub fn get_token_source<'src>(file: &SourceFile<'_, 'src>, index: isize) -> &'src str {
    let token = file.token(index);
    let start = get_offset(file, token.line, token.column);
    let end = get_offset(file, token.line, token.end_column);
    let end = end + file.source[end..].chars().next().map_or(1, char::len_utf8);
    &file.source[start..end.min(file.source.len())]
}

pub fn get_pre_comments(file: &SourceFile<'_, '_>, index: isize) -> Vec<String> {
    let previous = file.get_token(index - 1);
    let token = file.token(index);
    let start = previous.map_or(0, |previous| {
        let offset = get_offset(file, previous.line, previous.end_column);
        offset + file.source[offset..].chars().next().map_or(1, char::len_utf8)
    });
    let end = get_offset(file, token.line, token.column);
    let gap = if start <= end { &file.source[start.min(file.source.len())..end] } else { "" };
    let bytes = gap.as_bytes();
    let starts_with = |offset: usize, marker: &[u8]| bytes[offset..].starts_with(marker);
    let mut comments = vec![];
    let mut offset = 0;
    while offset < bytes.len() {
        if starts_with(offset, b"\\*") {
            let end = gap[offset..].find('\n').map_or(bytes.len(), |line_end| offset + line_end + 1);
            comments.push(gap[offset..end].to_string());
            offset = end;
        } else if starts_with(offset, b"(*") {
            let mut depth = 1;
            let mut segment_start = offset;
            let mut end = offset + 2;
            while depth > 0 && end < bytes.len() {
                let is_open = starts_with(end, b"(*");
                let is_close = starts_with(end, b"*)");
                if is_open || is_close {
                    depth += if is_open { 1 } else { -1 };
                    end += 2;
                    comments.push(gap[segment_start..end].to_string());
                    segment_start = end;
                } else {
                    end += 1;
                }
            }
            if segment_start < end {
                comments.push(String::from_utf8_lossy(&bytes[segment_start..end]).into_owned());
            }
            offset = end;
        } else {
            offset += 1;
        }
    }
    comments
}

pub fn find_name_tokens(file: &SourceFile<'_, '_>, start: isize, end: isize, names: &[&str]) -> Vec<isize> {
    let mut found = vec![];
    let mut index = start;
    while index < end && found.len() < names.len() {
        if let Some(token) = file.get_token(index) {
            if token.kind == TokenKind::Identifier && token.text == names[found.len()] {
                found.push(index);
            }
        }
        index += 1;
    }
    found
}

pub fn find_token(file: &SourceFile<'_, '_>, start: isize, end: isize, text: &str) -> isize {
    for index in start..=end {
        if is_token(file, index, text) {
            return index;
        }
    }
    -1
}

pub fn get_range_start(file: &SourceFile<'_, '_>, range: Range) -> (u32, u32) {
    let token = file.range_tokens[range.start as usize];
    (token.line, token.column)
}
