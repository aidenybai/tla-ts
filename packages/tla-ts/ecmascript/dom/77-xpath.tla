\* XPath 1.0 (https://www.w3.org/TR/1999/REC-xpath-19991116/) as DOM Level 3 XPath and HTML §2.1.10 use it. An item of a node-set is
\* <<node, i>>, where i is 0 for the node itself, the place of one of its attributes, or below 0 for one of its namespace nodes. A
\* node-set is a list of items in document order. A value is [t, v] with t one of "set", "num", "str" and "bool".
XpIsNameUnit(c) == c # 58 /\ (WebIsIn(c, WebNameStarts) \/ WebIsIn(c, WebNameRest) \/ c \in 55296..57343)
XpNameEnd(units, i) == IF i > Len(units) THEN i ELSE IF XpIsNameUnit(units[i]) THEN XpNameEnd(units, i + 1) ELSE i
XpDigitsEnd(units, i) == IF i > Len(units) THEN i ELSE IF units[i] \in 48..57 THEN XpDigitsEnd(units, i + 1) ELSE i
XpUnitAt(units, i) == IF i <= Len(units) THEN units[i] ELSE 0
\* The end of the Number that starts at i, or i.
XpNumberEnd(units, i) ==
  LET whole == XpDigitsEnd(units, i)
      after == IF XpUnitAt(units, whole) = 46 THEN XpDigitsEnd(units, whole + 1) ELSE whole
  IN IF whole = i /\ after = i + 1 THEN i ELSE after

\* The tokens (§3.7), each [k, v, p] with a kind, a text and the prefix of a name or Absent, or Absent where a character starts none.
XpToken(kind, units, prefix) == [k |-> kind, v |-> units, p |-> prefix]
XpBefore == {"@", "::", "(", "[", ",", "/", "//", "|", "+", "-", "=", "!=", "<", "<=", ">", ">=", "and", "or", "mod", "div", "*"}
XpSigns(first, second) ==
  CASE first = 47 -> IF second = 47 THEN "//" ELSE "/"
    [] first = 124 -> "|"
    [] first = 43 -> "+"
    [] first = 45 -> "-"
    [] first = 61 -> "="
    [] first = 33 /\ second = 61 -> "!="
    [] first = 60 -> IF second = 61 THEN "<=" ELSE "<"
    [] first = 62 -> IF second = 61 THEN ">=" ELSE ">"
    [] first = 40 -> "("
    [] first = 41 -> ")"
    [] first = 91 -> "["
    [] first = 93 -> "]"
    [] first = 44 -> ","
    [] first = 64 -> "@"
    [] first = 46 -> IF second = 46 THEN ".." ELSE "."
    [] first = 58 /\ second = 58 -> "::"
    [] OTHER -> "none"
XpOperatorNames(name) ==
  CASE name = N("and") -> "and" [] name = N("or") -> "or" [] name = N("mod") -> "mod" [] name = N("div") -> "div" [] OTHER -> "none"
XpTokens(units, at, acc) ==
  LET i == WebSkip(units, at, XmlSpace)
      first == XpUnitAt(units, i)
      second == XpUnitAt(units, i + 1)
      isAfterOperand == IF acc = <<>> THEN FALSE ELSE acc[Len(acc)].k \notin XpBefore
      number == XpNumberEnd(units, i)
      quote == WebFirstOf(units, {first}, i + 1)
      isVariable == first = 36
      start == IF isVariable THEN i + 1 ELSE i
      isName == XpIsNameUnit(XpUnitAt(units, start)) /\ ~WebIsIn(XpUnitAt(units, start), WebNameRest)
      end == XpNameEnd(units, start)
      name == SubSeq(units, start, end - 1)
      isPrefix == XpUnitAt(units, end) = 58 /\ XpUnitAt(units, end + 1) # 58
      isAll == isPrefix /\ XpUnitAt(units, end + 1) = 42
      last == IF isAll THEN end + 2 ELSE IF isPrefix THEN XpNameEnd(units, end + 1) ELSE end
      local == IF isPrefix THEN SubSeq(units, end + 1, last - 1) ELSE name
      prefix == IF isPrefix THEN name ELSE Absent
      next == WebSkip(units, last, XmlSpace)
      follower == XpSigns(XpUnitAt(units, next), XpUnitAt(units, next + 1))
      isBadName == isPrefix /\ ~isAll /\ (local = <<>> \/ (IF local = <<>> THEN TRUE ELSE WebIsIn(local[1], WebNameRest)))
      sign == XpSigns(first, second)
      Go(token, to) == XpTokens(units, to, Append(acc, token))
  IN CASE i > Len(units) -> acc
       [] number > i -> Go(XpToken("num", SubSeq(units, i, number - 1), Absent), number)
       [] first \in {34, 39} -> IF quote > Len(units) THEN Absent ELSE Go(XpToken("str", SubSeq(units, i + 1, quote - 1), Absent), quote + 1)
       [] first = 42 -> Go(IF isAfterOperand THEN XpToken("*", <<>>, Absent) ELSE XpToken("name", Absent, Absent), i + 1)
       [] isName /\ isAfterOperand /\ ~isVariable -> IF XpOperatorNames(name) = "none" THEN Absent ELSE Go(XpToken(XpOperatorNames(name), <<>>, Absent), end)
       [] isName -> IF isBadName \/ (isVariable /\ isAll) THEN Absent
                    ELSE Go(XpToken(CASE isVariable -> "var" [] isAll -> "name" [] follower = "(" -> "call" [] follower = "::" -> "axis" [] OTHER -> "name", IF isAll THEN Absent ELSE local, prefix), last)
       [] sign # "none" -> Go(XpToken(sign, <<>>, Absent), i + (IF sign \in {"//", "!=", "<=", ">=", "..", "::"} THEN 2 ELSE 1))
       [] OTHER -> Absent

\* The parser (§2 and §3). A result is [i, e]: the place after an expression, and the expression, or Absent where there's none.
XpNone == [i |-> 0, e |-> Absent]
XpAt(tokens, i) == IF i <= Len(tokens) THEN tokens[i].k ELSE "end"
XpLevels == <<{"or"}, {"and"}, {"=", "!="}, {"<", "<=", ">", ">="}, {"+", "-"}, {"*", "div", "mod"}>>
XpBinary(tokens, i, level) == IF level > 6 THEN XpUnary(tokens, i) ELSE XpBinaryRest(tokens, XpBinary(tokens, i, level + 1), level)
XpBinaryRest(tokens, left, level) ==
  LET right == XpBinary(tokens, left.i + 1, level + 1) IN
  IF left.e = Absent THEN left ELSE IF XpAt(tokens, left.i) \notin XpLevels[level] THEN left ELSE IF right.e = Absent THEN right
  ELSE XpBinaryRest(tokens, [i |-> right.i, e |-> [k |-> "binary", op |-> tokens[left.i].k, l |-> left.e, r |-> right.e]], level)
XpUnary(tokens, i) ==
  LET inner == XpUnary(tokens, i + 1) IN
  IF XpAt(tokens, i) # "-" THEN XpUnionRest(tokens, XpPath(tokens, i)) ELSE IF inner.e = Absent THEN inner ELSE [i |-> inner.i, e |-> [k |-> "neg", e |-> inner.e]]
XpUnionRest(tokens, left) ==
  LET right == XpPath(tokens, left.i + 1) IN
  IF left.e = Absent THEN left ELSE IF XpAt(tokens, left.i) # "|" THEN left ELSE IF right.e = Absent THEN right
  ELSE XpUnionRest(tokens, [i |-> right.i, e |-> [k |-> "union", l |-> left.e, r |-> right.e]])
XpAnyNode == [k |-> "node"]
XpInside == [axis |-> "descendant-or-self", test |-> XpAnyNode, preds |-> <<>>]
XpStepStarts == {".", "..", "@", "axis", "name"}
XpIsType(token) == token.k = "call" /\ token.p = Absent /\ token.v \in {N("comment"), N("text"), N("processing-instruction"), N("node")}
XpPath(tokens, i) ==
  LET kind == XpAt(tokens, i)
      isStep == kind \in XpStepStarts \/ (IF kind = "call" THEN XpIsType(tokens[i]) ELSE FALSE)
      primary == XpPrimary(tokens, i)
      preds == XpPredicates(tokens, primary.i, <<>>)
      base == IF preds.e = <<>> THEN primary.e ELSE [k |-> "filter", e |-> primary.e, preds |-> preds.e]
      next == XpAt(tokens, i + 1)
      isRootOnly == ~(next \in XpStepStarts \/ (IF next = "call" THEN XpIsType(tokens[i + 1]) ELSE FALSE))
      From(start, steps) == IF steps.e = Absent THEN XpNone ELSE [i |-> steps.i, e |-> [k |-> "path", from |-> start, steps |-> steps.e]]
      here == [k |-> "here"]
      root == [k |-> "root"]
  IN CASE isStep -> From(here, XpSteps(tokens, i, <<>>))
       [] kind = "/" -> IF isRootOnly THEN [i |-> i + 1, e |-> [k |-> "path", from |-> root, steps |-> <<>>]] ELSE From(root, XpSteps(tokens, i + 1, <<>>))
       [] kind = "//" -> From(root, XpSteps(tokens, i + 1, <<XpInside>>))
       [] primary.e = Absent -> XpNone
       [] preds.e = Absent -> XpNone
       [] XpAt(tokens, preds.i) = "/" -> From(base, XpSteps(tokens, preds.i + 1, <<>>))
       [] XpAt(tokens, preds.i) = "//" -> From(base, XpSteps(tokens, preds.i + 1, <<XpInside>>))
       [] OTHER -> [i |-> preds.i, e |-> base]
XpPrimary(tokens, i) ==
  LET token == tokens[i]
      inner == XpBinary(tokens, i + 1, 1)
      args == IF XpAt(tokens, i + 2) = ")" THEN [i |-> i + 3, e |-> <<>>] ELSE XpArguments(tokens, i + 2, <<>>)
  IN CASE XpAt(tokens, i) = "str" -> [i |-> i + 1, e |-> [k |-> "str", v |-> token.v]]
       [] XpAt(tokens, i) = "num" -> [i |-> i + 1, e |-> [k |-> "num", v |-> StrToNum(token.v)]]
       [] XpAt(tokens, i) = "var" -> [i |-> i + 1, e |-> [k |-> "var", p |-> token.p, v |-> token.v]]
       [] XpAt(tokens, i) = "(" -> IF inner.e = Absent THEN XpNone ELSE IF XpAt(tokens, inner.i) # ")" THEN XpNone ELSE [i |-> inner.i + 1, e |-> inner.e]
       [] XpAt(tokens, i) = "call" -> IF args.e = Absent THEN XpNone ELSE [i |-> args.i, e |-> [k |-> "call", p |-> token.p, v |-> token.v, args |-> args.e]]
       [] OTHER -> XpNone
XpArguments(tokens, i, acc) ==
  LET arg == XpBinary(tokens, i, 1) IN
  IF arg.e = Absent THEN XpNone ELSE IF XpAt(tokens, arg.i) = "," THEN XpArguments(tokens, arg.i + 1, Append(acc, arg.e))
  ELSE IF XpAt(tokens, arg.i) = ")" THEN [i |-> arg.i + 1, e |-> Append(acc, arg.e)] ELSE XpNone
XpPredicates(tokens, i, acc) ==
  LET pred == XpBinary(tokens, i + 1, 1) IN
  IF XpAt(tokens, i) # "[" THEN [i |-> i, e |-> acc] ELSE IF pred.e = Absent THEN XpNone
  ELSE IF XpAt(tokens, pred.i) # "]" THEN XpNone ELSE XpPredicates(tokens, pred.i + 1, Append(acc, pred.e))
XpSteps(tokens, i, acc) ==
  LET step == XpStepAt(tokens, i) IN
  IF step.e = Absent THEN XpNone ELSE IF XpAt(tokens, step.i) = "/" THEN XpSteps(tokens, step.i + 1, Append(acc, step.e))
  ELSE IF XpAt(tokens, step.i) = "//" THEN XpSteps(tokens, step.i + 1, Append(Append(acc, step.e), XpInside)) ELSE [i |-> step.i, e |-> Append(acc, step.e)]
XpAxes == <<"ancestor", "ancestor-or-self", "attribute", "child", "descendant", "descendant-or-self", "following", "following-sibling", "namespace",
            "parent", "preceding", "preceding-sibling", "self">>
XpAxisNames == <<N("ancestor"), N("ancestor-or-self"), N("attribute"), N("child"), N("descendant"), N("descendant-or-self"), N("following"),
                 N("following-sibling"), N("namespace"), N("parent"), N("preceding"), N("preceding-sibling"), N("self")>>
XpStepAt(tokens, i) ==
  LET kind == XpAt(tokens, i)
      named == {a \in DOMAIN XpAxisNames : XpAxisNames[a] = tokens[i].v}
      axis == CASE kind = "@" -> "attribute" [] kind # "axis" -> "child" [] named = {} -> "none" [] OTHER -> XpAxes[CHOOSE a \in named : TRUE]
      at == IF kind = "@" THEN i + 1 ELSE IF kind = "axis" THEN i + 2 ELSE i
      token == tokens[at]
      isType == IF XpAt(tokens, at) = "call" THEN XpIsType(token) ELSE FALSE
      hasTarget == XpAt(tokens, at + 2) = "str" /\ token.v = N("processing-instruction")
      close == IF hasTarget THEN at + 3 ELSE at + 2
      test == CASE ~isType -> [k |-> "name", p |-> token.p, v |-> token.v]
                [] token.v = N("processing-instruction") -> [k |-> "pi", v |-> IF hasTarget THEN tokens[at + 2].v ELSE Absent]
                [] token.v = N("comment") -> [k |-> "comment"]
                [] token.v = N("text") -> [k |-> "text"]
                [] OTHER -> XpAnyNode
      preds == XpPredicates(tokens, IF isType THEN close + 1 ELSE at + 1, <<>>)
  IN CASE kind = "." -> [i |-> i + 1, e |-> [axis |-> "self", test |-> XpAnyNode, preds |-> <<>>]]
       [] kind = ".." -> [i |-> i + 1, e |-> [axis |-> "parent", test |-> XpAnyNode, preds |-> <<>>]]
       [] axis = "none" \/ ~(isType \/ XpAt(tokens, at) = "name") -> XpNone
       [] isType /\ XpAt(tokens, close) # ")" -> XpNone
       [] preds.e = Absent -> XpNone
       [] OTHER -> [i |-> preds.i, e |-> [axis |-> axis, test |-> test, preds |-> preds.e]]

\* The functions (§4) as [id, gives, min, max, takes], where takes is "set" for those that only take a node-set.
XpNameFunction(id) == [id |-> id, gives |-> "str", min |-> 0, max |-> 1, takes |-> "set"]
XpFunction(name) ==
  CASE name = N("last") -> [id |-> "last", gives |-> "num", min |-> 0, max |-> 0, takes |-> "any"]
    [] name = N("position") -> [id |-> "position", gives |-> "num", min |-> 0, max |-> 0, takes |-> "any"]
    [] name = N("count") -> [id |-> "count", gives |-> "num", min |-> 1, max |-> 1, takes |-> "set"]
    [] name = N("id") -> [id |-> "id", gives |-> "set", min |-> 1, max |-> 1, takes |-> "any"]
    [] name = N("local-name") -> XpNameFunction("local-name")
    [] name = N("namespace-uri") -> XpNameFunction("namespace-uri")
    [] name = N("name") -> XpNameFunction("name")
    [] name = N("string") -> [id |-> "string", gives |-> "str", min |-> 0, max |-> 1, takes |-> "any"]
    [] name = N("concat") -> [id |-> "concat", gives |-> "str", min |-> 2, max |-> 1000000, takes |-> "any"]
    [] name = N("starts-with") -> [id |-> "starts-with", gives |-> "bool", min |-> 2, max |-> 2, takes |-> "any"]
    [] name = N("contains") -> [id |-> "contains", gives |-> "bool", min |-> 2, max |-> 2, takes |-> "any"]
    [] name = N("substring-before") -> [id |-> "substring-before", gives |-> "str", min |-> 2, max |-> 2, takes |-> "any"]
    [] name = N("substring-after") -> [id |-> "substring-after", gives |-> "str", min |-> 2, max |-> 2, takes |-> "any"]
    [] name = N("substring") -> [id |-> "substring", gives |-> "str", min |-> 2, max |-> 3, takes |-> "any"]
    [] name = N("string-length") -> [id |-> "string-length", gives |-> "num", min |-> 0, max |-> 1, takes |-> "any"]
    [] name = N("normalize-space") -> [id |-> "normalize-space", gives |-> "str", min |-> 0, max |-> 1, takes |-> "any"]
    [] name = N("translate") -> [id |-> "translate", gives |-> "str", min |-> 3, max |-> 3, takes |-> "any"]
    [] name = N("boolean") -> [id |-> "boolean", gives |-> "bool", min |-> 1, max |-> 1, takes |-> "any"]
    [] name = N("not") -> [id |-> "not", gives |-> "bool", min |-> 1, max |-> 1, takes |-> "any"]
    [] name = N("true") -> [id |-> "true", gives |-> "bool", min |-> 0, max |-> 0, takes |-> "any"]
    [] name = N("false") -> [id |-> "false", gives |-> "bool", min |-> 0, max |-> 0, takes |-> "any"]
    [] name = N("lang") -> [id |-> "lang", gives |-> "bool", min |-> 1, max |-> 1, takes |-> "any"]
    [] name = N("number") -> [id |-> "number", gives |-> "num", min |-> 0, max |-> 1, takes |-> "any"]
    [] name = N("sum") -> [id |-> "sum", gives |-> "num", min |-> 1, max |-> 1, takes |-> "set"]
    [] name = N("floor") -> [id |-> "floor", gives |-> "num", min |-> 1, max |-> 1, takes |-> "any"]
    [] name = N("ceiling") -> [id |-> "ceiling", gives |-> "num", min |-> 1, max |-> 1, takes |-> "any"]
    [] name = N("round") -> [id |-> "round", gives |-> "num", min |-> 1, max |-> 1, takes |-> "any"]
    [] OTHER -> [id |-> "none", gives |-> "bad", min |-> 0, max |-> 0, takes |-> "any"]
\* The type of an expression's value, or "bad" where it isn't legal.
XpAreGood(list) == \A i \in DOMAIN list : XpType(list[i]) # "bad"
XpType(e) ==
  CASE e.k \in {"str", "num"} -> e.k
    [] e.k \in {"here", "root"} -> "set"
    [] e.k = "var" -> "bad"
    [] e.k = "neg" -> IF XpType(e.e) = "bad" THEN "bad" ELSE "num"
    [] e.k = "union" -> IF XpType(e.l) = "set" /\ XpType(e.r) = "set" THEN "set" ELSE "bad"
    [] e.k = "binary" -> IF XpType(e.l) = "bad" \/ XpType(e.r) = "bad" THEN "bad" ELSE IF e.op \in {"+", "-", "*", "div", "mod"} THEN "num" ELSE "bool"
    [] e.k = "filter" -> IF XpType(e.e) = "set" /\ XpAreGood(e.preds) THEN "set" ELSE "bad"
    [] e.k = "path" -> IF XpType(e.from) = "set" /\ \A i \in DOMAIN e.steps : XpAreGood(e.steps[i].preds) THEN "set" ELSE "bad"
    [] OTHER -> LET known == XpFunction(e.v) IN
                IF e.p # Absent \/ Len(e.args) < known.min \/ Len(e.args) > known.max \/ ~XpAreGood(e.args) THEN "bad"
                ELSE IF known.takes = "set" /\ \E i \in DOMAIN e.args : XpType(e.args[i]) # "set" THEN "bad" ELSE known.gives
\* Whether an expression asks for the context's position or size.
XpAsks(e) ==
  CASE e.k = "call" -> e.v \in {N("last"), N("position")} \/ \E i \in DOMAIN e.args : XpAsks(e.args[i])
    [] e.k \in {"binary", "union"} -> XpAsks(e.l) \/ XpAsks(e.r)
    [] e.k \in {"neg", "filter"} -> XpAsks(e.e)
    [] e.k = "path" -> XpAsks(e.from)
    [] OTHER -> FALSE

\* The data model (§5). XpScopes gives an element's namespaces, each <<prefix, namespace>>.
XpIsAttr(s, item) == item[2] > 0 \/ (item[2] = 0 /\ WebIs(s, item[1], "Attr"))
XpScopes(s, element, acc) ==
  LET slots == O(s, element).slots
      own == [i \in DOMAIN slots.attrs |->
                LET attr == slots.attrs[i] IN
                IF attr.ns # WebXmlnsNamespace THEN <<>> ELSE <<<<IF attr.prefix = Null THEN <<>> ELSE attr.local, attr.value>>>>]
      implied == IF slots.ns = Null THEN <<>> ELSE <<<<IF slots.prefix = Null THEN <<>> ELSE slots.prefix.value, slots.ns.value>>>>
      Add(list, one) == IF \E i \in DOMAIN list : list[i][1] = one[1] THEN list ELSE Append(list, one)
      all == WebFold(Add, acc, FoldLeftSeq(own) \o implied)
  IN IF ~WebIs(s, slots.parent, "Element") THEN SelectSeq(Add(all, <<N("xml"), WebXmlNamespace.value>>), LAMBDA one : one[2] # <<>>) ELSE XpScopes(s, slots.parent, all)
XpScopeOf(s, item) == XpScopes(s, item[1], <<>>)[0 - item[2]]
XpAttrOf(s, item) == IF item[2] = 0 THEN O(s, item[1]).slots ELSE O(s, item[1]).slots.attrs[item[2]]
XpValueOf(s, item) ==
  LET node == item[1]
      texts == SelectSeq(WebDescendants(s, node), LAMBDA x : WebIs(s, x, "Text"))
  IN CASE item[2] < 0 -> XpScopeOf(s, item)[2]
       [] XpIsAttr(s, item) -> IF item[2] = 0 THEN WebAttrValue(s, node) ELSE XpAttrOf(s, item).value
       [] WebIs(s, node, "CharacterData") -> O(s, node).slots.data
       [] OTHER -> ConcatMap(texts, LAMBDA x : O(s, x).slots.data)
\* The expanded name and the qualified name of an item, as [ns, local, name] with code units.
XpNameOf(s, item) ==
  LET slots == IF XpIsAttr(s, item) THEN XpAttrOf(s, item) ELSE O(s, item[1]).slots
      Plain(units) == [ns |-> <<>>, local |-> units, name |-> units]
  IN CASE item[2] < 0 -> Plain(XpScopeOf(s, item)[1])
       [] XpIsAttr(s, item) \/ WebIs(s, item[1], "Element") -> [ns |-> IF slots.ns = Null THEN <<>> ELSE slots.ns.value, local |-> slots.local, name |-> slots.name]
       [] WebIs(s, item[1], "ProcessingInstruction") -> Plain(slots.piTarget)
       [] OTHER -> Plain(<<>>)
XpParentOf(s, item) == IF item[2] # 0 THEN item[1] ELSE IF WebIs(s, item[1], "Attr") THEN Null ELSE O(s, item[1]).slots.parent
XpItems(nodes) == [i \in DOMAIN nodes |-> <<nodes[i], 0>>]
XpUp(s, node, acc) == IF node = Null THEN acc ELSE XpUp(s, O(s, node).slots.parent, Append(acc, <<node, 0>>))
XpBack(s, node, acc) == IF node = Null THEN acc ELSE XpBack(s, O(s, node).slots.prev, Append(acc, <<node, 0>>))
\* The items on an axis (§2.2), in the axis's order.
XpReversed == {"ancestor", "ancestor-or-self", "preceding", "preceding-sibling"}
XpAxis(s, c, item, axis) ==
  LET node == item[1]
      isWhole == item[2] = 0
      isElement == isWhole /\ WebIs(s, node, "Element")
      slots == O(s, node).slots
      parent == XpParentOf(s, item)
      isOwn == SelectSeq([i \in DOMAIN slots.attrs |-> i], LAMBDA i : slots.attrs[i].ns # WebXmlnsNamespace)
      root == WebRoot(s, node)
      all == IF root = c.root THEN c.all ELSE WebInclusiveDescendants(s, root)
      after == IF isWhole THEN WebAfter(s, node, root) ELSE WebFollowing(s, node, root)
      place == CHOOSE i \in DOMAIN all : all[i] = node
      above == {up[1] : up \in Range(XpUp(s, node, <<>>))}
      earlier == SelectSeq(SubSeq(all, 1, place - 1), LAMBDA x : x \notin above)
  IN CASE axis = "self" -> <<item>>
       [] axis = "child" -> IF isWhole THEN XpItems(WebChildren(s, node)) ELSE <<>>
       [] axis = "descendant" -> IF isWhole THEN XpItems(WebDescendants(s, node)) ELSE <<>>
       [] axis = "descendant-or-self" -> IF isWhole THEN XpItems(WebInclusiveDescendants(s, node)) ELSE <<item>>
       [] axis = "parent" -> IF parent = Null THEN <<>> ELSE <<<<parent, 0>>>>
       [] axis = "ancestor" -> XpUp(s, parent, <<>>)
       [] axis = "ancestor-or-self" -> XpUp(s, parent, <<item>>)
       [] axis = "following-sibling" -> IF isWhole THEN XpItems(WebSiblings(s, slots.next, <<>>)) ELSE <<>>
       [] axis = "preceding-sibling" -> IF isWhole THEN XpBack(s, slots.prev, <<>>) ELSE <<>>
       [] axis = "following" -> XpItems(WebDescendantsFrom(s, after, root, <<>>))
       [] axis = "preceding" -> XpItems(Reverse(earlier))
       [] axis = "attribute" -> IF isElement THEN [i \in DOMAIN isOwn |-> <<node, isOwn[i]>>] ELSE <<>>
       [] axis = "namespace" -> IF isElement THEN [i \in DOMAIN XpScopes(s, node, <<>>) |-> <<node, 0 - i>>] ELSE <<>>
\* Whether a node test (§2.3) is true for an item. A document type isn't in the data model.
\* Deviation from DOM Level 3 XPath §1.2.4: each Text node is a node of its own, as in every browser.
XpPasses(s, c, axis, test, item) ==
  LET node == item[1]
      isHtml == c.isHtml /\ O(s, node).slots.ns = WebHtmlNamespace
      isAttr == XpIsAttr(s, item)
      name == XpNameOf(s, item)
      isPrincipal == CASE axis = "attribute" -> TRUE [] axis = "namespace" -> TRUE [] OTHER -> item[2] = 0 /\ WebIs(s, node, "Element")
      ns == IF test.p # Absent THEN c.names[test.p] ELSE IF c.isHtml /\ axis \notin {"attribute", "namespace"} THEN WebHtmlNamespace.value ELSE <<>>
      sought == IF isHtml /\ test.p = Absent /\ axis # "namespace" THEN WebLower(test.v) ELSE test.v
  IN CASE test.k = "node" -> item[2] # 0 \/ ~WebIs(s, node, "DocumentType")
       [] test.k = "text" -> item[2] = 0 /\ WebIs(s, node, "Text")
       [] test.k = "comment" -> item[2] = 0 /\ WebIs(s, node, "Comment")
       [] test.k = "pi" -> item[2] = 0 /\ WebIs(s, node, "ProcessingInstruction") /\ (test.v = Absent \/ name.name = test.v)
       [] ~isPrincipal -> FALSE
       [] test.v = Absent -> test.p = Absent \/ name.ns = ns
       [] OTHER -> name.local = sought /\ name.ns = ns
\* The root of the tree whose elements id selects: the context's shadow tree, or else its document (XPath §4.1).
XpHome(s, c) == IF WebIsShadowRoot(s, c.root) THEN c.root ELSE O(s, c.root).slots.doc
\* Items without repeats in document order, where an element's namespaces come before its attributes and both before its children.
XpRank(i) == IF i <= 0 THEN 0 - i ELSE 1000000 + i
XpRanked(places, acc) ==
  LET next == CHOOSE i \in places : \A j \in places : XpRank(i) <= XpRank(j) IN IF places = {} THEN acc ELSE XpRanked(places \ {next}, Append(acc, next))
\* Nodes outside the context's tree, which id can give, come after it.
XpOrdered(s, c, items) ==
  LET found == Range(items)
      nodes == {item[1] : item \in found}
      inner == {item \in found : item[2] # 0}
      owners == {item[1] : item \in inner}
      Of(node) ==
        LET places == XpRanked({item[2] : item \in {one \in inner : one[1] = node}} \cup (IF <<node, 0>> \in found THEN {0} ELSE {}), <<>>)
        IN IF node \in owners THEN [i \in DOMAIN places |-> <<node, places[i]>>] ELSE <<<<node, 0>>>>
      near == SelectSeq(c.all, LAMBDA node : node \in nodes)
      kept == IF Len(near) = Cardinality(nodes) THEN near ELSE near \o SelectSeq(WebInclusiveDescendants(s, XpHome(s, c)), LAMBDA node : node \in nodes)
  IN IF inner = {} THEN XpItems(kept) ELSE ConcatMap(kept, Of)
XpFilter(s, c, items, preds) ==
  LET size == Len(items)
      Holds(i) == LET x == XpEval(s, [c EXCEPT !.item = items[i], !.pos = i, !.size = size], Head(preds)) IN IF x.t = "num" THEN NumEqual(x.v, NumFromInt(i)) ELSE XpBool(x)
  IN IF preds = <<>> THEN items ELSE XpFilter(s, c, FoldLeftSeq([i \in DOMAIN items |-> IF Holds(i) THEN <<items[i]>> ELSE <<>>]), Tail(preds))
XpStep(s, c, items, step) ==
  LET One(item) == XpFilter(s, c, SelectSeq(XpAxis(s, c, item, step.axis), LAMBDA x : XpPasses(s, c, step.axis, step.test, x)), step.preds)
      only == One(items[1])
  IN IF items = <<>> THEN <<>> ELSE IF Len(items) > 1 THEN XpOrdered(s, c, ConcatMap(items, One)) ELSE IF step.axis \in XpReversed THEN Reverse(only) ELSE only
XpWalk(s, c, items, steps) ==
  LET isDeep == Len(steps) > 1 /\ steps[1] = XpInside /\ Len(items) = 1
                /\ (IF Len(steps) > 1 THEN steps[2].axis = "child" /\ \A i \in DOMAIN steps[2].preds : XpType(steps[2].preds[i]) # "num" /\ ~XpAsks(steps[2].preds[i]) ELSE FALSE)
  IN IF steps = <<>> THEN items ELSE IF isDeep THEN XpWalk(s, c, XpStep(s, c, items, [steps[2] EXCEPT !.axis = "descendant"]), SubSeq(steps, 3, Len(steps)))
     ELSE XpWalk(s, c, XpStep(s, c, items, Head(steps)), Tail(steps))

\* Conversions (§4.2 to §4.4).
XpText(units) == [t |-> "str", v |-> units]
XpNumber(x) == [t |-> "num", v |-> x]
XpTruth(b) == [t |-> "bool", v |-> b]
XpSet(items) == [t |-> "set", v |-> items]
XpBool(x) == CASE x.t = "bool" -> x.v [] x.t = "num" -> ~NumIsZero(x.v) /\ NumEqual(x.v, x.v) [] OTHER -> x.v # <<>>
\* A number as XPath writes it, without an exponent.
XpPlain(units) ==
  LET at == WebFirstOf(units, {101}, 1)
      sign == IF units[1] = 45 THEN <<45>> ELSE <<>>
      mantissa == SubSeq(units, Len(sign) + 1, at - 1)
      digits == SelectSeq(mantissa, LAMBDA c : c # 46)
      exponent == NumToInt(StrToNum(SubSeq(units, at + 2, Len(units))))
  IN IF at > Len(units) THEN units ELSE IF units[at + 1] = 45 THEN sign \o N("0.") \o RepeatUnits(<<48>>, exponent - 1) \o digits
     ELSE sign \o digits \o RepeatUnits(<<48>>, exponent + 1 - Len(digits))
XpStr(s, x) ==
  CASE x.t = "str" -> x.v
    [] x.t = "bool" -> IF x.v THEN N("true") ELSE N("false")
    [] x.t = "num" -> IF NumIsZero(x.v) THEN N("0") ELSE XpPlain(NumToString(x.v))
    [] OTHER -> IF x.v = <<>> THEN <<>> ELSE XpValueOf(s, x.v[1])
XpParse(units) ==
  LET start == WebSkip(units, 1, XmlSpace)
      first == IF XpUnitAt(units, start) = 45 THEN start + 1 ELSE start
      end == XpNumberEnd(units, first)
  IN IF end = first \/ WebSkip(units, end, XmlSpace) <= Len(units) THEN NaN ELSE StrToNum(SubSeq(units, start, end - 1))
XpNum(s, x) == CASE x.t = "num" -> x.v [] x.t = "bool" -> IF x.v THEN OneNum ELSE PosZero [] OTHER -> XpParse(XpStr(s, x))
\* Comparisons (§3.4).
XpCompares(s, op, x, y) ==
  LET left == XpNum(s, x)
      right == XpNum(s, y)
      isEqual == IF x.t = "bool" \/ y.t = "bool" THEN XpBool(x) = XpBool(y) ELSE IF x.t = "num" \/ y.t = "num" THEN NumEqual(left, right) ELSE XpStr(s, x) = XpStr(s, y)
  IN CASE op = "=" -> isEqual
       [] op = "!=" -> ~isEqual
       [] op = "<" -> NumLess(left, right)
       [] op = "<=" -> NumLess(left, right) \/ NumEqual(left, right)
       [] op = ">" -> NumLess(right, left)
       [] op = ">=" -> NumLess(right, left) \/ NumEqual(left, right)
XpCompare(s, op, x, y) ==
  LET Texts(value) == IF value.t = "set" THEN {XpText(XpValueOf(s, item)) : item \in Range(value.v)} ELSE {value}
  IN IF (x.t = "set" /\ y.t = "bool") \/ (y.t = "set" /\ x.t = "bool") THEN XpCompares(s, op, XpTruth(XpBool(x)), XpTruth(XpBool(y)))
     ELSE \E left \in Texts(x) : \E right \in Texts(y) : XpCompares(s, op, left, right)
XpArithmetic(op, x, y) ==
  CASE op = "+" -> NumAdd(x, y) [] op = "-" -> NumSubtract(x, y) [] op = "*" -> NumMultiply(x, y) [] op = "div" -> NumDivide(x, y) [] op = "mod" -> NumRemainder(x, y)

\* The value of an expression in a context c, [item, pos, size, root, all, names, isHtml]: the context item, its position and size, the
\* root of its tree and that tree's nodes in order, the namespaces of prefixes, and whether its document is an HTML document.
XpEval(s, c, e) ==
  CASE e.k \in {"str", "num"} -> [t |-> e.k, v |-> e.v]
    [] e.k = "here" -> XpSet(<<c.item>>)
    [] e.k = "root" -> XpSet(IF WebIs(s, c.root, "Attr") THEN <<>> ELSE <<<<c.root, 0>>>>)
    [] e.k = "neg" -> XpNumber(NumNeg(XpNum(s, XpEval(s, c, e.e))))
    [] e.k = "union" -> XpSet(XpOrdered(s, c, XpEval(s, c, e.l).v \o XpEval(s, c, e.r).v))
    [] e.k = "filter" -> XpSet(XpFilter(s, c, XpEval(s, c, e.e).v, e.preds))
    [] e.k = "path" -> XpSet(XpWalk(s, c, XpEval(s, c, e.from).v, e.steps))
    [] e.k = "binary" -> CASE e.op = "or" -> XpTruth(XpBool(XpEval(s, c, e.l)) \/ XpBool(XpEval(s, c, e.r)))
                           [] e.op = "and" -> XpTruth(XpBool(XpEval(s, c, e.l)) /\ XpBool(XpEval(s, c, e.r)))
                           [] e.op \in {"+", "-", "*", "div", "mod"} -> XpNumber(XpArithmetic(e.op, XpNum(s, XpEval(s, c, e.l)), XpNum(s, XpEval(s, c, e.r))))
                           [] OTHER -> XpTruth(XpCompare(s, e.op, XpEval(s, c, e.l), XpEval(s, c, e.r)))
    [] OTHER -> XpCall(s, c, XpFunction(e.v).id, [i \in DOMAIN e.args |-> XpEval(s, c, e.args[i])] \o <<>>)
XpWords(units, at, acc) ==
  LET start == WebSkip(units, at, XmlSpace)
      end == WebFirstOf(units, XmlSpace, start)
  IN IF start > Len(units) THEN acc ELSE XpWords(units, end, Append(acc, SubSeq(units, start, end - 1)))
XpLang(s, node, sought) ==
  LET at == IF WebIs(s, node, "Element") THEN WebXmlLang(s, node) ELSE 0
      value == WebLower(O(s, node).slots.attrs[at].value)
  IN IF node = Null THEN FALSE ELSE IF at = 0 THEN XpLang(s, O(s, node).slots.parent, sought)
     ELSE value = sought \/ (Len(value) > Len(sought) /\ SubSeq(value, 1, Len(sought) + 1) = sought \o <<45>>)
XpCall(s, c, id, args) ==
  LET first == IF args = <<>> THEN XpSet(<<c.item>>) ELSE args[1]
      text == XpStr(s, first)
      second == XpStr(s, args[2])
      third == XpStr(s, args[3])
      number == XpNum(s, first)
      found == IF second = <<>> THEN 1 ELSE FetchFind(text, second, 1)
      points == WebCodePoints(text)
      from == MathRound(XpNum(s, args[2]))
      to == NumAdd(from, MathRound(XpNum(s, args[3])))
      IsKept(i) == ~NumLess(NumFromInt(i), from) /\ NumEqual(from, from) /\ (Len(args) = 2 \/ NumLess(NumFromInt(i), to))
      old == WebCodePoints(second)
      new == WebCodePoints(third)
      Changed(point) ==
        LET at == WebFirstOf(old, {point}, 1) IN IF at > Len(old) THEN <<point>> ELSE IF at > Len(new) THEN <<>> ELSE <<new[at]>>
      words == IF first.t = "set" THEN ConcatMap(first.v, LAMBDA item : XpWords(XpValueOf(s, item), 1, <<>>)) ELSE XpWords(text, 1, <<>>)
      wanted == Range(words)
      IdOf(node) == WebAttrOf(s, node, N("id"))
      holders == SelectSeq(WebInclusiveDescendants(s, XpHome(s, c)), LAMBDA node : WebIs(s, node, "Element") /\ IdOf(node) \in wanted)
      isUnique == Cardinality({IdOf(holders[i]) : i \in DOMAIN holders}) = Len(holders)
      named == IF isUnique THEN holders ELSE FoldLeftSeq([i \in DOMAIN holders |-> IF \E j \in 1..i - 1 : IdOf(holders[j]) = IdOf(holders[i]) THEN <<>> ELSE <<holders[i]>>])
      name == XpNameOf(s, first.v[1])
      Add(sum, item) == NumAdd(sum, XpParse(XpValueOf(s, item)))
  IN CASE id = "last" -> XpNumber(NumFromInt(c.size))
       [] id = "position" -> XpNumber(NumFromInt(c.pos))
       [] id = "count" -> XpNumber(NumFromInt(Len(first.v)))
       [] id = "id" -> XpSet(XpOrdered(s, c, XpItems(named)))
       [] id \in {"local-name", "namespace-uri", "name"} -> XpText(IF first.v = <<>> THEN <<>> ELSE IF id = "name" THEN name.name ELSE IF id = "local-name" THEN name.local ELSE name.ns)
       [] id = "string" -> XpText(text)
       [] id = "concat" -> XpText(ConcatMap(args, LAMBDA arg : XpStr(s, arg)))
       [] id = "starts-with" -> XpTruth(Len(text) >= Len(second) /\ SubSeq(text, 1, IntegerMin(Len(text), Len(second))) = second)
       [] id = "contains" -> XpTruth(found # 0)
       [] id = "substring-before" -> XpText(IF found = 0 THEN <<>> ELSE SubSeq(text, 1, found - 1))
       [] id = "substring-after" -> XpText(IF found = 0 THEN <<>> ELSE SubSeq(text, found + Len(second), Len(text)))
       [] id = "substring" -> XpText(CodePointsToUnits(FoldLeftSeq([i \in DOMAIN points |-> IF IsKept(i) THEN <<points[i]>> ELSE <<>>])))
       [] id = "string-length" -> XpNumber(NumFromInt(Len(points)))
       [] id = "normalize-space" -> XpText(JoinUnits(XpWords(text, 1, <<>>), <<32>>))
       [] id = "translate" -> XpText(CodePointsToUnits(ConcatMap(points, Changed)))
       [] id = "boolean" -> XpTruth(XpBool(first))
       [] id = "not" -> XpTruth(~XpBool(first))
       [] id = "true" -> XpTruth(TRUE)
       [] id = "false" -> XpTruth(FALSE)
       [] id = "lang" -> XpTruth(XpLang(s, IF WebIs(s, c.item[1], "Attr") THEN Null ELSE c.item[1], WebLower(text)))
       [] id = "number" -> XpNumber(number)
       [] id = "sum" -> XpNumber(WebFold(Add, PosZero, first.v))
       [] id = "floor" -> XpNumber(MathFloor(number))
       [] id = "ceiling" -> XpNumber(MathCeil(number))
       [] id = "round" -> XpNumber(MathRound(number))

\* The interfaces (DOM §8, DOM Level 3 XPath §1.4). An expression's slots are e and names, where names gives each prefix's namespace.
XpCompile(s, units, resolver) ==
  LET tokens == XpTokens(units, 1, <<>>)
      parsed == IF tokens = Absent THEN XpNone ELSE XpBinary(tokens, 1, 1)
      isLegal == IF parsed.e = Absent THEN FALSE ELSE parsed.i > Len(tokens) /\ XpType(parsed.e) # "bad"
      prefixes == ConcatMap(tokens, LAMBDA token : IF token.p = Absent THEN <<>> ELSE <<token.p>>)
  IN IF isLegal THEN XpResolve(s, resolver, prefixes, parsed.e, <<>>) ELSE WebThrow(s, "SyntaxError")
XpResolve(s, resolver, prefixes, e, acc) ==
  LET names == [prefix \in {pair[1] : pair \in Range(acc)} |-> (CHOOSE pair \in Range(acc) : pair[1] = prefix)[2]]
      made == WebAlloc(s, "XPathExpression", [e |-> e, names |-> names])
      got == WebCallInterface(s, resolver, SV("lookupNamespaceURI"), Undefined, <<Str(Head(prefixes))>>)
      text == ToStr(got.s, Val(got))
  IN IF prefixes = <<>> THEN Ok(made.s, made.v)
     ELSE IF resolver = Null THEN WebThrow(s, "NamespaceError")
     ELSE IF IsAbrupt(got) THEN WebThrow(WebReport(got.s, got.c.value), "NamespaceError") ELSE IF Val(got) \in {Undefined, Null} THEN WebThrow(got.s, "NamespaceError")
     ELSE IF IsAbrupt(text) THEN WebThrow(WebReport(text.s, text.c.value), "NamespaceError")
     ELSE XpResolve(text.s, resolver, Tail(prefixes), e, SelectSeq(acc, LAMBDA pair : pair[1] # Head(prefixes)) \o <<<<Head(prefixes), Val(text).value>>>>)
\* The nodes of items, where an attribute gets its Attr.
XpNodes(s, items, acc) ==
  LET item == Head(items)
      attr == WebAttrNode(s, item[1], item[2])
  IN IF items = <<>> THEN Ok(s, acc) ELSE IF item[2] = 0 THEN XpNodes(s, Tail(items), Append(acc, item[1]))
     ELSE IF item[2] < 0 THEN WebStopWhere("an XPath expression that gives namespace nodes") ELSE XpNodes(attr.s, Tail(items), Append(acc, Val(attr)))
XpIterators == {4, 5}
XPathExpression_evaluate(s, this, a) ==
  LET node == a[1]
      type == NumToInt(a[2].value)
      own == O(s, this).slots
      doc == IF WebIs(s, node, "Document") THEN node ELSE O(s, node).slots.doc
      owner == IF WebIs(s, node, "Attr") THEN O(s, node).slots.element ELSE Null
      item == IF owner = Null THEN <<node, 0>> ELSE <<owner, WebAttrPlace(s, node)>>
      root == WebRoot(s, item[1])
      x == XpEval(s, [item |-> item, pos |-> 1, size |-> 1, root |-> root, all |-> WebInclusiveDescendants(s, root), names |-> own.names, isHtml |-> WebIsHtmlDocument(s, doc)], own.e)
      natural == CASE x.t = "num" -> 1 [] x.t = "str" -> 2 [] x.t = "bool" -> 3 [] OTHER -> 4
      kind == IF type = 0 THEN natural ELSE type
      wanted == IF kind < 4 THEN <<>> ELSE IF kind \in {8, 9} THEN SubSeq(x.v, 1, IntegerMin(Len(x.v), 1)) ELSE x.v
      nodes == XpNodes(s, wanted, <<>>)
      value == CASE kind = 1 -> Num(XpNum(s, x)) [] kind = 2 -> Str(XpStr(s, x)) [] kind = 3 -> Bool(XpBool(x)) [] OTHER -> Undefined
      tracked == IF kind \notin XpIterators THEN nodes.s ELSE SetWebState(nodes.s, [hasIterators |-> TRUE])
      made == WebAlloc(tracked, "XPathResult", [type |-> kind, value |-> value, nodes |-> Val(nodes), at |-> 1, of |-> doc, changes |-> WebSlotOr(s, doc, "changes", 0)])
  IN IF WebIs(s, node, "DocumentType") \/ WebIs(s, node, "DocumentFragment") \/ type > 9 THEN WebThrow(s, "NotSupportedError")
     ELSE IF kind > 3 /\ x.t # "set" THEN ThrowTypeError(s) ELSE Ok(made.s, made.v)
XPathEvaluator_new(s, this, a) == Ok(s, this)
XPathEvaluatorBase_createExpression(s, this, a) == XpCompile(s, a[1].value, a[2])
XPathEvaluatorBase_createNSResolver(s, this, a) == Ok(s, a[1])
XPathEvaluatorBase_evaluate(s, this, a) ==
  LET made == XpCompile(s, a[1].value, a[3]) IN IF IsAbrupt(made) THEN made ELSE XPathExpression_evaluate(made.s, Val(made), <<a[2], a[4], a[5]>>)
XpGive(s, this, types, value) == IF O(s, this).slots.type \in types THEN Ok(s, value) ELSE ThrowTypeError(s)
XPathResult_get_resultType(s, this) == Ok(s, IntV(O(s, this).slots.type))
XPathResult_get_numberValue(s, this) == XpGive(s, this, {1}, O(s, this).slots.value)
XPathResult_get_stringValue(s, this) == XpGive(s, this, {2}, O(s, this).slots.value)
XPathResult_get_booleanValue(s, this) == XpGive(s, this, {3}, O(s, this).slots.value)
XPathResult_get_singleNodeValue(s, this) == LET nodes == O(s, this).slots.nodes IN XpGive(s, this, {8, 9}, IF nodes = <<>> THEN Null ELSE nodes[1])
XPathResult_get_snapshotLength(s, this) == XpGive(s, this, {6, 7}, IntV(Len(O(s, this).slots.nodes)))
XpIsStale(s, this) == LET slots == O(s, this).slots IN slots.type \in XpIterators /\ WebSlotOr(s, slots.of, "changes", 0) # slots.changes
XPathResult_get_invalidIteratorState(s, this) == Ok(s, Bool(XpIsStale(s, this)))
XPathResult_iterateNext(s, this, a) ==
  LET slots == O(s, this).slots IN
  IF slots.type \notin XpIterators THEN ThrowTypeError(s) ELSE IF XpIsStale(s, this) THEN WebThrow(s, "InvalidStateError")
  ELSE IF slots.at > Len(slots.nodes) THEN Ok(s, Null) ELSE Ok(SetSlots(s, this, [at |-> slots.at + 1]), slots.nodes[slots.at])
XPathResult_snapshotItem(s, this, a) ==
  LET nodes == O(s, this).slots.nodes IN
  XpGive(s, this, {6, 7}, IF NumLess(a[1].value, NumFromInt(Len(nodes))) THEN nodes[NumToInt(a[1].value) + 1] ELSE Null)

\* Namespaces of nodes (DOM §4.4).
NsHolder(s, node) ==
  CASE node = Null -> Null
    [] WebIs(s, node, "Element") -> node
    [] WebIs(s, node, "Document") -> WebDocumentElement(s, node)
    [] WebIs(s, node, "DocumentType") \/ WebIs(s, node, "DocumentFragment") -> Null
    [] WebIs(s, node, "Attr") -> O(s, node).slots.element
    [] OTHER -> LET parent == O(s, node).slots.parent IN IF WebIs(s, parent, "Element") THEN parent ELSE Null
NsAbove(s, element) == LET parent == O(s, element).slots.parent IN IF WebIs(s, parent, "Element") THEN parent ELSE Null
\* The namespace of a prefix, a string or Null.
NsLocate(s, element, prefix) ==
  LET slots == O(s, element).slots
      IsOwn(attr) == attr.ns = WebXmlnsNamespace /\ (IF prefix = Null THEN attr.prefix = Null /\ attr.local = N("xmlns") ELSE attr.prefix = SV("xmlns") /\ attr.local = prefix.value)
      own == SelectSeq(slots.attrs, IsOwn)
  IN IF element = Null THEN Null ELSE IF prefix = SV("xml") THEN WebXmlNamespace ELSE IF prefix = SV("xmlns") THEN WebXmlnsNamespace
     ELSE IF slots.ns # Null /\ slots.prefix = prefix THEN slots.ns ELSE IF own # <<>> THEN IF own[1].value = <<>> THEN Null ELSE Str(own[1].value)
     ELSE NsLocate(s, NsAbove(s, element), prefix)
NsPrefixOf(s, element, ns) ==
  LET slots == O(s, element).slots
      own == SelectSeq(slots.attrs, LAMBDA attr : attr.prefix = SV("xmlns") /\ attr.value = ns.value)
  IN IF element = Null THEN Null ELSE IF slots.ns = ns /\ slots.prefix # Null THEN slots.prefix ELSE IF own # <<>> THEN Str(own[1].local) ELSE NsPrefixOf(s, NsAbove(s, element), ns)
Node_lookupPrefix(s, this, a) == Ok(s, IF a[1] \in {Null, EmptyStr} THEN Null ELSE NsPrefixOf(s, NsHolder(s, this), a[1]))
Node_lookupNamespaceURI(s, this, a) == Ok(s, NsLocate(s, NsHolder(s, this), WebNamespace(a[1])))
Node_isDefaultNamespace(s, this, a) == Ok(s, Bool(NsLocate(s, NsHolder(s, this), Null) = WebNamespace(a[1])))

\* A transform's parameters. The standard leaves the interface undefined, so that they follow browsers: one that nobody set is null.
XSLTProcessor_new(s, this, a) == Ok(SetSlots(s, this, [given |-> <<>>]), this)
XsltKey(a) == <<a[1].value, a[2].value>>
XSLTProcessor_setParameter(s, this, a) == Ok(SetSlots(s, this, [given |-> (XsltKey(a) :> a[3]) @@ Slots(s, this).given]), Undefined)
XSLTProcessor_getParameter(s, this, a) == LET given == Slots(s, this).given IN Ok(s, IF XsltKey(a) \in DOMAIN given THEN given[XsltKey(a)] ELSE Null)
XSLTProcessor_removeParameter(s, this, a) == LET given == Slots(s, this).given IN Ok(SetSlots(s, this, [given |-> [key \in DOMAIN given \ {XsltKey(a)} |-> given[key]]]), Undefined)
XSLTProcessor_clearParameters(s, this, a) == Ok(SetSlots(s, this, [given |-> <<>>]), Undefined)
XSLTProcessor_reset(s, this, a) == XSLTProcessor_clearParameters(s, this, a)
