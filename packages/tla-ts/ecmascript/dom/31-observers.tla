\* Mutation observers (DOM §4.3). A node's slot observers is its registered observer list, each
\* [observer, options, source], where source is Null, or for a transient one the node that the
\* observer it comes from is registered on. The agent's hasObservers is FALSE until a script
\* observes a node, and pendingObservers is a set.
WebObservers(s, node) == LET slots == O(s, node).slots IN IF "observers" \in DOMAIN slots THEN slots.observers ELSE <<>>
WebHasOption(options, name) == name \in DOMAIN options /\ options[name] = True

\* A change of a node, of which each kind gives some parts.
WebMutation == [name |-> Null, ns |-> Null, old |-> Null, added |-> <<>>, removed |-> <<>>, prev |-> Null, next |-> Null]
WebQueueTree(s, target, added, removed, prev, next) ==
  WebQueueRecord(s, "childList", target, [WebMutation EXCEPT !.added = added, !.removed = removed, !.prev = prev, !.next = next])
\* A document's slot changes counts its changes once the agent's hasIterators says that an XPath result iterates.
WebCountChange(s, target) ==
  LET doc == IF WebIs(s, target, "Document") THEN target ELSE O(s, target).slots.doc IN SetSlots(s, doc, [changes |-> WebSlotOr(s, doc, "changes", 0) + 1])
WebQueueRecord(from, type, target, change) ==
  LET s == IF WebState(from).hasIterators THEN WebCountChange(from, target) ELSE from IN
  IF ~WebState(s).hasObservers THEN s ELSE
  LET interested == WebInterested(s, target, target, type, change, <<>>) IN
  IF interested = <<>> THEN s ELSE WebQueueNotify(WebEnqueueRecords(s, interested, type, target, change, 1))
\* The observers of a node's change with the old value that each gets, in the order of the node's ancestors.
WebInterested(s, node, target, type, change, acc) ==
  IF node = Null THEN acc
  ELSE WebInterested(s, O(s, node).slots.parent, target, type, change, WebInterestedAt(WebObservers(s, node), node = target, type, change, 1, acc))
WebInterestedAt(registered, isTarget, type, change, i, acc) ==
  IF i > Len(registered) THEN acc ELSE
  LET observer == registered[i].observer
      options == registered[i].options
      isWatched == /\ isTarget \/ WebHasOption(options, "subtree")
                   /\ WebHasOption(options, type)
                   /\ (type = "attributes" /\ "attributeFilter" \in DOMAIN options) => (change.ns = Null /\ change.name \in Range(options.attributeFilter))
      old == IF \/ type = "attributes" /\ WebHasOption(options, "attributeOldValue")
                \/ type = "characterData" /\ WebHasOption(options, "characterDataOldValue") THEN change.old ELSE Null
      known == {j \in DOMAIN acc : acc[j].observer = observer}
      next == IF ~isWatched THEN acc
              ELSE IF known = {} THEN Append(acc, [observer |-> observer, old |-> old])
              ELSE IF old = Null THEN acc ELSE [acc EXCEPT ![CHOOSE j \in known : TRUE].old = old]
  IN WebInterestedAt(registered, isTarget, type, change, i + 1, next)
WebEnqueueRecords(s, interested, type, target, change, i) ==
  IF i > Len(interested) THEN s ELSE
  LET observer == interested[i].observer
      record == WebAlloc(s, "MutationRecord", [change EXCEPT !.old = interested[i].old] @@ [type |-> type, target |-> target])
      s1 == SetSlots(record.s, observer, [records |-> Append(O(record.s, observer).slots.records, record.v)])
  IN WebEnqueueRecords(SetWebState(s1, [pendingObservers |-> WebState(s1).pendingObservers \cup {observer}]), interested, type, target, change, i + 1)
WebQueueNotify(s) ==
  IF WebState(s).isNotifyQueued THEN s ELSE EnqueueJob(SetWebState(s, [isNotifyQueued |-> TRUE]), [kind |-> "observers"])

\* Notifies the pending observers, in the order that they were created.
WebNotifyObservers(s) ==
  LET s1 == SetWebState(s, [isNotifyQueued |-> FALSE, pendingObservers |-> {}, signals |-> <<>>])
  IN WebFireSlots(WebNotifyEach(s1, WebState(s).pendingObservers), WebState(s).signals)
WebNotifyEach(s, pending) ==
  IF pending = {} THEN s ELSE
  LET observer == CHOOSE first \in pending : \A other \in pending : first.id <= other.id
      records == O(s, observer).slots.records
      s1 == WebDropTransient(SetSlots(s, observer, [records |-> <<>>]), observer)
  IN IF records = <<>> THEN WebNotifyEach(s1, pending \ {observer}) ELSE
     LET array == CreateArrayFromList(s1, records)
         r == Call(LoafCallback(array.s, O(s, observer).slots.callback, N("MutationCallback")), O(s, observer).slots.callback, observer, <<Val(array), observer>>)
     IN WebNotifyEach(IF r.c.type = "throw" THEN WebReportFor(r.s, O(s, observer).slots.callback, r.c.value) ELSE r.s, pending \ {observer})

\* Transient registered observers, which follow a node that leaves an observed subtree.
WebAddTransient(s, node, ancestor) ==
  IF ancestor = Null THEN s ELSE
  WebAddTransient(WebAddTransientFrom(s, node, ancestor, WebObservers(s, ancestor)), node, O(s, ancestor).slots.parent)
