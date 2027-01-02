\* CSSPseudoElement (CSS Pseudo-Elements 4 §7). An element keeps those it gave out in its pseudos, each <<selector text, object>>, and the path of
\* one is what it is called from its element on.
PseudoAbiding ==
  {N("after"), N("backdrop"), N("before"), N("checkmark"), N("marker"), N("picker-icon"), N("placeholder"), N("scroll-button"), N("scroll-marker"), N("scroll-marker-group"), N("view-transition"),
   N("view-transition-group"), N("view-transition-group-children"), N("view-transition-image-pair"), N("view-transition-new"), N("view-transition-old")}
\* The pseudo-element that a selector alone names, or Absent.
PseudoRead(units) ==
  LET list == CssParse(units)
      isAlone == list # Absent /\ (IF list = Absent THEN FALSE ELSE Len(list) = 1 /\ (IF list = <<>> THEN FALSE ELSE Len(list[1]) = 1))
      simple == list[1][1].simple
      isOne == isAlone /\ (IF isAlone THEN Len(simple) = 1 /\ (IF simple = <<>> THEN FALSE ELSE simple[1].k = "element") ELSE FALSE)
      isWild == simple[1].args # Absent /\ (IF simple[1].args = Absent THEN FALSE ELSE CssIsChar(CssNoSpace(simple[1].args), 1, 42))
  IN IF ~isOne THEN Absent ELSE IF simple[1].name \notin PseudoAbiding \/ (simple[1].name = N("scroll-button") /\ isWild) THEN Absent ELSE simple[1]
PseudoGive(s, this, element, above, units) ==
  LET simple == PseudoRead(units)
      isFit == simple # Absent /\ (IF simple = Absent THEN FALSE ELSE above = Absent \/ (IF above = Absent THEN TRUE ELSE simple.name # N("scroll-button") /\ CssMayFollow(above.name, simple)))
      text == IF simple.args = Absent THEN CssSimpleText(simple) ELSE WebLower(CssSimpleText(simple))
      given == WebSlotOr(s, this, "pseudos", <<>>)
      at == {i \in DOMAIN given : given[i][1] = text}
      path == IF above = Absent THEN text ELSE O(s, this).slots.path \o text
      made == WebAlloc(s, "CSSPseudoElement", [element |-> element, parent |-> this, simple |-> simple, type |-> Str(<<58, 58>> \o simple.name), selectorText |-> Str(text), path |-> path])
  IN IF ~isFit THEN Ok(s, Null) ELSE IF at # {} THEN Ok(s, given[CHOOSE i \in at : TRUE][2]) ELSE Ok(SetSlots(made.s, this, [pseudos |-> Append(given, <<text, made.v>>)]), made.v)
WebSlots_CSSPseudoElement == {"type", "element", "parent", "selectorText"}
Element_pseudo(s, this, a) == PseudoGive(s, this, this, Absent, a[1].value)
CSSPseudoElement_pseudo(s, this, a) == PseudoGive(s, this, O(s, this).slots.element, O(s, this).slots.simple, a[1].value)
