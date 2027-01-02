\* The buffers, renderbuffers, framebuffers and vertex attributes of WebGL (WebGL 1.0 §5.14.5 to §5.14.7 and §5.14.10, and the same of WebGL 2.0). An object has slots
\* context, era, label and isDeleted, and each but a program and a shader has isBound once it was bound. Slots of their own are
\*   a buffer: kind, which is none until the first binding, and then elements or other, block, its bytes, and usage
\*   a renderbuffer: image, asked, the format as the page gave it, and samples
\*   a framebuffer: attachments, a function from the attachment point to [object, face, level, layer], draws and reads, its draw buffers and its read buffer.
\* A deleted object stays as it is for those that still hold it.
GlIsLive(s, v) == IF v = Null THEN FALSE ELSE ~Slots(s, v).isDeleted
GlIsKnown(s, this, v) == IF v = Null THEN False ELSE Bool(GlOwns(s, this, v) /\ Slots(s, v).isBound /\ GlIsLive(s, v))
GlIsSpent(s, v) == v # Null /\ ~GlIsLive(s, v)
GlDelete(s, v) == SetSlots(s, v, [isDeleted |-> TRUE])

\* Vertex arrays: what the elements of draws and each attribute read, in the context or in the vertex array object that is bound.
GlArrays(s, this) == LET slots == Slots(s, this) IN IF slots.array = Null THEN slots.arrays ELSE Slots(s, slots.array).arrays
GlPutArrays(s, this, arrays) == LET slots == Slots(s, this) IN SetSlots(s, IF slots.array = Null THEN this ELSE slots.array, [arrays |-> arrays])

\* Buffers.
GlBindings ==
  (GLenum.ARRAY_BUFFER :> GLenum.ARRAY_BUFFER_BINDING) @@ (GLenum.ELEMENT_ARRAY_BUFFER :> GLenum.ELEMENT_ARRAY_BUFFER_BINDING)
GlMoreBindings ==
  GlBindings @@ (GLenum.COPY_READ_BUFFER :> GLenum.COPY_READ_BUFFER_BINDING) @@ (GLenum.COPY_WRITE_BUFFER :> GLenum.COPY_WRITE_BUFFER_BINDING) @@ (GLenum.PIXEL_PACK_BUFFER :> GLenum.PIXEL_PACK_BUFFER_BINDING)
  @@ (GLenum.PIXEL_UNPACK_BUFFER :> GLenum.PIXEL_UNPACK_BUFFER_BINDING) @@ (GLenum.TRANSFORM_FEEDBACK_BUFFER :> GLenum.TRANSFORM_FEEDBACK_BUFFER_BINDING) @@ (GLenum.UNIFORM_BUFFER :> GLenum.UNIFORM_BUFFER_BINDING)
GlBindingsOf(s, this) == IF GlIsTwo(s, this) THEN GlMoreBindings ELSE GlBindings
GlBuffer(s, this, target) == IF target = GLenum.ELEMENT_ARRAY_BUFFER THEN GlArrays(s, this).elements ELSE GlGet(s, this, GlBindingsOf(s, this)[target])
GlPutBuffer(s, this, target, buffer) ==
  IF target = GLenum.ELEMENT_ARRAY_BUFFER THEN GlPutArrays(s, this, [GlArrays(s, this) EXCEPT !.elements = buffer]) ELSE SetSlots(s, this, [state |-> (GlBindingsOf(s, this)[target] :> buffer) @@ Slots(s, this).state])
WebGLRenderingContextBase_createBuffer(s, this, a) == LET made == GlMake(s, this, "WebGLBuffer", [isBound |-> FALSE, kind |-> "none", block |-> ZeroBlock(0), usage |-> GLenum.STATIC_DRAW, captors |-> 0]) IN Ok(made.s, made.v)
WebGLRenderingContextBase_isBuffer(s, this, a) == Ok(s, GlIsKnown(s, this, a[1]))
\* The kind that binding to a target gives a buffer that has none. The targets of copies take any ("Buffer Object Binding" of WebGL 2.0).
GlKindOf(target) == IF target = GLenum.ELEMENT_ARRAY_BUFFER THEN "elements" ELSE "other"
GlBindError(s, this, target, buffer) ==
  IF target \notin DOMAIN GlBindingsOf(s, this) THEN GLenum.INVALID_ENUM ELSE IF GlIsSpent(s, buffer) THEN GLenum.INVALID_OPERATION
  ELSE IF buffer = Null \/ target \in {GLenum.COPY_READ_BUFFER, GLenum.COPY_WRITE_BUFFER} THEN Absent ELSE IF Slots(s, buffer).kind \in {"none", GlKindOf(target)} THEN Absent ELSE GLenum.INVALID_OPERATION
\* Notes that a buffer was bound to a target.
GlTaken(s, target, buffer) == IF buffer = Null THEN s ELSE SetSlots(s, buffer, [isBound |-> TRUE, kind |-> IF Slots(s, buffer).kind = "none" THEN GlKindOf(target) ELSE Slots(s, buffer).kind])
WebGLRenderingContextBase_bindBuffer(s, this, a) ==
  LET target == GlInt(a[1])
      error == GlBindError(s, this, target, a[2])
  IN IF error # Absent THEN GlFail(s, this, error) ELSE Ok(GlPutBuffer(GlTaken(s, target, a[2]), this, target, a[2]), Undefined)
