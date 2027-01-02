\* Permissions Policy. A page's policy is what the element that embeds it lets it use: outer is the page around it, allow and isFull the
\* element's attributes, source the URL whose origin is the element's declared origin, or Absent for the outer page's own, and isOwn whether
\* the page is of that URL. Its declared holds what its response declares, as told and, for the header that only reports, noted. Each is a
\* list of [feature, isAll, isSelf, items, group], with group the endpoint for reports, or Absent.
PolicyFrom(s, container, url) ==
  LET doc == O(s, container).slots.doc
      parsed == WebEncodingParse(s, doc, WebAttrOr(s, container, N("src"), <<>>))
      isInner == WebHasAttr(s, container, N("srcdoc"))
      boxed == WebAttrOrAbsent(s, container, N("sandbox"))
      isBoxed == "origin" \in WebPageAt(s, WebPageOfNode(s, container)).flags \/ (IF boxed = Absent THEN FALSE ELSE N("allow-same-origin") \notin Range(WebSplit(WebLower(boxed), 1, 1, <<>>)))
      isOwn == IF isInner THEN url.scheme = N("about") ELSE IF parsed.ok THEN WebWriteUrl(parsed.url) = WebWriteUrl(url) ELSE FALSE
  IN IF container = Null THEN Absent
     ELSE [outer |-> WebPageOfNode(s, container), allow |-> WebAttrOr(s, container, N("allow"), <<>>), isFull |-> WebHasAttr(s, container, N("allowfullscreen")), isOwn |-> isOwn,
           source |-> IF isBoxed THEN NavOpaque(0) ELSE IF isInner \/ ~WebHasAttr(s, container, N("src")) \/ ~parsed.ok THEN Absent ELSE parsed.url]
\* The features that a page may use whatever its origin is, and all that the model knows.
PolicyOpen == {N("attribution-reporting"), N("ch-ua-high-entropy-values"), N("deferred-fetch-minimal"), N("gamepad"), N("picture-in-picture"), N("private-state-token-issuance"), N("private-state-token-redemption"), N("storage-access"), N("sync-xhr")}
PolicyFeatures ==
  <<N("accelerometer"), N("ambient-light-sensor"), N("attribution-reporting"), N("autoplay"), N("battery"), N("bluetooth"), N("camera"), N("captured-surface-control"), N("ch-ua-high-entropy-values"), N("clipboard-read"),
    N("clipboard-write"), N("compute-pressure"), N("cross-origin-isolated"), N("cross-origin-storage"), N("deferred-fetch"), N("deferred-fetch-minimal"), N("digital-credentials-create"), N("digital-credentials-get"), N("display-capture"),
    N("encrypted-media"), N("focus-without-user-activation"), N("fullscreen"), N("gamepad"), N("geolocation"), N("gyroscope"), N("hid"), N("identity-credentials-get"), N("idle-detection"), N("keyboard-map"),
    N("language-detector"), N("language-model"), N("local-fonts"), N("local-network"), N("local-network-access"), N("loopback-network"), N("magnetometer"), N("microphone"), N("midi"), N("navigation-override"), N("on-device-speech-recognition"), N("otp-credentials"), N("payment"), N("picture-in-picture"), N("private-state-token-issuance"),
    N("private-state-token-redemption"), N("proofreader"), N("publickey-credentials-create"), N("publickey-credentials-get"), N("rewriter"), N("screen-wake-lock"), N("serial"), N("speaker-selection"), N("storage-access"),
    N("summarizer"), N("sync-xhr"), N("tool-composition"), N("translator"), N("usb"), N("web-app-installation"), N("web-share"), N("window-management"), N("writer"), N("xr-spatial-tracking")>>
\* The members of the header's dictionary (Structured Fields §4.2.2), or Absent for one that isn't well-formed.
PolicyWordUnits == WebAsciiAlpha \cup 48..57 \cup {33, 35, 36, 37, 38, 39, 42, 43, 45, 46, 47, 58, 63, 94, 95, 96, 124, 126}
PolicyIsWord(word) == word # <<>> /\ (IF word = <<>> THEN FALSE ELSE word[1] \in WebAsciiAlpha \cup 48..57 \cup {42, 45, 63}) /\ Range(word) \subseteq PolicyWordUnits
PolicyItems(units, i, acc) ==
  LET at == WebSkip(units, i, {32})
      quote == WebFirstOf(units, {34}, at + 1)
      stop == WebFirstOf(units, {32, 41, 59}, at)
      word == SubSeq(units, at, stop - 1)
  IN IF at > Len(units) THEN Absent
     ELSE CASE units[at] = 41 -> [i |-> at + 1, items |-> acc]
            [] units[at] = 34 -> IF quote > Len(units) THEN Absent ELSE PolicyItems(units, quote + 1, Append(acc, [isText |-> TRUE, v |-> SubSeq(units, at + 1, quote - 1)]))
            [] OTHER -> IF PolicyIsWord(word) THEN PolicyItems(units, stop, Append(acc, [isText |-> FALSE, v |-> word])) ELSE Absent
