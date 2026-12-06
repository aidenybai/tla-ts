import { Article } from "@/components/article";
import { Example } from "@/components/example";
import { Footer } from "@/components/footer";
import { Install, INSTALL_TITLE } from "@/components/install";
import { BugCount, CaseStudies } from "@/components/found-bugs";
import { ProjectLinks } from "@/components/project-links";
import { Section } from "@/components/section";
import { InlineCode } from "@/components/ui/inline-code";
import { Link } from "@/components/ui/link";

const BACKGROUND_TITLE = "Background";
const TODAY_TITLE = "Formal verification today";
const WHY_TITLE = "This is why I made TLA-ts.";
const EXAMPLE_TITLE = "An example";
const SCALE_TITLE = "Trying it on 100+ packages";
const INTERNALS_TITLE = "Under the hood";
const LIMITS_TITLE = "Limitations";
const REASON_TITLE = "Why formal verification";
const NEXT_TITLE = "What’s next";
const CLOSING_TITLE = "It’s time to formalize all software!!";

const BACKGROUND_PARAGRAPHS = [
  "Recently I’ve been really into formal verification. I had previously learned about Lean in 2023 and wasn’t particularly blown away (I mostly wrote it off as a gimmick that really smart math-adjacent people were into). This was during the time we used to have to hand code in IDEs with dumb autocomplete.",
];

const SHIFT_PARAGRAPHS = [
  "I think broadly software engineering is going through a large shift to “verification engineering”. Agents are great at generating code and it’s obviously impractical to try and code review all of it. Instead, you kind of want to design an “environment” where the agent can match whatever your intent is.",
  "Since 2023/24, this started off as human review → adversarial code review → agents writing better e2e tests → swarms of adversarial agents → new innovations like DST (deterministic simulation testing) or formal verification. This is an incredibly exciting time as coding is evolving to creating the system/environment of a program rather than doing the program itself.",
];

const TODAY_PARAGRAPHS = [
  "Today, formal verification with agents (for software engineering) mostly looks like using languages like Lean 4 or TLA+ to write proofs and formalize certain behaviors of the program. There are also different levels of formal verification. Types (e.g. in TypeScript) are a form of formal verification (you assert that a variable is a string), TLA+ allows for model checking (pre-iterate through the states of program), and Lean/TLAPS for fully proving out some program.",
  "This comes with some inherent problems. First, you need to ensure your intent matches the behavior of the program (these are typically logic or “intent mismatch” errors). If the intent matches, then you need to keep a separate file in sync (e.g. if you have `Dashboard.tsx`, you also need a `Dashboard.tla` file to model check/prove it). There are also issues with the specificity of the spec, if the spec doesn’t match the code in the program, it is wrong (this can also happen when the code drifts and the spec is outdated).",
  "This is why I’m introducing TLA-ts. I’m a JavaScript nerd at heart and traditionally JavaScript code has been honestly unreliable to write (for a set of many reasons). TypeScript has solved some of these problems, but what if you took it to the max? TLA-ts takes your existing codebase, and formally verifies it (you can model check or proof, depending on how strict it is)",
  "This is very exciting because potentially for the first time we can write programs that are formally correct, and this has real implications for applications like security (in a day and age where AI cyber capabilities become increasingly potent in an environment of insecure, human-coded software)",
];

const INTERNALS_PARAGRAPHS = [
  "Under the hood, I ended up reimplementing all of TLA+, including the prover and solver backends, in TypeScript. Dubious if this was a good idea, but I think you need control over everything to do it well.",
  "I also wanted it to run in the browser lol, and only Z3 had a WASM build.",
  "The nice thing about owning the whole stack is that when something breaks, you get the steps back in terms of your own TypeScript and not some TLA+ trace you have to decode.",
];

const LIMITS_PARAGRAPHS = [
  "This is an early research preview and my pet project. It’s not perfect and requires a lot of work.",
  "It doesn’t understand all of TypeScript yet, so some code gets translated wrong (or not at all), and some programs just have too many states to finish checking. Also, a passing check only means the stuff you told it to check held up, it doesn’t mean your program is correct.",
  "Formal verification also doesn’t replace tests, end to end testing, deterministic simulation testing, human QA, or observability. These are all strategies for checking different parts of a program.",
  "TLA+ is one such strategy. I think it’s the most exhaustive, but also the most difficult.",
];

const REASON_PARAGRAPHS = [
  "A lot of current approaches are still shallow. Lints, skills, `AGENTS.md`, and extra review agents can all help. But everything is a function of compute. If you had unlimited tokens and time, you could let agents review each other forever. Tokens are slow and expensive, so you need strategies that direct agents toward useful work.",
  "Formal verification gives the agent a property to check and a counterexample when it fails.",
  "This is similar to why models have advanced so quickly in math. Once you define a metric that a model can hillclimb, it gets better. A proof either checks or it doesn’t.",
  "Coding kind of has signals like this too (it compiles, types pass, tests pass), but none of them actually tell you the program is correct, it can pass all of them and still break on some sequence nobody tried.",
  "People don’t understand all the code their software contains, and this trend will continue. Traditionally, we handled that with human review, architecture, tests, lints, QA, security teams, and observability.",
  "Agents can now produce more code than those systems were designed to check. We need better ways to verify AI generated code.",
];

