\* The editing commands of a document (execCommand §4). Browsers fire no beforeinput event for one.
CommandKinds ==
  (N("delete") :> N("deleteContentBackward")) @@ (N("forwarddelete") :> N("deleteContentForward")) @@ (N("insertlinebreak") :> N("insertLineBreak"))
  @@ (N("insertparagraph") :> N("insertParagraph")) @@ (N("inserttext") :> N("insertText"))
CommandsLeft ==
  {N("backcolor"), N("bold"), N("copy"), N("createlink"), N("cut"), N("fontname"), N("fontsize"), N("forecolor"), N("formatblock"), N("hilitecolor"), N("indent"), N("inserthorizontalrule"),
   N("inserthtml"), N("insertimage"), N("insertorderedlist"), N("insertunorderedlist"), N("italic"), N("justifycenter"), N("justifyfull"), N("justifyleft"), N("justifyright"), N("outdent"),
   N("paste"), N("redo"), N("removeformat"), N("strikethrough"), N("stylewithcss"), N("subscript"), N("superscript"), N("underline"), N("undo"), N("unlink"), N("usecss")}
CommandsAlways == {N("defaultparagraphseparator"), N("selectall")}
\* Runs F(name) for a command of an HTML document, whose answer for an unknown one is another value.
CommandRun(s, doc, id, unknown, Run(_)) ==
  LET name == WebLower(id.value) IN
  IF ~WebIsHtmlDocument(s, doc) THEN WebThrow(s, "InvalidStateError") ELSE IF name \in CommandsLeft THEN WebStopWhere("an editing command of this kind")
  ELSE IF name \in DOMAIN CommandKinds \cup CommandsAlways THEN Run(name) ELSE Ok(s, unknown)
\* What a command of a page's document changes: the text control with the focus, the editing host around the selection, or Null.
CommandTarget(s) ==
  LET focused == WebPage(s).focused
      range == WebPage(s).selected
      isControl == focused # Null /\ EditIsText(s, focused)
      held == IF range # Null THEN O(s, range).slots.start.node ELSE focused
      host == IF held = Null THEN Null ELSE CaretHost(s, held)
  IN IF isControl THEN IF WebIsMutable(s, focused) /\ WebIsRendered(s, focused) THEN focused ELSE Null ELSE IF range = Null THEN host ELSE IF CaretHost(s, O(s, range).slots.end.node) = host THEN host ELSE Null
CommandInControl(s, node, kind, text) ==
  LET now == EditRange(s, node)
      units == EditTextOf(s, node)
      isArea == WebIsHtml(s, node, {N("textarea")})
      isOne == now.start = now.end
      from == IF isOne /\ kind = N("deleteContentBackward") THEN EditBeside(units, now.start, FALSE, FALSE) ELSE now.start
      to == IF isOne /\ kind = N("deleteContentForward") THEN EditBeside(units, now.end, TRUE, FALSE) ELSE now.end
      typed == EditFitting(s, node, CASE kind = N("insertText") -> text [] kind \in {N("insertParagraph"), N("insertLineBreak")} /\ isArea -> <<10>> [] OTHER -> <<>>)
  IN IF from = to /\ typed = <<>> THEN s ELSE EditFire(EditPut(s, node, from, to, typed), node, N("input"), kind, IF kind = N("insertText") THEN text ELSE Absent).s
CommandEdits(s, kind, text) ==
  LET target == CommandTarget(s)
      isParagraph == kind = N("insertText") /\ text \in {<<10>>, <<13, 10>>}
  IN IF target = Null THEN [s |-> s, v |-> False]
     ELSE IF EditIsText(s, target) THEN [s |-> CommandInControl(s, target, kind, text), v |-> True]
     ELSE IF kind = N("insertText") /\ ~isParagraph /\ 10 \in Range(text) THEN WebStopWhere("a command that inserts lines of text")
     ELSE [s |-> IF kind = N("insertText") /\ text = <<>> THEN s ELSE EditApply(s, target, IF isParagraph THEN N("insertParagraph") ELSE kind, text), v |-> True]
CommandSelectsAll(s, doc) ==
  LET host == CommandTarget(s)
      body == WebBody(s, doc)
      got == WebSelection(s)
  IN IF host # Null /\ EditIsText(s, host) THEN [s |-> EditSelect(s, host, 0, Len(EditTextOf(s, host))), v |-> True]
     ELSE [s |-> Selection_selectAllChildren(got.s, Val(got), <<IF host # Null THEN host ELSE IF body # Null THEN body ELSE WebDocumentElement(s, doc)>>).s, v |-> True]
Document_execCommand(s, this, a) ==
  LET text == IF a[3].type = "string" THEN a[3].value ELSE <<>>
      word == WebLower(text)
      InPage(Run(_)) == LET got == WebInPage(s, WebPageOf(s, this), Run) IN Ok(got.s, got.v)
      Take(name) ==
        CASE name = N("defaultparagraphseparator") -> IF word \in {N("div"), N("p")} THEN Ok(SetSlots(s, this, [paragraphs |-> word]), True) ELSE Ok(s, False)
          [] ~WebIsActive(s, this) -> Ok(s, False)
          [] name = N("selectall") -> InPage(LAMBDA t : CommandSelectsAll(t, this))
          [] OTHER -> InPage(LAMBDA t : CommandEdits(t, CommandKinds[name], text))
  IN CommandRun(s, this, a[1], False, Take)
Document_queryCommandEnabled(s, this, a) ==
  CommandRun(s, this, a[1], False, LAMBDA name : Ok(s, Bool(name \in CommandsAlways \/ (WebIsActive(s, this) /\ WebInPage(s, WebPageOf(s, this), LAMBDA t : [s |-> t, v |-> CommandTarget(t) # Null]).v))))
Document_queryCommandIndeterm(s, this, a) == CommandRun(s, this, a[1], False, LAMBDA name : Ok(s, False))
Document_queryCommandState(s, this, a) == CommandRun(s, this, a[1], False, LAMBDA name : Ok(s, False))
Document_queryCommandSupported(s, this, a) ==
  LET name == WebLower(a[1].value) IN
  IF ~WebIsHtmlDocument(s, this) THEN WebThrow(s, "InvalidStateError") ELSE Ok(s, Bool(name \in DOMAIN CommandKinds \cup CommandsAlways \cup CommandsLeft))
Document_queryCommandValue(s, this, a) ==
  CommandRun(s, this, a[1], EmptyStr, LAMBDA name : Ok(s, IF name = N("defaultparagraphseparator") THEN Str(WebSlotOr(s, this, "paragraphs", N("div"))) ELSE EmptyStr))
