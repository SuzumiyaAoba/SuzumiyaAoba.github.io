import {
  BoxGeometry,
  CanvasTexture,
  ExtrudeGeometry,
  Group,
  Mesh,
  RepeatWrapping,
  Shape,
  SphereGeometry,
  SRGBColorSpace,
  Vector3,
} from "three";
import { causticMap } from "../../caustics";
import { fixedStep, rng, standard, TAU, valueNoise3 } from "../../kit";
import { cutawayPool, poolSun } from "../../pool";
import type { DemoModule, DemoParams } from "../../types";
import { gridSurface, waterBlock } from "../../water";

/** 高さを持つ点の間隔（m）と数。 */
const CELL = 0.05;
const COLUMNS = 181;
const ROWS = 129;
const COUNT = COLUMNS * ROWS;
const WIDTH = (COLUMNS - 1) * CELL;
const LENGTH = (ROWS - 1) * CELL;
const STEP = 1 / 120;
const FLOOR = 0.2;
const DEPTH = 0.9;
const LEVEL = FLOOR + DEPTH;
const BOAT_SPEED = 2.4;
/** 船の重さが水面を押す強さ（押し下げる深さに直した値、m）と、その広がり。 */
const HULL_PUSH = 0.1;
const HULL_RADIUS = 0.2;

const ROCKS = [
  { x: 0.1, z: 0, radius: 0.55 },
  { x: 3.6, z: -2.05, radius: 0.6 },
  { x: -3.5, z: 2, radius: 0.5 },
] as const;

