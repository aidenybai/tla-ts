\* Worklets (HTML §11) as a page sees them, and the paint worklet (CSS Painting API 1). A Worklet has the slots kind, the
\* scope that it makes, destination, home, its page's number, and scope, the page of its only global scope, or 0.
WorkletOf(s, key, kind, destination) == WebSame(s, Intrinsic(s, "GlobalObject"), key, "Worklet", [kind |-> kind, destination |-> destination, home |-> s.realmId, scope |-> 0])
CSS_get_paintWorklet(s, this) == WorkletOf(s, "paintWorklet", "PaintWorklet", N("paintworklet"))
CSS_get_layoutWorklet(s, this) == WorkletOf(s, "layoutWorklet", "LayoutWorklet", N("layoutworklet"))
CSS_get_animationWorklet(s, this) == WorkletOf(s, "animationWorklet", "AnimationWorklet", N("animationworklet"))
Worklet_addModule(s, this, a) ==
  LET home == Slots(s, this).home
      parsed == WebEncodingParse(s, WebPageAt(s, home).document, a[1].value)
      promise == StreamNewPromise(s)
      task == [kind |-> "worker", step |-> "add", worklet |-> this, promise |-> promise.v, url |-> parsed.url, blob |-> BlobUrlEntry(s, parsed.url), credentials |-> a[2]["credentials"].value, plan |-> [waited |-> 0]]
  IN WebPromise(IF ~parsed.ok THEN WebThrow(s, "SyntaxError") ELSE Ok(EnterRealm(WebAddTimer(EnterRealm(promise.s, home), NumFromInt(0), task).s, s.realmId), promise.v))

\* A static getter's list of strings.
WorkletList(s, class, name) ==
  LET got == Get(s, class, name)
      list == WebConvert(got.s, Val(got), [k |-> "sequence", t |-> [k |-> "DOMString", isNullEmpty |-> FALSE]])
  IN IF IsAbrupt(got) THEN got ELSE IF Val(got) = Undefined THEN Ok(got.s, <<>>) ELSE IF IsAbrupt(list) THEN list ELSE Ok(list.s, [i \in DOMAIN Val(list) |-> Val(list)[i].value])