\* Whether a text is a source expression that an allowlist can hold: a scheme or a host, whose wildcard is its first label.
PolicyIsSource(text) ==
  LET size == Len(text) IN text # <<>> /\ (IF text = <<>> THEN FALSE ELSE (text[size] = 58 /\ CspIsScheme(SubSeq(text, 1, size - 1))) \/ CspHostSource(text) # Absent)
PolicyMember(token) ==
  LET equals == WebFirstOf(token, {59, 61}, 1)
      name == SubSeq(token, 1, equals - 1)
      isWell == name # <<>> /\ (IF name = <<>> THEN FALSE ELSE name[1] \in 97..122 \cup {42}) /\ Range(name) \subseteq 97..122 \cup 48..57 \cup {42, 45, 46, 95}
      isGiven == equals < Len(token) /\ (IF equals < Len(token) THEN token[equals] = 61 ELSE FALSE)
      start == equals + 1
      quote == WebFirstOf(token, {34}, start + 1)
      stop == WebFirstOf(token, {59}, start)
      word == SubSeq(token, start, stop - 1)
      read == CASE ~isGiven -> IF equals = Len(token) THEN Absent ELSE [i |-> equals, items |-> <<>>]
                [] token[start] = 40 -> PolicyItems(token, start + 1, <<>>)
                [] token[start] = 34 -> IF quote > Len(token) THEN Absent ELSE [i |-> quote + 1, items |-> <<>>]
                [] OTHER -> IF PolicyIsWord(word) THEN [i |-> stop, items |-> <<[isText |-> FALSE, v |-> word]>>] ELSE Absent
      Lists(word2) == \E i \in DOMAIN read.items : ~read.items[i].isText /\ read.items[i].v = word2
      groups == ConcatMap(WebSplitOn(WebFrom(token, read.i), 59), LAMBDA one : LET own == WebStripSpaces(one) IN IF FetchStarts(own, N("report-to=")) THEN <<WebFrom(own, 11)>> ELSE <<>>)
      texts == SelectSeq(read.items, LAMBDA one : one.isText /\ PolicyIsSource(one.v))
  IN IF ~isWell \/ read = Absent THEN Absent
     ELSE [feature |-> name, isAll |-> Lists(N("*")), isSelf |-> Lists(N("self")), items |-> [i \in DOMAIN texts |-> texts[i].v] \o <<>>, group |-> IF groups = <<>> THEN Absent ELSE groups[Len(groups)]]
PolicyRead(list, name) ==
  LET tokens == NetTokens(list, name)
      members == IF tokens = Absent THEN <<>> ELSE [i \in DOMAIN tokens |-> PolicyMember(tokens[i])] \o <<>>
  IN IF \E i \in DOMAIN members : members[i] = Absent THEN <<>> ELSE members
\* Whether the Document Policy of a response sets a feature that is on or off.
PolicyIsSet(list, name) == LET values == PolicyOfDocument(list, name) IN IF values = <<>> THEN FALSE ELSE values[Len(values)] = N("?1")
PolicyOfDocument(list, name) ==
  LET tokens == NetTokens(list, N("document-policy"))
      Of(token) ==
        LET bare == WebStripSpaces(WebSplitOn(token, 59)[1]) IN IF bare = name THEN <<N("?1")>> ELSE IF FetchStarts(bare, name \o <<61>>) THEN <<WebFrom(bare, Len(name) + 2)>> ELSE <<>>
  IN IF tokens = Absent THEN <<>> ELSE ConcatMap(tokens, Of)
PolicyDeclared(list) == [told |-> PolicyRead(list, N("permissions-policy")), noted |-> PolicyRead(list, N("permissions-policy-report-only"))]
PolicyEntry(s, id, feature, isNote) ==
  LET declared == WebPageAt(s, id).declared
      own == SelectSeq(IF isNote THEN declared.noted ELSE declared.told, LAMBDA one : one.feature = feature)
  IN IF own = <<>> THEN Absent ELSE own[Len(own)]
