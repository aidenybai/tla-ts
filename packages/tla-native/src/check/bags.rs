use std::rc::Rc;

use super::errors::{eval_exception, unsupported, CheckError, CheckErrorKind, CheckResult};
use super::eval::get_java_error;
use super::value::{
    create_function, get_domain, get_lambda_conversion_error, get_value_error, is_equal_like_tlc, is_overridden_set, is_set_value, is_tlc_integer, to_finite_set,
    FunctionClass, FunctionValue, Value,
};

const BAG_IN_SIGNATURE: &str = "public static tlc2.value.IBoolValue tlc2.module.Bags.BagIn(tlc2.value.impl.Value,tlc2.value.impl.Value)";
const COPIES_IN_SIGNATURE: &str =
    "public static tlc2.value.impl.IntValue tlc2.module.Bags.CopiesIn(tlc2.value.impl.Value,tlc2.value.impl.Value)";
const BAG_CUP_SIGNATURE: &str = "public static tlc2.value.impl.Value tlc2.module.Bags.BagCup(tlc2.value.impl.Value,tlc2.value.impl.Value)";
const BAG_DIFF_SIGNATURE: &str = "public static tlc2.value.impl.Value tlc2.module.Bags.BagDiff(tlc2.value.impl.Value,tlc2.value.impl.Value)";
const BAG_UNION_SIGNATURE: &str = "public static tlc2.value.impl.Value tlc2.module.Bags.BagUnion(tlc2.value.impl.Value)";
const SQ_SUBSETEQ_SIGNATURE: &str =
    "public static tlc2.value.IBoolValue tlc2.module.Bags.SqSubseteq(tlc2.value.impl.Value,tlc2.value.impl.Value)";
const IS_A_BAG_SIGNATURE: &str = "public static tlc2.value.IBoolValue tlc2.module.Bags.IsABag(tlc2.value.impl.Value)";
const BAG_CARDINALITY_SIGNATURE: &str = "public static tlc2.value.impl.IntValue tlc2.module.Bags.BagCardinality(tlc2.value.impl.Value)";
const BAG_TO_SET_SIGNATURE: &str = "public static tlc2.value.impl.Value tlc2.module.Bags.BagToSet(tlc2.value.impl.Value)";
const BAG_OF_ALL_SIGNATURE: &str = "public static tlc2.value.impl.Value tlc2.module.Bags.BagOfAll(tlc2.value.impl.Value,tlc2.value.impl.Value)";

const FINITE_FUNCTION: &str = "a function with a finite domain";

type Pair = (Value, Value);

fn to_function<'v>(value: &'v Value, signature: &str) -> CheckResult<Option<&'v FunctionValue>> {
    match value {
        Value::Function(function) => Ok(Some(function)),
        Value::Lambda(lambda) => Err(get_java_error(signature, get_lambda_conversion_error(lambda))),
        _ => Ok(None),
    }
}

#[cold]
fn get_wrong_value_error(name: &str, expected: &str, value: &Value) -> CheckError {
    get_value_error(&format!("Applying {name} to the following value,\nwhich is not {expected}:"), value)
}

#[cold]
fn get_module_argument_error(position: &str, name: &str, expected: &str, value: &Value) -> CheckError {
    get_value_error(&format!("The {position} argument of {name} should be a {expected}, but instead it is:"), value)
}

fn get_function<'v>(value: &'v Value, name: &str, signature: &str) -> CheckResult<&'v FunctionValue> {
    to_function(value, signature)?.ok_or_else(|| get_wrong_value_error(name, FINITE_FUNCTION, value))
}

fn get_written_pairs(function: &FunctionValue) -> CheckResult<Vec<Pair>> {
    // TLC's RecordValue#toFcnRcd normalizes the record in place.
    if function.is_written && function.class != Some(FunctionClass::Record) {
        return Err(unsupported("TLC's written order of the keys of a bag"));
    }
    Ok(function.domain.iter().cloned().zip(function.range.iter().cloned()).collect())
}

fn create_written_function(pairs: Vec<Pair>) -> CheckResult<Value> {
    let (keys, values): (Vec<Value>, Vec<Value>) = pairs.into_iter().unzip();
    create_function(keys, values, Some(FunctionClass::Enumerated), false).map_err(|error| match error.kind {
        CheckErrorKind::Evaluation => unsupported("TLC's order of the comparisons that sort a bag"),
        _ => error,
    })
}

// Deviation from TLC: Bags#BagIn and Bags#CopiesIn read the null that toFcnRcd gives for a value that isn't a function and leak a NullPointerException, where tla-ts reports the argument as not a bag.
fn get_count(element: &Value, bag: &Value, name: &str, signature: &str) -> CheckResult<Option<i32>> {
    let Some(function) = to_function(bag, signature)? else {
        return Err(get_module_argument_error("second", name, "bag", bag));
    };
    match find_count(function, element, signature)? {
        None => Ok(None),
        Some(Value::Int(count)) => Ok(Some(*count)),
        Some(_) => Err(get_module_argument_error("second", name, "bag", bag)),
    }
}

