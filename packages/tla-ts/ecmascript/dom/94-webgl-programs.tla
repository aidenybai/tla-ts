\* Shaders and programs of WebGL (WebGL 1.0 §5.14.9 and §5.14.10). A shader has the slots type, source, code, Absent before it is compiled, log and holders, the number
\* of the programs it is attached to. A program has
\*   shaders, the attached ones, bound, a function from the names of attributes to the indices that the page gives them, log and isValid
\*   made, the executable, or Absent after a link that failed, link, a mark of the last link, and values, the components of each uniform by the name of its variable
\*   asked, the varyings that transform feedback captures, and bindings, the binding point of each block.
\* An executable has the code of both shaders, attributes, each [name, type, location, picks], uniforms, each [name, type, size, variable, at], where at counts the
\* components before it in the variable, and varyings, each [from, to, isFlat].
\* A deleted program lives on while it is in use, and a deleted shader while a program has it.
GlIsInUse(s, v) == GlGet(s, Slots(s, v).context, GLenum.CURRENT_PROGRAM) = v
GlIsThere(s, v) == LET slots == Slots(s, v) IN ~slots.isDeleted \/ (IF "holders" \in DOMAIN slots THEN slots.holders > 0 ELSE GlIsInUse(s, v))
GlIsNamed(s, this, v) == IF v = Null THEN False ELSE Bool(GlOwns(s, this, v) /\ GlIsThere(s, v))
WebGLRenderingContextBase_isProgram(s, this, a) == Ok(s, GlIsNamed(s, this, a[1]))
WebGLRenderingContextBase_isShader(s, this, a) == Ok(s, GlIsNamed(s, this, a[1]))
WebGLRenderingContextBase_createShader(s, this, a) ==
  LET type == GlInt(a[1])
      made == GlMake(s, this, "WebGLShader", [type |-> type, source |-> <<>>, code |-> Absent, log |-> <<>>, holders |-> 0])
  IN IF type \notin {GLenum.VERTEX_SHADER, GLenum.FRAGMENT_SHADER} THEN GlFailNull(s, this, GLenum.INVALID_ENUM) ELSE Ok(made.s, made.v)
WebGLRenderingContextBase_createProgram(s, this, a) ==
  LET made == GlMake(s, this, "WebGLProgram", [shaders |-> <<>>, bound |-> <<>>, made |-> Absent, link |-> Null, log |-> <<>>, isValid |-> FALSE, values |-> <<>>, asked |-> [names |-> <<>>, mode |-> GLenum.INTERLEAVED_ATTRIBS], bindings |-> <<>>]) IN Ok(made.s, made.v)
GlUnheld(s, shader) == SetSlots(s, shader, [holders |-> Slots(s, shader).holders - 1])
\* Lets go of the shaders of a program that isn't there any more.
GlReleased(s, program) == IF program = Null THEN s ELSE IF GlIsThere(s, program) THEN s ELSE SetSlots(WebFold(GlUnheld, s, Slots(s, program).shaders), program, [shaders |-> <<>>])
WebGLRenderingContextBase_deleteShader(s, this, a) == Ok(IF a[1] = Null THEN s ELSE GlDelete(s, a[1]), Undefined)
WebGLRenderingContextBase_deleteProgram(s, this, a) == Ok(IF a[1] = Null THEN s ELSE GlReleased(GlDelete(s, a[1]), a[1]), Undefined)
WebGLRenderingContextBase_attachShader(s, this, a) ==
  LET shaders == Slots(s, a[1]).shaders
      type == Slots(s, a[2]).type
  IN IF ~GlIsThere(s, a[1]) \/ ~GlIsThere(s, a[2]) THEN GlFail(s, this, GLenum.INVALID_VALUE) ELSE IF \E k \in DOMAIN shaders : Slots(s, shaders[k]).type = type THEN GlFail(s, this, GLenum.INVALID_OPERATION)
     ELSE Ok(SetSlots(SetSlots(s, a[1], [shaders |-> Append(shaders, a[2])]), a[2], [holders |-> Slots(s, a[2]).holders + 1]), Undefined)
