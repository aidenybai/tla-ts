# MQTT.js 5.18.0 indexes protocol, topic-alias, and resubscription maps with plain objects

`mqtt@5.18.0`, the latest npm release published 2026-12-15, stores protocol handlers, outgoing topic aliases, and resubscription topics in plain `{}` objects. Keys such as `constructor`, `__proto__`, and `resubscribe` therefore collide with `Object.prototype` members and internal properties. In particular, `mqtt.connect('constructor://localhost:1883')` selects the inherited `Object` function as a stream builder and throws `TypeError: this.stream.pipe is not a function` instead of rejecting the unknown protocol.

## The bug

In the installed `mqtt@5.18.0` build, `build/lib/connect/index.js:19,32` creates the protocol tables as plain objects. The dispatch at `:143` checks `if (!protocols[opts.protocol])`, and `:187` calls `protocols[opts.protocol](client, opts)`. For a URL scheme of `constructor`, the lookup returns `Object` from `Object.prototype`, so the unknown-protocol fallback is skipped and `Object` is called as a stream builder:

```js
function loadNodeProtocols() {
    if (!nodeProtocols) {
        nodeProtocols = {};
        ...
    }
    return nodeProtocols;
}
...
if (!protocols[opts.protocol]) {
    ...
}
...
return protocols[opts.protocol](client, opts);
```

`build/lib/topic-alias-send.js:14,29,38` uses the same pattern for outgoing MQTT 5 topic aliases. `getAliasByTopic('constructor')` returns the inherited `Object` function instead of `undefined`, and `put('__proto__', 1)` invokes the `__proto__` setter rather than storing an own alias. `build/lib/client.js:274` also initializes `_resubscribeTopics = {}`; `subscribe` reads and deletes a `resubscribe` property from a subscription map, while `_resubscribe` at `:1516` sets `this._resubscribeTopics.resubscribe = true`, so topics named `resubscribe` or `__proto__` collide with that internal flag and with prototype semantics.

A fresh exact `mqtt@5.18.0` install demonstrated the alias lookup, the failed `__proto__` storage, and the synchronous protocol-scheme crash:

```console
$ MQTT_NODE_MODULES=…/node_modules node audit/repro/mqtt-reserved-name-map-bugs.mjs
mqtt=5.18.0
alias_for_unregistered_constructor=function Object
alias_for___proto___after_put=[object Object]
topic_to_alias_prototype=Object.prototype
constructor_scheme_error=TypeError: this.stream.pipe is not a function
```

Upstream fix commit `5d5f172853` (`mqttjs/MQTT.js#2058`) is one commit ahead of `v5.18.0` and switches these maps to `Object.create(null)`; it is absent from the published npm package. The upstream change also validates malformed subscription-map QoS values and adds a private `_subscribe` flag instead of storing `resubscribe` in the topic map. OSV returned `{}` for `mqtt@5.18.0`, and no public advisory was found at test time.

CVSS 3.1 is **4.8** (`AV:N/AC:H/PR:N/UI:N/S:U/C:N/I:L/A:L`). The impact is integrity and availability, not code execution: reserved topics in MQTT 5 alias or resubscription state can be lost or corrupted, and a reserved broker-URL scheme crashes connection setup. Remote reachability depends on the application accepting an attacker-influenced broker URL/protocol or topic names, so the complexity is High and the impact is limited.

## The model

An unknown protocol scheme must not resolve through `Object.prototype`; own-property validation must run before a stream builder is called. The invariant: a connection error implies the protocol map performed an own-property check.

```ts
let schemeSupplied = false;
let schemeIsReserved = false;
let plainObjectMap = false;
let ownPropertyChecked = false;
let builderSelected = false;
let builderExecuted = false;
let connectThrew = false;

export function provideReservedScheme(): void {
  if (schemeSupplied) return;
  schemeSupplied = true;
  schemeIsReserved = true;
}

export function initializePlainProtocolMap(): void {
  if (!schemeSupplied || plainObjectMap) return;
  plainObjectMap = true;
}

export function lookupProtocolWithoutOwnCheck(): void {
  if (!plainObjectMap || builderSelected) return;
  builderSelected = true;
}

export function invokeInheritedBuilder(): void {
  if (!builderSelected || builderExecuted) return;
  builderExecuted = true;
}

export function throwMissingPipe(): void {
  if (!builderExecuted || connectThrew) return;
  connectThrew = true;
}

export function reservedSchemeRejected(): boolean {
  return !connectThrew || ownPropertyChecked;
}
```

