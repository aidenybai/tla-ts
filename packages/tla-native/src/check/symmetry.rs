use std::cmp::Ordering;
use std::collections::HashSet;
use std::rc::Rc;

use crate::ast::{BoundPattern, Expression, ExpressionKind};

use super::config::Substitution;
use super::messages::{MessagePrinter, CODE_SYMMETRY_SET_TOO_SMALL, LEVEL_WARNING};
use super::errors::{tlc_error, CheckResult};
use super::value::{compare_function_domains, compare_values, create_function, is_tlc_enumerable, to_finite_set, FunctionClass, FunctionValue, Value};

pub struct Permutation {
    images: Vec<(Rc<str>, Value)>,
    table: Vec<Option<Value>>,
    inverse: Vec<i32>,
    moved_mask: u64,
}

impl Permutation {
    fn new(images: Vec<(Rc<str>, Value)>, ranks: &[(Rc<str>, i32)]) -> Permutation {
        let size = ranks.iter().map(|entry| entry.1 as usize + 1).max().unwrap_or(0);
        let mut table = vec![None; size];
        let mut inverse: Vec<i32> = (0..size as i32).collect();
        let mut moved_mask = 0u64;
        for (name, image) in &images {
            if let Some(entry) = ranks.iter().find(|entry| entry.0 == *name) {
                table[entry.1 as usize] = Some(image.clone());
                if let Value::Model(model) = image {
                    inverse[model.rank as usize] = entry.1;
                }
                if entry.1 < 64 {
                    moved_mask |= 1 << entry.1;
                }
            }
        }
        Permutation { images, table, inverse, moved_mask }
    }

    fn get_image<'value>(&'value self, value: &'value Value) -> &'value Value {
        if let Value::Model(model) = value {
            if let Some(Some(image)) = self.table.get(model.rank as usize) {
                return image;
            }
        }
        value
    }

    fn get_preimage_rank(&self, rank: i32) -> i32 {
        self.inverse.get(rank as usize).copied().unwrap_or(rank)
    }

    fn get(&self, name: &str) -> Option<&Value> {
        self.images.iter().find(|entry| &*entry.0 == name).map(|entry| &entry.1)
    }

    fn get_key(&self) -> String {
        let mut entries: Vec<String> =
            self.images.iter().map(|(name, image)| format!("{name}>{}", get_model_name(image))).collect();
        entries.sort();
        entries.join(",")
    }
}

fn get_model_name(value: &Value) -> &str {
    match value {
        Value::Model(model) => &model.name,
        _ => "",
    }
}

fn compose_permutations(first: &Permutation, second: &Permutation) -> Vec<(Rc<str>, Value)> {
    let mut names: Vec<Rc<str>> = vec![];
    for (name, _image) in first.images.iter().chain(&second.images) {
        if !names.contains(name) {
            names.push(name.clone());
        }
    }
    let mut composed = vec![];
    for name in names {
        let result = match first.get(&name) {
            Some(image) => Some(second.get(get_model_name(image)).unwrap_or(image)),
            None => second.get(&name),
        };
        if let Some(result) = result {
            if get_model_name(result) != &*name {
                composed.push((name, result.clone()));
            }
        }
    }
    composed
}

fn create_symmetry_error(message: &str) -> super::errors::CheckError {
    tlc_error(&format!("TLC's symmetry error: {message}"))
}

fn to_images(value: &Value) -> CheckResult<Vec<(Rc<str>, Value)>> {
    let Value::Function(function) = value else {
        return Err(create_symmetry_error("The symmetry values must be function records."));
    };
    let mut images = vec![];
    for (key, image) in function.domain.iter().zip(&function.range) {
        let (Value::Model(key_model), Value::Model(image_model)) = (key, image) else {
            return Err(create_symmetry_error("Symmetry function must have model values as domain and range."));
        };
        if key_model.name != image_model.name {
            images.push((key_model.name.clone(), image.clone()));
        }
    }
    Ok(images)
}

