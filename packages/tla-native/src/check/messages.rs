use std::cell::RefCell;

use super::errors::{evaluation_error, CheckError, CheckErrorKind, CheckResult};

const STACK_OVERFLOW_MESSAGE: &str = "This was a Java StackOverflowError. It was probably the result\nof an incorrect recursive function definition that caused TLC to enter\nan infinite loop when trying to compute the function or its application\nto an element in its putative domain.";

const OUT_OF_MEMORY_MESSAGE: &str = "Java ran out of memory.  Running Java with a larger memory allocation\npool (heap) may fix this.  But it won't help if some state has an enormous\nnumber of successor states, or if TLC must compute the value of a huge set.";

const TOO_MANY_STATES_MESSAGE: &str = "Too many possible next states for the last state in the trace.";

const MISSING_INIT_174: &str = "The configuration file did not specify the initial state predicate.\nCan also be caused by trying to run TLC on a specification from\na module imported with a parameterized INSTANCE statement.";

const CODED_MESSAGES: [CodedMessage; 83] = [
    (1005, STACK_OVERFLOW_MESSAGE, false),
    (1001, OUT_OF_MEMORY_MESSAGE, false),
    (1000, "In evaluating TLCExt!Trace, the state is not completely specified yet (variable%1% %2% undefined).", false),
    (1000, "Could not find operator: %1% in module: %2%", false),
    (2117, "Failed to recover the next state from its fingerprint.", true),
    (2123, "Failed to recover the initial state from its fingerprint.", true),
    (2132, "The first argument of Assert evaluated to FALSE; the second argument was:\n%1%", true),
    (2143, "The variable %1% was changed while it is specified as UNCHANGED at\n%2%", false),
    (2144, "The EXCEPT was applied to non-existing fields of the value at\n%1%", false),
    (2145, "TLCGet(%1%) was undefined.", true),
    (2154, "Attempted to apply the operator overridden by the Java method\n%1%,\nbut it produced the following error:\n%2%", false),
    (2148, "The action formula A appearing in a WF_v(A) or SF_v(A) operator does not specify the primed value of the variable %1% occurring in the state formula v.\n", false),
    (2155, "Attempted to compare %1% with the value\n%2%", true),
    (2158, "Attempted to check if the value:\n%1%\nis an element of %2%.", true),
    (2157, "Attempted to apply TransitiveClosure to a set containing\nthe following value:\n%1%", true),
    (2156, "TLC supports at most %1% model values, but model value %2% exceeds this limit.", false),
    (2156, "tla-ts can't recover a model check from the checkpoint in %1%.", false),
    (2165, "Choose can only deal with numbers up to %1%", false),
    (2169, "The %1% argument of %2% should be a %3%, but instead it is:\n%4%", true),
    (2170, "Argument mismatch in operator application.%1%", false),
    (2171, "Parsing or semantic analysis failed.%1%", false),
    (2172, TOO_MANY_STATES_MESSAGE, false),
    (2176, "Applying %1% to the following value,\nwhich is not %2%:\n%3%", true),
    (2177, "Attempted to apply BagUnion to the following set, whose\nelement is not a bag:\n%1%", true),
    (2178, "Overflow when computing %1%", false),
    (2179, "The second argument of \\div is 0.", true),
    (2180, "0^0 is undefined.", true),
    (2181, "Attempted to compute cardinality of the value\n%1%", true),
    (2182, "Evaluating an expression of the form %1% when s is not a %2%:\n%3%", true),
    (2183, "The %1% argument of %2% must be in the domain of its %3% argument:\n%4%\n, but instead it is\n%5%", true),
    (2184, "Attempted to apply %1% to the empty sequence.", true),
    (2115, "No next state actions defined to generate successor states from.", false),
    (2146, "The invariant %1% is not a state predicate (one with no primes or temporal operators).%2%", false),
    (2213, "TLC cannot handle the temporal formula %1%", false),
    (2214, "Temporal formulas containing actions must be of forms <>[]A or []<>A.", false),
    (2215, "TLC expected a %1% value, but did not find one. %2%", false),
    (2222, "The constant parameter %1% is not assigned a value by the configuration file.", false),
    (2223, "In the configuration file, the identifier %1% appears\non the right-hand side of a <- after already appearing on the\nleft-hand side of one.", false),
    (2224, "The configuration file substitutes for %1% with the undefined identifier %2%.", false),
    (2225, "The configuration file substitutes for %1% with %2% of different number of arguments.", false),
    (2226, "In the configuration file, the identifier %1% does not appear in the specification.", false),
    (2227, "The configuration file cannot specify both INIT/NEXT and SPECIFICATION fields.", false),
    (2228, "TLC requires %1% not to take any argument.", false),
    (2228, "TLC requires %1% not to take any argument, but one was given: %2%", false),
    (2229, "The %1% %2% specified in the configuration file\nis not defined in the specification.", false),
    (2230, "The %1% of %2% is equal to %3%", false),
    (2231, "The configuration file did not specify the initial state predicate.", false),
    (2231, MISSING_INIT_174, false),
    (2232, "The configuration file did not specify the next state predicate.", false),
    (2233, "The %1% %2% cannot be a constant.", false),
    (2234, "The operator %1% cannot take any argument.", false),
    (2235, "The operator %1% is not defined in the spec.", false),
    (2236, "The operator %1%, which equals %2%,\ncannot be used as a %3%", false),
    (2237, "The spec is trivially false because %1% is false.", false),
    (2238, "TLC cannot handle subscript %1%", false),
    (2239, "TLC cannot handle this conjunct of the spec:\n%1%", false),
    (2240, "The specification contains more than one conjunct of the form [][Next]_v,\nbut TLC can handle only specifications with one next-state relation.", false),
    (2241, "The property %1% is not correctly defined.", false),
    (2242, "The arity of the operator %1% is inconsistent in the configuration file.", false),
    (2244, "TLC can't handle real numbers.\n%1%", false),
    (2245, "In the configuration file, the module name %1% is not a module in the specification.", false),
    (2247, "In computing %1%, TLC expected a %2% expression,\nbut instead found %3%.\n%4%", false),
    (2248, "In computing %1%, TLC expected a %2% expression,\nbut didn't find one.\n%3%", false),
    (2260, "In computing ENABLED, TLC encountered a temporal formula (%1%).\n%2%", false),
    (2261, "TLC encountered a temporal formula (%1%) when evaluating a predicate or action.\n%2%", false),
    (2265, "TLC can't handle a number this big.\n%1%", false),
    (2266, "The %1% argument of %2% should be an %3%, but instead it is:\n%4%", true),
    (2272, "The formula %1% at %2% is an action-level formula (i.e., it contains no temporal operators). Only temporal-level (or state-level) formulas are allowed under PROPERTY or PROPERTIES. To check that action %1% holds in *every* step of the behavior, define a temporal property: Let A be the formula at %2%; rewrite A as [][A]_v, where v is a state function (typically the tuple of variables) (compare page 90 of Specifying Systems at https://lamport.azurewebsites.net/tla/book.html).", false),
    (2273, "The formula %1% at %2% is an action-level formula (i.e., it contains no temporal operators). Only temporal-level (or state-level) formulas are allowed under PROPERTY or PROPERTIES. To check that action %1% holds in *every* step of the behavior, define a temporal property by applying the \"always\" temporal operator ([]) to the formula at %2% (compare page 90 of Specifying Systems at https://lamport.azurewebsites.net/tla/book.html).", false),
    (2274, "The formula %1% at %2% is an action-level formula (i.e., it contains no temporal operators). Only temporal-level (or state-level) formulas are allowed under PROPERTY or PROPERTIES. To check that infinitely many %1% steps occur, define a temporal property by applying the \"always eventually\" temporal operator combination ([]<>) to the formula at %2% (compare page 91 of Specifying Systems at https://lamport.azurewebsites.net/tla/book.html).", false),
    (2280, "In evaluation, the identifier %1% is either undefined or not an operator.\n%2%", false),
    (2281, "The configuration file substitutes constant %1% with non-constant %2%%3%", false),
    (2283, "The argument of %1% should be a %2%, but instead it is:\n%3%", true),
    (5003, "TLC found an error in the configuration file at line %1%\nThe keyword %2% was not followed by an identifier.", false),
    (5004, "TLC found an error in the configuration file at line %1%\nThe keyword %2% appeared twice.", false),
    (5005, "TLC found an error in the configuration file at line %1%\nExpected an identifier after %2%.", false),
    (5006, "TLC found an error in the configuration file at line %1%\nIt was expecting %2%, but did not find it.", false),
    (5007, "TLC found an error in the configuration file:\n%1%", false),
    (5002, "TLC found an error in the configuration file at line %1%\n", false),
    (2250, "A state predicate was evaluated to a non-boolean value.", false),
    (2252, "Encountered an action predicate that's not a boolean.", false),
    (2253, "Temporal formula is a tautology (its negation is unsatisfiable).", false),
    (2301, "TLC does not support temporal existential, nor universal, quantification over state variables.", false),
];

