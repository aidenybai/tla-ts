\* Frames of raw video (WebCodecs, "VideoFrame Interface"), with slots resource, format, sides, box, turn, isFlipped, shown, space, timestamp, duration, metadata
\* and detached. The sides are the coded size, box is the visible rectangle <<left, top, width, height>>, turn and isFlipped say how the frame is turned, and shown
\* is the display size in numbers. A resource is [k "image", image], a canvas's image, or [k "planes", block, planes] with an [offset, stride] in the block for each plane.
\* A format is Absent for null, which a frame of a video has whose pixels aren't known.
FrameIsRgb(format) == format \in {N("RGBA"), N("RGBX"), N("BGRA"), N("BGRX")}
FrameHasAlpha(format) == IF FrameIsRgb(format) THEN format[4] = 65 ELSE Len(format) > 4 /\ format[IF Len(format) > 4 THEN 5 ELSE 1] = 65
FrameOpaque(format) == IF format = Absent THEN Absent ELSE IF ~FrameHasAlpha(format) THEN format ELSE IF FrameIsRgb(format) THEN SubSeq(format, 1, 3) \o <<88>> ELSE SubSeq(format, 1, 4) \o SubSeq(format, 6, Len(format))
FrameDepth(format) == IF Len(format) < 7 THEN 8 ELSE IF format[Len(format)] = 48 THEN 10 ELSE 12
\* The planes of a format, each with the octets at one position and its factors of sub-sampling.
FramePlanes(format) ==
  LET count == IF FrameDepth(format) = 8 THEN 1 ELSE 2
      whole == [count |-> count, across |-> 1, down |-> 1]
      tint == [count |-> count, across |-> IF format[3] = 52 THEN 1 ELSE 2, down |-> IF format[4] = 48 THEN 2 ELSE 1]
  IN IF FrameIsRgb(format) THEN <<[count |-> 4, across |-> 1, down |-> 1]>> ELSE IF format = N("NV12") THEN <<whole, [count |-> 2, across |-> 2, down |-> 2]>>
     ELSE <<whole, tint, tint>> \o (IF FrameHasAlpha(format) THEN <<whole>> ELSE <<>>)
FrameUp(n, factor) == (n + factor - 1) \div factor
FrameLimit == NumFromInt(67108864)
\* Parses a rectangle in a frame (Parse Visible Rect), whose fractions are cut off. It is Absent for one that isn't allowed.
FrameRect(rect, sides, format) ==
  LET list == <<rect["x"].value, rect["y"].value, rect["width"].value, rect["height"].value>>
      Fits(at, size, side) == ~NumLess(NumFromInt(side), NumAdd(at, size))
      isBad == \E i \in 1..4 : ~NumIsFinite(list[i]) \/ NumLess(list[i], PosZero)
      box == [i \in 1..4 |-> NumToInt(MathFloor(list[i]))] \o <<>>
      planes == IF format = Absent THEN <<>> ELSE FramePlanes(format)
  IN IF isBad THEN Absent ELSE IF ~Fits(list[1], list[3], sides[1]) \/ ~Fits(list[2], list[4], sides[2]) THEN Absent ELSE IF box[3] = 0 \/ box[4] = 0 THEN Absent
     ELSE IF \E i \in DOMAIN planes : box[1] % planes[i].across # 0 \/ box[2] % planes[i].down # 0 THEN Absent ELSE box
\* Where a box of a frame goes in a buffer (Compute Layout and Allocation Size): [size, planes], whose planes are [offset, stride, end, top, left, width, rows] with
\* numbers for the first three, or Absent for a layout that isn't allowed.
FrameLaid(box, format, given) ==
  LET planes == FramePlanes(format)
      most == NumFromInt(65536)
      Step(got, i) ==
        LET plane == planes[i]
            width == FrameUp(box[3], plane.across) * plane.count
            rows == FrameUp(box[4], plane.down)
            offset == IF given = Absent THEN got.size ELSE given[i]["offset"].value
            stride == IF given = Absent THEN NumFromInt(width) ELSE given[i]["stride"].value
            end == NumAdd(offset, NumMul(stride, NumFromInt(rows)))
            isApart == \A j \in DOMAIN got.planes : ~NumLess(got.planes[j].offset, end) \/ ~NumLess(offset, got.planes[j].end)
        IN IF got = Absent THEN Absent ELSE IF NumLess(stride, NumFromInt(width)) \/ ~NumLess(end, NumMul(most, most)) \/ ~isApart THEN Absent
           ELSE [size |-> MathMax2(got.size, end), planes |-> Append(got.planes, [offset |-> offset, stride |-> stride, end |-> end, top |-> FrameUp(box[2], plane.down), left |-> (box[1] \div plane.across) * plane.count, width |-> width, rows |-> rows])]
  IN IF given # Absent /\ (IF given = Absent THEN FALSE ELSE Len(given) # Len(planes)) THEN Absent ELSE WebFold(Step, [size |-> PosZero, planes |-> <<>>], [i \in DOMAIN planes |-> i])

