\* URL patterns (the URL Pattern Standard). A URLPattern's slot components holds, for each part of a URL, [text, regexp, names, hasGroups].
PatternParts == <<"protocol", "username", "password", "hostname", "port", "pathname", "search", "hash">>
PatternNothing == [protocol |-> Empty, username |-> Empty, password |-> Empty, hostname |-> Empty, port |-> Empty, pathname |-> Empty, search |-> Empty, hash |-> Empty]
PatternBlank == [name \in DOMAIN PatternNothing |-> <<>>]
PatternPlain == [delimiter |-> <<>>, prefix |-> <<>>, isFolded |-> FALSE]
PatternHostOptions == [PatternPlain EXCEPT !.delimiter = <<46>>]
PatternPathOptions == [PatternPlain EXCEPT !.delimiter = <<47>>, !.prefix = <<47>>]

\* Tokens, each [kind, at, value], where at is the index of the token's first code unit.
PatternPoint(units, i) ==
  IF i < Len(units) /\ RxIsLead(units[i]) /\ RxIsTrail(units[i + 1])
  THEN [point |-> UTF16SurrogatePairToCodePoint(units[i], units[i + 1]), next |-> i + 2] ELSE [point |-> units[i], next |-> i + 1]
PatternNameEnd(units, i, isStart) ==
  IF i > Len(units) THEN i
  ELSE LET at == PatternPoint(units, i) IN IF RxIsIdentifierChar(at.point, isStart) THEN PatternNameEnd(units, at.next, FALSE) ELSE i
\* The index after a regular expression's closing parenthesis, or 0 where there's none.
PatternGroupEnd(units, i, start, depth) ==
  IF i > Len(units) THEN 0
  ELSE LET unit == units[i] IN
       CASE unit > 127 \/ (i = start /\ unit = 63) -> 0
         [] unit = 92 -> IF i = Len(units) THEN 0 ELSE IF units[i + 1] > 127 THEN 0 ELSE PatternGroupEnd(units, i + 2, start, depth)
         [] unit = 41 -> IF depth = 1 THEN i + 1 ELSE PatternGroupEnd(units, i + 1, start, depth - 1)
         [] unit = 40 -> IF i = Len(units) THEN 0 ELSE IF units[i + 1] # 63 THEN 0 ELSE PatternGroupEnd(units, i + 1, start, depth + 1)
         [] OTHER -> PatternGroupEnd(units, i + 1, start, depth)
PatternToken(units, i) ==
  LET unit == units[i]
      after == PatternPoint(units, i).next
      Token(kind, first, last, next) == [kind |-> kind, at |-> i, value |-> SubSeq(units, first, last), next |-> next]
      Whole(kind) == Token(kind, i, after - 1, after)
  IN CASE unit = 42 -> Whole("asterisk")
       [] unit \in {43, 63} -> Whole("modifier")
       [] unit = 123 -> Whole("open")
       [] unit = 125 -> Whole("close")
       [] unit = 92 ->
            IF i = Len(units) THEN Whole("invalid")
            ELSE LET next == PatternPoint(units, i + 1).next IN Token("escaped", i + 1, next - 1, next)
       [] unit = 58 -> LET end == PatternNameEnd(units, i + 1, TRUE) IN IF end = i + 1 THEN Whole("invalid") ELSE Token("name", i + 1, end - 1, end)
       [] unit = 40 ->
            LET end == PatternGroupEnd(units, i + 1, i + 1, 1) IN
            IF end \in {0, i + 2} THEN Whole("invalid") ELSE Token("regexp", i + 1, end - 2, end)
       [] OTHER -> Whole("char")
PatternTokens(units, i, found) ==
  IF i > Len(units) THEN Append(found, [kind |-> "end", at |-> i, value |-> <<>>, next |-> i])
  ELSE LET token == PatternToken(units, i) IN PatternTokens(units, token.next, Append(found, token))

