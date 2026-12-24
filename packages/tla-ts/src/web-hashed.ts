import { getDigest } from "./web-digests";
import { runSponge } from "./web-sponge";

const PLACE_SIZE = 32;
const LAYER = 3;
const TREE = 8;
const TYPE = 19;
const PAIR = 20;
const CHAIN = 24;
const STEP = 28;
const LEAF_TYPE = 1;
const SECRET_TYPE = 5;
const LAST_STEP = 15;

export interface HashedKit {
  size: number;
  isSponge: boolean;
  seed: Uint8Array;
}

export interface HashedLeaf {
  secret: Uint8Array;
  layer: number;
  tree: bigint;
  pair: number;
}

const joinOctets = (parts: Uint8Array[]) => {
  const joined = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.length;
  }
  return joined;
};

export const getHashedNode = (kit: HashedKit, place: Uint8Array, octets: Uint8Array) => {
  if (kit.isSponge) return runSponge(joinOctets([kit.seed, place, octets]), 136, 31, 24, kit.size);
  const isWide = kit.size > 16 && octets.length > kit.size;
  const digest = getDigest(
    isWide ? "SHA-512" : "SHA-256",
    joinOctets([
      kit.seed,
      new Uint8Array((isWide ? 128 : 64) - kit.size),
      place.subarray(LAYER, LAYER + 1),
      place.subarray(TREE, TREE + 8),
      place.subarray(TYPE),
      octets,
    ]),
  );
  return digest?.subarray(0, kit.size);
};

export const getHashedLeaf = (kit: HashedKit, leaf: HashedLeaf) => {
  const place = new Uint8Array(PLACE_SIZE);
  const view = new DataView(place.buffer);
  place[LAYER] = leaf.layer;
  view.setBigUint64(TREE, leaf.tree);
  view.setUint32(PAIR, leaf.pair);
  const ends: Uint8Array[] = [];
  for (let chain = 0; chain < 2 * kit.size + 3; chain++) {
    place[TYPE] = SECRET_TYPE;
    view.setUint32(CHAIN, chain);
    view.setUint32(STEP, 0);
    let value = getHashedNode(kit, place, leaf.secret);
    place[TYPE] = 0;
    for (let step = 0; step < LAST_STEP; step++) {
      if (value === undefined) return undefined;
      view.setUint32(STEP, step);
      value = getHashedNode(kit, place, value);
    }
    if (value === undefined) return undefined;
    ends.push(value);
  }
  place[TYPE] = LEAF_TYPE;
  view.setUint32(CHAIN, 0);
  view.setUint32(STEP, 0);
  return getHashedNode(kit, place, joinOctets(ends));
};
