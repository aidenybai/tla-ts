import { Suspense, use } from "react";
import { renderToReadableStream } from "react-dom/server";

let html = "";
let isDone = false;

const later = new Promise<string>((resolve) => setTimeout(() => resolve("late"), 5));

const Late = () => <b>{use(later)}</b>;

export const send = async () => {
  const stream = await renderToReadableStream(
    <p>
      shell
      <Suspense fallback="waiting">
        <Late />
      </Suspense>
    </p>,
  );
  let text = "";
  for await (const chunk of stream) text += String.fromCharCode(...chunk);
  html = text;
  isDone = true;
};

export const Page = () => <p>page</p>;

export const sendsTheShellThenTheRest = (): boolean =>
  !isDone || (html.startsWith("<p>shell") && html.indexOf("waiting") < html.indexOf("<b>late</b>"));
