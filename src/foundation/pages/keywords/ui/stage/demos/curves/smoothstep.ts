import {
  BoxGeometry,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  Mesh,
  Vector3,
} from "three";
import type { Material } from "three";
import { flagstones } from "../../flagstones";
import { plantField } from "../../flora";
import {
  clamp,
  mix,
  palette,
  polyline,
  rng,
  segments,
  standard,
  TAU,
} from "../../kit";
import { crouchLegs, mannequin } from "../../mannequin";
import { length2 } from "../../numeric";
import { gridTerrain } from "../../surface";
import { hudGraph, shiftScene } from "../../widgets";
import type { DemoModule } from "../../types";

const linear = (t: number) => clamp(t);
const smooth = (t: number) => {
  const x = clamp(t);
  return x * x * (3 - 2 * x);
};
const smoother = (t: number) => {
  const x = clamp(t);
  return x * x * x * (x * (x * 6 - 15) + 10);
};
const functions = { linear, smooth, smoother } as const;
const names = {
  linear: "線形（clamp）",
  smooth: "smoothstep",
  smoother: "smootherstep",
} as const;
const colors = {
  linear: palette.coral,
  smooth: palette.cyan,
  smoother: palette.violet,
} as const;
const captions = {
  linear:
    "地形ブラシは線形。傾きが edge0 と edge1 で急に変わるので、丘の肩とふもとに角が出る。",
  smooth:
    "smoothstep は 3t² − 2t³。両端で傾きが 0 なので、昇降機は穏やかに止まり、丘の肩とふもとは滑らかにつながる。",
  smoother:
    "smootherstep は 6t⁵ − 15t⁴ + 10t³。両端で加速度も 0 になり、縁の立ち上がりがさらに緩やかになる。",
} as const;
type FunctionKey = keyof typeof functions;
const keys: readonly FunctionKey[] = ["linear", "smooth", "smoother"];
const isKey = (value: unknown): value is FunctionKey =>
  typeof value === "string" && Object.hasOwn(functions, value);

/** 行き 40%・停止 10%・帰り 40%・停止 10% をくり返す昇降機の、進み具合。 */
const roundTrip = (phase: number) => {
  if (phase < 0.4) {
    return phase / 0.4;
  }
  if (phase < 0.5) {
    return 1;
  }
  if (phase < 0.9) {
    return 1 - (phase - 0.5) / 0.4;
  }
  return 0;
};

/** 昇降機が上がる高さ（m）と、乗っている人の拡大率。 */
const TRAVEL = 1.6;
const RIDER_SCALE = 0.64;
const LIFT_X = -4.35;
const LIFT_PITCH = 1.3;
/** ひざをばねと見なしたときの固有角振動数（rad/s）と減衰比。 */
const KNEE = { omega: 22, damping: 0.3 };
/** ひざの曲がりを見やすくする倍率と、立っているときの曲がり（m）。 */
const KNEE_SHOWN = 4;
const KNEE_REST = 0.07;

/** 床の速さの変化を受けて、ひざが曲がる人。 */
function rider(accent: string) {
  const man = mannequin({ accent });
  man.root.scale.setScalar(RIDER_SCALE);
  man.root.rotation.y = 0.35;
  let lastY = Number.NaN;
  let lastSpeed = 0;
  let offset = 0;
  let speed = 0;
  const advance = (floorY: number, dt: number) => {
    if (dt > 0 && Number.isFinite(lastY)) {
      const floorSpeed = (floorY - lastY) / dt;
      // 床が急に動くと、体は床に対して逆向きに動き出す
      speed -= floorSpeed - lastSpeed;
      lastSpeed = floorSpeed;
      const steps = Math.ceil(dt / 0.004);
      const step = dt / steps;
      for (let index = 0; index < steps; index++) {
        speed -=
          (KNEE.omega * KNEE.omega * offset +
            2 * KNEE.damping * KNEE.omega * speed) *
          step;
        offset += speed * step;
      }
    }
    lastY = floorY;
    const bend = KNEE_REST - offset * KNEE_SHOWN;
    crouchLegs(man, clamp(bend, 0, 0.34));
    // ひざが伸びきっても足りなければ、足が床から離れる
    man.root.position.y = floorY + clamp(-bend, 0, 0.3) * RIDER_SCALE;
  };
  return { root: man.root, advance };
}

/** 塔の高さ（m）。2 階の床から、人の背丈より少し高い所まで。 */
const TOWER_HEIGHT = TRAVEL + 1.4;

