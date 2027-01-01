type UserOrigin = "viewport" | "pointer" | Element;

interface UserInput {
  kind: "move" | "down" | "up" | "wheel" | "keydown" | "keyup" | "focus" | "host";
  key?: string;
  name?: string;
  state?: string;
  data?: unknown;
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

interface DisplayFeature {
  orientation: string;
  offset: number;
  maskLength: number;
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
  tlaUser: (input: UserInput) => Promise<unknown>;
}

interface PermissionGiven {
  descriptor: { name: string };
  state: string;
}

interface PlaceGiven {
  coordinates?: object | null;
  error?: { type: string };
}

interface TurnGiven {
  screenOrientation?: { natural: string; type: string } | null;
}

interface PickerGiven {
  fileDialogBehavior: { type: string; paths?: string[] } | null;
}

interface TestDriverInternal {
  in_automation: boolean;
  click: (element: Element, point: UserPoint) => Promise<void>;
  send_keys: (element: Element, keys: string) => Promise<void>;
  action_sequence: (sources: UserSource[], context: Window | null) => Promise<void>;
  set_permission: (given: PermissionGiven, context: Window | null) => Promise<unknown>;
  create_virtual_sensor: (type: string, data: object, context: Window | null) => Promise<unknown>;
  update_virtual_sensor: (type: string, data: object, context: Window | null) => Promise<unknown>;
  remove_virtual_sensor: (type: string, context: Window | null) => Promise<unknown>;
  get_virtual_sensor_information: (type: string, context: Window | null) => Promise<unknown>;
  get_computed_role: (element: Element) => Promise<unknown>;
  get_computed_label: (element: Element) => Promise<unknown>;
  get_accessibility_properties_for_element: (element: Element) => Promise<object>;
  get_accessibility_properties_for_accessibility_node: (id: string) => Promise<object>;
  delete_all_cookies: (context: Window | null) => Promise<unknown>;
  get_all_cookies: (context: Window | null) => Promise<unknown>;
  get_named_cookie: (name: string, context: Window | null) => Promise<unknown>;
  minimize_window: (context: Window | null) => Promise<unknown>;
  set_window_rect: (rect: object, context: Window | null) => Promise<unknown>;
  get_window_rect: (context: Window | null) => Promise<unknown>;
  set_device_posture: (posture: string, context: Window | null) => Promise<unknown>;
  clear_device_posture: (context: Window | null) => Promise<unknown>;
  set_display_features: (features: DisplayFeature[], context: Window | null) => Promise<unknown>;
  clear_display_features: (context: Window | null) => Promise<unknown>;
  create_virtual_pressure_source: (
    type: string,
    data: object,
    context: Window | null,
  ) => Promise<unknown>;
  update_virtual_pressure_source: (
    type: string,
    state: string,
    share: number | undefined,
    context: Window | null,
  ) => Promise<unknown>;
  remove_virtual_pressure_source: (type: string, context: Window | null) => Promise<unknown>;
  set_virtual_wallet_behavior: (
    action: string,
    protocol: string | null,
    response: unknown,
    context: Window | null,
  ) => Promise<unknown>;
  cancel_fedcm_dialog: (context: Window | null) => Promise<unknown>;
  click_fedcm_dialog_button: (button: string, context: Window | null) => Promise<unknown>;
  select_fedcm_account: (index: number, context: Window | null) => Promise<unknown>;
  get_fedcm_account_list: (context: Window | null) => Promise<unknown>;
  get_fedcm_dialog_title: (context: Window | null) => Promise<unknown>;
  get_fedcm_dialog_type: (context: Window | null) => Promise<unknown>;
  set_fedcm_delay_enabled: (isEnabled: boolean, context: Window | null) => Promise<unknown>;
  reset_fedcm_cooldown: () => Promise<unknown>;
  set_storage_access: (
    origin: string,
    embedder: string,
    isBlocked: boolean,
    context: Window | null,
  ) => Promise<unknown>;
  set_spc_transaction_mode: (mode: string, context: Window | null) => Promise<unknown>;
  add_virtual_authenticator: (config: object, context: Window | null) => Promise<unknown>;
  remove_virtual_authenticator: (id: string, context: Window | null) => Promise<unknown>;
  add_credential: (id: string, credential: object, context: Window | null) => Promise<unknown>;
  get_credentials: (id: string, context: Window | null) => Promise<unknown>;
  remove_credential: (id: string, credential: string, context: Window | null) => Promise<unknown>;
  remove_all_credentials: (id: string, context: Window | null) => Promise<unknown>;
  set_user_verified: (id: string, given: object, context: Window | null) => Promise<unknown>;
  set_credential_properties: (
    id: string,
    credential: string,
    given: object,
    context: Window | null,
  ) => Promise<unknown>;
  bidi: {
    permissions: { set_permission: (given: PermissionGiven) => Promise<unknown> };
    browser: { set_file_dialog_behavior: (given: PickerGiven) => Promise<unknown> };
    emulation: {
      set_geolocation_override: (given: PlaceGiven) => Promise<unknown>;
      set_screen_orientation_override: (given: TurnGiven) => Promise<unknown>;
    };
  };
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

