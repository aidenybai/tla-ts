import { Article } from "@/components/article";
import { Example } from "@/components/example";
import { Footer } from "@/components/footer";
import { BugCount, CaseStudies } from "@/components/found-bugs";
import { PlaygroundLink, ProjectLinks } from "@/components/project-links";
import { Section } from "@/components/section";
import { InlineCode } from "@/components/ui/inline-code";
import { Link } from "@/components/ui/link";

const BACKGROUND_TITLE = "Background";
const REASON_TITLE = "Verification is the bottleneck";
const TODAY_TITLE = "Formal verification today";
const WHY_TITLE = "This is why I made TLA-ts.";
const EXAMPLE_TITLE = "An example";
const SCALE_TITLE = "Trying it on 100+ packages";
const INTERNALS_TITLE = "Under the hood";
const LIMITS_TITLE = "Limitations";
const NEXT_TITLE = "What’s next";
const CLOSING_TITLE = "It’s time to formalize all software!!";

const SHIFT_PARAGRAPHS = [
  "I think software engineering is broadly going through a large shift to “verification engineering”. Agents are great at generating code and it’s obviously impractical to code review all of it. Instead, you want to design an “environment” where the agent can match whatever your intent is, and since 2023/24 that environment has gone from human review → adversarial code review → agents writing better e2e tests → swarms of adversarial agents → newer ideas like DST (deterministic simulation testing) and formal verification. Coding is evolving into creating the system around a program rather than writing the program itself.",
];

const REASON_PARAGRAPHS = [
  "We don’t really handwrite code anymore, we run agents (sometimes thousands of them). The old way of checking was a human reading the diff and writing tests, and that can’t keep up with how much code agents produce.",
  "If compute were free you could just sic a ton of adversarial agents on every change, but tokens are slow and expensive, so you need to point them at something. Property testing and deterministic simulation testing help, but they’re still not exhaustive.",
  "If we keep generating software we can’t personally understand or exhaustively test, we need something that can. That’s formal verification.",
];

const TODAY_PARAGRAPHS = [
  "Today, formal verification with agents (for software engineering) mostly looks like using languages like Lean 4 or TLA+ to write proofs and formalize certain behaviors of a program. There are different levels to it: (1) types (e.g. in TypeScript) are a form of formal verification, where you assert that a variable is a string, (2) TLA+ allows for model checking, where you pre-iterate through the states of a program, and (3) Lean/TLAPS let you fully prove a program out.",
  "But this comes with some inherent problems. First, you need to ensure your intent matches the behavior of the program (these are typically logic or “intent mismatch” errors). Then you need to keep a separate file in sync: if you have `Dashboard.tsx`, you also need a `Dashboard.tla` file to model check or prove it. And if the spec doesn’t match the code, it is wrong, which is exactly what happens when the code drifts and the spec is outdated.",
];

const WHY_PARAGRAPHS = [
  "I’m a JavaScript nerd at heart, and JavaScript has honestly always been unreliable to write (for a long list of reasons). TypeScript solved some of those problems, but what if you took it to the max?",
  "TLA-ts starts from the code you already have. You run `npx tla counter.ts`, it turns your file into a TLA+ model, checks every state it can get into, and tells you the steps that break it (you can model check or prove, depending on how strict you want to be).",
  "You do still have to say what “correct” means (there’s honestly no way around this), but you write it as a normal exported function that returns true/false, e.g. `export const small = () => count < 3`, right next to your code instead of in a separate `counter.tla` file.",
  "It’s mostly for people who don’t know formal verification and don’t want to spend a month learning it. You don’t write TLA+ or proofs, you just ask your agent to run it and see if it finds a real bug. The translation is a normal program and not a model call, so it doesn’t cost tokens. And as the project matures you keep the checks around to catch regressions (the model is rebuilt from the code every time, so there’s no spec to drift).",
  "This is very exciting, because potentially for the first time we can write programs we can actually check. That has real implications for things like security, in a day and age where AI cyber capabilities are getting increasingly potent in an environment of insecure, human-coded software.",
];

const INTERNALS_PARAGRAPHS = [
  "Under the hood, I ended up reimplementing all of TLA+, including the prover and solver backends, in TypeScript. Dubious if this was a good idea, but I think you need control over everything to do it well (I also wanted it to run in the browser lol, and only Z3 had a WASM build). The nice thing about owning the whole stack is that when something breaks, you get the steps back in terms of your own TypeScript and not some TLA+ trace you have to decode.",
];

const LIMITS_PARAGRAPHS = [
  "This is an early research preview and my pet project. It’s not perfect and needs a lot of work: it doesn’t understand all of TypeScript yet, so some code gets translated wrong (or not at all), and some programs just have too many states to finish checking. And a passing check only means the stuff you told it to check held up, it doesn’t mean your program is correct.",
  "Formal verification also doesn’t replace tests, end to end testing, deterministic simulation testing, human QA, or observability. These are all strategies for checking different parts of a program, and TLA+ is one of them. I think it’s the most exhaustive, but also the most difficult.",
];

