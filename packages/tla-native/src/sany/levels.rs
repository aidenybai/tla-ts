use crate::sany::nodes::{
    add_sany_message, format_location, get_symbol_arity, Arena, ArgConstraintsId, ArgLevelConstraint, ArgLevelParam,
    ArgParamsId, ConstraintsId, DefKind, LevelFields, Location, MessageLocation, Node, NodeId, NodeKind, NodeSet,
    OrderedMap, RequiredLeibnizArg, SanyMessage, SetId, Subst, CONSTANT_DECL_KIND, VARIABLE_DECL_KIND,
};

const CONSTANT_LEVEL: i32 = 0;
const VARIABLE_LEVEL: i32 = 1;
const ACTION_LEVEL: i32 = 2;
const TEMPORAL_LEVEL: i32 = 3;

pub struct LevelChecker<'a> {
    pub arena: &'a mut Arena,
    pub messages: &'a mut Vec<SanyMessage>,
}

struct DefView<'n> {
    is_op_def: bool,
    is_variadic: bool,
    params: &'n [NodeId],
    weights: &'n [i32],
    max_levels: &'n [i32],
    is_leibniz_arg: Option<&'n [bool]>,
    op_level_cond: Option<&'n [Vec<Vec<bool>>]>,
    min_max_level: Option<&'n [Vec<i32>]>,
    is_leibniz: bool,
}

fn get_def_view(node: &Node) -> Option<DefView<'_>> {
    match &node.kind {
        NodeKind::OpDef(definition) => Some(DefView {
            is_op_def: true,
            is_variadic: definition.arity < 0,
            params: definition.params.as_deref().unwrap_or(&[]),
            weights: &definition.weights,
            max_levels: &definition.max_levels,
            is_leibniz_arg: definition.is_leibniz_arg.as_deref(),
            op_level_cond: definition.op_level_cond.as_deref(),
            min_max_level: definition.min_max_level.as_deref(),
            is_leibniz: definition.is_leibniz,
        }),
        NodeKind::ThmOrAssumpDef(definition) => Some(DefView {
            is_op_def: false,
            is_variadic: false,
            params: &definition.params,
            weights: &definition.weights,
            max_levels: &definition.max_levels,
            is_leibniz_arg: Some(&definition.is_leibniz_arg),
            op_level_cond: Some(&definition.op_level_cond),
            min_max_level: Some(&definition.min_max_level),
            is_leibniz: definition.is_leibniz,
        }),
        _ => None,
    }
}

impl DefView<'_> {
    fn get_index(&self, index: usize) -> usize {
        if self.is_variadic {
            0
        } else {
            index
        }
    }

    fn get_weight(&self, index: usize) -> i32 {
        self.weights.get(self.get_index(index)).copied().unwrap_or(0)
    }

    fn get_max_level(&self, index: usize) -> i32 {
        self.max_levels.get(self.get_index(index)).copied().unwrap_or(TEMPORAL_LEVEL)
    }

    fn get_min_max_level(&self, operand: usize, position: usize) -> i32 {
        self.min_max_level
            .and_then(|levels| levels.get(operand))
            .and_then(|levels| levels.get(position))
            .copied()
            .unwrap_or(CONSTANT_LEVEL)
    }

    fn is_leibniz_argument(&self, index: usize) -> bool {
        let index = if self.is_op_def { self.get_index(index) } else { index };
        self.is_leibniz_arg.and_then(|values| values.get(index)).copied().unwrap_or(true)
    }

    fn get_op_level_cond(&self, operand: usize, other: usize, index: usize) -> bool {
        self.op_level_cond
            .and_then(|conditions| conditions.get(operand))
            .and_then(|conditions| conditions.get(other))
            .and_then(|conditions| conditions.get(index))
            .copied()
            .unwrap_or(false)
    }
}

fn is_param(node: &Node) -> bool {
    matches!(node.kind, NodeKind::OpDecl { .. } | NodeKind::FormalParam { .. })
}

fn is_any_def(node: &Node) -> bool {
    matches!(node.kind, NodeKind::OpDef(_) | NodeKind::ThmOrAssumpDef(_))
}

fn get_substitute(symbol: NodeId, substs: &[Subst]) -> Option<NodeId> {
    substs.iter().find(|subst| subst.op == symbol).map(|subst| subst.expr)
}

fn is_occurring(argument: &ArgLevelParam, symbols: &[NodeId]) -> bool {
    symbols.contains(&argument.op) || symbols.contains(&argument.param)
}