\* Whether a source expression matches the URL that an origin is written as.
PolicyIsAt(origin, expression) == LET at == WebParseUrl(WebWriteOrigin(origin), Empty) IN at.ok /\ (IF at.ok THEN CspMatchesOne(at.url, expression, at.url, 0) ELSE FALSE)
\* Whether an allowlist matches an origin, and self is the origin of the page that declares it (§4.7).
PolicyMatches(entry, origin, self) ==
  \/ entry.isAll \/ (entry.isSelf /\ NavSameOrigin(origin, self))
  \/ (WebUrlOrigin(origin) # <<>> /\ \E i \in DOMAIN entry.items : IF entry.items[i] = <<>> THEN FALSE ELSE PolicyIsAt(origin, entry.items[i]))
\* The inherited policy for a feature in a container at an origin (§9.7).
PolicyInherited(s, policy, feature, origin, isNote) ==
  LET parts == WebSplitOn(policy.allow, 59)
      asked == SelectSeq([i \in DOMAIN parts |-> WebSplit(parts[i], 1, 1, <<>>)] \o <<>>, LAMBDA words : IF words = <<>> THEN FALSE ELSE WebLower(words[1]) = feature)
      own == NavOriginAt(s, policy.outer)
      list == IF asked = <<>> THEN <<>> ELSE IF Len(asked[1]) = 1 THEN <<N("'src'")>> ELSE Tail(asked[1])
      isSource == IF policy.source = Absent THEN NavSameOrigin(origin, own) ELSE IF WebUrlOrigin(policy.source) = <<>> THEN policy.isOwn /\ WebUrlOrigin(origin) = <<>> ELSE NavSameOrigin(origin, policy.source)
      Matches(word) ==
        CASE word = N("*") -> TRUE [] WebLower(word) = N("'none'") -> FALSE [] WebLower(word) = N("'self'") -> NavSameOrigin(origin, own) [] WebLower(word) = N("'src'") -> isSource
          [] OTHER ->
               LET parsed == WebParseUrl(word, Empty)
                   isPlain == IF parsed.ok THEN parsed.url.scheme # N("blob") /\ parsed.url.username = <<>> /\ parsed.url.password = <<>> /\ WebUrlOrigin(parsed.url) # <<>> ELSE FALSE
               IN isPlain /\ WebUrlOrigin(origin) # <<>> /\ (IF isPlain THEN NavSameOrigin(origin, parsed.url) ELSE FALSE)
  IN /\ policy.outer # 0
     /\ (IF policy.outer = 0 THEN FALSE ELSE PolicyValue(s, policy.outer, feature, own, isNote) /\ PolicyValue(s, policy.outer, feature, origin, isNote))
     /\ (IF asked # <<>> THEN \E i \in DOMAIN list : Matches(list[i]) ELSE (feature = N("fullscreen") /\ policy.isFull) \/ feature \in PolicyOpen \/ NavSameOrigin(origin, own))
PolicyInherits(s, id, feature, isNote) == LET policy == WebPageAt(s, id).policy IN IF policy = Absent THEN TRUE ELSE PolicyInherited(s, policy, feature, NavOriginAt(s, id), isNote)
PolicyValue(s, id, feature, origin, isNote) ==
  LET entry == PolicyEntry(s, id, feature, isNote) IN PolicyInherits(s, id, feature, isNote) /\ (IF entry = Absent THEN TRUE ELSE PolicyMatches(entry, origin, NavOriginAt(s, id)))
PolicyAllowsAt(s, id, feature, origin, isNote) ==
  LET entry == PolicyEntry(s, id, feature, isNote)
      own == NavOriginAt(s, id)
  IN PolicyInherits(s, id, feature, isNote) /\ (IF entry # Absent THEN PolicyMatches(entry, origin, own) ELSE feature \in PolicyOpen \/ NavSameOrigin(origin, own))
\* Whether a page may use a feature.
PolicyAllows(s, id, feature) == PolicyAllowsAt(s, id, feature, NavOriginAt(s, id), FALSE)
\* The same where the page does use it, which reports a violation (§9.9).
PolicyUse(s, id, feature) ==
  LET isAllowed == PolicyAllows(s, id, feature)
      isNoted == PolicyAllowsAt(s, id, feature, NavOriginAt(s, id), TRUE)
      entry == PolicyEntry(s, id, feature, isAllowed)
      script == WebState(s).script
      isRunning == WebState(s).depth > 0
      at == WebCalledAt(s)
      members == <<<<SV("featureId"), Str(feature)>>, <<SV("sourceFile"), IF isRunning THEN Str(CspStrippedUnits(IF script.url = Absent THEN WebWriteUrl(WebPageUrl(s)) ELSE script.url)) ELSE Null>>,
                   <<SV("lineNumber"), IF ~isRunning THEN Null ELSE IntV(IF at = <<>> THEN 1 ELSE at[3])>>, <<SV("columnNumber"), IF ~isRunning THEN Null ELSE IntV(IF at = <<>> THEN 1 ELSE at[4])>>,
                   <<SV("disposition"), IF isAllowed THEN SV("report") ELSE SV("enforce")>>>>
      Note(t) == [s |-> ReportAdd(t, N("permissions-policy-violation"), IF entry = Absent THEN <<>> ELSE IF entry.group = Absent THEN <<>> ELSE entry.group, CspStripped(WebPageUrl(t)), members)]
  IN [s |-> IF isAllowed /\ isNoted THEN s ELSE WebInPage(s, id, Note).s, v |-> isAllowed]
\* The policy object (§6). Its node is a document or an iframe element.
Document_get_permissionsPolicy(s, this) == WebSame(s, this, "permissionsPolicy", "PermissionsPolicy", [node |-> this])
HTMLIFrameElement_get_permissionsPolicy(s, this) == WebSame(s, this, "permissionsPolicy", "PermissionsPolicy", [node |-> this])
PolicyHome(s, node) ==
  LET policy == PolicyFrom(s, node, WebNoUrl)
      own == NavOriginAt(s, WebPageOfNode(s, node))
  IN IF WebIs(s, node, "Document") THEN own ELSE IF policy.source = Absent THEN own ELSE policy.source
PolicyShows(s, node, feature, origin) ==
  LET home == PolicyHome(s, node)
      policy == [PolicyFrom(s, node, WebNoUrl) EXCEPT !.isOwn = TRUE]
      id == WebPageOfNode(s, node)
  IN IF id = 0 THEN FALSE ELSE IF WebIs(s, node, "Document") THEN PolicyAllowsAt(s, id, feature, origin, FALSE)
     ELSE PolicyInherited(s, policy, feature, home, FALSE) /\ (feature \in PolicyOpen \/ NavSameOrigin(origin, home))
PermissionsPolicy_allowsFeature(s, this, a) ==
  LET node == O(s, this).slots.node
      given == IF Len(a) < 2 THEN Absent ELSE a[2]
      parsed == IF given = Absent THEN [ok |-> TRUE, url |-> PolicyHome(s, node)] ELSE WebParseUrl(given.value, Empty)
      isKnown == a[1].value \in Range(PolicyFeatures)
  IN Ok(s, Bool(isKnown /\ (IF isKnown /\ parsed.ok THEN PolicyShows(s, node, a[1].value, parsed.url) ELSE FALSE)))
PermissionsPolicy_features(s, this, a) == CreateArrayFromList(s, [i \in DOMAIN PolicyFeatures |-> Str(PolicyFeatures[i])])
PermissionsPolicy_allowedFeatures(s, this, a) ==
  LET node == O(s, this).slots.node
      home == PolicyHome(s, node)
      shown == SelectSeq(PolicyFeatures, LAMBDA feature : PolicyShows(s, node, feature, home))
  IN CreateArrayFromList(s, [i \in DOMAIN shown |-> Str(shown[i])] \o <<>>)
PermissionsPolicy_getAllowlistForFeature(s, this, a) ==
  LET node == O(s, this).slots.node
      home == PolicyHome(s, node)
      feature == a[1].value
      isShown == IF feature \in Range(PolicyFeatures) THEN PolicyShows(s, node, feature, home) ELSE FALSE
      entry == IF isShown /\ WebIs(s, node, "Document") THEN PolicyEntry(s, WebPageOfNode(s, node), feature, FALSE) ELSE Absent
      own == <<Str(WebWriteOrigin(home))>>
      list == IF entry = Absent THEN IF feature \in PolicyOpen THEN <<SV("*")>> ELSE own
              ELSE IF entry.isAll THEN <<SV("*")>> ELSE (IF entry.isSelf THEN own ELSE <<>>) \o [i \in DOMAIN entry.items |-> Str(entry.items[i])]
  IN CreateArrayFromList(s, IF isShown THEN list ELSE <<>>)
