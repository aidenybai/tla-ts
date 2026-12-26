let active = 0;
let results: string[] = [];
const waiting: (() => void)[] = [];

const acquire = () =>
  new Promise<void>((resolve) => {
    if (active === 0) {
      active++;
      resolve();
    } else waiting.push(resolve);
  });

const release = () => {
  const next = waiting.shift();
  if (next === undefined) active--;
  else next();
};

const work = async (name: string, isFailing: boolean) => {
  await acquire();
  try {
    await Promise.resolve();
    if (isFailing) throw new Error(name);
    results.push(name);
    return name;
  } finally {
    release();
  }
};

export const run = async () => {
  if (results.length > 0) return;
  const settled = await Promise.allSettled([work("a", false), work("b", true)]);
  results.push(
    ...settled.map((result) => (result.status === "fulfilled" ? result.value : "failed")),
  );
  await Promise.all([work("c", false), Promise.resolve(1).then((value) => value + 1)]);
  await Promise.race([work("d", false), Promise.reject(new Error("no")).catch(() => 0)]);
  queueMicrotask(() => {
    results = ["done"];
  });
};

export const isExclusive = () => active <= 1;
