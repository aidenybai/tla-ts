use std::borrow::Cow;

use crate::ast::{BoundPattern, DefEntryError, Expression, ExpressionKind, Junction, SanyLocation};
use crate::lexer::TokenKind;
use crate::sany::source::{
    get_expression_span, get_matching_index, get_parenthesized_span, get_span_location,
    get_token_source, is_token, SourceFile, TokenSpan,
};

struct DefEntryParts<'src> {
    has_childless_first_child: Option<bool>,
    last: SanyLocation<'src>,
    last_kind: Option<Cow<'static, str>>,
}

const DEF_ENTRY_MESSAGE: &str = "DEF clause entry should describe a defined operator.";

fn get_syntax_kind_name(kind: &ExpressionKind<'_>) -> Option<&'static str> {
    Some(match kind {
        ExpressionKind::Identifier { .. } | ExpressionKind::Subexpression { .. } => "N_GeneralId",
        ExpressionKind::Number { .. } => "N_Number",
        ExpressionKind::Decimal { .. } => "N_Real",
        ExpressionKind::SetEnumeration { .. } => "N_SetEnumerate",
        ExpressionKind::SetFilter { .. } => "N_SubsetOf",
        ExpressionKind::SetMap { .. } => "N_SetOfAll",
        ExpressionKind::Tuple { .. } => "N_Tuple",
        ExpressionKind::Product { .. } => "N_Times",
        ExpressionKind::FunctionApplication { .. } => "N_FcnAppl",
        ExpressionKind::FunctionConstruction { .. } => "N_FcnConst",
        ExpressionKind::FunctionSet { .. } => "N_SetOfFcns",
        ExpressionKind::Record { is_set: false, .. } => "N_RcdConstructor",
        ExpressionKind::Record { is_set: true, .. } => "N_SetOfRcds",
        ExpressionKind::FieldAccess { .. } => "N_RecordComponent",
        ExpressionKind::Except { .. } => "N_Except",
        ExpressionKind::Prime(_) => "N_PostfixExpr",
        ExpressionKind::Always(_)
        | ExpressionKind::Eventually(_)
        | ExpressionKind::Enabled(_)
        | ExpressionKind::Unchanged(_) => "N_PrefixExpr",
        ExpressionKind::Quantified { .. } => "N_BoundedQuant",
        ExpressionKind::UnboundedQuantifier { .. } => "N_UnboundedQuant",
        ExpressionKind::Choose { .. } => "N_UnBoundedOrBoundedChoose",
        ExpressionKind::If { .. } => "N_IfThenElse",
        ExpressionKind::Case { .. } => "N_Case",
        ExpressionKind::Let { .. } => "N_LetIn",
        ExpressionKind::Action { .. } => "N_ActionExpr",
        ExpressionKind::Fairness { .. } => "N_FairnessExpr",
        _ => return None,
    })
}

fn is_nested_first_child_kind(kind: &str) -> bool {
    matches!(
        kind,
        "N_GeneralId"
            | "N_OpApplication"
            | "N_PrefixExpr"
            | "N_InfixExpr"
            | "N_PostfixExpr"
            | "N_FcnAppl"
            | "N_RecordComponent"
    )
}

fn is_parenthesized(file: &SourceFile<'_, '_>, span: TokenSpan) -> bool {
    is_token(file, span.start, "(") && get_matching_index(file, span.start) == span.end
}

pub fn get_operand_span(file: &SourceFile<'_, '_>, expression: &Expression<'_>) -> TokenSpan {
    get_parenthesized_span(file, get_expression_span(file, expression))
}

fn get_application_kind(
    file: &SourceFile<'_, '_>,
    args: &[Expression<'_>],
    span: TokenSpan,
) -> &'static str {
    if get_operand_span(file, &args[0]).start == span.start {
        return if args.len() == 2 { "N_InfixExpr" } else { "N_PostfixExpr" };
    }
    if file.token(span.start).kind == TokenKind::Identifier {
        "N_OpApplication"
    } else {
        "N_PrefixExpr"
    }
}

fn get_syntax_kind(
    file: &SourceFile<'_, '_>,
    expression: &Expression<'_>,
    span: TokenSpan,
) -> Option<Cow<'static, str>> {
    if is_parenthesized(file, span) {
        return Some(Cow::Borrowed("N_ParenExpr"));
    }
    match &expression.kind {
        ExpressionKind::String { .. } => Some(Cow::Owned(get_token_source(file, span.start).to_string())),
        ExpressionKind::Apply { args, .. } => {
            Some(Cow::Borrowed(get_application_kind(file, args, span)))
        }
        ExpressionKind::Junction { junction, is_bulleted, .. } => Some(Cow::Borrowed(
            match (is_bulleted, junction) {
                (false, _) => "N_InfixExpr",
                (true, Junction::And) => "N_ConjList",
                (true, Junction::Or) => "N_DisjList",
            },
        )),
        kind => get_syntax_kind_name(kind).map(Cow::Borrowed),
    }
}

