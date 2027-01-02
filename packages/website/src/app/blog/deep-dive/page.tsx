import { snippets } from "virtual:site-data";
import { Article } from "@/components/article";
import { Code } from "@/components/code";
import { Footer } from "@/components/footer";
import { LiveCheck } from "@/components/live-check";
import { ProjectLinks } from "@/components/project-links";
import { Section } from "@/components/section";
import { InlineCode } from "@/components/ui/inline-code";
import { Link } from "@/components/ui/link";

const EXAMPLE_TITLE = "A deposit that goes missing";
const TRANSLATION_TITLE = "Where a direct translation breaks";
const JAVASCRIPT_TITLE = "JavaScript, written in TLA+";
const CANONICAL_TITLE = "One state for each heap";
const SPEED_TITLE = "Running the model fast";
const TLC_TITLE = "A port of TLC, down to Java's hash codes";
const CONFORMANCE_TITLE = "Checking the ports against the real tools";
const TYPED_TITLE = "The fast path for TLA+ specs";
const PROOF_TITLE = "Proving with ports of Z3, Zenon and Isabelle";
const BROWSER_TITLE = "Running in a browser tab";
const LIMITS_TITLE = "What TLA-ts can't do yet";
const CORE_TITLE = "The core idea";

interface SnippetProps {
  name: string;
}

const Snippet = (props: SnippetProps) => (
  <Code.Root source={snippets[props.name]}>
    <Code.Content />
  </Code.Root>
);

const ExampleSection = () => (
  <Section.Root>
    <Section.Title>{EXAMPLE_TITLE}</Section.Title>
    <Article.Paragraph>
      The running example is a bank deposit. <InlineCode>deposit</InlineCode> asks for the balance,
      waits for the answer and writes the balance plus 1. <InlineCode>respond</InlineCode> answers
      one waiting request with the balance from when the request was made, like a database reply
      that arrives late.
    </Article.Paragraph>
    <LiveCheck source={snippets["deep-dive-deposit.ts.txt"]} fileName="deposit.ts" />
    <Article.Paragraph>The file exports two actions and one invariant:</Article.Paragraph>
    <ul className="flex list-disc flex-col gap-1.5 pl-5 text-pretty marker:text-faint">
      <Article.Item>
        <InlineCode>deposit</InlineCode> starts a read and waits for it. It writes the new balance
        when the answer comes.
      </Article.Item>
      <Article.Item>
        <InlineCode>respond</InlineCode> answers read 0 or read 1. The type{" "}
        <InlineCode>0 | 1</InlineCode> gives TLA-ts the two values to try.
      </Article.Item>
      <Article.Item>
        <InlineCode>countsEveryDeposit</InlineCode> says that after two deposits, the balance is 2.
      </Article.Item>
    </ul>
    <Article.Paragraph>
      TLA-ts calls every action from every state it reaches. Run{" "}
      <InlineCode>npx tla deposit.ts</InlineCode> and it finds a state where the invariant fails.
      This is the trace it prints, without the <InlineCode>reads</InlineCode> lines after state 2:
    </Article.Paragraph>
    <Snippet name="deep-dive-trace.txt" />
    <Article.Paragraph>Read the trace from the top:</Article.Paragraph>
    <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-pretty marker:text-faint">
      <Article.Item>
        Both <InlineCode>deposit</InlineCode> calls start. Each one stores a read of balance 0 and
        waits.
      </Article.Item>
      <Article.Item>
        <InlineCode>respond(0)</InlineCode> answers the first read. The first deposit resumes and
        writes 1.
      </Article.Item>
      <Article.Item>
        <InlineCode>respond(1)</InlineCode> answers the second read with the 0 it stored. The second
        deposit writes 0 + 1, which is 1 again.
      </Article.Item>
    </ol>
    <Article.Paragraph>
      Two deposits finished, and the balance is 1. Nothing in the file lists this order. TLA-ts
      reached it because it tries every order of the calls.
    </Article.Paragraph>
  </Section.Root>
);

