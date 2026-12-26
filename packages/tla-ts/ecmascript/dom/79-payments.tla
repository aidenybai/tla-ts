\* Payment Request API. The host can pay by basic-card and by secure-payment-confirmation. Its user leaves the payment sheet as it is, so
\* nothing in a request changes, and only a driver accepts one. A page's paying is its request that is shown, or Null.
PayMethods == {N("basic-card")}
\* Validates a payment method identifier (Payment Method Identifiers), and gives what tells it from others, or Absent.
PayIsPart(units) == IF units = <<>> THEN FALSE ELSE units[1] \in 97..122 /\ Range(units) \subseteq (97..122) \cup WebAsciiDigits
PayMethodOf(units) ==
  LET parsed == WebParseUrl(units, Empty)
      parts == WebSplitOn(units, 45)
  IN IF ~parsed.ok THEN IF \A i \in DOMAIN parts : PayIsPart(parts[i]) THEN units ELSE Absent
     ELSE IF parsed.url.scheme # N("https") \/ WebHasCredentials(parsed.url) THEN Absent ELSE WebWriteUrl(parsed.url)
\* What is wrong with an amount, or "" (check and canonicalize amount).
PayIsDecimal(units) ==
  LET parts == WebSplitOn(IF FetchStarts(units, <<45>>) THEN Tail(units) ELSE units, 46)
  IN Len(parts) <= 2 /\ \A i \in DOMAIN parts : parts[i] # <<>> /\ Range(parts[i]) \subseteq WebAsciiDigits
PayFault(item, isTotal) ==
  LET value == item["amount"]["value"].value IN
  IF ~IsWellFormedCurrencyCode(item["amount"]["currency"].value) THEN "RangeError" ELSE IF ~PayIsDecimal(value) \/ (isTotal /\ value[1] = 45) THEN "TypeError" ELSE ""
PayField(details, name) == IF name \in DOMAIN details THEN details[name] ELSE <<>>
PayTotal(details) == IF "total" \in DOMAIN details THEN <<PayFault(details["total"], TRUE)>> ELSE <<>>
PayItems(items) == [i \in DOMAIN items |-> PayFault(items[i], FALSE)]
\* Reads the additional data of basic-card (BasicCardRequest).
PayRead(s, text) ==
  LET parsed == JSONParse(s, text, Undefined)
      networks == Get(parsed.s, Val(parsed), SV("supportedNetworks"))
      list == WebConvert(networks.s, Val(networks), [k |-> "sequence", t |-> [k |-> "DOMString", isNullEmpty |-> FALSE]])
  IN IF ~IsObject(Val(parsed)) THEN ThrowTypeError(parsed.s) ELSE IF Val(networks) = Undefined THEN networks ELSE list