// Deviation from TLC: Bags#BagCup passes the null that toFcnRcd gives for a value that isn't a function to IsABag and leaks a NullPointerException, where tla-ts reports the argument as not a bag.
fn get_added_bag<'v>(value: &'v Value, function: Option<&'v FunctionValue>, position: &str) -> CheckResult<&'v FunctionValue> {
    match function {
        Some(function) if is_bag(function) => Ok(function),
        _ => Err(get_module_argument_error(position, "(+)", "bag", value)),
    }
}

fn is_bag(function: &FunctionValue) -> bool {
    function.range.iter().all(|count| matches!(count, Value::Int(count) if *count > 0))
}

fn find_count<'f>(function: &'f FunctionValue, element: &Value, signature: &str) -> CheckResult<Option<&'f Value>> {
    for (index, key) in function.domain.iter().enumerate() {
        if is_equal_like_tlc(element, key).map_err(|error| get_java_error(signature, error))? {
            return Ok(Some(&function.range[index]));
        }
    }
    Ok(None)
}

fn add_counts(left: &Value, right: &Value, create_error: &dyn Fn() -> CheckError) -> CheckResult<Value> {
    let (Value::Int(left), Value::Int(right)) = (left, right) else {
        return Err(create_error());
    };
    let sum = *left as i64 + *right as i64;
    if !is_tlc_integer(sum) {
        return Err(eval_exception(format!("Overflow when computing {left}+{right}")));
    }
    Ok(Value::Int(sum as i32))
}

// Deviation from TLC: Bags#BagDiff subtracts counts as Java ints that wrap, where tla-ts reports the overflow as - does.
fn subtract_counts(pair: &Pair, other: &FunctionValue, left: &Value, right: &Value) -> CheckResult<i32> {
    let Value::Int(count) = pair.1 else {
        return Err(get_module_argument_error("first", "(-)", "bag", left));
    };
    let Some(removed) = find_count(other, &pair.0, BAG_DIFF_SIGNATURE)? else {
        return Ok(count);
    };
    let Value::Int(removed) = removed else {
        return Err(get_module_argument_error("second", "(-)", "bag", right));
    };
    let difference = count as i64 - *removed as i64;
    if !is_tlc_integer(difference) {
        return Err(eval_exception(format!("Overflow when computing {count}-{removed}")));
    }
    Ok(difference as i32)
}

// TLC's BagCup looks up a key of its second bag only among the keys of its first.
fn add_to_bag(
    pairs: &mut Vec<Pair>,
    key: &Value,
    count: &Value,
    end: usize,
    signature: &str,
    create_error: &dyn Fn() -> CheckError,
) -> CheckResult<()> {
    for pair in pairs[..end].iter_mut() {
        if is_equal_like_tlc(key, &pair.0).map_err(|error| get_java_error(signature, error))? {
            pair.1 = add_counts(&pair.1, count, create_error)?;
            return Ok(());
        }
    }
    pairs.push((key.clone(), count.clone()));
    Ok(())
}

pub fn create_empty_bag() -> Value {
    Value::Function(Rc::new(FunctionValue { domain: Rc::new(vec![]), range: vec![], class: Some(FunctionClass::Enumerated), is_written: false }))
}

pub fn is_a_bag(value: &Value) -> CheckResult<bool> {
    Ok(to_function(value, IS_A_BAG_SIGNATURE)?.is_some_and(is_bag))
}

pub fn get_bag_cardinality(bag: &Value) -> CheckResult<Value> {
    let function = get_function(bag, "BagCardinality", BAG_CARDINALITY_SIGNATURE)?;
    let create_error = || get_wrong_value_error("BagCardinality", "a bag", bag);
    let mut total = Value::Int(0);
    for count in function.range.iter() {
        if !matches!(count, Value::Int(count) if *count > 0) {
            return Err(create_error());
        }
        total = add_counts(&total, count, &create_error)?;
    }
    Ok(total)
}

pub fn is_in_bag(element: &Value, bag: &Value) -> CheckResult<bool> {
    Ok(get_count(element, bag, "BagIn", BAG_IN_SIGNATURE)?.is_some_and(|count| count > 0))
}

pub fn get_copies_in(element: &Value, bag: &Value) -> CheckResult<Value> {
    Ok(Value::Int(get_count(element, bag, "CopiesIn", COPIES_IN_SIGNATURE)?.unwrap_or(0)))
}

pub fn add_bags(left_value: &Value, right_value: &Value) -> CheckResult<Value> {
    let (left, right) = (to_function(left_value, BAG_CUP_SIGNATURE)?, to_function(right_value, BAG_CUP_SIGNATURE)?);
    let left = get_added_bag(left_value, left, "first")?;
    let right = get_added_bag(right_value, right, "second")?;
    let mut pairs = get_written_pairs(left)?;
    let right_pairs = get_written_pairs(right)?;
    let create_error = || get_module_argument_error("second", "(+)", "bag", right_value);
    for pair in right_pairs.iter() {
        add_to_bag(&mut pairs, &pair.0, &pair.1, left.domain.len(), BAG_CUP_SIGNATURE, &create_error)?;
    }
    create_written_function(pairs)
}