function block(
  size: readonly [number, number, number],
  at: readonly [number, number, number],
  material: Material
) {
  const mesh = new Mesh(new BoxGeometry(...size), material);
  mesh.position.set(...at);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** 1 階と 2 階をつなぐ、3 台の昇降機が付いた塔。 */
function tower() {
  const stone = standard("#8a8073", { roughness: 0.95 });
  const dark = standard("#4d463e", { roughness: 0.9 });
  const width = LIFT_PITCH * 3 + 0.1;
  const middle = LIFT_X + LIFT_PITCH;
  const doors = keys.flatMap((_, index) => {
    const x = LIFT_X + index * LIFT_PITCH;
    return [0, TRAVEL].map((floor) =>
      block([0.62, 1.12, 0.04], [x, floor + 0.66, -0.72], dark)
    );
  });
  const rails = keys.flatMap((_, index) =>
    [-0.42, 0.42].map((side) =>
      block(
        [0.06, TOWER_HEIGHT, 0.08],
        [LIFT_X + index * LIFT_PITCH + side, TOWER_HEIGHT / 2, -0.68],
        dark
      )
    )
  );
  return new Group().add(
    block([width, TOWER_HEIGHT, 0.3], [middle, TOWER_HEIGHT / 2, -0.88], stone),
    block(
      [width + 0.2, 0.14, 0.7],
      [middle, TOWER_HEIGHT + 0.07, -0.76],
      stone
    ),
    block([width, 0.12, 0.12], [middle, TRAVEL + 0.04, -0.68], stone),
    ...doors,
    ...rails
  );
}

/** 断面を手前に向けた、地形の模型の大きさと位置（m）。 */
const LAND = { x: 2.5, z: 0.75, width: 5, depth: 2.8, base: 0.42 };
const HILL = 1.25;
const FACE_POINTS = 160;

/** もとの地面の、わずかな起伏。 */
const roll = (x: number, z: number) =>
  0.015 * Math.sin(x * 2.1 + 0.6) * Math.cos(z * 1.7) +
  0.012 * Math.sin(z * 3.1);

/** ブラシの中心で切った地形。切り口に、使った関数の形がそのまま出る。 */
function brushedLand() {
  const random = rng(16);
  const surface = gridTerrain({
    width: LAND.width,
    depth: LAND.depth,
    segments: 110,
  });
  surface.position.set(0, 0, -LAND.depth / 2);
  const face = new Mesh(
    new BufferGeometry(),
    standard("#75604a", { roughness: 1 })
  );
  const corners: number[] = [];
  for (let index = 0; index < FACE_POINTS; index++) {
    const at = index * 2;
    corners.push(at, at + 2, at + 1, at + 1, at + 2, at + 3);
  }
  face.geometry.setIndex(corners);
  face.receiveShadow = true;
  const base = new Mesh(
    new BoxGeometry(LAND.width, LAND.base, LAND.depth - 0.01).translate(
      0,
      -LAND.base / 2 - 0.06,
      -LAND.depth / 2 - 0.01
    ),
    standard("#5a4a3a", { roughness: 1 })
  );
  base.castShadow = true;
  const trees = plantField("conifer", 24);
  const spots = Array.from({ length: 20 }, () => ({
    at: new Vector3(
      (random() - 0.5) * (LAND.width - 0.5),
      0,
      -0.35 - random() * (LAND.depth - 0.6)
    ),
    size: 0.34 + random() * 0.2,
    turn: random() * TAU,
  }));
  const profile = polyline([], palette.ink, { width: 5 });
  const rings = segments([], palette.amber, { width: 2 });
  const edges = segments([], palette.ink, { width: 1.6, opacity: 0.8 });
  const grass = new Color("#5b7a43");
  const dry = new Color("#a39a63");
  const group = new Group().add(
    surface,
    face,
    base,
    trees,
    profile,
    rings,
    edges
  );
  group.position.set(LAND.x, LAND.base, LAND.z);

  const reshape = (key: FunctionKey, inner: number, outer: number) => {
    const fn = functions[key];
    const lift = (distance: number) =>
      HILL * (1 - fn((distance - inner) / (outer - inner)));
    const height = (x: number, z: number) => lift(length2(x, z)) + roll(x, z);
    surface.update(
      (x, z) => height(x, z - LAND.depth / 2),
      (_x, _z, h, out) => {
        out.lerpColors(grass, dry, clamp(h / HILL));
      }
    );
    const wall: number[] = [];
    const line: Vector3[] = [];
    for (let index = 0; index <= FACE_POINTS; index++) {
      const x = (index / FACE_POINTS - 0.5) * LAND.width;
      wall.push(x, -LAND.base, 0, x, height(x, 0), 0);
      line.push(new Vector3(x, height(x, 0) + 0.015, 0.01));
    }
    face.geometry.setAttribute("position", new Float32BufferAttribute(wall, 3));
    face.geometry.computeVertexNormals();
    profile.setPoints(line);
    profile.material.color.set(colors[key]);
    const arcs: Vector3[] = [];
    for (const radius of [inner, outer]) {
      for (let index = 0; index < 48; index++) {
        for (const angle of [index, index + 1]) {
          const turn = (angle / 48) * Math.PI;
          const [x, z] = [radius * Math.cos(turn), -radius * Math.sin(turn)];
          arcs.push(new Vector3(x, height(x, z) + 0.025, z));
        }
      }
    }
    rings.setPoints(arcs);
    edges.setPoints(
      [-outer, -inner, inner, outer].flatMap((x) => [
        new Vector3(x, -LAND.base, 0.015),
        new Vector3(x, height(x, 0), 0.015),
      ])
    );
    trees.restart();
    for (const { at, size, turn } of spots) {
      trees.plant(at.setY(height(at.x, at.z) - 0.01), size, turn);
    }
    trees.commit();
    return height;
  };
  return Object.assign(group, { reshape });
}

export const demo: DemoModule = {
  alt: "左では線形、smoothstep、smootherstep の 3 つの補間で、人を乗せた昇降機が上下し、端での止まり方の違いを比べられる。右は地形ブラシで盛り上げた丘の断面で、中心からの距離に同じ関数をかけると、丘の肩とふもとの角が滑らかになる。",
  camera: { position: [0.35, 3.9, 8.4], target: [0.35, 1.2, 0] },
  studio: { floor: false },
  controls: [
    {
      type: "select",
      key: "field",
      label: "地形ブラシに使う関数",
      value: "smooth",
      options: [
        { value: "linear", label: "線形" },
        { value: "smooth", label: "smoothstep" },
        { value: "smoother", label: "smootherstep" },
      ],
    },
    {
      type: "range",
      key: "inner",
      label: "edge0（内側の境界）",
      min: 0,
      max: 1.5,
      step: 0.05,
      value: 0.4,
      format: (value) => `${value.toFixed(2)} m`,
    },
    {
      type: "range",
      key: "outer",
      label: "edge1（外側の境界）",
      min: 0.5,
      max: 2.3,
      step: 0.05,
      value: 1.8,
      format: (value) => `${value.toFixed(2)} m`,
    },
    {
      type: "range",
      key: "period",
      label: "昇降の周期",
      min: 1.5,
      max: 6,
      step: 0.1,
      value: 3,
      format: (value) => `${value.toFixed(1)} 秒`,
    },
  ],
  legend: [
    { color: palette.coral, label: "線形" },
    { color: palette.cyan, label: "smoothstep" },
    { color: palette.violet, label: "smootherstep" },
    { color: palette.amber, label: "ブラシの edge0 と edge1" },
  ],
  setup(context) {
    const { scene, params } = context;
    const lifts = keys.map((key, index) => {
      const x = LIFT_X + index * LIFT_PITCH;
      const car = new Mesh(
        new BoxGeometry(1.04, 0.1, 0.84).translate(0, -0.05, 0),
        standard(colors[key], { roughness: 0.45 })
      );
      car.castShadow = true;
      car.receiveShadow = true;
      const person = rider(colors[key]);
      for (const item of [car, person.root]) {
        item.position.set(x, 0, -0.12);
        scene.add(item);
      }
      return { key, car, person };
    });
    const land = brushedLand();
    const edgeLabels = [
      context.label("edge0", { color: palette.amber }),
      context.label("edge1", { color: palette.amber }),
    ] as const;
    land.add(...edgeLabels);
    const floor = flagstones(12, 4.2);
    floor.position.z = -0.2;
    scene.add(floor, tower(), land);
    // 右下の図に、地形の切り口が隠れないようにする
    shiftScene(context, {
      wide: { right: -0.035, down: -0.115, zoom: 0.97 },
      narrow: { right: 0, down: 0.07 },
    });

    const graph = hudGraph(context, { title: "3 つの補間関数", xLabel: "t" });
    graph.setSeries(
      keys.map((key) => ({
        fn: functions[key],
        color: colors[key],
        label: names[key],
      }))
    );
    let shape = "";

    return {
      update({ time, dt }) {
        const period = Number(params["period"]);
        const t = roundTrip((time % period) / period);
        for (const { key, car, person } of lifts) {
          const y = mix(0.12, 0.12 + TRAVEL, functions[key](t));
          car.position.y = y;
          person.advance(y, dt);
        }
        graph.setMarker(t);

        const key = isKey(params["field"]) ? params["field"] : "smooth";
        const inner = Number(params["inner"]);
        const outer = Math.max(inner + 0.05, Number(params["outer"]));
        const nextShape = `${key}/${inner}/${outer}`;
        if (nextShape !== shape) {
          shape = nextShape;
          const height = land.reshape(key, inner, outer);
          edgeLabels[0].position.set(inner, height(inner, 0) + 0.28, 0);
          edgeLabels[1].position.set(outer, height(outer, 0) + 0.28, 0);
        }

        context.readout("t", t.toFixed(2));
        for (const name of keys) {
          context.readout(names[name], functions[name](t).toFixed(2));
        }
        context.caption(captions[key]);
      },
    };
  },
};
