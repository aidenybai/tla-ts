\* The public-key algorithms of the Web Cryptography API: RSA (RFC 8017), elliptic curves (SEC 1, FIPS 186-5,
\* RFC 7748 and RFC 8032). Numbers are naturals as BNMul takes them, and octets have the most significant first.
BigFromLow(octets) ==
  LET At(i) == IF i > Len(octets) THEN 0 ELSE octets[i]
      Limb(i) == LET at == 15 * (i - 1) IN ((At(at \div 8 + 1) + 256 * At(at \div 8 + 2) + 65536 * At(at \div 8 + 3)) \div 2 ^ (at % 8)) % 32768
  IN BNNorm([i \in 1..((8 * Len(octets) + 14) \div 15) |-> Limb(i)])
BigToLow(number, size) ==
  LET Octet(i) == LET at == 8 * (i - 1) IN ((BNLimb(number, at \div 15 + 1) + 32768 * BNLimb(number, at \div 15 + 2)) \div 2 ^ (at % 15)) % 256
  IN [i \in 1..size |-> Octet(i)]
BigFrom(octets) == BigFromLow(Reverse(octets))
BigTo(number, size) == Reverse(BigToLow(number, size))
BigSize(number) == (BNBitLength(number) + 7) \div 8
BigLess(a, b) == BNCompare(a, b) < 0
BigRest(a, b) == IF BigLess(a, b) THEN a ELSE BNDivMod(a, b)[2]

\* Arithmetic modulo a number, whose record holds what Barrett's reduction needs.
BigRing(modulus) == LET bits == BNBitLength(modulus) IN [modulus |-> modulus, bits |-> bits, ratio |-> BNDivMod(BNPow2(2 * bits), modulus)[1]]
BigLower(ring, x) == IF BigLess(x, ring.modulus) THEN x ELSE BigLower(ring, BNSub(x, ring.modulus))
BigReduce(ring, x) == BigLower(ring, BNSub(x, BNMul(BNShiftRight(BNMul(BNShiftRight(x, ring.bits - 1), ring.ratio), ring.bits + 1), ring.modulus)))
BigTimes(ring, a, b) == BigReduce(ring, BNMul(a, b))
BigPlus(ring, a, b) == BigLower(ring, BNAdd(a, b))
BigMinus(ring, a, b) == IF BigLess(a, b) THEN BNSub(BNAdd(a, ring.modulus), b) ELSE BNSub(a, b)
BigPowerFrom(ring, base, exponent, i, acc) ==
  LET square == BigTimes(ring, acc, acc) IN
  IF i < 0 THEN acc ELSE BigPowerFrom(ring, base, exponent, i - 1, IF BNTestBit(exponent, i) THEN BigTimes(ring, square, base) ELSE square)
BigPower(base, exponent, modulus) == BigPowerFrom(BigRing(modulus), BigRest(base, modulus), exponent, BNBitLength(exponent) - 1, <<1>>)
\* The inverse of a, or <<>> where a shares a factor with the modulus: the steps of Euclid's algorithm keep
\* the factor of a in each rest, as [mag, neg].
BigInverseFrom(modulus, high, low, before, after) ==
  LET step == BNDivMod(high, low)
      next == BigIntSub(before, BigIntMul(BigIntOf(FALSE, step[1]), after))
      last == BigRest(after.mag, modulus)
  IN IF low = <<1>> THEN (IF after.neg THEN BNSub(modulus, last) ELSE last) ELSE IF low = <<>> THEN <<>> ELSE BigInverseFrom(modulus, low, step[2], after, next)
BigInverse(a, modulus) == BigInverseFrom(modulus, modulus, BigRest(a, modulus), BigIntOf(FALSE, <<>>), BigIntOf(FALSE, <<1>>))
\* The inverse modulo a prime.
BigOver(ring, a) == BigPower(a, BNSub(ring.modulus, <<2>>), ring.modulus)

\* The curves y^2 = x^3 - 3x + b, or with a in place of -3 where the ring has it, a point of which is [x, y, z] for (x / z^2, y / z^3), and the point at infinity has z = 0.
BigHex(units) == BigFrom([i \in 1..(Len(units) \div 2) |-> ParseHexOctet(units, 2 * i - 1)])
CurveNames == {"P-256", "P-384", "P-521"}
CurveMade(size, prime, b, x, y, order) == [size |-> size, ring |-> BigRing(BigHex(prime)), b |-> BigHex(b), start |-> [x |-> BigHex(x), y |-> BigHex(y), z |-> <<1>>], order |-> BigRing(BigHex(order))]
CurveOf256 == CurveMade(32,
  N("ffffffff00000001000000000000000000000000ffffffffffffffffffffffff"),
  N("5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b"),
  N("6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296"),
  N("4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5"),
  N("ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551"))
