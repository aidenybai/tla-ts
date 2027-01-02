\* Textures, views, samplers and copies of texels (§6, §7, §11.2, §13.5 and §26.1 of https://gpuweb.github.io/gpuweb/). Besides what GpuMake gives it, a texture's slots are
\*   size, its three sides, levels, samples and usage, the Numbers that the page gave, dimension, format and viewFormats, units, and isDestroyed
\*   planes, for each aspect the bytes of each mip level, row after row and layer after layer without gaps, or Absent while the level has only zeros.
\* A format has the bytes of a texel in each aspect, and uses, what §26.1 allows with the features of this adapter: "drawn", "multi" for 4 samples, "stored" and "3d".
GpuFormats ==
  LET Color(names, bytes, uses) == [name \in names |-> [bytes |-> [color |-> bytes], uses |-> uses \cup {"3d"}]]
      Deep(name, bytes) == name :> [bytes |-> bytes, uses |-> {"drawn", "multi"}]
      most == {"drawn", "multi"}
      all == {"drawn", "multi", "stored"}
  IN Color({"r8unorm", "r8uint", "r8sint"}, 1, most) @@ Color({"r8snorm"}, 1, {})
     @@ Color({"rg8unorm", "rg8uint", "rg8sint", "r16uint", "r16sint", "r16float"}, 2, most) @@ Color({"rg8snorm"}, 2, {})
     @@ Color({"rgba8unorm", "rgba8uint", "rgba8sint", "r32float"}, 4, all) @@ Color({"r32uint", "r32sint"}, 4, {"drawn", "stored"}) @@ Color({"rgba8snorm"}, 4, {"stored"})
     @@ Color({"rgba8unorm-srgb", "bgra8unorm", "bgra8unorm-srgb", "rg16uint", "rg16sint", "rg16float", "rgb10a2uint", "rgb10a2unorm"}, 4, most)
     @@ Color({"rg11b10ufloat", "rgb9e5ufloat"}, 4, {})
     @@ Color({"rgba16uint", "rgba16sint", "rgba16float"}, 8, all) @@ Color({"rg32uint", "rg32sint", "rg32float"}, 8, {"drawn", "stored"})
     @@ Color({"rgba32uint", "rgba32sint", "rgba32float"}, 16, {"drawn", "stored"})
     @@ Deep("stencil8", [stencil |-> 1]) @@ Deep("depth16unorm", [depth |-> 2]) @@ Deep("depth24plus", [depth |-> 4])
     @@ Deep("depth24plus-stencil8", [depth |-> 4, stencil |-> 1]) @@ Deep("depth32float", [depth |-> 4])
GpuTextureUses == [COPY_SRC |-> 1, COPY_DST |-> 2, TEXTURE_BINDING |-> 4, STORAGE_BINDING |-> 8, RENDER_ATTACHMENT |-> 16, TRANSIENT_ATTACHMENT |-> 32]
\* Each BC format belongs to a feature, and so does each format that the table doesn't have.
GpuIsBlocky(units) == SubSeq(units, 1, 2) = N("bc")
GpuHasFormat(s, device, format) ==
  IF GpuIsBlocky(format.value) THEN \E i \in DOMAIN Slots(s, device).features : Slots(s, device).features[i] = N("texture-compression-bc") ELSE WebText(format.value) \in DOMAIN GpuFormats
\* A format without its suffix "-srgb". Formats that only differ in it are compatible.
GpuPlain(units) == IF Len(units) > 5 /\ SubSeq(units, Len(units) - 4, Len(units)) = N("-srgb") THEN SubSeq(units, 1, Len(units) - 5) ELSE units
GpuBytes(slots) == GpuFormats[WebText(slots.format)].bytes
GpuAspects(slots, aspect) ==
  DOMAIN GpuBytes(slots) \cap (IF aspect.value = N("all") THEN {"color", "depth", "stencil"} ELSE IF aspect.value = N("depth-only") THEN {"depth"} ELSE {"stencil"})

\* The three Numbers of a GPUExtent3D or a GPUOrigin3D, which is a list or a dictionary with these names, and their integers.
GpuSides == <<"width", "height", "depthOrArrayLayers">>
GpuAxes == <<"x", "y", "z">>
GpuIsExtent(v) == IF "items" \in DOMAIN v THEN Len(v.items) \in 1..3 ELSE TRUE
GpuIsOrigin(v) == IF "items" \in DOMAIN v THEN Len(v.items) <= 3 ELSE TRUE
GpuTriple(v, names) ==
  IF "items" \in DOMAIN v THEN [i \in 1..3 |-> IF i <= Len(v.items) THEN v.items[i].value ELSE NumFromInt(IF names = GpuSides THEN 1 ELSE 0)] \o <<>> ELSE [i \in 1..3 |-> v[names[i]].value] \o <<>>
GpuWholes(numbers) == [i \in DOMAIN numbers |-> GpuWhole(numbers[i])] \o <<>>

GpuIsTexture(size, levels, samples, usage, dimension, format, viewFormats) ==
  LET uses == GpuFormats[WebText(format)].uses
      isFlat == dimension = N("2d")
      isDeep == dimension = N("3d")
      most == IF isFlat THEN IntegerMax(size[1], size[2]) ELSE IntegerMax(size[1], IntegerMax(size[2], size[3]))
  IN /\ usage \in 1..63 /\ samples \in {1, 4}
     /\ \A i \in 1..3 : size[i] > 0
     /\ CASE isFlat -> size[1] <= GpuLimits.maxTextureDimension2D /\ size[2] <= GpuLimits.maxTextureDimension2D /\ size[3] <= GpuLimits.maxTextureArrayLayers
          [] isDeep -> most <= GpuLimits.maxTextureDimension3D /\ samples = 1 /\ "3d" \in uses
          [] OTHER -> size[1] <= GpuLimits.maxTextureDimension1D /\ size[2] = 1 /\ size[3] = 1 /\ samples = 1 /\ "3d" \in uses
     /\ samples = 4 => levels = 1 /\ size[3] = 1 /\ ~GpuHas(usage, GpuTextureUses.STORAGE_BINDING) /\ GpuHas(usage, GpuTextureUses.RENDER_ATTACHMENT) /\ "multi" \in uses
     /\ levels = 1 \/ (levels \in 2..14 /\ (isFlat \/ isDeep) /\ most \div 2 ^ (levels - 1) > 0)
     /\ GpuHas(usage, GpuTextureUses.RENDER_ATTACHMENT) => "drawn" \in uses /\ (isFlat \/ isDeep)
     /\ GpuHas(usage, GpuTextureUses.STORAGE_BINDING) => "stored" \in uses
     /\ GpuHas(usage, GpuTextureUses.TRANSIENT_ATTACHMENT) => usage = GpuTextureUses.TRANSIENT_ATTACHMENT + GpuTextureUses.RENDER_ATTACHMENT /\ viewFormats = <<>> /\ isFlat /\ levels = 1 /\ size[3] = 1
     /\ \A i \in DOMAIN viewFormats : GpuPlain(viewFormats[i]) = GpuPlain(format)
GPUDevice_createTexture(s, this, a) ==
  LET format == a[1]["format"]
      size == GpuTriple(a[1]["size"], GpuSides)
      levels == GpuWhole(a[1]["mipLevelCount"].value)
      viewFormats == [i \in DOMAIN a[1]["viewFormats"] |-> a[1]["viewFormats"][i].value] \o <<>>
      isFit == GpuIsTexture(GpuWholes(size), levels, GpuWhole(a[1]["sampleCount"].value), GpuWhole(a[1]["usage"].value), a[1]["dimension"].value, format.value, viewFormats)
      made == GpuMake(s, this, "GPUTexture", a[1], isFit, N("The size, the format or the usage of a texture isn't allowed"),
                      [size |-> size, levels |-> a[1]["mipLevelCount"].value, samples |-> a[1]["sampleCount"].value, usage |-> a[1]["usage"].value, dimension |-> a[1]["dimension"].value, format |-> format.value,
                       viewFormats |-> viewFormats, isDestroyed |-> FALSE, planes |-> IF isFit THEN [aspect \in DOMAIN GpuFormats[WebText(format.value)].bytes |-> [level \in 1..levels |-> Absent] \o <<>>] ELSE <<>>])
  IN CASE ~GpuIsExtent(a[1]["size"]) \/ ~GpuHasFormat(s, this, format) \/ (\E i \in DOMAIN a[1]["viewFormats"] : ~GpuHasFormat(s, this, a[1]["viewFormats"][i])) -> ThrowTypeError(s)
       [] GpuIsBlocky(format.value) -> WebStopWhere("a WebGPU texture with a compressed format")
       [] OTHER -> Ok(made.s, made.v)
GPUTexture_get_width(s, this) == Ok(s, Num(Slots(s, this).size[1]))
GPUTexture_get_height(s, this) == Ok(s, Num(Slots(s, this).size[2]))
GPUTexture_get_depthOrArrayLayers(s, this) == Ok(s, Num(Slots(s, this).size[3]))
GPUTexture_get_mipLevelCount(s, this) == Ok(s, Num(Slots(s, this).levels))
GPUTexture_get_sampleCount(s, this) == Ok(s, Num(Slots(s, this).samples))
GPUTexture_get_dimension(s, this) == Ok(s, Str(Slots(s, this).dimension))
GPUTexture_get_format(s, this) == Ok(s, Str(Slots(s, this).format))
GPUTexture_get_usage(s, this) == Ok(s, Num(Slots(s, this).usage))
GPUTexture_get_textureBindingViewDimension(s, this) == Ok(s, Undefined)
GPUTexture_destroy(s, this, a) == Ok(SetSlots(s, this, [isDestroyed |-> TRUE, planes |-> <<>>]), Undefined)

\* A view of a part of a texture (§6.2.1). What the page leaves out comes from the texture.
GPUTexture_createView(s, this, a) ==
  LET slots == Slots(s, this)
      given == a[1]
      Given(name, other) == IF name \in DOMAIN given THEN GpuWhole(given[name].value) ELSE other
      aspects == GpuAspects(slots, given["aspect"])
      \* The format of the one aspect that the page asks for (§26.1.2).
      own == IF given["aspect"].value = N("all") \/ aspects = {} THEN slots.format ELSE IF aspects = {"stencil"} THEN N("stencil8") ELSE IF slots.format = N("depth24plus-stencil8") THEN N("depth24plus") ELSE slots.format
      format == IF "format" \in DOMAIN given THEN given["format"].value ELSE own
      layers == IF slots.dimension = N("2d") THEN GpuWhole(slots.size[3]) ELSE 1
      dimension == IF "dimension" \in DOMAIN given THEN given["dimension"].value ELSE IF slots.dimension = N("2d") /\ layers > 1 THEN N("2d-array") ELSE slots.dimension
      level == GpuWhole(given["baseMipLevel"].value)
      levels == Given("mipLevelCount", GpuWhole(slots.levels) - level)
      layer == GpuWhole(given["baseArrayLayer"].value)
      count == Given("arrayLayerCount", IF dimension = N("cube") THEN 6 ELSE IF dimension \in {N("2d-array"), N("cube-array")} THEN layers - layer ELSE 1)
      whole == GpuWhole(slots.usage)
      usage == IF GpuWhole(given["usage"].value) = 0 THEN whole ELSE GpuWhole(given["usage"].value)
      uses == GpuFormats[WebText(format)].uses
      swizzle == given["swizzle"].value
      isCube == dimension \in {N("cube"), N("cube-array")}
      isFit == /\ GpuIsUsable(s, this, slots.device) /\ aspects # {}
               /\ IF given["aspect"].value = N("all") THEN format = slots.format \/ format \in Range(slots.viewFormats) ELSE format = own
               /\ swizzle = N("rgba")
               /\ usage < 64 /\ \A flag \in Range(GpuTextureUses) : GpuHas(usage, flag) => GpuHas(whole, flag)
               /\ GpuHas(whole, GpuTextureUses.TRANSIENT_ATTACHMENT) => usage = whole
               /\ GpuHas(usage, GpuTextureUses.RENDER_ATTACHMENT) => "drawn" \in uses
               /\ GpuHas(usage, GpuTextureUses.STORAGE_BINDING) => "stored" \in uses
               /\ levels > 0 /\ level + levels <= GpuWhole(slots.levels) /\ count > 0 /\ layer + count <= layers
               /\ GpuWhole(slots.samples) > 1 => dimension = N("2d")
               /\ slots.dimension = (IF dimension \in {N("1d"), N("3d")} THEN dimension ELSE N("2d"))
               /\ dimension \in {N("1d"), N("2d"), N("3d")} => count = 1
               /\ isCube => slots.size[1] = slots.size[2] /\ (IF dimension = N("cube") THEN count = 6 ELSE count % 6 = 0)
      made == GpuMake(s, slots.device, "GPUTextureView", given, isFit, N("The texture has no such view"), <<>>)
  IN IF Len(swizzle) # 4 \/ ~(Range(swizzle) \subseteq Range(N("rgba01"))) THEN ThrowTypeError(s)
     ELSE IF "format" \in DOMAIN given /\ (IF "format" \in DOMAIN given THEN ~GpuHasFormat(s, slots.device, given["format"]) ELSE FALSE) THEN ThrowTypeError(s)
     ELSE Ok(made.s, made.v)
GPUDevice_createSampler(s, this, a) ==
  LET least == a[1]["lodMinClamp"].value
      ratio == GpuWhole(a[1]["maxAnisotropy"].value)
      isFit == /\ ~NumLess(least, NumFromInt(0)) /\ ~NumLess(a[1]["lodMaxClamp"].value, least) /\ ratio > 0
               /\ ratio > 1 => \A name \in {"magFilter", "minFilter", "mipmapFilter"} : a[1][name].value = N("linear")
      made == GpuMake(s, this, "GPUSampler", a[1], isFit, N("The levels or the filters of a sampler aren't allowed"), <<>>)
  IN Ok(made.s, made.v)

\* Copies (§11.2). A place is [texture, aspect, level, at], where at is the corner, and a layout is [offset, row, image], the bytes of a row and the rows of an image.
GpuLevelSize(slots, level) ==
  LET size == GpuWholes(slots.size)
      Cut(i) == IntegerMax(1, size[i] \div 2 ^ level)
  IN <<Cut(1), Cut(2), IF slots.dimension = N("3d") THEN Cut(3) ELSE size[3]>>
\* A copy of a texture with depth, stencil or several samples takes whole images. The text also asks for all layers, but the browsers and the official tests copy single ones.
GpuIsPlace(s, device, info, size, use) ==
  LET slots == Slots(s, info["texture"])
      level == GpuWhole(info["mipLevel"].value)
      at == GpuWholes(GpuTriple(info["origin"], GpuAxes))
      side == GpuLevelSize(slots, level)
  IN /\ GpuIsUsable(s, info["texture"], device) /\ GpuHas(GpuWhole(slots.usage), use)
     /\ level < GpuWhole(slots.levels)
     /\ GpuAspects(slots, info["aspect"]) # {}
     /\ \A i \in 1..3 : at[i] + size[i] <= side[i]
     /\ GpuWhole(slots.samples) > 1 \/ "color" \notin DOMAIN GpuBytes(slots) => size[1] = side[1] /\ size[2] = side[2]
\* A copy between bytes and a texture takes one aspect. The depth of a format that hides its bits can't be copied, and depth32float can only be read (§26.1.2).
GpuIsCopied(slots, aspect, use) ==
  CASE aspect # "depth" -> TRUE
    [] slots.format = N("depth16unorm") -> TRUE
    [] OTHER -> slots.format = N("depth32float") /\ use = GpuTextureUses.COPY_SRC
GpuIsLinear(layout, size, bytes, most) ==
  LET hasRow == "bytesPerRow" \in DOMAIN layout
      hasImage == "rowsPerImage" \in DOMAIN layout
      row == IF hasRow THEN layout["bytesPerRow"].value ELSE NumFromInt(0)
      image == IF hasImage THEN layout["rowsPerImage"].value ELSE NumFromInt(0)
      last == NumFromInt(size[1] * bytes)
      images == IF size[3] = 0 THEN NumFromInt(0) ELSE NumMul(NumMul(row, image), NumFromInt(size[3] - 1))
      rows == IF size[3] = 0 \/ size[2] = 0 THEN NumFromInt(0) ELSE NumAdd(NumMul(row, NumFromInt(size[2] - 1)), last)
  IN /\ size[2] > 1 => hasRow
     /\ size[3] > 1 => hasRow /\ hasImage
     /\ hasRow => ~NumLess(row, last)
     /\ hasImage => ~NumLess(image, NumFromInt(size[2]))
     /\ ~NumLess(NumFromInt(most), NumAdd(layout["offset"].value, NumAdd(images, rows)))
GpuIsTexels(s, device, info, layout, most, size, use) ==
  LET slots == Slots(s, info["texture"])
      aspects == GpuAspects(slots, info["aspect"])
      aspect == CHOOSE one \in aspects : TRUE
  IN /\ GpuIsPlace(s, device, info, size, use) /\ GpuWhole(slots.samples) = 1
     /\ Cardinality(aspects) = 1 /\ GpuIsCopied(slots, aspect, use)
     /\ GpuIsLinear(layout, size, GpuBytes(slots)[aspect], most)
\* Between a buffer and a texture, a row takes a multiple of 256 bytes, and the texels begin where one of them, or a word for depth and stencil, can begin.
GpuIsAligned(s, info, layout) ==
  LET bytes == GpuBytes(Slots(s, info["texture"])) IN
  /\ "bytesPerRow" \in DOMAIN layout => GpuWhole(NumRem(layout["bytesPerRow"].value, NumFromInt(256))) = 0
  /\ GpuWhole(layout["offset"].value) % (IF "color" \in DOMAIN bytes THEN bytes["color"] ELSE 4) = 0
GpuPlaceOf(s, info) ==
  [texture |-> info["texture"], aspects |-> GpuAspects(Slots(s, info["texture"]), info["aspect"]), level |-> GpuWhole(info["mipLevel"].value), at |-> GpuWholes(GpuTriple(info["origin"], GpuAxes))]
GpuLayoutOf(layout) ==
  [offset |-> GpuWhole(layout["offset"].value), row |-> IF "bytesPerRow" \in DOMAIN layout THEN GpuWhole(layout["bytesPerRow"].value) ELSE 0,
   image |-> IF "rowsPerImage" \in DOMAIN layout THEN GpuWhole(layout["rowsPerImage"].value) ELSE 0]
GpuLayoutAt(layout, row, image) == layout.offset + image * layout.image * layout.row + row * layout.row

GpuPlane(s, place, aspect) ==
  LET slots == Slots(s, place.texture)
      side == GpuLevelSize(slots, place.level)
      bytes == GpuBytes(slots)[aspect]
      size == NumMul(NumFromInt(side[1] * side[2]), NumFromInt(side[3] * bytes))
  IN CASE slots.planes[aspect][place.level + 1] # Absent -> slots.planes[aspect][place.level + 1]
       [] GpuWhole(size) = GpuMost -> WebStopWhere("a WebGPU texture with a level of more than 1 GiB")
       [] OTHER -> ZeroBlock(NumToInt(size))
GpuPlaneAt(s, place, aspect, row, image) ==
  LET slots == Slots(s, place.texture)
      side == GpuLevelSize(slots, place.level)
  IN (((place.at[3] + image) * side[2] + place.at[2] + row) * side[1] + place.at[1]) * GpuBytes(slots)[aspect]
GpuPutPlane(s, place, aspect, block) == SetSlots(s, place.texture, [planes |-> [Slots(s, place.texture).planes EXCEPT ![aspect][place.level + 1] = block]])
\* A block with the rows of a copy, where To and From give the byte of a row of an image on each side.
GpuRows(target, source, size, bytes, To(_, _), From(_, _)) ==
  LET Put(block, k) == BlockCopy(block, To((k - 1) % size[2], (k - 1) \div size[2]), source, From((k - 1) % size[2], (k - 1) \div size[2]), size[1] * bytes)
  IN IF size[1] = 0 THEN target ELSE WebFold(Put, target, [k \in 1..size[2] * size[3] |-> k] \o <<>>)
GpuUpload(s, place, size, layout, source) ==
  LET aspect == CHOOSE one \in place.aspects : TRUE
      To(row, image) == GpuPlaneAt(s, place, aspect, row, image)
      From(row, image) == GpuLayoutAt(layout, row, image)
  IN GpuPutPlane(s, place, aspect, GpuRows(GpuPlane(s, place, aspect), source, size, GpuBytes(Slots(s, place.texture))[aspect], To, From))
GpuDownload(s, place, size, layout, buffer) ==
  LET aspect == CHOOSE one \in place.aspects : TRUE
      To(row, image) == GpuLayoutAt(layout, row, image)
      From(row, image) == GpuPlaneAt(s, place, aspect, row, image)
  IN SetSlots(s, buffer, [block |-> GpuRows(Slots(s, buffer).block, GpuPlane(s, place, aspect), size, GpuBytes(Slots(s, place.texture))[aspect], To, From)])
GpuTransfer(s, target, source, size) ==
  LET Put(held, aspect) ==
        LET To(row, image) == GpuPlaneAt(s, target, aspect, row, image)
            From(row, image) == GpuPlaneAt(s, source, aspect, row, image)
        IN GpuPutPlane(held, target, aspect, GpuRows(GpuPlane(s, target, aspect), GpuPlane(s, source, aspect), size, GpuBytes(Slots(s, source.texture))[aspect], To, From))
  IN WebFold(Put, s, SelectSeq(<<"color", "depth", "stencil">>, LAMBDA aspect : aspect \in source.aspects))

GPUCommandEncoder_copyBufferToTexture(s, this, a) ==
  LET size == GpuWholes(GpuTriple(a[3], GpuSides))
      device == Slots(s, this).device
      buffer == a[1]["buffer"]
      isFit == /\ GpuIsUsable(s, buffer, device) /\ GpuBufferHas(s, buffer, GpuUses.COPY_SRC) /\ GpuIsAligned(s, a[2], a[1])
               /\ GpuIsTexels(s, device, a[2], a[1], GpuSizeOf(s, buffer), size, GpuTextureUses.COPY_DST)
  IN IF ~GpuIsOrigin(a[2]["origin"]) \/ ~GpuIsExtent(a[3]) THEN ThrowTypeError(s)
     ELSE GpuEncode(s, this, isFit, [kind |-> "upload", buffers |-> <<buffer>>, textures |-> <<a[2]["texture"]>>, place |-> GpuPlaceOf(s, a[2]), layout |-> GpuLayoutOf(a[1]), size |-> size])
GPUCommandEncoder_copyTextureToBuffer(s, this, a) ==
  LET size == GpuWholes(GpuTriple(a[3], GpuSides))
      device == Slots(s, this).device
      buffer == a[2]["buffer"]
      isFit == /\ GpuIsUsable(s, buffer, device) /\ GpuBufferHas(s, buffer, GpuUses.COPY_DST) /\ GpuIsAligned(s, a[1], a[2])
               /\ GpuIsTexels(s, device, a[1], a[2], GpuSizeOf(s, buffer), size, GpuTextureUses.COPY_SRC)
  IN IF ~GpuIsOrigin(a[1]["origin"]) \/ ~GpuIsExtent(a[3]) THEN ThrowTypeError(s)
     ELSE GpuEncode(s, this, isFit, [kind |-> "download", buffers |-> <<buffer>>, textures |-> <<a[1]["texture"]>>, place |-> GpuPlaceOf(s, a[1]), layout |-> GpuLayoutOf(a[2]), size |-> size])
GPUCommandEncoder_copyTextureToTexture(s, this, a) ==
  LET size == GpuWholes(GpuTriple(a[3], GpuSides))
      device == Slots(s, this).device
      from == Slots(s, a[1]["texture"])
      to == Slots(s, a[2]["texture"])
      source == GpuPlaceOf(s, a[1])
      target == GpuPlaceOf(s, a[2])
      isApart == source.at[3] + size[3] <= target.at[3] \/ target.at[3] + size[3] <= source.at[3]
      isFit == /\ GpuIsPlace(s, device, a[1], size, GpuTextureUses.COPY_SRC) /\ GpuIsPlace(s, device, a[2], size, GpuTextureUses.COPY_DST)
               /\ from.samples = to.samples /\ GpuPlain(from.format) = GpuPlain(to.format)
               /\ source.aspects = DOMAIN GpuBytes(from) /\ target.aspects = DOMAIN GpuBytes(to)
               /\ source.texture # target.texture \/ source.level # target.level \/ (from.dimension = N("2d") /\ isApart)
  IN IF ~GpuIsOrigin(a[1]["origin"]) \/ ~GpuIsOrigin(a[2]["origin"]) \/ ~GpuIsExtent(a[3]) THEN ThrowTypeError(s)
     ELSE GpuEncode(s, this, isFit, [kind |-> "transfer", buffers |-> <<>>, textures |-> <<source.texture, target.texture>>, source |-> source, target |-> target, size |-> size])
GPUQueue_writeTexture(s, this, a) ==
  LET size == GpuWholes(GpuTriple(a[4], GpuSides))
      device == Slots(s, this).device
      data == GlSourceOf(s, a[2])
      layout == GpuLayoutOf(a[3])
      isFit == ~Slots(s, a[1]["texture"]).isDestroyed /\ GpuIsTexels(s, device, a[1], a[3], data.length, size, GpuTextureUses.COPY_DST)
  IN CASE ~GpuIsOrigin(a[1]["origin"]) \/ ~GpuIsExtent(a[4]) -> ThrowTypeError(s)
       [] ~isFit -> Ok(GpuInvalid(s, device, N("The texture, the layout of the data or the size isn't fit for a copy")), Undefined)
       [] OTHER -> Ok(GpuUpload(s, GpuPlaceOf(s, a[1]), size, [layout EXCEPT !.offset = @ + data.offset], BufferBlock(s, data.buffer)), Undefined)
