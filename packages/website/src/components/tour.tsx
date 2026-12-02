import { CaretLeft, CaretRight, X } from "@phosphor-icons/react";
import { AnimatePresence, motion } from "motion/react";
import { getStroke } from "perfect-freehand";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";

const ZOOM = 1.5;
const BRACE_PX = 18;
const NOTE_PX = 250;
const SIDE_ROOM_PX = 210;
const NARROW_PX = 560;
const EDGE_PX = 12;
const WRITE_DELAY_MS = 650;
const INK_POINTS = 48;
const TRAVEL_MS = 520;
const DRAW_MS = 560;
const TRAVEL_EASE = "cubic-bezier(0.3, 1, 0.4, 1)";
const ARROW = "M2,4C16,2 30,8 40,22L30,19L40,22L42,11";
const LETTER_MS = 26;

export interface TourStep {
  note: string;
  voice: string;
  place: "beside" | "below" | "before" | "inside" | "center";
  /** A heading over the note, on a step placed in the centre. */
  title?: string;
  /** The label of a button that ends the tour. */
  action?: string;
  isZoomed: boolean;
  getTargets: (root: HTMLElement) => Element[];
  /** What the cursor clicks to reach this step. */
  getClick?: (root: HTMLElement) => Element | null | undefined;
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
        "rounded-lg bg-card font-hand text-2xl/[1.15] text-foreground shadow-[0_0_12px_10px_var(--card)]",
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

const moveCursor = (cursor: HTMLElement, x: number, y: number, isGliding: boolean) => {
  cursor.style.transition = isGliding ? `transform ${TRAVEL_MS}ms ${TRAVEL_EASE}` : "none";
  cursor.style.transform = `translate(${x}px, ${y}px)`;
};

interface InkProps {
  path: string;
  left: number;
  top: number;
  cursorRef: RefObject<HTMLDivElement | null>;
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
  const [drawnCount, setDrawnCount] = useState(0);
  const cursorRef = props.cursorRef;
  const left = props.left;
  const top = props.top;
  useEffect(() => {
    const cursor = cursorRef.current;
    if (!cursor || matchMedia("(prefers-reduced-motion: reduce)").matches)
      return setDrawnCount(points.length);
    const held = getComputedStyle(cursor).transform;
    for (const flight of cursor.getAnimations()) flight.cancel();
    cursor.style.transition = "none";
    cursor.style.transform = held;
    cursor.getBoundingClientRect();
    moveCursor(cursor, left + points[0][0], top + points[0][1], true);
    let startedAt: number | undefined = undefined;
    let frame = requestAnimationFrame(function draw(now) {
      startedAt ??= now;
      const progress = Math.min(1, Math.max(0, (now - startedAt - TRAVEL_MS) / DRAW_MS));
      const count = Math.round(progress * points.length);
      if (count > 0) {
        setDrawnCount(count);
        moveCursor(cursor, left + points[count - 1][0], top + points[count - 1][1], false);
      }
      if (progress < 1) frame = requestAnimationFrame(draw);
    });
    return () => cancelAnimationFrame(frame);
  }, [points, left, top, cursorRef]);
  return (
    <svg
      aria-hidden
      style={{ left, top }}
      className="absolute size-px overflow-visible fill-muted-foreground"
    >
      <path d={getInk(points.slice(0, drawnCount))} />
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

interface CalloutProps {
  step: TourStep;
  bounds: Bounds;
  cursorRef: RefObject<HTMLDivElement | null>;
  onAction: () => void;
}

const TourCallout = (props: CalloutProps) => {
  const bounds = props.bounds;
  const step = props.step;
  const isNarrow = bounds.rootWidth < NARROW_PX;
  const place =
    step.place === "beside"
      ? bounds.rootWidth - bounds.right >= SIDE_ROOM_PX
        ? "beside"
        : "below"
      : step.place === "before" && isNarrow
        ? "below"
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
          <TourInk
            path={ARROW}
            left={bounds.left - 52}
            top={bounds.top + 44}
            cursorRef={props.cursorRef}
          />
          <div
            style={{ right: bounds.rootWidth - bounds.left + 56, top: bounds.top + 16 }}
            className="absolute w-48 -rotate-2 text-right"
          >
            <TourNote text={step.note} />
          </div>
        </>
      )}
      {place === "center" && (
        <div className="pointer-events-auto absolute inset-0 grid place-items-center rounded-[18px] bg-card/90 px-6">
          <div className="flex max-w-md flex-col items-center gap-6 text-center">
            <div className="flex flex-col items-center gap-3">
              <p className="font-pixel text-4xl text-foreground">{step.title}</p>
              <p className="text-lg text-pretty text-muted-foreground">{step.note}</p>
            </div>
            {step.action && (
              <Button variant="primary" onClick={props.onAction} className="h-10 px-4 text-base">
                {step.action}
              </Button>
            )}
          </div>
        </div>
      )}
      {place === "inside" && (
        <div
          style={{ left: bounds.left + 24, top: bounds.top + 20 }}
          className="absolute w-56 -rotate-2"
        >
          <TourNote text={step.note} />
        </div>
      )}
    </div>
  );
};

