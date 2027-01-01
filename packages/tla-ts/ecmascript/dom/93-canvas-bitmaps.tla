\* Images on canvases. What a script draws from (HTML §4.12.5.1.14, "check the usability of the image argument") is [image, sides, isClean], whose sides are the size
\* in pixels of CSS, or Absent for an image that isn't usable yet.
CanvasUsable(given, v, room) ==
  LET slots == Slots(given, v)
      s == IF slots.iface = "CSSImageValue" THEN ImagePut(given, v, [current |-> PaintPicture(given, slots.value)]) ELSE given
      Whole(image, isClean) == [image |-> image, sides |-> <<NumFromInt(image.width), NumFromInt(image.height)>>, isClean |-> isClean]
      own == CanvasOf(s, v)
      request == ImageOf(s, v).current
      natural == ImageNatural(s, v)
      size == IF request.data.isVector THEN CanvasSize(request, room) ELSE Absent
      picture == PictureDecode(request.data.bytes)
      s1 == ImagePut(s, v, [current |-> [request EXCEPT !.data = [picture |-> picture] @@ @]])
      kept == WebFieldOr(request.data, "picture", Absent)
      media == MediaOf(s, v)
  IN CASE slots.iface = "VideoFrame" -> IF slots.detached THEN WebThrow(s, "InvalidStateError") ELSE Ok(s, Whole(FrameImage(slots), TRUE))
       [] slots.iface = "ImageBitmap" -> IF slots.image = Absent THEN WebThrow(s, "InvalidStateError") ELSE Ok(s, Whole(slots.image, slots.isClean))
       [] slots.iface \in {"HTMLCanvasElement", "OffscreenCanvas"} -> IF own.image.width = 0 \/ own.image.height = 0 \/ CanvasIsGone(s, v) THEN WebThrow(s, "InvalidStateError") ELSE Ok(s, Whole(own.image, own.isClean))
       [] slots.iface = "HTMLVideoElement" ->
            Ok(s, IF media.ready < 2 THEN Absent ELSE IF media.isStream THEN Whole(CapturePicture(s, v), TRUE) ELSE Whole([k |-> "frame", width |-> media.file.width, height |-> media.file.height, space |-> N("srgb")], media.file.isShared))
       [] slots.iface \notin {"HTMLImageElement", "SVGImageElement", "CSSImageValue"} -> Ok(s, Absent)
       [] request.state = "broken" -> WebThrow(s, "InvalidStateError")
       [] request.data = Absent \/ request.state = "partial" -> Ok(s, Absent)
       [] NumIsZero(natural.width) \/ NumIsZero(natural.height) -> Ok(s, Absent)
       [] request.data.isVector -> Ok(s, IF size = Absent THEN Absent ELSE [image |-> [CanvasVector(s, v, request, size) EXCEPT !.isStretched = FALSE], sides |-> size, isClean |-> request.data.isShared])
       [] kept # Absent -> Ok(s, [image |-> kept, sides |-> <<natural.width, natural.height>>, isClean |-> request.data.isShared])
       [] picture = Absent -> WebThrow(s, "InvalidStateError")
       [] OTHER -> Ok(s1, [image |-> picture, sides |-> <<natural.width, natural.height>>, isClean |-> request.data.isShared])
