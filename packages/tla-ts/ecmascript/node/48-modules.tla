\* The modules binding (node_modules.cc), which reads each package.json once.
NodePackageFields(units) ==
  LET tree == ParseJSON(units)
      members == IF tree = None THEN <<>> ELSE IF tree.type = "object" THEN tree.members ELSE <<>>
      Held(name) == LET own == SelectSeq(members, LAMBDA member : member[1] = Str(name)) IN IF own = <<>> THEN Absent ELSE own[Len(own)][2]
      Text(node) == IF node = Absent THEN Absent ELSE IF node.type # "value" THEN Absent ELSE IF IsString(node.value) THEN node.value.value ELSE Absent
      name == Held(N("name"))
      type == Held(N("type"))
      private == Held(N("private"))
      isOk == tree # None /\ (IF tree = None THEN FALSE ELSE tree.type = "object") /\ (name = Absent \/ Text(name) # Absent) /\ (type = Absent \/ Text(type) # Absent)
  IN [isOk |-> isOk, name |-> Text(name), main |-> Text(Held(N("main"))), type |-> IF Text(type) \in {N("commonjs"), N("module")} THEN Text(type) ELSE N("none"),
      imports |-> Held(N("imports")), exports |-> Held(N("exports")), private |-> IF private = Absent THEN Undefined ELSE IF private.type # "value" THEN Undefined ELSE IF private.value \in {True, False} THEN private.value ELSE Undefined]
\* A field that is a string gives it, and an object or an array its JSON text.
NodePackageValue(s, node) ==
  LET made == JSONEvaluate(s, node, FALSE)
      text == JSONStringify(made.s, made.v, Undefined, Undefined)
  IN IF node = Absent THEN Ok(s, Undefined) ELSE IF node.type = "value" THEN Ok(s, IF IsString(node.value) THEN node.value ELSE Undefined) ELSE text
NodeGivePackage(s, path, fields) ==
  LET OrNone(units) == IF units = Absent THEN Undefined ELSE Str(units)
      imports == NodePackageValue(s, fields.imports)
      exports == NodePackageValue(imports.s, fields.exports)
  IN CreateArrayFromList(exports.s, <<OrNone(fields.name), OrNone(fields.main), Str(fields.type), Val(imports), Val(exports), Str(path), fields.private>>)
\* A package's fields, or Absent, or [isOk |-> FALSE] where its text isn't one.
NodePackageAt(s, path) ==
  LET found == NodeFind(s, path, TRUE)
      inode == NodeInodeAt(s, found.at)
      units == WebUtf8Decode(NodeHeld(s, found).bytes)
  IN IF found.error # "" THEN Absent ELSE IF inode.kind # "file" THEN Absent ELSE NodePackageFields(IF units # <<>> THEN (IF units[1] = 65279 THEN Tail(units) ELSE units) ELSE units)
NodeBadPackage(s, path, about) == NodeThrow(s, "Error", N("ERR_INVALID_PACKAGE_CONFIG"), N("Invalid package config ") \o path \o about \o N("."))
Node_modules_readPackageJSON(s, this, a) ==
  LET path == a[1].value
      fields == NodePackageAt(s, path)
      about == IF Arg(a, 2) = True /\ IsString(Arg(a, 3)) THEN N(" while importing \"") \o a[4].value \o N("\" from ") \o NodeUrlPath(WebParseUrl(a[3].value, Empty).url) ELSE <<>>
  IN IF fields = Absent THEN Ok(s, Undefined) ELSE IF ~fields.isOk THEN NodeBadPackage(s, path, about) ELSE NodeGivePackage(s, path, fields)
Node_modules_parsePackageJSON(s, this, a) ==
  LET fields == NodePackageFields(IF IsString(a[1]) THEN a[1].value ELSE WebUtf8Decode(WebSourceBytes(s, a[1]))) IN
  IF ~fields.isOk THEN NodeBadPackage(s, a[2].value, <<>>) ELSE NodeGivePackage(s, a[2].value, fields)
NodeUrlPath(url) == WebUtf8Decode(WebPercentDecode(WebWritePath(url)))
\* The package.json next to a path or above it, up to a node_modules directory: [path, fields], with Absent fields where none is.
NodeNearest(s, names) ==
  LET above == SubSeq(names, 1, Len(names) - 1)
      path == NodeJoin(above) \o N("/package.json")
      fields == NodePackageAt(s, path)
  IN IF Len(names) < 2 THEN [path |-> <<>>, fields |-> Absent] ELSE IF above[Len(above)] = N("node_modules") THEN [path |-> <<>>, fields |-> Absent]
     ELSE IF fields # Absent THEN [path |-> path, fields |-> fields] ELSE NodeNearest(s, above)
Node_modules_getNearestParentPackageJSON(s, this, a) ==
  LET found == NodeNearest(s, NodeNames(a[1].value)) IN
  IF found.fields = Absent THEN Ok(s, Undefined) ELSE IF ~found.fields.isOk THEN NodeBadPackage(s, found.path, <<>>) ELSE NodeGivePackage(s, found.path, found.fields)
Node_modules_getNearestParentPackageJSONType(s, this, a) ==
  LET found == NodeNearest(s, NodeNames(a[1].value)) IN
  IF found.fields = Absent THEN Ok(s, Undefined) ELSE IF ~found.fields.isOk THEN NodeBadPackage(s, found.path, <<>>) ELSE Ok(s, Str(found.fields.type))
NodeScope(s, a) ==
  LET parsed == WebParseUrl(a[1].value, Empty) IN NodeNearest(s, NodeNames(NodeUrlPath(parsed.url)) \o (IF WebWritePath(parsed.url) = <<47>> THEN <<<<>>>> ELSE <<>>))
Node_modules_getPackageScopeConfig(s, this, a) ==
  LET found == NodeScope(s, a) IN
  IF found.fields = Absent THEN Ok(s, SV("/package.json")) ELSE IF ~found.fields.isOk THEN NodeBadPackage(s, found.path, <<>>) ELSE NodeGivePackage(s, found.path, found.fields)
Node_modules_getPackageType(s, this, a) ==
  LET found == NodeScope(s, a) IN IF found.fields = Absent THEN Ok(s, Undefined) ELSE IF ~found.fields.isOk THEN NodeBadPackage(s, found.path, <<>>) ELSE Ok(s, Str(found.fields.type))
Node_modules_getCompileCacheDir(s, this, a) == Ok(s, Undefined)
Node_modules_flushCompileCache(s, this, a) == Ok(s, Undefined)
Node_modules_getCompileCacheEntry(s, this, a) == Ok(s, Undefined)

\* The contextify binding's CommonJS compiler (node_contextify.cc). A file that the program started with has its script, and any other text
\* gets one as an evaluated text does.
NodeWrapped(params, units) == N("(function (") \o params \o N(") {") \o units \o <<10>> \o N("})")
NodeModuleParams == N("exports, require, module, __filename, __dirname")
NodeKnownSource(s, path) ==
  LET found == NodeFind(s, path, TRUE) IN IF found.error # "" THEN FALSE ELSE LET inode == NodeInodeAt(s, found.at) IN inode.kind = "file" /\ inode.isHost
NodeCompileModule(s, units, path) ==
  LET real == NodePathText(NodeFind(s, path, TRUE).names)
      made == IF path # <<>> /\ NodeKnownSource(s, path) THEN NodeCompile(s, N("code:") \o real) ELSE EvalScript(s, Str(NodeWrapped(NodeModuleParams, units)))
  IN NodeRefused(made, NodeWrapped(NodeModuleParams, units), path, 0, Len(NodeWrapped(NodeModuleParams, <<>>)) - 3)
Node_contextify_compileFunctionForCJSLoader(s, this, a) ==
  LET made == NodeCompileModule(s, a[1].value, a[2].value) IN
  IF IsAbrupt(made) THEN made
  ELSE NodeRecord(made.s, <<<<SV("cachedDataRejected"), False>>, <<SV("sourceMapURL"), Undefined>>, <<SV("sourceURL"), a[2]>>, <<SV("function"), Val(made)>>, <<SV("canParseAsESM"), False>>>>)
Node_contextify_containsModuleSyntax(s, this, a) == Ok(s, Bool(IsAbrupt(NodeCompileModule(s, a[1].value, a[2].value))))
Node_contextify_startSigintWatchdog(s, this, a) == Ok(s, Undefined)
Node_contextify_stopSigintWatchdog(s, this, a) == Ok(s, False)
Node_contextify_watchdogHasPendingSigint(s, this, a) == Ok(s, False)

\* The cjs_lexer binding (node_cjs_lexer.cc). The program has the names that each of its files exports.
Node_cjs_lexer_parse(s, this, a) ==
  LET files == NodeProgram.files
      Text(file) == IF "exports" \in DOMAIN file THEN WebUtf8Decode(file.data) = a[1].value ELSE FALSE
      found == {i \in DOMAIN files : Text(files[i])}
      file == IF a[1].value = <<>> THEN [exports |-> <<>>, reexports |-> <<>>]
              ELSE IF found = {} THEN Assert(FALSE, "tla-ts can't read the exports of a CommonJS module that the program writes") ELSE files[CHOOSE i \in found : TRUE]
      names == Construct(s, Intrinsic(s, "Set"), <<>>, Intrinsic(s, "Set"))
      filled == SetSlots(names.s, Val(names), [setData |-> [i \in DOMAIN file.exports |-> Str(file.exports[i])]])
      again == CreateArrayFromList(filled, [i \in DOMAIN file.reexports |-> Str(file.reexports[i])])
  IN CreateArrayFromList(again.s, <<Val(names), Val(again)>>)
