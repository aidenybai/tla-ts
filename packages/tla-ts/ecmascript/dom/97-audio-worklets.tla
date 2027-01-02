\* AudioWorklet (§1.32). A context's Worklet has the context, port and inner, the number of the port for its scope. The global
\* object of the scope has definitions, [class, specs] by name, the same context and port, and pending, what the constructor
\* of a processor takes. A node has processor, the object that its class made, and isBroken once that threw.
BaseAudioContext_get_audioWorklet(s, this) ==
  LET channel == WebNewChannel(s)
      made == WebAlloc(channel.s, "AudioWorklet", [kind |-> "AudioWorklet", destination |-> N("audioworklet"), home |-> WebHomeOf(s, this), scope |-> 0, context |-> this, port |-> channel.port1, inner |-> channel.id2])
      kept == WebSlotOr(s, this, "worklet", Absent)
  IN IF kept # Absent THEN Ok(s, kept) ELSE Ok(SetSlots(made.s, this, [worklet |-> made.v]), made.v)
WebSlots_AudioWorklet == {"port"}
\* The global object of a new scope of a Worklet, before its first script.
AudioScopeOpened(s, worklet) ==
  LET slots == O(s, worklet).slots
      port == WebReceivePort(s, slots.inner)
  IN IF slots.kind # "AudioWorklet" THEN s ELSE SetSlots(port.s, Intrinsic(s, "GlobalObject"), [context |-> slots.context, port |-> port.v, pending |-> Absent])
AudioWorkletGlobalScope_get_port(s, this) == Ok(s, O(s, this).slots.port)
AudioWorkletGlobalScope_get_currentFrame(s, this) == Ok(s, IntV(O(s, AudioContextOf(s, this)).slots.frame))
AudioWorkletGlobalScope_get_currentTime(s, this) == LET c == O(s, AudioContextOf(s, this)).slots IN Ok(s, Num(NumDivide(NumFromInt(c.frame), c.rate)))
AudioWorkletGlobalScope_get_sampleRate(s, this) == BaseAudioContext_get_sampleRate(s, AudioContextOf(s, this))
AudioWorkletGlobalScope_get_renderQuantumSize(s, this) == BaseAudioContext_get_renderQuantumSize(s, AudioContextOf(s, this))
AudioWorkletGlobalScope_get_performance(s, this) == WebSame(s, this, "performance", "WorkletPerformance", <<>>)
WorkletPerformance_now(s, this, a) == Performance_now(s, this, a)
AudioWorkletGlobalScope_registerProcessor(s, this, a) ==
  LET name == a[1].value
      class == a[2]
      proto == Get(s, class, SV("prototype"))
      told == Get(proto.s, class, SV("parameterDescriptors"))
      list == IF Val(told) = Undefined THEN Ok(told.s, <<>>) ELSE WebConvert(told.s, Val(told), [k |-> "sequence", t |-> [k |-> "dictionary", name |-> "AudioParamDescriptor"]])
      specs == [i \in DOMAIN Val(list) |-> LET d == Val(list)[i] IN
                  [AudioSpec(d["name"].value, d["defaultValue"].value, d["minValue"].value, d["maxValue"].value) EXCEPT !.isSteady = d["automationRate"].value = N("k-rate")]] \o <<>>
      isTwice == \E i, j \in DOMAIN specs : i < j /\ specs[i].name = specs[j].name
      isOut == \E i \in DOMAIN specs : NumLess(specs[i].default, specs[i].min) \/ NumLess(specs[i].max, specs[i].default)
      context == AudioContextOf(s, this)
      done == WorkletDefine(list.s, this, name, [class |-> class, specs |-> specs])
  IN CASE name = <<>> \/ name \in DOMAIN WorkletDefinitions(s, this) -> WebThrow(s, "NotSupportedError")
       [] ~IsConstructor(s, class) -> ThrowTypeError(s)
       [] IsAbrupt(proto) -> proto
       [] ~IsObject(Val(proto)) -> ThrowTypeError(proto.s)
       [] IsAbrupt(told) -> told
       [] IsAbrupt(list) -> list
       [] isTwice -> WebThrow(list.s, "NotSupportedError")
       [] isOut -> WebThrow(list.s, "InvalidStateError")
       [] OTHER -> Ok(SetSlots(done.s, context, [known |-> (name :> specs) @@ WebSlotOr(s, context, "known", <<>>)]), Undefined)

