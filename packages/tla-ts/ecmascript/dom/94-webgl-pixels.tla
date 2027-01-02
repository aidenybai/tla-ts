\* The images of WebGL: texture levels, renderbuffers and the drawing buffer. An image is [format, width, height, layers, plane, marks] with the format a sized one.
\* plane is a block, as an ArrayBuffer's, of four entries for a texel, its red, green, blue and alpha, or of one, its depth, and marks a block of stencil values.
\* Rows go upwards, and layers follow each other. The entry of a channel of at most 8 bits goes from 0 to 255, an alpha that isn't there has the greatest one, and
\* an entry of any other color is its number. A fixed-point depth is an integer up to 2^bits - 1.
\* Rows of a sized format: its channels, the kind of its numbers, and the bits of red, green, blue, alpha, depth and stencil (OpenGL ES 3.0 tables 3.13 and 3.14).
GlFormatRows ==
  << <<GLenum.R8, "r", "unorm", <<8, 0, 0, 0, 0, 0>>>>, <<GLenum.R8_SNORM, "r", "snorm", <<8, 0, 0, 0, 0, 0>>>>, <<GLenum.RG8, "rg", "unorm", <<8, 8, 0, 0, 0, 0>>>>, <<GLenum.RG8_SNORM, "rg", "snorm", <<8, 8, 0, 0, 0, 0>>>>,
     <<GLenum.RGB8, "rgb", "unorm", <<8, 8, 8, 0, 0, 0>>>>, <<GLenum.RGB8_SNORM, "rgb", "snorm", <<8, 8, 8, 0, 0, 0>>>>, <<GLenum.RGB565, "rgb", "unorm", <<5, 6, 5, 0, 0, 0>>>>, <<GLenum.RGBA4, "rgba", "unorm", <<4, 4, 4, 4, 0, 0>>>>,
     <<GLenum.RGB5_A1, "rgba", "unorm", <<5, 5, 5, 1, 0, 0>>>>, <<GLenum.RGBA8, "rgba", "unorm", <<8, 8, 8, 8, 0, 0>>>>, <<GLenum.RGBA8_SNORM, "rgba", "snorm", <<8, 8, 8, 8, 0, 0>>>>, <<GLenum.RGB10_A2, "rgba", "unorm", <<10, 10, 10, 2, 0, 0>>>>,
     <<GLenum.RGB10_A2UI, "rgba", "uint", <<10, 10, 10, 2, 0, 0>>>>, <<GLenum.SRGB8, "rgb", "srgb", <<8, 8, 8, 0, 0, 0>>>>, <<GLenum.SRGB8_ALPHA8, "rgba", "srgb", <<8, 8, 8, 8, 0, 0>>>>,
     <<GLenum.R16F, "r", "float", <<16, 0, 0, 0, 0, 0>>>>, <<GLenum.RG16F, "rg", "float", <<16, 16, 0, 0, 0, 0>>>>, <<GLenum.RGB16F, "rgb", "float", <<16, 16, 16, 0, 0, 0>>>>, <<GLenum.RGBA16F, "rgba", "float", <<16, 16, 16, 16, 0, 0>>>>,
     <<GLenum.R32F, "r", "float", <<32, 0, 0, 0, 0, 0>>>>, <<GLenum.RG32F, "rg", "float", <<32, 32, 0, 0, 0, 0>>>>, <<GLenum.RGB32F, "rgb", "float", <<32, 32, 32, 0, 0, 0>>>>, <<GLenum.RGBA32F, "rgba", "float", <<32, 32, 32, 32, 0, 0>>>>,
     <<GLenum.R11F_G11F_B10F, "rgb", "float", <<11, 11, 10, 0, 0, 0>>>>, <<GLenum.RGB9_E5, "rgb", "shared", <<9, 9, 9, 0, 0, 0>>>>,
     <<GLenum.R8I, "r", "int", <<8, 0, 0, 0, 0, 0>>>>, <<GLenum.R8UI, "r", "uint", <<8, 0, 0, 0, 0, 0>>>>, <<GLenum.R16I, "r", "int", <<16, 0, 0, 0, 0, 0>>>>, <<GLenum.R16UI, "r", "uint", <<16, 0, 0, 0, 0, 0>>>>,
     <<GLenum.R32I, "r", "int", <<32, 0, 0, 0, 0, 0>>>>, <<GLenum.R32UI, "r", "uint", <<32, 0, 0, 0, 0, 0>>>>, <<GLenum.RG8I, "rg", "int", <<8, 8, 0, 0, 0, 0>>>>, <<GLenum.RG8UI, "rg", "uint", <<8, 8, 0, 0, 0, 0>>>>,
     <<GLenum.RG16I, "rg", "int", <<16, 16, 0, 0, 0, 0>>>>, <<GLenum.RG16UI, "rg", "uint", <<16, 16, 0, 0, 0, 0>>>>, <<GLenum.RG32I, "rg", "int", <<32, 32, 0, 0, 0, 0>>>>, <<GLenum.RG32UI, "rg", "uint", <<32, 32, 0, 0, 0, 0>>>>,
     <<GLenum.RGB8I, "rgb", "int", <<8, 8, 8, 0, 0, 0>>>>, <<GLenum.RGB8UI, "rgb", "uint", <<8, 8, 8, 0, 0, 0>>>>, <<GLenum.RGB16I, "rgb", "int", <<16, 16, 16, 0, 0, 0>>>>, <<GLenum.RGB16UI, "rgb", "uint", <<16, 16, 16, 0, 0, 0>>>>,
     <<GLenum.RGB32I, "rgb", "int", <<32, 32, 32, 0, 0, 0>>>>, <<GLenum.RGB32UI, "rgb", "uint", <<32, 32, 32, 0, 0, 0>>>>, <<GLenum.RGBA8I, "rgba", "int", <<8, 8, 8, 8, 0, 0>>>>, <<GLenum.RGBA8UI, "rgba", "uint", <<8, 8, 8, 8, 0, 0>>>>,
     <<GLenum.RGBA16I, "rgba", "int", <<16, 16, 16, 16, 0, 0>>>>, <<GLenum.RGBA16UI, "rgba", "uint", <<16, 16, 16, 16, 0, 0>>>>, <<GLenum.RGBA32I, "rgba", "int", <<32, 32, 32, 32, 0, 0>>>>, <<GLenum.RGBA32UI, "rgba", "uint", <<32, 32, 32, 32, 0, 0>>>>,
     <<GLenum.LUMINANCE, "l", "unorm", <<8, 8, 8, 0, 0, 0>>>>, <<GLenum.LUMINANCE_ALPHA, "la", "unorm", <<8, 8, 8, 8, 0, 0>>>>, <<GLenum.ALPHA, "a", "unorm", <<0, 0, 0, 8, 0, 0>>>>,
     <<GLenum.DEPTH_COMPONENT16, "depth", "unorm", <<0, 0, 0, 0, 16, 0>>>>, <<GLenum.DEPTH_COMPONENT24, "depth", "unorm", <<0, 0, 0, 0, 24, 0>>>>, <<GLenum.DEPTH_COMPONENT32F, "depth", "float", <<0, 0, 0, 0, 32, 0>>>>,
     <<GLenum.DEPTH24_STENCIL8, "depth", "unorm", <<0, 0, 0, 0, 24, 8>>>>, <<GLenum.DEPTH32F_STENCIL8, "depth", "float", <<0, 0, 0, 0, 32, 8>>>>, <<GLenum.STENCIL_INDEX8, "stencil", "uint", <<0, 0, 0, 0, 0, 8>>>> >>
