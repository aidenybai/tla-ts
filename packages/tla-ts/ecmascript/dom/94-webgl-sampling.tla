\* Looking at textures from shaders (OpenGL ES 2.0 §3.7.7 and §3.7.8, OpenGL ES 3.0 §3.8.10 to §3.8.14). A look is what a texture unit has for a sampler: [dim, images,
\* base, top, min, mag, wraps, least, most, bias, compare], with base and top the levels it uses, wraps for the three axes, least and most the limits of the level of
\* detail, and compare the test of depths, or Absent. One that isn't complete has no images, and is black.
GlDims == [x \in {"2d"} |-> GLenum.TEXTURE_2D] @@ [x \in {"cube"} |-> GLenum.TEXTURE_CUBE_MAP] @@ [x \in {"3d"} |-> GLenum.TEXTURE_3D] @@ [x \in {"array"} |-> GLenum.TEXTURE_2D_ARRAY]
GlIsPower2(n) == \E k \in 0..30 : 2 ^ k = n
\* The levels from base on that a filter with levels needs, each with the size that it must have.
GlHasLevels(images, face, base, top, isDeep) ==
  LET first == images[GlLevelKey(face, base)]
      Less(n, by) == IntegerMax(1, n \div 2 ^ by)
      Is(level) ==
        LET key == GlLevelKey(face, level)
            image == images[key]
            by == level - base
        IN IF key \notin DOMAIN images THEN FALSE ELSE image.width = Less(first.width, by) /\ image.height = Less(first.height, by) /\ image.layers = (IF isDeep THEN Less(first.layers, by) ELSE first.layers) /\ image.format = first.format
  IN \A level \in base..top : Is(level)
GlWhole32 == {GLenum.R32F, GLenum.RG32F, GLenum.RGB32F, GLenum.RGBA32F}
GlLookAt(s, this, unit, dim) ==
  LET target == GlDims[dim]
      texture == GlBound(s, this, unit, target)
      slots == Slots(s, texture)
      sampler == WebFieldOr(WebFieldOr(Slots(s, this), "samplers", <<>>), unit, Null)
      isTwo == GlIsTwo(s, this)
      params == IF sampler = Null THEN slots.params ELSE Slots(s, sampler).params @@ slots.params
      Number(name) == IF isTwo THEN params[name] ELSE PosZero
      images == slots.images
      given == IF isTwo THEN params[GLenum.TEXTURE_BASE_LEVEL] ELSE 0
      base == IF slots.fixed > 0 THEN IntegerMin(given, slots.fixed - 1) ELSE given
      face == IF dim = "cube" THEN GLenum.TEXTURE_CUBE_MAP_POSITIVE_X ELSE target
      first == images[GlLevelKey(face, base)]
      form == GlFormats[first.format]
      greatest == IntegerMax(first.width, IntegerMax(first.height, IF dim = "3d" THEN first.layers ELSE 1))
      most == IF isTwo THEN params[GLenum.TEXTURE_MAX_LEVEL] ELSE 1000
      top == IF slots.fixed > 0 THEN IntegerMin(IntegerMax(base, most), slots.fixed - 1) ELSE IntegerMin(base + GlLog(greatest), most)
      min == params[GLenum.TEXTURE_MIN_FILTER]
      mag == params[GLenum.TEXTURE_MAG_FILTER]
      hasLevels == min \in GlLevelFilters
      compare == IF isTwo THEN IF params[GLenum.TEXTURE_COMPARE_MODE] # GLenum.NONE /\ form.base = "depth" THEN params[GLenum.TEXTURE_COMPARE_FUNC] ELSE Absent ELSE Absent
      isNear == mag = GLenum.NEAREST /\ min \in {GLenum.NEAREST, GLenum.NEAREST_MIPMAP_NEAREST}
      isSharp == form.kind \in {"int", "uint"} \/ first.format \in GlWhole32 \/ (form.base = "depth" /\ compare = Absent)
      wraps == <<params[GLenum.TEXTURE_WRAP_S], params[GLenum.TEXTURE_WRAP_T], IF isTwo THEN params[GLenum.TEXTURE_WRAP_R] ELSE GLenum.REPEAT>>
      isOdd == ~(GlIsPower2(first.width) /\ GlIsPower2(first.height))
      faces == IF dim = "cube" THEN GlCubeFaces ELSE {face}
      isThere == IF texture = Null THEN FALSE ELSE IF base >= GlMostLevels THEN FALSE ELSE GlLevelKey(face, base) \in DOMAIN images
      isGood ==
        /\ first.width > 0 /\ first.height > 0 /\ first.layers > 0
        /\ (dim = "cube" => GlIsCube(s, texture, base))
        /\ (~isTwo /\ isOdd => ~hasLevels /\ wraps[1] = GLenum.CLAMP_TO_EDGE /\ wraps[2] = GLenum.CLAMP_TO_EDGE)
        /\ (isTwo /\ isSharp => isNear)
        /\ (hasLevels => top >= base /\ \A one \in faces : GlHasLevels(images, one, base, top, dim = "3d"))
      look == [dim |-> dim, texture |-> texture, base |-> base, top |-> IF hasLevels THEN top ELSE base, min |-> min, mag |-> mag, wraps |-> wraps, least |-> IF isTwo THEN params[GLenum.TEXTURE_MIN_LOD] ELSE NumFromInt(-1000), most |-> IF isTwo THEN params[GLenum.TEXTURE_MAX_LOD] ELSE NumFromInt(1000), compare |-> compare]
      black == [dim |-> dim, images |-> Absent, texture |-> Null, min |-> GLenum.NEAREST, mag |-> GLenum.NEAREST, base |-> 0, top |-> 0]
  IN IF ~isThere THEN black ELSE IF ~isGood THEN black ELSE [images |-> images] @@ look
