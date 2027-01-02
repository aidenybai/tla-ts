\* Uniform blocks, the binding points with an index, and transform feedback of WebGL 2.0 (OpenGL ES 3.0 §2.12.6, §2.15 and §6.1). Each block has the layout std140, which
\* is one that the specification lets shared and packed have too.
\* A context has points, the list of [buffer, offset, size] for uniform buffers, where a size of 0 is the whole buffer, and feedback, its own transform feedback object
\* as a record, which is used where none is bound. Such a record is [points, isActive, isPaused, mode, program, written], with the vertices written so far in written.
GlMostPoints == 24
GlMostCaptures == 4
GlMostBlock == 16384
GlPointStart == [buffer |-> Null, offset |-> 0, size |-> 0]
GlFeedbackStart == [points |-> Repeat(GlPointStart, GlMostCaptures) \o <<>>, isActive |-> FALSE, isPaused |-> FALSE, mode |-> GLenum.POINTS, program |-> Null, written |-> 0]
GlUpTo(n, unit) == ((n + unit - 1) \div unit) * unit

\* The layout std140: the alignment and the size of a type, and the members of a structure as they are in a buffer: each leaf of GlLeaves with offset, stride, the
\* distance of the elements of an array, step, that of a matrix' vectors, and isRows.
GlAligned(type) == IF type.k = "vec" THEN CASE type.n = 1 -> 4 [] type.n = 2 -> 8 [] OTHER -> 16 ELSE 16
GlRoomOf(type, isRows) ==
  CASE type.k = "vec" -> 4 * type.n
    [] type.k = "mat" -> 16 * (IF isRows THEN type.m ELSE type.n)
    [] type.k = "array" -> type.n * GlUpTo(GlRoomOf(type.item, isRows), 16)
    [] OTHER -> GlUpTo(GlEndOf(type, isRows), 16)
GlIsByRows(layout, isRows) == WebFold(LAMBDA held, one : IF one[1] = N("row_major") THEN TRUE ELSE IF one[1] = N("column_major") THEN FALSE ELSE held, isRows, layout)
GlFieldRows(field, isRows) == GlIsByRows(WebFieldOr(field, "layout", <<>>), isRows)
GlFieldStarts(type, isRows) ==
  LET Next(held, field) == LET start == GlUpTo(held.end, GlAligned(field.type)) IN [end |-> start + GlRoomOf(field.type, GlFieldRows(field, isRows)), list |-> Append(held.list, start)] IN WebFold(Next, [end |-> 0, list |-> <<>>], type.fields)
GlEndOf(type, isRows) == GlFieldStarts(type, isRows).end
GlMembers(name, type, at, offset, isRows) ==
  LET starts == GlFieldStarts(type, isRows).list
      item == type.item
      stride == GlUpTo(GlRoomOf(item, isRows), 16)
      before(k) == WebFold(LAMBDA sum, field : sum + GlslSize(field.type), 0, SubSeq(type.fields, 1, k - 1))
      prefix == IF name = <<>> THEN <<>> ELSE name \o N(".")
      Leaf(units, of, size, distance) == <<[name |-> units, type |-> of, size |-> size, at |-> at, offset |-> offset, stride |-> distance, step |-> IF of.k = "mat" THEN 16 ELSE 0, isRows |-> of.k = "mat" /\ isRows]>>
  IN CASE type.k = "struct" -> FoldLeftSeq([k \in DOMAIN type.fields |-> GlMembers(prefix \o type.fields[k].name, type.fields[k].type, at + before(k), offset + starts[k], GlFieldRows(type.fields[k], isRows))] \o <<>>)
       [] type.k = "array" ->
            IF item.k = "struct" THEN FoldLeftSeq([k \in 1..type.n |-> GlMembers(name \o N("[") \o IntUnits(k - 1) \o N("]"), item, at + (k - 1) * GlslSize(item), offset + (k - 1) * stride, isRows)] \o <<>>) ELSE Leaf(name \o N("[0]"), item, type.n, stride)
       [] OTHER -> Leaf(name, type, 1, 0)