\* Draws a part of an image, given in pixels of CSS, to a box.
CanvasDrawImage_drawImage(s, this, a) ==
  LET output == CanvasOf(s, Slots(s, this).canvas).image
      found == CanvasUsable(s, a[1], <<NumFromInt(output.width), NumFromInt(output.height)>>)
      asked == Val(found)
      n == Len(a)
      Side(i) == a[i].value
      from == IF n = 9 THEN <<Side(2), Side(3), Side(4), Side(5)>> ELSE <<PosZero, PosZero, asked.sides[1], asked.sides[2]>>
      to == IF n = 9 THEN <<Side(6), Side(7), Side(8), Side(9)>> ELSE IF n = 5 THEN <<Side(2), Side(3), Side(4), Side(5)>> ELSE <<Side(2), Side(3), asked.sides[1], asked.sides[2]>>
      Straight(box) == <<MathMin2(box[1], NumAdd(box[1], box[3])), MathMin2(box[2], NumAdd(box[2], box[4])), NumAbs(box[3]), NumAbs(box[4])>>
      given == Straight(from)
      aim == Straight(to)
      left == MathMax2(PosZero, given[1])
      top == MathMax2(PosZero, given[2])
      right == MathMin2(asked.sides[1], NumAdd(given[1], given[3]))
      bottom == MathMin2(asked.sides[2], NumAdd(given[2], given[4]))
      scale == <<NumDiv(aim[3], given[3]), NumDiv(aim[4], given[4])>>
      Placed(p) == <<NumAdd(aim[1], NumMul(NumSub(p[1], given[1]), scale[1])), NumAdd(aim[2], NumMul(NumSub(p[2], given[2]), scale[2]))>>
      start == Placed(<<left, top>>)
      end == Placed(<<right, bottom>>)
      pen == CanvasPen(s, this)
      m == pen.matrix.m
      source == CanvasSolid(s, asked, <<NumMul(scale[1], MathHypot(<<m[1], m[2]>>)), NumMul(scale[2], MathHypot(<<m[5], m[6]>>))>>, CanvasOf(s, Slots(s, this).canvas).image.space)
      dense == <<NumDiv(NumFromInt(source.image.width), source.sides[1]), NumDiv(NumFromInt(source.image.height), source.sides[2])>>
      step == <<NumDiv(scale[1], dense[1]), NumDiv(scale[2], dense[2])>>
      matrix == MatrixTimes(pen.matrix, MatrixOf2D(<<step[1], PosZero, PosZero, step[2], NumSub(aim[1], NumMul(given[1], scale[1])), NumSub(aim[2], NumMul(given[2], scale[2]))>>))
      paint == [k |-> "image", image |-> source.image, inverse |-> MatrixInverse(matrix), repeats |-> <<FALSE, FALSE>>, isCut |-> FALSE,
                frame |-> <<NumMul(left, dense[1]), NumMul(top, dense[2]), NumMul(right, dense[1]), NumMul(bottom, dense[2])>>]
      s1 == IF asked.isClean THEN found.s ELSE CanvasPutOn(found.s, Slots(s, this).canvas, [isClean |-> FALSE])
      isNone == \E size \in {given[3], given[4], aim[3], aim[4]} : NumIsZero(size)
  IN IF ~CanvasAreFinite(SubSeq(a, 2, n)) THEN Ok(s, Undefined) ELSE IF IsAbrupt(found) THEN found ELSE IF asked = Absent THEN Ok(found.s, Undefined)
     ELSE IF isNone \/ CanvasIsFlat(pen.matrix) \/ ~NumLess(left, right) \/ ~NumLess(top, bottom) THEN Ok(s1, Undefined)
     ELSE CanvasDraw(s1, this, CanvasBoxShape(pen.matrix, start[1], start[2], NumSub(end[1], start[1]), NumSub(end[2], start[2])), paint)

\* ImageData (§8.11.1), with slots width, height, data, format and space.
CanvasIsHalf(format) == format = N("rgba-float16")
ImageDataOf(s, this, width, height, format, space, data) ==
  LET size == IF CanvasIsHalf(format) THEN 8 ELSE 4
      buffer == StreamBuffer(s, IF data = Absent THEN ZeroBlock(size * width * height) ELSE data)
      view == StreamView(buffer.s, IF CanvasIsHalf(format) THEN "Float16Array" ELSE "Uint8ClampedArray", buffer.v, 0, size * width * height, size \div 4)
  IN IF NumLess(NumFromInt(67108864), NumMul(NumFromInt(size), NumMul(NumFromInt(width), NumFromInt(height)))) THEN ThrowError(s, "RangeError")
     ELSE Ok(SetSlots(view.s, this, [width |-> width, height |-> height, data |-> view.v, format |-> format, space |-> space]), this)
