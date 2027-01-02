\* The Web Speech API (https://webaudio.github.io/web-speech-api). A remote service recognizes speech, and the microphone is in a silent
\* room, so a session ends without speech. No language packs are on the device. One voice speaks sixteen code units a second.

\* Recognition. A session is "off", "on", or "ending", and turn counts the sessions.
SpeechPatience == NumFromInt(8000)
SpeechIsLive(s) == WebIsActive(s, WebPage(s).document)
SpeechLater(s, target, ms, act) == WebAddTimer(s, ms, [kind |-> "device", step |-> "speech", target |-> target, turn |-> O(s, target).slots.turn, act |-> act]).s
SpeechRefuse(s, target, act) == WebAddTimer(s, NumFromInt(0), [kind |-> "device", step |-> "speechError", target |-> target, code |-> act[1], text |-> act[2]]).s
SpeechRefused(s, target, code, text) == WebFireWith(s, target, "SpeechRecognitionErrorEvent", N("error"), [error |-> code, message |-> text]).s
WebSlots_SpeechRecognition == {"grammars", "lang", "continuous", "interimResults", "unspokenPunctuation", "maxAlternatives", "processLocally"}
SpeechRecognition_new(s, this, a) ==
  LET grammars == WebAlloc(s, "SpeechGrammarList", [grammarList |-> <<>>])
      phrases == ObservedMake(grammars.s, this, [k |-> "interface", name |-> "SpeechRecognitionPhrase"])
  IN Ok(SetSlots(phrases.s, this, DeviceTarget @@ [grammars |-> grammars.v, lang |-> EmptyStr, continuous |-> False, interimResults |-> False, unspokenPunctuation |-> False,
       maxAlternatives |-> IntV(1), processLocally |-> False, phrases |-> Val(phrases), session |-> "off", turn |-> 0]), this)
SpeechRecognition_get_phrases(s, this) == Ok(s, O(s, this).slots.phrases)
SpeechRecognition_set_phrases(s, this, v) == ObservedFill(s, O(s, this).slots.phrases, v)
SpeechStart(s, this, asksMicrophone) ==
  LET slots == O(s, this).slots
      id == s.realmId
      isDenied == asksMicrophone /\ (~PolicyAllows(s, id, N("microphone")) \/ PermissionAt(s, id, N("microphone")) = N("denied"))
      begun == SetSlots(s, this, [session |-> "on", turn |-> slots.turn + 1])
      state == CASE ObservedItems(s, slots.phrases) # <<>> -> SpeechRefuse(s, this, <<SV("phrases-not-supported"), SV("The service takes no phrases.")>>)
                 [] slots.processLocally = True -> SpeechRefuse(s, this, <<SV("service-not-allowed"), SV("Recognition on the device isn't available.")>>)
                 [] isDenied -> SpeechLater(begun, this, NumFromInt(0), "deny")
                 [] OTHER -> SpeechLater(begun, this, NumFromInt(0), "start")
  IN IF ~SpeechIsLive(s) \/ slots.session # "off" THEN WebThrow(s, "InvalidStateError") ELSE Ok(state, Undefined)
SpeechRecognition_start(s, this, a) ==
  LET track == O(s, a[1]).slots IN
  IF a = <<>> THEN SpeechStart(s, this, TRUE) ELSE IF track.kind # N("audio") \/ ~track.isLive THEN WebThrow(s, "InvalidStateError") ELSE SpeechStart(s, this, FALSE)
SpeechRecognition_stop(s, this, a) ==
  Ok(IF O(s, this).slots.session # "on" THEN s ELSE SpeechLater(SetSlots(s, this, [session |-> "ending"]), this, NumFromInt(0), "stop"), Undefined)
SpeechRecognition_abort(s, this, a) == SpeechRecognition_stop(s, this, a)
SpeechRun(s, task) ==
  LET this == task.target
      Fire(t, type) == WebFire(t, this, type).s
      Off(t) == SetSlots(t, this, [session |-> "off"])
  IN IF O(s, this).slots.turn # task.turn \/ O(s, this).slots.session = "off" THEN s
     ELSE CASE task.act = "start" -> SpeechLater(Fire(Fire(s, N("start")), N("audiostart")), this, SpeechPatience, "silence")
            [] task.act = "stop" -> Fire(Off(Fire(s, N("audioend"))), N("end"))
            [] task.act = "silence" -> Fire(SpeechRefused(Off(Fire(s, N("audioend"))), this, SV("no-speech"), SV("No speech was detected.")), N("end"))
            [] task.act = "deny" -> Fire(SpeechRefused(Off(s), this, SV("not-allowed"), SV("The microphone may not be used.")), N("end"))
\* Settles a question about language packs once its languages are known to be valid.
SpeechAsked(s, options, answer) ==
  LET checked == MindLanguages(s, options["langs"])
      promise == StreamNewPromise(checked.s)
  IN IF ~SpeechIsLive(s) THEN WebThrow(s, "InvalidStateError") ELSE IF IsAbrupt(checked) THEN WebThrow(checked.s, "SyntaxError") ELSE Ok(DeviceAfter(promise.s, promise.v, answer), promise.v)
SpeechRecognition_available(s, this, a) ==
  SpeechAsked(s, a[1], IF a[1]["langs"] = <<>> \/ a[1]["processLocally"] = True \/ ~PolicyAllows(s, s.realmId, N("on-device-speech-recognition")) THEN SV("unavailable") ELSE SV("available"))
SpeechRecognition_install(s, this, a) ==
  LET refusal == WebException(s, "NotAllowedError", N("The document may not recognize speech on the device. A cross-origin iframe needs the permissions policy on-device-speech-recognition."))
  IN IF SpeechIsLive(s) /\ ~PolicyAllows(s, s.realmId, N("on-device-speech-recognition")) THEN ThrowValue(refusal.s, refusal.v) ELSE SpeechAsked(s, a[1], False)

WebSlots_SpeechGrammar == {"src", "weight"}
SpeechGrammarList_new(s, this, a) == Ok(SetSlots(s, this, [grammarList |-> <<>>]), this)
SpeechGrammarList_count(s, this) == Len(O(s, this).slots.grammarList)
SpeechGrammarList_at(s, this, i) == Ok(s, O(s, this).slots.grammarList[i + 1])
SpeechGrammarList_get_length(s, this) == Ok(s, IntV(SpeechGrammarList_count(s, this)))
SpeechGrammarList_item(s, this, a) == WebItemOr(s, this, a[1])
SpeechGrammarAdd(s, this, src, weight) ==
  LET made == WebAlloc(s, "SpeechGrammar", [src |-> src, weight |-> weight]) IN Ok(SetSlots(made.s, this, [grammarList |-> Append(O(made.s, this).slots.grammarList, made.v)]), Undefined)
SpeechGrammarList_addFromUri(s, this, a) == SpeechGrammarAdd(s, this, a[1], a[2])
SpeechGrammarList_addFromString(s, this, a) == SpeechGrammarAdd(s, this, Str(N("data:,") \o WebPercentEncode(a[1].value, WebUserinfoSet)), a[2])
WebSlots_SpeechRecognitionPhrase == {"phrase", "boost"}
SpeechRecognitionPhrase_new(s, this, a) ==
  IF NumLess(a[2].value, PosZero) \/ NumLess(NumFromInt(10), a[2].value) THEN WebThrow(s, "SyntaxError") ELSE Ok(SetSlots(s, this, [phrase |-> a[1], boost |-> a[2]]), this)

\* Synthesis. The queue starts with the utterance that is spoken, whose phase is "asked" until its start event, then "on" or "held".
\* While one is spoken, a pause or resume takes effect with its event, and wants is the state it leads to.
Window_get_speechSynthesis(s, this) ==
  WebSame(s, this, "speechSynthesis", "SpeechSynthesis", DeviceTarget @@ [queue |-> <<>>, phase |-> "none", isPaused |-> FALSE, wants |-> FALSE, since |-> 0, spoken |-> 0, turn |-> 0])
WebSlots_SpeechSynthesisVoice == {"voiceURI", "name", "lang", "localService", "default"}
SpeechSynthesis_getVoices(s, this, a) ==
  LET voice == WebSame(s, this, "voice", "SpeechSynthesisVoice", [voiceURI |-> SV("urn:tla-ts:voice"), name |-> SV("Built-in voice"), lang |-> SV("en-US"), localService |-> True, default |-> True])
  IN CreateArrayFromList(voice.s, <<Val(voice)>>)
WebSlots_SpeechSynthesisUtterance == {"text", "lang", "voice", "volume", "rate", "pitch"}
SpeechSynthesisUtterance_new(s, this, a) ==
  Ok(SetSlots(s, this, DeviceTarget @@ [text |-> IF a[1] = Absent THEN EmptyStr ELSE a[1], lang |-> EmptyStr, voice |-> Null, volume |-> IntV(1), rate |-> IntV(1), pitch |-> IntV(1), speaker |-> Absent]), this)
SpeechSynthesis_get_pending(s, this) == LET slots == O(s, this).slots IN Ok(s, Bool(Len(slots.queue) > (IF slots.phase = "none" THEN 0 ELSE 1)))
SpeechSynthesis_get_speaking(s, this) == Ok(s, Bool(O(s, this).slots.phase # "none"))
SpeechSynthesis_get_paused(s, this) == Ok(s, Bool(O(s, this).slots.isPaused))
SpeechMs(s, utterance) == LET slots == O(s, utterance).slots IN NumToInt(MathCeil(NumDiv(NumFromInt(Len(slots.text.value) * 125), NumMul(slots.rate.value, NumFromInt(2)))))
\* The fields of an event about an utterance of which some milliseconds were spoken.
SpeechFields(s, utterance, spoken) ==
  LET whole == SpeechMs(s, utterance)
      size == Len(O(s, utterance).slots.text.value)
  IN [utterance |-> utterance, charIndex |-> IntV(IF whole = 0 THEN size ELSE NumToInt(MathFloor(NumDiv(NumMul(NumFromInt(spoken), NumFromInt(size)), NumFromInt(whole))))), charLength |-> IntV(0),
      elapsedTime |-> Num(MathFround(NumDiv(NumFromInt(spoken), NumFromInt(1000)))), name |-> EmptyStr]
SpeechFire(s, utterance, type, spoken) == WebFireWith(s, utterance, "SpeechSynthesisEvent", type, SpeechFields(s, utterance, spoken)).s
SpeechFail(s, utterance, code, spoken) ==
  WebAddTimer(s, NumFromInt(0), [kind |-> "device", step |-> "speechFailed", target |-> utterance, code |-> code, fields |-> SpeechFields(s, utterance, spoken)]).s
SpeechNext(s, this) ==
  LET slots == O(s, this).slots IN
  IF slots.queue = <<>> \/ slots.isPaused \/ slots.phase # "none" THEN s
  ELSE SpeechLater(SetSlots(s, this, [phase |-> "asked", turn |-> slots.turn + 1, spoken |-> 0]), this, NumFromInt(0), "begin")
SpeechSynthesis_speak(s, this, a) ==
  LET slots == O(s, a[1]).slots
      Within(n, low, high) == ~NumLess(n, low) /\ ~NumLess(high, n)
      isFit == Within(slots.volume.value, PosZero, OneNum) /\ Within(slots.rate.value, MathFround(StrToNum(N("0.1"))), NumFromInt(10)) /\ Within(slots.pitch.value, PosZero, NumFromInt(2))
      owned == SetSlots(s, a[1], [speaker |-> this])
  IN IF slots.speaker \notin {Absent, this} THEN WebThrow(s, "InvalidStateError")
     ELSE Ok(CASE ~UserHasActed(s, WebHomeOf(s, this)) -> SpeechFail(owned, a[1], SV("not-allowed"), 0)
               [] ~isFit -> SpeechFail(owned, a[1], SV("invalid-argument"), 0)
               [] Len(slots.text.value) > 32767 -> SpeechFail(owned, a[1], SV("text-too-long"), 0)
               [] OTHER -> SpeechNext(SetSlots(owned, this, [queue |-> Append(O(s, this).slots.queue, a[1])]), this), Undefined)
SpeechSpoken(s, slots) == slots.spoken + (IF slots.phase = "on" THEN WebState(s).time - slots.since ELSE 0)
SpeechSynthesis_cancel(s, this, a) ==
  LET slots == O(s, this).slots
      hasBegun == slots.phase \in {"on", "held"}
      Fail(t, i) == IF i = 1 /\ hasBegun THEN SpeechFail(t, slots.queue[i], SV("interrupted"), SpeechSpoken(s, slots)) ELSE SpeechFail(t, slots.queue[i], SV("canceled"), 0)
  IN Ok(WebFold(Fail, SetSlots(s, this, [queue |-> <<>>, phase |-> "none", turn |-> slots.turn + 1, isPaused |-> slots.wants]), [i \in DOMAIN slots.queue |-> i] \o <<>>), Undefined)
SpeechWish(s, this, wants) ==
  LET slots == O(s, this).slots
      wished == SetSlots(s, this, [wants |-> wants])
  IN Ok(IF slots.phase \in {"on", "held"} THEN SpeechLater(wished, this, NumFromInt(0), "settle")
        ELSE SpeechNext(SetSlots(wished, this, IF wants THEN [isPaused |-> TRUE, phase |-> "none", turn |-> slots.turn + 1] ELSE [isPaused |-> FALSE]), this), Undefined)
SpeechSynthesis_pause(s, this, a) == SpeechWish(s, this, TRUE)
SpeechSynthesis_resume(s, this, a) == SpeechWish(s, this, FALSE)
SpeechSay(s, task) ==
  LET this == task.target
      slots == O(s, this).slots
      one == slots.queue[1]
      spoken == SpeechSpoken(s, slots)
      Going(t, from) == SpeechLater(SetSlots(t, this, [phase |-> "on", since |-> WebState(s).time, isPaused |-> FALSE]), this, NumFromInt(IntegerMax(0, SpeechMs(t, one) - from)), "finish")
      held == SetSlots(s, this, [phase |-> "held", spoken |-> spoken, turn |-> slots.turn + 1, isPaused |-> TRUE])
      done == SpeechNext(SetSlots(s, this, [queue |-> Tail(slots.queue), phase |-> "none", isPaused |-> slots.wants]), this)
  IN IF slots.turn # task.turn THEN s
     ELSE CASE task.act = "begin" -> SpeechFire(Going(s, 0), one, N("start"), 0)
            [] task.act = "finish" -> SpeechFire(done, one, N("end"), SpeechMs(s, one))
            [] slots.wants /\ slots.phase = "on" -> SpeechFire(held, one, N("pause"), spoken)
            [] ~slots.wants /\ slots.phase = "held" -> SpeechFire(Going(s, spoken), one, N("resume"), spoken)
            [] OTHER -> s
SpeechFailed(s, task) == WebFireWith(s, task.target, "SpeechSynthesisErrorEvent", N("error"), [error |-> task.code] @@ task.fields).s
