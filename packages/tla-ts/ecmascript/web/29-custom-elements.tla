\* Custom elements (HTML §4.13). The agent's definitions are those of the page's registry, each
\* [name, local, constructor, observed, callbacks, isShadowless, isInternalless, stack], whose
\* stack is its construction stack. An element's slot definition is its place there, or 0, state its
\* custom element state where that isn't "undefined" or "uncustomized", queue its reactions, and is
\* its is value. The agent's reactions is the custom element reactions stack, and backup its backup
\* queue.
WebCustomState(s, element) == LET slots == O(s, element).slots IN IF "state" \in DOMAIN slots THEN slots.state ELSE "undefined"
WebIsValue(s, element) == LET slots == O(s, element).slots IN IF "is" \in DOMAIN slots THEN slots.is ELSE Absent
WebDefinitionAt(s, local, is) ==
  LET known == WebState(s).definitions
      found == {i \in DOMAIN known : known[i].local = local /\ (known[i].name = local \/ (is # Absent /\ known[i].name = is))}
  IN IF found = {} THEN 0 ELSE CHOOSE i \in found : TRUE
WebDefinitionFor(s, element) ==
  LET slots == O(s, element).slots
  IN IF WebState(s).definitions = <<>> THEN 0 ELSE IF slots.ns # WebHtmlNamespace \/ slots.doc # WebState(s).document THEN 0
     ELSE WebDefinitionAt(s, slots.local, WebIsValue(s, element))
WebPushConstruction(s, i, element) ==
  LET known == WebState(s).definitions IN SetWebState(s, [definitions |-> [known EXCEPT ![i].stack = Append(@, element)]])
WebPopConstruction(s, i) ==
  LET known == WebState(s).definitions IN SetWebState(s, [definitions |-> [known EXCEPT ![i].stack = SubSeq(@, 1, Len(@) - 1)]])

\* Reactions (§4.13.6). An operation with [CEReactions] runs between WebReactions and WebReact.
WebReactions(s) == SetWebState(s, [reactions |-> Append(WebState(s).reactions, <<>>)])
WebReact(r) ==
  LET stack == WebState(r.s).reactions
      s1 == SetWebState(r.s, [reactions |-> SubSeq(stack, 1, Len(stack) - 1)])
  IN [r EXCEPT !.s = WebInvokeReactions(s1, stack[Len(stack)])]
WebInvokeReactions(s, elements) == IF elements = <<>> THEN s ELSE WebInvokeReactions(WebInvokeFor(s, Head(elements)), Tail(elements))
WebQueueOf(s, element) == LET slots == O(s, element).slots IN IF "queue" \in DOMAIN slots THEN slots.queue ELSE <<>>
WebInvokeFor(s, element) ==
  LET queue == WebQueueOf(s, element)
      reaction == Head(queue)
      s1 == WebEnterScript(SetSlots(s, element, [queue |-> Tail(queue)]))
      r == WebLeaveScript(IF reaction.kind = "upgrade" THEN WebUpgrade(s1, element, reaction.definition) ELSE Call(s1, reaction.callback, element, reaction.args))
  IN IF queue = <<>> THEN s ELSE WebInvokeFor(IF r.c.type = "throw" THEN WebReport(r.s, r.c.value) ELSE r.s, element)
WebRunBackup(s) ==
  LET elements == WebState(s).backup IN SetWebState(WebInvokeReactions(SetWebState(s, [backup |-> <<>>]), elements), [isBackupRunning |-> FALSE])
WebEnqueueReaction(s, element, reaction) ==
  LET state == WebState(s)
      s1 == SetSlots(s, element, [queue |-> Append(WebQueueOf(s, element), reaction)])
      n == Len(state.reactions)
      s2 == SetWebState(s1, [backup |-> Append(state.backup, element), isBackupRunning |-> TRUE])
  IN IF n > 0 THEN SetWebState(s1, [reactions |-> [state.reactions EXCEPT ![n] = Append(@, element)]])
     ELSE IF state.isBackupRunning THEN s2 ELSE EnqueueJob(s2, [kind |-> "reactions"])
WebEnqueueCallback(s, element, name, args) ==
  LET i == IF "definition" \in DOMAIN O(s, element).slots THEN O(s, element).slots.definition ELSE 0
      definition == WebState(s).definitions[i]
  IN IF i = 0 THEN s ELSE IF name \notin DOMAIN definition.callbacks THEN s
     ELSE IF name = "attributeChangedCallback" /\ args[1].value \notin definition.observed THEN s
     ELSE WebEnqueueReaction(s, element, [kind |-> "callback", callback |-> definition.callbacks[name], args |-> args])
WebCallbackEach(s, nodes, name, args) ==
  IF nodes = <<>> THEN s ELSE WebCallbackEach(WebEnqueueCallback(s, Head(nodes), name, args), Tail(nodes), name, args)
WebTryUpgrade(s, element) ==
  LET i == WebDefinitionFor(s, element) IN IF i = 0 THEN s ELSE WebEnqueueReaction(s, element, [kind |-> "upgrade", definition |-> i])
WebTryEach(s, nodes) ==
  IF nodes = <<>> THEN s ELSE WebTryEach(IF WebIs(s, Head(nodes), "Element") THEN WebTryUpgrade(s, Head(nodes)) ELSE s, Tail(nodes))
WebCustomConnected(s, nodes) ==
  IF nodes = <<>> THEN s
  ELSE WebCustomConnected(CASE ~WebIs(s, Head(nodes), "Element") -> s
                            [] WebCustomState(s, Head(nodes)) = "custom" -> WebEnqueueCallback(s, Head(nodes), "connectedCallback", <<>>)
                            [] OTHER -> WebTryUpgrade(s, Head(nodes)), Tail(nodes))
WebCustomMoved(s, nodes) ==
  IF nodes = <<>> THEN s ELSE
  LET node == Head(nodes)
      i == IF WebIs(s, node, "Element") /\ WebCustomState(s, node) = "custom" THEN O(s, node).slots.definition ELSE 0
      hasMove == "connectedMoveCallback" \in DOMAIN WebState(s).definitions[i].callbacks
  IN WebCustomMoved(IF i = 0 THEN s ELSE IF hasMove THEN WebEnqueueCallback(s, node, "connectedMoveCallback", <<>>)
                    ELSE WebEnqueueCallback(WebEnqueueCallback(s, node, "disconnectedCallback", <<>>), node, "connectedCallback", <<>>), Tail(nodes))

WebConstructScript(s, constructor) == WebLeaveScript(Construct(WebEnterScript(s), constructor, <<>>, constructor))
\* Upgrades an element (§4.13.5).
WebUpgrade(s, element, i) ==
  LET slots == O(s, element).slots
      constructor == WebState(s).definitions[i].constructor
      s1 == WebUpgradeAttrs(SetSlots(s, element, [definition |-> i, state |-> "failed"]), element, slots.attrs)
      s2 == IF WebIsConnected(s1, element) THEN WebEnqueueCallback(s1, element, "connectedCallback", <<>>) ELSE s1
      s3 == WebPushConstruction(s2, i, element)
      made == IF WebState(s).definitions[i].isShadowless /\ WebShadowOf(s, element) # Null THEN WebThrow(s3, "NotSupportedError")
              ELSE WebConstructScript(SetSlots(s3, element, [state |-> "precustomized"]), constructor)
      r == IF ~IsAbrupt(made) /\ Val(made) # element THEN ThrowTypeError(made.s) ELSE made
      s4 == WebPopConstruction(r.s, i)
  IN IF WebCustomState(s, element) # "undefined" THEN Ok(s, Undefined)
     ELSE IF IsAbrupt(r) THEN [r EXCEPT !.s = SetSlots(s4, element, [definition |-> 0, state |-> "failed", queue |-> <<>>])]
     ELSE Ok(SetSlots(s4, element, [state |-> "custom"]), Undefined)
WebUpgradeAttrs(s, element, attrs) ==
  IF attrs = <<>> THEN s
  ELSE LET attr == Head(attrs)
       IN WebUpgradeAttrs(WebEnqueueCallback(s, element, "attributeChangedCallback", <<Str(attr.local), Null, Str(attr.value), attr.ns>>), element, Tail(attrs))

\* Creates an element (DOM §4.9), whose is value is Absent for null. isNow is the standard's
\* synchronousCustomElements.
WebCreateElement(s, doc, ns, prefix, local, is, isNow) ==
  LET i == IF WebState(s).definitions = <<>> \/ ns # WebHtmlNamespace \/ doc # WebState(s).document THEN 0 ELSE WebDefinitionAt(s, local, is)
      made == WebNewElement(s, doc, ns, prefix, local)
      element == made.v
      s1 == IF is = Absent THEN made.s ELSE SetSlots(made.s, element, [is |-> is])
      upgraded == WebUpgrade(s1, element, i)
      isBuiltin == WebState(s).definitions[i].name # local
  IN CASE i = 0 -> [s |-> s1, v |-> element]
       [] ~isNow -> [s |-> WebEnqueueReaction(s1, element, [kind |-> "upgrade", definition |-> i]), v |-> element]
       [] isBuiltin -> [s |-> IF IsAbrupt(upgraded) THEN WebReport(upgraded.s, upgraded.c.value) ELSE upgraded.s, v |-> element]
       [] OTHER -> WebConstructNow(s, doc, prefix, local, WebState(s).definitions[i].constructor)
WebConstructNow(s, doc, prefix, local, constructor) ==
  LET made == WebConstructScript(s, constructor)
      element == Val(made)
      slots == O(made.s, element).slots
      isWell == slots.attrs = <<>> /\ slots.first = Null /\ slots.parent = Null /\ slots.doc = doc /\ slots.local = local
      r == IF IsAbrupt(made) THEN made ELSE IF ~WebIs(made.s, element, "HTMLElement") THEN ThrowTypeError(made.s)
           ELSE IF isWell THEN made ELSE WebThrow(made.s, "NotSupportedError")
      name == IF prefix = Null THEN local ELSE prefix.value \o <<58>> \o local
      reported == WebReport(r.s, r.c.value)
  IN IF IsAbrupt(r)
     THEN WebNewNode(reported, "HTMLUnknownElement", doc, [ns |-> WebHtmlNamespace, prefix |-> prefix, local |-> local, name |-> name, attrs |-> <<>>, state |-> "failed"])
     ELSE [s |-> SetSlots(made.s, element, [prefix |-> prefix, name |-> name]), v |-> element]
\* The constructor of an element interface (HTML §3.2.3).
WebHtmlConstructor(s, f, name, nt) ==
  LET known == WebState(s).definitions
      found == {j \in DOMAIN known : known[j].constructor = nt}
      i == CHOOSE j \in found : TRUE
      definition == known[i]
      isBuiltin == definition.name # definition.local
      n == Len(definition.stack)
      proto == GetPrototypeFromConstructor(s, nt, "Web" \o name \o "Prototype")
      made == WebNewElement(proto.s, WebState(s).document, WebHtmlNamespace, Null, definition.local)
      element == IF n = 0 THEN made.v ELSE definition.stack[n]
      s1 == IF n = 0 THEN SetSlots(made.s, element, [definition |-> i, state |-> "custom"] @@ (IF isBuiltin THEN [is |-> definition.name] ELSE <<>>)) ELSE proto.s
      now == WebState(s1).definitions
      s2 == IF n = 0 THEN s1 ELSE SetWebState(s1, [definitions |-> [now EXCEPT ![i].stack[n] = Absent]])
      placed == SetPrototypeOf(s2, element, Val(proto))
  IN CASE nt = Undefined \/ nt = f \/ found = {} -> ThrowTypeError(s)
       [] IF isBuiltin THEN WebHtmlInterface(definition.local) # name ELSE name # "HTMLElement" -> ThrowTypeError(s)
       [] IsAbrupt(proto) -> proto
       [] element = Absent -> ThrowTypeError(proto.s)
       [] OTHER -> IF IsAbrupt(placed) THEN placed ELSE Ok(placed.s, element)

\* The registry (§4.13.4).
Window_get_customElements(s, this) == WebSame(s, this, "customElements", "CustomElementRegistry", [none |-> TRUE])
WebRegistryOf(s, doc) == IF doc = WebState(s).document THEN Window_get_customElements(s, Intrinsic(s, "GlobalObject")) ELSE Ok(s, Null)
Element_get_customElementRegistry(s, this) == WebRegistryOf(s, O(s, this).slots.doc)
DocumentOrShadowRoot_get_customElementRegistry(s, this) == WebRegistryOf(s, O(s, this).slots.doc)
WebLifecycle ==
  <<<<"connectedCallback", SV("connectedCallback")>>, <<"disconnectedCallback", SV("disconnectedCallback")>>,
    <<"connectedMoveCallback", SV("connectedMoveCallback")>>, <<"adoptedCallback", SV("adoptedCallback")>>,
    <<"attributeChangedCallback", SV("attributeChangedCallback")>>>>
WebReadLifecycle(s, prototype, i, acc) ==
  IF i > Len(WebLifecycle) THEN Ok(s, acc) ELSE
  LET r == Get(s, prototype, WebLifecycle[i][2]) IN
  IF IsAbrupt(r) THEN r ELSE IF Val(r) = Undefined THEN WebReadLifecycle(r.s, prototype, i + 1, acc)
  ELSE IF ~IsCallable(r.s, Val(r)) THEN ThrowTypeError(r.s) ELSE WebReadLifecycle(r.s, prototype, i + 1, (WebLifecycle[i][1] :> Val(r)) @@ acc)
WebReadStrings(s, constructor, key) ==
  LET v == Get(s, constructor, key)
      r == WebConvert(v.s, Val(v), [k |-> "sequence", t |-> [k |-> "DOMString", isNullEmpty |-> FALSE]])
  IN IF IsAbrupt(v) THEN v ELSE IF Val(v) = Undefined THEN Ok(v.s, {}) ELSE IF IsAbrupt(r) THEN r ELSE Ok(r.s, {Val(r)[i].value : i \in DOMAIN Val(r)})
WebReadDefinition(s, constructor) ==
  LET prototype == Get(s, constructor, SV("prototype")) IN
  IF IsAbrupt(prototype) THEN prototype ELSE IF ~IsObject(Val(prototype)) THEN ThrowTypeError(prototype.s) ELSE
  LET callbacks == WebReadLifecycle(prototype.s, Val(prototype), 1, <<>>) IN IF IsAbrupt(callbacks) THEN callbacks ELSE
  LET observed == IF "attributeChangedCallback" \in DOMAIN Val(callbacks) THEN WebReadStrings(callbacks.s, constructor, SV("observedAttributes"))
                  ELSE Ok(callbacks.s, {}) IN IF IsAbrupt(observed) THEN observed ELSE
  LET disabled == WebReadStrings(observed.s, constructor, SV("disabledFeatures")) IN IF IsAbrupt(disabled) THEN disabled ELSE
  LET associated == Get(disabled.s, constructor, SV("formAssociated")) IN IF IsAbrupt(associated) THEN associated ELSE
  IF ToBooleanValue(Val(associated)) THEN WebStopWhere("a form-associated custom element")
  ELSE Ok(associated.s, [constructor |-> constructor, callbacks |-> Val(callbacks), observed |-> Val(observed), stack |-> <<>>,
                         isShadowless |-> N("shadow") \in Val(disabled), isInternalless |-> N("internals") \in Val(disabled)])
CustomElementRegistry_define(s, this, a) ==
  LET name == a[1].value
      known == WebState(s).definitions
      extends == IF "extends" \in DOMAIN a[3] THEN a[3]["extends"].value ELSE Absent
      local == IF extends = Absent THEN name ELSE extends
      Bad == WebThrow(s, "NotSupportedError")
      read == WebReadDefinition(SetWebState(s, [isDefining |-> TRUE]), a[2])
      s1 == SetWebState(read.s, [isDefining |-> FALSE])
      s2 == SetWebState(s1, [definitions |-> Append(WebState(s1).definitions, [name |-> name, local |-> local] @@ Val(read))])
      isUpgradable(x) == WebIs(s2, x, "Element") /\ WebDefinitionFor(s2, x) = Len(WebState(s2).definitions)
      s3 == WebTryEach(s2, SelectSeq(WebIncludingDescendants(s2, WebState(s2).document), LAMBDA x : isUpgradable(x)))
      promises == WebState(s3).definitionPromises
      waiting == {i \in DOMAIN promises : promises[i].name = name}
      s4 == Call(s3, promises[CHOOSE i \in waiting : TRUE].resolve, Undefined, <<a[2]>>).s
  IN CASE ~IsConstructor(s, a[2]) -> ThrowTypeError(s)
       [] ~WebIsCustomName(name) -> WebThrow(s, "SyntaxError")
       [] \E i \in DOMAIN known : known[i].name = name \/ known[i].constructor = a[2] -> Bad
       [] extends # Absent /\ (WebIsCustomName(local) \/ WebHtmlInterface(local) = "HTMLUnknownElement") -> Bad
       [] WebState(s).isDefining -> Bad
       [] IsAbrupt(read) -> [read EXCEPT !.s = s1]
       [] waiting = {} -> Ok(s3, Undefined)
       [] OTHER -> Ok(SetWebState(s4, [definitionPromises |-> SelectSeq(promises, LAMBDA one : one.name # name)]), Undefined)
WebDefinitionNamed(s, name) ==
  LET known == WebState(s).definitions
      found == {i \in DOMAIN known : known[i].name = name}
  IN IF found = {} THEN Absent ELSE known[CHOOSE i \in found : TRUE].constructor
CustomElementRegistry_get(s, this, a) == LET found == WebDefinitionNamed(s, a[1].value) IN Ok(s, IF found = Absent THEN Undefined ELSE found)
CustomElementRegistry_getName(s, this, a) ==
  LET known == WebState(s).definitions
      found == {i \in DOMAIN known : known[i].constructor = a[1]}
  IN Ok(s, IF found = {} THEN Null ELSE Str(known[CHOOSE i \in found : TRUE].name))
CustomElementRegistry_whenDefined(s, this, a) ==
  LET name == a[1].value
      found == WebDefinitionNamed(s, name)
      promises == WebState(s).definitionPromises
      waiting == {i \in DOMAIN promises : promises[i].name = name}
      cap == NewPromiseCapability(s, Intrinsic(s, "Promise"))
  IN CASE ~WebIsCustomName(name) -> WebThrow(s, "SyntaxError")
       [] found # Absent -> WebResolved(s, found)
       [] waiting # {} -> Ok(s, promises[CHOOSE i \in waiting : TRUE].promise)
       [] OTHER -> Ok(SetWebState(cap.s, [definitionPromises |-> Append(promises, [name |-> name, promise |-> Val(cap).promise, resolve |-> Val(cap).resolve])]),
                      Val(cap).promise)
CustomElementRegistry_upgrade(s, this, a) == Ok(WebTryEach(s, WebIncludingDescendants(s, a[1])), Undefined)