CanvasNewData(s, width, height, settings, space, data) ==
  LET made == WebAlloc(s, "ImageData", <<>>) IN ImageDataOf(made.s, made.v, width, height, settings["pixelFormat"].value, IF "colorSpace" \in DOMAIN settings THEN settings["colorSpace"].value ELSE space, data)
ImageData_new(s, this, a) ==
  LET isSized == a[1].type = "number"
      settings == a[IF isSized THEN 3 ELSE 4]
      space == IF "colorSpace" \in DOMAIN settings THEN settings["colorSpace"].value ELSE N("srgb")
      Side(v) == CanvasWhole(v.value)
      format == settings["pixelFormat"].value
      slots == Slots(s, a[1])
      count == IF CanvasIsHalf(format) THEN 8 ELSE 4
      length == TypedArrayByteLength(s, a[1])
      width == Side(a[2])
      height == IF width = 0 THEN 0 ELSE (length \div count) \div width
      isKind == slots.name = (IF CanvasIsHalf(format) THEN "Float16Array" ELSE "Uint8ClampedArray")
  IN IF isSized THEN IF NumIsZero(a[1].value) \/ NumIsZero(a[2].value) THEN WebThrow(s, "IndexSizeError") ELSE ImageDataOf(s, this, Side(a[1]), Side(a[2]), format, space, Absent)
     ELSE IF ~isKind \/ length = 0 \/ length % count # 0 THEN WebThrow(s, "InvalidStateError")
     ELSE IF width = 0 THEN WebThrow(s, "IndexSizeError") ELSE IF (length \div count) % width # 0 \/ (IF a[3] = Absent THEN FALSE ELSE Side(a[3]) # height) THEN WebThrow(s, "IndexSizeError")
     ELSE Ok(SetSlots(s, this, [width |-> width, height |-> height, data |-> a[1], format |-> format, space |-> space]), this)
ImageData_get_width(s, this) == Ok(s, IntV(Slots(s, this).width))
ImageData_get_height(s, this) == Ok(s, IntV(Slots(s, this).height))
WebSlots_ImageData == {"data"}
ImageData_get_pixelFormat(s, this) == Ok(s, Str(Slots(s, this).format))
ImageData_get_colorSpace(s, this) == Ok(s, Str(Slots(s, this).space))
\* The image that an ImageData holds now.
CanvasDataImage(s, data) ==
  LET slots == Slots(s, data)
      view == StreamViewOf(s, slots.data)
      size == (IF CanvasIsHalf(slots.format) THEN 8 ELSE 4) * slots.width * slots.height
      block == BufferBlock(s, view.buffer)
  IN [k |-> IF CanvasIsHalf(slots.format) THEN "halves" ELSE "octets", width |-> slots.width, height |-> slots.height, space |-> slots.space,
      block |-> IF view.offset = 0 /\ block.size = size THEN block ELSE BlockStore(ZeroBlock(size), 0, BlockBytes(block, view.offset, size))]
\* The octets of some pixels in a format.
CanvasBytes(pixels, format) ==
  LET Half(n) == NumericToRawBytes("float16", Num(n), TRUE)
      One(p) == LET c == CanvasStraight(p) IN IF CanvasIsHalf(format) THEN Half(c[1]) \o Half(c[2]) \o Half(c[3]) \o Half(p[4]) ELSE CanvasOctets(p)
  IN FoldLeftSeq([i \in DOMAIN pixels |-> One(pixels[i])] \o <<>>)