GlFormats == WebFold(LAMBDA held, row : (row[1] :> [base |-> row[2], kind |-> row[3], bits |-> row[4]]) @@ held, <<>>, GlFormatRows)
GlIsBytes(form) == form.kind \in {"unorm", "srgb"} /\ form.bits[1] <= 8 /\ form.base # "depth"
\* The sized formats that a framebuffer can draw to (OpenGL ES 2.0 table 4.5 and OpenGL ES 3.0 §3.8.3).
GlDrawables == {GLenum.RGBA4, GLenum.RGB5_A1, GLenum.RGB565, GLenum.RGBA8, GLenum.RGB8}
GlMoreDrawables ==
  {GLenum.R8, GLenum.RG8, GLenum.RGB10_A2, GLenum.RGB10_A2UI, GLenum.SRGB8_ALPHA8, GLenum.R8I, GLenum.R8UI, GLenum.R16I, GLenum.R16UI, GLenum.R32I, GLenum.R32UI, GLenum.RG8I, GLenum.RG8UI, GLenum.RG16I, GLenum.RG16UI, GLenum.RG32I,
   GLenum.RG32UI, GLenum.RGBA8I, GLenum.RGBA8UI, GLenum.RGBA16I, GLenum.RGBA16UI, GLenum.RGBA32I, GLenum.RGBA32UI}
GlCanDraw(version, format) == format \in GlDrawables \/ (version = 2 /\ format \in GlMoreDrawables)

\* Texels. The entries of a color, which is four numbers, and the color of four entries.
GlByteShares == [i \in 1..256 |-> NumDiv(NumFromInt(i - 1), CanvasByte)] \o <<>>
GlByteLights == [i \in 1..256 |-> CssLinear(N("srgb"), GlByteShares[i])] \o <<>>
\* A share of 1 in some bits, as the nearest of 256 steps.
GlStep(share, bits) ==
  LET most == 2 ^ bits - 1
      step == NumToInt(MathRound(NumMul(GlClamped(share), NumFromInt(most))))
  IN IF bits = 8 THEN step ELSE (step * 510 + most) \div (2 * most)
\* A number in the format of a small float, where those of 10 and 11 bits have no sign (OpenGL ES 3.0 §2.1.2 and §2.1.3).
GlFloat(n, bits) ==
  LET form == CASE bits = 16 -> FloatFormat("float16") [] bits = 11 -> [precision |-> 7, exponentBits |-> 5] [] bits = 10 -> [precision |-> 6, exponentBits |-> 5] IN
  IF bits = 32 THEN MathFround(n) ELSE IF bits < 16 /\ NumLess(n, PosZero) THEN PosZero ELSE FloatFromBits(FloatBits(n, form), form)
\* The color with the exponent that its channels share (OpenGL ES 3.0 §3.8.3.2).
GlShared(c) ==
  LET most == NumFromInt(65408)
      held == [i \in 1..3 |-> IF NumIsNaN(c[i]) THEN PosZero ELSE MathMin2(most, MathMax2(PosZero, c[i]))] \o <<>>
      top == MathMax2(held[1], MathMax2(held[2], held[3]))
      least == IF NumIsZero(top) THEN -16 ELSE IntegerMax(-16, NumToInt(MathFloor(MathLogarithm("log2", top))))
      Unit(power) == NumExp(NumFromInt(2), NumFromInt(power - 23))
      isOver == NumLess(NumFromInt(511), MathRound(NumDiv(top, Unit(least + 15))))
      unit == Unit(least + (IF isOver THEN 16 ELSE 15))
  IN [i \in 1..3 |-> NumMul(MathRound(NumDiv(held[i], unit)), unit)] \o <<>>
