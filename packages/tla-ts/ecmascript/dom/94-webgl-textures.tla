\* The textures of WebGL (WebGL 1.0 §5.14.8, WebGL 2.0 §3.7.6, and OpenGL ES 3.0 §3.8). Besides those of every object, a texture has slots
\*   target, 0 until it is bound, images, a function from GlLevelKey to images, params, and fixed, the number of levels of a texture with immutable storage, or 0.
\* The image of a level has a field asked too, <<internal format, type>> as the page gave them.
GlTextureStart == (GLenum.TEXTURE_MIN_FILTER :> GLenum.NEAREST_MIPMAP_LINEAR) @@ (GLenum.TEXTURE_MAG_FILTER :> GLenum.LINEAR) @@ (GLenum.TEXTURE_WRAP_S :> GLenum.REPEAT) @@ (GLenum.TEXTURE_WRAP_T :> GLenum.REPEAT)
\* The levels of detail are numbers, and the others integers. A sampler has all but the last two.
GlSamplerStart ==
  GlTextureStart @@ (GLenum.TEXTURE_WRAP_R :> GLenum.REPEAT) @@ (GLenum.TEXTURE_COMPARE_MODE :> GLenum.NONE) @@ (GLenum.TEXTURE_COMPARE_FUNC :> GLenum.LEQUAL) @@ (GLenum.TEXTURE_MIN_LOD :> NumFromInt(-1000)) @@ (GLenum.TEXTURE_MAX_LOD :> NumFromInt(1000))
GlMoreTextureStart == GlSamplerStart @@ (GLenum.TEXTURE_BASE_LEVEL :> 0) @@ (GLenum.TEXTURE_MAX_LEVEL :> 1000)
GlFlatTargets == {GLenum.TEXTURE_2D, GLenum.TEXTURE_CUBE_MAP}
GlDeepTargets == {GLenum.TEXTURE_3D, GLenum.TEXTURE_2D_ARRAY}
GlTextureTargets(s, this) == IF GlIsTwo(s, this) THEN GlFlatTargets \cup GlDeepTargets ELSE GlFlatTargets
WebGLRenderingContextBase_createTexture(s, this, a) ==
  LET made == GlMake(s, this, "WebGLTexture", [isBound |-> FALSE, target |-> 0, images |-> <<>>, params |-> IF GlIsTwo(s, this) THEN GlMoreTextureStart ELSE GlTextureStart, fixed |-> 0]) IN Ok(made.s, made.v)
WebGLRenderingContextBase_isTexture(s, this, a) == Ok(s, GlIsKnown(s, this, a[1]))
WebGLRenderingContextBase_bindTexture(s, this, a) ==
  LET target == GlInt(a[1])
      noted == IF a[2] = Null THEN s ELSE SetSlots(s, a[2], [isBound |-> TRUE, target |-> target])
      unit == GlUnit(s, this)
  IN CASE target \notin GlTextureTargets(s, this) -> GlFail(s, this, GLenum.INVALID_ENUM)
       [] GlIsSpent(s, a[2]) -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] IF a[2] = Null THEN FALSE ELSE Slots(s, a[2]).target \notin {0, target} -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] OTHER -> GlDone(noted, this, [units |-> [Slots(s, this).units EXCEPT ![unit] = (target :> a[2]) @@ @]])
WebGLRenderingContextBase_deleteTexture(s, this, a) ==
  LET units == Slots(s, this).units
      freed == GlDetached(GlDelete(s, a[1]), this, a[1])
  IN IF ~GlIsLive(s, a[1]) THEN Ok(s, Undefined) ELSE GlDone(freed, this, [units |-> [i \in DOMAIN units |-> [target \in DOMAIN units[i] |-> IF units[i][target] = a[1] THEN Null ELSE units[i][target]]] \o <<>>])

\* Parameters. What a name takes: a set of constants, count for an integer from 0 on, or number.
GlPlainFilters == {GLenum.NEAREST, GLenum.LINEAR}
GlLevelFilters == {GLenum.NEAREST_MIPMAP_NEAREST, GLenum.LINEAR_MIPMAP_NEAREST, GLenum.NEAREST_MIPMAP_LINEAR, GLenum.LINEAR_MIPMAP_LINEAR}
GlWraps == {GLenum.REPEAT, GLenum.CLAMP_TO_EDGE, GLenum.MIRRORED_REPEAT}
GlChoices ==
  (GLenum.TEXTURE_MIN_FILTER :> GlPlainFilters \cup GlLevelFilters) @@ (GLenum.TEXTURE_MAG_FILTER :> GlPlainFilters) @@ (GLenum.TEXTURE_WRAP_S :> GlWraps) @@ (GLenum.TEXTURE_WRAP_T :> GlWraps) @@ (GLenum.TEXTURE_WRAP_R :> GlWraps)
  @@ (GLenum.TEXTURE_COMPARE_MODE :> {GLenum.NONE, GLenum.COMPARE_REF_TO_TEXTURE}) @@ (GLenum.TEXTURE_COMPARE_FUNC :> GlTests)
GlDetails == {GLenum.TEXTURE_MIN_LOD, GLenum.TEXTURE_MAX_LOD}
\* The error of giving a parameter that exists the number n, or Absent, and what is kept of it.
GlParamError(name, n) ==
  IF name \in DOMAIN GlChoices THEN IF GlInt(Num(n)) \in GlChoices[name] THEN Absent ELSE GLenum.INVALID_ENUM ELSE IF name \notin GlDetails /\ NumLess(n, PosZero) THEN GLenum.INVALID_VALUE ELSE Absent
GlParamKept(name, n) == IF name \in GlDetails THEN n ELSE GlInt(Num(MathRound(n)))
GlSetTexParameter(s, this, a) ==
  LET target == GlInt(a[1])
      name == GlInt(a[2])
      texture == GlBound(s, this, GlUnit(s, this), target)
      params == Slots(s, texture).params
      error == GlParamError(name, a[3].value)
  IN CASE target \notin GlTextureTargets(s, this) -> GlFail(s, this, GLenum.INVALID_ENUM)
       [] texture = Null -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] name \notin DOMAIN params -> GlFail(s, this, GLenum.INVALID_ENUM)
       [] error # Absent -> GlFail(s, this, error)
       [] OTHER -> Ok(SetSlots(s, texture, [params |-> [params EXCEPT ![name] = GlParamKept(name, a[3].value)]]), Undefined)