impl LevelChecker<'_> {
    fn node(&self, id: NodeId) -> &Node {
        self.arena.node(id)
    }

    fn fields(&self, id: NodeId) -> LevelFields {
        *self.arena.fields(id)
    }

    fn uid(&self, id: NodeId) -> i32 {
        self.arena.fields(id).id
    }

    fn level(&self, id: NodeId) -> i32 {
        self.arena.fields(id).level
    }

    fn location(&self, id: NodeId) -> Location {
        self.node(id).get_location().expect("a location")
    }

    fn name(&self, id: NodeId) -> String {
        self.node(id).get_name().to_string()
    }

    fn add_error(&mut self, location: Location, text: String, code: Option<&'static str>) {
        add_sany_message(
            self.messages,
            SanyMessage { location: MessageLocation::Location(location), text, is_warning: false, code },
        );
    }

    fn set_items(&self, set: SetId) -> Vec<NodeId> {
        self.arena.sets[set as usize].items.clone()
    }

    fn set_has(&self, set: SetId, item: NodeId) -> bool {
        self.arena.sets[set as usize].has(item)
    }

    fn set_add(&mut self, set: SetId, item: NodeId) {
        self.arena.sets[set as usize].add(item);
    }

    fn set_delete(&mut self, set: SetId, item: NodeId) -> bool {
        self.arena.sets[set as usize].delete(item)
    }

    fn add_all(&mut self, target: SetId, source: SetId) {
        if target == source {
            return;
        }
        for item in self.set_items(source) {
            self.set_add(target, item);
        }
    }

    fn add_all_items(&mut self, target: SetId, items: &[NodeId]) {
        for item in items {
            self.set_add(target, *item);
        }
    }

    fn new_set_with(&mut self, items: &[NodeId]) -> SetId {
        self.arena.new_set_from(NodeSet::from_items(items))
    }

    fn get_applied_or_level(&self, id: NodeId) -> SetId {
        let fields = self.fields(id);
        fields.applied_params.unwrap_or(fields.level_params)
    }

    fn add_arg_level_param(&mut self, target: ArgParamsId, operator: NodeId, index: i32, param: NodeId) {
        let key = (self.uid(operator), index, self.uid(param));
        self.arena.arg_params[target as usize].set(key, ArgLevelParam { op: operator, index, param });
    }

    fn get_arg_param_entries(&self, source: ArgParamsId) -> Vec<((i32, i32, i32), ArgLevelParam)> {
        self.arena.arg_params[source as usize].entries.clone()
    }

    fn add_arg_level_params(
        &mut self,
        target: ArgParamsId,
        source: ArgParamsId,
        is_included: impl Fn(&Self, &ArgLevelParam) -> bool,
    ) {
        let entries = self.arena.arg_params[source as usize].entries.clone();
        for (key, argument) in entries {
            if is_included(self, &argument) {
                self.arena.arg_params[target as usize].set(key, argument);
            }
        }
    }

    fn put_level_constraint(&mut self, target: ConstraintsId, param: NodeId, level: i32) {
        let map = &mut self.arena.constraints[target as usize];
        let old = map.get(param).copied().unwrap_or(TEMPORAL_LEVEL);
        map.set(param, level.min(old));
    }

    fn put_level_constraints(
        &mut self,
        target: ConstraintsId,
        source: ConstraintsId,
        is_included: impl Fn(&Self, NodeId) -> bool,
    ) {
        let entries = self.arena.constraints[source as usize].entries.clone();
        for (param, level) in entries {
            if is_included(self, param) {
                self.put_level_constraint(target, param, level);
            }
        }
    }

    fn put_arg_level_constraint(&mut self, target: ArgConstraintsId, param: NodeId, position: i32, level: i32) {
        let key = (self.uid(param), position);
        let map = &mut self.arena.arg_constraints[target as usize];
        let old = map.get(key).map_or(CONSTANT_LEVEL, |constraint| constraint.level);
        map.set(key, ArgLevelConstraint { param, position, level: level.max(old) });
    }

    fn put_arg_level_constraints(
        &mut self,
        target: ArgConstraintsId,
        source: ArgConstraintsId,
        is_included: impl Fn(&Self, &ArgLevelConstraint) -> bool,
    ) {
        let constraints: Vec<ArgLevelConstraint> =
            self.arena.arg_constraints[source as usize].entries.iter().map(|entry| entry.1).collect();
        for constraint in constraints {
            if is_included(self, &constraint) {
                self.put_arg_level_constraint(target, constraint.param, constraint.position, constraint.level);
            }
        }
    }

    fn get_required_args(&self, id: NodeId) -> Vec<RequiredLeibnizArg> {
        let leibniz = self.fields(id).required_leibniz_args;
        self.arena.leibniz[leibniz as usize].entries.iter().map(|entry| entry.1.clone()).collect()
    }

    fn add_required_leibniz_args(&mut self, node: NodeId, args: Vec<RequiredLeibnizArg>) {
        let mut required: Option<OrderedMap<(i32, i32), RequiredLeibnizArg>> = None;
        let current = self.fields(node).required_leibniz_args;
        for argument in args {
            let key = (self.uid(argument.param), argument.position);
            let has = match &required {
                Some(required) => required.has(key),
                None => self.arena.leibniz[current as usize].has(key),
            };
            if has {
                continue;
            }
            let map = required.get_or_insert_with(|| self.arena.leibniz[current as usize].clone());
            map.set(key, argument);
        }
        if let Some(required) = required {
            self.arena.leibniz.push(required);
            self.arena.fields_mut(node).required_leibniz_args = (self.arena.leibniz.len() - 1) as u32;
        }
    }

    fn share_levels(&mut self, node: NodeId, source: NodeId) {
        let source = self.fields(source);
        let fields = self.arena.fields_mut(node);
        fields.level_params = source.level_params;
        fields.all_params = source.all_params;
        fields.applied_params = source.applied_params;
        fields.required_leibniz_args = source.required_leibniz_args;
        fields.level_constraints = source.level_constraints;
        fields.arg_level_constraints = source.arg_level_constraints;
        fields.arg_level_params = source.arg_level_params;
    }

    fn merge_levels(&mut self, node: NodeId, part: NodeId) {
        let target = self.fields(node);
        let source = self.fields(part);
        self.add_all(target.level_params, source.level_params);
        self.add_all(target.all_params, source.all_params);
        self.put_level_constraints(target.level_constraints, source.level_constraints, |_checker, _param| true);
        self.put_arg_level_constraints(target.arg_level_constraints, source.arg_level_constraints, |_checker, _constraint| true);
        self.add_arg_level_params(target.arg_level_params, source.arg_level_params, |_checker, _argument| true);
    }

    fn is_applied(&self, definition: NodeId, index: usize) -> bool {
        let view = get_def_view(self.node(definition)).expect("a definition");
        let param = view.params.get(view.get_index(index)).copied();
        let applied = self.fields(definition).applied_params;
        match (param, applied) {
            (Some(param), Some(applied)) => self.set_has(applied, param),
            _ => view.get_weight(index) == 1,
        }
    }

    fn is_applied_in(&self, node: NodeId, param: NodeId) -> bool {
        self.set_has(self.get_applied_or_level(node), param)
    }

    fn has_applied_params(&self, node: NodeId) -> bool {
        self.fields(node).applied_params.is_some()
    }

    fn get_bound_symbols(&self, node: NodeId) -> Vec<NodeId> {
        let application = self.node(node).appl().expect("an application");
        let mut symbols = application.unbounded.clone().unwrap_or_default();
        for group in application.bounded.as_deref().unwrap_or(&[]) {
            symbols.extend(group.iter().copied());
        }
        symbols
    }

    fn set_application_applied_params(&mut self, node: NodeId) {
        let application = self.node(node).appl().expect("an application");
        let operator = application.operator;
        let mut parts: Vec<NodeId> = application.ranges.clone();
        let operands = application.operands.clone();
        let is_def = is_any_def(self.node(operator));
        for (index, operand) in operands.iter().enumerate() {
            if let Some(operand) = operand {
                if !is_def || self.is_applied(operator, index) {
                    parts.push(*operand);
                }
            }
        }
        if !parts.iter().any(|part| self.has_applied_params(*part)) && !(is_def && self.has_applied_params(operator)) {
            self.arena.fields_mut(node).applied_params = None;
            return;
        }
        let applied = self.arena.new_set();
        if is_def {
            let formals = get_def_view(self.node(operator)).expect("a definition").params.to_vec();
            for param in self.set_items(self.get_applied_or_level(operator)) {
                if !formals.contains(&param) {
                    self.set_add(applied, param);
                }
            }
        } else if self.set_has(self.fields(node).level_params, operator) {
            self.set_add(applied, operator);
        }
        for part in parts {
            let source = self.get_applied_or_level(part);
            self.add_all(applied, source);
        }
        for symbol in self.get_bound_symbols(node) {
            self.set_delete(applied, symbol);
        }
        self.arena.fields_mut(node).applied_params = Some(applied);
    }

    fn get_substituted_applied_params(&mut self, body: NodeId, substs: &[Subst]) -> Option<SetId> {
        if !self.has_applied_params(body) && !substs.iter().any(|subst| self.has_applied_params(subst.expr)) {
            return None;
        }
        let applied = self.arena.new_set();
        for param in self.set_items(self.get_applied_or_level(body)) {
            if get_substitute(param, substs).is_none() {
                self.set_add(applied, param);
            }
        }
        for subst in substs {
            if self.is_applied_in(body, subst.op) {
                let source = self.get_applied_or_level(subst.expr);
                self.add_all(applied, source);
            }
        }
        Some(applied)
    }

    fn is_closed_operator(&self, operator: NodeId) -> bool {
        let node = self.node(operator);
        matches!(node.kind, NodeKind::FormalParam { .. } | NodeKind::OpDecl { .. }) || node.is_def_kind(DefKind::BuiltIn)
    }

    fn is_closed(&self, node: NodeId) -> bool {
        match &self.node(node).kind {
            NodeKind::Numeral { .. } | NodeKind::String { .. } | NodeKind::Decimal { .. } | NodeKind::At { .. } => true,
            NodeKind::Label { body, .. } => self.is_closed(*body),
            NodeKind::OpArg { op, .. } => self.is_closed_operator(*op),
            NodeKind::OpAppl(application) => {
                self.is_closed_operator(application.operator)
                    && application.operands.iter().all(|operand| operand.is_none_or(|operand| self.is_closed(operand)))
                    && application.ranges.iter().all(|range| self.is_closed(*range))
            }
            _ => false,
        }
    }

    fn set_section_applied_params(&mut self, members: &[NodeId]) {
        let mut all_params = vec![];
        for definition in members {
            all_params.extend(self.set_items(self.fields(*definition).all_params));
        }
        for definition in members {
            let op_def = self.node(*definition).op_def().expect("a definition");
            let Some(body) = op_def.body else {
                continue;
            };
            let params = op_def.params.clone().unwrap_or_default();
            let items = if self.is_closed(body) {
                self.set_items(self.get_applied_or_level(body))
            } else {
                let mut items = params;
                items.extend(all_params.iter().copied());
                items
            };
            let applied = self.new_set_with(&items);
            self.arena.fields_mut(*definition).applied_params = Some(applied);
        }
    }

    // Deviation from SANY: tla-ts counts an operator argument's nonLeibnizParams where the receiving operator uses it, which OpArgNode#levelCheck leaves empty, so SANY accepts F(a) == H(LAMBDA b : a') for H(K(_)) == K(1).
    fn get_non_leibniz_params(&self, operand: NodeId, is_used: bool) -> SetId {
        match self.node(operand).kind {
            NodeKind::OpArg { op, .. } if is_used && !self.node(op).is_module() => self.fields(op).non_leibniz_params,
            _ => self.fields(operand).non_leibniz_params,
        }
    }

    fn add_substituted_non_leibniz_params(&mut self, node: NodeId, body: NodeId, subst: Subst) {
        let target = self.fields(node).non_leibniz_params;
        let source = self.get_non_leibniz_params(subst.expr, self.is_applied_in(body, subst.op));
        self.add_all(target, source);
        if !self.set_has(target, subst.op) {
            return;
        }
        self.set_delete(target, subst.op);
        let all_params = self.fields(subst.expr).all_params;
        self.add_all(target, all_params);
    }

    // Deviation from SANY: InstanceNode checks only a defined operator for Leibniz, so SANY accepts P(F)!Use for P(G(_)) == INSTANCE Pure WITH Op <- G.
    fn get_substituted_leibniz_args(&self, module: NodeId, subst: Subst) -> Vec<RequiredLeibnizArg> {
        let (constant, arity) = match &self.node(subst.op).kind {
            NodeKind::OpDecl { name, arity, .. } => (name.clone(), *arity),
            _ => unreachable!("a declaration"),
        };
        let NodeKind::OpArg { op: operator, .. } = self.node(subst.expr).kind else {
            return vec![];
        };
        if arity <= 0 {
            return vec![];
        }
        let module_name = self.name(module);
        let operator_node = self.node(operator);
        if is_param(operator_node) {
            return (0..get_symbol_arity(operator_node))
                .map(|position| RequiredLeibnizArg {
                    param: operator,
                    position,
                    module: module_name.clone(),
                    constant: constant.clone(),
                })
                .collect();
        }
        let Some(view) = get_def_view(operator_node) else {
            return vec![];
        };
        let params = view.params;
        let arg_params = self.fields(operator).arg_level_params;
        self.arena.arg_params[arg_params as usize]
            .entries
            .iter()
            .filter(|entry| params.contains(&entry.1.param) && is_param(self.node(entry.1.op)))
            .map(|entry| RequiredLeibnizArg {
                param: entry.1.op,
                position: entry.1.index,
                module: module_name.clone(),
                constant: constant.clone(),
            })
            .collect()
    }

    fn get_substituted_params(&self, param: NodeId, substs: &[Subst], is_all: bool) -> Vec<NodeId> {
        match get_substitute(param, substs) {
            None => vec![param],
            Some(substitute) => {
                let fields = self.fields(substitute);
                self.set_items(if is_all { fields.all_params } else { fields.level_params })
            }
        }
    }

    fn get_substituted_arg_level_params(&mut self, source: ArgParamsId, substs: &[Subst]) -> ArgParamsId {
        let result = self.arena.new_arg_params();
        let entries = self.arena.arg_params[source as usize].entries.clone();
        for (key, argument) in entries {
            let Some(substitute) = get_substitute(argument.op, substs) else {
                self.arena.arg_params[result as usize].set(key, argument);
                continue;
            };
            let NodeKind::OpArg { op: operator, .. } = self.node(substitute).kind else {
                continue;
            };
            if !is_param(self.node(operator)) {
                continue;
            }
            for param in self.get_substituted_params(argument.param, substs, false) {
                self.add_arg_level_param(result, operator, argument.index, param);
            }
        }
        result
    }

    fn get_substituted_level_constraints(
        &mut self,
        body: LevelFields,
        substs: &[Subst],
        is_constant: bool,
        iteration: i32,
    ) -> ConstraintsId {
        let result = self.arena.new_constraints();
        let entries = self.arena.constraints[body.level_constraints as usize].entries.clone();
        for (param, bound) in entries {
            let level = match self.node(param).kind {
                NodeKind::OpDecl { decl_kind, .. } if !is_constant => {
                    if decl_kind == CONSTANT_DECL_KIND {
                        CONSTANT_LEVEL
                    } else if decl_kind == VARIABLE_DECL_KIND {
                        VARIABLE_LEVEL
                    } else {
                        bound
                    }
                }
                _ => bound,
            };
            for substituted in self.get_substituted_params(param, substs, false) {
                self.put_level_constraint(result, substituted, level);
            }
        }
        let arguments: Vec<ArgLevelParam> =
            self.arena.arg_params[body.arg_level_params as usize].entries.iter().map(|entry| entry.1).collect();
        for argument in arguments {
            let Some(substitute) = get_substitute(argument.op, substs) else {
                continue;
            };
            let NodeKind::OpArg { op: operator, .. } = self.node(substitute).kind else {
                continue;
            };
            if !matches!(self.node(operator).kind, NodeKind::OpDef(_)) {
                continue;
            }
            self.check_level(operator, iteration);
            let level = get_def_view(self.node(operator)).expect("a definition").get_max_level(argument.index as usize);
            for substituted in self.get_substituted_params(argument.param, substs, false) {
                self.put_level_constraint(result, substituted, level);
            }
        }
        result
    }

    fn get_substituted_arg_level_constraints(
        &mut self,
        body: LevelFields,
        substs: &[Subst],
        iteration: i32,
    ) -> ArgConstraintsId {
        let result = self.arena.new_arg_constraints();
        let constraints: Vec<ArgLevelConstraint> =
            self.arena.arg_constraints[body.arg_level_constraints as usize].entries.iter().map(|entry| entry.1).collect();
        for constraint in constraints {
            match get_substitute(constraint.param, substs) {
                None => self.put_arg_level_constraint(result, constraint.param, constraint.position, constraint.level),
                Some(substitute) => {
                    if let NodeKind::OpArg { op, .. } = self.node(substitute).kind {
                        if is_param(self.node(op)) {
                            self.put_arg_level_constraint(result, op, constraint.position, constraint.level);
                        }
                    }
                }
            }
        }
        let arguments: Vec<ArgLevelParam> =
            self.arena.arg_params[body.arg_level_params as usize].entries.iter().map(|entry| entry.1).collect();
        for argument in arguments {
            let Some(param_substitute) = get_substitute(argument.param, substs) else {
                continue;
            };
            let operator = match get_substitute(argument.op, substs) {
                None => Some(argument.op),
                Some(substitute) => match self.node(substitute).kind {
                    NodeKind::OpArg { op, .. } => Some(op),
                    _ => None,
                },
            };
            let Some(operator) = operator.filter(|operator| is_param(self.node(*operator))) else {
                continue;
            };
            self.check_level(param_substitute, iteration);
            let level = self.level(param_substitute);
            self.put_arg_level_constraint(result, operator, argument.index, level);
        }
        result
    }

    fn is_constant_module(&mut self, module: NodeId) -> bool {
        if !self.arena.get_declarations(module, VARIABLE_DECL_KIND).is_empty() {
            return false;
        }
        self.check_module_levels(module);
        let definitions = self.arena.get_op_defs(module);
        if definitions.iter().any(|definition| {
            let body = self.node(*definition).op_def().expect("a definition").body;
            body.map_or(0, |body| self.level(body)) != CONSTANT_LEVEL
        }) {
            return false;
        }
        let top_level = self.node(module).module().expect("a module").top_level.clone();
        top_level
            .iter()
            .all(|node| !matches!(self.node(*node).kind, NodeKind::Theorem { .. }) || self.level(*node) == CONSTANT_LEVEL)
    }

    fn check_definition_body(&mut self, node: NodeId, params: &[NodeId], body: NodeId) {
        let body_fields = self.fields(body);
        let param_arities: Vec<i32> = params.iter().map(|param| get_symbol_arity(self.node(*param))).collect();
        let min_max_level: Vec<Vec<i32>> = params
            .iter()
            .zip(&param_arities)
            .map(|(param, arity)| {
                (0..*arity)
                    .map(|position| {
                        self.arena.arg_constraints[body_fields.arg_level_constraints as usize]
                            .get((self.uid(*param), position))
                            .map_or(CONSTANT_LEVEL, |constraint| constraint.level)
                    })
                    .collect()
            })
            .collect();
        let op_level_cond: Vec<Vec<Vec<bool>>> = params
            .iter()
            .zip(&param_arities)
            .map(|(param, arity)| {
                params
                    .iter()
                    .map(|other| {
                        (0..*arity)
                            .map(|index| {
                                self.arena.arg_params[body_fields.arg_level_params as usize]
                                    .has((self.uid(*param), index, self.uid(*other)))
                            })
                            .collect()
                    })
                    .collect()
            })
            .collect();
        match &mut self.arena.node_mut(node).kind {
            NodeKind::OpDef(definition) => {
                definition.min_max_level = Some(min_max_level);
                definition.op_level_cond = Some(op_level_cond);
            }
            NodeKind::ThmOrAssumpDef(definition) => {
                definition.min_max_level = min_max_level;
                definition.op_level_cond = op_level_cond;
            }
            _ => unreachable!("a definition"),
        }
        let fields = self.fields(node);
        self.add_all(fields.level_params, body_fields.level_params);
        self.add_all(fields.all_params, body_fields.all_params);
        self.add_all(fields.non_leibniz_params, body_fields.non_leibniz_params);
        let is_recursive = self.node(node).op_def().is_some_and(|definition| definition.recursive_section >= 0);
        self.arena.fields_mut(node).applied_params = if is_recursive { None } else { body_fields.applied_params };
        for (index, param) in params.iter().enumerate() {
            self.set_delete(fields.level_params, *param);
            self.set_delete(fields.all_params, *param);
            if !self.set_has(fields.non_leibniz_params, *param) {
                continue;
            }
            self.set_delete(fields.non_leibniz_params, *param);
            match &mut self.arena.node_mut(node).kind {
                NodeKind::OpDef(definition) => {
                    if let Some(values) = &mut definition.is_leibniz_arg {
                        set_leibniz_arg(values, index);
                    }
                    definition.is_leibniz = false;
                }
                NodeKind::ThmOrAssumpDef(definition) => {
                    set_leibniz_arg(&mut definition.is_leibniz_arg, index);
                    definition.is_leibniz = false;
                }
                _ => unreachable!("a definition"),
            }
        }
        let required = self.get_required_args(body);
        self.add_required_leibniz_args(node, required);
        let mut constraints = self.arena.constraints[body_fields.level_constraints as usize].clone();
        for param in params {
            constraints.delete(*param);
        }
        self.arena.constraints.push(constraints);
        let constraints_id = (self.arena.constraints.len() - 1) as ConstraintsId;
        let mut arg_constraints = self.arena.arg_constraints[body_fields.arg_level_constraints as usize].clone();
        for (param, arity) in params.iter().zip(&param_arities) {
            for position in 0..*arity {
                arg_constraints.delete((self.uid(*param), position));
            }
        }
        self.arena.arg_constraints.push(arg_constraints);
        let arg_constraints_id = (self.arena.arg_constraints.len() - 1) as ArgConstraintsId;
        let fields = self.arena.fields_mut(node);
        fields.level_constraints = constraints_id;
        fields.arg_level_constraints = arg_constraints_id;
        let target = fields.arg_level_params;
        self.add_arg_level_params(target, body_fields.arg_level_params, |_checker, argument| {
            !params.contains(&argument.op) || !params.contains(&argument.param)
        });
    }

    fn check_arguments(&mut self, node: NodeId, operator: NodeId, is_operator_correct: bool, iteration: i32) {
        let application = self.node(node).appl().expect("an application");
        let operands = application.operands.clone();
        let ranges = application.ranges.clone();
        let location = application.location;
        let bounded = application.bounded.clone();
        let operator_name = self.name(operator);
        for (index, operand) in operands.iter().enumerate() {
            let Some(operand) = *operand else {
                continue;
            };
            let max_level = get_def_view(self.node(operator)).expect("a definition").get_max_level(index);
            if self.level(operand) > max_level {
                if is_operator_correct && self.check_level(operand, iteration) {
                    self.add_error(
                        location,
                        format!(
                            "Level error in applying operator {operator_name}:\nThe level of argument {} exceeds the maximum level allowed by the operator.",
                            index + 1
                        ),
                        None,
                    );
                }
                self.arena.fields_mut(node).level_correct = false;
            }
            let NodeKind::OpArg { op: argument, .. } = self.node(operand).kind else {
                continue;
            };
            if !is_any_def(self.node(argument)) {
                continue;
            }
            self.check_level(argument, iteration);
            let arity = get_symbol_arity(self.node(argument)).max(0) as usize;
            for position in 0..arity {
                let minimum =
                    get_def_view(self.node(operator)).expect("a definition").get_min_max_level(index, position);
                if get_def_view(self.node(argument)).expect("a definition").get_max_level(position) >= minimum {
                    continue;
                }
                if is_operator_correct && self.check_level(operand, iteration) {
                    self.add_error(
                        location,
                        format!(
                            "Level error in applying operator {operator_name}:\nThe permitted level of argument {} of the operator argument {} \nmust be at least {minimum}.",
                            position + 1,
                            index + 1
                        ),
                        None,
                    );
                }
                self.arena.fields_mut(node).level_correct = false;
            }
            for (other_index, other) in operands.iter().enumerate() {
                for position in 0..arity {
                    let Some(other) = *other else {
                        continue;
                    };
                    let is_conditioned = get_def_view(self.node(operator))
                        .expect("a definition")
                        .get_op_level_cond(index, other_index, position);
                    let argument_max = get_def_view(self.node(argument)).expect("a definition").get_max_level(position);
                    if !is_conditioned || self.level(other) <= argument_max {
                        continue;
                    }
                    if self.check_level(operand, iteration) && self.check_level(other, iteration) {
                        self.add_error(
                            location,
                            format!(
                                "Level error in applying operator {operator_name}:\nThe level of argument {} exceeds the maximum level allowed by the operator.",
                                other_index + 1
                            ),
                            Some("HIGHER_ORDER_OPERATOR_COPARAMETER_LEVEL_CONSTRAINTS_EXCEEDED"),
                        );
                    }
                    self.arena.fields_mut(node).level_correct = false;
                }
            }
        }
        for (index, range) in ranges.iter().enumerate() {
            let is_range_correct = self.check_level(*range, iteration);
            if self.level(*range) <= ACTION_LEVEL {
                continue;
            }
            if is_range_correct {
                let symbol_location = bounded
                    .as_ref()
                    .and_then(|bounded| bounded.get(index))
                    .and_then(|group| group.first())
                    .and_then(|symbol| self.node(*symbol).get_location());
                self.add_error(
                    location,
                    format!(
                        "Level error in applying operator {operator_name}:\nThe level of the range for the bounded variable {} \nexceeds the maximum level allowed by the operator.",
                        format_location(symbol_location.as_ref())
                    ),
                    None,
                );
            }
            self.arena.fields_mut(node).level_correct = false;
        }
    }

    fn get_argument(&self, operands: &[Option<NodeId>], params: &[NodeId], symbol: NodeId) -> Option<NodeId> {
        operands
            .iter()
            .enumerate()
            .find(|(index, _operand)| params.get(*index) == Some(&symbol))
            .and_then(|(_index, operand)| *operand)
    }

    fn constrain_arguments(&mut self, node: NodeId, operator: NodeId, bound_symbols: &NodeSet, iteration: i32) {
        let application = self.node(node).appl().expect("an application");
        let operands = application.operands.clone();
        let ranges = application.ranges.clone();
        let params = get_def_view(self.node(operator)).expect("a definition").params.to_vec();
        let node_fields = self.fields(node);
        let operator_fields = self.fields(operator);
        self.put_level_constraints(node_fields.level_constraints, operator_fields.level_constraints, |_checker, _param| true);
        for operand in operands.iter().flatten() {
            let source = self.fields(*operand).level_constraints;
            self.put_level_constraints(node_fields.level_constraints, source, |_checker, param| !bound_symbols.has(param));
        }
        for range in &ranges {
            let source = self.fields(*range).level_constraints;
            self.put_level_constraints(node_fields.level_constraints, source, |_checker, _param| true);
        }
        for (index, operand) in operands.iter().enumerate() {
            let level = get_def_view(self.node(operator)).expect("a definition").get_max_level(index);
            if let Some(operand) = operand {
                for param in self.set_items(self.fields(*operand).level_params) {
                    self.put_level_constraint(node_fields.level_constraints, param, level);
                }
            }
        }
        for (index, operand) in operands.iter().enumerate() {
            let Some(operand) = operand else {
                continue;
            };
            let NodeKind::OpArg { op: argument, .. } = self.node(*operand).kind else {
                continue;
            };
            if !is_any_def(self.node(argument)) {
                continue;
            }
            self.check_level(argument, iteration);
            let arity = get_symbol_arity(self.node(argument)).max(0) as usize;
            for (other_index, other) in operands.iter().enumerate() {
                for position in 0..arity {
                    if !get_def_view(self.node(operator)).expect("a definition").get_op_level_cond(index, other_index, position) {
                        continue;
                    }
                    let argument_view = get_def_view(self.node(argument)).expect("a definition");
                    let level = argument_view.get_max_level(position);
                    let is_non_leibniz = !argument_view.is_leibniz && !argument_view.is_leibniz_argument(position);
                    if let Some(other) = other {
                        for param in self.set_items(self.fields(*other).level_params) {
                            self.put_level_constraint(node_fields.level_constraints, param, level);
                        }
                        if is_non_leibniz {
                            let all_params = self.fields(*other).all_params;
                            self.add_all(node_fields.non_leibniz_params, all_params);
                        }
                    }
                }
            }
        }
        for (_key, argument_level) in self.get_arg_param_entries(operator_fields.arg_level_params) {
            let Some(argument) = self.get_argument(&operands, &params, argument_level.op) else {
                continue;
            };
            let NodeKind::OpArg { op: argument_operator, .. } = self.node(argument).kind else {
                continue;
            };
            if !is_any_def(self.node(argument_operator)) {
                continue;
            }
            self.check_level(argument_operator, iteration);
            let level = get_def_view(self.node(argument_operator))
                .expect("a definition")
                .get_max_level(argument_level.index as usize);
            self.put_level_constraint(node_fields.level_constraints, argument_level.param, level);
        }
        self.put_arg_level_constraints(
            node_fields.arg_level_constraints,
            operator_fields.arg_level_constraints,
            |_checker, _constraint| true,
        );
        for operand in operands.iter().flatten() {
            let source = self.fields(*operand).arg_level_constraints;
            self.put_arg_level_constraints(node_fields.arg_level_constraints, source, |_checker, _constraint| true);
        }
        for range in &ranges {
            let source = self.fields(*range).arg_level_constraints;
            self.put_arg_level_constraints(node_fields.arg_level_constraints, source, |_checker, _constraint| true);
        }
        for (index, operand) in operands.iter().enumerate() {
            let Some(operand) = operand else {
                continue;
            };
            let NodeKind::OpArg { op: argument, .. } = self.node(*operand).kind else {
                continue;
            };
            if !is_param(self.node(argument)) {
                continue;
            }
            let arity = get_symbol_arity(self.node(argument)).max(0);
            for position in 0..arity {
                let level = get_def_view(self.node(operator))
                    .expect("a definition")
                    .get_min_max_level(index, position as usize);
                self.put_arg_level_constraint(node_fields.arg_level_constraints, argument, position, level);
            }
            for (other_index, other) in operands.iter().enumerate() {
                for position in 0..arity {
                    let Some(other) = other else {
                        continue;
                    };
                    if !get_def_view(self.node(operator))
                        .expect("a definition")
                        .get_op_level_cond(index, other_index, position as usize)
                    {
                        continue;
                    }
                    let level = self.level(*other);
                    self.put_arg_level_constraint(node_fields.arg_level_constraints, argument, position, level);
                }
            }
        }
        for (_key, argument_level) in self.get_arg_param_entries(operator_fields.arg_level_params) {
            // Deviation from SANY: OpApplNode#levelCheck looks up alp.op here, which drops the level an argument puts on the operator parameter it is passed to, so x'' passes and TLC crashes.
            let Some(argument) = self.get_argument(&operands, &params, argument_level.param) else {
                continue;
            };
            self.check_level(argument, iteration);
            let level = self.level(argument);
            self.put_arg_level_constraint(
                node_fields.arg_level_constraints,
                argument_level.op,
                argument_level.index,
                level,
            );
        }
        for operand in operands.iter().flatten() {
            let source = self.fields(*operand).arg_level_params;
            self.add_arg_level_params(node_fields.arg_level_params, source, |_checker, argument| {
                !bound_symbols.has(argument.param)
            });
        }
        for range in &ranges {
            let source = self.fields(*range).arg_level_params;
            self.add_arg_level_params(node_fields.arg_level_params, source, |_checker, _argument| true);
        }
        for (key, argument_level) in self.get_arg_param_entries(operator_fields.arg_level_params) {
            let argument = self.get_argument(&operands, &params, argument_level.op);
            let Some(argument) = argument else {
                match self.get_argument(&operands, &params, argument_level.param) {
                    None => self.arena.arg_params[node_fields.arg_level_params as usize].set(key, argument_level),
                    Some(param_argument) => {
                        self.check_level(param_argument, iteration);
                        for param in self.set_items(self.fields(param_argument).level_params) {
                            self.add_arg_level_param(
                                node_fields.arg_level_params,
                                argument_level.op,
                                argument_level.index,
                                param,
                            );
                        }
                    }
                }
                continue;
            };
            if let NodeKind::OpArg { op, .. } = self.node(argument).kind {
                if is_param(self.node(op)) {
                    self.add_arg_level_param(node_fields.arg_level_params, op, argument_level.index, argument_level.param);
                }
            }
        }
        for (index, operand) in operands.iter().enumerate() {
            let Some(operand) = operand else {
                continue;
            };
            let NodeKind::OpArg { op: argument, .. } = self.node(*operand).kind else {
                continue;
            };
            if !is_param(self.node(argument)) {
                continue;
            }
            let arity = get_symbol_arity(self.node(argument)).max(0);
            for (other_index, other) in operands.iter().enumerate() {
                for position in 0..arity {
                    let Some(other) = other else {
                        continue;
                    };
                    if !get_def_view(self.node(operator))
                        .expect("a definition")
                        .get_op_level_cond(index, other_index, position as usize)
                    {
                        continue;
                    }
                    for param in self.set_items(self.fields(*other).level_params) {
                        self.add_arg_level_param(node_fields.arg_level_params, argument, position, param);
                    }
                }
            }
        }
    }

    fn require_leibniz_args(&mut self, node: NodeId, operator: NodeId) {
        let params = get_def_view(self.node(operator)).expect("a definition").params.to_vec();
        let application = self.node(node).appl().expect("an application");
        let operands = application.operands.clone();
        let ranges = application.ranges.clone();
        let location = application.location;
        for required in self.get_required_args(operator) {
            let Some(index) = params.iter().position(|param| *param == required.param) else {
                self.add_required_leibniz_args(node, vec![required]);
                continue;
            };
            let operand = operands.get(index).copied().flatten();
            let Some(NodeKind::OpArg { op: argument, .. }) = operand.map(|operand| &self.node(operand).kind) else {
                continue;
            };
            let argument = *argument;
            if is_param(self.node(argument)) {
                self.add_required_leibniz_args(node, vec![RequiredLeibnizArg { param: argument, ..required }]);
                continue;
            }
            let Some(view) = get_def_view(self.node(argument)) else {
                continue;
            };
            // Deviation from SANY: OpApplNode never checks an operator argument that an INSTANCE substitutes for a constant, so SANY accepts P(F)!Use for F(a) == a'.
            if !view.is_leibniz_argument(required.position as usize) {
                self.add_error(
                    location,
                    format!(
                        "Error in instantiating module '{}':\n A non-Leibniz operator substituted for '{}'.",
                        required.module, required.constant
                    ),
                    None,
                );
                continue;
            }
            let param = view.params.get(required.position as usize).copied();
            let arg_params = self.fields(argument).arg_level_params;
            let arguments: Vec<ArgLevelParam> =
                self.arena.arg_params[arg_params as usize].entries.iter().map(|entry| entry.1).collect();
            for argument_level in arguments {
                if Some(argument_level.param) != param || !is_param(self.node(argument_level.op)) {
                    continue;
                }
                self.add_required_leibniz_args(
                    node,
                    vec![RequiredLeibnizArg {
                        param: argument_level.op,
                        position: argument_level.index,
                        module: required.module.clone(),
                        constant: required.constant.clone(),
                    }],
                );
            }
        }
        for operand in operands.iter().flatten() {
            let required = self.get_required_args(*operand);
            self.add_required_leibniz_args(node, required);
        }
        for range in &ranges {
            let required = self.get_required_args(*range);
            self.add_required_leibniz_args(node, required);
        }
    }

    fn check_temporal_application(&mut self, node: NodeId) {
        let application = self.node(node).appl().expect("an application");
        let name = self.name(application.operator);
        let operands = application.operands.clone();
        let ranges = application.ranges.clone();
        let location = application.location;
        let first = operands.first().copied().flatten();
        let mut errors: Vec<(Location, String)> = vec![];
        if (name == "[]" || name == "<>") && first.is_some_and(|first| self.level(first) == ACTION_LEVEL) {
            if let Some(first_application) = first.and_then(|first| self.node(first).appl()) {
                let is_boxed = name == "[]";
                let expected = if is_boxed { "$SquareAct" } else { "$AngleAct" };
                if self.name(first_application.operator) != expected {
                    errors.push((
                        location,
                        if is_boxed {
                            "[] followed by action not of form [A]_v.".to_string()
                        } else {
                            "<> followed by action not of form <<A>>_v.".to_string()
                        },
                    ));
                }
            }
        }
        let second = operands.get(1).copied().flatten();
        if (name == "~>" || name == "-+->")
            && (first.is_some_and(|first| self.level(first) == ACTION_LEVEL)
                || second.is_some_and(|second| self.level(second) == ACTION_LEVEL))
        {
            errors.push((location, "Action used where only temporal formula or state predicate allowed.".to_string()));
        }
        let logical_name = match name.as_str() {
            "\\land" => Some("\\land"),
            "\\lor" => Some("\\lor"),
            "=>" => Some("=>"),
            "\\equiv" => Some("\\equiv"),
            "$ConjList" => Some("Conjunction list"),
            "$DisjList" => Some("Disjunction list"),
            _ => None,
        };
        if let Some(logical_name) = logical_name {
            let has_level = |level: i32| operands.iter().flatten().any(|operand| self.level(*operand) == level);
            if has_level(TEMPORAL_LEVEL) && has_level(ACTION_LEVEL) {
                errors.push((location, format!("{logical_name} has both temporal formula and action as arguments.")));
            }
        }
        if self.level(node) == TEMPORAL_LEVEL && (name == "$BoundedExists" || name == "$BoundedForall") {
            for range in &ranges {
                if self.level(*range) == ACTION_LEVEL {
                    errors.push((self.location(*range), "Action-level bound of quantified temporal formula.".to_string()));
                }
            }
        }
        for (error_location, text) in errors {
            self.add_error(error_location, text, None);
            self.arena.fields_mut(node).level_correct = false;
        }
    }

    fn check_application(&mut self, node: NodeId, iteration: i32) -> bool {
        let fields = self.fields(node);
        if fields.level_checked >= iteration {
            return fields.level_correct;
        }
        let node_fields = self.arena.fields_mut(node);
        node_fields.level_checked = iteration;
        node_fields.level_correct = true;
        let application = self.node(node).appl().expect("an application");
        let all_operands = application.operands.clone();
        let operands: Vec<NodeId> = all_operands.iter().flatten().copied().collect();
        let ranges = application.ranges.clone();
        let operator = application.operator;
        for operand in &operands {
            if !self.check_level(*operand, iteration) {
                self.arena.fields_mut(node).level_correct = false;
            }
        }
        for range in &ranges {
            if !self.check_level(*range, iteration) {
                self.arena.fields_mut(node).level_correct = false;
            }
        }
        if is_any_def(self.node(operator)) {
            let is_operator_correct = self.check_level(operator, iteration);
            self.check_arguments(node, operator, is_operator_correct, iteration);
            let mut level = self.level(operator);
            for (index, operand) in all_operands.iter().enumerate() {
                if let Some(operand) = operand {
                    if get_def_view(self.node(operator)).expect("a definition").get_weight(index) == 1 {
                        level = level.max(self.level(*operand));
                    }
                }
            }
            for range in &ranges {
                level = level.max(self.level(*range));
            }
            self.arena.fields_mut(node).level = level;
            let node_fields = self.fields(node);
            let operator_fields = self.fields(operator);
            self.add_all(node_fields.level_params, operator_fields.level_params);
            self.add_all(node_fields.all_params, operator_fields.all_params);
            self.add_all(node_fields.non_leibniz_params, operator_fields.non_leibniz_params);
            for (index, operand) in all_operands.iter().enumerate() {
                let Some(operand) = *operand else {
                    continue;
                };
                let operand_fields = self.fields(operand);
                let view = get_def_view(self.node(operator)).expect("a definition");
                let is_weighted = view.get_weight(index) == 1;
                let is_leibniz = view.is_leibniz_argument(index);
                if is_weighted {
                    self.add_all(node_fields.level_params, operand_fields.level_params);
                }
                self.add_all(node_fields.all_params, operand_fields.all_params);
                let non_leibniz = self.get_non_leibniz_params(operand, self.is_applied(operator, index));
                self.add_all(node_fields.non_leibniz_params, non_leibniz);
                if !is_leibniz {
                    self.add_all(node_fields.non_leibniz_params, operand_fields.all_params);
                }
            }
            for range in &ranges {
                let range_fields = self.fields(*range);
                self.add_all(node_fields.level_params, range_fields.level_params);
                self.add_all(node_fields.all_params, range_fields.all_params);
                self.add_all(node_fields.non_leibniz_params, range_fields.non_leibniz_params);
            }
            let bound_symbols = NodeSet::from_items(&self.get_bound_symbols(node));
            for symbol in &bound_symbols.items {
                self.set_delete(node_fields.level_params, *symbol);
                self.set_delete(node_fields.all_params, *symbol);
                self.set_delete(node_fields.non_leibniz_params, *symbol);
            }
            self.constrain_arguments(node, operator, &bound_symbols, iteration);
            self.require_leibniz_args(node, operator);
        } else {
            self.check_level(operator, iteration);
            let mut level = if self.node(operator).is_module() { 0 } else { self.level(operator) };
            for operand in &operands {
                level = level.max(self.level(*operand));
            }
            let level_params = self.new_set_with(&[operator]);
            let node_fields = self.arena.fields_mut(node);
            node_fields.level = level;
            node_fields.level_params = level_params;
            let node_fields = self.fields(node);
            self.set_add(node_fields.all_params, operator);
            for (index, operand) in operands.iter().enumerate() {
                let operand_fields = self.fields(*operand);
                self.add_all(node_fields.level_params, operand_fields.level_params);
                self.add_all(node_fields.all_params, operand_fields.all_params);
                self.add_all(node_fields.non_leibniz_params, operand_fields.non_leibniz_params);
                let required = self.get_required_args(*operand);
                self.add_required_leibniz_args(node, required);
                self.put_level_constraints(node_fields.level_constraints, operand_fields.level_constraints, |_checker, _param| true);
                let operand_level = self.level(*operand);
                self.put_arg_level_constraint(node_fields.arg_level_constraints, operator, index as i32, operand_level);
                self.put_arg_level_constraints(
                    node_fields.arg_level_constraints,
                    operand_fields.arg_level_constraints,
                    |_checker, _constraint| true,
                );
                for param in self.set_items(operand_fields.level_params) {
                    self.add_arg_level_param(node_fields.arg_level_params, operator, index as i32, param);
                }
                self.add_arg_level_params(node_fields.arg_level_params, operand_fields.arg_level_params, |_checker, _argument| true);
            }
        }
        self.set_application_applied_params(node);
        self.check_temporal_application(node);
        self.fields(node).level_correct
    }

    fn check_definition(&mut self, node: NodeId, iteration: i32) -> bool {
        let fields = self.fields(node);
        let definition = self.node(node).op_def().expect("a definition");
        if fields.level_checked >= iteration || (!definition.in_recursive_section && fields.level_checked > 0) {
            return fields.level_correct;
        }
        let body = definition.body;
        let step = definition.step;
        let params = definition.params.clone().unwrap_or_default();
        self.arena.fields_mut(node).level_checked = iteration;
        let Some(body) = body else {
            let is_correct = step.is_none_or(|step| self.check_level(step, iteration));
            self.arena.fields_mut(node).level_correct = is_correct;
            return is_correct;
        };
        let is_correct = self.check_level(body, iteration);
        let body_fields = self.fields(body);
        let node_fields = self.arena.fields_mut(node);
        node_fields.level_correct = is_correct;
        node_fields.level = node_fields.level.max(body_fields.level);
        for (index, param) in params.iter().enumerate() {
            let bound = self.arena.constraints[body_fields.level_constraints as usize].get(*param).copied();
            let is_level_param = self.set_has(body_fields.level_params, *param);
            let definition = self.arena.node_mut(node).op_def_mut().expect("a definition");
            if let Some(bound) = bound {
                if let Some(max_level) = definition.max_levels.get_mut(index) {
                    *max_level = (*max_level).min(bound);
                }
            }
            if is_level_param {
                if let Some(weight) = definition.weights.get_mut(index) {
                    *weight = (*weight).max(1);
                }
            }
        }
        self.check_definition_body(node, &params, body);
        self.fields(node).level_correct
    }

    fn check_theorem_definition(&mut self, node: NodeId, iteration: i32) -> bool {
        let fields = self.fields(node);
        if fields.level_checked >= iteration {
            return fields.level_correct;
        }
        self.arena.fields_mut(node).level_checked = iteration;
        let definition = self.node(node).thm_def().expect("a theorem definition");
        let params = definition.params.clone();
        let body = definition.body;
        let count = params.len();
        if let NodeKind::ThmOrAssumpDef(definition) = &mut self.arena.node_mut(node).kind {
            definition.max_levels = vec![TEMPORAL_LEVEL; count];
            definition.weights = vec![0; count];
            // SANY allocates isLeibnizArg anew for each parameter, so only the last one starts out Leibniz.
            definition.is_leibniz_arg = (0..count).map(|index| index == count - 1).collect();
            if count > 0 {
                definition.is_leibniz = true;
            }
        }
        let is_correct = self.check_level(body, iteration);
        let body_fields = self.fields(body);
        let node_fields = self.arena.fields_mut(node);
        node_fields.level_correct = is_correct;
        node_fields.level = body_fields.level;
        for (index, param) in params.iter().enumerate() {
            let bound = self.arena.constraints[body_fields.level_constraints as usize].get(*param).copied();
            let is_level_param = self.set_has(body_fields.level_params, *param);
            if let NodeKind::ThmOrAssumpDef(definition) = &mut self.arena.node_mut(node).kind {
                if let Some(bound) = bound {
                    definition.max_levels[index] = bound;
                }
                // Deviation from SANY: ThmOrAssumpDefNode#levelCheck assigns each weight to itself, so SANY levels I(x)!T without x, where tla-ts weighs x as OpDefNode#levelCheck does.
                if is_level_param {
                    definition.weights[index] = 1;
                }
            }
        }
        self.check_definition_body(node, &params, body);
        self.fields(node).level_correct
    }

    pub fn check_module_levels(&mut self, module: NodeId) -> bool {
        let data = self.node(module).module().expect("a module");
        if data.is_level_checked {
            return self.fields(module).level_correct;
        }
        let sections = data.op_defs_in_recursive_section.clone();
        self.arena.node_mut(module).module_mut().expect("a module").is_level_checked = true;
        let mut first = 0;
        while first < sections.len() {
            let section = self.node(sections[first]).op_def().expect("a definition").recursive_section;
            let mut end = first;
            while end < sections.len()
                && self.node(sections[end]).op_def().expect("a definition").recursive_section == section
            {
                let definition = sections[end];
                let in_recursive = self.node(definition).op_def().expect("a definition").in_recursive;
                if in_recursive {
                    self.arena.fields_mut(definition).level_checked = 1;
                    let op_def = self.arena.node_mut(definition).op_def_mut().expect("a definition");
                    op_def.max_levels = vec![ACTION_LEVEL; op_def.max_levels.len()];
                    op_def.weights = vec![1; op_def.weights.len()];
                } else {
                    self.arena.fields_mut(definition).level_checked = 0;
                }
                end += 1;
            }
            let members = sections[first..end].to_vec();
            let level_params = self.arena.new_set();
            let all_params = self.arena.new_set();
            let mut max_level = 0;
            for definition in &members {
                let in_recursive = self.node(*definition).op_def().expect("a definition").in_recursive;
                if in_recursive {
                    self.arena.fields_mut(*definition).level_checked = 0;
                }
                self.check_definition(*definition, 1);
                if !in_recursive {
                    continue;
                }
                let op_def = self.node(*definition).op_def().expect("a definition");
                let max_levels = op_def.max_levels.clone();
                let location = op_def.location;
                let name = op_def.name.clone();
                for (index, level) in max_levels.iter().enumerate() {
                    if *level >= ACTION_LEVEL {
                        continue;
                    }
                    self.add_error(location, format!("Argument {} of recursive operator {name} is primed", index + 1), None);
                }
                let fields = self.fields(*definition);
                max_level = max_level.max(fields.level);
                self.add_all(level_params, fields.level_params);
                self.add_all(all_params, fields.all_params);
            }
            for definition in &members {
                if self.node(*definition).op_def().expect("a definition").in_recursive {
                    self.arena.fields_mut(*definition).level_checked = 2;
                }
                let fields = self.fields(*definition);
                self.arena.fields_mut(*definition).level = fields.level.max(max_level);
                self.add_all(fields.level_params, level_params);
                self.add_all(fields.all_params, all_params);
            }
            for definition in &members {
                if self.node(*definition).op_def().expect("a definition").in_recursive {
                    self.arena.fields_mut(*definition).level_checked = 1;
                }
                self.check_definition(*definition, 2);
            }
            self.set_section_applied_params(&members);
            first = end;
        }
        self.arena.fields_mut(module).level_correct = true;
        let inner_modules: Vec<NodeId> = self
            .node(module)
            .module()
            .expect("a module")
            .definitions
            .iter()
            .copied()
            .filter(|definition| self.node(*definition).is_module())
            .collect();
        for inner in inner_modules {
            if !self.check_module_levels(inner) {
                self.arena.fields_mut(module).level_correct = false;
            }
        }
        let definitions = self.arena.get_op_defs(module);
        for definition in &definitions {
            if !self.check_definition(*definition, 1) {
                self.arena.fields_mut(module).level_correct = false;
            }
        }
        for definition in self.arena.get_thm_or_assump_defs(module) {
            if !self.check_theorem_definition(definition, 1) {
                self.arena.fields_mut(module).level_correct = false;
            }
        }
        let top_level = self.node(module).module().expect("a module").top_level.clone();
        for node in &top_level {
            if !self.check_level(*node, 1) {
                self.arena.fields_mut(module).level_correct = false;
            }
        }
        let module_fields = self.fields(module);
        if !self.is_constant_module(module) {
            for declaration in self.arena.get_declarations(module, CONSTANT_DECL_KIND) {
                self.put_level_constraint(module_fields.level_constraints, declaration, CONSTANT_LEVEL);
            }
        }
        for definition in &definitions {
            let fields = self.fields(*definition);
            let params = self.node(*definition).op_def().expect("a definition").params.clone().unwrap_or_default();
            self.put_level_constraints(module_fields.level_constraints, fields.level_constraints, |_checker, _param| true);
            self.put_arg_level_constraints(
                module_fields.arg_level_constraints,
                fields.arg_level_constraints,
                |_checker, _constraint| true,
            );
            self.add_arg_level_params(module_fields.arg_level_params, fields.arg_level_params, |_checker, argument| {
                !is_occurring(argument, &params)
            });
        }
        for node in &top_level {
            let fields = self.fields(*node);
            self.put_level_constraints(module_fields.level_constraints, fields.level_constraints, |_checker, _param| true);
            self.put_arg_level_constraints(
                module_fields.arg_level_constraints,
                fields.arg_level_constraints,
                |_checker, _constraint| true,
            );
            self.add_arg_level_params(module_fields.arg_level_params, fields.arg_level_params, |_checker, _argument| true);
        }
        self.fields(module).level_correct
    }

    fn check_subnodes(&mut self, node: NodeId, subnodes: &[NodeId], iteration: i32) -> bool {
        let fields = self.fields(node);
        if fields.level_checked >= iteration {
            return fields.level_correct;
        }
        self.arena.fields_mut(node).level_checked = iteration;
        for subnode in subnodes {
            let subnode_ref = self.node(*subnode);
            if subnode_ref.is_module() || subnode_ref.is_def_kind(DefKind::ModuleInstance) {
                continue;
            }
            let is_correct = self.check_level(*subnode, iteration);
            let subnode_fields = self.fields(*subnode);
            let node_fields = self.arena.fields_mut(node);
            node_fields.level_correct = is_correct && node_fields.level_correct;
            node_fields.level = node_fields.level.max(subnode_fields.level);
            self.merge_levels(node, *subnode);
            let target = self.fields(node).non_leibniz_params;
            self.add_all(target, subnode_fields.non_leibniz_params);
        }
        self.fields(node).level_correct
    }

    fn check_temporal_proof(&mut self, proof: Option<NodeId>) {
        let Some(proof) = proof else {
            return;
        };
        let NodeKind::NonLeafProof { steps, .. } = &self.node(proof).kind else {
            return;
        };
        for step in steps.clone() {
            let NodeKind::Theorem { body, proof: step_proof, .. } = self.node(step).kind else {
                continue;
            };
            let Some(application) = self.node(body).appl() else {
                continue;
            };
            let name = self.name(application.operator);
            let location = application.location;
            let level = self.level(body);
            if name == "$Take" || name == "$Witness" || name == "$Have" {
                if level != CONSTANT_LEVEL {
                    self.add_error(location, "Non-constant TAKE, WITNESS, or HAVE for temporal goal.".to_string(), None);
                }
            } else if name == "$Pfcase" {
                if level != CONSTANT_LEVEL {
                    self.add_error(location, "Non-constant CASE for temporal goal.".to_string(), None);
                }
                self.check_temporal_proof(step_proof);
            } else if name == "$Qed" {
                self.check_temporal_proof(step_proof);
            }
        }
    }

    fn check_instance(&mut self, node: NodeId, iteration: i32) -> bool {
        let fields = self.fields(node);
        if fields.level_checked >= iteration {
            return fields.level_correct;
        }
        let NodeKind::Instance { module, substs, location, params, .. } = &self.node(node).kind else {
            unreachable!("an instance");
        };
        let (module, substs, location, params) = (*module, substs.clone(), *location, params.clone());
        let level_params = self.arena.new_set();
        let node_fields = self.arena.fields_mut(node);
        node_fields.level_checked = iteration;
        node_fields.level_params = level_params;
        node_fields.level_correct = true;
        if !self.check_module_levels(module) {
            self.arena.fields_mut(node).level_correct = false;
        }
        for subst in &substs {
            if !self.check_level(subst.expr, iteration) {
                self.arena.fields_mut(node).level_correct = false;
            }
        }
        let is_constant = self.is_constant_module(module);
        let module_name = self.name(module);
        for subst in &substs {
            let op_name = self.name(subst.op);
            if !is_constant && self.level(subst.expr) > self.level(subst.op) {
                if self.check_level(subst.expr, iteration) {
                    let op_level = self.level(subst.op);
                    self.add_error(
                        location,
                        format!(
                            "Level error in instantiating module '{module_name}':\nThe level of the expression or operator substituted for '{op_name}' \nmust be at most {op_level}."
                        ),
                        None,
                    );
                }
                self.arena.fields_mut(node).level_correct = false;
            }
            if let NodeKind::OpArg { op, .. } = self.node(subst.expr).kind {
                let op_node = self.node(op);
                let is_checked = match &op_node.kind {
                    NodeKind::OpDef(definition) => {
                        definition.def_kind == DefKind::UserDefined || definition.def_kind == DefKind::BuiltIn
                    }
                    // Deviation from SANY: tla-ts checks that a substituted theorem is Leibniz, which InstanceNode checks only for an OpDefNode, so SANY accepts Op <- I!T for THEOREM T == w' = 0 and w <- a.
                    NodeKind::ThmOrAssumpDef(_) => true,
                    _ => false,
                };
                let is_leibniz = get_def_view(op_node).is_some_and(|view| view.is_leibniz);
                if is_checked && !is_leibniz {
                    self.add_error(
                        location,
                        format!(
                            "Error in instantiating module '{module_name}':\n A non-Leibniz operator substituted for '{op_name}'."
                        ),
                        None,
                    );
                }
            }
        }
        let module_fields = self.fields(module);
        for subst in &substs {
            let op_name = self.name(subst.op);
            let bound = self.arena.constraints[module_fields.level_constraints as usize].get(subst.op).copied();
            if let Some(bound) = bound {
                if self.level(subst.expr) > bound {
                    if self.check_level(subst.expr, iteration) {
                        self.add_error(
                            location,
                            format!(
                                "Level error in instantiating module '{module_name}':\nThe level of the expression or operator substituted for '{op_name}' \nmust be at most {bound}."
                            ),
                            None,
                        );
                    }
                    self.arena.fields_mut(node).level_correct = false;
                }
            }
            let op_arity = get_symbol_arity(self.node(subst.op));
            let NodeKind::OpArg { op: definition, .. } = self.node(subst.expr).kind else {
                continue;
            };
            if op_arity <= 0 || !matches!(self.node(definition).kind, NodeKind::OpDef(_)) {
                continue;
            }
            let is_definition_correct = self.check_level(definition, iteration);
            let definition_name = self.name(definition);
            for position in 0..op_arity {
                let minimum = self.arena.arg_constraints[module_fields.arg_level_constraints as usize]
                    .get((self.uid(subst.op), position))
                    .map(|constraint| constraint.level);
                let Some(minimum) = minimum else {
                    continue;
                };
                if get_def_view(self.node(definition)).expect("a definition").get_max_level(position as usize) >= minimum {
                    continue;
                }
                if is_definition_correct {
                    self.add_error(
                        location,
                        format!(
                            "Level error in instantiating module '{module_name}':\nThe level of the argument {} of the operator {definition_name} \nmust be at least {minimum}.",
                            position + 1
                        ),
                        None,
                    );
                }
                self.arena.fields_mut(node).level_correct = false;
            }
        }
        let module_arguments: Vec<ArgLevelParam> =
            self.arena.arg_params[module_fields.arg_level_params as usize].entries.iter().map(|entry| entry.1).collect();
        for argument_level in module_arguments {
            for op_subst in &substs {
                for param_subst in &substs {
                    if argument_level.op != op_subst.op || argument_level.param != param_subst.op {
                        continue;
                    }
                    let NodeKind::OpArg { op: operator, .. } = self.node(op_subst.expr).kind else {
                        continue;
                    };
                    let is_operator_correct = self.check_level(operator, iteration);
                    if !matches!(self.node(operator).kind, NodeKind::OpDef(_)) {
                        continue;
                    }
                    let maximum =
                        get_def_view(self.node(operator)).expect("a definition").get_max_level(argument_level.index as usize);
                    if self.level(param_subst.expr) <= maximum {
                        continue;
                    }
                    if is_operator_correct && self.check_level(param_subst.expr, iteration) {
                        let op_name = self.name(op_subst.op);
                        self.add_error(
                            location,
                            format!(
                                "Level error when instantiating module '{module_name}':\nThe level of the argument {} of the operator {op_name}' \nmust be at most {maximum}.",
                                argument_level.index
                            ),
                            None,
                        );
                    }
                    self.arena.fields_mut(node).level_correct = false;
                }
            }
        }
        let node_fields = self.fields(node);
        let substituted = self.get_substituted_level_constraints(module_fields, &substs, is_constant, iteration);
        self.put_level_constraints(node_fields.level_constraints, substituted, |_checker, symbol| !params.contains(&symbol));
        for subst in &substs {
            let source = self.fields(subst.expr).level_constraints;
            self.put_level_constraints(node_fields.level_constraints, source, |_checker, symbol| !params.contains(&symbol));
        }
        let substituted = self.get_substituted_arg_level_constraints(module_fields, &substs, iteration);
        self.put_arg_level_constraints(node_fields.arg_level_constraints, substituted, |_checker, constraint| {
            !params.contains(&constraint.param)
        });
        for subst in &substs {
            let source = self.fields(subst.expr).arg_level_constraints;
            self.put_arg_level_constraints(node_fields.arg_level_constraints, source, |_checker, constraint| {
                !params.contains(&constraint.param)
            });
        }
        let substituted = self.get_substituted_arg_level_params(module_fields.arg_level_params, &substs);
        self.add_arg_level_params(node_fields.arg_level_params, substituted, |_checker, argument| {
            !is_occurring(argument, &params)
        });
        for subst in &substs {
            let source = self.fields(subst.expr).arg_level_params;
            self.add_arg_level_params(node_fields.arg_level_params, source, |_checker, argument| {
                !is_occurring(argument, &params)
            });
        }
        self.fields(node).level_correct
    }

    pub fn check_level(&mut self, node: NodeId, iteration: i32) -> bool {
        let fields = self.fields(node);
        match &self.node(node).kind {
            NodeKind::Module(_) => self.check_module_levels(node),
            NodeKind::OpAppl(_) => self.check_application(node, iteration),
            NodeKind::OpDef(_) => self.check_definition(node, iteration),
            NodeKind::ThmOrAssumpDef(_) => self.check_theorem_definition(node, iteration),
            NodeKind::FormalParam { .. } => {
                if fields.level_checked != 0 {
                    return true;
                }
                self.arena.fields_mut(node).level_checked = iteration;
                self.set_add(fields.level_params, node);
                self.set_add(fields.all_params, node);
                true
            }
            NodeKind::OpDecl { .. } => true,
            NodeKind::Numeral { .. } | NodeKind::String { .. } | NodeKind::Decimal { .. } => {
                if fields.level_checked < iteration {
                    self.arena.fields_mut(node).level_checked = iteration;
                }
                true
            }
            NodeKind::OpArg { op, .. } => {
                if fields.level_checked >= iteration {
                    return fields.level_correct;
                }
                let operator = *op;
                self.arena.fields_mut(node).level_checked = iteration;
                let is_correct = self.check_level(operator, iteration);
                self.arena.fields_mut(node).level_correct = is_correct;
                if self.node(operator).is_module() {
                    return is_correct;
                }
                let level = self.level(operator);
                self.arena.fields_mut(node).level = level;
                self.share_levels(node, operator);
                is_correct
            }
            NodeKind::LetIn { op_defs, instances, body, .. } => {
                if fields.level_checked >= iteration {
                    return fields.level_correct;
                }
                let (op_defs, instances, body) = (op_defs.clone(), instances.clone(), *body);
                let node_fields = self.arena.fields_mut(node);
                node_fields.level_checked = iteration;
                node_fields.level_correct = true;
                let definitions: Vec<NodeId> = op_defs
                    .into_iter()
                    .filter(|definition| !self.node(*definition).is_def_kind(DefKind::ModuleInstance))
                    .collect();
                for definition in &definitions {
                    if !self.check_level(*definition, iteration) {
                        self.arena.fields_mut(node).level_correct = false;
                    }
                }
                if !self.check_level(body, iteration) {
                    self.arena.fields_mut(node).level_correct = false;
                }
                for instance in &instances {
                    if !self.check_level(*instance, iteration) {
                        self.arena.fields_mut(node).level_correct = false;
                    }
                }
                let body_fields = self.fields(body);
                let level_params = self.new_set_with(&self.set_items(body_fields.level_params));
                let all_params = self.new_set_with(&self.set_items(body_fields.all_params));
                // Deviation from SANY: tla-ts keeps a LET body's nonLeibnizParams, which LetInNode#levelCheck drops, so SANY accepts F(a) == LET L == 1 IN ENABLED (x' = a) for an operator constant.
                let non_leibniz_params = self.new_set_with(&self.set_items(body_fields.non_leibniz_params));
                let node_fields = self.arena.fields_mut(node);
                node_fields.level = body_fields.level;
                node_fields.level_params = level_params;
                node_fields.all_params = all_params;
                node_fields.applied_params = body_fields.applied_params;
                node_fields.non_leibniz_params = non_leibniz_params;
                let required = self.get_required_args(body);
                self.add_required_leibniz_args(node, required);
                for definition in &definitions {
                    let params = get_def_view(self.node(*definition)).expect("a definition").params.to_vec();
                    let required: Vec<RequiredLeibnizArg> = self
                        .get_required_args(*definition)
                        .into_iter()
                        .filter(|required| !params.contains(&required.param))
                        .collect();
                    self.add_required_leibniz_args(node, required);
                }
                let node_fields = self.fields(node);
                self.put_level_constraints(node_fields.level_constraints, body_fields.level_constraints, |_checker, _param| true);
                for definition in &definitions {
                    let source = self.fields(*definition).level_constraints;
                    self.put_level_constraints(node_fields.level_constraints, source, |_checker, _param| true);
                }
                self.put_arg_level_constraints(
                    node_fields.arg_level_constraints,
                    body_fields.arg_level_constraints,
                    |_checker, _constraint| true,
                );
                for definition in &definitions {
                    let source = self.fields(*definition).arg_level_constraints;
                    self.put_arg_level_constraints(node_fields.arg_level_constraints, source, |_checker, _constraint| true);
                }
                self.add_arg_level_params(node_fields.arg_level_params, body_fields.arg_level_params, |_checker, _argument| true);
                for definition in &definitions {
                    let params = match &self.node(*definition).kind {
                        NodeKind::OpDef(op_def) => op_def.params.clone().unwrap_or_default(),
                        _ => vec![],
                    };
                    let source = self.fields(*definition).arg_level_params;
                    self.add_arg_level_params(node_fields.arg_level_params, source, |_checker, argument| {
                        !is_occurring(argument, &params)
                    });
                }
                for instance in &instances {
                    let source = self.fields(*instance).arg_level_params;
                    self.add_arg_level_params(node_fields.arg_level_params, source, |_checker, _argument| true);
                }
                self.fields(node).level_correct
            }
            NodeKind::Label { params, body, .. } => {
                if fields.level_checked >= iteration {
                    return true;
                }
                let (params, body) = (params.clone(), *body);
                self.arena.fields_mut(node).level_checked = iteration;
                for param in &params {
                    self.check_level(*param, iteration);
                }
                let is_correct = self.check_level(body, iteration);
                let body_fields = self.fields(body);
                self.arena.fields_mut(node).level = body_fields.level;
                self.share_levels(node, body);
                // Deviation from SANY: tla-ts keeps a labeled body's nonLeibnizParams, which LabelNode drops, so SANY accepts F(a) == lab :: ENABLED (x' = a) for an operator constant.
                self.arena.fields_mut(node).non_leibniz_params = body_fields.non_leibniz_params;
                is_correct
            }
            NodeKind::At { except, component, .. } => {
                if fields.level_checked >= iteration {
                    return true;
                }
                let (except, component) = (*except, *component);
                self.arena.fields_mut(node).level_checked = iteration;
                let args = self.node(except).appl().expect("an application").operands.clone();
                let Some(first) = args.first().copied().flatten() else {
                    return true;
                };
                self.check_level(first, iteration);
                let mut level = self.level(first);
                let mut parts = vec![first];
                for argument in args.iter().skip(1) {
                    let Some(argument) = *argument else {
                        continue;
                    };
                    self.check_level(argument, iteration);
                    if argument == component {
                        break;
                    }
                    level = level.max(self.level(argument));
                    parts.push(argument);
                }
                self.arena.fields_mut(node).level = level;
                for part in parts {
                    self.merge_levels(node, part);
                }
                true
            }
            NodeKind::SubstIn { is_ap, substs, body, instantiated_module, .. } => {
                if fields.level_checked >= iteration {
                    return fields.level_correct;
                }
                let (is_ap, substs, body, instantiated_module) = (*is_ap, substs.clone(), *body, *instantiated_module);
                let node_fields = self.arena.fields_mut(node);
                node_fields.level_checked = iteration;
                node_fields.level_correct = true;
                if !self.check_level(body, iteration) {
                    self.arena.fields_mut(node).level_correct = false;
                }
                for subst in &substs {
                    if !self.check_level(subst.expr, iteration) {
                        self.arena.fields_mut(node).level_correct = false;
                    }
                }
                let body_fields = self.fields(body);
                let mut level = body_fields.level;
                for subst in &substs {
                    if self.set_has(body_fields.level_params, subst.op) {
                        level = level.max(self.level(subst.expr));
                    }
                }
                self.arena.fields_mut(node).level = level;
                let node_fields = self.fields(node);
                for param in self.set_items(body_fields.level_params) {
                    let items = self.get_substituted_params(param, &substs, false);
                    self.add_all_items(node_fields.level_params, &items);
                }
                let applied = self.get_substituted_applied_params(body, &substs);
                self.arena.fields_mut(node).applied_params = applied;
                if is_ap {
                    for param in self.set_items(body_fields.all_params) {
                        let items = self.get_substituted_params(param, &substs, true);
                        self.add_all_items(node_fields.all_params, &items);
                    }
                    // Deviation from SANY: tla-ts substitutes an instanced theorem's nonLeibnizParams as SubstInNode does, which APSubstInNode omits, so SANY accepts F(a) == I(a)!T for THEOREM T == w' = 0 and w <- a.
                    let non_leibniz_params = self.new_set_with(&self.set_items(body_fields.non_leibniz_params));
                    self.arena.fields_mut(node).non_leibniz_params = non_leibniz_params;
                    for subst in &substs {
                        if self.set_has(body_fields.all_params, subst.op) {
                            self.add_substituted_non_leibniz_params(node, body, *subst);
                        }
                    }
                } else {
                    let all_params = self.new_set_with(&self.set_items(body_fields.all_params));
                    let non_leibniz_params = self.new_set_with(&self.set_items(body_fields.non_leibniz_params));
                    let node_fields = self.arena.fields_mut(node);
                    node_fields.all_params = all_params;
                    node_fields.non_leibniz_params = non_leibniz_params;
                    for subst in &substs {
                        if !self.set_has(all_params, subst.op) {
                            continue;
                        }
                        self.set_delete(all_params, subst.op);
                        let source = self.fields(subst.expr).all_params;
                        self.add_all(all_params, source);
                        self.add_substituted_non_leibniz_params(node, body, *subst);
                    }
                }
                let required: Vec<RequiredLeibnizArg> = self
                    .get_required_args(body)
                    .into_iter()
                    .filter(|required| get_substitute(required.param, &substs).is_none())
                    .collect();
                self.add_required_leibniz_args(node, required);
                for subst in &substs {
                    let required = self.get_required_args(subst.expr);
                    self.add_required_leibniz_args(node, required);
                    let required = self.get_substituted_leibniz_args(instantiated_module, *subst);
                    self.add_required_leibniz_args(node, required);
                }
                let is_constant = self.is_constant_module(instantiated_module);
                let body_fields = self.fields(body);
                let level_constraints = self.get_substituted_level_constraints(body_fields, &substs, is_constant, iteration);
                self.arena.fields_mut(node).level_constraints = level_constraints;
                let body_fields = self.fields(body);
                let arg_level_constraints = self.get_substituted_arg_level_constraints(body_fields, &substs, iteration);
                self.arena.fields_mut(node).arg_level_constraints = arg_level_constraints;
                let body_fields = self.fields(body);
                let arg_level_params = self.get_substituted_arg_level_params(body_fields.arg_level_params, &substs);
                self.arena.fields_mut(node).arg_level_params = arg_level_params;
                self.fields(node).level_correct
            }
            NodeKind::Instance { .. } => self.check_instance(node, iteration),
            NodeKind::Assume { definition, body, location } => {
                if fields.level_checked >= iteration {
                    return true;
                }
                let (definition, body, location) = (*definition, *body, *location);
                self.arena.fields_mut(node).level_checked = iteration;
                let is_body_correct = self.check_level(body, iteration);
                let is_definition_correct = definition.is_none_or(|definition| self.check_level(definition, iteration));
                let level = self.level(body);
                self.arena.fields_mut(node).level = level;
                self.share_levels(node, body);
                if level != CONSTANT_LEVEL {
                    self.add_error(
                        location,
                        format!("Level error: assumptions must be level 0 (Constant), \nbut this one has level {level}."),
                        None,
                    );
                }
                is_body_correct && is_definition_correct
            }
            NodeKind::Theorem { definition, body, proof, .. } => {
                // SANY's TheoremNode declares its own levelChecked, so levelCheckSubnodes still runs on it.
                if fields.level_checked >= iteration {
                    return true;
                }
                let (definition, body, proof) = (*definition, *body, *proof);
                let mut subnodes = vec![definition.unwrap_or(body)];
                subnodes.extend(proof);
                let is_correct = self.check_subnodes(node, &subnodes, iteration);
                if let Some(application) = self.node(body).appl() {
                    if self.name(application.operator) == "$Pick" && self.level(body) == TEMPORAL_LEVEL {
                        for range in application.ranges.clone() {
                            if self.level(range) == CONSTANT_LEVEL {
                                continue;
                            }
                            let location = self.location(range);
                            self.add_error(location, "Non-constant bound of temporal PICK.".to_string(), None);
                        }
                    }
                }
                // Deviation from SANY: SANY reads a LabelNode's unset level field here, so it skips the proof of a labeled temporal goal.
                if self.level(body) == TEMPORAL_LEVEL {
                    self.check_temporal_proof(proof);
                }
                is_correct
            }
            NodeKind::LeafProof { facts, .. } | NodeKind::UseOrHide { facts, .. } => {
                let facts = facts.clone();
                self.check_subnodes(node, &facts, iteration)
            }
            NodeKind::NonLeafProof { steps, instances, .. } => {
                let mut subnodes = steps.clone();
                subnodes.extend(instances.iter().copied());
                self.check_subnodes(node, &subnodes, iteration)
            }
            NodeKind::DefStep { defs, .. } => {
                let defs = defs.clone();
                self.check_subnodes(node, &defs, iteration)
            }
            NodeKind::NewSymb { declaration, set, location } => {
                if fields.level_checked >= iteration {
                    return fields.level_correct;
                }
                let (declaration, set, location) = (*declaration, *set, *location);
                let declaration_level = self.level(declaration);
                let node_fields = self.arena.fields_mut(node);
                node_fields.level_checked = iteration;
                node_fields.level = declaration_level;
                let Some(set) = set else {
                    return self.fields(node).level_correct;
                };
                let is_correct = self.check_level(set, iteration);
                let set_fields = self.fields(set);
                let node_fields = self.arena.fields_mut(node);
                node_fields.level_correct = is_correct;
                node_fields.level = node_fields.level.max(set_fields.level);
                if node_fields.level == TEMPORAL_LEVEL {
                    node_fields.level_correct = false;
                    self.add_error(location, "Level error:\nTemporal formula used as set.".to_string(), None);
                }
                self.share_levels(node, set);
                // Deviation from SANY: tla-ts keeps a NEW symbol's set's nonLeibnizParams, which NewSymbNode#levelCheck drops, so SANY accepts F(a) == I(a)!T for THEOREM T == ASSUME NEW b \in {w'} PROVE TRUE and w <- a.
                self.arena.fields_mut(node).non_leibniz_params = set_fields.non_leibniz_params;
                self.fields(node).level_correct
            }
            NodeKind::AssumeProve { assumptions, goal, .. } => {
                if fields.level_checked >= iteration {
                    return fields.level_correct;
                }
                let (assumptions, goal) = (assumptions.clone(), *goal);
                let node_fields = self.arena.fields_mut(node);
                node_fields.level_checked = iteration;
                node_fields.level_correct = true;
                for assumption in &assumptions {
                    if !self.check_level(*assumption, iteration) {
                        self.arena.fields_mut(node).level_correct = false;
                    }
                }
                self.check_level(goal, iteration);
                let mut level = self.level(goal);
                for assumption in &assumptions {
                    level = level.max(self.level(*assumption));
                }
                self.arena.fields_mut(node).level = level;
                let mut parts = vec![goal];
                parts.extend(assumptions.iter().copied());
                for part in &parts {
                    self.merge_levels(node, *part);
                    // Deviation from SANY: tla-ts keeps an ASSUME/PROVE's nonLeibnizParams, which AssumeProveNode#levelCheck drops, so SANY accepts F(a) == I(a)!T for THEOREM T == ASSUME TRUE PROVE w' = 0 and w <- a.
                    let target = self.fields(node).non_leibniz_params;
                    let source = self.fields(*part).non_leibniz_params;
                    self.add_all(target, source);
                }
                if parts.iter().any(|part| self.has_applied_params(*part)) {
                    let applied = self.arena.new_set();
                    for part in &parts {
                        let source = self.get_applied_or_level(*part);
                        self.add_all(applied, source);
                    }
                    self.arena.fields_mut(node).applied_params = Some(applied);
                }
                let node_fields = self.fields(node);
                if node_fields.level_correct {
                    for param in self.set_items(node_fields.level_params) {
                        let is_constant = matches!(
                            self.node(param).kind,
                            NodeKind::OpDecl { decl_kind, .. } if decl_kind == CONSTANT_DECL_KIND
                        );
                        if is_constant {
                            self.put_level_constraint(node_fields.level_constraints, param, ACTION_LEVEL);
                        }
                    }
                }
                node_fields.level_correct
            }
        }
    }
}

fn set_leibniz_arg(values: &mut Vec<bool>, index: usize) {
    if values.len() <= index {
        values.resize(index + 1, true);
    }
    values[index] = false;
}