CurveOf384 == CurveMade(48,
  N("fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffeffffffff0000000000000000ffffffff"),
  N("b3312fa7e23ee7e4988e056be3f82d19181d9c6efe8141120314088f5013875ac656398d8a2ed19d2a85c8edd3ec2aef"),
  N("aa87ca22be8b05378eb1c71ef320ad746e1d3b628ba79b9859f741e082542a385502f25dbf55296c3a545e3872760ab7"),
  N("3617de4a96262c6f5d9e98bf9292dc29f8f41dbd289a147ce9da3113b5f0b8c00a60b1ce1d7e819d7a431d7c90ea0e5f"),
  N("ffffffffffffffffffffffffffffffffffffffffffffffffc7634d81f4372ddf581a0db248b0a77aecec196accc52973"))
CurveOf521 == CurveMade(66,
  N("01ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff") \o N("ffff"),
  N("0051953eb9618e1c9a1f929a21a0b68540eea2da725b99b315f3b8b489918ef109e156193951ec7e937b1652c0bd3bb1bf073573df883d2c34f1ef451fd46b50") \o N("3f00"),
  N("00c6858e06b70404e9cd9e3ecb662395b4429c648139053fb521f828af606b4d3dbaa14b5e77efe75928fe1dc127a2ffa8de3348b3c1856a429bf97e7e31c2e5") \o N("bd66"),
  N("011839296a789a3bc0045c8a5fb42c7d1bd998f54449579b446817afbd17273e662c97ee72995ef42640c550b9013fad0761353c7086a272c24088be94769fd1") \o N("6650"),
  N("01fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffa51868783bf2f966b7fcc0148f709a5d03bb5c9b8899c47aebb6fb71e9138") \o N("6409"))
CurveOf(name) == CASE name = "P-256" -> CurveOf256 [] name = "P-384" -> CurveOf384 [] name = "P-521" -> CurveOf521
CurveNone == [x |-> <<1>>, y |-> <<1>>, z |-> <<>>]
CurveDouble(ring, one) ==
  LET Times(a, b) == BigTimes(ring, a, b)
      Plus(a, b) == BigPlus(ring, a, b)
      Minus(a, b) == BigMinus(ring, a, b)
      delta == Times(one.z, one.z)
      gamma == Times(one.y, one.y)
      beta == Times(one.x, gamma)
      isPlain == "a" \notin DOMAIN ring
      slope == IF isPlain THEN Times(Minus(one.x, delta), Plus(one.x, delta)) ELSE Times(one.x, one.x)
      triple == Plus(Plus(slope, slope), slope)
      alpha == IF isPlain THEN triple ELSE Plus(triple, Times(ring.a, Times(delta, delta)))
      twice == Plus(beta, beta)
      four == Plus(twice, twice)
      x == Minus(Times(alpha, alpha), Plus(four, four))
      sum == Plus(one.y, one.z)
      square == Times(gamma, gamma)
      double == Plus(square, square)
      fourth == Plus(double, double)
  IN IF one.z = <<>> THEN one
     ELSE [x |-> x, y |-> Minus(Times(alpha, Minus(four, x)), Plus(fourth, fourth)), z |-> Minus(Minus(Times(sum, sum), gamma), delta)]
CurveAdd(ring, one, other) ==
  LET Times(a, b) == BigTimes(ring, a, b)
      Minus(a, b) == BigMinus(ring, a, b)
      oneSquare == Times(one.z, one.z)
      otherSquare == Times(other.z, other.z)
      oneX == Times(one.x, otherSquare)
      oneY == Times(one.y, Times(other.z, otherSquare))
      run == Minus(Times(other.x, oneSquare), oneX)
      rise == Minus(Times(other.y, Times(one.z, oneSquare)), oneY)
      runSquare == Times(run, run)
      runCube == Times(run, runSquare)
      mid == Times(oneX, runSquare)
      x == Minus(Minus(Times(rise, rise), runCube), BigPlus(ring, mid, mid))
  IN CASE one.z = <<>> -> other
       [] other.z = <<>> -> one
       [] run = <<>> -> (IF rise = <<>> THEN CurveDouble(ring, one) ELSE CurveNone)
       [] OTHER -> [x |-> x, y |-> Minus(Times(rise, Minus(mid, x)), Times(oneY, runCube)), z |-> Times(Times(one.z, other.z), run)]
