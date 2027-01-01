\* CSS tokens (CSS Syntax §4). A token is a record whose t is its type: "space", "ident", "string",
\* "hash", "digits" (a hash that is no name), "number", "percentage", "dimension", "char", "function",
\* "block", "url", "at" (an at-keyword), "comment" (one of HTML's) or "other". v is
\* its value, unit or name as code units, and a function's or a block's args are the tokens in it. A token that the
\* text ends in isOpen, and a string that CssStringText would write otherwise keeps its text as raw.
\* Each reader takes a position and returns the one after what it read, as i, and that, as v.
CssAt(in, i) == IF i <= Len(in) THEN in[i] ELSE 0
CssNonAscii ==
  {183, 8204, 8205, 8255, 8256} \cup (192..214) \cup (216..246) \cup (248..893) \cup (895..8191) \cup (8304..8591) \cup (11264..12271)
  \cup (12289..57343) \cup (63744..64975) \cup (65008..65533)
CssIsNameStart(c) == c \in 97..122 \/ c \in 65..90 \/ c = 95 \/ (c > 127 /\ c \in CssNonAscii)
CssIsName(c) == CssIsNameStart(c) \/ c \in 48..57 \/ c = 45
CssIsEscape(in, i) == CssAt(in, i) = 92 /\ CssAt(in, i + 1) # 10
CssStartsName(in, i) ==
  \/ CssIsNameStart(CssAt(in, i)) \/ CssIsEscape(in, i)
  \/ CssAt(in, i) = 45 /\ (CssAt(in, i + 1) = 45 \/ CssIsNameStart(CssAt(in, i + 1)) \/ CssIsEscape(in, i + 1))
CssStartsNumber(in, i) ==
  LET j == IF CssAt(in, i) \in {43, 45} THEN i + 1 ELSE i IN CssAt(in, j) \in 48..57 \/ (CssAt(in, j) = 46 /\ CssAt(in, j + 1) \in 48..57)
CssSkipSpace(in, i) == IF CssAt(in, i) \in {9, 10, 32} THEN CssSkipSpace(in, i + 1) ELSE i
CssHexEnd(in, i, last) == IF i <= last /\ CssAt(in, i) \in WebHexDigits THEN CssHexEnd(in, i + 1, last) ELSE i
\* Reads an escape, whose reverse solidus is before i.
CssEscape(in, i) ==
  LET end == CssHexEnd(in, i, i + 5)
      code == WebHexValue(SubSeq(in, i, end - 1), 1, 0)
      isPair == in[i] \in 55296..56319 /\ CssAt(in, i + 1) \in 56320..57343
  IN CASE i > Len(in) -> [i |-> i, v |-> <<65533>>]
       [] end > i -> [i |-> IF CssAt(in, end) \in {9, 10, 32} THEN end + 1 ELSE end,
                      v |-> IF code = 0 \/ code \in 55296..57343 \/ code > 1114111 THEN <<65533>> ELSE HtmlUnitsOf(code)]
       [] isPair -> [i |-> i + 2, v |-> SubSeq(in, i, i + 1)]
       [] OTHER -> [i |-> i + 1, v |-> <<in[i]>>]
CssNameEnd(in, i) == IF CssIsName(CssAt(in, i)) THEN CssNameEnd(in, i + 1) ELSE i
CssName(in, i, acc) ==
  LET end == CssNameEnd(in, i)
      units == acc \o SubSeq(in, i, end - 1)
      escape == CssEscape(in, end + 1)
  IN IF CssIsEscape(in, end) THEN CssName(in, escape.i, units \o escape.v) ELSE [i |-> end, v |-> units]
CssString(in, i, quote, acc) ==
  LET c == CssAt(in, i)
      escape == CssEscape(in, i + 1)
  IN CASE i > Len(in) -> [i |-> i, v |-> [t |-> "string", v |-> acc, isOpen |-> TRUE]]
       [] c = quote -> [i |-> i + 1, v |-> [t |-> "string", v |-> acc]]
       [] c = 10 -> [i |-> i, v |-> [t |-> "other"]]
       [] c = 92 /\ i = Len(in) -> CssString(in, i + 1, quote, acc)
       [] c = 92 /\ in[i + 1] = 10 -> CssString(in, i + 2, quote, acc)
       [] c = 92 -> CssString(in, escape.i, quote, acc \o escape.v)
       [] OTHER -> CssString(in, i + 1, quote, Append(acc, c))
\* A number's v is its value where it is an integer, and else Absent. Selectors hold only integers,
\* whose size this limits to a billion.
CssNumber(in, i) ==
  LET isSigned == in[i] \in {43, 45}
      whole == WebDigitsEnd(in, IF isSigned THEN i + 1 ELSE i)
      fraction == IF CssAt(in, whole) = 46 /\ CssAt(in, whole + 1) \in 48..57 THEN WebDigitsEnd(in, whole + 1) ELSE whole
      sign == IF CssAt(in, fraction + 1) \in {43, 45} THEN fraction + 2 ELSE fraction + 1
      end == IF CssAt(in, fraction) \in {69, 101} /\ CssAt(in, sign) \in 48..57 THEN WebDigitsEnd(in, sign) ELSE fraction
      size == CssInteger(SubSeq(in, IF isSigned THEN i + 1 ELSE i, whole - 1))
      number == [t |-> "number", v |-> <<>>, isSigned |-> isSigned, raw |-> SubSeq(in, IF in[i] = 43 THEN i + 1 ELSE i, end - 1), value |-> IF end # whole THEN Absent ELSE IF in[i] = 45 THEN 0 - size ELSE size]
      unit == CssName(in, end, <<>>)
  IN CASE CssStartsName(in, end) -> [i |-> unit.i, v |-> [number EXCEPT !.t = "dimension", !.v = unit.v]]
       [] CssAt(in, end) = 37 -> [i |-> end + 1, v |-> [number EXCEPT !.t = "percentage"]]
       [] OTHER -> [i |-> end, v |-> number]
CssInteger(digits) == LET n == StrToNum(digits) IN IF n.k = "int" /\ n.i < 2147483647 THEN n.i ELSE 2147483647
\* The number below zero of some digits, which goes one further.
CssNegative(digits) == IF NumLess(NumFromInt(2147483647), StrToNum(digits)) THEN -2147483647 - 1 ELSE 0 - CssInteger(digits)
CssCommentEnd(in, i) == IF i > Len(in) THEN i ELSE IF in[i] = 42 /\ CssAt(in, i + 1) = 47 THEN i + 2 ELSE CssCommentEnd(in, i + 1)
\* Reads an unquoted URL, or what is left of a bad one.
CssUrlEnd(in, i) == IF i > Len(in) THEN Len(in) + 1 ELSE IF in[i] = 41 THEN i + 1 ELSE CssUrlEnd(in, IF CssIsEscape(in, i) THEN i + 2 ELSE i + 1)
CssUrl(in, i, acc) ==
  LET c == CssAt(in, i)
      escape == CssEscape(in, i + 1)
      after == CssSkipSpace(in, i)
      Bad == [i |-> CssUrlEnd(in, i), v |-> [t |-> "other"]]
  IN CASE i > Len(in) -> [i |-> i, v |-> [t |-> "url", v |-> acc, isOpen |-> TRUE]]
       [] c = 41 -> [i |-> i + 1, v |-> [t |-> "url", v |-> acc]]
       [] c \in {9, 10, 32} -> IF after > Len(in) THEN CssUrl(in, after, acc) ELSE IF in[after] = 41 THEN [i |-> after + 1, v |-> [t |-> "url", v |-> acc]] ELSE Bad
       [] c \in {34, 39, 40, 127} \/ c < 32 -> Bad
       [] c = 92 -> IF CssIsEscape(in, i) THEN CssUrl(in, escape.i, acc \o escape.v) ELSE Bad
       [] OTHER -> CssUrl(in, i + 1, Append(acc, c))
CssClosers == (40 :> 41) @@ (91 :> 93) @@ (123 :> 125)
CssToken(in, i) ==
  LET c == in[i]
      name == CssName(in, IF c \in {35, 64} THEN i + 1 ELSE i, <<>>)
      isUrl == WebLower(name.v) = N("url") /\ CssAt(in, CssSkipSpace(in, name.i + 1)) \notin {34, 39}
      args == CssTokens(in, name.i + 1, 41, <<>>)
      block == CssTokens(in, i + 1, CssClosers[c], <<>>)
      string == CssString(in, i + 1, c, <<>>)
      written == SubSeq(in, i, string.i - 1)
      Ended(read, token) == [i |-> read.i, v |-> IF "isOpen" \in DOMAIN read THEN [isOpen |-> TRUE] @@ token ELSE token]
      Char == [i |-> i + 1, v |-> [t |-> "char", v |-> c]]
  IN CASE c = 47 /\ CssAt(in, i + 1) = 42 -> [i |-> CssCommentEnd(in, i + 2), v |-> Absent]
       [] c \in {9, 10, 32} -> [i |-> CssSkipSpace(in, i), v |-> [t |-> "space", raw |-> SubSeq(in, i, CssSkipSpace(in, i) - 1)]]
       [] c \in {34, 39} -> IF string.v.t # "string" \/ "isOpen" \in DOMAIN string.v \/ (c = 34 /\ WebHasNone(written, {92})) THEN string ELSE [string EXCEPT !.v = [raw |-> written] @@ @]
       [] c = 35 /\ (CssIsName(CssAt(in, i + 1)) \/ CssIsEscape(in, i + 1)) ->
            [i |-> name.i, v |-> IF CssStartsName(in, i + 1) THEN [t |-> "hash", v |-> name.v] ELSE [t |-> "digits", v |-> name.v]]
       [] c \in {40, 91, 123} -> Ended(block, [t |-> "block", v |-> c, args |-> block.v])
       [] CssStartsNumber(in, i) -> CssNumber(in, i)
       [] c = 45 /\ CssAt(in, i + 1) = 45 /\ CssAt(in, i + 2) = 62 -> [i |-> i + 3, v |-> [t |-> "comment", v |-> N("-->")]]
       [] c = 60 /\ i + 3 <= Len(in) /\ SubSeq(in, i, i + 3) = N("<!--") -> [i |-> i + 4, v |-> [t |-> "comment", v |-> N("<!--")]]
       [] c = 64 /\ CssStartsName(in, i + 1) -> [i |-> name.i, v |-> [t |-> "at", v |-> name.v]]
       [] ~CssStartsName(in, i) -> Char
       [] CssAt(in, name.i) # 40 -> [i |-> name.i, v |-> [t |-> "ident", v |-> name.v]]
       [] isUrl -> CssUrl(in, CssSkipSpace(in, name.i + 1), <<>>)
       [] OTHER -> Ended(args, [t |-> "function", v |-> name.v, args |-> args.v])
\* Reads tokens up to a closing character, or 0 for the end.
CssTokens(in, i, end, acc) ==
  IF i > Len(in) THEN IF end = 0 THEN [i |-> i, v |-> acc] ELSE [i |-> i, v |-> acc, isOpen |-> TRUE] ELSE IF in[i] = end THEN [i |-> i + 1, v |-> acc]
  ELSE LET token == CssToken(in, i) IN CssTokens(in, token.i, end, IF token.v = Absent THEN acc ELSE Append(acc, token.v))
CssPrepared(units) ==
  LET lines == WebReplaceCrLf(units, 1, <<>>) IN IF \A i \in DOMAIN units : units[i] < 55296 /\ units[i] \notin {0, 12, 13} THEN units ELSE WebScalars(lines)
WebReplaceCrLf(units, i, acc) ==
  IF i > Len(units) THEN acc
  ELSE IF units[i] = 13 /\ i < Len(units) /\ units[i + 1] = 10 THEN WebReplaceCrLf(units, i + 1, acc)
  ELSE WebReplaceCrLf(units, i + 1, Append(acc, CASE units[i] = 0 -> 65533 [] units[i] \in {12, 13} -> 10 [] OTHER -> units[i]))

\* Selectors (Selectors §3 and §18). A parsed complex selector is a sequence of compound ones, each
\* [comb, simple] with the combinator before it, a character. A simple selector has kind k. A parser's
\* result is Absent for an invalid selector. Its context has isReal, where pseudo-elements are
\* invalid, isInHas and isRelative. Where it has them, isCompound tells that no combinators may be used, and after names
\* the pseudo-element that comes before.
CssIsChar(ts, i, c) == i <= Len(ts) /\ ts[i].t = "char" /\ ts[i].v = c
CssIsType(ts, i, type) == i <= Len(ts) /\ ts[i].t = type
CssPast(ts, i) == IF CssIsType(ts, i, "space") THEN CssPast(ts, i + 1) ELSE i
CssTrim(ts) ==
  LET first == CssPast(ts, 1)
      solid == {i \in first..Len(ts) : ts[i].t # "space"}
      last == IF ts = <<>> THEN 0 ELSE IF ts[Len(ts)].t # "space" THEN Len(ts) ELSE IF solid = {} THEN 0 ELSE CHOOSE i \in solid : \A j \in solid : j <= i
  IN SubSeq(ts, first, last)
CssSplit(ts, start, i, acc) ==
  IF i > Len(ts) THEN Append(acc, CssTrim(SubSeq(ts, start, i - 1)))
  ELSE IF CssIsChar(ts, i, 44) THEN CssSplit(ts, i + 1, i + 1, Append(acc, CssTrim(SubSeq(ts, start, i - 1)))) ELSE CssSplit(ts, start, i + 1, acc)
CssList(ts, ctx) ==
  LET items == CssSplit(ts, 1, 1, <<>>)
      list == [i \in DOMAIN items |-> CssComplex(items[i], ctx)]
  IN IF \E i \in DOMAIN list : IF list[i] = Absent THEN TRUE ELSE Len(list[i]) > 1 /\ "isCompound" \in DOMAIN ctx THEN Absent ELSE list
CssForgivingList(ts, ctx) ==
  LET items == CssSplit(ts, 1, 1, <<>>)
      IsFit(parts) ==
        IF parts = Absent THEN FALSE
        ELSE IF "after" \in DOMAIN ctx THEN Len(parts) = 1 /\ \A i \in DOMAIN parts[1].simple : CssMayFollow(ctx.after, parts[1].simple[i])
        ELSE Len(parts) = 1 \/ "isCompound" \notin DOMAIN ctx
      Of(item) == LET parts == CssComplex(item, ctx) IN IF IsFit(parts) THEN parts ELSE Absent
      each == [i \in DOMAIN items |-> Of(items[i])] \o <<>>
  \* What isn't valid keeps its text.
  IN [list |-> IF "isStrict" \in DOMAIN ctx /\ \E i \in DOMAIN each : each[i] = Absent THEN Absent ELSE SelectSeq(each, LAMBDA parts : parts # Absent), told |-> [i \in DOMAIN each |-> IF each[i] = Absent THEN CssRawText(items[i]) ELSE Absent] \o <<>>,
      hasNest |-> \E i \in DOMAIN each : each[i] = Absent /\ CssNamesNest(items[i])]
\* Whether tokens have an & somewhere, for a selector that isn't valid (CSS Nesting §4).
CssNamesNest(ts) == \E i \in DOMAIN ts : CssIsChar(ts, i, 38) \/ (IF ts[i].t \in {"function", "block"} THEN CssNamesNest(ts[i].args) ELSE FALSE)
CssCombinators == {43, 62, 126}
CssIsCombinator(ts, i) == CssIsType(ts, i, "char") /\ ts[i].v \in CssCombinators
CssComplex(ts, ctx) ==
  LET hasFirst == ctx.isRelative /\ CssIsCombinator(ts, 1)
  IN CssCompounds(ts, IF hasFirst THEN CssPast(ts, 2) ELSE 1, IF hasFirst THEN ts[1].v ELSE 32, <<>>, ctx)
CssCompounds(ts, i, comb, acc, ctx) ==
  LET read == CssCompound(ts, i, <<>>, ctx)
      next == CssPast(ts, read.i)
      \* In quirks mode, :active and :hover match only links in a compound selector that has nothing else (Quirks Mode §4.1).
      isIdle == ~ctx.isReal /\ \A j \in DOMAIN read.v : (read.v[j].k = "type" /\ (IF read.v[j].k = "type" THEN read.v[j].name = Absent ELSE FALSE)) \/ (read.v[j].k = "pseudo" /\ (IF read.v[j].k = "pseudo" THEN read.v[j].name \in {"active", "hover"} ELSE FALSE))
      names == IF "names" \in DOMAIN ctx THEN ctx.names ELSE <<>>
      \* A compound without a type is in the default namespace, but not where it's the subject of a selector in :is(), :where() or :not().
      isSpaced == read.v # Absent /\ <<>> \in DOMAIN names /\ ~("isInner" \in DOMAIN ctx /\ next > Len(ts))
                  /\ \A j \in DOMAIN read.v : read.v[j].k \notin {"type", "nest"} /\ (IF read.v[j].k = "pseudo" THEN read.v[j].name \notin {"host", "host()", "host-context()"} ELSE TRUE)
      parts == Append(acc, [comb |-> comb, simple |-> IF ~isIdle THEN read.v ELSE [j \in DOMAIN read.v |-> IF read.v[j].k = "pseudo" THEN read.v[j] @@ [isIdle |-> TRUE] ELSE read.v[j]] \o <<>>] @@ (IF isSpaced THEN [space |-> names[<<>>]] ELSE <<>>))
      isLast == \E j \in DOMAIN read.v : read.v[j].k = "element"
  IN CASE read.v = Absent -> Absent
       [] read.v = <<>> -> Absent
       [] next > Len(ts) -> parts
       [] isLast -> Absent
       [] CssIsCombinator(ts, next) -> CssCompounds(ts, CssPast(ts, next + 1), ts[next].v, parts, ctx)
       [] next > read.i -> CssCompounds(ts, next, 32, parts, ctx)
       [] OTHER -> Absent
\* An empty name stands for no namespace (CSS Namespaces 3 §2).
CssNamespace(url) == IF url = <<>> THEN Null ELSE Str(url)
\* Reads a name with its namespace, which is "default" without a prefix, "any" or "none". A name that
\* is Absent is an asterisk.
CssIsNamePart(ts, i) == CssIsType(ts, i, "ident") \/ CssIsChar(ts, i, 42)
CssNamePart(ts, i) == IF ts[i].t = "ident" THEN ts[i].v ELSE Absent
CssQualified(ts, i) ==
  CASE CssIsChar(ts, i, 124) /\ CssIsNamePart(ts, i + 1) -> [i |-> i + 2, ns |-> "none", v |-> CssNamePart(ts, i + 1)]
    [] CssIsNamePart(ts, i) /\ CssIsChar(ts, i + 1, 124) /\ CssIsNamePart(ts, i + 2) ->
         [i |-> i + 3, ns |-> IF ts[i].t = "ident" THEN "undeclared" ELSE "any", v |-> CssNamePart(ts, i + 2)]
    [] CssIsNamePart(ts, i) -> [i |-> i + 1, ns |-> "default", v |-> CssNamePart(ts, i)]
    [] OTHER -> [i |-> i, ns |-> "undeclared", v |-> <<>>]
CssCompound(ts, i, acc, ctx) ==
  LET type == CssQualified(ts, i)
      Bad == [i |-> i, v |-> Absent]
      led == SelectSeq(acc, LAMBDA one : one.k = "element")
      Add(end, simple) ==
        IF simple = Absent \/ (led # <<>> /\ ~CssMayFollow(led[Len(led)].name, simple)) THEN Bad ELSE CssCompound(ts, end, Append(acc, simple), ctx)
      \* A test of support doesn't count the names that a page may use anyway.
      isStrange == "isStrict" \in DOMAIN ctx /\ CssIsType(ts, i + 2, "ident") /\ (IF CssIsType(ts, i + 2, "ident") THEN WebLower(ts[i + 2].v) \notin CssElements ELSE FALSE)
      isElement == CssIsChar(ts, i, 58) /\ CssIsChar(ts, i + 1, 58)
  IN CASE acc = <<>> /\ (CssIsNamePart(ts, i) \/ CssIsChar(ts, i, 124)) ->
            LET names == IF "names" \in DOMAIN ctx THEN ctx.names ELSE <<>>
                written == IF type.ns = "undeclared" THEN ts[i].v ELSE <<>>
                isNamed == type.ns \in {"undeclared", "default"} /\ written \in DOMAIN names
                isMain == isNamed /\ <<>> \in DOMAIN names /\ (IF isNamed /\ <<>> \in DOMAIN names THEN names[<<>>] = names[written] ELSE FALSE)
                prefix == IF isMain THEN <<>> ELSE written
            IN IF type.ns = "undeclared" /\ (type.i = i \/ ~isNamed) THEN Bad
               ELSE Add(type.i, [k |-> "type", ns |-> IF isNamed THEN "named" ELSE IF type.ns = "any" /\ <<>> \notin DOMAIN names THEN "default" ELSE type.ns, name |-> type.v, lower |-> IF type.v = Absent THEN Absent ELSE WebLower(type.v),
                                 url |-> IF isNamed THEN names[prefix] ELSE <<>>, prefix |-> prefix])
       [] CssIsChar(ts, i, 38) -> Add(i + 1, [k |-> "nest"])
       [] CssIsType(ts, i, "hash") -> Add(i + 1, [k |-> "id", name |-> ts[i].v])
       [] CssIsChar(ts, i, 46) -> Add(i + 2, IF CssIsType(ts, i + 1, "ident") THEN [k |-> "class", names |-> <<ts[i + 1].v>>] ELSE Absent)
       [] CssIsType(ts, i, "block") -> Add(i + 1, IF ts[i].v = 91 THEN CssAttribute(CssTrim(ts[i].args), IF "names" \in DOMAIN ctx THEN ctx.names ELSE <<>>) ELSE Absent)
       [] isElement /\ (CssIsType(ts, i + 2, "ident") \/ CssIsType(ts, i + 2, "function")) -> Add(i + 3, IF ctx.isReal \/ isStrange THEN Absent ELSE CssPseudoElement(ts[i + 2]))
       [] CssIsChar(ts, i, 58) /\ CssIsType(ts, i + 1, "ident") ->
            Add(i + 2, IF WebLower(ts[i + 1].v) \notin CssOldElements THEN CssPseudo(ts[i + 1]) ELSE IF ctx.isReal THEN Absent ELSE CssPseudoElement(ts[i + 1]))
       [] CssIsChar(ts, i, 58) /\ CssIsType(ts, i + 1, "function") -> Add(i + 2, CssPseudoFunction(ts[i + 1], IF led # <<>> THEN [after |-> led[Len(led)].name] @@ ctx ELSE ctx))
       [] CssIsChar(ts, i, 58) \/ CssIsType(ts, i, "other") \/ CssIsType(ts, i, "comment") \/ CssIsType(ts, i, "at") \/ CssIsType(ts, i, "url") -> Bad
       [] OTHER -> [i |-> i, v |-> acc]
CssAttribute(ts, names) ==
  LET name == CssQualified(ts, 1)
      prefix == ts[1].v
      isNamed == name.ns = "undeclared" /\ name.i > 1 /\ prefix \in DOMAIN names
      i == CssPast(ts, name.i)
      hasMark == CssIsType(ts, i, "char") /\ ts[i].v \in {36, 42, 94, 124, 126}
      equals == IF hasMark THEN i + 1 ELSE i
      value == CssPast(ts, equals + 1)
      flag == CssPast(ts, value + 1)
      case == IF CssIsType(ts, flag, "ident") THEN WebLower(ts[flag].v) ELSE <<>>
      simple == [k |-> "attribute", prefix |-> IF isNamed THEN prefix ELSE <<>>, url |-> IF isNamed THEN names[prefix] ELSE <<>>, ns |-> IF isNamed THEN "named" ELSE name.ns, name |-> name.v, lower |-> WebLower(name.v), op |-> 0, value |-> <<>>, case |-> <<>>]
  IN CASE (name.ns = "undeclared" /\ ~isNamed) \/ name.v = Absent -> Absent
       [] i > Len(ts) -> simple
       [] ~CssIsChar(ts, equals, 61) \/ ~(CssIsType(ts, value, "ident") \/ CssIsType(ts, value, "string")) -> Absent
       [] flag > Len(ts) \/ (case \in {<<105>>, <<115>>} /\ CssPast(ts, flag + 1) > Len(ts)) ->
            [simple EXCEPT !.op = IF hasMark THEN ts[i].v ELSE 61, !.value = ts[value].v, !.case = case]
       [] OTHER -> Absent

\* Pseudo-elements, which no element matches.
CssOldElements == {N("before"), N("after"), N("first-line"), N("first-letter")}
CssElements ==
  CssOldElements \cup
  {N("backdrop"), N("cue"), N("details-content"), N("checkmark"), N("picker-icon"), N("file-selector-button"), N("grammar-error"), N("marker"), N("placeholder"), N("selection"),
   N("spelling-error"), N("target-text"), N("search-text"), N("view-transition"), N("column"), N("scroll-marker"), N("scroll-marker-group")}
CssElementFunctions ==
  {N("cue"), N("highlight"), N("part"), N("picker"), N("slotted"), N("view-transition-group"), N("view-transition-group-children"), N("view-transition-image-pair"), N("view-transition-new"),
   N("view-transition-old"), N("scroll-button")}
CssScrollSides == {N("up"), N("down"), N("left"), N("right"), N("block-start"), N("block-end"), N("inline-start"), N("inline-end"), N("prev"), N("next")}
\* A legacy name becomes the standard one as it's read (Compatibility §3.6.1).
CssPseudoElement(token) ==
  LET given == WebLower(token.v)
      name == IF given = N("-webkit-input-placeholder") /\ token.t # "function" THEN N("placeholder") ELSE given
      isKnown == IF token.t = "function" THEN name \in CssElementFunctions /\ CssTrim(token.args) # <<>>
                 ELSE name \in CssElements \/ (Len(name) > 8 /\ SubSeq(name, 1, 8) = N("-webkit-"))
      host == CssCompound(CssTrim(token.args), 1, <<>>, [isReal |-> TRUE, isInHas |-> FALSE, isRelative |-> FALSE, isCompound |-> TRUE])
      args == CssNoSpace(token.args)
      word == WebLower(args[1].v)
      isNameless == name \in {N("highlight"), N("picker"), N("scroll-button")} /\ ~(Len(args) = 1 /\ (args[1].t = "ident" \/ (name \in {N("highlight"), N("scroll-button")} /\ CssIsChar(args, 1, 42)))
                      /\ (name # N("picker") \/ word = N("select")) /\ (name # N("scroll-button") \/ args[1].t = "char" \/ (IF args[1].t = "ident" THEN word \in CssScrollSides ELSE FALSE)))
      isTransition == token.t = "function" /\ Len(name) > 15 /\ SubSeq(name, 1, 15) = N("view-transition")
      \* A name or an asterisk, and classes with no space between them.
      classes == IF args # <<>> /\ ~CssIsChar(args, 1, 46) THEN Tail(args) ELSE args
      isLoose == isTransition /\ ~(Len(args) = Len(CssTrim(token.args)) /\ Len(classes) % 2 = 0 /\ (Len(classes) = Len(args) \/ CssIsChar(args, 1, 42) \/ (args[1].t = "ident" /\ (IF args[1].t = "ident" THEN word \notin WebStyleWide \cup {N("default")} ELSE FALSE)))
                   /\ \A i \in DOMAIN classes : IF i % 2 = 1 THEN CssIsChar(classes, i, 46) ELSE classes[i].t = "ident")
  IN IF ~isKnown \/ (token.t = "function" /\ (isNameless \/ isLoose)) \/ (token.t = "function" /\ name = N("slotted") /\ (host.v \in {Absent, <<>>} \/ host.i <= Len(CssTrim(token.args)))) THEN Absent
     ELSE [k |-> "element", name |-> name, args |-> IF token.t # "function" THEN Absent ELSE IF name = N("picker") THEN <<[args[1] EXCEPT !.v = word]>> ELSE CssTrim(token.args), host |-> IF token.t = "function" THEN host.v ELSE Absent]
\* What may come after a pseudo-element (Selectors 4 §3.6): the ones that real elements stand behind take any pseudo-class and have pseudo-elements of their own.
CssBackedElements == {N("details-content"), N("file-selector-button"), N("part"), N("picker")}
CssHighlights == {N("grammar-error"), N("highlight"), N("search-text"), N("selection"), N("spelling-error"), N("target-text")}
CssNestedElements ==
  (N("before") :> {N("marker"), N("column"), N("scroll-marker"), N("scroll-marker-group"), N("scroll-button"), N("first-letter"), N("first-line")}) @@ (N("after") :> {N("marker"), N("column"), N("scroll-marker"), N("scroll-marker-group"), N("scroll-button"), N("first-letter"), N("first-line")})
  @@ (N("column") :> {N("scroll-marker")}) @@ (N("file-selector-button") :> {})
CssMayFollow(name, simple) ==
  LET isTransition == FetchStarts(name, N("view-transition"))
      isBacked == name \in CssBackedElements
      IsPseudo(one) == one.k = "pseudo" /\ (IF one.k = "pseudo" THEN one.name \notin {"host", "host()", "host-context()"} ELSE FALSE)
      IsPlain(list) == \A i \in DOMAIN list : IF list[i] = Absent THEN FALSE ELSE Len(list[i]) = 1 /\ \A k \in DOMAIN list[i][1].simple : IsPseudo(list[i][1].simple[k])
      Follows(parts) == Len(parts) = 1 /\ \A k \in DOMAIN parts[1].simple : CssMayFollow(name, parts[1].simple[k])
  IN CASE simple.k = "element" -> IF name \in DOMAIN CssNestedElements THEN simple.name \in CssNestedElements[name] ELSE (isBacked \/ name = N("slotted")) /\ simple.name \notin {N("part"), N("slotted")}
       [] isTransition -> name # N("view-transition") /\ simple.k = "pseudo" /\ (IF simple.k = "pseudo" THEN simple.name = "only-child" ELSE FALSE)
       \* Of the highlights, only a found text has a state (CSS Pseudo-Elements 4 §3.1).
       [] name \in CssHighlights -> name = N("search-text") /\ (IF simple.k = "pseudo" THEN simple.name = "current" ELSE simple.k = "not" /\ \A i \in DOMAIN simple.list : Follows(simple.list[i]))
       [] simple.k = "is" -> TRUE
       [] simple.k = "not" -> IF isBacked THEN IsPlain(simple.list) ELSE \A i \in DOMAIN simple.list : Follows(simple.list[i])
       [] simple.k \in {"lang", "heading"} -> isBacked
       [] simple.k = "pseudo" -> IF isBacked THEN IsPseudo(simple) ELSE simple.name \in {"active", "focus", "focus-visible", "focus-within", "hover"} \/ (name = N("scroll-button") /\ simple.name \in {"disabled", "enabled"})
       [] OTHER -> FALSE

\* Pseudo-classes by name. A selector with one of the second table stops the model where it matters.
CssPseudos == HtmlTable(<<
  <<N("active"), "active">>, <<N("any-link"), "any-link">>, <<N("checked"), "checked">>, <<N("defined"), "defined">>, <<N("disabled"), "disabled">>,
  <<N("empty"), "empty">>, <<N("enabled"), "enabled">>, <<N("first-child"), "first-child">>, <<N("first-of-type"), "first-of-type">>,
  <<N("focus"), "focus">>, <<N("focus-visible"), "focus-visible">>, <<N("focus-within"), "focus-within">>, <<N("host"), "host">>,
  <<N("hover"), "hover">>, <<N("last-child"), "last-child">>, <<N("last-of-type"), "last-of-type">>, <<N("link"), "link">>,
  <<N("only-child"), "only-child">>, <<N("only-of-type"), "only-of-type">>, <<N("optional"), "optional">>, <<N("required"), "required">>,
  <<N("root"), "root">>, <<N("scope"), "scope">>, <<N("target"), "target">>, <<N("visited"), "visited">>,
  <<N("autofill"), "autofill">>, <<N("default"), "default">>, <<N("fullscreen"), "fullscreen">>, <<N("in-range"), "in-range">>,
  <<N("indeterminate"), "indeterminate">>, <<N("invalid"), "invalid">>, <<N("modal"), "modal">>, <<N("open"), "open">>,
  <<N("out-of-range"), "out-of-range">>, <<N("paused"), "paused">>, <<N("picture-in-picture"), "picture-in-picture">>,
  <<N("placeholder-shown"), "placeholder-shown">>, <<N("playing"), "playing">>, <<N("popover-open"), "popover-open">>,
  <<N("read-only"), "read-only">>, <<N("read-write"), "read-write">>, <<N("user-invalid"), "user-invalid">>, <<N("user-valid"), "user-valid">>,
  <<N("valid"), "valid">>, <<N("heading"), "heading">>, <<N("current"), "current">>, <<N("past"), "past">>, <<N("future"), "future">>,
  <<N("has-slotted"), "has-slotted">>, <<N("seeking"), "seeking">>, <<N("buffering"), "buffering">>, <<N("stalled"), "stalled">>, <<N("muted"), "muted">>, <<N("volume-locked"), "volume-locked">>, <<N("active-view-transition"), "active-view-transition">>, <<N("animated-image"), "animated-image">> >>, 1, 56)
CssPseudo(token) == LET name == WebLower(token.v) IN IF name \in DOMAIN CssPseudos THEN [k |-> "pseudo", name |-> CssPseudos[name], word |-> name, args |-> Absent] ELSE Absent
CssPseudoFunction(token, ctx) ==
  LET name == WebLower(token.v)
      args == CssTrim(token.args)
      real == [ctx EXCEPT !.isReal = TRUE, !.isRelative = FALSE]
      Listed(kind, list) == IF list = Absent THEN Absent ELSE [k |-> kind, list |-> list, word |-> name]
      words == CssSplit(args, 1, 1, <<>>)
      host == CssCompound(args, 1, <<>>, [isCompound |-> TRUE] @@ real)
      inner == [isInner |-> TRUE] @@ real
  IN CASE name = N("not") -> Listed("not", CssList(args, inner))
       [] name \in {N("is"), N("where"), N("-webkit-any")} -> LET got == CssForgivingList(args, inner) IN IF got.list = Absent THEN Absent ELSE (IF got.hasNest THEN [told |-> got.told, hasNest |-> TRUE] ELSE [told |-> got.told]) @@ Listed("is", got.list)
       [] name = N("heading") ->
            IF \E i \in DOMAIN words : Len(words[i]) # 1 \/ words[i][1].t # "number" \/ words[i][1].value = Absent THEN Absent ELSE [k |-> "heading", levels |-> {words[i][1].value : i \in DOMAIN words}, args |-> args]
       [] name = N("has") -> IF ctx.isInHas THEN Absent ELSE Listed("has", CssList(args, [isReal |-> TRUE, isInHas |-> TRUE, isRelative |-> TRUE] @@ [field \in DOMAIN ctx \ {"isCompound", "after", "isInner"} |-> ctx[field]]))
       [] name = N("nth-child") -> CssNth(args, FALSE, FALSE, real)
       [] name = N("nth-last-child") -> CssNth(args, TRUE, FALSE, real)
       [] name = N("nth-of-type") -> CssNth(args, FALSE, TRUE, real)
       [] name = N("nth-last-of-type") -> CssNth(args, TRUE, TRUE, real)
       [] name = N("lang") ->
            IF \E i \in DOMAIN words : Len(words[i]) # 1 \/ words[i][1].t \notin {"ident", "string"} THEN Absent
            ELSE [k |-> "lang", ranges |-> [i \in DOMAIN words |-> WebLower(words[i][1].v)], args |-> args]
       [] name \in {N("host"), N("host-context")} ->
            IF host.v \in {Absent, <<>>} \/ host.i <= Len(args) THEN Absent ELSE [k |-> "pseudo", name |-> IF name = N("host") THEN "host()" ELSE "host-context()", word |-> name, args |-> args, host |-> host.v]
       [] name = N("active-view-transition-type") ->
            LET IsBarred(word) == WebLower(word) \in WebStyleWide \cup {N("default"), N("none")} \/ FetchStarts(WebLower(word), N("-ua-")) IN
            IF Len(words) = 1 /\ (IF Len(words) = 1 THEN Len(words[1]) = 1 /\ CssIsChar(words[1], 1, 42) ELSE FALSE) THEN [k |-> "pseudo", name |-> "active-view-transition-type", word |-> name, args |-> args]
            ELSE IF \E i \in DOMAIN words : Len(words[i]) # 1 \/ (IF Len(words[i]) = 1 THEN words[i][1].t # "ident" \/ (IF words[i][1].t = "ident" THEN IsBarred(words[i][1].v) ELSE FALSE) ELSE FALSE) THEN Absent
            ELSE [k |-> "pseudo", name |-> "active-view-transition-type", word |-> name, args |-> args]
       [] name \in {N("dir"), N("state")} -> IF Len(args) # 1 \/ args[1].t # "ident" THEN Absent ELSE [k |-> "pseudo", name |-> IF name = N("dir") THEN "dir" ELSE "state", word |-> name, args |-> args]
       [] OTHER -> Absent

\* The An+B notation (CSS Syntax §6), as [a, b].
CssIsWord(ts, i, word) == CssIsType(ts, i, "ident") /\ WebLower(ts[i].v) = word
CssNth(args, isLast, isOfType, ctx) ==
  LET ofs == {i \in DOMAIN args : CssIsWord(args, i, N("of"))}
      of == CHOOSE i \in ofs : \A j \in ofs : i <= j
      nth == CssAnB(CssTrim(IF ofs = {} THEN args ELSE SubSeq(args, 1, of - 1)))
      list == IF ofs = {} THEN <<>> ELSE CssList(CssTrim(SubSeq(args, of + 1, Len(args))), ctx)
  IN IF nth = Absent \/ list = Absent \/ (isOfType /\ ofs # {}) THEN Absent
     ELSE [k |-> "nth", a |-> nth[1], b |-> nth[2], isLast |-> isLast, isOfType |-> isOfType, hasList |-> ofs # {}, list |-> list]
CssAnB(tokens) ==
  LET hasPlus == CssIsChar(tokens, 1, 43) /\ CssIsType(tokens, 2, "ident")
      ts == IF hasPlus THEN Tail(tokens) ELSE tokens
      rest == SelectSeq(Tail(ts), LAMBDA token : token.t # "space")
      isMinus == ~hasPlus /\ ts[1].t = "ident" /\ ts[1].v[1] = 45
      name == WebLower(IF isMinus THEN Tail(ts[1].v) ELSE ts[1].v)
      a == IF ts[1].t = "dimension" THEN ts[1].value ELSE IF isMinus THEN -1 ELSE 1
      digits == SubSeq(name, 3, Len(name))
      Step(token) == IF token.raw[1] = 45 THEN CssNegative(Tail(token.raw)) ELSE token.value
      IsInteger(i, isSigned) == CssIsType(rest, i, "number") /\ rest[i].value # Absent /\ rest[i].isSigned = isSigned
  IN CASE ts = <<>> -> Absent
       [] ~hasPlus /\ Len(ts) = 1 /\ CssIsWord(ts, 1, N("odd")) -> <<2, 1>>
       [] ~hasPlus /\ Len(ts) = 1 /\ CssIsWord(ts, 1, N("even")) -> <<2, 0>>
       [] ts[1].t = "number" -> IF Len(ts) = 1 /\ ts[1].value # Absent THEN <<0, ts[1].value>> ELSE Absent
       [] ts[1].t \notin {"ident", "dimension"} -> Absent
       [] ts[1].t = "dimension" /\ ts[1].value = Absent -> Absent
       [] name = <<110>> /\ rest = <<>> -> <<a, 0>>
       [] name = <<110>> /\ Len(rest) = 1 /\ IsInteger(1, TRUE) -> <<a, Step(rest[1])>>
       [] name = <<110>> /\ Len(rest) = 2 /\ CssIsChar(rest, 1, 43) /\ IsInteger(2, FALSE) -> <<a, rest[2].value>>
       [] name = <<110>> /\ Len(rest) = 2 /\ CssIsChar(rest, 1, 45) /\ IsInteger(2, FALSE) -> <<a, CssNegative(rest[2].raw)>>
       [] name = <<110, 45>> /\ Len(rest) = 1 /\ IsInteger(1, FALSE) -> <<a, CssNegative(rest[1].raw)>>
       [] Len(name) > 2 /\ SubSeq(name, 1, 2) = <<110, 45>> /\ rest = <<>> /\ Range(digits) \subseteq WebAsciiDigits -> <<a, CssNegative(digits)>>
       [] OTHER -> Absent
CssParse(units) == CssList(CssTokens(CssPrepared(units), 1, 0, <<>>).v, [isReal |-> FALSE, isInHas |-> FALSE, isRelative |-> FALSE])

\* Matching. A selector's scope is an element, or a document fragment or a shadow root, which only
\* :scope matches.
CssMatches(s, list, node, scope) == \E i \in DOMAIN list : CssMatchesFrom(s, list[i], Len(list[i]), node, scope)
CssMatchesFrom(s, parts, k, node, scope) ==
  LET part == parts[k]
      slots == O(s, node).slots
  IN /\ "space" \notin DOMAIN part \/ "ns" \notin DOMAIN slots \/ slots.ns = CssNamespace(part.space)
     /\ \A i \in DOMAIN part.simple : CssMatchesSimple(s, part.simple[i], node, scope)
     /\ (IF part.simple = <<>> THEN FALSE ELSE part.simple[1].k = "has") => ~WebIsShadowRoot(s, node) \/ CssMayHost(<<<<part>>>>)
     /\ \/ k = 1
        \/ CASE part.comb = 32 -> CssMatchesAbove(s, parts, k - 1, slots.parent, scope)
             [] part.comb = 62 -> slots.parent # Null /\ CssMatchesFrom(s, parts, k - 1, slots.parent, scope)
             [] part.comb = 43 -> LET before == CssBefore(s, node) IN before # Null /\ CssMatchesFrom(s, parts, k - 1, before, scope)
             [] part.comb = 126 -> CssMatchesBefore(s, parts, k - 1, CssBefore(s, node), scope)
CssMatchesAbove(s, parts, k, node, scope) ==
  node # Null /\ (CssMatchesFrom(s, parts, k, node, scope) \/ CssMatchesAbove(s, parts, k, O(s, node).slots.parent, scope))
CssMatchesBefore(s, parts, k, node, scope) ==
  node # Null /\ (CssMatchesFrom(s, parts, k, node, scope) \/ CssMatchesBefore(s, parts, k, CssBefore(s, node), scope))
CssBefore(s, node) ==
  LET prev == O(s, node).slots.prev IN IF prev = Null \/ WebIs(s, prev, "Element") THEN prev ELSE CssBefore(s, prev)
CssMatchesSimple(s, x, node, scope) ==
  LET slots == O(s, node).slots
      isHtml == slots.ns = WebHtmlNamespace /\ WebIsHtmlDocument(s, slots.doc)
      isQuirks == WebMode(s, slots.doc) = "quirks"
      id == WebAttrOf(s, node, N("id"))
  IN CASE x.k = "node" -> node = x.node
       [] x.k = "pseudo" /\ "isIdle" \in DOMAIN x /\ isQuirks -> WebIs(s, node, "Element") /\ CssMatchesPseudo(s, "any-link", node, scope) /\ CssMatchesPseudo(s, x.name, node, scope)
       [] WebIsShadowRoot(s, node) /\ x.k = "is" -> CssMatches(s, x.list, node, scope)
       [] WebIsShadowRoot(s, node) /\ x.k = "not" -> CssMayHost(x.list) /\ ~CssMatches(s, x.list, node, scope)
       [] WebIsShadowRoot(s, node) /\ x.k = "has" -> \E i \in DOMAIN x.list : CssHas(s, x.list[i], node, scope)
       [] WebIsShadowRoot(s, node) /\ x.k = "pseudo" /\ x.name \in {"host", "host()", "host-context()"} -> CssMatchesHost(s, x, O(s, node).slots.host)
       [] ~WebIs(s, node, "Element") -> x.k \in {"pseudo", "nest"} /\ (x.k = "nest" \/ (IF x.k = "nest" THEN TRUE ELSE x.name = "scope")) /\ node = scope
       [] x.k = "type" -> (x.name = Absent \/ slots.local = (IF isHtml THEN x.lower ELSE x.name)) /\ (x.ns = "none" => slots.ns = Null) /\ (x.ns = "named" => slots.ns = CssNamespace(x.url))
       [] x.k = "id" -> IF isQuirks THEN WebLower(id) = WebLower(x.name) ELSE id = x.name
       [] x.k = "class" -> IF WebState(s).smiling = <<>> THEN WebHasClasses(s, node, x.names) ELSE WebHoldsClasses(s, node, SmilSeenOr(s, node, N("class"), <<>>), x.names)
       [] x.k = "attribute" -> \E i \in DOMAIN slots.attrs : CssMatchesAttribute(x, slots.attrs[i], isHtml)
       [] x.k = "element" -> FALSE
       [] x.k = "nest" -> CssMatchesPseudo(s, "scope", node, scope)
       [] x.k = "is" -> CssMatches(s, x.list, node, scope)
       [] x.k = "not" -> ~CssMatches(s, x.list, node, scope)
       [] x.k = "has" -> \E i \in DOMAIN x.list : CssHas(s, x.list[i], node, scope)
       [] x.k = "nth" -> CssMatchesNth(s, x, node, scope)
       [] x.k = "heading" -> WebIsHtml(s, node, {N("h1"), N("h2"), N("h3"), N("h4"), N("h5"), N("h6")}) /\ slots.local[2] - 48 \in x.levels
       [] x.k = "pseudo" /\ x.name = "dir" -> WebLower(x.args[1].v) = WebDirection(s, node)
       [] x.k = "lang" -> CssMatchesLang(x.ranges, WebLanguage(s, node))
       [] x.k = "pseudo" /\ x.name = "active-view-transition-type" -> MorphMatches(s, node, x.args)
       [] x.k = "pseudo" /\ x.name = "state" -> WebHasState(s, node, x.args[1].v)
       [] x.k = "pseudo" -> CssMatchesPseudo(s, x.name, node, scope)
\* Whether a selector of a list may match a host in its own tree, where it's featureless (Selectors 4 §3.2.1).
CssMayHost(list) ==
  \E i \in DOMAIN list :
    LET simple == list[i][Len(list[i])].simple IN
    /\ \E k \in DOMAIN simple : simple[k].k # "has"
    /\ \A k \in DOMAIN simple :
         CASE simple[k].k = "pseudo" -> simple[k].name \in {"host", "host()", "host-context()", "scope"} [] simple[k].k \in {"is", "not"} -> CssMayHost(simple[k].list) [] OTHER -> simple[k].k \in {"nest", "node", "has"}
CssHasSlotted(s, node) ==
  WebIsSlot(s, node) /\ \E one \in Range(WebSlotNodes(s, node)) : IF WebIsSlot(s, one) /\ WebIsShadowRoot(s, WebRoot(s, one)) THEN CssHasSlotted(s, one) ELSE TRUE
\* A shadow root stands for its host in the selectors of its tree, which only :host and the like match.
CssMatchesHost(s, x, host) ==
  LET list == <<[comb |-> 32, simple |-> x.host]>> IN
  CASE x.name = "host" -> TRUE [] x.name = "host()" -> CssMatchesFrom(s, list, 1, host, host) [] OTHER -> CssMatchesAround(s, list, host)
CssMatchesAround(s, list, node) ==
  node # Null /\ ((WebIs(s, node, "Element") /\ CssMatchesFrom(s, list, 1, node, node)) \/ CssMatchesAround(s, list, WebFlatParent(s, node)))
CssFoldedValues ==
  {N("accept"), N("accept-charset"), N("align"), N("alink"), N("axis"), N("bgcolor"), N("charset"), N("checked"), N("clear"), N("codetype"),
   N("color"), N("compact"), N("declare"), N("defer"), N("dir"), N("direction"), N("disabled"), N("enctype"), N("face"), N("frame"),
   N("hreflang"), N("http-equiv"), N("lang"), N("language"), N("link"), N("media"), N("method"), N("multiple"), N("nohref"), N("noresize"),
   N("noshade"), N("nowrap"), N("readonly"), N("rel"), N("rev"), N("rules"), N("scope"), N("scrolling"), N("selected"), N("shape"),
   N("target"), N("text"), N("type"), N("valign"), N("valuetype"), N("vlink")}
CssMatchesAttribute(x, attr, isHtml) ==
  LET isFolded == x.case = <<105>> \/ (x.case = <<>> /\ isHtml /\ attr.ns = Null /\ x.lower \in CssFoldedValues)
      value == IF isFolded THEN WebLower(attr.value) ELSE attr.value
      sought == IF isFolded THEN WebLower(x.value) ELSE x.value
      size == Len(sought)
      isPrefix == Len(value) >= size /\ SubSeq(value, 1, size) = sought
  IN /\ x.ns = "any" \/ attr.ns = (IF x.ns = "named" THEN CssNamespace(x.url) ELSE Null)
     /\ attr.local = (IF isHtml THEN x.lower ELSE x.name)
     /\ CASE x.op = 0 -> TRUE
          [] x.op = 61 -> value = sought
          [] x.op = 126 -> sought \in Range(WebSplit(value, 1, 1, <<>>))
          [] x.op = 124 -> isPrefix /\ (Len(value) = size \/ value[size + 1] = 45)
          [] sought = <<>> -> FALSE
          [] x.op = 94 -> isPrefix
          [] x.op = 36 -> Len(value) >= size /\ SubSeq(value, Len(value) - size + 1, Len(value)) = sought
          [] x.op = 42 -> \E i \in 0..(Len(value) - size) : SubSeq(value, i + 1, i + size) = sought
CssHas(s, parts, node, scope) ==
  LET anchored == <<[comb |-> 32, simple |-> <<[k |-> "node", node |-> node]>>]>> \o parts
      roots == IF parts[1].comb \in {32, 62} THEN <<node>> ELSE CssElementsAfter(s, O(s, node).slots.next, <<>>)
      nodes == ConcatMap(roots, LAMBDA root : WebInclusiveDescendants(s, root))
  IN \E i \in DOMAIN nodes : nodes[i] # node /\ WebIs(s, nodes[i], "Element") /\ CssMatchesFrom(s, anchored, Len(anchored), nodes[i], scope)
CssElementsAfter(s, node, acc) ==
  IF node = Null THEN acc ELSE CssElementsAfter(s, O(s, node).slots.next, IF WebIs(s, node, "Element") THEN Append(acc, node) ELSE acc)
CssMatchesNth(s, x, node, scope) ==
  LET slots == O(s, node).slots
      Counts(other) ==
        LET its == O(s, other).slots IN
        IF x.isOfType THEN its.local = slots.local /\ its.ns = slots.ns ELSE ~x.hasList \/ CssMatches(s, x.list, other, scope)
      n == Len(SelectSeq(CssSide(s, node, IF x.isLast THEN "next" ELSE "prev", <<>>), Counts))
  IN Counts(node) /\ CssIsNth(x.a, x.b, n)
\* Whether n is a step a times some natural number from b, where b can be as large as a number gets.
CssIsNth(a, b, n) == IF a = 0 THEN n = b ELSE IF a > 0 THEN n >= b /\ (((n % a) - (b % a)) % a) = 0 ELSE n <= b /\ ((b - n) % (0 - a)) = 0
CssSide(s, node, side, acc) ==
  IF node = Null THEN acc ELSE CssSide(s, O(s, node).slots[side], side, IF WebIs(s, node, "Element") THEN Append(acc, node) ELSE acc)

\* The language that a page's pragma or else its header gives nodes without one, which is the document's slot tongue (HTML §4.2.5.3).
TongueMeta(s, element) ==
  LET content == WebAttrOr(s, element, N("content"), <<>>)
      words == WebSplit(content, 1, 1, <<>>)
  IN IF WebLower(WebAttrOr(s, element, N("http-equiv"), <<>>)) # N("content-language") \/ 44 \in Range(content) \/ words = <<>> THEN s
     ELSE IF ~WebIs(s, WebRoot(s, element), "Document") THEN s ELSE SetSlots(s, O(s, element).slots.doc, [tongue |-> words[1]])
TongueSent(s, doc, list) == LET given == FetchGet(list, N("content-language")) IN IF given = Absent THEN s ELSE IF 44 \in Range(given) THEN s ELSE SetSlots(s, doc, [tongue |-> WebStrip(given)])
\* An element's language (HTML §3.2.6.1), and extended filtering (RFC 4647 §3.3.2).
WebXmlLang(s, node) == WebAttrAt(s, node, SV("http://www.w3.org/XML/1998/namespace"), N("lang"))
WebLanguage(s, node) ==
  IF node = Null THEN <<>>
  ELSE IF WebIs(s, node, "ShadowRoot") THEN WebLanguage(s, O(s, node).slots.host)
  ELSE IF ~WebIs(s, node, "Element") THEN WebSlotOr(s, node, "tongue", <<>>)
  ELSE LET xml == WebXmlLang(s, node)
           local == IF O(s, node).slots.ns \in {WebHtmlNamespace, SanitizerSvg} THEN WebAttrAt(s, node, Null, N("lang")) ELSE 0
       IN IF xml # 0 THEN O(s, node).slots.attrs[xml].value ELSE IF local # 0 THEN O(s, node).slots.attrs[local].value
          ELSE WebLanguage(s, O(s, node).slots.parent)
WebSubtags(units, start, i, acc) ==
  IF i > Len(units) THEN Append(acc, SubSeq(units, start, i - 1))
  ELSE IF units[i] = 45 THEN WebSubtags(units, i + 1, i + 1, Append(acc, SubSeq(units, start, i - 1))) ELSE WebSubtags(units, start, i + 1, acc)
\* A tag with a subtag of more than eight letters is ill-formed, and matches nothing (https://www.rfc-editor.org/rfc/rfc5646#section-2.1).
CssMatchesLang(ranges, language) ==
  LET tag == WebSubtags(WebLower(language), 1, 1, <<>>) IN
  /\ \A i \in DOMAIN tag : Len(tag[i]) < 9
  /\ \E i \in DOMAIN ranges : LET range == WebSubtags(ranges[i], 1, 1, <<>>) IN
    IF ranges[i] = <<>> \/ language = <<>> THEN ranges[i] = language ELSE (range[1] = <<42>> \/ range[1] = tag[1]) /\ CssIsInRange(range, tag, 2, 2)
CssIsInRange(range, tag, i, j) ==
  CASE i > Len(range) -> TRUE
    [] range[i] = <<42>> -> CssIsInRange(range, tag, i + 1, j)
    [] j > Len(tag) -> FALSE
    [] range[i] = tag[j] -> CssIsInRange(range, tag, i + 1, j + 1)
    [] OTHER -> Len(tag[j]) # 1 /\ CssIsInRange(range, tag, i, j + 1)

WebCanDisable == {N("button"), N("input"), N("select"), N("textarea"), N("optgroup"), N("option"), N("fieldset")}
\* Whether an element is actually disabled (HTML §4.16.3), as the options of a disabled select are too.
WebIsActuallyDisabled(s, node) ==
  LET select == IF WebIsHtml(s, node, {N("optgroup"), N("option")}) THEN WebAncestor(s, node, {N("select")}) ELSE Null
  IN WebIsDisabled(s, node) \/ (IF select = Null THEN FALSE ELSE WebIsDisabled(s, select))
\* Whether an element is disabled itself (HTML §4.10.10 and §4.10.18.5).
WebIsDisabled(s, node) ==
  LET parent == O(s, node).slots.parent IN
  CASE ~WebIsHtml(s, node, WebCanDisable) /\ ~WebIsListed(s, node) -> FALSE
    [] WebIsHtml(s, node, {N("object"), N("output")}) -> FALSE
    [] WebAttrAt(s, node, Null, N("disabled")) # 0 -> TRUE
    [] WebIsHtml(s, node, {N("option")}) ->
         LET group == WebAncestor(s, node, {N("optgroup"), N("select"), N("datalist"), N("hr"), N("option")}) IN
         group # Null /\ WebIsHtml(s, group, {N("optgroup")}) /\ WebAttrAt(s, group, Null, N("disabled")) # 0
    [] WebIsHtml(s, node, {N("optgroup")}) -> FALSE
    [] OTHER -> WebIsInDisabledFieldset(s, parent, node)
WebIsInDisabledFieldset(s, node, child) ==
  IF node = Null THEN FALSE ELSE
  \/ /\ WebIsHtml(s, node, {N("fieldset")}) /\ WebAttrAt(s, node, Null, N("disabled")) # 0
     /\ child # WebHtmlFrom(s, O(s, node).slots.first, {N("legend")})
  \/ WebIsInDisabledFieldset(s, O(s, node).slots.parent, node)
\* The target element (HTML §7.4.6.4).
WebTarget(s, doc) == LET slots == O(s, doc).slots IN IF "pointed" \in DOMAIN slots THEN slots.pointed ELSE WebIndicated(s, doc)
\* Makes an element or Null the target whatever the URL says, or lets the URL decide with Absent.
WebTargetSet(s, doc, target) == IF target # Absent THEN SetSlots(s, doc, [pointed |-> target]) ELSE IF "pointed" \in DOMAIN O(s, doc).slots THEN DropSlot(s, doc, "pointed") ELSE s
\* The element that a document's URL indicates, or Null.
WebIndicated(s, doc) == WebIndicatedAt(s, doc, WebDocumentUrl(s, doc).fragment)
WebIndicatedAt(s, doc, fragment) ==
  LET nodes == WebDescendants(s, doc)
      Find(id) == SelectSeq(nodes, LAMBDA x : WebIs(s, x, "Element") /\ WebAttrOf(s, x, N("id")) = id)
      Named(id) == SelectSeq(nodes, LAMBDA x : WebIsHtml(s, x, {N("a")}) /\ WebAttrOf(s, x, N("name")) = id)
      raw == Find(fragment) \o Named(fragment)
      decoded == WebUtf8Decode(WebPercentDecode(fragment))
      late == Find(decoded) \o Named(decoded)
      isEscaped == ~WebHasNone(fragment, {37})
  IN IF fragment \in {Empty, <<>>} THEN Null ELSE IF raw # <<>> THEN raw[1] ELSE IF isEscaped /\ late # <<>> THEN late[1] ELSE Null
CssMatchesPseudo(s, name, node, scope) ==
  LET slots == O(s, node).slots
      Nth(isLast, isOfType) ==
        CssMatchesNth(s, [k |-> "nth", a |-> 0, b |-> 1, isLast |-> isLast, isOfType |-> isOfType, hasList |-> FALSE, list |-> <<>>], node, scope)
      canRequire == WebIsHtml(s, node, {N("select"), N("textarea")}) \/ (WebIsHtml(s, node, {N("input")}) /\ (IF WebIsHtml(s, node, {N("input")}) THEN WebInputType(s, node) \notin {N("hidden"), N("range"), N("color"), N("submit"), N("image"), N("reset"), N("button")} ELSE FALSE))
      isRequired == WebAttrAt(s, node, Null, N("required")) # 0
  IN CASE name = "root" -> slots.parent # Null /\ WebIs(s, slots.parent, "Document") /\ "borne" \notin DOMAIN slots
       [] name = "scope" -> node = scope
       [] name = "empty" -> \A child \in Range(WebChildren(s, node)) : ~WebIs(s, child, "Element") /\ (WebIs(s, child, "Text") => O(s, child).slots.data = <<>>)
       [] name = "first-child" -> CssBefore(s, node) = Null
       [] name = "last-child" -> WebElementFrom(s, slots.next) = Null
       [] name = "only-child" -> CssBefore(s, node) = Null /\ WebElementFrom(s, slots.next) = Null
       [] name = "first-of-type" -> Nth(FALSE, TRUE)
       [] name = "last-of-type" -> Nth(TRUE, TRUE)
       [] name = "only-of-type" -> Nth(FALSE, TRUE) /\ Nth(TRUE, TRUE)
       [] name = "any-link" -> WebIsLink(s, node) /\ WebLinkHref(s, node) # Absent
       [] name = "enabled" -> (WebIsHtml(s, node, WebCanDisable) \/ (WebIsListed(s, node) /\ ~WebIsHtml(s, node, {N("object"), N("output")}))) /\ ~WebIsActuallyDisabled(s, node)
       [] name = "disabled" -> WebIsActuallyDisabled(s, node)
       [] name = "defined" ->
            \/ slots.ns # WebHtmlNamespace \/ WebCustomState(s, node) = "custom"
            \/ WebCustomState(s, node) = "undefined" /\ ~WebIsCustomName(slots.local) /\ WebIsValue(s, node) = Absent
       [] name = "target" -> (WebIsActive(s, slots.doc) \/ "pointed" \in DOMAIN O(s, slots.doc).slots) /\ node = WebTarget(s, slots.doc)
       [] name = "required" -> canRequire /\ isRequired
       [] name = "optional" -> canRequire /\ ~isRequired
       [] name = "focus" -> WebMatchesFocus(s, node)
       [] name = "focus-visible" -> FocusIsShown(s, node)
       [] name = "focus-within" -> WebHoldsFocus(s, node)
       [] name = "hover" -> UserOf(s).over # Null /\ UserHovers(s, node)
       [] name = "active" -> UserOf(s).active # Null /\ UserPresses(s, node)
       [] name = "link" -> CssMatchesPseudo(s, "any-link", node, scope) /\ node # WebState(s).visiting
       [] name = "visited" -> node = WebState(s).visiting
       [] name \in {"host", "host()", "host-context()", "autofill"} -> FALSE
       [] name = "heading" -> WebIsHtml(s, node, {N("h1"), N("h2"), N("h3"), N("h4"), N("h5"), N("h6")})
       [] name = "checked" ->
            \/ WebIsHtml(s, node, {N("option")}) /\ WebFlag(s, node, "isSelected")
            \/ WebIsHtml(s, node, {N("input")}) /\ WebFlag(s, node, "isChecked") /\ WebInputType(s, node) \in {N("checkbox"), N("radio")}
       [] name \in {"valid", "invalid", "user-valid", "user-invalid", "in-range", "out-of-range", "read-write", "read-only", "placeholder-shown", "default", "indeterminate", "blank"} -> CssMatchesInput(s, name, node)
       [] name = "popover-open" -> WebIs(s, node, "HTMLElement") /\ WebIsShowing(s, node)
       [] name = "modal" -> (WebIs(s, node, "HTMLElement") /\ WebIsModal(s, node)) \/ WebSlotOr(s, node, "isFullscreen", FALSE)
       [] name = "open" -> WebIsHtml(s, node, {N("details"), N("dialog")}) /\ WebAttrAt(s, node, Null, N("open")) # 0
       [] name = "has-slotted" -> CssHasSlotted(s, node)
       [] name \in {"playing", "paused", "seeking", "buffering", "stalled", "muted", "volume-locked"} -> MediaIs(s, node) /\ MediaMatches(s, name, node)
       [] name = "animated-image" -> FilmMatches(s, node)
       [] name = "fullscreen" -> FullMatches(s, node)
       [] name = "active-view-transition" -> MorphOn(s, node) # Null
       [] name = "picture-in-picture" -> WebFlag(s, node, "isInPip")
       \* Nothing has a timeline that reads elements out (Selectors 4 §12).
       [] name \in {"current", "past", "future"} -> FALSE
       [] OTHER -> WebStopWhere("the selector :" \o name)

\* Finds elements (DOM §4.2.6 and §4.9).
CssScope(s, node) == IF WebIs(s, node, "Document") THEN WebDocumentElement(s, node) ELSE node
CssFirst(s, list, node, root, scope) ==
  IF node = Null THEN Null
  ELSE IF WebIs(s, node, "Element") /\ CssMatches(s, list, node, scope) THEN node ELSE CssFirst(s, list, WebFollowing(s, node, root), root, scope)
ParentNode_querySelector(s, this, a) ==
  LET list == CssParse(a[1].value) IN
  IF list = Absent THEN WebThrow(s, "SyntaxError") ELSE Ok(s, CssFirst(s, list, WebFollowing(s, this, this), this, CssScope(s, this)))
ParentNode_querySelectorAll(s, this, a) ==
  LET list == CssParse(a[1].value)
      scope == CssScope(s, this)
      nodes == SelectSeq(WebDescendants(s, this), LAMBDA node : WebIs(s, node, "Element") /\ CssMatches(s, list, node, scope))
  IN IF list = Absent THEN WebThrow(s, "SyntaxError") ELSE WebCollection(s, "NodeList", this, [kind |-> "static", nodes |-> nodes])
Element_matches(s, this, a) ==
  LET list == CssParse(a[1].value) IN IF list = Absent THEN WebThrow(s, "SyntaxError") ELSE Ok(s, Bool(CssMatches(s, list, this, this)))
Element_webkitMatchesSelector(s, this, a) == Element_matches(s, this, a)
Element_closest(s, this, a) ==
  LET list == CssParse(a[1].value) IN IF list = Absent THEN WebThrow(s, "SyntaxError") ELSE Ok(s, CssClosest(s, list, this, this))
CssClosest(s, list, node, scope) ==
  IF node = Null \/ ~WebIs(s, node, "Element") THEN Null
  ELSE IF CssMatches(s, list, node, scope) THEN node ELSE CssClosest(s, list, O(s, node).slots.parent, scope)
