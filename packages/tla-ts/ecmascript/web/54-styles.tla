\* Inline styles (CSSOM §6.6). An element's declaration block is what its style attribute parses to:
\* a sequence of [name, value, important], whose value is serialized. WebStyleList, which the build
\* writes from the grammars of the properties, has the values of one token that each accepts. A value
\* of more parts stops where only its whole grammar tells whether it is valid.
WebStyles == HtmlTable(WebStyleList, 1, Len(WebStyleList))
WebStyleGetters == HtmlTable(WebStyleGetterList, 1, Len(WebStyleGetterList))
WebStyleSetters == HtmlTable(WebStyleSetterList, 1, Len(WebStyleSetterList))
WebIsCustomStyle(name) == Len(name) > 2 /\ name[1] = 45 /\ name[2] = 45
WebStyleWide == {N("inherit"), N("initial"), N("unset"), N("revert"), N("revert-layer")}
WebLengthUnits ==
  {N("px"), N("em"), N("rem"), N("ex"), N("rex"), N("cap"), N("rcap"), N("ch"), N("rch"), N("ic"), N("ric"), N("lh"), N("rlh"),
   N("vw"), N("svw"), N("lvw"), N("dvw"), N("vh"), N("svh"), N("lvh"), N("dvh"), N("vi"), N("svi"), N("lvi"), N("dvi"), N("vb"), N("svb"),
   N("lvb"), N("dvb"), N("vmin"), N("svmin"), N("lvmin"), N("dvmin"), N("vmax"), N("svmax"), N("lvmax"), N("dvmax"), N("cm"), N("mm"),
   N("q"), N("in"), N("pt"), N("pc"), N("cqw"), N("cqh"), N("cqi"), N("cqb"), N("cqmin"), N("cqmax")}
WebStyleUnits == [length |-> WebLengthUnits, angle |-> {N("deg"), N("grad"), N("rad"), N("turn")}, time |-> {N("s"), N("ms")}]

\* A value's serialization, or Absent where it is invalid.
WebStyleNumber(token) ==
  LET dots == {i \in DOMAIN token.raw : token.raw[i] = 46}
  IN IF \E i \in dots : Len(token.raw) - i > 6 THEN WebStopWhere("a CSS number of more than six decimals")
     ELSE LET n == StrToNum(token.raw) IN NumToString(IF NumIsZero(n) THEN PosZero ELSE n)
WebStyleInRange(token, range) ==
  LET n == StrToNum(token.raw)
  IN (range.least = Absent \/ ~NumLess(n, NumFromInt(range.least))) /\ (range.most = Absent \/ ~NumLess(NumFromInt(range.most), n))
\* A color's text from its channels, whole numbers, and the text of its alpha (CSS Color 4 §15.2).
WebColorText(channels, alpha) ==
  LET Channel(i) == NumToString(NumFromInt(channels[i]))
      text == Channel(1) \o N(", ") \o Channel(2) \o N(", ") \o Channel(3)
  IN IF alpha = <<49>> THEN N("rgb(") \o text \o N(")") ELSE N("rgba(") \o text \o N(", ") \o alpha \o N(")")
\* An alpha of a byte as two decimals where they give the byte back, and else as three.
WebAlphaText(byte) ==
  LET two == (byte * 200 + 255) \div 510
      three == (byte * 2000 + 255) \div 510
      Decimal(n, size) == LET digits == NumToString(NumFromInt(n)) IN NumToString(StrToNum(N("0.") \o [i \in 1..(size - Len(digits)) |-> 48] \o digits))
  IN IF byte = 255 THEN <<49>> ELSE IF (two * 510 + 100) \div 200 = byte THEN Decimal(two, 2) ELSE Decimal(three, 3)
WebStyleHex(digits) ==
  LET HexPair(i) == IF Len(digits) < 6 THEN 17 * WebHexValue(<<digits[i]>>, 1, 0) ELSE WebHexValue(SubSeq(digits, 2 * i - 1, 2 * i), 1, 0)
  IN IF Len(digits) \notin {3, 4, 6, 8} \/ \E i \in DOMAIN digits : digits[i] \notin WebHexDigits THEN Absent
     ELSE WebColorText([i \in 1..3 |-> HexPair(i)], IF Len(digits) \in {4, 8} THEN WebAlphaText(HexPair(4)) ELSE <<49>>)
