type UserOrigin = "viewport" | "pointer" | Element;

interface UserInput {
  kind: "move" | "down" | "up" | "wheel" | "keydown" | "keyup" | "focus";
  key?: string;
  x?: number;
  y?: number;
  source?: string;
  pointerType?: string;
  button?: number;
  deltaX?: number;
  deltaY?: number;
  element?: Element;
  view?: Window;
}

interface UserAction extends Omit<UserInput, "kind"> {
  type: "pause" | "keyDown" | "keyUp" | "pointerDown" | "pointerUp" | "pointerMove" | "scroll";
  value?: string;
  duration?: number;
  origin?: UserOrigin;
}

interface UserSource {
  type: "none" | "key" | "pointer" | "wheel";
  id: string;
  parameters?: { pointerType?: string };
  actions: UserAction[];
}

interface UserPoint {
  x: number;
  y: number;
}

interface Window {
  tlaUser: (input: UserInput) => Promise<void>;
}

interface TestDriverInternal {
  in_automation: boolean;
  click: (element: Element, point: UserPoint) => Promise<void>;
  send_keys: (element: Element, keys: string) => Promise<void>;
  action_sequence: (sources: UserSource[], context: Window | null) => Promise<void>;
}

declare const test_driver_internal: TestDriverInternal;

{
  const SHIFT = "\uE008";
  const NULL_KEY = "\uE000";
  const MODIFIERS = /[\uE008-\uE00A\uE03D\uE050-\uE053]/;
  const SHIFTED = /[~|{}<)!@#$%^&*(+A-Z_>":?]/;
  const points = new Map<string, UserPoint>();

  const getWindow = (element: Element) => element.ownerDocument.defaultView ?? window;

  const FRAME = 17;

  const wait = (duration: number) => new Promise((resolve) => setTimeout(resolve, duration));

  const getCenter = (element: Element): UserPoint => {
    const rect = element.getClientRects()[0] ?? element.getBoundingClientRect();
    const view = getWindow(element);
    const left = Math.max(0, Math.min(rect.left, rect.right));
    const right = Math.min(view.innerWidth, Math.max(rect.left, rect.right));
    const top = Math.max(0, Math.min(rect.top, rect.bottom));
    const bottom = Math.min(view.innerHeight, Math.max(rect.top, rect.bottom));
    return { x: Math.floor((left + right) / 2), y: Math.floor((top + bottom) / 2) };
  };

  const pressKeys = async (view: Window, keys: string) => {
    const held: string[] = [];
    let isShifted = false;
    const press = (kind: "keydown" | "keyup", key: string) => window.tlaUser({ view, kind, key });
    const setShifted = async (next: boolean) => {
      if (next !== isShifted) await press(next ? "keydown" : "keyup", SHIFT);
      isShifted = next;
    };
    for (const key of keys) {
      if (key === NULL_KEY) {
        await setShifted(false);
        for (const modifier of held.splice(0)) await press("keyup", modifier);
      } else if (MODIFIERS.test(key)) {
        held.push(key);
        await press("keydown", key);
      } else {
        await setShifted(SHIFTED.test(key));
        await press("keydown", key);
        await press("keyup", key);
      }
    }
    await setShifted(false);
    for (const modifier of held) await press("keyup", modifier);
  };

  const act = async (context: Window, source: UserSource, action: UserAction) => {
    const target = typeof action.origin === "object" ? action.origin : undefined;
    const last = points.get(source.id) ?? { x: 0, y: 0 };
    const start =
      target === undefined
        ? action.origin === "pointer"
          ? last
          : { x: 0, y: 0 }
        : getCenter(target);
    const point = { x: start.x + (action.x ?? 0), y: start.y + (action.y ?? 0) };
    const view = target === undefined ? context : getWindow(target);
    const input = {
      ...action,
      view,
      source: source.id,
      pointerType: source.parameters?.pointerType ?? "mouse",
    };
    if (action.type === "keyDown")
      await window.tlaUser({ view, kind: "keydown", key: action.value });
    if (action.type === "keyUp") await window.tlaUser({ view, kind: "keyup", key: action.value });
    if (action.type === "pointerDown") await window.tlaUser({ ...input, kind: "down" });
    if (action.type === "pointerUp") await window.tlaUser({ ...input, kind: "up" });
    if (action.type === "scroll") await window.tlaUser({ ...input, ...point, kind: "wheel" });
    if (action.type === "pointerMove") {
      const count = Math.max(1, Math.floor((action.duration ?? 0) / FRAME));
      points.set(source.id, point);
      for (let step = 1; step <= count; step++) {
        const x = last.x + ((point.x - last.x) * step) / count;
        const y = last.y + ((point.y - last.y) * step) / count;
        await window.tlaUser({ ...input, x, y, kind: "move" });
        if (count > 1) await wait(FRAME);
      }
    }
  };

  test_driver_internal.in_automation = true;

  test_driver_internal.click = async (element, point) => {
    const view = getWindow(element);
    await window.tlaUser({ view, kind: "move", ...point });
    await window.tlaUser({ view, kind: "down" });
    await window.tlaUser({ view, kind: "up" });
    await wait(FRAME);
  };

  test_driver_internal.send_keys = async (element, keys) => {
    const view = getWindow(element);
    await window.tlaUser({ kind: "focus", element });
    await pressKeys(view, keys);
    await wait(FRAME);
  };

  test_driver_internal.action_sequence = async (sources, context) => {
    const view = context ?? window;
    const count = Math.max(0, ...sources.map((source) => source.actions.length));
    for (let tick = 0; tick < count; tick++) {
      const steps = sources.flatMap((source) =>
        source.actions[tick] === undefined ? [] : [{ source, action: source.actions[tick] }],
      );
      for (const step of steps) await act(view, step.source, step.action);
      const pauses = steps.filter((step) => step.action.type !== "pointerMove");
      await wait(Math.max(FRAME, ...pauses.map((step) => step.action.duration ?? 0)));
    }
  };
}
