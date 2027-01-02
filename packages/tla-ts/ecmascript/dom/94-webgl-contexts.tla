\* WebGL rendering contexts (WebGL 1.0 and 2.0, https://registry.khronos.org/webgl/specs/latest/). GLenum, which the build writes, maps the names of the
\* constants to their values. A context's slots are
\*   canvas, version, asked and attributes, the creation parameters as asked for and as they are
\*   loss, Absent or [isRestorable, isComing], where isComing tells that it is about to be restored, while the context is lost, and era, a mark that is new each time it is restored
\*   errors, the error flags that are set, and extensions, the objects of the enabled extensions by name
\*   state, a function from the constant that getParameter takes to the value
\*   units, what each texture unit binds, by the constant of the target, arrays, the default vertex array: [elements, list],
\*   and array, the vertex array object that is bound, or Null
\*   buffers, the drawing buffer as [color, depth, stencil] of images as in 94-webgl-pixels.tla, format, its sized format, size and space,
\*   and stage, which is drawn until a frame shows what was drawn to it, then shown, and Absent where no frame empties it.
\* The limits are the least that OpenGL ES 3.0 allows (tables 6.28 to 6.35), for both versions. This host draws without a graphics processor, so a page that asks
\* for failIfMajorPerformanceCaveat gets no context.
GlOnes == StrToNum(N("4294967295"))
GlMost == 2048
GlUnits == 32
GlAttributes == 16
GlStrings == (GLenum.VENDOR :> N("WebKit")) @@ (GLenum.RENDERER :> N("WebKit WebGL"))
\* Rows of a constant, the kind of its value and the value at the start, of both versions, and of WebGL 2.0 alone.
GlRows(size) ==
  << <<GLenum.ACTIVE_TEXTURE, "int", GLenum.TEXTURE0>>, <<GLenum.ARRAY_BUFFER_BINDING, "object", Null>>, <<GLenum.BLEND, "boolean", FALSE>>, <<GLenum.BLEND_COLOR, "floats", <<PosZero, PosZero, PosZero, PosZero>>>>,
     <<GLenum.BLEND_DST_ALPHA, "int", GLenum.ZERO>>, <<GLenum.BLEND_DST_RGB, "int", GLenum.ZERO>>, <<GLenum.BLEND_EQUATION_ALPHA, "int", GLenum.FUNC_ADD>>, <<GLenum.BLEND_EQUATION_RGB, "int", GLenum.FUNC_ADD>>,
     <<GLenum.BLEND_SRC_ALPHA, "int", GLenum.ONE>>, <<GLenum.BLEND_SRC_RGB, "int", GLenum.ONE>>, <<GLenum.COLOR_CLEAR_VALUE, "floats", <<PosZero, PosZero, PosZero, PosZero>>>>,
     <<GLenum.COLOR_WRITEMASK, "booleans", <<TRUE, TRUE, TRUE, TRUE>>>>, <<GLenum.CULL_FACE, "boolean", FALSE>>, <<GLenum.CULL_FACE_MODE, "int", GLenum.BACK>>, <<GLenum.CURRENT_PROGRAM, "object", Null>>,
     <<GLenum.DEPTH_CLEAR_VALUE, "number", OneNum>>, <<GLenum.DEPTH_FUNC, "int", GLenum.LESS>>, <<GLenum.DEPTH_RANGE, "floats", <<PosZero, OneNum>>>>, <<GLenum.DEPTH_TEST, "boolean", FALSE>>,
     <<GLenum.DEPTH_WRITEMASK, "boolean", TRUE>>, <<GLenum.DITHER, "boolean", TRUE>>, <<GLenum.FRAMEBUFFER_BINDING, "object", Null>>, <<GLenum.FRONT_FACE, "int", GLenum.CCW>>, <<GLenum.GENERATE_MIPMAP_HINT, "int", GLenum.DONT_CARE>>,
     <<GLenum.LINE_WIDTH, "number", OneNum>>, <<GLenum.PACK_ALIGNMENT, "int", 4>>, <<GLenum.POLYGON_OFFSET_FACTOR, "number", PosZero>>, <<GLenum.POLYGON_OFFSET_FILL, "boolean", FALSE>>, <<GLenum.POLYGON_OFFSET_UNITS, "number", PosZero>>,
     <<GLenum.RENDERBUFFER_BINDING, "object", Null>>, <<GLenum.SAMPLE_ALPHA_TO_COVERAGE, "boolean", FALSE>>, <<GLenum.SAMPLE_COVERAGE, "boolean", FALSE>>, <<GLenum.SAMPLE_COVERAGE_INVERT, "boolean", FALSE>>, <<GLenum.SAMPLE_COVERAGE_VALUE, "number", OneNum>>,
     <<GLenum.SCISSOR_BOX, "ints", <<0, 0, size[1], size[2]>>>>, <<GLenum.SCISSOR_TEST, "boolean", FALSE>>, <<GLenum.STENCIL_BACK_FAIL, "int", GLenum.KEEP>>, <<GLenum.STENCIL_BACK_FUNC, "int", GLenum.ALWAYS>>,
     <<GLenum.STENCIL_BACK_PASS_DEPTH_FAIL, "int", GLenum.KEEP>>, <<GLenum.STENCIL_BACK_PASS_DEPTH_PASS, "int", GLenum.KEEP>>, <<GLenum.STENCIL_BACK_REF, "int", 0>>, <<GLenum.STENCIL_BACK_VALUE_MASK, "number", GlOnes>>,
     <<GLenum.STENCIL_BACK_WRITEMASK, "number", GlOnes>>, <<GLenum.STENCIL_CLEAR_VALUE, "int", 0>>, <<GLenum.STENCIL_FAIL, "int", GLenum.KEEP>>, <<GLenum.STENCIL_FUNC, "int", GLenum.ALWAYS>>, <<GLenum.STENCIL_PASS_DEPTH_FAIL, "int", GLenum.KEEP>>,
     <<GLenum.STENCIL_PASS_DEPTH_PASS, "int", GLenum.KEEP>>, <<GLenum.STENCIL_REF, "int", 0>>, <<GLenum.STENCIL_TEST, "boolean", FALSE>>, <<GLenum.STENCIL_VALUE_MASK, "number", GlOnes>>, <<GLenum.STENCIL_WRITEMASK, "number", GlOnes>>,
     <<GLenum.UNPACK_ALIGNMENT, "int", 4>>, <<GLenum.UNPACK_COLORSPACE_CONVERSION_WEBGL, "int", GLenum.BROWSER_DEFAULT_WEBGL>>, <<GLenum.UNPACK_FLIP_Y_WEBGL, "boolean", FALSE>>, <<GLenum.UNPACK_PREMULTIPLY_ALPHA_WEBGL, "boolean", FALSE>>,
     <<GLenum.VIEWPORT, "ints", <<0, 0, size[1], size[2]>>>> >>
GlMoreRows ==
  << <<GLenum.COPY_READ_BUFFER_BINDING, "object", Null>>, <<GLenum.COPY_WRITE_BUFFER_BINDING, "object", Null>>, <<GLenum.FRAGMENT_SHADER_DERIVATIVE_HINT, "int", GLenum.DONT_CARE>>, <<GLenum.PACK_ROW_LENGTH, "int", 0>>,
     <<GLenum.PACK_SKIP_PIXELS, "int", 0>>, <<GLenum.PACK_SKIP_ROWS, "int", 0>>, <<GLenum.PIXEL_PACK_BUFFER_BINDING, "object", Null>>, <<GLenum.PIXEL_UNPACK_BUFFER_BINDING, "object", Null>>, <<GLenum.RASTERIZER_DISCARD, "boolean", FALSE>>,
     <<GLenum.READ_FRAMEBUFFER_BINDING, "object", Null>>, <<GLenum.TRANSFORM_FEEDBACK_BUFFER_BINDING, "object", Null>>, <<GLenum.UNIFORM_BUFFER_BINDING, "object", Null>>, <<GLenum.UNPACK_IMAGE_HEIGHT, "int", 0>>,
     <<GLenum.UNPACK_ROW_LENGTH, "int", 0>>, <<GLenum.UNPACK_SKIP_IMAGES, "int", 0>>, <<GLenum.UNPACK_SKIP_PIXELS, "int", 0>>, <<GLenum.UNPACK_SKIP_ROWS, "int", 0>> >>
GlLimitRows ==
  << <<GLenum.ALIASED_LINE_WIDTH_RANGE, "floats", <<OneNum, OneNum>>>>, <<GLenum.ALIASED_POINT_SIZE_RANGE, "floats", <<OneNum, NumFromInt(GlMost)>>>>, <<GLenum.COMPRESSED_TEXTURE_FORMATS, "uints", <<>>>>,
     <<GLenum.MAX_COMBINED_TEXTURE_IMAGE_UNITS, "int", GlUnits>>, <<GLenum.MAX_CUBE_MAP_TEXTURE_SIZE, "int", GlMost>>, <<GLenum.MAX_FRAGMENT_UNIFORM_VECTORS, "int", 224>>, <<GLenum.MAX_RENDERBUFFER_SIZE, "int", GlMost>>,
     <<GLenum.MAX_TEXTURE_IMAGE_UNITS, "int", 16>>, <<GLenum.MAX_TEXTURE_SIZE, "int", GlMost>>, <<GLenum.MAX_VARYING_VECTORS, "int", 15>>, <<GLenum.MAX_VERTEX_ATTRIBS, "int", GlAttributes>>,
     <<GLenum.MAX_VERTEX_TEXTURE_IMAGE_UNITS, "int", 16>>, <<GLenum.MAX_VERTEX_UNIFORM_VECTORS, "int", 256>>, <<GLenum.MAX_VIEWPORT_DIMS, "ints", <<GlMost, GlMost>>>>, <<GLenum.SAMPLE_BUFFERS, "int", 0>>, <<GLenum.SAMPLES, "int", 0>>,
     <<GLenum.SUBPIXEL_BITS, "int", 4>> >>
GlTable(rows) == WebFold(LAMBDA held, row : (row[1] :> row[3]) @@ held, <<>>, rows)
GlKindTable(rows) == WebFold(LAMBDA held, row : (row[1] :> row[2]) @@ held, <<>>, rows)
GlStateKinds == GlKindTable(GlRows(<<1, 1>>) \o GlMoreRows \o GlTwoRows)
GlLimitKinds == GlKindTable(GlLimitRows)
GlLimits == GlTable(GlLimitRows)

GlSize(s, canvas) == LET sides == CanvasSides(s, canvas) IN <<IntegerMax(1, IntegerMin(GlMost, sides[1])), IntegerMax(1, IntegerMin(GlMost, sides[2]))>>
GlAttributeStart == [buffer |-> Null, isEnabled |-> FALSE, size |-> 4, type |-> GLenum.FLOAT, isNormalized |-> FALSE, isInteger |-> FALSE, stride |-> 0, offset |-> 0, told |-> PosZero, divisor |-> 0]
GlArraysStart == [elements |-> Null, list |-> Repeat(GlAttributeStart, GlAttributes) \o <<>>]
\* What a context is at first, and again once it is restored.
GlStart(version, attributes, format, size) ==
  [errors |-> <<>>, extensions |-> <<>>, state |-> GlTable(GlRows(size) \o (IF version = 2 THEN GlMoreRows \o GlTwoRows ELSE <<>>)), units |-> Repeat(<<>>, GlUnits) \o <<>>, arrays |-> GlArraysStart, array |-> Null,
   currents |-> Repeat([kind |-> "float", list |-> <<PosZero, PosZero, PosZero, OneNum>>], GlAttributes) \o <<>>, buffers |-> GlBuffersOf(attributes, format, size), size |-> size, format |-> format, stage |-> Absent] @@ (IF version = 2 THEN GlTwoStart ELSE <<>>)
GlModes == [webgl |-> 1, webgl2 |-> 2]
GlGetContext(s, canvas, mode, options) ==
  LET Is(name) == options[name] = True
      attributes == [options EXCEPT !["antialias"] = False]
      size == GlSize(s, canvas)
      format == IF Is("alpha") THEN GLenum.RGBA8 ELSE GLenum.RGB8
      era == GlMark(s)
      made == WebAlloc(era.s, IF mode = "webgl" THEN "WebGLRenderingContext" ELSE "WebGL2RenderingContext",
                       [canvas |-> canvas, version |-> GlModes[mode], asked |-> options, attributes |-> attributes, loss |-> Absent, era |-> era.v, space |-> N("srgb"), unpackSpace |-> N("srgb")] @@ GlStart(GlModes[mode], attributes, format, size))
      failed == WebFireWith(s, canvas, "WebGLContextEvent", N("webglcontextcreationerror"), [cancelable |-> True, statusMessage |-> Str(N("This host draws WebGL without a graphics processor"))])
  IN IF Is("failIfMajorPerformanceCaveat") THEN Ok(failed.s, Null) ELSE Ok(GlShow(CanvasPutOn(made.s, canvas, [mode |-> mode, context |-> made.v]), made.v), made.v)
GlIsMode(mode) == mode \in {"webgl", "webgl2"}
\* The width or the height of the canvas was set, which gives the context a new drawing buffer. Its viewport stays.
GlResized(s, canvas) ==
  LET this == CanvasOf(s, canvas).context
      slots == Slots(s, this)
      size == GlSize(s, canvas)
  IN GlShow(SetSlots(s, this, [size |-> size, buffers |-> GlBuffersOf(slots.attributes, slots.format, size)]), this)

\* The drawing buffer as the canvas shows it.
GlPicture(slots) ==
  LET color == slots.buffers.color
      sides == slots.size
  IN [k |-> "drawn", width |-> sides[1], height |-> sides[2], space |-> slots.space, image |-> color, isMultiplied |-> slots.attributes["premultipliedAlpha"] = True]
\* Whether the page shows what a canvas holds, which it doesn't for an offscreen canvas of its own.
GlIsSeen(s, canvas) == WebIs(s, canvas, "HTMLCanvasElement") \/ WebSlotOr(s, canvas, "shower", Null) # Null
\* Shows what was drawn. Where the page didn't ask to preserve it, the context waits for a frame.
GlShow(s, this) ==
  LET slots == Slots(s, this)
      picture == GlPicture(slots)
      sides == CanvasSides(s, slots.canvas)
      isKept == slots.attributes["preserveDrawingBuffer"] = True \/ ~GlIsSeen(s, slots.canvas)
      held == IF isKept THEN SetSlots(s, this, [stage |-> Absent]) ELSE WebFrameLater(SetWebState(SetSlots(s, this, [stage |-> "drawn"]), [unshown |-> WebState(s).unshown \cup {this}]))
  IN CanvasPutOn(held, slots.canvas, [image |-> IF sides[1] = 0 \/ sides[2] = 0 THEN [picture EXCEPT !.width = sides[1], !.height = sides[2]] ELSE picture])
\* A frame shows what was drawn since the last one.
GlShown(s) == IF WebState(s).unshown = {} THEN s ELSE WebFold(LAMBDA held, this : SetSlots(held, this, [stage |-> "shown"]), SetWebState(s, [unshown |-> {}]), SetToSeqFrom(WebState(s).unshown, <<>>))
\* The drawing buffer is emptied once a frame has shown it, where the page didn't ask to preserve it. That happens when something next uses it, so a page that
\* looks at its canvas in between still finds the picture, which the specification leaves open.
GlSettled(s, this) ==
  LET slots == Slots(s, this) IN
  IF slots.stage = "shown" THEN SetSlots(s, this, [buffers |-> GlBuffersOf(slots.attributes, slots.format, slots.size), stage |-> Absent]) ELSE s

\* Errors. A flag that is set already stays as it is, and getError takes the first one that was set.
GlNote(s, this, error) == LET errors == Slots(s, this).errors IN IF error \in Range(errors) THEN s ELSE SetSlots(s, this, [errors |-> Append(errors, error)])
GlFail(s, this, error) == Ok(GlNote(s, this, error), Undefined)
GlFailNull(s, this, error) == Ok(GlNote(s, this, error), Null)
GlDone(s, this, fields) == Ok(SetSlots(s, this, fields), Undefined)
WebGLRenderingContextBase_getError(s, this, a) ==
  LET slots == Slots(s, this) IN
  IF slots.errors = <<>> THEN Ok(s, IntV(GLenum.NO_ERROR)) ELSE Ok(SetSlots(s, this, [errors |-> Tail(slots.errors)]), IntV(slots.errors[1]))

\* An object that the page can't see. Two of them differ, and one that nothing holds any more is gone, so unlike a count, a mark doesn't keep a page from
\* coming back to what it was.
GlMark(s) == Alloc(s, MakeObject(Null, "ordinary", [isPassed |-> FALSE]))
\* The steps before each method ("The WebGL context"): the result where the method doesn't run, or Absent. An object of the page is valid until its context is lost,
\* and one that another context made is refused too. a has the arguments whose type is such an object.
GlOwns(s, this, v) == LET slots == Slots(s, v) IN slots.context = this /\ slots.era = Slots(s, this).era /\ Slots(s, this).loss = Absent
GlHeld(s, this, a, result) ==
  LET context == WebSlotOr(s, this, "context", this)
      value == Ok(s, IF result = "null" THEN Null ELSE Undefined)
      isForeign == \E i \in DOMAIN a : IF IsObject(a[i]) THEN ~GlOwns(s, context, a[i]) ELSE FALSE
  IN IF Slots(s, context).loss # Absent THEN IF result = "made" THEN Absent ELSE value
     ELSE IF isForeign THEN Ok(GlNote(s, context, GLenum.INVALID_OPERATION), Val(value)) ELSE Absent
GlMake(s, this, name, slots) == LET own == Slots(s, this) IN WebAlloc(s, name, [context |-> this, era |-> IF own.loss = Absent THEN own.era ELSE Null, label |-> <<>>, isDeleted |-> FALSE] @@ slots)
WebGLObject_get_label(s, this) == Ok(s, Str(Slots(s, this).label))
WebGLObject_set_label(s, this, v) == Ok(SetSlots(s, this, [label |-> v.value]), Undefined)

\* Values between scripts and the model. A constant that is no integer of TLA+ is none of OpenGL's.
GlInt(v) == IF v.value.k = "int" THEN v.value.i ELSE IF NumLess(NumFromInt(2147483647), v.value) THEN -1 ELSE NumToInt(v.value)
\* A size or an offset in bytes, which is cut at a value that no buffer of this host has.
GlBytes(v) == CanvasWhole(v.value)
GlBlockOf(list, type) == LET bytes == ConcatMap(list, LAMBDA n : NumericToRawBytes(type, Num(n), TRUE)) IN BlockStore(ZeroBlock(Len(bytes)), 0, bytes)
GlArrayOf(s, list, name, type) ==
  LET block == GlBlockOf(list, type)
      buffer == StreamBuffer(s, block)
      view == StreamView(buffer.s, name, buffer.v, 0, block.size, ElementSize(type))
  IN Ok(view.s, view.v)
GlNumbers(list) == [i \in DOMAIN list |-> NumFromInt(list[i])] \o <<>>
GlBooleans(s, list) == CreateArrayFromList(s, [i \in DOMAIN list |-> Bool(list[i])] \o <<>>)
GlValue(s, kind, value) ==
  CASE kind = "int" -> Ok(s, IntV(value))
    [] kind = "number" -> Ok(s, Num(value))
    [] kind = "boolean" -> Ok(s, Bool(value))
    [] kind = "booleans" -> GlBooleans(s, value)
    [] kind = "floats" -> GlArrayOf(s, value, "Float32Array", "float32")
    [] kind = "ints" -> GlArrayOf(s, GlNumbers(value), "Int32Array", "int32")
    [] kind = "uints" -> GlArrayOf(s, GlNumbers(value), "Uint32Array", "uint32")
    [] OTHER -> Ok(s, value)

\* State.
GlGet(s, this, name) == Slots(s, this).state[name]
GlKeep(s, this, fields) == GlDone(s, this, [state |-> fields @@ Slots(s, this).state])
GlKeepIf(s, this, isGood, fields) == IF isGood THEN GlKeep(s, this, fields) ELSE GlFail(s, this, GLenum.INVALID_ENUM)
GlIsTwo(s, this) == Slots(s, this).version = 2
GlHas(s, this, name) == name \in DOMAIN Slots(s, this).extensions
GlUnit(s, this) == GlGet(s, this, GLenum.ACTIVE_TEXTURE) - GLenum.TEXTURE0 + 1
GlBound(s, this, unit, target) == LET bound == Slots(s, this).units[unit] IN IF target \in DOMAIN bound THEN bound[target] ELSE Null
GlTextureQueries == (GLenum.TEXTURE_BINDING_2D :> GLenum.TEXTURE_2D) @@ (GLenum.TEXTURE_BINDING_CUBE_MAP :> GLenum.TEXTURE_CUBE_MAP)
GlMoreTextureQueries == (GLenum.TEXTURE_BINDING_3D :> GLenum.TEXTURE_3D) @@ (GLenum.TEXTURE_BINDING_2D_ARRAY :> GLenum.TEXTURE_2D_ARRAY)
GlBitQueries == <<GLenum.RED_BITS, GLenum.GREEN_BITS, GLenum.BLUE_BITS, GLenum.ALPHA_BITS, GLenum.DEPTH_BITS, GLenum.STENCIL_BITS>>
GlClamped(v) == IF NumIsNaN(v) THEN PosZero ELSE MathMin2(OneNum, MathMax2(PosZero, v))
WebGLRenderingContextBase_getParameter(s, this, a) ==
  LET name == GlInt(a[1])
      slots == Slots(s, this)
      isTwo == slots.version = 2
      bindings == IF isTwo THEN GlMoreTextureQueries @@ GlTextureQueries ELSE GlTextureQueries
      reading == GlReadWay(s, this)
      Text(units) == Ok(s, Str(units))
      more == IF isTwo THEN GlTwoFact(s, this, name) ELSE GlOldFact(s, this, name)
  IN CASE name \in DOMAIN slots.state -> GlValue(s, GlStateKinds[name], slots.state[name])
       [] name \in DOMAIN GlLimits -> GlValue(s, GlLimitKinds[name], GlLimits[name])
       [] name \in DOMAIN bindings -> Ok(s, GlBound(s, this, GlUnit(s, this), bindings[name]))
       [] name = GLenum.ELEMENT_ARRAY_BUFFER_BINDING -> Ok(s, GlArrays(s, this).elements)
       [] name \in Range(GlBitQueries) -> Ok(s, IntV(GlBits(s, this)[CHOOSE i \in DOMAIN GlBitQueries : GlBitQueries[i] = name]))
       [] name \in {GLenum.IMPLEMENTATION_COLOR_READ_FORMAT, GLenum.IMPLEMENTATION_COLOR_READ_TYPE} ->
            IF reading = Absent THEN GlFailNull(s, this, GLenum.INVALID_OPERATION) ELSE Ok(s, IntV(reading[IF name = GLenum.IMPLEMENTATION_COLOR_READ_FORMAT THEN 1 ELSE 2]))
       [] name \in DOMAIN GlStrings -> Text(GlStrings[name])
       [] name = GLenum.VERSION -> Text(IF isTwo THEN N("WebGL 2.0") ELSE N("WebGL 1.0"))
       [] name = GLenum.SHADING_LANGUAGE_VERSION -> Text(IF isTwo THEN N("WebGL GLSL ES 3.00") ELSE N("WebGL GLSL ES 1.0"))
       [] OTHER -> IF more = Absent THEN GlFailNull(s, this, GLenum.INVALID_ENUM) ELSE more

WebGLRenderingContextBase_get_canvas(s, this) == Ok(s, Slots(s, this).canvas)
WebGLRenderingContextBase_get_drawingBufferWidth(s, this) == Ok(s, IntV(Slots(s, this).size[1]))
WebGLRenderingContextBase_get_drawingBufferHeight(s, this) == Ok(s, IntV(Slots(s, this).size[2]))
WebGLRenderingContextBase_get_drawingBufferFormat(s, this) == Ok(s, IntV(Slots(s, this).format))
WebGLRenderingContextBase_get_drawingBufferColorSpace(s, this) == Ok(s, Str(Slots(s, this).space))
WebGLRenderingContextBase_set_drawingBufferColorSpace(s, this, v) ==
  LET slots == Slots(s, this) IN
  Ok(IF slots.space = v.value THEN s ELSE GlShow(SetSlots(s, this, [space |-> v.value, buffers |-> GlBuffersOf(slots.attributes, slots.format, slots.size)]), this), Undefined)
WebGLRenderingContextBase_get_unpackColorSpace(s, this) == Ok(s, Str(Slots(s, this).unpackSpace))
WebGLRenderingContextBase_set_unpackColorSpace(s, this, v) == GlDone(s, this, [unpackSpace |-> v.value])
WebGLRenderingContextBase_drawingBufferStorage(s, this, a) ==
  LET slots == Slots(s, this)
      format == GlInt(a[1])
      size == <<GlBytes(a[2]), GlBytes(a[3])>>
      given == IntegerMax(1, size[1])
      high == IntegerMax(1, size[2])
  IN CASE slots.attributes["alpha"] # True -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] format \notin ({GLenum.RGBA8} \cup (IF slots.version = 2 THEN {GLenum.SRGB8_ALPHA8} ELSE {})) -> GlFail(s, this, GLenum.INVALID_ENUM)
       [] size[1] > GlMost \/ size[2] > GlMost -> GlFail(s, this, GLenum.INVALID_VALUE)
       [] OTHER -> Ok(GlShow(SetSlots(s, this, [format |-> format, size |-> <<given, high>>, buffers |-> GlBuffersOf(slots.attributes, format, <<given, high>>)]), this), Undefined)
WebGLRenderingContextBase_getContextAttributes(s, this, a) ==
  LET slots == Slots(s, this)
      made == WebOfDictionary(s, "WebGLContextAttributes", slots.attributes)
  IN IF slots.loss # Absent THEN Ok(s, Null) ELSE Ok(made.s, made.v)
WebGLRenderingContextBase_isContextLost(s, this, a) == Ok(s, Bool(Slots(s, this).loss # Absent))

WebGLRenderingContextBase_activeTexture(s, this, a) == LET unit == GlInt(a[1]) IN GlKeepIf(s, this, unit \in GLenum.TEXTURE0..(GLenum.TEXTURE0 + GlUnits - 1), GLenum.ACTIVE_TEXTURE :> unit)
GlFour(a) == [i \in 1..4 |-> a[i].value] \o <<>>
GlFourClamped(a) == [i \in 1..4 |-> GlClamped(a[i].value)] \o <<>>
\* WebGL 2.0 keeps colors as they are given, since framebuffers can hold any number.
WebGLRenderingContextBase_blendColor(s, this, a) == GlKeep(s, this, GLenum.BLEND_COLOR :> IF GlIsTwo(s, this) THEN GlFour(a) ELSE GlFourClamped(a))
WebGLRenderingContextBase_clearColor(s, this, a) == GlKeep(s, this, GLenum.COLOR_CLEAR_VALUE :> IF GlIsTwo(s, this) THEN GlFour(a) ELSE GlFourClamped(a))
WebGLRenderingContextBase_clearDepth(s, this, a) == GlKeep(s, this, GLenum.DEPTH_CLEAR_VALUE :> GlClamped(a[1].value))
WebGLRenderingContextBase_clearStencil(s, this, a) == GlKeep(s, this, GLenum.STENCIL_CLEAR_VALUE :> GlInt(a[1]))
GlEquations(s, this) == {GLenum.FUNC_ADD, GLenum.FUNC_SUBTRACT, GLenum.FUNC_REVERSE_SUBTRACT} \cup (IF GlIsTwo(s, this) \/ GlHas(s, this, "EXT_blend_minmax") THEN {GLenum.MIN, GLenum.MAX} ELSE {})
GlBlendEquation(s, this, color, alpha) == GlKeepIf(s, this, {color, alpha} \subseteq GlEquations(s, this), (GLenum.BLEND_EQUATION_RGB :> color) @@ (GLenum.BLEND_EQUATION_ALPHA :> alpha))
WebGLRenderingContextBase_blendEquation(s, this, a) == GlBlendEquation(s, this, GlInt(a[1]), GlInt(a[1]))
WebGLRenderingContextBase_blendEquationSeparate(s, this, a) == GlBlendEquation(s, this, GlInt(a[1]), GlInt(a[2]))
GlFactors ==
  {GLenum.ZERO, GLenum.ONE, GLenum.SRC_COLOR, GLenum.ONE_MINUS_SRC_COLOR, GLenum.DST_COLOR, GLenum.ONE_MINUS_DST_COLOR, GLenum.SRC_ALPHA, GLenum.ONE_MINUS_SRC_ALPHA, GLenum.DST_ALPHA, GLenum.ONE_MINUS_DST_ALPHA,
   GLenum.CONSTANT_COLOR, GLenum.ONE_MINUS_CONSTANT_COLOR, GLenum.CONSTANT_ALPHA, GLenum.ONE_MINUS_CONSTANT_ALPHA}
GlBlendFunc(s, this, source, target, sourceAlpha, targetAlpha) ==
  LET colors == {GLenum.CONSTANT_COLOR, GLenum.ONE_MINUS_CONSTANT_COLOR}
      alphas == {GLenum.CONSTANT_ALPHA, GLenum.ONE_MINUS_CONSTANT_ALPHA}
      targets == GlFactors \cup (IF GlIsTwo(s, this) THEN {GLenum.SRC_ALPHA_SATURATE} ELSE {})
  IN CASE ~({source, sourceAlpha} \subseteq (GlFactors \cup {GLenum.SRC_ALPHA_SATURATE})) \/ ~({target, targetAlpha} \subseteq targets) -> GlFail(s, this, GLenum.INVALID_ENUM)
       [] (source \in colors /\ target \in alphas) \/ (source \in alphas /\ target \in colors) -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] OTHER -> GlKeep(s, this, (GLenum.BLEND_SRC_RGB :> source) @@ (GLenum.BLEND_DST_RGB :> target) @@ (GLenum.BLEND_SRC_ALPHA :> sourceAlpha) @@ (GLenum.BLEND_DST_ALPHA :> targetAlpha))
WebGLRenderingContextBase_blendFunc(s, this, a) == GlBlendFunc(s, this, GlInt(a[1]), GlInt(a[2]), GlInt(a[1]), GlInt(a[2]))
WebGLRenderingContextBase_blendFuncSeparate(s, this, a) == GlBlendFunc(s, this, GlInt(a[1]), GlInt(a[2]), GlInt(a[3]), GlInt(a[4]))
WebGLRenderingContextBase_colorMask(s, this, a) == GlKeep(s, this, GLenum.COLOR_WRITEMASK :> [i \in 1..4 |-> a[i] = True] \o <<>>)
GlFaces == {GLenum.FRONT, GLenum.BACK, GLenum.FRONT_AND_BACK}
GlTests == {GLenum.NEVER, GLenum.LESS, GLenum.EQUAL, GLenum.LEQUAL, GLenum.GREATER, GLenum.NOTEQUAL, GLenum.GEQUAL, GLenum.ALWAYS}
WebGLRenderingContextBase_cullFace(s, this, a) == GlKeepIf(s, this, GlInt(a[1]) \in GlFaces, GLenum.CULL_FACE_MODE :> GlInt(a[1]))
WebGLRenderingContextBase_frontFace(s, this, a) == GlKeepIf(s, this, GlInt(a[1]) \in {GLenum.CW, GLenum.CCW}, GLenum.FRONT_FACE :> GlInt(a[1]))
WebGLRenderingContextBase_depthFunc(s, this, a) == GlKeepIf(s, this, GlInt(a[1]) \in GlTests, GLenum.DEPTH_FUNC :> GlInt(a[1]))
WebGLRenderingContextBase_depthMask(s, this, a) == GlKeep(s, this, GLenum.DEPTH_WRITEMASK :> (a[1] = True))
WebGLRenderingContextBase_depthRange(s, this, a) ==
  LET range == <<GlClamped(a[1].value), GlClamped(a[2].value)>> IN IF NumLess(range[2], range[1]) THEN GlFail(s, this, GLenum.INVALID_OPERATION) ELSE GlKeep(s, this, GLenum.DEPTH_RANGE :> range)
GlCapabilities(s, this) ==
  {GLenum.BLEND, GLenum.CULL_FACE, GLenum.DEPTH_TEST, GLenum.DITHER, GLenum.POLYGON_OFFSET_FILL, GLenum.SAMPLE_ALPHA_TO_COVERAGE, GLenum.SAMPLE_COVERAGE, GLenum.SCISSOR_TEST, GLenum.STENCIL_TEST}
  \cup (IF GlIsTwo(s, this) THEN {GLenum.RASTERIZER_DISCARD} ELSE {})
WebGLRenderingContextBase_enable(s, this, a) == GlKeepIf(s, this, GlInt(a[1]) \in GlCapabilities(s, this), GlInt(a[1]) :> TRUE)
WebGLRenderingContextBase_disable(s, this, a) == GlKeepIf(s, this, GlInt(a[1]) \in GlCapabilities(s, this), GlInt(a[1]) :> FALSE)
WebGLRenderingContextBase_isEnabled(s, this, a) ==
  IF Slots(s, this).loss # Absent THEN Ok(s, False) ELSE IF GlInt(a[1]) \in GlCapabilities(s, this) THEN Ok(s, Bool(GlGet(s, this, GlInt(a[1])))) ELSE Ok(GlNote(s, this, GLenum.INVALID_ENUM), False)
WebGLRenderingContextBase_finish(s, this, a) == Ok(s, Undefined)
WebGLRenderingContextBase_flush(s, this, a) == Ok(s, Undefined)
WebGLRenderingContextBase_hint(s, this, a) ==
  LET target == GlInt(a[1])
      targets == {GLenum.GENERATE_MIPMAP_HINT} \cup (IF GlHasSlopes(s, this) THEN {GLenum.FRAGMENT_SHADER_DERIVATIVE_HINT} ELSE {})
  IN GlKeepIf(s, this, target \in targets /\ GlInt(a[2]) \in {GLenum.FASTEST, GLenum.NICEST, GLenum.DONT_CARE}, target :> GlInt(a[2]))
WebGLRenderingContextBase_lineWidth(s, this, a) ==
  IF NumIsNaN(a[1].value) \/ ~NumLess(PosZero, a[1].value) THEN GlFail(s, this, GLenum.INVALID_VALUE) ELSE GlKeep(s, this, GLenum.LINE_WIDTH :> a[1].value)
GlStoreFlags == {GLenum.UNPACK_FLIP_Y_WEBGL, GLenum.UNPACK_PREMULTIPLY_ALPHA_WEBGL}
GlStoreCounts == {GLenum.PACK_ROW_LENGTH, GLenum.PACK_SKIP_PIXELS, GLenum.PACK_SKIP_ROWS, GLenum.UNPACK_IMAGE_HEIGHT, GLenum.UNPACK_ROW_LENGTH, GLenum.UNPACK_SKIP_IMAGES, GLenum.UNPACK_SKIP_PIXELS, GLenum.UNPACK_SKIP_ROWS}
WebGLRenderingContextBase_pixelStorei(s, this, a) ==
  LET name == GlInt(a[1])
      value == GlInt(a[2])
      Keep(isGood) == IF isGood THEN GlKeep(s, this, name :> value) ELSE GlFail(s, this, GLenum.INVALID_VALUE)
  IN CASE name \in GlStoreFlags -> GlKeep(s, this, name :> (value # 0))
       [] name \in {GLenum.PACK_ALIGNMENT, GLenum.UNPACK_ALIGNMENT} -> Keep(value \in {1, 2, 4, 8})
       [] name = GLenum.UNPACK_COLORSPACE_CONVERSION_WEBGL -> Keep(value \in {GLenum.NONE, GLenum.BROWSER_DEFAULT_WEBGL})
       [] name \in GlStoreCounts /\ GlIsTwo(s, this) -> Keep(value >= 0)
       [] OTHER -> GlFail(s, this, GLenum.INVALID_ENUM)
WebGLRenderingContextBase_polygonOffset(s, this, a) == GlKeep(s, this, (GLenum.POLYGON_OFFSET_FACTOR :> a[1].value) @@ (GLenum.POLYGON_OFFSET_UNITS :> a[2].value))
WebGLRenderingContextBase_sampleCoverage(s, this, a) == GlKeep(s, this, (GLenum.SAMPLE_COVERAGE_VALUE :> GlClamped(a[1].value)) @@ (GLenum.SAMPLE_COVERAGE_INVERT :> (a[2] = True)))
GlBoxOf(s, this, a, name, most) ==
  LET box == [i \in 1..4 |-> GlInt(a[i])] \o <<>> IN IF box[3] < 0 \/ box[4] < 0 THEN GlFail(s, this, GLenum.INVALID_VALUE) ELSE GlKeep(s, this, name :> <<box[1], box[2], IntegerMin(box[3], most), IntegerMin(box[4], most)>>)
WebGLRenderingContextBase_scissor(s, this, a) == GlBoxOf(s, this, a, GLenum.SCISSOR_BOX, 2147483647)
WebGLRenderingContextBase_viewport(s, this, a) == GlBoxOf(s, this, a, GLenum.VIEWPORT, GlMost)
\* The state of the faces that a constant names, where names has the constant of the front's state and that of the back's for each field.
GlFaced(face, names, values) ==
  LET Side(i) == WebFold(LAMBDA held, k : (names[k][i] :> values[k]) @@ held, <<>>, [k \in DOMAIN names |-> k] \o <<>>) IN
  (IF face = GLenum.BACK THEN <<>> ELSE Side(1)) @@ (IF face = GLenum.FRONT THEN <<>> ELSE Side(2))
GlStencilFunc(s, this, face, test, value, mask) ==
  GlKeepIf(s, this, face \in GlFaces /\ test \in GlTests,
           GlFaced(face, <<<<GLenum.STENCIL_FUNC, GLenum.STENCIL_BACK_FUNC>>, <<GLenum.STENCIL_REF, GLenum.STENCIL_BACK_REF>>, <<GLenum.STENCIL_VALUE_MASK, GLenum.STENCIL_BACK_VALUE_MASK>>>>, <<test, value, mask>>))
WebGLRenderingContextBase_stencilFunc(s, this, a) == GlStencilFunc(s, this, GLenum.FRONT_AND_BACK, GlInt(a[1]), GlInt(a[2]), a[3].value)
WebGLRenderingContextBase_stencilFuncSeparate(s, this, a) == GlStencilFunc(s, this, GlInt(a[1]), GlInt(a[2]), GlInt(a[3]), a[4].value)
GlStencilMask(s, this, face, mask) == GlKeepIf(s, this, face \in GlFaces, GlFaced(face, <<<<GLenum.STENCIL_WRITEMASK, GLenum.STENCIL_BACK_WRITEMASK>>>>, <<mask>>))
WebGLRenderingContextBase_stencilMask(s, this, a) == GlStencilMask(s, this, GLenum.FRONT_AND_BACK, a[1].value)
WebGLRenderingContextBase_stencilMaskSeparate(s, this, a) == GlStencilMask(s, this, GlInt(a[1]), a[2].value)
GlStencilOps == {GLenum.KEEP, GLenum.ZERO, GLenum.REPLACE, GLenum.INCR, GLenum.DECR, GLenum.INVERT, GLenum.INCR_WRAP, GLenum.DECR_WRAP}
GlStencilOp(s, this, face, ops) ==
  GlKeepIf(s, this, face \in GlFaces /\ Range(ops) \subseteq GlStencilOps,
           GlFaced(face, <<<<GLenum.STENCIL_FAIL, GLenum.STENCIL_BACK_FAIL>>, <<GLenum.STENCIL_PASS_DEPTH_FAIL, GLenum.STENCIL_BACK_PASS_DEPTH_FAIL>>, <<GLenum.STENCIL_PASS_DEPTH_PASS, GLenum.STENCIL_BACK_PASS_DEPTH_PASS>>>>, ops))
WebGLRenderingContextBase_stencilOp(s, this, a) == GlStencilOp(s, this, GLenum.FRONT_AND_BACK, <<GlInt(a[1]), GlInt(a[2]), GlInt(a[3])>>)
WebGLRenderingContextBase_stencilOpSeparate(s, this, a) == GlStencilOp(s, this, GlInt(a[1]), <<GlInt(a[2]), GlInt(a[3]), GlInt(a[4])>>)

\* Extensions. Each is an object that the page gets once it asks for it, until the context is lost.
GlExtensions(version) == (IF version = 2 THEN <<>> ELSE GlOldExtensions) \o <<[units |-> N("WEBGL_lose_context"), name |-> "WEBGL_lose_context"]>>
WebGLRenderingContextBase_getSupportedExtensions(s, this, a) == LET list == GlExtensions(Slots(s, this).version) IN CreateArrayFromList(s, [i \in DOMAIN list |-> Str(list[i].units)] \o <<>>)
WebGLRenderingContextBase_getExtension(s, this, a) ==
  LET slots == Slots(s, this)
      asked == WebLower(a[1].value)
      found == SelectSeq(GlExtensions(slots.version), LAMBDA one : WebLower(one.units) = asked)
      name == found[1].name
      made == WebAlloc(s, name, [context |-> this])
      state == IF name = "OES_standard_derivatives" THEN (GLenum.FRAGMENT_SHADER_DERIVATIVE_HINT :> GLenum.DONT_CARE) @@ slots.state ELSE slots.state
  IN IF found = <<>> THEN Ok(s, Null) ELSE IF name \in DOMAIN slots.extensions THEN Ok(s, slots.extensions[name]) ELSE Ok(SetSlots(made.s, this, [extensions |-> (name :> made.v) @@ slots.extensions, state |-> state]), made.v)

\* The loss of a context ("The Context Lost Event" and "The Context Restored Event"), which only WEBGL_lose_context brings about here.
GlTask(s, this, step) == CanvasTask(s, [step |-> step, context |-> this])
WEBGL_lose_context_loseContext(s, this, a) ==
  LET context == Slots(s, this).context
      slots == Slots(s, context)
      extensions == slots.extensions
      kept == IF "WEBGL_lose_context" \in DOMAIN extensions THEN "WEBGL_lose_context" :> extensions["WEBGL_lose_context"] ELSE <<>>
      lost == SetSlots(s, context, [loss |-> [isRestorable |-> FALSE, isComing |-> FALSE], errors |-> <<GLenum.CONTEXT_LOST_WEBGL>>, extensions |-> kept])
  IN IF slots.loss # Absent THEN GlFail(s, context, GLenum.INVALID_OPERATION) ELSE Ok(GlTask(lost, context, "lost"), Undefined)
WEBGL_lose_context_restoreContext(s, this, a) ==
  LET context == Slots(s, this).context
      loss == Slots(s, context).loss
      isRefused == IF loss = Absent THEN TRUE ELSE ~loss.isRestorable
  IN IF isRefused THEN GlFail(s, context, GLenum.INVALID_OPERATION) ELSE IF loss.isComing THEN Ok(s, Undefined)
     ELSE Ok(GlTask(SetSlots(s, context, [loss |-> [loss EXCEPT !.isComing = TRUE]]), context, "restored"), Undefined)
GlFire(s, context, type) == WebFireWith(s, Slots(s, context).canvas, "WebGLContextEvent", type, [cancelable |-> True])
GlRunTask(s, task) ==
  LET slots == Slots(s, task.context)
      told == GlFire(s, task.context, N("webglcontextlost"))
      after == Slots(told.s, task.context).loss
      size == GlSize(s, slots.canvas)
      attributes == slots.attributes
      era == GlMark(s)
      fresh == SetSlots(era.s, task.context, [loss |-> Absent, era |-> era.v] @@ [GlStart(slots.version, attributes, IF attributes["alpha"] = True THEN GLenum.RGBA8 ELSE GLenum.RGB8, size) EXCEPT !.extensions = slots.extensions])
  IN IF task.step = "ready" THEN GlMakeReady(s, task.context, task.fence) ELSE IF task.step = "lost" THEN IF Val(told) = False /\ after # Absent THEN SetSlots(told.s, task.context, [loss |-> [isRestorable |-> TRUE, isComing |-> FALSE]]) ELSE told.s
     ELSE GlFire(GlShow(fresh, task.context), task.context, N("webglcontextrestored")).s
