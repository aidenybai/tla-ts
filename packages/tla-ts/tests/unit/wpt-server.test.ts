import { expect, it } from "vite-plus/test";
import { getSequence, print } from "./web-harness";

interface SentRequest {
  path: string;
  method?: string;
  headers?: readonly (readonly [name: string, value: string])[];
}

const getUnits = (text: string) => getSequence(Buffer.from(text));

const getFields = (sent: SentRequest) => {
  const url = getUnits(`http://web-platform.test:8000${sent.path}`);
  const list = (sent.headers ?? []).map((header) => `<<${header.map(getUnits).join(", ")}>>`);
  return `method |-> ${getUnits(sent.method ?? "GET")}, url |-> WebParseUrl(${url}, Empty).url, list |-> <<${list.join(", ")}>>`;
};

const WRITE_ANSWER = `
Write(answer) == LET response == answer.response IN
  ConcatMap(response.list, LAMBDA header : header[1] \\o <<58, 32>> \\o header[2] \\o <<10>>) \\o <<10>> \\o response.bytes`;

const getAnswers = async (...requests: readonly SentRequest[]) => {
  const answers = requests.map(
    (sent, index) =>
      `answer${index + 1} == PageAnswer([${getFields(sent)}, body |-> <<>>], ${index === 0 ? "<<>>" : `answer${index}.store`})`,
  );
  const written = requests.map((_sent, index) => `Write(answer${index + 1})`);
  const printed = await print(
    [`LET ${WRITE_ANSWER}\n${answers.join("\n")}\nIN <<${written.join(", ")}>>`],
    { isNative: true },
  );
  return [...printed[0].matchAll(/\d[\d,\s]*/g)].map((match) =>
    Buffer.from(match[0].split(",").map(Number)).toString(),
  );
};

// https://github.com/web-platform-tests/wpt/blob/master/cors/resources/preflight.py
it("keeps the token of a preflight until a page asks for it", async () => {
  const preflight = {
    path: "/cors/resources/preflight.py?token=one&max_age=5",
    method: "OPTIONS",
    headers: [["access-control-request-method", "PUT"]],
  } as const;
  const check = { path: "/cors/resources/preflight.py?check&token=one" };
  const answers = await getAnswers(preflight, check, check);
  expect(answers[0]).toContain("Access-Control-Allow-Methods: PUT\nAccess-Control-Max-Age: 5\n");
  expect(answers.map((answer) => answer.split("\n\n")[1])).toEqual(["NO", "1", "0"]);
});

// https://www.rfc-editor.org/rfc/rfc9110#section-5.5 leaves the blanks around a value out.
it("trims the values of headers", async () => {
  const [answer] = await getAnswers({ path: "/cors/resources/cors-makeheader.py?origin=%20*%20" });
  expect(answer).toContain("Access-Control-Allow-Origin: *\n");
});

it("answers a frame of a WebSocket with frames", async () => {
  const printed = await print(
    [
      `LET answer == PageAnswer([${getFields({ path: "/echo" })}, body |-> ${getUnits("hi")}, frame |-> [kind |-> "text", code |-> Absent]], <<>>)
IN [i \\in DOMAIN answer.response |-> <<answer.response[i].kind, answer.response[i].bytes>>]`,
    ],
    { isNative: true },
  );
  expect(printed).toEqual(['<<<<"text", <<104, 105>>>>>>']);
});
