use std::collections::HashMap;
use std::rc::Rc;

use super::compile::{Level, Node};
use super::errors::{tlc_error, CheckResult};
use super::eval::Env;
use super::typed::TypedCheck;

pub struct LiveState {
    pub node: &'static Node,
    pub env: Env,
    pub typed: TypedCheck,
}

pub struct LiveEnabled {
    pub step: &'static Node,
    pub env: Env,
    pub typed: TypedCheck,
}

pub struct LiveAction {
    pub node: &'static Node,
    pub subscript: Option<&'static Node>,
    pub subscript_variables: Option<Vec<usize>>,
    pub env: Env,
    pub enabled: Option<Live>,
    pub typed: TypedCheck,
}

pub enum LiveExpression {
    Boolean(bool),
    State(LiveState),
    Enabled(LiveEnabled),
    Action(LiveAction),
    Not(Live),
    Always(Live),
    Eventually(Live),
    Next(Live),
    And(Vec<Live>),
    Or(Vec<Live>),
}

pub type Live = Rc<LiveExpression>;

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum UnaryKind {
    Not,
    Always,
    Eventually,
    Next,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum JunctionKind {
    And,
    Or,
}

pub struct TableauNode {
    pub particle: Vec<Live>,
    pub successors: Vec<usize>,
    pub state_predicates: Vec<Live>,
}

pub struct Tableau {
    pub nodes: Vec<TableauNode>,
    pub initial_count: usize,
}

pub struct ErrorModel {
    pub eventually_always: Vec<usize>,
    pub infinitely_often_states: Vec<usize>,
    pub infinitely_often_actions: Vec<usize>,
}

pub struct Solution {
    pub tableau: Option<Tableau>,
    pub promises: Vec<Live>,
    pub state_checks: Vec<Live>,
    pub action_checks: Vec<Live>,
    pub action_keys: Vec<Rc<str>>,
    pub models: Vec<ErrorModel>,
    term_keys: Rc<TermKeys>,
}

impl Solution {
    pub fn is_fulfilling(&self, particle: &[Live], promise: &Live) -> bool {
        let LiveExpression::Eventually(body) = &**promise else {
            return true;
        };
        !is_member(particle, promise, &self.term_keys) || is_member(particle, body, &self.term_keys)
    }
}

#[derive(Default)]
struct Classification {
    eventually_always: Vec<Live>,
    infinitely_often_states: Vec<Live>,
    infinitely_often_actions: Vec<Live>,
    formulas: Vec<Live>,
}

struct SolutionGroup {
    formula: Option<Live>,
    classifications: Vec<Classification>,
}

struct Triple {
    whole: Live,
    first: Live,
    second: Live,
}

const MAXIMUM_DISJUNCTS: u64 = 2147483647;

pub fn create_boolean(is_true: bool) -> Live {
    Rc::new(LiveExpression::Boolean(is_true))
}

fn is_atom(expression: &LiveExpression) -> bool {
    matches!(expression, LiveExpression::State(_) | LiveExpression::Enabled(_) | LiveExpression::Action(_))
}

fn is_state_atom(expression: &LiveExpression) -> bool {
    matches!(expression, LiveExpression::State(_) | LiveExpression::Enabled(_) | LiveExpression::Boolean(_))
}

pub fn create_unary(kind: UnaryKind, body: Live) -> Live {
    Rc::new(match kind {
        UnaryKind::Not => LiveExpression::Not(body),
        UnaryKind::Always => LiveExpression::Always(body),
        UnaryKind::Eventually => LiveExpression::Eventually(body),
        UnaryKind::Next => LiveExpression::Next(body),
    })
}

fn get_unary(expression: &LiveExpression) -> Option<(UnaryKind, &Live)> {
    match expression {
        LiveExpression::Not(body) => Some((UnaryKind::Not, body)),
        LiveExpression::Always(body) => Some((UnaryKind::Always, body)),
        LiveExpression::Eventually(body) => Some((UnaryKind::Eventually, body)),
        LiveExpression::Next(body) => Some((UnaryKind::Next, body)),
        _ => None,
    }
}

fn get_junction(expression: &LiveExpression) -> Option<(JunctionKind, &[Live])> {
    match expression {
        LiveExpression::And(operands) => Some((JunctionKind::And, operands)),
        LiveExpression::Or(operands) => Some((JunctionKind::Or, operands)),
        _ => None,
    }
}

fn create_raw_junction(kind: JunctionKind, operands: Vec<Live>) -> Live {
    Rc::new(match kind {
        JunctionKind::And => LiveExpression::And(operands),
        JunctionKind::Or => LiveExpression::Or(operands),
    })
}

pub fn create_pair(kind: JunctionKind, left: Live, right: Live) -> Live {
    create_raw_junction(kind, vec![left, right])
}

fn flatten_junction(kind: JunctionKind, operands: &[Live], flattened: &mut Vec<Live>) {
    for operand in operands {
        match get_junction(operand) {
            Some((inner, inner_operands)) if inner == kind => flatten_junction(kind, inner_operands, flattened),
            _ => flattened.push(operand.clone()),
        }
    }
}

pub fn create_junction(kind: JunctionKind, operands: Vec<Live>) -> Live {
    let mut flattened = Vec::with_capacity(operands.len());
    flatten_junction(kind, &operands, &mut flattened);
    create_raw_junction(kind, flattened)
}

pub fn get_live_level(expression: &LiveExpression) -> Level {
    match expression {
        LiveExpression::Boolean(_) => Level::Constant,
        LiveExpression::State(_) | LiveExpression::Enabled(_) => Level::State,
        LiveExpression::Action(_) | LiveExpression::Next(_) => Level::Action,
        LiveExpression::Not(body) => get_live_level(body),
        LiveExpression::Always(_) | LiveExpression::Eventually(_) => Level::Temporal,
        LiveExpression::And(operands) | LiveExpression::Or(operands) => {
            operands.iter().fold(Level::Constant, |level, operand| level.max(get_live_level(operand)))
        }
    }
}

fn contains_action(expression: &LiveExpression) -> bool {
    match expression {
        LiveExpression::Action(_) => true,
        LiveExpression::Boolean(_) | LiveExpression::State(_) | LiveExpression::Enabled(_) => false,
        LiveExpression::Not(body) | LiveExpression::Always(body) | LiveExpression::Eventually(body) | LiveExpression::Next(body) => {
            contains_action(body)
        }
        LiveExpression::And(operands) | LiveExpression::Or(operands) => operands.iter().any(|operand| contains_action(operand)),
    }
}

#[derive(Default)]
pub struct TermKeys {
    keys: std::cell::RefCell<HashMap<*const LiveExpression, (Live, Rc<str>)>>,
    atom_count: std::cell::Cell<usize>,
}

impl TermKeys {
    fn get(&self, expression: &Live) -> Rc<str> {
        if let Some((_, key)) = self.keys.borrow().get(&Rc::as_ptr(expression)) {
            return key.clone();
        }
        let key: Rc<str> = match &**expression {
            LiveExpression::Boolean(value) => Rc::from(value.to_string()),
            LiveExpression::State(_) | LiveExpression::Enabled(_) | LiveExpression::Action(_) => {
                let count = self.atom_count.get();
                self.atom_count.set(count + 1);
                Rc::from(format!("#{count}"))
            }
            LiveExpression::And(operands) | LiveExpression::Or(operands) => {
                let name = if matches!(&**expression, LiveExpression::And(_)) { "And" } else { "Or" };
                let parts: Vec<Rc<str>> = operands.iter().map(|operand| self.get(operand)).collect();
                Rc::from(format!("{name}({})", parts.join(",")))
            }
            LiveExpression::Not(body) => Rc::from(format!("Not({})", self.get(body))),
            LiveExpression::Always(body) => Rc::from(format!("Always({})", self.get(body))),
            LiveExpression::Eventually(body) => Rc::from(format!("Eventually({})", self.get(body))),
            LiveExpression::Next(body) => Rc::from(format!("Next({})", self.get(body))),
        };
        self.keys.borrow_mut().insert(Rc::as_ptr(expression), (expression.clone(), key.clone()));
        key
    }
}

fn is_equal(left: &Live, right: &Live, term_keys: &TermKeys) -> bool {
    Rc::ptr_eq(left, right) || term_keys.get(left) == term_keys.get(right)
}

fn is_member(items: &[Live], expression: &Live, term_keys: &TermKeys) -> bool {
    let key = term_keys.get(expression);
    items.iter().any(|item| Rc::ptr_eq(item, expression) || term_keys.get(item) == key)
}

fn get_dual(kind: JunctionKind) -> JunctionKind {
    if kind == JunctionKind::And {
        JunctionKind::Or
    } else {
        JunctionKind::And
    }
}

fn push_negation(expression: &Live, is_negated: bool) -> Live {
    match &**expression {
        LiveExpression::Boolean(value) => {
            if is_negated {
                create_boolean(!value)
            } else {
                expression.clone()
            }
        }
        LiveExpression::State(_) | LiveExpression::Enabled(_) | LiveExpression::Action(_) | LiveExpression::Next(_) => {
            if is_negated {
                create_unary(UnaryKind::Not, expression.clone())
            } else {
                expression.clone()
            }
        }
        LiveExpression::Not(body) => push_negation(body, !is_negated),
        LiveExpression::And(operands) | LiveExpression::Or(operands) => {
            let kind = get_junction(expression).map_or(JunctionKind::And, |junction| junction.0);
            create_junction(
                if is_negated { get_dual(kind) } else { kind },
                operands.iter().map(|operand| push_negation(operand, is_negated)).collect(),
            )
        }
        LiveExpression::Always(body) | LiveExpression::Eventually(body) => {
            let is_always = matches!(&**expression, LiveExpression::Always(_));
            let kind = if is_negated == is_always { UnaryKind::Eventually } else { UnaryKind::Always };
            create_unary(kind, push_negation(body, is_negated))
        }
    }
}

fn negate(expression: &Live) -> Live {
    match &**expression {
        LiveExpression::Boolean(value) => create_boolean(!value),
        LiveExpression::Not(body) => body.clone(),
        LiveExpression::And(operands) => create_junction(JunctionKind::Or, operands.iter().map(negate).collect()),
        LiveExpression::Or(operands) => create_junction(JunctionKind::And, operands.iter().map(negate).collect()),
        LiveExpression::Always(body) => create_unary(UnaryKind::Eventually, negate(body)),
        LiveExpression::Eventually(body) => create_unary(UnaryKind::Always, negate(body)),
        _ => create_unary(UnaryKind::Not, expression.clone()),
    }
}

fn simplify(expression: &Live) -> Live {
    match &**expression {
        LiveExpression::And(operands) | LiveExpression::Or(operands) => {
            let kind = get_junction(expression).map_or(JunctionKind::And, |junction| junction.0);
            let is_absorbing = kind == JunctionKind::Or;
            let mut simplified_operands = vec![];
            for operand in operands {
                let simplified = simplify(operand);
                match &*simplified {
                    LiveExpression::Boolean(value) => {
                        if *value == is_absorbing {
                            return create_boolean(is_absorbing);
                        }
                    }
                    _ => simplified_operands.push(simplified),
                }
            }
            if simplified_operands.is_empty() {
                return create_boolean(!is_absorbing);
            }
            if simplified_operands.len() == 1 {
                return simplified_operands.pop().unwrap_or_else(|| create_boolean(true));
            }
            create_junction(kind, simplified_operands)
        }
        LiveExpression::Not(body) => {
            let body = simplify(body);
            match &*body {
                LiveExpression::Boolean(value) => create_boolean(!value),
                _ => create_unary(UnaryKind::Not, body),
            }
        }
        LiveExpression::Always(body) | LiveExpression::Eventually(body) => {
            let kind = get_unary(expression).map_or(UnaryKind::Always, |unary| unary.0);
            let body = simplify(body);
            let inner = match get_unary(&body) {
                Some((inner_kind, inner_body)) if inner_kind == kind => inner_body.clone(),
                _ => body.clone(),
            };
            create_unary(kind, inner)
        }
        _ => expression.clone(),
    }
}

fn get_infinitely_often_body(expression: &LiveExpression) -> Option<&Live> {
    match expression {
        LiveExpression::Always(body) => match &**body {
            LiveExpression::Eventually(inner) => Some(inner),
            _ => None,
        },
        _ => None,
    }
}

fn to_disjunctive_normal_form(expression: &Live) -> CheckResult<Live> {
    match &**expression {
        LiveExpression::And(operands) => {
            let mut items: Vec<Live> = vec![];
            let mut total: u64 = 1;
            for operand in operands {
                let normal = to_disjunctive_normal_form(operand)?;
                if let LiveExpression::And(inner) = &*normal {
                    items.extend(inner.iter().cloned());
                    continue;
                }
                if let LiveExpression::Or(inner) = &*normal {
                    total *= inner.len() as u64;
                    if total > MAXIMUM_DISJUNCTS {
                        return Err(tlc_error(
                            "TLC cannot handle the temporal formula because it exceeds the maximum supported size in disjunctive normal form.",
                        ));
                    }
                }
                items.push(normal);
            }
            if total == 1 {
                return Ok(Rc::new(LiveExpression::And(items)));
            }
            let total = total as usize;
            let mut conjunctions: Vec<Vec<Live>> = (0..total).map(|_| vec![]).collect();
            let mut groups = 1usize;
            let mut repeat = total;
            for item in &items {
                let LiveExpression::Or(item_operands) = &**item else {
                    for conjunction in conjunctions.iter_mut() {
                        conjunction.push(item.clone());
                    }
                    continue;
                };
                repeat /= item_operands.len();
                let mut position = 0;
                for _group in 0..groups {
                    for operand in item_operands {
                        for _copy in 0..repeat {
                            conjunctions[position].push(operand.clone());
                            position += 1;
                        }
                    }
                }
                groups *= item_operands.len();
            }
            Ok(Rc::new(LiveExpression::Or(
                conjunctions.into_iter().map(|conjunction| create_junction(JunctionKind::And, conjunction)).collect(),
            )))
        }
        LiveExpression::Or(operands) => {
            let mut infinitely_often: Vec<Live> = vec![];
            let mut disjuncts: Vec<Live> = vec![];
            for operand in operands {
                let normal = to_disjunctive_normal_form(operand)?;
                let items: Vec<Live> = match &*normal {
                    LiveExpression::Or(inner) => inner.clone(),
                    _ => vec![normal.clone()],
                };
                for item in items {
                    match get_infinitely_often_body(&item) {
                        Some(body) => infinitely_often.push(body.clone()),
                        None => disjuncts.push(item),
                    }
                }
            }
            if !infinitely_often.is_empty() {
                let body = if infinitely_often.len() == 1 {
                    infinitely_often[0].clone()
                } else {
                    create_junction(JunctionKind::Or, infinitely_often)
                };
                disjuncts.push(create_unary(UnaryKind::Always, create_unary(UnaryKind::Eventually, body)));
            }
            Ok(create_junction(JunctionKind::Or, disjuncts))
        }
        LiveExpression::Not(body) => {
            if is_atom(body) {
                Ok(expression.clone())
            } else {
                to_disjunctive_normal_form(&negate(body))
            }
        }
        _ => Ok(expression.clone()),
    }
}

fn flatten_single_junctions(expression: &Live) -> Live {
    match &**expression {
        LiveExpression::And(operands) | LiveExpression::Or(operands) => {
            if operands.len() == 1 {
                return flatten_single_junctions(&operands[0]);
            }
            let kind = get_junction(expression).map_or(JunctionKind::And, |junction| junction.0);
            create_junction(kind, operands.iter().map(flatten_single_junctions).collect())
        }
        LiveExpression::Not(body) => match &**body {
            LiveExpression::Not(inner) => flatten_single_junctions(inner),
            _ => create_unary(UnaryKind::Not, flatten_single_junctions(body)),
        },
        LiveExpression::Always(body) | LiveExpression::Eventually(body) | LiveExpression::Next(body) => {
            let kind = get_unary(expression).map_or(UnaryKind::Always, |unary| unary.0);
            create_unary(kind, flatten_single_junctions(body))
        }
        _ => expression.clone(),
    }
}

fn make_binary(expression: &Live) -> Live {
    match &**expression {
        LiveExpression::And(operands) | LiveExpression::Or(operands) => {
            if operands.len() == 1 {
                return make_binary(&operands[0]);
            }
            let kind = get_junction(expression).map_or(JunctionKind::And, |junction| junction.0);
            let middle = operands.len() / 2;
            create_pair(
                kind,
                make_binary(&create_junction(kind, operands[..middle].to_vec())),
                make_binary(&create_junction(kind, operands[middle..].to_vec())),
            )
        }
        LiveExpression::Not(body) | LiveExpression::Always(body) | LiveExpression::Eventually(body) | LiveExpression::Next(body) => {
            let kind = get_unary(expression).map_or(UnaryKind::Not, |unary| unary.0);
            create_unary(kind, make_binary(body))
        }
        _ => expression.clone(),
    }
}

fn extract_promises(expression: &Live, promises: &mut Vec<Live>, term_keys: &TermKeys) {
    if matches!(&**expression, LiveExpression::Eventually(_)) && !is_member(promises, expression, term_keys) {
        promises.push(expression.clone());
    }
    if let Some((_, body)) = get_unary(expression) {
        extract_promises(body, promises, term_keys);
    }
    if let Some((_, operands)) = get_junction(expression) {
        for operand in operands {
            extract_promises(operand, promises, term_keys);
        }
    }
}

fn get_positive_closure(terms: &[Live]) -> CheckResult<Vec<Live>> {
    let mut pending: Vec<Live> = terms.to_vec();
    let mut closure: Vec<Live> = vec![];
    while let Some(term) = pending.pop() {
        match &*term {
            LiveExpression::Not(body) => pending.push(body.clone()),
            LiveExpression::Next(body) => {
                closure.push(term.clone());
                pending.push(body.clone());
            }
            LiveExpression::Always(body) | LiveExpression::Eventually(body) => {
                closure.push(term.clone());
                closure.push(create_unary(UnaryKind::Next, term.clone()));
                pending.push(body.clone());
            }
            LiveExpression::And(operands) | LiveExpression::Or(operands) => {
                pending.extend(operands.iter().cloned());
                closure.push(term.clone());
            }
            LiveExpression::Action(_) => {
                return Err(tlc_error("TLC encountered actions while constructing the tableau"));
            }
            _ => closure.push(term.clone()),
        }
    }
    Ok(closure)
}

fn get_expansion(term: &Live, repeated: UnaryKind, junction: JunctionKind) -> Option<(Live, Live)> {
    if let Some((kind, body)) = get_unary(term) {
        if kind == repeated {
            return Some((body.clone(), create_unary(UnaryKind::Next, term.clone())));
        }
    }
    if let Some((kind, operands)) = get_junction(term) {
        if kind == junction {
            return Some((operands[0].clone(), operands[1].clone()));
        }
    }
    None
}

fn get_triples(closure: &[Live], repeated: UnaryKind, junction: JunctionKind) -> Vec<Triple> {
    closure
        .iter()
        .filter_map(|term| {
            get_expansion(term, repeated, junction).map(|(first, second)| Triple { whole: term.clone(), first, second })
        })
        .collect()
}

#[derive(Clone)]
struct Particle {
    terms: Vec<Live>,
    bits: Vec<u32>,
}

struct TermIds<'k> {
    term_keys: &'k TermKeys,
    ids: HashMap<Rc<str>, usize>,
}

