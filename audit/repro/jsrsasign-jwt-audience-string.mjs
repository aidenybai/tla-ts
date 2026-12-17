import { createRequire } from "node:module";

const require = createRequire(new URL("../lib-repro/package.json", import.meta.url));
const rs = require("jsrsasign");

const secret = "0102030405060708090a0b0c0d0e0f10";
const sign = (payload) =>
  rs.KJUR.jws.JWS.sign("HS256", JSON.stringify({ alg: "HS256" }), JSON.stringify(payload), secret);

for (const [name, payload, accept] of [
  ['token aud=evil, accept aud="good"', { aud: "evil" }, { alg: ["HS256"], aud: "good" }],
  ['token aud=good, accept aud="good"', { aud: "good" }, { alg: ["HS256"], aud: "good" }],
  ['token aud=evil, accept aud=["good"]', { aud: "evil" }, { alg: ["HS256"], aud: ["good"] }],
]) {
  console.log(`${name} => ${rs.KJUR.jws.JWS.verifyJWT(sign(payload), secret, accept)}`);
}
