import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getState = (seconds: number) =>
  `[realms |-> <<[intrinsics |-> [WebAgent |-> 1]]>>, objs |-> HeapOf(<<[slots |-> [time |-> ${seconds * 1000}, timeOrigin |-> <<1767225, 600000>>]]>>)]`;

const getList = (headers: Readonly<Record<string, string>>) =>
  `<<${Object.entries(headers)
    .map((entry) => `<<N("${entry[0]}"), N("${entry[1]}")>>`)
    .join(", ")}>>`;

const getEntry = (status: number, headers: Readonly<Record<string, string>>) =>
  `[response |-> [status |-> ${status}, list |-> ${getList(headers)}], at |-> 0]`;

interface Reuse {
  seconds: number;
  asked: Readonly<Record<string, string>>;
  status: number;
  given: Readonly<Record<string, string>>;
  use: string;
}

// https://www.rfc-editor.org/rfc/rfc9111#section-4.2
it("tells when a stored response can answer a request", async () => {
  const maxAge = { "Cache-Control": "max-age=60" };
  const changed = { "Last-Modified": "Wed, 31 Dec 2025 23:00:00 GMT" };
  const cases: readonly Reuse[] = [
    { seconds: 59, asked: {}, status: 200, given: maxAge, use: "use" },
    { seconds: 60, asked: {}, status: 200, given: maxAge, use: "ask" },
    { seconds: 1, asked: {}, status: 200, given: { ...maxAge, Age: "59" }, use: "ask" },
    { seconds: 0, asked: { "Cache-Control": "no-cache" }, status: 200, given: maxAge, use: "ask" },
    { seconds: 9, asked: { "Cache-Control": "max-age=5" }, status: 200, given: maxAge, use: "ask" },
    {
      seconds: 0,
      asked: { "Cache-Control": "min-fresh=61" },
      status: 200,
      given: maxAge,
      use: "ask",
    },
    {
      seconds: 90,
      asked: { "Cache-Control": "max-stale=30" },
      status: 200,
      given: maxAge,
      use: "use",
    },
    {
      seconds: 91,
      asked: { "Cache-Control": "max-stale=30" },
      status: 200,
      given: maxAge,
      use: "ask",
    },
    { seconds: 0, asked: {}, status: 200, given: { Expires: "0" }, use: "ask" },
    {
      seconds: 59,
      asked: {},
      status: 200,
      given: { Expires: "Thu, 01 Jan 2026 00:01:00 GMT" },
      use: "use",
    },
    {
      seconds: 0,
      asked: { "Cache-Control": "max-age=0" },
      status: 200,
      given: { "Cache-Control": "max-age=60" },
      use: "ask",
    },
    { seconds: 359, asked: {}, status: 200, given: changed, use: "use" },
    { seconds: 360, asked: {}, status: 200, given: changed, use: "ask" },
    { seconds: 0, asked: {}, status: 403, given: changed, use: "ask" },
    {
      seconds: 65,
      asked: {},
      status: 200,
      given: { "Cache-Control": "max-age=60, stale-while-revalidate=10" },
      use: "refresh",
    },
  ];
  expect(
    await print(
      cases.map(
        (entry) =>
          `NetReuse(${getState(entry.seconds)}, ${getList(entry.asked)}, ${getEntry(entry.status, entry.given)})`,
      ),
      { isNative: true },
    ),
  ).toEqual(cases.map((entry) => `"${entry.use}"`));
});

// https://www.rfc-editor.org/rfc/rfc9110#section-14.2
it("answers a range from a stored response", async () => {
  const cases: readonly (readonly [string, string])[] = [
    ["bytes=0-1", '<<N("bytes 0-1/5"), N("ab")>>'],
    ["bytes=3-", '<<N("bytes 3-4/5"), N("de")>>'],
    ["bytes=-2", '<<N("bytes 3-4/5"), N("de")>>'],
    ["bytes=4-90", '<<N("bytes 4-4/5"), N("e")>>'],
    ["bytes=5-", "Absent"],
    ["bytes=0-1,3-4", "Absent"],
  ];
  const response = '[status |-> 200, text |-> N("OK"), list |-> <<>>, bytes |-> N("abcde")]';
  expect(
    await print(
      cases.map(
        (entry) =>
          `LET part == NetPart(${response}, NetRange(N("${entry[0]}"))) IN (IF part = Absent THEN Absent ELSE <<FetchGet(part.list, N("content-range")), part.bytes>>) = ${entry[1]}`,
      ),
      { isNative: true },
    ),
  ).toEqual(cases.map(() => "TRUE"));
});
