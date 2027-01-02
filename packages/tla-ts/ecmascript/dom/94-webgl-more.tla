\* The rest of WebGL 2.0 (§3.7): vertex array objects, samplers, queries, sync objects, instances, draw buffers, blits, copies between buffers, immutable textures and
\* those of three dimensions. Besides those of every context, one of WebGL 2.0 has the slots
\*   samplers, a function from the number of a unit to its sampler, queries, a function from a target to the query that is active, draws and reads, the draw buffers and
\*   the read buffer of the canvas, and points and feedback as in 94-webgl-blocks.tla.
\* A query has target, 0 until it began, count and fence, and a sync object fence, the mark that
\* it waits for, or Null. What ends while a context's mark waits shares it, and one task passes it, so a page that asks again and again has no more tasks.
GlTwoStart == [samplers |-> <<>>, queries |-> <<>>, draws |-> <<GLenum.BACK>>, reads |-> GLenum.BACK, points |-> Repeat(GlPointStart, GlMostPoints) \o <<>>, feedback |-> GlFeedbackStart, fence |-> Null]
GlTwoRows == << <<GlFeedbackName, "object", Null>> >>
GlTwoLimitRows ==
  << <<GLenum.MAX_3D_TEXTURE_SIZE, "int", GlMostDeep>>, <<GLenum.MAX_ARRAY_TEXTURE_LAYERS, "int", GlMostLayers>>, <<GLenum.MAX_CLIENT_WAIT_TIMEOUT_WEBGL, "int", 0>>, <<GLenum.MAX_COLOR_ATTACHMENTS, "int", GlMostColors>>,
     <<GLenum.MAX_COMBINED_FRAGMENT_UNIFORM_COMPONENTS, "int", 50048>>, <<GLenum.MAX_COMBINED_UNIFORM_BLOCKS, "int", GlMostPoints>>, <<GLenum.MAX_COMBINED_VERTEX_UNIFORM_COMPONENTS, "int", 50176>>, <<GLenum.MAX_DRAW_BUFFERS, "int", GlMostColors>>,
     <<GLenum.MAX_ELEMENT_INDEX, "number", StrToNum(N("4294967294"))>>, <<GLenum.MAX_ELEMENTS_INDICES, "int", 1048576>>, <<GLenum.MAX_ELEMENTS_VERTICES, "int", 1048576>>, <<GLenum.MAX_FRAGMENT_INPUT_COMPONENTS, "int", 60>>,
     <<GLenum.MAX_FRAGMENT_UNIFORM_BLOCKS, "int", 12>>, <<GLenum.MAX_FRAGMENT_UNIFORM_COMPONENTS, "int", 896>>, <<GLenum.MAX_PROGRAM_TEXEL_OFFSET, "int", 7>>, <<GLenum.MAX_SAMPLES, "int", GlMostSamples>>,
     <<GLenum.MAX_SERVER_WAIT_TIMEOUT, "int", 0>>, <<GLenum.MAX_TEXTURE_LOD_BIAS, "number", NumFromInt(2)>>, <<GLenum.MAX_TRANSFORM_FEEDBACK_INTERLEAVED_COMPONENTS, "int", 64>>, <<GLenum.MAX_TRANSFORM_FEEDBACK_SEPARATE_ATTRIBS, "int", GlMostCaptures>>,
     <<GLenum.MAX_TRANSFORM_FEEDBACK_SEPARATE_COMPONENTS, "int", 4>>, <<GLenum.MAX_UNIFORM_BLOCK_SIZE, "int", GlMostBlock>>, <<GLenum.MAX_UNIFORM_BUFFER_BINDINGS, "int", GlMostPoints>>, <<GLenum.MAX_VARYING_COMPONENTS, "int", 60>>,
     <<GLenum.MAX_VERTEX_OUTPUT_COMPONENTS, "int", 64>>, <<GLenum.MAX_VERTEX_UNIFORM_BLOCKS, "int", 12>>, <<GLenum.MAX_VERTEX_UNIFORM_COMPONENTS, "int", 1024>>, <<GLenum.MIN_PROGRAM_TEXEL_OFFSET, "int", -8>>,
     <<GLenum.UNIFORM_BUFFER_OFFSET_ALIGNMENT, "int", GlUniformUnit>> >>
GlTwoLimits == GlTable(GlTwoLimitRows)
GlTwoLimitKinds == GlKindTable(GlTwoLimitRows)
\* What getParameter answers of the slots of WebGL 2.0, or Absent.
GlTwoFact(s, this, name) ==
  LET slots == Slots(s, this)
      feedback == GlFeedback(s, this)
      unit == GlUnit(s, this)
      frame == GlGet(s, this, GLenum.FRAMEBUFFER_BINDING)
      draws == IF frame = Null THEN slots.draws ELSE Slots(s, frame).draws
      at == name - GLenum.DRAW_BUFFER0 + 1
      reader == GlGet(s, this, GLenum.READ_FRAMEBUFFER_BINDING)
  IN CASE name \in DOMAIN GlTwoLimits -> GlValue(s, GlTwoLimitKinds[name], GlTwoLimits[name])
       [] name = GLenum.VERTEX_ARRAY_BINDING -> Ok(s, slots.array)
       [] name = GLenum.SAMPLER_BINDING -> Ok(s, IF unit \in DOMAIN slots.samplers THEN slots.samplers[unit] ELSE Null)
       [] name = GLenum.TRANSFORM_FEEDBACK_ACTIVE -> Ok(s, Bool(feedback.isActive))
       [] name = GLenum.TRANSFORM_FEEDBACK_PAUSED -> Ok(s, Bool(feedback.isPaused))
       [] at \in 1..GlMostColors -> Ok(s, IntV(IF at <= Len(draws) THEN draws[at] ELSE GLenum.NONE))
       [] name = GLenum.READ_BUFFER -> Ok(s, IntV(IF reader = Null THEN slots.reads ELSE Slots(s, reader).reads))
       [] OTHER -> Absent