\* Color spaces, with slots primaries, transfer, matrix and fullRange. A frame holds the slots of its own, and makes the object when a script asks for it.
WebSlots_VideoColorSpace == {"primaries", "transfer", "matrix", "fullRange"}
FrameSpaceOf(init) == [primaries |-> init["primaries"], transfer |-> init["transfer"], matrix |-> init["matrix"], fullRange |-> init["fullRange"]]
VideoColorSpace_new(s, this, a) == Ok(SetSlots(s, this, FrameSpaceOf(a[1])), this)
FrameNoSpace == [primaries |-> Null, transfer |-> Null, matrix |-> Null, fullRange |-> Null]
FrameRgbSpace(space) == [primaries |-> IF space = N("display-p3") THEN SV("smpte432") ELSE SV("bt709"), transfer |-> SV("iec61966-2-1"), matrix |-> SV("rgb"), fullRange |-> True]
FramePlainSpace(format) == IF FrameIsRgb(format) THEN FrameRgbSpace(N("srgb")) ELSE [primaries |-> SV("bt709"), transfer |-> SV("bt709"), matrix |-> SV("bt709"), fullRange |-> False]
\* The rows of the matrix that takes linear light with some primaries (H.273 table 2) to CIE XYZ, all with the white point D65.
FramePrimaries(name) ==
  CASE name = SV("bt470bg") -> <<<<N("0.43055381"), N("0.34154972"), N("0.17835231")>>, <<N("0.22200431"), N("0.70665477"), N("0.07134092")>>, <<N("0.02018220"), N("0.12955337"), N("0.93932217")>>>>
    [] name = SV("smpte170m") -> <<<<N("0.39352091"), N("0.36525808"), N("0.19167695")>>, <<N("0.21237636"), N("0.70105986"), N("0.08656378")>>, <<N("0.01873909"), N("0.11193393"), N("0.95838473")>>>>
    [] name = SV("bt2020") -> <<<<N("0.63695805"), N("0.14461690"), N("0.16888098")>>, <<N("0.26270021"), N("0.67799807"), N("0.05930172")>>, <<N("0"), N("0.02807269"), N("1.06098506")>>>>
    [] name = SV("smpte432") -> <<<<N("0.48657095"), N("0.26566769"), N("0.19821729")>>, <<N("0.22897456"), N("0.69173852"), N("0.07928691")>>, <<N("0"), N("0.04511338"), N("1.04394437")>>>>
    [] OTHER -> <<<<N("0.41239080"), N("0.35758434"), N("0.18048079")>>, <<N("0.21263901"), N("0.71516868"), N("0.07219232")>>, <<N("0.01933082"), N("0.11919478"), N("0.95053215")>>>>
\* A color of a frame in a color space of CSS. The transfer functions of BT.709 and BT.601 are taken for the one of sRGB, as browsers do.
FrameTinted(c, space, target) ==
  LET isLight == space.transfer \in {SV("linear"), SV("pq"), SV("hlg")}
      own == IF space.primaries \in {SV("bt709"), Null} THEN N("srgb") ELSE IF space.primaries = SV("smpte432") THEN N("display-p3") ELSE Absent
      light == [i \in 1..3 |-> CASE space.transfer = SV("linear") -> c[i] [] space.transfer = SV("pq") -> CssOfPq(c[i]) [] space.transfer = SV("hlg") -> CssOfHlg(c[i]) [] OTHER -> CssLinear(N("srgb"), c[i])] \o <<>>
      rows == FramePrimaries(space.primaries)
      Row(k) == NumAdd(NumAdd(NumMul(StrToNum(rows[k][1]), light[1]), NumMul(StrToNum(rows[k][2]), light[2])), NumMul(StrToNum(rows[k][3]), light[3]))
      Of(from, color) == IF from = target THEN color ELSE CssConverted(CssColorOf(from, color, OneNum), target).c
  IN IF isLight \/ own = Absent THEN Of(N("xyz-d65"), <<Row(1), Row(2), Row(3)>>) ELSE Of(own, c)
\* The color <<red, green, blue, alpha>> of the samples of a pixel, which are red, green, blue and alpha, or Y, U, V and alpha.
FrameColor(format, space, sample, target) ==
  LET depth == FrameDepth(format)
      most == NumFromInt(2 ^ depth - 1)
      scale == 2 ^ (depth - 8)
      isRgb == FrameIsRgb(format)
      isFull == IF space.fullRange = Null THEN isRgb ELSE space.fullRange = True
      Held(n) == MathMin2(OneNum, MathMax2(PosZero, n))
      Level(i) == IF isFull THEN NumDiv(NumFromInt(sample[i]), most) ELSE NumDiv(NumFromInt(sample[i] - 16 * scale), NumFromInt(219 * scale))
      Tint(i) == NumDiv(NumFromInt(sample[i] - 128 * scale), IF isFull THEN most ELSE NumFromInt(224 * scale))
      weights == CASE space.matrix \in {SV("bt470bg"), SV("smpte170m")} -> <<StrToNum(N("0.299")), StrToNum(N("0.114"))>> [] space.matrix = SV("bt2020-ncl") -> <<StrToNum(N("0.2627")), StrToNum(N("0.0593"))>>
                   [] OTHER -> <<StrToNum(N("0.2126")), StrToNum(N("0.0722"))>>
      two == NumFromInt(2)
      red == NumAdd(Level(1), NumMul(NumMul(two, NumSub(OneNum, weights[1])), Tint(3)))
      blue == NumAdd(Level(1), NumMul(NumMul(two, NumSub(OneNum, weights[2])), Tint(2)))
      green == NumDiv(NumSub(NumSub(Level(1), NumMul(weights[1], red)), NumMul(weights[2], blue)), NumSub(NumSub(OneNum, weights[1]), weights[2]))
      c == IF isRgb THEN <<Level(1), Level(2), Level(3)>> ELSE IF space.matrix = SV("rgb") THEN <<Level(3), Level(1), Level(2)>> ELSE <<red, green, blue>>
  IN FrameTinted(<<Held(c[1]), Held(c[2]), Held(c[3])>>, space, target) \o <<NumDiv(NumFromInt(sample[4]), most)>>
