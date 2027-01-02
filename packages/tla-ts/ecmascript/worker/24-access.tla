\* The storage that a page has as if it were at the top (Extending Storage Access API to non-cookie storage §2.3). Its isWhole tells that no
\* site above it parts the storage.
AccessOnly(s, this, name, r) == IF {"all", name} \cap O(s, this).slots.types = {} THEN WebThrow(s, "InvalidStateError") ELSE r
AccessWhole == [isWhole |-> TRUE]
StorageAccessHandle_get_sessionStorage(s, this) == AccessOnly(s, this, "sessionStorage", StorageOpen(s, this, FALSE))
StorageAccessHandle_get_localStorage(s, this) == AccessOnly(s, this, "localStorage", StorageOpen(s, this, TRUE))
StorageAccessHandle_get_indexedDB(s, this) == AccessOnly(s, this, "indexedDB", WebSame(s, this, "indexedDB", "IDBFactory", AccessWhole))
StorageAccessHandle_get_locks(s, this) == AccessOnly(s, this, "locks", WebSame(s, this, "locks", "LockManager", AccessWhole))
StorageAccessHandle_get_caches(s, this) == AccessOnly(s, this, "caches", WebSame(s, this, "caches", "CacheStorage", [bucket |-> 0] @@ AccessWhole))
StorageAccessHandle_getDirectory(s, this, a) == AccessOnly(s, this, "getDirectory", StorageManager_getDirectory(s, this, a))
StorageAccessHandle_estimate(s, this, a) == AccessOnly(s, this, "estimate", StorageManager_estimate(s, this, a))
StorageAccessHandle_createObjectURL(s, this, a) == AccessOnly(s, this, "createObjectURL", URL_createObjectURL(s, this, a))
StorageAccessHandle_revokeObjectURL(s, this, a) == AccessOnly(s, this, "revokeObjectURL", URL_revokeObjectURL(s, this, a))
StorageAccessHandle_BroadcastChannel(s, this, a) ==
  LET made == WebAlloc(s, "BroadcastChannel", AccessWhole)
      opened == BroadcastChannel_new(made.s, made.v, a)
  IN AccessOnly(s, this, "BroadcastChannel", Ok(SetSlots(opened.s, made.v, [partition |-> <<>>]), made.v))
StorageAccessHandle_SharedWorker(s, this, a) == LET made == WebAlloc(s, "SharedWorker", AccessWhole) IN AccessOnly(s, this, "SharedWorker", SharedWorker_new(made.s, made.v, a))
