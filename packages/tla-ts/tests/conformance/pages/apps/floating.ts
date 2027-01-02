import {
  arrow,
  autoUpdate,
  computePosition,
  flip,
  hide,
  offset,
  shift,
  size,
  type Placement,
} from "@floating-ui/dom";

const inner = document.getElementById("inner");
const spots: { at: [number, number]; placement: Placement }[] = [
  { at: [4, 4], placement: "top" },
  { at: [200, 90], placement: "right-start" },
  { at: [120, 160], placement: "bottom-end" },
  { at: [420, 300], placement: "left" },
];

for (const spot of spots) {
  const anchor = document.createElement("button");
  anchor.className = "anchor";
  anchor.textContent = spot.placement;
  anchor.style.left = `${spot.at[0]}px`;
  anchor.style.top = `${spot.at[1]}px`;
  const tip = document.createElement("div");
  tip.className = "tip";
  tip.textContent = `A tip at the ${spot.placement}`;
  const mark = document.createElement("div");
  mark.className = "arrow";
  tip.append(mark);
  inner?.append(anchor, tip);
  autoUpdate(anchor, tip, async () => {
    const found = await computePosition(anchor, tip, {
      placement: spot.placement,
      middleware: [
        offset(10),
        flip(),
        shift({ padding: 4 }),
        size({
          apply: (state) => {
            state.elements.floating.style.maxWidth = `${Math.max(80, state.availableWidth)}px`;
          },
        }),
        arrow({ element: mark }),
        hide(),
      ],
    });
    tip.style.transform = `translate(${found.x}px, ${found.y}px)`;
    tip.dataset.placement = found.placement;
    tip.style.visibility =
      found.middlewareData.hide?.referenceHidden === true ? "hidden" : "visible";
    mark.style.left = `${found.middlewareData.arrow?.x ?? 0}px`;
    mark.style.top = `${found.middlewareData.arrow?.y ?? 0}px`;
  });
  anchor.addEventListener("click", () => document.getElementById("pane")?.scrollBy(40, 60));
}