\* Vertex array objects.
WebGL2RenderingContextBase_createVertexArray(s, this, a) == LET made == GlMake(s, this, "WebGLVertexArrayObject", [isBound |-> FALSE, arrays |-> GlArraysStart]) IN Ok(made.s, made.v)
WebGL2RenderingContextBase_isVertexArray(s, this, a) == Ok(s, GlIsKnown(s, this, a[1]))
WebGL2RenderingContextBase_bindVertexArray(s, this, a) == IF GlIsSpent(s, a[1]) THEN GlFail(s, this, GLenum.INVALID_OPERATION) ELSE GlDone(IF a[1] = Null THEN s ELSE SetSlots(s, a[1], [isBound |-> TRUE]), this, [array |-> a[1]])
WebGL2RenderingContextBase_deleteVertexArray(s, this, a) == IF ~GlIsLive(s, a[1]) THEN Ok(s, Undefined) ELSE LET gone == GlDelete(s, a[1]) IN Ok(IF Slots(s, this).array = a[1] THEN SetSlots(gone, this, [array |-> Null]) ELSE gone, Undefined)
WebGL2RenderingContextBase_vertexAttribDivisor(s, this, a) == IF ~GlIsIndex(GlInt(a[1])) THEN GlFail(s, this, GLenum.INVALID_VALUE) ELSE GlWithAttribute(s, this, GlInt(a[1]), [divisor |-> CanvasWhole(a[2].value)])
WebGL2RenderingContextBase_vertexAttribIPointer(s, this, a) ==
  GlPointer(s, this, GlInt(a[1]), GlInt(a[2]), GlInt(a[3]), GlInt(a[4]), a[5].value, [type \in {GLenum.BYTE, GLenum.UNSIGNED_BYTE, GLenum.SHORT, GLenum.UNSIGNED_SHORT, GLenum.INT, GLenum.UNSIGNED_INT} |-> GlMoreAttributeTypes[type]], [isNormalized |-> FALSE, isInteger |-> TRUE])
GlSetWholes(s, this, a, kind) == GlSetCurrent(s, this, GlInt(a[1]), kind, [i \in 1..4 |-> a[i + 1].value] \o <<>>)
WebGL2RenderingContextBase_vertexAttribI4i(s, this, a) == GlSetWholes(s, this, a, "int")
WebGL2RenderingContextBase_vertexAttribI4ui(s, this, a) == GlSetWholes(s, this, a, "uint")
WebGL2RenderingContextBase_vertexAttribI4iv(s, this, a) == GlSetList(s, this, a, "int", 4)
WebGL2RenderingContextBase_vertexAttribI4uiv(s, this, a) == GlSetList(s, this, a, "uint", 4)
WebGL2RenderingContextBase_drawArraysInstanced(s, this, a) == GlArraysDraw(s, this, GlInt(a[1]), GlInt(a[2]), GlInt(a[3]), GlInt(a[4]))
WebGL2RenderingContextBase_drawElementsInstanced(s, this, a) == GlElementsDraw(s, this, GlInt(a[1]), GlInt(a[2]), GlInt(a[3]), GlBytes(a[4]), GlInt(a[5]))
WebGL2RenderingContextBase_drawRangeElements(s, this, a) ==
  IF NumLess(a[3].value, a[2].value) THEN GlFail(s, this, GLenum.INVALID_VALUE) ELSE GlElementsDraw(s, this, GlInt(a[1]), GlInt(a[4]), GlInt(a[5]), GlBytes(a[6]), 1)

\* Samplers.
WebGL2RenderingContextBase_createSampler(s, this, a) == LET made == GlMake(s, this, "WebGLSampler", [isBound |-> TRUE, params |-> GlSamplerStart]) IN Ok(made.s, made.v)
WebGL2RenderingContextBase_isSampler(s, this, a) == Ok(s, GlIsKnown(s, this, a[1]))
WebGL2RenderingContextBase_bindSampler(s, this, a) ==
  LET unit == CanvasWhole(a[1].value) IN
  IF unit >= GlUnits THEN GlFail(s, this, GLenum.INVALID_VALUE) ELSE IF GlIsSpent(s, a[2]) THEN GlFail(s, this, GLenum.INVALID_OPERATION) ELSE GlDone(s, this, [samplers |-> ((unit + 1) :> a[2]) @@ Slots(s, this).samplers])
WebGL2RenderingContextBase_deleteSampler(s, this, a) ==
  LET samplers == Slots(s, this).samplers IN IF ~GlIsLive(s, a[1]) THEN Ok(s, Undefined) ELSE GlDone(GlDelete(s, a[1]), this, [samplers |-> [unit \in DOMAIN samplers |-> IF samplers[unit] = a[1] THEN Null ELSE samplers[unit]]])
GlSetSampler(s, this, a) ==
  LET name == GlInt(a[2])
      params == Slots(s, a[1]).params
      error == GlParamError(name, a[3].value)
  IN IF GlIsSpent(s, a[1]) THEN GlFail(s, this, GLenum.INVALID_OPERATION) ELSE IF name \notin DOMAIN params THEN GlFail(s, this, GLenum.INVALID_ENUM) ELSE IF error # Absent THEN GlFail(s, this, error)
     ELSE Ok(SetSlots(s, a[1], [params |-> [params EXCEPT ![name] = GlParamKept(name, a[3].value)]]), Undefined)
