\* The rest of a document's and a window's own members (HTML §3.1, §7.2, §8.9 and §16.3).
WebTreeList(s, doc, key, filter) == WebSame(s, doc, key, "HTMLCollection", [root |-> doc, filter |-> filter])
WebTagList(s, doc, key, names) == WebTreeList(s, doc, key, [kind |-> "html", names |-> names, attribute |-> <<>>])
WebMarkedList(s, doc, key, names, attribute) == WebTreeList(s, doc, key, [kind |-> "html", names |-> names, attribute |-> attribute])
Document_get_images(s, this) == WebTagList(s, this, "images", {N("img")})
Document_get_embeds(s, this) == WebTagList(s, this, "embeds", {N("embed")})
Document_get_plugins(s, this) == Document_get_embeds(s, this)
Document_get_links(s, this) == WebMarkedList(s, this, "links", {N("a"), N("area")}, N("href"))
Document_get_forms(s, this) == WebTagList(s, this, "forms", {N("form")})
Document_get_scripts(s, this) == WebTagList(s, this, "scripts", {N("script")})
Document_get_anchors(s, this) == WebMarkedList(s, this, "anchors", {N("a")}, N("name"))
Document_get_applets(s, this) == WebTagList(s, this, "applets", {})
HTMLMapElement_get_areas(s, this) == WebTagList(s, this, "areas", {N("area")})
Document_clear(s, this, a) == Ok(s, Undefined)
Document_captureEvents(s, this, a) == Ok(s, Undefined)
Document_releaseEvents(s, this, a) == Ok(s, Undefined)
Window_captureEvents(s, this, a) == Ok(s, Undefined)
Window_releaseEvents(s, this, a) == Ok(s, Undefined)
Document_get_hidden(s, this) == Ok(s, Bool(~WebIsActive(s, this)))
Document_get_visibilityState(s, this) == Ok(s, IF WebIsActive(s, this) THEN SV("visible") ELSE SV("hidden"))
\* Attributes of the body element that the document shows.
WebBodyColor(s, this, name) == LET body == WebBody(s, this) IN Ok(s, IF WebIsHtml(s, body, {N("body")}) THEN Str(WebAttrOr(s, body, name, <<>>)) ELSE EmptyStr)
WebSetBodyColor(s, this, name, v) == LET body == WebBody(s, this) IN IF WebIsHtml(s, body, {N("body")}) THEN WebSetText(s, body, name, v.value) ELSE Ok(s, Undefined)
Document_get_fgColor(s, this) == WebBodyColor(s, this, N("text"))
Document_set_fgColor(s, this, v) == WebSetBodyColor(s, this, N("text"), v)
Document_get_linkColor(s, this) == WebBodyColor(s, this, N("link"))
Document_set_linkColor(s, this, v) == WebSetBodyColor(s, this, N("link"), v)
Document_get_vlinkColor(s, this) == WebBodyColor(s, this, N("vlink"))
Document_set_vlinkColor(s, this, v) == WebSetBodyColor(s, this, N("vlink"), v)
Document_get_alinkColor(s, this) == WebBodyColor(s, this, N("alink"))
Document_set_alinkColor(s, this, v) == WebSetBodyColor(s, this, N("alink"), v)
Document_get_bgColor(s, this) == WebBodyColor(s, this, N("bgcolor"))
Document_set_bgColor(s, this, v) == WebSetBodyColor(s, this, N("bgcolor"), v)
Document_get_designMode(s, this) == Ok(s, IF WebSlotOr(s, this, "isDesigned", FALSE) THEN SV("on") ELSE SV("off"))
Document_set_designMode(s, this, v) ==
  LET word == WebLower(v.value) IN Ok(IF word \in {N("on"), N("off")} THEN SetSlots(s, this, [isDesigned |-> word = N("on")]) ELSE s, Undefined)
\* Only a page's first document has no referrer: the others come from the page that embeds or opened it.
Document_get_referrer(s, this) ==
  LET page == WebPageAt(s, WebPageOf(s, this))
      from == IF page.container # Null THEN O(s, page.container).slots.doc ELSE IF page.opener # Null THEN WebPageAt(s, WebPageOf(s, page.opener)).document ELSE Null
      url == IF from = Null THEN Empty ELSE WebBaseUrl(s, from)
  IN Ok(s, IF ~WebIsActive(s, this) THEN EmptyStr ELSE IF from = Null THEN EmptyStr ELSE IF url.scheme \in {N("http"), N("https")} THEN Str(WebWriteUrlWithout(url)) ELSE EmptyStr)
Document_get_domain(s, this) ==
  LET url == WebInPage(s, WebPageOf(s, this), LAMBDA t : [s |-> t, v |-> WebOriginUrl(t)]).v IN Ok(s, Str(WebUrlPart(url.host)))
Document_set_domain(s, this, v) ==
  LET host == Val(Document_get_domain(s, this)).value
      given == v.value
      isSuffix == given = host \/ (Len(given) < Len(host) /\ SubSeq(host, Len(host) - Len(given), Len(host)) = <<46>> \o given /\ 46 \in Range(given))
  IN IF ~WebIsActive(s, this) \/ given = <<>> \/ ~isSuffix THEN WebThrow(s, "SecurityError") ELSE IF given = host THEN Ok(s, Undefined) ELSE WebStopWhere("a document whose domain is relaxed")
WebNowOf(s) ==
  LET origin == WebState(s).timeOrigin IN
  IF origin = Absent THEN WebStopWhere("a date without the page's time origin") ELSE NumAdd(NumAdd(NumMul(NumFromInt(origin[1]), NumFromInt(1000000)), NumFromInt(origin[2])), NumFromInt(WebState(s).time))
WebTwoDigits(n) == <<48 + (n \div 10), 48 + (n % 10)>>
Document_get_lastModified(s, this) ==
  LET f == DateFields(WebNowOf(s)) IN
  Ok(s, Str(WebTwoDigits(f.month + 1) \o <<47>> \o WebTwoDigits(f.date) \o <<47>> \o WebPadded(f.year, 4) \o <<32>> \o WebTwoDigits(f.hour) \o <<58>> \o WebTwoDigits(f.minute) \o <<58>> \o WebTwoDigits(f.second)))

