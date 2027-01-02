use super::errors::{tlc_error, CheckResult};
use super::value::{get_interval_size, to_finite_set, Value};

// TLC's FP64.Polys, the irreducible polynomials that -fp picks from.
const POLYNOMIALS: [u64; 131] = [
    0x911498ae0e66bad6, 0xda8a0ba66dae0181, 0xc02f176b8f268d9f, 0xd617bb1220fc7812,
    0xc6fd951ad34f9f74, 0xdd1897bd991704d4, 0xf5394c541cbfd343, 0xb1dded37b5c7b8f7,
    0xb713ff61039dc632, 0xdfb340cb2fb03d43, 0xbc3e7e4c5ecb76a3, 0xdbb4b1349cd7058a,
    0xf53e9dcb9e915cdf, 0xca5f58e90dd01848, 0x80e7ff4406891aa1, 0xab541bf881fa8571,
    0xbf274e07ac5499d5, 0x939b1ea933040a4e, 0xb791a595448d75b1, 0x8bf88d6ef85563a2,
    0xecb33ec339513a53, 0xfa2d3e722db5208a, 0xb4e2058aac479d24, 0xafbd6474e7213b82,
    0x98c1694d14ffaeef, 0xe188fb5c0a125e24, 0xfa71cc3865487d80, 0x891135f7c1c94569,
    0xcf77cdd16d22e3e6, 0xeb5e3a1d2e2bb4b5, 0x92f7f5b69cd00c55, 0xa9fbbe40ca3b9ae9,
    0x84a7b33d85295bde, 0xebd4680dbb6fdee2, 0xa31fc46a0583b4d0, 0xa792c94f15de3e49,
    0xd9d60a9feff4521a, 0x9227ba31dfdda04b, 0xfb4c89c607ce162d, 0xa89b3b2e01479cc0,
    0xb35a0c2a28b89f7d, 0x91d0b700b99d9ec2, 0xf0646bbda05020b0, 0xcb5d5f63ce043056,
    0xd276b6a04f42a1b8, 0xbc1a7a7dbfeb47a3, 0xe138acff7a963036, 0xed860223c1557ee7,
    0x9b2491e980150ab6, 0xe7e03dd8a5b4e59e, 0xaaa3f5eac516783c, 0xfe78cc267a724180,
    0xc22519a21edfac64, 0xcdb2941933fec60f, 0xc5f485551ef38aa1, 0xa19293d250bd3335,
    0xa4d4c215a50b7afe, 0xc1155176406a5070, 0xecadaa8200e123ec, 0xbacfe629d58b2f08,
    0xded991082148cb42, 0x9a0ccbe5deaa88db, 0x9a83246f342061bb, 0xb71482842297ab05,
    0xf2407eeb997592bd, 0xb7b43d4b5c4c4bcc, 0xb339a2568221ffe7, 0xdb4b6b379446ef9e,
    0xe43c205bb5c0b2b6, 0xe8e1d141f19d6db0, 0xd19e8710a4ea1c86, 0x9704cecfa8d6d07b,
    0xb0a35716162c3f26, 0xa2a68c0cf56390ac, 0xe4a74bc601c95b46, 0xe668fff675595e56,
    0xe0ea77ebe06fabbb, 0xa8bb94f585279523, 0xbeb667b42b684f21, 0xd7b65410189e28af,
    0x85722037beffc5b9, 0xe7e7c5f773426204, 0xa5fd0cc8e060c6f4, 0xb8f91ee9065dcf95,
    0xb4047008040f8b50, 0xecb9ab6291c8cfcc, 0xe08bb9b70caad6df, 0xd6e086a301d95d56,
    0xf6a808f5f3fb9da3, 0xfa74b8a8ef86fbc5, 0xa0b6b33ba9e6381c, 0x8c78703427873dbb,
    0xc5516ea423011021, 0xb075cce8528ae7e2, 0x92e4a37979e2b13b, 0xafc9ab000ed81026,
    0xf1873f2a861a518a, 0xf885d6b35770192c, 0xd2a82f27f71f5f7e, 0xd5e7a4dd8beb2d9f,
    0xbab9e7e65dc23e0f, 0xd5fc877c0bdf5b85, 0xab428169b9f31c02, 0xb7b1351f9266d3ea,
    0xfad564914328f635, 0x9623ecb1000db9bd, 0x88d371ec6644c892, 0xd0a71270573e271c,
    0xbd200d763f9d81b4, 0x8484fd96374bf2ea, 0xe0d0810749432294, 0x8ebe9dadc88658ba,
    0xf6268c58993ae542, 0xd6cc88fed0d359c9, 0xbcaddb8d40a16690, 0x92817c6db421cbf6,
    0xac63721120a371b5, 0xd6cc137fdced0820, 0xf1c5fbaebb617bd7, 0xac35d78c765237a5,
    0xbd0a471fa9a23116, 0x943a7031b946a5ae, 0xe4e83520cb1aaebb, 0xe92a4b73246dd124,
    0xafc1e070787c4c86, 0xdfe84d42cf06286b, 0x8b29ec962e4b964b, 0x807eb5de812ede0f,
    0xa3cd71299c8b3bfd, 0x845b8031ef886f35, 0x91f5a5fa9c5515a5,
];

