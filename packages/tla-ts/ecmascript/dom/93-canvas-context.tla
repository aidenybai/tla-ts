\* Canvases (HTML §4.12.5). A canvas's slot canvas is [mode, context, image, isClean, source], whose mode is none, 2d, bitmaprenderer or placeholder, and image
\* what its bitmap holds. A context has slots canvas, settings, pen, stack and pieces: the drawing state, the saved ones and the current path.
CanvasImage(width, height, settings) ==
  [k |-> "ops", width |-> width, height |-> height, ops |-> <<>>, space |-> settings.space, isRounded |-> settings.isRounded, isOpaque |-> settings.isOpaque]
CanvasPlain == [space |-> N("srgb"), isRounded |-> TRUE, isOpaque |-> FALSE]
CanvasSide(s, element, name, default) == LET n == WebParseInteger(WebAttrOr(s, element, name, <<>>)) IN IF n = Absent THEN default ELSE IF NumLess(n, PosZero) \/ NumLess(NumFromInt(2147483647), n) THEN default ELSE NumToInt(n)
CanvasSides(s, canvas) == IF WebIs(s, canvas, "HTMLCanvasElement") THEN <<CanvasSide(s, canvas, N("width"), 300), CanvasSide(s, canvas, N("height"), 150)>> ELSE Slots(s, canvas).sides
CanvasStart(s, canvas) == LET sides == CanvasSides(s, canvas) IN [mode |-> "none", context |-> Null, image |-> CanvasImage(sides[1], sides[2], CanvasPlain), isClean |-> TRUE, source |-> Null]
CanvasOf(s, canvas) ==
  LET own == WebSlotOr(s, canvas, "canvas", Absent) IN
  IF own = Absent THEN CanvasStart(s, canvas) ELSE IF own.mode # "placeholder" THEN own ELSE LET from == CanvasOf(s, own.source) IN [own EXCEPT !.image = from.image, !.isClean = from.isClean]
\* A canvas notes when it was last drawn to.
CanvasPutOn(s, canvas, fields) ==
  LET isDrawn == "image" \in DOMAIN fields /\ "mode" \notin DOMAIN fields
      s1 == SetSlots(s, canvas, [canvas |-> fields @@ CanvasOf(s, canvas)])
  IN IF isDrawn THEN CaptureDrawn(SetSlots(s, canvas, [canvas |-> [drawn |-> WebState(s).time] @@ fields @@ CanvasOf(s, canvas)]), canvas) ELSE s1
CanvasIsGone(s, canvas) == WebSlotOr(s, canvas, "detached", FALSE)

\* The drawing state (§4.12.5.1.1), with a style as [k "color", color] or [k "object", v].
CanvasBlack == CssColorOf(N("rgb"), <<PosZero, PosZero, PosZero>>, OneNum)
CanvasPenStart ==
  [matrix |-> MatrixIdentity, clips |-> <<>>, stroke |-> [k |-> "color", color |-> CanvasBlack], fill |-> [k |-> "color", color |-> CanvasBlack], alpha |-> OneNum, way |-> N("source-over"),
   width |-> OneNum, cap |-> N("butt"), join |-> N("miter"), miter |-> NumFromInt(10), dashes |-> <<>>, offset |-> PosZero,
   shadowX |-> PosZero, shadowY |-> PosZero, shadowBlur |-> PosZero, shadowColor |-> [CanvasBlack EXCEPT !.alpha = PosZero], filter |-> [text |-> N("none"), list |-> <<>>], isSmooth |-> TRUE, quality |-> N("low"),
   font |-> CanvasFontStart, align |-> N("start"), baseline |-> N("alphabetic"), direction |-> N("inherit"), letter |-> [n |-> PosZero, unit |-> N("px")], word |-> [n |-> PosZero, unit |-> N("px")],
   kerning |-> N("auto"), stretch |-> N("normal"), caps |-> N("normal"), rendering |-> N("auto"), lang |-> N("inherit")]
CanvasFresh == [pen |-> CanvasPenStart, stack |-> <<>>, pieces |-> <<>>]
CanvasPen(s, this) == Slots(s, this).pen
CanvasShow(s, this, field) == Ok(s, Str(CanvasPen(s, this)[field]))
CanvasKeep(s, this, field, value) == Ok(SetSlots(s, this, [pen |-> [CanvasPen(s, this) EXCEPT ![field] = value]]), Undefined)
CanvasKeepIf(s, this, isGood, field, value) == IF isGood THEN CanvasKeep(s, this, field, value) ELSE Ok(s, Undefined)
CanvasAreFinite(list) == \A i \in DOMAIN list : NumIsFinite(list[i].value)
\* Empties the bitmap at its size and puts the context in its first state.
CanvasReset(s, canvas) ==
  LET own == CanvasOf(s, canvas)
      sides == CanvasSides(s, canvas)
      image == [k |-> "ops", ops |-> <<>>, width |-> sides[1], height |-> sides[2]] @@ own.image
      s1 == CanvasPutOn(s, canvas, [image |-> image, isClean |-> TRUE])
  IN IF own.mode = "2d" THEN SetSlots(s1, own.context, CanvasFresh) ELSE s1
CanvasAttrChanged(s, element) ==
  LET mode == CanvasOf(s, element).mode IN
  IF WebSlotOr(s, element, "canvas", Absent) = Absent THEN s ELSE IF GlIsMode(mode) THEN GlResized(s, element) ELSE IF mode \in {"2d", "bitmaprenderer"} THEN CanvasReset(s, element) ELSE s
HTMLCanvasElement_get_width(s, this) == Ok(s, IntV(CanvasSides(s, this)[1]))
HTMLCanvasElement_get_height(s, this) == Ok(s, IntV(CanvasSides(s, this)[2]))
CanvasSetSide(s, this, name, v, default) ==
  IF CanvasOf(s, this).mode = "placeholder" THEN WebThrow(s, "InvalidStateError") ELSE WebSetText(s, this, name, NumToString(IF NumLess(NumFromInt(2147483647), v.value) THEN NumFromInt(default) ELSE v.value))
HTMLCanvasElement_set_width(s, this, v) == CanvasSetSide(s, this, N("width"), v, 300)
HTMLCanvasElement_set_height(s, this, v) == CanvasSetSide(s, this, N("height"), v, 150)

