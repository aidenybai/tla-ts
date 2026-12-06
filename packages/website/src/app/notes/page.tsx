import { Article } from "@/components/article";
import { Example } from "@/components/example";
import { Footer } from "@/components/footer";
import { Install, INSTALL_TITLE } from "@/components/install";
import { BUG_COUNT, CaseStudies } from "@/components/found-bugs";
import { ProjectLinks } from "@/components/project-links";
import { Section } from "@/components/section";
import { InlineCode } from "@/components/ui/inline-code";
import { Link } from "@/components/ui/link";

const BACKGROUND_TITLE = "Background";
const TODAY_TITLE = "Formal verification today";
const WHY_TITLE = "This is why I made TLA-ts.";
const EXAMPLE_TITLE = "An example";
const SCALE_TITLE = "The part that surprised me was that this scaled.";
const INTERNALS_TITLE = "Under the hood";
const LIMITS_TITLE = "Limitations";
const REASON_TITLE = "Why formal verification";
const NEXT_TITLE = "What’s next";
const CLOSING_TITLE = "It’s time to formalize all software!!";

const BACKGROUND_PARAGRAPHS = [
  "Before we start - this article is a collection of ramblings by a human, primarily for human consumption.",
  "Recently I’ve been really into formal verification. I had previously learned about Lean in 2023 and wasn’t particularly blown away (I mostly wrote it off as a gimmick that really smart math-adjacent people were into). This was during the time we used do have to hand code in IDEs with dumb autocomplete.",
  "Jump to 2026 and everything has radically changed. In mathematics land, there seems to be a new proof coming out every week (see Riemann)",
];

const SHIFT_PARAGRAPHS = [
  "I think broadly software engineering is going through a large shift to “verification engineering” (cite whoever coined this). Agents are great at generating code and it’s obviously impractical to try and code review all of it. Instead, you kind of want to design an “environment” where the agent can match whatever your intent is.",
  "Since 2023/24, this started off as human review → adversarial code review → agents writing better e2e tests → swarms of adversarial agents → new innovations like DST (deterministic simulation testing) or formal verification. This is an incredibly exciting time as coding is evolving to creating the system/environment of a program rather than doing the program itself.",
];

const TODAY_PARAGRAPHS = [
  "Today, formal verification with agents (for software engineering) mostly looks like using languages like Lean 4 or TLA+ to write proofs and formalize certain behaviors of the program. There are also different levels of formal verification. Types (e.g. in TypeScript) are a form of formal verification (you assert that a variable is a string), TLA+ allows for model checking (pre-iterate through the states of program), and Lean/TLAPS for fully proving out some program.",
  "This comes with some inherent problems. First, you need to ensure your intent matches the behavior of the program (these are typically logic or “intent mismatch” errors). If the intent matches, then you need to keep a separate file in sync (e.g. if you have Dashboard.tsx, you also need a Dashboard.tla file to model check/prove it). There are also issues with the specificity of the spec, if the spec doesn’t match the code in the program, it is wrong (this can also happen when the code drifts and the spec is outdated).",
  "This is why I’m introducing TLA-ts. I’m a JavaScript nerd at heart and traditionally JavaScript code has been honestly unreliable to write (for a set of many reasons). TypeScript has solved some of these problems - but what if you took it to the max? TLA-ts takes your existing codebase, and formally verifies it (you can model check or proof, depending on how strict it is)",
  "This is very exciting because potentially for the first time we can write programs that are formally correct, and this has real implications for applications like security (in a day in age where AI cyber capabilities become increasingly potent in an environment of insecure, human-coded software)",
  "If you think about it, this is how large codebases have always worked. At the org level, there are frontend developers, backend developers, QA engineers, and DevOps. Agents are automating more of the implementation. Since they can produce way more code than humans can, we need to place more emphasis on constraining their output from noise into signal.",
  "Today, formal verification with agents mostly looks like using languages such as Lean 4 or TLA+ to write proofs and formalize behaviors of the program. There are also different levels of formal verification. Types, such as those in TypeScript, are a form of formal verification. You assert that a variable is a string and the type checker checks that property. TLA+ lets you model a program and explore its reachable states. Lean and TLAPS can prove properties about a formal model.",
  "This comes with some inherent problems.",
  "First, you need to ensure your stated intent matches the behavior you want. These are logic or “intent mismatch” errors. You can correctly verify the wrong thing.",
  "Then you need to keep a separate file in sync. If you have Dashboard.tsx, you may also need a Dashboard.tla file to model check or prove it.",
  "There are also issues with the specificity of the spec. If the spec doesn’t match the code, it is wrong. This can happen when the initial model is incomplete or when the code changes and the spec becomes outdated.",
];