CanvasImageData_createImageData(s, this, a) ==
  LET isSized == a[1].type = "number"
      slots == Slots(s, a[1])
      own == CanvasOf(s, Slots(s, this).canvas).image
      Side(v) == IntegerMax(CanvasWhole(v.value), 0 - CanvasWhole(v.value))
  IN IF ~isSized THEN CanvasNewData(s, slots.width, slots.height, [pixelFormat |-> Str(slots.format), colorSpace |-> Str(slots.space)], slots.space, Absent)
     ELSE IF NumIsZero(a[1].value) \/ NumIsZero(a[2].value) THEN WebThrow(s, "IndexSizeError") ELSE CanvasNewData(s, Side(a[1]), Side(a[2]), a[3], own.space, Absent)
CanvasImageData_getImageData(s, this, a) ==
  LET own == CanvasOf(s, Slots(s, this).canvas)
      Side(i) == CanvasWhole(a[i].value)
      width == IntegerMax(Side(3), 0 - Side(3))
      height == IntegerMax(Side(4), 0 - Side(4))
      box == <<IF Side(3) < 0 THEN Side(1) + Side(3) ELSE Side(1), IF Side(4) < 0 THEN Side(2) + Side(4) ELSE Side(2), width, height>>
      settings == a[5]
      space == IF "colorSpace" \in DOMAIN settings THEN settings["colorSpace"].value ELSE own.image.space
      pixels == CanvasRead(own.image, box)
      moved == IF space = own.image.space THEN pixels ELSE [i \in DOMAIN pixels |-> CanvasSpaced(pixels[i], own.image.space, space)] \o <<>>
      size == (IF CanvasIsHalf(settings["pixelFormat"].value) THEN 8 ELSE 4) * width * height
  IN IF width = 0 \/ height = 0 THEN WebThrow(s, "IndexSizeError") ELSE IF ~own.isClean THEN WebThrow(s, "SecurityError")
     ELSE IF NumLess(NumFromInt(16777216), NumMul(NumFromInt(width), NumFromInt(height))) THEN ThrowError(s, "RangeError")
     ELSE CanvasNewData(s, width, height, settings, space, BlockStore(ZeroBlock(size), 0, CanvasBytes(moved, settings["pixelFormat"].value)))
CanvasImageData_putImageData(s, this, a) ==
  LET slots == Slots(s, a[1])
      image == CanvasDataImage(s, a[1])
      Side(i) == CanvasWhole(a[i].value)
      dirty == IF Len(a) > 3 THEN <<Side(4), Side(5), Side(6), Side(7)>> ELSE <<0, 0, slots.width, slots.height>>
      Straight(at, size) == IF size < 0 THEN <<at + size, 0 - size>> ELSE <<at, size>>
      across == Straight(dirty[1], dirty[3])
      down == Straight(dirty[2], dirty[4])
      met == CanvasMeet(<<across[1], down[1], across[2], down[2]>>, <<0, 0, slots.width, slots.height>>)
      isGone == IsDetachedBuffer(s, O(s, slots.data).slots.buffer)
  IN IF isGone THEN WebThrow(s, "InvalidStateError") ELSE IF met = Absent THEN Ok(s, Undefined)
     ELSE CanvasPush(s, this, [k |-> "put", clips |-> <<>>, image |-> image, from |-> <<met[1], met[2]>>, box |-> <<Side(2) + met[1], Side(3) + met[2], met[3], met[4]>>])

\* Files of a canvas (§4.12.5.4 and §4.12.5.6). This host writes only PNG, which it takes for any other type.
CanvasFile(image) ==
  LET pixels == CanvasRead(image, <<0, 0, image.width, image.height>>)
      isDeep == IF image.k = "ops" THEN ~image.isRounded ELSE image.k = "halves"
      Word(n) == LET word == NumToInt(MathRound(NumMul(MathMin2(OneNum, MathMax2(PosZero, n)), NumFromInt(65535)))) IN <<word \div 256, word % 256>>
      Words(p) == LET c == CanvasStraight(p) IN Word(c[1]) \o Word(c[2]) \o Word(c[3]) \o Word(p[4])
  IN PngEncode([width |-> image.width, height |-> image.height, space |-> image.space, bits |-> IF isDeep THEN 16 ELSE 8,
                octets |-> IF isDeep THEN FoldLeftSeq([i \in DOMAIN pixels |-> Words(pixels[i])] \o <<>>) ELSE CanvasBytes(pixels, N("rgba-unorm8"))])