WebGL2RenderingContextBase_samplerParameteri(s, this, a) == GlSetSampler(s, this, a)
WebGL2RenderingContextBase_samplerParameterf(s, this, a) == GlSetSampler(s, this, a)
WebGL2RenderingContextBase_getSamplerParameter(s, this, a) ==
  LET name == GlInt(a[2])
      params == Slots(s, a[1]).params
  IN IF GlIsSpent(s, a[1]) THEN GlFailNull(s, this, GLenum.INVALID_OPERATION) ELSE IF name \notin DOMAIN params THEN GlFailNull(s, this, GLenum.INVALID_ENUM) ELSE Ok(s, IF name \in GlDetails THEN Num(params[name]) ELSE IntV(params[name]))

\* Queries. The two that ask whether any sample passed can't be active at once.
GlAnySamples == {GLenum.ANY_SAMPLES_PASSED, GLenum.ANY_SAMPLES_PASSED_CONSERVATIVE}
GlQueryTargets == GlAnySamples \cup {GLenum.TRANSFORM_FEEDBACK_PRIMITIVES_WRITTEN}
GlActiveQuery(s, this, target) == LET queries == Slots(s, this).queries IN IF target \in DOMAIN queries THEN queries[target] ELSE Null
\* Counts the fragments of a draw that passed for the query that is active.
GlCounted(s, this, hasPassed) ==
  LET held == {target \in GlAnySamples : GlActiveQuery(s, this, target) # Null}
      query == GlActiveQuery(s, this, CHOOSE target \in held : TRUE)
  IN IF Slots(s, this).version = 1 \/ ~hasPassed THEN s ELSE IF held = {} THEN s ELSE SetSlots(s, query, [count |-> 1])
WebGL2RenderingContextBase_createQuery(s, this, a) == LET made == GlMake(s, this, "WebGLQuery", [isBound |-> FALSE, target |-> 0, count |-> 0, fence |-> Null]) IN Ok(made.s, made.v)
WebGL2RenderingContextBase_isQuery(s, this, a) == Ok(s, GlIsKnown(s, this, a[1]))
WebGL2RenderingContextBase_deleteQuery(s, this, a) ==
  LET queries == Slots(s, this).queries IN IF ~GlIsLive(s, a[1]) THEN Ok(s, Undefined) ELSE GlDone(GlDelete(s, a[1]), this, [queries |-> [target \in DOMAIN queries |-> IF queries[target] = a[1] THEN Null ELSE queries[target]]])
WebGL2RenderingContextBase_beginQuery(s, this, a) ==
  LET target == GlInt(a[1])
      slots == Slots(s, a[2])
      peers == IF target \in GlAnySamples THEN GlAnySamples ELSE {target}
      isBusy == \E one \in peers : GlActiveQuery(s, this, one) # Null
      isActive == a[2] \in {GlActiveQuery(s, this, one) : one \in GlQueryTargets}
  IN IF target \notin GlQueryTargets THEN GlFail(s, this, GLenum.INVALID_ENUM) ELSE IF GlIsSpent(s, a[2]) \/ isBusy \/ isActive \/ slots.target \notin {0, target} THEN GlFail(s, this, GLenum.INVALID_OPERATION)
     ELSE GlDone(SetSlots(s, a[2], [isBound |-> TRUE, target |-> target, count |-> 0, fence |-> Null]), this, [queries |-> (target :> a[2]) @@ Slots(s, this).queries])
GlReadyLater(s, this, object) ==
  LET fence == Slots(s, this).fence
      made == GlMark(s)
  IN IF fence # Null THEN SetSlots(s, object, [fence |-> fence])
     ELSE CanvasTask(SetSlots(SetSlots(made.s, object, [fence |-> made.v]), this, [fence |-> made.v]), [step |-> "ready", context |-> this, fence |-> made.v])
GlMakeReady(s, this, fence) == SetSlots(SetSlots(s, fence, [isPassed |-> TRUE]), this, [fence |-> Null])
GlIsReady(s, object) == LET fence == Slots(s, object).fence IN IF fence = Null THEN FALSE ELSE Slots(s, fence).isPassed
WebGL2RenderingContextBase_endQuery(s, this, a) ==
  LET target == GlInt(a[1]) query == GlActiveQuery(s, this, target) IN
  IF target \notin GlQueryTargets THEN GlFail(s, this, GLenum.INVALID_ENUM) ELSE IF query = Null THEN GlFail(s, this, GLenum.INVALID_OPERATION) ELSE GlDone(GlReadyLater(s, this, query), this, [queries |-> (target :> Null) @@ Slots(s, this).queries])
WebGL2RenderingContextBase_getQuery(s, this, a) == IF GlInt(a[1]) \notin GlQueryTargets \/ GlInt(a[2]) # GLenum.CURRENT_QUERY THEN GlFailNull(s, this, GLenum.INVALID_ENUM) ELSE Ok(s, GlActiveQuery(s, this, GlInt(a[1])))
WebGL2RenderingContextBase_getQueryParameter(s, this, a) ==
  LET slots == Slots(s, a[1]) name == GlInt(a[2]) IN
  IF GlIsSpent(s, a[1]) \/ slots.target = 0 \/ GlActiveQuery(s, this, slots.target) = a[1] THEN GlFailNull(s, this, GLenum.INVALID_OPERATION)
  ELSE CASE name = GLenum.QUERY_RESULT_AVAILABLE -> Ok(s, Bool(GlIsReady(s, a[1]))) [] name = GLenum.QUERY_RESULT -> Ok(s, IntV(slots.count)) [] OTHER -> GlFailNull(s, this, GLenum.INVALID_ENUM)

\* Sync objects.
WebGL2RenderingContextBase_fenceSync(s, this, a) ==
  LET made == GlMake(s, this, "WebGLSync", [isBound |-> TRUE, fence |-> Null]) IN
  IF GlInt(a[1]) # GLenum.SYNC_GPU_COMMANDS_COMPLETE THEN GlFailNull(s, this, GLenum.INVALID_ENUM) ELSE IF GlInt(a[2]) # 0 THEN GlFailNull(s, this, GLenum.INVALID_VALUE) ELSE Ok(GlReadyLater(made.s, this, made.v), made.v)
WebGL2RenderingContextBase_isSync(s, this, a) == Ok(s, GlIsKnown(s, this, a[1]))
WebGL2RenderingContextBase_deleteSync(s, this, a) == Ok(IF a[1] = Null THEN s ELSE GlDelete(s, a[1]), Undefined)
WebGL2RenderingContextBase_clientWaitSync(s, this, a) ==
  LET Lacking(error) == Ok(GlNote(s, this, error), IntV(GLenum.WAIT_FAILED)) IN
  IF Slots(s, this).loss # Absent THEN Ok(s, IntV(GLenum.WAIT_FAILED)) ELSE IF GlIsSpent(s, a[1]) THEN Lacking(GLenum.INVALID_OPERATION) ELSE IF GlInt(a[2]) \notin {0, GLenum.SYNC_FLUSH_COMMANDS_BIT} THEN Lacking(GLenum.INVALID_VALUE)
  ELSE IF NumLess(PosZero, a[3].value) THEN Lacking(GLenum.INVALID_OPERATION) ELSE Ok(s, IntV(IF GlIsReady(s, a[1]) THEN GLenum.ALREADY_SIGNALED ELSE GLenum.TIMEOUT_EXPIRED))
WebGL2RenderingContextBase_waitSync(s, this, a) ==
  IF GlIsSpent(s, a[1]) THEN GlFail(s, this, GLenum.INVALID_OPERATION) ELSE IF GlInt(a[2]) # 0 \/ ~NumEqual(a[3].value, NumFromInt(-1)) THEN GlFail(s, this, GLenum.INVALID_VALUE) ELSE Ok(s, Undefined)
WebGL2RenderingContextBase_getSyncParameter(s, this, a) ==
  LET name == GlInt(a[2]) IN
  IF GlIsSpent(s, a[1]) THEN GlFailNull(s, this, GLenum.INVALID_OPERATION)
  ELSE CASE name = GLenum.OBJECT_TYPE -> Ok(s, IntV(GLenum.SYNC_FENCE)) [] name = GLenum.SYNC_STATUS -> Ok(s, IntV(IF GlIsReady(s, a[1]) THEN GLenum.SIGNALED ELSE GLenum.UNSIGNALED)) [] name = GLenum.SYNC_CONDITION -> Ok(s, IntV(GLenum.SYNC_GPU_COMMANDS_COMPLETE))
         [] name = GLenum.SYNC_FLAGS -> Ok(s, IntV(0)) [] OTHER -> GlFailNull(s, this, GLenum.INVALID_ENUM)

\* Draw buffers and the read buffer. Those of a framebuffer can be its own points alone, and the one of the canvas BACK.
WebGL2RenderingContextBase_drawBuffers(s, this, a) ==
  LET names == [k \in DOMAIN a[1] |-> GlInt(a[1][k])] \o <<>>
      frame == GlGet(s, this, GLenum.FRAMEBUFFER_BINDING)
      isKnown == \A k \in DOMAIN names : names[k] \in {GLenum.NONE, GLenum.BACK} \cup GLenum.COLOR_ATTACHMENT0..(GLenum.COLOR_ATTACHMENT0 + 31)
      isGood == IF frame = Null THEN Len(names) = 1 /\ names \in {<<GLenum.NONE>>, <<GLenum.BACK>>} ELSE \A k \in DOMAIN names : names[k] \in {GLenum.NONE, GLenum.COLOR_ATTACHMENT0 + k - 1}
  IN IF Len(names) > GlMostColors THEN GlFail(s, this, GLenum.INVALID_VALUE) ELSE IF ~isKnown THEN GlFail(s, this, GLenum.INVALID_ENUM) ELSE IF ~isGood THEN GlFail(s, this, GLenum.INVALID_OPERATION) ELSE Ok(SetSlots(s, IF frame = Null THEN this ELSE frame, [draws |-> names]), Undefined)
WebGL2RenderingContextBase_readBuffer(s, this, a) ==
  LET name == GlInt(a[1])
      frame == GlGet(s, this, GLenum.READ_FRAMEBUFFER_BINDING)
      isKnown == name \in {GLenum.NONE, GLenum.BACK} \cup GLenum.COLOR_ATTACHMENT0..(GLenum.COLOR_ATTACHMENT0 + 31)
      isGood == name \in {GLenum.NONE} \cup (IF frame = Null THEN {GLenum.BACK} ELSE GLenum.COLOR_ATTACHMENT0..(GLenum.COLOR_ATTACHMENT0 + GlMostColors - 1))
  IN IF ~isKnown THEN GlFail(s, this, GLenum.INVALID_ENUM) ELSE IF ~isGood THEN GlFail(s, this, GLenum.INVALID_OPERATION) ELSE Ok(SetSlots(s, IF frame = Null THEN this ELSE frame, [reads |-> name]), Undefined)
\* Clears one buffer with numbers of a kind.
GlClearOne(s, this, buffer, at, kind, list) ==
  LET targets == GlTargets(s, this)
      isColor == buffer = GLenum.COLOR
      colors == targets.colors
      place == IF at < Len(colors) THEN colors[at + 1] ELSE Absent
      form == GlFormats[GlImageAt(s, place).format]
      isOther == IF place = Absent \/ ~isColor THEN FALSE ELSE (IF form.kind \in {"int", "uint"} THEN form.kind ELSE "float") # kind
      begun == GlBegun(s, this, GLenum.FRAMEBUFFER_BINDING)
      fills == [colors |-> [i \in DOMAIN colors |-> IF isColor /\ i = at + 1 THEN list ELSE Absent] \o <<>>, depth |-> IF buffer \in {GLenum.DEPTH, GLenum.DEPTH_STENCIL} THEN GlClamped(list[1]) ELSE Absent,
                stencil |-> IF buffer = GLenum.STENCIL THEN GlWholeOf(list[1]) ELSE IF buffer = GLenum.DEPTH_STENCIL THEN GlWholeOf(list[2]) ELSE Absent]
      buffers == CASE kind = "float" -> {GLenum.COLOR, GLenum.DEPTH} [] kind = "int" -> {GLenum.COLOR, GLenum.STENCIL} [] kind = "uint" -> {GLenum.COLOR} [] OTHER -> {GLenum.DEPTH_STENCIL}
  IN CASE buffer \notin buffers -> GlFail(s, this, GLenum.INVALID_ENUM)
       [] at < 0 \/ at >= (IF isColor THEN GlMostColors ELSE 1) -> GlFail(s, this, GLenum.INVALID_VALUE)
       [] ~GlCanUse(s, this, GLenum.FRAMEBUFFER_BINDING) -> GlFail(s, this, GLenum.INVALID_FRAMEBUFFER_OPERATION)
       [] isOther -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] GlIsIdle(s, this) -> Ok(s, Undefined)
       [] OTHER -> Ok(GlEnded(GlFill(begun, this, fills), this), Undefined)
