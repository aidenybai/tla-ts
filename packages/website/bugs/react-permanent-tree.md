# getPublicRootInstance leaked internal direct updates in React

In React's resumable renders branch, `getPublicRootInstance` returned the internal `DirectUpdates` array from `stateNode` before the tree settled.

## The bug

React's permanent tree branch (`react/react#38863`, commit `86412bb`) skips allocating work fibers for host elements when only their props or text change. `ReactFiberDirectUpdates` stores those updates as an internal `[fiber, nextProps]` array on `workInProgress.stateNode` for `FunctionComponent`, `ForwardRef`, and `SimpleMemoComponent` fibers.

During commit, `root.current` points at the unsettled work root while layout effects and root callbacks run, before `settlePermanentTree` clears `stateNode`. Under `PartialChildrenMode`, `containerFiber.child` also skips unchanged leading siblings. Calling `getPublicRootInstance` or reading `ReactTestInstance.prototype.instance` in that window returns the wrong root child or leaks the internal `DirectUpdates` array instead of `null`.

## The model

The model bundles React's `ReactFiberDirectUpdates.js` and `getPublicRootInstance` from `sebmck/resumable-renders` at `86412bb`. `commitDirectUpdate` updates a host leaf under a `FunctionComponent`, `ForwardRef`, or `SimpleMemoComponent` root, with `PartialChildrenMode` off or on. `publicRootInstanceNeverLeaksDirectUpdates` checks that `getPublicRootInstance` returns `null` for a single function root and the unchanged first host sibling for a partial root. The listing leaves out the bundle.

```ts
import * as ReactDirect from "./module.js";

type RootTag = "FunctionComponent" | "ForwardRef" | "SimpleMemoComponent";

let tested = false;
let tag = "";
let actual = "";
let expected = "";

export function commitDirectUpdate(kind: RootTag, partialRoot: boolean): void {
  if (tested) return;
  const fiberTag =
    kind === "FunctionComponent"
      ? ReactDirect.FunctionComponent
      : kind === "ForwardRef"
        ? ReactDirect.ForwardRef
        : ReactDirect.SimpleMemoComponent;
  const permanentLeaf = {
    tag: ReactDirect.HostComponent,
    type: "span",
    elementType: "span",
    key: null,
    mode: ReactDirect.NoMode,
    ref: null,
    child: null,
    sibling: null,
    memoizedProps: { children: "0" },
    memoizedState: null,
    stateNode: "<span>",
  };
  const workChild = {
    tag: fiberTag,
    mode: ReactDirect.NoMode,
    flags: 0,
    child: permanentLeaf,
    sibling: null,
    stateNode: null,
    updateQueue: null,
  };
  ReactDirect.updateDirectly(workChild, permanentLeaf, { children: "1" });
  const container = {
    current: {
      tag: ReactDirect.HostRoot,
      mode: partialRoot ? ReactDirect.PartialChildrenMode : ReactDirect.NoMode,
      child: workChild,
      alternate: partialRoot
        ? {
            tag: ReactDirect.HostRoot,
            child: { tag: ReactDirect.HostComponent, stateNode: "<div>" },
          }
        : null,
    },
  };
  const result = ReactDirect.getPublicRootInstance(container);
  tag = kind;
  actual = Array.isArray(result) ? "DirectUpdates[]" : String(result);
  expected = partialRoot ? "<div>" : "null";
  tested = true;
}

export function publicRootInstanceNeverLeaksDirectUpdates(): boolean {
  return !tested || actual === expected;
}
```

## What TLA-ts found

`npx tla -continue` on `sebmck/resumable-renders` at `86412bb` (trimmed):

```text
Error: Invariant publicRootInstanceNeverLeaksDirectUpdates is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ tag = ""
/\ actual = ""
/\ expected = ""

State 2: <commitDirectUpdate("SimpleMemoComponent",FALSE)>
/\ tested = TRUE
/\ tag = "SimpleMemoComponent"
/\ actual = "DirectUpdates[]"
/\ expected = "null"
```

