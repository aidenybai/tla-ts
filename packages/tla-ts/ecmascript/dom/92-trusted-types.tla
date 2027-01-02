\* Trusted Types. The slots of a trusted object are its data, and those of TrustedHTMLParserOptions config (a sanitizer's configuration
\* or Absent) and runs. A factory's are policy (its default policy or Null) and names, and a policy's name and options.
TrustName(type) ==
  CASE type = "TrustedHTML" -> SV("TrustedHTML") [] type = "TrustedScript" -> SV("TrustedScript") [] type = "TrustedScriptURL" -> SV("TrustedScriptURL") [] OTHER -> SV("TrustedHTMLParserOptions")
TrustIs(s, v, type) == IF IsObject(v) THEN WebIs(s, v, type) ELSE FALSE
\* The units of a value that is a string or a trusted object.
TrustUnits(s, v) == IF IsObject(v) THEN O(s, v).slots.data ELSE WebUnits(v)
TrustData(s, this) == Ok(s, Str(O(s, this).slots.data))
TrustedHTML_toString(s, this, a) == TrustData(s, this)
TrustedHTML_toJSON(s, this, a) == TrustData(s, this)
TrustedScript_toString(s, this, a) == TrustData(s, this)
TrustedScript_toJSON(s, this, a) == TrustData(s, this)
TrustedScriptURL_toString(s, this, a) == TrustData(s, this)
TrustedScriptURL_toJSON(s, this, a) == TrustData(s, this)

\* What the policies of a page say (§5.1).
TrustRules(policy) == LET values == CspRule(policy, N("require-trusted-types-for")) IN IF values = Absent THEN FALSE ELSE CspHas(values, N("'script'"))
TrustNeeds(s, isStrict) == LET list == WebPage(s).csp.list IN \E i \in DOMAIN list : TrustRules(list[i]) /\ (list[i].isEnforced \/ ~isStrict)
TrustIsOn(s, home) == WebPageAt(s, home).csp.list # <<>>
\* Reports a value of the wrong type for a sink, as [s, isBlocked].
TrustMismatch(s, sink, units) ==
  LET starts == <<N("function anonymous"), N("async function anonymous"), N("function* anonymous"), N("async function* anonymous")>>
      start == IF sink # N("Function") THEN <<>> ELSE SelectSeq(starts, LAMBDA x : FetchStarts(units, x))
      sample == IF start = <<>> THEN units ELSE WebFrom(units, Len(start[1]) + 1)
      broken == SelectSeq(WebPage(s).csp.list, TrustRules)
      Report(t, policy) == CspReport(t, policy, N("require-trusted-types-for"), N("trusted-types-sink"), Null, sink \o <<124>> \o CspClipped(sample))
  IN [s |-> WebFold(Report, s, broken), isBlocked |-> \E i \in DOMAIN broken : broken[i].isEnforced]
\* Whether the page's policies let a policy be made, as [s, isBlocked].
TrustCreation(s, name, names) ==
  LET isName == name # <<>> /\ \A i \in DOMAIN name : name[i] \in WebAsciiAlpha \cup 48..57 \cup {35, 37, 45, 46, 47, 61, 64, 95}
      IsBroken(policy) ==
        LET values == CspRule(policy, N("trusted-types")) IN
        IF values = Absent THEN FALSE
        ELSE (name \in names /\ ~CspHas(values, N("'allow-duplicates'"))) \/ ~(<<42>> \in Range(values) \/ (isName /\ name \in Range(values)))
      broken == SelectSeq(WebPage(s).csp.list, IsBroken)
  IN [s |-> WebFold(LAMBDA t, policy : CspReport(t, policy, N("trusted-types"), N("trusted-types-policy"), Null, CspClipped(name)), s, broken), isBlocked |-> \E i \in DOMAIN broken : broken[i].isEnforced]

