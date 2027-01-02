\* The pixels of a canvas's bitmap. A bitmap is a list of the operations that drew it, and a pixel's color is computed when something reads it, by the
\* drawing model (HTML §4.12.5.1.19). A pixel is <<red, green, blue, alpha>> with the color multiplied by alpha, and pixels are listed by rows.
\* An operation is one of
\*   [k "draw", shape, paint, alpha, way, clips, shadow [x, y, deviation, c] or Absent, filters, reach, isSmooth], whose reach is the box that it can change,
\*   [k "erase", shape, clips], and [k "put", box, image, from], which copies the pixels of an image from a place on to a box.
\* A paint is [k "color", c], a gradient or [k "image", image, inverse, repeats, frame, isCut], where inverse takes the bitmap to the image, repeats tells for
\* both axes whether the image repeats, frame is the part of the image that is seen, as numbers <<left, top, right, bottom>>, and isCut
\* tells that nothing is painted outside of it, as for a pattern.
\* An image is [k "ops", width, height, ops, space, isRounded, isOpaque], [k "octets", width, height, block, space], with four octets for a
\* pixel, [k "halves", ...] with a number of 16 bits for each channel, [k "video", width, height, frame],
\* a frame of raw video, [k "drawn", width, height, image, isMultiplied, space], with an image as in 94-webgl-pixels.tla, or [k "vector", width, height] or [k "frame", width, height] for one that isn't known.
CanvasNone == <<PosZero, PosZero, PosZero, PosZero>>
CanvasByte == NumFromInt(255)
CanvasScaled(p, n) == IF n = OneNum THEN p ELSE <<NumMul(p[1], n), NumMul(p[2], n), NumMul(p[3], n), NumMul(p[4], n)>>
CanvasSum(p, q) == <<NumAdd(p[1], q[1]), NumAdd(p[2], q[2]), NumAdd(p[3], q[3]), NumAdd(p[4], q[4])>>
\* A pixel that octets hold, whose channels go up to its alpha.
CanvasRounded(p) ==
  LET One(n, most) == IF n = PosZero \/ (n = OneNum /\ most = OneNum) THEN n ELSE NumDiv(MathRound(NumMul(MathMin2(most, MathMax2(PosZero, n)), CanvasByte)), CanvasByte)
  IN <<One(p[1], p[4]), One(p[2], p[4]), One(p[3], p[4]), One(p[4], OneNum)>>
CanvasMultiplied(c, alpha) == <<NumMul(c[1], alpha), NumMul(c[2], alpha), NumMul(c[3], alpha), alpha>>
CanvasStraight(p) == IF NumIsZero(p[4]) THEN <<PosZero, PosZero, PosZero>> ELSE IF p[4] = OneNum THEN <<p[1], p[2], p[3]>> ELSE <<NumDiv(p[1], p[4]), NumDiv(p[2], p[4]), NumDiv(p[3], p[4])>>
CanvasSpaced(p, from, to) == IF from = to THEN p ELSE LET color == CssConverted(CssColorOf(from, CanvasStraight(p), p[4]), to) IN CanvasMultiplied(color.c, p[4])
CanvasOctet(n) == NumToInt(MathRound(NumMul(MathMin2(OneNum, MathMax2(PosZero, n)), CanvasByte)))
CanvasOctets(p) == LET c == CanvasStraight(p) IN <<CanvasOctet(c[1]), CanvasOctet(c[2]), CanvasOctet(c[3]), CanvasOctet(p[4])>>

