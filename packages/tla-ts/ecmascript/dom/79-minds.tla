\* The built-in AI interfaces (Writing Assistance APIs, Translator and Language Detector APIs, Prompt API, Proofreader API). The host
\* has no model and can't download one, so every option is unavailable.
\* Validates the language tags in some of the options (Writing Assistance APIs §5.2).
MindLanguages(s, tags) == WebFold(LAMBDA acc, tag : IF IsAbrupt(acc) THEN acc ELSE CanonicalizeLocale(acc.s, tag.value, Val(acc)), Ok(s, <<>>), tags)
MindTags(s, options, names) ==
  MindLanguages(s, ConcatMap(names, LAMBDA name : IF name \notin DOMAIN options THEN <<>> ELSE IF name \in {"outputLanguage", "sourceLanguage", "targetLanguage", "correctionExplanationLanguage"} THEN <<options[name]>> ELSE options[name]))
\* Creates an object whose options were validated, unless no model can do what they ask (§5.1).
MindCreate(checked, options, feature) ==
  LET s == checked.s
      signal == IF "signal" \in DOMAIN options THEN options["signal"] ELSE Null
      promise == StreamNewPromise(s)
      tied == IF signal = Null THEN promise.s ELSE WebAddAbort(promise.s, signal, [kind |-> "mind", promise |-> promise.v])
      monitor == WebAlloc(tied, "CreateMonitor", [listeners |-> <<>>, handlers |-> <<>>])
      callback == options["monitor"]
      told == IF "monitor" \notin DOMAIN options THEN Ok(tied, Undefined) ELSE WebLeaveScript(Call(WebEnterCallback(monitor.s, callback, N("CreateMonitorCallback")), callback, Undefined, <<monitor.v>>))
      failure == WebException(told.s, "NotSupportedError", N("The host has no model for these options."))
  IN IF ~WebIsActive(s, WebPage(s).document) THEN WebThrow(s, "InvalidStateError") ELSE IF IsAbrupt(checked) THEN checked
     ELSE IF signal # Null /\ (IF signal = Null THEN FALSE ELSE WebIsAborted(s, signal)) THEN ThrowValue(s, O(s, signal).slots.reason)
     ELSE IF ~PolicyAllows(s, s.realmId, feature) THEN WebThrow(s, "NotAllowedError") ELSE IF IsAbrupt(told) THEN told
     ELSE Ok(WebAddTimer(failure.s, NumFromInt(0), [kind |-> "settle", isDone |-> FALSE, promise |-> promise.v, value |-> failure.v]).s, promise.v)
MindAborted(s, algorithm, reason) == StreamReject(s, algorithm.promise, reason)
\* How available a model is for validated options (§5.3).
MindAvailability(checked, feature) ==
  LET s == checked.s
      promise == StreamNewPromise(s)
      none == SV("unavailable")
  IN IF ~WebIsActive(s, WebPage(s).document) THEN WebThrow(s, "InvalidStateError") ELSE IF IsAbrupt(checked) THEN checked ELSE IF ~PolicyAllows(s, s.realmId, feature) THEN WebResolved(s, none)
     ELSE Ok(WebAddTimer(promise.s, NumFromInt(0), [kind |-> "resolve", promise |-> promise.v, value |-> none]).s, promise.v)

MindWriting(s, options) == MindTags(s, options, <<"expectedInputLanguages", "expectedContextLanguages", "outputLanguage">>)
Summarizer_create(s, this, a) == MindCreate(MindWriting(s, a[1]), a[1], N("summarizer"))
Summarizer_availability(s, this, a) == MindAvailability(MindWriting(s, a[1]), N("summarizer"))
Writer_create(s, this, a) == MindCreate(MindWriting(s, a[1]), a[1], N("writer"))
Writer_availability(s, this, a) == MindAvailability(MindWriting(s, a[1]), N("writer"))
Rewriter_create(s, this, a) == MindCreate(MindWriting(s, a[1]), a[1], N("rewriter"))
Rewriter_availability(s, this, a) == MindAvailability(MindWriting(s, a[1]), N("rewriter"))
MindPair(s, options) == MindTags(s, options, <<"sourceLanguage", "targetLanguage">>)
Translator_create(s, this, a) == MindCreate(MindPair(s, a[1]), a[1], N("translator"))
Translator_availability(s, this, a) == MindAvailability(MindPair(s, a[1]), N("translator"))
LanguageDetector_create(s, this, a) == MindCreate(MindTags(s, a[1], <<"expectedInputLanguages">>), a[1], N("language-detector"))
LanguageDetector_availability(s, this, a) == MindAvailability(MindTags(s, a[1], <<"expectedInputLanguages">>), N("language-detector"))
MindProofs(s, options) == MindTags(s, options, <<"expectedInputLanguages", "correctionExplanationLanguage">>)
Proofreader_create(s, this, a) == MindCreate(MindProofs(s, a[1]), a[1], N("proofreader"))
Proofreader_availability(s, this, a) == MindAvailability(MindProofs(s, a[1]), N("proofreader"))