const TranslationSection = () => (
  <Section.Root>
    <Section.Title>{TRANSLATION_TITLE}</Section.Title>
    <Article.Paragraph>
      The <Link href="https://github.com/aidenybai/tla-ts#how-it-works">README</Link> shows a
      counter as a short TLA+ module, where <InlineCode>count += 1</InlineCode> becomes{" "}
      <InlineCode>count' = count + 1</InlineCode>. That translation works because every operation in
      the counter has a meaning in TLA+. Here is the same approach applied to the deposit:
    </Article.Paragraph>
    <Snippet name="deep-dive-naive.txt" />
    <Article.Paragraph>
      The deposit breaks the direct translation in three places:
    </Article.Paragraph>
    <ul className="flex list-disc flex-col gap-1.5 pl-5 text-pretty marker:text-faint">
      <Article.Item>
        <strong>Numbers</strong>: TLA+ <InlineCode>+</InlineCode> adds integers with no limit.
        JavaScript <InlineCode>+</InlineCode> rounds to a 64-bit float and joins strings. In
        JavaScript, <InlineCode>2 ** 53 + 1 === 2 ** 53</InlineCode> is true, but the TLA+ sum is
        9007199254740993.
      </Article.Item>
      <Article.Item>
        <strong>Closures</strong>: <InlineCode>reads</InlineCode> holds{" "}
        <InlineCode>resolve</InlineCode>, a function that closes over a promise. TLA+ values are
        numbers, strings, sets, functions, records and sequences. None of them is a closure or an
        object with an identity.
      </Article.Item>
      <Article.Item>
        <strong>Await</strong>: the rest of <InlineCode>deposit</InlineCode> runs later, inside a{" "}
        <InlineCode>respond</InlineCode> call. The state must hold that waiting code and its local
        variable <InlineCode>current</InlineCode>.
      </Article.Item>
    </ul>
    <Article.Paragraph>
      The root cause is that TLA+ has no values for most of a JavaScript program's state: its
      objects, its closures and its waiting code. So TLA-ts doesn't translate your code into TLA+
      values. It describes JavaScript itself in TLA+, and keeps your whole program in one variable.
    </Article.Paragraph>
  </Section.Root>
);

const JavaScriptSection = () => (
  <Section.Root>
    <Section.Title>{JAVASCRIPT_TITLE}</Section.Title>
    <Article.Paragraph>
      The package's <InlineCode>ecmascript</InlineCode> folder holds 45,997 lines of TLA+. Its main
      module, <InlineCode>JS.tla</InlineCode>, has 21,844 lines and 2,285 definitions, built from 48
      files. It follows the ECMAScript specification, and 714 of its lines cite a section of it.
    </Article.Paragraph>
    <Article.Paragraph>
      TLA-ts compiles <InlineCode>deposit.ts</InlineCode> into a module named{" "}
      <InlineCode>ProgramCode</InlineCode>, which extends the JavaScript modules. These are the
      lines that matter:
    </Article.Paragraph>
    <Snippet name="deep-dive-module.txt" />
    <Article.Paragraph>
      The whole program lives in one variable, <InlineCode>heap</InlineCode>. It holds every object,
      every scope that a closure captured and the queue of promise jobs. Each action runs one call
      through <InlineCode>JS.tla</InlineCode>. Then <InlineCode>SettleJobs</InlineCode> runs the
      queued promise jobs until none is left.
    </Article.Paragraph>
    <Article.Paragraph>
      Parameter types become sets. <InlineCode>index: 0 | 1</InlineCode> became{" "}
      <InlineCode>{"\\E index \\in {0, 1}"}</InlineCode>, so the checker tries both values. Strings
      become sequences of UTF-16 code units, which is how JavaScript defines them. The name{" "}
      <InlineCode>respond</InlineCode> appears as{" "}
      <InlineCode>{"<<114, 101, 115, 112, 111, 110, 100>>"}</InlineCode>.
    </Article.Paragraph>
    <Article.Paragraph>This model resolves the three problems:</Article.Paragraph>
    <ul className="flex list-disc flex-col gap-1.5 pl-5 text-pretty marker:text-faint">
      <Article.Item>
        <strong>Numbers</strong>: <InlineCode>+</InlineCode> runs the addition in{" "}
        <InlineCode>ESNumber</InlineCode>, which rounds like a 64-bit float. A file that checks{" "}
        <InlineCode>2 ** 53 + 1 === 2 ** 53</InlineCode> and{" "}
        <InlineCode>"1" + 1 === "11"</InlineCode> passes, as it does in Node.
      </Article.Item>
      <Article.Item>
        <strong>Closures</strong>: <InlineCode>resolve</InlineCode> is an object on the heap with a
        numeric id, so a record can point to it.
      </Article.Item>
      <Article.Item>
        <strong>Await</strong>: at the <InlineCode>await</InlineCode>,{" "}
        <InlineCode>JS.tla</InlineCode> suspends <InlineCode>deposit</InlineCode>. It stores the
        rest of the function, with <InlineCode>current</InlineCode>, in the callback that the
        promise holds. <InlineCode>respond(0)</InlineCode> resolves the promise, and the job queue
        runs the callback. That's why the first deposit finishes inside{" "}
        <InlineCode>respond(0)</InlineCode>.
      </Article.Item>
    </ul>
    <Article.Paragraph>
      The same mechanism sets where calls interleave. An <InlineCode>async</InlineCode> export runs
      to its end in one step, through every <InlineCode>await</InlineCode>. Another action runs
      between its parts only when it awaits a promise that only another action settles. In the
      example, that action is <InlineCode>respond</InlineCode>.
    </Article.Paragraph>
    <Article.Paragraph>
      TLA-ts checks <InlineCode>JS.tla</InlineCode> against{" "}
      <Link href="https://github.com/tc39/test262">test262</Link>, the official conformance suite
      for JavaScript. It compiles each test and model checks it. On November 8, 2026, 831 of 53,755
      tests passed. On December 7, 51,538 passed, which is 95.9%.
    </Article.Paragraph>
  </Section.Root>
);