\* Compositing (Compositing and Blending §5 and §9) of a source on a backdrop.
CanvasBlends == {N("multiply"), N("screen"), N("overlay"), N("darken"), N("lighten"), N("color-dodge"), N("color-burn"), N("hard-light"), N("soft-light"), N("difference"), N("exclusion"), N("hue"), N("saturation"), N("color"), N("luminosity")}
\* The operators that change the backdrop where the source is clear.
CanvasWides == {N("source-in"), N("source-out"), N("destination-in"), N("destination-atop"), N("copy"), N("clear")}
CanvasWays == CanvasBlends \cup CanvasWides \cup {N("source-over"), N("source-atop"), N("destination-over"), N("destination-out"), N("xor"), N("lighter")}
CanvasMixed(way, source, back) ==
  LET left == NumSub(OneNum, source[4])
      open == NumSub(OneNum, back[4])
      Of(a, b) == CanvasSum(CanvasScaled(source, a), CanvasScaled(back, b))
      sum == CanvasSum(source, back)
      blended == CssBlended(way, CanvasStraight(back), CanvasStraight(source))
      both == NumMul(source[4], back[4])
  IN CASE way = N("source-over") -> IF source[4] = OneNum THEN source ELSE Of(OneNum, left)
       [] way = N("copy") -> source
       [] way = N("clear") -> CanvasNone
       [] way = N("source-in") -> CanvasScaled(source, back[4])
       [] way = N("source-out") -> CanvasScaled(source, open)
       [] way = N("source-atop") -> Of(back[4], left)
       [] way = N("destination-over") -> Of(open, OneNum)
       [] way = N("destination-in") -> CanvasScaled(back, source[4])
       [] way = N("destination-out") -> CanvasScaled(back, left)
       [] way = N("destination-atop") -> Of(open, source[4])
       [] way = N("xor") -> Of(open, left)
       [] way = N("lighter") -> <<MathMin2(OneNum, sum[1]), MathMin2(OneNum, sum[2]), MathMin2(OneNum, sum[3]), MathMin2(OneNum, sum[4])>>
       [] OTHER -> CanvasSum(Of(open, left), <<NumMul(both, blended[1]), NumMul(both, blended[2]), NumMul(both, blended[3]), both>>)

\* Gradients (§4.12.5.1.11): [k, stops, inverse, ...] with stops [at, c, alpha] by offset, whose colors change without being multiplied by alpha.
CanvasStopAt(stops, at) ==
  LET n == Len(stops)
      passed == SelectSeq(stops, LAMBDA stop : ~NumLess(at, stop.at))
      i == Len(passed)
      one == stops[i]
      other == stops[i + 1]
      share == NumDiv(NumSub(at, one.at), NumSub(other.at, one.at))
      Mix(a, b) == NumAdd(a, NumMul(NumSub(b, a), share))
  IN IF n = 0 THEN CanvasNone ELSE IF i = 0 THEN CanvasMultiplied(stops[1].c, stops[1].alpha) ELSE IF i = n THEN CanvasMultiplied(stops[n].c, stops[n].alpha)
     ELSE CanvasMultiplied(<<Mix(one.c[1], other.c[1]), Mix(one.c[2], other.c[2]), Mix(one.c[3], other.c[3])>>, Mix(one.alpha, other.alpha))
\* Where a point is along a gradient, or Absent where it paints nothing.
CanvasGradientAt(paint, p) ==
  LET d == PathMinus(paint.to, paint.from)
      q == PathMinus(p, paint.from)
      grow == NumSub(paint.end, paint.start)
      \* The greatest w for which the circle at w passes through the point and has a radius of at least 0.
      a == NumSub(PathDot(d, d), NumMul(grow, grow))
      b == NumAdd(PathDot(q, d), NumMul(paint.start, grow))
      c == NumSub(PathDot(q, q), NumMul(paint.start, paint.start))
      disc == NumSub(NumMul(b, b), NumMul(a, c))
      root == MathSqrt(disc)
      Fits(w) == ~NumLess(NumAdd(paint.start, NumMul(w, grow)), PosZero)
      isLine == NumLess(NumAbs(a), StrToNum(N("1e-9")))
      one == NumDiv(NumAdd(b, root), a)
      other == NumDiv(NumSub(b, root), a)
      line == NumDiv(c, NumMul(NumFromInt(2), b))
      full == NumMul(NumFromInt(2), MatrixPi)
      turn == NumDiv(NumSub(MathAtan2(q[2], q[1]), paint.start), full)
  IN CASE paint.k = "linear" -> IF d = PathOrigin THEN Absent ELSE NumDiv(PathDot(q, d), PathDot(d, d))
       [] paint.k = "conic" -> NumSub(turn, MathFloor(turn))
       [] NumIsZero(d[1]) /\ NumIsZero(d[2]) /\ NumIsZero(grow) -> Absent
       [] isLine -> IF NumIsZero(b) THEN Absent ELSE IF Fits(line) THEN line ELSE Absent
       [] NumLess(disc, PosZero) -> Absent
       [] OTHER -> LET high == MathMax2(one, other) low == MathMin2(one, other) IN IF Fits(high) THEN high ELSE IF Fits(low) THEN low ELSE Absent