## What TLA-ts found

```text
Error: Invariant reservedSchemeRejected is violated.

State 1: <Initial predicate>
/\ schemeSupplied = FALSE
/\ schemeIsReserved = FALSE
/\ plainObjectMap = FALSE
/\ ownPropertyChecked = FALSE
/\ builderSelected = FALSE
/\ builderExecuted = FALSE
/\ connectThrew = FALSE

State 2: <provideReservedScheme()>
/\ schemeSupplied = TRUE
/\ schemeIsReserved = TRUE
/\ plainObjectMap = FALSE
/\ ownPropertyChecked = FALSE
/\ builderSelected = FALSE
/\ builderExecuted = FALSE
/\ connectThrew = FALSE

State 3: <initializePlainProtocolMap()>
/\ schemeSupplied = TRUE
/\ schemeIsReserved = TRUE
/\ plainObjectMap = TRUE
/\ ownPropertyChecked = FALSE
/\ builderSelected = FALSE
/\ builderExecuted = FALSE
/\ connectThrew = FALSE

State 4: <lookupProtocolWithoutOwnCheck()>
/\ schemeSupplied = TRUE
/\ schemeIsReserved = TRUE
/\ plainObjectMap = TRUE
/\ ownPropertyChecked = FALSE
/\ builderSelected = TRUE
/\ builderExecuted = FALSE
/\ connectThrew = FALSE

State 5: <invokeInheritedBuilder()>
/\ schemeSupplied = TRUE
/\ schemeIsReserved = TRUE
/\ plainObjectMap = TRUE
/\ ownPropertyChecked = FALSE
/\ builderSelected = TRUE
/\ builderExecuted = TRUE
/\ connectThrew = FALSE

State 6: <throwMissingPipe()>
/\ schemeSupplied = TRUE
/\ schemeIsReserved = TRUE
/\ plainObjectMap = TRUE
/\ ownPropertyChecked = FALSE
/\ builderSelected = TRUE
/\ builderExecuted = TRUE
/\ connectThrew = TRUE
```

## The fix

Use null-prototype maps for protocol tables, outgoing topic-alias keys, and resubscription topics, and move the internal resubscribe flag out of the subscription map:

```diff
--- a/src/lib/connect/index.ts
+++ b/src/lib/connect/index.ts
@@ -22,5 +22,6 @@
 function loadNodeProtocols(): Record<string, StreamBuilder> {
 	if (!nodeProtocols) {
-		nodeProtocols = {}
+		// null prototype: a `constructor://` URL must hit the unknown-protocol fallback
+		nodeProtocols = Object.create(null)
 		nodeProtocols.ws = require('./ws').streamBuilder
 		nodeProtocols.wss = require('./ws').streamBuilder
