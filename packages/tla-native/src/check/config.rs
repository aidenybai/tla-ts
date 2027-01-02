use super::errors::{config_error, tlc_error, unsupported, CheckError, CheckResult};

#[derive(Clone, Debug)]
pub enum ConfigValue {
    Number(i64),
    String(String),
    Boolean(bool),
    ModelValue(String),
    Set(Vec<ConfigValue>),
}

pub struct ConstantAssignment {
    pub name: String,
    pub value: ConfigValue,
    pub args: Vec<ConfigValue>,
    pub module: Option<String>,
}

pub struct Substitution {
    pub name: String,
    pub target: String,
    pub module: Option<String>,
}

#[derive(Default)]
pub struct ModelConfig {
    pub init: Option<String>,
    pub next: Option<String>,
    pub specification: Option<String>,
    pub invariants: Vec<String>,
    pub properties: Vec<String>,
    pub constraints: Vec<String>,
    pub action_constraints: Vec<String>,
    pub constants: Vec<ConstantAssignment>,
    pub substitutions: Vec<Substitution>,
    pub check_deadlock: bool,
    pub symmetry: Option<String>,
    pub view: Option<String>,
    pub alias: Option<String>,
    pub postconditions: Vec<String>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum ConfigTokenKind {
    Word,
    Number,
    String,
    End,
}

struct ConfigToken {
    kind: ConfigTokenKind,
    text: String,
    line: usize,
}

const KEYWORDS: [&str; 23] = [
    "CONSTANT",
    "CONSTANTS",
    "INIT",
    "NEXT",
    "SPECIFICATION",
    "INVARIANT",
    "INVARIANTS",
    "PROPERTY",
    "PROPERTIES",
    "CONSTRAINT",
    "CONSTRAINTS",
    "ACTION_CONSTRAINT",
    "ACTION_CONSTRAINTS",
    "SYMMETRY",
    "VIEW",
    "CHECK_DEADLOCK",
    "ALIAS",
    "POSTCONDITION",
    "POSTCONDITIONS",
    "_POSSIBLE",
    "_PERIODIC",
    "_RL_REWARD",
    "",
];

fn is_keyword(text: &str) -> bool {
    !text.is_empty() && KEYWORDS.contains(&text)
}

fn tokenize_config(source: &str) -> CheckResult<Vec<ConfigToken>> {
    let source = format!("{source}\n");
    let bytes = source.as_bytes();
    let mut tokens = vec![];
    let mut index = 0;
    let mut line = 1;
    while index < bytes.len() {
        let byte = bytes[index];
        if byte == b'\n' {
            line += 1;
            index += 1;
            continue;
        }
        if byte.is_ascii_whitespace() {
            index += 1;
            continue;
        }
        if bytes[index..].starts_with(b"\\*") {
            while index < bytes.len() && bytes[index] != b'\n' {
                index += 1;
            }
            continue;
        }
        if bytes[index..].starts_with(b"(*") {
            let mut depth = 0;
            while index < bytes.len() {
                if bytes[index..].starts_with(b"(*") {
                    depth += 1;
                    index += 2;
                } else if bytes[index..].starts_with(b"*)") {
                    depth -= 1;
                    index += 2;
                    if depth == 0 {
                        break;
                    }
                } else {
                    if bytes[index] == b'\n' {
                        line += 1;
                    }
                    index += 1;
                }
            }
            if depth > 0 {
                return Err(unsupported("TLC's lexical error for an unterminated comment in the configuration file"));
            }
            continue;
        }
        if byte == b'"' {
            let start = index;
            index += 1;
            while index < bytes.len() && bytes[index] != b'"' {
                if bytes[index] == b'\\' || bytes[index] == b'\n' {
                    return Err(tlc_error("TLC's error for an escape or line break in a configuration string"));
                }
                index += 1;
            }
            index += 1;
            tokens.push(ConfigToken { kind: ConfigTokenKind::String, text: source[start..index].to_string(), line });
            continue;
        }
        if byte.is_ascii_alphanumeric() || byte == b'_' {
            let start = index;
            while index < bytes.len() && (bytes[index].is_ascii_alphanumeric() || bytes[index] == b'_') {
                index += 1;
            }
            let text = &source[start..index];
            let kind = if text.bytes().all(|digit| digit.is_ascii_digit()) {
                ConfigTokenKind::Number
            } else {
                ConfigTokenKind::Word
            };
            tokens.push(ConfigToken { kind, text: text.to_string(), line });
            continue;
        }
        if let Some(text) = ["<-", "=="].into_iter().find(|text| bytes[index..].starts_with(text.as_bytes())) {
            tokens.push(ConfigToken { kind: ConfigTokenKind::Word, text: text.to_string(), line });
            index += 2;
            continue;
        }
        if matches!(byte, b'=' | b'{' | b'}' | b',' | b'(' | b')' | b'[' | b']' | b'!') {
            tokens.push(ConfigToken { kind: ConfigTokenKind::Word, text: (byte as char).to_string(), line });
            index += 1;
            continue;
        }
        return Err(unsupported(&format!("the SANY lexer for the configuration character {:?}", byte as char)));
    }
    tokens.push(ConfigToken { kind: ConfigTokenKind::End, text: String::new(), line: line - 1 });
    Ok(tokens)
}

fn create_syntax_error(line: usize, problem: &str) -> CheckError {
    config_error(format!("TLC found an error in the configuration file at line {line}\n{problem}"))
}

struct ConfigParser {
    tokens: Vec<ConfigToken>,
    index: usize,
}

impl ConfigParser {
    fn advance(&mut self) -> usize {
        let position = self.index.min(self.tokens.len() - 1);
        self.index += 1;
        position
    }

