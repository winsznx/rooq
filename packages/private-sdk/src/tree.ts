import { T_NODE, TREE_DEPTH } from "./constants";
import { hash } from "./crypto";

/** Append-only Poseidon2 Merkle tree mirroring the on-chain root (ADR-P02 section 3). */
export class MerkleTree {
  private readonly zeros: bigint[];
  private readonly layers: bigint[][];
  /**
   * Set on a tree rebuilt from stored layers. Its inner nodes weren't hashed here, so every path it hands out is checked
   * against its own root first: a damaged store can then fail a proof request but never put a wrong path into one.
   */
  private restored = false;

  constructor(readonly depth: number = TREE_DEPTH) {
    this.zeros = [0n];
    for (let i = 0; i < depth; i++) this.zeros.push(hash([T_NODE, this.zeros[i]!, this.zeros[i]!]));
    this.layers = Array.from({ length: depth + 1 }, () => []);
  }

  /** Every node, for storing a built tree so a later load doesn't hash every leaf again. */
  exportLayers(): bigint[][] {
    return this.layers.map((l) => [...l]);
  }

  /**
   * Rebuilds a tree from exportLayers() without hashing. Rejects layers of the wrong shape. The caller must still check
   * root() against the chain; paths are verified as they are read.
   */
  static fromLayers(layers: readonly (readonly bigint[])[], depth: number = TREE_DEPTH): MerkleTree {
    if (layers.length !== depth + 1) throw new RangeError("stored tree has the wrong depth");
    const size = layers[0]!.length;
    if (size > 2 ** depth) throw new RangeError("stored tree is too large");
    let width = size;
    for (let level = 0; level <= depth; level++) {
      const row = layers[level]!;
      if (row.length !== width || row.some((v) => typeof v !== "bigint")) throw new RangeError("stored tree has the wrong shape");
      width = Math.ceil(width / 2);
    }
    const t = new MerkleTree(depth);
    layers.forEach((l, i) => t.layers[i]!.push(...l));
    t.restored = true;
    return t;
  }

  get size(): number {
    return this.layers[0]!.length;
  }

  root(): bigint {
    return this.layers[this.depth]![0] ?? this.zeros[this.depth]!;
  }

  insert(leaf: bigint): number {
    const index = this.size;
    if (index >= 2 ** this.depth) throw new RangeError("tree full");
    this.layers[0]!.push(leaf);
    let i = index;
    for (let level = 0; level < this.depth; level++) {
      const parent = i >> 1;
      const left = this.node(level, parent * 2);
      const right = this.node(level, parent * 2 + 1);
      this.layers[level + 1]![parent] = hash([T_NODE, left, right]);
      i = parent;
    }
    return index;
  }

  /**
   * Appends many leaves at once and hashes each affected node a single time, bottom up: about one hash per leaf plus one
   * per level, against `depth` hashes per leaf for insert(). Same tree, same root.
   */
  insertMany(leaves: readonly bigint[]): void {
    if (leaves.length === 0) return;
    const first = this.size;
    if (first + leaves.length > 2 ** this.depth) throw new RangeError("tree full");
    this.layers[0]!.push(...leaves);
    let lo = first;
    let hi = first + leaves.length - 1;
    for (let level = 0; level < this.depth; level++) {
      const pLo = lo >> 1;
      const pHi = hi >> 1;
      for (let parent = pLo; parent <= pHi; parent++) this.layers[level + 1]![parent] = hash([T_NODE, this.node(level, parent * 2), this.node(level, parent * 2 + 1)]);
      lo = pLo;
      hi = pHi;
    }
  }

  /** Siblings from leaf to root for `index` (which may be the next empty slot). */
  path(index: number): bigint[] {
    const out: bigint[] = [];
    let i = index;
    for (let level = 0; level < this.depth; level++) {
      out.push(this.node(level, i ^ 1));
      i >>= 1;
    }
    if (this.restored && this.rootFrom(index, out) !== this.root()) throw new Error("stored note tree is inconsistent; reload to rebuild it");
    return out;
  }

  private rootFrom(index: number, siblings: readonly bigint[]): bigint {
    let node = this.node(0, index);
    let i = index;
    for (const sibling of siblings) {
      node = (i & 1) === 0 ? hash([T_NODE, node, sibling]) : hash([T_NODE, sibling, node]);
      i >>= 1;
    }
    return node;
  }

  leaf(index: number): bigint | undefined {
    return this.layers[0]![index];
  }

  clone(): MerkleTree {
    const t = new MerkleTree(this.depth);
    this.layers.forEach((l, i) => t.layers[i]!.push(...l));
    t.restored = this.restored;
    return t;
  }

  private node(level: number, index: number): bigint {
    return this.layers[level]![index] ?? this.zeros[level]!;
  }
}