WebGLRenderingContextBase_deleteBuffer(s, this, a) ==
  LET Free(held, target) == IF GlBuffer(held, this, target) = a[1] THEN GlPutBuffer(held, this, target, Null) ELSE held
      freed == WebFold(Free, GlDelete(s, a[1]), SetToSeqFrom(DOMAIN GlBindingsOf(s, this), <<>>))
      arrays == GlArrays(freed, this)
      list == [i \in DOMAIN arrays.list |-> IF arrays.list[i].buffer = a[1] THEN [arrays.list[i] EXCEPT !.buffer = Null] ELSE arrays.list[i]] \o <<>>
  IN Ok(IF ~GlIsLive(s, a[1]) THEN s ELSE GlUnpointed(GlPutArrays(freed, this, [arrays EXCEPT !.list = list]), this, a[1]), Undefined)
GlUsages == {GLenum.STREAM_DRAW, GLenum.STATIC_DRAW, GLenum.DYNAMIC_DRAW}
GlMoreUsages == GlUsages \cup {GLenum.STREAM_READ, GLenum.STREAM_COPY, GLenum.STATIC_READ, GLenum.STATIC_COPY, GLenum.DYNAMIC_READ, GLenum.DYNAMIC_COPY}
\* The bytes of a buffer source: [buffer, offset, length, size], with the bytes of an element in size.
GlSourceOf(s, v) == IF O(s, v).class = "arrayBuffer" THEN [buffer |-> v, offset |-> 0, length |-> ArrayBufferByteLength(s, v), size |-> 1] ELSE StreamViewOf(s, v)
\* The most bytes that a buffer can have here, as for an ArrayBuffer.
GlLargest == 67108864
GlBufferData(s, this, a, source, size) ==
  LET target == GlInt(a[1])
      usage == GlInt(a[3])
      buffer == GlBuffer(s, this, target)
      block == IF source = Absent THEN ZeroBlock(size) ELSE BlockCopy(ZeroBlock(size), 0, BufferBlock(s, source.buffer), source.offset, size)
  IN CASE target \notin DOMAIN GlBindingsOf(s, this) -> GlFail(s, this, GLenum.INVALID_ENUM)
       [] size < 0 -> GlFail(s, this, GLenum.INVALID_VALUE)
       [] usage \notin (IF GlIsTwo(s, this) THEN GlMoreUsages ELSE GlUsages) -> GlFail(s, this, GLenum.INVALID_ENUM)
       [] buffer = Null \/ GlIsTangled(s, this, buffer) -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] size > GlLargest -> GlFail(s, this, GLenum.OUT_OF_MEMORY)
       [] OTHER -> Ok(SetSlots(s, buffer, [block |-> block, usage |-> usage]), Undefined)
\* A part of a view of WebGL 2.0, from an element on and for a number of elements, where none means the rest. Its length is less than none where the view is too short.
GlPartOf(source, skipped, count) ==
  LET start == skipped * source.size
      length == IF count = 0 THEN source.length - start ELSE count * source.size
  IN IF start > source.length \/ start + length > source.length THEN [source EXCEPT !.length = -1] ELSE [source EXCEPT !.offset = @ + start, !.length = length]
GlData(s, this, a) ==
  LET source == IF Len(a) > 3 THEN GlPartOf(GlSourceOf(s, a[2]), GlBytes(a[4]), IF Len(a) > 4 THEN GlBytes(a[5]) ELSE 0) ELSE GlSourceOf(s, a[2]) IN
  IF a[2] = Null THEN GlBufferData(s, this, a, Absent, -1) ELSE IF IsObject(a[2]) THEN GlBufferData(s, this, a, source, source.length) ELSE GlBufferData(s, this, a, Absent, GlBytes(a[2]))
WebGLRenderingContextOverloads_bufferData(s, this, a) == GlData(s, this, a)
WebGL2RenderingContextOverloads_bufferData(s, this, a) == GlData(s, this, a)
GlSubData(s, this, a) ==
  LET target == GlInt(a[1])
      at == GlBytes(a[2])
      source == IF Len(a) > 3 THEN GlPartOf(GlSourceOf(s, a[3]), GlBytes(a[4]), IF Len(a) > 4 THEN GlBytes(a[5]) ELSE 0) ELSE GlSourceOf(s, a[3])
      buffer == GlBuffer(s, this, target)
      block == Slots(s, buffer).block
  IN CASE target \notin DOMAIN GlBindingsOf(s, this) -> GlFail(s, this, GLenum.INVALID_ENUM)
       [] at < 0 \/ source.length < 0 -> GlFail(s, this, GLenum.INVALID_VALUE)
       [] buffer = Null \/ GlIsTangled(s, this, buffer) -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] at + source.length > block.size -> GlFail(s, this, GLenum.INVALID_VALUE)
       [] OTHER -> Ok(SetSlots(s, buffer, [block |-> BlockCopy(block, at, BufferBlock(s, source.buffer), source.offset, source.length)]), Undefined)
