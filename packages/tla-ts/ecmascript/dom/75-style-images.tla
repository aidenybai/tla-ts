\* The images that styles load (CSS Images 4, fetching an external image for a stylesheet). An element without a box
\* loads none. The agent's hasDrawings says whether any style may name one, and a page's drawn holds what it asked for.
\* The properties that ask with CORS: two of images (CSS Masking 1 §7.1 and CSS Shapes 1 §3), and those that refer to an
\* element of a document (SVG 2 §16.1.7.2).
DrawnReferring == {N("fill"), N("stroke"), N("filter"), N("backdrop-filter"), N("clip-path"), N("marker-start"), N("marker-mid"), N("marker-end")}
DrawnShared == {N("mask-image"), N("shape-outside")} \cup DrawnReferring
DrawnNames == {N("background-image"), N("border-image-source"), N("list-style-image"), N("content"), N("cursor")} \cup DrawnShared
DrawnIsInText(units) == \E part \in {N("url("), N("src("), N("image-set(")} : FetchFind(units, part, 1) # 0
\* A longhand of a shorthand with var() has no value of its own yet.
DrawnIsGiven(one) == one.name \in DrawnNames /\ (40 \in Range(one.value) \/ (IF WebFieldOr(one, "from", Absent) = Absent THEN FALSE ELSE 40 \in Range(one.from.value)))
DrawnIsNamed(block) == \E i \in DOMAIN block : DrawnIsGiven(block[i])
\* Whether an attribute with this name gives its element a style that may name an image.
DrawnIsHint(local, value) == local = N("background") \/ (local \in DrawnReferring \cup {N("mask")} /\ DrawnIsInText(value))
DrawnNoticed(s, isNamed) == IF ~isNamed \/ WebState(s).hasDrawings THEN s ELSE SetWebState(s, [hasDrawings |-> TRUE])
\* Notes what the declarations of a block need from later style changes.
DrawnBlock(s, block) ==
  DrawnNoticed(MotionNoticed(AnchorNoticed(RimNoticed(SnapNoticed(SkipNoticed(RareNoticed(s, RareIn(block)), \E i \in DOMAIN block : block[i].name \in SkipNames), \E i \in DOMAIN block : block[i].name \in SnapNames), \E i \in DOMAIN block : block[i].name \in RimNames), \E i \in DOMAIN block : block[i].name \in FallMarks \/ AnchorIsNamed(block[i].value)), MotionIsNamed(block)), \E i \in DOMAIN block : DrawnIsGiven(block[i]) \/ (WebIsCustomStyle(block[i].name) /\ DrawnIsInText(block[i].value)))
