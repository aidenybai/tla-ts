import {
  createElement,
  StrictMode,
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from "react";

const INITIAL_VALUE = 7;
const NEXT_VALUE = 8;

export const createDriver = (host) => {
  const root = host.createRoot();
  const listeners = new Set();
  let stepName;
  let storeValue = INITIAL_VALUE;
  let setValue;

  const report = (op, payload) =>
    host.record("strict-mode", { step: stepName, op, payload: JSON.stringify(payload) });
  const getView = () => host.container.children[0]?.props.value ?? 0;
  host.onPublish(() => report("publish", getView()));

  const useCounter = () => {
    const [value, setState] = useState(INITIAL_VALUE);
    setValue = setState;
    report("render", value);
    return value;
  };
  const createSetup = (kind, value) => () => {
    report("setup", [kind, value]);
    return () => report("cleanup", [kind, value]);
  };
  const createView = (value, tick) => createElement("child", { value, tick });

  const Both = (props) => {
    const value = useCounter();
    useLayoutEffect(createSetup("layout", value), [value]);
    useEffect(createSetup("passive", value), [value]);
    return createView(value, props.tick);
  };
  const Layout = (props) => {
    const value = useCounter();
    useLayoutEffect(createSetup("layout", value), [value]);
    return createView(value, props.tick);
  };
  const Passive = (props) => {
    const value = useCounter();
    useEffect(createSetup("passive", value), [value]);
    return createView(value, props.tick);
  };

  const getStoreValue = () => storeValue;
  const subscribe = (listener) => {
    report("setup", "sub");
    listeners.add(listener);
    return () => {
      report("cleanup", "sub");
      listeners.delete(listener);
    };
  };
  const useWriter = () => {
    useEffect(() => {
      report("setup", "writer");
      return () => {
        report("cleanup", "writer");
        storeValue = NEXT_VALUE;
        report("write", [storeValue, listeners.size]);
        for (const listener of listeners) listener();
      };
    }, []);
  };
  const EffectReader = () => {
    const [value, setState] = useState(getStoreValue);
    useEffect(() => subscribe(() => setState(getStoreValue())), []);
    useWriter();
    report("render", value);
    return createView(value, 0);
  };
  const StoreReader = () => {
    const value = useSyncExternalStore(subscribe, getStoreValue);
    useWriter();
    report("render", value);
    return createView(value, 0);
  };

  const getComponent = (step) => {
    if (step.reader === "store") return StoreReader;
    if (step.reader === "effect") return EffectReader;
    if (step.hasLayout) return step.hasPassive ? Both : Layout;
    return Passive;
  };
  const createTree = (step) => {
    if (step.op === "unmount") return null;
    const child = createElement(getComponent(step), { tick: Number(step.op === "same-deps") });
    return step.isStrict ? createElement(StrictMode, null, child) : child;
  };

  return (step) => {
    stepName = step.op;
    report("begin", getView());
    if (step.op === "update") host.flushSync(() => setValue(NEXT_VALUE));
    else root.renderSync(createTree(step));
    host.flushAll();
    report("end", getView());
  };
};
