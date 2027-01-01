import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  Vector3,
} from "three";
import { plantField } from "./flora";
import type { PlantKind } from "./flora";
import { fbm2, hash2, palette, rng, smoothstep, standard, TAU } from "./kit";

/** 辺の印（奥・右・手前・左）。タイルの番号のビットが立った辺には、川が通る。 */
export const NORTH = 1;
export const EAST = 2;
export const SOUTH = 4;
export const WEST = 8;
export const SIDES = [NORTH, EAST, SOUTH, WEST] as const;
export const TILE_KINDS = 16;

/** 川幅の半分、川に沿った砂地の幅、池の半径。タイルの一辺を 1 とする。 */
const HALF_WIDTH = 0.095;
const BANK = 0.07;
const POND = 0.19;
/** 地面・水面・川底の高さ。 */
const GROUND = 0.2;
const WATER = 0.115;
const BED = 0.02;
const CELLS = 26;

type Path = readonly (readonly [number, number])[];

/** 辺のまん中の位置。 */
const MIDDLES: Readonly<Record<number, readonly [number, number]>> = {
  [NORTH]: [0, -0.5],
  [EAST]: [0.5, 0],
  [SOUTH]: [0, 0.5],
  [WEST]: [-0.5, 0],
};
const opposite = (side: number) => (side < 4 ? side * 4 : side / 4);

export const sidesOf = (mask: number) =>
  SIDES.filter((side) => (mask & side) !== 0);

/** 2 つの辺のまん中を結ぶ川。辺には直角に入り、向かい合う辺の間では少しうねる。 */
function link(from: number, to: number): Path {
  const [ax, az] = MIDDLES[from] ?? [0, 0];
  const [bx, bz] = MIDDLES[to] ?? [0, 0];
  const isStraight = opposite(from) === to;
  return Array.from({ length: 25 }, (_, index) => {
    const t = index / 24;
    if (isStraight) {
      const sway = 0.11 * Math.sin(Math.PI * t) ** 2 * Math.sin(TAU * t);
      const along = 0.5 - t;
      return ax === 0
        ? [sway, along * Math.sign(-az)]
        : [along * Math.sign(-ax), sway];
    }
    // 2 つの辺にはさまれた角を中心とする、四分円
    const angle = (t * Math.PI) / 2;
    const [cx, cz] = [ax + bx, az + bz];
    return [
      cx - bx * Math.cos(angle) - ax * Math.sin(angle),
      cz - bz * Math.cos(angle) - az * Math.sin(angle),
    ];
  });
}

/** タイルの中を流れる川。1 本だけなら、まん中の池で終わる。 */
export function riversOf(mask: number): { paths: Path[]; hasPond: boolean } {
  const sides = sidesOf(mask);
  const [first, second, third] = sides;
  if (first === undefined) {
    return { paths: [], hasPond: false };
  }
  if (sides.length === 2 && second !== undefined) {
    return { paths: [link(first, second)], hasPond: false };
  }
  if (sides.length === 3 && second !== undefined && third !== undefined) {
    // 向かい合う 2 辺を本流にし、残りの 1 辺から支流を合わせる
    const isMain = opposite(first) === second || opposite(first) === third;
    const main = isMain ? first : second;
    const side = sides.find((s) => s !== main && s !== opposite(main));
    return {
      paths: [
        link(main, opposite(main)),
        [MIDDLES[side ?? first] ?? [0, 0], [0, 0]],
      ],
      hasPond: false,
    };
  }
  return {
    paths: sides.map((side) => [MIDDLES[side] ?? [0, 0], [0, 0]]),
    hasPond: true,
  };
}

/** 川岸までの距離。水の中では負になる。 */
function shoreAt(mask: number) {
  const { paths, hasPond } = riversOf(mask);
  return (x: number, z: number) => {
    let nearest = hasPond ? Math.hypot(x, z) - POND : 1;
    for (const path of paths) {
      for (let index = 1; index < path.length; index++) {
        const [ax, az] = path[index - 1] ?? [0, 0];
        const [bx, bz] = path[index] ?? [0, 0];
        const [dx, dz] = [bx - ax, bz - az];
        const along = ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz);
        const t = Math.min(1, Math.max(0, along));
        const gap = Math.hypot(x - ax - dx * t, z - az - dz * t);
        nearest = Math.min(nearest, gap - HALF_WIDTH);
      }
    }
    return nearest;
  };
}

