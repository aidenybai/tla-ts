import type { MouseEvent } from "react";

const SELECTORS = [
  "button",
  "SECTION",
  "a[href]",
  '[data-active="true"]',
  "[data-active='false']",
  "[data-slot]",
  ".preview",
  "section.preview.wide",
  "button#go",
  "#stop",
  "[viewBox]",
];

const getName = (element: Element | null) => element?.localName ?? "-";

export const readSelectors = (target: Element, root: Element) =>
  [
    ...SELECTORS.map((selector) => getName(target.closest(selector))),
    ...SELECTORS.map((selector) => getName(root.querySelector(selector))),
    getName(target.querySelector("span")),
    getName(target.parentElement),
    target.matches("button.preview"),
  ].join(" ");

const EXPECTED = new Map<string, string>([
  [
    "section",
    "- section - - - - section section - - - button - a div - div button - button - svg span div false",
  ],
  [
    "div",
    "- section - div - div section section - - - button - a div - div button - button - svg span section false",
  ],
  [
    "button",
    "button section - div - div button section button - - button - a div - div button - button - svg span div true",
  ],
  [
    "span",
    "button section - div - div button section button - - button - a div - div button - button - svg - button false",
  ],
  [
    "a",
    "- section a div - div section section - - - button - a div - div button - button - svg - div false",
  ],
  [
    "svg",
    "- section - div - div section section - - svg button - a div - div button - button - svg - div false",
  ],
  [
    "path",
    "- section - div - div section section - - svg button - a div - div button - button - svg - svg false",
  ],
]);

export const Panel = () => {
  const check = (event: MouseEvent<HTMLElement>) => {
    const target = event.target as Element;
    const seen = readSelectors(target, event.currentTarget);
    if (seen !== EXPECTED.get(target.localName)) throw new Error(`${target.localName}: ${seen}`);
  };
  return (
    <section className="wide preview" onClick={check}>
      <div data-active="true" data-slot="">
        <button id="go" className={"preview\n big"}>
          <span>go</span>
        </button>
        <a href="#top">top</a>
        <svg viewBox="0 0 1 1">
          <path d="M0 0" />
        </svg>
      </div>
    </section>
  );
};
