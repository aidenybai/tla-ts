\* Server-sent events (HTML §9.2). An EventSource's slots are url, withCredentials, state, pause (the reconnection time in milliseconds),
\* lastId, fetch (the id of the connection that it listens to) and stream, what has come of the event stream: the octets of a line that
\* isn't done, whether a line has come, whether the last one ended with a CR that a LF may follow, the buffers and the stream's origin.
SourceStream == [bytes |-> <<>>, isStarted |-> FALSE, isAfterCr |-> FALSE, data |-> <<>>, type |-> <<>>, id |-> <<>>, origin |-> <<>>]
WebSlots_EventSource == {"withCredentials"}
EventSource_new(s, this, a) ==
  LET parsed == WebEncodingParse(s, WebPage(s).document, a[1].value)
      s1 == SetSlots(s, this, [url |-> parsed.url, withCredentials |-> a[2]["withCredentials"], state |-> 0, pause |-> 3000, lastId |-> <<>>, fetch |-> 0, stream |-> SourceStream, page |-> s.realmId])
  IN IF ~parsed.ok THEN WebThrow(s, "SyntaxError") ELSE Ok(SourceConnect(s1, this), this)
EventSource_get_url(s, this) == Ok(s, Str(WebWriteUrl(Slots(s, this).url)))
EventSource_get_readyState(s, this) == Ok(s, IntV(Slots(s, this).state))
EventSource_close(s, this, a) == Ok(SetSlots(s, this, [state |-> 2, fetch |-> 0]), Undefined)
\* Fetches the event stream.
SourceConnect(s, this) ==
  LET slots == Slots(s, this)
      id == WebNextId(s)
      isShared == slots.withCredentials = True
      plan == [urls |-> <<slots.url>>, method |-> N("GET"), body |-> Absent, hasSource |-> TRUE, mode |-> N("cors"), credentials |-> IF isShared THEN N("include") ELSE N("same-origin"), cache |-> N("no-store"),
               list |-> <<<<N("Accept"), N("text/event-stream")>>>> \o (IF slots.lastId = <<>> THEN <<>> ELSE <<<<N("Last-Event-ID"), WebUtf8Encode(slots.lastId)>>>>), isSimple |-> TRUE,
               redirect |-> N("follow"), referrer |-> N("about:client"), policy |-> <<>>, destination |-> <<>>, integrity |-> <<>>, keepalive |-> FALSE, origin |-> WebOriginUrl(s), taint |-> "basic", isTainted |-> FALSE, isUntimed |-> FALSE,
               isPassword |-> WebHasCredentials(slots.url), isUpload |-> FALSE, count |-> 0, inFlight |-> 0, mayHold |-> TRUE]
  IN WebAddTimer(SetSlots(id.s, this, [fetch |-> id.v, stream |-> SourceStream]), NumFromInt(0), [kind |-> "source", step |-> "fetch", source |-> this, fetch |-> id.v, plan |-> plan]).s
SourceRun(s, task) ==
  LET this == task.source
      slots == Slots(s, this)
      got == NetFetch(SetWebState(s, [netDelay |-> 0, isHeld |-> FALSE]), task.plan)
      later == [kind |-> "source", step |-> "got", source |-> this, fetch |-> task.fetch, r |-> got.r, start |-> WebNowNumber(s), url |-> task.plan.urls[1], initiator |-> N("other")]
  IN CASE slots.fetch # task.fetch -> s
       [] task.step = "fetch" -> IF WebState(got.s).isHeld THEN NetHold(s, got.s, task) ELSE WebAddTimer(got.s, NumFromInt(WebState(got.s).netDelay), later).s
       [] task.step = "got" -> SourceGot(PerfFetch(s, task), task)
       [] task.step = "part" -> SourcePart(s, this, task.bytes)
       [] task.step = "end" -> SourceAgain(s, this)
       [] task.step = "fail" -> SourceFail(s, this)
       [] task.step = "again" -> SourceConnect(s, this)
SourceGot(s, got) ==
  LET this == got.source
      r == got.r
      mime == FetchMime(r.list)
      isStream == IF r.status # 200 \/ mime = Absent THEN FALSE ELSE MimeEssence(mime) = N("text/event-stream")
      Later(state, at, step) == WebAddTimer(state, NumFromInt(at), [kind |-> "source", source |-> this, fetch |-> got.fetch] @@ step).s
      origin == WebWriteOrigin(r.urls[Len(r.urls)])
      s1 == WebFire(SetSlots(s, this, [state |-> 1, stream |-> [SourceStream EXCEPT !.origin = origin, !.id = Slots(s, this).lastId]]), this, N("open")).s
      s2 == IF r.bytes = Absent THEN s1 ELSE SourcePart(s1, this, r.bytes)
      s3 == IF r.rest = Absent THEN s2 ELSE WebFold(LAMBDA t, part : Later(t, part.at, [step |-> "part", bytes |-> part.bytes]), s2, r.rest.parts)
  IN CASE r.kind = "error" -> IF WebFieldOr(r, "isDropped", FALSE) THEN SourceAgain(s, this) ELSE SourceFail(s, this)
       [] ~isStream -> SourceFail(s, this)
       [] r.rest = Absent -> Later(s3, 0, [step |-> "end"])
       [] r.rest.end.kind = "never" -> s3
       [] OTHER -> Later(s3, r.rest.end.at, [step |-> "end"])
