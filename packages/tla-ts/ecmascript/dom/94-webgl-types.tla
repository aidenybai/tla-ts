\* The types and the expressions of shaders (GLSL ES 1.00 and 3.00 §4, §5 and §8). A type is [k "vec", of, n], where a scalar has one component, [k "mat", of, n, m] with n
\* columns of m, [k "array", item, n], [k "struct", name, fields], a list of [name, type], [k "sampler", of, dim, isShadow], [k "void"], or [k "none"] after a mistake.
\* A value is the flat list of its components, a matrix by columns, and a component a lane: the values of a number, or a BOOLEAN, for all the vertices or fragments that
\* the shader runs for at once, or one value that they share. A sampler's component is the number of its unit.
\* A checked expression is a node [k, type, ...], where k is
\*   const, with the value v, and load, with a place [space, picks, steps], name and canWrite: the addresses of its components in mem or uni, and the indices
\*   [n, stride, count] that move them
\*   pick, components picks of a, and at, the index step into a
\*   one, two, for the operators op on the components of a, or of a and b, and product for the one of matrices, same for == and !=, and, or and xor
\*   choice, comma, assign, with the node of an operator in sum or Absent, step for ++ and --, cons for a constructor, call for a function of the shader, and
\*   builtin for one of the language, named by op.
GlslVoid == [k |-> "void"]
GlslNone == [k |-> "none"]
GlslVec(of, n) == [k |-> "vec", of |-> of, n |-> n]
GlslMat(n, m) == [k |-> "mat", of |-> "float", n |-> n, m |-> m]
GlslSampler(of, dim, isShadow) == [k |-> "sampler", of |-> of, dim |-> dim, isShadow |-> isShadow]
GlslArray(item, n) == [k |-> "array", item |-> item, n |-> n]
GlslFloat == GlslVec("float", 1)
GlslInt == GlslVec("int", 1)
GlslBool == GlslVec("bool", 1)
GlslSize(type) ==
  CASE type.k = "vec" -> type.n
    [] type.k = "mat" -> type.n * type.m
    [] type.k = "array" -> type.n * GlslSize(type.item)
    [] type.k = "struct" -> WebFold(LAMBDA sum, field : sum + GlslSize(field.type), 0, type.fields)
    [] type.k = "sampler" -> 1
    [] OTHER -> 0
\* What the components of a type are, in order.
GlslParts(type) ==
  CASE type.k \in {"vec", "mat"} -> Repeat(type.of, GlslSize(type)) \o <<>>
    [] type.k = "array" -> LET item == GlslParts(type.item) IN FoldLeftSeq(Repeat(item, type.n) \o <<>>)
    [] type.k = "struct" -> ConcatMap(type.fields, LAMBDA field : GlslParts(field.type))
    [] type.k = "sampler" -> <<"int">>
    [] OTHER -> <<>>