WebGLRenderingContextOverloads_bufferSubData(s, this, a) == GlSubData(s, this, a)
WebGL2RenderingContextOverloads_bufferSubData(s, this, a) == GlSubData(s, this, a)
WebGLRenderingContextBase_getBufferParameter(s, this, a) ==
  LET target == GlInt(a[1])
      buffer == GlBuffer(s, this, target)
  IN IF target \notin DOMAIN GlBindingsOf(s, this) \/ GlInt(a[2]) \notin {GLenum.BUFFER_SIZE, GLenum.BUFFER_USAGE} THEN GlFailNull(s, this, GLenum.INVALID_ENUM)
     ELSE IF buffer = Null THEN GlFailNull(s, this, GLenum.INVALID_OPERATION) ELSE Ok(s, IntV(IF GlInt(a[2]) = GLenum.BUFFER_SIZE THEN Slots(s, buffer).block.size ELSE Slots(s, buffer).usage))

\* Renderbuffers.
WebGLRenderingContextBase_createRenderbuffer(s, this, a) ==
  LET made == GlMake(s, this, "WebGLRenderbuffer", [isBound |-> FALSE, image |-> GlBlank(GLenum.RGBA4, 0, 0, 1), asked |-> GLenum.RGBA4, samples |-> 0]) IN Ok(made.s, made.v)
WebGLRenderingContextBase_isRenderbuffer(s, this, a) == Ok(s, GlIsKnown(s, this, a[1]))
WebGLRenderingContextBase_bindRenderbuffer(s, this, a) ==
  IF GlInt(a[1]) # GLenum.RENDERBUFFER THEN GlFail(s, this, GLenum.INVALID_ENUM) ELSE IF GlIsSpent(s, a[2]) THEN GlFail(s, this, GLenum.INVALID_OPERATION)
  ELSE GlKeep(IF a[2] = Null THEN s ELSE SetSlots(s, a[2], [isBound |-> TRUE]), this, GLenum.RENDERBUFFER_BINDING :> a[2])