\* Whether the level of detail matters to a look.
GlHasDetail(look) == look.min # look.mag

\* One texel: an index on an axis of n texels is wrapped first.
GlWrapped(wrap, i, n) ==
  CASE wrap = GLenum.REPEAT -> i % n
    [] wrap = GLenum.MIRRORED_REPEAT -> LET at == i % (2 * n) IN IF at < n THEN at ELSE 2 * n - 1 - at
    [] OTHER -> IntegerMax(0, IntegerMin(n - 1, i))
GlFarthest == NumFromInt(16777216)
\* The whole part of a place in texels, where one that is no number or very far is 0.
GlTexelAt(x) == IF NumIsNaN(x) THEN 0 ELSE IF NumLess(GlFarthest, NumAbs(x)) THEN 0 ELSE NumToInt(MathFloor(x))
GlPasses(test, one, other) ==
  CASE test = GLenum.NEVER -> FALSE
    [] test = GLenum.LESS -> NumLess(one, other)
    [] test = GLenum.EQUAL -> NumEqual(one, other)
    [] test = GLenum.LEQUAL -> NumLess(one, other) \/ NumEqual(one, other)
    [] test = GLenum.GREATER -> NumLess(other, one)
    [] test = GLenum.NOTEQUAL -> ~NumEqual(one, other)
    [] test = GLenum.GEQUAL -> NumLess(other, one) \/ NumEqual(one, other)
    [] OTHER -> TRUE
GlTexel(look, image, x, y, z, ref) ==
  LET form == GlFormats[image.format]
      at == GlPlaceAt(image, z, x, y)
      depth == GlDepthValue(form, BlockBytes(image.plane, at, 1)[1])
      near == IF form.kind = "float" THEN ref ELSE GlClamped(ref)
  IN IF form.base # "depth" THEN GlColorAt(form, BlockBytes(image.plane, 4 * at, 4), 0) ELSE <<IF look.compare = Absent THEN depth ELSE IF GlPasses(look.compare, near, depth) THEN OneNum ELSE PosZero, PosZero, PosZero, OneNum>>

\* Cube maps (OpenGL ES 3.0 §3.8.10): the face that a direction meets, and the places on a face of a direction, from 0 to 1.
GlFaceOf(d) ==
  LET size == [i \in 1..3 |-> NumAbs(d[i])]
      axis == IF ~NumLess(size[1], size[2]) /\ ~NumLess(size[1], size[3]) THEN 1 ELSE IF ~NumLess(size[2], size[3]) THEN 2 ELSE 3
  IN GLenum.TEXTURE_CUBE_MAP_POSITIVE_X + 2 * (axis - 1) + (IF NumLess(d[axis], PosZero) THEN 1 ELSE 0)
