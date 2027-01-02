\* Form-associated custom elements (HTML §4.13.1.3) and ElementInternals (§4.13.7). Such an element keeps the form and
\* the disabled state that its callbacks last told of in lastForm and lastDisabled.
WebIsAssociated(s, node) ==
  LET slots == O(s, node).slots
      i == IF "definition" \in DOMAIN slots THEN slots.definition ELSE 0
  IN i # 0 /\ (IF i = 0 THEN FALSE ELSE WebState(s).definitions[i].isAssociated)
WebIsListed(s, node) == WebIsHtml(s, node, WebListed) \/ (WebState(s).hasAssociated /\ WebIs(s, node, "HTMLElement") /\ (IF WebIs(s, node, "HTMLElement") THEN WebIsAssociated(s, node) /\ WebCustomState(s, node) = "custom" ELSE FALSE))
WebNoteAssociated(s, node) ==
  LET form == WebFormOwner(s, node)
      isDisabled == WebIsDisabled(s, node)
      s1 == IF form = WebSlotOr(s, node, "lastForm", Null) THEN s ELSE WebEnqueueCallback(SetSlots(s, node, [lastForm |-> form]), node, "formAssociatedCallback", <<form>>)
  IN IF isDisabled = WebSlotOr(s, node, "lastDisabled", FALSE) THEN s1 ELSE WebEnqueueCallback(SetSlots(s1, node, [lastDisabled |-> isDisabled]), node, "formDisabledCallback", <<Bool(isDisabled)>>)
WebNoteEach(s, nodes) ==
  WebFold(LAMBDA acc, node : IF ~WebIsHtml(acc, node, WebListed) /\ WebIsListed(acc, node) THEN WebNoteAssociated(acc, node) ELSE acc, s, nodes)
WebAssociatedChanged(s, element, local) ==
  IF local \notin {N("id"), N("form"), N("disabled")} THEN s ELSE WebNoteEach(s, WebInclusiveDescendants(s, IF local = N("disabled") THEN element ELSE WebRoot(s, element)))

HTMLElement_attachInternals(s, this, a) ==
  LET slots == O(s, this).slots
      i == IF "definition" \in DOMAIN slots THEN slots.definition ELSE 0
      made == WebAlloc(s, "ElementInternals", [target |-> this, strings |-> <<>>, elements |-> <<>>])
      known == WebDefinitionAt(s, WebRegistryOf(s, this), slots.local, Absent)
  IN CASE WebIsValue(s, this) # Absent \/ slots.ns # WebHtmlNamespace \/ (i = 0 /\ known = 0) -> WebThrow(s, "NotSupportedError")
       [] WebState(s).definitions[IF i = 0 THEN known ELSE i].isInternalless \/ "internals" \in DOMAIN slots -> WebThrow(s, "NotSupportedError")
       [] WebCustomState(s, this) \notin {"precustomized", "custom"} -> WebThrow(s, "NotSupportedError")
       [] OTHER -> Ok(SetSlots(made.s, this, [internals |-> made.v]), made.v)
WebTargetOf(s, this) == O(s, this).slots.target
ElementInternals_get_shadowRoot(s, this) ==
  LET shadow == WebShadowOf(s, WebTargetOf(s, this)) IN Ok(s, IF shadow = Null THEN Null ELSE IF WebSlotOr(s, shadow, "isInternal", TRUE) THEN shadow ELSE Null)
\* Runs an operation on the target, which has to be a form-associated custom element.
WebOnAssociated(s, this, r) == IF WebIsAssociated(s, WebTargetOf(s, this)) THEN r ELSE WebThrow(s, "NotSupportedError")
ElementInternals_setFormValue(s, this, a) ==
  LET IsData(v) == IF IsObject(v) THEN WebIs(s, v, "FormData") ELSE FALSE
      Kept(v) == IF IsData(v) THEN [k |-> "entries", entries |-> O(s, v).slots.entries] ELSE [k |-> "value", v |-> v]
  IN WebOnAssociated(s, this, Ok(SetSlots(s, WebTargetOf(s, this), [submission |-> Kept(a[1]), formState |-> Kept(IF a[2] = Absent THEN a[1] ELSE a[2])]), Undefined))