impl TermIds<'_> {
    fn get(&mut self, term: &Live) -> usize {
        let key = self.term_keys.get(term);
        let size = self.ids.len();
        *self.ids.entry(key).or_insert(size)
    }
}

fn has_bit(bits: &[u32], id: usize) -> bool {
    bits.get(id >> 5).is_some_and(|word| (word >> (id & 31)) & 1 == 1)
}

fn set_bit(bits: &mut Vec<u32>, id: usize) {
    while bits.len() <= id >> 5 {
        bits.push(0);
    }
    bits[id >> 5] |= 1 << (id & 31);
}

fn get_particle_key(particle: &Particle) -> Vec<u32> {
    let mut end = particle.bits.len();
    while end > 0 && particle.bits[end - 1] == 0 {
        end -= 1;
    }
    particle.bits[..end].to_vec()
}

fn union_particles(left: Vec<Particle>, right: Vec<Particle>) -> Vec<Particle> {
    let right_keys: Vec<Vec<u32>> = right.iter().map(get_particle_key).collect();
    let mut union: Vec<Particle> =
        left.into_iter().filter(|particle| !right_keys.contains(&get_particle_key(particle))).collect();
    union.extend(right);
    union
}

struct IdTriple {
    whole: Live,
    first: Live,
    second: Live,
    whole_id: usize,
    first_id: usize,
    second_id: usize,
}

