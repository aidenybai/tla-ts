// test262's harness/atomicsHelper.js, typed so that tla-ts can compile it. The host defines
// setTimeout, so the original's fallback on Date.now is left out, and $262.agent.setTimeout calls
// it, as tla-ts reads setTimeout only where a program calls it. A test calls only some of its
// functions.

type SharedTypedArray = Int32Array | BigInt64Array;

// oxlint-disable-next-line no-unused-vars
interface Test262Agent {
  setTimeout(callback: () => void, delay: number): void;
  getReportAsync(): Promise<string>;
  safeBroadcast(typedArray: SharedTypedArray): void;
  safeBroadcastAsync(
    typedArray: SharedTypedArray,
    index: number,
    expected: number | bigint,
  ): Promise<number | bigint>;
  waitUntil(typedArray: SharedTypedArray, index: number, expected: number | bigint): void;
  timeouts: { yield: number; small: number; long: number; huge: number };
  tryYield(): void;
  trySleep(milliseconds: number): void;
}

{
  const getReport = $262.agent.getReport.bind($262.agent);

  $262.agent.getReport = function () {
    let report;
    while ((report = getReport()) === null) {
      $262.agent.sleep(1);
    }
    return report;
  };

  $262.agent.setTimeout = (callback, delay) => {
    setTimeout(callback, delay);
  };

  $262.agent.getReportAsync = function () {
    return new Promise(function (resolve) {
      (function loop() {
        const result = getReport();
        if (!result) {
          setTimeout(loop, 1000);
        } else {
          resolve(result);
        }
      })();
    });
  };
}

$262.agent.safeBroadcast = function (typedArray) {
  const Constructor = Object.getPrototypeOf(typedArray).constructor;
  const temp = new Constructor(new SharedArrayBuffer(Constructor.BYTES_PER_ELEMENT));
  try {
    Atomics.wait(temp, 0, Constructor === Int32Array ? 1 : BigInt(1));
  } catch (error) {
    throw new Test262Error(
      `${Constructor.name} cannot be used as a shared typed array. (${error})`,
    );
  }

  $262.agent.broadcast(typedArray.buffer as SharedArrayBuffer);
};

$262.agent.safeBroadcastAsync = async function (ta, index, expected) {
  await $262.agent.broadcast(ta.buffer as SharedArrayBuffer);
  await $262.agent.waitUntil(ta, index, expected);
  await $262.agent.tryYield();
  return await Atomics.load(ta, index);
};

$262.agent.waitUntil = function (typedArray, index, expected) {
  let agents = 0;
  while ((agents = Atomics.load(typedArray, index)) !== expected) {}
  assert.sameValue(agents, expected, "Reporting number of 'agents' equals the value of 'expected'");
};

$262.agent.timeouts = {
  yield: 100,
  small: 200,
  long: 1000,
  huge: 10000,
};

$262.agent.tryYield = function () {
  $262.agent.sleep($262.agent.timeouts.yield);
};

$262.agent.trySleep = function (milliseconds) {
  $262.agent.sleep(milliseconds);
};
