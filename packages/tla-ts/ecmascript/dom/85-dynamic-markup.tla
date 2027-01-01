\* Dynamic markup insertion (HTML §8.4). While a script runs for a document's parser, or once document.open made one, the document's
\* slot parser is [h, written, nesting, isCreated, isClosed, isReturn, blocking, stream]: the parser without its state, the markup that waits to be
\* parsed, how many of the parser's scripts are running, the script that the parser waits for, or Absent, and the number of the response
\* that it reads from as its parts come, or 0. Its isReturn is TRUE where the last unit it got is a carriage return.
MarkupParser(s, doc) == WebSlotOr(s, doc, "parser", Absent)
MarkupKeep(s, doc, p) == SetSlots(s, doc, [parser |-> p])
MarkupStart(h) == [h |-> [h EXCEPT !.s = Absent], written |-> <<>>, nesting |-> 0, isCreated |-> FALSE, isClosed |-> FALSE, isReturn |-> FALSE, blocking |-> Absent, stream |-> 0]
\* Runs a script for a parser, which then reads what the script wrote before the rest of its input.
MarkupDuring(h, Run(_)) ==
  LET doc == h.doc
      old == MarkupParser(h.s, doc)
      p == IF old = Absent THEN MarkupStart(h) ELSE [old EXCEPT !.h = [h EXCEPT !.s = Absent], !.written = <<>>]
      ran == Run(MarkupKeep(h.s, doc, [p EXCEPT !.nesting = @ + 1, !.isReturn = FALSE]))
      now == MarkupParser(ran, doc)
      input == IF now.written = <<>> THEN h.in ELSE now.written \o SubSeq(h.in, h.pos, Len(h.in))
      after == [now.h EXCEPT !.s = MarkupKeep(ran, doc, IF old = Absent THEN Absent ELSE [now EXCEPT !.nesting = p.nesting, !.isReturn = p.isReturn, !.written = <<>>]), !.in = input, !.pos = IF now.written = <<>> THEN h.pos ELSE 1]
      wait == IF now.blocking = Absent THEN 0 ELSE now.blocking.ready - WebState(ran).time
      parked == MarkupKeep(ran, doc, [now EXCEPT !.nesting = 0, !.isClosed = TRUE, !.written = SubSeq(input, after.pos, Len(input)), !.h = [after EXCEPT !.s = Absent, !.in = <<>>, !.pos = 1]])
  IN IF old # Absent \/ now.blocking = Absent THEN after ELSE IF wait <= 0 /\ ~SheetsHold(ran, doc) THEN MarkupUnblock(after, now.blocking)
     ELSE [after EXCEPT !.s = MarkupUnblockLater(parked, doc), !.isDone = TRUE]
\* Goes on with a document's parser when the script that it waits for is there.
MarkupUnblockLater(s, doc) ==
  LET wait == MarkupParser(s, doc).blocking.ready - WebState(s).time IN
  WebInPage(IF wait > 0 THEN GuessAhead(s, doc) ELSE s, WebSlotOr(s, doc, "home", WebPageOf(s, doc)), LAMBDA t : WebAddTimer(t, NumFromInt(IF wait > 0 THEN wait ELSE 0), [kind |-> "unblock", doc |-> doc])).s
MarkupScript(h, element) == MarkupDuring(h, LAMBDA t : WebPrepareScript(t, element))
MarkupUnblock(h, queued) == MarkupDuring(h, LAMBDA t : WebExecuteScript(t, queued.element, queued.code))
\* Whether a script that would block the parser has to wait, since another script or no parser's script wrote it.
MarkupWaits(s, doc) == LET p == MarkupParser(s, doc) IN p # Absent /\ (IF p = Absent THEN FALSE ELSE p.isCreated \/ p.nesting > 1)
MarkupBlock(s, doc, queued) == MarkupKeep(s, doc, [MarkupParser(s, doc) EXCEPT !.blocking = queued])

