\* The geolocation element (https://wicg.github.io/PEPC/geolocation-element.html) and the install element (https://wicg.github.io/install-element/).
\* A page's gates are those elements in it, in the order they came. An element's slot blockers has records [reason, until], with until Absent for as long
\* as the reason holds, seen is where it was last found, and told what the page last heard. The host's user closes a prompt for a permission without a choice.
\* The host has no place for web applications, so an installation that everything else allows is aborted.
GateNames == {N("geolocation"), N("install")}
GateOrder == <<N("type_invalid"), N("illegal_subframe"), N("unsuccessful_registration"), N("recently_attached"), N("intersection_changed"), N("intersection_out_of_viewport_or_clipped"), N("intersection_occluded_or_distorted"), N("style_invalid")>>
GateHidden == {N("intersection_out_of_viewport_or_clipped"), N("intersection_occluded_or_distorted")}
GateIs(s, element, name) == O(s, element).slots.local = name
GateClock(s, element) == LET id == WebPageOfNode(s, element) IN IF id = 0 THEN PosZero ELSE WebInPage(s, id, LAMBDA t : [s |-> t, v |-> WebNowNumber(t)]).v
GateContext(s, element) ==
  LET id == WebPageOfNode(s, element) IN
  CASE ~GateIs(s, element, N("install")) \/ id = 0 -> <<>> [] ~PolicyAllows(s, id, N("web-app-installation")) -> N("illegal_subframe") [] WebPageAt(s, id).flags # {} -> N("illegal_sandbox")
    [] WebPageAt(s, id).container # Null -> N("illegal_subframe") [] OTHER -> <<>>
\* The reason that an element can't be activated for, or no units.
GateReason(s, element) ==
  LET now == GateClock(s, element)
      IsNow(one) == IF one.until = Absent THEN TRUE ELSE ~NumLess(one.until, now)
      held == SelectSeq(WebSlotOr(s, element, "blockers", <<>>), IsNow)
      reasons == {held[i].reason : i \in DOMAIN held}
      order == SelectSeq(GateOrder, LAMBDA reason : reason \in reasons)
      context == GateContext(s, element)
  IN IF context # <<>> THEN context ELSE IF order = <<>> THEN <<>> ELSE order[1]
\* Tells a page that hasn't heard of an element's state yet.
GateTell(s, element) ==
  LET reason == GateReason(s, element)
      now == [isValid |-> reason = <<>>, reason |-> reason]
      fire == [kind |-> "event", target |-> element, iface |-> "Event", type |-> N("validationstatuschange"), init |-> [bubbles |-> True, cancelable |-> True]]
  IN IF WebSlotOr(s, element, "told", [isValid |-> FALSE, reason |-> <<>>]) = now THEN s ELSE WebAddTimer(SetSlots(s, element, [told |-> now]), PosZero, fire).s
GateWithout(s, element, reason, IsOld(_)) == SelectSeq(O(s, element).slots.blockers, LAMBDA one : one.reason # reason \/ ~IsOld(one.until))
GateAdd(s, element, reason) == SetSlots(s, element, [blockers |-> Append(GateWithout(s, element, reason, LAMBDA until : until = Absent), [reason |-> reason, until |-> Absent])])
GateExpire(s, element, reason) ==
  LET until == NumAdd(GateClock(s, element), NumFromInt(500))
      s1 == SetSlots(s, element, [blockers |-> Append(GateWithout(s, element, reason, LAMBDA old : old # Absent), [reason |-> reason, until |-> until])])
  IN WebAddTimer(s1, NumFromInt(501), [kind |-> "device", step |-> "gate", element |-> element]).s
\* A reason that no longer holds still blocks for a while.
GateDrop(s, element, reason) ==
  LET rest == GateWithout(s, element, reason, LAMBDA until : until = Absent)
  IN IF rest = O(s, element).slots.blockers THEN s ELSE GateExpire(SetSlots(s, element, [blockers |-> rest]), element, reason)
GateFits(s, gates, element) ==
  LET before == SubSeq(gates, 1, WebIndexIn(gates, element) - 1) IN Len(SelectSeq(before, LAMBDA one : O(s, one).slots.local = O(s, element).slots.local)) < 3

GateState(s, element) == LET id == WebPageOfNode(s, element) IN PermissionAt(s, IF id = 0 THEN s.realmId ELSE id, N("geolocation"))
GateOpen(s, element) ==
  LET id == WebPageOfNode(s, element)
      gates == Append(WebPageAt(s, id).gates, element)
      step == WebStep(s, "gateSeen", element)
      made == WebAlloc(step.s, "IntersectionObserver", [realm |-> id])
      options == [root |-> Null, rootMargin |-> SV("-4px"), scrollMargin |-> SV("0px"), threshold |-> [type |-> "sequence", items |-> <<IntV(0), IntV(1)>>], trackVisibility |-> True, delay |-> IntV(100)]
      watching == IntersectionObserver_observe(IntersectionObserver_new(made.s, made.v, <<step.v, options>>).s, made.v, <<element>>)
      s1 == SetSlots(NoteWebPageAt(SetWebState(watching.s, [hasGates |-> TRUE]), id, [gates |-> gates]), element, [blockers |-> <<>>, seen |-> Absent, watcher |-> made.v, initial |-> WebSlotOr(s, element, "initial", GateState(s, element))])
      s2 == GateExpire(s1, element, N("recently_attached"))
      s3 == GateTell(IF GateFits(s2, gates, element) THEN s2 ELSE GateAdd(s2, element, N("unsuccessful_registration")), element)
      isEager == GateIs(s, element, N("geolocation")) /\ WebHasAttr(s, element, N("autolocate")) /\ GateState(s, element) = N("granted")
  IN IF id = 0 THEN s ELSE IF isEager THEN GateLocate(s3, element) ELSE s3
\* Nodes that leave a page take their gates along, which can make room for others.
GateClose(s, nodes) ==
  LET Leave(t, element) ==
        LET id == WebPageOfNode(t, element)
            rest == SelectSeq(WebPageAt(t, id).gates, LAMBDA one : one # element)
            s1 == IntersectionObserver_disconnect(NoteWebPageAt(t, id, [gates |-> rest]), O(t, element).slots.watcher, <<>>).s
        IN GateTell(WebFold(LAMBDA u, one : IF GateFits(u, rest, one) THEN GateDrop(u, one, N("unsuccessful_registration")) ELSE u, s1, rest), element)
  IN WebFold(Leave, s, SelectSeq(nodes, LAMBDA node : WebIsHtml(s, node, GateNames) /\ (LET id == WebPageOfNode(s, node) IN IF id = 0 THEN FALSE ELSE node \in Range(WebPageAt(s, id).gates))))
\* What an element's observer finds. Its thresholds and visibility tell more than the draft's would, which never says that an element is visible.
GateSeen(s, element, entries) ==
  LET list == Val(CreateListFromArrayLike(s, entries, "all"))
      last == O(s, list[Len(list)]).slots
      rect == GeometryRectOf(O(s, last.intersectionRect).slots)
      isWhole == ~NumLess(last.intersectionRatio.value, OneNum)
      reason == IF isWhole THEN N("intersection_occluded_or_distorted") ELSE N("intersection_out_of_viewport_or_clipped")
      other == IF isWhole THEN N("intersection_out_of_viewport_or_clipped") ELSE N("intersection_occluded_or_distorted")
      isClear == isWhole /\ last.isVisible = True
      s1 == IF isClear THEN WebFold(LAMBDA t, one : GateDrop(t, element, one), s, SetToSeqFrom(GateHidden, <<>>)) ELSE GateAdd(GateDrop(s, element, other), element, reason)
      s2 == IF rect = O(s, element).slots.seen THEN s1 ELSE GateExpire(SetSlots(s1, element, [seen |-> rect]), element, N("intersection_changed"))
  IN IF WebPageOfNode(s, element) = 0 THEN s ELSE GateTell(s2, element)
\* The properties that a page can set on an element (§4.4.3). A script's bottom counts as an equivalent of the ones listed.
GateStyles ==
  {N("align-self"), N("anchor-name"), N("appearance"), N("aspect-ratio"), N("background-color"), N("border-bottom-color"), N("border-bottom-style"), N("border-bottom-width"),
    N("border-left-color"), N("border-left-style"), N("border-left-width"), N("border-right-color"), N("border-right-style"), N("border-right-width"), N("border-top-color"),
    N("border-top-style"), N("border-top-width"), N("bottom"), N("box-sizing"), N("clear"), N("color"), N("color-scheme"), N("contain-intrinsic-height"), N("contain-intrinsic-width"),
    N("container-name"), N("container-type"), N("counter-increment"), N("counter-reset"), N("counter-set"), N("cursor"), N("display"), N("flex-basis"), N("flex-grow"), N("flex-shrink"),
    N("float"), N("font-feature-settings"), N("font-kerning"), N("font-optical-sizing"), N("font-size"), N("font-stretch"), N("font-style"), N("font-synthesis-small-caps"),
    N("font-synthesis-style"), N("font-synthesis-weight"), N("font-weight"), N("forced-color-adjust"), N("height"), N("isolation"), N("justify-self"), N("left"), N("letter-spacing"),
    N("line-height"), N("max-height"), N("max-width"), N("min-height"), N("min-width"), N("opacity"), N("order"), N("orphans"), N("outline-color"), N("outline-offset"), N("outline-style"),
    N("outline-width"), N("overflow-anchor"), N("overscroll-behavior-x"), N("overscroll-behavior-y"), N("padding-bottom"), N("padding-left"), N("padding-right"), N("padding-top"), N("page"),
    N("position"), N("position-anchor"), N("right"), N("ruby-position"), N("scroll-margin-bottom"), N("scroll-margin-left"), N("scroll-margin-right"), N("scroll-margin-top"),
    N("scroll-padding-bottom"), N("scroll-padding-left"), N("scroll-padding-right"), N("scroll-padding-top"), N("text-emphasis-color"), N("text-emphasis-style"), N("text-rendering"),
    N("text-shadow"), N("text-spacing-trim"), N("text-transform"), N("text-wrap-mode"), N("top"), N("user-select"), N("vertical-align"), N("visibility"), N("white-space-collapse"), N("width"),
    N("will-change"), N("word-spacing"), N("x"), N("y"), N("z-index")}
GateIsStyled(s, target) == IF WebState(s).hasGates THEN target.pseudo = <<>> /\ WebIsHtml(s, target.node, GateNames) ELSE FALSE
\* An element's computed value for a property, within its bounds. A width's bounds depend on the width of its contents.
GateStyle(s, cx, target, name, candidates) ==
  LET allowed == IF name \in GateStyles THEN candidates ELSE SelectSeq(candidates, LAMBDA one : one.origin = 0)
      moves == IF name \in GateStyles THEN MotionOn(cx, target, name) ELSE <<>>
      steady == CssValued(s, cx, target, name, CssSettled(s, cx, target, allowed))
      v == IF moves = <<>> THEN steady ELSE MotionComputed(s, cx, target, name, allowed, moves, steady)
      Of(other) == CssComputed(s, cx, target, other)
      Text(text) == CssComputedText(s, cx, target, name, text, Absent)
      isPlain == Of(N("height")) # N("auto")
      isWide == Of(N("width")) # N("auto")
      isEdged == GateIsPlain(s, cx, target.node) /\ \A side \in {N("top"), N("right"), N("bottom"), N("left")} : ~NumLess(CssPixelsOf(Of(N("border-") \o side \o N("-width"))), OneNum)
  IN CASE name = N("outline-offset") -> Text(N("max(0px, ") \o v \o N(")"))
       [] name = N("font-weight") -> Text(N("max(200, ") \o v \o N(")"))
       [] name = N("word-spacing") -> IF v = N("normal") THEN v ELSE Text(N("clamp(0px, ") \o v \o N(", 0.5em)"))
       [] name = N("letter-spacing") -> IF v = N("normal") THEN v ELSE Text(N("clamp(-0.05em, ") \o v \o N(", 0.2em)"))
       [] name = N("min-height") -> IF v = N("auto") THEN Text(N("1em")) ELSE IF WebHasNone(v, 48..57) THEN v ELSE Text(N("max(1em, ") \o v \o N(")"))
       [] name = N("max-height") -> IF v = N("none") THEN Text(N("3em")) ELSE IF WebHasNone(v, 48..57) THEN v ELSE Text(N("min(3em, ") \o v \o N(")"))
       [] name = N("min-width") -> IF WebHasNone(v, 48..57) THEN v ELSE Text(N("calc-size(fit-content, min(size, ") \o v \o N("))"))
       [] name = N("max-width") -> IF isEdged THEN v ELSE IF WebHasNone(v, 48..57) THEN Text(N("calc-size(fit-content, 3 * size)")) ELSE Text(N("calc-size(fit-content, min(3 * size, ") \o v \o N("))"))
       [] name \in {N("border-top-width"), N("border-right-width"), N("border-bottom-width"), N("border-left-width")} -> Text(N("min(1em, ") \o v \o N(")"))
       [] name = N("font-style") -> IF v = N("italic") THEN v ELSE N("normal")
       [] name = N("display") -> IF v = N("none") THEN v ELSE N("inline-block")
       [] name = N("cursor") -> IF v = N("not-allowed") THEN v ELSE N("pointer")
       [] name = N("padding-top") -> IF isPlain THEN v ELSE Text(N("max(1em, ") \o v \o N(")"))
       [] name = N("padding-bottom") -> IF isPlain THEN v ELSE Of(N("padding-top"))
       [] name = N("padding-left") -> IF isWide THEN v ELSE Text(N("min(5em, ") \o v \o N(")"))
       [] name = N("padding-right") -> IF isWide THEN v ELSE Of(N("padding-left"))
       [] OTHER -> v
\* Whether an element's text stands out from its background (§4.4.1).
GateIsPlain(s, cx, element) ==
  LET Of(name) == CssComputed(s, cx, CssPlainTarget(element), name)
      ink == CanvasColorOf(s, Null, Of(N("color")))
      paper == CanvasColorOf(s, Null, Of(N("background-color")))
      Light(color) == LET y == CssConverted(color, N("xyz-d65")).c[2] IN NumAdd(IF y = Absent THEN PosZero ELSE y, StrToNum(N("0.05")))
      one == Light(ink)
      two == Light(paper)
      three == NumFromInt(3)
  IN ink.alpha = OneNum /\ paper.alpha = OneNum /\ (~NumLess(one, NumMul(three, two)) \/ ~NumLess(two, NumMul(three, one)))
\* Looks at the styles of the elements in each page once a frame.
GateLook(s) ==
  LET Look(t, element) ==
        LET got == ViewOf(t, element)
            size == CssFontSize(got.s, got.cx, CssPlainTarget(element))
            isPlain == IF got.own = <<>> THEN TRUE ELSE GateIsPlain(got.s, got.cx, element) /\ ~NumLess(size, NumFromInt(13)) /\ ~NumLess(NumFromInt(32), size)
            next == IF isPlain THEN GateDrop(got.s, element, N("style_invalid")) ELSE GateAdd(got.s, element, N("style_invalid"))
        IN IF isPlain = (\A i \in DOMAIN O(t, element).slots.blockers : O(t, element).slots.blockers[i] # [reason |-> N("style_invalid"), until |-> Absent]) THEN got.s ELSE GateTell(next, element)
      Page(t, id) == IF WebPageAt(t, id).isClosed THEN t ELSE IF WebPageAt(t, id).gates = <<>> THEN t ELSE WebInPage(t, id, LAMBDA u : [s |-> WebFold(Look, u, WebPageAt(u, id).gates)]).s
  IN IF WebState(s).hasGates THEN WebFold(Page, s, [id \in 1..Len(s.realms) |-> id] \o <<>>) ELSE s

GateEvent(s, element, type) == WebAddTimer(s, PosZero, [kind |-> "event", target |-> element, iface |-> "Event", type |-> type, init |-> [bubbles |-> True, cancelable |-> True]]).s
\* Asks for a position, or for every one with the attribute watch. An element has one watch at a time.
GateLocate(s, element) ==
  LET navigator == Window_get_navigator(s, Intrinsic(s, "GlobalObject"))
      geo == Navigator_get_geolocation(navigator.s, Val(navigator))
      found == WebStep(geo.s, "gateFound", element)
      missed == WebStep(found.s, "gateMissed", element)
      asked == <<found.v, missed.v, [enableHighAccuracy |-> True, timeout |-> IntV(1000000000), maximumAge |-> IntV(0)]>>
      old == WebSlotOr(s, element, "watching", Absent)
      cleared == IF old = Absent THEN missed.s ELSE Geolocation_clearWatch(missed.s, Val(geo), <<old>>).s
      watched == Geolocation_watchPosition(cleared, Val(geo), asked)
  IN IF WebHasAttr(s, element, N("watch")) THEN SetSlots(watched.s, element, [watching |-> Val(watched)]) ELSE Geolocation_getCurrentPosition(missed.s, Val(geo), asked).s
GateFound(s, element, position, error) == WebFire(SetSlots(s, element, [position |-> position, error |-> error]), element, N("location")).s
GatePress(s, element, event) ==
  LET state == GateState(s, element) IN
  IF ~O(s, event).slots.isTrusted \/ GateReason(s, element) # <<>> THEN s ELSE IF GateIs(s, element, N("install")) THEN GateInstall(s, element)
  ELSE IF state = N("prompt") THEN GateEvent(s, element, N("promptdismiss")) ELSE GateLocate(GateEvent(s, element, N("promptaction")), element)
HTMLGeolocationElement_get_position(s, this) == Ok(s, WebSlotOr(s, this, "position", Null))
HTMLGeolocationElement_get_error(s, this) == Ok(s, WebSlotOr(s, this, "error", Null))
ActivationBlockersMixin_get_isValid(s, this) == Ok(s, Bool(GateReason(s, this) = <<>>))
ActivationBlockersMixin_get_invalidReason(s, this) == Ok(s, Str(GateReason(s, this)))
PowerfulFeatureObserver_get_initialPermissionStatus(s, this) == Ok(s, Str(WebSlotOr(s, this, "initial", GateState(s, this))))
PowerfulFeatureObserver_get_permissionStatus(s, this) == Ok(s, Str(GateState(s, this)))
HTMLInstallElement_get_isValid(s, this) == ActivationBlockersMixin_get_isValid(s, this)
HTMLInstallElement_get_invalidReason(s, this) == ActivationBlockersMixin_get_invalidReason(s, this)

\* Web Install. A request is [page, url, identity], with url Absent for the current document's application.
GateIsEligible(s, id) == LET page == WebPageAt(s, id) IN ~page.isClosed /\ page.container = Null /\ page.flags = {} /\ PolicyAllows(s, id, N("web-app-installation"))
\* The address that some text gives a page, or Absent.
GateUrl(s, text) == LET units == WebStrip(text) IN IF units = <<>> THEN Absent ELSE LET parsed == WebParseUrl(units, WebBaseUrl(s, WebPage(s).document)) IN IF parsed.ok THEN parsed.url ELSE Absent
GateLinked(s) ==
  LET links == SelectSeq(WebDescendants(s, WebPage(s).document), LAMBDA node : WebIsHtml(s, node, {N("link")}) /\ N("manifest") \in SheetRels(s, node) /\ WebHasAttr(s, node, N("href")))
  IN IF links = <<>> THEN Absent ELSE GateUrl(s, WebAttrOf(s, links[1], N("href")))
\* Whether a manifest describes an application that can be installed (§5.5 and §5.7).
GateIsWell(request, manifest, home) ==
  LET Text(object, name) ==
        LET found == SelectSeq(object.members, LAMBDA one : one[1] = name)
            node == found[Len(found)][2]
        IN IF found = <<>> THEN <<>> ELSE IF node.type # "value" THEN <<>> ELSE IF IsString(node.value) THEN node.value.value ELSE <<>>
      start == WebParseUrl(Text(manifest, N("start_url")), home)
      identity == WebParseUrl(Text(manifest, N("id")), start.url)
      icons == SelectSeq(manifest.members, LAMBDA one : one[1] = N("icons"))
      IsIcon(icon) ==
        LET purpose == WebSplit(WebLower(Text(icon, N("purpose"))), 1, 1, <<>>) IN
        IF icon.type # "object" THEN FALSE ELSE Text(icon, N("src")) # <<>> /\ WebParseUrl(Text(icon, N("src")), home).ok /\ (purpose = <<>> \/ N("any") \in Range(purpose))
      hasIcon == IF icons = <<>> THEN FALSE ELSE LET list == icons[Len(icons)][2] IN IF list.type # "array" THEN FALSE ELSE \E i \in DOMAIN list.items : IsIcon(list.items[i])
      isNamed == WebStrip(Text(manifest, N("name"))) # <<>> \/ WebStrip(Text(manifest, N("short_name"))) # <<>>
  IN IF Text(manifest, N("start_url")) = <<>> \/ Text(manifest, N("id")) = <<>> \/ ~start.ok THEN FALSE ELSE IF ~identity.ok \/ ~NetIsSame(start.url, home) THEN FALSE
     ELSE NetIsSame(identity.url, start.url) /\ isNamed /\ hasIcon /\ (request.identity = Absent \/ (IF request.identity = Absent THEN TRUE ELSE WebWriteUrlWithout(request.identity) = WebWriteUrlWithout(identity.url)))
\* Runs a request, as [s, isInvalid, ready].
GateRun(s, request) ==
  LET url == IF request.url = Absent THEN GateLinked(s) ELSE request.url
      options == [mode |-> N("no-cors"), credentials |-> N("omit"), referrer |-> <<>>, policy |-> N("no-referrer"), destination |-> N("manifest"), integrity |-> <<>>, redirect |-> IF request.url = Absent THEN N("follow") ELSE N("error")]
      got == ScriptSend(s, [isUnserved |-> TRUE] @@ ScriptQuery(s, url, options), WebState(s).time)
      mime == FetchMime(got.r.list)
      isJson == IF mime = Absent THEN FALSE ELSE ScriptIsJson(MimeEssence(mime))
      read == ParseJSON(WebUtf8Decode(got.r.bytes))
      isWell == IF got.r = Absent THEN FALSE ELSE IF got.r.status \notin 200..299 \/ ~isJson \/ read = None THEN FALSE ELSE IF read.type # "object" THEN FALSE ELSE GateIsWell(request, read, IF request.url = Absent THEN WebPageUrl(s) ELSE url)
  IN IF url = Absent THEN [s |-> s, isInvalid |-> TRUE, ready |-> WebState(s).time] ELSE IF request.url # Absent /\ ~NetIsSafeOrigin(url) THEN [s |-> s, isInvalid |-> TRUE, ready |-> WebState(s).time]
     ELSE [s |-> got.s, isInvalid |-> ~isWell, ready |-> got.ready]
GateFinish(s, request, more) ==
  LET ran == GateRun(NoteWebPageAt(s, s.realmId, [isInstalling |-> TRUE]), request)
      task == more @@ [kind |-> "device", step |-> "gateDone", isLast |-> TRUE, isInvalid |-> ran.isInvalid]
  IN IF WebPage(s).isInstalling THEN WebAddTimer(s, PosZero, [task EXCEPT !.isLast = FALSE, !.isInvalid = FALSE]).s ELSE WebAddTimer(ran.s, NumFromInt(LayoutMax(ran.ready - WebState(s).time, 0)), task).s
GateDone(s, task) ==
  LET s1 == IF task.isLast THEN NoteWebPageAt(s, s.realmId, [isInstalling |-> FALSE]) ELSE s
      e == IF task.isInvalid THEN WebException(s1, "DataError", WebExceptionNames["DataError"]) ELSE WebException(s1, "AbortError", WebExceptionNames["AbortError"])
  IN IF task.element # Null THEN WebFireWith(s1, task.element, "InstallResultEvent", N("installresult"), [bubbles |-> True, result |-> IF task.isInvalid THEN SV("invalid-data") ELSE SV("aborted")]).s ELSE StreamReject(e.s, task.promise, e.v)
GateInstall(s, element) ==
  LET manifest == WebAttrOrAbsent(s, element, N("manifest"))
      identity == WebAttrOrAbsent(s, element, N("manifestid"))
      url == IF manifest = Absent THEN Absent ELSE GateUrl(s, manifest)
      id == IF identity = Absent THEN Absent ELSE GateUrl(s, identity)
      isBad == (manifest # Absent /\ url = Absent) \/ (identity # Absent /\ (id = Absent \/ manifest = Absent))
      done == [element |-> element, promise |-> Null]
  IN IF ~GateIsEligible(s, WebPageOfNode(s, element)) THEN s ELSE IF isBad THEN WebAddTimer(s, PosZero, done @@ [kind |-> "device", step |-> "gateDone", isLast |-> FALSE, isInvalid |-> TRUE]).s ELSE GateFinish(s, [url |-> url, identity |-> id], done)
Navigator_install(s, this, a) ==
  LET id == s.realmId
      page == WebPageAt(s, id)
      options == IF a = <<>> THEN Absent ELSE a[1]
      s1 == UserConsume(s, id)
      given == IF options = Absent THEN Absent ELSE WebFieldOr(options, "manifestId", Null)
      url == IF options = Absent THEN Absent ELSE GateUrl(s, options["manifest"].value)
      identity == IF given \in {Absent, Null} THEN Absent ELSE GateUrl(s, given.value)
      promise == StreamNewPromise(s1)
  IN IF page.isClosed THEN WebRejectedWith(s, "InvalidStateError") ELSE IF ~PolicyAllows(s, id, N("web-app-installation")) \/ page.flags # {} THEN WebThrow(s, "SecurityError") ELSE IF ~GateIsEligible(s, id) THEN WebThrow(s, "InvalidStateError")
     ELSE IF ~UserIsActive(s, id) THEN WebThrow(s, "NotAllowedError") ELSE IF options # Absent /\ (url = Absent \/ (given \notin {Absent, Null} /\ identity = Absent)) THEN ThrowTypeError(s1)
     ELSE Ok(GateFinish(promise.s, [url |-> url, identity |-> identity], [element |-> Null, promise |-> promise.v]), promise.v)

\* The user turns down an install prompt, and no browser that isn't told to install fires this event (Manifest Incubations).
BeforeInstallPromptEvent_new(s, this, a) == LET promise == StreamNewPromise(s) IN WebEventNew(SetSlots(promise.s, this, [answer |-> promise.v]), this, a)
BeforeInstallPromptEvent_prompt(s, this, a) ==
  LET slots == O(s, this).slots
      e == WebException(s, "NotAllowedError", WebExceptionNames["NotAllowedError"])
      told == IF slots.isTrusted THEN LET made == WebRecord(s, <<<<SV("userChoice"), SV("dismissed")>>>>) IN DeviceAfter(made.s, slots.answer, made.v) ELSE StreamReject(e.s, slots.answer, e.v)
  IN Ok(IF StreamIsPending(s, slots.answer) THEN told ELSE s, slots.answer)