const CanonicalSection = () => (
  <Section.Root>
    <Section.Title>{CANONICAL_TITLE}</Section.Title>
    <Article.Paragraph>
      A heap creates a new problem. It numbers objects in the order the program creates them. Two
      orders of calls can reach the same program state but create its objects in a different order.
      If the checker compared raw heaps, it would store both as different states and search each one
      again.
    </Article.Paragraph>
    <Article.Paragraph>
      So before it stores a state, TLA-ts calls <InlineCode>CanonicalStateOf</InlineCode>. It walks
      the heap from its roots, such as scopes, changed objects and modules. It renumbers each object
      in the order it reaches it. Two heaps that differ only in their ids then become the same
      value.
    </Article.Paragraph>
  </Section.Root>
);

const SpeedSection = () => (
  <Section.Root>
    <Section.Title>{SPEED_TITLE}</Section.Title>
    <Article.Paragraph>
      Interpreting <InlineCode>JS.tla</InlineCode> takes many TLA+ operator calls for each
      JavaScript operation. TLA-ts runs the model through three faster layers, and each one falls
      back to the interpreter:
    </Article.Paragraph>
    <ul className="flex list-disc flex-col gap-1.5 pl-5 text-pretty marker:text-faint">
      <Article.Item>
        The step engine compiles the operators of <InlineCode>ProgramCode</InlineCode> into
        JavaScript and runs them on a mutable heap. When it can't run an operator, it counts a
        fallback and interprets that operator.
      </Article.Item>
      <Article.Item>
        The evaluator compiles <InlineCode>JS.tla</InlineCode> operators into JavaScript with{" "}
        <InlineCode>new Function</InlineCode> after 200,000 calls.
      </Article.Item>
      <Article.Item>
        A lowered state stores the heap as plain values when the program allows it. When it doesn't,
        TLA-ts runs the check again on the full heap.
      </Article.Item>
    </ul>
    <Article.Paragraph>
      The step engine and the evaluator each have a differential mode.{" "}
      <InlineCode>TLA_TS_STEP_ENGINE=differential</InlineCode> runs the step engine and the
      interpreter side by side and throws at the first difference.{" "}
      <InlineCode>TLA_TS_NATIVE=differential</InlineCode> does the same for the evaluator.
    </Article.Paragraph>
  </Section.Root>
);