\* The place in a gradient that a place outside of it shows (SVG 2 §14.2.2, "spreadMethod").
CanvasSpreadAt(spread, at) ==
  LET low == MathFloor(at)
      rest == NumSub(at, low)
      half == NumMul(low, PathHalf)
      isEven == NumEqual(MathFloor(half), half)
  IN IF at = Absent \/ spread = N("pad") THEN at ELSE IF spread = N("repeat") \/ isEven THEN rest ELSE NumSub(OneNum, rest)

\* Sampling. The whole and the fraction of a place, which is whole where it's near enough to be.
CanvasPlace(n) ==
  LET near == MathRound(n)
      low == MathFloor(n)
  IN IF NumLess(NumAbs(NumSub(n, near)), StrToNum(N("1e-6"))) THEN [i |-> CanvasWhole(near), part |-> PosZero] ELSE [i |-> CanvasWhole(low), part |-> NumSub(n, low)]
CanvasWrap(i, size) == LET rest == i % size IN IF rest < 0 THEN rest + size ELSE rest
CanvasPixels(image, box, space) ==
  LET Row(y) ==
        LET bytes == BlockBytes(image.block, 4 * ((box[2] + y - 1) * image.width + box[1]), 4 * box[3])
            One(x) ==
              LET at == 4 * x - 4
                  alpha == NumDiv(NumFromInt(bytes[at + 4]), CanvasByte)
              IN IF bytes[at + 4] = 0 THEN CanvasNone ELSE CanvasMultiplied(<<NumDiv(NumFromInt(bytes[at + 1]), CanvasByte), NumDiv(NumFromInt(bytes[at + 2]), CanvasByte), NumDiv(NumFromInt(bytes[at + 3]), CanvasByte)>>, alpha)
        IN [x \in 1..box[3] |-> CanvasSpaced(One(x), image.space, space)] \o <<>>
      drawn == CanvasRendered(image, box)
      Half(y) ==
        LET bytes == BlockBytes(image.block, 8 * ((box[2] + y - 1) * image.width + box[1]), 8 * box[3])
            Channel(x, i) == RawBytesToNumeric("float16", SubSeq(bytes, 8 * x + 2 * i - 9, 8 * x + 2 * i - 8), TRUE).value
        IN [x \in 1..box[3] |-> CanvasSpaced(CanvasMultiplied(<<Channel(x, 1), Channel(x, 2), Channel(x, 3)>>, Channel(x, 4)), image.space, space)] \o <<>>
  IN IF image.k = "octets" THEN FoldLeftSeq([y \in 1..box[4] |-> Row(y)] \o <<>>) ELSE IF image.k = "halves" THEN FoldLeftSeq([y \in 1..box[4] |-> Half(y)] \o <<>>)
     ELSE IF image.k = "video" THEN FrameShown(image, box, space) ELSE IF image.k = "drawn" THEN GlPicturePixels(image, box, space) ELSE IF image.k = "vector" THEN WebStopWhere("a canvas with a vector image") ELSE IF image.k = "frame" THEN WebStopWhere("a canvas with a frame of a video") ELSE IF image.space = space THEN drawn ELSE [i \in DOMAIN drawn |-> CanvasSpaced(drawn[i], image.space, space)] \o <<>>
