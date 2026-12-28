import type { MouseEvent } from "react";

export const SUBJECTS = {
  element: (event: MouseEvent) => event.currentTarget,
  text: (event: MouseEvent) => event.currentTarget.childNodes[0],
  document: () => document,
  window: () => window,
  global: () => globalThis,
  event: (event: MouseEvent) => event.nativeEvent,
  created: () => document.createEvent("Event"),
  style: (event: MouseEvent<HTMLElement>) => event.currentTarget.style,
};

export const readObject = (subject: object) =>
  [
    subject instanceof Object,
    Object.prototype.isPrototypeOf.call(Object.prototype, subject),
    "toString" in subject,
    "hasOwnProperty" in subject,
    "noSuchMember" in subject,
    subject.hasOwnProperty("noSuchMember"),
    subject.valueOf() === subject,
  ].join(" ");

const EXPECTED = "true true true true false false true";

export const Objects = () =>
  Object.entries(SUBJECTS).map(([name, getSubject]) => (
    <button
      key={name}
      onClick={(event) => {
        const found = readObject(getSubject(event));
        if (found !== EXPECTED) throw new Error(`${name} reads ${found}`);
      }}
    >
      {name}
    </button>
  ));