struct ParticleClosure<'i, 'k> {
    get_id: &'i mut TermIds<'k>,
    alphas: Vec<IdTriple>,
    betas: Vec<IdTriple>,
    alpha_of: HashMap<usize, usize>,
    beta_of: HashMap<usize, usize>,
}

impl ParticleClosure<'_, '_> {
    fn is_inner_member(&mut self, particle: &Particle, term: &Live) -> bool {
        has_bit(&particle.bits, self.get_id.get(term))
    }

    fn extend(&mut self, particle: &Particle, term: &Live) -> Particle {
        let mut bits = particle.bits.clone();
        set_bit(&mut bits, self.get_id.get(term));
        let mut terms = particle.terms.clone();
        terms.push(term.clone());
        Particle { terms, bits }
    }

    fn is_locally_consistent(&mut self, particle: &Particle) -> bool {
        for term in &particle.terms {
            if let LiveExpression::Not(body) = &**term {
                if is_state_atom(body) && self.is_inner_member(particle, body) {
                    return false;
                }
            }
        }
        true
    }

    fn expand_beta(&mut self, particle: Particle) -> Vec<Particle> {
        for term in particle.terms.clone() {
            let id = self.get_id.get(&term);
            let Some(&beta) = self.beta_of.get(&id) else {
                continue;
            };
            let (first_id, second_id) = (self.betas[beta].first_id, self.betas[beta].second_id);
            if has_bit(&particle.bits, first_id) || has_bit(&particle.bits, second_id) {
                continue;
            }
            let first = self.betas[beta].first.clone();
            let second = self.betas[beta].second.clone();
            let left_particle = self.extend(&particle, &first);
            let left = self.expand(left_particle);
            let right_particle = self.extend(&particle, &second);
            let right = self.expand(right_particle);
            return union_particles(left, right);
        }
        let beta = self.betas.iter().position(|triple| {
            (has_bit(&particle.bits, triple.first_id) || has_bit(&particle.bits, triple.second_id))
                && !has_bit(&particle.bits, triple.whole_id)
        });
        match beta {
            Some(beta) => {
                let whole = self.betas[beta].whole.clone();
                let extended = self.extend(&particle, &whole);
                self.expand(extended)
            }
            None => vec![particle],
        }
    }