\* The encoding callbacks, each [ok, units].
PatternDummy == WebParseUrl(N("https://dummy.invalid/"), Empty).url
PatternHexSet == WebAsciiDigits \cup (65..70) \cup (97..102)
PatternEncode(kind, units) ==
  LET Encoded(value) == [ok |-> TRUE, units |-> value]
      Of(parsed, value) == [ok |-> parsed.ok, units |-> IF parsed.ok THEN value ELSE <<>>]
      isRooted == units # <<>> /\ units[1] = 47
  IN CASE units = <<>> -> Encoded(<<>>)
       [] kind = "protocol" -> LET parsed == WebParseUrl(units \o N("://dummy.invalid/"), Empty) IN Of(parsed, parsed.url.scheme)
       [] kind \in {"username", "password"} -> Encoded(WebPercentEncode(units, WebUserinfoSet))
       [] kind = "hostname" -> LET parsed == WebReparseUrl(units, PatternDummy, "hostname") IN Of(parsed, WebUrlPart(parsed.url.host))
       [] kind = "address" -> [ok |-> Range(units) \subseteq PatternHexSet \cup {91, 93, 58}, units |-> WebLower(units)]
       [] kind = "port" -> PatternEncodePort(units, <<>>)
       [] kind = "pathname" ->
            LET url == WebReparseUrl(IF isRooted THEN units ELSE N("/-") \o units, [PatternDummy EXCEPT !.path = <<>>], "path").url
                path == WebWritePath(url)
            IN Encoded(IF isRooted THEN path ELSE WebFrom(path, 3))
       [] kind = "opaque" ->
            LET parsed == WebOpaqueState([units |-> WebUrlStrip(units), base |-> Empty, override |-> "opaque"], [PatternDummy EXCEPT !.path = <<>>, !.isOpaque = TRUE], 1)
            IN Of(parsed, WebWritePath(parsed.url))
       [] kind = "search" -> Encoded(WebReparseUrl(units, [PatternDummy EXCEPT !.query = <<>>], "query").url.query)
       [] kind = "hash" -> Encoded(WebReparseUrl(units, [PatternDummy EXCEPT !.fragment = <<>>], "fragment").url.fragment)
PatternEncodePort(units, scheme) ==
  IF units = <<>> THEN [ok |-> TRUE, units |-> <<>>]
  ELSE LET parsed == WebReparseUrl(units, [PatternDummy EXCEPT !.scheme = scheme], "port") IN
       [ok |-> parsed.ok, units |-> IF parsed.ok THEN WebUrlPart(parsed.url.port) ELSE <<>>]

\* The parts of a pattern, each [kind, value, modifier, name, prefix, suffix]. The parser p holds [tokens, i, parts, pending, number, encoder, segment, ok, isDone].
PatternEscape(units, escaped) == ConcatMap(units, LAMBDA unit : IF unit \in escaped THEN <<92, unit>> ELSE <<unit>>)
PatternRegexpSet == Range(N(".+*?^${}()[]|/\\"))
PatternTextSet == Range(N("+*?:{}()\\"))
PatternSegment(options) == N("[^") \o PatternEscape(options.delimiter, PatternRegexpSet) \o N("]+?")
PatternIsAt(p, kind) == p.tokens[p.i].kind = kind
PatternPass(p, isPassed) == IF isPassed THEN [p EXCEPT !.i = @ + 1] ELSE p
PatternAddText(p, units, modifier) ==
  LET encoded == PatternEncode(p.encoder, units)
      part == [kind |-> "text", value |-> encoded.units, modifier |-> modifier, name |-> <<>>, prefix |-> <<>>, suffix |-> <<>>]
  IN IF units = <<>> THEN p ELSE [p EXCEPT !.ok = @ /\ encoded.ok, !.parts = Append(@, part)]
PatternFlush(p) == [PatternAddText(p, p.pending, <<>>) EXCEPT !.pending = <<>>]
\* Adds a part, where p is after the group and its modifier, and name and group are tokens or Absent.
PatternAdd(p, prefix, name, group, suffix, modifier) ==
  LET q == PatternFlush(p)
      value == CASE group = Absent -> p.segment [] group.kind = "asterisk" -> N(".*") [] OTHER -> group.value
      kind == IF value = p.segment THEN "segment" ELSE IF value = N(".*") THEN "full" ELSE "regexp"
      label == IF name # Absent THEN name.value ELSE IntUnits(p.number)
      before == PatternEncode(p.encoder, prefix)
      behind == PatternEncode(p.encoder, suffix)
      part == [kind |-> kind, value |-> IF kind = "regexp" THEN value ELSE <<>>, modifier |-> modifier, name |-> label, prefix |-> before.units, suffix |-> behind.units]
  IN IF name = Absent /\ group = Absent THEN IF modifier = <<>> THEN [p EXCEPT !.pending = @ \o prefix] ELSE PatternAddText(q, prefix, modifier)
     ELSE [q EXCEPT !.ok = @ /\ before.ok /\ behind.ok /\ \A i \in DOMAIN q.parts : q.parts[i].name # label,
                    !.parts = Append(@, part), !.number = IF name = Absent THEN @ + 1 ELSE @]