\* The blocks of a program, one for each element of an array of blocks: [name, base, size, members, element, users], where users tells of both shaders.
GlBlocks(vertex, fragment) ==
  LET first == GlDeclared(vertex, "block")
      more == SelectSeq(GlDeclared(fragment, "block"), LAMBDA one : GlNamed(first, one.name) = Absent)
      Of(one) ==
        LET isMany == one.type.k = "array"
            type == IF isMany THEN one.type.item ELSE one.type
            isRows == GlIsByRows(one.layout, FALSE)
            members == GlMembers(IF one.instance = <<>> THEN <<>> ELSE one.name, type, 0, 0, isRows)
            size == GlEndOf(type, isRows)
            users == <<GlNamed(first, one.name) # Absent, GlNamed(GlDeclared(fragment, "block"), one.name) # Absent>>
            One(k) == [name |-> IF isMany THEN one.name \o N("[") \o IntUnits(k - 1) \o N("]") ELSE one.name, base |-> one.name, size |-> size, members |-> members, element |-> k - 1, users |-> users]
        IN [k \in 1..(IF isMany THEN one.type.n ELSE 1) |-> One(k)] \o <<>>
  IN IF vertex = Absent \/ fragment = Absent THEN <<>> ELSE ConcatMap(first \o more, Of)
\* All active uniforms, where those of blocks come last, with the number of the block in block.
GlAllUniforms(made) ==
  made.uniforms \o FoldLeftSeq([k \in DOMAIN made.blocks |-> LET one == made.blocks[k] IN IF one.element > 0 THEN <<>> ELSE [i \in DOMAIN one.members |-> [block |-> k - 1] @@ one.members[i]] \o <<>>] \o <<>>)
\* Why the blocks of two shaders can't be linked, or Absent.
GlslBlockError(vertex, fragment) ==
  LET first == GlDeclared(vertex, "block")
      second == GlDeclared(fragment, "block")
      all == GlBlocks(vertex, fragment)
      Is(one) == LET match == GlNamed(second, one.name) IN IF match = Absent THEN TRUE ELSE GlPlainType(match.type) = GlPlainType(one.type) /\ GlIsByRows(match.layout, FALSE) = GlIsByRows(one.layout, FALSE) /\ (match.instance = <<>>) = (one.instance = <<>>)
      Count(k) == Len(SelectSeq(all, LAMBDA one : one.users[k]))
  IN IF first = <<>> /\ second = <<>> THEN Absent ELSE IF \E k \in DOMAIN first : ~Is(first[k]) THEN N("the declarations of a uniform block differ")
     ELSE IF Count(1) > 12 \/ Count(2) > 12 \/ Len(all) > GlMostPoints THEN N("there are too many uniform blocks") ELSE IF \E k \in DOMAIN all : all[k].size > GlMostBlock THEN N("a uniform block is too large") ELSE Absent
\* The bytes that a point gives: [block, offset, size], or none.
GlPointRoom(s, point) ==
  IF point.buffer = Null THEN [offset |-> 0, size |-> -1] ELSE LET block == Slots(s, point.buffer).block rest == IntegerMax(0, block.size - point.offset) IN [block |-> block, offset |-> point.offset, size |-> IF point.size = 0 THEN rest ELSE IntegerMin(rest, point.size)]
GlBlockPoint(s, this, slots, k) == GlPointRoom(s, Slots(s, this).points[slots.bindings[k] + 1])
GlMemberLane(room, member, element, part) ==
  LET type == member.type
      column == IF type.k = "mat" THEN part \div type.m ELSE 0
      row == IF type.k = "mat" THEN part % type.m ELSE part
      at == room.offset + member.offset + element * member.stride + (IF member.isRows THEN row * member.step + 4 * column ELSE column * member.step + 4 * row)
      bytes == BlockBytes(room.block, at, 4)
      n == RawBytesToNumeric(CASE type.of = "float" -> "float32" [] type.of = "int" -> "int32" [] OTHER -> "uint32", bytes, TRUE).value
  IN <<IF type.of = "bool" THEN ~NumIsZero(n) ELSE n>>