const UNEXPECTED_THROWABLE: &str = "TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a ";

fn is_template_match(template: &str, text: &str) -> bool {
    let bytes = template.as_bytes();
    let mut parts = vec![];
    let mut part_start = 0;
    let mut index = 0;
    while index < bytes.len() {
        let digits = bytes[index + 1..].iter().take_while(|byte| byte.is_ascii_digit()).count();
        if bytes[index] == b'%' && digits > 0 && bytes.get(index + 1 + digits) == Some(&b'%') {
            parts.push(&template[part_start..index]);
            index += digits + 2;
            part_start = index;
        } else {
            index += 1;
        }
    }
    parts.push(&template[part_start..]);
    if parts.len() == 1 {
        return text == template;
    }
    let first = parts[0];
    let last = parts[parts.len() - 1];
    if text.len() < first.len() + last.len() || !text.starts_with(first) || !text.ends_with(last) {
        return false;
    }
    let mut middle = &text[first.len()..text.len() - last.len()];
    for part in &parts[1..parts.len() - 1] {
        let Some(index) = middle.find(part) else {
            return false;
        };
        middle = &middle[index + part.len()..];
    }
    true
}

fn is_uncoded_message(text: &str) -> bool {
    if let Some(rest) = text.strip_prefix("Overflow when computing the number of elements in") {
        if rest.starts_with(' ') {
            return true;
        }
        if let Some(record) = rest.strip_prefix(":\n[") {
            let name_length = record.bytes().take_while(|byte| byte.is_ascii_alphanumeric() || *byte == b'_').count();
            if !(name_length > 0 && record[name_length..].starts_with(": ")) {
                return true;
            }
        }
    }
    if let Some(head) = text.strip_suffix("-tuples.") {
        let digits = head.bytes().rev().take_while(u8::is_ascii_digit).count();
        if digits > 0 && head[..head.len() - digits].ends_with("\nis an element of a set of ") {
            return true;
        }
    }
    text.starts_with("In computing ENABLED, TLC encountered a temporal formula (a ~> b).")
        || text.starts_with("In computing ENABLED, TLC encountered a temporal formula (a -+-> formula).")
}