WebAddTransientFrom(s, node, ancestor, registered) ==
  IF registered = <<>> THEN s ELSE
  LET from == Head(registered)
      source == IF from.source = Null THEN ancestor ELSE from.source
      list == WebObservers(s, node)
      isKnown == \E i \in DOMAIN list : list[i].observer = from.observer /\ list[i].source = source
      s1 == SetSlots(s, node, [observers |-> Append(list, [from EXCEPT !.source = source])])
      s2 == SetSlots(s1, from.observer, [transients |-> Append(O(s1, from.observer).slots.transients, node)])
      s3 == SetWebState(s2, [pendingObservers |-> WebState(s2).pendingObservers \cup {from.observer}])
  IN WebAddTransientFrom(IF ~WebHasOption(from.options, "subtree") \/ isKnown THEN s ELSE WebQueueNotify(s3), node, ancestor, Tail(registered))
WebDropTransient(s, observer) ==
  SetSlots(WebDropObserver(s, O(s, observer).slots.transients, observer, Null), observer, [transients |-> <<>>])
\* Removes an observer's registered observers from each node: every one where source is Absent, the
\* transient ones where it is Null, and otherwise the transient ones of that source.
WebDropObserver(s, nodes, observer, source) ==
  IF nodes = <<>> THEN s ELSE
  LET kept == SelectSeq(WebObservers(s, Head(nodes)), LAMBDA one :
                one.observer # observer \/ (source # Absent /\ (one.source = Null \/ (source # Null /\ one.source # source))))
  IN WebDropObserver(SetSlots(s, Head(nodes), [observers |-> kept]), Tail(nodes), observer, source)

MutationObserver_new(s, this, a) ==
  Ok(SetSlots(s, this, [callback |-> a[1], nodes |-> <<>>, transients |-> <<>>, records |-> <<>>]), this)
MutationObserver_observe(s, this, a) ==
  LET target == a[1]
      Given(name) == name \in DOMAIN a[2]
      attributes == IF ~Given("attributes") /\ (Given("attributeOldValue") \/ Given("attributeFilter")) THEN [attributes |-> True] ELSE <<>>
      characterData == IF ~Given("characterData") /\ Given("characterDataOldValue") THEN [characterData |-> True] ELSE <<>>
      options == attributes @@ characterData @@ a[2]
      Wants(name) == WebHasOption(options, name)
      list == WebObservers(s, target)
      known == {i \in DOMAIN list : list[i].observer = this /\ list[i].source = Null}
  IN IF \/ ~Wants("childList") /\ ~Wants("attributes") /\ ~Wants("characterData")
        \/ ~Wants("attributes") /\ (Wants("attributeOldValue") \/ Given("attributeFilter"))
        \/ ~Wants("characterData") /\ Wants("characterDataOldValue") THEN ThrowTypeError(s)
     ELSE IF known = {} THEN
       LET s1 == SetSlots(s, target, [observers |-> Append(list, [observer |-> this, options |-> options, source |-> Null])])
       IN Ok(SetWebState(SetSlots(s1, this, [nodes |-> Append(O(s1, this).slots.nodes, target)]), [hasObservers |-> TRUE]), Undefined)
     ELSE
       LET s1 == WebDropObserver(s, O(s, this).slots.transients, this, target)
           kept == WebObservers(s1, target)
           at == CHOOSE i \in DOMAIN kept : kept[i].observer = this /\ kept[i].source = Null
       IN Ok(SetSlots(s1, target, [observers |-> [kept EXCEPT ![at].options = options]]), Undefined)
MutationObserver_disconnect(s, this, a) ==
  LET s1 == WebDropObserver(s, O(s, this).slots.nodes, this, Absent)
  IN Ok(SetSlots(WebDropTransient(s1, this), this, [nodes |-> <<>>, records |-> <<>>]), Undefined)
MutationObserver_takeRecords(s, this, a) ==
  CreateArrayFromList(SetSlots(s, this, [records |-> <<>>]), O(s, this).slots.records)

MutationRecord_get_type(s, this) ==
  LET type == O(s, this).slots.type IN
  Ok(s, CASE type = "attributes" -> SV("attributes") [] type = "characterData" -> SV("characterData") [] OTHER -> SV("childList"))
MutationRecord_get_target(s, this) == Ok(s, O(s, this).slots.target)
MutationRecord_get_addedNodes(s, this) == WebSame(s, this, "addedList", "NodeList", [root |-> this, filter |-> [kind |-> "static", nodes |-> O(s, this).slots.added]])
MutationRecord_get_removedNodes(s, this) == WebSame(s, this, "removedList", "NodeList", [root |-> this, filter |-> [kind |-> "static", nodes |-> O(s, this).slots.removed]])
MutationRecord_get_previousSibling(s, this) == Ok(s, O(s, this).slots.prev)
MutationRecord_get_nextSibling(s, this) == Ok(s, O(s, this).slots.next)
MutationRecord_get_attributeName(s, this) == Ok(s, O(s, this).slots.name)
MutationRecord_get_attributeNamespace(s, this) == Ok(s, O(s, this).slots.ns)
MutationRecord_get_oldValue(s, this) == Ok(s, O(s, this).slots.old)