const TlcSection = () => (
  <Section.Root>
    <Section.Title>{TLC_TITLE}</Section.Title>
    <Article.Paragraph>
      The checker that runs the model is a TypeScript port of{" "}
      <Link href="https://github.com/tlaplus/tlaplus">TLC</Link>, the TLA+ model checker. It also
      checks plain TLA+ specs with <InlineCode>npx tla Spec.tla</InlineCode>. It reads the same{" "}
      <InlineCode>.cfg</InlineCode> file, takes TLC's options and prints TLC's output.
    </Article.Paragraph>
    <Article.Paragraph>
      The search is breadth first, like TLC's, which is why the deposit trace is the shortest one.
      The queue is an array of states, with parents, actions and depths in parallel arrays. A table
      of 30-bit hashes finds possible duplicates, and a full comparison confirms each one.
    </Article.Paragraph>
    <Article.Paragraph>
      Printing TLC's exact output means copying details of Java. TLC prints variables in the order
      of SANY's symbol table, which is a Java <InlineCode>HashMap</InlineCode>. So TLA-ts reproduces
      these Java details:
    </Article.Paragraph>
    <ul className="flex list-disc flex-col gap-1.5 pl-5 text-pretty marker:text-faint">
      <Article.Item>
        Java's <InlineCode>String.hashCode</InlineCode> and the bucket order of a{" "}
        <InlineCode>HashMap</InlineCode>, for TLC's variable order
      </Article.Item>
      <Article.Item>
        <InlineCode>java.util.Random</InlineCode>, so <InlineCode>-seed 4</InlineCode> makes the
        same random choices as TLC
      </Article.Item>
      <Article.Item>
        TLC's 64-bit fingerprints, to print the same estimate of the chance of a hash collision
      </Article.Item>
      <Article.Item>
        TLC's order for strings, which is the order TLC first read them, not the alphabet
      </Article.Item>
    </ul>
    <Article.Paragraph>
      The rule is to match TLC except where TLC is wrong. Where TLC gives a wrong answer, crashes or
      hangs, TLA-ts gives the correct result and marks the place with a comment. The source has 307
      of these comments, and 177 of them are about TLC. Here are two:
    </Article.Paragraph>
    <Snippet name="deep-dive-deviations.ts.txt" />
  </Section.Root>
);

const ConformanceSection = () => (
  <Section.Root>
    <Section.Title>{CONFORMANCE_TITLE}</Section.Title>
    <Article.Paragraph>
      Exact output turns each reference tool into a test oracle. Any difference in a transcript is a
      bug in TLA-ts, unless a deviation comment explains it.
    </Article.Paragraph>
    <Article.Paragraph>
      The conformance package holds 61,569 TLC tests and 1,360 tlapm tests, and 54,095 of the TLC
      tests are generated. Each <InlineCode>.tla</InlineCode> file stores the exit code and the full
      transcript that the real tool printed for it.
    </Article.Paragraph>
    <Article.Paragraph>
      A test passes only if the exit code, the messages, the whole transcript and any written files
      match. First, the runner masks the values that change between runs, such as dates, durations,
      paths and Java object ids. The list of known failures is empty, so CI fails on any mismatch.
    </Article.Paragraph>
    <Article.Paragraph>
      312 tests carry a <InlineCode>correct:</InlineCode> block, which records the right result
      where the reference tool is wrong. A separate workflow runs the real TLC again to check that
      the recordings still match it.
    </Article.Paragraph>
  </Section.Root>
);

const TypedSection = () => (
  <Section.Root>
    <Section.Title>{TYPED_TITLE}</Section.Title>
    <Article.Paragraph>
      For a plain TLA+ spec, TLA-ts tries a typed tier before the interpreter. It infers a type for
      each variable and packs each state into arrays of numbers and booleans. Then it compiles{" "}
      <InlineCode>Init</InlineCode>, <InlineCode>Next</InlineCode>, the invariants and the hash
      function into JavaScript.
    </Article.Paragraph>
    <Article.Paragraph>
      If the typed tier can't compile a spec, the interpreter checks it. When the typed tier finds a
      violation, the checker replays the trace through the interpreter before it reports it.
      TypeScript programs don't use the typed tier yet. They run on the step engine.
    </Article.Paragraph>
    <Article.Paragraph>
      Workers split the search into chunks of 2,048 states. The main thread merges their results in
      chunk order. Each state then gets the same index as in a search on one thread.
    </Article.Paragraph>
    <Article.Paragraph>
      On one worker, TLA-ts checks the 542 conformance models in 403.3&nbsp;s, and TLC takes
      986.6&nbsp;s. Both report the same state counts.{" "}
      <Link href="/docs/benchmarks">Benchmarks</Link> lists the times for each spec.
    </Article.Paragraph>
  </Section.Root>
);