\* A color without the channels that a format lacks.
GlRebased(base, c, one) ==
  CASE base = "rgba" -> c
    [] base = "rgb" -> <<c[1], c[2], c[3], one>>
    [] base = "rg" -> <<c[1], c[2], PosZero, one>>
    [] base = "r" -> <<c[1], PosZero, PosZero, one>>
    [] base = "l" -> <<c[1], c[1], c[1], one>>
    [] base = "la" -> <<c[1], c[1], c[1], c[4]>>
    [] base = "a" -> <<PosZero, PosZero, PosZero, c[4]>>
GlPacked(form, color) ==
  LET c == GlRebased(form.base, color, OneNum)
      bits == form.bits
      One(i) ==
        CASE form.kind = "snorm" -> NumDiv(MathRound(NumMul(MathMax2(NumFromInt(-1), MathMin2(OneNum, c[i])), NumFromInt(127))), NumFromInt(127))
          [] form.kind = "unorm" -> NumDiv(MathRound(NumMul(GlClamped(c[i]), NumFromInt(2 ^ bits[i] - 1))), NumFromInt(2 ^ bits[i] - 1))
          [] OTHER -> GlFloat(c[i], bits[i])
      Light(i) == IF form.kind = "srgb" THEN CssGamma(N("srgb"), GlClamped(c[i])) ELSE c[i]
      shared == GlShared(c)
  IN CASE GlIsBytes(form) -> <<IF bits[1] = 0 THEN 0 ELSE GlStep(Light(1), bits[1]), IF bits[2] = 0 THEN 0 ELSE GlStep(Light(2), bits[2]), IF bits[3] = 0 THEN 0 ELSE GlStep(Light(3), bits[3]), IF bits[4] = 0 THEN 255 ELSE GlStep(c[4], bits[4])>>
       [] form.kind \in {"int", "uint"} -> c
       [] form.kind = "shared" -> Append(shared, OneNum)
       [] OTHER -> [i \in 1..4 |-> IF bits[i] = 0 THEN c[i] ELSE One(i)] \o <<>>
GlColorBy(shares, form, entries, at) ==
  IF ~GlIsBytes(form) THEN SubSeq(entries, at + 1, at + 4)
  ELSE <<shares[entries[at + 1] + 1], shares[entries[at + 2] + 1], shares[entries[at + 3] + 1], GlByteShares[entries[at + 4] + 1]>>
GlColorAt(form, entries, at) == GlColorBy(IF form.kind = "srgb" THEN GlByteLights ELSE GlByteShares, form, entries, at)
\* The entries themselves as shares, without the curve of sRGB.
GlPlain(form) == [form EXCEPT !.kind = IF @ = "srgb" THEN "unorm" ELSE @]
GlDepthMost(form) == NumFromInt(2 ^ form.bits[5] - 1)
GlDepthPacked(form, depth) == IF form.kind = "float" THEN MathFround(depth) ELSE MathRound(NumMul(depth, GlDepthMost(form)))
GlDepthValue(form, entry) == IF form.kind = "float" THEN entry ELSE NumDiv(entry, GlDepthMost(form))
\* The entries of some texels in another format.
GlConverted(from, to, entries) ==
  LET one == GlFormats[from]
      other == GlFormats[to]
      isPlain == GlIsBytes(one) /\ GlIsBytes(other) /\ one.kind = other.kind /\ other.bits[1] \in {0, 8} /\ other.bits[4] \in {0, 8}
      Bytes(at) ==
        LET c == SubSeq(entries, at + 1, at + 4) IN
        CASE other.base = "rgba" -> c
          [] other.base = "rgb" -> <<c[1], c[2], c[3], 255>>
          [] other.base = "rg" -> <<c[1], c[2], 0, 255>>
          [] other.base = "r" -> <<c[1], 0, 0, 255>>
          [] other.base = "l" -> <<c[1], c[1], c[1], 255>>
          [] other.base = "la" -> <<c[1], c[1], c[1], c[4]>>
          [] other.base = "a" -> <<0, 0, 0, c[4]>>
  IN IF from = to THEN entries ELSE ConcatMap([i \in 1..(Len(entries) \div 4) |-> 4 * i - 4] \o <<>>, LAMBDA at : IF isPlain THEN Bytes(at) ELSE GlPacked(other, GlColorAt(one, entries, at)))

\* A block whose texels are all the same.
GlEven(count, texel) ==
  LET size == count * Len(texel)
      page == FoldLeftSeq(Repeat(texel, BlockPageSize \div Len(texel)) \o <<>>)
      pages == Repeat(page, size \div BlockPageSize) \o <<>>
      rest == size % BlockPageSize
  IN [size |-> size, pages |-> IF rest = 0 THEN pages ELSE Append(pages, SubSeq(page, 1, rest))]
\* A new image, which is black and clear, and has the greatest depth ("Resource Restrictions").
GlBlank(format, width, height, layers) ==
  LET form == GlFormats[format]
      count == width * height * layers
  IN [format |-> format, width |-> width, height |-> height, layers |-> layers,
      plane |-> IF form.base = "stencil" THEN Absent ELSE IF form.base = "depth" THEN GlEven(count, <<GlDepthPacked(form, OneNum)>>) ELSE GlEven(count, GlPacked(form, <<PosZero, PosZero, PosZero, PosZero>>)),
      marks |-> IF form.bits[6] = 0 THEN Absent ELSE GlEven(count, <<0>>)]
GlBuffersOf(attributes, format, size) ==
  [color |-> GlBlank(format, size[1], size[2], 1), depth |-> IF attributes["depth"] = True THEN GlBlank(GLenum.DEPTH_COMPONENT24, size[1], size[2], 1) ELSE Absent,
   stencil |-> IF attributes["stencil"] = True THEN GlBlank(GLenum.STENCIL_INDEX8, size[1], size[2], 1) ELSE Absent]
