import { primer } from "virtual:site-data";
import { Article } from "@/components/article";
import { Code } from "@/components/code";
import { Footer } from "@/components/footer";
import { PlaygroundLink, ProjectLinks } from "@/components/project-links";
import { Prose, renderProse } from "@/components/prose";
import { Section } from "@/components/section";
import { PRIMER_POST } from "@/lib/posts";

const TYPES_TITLE = "You already do this";
const GRAPH_TITLE = "A program is a graph";
const TLA_TITLE = "Reading TLA+";
const ORDER_TITLE = "When order matters";
const LIVENESS_TITLE = "Something good eventually happens";
const CATCH_TITLE = "The catch";
const TYPESCRIPT_TITLE = "The same thing in TypeScript";
const LEAN_TITLE = "Proving it for every input";
const PROGRAMS_TITLE = "Proofs about programs";
const CHOICE_TITLE = "Two axes";
const AGENT_TITLE = "Using it with your agent";
const NEXT_TITLE = "Where to go next";

const TITLES = [
  TYPES_TITLE,
  GRAPH_TITLE,
  TLA_TITLE,
  ORDER_TITLE,
  LIVENESS_TITLE,
  CATCH_TITLE,
  TYPESCRIPT_TITLE,
  LEAN_TITLE,
  PROGRAMS_TITLE,
  CHOICE_TITLE,
  AGENT_TITLE,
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

const AXES = [
  {
    name: "Checking",
    model: "TLA+, Quint, Stateright",
    code: "Kani, CBMC, TLA-ts",
  },
  {
    name: "Proving",
    model: "TLAPS, Lean",
    code: "Verus, Dafny, Bend",
  },
];

const RESOURCES = [
  "[Learn TLA+](https://learntla.com/) by Hillel Wayne, which is written for programmers",
  "[Leslie Lamport’s video course](https://lamport.azurewebsites.net/video/videos.html), from the person who made TLA+",
  "[The Natural Number Game](https://adam.math.hhu.de/), which teaches Lean proofs as a game",
  "[Theorem Proving in Lean 4](https://lean-lang.org/theorem_proving_in_lean4/), the official book",
  "[The Math Is Haunted](https://overreacted.io/the-math-is-haunted/) by Dan Abramov, a first look at Lean for programmers",
  "[Ben Holmes’s rundown](https://x.com/bholmesdev/status/2128901781459542261) of fast-check, TLA+, and Bend",
  "[formalverification.fail](https://formalverification.fail/), a list of verified software that still broke",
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
    <Article.Title>{PRIMER_POST.title}</Article.Title>
    <Article.Byline author="Aiden Bai" authorHref="https://aidenybai.com" date={PRIMER_POST.date}>
      {PRIMER_POST.dateLabel}
    </Article.Byline>
    <Article.Body>
      <Prose>
        Lately my timeline keeps asking some version of [is this actually useful, should we be
        looking into it?](https://x.com/thdxr/status/2127093586923528395) about formal verification.
        In my [last post](/blog/1) I rambled about why I think it matters now, but I kind of skipped
        over what it actually is, and I don’t think most people know what TLA+ even does.
      </Prose>
      <Prose>
        So this is the primer for that: what formal verification means, how TLA+ works, and how Lean
        works. You don’t need a math background for any of it (I’m going to assume you write
        TypeScript, and that’s about it).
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
          out. If you write a hundred tests, you’ve checked a hundred paths. A fuzzer or a property
          test (like fast-check) throws thousands of random inputs at it, which is a lot more paths,
          but it’s still a sample. Ben Holmes [calls these crawl and
          walk](https://x.com/BHolmesDev/status/2127204392201855443), and the rest of this page is
          the “run”.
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
        <Prose>
          By the way, your app already has this graph. It’s hiding in your booleans, promises, and
          callbacks, which is why [“find all of the implicit state machines in my
          app”](https://x.com/steveruizok/status/2116552016218710389) is such a good prompt.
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
          Now you hand this to a model checker (TLC is the one that comes with TLA+), along with a
          tiny config file that says which property to check. It starts at `Init`, follows `Next` to
          every state it can reach, and checks `Small` in each one. Here’s what comes back (I
          trimmed the output down to the interesting part):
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
        <Section.Title>{LIVENESS_TITLE}</Section.Title>
        <Prose>
          An invariant says something bad never happens. That’s half of what you usually want. The
          other half is that something good eventually does happen: the request finishes, the
          spinner goes away, the counter gets to 3. This is called liveness.
        </Prose>
        <Prose>Here’s a counter that stops at 3, with the claim that it always gets there:</Prose>
        <Snippet name="Eventually.tla" />
        <Prose>
          Two new symbols. `[]` means “always” and `&lt;&gt;` means “eventually”, so `Done` says
          that at some point `count` is 3. And `Spec` is the whole program in one line: start at
          `Init`, and then `[][Next]_count` says every step is either a `Next` step or one where
          `count` doesn’t change.
        </Prose>
        <Prose>That second option looks harmless. It isn’t:</Prose>
        <Snippet name="eventually-trace.txt" />
        <Prose>
          The counter got to 2 and then just sat there forever (TLA+ calls this stuttering). Which
          is fair! Nothing in the spec says a `Next` step ever has to happen. If your user closes
          the laptop, the counter never reaches 3.
        </Prose>
        <Prose>
          To get past this you have to say out loud what you’re assuming. That’s called fairness,
          and it’s one more line on the end of `Spec`: `WF_count(Next)`, which says that if a step
          stays possible, it eventually gets taken. With that added the check passes. (In TLA-ts
          this is the `@fair` tag on a function.)
        </Prose>
        <Prose>
          I like this one because the model checker isn’t finding a bug in the code, it’s finding an
          assumption you didn’t know you were making.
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
          it probably won’t. (poteto [says the same
          thing](https://x.com/poteto/status/2118416074601545968): the spec isn’t your actual code,
          so there’s always a risk of drift.)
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
        <Prose>
          That last part is what changed. Writing proofs is exactly the kind of grind agents are
          good at now, because the checker tells them right away whether they got it. Boris Cherny
          [used Lean and TLA+](https://x.com/bcherny/status/2102543349102338309) to find bugs and
          race conditions in the Claude Agent SDK, and Anthropic [proved security
          properties](https://www.anthropic.com/research/formal-verification) in over a hundred open
          source libraries in a few weeks.
        </Prose>
      </Section.Root>
      <Section.Root>
        <Section.Title>{CHOICE_TITLE}</Section.Title>
        <Prose>
          So far I’ve made it sound like one ladder, but there are really two separate questions.
          Are you checking or proving? And are you doing it to a model, or to the actual code?
        </Prose>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b text-faint">
                <th className="py-2 pr-4 font-normal" />
                <th className="py-2 pr-4 font-normal">On a model</th>
                <th className="py-2 font-normal">On the actual code</th>
              </tr>
            </thead>
            <tbody>
              {AXES.map((axis) => (
                <tr key={axis.name} className="border-b last:border-b-0">
                  <td className="py-2 pr-4 align-top text-foreground">{axis.name}</td>
                  <td className="py-2 pr-4 align-top">{axis.model}</td>
                  <td className="py-2 align-top">{axis.code}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Prose>
          Checking visits every state inside the bounds you set (two queries, three nodes, whatever)
          and hands you a trace when something breaks. Proving covers everything, but somebody has
          to write the proof.
        </Prose>
        <Prose>
          A model is fast to write and easy to read, but then you (or your agent) have to keep the
          real code lined up with it. Working on the actual code gets rid of that drift, and that’s
          the corner TLA-ts is going for with TypeScript.
        </Prose>
        <Prose>
          You don’t pick one box. These stack, and you climb as high as the code deserves: types and
          lints on everything, tests for what you can run, a model check on the parts where order
          matters, and a proof for the few things that would be really bad to get wrong.
        </Prose>
        <Prose>
          And none of them know what you meant. All of them check the property you wrote down, so if
          you wrote down the wrong property, you get a very rigorous answer to the wrong question.
          Lauren Tan [put it better](https://x.com/RayFernando1337/status/2122117970029592805): “How
          do you know what it’s proving? It could be proving false is true.”
        </Prose>
      </Section.Root>
      <Section.Root>
        <Section.Title>{AGENT_TITLE}</Section.Title>
        <Prose>
          You don’t have to write any of this by hand, and honestly you probably shouldn’t. What you
          do need is to be able to read it, so that when your agent says it verified something you
          can ask what exactly, and under which assumptions.
        </Prose>
        <Prose>
          A few ways in. Ask your agent to find the implicit state machines in your app and draw
          them (poteto’s [pstack](https://x.com/poteto/status/2119521036660314339) has a
          `/statechart` skill for this, and a `/create-formal-verification-skill` one that models
          them in TLA+). Or, if it’s TypeScript, paste this prompt and let TLA-ts check the code
          directly:
        </Prose>
        <ProjectLinks />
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