const NEXT_PARAGRAPHS = [
  "If we can formalize programs, we can get the kind of advances we’ve had in math: agents write code, check its behavior, find counterexamples, fix them, and repeat. And JavaScript runs everywhere (servers, mobile devices, desktop apps, basically the entire web), so we should probably make more of it correct.",
  "TLA-ts only works for TypeScript and JavaScript today. But if this works, we should do it for every language.",
  "This is open source, so please try it and contribute ideas or issues:",
];

const renderProse = (text: string) =>
  text
    .split("`")
    .map((part, index) =>
      index % 2 === 1 ? <InlineCode key={`${index}:${part}`}>{part}</InlineCode> : part,
    );

interface ParagraphsProps {
  children: string[];
}

const Paragraphs = (props: ParagraphsProps) =>
  props.children.map((paragraph) => (
    <p key={paragraph} className="text-pretty">
      {renderProse(paragraph)}
    </p>
  ));

const Page = () => (
  <Article.Root>
    <Article.Navigation>
      <Article.Home />
      <Article.Contents>
        <Article.ContentsLink>{BACKGROUND_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{REASON_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{TODAY_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{WHY_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{EXAMPLE_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{SCALE_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{INTERNALS_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{LIMITS_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{NEXT_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{CLOSING_TITLE}</Article.ContentsLink>
      </Article.Contents>
    </Article.Navigation>
    <Article.Title>Formally Verified TypeScript</Article.Title>
    <Article.Byline author="Aiden Bai" authorHref="https://aidenybai.com" date="2026-12-06">
      December 6, 2026
    </Article.Byline>
    <Article.Body>
      <p className="text-pretty">
        Math is seeing a renaissance because of formal verification. Models got good at math fast
        because a proof is either right or wrong, so there’s a metric to hill climb on, and we now
        have proofs for problems we assumed were 100 years away (see{" "}
        <Link href="https://en.wikipedia.org/wiki/Alp%C3%B6ge's_proof_of_the_Riemann_hypothesis">
          Riemann
        </Link>
        ). You can see the opposite in fields like law or writing, where there’s no objective right
        or wrong and progress has been much slower.
      </p>
      <p className="text-pretty">
        Software engineering sits somewhere in the middle. Writing the code is more or less solved,
        but knowing whether it’s correct is not. The way we check today is testing, which is just a
        program that tests the main program, and it’s leaky: it can’t cover every state the program
        can get into, and the tests themselves can be flaky, underspecified, or just wrong. Security
        is the most obvious symptom of this, because an attacker (now an agent) only needs the one
        edge case you didn’t think of.
      </p>
      <p className="text-pretty">
        So I’m excited to share a preview of TLA-ts, which formally verifies TypeScript.
      </p>
      <p className="text-pretty">
        It takes your existing TypeScript/JavaScript code, turns it into TLA+, and gives your coding
        agent the sequences of events that break it (the kind of bugs you probably wouldn’t think to
        write a test for).
      </p>
      <p className="text-pretty">
        If you haven’t seen it yet, you can ask your agent to check out the website or just poke
        around the GitHub repo.
      </p>
      <ProjectLinks />
      <Section.Root>
        <Section.Title>{BACKGROUND_TITLE}</Section.Title>
        <p className="text-pretty italic">
          Before we start, this article is a collection of ramblings by a human, primarily for human
          consumption.
        </p>
        <p className="text-pretty">
          Recently I’ve been really into formal verification. I first learned about Lean in 2023 and
          wasn’t particularly blown away (I mostly wrote it off as a gimmick that really smart
          math-adjacent people were into). This was back when we still had to hand code in IDEs with
          dumb autocomplete, and handwriting a proof for a web app felt pretty impractical.
        </p>
        <p className="text-pretty">
          Jump to 2026 and everything has radically changed. In software, code generation is more or
          less solved, which is what got my attention: there’s now a significant amount of hype from
          very prolific developers (see{" "}
          <Link href="https://x.com/bcherny/status/2102543349102338309">Boris tweet</Link>,{" "}
          <Link href="https://x.com/poteto/status/2118416074601545968">poteto tweet</Link>) using
          formal verification to check their systems for bugs.
        </p>
        <Paragraphs>{SHIFT_PARAGRAPHS}</Paragraphs>
        <Article.Aside>
          if you kind of think about it, this is how large codebases have always been done, on an
          org level there are frontend devs, backend devs, QA engineers, DevOps, just now agents are
          automating the former, and since agents can produce way more code than humans can, it now
          requires a greater emphasis on how to constrain the outputs from noise to signal.
        </Article.Aside>
      </Section.Root>
      <Section.Root>
        <Section.Title>{REASON_TITLE}</Section.Title>
        <Paragraphs>{REASON_PARAGRAPHS}</Paragraphs>
      </Section.Root>
      <Section.Root>
        <Section.Title>{TODAY_TITLE}</Section.Title>
        <Paragraphs>{TODAY_PARAGRAPHS}</Paragraphs>
      </Section.Root>
      <Section.Root>
        <Section.Title>{WHY_TITLE}</Section.Title>
        <Paragraphs>{WHY_PARAGRAPHS}</Paragraphs>
      </Section.Root>
      <Section.Root>
        <Section.Title>{EXAMPLE_TITLE}</Section.Title>
        <p className="text-pretty">
          You can think of a program as a graph. Every node is a possible state and every edge is an
          event. To check the full behavior, you need to explore the reachable nodes and edges and
          verify that none of them violate your intent.
        </p>
        <p className="text-pretty">Here&rsquo;s a TypeScript maze game example:</p>
        <Example.Root>
          <Example.Source>
            <Example.Preview />
          </Example.Source>
          <Example.Hint />
          <Example.Tour />
        </Example.Root>
        <p className="text-pretty">
          This is why TLA+ is useful for race conditions and ordering bugs (
          <Link href="https://x.com/BHolmesDev/status/2127203647180410992">Ben Holmes tweet</Link>).
          It checks sequences that you probably wouldn’t think to write as tests.
        </p>
        <p className="text-pretty">
          The state machine already exists in your program. It’s often hidden across booleans,
          promises, callbacks, effects, and conditionals (
          <Link href="https://x.com/steveruizok/status/2116552016218710389">Steve Ruiz tweet</Link>,{" "}
          <Link href="https://x.com/poteto/status/2112736749281759566">poteto statechart</Link>).
          TLA-ts tries to extract that state machine and check it.
        </p>
      </Section.Root>
      <Section.Root>
        <Section.Title>{SCALE_TITLE}</Section.Title>
        <p className="text-pretty">
          I tried TLA-ts on more than 100 JavaScript packages and found <BugCount /> bugs.
        </p>
        <CaseStudies />
        <p className="text-pretty">
          {renderProse(
            "Most of these are edge cases that nobody thought to write a test for, like a tab being counted as one column or a multiplier overflowing.",
          )}
        </p>
        <p className="text-pretty">
          {renderProse(
            "Take the SolidJS one. `from()` lets you read a subscription one value at a time by calling `next()`. If you call `next()` and the source sends a value, the promise resolves, all good. But if you call `next()` twice before anything comes in and then the source closes, the first promise never settles (it just hangs forever).",
          )}
        </p>
        <p className="text-pretty">
          {renderProse(
            "Each call to `next()` is totally fine on its own, the bug only shows up when two of them are waiting at the same time, which is exactly the kind of thing I’d never think to test. TLA-ts found this one (",
          )}
          <Link href="https://github.com/aidenybai/solid/pull/1">here’s the fix</Link>).
        </p>
        <p className="text-pretty">
          {renderProse(
            "I did all of this with my agent. For each package it read the code, wrote the checks, ran TLA-ts, and dug into whatever came back. When something broke, TLA-ts gave it the exact steps to reproduce it, which made the fix pretty straightforward.",
          )}
        </p>
        <p className="text-pretty">
          {renderProse(
            "You don’t need to know TLA+ to use it. Just run `npx tla [file].ts`, or paste the install prompt into your agent and let it figure it out.",
          )}
        </p>
      </Section.Root>
      <Section.Root>
        <Section.Title>{INTERNALS_TITLE}</Section.Title>
        <Paragraphs>{INTERNALS_PARAGRAPHS}</Paragraphs>
        <p className="text-pretty">You can see the underlying mechanisms in the playground.</p>
        <div className="flex">
          <PlaygroundLink />
        </div>
      </Section.Root>
      <Section.Root>
        <Section.Title>{LIMITS_TITLE}</Section.Title>
        <Paragraphs>{LIMITS_PARAGRAPHS}</Paragraphs>
      </Section.Root>
      <Section.Root>
        <Section.Title>{NEXT_TITLE}</Section.Title>
        <p className="text-pretty">
          I’ve always been obsessed with the dream of formalizing all software. I mean… who isn’t?
          It’s the holy grail (
          <Link href="https://x.com/aidenybai/status/2113410369356226944">my tweet</Link>), and the
          implications are incredibly useful.
        </p>
        <Paragraphs>{NEXT_PARAGRAPHS}</Paragraphs>
        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-pretty marker:text-faint">
          <li>
            <Link href="/">TLA-ts website</Link>
          </li>
          <li>
            <Link href="https://github.com/aidenybai/tla-ts">TLA-ts GitHub repo</Link>
          </li>
          <li>
            <InlineCode>npx tla</InlineCode>
          </li>
        </ul>
        <p className="text-pretty">
          You can also reply with your code and I’ll try to find bugs in it with my agent.
        </p>
      </Section.Root>
      <Section.Root>
        <Section.Title>{CLOSING_TITLE}</Section.Title>
        <ProjectLinks />
      </Section.Root>
    </Article.Body>
    <Footer />
  </Article.Root>
);

export default Page;
