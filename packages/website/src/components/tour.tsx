import { IconChevronSm, IconX } from "@pierre/icons";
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
import { ToolbarButton, ToolbarRoot } from "@/components/ui/toolbar";
import { PlayPauseIcon } from "./play-pause-icon";
import { VolumeIcon } from "./volume-icon";

const ZOOM = 1.5;
const BRACE_PX = 18;
const NOTE_PX = 300;
const NOTE_LETTER_PX = 11;
const NOTE_LINE_PX = 32;
const BOARD_ROOM_PX = 150;
const EDGE_PX = 12;
const WRITE_DELAY_MS = 150;
const INK_POINTS = 48;
const DRAW_MS = 560;
const GENIE_MS = 520;
const GENIE_STRIPS = 40;
const GENIE_FRAMES = 24;
const GENIE_MOUTH_PX = 36;
const GENIE_MOUTH_BOTTOM_PX = 44;
const ARROW = "M42,30C28,33 13,25 10,4L3,14L10,4L19,11";
const LETTER_MS = 26;

interface Sticker {
  src: string;
  width: number;
  height: number;
  note: string;
}

export interface TourStep {
  note: string;
  /** The second of the narration at which the step starts. */
  startsAt: number;
  place: "below" | "before" | "inside" | "center";
  /** A heading over the note, on a step placed in the centre. */
  title?: string;
  /** The note with its links, on a step placed in the centre. */
  summary?: ReactNode;
  /** A panel that a step placed in the centre opens in place of its heading and note. */
  panel?: ReactNode;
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
}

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
}

