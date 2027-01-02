import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const BODY =
  "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN";

// https://www.rfc-editor.org/rfc/rfc8291#section-5
it("opens the push message of RFC 8291 and refuses a changed one", async () => {
  const push = `[
    secret |-> BigFrom(PushBase64(N("q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94"))),
    public |-> PushBase64(N("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4")),
    auth |-> PushBase64(N("BTBZMqHH6r4Tts7J_aSIgg"))
  ]`;
  const body = `PushBase64(N("${BODY}"))`;
  expect(
    await print(
      [
        `PushOpen(${push}, ${body}) = N("When I grow up, I want to be a watermelon")`,
        `PushOpen(${push}, [${body} EXCEPT ![100] = 255 - @]) = Absent`,
      ],
      { isNative: true },
    ),
  ).toEqual(["TRUE", "TRUE"]);
});

// https://wicg.github.io/background-fetch/#validate-partial-response-algorithm
it("takes a partial response that goes on from the last one", async () => {
  const getList = (range: string, tag: string) =>
    `<<<<N("Content-Range"), N("${range}")>>, <<N("ETag"), N("${tag}")>>>>`;
  const old = `[status |-> 206, list |-> ${getList("bytes 0-4/10", "a")}]`;
  const cases: readonly (readonly [string, number, string, string])[] = [
    [getList("bytes 0-4/10", "a"), 0, "Absent", "TRUE"],
    [getList("bytes 5-9/10", "a"), 5, old, "TRUE"],
    [getList("bytes 5-9/*", "a"), 5, "Absent", "TRUE"],
    [getList("bytes 4-9/10", "a"), 5, old, "FALSE"],
    [getList("bytes 5-9/11", "a"), 5, old, "FALSE"],
    [getList("bytes 5-9/10", "b"), 5, old, "FALSE"],
    [getList("bytes */10", "a"), 5, old, "FALSE"],
    ["<<>>", 0, "Absent", "FALSE"],
  ];
  expect(
    await print(
      cases.map((entry) => `HaulIsFit(${entry[0]}, ${entry[1]}, ${entry[2]})`),
      { isNative: true },
    ),
  ).toEqual(cases.map((entry) => entry[3]));
});