WebGLRenderingContextBase_texParameterf(s, this, a) == GlSetTexParameter(s, this, a)
WebGLRenderingContextBase_texParameteri(s, this, a) == GlSetTexParameter(s, this, a)
WebGLRenderingContextBase_getTexParameter(s, this, a) ==
  LET target == GlInt(a[1])
      name == GlInt(a[2])
      texture == GlBound(s, this, GlUnit(s, this), target)
      slots == Slots(s, texture)
  IN CASE target \notin GlTextureTargets(s, this) -> GlFailNull(s, this, GLenum.INVALID_ENUM)
       [] texture = Null -> GlFailNull(s, this, GLenum.INVALID_OPERATION)
       [] name \in DOMAIN slots.params -> Ok(s, IF name \in GlDetails THEN Num(slots.params[name]) ELSE IntV(slots.params[name]))
       [] name = GLenum.TEXTURE_IMMUTABLE_FORMAT /\ GlIsTwo(s, this) -> Ok(s, Bool(slots.fixed > 0))
       [] name = GLenum.TEXTURE_IMMUTABLE_LEVELS /\ GlIsTwo(s, this) -> Ok(s, IntV(slots.fixed))
       [] OTHER -> GlFailNull(s, this, GLenum.INVALID_ENUM)

\* The sized format of each internal format, format and type that go together (WebGL 1.0 "texImage2D", and OpenGL ES 3.0 tables 3.2 and 3.3).
GlPlainPairs ==
  << <<GLenum.RGBA, GLenum.RGBA, GLenum.UNSIGNED_BYTE, GLenum.RGBA8>>, <<GLenum.RGBA, GLenum.RGBA, GLenum.UNSIGNED_SHORT_4_4_4_4, GLenum.RGBA4>>, <<GLenum.RGBA, GLenum.RGBA, GLenum.UNSIGNED_SHORT_5_5_5_1, GLenum.RGB5_A1>>,
     <<GLenum.RGB, GLenum.RGB, GLenum.UNSIGNED_BYTE, GLenum.RGB8>>, <<GLenum.RGB, GLenum.RGB, GLenum.UNSIGNED_SHORT_5_6_5, GLenum.RGB565>>, <<GLenum.LUMINANCE_ALPHA, GLenum.LUMINANCE_ALPHA, GLenum.UNSIGNED_BYTE, GLenum.LUMINANCE_ALPHA>>,
     <<GLenum.LUMINANCE, GLenum.LUMINANCE, GLenum.UNSIGNED_BYTE, GLenum.LUMINANCE>>, <<GLenum.ALPHA, GLenum.ALPHA, GLenum.UNSIGNED_BYTE, GLenum.ALPHA>> >>
\* Rows of a format, a type, and the sized formats that take the two.
GlSizedRows ==
  << <<GLenum.RGBA, GLenum.UNSIGNED_BYTE, {GLenum.RGBA8, GLenum.RGB5_A1, GLenum.RGBA4, GLenum.SRGB8_ALPHA8}>>, <<GLenum.RGBA, GLenum.BYTE, {GLenum.RGBA8_SNORM}>>, <<GLenum.RGBA, GLenum.UNSIGNED_SHORT_4_4_4_4, {GLenum.RGBA4}>>,
     <<GLenum.RGBA, GLenum.UNSIGNED_SHORT_5_5_5_1, {GLenum.RGB5_A1}>>, <<GLenum.RGBA, GLenum.UNSIGNED_INT_2_10_10_10_REV, {GLenum.RGB10_A2, GLenum.RGB5_A1}>>, <<GLenum.RGBA, GLenum.HALF_FLOAT, {GLenum.RGBA16F}>>,
     <<GLenum.RGBA, GLenum.FLOAT, {GLenum.RGBA32F, GLenum.RGBA16F}>>, <<GLenum.RGBA_INTEGER, GLenum.UNSIGNED_BYTE, {GLenum.RGBA8UI}>>, <<GLenum.RGBA_INTEGER, GLenum.BYTE, {GLenum.RGBA8I}>>,
     <<GLenum.RGBA_INTEGER, GLenum.UNSIGNED_SHORT, {GLenum.RGBA16UI}>>, <<GLenum.RGBA_INTEGER, GLenum.SHORT, {GLenum.RGBA16I}>>, <<GLenum.RGBA_INTEGER, GLenum.UNSIGNED_INT, {GLenum.RGBA32UI}>>, <<GLenum.RGBA_INTEGER, GLenum.INT, {GLenum.RGBA32I}>>,
     <<GLenum.RGBA_INTEGER, GLenum.UNSIGNED_INT_2_10_10_10_REV, {GLenum.RGB10_A2UI}>>, <<GLenum.RGB, GLenum.UNSIGNED_BYTE, {GLenum.RGB8, GLenum.RGB565, GLenum.SRGB8}>>, <<GLenum.RGB, GLenum.BYTE, {GLenum.RGB8_SNORM}>>,
     <<GLenum.RGB, GLenum.UNSIGNED_SHORT_5_6_5, {GLenum.RGB565}>>, <<GLenum.RGB, GLenum.UNSIGNED_INT_10F_11F_11F_REV, {GLenum.R11F_G11F_B10F}>>, <<GLenum.RGB, GLenum.UNSIGNED_INT_5_9_9_9_REV, {GLenum.RGB9_E5}>>,
     <<GLenum.RGB, GLenum.HALF_FLOAT, {GLenum.RGB16F, GLenum.R11F_G11F_B10F, GLenum.RGB9_E5}>>, <<GLenum.RGB, GLenum.FLOAT, {GLenum.RGB32F, GLenum.RGB16F, GLenum.R11F_G11F_B10F, GLenum.RGB9_E5}>>,
     <<GLenum.RGB_INTEGER, GLenum.UNSIGNED_BYTE, {GLenum.RGB8UI}>>, <<GLenum.RGB_INTEGER, GLenum.BYTE, {GLenum.RGB8I}>>, <<GLenum.RGB_INTEGER, GLenum.UNSIGNED_SHORT, {GLenum.RGB16UI}>>, <<GLenum.RGB_INTEGER, GLenum.SHORT, {GLenum.RGB16I}>>,
     <<GLenum.RGB_INTEGER, GLenum.UNSIGNED_INT, {GLenum.RGB32UI}>>, <<GLenum.RGB_INTEGER, GLenum.INT, {GLenum.RGB32I}>>, <<GLenum.RG, GLenum.UNSIGNED_BYTE, {GLenum.RG8}>>, <<GLenum.RG, GLenum.BYTE, {GLenum.RG8_SNORM}>>,
     <<GLenum.RG, GLenum.HALF_FLOAT, {GLenum.RG16F}>>, <<GLenum.RG, GLenum.FLOAT, {GLenum.RG32F, GLenum.RG16F}>>, <<GLenum.RG_INTEGER, GLenum.UNSIGNED_BYTE, {GLenum.RG8UI}>>, <<GLenum.RG_INTEGER, GLenum.BYTE, {GLenum.RG8I}>>,
     <<GLenum.RG_INTEGER, GLenum.UNSIGNED_SHORT, {GLenum.RG16UI}>>, <<GLenum.RG_INTEGER, GLenum.SHORT, {GLenum.RG16I}>>, <<GLenum.RG_INTEGER, GLenum.UNSIGNED_INT, {GLenum.RG32UI}>>, <<GLenum.RG_INTEGER, GLenum.INT, {GLenum.RG32I}>>,
     <<GLenum.RED, GLenum.UNSIGNED_BYTE, {GLenum.R8}>>, <<GLenum.RED, GLenum.BYTE, {GLenum.R8_SNORM}>>, <<GLenum.RED, GLenum.HALF_FLOAT, {GLenum.R16F}>>, <<GLenum.RED, GLenum.FLOAT, {GLenum.R32F, GLenum.R16F}>>,
     <<GLenum.RED_INTEGER, GLenum.UNSIGNED_BYTE, {GLenum.R8UI}>>, <<GLenum.RED_INTEGER, GLenum.BYTE, {GLenum.R8I}>>, <<GLenum.RED_INTEGER, GLenum.UNSIGNED_SHORT, {GLenum.R16UI}>>, <<GLenum.RED_INTEGER, GLenum.SHORT, {GLenum.R16I}>>,
     <<GLenum.RED_INTEGER, GLenum.UNSIGNED_INT, {GLenum.R32UI}>>, <<GLenum.RED_INTEGER, GLenum.INT, {GLenum.R32I}>>, <<GLenum.DEPTH_COMPONENT, GLenum.UNSIGNED_SHORT, {GLenum.DEPTH_COMPONENT16}>>,
     <<GLenum.DEPTH_COMPONENT, GLenum.UNSIGNED_INT, {GLenum.DEPTH_COMPONENT24, GLenum.DEPTH_COMPONENT16}>>, <<GLenum.DEPTH_COMPONENT, GLenum.FLOAT, {GLenum.DEPTH_COMPONENT32F}>>, <<GLenum.DEPTH_STENCIL, GLenum.UNSIGNED_INT_24_8, {GLenum.DEPTH24_STENCIL8}>>,
     <<GLenum.DEPTH_STENCIL, GLenum.FLOAT_32_UNSIGNED_INT_24_8_REV, {GLenum.DEPTH32F_STENCIL8}>> >>