  let last: Promise<unknown> = Promise.resolve();

  const runInTurn =
    <Args extends unknown[]>(run: (...args: Args) => Promise<void>) =>
    (...args: Args) => {
      const next = last.then(() => run(...args));
      last = next.catch(() => undefined);
      return next;
    };

  test_driver_internal.in_automation = true;

  test_driver_internal.click = runInTurn(async (element, point) => {
    const view = getWindow(element);
    await wait(FRAME);
    const before = element.getClientRects()[0];
    const isBeside = before && (before.bottom <= 0 || before.top >= view.innerHeight);
    if (isBeside) element.scrollIntoView({ behavior: "instant", block: "end", inline: "nearest" });
    const area = element.getClientRects()[0];
    const x = area && (Math.max(0, area.left) + Math.min(view.innerWidth, area.right)) / 2;
    const y = area && (Math.max(0, area.top) + Math.min(view.innerHeight, area.bottom)) / 2;
    await window.tlaUser({ view, kind: "move", x: x ?? point.x, y: y ?? point.y });
    await window.tlaUser({ view, kind: "down" });
    await window.tlaUser({ view, kind: "up" });
    await wait(FRAME);
  });

  test_driver_internal.send_keys = runInTurn(async (element, keys) => {
    const view = getWindow(element);
    await window.tlaUser({ kind: "focus", element });
    await pressKeys(view, keys);
    await wait(FRAME);
  });

  test_driver_internal.action_sequence = runInTurn(async (sources, context) => {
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
  });

  const setHost = (context: Window | null, key: string, name: string, more: Partial<UserInput>) =>
    window.tlaUser({ ...more, kind: "host", view: context ?? window, key, name });