\* Takes a deleted object off the framebuffers that are bound, and off no other.
GlDetached(s, this, object) ==
  LET frames == {GlGet(s, this, GLenum.FRAMEBUFFER_BINDING), GlGet(s, this, GlReadName(s, this))} \ {Null}
      Free(held, frame) == LET attached == Slots(held, frame).attachments IN SetSlots(held, frame, [attachments |-> [point \in {one \in DOMAIN attached : attached[one].object # object} |-> attached[point]]])
  IN WebFold(Free, s, SetToSeqFrom(frames, <<>>))
WebGLRenderingContextBase_deleteRenderbuffer(s, this, a) ==
  LET freed == GlDetached(GlDelete(s, a[1]), this, a[1]) IN
  IF ~GlIsLive(s, a[1]) THEN Ok(s, Undefined) ELSE IF GlGet(s, this, GLenum.RENDERBUFFER_BINDING) = a[1] THEN GlKeep(freed, this, GLenum.RENDERBUFFER_BINDING :> Null) ELSE Ok(freed, Undefined)
GlStores == (GlDrawables \ {GLenum.RGBA8, GLenum.RGB8}) \cup {GLenum.DEPTH_COMPONENT16, GLenum.STENCIL_INDEX8, GLenum.DEPTH_STENCIL}
GlMoreStores == GlStores \cup GlDrawables \cup GlMoreDrawables \cup {GLenum.DEPTH_COMPONENT24, GLenum.DEPTH_COMPONENT32F, GLenum.DEPTH24_STENCIL8, GLenum.DEPTH32F_STENCIL8}
GlMakeStore(s, this, a, samples, format, width, height) ==
  LET holder == GlGet(s, this, GLenum.RENDERBUFFER_BINDING)
      sized == IF format = GLenum.DEPTH_STENCIL THEN GLenum.DEPTH24_STENCIL8 ELSE format
      isWhole == GlFormats[sized].kind \in {"int", "uint"} /\ GlFormats[sized].base # "stencil"
  IN CASE GlInt(a[1]) # GLenum.RENDERBUFFER -> GlFail(s, this, GLenum.INVALID_ENUM)
       [] format \notin (IF GlIsTwo(s, this) THEN GlMoreStores ELSE GlStores) -> GlFail(s, this, GLenum.INVALID_ENUM)
       [] samples < 0 \/ width < 0 \/ height < 0 \/ width > GlMost \/ height > GlMost -> GlFail(s, this, GLenum.INVALID_VALUE)
       [] samples > (IF isWhole THEN 0 ELSE GlMostSamples) -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] holder = Null -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] OTHER -> Ok(SetSlots(s, holder, [image |-> GlBlank(sized, width, height, 1), asked |-> format, samples |-> samples]), Undefined)
GlMostSamples == 4
WebGLRenderingContextBase_renderbufferStorage(s, this, a) == GlMakeStore(s, this, a, 0, GlInt(a[2]), GlInt(a[3]), GlInt(a[4]))
GlStoreQueries ==
  <<GLenum.RENDERBUFFER_RED_SIZE, GLenum.RENDERBUFFER_GREEN_SIZE, GLenum.RENDERBUFFER_BLUE_SIZE, GLenum.RENDERBUFFER_ALPHA_SIZE, GLenum.RENDERBUFFER_DEPTH_SIZE, GLenum.RENDERBUFFER_STENCIL_SIZE>>
WebGLRenderingContextBase_getRenderbufferParameter(s, this, a) ==
  LET name == GlInt(a[2])
      holder == GlGet(s, this, GLenum.RENDERBUFFER_BINDING)
      slots == Slots(s, holder)
      at == CHOOSE i \in DOMAIN GlStoreQueries : GlStoreQueries[i] = name
      names == Range(GlStoreQueries) \cup {GLenum.RENDERBUFFER_WIDTH, GLenum.RENDERBUFFER_HEIGHT, GLenum.RENDERBUFFER_INTERNAL_FORMAT} \cup (IF GlIsTwo(s, this) THEN {GLenum.RENDERBUFFER_SAMPLES} ELSE {})
      Of(n) == Ok(s, IntV(n))
  IN CASE GlInt(a[1]) # GLenum.RENDERBUFFER \/ name \notin names -> GlFailNull(s, this, GLenum.INVALID_ENUM)
       [] holder = Null -> GlFailNull(s, this, GLenum.INVALID_OPERATION)
       [] name = GLenum.RENDERBUFFER_WIDTH -> Of(slots.image.width)
       [] name = GLenum.RENDERBUFFER_HEIGHT -> Of(slots.image.height)
       [] name = GLenum.RENDERBUFFER_INTERNAL_FORMAT -> Of(slots.asked)
       [] name = GLenum.RENDERBUFFER_SAMPLES -> Of(slots.samples)
       \* One without storage has no bits.
       [] OTHER -> Of(IF slots.image.width = 0 /\ slots.image.height = 0 THEN 0 ELSE GlFormats[slots.image.format].bits[at])

\* Framebuffers. WebGL 2.0 has one to draw to and one to read from, where FRAMEBUFFER means the first, and binds both.
GlFrameTargets == GLenum.FRAMEBUFFER :> GLenum.FRAMEBUFFER_BINDING
GlMoreFrameTargets == GlFrameTargets @@ (GLenum.DRAW_FRAMEBUFFER :> GLenum.FRAMEBUFFER_BINDING) @@ (GLenum.READ_FRAMEBUFFER :> GLenum.READ_FRAMEBUFFER_BINDING)
GlFrameTargetsOf(s, this) == IF GlIsTwo(s, this) THEN GlMoreFrameTargets ELSE GlFrameTargets
GlMostColors == 4
GlColorPoints(s, this) == GLenum.COLOR_ATTACHMENT0..(GLenum.COLOR_ATTACHMENT0 + (IF GlIsTwo(s, this) THEN GlMostColors - 1 ELSE 0))
GlPoints(s, this) == GlColorPoints(s, this) \cup {GLenum.DEPTH_ATTACHMENT, GLenum.STENCIL_ATTACHMENT, GLenum.DEPTH_STENCIL_ATTACHMENT}
WebGLRenderingContextBase_createFramebuffer(s, this, a) ==
  LET made == GlMake(s, this, "WebGLFramebuffer", [isBound |-> FALSE, attachments |-> <<>>, draws |-> <<GLenum.COLOR_ATTACHMENT0>>, reads |-> GLenum.COLOR_ATTACHMENT0]) IN Ok(made.s, made.v)
WebGLRenderingContextBase_isFramebuffer(s, this, a) == Ok(s, GlIsKnown(s, this, a[1]))
WebGLRenderingContextBase_bindFramebuffer(s, this, a) ==
  LET target == GlInt(a[1])
      noted == IF a[2] = Null THEN s ELSE SetSlots(s, a[2], [isBound |-> TRUE])
  IN CASE target \notin DOMAIN GlFrameTargetsOf(s, this) -> GlFail(s, this, GLenum.INVALID_ENUM)
       [] GlIsSpent(s, a[2]) -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] target = GLenum.FRAMEBUFFER -> GlKeep(noted, this, (GLenum.FRAMEBUFFER_BINDING :> a[2]) @@ (GlReadName(s, this) :> a[2]))
       [] OTHER -> GlKeep(noted, this, GlMoreFrameTargets[target] :> a[2])
WebGLRenderingContextBase_deleteFramebuffer(s, this, a) ==
  LET Free(held, name) == IF GlGet(held, this, name) = a[1] THEN GlKeep(held, this, name :> Null).s ELSE held IN
  Ok(IF ~GlIsLive(s, a[1]) THEN s ELSE Free(Free(GlDelete(s, a[1]), GLenum.FRAMEBUFFER_BINDING), GlReadName(s, this)), Undefined)
WebGLRenderingContextBase_checkFramebufferStatus(s, this, a) ==
  LET target == GlInt(a[1]) IN
  IF Slots(s, this).loss # Absent THEN Ok(s, IntV(GLenum.FRAMEBUFFER_UNSUPPORTED)) ELSE IF target \notin DOMAIN GlFrameTargetsOf(s, this) THEN Ok(GlNote(s, this, GLenum.INVALID_ENUM), IntV(0))
  ELSE Ok(s, IntV(GlStatus(s, this, GlGet(s, this, GlFrameTargetsOf(s, this)[target]))))
\* Attaches an image to a point, or nothing. In WebGL 2.0 the point of both depth and stencil stands for the two, and in WebGL 1.0 it is one of its own.
GlAttach(s, this, target, point, attachment) ==
  LET frame == GlGet(s, this, GlFrameTargetsOf(s, this)[target])
      points == IF GlIsTwo(s, this) /\ point = GLenum.DEPTH_STENCIL_ATTACHMENT THEN {GLenum.DEPTH_ATTACHMENT, GLenum.STENCIL_ATTACHMENT} ELSE {point}
      held == Slots(s, frame).attachments
      rest == [one \in DOMAIN held \ points |-> held[one]]
  IN Ok(SetSlots(s, frame, [attachments |-> IF attachment = Absent THEN rest ELSE [one \in points |-> attachment] @@ rest]), Undefined)
GlAttachError(s, this, target, point, object) ==
  CASE target \notin DOMAIN GlFrameTargetsOf(s, this) -> GLenum.INVALID_ENUM
    [] point \notin GlPoints(s, this) -> IF GlIsTwo(s, this) /\ point \in GLenum.COLOR_ATTACHMENT0..(GLenum.COLOR_ATTACHMENT0 + 31) THEN GLenum.INVALID_OPERATION ELSE GLenum.INVALID_ENUM
    [] GlGet(s, this, GlFrameTargetsOf(s, this)[target]) = Null -> GLenum.INVALID_OPERATION
    [] GlIsSpent(s, object) -> GLenum.INVALID_OPERATION
    [] OTHER -> Absent
WebGLRenderingContextBase_framebufferRenderbuffer(s, this, a) ==
  LET target == GlInt(a[1])
      point == GlInt(a[2])
      error == GlAttachError(s, this, target, point, a[4])
  IN CASE GlInt(a[3]) # GLenum.RENDERBUFFER -> GlFail(s, this, GLenum.INVALID_ENUM)
       [] error # Absent -> GlFail(s, this, error)
       [] IF a[4] = Null THEN FALSE ELSE ~Slots(s, a[4]).isBound -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] OTHER -> GlAttach(s, this, target, point, IF a[4] = Null THEN Absent ELSE [object |-> a[4], face |-> 0, level |-> 0, layer |-> 0])