pub const FINGERPRINT_POLYNOMIALS: usize = POLYNOMIALS.len();

const BOOL_VALUE: u64 = 0;
const INT_VALUE: u64 = 1;
const STRING_VALUE: u64 = 3;
const SET_ENUM_VALUE: u64 = 5;
const FCN_RCD_VALUE: u64 = 9;
const MODEL_VALUE: u64 = 21;

pub struct Fingerprinter {
    polynomial: u64,
    quotient: u64,
    constants: folding::Constants,
}

pub fn set_fingerprint_polynomial(index: usize) -> Fingerprinter {
    let polynomial = POLYNOMIALS[index].reverse_bits();
    let divisor = 1u128 << 64 | polynomial as u128;
    let mut remainder = polynomial as u128;
    let mut quotient = 0u64;
    for bit in (0..64).rev() {
        remainder <<= 1;
        if remainder >> 64 != 0 {
            remainder ^= divisor;
            quotient |= 1 << bit;
        }
    }
    let mut powers = [0; 9];
    let mut power = polynomial;
    for entry in &mut powers {
        *entry = power;
        for _bit in 0..8 {
            power = power << 1 ^ if power >> 63 != 0 { polynomial } else { 0 };
        }
    }
    Fingerprinter { polynomial, quotient, constants: folding::get_constants(&powers) }
}

#[cfg(all(target_arch = "aarch64", target_feature = "aes"))]
mod folding {
    use std::arch::aarch64::{
        uint64x2_t, uint8x16_t, vcombine_u64, vcreate_u64, vdup_n_u64, veorq_u64, vgetq_lane_u64, vld1q_u8, vmull_high_p64,
        vmull_p64, vqtbl1q_u8, vreinterpretq_p64_u64, vreinterpretq_u64_p128, vreinterpretq_u64_u8, vreinterpretq_u8_u64,
    };

    pub type Folded = uint64x2_t;

    pub struct Constants {
        powers: [uint64x2_t; 9],
        shifts: [uint8x16_t; 9],
    }

    pub fn get_constants(powers: &[u64; 9]) -> Constants {
        let shifts = std::array::from_fn(|count| {
            let indices: [u8; 16] = std::array::from_fn(|index| if (count..count + 8).contains(&index) { (index - count) as u8 } else { 0xff });
            unsafe { vld1q_u8(indices.as_ptr()) }
        });
        Constants { powers: powers.map(|power| unsafe { vcombine_u64(vdup_n_u64(0), vcreate_u64(power)) }), shifts }
    }

    #[inline(always)]
    pub fn create(state: u64) -> Folded {
        unsafe { vcombine_u64(vcreate_u64(state), vdup_n_u64(0)) }
    }

    #[inline(always)]
    pub fn extend(constants: &Constants, state: Folded, bytes: u64, count: usize) -> Folded {
        unsafe {
            let mixed = veorq_u64(state, vcombine_u64(vcreate_u64(bytes.reverse_bits()), vdup_n_u64(0)));
            let shifted = vreinterpretq_u64_u8(vqtbl1q_u8(vreinterpretq_u8_u64(mixed), constants.shifts[count]));
            let product = vmull_high_p64(vreinterpretq_p64_u64(mixed), vreinterpretq_p64_u64(constants.powers[count]));
            veorq_u64(shifted, vreinterpretq_u64_p128(product))
        }
    }

    #[inline(always)]
    pub fn split(state: Folded) -> (u64, u64) {
        unsafe { (vgetq_lane_u64::<0>(state), vgetq_lane_u64::<1>(state)) }
    }