WebGLRenderingContextBase_detachShader(s, this, a) ==
  LET shaders == Slots(s, a[1]).shaders IN
  IF ~GlIsThere(s, a[1]) \/ ~GlIsThere(s, a[2]) THEN GlFail(s, this, GLenum.INVALID_VALUE) ELSE IF a[2] \notin Range(shaders) THEN GlFail(s, this, GLenum.INVALID_OPERATION)
  ELSE Ok(GlUnheld(SetSlots(s, a[1], [shaders |-> SelectSeq(shaders, LAMBDA one : one # a[2])]), a[2]), Undefined)
WebGLRenderingContextBase_getAttachedShaders(s, this, a) == IF ~GlIsThere(s, a[1]) THEN GlFailNull(s, this, GLenum.INVALID_VALUE) ELSE CreateArrayFromList(s, Slots(s, a[1]).shaders)
WebGLRenderingContextBase_shaderSource(s, this, a) == IF ~GlIsThere(s, a[1]) THEN GlFail(s, this, GLenum.INVALID_VALUE) ELSE Ok(SetSlots(s, a[1], [source |-> a[2].value]), Undefined)
WebGLRenderingContextBase_getShaderSource(s, this, a) == IF ~GlIsThere(s, a[1]) THEN GlFailNull(s, this, GLenum.INVALID_VALUE) ELSE Ok(s, Str(Slots(s, a[1]).source))
GlErrorText(error) == N("ERROR: 0:") \o IntUnits(error.line) \o N(": ") \o error.text \o N("\n")
\* The extensions of shading that #extension can name, which are those of the context that are on.
GlShading(s, this) == IF GlHas(s, this, "OES_standard_derivatives") THEN {N("GL_OES_standard_derivatives")} ELSE {}
WebGLRenderingContextBase_compileShader(s, this, a) ==
  LET slots == Slots(s, a[1])
      code == GlslChecked(slots.source, Slots(s, this).version, GlShading(s, this), IF slots.type = GLenum.VERTEX_SHADER THEN "vertex" ELSE "fragment", IF GlIsTwo(s, this) THEN GlMostColors ELSE 1)
      isGood == code.errors = <<>>
  IN IF ~GlIsThere(s, a[1]) THEN GlFail(s, this, GLenum.INVALID_VALUE) ELSE Ok(SetSlots(s, a[1], [code |-> IF isGood THEN code ELSE Absent, log |-> IF isGood THEN <<>> ELSE ConcatMap(code.errors, GlErrorText)]), Undefined)
WebGLRenderingContextBase_getShaderInfoLog(s, this, a) == IF ~GlIsThere(s, a[1]) THEN GlFailNull(s, this, GLenum.INVALID_VALUE) ELSE Ok(s, Str(Slots(s, a[1]).log))
WebGLRenderingContextBase_getProgramInfoLog(s, this, a) == IF ~GlIsThere(s, a[1]) THEN GlFailNull(s, this, GLenum.INVALID_VALUE) ELSE Ok(s, Str(Slots(s, a[1]).log))
WebGLRenderingContextBase_getShaderParameter(s, this, a) ==
  LET slots == Slots(s, a[1])
      name == GlInt(a[2])
  IN CASE ~GlIsThere(s, a[1]) -> GlFailNull(s, this, GLenum.INVALID_VALUE)
       [] name = GLenum.SHADER_TYPE -> Ok(s, IntV(slots.type))
       [] name = GLenum.DELETE_STATUS -> Ok(s, Bool(slots.isDeleted))
       [] name = GLenum.COMPILE_STATUS -> Ok(s, Bool(slots.code # Absent))
       [] OTHER -> GlFailNull(s, this, GLenum.INVALID_ENUM)
\* All floats are of single precision, and all integers of 32 bits.
WebGLRenderingContextBase_getShaderPrecisionFormat(s, this, a) ==
  LET isFloat == GlInt(a[2]) \in {GLenum.LOW_FLOAT, GLenum.MEDIUM_FLOAT, GLenum.HIGH_FLOAT}
      isInt == GlInt(a[2]) \in {GLenum.LOW_INT, GLenum.MEDIUM_INT, GLenum.HIGH_INT}
      made == WebAlloc(s, "WebGLShaderPrecisionFormat", IF isFloat THEN [rangeMin |-> 127, rangeMax |-> 127, precision |-> 23] ELSE [rangeMin |-> 31, rangeMax |-> 30, precision |-> 0])
  IN IF GlInt(a[1]) \notin {GLenum.VERTEX_SHADER, GLenum.FRAGMENT_SHADER} \/ ~(isFloat \/ isInt) THEN GlFailNull(s, this, GLenum.INVALID_ENUM) ELSE Ok(made.s, made.v)
WebGLShaderPrecisionFormat_get_rangeMin(s, this) == Ok(s, IntV(Slots(s, this).rangeMin))
WebGLShaderPrecisionFormat_get_rangeMax(s, this) == Ok(s, IntV(Slots(s, this).rangeMax))
WebGLShaderPrecisionFormat_get_precision(s, this) == Ok(s, IntV(Slots(s, this).precision))

\* Linking.
GlUsed(code, way) == SelectSeq(code.vars, LAMBDA one : one.way = way /\ one.name \in code.used)
GlDeclared(code, way) == SelectSeq(code.vars, LAMBDA one : one.way = way)
\* The active uniforms of a variable: one for each part that isn't a structure, and for an array of such parts.
GlLeaves(name, type, variable, at) ==
  LET item == type.item
      size == GlslSize(item)
      Field(k) == GlLeaves(name \o N(".") \o type.fields[k].name, type.fields[k].type, variable, at + WebFold(LAMBDA sum, field : sum + GlslSize(field.type), 0, SubSeq(type.fields, 1, k - 1)))
  IN CASE type.k = "struct" -> FoldLeftSeq([k \in DOMAIN type.fields |-> Field(k)] \o <<>>)
       [] type.k = "array" ->
            IF item.k = "struct" THEN FoldLeftSeq([k \in 1..type.n |-> GlLeaves(name \o N("[") \o IntUnits(k - 1) \o N("]"), item, variable, at + (k - 1) * size)] \o <<>>)
            ELSE <<[name |-> name \o N("[0]"), type |-> item, size |-> type.n, variable |-> variable, at |-> at]>>
       [] OTHER -> <<[name |-> name, type |-> type, size |-> 1, variable |-> variable, at |-> at]>>
\* What makes two types of different shaders the same, with the precisions of members or without them.
GlPlainType(type) == GlTypeIn(type, TRUE)
GlBareType(type) == GlTypeIn(type, FALSE)
GlTypeIn(type, isPrecise) ==
  CASE type.k = "struct" -> [name |-> type.name, fields |-> [k \in DOMAIN type.fields |-> [name |-> type.fields[k].name, type |-> GlTypeIn(type.fields[k].type, isPrecise), precision |-> IF isPrecise THEN type.fields[k].precision ELSE <<>>]] \o <<>>]
    [] type.k = "array" -> [item |-> GlTypeIn(type.item, isPrecise), n |-> type.n]
    [] OTHER -> [plain |-> type]
\* Whether variables fit into rows of four components ("Counting of Varyings and Uniforms", Appendix A §7 of GLSL ES 1.00).
GlRowsOf(type) ==
  CASE type.k = "array" -> LET one == GlRowsOf(type.item) IN [k \in DOMAIN one |-> <<one[k][1], one[k][2] * type.n>>] \o <<>>
    [] type.k = "struct" -> ConcatMap(type.fields, LAMBDA field : GlRowsOf(field.type))
    [] type.k = "mat" -> <<<<IF type.n = 2 /\ type.m = 2 THEN 4 ELSE type.m, type.n>>>>
    [] type.k = "sampler" -> <<<<1, 1>>>>
    [] OTHER -> <<<<type.n, 1>>>>
GlIsPacked(types, most) ==
  LET all == ConcatMap(types, GlRowsOf)
      Heights(width) == ConcatMap(all, LAMBDA row : IF row[1] = width THEN <<row[2]>> ELSE <<>>)
      Sum(list) == WebFold(LAMBDA sum, n : sum + n, 0, list)
      threes == Sum(Heights(3))
      rest == most - Sum(Heights(4)) - threes
      Two(free, n) == IF free[1] >= n THEN <<free[1] - n, free[2]>> ELSE <<free[1], free[2] - n>>
      pairs == WebFold(Two, <<rest, rest>>, Heights(2))
      One(free, n) == LET fitting == {k \in DOMAIN free : free[k] >= n} least == CHOOSE k \in fitting : \A other \in fitting : free[k] <= free[other] IN IF fitting = {} THEN [free EXCEPT ![1] = -1] ELSE [free EXCEPT ![least] = @ - n]
      ones == WebFold(One, <<pairs[1], pairs[1], pairs[2], pairs[2] + threes>>, Heights(1))
  IN rest >= 0 /\ (IF rest < 0 THEN FALSE ELSE \A k \in DOMAIN pairs : pairs[k] >= 0) /\ \A k \in DOMAIN ones : ones[k] >= 0
\* The locations of the attributes: [free, list, isGood], where those that the page or the shader gives come first.
GlColumns(type) == IF type.k = "mat" THEN type.n ELSE 1
GlPlaceAttributes(attributes, bound) ==
  LET Given(one) == IF GlslLocationOf(one) # Absent THEN GlslLocationOf(one) ELSE IF one.name \in DOMAIN bound THEN bound[one.name] ELSE Absent
      Put(held, one) == LET cells == held.at..(held.at + GlColumns(one.type) - 1) IN [free |-> held.free \ cells, list |-> Append(held.list, [name |-> one.name, type |-> one.type, location |-> held.at, picks |-> one.picks]), isGood |-> held.isGood /\ cells \subseteq held.free]
      First(free, count) == LET starts == {at \in free : at..(at + count - 1) \subseteq free} IN IF starts = {} THEN GlAttributes ELSE CHOOSE at \in starts : \A other \in starts : at <= other
      \* The larger ones first, so that they find room.
      others == SelectSeq(attributes, LAMBDA one : Given(one) = Absent)
      sorted == FoldLeftSeq([k \in 1..4 |-> SelectSeq(others, LAMBDA one : GlColumns(one.type) = 5 - k)] \o <<>>)
      fixed == WebFold(LAMBDA held, one : Put([at |-> Given(one)] @@ held, one), [free |-> 0..(GlAttributes - 1), list |-> <<>>, isGood |-> TRUE], SelectSeq(attributes, LAMBDA one : Given(one) # Absent))
  IN WebFold(LAMBDA held, one : Put([at |-> First(held.free, GlColumns(one.type))] @@ held, one), fixed, sorted)
GlNamed(list, name) == LET at == GlslPlaceIn([k \in DOMAIN list |-> list[k].name], name) IN IF at = 0 THEN Absent ELSE list[at]
\* Why two shaders can't be linked, as units, or Absent.
GlLinkError(vertex, fragment, placed) ==
  LET out == GlDeclared(vertex, "varying")
      in == GlUsed(fragment, "varying")
      isOld == vertex.version = 100
      uniforms == GlDeclared(vertex, "uniform")
      others == GlDeclared(fragment, "uniform")
      Quoted(name, text) == N("'") \o name \o N("' : ") \o text
      Varying(one) ==
        LET match == GlNamed(out, one.name) IN
        IF match = Absent THEN Quoted(one.name, N("the vertex shader doesn't declare the varying")) ELSE IF GlBareType(match.type) # GlBareType(one.type) THEN Quoted(one.name, N("the types of the varying differ"))
        ELSE IF match.isFlat # one.isFlat THEN Quoted(one.name, N("the interpolations differ")) ELSE IF isOld /\ match.isInvariant # one.isInvariant THEN Quoted(one.name, N("only one declaration is invariant")) ELSE <<>>
      Uniform(one) ==
        LET match == GlNamed(others, one.name) IN
        IF match = Absent THEN <<>> ELSE IF GlPlainType(match.type) # GlPlainType(one.type) THEN Quoted(one.name, N("the types of the uniform differ")) ELSE IF match.precision # one.precision THEN Quoted(one.name, N("the precisions of the uniform differ")) ELSE <<>>
      Types(list) == [k \in DOMAIN list |-> list[k].type] \o <<>>
      shared == SelectSeq(out, LAMBDA one : GlNamed(in, one.name) # Absent)
      problems == ConcatMap(in, Varying) \o ConcatMap(uniforms, Uniform)
      \* An invariant gl_FragCoord needs an invariant gl_Position, and gl_PointCoord an invariant gl_PointSize (§4.6.4).
      isLoose == isOld /\ ((N("gl_FragCoord") \in fragment.invariants /\ N("gl_Position") \notin vertex.invariants) \/ (N("gl_PointCoord") \in fragment.invariants /\ N("gl_PointSize") \notin vertex.invariants))
      builtins == {N("gl_FragCoord"), N("gl_FrontFacing"), N("gl_PointCoord")} \cap fragment.used
  IN CASE vertex.version # fragment.version -> N("the versions of the shaders differ")
       [] problems # <<>> -> problems
       [] isLoose -> N("only the fragment shader's built-in variable is invariant")
       [] ~placed.isGood -> N("the locations of the attributes overlap or are too many")
       [] ~GlIsPacked(Types(GlUsed(vertex, "uniform")), 256) -> N("the vertex shader has too many uniforms")
       [] ~GlIsPacked(Types(GlUsed(fragment, "uniform")), 224) -> N("the fragment shader has too many uniforms")
       [] ~GlIsPacked(Types(shared) \o (IF isOld THEN [k \in 1..Cardinality(builtins) |-> GlslFloat] \o <<>> ELSE <<>>), 15) -> N("there are too many varyings")
       [] OTHER -> GlslBlockError(vertex, fragment)
GlLinked(vertex, fragment, placed) ==
  LET first == GlUsed(vertex, "uniform")
      more == SelectSeq(GlUsed(fragment, "uniform"), LAMBDA one : GlNamed(first, one.name) = Absent)
      in == GlUsed(fragment, "varying")
      range == IF N("gl_DepthRange") \in vertex.used \cup fragment.used THEN GlLeaves(N("gl_DepthRange"), GlslRangeType, <<>>, 0) ELSE <<>>
      Of(one) == LET from == GlNamed(vertex.vars, one.name) IN [name |-> one.name, from |-> from.picks, to |-> one.picks, isFlat |-> one.isFlat]
  IN [vertex |-> vertex, fragment |-> fragment, attributes |-> placed.list, variables |-> first \o more, uniforms |-> ConcatMap(first \o more, LAMBDA one : GlLeaves(one.name, one.type, one.name, 0)) \o range,
      varyings |-> [k \in DOMAIN in |-> Of(in[k])] \o <<>>]
WebGLRenderingContextBase_linkProgram(s, this, a) ==
  LET slots == Slots(s, a[1])
      Code(type) == LET found == SelectSeq(slots.shaders, LAMBDA one : Slots(s, one).type = type) IN IF found = <<>> THEN Absent ELSE Slots(s, found[1]).code
      vertex == Code(GLenum.VERTEX_SHADER)
      fragment == Code(GLenum.FRAGMENT_SHADER)
      placed == GlPlaceAttributes(GlUsed(vertex, "attribute"), slots.bound)
      error == IF vertex = Absent \/ fragment = Absent THEN N("a program needs a vertex shader and a fragment shader that are compiled") ELSE GlLinkError(vertex, fragment, placed)
      captured == GlCaptured(s, this, vertex, slots.asked)
      made == [feedback |-> captured.list, mode |-> slots.asked.mode, blocks |-> GlBlocks(vertex, fragment)] @@ GlLinked(vertex, fragment, placed)
      values == WebFold(LAMBDA held, one : (one.name :> GlslZero(one.type).v) @@ held, <<>>, made.variables)
      whole == IF error # Absent THEN error ELSE captured.error
      link == GlMark(s)
  IN IF ~GlIsThere(s, a[1]) THEN GlFail(s, this, GLenum.INVALID_VALUE) ELSE IF GlIsCapturing(s, this, a[1]) THEN GlFail(s, this, GLenum.INVALID_OPERATION) ELSE IF whole # Absent THEN Ok(SetSlots(link.s, a[1], [made |-> Absent, link |-> link.v, log |-> whole \o N("\n"), isValid |-> FALSE]), Undefined)
     ELSE Ok(SetSlots(link.s, a[1], [made |-> made, link |-> link.v, log |-> <<>>, isValid |-> FALSE, values |-> values, bindings |-> Repeat(0, Len(made.blocks)) \o <<>>]), Undefined)
WebGLRenderingContextBase_validateProgram(s, this, a) ==
  LET slots == Slots(s, a[1]) IN IF ~GlIsThere(s, a[1]) THEN GlFail(s, this, GLenum.INVALID_VALUE) ELSE Ok(SetSlots(s, a[1], [isValid |-> slots.made # Absent]), Undefined)
WebGLRenderingContextBase_useProgram(s, this, a) ==
  LET old == GlGet(s, this, GLenum.CURRENT_PROGRAM)
      used == GlKeep(s, this, GLenum.CURRENT_PROGRAM :> a[1])
  IN IF GlIsSpent(s, a[1]) /\ ~(a[1] = old) THEN GlFail(s, this, GLenum.INVALID_OPERATION) ELSE IF GlIsCapturing(s, this, Absent) THEN GlFail(s, this, GLenum.INVALID_OPERATION) ELSE IF IF a[1] = Null THEN FALSE ELSE Slots(s, a[1]).made = Absent THEN GlFail(s, this, GLenum.INVALID_OPERATION)
     ELSE Ok(GlReleased(used.s, old), Undefined)
GlProgramFacts(s, this, program, name) ==
  LET slots == Slots(s, program)
      made == slots.made
      Of(list) == IntV(IF made = Absent THEN 0 ELSE Len(made[list]))
      isTwo == GlIsTwo(s, this)
  IN CASE name = GLenum.DELETE_STATUS -> Bool(slots.isDeleted)
       [] name = GLenum.LINK_STATUS -> Bool(made # Absent)
       [] name = GLenum.VALIDATE_STATUS -> Bool(slots.isValid)
       [] name = GLenum.ATTACHED_SHADERS -> IntV(Len(slots.shaders))
       [] name = GLenum.ACTIVE_ATTRIBUTES -> IF made = Absent THEN IntV(0) ELSE IntV(Len(GlActiveAttributes(made)))
       [] name = GLenum.ACTIVE_UNIFORMS -> IF made = Absent THEN IntV(0) ELSE IntV(Len(GlAllUniforms(made)))
       [] isTwo /\ name = GLenum.ACTIVE_UNIFORM_BLOCKS -> Of("blocks")
       [] isTwo /\ name = GLenum.TRANSFORM_FEEDBACK_VARYINGS -> Of("feedback")
       [] isTwo /\ name = GLenum.TRANSFORM_FEEDBACK_BUFFER_MODE -> IntV(IF made = Absent THEN slots.asked.mode ELSE made.mode)
       [] OTHER -> Absent
WebGLRenderingContextBase_getProgramParameter(s, this, a) ==
  LET fact == GlProgramFacts(s, this, a[1], GlInt(a[2])) IN IF ~GlIsThere(s, a[1]) THEN GlFailNull(s, this, GLenum.INVALID_VALUE) ELSE IF fact = Absent THEN GlFailNull(s, this, GLenum.INVALID_ENUM) ELSE Ok(s, fact)

\* Attributes and uniforms by name.
GlOurPrefixes == {N("gl_"), N("webgl_"), N("_webgl_")}
GlIsOurs(name) == \E prefix \in GlOurPrefixes : GlslHasPrefix(name, prefix)
\* A name can have the characters of GLSL alone ("Characters Outside the GLSL Source Character Set").
GlIsName(s, this, name) == Len(name) <= (IF GlIsTwo(s, this) THEN 1024 ELSE 256) /\ \A i \in DOMAIN name : name[i] \in (32..126) \ {34, 36, 39, 64, 96} \/ name[i] \in 9..13
WebGLRenderingContextBase_bindAttribLocation(s, this, a) ==
  LET index == CanvasWhole(a[2].value)
      name == a[3].value
  IN IF ~GlIsThere(s, a[1]) \/ ~GlIsName(s, this, name) THEN GlFail(s, this, GLenum.INVALID_VALUE) ELSE IF GlIsOurs(name) THEN GlFail(s, this, GLenum.INVALID_OPERATION) ELSE IF index >= GlAttributes THEN GlFail(s, this, GLenum.INVALID_VALUE)
     ELSE Ok(SetSlots(s, a[1], [bound |-> (name :> index) @@ Slots(s, a[1]).bound]), Undefined)
WebGLRenderingContextBase_getAttribLocation(s, this, a) ==
  LET made == Slots(s, a[1]).made
      found == GlNamed(made.attributes, a[2].value)
      Fail(error) == Ok(GlNote(s, this, error), IntV(-1))
  IN CASE Slots(s, this).loss # Absent -> Ok(s, IntV(-1))
       [] ~GlOwns(s, this, a[1]) -> Fail(GLenum.INVALID_OPERATION)
       [] ~GlIsThere(s, a[1]) -> Fail(GLenum.INVALID_VALUE)
       [] made = Absent -> Fail(GLenum.INVALID_OPERATION)
       [] ~GlIsName(s, this, a[2].value) -> Fail(GLenum.INVALID_VALUE)
       [] OTHER -> Ok(s, IntV(IF found = Absent \/ GlIsOurs(a[2].value) THEN -1 ELSE found.location))
GlInfo(s, name, type, size) == LET made == WebAlloc(s, "WebGLActiveInfo", [name |-> name, type |-> GlslGlType(type), size |-> size]) IN Ok(made.s, made.v)
WebGLActiveInfo_get_name(s, this) == Ok(s, Str(Slots(s, this).name))
WebGLActiveInfo_get_type(s, this) == Ok(s, IntV(Slots(s, this).type))
WebGLActiveInfo_get_size(s, this) == Ok(s, IntV(Slots(s, this).size))
GlActive(s, this, a, Infos(_)) ==
  LET made == Slots(s, a[1]).made
      list == IF made = Absent THEN <<>> ELSE Infos(made)
      index == CanvasWhole(a[2].value)
  IN IF ~GlIsThere(s, a[1]) \/ index >= Len(list) THEN GlFailNull(s, this, GLenum.INVALID_VALUE) ELSE LET one == list[index + 1] IN GlInfo(s, one.name, one.type, WebFieldOr(one, "size", 1))
\* The built-in inputs that the vertex shader reads are active too (§2.12.5 of OpenGL ES 3.0).
GlActiveAttributes(made) == made.attributes \o ConcatMap(<<N("gl_VertexID"), N("gl_InstanceID")>>, LAMBDA name : IF name \in made.vertex.used THEN <<[name |-> name, type |-> GlslInt]>> ELSE <<>>)
WebGLRenderingContextBase_getActiveAttrib(s, this, a) == GlActive(s, this, a, GlActiveAttributes)
WebGLRenderingContextBase_getActiveUniform(s, this, a) == GlActive(s, this, a, GlAllUniforms)
\* The name of an element and its number: the name without the index at its end, and the index, or Absent.
GlIndexAt(name) ==
  LET open == CHOOSE i \in 0..Len(name) : (i = 0 \/ (IF i = 0 THEN FALSE ELSE name[i] = 91)) /\ \A later \in (i + 1)..Len(name) : name[later] # 91
      digits == SubSeq(name, open + 1, Len(name) - 1)
      isGood == open > 0 /\ digits # <<>> /\ Len(digits) < 7 /\ name[IntegerMax(1, Len(name))] = 93 /\ \A i \in DOMAIN digits : digits[i] \in 48..57
  IN IF isGood THEN <<SubSeq(name, 1, open - 1), NumToInt(StrToNum(digits))>> ELSE Absent
\* The place of a uniform with a name: [row, element], or Absent.
GlUniformAt(uniforms, name) ==
  LET index == GlIndexAt(name)
      Row(units) == GlslPlaceIn([k \in DOMAIN uniforms |-> uniforms[k].name], units)
      first == N("[0]")
      plain == Row(name)
      whole == Row(name \o first)
      part == IF index = Absent THEN 0 ELSE Row(index[1] \o first)
  IN IF plain > 0 THEN [row |-> plain, element |-> 0] ELSE IF whole > 0 THEN [row |-> whole, element |-> 0] ELSE IF part = 0 THEN Absent ELSE IF index[2] < uniforms[part].size THEN [row |-> part, element |-> index[2]] ELSE Absent
WebGLRenderingContextBase_getUniformLocation(s, this, a) ==
  LET slots == Slots(s, a[1])
      name == a[2].value
      found == GlUniformAt(slots.made.uniforms, name)
      made == GlMake(s, this, "WebGLUniformLocation", [program |-> a[1], link |-> slots.link, row |-> found.row, element |-> found.element])
  IN CASE ~GlIsThere(s, a[1]) -> GlFailNull(s, this, GLenum.INVALID_VALUE)
       [] slots.made = Absent -> GlFailNull(s, this, GLenum.INVALID_OPERATION)
       [] ~GlIsName(s, this, name) -> GlFailNull(s, this, GLenum.INVALID_VALUE)
       [] GlIsOurs(name) \/ found = Absent -> Ok(s, Null)
       [] OTHER -> Ok(made.s, made.v)
WebGLRenderingContextBase_getUniform(s, this, a) ==
  LET slots == Slots(s, a[1])
      place == Slots(s, a[2])
      row == slots.made.uniforms[place.row]
      size == GlslSize(row.type)
      from == row.at + place.element * size
      parts == [k \in 1..size |-> slots.values[row.variable][from + k][1]] \o <<>>
      of == WebFieldOr(row.type, "of", "int")
      isOne == size = 1
  IN CASE ~GlIsThere(s, a[1]) -> GlFailNull(s, this, GLenum.INVALID_VALUE)
       [] slots.made = Absent -> GlFailNull(s, this, GLenum.INVALID_OPERATION)
       [] place.program # a[1] \/ place.link # slots.link -> GlFailNull(s, this, GLenum.INVALID_OPERATION)
       [] of = "bool" -> IF isOne THEN Ok(s, Bool(parts[1])) ELSE GlBooleans(s, parts)
       [] isOne -> Ok(s, Num(parts[1]))
       [] of = "float" -> GlArrayOf(s, parts, "Float32Array", "float32")
       [] of = "int" -> GlArrayOf(s, parts, "Int32Array", "int32")
       [] OTHER -> GlArrayOf(s, parts, "Uint32Array", "uint32")

\* Setting uniforms: count numbers of a kind for each element, where a matrix is asked for by its columns and rows.
GlUniformError(s, this, location, kind, shape, list) ==
  LET place == Slots(s, location)
      program == GlGet(s, this, GLenum.CURRENT_PROGRAM)
      row == Slots(s, program).made.uniforms[place.row]
      type == row.type
      size == GlslSize(type)
      isMatrix == shape.k = "mat"
      isFit ==
        CASE type.k = "sampler" -> kind = "int" /\ ~isMatrix /\ shape.n = 1
          [] type.k = "mat" -> shape = type
          [] OTHER -> ~isMatrix /\ shape.n = type.n /\ (type.of = kind \/ type.of = "bool")
  IN IF program = Null THEN GLenum.INVALID_OPERATION ELSE IF place.program # program \/ place.link # Slots(s, program).link \/ Slots(s, program).made = Absent THEN GLenum.INVALID_OPERATION
     ELSE IF Len(list) < GlslSize(shape) \/ Len(list) % GlslSize(shape) # 0 THEN GLenum.INVALID_VALUE ELSE IF ~isFit \/ (row.size = 1 /\ Len(list) > size) THEN GLenum.INVALID_OPERATION
     ELSE IF type.k = "sampler" /\ \E k \in DOMAIN list : IF list[k].k = "int" THEN list[k].i \notin 0..(GlUnits - 1) ELSE TRUE THEN GLenum.INVALID_VALUE ELSE Absent
GlSetUniform(s, this, location, kind, shape, list) ==
  LET error == GlUniformError(s, this, location, kind, shape, list)
      place == Slots(s, location)
      slots == Slots(s, place.program)
      row == slots.made.uniforms[place.row]
      size == GlslSize(row.type)
      from == row.at + place.element * size
      count == IntegerMin(Len(list), (row.size - place.element) * size)
      isBool == WebFieldOr(row.type, "of", "int") = "bool"
      old == slots.values[row.variable]
      new == [at \in DOMAIN old |-> IF at > from /\ at <= from + count THEN <<IF isBool THEN ~(NumIsZero(list[at - from]) \/ NumIsNaN(list[at - from])) ELSE list[at - from]>> ELSE old[at]] \o <<>>
  IN IF location = Null THEN Ok(s, Undefined) ELSE IF error # Absent THEN GlFail(s, this, error) ELSE Ok(SetSlots(s, place.program, [values |-> (row.variable :> new) @@ slots.values]), Undefined)
GlNumbersAfter(a) == [k \in 1..(Len(a) - 1) |-> a[k + 1].value] \o <<>>
GlSetOne(s, this, a, kind, n) == GlSetUniform(s, this, a[1], kind, GlslVec(kind, n), GlNumbersAfter(a))
WebGLRenderingContextBase_uniform1f(s, this, a) == GlSetOne(s, this, a, "float", 1)
WebGLRenderingContextBase_uniform2f(s, this, a) == GlSetOne(s, this, a, "float", 2)
WebGLRenderingContextBase_uniform3f(s, this, a) == GlSetOne(s, this, a, "float", 3)
WebGLRenderingContextBase_uniform4f(s, this, a) == GlSetOne(s, this, a, "float", 4)
WebGLRenderingContextBase_uniform1i(s, this, a) == GlSetOne(s, this, a, "int", 1)
WebGLRenderingContextBase_uniform2i(s, this, a) == GlSetOne(s, this, a, "int", 2)
WebGLRenderingContextBase_uniform3i(s, this, a) == GlSetOne(s, this, a, "int", 3)
WebGLRenderingContextBase_uniform4i(s, this, a) == GlSetOne(s, this, a, "int", 4)
WebGL2RenderingContextBase_uniform1ui(s, this, a) == GlSetOne(s, this, a, "uint", 1)
WebGL2RenderingContextBase_uniform2ui(s, this, a) == GlSetOne(s, this, a, "uint", 2)
WebGL2RenderingContextBase_uniform3ui(s, this, a) == GlSetOne(s, this, a, "uint", 3)
WebGL2RenderingContextBase_uniform4ui(s, this, a) == GlSetOne(s, this, a, "uint", 4)
\* The numbers of a list, where WebGL 2.0 takes a part of it: [isGood, list].
GlPartOfList(s, a, at) ==
  LET list == GlList(s, a[at])
      skipped == IF Len(a) > at THEN GlBytes(a[at + 1]) ELSE 0
      count == IF Len(a) > at + 1 THEN GlBytes(a[at + 2]) ELSE 0
      end == IF count = 0 THEN Len(list) ELSE skipped + count
  IN IF skipped > Len(list) \/ end > Len(list) THEN [isGood |-> FALSE, list |-> <<>>] ELSE [isGood |-> TRUE, list |-> IF skipped = 0 /\ end = Len(list) THEN list ELSE SubSeq(list, skipped + 1, end)]
GlSetUniforms(s, this, a, kind, n) == LET part == GlPartOfList(s, a, 2) IN IF a[1] # Null /\ ~part.isGood THEN GlFail(s, this, GLenum.INVALID_VALUE) ELSE GlSetUniform(s, this, a[1], kind, GlslVec(kind, n), part.list)
GlSetMatrix(s, this, a, n, m) ==
  LET part == GlPartOfList(s, a, 3)
      size == n * m
      \* The same by columns, where the page gives rows.
      turned == [k \in DOMAIN part.list |-> LET at == (k - 1) % size IN part.list[k - at + (at % m) * n + (at \div m)]] \o <<>>
      isTurned == a[2] = True
  IN IF a[1] = Null THEN Ok(s, Undefined) ELSE IF ~part.isGood \/ (isTurned /\ ~GlIsTwo(s, this)) THEN GlFail(s, this, GLenum.INVALID_VALUE) ELSE GlSetUniform(s, this, a[1], "float", GlslMat(n, m), IF isTurned /\ Len(part.list) % size = 0 THEN turned ELSE part.list)
WebGLRenderingContextOverloads_uniform1fv(s, this, a) == GlSetUniforms(s, this, a, "float", 1)
WebGLRenderingContextOverloads_uniform2fv(s, this, a) == GlSetUniforms(s, this, a, "float", 2)
WebGLRenderingContextOverloads_uniform3fv(s, this, a) == GlSetUniforms(s, this, a, "float", 3)
WebGLRenderingContextOverloads_uniform4fv(s, this, a) == GlSetUniforms(s, this, a, "float", 4)
WebGLRenderingContextOverloads_uniform1iv(s, this, a) == GlSetUniforms(s, this, a, "int", 1)
WebGLRenderingContextOverloads_uniform2iv(s, this, a) == GlSetUniforms(s, this, a, "int", 2)
WebGLRenderingContextOverloads_uniform3iv(s, this, a) == GlSetUniforms(s, this, a, "int", 3)
WebGLRenderingContextOverloads_uniform4iv(s, this, a) == GlSetUniforms(s, this, a, "int", 4)
WebGLRenderingContextOverloads_uniformMatrix2fv(s, this, a) == GlSetMatrix(s, this, a, 2, 2)
WebGLRenderingContextOverloads_uniformMatrix3fv(s, this, a) == GlSetMatrix(s, this, a, 3, 3)
WebGLRenderingContextOverloads_uniformMatrix4fv(s, this, a) == GlSetMatrix(s, this, a, 4, 4)
WebGL2RenderingContextOverloads_uniform1fv(s, this, a) == GlSetUniforms(s, this, a, "float", 1)
WebGL2RenderingContextOverloads_uniform2fv(s, this, a) == GlSetUniforms(s, this, a, "float", 2)
WebGL2RenderingContextOverloads_uniform3fv(s, this, a) == GlSetUniforms(s, this, a, "float", 3)
WebGL2RenderingContextOverloads_uniform4fv(s, this, a) == GlSetUniforms(s, this, a, "float", 4)
WebGL2RenderingContextOverloads_uniform1iv(s, this, a) == GlSetUniforms(s, this, a, "int", 1)
WebGL2RenderingContextOverloads_uniform2iv(s, this, a) == GlSetUniforms(s, this, a, "int", 2)
WebGL2RenderingContextOverloads_uniform3iv(s, this, a) == GlSetUniforms(s, this, a, "int", 3)
WebGL2RenderingContextOverloads_uniform4iv(s, this, a) == GlSetUniforms(s, this, a, "int", 4)
WebGL2RenderingContextOverloads_uniformMatrix2fv(s, this, a) == GlSetMatrix(s, this, a, 2, 2)
WebGL2RenderingContextOverloads_uniformMatrix3fv(s, this, a) == GlSetMatrix(s, this, a, 3, 3)
WebGL2RenderingContextOverloads_uniformMatrix4fv(s, this, a) == GlSetMatrix(s, this, a, 4, 4)
WebGL2RenderingContextBase_uniform1uiv(s, this, a) == GlSetUniforms(s, this, a, "uint", 1)
WebGL2RenderingContextBase_uniform2uiv(s, this, a) == GlSetUniforms(s, this, a, "uint", 2)
WebGL2RenderingContextBase_uniform3uiv(s, this, a) == GlSetUniforms(s, this, a, "uint", 3)
WebGL2RenderingContextBase_uniform4uiv(s, this, a) == GlSetUniforms(s, this, a, "uint", 4)
WebGL2RenderingContextBase_uniformMatrix2x3fv(s, this, a) == GlSetMatrix(s, this, a, 2, 3)
WebGL2RenderingContextBase_uniformMatrix2x4fv(s, this, a) == GlSetMatrix(s, this, a, 2, 4)
WebGL2RenderingContextBase_uniformMatrix3x2fv(s, this, a) == GlSetMatrix(s, this, a, 3, 2)
WebGL2RenderingContextBase_uniformMatrix3x4fv(s, this, a) == GlSetMatrix(s, this, a, 3, 4)
WebGL2RenderingContextBase_uniformMatrix4x2fv(s, this, a) == GlSetMatrix(s, this, a, 4, 2)
WebGL2RenderingContextBase_uniformMatrix4x3fv(s, this, a) == GlSetMatrix(s, this, a, 4, 3)
