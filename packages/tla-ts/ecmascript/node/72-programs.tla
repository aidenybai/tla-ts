\* The programs of the host that a process can run: the shell and small tools, as macOS has them. Each is a process without realms, whose member has it as tool:
\* [kind, args, pending, isOver, code, wait, becomes] and what the kind adds. pending has the octets to write, as [fd, bytes], wait tells what it waits for, and becomes has the
\* fields of the Node process that takes its place.
NodeToolStart == [kind |-> "none", args |-> <<>>, pending |-> <<>>, isOver |-> FALSE, code |-> 0, wait |-> Absent, becomes |-> Absent]
NodeToolKinds ==
  (N("/bin/sh") :> "sh") @@ (N("/bin/cat") :> "cat") @@ (N("/bin/echo") :> "echo") @@ (N("/bin/pwd") :> "pwd") @@ (N("/bin/sleep") :> "sleep") @@ (N("/usr/bin/env") :> "env") @@
  (N("/usr/bin/grep") :> "grep") @@ (N("/usr/bin/sed") :> "sed") @@ (N("/usr/bin/wc") :> "wc") @@ (N("/usr/bin/head") :> "head") @@ (N("/usr/bin/true") :> "true") @@ (N("/usr/bin/false") :> "false") @@
  (N("/usr/bin/touch") :> "touch") @@ (N("/bin/ls") :> "ls")
NodeToolFor(path, args, env, directory) ==
  LET kind == IF path \in DOMAIN NodeToolKinds THEN NodeToolKinds[path] ELSE Assert(FALSE, "tla-ts can't run the program " \o WebText(path) \o " yet")
      plain == [NodeToolStart EXCEPT !.kind = kind, !.args = args]
  IN CASE kind = "sh" -> NodeShTool(args, env, directory) @@ plain
       [] kind = "cat" -> [rest |-> IF Len(args) < 2 THEN <<<<45>>>> ELSE Tail(args)] @@ plain
       [] kind \in {"grep", "sed", "wc", "head"} -> [got |-> <<>>] @@ plain
       [] kind = "sleep" -> [isStarted |-> FALSE] @@ plain
       [] OTHER -> plain
NodeAddTool(s, handle, links, tool, fields) ==
  LET n == Len(NodeState(s).family) + 1
      agent == Alloc(s, MakeObject(Null, "cell", [node |-> [self |-> n] @@ fields @@ NodeStart] @@ WebAgentStart @@ WebPageStart))
      realm == [s.realm EXCEPT !["WebAgent"] = agent.v.id]
      held == [NodeHeldOf(NodeInitialState) EXCEPT !.realm = realm, !.globalEnv = s.globalEnv, !.realms = <<[intrinsics |-> realm, globalEnv |-> s.globalEnv]>>]
      member == [NodeMemberStart EXCEPT !.state = "new", !.held = held, !.parent = NodeSelf(s), !.process = n, !.handle = handle, !.links = links, !.tool = tool]
  IN [s |-> SetNode(agent.s, [family |-> Append(NodeState(s).family, member)]), n |-> n]
NodeToolOf(s) == NodeMember(s, NodeSelf(s)).tool
NodeSetTool(s, fields) == NodeSetMember(s, NodeSelf(s), [tool |-> fields @@ NodeToolOf(s)])
NodeToolEnd(s, code) == NodeSetTool(s, [isOver |-> TRUE, code |-> code])
NodeSay(s, fd, units) == NodeSetTool(s, [pending |-> Append(NodeToolOf(s).pending, <<fd, WebUtf8Encode(units)>>)])
NodeSayBytes(s, fd, bytes) == IF bytes = <<>> THEN s ELSE NodeSetTool(s, [pending |-> Append(NodeToolOf(s).pending, <<fd, bytes>>)])
NodeToolIsReady(s, wait) ==
  IF wait = Absent THEN TRUE
  ELSE CASE wait.kind = "input" -> LET socket == NodeSocketAt(s, wait.at) IN socket.inbox # <<>> \/ socket.isEnded \/ socket.other = 0
         [] wait.kind = "room" -> LET socket == NodeSocketAt(s, wait.at) IN IF socket.other = 0 THEN TRUE ELSE Len(NodeSocketAt(s, socket.other).inbox) < NodeSocketRoom
         [] wait.kind = "children" -> \A i \in DOMAIN wait.at : NodeMember(s, wait.at[i]).state = "ended"
         [] wait.kind = "time" -> NodeNow(s) >= wait.at
NodeRunTool(s) ==
  LET n == NodeSelf(s)
      tool == NodeToolOf(s)
      fd == tool.pending[1][1]
      wrote == NodeToolWrite(s, fd, tool.pending[1][2])
      Left(fields) == NodeRunTool(NodeSetTool(wrote.s, fields))
      wait == IF tool.pending = <<>> THEN tool.wait ELSE [kind |-> "room", at |-> NodeSocketOf(s, fd)]
      Idle(state) == NodeSetMember(NodeSetTool(state, [wait |-> wait]), n, [state |-> "idle", next |-> IF wait.kind = "time" THEN wait.at ELSE Absent])
  IN IF NodeMember(s, n).state = "ended" \/ tool.becomes # Absent THEN s
     ELSE IF tool.pending # <<>> THEN
       (IF wrote.error = "EPIPE" THEN NodeFinish(wrote.s, 0, 13) ELSE IF wrote.error # "" THEN Left([pending |-> Tail(tool.pending), code |-> 1])
        ELSE IF wrote.left = <<>> THEN Left([pending |-> Tail(tool.pending), wait |-> IF tool.wait = Absent THEN Absent ELSE IF tool.wait.kind = "room" THEN Absent ELSE tool.wait])
        ELSE Idle(NodeSetTool(wrote.s, [pending |-> <<<<fd, wrote.left>>>> \o Tail(tool.pending)])))
     ELSE IF tool.isOver THEN NodeFinish(s, tool.code, 0)
     ELSE IF ~NodeToolIsReady(s, tool.wait) THEN Idle(s)
     ELSE NodeRunTool(NodeToolStep(NodeSetTool(s, [wait |-> Absent]), tool))
