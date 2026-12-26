\* The sampling profiler (https://wicg.github.io/js-self-profiling/). A page may profile where the page's field isProfiled holds, as its Document
\* Policy says. The agent's profilers are those that run. Each takes a sample when the clock moves past its slot due, so a page that waits takes none
\* before its next task. A sample has no marker: the clock moves only for script, which a page that isn't isolated isn't told.
ProfIsAllowed(list) ==
  LET tokens == NetTokens(list, N("document-policy"))
      Words(name) ==
        LET Of(token) ==
              LET bare == WebStripSpaces(WebSplitOn(token, 59)[1]) IN IF bare = name THEN <<N("?1")>> ELSE IF FetchStarts(bare, name \o <<61>>) THEN <<WebFrom(bare, Len(name) + 2)>> ELSE <<>>
        IN IF tokens = Absent THEN <<>> ELSE ConcatMap(tokens, Of)
      modes == Words(N("js-profiling-mode"))
      flags == Words(N("js-profiling"))
  IN IF modes # <<>> THEN modes[Len(modes)] \in {N("eager"), N("lazy")} ELSE IF flags = <<>> THEN FALSE ELSE flags[Len(flags)] = N("?1")
Profiler_new(s, this, a) ==
  LET interval == a[1]["sampleInterval"].value
      slots == [listeners |-> <<>>, handlers |-> <<>>, realm |-> s.realmId, sampleInterval |-> Num(interval), stopped |-> False, due |-> NumAdd(WebNowNumber(s), interval), limit |-> a[1]["maxBufferSize"].value, resources |-> <<>>, frames |-> <<>>, stacks |-> <<>>, samples |-> <<>>]
  IN IF NumLess(interval, PosZero) THEN ThrowError(s, "RangeError") ELSE IF ~WebPage(s).isProfiled THEN WebThrow(s, "NotAllowedError")
     ELSE Ok(SetWebState(SetSlots(s, this, slots), [profilers |-> Append(WebState(s).profilers, this)]), this)
WebSlots_Profiler == {"sampleInterval", "stopped"}
ProfEnd(s, this) == SetWebState(SetSlots(s, this, [stopped |-> True]), [profilers |-> SelectSeq(WebState(s).profilers, LAMBDA one : one # this)])
Profiler_stop(s, this, a) ==
  LET slots == O(s, this).slots
      Of(record) == LET names == {name \in DOMAIN record : record[name] # Absent} IN [name \in names |-> IF name = "name" THEN Str(record[name]) ELSE IF name = "timestamp" THEN Num(record[name]) ELSE IntV(record[name])]
      All(list) == [i \in DOMAIN list |-> Of(list[i])] \o <<>>
      trace == WebOfDictionary(ProfEnd(s, this), "ProfilerTrace", [resources |-> [i \in DOMAIN slots.resources |-> Str(slots.resources[i])] \o <<>>, frames |-> All(slots.frames), stacks |-> All(slots.stacks), samples |-> All(slots.samples)])
  IN IF slots.stopped = True THEN WebThrow(s, "InvalidStateError") ELSE Ok(trace.s, trace.v)

\* Where the parameters of a function's text start, which is where V8 says that a function is. A name in brackets may hold any text.
ProfHead(text, i, depth) ==
  IF i > Len(text) THEN 1
  ELSE CASE text[i] \in {34, 39, 96} -> ProfHead(text, ProfQuoted(text, i + 1, text[i]), depth)
         [] text[i] = 91 -> ProfHead(text, i + 1, depth + 1)
         [] text[i] = 93 -> ProfHead(text, i + 1, depth - 1)
         [] text[i] = 40 /\ depth = 0 -> i
         [] text[i] = 47 /\ FetchAt(text, i, 2) = <<47, 42>> -> LET end == FetchFind(text, <<42, 47>>, i + 2) IN IF end = 0 THEN 1 ELSE ProfHead(text, end + 2, depth)
         [] text[i] = 47 /\ FetchAt(text, i, 2) = <<47, 47>> -> ProfHead(text, WebFirstOf(text, {10, 13, 8232, 8233}, i), depth)
         [] OTHER -> ProfHead(text, i + 1, depth)
ProfQuoted(text, i, quote) == IF i > Len(text) THEN i ELSE IF text[i] = 92 THEN ProfQuoted(text, i + 2, quote) ELSE IF text[i] = quote THEN i + 1 ELSE ProfQuoted(text, i + 1, quote)
ProfFrame(name) == [name |-> name, resource |-> Absent, line |-> Absent, column |-> Absent]
ProfFunction(s, f) ==
  LET slots == O(s, f).slots
      text == slots.sourceText
      source == IF Len(text) = 3 THEN LoafSource(s, slots.realm, text[1]) ELSE Absent
      units == Val(FunctionBuiltin(s, f, "toString", f, <<>>, Undefined)).value
      skipped == IF slots.thisMode = "lexical" THEN 0 ELSE ProfHead(units, 1, 0) - 1
      place == LoafText(<<text[1], text[2] + skipped, text[3]>>)
      owner == ScriptOwner(s, slots.env)
      bare == ProfFrame(LoafLabel(O(s, f)))
  IN IF source = Absent THEN IF (IF owner = Absent THEN FALSE ELSE owner.isMuted) THEN <<>> ELSE <<bare>>
     ELSE IF source.isMuted THEN <<>> ELSE <<[bare EXCEPT !.resource = source.url, !.line = place.line, !.column = place.column]>>
\* The frames that a page's profiler sees from a call outwards, with where it was made or <<>>. A built-in function shows where the page's own script calls it.
ProfFrames(s, id, call, site, acc) ==
  LET bottom == LoafSource(s, id, PositionFile(site))
      caller == LoafSource(s, id, PositionFile(call.site))
      o == O(s, call.f)
      isAwait == o.slots.id \in {<<"Await", "fulfilled">>, <<"Await", "rejected">>}
      Seen(f) == IF O(s, f).slots.realm = id THEN ProfFunction(s, f) ELSE <<>>
      own == CASE o.class = "function" -> Seen(call.f)
               [] o.class # "builtin" -> <<>>
               [] isAwait -> LET owner == o.slots.data.owner IN IF owner.kind # "async" THEN <<>> ELSE IF owner.f = Empty THEN <<>> ELSE Seen(owner.f)
               [] OTHER -> IF call.site = <<>> \/ LoafLabel(o) = <<>> THEN <<>> ELSE IF caller = Absent THEN <<>> ELSE IF caller.isMuted THEN <<>> ELSE <<ProfFrame(LoafLabel(o))>>
  IN IF call = Null THEN IF site = <<>> \/ s.realmId # id THEN acc ELSE IF bottom = Absent THEN acc ELSE IF bottom.isMuted THEN acc ELSE Append(acc, [ProfFrame(<<>>) EXCEPT !.resource = bottom.url])
     ELSE ProfFrames(s, id, call.next, call.site, acc \o own)
\* A list with an item, and the item's index from 0.
ProfPut(list, item) == LET at == WebIndexIn(list, item) IN IF at = 0 THEN [list |-> Append(list, item), id |-> Len(list)] ELSE [list |-> list, id |-> at - 1]
ProfTake(s, this) ==
  LET slots == O(s, this).slots
      id == slots.realm
      now == WebClockSince(s, WebPageAt(s, id).born)
      Step(acc, frame) ==
        LET file == IF frame.resource = Absent THEN [list |-> acc.resources, id |-> Absent] ELSE ProfPut(acc.resources, frame.resource)
            found == ProfPut(acc.frames, [name |-> frame.name, resourceId |-> file.id, line |-> frame.line, column |-> frame.column])
            stack == ProfPut(acc.stacks, [parentId |-> acc.id, frameId |-> found.id])
        IN [resources |-> file.list, frames |-> found.list, stacks |-> stack.list, id |-> stack.id]
      got == WebFold(Step, [resources |-> slots.resources, frames |-> slots.frames, stacks |-> slots.stacks, id |-> Absent], Reverse(ProfFrames(s, id, s.callers, <<>>, <<>>)))
      sample == [timestamp |-> now, stackId |-> got.id]
      full == [kind |-> "event", target |-> this, iface |-> "Event", type |-> N("samplebufferfull"), init |-> <<>>]
  IN IF WebPageAt(s, id).isClosed THEN ProfEnd(s, this)
     ELSE IF NumLess(now, slots.due) THEN s
     ELSE IF ~NumLess(NumFromInt(Len(slots.samples)), slots.limit) THEN WebInPage(ProfEnd(s, this), id, LAMBDA t : WebAddTimer(t, PosZero, full)).s
     ELSE SetSlots(s, this, [resources |-> got.resources, frames |-> got.frames, stacks |-> got.stacks, samples |-> Append(slots.samples, sample), due |-> NumAdd(now, slots.sampleInterval.value)])
\* Takes the samples that are due after the clock moves.
ProfTold(s) == IF WebState(s).profilers = <<>> THEN s ELSE WebFold(ProfTake, s, WebState(s).profilers)