CanvasUrl(s, canvas) ==
  LET image == CanvasOf(s, canvas).image
  IN IF image.width = 0 \/ image.height = 0 THEN N("data:,") ELSE N("data:image/png;base64,") \o EncodeBase64(CanvasFile(image), 1, Base64Digits, FALSE)
HTMLCanvasElement_toDataURL(s, this, a) == IF ~CanvasOf(s, this).isClean THEN WebThrow(s, "SecurityError") ELSE Ok(s, Str(CanvasUrl(s, this)))
CanvasTask(s, task) == WebAddTimer(s, NumFromInt(0), [kind |-> "canvas"] @@ task).s
HTMLCanvasElement_toBlob(s, this, a) ==
  LET own == CanvasOf(s, this)
      isNone == own.image.width = 0 \/ own.image.height = 0
  IN IF ~own.isClean THEN WebThrow(s, "SecurityError") ELSE Ok(CanvasTask(s, [step |-> "file", callback |-> a[1], image |-> IF isNone THEN Absent ELSE own.image]), Undefined)
CanvasRunTask(s, task) ==
  LET made == IF WebFieldOr(task, "image", Absent) = Absent THEN [s |-> s, v |-> Null] ELSE BlobMake(s, CanvasFile(task.image), N("image/png"))
      r == WebLeaveScript(Call(WebEnterCallback(made.s, task.callback, N("BlobCallback")), task.callback, Undefined, <<made.v>>))
  IN CASE task.step = "file" -> IF r.c.type = "throw" THEN WebReportFor(r.s, task.callback, r.c.value) ELSE r.s
       [] task.step = "blob" -> StreamResolve(made.s, task.promise, made.v)
       [] task.step \in {"lost", "restored", "ready"} -> GlRunTask(s, task)
       [] OTHER -> CanvasBitmapOf(s, task)

\* Offscreen canvases (§4.12.5.3), with slots sides and canvas, and for one that a canvas element shows, shower.
HTMLCanvasElement_transferControlToOffscreen(s, this, a) ==
  LET sides == CanvasSides(s, this)
      made == WebAlloc(s, "OffscreenCanvas", [sides |-> sides, shower |-> this, heir |-> CanvasHeir(s, this)])
  IN IF CanvasOf(s, this).mode # "none" THEN WebThrow(s, "InvalidStateError") ELSE Ok(CanvasPutOn(made.s, this, [mode |-> "placeholder", source |-> made.v]), made.v)
CanvasExtent(n) == IF NumLess(NumFromInt(2147483647), n) THEN 2147483647 ELSE NumToInt(n)
OffscreenCanvas_new(s, this, a) == Ok(SetSlots(s, this, [sides |-> <<CanvasExtent(a[1].value), CanvasExtent(a[2].value)>>, heir |-> CanvasHeir(s, Null)]), this)
OffscreenCanvas_get_width(s, this) == Ok(s, IntV(CanvasSides(s, this)[1]))
OffscreenCanvas_get_height(s, this) == Ok(s, IntV(CanvasSides(s, this)[2]))
CanvasSetSides(s, this, sides) ==
  LET s1 == SetSlots(s, this, [sides |-> sides]) IN Ok(IF WebSlotOr(s, this, "canvas", Absent) = Absent THEN s1 ELSE IF GlIsMode(CanvasOf(s, this).mode) THEN GlResized(s1, this) ELSE CanvasReset(s1, this), Undefined)