\* The options of a language model (Prompt API, validate and canonicalize language model options).
MindListOf(options, name) == IF name \in DOMAIN options THEN options[name] ELSE <<>>
MindTool(acc, tool) ==
  LET schema == tool["inputSchema"]
      type == Get(acc.s, schema, SV("type"))
      properties == Get(type.s, schema, SV("properties"))
      required == Get(properties.s, schema, SV("required"))
      isList == IsArray(required.s, Val(required))
      text == JSONStringify(isList.s, schema, Undefined, Undefined)
  IN IF IsAbrupt(acc) THEN acc
     ELSE IF tool["name"].value = <<>> \/ tool["name"].value \in Range(Val(acc)) \/ tool["description"].value = <<>> THEN ThrowTypeError(acc.s)
     ELSE IF IsAbrupt(type) THEN type ELSE IF Val(type) # SV("object") THEN ThrowTypeError(type.s)
     ELSE IF IsAbrupt(properties) THEN properties ELSE IF Val(properties) # Undefined /\ ~IsObject(Val(properties)) THEN ThrowTypeError(properties.s)
     ELSE IF IsAbrupt(required) THEN required
     ELSE IF Val(required) # Undefined /\ (IF Val(required) = Undefined THEN FALSE ELSE IF IsAbrupt(isList) THEN TRUE ELSE Val(isList) # True) THEN ThrowTypeError(required.s)
     ELSE IF IsAbrupt(text) THEN text ELSE IF Val(text) = Undefined THEN ThrowTypeError(text.s) ELSE Ok(text.s, Append(Val(acc), tool["name"].value))
MindModel(s, options) ==
  LET expected == MindListOf(options, "expectedInputs") \o MindListOf(options, "expectedOutputs")
      tagged == MindLanguages(s, ConcatMap(expected, LAMBDA one : MindListOf(one, "languages")))
      tools == options["tools"]
      hasCalls == \E i \in DOMAIN MindListOf(options, "expectedOutputs") : options["expectedOutputs"][i]["type"].value = N("tool-call")
      tooled == WebFold(MindTool, Ok(tagged.s, <<>>), tools)
      prompts == MindListOf(options, "initialPrompts")
      inputs == MindListOf(options, "expectedInputs")
  IN IF IsAbrupt(tagged) THEN tagged ELSE IF tools # <<>> /\ ~hasCalls THEN ThrowTypeError(tagged.s) ELSE IF IsAbrupt(tooled) THEN tooled
     ELSE MindPrompt(tooled.s, prompts, {N("text")} \cup {inputs[i]["type"].value : i \in DOMAIN inputs})
\* Validates the messages that a model starts with (validate and canonicalize a prompt).
MindIsPicture(s, v) == IF ~IsObject(v) THEN FALSE ELSE ~(\E name \in {"LanguageModelToolCall", "LanguageModelToolSuccess", "LanguageModelToolError", "AudioBuffer"} : WebIs(s, v, name))
MindIsSound(s, v) == IF ~IsObject(v) THEN FALSE ELSE WebIs(s, v, "AudioBuffer") \/ WebIs(s, v, "Blob") \/ WebIsSource(s, v)
MindIsPlain(s, v) == IF O(s, v).class = "platform" THEN FALSE ELSE LET text == JSONStringify(s, v, Undefined, Undefined) IN IF IsAbrupt(text) THEN FALSE ELSE Val(text) # Undefined
MindResult(s, one) ==
  LET type == one["type"].value
      v == one["value"]
  IN CASE type \in {N("image"), N("audio")} -> WebThrow(s, "NotSupportedError")
       [] type = N("text") -> IF IsString(v) THEN Ok(s, Undefined) ELSE ThrowTypeError(s)
       [] OTHER -> IF ~IsObject(v) THEN ThrowTypeError(s) ELSE IF MindIsPlain(s, v) THEN Ok(s, Undefined) ELSE WebThrow(s, "DataError")
