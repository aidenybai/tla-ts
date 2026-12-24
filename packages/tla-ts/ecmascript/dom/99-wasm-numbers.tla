\* WebAssembly's numbers (WebAssembly 3.0 §4.3). An i32, and the bits of an f32, is a signed TLA+ integer. An i64, and the bits of an f64, is a big
\* natural below 2^64.
WasmTwo31 == BNPow2(31)
WasmTwo32 == BNPow2(32)
WasmTwo63 == BNPow2(63)
WasmTwo64 == BNPow2(64)
WasmLeast == 0 - 2147483647 - 1
WasmFloats == [f32 |-> FloatFormat("float32"), f64 |-> FloatFormat("float64")]
WasmWord(high, low) == (IF high >= 32768 THEN high - 65536 ELSE high) * 65536 + low
WasmBool(truth) == IF truth THEN 1 ELSE 0

\* An i32 without its sign as a big natural, and the i32 of a big natural's low 32 bits.
WasmNatOf(x) == IF x >= 0 THEN BNFromInt(x) ELSE BNAdd(BNFromInt(x + 2147483647 + 1), WasmTwo31)
WasmIntOf(nat) ==
  LET low == BNLowBits(nat, 32) IN
  IF BNTestBit(low, 31) THEN BNToInt(BNSub(low, WasmTwo31)) - 2147483647 - 1 ELSE BNToInt(low)
WasmUnsigned(x) == NumToUint32(NumFromInt(x))

WasmAdd32(x, y) ==
  LET low == (x % 65536) + (y % 65536) IN
  WasmWord(((x \div 65536) + (y \div 65536) + (low \div 65536)) % 65536, low % 65536)
WasmSub32(x, y) ==
  LET low == (x % 65536) - (y % 65536) IN
  WasmWord(((x \div 65536) - (y \div 65536) + (low \div 65536)) % 65536, low % 65536)
WasmMul32(x, y) == NumToInt32(MathImul(NumFromInt(x), NumFromInt(y)))
WasmLess32(x, y) == IF (x < 0) = (y < 0) THEN x < y ELSE y < 0
\* The quotient, rounded toward zero, for a y that isn't 0 and a quotient that is an i32.
WasmDivide32(x, y) ==
  IF y = WasmLeast THEN WasmBool(x = WasmLeast)
  ELSE LET size == IF y < 0 THEN 0 - y ELSE y
           quotient == IF x >= 0 THEN x \div size ELSE (x + size - 1) \div size
       IN IF y < 0 THEN 0 - quotient ELSE quotient
WasmRemainder32(x, y) ==
  CASE y = WasmLeast -> IF x = WasmLeast THEN 0 ELSE x
    [] y = 0 - 1 -> 0
    [] OTHER -> x - WasmDivide32(x, y) * y
WasmDivideU32(x, y) == IF x >= 0 /\ y > 0 THEN x \div y ELSE NumToInt32(MathFloor(NumDivide(WasmUnsigned(x), WasmUnsigned(y))))
WasmRemainderU32(x, y) == IF x >= 0 /\ y > 0 THEN x % y ELSE NumToInt32(NumRemainder(WasmUnsigned(x), WasmUnsigned(y)))
WasmShiftLeft32(x, y) == NumToInt32(NumLeftShift(NumFromInt(x), NumFromInt(y)))
WasmShiftRight32(x, y) == NumToInt32(NumSignedRightShift(NumFromInt(x), NumFromInt(y)))
WasmShiftRightU32(x, y) == NumToInt32(NumUnsignedRightShift(NumFromInt(x), NumFromInt(y)))
WasmBitwise32(op, x, y) == NumToInt32(NumBitwise(op, NumFromInt(x), NumFromInt(y)))
WasmRotateLeft32(x, y) ==
  IF y % 32 = 0 THEN x ELSE WasmBitwise32("or", WasmShiftLeft32(x, y % 32), WasmShiftRightU32(x, 32 - (y % 32)))