PayRefuse(s, faults) == LET found == SelectSeq(faults, LAMBDA fault : fault # "") IN IF found = <<>> THEN Ok(s, Undefined) ELSE IF found[1] = "RangeError" THEN ThrowError(s, "RangeError") ELSE ThrowTypeError(s)
\* Serializes the data of a payment method, if it has any.
PayData(s, record) ==
  LET text == JSONStringify(s, record["data"], Undefined, Undefined)
  IN IF "data" \notin DOMAIN record THEN Ok(s, Undefined) ELSE IF IsAbrupt(text) THEN text ELSE IF Val(text) = Undefined THEN ThrowTypeError(text.s) ELSE text
\* Checks the details of a request or of an update.
PayChecked(s, details, isShipping, isUpdate) ==
  LET choices == IF isShipping THEN PayField(details, "shippingOptions") ELSE <<>>
      Choice(i) == <<PayFault(choices[i], FALSE), IF \E k \in 1..(i - 1) : choices[k]["id"] = choices[i]["id"] THEN "TypeError" ELSE "">>
      plain == PayRefuse(s, PayTotal(details) \o PayItems(PayField(details, "displayItems")) \o FoldLeftSeq([i \in DOMAIN choices |-> Choice(i)]))
      Modify(acc, modifier) ==
        LET isBad == isUpdate /\ PayMethodOf(modifier["supportedMethods"].value) = Absent
            fault == PayRefuse(acc.s, <<IF isBad THEN "RangeError" ELSE "">> \o PayTotal(modifier) \o PayItems(PayField(modifier, "additionalDisplayItems")))
        IN IF IsAbrupt(acc) THEN acc ELSE IF IsAbrupt(fault) THEN fault ELSE PayData(fault.s, modifier)
  IN IF IsAbrupt(plain) THEN plain ELSE WebFold(Modify, plain, PayField(details, "modifiers"))
\* The shipping option that details select.
PayChoice(details, isShipping) ==
  LET selected == SelectSeq(PayField(details, "shippingOptions"), LAMBDA one : one["selected"] = True) IN IF ~isShipping \/ selected = <<>> THEN Null ELSE selected[Len(selected)]["id"]

WebSlots_PaymentRequest == {"id", "shippingAddress", "shippingOption", "shippingType"}
PaymentRequest_new(s, this, a) ==
  LET methods == [i \in DOMAIN a[1] |-> PayMethodOf(a[1][i]["supportedMethods"].value)] \o <<>>
      Method(acc, i) ==
        LET isBad == methods[i] = Absent \/ (\E k \in 1..(i - 1) : methods[k] \in {methods[i], SpcMethod}) \/ (i > 1 /\ methods[i] = SpcMethod)
            isAlone == methods[i] = SpcMethod
            data == PayData(acc.s, a[1][i])
        IN IF IsAbrupt(acc) THEN acc ELSE IF isBad THEN ThrowError(acc.s, "RangeError") ELSE IF isAlone THEN SpcRead(acc.s, a[1][i]) ELSE IF IsAbrupt(data) \/ methods[i] \notin PayMethods THEN data ELSE IF Val(data) = Undefined THEN data ELSE PayRead(data.s, Val(data))
      isShipping == a[3]["requestShipping"] = True
      made == Crypto_randomUUID(s, Null, <<>>)
      named == IF "id" \in DOMAIN a[2] THEN Ok(s, a[2]["id"]) ELSE made
      read == WebFold(Method, named, [i \in DOMAIN methods |-> i] \o <<>>)
      checked == PayChecked(read.s, a[2], isShipping, FALSE)
  IN IF ~PolicyAllows(s, s.realmId, N("payment")) THEN WebThrow(s, "SecurityError") ELSE IF methods = <<>> THEN ThrowTypeError(s) ELSE IF IsAbrupt(read) THEN read ELSE IF IsAbrupt(checked) THEN checked
     ELSE Ok(SetSlots(checked.s, this, DeviceTarget @@ [id |-> Val(named), shippingAddress |-> Null, shippingOption |-> PayChoice(a[2], isShipping), shippingType |-> IF isShipping THEN a[3]["shippingType"] ELSE Null,
                                                        isShipping |-> isShipping, methods |-> methods, phase |-> "created", accept |-> Null, response |-> Null, total |-> a[2]["total"]["amount"], isUpdating |-> FALSE, confirm |-> IF methods = <<SpcMethod>> THEN Val(read) ELSE Absent]), this)
PayIsKnown(s, this) == LET methods == O(s, this).slots.methods IN O(s, this).slots.confirm # Absent \/ \E i \in DOMAIN methods : methods[i] \in PayMethods
PayIsShown(s, id) ==
  \E i \in 1..Len(s.realms) : LET page == WebPageAt(s, i) IN IF page.isClosed \/ page.worker # Absent \/ page.document = Null THEN FALSE ELSE page.paying # Null /\ WebTopPage(s, i) = WebTopPage(s, id)
PayLater(s, step, this, more) == WebAddTimer(s, NumFromInt(0), [kind |-> "device", step |-> step, request |-> this] @@ more).s
PaymentRequest_show(s, this, a) ==
  LET home == WebHomeOf(s, this)
      s1 == UserSpend(s, home, N("payment"))
      promise == StreamNewPromise(NoteWebPageAt(s1, home, [paying |-> this]))
      shown == SetSlots(promise.s, this, [phase |-> "interactive", accept |-> promise.v])
  IN IF ~DeviceIsLive(s, home) THEN WebThrow(s, "InvalidStateError") ELSE IF ~UserMay(s, home, N("payment")) THEN WebThrow(s, "SecurityError")
     ELSE IF DeviceIsHidden(s, home) THEN WebThrow(s1, "AbortError") ELSE IF O(s, this).slots.phase # "created" THEN WebThrow(s1, "InvalidStateError")
     ELSE IF PayIsShown(s, home) THEN WebThrow(SetSlots(s1, this, [phase |-> "closed"]), "AbortError")
     ELSE Ok(IF ~PayIsKnown(s, this) THEN LET e == WebException(shown, "NotSupportedError", N("The host can't pay by any of these methods.")) IN PayLater(e.s, "payFail", this, [value |-> e.v])
             ELSE IF a[1] = Absent THEN SpcBegin(shown, this) ELSE StreamUpon(SetSlots(SpcBegin(shown, this), this, [isUpdating |-> TRUE]), a[1], "payUpdated", "payFailed", this), promise.v)
\* Closes a shown request, whose promise is rejected, or that of its response's retry().
PayClose(s, this, reason) ==
  LET slots == O(s, this).slots
      closed == NoteWebPageAt(SetSlots(s, this, [phase |-> "closed"]), WebHomeOf(s, this), [paying |-> Null])
  IN IF slots.phase # "interactive" THEN s ELSE IF slots.response = Null THEN StreamReject(closed, slots.accept, reason)
     ELSE StreamReject(SetSlots(closed, slots.response, [isComplete |-> TRUE, retry |-> Null]), O(s, slots.response).slots.retry, reason)
PayRefused(s, this, name) == LET e == WebException(s, name, WebExceptionNames[name]) IN PayClose(e.s, this, e.v)
\* The user accepts a request (§18.8), whose payment handler gives the details.
PayAccepted(s, this, method, details) ==
  LET slots == O(s, this).slots
      s1 == SetSlots(s, this, [phase |-> "closed"])
      made == WebAlloc(s1, "PaymentResponse", DeviceTarget @@ [requestId |-> slots.id, methodName |-> Str(method), details |-> details, shippingAddress |-> Null, shippingOption |-> Null, payerName |-> Null, payerEmail |-> Null,
                                                               payerPhone |-> Null, request |-> this, isComplete |-> FALSE, retry |-> Null])
  IN IF slots.response = Null THEN StreamResolve(SetSlots(made.s, this, [response |-> made.v]), slots.accept, made.v)
     ELSE StreamResolve(SetSlots(s1, slots.response, [details |-> details, retry |-> Null]), O(s, slots.response).slots.retry, Undefined)
WebSlots_PaymentResponse == {"requestId", "methodName", "details", "shippingAddress", "shippingOption", "payerName", "payerEmail", "payerPhone"}
PaymentResponse_complete(s, this, a) ==
  LET slots == O(s, this).slots
      home == WebHomeOf(s, slots.request)
      text == JSONStringify(s, a[2]["data"], Undefined, Undefined)
      done == NoteWebPageAt(SetSlots(text.s, this, [isComplete |-> TRUE]), home, [paying |-> Null])
  IN IF slots.isComplete \/ slots.retry # Null THEN WebRejectedWith(s, "InvalidStateError") ELSE IF IsAbrupt(text) THEN text ELSE IF ~DeviceIsLive(s, home) THEN WebRejectedWith(SetSlots(text.s, this, [isComplete |-> TRUE]), "AbortError")
     ELSE DeviceAnswer(done, Undefined)
PaymentResponse_retry(s, this, a) ==
  LET slots == O(s, this).slots
      promise == StreamNewPromise(s)
  IN IF ~DeviceIsLive(s, WebHomeOf(s, slots.request)) \/ slots.isComplete \/ slots.retry # Null THEN WebRejectedWith(s, "InvalidStateError")
     ELSE Ok(PayLater(SetSlots(SetSlots(promise.s, this, [retry |-> promise.v]), slots.request, [phase |-> "interactive"]), "spcGo", slots.request, <<>>), promise.v)
PayAbort(s, this) == LET e == WebException(s, "AbortError", N("The payment request was aborted.")) IN PayClose(e.s, this, e.v)
PayAborted(s, task) == StreamResolve(PayAbort(s, task.request), task.promise, Undefined)
PayFailed(s, this) == LET e == WebException(s, "AbortError", N("The payment request's update was rejected.")) IN PayLater(e.s, "payFail", this, [value |-> e.v])
\* Updates the details of a request (§18.10).
PayUpdated(s, this, v) ==
  LET details == WebConvert(s, v, [k |-> "dictionary", name |-> "PaymentDetailsUpdate"])
      isShipping == O(s, this).slots.isShipping
      checked == IF IsAbrupt(details) THEN details ELSE PayChecked(details.s, Val(details), isShipping, TRUE)
  IN IF IsAbrupt(checked) THEN PayLater(checked.s, "payFail", this, [value |-> checked.c.value])
     ELSE PayLater(SetSlots(checked.s, this, [isUpdating |-> FALSE, total |-> IF "total" \in DOMAIN Val(details) THEN Val(details)["total"]["amount"] ELSE O(s, this).slots.total,
                                              shippingOption |-> IF isShipping /\ "shippingOptions" \in DOMAIN Val(details) THEN PayChoice(Val(details), TRUE) ELSE O(s, this).slots.shippingOption]), "spcGo", this, <<>>)
\* A page that is left closes its request.
PayLeave(s, id) == LET paying == WebPageAt(s, id).paying IN IF paying = Null THEN s ELSE WebInPage(s, id, LAMBDA t : [s |-> PayAbort(t, paying)]).s
PaymentRequest_abort(s, this, a) ==
  LET promise == StreamNewPromise(s) IN IF O(s, this).slots.phase # "interactive" \/ O(s, this).slots.response # Null THEN WebThrow(s, "InvalidStateError") ELSE Ok(PayLater(promise.s, "payAbort", this, [promise |-> promise.v]), promise.v)
PaymentRequest_canMakePayment(s, this, a) ==
  LET promise == StreamNewPromise(s)
  IN IF O(s, this).slots.phase # "created" \/ ~DeviceIsLive(s, WebHomeOf(s, this)) THEN WebThrow(s, "InvalidStateError")
     ELSE Ok(WebAddTimer(promise.s, NumFromInt(0), [kind |-> "resolve", promise |-> promise.v, value |-> Bool(PayIsKnown(s, this))]).s, promise.v)
\* An event is only trusted when the user changes a payment.
PaymentRequestUpdateEvent_updateWith(s, this, a) == WebThrow(s, "InvalidStateError")