fn has_childless_first_child(
    file: &SourceFile<'_, '_>,
    expression: &Expression<'_>,
    span: TokenSpan,
) -> Option<bool> {
    if matches!(expression.kind, ExpressionKind::String { .. }) && !is_parenthesized(file, span) {
        return Some(false);
    }
    if let ExpressionKind::Identifier { name, .. } = &expression.kind {
        if !name.contains('!') {
            return Some(true);
        }
    }
    match get_syntax_kind(file, expression, span) {
        Some(kind) if !is_nested_first_child_kind(&kind) => Some(true),
        _ => None,
    }
}

fn get_location<'src>(file: &SourceFile<'_, 'src>, start: isize, end: isize) -> SanyLocation<'src> {
    get_span_location(file, TokenSpan { start, end })
}

fn get_part<'src>(
    file: &SourceFile<'_, 'src>,
    has_childless_first_child: Option<bool>,
    operand: &Expression<'_>,
    part_span: Option<TokenSpan>,
) -> DefEntryParts<'src> {
    let part_span = part_span.unwrap_or_else(|| get_operand_span(file, operand));
    DefEntryParts {
        has_childless_first_child,
        last: get_span_location(file, part_span),
        last_kind: get_syntax_kind(file, operand, part_span),
    }
}

fn get_second_heir<'src>(file: &SourceFile<'_, 'src>, span: TokenSpan, end: isize, last_kind: &'static str) -> DefEntryParts<'src> {
    DefEntryParts {
        has_childless_first_child: Some(false),
        last: get_location(file, span.start + 1, end),
        last_kind: Some(Cow::Borrowed(last_kind)),
    }
}

fn get_operator<'src>(file: &SourceFile<'_, 'src>, left: &Expression<'_>, last_kind: &'static str) -> DefEntryParts<'src> {
    let left_span = get_operand_span(file, left);
    DefEntryParts {
        has_childless_first_child: has_childless_first_child(file, left, left_span),
        last: get_location(file, left_span.end + 1, left_span.end + 1),
        last_kind: Some(Cow::Borrowed(last_kind)),
    }
}

fn get_def_entry_parts<'src>(
    file: &SourceFile<'_, 'src>,
    expression: &Expression<'_>,
    span: TokenSpan,
) -> Option<DefEntryParts<'src>> {
    if is_parenthesized(file, span) {
        let inner = TokenSpan { start: span.start + 1, end: span.end - 1 };
        return Some(get_part(file, Some(false), expression, Some(inner)));
    }
    let not_childless = Some(false);
    Some(match &expression.kind {
        ExpressionKind::If { condition, .. } => get_part(file, not_childless, condition, None),
        ExpressionKind::Action { action, .. } => get_part(file, not_childless, action, None),
        ExpressionKind::Tuple { elements } | ExpressionKind::SetEnumeration { elements } => {
            match elements.first() {
                None => DefEntryParts {
                    has_childless_first_child: not_childless,
                    last: get_location(file, span.end, span.end),
                    last_kind: Some(Cow::Owned(file.token(span.end).text.to_string())),
                },
                Some(first) => get_part(file, not_childless, first, None),
            }
        }
        ExpressionKind::Except { function, .. } => get_part(file, not_childless, function, None),
        ExpressionKind::FunctionSet { domain, .. } => get_part(file, not_childless, domain, None),
        ExpressionKind::SetMap { expression, .. } => get_part(file, not_childless, expression, None),
        ExpressionKind::Fairness { subscript, .. } => get_part(file, not_childless, subscript, None),
        ExpressionKind::Case { arms, .. } => {
            get_second_heir(file, span, get_operand_span(file, &arms[0].body).end, "N_CaseArm")
        }
        ExpressionKind::Record { is_set, fields } => get_second_heir(
            file,
            span,
            get_operand_span(file, &fields[0].value).end,
            if *is_set { "N_FieldSet" } else { "N_FieldVal" },
        ),
        ExpressionKind::FunctionConstruction { bounds, .. }
        | ExpressionKind::Quantified { bounds, .. } => {
            get_second_heir(file, span, get_operand_span(file, &bounds[0].set).end, "N_QuantBound")
        }
        ExpressionKind::Choose { pattern, .. } => {
            if !matches!(pattern, BoundPattern::Tuple { .. }) {
                return None;
            }
            get_second_heir(file, span, get_matching_index(file, span.start + 1), "N_IdentifierTuple")
        }
        ExpressionKind::SetFilter { bound, .. } => {
            if !matches!(bound.pattern, BoundPattern::Tuple { .. }) {
                return None;
            }
            get_second_heir(file, span, get_matching_index(file, span.start + 1), "N_IdentifierTuple")
        }
        ExpressionKind::Decimal { .. } => DefEntryParts {
            has_childless_first_child: not_childless,
            last: get_location(file, span.start + 1, span.start + 1),
            last_kind: Some(Cow::Borrowed(".")),
        },
        ExpressionKind::Let { body, .. } => {
            get_second_heir(file, span, get_operand_span(file, body).start - 2, "N_LetDefinitions")
        }
        ExpressionKind::Product { factors } => get_operator(file, &factors[0], "N_GenInfixOp"),
        ExpressionKind::Junction { junction, operands, is_bulleted, .. } => {
            if operands.len() == 1 {
                return None;
            }
            if !is_bulleted && operands.len() > 2 {
                let last = get_operand_span(file, &operands[operands.len() - 1]).start - 1;
                return Some(DefEntryParts {
                    has_childless_first_child: None,
                    last: get_location(file, last, last),
                    last_kind: Some(Cow::Borrowed("N_GenInfixOp")),
                });
            }
            if !is_bulleted {
                return Some(get_operator(file, &operands[0], "N_GenInfixOp"));
            }
            let item = get_operand_span(file, &operands[1]);
            DefEntryParts {
                has_childless_first_child: Some(true),
                last: get_location(file, item.start - 1, item.end),
                last_kind: Some(Cow::Borrowed(match junction {
                    Junction::And => "N_ConjItem",
                    Junction::Or => "N_DisjItem",
                })),
            }
        }
        ExpressionKind::Always(operand)
        | ExpressionKind::Eventually(operand)
        | ExpressionKind::Enabled(operand)
        | ExpressionKind::Unchanged(operand) => get_part(
            file,
            Some(true),
            operand,
            Some(TokenSpan { start: span.start + 1, end: span.end }),
        ),
        ExpressionKind::Prime(operand) => DefEntryParts {
            has_childless_first_child: has_childless_first_child(
                file,
                operand,
                get_operand_span(file, operand),
            ),
            last: get_location(file, span.end, span.end),
            last_kind: Some(Cow::Borrowed("N_GenPostfixOp")),
        },
        ExpressionKind::FunctionApplication { function: operand, .. }
        | ExpressionKind::FieldAccess { record: operand, .. } => {
            let operand_span = get_operand_span(file, operand);
            let next = operand_span.end + 1;
            DefEntryParts {
                has_childless_first_child: has_childless_first_child(file, operand, operand_span),
                last: get_location(file, next, next),
                last_kind: Some(Cow::Owned(file.token(next).text.to_string())),
            }
        }
        ExpressionKind::Apply { operator, args, .. } => match get_application_kind(file, args, span) {
            "N_OpApplication" => {
                if operator.contains('!') {
                    return None;
                }
                DefEntryParts {
                    has_childless_first_child: Some(true),
                    last: get_location(file, span.start + 1, span.end),
                    last_kind: Some(Cow::Borrowed("N_OpArgs")),
                }
            }
            "N_PrefixExpr" => get_part(
                file,
                Some(true),
                &args[0],
                Some(TokenSpan { start: span.start + 1, end: span.end }),
            ),
            "N_InfixExpr" => get_operator(file, &args[0], "N_GenInfixOp"),
            _ => get_operator(file, &args[0], "N_GenPostfixOp"),
        },
        _ => return None,
    })
}

