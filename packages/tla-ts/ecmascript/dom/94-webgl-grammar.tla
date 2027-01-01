\* The parser of shaders, which checks them too (GLSL ES 1.00 and 3.00 §4, §6 and §9, and Appendix A of GLSL ES 1.00, which "Supported GLSL Constructs" of WebGL 1.0
\* makes the limit for all shaders). Its state p has
\*   ts and i, the tokens and the place of the next one, version, stage, vertex or fragment, extensions, and error, Absent or [line, text]
\*   scopes, from the built-in names to the innermost one: functions from names to [k "var", type, space, picks, canWrite, value, name] or [k "struct", type]
\*   mem and uni, the addresses that are taken in both, where each variable of a function has its own, since no function calls itself
\*   funcs, a list of [name, type, params, body, calls, uses], vars, what the shader shares with others, and inits, the statements before main
\*   calls and uses, what the current function calls and names, result, its type, loops, the statements that break leaves, and indices, the addresses of the indices of loops
\*   precisions, a list of functions from the kinds of numbers and samplers to their default.
GlslPeek(p) == GlslAt(p.ts, p.i)
GlslSees(p, op) == GlslIs(GlslPeek(p), op)
GlslReads(p, word) == GlslIsId(GlslPeek(p), word)
GlslSkip(p) == [p EXCEPT !.i = @ + 1]
GlslLine(p) == GlslPeek(p).line
GlslSyntax(p) == GlslBad(p, GlslLine(p), N("'") \o GlslText(GlslPeek(p)) \o N("' : syntax error"))
GlslTake(p, op) == IF GlslSees(p, op) THEN GlslSkip(p) ELSE GlslSyntax(p)
GlslFind(p, name) ==
  LET found == {k \in DOMAIN p.scopes : name \in DOMAIN p.scopes[k]} IN IF found = {} THEN Absent ELSE LET last == CHOOSE k \in found : \A other \in found : other <= k IN p.scopes[last][name]
GlslEnter(p) == [p EXCEPT !.scopes = Append(@, <<>>), !.precisions = Append(@, <<>>)]
GlslLeave(p) == [p EXCEPT !.scopes = SubSeq(@, 1, Len(@) - 1), !.precisions = SubSeq(@, 1, Len(@) - 1)]
GlslReserved ==
  {N("asm"), N("class"), N("union"), N("enum"), N("typedef"), N("template"), N("this"), N("goto"), N("inline"), N("noinline"), N("volatile"), N("public"), N("static"), N("extern"), N("external"), N("interface"), N("long"), N("short"), N("double"), N("half"),
   N("fixed"), N("unsigned"), N("superp"), N("input"), N("output"), N("hvec2"), N("hvec3"), N("hvec4"), N("dvec2"), N("dvec3"), N("dvec4"), N("fvec2"), N("fvec3"), N("fvec4"), N("sampler1D"), N("sampler1DShadow"), N("sampler2DRect"), N("sampler3DRect"),
   N("sampler2DRectShadow"), N("sizeof"), N("cast"), N("namespace"), N("using"), N("attribute"), N("const"), N("uniform"), N("varying"), N("break"), N("continue"), N("do"), N("for"), N("while"), N("if"), N("else"), N("in"), N("out"), N("inout"), N("true"), N("false"),
   N("lowp"), N("mediump"), N("highp"), N("precision"), N("invariant"), N("discard"), N("return"), N("struct"), N("switch"), N("default")}
GlslOldReserved == GlslReserved \cup {N("packed"), N("flat"), N("sampler3D"), N("sampler2DShadow")}
GlslNewReserved ==
  GlslReserved \cup {N("layout"), N("centroid"), N("flat"), N("smooth"), N("case"), N("coherent"), N("restrict"), N("readonly"), N("writeonly"), N("resource"), N("atomic_uint"), N("noperspective"), N("patch"), N("sample"), N("subroutine"), N("common"), N("partition"),
   N("active"), N("filter"), N("image1D"), N("image2D"), N("image3D"), N("imageCube"), N("iimage1D"), N("iimage2D"), N("iimage3D"), N("iimageCube"), N("uimage1D"), N("uimage2D"), N("uimage3D"), N("uimageCube"), N("image1DArray"), N("image2DArray"),
   N("iimage1DArray"), N("iimage2DArray"), N("uimage1DArray"), N("uimage2DArray"), N("imageBuffer"), N("iimageBuffer"), N("uimageBuffer"), N("sampler1DArray"), N("sampler1DArrayShadow"), N("isampler1D"), N("isampler1DArray"), N("usampler1D"), N("usampler1DArray"),
   N("isampler2DRect"), N("usampler2DRect"), N("samplerBuffer"), N("isamplerBuffer"), N("usamplerBuffer"), N("sampler2DMS"), N("isampler2DMS"), N("usampler2DMS"), N("sampler2DMSArray"), N("isampler2DMSArray"), N("usampler2DMSArray")}
GlslIsKeyword(p, name) == name \in DOMAIN GlslTypesOf(p.version) \/ name \in (IF p.version = 300 THEN GlslNewReserved ELSE GlslOldReserved)
\* Puts a name that the shader declares into the innermost scope.
GlslDeclare(p, line, name, entry) ==
  LET last == Len(p.scopes)
      isTaken == name \in DOMAIN p.scopes[last]
      isOurs == \E prefix \in {N("gl_"), N("webgl_"), N("_webgl_")} : GlslHasPrefix(name, prefix)
  IN IF isOurs \/ GlslIsKeyword(p, name) THEN GlslBad(p, line, N("'") \o name \o N("' : the name is reserved")) ELSE IF Len(name) > p.longest THEN GlslBad(p, line, N("a name is too long"))
     ELSE IF isTaken THEN GlslBad(p, line, N("'") \o name \o N("' : redefinition")) ELSE [p EXCEPT !.scopes[last] = (name :> entry) @@ @]
\* A name that can be declared: [p, v], with its units.
GlslName(p) == LET token == GlslPeek(p) IN IF token.t = "id" THEN GlslMade(GlslSkip(p), token.v) ELSE GlslMade(GlslSyntax(p), <<>>)
GlslRoom(p, type) == [p |-> [p EXCEPT !.mem = @ + GlslSize(type)], v |-> GlslSpan(p.mem + 1, GlslSize(type))]

\* Expressions.
GlslLoad(p, entry) ==
  IF entry.value # Absent THEN GlslMade(p, GlslConst(entry.type, entry.value))
  ELSE GlslMade([p EXCEPT !.uses = @ \cup {entry.name}], [k |-> "load", type |-> entry.type, name |-> entry.name, canWrite |-> entry.canWrite, place |-> [space |-> entry.space, picks |-> entry.picks, steps |-> <<>>]])
GlslIsTypeName(p, token) == IF token.t # "id" THEN FALSE ELSE IF token.v \in DOMAIN GlslTypesOf(p.version) THEN TRUE ELSE LET entry == GlslFind(p, token.v) IN IF entry = Absent THEN FALSE ELSE entry.k = "struct"
GlslArgs(p, list) ==
  LET one == GlslAssign(p) IN
  IF list = <<>> /\ GlslSees(p, ")") THEN GlslMade(GlslSkip(p), <<>>) ELSE IF list = <<>> /\ GlslReads(p, N("void")) /\ GlslIs(GlslAt(p.ts, p.i + 1), ")") THEN GlslMade([p EXCEPT !.i = @ + 2], <<>>)
  ELSE IF GlslSees(one.p, ",") THEN GlslArgs(GlslSkip(one.p), Append(list, one.v)) ELSE GlslMade(GlslTake(one.p, ")"), Append(list, one.v))