    fn parse_leaf(&self, position: usize) -> CheckResult<ConfigValue> {
        let token = &self.tokens[position];
        match token.kind {
            ConfigTokenKind::Number => {
                Ok(ConfigValue::Number(token.text.parse().map_err(|_| unsupported("a configuration number above 2^63"))?))
            }
            ConfigTokenKind::String => Ok(ConfigValue::String(token.text[1..token.text.len() - 1].to_string())),
            ConfigTokenKind::Word if token.text == "TRUE" || token.text == "FALSE" => {
                Ok(ConfigValue::Boolean(token.text == "TRUE"))
            }
            ConfigTokenKind::Word => Ok(ConfigValue::ModelValue(token.text.clone())),
            ConfigTokenKind::End => Err(create_syntax_error(token.line, "It was expecting a value, but did not find it.")),
        }
    }

    fn parse_value(&mut self, first: usize) -> CheckResult<ConfigValue> {
        let mut sets: Vec<Vec<ConfigValue>> = vec![];
        let mut position = first;
        loop {
            if self.tokens[position].text == "{" {
                let element = self.advance();
                if self.tokens[element].text != "}" {
                    sets.push(vec![]);
                    position = element;
                    continue;
                }
            }
            let mut value =
                if self.tokens[position].text == "{" { ConfigValue::Set(vec![]) } else { self.parse_leaf(position)? };
            loop {
                let Some(elements) = sets.last_mut() else {
                    return Ok(value);
                };
                elements.push(value);
                let separator = self.advance();
                if self.tokens[separator].text == "," {
                    position = self.advance();
                    break;
                }
                if self.tokens[separator].text != "}" {
                    return Err(create_syntax_error(self.tokens[separator].line, "It was expecting }, but did not find it."));
                }
                value = ConfigValue::Set(sets.pop().unwrap_or_default());
            }
        }
    }

    fn parse_constant(&mut self, first: usize, keyword_line: usize, config: &mut ModelConfig) -> CheckResult<()> {
        let mut name = self.tokens[first].text.clone();
        let mut position = self.advance();
        while self.tokens[position].text == "!" {
            let part = self.advance();
            name = format!("{name}!{}", self.tokens[part].text);
            position = self.advance();
        }
        if self.tokens[position].text == "<-" {
            position = self.advance();
            if self.tokens[position].text == "[" {
                let module = self.parse_module_scope("<-")?;
                let target = self.advance();
                if self.tokens[target].kind == ConfigTokenKind::End {
                    return Err(create_syntax_error(self.tokens[target].line, "Expected an identifier after <-[mod]."));
                }
                config.substitutions.push(Substitution { name, target: self.tokens[target].text.clone(), module: Some(module) });
                return Ok(());
            }
            if self.tokens[position].kind == ConfigTokenKind::End {
                return Err(create_syntax_error(self.tokens[position].line, "Expected an identifier after <-."));
            }
            config.substitutions.push(Substitution { name, target: self.tokens[position].text.clone(), module: None });
            return Ok(());
        }
        let mut args = vec![];
        if self.tokens[position].text == "(" {
            loop {
                let start = self.advance();
                args.push(self.parse_value(start)?);
                position = self.advance();
                if self.tokens[position].text != "," {
                    break;
                }
            }
            if self.tokens[position].text != ")" {
                return Err(create_syntax_error(keyword_line, ""));
            }
            position = self.advance();
        }
        if self.tokens[position].text != "=" {
            return Err(create_syntax_error(self.tokens[position].line, "It was expecting = or <-, but did not find it."));
        }
        position = self.advance();
        let module = if self.tokens[position].text == "[" { Some(self.parse_module_scope("=")?) } else { None };
        let start = if module.is_none() { position } else { self.advance() };
        let value = self.parse_value(start)?;
        config.constants.push(ConstantAssignment { name, value, args, module });
        Ok(())
    }

