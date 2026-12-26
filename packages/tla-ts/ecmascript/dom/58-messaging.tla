\* Cross-document and channel messaging (HTML §9.3 to §9.6). The agent's ports holds each port's
\* state by its number, [peer, object, page, queue, isEnabled], where peer is 0 for a port without
\* one, object the MessagePort that stands for it and queue the messages it hasn't had. The agent's
\* channels holds the open BroadcastChannels in the order that they were made.
\* What a message's event has of the origin that sent it: its text, and for Origin.from() the origin itself.
WebSentFrom(url) == [origin |-> Str(WebWriteOrigin(url)), sender |-> url]
WebFrozenArray(s, values) == LET array == CreateArrayFromList(s, values) IN Ok(SetIntegrityLevel(array.s, Val(array), "frozen").s, Val(array))
WebFireMessage(s, target, message, fields) ==
  LET r == WebDeserializeWith(s, message)
      ports == SelectSeq(Val(r).transferred, LAMBDA v : WebIs(r.s, v, "MessagePort"))
  IN IF IsAbrupt(r) THEN WebFireWith(r.s, target, "MessageEvent", N("messageerror"), fields).s ELSE WebFireWith(r.s, target, "MessageEvent", N("message"), [data |-> Val(r).value, ports |-> ports] @@ fields).s
\* The page whose script runs the current built-in function.
WebCallingPage(s) == WebCallerOf(s, s.callers)
WebCallerOf(s, frame) ==
  IF frame = Null THEN WebState(s).scriptPage
  ELSE IF "f" \notin DOMAIN frame THEN WebState(s).scriptPage
  ELSE IF O(s, frame.f).class = "function" THEN O(s, frame.f).slots.realm ELSE WebCallerOf(s, frame.next)
WebOptionsOrTarget(v, transfer) ==
  IF v = Absent THEN [origin |-> N("/"), transfer |-> <<>>, delegate |-> Null]
  ELSE IF "type" \in DOMAIN v THEN [origin |-> v.value, transfer |-> IF transfer = Absent THEN <<>> ELSE transfer, delegate |-> Null]
  ELSE [origin |-> v["targetOrigin"].value, transfer |-> WebTransferOf(v), delegate |-> WebFieldOr(v, "delegate", Null)]