\* The entries of a run of texels, and a field of the image with the rows of a box changed. Row(y) has the entries of the row at y of the box, from 0.
GlPer(field, form) == IF field = "marks" \/ form.base = "depth" THEN 1 ELSE 4
GlPlaceAt(image, layer, x, y) == (layer * image.height + y) * image.width + x
GlRun(image, field, layer, x, y, count) == LET per == GlPer(field, GlFormats[image.format]) IN BlockBytes(image[field], per * GlPlaceAt(image, layer, x, y), per * count)
GlWithRows(image, field, layer, box, Row(_)) ==
  LET per == GlPer(field, GlFormats[image.format])
      Put(block, y) == BlockStore(block, per * GlPlaceAt(image, layer, box[1], box[2] + y), Row(y))
  IN [image EXCEPT ![field] = WebFold(Put, @, [i \in 1..box[4] |-> i - 1] \o <<>>)]
GlIsWhole(image, box) == box = <<0, 0, image.width, image.height>> /\ image.layers = 1
\* A box of an image in one color, as far as mask lets its channels change.
GlFillColor(image, layer, box, entries, mask) ==
  LET row == FoldLeftSeq(Repeat(entries, box[3]) \o <<>>)
      Mixed(y) == LET old == GlRun(image, "plane", layer, box[1], box[2] + y, box[3]) IN [i \in DOMAIN old |-> IF mask[((i - 1) % 4) + 1] THEN row[i] ELSE old[i]] \o <<>>
      isFree == \A i \in 1..4 : mask[i]
  IN IF \A i \in 1..4 : ~mask[i] THEN image ELSE IF isFree /\ GlIsWhole(image, box) THEN [image EXCEPT !.plane = GlEven(box[3] * box[4], entries)]
     ELSE GlWithRows(image, "plane", layer, box, LAMBDA y : IF isFree THEN row ELSE Mixed(y))
GlFillDepth(image, layer, box, depth) ==
  LET entry == GlDepthPacked(GlFormats[image.format], depth)
      row == Repeat(entry, box[3]) \o <<>>
  IN IF GlIsWhole(image, box) THEN [image EXCEPT !.plane = GlEven(box[3] * box[4], <<entry>>)] ELSE GlWithRows(image, "plane", layer, box, LAMBDA y : row)
\* A stencil value where mask, a byte, tells the bits that change.
GlMarked(old, new, mask) == IF mask = 255 THEN new ELSE BitwiseInt("or", BitwiseInt("and", old, 255 - mask), BitwiseInt("and", new, mask))
GlFillMarks(image, layer, box, value, mask) ==
  LET row == Repeat(value, box[3]) \o <<>>
      Mixed(y) == LET old == GlRun(image, "marks", layer, box[1], box[2] + y, box[3]) IN [i \in DOMAIN old |-> GlMarked(old[i], value, mask)] \o <<>>
  IN IF mask = 255 /\ GlIsWhole(image, box) THEN [image EXCEPT !.marks = GlEven(box[3] * box[4], <<value>>)] ELSE GlWithRows(image, "marks", layer, box, LAMBDA y : IF mask = 255 THEN row ELSE Mixed(y))

\* The picture of a drawing buffer for the other parts, whose rows go downwards.
GlPicturePixels(picture, box, space) ==
  LET image == picture.image
      plain == GlPlain(GlFormats[image.format])
      Row(y) ==
        LET entries == GlRun(image, "plane", 0, box[1], image.height - box[2] - y, box[3])
            One(x) == LET c == GlColorBy(GlByteShares, plain, entries, 4 * x - 4) IN CanvasSpaced(IF picture.isMultiplied THEN c ELSE CanvasMultiplied(c, c[4]), picture.space, space)
        IN [x \in 1..box[3] |-> One(x)] \o <<>>
  IN FoldLeftSeq([y \in 1..box[4] |-> Row(y)] \o <<>>)

\* Framebuffers. A place is where an image is kept: [way "buffer", holder, key] in the drawing buffer of a context, [way "store", holder] in a renderbuffer, and
\* [way "level", holder, key] in a texture, each with a layer.
GlImageAt(s, place) ==
  LET slots == Slots(s, place.holder) IN
  CASE place.way = "buffer" -> slots.buffers[place.key]
    [] place.way = "store" -> slots.image
    [] OTHER -> IF place.key \in DOMAIN slots.images THEN slots.images[place.key] ELSE Absent
GlPutImage(s, place, image) ==
  LET slots == Slots(s, place.holder) IN
  SetSlots(s, place.holder, CASE place.way = "buffer" -> [buffers |-> [slots.buffers EXCEPT ![place.key] = image]] [] place.way = "store" -> [image |-> image] [] OTHER -> [images |-> (place.key :> image) @@ slots.images])
\* A face of a texture is the constant of its target, and a level's key tells both.
GlLevelKey(face, level) == 64 * face + level
GlPlaceOf(s, attachment) ==
  IF WebIs(s, attachment.object, "WebGLRenderbuffer") THEN [way |-> "store", holder |-> attachment.object, layer |-> 0]
  ELSE [way |-> "level", holder |-> attachment.object, key |-> GlLevelKey(attachment.face, attachment.level), layer |-> attachment.layer]