    fn expand(&mut self, particle: Particle) -> Vec<Particle> {
        if !self.is_locally_consistent(&particle) {
            return vec![];
        }
        let mut expanded = particle.clone();
        let mut index = 0;
        while index < expanded.terms.len() {
            let id = self.get_id.get(&expanded.terms[index]);
            if let Some(&alpha) = self.alpha_of.get(&id) {
                let (first_id, second_id) = (self.alphas[alpha].first_id, self.alphas[alpha].second_id);
                if !has_bit(&expanded.bits, first_id) {
                    let first = self.alphas[alpha].first.clone();
                    expanded.terms.push(first.clone());
                    let first_term_id = self.get_id.get(&first);
                    set_bit(&mut expanded.bits, first_term_id);
                }
                if !has_bit(&expanded.bits, second_id) {
                    let second = self.alphas[alpha].second.clone();
                    expanded.terms.push(second.clone());
                    let second_term_id = self.get_id.get(&second);
                    set_bit(&mut expanded.bits, second_term_id);
                }
            }
            index += 1;
        }
        let mut is_changed = true;
        while is_changed {
            is_changed = false;
            for alpha in 0..self.alphas.len() {
                let triple = &self.alphas[alpha];
                let is_implied = has_bit(&expanded.bits, triple.first_id)
                    && has_bit(&expanded.bits, triple.second_id)
                    && !has_bit(&expanded.bits, triple.whole_id);
                if is_implied {
                    let whole = triple.whole.clone();
                    expanded.terms.push(whole.clone());
                    let whole_id = self.get_id.get(&whole);
                    set_bit(&mut expanded.bits, whole_id);
                    is_changed = true;
                }
            }
        }
        if expanded.terms.len() > particle.terms.len() && !self.is_locally_consistent(&expanded) {
            return vec![];
        }
        self.expand_beta(expanded)
    }
}