\* A function from <<internal format, format, type>> to the sized format.
GlPairs == WebFold(LAMBDA held, row : (<<row[1], row[2], row[3]>> :> row[4]) @@ held, <<>>, GlPlainPairs)
GlMorePairs == GlPairs @@ WebFold(LAMBDA held, row : [key \in {<<sized, row[1], row[2]>> : sized \in row[3]} |-> key[1]] @@ held, <<>>, GlSizedRows)
GlPairsOf(s, this) == IF GlIsTwo(s, this) THEN GlMorePairs ELSE GlPairs
GlInternals(s, this) == IF GlIsTwo(s, this) THEN {key[1] : key \in DOMAIN GlMorePairs} ELSE {key[1] : key \in DOMAIN GlPairs}

\* Texels from memory. The numbers of a texel in the order of its format, as red, green, blue and alpha.
GlSpread(format, c, none, one) ==
  CASE format \in {GLenum.RGBA, GLenum.RGBA_INTEGER} -> c
    [] format \in {GLenum.RGB, GLenum.RGB_INTEGER} -> <<c[1], c[2], c[3], one>>
    [] format \in {GLenum.RG, GLenum.RG_INTEGER} -> <<c[1], c[2], none, one>>
    [] format \in {GLenum.RED, GLenum.RED_INTEGER} -> <<c[1], none, none, one>>
    [] format = GLenum.LUMINANCE -> <<c[1], c[1], c[1], one>>
    [] format = GLenum.LUMINANCE_ALPHA -> <<c[1], c[1], c[1], c[2]>>
    [] format = GLenum.ALPHA -> <<none, none, none, c[1]>>
GlTexels(entries) == [i \in 1..(Len(entries) \div 4) |-> 4 * i - 4] \o <<>>
\* Entries of four bytes, as of RGBA8, with the colors multiplied by alpha, and as entries of a sized format.
GlMultiplied(entries) ==
  ConcatMap(GlTexels(entries), LAMBDA at : LET alpha == entries[at + 4] IN IF alpha = 255 THEN SubSeq(entries, at + 1, at + 4) ELSE <<(2 * entries[at + 1] * alpha + 255) \div 510, (2 * entries[at + 2] * alpha + 255) \div 510, (2 * entries[at + 3] * alpha + 255) \div 510, alpha>>)
GlFromBytes(sized, entries) ==
  LET form == GlFormats[sized] IN
  CASE form.kind = "srgb" -> IF form.base = "rgba" THEN entries ELSE ConcatMap(GlTexels(entries), LAMBDA at : <<entries[at + 1], entries[at + 2], entries[at + 3], 255>>)
    [] form.kind = "uint" -> ConcatMap(GlTexels(entries), LAMBDA at : GlRebased(form.base, [i \in 1..4 |-> NumFromInt(entries[at + i])] \o <<>>, OneNum))
    [] OTHER -> GlConverted(GLenum.RGBA8, sized, entries)
\* The fields of a packed number: pairs of the bits below one and its bits.
GlPackedFields ==
  (GLenum.UNSIGNED_SHORT_5_6_5 :> <<<<11, 5>>, <<5, 6>>, <<0, 5>>>>) @@ (GLenum.UNSIGNED_SHORT_4_4_4_4 :> <<<<12, 4>>, <<8, 4>>, <<4, 4>>, <<0, 4>>>>) @@ (GLenum.UNSIGNED_SHORT_5_5_5_1 :> <<<<11, 5>>, <<6, 5>>, <<1, 5>>, <<0, 1>>>>)
  @@ (GLenum.UNSIGNED_INT_2_10_10_10_REV :> <<<<0, 10>>, <<10, 10>>, <<20, 10>>, <<30, 2>>>>) @@ (GLenum.UNSIGNED_INT_10F_11F_11F_REV :> <<<<0, 11>>, <<11, 11>>, <<22, 10>>>>)
  @@ (GLenum.UNSIGNED_INT_5_9_9_9_REV :> <<<<0, 9>>, <<9, 9>>, <<18, 9>>, <<27, 5>>>>) @@ (GLenum.UNSIGNED_INT_24_8 :> <<<<8, 24>>, <<0, 8>>>>)
\* Some bits of a little-endian number in bytes, from the one at low on.
GlBitsAt(bytes, low, count) ==
  LET first == low \div 8
      last == (low + count - 1) \div 8
      whole == WebFold(LAMBDA sum, i : sum * 256 + bytes[i + 1], 0, [k \in 1..(last - first + 1) |-> last - k + 1] \o <<>>)
  IN (whole \div 2 ^ (low % 8)) % 2 ^ count