  test_driver_internal.get_computed_role = (element) =>
    setHost(getWindow(element), "role", "", { data: element });
  test_driver_internal.get_computed_label = (element) =>
    setHost(getWindow(element), "label", "", { data: element });
  const accessible: unknown[] = [];
  const getAccessibleId = (element: unknown) => {
    if (!accessible.includes(element)) accessible.push(element);
    return String(accessible.indexOf(element));
  };
  const readAccessible = async (element: unknown) => {
    const read = (key: string) => setHost(null, key, "", { data: element });
    const above = await read("above");
    const below = await read("below");
    return {
      accessibilityId: getAccessibleId(element),
      parent: above === null ? null : getAccessibleId(above),
      role: await read("role"),
      label: await read("label"),
      checked: await read("checked"),
      pressed: await read("pressed"),
      children: Array.isArray(below) ? below.map(getAccessibleId) : [],
    };
  };
  test_driver_internal.get_accessibility_properties_for_element = readAccessible;
  test_driver_internal.get_accessibility_properties_for_accessibility_node = (id) =>
    readAccessible(accessible[Number(id)]);
  test_driver_internal.set_permission = (given, context) =>
    setHost(context, "permission", given.descriptor.name, { state: given.state });
  test_driver_internal.bidi.permissions.set_permission = (given) =>
    test_driver_internal.set_permission(given, null);
  test_driver_internal.bidi.browser.set_file_dialog_behavior = async (given) => {
    await setHost(null, "pick", "", {});
    for (const path of given.fileDialogBehavior?.paths ?? []) {
      const [place, names] = path.split("?");
      const root = place.slice(0, place.lastIndexOf("/") + 1);
      const files =
        names === undefined ? [place] : names.split("|").map((name) => `${place}/${name}`);
      for (const file of files) {
        const bytes = new Uint8Array(await (await fetch(file)).arrayBuffer());
        await setHost(null, "pick", file.slice(root.length), {
          state: String.fromCharCode(...bytes),
        });
      }
    }
  };
  test_driver_internal.bidi.emulation.set_geolocation_override = (given) =>
    setHost(null, "place", given.error?.type ?? (given.coordinates ? "position" : "none"), {
      data: given.coordinates ?? {},
    });
  test_driver_internal.bidi.emulation.set_screen_orientation_override = async (given) => {
    await setHost(null, "turn", given.screenOrientation?.type ?? "none", {
      state: given.screenOrientation?.natural ?? "",
    });
    await wait(FRAME);
  };
  test_driver_internal.delete_all_cookies = (context) => setHost(context, "dropCookies", "", {});
  test_driver_internal.get_all_cookies = (context) => setHost(context, "cookies", "", {});
  test_driver_internal.get_named_cookie = (name, context) => setHost(context, "cookie", name, {});
  test_driver_internal.minimize_window = async (context) => {
    const rect = await setHost(context, "minimize", "", {});
    await wait(0);
    return rect;
  };
  test_driver_internal.set_window_rect = async (rect, context) => {
    const placed = await setHost(context, "window", "", { data: rect });
    await wait(0);
    return placed;
  };
  test_driver_internal.get_window_rect = (context) => setHost(context, "window", "", {});
  test_driver_internal.create_virtual_sensor = (type, data, context) =>
    setHost(context, "createSensor", type, { data });
  test_driver_internal.update_virtual_sensor = (type, data, context) =>
    setHost(context, "updateSensor", type, { data });
  test_driver_internal.remove_virtual_sensor = (type, context) =>
    setHost(context, "removeSensor", type, {});
  test_driver_internal.get_virtual_sensor_information = (type, context) =>
    setHost(context, "tellSensor", type, {});
  test_driver_internal.set_virtual_wallet_behavior = (action, protocol, response, context) =>
    setHost(context, "wallet", action, {
      state: context ? "own" : "",
      data: {
        protocol: protocol ?? undefined,
        text: response === null ? undefined : JSON.stringify(response),
      },
    });
  test_driver_internal.set_storage_access = (origin, _embedder, isBlocked, context) =>
    setHost(context, "access", origin, { state: isBlocked ? "blocked" : "allowed" });
  test_driver_internal.set_spc_transaction_mode = (mode, context) =>
    setHost(context, "payment", "mode", { state: mode });
  test_driver_internal.cancel_fedcm_dialog = (context) =>
    setHost(context, "provider", "cancel", {});
  test_driver_internal.click_fedcm_dialog_button = (state, context) =>
    setHost(context, "provider", "click", { state });
  test_driver_internal.select_fedcm_account = (index, context) =>
    setHost(context, "provider", "pick", { state: String(index) });
  test_driver_internal.get_fedcm_account_list = (context) =>
    setHost(context, "provider", "list", {});
  test_driver_internal.get_fedcm_dialog_title = (context) =>
    setHost(context, "provider", "title", {});
  test_driver_internal.get_fedcm_dialog_type = (context) =>
    setHost(context, "provider", "type", {});
  test_driver_internal.set_fedcm_delay_enabled = (isEnabled, context) =>
    setHost(context, "provider", "delay", { state: isEnabled ? "on" : "off" });
  test_driver_internal.reset_fedcm_cooldown = async () => undefined;
  test_driver_internal.add_virtual_authenticator = (data, context) =>
    setHost(context, "addAuthenticator", "", { data });
  test_driver_internal.remove_virtual_authenticator = (id, context) =>
    setHost(context, "dropAuthenticator", id, {});
  test_driver_internal.add_credential = (id, data, context) =>
    setHost(context, "addCredential", id, { data });
  test_driver_internal.get_credentials = (id, context) => setHost(context, "credentials", id, {});
  test_driver_internal.remove_credential = (id, state, context) =>
    setHost(context, "dropCredential", id, { state });
  test_driver_internal.remove_all_credentials = (id, context) =>
    setHost(context, "dropCredentials", id, {});
  test_driver_internal.set_user_verified = (id, data, context) =>
    setHost(context, "verifyUser", id, { data });
  test_driver_internal.set_credential_properties = (id, state, data, context) =>
    setHost(context, "changeCredential", id, { state, data });
  test_driver_internal.set_device_posture = (posture, context) =>
    setHost(context, "posture", posture, {});
  test_driver_internal.clear_device_posture = (context) =>
    setHost(context, "posture", "continuous", {});
  test_driver_internal.set_display_features = (features, context) =>
    setHost(context, "creases", "", {
      state: features
        .map((feature) => `${feature.orientation} ${feature.offset} ${feature.maskLength}`)
        .join(","),
    });
  test_driver_internal.clear_display_features = (context) =>
    setHost(context, "creases", "", { state: "" });
  test_driver_internal.create_virtual_pressure_source = (type, data, context) =>
    setHost(context, "createPressure", type, { data });
  test_driver_internal.update_virtual_pressure_source = (type, state, _share, context) =>
    setHost(context, "updatePressure", type, { state });
  test_driver_internal.remove_virtual_pressure_source = (type, context) =>
    setHost(context, "removePressure", type, {});
}