GlWholeOf(n) == NumToInt32(n)
GlClearList(s, this, a, kind) ==
  LET part == GlPartOfList(s, a, 3)
      needed == IF GlInt(a[1]) = GLenum.COLOR THEN 4 ELSE 1
  IN IF ~part.isGood \/ Len(part.list) < needed THEN GlFail(s, this, GLenum.INVALID_VALUE) ELSE GlClearOne(s, this, GlInt(a[1]), GlInt(a[2]), kind, part.list)
WebGL2RenderingContextBase_clearBufferfv(s, this, a) == GlClearList(s, this, a, "float")
WebGL2RenderingContextBase_clearBufferiv(s, this, a) == GlClearList(s, this, a, "int")
WebGL2RenderingContextBase_clearBufferuiv(s, this, a) == GlClearList(s, this, a, "uint")
WebGL2RenderingContextBase_clearBufferfi(s, this, a) == GlClearOne(s, this, GlInt(a[1]), GlInt(a[2]), "both", <<a[3].value, a[4].value>>)

\* Copies between buffers, and reads of one.
WebGL2RenderingContextBase_copyBufferSubData(s, this, a) ==
  LET names == <<GlInt(a[1]), GlInt(a[2])>>
      n == [i \in 1..3 |-> GlBytes(a[i + 2])]
      one == GlBuffer(s, this, names[1])
      other == GlBuffer(s, this, names[2])
      from == Slots(s, one).block
      to == Slots(s, other).block
      kinds == {Slots(s, one).kind, Slots(s, other).kind}
  IN CASE ~(Range(names) \subseteq DOMAIN GlBindingsOf(s, this)) -> GlFail(s, this, GLenum.INVALID_ENUM)
       [] n[1] < 0 \/ n[2] < 0 \/ n[3] < 0 -> GlFail(s, this, GLenum.INVALID_VALUE)
       [] one = Null \/ other = Null \/ GlIsTangled(s, this, one) \/ GlIsTangled(s, this, other) -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] n[1] + n[3] > from.size \/ n[2] + n[3] > to.size -> GlFail(s, this, GLenum.INVALID_VALUE)
       [] one = other /\ n[1] < n[2] + n[3] /\ n[2] < n[1] + n[3] -> GlFail(s, this, GLenum.INVALID_VALUE)
       [] "elements" \in kinds /\ "other" \in kinds -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] OTHER -> Ok(SetSlots(s, other, [block |-> BlockCopy(to, n[2], from, n[1], n[3])]), Undefined)
