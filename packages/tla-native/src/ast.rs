use std::borrow::Cow;

pub type Text<'src> = Cow<'src, str>;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Range {
    pub start: i32,
    pub end: i32,
}

#[derive(Clone, Copy, Debug)]
pub struct Location {
    pub line: u32,
    pub column: u32,
    pub range: Option<Range>,
}

#[derive(Clone, Copy, Debug)]
pub struct Point {
    pub line: u32,
    pub column: u32,
}

#[derive(Clone, Debug)]
pub struct Expression<'src> {
    pub kind: ExpressionKind<'src>,
    pub location: Location,
    pub parenthesized: Option<Range>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Junction {
    And,
    Or,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Quantifier {
    Forall,
    Exists,
}

#[derive(Clone, Debug)]
pub enum ExpressionKind<'src> {
    Number {
        value: f64,
        text: &'src str,
    },
    Decimal {
        text: String,
    },
    String {
        value: &'src str,
    },
    Identifier {
        name: Text<'src>,
        spelling: Option<&'src str>,
        selector_ranges: Option<Vec<Range>>,
    },
    Apply {
        operator: Text<'src>,
        spelling: Option<&'src str>,
        args: Vec<Expression<'src>>,
        argument_counts: Option<Vec<usize>>,
        arguments_range: Option<Range>,
        selector_ranges: Option<Vec<Range>>,
        argument_ranges: Option<Vec<Option<Range>>>,
    },
    OperatorReference {
        operator: &'src str,
        spelling: Option<&'src str>,
    },
    Lambda {
        params: Vec<&'src str>,
        param_ranges: Option<Vec<Range>>,
        body: Box<Expression<'src>>,
        operator: Option<&'src str>,
    },
    Junction {
        junction: Junction,
        operands: Vec<Expression<'src>>,
        is_bulleted: bool,
        prefix_ends: Option<Vec<Point>>,
    },
    Prime(Box<Expression<'src>>),
    Unchanged(Box<Expression<'src>>),
    Enabled(Box<Expression<'src>>),
    Always(Box<Expression<'src>>),
    Eventually(Box<Expression<'src>>),
    If {
        condition: Box<Expression<'src>>,
        consequent: Box<Expression<'src>>,
        alternative: Box<Expression<'src>>,
    },
    Case {
        arms: Vec<CaseArm<'src>>,
        other: Option<Box<Expression<'src>>>,
        other_range: Option<Range>,
    },
    Let {
        definitions: Vec<Definition<'src>>,
        instances: Option<Vec<Instance<'src>>>,
        recursive: Option<Vec<Declaration<'src>>>,
        body: Box<Expression<'src>>,
    },
    Quantified {
        quantifier: Quantifier,
        bounds: Vec<Bound<'src>>,
        body: Box<Expression<'src>>,
    },
    UnboundedQuantifier {
        quantifier: Quantifier,
        names: Vec<&'src str>,
        name_ranges: Vec<Range>,
        body: Box<Expression<'src>>,
        is_temporal: bool,
    },
    Choose {
        pattern: BoundPattern<'src>,
        set: Option<Box<Expression<'src>>>,
        body: Box<Expression<'src>>,
    },
    SetEnumeration {
        elements: Vec<Expression<'src>>,
    },
    SetFilter {
        bound: Box<Bound<'src>>,
        predicate: Box<Expression<'src>>,
    },
    SetMap {
        expression: Box<Expression<'src>>,
        bounds: Vec<Bound<'src>>,
    },
    Tuple {
        elements: Vec<Expression<'src>>,
    },
    FunctionConstruction {
        bounds: Vec<Bound<'src>>,
        body: Box<Expression<'src>>,
    },
    FunctionSet {
        domain: Box<Expression<'src>>,
        range: Box<Expression<'src>>,
    },
    Record {
        is_set: bool,
        fields: Vec<RecordField<'src>>,
    },
    Except {
        function: Box<Expression<'src>>,
        updates: Vec<ExceptUpdate<'src>>,
    },
    ExceptAt,
    FunctionApplication {
        function: Box<Expression<'src>>,
        args: Vec<Expression<'src>>,
    },
    Bracket {
        args: Vec<Expression<'src>>,
    },
    FieldAccess {
        record: Box<Expression<'src>>,
        field: &'src str,
    },
    Product {
        factors: Vec<Expression<'src>>,
    },
    Action {
        is_angle: bool,
        action: Box<Expression<'src>>,
        subscript: Box<Expression<'src>>,
    },
    Fairness {
        is_strong: bool,
        subscript: Box<Expression<'src>>,
        action: Box<Expression<'src>>,
    },
    Label {
        name: Text<'src>,
        params: Vec<&'src str>,
        param_ranges: Vec<Range>,
        head: Range,
        body: Box<Expression<'src>>,
    },
    Subexpression {
        selectors: Vec<Selector<'src>>,
        selector_ranges: Vec<Range>,
        argument_ranges: Vec<Option<Range>>,
    },
}

#[derive(Clone, Debug)]
pub struct CaseArm<'src> {
    pub condition: Expression<'src>,
    pub body: Expression<'src>,
}

#[derive(Clone, Debug)]
pub enum BoundPattern<'src> {
    Name { name: &'src str, ranges: Vec<Range> },
    Tuple { names: Vec<&'src str>, ranges: Vec<Range> },
}

#[derive(Clone, Debug)]
pub struct Bound<'src> {
    pub pattern: BoundPattern<'src>,
    pub set: Expression<'src>,
    pub shares_set: bool,
}

#[derive(Clone, Debug)]
pub struct RecordField<'src> {
    pub name: &'src str,
    pub value: Expression<'src>,
    pub location: Location,
}

#[derive(Clone, Debug)]
pub enum ExceptPathStep<'src> {
    Field { name: &'src str },
    Index { args: Vec<Expression<'src>>, tuple_range: Range },
}

#[derive(Clone, Debug)]
pub struct ExceptUpdate<'src> {
    pub path: Vec<ExceptPathStep<'src>>,
    pub value: Expression<'src>,
    pub range: Range,
}

#[derive(Clone, Debug)]
pub enum Operand<'src> {
    Number(f64),
    Symbol(&'src str),
}

#[derive(Clone, Debug)]
pub enum Selector<'src> {
    Name { name: Text<'src>, args: Vec<Expression<'src>> },
    Operand(Operand<'src>),
    Bound { args: Vec<Expression<'src>> },
    At,
    Colon,
}

#[derive(Clone, Debug)]
pub struct Declaration<'src> {
    pub name: &'src str,
    pub arity: usize,
    pub location: Location,
}

#[derive(Clone, Debug)]
pub struct OperatorDefinition<'src> {
    pub name: &'src str,
    pub params: Vec<Declaration<'src>>,
    pub head: Option<Range>,
    pub body: Expression<'src>,
    pub body_range: Option<Range>,
    pub is_local: bool,
    pub is_recursive: bool,
    pub location: Location,
}

#[derive(Clone, Debug)]
pub struct FunctionDefinition<'src> {
    pub name: &'src str,
    pub bounds: Vec<Bound<'src>>,
    pub body: Expression<'src>,
    pub is_local: bool,
    pub is_recursive: bool,
    pub location: Location,
}

#[derive(Clone, Debug)]
pub enum Definition<'src> {
    Operator(OperatorDefinition<'src>),
    Function(FunctionDefinition<'src>),
}

impl Definition<'_> {
    pub fn get_name(&self) -> &str {
        match self {
            Definition::Operator(definition) => definition.name,
            Definition::Function(definition) => definition.name,
        }
    }
}

#[derive(Clone, Debug)]
pub struct Substitution<'src> {
    pub name: &'src str,
    pub name_range: Range,
    pub expression: Expression<'src>,
}