GlOnFace(face, d) ==
  LET k == face - GLenum.TEXTURE_CUBE_MAP_POSITIVE_X
      Minus(x) == NumNeg(x)
      c == CASE k = 0 -> <<Minus(d[3]), Minus(d[2]), d[1]>> [] k = 1 -> <<d[3], Minus(d[2]), d[1]>> [] k = 2 -> <<d[1], d[3], d[2]>> [] k = 3 -> <<d[1], Minus(d[3]), d[2]>> [] k = 4 -> <<d[1], Minus(d[2]), d[3]>> [] OTHER -> <<Minus(d[1]), Minus(d[2]), d[3]>>
      Share(x) == NumMul(NumAdd(NumDiv(x, NumAbs(c[3])), OneNum), GlslHalf)
  IN <<Share(c[1]), Share(c[2])>>
\* The direction of a place on a face, from -1 to 1 on both axes.
GlDirection(face, x, y) ==
  LET k == face - GLenum.TEXTURE_CUBE_MAP_POSITIVE_X
      Minus(n) == NumNeg(n)
  IN CASE k = 0 -> <<OneNum, Minus(y), Minus(x)>> [] k = 1 -> <<Minus(OneNum), Minus(y), x>> [] k = 2 -> <<x, OneNum, y>> [] k = 3 -> <<x, Minus(OneNum), Minus(y)>> [] k = 4 -> <<x, Minus(y), OneNum>> [] OTHER -> <<Minus(x), Minus(y), Minus(OneNum)>>
\* The texel of a cube map where x or y can be one past the edge of the face, which is then the nearest one of the face next to it.
GlCubeTexel(look, level, face, x, y, ref) ==
  LET image == look.images[GlLevelKey(face, level)]
      n == image.width
      isIn(i) == i \in 0..(n - 1)
      Side(i) == IF i < 0 THEN NumFromInt(-1) ELSE IF i >= n THEN OneNum ELSE NumSub(NumDiv(NumFromInt(2 * i + 1), NumFromInt(n)), OneNum)
      near == StrToNum(N("0.99999"))
      d == GlDirection(face, Side(x), Side(y))
      axis == ((face - GLenum.TEXTURE_CUBE_MAP_POSITIVE_X) \div 2) + 1
      beyond == [d EXCEPT ![axis] = NumMul(@, near)]
      next == GlFaceOf(beyond)
      at == GlOnFace(next, beyond)
      Near(share) == IntegerMax(0, IntegerMin(n - 1, GlTexelAt(NumMul(share, NumFromInt(n)))))
  IN IF isIn(x) /\ isIn(y) THEN GlTexel(look, image, x, y, 0, ref) ELSE GlTexel(look, look.images[GlLevelKey(next, level)], Near(at[1]), Near(at[2]), 0, ref)