GlCubeFaces == GLenum.TEXTURE_CUBE_MAP_POSITIVE_X..GLenum.TEXTURE_CUBE_MAP_NEGATIVE_Z
\* The number of a texture's levels at most, whose greatest side has one more than its logarithm.
GlMostLevels == 12
WebGLRenderingContextBase_framebufferTexture2D(s, this, a) ==
  LET target == GlInt(a[1])
      point == GlInt(a[2])
      face == GlInt(a[3])
      level == GlInt(a[5])
      error == GlAttachError(s, this, target, point, a[4])
  IN CASE error # Absent -> GlFail(s, this, error)
       [] face # GLenum.TEXTURE_2D /\ face \notin GlCubeFaces -> GlFail(s, this, GLenum.INVALID_ENUM)
       [] a[4] = Null -> GlAttach(s, this, target, point, Absent)
       [] level \notin 0..(IF GlIsTwo(s, this) THEN GlMostLevels - 1 ELSE 0) -> GlFail(s, this, GLenum.INVALID_VALUE)
       [] Slots(s, a[4]).target # (IF face = GLenum.TEXTURE_2D THEN face ELSE GLenum.TEXTURE_CUBE_MAP) -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] OTHER -> GlAttach(s, this, target, point, [object |-> a[4], face |-> face, level |-> level, layer |-> 0])
GlAttachmentSizes ==
  <<GLenum.FRAMEBUFFER_ATTACHMENT_RED_SIZE, GLenum.FRAMEBUFFER_ATTACHMENT_GREEN_SIZE, GLenum.FRAMEBUFFER_ATTACHMENT_BLUE_SIZE, GLenum.FRAMEBUFFER_ATTACHMENT_ALPHA_SIZE, GLenum.FRAMEBUFFER_ATTACHMENT_DEPTH_SIZE, GLenum.FRAMEBUFFER_ATTACHMENT_STENCIL_SIZE>>
