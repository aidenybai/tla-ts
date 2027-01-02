\* Web-based Payment Handler API. The host installs no payment handlers, so its events are only those that scripts make. They have no
\* payment request to respond to.
ServiceWorkerRegistration_get_paymentManager(s, this) == WebSame(s, this, "paymentManager", "PaymentManager", [reg |-> Slots(s, this).reg, realm |-> WebHomeOf(s, this), userHint |-> EmptyStr])
WebSlots_PaymentManager == {"userHint"}
PaymentManager_enableDelegations(s, this, a) == DeviceAnswer(s, Undefined)
CanMakePaymentEvent_new(s, this, a) == WebEventNew(s, this, Append(a, <<>>))
CanMakePaymentEvent_respondWith(s, this, a) == WebThrow(s, "InvalidStateError")

\* The members that an event keeps as objects, with the type and what each one is without a value.
BrokerParts ==
  <<[name |-> "methodData", type |-> "PaymentMethodData", missing |-> <<>>], [name |-> "modifiers", type |-> "PaymentDetailsModifier", missing |-> <<>>],
    [name |-> "shippingOptions", type |-> "PaymentShippingOption", missing |-> Absent]>>
PaymentRequestEvent_new(s, this, a) ==
  LET Listed(got, part) ==
        LET value == IF part.name \in DOMAIN a[2] THEN a[2][part.name] ELSE part.missing
            Item(acc, one) == LET made == WebOfDictionary(acc.s, part.type, one) IN [s |-> made.s, v |-> Append(acc.v, made.v)]
            items == WebFold(Item, [s |-> got.s, v |-> <<>>], value)
            list == WebFrozenArray(items.s, items.v)
        IN IF value = Absent THEN got ELSE [s |-> list.s, init |-> (part.name :> Val(list)) @@ got.init]
      One(got, name, type) == LET made == WebOfDictionary(got.s, type, a[2][name]) IN IF name \in DOMAIN a[2] THEN [s |-> made.s, init |-> (name :> made.v) @@ got.init] ELSE got
      lists == WebFold(Listed, [s |-> s, init |-> a[2]], BrokerParts)
      made == One(One(lists, "total", "PaymentCurrencyAmount"), "paymentOptions", "PaymentOptions")
  IN WebEventNew(made.s, this, <<a[1], made.init>>)
PaymentRequestEvent_get_topOrigin(s, this) == WebEventGet(s, this, "topOrigin", EmptyStr)
PaymentRequestEvent_get_paymentRequestOrigin(s, this) == WebEventGet(s, this, "paymentRequestOrigin", EmptyStr)
PaymentRequestEvent_get_paymentRequestId(s, this) == WebEventGet(s, this, "paymentRequestId", EmptyStr)
PaymentRequestEvent_get_methodData(s, this) == WebEventGet(s, this, "methodData", Null)
PaymentRequestEvent_get_total(s, this) == WebEventGet(s, this, "total", Null)
PaymentRequestEvent_get_modifiers(s, this) == WebEventGet(s, this, "modifiers", Null)
PaymentRequestEvent_get_paymentOptions(s, this) == WebEventGet(s, this, "paymentOptions", Null)
PaymentRequestEvent_get_shippingOptions(s, this) == WebEventGet(s, this, "shippingOptions", Null)
PaymentRequestEvent_openWindow(s, this, a) == WebRejectedWith(s, "InvalidStateError")
PaymentRequestEvent_changePaymentMethod(s, this, a) == WebRejectedWith(s, "InvalidStateError")
PaymentRequestEvent_changeShippingAddress(s, this, a) == WebRejectedWith(s, "InvalidStateError")
PaymentRequestEvent_changeShippingOption(s, this, a) == WebRejectedWith(s, "InvalidStateError")
PaymentRequestEvent_respondWith(s, this, a) == WebThrow(s, "InvalidStateError")
