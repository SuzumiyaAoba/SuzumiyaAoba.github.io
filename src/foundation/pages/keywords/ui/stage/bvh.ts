import { Box3, Vector3 } from "three";

/** 葉に入れる物体の数の上限。 */
const LEAF_SIZE = 2;
const AXES = ["x", "y", "z"] as const;
type Axis = (typeof AXES)[number];

export type BvhNode = {
  box: Box3;
  depth: number;
  /** この箱に入る物体は、order の start 番目から end 番目の手前まで。 */
  start: number;
  end: number;
  children: readonly [BvhNode, BvhNode] | null;
};

export type Bvh = {
  root: BvhNode;
  nodes: readonly BvhNode[];
  /** 物体の番号を、葉に入れた順に並べたもの。 */
  order: readonly number[];
  depth: number;
};

/** 分け方。median は個数が半分になる位置、sah は表面積から見積もった手間が最小になる位置。 */
export type BvhSplit = "median" | "sah";

const extent = new Vector3();
const surfaceArea = (box: Box3) => {
  const { x, y, z } = box.getSize(extent);
  return 2 * (x * y + y * z + z * x);
};

const longestAxis = (box: Box3): Axis => {
  const { x, y, z } = box.getSize(extent);
  if (x >= y && x >= z) {
    return "x";
  }
  return y >= z ? "y" : "z";
};

/**
 * 並びのどこで分けると、光線を調べる手間の見積もりが最小になるか。
 * 光線が箱に当たる確率は表面積に比例するとみなし、表面積 × 個数の和を比べる。
 */
function cheapestCut(sorted: readonly number[], boxes: readonly Box3[]) {
  const grown = new Box3();
  const add = (at: number) => {
    const box = boxes[sorted[at] ?? -1];
    if (box) {
      grown.union(box);
    }
  };
  const rightCost = Array.from(sorted, () => 0);
  for (let at = sorted.length - 1; at > 0; at--) {
    add(at);
    rightCost[at] = surfaceArea(grown) * (sorted.length - at);
  }
  grown.makeEmpty();
  const best = { cost: Number.POSITIVE_INFINITY, at: 1 };
  for (let at = 1; at < sorted.length; at++) {
    add(at - 1);
    const cost = surfaceArea(grown) * at + (rightCost[at] ?? 0);
    if (cost < best.cost) {
      best.cost = cost;
      best.at = at;
    }
  }
  return best;
}

/** 箱の集まりを上から 2 つずつに分けて、包囲体階層（BVH）を作る。 */
export function buildBvh(
  boxes: readonly Box3[],
  split: BvhSplit = "median"
): Bvh {
  const centers = boxes.map((box) => box.getCenter(new Vector3()));
  const order = [...boxes.keys()];
  const nodes: BvhNode[] = [];
  let depth = 0;

  const sortBy = (indices: readonly number[], axis: Axis) =>
    indices.toSorted(
      (a, b) => (centers[a]?.[axis] ?? 0) - (centers[b]?.[axis] ?? 0)
    );

  /** 分けたあとの並びと、左に入れる個数。 */
  const divide = (indices: readonly number[], box: Box3) => {
    if (split === "median") {
      return {
        sorted: sortBy(indices, longestAxis(box)),
        at: Math.floor(indices.length / 2),
      };
    }
    let best = { sorted: indices, at: 1, cost: Number.POSITIVE_INFINITY };
    for (const axis of AXES) {
      const sorted = sortBy(indices, axis);
      const cut = cheapestCut(sorted, boxes);
      if (cut.cost < best.cost) {
        best = { sorted, ...cut };
      }
    }
    return best;
  };

  const grow = (start: number, end: number, level: number): BvhNode => {
    const box = new Box3();
    const indices = order.slice(start, end);
    for (const index of indices) {
      const item = boxes[index];
      if (item) {
        box.union(item);
      }
    }
    const node: BvhNode = { box, depth: level, start, end, children: null };
    nodes.push(node);
    depth = Math.max(depth, level);
    if (indices.length > LEAF_SIZE) {
      const { sorted, at } = divide(indices, box);
      for (const [offset, index] of sorted.entries()) {
        order[start + offset] = index;
      }
      node.children = [
        grow(start, start + at, level + 1),
        grow(start + at, end, level + 1),
      ];
    }
    return node;
  };

  const root = grow(0, order.length, 0);
  return { root, nodes, order, depth };
}

/** box と重なる葉の物体の番号を、木をたどって順に渡す。調べた箱の数を返す。 */
export function queryBvh(tree: Bvh, box: Box3, visit: (index: number) => void) {
  const stack = [tree.root];
  let tested = 0;
  let node = stack.pop();
  while (node) {
    tested++;
    if (node.box.intersectsBox(box)) {
      if (node.children) {
        stack.push(...node.children);
      } else {
        for (const index of tree.order.slice(node.start, node.end)) {
          visit(index);
        }
      }
    }
    node = stack.pop();
  }
  return tested;
}