NodeToolWrite(s, fd, bytes) ==
  LET sent == NodeSocketSend(s, NodeSocketOf(s, fd), bytes)
      put == NodeWriteFd(s, fd, bytes, 0 - 1)
  IN IF NodeOpened(s, fd) = Absent /\ ~NodeIsStd(s, fd) /\ NodeSocketOf(s, fd) # 0 THEN [s |-> sent.s, error |-> sent.error, left |-> sent.left] ELSE [s |-> put.s, error |-> put.error, left |-> <<>>]
\* What the standard input has: [s, state, bytes], where the state is "data", "end" or "wait".
NodeToolRead(s) ==
  LET m == NodeSocketOf(s, 0)
      socket == NodeSocketAt(s, m)
      file == NodeReadFd(s, 0, 1048576, 0 - 1)
      came == NodeReadSocket(s, m, 65536)
      Ended(state) == [s |-> state, state |-> "end", bytes |-> <<>>]
  IN IF NodeIsOpen(s, 0) THEN IF file.error # "" \/ file.fields = <<>> THEN Ended(file.s) ELSE [s |-> file.s, state |-> "data", bytes |-> file.fields]
     ELSE IF NodeIsStd(s, 0) \/ m = 0 THEN Ended(s)
     ELSE IF socket.inbox # <<>> THEN [s |-> came.s, state |-> "data", bytes |-> came.fields] ELSE IF socket.isEnded \/ socket.other = 0 THEN Ended(s)
     ELSE [s |-> NodeSetTool(s, [wait |-> [kind |-> "input", at |-> m]]), state |-> "wait", bytes |-> <<>>]
NodeErrorText(error) ==
  CASE error = "ENOENT" -> N("No such file or directory") [] error = "EISDIR" -> N("Is a directory") [] error = "EACCES" -> N("Permission denied") [] error = "ENOTDIR" -> N("Not a directory")
    [] error = "EBADF" -> N("Bad file descriptor") [] error = "ELOOP" -> N("Too many levels of symbolic links") [] error = "ESRCH" -> N("No such process") [] error = "EPERM" -> N("Operation not permitted")
NodeColons(texts) == JoinUnits(texts, N(": ")) \o <<10>>
\* The process runs another program in its place.
NodeToolExec(s, path, args, env) ==
  LET node == NodeState(s)
      fields == [env |-> env, directory |-> node.directory, std |-> node.std, opened |-> node.opened, umask |-> node.umask, priority |-> node.priority]
  IN IF path = NodeExecPath THEN NodeSetTool(s, [becomes |-> NodeCommand(args, env) @@ fields]) ELSE NodeSetMember(SetNode(s, [env |-> env]), node.self, [tool |-> NodeToolFor(path, args, env, node.directory)])