\* The properties of such a list that this host knows.
WorkletStyles(names) == LET known == [i \in DOMAIN names |-> TypedProperty(names[i])] IN SelectSeq(known, LAMBDA name : name # Absent)
WorkletDefinitions(s, scope) == WebSlotOr(s, scope, "definitions", <<>>)
WorkletDefine(s, scope, name, definition) == Ok(SetSlots(s, scope, [definitions |-> (name :> definition) @@ WorkletDefinitions(s, scope)]), Undefined)

PaintWorkletGlobalScope_get_devicePixelRatio(s, this) == Ok(s, IntV(1))
PaintWorkletGlobalScope_registerPaint(s, this, a) ==
  LET name == a[1].value
      class == a[2]
      styles == WorkletList(s, class, SV("inputProperties"))
      kinds == WorkletList(styles.s, class, SV("inputArguments"))
      syntaxes == [i \in DOMAIN Val(kinds) |-> CssSyntaxOf(Val(kinds)[i])]
      options == Get(kinds.s, class, SV("contextOptions"))
      settings == WebConvert(options.s, Val(options), [k |-> "dictionary", name |-> "PaintRenderingContext2DSettings"])
      proto == Get(settings.s, class, SV("prototype"))
      paint == Get(proto.s, Val(proto), SV("paint"))
      definition == [class |-> class, paint |-> Val(paint), styles |-> WorkletStyles(Val(styles)), syntaxes |-> syntaxes, settings |-> Val(settings), instance |-> Null, isBroken |-> FALSE]
      owner == WebPage(s).worker.worklet
  IN CASE name = <<>> -> ThrowTypeError(s)
       [] name \in DOMAIN WorkletDefinitions(s, this) -> WebThrow(s, "InvalidModificationError")
       [] IsAbrupt(styles) -> styles
       [] IsAbrupt(kinds) -> kinds
       [] \E i \in DOMAIN syntaxes : syntaxes[i] = Absent -> ThrowTypeError(kinds.s)
       [] IsAbrupt(options) -> options
       [] IsAbrupt(settings) -> settings
       [] ~IsConstructor(settings.s, class) -> ThrowTypeError(settings.s)
       [] IsAbrupt(proto) -> proto
       [] ~IsObject(Val(proto)) -> ThrowTypeError(proto.s)
       [] IsAbrupt(paint) -> paint
       [] ~IsCallable(paint.s, Val(paint)) -> ThrowTypeError(paint.s)
       [] OTHER -> WorkletDefine(IF owner \in Range(WebState(paint.s).painters) THEN paint.s ELSE SetWebState(paint.s, [painters |-> Append(WebState(paint.s).painters, owner)]), this, name, definition)
WebSlots_PaintSize == {"width", "height"}

\* Drawing a paint image (§7). Each frame asks for the images whose sizes, styles or arguments have changed since the
\* last one, which the document's slot painted keeps as [look, holder], where holder is the canvas of an image or Null for an invalid one.
PaintNames == {N("background-image"), N("border-image-source"), N("mask-image")}
PaintIsIn(units) == LET text == WebLower(units) IN FetchFind(text, N("paint("), 1) # 0 \/ FetchFind(text, N("var("), 1) # 0
PaintIsNamed(block) == \E i \in DOMAIN block : block[i].name \in PaintNames /\ PaintIsIn(block[i].value)
PaintsRun(s) ==
  LET Run(t, worklet) == IF WebPageAt(t, Slots(t, worklet).home).isClosed THEN t ELSE WebInPage(t, Slots(t, worklet).home, LAMBDA u : [s |-> PaintPage(u, worklet)]).s
  IN WebFold(Run, s, WebState(s).painters)
PaintPage(s, worklet) ==
  LET doc == WebPage(s).document
      root == WebDocumentElement(s, doc)
      ready == CssReadyFor(s, root, LayoutShadows(s, root, {}))
      named == MotionNarrowed(ready.cx, PaintIsNamed)
      targets == ConcatMap(WebIncludingDescendants(s, root), LAMBDA node : IF WebIs(s, node, "Element") THEN MotionTargets(ready.s, named, node, PaintIsNamed) ELSE <<>>)
      got == ViewOf(ready.s, root)
      asks == ConcatMap(targets, LAMBDA target : PaintAsks(got, target))
      Asked(ask) == ask.key
      painted == WebSlotOr(got.s, doc, "painted", <<>>)
      keys == {Asked(asks[i]) : i \in DOMAIN asks}
      kept == SetSlots(got.s, doc, [painted |-> [key \in DOMAIN painted \cap keys |-> painted[key]]])
  IN IF root = Null THEN s ELSE IF targets = <<>> THEN ready.s ELSE WebFold(LAMBDA t, ask : PaintDraw(t, worklet, got.cx, ask), kept, asks)
\* The paint functions of a target that has a box, as [target, key, name, args, sides], with sides in units of the layout.
PaintAsks(got, target) ==
  LET boxes == SelectSeq(got.frags, LAMBDA one : one.node # Null /\ one.k # "marker" /\ (IF one.node = Null THEN FALSE ELSE LayoutTarget(one.node) = target))
      plain == ViewPlain(boxes)
      edges == LayoutOwnEdges(LayoutValues(got, plain.node), 0)
      box == [border |-> edges.border, padding |-> edges.padding] @@ plain
      Text(name) == CssComputed(got.s, got.cx, target, name)
      Layers(name) == LET layers == CssCommas(CssTokensOf(Text(name))) IN [i \in DOMAIN layers |-> CssNoSpace(layers[i])] \o <<>>
      Layer(name, i) == LET layers == Layers(name) IN layers[((i - 1) % Len(layers)) + 1]
      Of(name) ==
        LET layers == Layers(name)
            Ask(i) ==
              LET token == layers[i][1]
                  isPaint == layers[i] # <<>> /\ (IF layers[i] = <<>> THEN FALSE ELSE token.t = "function" /\ WebLower(token.v) = N("paint"))
                  parts == CssCommas(token.args)
                  sides == PaintSides(box, name, IF name = N("border-image-source") THEN <<>> ELSE Layer(PaintBeside(name, N("origin")), i), IF name = N("border-image-source") THEN <<>> ELSE Layer(PaintBeside(name, N("size")), i))
              IN IF ~isPaint THEN <<>> ELSE <<[target |-> target, key |-> <<target, name, i>>, name |-> CssNoSpace(parts[1])[1].v, args |-> [k \in 1..(Len(parts) - 1) |-> CssTrim(parts[k + 1])] \o <<>>, sides |-> sides]>>
        IN ConcatMap([i \in DOMAIN layers |-> i], Ask)
  IN IF boxes = <<>> THEN <<>> ELSE SelectSeq(ConcatMap(SetToSeqFrom(PaintNames, <<>>), Of), LAMBDA ask : ask.sides[1] > 0 /\ ask.sides[2] > 0)
PaintBeside(name, word) == (IF name = N("mask-image") THEN N("mask-") ELSE N("background-")) \o word
\* The concrete size of an image without a size of its own (CSS Images 3 §4.3) in the area of its origin box.
PaintSides(box, name, origin, size) ==
  LET kind == IF origin = <<>> THEN N("border-box") ELSE origin[1].v
      Less(whole, i, j) == whole - (IF kind = N("border-box") THEN 0 ELSE box.border[i] + box.border[j]) - (IF kind = N("content-box") THEN box.padding[i] + box.padding[j] ELSE 0)
      area == <<Less(box.w, 2, 4), Less(box.h, 1, 3)>>
      Side(i) ==
        LET token == IF i <= Len(size) THEN size[i] ELSE [t |-> "ident"] IN
        CASE token.t = "percentage" -> NumToInt(MathRound(NumDivide(NumMul(NumFromInt(area[i]), StrToNum(token.raw)), NumFromInt(100))))
          [] token.t = "dimension" -> NumToInt(MathRound(NumMul(StrToNum(token.raw), NumFromInt(64))))
          [] token.t = "ident" -> area[i]
          [] OTHER -> WebStopWhere("a painted image of a computed size")
  IN <<Side(1), Side(2)>>
\* The image of a CSSImageValue, which a worklet's page has from the one that it paints for (§6.1).
PaintPicture(s, text) ==
  LET owners == SelectSeq(WebState(s).painters, LAMBDA one : Slots(s, one).scope = s.realmId)
      home == IF owners = <<>> THEN s.realmId ELSE Slots(s, owners[1]).home
      image == StandImage(CssNoSpace(CssTokensOf(text))[1])
      isFile == IF image = Absent THEN FALSE ELSE image.k = "image"
      page == WebPageAt(s, home)
      request == StandRequest([s |-> s, cx |-> [doc |-> page.document]], image) @@ ImageRequest
  IN IF ~isFile THEN ImageRequest ELSE IF request.data = Absent THEN ImageRequest ELSE [request EXCEPT !.data = [isShared |-> page.pictures[request.url].r.kind # "opaque"] @@ @]
PaintPixels(units) == NumDivide(NumFromInt(units), NumFromInt(64))
PaintDraw(s, worklet, cx, ask) ==
  LET doc == WebPage(s).document
      id == Slots(s, worklet).scope
      scope == Intrinsic(EnterRealm(s, id), "GlobalObject")
      known == WorkletDefinitions(s, scope)
      definition == known[ask.name]
      Fits(i) == LET parts == CssAll(definition.syntaxes[i], CssNoSpace(ask.args[i])) IN definition.syntaxes[i] = Empty \/ parts # Absent
      isFit == Len(ask.args) = Len(definition.syntaxes) /\ (IF Len(ask.args) = Len(definition.syntaxes) THEN \A i \in DOMAIN ask.args : Fits(i) ELSE FALSE)
      Held(name) == LET held == TypedComputed(s, cx, ask.target, name) IN [name |-> name, value |-> held.v, isRaw |-> held.isRaw]
      names == SetToSeqFrom(Range(definition.styles), <<>>)
      styles == SelectSeq([i \in DOMAIN names |-> Held(names[i])], LAMBDA one : one.value # Absent)
      look == [name |-> ask.name, sides |-> ask.sides, args |-> [i \in DOMAIN ask.args |-> CssRawText(ask.args[i])], styles |-> styles]
      painted == WebSlotOr(s, doc, "painted", <<>>)
      isKnown == IF ask.key \in DOMAIN painted THEN painted[ask.key].look = look ELSE FALSE
      Noted(seen) == SetSlots(s, doc, [painted |-> (ask.key :> [look |-> seen, holder |-> Null]) @@ painted])
  IN IF ask.name \notin DOMAIN known THEN s ELSE IF ~isFit THEN Noted(Absent) ELSE IF isKnown THEN s ELSE WebInPage(Noted(look), id, LAMBDA t : [s |-> PaintCall(t, scope, doc, ask.key, look)]).s
\* Invokes a paint callback, whose exceptions make the image invalid without a report.
PaintCall(s, scope, doc, key, look) ==
  LET name == look.name
      definition == WorkletDefinitions(s, scope)[name]
      begun == WebEnterScript(s)
      built == IF definition.instance # Null THEN Ok(begun, definition.instance) ELSE Construct(begun, definition.class, <<>>, definition.class)
      kept == WorkletDefine(built.s, scope, name, IF IsAbrupt(built) THEN [definition EXCEPT !.isBroken = TRUE] ELSE [definition EXCEPT !.instance = Val(built)]).s
      sides == <<PaintPixels(look.sides[1]), PaintPixels(look.sides[2])>>
      whole == [i \in 1..2 |-> CanvasWhole(MathRound(sides[i]))] \o <<>>
      holder == WebAlloc(kept, "OffscreenCanvas", [sides |-> whole])
      context == WebAlloc(holder.s, "PaintRenderingContext2D", [canvas |-> holder.v, settings |-> definition.settings] @@ CanvasFresh)
      ready == CanvasPutOn(context.s, holder.v, [mode |-> "2d", context |-> context.v, image |-> CanvasImage(whole[1], whole[2], [CanvasPlain EXCEPT !.isOpaque = definition.settings["alpha"] # True])])
      size == WebAlloc(ready, "PaintSize", [width |-> Num(sides[1]), height |-> Num(sides[2])])
      map == WebAlloc(size.s, "StylePropertyMapReadOnly", [styles |-> look.styles])
      given == TypedEach(map.s, look.args, LAMBDA t, text : TypedOf(t, N("--argument"), text, TRUE, FALSE))
      args == CreateArrayFromList(given.s, given.v)
      called == Call(args.s, definition.paint, Val(built), <<context.v, size.v, map.v, Val(args)>>)
      shown == IF IsAbrupt(called) THEN called.s ELSE SetSlots(called.s, doc, [painted |-> [Slots(called.s, doc).painted EXCEPT ![key].holder = holder.v]])
  IN IF definition.isBroken THEN s ELSE WebLeaveScript(Ok(IF IsAbrupt(built) THEN kept ELSE shown, Undefined)).s