Window_postMessage(s, this, a) == WebInPage(s, WebHomeOfWindow(s, this), LAMBDA t : WebPostTo(t, a, s.realmId))
WebHomeOfWindow(s, this) == LET id == WebPageOf(s, this) IN IF id = 0 THEN s.realmId ELSE id
\* Posts to the current page. What goes wrong is thrown in the realm of the function that a script called.
WebPostTo(s, a, thrower) ==
  LET options == WebOptionsOrTarget(a[2], IF Len(a) > 2 THEN a[3] ELSE Absent)
      from == WebCallingPage(s)
      caller == EnterRealm(s, from)
      parsed == WebParseUrl(options.origin, Empty)
      delegate == options.delegate
      isKnown == IF delegate = Null THEN TRUE ELSE delegate.value \in UserDelegates
      mayDelegate == IF delegate = Null THEN TRUE ELSE PolicyAllows(s, s.realmId, delegate.value) /\ options.origin # N("*") /\ UserIsActive(s, from)
      spent == IF delegate = Null THEN s ELSE UserConsume(s, from)
      message == WebInPage(spent, thrower, LAMBDA t : WebSerializeWith(t, a[1], options.transfer))
      wanted == WebWriteOrigin(parsed.url)
      isWanted == options.origin = N("*") \/ (IF options.origin = N("/") THEN NavSameOrigin(WebOriginUrl(caller), WebOriginUrl(s)) ELSE wanted = WebWriteOrigin(WebOriginUrl(s)) /\ wanted # N("null"))
      task == [kind |-> "message", target |-> Intrinsic(s, "GlobalObject"), message |-> Val(message), isWanted |-> isWanted, delegate |-> options.delegate,
               fields |-> [source |-> WebProxy(s, from)] @@ WebSentFrom(WebOriginUrl(caller))]
      \* Browsers fire load in the task that ends a document, before what the document has posted gets there.
      delay == IF WebPageAt(s, from).worker = Absent /\ WebPageAt(s, from).document # Null /\ ~WebPageAt(s, from).isLoaded /\ from # s.realmId THEN 1 ELSE 0
      sent == WebAddTimer(message.s, NumFromInt(delay), task)
      IsEarlier(timer) == IF timer.task.kind = "message" THEN timer.task.target = task.target /\ timer.task.fields.source = task.fields.source ELSE FALSE
      earlier == SelectSeq(WebState(message.s).tasks, IsEarlier)
      last == IF earlier = <<>> THEN 0 ELSE earlier[Len(earlier)].at
      isHeld == last > WebState(message.s).time + delay
  IN IF options.origin \notin {N("/"), N("*")} /\ ~parsed.ok THEN WebThrowIn(s, thrower, "SyntaxError")
     ELSE IF ~isKnown THEN WebThrowIn(s, thrower, "NotSupportedError") ELSE IF ~mayDelegate THEN WebThrowIn(s, thrower, "NotAllowedError")
     ELSE IF IsAbrupt(message) THEN message ELSE Ok(IF isHeld THEN WebAddTimerAt(message.s, last, task).s ELSE sent.s, Undefined)
WebThrowIn(s, page, name) == WebInPage(s, page, LAMBDA t : WebThrow(t, name))
WebRunMessage(s, task) ==
  LET delegate == WebFieldOr(task, "delegate", Null)
      s1 == IF delegate = Null THEN s ELSE SetWebPage(s, [delegated |-> Append(UserWithout(s, s.realmId, delegate.value), <<delegate.value, WebState(s).time>>)])
  IN IF task.isWanted THEN WebFireMessage(s1, task.target, task.message, task.fields) ELSE s
MessageEvent_get_source(s, this) == WebEventGet(s, this, "source", Null)
\* The array is made where a script first reads it.
MessageEvent_get_ports(s, this) ==
  LET slots == O(s, this).slots
      made == WebFrozenArray(s, IF "ports" \in DOMAIN slots.init THEN slots.init["ports"] ELSE <<>>)
  IN IF "ports" \in DOMAIN slots /\ slots.ports # Absent THEN Ok(s, slots.ports) ELSE Ok(SetSlots(made.s, this, [ports |-> Val(made)]), Val(made))
MessageEvent_initMessageEvent(s, this, a) ==
  LET slots == O(s, this).slots
      init == [data |-> a[4], origin |-> a[5], lastEventId |-> a[6], source |-> a[7], ports |-> a[8]] @@ slots.init
  IN IF slots.isDispatched THEN Ok(s, Undefined)
     ELSE Ok(SetSlots(Event_initEvent(s, this, <<a[1], a[2], a[3]>>).s, this, [init |-> init, ports |-> Absent]), Undefined)

WebPorts(s) == WebState(s).ports
WebPutPort(s, id, port) == SetWebState(s, [ports |-> (id :> port) @@ WebPorts(s)])
WebNewPort(s, id, peer) ==
  LET made == WebAlloc(s, "MessagePort", [port |-> id, detached |-> FALSE, listeners |-> <<>>, handlers |-> <<>>])
  IN [s |-> WebPutPort(made.s, id, [peer |-> peer, object |-> made.v, page |-> s.realmId, queue |-> <<>>, isEnabled |-> FALSE, sink |-> Absent]), v |-> made.v]
WebReceivePort(s, id) ==
  LET made == WebAlloc(s, "MessagePort", [port |-> id, detached |-> FALSE, listeners |-> <<>>, handlers |-> <<>>])
  IN [s |-> WebPutPort(made.s, id, [WebPorts(s)[id] EXCEPT !.object = made.v, !.page = s.realmId, !.isEnabled = FALSE]), v |-> made.v]
WebNewChannel(s) ==
  LET n == Cardinality(DOMAIN WebPorts(s))
      first == WebNewPort(s, n + 1, n + 2)
      second == WebNewPort(first.s, n + 2, n + 1)
  IN [s |-> second.s, port1 |-> first.v, port2 |-> second.v, id2 |-> n + 2]
MessageChannel_new(s, this, a) == LET made == WebNewChannel(s) IN Ok(SetSlots(made.s, this, [port1 |-> made.port1, port2 |-> made.port2]), this)
MessageChannel_get_port1(s, this) == Ok(s, O(s, this).slots.port1)
MessageChannel_get_port2(s, this) == Ok(s, O(s, this).slots.port2)
WebPortTasks(s, id, count) ==
  IF count = 0 THEN s
  ELSE LET added == WebAddTimer(EnterRealm(s, WebPorts(s)[id].page), NumFromInt(0), [kind |-> "port", port |-> id]).s
       IN WebPortTasks(EnterRealm(added, s.realmId), id, count - 1)
MessagePort_postMessage(s, this, a) ==
  LET id == O(s, this).slots.port
      transfer == IF "items" \in DOMAIN a[2] THEN a[2].items ELSE WebTransferOf(a[2])
      message == WebSerializeWith(s, a[1], transfer)
      peer == WebPorts(s)[id].peer
      target == WebPorts(message.s)[peer]
      s1 == WebPutPort(message.s, peer, [target EXCEPT !.queue = Append(@, Val(message))])
  IN IF this \in Range(transfer) THEN WebThrow(s, "DataCloneError") ELSE IF IsAbrupt(message) THEN message
     ELSE IF O(s, this).slots.detached \/ peer = 0 THEN Ok(message.s, Undefined)
     ELSE IF target.object \in Range(transfer) THEN Ok(message.s, Undefined)
     ELSE Ok(IF target.isEnabled THEN WebPortTasks(s1, peer, 1) ELSE s1, Undefined)
MessagePort_start(s, this, a) ==
  LET id == O(s, this).slots.port
      port == WebPorts(s)[id]
  IN IF O(s, this).slots.detached \/ port.isEnabled THEN Ok(s, Undefined)
     ELSE Ok(WebPortTasks(WebPutPort(s, id, [port EXCEPT !.isEnabled = TRUE]), id, Len(port.queue)), Undefined)
MessagePort_set_onmessage(s, this, v) == MessagePort_start(WebHandlerSet(s, this, N("message"), v).s, this, <<>>)
MessagePort_close(s, this, a) ==
  LET id == O(s, this).slots.port
      peer == WebPorts(s)[id].peer
      s1 == SetSlots(s, this, [detached |-> TRUE])
      s2 == WebPutPort(s1, id, [WebPorts(s)[id] EXCEPT !.peer = 0])
  IN Ok(IF O(s, this).slots.detached \/ peer = 0 THEN s1 ELSE WebPutPort(s2, peer, [WebPorts(s)[peer] EXCEPT !.peer = 0]), Undefined)
WebRunPort(s, task) ==
  LET port == WebPorts(s)[task.port]
      s1 == WebPutPort(s, task.port, [port EXCEPT !.queue = Tail(@)])
  IN IF port.queue = <<>> \/ ~port.isEnabled THEN s
     ELSE LET s2 == EnterRealm(s1, port.page)
          IN EnterRealm(IF port.sink = Absent THEN WebFireMessage(s2, port.object, Head(port.queue), <<>>) ELSE StreamPortMessage(s2, port.sink, Head(port.queue)), s.realmId)

BroadcastChannel_new(s, this, a) ==
  Ok(SetWebState(SetSlots(s, this, [name |-> a[1], origin |-> WebOriginUrl(s), partition |-> StoragePartition(s), isClosed |-> FALSE, page |-> s.realmId, listeners |-> <<>>, handlers |-> <<>>]),
                 [channels |-> Append(WebState(s).channels, this)]), this)
BroadcastChannel_get_name(s, this) == Ok(s, O(s, this).slots.name)
WebBroadcast(s, channels, task) ==
  IF channels = <<>> THEN s ELSE
  LET added == WebAddTimer(EnterRealm(s, O(s, Head(channels)).slots.page), NumFromInt(0), [task EXCEPT !.target = Head(channels)])
  IN WebBroadcast(EnterRealm(added.s, s.realmId), Tail(channels), task)
BroadcastChannel_postMessage(s, this, a) ==
  LET slots == O(s, this).slots
      message == WebSerializeWith(s, a[1], <<>>)
      others == SelectSeq(WebState(s).channels, LAMBDA one : LET other == Slots(s, one) IN one # this /\ other.name = slots.name /\ other.partition = slots.partition /\ NavSameOrigin(other.origin, slots.origin))
      task == [kind |-> "broadcast", target |-> this, message |-> Val(message), fields |-> WebSentFrom(WebOriginUrl(s))]
  IN IF slots.isClosed THEN WebThrow(s, "InvalidStateError") ELSE IF WebPage(s).isClosed THEN Ok(s, Undefined)
     ELSE IF IsAbrupt(message) THEN message ELSE Ok(WebBroadcast(message.s, others, task), Undefined)
BroadcastChannel_close(s, this, a) ==
  Ok(SetWebState(SetSlots(s, this, [isClosed |-> TRUE]), [channels |-> Remove(WebState(s).channels, this)]), Undefined)
WebRunBroadcast(s, task) == IF O(s, task.target).slots.isClosed THEN s ELSE WebFireMessage(s, task.target, task.message, task.fields)