\* The color of an image paint at a point of the image, from the pixels of box.
CanvasSampled(paint, texels, box, p, isSmooth) ==
  LET size == <<paint.image.width, paint.image.height>>
      frame == paint.frame
      Pick(x, axis) ==
        LET low == CanvasFloor(frame[axis])
            high == CanvasCeil(frame[axis + 2]) - 1
        IN IF paint.repeats[axis] THEN CanvasWrap(x, size[axis]) ELSE IntegerMax(IntegerMax(0, low), IntegerMin(IntegerMin(size[axis] - 1, high), x))
      At(x, y) == texels[(Pick(y, 2) - box[2]) * box[3] + Pick(x, 1) - box[1] + 1]
      Outside(axis) == ~paint.repeats[axis] /\ (NumLess(p[axis], frame[axis]) \/ ~NumLess(p[axis], frame[axis + 2]))
      x == CanvasPlace(NumSub(p[1], PathHalf))
      y == CanvasPlace(NumSub(p[2], PathHalf))
      Mix(one, other, part) == IF part = PosZero THEN one ELSE CanvasSum(CanvasScaled(one, NumSub(OneNum, part)), CanvasScaled(other, part))
  IN IF paint.isCut /\ (Outside(1) \/ Outside(2)) THEN CanvasNone
     ELSE IF ~isSmooth THEN At(CanvasCeil(p[1]) - 1, CanvasCeil(p[2]) - 1)
     ELSE Mix(Mix(At(x.i, y.i), At(x.i + 1, y.i), x.part), Mix(At(x.i, y.i + 1), At(x.i + 1, y.i + 1), x.part), y.part)
\* The part of an image that a box of the bitmap needs.
CanvasNeeded(paint, box) ==
  LET corners == CanvasCorners(NumFromInt(box[1]), NumFromInt(box[2]), NumFromInt(box[3]), NumFromInt(box[4]))
      reach == PathBoxOf([i \in 1..4 |-> PathMapped(paint.inverse, corners[i])])
      size == <<paint.image.width, paint.image.height>>
      frame == paint.frame
      Span(axis) ==
        LET from == IF paint.repeats[axis] THEN reach[axis] ELSE MathMin2(MathMax2(reach[axis], frame[axis]), NumSub(frame[axis + 2], PathHalf))
            to == IF paint.repeats[axis] THEN reach[axis + 2] ELSE MathMax2(MathMin2(reach[axis + 2], frame[axis + 2]), frame[axis])
            low == CanvasFloor(from) - 1
            high == CanvasCeil(to) + 1
        IN IF paint.repeats[axis] /\ (low < 0 \/ high > size[axis]) THEN <<0, size[axis]>> ELSE LET start == IntegerMax(0, low) IN <<start, IntegerMin(size[axis], high) - start>>
      across == Span(1)
      down == Span(2)
  IN <<across[1], down[1], across[2], down[2]>>

\* Image A of the drawing model for a box: the shape in its paint, with the global alpha.
CanvasBare(op, box, space) ==
  LET cover == CanvasCover(op.shape, box)
      paint == op.paint
      seen == CanvasNeeded(paint, box)
      texels == IF paint.k = "image" THEN CanvasPixels(paint.image, seen, space) ELSE <<>>
      Center(i) == <<NumAdd(NumFromInt(box[1] + ((i - 1) % box[3])), PathHalf), NumAdd(NumFromInt(box[2] + (i - 1) \div box[3]), PathHalf)>>
      Paint(i) ==
        IF paint.k = "color" THEN paint.c ELSE
        LET p == PathMapped(paint.inverse, Center(i))
            at == CanvasSpreadAt(paint.spread, CanvasGradientAt(paint, p))
        IN IF paint.k = "image" THEN CanvasSampled(paint, texels, seen, p, op.isSmooth) ELSE IF at = Absent THEN CanvasNone ELSE CanvasStopAt(paint.stops, at)
      Share(i) == IF cover[i] = 256 THEN op.alpha ELSE NumMul(op.alpha, NumDiv(NumFromInt(cover[i]), NumFromInt(256)))
  IN [i \in DOMAIN cover |-> IF cover[i] = 0 THEN CanvasNone ELSE CanvasScaled(Paint(i), Share(i))] \o <<>>
