// CVSS 3.1 base score, so a claimed number is computed rather than remembered.
//
//   node audit/repro/cvss.mjs "AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:N" [...]
const weights = {
  AV: { N: 0.85, A: 0.62, L: 0.55, P: 0.2 },
  AC: { L: 0.77, H: 0.44 },
  PR: { U: { N: 0.85, L: 0.62, H: 0.27 }, C: { N: 0.85, L: 0.68, H: 0.5 } },
  UI: { N: 0.85, R: 0.62 },
  CIA: { H: 0.56, L: 0.22, N: 0 },
};
const roundUp = (value) => {
  const scaled = Math.round(value * 100000);
  return scaled % 10000 === 0 ? scaled / 100000 : (Math.floor(scaled / 10000) + 1) / 10;
};
const score = (vector) => {
  const metric = Object.fromEntries(
    vector.split("/").map((part) => {
      const [key, value] = part.split(":");
      return [key, value];
    }),
  );
  const scope = metric.S;
  const iss = 1 - ["C", "I", "A"].reduce((carry, key) => carry * (1 - weights.CIA[metric[key]]), 1);
  const impact = scope === "U" ? 6.42 * iss : 7.52 * (iss - 0.029) - 3.25 * (iss - 0.02) ** 15;
  const exploitability =
    8.22 *
    weights.AV[metric.AV] *
    weights.AC[metric.AC] *
    weights.PR[scope][metric.PR] *
    weights.UI[metric.UI];
  if (impact <= 0) return { vector, score: 0 };
  const combined = scope === "U" ? impact + exploitability : 1.08 * (impact + exploitability);
  return { vector, score: roundUp(Math.min(combined, 10)) };
};

for (const vector of process.argv.slice(2)) {
  const { score: value } = score(vector);
  console.log(`${value.toFixed(1)}  ${vector}`);
}
