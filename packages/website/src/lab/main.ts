import { MAZE_MAP } from "@/components/maze-scene";
import { add, find, type Figure, makeLab, type Variant } from "./core";
import { DRAWN } from "./drawn";
import { THREE } from "./three";

const VARIANTS: Variant[] = [...THREE, ...DRAWN];
const lab = makeLab();
const stage = find(document.body, "#stage");
const title = find(document.body, "#title");
const words = find(document.body, "#line");
const strip = find(document.body, "#strip");
const keep = find(document.body, "#keep");
const kept = find(document.body, "#kept");
const KEPT = "maze-lab-kept";
const load = (): number[] => {
  try {
    return JSON.parse(localStorage.getItem(KEPT) ?? "[]");
  } catch {
    return [];
  }
};
let liked = load();
let current = 0;
let figure: Figure | undefined;

const mark = () => {
  for (const [index, button] of [...strip.children].entries()) {
    button.setAttribute("aria-pressed", String(index === current));
    button.toggleAttribute("data-kept", liked.includes(index + 1));
  }
  keep.setAttribute("aria-pressed", String(liked.includes(current + 1)));
  keep.textContent = liked.includes(current + 1) ? "♥ Kept" : "♡ Keep";
  kept.textContent = liked.length > 0 ? `Kept: ${liked.join(", ")}` : "";
};
const show = (index: number) => {
  current = (index + VARIANTS.length) % VARIANTS.length;
  figure?.leave?.();
  const variant = VARIANTS[current];
  stage.replaceChildren();
  stage.className = variant.isDark ? "dark" : "";
  stage.style.background = variant.paper ?? "";
  title.textContent = `${current + 1}. ${variant.name}`;
  words.textContent = variant.line;
  history.replaceState(null, "", `#${current + 1}`);
  lab.aimed = undefined;
  lab.replay();
  figure = variant.make(stage, lab);
  strip.children[current]?.scrollIntoView({ block: "nearest", inline: "center" });
  mark();
};
for (const [index, variant] of VARIANTS.entries()) {
  const button = add(strip, `<button type="button">${index + 1}</button>`);
  button.title = variant.name;
  button.addEventListener("click", () => show(index));
}
find(document.body, "#next").addEventListener("click", () => show(current + 1));
find(document.body, "#prev").addEventListener("click", () => show(current - 1));
find(document.body, "#replay").addEventListener("click", () => lab.replay());
find(document.body, "#reset").addEventListener("click", () => lab.setMap(MAZE_MAP));
keep.addEventListener("click", () => {
  const number = current + 1;
  liked = liked.includes(number) ? liked.filter((item) => item !== number) : [...liked, number].toSorted((first, second) => first - second);
  try {
    localStorage.setItem(KEPT, JSON.stringify(liked));
  } catch {}
  mark();
});
addEventListener("keydown", (event) => {
  if (event.metaKey || event.ctrlKey || event.target instanceof HTMLInputElement) return;
  if (event.key === "j" || event.key === "]") show(current + 1);
  if (event.key === "k" || event.key === "[") show(current - 1);
  if (event.key === "r") lab.replay();
});
addEventListener("hashchange", () => show(Number(location.hash.slice(1)) - 1 || 0));
show((Number(location.hash.slice(1)) || 1) - 1);
requestAnimationFrame(function paint(now) {
  figure?.frame(now, now - lab.startedAt);
  requestAnimationFrame(paint);
});