fn get_particle_closure(terms: Vec<Live>, get_id: &mut TermIds) -> CheckResult<Vec<Particle>> {
    let closure = get_positive_closure(&terms)?;
    let with_ids = |triples: Vec<Triple>, get_id: &mut TermIds| -> Vec<IdTriple> {
        triples
            .into_iter()
            .map(|triple| {
                let whole_id = get_id.get(&triple.whole);
                let first_id = get_id.get(&triple.first);
                let second_id = get_id.get(&triple.second);
                IdTriple { whole: triple.whole, first: triple.first, second: triple.second, whole_id, first_id, second_id }
            })
            .collect()
    };
    let alphas = with_ids(get_triples(&closure, UnaryKind::Always, JunctionKind::And), get_id);
    let betas = with_ids(get_triples(&closure, UnaryKind::Eventually, JunctionKind::Or), get_id);
    let mut alpha_of = HashMap::new();
    for (position, triple) in alphas.iter().enumerate() {
        alpha_of.insert(triple.whole_id, position);
    }
    let mut beta_of = HashMap::new();
    for (position, triple) in betas.iter().enumerate() {
        beta_of.insert(triple.whole_id, position);
    }
    let mut initial = Particle { terms: terms.clone(), bits: vec![] };
    for term in &terms {
        let id = get_id.get(term);
        set_bit(&mut initial.bits, id);
    }
    let mut particle_closure = ParticleClosure { get_id, alphas, betas, alpha_of, beta_of };
    Ok(particle_closure.expand(initial))
}

