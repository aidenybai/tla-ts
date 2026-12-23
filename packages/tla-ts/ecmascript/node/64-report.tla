\* The settings of the diagnostic report.
NodeFlag(s, name) == LET given == NodeOptionsOf(NodeState(s).execArgv, 1, <<>>) IN IF name \in DOMAIN given THEN given[name].v ELSE Absent
\* V8's own flags, which may have underscores and which Node's options leave out.
NodeHasEngineFlag(s, name) == \E i \in DOMAIN NodeState(s).execArgv : [j \in DOMAIN NodeState(s).execArgv[i] |-> LET c == NodeState(s).execArgv[i][j] IN IF c = 95 THEN 45 ELSE c] = name
NodeReportingget(s, key, name, fallback) == LET held == NodeState(s).report IN Ok(s, IF key \in DOMAIN held THEN held[key] ELSE LET flag == NodeFlag(s, name) IN IF flag = Absent THEN fallback ELSE flag)
NodeReportingset(s, key, v) == Ok(SetNode(s, [report |-> (key :> v) @@ NodeState(s).report]), Undefined)
Node_report_getCompact(s, this, a) == NodeReportingget(s, "compact", N("--report-compact"), False)
Node_report_setCompact(s, this, a) == NodeReportingset(s, "compact", ToBoolean(Arg(a, 1)))
Node_report_getExcludeNetwork(s, this, a) == NodeReportingget(s, "excludeNetwork", N("--report-exclude-network"), False)
Node_report_setExcludeNetwork(s, this, a) == NodeReportingset(s, "excludeNetwork", a[1])
Node_report_getExcludeEnv(s, this, a) == NodeReportingget(s, "excludeEnv", N("--report-exclude-env"), False)
Node_report_setExcludeEnv(s, this, a) == NodeReportingset(s, "excludeEnv", a[1])
Node_report_getDirectory(s, this, a) == NodeReportingget(s, "directory", N("--report-directory"), EmptyStr)
Node_report_setDirectory(s, this, a) == NodeReportingset(s, "directory", a[1])
Node_report_getFilename(s, this, a) == NodeReportingget(s, "filename", N("--report-filename"), EmptyStr)
Node_report_setFilename(s, this, a) == NodeReportingset(s, "filename", a[1])
Node_report_getSignal(s, this, a) == NodeReportingget(s, "signal", N("--report-signal"), SV("SIGUSR2"))
Node_report_setSignal(s, this, a) == NodeReportingset(s, "signal", a[1])
Node_report_shouldReportOnFatalError(s, this, a) == NodeReportingget(s, "onFatalError", N("--report-on-fatalerror"), False)
Node_report_setReportOnFatalError(s, this, a) == NodeReportingset(s, "onFatalError", a[1])
Node_report_shouldReportOnSignal(s, this, a) == NodeReportingget(s, "onSignal", N("--report-on-signal"), False)
Node_report_setReportOnSignal(s, this, a) == NodeReportingset(s, "onSignal", a[1])
Node_report_shouldReportOnUncaughtException(s, this, a) == NodeReportingget(s, "onException", N("--report-uncaught-exception"), False)
Node_report_setReportOnUncaughtException(s, this, a) == NodeReportingset(s, "onException", a[1])