\* Whether a function finds the level of detail by the fragments around.
GlslIsLook(op) == op \in {"texture", "textureProj", "textureOffset", "textureProjOffset"}
GlslMatches(p, name, types) == {k \in DOMAIN p.funcs : p.funcs[k].name = name /\ [i \in DOMAIN p.funcs[k].params |-> p.funcs[k].params[i].type] \o <<>> = types}
GlslCall(p, line, name, args) ==
  LET entry == GlslFind(p, name)
      types == [k \in DOMAIN args |-> args[k].type] \o <<>>
      found == GlslMatches(p, name, types)
      id == CHOOSE k \in found : TRUE
      func == p.funcs[id]
      calls == GlslCallsOf(p)
      op == calls[name]
      type == GlslBuiltinType(p, name, op, types)
      isLost == \E k \in DOMAIN args : func.params[k].way # "in" /\ ~GlslIsTarget(p, args[k])
      isVoid == \E k \in DOMAIN types : types[k].k = "void"
      node == [k |-> "builtin", type |-> type, op |-> op, args |-> args]
      offsets == {k \in DOMAIN args : k > 2 /\ (IF args[k].type.k = "vec" THEN args[k].type.of = "int" /\ args[k].type.n > 1 ELSE FALSE)}
      isFixed == FetchFind(name, N("Offset"), 1) > 0
      offset == args[CHOOSE k \in offsets : TRUE]
      isOffsetWrong == IF ~isFixed THEN FALSE ELSE IF ~GlslIsConst(offset) THEN TRUE ELSE \E k \in DOMAIN offset.v : NumToInt(offset.v[k][1]) \notin -8..7
  IN IF p.error # Absent THEN GlslMade(p, GlslBroken) ELSE IF IF entry = Absent THEN FALSE ELSE entry.k = "var" THEN GlslWrong(p, line, N("'") \o name \o N("' : a variable can't be called")) ELSE IF isVoid THEN GlslWrong(p, line, N("an argument has no value"))
     ELSE IF found # {} THEN IF isLost THEN GlslWrong(p, line, N("'") \o name \o N("' : an argument for an out parameter can't be assigned to")) ELSE GlslMade([p EXCEPT !.calls = @ \cup {id}], [k |-> "call", type |-> func.type, id |-> id, args |-> args])
     ELSE IF name \notin DOMAIN calls THEN GlslWrong(p, line, N("'") \o name \o N("' : no function with these parameters is there")) ELSE IF type = Absent THEN GlslWrong(p, line, N("'") \o name \o N("' : no function with these parameters is there"))
     ELSE IF isOffsetWrong THEN GlslWrong(p, line, N("'") \o name \o N("' : the offset must be a constant in the range of the host")) ELSE IF op = "modf" /\ ~GlslIsTarget(p, args[IntegerMin(2, Len(args))]) THEN GlslWrong(p, line, N("'modf' : the second argument can't be assigned to"))
     ELSE IF op \in {"dFdx", "dFdy", "fwidth", "modf"} \/ args[1].type.k = "sampler" THEN IF op \in {"dFdx", "dFdy", "fwidth"} /\ p.stage # "fragment" THEN GlslWrong(p, line, N("derivatives are for fragment shaders")) ELSE GlslMade([p EXCEPT !.hasSlopes = @ \/ op \in {"dFdx", "dFdy", "fwidth"}, !.hasLooks = @ \/ GlslIsLook(op)], node)
     ELSE GlslFolded(p, node, args)
\* The size in brackets after a type or a name: 0 for none, which GLSL ES 3.00 lets an initializer tell.
GlslSizeAt(p) ==
  LET line == GlslLine(p)
      size == GlslExpr(GlslSkip(p))
      n == NumToInt(size.v.v[1][1])
      isGood == IF size.p.error # Absent THEN TRUE ELSE IF ~GlslIsConst(size.v) \/ ~GlslIsWhole(size.v.type) THEN FALSE ELSE size.v.type.n = 1 /\ n > 0
  IN IF p.version = 300 /\ GlslIs(GlslAt(p.ts, p.i + 1), "]") THEN GlslMade([p EXCEPT !.i = @ + 2], 0) ELSE IF ~isGood THEN GlslMade(GlslBad(p, line, N("'[]' : the size of an array must be a positive constant integer")), 1)
     ELSE IF size.p.error # Absent THEN GlslMade(size.p, 1) ELSE IF n > 65536 THEN GlslMade(GlslBad(p, line, N("'[]' : the array is too large")), 1) ELSE GlslMade(GlslTake(size.p, "]"), n)
GlslPrimary(p) ==
  LET token == GlslPeek(p)
      next == GlslSkip(p)
      inner == GlslExpr(next)
      entry == GlslFind(p, token.v)
      isTable == token.v \in DOMAIN GlslTypesOf(p.version)
      type == IF isTable THEN GlslTypesOf(p.version)[token.v] ELSE entry.type
      size == GlslSizeAt(next)
      args == GlslArgs(GlslTake(next, "("), <<>>)
      items == GlslArgs(GlslTake(size.p, "("), <<>>)
      called == GlslArgs(GlslSkip(next), <<>>)
      Literal(of, v) == GlslMade(next, GlslConst(GlslVec(of, 1), <<<<v>>>>))
  IN CASE GlslSees(p, "(") -> GlslMade(GlslTake(inner.p, ")"), inner.v)
       [] token.t = "int" -> Literal("int", NumFromInt(NumToInt32(token.v)))
       [] token.t = "uint" -> IF p.version = 300 THEN Literal("uint", token.v) ELSE GlslMade(GlslSyntax(p), GlslBroken)
       [] token.t = "float" -> IF token.isTyped /\ p.version = 100 THEN GlslMade(GlslSyntax(p), GlslBroken) ELSE Literal("float", MathFround(token.v))
       [] token.t # "id" -> GlslMade(GlslSyntax(p), GlslBroken)
       [] token.v = N("true") -> Literal("bool", TRUE)
       [] token.v = N("false") -> Literal("bool", FALSE)
       [] GlslIsTypeName(p, token) ->
            IF GlslSees(next, "[") /\ p.version = 300 THEN GlslConstructed(items.p, token.line, GlslArray(type, IF size.v = 0 THEN Len(items.v) ELSE size.v), items.v) ELSE GlslConstructed(args.p, token.line, type, args.v)
       [] GlslIsKeyword(p, token.v) -> GlslMade(GlslSyntax(p), GlslBroken)
       [] GlslSees(next, "(") -> GlslCall(called.p, token.line, token.v, called.v)
       [] entry = Absent -> GlslWrong(p, token.line, N("'") \o token.v \o N("' : undeclared identifier"))
       [] OTHER -> GlslLoad(next, entry)
\* Whether an expression changes nothing, so that the length of its array doesn't need it.
GlslIsStill(node) ==
  CASE node.k = "const" -> TRUE
    [] node.k = "load" -> \A k \in DOMAIN node.place.steps : GlslIsStill(node.place.steps[k].n)
    [] node.k = "at" -> GlslIsStill(node.a) /\ GlslIsStill(node.step.n)
    [] node.k = "pick" -> GlslIsStill(node.a)
    [] node.k = "cons" -> \A k \in DOMAIN node.args : GlslIsStill(node.args[k])
    [] OTHER -> FALSE
GlslPostfix(p, node) ==
  LET token == GlslPeek(p)
      next == GlslSkip(p)
      index == GlslExpr(next)
      name == GlslPeek(next)
      at == GlslIndexed(GlslTake(index.p, "]"), token.line, node, index.v)
      member == GlslMember(GlslSkip(next), token.line, node, name.v)
      stepped == GlslStepped(next, token.line, token.v, node, TRUE)
      isLength == p.version = 300 /\ name.v = N("length") /\ GlslIs(GlslAt(p.ts, p.i + 2), "(")
      count == GlslConst(GlslInt, <<<<NumFromInt(node.type.n)>>>>)
      size == IF node.type.k = "array" THEN GlslMade(GlslTake([p EXCEPT !.i = @ + 3], ")"), IF GlslIsStill(node) THEN count ELSE [k |-> "comma", type |-> GlslInt, a |-> node, b |-> count]) ELSE GlslWrong(p, token.line, N("'length' : only arrays have a length"))
  IN CASE GlslSees(p, "[") -> GlslPostfix(at.p, at.v)
       [] GlslSees(p, ".") -> IF name.t # "id" THEN GlslMade(GlslSyntax(next), GlslBroken) ELSE IF isLength THEN GlslPostfix(size.p, size.v) ELSE GlslPostfix(member.p, member.v)
       [] GlslSees(p, "++") \/ GlslSees(p, "--") -> GlslPostfix(stepped.p, stepped.v)
       [] OTHER -> GlslMade(p, node)
GlslPrefix(p) ==
  LET token == GlslPeek(p)
      inner == GlslPrefix(GlslSkip(p))
      first == GlslPrimary(p)
  IN CASE token.t = "op" /\ token.v \in {"++", "--"} -> GlslStepped(inner.p, token.line, token.v, inner.v, FALSE)
       [] token.t = "op" /\ token.v \in {"+", "-", "!", "~"} -> GlslUnary(inner.p, token.line, token.v, inner.v)
       [] OTHER -> GlslPostfix(first.p, first.v)
GlslPowers ==
  [x \in {"||"} |-> 1] @@ [x \in {"^^"} |-> 2] @@ [x \in {"&&"} |-> 3] @@ [x \in {"|"} |-> 4] @@ [x \in {"^"} |-> 5] @@ [x \in {"&"} |-> 6] @@ [x \in {"==", "!="} |-> 7] @@ [x \in {"<", ">", "<=", ">="} |-> 8] @@ [x \in {"<<", ">>"} |-> 9]
  @@ [x \in {"+", "-"} |-> 10] @@ [x \in {"*", "/", "%"} |-> 11]
GlslOperands(p, level) == LET first == GlslPrefix(p) IN GlslOperandsAfter(first.p, first.v, level)
GlslOperandsAfter(p, left, level) ==
  LET token == GlslPeek(p)
      power == IF token.t = "op" THEN IF token.v \in DOMAIN GlslPowers THEN GlslPowers[token.v] ELSE 0 ELSE 0
      right == GlslOperands(GlslSkip(p), power + 1)
      made == GlslBinary(right.p, token.line, token.v, left, right.v)
  IN IF power < level \/ power = 0 THEN GlslMade(p, left) ELSE GlslOperandsAfter(made.p, made.v, level)