GlBlockValues(s, this, slots, code, uni) ==
  LET blocks == slots.made.blocks
      Put(held, k) ==
        LET one == blocks[k]
            own == GlNamed(code.vars, one.base)
            room == GlBlockPoint(s, this, slots, k)
            size == GlslSize(IF own.type.k = "array" THEN own.type.item ELSE own.type)
            start == own.picks[1] - 1 + one.element * size
            Member(uniforms, member) ==
              LET per == GlslSize(member.type) IN WebFold(LAMBDA all, n : [all EXCEPT ![start + member.at + n] = GlMemberLane(room, member, (n - 1) \div per, (n - 1) % per)], uniforms, GlslSpan(1, per * member.size))
        IN IF ~one.users[IF code.stage = "vertex" THEN 1 ELSE 2] \/ one.base \notin code.used THEN held ELSE WebFold(Member, held, one.members)
  IN WebFold(Put, uni, GlslSpan(1, Len(blocks)))
\* A buffer that transform feedback may write to can't be used while it's also bound elsewhere ("Preventing undefined behavior with Transform Feedback"). Browsers
\* refuse every use while an active transform feedback object has it, even one that is paused and no longer bound. captors counts those objects.
GlFed(s, this) == LET points == GlFeedback(s, this).points IN {points[i].buffer : i \in DOMAIN points} \ {Null}
GlIsElsewhere(s, this, buffer) ==
  LET list == GlArrays(s, this).list
      points == Slots(s, this).points
  IN \/ \E target \in DOMAIN GlBindingsOf(s, this) \ {GLenum.TRANSFORM_FEEDBACK_BUFFER} : GlBuffer(s, this, target) = buffer
     \/ \E i \in DOMAIN list : list[i].buffer = buffer
     \/ \E i \in DOMAIN points : points[i].buffer = buffer
GlIsTangled(s, this, buffer) == IF ~GlIsTwo(s, this) \/ buffer = Null THEN FALSE ELSE Slots(s, buffer).captors > 0 \/ (buffer \in GlFed(s, this) /\ GlIsElsewhere(s, this, buffer))
GlCaptorsChanged(s, this, change) == WebFold(LAMBDA held, buffer : SetSlots(held, buffer, [captors |-> Slots(held, buffer).captors + change]), s, SetToSeqFrom(GlFed(s, this), <<>>))
\* A block whose buffer is missing or too small makes a draw fail, and so does a buffer that transform feedback may write to.
GlBlockErrorOf(s, this, slots) ==
  LET blocks == slots.made.blocks
      list == GlArrays(s, this).list
      read == {list[i].buffer : i \in {k \in DOMAIN list : list[k].isEnabled}} \cup {Slots(s, this).points[slots.bindings[k] + 1].buffer : k \in DOMAIN blocks}
  IN IF Slots(s, this).version = 1 THEN Absent ELSE IF \E k \in DOMAIN blocks : GlBlockPoint(s, this, slots, k).size < blocks[k].size THEN GLenum.INVALID_OPERATION ELSE IF \E buffer \in read : GlIsTangled(s, this, buffer) THEN GLenum.INVALID_OPERATION
     ELSE IF GlIsCapturing(s, this, Absent) /\ \E buffer \in GlFed(s, this) : GlIsElsewhere(s, this, buffer) THEN GLenum.INVALID_OPERATION ELSE Absent
WebGL2RenderingContextBase_getUniformBlockIndex(s, this, a) ==
  LET made == Slots(s, a[1]).made
      at == GlslPlaceIn([k \in DOMAIN made.blocks |-> made.blocks[k].name], a[2].value)
      Lacking(error) == Ok(GlNote(s, this, error), Num(GlOnes))
  IN IF ~GlIsThere(s, a[1]) THEN Lacking(GLenum.INVALID_VALUE) ELSE IF made = Absent THEN Lacking(GLenum.INVALID_OPERATION) ELSE Ok(s, IF at = 0 THEN Num(GlOnes) ELSE IntV(at - 1))
WebGL2RenderingContextBase_getActiveUniformBlockName(s, this, a) ==
  LET made == Slots(s, a[1]).made index == CanvasWhole(a[2].value) IN
  IF ~GlIsThere(s, a[1]) THEN GlFailNull(s, this, GLenum.INVALID_VALUE) ELSE IF made = Absent THEN GlFailNull(s, this, GLenum.INVALID_OPERATION) ELSE IF index >= Len(made.blocks) THEN GlFailNull(s, this, GLenum.INVALID_VALUE) ELSE Ok(s, Str(made.blocks[index + 1].name))