NodeToolStep(s, tool) ==
  LET args == tool.args
      came == NodeToolRead(s)
      Unknown(arg) == Assert(FALSE, "tla-ts can't run " \o tool.kind \o " with " \o WebText(arg) \o " yet")
      Gathered(isEnough(_), Finish(_, _)) ==
        LET got == tool.got \o came.bytes IN
        IF came.state = "wait" THEN came.s ELSE IF came.state = "end" \/ isEnough(got) THEN Finish(NodeSetTool(came.s, [got |-> <<>>]), got) ELSE NodeSetTool(came.s, [got |-> got])
      Never(got) == FALSE
  IN CASE tool.kind = "sh" -> NodeShStep(s, tool)
       [] tool.kind = "cat" -> NodeCatStep(s, tool)
       [] tool.kind = "echo" ->
            LET isBare == IF Len(args) < 2 THEN FALSE ELSE args[2] = N("-n")
            IN NodeToolEnd(NodeSay(s, 1, JoinUnits(SubSeq(args, IF isBare THEN 3 ELSE 2, Len(args)), <<32>>) \o (IF isBare THEN <<>> ELSE <<10>>)), 0)
       [] tool.kind = "pwd" -> NodeToolEnd(NodeSay(s, 1, NodeState(s).directory \o <<10>>), 0)
       [] tool.kind = "true" -> NodeToolEnd(s, 0)
       [] tool.kind = "false" -> NodeToolEnd(s, 1)
       [] tool.kind = "sleep" ->
            LET amount == IF Len(args) = 2 THEN StrToNum(args[2]) ELSE NaN
            IN IF amount = NaN THEN Unknown(IF Len(args) < 2 THEN <<>> ELSE args[2]) ELSE IF tool.isStarted THEN NodeToolEnd(s, 0)
               ELSE NodeSetTool(s, [isStarted |-> TRUE, wait |-> [kind |-> "time", at |-> NodeAfter(s, NumToSmallInt(MathCeil(NumMul(amount, NumFromInt(1000)))))]])
       [] tool.kind = "env" ->
            LET first == WebFold(LAMBDA at, i : IF at # i THEN at ELSE IF WebHasNone(args[i], {61}) THEN at ELSE i + 1, 2, [i \in 1 .. Len(args) |-> i])
                Split(text) == LET at == WebFirstOf(text, {61}, 1) IN <<SubSeq(text, 1, at - 1), WebFrom(text, at + 1)>>
                env == NodeState(s).env \o [i \in 1 .. first - 2 |-> Split(args[i + 1])]
                rest == SubSeq(args, first, Len(args))
                program == NodeProgramFor(s, rest[1], env)
            IN IF rest = <<>> THEN NodeToolEnd(NodeSay(s, 1, ConcatMap(env, LAMBDA pair : pair[1] \o <<61>> \o pair[2] \o <<10>>)), 0) ELSE IF rest[1][1] = 45 THEN Unknown(rest[1])
               ELSE IF program.error # "" THEN NodeToolEnd(NodeSay(s, 2, NodeColons(<<N("env"), rest[1], NodeErrorText(program.error)>>)), IF program.error = "ENOENT" THEN 127 ELSE 126)
               ELSE NodeToolExec(s, program.path, rest, env)
       [] tool.kind = "grep" ->
            LET wanted == IF Len(args) = 2 THEN args[2] ELSE Unknown(IF Len(args) < 2 THEN <<>> ELSE args[2])
                Finish(state, got) == LET lines == SelectSeq(NodeLinesOf(got), LAMBDA line : FetchFind(line, WebUtf8Encode(wanted), 1) # 0)
                                      IN NodeToolEnd(NodeSayBytes(state, 1, ConcatMap(lines, LAMBDA line : line \o <<10>>)), IF lines = <<>> THEN 1 ELSE 0)
            IN IF WebHasNone(wanted, {36, 42, 45, 46, 91, 92, 94}) THEN Gathered(Never, Finish) ELSE Unknown(wanted)
       [] tool.kind = "sed" ->
            LET script == IF Len(args) = 2 THEN args[2] ELSE Unknown(IF Len(args) < 2 THEN <<>> ELSE args[2])
                parts == WebSplitOn(WebUtf8Encode(script), 47)
                Change(line) == LET at == FetchFind(line, parts[2], 1) IN IF at = 0 THEN line ELSE SubSeq(line, 1, at - 1) \o parts[3] \o WebFrom(line, at + Len(parts[2]))
                Finish(state, got) == LET ended == IF got = <<>> THEN <<>> ELSE IF got[Len(got)] = 10 THEN <<10>> ELSE <<>>
                                      IN NodeToolEnd(NodeSayBytes(state, 1, JoinUnits([i \in DOMAIN NodeLinesOf(got) |-> Change(NodeLinesOf(got)[i])], <<10>>) \o ended), 0)
            IN IF Len(parts) = 4 /\ parts[1] = N("s") /\ parts[4] = <<>> /\ WebHasNone(parts[2] \o parts[3], {36, 38, 42, 46, 91, 92, 94}) THEN Gathered(Never, Finish) ELSE Unknown(script)
       [] tool.kind = "wc" ->
            LET isLines == IF Len(args) # 2 THEN Unknown(<<>>) ELSE IF args[2] = N("-l") THEN TRUE ELSE IF args[2] = N("-c") THEN FALSE ELSE Unknown(args[2])
                Finish(state, got) == LET count == IntUnits(IF isLines THEN Len(SelectSeq(got, LAMBDA byte : byte = 10)) ELSE Len(got))
                                      IN NodeToolEnd(NodeSay(state, 1, Repeat(32, IF Len(count) < 8 THEN 8 - Len(count) ELSE 0) \o count \o <<10>>), 0)
            IN Gathered(Never, Finish)
       [] tool.kind = "head" ->
            LET count == IF Len(args) = 2 /\ FetchStarts(args[2], N("-n")) THEN NumToSmallInt(StrToNum(WebFrom(args[2], 3))) ELSE Unknown(<<>>)
                IsEnough(got) == Len(SelectSeq(got, LAMBDA byte : byte = 10)) >= count
                Finish(state, got) == LET lines == NodeLinesOf(got)
                                          text == JoinUnits(SubSeq(lines, 1, IF count < Len(lines) THEN count ELSE Len(lines)), <<10>>)
                                      IN NodeToolEnd(NodeSayBytes(state, 1, IF Len(text) < Len(got) THEN Append(text, 10) ELSE text), 0)
            IN Gathered(IsEnough, Finish)
       [] tool.kind = "touch" ->
            LET opened == NodeOpenPath(s, args[2], 513, 438) IN
            IF Len(args) # 2 THEN Unknown(args[2]) ELSE IF opened.error # "" THEN NodeToolEnd(NodeSay(s, 2, NodeColons(<<N("touch"), args[2], NodeErrorText(opened.error)>>)), 1)
            ELSE NodeToolEnd(NodeTouch(NodeCloseFd(opened.s, opened.fields[1]).s, NodeOpened(opened.s, opened.fields[1]).at, TRUE), 0)
       [] tool.kind = "ls" ->
            LET path == IF Len(args) < 2 THEN NodeState(s).directory ELSE args[2]
                found == NodeFind(s, path, TRUE)
                inode == NodeInodeAt(s, found.at)
                names == SortCodeUnits({name \in DOMAIN inode.entries : name[1] # 46})
            IN IF Len(args) > 2 \/ path[1] = 45 THEN Unknown(path) ELSE IF found.error # "" THEN NodeToolEnd(NodeSay(s, 2, NodeColons(<<N("ls"), path, NodeErrorText(found.error)>>)), 1)
               ELSE NodeToolEnd(NodeSay(s, 1, IF inode.kind = "directory" THEN ConcatMap(names, LAMBDA name : name \o <<10>>) ELSE path \o <<10>>), 0)
\* The lines of a text, whose last newline starts none.
NodeLinesOf(bytes) == LET lines == WebSplitOn(bytes, 10) IN IF lines[Len(lines)] = <<>> THEN SubSeq(lines, 1, Len(lines) - 1) ELSE lines
NodeCatStep(s, tool) ==
  LET path == tool.rest[1]
      came == NodeToolRead(s)
      opened == NodeOpenPath(s, path, 0, 0)
      fd == opened.fields[1]
      read == NodeReadFd(opened.s, fd, 16777216, 0 - 1)
      error == IF opened.error # "" THEN opened.error ELSE read.error
      next == NodeSetTool(IF opened.error # "" THEN s ELSE NodeCloseFd(read.s, fd).s, [rest |-> Tail(tool.rest)])
  IN IF tool.rest = <<>> THEN NodeToolEnd(s, tool.code)
     ELSE IF path = N("-") THEN CASE came.state = "wait" -> came.s [] came.state = "data" -> NodeSayBytes(came.s, 1, came.bytes) [] OTHER -> NodeSetTool(came.s, [rest |-> Tail(tool.rest)])
     ELSE IF path[1] = 45 THEN Assert(FALSE, "tla-ts can't run cat with " \o WebText(path) \o " yet")
     ELSE IF error # "" THEN NodeSetTool(NodeSay(next, 2, NodeColons(<<N("cat"), path, NodeErrorText(error)>>)), [code |-> 1]) ELSE NodeSayBytes(next, 1, read.fields)

\* The shell is the bash 3.2 that macOS has as /bin/sh. A token is [kind, op, fd, parts, raw]: a word has parts, [kind, units, isQuoted], of the kinds "text" and "var".
NodeShRefuse(what) == Assert(FALSE, "tla-ts can't run " \o what \o " in a shell command yet")
NodeShToken(kind, op) == [kind |-> kind, op |-> op, fd |-> Absent, parts |-> <<>>, raw |-> <<>>]
NodeShLetters == (48 .. 57) \cup (65 .. 90) \cup (97 .. 122) \cup {95}
NodeShSpecials == {9, 10, 32, 34, 35, 36, 38, 39, 40, 41, 42, 59, 60, 62, 63, 91, 92, 96, 124, 126}
NodeShWith(word, i, kind, units, isQuoted) ==
  LET part == [kind |-> kind, units |-> units, isQuoted |-> isQuoted] IN IF word = Absent THEN [start |-> i, parts |-> <<part>>] ELSE [word EXCEPT !.parts = Append(@, part)]
NodeShDollar(text, i, word, isQuoted) ==
  LET next == IF i < Len(text) THEN text[i + 1] ELSE 0
      close == WebFirstOf(text, {125}, i)
      last == IF next = 123 THEN close - 1 ELSE IF next \in NodeShLetters \ (48 .. 57) THEN WebSkip(text, i + 1, NodeShLetters) - 1 ELSE i + 1
      name == SubSeq(text, IF next = 123 THEN i + 2 ELSE i + 1, last)
      isName == IF next = 123 THEN name # <<>> /\ WebSkip(name, 1, NodeShLetters) > Len(name) ELSE next \in NodeShLetters \cup {33, 35, 36, 42, 63, 64}
  IN IF next = 40 \/ (next = 123 /\ ~isName) THEN NodeShRefuse("a substitution")
     ELSE IF isName THEN [word |-> NodeShWith(word, i, "var", name, isQuoted), next |-> IF next = 123 THEN close + 1 ELSE last + 1] ELSE [word |-> NodeShWith(word, i, "text", <<36>>, isQuoted), next |-> i + 1]
NodeShLex(text, i, word, tokens) ==
  LET unit == IF i > Len(text) THEN 0 ELSE text[i]
      next == IF i < Len(text) THEN text[i + 1] ELSE 0
      ended == IF word = Absent THEN tokens ELSE Append(tokens, [NodeShToken("word", "") EXCEPT !.parts = word.parts, !.raw = SubSeq(text, word.start, i - 1)])
      isNumber == IF word = Absent THEN FALSE ELSE LET part == word.parts[1] IN Len(word.parts) = 1 /\ part.kind = "text" /\ ~part.isQuoted /\ Len(part.units) = 1 /\ part.units[1] \in 48 .. 57
      Punctuate(op, count) == NodeShLex(text, i + count, Absent, Append(ended, NodeShToken("op", op)))
      Redirect(op, count) == NodeShLex(text, i + count, Absent, Append(IF isNumber THEN tokens ELSE ended, [NodeShToken("redirect", op) EXCEPT !.fd = IF isNumber THEN word.parts[1].units[1] - 48 ELSE @]))
      Literal(units, isQuoted, count) == NodeShLex(text, i + count, NodeShWith(word, i, "text", units, isQuoted), tokens)
      close == WebFirstOf(text, {39}, i + 1)
      value == NodeShDollar(text, i, word, FALSE)
      run == SubSeq(text, i, WebFirstOf(text, NodeShSpecials, i) - 1)
  IN CASE i > Len(text) -> ended
       [] unit \in {9, 32} -> NodeShLex(text, i + 1, Absent, ended)
       [] unit \in {10, 59} -> Punctuate(";", 1)
       [] unit = 38 -> IF next = 38 THEN Punctuate("&&", 2) ELSE NodeShRefuse("a job in the background")
       [] unit = 124 -> IF next = 124 THEN Punctuate("||", 2) ELSE Punctuate("|", 1)
       [] unit = 40 -> Punctuate("(", 1)
       [] unit = 41 -> Punctuate(")", 1)
       [] unit = 60 -> IF next = 60 THEN NodeShRefuse("a document") ELSE IF next = 38 THEN Redirect("<&", 2) ELSE Redirect("<", 1)
       [] unit = 62 -> IF next = 62 THEN Redirect(">>", 2) ELSE IF next = 38 THEN Redirect(">&", 2) ELSE Redirect(">", 1)
       [] unit = 35 -> IF word = Absent THEN NodeShLex(text, WebFirstOf(text, {10}, i), Absent, tokens) ELSE Literal(<<35>>, FALSE, 1)
       [] unit = 92 -> IF next = 10 THEN NodeShLex(text, i + 2, word, tokens) ELSE IF next = 0 THEN Literal(<<92>>, TRUE, 1) ELSE Literal(<<next>>, TRUE, 2)
       [] unit = 39 -> IF close > Len(text) THEN NodeShRefuse("a quote without its end") ELSE Literal(SubSeq(text, i + 1, close - 1), TRUE, close - i + 1)
       [] unit = 34 -> NodeShQuote(text, i + 1, NodeShWith(word, i, "text", <<>>, TRUE), tokens)
       [] unit = 36 -> NodeShLex(text, value.next, value.word, tokens)
       [] unit = 96 -> NodeShRefuse("a substitution")
       [] unit \in {42, 63, 91} -> NodeShRefuse("a pattern")
       [] unit = 126 -> IF word = Absent /\ next \in {0, 9, 32, 47} THEN NodeShLex(text, i + 1, NodeShWith(word, i, "var", N("HOME"), TRUE), tokens) ELSE Literal(<<126>>, FALSE, 1)
       [] OTHER -> Literal(run, FALSE, Len(run))
NodeShQuote(text, i, word, tokens) ==
  LET stop == WebFirstOf(text, {34, 36, 92, 96}, i)
      next == IF stop < Len(text) THEN text[stop + 1] ELSE 0
      before == IF stop = i THEN word ELSE NodeShWith(word, i, "text", SubSeq(text, i, stop - 1), TRUE)
      value == NodeShDollar(text, stop, before, TRUE)
  IN IF stop > Len(text) THEN NodeShRefuse("a quote without its end")
     ELSE CASE text[stop] = 34 -> NodeShLex(text, stop + 1, before, tokens)
            [] text[stop] = 36 -> NodeShQuote(text, value.next, value.word, tokens)
            [] text[stop] = 92 -> NodeShQuote(text, stop + 2, NodeShWith(before, i, "text", IF next = 10 THEN <<>> ELSE IF next \in {34, 36, 92, 96} THEN <<next>> ELSE <<92, next>>, TRUE), tokens)
            [] OTHER -> NodeShRefuse("a substitution")

\* A list has items, [op, commands], where the op joins the item to the one before and the commands make a pipeline. A command has words and redirects, or items where it is a list in parentheses.
NodeShTokenAt(tokens, i) == IF i <= Len(tokens) THEN tokens[i] ELSE NodeShToken("op", "")
NodeShParse(text) ==
  LET tokens == NodeShLex(text, 1, Absent, <<>>)
      list == NodeShList(tokens, 1, <<>>, ";")
  IN IF list.next <= Len(tokens) THEN NodeShRefuse("a syntax error") ELSE list.items
NodeShList(tokens, i, items, joint) ==
  LET token == NodeShTokenAt(tokens, i)
      pipeline == NodeShPipeline(tokens, i, <<>>)
      longer == Append(items, [op |-> joint, commands |-> pipeline.commands])
      after == NodeShTokenAt(tokens, pipeline.next)
  IN IF token.kind = "op" /\ token.op \in {"", ")"} THEN [items |-> items, next |-> i]
     ELSE IF token.kind = "op" /\ token.op = ";" THEN NodeShList(tokens, i + 1, items, joint)
     ELSE IF after.op \in {"", ")"} THEN [items |-> longer, next |-> pipeline.next] ELSE NodeShList(tokens, pipeline.next + 1, longer, after.op)
NodeShPipeline(tokens, i, commands) ==
  LET read == NodeShCommand(tokens, i, [words |-> <<>>, redirects |-> <<>>, items |-> Absent])
      longer == Append(commands, read.command)
      after == NodeShTokenAt(tokens, read.next)
  IN IF read.next = i THEN NodeShRefuse("a syntax error") ELSE IF after.kind = "op" /\ after.op = "|" THEN NodeShPipeline(tokens, read.next + 1, longer) ELSE [commands |-> longer, next |-> read.next]
NodeShCommand(tokens, i, command) ==
  LET token == NodeShTokenAt(tokens, i)
      target == NodeShTokenAt(tokens, i + 1)
      list == NodeShList(tokens, i + 1, <<>>, ";")
      isGroup == token.kind = "op" /\ token.op = "(" /\ command.words = <<>> /\ command.items = Absent
  IN CASE token.kind = "word" /\ command.items = Absent -> NodeShCommand(tokens, i + 1, [command EXCEPT !.words = Append(@, token)])
       [] token.kind = "redirect" ->
            IF target.kind # "word" THEN NodeShRefuse("a syntax error")
            ELSE NodeShCommand(tokens, i + 2, [command EXCEPT !.redirects = Append(@, [op |-> token.op, fd |-> token.fd, parts |-> target.parts, raw |-> target.raw])])
       [] isGroup -> IF NodeShTokenAt(tokens, list.next).op # ")" THEN NodeShRefuse("a syntax error") ELSE NodeShCommand(tokens, list.next + 1, [command EXCEPT !.items = list.items])
       [] OTHER -> [command |-> command, next |-> i]
\* A simple command as bash prints it.
NodeShText(command) ==
  LET Redirected(one) ==
        LET fd == IF one.fd = Absent THEN <<>> ELSE <<one.fd + 48>> IN
        CASE one.op = ">" -> fd \o N("> ") \o one.raw [] one.op = ">>" -> fd \o N(">> ") \o one.raw [] one.op = "<" -> fd \o N("< ") \o one.raw
          [] one.op = ">&" -> (IF fd = <<>> THEN <<49>> ELSE fd) \o N(">&") \o one.raw [] OTHER -> (IF fd = <<>> THEN <<48>> ELSE fd) \o N("<&") \o one.raw
  IN JoinUnits([i \in DOMAIN command.words |-> command.words[i].raw] \o [i \in DOMAIN command.redirects |-> Redirected(command.redirects[i])], <<32>>)

\* The shell has vars, [name, value, isExported], params, the arguments after its name, and status. A fork of it runs one command and ends.
NodeShTool(args, env, directory) ==
  LET known == WebFold(LAMBDA vars, pair : NodeShAssign(vars, pair[1], pair[2], TRUE), <<>>, env)
      level == StrToNum(NodeShVar(known, N("SHLVL")))
      deeper == IF level = NaN THEN 1 ELSE NumToSmallInt(level) + 1
      placed == NodeShAssign(NodeShAssign(known, N("PWD"), directory, TRUE), N("SHLVL"), IntUnits(deeper), TRUE)
      isGiven == IF Len(args) < 3 THEN FALSE ELSE args[2] = N("-c")
  IN [items |-> IF isGiven THEN NodeShParse(args[3]) ELSE Assert(FALSE, "tla-ts can't run a shell without a command yet"), at |-> 1, status |-> 0, children |-> <<>>, report |-> <<>>, vars |-> placed,
      name |-> IF Len(args) > 3 THEN args[4] ELSE args[1], params |-> SubSeq(args, 5, Len(args)), pid |-> 0, isForked |-> FALSE, isOneShot |-> TRUE]
NodeShAssign(vars, name, value, isExported) ==
  IF \E i \in DOMAIN vars : vars[i].name = name THEN [i \in DOMAIN vars |-> IF vars[i].name = name THEN [vars[i] EXCEPT !.value = value, !.isExported = @ \/ isExported] ELSE vars[i]]
  ELSE Append(vars, [name |-> name, value |-> value, isExported |-> isExported])
NodeShVar(vars, name) == LET found == SelectSeq(vars, LAMBDA one : one.name = name) IN IF found = <<>> THEN <<>> ELSE found[1].value
\* The environment of a program, in the order of bash's table of 64 buckets, each with its newest first. What a command sets for itself comes first.
NodeShEnv(vars, lent) ==
  LET Bucket(name) == WebFold(LAMBDA hash, byte : BitwiseInt("xor", (hash * 19) % 64, byte % 64), 0, WebUtf8Encode(name))
      Ordered(list) == LET given == SelectSeq(list, LAMBDA one : one.isExported) IN ConcatMap([i \in 1 .. 64 |-> i - 1], LAMBDA bucket : Reverse(SelectSeq(given, LAMBDA one : Bucket(one.name) = bucket)))
      whole == Ordered(lent) \o Ordered(SelectSeq(vars, LAMBDA one : \A i \in DOMAIN lent : lent[i].name # one.name))
  IN [i \in DOMAIN whole |-> <<whole[i].name, whole[i].value>>]
NodeShValue(tool, name) ==
  LET first == name[1]
      n == NumToSmallInt(StrToNum(name))
  IN CASE first = 63 -> IntUnits(tool.status) [] first = 36 -> IntUnits(NodePidOf(tool.pid)) [] first = 35 -> IntUnits(Len(tool.params)) [] first \in {42, 64} -> JoinUnits(tool.params, <<32>>) [] first = 33 -> <<>>
       [] first \in 48 .. 57 -> IF n = 0 THEN tool.name ELSE IF n <= Len(tool.params) THEN tool.params[n] ELSE <<>>
       [] OTHER -> NodeShVar(tool.vars, name)
NodeShPartValue(tool, part) == IF part.kind = "text" THEN part.units ELSE NodeShValue(tool, part.units)
\* The words that a word becomes: what isn't quoted splits at spaces.
NodeShExpand(tool, parts) ==
  LET Join(current, units) == IF current = Absent THEN units ELSE current \o units
      Break(state) == IF state.current = Absent THEN state ELSE [fields |-> Append(state.fields, state.current), current |-> Absent]
      Add(state, part) ==
        IF part.isQuoted /\ part.kind = "var" /\ part.units = N("@")
        THEN WebFold(LAMBDA one, j : LET ready == IF j = 1 THEN one ELSE Break(one) IN [ready EXCEPT !.current = Join(@, tool.params[j])], state, [j \in DOMAIN tool.params |-> j])
        ELSE IF part.isQuoted \/ part.kind = "text" THEN [state EXCEPT !.current = Join(@, NodeShPartValue(tool, part))]
        ELSE WebFold(LAMBDA one, unit : IF unit \in {9, 10, 32} THEN Break(one) ELSE [one EXCEPT !.current = Join(@, <<unit>>)], state, NodeShPartValue(tool, part))
      IsAll(part) == part.isQuoted /\ part.kind = "var" /\ part.units = N("@")
      used == IF tool.params = <<>> /\ \E i \in DOMAIN parts : IsAll(parts[i]) THEN SelectSeq(parts, LAMBDA part : ~IsAll(part) /\ part.units # <<>>) ELSE parts
  IN Break(WebFold(Add, [fields |-> <<>>, current |-> Absent], used)).fields
NodeShFlat(tool, parts) == ConcatMap(parts, LAMBDA part : NodeShPartValue(tool, part))
NodeShNameEnd(word) ==
  LET part == word.parts[1]
      at == WebSkip(part.units, 1, NodeShLetters)
  IN IF part.kind # "text" \/ part.isQuoted \/ at = 1 \/ at > Len(part.units) THEN 0 ELSE IF part.units[at] = 61 /\ part.units[1] \notin 48 .. 57 THEN at ELSE 0

NodeShStep(s, tool) ==
  LET item == tool.items[tool.at]
      last == NodeMember(s, tool.children[Len(tool.children)])
      status == IF last.signal # 0 THEN 128 + last.signal ELSE last.code
      ended == NodeSetTool(WebFold(LAMBDA state, child : NodeShareOffsets(state, child), s, tool.children), [children |-> <<>>, status |-> status])
      next == NodeSetTool(s, [at |-> tool.at + 1])
      isSkipped == (item.op = "&&" /\ tool.status # 0) \/ (item.op = "||" /\ tool.status = 0)
  IN IF tool.children # <<>> THEN IF last.signal \in {0, 2, 13} THEN ended ELSE IF Len(tool.children) > 1 THEN NodeShRefuse("a pipeline that a signal ends") ELSE NodeSay(ended, 2, NodeShKilled(tool, last.signal))
     ELSE IF tool.at > Len(tool.items) THEN NodeToolEnd(s, tool.status) ELSE IF isSkipped THEN next ELSE NodeShRun(next, [tool EXCEPT !.at = @ + 1, !.pid = IF @ = 0 THEN NodeSelf(s) ELSE @], item.commands)
\* What a child reads or writes of a file, the shell and its other children go on from.
NodeShareOffsets(s, child) ==
  LET theirs == Slots(s, Obj(NodeMember(s, child).held.realms[1].intrinsics["WebAgent"])).node.opened
      ours == NodeState(s).opened
      IsSame(fd) == IF fd \in DOMAIN theirs THEN theirs[fd].at = ours[fd].at ELSE FALSE
  IN IF ours = <<>> THEN s ELSE SetNode(s, [opened |-> [fd \in DOMAIN ours |-> IF IsSame(fd) THEN [ours[fd] EXCEPT !.position = theirs[fd].position] ELSE ours[fd]]])
NodeShKilled(tool, signal) ==
  LET known == (1 :> N("Hangup")) @@ (3 :> N("Quit")) @@ (4 :> N("Illegal instruction")) @@ (5 :> N("Trace/BPT trap")) @@ (6 :> N("Abort trap")) @@ (8 :> N("Floating point exception")) @@ (9 :> N("Killed")) @@
               (10 :> N("Bus error")) @@ (11 :> N("Segmentation fault")) @@ (14 :> N("Alarm clock")) @@ (15 :> N("Terminated")) @@ (30 :> N("User defined signal 1")) @@ (31 :> N("User defined signal 2"))
      text == known[signal] \o N(": ") \o IntUnits(signal)
  IN tool.name \o N(": line 1: ") \o IntUnits(NodePidOf(tool.children[1])) \o <<32>> \o text \o Repeat(32, IF Len(text) < 24 THEN 24 - Len(text) ELSE 0) \o tool.report \o <<10>>

NodeShKeywords == {N("!"), N("{"), N("}"), N("if"), N("for"), N("while"), N("until"), N("case"), N("function"), N("select"), N("time"), N("[[")}
NodeShBuiltins == {N("echo"), N(":"), N("true"), N("false"), N("exit"), N("cd"), N("pwd"), N("exec"), N("command"), N("kill"), N("ulimit"), N("export"), N("unset")}
NodeShOtherBuiltins == {N("."), N("alias"), N("bg"), N("break"), N("builtin"), N("continue"), N("declare"), N("dirs"), N("eval"), N("fc"), N("fg"), N("getopts"), N("hash"), N("jobs"), N("let"), N("printf"), N("read"),
                        N("readonly"), N("return"), N("set"), N("shift"), N("source"), N("test"), N("times"), N("trap"), N("type"), N("typeset"), N("umask"), N("unalias"), N("wait")}
NodeShRun(s, tool, commands) ==
  LET command == commands[1]
      first == WebFold(LAMBDA at, i : IF at # i THEN at ELSE IF NodeShNameEnd(command.words[i]) = 0 THEN at ELSE i + 1, 1, [i \in DOMAIN command.words |-> i])
      Assign(vars, word) == LET at == NodeShNameEnd(word) IN NodeShAssign(vars, SubSeq(word.parts[1].units, 1, at - 1), NodeShFlat(tool, <<[word.parts[1] EXCEPT !.units = WebFrom(@, at + 1)]>> \o Tail(word.parts)), FALSE)
      words == ConcatMap(SubSeq(command.words, first, Len(command.words)), LAMBDA word : NodeShExpand(tool, word.parts))
      given == SubSeq(command.words, 1, first - 1)
      vars == WebFold(Assign, tool.vars, given)
      own == WebFold(Assign, <<>>, given)
      lent == [i \in DOMAIN own |-> [own[i] EXCEPT !.isExported = TRUE]]
      isHere == Len(commands) = 1 /\ (tool.isForked \/ (command.redirects = <<>> /\ command.items = Absent))
      directed == WebFold(LAMBDA got, one : IF got.error # "" THEN got ELSE NodeShRedirect(got.s, tool, one), [s |-> s, error |-> "", path |-> <<>>], command.redirects)
      isLast == tool.isForked \/ (tool.isOneShot /\ Len(tool.items) = 1)
  IN IF ~isHere THEN NodeShFork(s, tool, commands)
     ELSE IF directed.error # "" THEN NodeToolEnd(NodeSay(directed.s, 2, NodeColons(<<tool.name, directed.path, NodeErrorText(directed.error)>>)), 1)
     ELSE IF command.items # Absent THEN NodeSetTool(directed.s, [items |-> command.items, at |-> 1, isForked |-> FALSE, isOneShot |-> FALSE])
     ELSE IF words = <<>> THEN NodeSetTool(directed.s, [vars |-> vars, status |-> 0])
     ELSE IF command.words[first].raw \in NodeShKeywords \/ words[1] \in NodeShOtherBuiltins THEN NodeShRefuse(WebText(words[1]))
     ELSE IF words[1] \in NodeShBuiltins THEN NodeShBuiltin(directed.s, tool, words, lent) ELSE IF isLast THEN NodeShExec(directed.s, tool, words, lent) ELSE NodeShFork(s, tool, commands)
NodeShExec(s, tool, words, lent) ==
  LET env == NodeShEnv(tool.vars, lent)
      name == words[1]
      program == NodeProgramFor(s, name, env)
      isPath == ~WebHasNone(name, {47})
      isFolder == NodeInodeAt(s, NodeFind(s, name, TRUE).at).kind = "directory"
      text == IF program.error = "ENOENT" THEN IF isPath THEN NodeErrorText("ENOENT") ELSE N("command not found") ELSE IF isPath /\ isFolder THEN N("is a directory") ELSE NodeErrorText(program.error)
      code == IF program.error = "ENOENT" THEN 127 ELSE 126
      said == NodeSay(s, 2, NodeColons(<<tool.name, name, text>>))
  IN IF program.error # "" THEN NodeToolEnd(said, code) ELSE NodeToolExec(s, program.path, words, Append(SelectSeq(env, LAMBDA pair : pair[1] # N("_")), <<N("_"), program.path>>))
\* Each command of a pipeline runs in a fork of the shell, with pipes between them.
NodeShFork(s, tool, commands) ==
  LET node == NodeState(s)
      Step(got, i) ==
        LET writer == NodeAddSocket(got.s, [kind |-> "pipe"])
            reader == NodeAddSocket(writer.s, [kind |-> "pipe", other |-> writer.n])
            isPiped == i < Len(commands)
            s1 == IF isPiped THEN NodeSetSocket(reader.s, writer.n, [other |-> reader.n]) ELSE got.s
            piped == (IF got.input = 0 THEN <<>> ELSE (0 :> got.input)) @@ (IF isPiped THEN (1 :> writer.n) ELSE <<>>)
            links == piped @@ NodeMember(s, node.self).links
            Kept(table) == [fd \in DOMAIN table \ DOMAIN piped |-> table[fd]]
            fields == [env |-> node.env, directory |-> node.directory, std |-> Kept(node.std), opened |-> Kept(node.opened), umask |-> node.umask, priority |-> node.priority]
            forked == [tool EXCEPT !.items = <<[op |-> ";", commands |-> <<commands[i]>>]>>, !.at = 1, !.isForked = TRUE]
            made == NodeAddTool(s1, Absent, links, forked, fields)
        IN [s |-> made.s, input |-> IF isPiped THEN reader.n ELSE 0, children |-> Append(got.children, made.n)]
      done == WebFold(Step, [s |-> s, input |-> 0, children |-> <<>>], [i \in DOMAIN commands |-> i])
  IN NodeSetTool(done.s, [children |-> done.children, report |-> NodeShText(commands[1]), wait |-> [kind |-> "children", at |-> done.children]])
NodeShutFd(s, fd) ==
  LET n == NodeSelf(s)
      links == NodeMember(s, n).links
  IN IF NodeIsOpen(s, fd) \/ NodeIsStd(s, fd) THEN NodeCloseFd(s, fd).s ELSE IF fd \in DOMAIN links THEN NodeDropSocket(NodeSetMember(s, n, [links |-> [other \in DOMAIN links \ {fd} |-> links[other]]]), links[fd]) ELSE s
NodeCopyFd(s, from, to) ==
  LET n == NodeSelf(s)
      links == NodeMember(s, n).links
  IN IF NodeIsOpen(s, from) THEN NodeSetOpened(NodeShutFd(s, to), to, NodeOpened(s, from))
     ELSE IF NodeIsStd(s, from) THEN LET shut == NodeShutFd(s, to) IN SetNode(shut, [std |-> (to :> NodeState(s).std[from]) @@ NodeState(shut).std])
     ELSE LET shut == NodeShutFd(s, to) IN NodeSetMember(shut, n, [links |-> (to :> links[from]) @@ NodeMember(shut, n).links])
NodeShRedirect(s, tool, one) ==
  LET target == NodeShFlat(tool, one.parts)
      fd == IF one.fd # Absent THEN one.fd ELSE IF one.op \in {"<", "<&"} THEN 0 ELSE 1
      opened == NodeOpenPath(s, target, CASE one.op = "<" -> 0 [] one.op = ">" -> 1537 [] OTHER -> 521, 438)
      from == target[1] - 48
      hasIt == NodeIsOpen(s, from) \/ NodeIsStd(s, from) \/ from \in DOMAIN NodeMember(s, NodeSelf(s)).links
      Did(state) == [s |-> state, error |-> "", path |-> <<>>]
      Failed(error) == [s |-> s, error |-> error, path |-> target]
  IN IF one.op \in {"<&", ">&"} THEN
       (IF target = N("-") THEN Did(NodeShutFd(s, fd)) ELSE IF Len(target) # 1 \/ from \notin 0 .. 9 THEN NodeShRefuse("a redirect of two descriptors") ELSE IF ~hasIt THEN Failed("EBADF")
        ELSE IF from = fd THEN Did(s) ELSE Did(NodeCopyFd(s, from, fd)))
     ELSE IF opened.error # "" THEN Failed(opened.error) ELSE Did(NodeCloseFd(NodeCopyFd(opened.s, opened.fields[1], fd), opened.fields[1]).s)

\* echo reads the escapes of its arguments, as the shell of the X/Open standard does.
NodeShUnescape(units, i) ==
  LET at == WebFirstOf(units, {92}, i)
      next == IF at < Len(units) THEN units[at + 1] ELSE 0
      known == (92 :> 92) @@ (97 :> 7) @@ (98 :> 8) @@ (102 :> 12) @@ (110 :> 10) @@ (114 :> 13) @@ (116 :> 9) @@ (118 :> 11)
  IN IF at > Len(units) THEN WebFrom(units, i)
     ELSE SubSeq(units, i, at - 1) \o (IF next \in {48, 99} THEN NodeShRefuse("an escape of echo") ELSE IF next \in DOMAIN known THEN <<known[next]>> ELSE IF next = 0 THEN <<92>> ELSE <<92, next>>) \o NodeShUnescape(units, at + 2)
NodeShSignal(arg) ==
  LET name == WebFrom(arg, 2)
      number == StrToNum(name)
      matches == {n \in DOMAIN NodeSignalNames : name \in {NodeSignalNames[n], WebFrom(NodeSignalNames[n], 4)}}
  IN IF number # NaN THEN NumToSmallInt(number) ELSE IF matches = {} THEN NodeShRefuse("a signal that kill doesn't know") ELSE CHOOSE n \in matches : TRUE
NodeShBuiltin(s, tool, words, lent) ==
  LET name == words[1]
      count == Len(words)
      second == IF count > 1 THEN words[2] ELSE <<>>
      Status(state, status) == NodeSetTool(state, [status |-> status])
      Complain(texts) == NodeSay(s, 2, NodeColons(<<tool.name, N("line 0"), name>> \o texts))
      number == StrToNum(second)
      place == IF count > 1 THEN second ELSE NodeShVar(tool.vars, N("HOME"))
      found == NodeFind(s, place, TRUE)
      whole == IF found.names = <<>> THEN <<47>> ELSE ConcatMap(found.names, LAMBDA part : <<47>> \o part)
      program == NodeProgramFor(s, words[count], NodeShEnv(tool.vars, <<>>))
      isSignal == IF second = <<>> THEN FALSE ELSE second[1] = 45
      pid == StrToNum(words[count])
      killed == NodeKill(s, NumToSmallInt(pid) - NodePid + 1, IF isSignal THEN NodeShSignal(second) ELSE 15)
      at == WebFirstOf(second, {61}, 1)
      own == SubSeq(second, 1, at - 1)
  IN CASE name = N("echo") -> Status(NodeSay(s, 1, NodeShUnescape(JoinUnits(Tail(words), <<32>>), 1) \o <<10>>), 0)
       [] name \in {N(":"), N("true")} -> Status(s, 0)
       [] name = N("false") -> Status(s, 1)
       [] name = N("exit") -> IF count = 1 THEN NodeToolEnd(s, tool.status) ELSE IF number = NaN THEN NodeToolEnd(Complain(<<second, N("numeric argument required")>>), 255) ELSE NodeToolEnd(s, NumToSmallInt(number) % 256)
       [] name = N("pwd") -> Status(NodeSay(s, 1, NodeState(s).directory \o <<10>>), 0)
       [] name = N("cd") ->
            IF found.error # "" THEN Status(Complain(<<place, NodeErrorText(found.error)>>), 1) ELSE IF NodeInodeAt(s, found.at).kind # "directory" THEN Status(Complain(<<place, NodeErrorText("ENOTDIR")>>), 1)
            ELSE NodeSetTool(SetNode(s, [directory |-> whole]), [status |-> 0, vars |-> NodeShAssign(tool.vars, N("PWD"), whole, FALSE)])
       [] name = N("exec") ->
            LET wanted == NodeProgramFor(s, second, NodeShEnv(tool.vars, lent)) IN
            IF count = 1 THEN Status(s, 0) ELSE IF wanted.error = "ENOENT" THEN NodeToolEnd(Complain(<<second, N("not found")>>), 127) ELSE NodeShExec(s, tool, Tail(words), lent)
       [] name = N("command") ->
            IF count # 3 \/ second # N("-v") THEN NodeShRefuse("command without -v") ELSE IF words[3] \in NodeShBuiltins \cup NodeShOtherBuiltins \cup NodeShKeywords THEN Status(NodeSay(s, 1, words[3] \o <<10>>), 0)
            ELSE IF program.error # "" THEN Status(s, 1) ELSE Status(NodeSay(s, 1, program.path \o <<10>>), 0)
       [] name = N("kill") ->
            IF count # (IF isSignal THEN 3 ELSE 2) \/ pid = NaN THEN NodeShRefuse("kill with other arguments")
            ELSE IF killed.error # "" THEN Status(NodeSay(s, 2, tool.name \o N(": line 0: kill: (") \o words[count] \o N(") - ") \o NodeErrorText(killed.error) \o <<10>>), 1)
            ELSE IF NodeMember(killed.s, NodeSelf(s)).state = "ended" THEN killed.s ELSE Status(killed.s, 0)
       [] name = N("ulimit") -> IF count = 3 /\ second = N("-c") THEN Status(s, 0) ELSE NodeShRefuse("a limit other than that of core files")
       [] name = N("export") -> IF count # 2 THEN NodeShRefuse("export with other arguments") ELSE NodeSetTool(s, [status |-> 0, vars |-> NodeShAssign(tool.vars, own, IF at > Len(second) THEN NodeShVar(tool.vars, own) ELSE WebFrom(second, at + 1), TRUE)])
       [] name = N("unset") -> NodeSetTool(s, [status |-> 0, vars |-> SelectSeq(tool.vars, LAMBDA one : \A i \in 2 .. count : one.name # words[i])])