WebGL2RenderingContextBase_getBufferSubData(s, this, a) ==
  LET target == GlInt(a[1])
      at == GlBytes(a[2])
      view == GlPartOf(StreamViewOf(s, a[3]), IF Len(a) > 3 THEN GlBytes(a[4]) ELSE 0, IF Len(a) > 4 THEN GlBytes(a[5]) ELSE 0)
      buffer == GlBuffer(s, this, target)
      block == Slots(s, buffer).block
      held == BufferBlock(s, view.buffer)
  IN CASE target \notin DOMAIN GlBindingsOf(s, this) -> GlFail(s, this, GLenum.INVALID_ENUM)
       [] at < 0 \/ view.length < 0 -> GlFail(s, this, GLenum.INVALID_VALUE)
       [] buffer = Null \/ GlIsTangled(s, this, buffer) -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] at + view.length > block.size -> GlFail(s, this, GLenum.INVALID_VALUE)
       [] OTHER -> Ok(SetBufferBlock(s, view.buffer, BlockCopy(held, view.offset, block, at, view.length)), Undefined)

\* Blits (OpenGL ES 3.0 §4.3.3). A pixel whose center lies in the target takes the color at the same share of the source.
WebGL2RenderingContextBase_blitFramebuffer(s, this, a) ==
  LET n == GlInts(a, 1, 8)
      mask == GlInt(a[9])
      filter == GlInt(a[10])
      isColor == GlHasBit(mask, GLenum.COLOR_BUFFER_BIT)
      isDepth == GlHasBit(mask, GLenum.DEPTH_BUFFER_BIT)
      isStencil == GlHasBit(mask, GLenum.STENCIL_BUFFER_BIT)
      from == GlGet(s, this, GLenum.READ_FRAMEBUFFER_BINDING)
      targets == GlTargets(s, this)
      Side(name, key) == IF from = Null THEN IF Slots(s, this).buffers[key] = Absent THEN Absent ELSE [way |-> "buffer", holder |-> this, key |-> key, layer |-> 0] ELSE GlAttached(s, from, name)
      source == GlSource(s, this)
      deep == Side(GLenum.DEPTH_ATTACHMENT, "depth")
      marks == Side(GLenum.STENCIL_ATTACHMENT, "stencil")
      begun == GlBegun(GlBegun(s, this, GLenum.FRAMEBUFFER_BINDING), this, GLenum.READ_FRAMEBUFFER_BINDING)
      reach == GlReach(s, this)
      box == <<IntegerMin(n[5], n[7]), IntegerMin(n[6], n[8]), IntegerMax(n[5], n[7]) - IntegerMin(n[5], n[7]), IntegerMax(n[6], n[8]) - IntegerMin(n[6], n[8])>>
      met == IF reach = Absent THEN Absent ELSE CanvasMeet(reach, box)
      \* The place in the source of a column or row of the target.
      From(i, k) == NumAdd(NumFromInt(n[k]), NumDiv(NumMul(NumAdd(NumFromInt(i - n[k + 4]), GlslHalf), NumFromInt(n[k + 2] - n[k])), NumFromInt(n[k + 6] - n[k + 4])))
      Blit(t, one, other, field) ==
        LET image == GlImageAt(t, one)
            old == GlImageAt(t, other)
            form == GlFormats[image.format]
            to == GlFormats[old.format]
            per == GlPer(field, form)
            isSoft == filter = GLenum.LINEAR /\ field = "plane" /\ per = 4
            xs == [i \in 1..met[3] |-> From(met[1] + i - 1, 1)] \o <<>>
            Texel(x, y) == BlockBytes(image[field], per * GlPlaceAt(image, one.layer, x, y), per)
            Near(x, most) == IntegerMax(0, IntegerMin(most - 1, x))
            Soft(x, y) ==
              LET px == NumSub(x, GlslHalf)
                  py == NumSub(y, GlslHalf)
                  low == <<NumToInt(MathFloor(px)), NumToInt(MathFloor(py))>>
                  share == <<NumSub(px, MathFloor(px)), NumSub(py, MathFloor(py))>>
                  Color(i, j) == GlColorAt(form, Texel(Near(low[1] + i, image.width), Near(low[2] + j, image.height)), 0)
                  Less(k) == NumSub(OneNum, share[k])
              IN GlPacked(to, GlBlend(<<Color(0, 0), Color(1, 0), Color(0, 1), Color(1, 1)>>, <<NumMul(Less(1), Less(2)), NumMul(share[1], Less(2)), NumMul(Less(1), share[2]), NumMul(share[1], share[2])>>))
            Row(j) ==
              LET y == From(met[2] + j, 2)
                  row == NumToInt(MathFloor(y))
                  before == GlRun(old, field, other.layer, met[1], met[2] + j, met[3])
                  One(i) ==
                    LET x == NumToInt(MathFloor(xs[i])) IN
                    IF x \notin 0..(image.width - 1) \/ row \notin 0..(image.height - 1) THEN SubSeq(before, per * (i - 1) + 1, per * i) ELSE IF isSoft THEN Soft(xs[i], y) ELSE IF per = 4 THEN GlConverted(image.format, old.format, Texel(x, row)) ELSE Texel(x, row)
              IN FoldLeftSeq([i \in DOMAIN xs |-> One(i)] \o <<>>)
        IN IF one = Absent \/ other = Absent THEN t ELSE GlPutImage(t, other, GlWithRows(old, field, other.layer, met, Row))
      Kind(place) == LET kind == GlFormats[GlImageAt(s, place).format].kind IN IF kind \in {"int", "uint"} THEN kind ELSE "float"
      colors == SelectSeq(targets.colors, LAMBDA place : place # Absent)
      isKindWrong == IF source = Absent \/ ~isColor THEN FALSE ELSE (\E k \in DOMAIN colors : Kind(colors[k]) # Kind(source)) \/ (filter = GLenum.LINEAR /\ Kind(source) # "float")
      isApart(one, other, field) == IF one = Absent \/ other = Absent THEN FALSE ELSE GlImageAt(s, one).format # GlImageAt(s, other).format
      IsOne(one, other) == IF one = Absent \/ other = Absent THEN FALSE ELSE one.holder = other.holder /\ one = other
      isSame == (isColor /\ \E k \in DOMAIN colors : IsOne(source, colors[k])) \/ (isDepth /\ IsOne(deep, targets.depth)) \/ (isStencil /\ IsOne(marks, targets.stencil))
      colored == IF isColor /\ source # Absent THEN WebFold(LAMBDA t, place : Blit(t, source, place, "plane"), begun, colors) ELSE begun
      deepened == IF isDepth THEN Blit(colored, deep, targets.depth, "plane") ELSE colored
      done == IF isStencil THEN Blit(deepened, marks, targets.stencil, "marks") ELSE deepened
      Samples(frame) == IF frame = Null THEN 0 ELSE WebFold(LAMBDA most, point : IntegerMax(most, GlSamplesOf(s, Slots(s, frame).attachments[point].object)), 0, SetToSeqFrom(DOMAIN Slots(s, frame).attachments, <<>>))
      isMany == Samples(GlGet(s, this, GLenum.FRAMEBUFFER_BINDING)) > 0
      isMoved == SubSeq(n, 1, 4) # SubSeq(n, 5, 8)
      isFormatWrong == IF source = Absent \/ ~isColor THEN FALSE ELSE \E k \in DOMAIN colors : GlImageAt(s, colors[k]).format # GlImageAt(s, source).format
  IN CASE mask \notin {x + y + z : x \in {0, GLenum.COLOR_BUFFER_BIT}, y \in {0, GLenum.DEPTH_BUFFER_BIT}, z \in {0, GLenum.STENCIL_BUFFER_BIT}} -> GlFail(s, this, GLenum.INVALID_VALUE)
       [] filter \notin GlPlainFilters -> GlFail(s, this, GLenum.INVALID_ENUM)
       [] filter = GLenum.LINEAR /\ (isDepth \/ isStencil) -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] ~GlCanUse(s, this, GLenum.FRAMEBUFFER_BINDING) \/ ~GlCanUse(s, this, GLenum.READ_FRAMEBUFFER_BINDING) -> GlFail(s, this, GLenum.INVALID_FRAMEBUFFER_OPERATION)
       [] isKindWrong \/ isSame \/ isMany -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] Samples(from) > 0 /\ (isMoved \/ isFormatWrong) -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] (isDepth /\ isApart(deep, targets.depth, "plane")) \/ (isStencil /\ isApart(marks, targets.stencil, "marks")) -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] met = Absent \/ n[1] = n[3] \/ n[2] = n[4] -> Ok(s, Undefined)
       [] OTHER -> Ok(GlEnded(done, this), Undefined)