WebGL2RenderingContextBase_uniformBlockBinding(s, this, a) ==
  LET slots == Slots(s, a[1])
      index == CanvasWhole(a[2].value)
      point == CanvasWhole(a[3].value)
  IN IF ~GlIsThere(s, a[1]) THEN GlFail(s, this, GLenum.INVALID_VALUE) ELSE IF slots.made = Absent \/ point >= GlMostPoints THEN GlFail(s, this, GLenum.INVALID_VALUE) ELSE IF index >= Len(slots.made.blocks) THEN GlFail(s, this, GLenum.INVALID_VALUE)
     ELSE Ok(SetSlots(s, a[1], [bindings |-> [slots.bindings EXCEPT ![index + 1] = point]]), Undefined)
WebGL2RenderingContextBase_getActiveUniformBlockParameter(s, this, a) ==
  LET slots == Slots(s, a[1])
      index == CanvasWhole(a[2].value)
      name == GlInt(a[3])
      block == slots.made.blocks[index + 1]
      all == GlAllUniforms(slots.made)
      first == CHOOSE k \in DOMAIN slots.made.blocks : slots.made.blocks[k].base = block.base /\ slots.made.blocks[k].element = 0
      own == SelectSeq(GlslSpan(1, Len(all)), LAMBDA k : WebFieldOr(all[k], "block", -1) = first - 1)
  IN CASE ~GlIsThere(s, a[1]) -> GlFailNull(s, this, GLenum.INVALID_VALUE)
       [] slots.made = Absent -> GlFailNull(s, this, GLenum.INVALID_OPERATION)
       [] index >= Len(slots.made.blocks) -> GlFailNull(s, this, GLenum.INVALID_VALUE)
       [] name = GLenum.UNIFORM_BLOCK_BINDING -> Ok(s, IntV(slots.bindings[index + 1]))
       [] name = GLenum.UNIFORM_BLOCK_DATA_SIZE -> Ok(s, IntV(block.size))
       [] name = GLenum.UNIFORM_BLOCK_ACTIVE_UNIFORMS -> Ok(s, IntV(Len(own)))
       [] name = GLenum.UNIFORM_BLOCK_ACTIVE_UNIFORM_INDICES -> GlArrayOf(s, GlNumbers([i \in DOMAIN own |-> own[i] - 1] \o <<>>), "Uint32Array", "uint32")
       [] name = GLenum.UNIFORM_BLOCK_REFERENCED_BY_VERTEX_SHADER -> Ok(s, Bool(block.users[1]))
       [] name = GLenum.UNIFORM_BLOCK_REFERENCED_BY_FRAGMENT_SHADER -> Ok(s, Bool(block.users[2]))
       [] OTHER -> GlFailNull(s, this, GLenum.INVALID_ENUM)
WebGL2RenderingContextBase_getUniformIndices(s, this, a) ==
  LET made == Slots(s, a[1]).made
      names == [k \in DOMAIN a[2] |-> a[2][k].value] \o <<>>
      all == GlAllUniforms(made)
      At(name) == LET plain == GlslPlaceIn([k \in DOMAIN all |-> all[k].name], name) IN IF plain > 0 THEN plain ELSE GlslPlaceIn([k \in DOMAIN all |-> all[k].name], name \o N("[0]"))
  IN IF ~GlIsThere(s, a[1]) THEN GlFailNull(s, this, GLenum.INVALID_VALUE) ELSE IF made = Absent THEN GlFailNull(s, this, GLenum.INVALID_OPERATION) ELSE CreateArrayFromList(s, [k \in DOMAIN names |-> IF At(names[k]) = 0 THEN Num(GlOnes) ELSE IntV(At(names[k]) - 1)] \o <<>>)