All six reachable combinations of component tag and `PartialChildrenMode` fail before the fix, returning the raw `[fiber, nextProps]` array instead of `null` or `"<div>"`. After the fix, the same model checks all 7 distinct states and finds no violation.

## The fix

The proposed fix reads the first child through `getCurrentFirstChild` and returns `null` for `FunctionComponent`, `ForwardRef`, and `SimpleMemoComponent` in `getPublicRootInstance` and `ReactTestInstance.prototype.instance`. `commitRootCallbacks` uses `getCurrentFirstChild` as well. The full patch set is proposed in [aidenybai/react#1](https://github.com/aidenybai/react/pull/1) atop `sebmck/resumable-renders` (`86412bb`, 2026-12-20).

```diff
--- a/packages/react-reconciler/src/ReactFiberReconciler.js
+++ b/packages/react-reconciler/src/ReactFiberReconciler.js
@@ -33,10 +33,14 @@ import {
   HostComponent,
   HostSingleton,
   ClassComponent,
+  FunctionComponent,
+  ForwardRef,
+  SimpleMemoComponent,
   HostRoot,
   SuspenseComponent,
   ActivityComponent,
 } from './ReactWorkTags';
+import {getCurrentFirstChild} from './ReactFiberPermanentFiber';
 import getComponentNameFromFiber from 'react-reconciler/src/getComponentNameFromFiber';
 import isArray from 'shared/isArray';
 import {enableSchedulingProfiler} from 'shared/ReactFeatureFlags';
@@ -462,15 +466,21 @@ export function getPublicRootInstance(
   container: OpaqueRoot,
 ): component(...props: any) | PublicInstance | null {
   const containerFiber = container.current;
-  if (!containerFiber.child) {
+  const child = getCurrentFirstChild(containerFiber);
+  if (!child) {
     return null;
   }
-  switch (containerFiber.child.tag) {
+  switch (child.tag) {
     case HostSingleton:
     case HostComponent:
-      return getPublicInstance(containerFiber.child.stateNode);
+      return getPublicInstance(child.stateNode);
+    case FunctionComponent:
+    case ForwardRef:
+    case SimpleMemoComponent:
+      // Direct updates temporarily store a list on stateNode until settled.
+      return null;
     default:
-      return containerFiber.child.stateNode;
+      return child.stateNode;
   }
 }
--- a/packages/react-reconciler/src/ReactFiberCommitEffects.js
+++ b/packages/react-reconciler/src/ReactFiberCommitEffects.js
@@ -30,7 +30,10 @@ import {
   enableViewTransition,
 } from 'shared/ReactFeatureFlags';

-import {getPermanentFiber} from './ReactFiberPermanentFiber';
+import {
+  getCurrentFirstChild,
+  getPermanentFiber,
+} from './ReactFiberPermanentFiber';
 import {
   ClassComponent,
   Fragment,
@@ -598,14 +601,15 @@ export function commitRootCallbacks(finishedWork: Fiber) {
     finishedWork.updateQueue as any;
   if (updateQueue !== null) {
     let instance = null;
-    if (finishedWork.child !== null) {
-      switch (finishedWork.child.tag) {
+    const child = getCurrentFirstChild(finishedWork);
+    if (child !== null) {
+      switch (child.tag) {
         case HostSingleton:
         case HostComponent:
-          instance = getPublicInstance(finishedWork.child.stateNode);
+          instance = getPublicInstance(child.stateNode);
           break;
         case ClassComponent:
-          instance = finishedWork.child.stateNode;
+          instance = child.stateNode;
           break;
       }
     }
--- a/packages/react-test-renderer/src/ReactTestRenderer.js
+++ b/packages/react-test-renderer/src/ReactTestRenderer.js
@@ -330,6 +330,13 @@ class ReactTestInstance {
       tag === HostSingleton
     ) {
       return getPublicInstance(this._fiber.stateNode);
+    } else if (
+      tag === FunctionComponent ||
+      tag === ForwardRef ||
+      tag === SimpleMemoComponent
+    ) {
+      // Direct updates temporarily store a list on stateNode until settled.
+      return null;
     } else {
       return this._fiber.stateNode;
     }
```