GlSamplesOf(s, object) == WebSlotOr(s, object, "samples", 0)

\* Framebuffers.
WebGL2RenderingContextBase_framebufferTextureLayer(s, this, a) ==
  LET target == GlInt(a[1])
      point == GlInt(a[2])
      level == GlInt(a[4])
      layer == GlInt(a[5])
      kind == Slots(s, a[3]).target
      error == GlAttachError(s, this, target, point, a[3])
  IN CASE error # Absent -> GlFail(s, this, error)
       [] a[3] = Null -> GlAttach(s, this, target, point, Absent)
       [] kind \notin GlDeepTargets -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] layer < 0 \/ level \notin 0..GlMostLevel(kind) \/ layer >= (IF kind = GLenum.TEXTURE_3D THEN GlMostDeep ELSE GlMostLayers) -> GlFail(s, this, GLenum.INVALID_VALUE)
       [] OTHER -> GlAttach(s, this, target, point, [object |-> a[3], face |-> kind, level |-> level, layer |-> layer])
\* What was drawn may be dropped, which this host doesn't.
GlDropped(s, this, a) ==
  LET target == GlInt(a[1])
      names == {GlInt(a[2][k]) : k \in DOMAIN a[2]}
      frame == GlGet(s, this, GlMoreFrameTargets[target])
      far == (GLenum.COLOR_ATTACHMENT0 + GlMostColors)..(GLenum.COLOR_ATTACHMENT0 + 31)
      known == IF frame = Null THEN {GLenum.COLOR, GLenum.DEPTH, GLenum.STENCIL} ELSE GlPoints(s, this)
  IN IF target \notin DOMAIN GlMoreFrameTargets THEN GlFail(s, this, GLenum.INVALID_ENUM) ELSE IF names \cap far # {} THEN GlFail(s, this, GLenum.INVALID_OPERATION) ELSE IF ~(names \subseteq known) THEN GlFail(s, this, GLenum.INVALID_ENUM) ELSE Ok(s, Undefined)
