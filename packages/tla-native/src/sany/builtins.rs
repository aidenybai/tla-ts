use crate::sany::generation::Generation;
use crate::sany::nodes::{DefKind, Location, NodeId, NodeKind, OpDef};

type BuiltinOperator = (&'static str, i32, i32, Option<&'static [i32]>, Option<&'static [i32]>);

pub const BUILTIN_OPERATORS: [BuiltinOperator; 72] = [
    ("STRING", 0, 0, Some(&[]), Some(&[])),
    ("FALSE", 0, 0, Some(&[]), Some(&[])),
    ("TRUE", 0, 0, Some(&[]), Some(&[])),
    ("BOOLEAN", 0, 0, Some(&[]), Some(&[])),
    ("=", 2, 0, Some(&[2, 2]), Some(&[1, 1])),
    ("/=", 2, 0, Some(&[2, 2]), Some(&[1, 1])),
    (".", 2, 0, None, None),
    ("'", 1, 2, Some(&[1]), Some(&[0])),
    ("\\lnot", 1, 0, Some(&[3]), Some(&[1])),
    ("\\neg", 1, 0, None, None),
    ("\\land", 2, 0, Some(&[3, 3]), Some(&[1, 1])),
    ("\\lor", 2, 0, Some(&[3, 3]), Some(&[1, 1])),
    ("\\equiv", 2, 0, Some(&[3, 3]), Some(&[1, 1])),
    ("=>", 2, 0, Some(&[3, 3]), Some(&[1, 1])),
    ("SUBSET", 1, 0, Some(&[2]), Some(&[1])),
    ("UNION", 1, 0, Some(&[2]), Some(&[1])),
    ("DOMAIN", 1, 0, Some(&[2]), Some(&[1])),
    ("\\subseteq", 2, 0, Some(&[2, 2]), Some(&[1, 1])),
    ("\\in", 2, 0, Some(&[2, 2]), Some(&[1, 1])),
    ("\\notin", 2, 0, Some(&[2, 2]), Some(&[1, 1])),
    ("\\", 2, 0, Some(&[2, 2]), Some(&[1, 1])),
    ("\\intersect", 2, 0, Some(&[2, 2]), Some(&[1, 1])),
    ("\\union", 2, 0, Some(&[2, 2]), Some(&[1, 1])),
    ("\\times", 2, 0, Some(&[2, 2]), Some(&[1, 1])),
    ("~>", 2, 3, Some(&[3, 3]), Some(&[0, 0])),
    ("[]", 1, 3, Some(&[3]), Some(&[0])),
    ("<>", 1, 3, Some(&[3]), Some(&[0])),
    ("ENABLED", 1, 1, Some(&[2]), Some(&[0])),
    ("UNCHANGED", 1, 2, Some(&[1]), Some(&[0])),
    ("\\cdot", 2, 2, Some(&[2, 2]), Some(&[0, 0])),
    ("-+->", 2, 3, Some(&[3, 3]), Some(&[0, 0])),
    ("$AngleAct", 2, 2, Some(&[2, 1]), Some(&[0, 0])),
    ("$BoundedChoose", -1, 0, Some(&[2]), Some(&[1])),
    ("$BoundedExists", -1, 0, Some(&[3]), Some(&[1])),
    ("$BoundedForall", -1, 0, Some(&[3]), Some(&[1])),
    ("$CartesianProd", -1, 0, Some(&[2]), Some(&[1])),
    ("$Case", -1, 0, Some(&[3]), Some(&[1])),
    ("$ConjList", -1, 0, Some(&[3]), Some(&[1])),
    ("$DisjList", -1, 0, Some(&[3]), Some(&[1])),
    ("$Except", -1, 0, Some(&[2]), Some(&[1])),
    ("$FcnApply", 2, 0, Some(&[2, 2]), Some(&[1, 1])),
    ("$FcnConstructor", -1, 0, Some(&[3]), Some(&[1])),
    ("$IfThenElse", 3, 0, Some(&[3, 3, 3]), Some(&[1, 1, 1])),
    ("$NonRecursiveFcnSpec", 1, 0, Some(&[3]), Some(&[1])),
    ("$Pair", 2, 0, Some(&[3, 3]), Some(&[1, 1])),
    ("$RcdConstructor", -1, 0, Some(&[3]), Some(&[1])),
    ("$RcdSelect", 2, 0, Some(&[2, 0]), Some(&[1, 1])),
    ("$RecursiveFcnSpec", 1, 0, Some(&[3]), Some(&[1])),
    ("$Seq", -1, 0, Some(&[2]), Some(&[1])),
    ("$SetEnumerate", -1, 0, Some(&[2]), Some(&[1])),
    ("$SetOfAll", -1, 0, Some(&[2]), Some(&[1])),
    ("$SetOfFcns", -1, 0, Some(&[2]), Some(&[1])),
    ("$SetOfRcds", -1, 0, Some(&[2]), Some(&[1])),
    ("$SF", 2, 3, Some(&[1, 2]), Some(&[0, 0])),
    ("$SquareAct", 2, 2, Some(&[2, 1]), Some(&[0, 0])),
    ("$SubsetOf", 1, 0, Some(&[2]), Some(&[1])),
    ("$TemporalExists", 1, 3, Some(&[3]), Some(&[0])),
    ("$TemporalForall", 1, 3, Some(&[3]), Some(&[0])),
    ("$TemporalWhile", 2, 3, Some(&[3, 3]), Some(&[0, 0])),
    ("$Tuple", -1, 0, Some(&[2]), Some(&[1])),
    ("$UnboundedChoose", 1, 0, Some(&[2]), Some(&[1])),
    ("$UnboundedExists", 1, 0, Some(&[3]), Some(&[1])),
    ("$UnboundedForall", 1, 0, Some(&[3]), Some(&[1])),
    ("$WF", 2, 3, Some(&[1, 2]), Some(&[0, 0])),
    ("$Nop", 1, 0, Some(&[3]), Some(&[1])),
    ("$Qed", 0, 0, Some(&[]), Some(&[])),
    ("$Pfcase", 1, 0, Some(&[3]), Some(&[1])),
    ("$Have", 1, 0, Some(&[3]), Some(&[1])),
    ("$Take", 1, 0, Some(&[3]), Some(&[1])),
    ("$Pick", 1, 0, Some(&[3]), Some(&[1])),
    ("$Witness", -1, 0, Some(&[2]), Some(&[1])),
    ("$Suffices", 1, 0, Some(&[3]), Some(&[1])),
];

pub const BUILTIN_LOCATION: Location = Location {
    file: "--TLA+ BUILTINS--",
    begin_line: 0,
    begin_column: 0,
    end_line: 0,
    end_column: 0,
};

fn get_first(values: &[i32]) -> Vec<i32> {
    values.iter().take(1).copied().collect()
}

// SANY's order: OpDefNode's constructor numbers each builtin, then its phony parameters.
pub fn create_builtins(generation: &mut Generation<'_>) -> Vec<NodeId> {
    BUILTIN_OPERATORS
        .iter()
        .map(|operator| {
            let (name, arity, level, max_levels, weights) = *operator;
            let id = generation.get_id();
            let params = (arity >= 0).then(|| {
                (0..arity)
                    .map(|index| {
                        let param_id = generation.get_id();
                        generation.arena.create(
                            param_id,
                            NodeKind::FormalParam { name: format!("Formal_{index}"), arity: 0, location: None },
                        )
                    })
                    .collect::<Vec<NodeId>>()
            });
            let is_level_set = max_levels.is_some() && weights.is_some();
            let is_leibniz_arg: Option<Vec<bool>> = weights.map(|weights| weights.iter().map(|weight| *weight > 0).collect());
            let mut fields = generation.arena.create_level_fields(id);
            fields.level_checked = if is_level_set { 99 } else { 0 };
            fields.level = level;
            let weights = weights.unwrap_or(&[]);
            let max_levels = max_levels.unwrap_or(&[]);
            let definition = OpDef {
                def_kind: DefKind::BuiltIn,
                name: name.to_string(),
                arity,
                params,
                body: None,
                is_local: false,
                location: BUILTIN_LOCATION,
                module: None,
                source: None,
                pre_comments: vec![],
                is_defined: true,
                in_recursive: false,
                in_recursive_section: false,
                recursive_section: -1,
                let_in_level: 0,
                weights: if arity < 0 { get_first(weights) } else { weights.to_vec() },
                is_leibniz: is_leibniz_arg.as_ref().is_none_or(|values| values.iter().all(|value| *value)),
                is_leibniz_arg: if is_level_set { is_leibniz_arg } else { None },
                op_level_cond: None,
                max_levels: if arity < 0 { get_first(max_levels) } else { max_levels.to_vec() },
                min_max_level: None,
                labels: vec![],
                step: None,
            };
            generation.arena.add(fields, NodeKind::OpDef(Box::new(definition)))
        })
        .collect()
}
