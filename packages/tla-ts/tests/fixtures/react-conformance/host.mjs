import { createContext, version } from "react";
import createReconciler from "react-reconciler";
import {
  ConcurrentRoot,
  DefaultEventPriority,
  NoEventPriority,
} from "react-reconciler/constants.js";
import { unstable_flushAllWithoutAsserting } from "scheduler";

const throwError = (error) => {
  throw error;
};

const removeChild = (parent, child) => {
  parent.children.splice(parent.children.indexOf(child), 1);
};

const insertBefore = (parent, child, before) => {
  if (parent.children.includes(child)) removeChild(parent, child);
  parent.children.splice(parent.children.indexOf(before), 0, child);
};

export const waitForImmediate = () => new Promise((resolve) => setImmediate(resolve));

export const createHost = (record) => {
  const container = { children: [] };
  const microtasks = [];
  let updatePriority = NoEventPriority;
  let isMutated = false;
  let observeCommit = () => {};

  const recordMutation = () => {
    if (isMutated) return;
    isMutated = true;
    record("commit-phase", { phase: "mutation" });
  };
  const appendChild = (parent, child) => {
    if (parent.children.includes(child)) removeChild(parent, child);
    parent.children.push(child);
    recordMutation();
  };
  const setHidden = (instance, isHidden) => {
    instance.hidden = isHidden;
    recordMutation();
  };
  const setUpdatePriority = (priority) => {
    updatePriority = priority;
  };

  const reconciler = createReconciler({
    rendererPackageName: "react-conformance",
    rendererVersion: version,
    extraDevToolsConfig: null,
    isPrimaryRenderer: true,
    supportsMutation: true,
    supportsPersistence: false,
    supportsHydration: false,
    supportsMicrotasks: true,
    scheduleMicrotask: (run) => microtasks.push(run),
    scheduleTimeout: () => ({}),
    cancelTimeout: () => {},
    noTimeout: -1,
    getRootHostContext: () => ({}),
    getChildHostContext: (context) => context,
    getPublicInstance: (instance) => instance,
    getInstanceFromNode: () => null,
    shouldSetTextContent: () => false,
    createInstance: (type, props) => ({ type, props, children: [] }),
    createTextInstance: (text) => ({ text }),
    finalizeInitialChildren: () => false,
    detachDeletedInstance: () => {},
    preparePortalMount: () => {},
    resetFormInstance: () => {},
    beforeActiveInstanceBlur: () => {},
    afterActiveInstanceBlur: () => {},
    prepareForCommit: () => {
      observeCommit("begin");
      record("commit-start");
      record("commit-phase", { phase: "prepare" });
      isMutated = false;
      return null;
    },
    resetAfterCommit: () => {
      observeCommit("publish");
      record("commit-phase", { phase: "reset" });
      record("commit-end", { childCount: container.children.length });
      const child = container.children[0];
      if (child?.type === "queue-value") record("queue-publication", { value: child.props.value });
    },
    appendInitialChild: appendChild,
    appendChild,
    appendChildToContainer: appendChild,
    insertBefore,
    insertInContainerBefore: insertBefore,
    removeChild,
    removeChildFromContainer: removeChild,
    clearContainer: (target) => {
      target.children = [];
    },
    commitUpdate: (instance, _type, _oldProps, props) => {
      instance.props = props;
      recordMutation();
    },
    commitTextUpdate: (instance, _oldText, text) => {
      instance.text = text;
    },
    hideInstance: (instance) => setHidden(instance, true),
    hideTextInstance: (instance) => setHidden(instance, true),
    unhideInstance: (instance) => setHidden(instance, false),
    unhideTextInstance: (instance) => setHidden(instance, false),
    getCurrentUpdatePriority: () => updatePriority,
    setCurrentUpdatePriority: setUpdatePriority,
    resolveUpdatePriority: () => updatePriority || DefaultEventPriority,
    resolveEventType: () => null,
    resolveEventTimeStamp: () => -1.1,
    trackSchedulerEvent: () => {},
    shouldAttemptEagerTransition: () => false,
    requestPostPaintCallback: () => {},
    NotPendingTransition: null,
    HostTransitionContext: createContext(null),
    maySuspendCommit: () => false,
    maySuspendCommitOnUpdate: () => false,
    maySuspendCommitInSyncRender: () => false,
    preloadInstance: () => true,
    startSuspendingCommit: () => {},
    suspendInstance: () => {},
    suspendOnActiveViewTransition: () => {},
    waitForCommitToBeReady: () => null,
    getSuspendedCommitReason: () => null,
  });

  const flushSync = (run) => reconciler.flushSyncFromReconciler(run);
  const flushMicrotasks = () => {
    while (microtasks.length > 0) microtasks.shift()();
  };
  const onCommit = (observe) => {
    observeCommit = observe;
  };

  return {
    container,
    record,
    onCommit,
    onPublish: (observe) =>
      onCommit((phase) => {
        if (phase === "publish") observe();
      }),
    createRoot: (options = {}) => {
      const fiberRoot = reconciler.createContainer(
        options.container ?? container,
        ConcurrentRoot,
        null,
        false,
        null,
        "",
        options.onUncaughtError ?? throwError,
        options.onCaughtError ?? throwError,
        options.onRecoverableError ?? throwError,
        () => {},
        null,
      );
      const render = (element) => {
        reconciler.updateContainer(element, fiberRoot, null, null);
      };
      return { fiberRoot, render, renderSync: (element) => flushSync(() => render(element)) };
    },
    flushSync,
    flushMicrotasks,
    flushAll: () => {
      flushMicrotasks();
      unstable_flushAllWithoutAsserting();
      flushMicrotasks();
    },
    runWithPriority: (priority, run) => {
      const previousPriority = updatePriority;
      setUpdatePriority(priority);
      run();
      setUpdatePriority(previousPriority);
    },
  };
};