\* Factories (§2.3.1).
WindowOrWorkerGlobalScope_get_trustedTypes(s, this) == WebSame(s, Intrinsic(s, "GlobalObject"), "trustedTypes", "TrustedTypePolicyFactory", [policy |-> Null, names |-> {}])
TrustedTypePolicyFactory_get_emptyHTML(s, this) == WebSame(s, this, "emptyHTML", "TrustedHTML", [data |-> <<>>])
TrustedTypePolicyFactory_get_emptyScript(s, this) == WebSame(s, this, "emptyScript", "TrustedScript", [data |-> <<>>])
TrustedTypePolicyFactory_get_defaultPolicy(s, this) == Ok(s, O(s, this).slots.policy)
TrustedTypePolicyFactory_isHTML(s, this, a) == Ok(s, Bool(TrustIs(s, a[1], "TrustedHTML")))
TrustedTypePolicyFactory_isScript(s, this, a) == Ok(s, Bool(TrustIs(s, a[1], "TrustedScript")))
TrustedTypePolicyFactory_isScriptURL(s, this, a) == Ok(s, Bool(TrustIs(s, a[1], "TrustedScriptURL")))
TrustedTypePolicyFactory_createPolicy(s, this, a) ==
  LET name == a[1].value
      slots == O(s, this).slots
      checked == TrustCreation(s, name, slots.names)
      made == WebAlloc(checked.s, "TrustedTypePolicy", [name |-> name, options |-> a[2]])
      isDefault == name = N("default")
  IN IF checked.isBlocked \/ (isDefault /\ slots.policy # Null) THEN ThrowTypeError(checked.s)
     ELSE Ok(SetSlots(made.s, this, [names |-> slots.names \cup {name}, policy |-> IF isDefault THEN made.v ELSE slots.policy]), made.v)
TrustNamespaceOf(v) == IF v \in {Null, EmptyStr} THEN WebHtmlNamespace ELSE v
TrustedTypePolicyFactory_getAttributeType(s, this, a) ==
  LET ns == TrustNamespaceOf(a[3])
      data == TrustAttribute(WebElementInterface(ns, WebLower(a[1].value)), ns, IF a[4] = EmptyStr THEN Null ELSE a[4], WebLower(a[2].value))
  IN Ok(s, IF data = Absent THEN Null ELSE TrustName(data.type))
TrustedTypePolicyFactory_getPropertyType(s, this, a) ==
  LET iface == WebElementInterface(TrustNamespaceOf(a[3]), WebLower(a[1].value))
      name == a[2].value
  IN Ok(s, CASE name \in {N("innerHTML"), N("outerHTML")} \/ (iface = "HTMLIFrameElement" /\ name = N("srcdoc")) -> TrustName("TrustedHTML")
             [] iface = "HTMLScriptElement" /\ name = N("src") -> TrustName("TrustedScriptURL")
             [] iface = "HTMLScriptElement" /\ name \in {N("innerText"), N("text"), N("textContent")} -> TrustName("TrustedScript")
             [] OTHER -> Null)

\* Policies (§2.3.2).
TrustedTypePolicy_get_name(s, this) == Ok(s, Str(O(s, this).slots.name))
TrustedTypePolicy_createHTML(s, this, a) == TrustCreate(s, this, "TrustedHTML", a[1], a[2])
TrustedTypePolicy_createScript(s, this, a) == TrustCreate(s, this, "TrustedScript", a[1], a[2])
TrustedTypePolicy_createScriptURL(s, this, a) == TrustCreate(s, this, "TrustedScriptURL", a[1], a[2])
TrustedTypePolicy_createParserOptions(s, this, a) ==
  LET got == IF TrustFunction(s, this, "TrustedHTMLParserOptions") = Absent THEN ThrowTypeError(s) ELSE TrustAsk(s, this, "TrustedHTMLParserOptions", a[1], a[2]) IN
  IF IsAbrupt(got) THEN got ELSE IF Val(got) = Empty THEN ThrowTypeError(got.s) ELSE TrustParserOptions(got.s, Val(got))
TrustFunction(s, policy, type) ==
  LET key == CASE type = "TrustedHTML" -> "createHTML" [] type = "TrustedScript" -> "createScript" [] type = "TrustedScriptURL" -> "createScriptURL" [] OTHER -> "createParserOptions"
      options == O(s, policy).slots.options
  IN IF key \in DOMAIN options THEN options[key] ELSE Absent
\* Calls a policy's function (§4.3), for a string, a dictionary of parser options, or Empty where it gives neither.
TrustAsk(s, policy, type, value, args) ==
  LET isOptions == type = "TrustedHTMLParserOptions"
      argument == IF isOptions THEN TrustArgument(s, value) ELSE Ok(s, value)
      called == Call(argument.s, TrustFunction(s, policy, type), Undefined, <<Val(argument)>> \o args)
      read == IF isOptions THEN WebConvert(called.s, Val(called), [k |-> "dictionary", name |-> "SetHTMLUnsafeOptions"]) ELSE ToStr(called.s, Val(called))
  IN IF IsAbrupt(argument) THEN argument ELSE IF IsAbrupt(called) THEN called ELSE IF IsNullish(Val(called)) THEN Ok(called.s, Empty)
     ELSE IF IsAbrupt(read) \/ type # "TrustedScriptURL" THEN read ELSE Ok(read.s, Str(WebScalars(Val(read).value)))
TrustCreate(s, this, type, value, args) ==
  LET got == IF TrustFunction(s, this, type) = Absent THEN ThrowTypeError(s) ELSE TrustAsk(s, this, type, value, args)
      made == WebAlloc(got.s, type, [data |-> IF Val(got) = Empty THEN <<>> ELSE Val(got).value])
  IN IF IsAbrupt(got) THEN got ELSE Ok(made.s, made.v)
\* The object that a policy's createParserOptions has for its options.
TrustArgument(s, options) ==
  LET config == SanitizerFrom(s, options, FALSE)
      sanitizer == WebAlloc(s, "Sanitizer", [config |-> Val(config)])
      isPlain == Val(config) = Absent
      made == WebRecord(IF isPlain THEN s ELSE sanitizer.s, <<<<SV("runScripts"), Bool(SanitizerRuns(s, options))>>>> \o (IF isPlain THEN <<>> ELSE <<<<SV("sanitizer"), sanitizer.v>>>>))
  IN IF IsAbrupt(config) THEN config ELSE Ok(made.s, made.v)
TrustParserOptions(s, options) ==
  LET config == SanitizerFrom(s, options, FALSE)
      made == WebAlloc(s, "TrustedHTMLParserOptions", [config |-> Val(config), runs |-> SanitizerRuns(s, options)])
  IN IF IsAbrupt(config) THEN config ELSE Ok(made.s, made.v)

\* The strings that sinks take (§4.5), as completions. A sink belongs to the page that its object is of, home.
TrustDefault(s) == LET factory == WebSlotOr(s, Intrinsic(s, "GlobalObject"), "trustedTypes", Absent) IN IF factory = Absent THEN Null ELSE O(s, factory).slots.policy
TrustDefaultHas(s, type) == LET policy == TrustDefault(s) IN IF policy = Null THEN FALSE ELSE TrustFunction(s, policy, type) # Absent
TrustString(s, home, type, v, sink) ==
  LET units == TrustUnits(s, v) IN
  IF TrustIs(s, v, type) \/ ~TrustIsOn(s, home) THEN Ok(s, Str(units)) ELSE WebInPage(s, home, LAMBDA t : TrustConvert(t, type, units, sink))
TrustConvert(s, type, units, sink) ==
  LET got == IF TrustDefaultHas(s, type) THEN TrustAsk(s, TrustDefault(s), type, Str(units), <<TrustName(type), Str(sink)>>) ELSE Ok(s, Empty)
      refused == TrustMismatch(got.s, sink, units)
  IN IF ~TrustNeeds(s, FALSE) THEN Ok(s, Str(units)) ELSE IF IsAbrupt(got) THEN got ELSE IF Val(got) # Empty THEN got
     ELSE IF refused.isBlocked THEN ThrowTypeError(refused.s) ELSE Ok(refused.s, Str(units))
\* The URL that a javascript: URL with a script runs, as [s, isBlocked, url]. A default policy that gives no URL breaks the rule too.
TrustScriptUrl(s, url, source) ==
  LET sink == N("Location href")
      got == IF TrustDefaultHas(s, "TrustedScript") THEN TrustAsk(s, TrustDefault(s), "TrustedScript", Str(source), <<TrustName("TrustedScript"), Str(sink)>>) ELSE Ok(s, Empty)
      given == IF IsAbrupt(got) THEN Empty ELSE Val(got)
      turned == IF given = Empty THEN [ok |-> FALSE] ELSE WebParseUrl(N("javascript:") \o given.value, Empty)
      refused == TrustMismatch(got.s, sink, source)
  IN IF ~TrustNeeds(s, FALSE) THEN [s |-> s, isBlocked |-> FALSE, url |-> url] ELSE IF turned.ok THEN [s |-> got.s, isBlocked |-> FALSE, url |-> turned.url] ELSE [s |-> refused.s, isBlocked |-> refused.isBlocked, url |-> url]
\* The options that a parser of HTML takes (§4.6): what was given, or a TrustedHTMLParserOptions.
TrustOptions(s, home, options, isRequired, sink, isAuthors) ==
  IF ~SanitizerIsRecord(options) \/ ~TrustIsOn(s, home) THEN Ok(s, options) ELSE WebInPage(s, home, LAMBDA t : TrustVet(t, options, isRequired, sink, isAuthors))
TrustVet(s, options, isRequired, sink, isAuthors) ==
  LET given == IF "sanitizer" \in DOMAIN options THEN options["sanitizer"] ELSE <<>>
      isUnvetted == SanitizerRuns(s, options) \/ DOMAIN given # {}
      hasPolicy == TrustDefaultHas(s, "TrustedHTMLParserOptions")
      got == IF hasPolicy THEN TrustAsk(s, TrustDefault(s), "TrustedHTMLParserOptions", options, <<TrustName("TrustedHTMLParserOptions"), Str(sink)>>) ELSE Ok(s, Empty)
      refused == TrustMismatch(got.s, sink, <<>>)
  IN IF ~TrustNeeds(s, FALSE) \/ (~hasPolicy /\ ~isRequired /\ ~(isAuthors /\ isUnvetted)) THEN Ok(s, options)
     ELSE IF IsAbrupt(got) THEN got ELSE IF Val(got) # Empty THEN TrustParserOptions(got.s, Val(got))
     ELSE IF refused.isBlocked THEN ThrowTypeError(refused.s) ELSE Ok(refused.s, options)
\* The markup and the options that a sink takes (§4.4), as a completion of [text, options].
TrustInput(s, home, v, options, sink, isAuthors, isHtml) ==
  LET vetted == IF isHtml THEN TrustOptions(s, home, options, FALSE, sink, isAuthors) ELSE Ok(s, options)
      html == IF ~SanitizerIsRecord(Val(vetted)) THEN Ok(vetted.s, Str(TrustUnits(vetted.s, v))) ELSE TrustString(vetted.s, home, "TrustedHTML", v, sink)
  IN IF IsAbrupt(vetted) THEN vetted ELSE IF IsAbrupt(html) THEN html ELSE Ok(html.s, [text |-> Val(html).value, options |-> Val(vetted)])

\* Runs a step with what a sink takes. A step gets the state, and the string, or the arguments with both parts of the input.
TrustThen(s, home, type, v, sink, Run(_, _)) == LET got == TrustString(s, home, type, v, sink) IN IF IsAbrupt(got) THEN got ELSE Run(got.s, Val(got))
TrustMarkup(s, this, v, sink, Run(_, _)) ==
  LET got == TrustInput(s, WebHomeOf(s, this), v, <<>>, sink, FALSE, WebIsHtmlDocument(s, O(s, this).slots.doc)) IN IF IsAbrupt(got) THEN got ELSE Run(got.s, Val(got))
TrustUnsafe(s, this, a, sink, Run(_, _)) ==
  LET got == TrustInput(s, WebHomeOf(s, this), a[1], a[2], sink, TRUE, TRUE) IN IF IsAbrupt(got) THEN got ELSE Run(got.s, <<Str(Val(got).text), Val(got).options>>)
TrustStream(s, this, a, sink, Run(_, _)) ==
  LET got == TrustOptions(s, WebHomeOf(s, this), a[1], TRUE, sink, TRUE) IN IF IsAbrupt(got) THEN got ELSE Run(got.s, <<Val(got)>>)

\* Attributes (§4.9 and §4.10). What an attribute of an element's interface takes is [type, sink], or Absent.
TrustAttribute(iface, elementNs, ns, local) ==
  LET size == Len(local)
      isHandler == ns = Null /\ elementNs \in {WebHtmlNamespace, SanitizerSvg, SanitizerMath} /\ size > 2 /\ SubSeq(local, 1, 2) = N("on") /\ SubSeq(local, 3, size) \in WebHandlerNames
  IN CASE isHandler -> [type |-> "TrustedScript", sink |-> N("Element ") \o local]
       [] iface = "HTMLIFrameElement" /\ ns = Null /\ local = N("srcdoc") -> [type |-> "TrustedHTML", sink |-> N("HTMLIFrameElement srcdoc")]
       [] iface = "HTMLScriptElement" /\ ns = Null /\ local = N("src") -> [type |-> "TrustedScriptURL", sink |-> N("HTMLScriptElement src")]
       [] iface = "SVGScriptElement" /\ ns \in {Null, HtmlXlink} /\ local = N("href") -> [type |-> "TrustedScriptURL", sink |-> N("SVGScriptElement href")]
       [] OTHER -> Absent
TrustValue(s, element, ns, local, v) ==
  LET slots == O(s, element).slots
      home == WebHomeOf(s, slots.doc)
      data == TrustAttribute(slots.iface, slots.ns, ns, local)
  IN IF ~TrustIsOn(s, home) THEN Ok(s, Str(TrustUnits(s, v))) ELSE IF data = Absent THEN Ok(s, Str(TrustUnits(s, v))) ELSE TrustString(s, home, data.type, v, data.sink)

\* Scripts (§5.1.3). The slot scriptText is the text that a parser or a sink gave a script.
TrustParsed(s, element) == IF WebIsScript(s, element) THEN SetSlots(s, element, [scriptText |-> WebChildText(s, element)]) ELSE s
TrustScriptText(s, element) == LET own == WebSlotOr(s, element, "scriptText", Absent) IN IF own = Absent THEN WebChildText(s, element) ELSE own
\* Prepares a script's text, as a completion.
TrustScript(s, element) ==
  LET text == WebChildText(s, element)
      own == WebSlotOr(s, element, "scriptText", <<>>)
      home == WebHomeOf(s, O(s, element).slots.doc)
      got == TrustString(s, home, "TrustedScript", Str(text), IF WebIs(s, element, "HTMLScriptElement") THEN N("HTMLScriptElement text") ELSE N("SVGScriptElement text"))
  IN IF own = text THEN Ok(s, Str(text)) ELSE IF ~TrustIsOn(s, home) THEN Ok(IF "scriptText" \notin DOMAIN O(s, element).slots THEN s ELSE SetSlots(s, element, [scriptText |-> text]), Str(text))
     ELSE IF IsAbrupt(got) THEN got ELSE Ok(SetSlots(got.s, element, [scriptText |-> Val(got).value]), Val(got))
TrustSetText(s, this, v, sink, Run(_, _)) == TrustThen(s, WebHomeOf(s, this), "TrustedScript", v, sink, LAMBDA t, text : Run(SetSlots(t, this, [scriptText |-> text.value]), text))

\* Strings that become code (CSP §4.5.1).
TrustCode(s, v) == IF TrustIs(s, v, "TrustedScript") THEN Str(O(s, v).slots.data) ELSE v
TrustCompile(s, units, sink, isTrusted) ==
  LET got == IF isTrusted THEN Ok(s, Str(units)) ELSE TrustConvert(s, "TrustedScript", units, sink) IN
  IF WebState(s).isCompiling \/ WebPage(s).csp.list = <<>> THEN Ok(s, Undefined)
  ELSE IF IsAbrupt(got) THEN ThrowError(got.s, "EvalError") ELSE IF Val(got).value # units THEN ThrowError(got.s, "EvalError") ELSE CspCompile(got.s, units)
\* Whether the host lets a string be code (ECMA-262's HostEnsureCanCompileStrings), as a completion.
WebMayCompile(s, code, x) == TrustCompile(s, code.value, N("eval"), IsObject(x))
WebMayCompileFunction(s, kind, strings, body, args) ==
  LET texts == Append(strings, body)
      isTrusted == args # <<>> /\ \A i \in DOMAIN args : TrustIs(s, args[i], "TrustedScript") /\ TrustUnits(s, args[i]) = texts[i]
      start == CASE kind = "normal" -> N("function") [] kind = "generator" -> N("function*") [] kind = "async" -> N("async function") [] OTHER -> N("async function*")
  IN TrustCompile(s, start \o N(" anonymous(") \o JoinWithCommas(strings) \o <<10>> \o N(") {") \o <<10>> \o body \o <<10, 125>>, N("Function"), isTrusted)
