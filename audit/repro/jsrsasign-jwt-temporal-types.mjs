import { createRequire } from "node:module";

const require = createRequire(new URL("../lib-repro/package.json", import.meta.url));
const rs = require("jsrsasign");

const secret = "0102030405060708090a0b0c0d0e0f10";
const now = 1700000000;
const alg = ["HS256"];
const sign = (payload) =>
  rs.KJUR.jws.JWS.sign("HS256", JSON.stringify({ alg: "HS256" }), JSON.stringify(payload), secret);

for (const [name, payload] of [
  ["exp numeric past", { exp: now - 10 }],
  ["exp string past", { exp: String(now - 10) }],
  ["nbf numeric future", { nbf: now + 1000 }],
  ["nbf string future", { nbf: String(now + 1000) }],
  ["iat numeric future", { iat: now + 1000 }],
  ["iat string future", { iat: String(now + 1000) }],
]) {
  console.log(
    `${name} => ${rs.KJUR.jws.JWS.verifyJWT(sign(payload), secret, { alg, verifyAt: now })}`,
  );
}