WebGL2RenderingContextBase_getActiveUniforms(s, this, a) ==
  LET made == Slots(s, a[1]).made
      indices == [k \in DOMAIN a[2] |-> CanvasWhole(a[2][k].value)] \o <<>>
      all == GlAllUniforms(made)
      name == GlInt(a[3])
      Of(Fact(_)) == CreateArrayFromList(s, [k \in DOMAIN indices |-> Fact(all[indices[k] + 1])] \o <<>>)
      Field(key) == Of(LAMBDA one : IntV(WebFieldOr(one, key, -1)))
  IN CASE ~GlIsThere(s, a[1]) -> GlFailNull(s, this, GLenum.INVALID_VALUE)
       [] made = Absent -> GlFailNull(s, this, GLenum.INVALID_OPERATION)
       [] \E k \in DOMAIN indices : indices[k] >= Len(all) -> GlFailNull(s, this, GLenum.INVALID_VALUE)
       [] name = GLenum.UNIFORM_TYPE -> Of(LAMBDA one : IntV(GlslGlType(one.type)))
       [] name = GLenum.UNIFORM_SIZE -> Field("size")
       [] name = GLenum.UNIFORM_BLOCK_INDEX -> Field("block")
       [] name = GLenum.UNIFORM_OFFSET -> Field("offset")
       [] name = GLenum.UNIFORM_ARRAY_STRIDE -> Field("stride")
       [] name = GLenum.UNIFORM_MATRIX_STRIDE -> Field("step")
       [] name = GLenum.UNIFORM_IS_ROW_MAJOR -> Of(LAMBDA one : Bool(WebFieldOr(one, "isRows", FALSE)))
       [] OTHER -> GlFailNull(s, this, GLenum.INVALID_ENUM)

\* Transform feedback objects.
GlFeedbackName == GLenum.TRANSFORM_FEEDBACK_BINDING
GlFeedback(s, this) == LET slots == Slots(s, this) IN IF slots.version = 1 THEN GlFeedbackStart ELSE IF slots.state[GlFeedbackName] = Null THEN slots.feedback ELSE Slots(s, slots.state[GlFeedbackName]).feedback
GlPutFeedback(s, this, feedback) == LET bound == GlGet(s, this, GlFeedbackName) IN SetSlots(s, IF bound = Null THEN this ELSE bound, [feedback |-> feedback])
\* Whether transform feedback runs, with a program or with any, which is Absent.
GlIsCapturing(s, this, program) == LET feedback == GlFeedback(s, this) IN feedback.isActive /\ (program = Absent => ~feedback.isPaused) /\ (program = Absent \/ feedback.program = program)
WebGL2RenderingContextBase_createTransformFeedback(s, this, a) == LET made == GlMake(s, this, "WebGLTransformFeedback", [isBound |-> FALSE, feedback |-> GlFeedbackStart]) IN Ok(made.s, made.v)
WebGL2RenderingContextBase_isTransformFeedback(s, this, a) == Ok(s, GlIsKnown(s, this, a[1]))
WebGL2RenderingContextBase_deleteTransformFeedback(s, this, a) ==
  IF ~GlIsLive(s, a[1]) THEN Ok(s, Undefined) ELSE IF Slots(s, a[1]).feedback.isActive THEN GlFail(s, this, GLenum.INVALID_OPERATION) ELSE IF GlGet(s, this, GlFeedbackName) = a[1] THEN GlKeep(GlDelete(s, a[1]), this, GlFeedbackName :> Null) ELSE Ok(GlDelete(s, a[1]), Undefined)
WebGL2RenderingContextBase_bindTransformFeedback(s, this, a) ==
  IF GlInt(a[1]) # GLenum.TRANSFORM_FEEDBACK THEN GlFail(s, this, GLenum.INVALID_ENUM) ELSE IF GlIsSpent(s, a[2]) \/ GlIsCapturing(s, this, Absent) THEN GlFail(s, this, GLenum.INVALID_OPERATION)
  ELSE GlKeep(IF a[2] = Null THEN s ELSE SetSlots(s, a[2], [isBound |-> TRUE]), this, GlFeedbackName :> a[2])
WebGL2RenderingContextBase_transformFeedbackVaryings(s, this, a) ==
  LET names == [k \in DOMAIN a[2] |-> a[2][k].value] \o <<>>
      mode == GlInt(a[3])
  IN IF mode \notin {GLenum.INTERLEAVED_ATTRIBS, GLenum.SEPARATE_ATTRIBS} THEN GlFail(s, this, GLenum.INVALID_ENUM) ELSE IF ~GlIsThere(s, a[1]) \/ (mode = GLenum.SEPARATE_ATTRIBS /\ Len(names) > GlMostCaptures) THEN GlFail(s, this, GLenum.INVALID_VALUE)
     ELSE Ok(SetSlots(s, a[1], [asked |-> [names |-> names, mode |-> mode]]), Undefined)