\* A number's four bits from the i-th group.
BigDigit(number, i) == LET at == 4 * i IN ((BNLimb(number, at \div 15 + 1) + 32768 * BNLimb(number, at \div 15 + 2)) \div 2 ^ (at % 15)) % 16
CurveTimesFrom(ring, table, number, i, acc) ==
  LET moved == CurveDouble(ring, CurveDouble(ring, CurveDouble(ring, CurveDouble(ring, acc))))
      digit == BigDigit(number, i)
  IN IF i < 0 THEN acc ELSE CurveTimesFrom(ring, table, number, i - 1, IF digit = 0 THEN moved ELSE CurveAdd(ring, moved, table[digit]))
CurveTimes(curve, number, point) ==
  LET table == WebFold(LAMBDA acc, i : Append(acc, CurveAdd(curve.ring, acc[i - 1], point)), <<point>>, [i \in 1..14 |-> i + 1])
  IN CurveTimesFrom(curve.ring, table, number, (BNBitLength(number) + 3) \div 4 - 1, CurveNone)
\* A point as (x, y), but for the one at infinity.
CurvePlain(curve, point) ==
  LET inverse == BigOver(curve.ring, point.z)
      square == BigTimes(curve.ring, inverse, inverse)
  IN [x |-> BigTimes(curve.ring, point.x, square), y |-> BigTimes(curve.ring, point.y, BigTimes(curve.ring, inverse, square)), z |-> <<1>>]
CurveRight(curve, x) ==
  LET ring == curve.ring
      square == BigTimes(ring, x, x)
  IN BigPlus(ring, BigTimes(ring, x, IF "a" \in DOMAIN ring THEN BigPlus(ring, square, ring.a) ELSE BigMinus(ring, square, <<3>>)), curve.b)
\* A square root by Shanks's method, or any number where there is none.
BigRootFrom(ring, count, factor, rest, root) ==
  LET turns == BigSquaresToOne(ring, rest, 0, count)
      step == WebFold(LAMBDA sum, i : BigTimes(ring, sum, sum), factor, [i \in 1..(count - turns - 1) |-> i])
      square == BigTimes(ring, step, step)
  IN IF rest = <<1>> \/ rest = <<>> \/ turns >= count THEN root ELSE BigRootFrom(ring, turns, square, BigTimes(ring, rest, square), BigTimes(ring, root, step))
BigSquaresToOne(ring, x, i, limit) == IF x = <<1>> \/ i >= limit THEN i ELSE BigSquaresToOne(ring, BigTimes(ring, x, x), i + 1, limit)
BigNonSquare(ring, x) == IF BigPower(<<x>>, BNShiftRight(ring.modulus, 1), ring.modulus) = <<1>> THEN BigNonSquare(ring, x + 1) ELSE <<x>>
BigRoot(ring, square) ==
  LET prime == ring.modulus
      less == BNSub(prime, <<1>>)
      twos == BNTrailingZeros(less)
      odd == BNShiftRight(less, twos)
      Raised(base, exponent) == BigPower(base, exponent, prime)
  IN IF twos = 1 THEN Raised(square, BNShiftRight(BNAdd(prime, <<1>>), 2))
     ELSE BigRootFrom(ring, twos, Raised(BigNonSquare(ring, 2), odd), Raised(square, odd), Raised(square, BNShiftRight(BNAdd(odd, <<1>>), 1)))
CurveHas(curve, x, y) == BigLess(x, curve.ring.modulus) /\ BigLess(y, curve.ring.modulus) /\ BigTimes(curve.ring, y, y) = CurveRight(curve, x)
\* The point that some octets are (SEC 1, §2.3.4), or Empty.
CurveRead(curve, octets) ==
  LET size == curve.size
      x == BigFrom(FetchAt(octets, 2, size))
      y == BigFrom(FetchAt(octets, size + 2, size))
      root == BigRoot(curve.ring, CurveRight(curve, x))
      signed == IF BNIsOdd(root) = (octets[1] = 3) THEN root ELSE BigMinus(curve.ring, <<>>, root)
      Whole(at) == IF CurveHas(curve, x, at) THEN [x |-> x, y |-> at, z |-> <<1>>] ELSE Empty
  IN CASE Len(octets) = 2 * size + 1 /\ octets[1] = 4 -> Whole(y)
       [] Len(octets) = size + 1 -> (IF octets[1] \in {2, 3} THEN Whole(signed) ELSE Empty)
       [] OTHER -> Empty