\* The colors of a box of the coded pixels, by rows.
FrameColors(frame, box, target) ==
  LET format == frame.format
      resource == frame.resource
      isOpaque == IF format = Absent THEN FALSE ELSE ~FrameHasAlpha(format)
      pixels == CanvasPixels(resource.image, box, target)
      planes == FramePlanes(format)
      most == 2 ^ FrameDepth(format) - 1
      isBlueFirst == format[1] = 66
      Line(i, y) == LET plane == planes[i] place == resource.planes[i] first == box[1] \div plane.across last == (box[1] + box[3] - 1) \div plane.across
                    IN BlockBytes(resource.block, place.offset + ((box[2] + y - 1) \div plane.down) * place.stride + first * plane.count, (last - first + 1) * plane.count)
      Row(y) ==
        LET lines == [i \in DOMAIN planes |-> Line(i, y)] \o <<>>
            At(i, x, k) == LET plane == planes[i] IN plane.count * ((box[1] + x - 1) \div plane.across - box[1] \div plane.across) + k
            Read(i, x) == IF planes[i].count = 1 THEN lines[i][At(i, x, 1)] ELSE lines[i][At(i, x, 1)] + 256 * lines[i][At(i, x, 2)]
            alpha == Len(planes)
            One(x) ==
              IF FrameIsRgb(format) THEN LET at == At(1, x, 0) line == lines[1] IN <<line[at + (IF isBlueFirst THEN 3 ELSE 1)], line[at + 2], line[at + (IF isBlueFirst THEN 1 ELSE 3)], IF isOpaque THEN 255 ELSE line[at + 4]>>
              ELSE IF format = N("NV12") THEN <<Read(1, x), lines[2][At(2, x, 1)], lines[2][At(2, x, 2)], most>>
              ELSE <<Read(1, x), Read(2, x), Read(3, x), IF isOpaque THEN most ELSE Read(alpha, x)>>
        IN [x \in 1..box[3] |-> One(x)] \o <<>>
      samples == FoldLeftSeq([y \in 1..box[4] |-> Row(y)] \o <<>>)
      colors == [sample \in Range(samples) |-> FrameColor(format, frame.space, sample, target)] @@ <<>>
  IN IF resource.k = "image" THEN [i \in DOMAIN pixels |-> CanvasStraight(pixels[i]) \o <<IF isOpaque THEN OneNum ELSE pixels[i][4]>>] \o <<>> ELSE [i \in DOMAIN samples |-> colors[samples[i]]] \o <<>>
\* A frame as an image of a canvas, whose pixels are read by FrameShown.
FrameImage(slots) ==
  LET isAcross == slots.turn % 180 # 0
      width == slots.box[IF isAcross THEN 4 ELSE 3]
      height == slots.box[IF isAcross THEN 3 ELSE 4]
      own == slots.resource.image
      isWhole == slots.resource.k = "image" /\ slots.turn = 0 /\ ~slots.isFlipped /\ slots.box = <<0, 0, slots.sides[1], slots.sides[2]>> /\ (slots.format = Absent \/ (IF slots.format = Absent THEN TRUE ELSE FrameHasAlpha(slots.format) \/ (own.k = "ops" /\ (IF own.k = "ops" THEN own.isOpaque ELSE FALSE))))
      image == IF isWhole THEN own ELSE [k |-> "video", width |-> width, height |-> height, space |-> IF slots.space.primaries = SV("smpte432") THEN N("display-p3") ELSE N("srgb"),
                                         frame |-> [name \in {"resource", "format", "sides", "box", "turn", "isFlipped", "space"} |-> slots[name]] @@ <<>>]
      shown == <<CanvasWhole(slots.shown[1]), CanvasWhole(slots.shown[2])>>
  IN IF shown = <<width, height>> THEN image ELSE CanvasCut(image, <<0, 0, width, height>>, shown[1], shown[2], FALSE, TRUE, FALSE)
FrameShown(image, box, target) ==
  LET frame == image.frame
      left == frame.box[1]
      top == frame.box[2]
      wide == frame.box[3]
      high == frame.box[4]
      Place(x0, y) ==
        LET x == IF frame.isFlipped THEN image.width - 1 - x0 ELSE x0 IN
        CASE frame.turn = 0 -> <<left + x, top + y>> [] frame.turn = 90 -> <<left + y, top + high - 1 - x>> [] frame.turn = 180 -> <<left + wide - 1 - x, top + high - 1 - y>> [] OTHER -> <<left + wide - 1 - y, top + x>>
      one == Place(box[1], box[2])
      other == Place(box[1] + box[3] - 1, box[2] + box[4] - 1)
      from == <<IntegerMin(one[1], other[1]), IntegerMin(one[2], other[2])>>
      size == <<IntegerMax(one[1], other[1]) - from[1] + 1, IntegerMax(one[2], other[2]) - from[2] + 1>>
      colors == FrameColors(frame, from \o size, target)
      One(i) == LET at == Place(box[1] + ((i - 1) % box[3]), box[2] + (i - 1) \div box[3]) c == colors[(at[2] - from[2]) * size[1] + at[1] - from[1] + 1] IN CanvasMultiplied(<<c[1], c[2], c[3]>>, c[4])
  IN [i \in 1..(box[3] * box[4]) |-> One(i)] \o <<>>

