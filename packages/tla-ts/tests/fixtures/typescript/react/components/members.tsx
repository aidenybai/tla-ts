import type { CSSProperties, MouseEvent } from "react";

export const readStyle = (style: CSSStyleDeclaration) => {
  const before = [style.color, style.getPropertyValue("--gap")];
  style.setProperty("background-color", "red");
  style.setProperty("--gap", " 8px ");
  const set = [style.backgroundColor, style.getPropertyValue("background-color")];
  const removed = [style.removeProperty("background-color"), style.backgroundColor];
  const gap = style.removeProperty("--gap");
  style.setProperty("--gap", "4px");
  return JSON.stringify([before, set, removed, gap]);
};

export const readClick = (event: MouseEvent) =>
  JSON.stringify([
    [event.button, event.buttons, event.detail, event.movementX, event.movementY],
    [event.altKey, event.ctrlKey, event.metaKey, event.shiftKey],
    [event.relatedTarget, event.view === window, event.nativeEvent.button],
  ]);

const STYLE = '[["","4px"],["red","red"],["red",""],"8px"]';
const CLICK = "[[0,0,1,0,0],[false,false,false,false],[null,true,0]]";

export const Members = () => (
  <button
    style={{ "--gap": "4px" } as CSSProperties}
    onClick={(event) => {
      const style = readStyle(event.currentTarget.style);
      if (style !== STYLE) throw new Error(`the style reads ${style}`);
      const click = readClick(event);
      if (click !== CLICK) throw new Error(`the click reads ${click}`);
    }}
  >
    Go
  </button>
);
