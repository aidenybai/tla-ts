\* What shaders compute (GLSL ES 1.00 and 3.00 §5, §6 and §8). A machine m runs a shader for count vertices or fragments at once. It has
\*   mem and uni, the lanes of variables and uniforms by address, and funcs, the functions of the shader
\*   on, the lane of BOOLEAN of those that the current statement is for, left and again, those that left a loop or its body, and dead, those that were discarded
\*   result, the components that a function returns, looks, the textures by unit as in 94-webgl-sampling.tla, and isQuad, whether each four fragments in a row are a
\*   square of two by two, which derivatives are taken in.
\* Floats are of single precision, and integers wrap. An index that is out of range is moved to the nearest one that isn't, as WebGL asks for.
GlslOne(a, i) == IF Len(a) = 1 THEN a[1] ELSE a[i]
GlslEach(Apply(_), a) == IF Len(a) = 1 THEN <<Apply(a[1])>> ELSE [i \in DOMAIN a |-> Apply(a[i])]
GlslBoth(Apply(_, _), a, b) ==
  IF Len(a) = 1 THEN IF Len(b) = 1 THEN <<Apply(a[1], b[1])>> ELSE LET one == a[1] IN [i \in DOMAIN b |-> Apply(one, b[i])] ELSE IF Len(b) = 1 THEN LET other == b[1] IN [i \in DOMAIN a |-> Apply(a[i], other)] ELSE [i \in DOMAIN a |-> Apply(a[i], b[i])]
GlslIdle == [mem |-> <<>>, uni |-> <<>>, funcs |-> <<>>, count |-> 1, on |-> <<TRUE>>, left |-> <<FALSE>>, again |-> <<FALSE>>, dead |-> <<FALSE>>, result |-> <<>>, looks |-> <<>>, isQuad |-> FALSE]
\* Lanes of BOOLEAN, with one value where all are the same.
GlslIsAll(a, value) == Len(a) = 1 /\ a[1] = value
GlslFlat(a) == IF Len(a) = 1 THEN a ELSE IF \A i \in DOMAIN a : a[i] THEN <<TRUE>> ELSE IF \E i \in DOMAIN a : a[i] THEN a ELSE <<FALSE>>
GlslAnd(a, b) == IF Len(a) = 1 THEN IF a[1] THEN b ELSE a ELSE IF Len(b) = 1 THEN IF b[1] THEN a ELSE b ELSE GlslFlat([i \in DOMAIN a |-> a[i] /\ b[i]])
GlslOr(a, b) == IF Len(a) = 1 THEN IF a[1] THEN a ELSE b ELSE IF Len(b) = 1 THEN IF b[1] THEN b ELSE a ELSE GlslFlat([i \in DOMAIN a |-> a[i] \/ b[i]])
GlslNot(a) == GlslEach(LAMBDA x : ~x, a)
GlslBut(a, b) == GlslAnd(a, GlslNot(b))
\* One lane where mask holds and another elsewhere.
GlslMerge(mask, a, b) ==
  IF Len(mask) = 1 THEN IF mask[1] THEN a ELSE b ELSE IF Len(a) = 1 /\ Len(b) = 1 THEN IF a = b THEN a ELSE LET one == a[1] other == b[1] IN [i \in DOMAIN mask |-> IF mask[i] THEN one ELSE other]
  ELSE [i \in DOMAIN mask |-> IF mask[i] THEN GlslOne(a, i) ELSE GlslOne(b, i)]
GlslMergeAll(mask, a, b) == IF GlslIsAll(mask, TRUE) THEN a ELSE [k \in DOMAIN a |-> GlslMerge(mask, a[k], b[k])] \o <<>>