/** タイル 1 枚の地面と側面。辺の上の高さと色は、その辺に川が通るかだけで決まる。 */
function tileGeometry(mask: number) {
  const shore = shoreAt(mask);
  const positions: number[] = [];
  const colors: number[] = [];
  const index: number[] = [];
  const deep = new Color("#35514b");
  const sand = new Color("#c7b27c");
  const grass = new Color("#5f8a41");
  const light = new Color("#83a655");
  const soil = new Color("#6a5139");
  const color = new Color();
  const heightAt = (x: number, z: number) => {
    const border = 0.5 - Math.max(Math.abs(x), Math.abs(z));
    const swell = fbm2(x * 4 + mask * 3.1, z * 4 + 9, 3) * 0.05;
    const bank = smoothstep(-0.05, BANK, shore(x, z));
    return (
      BED + (GROUND - BED) * bank + swell * bank * smoothstep(0, 0.16, border)
    );
  };
  const push = (x: number, y: number, z: number, tint: Color) => {
    positions.push(x, y, z);
    colors.push(tint.r, tint.g, tint.b);
    return positions.length / 3 - 1;
  };
  for (let row = 0; row <= CELLS; row++) {
    for (let column = 0; column <= CELLS; column++) {
      const x = column / CELLS - 0.5;
      const z = row / CELLS - 0.5;
      const gap = shore(x, z);
      const border = 0.5 - Math.max(Math.abs(x), Math.abs(z));
      const patch = fbm2(x * 7 + mask * 5.3, z * 7 + 3, 3) * 0.5 + 0.5;
      const inner = smoothstep(0, 0.14, border);
      color.copy(grass).lerp(light, 0.4 + (patch - 0.4) * inner);
      color.lerp(sand, 1 - smoothstep(BANK * 0.55, BANK * 1.25, gap));
      color.lerp(deep, 1 - smoothstep(-0.06, 0.005, gap));
      push(x, heightAt(x, z), z, color);
    }
  }
  const at = (column: number, row: number) => row * (CELLS + 1) + column;
  for (let row = 0; row < CELLS; row++) {
    for (let column = 0; column < CELLS; column++) {
      const [a, b] = [at(column, row), at(column + 1, row)];
      const [c, d] = [at(column, row + 1), at(column + 1, row + 1)];
      index.push(a, c, b, b, c, d);
    }
  }
  // 側面。タイルを離したときに、切り口の土が見える
  for (const [ax, az, bx, bz] of [
    [-0.5, 0.5, 0.5, 0.5],
    [0.5, 0.5, 0.5, -0.5],
    [0.5, -0.5, -0.5, -0.5],
    [-0.5, -0.5, -0.5, 0.5],
  ] as const) {
    for (let step = 0; step <= CELLS; step++) {
      const t = step / CELLS;
      const x = ax + (bx - ax) * t;
      const z = az + (bz - az) * t;
      const top = push(x, heightAt(x, z), z, soil);
      push(x, 0, z, soil);
      if (step > 0) {
        index.push(top - 2, top - 1, top, top, top - 1, top + 1);
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new BufferAttribute(new Float32Array(positions), 3)
  );
  geometry.setAttribute(
    "color",
    new BufferAttribute(new Float32Array(colors), 3)
  );
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  evenEdges(geometry, (CELLS + 1) ** 2);
  return geometry;
}

/** 隣のタイルと陰影がつながるように、辺の上の法線を、辺に沿った傾きだけで決める。 */
function evenEdges(geometry: BufferGeometry, count: number) {
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  const facing = new Vector3();
  for (let index = 0; index < count; index++) {
    const isSide = Math.abs(position.getX(index)) > 0.499;
    const isEnd = Math.abs(position.getZ(index)) > 0.499;
    if (isSide || isEnd) {
      facing.fromBufferAttribute(normal, index);
      facing.x = isSide ? 0 : facing.x;
      facing.z = isEnd ? 0 : facing.z;
      facing.normalize();
      normal.setXYZ(index, facing.x, facing.y, facing.z);
    }
  }
}

type Prop = {
  kind: PlantKind;
  x: number;
  z: number;
  height: number;
  turn: number;
};

/** タイルに置く木と岩。同じ番号のタイルには、いつも同じものを同じ場所に置く。 */
function propsOf(mask: number): Prop[] {
  const random = rng(mask * 13 + 5);
  const shore = shoreAt(mask);
  const props: Prop[] = [];
  const wanted = 2 + Math.floor(random() * 3) + (mask === 0 ? 2 : 0);
  for (let tries = 0; tries < 200 && props.length < wanted; tries++) {
    const x = (random() - 0.5) * 0.76;
    const z = (random() - 0.5) * 0.76;
    const isClear = props.every((p) => Math.hypot(p.x - x, p.z - z) > 0.2);
    if (isClear && shore(x, z) > 0.12) {
      const pick = random();
      const isRock = pick > 0.82;
      const tree = pick < 0.45 ? "broadleaf" : "conifer";
      props.push({
        kind: isRock ? "rock" : tree,
        x,
        z,
        height: isRock ? 0.12 + random() * 0.06 : 0.42 + random() * 0.2,
        turn: random() * TAU,
      });
    }
  }
  return props;
}

const KINDS: readonly PlantKind[] = ["broadleaf", "conifer", "rock"];
const upright = new Quaternion();

/**
 * 川の通るタイルを、capacity 枚まで並べて描く。
 * restart で空にし、place で 1 枚ずつ置き、commit で反映する。
 */
export function riverTiles(capacity: number) {
  const group = new Group();
  const ground = new MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
  });
  const lands = Array.from({ length: TILE_KINDS }, (_, mask) => {
    const mesh = new InstancedMesh(tileGeometry(mask), ground, capacity);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  });
  const surface = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const water = new InstancedMesh(
    surface.translate(0, WATER, 0),
    new MeshStandardMaterial({
      color: "#3f86ad",
      roughness: 0.12,
      metalness: 0.1,
      transparent: true,
      opacity: 0.82,
    }),
    capacity
  );
  const plants = KINDS.map((kind) => plantField(kind, capacity * 5));
  const bars = new InstancedMesh(
    new BoxGeometry(1, 1, 1),
    standard("#ffffff", { roughness: 0.6 }),
    capacity * 4
  );
  const all = [...lands, water, bars];
  for (const mesh of all) {
    mesh.frustumCulled = false;
    mesh.count = 0;
  }
  group.add(...all, ...plants);

  const props = Array.from({ length: TILE_KINDS }, (_, mask) => propsOf(mask));
  const matrix = new Matrix4();
  const position = new Vector3();
  const scale = new Vector3();
  const color = new Color();
  const append = (mesh: InstancedMesh) => {
    mesh.setMatrixAt(mesh.count, matrix);
    mesh.count++;
  };

  return Object.assign(group, {
    restart() {
      for (const mesh of all) {
        mesh.count = 0;
      }
      for (const field of plants) {
        field.restart();
      }
    },
    /** 中心が at の場所に、一辺 size のタイルを置く。showsEdges なら、辺の色も描く。 */
    place(mask: number, at: Vector3, size: number, showsEdges: boolean) {
      matrix.compose(at, upright, scale.setScalar(size));
      const land = lands[mask];
      if (land) {
        append(land);
      }
      if (mask !== 0) {
        append(water);
      }
      for (const { kind, x, z, height, turn } of props[mask] ?? []) {
        position.set(at.x + x * size, at.y + GROUND * size, at.z + z * size);
        const tone = 0.85 + hash2(mask, x * 50) * 0.3;
        plants[KINDS.indexOf(kind)]?.plant(position, height * size, turn, tone);
      }
      for (const side of showsEdges ? SIDES : []) {
        const [x, z] = MIDDLES[side] ?? [0, 0];
        position.set(
          at.x + x * 0.93 * size,
          at.y + GROUND * size,
          at.z + z * 0.93 * size
        );
        scale.set(x === 0 ? 0.86 : 0.07, 0.09, x === 0 ? 0.07 : 0.86);
        matrix.compose(position, upright, scale.multiplyScalar(size));
        bars.setColorAt(
          bars.count,
          color.set((mask & side) === 0 ? palette.sky : palette.coral)
        );
        append(bars);
      }
    },
    commit() {
      for (const mesh of all) {
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) {
          mesh.instanceColor.needsUpdate = true;
        }
      }
      for (const field of plants) {
        field.commit();
      }
    },
  });
}