\* The color of a filter at a place in texels of a level: p has two or three numbers, and layer is for arrays. offset moves the texels.
GlBlend(colors, shares) == [k \in 1..4 |-> WebFold(LAMBDA sum, i : NumAdd(sum, NumMul(colors[i][k], shares[i])), PosZero, GlslSpan(1, Len(colors)))] \o <<>>
GlFiltered(look, level, face, p, layer, offset, isLinear, ref) ==
  LET image == look.images[GlLevelKey(face, level)]
      sizes == <<image.width, image.height, image.layers>>
      isCube == look.dim = "cube"
      isDeep == look.dim = "3d"
      place == [i \in DOMAIN p |-> NumMul(p[i], NumFromInt(sizes[i]))] \o <<>>
      half == [i \in DOMAIN p |-> NumSub(place[i], GlslHalf)] \o <<>>
      near == [i \in DOMAIN p |-> GlTexelAt(place[i])] \o <<>>
      low == [i \in DOMAIN p |-> GlTexelAt(half[i])] \o <<>>
      share == [i \in DOMAIN p |-> NumSub(half[i], MathFloor(half[i]))] \o <<>>
      At(i, n) == GlWrapped(look.wraps[i], n + offset[i], sizes[i])
      Read(x, y, z) ==
        IF isCube THEN GlCubeTexel(look, level, face, x, y, ref) ELSE GlTexel(look, image, At(1, x), At(2, y), IF isDeep THEN At(3, z) ELSE layer, ref)
      Edge(n) == IF isCube THEN IntegerMax(0, IntegerMin(sizes[1] - 1, n)) ELSE n
      Share(i, k) == IF k = 0 THEN NumSub(OneNum, share[i]) ELSE share[i]
      \* The corners of the square or the cube around the place, where one that no face of a cube map has is the mean of the others.
      corners == IF isDeep THEN <<<<0, 0, 0>>, <<1, 0, 0>>, <<0, 1, 0>>, <<1, 1, 0>>, <<0, 0, 1>>, <<1, 0, 1>>, <<0, 1, 1>>, <<1, 1, 1>>>> ELSE <<<<0, 0>>, <<1, 0>>, <<0, 1>>, <<1, 1>>>>
      IsLost(c) == isCube /\ low[1] + c[1] \notin 0..(sizes[1] - 1) /\ low[2] + c[2] \notin 0..(sizes[1] - 1)
      shares == [i \in DOMAIN corners |-> LET c == corners[i] flat == NumMul(Share(1, c[1]), Share(2, c[2])) IN IF isDeep THEN NumMul(flat, Share(3, c[3])) ELSE flat] \o <<>>
      lost == {i \in DOMAIN corners : IsLost(corners[i])}
      extra == IF lost = {} THEN PosZero ELSE NumDiv(shares[CHOOSE i \in lost : TRUE], NumFromInt(3))
      colors == [i \in DOMAIN corners |-> LET c == corners[i] IN IF i \in lost THEN <<PosZero, PosZero, PosZero, PosZero>> ELSE Read(low[1] + c[1], low[2] + c[2], IF isDeep THEN low[3] + c[3] ELSE 0)] \o <<>>
      mixed == IF lost = {} THEN shares ELSE [i \in DOMAIN shares |-> IF i \in lost THEN PosZero ELSE NumAdd(shares[i], extra)] \o <<>>
      isOdd == \E i \in DOMAIN p : NumIsNaN(p[i]) \/ p[i].k = "inf"
  IN IF isLinear /\ ~isOdd THEN GlBlend(colors, mixed) ELSE Read(Edge(near[1]), Edge(near[2]), IF isDeep THEN near[3] ELSE 0)
\* The color with a level of detail (§3.8.10 and §3.8.11).
GlDetailed(look, face, p, layer, offset, detail, ref) ==
  LET held == MathMin2(MathMax2(detail, look.least), look.most)
      isEarly == look.mag = GLenum.LINEAR /\ look.min \in {GLenum.NEAREST_MIPMAP_NEAREST, GLenum.NEAREST_MIPMAP_LINEAR}
      isLarge == ~NumLess(IF isEarly THEN GlslHalf ELSE PosZero, held)
      isLinear == look.min \in {GLenum.LINEAR, GLenum.LINEAR_MIPMAP_NEAREST, GLenum.LINEAR_MIPMAP_LINEAR}
      steps == look.top - look.base
      cut == MathMin2(MathMax2(held, PosZero), NumFromInt(steps))
      nearest == IntegerMin(steps, IntegerMax(0, NumToInt(MathCeil(NumAdd(cut, GlslHalf))) - 1))
      low == NumToInt(MathFloor(cut))
      share == NumSub(cut, NumFromInt(low))
      At(step, isSoft) == GlFiltered(look, look.base + step, face, p, layer, offset, isSoft, ref)
  IN CASE isLarge \/ NumIsNaN(held) -> At(0, look.mag = GLenum.LINEAR)
       [] look.min \in GlPlainFilters -> At(0, isLinear)
       [] look.min \in {GLenum.NEAREST_MIPMAP_NEAREST, GLenum.LINEAR_MIPMAP_NEAREST} -> At(nearest, isLinear)
       [] OTHER -> IF NumIsZero(share) THEN At(low, isLinear) ELSE GlBlend(<<At(low, isLinear), At(low + 1, isLinear)>>, <<NumSub(OneNum, share), share>>)

