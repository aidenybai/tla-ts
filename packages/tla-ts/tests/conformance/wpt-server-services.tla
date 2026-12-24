\* The handlers of service-workers/**/*.py.
ServerServices(request, store, q) ==
  LET path == WebWritePath(request.url)
      Is(end) == path = N("/service-workers/") \o end
      Given(name) == ServerFirst(q, name, <<>>)
      override == ServerCookie(request, N("vary-value-override"))
      vary == IF override = Absent THEN Given(N("vary")) ELSE override
  IN CASE Is(N("cache-storage/resources/fetch-status.py")) -> ServerReply(store, ServerNumber(Given(N("status"))), <<>>, <<>>)
       [] Is(N("cache-storage/resources/vary.py")) ->
            IF ServerFirst(q, N("clear-vary-value-override-cookie"), Absent) # Absent THEN ServerReply(store, 200, ServerSetCookie(N("vary-value-override"), Absent), N("vary cookie cleared"))
            ELSE IF Given(N("set-vary-value-override-cookie")) # <<>> THEN ServerReply(store, 200, ServerSetCookie(N("vary-value-override"), Given(N("set-vary-value-override-cookie"))), N("vary cookie set"))
            ELSE ServerReply(store, 200, ServerIf(vary # <<>>, N("vary"), vary), N("vary response"))
       [] OTHER -> [response |-> Absent, store |-> store]