\* Cookies (RFC 6265bis §5). The agent's cookies holds [name, value, host, isHostOnly, path, expires, isSecure, isHttpOnly, site,
\* isPartitioned] in the order that they were made, where name and value are octets and expires is Absent for the session.
WebIsCookieless(s, doc) == ~WebIsActive(s, doc) \/ WebInPage(s, WebPageOf(s, doc), LAMBDA t : [s |-> t, v |-> WebOriginUrl(t).scheme \notin {N("http"), N("https")}]).v
WebHostWithin(host, domain) == host = domain \/ (Len(host) > Len(domain) /\ SubSeq(host, Len(host) - Len(domain), Len(host)) = <<46>> \o domain)
WebPathWithin(path, scope) ==
  Len(path) >= Len(scope) /\ SubSeq(path, 1, Len(scope)) = scope /\ (path = scope \/ scope[Len(scope)] = 47 \/ path[Len(scope) + 1] = 47)
WebCookieFits(cookie, url) ==
  /\ IF cookie.isHostOnly THEN WebUrlPart(url.host) = cookie.host ELSE WebHostWithin(WebUrlPart(url.host), cookie.host)
  /\ WebPathWithin(WebWritePath(url), cookie.path) /\ (cookie.isSecure => url.scheme = N("https"))
WebCookieTrim(units) == LET words == {i \in DOMAIN units : units[i] \notin {9, 32}} IN IF words = {} THEN <<>> ELSE SubSeq(units, CHOOSE i \in words : \A j \in words : i <= j, CHOOSE i \in words : \A j \in words : i >= j)
WebCookiePair(units) ==
  LET at == WebFirstOf(units, {61}, 1) IN
  IF at > Len(units) THEN <<<<>>, WebCookieTrim(units)>> ELSE <<WebCookieTrim(SubSeq(units, 1, at - 1)), WebCookieTrim(SubSeq(units, at + 1, Len(units)))>>
\* The number of some digits, of which one above 2^31 is 2^31 - 1, and -1 for other text.
WebDigitsOf(units) ==
  IF units = <<>> \/ \E i \in DOMAIN units : units[i] \notin 48..57 THEN -1
  ELSE LET n == StrToNum(units) IN IF NumLess(NumFromInt(2147483646), n) THEN 2147483647 ELSE NumToInt(n)
WebMonthNames == <<N("jan"), N("feb"), N("mar"), N("apr"), N("may"), N("jun"), N("jul"), N("aug"), N("sep"), N("oct"), N("nov"), N("dec")>>
\* A cookie's date (§5.1.1), or Absent.
WebCookieDate(units) ==
  LET isMark(c) == c = 9 \/ c \in 32..47 \/ c \in 59..64 \/ c \in 91..96 \/ c \in 123..126
      words == WebSplitOn([i \in DOMAIN units |-> IF isMark(units[i]) THEN 32 ELSE units[i]], 32)
      Step(acc, word) ==
        LET parts == WebSplitOn(word, 58)
            lower == WebLower(SubSeq(word, 1, IF Len(word) < 3 THEN Len(word) ELSE 3))
            month == WebIndexIn(WebMonthNames, lower)
            n == WebDigitsOf(word)
        IN CASE acc.time = <<>> /\ Len(parts) = 3 /\ (\A i \in DOMAIN parts : WebDigitsOf(parts[i]) >= 0 /\ Len(parts[i]) <= 2) -> [acc EXCEPT !.time = [i \in DOMAIN parts |-> WebDigitsOf(parts[i])]]
             [] acc.day = -1 /\ n >= 0 /\ Len(word) <= 2 -> [acc EXCEPT !.day = n]
             [] acc.month = 0 /\ month # 0 -> [acc EXCEPT !.month = month]
             [] acc.year = -1 /\ n >= 0 /\ Len(word) \in {2, 4} -> [acc EXCEPT !.year = IF n \in 70..99 THEN n + 1900 ELSE IF n \in 0..69 THEN n + 2000 ELSE n]
             [] OTHER -> acc
      found == WebFold(Step, [time |-> <<>>, day |-> -1, month |-> 0, year |-> -1], words)
  IN IF found.time = <<>> \/ found.day \notin 1..31 \/ found.month = 0 \/ found.year < 1601 THEN Absent
     ELSE IF found.time[1] > 23 \/ found.time[2] > 59 \/ found.time[3] > 59 THEN Absent
     ELSE MakeDate(MakeDay(NumFromInt(found.year), NumFromInt(found.month - 1), NumFromInt(found.day)), MakeTime(NumFromInt(found.time[1]), NumFromInt(found.time[2]), NumFromInt(found.time[3]), PosZero))
\* Whether a time is past, which a page without a time origin tells only of the years before any page.
WebIsExpired(s, t) == IF WebState(s).timeOrigin = Absent THEN IF NumLess(t, NumMul(NumFromInt(1000000000), NumFromInt(600))) THEN TRUE ELSE FALSE ELSE ~NumLess(WebNowOf(s), t)
WebCookies(s, url) == SelectSeq(WebState(s).cookies, LAMBDA cookie : WebCookieFits(cookie, url) /\ (IF cookie.expires = Absent THEN TRUE ELSE ~WebIsExpired(s, cookie.expires)))
WebCookieText(s, url) == WebCookieJoined(SelectSeq(WebCookies(s, url), LAMBDA cookie : ~cookie.isHttpOnly))
WebCookiesSent(s, url, isNear) == WebCookieJoined(SelectSeq(WebCookies(s, url), LAMBDA cookie : isNear \/ cookie.site \notin {N("lax"), N("strict")}))
WebCookiesSorted(found) ==
  ConcatMap(SortDescending({Len(found[i].path) : i \in DOMAIN found}), LAMBDA length : SelectSeq(found, LAMBDA cookie : Len(cookie.path) = length))
WebCookieJoined(found) ==
  LET sorted == WebCookiesSorted(found) IN
  SvgJoin([i \in DOMAIN sorted |-> (IF sorted[i].name = <<>> THEN <<>> ELSE Append(sorted[i].name, 61)) \o sorted[i].value], N("; "))
SortDescending(numbers) == IF numbers = {} THEN <<>> ELSE LET most == CHOOSE n \in numbers : \A m \in numbers : n >= m IN <<most>> \o SortDescending(numbers \ {most})
WebDefaultPath(url) ==
  LET path == WebWritePath(url)
      slashes == {i \in DOMAIN path : path[i] = 47}
      last == IF slashes = {} THEN 1 ELSE CHOOSE i \in slashes : \A j \in slashes : i >= j
  IN IF last = 1 THEN <<47>> ELSE SubSeq(path, 1, last - 1)