GlReadName(s, this) == IF GlIsTwo(s, this) THEN GLenum.READ_FRAMEBUFFER_BINDING ELSE GLenum.FRAMEBUFFER_BINDING
GlAttached(s, frame, point) == LET held == Slots(s, frame).attachments IN IF point \in DOMAIN held THEN GlPlaceOf(s, held[point]) ELSE Absent
GlEither(one, other) == IF one = Absent THEN other ELSE one
\* What draws go to: a place or Absent for each draw buffer, one for depth and one for stencil.
GlTargets(s, this) ==
  LET frame == GlGet(s, this, GLenum.FRAMEBUFFER_BINDING)
      own == Slots(s, this)
      Own(key) == IF own.buffers[key] = Absent THEN Absent ELSE [way |-> "buffer", holder |-> this, key |-> key, layer |-> 0]
      draws == IF frame = Null THEN WebFieldOr(own, "draws", <<GLenum.BACK>>) ELSE Slots(s, frame).draws
      both == GlAttached(s, frame, GLenum.DEPTH_STENCIL_ATTACHMENT)
  IN IF frame = Null THEN [colors |-> [i \in DOMAIN draws |-> IF draws[i] = GLenum.NONE THEN Absent ELSE Own("color")] \o <<>>, depth |-> Own("depth"), stencil |-> Own("stencil")]
     ELSE [colors |-> [i \in DOMAIN draws |-> IF draws[i] = GLenum.NONE THEN Absent ELSE GlAttached(s, frame, draws[i])] \o <<>>, depth |-> GlEither(GlAttached(s, frame, GLenum.DEPTH_ATTACHMENT), both),
           stencil |-> GlEither(GlAttached(s, frame, GLenum.STENCIL_ATTACHMENT), both)]
\* Where pixels are read, or Absent where no color is there.
GlSource(s, this) ==
  LET frame == GlGet(s, this, GlReadName(s, this))
      reads == IF frame = Null THEN WebFieldOr(Slots(s, this), "reads", GLenum.BACK) ELSE Slots(s, frame).reads
  IN IF reads = GLenum.NONE THEN Absent ELSE IF frame = Null THEN [way |-> "buffer", holder |-> this, key |-> "color", layer |-> 0] ELSE GlAttached(s, frame, reads)
\* Whether an image can be attached to a point (OpenGL ES 2.0 §4.4.5, OpenGL ES 3.0 §4.4.4 and "Framebuffer Object Attachments").
GlFits(s, version, frame, point) ==
  LET attachment == Slots(s, frame).attachments[point]
      image == GlImageAt(s, GlPlaceOf(s, attachment))
      bits == GlFormats[image.format].bits
      isCube == attachment.face \in GLenum.TEXTURE_CUBE_MAP_POSITIVE_X..GLenum.TEXTURE_CUBE_MAP_NEGATIVE_Z
  IN IF image = Absent THEN FALSE ELSE IF image.width = 0 \/ image.height = 0 \/ attachment.layer >= image.layers THEN FALSE
     ELSE /\ CASE point = GLenum.DEPTH_ATTACHMENT -> IF version = 1 THEN image.format = GLenum.DEPTH_COMPONENT16 ELSE bits[5] > 0
               [] point = GLenum.STENCIL_ATTACHMENT -> IF version = 1 THEN image.format = GLenum.STENCIL_INDEX8 ELSE bits[6] > 0
               [] point = GLenum.DEPTH_STENCIL_ATTACHMENT -> image.format = GLenum.DEPTH24_STENCIL8
               [] OTHER -> GlCanDraw(version, image.format)
          /\ (isCube => GlIsCube(s, attachment.object, attachment.level))
GlStatus(s, this, frame) ==
  LET version == Slots(s, this).version
      held == Slots(s, frame).attachments
      points == DOMAIN held
      sides == {LET image == GlImageAt(s, GlPlaceOf(s, held[point])) IN <<image.width, image.height>> : point \in points}
      apart == {GLenum.DEPTH_ATTACHMENT, GLenum.STENCIL_ATTACHMENT, GLenum.DEPTH_STENCIL_ATTACHMENT} \cap points
  IN CASE frame = Null -> GLenum.FRAMEBUFFER_COMPLETE
       [] points = {} -> GLenum.FRAMEBUFFER_INCOMPLETE_MISSING_ATTACHMENT
       [] \E point \in points : ~GlFits(s, version, frame, point) -> GLenum.FRAMEBUFFER_INCOMPLETE_ATTACHMENT
       [] IF version = 1 THEN Cardinality(apart) > 1 ELSE Cardinality(apart) = 2 /\ held[GLenum.DEPTH_ATTACHMENT] # held[GLenum.STENCIL_ATTACHMENT] -> GLenum.FRAMEBUFFER_UNSUPPORTED
       [] \E one \in points, other \in points : one < other /\ other < GLenum.DEPTH_ATTACHMENT /\ held[one] = held[other] -> GLenum.FRAMEBUFFER_UNSUPPORTED
       [] Cardinality({GlSamplesOf(s, held[point].object) : point \in points}) > 1 -> GLenum.FRAMEBUFFER_INCOMPLETE_MULTISAMPLE
       [] Cardinality(sides) > 1 -> GLenum.FRAMEBUFFER_INCOMPLETE_DIMENSIONS
       [] OTHER -> GLenum.FRAMEBUFFER_COMPLETE
GlCanUse(s, this, name) == GlStatus(s, this, GlGet(s, this, name)) = GLenum.FRAMEBUFFER_COMPLETE
\* The size of a complete framebuffer.
GlExtent(s, this, name) ==
  LET frame == GlGet(s, this, name)
      held == Slots(s, frame).attachments
      image == GlImageAt(s, GlPlaceOf(s, held[CHOOSE point \in DOMAIN held : TRUE]))
  IN IF frame = Null THEN Slots(s, this).size ELSE <<image.width, image.height>>