GlslAssignments == [x \in {"="} |-> "="] @@ [x \in {"+="} |-> "+"] @@ [x \in {"-="} |-> "-"] @@ [x \in {"*="} |-> "*"] @@ [x \in {"/="} |-> "/"] @@ [x \in {"%="} |-> "%"] @@ [x \in {"&="} |-> "&"] @@ [x \in {"|="} |-> "|"] @@ [x \in {"^="} |-> "^"] @@ [x \in {"<<="} |-> "<<"] @@ [x \in {">>="} |-> ">>"]
GlslAssign(p) ==
  LET left == GlslOperands(p, 1)
      token == GlslPeek(left.p)
      isAssignment == IF token.t = "op" THEN token.v \in DOMAIN GlslAssignments ELSE FALSE
      value == GlslAssign(GlslSkip(left.p))
      one == GlslExpr(GlslSkip(left.p))
      other == GlslAssign(GlslTake(one.p, ":"))
  IN IF isAssignment THEN GlslAssigned(value.p, token.line, GlslAssignments[token.v], left.v, value.v) ELSE IF GlslIs(token, "?") THEN GlslChosen(other.p, token.line, left.v, one.v, other.v) ELSE left
GlslExpr(p) == LET first == GlslAssign(p) IN GlslExprAfter(first.p, first.v)
GlslExprAfter(p, left) == LET next == GlslAssign(GlslSkip(p)) made == GlslComma(next.p, GlslLine(p), left, next.v) IN IF GlslSees(p, ",") THEN GlslExprAfter(made.p, made.v) ELSE GlslMade(p, left)

\* Types and qualifiers. Qualifiers are [storage, isConst, interp, precision, isInvariant, isCentroid, layout], with a list of <<name, number>> in layout.
GlslPrecisions == {N("lowp"), N("mediump"), N("highp")}
GlslStorages == (N("attribute") :> "attribute") @@ (N("uniform") :> "uniform") @@ (N("varying") :> "varying") @@ (N("in") :> "in") @@ (N("out") :> "out") @@ (N("inout") :> "inout")
GlslPlain == [storage |-> "", isConst |-> FALSE, interp |-> "", precision |-> <<>>, isInvariant |-> FALSE, isCentroid |-> FALSE, layout |-> <<>>]
GlslLayoutAt(p, list) ==
  LET name == GlslPeek(p)
      next == GlslSkip(p)
      number == GlslAt(p.ts, next.i + 1)
      isValued == GlslSees(next, "=")
      after == IF isValued THEN [next EXCEPT !.i = @ + 2] ELSE next
      all == Append(list, <<name.v, IF isValued THEN NumToInt(number.v) ELSE Absent>>)
  IN IF name.t # "id" \/ (isValued /\ number.t \notin {"int", "uint"}) THEN GlslMade(GlslSyntax(p), list) ELSE IF GlslSees(after, ",") THEN GlslLayoutAt(GlslSkip(after), all) ELSE GlslMade(GlslTake(after, ")"), all)
GlslQualifiers(p, q) ==
  LET token == GlslPeek(p)
      next == GlslSkip(p)
      word == token.v
      isNew == p.version = 300
      layout == GlslLayoutAt(GlslTake(next, "("), <<>>)
      Again(isGood, more) == IF isGood THEN GlslQualifiers(next, more) ELSE GlslMade(GlslSyntax(p), q)
  IN IF token.t # "id" THEN GlslMade(p, q)
     ELSE CASE word = N("const") -> Again(~q.isConst, [q EXCEPT !.isConst = TRUE])
            [] word \in DOMAIN GlslStorages -> Again(q.storage = "" /\ ~(isNew /\ word \in {N("attribute"), N("varying")}), [q EXCEPT !.storage = GlslStorages[word]])
            [] word \in GlslPrecisions -> Again(q.precision = <<>>, [q EXCEPT !.precision = word])
            [] word = N("invariant") -> Again(~q.isInvariant, [q EXCEPT !.isInvariant = TRUE])
            [] isNew /\ word \in {N("flat"), N("smooth")} -> Again(q.interp = "", [q EXCEPT !.interp = IF word = N("flat") THEN "flat" ELSE "smooth"])
            [] isNew /\ word = N("centroid") -> Again(~q.isCentroid, [q EXCEPT !.isCentroid = TRUE])
            [] isNew /\ word = N("layout") -> GlslQualifiers(layout.p, [q EXCEPT !.layout = @ \o layout.v])
            [] OTHER -> GlslMade(p, q)
\* The name of the kind that a precision is for, or Absent: the numbers that can have one, and each sampler.
GlslPrecise(type) == CASE type.k = "vec" -> IF type.of = "bool" THEN Absent ELSE <<IF type.of = "uint" THEN "int" ELSE type.of, "", FALSE>> [] type.k = "mat" -> <<"float", "", FALSE>> [] type.k = "sampler" -> <<type.of, type.dim, type.isShadow>> [] type.k = "array" -> GlslPrecise(type.item) [] OTHER -> Absent
GlslDefaultOf(p, kind) ==
  LET found == {k \in DOMAIN p.precisions : kind \in DOMAIN p.precisions[k]} IN IF found = {} THEN Absent ELSE LET last == CHOOSE k \in found : \A other \in found : other <= k IN p.precisions[last][kind]
\* The precision of a declaration: [p, v], where a number without any is a mistake.
GlslPrecisionOf(p, line, type, given) ==
  LET kind == GlslPrecise(type)
      default == GlslDefaultOf(p, kind)
  IN IF kind = Absent THEN IF given = <<>> THEN GlslMade(p, <<>>) ELSE GlslMade(GlslBad(p, line, N("the type can't have a precision")), <<>>) ELSE IF given # <<>> THEN GlslMade(p, given)
     ELSE IF default = Absent THEN GlslMade(GlslBad(p, line, N("no precision is given for the type ") \o GlslTypeText(type)), <<>>) ELSE GlslMade(p, default)
GlslSuffixed(p, type) ==
  LET size == GlslSizeAt(p) IN
  IF ~GlslSees(p, "[") THEN GlslMade(p, type) ELSE IF type.k = "array" \/ type.k = "void" THEN GlslMade(GlslBad(p, GlslLine(p), N("'[]' : an array can't have arrays as elements")), type) ELSE GlslMade(size.p, GlslArray(type, size.v))
GlslDepthOf(type) == CASE type.k = "array" -> GlslDepthOf(type.item) [] type.k = "struct" -> 1 + WebFold(LAMBDA most, field : IntegerMax(most, GlslDepthOf(field.type)), 0, type.fields) [] OTHER -> 0
GlslFields(p, fields) ==
  LET q == GlslQualifiers(p, GlslPlain)
      type == GlslTypeAt(q.p)
      isPlain == [q.v EXCEPT !.precision = <<>>] = GlslPlain
      all == GlslFieldNames(type.p, type.v, q.v.precision, fields)
  IN IF GlslSees(p, "}") THEN GlslMade(GlslSkip(p), fields) ELSE IF GlslReads(q.p, N("struct")) \/ ~isPlain \/ type.v.k = "void" THEN GlslMade(GlslSyntax(q.p), fields) ELSE IF all.p.error # Absent THEN all ELSE GlslFields(GlslTake(all.p, ";"), all.v)
GlslFieldNames(p, type, precision, fields) ==
  LET name == GlslName(p)
      full == GlslSuffixed(name.p, type)
      found == GlslPrecisionOf(full.p, GlslLine(p), type, precision)
      isTaken == \E k \in DOMAIN fields : fields[k].name = name.v
      all == Append(fields, [name |-> name.v, type |-> full.v, precision |-> found.v])
      isOurs == GlslIsKeyword(p, name.v) \/ \E prefix \in {N("gl_"), N("webgl_"), N("_webgl_")} : GlslHasPrefix(name.v, prefix)
      isOpen == IF full.v.k = "array" THEN full.v.n = 0 ELSE FALSE
  IN IF isTaken \/ isOurs \/ isOpen THEN GlslMade(GlslBad(p, GlslLine(p), N("'") \o name.v \o N("' : the field can't be declared")), fields) ELSE IF found.p.error # Absent THEN GlslMade(found.p, fields)
     ELSE IF GlslSees(found.p, ",") THEN GlslFieldNames(GlslSkip(found.p), type, precision, all) ELSE GlslMade(found.p, all)
GlslStructAt(p) ==
  LET next == GlslSkip(p)
      isNamed == ~GlslSees(next, "{")
      name == GlslName(next)
      fields == GlslFields(GlslTake(IF isNamed THEN name.p ELSE next, "{"), <<>>)
      type == [k |-> "struct", name |-> IF isNamed THEN name.v ELSE <<>>, fields |-> fields.v, id |-> p.i]
  IN IF fields.p.error # Absent THEN GlslMade(fields.p, GlslNone) ELSE IF fields.v = <<>> THEN GlslMade(GlslBad(p, GlslLine(p), N("'struct' : a structure needs fields")), GlslNone) ELSE IF GlslDepthOf(type) > 4 THEN GlslMade(GlslBad(p, GlslLine(p), N("'struct' : structures are nested too deep")), GlslNone)
     ELSE GlslMade(IF isNamed THEN GlslDeclare(fields.p, GlslLine(p), name.v, [k |-> "struct", type |-> type]) ELSE fields.p, type)