/** 池の底の砂。底の全体を 1 枚で覆い、くり返しの模様が見えないようにする。 */
function sandTexture() {
  const size = 1024;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const paint = canvas.getContext("2d");
  const random = rng(14);
  if (paint) {
    // 濃淡の変化はゆるやかなので、4 画素おきに計算して使い回す
    const step = 4;
    const side = size / step;
    const patches = Float32Array.from({ length: side * side }, (_, index) => {
      const x = (index % side) * step;
      const y = Math.floor(index / side) * step;
      return (valueNoise3(x / 90, y / 90, 3) - 0.5) * 0.16;
    });
    const image = paint.createImageData(size, size);
    for (let index = 0; index < size * size; index++) {
      const column = Math.floor((index % size) / step);
      const row = Math.floor(index / size / step);
      const patch = patches[row * side + column] ?? 0;
      const shade = 1 + patch + (random() - 0.5) * 0.09;
      image.data[index * 4] = 206 * shade;
      image.data[index * 4 + 1] = 188 * shade;
      image.data[index * 4 + 2] = 154 * shade;
      image.data[index * 4 + 3] = 255;
    }
    paint.putImageData(image, 0, 0);
    for (let stone = 0; stone < 90; stone++) {
      const radius = 2 + random() ** 3 * 9;
      const light = 38 + random() * 30;
      paint.fillStyle = `hsl(${26 + random() * 16} ${6 + random() * 12}% ${light}%)`;
      paint.beginPath();
      paint.ellipse(
        random() * size,
        random() * size,
        radius,
        radius * (0.6 + random() * 0.3),
        random() * Math.PI,
        0,
        TAU
      );
      paint.fill();
    }
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

/** 表面をでこぼこにした岩。 */
function rockGeometry(radius: number, seed: number) {
  const geometry = new SphereGeometry(radius, 56, 40);
  const position = geometry.getAttribute("position");
  const point = new Vector3();
  for (let index = 0; index < position.count; index++) {
    point.fromBufferAttribute(position, index);
    const { x, y, z } = point.clone().normalize();
    const bump =
      0.4 * valueNoise3(x * 1.7 + seed, y * 1.7, z * 1.7) +
      0.12 * valueNoise3(x * 4.5 + seed, y * 4.5, z * 4.5) +
      0.05 * valueNoise3(x * 12 + seed, y * 12, z * 12);
    point.multiplyScalar(0.72 + bump);
    position.setXYZ(index, point.x, point.y * 0.85, point.z);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** 舳先（+x）のとがった、おもちゃの船。 */
function toyBoat() {
  const outline = new Shape();
  outline.moveTo(-0.3, -0.13);
  outline.lineTo(0.12, -0.13);
  outline.quadraticCurveTo(0.28, -0.09, 0.36, 0);
  outline.quadraticCurveTo(0.28, 0.09, 0.12, 0.13);
  outline.lineTo(-0.3, 0.13);
  outline.closePath();
  const hull = new Mesh(
    new ExtrudeGeometry(outline, {
      depth: 0.12,
      bevelEnabled: true,
      bevelSize: 0.015,
      bevelThickness: 0.015,
      bevelSegments: 2,
    }),
    standard("#d9584d", { roughness: 0.4 })
  );
  hull.rotation.x = -Math.PI / 2;
  hull.position.y = -0.05;
  const cabin = new Mesh(
    new BoxGeometry(0.2, 0.12, 0.16),
    standard("#efe9de", { roughness: 0.5 })
  );
  cabin.position.set(-0.08, 0.14, 0);
  const funnel = new Mesh(
    new BoxGeometry(0.05, 0.1, 0.05),
    standard("#3f4b57")
  );
  funnel.position.set(-0.1, 0.24, 0);
  const boat = new Group();
  boat.add(hull, cabin, funnel);
  boat.traverse((child) => {
    child.castShadow = true;
  });
  return boat;
}

const describe = (params: DemoParams) => {
  if (params["boat"] === true) {
    return Number(params["speed"]) > BOAT_SPEED
      ? "波は船（秒速 2.4 m）より速いので、押された水面のふくらみが、船の前にも広がっていく。"
      : "波は船（秒速 2.4 m）より遅く、船の前へは進めない。追い越された波が、後ろに V 字に並ぶ。";
  }
  if (Number(params["damping"]) === 0) {
    return "減衰がないので、縁や岩で跳ね返った波がいつまでも残り、水面はざわついたままになる。";
  }
  return "周りの点より低い点は上へ、高い点は下へ加速する。へこみが隣へ次々に伝わり、輪になって広がる。";
};

export const demo: DemoModule = {
  alt: "手前を切り取った浅い池で、水面を格子状に並べた点の高さだけで計算する波のデモ。しずくが落ちると、へこみが隣の点へ次々に伝わって輪の波紋が広がり、岩や池の縁で跳ね返って重なり合う。おもちゃの船を走らせると、後ろに V 字の波ができる。砂の底には、波で曲がった光が集まって、明るい輪が揺れている。",
  camera: { position: [3, 6.5, 10.6], target: [-0.15, 0.3, 0.15], fov: 35 },
  controls: [
    { type: "toggle", key: "rain", label: "雨を降らせる", value: true },
    { type: "toggle", key: "boat", label: "船を走らせる", value: false },
    {
      type: "range",
      key: "speed",
      label: "波の速さ",
      min: 0.4,
      max: 4,
      step: 0.1,
      value: 1.6,
      format: (value) => `${value.toFixed(1)} m/s`,
    },
    {
      type: "range",
      key: "damping",
      label: "減衰",
      min: 0,
      max: 3,
      step: 0.05,
      value: 0.3,
      format: (value) => `毎秒 ${value.toFixed(2)}`,
      hint: "水面の動く速さが、1 秒あたりに失う割合。",
    },
    { type: "toggle", key: "rocks", label: "岩を置く", value: true },
  ],
  hint: "水面をクリックすると、しずくが落ちます。",
  setup(context) {
    const { scene, params } = context;
    const random = rng(8);
    const surface = gridSurface(context, {
      width: WIDTH,
      length: LENGTH,
      columns: COLUMNS,
      rows: ROWS,
    });
    const water = waterBlock(context, {
      shape: surface.shape,
      width: WIDTH,
      length: LENGTH,
      depth: DEPTH,
      level: LEVEL,
      segments: COLUMNS - 1,
      look: {
        absorption: [0.5, 0.14, 0.12],
        scatter: "#3b8f94",
        turbidity: 0.12,
        ripple: 0,
        crest: 0.15,
      },
    });
    const caustics = causticMap(context, {
      shape: surface.shape,
      width: WIDTH,
      length: LENGTH,
      floor: FLOOR,
    });
    const { setWallTop } = cutawayPool(context, {
      width: WIDTH,
      length: LENGTH,
      floor: FLOOR,
      texture: context.track(sandTexture()),
      textureWidth: WIDTH,
      caustics,
    });
    setWallTop(LEVEL + 0.25);
    poolSun(context, caustics, water)(62, DEPTH);

    const rocks = ROCKS.map(({ x, z, radius }, index) => {
      const rock = new Mesh(
        rockGeometry(radius * 1.25, index * 7.3),
        caustics.receive(standard("#7d776d", { roughness: 0.95 }))
      );
      rock.position.set(x, LEVEL - 0.3, z);
      rock.castShadow = true;
      rock.receiveShadow = true;
      scene.add(rock);
      return rock;
    });
    const boat = toyBoat();
    scene.add(boat);

    let current = new Float32Array(COUNT);
    let previous = new Float32Array(COUNT);
    const blocked = new Uint8Array(COUNT);
    /** 点ごとに、上下左右 4 点と斜め 4 点の番号。壁や岩の側には、自分の番号を入れる。 */
    const links = new Int32Array(COUNT * 8);
    const offsets = [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ] as const;
    const pointX = (index: number) => (index % COLUMNS) * CELL - WIDTH / 2;
    const pointZ = (index: number) =>
      Math.floor(index / COLUMNS) * CELL - LENGTH / 2;
    const linkFrom = (index: number, di: number, dj: number) => {
      const column = (index % COLUMNS) + di;
      const row = Math.floor(index / COLUMNS) + dj;
      const inside = column >= 0 && column < COLUMNS && row >= 0 && row < ROWS;
      const target = row * COLUMNS + column;
      return inside && blocked[target] === 0 ? target : index;
    };
    const placeRocks = () => {
      const enabled = params["rocks"] === true;
      for (const rock of rocks) {
        rock.visible = enabled;
      }
      for (let index = 0; index < COUNT; index++) {
        const x = pointX(index);
        const z = pointZ(index);
        const hit = ROCKS.some(
          (rock) => Math.hypot(x - rock.x, z - rock.z) < rock.radius
        );
        blocked[index] = enabled && hit ? 1 : 0;
      }
      for (let index = 0; index < COUNT; index++) {
        for (const [side, [di, dj]] of offsets.entries()) {
          links[index * 8 + side] = linkFrom(index, di, dj);
        }
        if (blocked[index] === 1) {
          current[index] = 0;
          previous[index] = 0;
        }
      }
    };

    /**
     * (x, z) を中心に、くぼみと、それを囲む同じ体積の盛り上がりを加える。
     * 平均の高さが変わらないので、水の量は増えも減りもしない。
     */
    const stamp = (
      x: number,
      z: number,
      radius: number,
      add: (index: number, shape: number) => void
    ) => {
      const reach = Math.ceil((radius * 3) / CELL);
      const column = Math.round((x + WIDTH / 2) / CELL);
      const row = Math.round((z + LENGTH / 2) / CELL);
      for (let j = Math.max(0, row - reach); j <= row + reach; j++) {
        for (let i = Math.max(0, column - reach); i <= column + reach; i++) {
          const index = j * COLUMNS + i;
          if (i >= COLUMNS || j >= ROWS || blocked[index] === 1) {
            continue;
          }
          const away =
            ((i - column) ** 2 + (j - row) ** 2) * (CELL / radius) ** 2;
          add(index, (away - 1) * Math.exp(-away));
        }
      }
    };
    /** 水面を、動く速さは変えずにへこませる。 */
    const dent = (x: number, z: number, radius: number, amount: number) => {
      stamp(x, z, radius, (index, shape) => {
        current[index] = (current[index] ?? 0) + shape * amount;
        previous[index] = (previous[index] ?? 0) + shape * amount;
      });
    };

    /** 周りの 8 点の平均と比べた、へこみの深さ（斜めの点は軽く数える）。 */
    const pullOfNeighbors = (index: number) => {
      const at = index * 8;
      const near = (side: number) => current[links[at + side] ?? 0] ?? 0;
      const straight = near(0) + near(1) + near(2) + near(3);
      const diagonal = near(4) + near(5) + near(6) + near(7);
      return (4 * straight + diagonal - 20 * (current[index] ?? 0)) / 6;
    };
    const propagate = () => {
      const travel = (Number(params["speed"]) * STEP) / CELL;
      const keep = 1 - Number(params["damping"]) * STEP;
      for (let index = 0; index < COUNT; index++) {
        if (blocked[index] === 1) {
          continue;
        }
        const height = current[index] ?? 0;
        const motion = (height - (previous[index] ?? 0)) * keep;
        previous[index] =
          height + motion + travel * travel * pullOfNeighbors(index);
      }
      [current, previous] = [previous, current];
    };

    let heading = 2.2;
    const boatPosition = new Vector3();
    const boatDirection = new Vector3();
    /** 船は池をだ円に回る。押す力は、水面に掛かる圧力として波の式に加える。 */
    const sail = () => {
      const across = 2.55;
      const along = 1.65;
      boatPosition.set(
        Math.cos(heading) * across,
        0,
        Math.sin(heading) * along
      );
      boatDirection.set(
        -Math.sin(heading) * across,
        0,
        Math.cos(heading) * along
      );
      heading += (BOAT_SPEED * STEP) / boatDirection.length();
      boatDirection.normalize();
      const travel = Number(params["speed"]) * STEP;
      const amount = ((travel * 2) / HULL_RADIUS) ** 2 * HULL_PUSH;
      // 今の高さだけを変えると、前の高さとの差、つまり動く速さが変わる
      stamp(boatPosition.x, boatPosition.z, HULL_RADIUS, (index, shape) => {
        current[index] = (current[index] ?? 0) + shape * amount;
      });
    };
    const drip = () => {
      dent(
        (random() - 0.5) * (WIDTH - 0.6),
        (random() - 0.5) * (LENGTH - 0.6),
        0.13,
        0.09 + random() * 0.09
      );
    };
    const advance = () => {
      if (params["rain"] === true && random() < 2.4 * STEP) {
        drip();
      }
      if (params["boat"] === true) {
        sail();
      }
      propagate();
    };
    context.onPick(
      (point) => {
        dent(point.x, point.z, 0.26, 0.36);
      },
      { origin: [0, LEVEL, 0] }
    );

    const run = fixedStep(STEP);
    placeRocks();
    // 開いたときに、波紋が広がっている所から見せる
    dent(-1.9, 0.9, 0.26, 0.36);
    dent(2.2, 0.4, 0.18, 0.2);
    for (let step = 0; step < 0.9 / STEP; step++) {
      advance();
    }

    return {
      change(key) {
        if (key === "rocks") {
          placeRocks();
        }
      },
      update({ dt }) {
        run(dt, advance);
        surface.write((index) => current[index] ?? 0);
        caustics.render();
        water.advance(dt);
        boat.visible = params["boat"] === true;
        if (boat.visible) {
          const column = Math.round((boatPosition.x + WIDTH / 2) / CELL);
          const row = Math.round((boatPosition.z + LENGTH / 2) / CELL);
          const lift = current[row * COLUMNS + column] ?? 0;
          boat.position.copy(boatPosition).setY(LEVEL + lift * 0.4);
          boat.rotation.y = Math.atan2(-boatDirection.z, boatDirection.x);
        }
        const travel = (Number(params["speed"]) * STEP) / CELL;
        context.readout("水面の点", `${COLUMNS}×${ROWS} 個`);
        context.readout("1 回の計算で波が進む", `${travel.toFixed(2)} マス`);
        context.caption(describe(params));
      },
    };
  },
};
