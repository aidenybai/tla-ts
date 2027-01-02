\* Script control of the user's preferences (Media Queries 5, §13). An override holds for every page of its origin.
TasteFeature(name) ==
  CASE name = "colorScheme" -> N("prefers-color-scheme") [] name = "contrast" -> N("prefers-contrast") [] name = "reducedMotion" -> N("prefers-reduced-motion")
    [] name = "reducedTransparency" -> N("prefers-reduced-transparency") [] OTHER -> N("prefers-reduced-data")
TasteNames == <<"colorScheme", "contrast", "reducedMotion", "reducedTransparency", "reducedData">>
TasteOrigin(s, id) == WebUrlOrigin(NavOriginAt(s, id))
TasteAt(s, id, name) == LET key == <<TasteOrigin(s, id), name>> IN IF key \in DOMAIN WebState(s).tastes THEN WebState(s).tastes[key] ELSE Absent
\* What media features have in a page by its overrides, but for the color scheme (CssSchemeWords).
TasteWords(s, id) ==
  LET set == SelectSeq(TasteNames, LAMBDA name : name # "colorScheme" /\ TasteAt(s, id, name) # Absent)
  IN IF WebState(s).tastes = <<>> THEN <<>> ELSE [i \in DOMAIN set |-> TasteFeature(set[i]) \o <<58>> \o TasteAt(s, id, set[i])] \o <<>>
TasteOwn(s, this) == TasteAt(s, WebHomeOf(s, this), O(s, this).slots.name)
TasteValue(s, this) == LET own == TasteOwn(s, this) IN IF own # Absent THEN own ELSE CHOOSE word \in CssMediaWords[TasteFeature(O(s, this).slots.name)][2] : TRUE
TasteValues(name) ==
  CASE name = "colorScheme" -> <<N("light"), N("dark")>> [] name = "contrast" -> <<N("more"), N("less"), N("no-preference")>> [] OTHER -> <<N("reduce"), N("no-preference")>>
Navigator_get_preferences(s, this) == WebSame(s, this, "preferences", "PreferenceManager", [realm |-> WebHomeOf(s, this)])
TasteObject(s, this, name) == WebSame(s, this, name, "PreferenceObject", DeviceTarget @@ [name |-> name, realm |-> WebHomeOf(s, this)])
PreferenceManager_get_colorScheme(s, this) == TasteObject(s, this, "colorScheme")
PreferenceManager_get_contrast(s, this) == TasteObject(s, this, "contrast")
PreferenceManager_get_reducedMotion(s, this) == TasteObject(s, this, "reducedMotion")
PreferenceManager_get_reducedTransparency(s, this) == TasteObject(s, this, "reducedTransparency")
PreferenceManager_get_reducedData(s, this) == TasteObject(s, this, "reducedData")
PreferenceObject_get_override(s, this) == LET own == TasteOwn(s, this) IN Ok(s, IF own = Absent THEN Null ELSE Str(own))
PreferenceObject_get_value(s, this) == Ok(s, Str(TasteValue(s, this)))
PreferenceObject_get_validValues(s, this) == LET words == TasteValues(O(s, this).slots.name) IN WebKeptArray(s, this, "validValues", [i \in DOMAIN words |-> Str(words[i])] \o <<>>)
\* Changes an override and tells the objects whose value it changes, the one that asked for it at once and even where its value stays.
TastePut(s, this, tastes, isTold) ==
  LET name == O(s, this).slots.name
      origin == TasteOrigin(s, WebHomeOf(s, this))
      s1 == WebUnlaid(SetWebState(s, [tastes |-> tastes]))
      Held(t, id) ==
        LET navigator == IF WebPageAt(t, id).isClosed THEN Absent ELSE IF TasteOrigin(t, id) # origin THEN Absent ELSE WebSlotOr(t, Intrinsic(EnterRealm(t, id), "GlobalObject"), "navigator", Absent)
            manager == IF navigator = Absent THEN Absent ELSE WebSlotOr(t, navigator, "preferences", Absent)
        IN IF manager = Absent THEN Absent ELSE WebSlotOr(t, manager, name, Absent)
      Tell(t, id) == LET object == Held(t, id) IN IF object \in {Absent, this} THEN t ELSE WebInPage(t, id, LAMBDA u : [s |-> DeviceFireLater(u, object, N("change"))]).s
        isChanged == TasteValue(s, this) # TasteValue(s1, this)
      told == IF isChanged THEN WebFold(Tell, s1, [i \in 1..Len(s.realms) |-> i] \o <<>>) ELSE s1
  IN IF isChanged \/ isTold THEN WebFire(told, this, N("change")).s ELSE told
TasteClear(s, this) ==
  LET key == <<TasteOrigin(s, WebHomeOf(s, this)), O(s, this).slots.name>>
      tastes == WebState(s).tastes
  IN IF TasteOwn(s, this) = Absent THEN s ELSE TastePut(s, this, [kept \in DOMAIN tastes \ {key} |-> tastes[kept]] @@ <<>>, TRUE)
PreferenceObject_clearOverride(s, this, a) == Ok(TasteClear(s, this), Undefined)
\* A page may override what it likes, unless its origin is opaque.
PreferenceObject_requestOverride(s, this, a) ==
  LET origin == TasteOrigin(s, WebHomeOf(s, this))
      name == O(s, this).slots.name
      own == TasteOwn(s, this)
      bad == WebException(s, "SyntaxError", N("The value isn't one of the preference's valid values"))
  IN IF ~DeviceIsLive(s, WebHomeOf(s, this)) \/ origin = <<>> THEN WebRejectedWith(s, "NotAllowedError")
     ELSE IF a[1] \in {Null, EmptyStr} THEN WebResolved(TasteClear(s, this), Undefined)
     ELSE IF a[1].value \notin Range(TasteValues(name)) THEN WebRejected(SetSlots(bad.s, bad.v, [name |-> N("TypeError")]), bad.v)
     ELSE IF a[1].value = own THEN WebResolved(s, Undefined)
     ELSE WebResolved(TastePut(s, this, (<<origin, name>> :> a[1].value) @@ WebState(s).tastes, own = Absent), Undefined)