ElementInternals_get_form(s, this) == WebOnAssociated(s, this, Ok(s, WebFormOwner(s, WebTargetOf(s, this))))
WebFlawNames == {"valueMissing", "typeMismatch", "patternMismatch", "tooLong", "tooShort", "rangeUnderflow", "rangeOverflow", "stepMismatch", "badInput", "customError"}
ElementInternals_setValidity(s, this, a) ==
  LET target == WebTargetOf(s, this)
      flaws == {name \in WebFlawNames : a[1][name] = True}
      message == IF a[2] = Absent THEN <<>> ELSE BlobNewlines(a[2].value, 1, <<>>)
      isInside == a[3] = Absent \/ (IF a[3] = Absent THEN TRUE ELSE WebIsIncludingAncestor(s, target, a[3]))
      made == SetSlots(s, target, [flaws |-> flaws, flawText |-> IF flaws = {} THEN <<>> ELSE message])
  IN WebOnAssociated(s, this,
       IF flaws # {} /\ message = <<>> THEN ThrowTypeError(s) ELSE IF ~isInside THEN WebThrow(made, "NotFoundError") ELSE Ok(made, Undefined))
ElementInternals_get_willValidate(s, this) == WebOnAssociated(s, this, WebWillValidate(s, WebTargetOf(s, this)))
ElementInternals_get_validity(s, this) == WebOnAssociated(s, this, WebValidity(s, WebTargetOf(s, this)))
ElementInternals_get_validationMessage(s, this) == WebOnAssociated(s, this, Ok(s, Str(WebSlotOr(s, WebTargetOf(s, this), "flawText", <<>>))))
ElementInternals_checkValidity(s, this, a) == WebOnAssociated(s, this, WebCheck(s, WebTargetOf(s, this)))
ElementInternals_reportValidity(s, this, a) == ElementInternals_checkValidity(s, this, a)
ElementInternals_get_labels(s, this) == WebOnAssociated(s, this, WebLabels(s, WebTargetOf(s, this)))
ElementInternals_get_states(s, this) == WebSame(s, this, "states", "CustomStateSet", <<>>)
\* The states that :state() matches.
WebHasState(s, node, name) ==
  LET internals == WebSlotOr(s, node, "internals", Absent)
      states == IF internals = Absent THEN Absent ELSE WebSlotOr(s, internals, "states", Absent)
  IN IF states = Absent THEN FALSE ELSE Str(name) \in Range(WebLikeItems(s, states))
\* The accessibility semantics that internals reflect on themselves instead of on attributes.
WebInternalsGet(s, this, r) ==
  LET slots == O(s, this).slots
      Live(list) == SelectSeq(list, LAMBDA one : WebIsInScope(s, slots.target, one))
      array == CreateArrayFromList(s, slots.elements[r.name])
  IN IF r.t.t.k = "DOMString" THEN Ok(s, IF r.name \in DOMAIN slots.strings THEN slots.strings[r.name] ELSE Null)
     ELSE IF r.name \notin DOMAIN slots.elements THEN Ok(s, Null)
     ELSE IF r.t.t.k = "interface" THEN LET live == Live(slots.elements[r.name]) IN Ok(s, IF live = <<>> THEN Null ELSE live[1])
     ELSE IF Live(slots.elements[r.name]) = slots.elements[r.name] THEN WebFrozen(s, this, r.name, slots.elements[r.name]) ELSE WebFrozen(s, this, r.name, Live(slots.elements[r.name]))
\* A frozen array that stays the same while its elements do.
WebFrozen(s, this, name, list) ==
  LET kept == WebSlotOr(s, this, "arrays", <<>>)
      made == CreateArrayFromList(s, list)
      frozen == SetIntegrityLevel(made.s, Val(made), "frozen")
  IN IF name \in DOMAIN kept /\ (IF name \in DOMAIN kept THEN kept[name].list = list ELSE FALSE) THEN Ok(s, kept[name].array)
     ELSE Ok(SetSlots(frozen.s, this, [arrays |-> (name :> [list |-> list, array |-> Val(made)]) @@ kept]), Val(made))
WebInternalsSet(s, this, r, v) ==
  LET slots == O(s, this).slots
      Without(held) == [name \in DOMAIN held \ {r.name} |-> held[name]]
      isText == r.t.t.k = "DOMString"
      isNull == v = (IF r.t.t.k = "FrozenArray" THEN Absent ELSE Null)
      list == IF r.t.t.k = "interface" THEN <<v>> ELSE v
  IN IF isText THEN Ok(SetSlots(s, this, [strings |-> IF isNull THEN Without(slots.strings) ELSE (r.name :> v) @@ slots.strings]), Undefined)
     ELSE Ok(SetSlots(s, this, [elements |-> IF isNull THEN Without(slots.elements) ELSE (r.name :> list) @@ slots.elements]), Undefined)