GlAttachmentQueries == {GLenum.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE, GLenum.FRAMEBUFFER_ATTACHMENT_OBJECT_NAME, GLenum.FRAMEBUFFER_ATTACHMENT_TEXTURE_LEVEL, GLenum.FRAMEBUFFER_ATTACHMENT_TEXTURE_CUBE_MAP_FACE}
GlMoreAttachmentQueries == GlAttachmentQueries \cup Range(GlAttachmentSizes) \cup {GLenum.FRAMEBUFFER_ATTACHMENT_COMPONENT_TYPE, GLenum.FRAMEBUFFER_ATTACHMENT_COLOR_ENCODING, GLenum.FRAMEBUFFER_ATTACHMENT_TEXTURE_LAYER}
GlComponentTypes == [unorm |-> GLenum.UNSIGNED_NORMALIZED, srgb |-> GLenum.UNSIGNED_NORMALIZED, snorm |-> GLenum.SIGNED_NORMALIZED, float |-> GLenum.FLOAT, shared |-> GLenum.FLOAT, int |-> GLenum.INT, uint |-> GLenum.UNSIGNED_INT]
\* What both framebuffers of the page and the default one answer of an image, which is Absent where there is none.
GlImageFact(s, this, image, name) ==
  LET form == GlFormats[image.format] IN
  CASE name = GLenum.FRAMEBUFFER_ATTACHMENT_COMPONENT_TYPE -> GlComponentTypes[form.kind]
    [] name = GLenum.FRAMEBUFFER_ATTACHMENT_COLOR_ENCODING -> IF form.kind = "srgb" THEN GLenum.SRGB ELSE GLenum.LINEAR
    [] OTHER -> form.bits[CHOOSE i \in DOMAIN GlAttachmentSizes : GlAttachmentSizes[i] = name]
GlDefaultPoints == (GLenum.BACK :> "color") @@ (GLenum.DEPTH :> "depth") @@ (GLenum.STENCIL :> "stencil")
WebGLRenderingContextBase_getFramebufferAttachmentParameter(s, this, a) ==
  LET target == GlInt(a[1])
      point == GlInt(a[2])
      name == GlInt(a[3])
      isTwo == GlIsTwo(s, this)
      frame == GlGet(s, this, GlFrameTargetsOf(s, this)[target])
      own == Slots(s, this).buffers[GlDefaultPoints[point]]
      attached == Slots(s, frame).attachments
      isBoth == isTwo /\ point = GLenum.DEPTH_STENCIL_ATTACHMENT
      sides == IF isBoth THEN [one \in {GLenum.DEPTH_ATTACHMENT, GLenum.STENCIL_ATTACHMENT} |-> IF one \in DOMAIN attached THEN attached[one] ELSE Absent] ELSE <<>>
      held == IF isBoth THEN sides[GLenum.DEPTH_ATTACHMENT] ELSE IF point \in DOMAIN attached THEN attached[point] ELSE Absent
      isLevel == IF held = Absent THEN FALSE ELSE WebIs(s, held.object, "WebGLTexture")
      image == GlImageAt(s, GlPlaceOf(s, held))
      Blank(answer) == IF isTwo THEN answer ELSE GlFailNull(s, this, GLenum.INVALID_ENUM)
      Of(n) == Ok(s, IntV(n))
      isSplit == IF isBoth THEN sides[GLenum.DEPTH_ATTACHMENT] # sides[GLenum.STENCIL_ATTACHMENT] ELSE FALSE
      \* In WebGL 2.0 browsers look for the image before they look at the name.
      isMissing == IF ~isTwo \/ frame = Null \/ point \notin GlPoints(s, this) THEN FALSE ELSE isSplit \/ held = Absent
  IN CASE target \notin DOMAIN GlFrameTargetsOf(s, this) -> GlFailNull(s, this, GLenum.INVALID_ENUM)
       [] name \notin (IF isTwo THEN GlMoreAttachmentQueries ELSE GlAttachmentQueries) -> GlFailNull(s, this, IF isMissing THEN GLenum.INVALID_OPERATION ELSE GLenum.INVALID_ENUM)
       [] frame = Null /\ ~isTwo -> GlFailNull(s, this, GLenum.INVALID_OPERATION)
       [] frame = Null ->
            CASE point \notin DOMAIN GlDefaultPoints -> GlFailNull(s, this, GLenum.INVALID_ENUM)
              [] name = GLenum.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE -> Of(IF own = Absent THEN GLenum.NONE ELSE GLenum.FRAMEBUFFER_DEFAULT)
              [] name = GLenum.FRAMEBUFFER_ATTACHMENT_OBJECT_NAME -> Ok(s, Null)
              [] own = Absent -> GlFailNull(s, this, GLenum.INVALID_OPERATION)
              [] name \in {GLenum.FRAMEBUFFER_ATTACHMENT_TEXTURE_LEVEL, GLenum.FRAMEBUFFER_ATTACHMENT_TEXTURE_CUBE_MAP_FACE, GLenum.FRAMEBUFFER_ATTACHMENT_TEXTURE_LAYER} -> GlFailNull(s, this, GLenum.INVALID_ENUM)
              [] OTHER -> Of(GlImageFact(s, this, own, name))
       [] point \notin GlPoints(s, this) -> GlFailNull(s, this, GLenum.INVALID_ENUM)
       [] isSplit -> GlFailNull(s, this, GLenum.INVALID_OPERATION)
       [] name = GLenum.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE -> Of(IF held = Absent THEN GLenum.NONE ELSE IF isLevel THEN GLenum.TEXTURE ELSE GLenum.RENDERBUFFER)
       [] name = GLenum.FRAMEBUFFER_ATTACHMENT_OBJECT_NAME -> IF held = Absent THEN Blank(Ok(s, Null)) ELSE Ok(s, held.object)
       [] held = Absent -> Blank(GlFailNull(s, this, GLenum.INVALID_OPERATION))
       [] name \in {GLenum.FRAMEBUFFER_ATTACHMENT_TEXTURE_LEVEL, GLenum.FRAMEBUFFER_ATTACHMENT_TEXTURE_CUBE_MAP_FACE, GLenum.FRAMEBUFFER_ATTACHMENT_TEXTURE_LAYER} ->
            IF ~isLevel THEN GlFailNull(s, this, GLenum.INVALID_ENUM)
            ELSE Of(CASE name = GLenum.FRAMEBUFFER_ATTACHMENT_TEXTURE_LEVEL -> held.level [] name = GLenum.FRAMEBUFFER_ATTACHMENT_TEXTURE_LAYER -> held.layer [] OTHER -> IF held.face \in GlCubeFaces THEN held.face ELSE 0)
       [] isBoth /\ name = GLenum.FRAMEBUFFER_ATTACHMENT_COMPONENT_TYPE -> GlFailNull(s, this, GLenum.INVALID_OPERATION)
       [] image = Absent -> Of(0)
       [] OTHER -> Of(GlImageFact(s, this, image, name))

