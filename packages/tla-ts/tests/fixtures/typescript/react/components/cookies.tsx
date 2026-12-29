import { useState } from "react";

const readTheme = () =>
  document.cookie
    .split("; ")
    .find((entry) => entry.startsWith("theme="))
    ?.slice(6);

export function Theme() {
  const [theme, setTheme] = useState("light");
  return (
    <button
      onClick={() => {
        const next = theme === "light" ? "dark" : "light";
        document.cookie = `theme=${next}; path=/; max-age=604800`;
        setTheme(next);
      }}
    >
      {theme}
    </button>
  );
}

export const keepsTheme = () =>
  (document.querySelector("button")?.textContent ?? "light") === (readTheme() ?? "light");

const WRITTEN = [
  "a=1",
  " b = 1 2 ; samesite=Lax",
  "a=3;",
  "=c",
  "",
  "=",
  "b=; Max-Age=0",
  "b=x=y",
  "a=; expires=Thu, 01 Jan 1970 00:00:00 GMT",
  "a=4; expires=Thu, 01 Jan 1970 00:00:00 GMT; max-age=60",
  "d",
  "=; max-age=-1",
];

const READ = [
  "a=1",
  "a=1; b=1 2",
  "b=1 2; a=3",
  "b=1 2; a=3; c",
  "b=1 2; a=3; c",
  "b=1 2; a=3; c",
  "a=3; c",
  "a=3; c; b=x=y",
  "c; b=x=y",
  "c; b=x=y; a=4",
  "b=x=y; a=4; d",
  "b=x=y; a=4; d",
];

export function Written() {
  const [text, setText] = useState("");
  return (
    <p
      onClick={() => {
        if (text !== "") return;
        const read = WRITTEN.map((cookie) => {
          document.cookie = cookie;
          return document.cookie;
        });
        setText(read.join() === READ.join() ? "as in Chrome" : read.join());
      }}
    >
      {text}
    </p>
  );
}

export const readsAsChrome = () =>
  ["", "as in Chrome"].includes(document.querySelector("p")?.textContent ?? "");