\* rgb() and rgba() with whole channels, whose separators are commas or a space and a solidus.
WebStyleRgb(args) ==
  LET parts == SelectSeq(args, LAMBDA token : token.t # "space")
      count == Cardinality({i \in DOMAIN parts : parts[i].t # "char"})
      isLegacy == CssIsChar(parts, 2, 44)
      Place(i) == IF isLegacy THEN 2 * i - 1 ELSE IF i = 4 THEN 5 ELSE i
      last == Place(IF Len(parts) = Place(3) THEN 3 ELSE 4)
      isWell == /\ Len(parts) = last
                /\ \A i \in 1..count : parts[Place(i)].t = "number"
                /\ IF isLegacy THEN \A i \in 1..(count - 1) : CssIsChar(parts, 2 * i, 44) ELSE count = 3 \/ CssIsChar(parts, 4, 47)
      alpha == IF count < 4 THEN OneNum ELSE StrToNum(parts[Place(4)].raw)
      clamped == IF NumLess(alpha, PosZero) THEN PosZero ELSE IF NumLess(OneNum, alpha) THEN OneNum ELSE alpha
      Whole(i) == LET n == parts[Place(i)].value IN IF n < 0 THEN 0 ELSE IF n > 255 THEN 255 ELSE n
  IN IF \E i \in DOMAIN parts : parts[i].t \notin {"number", "char"} THEN WebStopWhere("a CSS color function with other than numbers")
     ELSE IF count \notin {3, 4} \/ ~isWell THEN Absent
     ELSE IF \E i \in 1..3 : parts[Place(i)].value = Absent THEN WebStopWhere("a CSS color with fractional channels")
     ELSE WebColorText([i \in 1..3 |-> Whole(i)], NumToString(clamped))
WebStyleToken(name, token) ==
  LET style == WebStyles[name]
      Takes(type) == type \in DOMAIN style.types
      Accepts(type) == Takes(type) /\ WebStyleInRange(token, style.types[type])
      Unknown == IF style.isOpen THEN WebStopWhere("the value of a CSS property that takes names or other data") ELSE Absent
      word == WebLower(token.v)
      dimension == {type \in DOMAIN WebStyleUnits : Takes(type) /\ word \in WebStyleUnits[type]}
  IN CASE token.t = "ident" ->
            IF word \in WebStyleWide \/ word \in style.words \/ (Takes("color") /\ word \in WebColorWords) THEN word ELSE Unknown
       [] token.t = "number" ->
            CASE Accepts("number") \/ (Accepts("integer") /\ token.value # Absent) -> WebStyleNumber(token)
              [] Takes("length") /\ NumIsZero(StrToNum(token.raw)) -> N("0px")
              [] OTHER -> Unknown
       [] token.t = "percentage" -> IF Accepts("percentage") THEN Append(WebStyleNumber(token), 37) ELSE Unknown
       [] token.t = "dimension" ->
            IF \E type \in dimension : Accepts(type) THEN WebStyleNumber(token) \o word ELSE Unknown
       [] token.t \in {"hash", "digits"} -> IF Takes("color") THEN WebStyleHex(token.v) ELSE Unknown
       [] token.t = "function" /\ Takes("color") /\ word \in {N("rgb"), N("rgba")} -> WebStyleRgb(token.args)
       [] token.t \in {"function", "block"} -> WebStopWhere("a CSS value with a function or a block")
       [] OTHER -> Unknown
\* The longhand declarations that a value gives a property, each [name, value], or Absent.
WebStyleValue(name, tokens) ==
  LET style == WebStyles[name]
      words == SelectSeq(tokens, LAMBDA token : token.t # "space")
      sides == Len(style.longhands)
      one == IF Len(words) = 1 THEN WebStyleToken(name, words[1]) ELSE Absent
      isWide == Len(words) = 1 /\ words[1].t = "ident" /\ WebLower(words[1].v) \in WebStyleWide
      SideToken(i) == words[CASE i <= Len(words) -> i [] i = 4 /\ Len(words) > 1 -> 2 [] OTHER -> 1]
      box == [i \in 1..sides |-> [name |-> style.longhands[i], value |-> WebStyleToken(style.longhands[i], SideToken(i))]]
  IN CASE words = <<>> -> Absent
       [] sides > 0 /\ isWide -> [i \in 1..sides |-> [name |-> style.longhands[i], value |-> WebLower(words[1].v)]]
       [] style.isBox /\ Len(words) <= sides ->
            IF \E i \in 1..sides : box[i].value = Absent \/ (Len(words) > 1 /\ box[i].value \in WebStyleWide) THEN Absent ELSE box
       [] sides > 0 -> WebStopWhere("a CSS shorthand of different properties")
       [] Len(words) = 1 -> IF one = Absent THEN Absent ELSE <<[name |-> name, value |-> one]>>
       [] OTHER -> WebStopWhere("a CSS value of several parts")
WebStyleName(name) == LET lower == WebLower(name) IN
  IF WebIsCustomStyle(name) THEN name ELSE IF lower \in DOMAIN WebStyles /\ WebStyles[lower].alias # <<>> THEN WebStyles[lower].alias ELSE lower
WebStyleParsed(name, units) ==
  IF WebIsCustomStyle(name) THEN <<[name |-> name, value |-> WebStrip(units)]>> ELSE WebStyleValue(name, CssTokens(CssPrepared(units), 1, 0, <<>>).v)

\* Parses a declaration block.
WebStyleEnd(in, i) == IF i > Len(in) \/ in[i] = 59 THEN i ELSE WebStyleEnd(in, CssToken(in, i).i)
WebStyleBlock(units) == WebStyleParse(CssPrepared(units), 1, <<>>)
WebStyleParse(in, i, acc) ==
  IF i > Len(in) THEN acc ELSE
  LET end == WebStyleEnd(in, i) IN WebStyleParse(in, end + 1, WebStyleRead(CssTokens(SubSeq(in, i, end - 1), 1, 0, <<>>).v, SubSeq(in, i, end - 1), acc))
WebStyleRead(tokens, text, acc) ==
  LET first == CssPast(tokens, 1)
      colon == CssPast(tokens, first + 1)
      rest == CssTrim(SubSeq(tokens, colon + 1, Len(tokens)))
      last == Len(rest)
      bang == IF last > 1 /\ rest[last - 1].t = "space" THEN last - 2 ELSE last - 1
      isImportant == bang >= 1 /\ CssIsWord(rest, last, N("important")) /\ CssIsChar(rest, bang, 33)
      value == IF isImportant THEN SubSeq(rest, 1, bang - 1) ELSE rest
      name == WebStyleName(tokens[first].v)
      at == CHOOSE i \in DOMAIN text : text[i] = 58 /\ \A j \in 1..(i - 1) : text[j] # 58
      found == IF ~WebIsCustomStyle(name) THEN WebStyleValue(name, value)
               ELSE IF isImportant THEN WebStopWhere("an important custom property")
               ELSE <<[name |-> name, value |-> WebStrip(SubSeq(text, at + 1, Len(text)))]>>
  IN IF ~CssIsType(tokens, first, "ident") \/ ~CssIsChar(tokens, colon, 58) \/ (name \notin DOMAIN WebStyles /\ ~WebIsCustomStyle(name)) THEN acc
     ELSE IF found = Absent THEN acc ELSE WebStyleAddEach(acc, found, isImportant)
WebStyleAddEach(block, found, isImportant) ==
  IF found = <<>> THEN block ELSE
  LET name == Head(found).name
      isKept == ~isImportant /\ \E i \in DOMAIN block : block[i].name = name /\ block[i].important
      others == SelectSeq(block, LAMBDA one : one.name # name)
  IN WebStyleAddEach(IF isKept THEN block ELSE Append(others, [name |-> name, value |-> Head(found).value, important |-> isImportant]), Tail(found), isImportant)

\* Serializes a declaration block.
WebStyleFind(block, name) ==
  LET found == {i \in DOMAIN block : block[i].name = name} IN IF found = {} THEN Absent ELSE block[CHOOSE i \in found : TRUE]
WebStyleJoined(values) ==
  LET n == Len(values)
      least == CASE \A i \in 2..n : values[i] = values[1] -> 1
                 [] n = 4 /\ values[1] = values[3] /\ values[2] = values[4] -> 2
                 [] n = 4 /\ values[2] = values[4] -> 3
                 [] OTHER -> n
  IN ConcatMap([i \in 1..least |-> i], LAMBDA i : IF i = 1 THEN values[1] ELSE <<32>> \o values[i])
\* A shorthand's value from its longhands, which is empty where it has none.
WebStyleShort(block, name) ==
  LET style == WebStyles[name]
      parts == [i \in DOMAIN style.longhands |-> WebStyleFind(block, style.longhands[i])]
      wide == {i \in DOMAIN parts : parts[i].value \in WebStyleWide}
  IN CASE \E i \in DOMAIN parts : parts[i] = Absent -> <<>>
       [] \E i \in DOMAIN parts : parts[i].important # parts[1].important -> <<>>
       [] wide # {} -> IF \A i \in DOMAIN parts : parts[i].value = parts[1].value THEN parts[1].value ELSE <<>>
       [] style.isBox -> WebStyleJoined([i \in DOMAIN parts |-> parts[i].value])
       [] OTHER -> WebStopWhere("the value of a CSS shorthand of different properties")
WebStyleText(block) == WebStyleTextFrom(block, 1, {}, <<>>)
WebStyleTextFrom(block, i, done, acc) ==
  IF i > Len(block) THEN acc ELSE
  LET one == block[i]
      shorthands == IF WebIsCustomStyle(one.name) THEN <<>> ELSE WebStyles[one.name].shorthands
      fitting == SelectSeq(shorthands, LAMBDA name : Range(WebStyles[name].longhands) \cap done = {} /\ ~WebStyleIsMixed(block, name) /\ WebStyleShort(block, name) # <<>>)
      isShort == fitting # <<>>
      name == IF isShort THEN fitting[1] ELSE one.name
      value == IF isShort THEN WebStyleShort(block, name) ELSE one.value
      text == name \o N(": ") \o value \o (IF one.important THEN N(" !important;") ELSE N(";"))
  IN IF one.name \in done THEN WebStyleTextFrom(block, i + 1, done, acc)
     ELSE WebStyleTextFrom(block, i + 1, done \cup (IF isShort THEN Range(WebStyles[name].longhands) ELSE {one.name}), IF acc = <<>> THEN text ELSE Append(acc, 32) \o text)
\* Whether a property between a shorthand's longhands sets one of them by another mapping.
WebStyleIsMixed(block, name) ==
  LET longhands == Range(WebStyles[name].longhands)
      places == {i \in DOMAIN block : block[i].name \in longhands}
      MapsUnlike(other, longhand) == /\ WebStyles[other].group # <<>> /\ WebStyles[other].group = WebStyles[longhand].group
                                  /\ WebStyles[other].isLogical # WebStyles[longhand].isLogical
  IN \E i \in DOMAIN block : /\ block[i].name \notin longhands /\ ~WebIsCustomStyle(block[i].name)
                             /\ (\E j \in places : j < i) /\ (\E j \in places : j > i)
                             /\ \E longhand \in longhands : MapsUnlike(block[i].name, longhand)

ElementCSSInlineStyle_get_style(s, this) == WebSame(s, this, "style", "CSSStyleProperties", [element |-> this])
WebStyleOf(s, this) ==
  LET text == WebAttrOrAbsent(s, O(s, this).slots.element, N("style")) IN IF text = Absent THEN <<>> ELSE WebStyleBlock(text)
WebStyleUpdate(s, this, block) == Ok(WebPutAttr(s, O(s, this).slots.element, Null, Null, N("style"), WebStyleText(block)), Undefined)
WebStyleValueOf(s, this, name) ==
  LET block == WebStyleOf(s, this)
      one == WebStyleFind(block, name)
  IN IF name \in DOMAIN WebStyles /\ WebStyles[name].longhands # <<>> THEN WebStyleShort(block, name) ELSE IF one = Absent THEN <<>> ELSE one.value
WebStyleGet(s, this, name) == Ok(s, Str(WebStyleValueOf(s, this, WebStyleName(name))))
WebStyleSet(s, this, name, v) == CSSStyleDeclaration_setProperty(s, this, <<Str(name), v, EmptyStr>>)
\* Sets a declaration, which keeps its place where no later one of its logical group maps differently.
WebStylePut(block, name, value, isImportant) ==
  LET found == {i \in DOMAIN block : block[i].name = name}
      at == CHOOSE i \in found : TRUE
      next == [name |-> name, value |-> value, important |-> isImportant]
      isMoved == ~WebIsCustomStyle(name) /\ WebStyles[name].group # <<>> /\ \E i \in (at + 1)..Len(block) :
                   /\ ~WebIsCustomStyle(block[i].name) /\ WebStyles[block[i].name].group = WebStyles[name].group
                   /\ WebStyles[block[i].name].isLogical # WebStyles[name].isLogical
  IN IF found = {} THEN Append(block, next) ELSE IF ~isMoved THEN [block EXCEPT ![at] = next]
     ELSE Append(SelectSeq(block, LAMBDA one : one.name # name), next)
WebStylePutEach(block, found, isImportant) ==
  IF found = <<>> THEN block ELSE WebStylePutEach(WebStylePut(block, Head(found).name, Head(found).value, isImportant), Tail(found), isImportant)

CSSStyleDeclaration_get_cssText(s, this) == Ok(s, Str(WebStyleText(WebStyleOf(s, this))))
CSSStyleDeclaration_set_cssText(s, this, v) == WebStyleUpdate(s, this, WebStyleBlock(v.value))
CSSStyleDeclaration_count(s, this) == Len(WebStyleOf(s, this))
CSSStyleDeclaration_at(s, this, i) == Ok(s, Str(WebStyleOf(s, this)[i + 1].name))
CSSStyleDeclaration_get_length(s, this) == Ok(s, IntV(CSSStyleDeclaration_count(s, this)))
CSSStyleDeclaration_item(s, this, a) == LET r == WebItemOr(s, this, a[1]) IN IF Val(r) = Null THEN Ok(s, EmptyStr) ELSE r
CSSStyleDeclaration_get_parentRule(s, this) == Ok(s, Null)
CSSStyleDeclaration_getPropertyValue(s, this, a) == WebStyleGet(s, this, a[1].value)
CSSStyleDeclaration_getPropertyPriority(s, this, a) ==
  LET name == WebStyleName(a[1].value)
      names == IF name \in DOMAIN WebStyles /\ WebStyles[name].longhands # <<>> THEN WebStyles[name].longhands ELSE <<name>>
      block == WebStyleOf(s, this)
      HasBang(one) == one # Absent /\ one.important
  IN Ok(s, IF \A i \in DOMAIN names : HasBang(WebStyleFind(block, names[i])) THEN SV("important") ELSE EmptyStr)
CSSStyleDeclaration_setProperty(s, this, a) ==
  LET name == WebStyleName(a[1].value)
      isImportant == WebLower(a[3].value) = N("important")
      found == WebStyleParsed(name, a[2].value)
      block == WebStyleOf(s, this)
      next == WebStylePutEach(block, found, isImportant)
  IN CASE name \notin DOMAIN WebStyles /\ ~WebIsCustomStyle(name) -> Ok(s, Undefined)
       [] a[2].value = <<>> -> LET r == CSSStyleDeclaration_removeProperty(s, this, a) IN Ok(r.s, Undefined)
       [] a[3].value # <<>> /\ ~isImportant -> Ok(s, Undefined)
       [] found = Absent -> Ok(s, Undefined)
       [] next = block -> Ok(s, Undefined)
       [] OTHER -> WebStyleUpdate(s, this, next)
CSSStyleDeclaration_removeProperty(s, this, a) ==
  LET name == WebStyleName(a[1].value)
      names == IF name \in DOMAIN WebStyles THEN {name} \cup Range(WebStyles[name].longhands) ELSE {name}
      block == WebStyleOf(s, this)
      kept == SelectSeq(block, LAMBDA one : one.name \notin names)
      value == Str(WebStyleValueOf(s, this, name))
  IN IF Len(kept) = Len(block) THEN Ok(s, value) ELSE Ok(WebStyleUpdate(s, this, kept).s, value)
CSSStyleProperties_get_cssFloat(s, this) == WebStyleGet(s, this, N("float"))
CSSStyleProperties_set_cssFloat(s, this, v) == WebStyleSet(s, this, N("float"), v)
