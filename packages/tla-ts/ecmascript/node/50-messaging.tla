\* The messaging and diagnostics_channel bindings (node_messaging.cc, node_diagnostics_channel.cc).
NodeExport(s, name) == LET r == Get(s, NodeState(s).exports, Str(name)) IN [s |-> r.s, v |-> Val(r)]
NodeValue_messaging_DOMException(s) == NodeExport(s, N("DOMException"))
Node_messaging_exposeLazyDOMExceptionProperty(s, this, a) ==
  LET class == NodeExport(s, N("DOMException")) IN Ok(SetO(class.s, a[1], PutProp(O(class.s, a[1]), SV("DOMException"), DataDesc(class.v, TRUE, FALSE, TRUE))), Undefined)
Node_diagnostics_channel_linkNativeChannel(s, this, a) == NodeKeep(s, "linkChannel", a[1])
Node_diagnostics_channel_notifyChannelActive(s, this, a) == Ok(s, Undefined)
Node_diagnostics_channel_notifyChannelInactive(s, this, a) == Ok(s, Undefined)
