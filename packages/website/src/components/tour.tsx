import { getStroke } from "perfect-freehand";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { useMediaQuery } from "@/hooks/use-media-query";
import { TourControls } from "./tour-controls";

const ZOOM = 1.5;
const LEAST_ZOOM = 0.8;
const BRACE_PX = 18;
const NOTE_PX = 300;
const SIDE_NOTE_PX = 220;
const CONTROLS_PX = 76;
const NOTE_LETTER_PX = 11;
const NOTE_LINE_PX = 32;
const BOARD_ROOM_PX = 150;
const EDGE_PX = 12;
const LEAST_STICKER_PX = 96;
const WRITE_DELAY_MS = 150;
const INK_POINTS = 48;
const DRAW_MS = 560;
const GENIE_MS = 520;
const PANEL_FADE_MS = 200;
const GENIE_STRIPS = 40;
const GENIE_FRAMES = 24;
const GENIE_MOUTH_PX = 36;
const GENIE_MOUTH_BOTTOM_PX = 44;
const ARROW = "M42,30C28,33 13,25 10,4L3,14L10,4L19,11";
const LETTER_MS = 26;
const SCENE_LEAD_STEPS = 2;

interface Sticker {
  src: string;
  width: number;
  height: number;
  note: string;
}

export interface TourStep {
  /** What the playback bar calls the step. */
  chapter: string;
  note: string;
  /** The second of the narration at which the step starts. */
  startsAt: number;
  place: "below" | "before" | "inside" | "center";
  /** A heading over the note, on a step placed in the centre. */
  title?: ReactNode;
  /** What shows under the title. */
  summary?: ReactNode;
  /** A panel that a step placed in the centre opens in place of its heading and note. */
  panel?: ReactNode;
  /** A view that fills the tour under its note, on a step placed in the centre. */
  scene?: ReactNode;
  /** A picture that peeks in from the side with its own note while the step shows. */
  sticker?: Sticker;
  /** The label of a button that ends the tour. */
  action?: string;
  isZoomed: boolean;
  getTargets: (root: HTMLElement) => Element[];
}

interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
  rootWidth: number;
  rootHeight: number;
}

const getNoteHeight = (note: string, width: number) =>
  Math.ceil((note.length * NOTE_LETTER_PX) / width) * NOTE_LINE_PX;

const getBounds = (targets: Element[]) => {
  const range = document.createRange();
  const boxes = targets.map((target) => {
    if (!(target instanceof HTMLElement) || target.dataset.line === undefined)
      return target.getBoundingClientRect();
    range.selectNodeContents(target.firstElementChild ?? target);
    return range.getBoundingClientRect();
  });
  return {
    left: Math.min(...boxes.map((box) => box.left)),
    top: Math.min(...boxes.map((box) => box.top)),
    right: Math.max(...boxes.map((box) => box.right)),
    bottom: Math.max(...boxes.map((box) => box.bottom)),
  };
};

const getUprightBrace = (height: number) => {
  const middle = height / 2;
  return `M2,2C9,2 9,6 9,12V${middle - 9}C9,${middle - 3} 11,${middle} 16,${middle}C11,${middle} 9,${middle + 3} 9,${middle + 9}V${height - 12}C9,${height - 6} 9,${height - 2} 2,${height - 2}`;
};

const getFlatBrace = (width: number) => {
  const middle = width / 2;
  return `M2,2C2,9 6,9 12,9H${middle - 9}C${middle - 3},9 ${middle},11 ${middle},16C${middle},11 ${middle + 3},9 ${middle + 9},9H${width - 12}C${width - 6},9 ${width - 2},9 ${width - 2},2`;
};

interface NoteProps {
  text: string;
  className?: string;
}

const TourNote = (props: NoteProps) => {
  const words = props.text.split(" ");
  return (
    <p
      className={cn(
        "rounded-lg bg-card font-hand text-2xl/[1.15] text-foreground sm:text-3xl/[1.15] shadow-[0_0_12px_10px_var(--card)]",
        props.className,
      )}
    >
      {words.map((word, index) => (
        <span
          key={index}
          style={{
            animationDelay: `${WRITE_DELAY_MS + words.slice(0, index).join(" ").length * LETTER_MS}ms`,
            animationDuration: `${word.length * LETTER_MS}ms`,
          }}
          className="inline-block whitespace-pre motion-safe:animate-write-in"
        >
          {index === words.length - 1 ? word : `${word} `}
        </span>
      ))}
    </p>
  );
};