fn create_error(location: SanyLocation<'_>, message: String) -> DefEntryError<'_> {
    DefEntryError { location, message }
}

pub fn get_def_entry_errors<'src>(file: &SourceFile<'_, 'src>, expression: &Expression<'_>) -> Vec<DefEntryError<'src>> {
    let span = get_operand_span(file, expression);
    let location = get_span_location(file, span);
    let parts = get_def_entry_parts(file, expression, span);
    let is_one_heir = match &expression.kind {
        ExpressionKind::Number { .. } | ExpressionKind::String { .. } => true,
        ExpressionKind::Junction { operands, .. } => operands.len() == 1,
        _ => false,
    };
    let Some(parts) = parts else {
        if is_one_heir {
            // Deviation from SANY: Generator#genIdToSelector throws ArrayIndexOutOfBoundsException on a node with one heir, such as a number, a string, or a one-item junction list; tla-ts rejects it as an entry that describes no definition.
            return vec![create_error(location, DEF_ENTRY_MESSAGE.to_string())];
        }
        return vec![];
    };
    let Some(has_childless_first_child) = parts.has_childless_first_child else {
        // Deviation from SANY: Generator#genIdToSelector selects the empty N_IdPrefix of a nested first child, as in A + B + A, and reports it at line 2147483647, col 2147483647; tla-ts rejects it as an entry that describes no definition.
        return vec![create_error(location, DEF_ENTRY_MESSAGE.to_string())];
    };
    let Some(last_kind) = parts.last_kind else {
        return vec![];
    };
    let mut errors = vec![];
    if has_childless_first_child {
        errors.push(create_error(location, "Was expecting a GeneralId.".to_string()));
    }
    if last_kind == "N_OpArgs" {
        errors.push(create_error(
            parts.last,
            "Selector `!(...)' should not have argument(s).".to_string(),
        ));
    } else {
        errors.push(create_error(parts.last, "Unexpected token found.".to_string()));
        errors.push(create_error(
            parts.last,
            format!("Need name or step number here, not `{last_kind}'."),
        ));
    }
    errors.push(create_error(location, DEF_ENTRY_MESSAGE.to_string()));
    errors
}