PatternTextEnd(tokens, i) == IF tokens[i].kind \in {"char", "escaped"} THEN PatternTextEnd(tokens, i + 1) ELSE i
PatternStep(p, options) ==
  LET token == p.tokens[p.i]
      Names(q) == IF PatternIsAt(q, "name") THEN q.tokens[q.i] ELSE Absent
      Groups(q, name) == IF PatternIsAt(q, "regexp") \/ (name = Absent /\ PatternIsAt(q, "asterisk")) THEN q.tokens[q.i] ELSE Absent
      \* A name, a group and the text after them where isWrapped, from p on.
      Joined(q, prefix, isWrapped) ==
        LET name == Names(q)
            q1 == PatternPass(q, name # Absent)
            group == Groups(q1, name)
            q2 == PatternPass(q1, group # Absent)
            end == IF isWrapped THEN PatternTextEnd(q2.tokens, q2.i) ELSE q2.i
            suffix == ConcatMap(SubSeq(q2.tokens, q2.i, end - 1), LAMBDA one : one.value)
            isClosed == ~isWrapped \/ q2.tokens[end].kind = "close"
            q3 == [q2 EXCEPT !.i = IF isWrapped /\ isClosed THEN end + 1 ELSE end]
            isModified == PatternIsAt(q3, "modifier") \/ PatternIsAt(q3, "asterisk")
            modifier == IF isModified THEN q3.tokens[q3.i].value ELSE <<>>
        IN IF ~isClosed THEN [p EXCEPT !.ok = FALSE] ELSE PatternAdd(PatternPass(q3, isModified), prefix, name, group, suffix, modifier)
      isChar == token.kind = "char"
      next == PatternPass(p, isChar)
      hasGroup == Names(next) # Absent \/ Groups(next, Absent) # Absent
      isPrefix == isChar /\ token.value = options.prefix
      end == PatternTextEnd(p.tokens, p.i + 1)
  IN CASE hasGroup ->
            Joined(IF isPrefix \/ ~isChar THEN next ELSE [next EXCEPT !.pending = @ \o token.value], IF isPrefix THEN token.value ELSE <<>>, FALSE)
       [] token.kind \in {"char", "escaped"} -> [p EXCEPT !.i = @ + 1, !.pending = @ \o token.value]
       [] token.kind = "open" -> Joined([p EXCEPT !.i = end], ConcatMap(SubSeq(p.tokens, p.i + 1, end - 1), LAMBDA one : one.value), TRUE)
       [] OTHER -> [PatternFlush(p) EXCEPT !.ok = @ /\ token.kind = "end", !.isDone = TRUE]
PatternParse(units, options, encoder) ==
  LET tokens == PatternTokens(units, 1, <<>>)
      start == [tokens |-> tokens, i |-> 1, parts |-> <<>>, pending |-> <<>>, number |-> 0, encoder |-> encoder, segment |-> PatternSegment(options),
                ok |-> \A i \in DOMAIN tokens : tokens[i].kind # "invalid", isDone |-> FALSE]
  IN PatternRun(start, options)
PatternRun(p, options) == IF ~p.ok \/ p.isDone THEN p ELSE PatternRun(PatternStep(p, options), options)

\* A part list as a regular expression, and as a pattern again.
PatternRegexp(parts, options) ==
  LET Part(part) ==
        LET value == CASE part.kind = "segment" -> PatternSegment(options) [] part.kind = "full" -> N(".*") [] OTHER -> part.value
            before == PatternEscape(part.prefix, PatternRegexpSet)
            behind == PatternEscape(part.suffix, PatternRegexpSet)
            isRepeated == part.modifier \in {<<42>>, <<43>>}
        IN CASE part.kind = "text" ->
                  LET text == PatternEscape(part.value, PatternRegexpSet) IN IF part.modifier = <<>> THEN text ELSE N("(?:") \o text \o N(")") \o part.modifier
             [] part.prefix = <<>> /\ part.suffix = <<>> ->
                  IF isRepeated THEN N("((?:") \o value \o N(")") \o part.modifier \o N(")") ELSE N("(") \o value \o N(")") \o part.modifier
             [] ~isRepeated -> N("(?:") \o before \o N("(") \o value \o N(")") \o behind \o N(")") \o part.modifier
             [] OTHER ->
                  N("(?:") \o before \o N("((?:") \o value \o N(")(?:") \o behind \o before \o N("(?:") \o value \o N("))*)") \o behind \o N(")")
                  \o (IF part.modifier = <<42>> THEN <<63>> ELSE <<>>)
  IN <<94>> \o ConcatMap(parts, Part) \o <<36>>
PatternWrite(parts, options) ==
  LET Starts(units) == units # <<>> /\ (IF units = <<>> THEN FALSE ELSE RxIsIdentifierChar(PatternPoint(units, 1).point, FALSE))
      Text(units) == PatternEscape(units, PatternTextSet)
      Part(i) ==
        LET part == parts[i]
            isNamed == part.name[1] \notin WebAsciiDigits
            next == IF i < Len(parts) THEN parts[i + 1] ELSE Absent
            before == IF i > 1 THEN parts[i - 1] ELSE Absent
            isBare == isNamed /\ part.kind = "segment" /\ part.modifier = <<>> /\ next # Absent
            isMerged == IF ~isBare THEN FALSE
                        ELSE IF next.prefix # <<>> \/ next.suffix # <<>> THEN FALSE
                        ELSE IF next.kind = "text" THEN Starts(next.value) ELSE next.name[1] \in WebAsciiDigits
            isAfterPrefix == IF part.prefix # <<>> \/ before = Absent THEN FALSE
                             ELSE IF before.kind # "text" \/ before.value = <<>> THEN FALSE ELSE <<before.value[Len(before.value)]>> = options.prefix
            isGrouped == part.suffix # <<>> \/ (part.prefix # <<>> /\ part.prefix # options.prefix) \/ isMerged \/ isAfterPrefix
            isStar == ~isNamed /\ (IF before = Absent \/ isGrouped \/ part.prefix # <<>> THEN TRUE ELSE before.kind = "text" \/ before.modifier # <<>>)
            group == CASE part.kind = "regexp" -> <<40>> \o part.value \o <<41>>
                       [] part.kind = "segment" -> IF isNamed THEN <<>> ELSE <<40>> \o PatternSegment(options) \o <<41>>
                       [] OTHER -> IF isStar THEN <<42>> ELSE N("(.*)")
        IN IF part.kind = "text" THEN IF part.modifier = <<>> THEN Text(part.value) ELSE <<123>> \o Text(part.value) \o <<125>> \o part.modifier
           ELSE (IF isGrouped THEN <<123>> ELSE <<>>) \o Text(part.prefix) \o (IF isNamed THEN <<58>> \o part.name ELSE <<>>) \o group
                \o (IF part.kind = "segment" /\ isNamed /\ Starts(part.suffix) THEN <<92>> ELSE <<>>) \o Text(part.suffix)
                \o (IF isGrouped THEN <<125>> ELSE <<>>) \o part.modifier
  IN FoldLeftSeq([i \in DOMAIN parts |-> Part(i)])
\* Compiles a component to [s, ok, v].
PatternCompile(s, units, encoder, options) ==
  LET parsed == PatternParse(units, options, encoder)
      groups == SelectSeq(parsed.parts, LAMBDA part : part.kind # "text")
      made == RegExpCreate(s, Str(PatternRegexp(parsed.parts, options)), Str(IF options.isFolded THEN N("vi") ELSE N("v")))
  IN IF ~parsed.ok THEN [s |-> s, ok |-> FALSE, v |-> Null]
     ELSE IF IsAbrupt(made) THEN [s |-> s, ok |-> FALSE, v |-> Null]
     ELSE [s |-> made.s, ok |-> TRUE, v |-> [text |-> PatternWrite(parsed.parts, options), regexp |-> Val(made), names |-> [i \in DOMAIN groups |-> groups[i].name],
                                            hasGroups |-> \E i \in DOMAIN groups : groups[i].kind = "regexp"]]
PatternFits(s, regexp, units) == Val(RegExpBuiltinExec(s, regexp, Str(units))) # Null
PatternIsSpecial(s, component) == \E scheme \in WebSpecialSchemes : PatternFits(s, component.regexp, scheme)

\* The constructor string parser: q holds [s, ok, units, tokens, i, start, step, depth, brackets, isSpecial, state, parts].
PatternReadStep(q) ==
  LET token == q.tokens[q.i]
      At(i) == q.tokens[IF i > Len(q.tokens) THEN Len(q.tokens) ELSE i]
      IsPlain(i, unit) == At(i).value = <<unit>> /\ At(i).kind \in {"char", "escaped", "invalid"}
      IsSearch(i) ==
        \/ IsPlain(i, 63)
        \/ At(i).value = <<63>> /\ (IF i = 1 THEN TRUE ELSE At(i - 1).kind \notin {"name", "regexp", "close", "asterisk"})
      Text(end) == SubSeq(q.units, At(q.start).at, At(end).at - 1)
      \* Changes the state at the token i, where one that ends there keeps its text.
      Change(r, i, state, skip) ==
        LET read == IF r.state \in {"init", "authority", "done"} THEN r.parts ELSE [r.parts EXCEPT ![r.state] = Text(i)]
            early == {"protocol", "authority", "username", "password"}
            isLater == r.state # "init" /\ state # "done"
            hosted == IF isLater /\ r.state \in early /\ state \in {"port", "pathname", "search", "hash"} /\ read.hostname = Empty
                      THEN [read EXCEPT !.hostname = <<>>] ELSE read
            pathed == IF isLater /\ r.state \in early \cup {"hostname", "port"} /\ state \in {"search", "hash"} /\ hosted.pathname = Empty
                      THEN [hosted EXCEPT !.pathname = IF r.isSpecial THEN <<47>> ELSE <<>>] ELSE hosted
            searched == IF isLater /\ r.state \in early \cup {"hostname", "port", "pathname"} /\ state = "hash" /\ pathed.search = Empty
                        THEN [pathed EXCEPT !.search = <<>>] ELSE pathed
        IN [r EXCEPT !.parts = searched, !.state = state, !.i = i + skip, !.start = i + skip]
      Rewound(state) == [q EXCEPT !.i = q.start, !.state = state]
      Next == [q EXCEPT !.i = @ + 1]
      \* The states after the host, which each end at the start of a later one.
      Later(isPath, isSearch) ==
        CASE isPath /\ IsPlain(q.i, 47) -> Change(q, q.i, "pathname", 0)
          [] isSearch /\ IsSearch(q.i) -> Change(q, q.i, "search", 1)
          [] IsPlain(q.i, 35) -> Change(q, q.i, "hash", 1)
          [] OTHER -> Next
      compiled == PatternCompile(q.s, Text(q.i), "protocol", PatternPlain)
      isSpecial == PatternIsSpecial(compiled.s, compiled.v)
      hasSlashes == IsPlain(q.i + 1, 47) /\ IsPlain(q.i + 2, 47)
  IN CASE token.kind = "end" ->
            CASE q.state = "init" ->
                   (CASE IsPlain(q.start, 35) -> Change(q, q.start, "hash", 1)
                      [] IsSearch(q.start) -> Change(q, q.start, "search", 1)
                      [] OTHER -> Change(q, q.start, "pathname", 0))
              [] q.state = "authority" -> Rewound("hostname")
              [] OTHER -> Change(q, q.i, "done", 0)
       [] token.kind = "open" -> [Next EXCEPT !.depth = @ + 1]
       [] q.depth > 0 /\ token.kind # "close" -> Next
       [] q.depth > 0 -> [Next EXCEPT !.depth = @ - 1]
       [] q.state = "init" -> IF IsPlain(q.i, 58) THEN Rewound("protocol") ELSE Next
       [] q.state = "protocol" ->
            IF ~IsPlain(q.i, 58) THEN Next
            ELSE IF ~compiled.ok THEN [q EXCEPT !.ok = FALSE]
            ELSE Change([q EXCEPT !.isSpecial = isSpecial], q.i, IF hasSlashes \/ isSpecial THEN "authority" ELSE "pathname", IF hasSlashes THEN 3 ELSE 1)
       [] q.state = "authority" ->
            (CASE IsPlain(q.i, 64) -> Rewound("username")
               [] IsPlain(q.i, 47) \/ IsSearch(q.i) \/ IsPlain(q.i, 35) -> Rewound("hostname")
               [] OTHER -> Next)
       [] q.state = "username" ->
            (CASE IsPlain(q.i, 58) -> Change(q, q.i, "password", 1) [] IsPlain(q.i, 64) -> Change(q, q.i, "hostname", 1) [] OTHER -> Next)
       [] q.state = "password" -> IF IsPlain(q.i, 64) THEN Change(q, q.i, "hostname", 1) ELSE Next
       [] q.state = "hostname" ->
            (CASE IsPlain(q.i, 91) -> [Next EXCEPT !.brackets = @ + 1]
               [] IsPlain(q.i, 93) -> [Next EXCEPT !.brackets = @ - 1]
               [] IsPlain(q.i, 58) /\ q.brackets = 0 -> Change(q, q.i, "port", 1)
               [] OTHER -> Later(TRUE, TRUE))
       [] q.state = "port" -> Later(TRUE, TRUE)
       [] q.state = "pathname" -> Later(FALSE, TRUE)
       [] q.state = "search" -> Later(FALSE, FALSE)
       [] OTHER -> Next
PatternReadRun(q) == IF ~q.ok \/ q.state = "done" THEN q ELSE PatternReadRun(PatternReadStep(q))
PatternRead(s, units) ==
  LET q == PatternReadRun([s |-> s, ok |-> TRUE, units |-> units, tokens |-> PatternTokens(units, 1, <<>>), i |-> 1, start |-> 1, depth |-> 0, brackets |-> 0,
                           isSpecial |-> FALSE, state |-> "init", parts |-> PatternNothing])
  IN [ok |-> q.ok, parts |-> IF q.parts.hostname # Empty /\ q.parts.port = Empty THEN [q.parts EXCEPT !.port = <<>>] ELSE q.parts]

\* Processes a URLPatternInit, whose parts and base are Empty where it doesn't give them, to [ok, parts].
PatternProcess(init, base, isPattern, start) ==
  LET Given(names) == \E name \in names : init[name] # Empty
      Part(units) == LET known == WebUrlPart(units) IN IF isPattern THEN PatternEscape(known, PatternTextSet) ELSE known
      Inherit(parts, name, before, units) == IF Given(before) THEN parts ELSE [parts EXCEPT ![name] = units]
      parsed == IF base = Empty THEN [ok |-> TRUE, url |-> PatternDummy] ELSE WebParseUrl(base, Empty)
      url == parsed.url
      p1 == Inherit(start, "protocol", {"protocol"}, Part(url.scheme))
      p2 == IF isPattern THEN p1 ELSE Inherit(p1, "username", {"protocol", "hostname", "port", "username"}, url.username)
      p3 == IF isPattern THEN p2 ELSE Inherit(p2, "password", {"protocol", "hostname", "port", "username", "password"}, url.password)
      p4 == Inherit(p3, "hostname", {"protocol", "hostname"}, Part(url.host))
      p5 == Inherit(p4, "port", {"protocol", "hostname", "port"}, WebUrlPart(url.port))
      p6 == Inherit(p5, "pathname", {"protocol", "hostname", "port", "pathname"}, Part(WebWritePath(url)))
      p7 == Inherit(p6, "search", {"protocol", "hostname", "port", "pathname", "search"}, Part(url.query))
      p8 == Inherit(p7, "hash", {"protocol", "hostname", "port", "pathname", "search", "hash"}, Part(url.fragment))
      parts == IF base = Empty THEN start ELSE p8
      Stripped(name) ==
        LET units == init[name] IN
        CASE name = "protocol" /\ units # <<>> -> IF units[Len(units)] = 58 THEN SubSeq(units, 1, Len(units) - 1) ELSE units
          [] name = "search" -> WebDropPrefix(units, 63)
          [] name = "hash" -> WebDropPrefix(units, 35)
          [] OTHER -> units
      Encoded(name) ==
        IF isPattern THEN [ok |-> TRUE, units |-> Stripped(name)] ELSE PatternEncode(name, Stripped(name))
      scheme == IF init.protocol = Empty THEN [ok |-> TRUE, units |-> WebUrlPart(parts.protocol)] ELSE Encoded("protocol")
      path == init.pathname
      isAbsolute == CASE path = <<>> -> FALSE [] path[1] = 47 -> TRUE [] ~isPattern \/ Len(path) < 2 -> FALSE [] OTHER -> path[1] \in {92, 123} /\ path[2] = 47
      from == Part(WebWritePath(url))
      slashes == {i \in DOMAIN from : from[i] = 47}
      whole == IF base = Empty \/ url.isOpaque \/ isAbsolute \/ slashes = {} THEN path
               ELSE SubSeq(from, 1, CHOOSE i \in slashes : \A j \in slashes : i >= j) \o path
      Of(name) ==
        CASE init[name] = Empty -> [ok |-> TRUE, units |-> parts[name]]
          [] name = "protocol" -> scheme
          [] name = "port" /\ ~isPattern -> PatternEncodePort(init.port, scheme.units)
          [] name = "pathname" ->
               IF isPattern THEN [ok |-> TRUE, units |-> whole]
               ELSE PatternEncode(IF scheme.units = <<>> \/ scheme.units \in WebSpecialSchemes THEN "pathname" ELSE "opaque", whole)
          [] OTHER -> Encoded(name)
      made == [name \in DOMAIN PatternNothing |-> Of(name)]
  IN IF ~parsed.ok THEN [ok |-> FALSE, parts |-> start]
     ELSE [ok |-> \A name \in DOMAIN made : made[name].ok, parts |-> [name \in DOMAIN made |-> made[name].units]]
PatternInit(given) ==
  LET Of(name) == IF name \in DOMAIN given THEN given[name].value ELSE Empty IN
  [base |-> Of("baseURL"), parts |-> [name \in DOMAIN PatternNothing |-> Of(name)]]

\* Creates a pattern from a string or an init, to [s, ok, v].
PatternCreate(s, input, base, isFolded) ==
  LET isText == "type" \in DOMAIN input
      read == PatternRead(s, input.value)
      init == IF isText THEN [base |-> base, parts |-> read.parts] ELSE PatternInit(input)
      isBad == IF isText THEN ~read.ok \/ (base = Empty /\ read.parts.protocol = Empty) ELSE base # Empty
      processed == PatternProcess(init.parts, init.base, TRUE, PatternNothing)
      starred == [name \in DOMAIN PatternNothing |-> IF processed.parts[name] = Empty THEN <<42>> ELSE processed.parts[name]]
      parts == IF starred.protocol \in WebSpecialSchemes /\ starred.port = WebDefaultPort(starred.protocol) THEN [starred EXCEPT !.port = <<>>] ELSE starred
      host == parts.hostname
      isAddress == IF Len(host) < 2 THEN FALSE ELSE host[1] = 91 \/ (host[1] \in {123, 92} /\ host[2] = 91)
      Component(acc, name) ==
        LET isPath == name = "pathname" /\ PatternIsSpecial(acc.s, acc.v.protocol)
            encoder == CASE name = "hostname" /\ isAddress -> "address" [] name = "pathname" /\ ~isPath -> "opaque" [] OTHER -> name
            options == CASE name = "hostname" -> PatternHostOptions
                         [] name \in {"pathname", "search", "hash"} -> [(IF isPath THEN PatternPathOptions ELSE PatternPlain) EXCEPT !.isFolded = isFolded]
                         [] OTHER -> PatternPlain
            compiled == PatternCompile(acc.s, parts[name], encoder, options)
        IN IF ~acc.ok THEN acc ELSE [s |-> compiled.s, ok |-> compiled.ok, v |-> [acc.v EXCEPT ![name] = compiled.v]]
  IN IF isBad THEN [s |-> s, ok |-> FALSE, v |-> Null]
     ELSE IF ~processed.ok THEN [s |-> s, ok |-> FALSE, v |-> Null]
     ELSE WebFold(Component, [s |-> s, ok |-> TRUE, v |-> PatternNothing], PatternParts)
URLPattern_new(s, this, a) ==
  LET hasBase == IF Len(a) < 2 \/ a[2] = Absent THEN FALSE ELSE "type" \in DOMAIN a[2]
      options == IF hasBase THEN IF Len(a) < 3 THEN Absent ELSE a[3] ELSE IF Len(a) < 2 THEN Absent ELSE a[2]
      isFolded == IF options = Absent THEN FALSE ELSE WebHasOption(options, "ignoreCase")
      made == PatternCreate(s, IF a = <<>> THEN <<>> ELSE IF a[1] = Absent THEN <<>> ELSE a[1], IF hasBase THEN a[2].value ELSE Empty, isFolded)
  IN IF ~made.ok THEN ThrowTypeError(s) ELSE Ok(SetSlots(made.s, this, [components |-> made.v]), this)

PatternUrlParts(url) ==
  [protocol |-> url.scheme, username |-> url.username, password |-> url.password, hostname |-> WebUrlPart(url.host), port |-> WebUrlPart(url.port),
   pathname |-> WebWritePath(url), search |-> WebUrlPart(url.query), hash |-> WebUrlPart(url.fragment)]
PatternHas(s, components, parts) == \A name \in DOMAIN components : PatternFits(s, components[name].regexp, parts[name])
\* Matches a string or an init, to Absent or the parts of the URL.
PatternMatch(s, this, a) ==
  LET input == IF a = <<>> THEN <<>> ELSE IF a[1] = Absent THEN <<>> ELSE a[1]
      isText == "type" \in DOMAIN input
      hasBase == IF Len(a) < 2 THEN FALSE ELSE a[2] # Absent
      base == IF hasBase THEN WebParseUrl(a[2].value, Empty) ELSE [ok |-> TRUE, url |-> Empty]
      parsed == IF base.ok THEN WebParseUrl(input.value, base.url) ELSE base
      url == parsed.url
      init == PatternInit(input)
      processed == IF isText THEN [ok |-> parsed.ok, parts |-> <<>>] ELSE PatternProcess(init.parts, init.base, FALSE, PatternBlank)
      parts == IF ~isText THEN processed.parts
               ELSE PatternUrlParts(url)
      components == O(s, this).slots.components
  IN IF ~isText /\ hasBase THEN [ok |-> FALSE, parts |-> Absent]
     ELSE IF ~processed.ok THEN [ok |-> TRUE, parts |-> Absent]
     ELSE [ok |-> TRUE, parts |-> IF PatternHas(s, components, parts) THEN parts ELSE Absent]
URLPattern_test(s, this, a) == LET found == PatternMatch(s, this, a) IN IF ~found.ok THEN ThrowTypeError(s) ELSE Ok(s, Bool(found.parts # Absent))
\* An object with some data properties, each <<key, value>>, as [s, v].
WebRecord(s, props) == LET o == OrdinaryObjectCreate(s, Intrinsic(s, "ObjectPrototype")) IN [s |-> SetO(o.s, Val(o), WithDataProps(O(o.s, Val(o)), props)), v |-> Val(o)]
URLPattern_exec(s, this, a) ==
  LET found == PatternMatch(s, this, a)
      components == O(s, this).slots.components
      Component(t, name) ==
        LET component == components[name]
            result == RegExpBuiltinExec(t, component.regexp, Str(found.parts[name]))
            groups == WebRecord(result.s, [i \in DOMAIN component.names |-> <<Str(component.names[i]), Val(Get(result.s, Val(result), Str(IntUnits(i))))>>])
        IN WebRecord(groups.s, <<<<SV("groups"), groups.v>>, <<SV("input"), Str(found.parts[name])>>>>)
      Input(t, one) ==
        IF "type" \in DOMAIN one THEN [s |-> t, v |-> one]
        ELSE LET keys == SelectSeq(<<<<"baseURL", SV("baseURL")>>, <<"hash", SV("hash")>>, <<"hostname", SV("hostname")>>, <<"password", SV("password")>>, <<"pathname", SV("pathname")>>,
                                     <<"port", SV("port")>>, <<"protocol", SV("protocol")>>, <<"search", SV("search")>>, <<"username", SV("username")>>>>, LAMBDA key : key[1] \in DOMAIN one)
             IN WebRecord(t, [i \in DOMAIN keys |-> <<keys[i][2], one[keys[i][1]]>>])
      first == Input(s, IF a = <<>> THEN <<>> ELSE IF a[1] = Absent THEN <<>> ELSE a[1])
      hasBase == IF Len(a) < 2 THEN FALSE ELSE a[2] # Absent
      inputs == CreateArrayFromList(first.s, IF hasBase THEN <<first.v, a[2]>> ELSE <<first.v>>)
      Step(acc, one) == LET made == Component(acc.s, one[1]) IN [s |-> made.s, props |-> Append(acc.props, <<one[2], made.v>>)]
      hosts == WebFold(Step, [s |-> inputs.s, props |-> <<>>], <<<<"hash", SV("hash")>>, <<"hostname", SV("hostname")>>>>)
      rest == WebFold(Step, [s |-> hosts.s, props |-> Append(hosts.props, <<SV("inputs"), Val(inputs)>>)],
                      <<<<"password", SV("password")>>, <<"pathname", SV("pathname")>>, <<"port", SV("port")>>, <<"protocol", SV("protocol")>>, <<"search", SV("search")>>, <<"username", SV("username")>>>>)
      result == WebRecord(rest.s, rest.props)
  IN IF ~found.ok THEN ThrowTypeError(s) ELSE IF found.parts = Absent THEN Ok(s, Null) ELSE Ok(result.s, result.v)
PatternPartOf(s, this, name) == Ok(s, Str(O(s, this).slots.components[name].text))
URLPattern_get_protocol(s, this) == PatternPartOf(s, this, "protocol")
URLPattern_get_username(s, this) == PatternPartOf(s, this, "username")
URLPattern_get_password(s, this) == PatternPartOf(s, this, "password")
URLPattern_get_hostname(s, this) == PatternPartOf(s, this, "hostname")
URLPattern_get_port(s, this) == PatternPartOf(s, this, "port")
URLPattern_get_pathname(s, this) == PatternPartOf(s, this, "pathname")
URLPattern_get_search(s, this) == PatternPartOf(s, this, "search")
URLPattern_get_hash(s, this) == PatternPartOf(s, this, "hash")
URLPattern_get_hasRegExpGroups(s, this) == LET components == O(s, this).slots.components IN Ok(s, Bool(\E name \in DOMAIN components : components[name].hasGroups))
