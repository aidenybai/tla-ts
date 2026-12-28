import { TLA } from "tla";

// A port of ReadersWriters.tla from tlaplus/Examples, with two actors where MC.tla has three.
type Actor = 1 | 2;
type Access = "read" | "write";

const actors = new Set<Actor>([1, 2]);

let readers = new Set<Actor>();
let writers = new Set<Actor>();
let waiting: [Access, Actor][] = [];

// A Set keeps its elements in the order they were added, which TLA+'s sets don't have, so each set
// keeps its actors sorted.
const getSorted = (values: Iterable<Actor>) =>
  new Set([...values].sort((left, right) => left - right));

const getWaiting = (access: Access) =>
  new Set(waiting.filter((request) => request[0] === access).map((request) => request[1]));

export const tryRead = (actor: Actor) => {
  if (getWaiting("read").has(actor)) return;
  waiting.push(["read", actor]);
};
TLA.fair(tryRead);

export const tryWrite = (actor: Actor) => {
  if (getWaiting("write").has(actor)) return;
  waiting.push(["write", actor]);
};
TLA.fair(tryWrite);

export const readOrWrite = () => {
  if (waiting.length === 0 || writers.size !== 0) return;
  const request = waiting[0];
  if (request[0] === "write" && readers.size !== 0) return;
  waiting.shift();
  if (request[0] === "read") readers = getSorted([...readers, request[1]]);
  else writers = getSorted([...writers, request[1]]);
};
TLA.fair(readOrWrite);

export const stop = (actor: Actor) => {
  if (!readers.union(writers).has(actor)) return;
  if (readers.has(actor)) readers.delete(actor);
  else writers.delete(actor);
};
TLA.fair(stop);

export const typeOK = () =>
  readers.isSubsetOf(actors) &&
  writers.isSubsetOf(actors) &&
  waiting.every(
    (request) => (request[0] === "read" || request[0] === "write") && actors.has(request[1]),
  );

export const safety = () => !(readers.size !== 0 && writers.size !== 0) && writers.size <= 1;

export const reads = TLA.always(TLA.eventually((actor: Actor) => readers.has(actor)));

export const writes = TLA.always(TLA.eventually((actor: Actor) => writers.has(actor)));

export const stopsReading = TLA.always(TLA.eventually((actor: Actor) => !readers.has(actor)));

export const stopsWriting = TLA.always(TLA.eventually((actor: Actor) => !writers.has(actor)));