\* Whether a type or a part of it is of a kind.
GlslHolds(type, kind) == type.k = kind \/ (type.k = "array" /\ GlslHolds(type.item, kind)) \/ (type.k = "struct" /\ \E k \in DOMAIN type.fields : GlslHolds(type.fields[k].type, kind))
GlslHasSampler(type) == GlslHolds(type, "sampler")
GlslHasArray(type) == GlslHolds(type, "array")
GlslIsScalar(type, of) == type.k = "vec" /\ type.of = of /\ type.n = 1
GlslIsNumber(type) == type.k = "mat" \/ (type.k = "vec" /\ type.of # "bool")
GlslOldTypes ==
  (N("void") :> GlslVoid) @@ (N("float") :> GlslFloat) @@ (N("int") :> GlslInt) @@ (N("bool") :> GlslBool) @@ (N("vec2") :> GlslVec("float", 2)) @@ (N("vec3") :> GlslVec("float", 3)) @@ (N("vec4") :> GlslVec("float", 4))
  @@ (N("ivec2") :> GlslVec("int", 2)) @@ (N("ivec3") :> GlslVec("int", 3)) @@ (N("ivec4") :> GlslVec("int", 4)) @@ (N("bvec2") :> GlslVec("bool", 2)) @@ (N("bvec3") :> GlslVec("bool", 3)) @@ (N("bvec4") :> GlslVec("bool", 4))
  @@ (N("mat2") :> GlslMat(2, 2)) @@ (N("mat3") :> GlslMat(3, 3)) @@ (N("mat4") :> GlslMat(4, 4)) @@ (N("sampler2D") :> GlslSampler("float", "2d", FALSE)) @@ (N("samplerCube") :> GlslSampler("float", "cube", FALSE))
GlslNewTypes ==
  GlslOldTypes @@ (N("uint") :> GlslVec("uint", 1)) @@ (N("uvec2") :> GlslVec("uint", 2)) @@ (N("uvec3") :> GlslVec("uint", 3)) @@ (N("uvec4") :> GlslVec("uint", 4)) @@ (N("mat2x2") :> GlslMat(2, 2)) @@ (N("mat2x3") :> GlslMat(2, 3))
  @@ (N("mat2x4") :> GlslMat(2, 4)) @@ (N("mat3x2") :> GlslMat(3, 2)) @@ (N("mat3x3") :> GlslMat(3, 3)) @@ (N("mat3x4") :> GlslMat(3, 4)) @@ (N("mat4x2") :> GlslMat(4, 2)) @@ (N("mat4x3") :> GlslMat(4, 3)) @@ (N("mat4x4") :> GlslMat(4, 4))
  @@ (N("sampler3D") :> GlslSampler("float", "3d", FALSE)) @@ (N("sampler2DArray") :> GlslSampler("float", "array", FALSE)) @@ (N("sampler2DShadow") :> GlslSampler("float", "2d", TRUE)) @@ (N("samplerCubeShadow") :> GlslSampler("float", "cube", TRUE))
  @@ (N("sampler2DArrayShadow") :> GlslSampler("float", "array", TRUE)) @@ (N("isampler2D") :> GlslSampler("int", "2d", FALSE)) @@ (N("isampler3D") :> GlslSampler("int", "3d", FALSE)) @@ (N("isamplerCube") :> GlslSampler("int", "cube", FALSE))
  @@ (N("isampler2DArray") :> GlslSampler("int", "array", FALSE)) @@ (N("usampler2D") :> GlslSampler("uint", "2d", FALSE)) @@ (N("usampler3D") :> GlslSampler("uint", "3d", FALSE)) @@ (N("usamplerCube") :> GlslSampler("uint", "cube", FALSE))
  @@ (N("usampler2DArray") :> GlslSampler("uint", "array", FALSE))
GlslTypesOf(version) == IF version = 300 THEN GlslNewTypes ELSE GlslOldTypes
GlslTypeText(type) ==
  CASE type.k = "struct" -> type.name
    [] type.k = "array" -> GlslTypeText(type.item) \o N("[") \o NumToString(NumFromInt(type.n)) \o N("]")
    [] type.k = "none" -> N("an unknown type")
    [] OTHER -> CHOOSE units \in DOMAIN GlslNewTypes : GlslNewTypes[units] = type
\* The constants of WebGL for a type, as getActiveUniform gives them.
GlslGlTypes ==
  (N("float") :> GLenum.FLOAT) @@ (N("vec2") :> GLenum.FLOAT_VEC2) @@ (N("vec3") :> GLenum.FLOAT_VEC3) @@ (N("vec4") :> GLenum.FLOAT_VEC4) @@ (N("int") :> GLenum.INT) @@ (N("ivec2") :> GLenum.INT_VEC2) @@ (N("ivec3") :> GLenum.INT_VEC3)
  @@ (N("ivec4") :> GLenum.INT_VEC4) @@ (N("bool") :> GLenum.BOOL) @@ (N("bvec2") :> GLenum.BOOL_VEC2) @@ (N("bvec3") :> GLenum.BOOL_VEC3) @@ (N("bvec4") :> GLenum.BOOL_VEC4) @@ (N("mat2") :> GLenum.FLOAT_MAT2) @@ (N("mat3") :> GLenum.FLOAT_MAT3)
  @@ (N("mat4") :> GLenum.FLOAT_MAT4) @@ (N("sampler2D") :> GLenum.SAMPLER_2D) @@ (N("samplerCube") :> GLenum.SAMPLER_CUBE) @@ (N("uint") :> GLenum.UNSIGNED_INT) @@ (N("uvec2") :> GLenum.UNSIGNED_INT_VEC2) @@ (N("uvec3") :> GLenum.UNSIGNED_INT_VEC3)
  @@ (N("uvec4") :> GLenum.UNSIGNED_INT_VEC4) @@ (N("mat2x3") :> GLenum.FLOAT_MAT2x3) @@ (N("mat2x4") :> GLenum.FLOAT_MAT2x4) @@ (N("mat3x2") :> GLenum.FLOAT_MAT3x2) @@ (N("mat3x4") :> GLenum.FLOAT_MAT3x4) @@ (N("mat4x2") :> GLenum.FLOAT_MAT4x2)
  @@ (N("mat4x3") :> GLenum.FLOAT_MAT4x3) @@ (N("sampler3D") :> GLenum.SAMPLER_3D) @@ (N("sampler2DArray") :> GLenum.SAMPLER_2D_ARRAY) @@ (N("sampler2DShadow") :> GLenum.SAMPLER_2D_SHADOW) @@ (N("samplerCubeShadow") :> GLenum.SAMPLER_CUBE_SHADOW)
  @@ (N("sampler2DArrayShadow") :> GLenum.SAMPLER_2D_ARRAY_SHADOW) @@ (N("isampler2D") :> GLenum.INT_SAMPLER_2D) @@ (N("isampler3D") :> GLenum.INT_SAMPLER_3D) @@ (N("isamplerCube") :> GLenum.INT_SAMPLER_CUBE) @@ (N("isampler2DArray") :> GLenum.INT_SAMPLER_2D_ARRAY)
  @@ (N("usampler2D") :> GLenum.UNSIGNED_INT_SAMPLER_2D) @@ (N("usampler3D") :> GLenum.UNSIGNED_INT_SAMPLER_3D) @@ (N("usamplerCube") :> GLenum.UNSIGNED_INT_SAMPLER_CUBE) @@ (N("usampler2DArray") :> GLenum.UNSIGNED_INT_SAMPLER_2D_ARRAY)
GlslGlType(type) == GlslGlTypes[CHOOSE units \in DOMAIN GlslGlTypes : GlslNewTypes[units] = type]

\* Making expressions. The state p of the parser, as in 94-webgl-grammar.tla, comes back with a node as [p, v]. A mistake is kept in p, which goes to its end.
GlslBad(p, line, text) == [p EXCEPT !.error = IF @ = Absent THEN [line |-> line, text |-> text] ELSE @, !.i = Len(p.ts) + 1]
GlslBroken == [k |-> "const", type |-> GlslNone, v |-> <<>>]
GlslWrong(p, line, text) == [p |-> GlslBad(p, line, text), v |-> GlslBroken]
GlslMade(p, node) == [p |-> p, v |-> node]
GlslIsConst(node) == node.k = "const"
GlslConst(type, v) == [k |-> "const", type |-> type, v |-> v]
\* A node whose operands are parts, and its value where they are constant.
GlslFolded(p, node, parts) == IF \A k \in DOMAIN parts : GlslIsConst(parts[k]) THEN GlslMade(p, GlslConst(node.type, GlslEval(GlslIdle, node).v)) ELSE GlslMade(p, node)
\* Some components of a node.
GlslPicked(node, picks, type) ==
  CASE node.k = "const" -> GlslConst(type, [i \in DOMAIN picks |-> node.v[picks[i] + 1]] \o <<>>)
    [] node.k = "load" -> [node EXCEPT !.type = type, !.place.picks = [i \in DOMAIN picks |-> @[picks[i] + 1]] \o <<>>]
    [] OTHER -> [k |-> "pick", type |-> type, a |-> node, picks |-> picks]
GlslSpan(from, count) == [i \in 1..count |-> from + i - 1] \o <<>>
\* What an index into a type gives, or Absent.
GlslItem(type) ==
  CASE type.k = "array" -> type.item
    [] type.k = "mat" -> GlslVec(type.of, type.m)
    [] type.k = "vec" -> IF type.n > 1 THEN GlslVec(type.of, 1) ELSE Absent
    [] OTHER -> Absent
\* Whether an index is one of those that GLSL ES 1.00 lets every shader use (Appendix A §5): made of constants and the indices of loops.
GlslIsIndex(p, node) ==
  CASE node.k = "const" -> TRUE
    [] node.k = "load" -> node.place.space = "mem" /\ Range(node.place.picks) \subseteq p.indices
    [] node.k = "one" -> GlslIsIndex(p, node.a)
    [] node.k = "two" -> GlslIsIndex(p, node.a) /\ GlslIsIndex(p, node.b)
    [] node.k = "cons" -> \A k \in DOMAIN node.args : GlslIsIndex(p, node.args[k])
    [] OTHER -> FALSE
GlslIndexed(p, line, node, index) ==
  LET item == GlslItem(node.type)
      size == GlslSize(item)
      n == NumToInt(index.v[1][1])
      step == [n |-> index, stride |-> size, count |-> node.type.n]
      picks == GlslSpan(0, size)
      isNamed == node.k = "load"
      isOpen == isNamed /\ p.version = 100 /\ node.type.k = "array" /\ (GlslHasSampler(node.type) \/ (node.place.space = "uni" /\ p.stage = "fragment"))
  IN IF p.error # Absent THEN GlslMade(p, GlslBroken) ELSE IF item = Absent THEN GlslWrong(p, line, N("'[' : the left side has no elements"))
     ELSE IF ~(GlslIsScalar(index.type, "int") \/ GlslIsScalar(index.type, "uint")) THEN GlslWrong(p, line, N("'[]' : the index isn't an integer"))
     ELSE IF GlslIsConst(index) THEN IF n \in 0..(node.type.n - 1) THEN GlslMade(p, GlslPicked(node, GlslSpan(n * size, size), item)) ELSE GlslWrong(p, line, N("'[]' : the index is out of range"))
     ELSE IF (isOpen /\ ~GlslIsIndex(p, index)) \/ (p.version = 300 /\ GlslHasSampler(node.type)) THEN GlslWrong(p, line, N("'[]' : the index isn't a constant expression"))
     ELSE IF isNamed THEN GlslMade(p, [GlslPicked(node, picks, item) EXCEPT !.place.steps = Append(@, step)]) ELSE GlslMade(p, [k |-> "at", type |-> item, a |-> node, step |-> step])
\* The members of a node by name: the components of a vector, or a field of a structure.
GlslLetters == <<N("xyzw"), N("rgba"), N("stpq")>>
GlslPlaceIn(list, x) == IF \E k \in DOMAIN list : list[k] = x THEN CHOOSE k \in DOMAIN list : list[k] = x ELSE 0
GlslMember(p, line, node, name) ==
  LET type == node.type
      sets == {k \in DOMAIN GlslLetters : Range(name) \subseteq Range(GlslLetters[k])}
      letters == GlslLetters[CHOOSE k \in sets : TRUE]
      picks == [i \in DOMAIN name |-> GlslPlaceIn(letters, name[i]) - 1] \o <<>>
      places == {k \in DOMAIN type.fields : type.fields[k].name = name}
      at == CHOOSE k \in places : TRUE
      from == WebFold(LAMBDA sum, field : sum + GlslSize(field.type), 0, SubSeq(type.fields, 1, at - 1))
  IN IF p.error # Absent THEN GlslMade(p, GlslBroken)
     ELSE IF type.k = "vec" /\ type.n > 1 THEN IF sets = {} \/ Len(name) > 4 THEN GlslWrong(p, line, N("'") \o name \o N("' : there is no such component")) ELSE IF \E i \in DOMAIN picks : picks[i] >= type.n THEN GlslWrong(p, line, N("'") \o name \o N("' : there is no such component"))
          ELSE GlslMade(p, GlslPicked(node, picks, GlslVec(type.of, Len(name))))
     ELSE IF type.k # "struct" THEN GlslWrong(p, line, N("'") \o name \o N("' : the left side has no members")) ELSE IF places = {} THEN GlslWrong(p, line, N("'") \o name \o N("' : there is no such field"))
     ELSE GlslMade(p, GlslPicked(node, GlslSpan(from, GlslSize(type.fields[at].type)), type.fields[at].type))
GlslUnary(p, line, op, a) ==
  LET type == a.type
      isGood == CASE op \in {"+", "-"} -> GlslIsNumber(type) [] op = "!" -> GlslIsScalar(type, "bool") [] OTHER -> p.version = 300 /\ type.k = "vec" /\ type.of \in {"int", "uint"} IN
  IF p.error # Absent THEN GlslMade(p, GlslBroken) ELSE IF ~isGood THEN GlslWrong(p, line, N("the operator can't take ") \o GlslTypeText(type)) ELSE IF op = "+" THEN GlslFolded(p, [k |-> "pick", type |-> type, a |-> a, picks |-> GlslSpan(0, GlslSize(type))], <<a>>)
  ELSE GlslFolded(p, [k |-> "one", type |-> type, op |-> op, a |-> a], <<a>>)
\* The type of an operator of arithmetic on two types, or Absent.
GlslSumType(op, a, b) ==
  LET isVectors == a.k = "vec" /\ b.k = "vec" IN
  IF ~GlslIsNumber(a) \/ ~GlslIsNumber(b) THEN Absent ELSE IF a.of # b.of THEN Absent
  ELSE IF isVectors THEN IF a.n = b.n \/ b.n = 1 THEN a ELSE IF a.n = 1 THEN b ELSE Absent
  ELSE IF a.k = "vec" /\ GlslIsScalar(a, "float") THEN b ELSE IF b.k = "vec" /\ GlslIsScalar(b, "float") THEN a
  ELSE IF op = "*" THEN CASE a.k = "vec" -> IF a.n = b.m THEN GlslVec("float", b.n) ELSE Absent [] b.k = "vec" -> IF a.n = b.n THEN GlslVec("float", a.m) ELSE Absent [] OTHER -> IF a.n = b.m THEN GlslMat(b.n, a.m) ELSE Absent
  ELSE IF a = b THEN a ELSE Absent
GlslIsWhole(type) == type.k = "vec" /\ type.of \in {"int", "uint"}
GlslBitsType(op, a, b) ==
  IF ~GlslIsWhole(a) \/ ~GlslIsWhole(b) THEN Absent ELSE IF op \in {"<<", ">>"} THEN IF b.n = 1 \/ a.n = b.n THEN a ELSE Absent ELSE IF a.of # b.of THEN Absent ELSE IF a.n = b.n \/ b.n = 1 THEN a ELSE IF a.n = 1 THEN b ELSE Absent
GlslBinary(p, line, op, a, b) ==
  LET one == a.type
      other == b.type
      isNew == p.version = 300
      sum == CASE op \in {"+", "-", "*", "/"} -> GlslSumType(op, one, other) [] op \in {"%", "&", "|", "^", "<<", ">>"} -> IF isNew THEN GlslBitsType(op, one, other) ELSE Absent [] OTHER -> Absent
      isMatrices == op = "*" /\ (one.k = "mat" \/ other.k = "mat") /\ ~(one.k = "vec" /\ one.n = 1) /\ ~(other.k = "vec" /\ other.n = 1)
      wrong == GlslWrong(p, line, N("no operator takes ") \o GlslTypeText(one) \o N(" and ") \o GlslTypeText(other))
      areBools == GlslIsScalar(one, "bool") /\ GlslIsScalar(other, "bool")
      isOrdered == one.k = "vec" /\ one.of # "bool" /\ one.n = 1 /\ one = other
      isEqual == one = other /\ one.k # "void" /\ ~GlslHasSampler(one) /\ (isNew \/ ~GlslHasArray(one))
      Node(kind, type) == [k |-> kind, type |-> type, op |-> op, a |-> a, b |-> b]
  IN IF p.error # Absent THEN GlslMade(p, GlslBroken)
     ELSE CASE op \in {"||", "&&", "^^"} -> IF areBools THEN GlslFolded(p, Node(CASE op = "||" -> "or" [] op = "&&" -> "and" [] OTHER -> "xor", GlslBool), <<a, b>>) ELSE wrong
            [] op \in {"==", "!="} -> IF isEqual THEN GlslFolded(p, Node("same", GlslBool), <<a, b>>) ELSE wrong
            [] op \in {"<", ">", "<=", ">="} -> IF isOrdered THEN GlslFolded(p, Node("two", GlslBool), <<a, b>>) ELSE wrong
            [] sum = Absent -> wrong
            [] OTHER -> GlslFolded(p, Node(IF isMatrices THEN "product" ELSE "two", sum), <<a, b>>)
GlslChosen(p, line, test, a, b) ==
  LET type == a.type IN
  IF p.error # Absent THEN GlslMade(p, GlslBroken) ELSE IF ~GlslIsScalar(test.type, "bool") THEN GlslWrong(p, line, N("'?:' : the condition isn't a boolean"))
  ELSE IF type # b.type \/ type.k = "void" \/ GlslHasSampler(type) \/ GlslHasArray(type) THEN GlslWrong(p, line, N("'?:' : the two sides can't be chosen from")) ELSE GlslFolded(p, [k |-> "choice", type |-> type, test |-> test, a |-> a, b |-> b], <<test, a, b>>)
GlslComma(p, line, a, b) ==
  LET isWrong == \E node \in {a, b} : node.type.k = "void" \/ GlslHasArray(node.type) IN
  IF p.error # Absent THEN GlslMade(p, GlslBroken) ELSE IF p.version = 300 /\ isWrong THEN GlslWrong(p, line, N("',' : an operand can't be one of these")) ELSE IF p.version = 100 THEN GlslFolded(p, [k |-> "comma", type |-> b.type, a |-> a, b |-> b], <<a, b>>) ELSE GlslMade(p, [k |-> "comma", type |-> b.type, a |-> a, b |-> b])
\* Whether a node can be assigned to, where no component comes twice.
GlslIsTarget(p, node) == IF node.k # "load" THEN FALSE ELSE node.canWrite /\ Cardinality(Range(node.place.picks)) = Len(node.place.picks) /\ ~(node.place.space = "mem" /\ \E at \in p.indices : at \in Range(node.place.picks))
GlslAssigned(p, line, op, target, value) ==
  LET plain == GlslBinary(p, line, op, target, value)
      type == target.type
      node == [k |-> "assign", type |-> type, a |-> target, value |-> value, sum |-> IF op = "=" THEN Absent ELSE plain.v]
  IN IF p.error # Absent THEN GlslMade(p, GlslBroken) ELSE IF ~GlslIsTarget(p, target) THEN GlslWrong(p, line, N("'") \o N("=") \o N("' : the left side can't be assigned to"))
     ELSE IF op = "=" THEN IF value.type # type \/ GlslHasSampler(type) \/ type.k = "void" \/ (p.version = 100 /\ GlslHasArray(type)) THEN GlslWrong(p, line, N("'=' : can't convert from ") \o GlslTypeText(value.type) \o N(" to ") \o GlslTypeText(type)) ELSE GlslMade(p, node)
     ELSE IF plain.p.error # Absent THEN plain ELSE IF plain.v.type # type THEN GlslWrong(p, line, N("'=' : the types don't match")) ELSE GlslMade(p, node)
GlslStepped(p, line, op, a, isPost) ==
  IF p.error # Absent THEN GlslMade(p, GlslBroken) ELSE IF ~GlslIsNumber(a.type) \/ ~GlslIsTarget(p, a) THEN GlslWrong(p, line, N("'") \o (IF op = "++" THEN N("++") ELSE N("--")) \o N("' : the operand can't be changed"))
  ELSE GlslMade(p, [k |-> "step", type |-> a.type, a |-> a, op |-> op, isPost |-> isPost])

\* Constructors (§5.4). In picks, -1 stands for zero and -2 for one. Each part has the kind of number that it comes from, or Absent where nothing is converted.
GlslConstructed(p, line, type, args) ==
  LET sizes == [k \in DOMAIN args |-> GlslSize(args[k].type)] \o <<>>
      given == WebFold(LAMBDA sum, n : sum + n, 0, sizes)
      size == GlslSize(type)
      isPlain == type.k \in {"vec", "mat"}
      first == args[1].type
      wrong == GlslWrong(p, line, N("'constructor' : the arguments don't fit ") \o GlslTypeText(type))
      Node(picks) == GlslFolded(p, [k |-> "cons", type |-> type, args |-> args, picks |-> picks], args)
      wanted == IF type.k = "struct" THEN [k \in DOMAIN type.fields |-> type.fields[k].type] \o <<>> ELSE Repeat(type.item, type.n) \o <<>>
      isFrom == Len(args) = 1 /\ first.k = "mat"
      Diagonal(i) == IF ((i - 1) \div type.m) = ((i - 1) % type.m) THEN 0 ELSE -1
      Resized(i) == LET column == (i - 1) \div type.m row == (i - 1) % type.m IN IF column < first.n /\ row < first.m THEN column * first.m + row ELSE IF column = row THEN -2 ELSE -1
  IN IF p.error # Absent THEN GlslMade(p, GlslBroken) ELSE IF type.k = "sampler" \/ type.k = "void" \/ args = <<>> THEN wrong
     ELSE IF ~isPlain THEN IF [k \in DOMAIN args |-> args[k].type] \o <<>> = wanted THEN Node(GlslSpan(0, size)) ELSE wrong
     ELSE IF \E k \in DOMAIN args : args[k].type.k \notin {"vec", "mat"} THEN wrong
     ELSE IF Len(args) = 1 /\ given = 1 THEN Node([i \in 1..size |-> IF type.k = "mat" THEN Diagonal(i) ELSE 0] \o <<>>)
     ELSE IF type.k = "mat" /\ isFrom THEN IF p.version = 100 THEN wrong ELSE Node([i \in 1..size |-> Resized(i)] \o <<>>)
     ELSE IF type.k = "mat" /\ \E k \in DOMAIN args : args[k].type.k = "mat" THEN wrong
     ELSE IF given < size \/ given - sizes[Len(args)] >= size THEN wrong ELSE Node(GlslSpan(0, size))

\* Built-in functions (§8), by name: the operation, which GlslBuiltinType takes with the types of the arguments.
GlslOldCalls ==
  (N("radians") :> "radians") @@ (N("degrees") :> "degrees") @@ (N("sin") :> "sin") @@ (N("cos") :> "cos") @@ (N("tan") :> "tan") @@ (N("asin") :> "asin") @@ (N("acos") :> "acos") @@ (N("atan") :> "atan") @@ (N("pow") :> "pow")
  @@ (N("exp") :> "exp") @@ (N("log") :> "log") @@ (N("exp2") :> "exp2") @@ (N("log2") :> "log2") @@ (N("sqrt") :> "sqrt") @@ (N("inversesqrt") :> "inversesqrt") @@ (N("abs") :> "abs") @@ (N("sign") :> "sign") @@ (N("floor") :> "floor")
  @@ (N("ceil") :> "ceil") @@ (N("fract") :> "fract") @@ (N("mod") :> "mod") @@ (N("min") :> "min") @@ (N("max") :> "max") @@ (N("clamp") :> "clamp") @@ (N("mix") :> "mix") @@ (N("step") :> "step") @@ (N("smoothstep") :> "smoothstep")
  @@ (N("length") :> "length") @@ (N("distance") :> "distance") @@ (N("dot") :> "dot") @@ (N("cross") :> "cross") @@ (N("normalize") :> "normalize") @@ (N("faceforward") :> "faceforward") @@ (N("reflect") :> "reflect") @@ (N("refract") :> "refract")
  @@ (N("matrixCompMult") :> "matrixCompMult") @@ (N("lessThan") :> "<") @@ (N("lessThanEqual") :> "<=") @@ (N("greaterThan") :> ">") @@ (N("greaterThanEqual") :> ">=") @@ (N("equal") :> "==") @@ (N("notEqual") :> "!=") @@ (N("any") :> "any")
  @@ (N("all") :> "all") @@ (N("not") :> "not")
GlslOldTextures ==
  (N("texture2D") :> "texture") @@ (N("texture2DProj") :> "textureProj") @@ (N("texture2DLod") :> "textureLod") @@ (N("texture2DProjLod") :> "textureProjLod") @@ (N("textureCube") :> "texture") @@ (N("textureCubeLod") :> "textureLod")
GlslDerivatives == (N("dFdx") :> "dFdx") @@ (N("dFdy") :> "dFdy") @@ (N("fwidth") :> "fwidth")
GlslNewCalls ==
  GlslOldCalls @@ GlslDerivatives @@ (N("sinh") :> "sinh") @@ (N("cosh") :> "cosh") @@ (N("tanh") :> "tanh") @@ (N("asinh") :> "asinh") @@ (N("acosh") :> "acosh") @@ (N("atanh") :> "atanh") @@ (N("trunc") :> "trunc") @@ (N("round") :> "round")
  @@ (N("roundEven") :> "roundEven") @@ (N("modf") :> "modf") @@ (N("isnan") :> "isnan") @@ (N("isinf") :> "isinf") @@ (N("floatBitsToInt") :> "floatBitsToInt") @@ (N("floatBitsToUint") :> "floatBitsToUint") @@ (N("intBitsToFloat") :> "intBitsToFloat")
  @@ (N("uintBitsToFloat") :> "uintBitsToFloat") @@ (N("packSnorm2x16") :> "packSnorm2x16") @@ (N("unpackSnorm2x16") :> "unpackSnorm2x16") @@ (N("packUnorm2x16") :> "packUnorm2x16") @@ (N("unpackUnorm2x16") :> "unpackUnorm2x16")
  @@ (N("packHalf2x16") :> "packHalf2x16") @@ (N("unpackHalf2x16") :> "unpackHalf2x16") @@ (N("outerProduct") :> "outerProduct") @@ (N("transpose") :> "transpose") @@ (N("determinant") :> "determinant") @@ (N("inverse") :> "inverse")
  @@ (N("textureSize") :> "textureSize") @@ (N("texture") :> "texture") @@ (N("textureProj") :> "textureProj") @@ (N("textureLod") :> "textureLod") @@ (N("textureOffset") :> "textureOffset") @@ (N("texelFetch") :> "texelFetch")
  @@ (N("texelFetchOffset") :> "texelFetchOffset") @@ (N("textureProjOffset") :> "textureProjOffset") @@ (N("textureLodOffset") :> "textureLodOffset") @@ (N("textureProjLod") :> "textureProjLod") @@ (N("textureProjLodOffset") :> "textureProjLodOffset")
  @@ (N("textureGrad") :> "textureGrad") @@ (N("textureGradOffset") :> "textureGradOffset") @@ (N("textureProjGrad") :> "textureProjGrad") @@ (N("textureProjGradOffset") :> "textureProjGradOffset")
GlslCallsOf(p) ==
  IF p.version = 300 THEN GlslNewCalls ELSE GlslOldCalls @@ GlslOldTextures @@ (IF N("GL_OES_standard_derivatives") \in p.extensions /\ p.stage = "fragment" THEN GlslDerivatives ELSE <<>>)
GlslSingles == {"radians", "degrees", "sin", "cos", "tan", "asin", "acos", "atan", "exp", "log", "exp2", "log2", "sqrt", "inversesqrt", "floor", "ceil", "fract", "normalize", "sinh", "cosh", "tanh", "asinh", "acosh", "atanh", "trunc", "round", "roundEven", "dFdx", "dFdy", "fwidth"}
GlslDepths == [x \in {"2d"} |-> 2] @@ [x \in {"cube", "3d", "array"} |-> 3]
\* The type of a look at a texture with the types of the arguments after the sampler, or Absent (GLSL ES 3.00 §8.8).
GlslLookType(p, name, op, sampler, types) ==
  LET dim == sampler.dim
      base == GlslDepths[dim]
      isShadow == sampler.isShadow
      result == IF isShadow THEN GlslFloat ELSE GlslVec(sampler.of, 4)
      plain == GlslVec("float", IF isShadow THEN IF dim = "2d" THEN 3 ELSE 4 ELSE base)
      offset == GlslVec("int", IF dim = "3d" THEN 3 ELSE 2)
      slope == GlslVec("float", IF dim = "array" THEN 2 ELSE base)
      Projected(type) == type.k = "vec" /\ type.of = "float" /\ (type.n = 4 \/ (type.n = 3 /\ dim = "2d" /\ ~isShadow)) /\ dim \in {"2d", "3d"}
      count == Len(types)
      \* A bias comes last, and only in fragment shaders.
      IsBiased(n) == count = n \/ (count = n + 1 /\ types[count] = GlslFloat /\ p.stage = "fragment" /\ ~(dim = "array" /\ isShadow))
      isOld == p.version = 100
      fits ==
        IF types = <<>> THEN FALSE
        ELSE CASE op = "textureSize" -> ~isOld /\ types = <<GlslInt>>
               [] op = "texture" -> types[1] = plain /\ IsBiased(1)
               [] op = "textureProj" -> Projected(types[1]) /\ IsBiased(1)
               [] op = "textureLod" -> types = <<plain, GlslFloat>> /\ (~isShadow \/ dim = "2d")
               [] op = "textureProjLod" -> count = 2 /\ Projected(types[1]) /\ types[2] = GlslFloat
               [] op = "texelFetch" -> types = <<GlslVec("int", base), GlslInt>> /\ ~isShadow /\ dim # "cube"
               [] op = "texelFetchOffset" -> types = <<GlslVec("int", base), GlslInt, offset>> /\ ~isShadow /\ dim # "cube"
               [] op = "textureOffset" -> types[1] = plain /\ count > 1 /\ types[IntegerMin(2, count)] = offset /\ IsBiased(2) /\ dim # "cube" /\ ~(dim = "array" /\ isShadow)
               [] op = "textureProjOffset" -> Projected(types[1]) /\ count > 1 /\ types[IntegerMin(2, count)] = offset /\ IsBiased(2)
               [] op = "textureLodOffset" -> types = <<plain, GlslFloat, offset>> /\ dim # "cube" /\ ~(dim = "array" /\ isShadow)
               [] op = "textureProjLodOffset" -> count = 3 /\ Projected(types[1]) /\ SubSeq(types, 2, count) = <<GlslFloat, offset>>
               [] op = "textureGrad" -> types = <<plain, slope, slope>>
               [] op = "textureGradOffset" -> types = <<plain, slope, slope, offset>> /\ dim # "cube"
               [] op = "textureProjGrad" -> count = 3 /\ Projected(types[1]) /\ SubSeq(types, 2, count) = <<slope, slope>>
               [] op = "textureProjGradOffset" -> count = 4 /\ Projected(types[1]) /\ SubSeq(types, 2, count) = <<slope, slope, offset>>
               [] OTHER -> FALSE
      \* The names of GLSL ES 1.00 tell the sampler, and those with a level are for vertex shaders.
      isNamed == ~isOld \/ (GlslHasPrefix(name, N("textureCube")) = (dim = "cube") /\ (op \in {"textureLod", "textureProjLod"} => p.stage = "vertex"))
  IN IF ~fits \/ ~isNamed THEN Absent ELSE IF op = "textureSize" THEN GlslVec("int", IF dim \in {"3d", "array"} THEN 3 ELSE 2) ELSE result
GlslBuiltinType(p, name, op, types) ==
  LET count == Len(types)
      one == types[1]
      other == types[IntegerMin(2, count)]
      last == types[count]
      isNew == p.version = 300
      IsVec(type, of) == type.k = "vec" /\ type.of = of
      isFloats == \A k \in DOMAIN types : IsVec(types[k], "float")
      isSame == \A k \in DOMAIN types : types[k] = one
      isWhole == isNew /\ \A k \in DOMAIN types : GlslIsWhole(types[k])
      \* The types after the first are its own, or all scalars.
      isLoose == \/ isSame \/ (\A k \in 2..count : types[k].k = "vec" /\ types[k].n = 1 /\ types[k].of = one.of)
      If(is, type) == IF is THEN type ELSE Absent
      isSigned == IsVec(one, "int")
      isMany == one.k = "vec" /\ one.n > 1
      Bits(of) == GlslVec(of, one.n)
  IN IF types = <<>> THEN Absent ELSE IF one.k = "sampler" THEN GlslLookType(p, name, op, one, SubSeq(types, 2, count)) ELSE IF one.k \in {"none", "void", "struct", "array"} THEN Absent
     ELSE CASE op \in GlslSingles /\ count = 1 -> If(isFloats, one)
            [] op \in {"atan", "pow", "reflect"} -> If(isFloats /\ isSame /\ count = 2, one)
            [] op \in {"abs", "sign"} -> If(count = 1 /\ (isFloats \/ (isNew /\ isSigned)), one)
            [] op = "mod" -> If(count = 2 /\ isFloats /\ isLoose, one)
            [] op \in {"min", "max"} -> If(count = 2 /\ (isFloats \/ isWhole) /\ isLoose, one)
            [] op = "clamp" -> If(count = 3 /\ (isFloats \/ isWhole) /\ isLoose, one)
            [] op = "mix" -> IF count # 3 \/ other # one THEN Absent ELSE If(IsVec(one, "float") /\ (last = one \/ last = GlslFloat \/ (isNew /\ last = GlslVec("bool", one.n))), one)
            [] op = "step" -> If(count = 2 /\ isFloats /\ (isSame \/ one.n = 1), other)
            [] op = "smoothstep" -> If(count = 3 /\ isFloats /\ other = one /\ (isSame \/ one.n = 1), last)
            [] op = "length" -> If(count = 1 /\ isFloats, GlslFloat)
            [] op \in {"distance", "dot"} -> If(count = 2 /\ isFloats /\ isSame, GlslFloat)
            [] op = "cross" -> If(types = <<GlslVec("float", 3), GlslVec("float", 3)>>, one)
            [] op = "faceforward" -> If(count = 3 /\ isFloats /\ isSame, one)
            [] op = "refract" -> If(count = 3 /\ isFloats /\ other = one /\ last = GlslFloat, one)
            [] op = "matrixCompMult" -> If(count = 2 /\ isSame /\ one.k = "mat", one)
            [] op \in {"<", "<=", ">", ">=", "==", "!="} -> If(count = 2 /\ isSame /\ isMany /\ (one.of # "bool" \/ op \in {"==", "!="}) /\ (one.of # "uint" \/ isNew), GlslVec("bool", one.n))
            [] op \in {"any", "all"} -> If(count = 1 /\ isMany /\ IsVec(one, "bool"), GlslBool)
            [] op = "not" -> If(count = 1 /\ isMany /\ IsVec(one, "bool"), one)
            [] op \in {"isnan", "isinf"} -> If(count = 1 /\ isFloats, Bits("bool"))
            [] op = "floatBitsToInt" -> If(count = 1 /\ isFloats, Bits("int"))
            [] op = "floatBitsToUint" -> If(count = 1 /\ isFloats, Bits("uint"))
            [] op = "intBitsToFloat" -> If(count = 1 /\ isSigned, Bits("float"))
            [] op = "uintBitsToFloat" -> If(count = 1 /\ IsVec(one, "uint"), Bits("float"))
            [] op \in {"packSnorm2x16", "packUnorm2x16", "packHalf2x16"} -> If(types = <<GlslVec("float", 2)>>, GlslVec("uint", 1))
            [] op \in {"unpackSnorm2x16", "unpackUnorm2x16", "unpackHalf2x16"} -> If(types = <<GlslVec("uint", 1)>>, GlslVec("float", 2))
            [] op = "outerProduct" -> If(count = 2 /\ isFloats /\ isMany /\ other.n > 1, GlslMat(other.n, one.n))
            [] op = "transpose" -> If(count = 1 /\ one.k = "mat", GlslMat(one.m, one.n))
            [] op = "determinant" -> If(count = 1 /\ one.k = "mat" /\ one.m = one.n, GlslFloat)
            [] op = "inverse" -> If(count = 1 /\ one.k = "mat" /\ one.m = one.n, one)
            [] op = "modf" -> If(count = 2 /\ isFloats /\ isSame, one)
            [] OTHER -> Absent