\* A function that looks at a texture, for all lanes. The arguments after the sampler and the place are, by the name of the operation, a level, two slopes, an offset
\* and a bias, in this order.
GlslLookWays ==
  [op \in {"texture", "textureOffset"} |-> [isShared |-> FALSE, way |-> "own", isMoved |-> op = "textureOffset"]] @@ [op \in {"textureProj", "textureProjOffset"} |-> [isShared |-> TRUE, way |-> "own", isMoved |-> op = "textureProjOffset"]]
  @@ [op \in {"textureLod", "textureLodOffset"} |-> [isShared |-> FALSE, way |-> "level", isMoved |-> op = "textureLodOffset"]] @@ [op \in {"textureProjLod", "textureProjLodOffset"} |-> [isShared |-> TRUE, way |-> "level", isMoved |-> op = "textureProjLodOffset"]]
  @@ [op \in {"texelFetch", "texelFetchOffset"} |-> [isShared |-> FALSE, way |-> "fetch", isMoved |-> op = "texelFetchOffset"]] @@ [op \in {"textureGrad", "textureGradOffset"} |-> [isShared |-> FALSE, way |-> "slopes", isMoved |-> op = "textureGradOffset"]]
  @@ [op \in {"textureProjGrad", "textureProjGradOffset"} |-> [isShared |-> TRUE, way |-> "slopes", isMoved |-> op = "textureProjGradOffset"]] @@ [op \in {"textureSize"} |-> [isShared |-> FALSE, way |-> "size", isMoved |-> FALSE]]
