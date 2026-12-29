import { describe, expect, it } from "vite-plus/test";
import { checkComponents, PASSING, type ComponentStep } from "./react-components";

const ONLY_THEME: [string, string][] = [["export function Written", "function Written"]];
const ONLY_WRITTEN: [string, string][] = [["export function Theme", "function Theme"]];

describe("keeps the cookies that a mounted React component writes", () => {
  it("reads each cookie as Chrome 159 does", () => {
    const steps: ComponentStep[] = [
      { kind: "mount", name: "Written" },
      { kind: "fire", event: "click p 1" },
      { kind: "view" },
    ];
    const outcome = checkComponents("cookies.tsx", steps, ONLY_WRITTEN);
    expect(outcome.node).toEqual(["<p>as in Chrome</p>"]);
    expect(outcome.stop).toBeUndefined();
    expect(outcome.verdict).toBe(PASSING);
  });

  it("checks a component that saves its state in a cookie", () => {
    const outcome = checkComponents("cookies.tsx", [], ONLY_THEME);
    expect(outcome.stop).toBeUndefined();
    expect(outcome.verdict).toBe(PASSING);
  });

  it("finds a cookie that is written with the old state", () => {
    const outcome = checkComponents(
      "cookies.tsx",
      [],
      [...ONLY_THEME, ["theme=${next}", "theme=${theme}"]],
    );
    expect(outcome.events).toEqual(["mount Theme", "click button 1"]);
    expect(outcome.verdict).toBe("Error: Invariant keepsTheme is violated.");
  });

  it.each([
    "theme=dark; path=/; secure",
    "theme=dark; path=/settings",
    "theme=dark; expires=Fri, 01 Jan 2027 00:00:00 GMT",
    "theme=é",
    "__Host-theme=dark",
    "=theme=dark",
  ])("stops at the cookie %j, which a browser may refuse", (cookie) => {
    const outcome = checkComponents(
      "cookies.tsx",
      [],
      [...ONLY_THEME, ["`theme=${next}; path=/; max-age=604800`", JSON.stringify(cookie)]],
    );
    expect(outcome.stop).toBe(
      "tla-ts can't run the browser's Document.cookie, which its DOM model leaves out",
    );
  });

  it("stops at a second path, whose order in the list depends on the page's address", () => {
    const outcome = checkComponents(
      "cookies.tsx",
      [],
      [...ONLY_THEME, ["setTheme(next);", 'document.cookie = "seen=1";\n        setTheme(next);']],
    );
    expect(outcome.stop).toBe(
      "tla-ts can't run the browser's Document.cookie, which its DOM model leaves out",
    );
  });
});