CurveWrite(curve, point) == <<4>> \o BigTo(point.x, curve.size) \o BigTo(point.y, curve.size)
\* The number that a digest is modulo the order.
CurveDigest(curve, digest) ==
  LET bits == curve.order.bits
      number == BigFrom(digest)
  IN BigRest(IF 8 * Len(digest) > bits THEN BNShiftRight(number, 8 * Len(digest) - bits) ELSE number, curve.order.modulus)
\* An ECDSA signature with the number once, or Empty where another is needed.
CurveSignature(curve, secret, digest, once) ==
  LET ring == curve.order
      first == BigRest(CurvePlain(curve, CurveTimes(curve, once, curve.start)).x, ring.modulus)
      second == BigTimes(ring, BigOver(ring, once), BigPlus(ring, CurveDigest(curve, digest), BigTimes(ring, first, secret)))
  IN IF first = <<>> \/ second = <<>> THEN Empty ELSE <<first, second>>
CurveSign(curve, secret, digest, once) == LET pair == CurveSignature(curve, secret, digest, once) IN IF pair = Empty THEN Empty ELSE BigTo(pair[1], curve.size) \o BigTo(pair[2], curve.size)
CurveVerify(curve, point, digest, signature) ==
  IF Len(signature) # 2 * curve.size THEN FALSE ELSE CurveAccepts(curve, point, digest, BigFrom(SubSeq(signature, 1, curve.size)), BigFrom(SubSeq(signature, curve.size + 1, 2 * curve.size)))
CurveAccepts(curve, point, digest, first, second) ==
  LET ring == curve.order
      IsIn(x) == x # <<>> /\ BigLess(x, ring.modulus)
      inverse == BigOver(ring, second)
      sum == CurveAdd(curve.ring, CurveTimes(curve, BigTimes(ring, CurveDigest(curve, digest), inverse), curve.start), CurveTimes(curve, BigTimes(ring, first, inverse), point))
  IN IF ~IsIn(first) \/ ~IsIn(second) THEN FALSE ELSE IF sum.z = <<>> THEN FALSE
     ELSE BigRest(CurvePlain(curve, sum).x, ring.modulus) = first

\* X25519 and X448 (RFC 7748, §5), whose octets have the least significant first.
LadderOf(name) ==
  IF name = "X25519" THEN [size |-> 32, bits |-> 255, ring |-> BigRing(BNSub(BNPow2(255), <<19>>)), factor |-> BNFromInt(121665), start |-> <<9>> \o Repeat(0, 31)]
  ELSE [size |-> 56, bits |-> 448, ring |-> BigRing(BNSub(BNSub(BNPow2(448), BNPow2(224)), <<1>>)), factor |-> BNFromInt(39081), start |-> <<5>> \o Repeat(0, 55)]
LadderSecret(name, octets) ==
  IF name = "X25519" THEN [octets EXCEPT ![1] = @ - (@ % 8), ![32] = (@ % 64) + 64] ELSE [octets EXCEPT ![1] = @ - (@ % 4), ![56] = (@ % 128) + 128]
LadderFrom(ladder, number, x, i, one, other) ==
  LET ring == ladder.ring
      Times(a, b) == BigTimes(ring, a, b)
      isSwapped == BNTestBit(number, i)
      near == IF isSwapped THEN other ELSE one
      far == IF isSwapped THEN one ELSE other
      sum == BigPlus(ring, near.x, near.z)
      gap == BigMinus(ring, near.x, near.z)
      sumSquare == Times(sum, sum)
      gapSquare == Times(gap, gap)
      span == BigMinus(ring, sumSquare, gapSquare)
      left == Times(BigMinus(ring, far.x, far.z), sum)
      right == Times(BigPlus(ring, far.x, far.z), gap)
      added == BigPlus(ring, left, right)
      apart == BigMinus(ring, left, right)
      nextFar == [x |-> Times(added, added), z |-> Times(x, Times(apart, apart))]
      nextNear == [x |-> Times(sumSquare, gapSquare), z |-> Times(span, BigPlus(ring, sumSquare, Times(ladder.factor, span)))]
  IN IF i < 0 THEN one ELSE LadderFrom(ladder, number, x, i - 1, IF isSwapped THEN nextFar ELSE nextNear, IF isSwapped THEN nextNear ELSE nextFar)