\* The metadata of a frame is a list of at most one object, which no script reaches.
FrameCopied(s, v) == LET message == WebSerializeWith(s, v, <<>>) r == WebDeserializeWith(message.s, Val(message)) IN IF IsAbrupt(message) \/ IsAbrupt(r) THEN message ELSE Ok(r.s, Val(r).value)
FrameNoted(s, init, default) ==
  LET made == WebOfDictionary(s, "VideoFrameMetadata", init["metadata"])
      copy == FrameCopied(made.s, made.v)
  IN IF "metadata" \notin DOMAIN init THEN Ok(s, default) ELSE IF IsAbrupt(copy) THEN copy ELSE Ok(copy.s, <<Val(copy)>>)
\* The nearest multiple of 90 degrees to an angle, from 0 to 270.
FrameTurn(angle) ==
  LET rest == NumRemainder(angle, NumFromInt(360))
      whole == IF NumLess(rest, PosZero) THEN NumAdd(rest, NumFromInt(360)) ELSE rest
  IN (NumToInt(MathFloor(NumAdd(NumDiv(whole, NumFromInt(90)), StrToNum(N("0.5"))))) % 4) * 90
FrameTurned(turn, sides) == IF turn % 180 = 0 THEN sides ELSE <<sides[2], sides[1]>>
\* Whether a display size is given by halves or is empty.
FrameIsMissized(init) ==
  LET Gives(name) == name \in DOMAIN init
      IsNone(name) == IF Gives(name) THEN NumIsZero(init[name].value) ELSE FALSE
  IN Gives("displayWidth") # Gives("displayHeight") \/ IsNone("displayWidth") \/ IsNone("displayHeight")
\* Sets up a frame from an init and what it is made of, the slots of another frame (Initialize Frame From Other Frame and Initialize Frame With Resource).
FrameSetUp(s, this, init, base) ==
  LET format == IF init["alpha"].value = N("discard") THEN FrameOpaque(base.format) ELSE base.format
      box == IF "visibleRect" \in DOMAIN init THEN FrameRect(init["visibleRect"], base.sides, format) ELSE base.box
      turn == FrameTurn(init["rotation"].value)
      total == (base.turn + (IF base.isFlipped THEN 360 - turn ELSE turn)) % 360
      plain == FrameTurned(base.turn, base.shown)
      Side(i) == MathRound(NumMul(NumFromInt(box[i + 2]), NumDiv(plain[i], NumFromInt(base.box[i + 2]))))
      \* The standard asks for the angle of the init here, which gives a turned frame's copy the size of its unturned picture.
      shown == IF "displayWidth" \in DOMAIN init THEN <<init["displayWidth"].value, init["displayHeight"].value>> ELSE FrameTurned(total, <<Side(1), Side(2)>>)
      noted == FrameNoted(s, init, base.metadata)
  IN IF FrameIsMissized(init) \/ box = Absent THEN ThrowTypeError(s) ELSE IF NumIsZero(shown[1]) \/ NumIsZero(shown[2]) THEN ThrowTypeError(s) ELSE IF IsAbrupt(noted) THEN noted
     ELSE Ok(SetSlots(noted.s, this, [resource |-> base.resource, format |-> format, sides |-> base.sides, box |-> box, turn |-> total, isFlipped |-> base.isFlipped # (init["flip"] = True), shown |-> shown, space |-> base.space,
                                      timestamp |-> WebFieldOr(init, "timestamp", base.timestamp), duration |-> WebFieldOr(init, "duration", base.duration), metadata |-> Val(noted), detached |-> FALSE]), this)
\* The slots of a frame that shows an image. An image whose pixels aren't known has no format.
FrameOf(image, shown, timestamp, duration) ==
  LET isKnown == image.k # "frame"
      isOpaque == image.k = "ops" /\ (IF image.k = "ops" THEN image.isOpaque ELSE FALSE)
  IN [resource |-> [k |-> "image", image |-> image], format |-> IF ~isKnown THEN Absent ELSE IF isOpaque THEN N("RGBX") ELSE N("RGBA"), sides |-> <<image.width, image.height>>, box |-> <<0, 0, image.width, image.height>>,
      turn |-> 0, isFlipped |-> FALSE, shown |-> shown, space |-> FrameRgbSpace(WebFieldOr(image, "space", N("srgb"))), timestamp |-> timestamp, duration |-> duration, metadata |-> <<>>, detached |-> FALSE]
