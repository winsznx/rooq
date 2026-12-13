import { beforeAll, describe, expect, it } from "vitest";
import { initCrypto, MerkleTree } from "../src";

const DEPTH = 8;
const built = (n: number) => {
  const t = new MerkleTree(DEPTH);
  for (let i = 0; i < n; i++) t.insert(BigInt(i + 1) * 104729n);
  return t;
};

describe("a note tree rebuilt from stored layers", () => {
  beforeAll(async () => {
    await initCrypto();
  });

  it("has the same root and paths as the tree it was stored from", () => {
    // #given a tree with 13 leaves, stored and rebuilt
    const original = built(13);
    const restored = MerkleTree.fromLayers(original.exportLayers(), DEPTH);
    // #when its root and every path are read
    // #then they match the original exactly
    expect([restored.root(), ...Array.from({ length: 14 }, (_, i) => restored.path(i).join())]).toEqual([original.root(), ...Array.from({ length: 14 }, (_, i) => original.path(i).join())]);
  });

  it("keeps hashing correctly when leaves are added after the rebuild", () => {
    const restored = MerkleTree.fromLayers(built(13).exportLayers(), DEPTH);
    restored.insert(999n);
    const fresh = built(13);
    fresh.insert(999n);
    expect(restored.root()).toBe(fresh.root());
  });

  it("refuses a path that carries a damaged sibling", () => {
    // #given stored layers where a sibling that leaf 4's path hands to the prover was changed
    const layers = built(13).exportLayers();
    layers[1]![3] = layers[1]![3]! + 1n;
    const restored = MerkleTree.fromLayers(layers, DEPTH);
    // #when leaf 4's path is read
    // #then it throws instead of returning a path that doesn't hash to the root
    expect(() => restored.path(4)).toThrow(/inconsistent/);
  });

  it("refuses a damaged leaf", () => {
    const layers = built(13).exportLayers();
    layers[0]![7] = 1n;
    expect(() => MerkleTree.fromLayers(layers, DEPTH).path(7)).toThrow(/inconsistent/);
  });

  it("rejects layers of the wrong shape", () => {
    const layers = built(13).exportLayers();
    layers[1]!.pop();
    expect(() => MerkleTree.fromLayers(layers, DEPTH)).toThrow(/shape/);
  });

  it("rejects layers of the wrong depth", () => {
    expect(() => MerkleTree.fromLayers(built(3).exportLayers(), DEPTH + 1)).toThrow(/depth/);
  });
});