GlSmallFloat(n, bits) == FloatFromBits(BNFromInt(n), [precision |-> bits - 4, exponentBits |-> 5])
\* One texel's numbers from the bytes of a packed one.
GlUnpacked(bytes, type, isWhole) ==
  LET fields == GlPackedFields[type]
      held == [i \in DOMAIN fields |-> GlBitsAt(bytes, fields[i][1], fields[i][2])] \o <<>>
  IN CASE type = GLenum.UNSIGNED_INT_10F_11F_11F_REV -> <<GlSmallFloat(held[1], 11), GlSmallFloat(held[2], 11), GlSmallFloat(held[3], 10)>>
       [] type = GLenum.UNSIGNED_INT_5_9_9_9_REV -> [i \in 1..3 |-> NumMul(NumFromInt(held[i]), NumExp(NumFromInt(2), NumFromInt(held[4] - 24)))] \o <<>>
       [] isWhole -> GlNumbers(held)
       [] OTHER -> [i \in DOMAIN held |-> NumDiv(NumFromInt(held[i]), NumFromInt(2 ^ fields[i][2] - 1))] \o <<>>
\* The numbers that bytes hold, where integers of a normalized format go to 0..1 or -1..1.
GlPlainNumbers(bytes, type, form) ==
  LET name == GlMoreTypes[type].type
      size == ElementSize(name)
      most == CASE name = "uint8" -> CanvasByte [] name = "int8" -> NumFromInt(127) [] name = "uint16" -> NumFromInt(65535) [] name = "uint32" -> GlOnes [] OTHER -> OneNum
      One(i) == LET n == RawBytesToNumeric(name, SubSeq(bytes, (i - 1) * size + 1, i * size), TRUE).value IN IF form.kind \in {"int", "uint"} \/ most = OneNum THEN n ELSE MathMax2(NumFromInt(-1), NumDiv(n, most))
  IN [i \in 1..(Len(bytes) \div size) |-> One(i)] \o <<>>
\* A row of texels as entries of a sized format.
GlParsed(format, type, sized, bytes, isMultiplied) ==
  LET form == GlFormats[sized]
      isPacked == GlMoreTypes[type].isPacked
      isWhole == form.kind \in {"int", "uint"}
      size == ElementSize(GlMoreTypes[type].type)
      numbers == IF isPacked THEN <<>> ELSE GlPlainNumbers(bytes, type, form)
      per == GlMoreChannels[format]
      Color(i) == GlSpread(format, IF isPacked THEN GlUnpacked(SubSeq(bytes, (i - 1) * size + 1, i * size), type, isWhole) ELSE SubSeq(numbers, (i - 1) * per + 1, i * per), PosZero, OneNum)
      Entries(i) == LET c == Color(i) IN GlPacked(form, IF isMultiplied THEN CanvasMultiplied(c, c[4]) ELSE c)
      plain == IF format = GLenum.RGBA \/ format = GLenum.RGBA_INTEGER THEN bytes ELSE ConcatMap([i \in 1..(Len(bytes) \div per) |-> i] \o <<>>, LAMBDA i : GlSpread(format, SubSeq(bytes, (i - 1) * per + 1, i * per), 0, 255))
      count == IF isPacked THEN Len(bytes) \div size ELSE Len(numbers) \div per
  IN CASE type = GLenum.UNSIGNED_INT_24_8 -> [i \in 1..count |-> NumFromInt(GlBitsAt(SubSeq(bytes, 4 * i - 3, 4 * i), 8, 24))] \o <<>>
       [] form.base = "depth" -> [i \in DOMAIN numbers |-> GlDepthPacked(form, GlClamped(numbers[i]))] \o <<>>
       [] type = GLenum.UNSIGNED_BYTE -> GlFromBytes(sized, IF isMultiplied THEN GlMultiplied(plain) ELSE plain)
       [] OTHER -> ConcatMap([i \in 1..count |-> i] \o <<>>, Entries)

\* Texels from the images of the platform: a row as entries of RGBA8, from the left, multiplied by alpha or not.
GlImageRow(image, left, y, width, space, isMultiplied) ==
  LET bytes == IF image.k = "drawn" THEN GlRun(image.image, "plane", 0, left, image.height - 1 - y, width) ELSE BlockBytes(image.block, 4 * (y * image.width + left), 4 * width)
      isPlain == IF image.k = "drawn" THEN image.space = space /\ GlFormats[image.image.format].kind = "unorm" /\ (image.isMultiplied = isMultiplied \/ ~image.isMultiplied) ELSE image.k = "octets" /\ image.space = space
      pixels == CanvasPixels(image, <<left, y, width, 1>>, space)
      Octets(pixel) == IF isMultiplied THEN <<CanvasOctet(pixel[1]), CanvasOctet(pixel[2]), CanvasOctet(pixel[3]), CanvasOctet(pixel[4])>> ELSE CanvasOctets(pixel)
      isDone == IF image.k = "drawn" THEN image.isMultiplied = isMultiplied ELSE ~isMultiplied
  IN IF ~isPlain THEN ConcatMap(pixels, Octets) ELSE IF isDone THEN bytes ELSE GlMultiplied(bytes)

