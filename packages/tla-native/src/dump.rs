use crate::ast::{
    AssumeProve, Bound, BoundPattern, Declaration, DefErrors, Definition, DefinitionUnit,
    ExceptPathStep, Expression, ExpressionKind, Fact, Facts, Hypothesis, Instance, Junction,
    Location, Module, ModuleUnit, NewSymbol, Operand, Point, Proof, ProofStep, Quantifier, Range,
    Selector, Statement, StepBody, SymbolLevel, Theorem, UseOrHide,
};
use crate::errors::ParseError;
use crate::js::{format_number, push_json_string};
use crate::lexer::Token;
use crate::parser::ParsedModule;

enum Value {
    Object(Vec<(&'static str, Value)>),
    Array(Vec<Value>),
    Map(Vec<(Value, Value)>),
    String(String),
    Number(f64),
    Boolean(bool),
    Location(Location),
    Point(Point),
    Range(Range),
    Undefined,
}

fn text(value: &str) -> Value {
    Value::String(value.to_string())
}

fn number(value: usize) -> Value {
    Value::Number(value as f64)
}

fn ranges(values: &[Range]) -> Value {
    Value::Array(values.iter().map(|range| Value::Range(*range)).collect())
}

fn texts(values: &[&str]) -> Value {
    Value::Array(values.iter().map(|value| text(value)).collect())
}

struct Builder(Vec<(&'static str, Value)>);

impl Builder {
    fn new(kind: Option<&str>) -> Self {
        let mut entries = Vec::new();
        if let Some(kind) = kind {
            entries.push(("kind", text(kind)));
        }
        Builder(entries)
    }

    fn set(mut self, key: &'static str, value: Value) -> Self {
        self.0.push((key, value));
        self
    }

    fn set_some(self, key: &'static str, value: Option<Value>) -> Self {
        match value {
            Some(value) => self.set(key, value),
            None => self,
        }
    }

    fn build(self) -> Value {
        Value::Object(self.0)
    }
}

fn expressions(values: &[Expression<'_>]) -> Value {
    Value::Array(values.iter().map(expression).collect())
}

fn pattern(value: &BoundPattern<'_>) -> Value {
    match value {
        BoundPattern::Name { name, ranges: name_ranges } => Builder::new(Some("Name"))
            .set("name", text(name))
            .set("ranges", ranges(name_ranges))
            .build(),
        BoundPattern::Tuple { names, ranges: name_ranges } => Builder::new(Some("Tuple"))
            .set("names", texts(names))
            .set("ranges", ranges(name_ranges))
            .build(),
    }
}

fn bound(value: &Bound<'_>) -> Value {
    Builder::new(None)
        .set("pattern", pattern(&value.pattern))
        .set("set", expression(&value.set))
        .build()
}

fn bounds(values: &[Bound<'_>]) -> Value {
    Value::Array(values.iter().map(bound).collect())
}

fn selector(value: &Selector<'_>) -> Value {
    match value {
        Selector::Name { name, args } => Builder::new(Some("Name"))
            .set("name", text(name))
            .set("args", expressions(args))
            .build(),
        Selector::Operand(operand) => Builder::new(Some("Operand"))
            .set(
                "operand",
                match operand {
                    Operand::Number(value) => Value::Number(*value),
                    Operand::Symbol(symbol) => text(symbol),
                },
            )
            .build(),
        Selector::Bound { args } => Builder::new(Some("Bound")).set("args", expressions(args)).build(),
        Selector::At => Builder::new(Some("At")).build(),
        Selector::Colon => Builder::new(Some("Colon")).build(),
    }
}

fn expression(value: &Expression<'_>) -> Value {
    let (kind, builder) = expression_fields(&value.kind);
    builder
        .set("kind", text(kind))
        .set("location", Value::Location(value.location))
        .set_some("$paren", value.parenthesized.map(Value::Range))
        .build()
}

fn boxed(value: &Expression<'_>) -> Value {
    expression(value)
}

fn expression_fields(kind: &ExpressionKind<'_>) -> (&'static str, Builder) {
    let builder = Builder::new(None);
    match kind {
        ExpressionKind::Number { value, text: literal } => {
            ("Number", builder.set("value", Value::Number(*value)).set("text", text(literal)))
        }
        ExpressionKind::Decimal { text: literal } => ("Decimal", builder.set("text", text(literal))),
        ExpressionKind::String { value } => ("String", builder.set("value", text(value))),
        ExpressionKind::Identifier { name, spelling, selector_ranges } => (
            "Identifier",
            builder
                .set("name", text(name))
                .set_some("spelling", spelling.map(text))
                .set_some("selectorRanges", selector_ranges.as_deref().map(ranges)),
        ),
        ExpressionKind::Apply {
            operator,
            spelling,
            args,
            argument_counts,
            arguments_range,
            selector_ranges,
            argument_ranges,
        } => (
            "Apply",
            builder
                .set("operator", text(operator))
                .set_some("spelling", spelling.map(text))
                .set("args", expressions(args))
                .set_some(
                    "argumentCounts",
                    argument_counts
                        .as_ref()
                        .map(|counts| Value::Array(counts.iter().map(|count| number(*count)).collect())),
                )
                .set_some("argumentsRange", arguments_range.map(Value::Range))
                .set_some("selectorRanges", selector_ranges.as_deref().map(ranges))
                .set_some(
                    "argumentRanges",
                    argument_ranges.as_ref().map(|values| {
                        Value::Array(
                            values
                                .iter()
                                .map(|range| match range {
                                    Some(range) => Value::Range(*range),
                                    None => Value::Undefined,
                                })
                                .collect(),
                        )
                    }),
                ),
        ),
        ExpressionKind::OperatorReference { operator, spelling } => (
            "OperatorReference",
            builder.set("operator", text(operator)).set_some("spelling", spelling.map(text)),
        ),
        ExpressionKind::Lambda { params, param_ranges, body, operator } => (
            "Lambda",
            builder
                .set("params", texts(params))
                .set_some("paramRanges", param_ranges.as_deref().map(ranges))
                .set("body", boxed(body))
                .set_some("operator", operator.map(text)),
        ),
        ExpressionKind::Junction { junction, operands, is_bulleted, prefix_ends } => (
            match junction {
                Junction::And => "And",
                Junction::Or => "Or",
            },
            builder
                .set("operands", expressions(operands))
                .set_some("isBulleted", is_bulleted.then_some(Value::Boolean(true)))
                .set_some(
                    "prefixEnds",
                    prefix_ends
                        .as_ref()
                        .map(|points| Value::Array(points.iter().map(|point| Value::Point(*point)).collect())),
                ),
        ),
        ExpressionKind::Prime(operand) => ("Prime", builder.set("expression", boxed(operand))),
        ExpressionKind::Unchanged(operand) => ("Unchanged", builder.set("expression", boxed(operand))),
        ExpressionKind::Enabled(operand) => ("Enabled", builder.set("expression", boxed(operand))),
        ExpressionKind::Always(operand) => ("Always", builder.set("expression", boxed(operand))),
        ExpressionKind::Eventually(operand) => ("Eventually", builder.set("expression", boxed(operand))),
        ExpressionKind::If { condition, consequent, alternative } => (
            "If",
            builder
                .set("condition", boxed(condition))
                .set("consequent", boxed(consequent))
                .set("alternative", boxed(alternative)),
        ),
        ExpressionKind::Case { arms, other, other_range } => (
            "Case",
            builder
                .set(
                    "arms",
                    Value::Array(
                        arms.iter()
                            .map(|arm| {
                                Builder::new(None)
                                    .set("condition", expression(&arm.condition))
                                    .set("body", expression(&arm.body))
                                    .build()
                            })
                            .collect(),
                    ),
                )
                .set_some("other", other.as_deref().map(expression))
                .set_some("otherRange", other_range.map(Value::Range)),
        ),
        ExpressionKind::Let { definitions, instances, recursive, body } => (
            "Let",
            builder
                .set("definitions", Value::Array(definitions.iter().map(definition).collect()))
                .set_some(
                    "instances",
                    instances.as_ref().map(|values| Value::Array(values.iter().map(instance).collect())),
                )
                .set_some("recursive", recursive.as_deref().map(declarations))
                .set("body", boxed(body)),
        ),
        ExpressionKind::Quantified { quantifier, bounds: values, body } => (
            match quantifier {
                Quantifier::Forall => "Forall",
                Quantifier::Exists => "Exists",
            },
            builder.set("bounds", bounds(values)).set("body", boxed(body)),
        ),
        ExpressionKind::UnboundedQuantifier { quantifier, names, name_ranges, body, is_temporal } => (
            "UnboundedQuantifier",
            builder
                .set(
                    "quantifier",
                    text(match quantifier {
                        Quantifier::Forall => "Forall",
                        Quantifier::Exists => "Exists",
                    }),
                )
                .set("names", texts(names))
                .set("nameRanges", ranges(name_ranges))
                .set("body", boxed(body))
                .set("isTemporal", Value::Boolean(*is_temporal)),
        ),
        ExpressionKind::Choose { pattern: bound_pattern, set, body } => (
            "Choose",
            builder
                .set("pattern", pattern(bound_pattern))
                .set_some("set", set.as_deref().map(expression))
                .set("body", boxed(body)),
        ),
        ExpressionKind::SetEnumeration { elements } => {
            ("SetEnumeration", builder.set("elements", expressions(elements)))
        }
        ExpressionKind::SetFilter { bound: value, predicate } => (
            "SetFilter",
            builder.set("bound", bound(value)).set("predicate", boxed(predicate)),
        ),
        ExpressionKind::SetMap { expression: mapped, bounds: values } => (
            "SetMap",
            builder.set("expression", boxed(mapped)).set("bounds", bounds(values)),
        ),
        ExpressionKind::Tuple { elements } => ("Tuple", builder.set("elements", expressions(elements))),
        ExpressionKind::FunctionConstruction { bounds: values, body } => (
            "FunctionConstruction",
            builder.set("bounds", bounds(values)).set("body", boxed(body)),
        ),
        ExpressionKind::FunctionSet { domain, range } => (
            "FunctionSet",
            builder.set("domain", boxed(domain)).set("range", boxed(range)),
        ),
        ExpressionKind::Record { is_set, fields } => (
            if *is_set { "RecordSet" } else { "Record" },
            builder.set(
                "fields",
                Value::Array(
                    fields
                        .iter()
                        .map(|field| {
                            Builder::new(None)
                                .set("name", text(field.name))
                                .set("value", expression(&field.value))
                                .set("location", Value::Location(field.location))
                                .build()
                        })
                        .collect(),
                ),
            ),
        ),
        ExpressionKind::Except { function, updates } => (
            "Except",
            builder.set("function", boxed(function)).set(
                "updates",
                Value::Array(
                    updates
                        .iter()
                        .map(|update| {
                            Builder::new(None)
                                .set(
                                    "path",
                                    Value::Array(
                                        update
                                            .path
                                            .iter()
                                            .map(|step| match step {
                                                ExceptPathStep::Field { name } => {
                                                    Builder::new(Some("Field")).set("name", text(name)).build()
                                                }
                                                ExceptPathStep::Index { args, tuple_range } => {
                                                    Builder::new(Some("Index"))
                                                        .set("args", expressions(args))
                                                        .set("tupleRange", Value::Range(*tuple_range))
                                                        .build()
                                                }
                                            })
                                            .collect(),
                                    ),
                                )
                                .set("value", expression(&update.value))
                                .set("range", Value::Range(update.range))
                                .build()
                        })
                        .collect(),
                ),
            ),
        ),
        ExpressionKind::ExceptAt => ("ExceptAt", builder),
        ExpressionKind::FunctionApplication { function, args } => (
            "FunctionApplication",
            builder.set("function", boxed(function)).set("args", expressions(args)),
        ),
        ExpressionKind::Bracket { args } => ("Bracket", builder.set("args", expressions(args))),
        ExpressionKind::FieldAccess { record, field } => (
            "FieldAccess",
            builder.set("record", boxed(record)).set("field", text(field)),
        ),
        ExpressionKind::Product { factors } => ("Product", builder.set("factors", expressions(factors))),
        ExpressionKind::Action { is_angle, action, subscript } => (
            if *is_angle { "AngleAction" } else { "BoxAction" },
            builder.set("action", boxed(action)).set("subscript", boxed(subscript)),
        ),
        ExpressionKind::Fairness { is_strong, subscript, action } => (
            if *is_strong { "StrongFairness" } else { "WeakFairness" },
            builder.set("subscript", boxed(subscript)).set("action", boxed(action)),
        ),
        ExpressionKind::Label { name, params, param_ranges, head, body } => (
            "Label",
            builder
                .set("name", text(name))
                .set("params", texts(params))
                .set("paramRanges", ranges(param_ranges))
                .set("head", Value::Range(*head))
                .set("body", boxed(body)),
        ),
        ExpressionKind::Subexpression { selectors, selector_ranges, argument_ranges } => (
            "Subexpression",
            builder
                .set("selectors", Value::Array(selectors.iter().map(selector).collect()))
                .set("selectorRanges", ranges(selector_ranges))
                .set(
                    "argumentRanges",
                    Value::Array(
                        argument_ranges
                            .iter()
                            .map(|range| match range {
                                Some(range) => Value::Range(*range),
                                None => Value::Undefined,
                            })
                            .collect(),
                    ),
                ),
        ),
    }
}

fn declaration(value: &Declaration<'_>) -> Value {
    Builder::new(None)
        .set("name", text(value.name))
        .set("arity", number(value.arity))
        .set("location", Value::Location(value.location))
        .build()
}

fn declarations(values: &[Declaration<'_>]) -> Value {
    Value::Array(values.iter().map(declaration).collect())
}

fn definition(value: &Definition<'_>) -> Value {
    match value {
        Definition::Operator(operator) => Builder::new(Some("Operator"))
            .set("name", text(operator.name))
            .set("params", declarations(&operator.params))
            .set_some("head", operator.head.map(Value::Range))
            .set("body", expression(&operator.body))
            .set_some("bodyRange", operator.body_range.map(Value::Range))
            .set("isLocal", Value::Boolean(operator.is_local))
            .set("isRecursive", Value::Boolean(operator.is_recursive))
            .set("location", Value::Location(operator.location))
            .build(),
        Definition::Function(function) => Builder::new(Some("Function"))
            .set("name", text(function.name))
            .set("bounds", bounds(&function.bounds))
            .set("body", expression(&function.body))
            .set("isLocal", Value::Boolean(function.is_local))
            .set("isRecursive", Value::Boolean(function.is_recursive))
            .set("location", Value::Location(function.location))
            .build(),
    }
}

fn instance(value: &Instance<'_>) -> Value {
    Builder::new(Some("Instance"))
        .set_some("name", value.name.map(text))
        .set("params", declarations(&value.params))
        .set("module", text(value.module))
        .set(
            "substitutions",
            Value::Array(
                value
                    .substitutions
                    .iter()
                    .map(|substitution| {
                        Builder::new(None)
                            .set("name", text(substitution.name))
                            .set("nameRange", Value::Range(substitution.name_range))
                            .set("expression", expression(&substitution.expression))
                            .build()
                    })
                    .collect(),
            ),
        )
        .set("isLocal", Value::Boolean(value.is_local))
        .set("location", Value::Location(value.location))
        .set("instanceRange", Value::Range(value.instance_range))
        .set_some("definitionRange", value.definition_range.map(Value::Range))
        .set_some("head", value.head.map(Value::Range))
        .build()
}

fn definition_unit(value: &DefinitionUnit<'_>) -> Value {
    match value {
        DefinitionUnit::Definition(value) => definition(value),
        DefinitionUnit::Instance(value) => instance(value),
    }
}

fn new_symbol(value: &NewSymbol<'_>) -> Value {
    Builder::new(Some("NewSymbol"))
        .set("name", text(value.name))
        .set("arity", number(value.arity))
        .set(
            "level",
            text(match value.level {
                SymbolLevel::Constant => "Constant",
                SymbolLevel::Variable => "Variable",
                SymbolLevel::State => "State",
                SymbolLevel::Action => "Action",
                SymbolLevel::Temporal => "Temporal",
            }),
        )
        .set_some("set", value.set.as_ref().map(expression))
        .set_some("nameRange", value.name_range.map(Value::Range))
        .set("location", Value::Location(value.location))
        .build()
}

fn assume_prove(value: &AssumeProve<'_>) -> Value {
    Builder::new(Some("AssumeProve"))
        .set_some(
            "label",
            value.label.as_ref().map(|label| {
                Builder::new(None)
                    .set("name", text(label.name))
                    .set("location", Value::Location(label.location))
                    .build()
            }),
        )
        .set_some("isBoxed", value.is_boxed.then_some(Value::Boolean(true)))
        .set_some("isProveBoxed", value.is_prove_boxed.then_some(Value::Boolean(true)))
        .set(
            "assumptions",
            Value::Array(
                value
                    .assumptions
                    .iter()
                    .map(|hypothesis| match hypothesis {
                        Hypothesis::Expression(value) => expression(value),
                        Hypothesis::NewSymbol(value) => new_symbol(value),
                        Hypothesis::AssumeProve(value) => assume_prove(value),
                    })
                    .collect(),
            ),
        )
        .set("conclusion", expression(&value.conclusion))
        .set("location", Value::Location(value.location))
        .build()
}

fn statement(value: &Statement<'_>) -> Value {
    match value {
        Statement::Expression(value) => expression(value),
        Statement::AssumeProve(value) => assume_prove(value),
    }
}

fn fact(value: &Fact<'_>) -> Value {
    match value {
        Fact::Expression(value) => expression(value),
        Fact::Module { name, location } => Builder::new(Some("ModuleFact"))
            .set("name", text(name))
            .set("location", Value::Location(*location))
            .build(),
    }
}

fn def_errors(values: &DefErrors<'_>) -> Value {
    Value::Map(
        values
            .iter()
            .map(|(index, errors)| {
                let errors = errors
                    .iter()
                    .map(|error| {
                        let location = &error.location;
                        Builder::new(None)
                            .set(
                                "location",
                                Builder::new(None)
                                    .set("file", text(location.file))
                                    .set("beginLine", number(location.begin_line as usize))
                                    .set("beginColumn", number(location.begin_column as usize))
                                    .set("endLine", number(location.end_line as usize))
                                    .set("endColumn", number(location.end_column as usize))
                                    .build(),
                            )
                            .set("message", text(&error.message))
                            .build()
                    })
                    .collect();
                (number(*index), Value::Array(errors))
            })
            .collect(),
    )
}

fn set_facts(builder: Builder, value: &Facts<'_>) -> Builder {
    builder
        .set("facts", Value::Array(value.facts.iter().map(fact).collect()))
        .set("defs", Value::Array(value.defs.iter().map(fact).collect()))
        .set_some("defErrors", value.def_errors.as_ref().map(def_errors))
}

fn use_or_hide(value: &UseOrHide<'_>) -> Value {
    let builder = Builder::new(Some(if value.is_hide { "Hide" } else { "Use" }))
        .set("isOnly", Value::Boolean(value.is_only));
    set_facts(builder, &value.facts)
        .set("keyword", Value::Range(value.keyword))
        .set("location", Value::Location(value.location))
        .build()
}

fn proof(value: &Proof<'_>) -> Value {
    match value {
        Proof::Obvious { keyword, location } => Builder::new(Some("Obvious"))
            .set("keyword", Value::Range(*keyword))
            .set("location", Value::Location(*location))
            .build(),
        Proof::Omitted { keyword, location } => Builder::new(Some("Omitted"))
            .set("keyword", Value::Range(*keyword))
            .set("location", Value::Location(*location))
            .build(),
        Proof::By { is_only, facts, keyword, location } => {
            let builder = Builder::new(Some("By")).set("isOnly", Value::Boolean(*is_only));
            set_facts(builder, facts)
                .set("keyword", Value::Range(*keyword))
                .set("location", Value::Location(*location))
                .build()
        }
        Proof::Steps { level, steps, location } => Builder::new(Some("Steps"))
            .set("level", Value::Number(*level))
            .set("steps", Value::Array(steps.iter().map(proof_step).collect()))
            .set("location", Value::Location(*location))
            .build(),
    }
}

fn step_body(value: &StepBody<'_>) -> Value {
    match value {
        StepBody::UseOrHide(value) => use_or_hide(value),
        StepBody::Instance(value) => instance(value),
        StepBody::Define { definitions, location } => Builder::new(Some("Define"))
            .set("definitions", Value::Array(definitions.iter().map(definition_unit).collect()))
            .set("location", Value::Location(*location))
            .build(),
        StepBody::Have(value) => Builder::new(Some("Have")).set("expression", expression(value)).build(),
        StepBody::Take { names, name_ranges, bounds: values } => Builder::new(Some("Take"))
            .set("names", texts(names))
            .set("nameRanges", ranges(name_ranges))
            .set("bounds", bounds(values))
            .build(),
        StepBody::Witness(values) => {
            Builder::new(Some("Witness")).set("expressions", expressions(values)).build()
        }
        StepBody::Pick { names, name_ranges, bounds: values, body } => Builder::new(Some("Pick"))
            .set("names", texts(names))
            .set("nameRanges", ranges(name_ranges))
            .set("bounds", bounds(values))
            .set("body", expression(body))
            .build(),
        StepBody::Case(value) => Builder::new(Some("Case")).set("expression", expression(value)).build(),
        StepBody::Assert { is_suffices, statement: value } => Builder::new(Some("Assert"))
            .set("isSuffices", Value::Boolean(*is_suffices))
            .set("statement", statement(value))
            .build(),
        StepBody::Qed => Builder::new(Some("Qed")).build(),
    }
}

fn proof_step(value: &ProofStep<'_>) -> Value {
    Builder::new(None)
        .set_some("name", value.name.as_deref().map(text))
        .set("token", text(value.token))
        .set("body", step_body(&value.body))
        .set("head", Value::Range(value.head))
        .set("statement", Value::Range(value.statement))
        .set_some("proof", value.proof.as_deref().map(proof))
        .set("location", Value::Location(value.location))
        .build()
}

fn theorem(value: &Theorem<'_>) -> Value {
    Builder::new(None)
        .set_some("name", value.name.map(text))
        .set("statement", statement(&value.statement))
        .set_some("proof", value.proof.as_ref().map(proof))
        .set("location", Value::Location(value.location))
        .build()
}

fn module(value: &Module<'_>) -> Value {
    let units = value
        .units
        .iter()
        .map(|unit| match unit {
            ModuleUnit::Constants { first, count, location } => Builder::new(Some("Constants"))
                .set("declarations", declarations(&value.constants[*first..first + count]))
                .set("location", Value::Location(*location))
                .build(),
            ModuleUnit::Variables { first, count, location } => Builder::new(Some("Variables"))
                .set("declarations", declarations(&value.variables[*first..first + count]))
                .set("location", Value::Location(*location))
                .build(),
            ModuleUnit::Recursive { declarations: values, location } => Builder::new(Some("Recursive"))
                .set("declarations", declarations(values))
                .set("location", Value::Location(*location))
                .build(),
            ModuleUnit::Definition(index) => Builder::new(Some("Definition"))
                .set("definition", definition(&value.definitions[*index]))
                .build(),
            ModuleUnit::Instance(index) => Builder::new(Some("Instance"))
                .set("instance", instance(&value.instances[*index]))
                .build(),
            ModuleUnit::Assumption(index) => {
                let assumption = &value.assumptions[*index];
                Builder::new(Some("Assumption"))
                    .set(
                        "assumption",
                        Builder::new(None)
                            .set_some("name", assumption.name.map(text))
                            .set("expression", expression(&assumption.expression))
                            .set("isAxiom", Value::Boolean(assumption.is_axiom))
                            .set("location", Value::Location(assumption.location))
                            .build(),
                    )
                    .build()
            }
            ModuleUnit::Theorem(index) => Builder::new(Some("Theorem"))
                .set("theorem", theorem(&value.theorems[*index]))
                .build(),
            ModuleUnit::Use(index) => {
                Builder::new(Some("Use")).set("use", use_or_hide(&value.uses[*index])).build()
            }
            ModuleUnit::Module(index) => Builder::new(Some("Module"))
                .set("module", module(&value.modules[*index]))
                .build(),
        })
        .collect();
    Builder::new(None)
        .set("name", text(value.name))
        .set("modules", Value::Array(value.modules.iter().map(module).collect()))
        .set("extends", texts(&value.extends))
        .set("extendsRanges", ranges(&value.extends_ranges))
        .set("constants", declarations(&value.constants))
        .set("variables", declarations(&value.variables))
        .set("definitions", Value::Array(value.definitions.iter().map(definition).collect()))
        .set("instances", Value::Array(value.instances.iter().map(instance).collect()))
        .set(
            "assumptions",
            Value::Array(
                value
                    .assumptions
                    .iter()
                    .map(|assumption| {
                        Builder::new(None)
                            .set_some("name", assumption.name.map(text))
                            .set("expression", expression(&assumption.expression))
                            .set("isAxiom", Value::Boolean(assumption.is_axiom))
                            .set("location", Value::Location(assumption.location))
                            .build()
                    })
                    .collect(),
            ),
        )
        .set("location", Value::Location(value.location))
        .set("theorems", Value::Array(value.theorems.iter().map(theorem).collect()))
        .set("uses", Value::Array(value.uses.iter().map(use_or_hide).collect()))
        .set("units", Value::Array(units))
        .set("hasRecursiveLet", Value::Boolean(value.has_recursive_let))
        .set("recordFields", texts(&value.record_fields))
        .build()
}

struct Printer<'tokens> {
    tokens: &'tokens [Token<'tokens>],
    out: String,
}

impl Printer<'_> {
    fn push_position(&mut self, index: i32, is_end: bool) {
        let token = usize::try_from(index).ok().and_then(|index| self.tokens.get(index));
        match token {
            Some(token) => {
                let column = if is_end { token.end_column } else { token.column };
                self.out.push_str(&format!("{}:{column}", token.line));
            }
            None => self.out.push_str("undefined:undefined"),
        }
    }

    fn push_range(&mut self, range: Range) {
        self.out.push('[');
        self.push_position(range.start, false);
        self.out.push('-');
        self.push_position(range.end, true);
        self.out.push(']');
    }

    fn push_value(&mut self, value: &Value, indent: usize) {
        match value {
            Value::Undefined => self.out.push_str("undefined"),
            Value::String(string) => push_json_string(&mut self.out, string),
            Value::Number(value) => self.out.push_str(&format_number(*value)),
            Value::Boolean(value) => self.out.push_str(if *value { "true" } else { "false" }),
            Value::Range(range) => self.push_range(*range),
            Value::Point(point) => self.out.push_str(&format!("@{}:{}", point.line, point.column)),
            Value::Location(location) => {
                self.out.push_str(&format!("@{}:{}", location.line, location.column));
                if let Some(range) = location.range.filter(|range| range.end >= 0) {
                    self.out.push(' ');
                    self.push_range(range);
                }
            }
            Value::Array(items) => {
                if items.is_empty() {
                    self.out.push_str("[]");
                    return;
                }
                self.out.push_str("[\n");
                for (index, item) in items.iter().enumerate() {
                    if index > 0 {
                        self.out.push('\n');
                    }
                    self.push_indent(indent + 1);
                    self.push_value(item, indent + 1);
                }
                self.out.push('\n');
                self.push_indent(indent);
                self.out.push(']');
            }
            Value::Map(entries) => {
                if entries.is_empty() {
                    self.out.push_str("Map{}");
                    return;
                }
                self.out.push_str("Map{\n");
                for (index, (key, item)) in entries.iter().enumerate() {
                    if index > 0 {
                        self.out.push('\n');
                    }
                    self.push_indent(indent + 1);
                    self.push_value(key, indent + 1);
                    self.out.push_str(" => ");
                    self.push_value(item, indent + 1);
                }
                self.out.push('\n');
                self.push_indent(indent);
                self.out.push('}');
            }
            Value::Object(entries) => {
                if entries.is_empty() {
                    self.out.push_str("{}");
                    return;
                }
                let mut sorted: Vec<&(&'static str, Value)> = entries.iter().collect();
                sorted.sort_by_key(|entry| entry.0);
                self.out.push_str("{\n");
                for (index, (key, item)) in sorted.into_iter().enumerate() {
                    if index > 0 {
                        self.out.push('\n');
                    }
                    self.push_indent(indent + 1);
                    self.out.push_str(key);
                    self.out.push_str(": ");
                    self.push_value(item, indent + 1);
                }
                self.out.push('\n');
                self.push_indent(indent);
                self.out.push('}');
            }
        }
    }

    fn push_indent(&mut self, indent: usize) {
        for _level in 0..indent {
            self.out.push(' ');
        }
    }
}

pub fn dump_result(result: &Result<ParsedModule<'_>, ParseError>) -> String {
    match result {
        Ok(parsed) => {
            let mut printer = Printer { tokens: &parsed.tokens, out: String::new() };
            printer.push_value(&module(&parsed.module), 0);
            printer.out.push('\n');
            printer.out
        }
        Err(ParseError::Syntax { message, failure }) => {
            let mut out = String::from("ERROR TlaSyntaxError ");
            push_json_string(&mut out, message);
            out.push_str("\nFAILURE ");
            match failure {
                Some(failure) => {
                    push_json_string(&mut out, &failure.reason);
                    out.push_str(&format!(" {}:{} {}", failure.line, failure.column, failure.is_end));
                }
                None => out.push_str("none"),
            }
            out.push('\n');
            out
        }
        Err(ParseError::Unsupported { message }) => format!("UNSUPPORTED {message}\n"),
    }
}