type CodedMessage = (u32, &'static str, bool);

pub fn get_coded_message(text: &str) -> Option<&'static CodedMessage> {
    if is_uncoded_message(text) {
        return None;
    }
    CODED_MESSAGES.iter().find(|entry| is_template_match(entry.1, text))
}

pub fn get_unexpected_exception(exception_class: &str) -> String {
    format!("{UNEXPECTED_THROWABLE}{exception_class}\n: ")
}

pub fn with_unexpected_exception<T>(result: CheckResult<T>) -> CheckResult<T> {
    result.map_err(|error: CheckError| {
        if error.kind != CheckErrorKind::Evaluation {
            return error;
        }
        match get_coded_message(&error.message) {
            Some(coded) if coded.2 => {
                evaluation_error(format!("{}{}", get_unexpected_exception("tlc2.tool.EvalException"), error.message))
            }
            Some(_) => error,
            None => evaluation_error(format!("{}{}", get_unexpected_exception("java.lang.RuntimeException"), error.message)),
        }
    })
}

pub const CODE_GENERAL: u32 = 1000;
pub const CODE_ASSUMPTION_FALSE: u32 = 2104;
pub const CODE_ASSUMPTION_EVALUATION_ERROR: u32 = 2105;
pub const CODE_INITIAL_STATE: u32 = 2102;
pub const CODE_INVARIANT_VIOLATED_INITIAL: u32 = 2107;
pub const CODE_PROPERTY_VIOLATED_INITIAL: u32 = 2108;
pub const CODE_INCOMPLETE_SUCCESSOR: u32 = 2109;
pub const CODE_INVARIANT_VIOLATED_BEHAVIOR: u32 = 2110;
pub const CODE_ACTION_PROPERTY_VIOLATED_BEHAVIOR: u32 = 2112;
pub const CODE_DEADLOCK_REACHED: u32 = 2114;
pub const CODE_TEMPORAL_PROPERTY_VIOLATED: u32 = 2116;
pub const CODE_FAIRNESS_TAUTOLOGY: u32 = 2258;
pub const CODE_BEHAVIOR_UP_TO_THIS_POINT: u32 = 2121;
pub const CODE_BACK_TO_STATE: u32 = 2122;
pub const CODE_SUBSCRIPT_UNDETERMINED: u32 = 2139;
pub const CODE_EXCEPT_APPLIED_TO_UNKNOWN_FIELD: u32 = 2144;
pub const CODE_SUBSCRIPT_MISSING_VARIABLE: u32 = 2140;
pub const CODE_CONSTANT_LEVEL_INVARIANT: u32 = 2149;
pub const CODE_JAVA_OVERRIDE: u32 = 2154;
pub const CODE_JAVA_OVERRIDE_LOADED: u32 = 2168;
pub const CODE_STARTING: u32 = 2185;
pub const CODE_FINISHED: u32 = 2186;
pub const CODE_MODEL_CHECKING: u32 = 2187;
pub const CODE_COMPUTING_INIT: u32 = 2189;
pub const CODE_INIT_GENERATED_1: u32 = 2190;
pub const CODE_INIT_GENERATED_2: u32 = 2191;
pub const CODE_CHECKING_TEMPORAL: u32 = 2192;
pub const CODE_SUCCESS: u32 = 2193;
pub const CODE_SEARCH_DEPTH: u32 = 2194;
pub const CODE_STATS: u32 = 2199;
pub const CODE_PROGRESS: u32 = 2200;
pub const CODE_TEMPORAL_BRANCHES: u32 = 2212;
pub const CODE_STATE_PRINT_2: u32 = 2217;
pub const CODE_STATE_PRINT_3: u32 = 2218;
pub const CODE_SANY_FINISHED: u32 = 2219;
pub const CODE_STARTING_SANY: u32 = 2220;
pub const CODE_STATE_LEVEL_PROPERTY: u32 = 2255;
pub const CODE_NO_SPECIFICATION_BUT_PROPERTY: u32 = 2257;
pub const CODE_NO_FAIRNESS_BUT_PROPERTY: u32 = 2259;
pub const CODE_VERSION: u32 = 2262;
pub const CODE_COUNTER_EXAMPLE: u32 = 2264;
pub const CODE_CHECKING_TEMPORAL_END: u32 = 2267;
pub const CODE_STATE_GRAPH_OUTDEGREE: u32 = 2268;
pub const CODE_COMPUTING_INIT_PROGRESS: u32 = 2269;
pub const CODE_LIVENESS_SYMMETRY: u32 = 2279;
pub const CODE_SYMMETRY_SET_TOO_SMALL: u32 = 2300;
pub const CODE_JAVA_OVERRIDE_MISMATCH: u32 = 2400;
pub const CODE_TRACE_SPEC_WRITTEN: u32 = 2501;
pub const CODE_PARSING_FAILED: u32 = 3002;