\* How far a blur by a standard deviation reaches, and a box with what its blur needs along both axes.
CanvasRadius(deviation) == IF NumLess(PosZero, deviation) THEN IntegerMin(300, CanvasCeil(NumMul(deviation, NumFromInt(3)))) ELSE 0
CanvasGrown(box, deviations) ==
  LET across == CanvasRadius(deviations[1])
      down == CanvasRadius(deviations[2])
  IN <<box[1] - across, box[2] - down, box[3] + 2 * across, box[4] + 2 * down>>
\* Blurs the pixels of a box that is grown for its blur.
CanvasBlurred(pixels, box, deviations) ==
  LET across == CanvasRadius(deviations[1])
      down == CanvasRadius(deviations[2])
      width == box[3] + 2 * across
      Weights(radius, deviation) ==
        LET span == NumMul(NumFromInt(2), NumMul(deviation, deviation))
            raw == [k \in 1..(2 * radius + 1) |-> LET x == NumFromInt(k - 1 - radius) IN MathExp(NumNeg(NumDiv(NumMul(x, x), span)))] \o <<>>
            total == WebFold(NumAdd, PosZero, raw)
        IN [k \in DOMAIN raw |-> NumDiv(raw[k], total)] \o <<>>
      Gathered(weights, At(_)) == WebFold(LAMBDA sum, k : LET p == At(k - 1) IN IF p = CanvasNone THEN sum ELSE CanvasSum(sum, CanvasScaled(p, weights[k])), CanvasNone, [k \in DOMAIN weights |-> k])
      wide == Weights(across, deviations[1])
      tall == Weights(down, deviations[2])
      rows == IF across = 0 THEN pixels ELSE [i \in 1..(box[3] * (box[4] + 2 * down)) |-> LET first == ((i - 1) \div box[3]) * width + ((i - 1) % box[3]) + 1 IN Gathered(wide, LAMBDA k : pixels[first + k])] \o <<>>
  IN IF down = 0 THEN rows ELSE [i \in 1..(box[3] * box[4]) |-> Gathered(tall, LAMBDA k : rows[i + k * box[3]])] \o <<>>
\* A filter is [k "blur", deviation], [k "shadow", x, y, deviation, c], [k "matrix", m], with the twenty numbers of a color matrix, or [k "graph", ...]
\* as in 93-canvas-filters.tla.
CanvasRecolored(m, p) ==
  LET c == CanvasStraight(p) \o <<p[4]>>
      Row(i) == WebFold(LAMBDA sum, k : NumAdd(sum, NumMul(m[5 * i - 5 + k], c[k])), m[5 * i], <<1, 2, 3, 4>>)
      Held(n) == MathMin2(OneNum, MathMax2(PosZero, n))
  IN CanvasMultiplied(<<Held(Row(1)), Held(Row(2)), Held(Row(3))>>, Held(Row(4)))
\* The image after the first filters.
CanvasStage(op, i, box, space) ==
  LET filter == op.filters[i]
      before == CanvasStage(op, i - 1, box, space)
      wide == CanvasGrown(box, <<filter.deviation, filter.deviation>>)
      shaded == CanvasCast(op, i - 1, box, filter, space)
  IN IF i = 0 THEN CanvasBare(op, box, space)
     ELSE CASE filter.k = "matrix" -> [k \in DOMAIN before |-> CanvasRecolored(filter.m, before[k])] \o <<>>
            [] filter.k = "blur" -> CanvasBlurred(CanvasStage(op, i - 1, wide, space), box, <<filter.deviation, filter.deviation>>)
            [] filter.k = "graph" -> CanvasGraphed(op, i, filter, box, space)
            [] OTHER -> [k \in DOMAIN before |-> CanvasMixed(N("source-over"), before[k], shaded[k])] \o <<>>