MindContent(s, role, content, types) ==
  LET type == content["type"].value
      v == content["value"]
      Is(name) == IF IsObject(v) THEN WebIs(s, v, name) ELSE FALSE
      Else(isGood) == IF isGood THEN Ok(s, Undefined) ELSE ThrowTypeError(s)
      args == Slots(s, v).arguments
      isList == IsArray(s, args)
  IN IF (type = N("tool-call") /\ role # N("assistant")) \/ (type = N("tool-response") /\ role # N("user")) THEN ThrowTypeError(s)
     ELSE IF role = N("assistant") /\ type \in {N("image"), N("audio")} THEN WebThrow(s, "NotSupportedError")
     ELSE IF type = N("text") THEN Else(~IsObject(v)) ELSE IF type \notin types THEN WebThrow(s, "NotSupportedError")
     ELSE CASE type = N("image") -> Else(MindIsPicture(s, v)) [] type = N("audio") -> Else(MindIsSound(s, v))
            [] type = N("tool-call") -> IF ~Is("LanguageModelToolCall") THEN ThrowTypeError(s) ELSE IF args = Null THEN Ok(s, Undefined) ELSE IF IsAbrupt(isList) THEN isList
                                        ELSE IF Val(isList) = True \/ ~MindIsPlain(s, args) THEN WebThrow(s, "DataError") ELSE Ok(s, Undefined)
            [] Is("LanguageModelToolSuccess") -> WebFold(LAMBDA acc, one : IF IsAbrupt(acc) THEN acc ELSE MindResult(acc.s, one), Ok(s, Undefined), Slots(s, v).results)
            [] OTHER -> Else(Is("LanguageModelToolError"))
MindPrompt(s, messages, types) ==
  LET Message(acc, i) ==
        LET role == messages[i]["role"].value
            content == messages[i]["content"]
        IN IF IsAbrupt(acc) THEN acc ELSE IF messages[i]["prefix"] = True /\ (role # N("assistant") \/ i # Len(messages)) THEN WebThrow(acc.s, "SyntaxError")
           ELSE IF content.type # "sequence" THEN acc ELSE WebFold(LAMBDA inner, one : IF IsAbrupt(inner) THEN inner ELSE MindContent(inner.s, role, one, types), acc, content.items)
  IN WebFold(Message, Ok(s, Undefined), [i \in DOMAIN messages |-> i] \o <<>>)
LanguageModel_create(s, this, a) == MindCreate(MindModel(s, a[1]), a[1], N("language-model"))
LanguageModel_availability(s, this, a) == MindAvailability(MindModel(s, a[1]), N("language-model"))
LanguageModel_params(s, this, a) == IF WebIsActive(s, WebPage(s).document) THEN WebResolved(s, Null) ELSE WebThrow(s, "InvalidStateError")

WebSlots_LanguageModelToolCall == {"callId", "name", "arguments"}
LanguageModelToolCall_new(s, this, a) ==
  Ok(SetSlots(s, this, [callId |-> a[1]["callId"], name |-> a[1]["name"], arguments |-> IF "arguments" \in DOMAIN a[1] THEN a[1]["arguments"] ELSE Null]), this)
WebSlots_LanguageModelToolError == {"callId", "name", "errorMessage"}
LanguageModelToolError_new(s, this, a) == Ok(SetSlots(s, this, [callId |-> a[1]["callId"], name |-> a[1]["name"], errorMessage |-> a[1]["errorMessage"]]), this)
WebSlots_LanguageModelToolSuccess == {"callId", "name", "result"}
LanguageModelToolSuccess_new(s, this, a) ==
  LET results == a[1]["result"]
      Add(acc, one) == LET made == WebOfDictionary(acc.s, "LanguageModelToolResultContent", one) IN [s |-> made.s, list |-> Append(acc.list, made.v)]
      made == WebFold(Add, [s |-> s, list |-> <<>>], results)
      frozen == WebFrozenArray(made.s, made.list)
  IN Ok(SetSlots(frozen.s, this, [callId |-> a[1]["callId"], name |-> a[1]["name"], results |-> results, result |-> Val(frozen)]), this)