\* What a link keeps of the names to capture: [error, list], where the list has [name, type, size, picks].
GlCaptured(s, this, vertex, asked) ==
  LET outs == GlDeclared(vertex, "varying")
      One(name) ==
        LET index == GlIndexAt(name)
            own == GlNamed(outs, name)
            whole == IF index = Absent THEN Absent ELSE GlNamed(outs, index[1])
            size == GlslSize(whole.type.item)
            Built(type) == [name |-> name, type |-> type, size |-> 1, picks |-> vertex.builtins[name]]
        IN CASE name = N("gl_Position") -> Built(GlslVec("float", 4))
             [] name = N("gl_PointSize") -> Built(GlslFloat)
             [] own # Absent -> IF own.type.k = "struct" THEN Absent ELSE IF own.type.k = "array" THEN [name |-> name, type |-> own.type.item, size |-> own.type.n, picks |-> own.picks] ELSE [name |-> name, type |-> own.type, size |-> 1, picks |-> own.picks]
             [] whole # Absent -> IF whole.type.k # "array" THEN Absent ELSE IF index[2] >= whole.type.n THEN Absent ELSE [name |-> name, type |-> whole.type.item, size |-> 1, picks |-> SubSeq(whole.picks, index[2] * size + 1, (index[2] + 1) * size)]
             [] OTHER -> Absent
      list == [k \in DOMAIN asked.names |-> One(asked.names[k])] \o <<>>
      isTwice == \E j \in DOMAIN list, k \in DOMAIN list : j < k /\ Range(list[j].picks) \cap Range(list[k].picks) # {}
      total == WebFold(LAMBDA sum, one : sum + Len(one.picks), 0, list)
      isLarge == IF asked.mode = GLenum.SEPARATE_ATTRIBS THEN \E k \in DOMAIN list : Len(list[k].picks) > 4 ELSE total > 64
  IN IF vertex = Absent \/ asked.names = <<>> THEN [error |-> Absent, list |-> <<>>] ELSE IF \E k \in DOMAIN list : list[k] = Absent THEN [error |-> N("a varying to capture isn't there"), list |-> <<>>]
     ELSE IF isTwice \/ isLarge THEN [error |-> N("the varyings to capture come twice or are too many"), list |-> <<>>] ELSE [error |-> Absent, list |-> list]
WebGL2RenderingContextBase_getTransformFeedbackVarying(s, this, a) ==
  LET made == Slots(s, a[1]).made index == CanvasWhole(a[2].value) IN
  IF ~GlIsThere(s, a[1]) THEN GlFailNull(s, this, GLenum.INVALID_VALUE) ELSE IF made = Absent THEN GlFailNull(s, this, GLenum.INVALID_OPERATION) ELSE IF index >= Len(made.feedback) THEN GlFailNull(s, this, GLenum.INVALID_VALUE)
  ELSE LET one == made.feedback[index + 1] IN GlInfo(s, one.name, one.type, one.size)
\* The bytes of a vertex in each buffer that is written.
GlStrides(made) == IF made.mode = GLenum.SEPARATE_ATTRIBS THEN [k \in DOMAIN made.feedback |-> 4 * Len(made.feedback[k].picks)] \o <<>> ELSE <<4 * WebFold(LAMBDA sum, one : sum + Len(one.picks), 0, made.feedback)>>
WebGL2RenderingContextBase_beginTransformFeedback(s, this, a) ==
  LET mode == GlInt(a[1])
      feedback == GlFeedback(s, this)
      program == GlGet(s, this, GLenum.CURRENT_PROGRAM)
      made == Slots(s, program).made
      strides == GlStrides(made)
      points == feedback.points
  IN CASE mode \notin {GLenum.POINTS, GLenum.LINES, GLenum.TRIANGLES} -> GlFail(s, this, GLenum.INVALID_ENUM)
       [] feedback.isActive \/ program = Null -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] IF made = Absent THEN TRUE ELSE made.feedback = <<>> -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] \E k \in DOMAIN strides : points[k].buffer = Null -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] \E j \in DOMAIN points, k \in DOMAIN points : j < k /\ points[j].buffer # Null /\ points[j].buffer = points[k].buffer -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] OTHER -> Ok(GlPutFeedback(GlCaptorsChanged(s, this, 1), this, [feedback EXCEPT !.isActive = TRUE, !.isPaused = FALSE, !.mode = mode, !.program = program, !.written = 0]), Undefined)