\* The operators on one component.
GlslFloor(x) == MathFround(MathFloor(x))
GlslWrap(x) == NumFromInt(NumToInt32(x))
\* The quotient of two integers without its fraction. Division by zero gives zero.
GlslQuotient(x, y) == IF NumIsZero(y) THEN PosZero ELSE MathTrunc(NumDiv(x, y))
GlslRest(x, y) == IF NumIsZero(y) THEN PosZero ELSE NumRemainder(x, y)
GlslSmall(y) == NumFromInt(NumToInt32(NumBitwiseAND(y, NumFromInt(31))))
GlslArithmetic(op, of, a, b) ==
  LET isFloat == of = "float"
      isSigned == of = "int"
      Wrap(x) == IF isSigned THEN GlslWrap(x) ELSE NumToUint32(x)
  IN CASE op = "+" -> IF isFloat THEN GlslBoth(LAMBDA x, y : MathFround(NumAdd(x, y)), a, b) ELSE GlslBoth(LAMBDA x, y : Wrap(NumAdd(x, y)), a, b)
       [] op = "-" -> IF isFloat THEN GlslBoth(LAMBDA x, y : MathFround(NumSub(x, y)), a, b) ELSE GlslBoth(LAMBDA x, y : Wrap(NumSub(x, y)), a, b)
       [] op = "*" -> IF isFloat THEN GlslBoth(LAMBDA x, y : MathFround(NumMul(x, y)), a, b) ELSE GlslBoth(LAMBDA x, y : Wrap(MathImul(x, y)), a, b)
       [] op = "/" -> IF isFloat THEN GlslBoth(LAMBDA x, y : MathFround(NumDiv(x, y)), a, b) ELSE GlslBoth(LAMBDA x, y : Wrap(GlslQuotient(x, y)), a, b)
       [] op = "%" -> GlslBoth(LAMBDA x, y : Wrap(GlslRest(x, y)), a, b)
       [] op = "&" -> GlslBoth(LAMBDA x, y : Wrap(NumBitwiseAND(x, y)), a, b)
       [] op = "|" -> GlslBoth(LAMBDA x, y : Wrap(NumBitwiseOR(x, y)), a, b)
       [] op = "^" -> GlslBoth(LAMBDA x, y : Wrap(NumBitwiseXOR(x, y)), a, b)
       [] op = "<<" -> GlslBoth(LAMBDA x, y : Wrap(NumLeftShift(x, GlslSmall(y))), a, b)
       [] op = ">>" -> IF isSigned THEN GlslBoth(LAMBDA x, y : NumSignedRightShift(x, GlslSmall(y)), a, b) ELSE GlslBoth(LAMBDA x, y : NumUnsignedRightShift(x, GlslSmall(y)), a, b)
       [] op = "<" -> GlslFlat(GlslBoth(LAMBDA x, y : NumLess(x, y), a, b))
       [] op = ">" -> GlslFlat(GlslBoth(LAMBDA x, y : NumLess(y, x), a, b))
       [] op = "<=" -> GlslFlat(GlslBoth(LAMBDA x, y : NumLess(x, y) \/ NumEqual(x, y), a, b))
       [] op = ">=" -> GlslFlat(GlslBoth(LAMBDA x, y : NumLess(y, x) \/ NumEqual(x, y), a, b))
       [] op = "==" -> GlslFlat(IF of = "bool" THEN GlslBoth(LAMBDA x, y : x = y, a, b) ELSE GlslBoth(LAMBDA x, y : NumEqual(x, y), a, b))
       [] OTHER -> GlslNot(GlslArithmetic("==", of, a, b))
\* A component of one kind as another (§5.4.1).
GlslCast(from, to, a) ==
  CASE from = to -> a
    [] from = "bool" -> GlslEach(LAMBDA x : IF x THEN OneNum ELSE PosZero, a)
    [] to = "bool" -> GlslFlat(GlslEach(LAMBDA x : ~NumIsZero(x), a))
    [] to = "float" -> GlslEach(LAMBDA x : MathFround(x), a)
    [] to = "int" -> GlslEach(LAMBDA x : GlslWrap(MathTrunc(x)), a)
    [] OTHER -> GlslEach(LAMBDA x : NumToUint32(MathTrunc(x)), a)