WasmTrailing32(x) == IF x = 0 THEN 32 ELSE BNIntTrailingZeros(x)
WasmOnes(x) == IF x = 0 THEN 0 ELSE IF x < 0 THEN 1 + WasmOnes(x + 2147483647 + 1) ELSE (x % 2) + WasmOnes(x \div 2)
WasmExtend32(x, bits) ==
  LET half == 2 ^ (bits - 1)
      low == x % half
  IN IF (x \div half) % 2 = 1 THEN low - half ELSE low

\* The magnitude of an i64, and the i64 of a magnitude with a sign.
WasmIsNegative64(x) == BNTestBit(x, 63)
WasmSize64(x) == IF WasmIsNegative64(x) THEN BNSub(WasmTwo64, x) ELSE x
WasmSigned64(isNegative, size) == IF isNegative /\ size # <<>> THEN BNSub(WasmTwo64, size) ELSE size
WasmAdd64(x, y) == BNLowBits(BNAdd(x, y), 64)
WasmSub64(x, y) == BNLowBits(BNSub(BNAdd(x, WasmTwo64), y), 64)
WasmMul64(x, y) == BNLowBits(BNMul(x, y), 64)
WasmLess64(x, y) ==
  IF WasmIsNegative64(x) = WasmIsNegative64(y) THEN BNCompare(x, y) < 0 ELSE WasmIsNegative64(x)