GlBits(s, this) ==
  LET targets == GlTargets(s, this)
      Of(place) == IF place = Absent THEN <<0, 0, 0, 0, 0, 0>> ELSE LET image == GlImageAt(s, place) IN IF image = Absent THEN <<0, 0, 0, 0, 0, 0>> ELSE GlFormats[image.format].bits
      color == IF targets.colors = <<>> THEN <<0, 0, 0, 0>> ELSE SubSeq(Of(targets.colors[1]), 1, 4)
  IN color \o <<Of(targets.depth)[5], Of(targets.stencil)[6]>>

\* The box that draws can reach.
GlReach(s, this) ==
  LET size == GlExtent(s, this, GLenum.FRAMEBUFFER_BINDING)
      whole == <<0, 0, size[1], size[2]>>
      box == GlGet(s, this, GLenum.SCISSOR_BOX)
      \* A box that goes past the greatest integer ends at it.
      Side(i) == IF box[i] > 0 /\ box[i + 2] > 2147483647 - box[i] THEN 2147483647 - box[i] ELSE box[i + 2]
  IN IF GlGet(s, this, GLenum.SCISSOR_TEST) THEN CanvasMeet(whole, <<box[1], box[2], Side(1), Side(2)>>) ELSE whole
\* What a draw begins with and ends with: the drawing buffer is settled, and then the canvas shows it.
GlBegun(s, this, name) == IF GlGet(s, this, name) = Null THEN GlSettled(s, this) ELSE s
GlEnded(s, this) == IF GlGet(s, this, GLenum.FRAMEBUFFER_BINDING) = Null THEN GlShow(s, this) ELSE s
GlLowByte(n) == NumToUint8(n)
GlHasBit(mask, bit) == (mask \div bit) % 2 = 1
\* Fills the images of a framebuffer, each where fills has a value for it: colors, a list of Absent or four entries, depth and stencil.
GlFill(s, this, fills) ==
  LET targets == GlTargets(s, this)
      box == GlReach(s, this)
      Change(t, place, With(_)) == LET image == GlImageAt(t, place) IN GlPutImage(t, place, With(image))
      Color(t, i) ==
        LET place == targets.colors[i] IN
        IF place = Absent \/ fills.colors[i] = Absent THEN t
        ELSE Change(t, place, LAMBDA image : GlFillColor(image, place.layer, box, GlPacked(GlFormats[image.format], fills.colors[i]), GlGet(s, this, GLenum.COLOR_WRITEMASK)))
      colored == WebFold(Color, s, [i \in DOMAIN targets.colors |-> i] \o <<>>)
      deep == IF targets.depth = Absent \/ fills.depth = Absent \/ ~GlGet(s, this, GLenum.DEPTH_WRITEMASK) THEN colored ELSE Change(colored, targets.depth, LAMBDA image : GlFillDepth(image, targets.depth.layer, box, fills.depth))
  IN IF box = Absent THEN s ELSE IF targets.stencil = Absent \/ fills.stencil = Absent THEN deep
     ELSE Change(deep, targets.stencil, LAMBDA image : GlFillMarks(image, targets.stencil.layer, box, GlLowByte(NumFromInt(fills.stencil)), GlLowByte(GlGet(s, this, GLenum.STENCIL_WRITEMASK))))
WebGLRenderingContextBase_clear(s, this, a) ==
  LET mask == GlInt(a[1])
      begun == GlBegun(s, this, GLenum.FRAMEBUFFER_BINDING)
      colors == GlTargets(s, this).colors
      isColor == GlHasBit(mask, GLenum.COLOR_BUFFER_BIT)
      isWhole == \E i \in DOMAIN colors : IF colors[i] = Absent THEN FALSE ELSE GlFormats[GlImageAt(s, colors[i]).format].kind \in {"int", "uint"}
      fills == [colors |-> Repeat(IF isColor THEN GlGet(s, this, GLenum.COLOR_CLEAR_VALUE) ELSE Absent, Len(colors)) \o <<>>, depth |-> IF GlHasBit(mask, GLenum.DEPTH_BUFFER_BIT) THEN GlGet(s, this, GLenum.DEPTH_CLEAR_VALUE) ELSE Absent,
                stencil |-> IF GlHasBit(mask, GLenum.STENCIL_BUFFER_BIT) THEN GlGet(s, this, GLenum.STENCIL_CLEAR_VALUE) ELSE Absent]
  IN CASE mask < 0 \/ mask \notin {x + y + z : x \in {0, GLenum.COLOR_BUFFER_BIT}, y \in {0, GLenum.DEPTH_BUFFER_BIT}, z \in {0, GLenum.STENCIL_BUFFER_BIT}} -> GlFail(s, this, GLenum.INVALID_VALUE)
       [] ~GlCanUse(s, this, GLenum.FRAMEBUFFER_BINDING) -> GlFail(s, this, GLenum.INVALID_FRAMEBUFFER_OPERATION)
       [] isColor /\ isWhole -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] GlIsTwo(s, this) /\ GlIsIdle(s, this) -> Ok(s, Undefined)
       [] OTHER -> Ok(GlEnded(GlFill(begun, this, fills), this), Undefined)
\* Whether WebGL 2.0 drops all that is drawn.
GlIsIdle(s, this) == GlGet(s, this, GLenum.RASTERIZER_DISCARD)