pub fn subtract_bags(left_value: &Value, right_value: &Value) -> CheckResult<Value> {
    let (left, right) = (to_function(left_value, BAG_DIFF_SIGNATURE)?, to_function(right_value, BAG_DIFF_SIGNATURE)?);
    let Some(left) = left else {
        return Err(get_module_argument_error("first", "(-)", "bag", left_value));
    };
    let Some(right) = right else {
        return Err(get_module_argument_error("second", "(-)", "bag", right_value));
    };
    let mut pairs = vec![];
    for pair in get_written_pairs(left)? {
        let count = subtract_counts(&pair, right, left_value, right_value)?;
        if count > 0 {
            pairs.push((pair.0, Value::Int(count)));
        }
    }
    create_written_function(pairs)
}

#[cold]
fn get_union_error(set: &Value) -> CheckError {
    get_value_error("Attempted to apply BagUnion to the following set, whose\nelement is not a bag:", set)
}

fn get_union_bag<'v>(element: &'v Value, set: &Value) -> CheckResult<&'v FunctionValue> {
    to_function(element, BAG_UNION_SIGNATURE)?.ok_or_else(|| get_union_error(set))
}

pub fn get_bag_union(set: &Value) -> CheckResult<Value> {
    if !is_set_value(set) || is_overridden_set(set) {
        return Err(get_wrong_value_error("BagUnion", "a finite enumerable set", set));
    }
    let elements = to_finite_set(set).map_err(|error| match error.kind {
        CheckErrorKind::Evaluation => unsupported("TLC's error raised while BagUnion enumerates its argument"),
        _ => error,
    })?;
    if elements.len() < 2 {
        return Ok(elements.first().cloned().unwrap_or_else(create_empty_bag));
    }
    let create_error = || get_union_error(set);
    let mut pairs = get_written_pairs(get_union_bag(&elements[0], set)?)?;
    for element in elements[1..].iter() {
        for pair in get_written_pairs(get_union_bag(element, set)?)? {
            let end = pairs.len();
            add_to_bag(&mut pairs, &pair.0, &pair.1, end, BAG_UNION_SIGNATURE, &create_error)?;
        }
    }
    create_written_function(pairs)
}

pub fn is_sub_bag(left_value: &Value, right_value: &Value) -> CheckResult<bool> {
    let (left, right) = (to_function(left_value, SQ_SUBSETEQ_SIGNATURE)?, to_function(right_value, SQ_SUBSETEQ_SIGNATURE)?);
    let Some(left) = left else {
        return Err(get_wrong_value_error("\\sqsubseteq", FINITE_FUNCTION, left_value));
    };
    let Some(right) = right else {
        return Err(get_wrong_value_error("\\sqsubseteq", FINITE_FUNCTION, right_value));
    };
    for (index, key) in left.domain.iter().enumerate() {
        let count = find_count(right, key, SQ_SUBSETEQ_SIGNATURE)?;
        let Value::Int(left_count) = left.range[index] else {
            return Err(get_wrong_value_error("\\sqsubseteq", "a bag", left_value));
        };
        let right_count = match count {
            None => 0,
            Some(Value::Int(count)) => *count,
            Some(_) => return Err(get_wrong_value_error("\\sqsubseteq", "a bag", right_value)),
        };
        if left_count > right_count {
            return Ok(false);
        }
    }
    Ok(true)
}

pub fn get_bag_of_all(value: &Value, apply: &mut dyn FnMut(&Value) -> CheckResult<Value>) -> CheckResult<Value> {
    let Some(function) = to_function(value, BAG_OF_ALL_SIGNATURE)? else {
        return Err(get_module_argument_error("second", "BagOfAll", "function with a finite domain", value));
    };
    let create_error = || get_module_argument_error("second", "BagOfAll", "bag", value);
    let mut pairs = vec![];
    for pair in get_written_pairs(function)? {
        let key = apply(&pair.0).map_err(|error| match error.kind {
            CheckErrorKind::Evaluation => unsupported("TLC's error raised inside a BagOfAll operator"),
            _ => error,
        })?;
        let end = pairs.len();
        add_to_bag(&mut pairs, &key, &pair.1, end, BAG_OF_ALL_SIGNATURE, &create_error)?;
    }
    create_written_function(pairs)
}

pub fn set_to_bag(set: &Value) -> CheckResult<Value> {
    // TLC's Bags#SetToBag reports a wrong argument under the name BagToSet.
    if !is_set_value(set) || is_overridden_set(set) {
        return Err(get_wrong_value_error("BagToSet", FINITE_FUNCTION, set));
    }
    let elements = to_finite_set(set).map_err(|error| match error.kind {
        CheckErrorKind::Evaluation => unsupported("TLC's error raised while SetToBag enumerates its argument"),
        _ => error,
    })?;
    create_function(elements.to_vec(), vec![Value::Int(1); elements.len()], Some(FunctionClass::Enumerated), false)
}

pub fn get_bag_to_set(value: &Value) -> CheckResult<Value> {
    get_function(value, "BagToSet", BAG_TO_SET_SIGNATURE)?;
    get_domain(value)
}