\* Uploads. A source is [way "none"], [way "view", v, skipped], with a number of elements to skip, [way "stored", offset] for the pixel unpack buffer, or
\* [way "image", image, isBitmap, isMultiplied].
GlFaceTarget(face) == IF face \in GlCubeFaces THEN GLenum.TEXTURE_CUBE_MAP ELSE face
GlImageTargets(s, this, isDeep) == IF isDeep THEN IF GlIsTwo(s, this) THEN GlDeepTargets ELSE {} ELSE {GLenum.TEXTURE_2D} \cup GlCubeFaces
GlIsPower(n) == n \in {2 ^ i : i \in 0..(GlMostLevels - 1)}
\* The deepest image: a texture of three dimensions has as many layers as columns, and an array of its own number.
GlMostLayers == 256
GlMostDeep == 256
GlMostLevel(target) == IF target = GLenum.TEXTURE_3D THEN 8 ELSE GlMostLevels - 1
GlMostSide(target) == IF target = GLenum.TEXTURE_3D THEN GlMostDeep ELSE GlMost
GlSizeError(s, this, face, level, size) ==
  LET most == GlMostSide(face) \div 2 ^ level
      layers == IF face = GLenum.TEXTURE_3D THEN most ELSE GlMostLayers
  IN IF level \notin 0..GlMostLevel(face) THEN GLenum.INVALID_VALUE
     ELSE IF \/ size[1] < 0 \/ size[2] < 0 \/ size[3] < 0 \/ size[1] > most \/ size[2] > most \/ size[3] > layers \/ (face \in GlCubeFaces /\ size[1] # size[2])
             \/ (level > 0 /\ ~GlIsTwo(s, this) /\ ~(GlIsPower(size[1]) /\ GlIsPower(size[2]))) THEN GLenum.INVALID_VALUE ELSE Absent
GlUnpackBuffer(s, this) == IF GlIsTwo(s, this) THEN GlGet(s, this, GLenum.PIXEL_UNPACK_BUFFER_BINDING) ELSE Null
\* The block of a source in memory, and where its bytes start and end.
GlStored(s, this, source, type) ==
  LET held == StreamViewOf(s, source.v)
      at == source.skipped * ElementSize(GlMoreTypes[type].type)
      block == Slots(s, GlUnpackBuffer(s, this)).block
  IN IF source.way = "view" THEN [block |-> BufferBlock(s, held.buffer), start |-> held.offset + at, room |-> held.length - at] ELSE [block |-> block, start |-> source.offset, room |-> block.size - source.offset]
GlSourceError(s, this, source, format, type, size, isDeep) ==
  LET buffer == GlUnpackBuffer(s, this)
      names == IF isDeep THEN GlUnpackNames ELSE [GlUnpackNames EXCEPT ![3] = GLenum.NONE, ![4] = GLenum.NONE]
      lay == GlLay(s, this, names, GlPixelSize(s, this, format, type), size[1], size[2], size[3])
      stored == GlStored(s, this, source, type)
      Of(name) == GlGet(s, this, name)
      isNarrow == GlIsTwo(s, this) /\ Of(GLenum.UNPACK_SKIP_PIXELS) + size[1] > (IF Of(GLenum.UNPACK_ROW_LENGTH) = 0 THEN size[1] ELSE Of(GLenum.UNPACK_ROW_LENGTH))
      isLow == isDeep /\ Of(GLenum.UNPACK_SKIP_ROWS) + size[2] > (IF Of(GLenum.UNPACK_IMAGE_HEIGHT) = 0 THEN size[2] ELSE Of(GLenum.UNPACK_IMAGE_HEIGHT))
      isChanged == Of(GLenum.UNPACK_FLIP_Y_WEBGL) \/ Of(GLenum.UNPACK_PREMULTIPLY_ALPHA_WEBGL)
      image == source.image
      Skip(name) == IF GlIsTwo(s, this) THEN Of(name) ELSE 0
      sheet == IF Skip(GLenum.UNPACK_IMAGE_HEIGHT) = 0 THEN size[2] ELSE Of(GLenum.UNPACK_IMAGE_HEIGHT)
      rows == Skip(GLenum.UNPACK_SKIP_ROWS) + (IF isDeep THEN (Of(GLenum.UNPACK_SKIP_IMAGES) + size[3] - 1) * sheet ELSE 0) + size[2]
  IN CASE source.way = "none" -> IF buffer = Null THEN Absent ELSE GLenum.INVALID_OPERATION
       [] (source.way = "stored") # (buffer # Null) \/ GlIsTangled(s, this, buffer) -> GLenum.INVALID_OPERATION
       [] source.way = "image" ->
            IF type \in {GLenum.UNSIGNED_INT_24_8, GLenum.UNSIGNED_INT, GLenum.UNSIGNED_SHORT, GLenum.BYTE, GLenum.SHORT, GLenum.INT} \/ format = GLenum.DEPTH_COMPONENT THEN GLenum.INVALID_OPERATION
            ELSE IF size[1] > 0 /\ size[2] > 0 /\ (Skip(GLenum.UNPACK_SKIP_PIXELS) + size[1] > image.width \/ rows > image.height) THEN GLenum.INVALID_OPERATION ELSE Absent
       [] source.way = "view" /\ (type = GLenum.FLOAT_32_UNSIGNED_INT_24_8_REV \/ StreamViewOf(s, source.v).name \notin GlTypesOf(s, this)[type].arrays) -> GLenum.INVALID_OPERATION
       [] source.way = "stored" /\ source.offset < 0 -> GLenum.INVALID_VALUE
       [] source.way = "stored" /\ (isChanged \/ source.offset % ElementSize(GlMoreTypes[type].type) # 0) -> GLenum.INVALID_OPERATION
       [] isNarrow \/ isLow \/ (isDeep /\ isChanged) \/ stored.room < lay.need -> GLenum.INVALID_OPERATION
       [] OTHER -> Absent
\* Puts a source into a layer after another of an image, at a place <<x, y, z>> in a size <<width, height, depth>>.
GlPutSource(s, this, image, at, size, source, format, type, isDeep) ==
  LET names == IF isDeep THEN GlUnpackNames ELSE [GlUnpackNames EXCEPT ![3] = GLenum.NONE, ![4] = GLenum.NONE]
      lay == GlLay(s, this, names, GlPixelSize(s, this, format, type), size[1], size[2], size[3])
      stored == GlStored(s, this, source, type)
      isImage == source.way = "image"
      isFree == IF isImage THEN ~source.isBitmap ELSE source.way = "view"
      isFlipped == isFree /\ GlGet(s, this, GLenum.UNPACK_FLIP_Y_WEBGL)
      isMultiplied == IF isImage /\ ~isFree THEN source.isMultiplied ELSE isFree /\ GlGet(s, this, GLenum.UNPACK_PREMULTIPLY_ALPHA_WEBGL)
      Skip(name) == IF GlIsTwo(s, this) THEN GlGet(s, this, name) ELSE 0
      sheet == IF Skip(GLenum.UNPACK_IMAGE_HEIGHT) = 0 THEN size[2] ELSE Skip(GLenum.UNPACK_IMAGE_HEIGHT)
      space == IF GlGet(s, this, GLenum.UNPACK_COLORSPACE_CONVERSION_WEBGL) = GLenum.NONE THEN source.image.space ELSE Slots(s, this).unpackSpace
      Bytes(z, y) == BlockBytes(stored.block, stored.start + lay.start + z * lay.sheet + y * lay.stride, lay.per * size[1])
      \* A flip turns the rows of the whole picture, and then the rows that the page asked for are taken.
      Shown(z, y) ==
        LET row == Skip(GLenum.UNPACK_SKIP_ROWS) + (IF isDeep THEN (Skip(GLenum.UNPACK_SKIP_IMAGES) + z) * sheet ELSE 0) + y IN
        GlFromBytes(image.format, GlImageRow(source.image, Skip(GLenum.UNPACK_SKIP_PIXELS), IF isFlipped THEN source.image.height - 1 - row ELSE row, size[1], space, isMultiplied))
      Row(z, y) == IF isImage THEN Shown(z, y) ELSE GlParsed(format, type, image.format, Bytes(z, IF isFlipped THEN size[2] - 1 - y ELSE y), isMultiplied)
      Marks(z, y) == LET bytes == Bytes(z, y) IN [i \in 1..size[1] |-> bytes[4 * i - 3]] \o <<>>
      Layer(held, z) ==
        LET box == <<at[1], at[2], size[1], size[2]>>
            filled == GlWithRows(held, "plane", at[3] + z, box, LAMBDA y : Row(z, y))
        IN IF type = GLenum.UNSIGNED_INT_24_8 THEN GlWithRows(filled, "marks", at[3] + z, box, LAMBDA y : Marks(z, y)) ELSE filled
  IN IF source.way = "none" \/ size[1] = 0 \/ size[2] = 0 THEN image ELSE WebFold(Layer, image, [z \in 1..size[3] |-> z - 1] \o <<>>)
GlTypeError(s, this, format, type) == IF format \notin DOMAIN GlChannelsOf(s, this) \/ type \notin DOMAIN GlTypesOf(s, this) THEN GLenum.INVALID_ENUM ELSE Absent
\* A new texture image has the entries of zeros, even for depth, as a page's zeros would give it.
GlZeros(format, width, height, layers) ==
  LET blank == GlBlank(format, width, height, layers)
      form == GlFormats[format]
  IN IF form.base = "depth" THEN [blank EXCEPT !.plane = GlEven(width * height * layers, <<PosZero>>)] ELSE blank
GlDefine(s, this, face, level, internal, size, border, format, type, source, isDeep) ==
  LET texture == GlBound(s, this, GlUnit(s, this), GlFaceTarget(face))
      slots == Slots(s, texture)
      pairs == GlPairsOf(s, this)
      key == <<internal, format, type>>
      sizes == GlSizeError(s, this, face, level, size)
      wrong == GlSourceError(s, this, source, format, type, size, isDeep)
      fresh == GlZeros(pairs[key], size[1], size[2], size[3])
      image == [asked |-> <<internal, type>>] @@ GlPutSource(s, this, fresh, <<0, 0, 0>>, size, source, format, type, isDeep)
  IN CASE face \notin GlImageTargets(s, this, isDeep) -> GlFail(s, this, GLenum.INVALID_ENUM)
       [] texture = Null -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] GlTypeError(s, this, format, type) # Absent -> GlFail(s, this, GLenum.INVALID_ENUM)
       [] internal \notin GlInternals(s, this) \/ border # 0 -> GlFail(s, this, GLenum.INVALID_VALUE)
       [] sizes # Absent -> GlFail(s, this, sizes)
       [] key \notin DOMAIN pairs \/ slots.fixed > 0 -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] face = GLenum.TEXTURE_3D /\ GlFormats[pairs[key]].base = "depth" -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] wrong # Absent -> GlFail(s, this, wrong)
       [] OTHER -> Ok(SetSlots(s, texture, [images |-> (GlLevelKey(face, level) :> image) @@ slots.images]), Undefined)