GlslF(Apply(_), a) == GlslEach(LAMBDA x : MathFround(Apply(x)), a)
GlslSums(lanes) == WebFold(LAMBDA sum, one : GlslArithmetic("+", "float", sum, one), lanes[1], Tail(lanes))
GlslDot(a, b) == GlslSums([k \in DOMAIN a |-> GlslArithmetic("*", "float", a[k], b[k])] \o <<>>)
GlslRoot(a) == GlslF(LAMBDA x : IF x.neg /\ ~NumIsZero(x) THEN NaN ELSE MathSqrt(x), a)
GlslNum(text) == StrToNum(text)
GlslHalf == NumDiv(OneNum, NumFromInt(2))
GlslTwo == NumFromInt(2)
GlslRadian == NumDiv(StrToNum(N("3.141592653589793")), NumFromInt(180))
\* The functions of one number (§8.1 to §8.3).
GlslFunction(op, a) ==
  CASE op = "radians" -> GlslF(LAMBDA x : NumMul(x, GlslRadian), a)
    [] op = "degrees" -> GlslF(LAMBDA x : NumDiv(x, GlslRadian), a)
    [] op = "sin" -> GlslF(LAMBDA x : MathSin(x), a)
    [] op = "cos" -> GlslF(LAMBDA x : MathCos(x), a)
    [] op = "tan" -> GlslF(LAMBDA x : MathTan(x), a)
    [] op = "asin" -> GlslF(LAMBDA x : MathAsin(x), a)
    [] op = "acos" -> GlslF(LAMBDA x : MathAcos(x), a)
    [] op = "atan" -> GlslF(LAMBDA x : MathAtan(x), a)
    [] op = "sinh" -> GlslF(LAMBDA x : MathSinh(x), a)
    [] op = "cosh" -> GlslF(LAMBDA x : MathCosh(x), a)
    [] op = "tanh" -> GlslF(LAMBDA x : MathTanh(x), a)
    [] op = "asinh" -> GlslF(LAMBDA x : MathAsinh(x), a)
    [] op = "acosh" -> GlslF(LAMBDA x : MathAcosh(x), a)
    [] op = "atanh" -> GlslF(LAMBDA x : MathAtanh(x), a)
    [] op = "exp" -> GlslF(LAMBDA x : MathExp(x), a)
    [] op = "log" -> GlslF(LAMBDA x : MathLogarithm("log", x), a)
    [] op = "exp2" -> GlslF(LAMBDA x : NumExponentiate(GlslTwo, x), a)
    [] op = "log2" -> GlslF(LAMBDA x : MathLogarithm("log2", x), a)
    [] op = "sqrt" -> GlslRoot(a)
    [] op = "inversesqrt" -> GlslF(LAMBDA x : NumDiv(OneNum, IF x.neg /\ ~NumIsZero(x) THEN NaN ELSE MathSqrt(x)), a)
    [] op = "abs" -> GlslEach(LAMBDA x : NumAbs(x), a)
    [] op = "sign" -> GlslEach(LAMBDA x : MathSign(x), a)
    [] op = "floor" -> GlslEach(LAMBDA x : MathFloor(x), a)
    [] op = "ceil" -> GlslEach(LAMBDA x : MathCeil(x), a)
    [] op = "trunc" -> GlslEach(LAMBDA x : MathTrunc(x), a)
    [] op = "round" -> GlslEach(LAMBDA x : MathRound(x), a)
    [] op = "roundEven" -> GlslEach(LAMBDA x : LET near == MathRound(x) IN IF NumEqual(NumSub(near, x), GlslHalf) /\ ~NumIsZero(NumRemainder(near, GlslTwo)) THEN NumSub(near, OneNum) ELSE near, a)
    [] op = "fract" -> GlslF(LAMBDA x : NumSub(x, MathFloor(x)), a)
    [] op = "isnan" -> GlslFlat(GlslEach(LAMBDA x : NumIsNaN(x), a))
    [] op = "isinf" -> GlslFlat(GlslEach(LAMBDA x : x.k = "inf", a))
    [] op \in {"floatBitsToInt", "floatBitsToUint"} -> GlslEach(LAMBDA x : LET bits == GlslBitsOf("float32", x, "uint32") IN IF op = "floatBitsToInt" THEN GlslWrap(bits) ELSE bits, a)
    [] OTHER -> GlslEach(LAMBDA x : GlslBitsOf("uint32", NumToUint32(x), "float32"), a)
\* A number of one element type of typed arrays, read as another.
GlslBitsOf(from, x, to) == RawBytesToNumeric(to, NumericToRawBytes(from, Num(x), TRUE), TRUE).value
GlslMin(a, b) == GlslBoth(LAMBDA x, y : IF NumLess(y, x) THEN y ELSE x, a, b)
GlslMax(a, b) == GlslBoth(LAMBDA x, y : IF NumLess(x, y) THEN y ELSE x, a, b)
GlslPlus(a, b) == GlslArithmetic("+", "float", a, b)
GlslMinus(a, b) == GlslArithmetic("-", "float", a, b)
GlslTimes(a, b) == GlslArithmetic("*", "float", a, b)
GlslOver(a, b) == GlslArithmetic("/", "float", a, b)
GlslMixed(a, b, t) == GlslPlus(GlslTimes(a, GlslMinus(<<OneNum>>, t)), GlslTimes(b, t))
\* Matrices: the components of column i and row j, counted from 0.
GlslCell(type, i, j) == i * type.m + j + 1
GlslProduct(one, other, a, b) ==
  LET left == IF one.k = "vec" THEN GlslMat(one.n, 1) ELSE one
      right == IF other.k = "vec" THEN GlslMat(1, other.n) ELSE other
      Cell(i, j) == GlslDot([k \in 1..left.n |-> a[GlslCell(left, k - 1, j)]] \o <<>>, [k \in 1..left.n |-> b[GlslCell(right, i, k - 1)]] \o <<>>)
  IN [at \in 1..(right.n * left.m) |-> Cell((at - 1) \div left.m, (at - 1) % left.m)] \o <<>>
\* The determinant of the n rows and columns that are listed.
GlslDeterminant(type, a, columns, rows) ==
  IF Len(columns) = 1 THEN a[GlslCell(type, columns[1], rows[1])]
  ELSE LET Term(k) == GlslTimes(a[GlslCell(type, columns[k], rows[1])], GlslDeterminant(type, a, SubSeq(columns, 1, k - 1) \o SubSeq(columns, k + 1, Len(columns)), Tail(rows))) IN
       WebFold(LAMBDA sum, k : IF k % 2 = 1 THEN GlslPlus(sum, Term(k)) ELSE GlslMinus(sum, Term(k)), Term(1), [k \in 1..(Len(columns) - 1) |-> k + 1] \o <<>>)