fn get_bound_image(pattern: &BoundPattern, set: Option<&Expression>) -> String {
    let names = match pattern {
        BoundPattern::Name { name, .. } => name.to_string(),
        BoundPattern::Tuple { names, .. } => format!("<<{}>>", names.join(",")),
    };
    match set {
        Some(set) => format!("{names}\\in{}", get_operand_image(set)),
        None => names,
    }
}

fn get_expression_image(expression: &Expression) -> String {
    let join = |elements: &[Expression]| elements.iter().map(get_operand_image).collect::<Vec<_>>().join(",");
    match &expression.kind {
        ExpressionKind::Identifier { name, .. } => name.to_string(),
        ExpressionKind::Number { text, .. } => text.to_string(),
        ExpressionKind::SetEnumeration { elements } => format!("{{{}}}", join(elements)),
        ExpressionKind::Choose { pattern, set, body } => {
            format!("CHOOSE{}:{}", get_bound_image(pattern, set.as_deref()), get_operand_image(body))
        }
        ExpressionKind::Tuple { elements } => format!("<<{}>>", join(elements)),
        ExpressionKind::Record { is_set: false, fields } => {
            let fields: Vec<String> =
                fields.iter().map(|field| format!("{}|->{}", field.name, get_operand_image(&field.value))).collect();
            format!("[{}]", fields.join(","))
        }
        ExpressionKind::FunctionConstruction { bounds, body } => {
            let bounds: Vec<String> =
                bounds.iter().map(|bound| get_bound_image(&bound.pattern, Some(&bound.set))).collect();
            format!("[{}|->{}]", bounds.join(","), get_operand_image(body))
        }
        ExpressionKind::Apply { operator, args, .. } => {
            let images: Vec<String> = args.iter().map(get_operand_image).collect();
            if operator.starts_with(|first: char| first.is_ascii_alphabetic() || first == '_') {
                format!("{operator}({})", images.join(","))
            } else {
                images.join(operator)
            }
        }
        _ => String::new(),
    }
}

// SANY gives a parenthesized expression the syntax node inside the parentheses, so only an operand keeps them.
fn get_operand_image(expression: &Expression) -> String {
    if expression.parenthesized.is_some() {
        return format!("({})", get_expression_image(expression));
    }
    get_expression_image(expression)
}

fn get_permutations_operand<'e, 'src>(expression: &'e Expression<'src>) -> Option<&'e Expression<'src>> {
    match &expression.kind {
        ExpressionKind::Apply { operator, args, .. } if operator == "Permutations" && args.len() == 1 => Some(&args[0]),
        _ => None,
    }
}

pub fn get_permuted_sets(body: &'static Expression<'static>) -> &'static [Expression<'static>] {
    match &body.kind {
        ExpressionKind::Apply { args, .. } => args,
        ExpressionKind::SetEnumeration { elements } => elements,
        _ => &[],
    }
}

pub fn get_checked_operand(node: &'static Expression<'static>, substitutions: &[Substitution]) -> Option<&'static Expression<'static>> {
    let operand = get_permutations_operand(node)?;
    let ExpressionKind::Identifier { name, .. } = &operand.kind else {
        return None;
    };
    if substitutions.iter().any(|substitution| substitution.name == *name) {
        return None;
    }
    Some(operand)
}