const TourBrace = (props: BraceProps) => (
  <svg
    aria-hidden
    style={{ left: props.left, top: props.top }}
    className="absolute size-px overflow-visible fill-none stroke-muted-foreground stroke-2"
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

interface StickerProps {
  sticker: Sticker;
  isShown: boolean;
}

const TourSticker = (props: StickerProps) => (
  <div
    className={cn(
      "absolute bottom-12 left-0 flex items-center gap-1 transition-[translate,rotate] duration-500 ease-[cubic-bezier(0.3,1.3,0.5,1)] motion-reduce:transition-none starting:-translate-x-full starting:-rotate-12",
      !props.isShown &&
        "-translate-x-full -rotate-12 duration-300 ease-[cubic-bezier(0.645,0.045,0.355,1)]",
    )}
  >
    <img
      src={props.sticker.src}
      width={props.sticker.width}
      height={props.sticker.height}
      alt=""
      className="-ml-3 h-auto w-28 rotate-6 sm:w-40"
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

interface CalloutProps {
  step: TourStep;
  bounds: Bounds;
  onAction: () => void;
}

const TourCallout = (props: CalloutProps) => {
  const bounds = props.bounds;
  const step = props.step;
  const place =
    step.place === "before" && bounds.rootWidth - bounds.right >= BOARD_ROOM_PX
      ? "beside"
      : step.place;
  const width = bounds.right - bounds.left;
  const height = bounds.bottom - bounds.top;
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
      {place === "below" && (
        <>
          <TourBrace path={getFlatBrace(width)} left={bounds.left} top={bounds.bottom + 6} />
          <div
            style={{
              left: Math.max(
                EDGE_PX,
                Math.min(
                  bounds.left + width / 2 - NOTE_PX / 2,
                  bounds.rootWidth - NOTE_PX - EDGE_PX,
                ),
              ),
              top: bounds.bottom + BRACE_PX + 12,
              width: NOTE_PX,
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
            style={{ left: bounds.left + 60, top: bounds.bottom + 18, width: width - 64 }}
            className="absolute -rotate-2"
          >
            <TourNote text={step.note} />
          </div>
        </>
      )}
      {place === "center" && !step.panel && (
        <div className="pointer-events-auto absolute inset-0 grid place-items-center px-6">
          <div className="flex max-w-md flex-col items-center gap-6 text-center">
            <div className="flex flex-col items-center gap-3">
              <p className="font-pixel text-4xl text-foreground">{step.title}</p>
              <p className="text-lg text-pretty text-muted-foreground">
                {step.summary ?? step.note}
              </p>
            </div>
            {step.action && (
              <Button variant="default" size="lg" onClick={props.onAction}>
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

const playGenie = (stage: HTMLElement, panel: HTMLElement, isOpening: boolean) => {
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
        const progress = isOpening ? 1 - smooth(time) : smooth(time);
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
  const [hasOpened, setHasOpened] = useState(false);
  const [isSettled, setIsSettled] = useState(false);
  const isReduced = useMediaQuery("(prefers-reduced-motion: reduce)");
  const isOpen = props.isOpen;
  if (isOpen && !hasOpened) setHasOpened(true);
  useLayoutEffect(() => {
    const stage = stageRef.current;
    const panel = panelRef.current;
    if (!stage || !panel || isReduced) return;
    const genie = playGenie(stage, panel, isOpen);
    panel.style.visibility = "hidden";
    let isLive = true;
    void genie.finished.then(() => {
      if (!isLive) return;
      genie.ghost.remove();
      if (isOpen) panel.style.visibility = "visible";
      setIsSettled(isOpen);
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
        {props.children}
      </div>
    </div>
  );
};

interface Shown {
  step: number;
  bounds: Bounds;
}

const BOUNDS_KEYS = ["left", "top", "right", "bottom", "rootWidth"] as const;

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
  const nextRef = useRef<HTMLButtonElement>(null);
  const voiceRef = props.voiceRef;
  const measuredRef = useRef(0);
  const [shown, setShown] = useState<Shown>();
  const [isMuted, setIsMuted] = useState(false);
  const isPaused = props.isPaused;
  const step = props.steps[props.step];
  const isLast = props.step === props.steps.length - 1;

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
      const zoomBy = Math.max(
        1,
        Math.min(ZOOM, (view.width - 2 * (plain.left - view.left)) / (plain.right - plain.left)),
      );
      zoom.style.transform = applied;
      zoom.getBoundingClientRect();
      zoom.style.transition = "";
      zoom.style.transform = isZoomed
        ? `translate(${pointX * (1 - zoomBy)}px, ${view.top + view.height * 0.4 - base.top - zoomBy * pointY}px) scale(${zoomBy})`
        : "";
      const room =
        (BRACE_PX + 22 + Math.ceil((step.note.length * NOTE_LETTER_PX) / NOTE_PX) * NOTE_LINE_PX) /
        (zoomBy * (targets.at(0)?.currentCSSZoom ?? 1));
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
    nextRef.current?.focus({ preventScroll: true });
  }, []);
  const followVoice = useEffectEvent((voice: HTMLAudioElement) => {
    if (voice.paused) return;
    const spoken = props.steps.findLastIndex((found) => found.startsAt <= voice.currentTime);
    if (spoken !== props.step) props.onStepChange(spoken);
  });
  useEffect(() => {
    const voice = voiceRef.current;
    if (!voice) return;
    const follow = () => followVoice(voice);
    voice.addEventListener("timeupdate", follow);
    return () => voice.removeEventListener("timeupdate", follow);
  }, [voiceRef]);
  const showStep = (next: number) => {
    const voice = voiceRef.current;
    if (voice) voice.currentTime = props.steps[next].startsAt;
    props.onStepChange(next);
  };

  return (
    <div
      ref={overlayRef}
      onKeyDown={(event) => event.key === "Escape" && props.onClose()}
      className="pointer-events-none absolute inset-0 z-20"
    >
      <div
        aria-hidden
        className={cn(
          "absolute inset-0 rounded-[18px] bg-card/90 transition-opacity duration-150 ease-out motion-reduce:transition-none",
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
      <div aria-hidden className="absolute inset-0 overflow-hidden rounded-[18px]">
        {props.steps.map(
          (innerStep, index) =>
            innerStep.sticker && (
              <TourSticker
                key={innerStep.startsAt}
                sticker={innerStep.sticker}
                isShown={props.step === index}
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
              "delay-500 duration-700",
          )}
        >
          <TourCallout
            step={props.steps[shown.step]}
            bounds={shown.bounds}
            onAction={props.onAction}
          />
        </div>
      )}
      <ToolbarRoot
        label="Tour"
        orientation="horizontal"
        className="pointer-events-auto absolute bottom-3 left-1/2 -translate-x-1/2"
      >
        <ToolbarButton
          label="Previous step"
          isDisabled={props.step === 0}
          onClick={() => {
            voiceRef.current?.pause();
            props.onPausedChange(true);
            showStep(props.step - 1);
          }}
        >
          <IconChevronSm className="rotate-90" />
        </ToolbarButton>
        <ToolbarButton
          label={isPaused ? "Play" : "Pause"}
          onClick={() => {
            if (isPaused) void voiceRef.current?.play().catch(() => undefined);
            else voiceRef.current?.pause();
            props.onPausedChange(!isPaused);
          }}
        >
          <PlayPauseIcon isPaused={isPaused} />
        </ToolbarButton>
        <ToolbarButton
          label={isMuted ? "Turn the sound on" : "Turn the sound off"}
          onClick={() => {
            if (voiceRef.current) voiceRef.current.muted = !isMuted;
            setIsMuted(!isMuted);
          }}
        >
          <VolumeIcon isMuted={isMuted} />
        </ToolbarButton>
        <span className="px-1.5 text-xs whitespace-nowrap tabular-nums">
          {props.step + 1} / {props.steps.length}
        </span>
        <ToolbarButton
          ref={nextRef}
          label={isLast ? "Finish the tour" : "Next step"}
          onClick={() => (isLast ? props.onClose() : showStep(props.step + 1))}
          className={cn(isLast && "text-foreground")}
        >
          {isLast ? <IconX /> : <IconChevronSm className="-rotate-90" />}
        </ToolbarButton>
      </ToolbarRoot>
    </div>
  );
};