AudioWorkletNode_new(s, this, a) ==
  LET context == a[1]
      name == a[2].value
      o == a[3]
      known == WebSlotOr(s, context, "known", <<>>)
      inputs == AudioCount(o["numberOfInputs"].value)
      outputs == AudioCount(o["numberOfOutputs"].value)
      counts == IF "outputChannelCount" \in DOMAIN o THEN [i \in DOMAIN o["outputChannelCount"] |-> AudioCount(o["outputChannelCount"][i].value)] \o <<>> ELSE Absent
      hasBadCount == IF counts = Absent THEN FALSE ELSE \E i \in DOMAIN counts : counts[i] \notin 1..32
      isMissing == IF counts = Absent THEN FALSE ELSE Len(counts) # outputs
      channel == WebNewChannel(s)
      options == WebOfDictionary(channel.s, "AudioWorkletNodeOptions", o)
      message == WebSerializeWith(options.s, options.v, <<>>)
      slots == [counts |-> counts, port |-> channel.port1, processor |-> Absent, isBroken |-> FALSE] @@ AudioNodeSlots("worklet", context, inputs, outputs)
      r == AudioNodeInit(message.s, this, slots, <<>>, [x \in DOMAIN o \cap {"channelCount", "channelCountMode", "channelInterpretation"} |-> o[x]])
      given == IF "parameterData" \in DOMAIN o THEN o["parameterData"] ELSE <<>>
      Data == WebFold(LAMBDA acc, pair : (pair[1].value :> Num(MathFround(pair[2].value))) @@ acc, <<>>, given)
      specs == known[name]
      made == AudioParamsMake(r.s, this, context, specs, Data)
      map == WebAlloc(SetSlots(made.s, this, [params |-> made.params]), "AudioParamMap", <<>>)
      filled == WebFold(LAMBDA t, spec : WebLikeCall(t, map.v, TRUE, "set", <<Str(spec.name), made.params[spec.name]>>).s, map.s, specs)
      task == [kind |-> "audio", step |-> "construct", node |-> this, name |-> name, message |-> Val(message), port |-> channel.id2]
  IN IF name \notin DOMAIN known THEN WebThrow(s, "InvalidStateError")
     ELSE IF inputs + outputs = 0 \/ hasBadCount THEN WebThrow(s, "NotSupportedError")
     ELSE IF isMissing \/ inputs > 65536 \/ outputs > 65536 THEN WebThrow(s, "IndexSizeError")
     ELSE IF IsAbrupt(message) THEN message ELSE IF IsAbrupt(r) THEN r
     ELSE Ok(WebAddTimer(AudioPull(SetSlots(filled, this, [parameters |-> map.v]), context, this), NumFromInt(0), task).s, this)
WebSlots_AudioWorkletNode == {"parameters", "port"}

\* Runs a step in the scope of a context's Worklet, as a script of that page.
AudioInScope(s, context, Run(_)) ==
  LET scope == O(s, O(s, context).slots.worklet).slots.scope
      old == WebState(s)
      ran == Run(EnterRealm(SetWebState(s, [scriptPage |-> scope]), scope))
  IN [ran EXCEPT !.s = SetWebState(EnterRealm(@, s.realmId), [scriptPage |-> old.scriptPage])]
AudioConstruct(s, task) ==
  LET context == AudioContextOf(s, task.node)
      Make(t) ==
        LET scope == Intrinsic(t, "GlobalObject")
            got == WebDeserializeWith(t, task.message)
            port == WebReceivePort(got.s, task.port)
            class == WorkletDefinitions(t, scope)[task.name].class
            r == WebLeaveScript(Construct(WebEnterScript(SetSlots(port.s, scope, [pending |-> [node |-> task.node, port |-> port.v]])), class, <<Val(got).value>>, class))
        IN [r EXCEPT !.s = SetSlots(@, scope, [pending |-> Absent])]
      made == AudioInScope(s, context, Make)
  IN AudioWake(IF IsAbrupt(made) THEN AudioBreak(made.s, task.node, made.c.value) ELSE SetSlots(made.s, task.node, [processor |-> Val(made)]), context)
\* A processor that threw is silent from then on, and its node gets an ErrorEvent.
AudioBreak(s, node, error) ==
  LET told == AudioInScope(s, AudioContextOf(s, node), LAMBDA t : [s |-> t, v |-> WebErrorFields(t, error)]) IN
  WebAddTimer(SetSlots(told.s, node, [isBroken |-> TRUE]), NumFromInt(0), [kind |-> "audio", step |-> "broken", node |-> node, fields |-> [told.v EXCEPT !["error"] = Null]]).s
AudioWorkletProcessor_new(s, this, a) ==
  LET scope == Intrinsic(s, "GlobalObject")
      pending == O(s, scope).slots.pending
  IN IF pending = Absent THEN ThrowTypeError(s) ELSE Ok(SetSlots(SetSlots(s, this, [node |-> pending.node, port |-> pending.port]), scope, [pending |-> Absent]), this)
WebSlots_AudioWorkletProcessor == {"port"}

\* Frozen arrays of Float32Arrays with some streams, which are the ones of the quantum before when the streams still fit them.
AudioArrayOf(s, channel) ==
  LET buffer == StreamBufferOf(s, WaveBytes(channel)) IN StreamView(buffer.s, "Float32Array", buffer.v, 0, 4 * Len(channel), 4)
AudioArraysOf(s, channels) ==
  WebFold(LAMBDA acc, channel : LET made == AudioArrayOf(acc.s, channel) IN [s |-> made.s, list |-> Append(acc.list, made.v)], [s |-> s, list |-> <<>>], channels)
