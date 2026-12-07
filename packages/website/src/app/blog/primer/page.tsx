import { primer } from "virtual:site-data";
import { Article } from "@/components/article";
import { Code } from "@/components/code";
import { Footer } from "@/components/footer";
import { PlaygroundLink } from "@/components/project-links";
import { Prose, renderProse } from "@/components/prose";
import { Section } from "@/components/section";

const TYPES_TITLE = "You already do this";
const GRAPH_TITLE = "A program is a graph";
const TLA_TITLE = "Reading TLA+";
const ORDER_TITLE = "When order matters";
const CATCH_TITLE = "The catch";
const TYPESCRIPT_TITLE = "The same thing in TypeScript";
const LEAN_TITLE = "Proving it for every input";
const PROGRAMS_TITLE = "Proofs about programs";
const CHOICE_TITLE = "Which one do I use?";
const NEXT_TITLE = "Where to go next";

const TITLES = [
  TYPES_TITLE,
  GRAPH_TITLE,
  TLA_TITLE,
  ORDER_TITLE,
  CATCH_TITLE,
  TYPESCRIPT_TITLE,
  LEAN_TITLE,
  PROGRAMS_TITLE,
  CHOICE_TITLE,
  NEXT_TITLE,
];

const SEARCH_SYNTAX = [
  "`/\\` is “and” and `\\/` is “or”. A stack of `/\\` lines is just one long “and”.",
  "`Type(text)` is the step where the user types. The query changes and a request goes out.",
  "`Respond(text)` is the step where a response arrives. Its first line, `text \\in pending`, says nothing about the next state. It says this step is only allowed while that request is still pending.",
  "`UNCHANGED shown` means `shown' = shown`. You have to say what stays the same, because (remember) nothing here is an assignment.",
  '`\\E text \\in {"a", "ab"}` is “there exists”. A step is allowed if it works for some `text` in that set.',
  "`=>` is “implies”. `ShowsLatest` says that if nothing is pending, then what’s shown matches the query.",
];

const LEVELS = [
  {
    name: "Types",
    input: "Type annotations",
    result: "No call ever passes the wrong kind of value",
    cost: "Can’t say anything about what happens over time",
  },
  {
    name: "Model checking (TLA+)",
    input: "States, steps, and invariants",
    result: "Every state of a small model gets checked, and you get the steps when one fails",
    cost: "Only covers the model you gave it",
  },
  {
    name: "Proofs (Lean, TLAPS)",
    input: "A statement and its proof",
    result: "True for every input, no bound",
    cost: "A lot of work",
  },
];

const RESOURCES = [
  "[Learn TLA+](https://learntla.com/) by Hillel Wayne, which is written for programmers",
  "[Leslie Lamport’s video course](https://lamport.azurewebsites.net/video/videos.html), from the person who made TLA+",
  "[The Natural Number Game](https://adam.math.hhu.de/), which teaches Lean proofs as a game",
  "[Theorem Proving in Lean 4](https://lean-lang.org/theorem_proving_in_lean4/), the official book",
  "[The Math Is Haunted](https://overreacted.io/the-math-is-haunted/) by Dan Abramov, a first look at Lean for programmers",
];

interface SnippetProps {
  name: string;
}

const Snippet = (props: SnippetProps) => (
  <Code.Root source={primer[props.name]}>
    <Code.Content />
  </Code.Root>
);

