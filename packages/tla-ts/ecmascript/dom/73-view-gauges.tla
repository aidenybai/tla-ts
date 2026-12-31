\* The parts of gauges, sliders and color wells (HTML §15.5.8, §15.5.9, §15.5.14 and §15.5.15). HTML leaves how they look to the host.
GaugeKind(s, node) ==
  CASE WebIsHtml(s, node, {N("meter")}) -> "meter" [] WebIsHtml(s, node, {N("progress")}) -> "progress"
    [] WebIsHtml(s, node, {N("input")}) -> (LET type == WebInputType(s, node) IN IF type = N("range") /\ ~WebHasAttr(s, node, N("list")) THEN "range" ELSE IF type = N("color") THEN "color" ELSE "none")
    [] OTHER -> "none"
\* The properties that take a gauge's native look away where a page declares them (CSS UI 4 §7.2.1).
GaugeStyled ==
  {N("background-color"), N("background-image"), N("background-attachment"), N("background-position-x"), N("background-position-y"), N("background-clip"),
   N("background-origin"), N("background-size"), N("border-top-color"), N("border-top-style"), N("border-top-width"), N("border-right-color"), N("border-right-style"),
   N("border-right-width"), N("border-bottom-color"), N("border-bottom-style"), N("border-bottom-width"), N("border-left-color"), N("border-left-style"),
   N("border-left-width"), N("border-block-start-color"), N("border-block-start-style"), N("border-block-start-width"), N("border-block-end-color"),
   N("border-block-end-style"), N("border-block-end-width"), N("border-inline-start-color"), N("border-inline-start-style"), N("border-inline-start-width"),
   N("border-inline-end-color"), N("border-inline-end-style"), N("border-inline-end-width"), N("border-image-source"), N("border-image-slice"), N("border-image-width"),
   N("border-image-outset"), N("border-image-repeat"), N("border-top-left-radius"), N("border-top-right-radius"), N("border-bottom-right-radius"),
   N("border-bottom-left-radius"), N("border-start-start-radius"), N("border-start-end-radius"), N("border-end-start-radius"), N("border-end-end-radius")}
GaugeIsStyled(got, node) ==
  LET target == LayoutTarget(node)
      matches == CssMatchesOf(got.s, got.cx, target)
  IN \E name \in GaugeStyled : CssIsAuthored(got.s, got.cx, target, CssCandidates(matches, {name}))
