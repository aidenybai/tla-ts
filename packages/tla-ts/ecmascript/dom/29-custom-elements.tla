\* Custom elements (HTML §4.13). The agent's definitions are those of every registry, each
\* [registry, name, local, constructor, observed, callbacks, isShadowless, isInternalless, isAssociated, stack], whose
\* stack is its construction stack. An element's slot definition is its place there, or 0, state its
\* custom element state where that isn't "undefined" or "uncustomized", queue its reactions, and is
\* its is value. The agent's reactions is the custom element reactions stack, and backup its backup
\* queue.
WebCustomState(s, element) == LET slots == O(s, element).slots IN IF "state" \in DOMAIN slots THEN slots.state ELSE "undefined"
WebIsValue(s, element) == LET slots == O(s, element).slots IN IF "is" \in DOMAIN slots THEN slots.is ELSE Absent
WebDefinitionAt(s, registry, local, is) ==
  LET known == WebState(s).definitions
      found == {i \in DOMAIN known : /\ known[i].registry = registry
                                     /\ known[i].local = local
                                     /\ known[i].name = local \/ (is # Absent /\ known[i].name = is)}
  IN IF known = <<>> \/ registry = Null \/ found = {} THEN 0 ELSE CHOOSE i \in found : TRUE
WebDefinitionFor(s, element) ==
  LET slots == O(s, element).slots
  IN IF WebState(s).definitions = <<>> \/ slots.ns # WebHtmlNamespace THEN 0
     ELSE WebDefinitionAt(s, WebRegistryOf(s, element), slots.local, WebIsValue(s, element))

\* Registries (§4.13.4). A document's slot registry is its registry. An element or a shadow root has
\* one, a registry or Null, where it isn't its document's global registry, and isKept where a null
\* registry stays null. A CustomElementRegistry's slot documents is its scoped document set.
WebNewRegistry(s, isScoped) ==
  WebAlloc(s, "CustomElementRegistry", [isScoped |-> isScoped, isDefining |-> FALSE, promises |-> <<>>, documents |-> <<>>])
WebIsScoped(s, registry) == registry # Null /\ O(s, registry).slots.isScoped
WebOwnRegistry(s, node) == LET slots == O(s, node).slots IN IF "registry" \in DOMAIN slots THEN slots.registry ELSE Absent
WebDocumentRegistry(s, doc) == LET own == WebOwnRegistry(s, doc) IN IF own = Absent THEN Null ELSE own
WebGlobalRegistry(s, doc) == LET registry == WebDocumentRegistry(s, doc) IN IF WebIsScoped(s, registry) THEN Null ELSE registry
WebRegistryOf(s, node) ==
  LET own == WebOwnRegistry(s, node)
      doc == O(s, node).slots.doc
  IN IF own # Absent THEN own ELSE IF node = doc THEN Null ELSE WebGlobalRegistry(s, doc)
WebIsKept(s, node) == LET slots == O(s, node).slots IN "isKept" \in DOMAIN slots /\ slots.isKept
\* The registry slot of a node in a document, for a registry.
WebRegistrySlot(s, doc, registry) == IF registry = WebGlobalRegistry(s, doc) THEN <<>> ELSE [registry |-> registry]
\* A node's registry after its document changed (DOM §4.5).
WebAdoptRegistry(s, node, old, doc) ==
  LET explicit == WebOwnRegistry(s, node)
      own == IF explicit = Absent THEN WebGlobalRegistry(s, old) ELSE explicit
      parent == WebLink(s, node, "parent")
      isLoose == parent = Null \/ ~(WebIs(s, parent, "Element") \/ WebIsShadowRoot(s, parent))
      above == WebRegistryOf(s, parent)
      isNull == own = Null /\ ~isLoose /\ (above = Null \/ WebIsScoped(s, above))
  IN IF ~(WebIs(s, node, "Element") \/ WebIsShadowRoot(s, node)) \/ WebIsScoped(s, own) THEN s
     ELSE IF WebIsKept(s, node) THEN IF explicit = Absent THEN SetSlots(s, node, [registry |-> own]) ELSE s
     ELSE IF isNull /\ WebGlobalRegistry(s, doc) # Null THEN SetSlots(s, node, [registry |-> Null])
     ELSE IF explicit = Absent \/ isNull THEN s ELSE SetSlots(s, node, [registry |-> Absent])
WebInheritedRegistry(s, element) ==
  LET parent == WebLink(s, element, "parent")
      isLoose == parent = Null \/ (WebIs(s, parent, "DocumentFragment") /\ ~WebIsShadowRoot(s, parent))
  IN WebRegistryOf(s, IF isLoose THEN O(s, element).slots.doc ELSE parent)
CustomElementRegistry_new(s, this, a) ==
  Ok(SetWebState(SetSlots(s, this, [isScoped |-> TRUE, isDefining |-> FALSE, promises |-> <<>>, documents |-> <<>>]), [hasScoped |-> TRUE]), this)
\* Notes the documents that a scoped registry's elements are in.
WebNoteScoped(s, nodes) ==
  IF nodes = <<>> THEN s ELSE
  LET node == Head(nodes)
      registry == IF WebIs(s, node, "Element") \/ WebIsShadowRoot(s, node) THEN WebRegistryOf(s, node) ELSE Null
      doc == O(s, node).slots.doc
      known == O(s, registry).slots.documents
  IN WebNoteScoped(IF ~WebIsScoped(s, registry) THEN s ELSE IF doc \in Range(known) THEN s ELSE SetSlots(s, registry, [documents |-> Append(known, doc)]), Tail(nodes))
CustomElementRegistry_initialize(s, this, a) ==
  LET root == a[1]
      doc == O(s, root).slots.doc
      isRoot == (root = doc \/ WebIsShadowRoot(s, root)) /\ WebRegistryOf(s, root) = Null
      s1 == IF isRoot THEN SetSlots(s, root, [registry |-> this, isKept |-> FALSE]) ELSE s
      nodes == SelectSeq(WebInclusiveDescendants(s1, root), LAMBDA x : WebIs(s1, x, "Element"))
  IN IF ~WebIsScoped(s, this) /\ (root = doc \/ WebDocumentRegistry(s, doc) # this) THEN WebThrow(s, "NotSupportedError")
     ELSE Ok(WebInitializeEach(s1, this, nodes, [i \in DOMAIN nodes |-> WebRegistryOf(s, nodes[i])]), Undefined)
WebInitializeEach(s, registry, nodes, old) ==
  IF nodes = <<>> THEN s ELSE
  LET node == Head(nodes)
      s1 == IF Head(old) = Null THEN SetSlots(s, node, [registry |-> registry, isKept |-> FALSE]) ELSE s
      s2 == IF WebIsScoped(s, registry) THEN WebNoteScoped(s1, <<node>>) ELSE s1
  IN WebInitializeEach(IF WebRegistryOf(s1, node) = registry THEN WebTryUpgrade(s2, node) ELSE s1, registry, Tail(nodes), Tail(old))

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
      r == WebLeaveScript(IF reaction.kind = "upgrade" THEN WebUpgrade(s1, element, reaction.definition) ELSE Call(LoafCallback(s1, reaction.callback, N("Function")), reaction.callback, element, reaction.args))
  IN IF queue = <<>> THEN s ELSE WebInvokeFor(IF r.c.type = "throw" THEN WebReportFor(r.s, IF reaction.kind = "upgrade" THEN WebState(s).definitions[reaction.definition].constructor ELSE reaction.callback, r.c.value) ELSE r.s, element)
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
  IF nodes = <<>> THEN s ELSE WebCallbackEach(IF WebCustomState(s, Head(nodes)) = "custom" THEN WebEnqueueCallback(s, Head(nodes), name, args) ELSE s, Tail(nodes), name, args)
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

\* Runs a definition's constructor, for which the agent's constructing gives its registry.
WebConstructScript(s, definition, registry) ==
  LET old == WebState(s).constructing
      s1 == SetWebState(s, [constructing |-> IF registry = Null THEN SelectSeq(old, LAMBDA x : x.constructor # definition.constructor)
                                             ELSE <<[constructor |-> definition.constructor, registry |-> registry]>> \o old])
      r == Construct(WebEnterScript(s1), definition.constructor, <<>>, definition.constructor)
  IN WebLeaveScript([r EXCEPT !.s = SetWebState(@, [constructing |-> old])])
\* Upgrades an element (§4.13.5).
WebUpgrade(s, element, i) ==
  LET slots == O(s, element).slots
      s1 == WebUpgradeAttrs(SetSlots(s, element, [definition |-> i, state |-> "failed"]), element, slots.attrs)
      s2 == IF WebIsConnected(s1, element) THEN WebEnqueueCallback(s1, element, "connectedCallback", <<>>) ELSE s1
      s3 == WebPushConstruction(s2, i, element)
      made == IF WebState(s).definitions[i].isShadowless /\ WebShadowOf(s, element) # Null THEN WebThrow(s3, "NotSupportedError")
              ELSE WebConstructScript(SetSlots(s3, element, [state |-> "precustomized"]), WebState(s).definitions[i], WebRegistryOf(s3, element))
      r == IF ~IsAbrupt(made) /\ Val(made) # element THEN ThrowTypeError(made.s) ELSE made
      s4 == WebPopConstruction(r.s, i)
  IN IF WebCustomState(s, element) # "undefined" THEN Ok(s, Undefined)
     ELSE IF IsAbrupt(r) THEN [r EXCEPT !.s = SetSlots(s4, element, [definition |-> 0, state |-> "failed", queue |-> <<>>])]
     ELSE Ok(IF WebIsAssociated(s4, element) THEN WebNoteAssociated(SetSlots(s4, element, [state |-> "custom"]), element) ELSE SetSlots(s4, element, [state |-> "custom"]), Undefined)
WebUpgradeAttrs(s, element, attrs) ==
  IF attrs = <<>> THEN s
  ELSE LET attr == Head(attrs)
       IN WebUpgradeAttrs(WebEnqueueCallback(s, element, "attributeChangedCallback", <<Str(attr.local), Null, Str(attr.value), attr.ns>>), element, Tail(attrs))

\* Creates an element (DOM §4.9), whose is value is Absent for null. isNow is the standard's
\* synchronousCustomElements, and wanted its registry, Absent for the default.
WebCreateElement(s, doc, ns, prefix, local, is, isNow, wanted) ==
  LET registry == IF wanted = Absent THEN WebDocumentRegistry(s, doc) ELSE wanted
      i == IF ns # WebHtmlNamespace THEN 0 ELSE WebDefinitionAt(s, registry, local, is)
      made == WebNewElement(s, doc, ns, prefix, local)
      element == made.v
      extra == WebRegistrySlot(s, doc, registry) @@ (IF is = Absent THEN <<>> ELSE [is |-> is])
      s1 == IF extra = <<>> THEN made.s ELSE SetSlots(made.s, element, extra)
      upgraded == WebUpgrade(s1, element, i)
      isBuiltin == WebState(s).definitions[i].name # local
  IN CASE i = 0 -> [s |-> s1, v |-> element]
       [] ~isNow -> [s |-> WebEnqueueReaction(s1, element, [kind |-> "upgrade", definition |-> i]), v |-> element]
       [] isBuiltin -> [s |-> IF IsAbrupt(upgraded) THEN WebReportFor(upgraded.s, WebState(s).definitions[i].constructor, upgraded.c.value) ELSE upgraded.s, v |-> element]
       [] OTHER -> WebConstructNow(s, doc, prefix, local, WebState(s).definitions[i], WebRegistrySlot(s, doc, registry))
WebConstructNow(s, doc, prefix, local, definition, extra) ==
  LET made == WebConstructScript(s, definition, definition.registry)
      element == Val(made)
      slots == O(made.s, element).slots
      isWell == slots.attrs = <<>> /\ slots.first = Null /\ slots.parent = Null /\ slots.doc = doc /\ slots.local = local
      r == IF IsAbrupt(made) THEN made ELSE IF ~WebIs(made.s, element, "HTMLElement") THEN ThrowTypeError(made.s)
           ELSE IF isWell THEN made ELSE WebThrow(made.s, "NotSupportedError")
      name == IF prefix = Null THEN local ELSE prefix.value \o <<58>> \o local
      reported == WebReportFor(r.s, definition.constructor, r.c.value)
  IN IF IsAbrupt(r)
     THEN WebNewNode(reported, "HTMLUnknownElement", doc, [ns |-> WebHtmlNamespace, prefix |-> prefix, local |-> local, name |-> name, attrs |-> <<>>, state |-> "failed"] @@ extra)
     ELSE [s |-> SetSlots(made.s, element, [prefix |-> prefix, name |-> name] @@ extra), v |-> element]
\* The constructor of an element interface (HTML §3.2.3).
WebHtmlConstructor(s, f, name, nt) ==
  LET known == WebState(s).definitions
      running == SelectSeq(WebState(s).constructing, LAMBDA x : x.constructor = nt)
      doc == WebPage(s).document
      registry == IF running = <<>> THEN WebDocumentRegistry(s, doc) ELSE running[1].registry
      found == {j \in DOMAIN known : known[j].constructor = nt /\ known[j].registry = registry}
      i == CHOOSE j \in found : TRUE
      definition == known[i]
      isBuiltin == definition.name # definition.local
      n == Len(definition.stack)
      proto == GetPrototypeFromConstructor(s, nt, "Web" \o name \o "Prototype")
      made == WebNewElement(proto.s, doc, WebHtmlNamespace, Null, definition.local)
      element == IF n = 0 THEN made.v ELSE definition.stack[n]
      s1 == IF n = 0 THEN SetSlots(made.s, element, [definition |-> i, state |-> "custom"] @@ WebRegistrySlot(s, doc, registry) @@ (IF isBuiltin THEN [is |-> definition.name] ELSE <<>>)) ELSE proto.s
      now == WebState(s1).definitions
      s2 == IF n = 0 THEN s1 ELSE SetWebState(s1, [definitions |-> [now EXCEPT ![i].stack[n] = Absent]])
      placed == SetPrototypeOf(s2, element, Val(proto))
  IN CASE nt = Undefined \/ nt = f \/ found = {} -> ThrowTypeError(s)
       [] IF isBuiltin THEN WebHtmlInterface(definition.local) # name ELSE name # "HTMLElement" -> ThrowTypeError(s)
       [] IsAbrupt(proto) -> proto
       [] element = Absent -> ThrowTypeError(proto.s)
       [] OTHER -> IF IsAbrupt(placed) THEN placed ELSE Ok(placed.s, element)

\* The members of a registry (§4.13.4).
Window_get_customElements(s, this) == Ok(s, WebDocumentRegistry(s, WebPage(s).document))
Element_get_customElementRegistry(s, this) == Ok(s, WebRegistryOf(s, this))
DocumentOrShadowRoot_get_customElementRegistry(s, this) == Ok(s, WebRegistryOf(s, this))
WebLifecycle ==
  <<<<"connectedCallback", SV("connectedCallback")>>, <<"disconnectedCallback", SV("disconnectedCallback")>>,
    <<"connectedMoveCallback", SV("connectedMoveCallback")>>, <<"adoptedCallback", SV("adoptedCallback")>>,
    <<"attributeChangedCallback", SV("attributeChangedCallback")>>>>
WebFormLifecycle ==
  <<<<"formAssociatedCallback", SV("formAssociatedCallback")>>, <<"formResetCallback", SV("formResetCallback")>>, <<"formDisabledCallback", SV("formDisabledCallback")>>,
    <<"formStateRestoreCallback", SV("formStateRestoreCallback")>>>>
WebReadLifecycle(s, prototype, names, i, acc) ==
  IF i > Len(names) THEN Ok(s, acc) ELSE
  LET r == Get(s, prototype, names[i][2]) IN
  IF IsAbrupt(r) THEN r ELSE IF Val(r) = Undefined THEN WebReadLifecycle(r.s, prototype, names, i + 1, acc)
  ELSE IF ~IsCallable(r.s, Val(r)) THEN ThrowTypeError(r.s) ELSE WebReadLifecycle(r.s, prototype, names, i + 1, (names[i][1] :> Val(r)) @@ acc)
WebReadStrings(s, constructor, key) ==
  LET v == Get(s, constructor, key)
      r == WebConvert(v.s, Val(v), [k |-> "sequence", t |-> [k |-> "DOMString", isNullEmpty |-> FALSE]])
  IN IF IsAbrupt(v) THEN v ELSE IF Val(v) = Undefined THEN Ok(v.s, {}) ELSE IF IsAbrupt(r) THEN r ELSE Ok(r.s, {Val(r)[i].value : i \in DOMAIN Val(r)})
WebReadDefinition(s, constructor) ==
  LET prototype == Get(s, constructor, SV("prototype")) IN
  IF IsAbrupt(prototype) THEN prototype ELSE IF ~IsObject(Val(prototype)) THEN ThrowTypeError(prototype.s) ELSE
  LET callbacks == WebReadLifecycle(prototype.s, Val(prototype), WebLifecycle, 1, <<>>) IN IF IsAbrupt(callbacks) THEN callbacks ELSE
  LET observed == IF "attributeChangedCallback" \in DOMAIN Val(callbacks) THEN WebReadStrings(callbacks.s, constructor, SV("observedAttributes"))
                  ELSE Ok(callbacks.s, {}) IN IF IsAbrupt(observed) THEN observed ELSE
  LET disabled == WebReadStrings(observed.s, constructor, SV("disabledFeatures")) IN IF IsAbrupt(disabled) THEN disabled ELSE
  LET associated == Get(disabled.s, constructor, SV("formAssociated")) IN IF IsAbrupt(associated) THEN associated ELSE
  LET isAssociated == ToBooleanValue(Val(associated))
      forms == IF isAssociated THEN WebReadLifecycle(associated.s, Val(prototype), WebFormLifecycle, 1, <<>>) ELSE Ok(associated.s, <<>>)
  IN IF IsAbrupt(forms) THEN forms
  ELSE Ok(IF isAssociated THEN SetWebState(forms.s, [hasAssociated |-> TRUE, hasForms |-> TRUE]) ELSE forms.s, [constructor |-> constructor, isAssociated |-> isAssociated, callbacks |-> Val(callbacks) @@ Val(forms), observed |-> Val(observed), stack |-> <<>>,
                         isShadowless |-> N("shadow") \in Val(disabled), isInternalless |-> N("internals") \in Val(disabled)])
WebDefinitionsOf(s, registry) == SelectSeq(WebState(s).definitions, LAMBDA x : x.registry = registry)
WebUpgradeIn(s, registry, documents, i) ==
  IF documents = <<>> THEN s ELSE
  LET doc == Head(documents)
      nodes == SelectSeq(WebIncludingDescendants(s, doc), LAMBDA x : WebIs(s, x, "Element") /\ WebDefinitionFor(s, x) = i)
  IN WebUpgradeIn(WebTryEach(s, nodes), registry, Tail(documents), i)
CustomElementRegistry_define(s, this, a) ==
  LET name == a[1].value
      slots == O(s, this).slots
      known == WebDefinitionsOf(s, this)
      extends == IF "extends" \in DOMAIN a[3] THEN a[3]["extends"].value ELSE Absent
      local == IF extends = Absent THEN name ELSE extends
      Bad == WebThrow(s, "NotSupportedError")
      read == WebReadDefinition(SetSlots(s, this, [isDefining |-> TRUE]), a[2])
      s1 == SetSlots(read.s, this, [isDefining |-> FALSE])
      s2 == SetWebState(s1, [definitions |-> Append(WebState(s1).definitions, [registry |-> this, name |-> name, local |-> local] @@ Val(read))])
      documents == IF slots.isScoped THEN O(s2, this).slots.documents ELSE <<WebPage(s2).document>>
      s3 == WebUpgradeIn(s2, this, documents, Len(WebState(s2).definitions))
      promises == O(s3, this).slots.promises
      waiting == {i \in DOMAIN promises : promises[i].name = name}
      s4 == Call(s3, promises[CHOOSE i \in waiting : TRUE].resolve, Undefined, <<a[2]>>).s
  IN CASE ~IsConstructor(s, a[2]) -> ThrowTypeError(s)
       [] ~WebIsCustomName(name) -> WebThrow(s, "SyntaxError")
       [] \E i \in DOMAIN known : known[i].name = name \/ known[i].constructor = a[2] -> Bad
       [] extends # Absent /\ (slots.isScoped \/ WebIsCustomName(local) \/ WebHtmlInterface(local) = "HTMLUnknownElement") -> Bad
       [] slots.isDefining -> Bad
       [] IsAbrupt(read) -> [read EXCEPT !.s = s1]
       [] waiting = {} -> Ok(s3, Undefined)
       [] OTHER -> Ok(SetSlots(s4, this, [promises |-> SelectSeq(promises, LAMBDA one : one.name # name)]), Undefined)
WebDefinitionNamed(s, registry, name) ==
  LET found == SelectSeq(WebDefinitionsOf(s, registry), LAMBDA x : x.name = name) IN IF found = <<>> THEN Absent ELSE found[1].constructor
CustomElementRegistry_get(s, this, a) ==
  LET found == WebDefinitionNamed(s, this, a[1].value) IN Ok(s, IF found = Absent THEN Undefined ELSE found)
CustomElementRegistry_getName(s, this, a) ==
  LET found == SelectSeq(WebDefinitionsOf(s, this), LAMBDA x : x.constructor = a[1]) IN Ok(s, IF found = <<>> THEN Null ELSE Str(found[1].name))
CustomElementRegistry_whenDefined(s, this, a) ==
  LET name == a[1].value
      found == WebDefinitionNamed(s, this, name)
      promises == O(s, this).slots.promises
      waiting == SelectSeq(promises, LAMBDA one : one.name = name)
      cap == NewPromiseCapability(s, Intrinsic(s, "Promise"))
  IN CASE ~WebIsCustomName(name) -> WebThrow(s, "SyntaxError")
       [] found # Absent -> WebResolved(s, found)
       [] waiting # <<>> -> Ok(s, waiting[1].promise)
       [] OTHER -> Ok(SetSlots(cap.s, this, [promises |-> Append(promises, [name |-> name, promise |-> Val(cap).promise, resolve |-> Val(cap).resolve])]),
                      Val(cap).promise)
CustomElementRegistry_upgrade(s, this, a) == Ok(WebTryEach(s, SelectSeq(WebIncludingDescendants(s, a[1]), LAMBDA node : WebRegistryOf(s, node) = this)), Undefined)
