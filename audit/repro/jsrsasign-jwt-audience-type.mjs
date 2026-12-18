import { createRequire } from "node:module";

const require = createRequire(new URL("../lib-repro/package.json", import.meta.url));
const rs = require("jsrsasign");

const secret = "0102030405060708090a0b0c0d0e0f10";
const sign = (payload) =>
  rs.KJUR.jws.JWS.sign("HS256", JSON.stringify({ alg: "HS256" }), JSON.stringify(payload), secret);

for (const [name, aud] of [
  ['token aud="evil"', "evil"],
  ["token aud=123", 123],
  ["token aud=true", true],
  ['token aud=["evil"]', ["evil"]],
]) {
  console.log(
    `${name}, accept aud=["good"] => ${rs.KJUR.jws.JWS.verifyJWT(sign({ aud }), secret, { alg: ["HS256"], aud: ["good"] })}`,
  );
}