\* Contexts (§4.12.5.1). This host has no graphics processor, so it has no WebGPU. A context of WebGL has the older name experimental-webgl
\* too, as in every browser.
CanvasGetContext(s, canvas, kind, options, iface) ==
  LET name == CASE kind = N("2d") -> "CanvasRenderingContext2DSettings" [] kind = N("bitmaprenderer") -> "ImageBitmapRenderingContextSettings" [] OTHER -> "WebGLContextAttributes"
      given == WebConvert(s, IF IsObject(options) THEN options ELSE Null, [k |-> "dictionary", name |-> name])
      dict == Val(given)
      \* The options' getters can have given the canvas a context.
      own == CanvasOf(given.s, canvas)
      isAlpha == dict["alpha"] = True
      settings == [space |-> dict["colorSpace"].value, isRounded |-> dict["colorType"].value = N("unorm8"), isOpaque |-> ~isAlpha]
      sides == CanvasSides(given.s, canvas)
      made == IF kind = N("2d") THEN WebAlloc(given.s, iface, [canvas |-> canvas, settings |-> dict] @@ CanvasFresh) ELSE WebAlloc(given.s, "ImageBitmapRenderingContext", [canvas |-> canvas, isOpaque |-> ~isAlpha])
      image == CanvasImage(sides[1], sides[2], IF kind = N("2d") THEN settings ELSE [CanvasPlain EXCEPT !.isOpaque = ~isAlpha])
      mode == CASE kind = N("2d") -> "2d" [] kind = N("bitmaprenderer") -> "bitmaprenderer" [] kind = N("webgl2") -> "webgl2" [] OTHER -> "webgl"
  IN IF kind \notin {N("2d"), N("bitmaprenderer"), N("webgl"), N("experimental-webgl"), N("webgl2")} THEN IF CanvasIsGone(s, canvas) THEN WebThrow(s, "InvalidStateError") ELSE Ok(s, Null) ELSE IF IsAbrupt(given) THEN given
     ELSE IF own.mode = "placeholder" \/ CanvasIsGone(given.s, canvas) THEN WebThrow(given.s, "InvalidStateError") ELSE IF own.mode = mode THEN Ok(given.s, own.context) ELSE IF own.mode # "none" THEN Ok(given.s, Null)
     ELSE IF GlIsMode(mode) THEN GlGetContext(given.s, canvas, mode, dict) ELSE Ok(CanvasPutOn(made.s, canvas, [mode |-> mode, context |-> made.v, image |-> image]), made.v)
HTMLCanvasElement_getContext(s, this, a) == CanvasGetContext(s, this, a[1].value, a[2], "CanvasRenderingContext2D")
CanvasSettings_getContextAttributes(s, this, a) ==
  LET settings == Slots(s, this).settings
      mapping == WebRecord(s, <<<<SV("mode"), WebFieldOr(settings["toneMapping"], "mode", SV("standard"))>>>>)
      made == WebRecord(mapping.s, <<<<SV("alpha"), settings["alpha"]>>, <<SV("colorSpace"), settings["colorSpace"]>>, <<SV("colorType"), settings["colorType"]>>, <<SV("desynchronized"), settings["desynchronized"]>>,
                                     <<SV("toneMapping"), mapping.v>>, <<SV("willReadFrequently"), settings["willReadFrequently"]>>>>)
  IN Ok(made.s, made.v)
CanvasRenderingContext2D_get_canvas(s, this) == Ok(s, Slots(s, this).canvas)
OffscreenCanvasRenderingContext2D_get_canvas(s, this) == Ok(s, Slots(s, this).canvas)
CanvasState_save(s, this, a) == LET slots == Slots(s, this) IN Ok(SetSlots(s, this, [stack |-> Append(slots.stack, slots.pen)]), Undefined)
CanvasState_restore(s, this, a) ==
  LET stack == Slots(s, this).stack
      n == Len(stack)
  IN Ok(IF n = 0 THEN s ELSE SetSlots(s, this, [pen |-> stack[n], stack |-> SubSeq(stack, 1, n - 1)]), Undefined)
CanvasState_reset(s, this, a) == Ok(CanvasReset(s, Slots(s, this).canvas), Undefined)
CanvasState_isContextLost(s, this, a) == Ok(s, False)

\* Transformations (§4.12.5.1.8).
CanvasTurnBy(s, this, matrix) == CanvasKeep(s, this, "matrix", MatrixTimes(CanvasPen(s, this).matrix, matrix))
CanvasTransform_scale(s, this, a) == IF CanvasAreFinite(a) THEN CanvasTurnBy(s, this, MatrixScale(a[1].value, a[2].value, OneNum)) ELSE Ok(s, Undefined)
CanvasTransform_rotate(s, this, a) ==
  LET cosine == MathCos(a[1].value)
      sine == MathSin(a[1].value)
  IN IF CanvasAreFinite(a) THEN CanvasTurnBy(s, this, MatrixOf2D(<<cosine, sine, NumNeg(sine), cosine, PosZero, PosZero>>)) ELSE Ok(s, Undefined)
CanvasTransform_translate(s, this, a) == IF CanvasAreFinite(a) THEN CanvasTurnBy(s, this, MatrixMove(a[1].value, a[2].value, PosZero)) ELSE Ok(s, Undefined)
CanvasSix(a) == MatrixOf2D([i \in 1..6 |-> a[i].value])
CanvasTransform_transform(s, this, a) == IF CanvasAreFinite(a) THEN CanvasTurnBy(s, this, CanvasSix(a)) ELSE Ok(s, Undefined)
CanvasTransform_getTransform(s, this, a) == GeometryMake(s, "DOMMatrix", CanvasPen(s, this).matrix)
CanvasIsFinite(matrix) == \A i \in 1..16 : NumIsFinite(matrix.m[i])
CanvasTransform_setTransform(s, this, a) ==
  LET matrix == IF Len(a) = 6 THEN CanvasSix(a) ELSE MatrixOfInit(a[1]) IN IF matrix = Absent THEN ThrowTypeError(s) ELSE CanvasKeepIf(s, this, CanvasIsFinite(matrix), "matrix", matrix)
CanvasTransform_resetTransform(s, this, a) == CanvasKeep(s, this, "matrix", MatrixIdentity)

\* Attributes of the state.
CanvasCompositing_get_globalAlpha(s, this) == Ok(s, Num(CanvasPen(s, this).alpha))
CanvasCompositing_set_globalAlpha(s, this, v) == CanvasKeepIf(s, this, ~NumLess(v.value, PosZero) /\ ~NumLess(OneNum, v.value) /\ ~NumIsNaN(v.value), "alpha", v.value)
CanvasCompositing_get_globalCompositeOperation(s, this) == CanvasShow(s, this, "way")
CanvasCompositing_set_globalCompositeOperation(s, this, v) == CanvasKeepIf(s, this, v.value \in CanvasWays, "way", v.value)
CanvasImageSmoothing_get_imageSmoothingEnabled(s, this) == Ok(s, Bool(CanvasPen(s, this).isSmooth))
CanvasImageSmoothing_set_imageSmoothingEnabled(s, this, v) == CanvasKeep(s, this, "isSmooth", v = True)
CanvasImageSmoothing_get_imageSmoothingQuality(s, this) == CanvasShow(s, this, "quality")
CanvasImageSmoothing_set_imageSmoothingQuality(s, this, v) == CanvasKeep(s, this, "quality", v.value)
CanvasIsPositive(n) == NumIsFinite(n) /\ NumLess(PosZero, n)
CanvasPathDrawingStyles_get_lineWidth(s, this) == Ok(s, Num(CanvasPen(s, this).width))
CanvasPathDrawingStyles_set_lineWidth(s, this, v) == CanvasKeepIf(s, this, CanvasIsPositive(v.value), "width", v.value)
CanvasPathDrawingStyles_get_lineCap(s, this) == CanvasShow(s, this, "cap")
CanvasPathDrawingStyles_set_lineCap(s, this, v) == CanvasKeep(s, this, "cap", v.value)
CanvasPathDrawingStyles_get_lineJoin(s, this) == CanvasShow(s, this, "join")
CanvasPathDrawingStyles_set_lineJoin(s, this, v) == CanvasKeep(s, this, "join", v.value)
CanvasPathDrawingStyles_get_miterLimit(s, this) == Ok(s, Num(CanvasPen(s, this).miter))
CanvasPathDrawingStyles_set_miterLimit(s, this, v) == CanvasKeepIf(s, this, CanvasIsPositive(v.value), "miter", v.value)
CanvasPathDrawingStyles_setLineDash(s, this, a) ==
  LET list == a[1]
      isGood == \A i \in DOMAIN list : NumIsFinite(list[i].value) /\ ~NumLess(list[i].value, PosZero)
      values == [i \in DOMAIN list |-> list[i].value] \o <<>>
  IN CanvasKeepIf(s, this, isGood, "dashes", IF Len(values) % 2 = 1 THEN values \o values ELSE values)
