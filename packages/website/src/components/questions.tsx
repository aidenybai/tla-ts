import { useState } from "react";
import { cn } from "cn";
import { useIsHydrated } from "@/hooks/use-is-hydrated";
import { Link } from "./ui/link";

const QUESTIONS = [
  {
    title: "Do I need to learn TLA+?",
    answer: (
      <>
        You can write the model and its checks in TypeScript. TLA-ts translates the file into TLA+
        each time you run it. <Link href="/docs/quickstart">Check a counter</Link> to see how this
        works.
      </>
    ),
  },
  {
    title: "What can I check?",
    answer: (
      <>
        You can check that a condition holds in every reachable state, or that something eventually
        happens. For example,{" "}
        <Link href="/docs/finding-a-race">check whether a search box can show stale results</Link>{" "}
        when requests finish out of order.
      </>
    ),
  },
  {
    title: "Does a passing run prove my code is correct?",
    answer: (
      <>
        A passing run means the checks you wrote held in the states TLA-ts explored. The model uses{" "}
        <Link href="/docs/types-and-bounds">bounded inputs</Link>. A bug outside those bounds can
        still go undetected.
      </>
    ),
  },
  {
    title: "Can I run an existing TLA+ spec?",
    answer: (
      <>
        Yes. Put the spec and its configuration in the same directory, then run{" "}
        <code>npx tla Counter.tla</code> for a spec named <code>Counter.tla</code>. See{" "}
        <Link href="/docs/checking-tla">Checking a TLA+ spec</Link>.
      </>
    ),
  },
  {
    title: "Do I need Java?",
    answer: (
      <>
        No. TLA-ts runs in Node.js. You can also <Link href="/playground">try the playground</Link>{" "}
        in your browser without installing anything.
      </>
    ),
  },
  {
    title: "Can my coding agent use it?",
    answer: (
      <>
        Yes. <Link href="#install">Copy the prompt</Link> into your agent. It asks the agent to show
        you each violation and the steps that cause it before it changes any code.
      </>
    ),
  },
  {
    title: "What if the search takes too long?",
    answer: (
      <>
        Start with a smaller model. Reduce the set of possible inputs or{" "}
        <Link href="/docs/separate-models">write a separate model</Link> that keeps only the state
        needed to reproduce the behavior.
      </>
    ),
  },
];

export const Questions = () => {
  const isHydrated = useIsHydrated();
  const [index, setIndex] = useState(0);
  const select = (next: number) => setIndex((next + QUESTIONS.length) % QUESTIONS.length);
  return (
    <section className="mx-auto grid w-full max-w-5xl grid-cols-[1fr_auto] items-center gap-5 md:grid-cols-[5fr_7fr] md:gap-10">
      <h2 className="font-pixel uppercase md:col-start-2">Common questions</h2>
      <div inert={!isHydrated} className="contents md:flex md:items-center md:gap-4">
        <div
          role="radiogroup"
          aria-label="Choose a question"
          className="relative h-72 flex-1 max-md:hidden"
        >
          {QUESTIONS.map((question, position) => {
            const middle = Math.floor(QUESTIONS.length / 2);
            const offset =
              ((position - index + middle + QUESTIONS.length) % QUESTIONS.length) - middle;
            return (
              <label
                key={question.title}
                style={{ translate: `0 ${offset * 100 - 50}%` }}
                className={cn(
                  "absolute top-1/2 flex h-12 w-full cursor-pointer items-center text-left leading-tight has-focus-visible:outline-2 has-focus-visible:outline-primary motion-safe:transition-[translate,filter] motion-safe:duration-300",
                  position === index
                    ? "font-semibold"
                    : "text-faint hover:text-primary hover:blur-none",
                  Math.abs(offset) === 2 && "blur-[1px]",
                  Math.abs(offset) === 3 && "blur-xs",
                )}
              >
                <input
                  type="radio"
                  name="question"
                  checked={position === index}
                  onChange={() => setIndex(position)}
                  className="sr-only"
                />
                {question.title}
              </label>
            );
          })}
        </div>
        <div className="flex font-pixel">
          <button
            type="button"
            className="size-9 cursor-pointer hover:text-primary pointer-coarse:size-11"
            aria-label="Previous question"
            onClick={() => select(index - 1)}
          >
            ↑
          </button>
          <button
            type="button"
            className="size-9 cursor-pointer hover:text-primary pointer-coarse:size-11"
            aria-label="Next question"
            onClick={() => select(index + 1)}
          >
            ↓
          </button>
        </div>
      </div>
      <div
        aria-live="polite"
        aria-atomic="true"
        className="col-span-full min-h-60 self-start rounded-lg border md:col-span-1"
      >
        <div className="grid grid-cols-[3rem_1fr] border-b p-4 font-pixel text-xs uppercase">
          <span className="text-faint">In:</span>
          {QUESTIONS[index].title}
        </div>
        <div className="grid grid-cols-[3rem_1fr] p-4">
          <span className="font-pixel text-xs/6 text-faint uppercase">Out:</span>
          <p className="italic">{QUESTIONS[index].answer}</p>
        </div>
      </div>
    </section>
  );
};
