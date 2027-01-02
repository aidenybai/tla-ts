\* The methods that insert HTML as it streams in (HTML §8.5.4). Each has a parser of a fragment on a document of its own, whose slots are
\* parser, writable (the stream), closing (the promise of its close, or Undefined), error (what ended it, or Empty), later (what
\* came while the parser ran a script), at (where its nodes go) and home (the page of the context's document).
InsertionStart(s, target, child, options, isSafe) ==
  LET context == IF WebIs(s, target, "Element") THEN target ELSE WebLink(s, target, "host")
      slots == O(s, context).slots
      home == WebPageOf(s, slots.doc)
      config == SanitizerFrom(s, options, isSafe)
      runs == SanitizerRuns(s, options)
      at == [parent |-> target, child |-> child]
      h == [HtmlFragmentParser(config.s, target, at, TRUE, Val(config)) EXCEPT !.isLive = TRUE, !.runs = IF runs THEN slots.doc ELSE Null]
      Run(op) == [kind |-> "markup", op |-> op, doc |-> h.doc]
      stream == WritableCreate(h.s, StreamNone, Run("write"), Run("close"), Run("abort"), OneNum, Absent)
      s1 == MarkupKeep(SetSlots(stream.s, h.doc, [writable |-> stream.v, closing |-> Undefined, error |-> Empty, later |-> <<>>, at |-> at, home |-> home]), h.doc, [MarkupStart(h) EXCEPT !.isCreated = TRUE])
      s2 == SetSlots(s1, slots.doc, [insertions |-> Append(WebSlotOr(s1, slots.doc, "insertions", <<>>), h.doc)])
  IN CASE slots.local = N("script") /\ slots.ns \in {WebHtmlNamespace, SanitizerSvg} -> WebThrow(s, "NotSupportedError")
       [] "page" \in DOMAIN O(s, slots.doc).slots /\ home = 0 -> WebThrow(s, "InvalidStateError")
       [] IsAbrupt(config) -> config
       [] OTHER -> Ok(s2, stream.v)
\* Stops a parser, whose open scripts then never run.
InsertionStop(s, doc) ==
  LET p == MarkupParser(s, doc)
      scripts == SelectSeq(p.h.stack, LAMBDA entry : WebIsScript(s, entry.el))
      s1 == WebFold(LAMBDA t, entry : SetSlots(t, entry.el, [isStarted |-> TRUE]), s, scripts)
      open == SelectSeq(p.h.stack, LAMBDA entry : entry.tag \in {"select", "option", "style", "video", "audio"})
      s2 == WebParsedEach(s1, [i \in DOMAIN open |-> open[Len(open) - i + 1].el])
  IN IF p = Absent THEN s ELSE MarkupKeep(SetSlots(s2, doc, [isStopped |-> TRUE]), doc, [p EXCEPT !.h.isDone = TRUE, !.written = <<>>, !.blocking = Absent])
InsertionFail(s, doc, name) ==
  LET slots == O(s, doc).slots
      e == WebInPage(s, slots.home, LAMBDA t : WebException(t, name, <<>>))
      s1 == SetSlots(e.s, doc, [error |-> e.v, closing |-> Undefined])
      s2 == WritableFail(s1, Slots(s1, slots.writable).controller, e.v)
      s3 == IF slots.closing = Undefined THEN s2 ELSE StreamReject(s2, slots.closing, e.v)
  IN IF slots.error # Empty \/ slots.parser = Absent THEN s ELSE InsertionStop(s3, doc)
InsertionCheck(s, doc) == LET at == O(s, doc).slots.at IN IF HtmlIsAway(s, at) THEN InsertionFail(s, doc, "HierarchyRequestError") ELSE s
InsertionLost(s, doc) == IF WebSlotOr(s, doc, "isLost", FALSE) THEN InsertionFail(s, doc, "HierarchyRequestError") ELSE s
\* Gives a parser some text, and then what came as it ran.
InsertionFeed(s, doc, units) ==
  LET fed == WebInPage(s, O(s, doc).slots.home, LAMBDA t : [s |-> MarkupFeed(t, doc, units)]).s
      checked == InsertionLost(IF WebSlotOr(fed, doc, "isStopped", FALSE) THEN InsertionStop(fed, doc) ELSE fed, doc)
      later == O(checked, doc).slots.later
      p == MarkupParser(checked, doc)
  IN IF later # <<>> THEN InsertionFeed(SetSlots(checked, doc, [later |-> <<>>]), doc, later) ELSE IF p = Absent THEN checked
     ELSE IF p.isClosed /\ p.blocking = Absent THEN InsertionEnd(checked, doc) ELSE checked
InsertionEnd(s, doc) == WebInPage(s, O(s, doc).slots.home, LAMBDA t : [s |-> MarkupEnd(t, doc)]).s
InsertionResult(s, doc) == LET error == O(s, doc).slots.error IN IF error # Empty THEN StreamRejected(s, error) ELSE StreamResolved(s, Undefined)
InsertionRun(s, algorithm, args) ==
  LET doc == algorithm.doc
      op == algorithm.op
      p == MarkupParser(s, doc)
      isRunning == p # Absent /\ (IF p = Absent THEN FALSE ELSE p.nesting > 0)
      str == ToStr(s, args[1])
      checked == InsertionCheck(str.s, doc)
      promise == StreamNewPromise(s)
      closing == MarkupKeep(SetSlots(promise.s, doc, [closing |-> promise.v]), doc, [p EXCEPT !.isClosed = TRUE])
  IN CASE op = "abort" -> StreamResolved(InsertionStop(s, doc), Undefined)
       [] op = "close" -> [s |-> IF p = Absent THEN StreamResolve(closing, promise.v, Undefined) ELSE IF isRunning \/ p.blocking # Absent THEN closing ELSE InsertionEnd(closing, doc), v |-> promise.v]
       [] IsAbrupt(str) -> StreamRejected(InsertionStop(str.s, doc), str.c.value)
       [] O(checked, doc).slots.error # Empty -> InsertionResult(checked, doc)
       [] isRunning -> StreamResolved(SetSlots(checked, doc, [later |-> O(checked, doc).slots.later \o Val(str).value]), Undefined)
       [] OTHER -> InsertionResult(InsertionFeed(checked, doc, Val(str).value), doc)
\* A parser that has stopped: its stream closes, and then its deferred scripts run.
InsertionEnded(from, doc) ==
  LET checked == InsertionLost(from, doc)
      s == MarkupKeep(checked, doc, Absent)
      slots == O(s, doc).slots
      closed == IF slots.closing = Undefined THEN s ELSE StreamResolve(SetSlots(s, doc, [closing |-> Undefined]), slots.closing, Undefined)
  IN IF "deferred" \in DOMAIN slots /\ slots.error = Empty THEN WebAddTimer(closed, NumFromInt(0), [kind |-> "insertionDeferred", doc |-> doc]).s ELSE closed
InsertionDeferred(s, doc) ==
  LET deferred == O(s, doc).slots.deferred
      wait == Head(deferred).ready - WebState(s).time
      ran == WebExecuteScript(SetSlots(s, doc, [deferred |-> Tail(deferred)]), Head(deferred).element, Head(deferred).code)
  IN IF deferred = <<>> THEN s ELSE IF wait > 0 THEN WebAddTimer(s, NumFromInt(wait), [kind |-> "insertionDeferred", doc |-> doc]).s ELSE IF Len(deferred) = 1 THEN ran ELSE WebAddTimer(ran, NumFromInt(0), [kind |-> "insertionDeferred", doc |-> doc]).s

InsertionInto(s, this, child, a, isSafe) == IF WebIsHtml(s, this, {N("html")}) THEN WebThrow(s, "HierarchyRequestError") ELSE InsertionStart(s, this, child, a[1], isSafe)
InsertionSet(s, target, a, isSafe) == LET r == InsertionStart(s, target, Null, a[1], isSafe) IN IF IsAbrupt(r) THEN r ELSE Ok(WebReplaceAll(r.s, Null, target), Val(r))
InsertionBeside(s, this, child, a, isSafe) ==
  LET parent == O(s, this).slots.parent
      isFit == IF WebIs(s, parent, "Element") THEN ~WebIsHtml(s, parent, {N("template"), N("html")}) ELSE WebIs(s, parent, "DocumentFragment") /\ WebLink(s, parent, "host") # Null
  IN IF parent = Null THEN WebThrow(s, "HierarchyRequestError") ELSE IF ~isFit THEN WebThrow(s, "HierarchyRequestError") ELSE InsertionStart(s, parent, child, a[1], isSafe)
InsertionInstead(s, this, a, isSafe) == LET r == InsertionBeside(s, this, O(s, this).slots.next, a, isSafe) IN IF IsAbrupt(r) THEN r ELSE Ok(IF WebLink(r.s, this, "parent") = Null THEN r.s ELSE WebRemove(r.s, this), Val(r))
Element_streamHTML(s, this, a) == InsertionSet(s, SanitizerHome(s, this), a, TRUE)
Element_streamAppendHTML(s, this, a) == InsertionInto(s, SanitizerHome(s, this), Null, a, TRUE)
Element_streamPrependHTML(s, this, a) == InsertionInto(s, SanitizerHome(s, this), SanitizerFirst(s, SanitizerHome(s, this)), a, TRUE)
ShadowRoot_streamHTML(s, this, a) == InsertionSet(s, this, a, TRUE)
ShadowRoot_streamAppendHTML(s, this, a) == InsertionInto(s, this, Null, a, TRUE)
ShadowRoot_streamPrependHTML(s, this, a) == InsertionInto(s, this, SanitizerFirst(s, this), a, TRUE)
NonDocumentTypeChildNode_streamBeforeHTML(s, this, a) == InsertionBeside(s, this, this, a, TRUE)
NonDocumentTypeChildNode_streamAfterHTML(s, this, a) == InsertionBeside(s, this, O(s, this).slots.next, a, TRUE)
NonDocumentTypeChildNode_streamReplaceWithHTML(s, this, a) == InsertionInstead(s, this, a, TRUE)
Element_streamHTMLUnsafe(s, this, a) == TrustStream(s, this, a, N("Element streamHTMLUnsafe"), LAMBDA t, given : InsertionSet(t, SanitizerHome(t, this), given, FALSE))
Element_streamAppendHTMLUnsafe(s, this, a) == TrustStream(s, this, a, N("Element streamAppendHTMLUnsafe"), LAMBDA t, given : InsertionInto(t, SanitizerHome(t, this), Null, given, FALSE))
Element_streamPrependHTMLUnsafe(s, this, a) == TrustStream(s, this, a, N("Element streamPrependHTMLUnsafe"), LAMBDA t, given : InsertionInto(t, SanitizerHome(t, this), SanitizerFirst(t, SanitizerHome(t, this)), given, FALSE))
ShadowRoot_streamHTMLUnsafe(s, this, a) == TrustStream(s, this, a, N("ShadowRoot streamHTMLUnsafe"), LAMBDA t, given : InsertionSet(t, this, given, FALSE))
ShadowRoot_streamAppendHTMLUnsafe(s, this, a) == TrustStream(s, this, a, N("ShadowRoot streamAppendHTMLUnsafe"), LAMBDA t, given : InsertionInto(t, this, Null, given, FALSE))
ShadowRoot_streamPrependHTMLUnsafe(s, this, a) == TrustStream(s, this, a, N("ShadowRoot streamPrependHTMLUnsafe"), LAMBDA t, given : InsertionInto(t, this, SanitizerFirst(t, this), given, FALSE))
NonDocumentTypeChildNode_streamBeforeHTMLUnsafe(s, this, a) == TrustStream(s, this, a, N("Node streamBeforeHTMLUnsafe"), LAMBDA t, given : InsertionBeside(t, this, this, given, FALSE))
NonDocumentTypeChildNode_streamAfterHTMLUnsafe(s, this, a) == TrustStream(s, this, a, N("Node streamAfterHTMLUnsafe"), LAMBDA t, given : InsertionBeside(t, this, O(t, this).slots.next, given, FALSE))
NonDocumentTypeChildNode_streamReplaceWithHTMLUnsafe(s, this, a) == TrustStream(s, this, a, N("Node streamReplaceWithHTMLUnsafe"), LAMBDA t, given : InsertionInstead(t, this, given, FALSE))