\* Stops the connections of a page whose document's loading is aborted.
SourceStop(s, id) ==
  LET tasks == WebState(s).tasks
      IsLive(timer) == timer.page = id /\ timer.task.kind = "source" /\ (IF timer.task.kind = "source" THEN Slots(s, timer.task.source).fetch = timer.task.fetch ELSE FALSE)
      live == SelectSeq(tasks, IsLive)
      sources == {live[i].task.source : i \in DOMAIN live}
      s1 == SetWebState(s, [tasks |-> SelectSeq(tasks, LAMBDA timer : ~IsLive(timer))])
      Stop(t, source) ==
        LET fetch == WebNextId(t) IN
        WebAddTimer(SetSlots(fetch.s, source, [fetch |-> fetch.v]), NumFromInt(0), [kind |-> "source", step |-> "fail", source |-> source, fetch |-> fetch.v]).s
  IN IF live = <<>> THEN s ELSE WebInPage(s1, id, LAMBDA t : [s |-> WebFold(Stop, t, SetToSeqFrom(sources, <<>>))]).s
SourceFail(s, this) == WebFire(SetSlots(s, this, [state |-> 2, fetch |-> 0]), this, N("error")).s
\* Reestablishes the connection.
SourceAgain(s, this) ==
  LET id == WebNextId(s)
      s1 == WebFire(SetSlots(id.s, this, [state |-> 0, fetch |-> id.v]), this, N("error")).s
  IN IF Slots(s1, this).fetch # id.v THEN s1 ELSE WebAddTimer(s1, NumFromInt(Slots(s, this).pause), [kind |-> "source", step |-> "again", source |-> this, fetch |-> id.v]).s
\* Reads the lines that some octets end.
SourcePart(s, this, bytes) ==
  LET stream == Slots(s, this).stream
      own == IF bytes = <<>> THEN bytes ELSE IF stream.isAfterCr /\ bytes[1] = 10 THEN Tail(bytes) ELSE bytes
  IN IF bytes = <<>> THEN s ELSE SourceLines(SetSlots(s, this, [stream |-> [stream EXCEPT !.isAfterCr = FALSE, !.bytes = <<>>]]), this, Slots(s, this).fetch, stream.bytes \o own, 1)
SourceLines(s, this, fetch, bytes, from) ==
  LET end == WebFirstOf(bytes, {10, 13}, from)
      stream == Slots(s, this).stream
      isPaired == end < Len(bytes) /\ bytes[end] = 13 /\ (IF end < Len(bytes) THEN bytes[end + 1] = 10 ELSE FALSE)
      line == SubSeq(bytes, from, end - 1)
      isMarked == ~stream.isStarted /\ FetchStarts(line, <<239, 187, 191>>)
      s1 == SetSlots(s, this, [stream |-> [stream EXCEPT !.isStarted = TRUE, !.isAfterCr = bytes[end] = 13 /\ end = Len(bytes)]])
  IN IF Slots(s, this).fetch # fetch THEN s
     ELSE IF end > Len(bytes) THEN SetSlots(s, this, [stream |-> [stream EXCEPT !.bytes = WebFrom(bytes, from)]])
     ELSE SourceLines(SourceLine(s1, this, WebUtf8Decode(IF isMarked THEN WebFrom(line, 4) ELSE line)), this, fetch, bytes, IF isPaired THEN end + 2 ELSE end + 1)
SourceLine(s, this, line) ==
  LET stream == Slots(s, this).stream
      colon == WebFirstOf(line, {58}, 1)
      name == SubSeq(line, 1, colon - 1)
      rest == IF colon > Len(line) THEN <<>> ELSE WebFrom(line, colon + 1)
      value == IF rest = <<>> THEN rest ELSE IF rest[1] = 32 THEN Tail(rest) ELSE rest
      Keep(changed) == SetSlots(s, this, [stream |-> changed])
      pause == StrToNum(value)
  IN CASE line = <<>> -> SourceDispatch(s, this)
       [] name = N("event") -> Keep([stream EXCEPT !.type = value])
       [] name = N("data") -> Keep([stream EXCEPT !.data = @ \o value \o <<10>>])
       [] name = N("id") -> IF 0 \in Range(value) THEN s ELSE Keep([stream EXCEPT !.id = value])
       [] name = N("retry") -> IF value = <<>> \/ ~WebAll(value, WebAsciiDigits) THEN s ELSE SetSlots(s, this, [pause |-> IF pause.k = "int" THEN pause.i ELSE 2147483647])
       [] OTHER -> s
SourceDispatch(s, this) ==
  LET stream == Slots(s, this).stream
      s1 == SetSlots(s, this, [lastId |-> stream.id, stream |-> [stream EXCEPT !.data = <<>>, !.type = <<>>]])
      type == IF stream.type = <<>> THEN N("message") ELSE stream.type
  IN IF stream.data = <<>> THEN s1
     ELSE WebFireWith(s1, this, "MessageEvent", type, [data |-> Str(SubSeq(stream.data, 1, Len(stream.data) - 1)), lastEventId |-> Str(stream.id)] @@ WebSentFrom(WebParseUrl(stream.origin, Empty).url)).s