LadderTimes(name, secret, octets) ==
  LET ladder == LadderOf(name)
      number == BigFromLow(LadderSecret(name, secret))
      x == BigRest(BigFromLow(IF name = "X25519" THEN [octets EXCEPT ![32] = @ % 128] ELSE octets), ladder.ring.modulus)
      end == LadderFrom(ladder, number, x, ladder.bits - 1, [x |-> <<1>>, z |-> <<>>], [x |-> x, z |-> <<1>>])
  IN BigToLow(BigTimes(ladder.ring, end.x, BigOver(ladder.ring, end.z)), ladder.size)
LadderPublic(name, secret) == LadderTimes(name, secret, LadderOf(name).start)

\* The Edwards curves of Ed25519 and Ed448 (RFC 8032). A point is [x, y, z, t] for (x / z, y / z), where t = xy / z.
EdwardsMade(size, prime, order, d, x, y) ==
  LET ring == BigRing(prime)
      px == BigHex(x)
      py == BigHex(y)
  IN [size |-> size, ring |-> ring, order |-> BigRing(order), d |-> d, start |-> [x |-> px, y |-> py, z |-> <<1>>, t |-> BigTimes(ring, px, py)]]
EdwardsOf25519 == EdwardsMade(32, BNSub(BNPow2(255), <<19>>), BigHex(N("1000000000000000000000000000000014def9dea2f79cd65812631a5cf5d3ed")),
  BigHex(N("52036cee2b6ffe738cc740797779e89800700a4d4141d8ab75eb4dca135978a3")),
  N("216936d3cd6e53fec0a4e231fdd6dc5c692cc7609525a7b2c9562d608f25d51a"),
  N("6666666666666666666666666666666666666666666666666666666666666658"))
EdwardsOf448 == EdwardsMade(57, BNSub(BNSub(BNPow2(448), BNPow2(224)), <<1>>), BigHex(N("3fffffffffffffffffffffffffffffffffffffffffffffffffffffff7cca23e9c44edb49aed63690216cc2728dc58f552378c292ab5844f3")),
  BNSub(BNSub(BNSub(BNPow2(448), BNPow2(224)), <<1>>), BNFromInt(39081)),
  N("4f1970c66bed0ded221d15a622bf36da9e146570470f1767ea6de324a3d3a46412ae1af72ab66511433b80e18b00938e2626a82bc70cc05e"),
  N("693f46716eb6bc248876203756c9c7624bea73736ca3984087789c1e05a0c2d73ad3ff1ce67c39c4fdbd132c4ed7c8ad9808795bf230fa14"))
EdwardsOf(name) == IF name = "Ed25519" THEN EdwardsOf25519 ELSE EdwardsOf448
EdwardsNone == [x |-> <<>>, y |-> <<1>>, z |-> <<1>>, t |-> <<>>]
EdwardsAdd(curve, one, other) ==
  LET ring == curve.ring
      Times(a, b) == BigTimes(ring, a, b)
      a == Times(one.x, other.x)
      b == Times(one.y, other.y)
      c == Times(curve.d, Times(one.t, other.t))
      d == Times(one.z, other.z)
      e == BigMinus(ring, BigMinus(ring, Times(BigPlus(ring, one.x, one.y), BigPlus(ring, other.x, other.y)), a), b)
      f == BigMinus(ring, d, c)
      g == BigPlus(ring, d, c)
      h == IF curve.size = 32 THEN BigPlus(ring, b, a) ELSE BigMinus(ring, b, a)
  IN [x |-> Times(e, f), y |-> Times(g, h), z |-> Times(f, g), t |-> Times(e, h)]
EdwardsTimesFrom(curve, table, number, i, acc) ==
  LET Double(one) == EdwardsAdd(curve, one, one)
      moved == Double(Double(Double(Double(acc))))
      digit == BigDigit(number, i)
  IN IF i < 0 THEN acc ELSE EdwardsTimesFrom(curve, table, number, i - 1, IF digit = 0 THEN moved ELSE EdwardsAdd(curve, moved, table[digit]))