GlRedefine(s, this, face, level, at, size, format, type, source, isDeep) ==
  LET texture == GlBound(s, this, GlUnit(s, this), GlFaceTarget(face))
      slots == Slots(s, texture)
      key == GlLevelKey(face, level)
      image == slots.images[key]
      wrong == GlSourceError(s, this, source, format, type, size, isDeep)
      isMatch == IF GlIsTwo(s, this) THEN <<image.format, format, type>> \in DOMAIN GlMorePairs \/ <<image.asked[1], format, type>> \in DOMAIN GlMorePairs ELSE image.asked = <<format, type>>
  IN CASE face \notin GlImageTargets(s, this, isDeep) -> GlFail(s, this, GLenum.INVALID_ENUM)
       [] texture = Null -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] GlTypeError(s, this, format, type) # Absent -> GlFail(s, this, GLenum.INVALID_ENUM)
       [] level \notin 0..GlMostLevel(face) \/ size[1] < 0 \/ size[2] < 0 \/ size[3] < 0 \/ at[1] < 0 \/ at[2] < 0 \/ at[3] < 0 -> GlFail(s, this, GLenum.INVALID_VALUE)
       [] key \notin DOMAIN slots.images -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] at[1] > image.width - size[1] \/ at[2] > image.height - size[2] \/ at[3] > image.layers - size[3] -> GlFail(s, this, GLenum.INVALID_VALUE)
       [] source.way = "none" -> GlFail(s, this, GLenum.INVALID_VALUE)
       [] ~isMatch -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] wrong # Absent -> GlFail(s, this, wrong)
       [] OTHER -> Ok(SetSlots(s, texture, [images |-> [slots.images EXCEPT ![key] = GlPutSource(s, this, image, at, size, source, format, type, isDeep)]]), Undefined)
\* What an argument gives: [s, c, v] with a source, or an exception for an image that the page may not read, or Absent for one that isn't there.
GlGiven(s, v, skipped) ==
  LET found == CanvasUsable(s, v, <<NumFromInt(300), NumFromInt(150)>>)
      usable == Val(found)
      iface == Slots(s, v).iface
      isGone == IsDetachedBuffer(s, O(s, Slots(s, v).data).slots.buffer)
      Image(t, image) == Ok(t, [way |-> "image", image |-> image, isBitmap |-> iface = "ImageBitmap", isMultiplied |-> ~WebSlotOr(s, v, "isStraight", FALSE)])
  IN IF v = Null THEN Ok(s, [way |-> "none"]) ELSE IF ~IsObject(v) THEN Ok(s, [way |-> "stored", offset |-> GlBytes(v)]) ELSE IF O(s, v).class \in {"typedArray", "dataView"} THEN Ok(s, [way |-> "view", v |-> v, skipped |-> skipped])
     ELSE IF iface = "ImageData" THEN IF isGone THEN Ok(s, Absent) ELSE Image(s, CanvasDataImage(s, v))
     ELSE IF IsAbrupt(found) \/ usable = Absent THEN Ok(s, Absent) ELSE IF ~usable.isClean THEN WebThrow(s, "SecurityError") ELSE Image(found.s, usable.image)
\* Runs With for the source in an argument, and the last argument may tell the elements to skip. The error of a closed video frame is that of browsers, since
\* the specification names none.
GlWithSource(s, this, a, place, With(_, _)) ==
  LET got == GlGiven(s, a[place], IF Len(a) > place THEN GlBytes(a[place + 1]) ELSE 0)
  IN IF IsAbrupt(got) THEN got ELSE IF Val(got) = Absent THEN GlFail(s, this, IF Slots(s, a[place]).iface = "VideoFrame" THEN GLenum.INVALID_OPERATION ELSE GLenum.INVALID_VALUE) ELSE With(got.s, Val(got))
GlInts(a, from, to) == [i \in 1..(to - from + 1) |-> GlInt(a[from + i - 1])] \o <<>>
GlTexImage2D(s, this, a) ==
  LET n == GlInts(a, 1, IF Len(a) = 6 THEN 5 ELSE 8)
      Short(t, source) == GlDefine(t, this, n[1], n[2], n[3], <<source.image.width, source.image.height, 1>>, 0, n[4], n[5], source, FALSE)
      Long(t, source) == GlDefine(t, this, n[1], n[2], n[3], <<n[4], n[5], 1>>, n[6], n[7], n[8], source, FALSE)
  IN IF Len(a) = 6 THEN GlWithSource(s, this, a, 6, Short) ELSE GlWithSource(s, this, a, 9, Long)
