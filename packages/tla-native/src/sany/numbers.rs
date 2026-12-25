const LIMB_BASE: u64 = 1_000_000_000;

pub fn parse_big_integer(digits: &str, radix: u32) -> String {
    let mut limbs: Vec<u64> = vec![0];
    for character in digits.chars() {
        let mut carry = u64::from(character.to_digit(radix).unwrap_or_else(|| panic!("invalid digit {character}")));
        for limb in &mut limbs {
            let value = *limb * u64::from(radix) + carry;
            *limb = value % LIMB_BASE;
            carry = value / LIMB_BASE;
        }
        while carry > 0 {
            limbs.push(carry % LIMB_BASE);
            carry /= LIMB_BASE;
        }
    }
    let mut text = limbs.last().copied().unwrap_or(0).to_string();
    for limb in limbs.iter().rev().skip(1) {
        text.push_str(&format!("{limb:09}"));
    }
    text
}

pub fn get_decimal_digits(digits: &str) -> String {
    parse_big_integer(digits, 10)
}

pub fn is_long(digits: &str) -> bool {
    const LONG_MAX: &str = "9223372036854775807";
    digits.len() < LONG_MAX.len() || (digits.len() == LONG_MAX.len() && digits <= LONG_MAX)
}