EdwardsTimes(curve, number, point) ==
  LET table == WebFold(LAMBDA acc, i : Append(acc, EdwardsAdd(curve, acc[i - 1], point)), <<point>>, [i \in 1..14 |-> i + 1])
  IN EdwardsTimesFrom(curve, table, number, (BNBitLength(number) + 3) \div 4 - 1, EdwardsNone)
EdwardsIsSame(curve, one, other) ==
  BigTimes(curve.ring, one.x, other.z) = BigTimes(curve.ring, other.x, one.z) /\ BigTimes(curve.ring, one.y, other.z) = BigTimes(curve.ring, other.y, one.z)
EdwardsWrite(curve, point) ==
  LET inverse == BigOver(curve.ring, point.z)
      octets == BigToLow(BigTimes(curve.ring, point.y, inverse), curve.size)
  IN [octets EXCEPT ![curve.size] = @ + (IF BNIsOdd(BigTimes(curve.ring, point.x, inverse)) THEN 128 ELSE 0)]
\* The point that some octets are (§5.1.3 and §5.2.3), or Empty.
EdwardsRead(curve, octets) ==
  LET ring == curve.ring
      Times(a, b) == BigTimes(ring, a, b)
      isOdd == octets[curve.size] >= 128
      y == BigFromLow([octets EXCEPT ![curve.size] = @ % 128])
      square == Times(y, y)
      over == IF curve.size = 32 THEN BigPlus(ring, Times(curve.d, square), <<1>>) ELSE BigMinus(ring, Times(curve.d, square), <<1>>)
      ratio == Times(BigMinus(ring, square, <<1>>), BigOver(ring, over))
      first == BigPower(ratio, IF curve.size = 32 THEN BNShiftRight(BNAdd(ring.modulus, <<3>>), 3) ELSE BNShiftRight(BNAdd(ring.modulus, <<1>>), 2), ring.modulus)
      root == IF curve.size = 32 /\ Times(first, first) # ratio THEN Times(first, BigPower(<<2>>, BNShiftRight(ring.modulus, 2), ring.modulus)) ELSE first
      x == IF BNIsOdd(root) = isOdd THEN root ELSE BigMinus(ring, <<>>, root)
  IN IF ~BigLess(y, ring.modulus) THEN Empty ELSE IF Times(root, root) # ratio \/ (root = <<>> /\ isOdd) THEN Empty
     ELSE [x |-> x, y |-> y, z |-> <<1>>, t |-> Times(x, y)]
EdwardsIsSmall(curve, point) == EdwardsIsSame(curve, EdwardsTimes(curve, <<8>>, point), EdwardsNone)
\* The number and the prefix that a secret gives.
EdwardsSecret(name, octets) ==
  IF name = "Ed25519"
  THEN LET whole == DigestOf("SHA-512", octets) IN [number |-> BigFromLow(LadderSecret("X25519", SubSeq(whole, 1, 32))), prefix |-> SubSeq(whole, 33, 64)]
  ELSE LET whole == SpongeOf("SHAKE256", octets, 114) IN [number |-> BigFromLow(LadderSecret("X448", SubSeq(whole, 1, 56))), prefix |-> SubSeq(whole, 58, 114)]
EdwardsPublic(name, octets) == LET curve == EdwardsOf(name) IN EdwardsWrite(curve, EdwardsTimes(curve, EdwardsSecret(name, octets).number, curve.start))
EdwardsHash(name, context, bytes) ==
  BigFromLow(IF name = "Ed25519" THEN DigestOf("SHA-512", (IF context = <<>> THEN <<>> ELSE N("SigEd25519 no Ed25519 collisions") \o <<0, Len(context)>> \o context) \o bytes) ELSE SpongeOf("SHAKE256", N("SigEd448") \o <<0, Len(context)>> \o context \o bytes, 114))
EdwardsSign(name, secret, public, context, bytes) ==
  LET curve == EdwardsOf(name)
      ring == curve.order
      parts == EdwardsSecret(name, secret)
      once == BigRest(EdwardsHash(name, context, parts.prefix \o bytes), ring.modulus)
      point == EdwardsWrite(curve, EdwardsTimes(curve, once, curve.start))
      factor == BigRest(EdwardsHash(name, context, point \o public \o bytes), ring.modulus)
      sum == BigPlus(ring, once, BigTimes(ring, factor, BigRest(parts.number, ring.modulus)))
  IN point \o BigToLow(sum, curve.size)