WasmDivide64(x, y) ==
  WasmSigned64(WasmIsNegative64(x) # WasmIsNegative64(y), BNDivMod(WasmSize64(x), WasmSize64(y))[1])
WasmRemainder64(x, y) == WasmSigned64(WasmIsNegative64(x), BNDivMod(WasmSize64(x), WasmSize64(y))[2])
WasmBitwise64(op, x, y) ==
  BNNorm([i \in 1..5 |-> BitwiseInt(op, BNLimb(x, i), BNLimb(y, i))] \o <<>>)
WasmCount64(y) == BNToInt(BNLowBits(y, 6))
WasmShiftLeft64(x, count) == BNLowBits(BNShiftLeft(x, count), 64)
WasmShiftRight64(x, count) ==
  LET shifted == BNShiftRight(x, count) IN
  IF WasmIsNegative64(x) THEN BNAdd(shifted, BNSub(WasmTwo64, BNPow2(64 - count))) ELSE shifted
WasmRotateLeft64(x, count) == IF count = 0 THEN x ELSE BNAdd(WasmShiftLeft64(x, count), BNShiftRight(x, 64 - count))
WasmTrailing64(x) == IF x = <<>> THEN 64 ELSE BNTrailingZeros(x)
WasmOnes64(x) == IF x = <<>> THEN 0 ELSE WasmOnes(Head(x)) + WasmOnes64(Tail(x))
WasmExtend64(x, bits) ==
  LET low == BNLowBits(x, bits) IN
  IF BNTestBit(low, bits - 1) THEN BNSub(BNAdd(low, WasmTwo64), BNPow2(bits)) ELSE low
WasmLong(x) == WasmExtend64(WasmNatOf(x), 32)

\* Floats. A NaN that an operation gives is the canonical one.
WasmNum32(bits) == FloatFromBits(WasmNatOf(bits), WasmFloats.f32)
WasmNum64(bits) == FloatFromBits(bits, WasmFloats.f64)
WasmBits32(x) == WasmIntOf(FloatBits(x, WasmFloats.f32))
WasmBits64(x) == FloatBits(x, WasmFloats.f64)
WasmNearest(x) ==
  LET floor == MathFloor(x)
      rest == NumSubtract(x, floor)
      order == NumCompare(rest, NumDivide(NumFromInt(1), NumFromInt(2)))
      nearest == IF order < 0 \/ (order = 0 /\ ~NumIsOddIntegral(floor)) THEN floor ELSE NumAdd(floor, NumFromInt(1))
  IN IF ~NumIsNonintegral(x) THEN x ELSE IF NumIsZero(nearest) /\ x.neg THEN NegZero ELSE nearest
WasmFloatUnary(n, x) ==
  CASE n = 2 -> MathCeil(x)
    [] n = 3 -> MathFloor(x)
    [] n = 4 -> MathTrunc(x)
    [] n = 5 -> WasmNearest(x)
    [] n = 6 -> MathSqrt(x)
WasmFloatBinary(n, x, y) ==
  CASE n = 0 -> NumAdd(x, y)
    [] n = 1 -> NumSubtract(x, y)
    [] n = 2 -> NumMultiply(x, y)
    [] n = 3 -> NumDivide(x, y)
    [] n = 4 -> MathMin2(x, y)
    [] n = 5 -> MathMax2(x, y)
WasmFloatRelation(n, x, y) ==
  WasmBool(CASE n = 0 -> NumEqual(x, y)
             [] n = 1 -> ~NumEqual(x, y)
             [] n = 2 -> NumLess(x, y)
             [] n = 3 -> NumLess(y, x)
             [] n = 4 -> NumLess(x, y) \/ NumEqual(x, y)
             [] n = 5 -> NumLess(y, x) \/ NumEqual(x, y))
WasmAbs32(x) == IF x < 0 THEN x + 2147483647 + 1 ELSE x
WasmNegate32(x) == IF x < 0 THEN x + 2147483647 + 1 ELSE x - 2147483647 - 1
WasmAbs64(x) == BNLowBits(x, 63)
WasmNegate64(x) == IF WasmIsNegative64(x) THEN WasmAbs64(x) ELSE BNAdd(x, WasmTwo63)

\* The natural that x, rounded toward zero, is modulo 2^bits. WasmFits tells whether it is an integer of that size.
WasmWhole(x) == LET whole == MathTrunc(x) IN BNShift(NumMag(whole), NumExponent(whole))
WasmFits(x, bits, isSigned) ==
  IF ~NumIsFinite(x) THEN FALSE
  ELSE LET whole == WasmWhole(x) IN
       CASE whole = <<>> -> TRUE
         [] NumTop(x) >= 64 -> FALSE
         [] ~isSigned -> ~x.neg /\ BNBitLength(whole) <= bits
         [] x.neg -> BNCompare(whole, BNPow2(bits - 1)) <= 0
         [] OTHER -> BNBitLength(whole) < bits
WasmTruncate(x, bits) ==
  LET whole == WasmWhole(x) IN IF x.neg /\ whole # <<>> THEN BNSub(BNPow2(bits), whole) ELSE whole
WasmSaturate(x, bits, isSigned) ==
  CASE x.k = "nan" -> <<>>
    [] WasmFits(x, bits, isSigned) -> WasmTruncate(x, bits)
    [] x.neg -> IF isSigned THEN BNPow2(bits - 1) ELSE <<>>
    [] OTHER -> BNSub(BNPow2(IF isSigned THEN bits - 1 ELSE bits), <<1>>)
WasmConvert32(isNegative, size) == WasmBits32(RoundBits(isNegative, size, 0, FALSE, 24, 0 - 126, 127))
WasmConvert64(isNegative, size) == WasmBits64(NumFromBigNat(isNegative, size, 0))
WasmSize32(x) == IF x < 0 THEN BNSub(WasmTwo32, WasmNatOf(x)) ELSE BNFromInt(x)

\* Why an instruction traps for its operands, or <<>>. The texts are V8's.
WasmTrap32(op, x, y) ==
  CASE y = 0 -> IF op <= 110 THEN N("divide by zero") ELSE N("remainder by zero")
    [] op = 109 /\ x = WasmLeast /\ y = 0 - 1 -> N("divide result unrepresentable")
    [] OTHER -> <<>>
WasmTrap64(op, x, y) ==
  CASE y = <<>> -> IF op <= 128 THEN N("divide by zero") ELSE N("remainder by zero")
    [] op = 127 /\ x = WasmTwo63 /\ BNBitLength(BNAdd(y, <<1>>)) = 65 -> N("divide result unrepresentable")
    [] OTHER -> <<>>
WasmTrapBinary(op, x, y) ==
  IF op >= 109 /\ op <= 112 THEN WasmTrap32(op, x, y)
  ELSE IF op >= 127 /\ op <= 130 THEN WasmTrap64(op, x, y)
  ELSE <<>>
WasmTrapUnary(op, x) ==
  IF ~(op >= 168 /\ op <= 177) \/ op \in {172, 173} THEN <<>>
  ELSE LET n == op - (IF op < 172 THEN 168 ELSE 174) IN
       IF WasmFits(IF n < 2 THEN WasmNum32(x) ELSE WasmNum64(x), IF op < 172 THEN 32 ELSE 64, n % 2 = 0) THEN <<>>
       ELSE N("float unrepresentable in integer range")

\* The types of the numeric instructions, by opcode: what they take and what they give. 127 is i32, 126 i64, 125 f32 and 124 f64.
WasmUnaryTypes(op) ==
  CASE op = 69 \/ (op >= 103 /\ op <= 105) \/ op \in {192, 193} -> <<127, 127>>
    [] op = 80 \/ op = 167 -> <<126, 127>>
    [] (op >= 121 /\ op <= 123) \/ (op >= 194 /\ op <= 196) -> <<126, 126>>
    [] op >= 139 /\ op <= 145 -> <<125, 125>>
    [] op >= 153 /\ op <= 159 -> <<124, 124>>
    [] op \in {168, 169, 188} -> <<125, 127>>
    [] op \in {170, 171} -> <<124, 127>>
    [] op \in {172, 173} -> <<127, 126>>
    [] op \in {174, 175} -> <<125, 126>>
    [] op \in {176, 177, 189} -> <<124, 126>>
    [] op \in {178, 179, 190} -> <<127, 125>>
    [] op \in {180, 181} -> <<126, 125>>
    [] op = 182 -> <<124, 125>>
    [] op \in {183, 184} -> <<127, 124>>
    [] op \in {185, 186, 191} -> <<126, 124>>
    [] op = 187 -> <<125, 124>>
    [] OTHER -> <<>>
WasmBinaryTypes(op) ==
  CASE (op >= 70 /\ op <= 79) \/ (op >= 106 /\ op <= 120) -> <<127, 127>>
    [] op >= 81 /\ op <= 90 -> <<126, 127>>
    [] op >= 91 /\ op <= 96 -> <<125, 127>>
    [] op >= 97 /\ op <= 102 -> <<124, 127>>
    [] op >= 124 /\ op <= 138 -> <<126, 126>>
    [] op >= 146 /\ op <= 152 -> <<125, 125>>
    [] op >= 160 /\ op <= 166 -> <<124, 124>>
    [] OTHER -> <<>>
WasmUnaryTable == [op \in 69..196 |-> WasmUnaryTypes(op)] @@ <<>>
WasmBinaryTable == [op \in 69..196 |-> WasmBinaryTypes(op)] @@ <<>>

WasmUnary(op, x) ==
  IF op < 139 THEN
    CASE op = 69 -> WasmBool(x = 0)
      [] op = 80 -> WasmBool(x = <<>>)
      [] op = 103 -> NumToInt(MathClz32(NumFromInt(x)))
      [] op = 104 -> WasmTrailing32(x)
      [] op = 105 -> WasmOnes(x)
      [] op = 121 -> BNFromInt(64 - BNBitLength(x))
      [] op = 122 -> BNFromInt(WasmTrailing64(x))
      [] op = 123 -> BNFromInt(WasmOnes64(x))
  ELSE IF op < 167 THEN
    CASE op = 139 -> WasmAbs32(x)
      [] op = 140 -> WasmNegate32(x)
      [] op <= 145 -> WasmBits32(WasmFloatUnary(op - 139, WasmNum32(x)))
      [] op = 153 -> WasmAbs64(x)
      [] op = 154 -> WasmNegate64(x)
      [] OTHER -> WasmBits64(WasmFloatUnary(op - 153, WasmNum64(x)))
  ELSE IF op < 178 THEN
    CASE op = 167 -> WasmIntOf(x)
      [] op \in {168, 169} -> WasmIntOf(WasmTruncate(WasmNum32(x), 32))
      [] op \in {170, 171} -> WasmIntOf(WasmTruncate(WasmNum64(x), 32))
      [] op = 172 -> WasmLong(x)
      [] op = 173 -> WasmNatOf(x)
      [] op \in {174, 175} -> WasmTruncate(WasmNum32(x), 64)
      [] op \in {176, 177} -> WasmTruncate(WasmNum64(x), 64)
  ELSE CASE op = 178 -> WasmConvert32(x < 0, WasmSize32(x))
         [] op = 179 -> WasmConvert32(FALSE, WasmNatOf(x))
         [] op = 180 -> WasmConvert32(WasmIsNegative64(x), WasmSize64(x))
         [] op = 181 -> WasmConvert32(FALSE, x)
         [] op = 182 -> WasmBits32(WasmNum64(x))
         [] op = 183 -> WasmBits64(NumFromInt(x))
         [] op = 184 -> WasmBits64(WasmUnsigned(x))
         [] op = 185 -> WasmConvert64(WasmIsNegative64(x), WasmSize64(x))
         [] op = 186 -> WasmConvert64(FALSE, x)
         [] op = 187 -> WasmBits64(WasmNum32(x))
         [] op \in {188, 190, 191} -> x
         [] op = 189 -> x
         [] op = 192 -> WasmExtend32(x, 8)
         [] op = 193 -> WasmExtend32(x, 16)
         [] op = 194 -> WasmExtend64(x, 8)
         [] op = 195 -> WasmExtend64(x, 16)
         [] op = 196 -> WasmExtend64(x, 32)

WasmRelation32(n, x, y) ==
  CASE n = 0 -> x = y
    [] n = 1 -> x # y
    [] n = 2 -> x < y
    [] n = 3 -> WasmLess32(x, y)
    [] n = 4 -> x > y
    [] n = 5 -> WasmLess32(y, x)
    [] n = 6 -> x <= y
    [] n = 7 -> ~WasmLess32(y, x)
    [] n = 8 -> x >= y
    [] n = 9 -> ~WasmLess32(x, y)
WasmRelation64(n, x, y) ==
  CASE n = 0 -> x = y
    [] n = 1 -> x # y
    [] n = 2 -> WasmLess64(x, y)
    [] n = 3 -> BNCompare(x, y) < 0
    [] n = 4 -> WasmLess64(y, x)
    [] n = 5 -> BNCompare(x, y) > 0
    [] n = 6 -> ~WasmLess64(y, x)
    [] n = 7 -> BNCompare(x, y) <= 0
    [] n = 8 -> ~WasmLess64(x, y)
    [] n = 9 -> BNCompare(x, y) >= 0
WasmInteger32(n, x, y) ==
  CASE n = 0 -> WasmAdd32(x, y)
    [] n = 1 -> WasmSub32(x, y)
    [] n = 2 -> WasmMul32(x, y)
    [] n = 3 -> WasmDivide32(x, y)
    [] n = 4 -> WasmDivideU32(x, y)
    [] n = 5 -> WasmRemainder32(x, y)
    [] n = 6 -> WasmRemainderU32(x, y)
    [] n = 7 -> WasmBitwise32("and", x, y)
    [] n = 8 -> WasmBitwise32("or", x, y)
    [] n = 9 -> WasmBitwise32("xor", x, y)
    [] n = 10 -> WasmShiftLeft32(x, y)
    [] n = 11 -> WasmShiftRight32(x, y)
    [] n = 12 -> WasmShiftRightU32(x, y)
    [] n = 13 -> WasmRotateLeft32(x, y)
    [] n = 14 -> WasmRotateLeft32(x, 32 - (y % 32))
WasmInteger64(n, x, y) ==
  CASE n = 0 -> WasmAdd64(x, y)
    [] n = 1 -> WasmSub64(x, y)
    [] n = 2 -> WasmMul64(x, y)
    [] n = 3 -> WasmDivide64(x, y)
    [] n = 4 -> BNDivMod(x, y)[1]
    [] n = 5 -> WasmRemainder64(x, y)
    [] n = 6 -> BNDivMod(x, y)[2]
    [] n = 7 -> WasmBitwise64("and", x, y)
    [] n = 8 -> WasmBitwise64("or", x, y)
    [] n = 9 -> WasmBitwise64("xor", x, y)
    [] n = 10 -> WasmShiftLeft64(x, WasmCount64(y))
    [] n = 11 -> WasmShiftRight64(x, WasmCount64(y))
    [] n = 12 -> BNShiftRight(x, WasmCount64(y))
    [] n = 13 -> WasmRotateLeft64(x, WasmCount64(y))
    [] n = 14 -> WasmRotateLeft64(x, (64 - WasmCount64(y)) % 64)
WasmBinary(op, x, y) ==
  IF op < 103 THEN
    IF op < 80 THEN WasmBool(WasmRelation32(op - 70, x, y))
    ELSE IF op < 91 THEN WasmBool(WasmRelation64(op - 81, x, y))
    ELSE IF op < 97 THEN WasmFloatRelation(op - 91, WasmNum32(x), WasmNum32(y))
    ELSE WasmFloatRelation(op - 97, WasmNum64(x), WasmNum64(y))
  ELSE IF op < 121 THEN WasmInteger32(op - 106, x, y)
  ELSE IF op < 139 THEN WasmInteger64(op - 124, x, y)
  ELSE IF op = 152 THEN IF (x < 0) = (y < 0) THEN x ELSE WasmNegate32(x)
  ELSE IF op = 166 THEN IF WasmIsNegative64(x) = WasmIsNegative64(y) THEN x ELSE WasmNegate64(x)
  ELSE IF op < 153 THEN WasmBits32(WasmFloatBinary(op - 146, WasmNum32(x), WasmNum32(y)))
  ELSE WasmBits64(WasmFloatBinary(op - 160, WasmNum64(x), WasmNum64(y)))
\* trunc_sat, by the number after the prefix 0xFC.
WasmSaturated(n, x) ==
  LET number == IF n % 4 < 2 THEN WasmNum32(x) ELSE WasmNum64(x)
      whole == WasmSaturate(number, IF n < 4 THEN 32 ELSE 64, n % 2 = 0)
  IN IF n < 4 THEN WasmIntOf(whole) ELSE whole
\* x * y + z, rounded once, of a format's Numbers.
WasmFused(x, y, z, isWide) ==
  LET lone == NumMultiply(x, y)
      neg == x.neg # y.neg
      from == NumExponent(x) + NumExponent(y)
      e == IF NumIsZero(z) \/ from < NumExponent(z) THEN from ELSE NumExponent(z)
      product == BNShiftLeft(BNMul(NumMag(x), NumMag(y)), from - e)
      added == IF NumIsZero(z) THEN <<>> ELSE BNShiftLeft(NumMag(z), NumExponent(z) - e)
      order == BNCompare(product, added)
      Round(isNegative, m) == IF isWide THEN RoundDouble(isNegative, m, e, FALSE) ELSE RoundBits(isNegative, m, e, FALSE, 24, 0 - 126, 127)
  IN IF {x.k, y.k} \cap {"nan", "inf"} # {} \/ NumIsZero(x) \/ NumIsZero(y) THEN NumAdd(lone, z)
     ELSE IF z.k \in {"nan", "inf"} THEN z
     ELSE IF neg = z.neg THEN Round(neg, BNAdd(product, added))
     ELSE IF order = 0 THEN PosZero
     ELSE IF order > 0 THEN Round(neg, BNSub(product, added)) ELSE Round(z.neg, BNSub(added, product))