AudioFitsArrays(s, kept, streams) ==
  IF kept = Absent THEN FALSE ELSE Len(kept.lists) = Len(streams) /\ \A i \in DOMAIN streams :
    Len(kept.lists[i]) = Len(streams[i]) /\ \A k \in DOMAIN streams[i] : StreamViewOf(s, kept.lists[i][k]).length = 4 * Len(streams[i][k])
AudioRefilled(s, kept, streams) ==
  LET Fill(t, array, channel) == SetBufferBytes(t, O(t, array).slots.buffer, StreamViewOf(t, array).offset, WaveBytes(channel)) IN
  WebFold(LAMBDA t, i : WebFold(LAMBDA u, k : Fill(u, kept.lists[i][k], streams[i][k]), t, [k \in DOMAIN streams[i] |-> k]), s, [i \in DOMAIN streams |-> i])
AudioFrozen(s, kept, streams) ==
  LET One(acc, channels) ==
        LET made == AudioArraysOf(acc.s, channels)
            array == WebFrozenArray(made.s, made.list)
        IN [s |-> array.s, lists |-> Append(acc.lists, made.list), arrays |-> Append(acc.arrays, Val(array))]
      all == WebFold(One, [s |-> s, lists |-> <<>>, arrays |-> <<>>], streams)
      whole == WebFrozenArray(all.s, all.arrays)
  IN IF AudioFitsArrays(s, kept, streams) THEN [s |-> AudioRefilled(s, kept, streams), kept |-> kept] ELSE [s |-> whole.s, kept |-> [lists |-> all.lists, v |-> Val(whole)]]
AudioFrozenRecord(s, kept, names, channels) ==
  LET made == AudioArraysOf(s, channels)
      object == WebRecord(made.s, [i \in DOMAIN names |-> <<Str(names[i]), made.list[i]>>] \o <<>>)
      frozen == SetIntegrityLevel(object.s, object.v, "frozen")
  IN IF AudioFitsArrays(s, kept, <<channels>>) THEN [s |-> AudioRefilled(s, kept, <<channels>>), kept |-> kept] ELSE [s |-> frozen.s, kept |-> [lists |-> <<made.list>>, v |-> object.v]]
\* Calls process() of a node's processor for a quantum (§2.4).
AudioProcess(run, entry, memory, rate, quantum) ==
  LET slots == entry.slots
      now == O(run.s, entry.node).slots
      kept == IF memory = Absent THEN [isActive |-> TRUE, inputs |-> Absent, outputs |-> Absent, values |-> Absent] ELSE memory
      all == [i \in DOMAIN entry.feeds |-> AudioInput(run, entry, i)] \o <<>>
      isLive == ~now.isBroken /\ now.processor # Absent /\ (kept.isActive \/ \E i \in DOMAIN all : all[i].isLive)
      Whole(stream) == [k \in DOMAIN stream |-> WaveWhole(stream[k], quantum)] \o <<>>
      ins == [i \in DOMAIN all |-> IF all[i].isLive THEN Whole(all[i].stream) ELSE <<>>] \o <<>>
      Count(j) == CASE slots.counts # Absent -> slots.counts[j] [] Len(all) = 1 /\ slots.outputs = 1 -> Len(all[1].stream) [] OTHER -> 1
      blank == [j \in 1..slots.outputs |-> Repeat(WaveZeros(quantum), Count(j)) \o <<>>] \o <<>>
      names == SetToSeqFrom(DOMAIN entry.params, <<>>)
      values == [i \in DOMAIN names |-> AudioTimeline(run, entry.params[names[i]], rate, quantum)] \o <<>>
      Go(t) ==
        LET inputs == AudioFrozen(t, kept.inputs, ins)
            outputs == AudioFrozen(inputs.s, kept.outputs, blank)
            given == AudioFrozenRecord(outputs.s, kept.values, names, values)
            entered == WebEnterScript(given.s)
            process == Get(entered, now.processor, SV("process"))
            r == IF IsAbrupt(process) THEN process ELSE IF ~IsCallable(process.s, Val(process)) THEN ThrowTypeError(process.s)
                 ELSE Call(process.s, Val(process), now.processor, <<inputs.kept.v, outputs.kept.v, given.kept.v>>)
        IN [kept |-> [inputs |-> inputs.kept, outputs |-> outputs.kept, values |-> given.kept]] @@ WebLeaveScript(r)
      done == AudioInScope(SetSlots(run.s, slots.context, [frame |-> run.frame]), slots.context, Go)
      Out(j) == LET list == done.kept.outputs.lists[j] IN [k \in DOMAIN list |-> LET channel == AudioNumbers(done.s, list[k]) IN IF channel = <<>> THEN Empty ELSE channel] \o <<>>
  IN IF ~isLive THEN [s |-> run.s] @@ AudioIdle(entry, memory)
     ELSE IF IsAbrupt(done) THEN [s |-> AudioBreak(done.s, entry.node, done.c.value)] @@ AudioIdle(entry, memory)
     ELSE [s |-> done.s] @@ AudioDone([j \in 1..slots.outputs |-> Out(j)] \o <<>>, [isActive |-> ToBoolean(Val(done)) = True, inputs |-> done.kept.inputs, outputs |-> done.kept.outputs, values |-> done.kept.values], TRUE)