WebGL2RenderingContextBase_invalidateFramebuffer(s, this, a) == GlDropped(s, this, a)
WebGL2RenderingContextBase_invalidateSubFramebuffer(s, this, a) == IF GlInt(a[5]) < 0 \/ GlInt(a[6]) < 0 THEN GlFail(s, this, GLenum.INVALID_VALUE) ELSE GlDropped(s, this, a)
WebGL2RenderingContextBase_renderbufferStorageMultisample(s, this, a) == GlMakeStore(s, this, a, GlInt(a[2]), GlInt(a[3]), GlInt(a[4]), GlInt(a[5]))
WebGL2RenderingContextBase_getInternalformatParameter(s, this, a) ==
  LET format == GlInt(a[2])
      isWhole == GlFormats[IF format = GLenum.DEPTH_STENCIL THEN GLenum.DEPTH24_STENCIL8 ELSE format].kind \in {"int", "uint"} /\ format # GLenum.STENCIL_INDEX8
  IN IF GlInt(a[1]) # GLenum.RENDERBUFFER \/ format \notin GlMoreStores \/ GlInt(a[3]) # GLenum.SAMPLES THEN GlFailNull(s, this, GLenum.INVALID_ENUM) ELSE GlArrayOf(s, IF isWhole THEN <<>> ELSE <<NumFromInt(GlMostSamples)>>, "Int32Array", "int32")

\* Textures whose storage is made once, for all levels.
GlStorage(s, this, target, levels, format, size, isDeep) ==
  LET texture == GlBound(s, this, GlUnit(s, this), target)
      slots == Slots(s, texture)
      faces == IF target = GLenum.TEXTURE_CUBE_MAP THEN GlCubeFaces ELSE {target}
      greatest == IntegerMax(size[1], IntegerMax(size[2], IF target = GLenum.TEXTURE_3D THEN size[3] ELSE 1))
      Less(n, level) == IntegerMax(1, n \div 2 ^ level)
      some == IF target = GLenum.TEXTURE_CUBE_MAP THEN GLenum.TEXTURE_CUBE_MAP_POSITIVE_X ELSE target
      keys == {<<face, level>> : face \in faces, level \in 0..(levels - 1)}
      Image(level) == [asked |-> <<format, GLenum.NONE>>] @@ GlZeros(format, Less(size[1], level), Less(size[2], level), IF target = GLenum.TEXTURE_3D THEN Less(size[3], level) ELSE size[3])
      sizes == GlSizeError(s, this, some, 0, size)
      images == [key \in {GlLevelKey(one[1], one[2]) : one \in keys} |-> Image(key % 64)]
  IN CASE target \notin (IF isDeep THEN GlDeepTargets ELSE GlFlatTargets) -> GlFail(s, this, GLenum.INVALID_ENUM)
       [] format \notin GlSizedFormats -> GlFail(s, this, GLenum.INVALID_ENUM)
       [] texture = Null -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] levels < 1 \/ size[1] < 1 \/ size[2] < 1 \/ size[3] < 1 \/ sizes # Absent -> GlFail(s, this, GLenum.INVALID_VALUE)
       [] slots.fixed > 0 \/ levels > GlLog(greatest) + 1 \/ (target = GLenum.TEXTURE_3D /\ GlFormats[format].base = "depth") -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] OTHER -> Ok(SetSlots(s, texture, [images |-> images, fixed |-> levels]), Undefined)