\* Reading pixels (OpenGL ES 2.0 §4.3.1, OpenGL ES 3.0 §4.3.2 and "Read Operations"). Besides RGBA with bytes, this host offers the pair that holds the numbers
\* of the framebuffer.
GlReadWay(s, this) ==
  LET place == GlSource(s, this)
      form == GlFormats[GlImageAt(s, place).format]
  IN IF ~GlCanUse(s, this, GlReadName(s, this)) THEN Absent ELSE IF place = Absent THEN Absent
     ELSE CASE form.kind = "int" -> <<GLenum.RGBA_INTEGER, GLenum.INT>>
            [] form.kind = "uint" -> <<GLenum.RGBA_INTEGER, GLenum.UNSIGNED_INT>>
            [] form.kind = "float" -> <<GLenum.RGBA, GLenum.FLOAT>>
            [] form.bits[1] = 10 -> <<GLenum.RGBA, GLenum.UNSIGNED_INT_2_10_10_10_REV>>
            [] OTHER -> <<GLenum.RGBA, GLenum.UNSIGNED_BYTE>>
\* The types of pixels in memory: the typed arrays that hold them and the bytes of an element, where packed ones have all channels in one (OpenGL ES 3.0 table 3.6).
GlTypes ==
  (GLenum.UNSIGNED_BYTE :> [arrays |-> {"Uint8Array", "Uint8ClampedArray"}, type |-> "uint8", isPacked |-> FALSE]) @@ (GLenum.UNSIGNED_SHORT_5_6_5 :> [arrays |-> {"Uint16Array"}, type |-> "uint16", isPacked |-> TRUE])
  @@ (GLenum.UNSIGNED_SHORT_4_4_4_4 :> [arrays |-> {"Uint16Array"}, type |-> "uint16", isPacked |-> TRUE]) @@ (GLenum.UNSIGNED_SHORT_5_5_5_1 :> [arrays |-> {"Uint16Array"}, type |-> "uint16", isPacked |-> TRUE])
GlMoreTypes ==
  GlTypes @@ (GLenum.BYTE :> [arrays |-> {"Int8Array"}, type |-> "int8", isPacked |-> FALSE]) @@ (GLenum.UNSIGNED_SHORT :> [arrays |-> {"Uint16Array"}, type |-> "uint16", isPacked |-> FALSE])
  @@ (GLenum.SHORT :> [arrays |-> {"Int16Array"}, type |-> "int16", isPacked |-> FALSE]) @@ (GLenum.UNSIGNED_INT :> [arrays |-> {"Uint32Array"}, type |-> "uint32", isPacked |-> FALSE])
  @@ (GLenum.INT :> [arrays |-> {"Int32Array"}, type |-> "int32", isPacked |-> FALSE]) @@ (GLenum.HALF_FLOAT :> [arrays |-> {"Uint16Array", "Float16Array"}, type |-> "float16", isPacked |-> FALSE])
  @@ (GLenum.FLOAT :> [arrays |-> {"Float32Array"}, type |-> "float32", isPacked |-> FALSE]) @@ (GLenum.UNSIGNED_INT_2_10_10_10_REV :> [arrays |-> {"Uint32Array"}, type |-> "uint32", isPacked |-> TRUE])
  @@ (GLenum.UNSIGNED_INT_10F_11F_11F_REV :> [arrays |-> {"Uint32Array"}, type |-> "uint32", isPacked |-> TRUE]) @@ (GLenum.UNSIGNED_INT_5_9_9_9_REV :> [arrays |-> {"Uint32Array"}, type |-> "uint32", isPacked |-> TRUE])
  @@ (GLenum.UNSIGNED_INT_24_8 :> [arrays |-> {"Uint32Array"}, type |-> "uint32", isPacked |-> TRUE]) @@ (GLenum.FLOAT_32_UNSIGNED_INT_24_8_REV :> [arrays |-> {}, type |-> "float64", isPacked |-> TRUE])
GlTypesOf(s, this) == IF GlIsTwo(s, this) THEN GlMoreTypes ELSE GlTypes
GlChannels ==
  (GLenum.ALPHA :> 1) @@ (GLenum.LUMINANCE :> 1) @@ (GLenum.LUMINANCE_ALPHA :> 2) @@ (GLenum.RGB :> 3) @@ (GLenum.RGBA :> 4)
GlMoreChannels ==
  GlChannels @@ (GLenum.RED :> 1) @@ (GLenum.RG :> 2) @@ (GLenum.RED_INTEGER :> 1) @@ (GLenum.RG_INTEGER :> 2) @@ (GLenum.RGB_INTEGER :> 3) @@ (GLenum.RGBA_INTEGER :> 4) @@ (GLenum.DEPTH_COMPONENT :> 1) @@ (GLenum.DEPTH_STENCIL :> 1)
GlChannelsOf(s, this) == IF GlIsTwo(s, this) THEN GlMoreChannels ELSE GlChannels
\* How rows lie in memory: the bytes of a pixel, of a row and of an image, the first byte, and the bytes up to the end of the last row. names has the constants of the
\* alignment, the length of a row, the height of an image, and the images, rows and pixels to skip, or only the first in WebGL 1.0.
GlLay(s, this, names, per, width, height, depth) ==
  LET state == Slots(s, this).state
      Of(i) == IF names[i] \in DOMAIN state THEN state[names[i]] ELSE 0
      unit == Of(1)
      wide == per * (IF Of(2) > 0 THEN Of(2) ELSE width)
      stride == ((wide + unit - 1) \div unit) * unit
      sheet == stride * (IF Of(3) > 0 THEN Of(3) ELSE height)
      start == (IF depth > 1 \/ Of(4) > 0 THEN Of(4) * sheet ELSE 0) + Of(5) * stride + Of(6) * per
  IN [per |-> per, stride |-> stride, sheet |-> sheet, start |-> start, need |-> IF width = 0 \/ height = 0 \/ depth = 0 THEN 0 ELSE start + (depth - 1) * sheet + (height - 1) * stride + per * width]