    #[inline(always)]
    pub fn multiply(left: u64, right: u64) -> u128 {
        unsafe { vmull_p64(left, right) }
    }
}

// FP64.java:121-124 and 441-461: TLC's ByteModTable_7 fold, sliced to take up to eight bytes per lookup round.
#[cfg(not(all(target_arch = "aarch64", target_feature = "aes")))]
mod folding {
    pub type Folded = u64;

    pub struct Constants {
        slices: [[u64; 256]; 8],
    }

    pub fn get_constants(powers: &[u64; 9]) -> Constants {
        let mut slices = [[0; 256]; 8];
        let mut power = powers[0];
        for bit in (0..8).rev() {
            for byte in (0..256).filter(|byte| byte >> bit & 1 != 0) {
                slices[0][byte] ^= power.reverse_bits();
            }
            power = power << 1 ^ if power >> 63 != 0 { powers[0] } else { 0 };
        }
        for zeros in 1..8 {
            for byte in 0..256 {
                let previous = slices[zeros - 1][byte];
                slices[zeros][byte] = previous >> 8 ^ slices[0][previous as u8 as usize];
            }
        }
        Constants { slices }
    }

    #[inline(always)]
    pub fn create(state: u64) -> Folded {
        state.reverse_bits()
    }

    #[inline(always)]
    pub fn extend(constants: &Constants, state: Folded, bytes: u64, count: usize) -> Folded {
        let mixed = state ^ bytes;
        let mut folded = state.checked_shr(8 * count as u32).unwrap_or(0);
        for index in 0..count {
            folded ^= constants.slices[count - 1 - index][(mixed >> (8 * index)) as u8 as usize];
        }
        folded
    }

    #[inline(always)]
    pub fn split(state: Folded) -> (u64, u64) {
        (state.reverse_bits(), 0)
    }

    #[inline(always)]
    pub fn multiply(left: u64, right: u64) -> u128 {
        let mut product = 0;
        let mut bits = left;
        while bits != 0 {
            product ^= (right as u128) << bits.trailing_zeros();
            bits &= bits - 1;
        }
        product
    }
}

use folding::{multiply, Folded};

impl Fingerprinter {
    #[inline(always)]
    fn extend(&self, state: Folded, bytes: u64, count: usize) -> Folded {
        folding::extend(&self.constants, state, bytes, count)
    }

    #[inline(always)]
    fn extend_tagged(&self, state: Folded, tag: u64, word: u32) -> Folded {
        self.extend(state, tag | (word as u64) << 8, 5)
    }

    #[inline(always)]
    fn extend_scalar(&self, state: Folded, value: &Value) -> Folded {
        match value {
            Value::Bool(boolean) => self.extend(state, BOOL_VALUE | if *boolean { 116 << 8 } else { 102 << 8 }, 2),
            Value::Int(number) => self.extend_tagged(state, INT_VALUE, *number as u32),
            Value::Str(string) if string.text.is_ascii() => self.extend_string(state, string.text.as_bytes()),
            Value::Str(string) => {
                let bytes: Vec<u8> = string.text.encode_utf16().map(|unit| unit as u8).collect();
                self.extend_string(state, &bytes)
            }
            Value::Model(model) => self.extend_tagged(state, MODEL_VALUE, (model.rank + 1) as u32),
            _ => state,
        }
    }