\* Sets a cookie from the octets that a script gives, or a response, which isHttp tells.
WebPutCookie(s, url, bytes, isHttp) ==
  LET parts == WebSplitOn(bytes, 59)
      pair == WebCookiePair(parts[1])
      attributes == [i \in 1..(Len(parts) - 1) |-> LET one == WebCookiePair(parts[i + 1]) IN IF one[1] = <<>> THEN <<WebLower(one[2]), <<>>>> ELSE <<WebLower(one[1]), one[2]>>]
  IN IF \E i \in DOMAIN bytes : bytes[i] \in (0..8) \cup (10..31) \cup {127} THEN s
     ELSE WebStoreCookie(s, url, pair[1], pair[2], SelectSeq(attributes, LAMBDA one : Len(one[2]) <= 1024), isHttp)
\* The storage model (§5.7), given a list of attributes, each <<name, value>>.
WebStoreCookie(s, url, name, value, attributes, isHttp) ==
  LET host == WebUrlPart(url.host)
      Given(key) == LET found == SelectSeq(attributes, LAMBDA one : one[1] = key) IN IF found = <<>> THEN Absent ELSE found[Len(found)][2]
      domain == LET given == Given(N("domain")) IN IF given = Absent THEN <<>> ELSE WebLower(IF given # <<>> /\ given[1] = 46 THEN Tail(given) ELSE given)
      path == Given(N("path"))
      age == Given(N("max-age"))
      isAge == IF age = Absent THEN FALSE ELSE WebDigitsOf(IF age # <<>> /\ age[1] = 45 THEN Tail(age) ELSE age) >= 0
      until == IF Given(N("expires")) = Absent THEN Absent ELSE WebCookieDate(Given(N("expires")))
      expires == IF ~isAge THEN until ELSE IF age[1] = 45 \/ StrToNum(age) = PosZero THEN PosZero ELSE IF WebState(s).timeOrigin = Absent THEN PosInf ELSE NumAdd(WebNowOf(s), NumMul(StrToNum(age), NumFromInt(1000)))
      isSecure == Given(N("secure")) # Absent
      isTrusted == url.scheme = N("https") \/ host \in {N("localhost"), N("127.0.0.1")}
      isHttpOnly == Given(N("httponly")) # Absent
      isDefault == IF path = Absent THEN TRUE ELSE IF path = <<>> THEN TRUE ELSE path[1] # 47
      cookie == [name |-> name, value |-> value, host |-> IF domain = <<>> THEN host ELSE domain, isHostOnly |-> domain = <<>>, isSecure |-> isSecure, isHttpOnly |-> isHttpOnly,
                 site |-> LET site == Given(N("samesite")) IN IF site = Absent THEN <<>> ELSE WebLower(site), expires |-> expires,
                 isPartitioned |-> Given(N("partitioned")) # Absent, path |-> IF isDefault THEN WebDefaultPath(url) ELSE path]
      known == WebState(s).cookies
      IsSame(one) == one.name = name /\ one.host = cookie.host /\ one.path = cookie.path /\ one.isHostOnly = cookie.isHostOnly /\ one.isPartitioned = cookie.isPartitioned
      kept == SelectSeq(known, LAMBDA one : ~IsSame(one))
      at == {i \in DOMAIN known : IsSame(known[i])}
      isPast == IF expires = Absent THEN FALSE ELSE IF expires = PosInf THEN FALSE ELSE WebIsExpired(s, expires)
      Starts(units, prefix) == LET lower == WebLower(units) IN Len(lower) >= Len(prefix) /\ SubSeq(lower, 1, Len(prefix)) = prefix
      isBare == name = <<>> /\ (value = <<>> \/ \E prefix \in {N("__secure-"), N("__host-"), N("__http-"), N("__host-http-")} : Starts(value, prefix))
      isRooted == isSecure /\ domain = <<>> /\ (IF path = Absent THEN FALSE ELSE path = <<47>>)
      \* A cookie without Secure doesn't hide a Secure one that a trustworthy page set.
      isHiding == ~isSecure /\ ~isTrusted /\ \E i \in DOMAIN known :
                    LET one == known[i] IN one.isSecure /\ one.name = name /\ (WebHostWithin(one.host, cookie.host) \/ WebHostWithin(cookie.host, one.host)) /\ WebPathWithin(cookie.path, one.path)
      isRefused == \/ isBare \/ Len(name) + Len(value) > 4096
                   \/ (domain # <<>> /\ (~WebHostWithin(host, domain) \/ (domain # host /\ 46 \notin Range(domain))))
                   \/ (~isHttp /\ (isHttpOnly \/ \E i \in at : known[i].isHttpOnly)) \/ (isSecure /\ ~isTrusted) \/ isHiding
                   \/ (~isSecure /\ (cookie.site = N("none") \/ cookie.isPartitioned \/ Starts(name, N("__secure-")) \/ Starts(name, N("__http-"))))
                   \/ (Starts(name, N("__host-")) /\ ~isRooted) \/ ((Starts(name, N("__http-")) \/ Starts(name, N("__host-http-"))) /\ ~(isHttp /\ isHttpOnly))
      stored == SetWebState(s, [cookies |-> IF isPast THEN kept ELSE IF at = {} THEN Append(known, cookie) ELSE [known EXCEPT ![CHOOSE i \in at : TRUE] = cookie]])
  IN CASE isRefused -> s
       [] isPast -> IF at = {} THEN s ELSE CookieChanged(stored, known[CHOOSE i \in at : TRUE], TRUE)
       [] at # {} /\ (\A i \in at : known[i] = cookie) -> s
       [] OTHER -> CookieChanged(stored, cookie, FALSE)
Document_get_cookie(s, this) ==
  IF WebIsCookieless(s, this) THEN Ok(s, EmptyStr) ELSE WebInPage(s, WebPageOf(s, this), LAMBDA t : Ok(t, Str(WebUtf8Decode(WebCookieText(t, WebOriginUrl(t))))))
Document_set_cookie(s, this, v) ==
  IF WebIsCookieless(s, this) THEN Ok(s, Undefined) ELSE WebInPage(s, WebPageOf(s, this), LAMBDA t : Ok(WebPutCookie(t, WebOriginUrl(t), WebUtf8Encode(v.value), FALSE), Undefined))

\* The navigator (§8.9.1), whose compatibility mode is Gecko: the one that gives every member of the standard.
Window_get_navigator(s, this) == WebSame(s, this, "navigator", "Navigator", <<>>)
Window_get_clientInformation(s, this) == Window_get_navigator(s, this)
NavigatorID_get_appCodeName(s, this) == Ok(s, SV("Mozilla"))
NavigatorID_get_appName(s, this) == Ok(s, SV("Netscape"))
NavigatorID_get_appVersion(s, this) == Ok(s, SV("5.0 (X11)"))
NavigatorID_get_platform(s, this) == Ok(s, SV("Linux x86_64"))
NavigatorID_get_product(s, this) == Ok(s, SV("Gecko"))
NavigatorID_get_productSub(s, this) == Ok(s, SV("20100101"))
NavigatorID_get_userAgent(s, this) == Ok(s, SV("Mozilla/5.0 (X11; Linux x86_64) Gecko/20100101 tla-ts"))
NavigatorID_get_vendor(s, this) == Ok(s, EmptyStr)
NavigatorID_get_vendorSub(s, this) == Ok(s, EmptyStr)
NavigatorID_taintEnabled(s, this, a) == Ok(s, False)
NavigatorID_get_oscpu(s, this) == Ok(s, SV("Linux x86_64"))
NavigatorLanguage_get_language(s, this) == Ok(s, SV("en-US"))
WebKeptArray(s, this, key, values) ==
  LET known == WebSlotOr(s, this, key, Null)
      made == WebFrozenArray(s, values)
  IN IF known # Null THEN Ok(s, known) ELSE Ok(SetSlots(made.s, this, key :> Val(made)), Val(made))
NavigatorLanguage_get_languages(s, this) == WebKeptArray(s, this, "languages", <<SV("en-US")>>)
NavigatorOnLine_get_onLine(s, this) == Ok(s, True)
NavigatorCookies_get_cookieEnabled(s, this) == Ok(s, True)
NavigatorConcurrentHardware_get_hardwareConcurrency(s, this) == Ok(s, IntV(1))
NavigatorPlugins_get_plugins(s, this) == WebSame(s, this, "plugins", "PluginArray", <<>>)
NavigatorPlugins_get_mimeTypes(s, this) == WebSame(s, this, "mimeTypes", "MimeTypeArray", <<>>)
NavigatorPlugins_javaEnabled(s, this, a) == Ok(s, False)
NavigatorPlugins_get_pdfViewerEnabled(s, this) == Ok(s, False)
PluginArray_refresh(s, this, a) == Ok(s, Undefined)
PluginArray_count(s, this) == 0
PluginArray_at(s, this, i) == Ok(s, Null)
PluginArray_get_length(s, this) == Ok(s, IntV(0))
PluginArray_names(s, this) == <<>>
PluginArray_named(s, this, name) == Ok(s, Null)
PluginArray_namedItem(s, this, a) == Ok(s, Null)
MimeTypeArray_count(s, this) == 0
MimeTypeArray_at(s, this, i) == Ok(s, Null)
MimeTypeArray_get_length(s, this) == Ok(s, IntV(0))
MimeTypeArray_names(s, this) == <<>>
MimeTypeArray_named(s, this, name) == Ok(s, Null)
MimeTypeArray_namedItem(s, this, a) == Ok(s, Null)
Navigator_get_userActivation(s, this) == WebSame(s, this, "userActivation", "UserActivation", <<>>)
UserActivation_get_hasBeenActive(s, this) == Ok(s, False)
UserActivation_get_isActive(s, this) == Ok(s, False)
WebHandledSchemes ==
  {N("bitcoin"), N("ftp"), N("ftps"), N("geo"), N("im"), N("irc"), N("ircs"), N("magnet"), N("mailto"), N("matrix"), N("mms"), N("news"), N("nntp"), N("openpgp4fpr"), N("sftp"),
   N("sip"), N("sms"), N("smsto"), N("ssh"), N("tel"), N("urn"), N("webcal"), N("wtai"), N("xmpp")}
WebProtocolHandler(s, a) ==
  LET scheme == WebLower(a[1].value)
      isWell == scheme \in WebHandledSchemes \/ (Len(scheme) >= 5 /\ SubSeq(scheme, 1, 4) = N("web+") /\ \A i \in 5..Len(scheme) : WebIsLowerAlpha(scheme[i]))
      parsed == WebEncodingParse(s, WebPage(s).document, a[2].value)
  IN CASE ~isWell -> WebThrow(s, "SecurityError")
       [] ~WebHasUnits(a[2].value, N("%s")) \/ ~parsed.ok -> WebThrow(s, "SyntaxError")
       [] parsed.url.scheme \notin {N("http"), N("https")} \/ WebWriteOrigin(parsed.url) # WebWriteOrigin(WebOriginUrl(s)) -> WebThrow(s, "SecurityError")
       [] OTHER -> Ok(s, Undefined)
NavigatorContentUtils_registerProtocolHandler(s, this, a) == WebProtocolHandler(s, a)
NavigatorContentUtils_unregisterProtocolHandler(s, this, a) == WebProtocolHandler(s, a)
WebBar(s, this, key) == WebSame(s, this, key, "BarProp", <<>>)
Window_get_locationbar(s, this) == WebBar(s, this, "locationbar")
Window_get_menubar(s, this) == WebBar(s, this, "menubar")
Window_get_personalbar(s, this) == WebBar(s, this, "personalbar")
Window_get_scrollbars(s, this) == WebBar(s, this, "scrollbars")
Window_get_statusbar(s, this) == WebBar(s, this, "statusbar")
Window_get_toolbar(s, this) == WebBar(s, this, "toolbar")
BarProp_get_visible(s, this) == Ok(s, True)
Window_get_status(s, this) == Ok(s, WebSlotOr(s, this, "status", EmptyStr))
Window_set_status(s, this, v) == Ok(SetSlots(s, this, [status |-> v]), Undefined)
Window_get_external(s, this) == WebSame(s, this, "external", "External", <<>>)
External_AddSearchProvider(s, this, a) == Ok(s, Undefined)
External_IsSearchProviderInstalled(s, this, a) == Ok(s, Undefined)
Window_get_originAgentCluster(s, this) == Ok(s, False)
\* A window that can't show simple dialogs (§8.8.1), since nobody is there to answer them.
Window_alert(s, this, a) == Ok(s, Undefined)
Window_confirm(s, this, a) == Ok(s, False)
Window_prompt(s, this, a) == Ok(s, Null)
Window_print(s, this, a) == Ok(s, Undefined)
DOMStringList_count(s, this) == Len(O(s, this).slots.names)
DOMStringList_at(s, this, i) == Ok(s, O(s, this).slots.names[i + 1])
DOMStringList_get_length(s, this) == Ok(s, IntV(DOMStringList_count(s, this)))
DOMStringList_contains(s, this, a) == Ok(s, Bool(a[1] \in Range(O(s, this).slots.names)))
WebAncestorOrigins(s, id) ==
  LET container == WebPageAt(s, id).container
      parent == WebPageOfNode(s, container)
  IN IF container = Null THEN <<>> ELSE IF parent = 0 THEN <<>> ELSE <<Str(WebWriteOrigin(WebOriginUrl(EnterRealm(s, parent))))>> \o WebAncestorOrigins(s, parent)
Location_get_ancestorOrigins(s, this) == WebSame(s, this, "ancestorOrigins", "DOMStringList", [names |-> WebAncestorOrigins(s, s.realmId)])

\* A page's session history (§7.4), whose entries are [url, state, doc] with the state as a serialized message. The slot
\* shownState of the History object is the state's value for its entry.
WebHistoryOf(s) ==
  LET page == WebPage(s) IN IF page.entries # <<>> THEN page.entries ELSE <<[url |-> O(s, page.document).slots.url, state |-> Absent, doc |-> page.document]>>
WebEntryAt(s) == IF WebPage(s).entries = <<>> THEN 1 ELSE WebPage(s).entry
WebHistoryPut(s, entry, isReplacing) ==
  LET at == WebEntryAt(s)
      entries == WebHistoryOf(s)
  IN IF isReplacing \/ WebPage(s).isInitial THEN SetWebPage(s, [entries |-> [entries EXCEPT ![at] = entry], entry |-> at])
     ELSE SetWebPage(s, [entries |-> Append(SubSeq(entries, 1, at), entry), entry |-> at + 1])
WebStateValue(s, message) == IF message = Absent THEN [s |-> s, v |-> Null] ELSE LET r == WebDeserializeWith(s, message) IN [s |-> r.s, v |-> Val(r).value]
WebShowState(s, message) == LET r == WebStateValue(s, message) IN SetWebPage(r.s, [shownState |-> r.v])
Window_get_history(s, this) == WebSame(s, this, "history", "History", [page |-> s.realmId])
WebHistoryIn(s, this, Run(_)) ==
  LET page == O(s, this).slots.page IN IF ~WebIsActive(s, WebPageAt(s, page).document) \/ WebPageAt(s, page).isClosed THEN WebThrow(s, "SecurityError") ELSE WebInPage(s, page, Run)
History_get_length(s, this) == WebHistoryIn(s, this, LAMBDA t : Ok(t, IntV(Len(WebHistoryOf(t)))))
History_get_state(s, this) == WebHistoryIn(s, this, LAMBDA t : Ok(t, WebPage(t).shownState))
History_get_scrollRestoration(s, this) == WebHistoryIn(s, this, LAMBDA t : Ok(t, WebSlotOr(t, this, "restoration", SV("auto"))))
History_set_scrollRestoration(s, this, v) == WebHistoryIn(s, this, LAMBDA t : Ok(SetSlots(t, this, [restoration |-> v]), Undefined))
WebCanRewrite(from, to) ==
  /\ from.scheme = to.scheme /\ from.username = to.username /\ from.password = to.password /\ from.host = to.host /\ from.port = to.port
  /\ CASE to.scheme \in {N("http"), N("https")} -> TRUE [] to.scheme = N("file") -> from.path = to.path [] OTHER -> from.path = to.path /\ from.query = to.query
WebUpdateHistory(s, a, isReplacing) ==
  LET doc == WebPage(s).document
      message == WebSerializeWith(s, a[1], <<>>)
      parsed == IF a[3] \in {Null, Absent, EmptyStr} THEN [ok |-> TRUE, url |-> WebDocumentUrl(s, doc)] ELSE WebEncodingParse(message.s, doc, a[3].value)
      url == WebWriteUrl(parsed.url)
      s1 == WebHistoryPut(message.s, [url |-> url, state |-> Val(message), doc |-> doc], isReplacing)
  IN IF IsAbrupt(message) THEN message ELSE IF ~parsed.ok THEN WebThrow(message.s, "SecurityError") ELSE IF ~WebCanRewrite(WebDocumentUrl(s, doc), parsed.url) THEN WebThrow(message.s, "SecurityError")
     ELSE Ok(WebShowState(SetSlots(s1, doc, [url |-> url]), Val(message)), Undefined)
History_pushState(s, this, a) == WebHistoryIn(s, this, LAMBDA t : WebUpdateHistory(t, a, FALSE))
History_replaceState(s, this, a) == WebHistoryIn(s, this, LAMBDA t : WebUpdateHistory(t, a, TRUE))
WebTraverseLater(t, delta) ==
  IF delta = 0 THEN WebNavigatePage(t, t.realmId, WebPageUrl(t)) ELSE WebAddTimer(t, NumFromInt(0), [kind |-> "traverse", delta |-> delta]).s
History_go(s, this, a) == WebHistoryIn(s, this, LAMBDA t : Ok(WebTraverseLater(t, NumToInt(a[1].value)), Undefined))
History_back(s, this, a) == WebHistoryIn(s, this, LAMBDA t : Ok(WebTraverseLater(t, -1), Undefined))
History_forward(s, this, a) == WebHistoryIn(s, this, LAMBDA t : Ok(WebTraverseLater(t, 1), Undefined))
Location_reload(s, this, a) == Ok(WebTraverseLater(s, 0), Undefined)
WebRunTraverse(s, task) ==
  LET entries == WebHistoryOf(s)
      at == WebEntryAt(s) + task.delta
      entry == entries[at]
      doc == WebPage(s).document
      old == WebDocumentUrl(s, doc)
      url == WebParseUrl(entry.url, Empty).url
      s1 == WebShowState(SetSlots(SetWebPage(s, [entries |-> entries, entry |-> at]), doc, [url |-> entry.url]), entry.state)
      popped == WebFireWith(s1, Intrinsic(s1, "GlobalObject"), "PopStateEvent", N("popstate"), [state |-> WebPage(s1).shownState]).s
      isHashed == url.fragment # old.fragment /\ WebWriteUrlWithout(url) = WebWriteUrlWithout(old)
  IN IF at \notin DOMAIN entries THEN s ELSE IF entry.doc # doc THEN WebStopWhere("a page's second document")
     ELSE IF isHashed THEN WebHashChange(popped, [old |-> WebWriteUrl(old), new |-> entry.url]) ELSE popped

\* Drag data (§6.11), without a pointer to drag. A store's items are [kind, type, data, object].
DataTransfer_new(s, this, a) == Ok(SetSlots(s, this, [dropEffect |-> SV("none"), effectAllowed |-> SV("none"), store |-> <<>>, isWritable |-> TRUE]), this)
DataTransfer_get_dropEffect(s, this) == Ok(s, O(s, this).slots.dropEffect)
DataTransfer_set_dropEffect(s, this, v) == Ok(IF v \in {SV("none"), SV("copy"), SV("link"), SV("move")} THEN SetSlots(s, this, [dropEffect |-> v]) ELSE s, Undefined)
DataTransfer_get_effectAllowed(s, this) == Ok(s, O(s, this).slots.effectAllowed)
DataTransfer_set_effectAllowed(s, this, v) ==
  Ok(IF v \in {SV("none"), SV("copy"), SV("copyLink"), SV("copyMove"), SV("link"), SV("linkMove"), SV("move"), SV("all"), SV("uninitialized")} THEN SetSlots(s, this, [effectAllowed |-> v]) ELSE s, Undefined)
DataTransfer_setDragImage(s, this, a) == Ok(s, Undefined)
WebDragStore(s, transfer) == O(s, transfer).slots.store
\* The frozen array of types stays the same until the store changes.
WebSetStore(s, transfer, store) ==
  LET files == WebSlotOr(s, transfer, "files", Null)
      held == SelectSeq(store, LAMBDA x : x.kind = "file")
      s1 == SetSlots(s, transfer, [store |-> store, types |-> Null])
  IN IF files = Null THEN s1 ELSE SetSlots(s1, files, [files |-> [i \in DOMAIN held |-> held[i].data]])
WebDragFormat(units) == LET lower == WebLower(units) IN IF lower = N("text") THEN N("text/plain") ELSE IF lower = N("url") THEN N("text/uri-list") ELSE lower
DataTransfer_get_types(s, this) ==
  LET store == WebDragStore(s, this)
      strings == SelectSeq(store, LAMBDA x : x.kind = "string")
  IN WebKeptArray(s, this, "types", [i \in DOMAIN strings |-> Str(strings[i].type)] \o (IF Len(strings) = Len(store) THEN <<>> ELSE <<SV("Files")>>))
DataTransfer_getData(s, this, a) ==
  LET found == SelectSeq(WebDragStore(s, this), LAMBDA x : x.kind = "string" /\ x.type = WebDragFormat(a[1].value))
      lines == SelectSeq(WebSplitOn([i \in DOMAIN found[1].data |-> IF found[1].data[i] = 13 THEN 10 ELSE found[1].data[i]], 10), LAMBDA line : line # <<>> /\ (IF line = <<>> THEN FALSE ELSE line[1] # 35))
  IN Ok(s, IF found = <<>> THEN EmptyStr ELSE IF WebLower(a[1].value) = N("url") THEN IF lines = <<>> THEN EmptyStr ELSE Str(lines[1]) ELSE Str(found[1].data))
WebDragItem(kind, type, data) == [kind |-> kind, type |-> type, data |-> data, object |-> Null]
DataTransfer_setData(s, this, a) ==
  LET type == WebDragFormat(a[1].value)
      others == SelectSeq(WebDragStore(s, this), LAMBDA x : ~(x.kind = "string" /\ x.type = type))
  IN Ok(WebSetStore(s, this, Append(others, WebDragItem("string", type, a[2].value))), Undefined)
DataTransfer_clearData(s, this, a) ==
  LET type == IF a[1] = Absent THEN <<>> ELSE WebDragFormat(a[1].value) IN Ok(WebSetStore(s, this, SelectSeq(WebDragStore(s, this), LAMBDA x : x.kind = "file" \/ (type # <<>> /\ x.type # type))), Undefined)
DataTransfer_get_files(s, this) ==
  LET held == SelectSeq(WebDragStore(s, this), LAMBDA x : x.kind = "file") IN WebSame(s, this, "files", "FileList", [files |-> [i \in DOMAIN held |-> held[i].data]])
DataTransfer_get_items(s, this) == WebSame(s, this, "items", "DataTransferItemList", [transfer |-> this])
WebDragOf(s, this) == O(s, this).slots.transfer
DataTransferItemList_count(s, this) == Len(WebDragStore(s, WebDragOf(s, this)))
DataTransferItemList_at(s, this, i) ==
  LET transfer == WebDragOf(s, this)
      item == WebDragStore(s, transfer)[i + 1]
      made == WebAlloc(s, "DataTransferItem", [transfer |-> transfer])
  IN IF item.object # Null THEN Ok(s, item.object) ELSE Ok(SetSlots(made.s, transfer, [store |-> [WebDragStore(s, transfer) EXCEPT ![i + 1].object = made.v]]), made.v)
DataTransferItemList_get_length(s, this) == Ok(s, IntV(DataTransferItemList_count(s, this)))
DataTransferItemList_add(s, this, a) ==
  LET transfer == WebDragOf(s, this)
      store == WebDragStore(s, transfer)
      isFile == IsObject(a[1])
      type == IF isFile THEN O(s, a[1]).slots.mime ELSE WebLower(a[2].value)
      isKnown == ~isFile /\ \E i \in DOMAIN store : store[i].kind = "string" /\ store[i].type = type
      s1 == WebSetStore(s, transfer, Append(store, IF isFile THEN WebDragItem("file", type, a[1]) ELSE WebDragItem("string", type, a[1].value)))
  IN IF isKnown THEN WebThrow(s, "NotSupportedError") ELSE DataTransferItemList_at(s1, this, Len(store))
DataTransferItemList_remove(s, this, a) ==
  LET transfer == WebDragOf(s, this)
      store == WebDragStore(s, transfer)
      at == NumToInt(a[1].value) + 1
  IN Ok(IF at \in DOMAIN store THEN WebSetStore(s, transfer, SubSeq(store, 1, at - 1) \o SubSeq(store, at + 1, Len(store))) ELSE s, Undefined)
DataTransferItemList_clear(s, this, a) == Ok(WebSetStore(s, WebDragOf(s, this), <<>>), Undefined)
WebDragFind(s, item) == SelectSeq(WebDragStore(s, WebDragOf(s, item)), LAMBDA x : x.object = item)
DataTransferItem_get_kind(s, this) == LET found == WebDragFind(s, this) IN Ok(s, IF found = <<>> THEN EmptyStr ELSE IF found[1].kind = "file" THEN SV("file") ELSE SV("string"))
DataTransferItem_get_type(s, this) == LET found == WebDragFind(s, this) IN Ok(s, IF found = <<>> THEN EmptyStr ELSE Str(found[1].type))
DataTransferItem_getAsFile(s, this, a) == LET found == WebDragFind(s, this) IN Ok(s, IF found = <<>> THEN Null ELSE IF found[1].kind = "file" THEN found[1].data ELSE Null)
DataTransferItem_getAsString(s, this, a) ==
  LET found == WebDragFind(s, this)
      isText == found # <<>> /\ (IF found = <<>> THEN FALSE ELSE found[1].kind = "string")
  IN Ok(IF a[1] = Null \/ ~isText THEN s ELSE WebAddTimer(s, NumFromInt(0), [kind |-> "timer", handler |-> a[1], args |-> <<Str(found[1].data)>>, handle |-> 0, isRepeating |-> FALSE]).s, Undefined)

\* Origins as objects (§7.1.1.1): the slot origin is a URL, or Absent for an opaque one.
WebOriginObject(s, url) == LET made == WebAlloc(s, "Origin", [origin |-> IF WebWriteOrigin(url) = N("null") THEN Absent ELSE url]) IN Ok(made.s, made.v)
Origin_new(s, this, a) == Ok(SetSlots(s, this, [origin |-> Absent]), this)
Origin_get_opaque(s, this) == Ok(s, Bool(O(s, this).slots.origin = Absent))
Origin_from(s, this, a) ==
  LET v == a[1]
      parsed == IF IsObject(v) THEN [ok |-> FALSE] ELSE IF v.type = "string" THEN WebParseUrl(WebScalar(v.value), Empty) ELSE [ok |-> FALSE]
      made == WebAlloc(s, "Origin", [origin |-> O(s, v).slots.origin])
  IN IF IsObject(v)
     THEN CASE WebIs(s, v, "Origin") -> Ok(made.s, made.v)
            [] WebIs(s, v, "Window") -> WebOriginObject(s, WebOriginUrl(EnterRealm(s, WebPageOf(s, v))))
            [] WebIs(s, v, "URL") -> WebOriginObject(s, O(s, v).slots.url)
            [] WebIsNode(s, v) /\ WebIsHtml(s, v, {N("a"), N("area")}) ->
                 LET link == WebEncodingParse(s, O(s, v).slots.doc, WebAttrOf(s, v, N("href"))) IN IF WebHasAttr(s, v, N("href")) /\ link.ok THEN WebOriginObject(s, link.url) ELSE ThrowTypeError(s)
            [] OTHER -> ThrowTypeError(s)
     ELSE IF parsed.ok THEN WebOriginObject(s, parsed.url) ELSE ThrowTypeError(s)
WebSameSite(first, second) ==
  LET one == WebSplitOn(WebUrlPart(first.host), 46)
      two == WebSplitOn(WebUrlPart(second.host), 46)
      Ends(labels) == SubSeq(labels, IF Len(labels) < 2 THEN 1 ELSE Len(labels) - 1, Len(labels))
  IN IF first.scheme # second.scheme THEN FALSE ELSE IF first.host = second.host THEN TRUE ELSE IF Ends(one) # Ends(two) \/ Len(one) = 1 \/ Len(two) = 1 THEN FALSE
     ELSE IF Len(one[Len(one)]) > 2 THEN TRUE ELSE WebStopWhere("whether two hosts share a registrable domain")
Origin_isSameOrigin(s, this, a) ==
  LET first == O(s, this).slots.origin
      second == O(s, a[1]).slots.origin
  IN Ok(s, Bool(IF this = a[1] THEN TRUE ELSE IF first = Absent \/ second = Absent THEN FALSE ELSE WebWriteOrigin(first) = WebWriteOrigin(second)))
Origin_isSameSite(s, this, a) ==
  LET first == O(s, this).slots.origin
      second == O(s, a[1]).slots.origin
  IN Ok(s, Bool(IF this = a[1] THEN TRUE ELSE IF first = Absent \/ second = Absent THEN FALSE ELSE WebSameSite(first, second)))

\* Autocapitalization and autocorrection (§6.8.6 and §6.8.7), nonces and scripts.
WebTypists == {N("button"), N("fieldset"), N("input"), N("output"), N("select"), N("textarea")}
WebTypistForm(s, this) == IF WebIsHtml(s, this, WebTypists) THEN WebFormOwner(s, this) ELSE Null
WebCapitalized(s, this) ==
  LET text == WebAttrOrAbsent(s, this, N("autocapitalize"))
      word == WebLower(text)
      form == WebTypistForm(s, this)
  IN CASE text = Absent -> IF form = Null THEN <<>> ELSE WebCapitalized(s, form)
       [] word = <<>> -> IF form = Null THEN <<>> ELSE WebCapitalized(s, form)
       [] word \in {N("off"), N("none")} -> N("none") [] word \in {N("words"), N("characters")} -> word [] OTHER -> N("sentences")
HTMLElement_get_autocapitalize(s, this) == Ok(s, Str(WebCapitalized(s, this)))
HTMLElement_set_autocapitalize(s, this, v) == WebSetText(s, this, N("autocapitalize"), v.value)
WebCorrected(s, this) ==
  LET text == WebAttrOrAbsent(s, this, N("autocorrect"))
      form == WebTypistForm(s, this)
  IN IF WebIsHtml(s, this, {N("input")}) /\ WebLower(WebAttrOf(s, this, N("type"))) \in {N("url"), N("email"), N("password")} THEN FALSE
     ELSE IF text # Absent THEN WebLower(text) # N("off") ELSE form = Null \/ (IF form = Null THEN TRUE ELSE WebCorrected(s, form))
HTMLElement_get_autocorrect(s, this) == Ok(s, Bool(WebCorrected(s, this)))
HTMLElement_set_autocorrect(s, this, v) == WebSetText(s, this, N("autocorrect"), IF v = True THEN N("on") ELSE N("off"))
HTMLElement_get_accessKeyLabel(s, this) == Ok(s, EmptyStr)
HTMLOrSVGOrMathMLElement_get_nonce(s, this) == Ok(s, WebSlotOr(s, this, "nonce", Str(WebAttrOf(s, this, N("nonce")))))
HTMLOrSVGOrMathMLElement_set_nonce(s, this, v) == Ok(SetSlots(s, this, [nonce |-> v]), Undefined)
HTMLScriptElement_supports(s, this, a) == Ok(s, Bool(a[1] \in {SV("classic"), SV("module"), SV("importmap")}))
HTMLScriptElement_get_innerText(s, this) == HTMLElement_get_innerText(s, this)
HTMLScriptElement_set_innerText(s, this, v) == HTMLElement_set_innerText(s, this, v)

\* The autocomplete attribute (§4.10.19.7), whose getter gives its autofill detail tokens.
WebAutofillPlain ==
  {N("name"), N("honorific-prefix"), N("given-name"), N("additional-name"), N("family-name"), N("honorific-suffix"), N("nickname"), N("username"), N("new-password"), N("current-password"),
   N("one-time-code"), N("organization-title"), N("organization"), N("street-address"), N("address-line1"), N("address-line2"), N("address-line3"), N("address-level4"), N("address-level3"),
   N("address-level2"), N("address-level1"), N("country"), N("country-name"), N("postal-code"), N("cc-name"), N("cc-given-name"), N("cc-additional-name"), N("cc-family-name"), N("cc-number"),
   N("cc-exp"), N("cc-exp-month"), N("cc-exp-year"), N("cc-csc"), N("cc-type"), N("transaction-currency"), N("transaction-amount"), N("language"), N("bday"), N("bday-day"), N("bday-month"),
   N("bday-year"), N("sex"), N("url"), N("photo")}
WebAutofillContact == {N("tel"), N("tel-country-code"), N("tel-national"), N("tel-area-code"), N("tel-local"), N("tel-local-prefix"), N("tel-local-suffix"), N("tel-extension"), N("email"), N("impp")}
WebAutofill(s, this) ==
  LET words == WebSplit(WebLower(WebAttrOf(s, this, N("autocomplete"))), 1, 1, <<>>)
      isHidden == WebIsHtml(s, this, {N("input")}) /\ WebInputType(s, this) = N("hidden")
      hasKey == words # <<>> /\ (IF words = <<>> THEN FALSE ELSE words[Len(words)] = N("webauthn"))
      list == IF hasKey THEN SubSeq(words, 1, Len(words) - 1) ELSE words
      last == list[Len(list)]
      isContact == last \in WebAutofillContact
      hasMode == isContact /\ Len(list) >= 2 /\ (IF Len(list) < 2 THEN FALSE ELSE list[Len(list) - 1] \in {N("home"), N("work"), N("mobile"), N("fax"), N("pager")})
      before == Len(list) - (IF hasMode THEN 2 ELSE 1)
      hasPlace == before >= 1 /\ (IF before < 1 THEN FALSE ELSE list[before] \in {N("shipping"), N("billing")})
      rest == IF hasPlace THEN before - 1 ELSE before
      isSection == rest = 1 /\ (IF rest # 1 THEN FALSE ELSE Len(list[1]) >= 8 /\ SubSeq(list[1], 1, 8) = N("section-"))
  IN CASE words = <<>> -> <<>>
       [] list = <<>> -> IF isHidden THEN <<>> ELSE N("webauthn")
       [] last \in {N("on"), N("off")} -> IF Len(words) = 1 /\ ~isHidden THEN last ELSE <<>>
       [] last \notin WebAutofillPlain /\ ~isContact -> <<>>
       [] rest = 0 \/ isSection -> SvgJoin(words, <<32>>)
       [] OTHER -> <<>>
HTMLInputElement_get_autocomplete(s, this) == Ok(s, Str(WebAutofill(s, this)))
HTMLInputElement_set_autocomplete(s, this, v) == WebSetText(s, this, N("autocomplete"), v.value)
HTMLSelectElement_get_autocomplete(s, this) == Ok(s, Str(WebAutofill(s, this)))
HTMLSelectElement_set_autocomplete(s, this, v) == WebSetText(s, this, N("autocomplete"), v.value)
HTMLTextAreaElement_get_autocomplete(s, this) == Ok(s, Str(WebAutofill(s, this)))
HTMLTextAreaElement_set_autocomplete(s, this, v) == WebSetText(s, this, N("autocomplete"), v.value)
\* A picker needs a user's activation, which no script here has.
HTMLInputElement_showPicker(s, this, a) == IF WebIsDisabled(s, this) \/ WebHasAttr(s, this, N("readonly")) THEN WebThrow(s, "InvalidStateError") ELSE WebThrow(s, "NotAllowedError")
HTMLSelectElement_showPicker(s, this, a) == IF WebIsDisabled(s, this) THEN WebThrow(s, "InvalidStateError") ELSE WebThrow(s, "NotAllowedError")

\* The constructors Option, Image and Audio (§4.8.3, §4.8.9 and §4.10.10), whose new.target can be a subclass.
WebFactory(s, nt, name, local) ==
  LET proto == GetPrototypeFromConstructor(s, nt, "Web" \o name \o "Prototype")
      made == WebNewElement(proto.s, WebPage(proto.s).document, WebHtmlNamespace, Null, local)
  IN IF IsAbrupt(proto) THEN proto ELSE Ok(SetO(made.s, made.v, [O(made.s, made.v) EXCEPT !.proto = Val(proto)]), made.v)
HTMLOptionElement_factory(s, nt, a) ==
  LET made == WebFactory(s, nt, "HTMLOptionElement", N("option"))
      option == Val(made)
      text == WebNewText(made.s, O(made.s, option).slots.doc, a[1].value)
      s1 == IF a[1] = EmptyStr THEN made.s ELSE WebInsert(text.s, text.v, option, Null)
      s2 == IF a[2] = Absent THEN s1 ELSE WebSetText(s1, option, N("value"), a[2].value).s
      s3 == IF a[3] = True THEN WebSetText(s2, option, N("selected"), <<>>).s ELSE s2
  IN IF IsAbrupt(made) THEN made ELSE Ok(SetSlots(s3, option, [isSelected |-> a[4] = True]), option)
HTMLImageElement_factory(s, nt, a) ==
  LET made == WebFactory(s, nt, "HTMLImageElement", N("img"))
      Sized(state, name, v) == IF v = Absent THEN state ELSE WebSetText(state, Val(made), name, NumToString(v.value)).s
  IN IF IsAbrupt(made) THEN made ELSE Ok(Sized(Sized(made.s, N("width"), a[1]), N("height"), a[2]), Val(made))
HTMLAudioElement_factory(s, nt, a) ==
  LET made == WebFactory(s, nt, "HTMLAudioElement", N("audio"))
      s1 == IF IsAbrupt(made) THEN made.s ELSE WebSetText(made.s, Val(made), N("preload"), N("auto")).s
  IN IF IsAbrupt(made) THEN made ELSE Ok(IF a[1] = Absent THEN s1 ELSE WebSetText(s1, Val(made), N("src"), a[1].value).s, Val(made))