EdwardsVerify(name, public, context, bytes, signature) ==
  LET curve == EdwardsOf(name)
      size == curve.size
      head == SubSeq(signature, 1, size)
      key == EdwardsRead(curve, public)
      point == EdwardsRead(curve, head)
      sum == BigFromLow(FetchAt(signature, size + 1, size))
      factor == BigRest(EdwardsHash(name, context, head \o public \o bytes), curve.order.modulus)
  IN IF Len(signature) # 2 * size THEN FALSE ELSE IF key = Empty \/ point = Empty THEN FALSE
     ELSE IF EdwardsIsSmall(curve, key) \/ EdwardsIsSmall(curve, point) \/ ~BigLess(sum, curve.order.modulus) THEN FALSE
     ELSE EdwardsIsSame(curve, EdwardsTimes(curve, sum, curve.start), EdwardsAdd(curve, point, EdwardsTimes(curve, factor, key)))

\* RSA. A private key is [n, e, d, p, q, dp, dq, qi], and a public one [n, e].
RsaPublic(key, number) == BigPower(number, key.e, key.n)
RsaPrivate(key, number) ==
  LET ring == BigRing(key.p)
      first == BigPower(number, key.dp, key.p)
      second == BigPower(number, key.dq, key.q)
      gap == BigTimes(ring, BigMinus(ring, first, BigRest(second, key.p)), key.qi)
  IN BNAdd(second, BNMul(gap, key.q))
RsaSmall == LET IsSole(n) == \A i \in 2..44 : n = i \/ n % i # 0 IN SetToSeqFrom({n \in 3..1999 : n % 2 = 1 /\ IsSole(n)}, <<>>)
\* Whether an odd number passes Miller and Rabin's test for each base.
RsaSquares(ring, x, count) ==
  IF x = BNSub(ring.modulus, <<1>>) THEN TRUE ELSE IF count <= 1 THEN FALSE ELSE RsaSquares(ring, BigTimes(ring, x, x), count - 1)
RsaIsPrime(number, bases) ==
  LET less == BNSub(number, <<1>>)
      twos == BNTrailingZeros(less)
      odd == BNShiftRight(less, twos)
      Passes(base) == LET x == BigPower(<<base>>, odd, number) IN IF x = <<1>> THEN TRUE ELSE RsaSquares(BigRing(number), x, twos)
  IN \A i \in DOMAIN bases : Passes(bases[i])
\* The first prime from an odd number on, 2 * i after it, that fits an exponent.
RsaPrimeFrom(start, rests, e, i) ==
  LET number == BNAdd(start, BNFromInt(2 * i))
      isRough == \A j \in DOMAIN RsaSmall : (rests[j] + 2 * i) % RsaSmall[j] # 0
  IN IF ~isRough THEN RsaPrimeFrom(start, rests, e, i + 1)
     ELSE IF RsaIsPrime(number, <<2>>) /\ RsaIsPrime(number, <<3, 5, 7, 11, 13>>) /\ BigInverse(e, BNSub(number, <<1>>)) # <<>> THEN number
     ELSE RsaPrimeFrom(start, rests, e, i + 1)
\* A prime of some bits, the first two of them set, from random octets.
RsaPrime(octets, bits, e) ==
  LET low == BNLowBits(BigFrom(octets), bits - 2)
      start == BNAdd(BNAdd(BNPow2(bits - 1), BNPow2(bits - 2)), IF BNIsOdd(low) THEN low ELSE BNAdd(low, <<1>>))
  IN RsaPrimeFrom(start, [j \in DOMAIN RsaSmall |-> BNToInt(BigRest(start, BNFromInt(RsaSmall[j])))], e, 0)
RsaMade(e, p, q) ==
  LET lessP == BNSub(p, <<1>>)
      lessQ == BNSub(q, <<1>>)
      d == BigInverse(e, BNMul(lessP, lessQ))
  IN [n |-> BNMul(p, q), e |-> e, d |-> d, p |-> p, q |-> q, dp |-> BigRest(d, lessP), dq |-> BigRest(d, lessQ), qi |-> BigInverse(q, p)]

RsaMask(name, seed, size) ==
  LET octets == DigestSizes[name][2]
      Part(i) == DigestOf(name, seed \o <<0, (i \div 65536) % 256, (i \div 256) % 256, i % 256>>)
  IN SubSeq(CipherJoined([i \in 1..((size + octets - 1) \div octets) |-> Part(i - 1)]), 1, size)