OffscreenCanvas_set_width(s, this, v) == CanvasSetSides(s, this, <<CanvasExtent(v.value), CanvasSides(s, this)[2]>>)
OffscreenCanvas_set_height(s, this, v) == CanvasSetSides(s, this, <<CanvasSides(s, this)[1], CanvasExtent(v.value)>>)
OffscreenCanvas_getContext(s, this, a) == IF CanvasIsGone(s, this) THEN WebThrow(s, "InvalidStateError") ELSE CanvasGetContext(s, this, a[1].value, a[2], "OffscreenCanvasRenderingContext2D")
CanvasNewBitmap(s, image, isClean) == WebAlloc(s, "ImageBitmap", [image |-> image, isClean |-> isClean, detached |-> FALSE])
OffscreenCanvas_transferToImageBitmap(s, this, a) ==
  LET own == CanvasOf(s, this)
      made == CanvasNewBitmap(s, own.image, own.isClean)
  IN IF CanvasIsGone(s, this) \/ own.mode = "none" THEN WebThrow(s, "InvalidStateError") ELSE IF GlIsMode(own.mode) THEN Ok(GlResized(made.s, this), made.v)
     ELSE Ok(CanvasPutOn(made.s, this, [image |-> [own.image EXCEPT !.ops = <<>>], isClean |-> TRUE]), made.v)
OffscreenCanvas_convertToBlob(s, this, a) ==
  LET own == CanvasOf(s, this)
      promise == StreamNewPromise(s)
  IN WebPromise(IF CanvasIsGone(s, this) THEN WebThrow(s, "InvalidStateError") ELSE IF ~own.isClean THEN WebThrow(s, "SecurityError")
                ELSE IF own.image.width = 0 \/ own.image.height = 0 THEN WebThrow(s, "IndexSizeError") ELSE Ok(CanvasTask(promise.s, [step |-> "blob", promise |-> promise.v, image |-> own.image]), promise.v))

\* Image bitmaps (§8.11.2), with slots image, isClean and detached. A closed one's image is Absent.
ImageBitmap_get_width(s, this) == LET image == Slots(s, this).image IN Ok(s, IntV(IF image = Absent THEN 0 ELSE image.width))
ImageBitmap_get_height(s, this) == LET image == Slots(s, this).image IN Ok(s, IntV(IF image = Absent THEN 0 ELSE image.height))
ImageBitmap_close(s, this, a) == Ok(SetSlots(s, this, [image |-> Absent, detached |-> TRUE]), Undefined)
ImageBitmapRenderingContext_get_canvas(s, this) == Ok(s, Slots(s, this).canvas)
ImageBitmapRenderingContext_transferFromImageBitmap(s, this, a) ==
  LET canvas == Slots(s, this).canvas
      sides == CanvasSides(s, canvas)
      given == Slots(s, a[1])
      image == IF Slots(s, this).isOpaque THEN CanvasBacked(given.image) ELSE given.image
      blank == CanvasImage(sides[1], sides[2], [CanvasPlain EXCEPT !.isOpaque = Slots(s, this).isOpaque])
  IN IF a[1] = Null THEN Ok(CanvasPutOn(s, canvas, [image |-> blank, isClean |-> TRUE]), Undefined) ELSE IF given.detached THEN WebThrow(s, "InvalidStateError")
     ELSE Ok(SetSlots(CanvasPutOn(s, canvas, [image |-> image, isClean |-> given.isClean]), a[1], [image |-> Absent, detached |-> TRUE]), Undefined)