pub const LEVEL_NONE: u32 = 0;
pub const LEVEL_ERROR: u32 = 1;
pub const LEVEL_WARNING: u32 = 3;
pub const LEVEL_STATE: u32 = 4;

const LEVEL_PREFIXES: [&str; 5] = ["", "Error: ", "TLC Bug: ", "Warning: ", "State "];

const INNER_MESSAGE_PREFIXES: [(u32, &str); 7] = [
    (1000, "\n: "),
    (2105, "failed.\n"),
    (2154, "but it produced the following error:\n"),
    (2171, "Parsing or semantic analysis failed."),
    (2213, ":\n"),
    (2281, " - specifically: "),
    (2405, "failed.\n"),
];

pub fn format_inner_message(code: u32, text: &str, is_tool: bool) -> String {
    let prefix = if is_tool { INNER_MESSAGE_PREFIXES.iter().find(|entry| entry.0 == code).map(|entry| entry.1) } else { None };
    let Some((prefix, index)) = prefix.and_then(|prefix| text.find(prefix).map(|index| (prefix, index))) else {
        return text.to_string();
    };
    let end = index + prefix.len();
    format!("{}{}", &text[..end], format_nested_message(&text[end..], is_tool))
}

const JAVA_EXCEPTION_PREFIXES: [&str; 3] =
    ["tlc2.tool.EvalException: ", "util.Assert$TLCRuntimeException: ", "util.Assert$TLCDetailedRuntimeException: "];