    fn extend_string(&self, state: Folded, bytes: &[u8]) -> Folded {
        let mut state = self.extend_tagged(state, STRING_VALUE, bytes.len() as u32);
        let mut chunks = bytes.chunks_exact(8);
        for chunk in &mut chunks {
            state = self.extend(state, u64::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3], chunk[4], chunk[5], chunk[6], chunk[7]]), 8);
        }
        let rest = chunks.remainder();
        if rest.is_empty() {
            return state;
        }
        let mut word = 0;
        for (index, byte) in rest.iter().enumerate() {
            word |= (*byte as u64) << (8 * index);
        }
        self.extend(state, word, rest.len())
    }

    #[inline(always)]
    fn extend_value(&self, state: Folded, value: &Value) -> CheckResult<Folded> {
        match value {
            Value::Bool(_) | Value::Int(_) | Value::Str(_) | Value::Model(_) => Ok(self.extend_scalar(state, value)),
            _ => self.extend_compound(state, value),
        }
    }

    #[inline(never)]
    fn extend_compound(&self, state: Folded, value: &Value) -> CheckResult<Folded> {
        match value {
            Value::Bool(_) | Value::Int(_) | Value::Str(_) | Value::Model(_) => Ok(self.extend_scalar(state, value)),
            Value::Function(function) => {
                let mut state = self.extend_tagged(state, FCN_RCD_VALUE, function.domain.len() as u32);
                for index in 0..function.domain.len() {
                    state = self.extend_value(state, &function.domain[index])?;
                    state = self.extend_value(state, &function.range[index])?;
                }
                Ok(state)
            }
            Value::Interval(low, high) => {
                let size = get_interval_size(*low, *high)?;
                let mut state = self.extend_tagged(state, SET_ENUM_VALUE, size as u32);
                for element in *low..*low + size as i32 {
                    state = self.extend_tagged(state, INT_VALUE, element as u32);
                }
                Ok(state)
            }
            Value::Set(elements) => self.extend_elements(state, elements),
            Value::Lazy(_) => {
                let elements = to_finite_set(value).map_err(|_| tlc_error("TLC's error for fingerprinting an infinite set"))?;
                self.extend_elements(state, &elements)
            }
            Value::Lambda(_) => Err(tlc_error("TLC's error for fingerprinting a function it cannot enumerate")),
        }
    }

    #[inline(always)]
    fn extend_elements(&self, state: Folded, elements: &[Value]) -> CheckResult<Folded> {
        let mut state = self.extend_tagged(state, SET_ENUM_VALUE, elements.len() as u32);
        for element in elements {
            state = self.extend_value(state, element)?;
        }
        Ok(state)
    }

    pub fn get_tlc_fingerprint(&self, state: &[Value]) -> CheckResult<u64> {
        let mut folded = folding::create(self.polynomial);
        for value in state {
            folded = self.extend_value(folded, value)?;
        }
        let (low, high) = folding::split(folded);
        let quotient = high ^ (multiply(high, self.quotient) >> 64) as u64;
        Ok((multiply(quotient, self.polynomial) as u64 ^ low).reverse_bits())
    }
}

const ACTUAL_PROBABILITY_THRESHOLD: f64 = 1e-10;

pub fn get_optimistic_probability(distinct_states: u64, generated_states: u64) -> f64 {
    distinct_states as f64 * ((generated_states - distinct_states) as f64 / 2f64.powi(64))
}

pub fn is_actual_probability_shown(distinct_states: u64, generated_states: u64) -> bool {
    get_optimistic_probability(distinct_states, generated_states) >= ACTUAL_PROBABILITY_THRESHOLD
}

pub fn get_actual_probability(distance: i64) -> f64 {
    let distance = distance as u128;
    let mut exponent = 0u32;
    while 10u128.pow(exponent + 1) < distance * 10 {
        exponent += 1;
    }
    let scale = 10u128.pow(exponent + 1);
    let quotient = scale / distance;
    let is_rounded_up = (scale % distance) * 2 >= distance;
    format!("{}e-{}", quotient + u128::from(is_rounded_up), exponent + 1).parse().unwrap_or(0.0)
}

pub fn get_fingerprint_distance(distinct_states: u64, generated_states: u64, run: &mut [i64]) -> Option<i64> {
    if !is_actual_probability_shown(distinct_states, generated_states) {
        return None;
    }
    let mut narrowest = f64::INFINITY;
    let mut widest: i64 = 0x7fff_ffff_ffff_ffff;
    if run.is_empty() {
        return Some(widest);
    }
    run.sort_unstable();
    for index in 1..run.len() {
        let high = (run[index] >> 32) as i32;
        let previous_high = (run[index - 1] >> 32) as i32;
        if (high < 0) != (previous_high < 0) {
            continue;
        }
        let high_gap = high as i64 - previous_high as i64;
        if high_gap <= 0x10_0000 {
            let gap = (high_gap * 0x1_0000_0000 + (run[index] as u32) as i64 - (run[index - 1] as u32) as i64) as f64;
            narrowest = narrowest.min(gap);
        } else {
            let gap = run[index].wrapping_sub(run[index - 1]);
            if gap < widest {
                widest = gap;
            }
        }
    }
    if narrowest == f64::INFINITY {
        return Some(widest);
    }
    let narrow = narrowest as i64;
    Some(if narrow < widest { narrow } else { widest })
}