interface TourProps {
  steps: TourStep[];
  step: number;
  /** Changes when the page under the tour changes, so the tour finds its targets again. */
  watch: unknown;
  onStepChange: (step: number) => void;
  onClose: () => void;
  onAction: () => void;
}

export const Tour = (props: TourProps) => {
  const overlayRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const voiceRef = useRef<HTMLAudioElement>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  const [bounds, setBounds] = useState<Bounds | undefined>(undefined);
  const step = props.steps[props.step];
  const isLast = props.step === props.steps.length - 1;

  const measure = useEffectEvent(() => {
    const root = overlayRef.current?.parentElement;
    if (!root) return;
    const zoom = root.querySelector<HTMLElement>("[data-tour-zoom]");
    for (const lit of root.querySelectorAll("[data-tour-target]"))
      lit.removeAttribute("data-tour-target");
    const targets = step.getTargets(root);
    for (const target of targets) target.setAttribute("data-tour-target", "");
    zoom?.toggleAttribute("data-tour-dim", step.isZoomed && targets.length > 0);
    const scroller = zoom?.parentElement;
    const shown = zoom?.style.transform ?? "";
    if (zoom && scroller) {
      zoom.style.transition = "none";
      zoom.style.transform = "";
      if (step.isZoomed && targets.length > 0) {
        const plain = getBounds(targets);
        const base = zoom.getBoundingClientRect();
        const view = scroller.getBoundingClientRect();
        const pointX = plain.left - base.left;
        const pointY = (plain.top + plain.bottom) / 2 - base.top;
        const zoomBy = Math.max(
          1,
          Math.min(ZOOM, (view.width - 2 * pointX) / (plain.right - plain.left)),
        );
        zoom.style.transform = `translate(${pointX * (1 - zoomBy)}px, ${view.top + view.height * 0.42 - base.top - zoomBy * pointY}px) scale(${zoomBy})`;
      }
    }
    const found = targets.length > 0 ? getBounds(targets) : undefined;
    if (zoom) {
      const next = zoom.style.transform;
      zoom.style.transform = shown;
      zoom.getBoundingClientRect();
      zoom.style.transition = "";
      zoom.style.transform = next;
    }
    const frame = root.getBoundingClientRect();
    setBounds(
      found && {
        left: found.left - frame.left,
        top: found.top - frame.top,
        right: Math.min(found.right - frame.left, frame.width - EDGE_PX),
        bottom: found.bottom - frame.top,
        rootWidth: frame.width,
      },
    );
  });
  useLayoutEffect(() => {
    measure();
  }, [props.step, props.watch]);
  useEffect(() => {
    const root = overlayRef.current?.parentElement;
    if (!root) return;
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    const measureResized = (event: TransitionEvent) => {
      if (event.propertyName === "width") measure();
    };
    root.addEventListener("transitionend", measureResized);
    return () => {
      observer.disconnect();
      root.removeEventListener("transitionend", measureResized);
      const zoom = root.querySelector<HTMLElement>("[data-tour-zoom]");
      zoom?.style.removeProperty("transform");
      zoom?.removeAttribute("data-tour-dim");
      for (const lit of root.querySelectorAll("[data-tour-target]"))
        lit.removeAttribute("data-tour-target");
    };
  }, []);
  useEffect(() => {
    nextRef.current?.focus({ preventScroll: true });
    const root = overlayRef.current?.parentElement;
    if (root && cursorRef.current) moveCursor(cursorRef.current, root.clientWidth - 42, 24, false);
  }, []);
  const advance = (next: number) => {
    const root = overlayRef.current?.parentElement;
    const cursor = cursorRef.current;
    const target = root && props.steps[next].getClick?.(root);
    if (!root || !cursor || !target || matchMedia("(prefers-reduced-motion: reduce)").matches)
      return props.onStepChange(next);
    const frame = root.getBoundingClientRect();
    const box = target.getBoundingClientRect();
    const landing = `translate(${box.left + box.width / 2 - frame.left}px, ${box.top + box.height / 2 - frame.top}px)`;
    const flight = cursor.animate(
      [{ transform: getComputedStyle(cursor).transform }, { transform: landing }],
      { duration: TRAVEL_MS, easing: TRAVEL_EASE, fill: "forwards" },
    );
    flight.onfinish = () => {
      cursor.firstElementChild?.animate([{ scale: 1 }, { scale: 0.8 }, { scale: 1 }], 180);
      props.onStepChange(next);
    };
  };
  useEffect(() => {
    void voiceRef.current?.play().catch(() => undefined);
  }, [props.step]);

  return (
    <div
      ref={overlayRef}
      onKeyDown={(event) => event.key === "Escape" && props.onClose()}
      className="pointer-events-none absolute inset-0 z-20"
    >
      <AnimatePresence mode="wait">
        {bounds && (
          <motion.div
            key={props.step}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15, ease: "easeOut" }}
          >
            <TourCallout
              step={step}
              bounds={bounds}
              cursorRef={cursorRef}
              onAction={props.onAction}
            />
          </motion.div>
        )}
      </AnimatePresence>
      <div ref={cursorRef} aria-hidden className="absolute top-0 left-0 z-10 motion-reduce:hidden">
        <svg
          viewBox="0 0 24 24"
          className="size-6 -translate-x-[5px] -translate-y-[3px] drop-shadow-[0_1px_2px_rgb(0_0_0/0.45)]"
        >
          <path
            d="M5.2 2.6v17.9l4.5-4.3 3.2 7.3 2.9-1.3-3.2-7.2h6.2z"
            strokeWidth={1.3}
            strokeLinejoin="round"
            className="fill-black stroke-white"
          />
        </svg>
      </div>
      <audio ref={voiceRef} src={step.voice} onEnded={() => !isLast && advance(props.step + 1)} />
      <div
        role="group"
        aria-label="Tour"
        className="pointer-events-auto absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-xl bg-card p-1 shadow-raised"
      >
        <Button
          size="icon"
          aria-label="Previous step"
          disabled={props.step === 0}
          onClick={() => props.onStepChange(props.step - 1)}
        >
          <CaretLeft />
        </Button>
        <span className="px-1.5 text-xs text-muted-foreground tabular-nums">
          {props.step + 1} / {props.steps.length}
        </span>
        <Button
          ref={nextRef}
          size="icon"
          aria-label={isLast ? "Finish the tour" : "Next step"}
          onClick={() => (isLast ? props.onClose() : advance(props.step + 1))}
          className={cn(isLast && "text-foreground")}
        >
          {isLast ? <X /> : <CaretRight />}
        </Button>
      </div>
    </div>
  );
};