const getInk = (points: number[][]) => {
  const outline = getStroke(points, {
    size: 4.6,
    thinning: 0.55,
    smoothing: 0.6,
    streamline: 0.45,
    simulatePressure: true,
  });
  if (outline.length === 0) return "";
  return `${outline.reduce((path, point, index) => {
    const next = outline[(index + 1) % outline.length];
    return `${path}${point[0]},${point[1]} ${(point[0] + next[0]) / 2},${(point[1] + next[1]) / 2} `;
  }, `M${outline[0][0]},${outline[0][1]} Q`)}Z`;
};

interface InkProps {
  path: string;
  left: number;
  top: number;
}

const TourInk = (props: InkProps) => {
  const points = useMemo(() => {
    const guide = document.createElementNS("http://www.w3.org/2000/svg", "path");
    guide.setAttribute("d", props.path);
    const length = guide.getTotalLength();
    return Array.from({ length: INK_POINTS + 1 }, (_point, index) => {
      const point = guide.getPointAtLength((length * index) / INK_POINTS);
      return [point.x + Math.sin(index * 1.7) * 0.7, point.y + Math.cos(index * 2.3) * 0.7];
    });
  }, [props.path]);
  const pathRef = useRef<SVGPathElement>(null);
  useEffect(() => {
    const draw = (progress: number) =>
      pathRef.current?.setAttribute(
        "d",
        getInk(points.slice(0, Math.round(progress * points.length))),
      );
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return draw(1);
    let startedAt: number | undefined = undefined;
    let frame = requestAnimationFrame(function step(now) {
      startedAt ??= now;
      const progress = Math.min(1, (now - startedAt) / DRAW_MS);
      draw(progress);
      if (progress < 1) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [points]);
  return (
    <svg
      aria-hidden
      style={{ left: props.left, top: props.top }}
      className="absolute size-px overflow-visible fill-muted-foreground"
    >
      <path ref={pathRef} />
    </svg>
  );
};

interface BraceProps {
  path: string;
  left: number;
  top: number;
  isFlipped?: boolean;
}

const TourBrace = (props: BraceProps) => (
  <svg
    aria-hidden
    style={{ left: props.left, top: props.top }}
    className={cn(
      "absolute size-px overflow-visible fill-none stroke-muted-foreground stroke-2",
      props.isFlipped && "-scale-x-100",
    )}
  >
    <path
      d={props.path}
      pathLength={1}
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeDasharray={1}
      className="motion-safe:animate-draw-in"
    />
  </svg>
);

const getBelowWidth = (bounds: Bounds) => Math.min(NOTE_PX, bounds.rootWidth - 2 * EDGE_PX);

const getBelowNoteTop = (note: string, bounds: Bounds) =>
  Math.min(
    bounds.bottom + BRACE_PX + 12,
    bounds.rootHeight - CONTROLS_PX - getNoteHeight(note, getBelowWidth(bounds)),
  );

const getStickerTop = (note: string, bounds: Bounds) =>
  getBelowNoteTop(note, bounds) + getNoteHeight(note, getBelowWidth(bounds)) + 8;

interface StickerProps {
  sticker: Sticker;
  isShown: boolean;
  top?: number;
}

const TourSticker = (props: StickerProps) => {
  const [top, setTop] = useState(props.top);
  if (props.top !== undefined && props.top !== top) setTop(props.top);
  return (
    <div
      style={top === undefined ? undefined : { top, bottom: CONTROLS_PX }}
      className={cn(
        "absolute left-0 flex gap-1 transition-[translate,rotate] duration-500 ease-[cubic-bezier(0.3,1.3,0.5,1)] motion-reduce:transition-none starting:-translate-x-full starting:-rotate-12",
        top === undefined ? "bottom-12 items-center" : "items-start overflow-hidden",
        !props.isShown &&
          "-translate-x-full -rotate-12 duration-300 ease-[cubic-bezier(0.645,0.045,0.355,1)]",
      )}
    >
      <img
        src={props.sticker.src}
        width={props.sticker.width}
        height={props.sticker.height}
        alt=""
        className="-ml-3 h-auto w-28 rotate-6 max-[23rem]:w-20 sm:short:w-24 sm:tall:w-40"
      />
      <svg viewBox="0 0 48 24" className="w-12 shrink-0 fill-none stroke-muted-foreground stroke-2">
        <path
          d="M46,16C34,5 16,5 3,14M13,13L3,14L7,4"
          pathLength={1}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray={1}
          className="motion-safe:animate-draw-in"
        />
      </svg>
      <TourNote text={props.sticker.note} className="rotate-2" />
    </div>
  );
};

interface CalloutProps {
  step: TourStep;
  bounds: Bounds;
  onAction: () => void;
}

const TourCallout = (props: CalloutProps) => {
  const bounds = props.bounds;
  const step = props.step;
  const width = bounds.right - bounds.left;
  const height = bounds.bottom - bounds.top;
  const floor = bounds.rootHeight - CONTROLS_PX;
  const belowWidth = getBelowWidth(bounds);
  const beforeWidth = width - 64;
  const sideWidth = Math.min(SIDE_NOTE_PX, bounds.left - BRACE_PX - 30);
  const place =
    step.place !== "before"
      ? step.place
      : bounds.rootWidth - bounds.right >= BOARD_ROOM_PX
        ? "beside"
        : bounds.bottom + 18 + getNoteHeight(step.note, beforeWidth) > floor &&
            sideWidth >= BOARD_ROOM_PX
          ? "aside"
          : "before";
  return (
    <div aria-live="polite">
      {place === "beside" && (
        <>
          <TourBrace
            path={getUprightBrace(height + 8)}
            left={bounds.right + 8}
            top={bounds.top - 4}
          />
          <div
            style={{
              left: bounds.right + BRACE_PX + 18,
              top: bounds.top + height / 2,
              width: Math.min(NOTE_PX, bounds.rootWidth - bounds.right - BRACE_PX - 30),
            }}
            className="absolute -translate-y-1/2 -rotate-2"
          >
            <TourNote text={step.note} />
          </div>
        </>
      )}
      {place === "aside" && (
        <>
          <TourBrace
            path={getUprightBrace(height + 8)}
            left={bounds.left - 8}
            top={bounds.top - 4}
            isFlipped
          />
          <div
            style={{
              left: bounds.left - BRACE_PX - 18 - sideWidth,
              top: bounds.top + 8,
              width: sideWidth,
            }}
            className="absolute rotate-2 text-right"
          >
            <TourNote text={step.note} />
          </div>
        </>
      )}
      {place === "below" && (
        <>
          <TourBrace path={getFlatBrace(width)} left={bounds.left} top={bounds.bottom + 6} />
          <div
            style={{
              left: Math.max(
                EDGE_PX,
                Math.min(
                  bounds.left + width / 2 - belowWidth / 2,
                  bounds.rootWidth - belowWidth - EDGE_PX,
                ),
              ),
              top: getBelowNoteTop(step.note, bounds),
              width: belowWidth,
            }}
            className="absolute -rotate-1 text-center"
          >
            <TourNote text={step.note} />
          </div>
        </>
      )}
      {place === "before" && (
        <>
          <TourInk path={ARROW} left={bounds.left + 8} top={bounds.bottom + 8} />
          <div
            style={{
              left: bounds.left + 60,
              top: Math.min(bounds.bottom + 18, floor - getNoteHeight(step.note, beforeWidth)),
              width: beforeWidth,
            }}
            className="absolute -rotate-2"
          >
            <TourNote text={step.note} />
          </div>
        </>
      )}
      {place === "center" && !step.panel && !step.scene && (
        <div
          style={{ paddingBottom: CONTROLS_PX }}
          className="pointer-events-auto absolute inset-0 grid place-items-center px-6"
        >
          <div className="flex flex-col items-center gap-8 text-center short:gap-4">
            <div className="flex flex-col items-center gap-5 short:gap-3">
              {step.title}
              {step.summary}
            </div>
            {step.action && (
              <Button
                variant="default"
                size="lg"
                onClick={props.onAction}
                style={{ animationDelay: "1500ms" }}
                className="motion-safe:animate-rise-in"
              >
                {step.action}
              </Button>
            )}
          </div>
        </div>
      )}
      {place === "inside" && (
        <div
          style={{ left: bounds.left + 24, top: bounds.top + 20 }}
          className="absolute w-64 -rotate-2"
        >
          <TourNote text={step.note} />
        </div>
      )}
    </div>
  );
};

const clamp = (value: number) => Math.min(1, Math.max(0, value));

const smooth = (value: number) => value * value * (3 - 2 * value);

const playGenie = (stage: HTMLElement, panel: HTMLElement) => {
  const stageBox = stage.getBoundingClientRect();
  const box = panel.getBoundingClientRect();
  const left = box.left - stageBox.left;
  const top = box.top - stageBox.top;
  const mouthTop = stageBox.height - GENIE_MOUTH_BOTTOM_PX;
  const travel = mouthTop - top;
  const stripHeight = box.height / GENIE_STRIPS;
  const ghost = document.createElement("div");
  ghost.setAttribute("aria-hidden", "true");
  ghost.className =
    "pointer-events-none absolute inset-x-0 top-0 overflow-hidden [&_*]:transition-none!";
  ghost.style.height = `${mouthTop}px`;
  const finished = Array.from({ length: GENIE_STRIPS }, (_strip, index) => {
    const strip = document.createElement("div");
    strip.className = "absolute origin-top-left overflow-hidden";
    strip.style.left = `${left}px`;
    strip.style.top = `${top + index * stripHeight}px`;
    strip.style.width = `${box.width}px`;
    strip.style.height = `${stripHeight + 1}px`;
    const copy = panel.cloneNode(true);
    if (copy instanceof HTMLElement) {
      copy.style.visibility = "visible";
      copy.style.width = `${box.width}px`;
      copy.style.translate = `0 ${-index * stripHeight}px`;
    }
    strip.append(copy);
    ghost.append(strip);
    return strip.animate(
      Array.from({ length: GENIE_FRAMES }, (_frame, frame) => {
        const time = frame / (GENIE_FRAMES - 1);
        const progress = 1 - smooth(time);
        const slide = smooth(clamp((progress - 0.2) / 0.8)) * travel;
        const depth = clamp(((index + 0.5) * stripHeight + slide) / travel);
        const pinch = smooth(clamp(progress / 0.45)) * smooth(depth);
        const width = box.width + (GENIE_MOUTH_PX - box.width) * pinch;
        const shift = (stageBox.width / 2 - GENIE_MOUTH_PX / 2 - left) * pinch;
        return { transform: `translate(${shift}px, ${slide}px) scaleX(${width / box.width})` };
      }),
      { duration: GENIE_MS, fill: "both" },
    ).finished;
  });
  stage.append(ghost);
  return { ghost, finished: Promise.all(finished) };
};

interface PanelProps {
  isOpen: boolean;
  children: ReactNode;
}

const TourPanel = (props: PanelProps) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const [hasOpened, setHasOpened] = useState(false);
  const [isSettled, setIsSettled] = useState(false);
  const isReduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const isOpen = props.isOpen;
  if (isOpen && !hasOpened) setHasOpened(true);
  useLayoutEffect(() => {
    const stage = stageRef.current;
    const sheet = sheetRef.current;
    if (!stage || !sheet) return;
    const fit = () => {
      sheet.style.zoom = "";
      sheet.style.zoom = String(
        Math.min(1, (stage.clientHeight - EDGE_PX - CONTROLS_PX) / sheet.offsetHeight),
      );
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [hasOpened]);
  useLayoutEffect(() => {
    const stage = stageRef.current;
    const panel = panelRef.current;
    if (!stage || !panel || isReduced) return;
    if (!isOpen) {
      const fade = panel.animate(
        { opacity: [1, 0] },
        { duration: PANEL_FADE_MS, fill: "forwards" },
      );
      fade.onfinish = () => {
        panel.style.visibility = "hidden";
        setIsSettled(false);
      };
      return () => fade.cancel();
    }
    const genie = playGenie(stage, panel);
    panel.style.visibility = "hidden";
    let isLive = true;
    void genie.finished.then(() => {
      if (!isLive) return;
      genie.ghost.remove();
      panel.style.visibility = "visible";
      setIsSettled(true);
    });
    return () => {
      isLive = false;
      genie.ghost.remove();
    };
  }, [isOpen, hasOpened, isReduced]);
  if (!hasOpened) return null;
  return (
    <div
      ref={stageRef}
      inert={!isOpen}
      style={{ paddingTop: EDGE_PX, paddingBottom: CONTROLS_PX }}
      className={cn(
        "absolute inset-0 grid place-items-center px-6",
        isOpen && "pointer-events-auto",
      )}
    >
      <div
        ref={panelRef}
        data-settled={isSettled || (isReduced && isOpen) ? "" : undefined}
        className={cn("group/panel w-full max-w-xl", isReduced && !isOpen && "invisible")}
      >
        <div ref={sheetRef}>{props.children}</div>
      </div>
    </div>
  );
};

interface SceneProps {
  note: string;
  isOpen: boolean;
  children: ReactNode;
}

const TourScene = (props: SceneProps) => {
  const [isShown, setIsShown] = useState(props.isOpen);
  if (props.isOpen && !isShown) setIsShown(true);
  return (
    <div
      inert={!props.isOpen}
      style={{ paddingBottom: CONTROLS_PX }}
      onTransitionEnd={(event) => {
        if (event.target === event.currentTarget && !props.isOpen) setIsShown(false);
      }}
      className={cn(
        "absolute inset-0 flex flex-col items-center gap-2 overflow-hidden rounded-[18px] px-6 pt-10 transition-opacity duration-500 ease-out motion-reduce:transition-none short:pt-4 starting:opacity-0",
        props.isOpen ? "pointer-events-auto delay-300" : "opacity-0",
        !isShown && "hidden",
      )}
    >
      <div aria-live="polite" className="-rotate-2">
        <TourNote text={props.note} />
      </div>
      <div className="flex min-h-0 w-full flex-1 flex-col font-sans text-sm">{props.children}</div>
    </div>
  );
};

interface Shown {
  step: number;
  bounds: Bounds;
}

const BOUNDS_KEYS = ["left", "top", "right", "bottom", "rootWidth", "rootHeight"] as const;

const MOVING_PROPERTIES = new Set(["transform", "translate", "scale", "width", "height"]);

const waitForRest = async (root: HTMLElement, overlay: HTMLElement) => {
  await new Promise(requestAnimationFrame);
  const moving = root
    .getAnimations({ subtree: true })
    .filter(
      (animation) =>
        !(animation instanceof CSSAnimation) &&
        animation.playState === "running" &&
        animation.effect instanceof KeyframeEffect &&
        animation.effect.getComputedTiming().endTime !== Infinity &&
        animation.effect
          .getKeyframes()
          .some((frame) => Object.keys(frame).some((key) => MOVING_PROPERTIES.has(key))) &&
        !overlay.contains(animation.effect.target),
    );
  if (moving.length === 0) return;
  await Promise.allSettled(moving.map((animation) => animation.finished));
  await waitForRest(root, overlay);
};

interface TourProps {
  steps: TourStep[];
  step: number;
  /** Changes when the page under the tour changes, so the tour finds its targets again. */
  watch: unknown;
  /** Plays the narration, which the steps follow. A phone only plays an element that a tap started. */
  voiceRef: RefObject<HTMLAudioElement | null>;
  isPaused: boolean;
  onPausedChange: (isPaused: boolean) => void;
  onStepChange: (step: number) => void;
  onClose: () => void;
  onAction: () => void;
}

export const Tour = (props: TourProps) => {
  const overlayRef = useRef<HTMLDivElement>(null);
  const voiceRef = props.voiceRef;
  const measuredRef = useRef(0);
  const [shown, setShown] = useState<Shown>();
  const isPaused = props.isPaused;
  const step = props.steps[props.step];

  const clearMarks = (root: HTMLElement) => {
    for (const lit of root.querySelectorAll("[data-tour-target]"))
      lit.removeAttribute("data-tour-target");
    for (const pushed of root.querySelectorAll<HTMLElement>("[data-tour-pushed]")) {
      pushed.removeAttribute("data-tour-pushed");
      pushed.style.removeProperty("translate");
    }
  };
  const measure = useEffectEvent(async () => {
    const overlay = overlayRef.current;
    const root = overlay?.parentElement;
    if (!overlay || !root) return;
    const zoom = root.querySelector<HTMLElement>("[data-tour-zoom]");
    clearMarks(root);
    const targets = step.getTargets(root);
    for (const target of targets) target.setAttribute("data-tour-target", "");
    const isZoomed = step.isZoomed && targets.length > 0;
    zoom?.toggleAttribute("data-tour-dim", isZoomed);
    const scroller = zoom?.parentElement;
    if (zoom && scroller) {
      const applied = zoom.style.transform;
      zoom.style.transition = "none";
      zoom.style.transform = "";
      const plain = getBounds(targets);
      const base = zoom.getBoundingClientRect();
      const view = scroller.getBoundingClientRect();
      const pointX = plain.left - base.left;
      const pointY = (plain.top + plain.bottom) / 2 - base.top;
      const noteRoom =
        BRACE_PX + 22 + getNoteHeight(step.note, Math.min(NOTE_PX, view.width - 2 * EDGE_PX));
      const zoomBy = Math.min(
        Math.max(
          1,
          Math.min(ZOOM, (view.width - 2 * (plain.left - view.left)) / (plain.right - plain.left)),
        ),
        Math.max(
          LEAST_ZOOM,
          (view.height - CONTROLS_PX - noteRoom - EDGE_PX) / (plain.bottom - plain.top),
        ),
      );
      const halfHeight = (zoomBy * (plain.bottom - plain.top)) / 2;
      const middle = Math.max(
        halfHeight + EDGE_PX,
        Math.min(view.height * 0.4, view.height - CONTROLS_PX - noteRoom - halfHeight),
      );
      zoom.style.transform = applied;
      zoom.getBoundingClientRect();
      zoom.style.transition = "";
      zoom.style.transform = isZoomed
        ? `translate(${pointX * (1 - zoomBy)}px, ${view.top + middle - base.top - zoomBy * pointY}px) scale(${zoomBy})`
        : "";
      const room = noteRoom / (zoomBy * (targets.at(0)?.currentCSSZoom ?? 1));
      if (isZoomed && step.place === "below")
        for (
          let pushed = targets.at(-1)?.nextElementSibling;
          pushed instanceof HTMLElement;
          pushed = pushed.nextElementSibling
        ) {
          pushed.setAttribute("data-tour-pushed", "");
          pushed.style.translate = `0 ${room}px`;
        }
    }
    const measured = ++measuredRef.current;
    await waitForRest(root, overlay);
    if (measured !== measuredRef.current) return;
    if (targets.length === 0) return setShown(undefined);
    const found = getBounds(targets);
    const frame = root.getBoundingClientRect();
    const bounds = {
      left: Math.round(found.left - frame.left),
      top: Math.round(found.top - frame.top),
      right: Math.round(Math.min(found.right - frame.left, frame.width - EDGE_PX)),
      bottom: Math.round(found.bottom - frame.top),
      rootWidth: Math.round(frame.width),
      rootHeight: Math.round(frame.height),
    };
    setShown((current) =>
      current?.step === props.step &&
      BOUNDS_KEYS.every((key) => current.bounds[key] === bounds[key])
        ? current
        : { step: props.step, bounds },
    );
  });
  useLayoutEffect(() => {
    void measure();
  }, [props.step, props.watch]);
  useEffect(() => {
    const root = overlayRef.current?.parentElement;
    if (!root) return;
    const observer = new ResizeObserver(() => void measure());
    observer.observe(root);
    return () => {
      observer.disconnect();
      measuredRef.current += 1;
      const zoom = root.querySelector<HTMLElement>("[data-tour-zoom]");
      zoom?.style.removeProperty("transform");
      zoom?.removeAttribute("data-tour-dim");
      clearMarks(root);
    };
  }, []);
  useEffect(() => {
    overlayRef.current?.focus({ preventScroll: true });
  }, []);
  const handleKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === "Escape") props.onClose();
  });
  useEffect(() => {
    addEventListener("keydown", handleKey, true);
    return () => removeEventListener("keydown", handleKey, true);
  }, []);
  const followVoice = useEffectEvent((voice: HTMLAudioElement) => {
    if (voice.paused) return;
    const spoken = props.steps.findLastIndex((found) => found.startsAt <= voice.currentTime);
    if (spoken !== props.step) props.onStepChange(spoken);
  });
  const handleStop = useEffectEvent(() => props.onPausedChange(true));
  useEffect(() => {
    const voice = voiceRef.current;
    if (!voice) return;
    const follow = () => followVoice(voice);
    voice.addEventListener("timeupdate", follow);
    voice.addEventListener("ended", handleStop);
    voice.addEventListener("error", handleStop);
    return () => {
      voice.removeEventListener("timeupdate", follow);
      voice.removeEventListener("ended", handleStop);
      voice.removeEventListener("error", handleStop);
    };
  }, [voiceRef]);
  const seek = (seconds: number) => {
    const voice = voiceRef.current;
    if (voice) {
      const hasEnded = voice.ended;
      voice.currentTime = seconds;
      if (hasEnded) {
        void voice.play().catch(() => props.onPausedChange(true));
        props.onPausedChange(false);
      }
    }
    props.onStepChange(props.steps.findLastIndex((found) => found.startsAt <= seconds));
  };

  return (
    <div
      ref={overlayRef}
      role="dialog"
      aria-modal
      aria-label="Tour"
      tabIndex={-1}
      className="pointer-events-none absolute inset-0 z-20 outline-none"
    >
      <div
        aria-hidden
        className={cn(
          "absolute inset-0 rounded-[18px] bg-card transition-opacity duration-300 ease-out motion-reduce:transition-none",
          props.steps[props.step].place !== "center" && "opacity-0",
        )}
      />
      {props.steps.map(
        (innerStep, index) =>
          innerStep.panel && (
            <TourPanel key={innerStep.startsAt} isOpen={props.step === index}>
              {innerStep.panel}
            </TourPanel>
          ),
      )}
      {props.steps.map(
        (innerStep, index) =>
          innerStep.scene &&
          props.step >= index - SCENE_LEAD_STEPS && (
            <TourScene key={innerStep.startsAt} note={innerStep.note} isOpen={props.step === index}>
              {innerStep.scene}
            </TourScene>
          ),
      )}
      <div aria-hidden className="absolute inset-0 overflow-hidden rounded-[18px]">
        {props.steps.map(
          (innerStep, index) =>
            innerStep.sticker && (
              <TourSticker
                key={innerStep.startsAt}
                sticker={innerStep.sticker}
                isShown={
                  props.step === index &&
                  (innerStep.place !== "below" ||
                    (shown?.step === index &&
                      getStickerTop(innerStep.note, shown.bounds) <=
                        shown.bounds.rootHeight - CONTROLS_PX - LEAST_STICKER_PX))
                }
                top={
                  innerStep.place === "below" && shown?.step === index
                    ? getStickerTop(innerStep.note, shown.bounds)
                    : undefined
                }
              />
            ),
        )}
      </div>
      {shown && (
        <div
          key={`${shown.step} ${shown.bounds.left} ${shown.bounds.top}`}
          inert={shown.step !== props.step}
          className={cn(
            "transition-opacity duration-150 ease-out motion-reduce:transition-none starting:opacity-0",
            shown.step !== props.step && "opacity-0",
            shown.step === props.step &&
              props.steps[shown.step].place === "center" &&
              "delay-200 duration-500",
          )}
        >
          <TourCallout
            step={props.steps[shown.step]}
            bounds={shown.bounds}
            onAction={props.onAction}
          />
        </div>
      )}
      <TourControls
        voiceRef={voiceRef}
        chapters={props.steps.map((innerStep) => ({
          title: innerStep.chapter,
          startsAt: innerStep.startsAt,
        }))}
        step={props.step}
        isPaused={isPaused}
        onToggle={() => {
          const voice = voiceRef.current;
          if (isPaused && voice?.error) voice.load();
          if (isPaused) void voice?.play().catch(() => props.onPausedChange(true));
          else voice?.pause();
          props.onPausedChange(!isPaused);
        }}
        onPrevious={() => seek(props.steps[props.step - 1].startsAt)}
        onNext={() => seek(props.steps[props.step + 1].startsAt)}
        onSeek={seek}
        onClose={props.onClose}
        className="pointer-events-auto absolute inset-x-0 bottom-0"
      />
    </div>
  );
};