DrawnText(s, units) == DrawnNoticed(MotionNoticed(AnchorNoticed(RimNoticed(SnapNoticed(SkipNoticed(RareNoticed(s, RareInText(units)), \E name \in {N("content-visibility"), N("contain-intrinsic"), N("position-try")} : FetchFind(units, name, 1) # 0), \E name \in SnapNames : FetchFind(units, name, 1) # 0), RimIsInText(units)), AnchorIsNamed(units) \/ FetchFind(units, N("position-"), 1) # 0), MotionIsInText(units)), DrawnIsInText(units))

\* The addresses in a value's tokens as [url, mods], where a set of images gives the one that this screen's density takes.
DrawnIn(tokens) ==
  ConcatMap(tokens, LAMBDA token :
    LET part == CssUrlPart(token) IN
    IF token.t \notin {"url", "function"} THEN <<>>
    ELSE IF part # Absent THEN IF part.v = <<>> THEN <<>> ELSE IF part.v[1] = 35 THEN <<>> ELSE <<[url |-> part.v, mods |-> CssModifiersOf(token)]>>
    ELSE IF WebLower(token.v) \in {N("image-set"), N("-webkit-image-set")} THEN DrawnIn(DrawnBest(token)) ELSE DrawnIn(token.args))
DrawnBest(token) == LET chosen == DrawnChosen(token) IN IF chosen = Absent THEN <<>> ELSE <<chosen.token>>
\* The option of a set that this screen takes, as [token, density], or Absent where none is of a type that's known.
DrawnChosen(token) ==
  LET sides == CssCommas(token.args)
      options == [i \in DOMAIN sides |-> CssNoSpace(sides[i])] \o <<>>
      Named(option, name) == SelectSeq(Tail(option), LAMBDA one : one.t = "function" /\ WebLower(one.v) = name)
      IsKnown(option) ==
        LET types == Named(option, N("type"))
            mime == MimeParse(CssNoSpace(types[1].args)[1].v)
        IN IF option = <<>> THEN FALSE ELSE IF types = <<>> THEN TRUE ELSE IF mime = Absent THEN FALSE ELSE MimeEssence(mime) \in ImageTypes
      known == SelectSeq(options, IsKnown)
      Density(option) ==
        LET sized == SelectSeq(Tail(option), LAMBDA one : one.t = "dimension" \/ (one.t = "function" /\ (IF one.t = "function" THEN WebLower(one.v) \in CssMathNames ELSE FALSE))) IN
        CASE sized = <<>> -> OneNum
          [] sized[1].t = "function" -> LET n == CssWorkedOut(CssSimplified(CssMathOf(sized[1], "resolution"), CssAbsolute)).n IN IF NumLess(n, PosZero) THEN PosZero ELSE n
          [] OTHER -> DrawnDensity(StrToNum(sized[1].raw), WebLower(sized[1].v))
      IsBetter(i, j) ==
        LET x == Density(known[i])
            y == Density(known[j])
            isEnough == ~NumLess(x, OneNum)
        IN IF isEnough # ~NumLess(y, OneNum) THEN isEnough ELSE IF NumEqual(x, y) THEN i < j ELSE NumLess(x, y) = isEnough
      best == known[CHOOSE i \in DOMAIN known : \A j \in DOMAIN known \ {i} : IsBetter(i, j)]
  IN IF known = <<>> THEN Absent ELSE [token |-> IF best[1].t = "string" THEN [t |-> "url", v |-> best[1].v] ELSE best[1], density |-> Density(best)]
DrawnDensity(number, unit) == CASE unit = N("dpi") -> NumDivide(number, NumFromInt(96)) [] unit = N("dpcm") -> NumDivide(NumMul(number, NumFromInt(254)), NumFromInt(9600)) [] OTHER -> number

\* The sheet from another address that has a base, or Absent for the document's own styles.
DrawnSheet(s, sheets, base) ==
  LET sheet == Head(sheets)
      rules == O(s, sheet).slots.rules
      inner == ConcatMap(rules, LAMBDA rule : LET slots == O(s, rule).slots IN IF slots.k = "import" /\ slots.imported # Null THEN <<slots.imported>> ELSE <<>>)
  IN IF sheets = <<>> THEN Absent ELSE IF O(s, sheet).slots.href # Null /\ O(s, sheet).slots.base = base THEN sheet ELSE DrawnSheet(s, inner \o Tail(sheets), base)
\* The referrer and policy of what a sheet asks for (Referrer Policy §4.5).
DrawnFrom(s, sheet) ==
  LET sent == IF sheet = Absent THEN Absent ELSE WebSlotOr(s, sheet, "sent", Absent) IN
  IF sheet = Absent THEN [policy |-> <<>>, referrer |-> N("about:client")]
  ELSE [policy |-> IF sent = Absent THEN <<>> ELSE sent.policy, referrer |-> IF O(s, sheet).slots.href = Null THEN N("about:client") ELSE IF sent = Absent THEN WebWriteUrl(CssBaseOf(s, sheet)) ELSE sent.url]

\* Asks for the images of the styles that may have changed: those of the touched nodes, or all if there are none.
DrawnLoaded(s, doc, touched) ==
  IF ~WebState(s).hasDrawings \/ WebDocumentElement(s, doc) = Null THEN s
  ELSE WebInPage(s, WebPageOf(s, doc), LAMBDA t : [s |-> DrawnAsk(t, doc, touched)]).s
DrawnAsk(s, doc, touched) ==
  LET root == WebDocumentElement(s, doc)
      trees == LayoutTrees(s, root)
      ready == CssReadyFor(s, root, trees)
      named == MotionNarrowed(ready.cx, DrawnIsNamed)
      isWide == \E tree \in DOMAIN ready.cx.laid : \E i \in DOMAIN ready.cx.laid[tree].entries : MotionIsWide(ready.cx.laid[tree].entries[i])
      nodes == IF touched = {} \/ isWide THEN WebIncludingDescendants(s, root) ELSE MotionScope(s, touched)
      Targets(node) ==
        LET list == MotionTargets(s, named, node, DrawnIsNamed)
            own == [node |-> node, pseudo |-> <<>>]
            attrs == O(s, node).slots.attrs
        IN IF (\E i \in DOMAIN attrs : attrs[i].ns = Null /\ DrawnIsHint(attrs[i].local, attrs[i].value)) /\ own \notin Range(list) THEN <<own>> \o list ELSE list
      targets == ConcatMap(nodes, LAMBDA node : IF WebIs(s, node, "Element") THEN Targets(node) ELSE <<>>)
      asks == ConcatMap(targets, LAMBDA target : DrawnOf(ready.s, ready.cx, target))
      sheets == ConcatMap(SetToSeqFrom({doc} \cup trees, <<>>), LAMBDA tree : CssSheets(ready.s, tree).v \o CssAdopted(ready.s, tree))
  IN IF asks = <<>> THEN s ELSE WebFold(LAMBDA t, ask : DrawnFetch(t, doc, sheets, ask), ready.s, asks)
\* What a target's styles ask for, as [url, mods, name, base, isBody], where isBody tells of the background attribute.
DrawnOf(s, cx, target) ==
  LET known == MotionKnow(s, cx, target)
      ground == IF target.pseudo = <<>> /\ WebIsHtml(s, target.node, {N("body")}) THEN WebAttrOf(s, target.node, N("background")) ELSE <<>>
      Of(name) ==
        LET won == CssSettled(s, known, target, CssCandidates(CssMatchesOf(s, known, target), {name}))
            parts == DrawnIn(CssTokensOf(CssValued(s, known, target, name, won))) IN
        IF won = Absent THEN <<>> ELSE IF ~\E i \in DOMAIN won.value : won.value[i] = 40 THEN <<>>
        ELSE [i \in DOMAIN parts |-> [name |-> name, base |-> won.base, isBody |-> ground # <<>> /\ name = N("background-image") /\ parts[i].url = WebWriteUrl(WebEncodingParse(s, O(s, target.node).slots.doc, ground).url)] @@ parts[i]]
  IN IF ~CssIsShown(s, known, target) \/ (target.pseudo # <<>> /\ ~MotionIsMade(s, known, target)) THEN <<>> ELSE ConcatMap(SortCodeUnits(DrawnNames), Of)
DrawnFetch(s, doc, sheets, ask) ==
  LET isShared == ask.name \in DrawnShared
      key == <<ask.url, isShared, ask.mods>>
      url == WebParseUrl(ask.url, WebBaseUrl(s, doc))
      isHere == ask.name \in DrawnReferring /\ (IF url.ok THEN WebWriteUrlWithout(url.url) = WebWriteUrlWithout(WebPageUrl(s)) ELSE FALSE)
      sheet == DrawnSheet(s, sheets, ask.base)
      options == [mode |-> IF isShared THEN N("cors") ELSE N("no-cors"), credentials |-> IF isShared THEN N("same-origin") ELSE N("include"), integrity |-> <<>>, destination |-> N("image")] @@ DrawnFrom(s, sheet)
      now == WebState(s).time
      isClean == IF sheet = Absent THEN TRUE ELSE O(s, sheet).slots.isClean
      next == WebNextId(SetWebPage(s, [drawn |-> WebPage(s).drawn \cup {key}]))
      got == ScriptTimed(ScriptGet(next.s, url.url, CssRequested(options, ask.mods), now), url.url, IF ask.isBody THEN N("body") ELSE IF isClean THEN N("css") ELSE Absent, now, FALSE)
      delay == [element |-> doc, image |-> next.v]
  IN IF key \in WebPage(s).drawn \/ ~url.ok \/ isHere THEN s
     ELSE WebAddTimer(SetWebPage(got.s, [delays |-> WebPage(got.s).delays \cup {delay}]), NumFromInt(got.ready - now), [kind |-> "drawn", isFlowing |-> ask.name \in {N("content"), N("list-style-image"), N("shape-outside")}, refers |-> IF ask.name \in DrawnReferring \cup {N("mask-image")} /\ WebUrlPart(url.url.fragment) # <<>> THEN WebWriteUrlWithout(url.url) ELSE Absent, delay |-> delay, url |-> WebWriteUrl(url.url), r |-> got.r]).s
\* Keeps an image that came, for the paints that are timed, and the document that a reference to an element needs.
DrawnGot(s, task) ==
  LET isNew == task.refers # Absent /\ task.r # Absent /\ task.refers \notin DOMAIN WebPage(s).referred
      made == IF isNew THEN OuterParse(s, task.r) ELSE [s |-> s, v |-> Null]
      held == IF made.v = Null THEN made.s ELSE SetWebPage(made.s, [referred |-> (task.refers :> made.v) @@ WebPage(made.s).referred])
      noted == IF task.r = Absent THEN held ELSE FilmNoted(held, [isVector |-> FALSE, bytes |-> task.r.bytes])
      came == SetWebPage(noted, [delays |-> WebPage(noted).delays \ {task.delay}])
      kept == SetWebPage(came, [pictures |-> (task.url :> [at |-> WebNowNumber(s), r |-> task.r]) @@ WebPage(came).pictures])
  IN IF task.r = Absent THEN came ELSE IF WebState(s).isTiming \/ task.isFlowing \/ made.v # Null THEN SetWebState(kept, [layouts |-> <<>>]) ELSE kept
