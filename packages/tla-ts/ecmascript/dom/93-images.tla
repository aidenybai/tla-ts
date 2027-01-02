\* Images (HTML §4.8.4). An img element's slot image is [current, pending, run, source, waiting, resume]: its image requests, the number of
\* its last update, its last selected source, the promises of decode, the request whose loading waits for a lazy image, or Absent, and wide,
\* its last auto-sizes width. A
\* request is [id, url, state, density, data], whose state is "unavailable", "partial", "complete" or "broken", and whose data is a decoded image's [width, height, ratio, isShared], each side Absent for none.
ImageRequest == [id |-> 0, url |-> <<>>, state |-> "unavailable", density |-> OneNum, data |-> Absent, at |-> Absent]
ImageOf(s, element) == WebSlotOr(s, element, "image", [current |-> ImageRequest, pending |-> Absent, run |-> 0, source |-> Absent, waiting |-> <<>>, resume |-> Absent, wide |-> Absent])
ImageIs(s, node) == WebIsHtml(s, node, {N("img")}) \/ ImageIsSvg(s, node)
ImageIsSvg(s, node) == WebIs(s, node, "SVGImageElement") \/ (IF WebIs(s, node, "SVGFEImageElement") THEN FilterImageOf(s, node) = Absent ELSE FALSE)
\* The address of an image's own source, or Absent.
ImageSrc(s, element) == IF ImageIsSvg(s, element) THEN LET i == SvgHref(s, element) IN IF i = 0 THEN WebAttrOrAbsent(s, element, N("href")) ELSE O(s, element).slots.attrs[i].value ELSE WebAttrOrAbsent(s, element, N("src"))
ImageSrcOr(s, element) == LET src == ImageSrc(s, element) IN IF src = Absent THEN <<>> ELSE src
ImageInPicture(s, node) == WebIsHtml(s, O(s, node).slots.parent, {N("picture")})
ImageUsesSet(s, element) == WebHasAttr(s, element, N("srcset")) \/ ImageInPicture(s, element)
ImageIsLazy(s, element) == WebLower(WebAttrOr(s, element, N("loading"), <<>>)) = N("lazy")
\* Changes an element's image, and settles the promises that waited for that.
ImagePut(s, element, fields) ==
  LET image == fields @@ ImageOf(s, element)
      IsWaiting(entry) == entry.id = image.current.id /\ image.current.state \in {"unavailable", "partial"}
      Settle(t, entry) == ImageTask(t, element, [step |-> "settle", promise |-> entry.promise, isOk |-> entry.id = image.current.id /\ image.current.state = "complete"])
      settled == SelectSeq(image.waiting, LAMBDA entry : ~IsWaiting(entry))
      s1 == SetSlots(s, element, [image |-> [image EXCEPT !.waiting = SelectSeq(@, IsWaiting)]])
  IN IF image.waiting = <<>> THEN s1 ELSE WebFold(Settle, s1, settled)