\* The shadow (§4.12.5.1.17) that the image after some filters casts on a box.
CanvasCast(op, i, box, shadow, space) ==
  LET from == <<box[1] - CanvasWhole(MathRound(shadow.x)), box[2] - CanvasWhole(MathRound(shadow.y)), box[3], box[4]>>
      wide == CanvasGrown(from, <<shadow.deviation, shadow.deviation>>)
      image == CanvasBlurred(CanvasStage(op, i, wide, space), from, <<shadow.deviation, shadow.deviation>>)
  IN [k \in DOMAIN image |-> CanvasScaled(shadow.c, image[k][4])] \o <<>>
\* What an image after its filters can reach, and its shadow.
CanvasReach(shape, filters, shadow) ==
  LET Shifted(box, by) == <<box[1] + CanvasWhole(MathRound(by.x)), box[2] + CanvasWhole(MathRound(by.y)), box[3], box[4]>>
      Join(one, other) ==
        LET left == IntegerMin(one[1], other[1])
            top == IntegerMin(one[2], other[2])
        IN <<left, top, IntegerMax(one[1] + one[3], other[1] + other[3]) - left, IntegerMax(one[2] + one[4], other[2] + other[4]) - top>>
      Cast(box, by) == Join(box, CanvasGrown(Shifted(box, by), <<by.deviation, by.deviation>>))
      Step(box, filter) == CASE filter.k = "blur" -> CanvasGrown(box, <<filter.deviation, filter.deviation>>) [] filter.k = "shadow" -> Cast(box, filter) [] filter.k = "graph" -> filter.box [] OTHER -> box
      box == WebFold(Step, shape.box, filters)
  IN IF shape.box = Absent THEN Absent ELSE IF shadow = Absent THEN box ELSE Cast(box, shadow)

\* How much of each pixel a clip leaves, of 256. One of some parts leaves what the widest of them does.
CanvasClipCover(clip, box) ==
  LET Share(parts, k) == WebFold(LAMBDA share, cover : (share * cover[k]) \div 256, 256, parts)
      covers == [i \in DOMAIN clip.any |-> [k \in DOMAIN clip.any[i] |-> CanvasClipCover(clip.any[i][k], box)] \o <<>>] \o <<>>
  IN IF "any" \notin DOMAIN clip THEN CanvasCover(clip, box) ELSE [k \in 1..(box[3] * box[4]) |-> WebFold(LAMBDA most, parts : IntegerMax(most, Share(parts, k)), 0, covers)] \o <<>>
CanvasClipped(clips, box) ==
  LET covers == [i \in DOMAIN clips |-> CanvasClipCover(clips[i], box)] \o <<>> IN
  IF clips = <<>> THEN Absent ELSE [k \in 1..(box[3] * box[4]) |-> WebFold(LAMBDA share, cover : IF cover[k] = 256 THEN share ELSE IF cover[k] = 0 THEN PosZero ELSE NumMul(share, NumDiv(NumFromInt(cover[k]), NumFromInt(256))), OneNum, covers)] \o <<>>
CanvasLaid(pixels, source, way, clip, isRounded) ==
  LET One(i) ==
        LET back == pixels[i]
            mixed == CanvasMixed(way, source[i], back)
            share == IF clip = Absent THEN OneNum ELSE clip[i]
            result == IF share = OneNum THEN mixed ELSE CanvasSum(CanvasScaled(mixed, share), CanvasScaled(back, NumSub(OneNum, share)))
        IN IF NumIsZero(share) \/ (source[i] = CanvasNone /\ way \notin CanvasWides) THEN back ELSE IF isRounded THEN CanvasRounded(result) ELSE result
  IN [i \in DOMAIN pixels |-> One(i)] \o <<>>