const NEXT_PARAGRAPHS = [
  "If we can formalize programs, we can get advances like we’ve had in math. Agents can write code, check its behavior, find counterexamples, fix them, and repeat.",
  "JavaScript runs everywhere. It runs on servers, mobile devices, desktop apps, and basically the entire web. We should probably make more of it correct.",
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
        <Article.ContentsLink>{INSTALL_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{BACKGROUND_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{TODAY_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{WHY_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{EXAMPLE_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{SCALE_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{INTERNALS_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{LIMITS_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{REASON_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{NEXT_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{CLOSING_TITLE}</Article.ContentsLink>
      </Article.Contents>
    </Article.Navigation>
    <Article.Title>Formalizing TypeScript</Article.Title>
    <Article.Byline author="Aiden Bai" authorHref="https://aidenybai.com" date="2026-12-06">
      December 6, 2026
    </Article.Byline>
    <Article.Body>
      <p className="text-pretty">
        I’ve been working on this thing called TLA-ts, which formally verifies TypeScript. It takes
        your existing TypeScript/JavaScript code and turns it into TLA+, so your coding agent can
        find the sequences of events that break it (the kind of bugs you probably wouldn’t think to
        write a test for). If you haven’t seen it yet, you can ask your agent to check out the
        website or just poke around the GitHub repo.
      </p>
      <ProjectLinks />
      <Install />
      <Section.Root>
        <Section.Title>{BACKGROUND_TITLE}</Section.Title>
        <p className="text-pretty italic">
          Before we start, this article is a collection of ramblings by a human, primarily for human
          consumption.
        </p>
        <Paragraphs>{BACKGROUND_PARAGRAPHS}</Paragraphs>
        <p className="text-pretty">
          Jump to 2026 and everything has radically changed. In mathematics land, there seems to be
          a new proof coming out every week (see{" "}
          <Link href="https://en.wikipedia.org/wiki/Alp%C3%B6ge's_proof_of_the_Riemann_hypothesis">
            Riemann
          </Link>
          )
        </p>
        <p className="text-pretty">
          Software engineering has also completely changed. In the past I had felt it pretty
          impractical to handwrite a proof, but when AI coding (at least code generation) was
          solved, it sparked my attention. Now there’s a significant amount of hype of very prolific
          developers (See{" "}
          <Link href="https://x.com/bcherny/status/2102543349102338309">Boris tweet</Link>,{" "}
          <Link href="https://x.com/poteto/status/2118416074601545968">poteto tweet</Link>) using
          formal verification to check systems for bugs.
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
        <Section.Title>{TODAY_TITLE}</Section.Title>
        <Paragraphs>{TODAY_PARAGRAPHS}</Paragraphs>
      </Section.Root>
      <Section.Root>
        <Section.Title>{WHY_TITLE}</Section.Title>
        <p className="text-pretty">
          I’m a JavaScript nerd at heart. JavaScript code has traditionally been unreliable to write
          for a long list of reasons. TypeScript solved some of those problems, but I wanted to take
          it to the max.
        </p>
        <p className="text-pretty">
          TLA-ts starts from the code you already have. It translates your TypeScript into a TLA+
          model, checks the model, and returns the sequence of events that violates a property.
        </p>
        <p className="text-pretty">
          {renderProse(
            "The way it works is pretty simple: you run `npx tla counter.ts`, it turns your file into TLA+, checks every state it can get into, and tells you the steps that break it.",
          )}
        </p>
        <p className="text-pretty">
          {renderProse(
            "You do still have to say what “correct” means (there’s honestly no way around this), but you write it as a normal exported function that returns true/false, e.g. `export const small = () => count < 3`, right next to your code instead of in a separate `counter.tla` file.",
          )}
        </p>
      </Section.Root>
      <Section.Root>
        <Section.Title>{EXAMPLE_TITLE}</Section.Title>
        <p className="text-pretty">
          For example, imagine <Link href="https://github.com/aidenybai/solid/pull/1">SolidJS</Link>
          ’s <InlineCode>from()</InlineCode>, which lets you read a subscription one value at a time
          with <InlineCode>next()</InlineCode>.
        </p>
        <p className="text-pretty">The code works for the expected path:</p>
        <p className="whitespace-pre-line">
          {renderProse("`next()` is called\n→ the source sends a value\n→ the promise resolves")}
        </p>
        <p className="text-pretty">But a different ordering breaks it:</p>
        <p className="whitespace-pre-line">
          {renderProse(
            "`next()` is called\n→ `next()` is called again\n→ the source closes\n→ the first promise never settles",
          )}
        </p>
        <p className="text-pretty">
          {renderProse(
            "Each call to `next()` is totally fine on its own, the bug only shows up when two of them are waiting at the same time (which is exactly the kind of thing I’d never think to test).",
          )}
        </p>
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
            "Most of these are edge cases that nobody thought to write a test for, like a tab being counted as one column, a multiplier overflowing, or a second `next()` call leaving the first one hanging.",
          )}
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
      </Section.Root>
      <Section.Root>
        <Section.Title>{LIMITS_TITLE}</Section.Title>
        <Paragraphs>{LIMITS_PARAGRAPHS}</Paragraphs>
      </Section.Root>
      <Section.Root>
        <Section.Title>{REASON_TITLE}</Section.Title>
        <Paragraphs>{REASON_PARAGRAPHS}</Paragraphs>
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