fn create_tableau_node(particle: Vec<Live>) -> TableauNode {
    // Constant terms count even for TLC 1.7.4, whose FALSE terms yield a bogus counterexample (tlaplus#604).
    let state_predicates = particle.iter().filter(|term| get_live_level(term) <= Level::State).cloned().collect();
    TableauNode { particle, successors: vec![], state_predicates }
}

fn create_tableau(formula: &Live, term_keys: &TermKeys) -> CheckResult<Tableau> {
    let mut get_id = TermIds { term_keys, ids: HashMap::new() };
    let particles = get_particle_closure(vec![formula.clone()], &mut get_id)?;
    let mut nodes: Vec<TableauNode> = particles.iter().map(|particle| create_tableau_node(particle.terms.clone())).collect();
    let initial_count = nodes.len();
    let mut indices: HashMap<Vec<u32>, usize> = HashMap::new();
    for (index, particle) in particles.iter().enumerate() {
        indices.entry(get_particle_key(particle)).or_insert(index);
    }
    let mut index = 0;
    while index < nodes.len() {
        let implied: Vec<Live> = nodes[index]
            .particle
            .iter()
            .filter_map(|term| match &**term {
                LiveExpression::Next(body) => Some(body.clone()),
                _ => None,
            })
            .collect();
        for particle in get_particle_closure(implied, &mut get_id)? {
            let key = get_particle_key(&particle);
            let existing = indices.get(&key).copied();
            if existing.is_none() {
                indices.insert(key, nodes.len());
                nodes.push(create_tableau_node(particle.terms));
            }
            let target = existing.unwrap_or(nodes.len() - 1);
            nodes[index].successors.push(target);
        }
        index += 1;
    }
    Ok(Tableau { nodes, initial_count })
}