\* An image over black.
CanvasBacked(image) == CanvasCut(image, <<0, 0, image.width, image.height>>, image.width, image.height, FALSE, TRUE, TRUE)
\* A part of an image, scaled to a size and turned upside down where that's asked.
CanvasCut(image, box, width, height, isFlipped, isSmooth, isOpaque) ==
  LET scale == <<NumDiv(NumFromInt(width), NumFromInt(box[3])), NumDiv(NumFromInt(height), NumFromInt(box[4]))>>
      matrix == IF isFlipped THEN MatrixOf2D(<<scale[1], PosZero, PosZero, NumNeg(scale[2]), NumNeg(NumMul(NumFromInt(box[1]), scale[1])), NumMul(NumFromInt(box[2] + box[4]), scale[2])>>)
                ELSE MatrixOf2D(<<scale[1], PosZero, PosZero, scale[2], NumNeg(NumMul(NumFromInt(box[1]), scale[1])), NumNeg(NumMul(NumFromInt(box[2]), scale[2]))>>)
      paint == [k |-> "image", image |-> image, inverse |-> MatrixInverse(matrix), repeats |-> <<FALSE, FALSE>>, isCut |-> FALSE, frame |-> <<PosZero, PosZero, NumFromInt(image.width), NumFromInt(image.height)>>]
      shape == CanvasBoxShape(matrix, PosZero, PosZero, NumFromInt(image.width), NumFromInt(image.height))
      settings == [space |-> image.space, isRounded |-> IF image.k = "ops" THEN image.isRounded ELSE image.k = "octets", isOpaque |-> isOpaque]
  IN [CanvasImage(width, height, settings) EXCEPT !.ops = <<[k |-> "draw", shape |-> shape, paint |-> paint, alpha |-> OneNum, way |-> N("source-over"), clips |-> <<>>, shadow |-> Absent, filters |-> <<>>, reach |-> shape.box, isSmooth |-> isSmooth]>>]