const Page = () => (
  <Article.Root>
    <Article.Navigation>
      <Article.Home />
      <Article.Contents>
        {TITLES.map((title) => (
          <Article.ContentsLink key={title}>{title}</Article.ContentsLink>
        ))}
      </Article.Contents>
    </Article.Navigation>
    <Article.Title>A Formal Verification Primer</Article.Title>
    <Article.Byline author="Aiden Bai" authorHref="https://aidenybai.com" date="2026-12-07">
      December 7, 2026
    </Article.Byline>
    <Article.Body>
      <Prose>
        In my [last post](/blog/1) I rambled about why I think formal verification matters now, but
        I kind of skipped over what it actually is. This is the primer for that: what formal
        verification means, how TLA+ works, and how Lean works. You don’t need a math background for
        any of it (I’m going to assume you write TypeScript, and that’s about it).
      </Prose>
      <Prose>
        I’ll reuse the three levels from that post: types, model checking, and proofs. Each one
        checks more than the one before it, and each one costs more to use.
      </Prose>
      <Section.Root>
        <Section.Title>{TYPES_TITLE}</Section.Title>
        <Prose>Here’s a function, and a call that gets it wrong:</Prose>
        <Snippet name="types.ts" />
        <Prose>TypeScript refuses it:</Prose>
        <Snippet name="types-error.txt" />
        <Prose>
          What just happened? TypeScript didn’t run `double`. It didn’t try a few inputs to see what
          came out. It looked at the code and worked out that this call can never be right, no
          matter when or where it runs.
        </Prose>
        <Prose>
          That’s formal verification (honestly the smallest version of it, but it counts). You state
          a property, here “`value` is a number”, and a tool checks it against every way the program
          could run, not just the ones you thought to try.
        </Prose>
        <Prose>
          Compare that with a test. A test runs one path through your code and looks at what comes
          out. If you write a hundred tests, you’ve checked a hundred paths.
        </Prose>
        <Prose>
          So why isn’t this enough? Because a type can only say so much. It can say `count` is a
          number. It can’t say `count` stays below 3, or that a search box shows results for the
          thing you actually typed. Those are claims about what a program does over time, and for
          that you need the next level.
        </Prose>
      </Section.Root>
      <Section.Root>
        <Section.Title>{GRAPH_TITLE}</Section.Title>
        <Prose>Let’s start with the most boring program I can think of, a counter:</Prose>
        <Snippet name="counter.ts" />
        <Prose>
          Forget the code for a second and think about what can happen. `count` starts at 0.
          Somebody calls `increment` and it’s 1. Again, and it’s 2.
        </Prose>
        <p className="font-mono text-sm text-foreground">0 → 1 → 2 → 3 → …</p>
        <Prose>
          Each of those numbers is a state (a state is just the value of every variable at one
          moment), and each call is an edge that takes you from one state to the next. Put together
          that’s a graph, and every program has one, it’s just usually way too big to draw.
        </Prose>
        <Prose>
          This is the whole idea behind TLA+. You don’t describe a program as lines that run one
          after another. You describe the states, and the rules for getting from one state to the
          next.
        </Prose>
      </Section.Root>
      <Section.Root>
        <Section.Title>{TLA_TITLE}</Section.Title>
        <Prose>Here’s the counter in TLA+:</Prose>
        <Snippet name="Counter.tla" />
        <Prose>It looks pretty alien, but there are only three things going on.</Prose>
        <Prose>`Init` says where you start: `count` is 0.</Prose>
        <Prose>
          `Next` says what one step looks like. The `'` (people read it as “prime”) means “the value
          in the next state”, so `count' = count + 1` reads as “`count` in the next state is `count`
          right now, plus one”.
        </Prose>
        <Prose>
          It’s really tempting to read that as an assignment, like `count += 1`. It isn’t one. It’s
          a plain true or false statement about two states, the one you’re in and the one after it.
          Going from 0 to 1 makes it true. Going from 0 to 5 makes it false. A TLA+ spec never
          actually does anything, it only says which steps are allowed.
        </Prose>
        <Prose>
          `Small` is the property we care about. It’s also a true or false statement, this time
          about a single state. A property that should hold in every state is called an invariant.
        </Prose>
        <Prose>
          Now you hand this to a model checker (TLC is the one that comes with TLA+). It starts at
          `Init`, follows `Next` to every state it can reach, and checks `Small` in each one. Here’s
          what comes back (I trimmed the output down to the interesting part):
        </Prose>
        <Snippet name="counter-trace.txt" />
        <Prose>
          It found a state where `count &lt; 3` is false, and more importantly it shows you the
          steps that got there. That list of steps is called a trace, or a counterexample, and it’s
          the most useful thing a model checker gives you.
        </Prose>
        <Prose>
          Okay, but you could have told me that. A counter that only goes up is going to pass 3 at
          some point.
        </Prose>
      </Section.Root>
      <Section.Root>
        <Section.Title>{ORDER_TITLE}</Section.Title>
        <Prose>
          The counter is boring because only one thing can ever happen next. Programs get
          interesting when several things can happen, in any order.
        </Prose>
        <Prose>
          Say you have a search box. Every time the user types you send a request, and whenever a
          response comes back you show it. Here’s that as a spec, with a user who can type either
          `a` or `ab`:
        </Prose>
        <Snippet name="Search.tla" />
        <Prose>There’s more syntax this time, so let’s go through it:</Prose>
        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-pretty marker:text-faint">
          {SEARCH_SYNTAX.map((item) => (
            <li key={item}>{renderProse(item)}</li>
          ))}
        </ul>
        <Prose>
          Look at `Next` again. From any state, the user can type `a`, the user can type `ab`, or
          either pending response can arrive. The graph isn’t a straight line anymore, it branches,
          and the model checker walks all of it:
        </Prose>
        <Snippet name="search-trace.txt" />
        <Prose>
          The user typed `a`, then `ab`. The response for `ab` came back first, and then the slow
          response for `a` showed up and overwrote it. The box says `ab` and the results are for
          `a`.
        </Prose>
        <Prose>
          This is the kind of bug I was talking about in the last post. It needs four things to
          happen in exactly the wrong order, and a test only catches it if you already knew to write
          that test. The model checker doesn’t know anything and doesn’t guess, it just tries every
          order.
        </Prose>
      </Section.Root>
      <Section.Root>
        <Section.Title>{CATCH_TITLE}</Section.Title>
        <Prose>
          Did we just prove the search box is broken? Yes. If we fix it and the check passes, did we
          prove it’s correct? Not really, for two reasons.
        </Prose>
        <Prose>
          First, the model checker checked the model, and the model is small on purpose. Our user
          can only type `a` or `ab`. Model checking works by visiting every state, so there has to
          be a finite number of them. The bet (people call it the small scope hypothesis) is that
          most bugs already show up with two or three of everything.
        </Prose>
        <Prose>
          Second, you wrote the spec by hand, in a separate file, in a different language. Nothing
          checks that `Search.tla` matches your real search box, and once somebody changes the code
          it probably won’t.
        </Prose>
      </Section.Root>
      <Section.Root>
        <Section.Title>{TYPESCRIPT_TITLE}</Section.Title>
        <Prose>
          That second problem is the one I made TLA-ts for. You write the model in TypeScript (or
          point it at code you already have) and it turns that into TLA+ for you:
        </Prose>
        <Snippet name="search.ts" />
        <Prose>
          The pieces map over one to one. A top-level `let` is a state variable. An exported
          function that changes state is a step, and TLA-ts tries it with every value of its
          parameter types (that’s the `\E` from before). `if (…) return` is the “only allowed while”
          line. An exported function that returns a boolean is an invariant.
        </Prose>
        <Prose>
          Run `npx tla search.ts` and you get the same four steps back (trimmed again, and `&lt;&lt;
          &gt;&gt;` is how TLA+ writes a list):
        </Prose>
        <Snippet name="search-ts-trace.txt" />
        <div className="flex">
          <PlaygroundLink />
        </div>
      </Section.Root>
      <Section.Root>
        <Section.Title>{LEAN_TITLE}</Section.Title>
        <Prose>
          Now for the first problem. What if you want to know something holds for every input, not
          just the small ones the model checker visited?
        </Prose>
        <Prose>
          Go back to the counter. I claim `count` never goes negative. A model checker can’t confirm
          that, because the counter never stops and there’s always another state to visit.
        </Prose>
        <Prose>
          But you and I can see it’s true without visiting anything. It starts at 0, and adding one
          to a number that isn’t negative gives you a number that isn’t negative. That’s two facts,
          and together they cover infinitely many states. This is a proof, and specifically a proof
          by induction: it’s true at the start, and every step keeps it true.
        </Prose>
        <Prose>
          This is what Lean is for. Lean is a programming language where you write statements and
          their proofs, and the compiler checks the proofs. Here’s about the smallest one you can
          write:
        </Prose>
        <Snippet name="two.lean" />
        <Prose>
          `theorem` gives the statement a name. After the colon is the statement itself, `2 + 2 =
          4`. After `:= by` is the proof, and `rfl` (short for reflexivity) says “compute both sides
          and look, they’re the same thing”.
        </Prose>
        <Prose>
          If you change the 4 to a 5, Lean rejects the file. Not when it runs, because nothing runs.
          The proof gets checked the way TypeScript checks your types, and that isn’t really an
          analogy: in Lean the statement is a type, and the proof is a value of that type. If the
          file type checks, the theorem holds.
        </Prose>
        <Prose>
          `rfl` only works when you can compute the answer. Here’s one where you can’t, because it’s
          about every number at once:
        </Prose>
        <Snippet name="zero.lean" />
        <Prose>
          This says `0 + n = n` for every natural number `n`, and you can’t try them all. So the
          proof goes by induction, the same shape as the counter argument. `zero` is the start.
          `succ` is the step, where `ih` (the induction hypothesis) is the fact that it already
          holds for `k`, and you have to show it for the number after `k`. `rw` rewrites the goal
          using facts you already have, first how adding a successor works (`Nat.add_succ`), and
          then `ih`.
        </Prose>
        <Prose>
          (Funny enough, `n + 0 = n` is just `rfl`, because of how addition is defined in Lean. `0 +
          n` is the one that takes work.)
        </Prose>
      </Section.Root>
      <Section.Root>
        <Section.Title>{PROGRAMS_TITLE}</Section.Title>
        <Prose>
          Lean is mostly used for math, but the same idea works on programs. TLA+ has its own proof
          system (TLAPS), and here’s the counter claim from before, proven:
        </Prose>
        <Snippet name="Proof.tla" />
        <Prose>
          `&lt;1&gt;1` is the start: `Init` implies `NonNegative`. `&lt;1&gt;2` is the step: if
          `NonNegative` holds and you take a step, it still holds afterwards (note the prime on
          `NonNegative'`). The last line puts the two together. It’s the same induction as the Lean
          proof, just over states and not numbers.
        </Prose>
        <Prose>
          `BY DEF` tells the prover which definitions it’s allowed to unfold, and then each line
          gets handed to an automated prover to check. You can run it with `npx tla tlapm
          Proof.tla`:
        </Prose>
        <Snippet name="proof-result.txt" />
        <Prose>
          And if I break the counter so it counts down (`count - 1`), the step doesn’t go through
          anymore:
        </Prose>
        <Snippet name="proof-error.txt" />
        <Prose>
          This is the strictest level. There’s no bound on the states and no “for the inputs I
          tried”. It’s also the most work: the proof here is already longer than the spec it’s
          about, and for real programs it gets a lot worse.
        </Prose>
      </Section.Root>
      <Section.Root>
        <Section.Title>{CHOICE_TITLE}</Section.Title>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b text-faint">
                <th className="py-2 pr-4 font-normal">Level</th>
                <th className="py-2 pr-4 font-normal">You write</th>
                <th className="py-2 pr-4 font-normal">You get</th>
                <th className="py-2 font-normal">The catch</th>
              </tr>
            </thead>
            <tbody>
              {LEVELS.map((level) => (
                <tr key={level.name} className="border-b last:border-b-0">
                  <td className="py-2 pr-4 align-top text-foreground">{level.name}</td>
                  <td className="py-2 pr-4 align-top">{level.input}</td>
                  <td className="py-2 pr-4 align-top">{level.result}</td>
                  <td className="py-2 align-top">{level.cost}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Prose>
          These stack. You climb as high as the code deserves: types on everything, a model check on
          the parts where order matters, and a proof for the few things that would be really bad to
          get wrong.
        </Prose>
        <Prose>
          And none of them know what you meant. All three check the property you wrote down, so if
          you wrote down the wrong property, you get a very rigorous answer to the wrong question.
        </Prose>
      </Section.Root>
      <Section.Root>
        <Section.Title>{NEXT_TITLE}</Section.Title>
        <Prose>
          If you want to keep going, these are good places to start (and the
          [playground](/playground) has more TypeScript examples to poke at):
        </Prose>
        <ul className="flex list-disc flex-col gap-1.5 pl-5 text-pretty marker:text-faint">
          {RESOURCES.map((resource) => (
            <li key={resource}>{renderProse(resource)}</li>
          ))}
        </ul>
      </Section.Root>
    </Article.Body>
    <Footer />
  </Article.Root>
);

export default Page;