WebGLRenderingContextOverloads_texImage2D(s, this, a) == GlTexImage2D(s, this, a)
WebGL2RenderingContextOverloads_texImage2D(s, this, a) == GlTexImage2D(s, this, a)
GlTexSubImage2D(s, this, a) ==
  LET n == GlInts(a, 1, IF Len(a) = 7 THEN 6 ELSE 8)
      Short(t, source) == GlRedefine(t, this, n[1], n[2], <<n[3], n[4], 0>>, <<source.image.width, source.image.height, 1>>, n[5], n[6], source, FALSE)
      Long(t, source) == GlRedefine(t, this, n[1], n[2], <<n[3], n[4], 0>>, <<n[5], n[6], 1>>, n[7], n[8], source, FALSE)
  IN IF Len(a) = 7 THEN GlWithSource(s, this, a, 7, Short) ELSE GlWithSource(s, this, a, 9, Long)
WebGLRenderingContextOverloads_texSubImage2D(s, this, a) == GlTexSubImage2D(s, this, a)
WebGL2RenderingContextOverloads_texSubImage2D(s, this, a) == GlTexSubImage2D(s, this, a)
\* This host has no compressed formats, so each one that a page names is unknown.
WebGLRenderingContextOverloads_compressedTexImage2D(s, this, a) == GlFail(s, this, GLenum.INVALID_ENUM)
WebGLRenderingContextOverloads_compressedTexSubImage2D(s, this, a) == GlFail(s, this, GLenum.INVALID_ENUM)
WebGL2RenderingContextOverloads_compressedTexImage2D(s, this, a) == GlFail(s, this, GLenum.INVALID_ENUM)
WebGL2RenderingContextOverloads_compressedTexSubImage2D(s, this, a) == GlFail(s, this, GLenum.INVALID_ENUM)

\* Copies from the framebuffer (OpenGL ES 2.0 §3.7.2, OpenGL ES 3.0 §3.8.5). The channels of a base that the source must have, as places in its bits.
GlNeeds == [rgba |-> {1, 2, 3, 4}, rgb |-> {1, 2, 3}, rg |-> {1, 2}, r |-> {1}, l |-> {1}, la |-> {1, 4}, a |-> {4}]
\* The sized format that a copy makes, or Absent where the source doesn't go with the internal format. An unsized one takes the bits of the source.
GlCopyFormat(s, this, source, internal) ==
  LET from == GlFormats[source]
      same == CHOOSE key \in DOMAIN GlPairs : key[1] = internal /\ key[3] = GLenum.UNSIGNED_BYTE
      plain == GlPairs[same]
      isPlain == internal \in {key[1] : key \in DOMAIN GlPairs}
      kept == IF GlIsTwo(s, this) /\ ((internal = GLenum.RGBA /\ source \in {GLenum.RGBA4, GLenum.RGB5_A1}) \/ (internal = GLenum.RGB /\ source = GLenum.RGB565)) THEN source ELSE plain
      sized == IF isPlain THEN kept ELSE internal
      to == GlFormats[sized]
      hasAll == \A i \in GlNeeds[to.base] : from.bits[i] > 0
      isSame == \A i \in GlNeeds[to.base] : to.bits[i] = from.bits[i]
  IN IF from.base = "depth" \/ to.base \in {"depth", "stencil"} THEN Absent ELSE IF ~hasAll \/ from.kind # (IF isPlain THEN "unorm" ELSE to.kind) \/ (isPlain /\ from.bits[1] > 8) \/ (~isPlain /\ ~isSame) THEN Absent ELSE sized
GlCopyInto(s, this, image, layer, at, box) ==
  LET place == GlSource(s, this)
      from == GlImageAt(s, place)
      met == CanvasMeet(box, <<0, 0, from.width, from.height>>)
      Row(y) == GlConverted(from.format, image.format, GlRun(from, "plane", place.layer, met[1], met[2] + y, met[3]))
  IN IF met = Absent THEN image ELSE GlWithRows(image, "plane", layer, <<at[1] + met[1] - box[1], at[2] + met[2] - box[2], met[3], met[4]>>, Row)
GlCopyError(s, this) ==
  IF ~GlCanUse(s, this, GlReadName(s, this)) THEN GLenum.INVALID_FRAMEBUFFER_OPERATION ELSE IF GlSource(s, this) = Absent \/ GlIsMany(s, this) THEN GLenum.INVALID_OPERATION ELSE Absent
\* A copy from an image of a texture to itself ("Feedback Loops Between Textures and the Framebuffer").
GlIsLoop(s, this, texture, key, layer) == LET place == GlSource(s, this) IN place.way = "level" /\ place.holder = texture /\ place.key = key /\ place.layer = layer
WebGLRenderingContextBase_copyTexImage2D(s, this, a) ==
  LET n == GlInts(a, 1, 8)
      face == n[1]
      texture == GlBound(s, this, GlUnit(s, this), GlFaceTarget(face))
      slots == Slots(s, texture)
      key == GlLevelKey(face, n[2])
      error == GlCopyError(s, this)
      sizes == GlSizeError(s, this, face, n[2], <<n[6], n[7], 1>>)
      begun == GlBegun(s, this, GlReadName(s, this))
      format == GlCopyFormat(s, this, GlImageAt(s, GlSource(s, this)).format, n[3])
      image == [asked |-> <<n[3], GLenum.UNSIGNED_BYTE>>] @@ GlCopyInto(begun, this, GlZeros(format, n[6], n[7], 1), 0, <<0, 0>>, SubSeq(n, 4, 7))
  IN CASE face \notin GlImageTargets(s, this, FALSE) \/ n[3] \notin GlInternals(s, this) -> GlFail(s, this, GLenum.INVALID_ENUM)
       [] n[8] # 0 -> GlFail(s, this, GLenum.INVALID_VALUE)
       [] sizes # Absent -> GlFail(s, this, sizes)
       [] texture = Null \/ (IF texture = Null THEN FALSE ELSE slots.fixed > 0) -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] error # Absent -> GlFail(s, this, error)
       [] format = Absent \/ GlIsLoop(s, this, texture, key, 0) -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] OTHER -> Ok(SetSlots(begun, texture, [images |-> (key :> image) @@ slots.images]), Undefined)
