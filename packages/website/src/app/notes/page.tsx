import { cn } from "cn";
import { Article } from "@/components/article";
import { Footer } from "@/components/footer";
import { Section } from "@/components/section";
import { InlineCode } from "@/components/ui/inline-code";

const DEFINITION_TITLE = "What formal verification is";
const TIMING_TITLE = "Why now";
const SPEC_TITLE = "The second file";
const PROJECT_TITLE = "TLA-ts";
const STAKES_TITLE = "Why it matters";

const LIST_CLASS_NAME = "flex flex-col gap-1.5 pl-5 text-pretty marker:text-faint";

const Page = () => (
  <Article.Root>
    <Article.Navigation>
      <Article.Home />
      <Article.Contents>
        <Article.ContentsLink>{DEFINITION_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{TIMING_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{SPEC_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{PROJECT_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{STAKES_TITLE}</Article.ContentsLink>
      </Article.Contents>
    </Article.Navigation>
    <Article.Title>Notes</Article.Title>
    <Article.Body>
      <Section.Root>
        <p className="font-medium text-pretty text-foreground">
          To verify the code you already have
        </p>
        <p className="text-pretty">
          In 2023 I learned about Lean and wasn’t particularly blown away. I wrote it off as a
          gimmick that really smart math-adjacent people were into.
        </p>
        <p className="text-pretty">
          Jump to 2026 and my entire profession as a software engineer has changed. Handwriting a
          proof used to feel impractical. Then agents got good at writing code, and now some very
          prolific developers use formal verification to check their systems for bugs. That got my
          attention.
        </p>
      </Section.Root>
      <Section.Root>
        <Section.Title>{DEFINITION_TITLE}</Section.Title>
        <p className="text-pretty">
          Formal verification means you state what a program should do, then check the program
          against that statement with math. Running it and watching is testing. There are levels.
        </p>
        <ul className={cn(LIST_CLASS_NAME, "list-disc")}>
          <li>
            Types. In TypeScript you assert that a variable is a string, and the compiler checks it.
          </li>
          <li>
            Model checking. TLA+ walks through every state the program can reach and checks each
            one.
          </li>
          <li>Proofs. Lean and TLAPS prove that a property holds in every case.</li>
        </ul>
      </Section.Root>
      <Section.Root>
        <Section.Title>{TIMING_TITLE}</Section.Title>
        <p className="text-pretty">
          Software engineering is shifting from handwriting code to “verification engineering”.
          Agents are great at generating code, and it’s impractical to review all of it. So you
          design an environment where the agent can match your intent.
        </p>
        <p className="text-pretty">
          Since 2023 that environment has gone from human review → adversarial code review → agents
          writing better e2e tests → swarms of adversarial agents → newer ideas like deterministic
          simulation testing and formal verification.
        </p>
        <p className="text-pretty">
          Large codebases have always worked this way. An org has frontend devs, backend devs, QA
          engineers and DevOps. Agents now do the writing, and they produce far more code than
          people can. More of the work is turning that output from noise into signal.
        </p>
      </Section.Root>
      <Section.Root>
        <Section.Title>{SPEC_TITLE}</Section.Title>
        <p className="text-pretty">
          Today, formal verification with agents mostly means writing a spec in Lean 4 or TLA+ next
          to the program. If you have <InlineCode>Dashboard.tsx</InlineCode>, you also keep a{" "}
          <InlineCode>Dashboard.tla</InlineCode>. That second file causes three problems.
        </p>
        <ol className={cn(LIST_CLASS_NAME, "list-decimal")}>
          <li>
            Intent. The spec has to say what you meant. If it doesn’t, you have verified the wrong
            thing.
          </li>
          <li>Sync. Every change to the code needs a matching change to the spec.</li>
          <li>
            Drift. When the code moves and the spec doesn’t, the spec is wrong and nothing tells
            you.
          </li>
        </ol>
      </Section.Root>
      <Section.Root>
        <Section.Title>{PROJECT_TITLE}</Section.Title>
        <p className="text-pretty">
          This is why I’m introducing TLA-ts. I’m a JavaScript nerd at heart, and JavaScript has
          always been unreliable to write. TypeScript solved some of that. TLA-ts takes it to the
          max.
        </p>
        <p className="text-pretty">
          Run <InlineCode>npx tla-ts [file].ts</InlineCode>. TLA-ts takes the TypeScript you already
          have, converts it to TLA+ and checks every state. There is no second file, so there is
          nothing to keep in sync and nothing to drift. You still say what you intend, and you say
          it in the code.
        </p>
      </Section.Root>
      <Section.Root>
        <Section.Title>{STAKES_TITLE}</Section.Title>
        <p className="text-pretty">
          For the first time, we may be able to write everyday programs that are formally correct.
          That matters most for security. AI is getting better at finding holes, and most software
          is insecure and human-coded.
        </p>
        <p className="text-pretty">Three years ago I called this a gimmick. I was wrong.</p>
      </Section.Root>
    </Article.Body>
    <Footer />
  </Article.Root>
);

export default Page;
