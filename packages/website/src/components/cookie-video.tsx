import { useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { cn } from "cn";
import { type Appearance, createPuppets } from "./cookie-puppets";
import { Logo } from "./logo";

const STAGE = { width: 1920, height: 1080 };
const LENGTH = 39.5;
const ATTACK = [4.7, 14.6];
const BLACK = [14.8, 15.9];
const TREE = [20.1, 30.2];
const FOUND = 23.7;
const DECLINED = 30.8;
const END = 35.8;
const ASSETS = `${import.meta.env.BASE_URL}cookies/`;
const ATTACKER = "definitely_not_dprk_01";

const WARM = 0xfff1dd;
const RED = 0xff4a3d;
const GREEN = 0x6dffa0;
const CAST: Record<string, Appearance[]> = {
  dave: [
    { at: 0, until: 6.4, pose: "dave-ship", move: "talk", glow: WARM },
    { at: 6.4, until: BLACK[0], pose: "dave-panic", move: "shake", glow: RED },
    { at: BLACK[1], until: 24.2, pose: "dave-ship", move: "talk", glow: WARM },
    { at: 24.2, until: 27.4, pose: "dave-panic", move: "shake", glow: RED },
    { at: 27.4, until: LENGTH, pose: "dave-calm", move: "chew", glow: WARM },
  ],
  hacker: [
    { at: 5.6, until: BLACK[0], pose: "hacker-win", move: "chew", glow: GREEN },
    { at: 31.6, until: LENGTH, pose: "hacker-sad", move: "sag", glow: RED },
  ],
};
const SHOTS = [
  { at: 0, x: 835, y: 610, zoom: 1.15 },
  { at: 2.6, x: 1380, y: 700, zoom: 1.3 },
  { at: 5, x: 960, y: 540, zoom: 1 },
  { at: BLACK[1], x: 835, y: 610, zoom: 1.15 },
  { at: 18.6, x: 420, y: 330, zoom: 1.7 },
  { at: TREE[0] + 0.5, x: 1370, y: 520, zoom: 1.55 },
  { at: FOUND + 1.6, x: 420, y: 330, zoom: 1.7 },
  { at: 30, x: 960, y: 540, zoom: 1 },
  { at: 34, x: 1450, y: 560, zoom: 1.35 },
  { at: END, x: 960, y: 540, zoom: 1 },
];

const ORDER_TIMES = Array.from(
  { length: 26 },
  (_order, index) => ATTACK[0] + 9.6 * (index / 26) ** 0.62,
);
const DECLINE_TIMES = Array.from(
  { length: 12 },
  (_order, index) => DECLINED + 3.6 * (index / 12) ** 0.7,
);
const STATES = [
  { parent: -1, column: 0, row: 0, seen: [0, 0], balance: 40, shipped: 0 },
  { parent: 0, column: 1, row: -0.5, seen: [40, 0], balance: 40, shipped: 0 },
  { parent: 0, column: 1, row: 0.5, seen: [0, 40], balance: 40, shipped: 0 },
  { parent: 1, column: 2, row: -0.5, seen: [40, 40], balance: 40, shipped: 0 },
  { parent: 1, column: 2, row: 0.5, seen: [0, 0], balance: 0, shipped: 1 },
  { parent: 3, column: 3, row: -1, seen: [0, 40], balance: 0, shipped: 1 },
  { parent: 3, column: 3, row: 0, seen: [40, 0], balance: 0, shipped: 1 },
  { parent: 5, column: 4, row: -1, seen: [0, 0], balance: 0, shipped: 2 },
];
const FAILING = new Set([0, 1, 3, 5, 7]);
const NODE = { width: 190, height: 150, columnGap: 216, rowGap: 190, left: 14, middle: 400 };
const getNodeAt = (index: number) => TREE[0] + 0.5 + index * 0.4;

const subscribeToResize = (onChange: () => void) => {
  addEventListener("resize", onChange);
  return () => removeEventListener("resize", onChange);
};

interface BeatProps {
  at: number;
  until?: number;
  className?: string;
  children: ReactNode;
}

const Beat = (props: BeatProps) => (
  <div data-at={props.at} data-until={props.until ?? LENGTH} className={props.className}>
    {props.children}
  </div>
);

interface TypedProps {
  from: number;
  to: number;
  text: string;
}

const Typed = (props: TypedProps) => (
  <span data-type-from={props.from} data-type-to={props.to} data-text={props.text} />
);

interface WindowProps {
  title: string;
  className?: string;
  children: ReactNode;
}

const Window = (props: WindowProps) => (
  <div
    className={cn(
      "absolute flex flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#141416] shadow-2xl",
      props.className,
    )}
  >
    <div className="flex h-11 shrink-0 items-center gap-2 border-b border-white/8 bg-[#1c1c1f] px-4">
      <span className="size-3.5 rounded-full bg-[#ff5f56]" />
      <span className="size-3.5 rounded-full bg-[#ffbd2e]" />
      <span className="size-3.5 rounded-full bg-[#27c93f]" />
      <span className="ml-3 text-xl font-medium text-[#a1a1aa]">{props.title}</span>
    </div>
    {props.children}
  </div>
);

interface MessageProps {
  at: number;
  until?: number;
  face: string;
  name: string;
  children: ReactNode;
}

const Message = (props: MessageProps) => (
  <Beat at={props.at} until={props.until} className="flex items-start gap-4 px-6 py-2.5">
    <span className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-white/8 text-3xl">
      {props.face}
    </span>
    <span className="flex min-w-0 flex-col">
      <span className="text-2xl font-semibold text-[#d4d4d8]">{props.name}</span>
      <span className="text-[34px] leading-tight text-[#f4f4f5]">{props.children}</span>
    </span>
  </Beat>
);

interface ToastProps {
  at: number;
  until: number;
  name: string;
  children: ReactNode;
}

const Toast = (props: ToastProps) => (
  <Beat
    at={props.at}
    until={props.until}
    className="flex w-[640px] flex-col rounded-2xl border border-white/15 bg-[#2a2a2e]/95 px-6 py-4 shadow-2xl"
  >
    <span className="text-2xl font-semibold text-[#a1a1aa]">{props.name}</span>
    <span className="text-[44px] leading-tight font-medium text-white">{props.children}</span>
  </Beat>
);

const Line = (props: { at: number; until?: number; className?: string; children: ReactNode }) => (
  <Beat at={props.at} until={props.until} className={cn("whitespace-pre", props.className)}>
    {props.children}
  </Beat>
);

export const CookieVideo = () => {
  const stageRef = useRef<HTMLDivElement>(null);
  const soundRef = useRef<HTMLAudioElement>(null);
  const scale = useSyncExternalStore(
    subscribeToResize,
    () => Math.min(innerWidth / STAGE.width, innerHeight / STAGE.height),
    () => 1,
  );

  useEffect(() => {
    const stage = stageRef.current;
    const sound = soundRef.current;
    if (!stage || !sound) return;
    const beats = [...stage.querySelectorAll<HTMLElement>("[data-at]")];
    const typed = [...stage.querySelectorAll<HTMLElement>("[data-type-from]")];
    const counters = [...stage.querySelectorAll<HTMLElement>("[data-counter]")];
    const clocks = [...stage.querySelectorAll<HTMLElement>("[data-clock]")];
    const channels = [...stage.querySelectorAll<HTMLElement>("[data-channel]")];
    const camera = stage.querySelector<HTMLElement>("[data-camera]");
    const branches = [...stage.querySelectorAll<SVGPathElement>("[data-branch]")];
    const nodes = [...stage.querySelectorAll<HTMLElement>("[data-node]")];
    const puppets: ((time: number) => void)[] = [];
    let isGone = false;
    for (const beat of beats) beat.style.display = "";
    void Promise.all(
      [...stage.querySelectorAll<HTMLCanvasElement>("[data-puppet]")].map((canvas) =>
        createPuppets(canvas, ASSETS, CAST[canvas.dataset.puppet ?? ""]),
      ),
    ).then((drawn) => {
      if (isGone) return;
      puppets.push(...drawn);
      stage.dataset.ready = "";
    });
    let startedAt = performance.now();
    const startWithSound = () => {
      startedAt = performance.now();
      sound.currentTime = 0;
      void sound.play();
      removeEventListener("pointerdown", startWithSound);
      removeEventListener("keydown", startWithSound);
    };
    addEventListener("pointerdown", startWithSound);
    addEventListener("keydown", startWithSound);
    let frame = requestAnimationFrame(function paint(now) {
      const held = new URLSearchParams(location.search).get("at");
      const time = held === null ? (Math.max(0, now - startedAt) / 1000) % LENGTH : Number(held);
      if (held !== null) sound.pause();
      else if (!sound.paused && Math.abs(sound.currentTime - time) > 0.3) sound.currentTime = time;
      for (const beat of beats) {
        const at = Number(beat.dataset.at);
        const isShown = time >= at && time < Number(beat.dataset.until);
        beat.style.display = isShown ? "" : "none";
        if (!isShown) continue;
        const entered = Math.min(1, (time - at) / 0.18);
        beat.style.opacity = String(entered);
        if (!("still" in beat.dataset)) beat.style.translate = `0 ${(1 - entered) * 14}px`;
      }
      for (const span of typed) {
        const from = Number(span.dataset.typeFrom);
        const part = Math.min(1, Math.max(0, (time - from) / (Number(span.dataset.typeTo) - from)));
        const text = span.dataset.text ?? "";
        span.textContent = text.slice(0, Math.round(text.length * part));
      }
      const attacked = Math.min(1, Math.max(0, (time - ATTACK[0]) / (ATTACK[1] - ATTACK[0])));
      for (const counter of counters)
        counter.textContent = (Math.round((40 * attacked ** 2.2) / 1) * 1000).toLocaleString(
          "en-US",
        );
      const minutes =
        time < BLACK[1] ? 57 + Math.floor(time / 1.7) : 57 + Math.floor((time - BLACK[1]) / 9);
      for (const clock of clocks)
        clock.textContent = `Fri ${minutes >= 60 ? 5 : 4}:${String(minutes % 60).padStart(2, "0")} PM`;
      for (const [index, node] of nodes.entries())
        node.dataset.failing = String(FAILING.has(index) && time >= FOUND);
      for (const [index, branch] of branches.entries()) {
        const drawn = Math.min(1, Math.max(0, (time - getNodeAt(index + 1) + 0.25) / 0.25));
        branch.style.strokeDashoffset = String(1 - drawn);
        branch.dataset.failing = String(FAILING.has(index + 1) && time >= FOUND);
      }
      const isOrders = (time >= 4.4 && time < BLACK[0]) || time >= DECLINED - 0.3;
      for (const channel of channels)
        channel.dataset.active = String((channel.dataset.channel === "orders") === isOrders);
      let shot = SHOTS[0];
      let next = SHOTS[0];
      for (const candidate of SHOTS) {
        if (candidate.at <= time) shot = candidate;
        next = candidate;
        if (candidate.at > time) break;
      }
      const moved = shot === next ? 0 : Math.min(1, Math.max(0, (time - next.at + 0.7) / 0.7));
      const eased = moved * moved * (3 - 2 * moved);
      const zoom = shot.zoom + (next.zoom - shot.zoom) * eased;
      const x = shot.x + (next.x - shot.x) * eased;
      const y = shot.y + (next.y - shot.y) * eased;
      if (camera) {
        camera.style.scale = String(zoom);
        camera.style.translate = `${Math.min(0, Math.max(STAGE.width * (1 - zoom), STAGE.width / 2 - x * zoom))}px ${Math.min(0, Math.max(STAGE.height * (1 - zoom), STAGE.height / 2 - y * zoom))}px`;
      }
      for (const draw of puppets) draw(time);
      frame = requestAnimationFrame(paint);
    });
    return () => {
      isGone = true;
      cancelAnimationFrame(frame);
      removeEventListener("pointerdown", startWithSound);
      removeEventListener("keydown", startWithSound);
      sound.pause();
    };
  }, []);

  return (
    <main className="dark fixed inset-0 flex items-center justify-center overflow-hidden bg-black">
      <div
        ref={stageRef}
        data-length={LENGTH}
        style={{ width: STAGE.width, height: STAGE.height, zoom: scale }}
        className="relative shrink-0 overflow-hidden bg-[#08080a] font-sans text-white"
      >
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_30%_0%,#3a2470_0%,#1b1233_45%,#0b0814_100%)]" />
        <div data-camera className="absolute inset-0 origin-top-left">
          <div className="absolute inset-x-0 top-0 flex h-10 items-center justify-between bg-black/45 px-6 text-xl font-medium text-[#e4e4e7]">
            <span className="flex gap-6">
              <span className="font-bold">Slack</span>
              <span>File</span>
              <span>Edit</span>
              <span>View</span>
              <span>Window</span>
            </span>
            <span data-clock className="tabular-nums" />
          </div>
          <div className="absolute top-10 left-1/2 h-[1080px] w-[1920px] origin-top -translate-x-1/2 scale-[0.963]">
            <Window
              title="zsh — crumb-and-co/checkout"
              className="top-6 left-6 h-[560px] w-[760px]"
            >
              <div className="flex grow flex-col justify-end gap-1 overflow-hidden p-5 font-mono text-[27px] leading-snug text-[#e4e4e7]">
                <Beat at={0} until={BLACK[0]} className="flex flex-col gap-1">
                  <Line at={0} className="text-[#71717a]">
                    $ pnpm test
                  </Line>
                  <Line at={0} className="text-[#34d399]">
                    ✓ 212 tests passed
                  </Line>
                  <Line at={0.6}>
                    <span className="text-[#71717a]">$ </span>
                    <Typed from={0.7} to={1.5} text="git push" />
                  </Line>
                  <Line at={2.2} className="text-[#34d399]">
                    deployed checkout.ts
                  </Line>
                </Beat>
                <Beat at={BLACK[1]} until={25.6} className="flex flex-col gap-1">
                  <Line at={BLACK[1]} className="text-[#71717a]">
                    $ pnpm test
                  </Line>
                  <Line at={BLACK[1]} className="text-[#34d399]">
                    ✓ 212 tests passed
                  </Line>
                  <Line at={18.5}>
                    <span className="text-[#71717a]">$ </span>
                    <Typed from={18.6} to={19.9} text="npx tla-ts checkout.ts" />
                  </Line>
                  <Line at={FOUND} className="text-[#f87171]">
                    Invariant cookiesArePaidFor
                  </Line>
                  <Line at={FOUND} className="text-[#f87171]">
                    is violated.
                  </Line>
                  <Line at={FOUND + 0.2}>1. openCheckout(0)</Line>
                  <Line at={FOUND + 0.35}>2. openCheckout(1)</Line>
                  <Line at={FOUND + 0.5}>3. pay(0)</Line>
                  <Line at={FOUND + 0.65}>
                    4. pay(1) <span className="text-[#f87171]"> shipped = 2</span>
                  </Line>
                  <Line at={FOUND + 0.9} className="text-[#71717a]">
                    8 distinct states. Finished in 01s
                  </Line>
                </Beat>
                <Beat at={25.6} className="flex flex-col gap-1">
                  <Line at={25.6} className="text-[#71717a]">
                    checkout.ts
                  </Line>
                  <Line at={25.7} className="bg-[#ef4444]/15 text-[#fca5a5]">
                    - if (seen[tab] {"<"} PRICE) return;
                  </Line>
                  <Line at={25.7} className="bg-[#ef4444]/15 text-[#fca5a5]">
                    - balance = seen[tab] - PRICE;
                  </Line>
                  <Line at={26.2} className="bg-[#10b981]/15 text-[#6ee7b7]">
                    + if (balance {"<"} PRICE) return;
                  </Line>
                  <Line at={26.2} className="bg-[#10b981]/15 text-[#6ee7b7]">
                    + balance -= PRICE;
                  </Line>
                  <Line at={26.8}>
                    <span className="text-[#71717a]">$ </span>
                    <Typed from={26.8} to={27.3} text="npx tla-ts checkout.ts" />
                  </Line>
                  <Line at={27.6} className="text-[#34d399]">
                    No error has been found.
                  </Line>
                  <Line at={28.6}>
                    <span className="text-[#71717a]">$ </span>
                    <Typed from={28.6} to={29} text="git push" />
                  </Line>
                  <Line at={29.4} className="text-[#34d399]">
                    deployed checkout.ts
                  </Line>
                </Beat>
              </div>
            </Window>

            <Window title="FaceTime HD Camera" className="top-[610px] left-6 h-[446px] w-[760px]">
              <div className="relative grow overflow-hidden bg-black">
                <div className="absolute inset-0 bg-[radial-gradient(circle_at_85%_15%,#7a4a1c_0%,#2a1c14_35%,#0d0b0c_75%)]" />
                <div className="absolute top-6 left-10 h-40 w-56 rounded-md bg-linear-to-b from-[#3b3a7a] to-[#c9737a] opacity-70" />
                <canvas data-puppet="dave" className="absolute inset-0 size-full" />
                <span className="absolute top-4 left-5 flex items-center gap-2 font-mono text-2xl font-bold text-white drop-shadow">
                  <span className="size-4 rounded-full bg-[#ef4444]" /> REC
                </span>
                <span className="absolute right-5 bottom-4 rounded-lg bg-black/60 px-3 py-1 text-2xl font-medium">
                  Dave · checkout team
                </span>
              </div>
            </Window>

            <Window title="Slack — Crumb & Co." className="top-6 right-6 h-[1032px] w-[1096px]">
              <div className="flex min-h-0 grow">
                <div className="flex w-60 shrink-0 flex-col gap-2 border-r border-white/8 bg-[#19171d] px-4 py-5 text-2xl text-[#a1a1aa]">
                  <span className="pb-3 text-3xl font-bold text-white">Crumb & Co.</span>
                  <span className="text-xl">Channels</span>
                  <span
                    data-channel="eng"
                    className="rounded-lg px-2 py-1 data-[active=true]:bg-white/12 data-[active=true]:text-white"
                  >
                    # eng
                  </span>
                  <span
                    data-channel="orders"
                    className="rounded-lg px-2 py-1 data-[active=true]:bg-white/12 data-[active=true]:text-white"
                  >
                    # orders
                  </span>
                  <span className="px-2 py-1"># general</span>
                  <span className="px-2 py-1"># oven-cam</span>
                  <span className="pt-4 text-xl">Direct messages</span>
                  <span className="px-2 py-1">Priya</span>
                  <span className="px-2 py-1">Linda (CFO)</span>
                  <span className="px-2 py-1">deploy-bot</span>
                </div>
                <div className="flex min-w-0 grow flex-col">
                  <div className="flex h-20 shrink-0 items-center border-b border-white/8 px-6 text-4xl font-semibold">
                    <Beat at={0} until={4.4} className="inline">
                      # eng
                    </Beat>
                    <Beat at={4.4} until={BLACK[0]} className="inline">
                      # orders
                    </Beat>
                    <Beat at={BLACK[1]} until={DECLINED - 0.3} className="inline">
                      # eng
                    </Beat>
                    <Beat at={DECLINED - 0.3} className="inline">
                      # orders
                    </Beat>
                  </div>
                  <Beat
                    at={ATTACK[0]}
                    until={BLACK[0]}
                    className="flex shrink-0 flex-col border-b border-white/8 bg-[#ef4444]/10 px-6 py-3"
                  >
                    <span className="text-3xl text-[#fecaca]">Free cookies shipped</span>
                    <span
                      data-counter
                      className="font-mono text-8xl font-bold text-[#f87171] tabular-nums"
                    />
                  </Beat>
                  <Beat
                    at={DECLINED - 0.3}
                    className="flex shrink-0 flex-col border-b border-white/8 bg-[#10b981]/10 px-6 py-3"
                  >
                    <span className="text-3xl text-[#a7f3d0]">Free cookies shipped</span>
                    <span className="font-mono text-8xl font-bold text-[#34d399]">0</span>
                  </Beat>
                  <div className="flex grow flex-col justify-end overflow-hidden pb-4">
                    {[0, BLACK[1]].map((at) => (
                      <Beat
                        key={at}
                        at={at}
                        until={at === 0 ? 4.4 : DECLINED - 0.3}
                        className="flex flex-col"
                      >
                        <Message at={at} face="👩" name="Priya">
                          did you test two tabs at once
                        </Message>
                        <Message at={at} face="🧑" name="Dave">
                          nobody opens two tabs
                        </Message>
                        <Message at={at} face="👩" name="Priya">
                          ok 👍
                        </Message>
                        <Message at={at + 0.3} face="🧑" name="Dave">
                          shipping gift cards before the weekend 🍪
                        </Message>
                      </Beat>
                    ))}
                    <Message at={2.3} until={4.4} face="🤖" name="deploy-bot">
                      ✅ 212 tests passed. Deployed.
                    </Message>
                    {ORDER_TIMES.map((at) => (
                      <Message
                        key={at}
                        at={at}
                        until={BLACK[0]}
                        face="🍪"
                        name={`order-bot · ${ATTACKER}`}
                      >
                        1,000 snickerdoodles · <span className="text-[#f87171]">$0.00</span>
                      </Message>
                    ))}
                    <Message at={29.6} until={DECLINED - 0.3} face="🤖" name="deploy-bot">
                      ✅ tla-ts found no errors. Deployed.
                    </Message>
                    {DECLINE_TIMES.map((at) => (
                      <Message key={at} at={at} face="🍪" name={`order-bot · ${ATTACKER}`}>
                        <span className="text-[#f87171]">Declined</span> · card already used
                      </Message>
                    ))}
                  </div>
                </div>
              </div>
            </Window>

            <Beat
              at={TREE[0]}
              until={TREE[1]}
              className="absolute top-6 right-6 flex h-[1032px] w-[1096px] flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#101012] shadow-2xl"
            >
              <div className="flex h-20 shrink-0 items-center gap-4 border-b border-white/8 px-6 text-4xl font-semibold">
                <span className="group/logo text-white [&_svg]:size-9">
                  <Logo />
                </span>
                TLA-ts tries every order of clicks
              </div>
              <div className="relative grow">
                <svg
                  aria-hidden
                  viewBox="0 0 1096 950"
                  className="absolute inset-0 size-full fill-none stroke-[#52525b] stroke-[3] [&_[data-failing=true]]:stroke-[#ef4444]"
                >
                  {STATES.slice(1).map((state, index) => {
                    const parent = STATES[state.parent];
                    const fromX = NODE.left + parent.column * NODE.columnGap + NODE.width;
                    const fromY = NODE.middle + parent.row * NODE.rowGap;
                    const toX = NODE.left + state.column * NODE.columnGap;
                    const toY = NODE.middle + state.row * NODE.rowGap;
                    return (
                      <path
                        key={index}
                        data-branch
                        pathLength={1}
                        strokeDasharray={1}
                        d={`M${fromX} ${fromY} C${fromX + 14} ${fromY} ${toX - 14} ${toY} ${toX} ${toY}`}
                      />
                    );
                  })}
                </svg>
                {STATES.map((state, index) => (
                  <Beat key={index} at={getNodeAt(index)} until={TREE[1]} className="absolute">
                    <div
                      data-node
                      style={{
                        left: NODE.left + state.column * NODE.columnGap,
                        top: NODE.middle + state.row * NODE.rowGap - NODE.height / 2,
                        width: NODE.width,
                        height: NODE.height,
                      }}
                      className="absolute flex flex-col justify-center gap-1 rounded-xl border-2 border-[#52525b] bg-[#1a1a1d] px-3 font-mono text-[25px] leading-tight text-[#e4e4e7] data-[failing=true]:border-[#ef4444] data-[failing=true]:bg-[#ef4444]/15"
                    >
                      <span className="text-[#a1a1aa]">
                        tabs {state.seen.map((seen) => (seen ? `$${seen}` : "–")).join(" ")}
                      </span>
                      <span>card ${state.balance}</span>
                      <span className={state.shipped > 1 ? "font-bold text-[#f87171]" : undefined}>
                        🍪 × {state.shipped}
                      </span>
                    </div>
                  </Beat>
                ))}
                <Beat
                  at={FOUND + 0.3}
                  until={TREE[1]}
                  className="absolute top-[640px] right-8 left-8 text-[46px] leading-tight font-semibold text-[#fca5a5]"
                >
                  Two tabs pay with one $40 gift card.
                </Beat>
              </div>
            </Beat>

            <Beat
              at={5.6}
              until={BLACK[0]}
              className="absolute right-12 bottom-12 h-[340px] w-[560px] overflow-hidden rounded-2xl border border-white/15 shadow-2xl"
            >
              <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_40%,#0f3d24_0%,#071a10_55%,#030806_100%)]" />
              <canvas data-puppet="hacker" className="absolute inset-0 size-full" />
              <span className="absolute bottom-3 left-4 rounded-lg bg-black/60 px-3 py-1 text-2xl font-medium">
                Pyongyang · Sat 9:57 AM
              </span>
            </Beat>
            <Beat
              at={31.6}
              until={END + 0.4}
              className="absolute right-12 bottom-12 h-[340px] w-[560px] overflow-hidden rounded-2xl border border-white/15 shadow-2xl"
            >
              <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_40%,#3d0f14_0%,#1a0709_55%,#080303_100%)]" />
              <canvas data-puppet="hacker" className="absolute inset-0 size-full" />
              <span className="absolute bottom-3 left-4 rounded-lg bg-black/60 px-3 py-1 text-2xl font-medium">
                Pyongyang · Sat 9:59 AM
              </span>
            </Beat>

            <div className="absolute top-24 left-16 flex flex-col gap-3">
              <Toast at={8.8} until={BLACK[0]} name="Linda (CFO)">
                why are we shipping a pallet to Pyongyang
              </Toast>
              <Toast at={10.9} until={BLACK[0]} name="Linda (CFO)">
                DAVE
              </Toast>
              <Toast at={12.6} until={BLACK[0]} name="security-bot">
                one gift card. two tabs. both paid.
              </Toast>
            </div>
            <div className="absolute right-12 bottom-[410px]">
              <Toast at={34.1} until={END + 0.4} name={ATTACKER}>
                pls 🥺
              </Toast>
            </div>
          </div>
        </div>
        <Beat
          at={BLACK[0]}
          until={BLACK[1]}
          className="absolute inset-0 flex items-center justify-center bg-black font-mono text-5xl text-[#a1a1aa]"
        >
          <span data-at={BLACK[0] + 0.35} data-until={BLACK[1]}>
            Friday, 4:57 PM. Again.
          </span>
        </Beat>

        <Beat
          at={END}
          className="absolute inset-0 flex flex-col items-center justify-center gap-6 bg-black/88"
        >
          <span className="group/logo flex items-center gap-6 font-mono text-8xl [&_svg]:size-24">
            <Logo isDancing />
            TLA-ts
          </span>
          <span className="text-6xl font-medium text-[#e4e4e7]">Find the bug before they do.</span>
          <span className="font-mono text-4xl text-[#71717a]">tla-ts.com</span>
        </Beat>

        <audio ref={soundRef} src={`${ASSETS}sound.mp3`} preload="auto" />
      </div>
    </main>
  );
};