pub fn format_nested_message(text: &str, is_tool: bool) -> String {
    let prefix = JAVA_EXCEPTION_PREFIXES.iter().find(|prefix| text.starts_with(**prefix)).copied().unwrap_or("");
    let inner = &text[prefix.len()..];
    let code = if is_tool { get_coded_message(inner).map(|coded| coded.0) } else { None };
    match code {
        None => text.to_string(),
        Some(code) => format!(
            "{prefix}@!@!@STARTMSG {code}:{LEVEL_NONE} @!@!@\n{}\n@!@!@ENDMSG {code} @!@!@",
            format_inner_message(code, inner, is_tool)
        ),
    }
}

fn format_message(is_tool: bool, code: u32, level: u32, text: &str) -> String {
    if is_tool {
        format!("@!@!@STARTMSG {code}:{level} @!@!@\n{text}\n@!@!@ENDMSG {code} @!@!@")
    } else {
        format!("{}{text}", LEVEL_PREFIXES[level as usize])
    }
}

pub struct MessagePrinter {
    pub is_tool: bool,
    pub is_warning_enabled: bool,
    warnings: RefCell<Vec<String>>,
}

impl MessagePrinter {
    pub fn new(is_tool: bool, is_warning_enabled: bool) -> MessagePrinter {
        MessagePrinter { is_tool, is_warning_enabled, warnings: RefCell::new(vec![]) }
    }

    pub fn print(&self, code: u32, level: u32, text: &str) {
        let is_warning = level == LEVEL_WARNING;
        if is_warning && !self.is_warning_enabled {
            return;
        }
        let mut warnings = self.warnings.borrow_mut();
        let hint = if is_warning && !self.is_tool && warnings.is_empty() {
            "\n(Use the -nowarning option to disable this warning.)"
        } else {
            ""
        };
        let message = format_message(self.is_tool, code, level, &format!("{text}{hint}"));
        if is_warning && warnings.contains(&message) {
            return;
        }
        println!("{message}");
        if is_warning {
            warnings.push(message);
        }
    }
}