fn classify(expression: &Live, classification: &mut Classification) -> CheckResult<()> {
    if let LiveExpression::Eventually(body) = &**expression {
        if let LiveExpression::Always(inner) = &**body {
            if get_live_level(inner) < Level::Temporal {
                classification.eventually_always.push(inner.clone());
                return Ok(());
            }
        }
    }
    if let Some(infinitely_often) = get_infinitely_often_body(expression) {
        let level = get_live_level(infinitely_often);
        if level <= Level::State {
            classification.infinitely_often_states.push(infinitely_often.clone());
            return Ok(());
        }
        if level == Level::Action {
            classification.infinitely_often_actions.push(infinitely_often.clone());
            return Ok(());
        }
    }
    if contains_action(expression) {
        return Err(tlc_error("Temporal formulas containing actions must be of forms <>[]A or []<>A."));
    }
    classification.formulas.push(expression.clone());
    Ok(())
}

fn add_to_bin(bin: &mut Vec<Live>, expression: &Live, term_keys: &TermKeys) -> usize {
    if let Some(index) = bin.iter().position(|item| is_equal(item, expression, term_keys)) {
        return index;
    }
    bin.push(expression.clone());
    bin.len() - 1
}

pub fn get_solutions(formula: &Live) -> CheckResult<Vec<Solution>> {
    let normal = to_disjunctive_normal_form(&simplify(&push_negation(formula, false)))?;
    if matches!(&*normal, LiveExpression::Boolean(false)) {
        return Ok(vec![]);
    }
    let term_keys = Rc::new(TermKeys::default());
    let mut groups: Vec<SolutionGroup> = vec![];
    let disjuncts: Vec<Live> = match &*normal {
        LiveExpression::Or(operands) => operands.clone(),
        _ => vec![normal.clone()],
    };
    for disjunct in &disjuncts {
        let flattened = flatten_single_junctions(disjunct);
        let mut classification = Classification::default();
        let conjuncts: Vec<Live> = match &*flattened {
            LiveExpression::And(operands) => operands.clone(),
            _ => vec![flattened.clone()],
        };
        for conjunct in &conjuncts {
            classify(conjunct, &mut classification)?;
        }
        let formulas = &classification.formulas;
        let temporal = match formulas.len() {
            0 => None,
            1 => Some(formulas[0].clone()),
            _ => Some(create_junction(JunctionKind::And, formulas.clone())),
        };
        let group = groups.iter().position(|candidate| match (&candidate.formula, &temporal) {
            (Some(formula), Some(temporal)) => is_equal(formula, temporal, &term_keys),
            (None, None) => true,
            _ => false,
        });
        match group {
            Some(group) => groups[group].classifications.push(classification),
            None => groups.push(SolutionGroup { formula: temporal, classifications: vec![classification] }),
        }
    }
    let mut solutions = vec![];
    for group in groups {
        let binary = group.formula.as_ref().map(make_binary);
        let mut promises = vec![];
        if let Some(binary) = &binary {
            extract_promises(binary, &mut promises, &term_keys);
        }
        let mut state_checks = vec![];
        let mut action_checks = vec![];
        let models: Vec<ErrorModel> = group
            .classifications
            .iter()
            .map(|classification| ErrorModel {
                infinitely_often_actions: classification
                    .infinitely_often_actions
                    .iter()
                    .map(|check| add_to_bin(&mut action_checks, check, &term_keys))
                    .collect(),
                infinitely_often_states: classification
                    .infinitely_often_states
                    .iter()
                    .map(|check| add_to_bin(&mut state_checks, check, &term_keys))
                    .collect(),
                eventually_always: classification
                    .eventually_always
                    .iter()
                    .map(|check| add_to_bin(&mut action_checks, check, &term_keys))
                    .collect(),
            })
            .collect();
        let tableau = match &binary {
            Some(binary) => Some(create_tableau(binary, &term_keys)?),
            None => None,
        };
        let action_keys = action_checks.iter().map(|check| term_keys.get(check)).collect();
        solutions.push(Solution { tableau, promises, state_checks, action_checks, action_keys, models, term_keys: term_keys.clone() });
    }
    Ok(solutions)
}
