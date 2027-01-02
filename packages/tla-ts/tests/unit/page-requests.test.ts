import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const printAll = async (cases: readonly (readonly [string, string])[]) => {
  expect(
    await print(
      cases.map((entry) => `${entry[0]} = ${entry[1]}`),
      { isNative: true },
    ),
  ).toEqual(cases.map(() => "TRUE"));
};

// https://w3c.github.io/webappsec-referrer-policy/#parse-referrer-policy-from-header
it("takes the last policy that a header names and it knows", async () => {
  const cases: readonly (readonly [string, string])[] = [
    ["origin", "origin"],
    ["origin, unsafe-url", "unsafe-url"],
    ["ORIGIN, unknown-policy", "origin"],
    ["unknown-policy", "strict-origin"],
    ["origin, b@d", "strict-origin"],
  ];
  await printAll(
    cases.map((entry) => [
      `NetListPolicy(<<<<N("Referrer-Policy"), N("${entry[0]}")>>>>, N("strict-origin"))`,
      `N("${entry[1]}")`,
    ]),
  );
});

// https://w3c.github.io/webappsec-referrer-policy/#determine-requests-referrer
it("sends the part of a referrer that a policy allows", async () => {
  const page = "https://user:word@example.com/a?b#c";
  const whole = "https://example.com/a?b";
  const origin = "https://example.com/";
  const near = "https://example.com/z";
  const far = "https://example.org/z";
  const weak = "http://example.org/z";
  const cases: readonly (readonly [string, string, string])[] = [
    ["no-referrer", near, ""],
    ["unsafe-url", weak, whole],
    ["origin", weak, origin],
    ["strict-origin", far, origin],
    ["strict-origin", weak, ""],
    ["same-origin", near, whole],
    ["same-origin", far, ""],
    ["origin-when-cross-origin", weak, origin],
    ["no-referrer-when-downgrade", far, whole],
    ["no-referrer-when-downgrade", weak, ""],
    ["strict-origin-when-cross-origin", near, whole],
    ["strict-origin-when-cross-origin", far, origin],
    ["strict-origin-when-cross-origin", weak, ""],
  ];
  await printAll(
    cases.map((entry) => [
      `NetReferrer(Empty, [referrer |-> N("${page}"), policy |-> N("${entry[0]}")], WebParseUrl(N("${entry[1]}"), Empty).url)`,
      `N("${entry[2]}")`,
    ]),
  );
});

// https://html.spec.whatwg.org/multipage/webappapis.html#queue-a-task
it("keeps tasks that are due at the same time in the order they came", async () => {
  const start =
    "[realmId |-> 1, realms |-> <<[intrinsics |-> [WebAgent |-> 1]]>>, objs |-> HeapOf(<<[slots |-> [sequence |-> 0, time |-> 5, tenths |-> 0, nesting |-> 0, tasks |-> <<>>]]>>)]";
  const first = `WebAddTimer(${start}, NumFromInt(1), [kind |-> "first"]).s`;
  const second = `WebAddTimerAt(${first}, 6, [kind |-> "second"]).s`;
  const third = `WebAddTimer(${second}, NumFromInt(0), [kind |-> "third"]).s`;
  await printAll([
    [
      `[i \\in 1..3 |-> <<WebState(${third}).tasks[i].at, WebState(${third}).tasks[i].task.kind>>]`,
      '<<<<5, "third">>, <<6, "first">>, <<6, "second">>>>',
    ],
  ]);
});