\* Vertex attributes.
GlAttributeTypes == (GLenum.BYTE :> "int8") @@ (GLenum.UNSIGNED_BYTE :> "uint8") @@ (GLenum.SHORT :> "int16") @@ (GLenum.UNSIGNED_SHORT :> "uint16") @@ (GLenum.FLOAT :> "float32")
GlPackedTypes == {GLenum.INT_2_10_10_10_REV, GLenum.UNSIGNED_INT_2_10_10_10_REV}
GlMoreAttributeTypes ==
  GlAttributeTypes @@ (GLenum.INT :> "int32") @@ (GLenum.UNSIGNED_INT :> "uint32") @@ (GLenum.HALF_FLOAT :> "float16") @@ (GLenum.INT_2_10_10_10_REV :> "uint32") @@ (GLenum.UNSIGNED_INT_2_10_10_10_REV :> "uint32")
GlWithAttribute(s, this, index, fields) == LET arrays == GlArrays(s, this) IN Ok(GlPutArrays(s, this, [arrays EXCEPT !.list[index + 1] = fields @@ @]), Undefined)
GlIsIndex(n) == n \in 0..(GlAttributes - 1)
WebGLRenderingContextBase_enableVertexAttribArray(s, this, a) == IF GlIsIndex(GlInt(a[1])) THEN GlWithAttribute(s, this, GlInt(a[1]), [isEnabled |-> TRUE]) ELSE GlFail(s, this, GLenum.INVALID_VALUE)
WebGLRenderingContextBase_disableVertexAttribArray(s, this, a) == IF GlIsIndex(GlInt(a[1])) THEN GlWithAttribute(s, this, GlInt(a[1]), [isEnabled |-> FALSE]) ELSE GlFail(s, this, GLenum.INVALID_VALUE)
GlPointer(s, this, index, size, type, stride, offset, types, fields) ==
  LET buffer == GlGet(s, this, GLenum.ARRAY_BUFFER_BINDING)
      isLow == NumLess(offset, PosZero)
      unit == ElementSize(types[type])
      place == IF NumLess(NumFromInt(GlLargest), offset) THEN GlLargest + NumToInt(NumRemainder(offset, NumFromInt(8))) ELSE NumToInt(offset)
  IN CASE ~GlIsIndex(index) \/ size \notin 1..4 -> GlFail(s, this, GLenum.INVALID_VALUE)
       [] type \notin DOMAIN types -> GlFail(s, this, GLenum.INVALID_ENUM)
       [] stride \notin 0..255 \/ isLow -> GlFail(s, this, GLenum.INVALID_VALUE)
       [] type \in GlPackedTypes /\ size # 4 -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] stride % unit # 0 \/ place % unit # 0 -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] buffer = Null /\ ~NumIsZero(offset) -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] OTHER -> GlWithAttribute(s, this, index, fields @@ [buffer |-> buffer, size |-> size, type |-> type, stride |-> stride, offset |-> place, told |-> offset])
WebGLRenderingContextBase_vertexAttribPointer(s, this, a) ==
  GlPointer(s, this, GlInt(a[1]), GlInt(a[2]), GlInt(a[3]), GlInt(a[5]), a[6].value, IF GlIsTwo(s, this) THEN GlMoreAttributeTypes ELSE GlAttributeTypes, [isNormalized |-> a[4] = True, isInteger |-> FALSE])
\* The value of an attribute that no array gives: kind is float, int or uint.
GlSetCurrent(s, this, index, kind, list) ==
  IF ~GlIsIndex(index) THEN GlFail(s, this, GLenum.INVALID_VALUE) ELSE GlDone(s, this, [currents |-> [Slots(s, this).currents EXCEPT ![index + 1] = [kind |-> kind, list |-> list]]])