FrameMake(s, slots) == WebAlloc(s, "VideoFrame", slots)
\* What a list of buffers to transfer does: an error for one that is given twice or is detached.
FrameIsBadTransfer(s, list) == Cardinality({list[i].id : i \in DOMAIN list}) # Len(list) \/ \E i \in DOMAIN list : IsDetachedBuffer(s, list[i])
FrameDetached(s, list) == WebFold(DetachArrayBuffer, s, list)
\* The octets of a source: [buffer, offset, length].
FrameSource(s, v) == IF O(s, v).class # "arrayBuffer" THEN StreamViewOf(s, v) ELSE [buffer |-> v, offset |-> 0, length |-> IF IsDetachedBuffer(s, v) THEN 0 ELSE ArrayBufferByteLength(s, v)]
\* A frame holds only its visible rectangle of the data, as step 15 allows, unless it takes the buffer over.
FrameOfOctets(s, this, data, init) ==
  LET width == init["codedWidth"].value
      height == init["codedHeight"].value
      format == init["format"].value
      sides == <<NumToInt(width), NumToInt(height)>>
      whole == <<0, 0, sides[1], sides[2]>>
      box == IF "visibleRect" \in DOMAIN init THEN FrameRect(init["visibleRect"], sides, format) ELSE whole
      laid == FrameLaid(whole, format, WebFieldOr(init, "layout", Absent))
      source == FrameSource(s, data)
      isKept == "visibleRect" \notin DOMAIN init \/ \E i \in DOMAIN init["transfer"] : init["transfer"][i] = source.buffer
      crop == IF isKept THEN whole ELSE box
      At(i) == LET plane == FramePlanes(format)[i] IN (crop[2] \div plane.down) * NumToInt(laid.planes[i].stride) + (crop[1] \div plane.across) * plane.count
      planes == [i \in DOMAIN laid.planes |-> [offset |-> source.offset + NumToInt(laid.planes[i].offset) + At(i), stride |-> NumToInt(laid.planes[i].stride)]] \o <<>>
      turn == FrameTurn(init["rotation"].value)
      shown == IF "displayWidth" \in DOMAIN init THEN <<init["displayWidth"].value, init["displayHeight"].value>> ELSE FrameTurned(turn, <<NumFromInt(box[3]), NumFromInt(box[4])>>)
      noted == FrameNoted(s, init, <<>>)
      space == IF "colorSpace" \in DOMAIN init THEN FrameSpaceOf(init["colorSpace"]) ELSE FramePlainSpace(format)
  IN IF NumIsZero(width) \/ NumIsZero(height) \/ NumLess(FrameLimit, NumMul(width, height)) \/ FrameIsMissized(init) THEN ThrowTypeError(s) ELSE IF box = Absent \/ laid = Absent THEN ThrowTypeError(s)
     ELSE IF NumLess(NumFromInt(source.length), laid.size) THEN ThrowTypeError(s) ELSE IF FrameIsBadTransfer(s, init["transfer"]) THEN WebThrow(s, "DataCloneError") ELSE IF IsAbrupt(noted) THEN noted
     ELSE Ok(SetSlots(FrameDetached(noted.s, init["transfer"]), this, [resource |-> [k |-> "planes", block |-> BufferBlock(s, source.buffer), planes |-> planes], format |-> format, sides |-> <<crop[3], crop[4]>>, box |-> IF isKept THEN box ELSE <<0, 0, crop[3], crop[4]>>, turn |-> turn,
                      isFlipped |-> init["flip"] = True, shown |-> shown, space |-> space, timestamp |-> init["timestamp"], duration |-> WebFieldOr(init, "duration", Null), metadata |-> Val(noted), detached |-> FALSE]), this)
VideoFrame_new(s, this, a) ==
  LET image == a[1]
      init == a[2]
      iface == Slots(s, image).iface
      found == CanvasUsable(s, image, Absent)
      usable == Val(found)
      isVideo == iface = "HTMLVideoElement"
      now == Num(MathFloor(NumMul(NumDiv(MediaPosition(s, MediaOf(s, image)), NumFromInt(1000)), NumFromInt(1000000))))
      base == FrameOf(usable.image, usable.sides, IF isVideo THEN now ELSE Undefined, Null)
  IN IF WebIsSource(s, image) THEN FrameOfOctets(s, this, image, init) ELSE IF iface = "VideoFrame" THEN IF Slots(s, image).detached THEN WebThrow(s, "InvalidStateError") ELSE FrameSetUp(s, this, init, [Slots(s, image) EXCEPT !.metadata = <<>>])
     ELSE IF IsAbrupt(found) THEN IF iface \in {"HTMLImageElement", "SVGImageElement"} THEN WebThrow(found.s, "InvalidStateError") ELSE found ELSE IF usable = Absent THEN WebThrow(s, "InvalidStateError")
     ELSE IF ~usable.isClean THEN WebThrow(s, "SecurityError") ELSE IF ~isVideo /\ "timestamp" \notin DOMAIN init THEN ThrowTypeError(s) ELSE FrameSetUp(found.s, this, init, base)
WebSlots_VideoFrame == {"timestamp", "duration"}
VideoFrame_get_format(s, this) == LET format == Slots(s, this).format IN Ok(s, IF format = Absent THEN Null ELSE Str(format))
VideoFrame_get_codedWidth(s, this) == Ok(s, IntV(Slots(s, this).sides[1]))
VideoFrame_get_codedHeight(s, this) == Ok(s, IntV(Slots(s, this).sides[2]))
FrameBoxOf(s, this, box) == IF Slots(s, this).detached THEN Ok(s, Null) ELSE LET made == WebAlloc(s, "DOMRectReadOnly", [x |-> IntV(box[1]), y |-> IntV(box[2]), width |-> IntV(box[3]), height |-> IntV(box[4])]) IN Ok(made.s, made.v)
VideoFrame_get_codedRect(s, this) == FrameBoxOf(s, this, <<0, 0>> \o Slots(s, this).sides)
VideoFrame_get_visibleRect(s, this) == FrameBoxOf(s, this, Slots(s, this).box)
VideoFrame_get_rotation(s, this) == Ok(s, IntV(Slots(s, this).turn))
VideoFrame_get_flip(s, this) == Ok(s, Bool(Slots(s, this).isFlipped))
VideoFrame_get_displayWidth(s, this) == Ok(s, Num(Slots(s, this).shown[1]))
VideoFrame_get_displayHeight(s, this) == Ok(s, Num(Slots(s, this).shown[2]))
VideoFrame_get_colorSpace(s, this) == WebSame(s, this, "spaceObject", "VideoColorSpace", Slots(s, this).space)
VideoFrame_metadata(s, this, a) ==
  LET slots == Slots(s, this)
      empty == WebRecord(s, <<>>)
  IN IF slots.detached THEN WebThrow(s, "InvalidStateError") ELSE IF slots.metadata = <<>> THEN Ok(empty.s, empty.v) ELSE FrameCopied(s, slots.metadata[1])