GlPackNames == <<GLenum.PACK_ALIGNMENT, GLenum.PACK_ROW_LENGTH, GLenum.NONE, GLenum.NONE, GLenum.PACK_SKIP_ROWS, GLenum.PACK_SKIP_PIXELS>>
GlUnpackNames == <<GLenum.UNPACK_ALIGNMENT, GLenum.UNPACK_ROW_LENGTH, GLenum.UNPACK_IMAGE_HEIGHT, GLenum.UNPACK_SKIP_IMAGES, GLenum.UNPACK_SKIP_ROWS, GLenum.UNPACK_SKIP_PIXELS>>
GlPixelSize(s, this, format, type) == LET one == GlTypesOf(s, this)[type] IN ElementSize(one.type) * (IF one.isPacked THEN 1 ELSE GlChannelsOf(s, this)[format])
\* The bytes of some texels as a page reads them.
GlReadBytes(form, entries, type) ==
  LET count == Len(entries) \div 4
      One(at) ==
        LET c == GlColorAt(form, entries, at)
            Step(i, bits) == NumToInt(MathRound(NumMul(GlClamped(c[i]), NumFromInt(2 ^ bits - 1))))
        IN CASE type = GLenum.UNSIGNED_BYTE -> <<Step(1, 8), Step(2, 8), Step(3, 8), Step(4, 8)>>
             [] type = GLenum.UNSIGNED_INT_2_10_10_10_REV -> LET low == Step(1, 10) + 1024 * (Step(2, 10) % 64) high == Step(2, 10) \div 64 + 16 * Step(3, 10) + 16384 * Step(4, 2) IN <<low % 256, low \div 256, high % 256, high \div 256>>
             [] OTHER -> ConcatMap(c, LAMBDA n : NumericToRawBytes(GlMoreTypes[type].type, Num(n), TRUE))
  IN IF GlIsBytes(form) /\ type = GLenum.UNSIGNED_BYTE /\ form.kind = "unorm" THEN entries ELSE ConcatMap([i \in 1..count |-> 4 * i - 4] \o <<>>, One)
\* Puts the pixels of a box into a block, and leaves the bytes of those outside of the framebuffer.
GlReadInto(block, at, image, layer, lay, box, type) ==
  LET met == CanvasMeet(box, <<0, 0, image.width, image.height>>)
      form == GlPlain(GlFormats[image.format])
      Put(held, y) == BlockStore(held, at + lay.start + (met[2] + y - box[2]) * lay.stride + (met[1] - box[1]) * lay.per, GlReadBytes(form, GlRun(image, "plane", layer, met[1], met[2] + y, met[3]), type))
  IN IF met = Absent THEN block ELSE WebFold(Put, block, [i \in 1..met[4] |-> i - 1] \o <<>>)
\* Checks what both forms of readPixels check, as an error or Absent.
GlReadError(s, this, box, format, type) ==
  LET place == GlSource(s, this)
      way == GlReadWay(s, this)
      isWhole == way[1] = GLenum.RGBA_INTEGER
  IN CASE format \notin (DOMAIN GlChannelsOf(s, this) \ (IF GlIsTwo(s, this) THEN {GLenum.DEPTH_COMPONENT, GLenum.DEPTH_STENCIL, GLenum.LUMINANCE, GLenum.LUMINANCE_ALPHA} ELSE {})) -> GLenum.INVALID_ENUM
       [] type \notin (DOMAIN GlTypesOf(s, this) \ {GLenum.UNSIGNED_INT_24_8, GLenum.FLOAT_32_UNSIGNED_INT_24_8_REV}) -> GLenum.INVALID_ENUM
       [] box[3] < 0 \/ box[4] < 0 -> GLenum.INVALID_VALUE
       [] ~GlCanUse(s, this, GlReadName(s, this)) -> GLenum.INVALID_FRAMEBUFFER_OPERATION
       [] place = Absent \/ GlIsMany(s, this) -> GLenum.INVALID_OPERATION
       [] <<format, type>> # way /\ (isWhole \/ <<format, type>> # <<GLenum.RGBA, GLenum.UNSIGNED_BYTE>>) -> GLenum.INVALID_OPERATION
       [] OTHER -> Absent
GlReadPixels(s, this, a, view, skipped) ==
  LET box == [i \in 1..4 |-> GlInt(a[i])] \o <<>>
      format == GlInt(a[5])
      type == GlInt(a[6])
      error == GlReadError(s, this, box, format, type)
      held == StreamViewOf(s, view)
      lay == GlLay(s, this, GlPackNames, GlPixelSize(s, this, format, type), box[3], box[4], 1)
      at == skipped * ElementSize(GlTypesOf(s, this)[type].type)
      begun == GlBegun(s, this, GlReadName(s, this))
      place == GlSource(s, this)
  IN CASE view = Null -> GlFail(s, this, GLenum.INVALID_VALUE)
       [] error # Absent -> GlFail(s, this, error)
       [] held.name \notin GlTypesOf(s, this)[type].arrays -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] at > held.length -> GlFail(s, this, GLenum.INVALID_VALUE)
       [] lay.need > held.length - at -> GlFail(s, this, GLenum.INVALID_OPERATION)
       [] OTHER -> Ok(SetBufferBlock(begun, held.buffer, GlReadInto(BufferBlock(begun, held.buffer), held.offset + at, GlImageAt(begun, place), place.layer, lay, box, type)), Undefined)
WebGLRenderingContextOverloads_readPixels(s, this, a) == GlReadPixels(s, this, a, a[7], 0)
