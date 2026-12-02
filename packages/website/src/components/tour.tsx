import { CaretLeft, CaretRight, X } from "@phosphor-icons/react";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";

const ZOOM = 1.5;
const BRACE_PX = 18;
const NOTE_PX = 250;
const SIDE_ROOM_PX = 210;
const EDGE_PX = 12;
const WRITE_DELAY_MS = 450;
const LETTER_MS = 26;

export interface TourStep {
  note: string;
  voice: string;
  place: "beside" | "before" | "inside";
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
}

const TourNote = (props: NoteProps) => {
  const words = props.text.split(" ");
  return (
    <p className="rounded-lg bg-card font-hand text-2xl/[1.15] text-foreground shadow-[0_0_12px_10px_var(--card)]">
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

interface MarkProps {
  path: string;
  width: number;
  height: number;
  left: number;
  top: number;
}

const TourMark = (props: MarkProps) => (
  <svg
    aria-hidden
    width={props.width}
    height={props.height}
    style={{ left: props.left, top: props.top }}
    className="absolute overflow-visible fill-none stroke-muted-foreground stroke-2"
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
}

const TourCallout = (props: CalloutProps) => {
  const bounds = props.bounds;
  const step = props.step;
  const place =
    step.place !== "beside"
      ? step.place
      : bounds.rootWidth - bounds.right >= SIDE_ROOM_PX
        ? "beside"
        : "below";
  const width = bounds.right - bounds.left;
  const height = bounds.bottom - bounds.top;
  return (
    <div aria-live="polite">
      {place === "beside" && (
        <>
          <TourMark
            path={getUprightBrace(height + 8)}
            width={BRACE_PX}
            height={height + 8}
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
          <TourMark
            path={getFlatBrace(width)}
            width={width}
            height={BRACE_PX}
            left={bounds.left}
            top={bounds.bottom + 6}
          />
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
          <TourMark
            path="M2,4C16,2 30,8 40,22M31,19L40,22L42,12"
            width={44}
            height={26}
            left={bounds.left - 52}
            top={bounds.top + 44}
          />
          <div
            style={{ right: bounds.rootWidth - bounds.left + 56, top: bounds.top + 16 }}
            className="absolute w-48 -rotate-2 text-right"
          >
            <TourNote text={step.note} />
          </div>
        </>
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
}

export const Tour = (props: TourProps) => {
  const overlayRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const voiceRef = useRef<HTMLAudioElement>(null);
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
        zoom.style.transform = `translate(${pointX * (1 - ZOOM)}px, ${view.top + view.height * 0.42 - base.top - ZOOM * pointY}px) scale(${ZOOM})`;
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
    root.addEventListener("transitionend", measure);
    return () => {
      observer.disconnect();
      root.removeEventListener("transitionend", measure);
      const zoom = root.querySelector<HTMLElement>("[data-tour-zoom]");
      zoom?.style.removeProperty("transform");
      zoom?.removeAttribute("data-tour-dim");
      for (const lit of root.querySelectorAll("[data-tour-target]"))
        lit.removeAttribute("data-tour-target");
    };
  }, []);
  useEffect(() => {
    nextRef.current?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    void voiceRef.current?.play().catch(() => undefined);
  }, [props.step]);

  return (
    <div
      ref={overlayRef}
      onKeyDown={(event) => event.key === "Escape" && props.onClose()}
      className="pointer-events-none absolute inset-0 z-20"
    >
      {bounds && <TourCallout key={props.step} step={step} bounds={bounds} />}
      <audio
        ref={voiceRef}
        src={step.voice}
        onEnded={() => (isLast ? props.onClose() : props.onStepChange(props.step + 1))}
      />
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
          onClick={() => (isLast ? props.onClose() : props.onStepChange(props.step + 1))}
          className={cn(isLast && "text-foreground")}
        >
          {isLast ? <X /> : <CaretRight />}
        </Button>
      </div>
    </div>
  );
};