GlslTypeAt(p) ==
  LET token == GlslPeek(p)
      type == IF token.v \in DOMAIN GlslTypesOf(p.version) THEN GlslTypesOf(p.version)[token.v] ELSE GlslFind(p, token.v).type
  IN IF GlslReads(p, N("struct")) THEN GlslStructAt(p) ELSE IF ~GlslIsTypeName(p, token) THEN GlslMade(GlslSyntax(p), GlslNone) ELSE IF p.version = 300 THEN GlslSuffixed(GlslSkip(p), type) ELSE GlslMade(GlslSkip(p), type)

\* Declarations. What a storage means for a stage: attribute, varying, output, uniform, or Absent where it can't be.
GlslWayOf(p, q) ==
  CASE q.storage = "uniform" -> "uniform"
    [] q.storage = "attribute" -> IF p.stage = "vertex" THEN "attribute" ELSE Absent
    [] q.storage = "varying" -> "varying"
    [] q.storage = "in" /\ p.version = 300 -> IF p.stage = "vertex" THEN "attribute" ELSE "varying"
    [] q.storage = "out" /\ p.version = 300 -> IF p.stage = "vertex" THEN "varying" ELSE "output"
    [] OTHER -> Absent
\* Whether a type can be shared in a way.
GlslIsShared(p, way, type, q) ==
  LET item == IF type.k = "array" THEN type.item ELSE type
      isPlain == type.k \in {"vec", "mat"} /\ type.of # "bool"
      isWholes == "int" \in Range(GlslParts(type)) \/ "uint" \in Range(GlslParts(type))
  IN CASE way = "uniform" -> TRUE
       [] way = "attribute" -> isPlain /\ (p.version = 300 \/ type.of = "float")
       [] way = "output" -> item.k = "vec" /\ item.of # "bool"
       [] p.version = 100 -> item.k \in {"vec", "mat"} /\ item.of = "float"
       [] OTHER -> ~GlslHasSampler(type) /\ "bool" \notin Range(GlslParts(type)) /\ (isWholes => q.interp = "flat") /\ ~(type.k = "array" /\ item.k = "struct")
\* Whether an expression may initialize a global variable ("GLSL ES Global Variable Initialization").
GlslIsGlobal(p, node) ==
  CASE node.k = "const" -> TRUE
    [] node.k = "load" -> ~GlslHasPrefix(node.name, N("gl_")) /\ ~(\E k \in DOMAIN p.vars : p.vars[k].name = node.name /\ p.vars[k].way \in {"attribute", "varying"}) /\ \A k \in DOMAIN node.place.steps : GlslIsGlobal(p, node.place.steps[k].n)
    [] node.k \in {"one", "pick"} -> GlslIsGlobal(p, node.a)
    [] node.k = "at" -> GlslIsGlobal(p, node.a) /\ GlslIsGlobal(p, node.step.n)
    [] node.k \in {"two", "product", "same", "and", "or", "xor", "comma"} -> GlslIsGlobal(p, node.a) /\ GlslIsGlobal(p, node.b)
    [] node.k = "choice" -> GlslIsGlobal(p, node.test) /\ GlslIsGlobal(p, node.a) /\ GlslIsGlobal(p, node.b)
    [] node.k = "cons" -> \A k \in DOMAIN node.args : GlslIsGlobal(p, node.args[k])
    [] node.k = "builtin" -> node.args[1].type.k # "sampler" /\ \A k \in DOMAIN node.args : GlslIsGlobal(p, node.args[k])
    [] OTHER -> FALSE