const INTERNALS_PARAGRAPHS = [
  "Under the hood, I ended up reimplementing all of TLA+, including the prover and solver backends, in TypeScript. Dubious if this was a good idea, but I think you need control over everything to do it well.",
  "I also wanted it to run in the browser lol, and only Z3 had a WASM build.",
  "Owning the stack means TLA-ts can preserve information from the original TypeScript, generate the model, check it, and map the result back to the original program. The tool is designed for agents working on normal codebases, not only for people who already know TLA+.",
];

const LIMITS_PARAGRAPHS = [
  "This is an early research preview and my pet project. It’s not perfect and requires a lot of work.",
  "TLA-ts will misunderstand code. Some programs create too many states to check. A bad property can produce a meaningless result. A passing check only applies to the model, bounds, and properties you gave it.",
  "Formal verification also doesn’t replace tests, end to end testing, deterministic simulation testing, human QA, or observability. These are all strategies for checking different parts of a program.",
  "TLA+ is one such strategy. I think it’s the most exhaustive, but also the most difficult.",
];

const REASON_PARAGRAPHS = [
  "A lot of current approaches are still shallow. Lints, skills, AGENTS.md, and extra review agents can all help. But everything is a function of compute. If you had unlimited tokens and time, you could let agents review each other forever. Tokens are slow and expensive, so you need strategies that direct agents toward useful work.",
  "Formal verification gives the agent a property to check and a counterexample when it fails.",
  "This is similar to why models have advanced so quickly in math. Once you define a metric that a model can hillclimb, it gets better. A proof either checks or it doesn’t.",
  "Coding has strong signals too, but they stop short of correctness. The program compiles. The types pass. The tests pass. The UI looks right. Some unexpected sequence can still break the program.",
  "People don’t understand all the code their software contains, and this trend will continue. Traditionally, we handled that with human review, architecture, tests, lints, QA, security teams, and observability.",
  "Agents can now produce more code than those systems were designed to check. We need better ways to verify AI generated code.",
];