\* Whether a token that ends where the input does is the same whatever follows.
MarkupIsSettled(h, next) ==
  LET start == h.in[h.pos]
      size == Len(h.in)
      t == next.token
      isReference == h.state \in {"data", "rcdata"} /\ start = 38 /\ \A i \in (h.pos + 1)..size : HtmlIsAlnum(h.in[i]) \/ h.in[i] = 35
      isEnded == h.in[size] = 62
      isComment == HtmlStarts(h.in, h.pos, <<60, 33, 45, 45>>)
      isClosed == size >= h.pos + 4 /\ (h.in[size - 1] = 45 \/ (h.in[size - 1] = 33 /\ h.in[size - 2] = 45))
  IN CASE isReference -> FALSE
       [] next.pos <= size -> TRUE
       [] t.type = "eof" -> FALSE
       [] t.type = "chars" -> h.state = "plaintext" \/ (start # 60 /\ (h.state = "data" \/ (h.state # "script" /\ \A i \in h.pos..size : h.in[i] \notin {60, 93})))
       [] isComment -> isEnded /\ isClosed
       [] OTHER -> isEnded
\* Parses what a parser has up to its insertion point, or to a script that it waits for.
MarkupRun(h) ==
  LET next == HtmlNext(h.in, h.pos, h.state, h.last, HtmlTakesCdata(h))
      p == MarkupParser(h.s, h.doc)
  IN IF p = Absent \/ h.isDone \/ HtmlIsStopped(h, h.s) THEN h ELSE IF p.blocking # Absent \/ h.pos > Len(h.in) THEN h ELSE IF ~MarkupIsSettled(h, next) THEN h ELSE MarkupRun(HtmlStep(h, next))
\* Gives a document's parser some markup, and runs it.
MarkupFeed(s, doc, units) ==
  LET p == MarkupParser(s, doc)
      isBreak == units # <<>> /\ (IF units = <<>> THEN FALSE ELSE p.isReturn /\ units[1] = 10)
      isReturn == IF units = <<>> THEN p.isReturn ELSE units[Len(units)] = 13
      text == p.written \o (IF isBreak THEN Tail(units) ELSE units)
      h == HtmlFlush(MarkupRun([p.h EXCEPT !.s = MarkupKeep(s, doc, [p EXCEPT !.written = <<>>]), !.in = HtmlInput(text), !.pos = 1]))
      now == MarkupParser(h.s, doc)
      left == SubSeq(h.in, h.pos, Len(h.in))
      fed == MarkupKeep(h.s, doc, [now EXCEPT !.h = [h EXCEPT !.s = Absent, !.in = <<>>, !.pos = 1], !.written = left, !.isReturn = isReturn])
      isLater == now.blocking # Absent /\ p.nesting = 0
  IN IF p.blocking # Absent THEN MarkupKeep(s, doc, [p EXCEPT !.written = text, !.isReturn = isReturn])
     ELSE IF now = Absent THEN h.s ELSE IF isLater THEN MarkupUnblockLater(fed, doc) ELSE fed
\* Runs the script that a parser waits for, once it's there, and goes on.
MarkupResume(s, doc) ==
  LET p == MarkupParser(s, doc)
      h == MarkupUnblock([p.h EXCEPT !.s = MarkupKeep(s, doc, [p EXCEPT !.blocking = Absent])], p.blocking)
      now == MarkupParser(h.s, doc)
      kept == MarkupKeep(h.s, doc, [now EXCEPT !.h = [h EXCEPT !.s = Absent, !.in = <<>>, !.pos = 1], !.written = SubSeq(h.in, h.pos, Len(h.in)) \o p.written])
      fed == IF now = Absent THEN h.s ELSE IF "writable" \in DOMAIN O(s, doc).slots THEN InsertionFeed(kept, doc, <<>>) ELSE MarkupFeed(kept, doc, <<>>)
      after == MarkupParser(fed, doc)
  IN IF p = Absent THEN s ELSE IF p.blocking = Absent THEN s ELSE IF SheetsHold(s, doc) THEN MarkupUnblockLater(MarkupKeep(s, doc, [p EXCEPT !.blocking.ready = SheetsWait(s, doc, @)]), doc) ELSE IF "xml" \in DOMAIN p THEN XmlResume(s, doc)
     ELSE IF after = Absent THEN fed ELSE IF after.isClosed /\ after.blocking = Absent THEN MarkupEnd(fed, doc) ELSE fed
\* Ends a parser that document.open made.
MarkupEnd(s, doc) ==
  LET p == MarkupParser(s, doc)
      h == HtmlParse([p.h EXCEPT !.s = MarkupKeep(s, doc, [p EXCEPT !.written = <<>>]), !.in = HtmlInput(p.written), !.pos = 1])
      ended == MarkupKeep(h.s, doc, Absent)
  IN IF "writable" \in DOMAIN O(s, doc).slots THEN InsertionEnded(h.s, doc) ELSE IF WebPageOf(ended, doc) = 0 THEN SetSlots(ended, doc, [readiness |-> "complete"]) ELSE WebInPage(ended, WebPageOf(ended, doc), LAMBDA t : [s |-> WebEndParsing(t)]).s

\* Parses a page as the parts of its response come, each <<when, units>>.
MarkupStream(s, doc, h, units, parts, end) ==
  LET stream == WebNextId(s)
      begun == IF WebIsActive(s, doc) THEN SetWebPage(stream.s, [steps |-> [received |-> PosZero] @@ WebPage(s).steps]) ELSE stream.s
      fed == MarkupFeed(MarkupKeep(begun, doc, [MarkupStart(h) EXCEPT !.stream = stream.v]), doc, units)
      Later(t, part) == WebAddTimer(t, NumFromInt(part[1]), [kind |-> "more", doc |-> doc, stream |-> stream.v, units |-> part[2], isLast |-> FALSE]).s
      last == [kind |-> "more", doc |-> doc, stream |-> stream.v, units |-> <<>>, isLast |-> TRUE]
      queued == WebFold(Later, fed, parts)
  IN IF end = Absent THEN queued ELSE WebAddTimer(queued, NumFromInt(end), last).s
MarkupMore(s, task) ==
  LET p == MarkupParser(s, task.doc)
      isCurrent == p # Absent /\ (IF p = Absent THEN FALSE ELSE p.stream = task.stream /\ ~p.h.isDone)
  IN IF ~isCurrent THEN s ELSE IF ~task.isLast THEN MarkupFeed(s, task.doc, task.units)
     ELSE LET done == IF WebIsActive(s, task.doc) THEN PerfStep(s, "received") ELSE s IN IF p.blocking # Absent THEN MarkupKeep(done, task.doc, [p EXCEPT !.isClosed = TRUE]) ELSE MarkupEnd(done, task.doc)
\* The document open steps.
MarkupForget(s, v) == SetSlots(s, v, [listeners |-> <<>>, handlers |-> <<>>])
MarkupOpen(s, doc) ==
  LET id == WebPageOf(s, doc)
      from == WebEntryPage(s)
      slots == O(s, doc).slots
      p == MarkupParser(s, doc)
      entry == WebPageAt(s, from).document
      url == WebDocumentUrl(s, entry)
      origin == NavOriginAt(s, IF id = 0 THEN WebHomeOf(s, doc) ELSE id)
      isRunning == IF p = Absent THEN FALSE ELSE p.nesting > 0
      stopped == IF id = 0 THEN s ELSE IF NavIsGoing(s, id) THEN NavStop(s, id) ELSE SetWebPageAt(s, id, [navigation |-> 0])
      \* The page whose Window has the document, even when it's closed.
      home == IF id # 0 THEN id ELSE IF WebPageAt(s, WebHomeOf(s, doc)).document = doc THEN WebHomeOf(s, doc) ELSE 0
      forgotten == WebFold(MarkupForget, IF home = 0 THEN stopped ELSE MarkupForget(stopped, WebWindowAt(s, home)), WebIncludingDescendants(s, doc))
      emptied == WebReplaceAll(MarkupKeep(forgotten, doc, Absent), Null, doc)
      units == WebWriteUrl(IF entry = doc THEN url ELSE [url EXCEPT !.fragment = Empty])
      Move(t) == [s |-> SetWebPage(SetSlots(NavPut(t, [NavEntry(t) EXCEPT !.url = units], TRUE), doc, [url |-> units]), [isInitial |-> FALSE, origin |-> IF WebPage(t).origin = Absent /\ url.scheme = N("about") THEN WebOriginUrl(t) ELSE WebPage(t).origin])]
      moved == IF id = 0 THEN emptied ELSE WebInPage(emptied, id, Move).s
      s1 == SetSlots(moved, doc, [mode |-> "no-quirks", readiness |-> "loading", isMuted |-> WebSlotOr(s, doc, "isLoadRunning", FALSE)])
      h == [HtmlNewParser(s1, doc, <<>>) EXCEPT !.isScripted = id # 0 /\ (IF id = 0 THEN FALSE ELSE "scripts" \notin WebPageAt(s, id).flags), !.hasShadows = WebSlotOr(s, doc, "hasShadows", "page" \in DOMAIN slots)]
  IN CASE slots.type # "html" \/ WebSlotOr(s, doc, "guard", 0) > 0 -> WebThrow(s, "InvalidStateError")
       [] doc # entry /\ ~NavSameOrigin(origin, NavOriginAt(s, from)) -> WebThrow(s, "SecurityError")
       [] isRunning \/ WebSlotOr(s, doc, "isAborted", FALSE) -> Ok(s, doc)
       [] id # 0 /\ (IF id = 0 THEN FALSE ELSE WebPageAt(s, id).isUnloading) -> Ok(s, doc)
       [] OTHER -> Ok(MarkupKeep(s1, doc, [MarkupStart(h) EXCEPT !.isCreated = TRUE]), doc)
Document_open(s, this, a) ==
  IF Len(a) < 3 THEN MarkupOpen(s, this) ELSE IF ~WebIsActive(s, this) THEN WebThrow(s, "InvalidAccessError") ELSE WebInPage(s, WebPageOf(s, this), LAMBDA t : WebOpenIn(t, a))
Document_close(s, this, a) ==
  LET p == MarkupParser(s, this) IN
  IF O(s, this).slots.type # "html" \/ WebSlotOr(s, this, "guard", 0) > 0 THEN WebThrow(s, "InvalidStateError")
  ELSE IF p = Absent THEN Ok(s, Undefined) ELSE IF ~p.isCreated \/ p.isClosed THEN Ok(s, Undefined)
  ELSE Ok(IF p.blocking # Absent \/ p.nesting > 0 THEN MarkupKeep(s, this, [p EXCEPT !.isClosed = TRUE]) ELSE MarkupEnd(s, this), Undefined)
MarkupWrite(s, this, units) ==
  LET opened == MarkupOpen(s, this)
      isIgnored == WebSlotOr(s, this, "ignoring", 0) > 0 \/ (WebIsActive(s, this) /\ (IF WebIsActive(s, this) THEN WebPageAt(s, WebPageOf(s, this)).isUnloading ELSE FALSE))
      fed == MarkupFeed(s, this, units)
  IN CASE O(s, this).slots.type # "html" \/ WebSlotOr(s, this, "guard", 0) > 0 -> WebThrow(s, "InvalidStateError")
       [] WebSlotOr(s, this, "isAborted", FALSE) -> Ok(s, Undefined)
       [] MarkupParser(s, this) # Absent -> Ok(fed, Undefined)
       [] isIgnored -> Ok(s, Undefined)
       [] IsAbrupt(opened) -> opened
       [] OTHER -> Ok(MarkupFeed(opened.s, this, units), Undefined)
MarkupWriteAll(s, this, list, sink, end) ==
  LET text == Str(ConcatMap(list, LAMBDA v : TrustUnits(s, v)))
      got == IF \A i \in DOMAIN list : IsObject(list[i]) THEN Ok(s, text) ELSE TrustString(s, WebHomeOf(s, this), "TrustedHTML", text, sink)
  IN IF IsAbrupt(got) THEN got ELSE MarkupWrite(got.s, this, Val(got).value \o end)
Document_write(s, this, a) == MarkupWriteAll(s, this, a[1], N("Document write"), <<>>)
Document_writeln(s, this, a) == MarkupWriteAll(s, this, a[1], N("Document writeln"), <<10>>)
\* Stops a document's parser, whose document is then as complete as it gets (#abort-a-parser).
MarkupAbort(s, doc) ==
  LET p == MarkupParser(s, doc)
      Ready(t) == [s |-> WebSetReadiness(WebSetReadiness(t, doc, "interactive"), doc, "complete")]
      stopped == SetSlots(s, doc, [isAborted |-> TRUE, parser |-> [p EXCEPT !.h.isDone = TRUE, !.written = <<>>, !.blocking = Absent]])
      isLoading == IF WebPageOf(s, doc) = 0 THEN FALSE ELSE ~WebPageAt(s, WebPageOf(s, doc)).isLoaded /\ O(s, doc).slots.readiness = "interactive"
  IN IF p # Absent /\ (IF p = Absent THEN FALSE ELSE ~p.h.isDone) THEN WebInPage(stopped, WebPageOf(s, doc), Ready).s
     ELSE IF isLoading THEN WebInPage(s, WebPageOf(s, doc), LAMBDA u : [s |-> WebSetReadiness(SetWebPage(u, [run |-> 0]), doc, "complete")]).s ELSE s