\* Crops an image to the source rectangle with formatting. box is Absent for all of it.
CanvasFormatted(image, given, options) ==
  LET box == IF given = Absent THEN <<0, 0, image.width, image.height>> ELSE given
      Asked(name) == IF name \in DOMAIN options THEN CanvasWhole(options[name].value) ELSE 0
      wide == Asked("resizeWidth")
      high == Asked("resizeHeight")
      Share(side, asked, other) == CanvasCeil(NumDiv(NumMul(NumFromInt(box[side]), NumFromInt(asked)), NumFromInt(box[other])))
      width == IF wide # 0 THEN wide ELSE IF high # 0 THEN Share(3, high, 4) ELSE box[3]
      height == IF high # 0 THEN high ELSE IF wide # 0 THEN Share(4, wide, 3) ELSE box[4]
      isFlipped == options["imageOrientation"].value = N("flipY")
  IN IF box = <<0, 0, width, height>> /\ width = image.width /\ height = image.height /\ ~isFlipped THEN image ELSE CanvasCut(image, box, width, height, isFlipped, options["resizeQuality"].value # N("pixelated"), FALSE)
\* Whether a bitmap has more pixels than this host has room for.
CanvasIsHuge(image) == NumLess(NumFromInt(268435456), NumMul(NumFromInt(image.width), NumFromInt(image.height)))
WindowOrWorkerGlobalScope_createImageBitmap(s, this, a) ==
  LET isCropped == Len(a) > 2
      Side(i) == CanvasWhole(a[i].value)
      options == a[Len(a)]
      width == IntegerMax(Side(4), 0 - Side(4))
      height == IntegerMax(Side(5), 0 - Side(5))
      box == IF ~isCropped THEN Absent ELSE <<IF Side(4) < 0 THEN Side(2) + Side(4) ELSE Side(2), IF Side(5) < 0 THEN Side(3) + Side(5) ELSE Side(3), width, height>>
      isEmpty == isCropped /\ (IF isCropped THEN width = 0 \/ height = 0 ELSE FALSE)
      IsZero(name) == IF name \in DOMAIN options THEN NumIsZero(options[name].value) ELSE FALSE
      iface == Slots(s, a[1]).iface
      isFile == iface \in {"Blob", "File"}
      isData == iface = "ImageData"
      isGone == IF isData THEN IsDetachedBuffer(s, O(s, Slots(s, a[1]).data).slots.buffer) ELSE FALSE
      Asked(name) == name \in DOMAIN options
      found == CanvasUsable(s, a[1], IF Asked("resizeWidth") /\ Asked("resizeHeight") THEN <<options["resizeWidth"].value, options["resizeHeight"].value>> ELSE Absent)
      usable == Val(found)
      source == IF isData THEN [image |-> CanvasDataImage(s, a[1]), isClean |-> TRUE] ELSE IF usable = Absent THEN Absent ELSE CanvasSolid(s, usable, <<OneNum, OneNum>>, N("srgb"))
      formatted == CanvasFormatted(source.image, box, options)
      promise == StreamNewPromise(IF isData \/ isFile THEN s ELSE found.s)
      Task(fields) == Ok(CanvasTask(promise.s, fields @@ [step |-> "bitmap", promise |-> promise.v, box |-> box, options |-> options, image |-> Absent, bytes |-> <<>>, mime |-> <<>>, isClean |-> TRUE]), promise.v)
  IN WebPromise(IF isEmpty THEN ThrowError(s, "RangeError") ELSE IF IsZero("resizeWidth") \/ IsZero("resizeHeight") \/ isGone THEN WebThrow(s, "InvalidStateError")
                ELSE IF isFile THEN Task([bytes |-> Slots(s, a[1]).bytes, mime |-> Slots(s, a[1]).mime]) ELSE IF ~isData /\ IsAbrupt(found) THEN found ELSE IF source = Absent THEN WebThrow(s, "InvalidStateError")
                ELSE IF CanvasIsHuge(formatted) THEN WebThrow(s, "InvalidStateError") ELSE Task([image |-> formatted, isClean |-> source.isClean]))
CanvasBitmapOf(s, task) ==
  LET sized == ImageDecode(s, task.bytes, <<<<N("content-type"), task.mime>>>>)
      picture == PictureDecode(task.bytes)
      error == WebException(s, "InvalidStateError", N("The file isn't an image"))
      image == IF task.image # Absent THEN task.image ELSE CanvasFormatted(picture, task.box, task.options)
      bitmap == CanvasNewBitmap(s, image, task.isClean)
      made == [bitmap EXCEPT !.s = SetSlots(@, bitmap.v, [isStraight |-> task.options["premultiplyAlpha"].value = N("none")])]
  IN IF task.image = Absent /\ (IF sized = Absent THEN TRUE ELSE sized.width = Absent \/ sized.height = Absent \/ picture = Absent \/ CanvasIsHuge(image)) THEN StreamReject(error.s, task.promise, error.v) ELSE StreamResolve(made.s, task.promise, made.v)

\* Bitmaps and offscreen canvases between realms (§4.12.5.3 and §8.11.2).
CanvasIsMoved(s, v) == WebIs(s, v, "ImageBitmap") \/ WebIs(s, v, "OffscreenCanvas")
CanvasIsSendable(slots) == slots.isClean /\ ~slots.detached
CanvasSend(s, v) ==
  LET slots == Slots(s, v)
      own == CanvasOf(s, v)
      gone == SetSlots(s, v, [detached |-> TRUE])
  IN IF slots.iface = "ImageBitmap" THEN IF slots.isClean THEN Ok(SetSlots(gone, v, [image |-> Absent]), [kind |-> "bitmap", image |-> slots.image]) ELSE WebThrow(s, "DataCloneError")
     ELSE IF own.mode # "none" THEN WebThrow(s, "InvalidStateError") ELSE Ok(CanvasSetSides(gone, v, <<0, 0>>).s, [kind |-> "offscreen", sides |-> slots.sides, heir |-> CanvasHeir(s, v), shower |-> WebSlotOr(s, v, "shower", Null)])
CanvasReceive(s, holder) ==
  LET made == WebAlloc(s, "OffscreenCanvas", [sides |-> holder.sides, shower |-> holder.shower, heir |-> holder.heir]) IN
  IF holder.kind = "bitmap" THEN CanvasNewBitmap(s, holder.image, TRUE) ELSE IF holder.shower = Null THEN made ELSE [made EXCEPT !.s = CanvasPutOn(@, holder.shower, [mode |-> "placeholder", source |-> made.v])]