ImageTask(s, element, task) == WebAddTimer(s, NumFromInt(0), [kind |-> "image", element |-> element] @@ task).s
ImageFire(s, element, type, isWanted) == IF isWanted THEN WebFire(s, element, type).s ELSE s
\* Aborts an element's image requests, for which no load event waits any more.
ImageFreed(s, element) == SetWebPage(s, [delays |-> {delay \in WebPage(s).delays : "image" \notin DOMAIN delay \/ (IF "image" \in DOMAIN delay THEN delay.element # element ELSE FALSE)}])
\* Changes an element's image requests and aborts the ones that it had before, with the tasks that wait for them.
ImageRenewed(s, element, fields) ==
  LET renewed == ImagePut(ImageFreed(s, element), element, fields)
      image == ImageOf(renewed, element)
      left == {image.current.id} \cup (IF image.pending = Absent THEN {} ELSE {image.pending.id})
      IsStale(task) ==
        IF task.kind # "image" THEN FALSE ELSE IF task.element # element \/ task.step = "settle" THEN FALSE ELSE task.id \notin left /\ WebFieldOr(task, "reaction", Absent) = Absent
  IN SetWebState(renewed, [tasks |-> SelectSeq(WebState(renewed).tasks, LAMBDA one : ~IsStale(one.task))])
\* Whether an update from now on fires events, which one that may omit them does for another address only.
ImageIsTold(job, url) == WebFieldOr(job, "quiet", Absent) = Absent \/ job.quiet # url

\* Updating the image data (§4.8.4.3.5), which runs its second half as a microtask. An adopted image takes none of the
\* available ones, since its insertion can choose another source.
ImageUpdate(s, element, isAdopted) == ImageUpdateWith(s, element, isAdopted, FALSE)
ImageUpdateWith(s, element, isAdopted, isQuiet) ==
  LET page == WebPageOfNode(s, element) IN IF page = 0 THEN s ELSE WebInPage(s, page, LAMBDA t : [s |-> ImageStart(t, element, isAdopted, isQuiet)]).s
ImageKey(s, element, url) ==
  LET shared == WebAttrOrAbsent(s, element, N("crossorigin")) IN
  [url |-> url, mode |-> CASE shared = Absent -> "none" [] shared # Absent /\ WebLower(shared) = N("use-credentials") -> "include" [] OTHER -> "anonymous"]
ImageKnown(s, element, url) ==
  LET key == ImageKey(s, element, url)
      found == SelectSeq(WebSlotOr(s, O(s, element).slots.doc, "available", <<>>), LAMBDA entry : entry.key = key)
  IN IF found = <<>> THEN Absent ELSE found[1].data
ImageStart(s, element, isAdopted, isQuiet) ==
  LET run == WebNextId(s)
      image == ImageOf(s, element)
      src == ImageSrcOr(s, element)
      isPlain == ~ImageUsesSet(s, element) /\ src # <<>>
      url == WebEncodingParse(s, O(s, element).slots.doc, src)
      text == WebWriteUrl(url.url)
      known == IF isPlain /\ ~isAdopted THEN IF url.ok THEN ImageKnown(s, element, text) ELSE Absent ELSE Absent
      s1 == ImagePut(run.s, element, [run |-> run.v, resume |-> Absent] @@ (IF isPlain THEN [source |-> src] ELSE <<>>))
      job == [kind |-> "image", element |-> element, run |-> run.v] @@ (IF isQuiet THEN [quiet |-> image.current.url] ELSE <<>>)
      shown == ImageRenewed(s1, element, [current |-> [ImageRequest EXCEPT !.id = run.v, !.url = image.current.url, !.state = "complete", !.data = known, !.at = ImageCame(s, element)], pending |-> Absent])
  IN IF known = Absent THEN EnqueueJob(s1, job)
     ELSE ImageTask(shown, element, [step |-> "known", id |-> run.v, url |-> text, isWanted |-> ImageIsTold(job, text)])
ImageRun(s, job) ==
  LET page == WebPageOfNode(s, job.element) IN
  IF page = 0 \/ ImageOf(s, job.element).run # job.run THEN s ELSE WebInPage(s, page, LAMBDA t : [s |-> ImageSelected(t, job)]).s
ImageSelected(given, job) ==
  LET element == job.element
      s == ImageMeasured(given, element)
      image == ImageOf(s, element)
      selected == ImageSelect(s, element)
      url == WebEncodingParse(s, O(s, element).slots.doc, selected.url)
      text == WebWriteUrl(url.url)
      Broken(density, shown, source, isWanted) ==
        ImageTask(ImageRenewed(s, element, [current |-> [image.current EXCEPT !.state = "broken", !.density = density, !.data = Absent], pending |-> Absent, source |-> source]),
                  element, [step |-> "gone", id |-> image.current.id, url |-> shown, isWanted |-> isWanted])
      request == [ImageRequest EXCEPT !.id = job.run, !.url = text, !.density = selected.density]
      isFirst == image.current.state \in {"unavailable", "broken"}
      placed == ImageRenewed(s, element, [source |-> selected.url] @@ (IF isFirst THEN [current |-> request, pending |-> Absent] ELSE [pending |-> request]))
      isLazy == ImageIsLazy(s, element) /\ NavCanScript(s)
  IN CASE selected = Absent -> Broken(OneNum, <<>>, Absent, (ImageSrc(s, element) # Absent \/ ImageUsesSet(s, element)) /\ ImageIsTold(job, <<>>))
       [] ~url.ok -> Broken(selected.density, selected.url, selected.url, ImageIsTold(job, selected.url))
       [] (IF image.pending = Absent THEN FALSE ELSE image.pending.url = text) -> ImagePut(s, element, [pending |-> [image.pending EXCEPT !.density = selected.density], source |-> selected.url])
       [] image.current.state = "partial" /\ image.current.url = text ->
            LET others == {delay \in WebPage(s).delays : IF "image" \in DOMAIN delay THEN delay.element = element /\ delay.image # image.current.id ELSE FALSE}
            IN ImagePut(SetWebPage(s, [delays |-> WebPage(s).delays \ others]), element, [current |-> [image.current EXCEPT !.density = selected.density], pending |-> Absent, source |-> selected.url])
       [] isLazy -> LET waiting == ImagePut(placed, element, [resume |-> [url |-> url.url, job |-> job]]) IN IF WebIsConnected(s, element) THEN ViewLazy(waiting, element) ELSE waiting
       [] OTHER -> ImageFetch(IF ImageUsesSet(s, element) /\ WebPage(s).container # Null THEN ViewWatch(placed) ELSE placed, element, url.url, job, TRUE)
\* Chooses the sources of a document's images again after its viewport changed (§4.8.4.3.13).
ImagesReact(s, doc) == WebFold(LAMBDA t, x : ImageReact(t, x), s, SelectSeq(WebDescendants(s, doc) \o SetToSeqFrom(WebSlotOr(s, doc, "loose", {}), <<>>), LAMBDA x : IF ImageIs(s, x) THEN ImageUsesSet(s, x) /\ O(s, x).slots.doc = doc ELSE FALSE))
ImageReact(given, element) ==
  LET s == ImageMeasured(given, element)
      image == ImageOf(s, element)
      selected == ImageSelect(s, element)
      url == WebEncodingParse(s, O(s, element).slots.doc, selected.url)
      run == WebNextId(s)
      job == [run |-> run.v, reaction |-> selected.url]
      placed == ImagePut(run.s, element, [pending |-> [ImageRequest EXCEPT !.id = run.v, !.url = WebWriteUrl(url.url), !.density = selected.density]])
      known == ImageKnown(s, element, WebWriteUrl(url.url))
      loaded == [step |-> "loaded", id |-> run.v, key |-> ImageKey(s, element, WebWriteUrl(url.url)), data |-> known, delay |-> [element |-> element, image |-> run.v], entry |-> Absent, isWanted |-> TRUE, reaction |-> selected.url]
  IN IF image.pending # Absent \/ selected = Absent THEN s ELSE IF (selected.url = image.source /\ selected.density = image.current.density) \/ ~url.ok THEN s
     ELSE IF known # Absent THEN ImageTask(placed, element, loaded) ELSE ImageFetch(placed, element, url.url, job, FALSE)
\* Loads a lazy image that nears its viewport.
ImageResume(s, element) ==
  LET resume == ImageOf(s, element).resume IN
  IF resume = Absent THEN s ELSE ImageFetch(ImagePut(s, element, [resume |-> Absent]), element, resume.url, resume.job, FALSE)
\* The last part of an answer whose parts replace each other (HTML §8.1.1 multipart/x-mixed-replace), or the whole answer, as [bytes, list].
ImageParted(answer) ==
  LET mime == FetchMime(answer.list)
      isParted == IF mime = Absent THEN FALSE ELSE MimeEssence(mime) = N("multipart/x-mixed-replace")
      mark == <<45, 45>> \o MimeParameter(mime, N("boundary"))
      marks == ImageMarks(answer.bytes, mark, 1, IF FetchStarts(answer.bytes, mark) THEN <<>> ELSE <<1>>)
      Part(i) == SubSeq(answer.bytes, marks[i], marks[i + 1] - 1)
      heads == SelectSeq([i \in 1..(Len(marks) - 1) |-> i] \o <<>>, LAMBDA i : FetchFind(Part(i), <<13, 10, 13, 10>>, 1) # 0)
      part == Part(heads[Len(heads)])
      head == FetchFind(part, <<13, 10, 13, 10>>, 1)
      type == FetchFields(WebSplitOn(SelectSeq(SubSeq(part, 1, head - 1), LAMBDA c : c # 13), 10)).type
  IN IF ~isParted THEN [kind |-> answer.kind, bytes |-> answer.bytes, list |-> answer.list] ELSE IF heads = <<>> THEN [kind |-> answer.kind, bytes |-> <<>>, list |-> <<>>]
     ELSE [kind |-> answer.kind, bytes |-> WebFrom(part, head + 4), list |-> IF type = Absent THEN <<>> ELSE <<<<N("content-type"), type>>>>]
ImageMarks(bytes, mark, i, acc) ==
  LET at == FetchFind(bytes, mark, i) IN IF at = 0 THEN acc ELSE ImageMarks(bytes, mark, at + Len(mark), Append(acc, at))
ImageOptions(s, element) ==
  LET isShared == WebHasAttr(s, element, N("crossorigin")) IN
  [mode |-> IF isShared THEN N("cors") ELSE N("no-cors"), isImageSet |-> ImageUsesSet(s, element)]
  @@ [ScriptElementOptions(s, element) EXCEPT !.credentials = IF isShared THEN @ ELSE N("include"), !.destination = N("image"), !.integrity = <<>>]
ImageFetch(s, element, url, job, isDelaying) ==
  LET key == ImageKey(s, element, WebWriteUrl(url))
      now == WebState(s).time
      got == ScriptGet(s, url, ImageOptions(s, element), now)
      shown == ImageParted(got.r)
      own == IF got.r = Absent THEN Absent ELSE ImageData(got.s, shown, WebWriteUrl(url))
      data == IF own = Absent THEN Absent ELSE [isShared |-> got.r.kind # "opaque", url |-> IF got.r.urls = <<>> THEN WebWriteUrl(url) ELSE WebWriteUrl(got.r.urls[Len(got.r.urls)])] @@ own
      delay == [element |-> element, image |-> job.run]
      doc == O(s, element).slots.doc
      noted == IF ~ImageUsesSet(s, element) \/ WebIsConnected(s, element) THEN got.s ELSE SetSlots(got.s, doc, [loose |-> WebSlotOr(s, doc, "loose", {}) \cup {element}])
      s1 == IF isDelaying THEN SetWebPage(noted, [delays |-> WebPage(noted).delays \cup {delay}]) ELSE noted
      entry == IF got.r = Absent \/ ~NetIsHttp(url) THEN Absent
               ELSE [url |-> WebWriteUrl(url), initiator |-> O(s, element).slots.local, start |-> WebNowNumber(s), response |-> WebNowNumber(s), timing |-> got.r.timing]
      begun == WebFieldOr(got, "begun", Absent)
      early == IF got.r = Absent \/ begun = Absent THEN Absent ELSE ImageData(got.s, [bytes |-> begun.bytes, list |-> got.r.list], WebWriteUrl(url))
      s2 == IF early = Absent THEN s1
            ELSE WebAddTimer(s1, NumFromInt(begun.at - now), [kind |-> "image", element |-> element, step |-> "begun", id |-> job.run, data |-> [isShared |-> got.r.kind # "opaque"] @@ early]).s
  IN WebAddTimer(s2, NumFromInt(got.ready - now), [kind |-> "image", element |-> element, step |-> "loaded", id |-> job.run, key |-> key, data |-> data, delay |-> delay, entry |-> entry, reaction |-> WebFieldOr(job, "reaction", Absent),
                                                   isWanted |-> ImageIsTold(job, WebWriteUrl(url))]).s
\* An image's data with its bytes, or Absent if it can't be read.
ImageData(s, shown, url) == LET decoded == IF ImageIsVector(shown.list) THEN ImageVector(s, shown.bytes, VectorAim(url).view) ELSE ImageDecode(s, shown.bytes, shown.list) IN IF decoded = Absent THEN Absent ELSE [bytes |-> shown.bytes, isVector |-> ImageIsVector(shown.list)] @@ decoded
\* When an image came to an element that was in its document then, or Absent (Paint Timing §4.1.3).
ImageCame(s, element) == IF WebRoot(s, element) = O(s, element).slots.doc THEN WebNowNumber(s) ELSE Absent
\* An image whose size is known before the rest of it came is partially available.
ImageBegun(s, task) ==
  LET image == ImageOf(s, task.element)
      isPending == IF image.pending = Absent THEN FALSE ELSE image.pending.id = task.id
  IN IF isPending THEN ImagePut(s, task.element, [pending |-> [image.pending EXCEPT !.state = "partial"]])
     ELSE IF image.current.id = task.id /\ image.current.state = "unavailable" THEN ImagePut(s, task.element, [current |-> [image.current EXCEPT !.state = "partial", !.data = task.data]]) ELSE s
ImageLoaded(s, task) ==
  LET element == task.element
      image == ImageOf(s, element)
      isCurrent == image.current.id = task.id
      isPending == IF image.pending = Absent THEN FALSE ELSE image.pending.id = task.id
      request == IF isPending THEN image.pending ELSE image.current
      doc == O(s, element).slots.doc
      timed == IF task.entry = Absent THEN s ELSE PerfResource(s, task.entry)
      state == IF task.data = Absent THEN "broken" ELSE "complete"
      isIgnored == task.reaction # Absent /\ (~isPending \/ task.data = Absent)
      s1 == ImagePut(timed, element, [current |-> [request EXCEPT !.state = state, !.data = task.data, !.at = ImageCame(timed, element)], pending |-> Absent, source |-> IF task.reaction = Absent THEN image.source ELSE task.reaction])
      s2 == IF task.data = Absent THEN s1 ELSE SetSlots(s1, doc, [available |-> Append(SelectSeq(WebSlotOr(s1, doc, "available", <<>>), LAMBDA entry : entry.key # task.key), [key |-> task.key, data |-> task.data])])
      done == IF isCurrent \/ isPending THEN ImageFire(s2, element, IF task.data = Absent THEN N("error") ELSE N("load"), task.isWanted) ELSE s
  IN IF isIgnored THEN IF isPending THEN ImagePut(timed, element, [pending |-> Absent]) ELSE timed ELSE SetWebPage(done, [delays |-> WebPage(done).delays \ {task.delay}])
ImageRunTask(s, task) ==
  LET image == ImageOf(s, task.element)
      error == WebException(s, "EncodingError", <<>>)
      named == ImagePut(s, task.element, [current |-> [image.current EXCEPT !.url = task.url]])
  IN CASE task.step = "loaded" -> FilmNoted(ImageLoaded(s, task), task.data)
       [] task.step = "begun" -> ImageBegun(s, task)
       [] task.step = "settle" -> IF task.isOk THEN StreamResolve(s, task.promise, Undefined) ELSE StreamReject(error.s, task.promise, error.v)
       [] image.current.id # task.id -> s
       [] task.step = "gone" -> ImageFire(named, task.element, N("error"), task.isWanted)
       [] OTHER -> ImageFire(named, task.element, N("load"), task.isWanted)

\* Relevant mutations (§4.8.4.3.2).
ImageFollowing(s, node) == IF node = Null THEN <<>> ELSE (IF ImageIs(s, node) THEN <<node>> ELSE <<>>) \o ImageFollowing(s, O(s, node).slots.next)
ImageUpdateEach(s, images) == WebFold(LAMBDA t, x : ImageUpdate(t, x, FALSE), s, images)
ImageStateOf(value, local) ==
  LET text == IF value = Null THEN Absent ELSE IF value = Absent THEN Absent ELSE WebLower(value) IN
  CASE local = N("crossorigin") -> IF text = Absent THEN "none" ELSE IF text = N("use-credentials") THEN "include" ELSE "anonymous"
    [] OTHER -> IF text = Absent THEN <<>> ELSE IF text \in NetPolicies THEN text ELSE <<>>
ImageAttrChanged(s, element, local, old, value) ==
  LET now == IF value = Null THEN Absent ELSE value.value
      isChange == local \in {N("src"), N("srcset"), N("sizes")} \/ (local \in {N("crossorigin"), N("referrerpolicy")} /\ ImageStateOf(old, local) # ImageStateOf(now, local))
      page == WebPageOfNode(s, element)
  IN CASE ~ImageIs(s, element) -> IF local \in {N("srcset"), N("sizes"), N("media"), N("type"), N("width"), N("height")} /\ ImageInPicture(s, element) THEN ImageUpdateEach(s, ImageFollowing(s, element)) ELSE s
       [] isChange -> ImageUpdate(s, element, FALSE)
       [] local = N("loading") /\ page # 0 /\ ~ImageIsLazy(s, element) -> WebInPage(s, page, LAMBDA t : [s |-> ImageResume(t, element)]).s
       [] OTHER -> s
\* An image button's src attribute is set, or its type becomes one with another src than before (§4.10.5.1.20).
ImageButton(s, element) ==
  LET src == WebAttrOr(s, element, N("src"), <<>>)
      page == WebPageOfNode(s, element)
      run == WebNextId(s)
      url == WebEncodingParse(s, O(s, element).slots.doc, src)
      asked == ImagePut(run.s, element, [run |-> run.v, source |-> src, pending |-> Absent, current |-> [ImageRequest EXCEPT !.id = run.v, !.url = WebWriteUrl(url.url)]])
  IN IF page = 0 \/ src = <<>> \/ ~url.ok THEN s ELSE WebInPage(asked, page, LAMBDA t : [s |-> ImageFetch(t, element, url.url, [run |-> run.v], TRUE)]).s
\* A node that a picture element gains or loses.
ImagePlaced(s, node, picture) == IF ImageIs(s, node) THEN ImageUpdate(s, node, FALSE) ELSE IF WebIsHtml(s, node, {N("source")}) THEN ImageUpdateEach(s, ImageFollowing(s, O(s, picture).slots.first)) ELSE s
ImageConnected(s, element) ==
  LET image == ImageOf(s, element)
      isNew == image.run = 0 /\ (ImageSrc(s, element) # Absent \/ ImageUsesSet(s, element))
      page == WebPageOfNode(s, element)
  IN IF isNew THEN ImageUpdate(s, element, FALSE)
     ELSE IF ImageIsAuto(s, element) /\ page # 0 /\ element \notin WebState(s).autos THEN ImageConnected(ViewWatch(SetWebState(s, [autos |-> WebState(s).autos \cup {element}])), element)
     ELSE IF image.resume = Absent \/ page = 0 THEN s
     ELSE WebInPage(s, page, LAMBDA t : [s |-> ViewLazy(t, element)]).s

\* Source sets (§4.8.4.3.7 to §4.8.4.3.12). An image source is [url, width, density], with Absent for a descriptor that it doesn't have.
ImageSelect(s, element) == ImageBest(ImageSources(s, element), CssDensity(s, O(s, element).slots.doc))
ImageBest(set, dense) ==
  LET IsBetter(i, j) ==
        LET x == set[i].density
            y == set[j].density
            isEnough == ~NumLess(x, dense)
        IN IF isEnough # ~NumLess(y, dense) THEN isEnough ELSE IF x = y THEN i < j ELSE NumLess(x, y) = isEnough
  IN IF set = <<>> THEN Absent ELSE set[CHOOSE i \in DOMAIN set : \A j \in DOMAIN set \ {i} : IsBetter(i, j)]
\* The source of a picture that an image takes, or the image itself.
ImageChosen(s, element) ==
  LET view == CssViewOf(s, O(s, element).slots.doc)
      IsUsed(node) ==
        LET media == WebAttrOrAbsent(s, node, N("media"))
            type == WebAttrOr(s, node, N("type"), <<>>)
            mime == MimeParse(type)
        IN /\ WebIsHtml(s, node, {N("source")}) /\ ImageSrcset(WebAttrOr(s, node, N("srcset"), <<>>), 1, <<>>) # <<>>
           /\ (IF media = Absent THEN TRUE ELSE CssMediaMet(CssMediaQueriesIn(CssTokensOf(media), view)))
           /\ (IF MimeTrim(type) = <<>> THEN TRUE ELSE IF mime = Absent THEN FALSE ELSE MimeEssence(mime) \in ImageTypes)
      earlier == IF ImageInPicture(s, element) THEN SelectSeq(ImageBefore(s, O(s, element).slots.prev), IsUsed) ELSE <<>>
  IN IF earlier = <<>> THEN element ELSE earlier[1]
\* The element whose attributes size an image (HTML §4.8.4.3.6).
ImageSideSource(s, element) == LET chosen == ImageChosen(s, element) IN IF WebHasAttr(s, chosen, N("width")) \/ WebHasAttr(s, chosen, N("height")) THEN chosen ELSE element
ImageSources(s, element) ==
  LET sizes == WebAttrOrAbsent(s, element, N("sizes"))
      view == CssViewOf(s, O(s, element).slots.doc)
      chosen == ImageChosen(s, element)
      list == ImageSrcset(WebAttrOr(s, chosen, N("srcset"), <<>>), 1, <<>>)
  IN IF chosen = element THEN ImageSourced(s, element, ImageWith(list, ImageSrcOr(s, element)), sizes, view)
     ELSE ImageSourced(s, element, list, LET given == WebAttrOrAbsent(s, chosen, N("sizes")) IN IF given = Absent THEN sizes ELSE given, view)
\* The densities of a source set, by the size that a sizes attribute gives.
ImageSourced(s, element, list, text, view) ==
  LET size == ImageSize(s, element, text, view)
      Dense(source) == [source EXCEPT !.density = CASE @ # Absent -> @ [] source.width # Absent -> NumDivide(source.width, size) [] OTHER -> OneNum]
  IN [i \in DOMAIN list |-> Dense(list[i])]
\* A source set with its default source, where it takes one.
ImageWith(own, src) == IF src # <<>> /\ \A i \in DOMAIN own : own[i].width = Absent /\ own[i].density \notin {Absent, OneNum} THEN Append(own, [url |-> src, width |-> Absent, density |-> OneNum]) ELSE own
ImageBefore(s, node) == IF node = Null THEN <<>> ELSE ImageBefore(s, O(s, node).slots.prev) \o (IF WebIs(s, node, "Element") THEN <<node>> ELSE <<>>)
ImageTypes ==
  {N("image/png"), N("image/apng"), N("image/jpeg"), N("image/gif"), N("image/webp"), N("image/avif"), N("image/bmp"), N("image/svg+xml"), N("image/x-icon"), N("image/vnd.microsoft.icon")}
ImageSkip(units, at) == IF at > Len(units) THEN at ELSE IF units[at] \in WebAsciiSpace \cup {44} THEN ImageSkip(units, at + 1) ELSE at
ImageSrcset(units, at, acc) ==
  LET start == ImageSkip(units, at)
      end == WebFirstOf(units, WebAsciiSpace, start)
      url == SubSeq(units, start, end - 1)
      read == IF url[Len(url)] = 44 THEN [list |-> <<>>, at |-> end] ELSE ImageDescriptors(units, end, <<>>, <<>>)
      source == ImageDescribed(read.list, 1, [url |-> ImageNoCommas(url), width |-> Absent, density |-> Absent, height |-> Absent])
  IN IF start > Len(units) THEN acc
     ELSE ImageSrcset(units, read.at, IF source = Absent THEN acc ELSE Append(acc, [url |-> source.url, width |-> source.width, density |-> source.density]))
ImageNoCommas(units) == IF units = <<>> THEN units ELSE IF units[Len(units)] = 44 THEN ImageNoCommas(SubSeq(units, 1, Len(units) - 1)) ELSE units
\* Splits a source's descriptors from at on, with the part so far in current.
ImageDescriptors(units, at, current, list) ==
  LET end == WebFirstOf(units, WebAsciiSpace \cup {40, 44}, at)
      text == current \o SubSeq(units, at, end - 1)
      done == IF text = <<>> THEN list ELSE Append(list, text)
      close == WebFirstOf(units, {41}, end)
      closed == text \o SubSeq(units, end, IF close > Len(units) THEN Len(units) ELSE close)
  IN IF end > Len(units) THEN [list |-> done, at |-> end]
     ELSE CASE units[end] = 44 -> [list |-> done, at |-> end + 1]
            [] units[end] = 40 -> IF close > Len(units) THEN [list |-> Append(list, closed), at |-> close] ELSE ImageDescriptors(units, close + 1, closed, list)
            [] OTHER -> ImageDescriptors(units, WebSkipSpace(units, end), <<>>, done)
ImageDescribed(list, i, source) ==
  LET text == list[i]
      last == text[Len(text)]
      number == SubSeq(text, 1, Len(text) - 1)
      n == IF number = <<>> THEN Absent ELSE WebParseFloat(number)
      isWhole == number # <<>> /\ \A at \in DOMAIN number : number[at] \in 48..57
      isGood == IF n = Absent \/ number = <<>> THEN FALSE
                ELSE CASE last = 119 -> isWhole /\ n # PosZero /\ source.width = Absent /\ source.density = Absent
                       [] last = 120 -> ImageIsFloat(number) /\ ~NumLess(n, PosZero) /\ source.width = Absent /\ source.density = Absent /\ source.height = Absent
                       [] last = 104 -> isWhole /\ n # PosZero /\ source.density = Absent /\ source.height = Absent
                       [] OTHER -> FALSE
  IN IF source = Absent THEN Absent
     ELSE IF i > Len(list) THEN IF source.height # Absent /\ source.width = Absent THEN Absent ELSE source
     ELSE IF ~isGood THEN Absent
     ELSE ImageDescribed(list, i + 1, CASE last = 119 -> [source EXCEPT !.width = n] [] last = 120 -> [source EXCEPT !.density = n] [] OTHER -> [source EXCEPT !.height = n])
\* Whether some text is a valid floating-point number (§2.3.4.3).
ImageIsFloat(units) ==
  LET start == IF units[1] = 45 THEN 2 ELSE 1
      whole == WebDigitsEnd(units, start)
      hasPoint == whole <= Len(units) /\ (IF whole <= Len(units) THEN units[whole] = 46 ELSE FALSE)
      fraction == IF hasPoint THEN WebDigitsEnd(units, whole + 1) ELSE whole
      hasPower == fraction <= Len(units) /\ (IF fraction <= Len(units) THEN units[fraction] \in {69, 101} ELSE FALSE)
      digits == IF hasPower /\ fraction < Len(units) THEN IF units[fraction + 1] \in {43, 45} THEN fraction + 2 ELSE fraction + 1 ELSE fraction + 1
      end == IF hasPower THEN WebDigitsEnd(units, digits) ELSE fraction
  IN /\ IF hasPoint THEN fraction > whole + 1 ELSE whole > start
     /\ hasPower => end > digits
     /\ end = Len(units) + 1
\* Whether an image allows auto-sizes (§4.8.4.2.2), whose width is measured before its source is selected, and again with each frame.
ImageIsAuto(s, element) == ImageIsLazy(s, element) /\ (LET own == WebLower(WebAttrOr(s, element, N("sizes"), <<>>)) IN own = N("auto") \/ FetchStarts(own, N("auto,")))
ImageMeasured(s, element) ==
  IF ~ImageIsAuto(s, element) \/ ~WebIsConnected(s, element) THEN s
  ELSE LET noted == ViewWatch(SetWebState(s, [autos |-> WebState(s).autos \cup {element}])) IN IF ViewIsBlock(ViewOf(noted, element)) THEN ImagePut(noted, element, [wide |-> ImageBox(noted, element).width]) ELSE noted
ImagesWatched(s) ==
  LET Look(t, element) ==
        LET page == WebPageOfNode(t, element)
            size == ImageBox(t, element).width
        IN IF page = 0 \/ ~ImageIsAuto(t, element) THEN SetWebState(t, [autos |-> WebState(t).autos \ {element}])
           ELSE IF ~ViewIsBlock(ViewOf(t, element)) \/ ImageOf(t, element).wide = size THEN t ELSE ImageUpdateWith(ImagePut(t, element, [wide |-> size]), element, FALSE, TRUE)
  IN IF WebState(s).autos = {} THEN s ELSE WebFold(Look, s, SetToSeqFrom(WebState(s).autos, <<>>))
\* Images that leave the document with a node have no last auto-sizes width.
ImagesLeft(s) ==
  LET left == {element \in WebState(s).autos : ~WebIsConnected(s, element)}
  IN IF left = {} THEN s ELSE WebFold(LAMBDA t, element : ImagePut(t, element, [wide |-> Absent]), SetWebState(s, [autos |-> WebState(s).autos \ left]), SetToSeqFrom(left, <<>>))
\* The size that a sizes attribute gives, in CSS pixels.
ImageSize(s, element, text, view) ==
  LET wide == view[1]
      parts == CssCommas(CssTokensOf(text))
  IN IF text = Absent THEN wide ELSE ImageSizeIn([i \in DOMAIN parts |-> CssTrim(parts[i])], 1, view, IF element = Null THEN Absent ELSE IF ImageIsAuto(s, element) THEN ImageOf(s, element).wide ELSE Absent)
ImageSizeIn(parts, i, view, auto) ==
  LET ts == parts[i]
      last == ts[Len(ts)]
      size == CssMediaSize("length", <<last>>, view)
      rest == CssNoSpace(SubSeq(ts, 1, Len(ts) - 1))
      condition == CssMediaCondition(rest, view)
  IN IF i > Len(parts) THEN view[1]
     ELSE IF ts = <<>> THEN ImageSizeIn(parts, i + 1, view, auto)
     ELSE IF Len(ts) = 1 /\ last.t = "ident" THEN IF WebLower(last.v) = N("auto") /\ auto # Absent THEN auto ELSE ImageSizeIn(parts, i + 1, view, auto)
     ELSE IF last.t \notin {"number", "dimension", "function"} \/ size = Absent THEN ImageSizeIn(parts, i + 1, view, auto)
     ELSE IF NumLess(size.n, PosZero) /\ last.t # "function" THEN ImageSizeIn(parts, i + 1, view, auto)
     ELSE IF rest = <<>> THEN GeometryMost(size.n, PosZero)
     ELSE IF condition = Absent THEN ImageSizeIn(parts, i + 1, view, auto)
     ELSE IF condition.value = TRUE THEN GeometryMost(size.n, PosZero) ELSE ImageSizeIn(parts, i + 1, view, auto)

\* The dimensions of an image's file, as [width, height, ratio], or Absent for one that isn't an image.
ImageLittle(bytes, at, n) == IF n = 0 THEN 0 ELSE bytes[at] + 256 * ImageLittle(bytes, at + 1, n - 1)
ImageBig(bytes, at, n) == IF n = 0 THEN 0 ELSE ImageBig(bytes, at, n - 1) * 256 + bytes[at + n - 1]
ImageSided(width, height) == IF width = 0 \/ height = 0 THEN Absent ELSE [width |-> NumFromInt(width), height |-> NumFromInt(height), ratio |-> NumDivide(NumFromInt(width), NumFromInt(height))]
ImageIsVector(list) == LET mime == FetchMime(list) IN IF mime = Absent THEN FALSE ELSE MimeEssence(mime) = N("image/svg+xml")
ImageDecode(s, bytes, list) ==
  LET size == Len(bytes)
      Starts(least, start) == size >= least /\ FetchStarts(bytes, start)
      chunk == SubSeq(bytes, 13, 16)
      Side(n) == IF n = 0 THEN 256 ELSE n
      height == ImageLittle(bytes, 23, 3)
      box == FetchFind(SubSeq(bytes, 1, IF size > 600 THEN 600 ELSE size), N("ispe"), 1)
  IN CASE ImageIsVector(list) -> ImageVector(s, bytes, <<>>)
       [] Starts(33, <<137, 80, 78, 71, 13, 10, 26, 10>>) -> IF chunk = N("IHDR") THEN ImageTurned(ImageBig(bytes, 18, 3), ImageBig(bytes, 22, 3), ImagePngTags(bytes, 9)) ELSE Absent
       [] Starts(13, N("GIF87a")) \/ Starts(13, N("GIF89a")) -> ImageSided(ImageLittle(bytes, 7, 2), ImageLittle(bytes, 9, 2))
       [] Starts(26, N("BM")) -> ImageSided(ImageLittle(bytes, 19, 3), IF bytes[26] = 255 THEN 16777216 - height ELSE height)
       [] Starts(30, N("RIFF")) ->
            LET sides == IF WebpIsFile(bytes) THEN WebpSides(bytes) ELSE Absent IN IF sides = Absent THEN Absent ELSE ImageSided(sides[1], sides[2])
       [] Starts(22, <<0, 0, 1, 0>>) -> ImageSided(Side(bytes[7]), Side(bytes[8]))
       [] Starts(4, <<255, 216, 255>>) -> ImageJpeg(bytes, 3, ImageNoTags)
       [] size > 40 /\ (IF size > 40 THEN SubSeq(bytes, 5, 8) = N("ftyp") ELSE FALSE) -> IF box = 0 \/ box + 15 > size THEN Absent ELSE ImageSided(ImageBig(bytes, box + 9, 3), ImageBig(bytes, box + 13, 3))
       [] OTHER -> Absent
\* Reads a JPEG's segments up to its frame's, with what its EXIF tags say.
ImageNoTags == [turn |-> 1, unit |-> 2, dimX |-> 0, dimY |-> 0, resX |-> Absent, resY |-> Absent]
ImageJpeg(bytes, at, tags) ==
  LET marker == bytes[at + 1]
      length == ImageBig(bytes, at + 2, 2)
      isExif == marker = 225 /\ (IF at + 9 <= Len(bytes) THEN SubSeq(bytes, at + 4, at + 9) = <<69, 120, 105, 102, 0, 0>> ELSE FALSE)
      height == ImageBig(bytes, at + 5, 2)
      width == ImageBig(bytes, at + 7, 2)
  IN IF at + 9 > Len(bytes) THEN Absent ELSE IF bytes[at] # 255 THEN Absent
     ELSE IF marker = 255 THEN ImageJpeg(bytes, at + 1, tags)
     ELSE IF marker \in 192..207 \ {196, 200, 204} THEN ImageTurned(width, height, tags)
     ELSE IF marker \in {217, 218} THEN Absent
     ELSE ImageJpeg(bytes, at + 2 + length, IF isExif THEN ImageTags(bytes, at + 10, tags) ELSE tags)
ImageTurned(width, height, tags) ==
  LET Points(side, resolution) == NumDivide(NumMul(NumFromInt(side), NumFromInt(72)), resolution)
      isSized == tags.dimX > 0 /\ tags.dimY > 0 /\ tags.resX # Absent /\ tags.resY # Absent /\ tags.unit = 2
      isMeant == IF isSized THEN Points(width, tags.resX) = NumFromInt(tags.dimX) /\ Points(height, tags.resY) = NumFromInt(tags.dimY) ELSE FALSE
      wide == IF isMeant THEN tags.dimX ELSE width
      high == IF isMeant THEN tags.dimY ELSE height
      plain == ImageSided(wide, high)
      seen == IF tags.turn \in 5..8 THEN ImageSided(high, wide) ELSE plain
  IN IF tags.turn \notin 2..8 \/ plain = Absent THEN plain ELSE [plain |-> plain] @@ seen
\* The image that a target shows: as it's encoded where "image-orientation" asks for that, but not one that the page may not read
\* (CSS Images 3 §4.4).
ImageFacing(g, target, data) ==
  IF data = Absent THEN data ELSE IF "plain" \notin DOMAIN data THEN data
  ELSE IF ~data.isShared \/ CssComputed(g.s, g.cx, target, N("image-orientation")) # N("none") THEN data ELSE [isEncoded |-> TRUE] @@ data.plain @@ data
ImageShown(g, node) ==
  LET request == ImageOf(g.s, node).current
      data == ImageFacing(g, LayoutTarget(node), request.data)
  IN IF data = Absent THEN Absent ELSE ImageSizeOf(data, request.density)
\* What the EXIF tags of a PNG say, which count only before its pixels (CSS Images 3 §4.4).
ImagePngTags(bytes, at) ==
  LET size == ImageBig(bytes, at + 1, 3)
      name == SubSeq(bytes, at + 4, at + 7)
  IN IF at + 8 + size > Len(bytes) THEN ImageNoTags ELSE IF name = N("IDAT") THEN ImageNoTags
     ELSE IF name = N("eXIf") /\ size > 8 THEN ImageTags(bytes, at + 8, ImageNoTags) ELSE ImagePngTags(bytes, at + 12 + size)
\* Reads the TIFF directories of a JPEG's EXIF segment, which start at base.
ImageTags(bytes, base, tags) ==
  LET isLittle == bytes[base] = 73
      Whole(at, n) == IF isLittle THEN ImageLittle(bytes, at, n) ELSE ImageBig(bytes, at, n)
      Entry(directory, i) == directory + 2 + 12 * (i - 1)
      Read(directory, wanted) ==
        LET found == {i \in 1..Whole(directory, 2) : Whole(Entry(directory, i), 2) = wanted} IN IF found = {} THEN 0 ELSE Entry(directory, CHOOSE i \in found : TRUE)
      Value(entry, default) == IF entry = 0 THEN default ELSE IF Whole(entry + 2, 2) = 3 THEN Whole(entry + 8, 2) ELSE Whole(entry + 8, 4)
      Ratio(entry) == IF entry = 0 THEN Absent ELSE LET at == base + Whole(entry + 8, 4) IN IF Whole(at + 4, 4) = 0 \/ Whole(at, 4) = 0 THEN Absent ELSE NumDivide(NumFromInt(Whole(at, 4)), NumFromInt(Whole(at + 4, 4)))
      main == base + Whole(base + 4, 4)
      link == Read(main, 34665)
      more == base + Value(link, 0)
  IN [turn |-> Value(Read(main, 274), 1), unit |-> Value(Read(main, 296), 2), resX |-> Ratio(Read(main, 282)), resY |-> Ratio(Read(main, 283)),
      dimX |-> IF link = 0 THEN 0 ELSE Value(Read(more, 40962), 0), dimY |-> IF link = 0 THEN 0 ELSE Value(Read(more, 40963), 0)]
\* An SVG image's natural dimensions (SVG 2 §8.12), whose ratio is that of the view that its address names.
ImageVector(s, bytes, aim) ==
  LET read == XmlParseDocument(s, WebUtf8Decode(bytes), N("image/svg+xml"), <<>>)
      roots == SelectSeq(WebChildren(read.s, read.v), LAMBDA x : WebIs(read.s, x, "Element"))
  IN IF ~read.ok \/ roots = <<>> THEN Absent ELSE ImageVectorSides(read.s, roots[1], aim)
ImageVectorSides(s, element, aim) ==
  LET root == O(s, element).slots
      Given(name) == LET text == WebAttrOrAbsent(s, element, name)
                        ts == CssNoSpace(CssTokensOf(text))
                        size == CssMediaSize("length", ts, CssViewport)
                    IN IF text = Absent THEN Absent ELSE IF Len(ts) # 1 THEN Absent
                       ELSE IF ts[1].t = "number" THEN WebParseFloat(text) ELSE IF ts[1].t # "dimension" \/ size = Absent THEN Absent ELSE size.n
      Side(name) == LET n == Given(name) IN IF n = Absent THEN Absent ELSE IF NumLess(n, PosZero) THEN Absent ELSE n
      width == Side(N("width"))
      height == Side(N("height"))
      named == IF aim = <<>> THEN Absent ELSE VectorLink(s, element, aim)[N("viewBox")]
      viewed == IF named # Absent THEN named ELSE WebAttrOr(s, element, N("viewBox"), <<>>)
      words == WebSplit([i \in DOMAIN viewed |-> IF viewed[i] = 44 THEN 32 ELSE viewed[i]] \o <<>>, 1, 1, <<>>)
      sides == IF Len(words) # 4 THEN <<Absent, Absent>> ELSE <<WebParseFloat(words[3]), WebParseFloat(words[4])>>
      IsPositive(n) == IF n = Absent THEN FALSE ELSE NumLess(PosZero, n)
      ratio == IF IsPositive(width) /\ IsPositive(height) THEN NumDivide(width, height) ELSE IF IsPositive(sides[1]) /\ IsPositive(sides[2]) THEN NumDivide(sides[1], sides[2]) ELSE Absent
  IN IF root.ns # SanitizerSvg \/ root.local # N("svg") THEN Absent ELSE [width |-> width, height |-> height, ratio |-> ratio]

\* The density-corrected natural size (§4.8.4.3.1), by the default sizing algorithm (CSS Images §5.2).
ImageNatural(s, element) == LET request == ImageOf(s, element).current IN IF request.data = Absent THEN Absent ELSE ImageSizeOf(request.data, request.density)
ImageSizeOf(data, density) == ImageSizeOver(data, density, NumFromInt(300), NumFromInt(150))
\* The same with another default object size.
ImageSizeOver(data, density, wide, tall) ==
  LET Corrected(side) == IF side = Absent THEN Absent ELSE NumDivide(side, density)
      width == Corrected(data.width)
      height == Corrected(data.height)
      isWide == ~NumLess(NumMul(data.ratio, tall), wide)
      Is(side) == IF side = Absent THEN FALSE ELSE ~NumIsZero(side)
      size ==
       CASE data.ratio # Absent /\ Is(width) /\ height # Absent /\ ~Is(height) -> [width |-> width, height |-> NumDivide(width, data.ratio)]
       [] width # Absent /\ height # Absent -> [width |-> width, height |-> height]
       [] width # Absent -> [width |-> width, height |-> IF data.ratio = Absent THEN tall ELSE NumDivide(width, data.ratio)]
       [] height # Absent -> [width |-> IF data.ratio = Absent THEN wide ELSE NumMul(height, data.ratio), height |-> height]
       [] data.ratio = Absent -> [width |-> wide, height |-> tall]
       [] isWide -> [width |-> wide, height |-> NumDivide(wide, data.ratio)]
       [] OTHER -> [width |-> NumMul(tall, data.ratio), height |-> tall]
  IN [isScaled |-> data.ratio # Absent, isSized |-> width # Absent /\ height # Absent, isFilling |-> data.ratio # Absent /\ width = Absent /\ height = Absent, ratio |-> data.ratio] @@ size
\* Whether an image that won't come represents its alternative text (§4.8.3), and is no replaced element then (§15.4.2).
ImageIsText(s, element) ==
  IF ~WebIsHtml(s, element, {N("img")}) THEN FALSE ELSE
  LET state == ImageOf(s, element).current.state
      IsSized(name) == WebDimension(WebAttrOr(s, element, name, <<>>)) # Absent
  IN /\ WebAttrOr(s, element, N("alt"), <<>>) # <<>>
     /\ state = "broken" \/ (state = "unavailable" /\ ImageSrc(s, element) = Absent /\ ~ImageUsesSet(s, element))
     /\ ~(O(s, O(s, element).slots.doc).slots.mode = "quirks" /\ IsSized(N("width")) /\ IsSized(N("height")))
\* Whether an image that won't come has no alternative text, so that an icon stands for it.
ImageIsLost(s, element) == WebIsHtml(s, element, {N("img")}) /\ ~WebHasAttr(s, element, N("alt")) /\ WebAttrOr(s, element, N("src"), <<>>) # <<>> /\ (IF WebIsHtml(s, element, {N("img")}) THEN ImageOf(s, element).current.state = "broken" ELSE FALSE)
\* The size that an element's image is rendered with, or without that its attributes', its natural one or none (§4.8.3), as [s, width, height].
ImageBox(s, element) ==
  LET got == ViewOf(s, element)
      sizes == ViewSizes(got, element)
      natural == ImageNatural(s, element)
      Side(name, own) ==
        LET attr == WebParseInteger(WebAttrOr(s, element, name, <<>>))
            isError == IF attr = Absent THEN TRUE ELSE NumLess(attr, PosZero)
        IN IF ~isError THEN NumAdd(attr, PosZero) ELSE IF natural = Absent THEN PosZero ELSE own
      whole == ViewPlain(got.own)
      Shown(units) == LayoutNum(ViewUnzoomed(got, element, units))
  IN IF got.own # <<>> /\ ImageIsText(s, element) /\ ~ViewIsBlock(got) THEN [s |-> got.s, width |-> Shown(whole.w), height |-> Shown(whole.h)]
     ELSE IF ViewIsBlock(got) THEN [s |-> got.s, width |-> LayoutNum(sizes.w), height |-> LayoutNum(sizes.h)]
     ELSE [s |-> got.s, width |-> Side(N("width"), natural.width), height |-> Side(N("height"), natural.height)]
ImageWhole(n) == IF ~NumIsFinite(n) THEN PosZero ELSE MathFloor(n)
ImageWidth(s, element) == LET box == ImageBox(s, element) IN Ok(box.s, Num(ImageWhole(box.width)))
ImageHeight(s, element) == LET box == ImageBox(s, element) IN Ok(box.s, Num(ImageWhole(box.height)))
HTMLImageElement_get_width(s, this) == ImageWidth(s, this)
HTMLImageElement_get_height(s, this) == ImageHeight(s, this)
HTMLInputElement_get_width(s, this) == IF WebIsImageButton(s, this) THEN ImageWidth(s, this) ELSE Ok(s, IntV(0))
HTMLInputElement_get_height(s, this) == IF WebIsImageButton(s, this) THEN ImageHeight(s, this) ELSE Ok(s, IntV(0))
HTMLImageElement_get_naturalWidth(s, this) == LET natural == ImageNatural(s, this) IN Ok(s, Num(IF natural = Absent THEN PosZero ELSE ImageWhole(natural.width)))
HTMLImageElement_get_naturalHeight(s, this) == LET natural == ImageNatural(s, this) IN Ok(s, Num(IF natural = Absent THEN PosZero ELSE ImageWhole(natural.height)))
HTMLImageElement_get_currentSrc(s, this) == Ok(s, Str(ImageOf(s, this).current.url))
HTMLImageElement_get_complete(s, this) ==
  LET image == ImageOf(s, this)
      src == WebAttrOr(s, this, N("src"), <<>>)
  IN Ok(s, Bool((~WebHasAttr(s, this, N("srcset")) /\ src = <<>>) \/ (image.current.state \in {"complete", "broken"} /\ image.pending = Absent)))
HTMLImageElement_decode(s, this, a) ==
  LET promise == StreamNewPromise(s) IN Ok(EnqueueJob(promise.s, [kind |-> "imageDecode", element |-> this, promise |-> promise.v]), promise.v)
ImageDecodeRun(s, job) ==
  LET image == ImageOf(s, job.element)
      page == WebPageOfNode(s, job.element)
      state == image.current.state
      isStuck == page = 0 \/ ~DeviceIsLive(s, page) \/ state = "broken" \/ image.run = 0
  IN IF ~isStuck /\ state \in {"unavailable", "partial"} THEN ImagePut(s, job.element, [waiting |-> Append(image.waiting, [promise |-> job.promise, id |-> image.current.id])])
     ELSE WebInPage(s, WebHomeOf(s, job.element), LAMBDA t : [s |-> IF isStuck THEN ImageRunTask(t, [element |-> job.element, step |-> "settle", promise |-> job.promise, isOk |-> FALSE])
                                                                ELSE ImageTask(t, job.element, [step |-> "settle", promise |-> job.promise, isOk |-> TRUE])]).s