GlslInverse(type, a) ==
  LET n == type.n
      all == GlslSpan(0, n)
      whole == GlslDeterminant(type, a, all, all)
      Without(k) == SelectSeq(all, LAMBDA x : x # k)
      Cell(i, j) == LET minor == IF n = 1 THEN <<OneNum>> ELSE GlslDeterminant(type, a, Without(j), Without(i)) IN GlslOver(IF (i + j) % 2 = 1 THEN GlslEach(LAMBDA x : NumNeg(x), minor) ELSE minor, whole)
  IN [at \in 1..(n * n) |-> Cell((at - 1) \div n, (at - 1) % n)] \o <<>>
\* Derivatives: the difference in the square of two by two.
GlslSlope(m, a, isAcross) ==
  IF Len(a) = 1 \/ ~m.isQuad THEN <<PosZero>>
  ELSE [i \in DOMAIN a |-> LET at == (i - 1) % 4 first == i - at IN IF isAcross THEN MathFround(NumSub(a[first + (at \div 2) * 2 + 1], a[first + (at \div 2) * 2])) ELSE MathFround(NumSub(a[first + (at % 2) + 2], a[first + (at % 2)]))]
GlslPack(a, of, scale) ==
  LET Half(x) == LET cut == MathMin2(MathMax2(x, IF of = "int16" THEN NumNeg(OneNum) ELSE PosZero), OneNum) IN NumericToRawBytes(of, Num(IF of = "float16" THEN x ELSE MathRound(NumMul(cut, scale))), TRUE) IN
  GlslBoth(LAMBDA x, y : RawBytesToNumeric("uint32", Half(x) \o Half(y), TRUE).value, a[1], a[2])
GlslUnpack(a, of, scale) ==
  LET Part(x, at) == LET bytes == NumericToRawBytes("uint32", Num(x), TRUE) n == RawBytesToNumeric(of, SubSeq(bytes, at, at + 1), TRUE).value IN IF of = "float16" THEN n ELSE MathFround(MathMax2(NumNeg(OneNum), NumDiv(n, scale))) IN
  <<GlslEach(LAMBDA x : Part(x, 1), a[1]), GlslEach(LAMBDA x : Part(x, 3), a[1])>>
\* A built-in function on the components of its arguments.
GlslBuiltin(m, node, args) ==
  LET op == node.op
      one == args[1]
      other == args[IntegerMin(2, Len(args))]
      last == args[Len(args)]
      type == node.args[1].type
      of == IF type.k \in {"vec", "mat"} THEN type.of ELSE "float"
      size == GlslSize(node.type)
      Map(Apply(_)) == [k \in 1..size |-> Apply(k)] \o <<>>
      At(list, k) == list[IF Len(list) = 1 THEN 1 ELSE k]
      length == GlslRoot(GlslDot(one, one))
      bias == <<OneNum>>
      short == NumFromInt(32767)
      long == NumFromInt(65535)
      \* faceforward, reflect and refract (§8.4).
      dot == GlslDot(other, one)
      eta == last[1]
      rest == GlslMinus(bias, GlslTimes(GlslTimes(eta, eta), GlslMinus(bias, GlslTimes(dot, dot))))
      bent == GlslEach(LAMBDA x : NumLess(x, PosZero), rest)
      along == GlslPlus(GlslTimes(eta, dot), GlslRoot(GlslMax(rest, <<PosZero>>)))
      Smooth(k) == LET t == GlslMin(GlslMax(GlslOver(GlslMinus(last[k], At(one, k)), GlslMinus(At(other, k), At(one, k))), <<PosZero>>), bias) IN GlslTimes(GlslTimes(t, t), GlslMinus(<<NumFromInt(3)>>, GlslTimes(<<GlslTwo>>, t)))
      Crossed(i, j) == GlslMinus(GlslTimes(one[i], other[j]), GlslTimes(other[i], one[j]))
  IN CASE op \in {"atan"} /\ Len(args) = 2 -> Map(LAMBDA k : GlslBoth(LAMBDA x, y : MathFround(MathAtan2(x, y)), one[k], other[k]))
       [] op = "pow" -> Map(LAMBDA k : GlslBoth(LAMBDA x, y : MathFround(NumExponentiate(x, y)), one[k], other[k]))
       [] op = "mod" -> Map(LAMBDA k : GlslMinus(one[k], GlslTimes(At(other, k), GlslEach(LAMBDA x : MathFloor(x), GlslOver(one[k], At(other, k))))))
       [] op = "min" -> Map(LAMBDA k : GlslMin(one[k], At(other, k)))
       [] op = "max" -> Map(LAMBDA k : GlslMax(one[k], At(other, k)))
       [] op = "clamp" -> Map(LAMBDA k : GlslMin(GlslMax(one[k], At(other, k)), At(last, k)))
       [] op = "mix" -> IF node.args[3].type.of = "bool" THEN Map(LAMBDA k : GlslMerge(last[k], other[k], one[k])) ELSE Map(LAMBDA k : GlslMixed(one[k], other[k], At(last, k)))
       [] op = "step" -> Map(LAMBDA k : GlslBoth(LAMBDA x, y : IF NumLess(y, x) THEN PosZero ELSE OneNum, At(one, k), other[k]))
       [] op = "smoothstep" -> Map(Smooth)
       [] op = "length" -> <<length>>
       [] op = "distance" -> LET apart == [k \in DOMAIN one |-> GlslMinus(one[k], other[k])] \o <<>> IN <<GlslRoot(GlslDot(apart, apart))>>
       [] op = "dot" -> <<GlslDot(one, other)>>
       [] op = "cross" -> <<Crossed(2, 3), Crossed(3, 1), Crossed(1, 2)>>
       [] op = "normalize" -> Map(LAMBDA k : GlslOver(one[k], length))
       [] op = "faceforward" -> LET isFacing == GlslEach(LAMBDA x : NumLess(x, PosZero), GlslDot(last, other)) IN Map(LAMBDA k : GlslMerge(isFacing, one[k], GlslEach(LAMBDA x : NumNeg(x), one[k])))
       [] op = "reflect" -> Map(LAMBDA k : GlslMinus(one[k], GlslTimes(GlslTimes(<<GlslTwo>>, dot), other[k])))
       [] op = "refract" -> Map(LAMBDA k : GlslMerge(bent, <<PosZero>>, GlslMinus(GlslTimes(eta, one[k]), GlslTimes(along, other[k]))))
       [] op = "matrixCompMult" -> Map(LAMBDA k : GlslTimes(one[k], other[k]))
       [] op \in {"<", "<=", ">", ">=", "==", "!="} -> Map(LAMBDA k : GlslArithmetic(op, of, one[k], other[k]))
       [] op = "any" -> <<WebFold(GlslOr, <<FALSE>>, one)>>
       [] op = "all" -> <<WebFold(GlslAnd, <<TRUE>>, one)>>
       [] op = "not" -> Map(LAMBDA k : GlslNot(one[k]))
       [] op = "dFdx" -> Map(LAMBDA k : GlslSlope(m, one[k], TRUE))
       [] op = "dFdy" -> Map(LAMBDA k : GlslSlope(m, one[k], FALSE))
       [] op = "fwidth" -> Map(LAMBDA k : GlslPlus(GlslEach(LAMBDA x : NumAbs(x), GlslSlope(m, one[k], TRUE)), GlslEach(LAMBDA x : NumAbs(x), GlslSlope(m, one[k], FALSE))))
       [] op = "packSnorm2x16" -> <<GlslPack(one, "int16", short)>>
       [] op = "packUnorm2x16" -> <<GlslPack(one, "uint16", long)>>
       [] op = "packHalf2x16" -> <<GlslPack(one, "float16", OneNum)>>
       [] op = "unpackSnorm2x16" -> GlslUnpack(one, "int16", short)
       [] op = "unpackUnorm2x16" -> GlslUnpack(one, "uint16", long)
       [] op = "unpackHalf2x16" -> GlslUnpack(one, "float16", OneNum)
       [] op = "outerProduct" -> Map(LAMBDA k : GlslTimes(one[((k - 1) % Len(one)) + 1], other[((k - 1) \div Len(one)) + 1]))
       [] op = "transpose" -> Map(LAMBDA k : one[GlslCell(type, (k - 1) % type.n, (k - 1) \div type.n)])
       [] op = "determinant" -> <<GlslDeterminant(type, one, GlslSpan(0, type.n), GlslSpan(0, type.n))>>
       [] op = "inverse" -> GlslInverse(type, one)
       [] type.k = "sampler" -> GlslLook(m, node, args)
       [] OTHER -> Map(LAMBDA k : GlslFunction(op, one[k]))

\* Expressions: the machine after one and the value, as [m, v].
GlslGave(m, v) == [m |-> m, v |-> v]
\* How far indices move a place: a lane of integers of TLA+.
GlslSteps(m, steps, sum) ==
  LET step == steps[1]
      n == GlslEval(m, step.n)
      most == step.count - 1
      stride == step.stride
      Near(x) == LET i == IF x.k = "int" THEN x.i ELSE most + 1 IN stride * (IF i < 0 THEN 0 ELSE IF i > most THEN most ELSE i)
  IN IF steps = <<>> THEN GlslGave(m, sum) ELSE GlslSteps(n.m, Tail(steps), GlslBoth(LAMBDA x, y : x + Near(y), sum, n.v[1]))
\* The components at some places of a list of lanes, where off is how far each of the lane is from them.
GlslFetch(lanes, picks, off) ==
  IF Len(off) = 1 THEN LET by == off[1] IN [k \in DOMAIN picks |-> lanes[picks[k] + by]] \o <<>> ELSE [k \in DOMAIN picks |-> LET at == picks[k] IN [i \in DOMAIN off |-> GlslOne(lanes[at + off[i]], i)]] \o <<>>
\* Puts components at the places that are on. A moving index writes each address where it is the one that is meant.
GlslPut(m, picks, off, v) ==
  LET on == m.on
      by == off[1]
      moves == {off[i] : i \in DOMAIN off}
      Write(mem, k) == [mem EXCEPT ![picks[k] + by] = GlslMerge(on, v[k], @)]
      WriteAt(mem, k, move) == LET mask == GlslAnd(on, [i \in DOMAIN off |-> off[i] = move]) IN [mem EXCEPT ![picks[k] + move] = GlslMerge(mask, v[k], @)]
  IN IF GlslIsAll(on, FALSE) THEN m ELSE IF Len(off) = 1 THEN [m EXCEPT !.mem = WebFold(Write, @, GlslSpan(1, Len(picks)))]
     ELSE [m EXCEPT !.mem = WebFold(LAMBDA held, move : WebFold(LAMBDA mem, k : WriteAt(mem, k, move), held, GlslSpan(1, Len(picks))), @, SetToSeqFrom(moves, <<>>))]
GlslEvalAll(m, nodes, list) == IF nodes = <<>> THEN GlslGave(m, list) ELSE LET one == GlslEval(m, nodes[1]) IN GlslEvalAll(one.m, Tail(nodes), Append(list, one.v))
\* The right side of an operator for the lanes that need it.
GlslOnly(m, mask, node) == LET one == GlslEval([m EXCEPT !.on = GlslAnd(m.on, mask)], node) IN GlslGave([one.m EXCEPT !.on = m.on], one.v)
GlslKindsOf(type) == IF type.k \in {"vec", "mat"} THEN Repeat(type.of, GlslSize(type)) \o <<>> ELSE GlslParts(type)
GlslOperated(node, a, b) ==
  LET size == GlslSize(node.type)
      of == node.a.type.of
      op == node.op
  IN [k \in 1..size |-> GlslArithmetic(op, of, a[IF Len(a) = 1 THEN 1 ELSE k], b[IF Len(b) = 1 THEN 1 ELSE k])] \o <<>>
GlslIsSame(node, a, b) == LET kinds == GlslKindsOf(node.a.type) IN WebFold(LAMBDA held, k : GlslAnd(held, GlslArithmetic("==", kinds[k], a[k], b[k])), <<TRUE>>, GlslSpan(1, Len(kinds)))
GlslNegated(op, of, a) ==
  CASE op = "!" -> GlslNot(a) [] op = "~" -> GlslEach(LAMBDA x : IF of = "int" THEN NumBitwiseNOT(x) ELSE NumToUint32(NumBitwiseNOT(x)), a) [] of = "float" -> GlslEach(LAMBDA x : NumNeg(x), a) [] OTHER -> GlslArithmetic("-", of, <<PosZero>>, a)
GlslOnes(type) == GlslConst(type, Repeat(<<OneNum>>, GlslSize(type)) \o <<>>)
GlslEval(m, node) ==
  CASE node.k = "const" -> GlslGave(m, node.v)
    [] node.k = "load" ->
         LET place == node.place
             off == GlslSteps(m, place.steps, <<0>>)
             lanes == IF place.space = "mem" THEN off.m.mem ELSE m.uni
         IN IF place.steps = <<>> THEN LET picks == place.picks own == IF place.space = "mem" THEN m.mem ELSE m.uni IN GlslGave(m, [k \in DOMAIN picks |-> own[picks[k]]] \o <<>>) ELSE GlslGave(off.m, GlslFetch(lanes, place.picks, off.v))
    [] node.k = "two" ->
         LET a == GlslEval(m, node.a) b == GlslEval(a.m, node.b) IN GlslGave(b.m, GlslOperated(node, a.v, b.v))
    [] node.k = "one" -> LET a == GlslEval(m, node.a) of == node.type.of op == node.op IN GlslGave(a.m, [k \in DOMAIN a.v |-> GlslNegated(op, of, a.v[k])] \o <<>>)
    [] node.k = "pick" -> LET a == GlslEval(m, node.a) picks == node.picks IN GlslGave(a.m, [k \in DOMAIN picks |-> a.v[picks[k] + 1]] \o <<>>)
    [] node.k = "at" -> LET a == GlslEval(m, node.a) off == GlslSteps(a.m, <<node.step>>, <<0>>) IN GlslGave(off.m, GlslFetch(a.v, GlslSpan(1, GlslSize(node.type)), off.v))
    [] node.k = "product" -> LET a == GlslEval(m, node.a) b == GlslEval(a.m, node.b) IN GlslGave(b.m, GlslProduct(node.a.type, node.b.type, a.v, b.v))
    [] node.k = "cons" ->
         LET given == GlslEvalAll(m, node.args, <<>>)
             lanes == FoldLeftSeq(given.v)
             kinds == ConcatMap(node.args, LAMBDA one : GlslKindsOf(one.type))
             wanted == GlslKindsOf(node.type)
             picks == node.picks
             One(k) == IF picks[k] = -1 THEN <<PosZero>> ELSE IF picks[k] = -2 THEN <<OneNum>> ELSE GlslCast(kinds[picks[k] + 1], wanted[k], lanes[picks[k] + 1])
         IN GlslGave(given.m, [k \in DOMAIN picks |-> One(k)] \o <<>>)
    [] node.k = "builtin" ->
         LET given == GlslEvalAll(m, node.args, <<>>)
             \* modf gives the whole part to its second argument.
             whole == [k \in DOMAIN given.v[1] |-> GlslFunction("trunc", given.v[1][k])] \o <<>>
             place == node.args[2].place
             off == GlslSteps(given.m, place.steps, <<0>>)
         IN IF node.op = "modf" THEN GlslGave(GlslPut(off.m, place.picks, off.v, whole), [k \in DOMAIN whole |-> GlslMinus(given.v[1][k], whole[k])] \o <<>>) ELSE GlslGave(given.m, GlslBuiltin(given.m, node, given.v))
    [] node.k = "assign" ->
         LET value == GlslEval(m, node.value)
             place == node.a.place
             off == GlslSteps(value.m, place.steps, <<0>>)
             old == GlslFetch(off.m.mem, place.picks, off.v)
             sum == node.sum
             new == IF sum = Absent THEN value.v ELSE IF sum.k = "product" THEN GlslProduct(sum.a.type, sum.b.type, old, value.v) ELSE GlslOperated(sum, old, value.v)
         IN GlslGave(GlslPut(off.m, place.picks, off.v, new), new)
    [] node.k = "step" ->
         LET place == node.a.place
             off == GlslSteps(m, place.steps, <<0>>)
             old == GlslFetch(off.m.mem, place.picks, off.v)
             by == IF node.op = "++" THEN "+" ELSE "-"
             of == node.type.of
             new == [k \in DOMAIN old |-> GlslArithmetic(by, of, old[k], <<OneNum>>)] \o <<>>
         IN GlslGave(GlslPut(off.m, place.picks, off.v, new), IF node.isPost THEN old ELSE new)
    [] node.k = "same" -> LET a == GlslEval(m, node.a) b == GlslEval(a.m, node.b) is == GlslIsSame(node, a.v, b.v) IN GlslGave(b.m, <<IF node.op = "==" THEN is ELSE GlslNot(is)>>)
    [] node.k = "and" -> LET a == GlslEval(m, node.a) b == GlslOnly(a.m, a.v[1], node.b) IN IF GlslIsAll(a.v[1], FALSE) THEN a ELSE GlslGave(b.m, <<GlslAnd(a.v[1], b.v[1])>>)
    [] node.k = "or" -> LET a == GlslEval(m, node.a) b == GlslOnly(a.m, GlslNot(a.v[1]), node.b) IN IF GlslIsAll(a.v[1], TRUE) THEN a ELSE GlslGave(b.m, <<GlslOr(a.v[1], b.v[1])>>)
    [] node.k = "xor" -> LET a == GlslEval(m, node.a) b == GlslEval(a.m, node.b) IN GlslGave(b.m, <<GlslFlat(GlslBoth(LAMBDA x, y : x # y, a.v[1], b.v[1]))>>)
    [] node.k = "choice" ->
         LET test == GlslEval(m, node.test)
             mask == test.v[1]
             a == GlslOnly(test.m, mask, node.a)
             b == GlslOnly(a.m, GlslNot(mask), node.b)
         IN IF GlslIsAll(mask, TRUE) THEN GlslEval(test.m, node.a) ELSE IF GlslIsAll(mask, FALSE) THEN GlslEval(test.m, node.b) ELSE GlslGave(b.m, [k \in DOMAIN a.v |-> GlslMerge(mask, a.v[k], b.v[k])] \o <<>>)
    [] node.k = "comma" -> GlslEval(GlslEval(m, node.a).m, node.b)
    [] OTHER -> GlslCalled(m, node)
\* A call of a function of the shader (§6.1.1). The places of out parameters are found before the call and written after it.
GlslCalled(m, node) ==
  LET func == m.funcs[node.id]
      params == func.params
      Given(held, k) ==
        LET arg == node.args[k]
            way == params[k].way
            off == GlslSteps(held.m, arg.place.steps, <<0>>)
            value == GlslEval(held.m, arg)
        IN IF way = "in" THEN [m |-> value.m, v |-> Append(held.v, [v |-> value.v, off |-> Absent])]
           ELSE [m |-> off.m, v |-> Append(held.v, [v |-> IF way = "inout" THEN GlslFetch(off.m.mem, arg.place.picks, off.v) ELSE GlslZero(params[k].type).v, off |-> off.v])]
      given == WebFold(Given, GlslGave(m, <<>>), GlslSpan(1, Len(params)))
      begun == WebFold(LAMBDA held, k : GlslPut(held, params[k].picks, <<0>>, given.v[k].v), given.m, GlslSpan(1, Len(params)))
      ran == GlslExec([begun EXCEPT !.result = IF func.type.k = "void" THEN <<>> ELSE GlslZero(func.type).v], func.body)
      after == [ran EXCEPT !.on = GlslBut(m.on, ran.dead), !.result = m.result]
      Back(held, k) == IF params[k].way = "in" THEN held ELSE GlslPut(held, node.args[k].place.picks, given.v[k].off, GlslFetch(held.mem, params[k].picks, <<0>>))
  IN IF GlslIsAll(m.on, FALSE) THEN GlslGave(m, GlslZero(func.type).v) ELSE GlslGave(WebFold(Back, after, GlslSpan(1, Len(params))), ran.result)

\* Statements: the machine after one.
GlslExecAll(m, list, i) == IF i > Len(list) THEN m ELSE IF GlslIsAll(m.on, FALSE) THEN m ELSE GlslExecAll(GlslExec(m, list[i]), list, i + 1)
GlslExecIf(m, body) == IF GlslIsAll(m.on, FALSE) THEN m ELSE GlslExec(m, body)
GlslExec(m, one) ==
  CASE one.k = "block" -> GlslExecAll(m, one.list, 1)
    [] one.k = "store" -> LET value == GlslEval(m, one.value) IN GlslPut(value.m, one.at, <<0>>, value.v)
    [] one.k = "expr" -> GlslEval(m, one.value).m
    [] one.k = "if" ->
         LET test == GlslEval(m, one.test)
             mask == test.v[1]
             a == GlslExecIf([test.m EXCEPT !.on = GlslAnd(@, mask)], one.a)
             b == GlslExecIf([a EXCEPT !.on = GlslBut(test.m.on, mask)], one.b)
         IN IF Len(mask) = 1 THEN GlslExec(test.m, IF mask[1] THEN one.a ELSE one.b) ELSE [b EXCEPT !.on = GlslOr(a.on, @)]
    [] one.k = "loop" ->
         LET ran == GlslLoop([m EXCEPT !.left = <<FALSE>>, !.again = <<FALSE>>], one, one.isLate) IN [ran EXCEPT !.on = ran.left, !.left = m.left, !.again = m.again]
    [] one.k = "switch" ->
         LET value == GlslEval(m, one.value)
             lane == value.v[1]
             starts == one.starts
             others == SelectSeq(starts, LAMBDA start : start[1] = Absent)
             last == Len(one.list) + 1
             rest == IF others = <<>> THEN last ELSE others[1][2]
             Start(x) == LET found == {k \in DOMAIN starts : IF starts[k][1] = Absent THEN FALSE ELSE NumEqual(starts[k][1], x)} IN IF found = {} THEN rest ELSE starts[CHOOSE k \in found : TRUE][2]
             from == GlslEach(LAMBDA x : Start(x), lane)
             Next(held, k) == GlslExecIf([held EXCEPT !.on = GlslOr(@, GlslAnd(value.m.on, GlslFlat(GlslEach(LAMBDA x : x = k, from))))], one.list[k])
             ran == WebFold(Next, [value.m EXCEPT !.on = <<FALSE>>, !.left = <<FALSE>>], GlslSpan(1, Len(one.list)))
             outside == GlslAnd(value.m.on, GlslFlat(GlslEach(LAMBDA x : x = last, from)))
         IN [ran EXCEPT !.on = GlslOr(GlslOr(ran.on, ran.left), outside), !.left = m.left]
    [] one.k = "break" -> [m EXCEPT !.left = GlslOr(@, m.on), !.on = <<FALSE>>]
    [] one.k = "continue" -> [m EXCEPT !.again = GlslOr(@, m.on), !.on = <<FALSE>>]
    [] one.k = "discard" -> [m EXCEPT !.dead = GlslOr(@, m.on), !.on = <<FALSE>>]
    [] OTHER -> LET value == GlslEval(m, one.value) IN IF one.value = Absent THEN [m EXCEPT !.on = <<FALSE>>] ELSE [value.m EXCEPT !.result = GlslMergeAll(value.m.on, value.v, @), !.on = <<FALSE>>]
\* The turns of a loop. Those whose condition fails go to left, as the ones that break do. isFirst is for a loop that tests late.
GlslLoop(m, one, isFirst) ==
  LET begun == GlslExecAll(m, one.before, 1)
      test == GlslEval(begun, one.test)
      kept == IF isFirst THEN m ELSE [test.m EXCEPT !.on = GlslAnd(@, test.v[1]), !.left = GlslOr(@, GlslBut(test.m.on, test.v[1]))]
      ran == GlslExecIf(kept, one.body)
      joined == [ran EXCEPT !.on = GlslOr(@, ran.again), !.again = <<FALSE>>]
      next == GlslEval(joined, one.next).m
  IN IF GlslIsAll(m.on, FALSE) THEN m ELSE IF GlslIsAll(kept.on, FALSE) THEN kept ELSE GlslLoop(next, one, FALSE)
\* Runs a whole shader: its globals and main.
GlslMain(m, shader) ==
  LET begun == GlslExecAll(m, shader.inits, 1) IN GlslExecIf([begun EXCEPT !.left = <<FALSE>>], shader.funcs[shader.main].body)
