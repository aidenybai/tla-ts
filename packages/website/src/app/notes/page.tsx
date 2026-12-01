import { Article } from "@/components/article";
import { Footer } from "@/components/footer";
import { Section } from "@/components/section";

const FORMAL_VERIFICATION_TITLE = "On formal verification";

const FORMAL_VERIFICATION_PARAGRAPHS = [
  "Recently I’ve been really into formal verification. I had previously learned about Lean in 2023 and wasn’t particularly blown away (I mostly wrote it off as a gimmick that really smart math-adjacent people were into).",
  "Jump to 2026 and my entire profession as a software engineer has completely changed. In the past I had felt it pretty impractical to handwrite a proof, but when AI coding (at least code generation) was solved, it sparked my attention. Now there’s a significant amount of hype of very prolific developers (See Boris tweet, poteto tweet) using formal verification to check systems for bugs.",
  "I think broadly software engineering is going through a large shift from handwriting code to more of a process of “verification engineering” (cite whoever coined this). Agents are great at generating code and it’s obviously impractical to try and code review all of it. Instead, you kind of want to design an “environment” where the agent can match whatever your intent is.",
  "Since 2023/24, this started off as human review → adversarial code review → agents writing better e2e tests → swarms of adversarial agents → new innovations like DST (deterministic simulation testing) or formal verification. This is an incredibly exciting time as coding is evolving to creating the system/environment of a program rather than doing the program itself.",
  "Aside: if you kind of think about it, this is how large codebases have always been done, on an org level there are frontend devs, backend devs, QA engineers, DevOps, just now agents are automating the former, and since agents can produce way more code humans can, it now requires a greater emphasis on how to constrain the outputs from noise to signal.",
  "Today, formal verification with agents (for software engineering) mostly looks like using languages like Lean 4 or TLA+ to write proofs and formalize certain behaviors of the program. There are also different levels of formal verification. Types (e.g. in TypeScript) are a form of formal verification (you assert that a variable is a string), TLA+ allows for model checking (pre-iterate through the states of program), and Lean/TLAPS for fully proving out some program.",
  "This comes with some inherent problems. First, you need to ensure your intent matches the behavior of the program (these are typically logic or “intent mismatch” errors). If the intent matches, then you need to keep a separate file in sync (e.g. if you have Dashboard.tsx, you also need a Dashboard.tla file to model check/prove it). There are also issues with the specificity of the spec, if the spec doesn’t match the code in the program, it is wrong (this can also happen when the code drifts and the spec is outdated).",
  "This is why I’m introducing TLA-ts. I’m a JavaScript nerd at heart and traditionally JavaScript code has been honestly unreliable to write (for a set of many reasons). TypeScript has solved some of these problems - but what if you took it to the max? TLA-ts takes your existing codebase, and formally verifies it (you can model check or proof, depending on how strict it is)",
  "This is very exciting because potentially for the first time we can write programs that are formally correct, and this has real implications for applications like security (in a day in age where AI cyber capabilities become increasingly potent in an environment of insecure, human-coded software)",
];

const Page = () => (
  <Article.Root>
    <Article.Navigation>
      <Article.Home />
      <Article.Contents>
        <Article.ContentsLink>{FORMAL_VERIFICATION_TITLE}</Article.ContentsLink>
      </Article.Contents>
    </Article.Navigation>
    <Article.Title>Notes</Article.Title>
    <Article.Body>
      <p className="text-pretty">what is formal verification? what does model checking do?</p>
      <hr />
      <Section.Root>
        <Section.Title>{FORMAL_VERIFICATION_TITLE}</Section.Title>
        {FORMAL_VERIFICATION_PARAGRAPHS.map((paragraph) => (
          <p key={paragraph} className="text-pretty">
            {paragraph}
          </p>
        ))}
      </Section.Root>
    </Article.Body>
    <Footer />
  </Article.Root>
);

export default Page;