CanvasDrawn(pixels, op, box, space, isRounded) ==
  LET met == IF op.k = "put" THEN CanvasMeet(op.box, box) ELSE IF op.k = "erase" THEN IF op.shape.box = Absent THEN Absent ELSE CanvasMeet(op.shape.box, box) ELSE IF op.reach = Absent THEN Absent ELSE CanvasMeet(op.reach, box)
      isWide == op.k = "draw" /\ (IF op.k = "draw" THEN op.way \in CanvasWides ELSE FALSE)
      clip == CanvasClipped(op.clips, box)
      count == Len(op.filters)
      source == CanvasStage(op, count, box, space)
      shaded == IF op.shadow = Absent \/ op.way = N("copy") THEN pixels ELSE CanvasLaid(pixels, CanvasCast(op, count, box, op.shadow, space), op.way, clip, isRounded)
      cover == CanvasCover(op.shape, box)
      Erased(i) ==
        LET share == NumMul(IF clip = Absent THEN OneNum ELSE clip[i], NumDiv(NumFromInt(cover[i]), NumFromInt(256)))
            result == CanvasScaled(pixels[i], NumSub(OneNum, share))
        IN IF NumIsZero(share) THEN pixels[i] ELSE IF share = OneNum THEN CanvasNone ELSE IF isRounded THEN CanvasRounded(result) ELSE result
      given == CanvasPixels(op.image, <<met[1] - op.box[1] + op.from[1], met[2] - op.box[2] + op.from[2], met[3], met[4]>>, space)
      Copied(i) ==
        LET x == box[1] + ((i - 1) % box[3])
            y == box[2] + (i - 1) \div box[3]
            p == given[(y - met[2]) * met[3] + x - met[1] + 1]
        IN IF x \in met[1]..(met[1] + met[3] - 1) /\ y \in met[2]..(met[2] + met[4] - 1) THEN IF isRounded THEN CanvasRounded(p) ELSE p ELSE pixels[i]
  IN CASE met = Absent /\ ~isWide -> pixels
       [] op.k = "put" -> [i \in DOMAIN pixels |-> Copied(i)] \o <<>>
       [] op.k = "erase" -> [i \in DOMAIN pixels |-> Erased(i)] \o <<>>
       [] OTHER -> CanvasLaid(shaded, source, op.way, clip, isRounded)
\* The pixels of a box that an image's operations give, where an opaque image is black at first and keeps its alpha.
CanvasRendered(image, box) ==
  LET start == Repeat(IF image.isOpaque THEN <<PosZero, PosZero, PosZero, OneNum>> ELSE CanvasNone, box[3] * box[4]) \o <<>>
      Filled(pixels) == IF image.isOpaque THEN [i \in DOMAIN pixels |-> [pixels[i] EXCEPT ![4] = OneNum]] \o <<>> ELSE pixels
  IN WebFold(LAMBDA pixels, op : Filled(CanvasDrawn(pixels, op, box, image.space, image.isRounded)), start, image.ops)
\* The pixels of a box of which only a part has any.
CanvasInset(pixels, met, box) ==
  LET One(i) ==
        LET x == box[1] + ((i - 1) % box[3])
            y == box[2] + (i - 1) \div box[3]
        IN IF x \in met[1]..(met[1] + met[3] - 1) /\ y \in met[2]..(met[2] + met[4] - 1) THEN pixels[(y - met[2]) * met[3] + x - met[1] + 1] ELSE CanvasNone
  IN IF met = Absent THEN Repeat(CanvasNone, box[3] * box[4]) \o <<>> ELSE IF met = box THEN pixels ELSE [i \in 1..(box[3] * box[4]) |-> One(i)] \o <<>>
\* The same for a box that may lie partly outside an image, where every pixel is clear.
CanvasRead(image, box) == LET met == CanvasMeet(box, <<0, 0, image.width, image.height>>) IN CanvasInset(CanvasPixels(image, met, image.space), met, box)