GlslLook(m, node, args) ==
  LET sampler == node.args[1].type
      dim == sampler.dim
      look == m.looks[<<NumToInt(args[1][1][1]), dim>>]
      how == GlslLookWays[node.op]
      place == args[2]
      base == GlslDepths[dim]
      last == place[Len(place)]
      whole == IF how.isShared THEN [k \in 1..(Len(place) - 1) |-> GlslOver(place[k], last)] \o <<>> ELSE place
      after == CASE how.way \in {"level", "fetch"} -> 3 [] how.way = "slopes" -> 4 [] OTHER -> 2
      moved == IF how.isMoved THEN [k \in 1..3 |-> IF k <= Len(args[after + 1]) THEN NumToInt(args[after + 1][k][1]) ELSE 0] \o <<>> ELSE <<0, 0, 0>>
      biasAt == after + (IF how.isMoved THEN 2 ELSE 1)
      bias == IF how.way = "own" /\ biasAt <= Len(args) THEN args[biasAt][1] ELSE <<PosZero>>
      axes == IF dim = "array" THEN 2 ELSE base
      hasRef == sampler.isShadow
      sides == IF dim = "3d" THEN 3 ELSE 2
      count == WebFold(LAMBDA most, lanes : WebFold(LAMBDA held, lane : IntegerMax(held, Len(lane)), most, lanes), 1, Tail(args))
      \* A level of detail from neighbors needs all the lanes.
      needsSlopes == how.way = "own" /\ m.isQuad /\ GlHasDetail(look)
      Place(i) == [k \in 1..axes |-> GlslOne(whole[k], i)] \o <<>>
      face(i) == IF dim = "cube" THEN GlFaceOf(Place(i)) ELSE GlDims[dim]
      Flat(f, d) == IF dim = "cube" THEN GlOnFace(f, d) ELSE d
      first(f) == look.images[GlLevelKey(f, look.base)]
      Scales(f) == LET image == first(f) IN <<NumFromInt(image.width), NumFromInt(image.height), NumFromInt(image.layers)>>
      Length(scales, one, other) == MathSqrt(WebFold(LAMBDA sum, k : LET step == NumMul(scales[k], NumSub(other[k], one[k])) IN NumAdd(sum, NumMul(step, step)), PosZero, GlslSpan(1, sides)))
      Detail(f, one, across, along) == LET scales == Scales(f) size == MathMax2(Length(scales, one, across), Length(scales, one, along)) IN IF NumIsZero(size) THEN NumFromInt(-1000) ELSE MathLogarithm("log2", size)
      \* The neighbors of a lane in its square.
      Across(i) == LET at == (i - 1) % 4 IN i - at + (at \div 2) * 2 + 1 - (at % 2)
      Along(i) == LET at == (i - 1) % 4 IN i - at + (1 - (at \div 2)) * 2 + (at % 2)
      Added(d, slope, i) == [k \in DOMAIN d |-> NumAdd(d[k], IF k <= Len(slope) THEN GlslOne(slope[k], i) ELSE PosZero)] \o <<>>
      LevelOf(i, f) ==
        CASE how.way = "level" -> GlslOne(args[3][1], i)
          [] how.way = "slopes" -> Detail(f, Flat(f, Place(i)), Flat(f, Added(Place(i), args[3], i)), Flat(f, Added(Place(i), args[4], i)))
          [] needsSlopes -> NumAdd(Detail(f, Flat(f, Place(i)), Flat(f, Place(Across(i))), Flat(f, Place(Along(i)))), GlslOne(bias, i))
          [] OTHER -> GlslOne(bias, i)
      LayerOf(i, f) == IF dim = "array" THEN IntegerMax(0, IntegerMin(first(f).layers - 1, GlTexelAt(NumAdd(GlslOne(whole[3], i), GlslHalf)))) ELSE 0
      Ref(i) == IF hasRef THEN GlslOne(whole[Len(whole)], i) ELSE PosZero
      Color(i) ==
        IF GlslIsAll(m.on, FALSE) THEN <<PosZero, PosZero, PosZero, PosZero>> ELSE LET f == face(i) p == Flat(f, Place(i)) IN GlDetailed(look, f, IF dim = "3d" THEN p ELSE SubSeq(p, 1, 2), LayerOf(i, f), moved, LevelOf(i, f), Ref(i))
      \* One texel by its indices, where one that isn't there is black.
      Texel(i) ==
        LET level == NumToInt(GlslOne(args[3][1], i)) + look.base
            image == look.images[GlLevelKey(GlDims[dim], level)]
            at == [k \in 1..base |-> NumToInt(GlslOne(place[k], i)) + moved[k]] \o <<>>
            isIn == level \in look.base..look.top /\ (IF level \in look.base..look.top THEN at[1] \in 0..(image.width - 1) /\ at[2] \in 0..(image.height - 1) /\ (IF base = 3 THEN at[3] \in 0..(image.layers - 1) ELSE TRUE) ELSE FALSE)
        IN IF isIn THEN GlTexel(look, image, at[1], at[2], IF base = 3 THEN at[3] ELSE 0, PosZero) ELSE <<PosZero, PosZero, PosZero, PosZero>>
      black == <<PosZero, PosZero, PosZero, OneNum>>
      isFloat == sampler.of = "float"
      size == GlslSize(node.type)
      colors == [i \in 1..count |-> IF how.way = "fetch" THEN Texel(i) ELSE Color(i)]
      SizeAt(i) ==
        LET level == NumToInt(GlslOne(place[1], i)) + look.base
            key == GlLevelKey(IF dim = "cube" THEN GLenum.TEXTURE_CUBE_MAP_POSITIVE_X ELSE GlDims[dim], level)
            image == look.images[key]
        IN IF key \notin DOMAIN look.images THEN <<0, 0, 0>> ELSE <<image.width, image.height, image.layers>>
  IN IF look.images = Absent THEN IF how.way = "size" THEN Repeat(<<PosZero>>, size) \o <<>> ELSE [k \in 1..size |-> <<IF isFloat \/ k < 4 THEN black[k] ELSE OneNum>>] \o <<>>
     ELSE IF how.way = "size" THEN [k \in 1..size |-> [i \in 1..count |-> NumFromInt(SizeAt(i)[k])]] \o <<>>
     ELSE [k \in 1..size |-> [i \in DOMAIN colors |-> IF isFloat THEN MathFround(colors[i][k]) ELSE colors[i][k]]] \o <<>>