GaugeIsDevolved(got, node, kind) == kind \in {"meter", "progress"} /\ GaugeIsStyled(got, node)
\* The frame that the host draws around a button or a field in place of its border, as [radius, ink], or Absent where it has none
\* (https://drafts.csswg.org/css-ui-4/#appearance-switching). A menulist-button shows the border that it has. The look is Chromium's.
GaugeFramed(kind, look, isDark) ==
  IF kind = "none" \/ look \in {N("none"), N("base-select")} \/ (kind = "menu" /\ look = N("menulist-button")) THEN Absent
  ELSE [radius |-> IF kind = "button" THEN N("2.5") ELSE N("2"), ink |-> IF isDark THEN N("rgb(133, 133, 133)") ELSE N("rgb(118, 118, 118)")]
GaugeFrame(got, node) ==
  LET s == got.s
      target == LayoutTarget(node)
      type == IF WebIsHtml(s, node, {N("input")}) THEN WebInputType(s, node) ELSE <<>>
      kind == CASE WebIsHtml(s, node, {N("button")}) \/ type \in FieldButtons -> "button" [] type = N("file") \/ ~FieldShows(s, node) -> "none" [] WebIsHtml(s, node, {N("select")}) -> "menu" [] OTHER -> "field"
  IN IF kind = "none" THEN Absent ELSE LET framed == GaugeFramed(kind, CssComputed(s, got.cx, target, N("appearance")), CssSchemeOf(s, got.cx, target) = 2) IN IF framed = Absent THEN Absent ELSE IF GaugeIsStyled(got, node) THEN Absent ELSE framed
\* How far a gauge is filled, from 0 to 1, or Absent for a progress bar without a value.
GaugeShare(s, node, kind) ==
  LET Between(least, most, value) == IF ~NumLess(least, most) THEN PosZero ELSE WebAtMost(WebAtLeast(NumDivide(NumSub(value, least), NumSub(most, least)), PosZero), OneNum)
      meter == WebMeter(s, node)
  IN CASE kind = "meter" -> Between(meter.min, meter.max, meter.value)
       [] kind = "progress" -> IF WebHasAttr(s, node, N("value")) THEN Between(PosZero, WebProgressMax(s, node), WebProgressValue(s, node)) ELSE Absent
       [] OTHER -> Between(WebBound(s, node, N("min")), WebBound(s, node, N("max")), StrToNum(WebControlValue(s, node)))
\* The parts in a box of a size, as [part, x, y, w, h]. The least value is at the start of the line. A bar without a value is filled in its middle.
GaugeParts(kind, share, size, thumb, isTall, isBack) ==
  LET long == IF isTall THEN size[2] ELSE size[1]
      thick == IF isTall THEN size[1] ELSE size[2]
      Part(part, from, to, wide) ==
        LET start == IF isBack THEN long - to ELSE from
            side == (thick - wide) \div 2
        IN IF to <= from \/ wide <= 0 THEN <<>> ELSE <<IF isTall THEN [part |-> part, x |-> side, y |-> start, w |-> wide, h |-> to - from] ELSE [part |-> part, x |-> start, y |-> side, w |-> to - from, h |-> wide]>>
      knob == LayoutMin(LayoutMin(thumb, thick), long)
      at == LayoutUnits(NumMul(share, LayoutNum(long - knob)))
      groove == LayoutMin(knob, thick) \div 4
  IN CASE kind = "color" -> Part("well", 0, long, thick)
       [] kind = "range" -> Part("track", 0, long, groove) \o Part("fill", 0, at + knob \div 2, groove) \o Part("thumb", at, at + knob, knob)
       [] share = Absent -> Part("track", 0, long, thick) \o Part("fill", long \div 4, long - long \div 4, thick)
       [] OTHER -> Part("track", 0, long, thick) \o Part("fill", 0, LayoutUnits(NumMul(share, LayoutNum(long))), thick)
\* Whether a meter's value is in the region of its optimum, next to it, or in the one past that (HTML §4.10.14).
GaugeMerit(meter) ==
  LET Region(value) == IF NumLess(value, meter.low) THEN 1 ELSE IF NumLess(meter.high, value) THEN 3 ELSE 2
      far == Region(meter.value) - Region(meter.optimum)
  IN IF far = 0 THEN "best" ELSE IF far \in {-1, 1} THEN "fair" ELSE "poor"
GaugeColor(got, node, kind, part, Value(_)) ==
  LET isDark == CssSchemeOf(got.s, got.cx, LayoutTarget(node)) = 2
      accent == Value(N("accent-color"))
      merit == GaugeMerit(WebMeter(got.s, node))
      isBare == Value(N("appearance")) = N("none") \/ GaugeIsDevolved(got, node, kind)
  IN CASE part = "well" -> CssColorText(CssColorOfText(WebControlValue(got.s, node), CssAbsolute))
       [] part = "track" -> IF isBare THEN N("transparent") ELSE IF isDark THEN N("rgb(59, 59, 59)") ELSE N("rgb(239, 239, 239)")
       [] isBare -> Value(N("color"))
       [] kind = "range" /\ WebIsDisabled(got.s, node) -> CssColorText((IF isDark THEN CssDarkColors ELSE CssNamedColors)[N("graytext")])
       [] kind = "meter" -> (CASE merit = "best" -> N("rgb(16, 124, 16)") [] merit = "fair" -> N("rgb(255, 185, 0)") [] OTHER -> N("rgb(216, 59, 1)"))
       [] accent = N("auto") -> CssColorText((IF isDark THEN CssDarkColors ELSE CssNamedColors)[N("accentcolor")])
       [] OTHER -> IF accent = N("currentcolor") THEN Value(N("color")) ELSE accent
SketchGauge(got, frag, common, Value(_)) ==
  LET node == frag.node
      kind == GaugeKind(got.s, node)
      mode == Value(N("writing-mode"))
      left == frag.border[4] + frag.padding[4]
      top == frag.border[1] + frag.padding[1]
      size == <<frag.w - left - frag.border[2] - frag.padding[2], frag.h - top - frag.border[3] - frag.padding[3]>>
      thumb == LayoutUnits(NumMul(NumFromInt(16), LayoutValues(got, node)[N("-zoom")]))
      parts == GaugeParts(kind, IF kind = "color" THEN PosZero ELSE GaugeShare(got.s, node, kind), size, thumb, ModeIsTall(mode), (Value(N("direction")) = N("rtl")) # (mode = N("sideways-lr")))
      Shown(one) ==
        LET round == LayoutNum(one.w \div 2)
        IN SketchBare(got, node, common, [frag EXCEPT !.x = @ + left + one.x, !.y = @ + top + one.y, !.w = one.w, !.h = one.h],
             (N("fill") :> QuoteJSONString(GaugeColor(got, node, kind, one.part, Value))) @@ (IF one.part = "thumb" THEN N("radii") :> SketchNumbers([i \in 1..8 |-> round] \o <<>>) ELSE <<>>))
  IN IF kind = "none" THEN <<>> ELSE [i \in DOMAIN parts |-> Shown(parts[i])] \o <<>>
GaugeIsTick(s, node) == IF WebIsHtml(s, node, {N("input")}) THEN WebInputType(s, node) \in {N("checkbox"), N("radio")} ELSE FALSE
\* What a control that the sketch doesn't paint shows, such as whether it's checked.
GaugeUnpainted(s, node, mode, accent) ==
  IF ~WebIsHtml(s, node, {N("input")}) THEN <<>> ELSE
  LET type == WebInputType(s, node)
      ink == IF accent = N("auto") THEN <<>> ELSE N(" in ") \o accent
      state == IF ~GaugeIsTick(s, node) THEN WebControlValue(s, node) ELSE (IF WebFlag(s, node, "isIndeterminate") THEN N(" mixed") \o ink ELSE IF WebFlag(s, node, "isChecked") THEN N(" checked") \o ink ELSE <<>>) \o (IF WebHasAttr(s, node, N("switch")) THEN N(" switch") ELSE <<>>)
  IN <<32>> \o type \o <<32>> \o state \o (IF WebIsDisabled(s, node) THEN N(" disabled") ELSE <<>>) \o (IF ModeIsTall(mode) THEN <<32>> \o mode ELSE <<>>)