VideoFrame_clone(s, this, a) == IF Slots(s, this).detached THEN WebThrow(s, "InvalidStateError") ELSE LET made == FrameMake(s, FramePlain(Slots(s, this))) IN Ok(made.s, made.v)
FramePlain(slots) == [name \in DOMAIN slots \ {"iface", "realm", "spaceObject"} |-> slots[name]] @@ <<>>
FrameClose(s, v) ==
  SetSlots(DropSlot(s, v, "spaceObject"), v, [resource |-> Absent, format |-> Absent, sides |-> <<0, 0>>, box |-> <<0, 0, 0, 0>>, turn |-> 0, isFlipped |-> FALSE, shown |-> <<PosZero, PosZero>>, space |-> FrameNoSpace, metadata |-> <<>>, detached |-> TRUE])
VideoFrame_close(s, this, a) == Ok(FrameClose(s, this), Undefined)
\* What a copy of a frame needs (Parse VideoFrameCopyToOptions): [laid, box, format].
FramePlan(s, this, options) ==
  LET slots == Slots(s, this)
      isAsked == "format" \in DOMAIN options
      format == IF isAsked THEN options["format"].value ELSE slots.format
      box == IF "rect" \in DOMAIN options THEN FrameRect(options["rect"], slots.sides, slots.format) ELSE slots.box
      laid == FrameLaid(box, format, WebFieldOr(options, "layout", Absent))
  IN IF slots.detached THEN WebThrow(s, "InvalidStateError") ELSE IF format = Absent THEN WebThrow(s, "NotSupportedError") ELSE IF box = Absent THEN ThrowTypeError(s)
     ELSE IF isAsked /\ ~FrameIsRgb(format) THEN WebThrow(s, "NotSupportedError") ELSE IF laid = Absent THEN ThrowTypeError(s) ELSE Ok(s, [laid |-> laid, box |-> box, format |-> format])
VideoFrame_allocationSize(s, this, a) == LET plan == FramePlan(s, this, a[1]) IN IF IsAbrupt(plan) THEN plan ELSE Ok(s, Num(Val(plan).laid.size))
\* The octets of colors in one of the formats of red, green and blue.
FramePacked(colors, format) ==
  LET isBlueFirst == format[1] = 66
      One(c) == LET last == IF format[4] = 88 THEN 255 ELSE CanvasOctet(c[4]) red == CanvasOctet(c[1]) green == CanvasOctet(c[2]) blue == CanvasOctet(c[3]) IN IF isBlueFirst THEN <<blue, green, red, last>> ELSE <<red, green, blue, last>>
      packed == [c \in Range(colors) |-> One(c)] @@ <<>>
  IN FoldLeftSeq([i \in DOMAIN colors |-> packed[colors[i]]] \o <<>>)
\* Puts the rows of a plane, whose octets Read(row) gives, in a block from an offset.
FramePut(block, at, plane, Read(_)) == WebFold(LAMBDA got, row : BlockStore(got, at + NumToInt(plane.offset) + (row - 1) * NumToInt(plane.stride), Read(row)), block, [row \in 1..plane.rows |-> row])
\* The block of a buffer with a copy of a frame, whose octets of padding say that it is opaque.
FrameWritten(frame, plan, options, block, at) ==
  LET laid == plan.laid
      isRaw == frame.resource.k = "planes" /\ "format" \notin DOMAIN options
      target == IF isRaw THEN Absent ELSE IF "format" \notin DOMAIN options THEN WebFieldOr(frame.resource.image, "space", N("srgb")) ELSE IF "colorSpace" \in DOMAIN options THEN options["colorSpace"].value ELSE N("srgb")
      octets == FramePacked(FrameColors(frame, plan.box, target), plan.format)
      isPadded == FrameIsRgb(plan.format) /\ ~FrameHasAlpha(plan.format)
      width == laid.planes[1].width
      Plane(got, i) ==
        LET plane == laid.planes[i]
            from == frame.resource.planes[i]
            Row(row) == BlockBytes(frame.resource.block, from.offset + (plane.top + row - 1) * from.stride + plane.left, plane.width)
        IN FramePut(got, at, plane, LAMBDA row : IF isPadded THEN [k \in 1..plane.width |-> IF k % 4 = 0 THEN 255 ELSE Row(row)[k]] \o <<>> ELSE Row(row))
  IN IF isRaw THEN WebFold(Plane, block, [i \in DOMAIN laid.planes |-> i]) ELSE FramePut(block, at, laid.planes[1], LAMBDA row : SubSeq(octets, (row - 1) * width + 1, row * width))