#[derive(Clone, Debug)]
pub struct Instance<'src> {
    pub name: Option<&'src str>,
    pub params: Vec<Declaration<'src>>,
    pub module: &'src str,
    pub substitutions: Vec<Substitution<'src>>,
    pub is_local: bool,
    pub location: Location,
    pub instance_range: Range,
    pub definition_range: Option<Range>,
    pub head: Option<Range>,
}

#[derive(Clone, Debug)]
pub enum DefinitionUnit<'src> {
    Definition(Definition<'src>),
    Instance(Instance<'src>),
}

impl DefinitionUnit<'_> {
    pub fn get_location_mut(&mut self) -> &mut Location {
        match self {
            DefinitionUnit::Definition(Definition::Operator(definition)) => &mut definition.location,
            DefinitionUnit::Definition(Definition::Function(definition)) => &mut definition.location,
            DefinitionUnit::Instance(instance) => &mut instance.location,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SymbolLevel {
    Constant,
    Variable,
    State,
    Action,
    Temporal,
}

#[derive(Clone, Debug)]
pub struct NewSymbol<'src> {
    pub name: &'src str,
    pub arity: usize,
    pub level: SymbolLevel,
    pub set: Option<Expression<'src>>,
    pub name_range: Option<Range>,
    pub location: Location,
}

#[derive(Clone, Debug)]
pub struct AssumeProveLabel<'src> {
    pub name: &'src str,
    pub location: Location,
}

#[derive(Clone, Debug)]
pub enum Hypothesis<'src> {
    Expression(Expression<'src>),
    NewSymbol(NewSymbol<'src>),
    AssumeProve(AssumeProve<'src>),
}

#[derive(Clone, Debug)]
pub struct AssumeProve<'src> {
    pub label: Option<AssumeProveLabel<'src>>,
    pub is_boxed: bool,
    pub is_prove_boxed: bool,
    pub assumptions: Vec<Hypothesis<'src>>,
    pub conclusion: Expression<'src>,
    pub location: Location,
}

#[derive(Clone, Debug)]
pub enum Statement<'src> {
    Expression(Expression<'src>),
    AssumeProve(AssumeProve<'src>),
}

#[derive(Clone, Debug)]
pub enum Fact<'src> {
    Expression(Expression<'src>),
    Module { name: &'src str, location: Location },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SanyLocation<'src> {
    pub file: &'src str,
    pub begin_line: u32,
    pub begin_column: u32,
    pub end_line: u32,
    pub end_column: u32,
}

#[derive(Clone, Debug)]
pub struct DefEntryError<'src> {
    pub location: SanyLocation<'src>,
    pub message: String,
}

pub type DefErrors<'src> = Vec<(usize, Vec<DefEntryError<'src>>)>;

#[derive(Clone, Debug)]
pub struct Facts<'src> {
    pub facts: Vec<Fact<'src>>,
    pub defs: Vec<Fact<'src>>,
    pub def_errors: Option<DefErrors<'src>>,
}

#[derive(Clone, Debug)]
pub struct UseOrHide<'src> {
    pub is_hide: bool,
    pub is_only: bool,
    pub facts: Facts<'src>,
    pub keyword: Range,
    pub location: Location,
}

#[derive(Clone, Debug)]
pub enum Proof<'src> {
    Obvious { keyword: Range, location: Location },
    Omitted { keyword: Range, location: Location },
    By { is_only: bool, facts: Facts<'src>, keyword: Range, location: Location },
    Steps { level: f64, steps: Vec<ProofStep<'src>>, location: Location },
}

impl Proof<'_> {
    pub fn get_location_mut(&mut self) -> &mut Location {
        match self {
            Proof::Obvious { location, .. }
            | Proof::Omitted { location, .. }
            | Proof::By { location, .. }
            | Proof::Steps { location, .. } => location,
        }
    }
}

#[derive(Clone, Debug)]
pub enum StepBody<'src> {
    UseOrHide(UseOrHide<'src>),
    Instance(Instance<'src>),
    Define { definitions: Vec<DefinitionUnit<'src>>, location: Location },
    Have(Expression<'src>),
    Take { names: Vec<&'src str>, name_ranges: Vec<Range>, bounds: Vec<Bound<'src>> },
    Witness(Vec<Expression<'src>>),
    Pick {
        names: Vec<&'src str>,
        name_ranges: Vec<Range>,
        bounds: Vec<Bound<'src>>,
        body: Expression<'src>,
    },
    Case(Expression<'src>),
    Assert { is_suffices: bool, statement: Statement<'src> },
    Qed,
}

#[derive(Clone, Debug)]
pub struct ProofStep<'src> {
    pub name: Option<String>,
    pub token: &'src str,
    pub body: StepBody<'src>,
    pub head: Range,
    pub statement: Range,
    pub proof: Option<Box<Proof<'src>>>,
    pub location: Location,
}

#[derive(Clone, Debug)]
pub struct Theorem<'src> {
    pub name: Option<&'src str>,
    pub statement: Statement<'src>,
    pub proof: Option<Proof<'src>>,
    pub location: Location,
}

#[derive(Clone, Debug)]
pub struct Assumption<'src> {
    pub name: Option<&'src str>,
    pub expression: Expression<'src>,
    pub is_axiom: bool,
    pub location: Location,
}

#[derive(Clone, Debug)]
pub enum ModuleUnit<'src> {
    Constants { first: usize, count: usize, location: Location },
    Variables { first: usize, count: usize, location: Location },
    Recursive { declarations: Vec<Declaration<'src>>, location: Location },
    Definition(usize),
    Instance(usize),
    Assumption(usize),
    Theorem(usize),
    Use(usize),
    Module(usize),
}

#[derive(Clone, Debug)]
pub struct Module<'src> {
    pub name: &'src str,
    pub modules: Vec<Module<'src>>,
    pub extends: Vec<&'src str>,
    pub extends_ranges: Vec<Range>,
    pub constants: Vec<Declaration<'src>>,
    pub variables: Vec<Declaration<'src>>,
    pub definitions: Vec<Definition<'src>>,
    pub instances: Vec<Instance<'src>>,
    pub assumptions: Vec<Assumption<'src>>,
    pub location: Location,
    pub theorems: Vec<Theorem<'src>>,
    pub uses: Vec<UseOrHide<'src>>,
    pub units: Vec<ModuleUnit<'src>>,
    pub has_recursive_let: bool,
    pub record_fields: Vec<&'src str>,
}