GlslStore(at, value) == [k |-> "store", at |-> at, value |-> value]
GlslZero(type) == LET parts == GlslParts(type) IN GlslConst(type, [k \in DOMAIN parts |-> <<IF parts[k] = "bool" THEN FALSE ELSE PosZero>>] \o <<>>)
\* A variable with its initializer, or Absent: [p, v], with the statements that give it its value. One without an initializer is zero ("Initialize variables").
GlslVariable(p, line, q, given, name, value) ==
  LET isGlobal == Len(p.scopes) = 2
      isOpen == given.k = "array" /\ (IF given.k = "array" THEN given.n = 0 ELSE FALSE)
      type == IF isOpen /\ value # Absent THEN value.type ELSE given
      way == GlslWayOf(p, q)
      isShared == q.storage # ""
      found == GlslPrecisionOf(p, line, type, q.precision)
      wrong(text) == GlslMade(GlslBad(p, line, N("'") \o name \o N("' : ") \o text), <<>>)
      size == GlslSize(type)
      room == IF way = "uniform" THEN [p |-> [found.p EXCEPT !.uni = @ + size], v |-> GlslSpan(p.uni + 1, size)] ELSE GlslRoom(found.p, type)
      entry == [k |-> "var", type |-> type, space |-> IF way = "uniform" THEN "uni" ELSE "mem", picks |-> room.v, canWrite |-> ~(isShared /\ (way \in {"uniform", "attribute"} \/ (way = "varying" /\ p.stage = "fragment"))), value |-> Absent, name |-> IF isGlobal THEN name ELSE <<>>]
      shared == [name |-> name, type |-> type, way |-> way, precision |-> found.v, space |-> entry.space, picks |-> entry.picks, layout |-> q.layout, isFlat |-> q.interp = "flat", isInvariant |-> q.isInvariant, isCentroid |-> q.isCentroid, line |-> line]
      isLayoutWrong == \E k \in DOMAIN q.layout : q.layout[k][1] # N("location") \/ q.layout[k][2] = Absent \/ way \notin {"attribute", "output"}
      fixed == [entry EXCEPT !.value = value.v]
  IN IF p.error # Absent THEN GlslMade(p, <<>>) ELSE IF type.k = "void" THEN wrong(N("a variable can't be void")) ELSE IF isOpen /\ value = Absent THEN wrong(N("the array needs a size")) ELSE IF found.p.error # Absent THEN GlslMade(found.p, <<>>)
     ELSE IF isShared /\ (~isGlobal \/ way = Absent) THEN wrong(N("the qualifier can't be here")) ELSE IF isShared /\ (q.isConst \/ value # Absent) THEN wrong(N("the variable can't have a value")) ELSE IF q.layout # <<>> /\ (~isShared \/ isLayoutWrong) THEN wrong(N("the layout can't be here"))
     ELSE IF (q.interp # "" \/ q.isCentroid \/ q.isInvariant) /\ way \notin (IF ~q.isInvariant \/ p.version = 100 THEN {"varying"} ELSE IF p.stage = "vertex" THEN {"varying"} ELSE {"output"}) THEN wrong(N("the qualifier can't be here"))
     ELSE IF way # "uniform" /\ GlslHasSampler(type) THEN wrong(N("samplers must be uniforms")) ELSE IF isShared /\ ~GlslIsShared(p, way, type, q) THEN wrong(N("the type can't be shared this way"))
     ELSE IF value # Absent /\ (IF value = Absent THEN FALSE ELSE value.type # type) THEN wrong(N("the initializer has another type")) ELSE IF value # Absent /\ p.version = 100 /\ GlslHasArray(type) THEN wrong(N("arrays can't have initializers"))
     ELSE IF q.isConst THEN IF value = Absent THEN wrong(N("a constant needs a value")) ELSE IF ~GlslIsConst(value) THEN wrong(N("the value isn't constant")) ELSE GlslMade(GlslDeclare(p, line, name, fixed), <<>>)
     ELSE IF isGlobal /\ (IF value = Absent THEN FALSE ELSE IF p.version = 300 THEN ~GlslIsConst(value) ELSE ~GlslIsGlobal(p, value)) THEN wrong(N("the value isn't constant"))
     ELSE LET made == GlslDeclare(room.p, line, name, entry) IN
          IF isShared THEN GlslMade([made EXCEPT !.vars = Append(@, shared)], <<>>) ELSE GlslMade(made, <<GlslStore(entry.picks, IF value = Absent THEN GlslZero(type) ELSE value)>>)
GlslDeclarators(p, q, type, list) ==
  LET line == GlslLine(p)
      name == GlslName(p)
      full == GlslSuffixed(name.p, type)
      value == GlslAssign(GlslSkip(full.p))
      isGiven == GlslSees(full.p, "=")
      made == GlslVariable(IF isGiven THEN value.p ELSE full.p, line, q, full.v, name.v, IF isGiven THEN value.v ELSE Absent)
      all == list \o made.v
  IN IF GlslSees(made.p, ",") THEN GlslDeclarators(GlslSkip(made.p), q, type, all) ELSE GlslMade(made.p, all)
\* precision, and the names of invariant.
GlslPrecisionAt(p) ==
  LET precision == GlslPeek(p)
      type == GlslTypeAt(GlslSkip(p))
      last == Len(p.precisions)
      isGood == type.v \in {GlslFloat, GlslInt} \/ type.v.k = "sampler"
  IN IF precision.v \notin GlslPrecisions \/ type.p.error # Absent \/ ~isGood THEN GlslMade(GlslSyntax(p), <<>>) ELSE GlslMade(GlslTake([type.p EXCEPT !.precisions[last] = (GlslPrecise(type.v) :> precision.v) @@ @], ";"), <<>>)
GlslInvariantAt(p) ==
  LET name == GlslName(p)
      at == GlslPlaceIn([k \in DOMAIN p.vars |-> p.vars[k].name], name.v)
      entry == GlslFind(p, name.v)
      isBuiltin == GlslHasPrefix(name.v, N("gl_")) /\ entry # Absent /\ name.v # N("gl_FrontFacing")
      isShared == IF at = 0 THEN FALSE ELSE p.vars[at].way = "output" \/ (p.vars[at].way = "varying" /\ ~(p.version = 300 /\ p.stage = "fragment"))
      next == IF at > 0 THEN [name.p EXCEPT !.vars[at].isInvariant = TRUE] ELSE [name.p EXCEPT !.invariants = @ \cup {name.v}]
  IN IF Len(p.scopes) # 2 \/ ~(isBuiltin \/ isShared) THEN GlslMade(GlslBad(p, GlslLine(p), N("'invariant' : the name isn't one that is shared")), <<>>) ELSE IF GlslSees(next, ",") THEN GlslInvariantAt(GlslSkip(next)) ELSE GlslMade(GlslTake(next, ";"), <<>>)
\* A block of uniforms, whose members the shader names alone, or as members of the instance.
GlslBlockAt(p, q) ==
  LET name == GlslName(p)
      fields == GlslFieldsOf(GlslTake(name.p, "{"), <<>>)
      type == [k |-> "struct", name |-> name.v, fields |-> fields.v, id |-> p.i]
      isNamed == ~GlslSees(fields.p, ";")
      instance == GlslName(fields.p)
      full == GlslSuffixed(instance.p, type)
      after == GlslTake(IF isNamed THEN full.p ELSE fields.p, ";")
      whole == IF isNamed THEN full.v ELSE type
      picks == GlslSpan(p.uni + 1, GlslSize(whole))
      Entry(of, at) == [k |-> "var", type |-> of, space |-> "uni", picks |-> at, canWrite |-> FALSE, value |-> Absent, name |-> name.v]
      From(k) == WebFold(LAMBDA sum, field : sum + GlslSize(field.type), 0, SubSeq(type.fields, 1, k - 1))
      Put(held, k) == GlslDeclare(held, GlslLine(p), type.fields[k].name, Entry(type.fields[k].type, SubSeq(picks, From(k) + 1, From(k) + GlslSize(type.fields[k].type))))
      named == IF isNamed THEN GlslDeclare(after, GlslLine(p), instance.v, Entry(whole, picks)) ELSE WebFold(Put, after, [k \in DOMAIN type.fields |-> k] \o <<>>)
      \* WebGL 2.0 leaves out the layouts shared and packed.
      known == {N("std140"), N("row_major"), N("column_major")}
      isOpen == IF whole.k = "array" THEN whole.n = 0 ELSE FALSE
      isTaken == \E k \in DOMAIN p.vars : p.vars[k].way = "block" /\ p.vars[k].name = name.v
      shared == [name |-> name.v, type |-> whole, way |-> "block", precision |-> <<>>, space |-> "uni", picks |-> picks, layout |-> p.blockLayout \o q.layout, isFlat |-> FALSE, isInvariant |-> FALSE, isCentroid |-> FALSE, line |-> GlslLine(p), instance |-> IF isNamed THEN instance.v ELSE <<>>]
  IN IF fields.p.error # Absent THEN GlslMade(fields.p, <<>>) ELSE IF fields.v = <<>> \/ isOpen \/ isTaken \/ GlslHasSampler(type) \/ \E k \in DOMAIN q.layout : q.layout[k][1] \notin known THEN GlslMade(GlslBad(p, GlslLine(p), N("'") \o name.v \o N("' : the block is wrong")), <<>>)
     ELSE GlslMade([named EXCEPT !.uni = @ + Len(picks), !.vars = Append(@, shared)], <<>>)
\* The members of a block can have a layout of their own.
GlslFieldsOf(p, fields) ==
  LET q == GlslQualifiers(p, GlslPlain)
      type == GlslTypeAt(q.p)
      names == GlslFieldNames(type.p, type.v, q.v.precision, fields)
      isPlain == [q.v EXCEPT !.precision = <<>>, !.layout = <<>>, !.storage = ""] = GlslPlain /\ q.v.storage \in {"", "uniform"} /\ \A k \in DOMAIN q.v.layout : q.v.layout[k][1] \in {N("row_major"), N("column_major")}
      all == [k \in DOMAIN names.v |-> IF k <= Len(fields) THEN names.v[k] ELSE [layout |-> q.v.layout] @@ names.v[k]] \o <<>>
  IN IF GlslSees(p, "}") THEN GlslMade(GlslSkip(p), fields) ELSE IF GlslReads(q.p, N("struct")) \/ ~isPlain THEN GlslMade(GlslSyntax(q.p), fields) ELSE IF names.p.error # Absent THEN names ELSE GlslFieldsOf(GlslTake(names.p, ";"), all)
GlslDeclaration(p) ==
  LET q == GlslQualifiers(p, GlslPlain)
      type == GlslTypeAt(q.p)
      isGlobal == Len(p.scopes) = 2
      made == GlslDeclarators(type.p, q.v, type.v, <<>>)
      isBlock == p.version = 300 /\ q.v.storage = "uniform" /\ isGlobal /\ GlslPeek(q.p).t = "id" /\ ~GlslIsTypeName(q.p, GlslPeek(q.p)) /\ GlslIs(GlslAt(p.ts, q.p.i + 1), "{")
      isFunction == isGlobal /\ GlslPeek(type.p).t = "id" /\ GlslIs(GlslAt(p.ts, type.p.i + 1), "(")
      isEmpty == GlslSees(type.p, ",")
      later == GlslDeclarators(GlslSkip(type.p), q.v, type.v, <<>>)
      isLayout == p.version = 300 /\ isGlobal /\ GlslSees(q.p, ";") /\ q.v.storage = "uniform"
  IN IF GlslReads(p, N("precision")) THEN GlslPrecisionAt(GlslSkip(p)) ELSE IF GlslReads(p, N("invariant")) /\ GlslAt(p.ts, p.i + 1).t = "id" /\ q.v = [GlslPlain EXCEPT !.isInvariant = TRUE] /\ ~GlslIsTypeName(q.p, GlslPeek(q.p)) THEN GlslInvariantAt(GlslSkip(p))
     ELSE IF q.p.error # Absent THEN GlslMade(q.p, <<>>) ELSE IF isLayout THEN GlslMade(GlslSkip([q.p EXCEPT !.blockLayout = @ \o q.v.layout]), <<>>) ELSE IF isBlock THEN GlslBlockAt(q.p, q.v) ELSE IF type.p.error # Absent THEN GlslMade(type.p, <<>>)
     ELSE IF isFunction THEN GlslFunctionAt(type.p, q.v, type.v) ELSE IF GlslSees(type.p, ";") THEN GlslMade(GlslSkip(type.p), <<>>) ELSE IF isEmpty THEN GlslMade(GlslTake(later.p, ";"), later.v) ELSE GlslMade(GlslTake(made.p, ";"), made.v)

\* Functions. Parameters are [name, type, way, isConst], and those of funcs [type, way, picks].
GlslParams(p, list) ==
  LET q == GlslQualifiers(p, GlslPlain)
      type == GlslTypeAt(q.p)
      isNamed == GlslPeek(type.p).t = "id"
      name == GlslName(type.p)
      full == GlslSuffixed(IF isNamed THEN name.p ELSE type.p, type.v)
      found == GlslPrecisionOf(full.p, GlslLine(p), full.v, q.v.precision)
      way == IF q.v.storage = "" THEN "in" ELSE q.v.storage
      isGood == way \in {"in", "out", "inout"} /\ ~(q.v.isConst /\ way # "in") /\ full.v.k # "void" /\ q.v.layout = <<>> /\ q.v.interp = "" /\ ~q.v.isInvariant /\ ~(way # "in" /\ GlslHasSampler(full.v)) /\ (IF full.v.k = "array" THEN full.v.n > 0 ELSE TRUE)
      all == Append(list, [name |-> IF isNamed THEN name.v ELSE <<>>, type |-> full.v, way |-> way, isConst |-> q.v.isConst])
  IN IF list = <<>> /\ GlslSees(p, ")") THEN GlslMade(GlslSkip(p), <<>>) ELSE IF list = <<>> /\ GlslReads(p, N("void")) /\ GlslIs(GlslAt(p.ts, p.i + 1), ")") THEN GlslMade([p EXCEPT !.i = @ + 2], <<>>)
     ELSE IF GlslReads(q.p, N("struct")) THEN GlslMade(GlslSyntax(q.p), list) ELSE IF found.p.error # Absent THEN GlslMade(found.p, list) ELSE IF ~isGood THEN GlslMade(GlslBad(p, GlslLine(p), N("a parameter is wrong")), list)
     ELSE IF GlslSees(found.p, ",") THEN GlslParams(GlslSkip(found.p), all) ELSE GlslMade(GlslTake(found.p, ")"), all)
GlslFunctionAt(p, q, type) ==
  LET line == GlslLine(p)
      name == GlslName(p)
      params == GlslParams(GlslSkip(name.p), <<>>)
      types == [k \in DOMAIN params.v |-> params.v[k].type] \o <<>>
      wrong(text) == GlslMade(GlslBad(p, line, N("'") \o name.v \o N("' : ") \o text), <<>>)
      found == GlslMatches(p, name.v, types)
      id == IF found = {} THEN Len(p.funcs) + 1 ELSE CHOOSE k \in found : TRUE
      old == p.funcs[id]
      precise == GlslPrecisionOf(p, line, type, q.precision)
      entry == GlslFind(p, name.v)
      Param(held, k) == LET room == GlslRoom(held.p, params.v[k].type) IN [p |-> room.p, v |-> Append(held.v, [type |-> params.v[k].type, way |-> params.v[k].way, picks |-> room.v])]
      made == WebFold(Param, GlslMade(params.p, <<>>), [k \in DOMAIN params.v |-> k] \o <<>>)
      func == [name |-> name.v, type |-> type, params |-> made.v, body |-> Absent, calls |-> {}, uses |-> {}]
      calls == GlslCallsOf(p)
      isBuiltin == name.v \in DOMAIN calls /\ (p.version = 300 \/ (IF name.v \in DOMAIN calls THEN GlslBuiltinType(p, name.v, calls[name.v], types) # Absent ELSE FALSE))
      isNew == found = {}
      listed == [made.p EXCEPT !.funcs = IF isNew THEN Append(@, func) ELSE [@ EXCEPT ![id].params = made.v]]
      Put(held, k) == IF params.v[k].name = <<>> THEN held ELSE GlslDeclare(held, line, params.v[k].name, [k |-> "var", type |-> params.v[k].type, space |-> "mem", picks |-> made.v[k].picks, canWrite |-> ~params.v[k].isConst /\ ~GlslHasSampler(params.v[k].type), value |-> Absent, name |-> <<>>])
      begun == WebFold(Put, [GlslEnter(GlslSkip(listed)) EXCEPT !.calls = {}, !.uses = {}, !.result = type], [k \in DOMAIN params.v |-> k] \o <<>>)
      body == GlslStatements(begun, <<>>)
      ended == [GlslLeave(body.p) EXCEPT !.funcs[id] = [@ EXCEPT !.body = body.v, !.calls = body.p.calls, !.uses = body.p.uses], !.calls = p.calls, !.uses = p.uses, !.result = Absent]
      areSame == [k \in DOMAIN old.params |-> old.params[k].way] = [k \in DOMAIN params.v |-> params.v[k].way] /\ old.type = type
      isMainWrong == name.v = N("main") /\ (types # <<>> \/ type.k # "void")
      isOurs == GlslIsKeyword(p, name.v) \/ \E prefix \in {N("gl_"), N("webgl_"), N("_webgl_")} : GlslHasPrefix(name.v, prefix)
  IN IF params.p.error # Absent THEN GlslMade(params.p, <<>>) ELSE IF precise.p.error # Absent THEN GlslMade(precise.p, <<>>) ELSE IF q.storage # "" \/ q.isConst \/ q.layout # <<>> \/ q.interp # "" \/ q.isInvariant THEN wrong(N("a function can't have the qualifier"))
     ELSE IF isMainWrong \/ isOurs THEN wrong(N("the function can't be declared")) ELSE IF entry # Absent THEN wrong(N("redefinition")) ELSE IF isBuiltin THEN wrong(N("built-in functions can't be redefined")) ELSE IF GlslHasSampler(type) \/ (p.version = 100 /\ GlslHasArray(type)) THEN wrong(N("the type can't be returned"))
     ELSE IF IF isNew THEN FALSE ELSE ~areSame THEN wrong(N("the declarations differ")) ELSE IF GlslSees(params.p, ";") THEN IF IF isNew \/ p.version = 100 THEN FALSE ELSE TRUE THEN wrong(N("the function is declared already")) ELSE GlslMade(GlslSkip(listed), <<>>)
     ELSE IF ~GlslSees(params.p, "{") THEN GlslMade(GlslSyntax(params.p), <<>>) ELSE IF IF isNew THEN FALSE ELSE old.body # Absent THEN wrong(N("the function has a body already")) ELSE GlslMade(ended, <<>>)

\* Statements: [k "store", at, value], [k "expr", value], [k "block", list], [k "if", test, a, b], [k "loop", test, next, body, isLate], which tests after the body if it is
\* late, [k "switch", value, starts, list], with the constants of the cases, or Absent for default, before some of its statements, [k "return", value],
\* [k "break"], [k "continue"] and [k "discard"].
GlslBlock(list) == IF Len(list) = 1 THEN list[1] ELSE [k |-> "block", list |-> list]
GlslStatements(p, list) ==
  LET one == GlslStatement(p) IN
  IF p.error # Absent THEN GlslMade(p, GlslBlock(list)) ELSE IF GlslSees(p, "}") THEN GlslMade(GlslSkip(p), GlslBlock(list)) ELSE GlslStatements(one.p, list \o one.v)
GlslScoped(p) == LET one == GlslStatement(GlslEnter(p)) IN GlslMade(GlslLeave(one.p), GlslBlock(one.v))
GlslIsDeclared(p) ==
  LET token == GlslPeek(p)
      isWord == token.t = "id"
  IN IF ~isWord THEN FALSE ELSE IF GlslIsTypeName(p, token) THEN ~GlslIs(GlslAt(p.ts, p.i + 1), "(") ELSE token.v \in DOMAIN GlslStorages \cup GlslPrecisions \cup {N("const"), N("precision"), N("struct"), N("invariant"), N("layout"), N("flat"), N("smooth"), N("centroid")}
\* A condition, which may declare a variable: [p, v], with [before, test].
GlslTestAt(p) ==
  LET line == GlslLine(p)
      type == GlslTypeAt(p)
      made == GlslDeclarators(type.p, GlslPlain, type.v, <<>>)
      value == GlslExpr(p)
      entry == made.p.scopes[Len(made.p.scopes)][GlslPeek(type.p).v]
      read == GlslLoad(made.p, entry)
      Checked(q, before, test) == IF q.error # Absent THEN GlslMade(q, [before |-> before, test |-> GlslBroken]) ELSE IF ~GlslIsScalar(test.type, "bool") THEN GlslMade(GlslBad(q, line, N("the condition isn't a boolean")), [before |-> before, test |-> test]) ELSE GlslMade(q, [before |-> before, test |-> test])
  IN IF GlslIsDeclared(p) THEN IF made.p.error # Absent THEN GlslMade(made.p, [before |-> <<>>, test |-> GlslBroken]) ELSE Checked(read.p, made.v, read.v) ELSE Checked(value.p, <<>>, value.v)
\* The address of the index of a loop that GLSL ES 1.00 allows, or Absent.
GlslIndexOf(begin, test, next) ==
  LET one == begin[1]
      at == one.at[1]
      Is(node) == IF node.k = "load" THEN node.place.picks = <<at>> /\ node.place.space = "mem" /\ node.place.steps = <<>> ELSE FALSE
      isBegun == IF Len(begin) # 1 THEN FALSE ELSE IF one.k # "store" THEN FALSE ELSE Len(one.at) = 1 /\ GlslIsConst(one.value) /\ GlslIsNumber(one.value.type)
      isTested == IF test.k \in {"two", "same"} THEN test.op \in {"<", ">", "<=", ">=", "==", "!="} /\ Is(test.a) /\ GlslIsConst(test.b) ELSE FALSE
      isMoved == CASE next.k = "step" -> Is(next.a) [] next.k = "assign" -> Is(next.a) /\ GlslIsConst(next.value) /\ (IF next.sum = Absent THEN FALSE ELSE next.sum.op \in {"+", "-"}) [] OTHER -> FALSE
  IN IF isBegun /\ isTested /\ isMoved THEN at ELSE Absent
GlslTrue == GlslConst(GlslBool, <<<<TRUE>>>>)
GlslForAt(p) ==
  LET line == GlslLine(p)
      start == GlslTake(GlslEnter(GlslSkip(p)), "(")
      begin == IF GlslIsDeclared(start) THEN GlslDeclaration(start) ELSE GlslStatement(start)
      test == IF GlslSees(begin.p, ";") THEN GlslMade(begin.p, [before |-> <<>>, test |-> GlslTrue]) ELSE GlslTestAt(begin.p)
      middle == GlslTake(test.p, ";")
      next == IF GlslSees(middle, ")") THEN GlslMade(middle, GlslTrue) ELSE GlslExpr(middle)
      at == GlslIndexOf(begin.v, test.v.test, next.v)
      inside == [GlslTake(next.p, ")") EXCEPT !.loops = Append(@, "loop"), !.indices = IF p.version = 300 THEN @ ELSE IF at = Absent THEN @ ELSE @ \cup {at}]
      \* The body has the scope of the loop.
      body == IF GlslSees(inside, "{") THEN GlslStatements(GlslSkip(inside), <<>>) ELSE GlslScoped(inside)
      ended == [GlslLeave(body.p) EXCEPT !.loops = p.loops, !.indices = p.indices]
      loop == [k |-> "loop", before |-> test.v.before, test |-> test.v.test, next |-> next.v, body |-> body.v, isLate |-> FALSE]
  IN IF next.p.error # Absent THEN GlslMade(next.p, <<>>) ELSE IF p.version = 100 /\ at = Absent THEN GlslMade(GlslBad(p, line, N("'for' : the loop isn't one of those that GLSL ES 1.00 has")), <<>>) ELSE GlslMade(ended, begin.v \o <<loop>>)
GlslSwitchAt(p) ==
  LET line == GlslLine(p)
      value == GlslExpr(GlslTake(GlslSkip(p), "("))
      begun == GlslEnter(GlslTake(GlslTake(value.p, ")"), "{"))
      cases == GlslCases([begun EXCEPT !.loops = Append(@, "switch")], value.v.type, <<>>, <<>>)
      isGood == GlslIsWhole(value.v.type) /\ (IF GlslIsWhole(value.v.type) THEN value.v.type.n = 1 ELSE FALSE)
  IN IF value.p.error # Absent THEN GlslMade(value.p, <<>>) ELSE IF ~isGood THEN GlslMade(GlslBad(p, line, N("'switch' : the value isn't an integer")), <<>>) ELSE IF cases.p.error # Absent THEN GlslMade(cases.p, <<>>)
     ELSE GlslMade([GlslLeave(cases.p) EXCEPT !.loops = p.loops], <<[k |-> "switch", value |-> value.v, starts |-> cases.v.starts, list |-> cases.v.list]>>)
\* starts has <<constant, place>> for each label, and list the statements.
GlslCases(p, type, starts, list) ==
  LET line == GlslLine(p)
      value == GlslExpr(GlslSkip(p))
      one == GlslStatement(p)
      isDefault == GlslReads(p, N("default"))
      label == IF isDefault THEN GlslMade(GlslSkip(p), Absent) ELSE GlslMade(value.p, IF value.p.error # Absent THEN Absent ELSE value.v.v[1][1])
      isGood == isDefault \/ (IF value.p.error # Absent THEN TRUE ELSE GlslIsConst(value.v) /\ value.v.type = type)
      isTaken == \E k \in DOMAIN starts : starts[k][1] = label.v
      \* A label must have a statement after it.
      isBare == starts # <<>> /\ (IF starts = <<>> THEN FALSE ELSE starts[Len(starts)][2] > Len(list))
  IN IF p.error # Absent THEN GlslMade(p, [starts |-> starts, list |-> list]) ELSE IF GlslSees(p, "}") THEN GlslMade(IF isBare THEN GlslSyntax(p) ELSE GlslSkip(p), [starts |-> starts, list |-> list])
     ELSE IF isDefault \/ GlslReads(p, N("case")) THEN IF ~isGood \/ (IF isGood THEN isTaken ELSE FALSE) THEN GlslMade(GlslBad(p, line, N("'case' : the label is wrong")), [starts |-> starts, list |-> list]) ELSE GlslCases(GlslTake(label.p, ":"), type, Append(starts, <<label.v, Len(list) + 1>>), list)
     ELSE IF starts = <<>> THEN GlslMade(GlslSyntax(p), [starts |-> starts, list |-> list]) ELSE GlslCases(one.p, type, starts, list \o (IF one.v = <<>> THEN <<GlslBlock(<<>>)>> ELSE one.v))
GlslReturnAt(p) ==
  LET line == GlslLine(p)
      next == GlslSkip(p)
      value == GlslExpr(next)
      wrong == GlslMade(GlslBad(p, line, N("'return' : the value doesn't fit the function")), <<>>)
  IN IF GlslSees(next, ";") THEN IF p.result.k = "void" THEN GlslMade(GlslSkip(next), <<[k |-> "return", value |-> Absent]>>) ELSE wrong
     ELSE IF value.p.error # Absent THEN GlslMade(value.p, <<>>) ELSE IF p.result.k = "void" \/ value.v.type # p.result THEN wrong ELSE GlslMade(GlslTake(value.p, ";"), <<[k |-> "return", value |-> value.v]>>)
GlslStatement(p) ==
  LET token == GlslPeek(p)
      next == GlslSkip(p)
      word == IF token.t = "id" THEN token.v ELSE <<>>
      block == GlslStatements(GlslEnter(next), <<>>)
      test == GlslExpr(GlslTake(next, "("))
      one == GlslScoped(GlslTake(test.p, ")"))
      hasElse == GlslReads(one.p, N("else"))
      other == IF hasElse THEN GlslScoped(GlslSkip(one.p)) ELSE GlslMade(one.p, GlslBlock(<<>>))
      held == GlslTestAt(GlslTake(GlslEnter(next), "("))
      during == GlslScoped([GlslTake(held.p, ")") EXCEPT !.loops = Append(@, "loop")])
      late == GlslScoped([next EXCEPT !.loops = Append(@, "loop")])
      until == GlslExpr(GlslTake(IF GlslReads(late.p, N("while")) THEN GlslSkip(late.p) ELSE GlslSyntax(late.p), "("))
      Loop(list, condition, body, isLate) == [k |-> "loop", before |-> list, test |-> condition, next |-> GlslTrue, body |-> body, isLate |-> isLate]
      value == GlslExpr(p)
      Wrong(text) == GlslMade(GlslBad(p, token.line, text), <<>>)
      Is(v) == IF v.p.error # Absent THEN TRUE ELSE GlslIsScalar(v.v.type, "bool")
      isNew == p.version = 300
  IN CASE p.error # Absent -> GlslMade(p, <<>>)
       [] GlslSees(p, "{") -> GlslMade(GlslLeave(block.p), <<block.v>>)
       [] GlslSees(p, ";") -> GlslMade(next, <<>>)
       [] word = N("if") -> IF ~Is(test) THEN Wrong(N("'if' : the condition isn't a boolean")) ELSE GlslMade(other.p, <<[k |-> "if", test |-> test.v, a |-> one.v, b |-> other.v]>>)
       [] word = N("for") -> GlslForAt(p)
       [] word \in {N("while"), N("do")} /\ ~isNew -> Wrong(N("GLSL ES 1.00 has only loops with for"))
       [] word = N("while") -> GlslMade([GlslLeave(during.p) EXCEPT !.loops = p.loops], <<Loop(held.v.before, held.v.test, during.v, FALSE)>>)
       [] word = N("do") -> IF ~Is(until) THEN Wrong(N("'while' : the condition isn't a boolean")) ELSE GlslMade([GlslTake(GlslTake(until.p, ")"), ";") EXCEPT !.loops = p.loops], <<Loop(<<>>, until.v, late.v, TRUE)>>)
       [] word = N("switch") /\ isNew -> GlslSwitchAt(p)
       [] word = N("return") -> GlslReturnAt(p)
       [] word = N("break") -> IF p.loops = <<>> THEN Wrong(N("'break' : there is no loop to leave")) ELSE GlslMade(GlslTake(next, ";"), <<[k |-> "break"]>>)
       [] word = N("continue") -> IF "loop" \notin Range(p.loops) THEN Wrong(N("'continue' : there is no loop to go on with")) ELSE GlslMade(GlslTake(next, ";"), <<[k |-> "continue"]>>)
       [] word = N("discard") -> IF p.stage # "fragment" THEN Wrong(N("'discard' : only fragment shaders have it")) ELSE GlslMade(GlslTake(next, ";"), <<[k |-> "discard"]>>)
       [] GlslIsDeclared(p) -> GlslDeclaration(p)
       [] OTHER -> GlslMade(GlslTake(value.p, ";"), <<[k |-> "expr", value |-> value.v]>>)

\* The built-in variables and constants (§7). Rows of a name, a type and whether the shader may write it.
GlslBuiltinRows(stage, version, buffers) ==
  CASE stage = "vertex" -> <<<<N("gl_Position"), GlslVec("float", 4), TRUE>>, <<N("gl_PointSize"), GlslFloat, TRUE>>>> \o (IF version = 300 THEN <<<<N("gl_VertexID"), GlslInt, FALSE>>, <<N("gl_InstanceID"), GlslInt, FALSE>>>> ELSE <<>>)
    [] OTHER -> <<<<N("gl_FragCoord"), GlslVec("float", 4), FALSE>>, <<N("gl_FrontFacing"), GlslBool, FALSE>>, <<N("gl_PointCoord"), GlslVec("float", 2), FALSE>>>>
                \o (IF version = 300 THEN <<<<N("gl_FragDepth"), GlslFloat, TRUE>>>> ELSE <<<<N("gl_FragColor"), GlslVec("float", 4), TRUE>>, <<N("gl_FragData"), GlslArray(GlslVec("float", 4), buffers), TRUE>>>>)
GlslOldLimits ==
  << <<N("gl_MaxVertexAttribs"), 16>>, <<N("gl_MaxVertexUniformVectors"), 256>>, <<N("gl_MaxVaryingVectors"), 15>>, <<N("gl_MaxVertexTextureImageUnits"), 16>>, <<N("gl_MaxCombinedTextureImageUnits"), 32>>, <<N("gl_MaxTextureImageUnits"), 16>>,
     <<N("gl_MaxFragmentUniformVectors"), 224>> >>
GlslNewLimits == SelectSeq(GlslOldLimits, LAMBDA row : row[1] # N("gl_MaxVaryingVectors")) \o << <<N("gl_MaxVertexOutputVectors"), 16>>, <<N("gl_MaxFragmentInputVectors"), 15>>, <<N("gl_MinProgramTexelOffset"), -8>>, <<N("gl_MaxProgramTexelOffset"), 7>> >>
GlslRangeType == [k |-> "struct", name |-> N("gl_DepthRangeParameters"), id |-> 0, fields |-> [i \in 1..3 |-> [name |-> <<N("near"), N("far"), N("diff")>>[i], type |-> GlslFloat, precision |-> N("highp")]] \o <<>>]
\* The state to parse the tokens of a shader with, for a number of draw buffers. The range of depths is the first thing in uni.
GlslStart(prepared, stage, buffers) ==
  LET version == prepared.version
      rows == GlslBuiltinRows(stage, version, buffers)
      limits == (IF version = 300 THEN GlslNewLimits ELSE GlslOldLimits) \o <<<<N("gl_MaxDrawBuffers"), buffers>>>>
      Entry(type, space, picks, canWrite, value, name) == [k |-> "var", type |-> type, space |-> space, picks |-> picks, canWrite |-> canWrite, value |-> value, name |-> name]
      Put(held, row) == [mem |-> held.mem + GlslSize(row[2]), names |-> (row[1] :> Entry(row[2], "mem", GlslSpan(held.mem + 1, GlslSize(row[2])), row[3], Absent, row[1])) @@ held.names]
      made == WebFold(Put, [mem |-> 0, names |-> <<>>], rows)
      fixed == WebFold(LAMBDA held, row : (row[1] :> Entry(GlslInt, "mem", <<>>, FALSE, <<<<NumFromInt(row[2])>>>>, row[1])) @@ held, <<>>, limits)
      names == (N("gl_DepthRange") :> Entry(GlslRangeType, "uni", <<1, 2, 3>>, FALSE, Absent, N("gl_DepthRange"))) @@ made.names @@ fixed
      high == N("highp")
      numbers == IF stage = "vertex" THEN (GlslPrecise(GlslFloat) :> high) @@ (GlslPrecise(GlslInt) :> high) ELSE GlslPrecise(GlslInt) :> N("mediump")
      defaults == numbers @@ (<<"float", "2d", FALSE>> :> N("lowp")) @@ (<<"float", "cube", FALSE>> :> N("lowp"))
  IN [ts |-> prepared.out, i |-> 1, longest |-> prepared.longest, version |-> version, stage |-> stage, extensions |-> prepared.extensions, error |-> Absent, scopes |-> <<names, <<>>>>, mem |-> made.mem, uni |-> 3, funcs |-> <<>>, vars |-> <<>>, inits |-> <<>>, calls |-> {}, uses |-> {}, result |-> Absent,
      loops |-> <<>>, indices |-> {}, precisions |-> <<defaults, <<>>>>, invariants |-> {}, blockLayout |-> <<>>, hasSlopes |-> FALSE, hasLooks |-> FALSE]
GlslGlobals(p) ==
  LET one == GlslDeclaration(p) IN
  IF p.error # Absent \/ p.i > Len(p.ts) THEN p ELSE IF GlslSees(p, ";") THEN GlslGlobals(GlslSkip(p)) ELSE GlslGlobals([one.p EXCEPT !.inits = @ \o one.v])
\* The functions that one reaches, itself only where it calls itself.
GlslReached(funcs, seen, next) == LET more == (UNION {funcs[k].calls : k \in next}) \ seen IN IF more = {} THEN seen ELSE GlslReached(funcs, seen \cup more, more)
\* A shader that is checked: [error] with a list of [line, text] in errors, or the whole state with main, the place of the function, and used, the shared names it needs.
GlslChecked(source, context, known, stage, buffers) ==
  LET prepared == GlslTokens(source, context, known)
      bad == SelectSeq(prepared.out, LAMBDA token : token.t = "bad")
      p == GlslGlobals(GlslStart(prepared, stage, buffers))
      mains == GlslMatches(p, N("main"), <<>>)
      main == CHOOSE k \in mains : TRUE
      reached == GlslReached(p.funcs, {}, {main})
      loops == {k \in DOMAIN p.funcs : k \in GlslReached(p.funcs, {}, {k})}
      bodiless == {k \in UNION {p.funcs[one].calls : one \in DOMAIN p.funcs} : p.funcs[k].body = Absent}
      used == p.uses \cup (UNION {p.funcs[k].uses : k \in reached \cup {main}})
      \* A fragment shader of GLSL ES 1.00 writes one of its two outputs.
      isTwice == N("gl_FragColor") \in used /\ N("gl_FragData") \in used
      Failed(errors) == [errors |-> errors]
      isHeadless == IF mains = {} THEN TRUE ELSE p.funcs[main].body = Absent
      outputs == GlslOutputError(p)
  IN IF prepared.errors # <<>> THEN Failed(prepared.errors) ELSE IF bad # <<>> THEN Failed(<<[line |-> bad[1].line, text |-> N("'") \o bad[1].v \o N("' : invalid character")]>>) ELSE IF p.error # Absent THEN Failed(<<p.error>>)
     ELSE IF stage = "fragment" /\ p.version = 300 /\ prepared.isSteady THEN Failed(<<[line |-> 0, text |-> N("#pragma STDGL invariant(all) is for vertex shaders")]>>)
     ELSE IF isHeadless THEN Failed(<<[line |-> 0, text |-> N("'main' : the shader needs the function")]>>) ELSE IF loops # {} THEN Failed(<<[line |-> 0, text |-> N("a function calls itself")]>>) ELSE IF bodiless # {} THEN Failed(<<[line |-> 0, text |-> N("a function that is called has no body")]>>)
     ELSE IF isTwice THEN Failed(<<[line |-> 0, text |-> N("gl_FragColor and gl_FragData can't both be used")]>>) ELSE IF outputs # Absent THEN Failed(<<outputs>>)
     ELSE [errors |-> <<>>, version |-> p.version, stage |-> stage, mem |-> p.mem, uni |-> p.uni, funcs |-> p.funcs, main |-> main, inits |-> p.inits, vars |-> IF prepared.isSteady /\ stage = "vertex" THEN [k \in DOMAIN p.vars |-> [p.vars[k] EXCEPT !.isInvariant = @ \/ p.vars[k].way = "varying"]] \o <<>> ELSE p.vars, used |-> used, invariants |-> IF prepared.isSteady THEN p.invariants \cup {N("gl_Position"), N("gl_PointSize")} ELSE p.invariants, hasSlopes |-> p.hasSlopes, hasLooks |-> p.hasLooks, builtins |-> [name \in {one \in DOMAIN p.scopes[1] : p.scopes[1][one].value = Absent} |-> p.scopes[1][name].picks]]
\* More than one output needs a location for each (GLSL ES 3.00 §4.3.8.2).
GlslLocationOf(one) == IF one.layout = <<>> THEN Absent ELSE one.layout[Len(one.layout)][2]
GlslOutputError(p) ==
  LET outputs == SelectSeq(p.vars, LAMBDA one : one.way = "output")
      Cells(one) == LET at == IF GlslLocationOf(one) = Absent THEN 0 ELSE GlslLocationOf(one) IN at..(at + (IF one.type.k = "array" THEN one.type.n ELSE 1) - 1)
      isOpen == Len(outputs) > 1 /\ \E k \in DOMAIN outputs : GlslLocationOf(outputs[k]) = Absent
      isTwice == \E j \in DOMAIN outputs, k \in DOMAIN outputs : j < k /\ Cells(outputs[j]) \cap Cells(outputs[k]) # {}
      isOut == \E k \in DOMAIN outputs : ~(Cells(outputs[k]) \subseteq 0..(GlMostColors - 1))
  IN IF p.stage = "fragment" /\ (isOpen \/ isTwice \/ isOut) THEN [line |-> 0, text |-> N("the locations of the outputs are wrong")] ELSE Absent