GlSetFloats(s, this, a, count) == GlSetCurrent(s, this, GlInt(a[1]), "float", [i \in 1..4 |-> IF i <= count THEN a[i + 1].value ELSE IF i = 4 THEN OneNum ELSE PosZero] \o <<>>)
WebGLRenderingContextBase_vertexAttrib1f(s, this, a) == GlSetFloats(s, this, a, 1)
WebGLRenderingContextBase_vertexAttrib2f(s, this, a) == GlSetFloats(s, this, a, 2)
WebGLRenderingContextBase_vertexAttrib3f(s, this, a) == GlSetFloats(s, this, a, 3)
WebGLRenderingContextBase_vertexAttrib4f(s, this, a) == GlSetFloats(s, this, a, 4)
\* The numbers of a list that is a typed array or a sequence.
GlList(s, v) ==
  LET held == StreamViewOf(s, v)
      type == TypedArrayElementType(held.name)
      bytes == BlockBytes(BufferBlock(s, held.buffer), held.offset, held.length)
      size == held.size
  IN IF ~IsObject(v) THEN [i \in DOMAIN v.items |-> v.items[i].value] \o <<>> ELSE IF held.length = 0 THEN <<>> ELSE [i \in 1..(held.length \div size) |-> RawBytesToNumeric(type, SubSeq(bytes, (i - 1) * size + 1, i * size), TRUE).value] \o <<>>
GlSetList(s, this, a, kind, count) ==
  LET list == GlList(s, a[2]) IN IF Len(list) < count THEN GlFail(s, this, GLenum.INVALID_VALUE) ELSE GlSetCurrent(s, this, GlInt(a[1]), kind, [i \in 1..4 |-> IF i <= count THEN list[i] ELSE IF i = 4 THEN OneNum ELSE PosZero] \o <<>>)
WebGLRenderingContextBase_vertexAttrib1fv(s, this, a) == GlSetList(s, this, a, "float", 1)
WebGLRenderingContextBase_vertexAttrib2fv(s, this, a) == GlSetList(s, this, a, "float", 2)
WebGLRenderingContextBase_vertexAttrib3fv(s, this, a) == GlSetList(s, this, a, "float", 3)
WebGLRenderingContextBase_vertexAttrib4fv(s, this, a) == GlSetList(s, this, a, "float", 4)
WebGLRenderingContextBase_getVertexAttrib(s, this, a) ==
  LET index == GlInt(a[1])
      name == GlInt(a[2])
      one == GlArrays(s, this).list[index + 1]
      current == Slots(s, this).currents[index + 1]
      isTwo == GlIsTwo(s, this)
  IN CASE ~GlIsIndex(index) -> GlFailNull(s, this, GLenum.INVALID_VALUE)
       [] name = GLenum.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING -> Ok(s, one.buffer)
       [] name = GLenum.VERTEX_ATTRIB_ARRAY_ENABLED -> Ok(s, Bool(one.isEnabled))
       [] name = GLenum.VERTEX_ATTRIB_ARRAY_SIZE -> Ok(s, IntV(one.size))
       [] name = GLenum.VERTEX_ATTRIB_ARRAY_STRIDE -> Ok(s, IntV(one.stride))
       [] name = GLenum.VERTEX_ATTRIB_ARRAY_TYPE -> Ok(s, IntV(one.type))
       [] name = GLenum.VERTEX_ATTRIB_ARRAY_NORMALIZED -> Ok(s, Bool(one.isNormalized))
       [] name = GLenum.CURRENT_VERTEX_ATTRIB ->
            CASE current.kind = "float" -> GlArrayOf(s, current.list, "Float32Array", "float32") [] current.kind = "int" -> GlArrayOf(s, current.list, "Int32Array", "int32") [] OTHER -> GlArrayOf(s, current.list, "Uint32Array", "uint32")
       [] name = GLenum.VERTEX_ATTRIB_ARRAY_INTEGER /\ isTwo -> Ok(s, Bool(one.isInteger))
       [] name = GLenum.VERTEX_ATTRIB_ARRAY_DIVISOR /\ (isTwo \/ GlHas(s, this, "ANGLE_instanced_arrays")) -> Ok(s, IntV(one.divisor))
       [] OTHER -> GlFailNull(s, this, GLenum.INVALID_ENUM)
WebGLRenderingContextBase_getVertexAttribOffset(s, this, a) ==
  LET index == GlInt(a[1]) IN
  IF Slots(s, this).loss # Absent THEN Ok(s, IntV(0)) ELSE IF ~GlIsIndex(index) THEN Ok(GlNote(s, this, GLenum.INVALID_VALUE), IntV(0))
  ELSE IF GlInt(a[2]) # GLenum.VERTEX_ATTRIB_ARRAY_POINTER THEN Ok(GlNote(s, this, GLenum.INVALID_ENUM), IntV(0)) ELSE Ok(s, Num(GlArrays(s, this).list[index + 1].told))