const ProofSection = () => (
  <Section.Root>
    <Section.Title>{PROOF_TITLE}</Section.Title>
    <Article.Paragraph>
      <InlineCode>npx tla tlapm Module.tla</InlineCode> runs a port of{" "}
      <Link href="https://proofs.tlapl.us">tlapm</Link>, the TLA+ proof manager. It turns each step
      of a proof into obligations and sends each one to the backends in this order:
    </Article.Paragraph>
    <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-pretty marker:text-faint">
      <Article.Item>SMT, with a limit of 5&nbsp;s</Article.Item>
      <Article.Item>Zenon, with a limit of 10&nbsp;s</Article.Item>
      <Article.Item>Isabelle, with a limit of 30&nbsp;s</Article.Item>
    </ol>
    <Article.Paragraph>
      An obligation counts as proved as soon as one backend proves it, and the later backends don't
      run. A step that names its provers uses those instead. Each backend is a TypeScript port that
      runs inside the <InlineCode>tla</InlineCode> process:
    </Article.Paragraph>
    <ul className="flex list-disc flex-col gap-1.5 pl-5 text-pretty marker:text-faint">
      <Article.Item>
        <strong>SMT</strong>: a port of Z3 5.3.2 in 159,543 lines. It has Z3's SAT core, e-graph,
        arithmetic, rewriters and quantifier instantiation.
      </Article.Item>
      <Article.Item>
        <strong>Zenon</strong>: a port of the Zenon tableau prover and its TLA+ extension, in 14,944
        lines.
      </Article.Item>
      <Article.Item>
        <strong>Isabelle</strong>: a port of Isabelle's core logic, its Isar proof language and its
        automatic provers, in 16,684 lines.
      </Article.Item>
      <Article.Item>
        <strong>PTL</strong>: a decision procedure for propositional temporal logic. It reads the
        input that tlapm gives LS4. It decides that input with a SAT solver and a search for
        strongly connected components.
      </Article.Item>
    </ul>
    <Article.Paragraph>
      The Z3 port follows Z3's search step for step. Z3 numbers its terms and reuses a freed number
      before it makes a new one, last freed first. Those numbers order its decisions, so the port
      reuses them the same way:
    </Article.Paragraph>
    <Snippet name="deep-dive-z3.ts.txt" />
    <Article.Paragraph>
      The ports leave out unsound rules. Zenon's rule for a subset of an intersection is unsound,
      because it builds both subsets from the second set. The port applies the sound rule.
    </Article.Paragraph>
    <Article.Paragraph>
      TLA-ts never runs a solver from your <InlineCode>PATH</InlineCode>. A step that names a prover
      without a port reports <InlineCode>{"tla-ts has no <prover> backend"}</InlineCode>. On
      December 15, all 1,873 tlapm results in the recorded corpus matched the real tlapm. The proof
      corpus produced the same 31,958 obligation texts.
    </Article.Paragraph>
  </Section.Root>
);

const BrowserSection = () => (
  <Section.Root>
    <Section.Title>{BROWSER_TITLE}</Section.Title>
    <Article.Paragraph>
      The check at the top of this post runs in your browser. A web worker loads the TypeScript
      compiler and the checker, compiles the file to TLA+ and checks it. The JavaScript model comes
      prepared at build time, so the page doesn't parse <InlineCode>JS.tla</InlineCode>.
    </Article.Paragraph>
    <Article.Paragraph>
      A repository rule keeps the library safe for the browser. The error classes import nothing
      from Node, and the CLI loads the TypeScript compiler only when it runs a TypeScript file. Code
      that needs Node, such as worker threads, loads through a dynamic{" "}
      <InlineCode>import()</InlineCode>.
    </Article.Paragraph>
  </Section.Root>
);