    fn parse_module_scope(&mut self, operator: &str) -> CheckResult<String> {
        let name = self.advance();
        if self.tokens[name].kind == ConfigTokenKind::End {
            return Err(create_syntax_error(self.tokens[name].line, &format!("Expected an identifier after {operator}[.")));
        }
        let close = self.advance();
        if self.tokens[close].text != "]" {
            return Err(create_syntax_error(self.tokens[close].line, "It was expecting ], but did not find it."));
        }
        Ok(self.tokens[name].text.clone())
    }

    fn parse_constants(&mut self, keyword_line: usize, config: &mut ModelConfig) -> CheckResult<usize> {
        loop {
            let first = self.advance();
            if self.tokens[first].kind == ConfigTokenKind::End || is_keyword(&self.tokens[first].text) {
                return Ok(first);
            }
            self.parse_constant(first, keyword_line, config)?;
        }
    }

    fn parse_names(&mut self, names: &mut Vec<String>) -> usize {
        loop {
            let position = self.advance();
            if self.tokens[position].kind == ConfigTokenKind::End || is_keyword(&self.tokens[position].text) {
                return position;
            }
            names.push(self.tokens[position].text.clone());
        }
    }
}

pub fn parse_config(source: &str) -> CheckResult<ModelConfig> {
    let mut parser = ConfigParser { tokens: tokenize_config(source)?, index: 0 };
    let mut config = ModelConfig { check_deadlock: true, ..ModelConfig::default() };
    let mut is_deadlock_set = false;
    let mut keyword_position = parser.advance();
    while parser.tokens[keyword_position].kind != ConfigTokenKind::End {
        let keyword = parser.tokens[keyword_position].text.clone();
        let line = parser.tokens[keyword_position].line;
        let advance_to_argument = |parser: &mut ConfigParser| -> CheckResult<String> {
            let argument = parser.advance();
            if parser.tokens[argument].kind == ConfigTokenKind::End {
                return Err(create_syntax_error(line, &format!("The keyword {keyword} was not followed by an identifier.")));
            }
            Ok(parser.tokens[argument].text.clone())
        };
        let single = match keyword.as_str() {
            "INIT" => Some(&mut config.init),
            "NEXT" => Some(&mut config.next),
            "SPECIFICATION" => Some(&mut config.specification),
            "VIEW" => Some(&mut config.view),
            "SYMMETRY" => Some(&mut config.symmetry),
            "ALIAS" => Some(&mut config.alias),
            "_PERIODIC" | "_RL_REWARD" => return Err(unsupported(&format!("the configuration keyword {keyword}"))),
            _ => None,
        };
        if let Some(slot) = single {
            let name = advance_to_argument(&mut parser)?;
            if slot.is_some() {
                return Err(create_syntax_error(line, &format!("The keyword {keyword} appeared twice.")));
            }
            *slot = Some(name);
            keyword_position = parser.advance();
            continue;
        }
        let list = match keyword.as_str() {
            "INVARIANT" | "INVARIANTS" => Some(&mut config.invariants),
            "PROPERTY" | "PROPERTIES" => Some(&mut config.properties),
            "CONSTRAINT" | "CONSTRAINTS" => Some(&mut config.constraints),
            "ACTION_CONSTRAINT" | "ACTION_CONSTRAINTS" => Some(&mut config.action_constraints),
            "POSTCONDITION" | "POSTCONDITIONS" => Some(&mut config.postconditions),
            "_POSSIBLE" => return Err(unsupported("the configuration keyword _POSSIBLE")),
            _ => None,
        };
        if let Some(names) = list {
            keyword_position = parser.parse_names(names);
            continue;
        }
        if keyword == "CONSTANT" || keyword == "CONSTANTS" {
            keyword_position = parser.parse_constants(line, &mut config)?;
            continue;
        }
        if keyword == "CHECK_DEADLOCK" {
            let value = advance_to_argument(&mut parser)?;
            if value != "TRUE" && value != "FALSE" {
                let value_line = parser.tokens[parser.index - 1].line;
                return Err(create_syntax_error(value_line, "It was expecting TRUE or FALSE, but did not find it."));
            }
            if is_deadlock_set {
                return Err(create_syntax_error(line, &format!("The keyword {keyword} appeared twice.")));
            }
            is_deadlock_set = true;
            config.check_deadlock = value == "TRUE";
            keyword_position = parser.advance();
            continue;
        }
        return Err(create_syntax_error(line, "It was expecting a keyword, but did not find it."));
    }
    Ok(config)
}
