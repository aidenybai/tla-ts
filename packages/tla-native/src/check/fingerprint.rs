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

const POLYNOMIAL_BYTE: usize = 0x80;
const BOOL_VALUE: u8 = 0;
const INT_VALUE: u8 = 1;
const STRING_VALUE: u8 = 3;
const SET_ENUM_VALUE: u8 = 5;
const FCN_RCD_VALUE: u8 = 9;
const MODEL_VALUE: u8 = 21;

pub struct Fingerprinter {
    slices: [[u64; 256]; 5],
}

pub fn set_fingerprint_polynomial(index: usize) -> Fingerprinter {
    let polynomial = POLYNOMIALS[index];
    let mut powers = Vec::with_capacity(72);
    let mut power: u64 = 1 << 63;
    while powers.len() < 72 {
        powers.push(power);
        power = (power >> 1) ^ if power & 1 == 0 { 0 } else { polynomial };
    }
    let byte_powers: Vec<u64> = powers[64..72].iter().rev().copied().collect();
    let mut slices = [[0u64; 256]; 5];
    for byte in 0..256 {
        let mut entry = 0;
        for (bit, power) in byte_powers.iter().enumerate() {
            if (byte >> bit) & 1 != 0 {
                entry ^= power;
            }
        }
        slices[0][byte] = entry;
    }
    for zeros in 1..5 {
        for byte in 0..256 {
            let previous = slices[zeros - 1][byte];
            slices[zeros][byte] = (previous >> 8) ^ slices[0][(previous & 0xff) as usize];
        }
    }
    Fingerprinter { slices }
}

impl Fingerprinter {
    fn extend_byte(&self, fingerprint: u64, byte: u8) -> u64 {
        let index = ((byte as u64 ^ fingerprint) & 0xff) as usize;
        (fingerprint >> 8) ^ self.slices[0][index]
    }

    fn extend_tagged(&self, fingerprint: u64, tag: u8, word: u32) -> u64 {
        let mixed = fingerprint ^ (tag as u64 | (word as u64) << 8);
        (fingerprint >> 40)
            ^ self.slices[4][(mixed & 0xff) as usize]
            ^ self.slices[3][((mixed >> 8) & 0xff) as usize]
            ^ self.slices[2][((mixed >> 16) & 0xff) as usize]
            ^ self.slices[1][((mixed >> 24) & 0xff) as usize]
            ^ self.slices[0][((mixed >> 32) & 0xff) as usize]
    }

    fn extend_int(&self, fingerprint: u64, word: u32) -> u64 {
        let mixed = (fingerprint as u32) ^ word;
        (fingerprint >> 32)
            ^ self.slices[3][(mixed & 0xff) as usize]
            ^ self.slices[2][((mixed >> 8) & 0xff) as usize]
            ^ self.slices[1][((mixed >> 16) & 0xff) as usize]
            ^ self.slices[0][(mixed >> 24) as usize]
    }

    #[inline(always)]
    fn extend_scalar(&self, fingerprint: u64, value: &Value) -> u64 {
        match value {
            Value::Bool(boolean) => {
                let fingerprint = self.extend_byte(fingerprint, BOOL_VALUE);
                self.extend_byte(fingerprint, if *boolean { 116 } else { 102 })
            }
            Value::Int(number) => self.extend_tagged(fingerprint, INT_VALUE, *number as u32),
            Value::Str(string) if string.text.is_ascii() => self.extend_string(fingerprint, string.text.as_bytes()),
            Value::Str(string) => {
                let bytes: Vec<u8> = string.text.encode_utf16().map(|unit| unit as u8).collect();
                self.extend_string(fingerprint, &bytes)
            }
            Value::Model(model) => self.extend_tagged(fingerprint, MODEL_VALUE, (model.rank + 1) as u32),
            _ => fingerprint,
        }
    }

    fn extend_string(&self, fingerprint: u64, bytes: &[u8]) -> u64 {
        let mut fingerprint = self.extend_tagged(fingerprint, STRING_VALUE, bytes.len() as u32);
        let whole = bytes.len() & !3;
        for index in (0..whole).step_by(4) {
            fingerprint = self.extend_int(
                fingerprint,
                u32::from_le_bytes([bytes[index], bytes[index + 1], bytes[index + 2], bytes[index + 3]]),
            );
        }
        for byte in &bytes[whole..] {
            fingerprint = self.extend_byte(fingerprint, *byte);
        }
        fingerprint
    }

    fn extend_set(&self, fingerprint: u64, length: usize) -> u64 {
        self.extend_tagged(fingerprint, SET_ENUM_VALUE, length as u32)
    }

    fn extend_function(&self, fingerprint: u64, length: usize) -> u64 {
        self.extend_tagged(fingerprint, FCN_RCD_VALUE, length as u32)
    }

    #[inline(always)]
    fn extend_value(&self, fingerprint: u64, value: &Value) -> CheckResult<u64> {
        match value {
            Value::Bool(_) | Value::Int(_) | Value::Str(_) | Value::Model(_) => Ok(self.extend_scalar(fingerprint, value)),
            _ => self.extend_compound(fingerprint, value),
        }
    }

    #[inline(never)]
    fn extend_compound(&self, fingerprint: u64, value: &Value) -> CheckResult<u64> {
        match value {
            Value::Bool(_) | Value::Int(_) | Value::Str(_) | Value::Model(_) => Ok(self.extend_scalar(fingerprint, value)),
            Value::Function(function) => {
                let mut fingerprint = self.extend_function(fingerprint, function.domain.len());
                for index in 0..function.domain.len() {
                    fingerprint = self.extend_value(fingerprint, &function.domain[index])?;
                    fingerprint = self.extend_value(fingerprint, &function.range[index])?;
                }
                Ok(fingerprint)
            }
            Value::Interval(low, high) => {
                let size = get_interval_size(*low, *high)?;
                let mut fingerprint = self.extend_set(fingerprint, size);
                for element in *low..*low + size as i32 {
                    fingerprint = self.extend_tagged(fingerprint, INT_VALUE, element as u32);
                }
                Ok(fingerprint)
            }
            Value::Set(elements) => self.extend_elements(fingerprint, elements),
            Value::Lazy(_) => {
                let elements = to_finite_set(value).map_err(|_| tlc_error("TLC's error for fingerprinting an infinite set"))?;
                self.extend_elements(fingerprint, &elements)
            }
            Value::Lambda(_) => Err(tlc_error("TLC's error for fingerprinting a function it cannot enumerate")),
        }
    }

    #[inline(always)]
    fn extend_elements(&self, fingerprint: u64, elements: &[Value]) -> CheckResult<u64> {
        let mut fingerprint = self.extend_set(fingerprint, elements.len());
        for element in elements {
            fingerprint = self.extend_value(fingerprint, element)?;
        }
        Ok(fingerprint)
    }

    pub fn get_tlc_fingerprint(&self, state: &[Value]) -> CheckResult<u64> {
        let mut fingerprint = self.slices[0][POLYNOMIAL_BYTE];
        for value in state {
            fingerprint = self.extend_value(fingerprint, value)?;
        }
        Ok(fingerprint)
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