GlChangeFeedback(s, this, isGood, fields) == IF isGood THEN Ok(GlPutFeedback(s, this, fields @@ GlFeedback(s, this)), Undefined) ELSE GlFail(s, this, GLenum.INVALID_OPERATION)
WebGL2RenderingContextBase_endTransformFeedback(s, this, a) ==
  LET isActive == GlFeedback(s, this).isActive IN GlChangeFeedback(IF isActive THEN GlCaptorsChanged(s, this, -1) ELSE s, this, isActive, [isActive |-> FALSE, isPaused |-> FALSE, program |-> Null])
WebGL2RenderingContextBase_pauseTransformFeedback(s, this, a) == LET feedback == GlFeedback(s, this) IN GlChangeFeedback(s, this, feedback.isActive /\ ~feedback.isPaused, [isPaused |-> TRUE])
WebGL2RenderingContextBase_resumeTransformFeedback(s, this, a) ==
  LET feedback == GlFeedback(s, this) IN GlChangeFeedback(s, this, feedback.isActive /\ feedback.isPaused /\ feedback.program = GlGet(s, this, GLenum.CURRENT_PROGRAM), [isPaused |-> FALSE])
\* Transform feedback takes only draws of its own mode without indices.
GlCaptureError(s, this, mode, isIndexed) == IF GlIsCapturing(s, this, Absent) /\ (isIndexed \/ GlFeedback(s, this).mode # mode) THEN GLenum.INVALID_OPERATION ELSE Absent
GlCaptureCorners(mode) == CASE mode = GLenum.POINTS -> 1 [] mode = GLenum.LINES -> 2 [] OTHER -> 3
\* Whether the primitives of a draw have more vertices than the buffers have room for.
GlIsCaptureShort(s, this, program, mode, count, instances) ==
  LET feedback == GlFeedback(s, this)
      strides == GlStrides(Slots(s, program).made)
      per == GlCaptureCorners(mode) * count
      Free(k) == GlPointRoom(s, feedback.points[k]).size \div strides[k] - feedback.written
  IN IF ~GlIsCapturing(s, this, Absent) \/ count = 0 THEN FALSE ELSE \E k \in DOMAIN strides : instances > Free(k) \div per
\* Writes the captured varyings of the primitives of a draw.
GlCaptureDraw(s, this, slots, mode, elements, ran) ==
  LET feedback == GlFeedback(s, this)
      made == slots.made
      per == GlCaptureCorners(mode)
      vertices == FoldLeftSeq([i \in DOMAIN elements.corners |-> [k \in 1..per |-> ran.At[elements.corners[i][k]]] \o <<>>] \o <<>>)
      strides == GlStrides(made)
      Bytes(one, at) == LET of == one.type.of IN FoldLeftSeq([k \in DOMAIN one.picks |-> NumericToRawBytes(CASE of = "float" -> "float32" [] of = "int" -> "int32" [] OTHER -> "uint32", Num(GlslOne(ran.mem[one.picks[k]], at)), TRUE)] \o <<>>)
      Lists(k) == IF made.mode = GLenum.SEPARATE_ATTRIBS THEN <<made.feedback[k]>> ELSE made.feedback
      Put(held, k) ==
        LET point == feedback.points[k]
            bytes == ConcatMap(vertices, LAMBDA at : ConcatMap(Lists(k), LAMBDA one : Bytes(one, at)))
        IN SetSlots(held, point.buffer, [block |-> BlockStore(Slots(held, point.buffer).block, point.offset + feedback.written * strides[k], bytes)])
      written == WebFold(Put, s, GlslSpan(1, Len(strides)))
      query == WebFieldOr(Slots(s, this).queries, GLenum.TRANSFORM_FEEDBACK_PRIMITIVES_WRITTEN, Null)
      counted == IF query = Null THEN written ELSE SetSlots(written, query, [count |-> Slots(written, query).count + Len(elements.corners)])
  IN IF Slots(s, this).version = 1 THEN s ELSE IF ~GlIsCapturing(s, this, Absent) THEN s ELSE GlPutFeedback(counted, this, [feedback EXCEPT !.written = @ + Len(vertices)])

\* Binding points with an index.
GlBindPoint(s, this, a, offset, size) ==
  LET target == GlInt(a[1])
      index == CanvasWhole(a[2].value)
      buffer == a[3]
      isUniform == target = GLenum.UNIFORM_BUFFER
      feedback == GlFeedback(s, this)
      error == GlBindError(s, this, target, buffer)
      point == [buffer |-> buffer, offset |-> offset, size |-> size]
      bound == GlPutBuffer(GlTaken(s, target, buffer), this, target, buffer)
  IN CASE target \notin {GLenum.UNIFORM_BUFFER, GLenum.TRANSFORM_FEEDBACK_BUFFER} -> GlFail(s, this, GLenum.INVALID_ENUM)
       [] index >= (IF isUniform THEN GlMostPoints ELSE GlMostCaptures) -> GlFail(s, this, GLenum.INVALID_VALUE)
       [] error # Absent -> GlFail(s, this, error)
       [] ~isUniform /\ feedback.isActive -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] isUniform -> Ok(SetSlots(bound, this, [points |-> [Slots(s, this).points EXCEPT ![index + 1] = point]]), Undefined)
       [] OTHER -> Ok(GlPutFeedback(bound, this, [feedback EXCEPT !.points[index + 1] = point]), Undefined)