const NEXT_PARAGRAPHS = [
  "If we can formalize programs, we can get advances like we’ve had in math. Agents can write code, check its behavior, find counterexamples, fix them, and repeat.",
  "JavaScript runs everywhere. It runs on servers, mobile devices, desktop apps, and basically the entire web. We should probably make more of it correct.",
  "TLA-ts only works for TypeScript and JavaScript today. But if this works, we should do it for every language.",
  "This is open source, so please try it and contribute ideas or issues:",
];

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
        I’m excited to share a preview of TLA-ts, a tool I’ve been building to formally verify
        TypeScript. It takes your existing TypeScript or JavaScript code, turns it into a TLA+
        model, and helps your coding agent find sequences of events that break things. If you
        haven’t seen it yet, ask your agent to check out the website or poke around the GitHub repo.
      </p>
      <ProjectLinks />
      <Install />
      <Section.Root>
        <Section.Title>{BACKGROUND_TITLE}</Section.Title>
        {BACKGROUND_PARAGRAPHS.map((paragraph) => (
          <p key={paragraph} className="text-pretty">
            {paragraph}
          </p>
        ))}
        <p className="text-pretty">
          Software engineering has also completely changed. In the past I had felt it pretty
          impractical to handwrite a proof, but when AI coding (at least code generation) was
          solved, it sparked my attention. Now there’s a significant amount of hype of very prolific
          developers (See{" "}
          <Link href="https://x.com/bcherny/status/2102543349102338309">Boris tweet</Link>,{" "}
          <Link href="https://x.com/poteto/status/2118416074601545968">poteto tweet</Link>) using
          formal verification to check systems for bugs.
        </p>
        {SHIFT_PARAGRAPHS.map((paragraph) => (
          <p key={paragraph} className="text-pretty">
            {paragraph}
          </p>
        ))}
        <Article.Aside>
          if you kind of think about it, this is how large codebases have always been done, on an
          org level there are frontend devs, backend devs, QA engineers, DevOps, just now agents are
          automating the former, and since agents can produce way more code humans can, it now
          requires a greater emphasis on how to constrain the outputs from noise to signal.
        </Article.Aside>
      </Section.Root>
      <Section.Root>
        <Section.Title>{TODAY_TITLE}</Section.Title>
        {TODAY_PARAGRAPHS.map((paragraph) => (
          <p key={paragraph} className="text-pretty">
            {paragraph}
          </p>
        ))}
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
          <strong>Roughly:</strong>
        </p>
        <p className="text-pretty">TypeScript → TLA+ → model checker / solver → output</p>
        <p className="text-pretty">
          You still need to state what you expect the program to do. There’s no way around that.
          TLA-ts instead tries to remove the second implementation you would otherwise need to
          maintain.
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
          {"next() is called\n→ the source sends a value\n→ the promise resolves"}
        </p>
        <p className="text-pretty">But a different ordering breaks it:</p>
        <p className="whitespace-pre-line">
          {
            "next() is called\n→ next() is called again\n→ the source closes\n→ the first promise never settles"
          }
        </p>
        <p className="text-pretty">
          Each individual operation can look correct. The bug only exists in the ordering.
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
          I tried TLA-ts on more than 100 JavaScript packages and found {BUG_COUNT} bugs.
        </p>
        <CaseStudies />
        <p className="text-pretty">
          A lot of the bugs involved ordering, retries, cancellation, initialization, or cleanup.
          Each function looked reasonable on its own. A particular sequence of calls put the program
          into a state its author didn’t expect.
        </p>
        <p className="text-pretty">
          I did this with my agent. It inspected a package, identified useful properties, ran
          TLA-ts, and investigated the output. When it found a real failure, the counterexample gave
          it a concrete sequence to fix.
        </p>
        <p className="text-pretty">
          That workflow is the point. You shouldn’t need to become a formal methods expert to check
          a TypeScript package.
        </p>
        <p className="text-pretty">
          <strong>The interface is:</strong>
        </p>
        <p>
          <InlineCode>npx tla</InlineCode>
        </p>
        <p className="text-pretty">Or ask your agent to run it on your code.</p>
      </Section.Root>
      <Section.Root>
        <Section.Title>{INTERNALS_TITLE}</Section.Title>
        {INTERNALS_PARAGRAPHS.map((paragraph) => (
          <p key={paragraph} className="text-pretty">
            {paragraph}
          </p>
        ))}
      </Section.Root>
      <Section.Root>
        <Section.Title>{LIMITS_TITLE}</Section.Title>
        {LIMITS_PARAGRAPHS.map((paragraph) => (
          <p key={paragraph} className="text-pretty">
            {paragraph}
          </p>
        ))}
      </Section.Root>
      <Section.Root>
        <Section.Title>{REASON_TITLE}</Section.Title>
        {REASON_PARAGRAPHS.map((paragraph) => (
          <p key={paragraph} className="text-pretty">
            {paragraph}
          </p>
        ))}
      </Section.Root>
      <Section.Root>
        <Section.Title>{NEXT_TITLE}</Section.Title>
        <p className="text-pretty">
          I’ve always been obsessed with the dream of formalizing all software. I mean… who isn’t?
          It’s the holy grail (
          <Link href="https://x.com/aidenybai/status/2113410369356226944">my tweet</Link>), and the
          implications are incredibly useful.
        </p>
        {NEXT_PARAGRAPHS.map((paragraph) => (
          <p key={paragraph} className="text-pretty">
            {paragraph}
          </p>
        ))}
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