CanvasPathDrawingStyles_getLineDash(s, this, a) == LET dashes == CanvasPen(s, this).dashes IN CreateArrayFromList(s, [i \in DOMAIN dashes |-> Num(dashes[i])] \o <<>>)
CanvasPathDrawingStyles_get_lineDashOffset(s, this) == Ok(s, Num(CanvasPen(s, this).offset))
CanvasPathDrawingStyles_set_lineDashOffset(s, this, v) == CanvasKeepIf(s, this, NumIsFinite(v.value), "offset", v.value)
CanvasShadowStyles_get_shadowOffsetX(s, this) == Ok(s, Num(CanvasPen(s, this).shadowX))
CanvasShadowStyles_set_shadowOffsetX(s, this, v) == CanvasKeepIf(s, this, NumIsFinite(v.value), "shadowX", v.value)
CanvasShadowStyles_get_shadowOffsetY(s, this) == Ok(s, Num(CanvasPen(s, this).shadowY))
CanvasShadowStyles_set_shadowOffsetY(s, this, v) == CanvasKeepIf(s, this, NumIsFinite(v.value), "shadowY", v.value)
CanvasShadowStyles_get_shadowBlur(s, this) == Ok(s, Num(CanvasPen(s, this).shadowBlur))
CanvasShadowStyles_set_shadowBlur(s, this, v) == CanvasKeepIf(s, this, NumIsFinite(v.value) /\ ~NumLess(v.value, PosZero), "shadowBlur", v.value)
CanvasShadowStyles_get_shadowColor(s, this) == Ok(s, Str(CanvasColorText(CanvasPen(s, this).shadowColor)))
CanvasShadowStyles_set_shadowColor(s, this, v) == LET color == CanvasColorOf(s, Slots(s, this).canvas, v.value) IN CanvasKeepIf(s, this, color # Absent, "shadowColor", color)
CanvasTextDrawingStyles_get_lang(s, this) == CanvasShow(s, this, "lang")
CanvasTextDrawingStyles_set_lang(s, this, v) == CanvasKeep(s, this, "lang", v.value)
CanvasTextDrawingStyles_get_font(s, this) == Ok(s, Str(CanvasPen(s, this).font.text))
\* A font brings its own capitals and width, as in browsers (https://github.com/whatwg/html/issues/8103).
CanvasTextDrawingStyles_set_font(s, this, v) ==
  LET font == CanvasFontOf(s, Slots(s, this).canvas, v.value)
      sized == CanvasKeep(s, this, "stretch", font.width).s
      cased == CanvasKeep(sized, this, "caps", IF font.isSmall THEN N("small-caps") ELSE N("normal")).s
  IN IF font = Absent THEN Ok(s, Undefined) ELSE CanvasKeep(cased, this, "font", font)
CanvasTextDrawingStyles_get_textAlign(s, this) == CanvasShow(s, this, "align")
CanvasTextDrawingStyles_set_textAlign(s, this, v) == CanvasKeep(s, this, "align", v.value)
CanvasTextDrawingStyles_get_textBaseline(s, this) == CanvasShow(s, this, "baseline")
CanvasTextDrawingStyles_set_textBaseline(s, this, v) == CanvasKeep(s, this, "baseline", v.value)
CanvasTextDrawingStyles_get_direction(s, this) == CanvasShow(s, this, "direction")
CanvasTextDrawingStyles_set_direction(s, this, v) == CanvasKeep(s, this, "direction", v.value)
CanvasTextDrawingStyles_get_fontKerning(s, this) == CanvasShow(s, this, "kerning")
CanvasTextDrawingStyles_set_fontKerning(s, this, v) == CanvasKeep(s, this, "kerning", v.value)
CanvasTextDrawingStyles_get_fontStretch(s, this) == CanvasShow(s, this, "stretch")
CanvasTextDrawingStyles_set_fontStretch(s, this, v) == CanvasKeep(s, this, "stretch", v.value)
CanvasTextDrawingStyles_get_fontVariantCaps(s, this) == CanvasShow(s, this, "caps")
CanvasTextDrawingStyles_set_fontVariantCaps(s, this, v) == CanvasKeep(s, this, "caps", v.value)
CanvasTextDrawingStyles_get_textRendering(s, this) == CanvasShow(s, this, "rendering")
CanvasTextDrawingStyles_set_textRendering(s, this, v) == CanvasKeep(s, this, "rendering", v.value)
CanvasLengthText(length) == CssNumberText(length.n) \o length.unit
CanvasSetLength(s, this, field, v) ==
  LET ts == CssNoSpace(CssTokensOf(v.value))
      isLength == IF Len(ts) # 1 THEN FALSE ELSE (ts[1].t = "dimension" /\ (IF ts[1].t = "dimension" THEN WebLower(ts[1].v) \in WebLengthUnits ELSE FALSE)) \/ (ts[1].t = "number" /\ (IF ts[1].t = "number" THEN NumIsZero(StrToNum(ts[1].raw)) ELSE FALSE))
  IN CanvasKeepIf(s, this, isLength, field, [n |-> StrToNum(ts[1].raw), unit |-> IF ts[1].t = "number" THEN N("px") ELSE WebLower(ts[1].v)])
CanvasTextDrawingStyles_get_letterSpacing(s, this) == Ok(s, Str(CanvasLengthText(CanvasPen(s, this).letter)))
CanvasTextDrawingStyles_set_letterSpacing(s, this, v) == CanvasSetLength(s, this, "letter", v)
CanvasTextDrawingStyles_get_wordSpacing(s, this) == Ok(s, Str(CanvasLengthText(CanvasPen(s, this).word)))
CanvasTextDrawingStyles_set_wordSpacing(s, this, v) == CanvasSetLength(s, this, "word", v)

\* Colors and styles (§4.12.5.1.10 and §4.12.5.1.11).
CanvasIsStyled(s, element) == IF element = Null THEN FALSE ELSE WebIsConnected(s, element) /\ WebPageOfNode(s, element) # 0
\* What currentcolor, AccentColor and light-dark() give for a canvas.
CanvasInks(s, canvas) ==
  LET element == CanvasStyler(s, canvas)
      ready == CssReady(s, element)
      target == [node |-> element, pseudo |-> <<>>]
      isStyled == CanvasIsStyled(s, element)
      ink == IF isStyled THEN CssColorOfText(CssComputed(ready.s, ready.cx, target, N("color")), CssAbsolute) ELSE CanvasBlack
      accent == IF isStyled THEN CssAccentOf(ready.s, ready.cx, target, N("fill")) ELSE Absent
  IN (CssChannelKey(N("currentcolor")) :> ink) @@ (CssChannelKey(N("scheme")) :> IF isStyled THEN CssSchemeOf(ready.s, ready.cx, target) ELSE 1) @@ (IF accent = Absent THEN <<>> ELSE CssAccentKey :> accent)
\* The color of a text, where currentcolor is the one of the canvas element.
CanvasColorOf(s, canvas, text) == CssGivenColor(text, CanvasInks(s, canvas) @@ CssAbsolute)
\* The color that a text gives by itself, or Absent.
CssGivenColor(text, inks) ==
  LET ts == CssNoSpace(CssTokensOf(text))
      parts == CssGivenParts(N("color"), ts)
      isPlain == parts[1].t \notin {"tint", "function"} /\ parts[1] \notin {CssWord(word) : word \in {N("currentcolor")} \cup CssAccentWords}
      units == IF isPlain THEN CssAbsolute ELSE inks
      color == CssTintColor(CssTintComputed(parts[1], units), units)
      isLegacy == color.space \in {N("hsl"), N("hwb")} \/ (parts[1].t = "color" /\ ts[1].t = "function" /\ WebLower(ts[1].v) \in {N("rgb"), N("rgba")} /\ color.alpha # Absent)
      rgb == CssConverted(color, N("srgb"))
  IN IF ts = <<>> \/ CssHasSubstitution(ts) THEN Absent ELSE IF parts = Absent THEN Absent ELSE IF Len(ts) = 1 /\ ts[1].t = "ident" /\ (IF ts[1].t = "ident" THEN WebLower(ts[1].v) \in WebStyleWide ELSE FALSE) THEN Absent
     ELSE IF color = Absent THEN Absent ELSE IF color.space # N("rgb") /\ isLegacy THEN CssColorOf(N("rgb"), [i \in 1..3 |-> IF rgb.c[i] = Absent THEN PosZero ELSE NumMul(rgb.c[i], CanvasByte)], color.alpha) ELSE color
\* A color's text with HTML's own form for the opaque ones of sRGB (CSS Color 4 §15.1).
CanvasColorText(color) ==
  LET Octet(i) == LET n == NumToInt(MathRound(CssClamp(color.c[i], 0, 255))) IN <<HexDigits[(n \div 16) + 1], HexDigits[(n % 16) + 1]>> IN
  IF color.space = N("rgb") /\ color.alpha = OneNum THEN <<35>> \o Octet(1) \o Octet(2) \o Octet(3) ELSE CssColorText(color)
CanvasShowStyle(s, style) == Ok(s, IF style.k = "color" THEN Str(CanvasColorText(style.color)) ELSE style.v)
CanvasSetStyle(s, this, field, v) ==
  LET canvas == Slots(s, this).canvas
      color == CanvasColorOf(s, canvas, v.value)
      s1 == IF v.type = "object" THEN IF WebIs(s, v, "CanvasPattern") THEN IF Slots(s, v).isClean THEN s ELSE CanvasPutOn(s, canvas, [isClean |-> FALSE]) ELSE s ELSE s
  IN IF v.type = "object" THEN CanvasKeep(s1, this, field, [k |-> "object", v |-> v]) ELSE CanvasKeepIf(s, this, color # Absent, field, [k |-> "color", color |-> color])
CanvasFillStrokeStyles_get_fillStyle(s, this) == CanvasShowStyle(s, CanvasPen(s, this).fill)
CanvasFillStrokeStyles_set_fillStyle(s, this, v) == CanvasSetStyle(s, this, "fill", v)
CanvasFillStrokeStyles_get_strokeStyle(s, this) == CanvasShowStyle(s, CanvasPen(s, this).stroke)
CanvasFillStrokeStyles_set_strokeStyle(s, this, v) == CanvasSetStyle(s, this, "stroke", v)
CanvasNewGradient(s, k, from, to, start, end) == LET made == WebAlloc(s, "CanvasGradient", [k |-> k, from |-> from, to |-> to, start |-> start, end |-> end, stops |-> <<>>, spread |-> N("pad")]) IN Ok(made.s, made.v)
CanvasFillStrokeStyles_createLinearGradient(s, this, a) == CanvasNewGradient(s, "linear", <<a[1].value, a[2].value>>, <<a[3].value, a[4].value>>, PosZero, PosZero)
CanvasFillStrokeStyles_createRadialGradient(s, this, a) ==
  IF NumLess(a[3].value, PosZero) \/ NumLess(a[6].value, PosZero) THEN WebThrow(s, "IndexSizeError") ELSE CanvasNewGradient(s, "radial", <<a[1].value, a[2].value>>, <<a[4].value, a[5].value>>, a[3].value, a[6].value)
CanvasFillStrokeStyles_createConicGradient(s, this, a) == CanvasNewGradient(s, "conic", <<a[2].value, a[3].value>>, <<a[2].value, a[3].value>>, a[1].value, PosZero)
CanvasGradient_addColorStop(s, this, a) ==
  LET at == a[1].value
      color == CanvasColorOf(s, Null, a[2].value)
      stops == Slots(s, this).stops
      before == SelectSeq(stops, LAMBDA stop : ~NumLess(at, stop.at))
  IN IF NumLess(at, PosZero) \/ NumLess(OneNum, at) THEN WebThrow(s, "IndexSizeError") ELSE IF color = Absent THEN WebThrow(s, "SyntaxError")
     ELSE Ok(SetSlots(s, this, [stops |-> before \o <<[at |-> at, color |-> color]>> \o SubSeq(stops, Len(before) + 1, Len(stops))]), Undefined)
CanvasFillStrokeStyles_createPattern(s, this, a) ==
  LET output == CanvasOf(s, Slots(s, this).canvas).image
      found == CanvasUsable(s, a[1], <<NumFromInt(output.width), NumFromInt(output.height)>>)
      word == a[2].value
      source == IF Val(found) = Absent THEN Absent ELSE CanvasSolid(s, Val(found), <<OneNum, OneNum>>, output.space)
      made == WebAlloc(found.s, "CanvasPattern", [image |-> source.image, repeats |-> <<word \in {<<>>, N("repeat"), N("repeat-x")}, word \in {<<>>, N("repeat"), N("repeat-y")}>>, matrix |-> MatrixIdentity, isClean |-> source.isClean])
  IN IF IsAbrupt(found) THEN found ELSE IF source = Absent THEN Ok(found.s, Null) ELSE IF word \notin {<<>>, N("repeat"), N("repeat-x"), N("repeat-y"), N("no-repeat")} THEN WebThrow(found.s, "SyntaxError") ELSE Ok(made.s, made.v)
CanvasPattern_setTransform(s, this, a) ==
  LET matrix == MatrixOfInit(a[1]) IN IF matrix = Absent THEN ThrowTypeError(s) ELSE IF CanvasIsFinite(matrix) THEN Ok(SetSlots(s, this, [matrix |-> matrix]), Undefined) ELSE Ok(s, Undefined)
\* A color's channels in a color space, up to 1.
CanvasChannels(color, space) == LET c == CssConverted(color, space).c IN [i \in 1..3 |-> IF c[i] = Absent THEN PosZero ELSE c[i]] \o <<>>
CanvasAlphaOf(color) == IF color.alpha = Absent THEN PosZero ELSE color.alpha
CanvasPixelOf(color, image) == LET pixel == CanvasMultiplied(CanvasChannels(color, image.space), CanvasAlphaOf(color)) IN IF image.isRounded THEN CanvasRounded(pixel) ELSE pixel
\* What a style paints under a matrix, or Absent where it paints nothing.
CanvasPaintOf(s, style, matrix, image) ==
  LET slots == Slots(s, style.v)
      inverse == MatrixInverse(MatrixTimes(matrix, slots.matrix))
      size == <<slots.image.width, slots.image.height>>
  IN IF style.k = "color" THEN [k |-> "color", c |-> CanvasPixelOf(style.color, image)]
     ELSE IF WebIs(s, style.v, "CanvasGradient")
     THEN [k |-> slots.k, from |-> slots.from, to |-> slots.to, start |-> slots.start, end |-> slots.end, inverse |-> MatrixInverse(matrix), spread |-> slots.spread,
           stops |-> [i \in DOMAIN slots.stops |-> [at |-> slots.stops[i].at, c |-> CanvasChannels(slots.stops[i].color, image.space), alpha |-> CanvasAlphaOf(slots.stops[i].color)]] \o <<>>]
     ELSE IF CanvasIsFlat(slots.matrix) THEN Absent
     ELSE [k |-> "image", image |-> slots.image, inverse |-> inverse, repeats |-> slots.repeats, frame |-> <<PosZero, PosZero, NumFromInt(size[1]), NumFromInt(size[2])>>, isCut |-> TRUE]

\* Filters (Filter Effects §8) as lists of the kinds that a pixel's color goes through.
CanvasFilters_get_filter(s, this) == Ok(s, Str(CanvasPen(s, this).filter.text))
CanvasFilters_set_filter(s, this, v) ==
  LET canvas == Slots(s, this).canvas
      tokens == CssNoSpace(CssTokensOf(v.value))
      isWide == Len(tokens) = 1 /\ (IF Len(tokens) = 1 THEN tokens[1].t = "ident" /\ WebLower(tokens[1].v) \in WebStyleWide ELSE FALSE)
      parts == CssGivenParts(N("filter"), tokens)
      isNone == WebLower(WebStrip(v.value)) = N("none")
      units == CanvasInks(s, canvas) @@ CanvasUnits(s, canvas).units
      list == CssEachComputed(parts, units, Empty, FALSE)
  IN IF isNone THEN CanvasKeep(s, this, "filter", [text |-> N("none"), list |-> <<>>]) ELSE IF tokens = <<>> \/ isWide \/ CssHasSubstitution(tokens) THEN Ok(s, Undefined) ELSE IF parts = Absent THEN Ok(s, Undefined)
     ELSE CanvasKeep(s, this, "filter", [text |-> v.value, list |-> list])
CanvasMatrixOf(rows) == FoldLeftSeq([i \in DOMAIN rows |-> [k \in DOMAIN rows[i] |-> rows[i][k]] \o <<>>] \o <<>>)
CanvasFilterOf(part, image) ==
  LET name == WebLower(part.v)
      numbers == SelectSeq(part.args, LAMBDA arg : arg.t = "number")
      colors == SelectSeq(part.args, LAMBDA arg : arg.t \in {"color", "tint", "word"})
      Amount(default) == IF numbers = <<>> THEN default ELSE IF numbers[1].unit = <<37>> THEN NumDiv(numbers[1].n, NumFromInt(100)) ELSE numbers[1].n
      At(i) == IF Len(numbers) < i THEN PosZero ELSE numbers[i].n
      D(text) == StrToNum(text)
      Held(n) == MathMin2(OneNum, n)
      Diagonal(n, shift) == LET row(i) == [k \in 1..5 |-> IF k = 5 THEN shift ELSE IF k = i THEN n ELSE PosZero] IN CanvasMatrixOf(<<row(1), row(2), row(3), <<PosZero, PosZero, PosZero, OneNum, PosZero>>>>)
      \* A mix of a matrix and the identity by the amount left.
      Mixed(m, rest) == LET row(i) == [k \in 1..5 |-> IF k > 3 THEN PosZero ELSE NumAdd(NumMul(m[3 * i - 3 + k], NumSub(OneNum, rest)), IF k = i THEN rest ELSE PosZero)] IN CanvasMatrixOf(<<row(1), row(2), row(3), <<PosZero, PosZero, PosZero, OneNum, PosZero>>>>)
      light == <<D(N("0.2126")), D(N("0.7152")), D(N("0.0722"))>>
      gray == light \o light \o light
      sepia == <<D(N("0.393")), D(N("0.769")), D(N("0.189")), D(N("0.349")), D(N("0.686")), D(N("0.168")), D(N("0.272")), D(N("0.534")), D(N("0.131"))>>
      turn == MatrixRadians(IF numbers = <<>> THEN PosZero ELSE numbers[1].n)
      cosine == MathCos(turn)
      sine == MathSin(turn)
      base == <<D(N("0.213")), D(N("0.715")), D(N("0.072"))>>
      waves == <<D(N("-0.213")), D(N("-0.715")), D(N("0.928")), D(N("0.143")), D(N("0.140")), D(N("-0.283")), D(N("-0.787")), D(N("0.715")), D(N("0.072"))>>
      hue == [n \in 1..9 |-> LET i == (n - 1) \div 3 k == ((n - 1) % 3) + 1 own == base[k] IN NumAdd(NumAdd(own, NumMul(cosine, NumSub(IF i + 1 = k THEN OneNum ELSE PosZero, own))), NumMul(sine, waves[n]))]
      matrix ==
        CASE name = N("brightness") -> Diagonal(Amount(OneNum), PosZero)
          [] name = N("contrast") -> LET n == Amount(OneNum) IN Diagonal(n, NumMul(NumSub(OneNum, n), PathHalf))
          [] name = N("invert") -> LET n == Held(Amount(OneNum)) IN Diagonal(NumSub(OneNum, NumMul(n, NumFromInt(2))), n)
          [] name = N("opacity") -> LET n == Held(Amount(OneNum)) IN [Diagonal(OneNum, PosZero) EXCEPT ![19] = n]
          [] name = N("grayscale") -> Mixed(gray, NumSub(OneNum, Held(Amount(OneNum)))) [] name = N("sepia") -> Mixed(sepia, NumSub(OneNum, Held(Amount(OneNum))))
          [] name = N("saturate") -> Mixed(gray, Amount(OneNum)) [] OTHER -> Mixed(hue, PosZero)
  IN CASE name = N("blur") -> [k |-> "blur", deviation |-> At(1)]
       [] name = N("drop-shadow") -> [k |-> "shadow", x |-> At(1), y |-> At(2), deviation |-> At(3), c |-> CanvasPixelOf(IF colors = <<>> THEN CanvasBlack ELSE CssTintColor(colors[1], CssAbsolute), image)]
       [] OTHER -> [k |-> "matrix", m |-> matrix]

\* Drawing. Whether an operation leaves nothing of what was there before.
CanvasFloods(op, image) ==
  LET edges == op.shape.edges
      Across(x, isLeft) == IF isLeft THEN ~NumLess(PosZero, x) ELSE ~NumLess(x, NumFromInt(image.width))
      isBox == Len(edges) = 2 /\ (IF Len(edges) = 2 THEN /\ \A i \in 1..2 : NumIsZero(edges[i].run) /\ ~NumLess(PosZero, edges[i].top) /\ ~NumLess(edges[i].bottom, NumFromInt(image.height))
                                                          /\ ((Across(edges[1].x, TRUE) /\ Across(edges[2].x, FALSE)) \/ (Across(edges[2].x, TRUE) /\ Across(edges[1].x, FALSE))) ELSE FALSE)
  IN CASE op.k = "put" -> FALSE
       [] op.clips # <<>> \/ ~isBox -> FALSE
       [] op.k = "erase" -> TRUE
       [] OTHER -> op.way = N("source-over") /\ op.filters = <<>> /\ op.alpha = OneNum /\ op.paint.k = "color" /\ (IF op.paint.k = "color" THEN op.paint.c[4] = OneNum ELSE FALSE)
CanvasPush(s, this, op) ==
  LET canvas == Slots(s, this).canvas
      image == CanvasOf(s, canvas).image
      isNone == image.width = 0 \/ image.height = 0
      kept == IF CanvasFloods(op, image) THEN <<>> ELSE image.ops
  IN Ok(IF isNone THEN s ELSE CanvasPutOn(s, canvas, [image |-> [image EXCEPT !.ops = IF op.k = "erase" /\ kept = <<>> THEN <<>> ELSE Append(kept, op)]]), Undefined)
CanvasDraw(s, this, shape, paint) ==
  LET pen == CanvasPen(s, this)
      image == CanvasOf(s, Slots(s, this).canvas).image
      hasShadow == ~NumIsZero(CanvasAlphaOf(pen.shadowColor)) /\ ~(NumIsZero(pen.shadowBlur) /\ NumIsZero(pen.shadowX) /\ NumIsZero(pen.shadowY))
      shadow == IF hasShadow THEN [x |-> pen.shadowX, y |-> pen.shadowY, deviation |-> NumMul(pen.shadowBlur, PathHalf), c |-> CanvasPixelOf(pen.shadowColor, image)] ELSE Absent
      filters == IF pen.filter.list = <<>> THEN <<>> ELSE CanvasFilterList(s, this, image)
      reach == CanvasReach(shape, filters, shadow)
  IN IF paint = Absent \/ (reach = Absent /\ pen.way \notin CanvasWides) THEN Ok(s, Undefined)
     ELSE CanvasPush(IF \E i \in DOMAIN filters : IF filters[i].k = "graph" THEN filters[i].isTelling ELSE FALSE THEN CanvasPutOn(s, Slots(s, this).canvas, [isClean |-> FALSE]) ELSE s,
                     this, [k |-> "draw", shape |-> shape, paint |-> paint, alpha |-> pen.alpha, way |-> pen.way, clips |-> pen.clips, shadow |-> shadow, filters |-> filters, reach |-> reach, isSmooth |-> pen.isSmooth])
CanvasPainted(s, this, shape, style) == LET image == CanvasOf(s, Slots(s, this).canvas).image IN CanvasDraw(s, this, shape, CanvasPaintOf(s, style, CanvasPen(s, this).matrix, image))
CanvasStyleOf(pen) ==
  LET Word(units) == CASE units = N("round") -> "round" [] units = N("square") -> "square" [] units = N("bevel") -> "bevel" [] units = N("miter") -> "miter" [] OTHER -> "butt" IN
  [width |-> pen.width, cap |-> Word(pen.cap), join |-> Word(pen.join), miter |-> pen.miter, dashes |-> pen.dashes, offset |-> pen.offset]
CanvasFilled(s, this, pieces, isEvenOdd) == LET pen == CanvasPen(s, this) IN IF CanvasIsFlat(pen.matrix) THEN Ok(s, Undefined) ELSE CanvasPainted(s, this, CanvasFillShape(pieces, isEvenOdd), pen.fill)
CanvasStroked(s, this, pieces) == LET pen == CanvasPen(s, this) IN IF CanvasIsFlat(pen.matrix) THEN Ok(s, Undefined) ELSE CanvasPainted(s, this, CanvasStrokeShape(pieces, CanvasStyleOf(pen), pen.matrix), pen.stroke)
CanvasRect_fillRect(s, this, a) ==
  LET pen == CanvasPen(s, this) IN
  IF ~CanvasAreFinite(a) \/ CanvasIsFlat(pen.matrix) THEN Ok(s, Undefined) ELSE IF NumIsZero(a[3].value) \/ NumIsZero(a[4].value) THEN Ok(s, Undefined) ELSE CanvasPainted(s, this, CanvasBoxShape(pen.matrix, a[1].value, a[2].value, a[3].value, a[4].value), pen.fill)
CanvasRect_clearRect(s, this, a) ==
  LET pen == CanvasPen(s, this) IN
  IF ~CanvasAreFinite(a) \/ CanvasIsFlat(pen.matrix) THEN Ok(s, Undefined) ELSE CanvasPush(s, this, [k |-> "erase", shape |-> CanvasBoxShape(pen.matrix, a[1].value, a[2].value, a[3].value, a[4].value), clips |-> pen.clips])
CanvasRect_strokeRect(s, this, a) ==
  LET pen == CanvasPen(s, this)
      corners == CanvasCorners(a[1].value, a[2].value, a[3].value, a[4].value)
      isLine == NumIsZero(a[3].value) \/ NumIsZero(a[4].value)
      pieces == IF isLine THEN CanvasLine(CanvasMove(<<>>, corners[1]), corners[3]) ELSE CanvasOutlined(corners)
  IN IF ~CanvasAreFinite(a) \/ (NumIsZero(a[3].value) /\ NumIsZero(a[4].value)) THEN Ok(s, Undefined) ELSE CanvasStroked(s, this, PathMappedAll(pen.matrix, pieces))

\* Paths (§4.12.5.1.5). A context keeps the points of its path in the bitmap's coordinates, and a Path2D as they're given.
CanvasMatrix(s, this) == LET slots == Slots(s, this) IN IF "pen" \in DOMAIN slots THEN slots.pen.matrix ELSE MatrixIdentity
CanvasAt(s, this, x, y) == PathMapped(CanvasMatrix(s, this), <<x.value, y.value>>)
CanvasPutPath(s, this, pieces) == Ok(SetSlots(s, this, [pieces |-> pieces]), Undefined)
CanvasPath_closePath(s, this, a) == CanvasPutPath(s, this, CanvasClose(Slots(s, this).pieces))
CanvasPath_moveTo(s, this, a) == IF CanvasAreFinite(a) THEN CanvasPutPath(s, this, CanvasMove(Slots(s, this).pieces, CanvasAt(s, this, a[1], a[2]))) ELSE Ok(s, Undefined)
CanvasPath_lineTo(s, this, a) == IF CanvasAreFinite(a) THEN CanvasPutPath(s, this, CanvasLine(Slots(s, this).pieces, CanvasAt(s, this, a[1], a[2]))) ELSE Ok(s, Undefined)
CanvasPath_quadraticCurveTo(s, this, a) ==
  LET control == CanvasAt(s, this, a[1], a[2])
      begun == CanvasBegun(Slots(s, this).pieces, control)
  IN IF CanvasAreFinite(a) THEN CanvasPutPath(s, this, CanvasPiece(begun, "curve", PathElevated(CanvasLast(begun), control, CanvasAt(s, this, a[3], a[4])))) ELSE Ok(s, Undefined)
CanvasPath_bezierCurveTo(s, this, a) ==
  LET points == <<CanvasAt(s, this, a[1], a[2]), CanvasAt(s, this, a[3], a[4]), CanvasAt(s, this, a[5], a[6])>> IN
  IF CanvasAreFinite(a) THEN CanvasPutPath(s, this, CanvasPiece(CanvasBegun(Slots(s, this).pieces, points[1]), "curve", points)) ELSE Ok(s, Undefined)
CanvasPath_rect(s, this, a) ==
  LET corners == CanvasCorners(a[1].value, a[2].value, a[3].value, a[4].value)
      Moved(p) == PathMapped(CanvasMatrix(s, this), p)
      moved == CanvasMove(Slots(s, this).pieces, Moved(corners[1]))
  IN IF CanvasAreFinite(a) THEN CanvasPutPath(s, this, CanvasClose(WebFold(LAMBDA pieces, p : CanvasLine(pieces, Moved(p)), moved, Tail(corners)))) ELSE Ok(s, Undefined)
CanvasEllipse(s, this, x, y, radiusX, radiusY, rotation, start, end, isReversed) ==
  IF NumLess(radiusX.value, PosZero) \/ NumLess(radiusY.value, PosZero) THEN WebThrow(s, "IndexSizeError")
  ELSE CanvasPutPath(s, this, CanvasArc(Slots(s, this).pieces, CanvasMatrix(s, this), x.value, y.value, radiusX.value, radiusY.value, rotation, start.value, end.value, isReversed = True))
CanvasPath_arc(s, this, a) == IF CanvasAreFinite(SubSeq(a, 1, 5)) THEN CanvasEllipse(s, this, a[1], a[2], a[3], a[3], PosZero, a[4], a[5], a[6]) ELSE Ok(s, Undefined)
CanvasPath_ellipse(s, this, a) == IF CanvasAreFinite(SubSeq(a, 1, 7)) THEN CanvasEllipse(s, this, a[1], a[2], a[3], a[4], a[5].value, a[6], a[7], a[8]) ELSE Ok(s, Undefined)
CanvasPath_arcTo(s, this, a) ==
  LET matrix == CanvasMatrix(s, this)
      corner == <<a[1].value, a[2].value>>
      to == <<a[3].value, a[4].value>>
      radius == a[5].value
      begun == CanvasBegun(Slots(s, this).pieces, PathMapped(matrix, corner))
      from == PathMapped(MatrixInverse(matrix), CanvasLast(begun))
      u == PathUnitOf(<<corner, from>>)
      w == PathUnitOf(<<corner, to>>)
      turn == PathCross(u, w)
      along == PathDot(u, w)
      \* The distance from the corner to where the circle touches, which is the radius over the tangent of half the angle.
      distance == NumDiv(NumMul(radius, NumAdd(OneNum, along)), NumAbs(turn))
      start == PathAdd(corner, PathTimes(u, distance))
      end == PathAdd(corner, PathTimes(w, distance))
      middle == PathMix(start, end, PathHalf)
      reach == PathDistance(corner, middle)
      center == PathAdd(corner, PathTimes(PathMinus(middle, corner), NumDiv(MathHypot(<<radius, distance>>), reach)))
      Angle(p) == MathAtan2(NumSub(p[2], center[2]), NumSub(p[1], center[1]))
      straight == CanvasLine(begun, PathMapped(matrix, corner))
      isStraight == from = corner \/ corner = to \/ NumIsZero(radius)
  IN IF ~CanvasAreFinite(a) THEN Ok(s, Undefined) ELSE IF NumLess(radius, PosZero) THEN WebThrow(CanvasPutPath(s, this, begun).s, "IndexSizeError")
     ELSE IF isStraight THEN CanvasPutPath(s, this, straight) ELSE IF NumLess(NumAbs(turn), StrToNum(N("1e-9"))) THEN CanvasPutPath(s, this, straight)
     ELSE CanvasPutPath(s, this, CanvasArc(begun, matrix, center[1], center[2], radius, radius, PosZero, Angle(start), Angle(end), NumLess(PosZero, turn)))
CanvasPath_roundRect(s, this, a) ==
  LET matrix == CanvasMatrix(s, this)
      given == a[5]
      Pair(one) == IF "type" \in DOMAIN one THEN <<one.value, one.value>> ELSE <<one["x"].value, one["y"].value>>
      items == IF "items" \in DOMAIN given THEN given.items ELSE <<given>>
      list == [i \in DOMAIN items |-> Pair(items[i])] \o <<>>
      n == Len(list)
      isEndless == \E i \in 1..n : ~NumIsFinite(list[i][1]) \/ ~NumIsFinite(list[i][2])
      isNegative == \E i \in 1..n : NumLess(list[i][1], PosZero) \/ NumLess(list[i][2], PosZero)
      Radius(i) == list[CASE i <= n -> i [] i = 4 /\ n > 1 -> 2 [] OTHER -> 1]
      x == a[1].value
      y == a[2].value
      w == a[3].value
      h == a[4].value
      Scale(size, one, other) == LET sum == NumAdd(one, other) IN IF NumIsZero(sum) THEN OneNum ELSE MathMin2(OneNum, NumDiv(NumAbs(size), sum))
      scale == MathMin2(MathMin2(Scale(w, Radius(1)[1], Radius(2)[1]), Scale(h, Radius(2)[2], Radius(3)[2])), MathMin2(Scale(w, Radius(3)[1], Radius(4)[1]), Scale(h, Radius(4)[2], Radius(1)[2])))
      \* The corners as they are for a box with positive sides, which negative ones mirror.
      sign == <<IF NumLess(w, PosZero) THEN NumNeg(OneNum) ELSE OneNum, IF NumLess(h, PosZero) THEN NumNeg(OneNum) ELSE OneNum>>
      At(right, low, dx, dy) == PathMapped(matrix, <<NumAdd(NumAdd(x, IF right THEN w ELSE PosZero), NumMul(dx, sign[1])), NumAdd(NumAdd(y, IF low THEN h ELSE PosZero), NumMul(dy, sign[2]))>>)
      kappa == StrToNum(N("0.5522847498307936"))
      Corner(pieces, i) ==
        LET rx == NumMul(Radius(i)[1], scale)
            ry == NumMul(Radius(i)[2], scale)
            right == i \in {2, 3}
            low == i \in {3, 4}
            inX == IF right THEN NumNeg(rx) ELSE rx
            inY == IF low THEN NumNeg(ry) ELSE ry
            Near(n1) == NumMul(n1, NumSub(OneNum, kappa))
            across == <<At(right, low, inX, PosZero), At(right, low, Near(inX), PosZero)>>
            down == <<At(right, low, PosZero, inY), At(right, low, PosZero, Near(inY))>>
            first == IF i \in {1, 3} THEN down ELSE across
            second == IF i \in {1, 3} THEN across ELSE down
            led == IF i = 1 THEN CanvasMove(pieces, first[1]) ELSE CanvasLine(pieces, first[1])
        IN IF NumIsZero(rx) \/ NumIsZero(ry) THEN (IF i = 1 THEN CanvasMove(pieces, At(right, low, PosZero, PosZero)) ELSE CanvasLine(pieces, At(right, low, PosZero, PosZero))) ELSE CanvasPiece(led, "curve", <<first[2], second[2], second[1]>>)
      drawn == CanvasClose(WebFold(Corner, Slots(s, this).pieces, <<1, 2, 3, 4>>))
  IN IF ~CanvasAreFinite(SubSeq(a, 1, 4)) THEN Ok(s, Undefined) ELSE IF n \notin 1..4 THEN ThrowError(s, "RangeError") ELSE IF isEndless THEN Ok(s, Undefined) ELSE IF isNegative THEN ThrowError(s, "RangeError")
     ELSE CanvasPutPath(s, this, CanvasMove(drawn, PathMapped(matrix, <<x, y>>)))
Path2D_new(s, this, a) ==
  LET pieces == IF a[1] = Absent THEN <<>> ELSE IF a[1].type = "string" THEN PathPieces(PathParse(a[1].value)) ELSE Slots(s, a[1]).pieces IN Ok(SetSlots(s, this, [pieces |-> pieces]), this)
Path2D_addPath(s, this, a) ==
  LET matrix == MatrixOfInit(a[2])
      added == PathMappedAll(matrix, Slots(s, a[1]).pieces)
      \* The path goes on in a new subpath at its last point.
      joined == Slots(s, this).pieces \o added
  IN IF matrix = Absent THEN ThrowTypeError(s) ELSE IF Slots(s, a[1]).pieces = <<>> \/ ~CanvasIsFinite(matrix) THEN Ok(s, Undefined) ELSE CanvasPutPath(s, this, CanvasMove(joined, CanvasLast(joined)))
\* The path that a method draws, the given one through the current matrix, and the arguments after it.
CanvasGiven(s, this, a) ==
  LET isGiven == IF a = <<>> THEN FALSE ELSE IF a[1] = Absent THEN FALSE ELSE IF a[1].type = "object" THEN WebIs(s, a[1], "Path2D") ELSE FALSE IN
  IF isGiven THEN [pieces |-> PathMappedAll(CanvasPen(s, this).matrix, Slots(s, a[1]).pieces), rest |-> Tail(a)] ELSE [pieces |-> Slots(s, this).pieces, rest |-> a]
CanvasIsEvenOdd(rest, i) == rest[i].value = N("evenodd")
CanvasDrawPath_beginPath(s, this, a) == CanvasPutPath(s, this, <<>>)
CanvasDrawPath_fill(s, this, a) == LET given == CanvasGiven(s, this, a) IN CanvasFilled(s, this, given.pieces, CanvasIsEvenOdd(given.rest, 1))
CanvasDrawPath_stroke(s, this, a) == CanvasStroked(s, this, CanvasGiven(s, this, a).pieces)
CanvasDrawPath_clip(s, this, a) ==
  LET given == CanvasGiven(s, this, a)
      pen == CanvasPen(s, this)
  IN CanvasKeep(s, this, "clips", Append(pen.clips, CanvasFillShape(given.pieces, CanvasIsEvenOdd(given.rest, 1))))
CanvasDrawPath_isPointInPath(s, this, a) ==
  LET given == CanvasGiven(s, this, a)
      rest == given.rest
  IN Ok(s, Bool(IF CanvasAreFinite(SubSeq(rest, 1, 2)) THEN CanvasHolds(CanvasFillShape(given.pieces, CanvasIsEvenOdd(rest, 3)), <<rest[1].value, rest[2].value>>) ELSE FALSE))
CanvasDrawPath_isPointInStroke(s, this, a) ==
  LET given == CanvasGiven(s, this, a)
      rest == given.rest
      pen == CanvasPen(s, this)
  IN Ok(s, Bool(IF CanvasAreFinite(SubSeq(rest, 1, 2)) /\ ~CanvasIsFlat(pen.matrix) THEN CanvasHolds(CanvasStrokeShape(given.pieces, CanvasStyleOf(pen), pen.matrix), <<rest[1].value, rest[2].value>>) ELSE FALSE))
\* A focus ring is a line of two pixels around the path of a focused element inside the canvas.
CanvasUserInterface_drawFocusIfNeeded(s, this, a) ==
  LET given == CanvasGiven(s, this, a)
      element == given.rest[1]
      pen == CanvasPen(s, this)
      style == [CanvasStyleOf(CanvasPenStart) EXCEPT !.width = NumFromInt(2)]
      ring == [k |-> "color", color |-> CssColorOf(N("rgb"), <<PosZero, NumFromInt(95), NumFromInt(204)>>, OneNum)]
      isFocused == WebIsInclusiveAncestor(s, Slots(s, this).canvas, element) /\ WebFocusedOf(s, element) = element
  IN IF isFocused /\ ~CanvasIsFlat(pen.matrix) THEN CanvasPainted(s, this, CanvasStrokeShape(given.pieces, style, MatrixIdentity), ring) ELSE Ok(s, Undefined)