GlUniformUnit == 256
WebGL2RenderingContextBase_bindBufferBase(s, this, a) == GlBindPoint(s, this, a, 0, 0)
WebGL2RenderingContextBase_bindBufferRange(s, this, a) ==
  LET offset == GlBytes(a[4])
      size == GlBytes(a[5])
      unit == IF GlInt(a[1]) = GLenum.UNIFORM_BUFFER THEN GlUniformUnit ELSE 4
      isBad == offset < 0 \/ size <= 0 \/ offset % unit # 0 \/ (unit = 4 /\ size % 4 # 0)
  IN IF a[3] = Null THEN GlBindPoint(s, this, a, 0, 0) ELSE IF GlInt(a[1]) \in {GLenum.UNIFORM_BUFFER, GLenum.TRANSFORM_FEEDBACK_BUFFER} /\ isBad THEN GlFail(s, this, GLenum.INVALID_VALUE) ELSE GlBindPoint(s, this, a, offset, size)
WebGL2RenderingContextBase_getIndexedParameter(s, this, a) ==
  LET name == GlInt(a[1])
      index == CanvasWhole(a[2].value)
      uniforms == <<GLenum.UNIFORM_BUFFER_BINDING, GLenum.UNIFORM_BUFFER_START, GLenum.UNIFORM_BUFFER_SIZE>>
      captures == <<GLenum.TRANSFORM_FEEDBACK_BUFFER_BINDING, GLenum.TRANSFORM_FEEDBACK_BUFFER_START, GLenum.TRANSFORM_FEEDBACK_BUFFER_SIZE>>
      isUniform == name \in Range(uniforms)
      points == IF isUniform THEN Slots(s, this).points ELSE GlFeedback(s, this).points
      at == GlslPlaceIn(IF isUniform THEN uniforms ELSE captures, name)
      point == points[index + 1]
  IN IF at = 0 THEN GlFailNull(s, this, GLenum.INVALID_ENUM) ELSE IF index >= Len(points) THEN GlFailNull(s, this, GLenum.INVALID_VALUE) ELSE Ok(s, CASE at = 1 -> point.buffer [] at = 2 -> IntV(point.offset) [] OTHER -> IntV(point.size))
\* Takes a deleted buffer off the points of the context and of the transform feedback object that is bound.
GlUnpointed(s, this, buffer) ==
  LET Free(points) == [i \in DOMAIN points |-> IF points[i].buffer = buffer THEN GlPointStart ELSE points[i]] \o <<>>
      feedback == GlFeedback(s, this)
  IN IF Slots(s, this).version = 1 THEN s ELSE GlPutFeedback(SetSlots(s, this, [points |-> Free(Slots(s, this).points)]), this, [feedback EXCEPT !.points = Free(@)])