@@ -37,5 +38,5 @@
 function loadBrowserProtocols(): Record<string, StreamBuilder> {
 	if (!browserProtocols) {
-		browserProtocols = {}
+		browserProtocols = Object.create(null)
 		browserProtocols.ws = require('./ws').browserStreamBuilder
 		browserProtocols.wss = require('./ws').browserStreamBuilder
--- a/src/lib/topic-alias-send.ts
+++ b/src/lib/topic-alias-send.ts
@@ -23,7 +23,8 @@
 	constructor(max: number) {
 		if (max > 0) {
 			this.aliasToTopic = new LRUCache<number, string>({ max })
-			this.topicToAlias = {}
+			// null prototype: topics like `constructor` must not resolve to an alias
+			this.topicToAlias = Object.create(null)
 			this.numberAllocator = new NumberAllocator(1, max)
 			this.max = max
 			this.length = 0
@@ -78,7 +79,7 @@
 	 */
 	clear() {
 		this.aliasToTopic.clear()
-		this.topicToAlias = {}
+		this.topicToAlias = Object.create(null)
 		this.numberAllocator.clear()
 		this.length = 0
 	}
--- a/src/lib/client.ts
+++ b/src/lib/client.ts
@@ -543,7 +543,5 @@
 	 * object which has topic names as object keys and as value the options, like {'test1': {qos: 0}, 'test2': {qos: 2}}.
 	 */
 	[topic: string]: IClientSubscribeOptions
-} & {
-	resubscribe?: boolean
 }
 export interface IClientUnsubscribeProperties {
@@ -855,6 +853,7 @@
 		this.queueQoSZero =
 			options.queueQoSZero === undefined ? true : options.queueQoSZero
-		// map of subscribed topics to support reconnection
-		this._resubscribeTopics = {}
+		// map of subscribed topics to support reconnection. Null prototype so
+		// topics like `__proto__` and `constructor` are plain keys
+		this._resubscribeTopics = Object.create(null)
 		// map of a subscribe messageId and a topic
 		this.messageIdToTopic = {}
@@ -1658,5 +1657,21 @@
 			| ClientSubscribeCallback,
 		callback?: ClientSubscribeCallback,
 	): MqttClient {
+		return this._subscribe(topicObject, false, opts, callback)
+	}
+
+	/**
+	 * Implementation of {@link subscribe}. `resubscribe` is internal: when true
+	 * the already-subscribed check is bypassed so reconnects re-send every topic.
+	 */
+	private _subscribe(
+		topicObject: string | string[] | ISubscriptionMap,
+		resubscribe: boolean,
+		opts?:
+			| IClientSubscribeOptions
+			| IClientSubscribeProperties
+			| ClientSubscribeCallback,
+		callback?: ClientSubscribeCallback,
+	): MqttClient {
 		const version = this.options.protocolVersion
 		if (typeof opts === 'function') {
@@ -1667,6 +1682,3 @@
 		callback = callback || this.noop
-		// force re-subscribe on reconnect. This is only true
-		// when provided `topicObject` is `this._resubscribeTopics`
-		let resubscribe = false
 		let topicsList = []
 		if (typeof topicObject === 'string') {
@@ -1677,7 +1689,5 @@
 		} else if (Array.isArray(topicObject)) {
 			topicsList = topicObject
 		} else if (typeof topicObject === 'object') {
-			resubscribe = topicObject.resubscribe
-			delete topicObject.resubscribe
 			topicsList = Object.keys(topicObject)
 		}
@@ -1775,5 +1785,19 @@
 			return this
 		}
+		// a subscription map carries its options per topic, so a missing or
+		// malformed entry only surfaces here - without this the packet layer
+		// gets `qos: undefined` and destroys the connection
+		const invalidQos = subs.find(
+			(sub) => sub.qos !== 0 && sub.qos !== 1 && sub.qos !== 2,
+		)
+		if (invalidQos) {
+			setImmediate(
+				callback,
+				new Error(`Invalid qos for topic ${invalidQos.topic}`),
+			)
+			return this
+		}
+
 		const subscribeChunkedSubs = (
 			chunkedSubs: ISubscriptionRequest[],
 			messageId: number,
@@ -3041,23 +3065,22 @@
 						topicI < _resubscribeTopicsKeys.length;
 						topicI++
 					) {
-						const resubscribeTopic: ISubscriptionMap = {}
+						const resubscribeTopic: ISubscriptionMap =
+							Object.create(null)
 						resubscribeTopic[_resubscribeTopicsKeys[topicI]] =
 							this._resubscribeTopics[
 								_resubscribeTopicsKeys[topicI]
 							]
-						resubscribeTopic.resubscribe = true
-						this.subscribe(resubscribeTopic, {
+						this._subscribe(resubscribeTopic, true, {
 							properties:
 								resubscribeTopic[_resubscribeTopicsKeys[topicI]]
 									.properties,
 						})
 					}
 				} else {
-					this._resubscribeTopics.resubscribe = true
-					this.subscribe(this._resubscribeTopics)
+					this._subscribe(this._resubscribeTopics, true)
 				}
 			} else {
-				this._resubscribeTopics = {}
+				this._resubscribeTopics = Object.create(null)
 			}
 		}
```