const LimitsSection = () => (
  <Section.Root>
    <Section.Title>{LIMITS_TITLE}</Section.Title>
    <Article.Paragraph>TLA-ts has these limits today:</Article.Paragraph>
    <ul className="flex list-disc flex-col gap-1.5 pl-5 text-pretty marker:text-faint">
      <Article.Item>
        An <InlineCode>async</InlineCode> export interleaves at an <InlineCode>await</InlineCode>{" "}
        only when another action settles the promise. To find a race, you write that action, as{" "}
        <InlineCode>respond</InlineCode> does here.
      </Article.Item>
      <Article.Item>
        Parameters take small sets of values. A <InlineCode>number</InlineCode> takes -3 to 3, a{" "}
        <InlineCode>string</InlineCode> takes <InlineCode>""</InlineCode>,{" "}
        <InlineCode>"a"</InlineCode> and <InlineCode>"b"</InlineCode>, and an array holds at most 3
        items. A bug that needs other values goes unfound unless a type includes them.
      </Article.Item>
      <Article.Item>
        Positions in a trace point into the generated <InlineCode>ProgramCode</InlineCode>, not into
        your <InlineCode>.ts</InlineCode> file.
      </Article.Item>
      <Article.Item>
        2,217 test262 tests don't pass yet. Each one is a program TLA-ts can't translate, a test it
        skips or a run that runs out of memory. The recording script refuses any run where a test
        gives a wrong result.
      </Article.Item>
      <Article.Item>
        The search covers every state within those bounds, and the number of states grows with each
        action and value you add.
      </Article.Item>
    </ul>
  </Section.Root>
);

const CoreSection = () => (
  <Section.Root>
    <Section.Title>{CORE_TITLE}</Section.Title>
    <Article.Paragraph>
      TLA-ts doesn't reduce your program to fit TLA+. It writes JavaScript's semantics in TLA+ and
      checks your code against them, with a checker that prints what TLC prints.
    </Article.Paragraph>
    <Article.Paragraph>
      Each layer has a reference to compare against. test262 checks <InlineCode>JS.tla</InlineCode>,
      TLC's transcripts check the checker, and tlapm's results check the provers. The interpreter
      checks each fast path that replaces it.
    </Article.Paragraph>
    <Article.Paragraph>
      This post leaves out liveness checking, symmetry, SANY's error reports, the PlusCal validator
      and React components. The <Link href="/docs">docs</Link> and the{" "}
      <Link href="https://github.com/aidenybai/tla-ts">source</Link> cover them.
    </Article.Paragraph>
    <ProjectLinks />
  </Section.Root>
);

const Page = () => (
  <Article.Root>
    <Article.Navigation>
      <Article.Back href="/">Home</Article.Back>
      <Article.Contents>
        <Article.ContentsLink>{EXAMPLE_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{TRANSLATION_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{JAVASCRIPT_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{CANONICAL_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{SPEED_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{TLC_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{CONFORMANCE_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{TYPED_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{PROOF_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{BROWSER_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{LIMITS_TITLE}</Article.ContentsLink>
        <Article.ContentsLink>{CORE_TITLE}</Article.ContentsLink>
      </Article.Contents>
    </Article.Navigation>
    <div id="content">
      <Article.Title>A deep dive into TLA-ts</Article.Title>
      <Article.Byline
        author="Aiden Bai"
        authorHref="https://aidenybai.com"
        date="2026-12-19"
        readTime={"11\u00a0min read"}
      >
        December 19, 2026
      </Article.Byline>
      <Article.Body>
        <Article.Paragraph>
          TLA-ts checks a TypeScript file against the properties you export from it. You run{" "}
          <InlineCode>npx tla deposit.ts</InlineCode>, and it prints the shortest sequence of calls
          that breaks one of them. It runs in Node or in a browser tab, and it starts no JVM.
        </Article.Paragraph>
        <Article.Paragraph>
          My <Link href="/blog">first post</Link> covers why I built it. This one covers how it
          works, in 458,000 lines of TypeScript and 46,000 lines of TLA+. It follows one file
          through every stage, then covers the ports of the tools that TLA+ users already run:
        </Article.Paragraph>
        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-pretty marker:text-faint">
          <Article.Item>TLC, the model checker, written in Java</Article.Item>
          <Article.Item>SANY, the parser, also written in Java</Article.Item>
          <Article.Item>tlapm, the proof manager, written in OCaml</Article.Item>
          <Article.Item>Z3, Zenon and Isabelle, the provers that tlapm calls</Article.Item>
        </ul>
        <Article.Paragraph>
          The last sections cover how the ports stay faithful to those tools, and what TLA-ts can't
          do yet.
        </Article.Paragraph>
        <ExampleSection />
        <TranslationSection />
        <JavaScriptSection />
        <CanonicalSection />
        <SpeedSection />
        <TlcSection />
        <ConformanceSection />
        <TypedSection />
        <ProofSection />
        <BrowserSection />
        <LimitsSection />
        <CoreSection />
      </Article.Body>
    </div>
    <Footer />
  </Article.Root>
);

export default Page;