VideoFrame_copyTo(s, this, a) ==
  LET options == a[2]
      plan == FramePlan(s, this, options)
      laid == Val(plan).laid
      aim == FrameSource(s, a[1])
      s1 == SetBufferBlock(s, aim.buffer, FrameWritten(Slots(s, this), Val(plan), options, BufferBlock(s, aim.buffer), aim.offset))
      Tell(got, plane) == LET made == WebRecord(got.s, <<<<SV("offset"), Num(plane.offset)>>, <<SV("stride"), Num(plane.stride)>>>>) IN [s |-> made.s, list |-> Append(got.list, made.v)]
      told == WebFold(Tell, [s |-> s1, list |-> <<>>], laid.planes)
      array == CreateArrayFromList(told.s, told.list)
      promise == StreamNewPromise(array.s)
  IN WebPromise(IF IsAbrupt(plan) THEN plan ELSE IF NumLess(NumFromInt(aim.length), laid.size) THEN ThrowTypeError(s)
                ELSE Ok(WebAddTimer(promise.s, NumFromInt(0), [kind |-> "settle", isDone |-> TRUE, promise |-> promise.v, value |-> Val(array)]).s, promise.v))

\* Raw audio (WebCodecs, "AudioData Interface"), with slots block, at, format, rate, frames, channels, timestamp and detached. The octets of the samples start in the
\* block at a place.
SampleIsPlanar(format) == Len(format) > 3
SampleSize(format) == IF format[1] = 117 THEN 1 ELSE IF format[2] = 49 THEN 2 ELSE 4
SampleKind(format) == IF format[1] = 117 THEN "uint8" ELSE IF format[1] = 102 THEN "float32" ELSE IF format[2] = 49 THEN "int16" ELSE "int32"
\* A sample of one format in another, from numbers.
SampleTurned(n, from, to) ==
  LET size == SampleSize(from)
      other == SampleSize(to)
      Half(count) == NumMul(NumFromInt(2 ^ (4 * count - 1)), NumFromInt(2 ^ (4 * count)))
      Bias(format) == IF SampleKind(format) = "uint8" THEN NumFromInt(128) ELSE PosZero
      plain == NumSub(n, Bias(from))
      high == NumSub(Half(other), OneNum)
      fitted == WaveLimit(MathRound(NumMul(n, Half(other))), NumNeg(Half(other)), high)
      moved == IF size <= other THEN NumMul(plain, NumDiv(Half(other), Half(size))) ELSE MathFloor(NumDiv(plain, NumDiv(Half(size), Half(other))))
  IN IF SampleKind(from) = SampleKind(to) THEN n ELSE IF SampleKind(to) = "float32" THEN MathFround(NumDiv(plain, Half(size)))
     ELSE NumAdd(Bias(to), IF SampleKind(from) = "float32" THEN IF NumIsNaN(n) THEN PosZero ELSE fitted ELSE moved)
AudioData_new(s, this, a) ==
  LET init == a[1]
      format == init["format"].value
      frames == init["numberOfFrames"].value
      channels == init["numberOfChannels"].value
      size == NumMul(NumMul(frames, channels), NumFromInt(SampleSize(format)))
      source == FrameSource(s, init["data"])
  IN IF ~NumLess(PosZero, init["sampleRate"].value) \/ NumIsZero(frames) \/ NumIsZero(channels) \/ NumLess(NumFromInt(source.length), size) THEN ThrowTypeError(s) ELSE IF FrameIsBadTransfer(s, init["transfer"]) THEN WebThrow(s, "DataCloneError")
     ELSE Ok(SetSlots(FrameDetached(s, init["transfer"]), this, [block |-> BufferBlock(s, source.buffer), at |-> source.offset, format |-> format, rate |-> init["sampleRate"].value, frames |-> NumToInt(frames), channels |-> NumToInt(channels),
                                                                 timestamp |-> init["timestamp"], detached |-> FALSE]), this)
WebSlots_AudioData == {"timestamp"}
AudioData_get_format(s, this) == LET format == Slots(s, this).format IN Ok(s, IF format = Absent THEN Null ELSE Str(format))
AudioData_get_sampleRate(s, this) == Ok(s, Num(Slots(s, this).rate))
AudioData_get_numberOfFrames(s, this) == Ok(s, IntV(Slots(s, this).frames))
AudioData_get_numberOfChannels(s, this) == Ok(s, IntV(Slots(s, this).channels))
AudioData_get_duration(s, this) == LET slots == Slots(s, this) IN Ok(s, IF slots.detached THEN IntV(0) ELSE Num(MathFloor(NumMul(NumDiv(NumFromInt(slots.frames), slots.rate), NumFromInt(1000000)))))
\* What a copy of samples takes: [format, from, count, size], with the first frame, the frames and the octets that it needs.
SamplePlan(s, this, options) ==
  LET slots == Slots(s, this)
      format == IF "format" \in DOMAIN options THEN options["format"].value ELSE slots.format
      plane == options["planeIndex"].value
      from == options["frameOffset"].value
      left == NumSub(NumFromInt(slots.frames), from)
      count == IF "frameCount" \in DOMAIN options THEN options["frameCount"].value ELSE left
      frames == NumToInt(count)
  IN IF slots.detached THEN WebThrow(s, "InvalidStateError") ELSE IF ~NumLess(plane, NumFromInt(IF SampleIsPlanar(format) THEN slots.channels ELSE 1)) \/ ~NumLess(PosZero, left) \/ NumLess(left, count) THEN ThrowError(s, "RangeError")
     ELSE Ok(s, [format |-> format, from |-> NumToInt(from), count |-> frames, size |-> frames * SampleSize(format) * (IF SampleIsPlanar(format) THEN 1 ELSE slots.channels)])