GlSizedFormats == {row[1] : row \in Range(GlFormatRows)} \ {GLenum.LUMINANCE, GLenum.LUMINANCE_ALPHA, GLenum.ALPHA, GLenum.STENCIL_INDEX8}
WebGL2RenderingContextBase_texStorage2D(s, this, a) == GlStorage(s, this, GlInt(a[1]), GlInt(a[2]), GlInt(a[3]), <<GlInt(a[4]), GlInt(a[5]), 1>>, FALSE)
WebGL2RenderingContextBase_texStorage3D(s, this, a) == GlStorage(s, this, GlInt(a[1]), GlInt(a[2]), GlInt(a[3]), <<GlInt(a[4]), GlInt(a[5]), GlInt(a[6])>>, TRUE)
WebGL2RenderingContextBase_texImage3D(s, this, a) ==
  LET n == GlInts(a, 1, 9)
      With(t, source) == GlDefine(t, this, n[1], n[2], n[3], <<n[4], n[5], n[6]>>, n[7], n[8], n[9], source, TRUE)
  IN GlWithSource(s, this, a, 10, With)
WebGL2RenderingContextBase_texSubImage3D(s, this, a) ==
  LET n == GlInts(a, 1, 10)
      With(t, source) == GlRedefine(t, this, n[1], n[2], <<n[3], n[4], n[5]>>, <<n[6], n[7], n[8]>>, n[9], n[10], source, TRUE)
  IN GlWithSource(s, this, a, 11, With)
WebGL2RenderingContextBase_copyTexSubImage3D(s, this, a) == LET n == GlInts(a, 1, 9) IN GlCopySub(s, this, n[1], n[2], <<n[3], n[4], n[5]>>, SubSeq(n, 6, 9), TRUE)
WebGL2RenderingContextBase_compressedTexImage3D(s, this, a) == GlFail(s, this, GLenum.INVALID_ENUM)
WebGL2RenderingContextBase_compressedTexSubImage3D(s, this, a) == GlFail(s, this, GLenum.INVALID_ENUM)
WebGL2RenderingContextBase_getFragDataLocation(s, this, a) ==
  LET made == Slots(s, a[1]).made
      outputs == GlDeclared(made.fragment, "output")
      index == GlIndexAt(a[2].value)
      plain == GlNamed(outputs, a[2].value)
      whole == IF index = Absent THEN Absent ELSE GlNamed(outputs, index[1])
      Of(one) == IF GlslLocationOf(one) = Absent THEN 0 ELSE GlslLocationOf(one)
      Lacking(error) == Ok(GlNote(s, this, error), IntV(-1))
  IN CASE Slots(s, this).loss # Absent -> Ok(s, IntV(-1))
       [] ~GlOwns(s, this, a[1]) -> Lacking(GLenum.INVALID_OPERATION)
       [] ~GlIsThere(s, a[1]) -> Lacking(GLenum.INVALID_VALUE)
       [] made = Absent -> Lacking(GLenum.INVALID_OPERATION)
       [] plain # Absent -> Ok(s, IntV(Of(plain)))
       [] whole = Absent -> Ok(s, IntV(-1))
       [] OTHER -> Ok(s, IntV(IF whole.type.k # "array" THEN -1 ELSE IF index[2] >= whole.type.n THEN -1 ELSE Of(whole) + index[2]))

\* Reads of pixels into the pixel pack buffer, or into a view while none is bound.
WebGL2RenderingContextOverloads_readPixels(s, this, a) ==
  LET box == GlInts(a, 1, 4)
      format == GlInt(a[5])
      type == GlInt(a[6])
      buffer == GlGet(s, this, GLenum.PIXEL_PACK_BUFFER_BINDING)
      isView == a[7] = Null \/ IsObject(a[7])
      offset == GlBytes(a[7])
      error == GlReadError(s, this, box, format, type)
      lay == GlLay(s, this, GlPackNames, GlPixelSize(s, this, format, type), box[3], box[4], 1)
      length == GlGet(s, this, GLenum.PACK_ROW_LENGTH)
      isNarrow == GlGet(s, this, GLenum.PACK_SKIP_PIXELS) + box[3] > (IF length = 0 THEN box[3] ELSE length)
      begun == GlBegun(s, this, GlReadName(s, this))
      place == GlSource(s, this)
      block == Slots(s, buffer).block
  IN IF isView = (buffer # Null) \/ GlIsTangled(s, this, buffer) THEN GlFail(s, this, GLenum.INVALID_OPERATION) ELSE IF error = Absent /\ isNarrow THEN GlFail(s, this, GLenum.INVALID_OPERATION)
     ELSE IF isView THEN GlReadPixels(s, this, a, a[7], IF Len(a) > 7 THEN GlBytes(a[8]) ELSE 0) ELSE IF offset < 0 THEN GlFail(s, this, GLenum.INVALID_VALUE) ELSE IF error # Absent THEN GlFail(s, this, error)
     ELSE IF offset % ElementSize(GlMoreTypes[type].type) # 0 \/ offset + lay.need > block.size THEN GlFail(s, this, GLenum.INVALID_OPERATION)
     ELSE Ok(SetSlots(begun, buffer, [block |-> GlReadInto(block, offset, GlImageAt(begun, place), place.layer, lay, box, type)]), Undefined)
\* Whether pixels would be read from images with more than one sample, which only a blit can do.
GlIsMany(s, this) ==
  LET frame == GlGet(s, this, GlReadName(s, this)) IN IF frame = Null THEN FALSE ELSE \E point \in DOMAIN Slots(s, frame).attachments : GlSamplesOf(s, Slots(s, frame).attachments[point].object) > 0