\* The encodings, Empty where the key is too short.
RsaPrefixes ==
  [x \in DOMAIN DigestSizes |->
     LET Of(tail) == DigestHexOctets(tail) IN
     CASE x = "SHA-1" -> Of(N("3021300906052b0e03021a05000414")) [] x = "SHA-256" -> Of(N("3031300d060960864801650304020105000420"))
       [] x = "SHA-384" -> Of(N("3041300d060960864801650304020205000430")) [] x = "SHA-512" -> Of(N("3051300d060960864801650304020305000440"))
       [] OTHER -> Of(DigestHostPrefix(x))]
DigestHexOctets(units) == [i \in 1..(Len(units) \div 2) |-> ParseHexOctet(units, 2 * i - 1)]
RsaSigned(name, bytes, size) ==
  LET tail == RsaPrefixes[name] \o DigestOf(name, bytes) IN IF size < Len(tail) + 11 THEN Empty ELSE <<0, 1>> \o Repeat(255, size - Len(tail) - 3) \o <<0>> \o tail
\* PSS (§9.1), of a modulus one bit longer than bits.
RsaSalted(name, bytes, salt, bits) == RsaSaltedBy(name, name, bytes, salt, bits)
RsaSaltedBy(name, mask, bytes, salt, bits) ==
  LET size == (bits + 7) \div 8
      count == DigestSizes[name][2]
      hash == DigestOf(name, Repeat(0, 8) \o DigestOf(name, bytes) \o salt)
      block == Repeat(0, size - Len(salt) - count - 2) \o <<1>> \o salt
      masked == DigestXor(block, RsaMask(mask, hash, size - count - 1))
  IN IF size < count + Len(salt) + 2 THEN Empty ELSE [masked EXCEPT ![1] = @ % 2 ^ (8 - (8 * size - bits))] \o hash \o <<188>>
RsaIsSalted(name, bytes, encoded, saltSize, bits) == LET salt == RsaSaltOf(name, name, bytes, encoded, bits) IN IF salt = Empty THEN FALSE ELSE Len(salt) = saltSize
\* The salt of an encoding, or Empty for the wrong one.
RsaSaltOf(name, mask, bytes, encoded, bits) ==
  LET size == Len(encoded)
      count == DigestSizes[name][2]
      rest == size - count - 1
      hash == SubSeq(encoded, rest + 1, size - 1)
      top == 2 ^ (8 - (8 * size - bits))
      block == [DigestXor(SubSeq(encoded, 1, rest), RsaMask(mask, hash, rest)) EXCEPT ![1] = @ % top]
      mark == WebFirstOf(block, 1..255, 1)
      salt == SubSeq(block, mark + 1, rest)
  IN IF size < count + 2 THEN Empty ELSE IF encoded[size] # 188 \/ encoded[1] >= top \/ mark > rest THEN Empty
     ELSE IF block[mark] # 1 THEN Empty ELSE IF hash = DigestOf(name, Repeat(0, 8) \o DigestOf(name, bytes) \o salt) THEN salt ELSE Empty
\* OAEP (§7.1).
RsaHidden(name, bytes, label, seed, size) == RsaHiddenBy(name, name, bytes, label, seed, size)
RsaHiddenBy(name, mask, bytes, label, seed, size) ==
  LET count == DigestSizes[name][2]
      block == DigestOf(name, label) \o Repeat(0, size - Len(bytes) - 2 * count - 2) \o <<1>> \o bytes
      masked == DigestXor(block, RsaMask(mask, seed, size - count - 1))
  IN IF Len(bytes) > size - 2 * count - 2 THEN Empty ELSE <<0>> \o DigestXor(seed, RsaMask(mask, masked, count)) \o masked
RsaShown(name, encoded, label) == RsaShownBy(name, name, encoded, label)
RsaShownBy(name, mask, encoded, label) ==
  LET count == DigestSizes[name][2]
      size == Len(encoded)
      masked == SubSeq(encoded, count + 2, size)
      seed == DigestXor(SubSeq(encoded, 2, count + 1), RsaMask(mask, masked, count))
      block == DigestXor(masked, RsaMask(mask, seed, size - count - 1))
      mark == WebFirstOf(block, 1..255, count + 1)
  IN IF size < 2 * count + 2 THEN Empty ELSE IF encoded[1] # 0 \/ SubSeq(block, 1, count) # DigestOf(name, label) \/ mark > Len(block) THEN Empty
     ELSE IF block[mark] # 1 THEN Empty ELSE SubSeq(block, mark + 1, Len(block))