AudioData_allocationSize(s, this, a) == LET plan == SamplePlan(s, this, a[1]) IN IF IsAbrupt(plan) THEN plan ELSE Ok(s, IntV(Val(plan).size))
\* The octets of some frames of audio in a format, of one channel for a planar one.
SampleOctets(slots, plan, plane) ==
  LET size == SampleSize(slots.format)
      isApart == SampleIsPlanar(slots.format)
      isOut == SampleIsPlanar(plan.format)
      At(channel, frame) == slots.at + size * (IF isApart THEN channel * slots.frames + frame ELSE frame * slots.channels + channel)
      One(channel, frame) == LET octets == BlockBytes(slots.block, At(channel, frame), size) IN IF SampleKind(slots.format) = SampleKind(plan.format) THEN octets
                             ELSE NumericToRawBytes(SampleKind(plan.format), Num(SampleTurned(RawBytesToNumeric(SampleKind(slots.format), octets, TRUE).value, slots.format, plan.format)), TRUE)
      Of(i) == IF isOut THEN One(plane, plan.from + i - 1) ELSE One((i - 1) % slots.channels, plan.from + (i - 1) \div slots.channels)
  IN IF slots.format = plan.format \/ (slots.channels = 1 /\ SampleKind(slots.format) = SampleKind(plan.format)) THEN BlockBytes(slots.block, At(plane, plan.from), plan.size)
     ELSE FoldLeftSeq([i \in 1..(plan.count * (IF isOut THEN 1 ELSE slots.channels)) |-> Of(i)] \o <<>>)
AudioData_copyTo(s, this, a) ==
  LET plan == SamplePlan(s, this, a[2])
      aim == FrameSource(s, a[1])
      octets == SampleOctets(Slots(s, this), Val(plan), NumToInt(a[2]["planeIndex"].value))
  IN IF IsAbrupt(plan) THEN plan ELSE IF aim.length < Val(plan).size THEN ThrowError(s, "RangeError") ELSE Ok(SetBufferBlock(s, aim.buffer, BlockStore(BufferBlock(s, aim.buffer), aim.offset, octets)), Undefined)
SampleMake(s, slots) == WebAlloc(s, "AudioData", slots)
AudioData_clone(s, this, a) == IF Slots(s, this).detached THEN WebThrow(s, "InvalidStateError") ELSE LET made == SampleMake(s, FramePlain(Slots(s, this))) IN Ok(made.s, made.v)
SampleClose(s, v) == SetSlots(s, v, [block |-> Absent, format |-> Absent, rate |-> PosZero, frames |-> 0, channels |-> 0, detached |-> TRUE])
AudioData_close(s, this, a) == Ok(SampleClose(s, this), Undefined)

\* Encoded chunks (WebCodecs, "Encoded Media Interfaces"), with slots type, timestamp, duration, block, at and size.
CodedSetUp(s, this, init) ==
  LET source == FrameSource(s, init["data"]) IN
  IF FrameIsBadTransfer(s, init["transfer"]) THEN WebThrow(s, "DataCloneError")
  ELSE Ok(SetSlots(FrameDetached(s, init["transfer"]), this, [type |-> init["type"], timestamp |-> init["timestamp"], duration |-> WebFieldOr(init, "duration", Null), block |-> BufferBlock(s, source.buffer), at |-> source.offset, size |-> source.length]), this)
CodedCopy(s, this, aim) ==
  LET slots == Slots(s, this) IN
  IF aim.length < slots.size THEN ThrowTypeError(s) ELSE Ok(SetBufferBlock(s, aim.buffer, BlockStore(BufferBlock(s, aim.buffer), aim.offset, BlockBytes(slots.block, slots.at, slots.size))), Undefined)
WebSlots_EncodedAudioChunk == {"type", "timestamp", "duration"}
EncodedAudioChunk_new(s, this, a) == CodedSetUp(s, this, a[1])
EncodedAudioChunk_get_byteLength(s, this) == Ok(s, IntV(Slots(s, this).size))
EncodedAudioChunk_copyTo(s, this, a) == CodedCopy(s, this, FrameSource(s, a[1]))
WebSlots_EncodedVideoChunk == {"type", "timestamp", "duration"}
EncodedVideoChunk_new(s, this, a) == CodedSetUp(s, this, a[1])
EncodedVideoChunk_get_byteLength(s, this) == Ok(s, IntV(Slots(s, this).size))
EncodedVideoChunk_copyTo(s, this, a) == CodedCopy(s, this, FrameSource(s, a[1]))

\* Frames and audio between realms (WebCodecs, "Transfer and Serialization").
FrameIfaces == {"VideoFrame", "AudioData", "EncodedVideoChunk", "EncodedAudioChunk"}
FrameIsMoved(s, v) == WebIs(s, v, "VideoFrame") \/ WebIs(s, v, "AudioData")
FrameSend(s, v) ==
  LET slots == Slots(s, v) IN IF slots.detached THEN WebThrow(s, "DataCloneError") ELSE Ok(IF slots.iface = "VideoFrame" THEN FrameClose(s, v) ELSE SampleClose(s, v), [kind |-> "raw", iface |-> slots.iface, slots |-> FramePlain(slots)])
FrameReceive(s, holder) ==
  LET copy == FrameCopied(s, holder.slots.metadata[1])
      isNoted == holder.iface = "VideoFrame" /\ (IF holder.iface = "VideoFrame" THEN holder.slots.metadata # <<>> ELSE FALSE)
  IN IF isNoted THEN FrameMake(copy.s, [holder.slots EXCEPT !.metadata = <<Val(copy)>>]) ELSE WebAlloc(s, holder.iface, holder.slots)