fn warn_small_sets(offenders: &[&Expression<'static>], substitutions: &[Substitution], printer: &MessagePrinter) {
    if offenders.is_empty() {
        return;
    }
    let names: Vec<String> = offenders
        .iter()
        .map(|offender| {
            let image = match get_permutations_operand(offender) {
                Some(operand) => get_operand_image(operand),
                None => get_expression_image(offender),
            };
            substitutions
                .iter()
                .find(|substitution| substitution.target == image)
                .map_or(image, |substitution| substitution.name.clone())
        })
        .collect();
    let is_plural = offenders.len() > 1;
    printer.print(CODE_SYMMETRY_SET_TOO_SMALL, LEVEL_WARNING, &format!(
        "The set{} {} {} been defined to be a symmetry set but contain{} less than two elements.",
        if is_plural { "s" } else { "" },
        names.join(", and "),
        if is_plural { "have" } else { "has" },
        if is_plural { "" } else { "s" }
    ));
}

pub fn get_symmetry_group(
    body: &'static Expression<'static>,
    value: &Value,
    substitutions: &[Substitution],
    checked_operands: &[(&'static Expression<'static>, Value)],
    printer: &MessagePrinter,
) -> CheckResult<Option<Vec<Permutation>>> {
    let Value::Set(elements) = value else {
        return Err(create_symmetry_error("The symmetry operator must specify a set of functions."));
    };
    // Deviation from TLC: Tool#getSymmetryPerms asks for each value to be a FcnRcdValue, so it rejects a tuple, a record and a function it keeps lazy.
    if !elements.iter().all(|element| matches!(element, Value::Function(_))) {
        return Err(create_symmetry_error("The symmetry values must be function records."));
    }
    let permuted_sets = get_permuted_sets(body);
    // Deviation from TLC: MVPerms#permutationSubgroup sizes a util.Set one below the number of permutations, which throws for fewer than two.
    if permuted_sets.len() >= elements.len() {
        warn_small_sets(&permuted_sets.iter().collect::<Vec<_>>(), substitutions, printer);
        return Ok(None);
    }
    let mut group: Vec<Vec<(Rc<str>, Value)>> = vec![];
    let mut keys: HashSet<String> = HashSet::new();
    let mut ranks: Vec<(Rc<str>, i32)> = vec![];
    let add_ranks = |images: &[(Rc<str>, Value)], ranks: &mut Vec<(Rc<str>, i32)>| {
        for (_name, image) in images {
            if let Value::Model(model) = image {
                if !ranks.iter().any(|entry| entry.0 == model.name) {
                    ranks.push((model.name.clone(), model.rank));
                }
            }
        }
    };
    for element in elements.iter() {
        let images = to_images(element)?;
        if images.is_empty() {
            continue;
        }
        let key = Permutation { images: images.clone(), table: vec![], inverse: vec![], moved_mask: 0 }.get_key();
        add_ranks(&images, &mut ranks);
        if keys.insert(key) {
            group.push(images);
        }
    }
    let generator_count = group.len();
    let mut frontier_start = 0;
    while frontier_start < group.len() {
        let end = group.len();
        for generator in 0..generator_count {
            for member in frontier_start..end {
                let first = Permutation { images: group[generator].clone(), table: vec![], inverse: vec![], moved_mask: 0 };
                let second = Permutation { images: group[member].clone(), table: vec![], inverse: vec![], moved_mask: 0 };
                let composed = compose_permutations(&first, &second);
                let key = Permutation { images: composed.clone(), table: vec![], inverse: vec![], moved_mask: 0 }.get_key();
                if !composed.is_empty() && !keys.contains(&key) {
                    keys.insert(key);
                    group.push(composed);
                }
            }
        }
        frontier_start = end;
    }
    let moved_names: HashSet<Rc<str>> =
        group.iter().flat_map(|images| images.iter().map(|(_name, image)| Rc::from(get_model_name(image)))).collect();
    let mut offenders = vec![];
    for node in permuted_sets {
        let Some((_operand, set)) = checked_operands.iter().find(|entry| std::ptr::eq(get_permutations_operand(node).unwrap_or(node), entry.0)) else {
            continue;
        };
        let Value::Set(set_elements) = set else {
            continue;
        };
        let is_moved = set_elements.iter().any(|element| matches!(element, Value::Model(model) if moved_names.contains(&model.name)));
        if !is_moved {
            offenders.push(node);
        }
    }
    warn_small_sets(&offenders, substitutions, printer);
    if group.is_empty() {
        return Ok(None);
    }
    Ok(Some(group.into_iter().map(|images| Permutation::new(images, &ranks)).collect()))
}

fn permute_elements(elements: &[Value], permutation: &Permutation) -> CheckResult<Option<Vec<Value>>> {
    for index in 0..elements.len() {
        let Some(permuted) = permute_value(&elements[index], permutation)? else {
            continue;
        };
        let mut result = Vec::with_capacity(elements.len());
        result.extend_from_slice(&elements[..index]);
        result.push(permuted);
        for rest in &elements[index + 1..] {
            result.push(permute_value(rest, permutation)?.unwrap_or_else(|| rest.clone()));
        }
        return Ok(Some(result));
    }
    Ok(None)
}

fn permute_sorted_elements(elements: &[Value], permutation: &Permutation) -> CheckResult<Option<Vec<Value>>> {
    let mut kept = vec![];
    let mut moved = vec![];
    for element in elements {
        match permute_value(element, permutation)? {
            Some(permuted) => moved.push(permuted),
            None => kept.push(element.clone()),
        }
    }
    if moved.is_empty() {
        return Ok(None);
    }
    let mut error = None;
    moved.sort_by(|left, right| match compare_values(left, right) {
        Ok(ordering) => ordering,
        Err(failure) => {
            error.get_or_insert(failure);
            Ordering::Equal
        }
    });
    if let Some(error) = error {
        return Err(error);
    }
    let mut merged = Vec::with_capacity(elements.len());
    let mut kept_index = 0;
    let mut moved_index = 0;
    while kept_index < kept.len() && moved_index < moved.len() {
        if compare_values(&kept[kept_index], &moved[moved_index])? == Ordering::Less {
            merged.push(kept[kept_index].clone());
            kept_index += 1;
        } else {
            merged.push(moved[moved_index].clone());
            moved_index += 1;
        }
    }
    merged.extend_from_slice(&kept[kept_index..]);
    merged.extend_from_slice(&moved[moved_index..]);
    Ok(Some(merged))
}

fn permute_value(value: &Value, permutation: &Permutation) -> CheckResult<Option<Value>> {
    match value {
        Value::Model(model) => Ok(permutation.table.get(model.rank as usize).cloned().flatten()),
        Value::Set(elements) => Ok(permute_sorted_elements(elements, permutation)?.map(|elements| Value::Set(Rc::new(elements)))),
        Value::Function(function) => {
            if !is_domain_fixed(function, permutation) {
                if let Some(low) = get_rank_block(&function.domain, permutation) {
                    let mut range = Vec::with_capacity(function.range.len());
                    for index in 0..function.range.len() {
                        let source = &function.range[(permutation.get_preimage_rank(low + index as i32) - low) as usize];
                        range.push(permute_value(source, permutation)?.unwrap_or_else(|| source.clone()));
                    }
                    return Ok(Some(Value::Function(Rc::new(FunctionValue {
                        domain: function.domain.clone(),
                        range,
                        class: function.class,
                        is_written: function.is_written,
                    }))));
                }
            }
            let domain = permute_elements(&function.domain, permutation)?;
            let range = permute_elements(&function.range, permutation)?;
            if let Some(domain) = domain {
                let range = range.unwrap_or_else(|| function.range.clone());
                return Ok(Some(create_function(domain, range, function.class, function.is_written)?));
            }
            Ok(range.map(|range| {
                Value::Function(Rc::new(FunctionValue { domain: function.domain.clone(), range, class: function.class, is_written: function.is_written }))
            }))
        }
        Value::Lazy(_) if is_tlc_enumerable(value) => {
            let set = to_finite_set(value)?;
            Ok(Some(Value::Set(match permute_sorted_elements(&set, permutation)? {
                Some(elements) => Rc::new(elements),
                None => set,
            })))
        }
        _ => Ok(None),
    }
}

fn is_fixed(value: &Value, permutation: &Permutation) -> bool {
    match value {
        Value::Model(model) => !matches!(permutation.table.get(model.rank as usize), Some(Some(_))),
        Value::Set(elements) => elements.iter().all(|element| is_fixed(element, permutation)),
        Value::Function(function) => {
            is_domain_fixed(function, permutation) && function.range.iter().all(|element| is_fixed(element, permutation))
        }
        Value::Lazy(_) => !is_tlc_enumerable(value),
        _ => true,
    }
}

fn is_domain_fixed(function: &FunctionValue, permutation: &Permutation) -> bool {
    matches!(function.class, Some(FunctionClass::Tuple | FunctionClass::Record)) || function.domain.iter().all(|key| is_fixed(key, permutation))
}

fn get_support_mask(value: &Value) -> Option<u64> {
    match value {
        Value::Model(model) if model.rank < 64 => Some(1 << model.rank),
        Value::Model(_) | Value::Lazy(_) => None,
        Value::Set(elements) => elements.iter().try_fold(0, |mask, element| Some(mask | get_support_mask(element)?)),
        Value::Function(function) => {
            let domain_mask = function.domain.iter().try_fold(0, |mask, key| Some(mask | get_support_mask(key)?))?;
            function.range.iter().try_fold(domain_mask, |mask, element| Some(mask | get_support_mask(element)?))
        }
        _ => Some(0),
    }
}

enum Support {
    Mask(u64),
    Elements(Vec<u64>),
    Unknown,
}

fn get_support(value: &Value) -> Support {
    if let Value::Set(elements) = value {
        if elements.len() <= 64 {
            if let Some(masks) = elements.iter().map(get_support_mask).collect::<Option<Vec<u64>>>() {
                return Support::Elements(masks);
            }
        }
    }
    match get_support_mask(value) {
        Some(mask) => Support::Mask(mask),
        None => Support::Unknown,
    }
}

fn compare_built_image(value: &Value, permutation: &Permutation, other: &Value) -> CheckResult<Ordering> {
    let image = permute_value(value, permutation)?;
    compare_values(image.as_ref().unwrap_or(value), other)
}

fn compare_built_images(left: &Value, right: &Value, permutation: &Permutation) -> CheckResult<Ordering> {
    let left_image = permute_value(left, permutation)?;
    let right_image = permute_value(right, permutation)?;
    compare_values(left_image.as_ref().unwrap_or(left), right_image.as_ref().unwrap_or(right))
}

fn get_rank_block(domain: &[Value], permutation: &Permutation) -> Option<i32> {
    let (Some(Value::Model(first)), Some(Value::Model(last))) = (domain.first(), domain.last()) else {
        return None;
    };
    let low = first.rank;
    if last.rank - low != domain.len() as i32 - 1 {
        return None;
    }
    for key in domain {
        let Value::Model(image) = permutation.get_image(key) else {
            return None;
        };
        if image.rank < low || image.rank > last.rank {
            return None;
        }
    }
    Some(low)
}

fn compare_image(value: &Value, permutation: &Permutation, other: &Value) -> CheckResult<Ordering> {
    match (value, other) {
        (Value::Model(_), _) => compare_values(permutation.get_image(value), other),
        (Value::Function(function), Value::Function(other_function)) => {
            let low = if is_domain_fixed(function, permutation) {
                None
            } else {
                match get_rank_block(&function.domain, permutation) {
                    Some(low) => Some(low),
                    None => return compare_built_image(value, permutation, other),
                }
            };
            let comparison = compare_function_domains(function, other_function)?;
            if comparison != Ordering::Equal {
                return Ok(comparison);
            }
            for index in 0..function.range.len() {
                let source = match low {
                    Some(low) => (permutation.get_preimage_rank(low + index as i32) - low) as usize,
                    None => index,
                };
                let comparison = compare_image(&function.range[source], permutation, &other_function.range[index])?;
                if comparison != Ordering::Equal {
                    return Ok(comparison);
                }
            }
            Ok(Ordering::Equal)
        }
        (Value::Set(elements), Value::Set(other_elements)) if elements.len() <= 64 => {
            compare_set_image(elements, &[], permutation, other_elements)
        }
        (Value::Function(_) | Value::Set(_) | Value::Lazy(_), _) => compare_built_image(value, permutation, other),
        _ => compare_values(value, other),
    }
}

fn compare_images(left: &Value, right: &Value, permutation: &Permutation) -> CheckResult<Ordering> {
    match (left, right) {
        (Value::Model(_), _) | (_, Value::Model(_)) => compare_values(permutation.get_image(left), permutation.get_image(right)),
        (Value::Function(left_function), Value::Function(right_function))
            if is_domain_fixed(left_function, permutation) && is_domain_fixed(right_function, permutation) =>
        {
            let comparison = compare_function_domains(left_function, right_function)?;
            if comparison != Ordering::Equal {
                return Ok(comparison);
            }
            for index in 0..left_function.range.len() {
                let comparison = compare_images(&left_function.range[index], &right_function.range[index], permutation)?;
                if comparison != Ordering::Equal {
                    return Ok(comparison);
                }
            }
            Ok(Ordering::Equal)
        }
        (Value::Function(_) | Value::Set(_) | Value::Lazy(_), _) | (_, Value::Function(_) | Value::Set(_) | Value::Lazy(_)) => {
            compare_built_images(left, right, permutation)
        }
        _ => compare_values(left, right),
    }
}

fn compare_set_image(elements: &[Value], masks: &[u64], permutation: &Permutation, other: &[Value]) -> CheckResult<Ordering> {
    if elements.len() != other.len() {
        return Ok(elements.len().cmp(&other.len()));
    }
    let mut moved = [0u8; 64];
    let mut moved_count = 0;
    let mut moved_mask = 0u64;
    for (index, element) in elements.iter().enumerate() {
        let is_moved = match masks.get(index) {
            Some(mask) => mask & permutation.moved_mask != 0,
            None => !is_fixed(element, permutation),
        };
        if is_moved {
            moved[moved_count] = index as u8;
            moved_count += 1;
            moved_mask |= 1 << index;
        }
    }
    for candidate in 1..moved_count {
        if compare_images(&elements[moved[candidate] as usize], &elements[moved[0] as usize], permutation)? == Ordering::Less {
            moved.swap(candidate, 0);
        }
    }
    let get_next_kept = |start: usize| (start..elements.len()).find(|index| moved_mask & (1 << index) == 0).unwrap_or(elements.len());
    let mut kept_index = get_next_kept(0);
    let mut moved_index = 0;
    let mut is_sorted = moved_count < 2;
    for target in other {
        if !is_sorted && moved_index == 1 {
            is_sorted = true;
            for position in 2..moved_count {
                let current = moved[position];
                let mut slot = position;
                while slot > 1
                    && compare_images(&elements[current as usize], &elements[moved[slot - 1] as usize], permutation)?
                        == Ordering::Less
                {
                    moved[slot] = moved[slot - 1];
                    slot -= 1;
                }
                moved[slot] = current;
            }
        }
        let is_kept = if kept_index < elements.len() && moved_index < moved_count {
            compare_image(&elements[moved[moved_index] as usize], permutation, &elements[kept_index])? == Ordering::Greater
        } else {
            kept_index < elements.len()
        };
        let comparison = if is_kept {
            let comparison = compare_values(&elements[kept_index], target)?;
            kept_index = get_next_kept(kept_index + 1);
            comparison
        } else {
            let comparison = compare_image(&elements[moved[moved_index] as usize], permutation, target)?;
            moved_index += 1;
            comparison
        };
        if comparison != Ordering::Equal {
            return Ok(comparison);
        }
    }
    Ok(Ordering::Equal)
}

pub fn get_representative(state: &[Value], permutations: &[Permutation]) -> CheckResult<Option<Vec<Value>>> {
    let supports: Vec<Support> = state.iter().map(get_support).collect();
    let mut smallest: Option<Vec<Value>> = None;
    for permutation in permutations {
        let mut comparison = Ordering::Equal;
        for index in 0..state.len() {
            let value = &state[index];
            let current = smallest.as_ref().map_or(value, |values| &values[index]);
            comparison = match (&supports[index], value, current) {
                (Support::Mask(mask), _, _) if mask & permutation.moved_mask == 0 => match smallest {
                    Some(_) => compare_values(value, current)?,
                    None => Ordering::Equal,
                },
                (Support::Elements(masks), Value::Set(elements), Value::Set(other)) => {
                    compare_set_image(elements, masks, permutation, other)?
                }
                _ => compare_image(value, permutation, current)?,
            };
            if comparison != Ordering::Equal {
                break;
            }
        }
        if comparison == Ordering::Less {
            let mut permuted = Vec::with_capacity(state.len());
            for value in state {
                permuted.push(permute_value(value, permutation)?.unwrap_or_else(|| value.clone()));
            }
            smallest = Some(permuted);
        }
    }
    Ok(smallest)
}
