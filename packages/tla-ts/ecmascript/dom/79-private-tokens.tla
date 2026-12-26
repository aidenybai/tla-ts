\* Private State Tokens. The host knows the key commitments of no issuer, so a request for tokens or for their redemption carries no header, and nothing
\* is ever stored. It keeps the issuers that each top page's origin is associated with, of which there are two at most.
VoucherTop(s, id) == WebWriteOrigin(NavOriginAt(s, WebTopPage(s, id)))
VoucherIssuers(s, top) == LET kept == WebState(s).vouchers IN IF top \in DOMAIN kept THEN kept[top] ELSE {}
VoucherIsFull(s, id, issuer) == LET known == VoucherIssuers(s, VoucherTop(s, id)) IN issuer \notin known /\ Cardinality(known) >= 2
VoucherAssociate(s, id, issuer) ==
  LET top == VoucherTop(s, id) IN IF VoucherIsFull(s, id, issuer) THEN s ELSE SetWebState(s, [vouchers |-> (top :> (VoucherIssuers(s, top) \cup {issuer})) @@ WebState(s).vouchers])
\* The name of the error for a token that a request can't have, or Empty.
VoucherFault(s, token) ==
  LET feature == IF token["operation"] = SV("token-request") THEN N("private-state-token-issuance") ELSE N("private-state-token-redemption")
      IsIssuer(units) == LET parsed == WebParseUrl(units, Empty) IN parsed.ok /\ (IF parsed.ok THEN NetIsHttp(parsed.url) /\ NetIsSafeOrigin(parsed.url) ELSE FALSE)
  IN IF ~PolicyAllows(s, s.realmId, feature) THEN "NotAllowedError"
     ELSE IF token["operation"] # SV("send-redemption-record") THEN Empty
     ELSE IF "issuers" \notin DOMAIN token THEN "TypeError"
     ELSE IF token["issuers"] = <<>> \/ \E i \in DOMAIN token["issuers"] : ~IsIssuer(token["issuers"][i].value) THEN "TypeError" ELSE Empty
VoucherThrow(s, fault) == IF fault = "TypeError" THEN ThrowTypeError(s) ELSE WebThrow(s, fault)
\* Notes the issuer of a request that goes out for a token.
VoucherSent(s, token, url) ==
  IF token = Absent \/ ~WebIsSecure(s) THEN s ELSE IF token["operation"] = SV("send-redemption-record") THEN s ELSE VoucherAssociate(s, s.realmId, WebWriteOrigin(url))
XMLHttpRequest_setPrivateToken(s, this, a) == IF Xhr(s, this).state # 1 \/ Xhr(s, this).isSent THEN WebThrow(s, "InvalidStateError") ELSE Ok(SetSlots(s, this, [token |-> a[1]]), Undefined)
VoucherAsk(s, this, units, isQuery) ==
  LET id == WebPageOf(s, this)
      parsed == WebParseUrl(units, Empty)
      issuer == WebWriteOrigin(parsed.url)
      promise == StreamNewPromise(s)
      answer == WebAddTimer(IF isQuery THEN promise.s ELSE VoucherAssociate(promise.s, id, issuer), PosZero, [kind |-> "device", step |-> "voucher", promise |-> promise.v, isFull |-> ~isQuery /\ VoucherIsFull(s, id, issuer)])
  IN IF ~WebIsActive(s, this) THEN WebRejectedWith(s, "InvalidStateError") ELSE IF ~WebPageAt(s, id).isSecure THEN WebRejectedWith(s, "NotAllowedError")
     ELSE IF ~parsed.ok THEN ThrowTypeError(s) ELSE Ok(answer.s, promise.v)
VoucherAnswer(s, task) == IF task.isFull THEN DeviceRefusal(s, task.promise, "NotAllowedError") ELSE StreamResolve(s, task.promise, False)
Document_hasPrivateToken(s, this, a) == VoucherAsk(s, this, a[1].value, FALSE)
Document_hasRedemptionRecord(s, this, a) == VoucherAsk(s, this, a[1].value, TRUE)