GlCopySub(s, this, face, level, at, box, isDeep) ==
  LET texture == GlBound(s, this, GlUnit(s, this), GlFaceTarget(face))
      slots == Slots(s, texture)
      key == GlLevelKey(face, level)
      image == slots.images[key]
      error == GlCopyError(s, this)
      begun == GlBegun(s, this, GlReadName(s, this))
      from == GlFormats[GlImageAt(s, GlSource(s, this)).format]
      to == GlFormats[image.format]
      isFit == IF to.base \in {"depth", "stencil"} \/ to.kind = "shared" THEN FALSE ELSE (\A i \in GlNeeds[to.base] : from.bits[i] > 0) /\ from.kind = to.kind
  IN CASE face \notin GlImageTargets(s, this, isDeep) -> GlFail(s, this, GLenum.INVALID_ENUM)
       [] level \notin 0..GlMostLevel(face) \/ at[1] < 0 \/ at[2] < 0 \/ at[3] < 0 \/ box[3] < 0 \/ box[4] < 0 -> GlFail(s, this, GLenum.INVALID_VALUE)
       [] texture = Null \/ (IF texture = Null THEN FALSE ELSE key \notin DOMAIN slots.images) -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] at[1] > image.width - box[3] \/ at[2] > image.height - box[4] \/ at[3] >= image.layers -> GlFail(s, this, GLenum.INVALID_VALUE)
       [] error # Absent -> GlFail(s, this, error)
       [] ~isFit \/ GlIsLoop(s, this, texture, key, at[3]) -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] OTHER -> Ok(SetSlots(begun, texture, [images |-> [slots.images EXCEPT ![key] = GlCopyInto(begun, this, image, at[3], at, box)]]), Undefined)
WebGLRenderingContextBase_copyTexSubImage2D(s, this, a) == LET n == GlInts(a, 1, 8) IN GlCopySub(s, this, n[1], n[2], <<n[3], n[4], 0>>, SubSeq(n, 5, 8), FALSE)

\* Mipmaps (OpenGL ES 2.0 §3.7.11, OpenGL ES 3.0 §3.8.10.5), which the specifications suggest to make with a box filter of two by two texels.
GlIsCube(s, texture, level) ==
  LET images == Slots(s, texture).images
      first == images[GlLevelKey(GLenum.TEXTURE_CUBE_MAP_POSITIVE_X, level)]
  IN /\ \A face \in GlCubeFaces : GlLevelKey(face, level) \in DOMAIN images
     /\ first.width = first.height
     /\ \A face \in GlCubeFaces : LET one == images[GlLevelKey(face, level)] IN one.width = first.width /\ one.height = first.height /\ one.asked = first.asked
GlHalved(image, isDeep) ==
  LET Half(n) == IntegerMax(1, n \div 2)
      form == GlFormats[image.format]
      small == GlBlank(image.format, Half(image.width), Half(image.height), IF isDeep THEN Half(image.layers) ELSE image.layers)
      Next(i, size) == IntegerMin(i, size - 1)
      isBytes == GlIsBytes(form) /\ form.kind = "unorm" /\ form.bits[1] \in {0, 8} /\ form.bits[4] \in {0, 8}
      Row(z, y) ==
        LET layers == IF isDeep THEN <<2 * z, Next(2 * z + 1, image.layers)>> ELSE <<z>>
            rows == FoldLeftSeq([i \in DOMAIN layers |-> <<GlRun(image, "plane", layers[i], 0, 2 * y, image.width), GlRun(image, "plane", layers[i], 0, Next(2 * y + 1, image.height), image.width)>>] \o <<>>)
            count == 2 * Len(rows)
            Bytes(x) ==
              LET one == 8 * x
                  other == 4 * Next(2 * x + 1, image.width)
                  Channel(i) == (2 * WebFold(LAMBDA sum, row : sum + row[one + i] + row[other + i], 0, rows) + count) \div (2 * count)
              IN <<Channel(1), Channel(2), Channel(3), Channel(4)>>
            Mean(x) == GlPacked(form, CanvasScaled(WebFold(LAMBDA sum, row : CanvasSum(sum, CanvasSum(GlColorAt(form, row, 8 * x), GlColorAt(form, row, 4 * Next(2 * x + 1, image.width)))), CanvasNone, rows), NumDiv(OneNum, NumFromInt(count))))
        IN ConcatMap([x \in 1..small.width |-> x - 1] \o <<>>, LAMBDA x : IF isBytes THEN Bytes(x) ELSE Mean(x))
  IN WebFold(LAMBDA held, z : GlWithRows(held, "plane", z, <<0, 0, small.width, small.height>>, LAMBDA y : Row(z, y)), small, [z \in 1..small.layers |-> z - 1] \o <<>>)
GlFilterables == {GLenum.R8, GLenum.RG8, GLenum.RGB8, GLenum.RGB565, GLenum.RGBA4, GLenum.RGB5_A1, GLenum.RGBA8, GLenum.RGB10_A2, GLenum.SRGB8_ALPHA8}
WebGLRenderingContextBase_generateMipmap(s, this, a) ==
  LET target == GlInt(a[1])
      texture == GlBound(s, this, GlUnit(s, this), target)
      slots == Slots(s, texture)
      isTwo == GlIsTwo(s, this)
      base == IF isTwo THEN slots.params[GLenum.TEXTURE_BASE_LEVEL] ELSE 0
      faces == IF target = GLenum.TEXTURE_CUBE_MAP THEN GlCubeFaces ELSE {target}
      some == IF target = GLenum.TEXTURE_CUBE_MAP THEN GLenum.TEXTURE_CUBE_MAP_POSITIVE_X ELSE target
      first == slots.images[GlLevelKey(some, base)]
      isDeep == target = GLenum.TEXTURE_3D
      greatest == IntegerMax(first.width, IntegerMax(first.height, IF isDeep THEN first.layers ELSE 1))
      last == IF slots.fixed > 0 THEN slots.fixed - 1 ELSE IntegerMin(base + GlLog(greatest), IF isTwo THEN slots.params[GLenum.TEXTURE_MAX_LEVEL] ELSE 1000)
      Level(images, key) == (GlLevelKey(key[1], key[2]) :> ([asked |-> first.asked] @@ GlHalved(images[GlLevelKey(key[1], key[2] - 1)], isDeep))) @@ images
      keys == FoldLeftSeq([i \in 1..(last - base) |-> [k \in 1..Cardinality(faces) |-> <<some + k - 1, base + i>>] \o <<>>] \o <<>>)
      canMake == first.asked[1] \in {key[1] : key \in DOMAIN GlPairs} \/ first.format \in GlFilterables
  IN CASE target \notin GlTextureTargets(s, this) -> GlFail(s, this, GLenum.INVALID_ENUM)
       [] texture = Null -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] base >= GlMostLevels -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] \E face \in faces : GlLevelKey(face, base) \notin DOMAIN slots.images -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] target = GLenum.TEXTURE_CUBE_MAP /\ ~GlIsCube(s, texture, base) -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] first.width = 0 \/ first.height = 0 \/ first.layers = 0 -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] ~canMake \/ (~isTwo /\ ~(GlIsPower(first.width) /\ GlIsPower(first.height))) -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] OTHER -> Ok(SetSlots(s, texture, [images |-> WebFold(Level, slots.images, keys)]), Undefined)
\* The whole part of the logarithm to the base 2.
GlLog(n) == CHOOSE i \in 0..31 : 2 ^ i <= n /\ n < 2 ^ (i + 1)
