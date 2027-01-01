import {
  BoxGeometry,
  CylinderGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  SphereGeometry,
} from "three";
import { fract, marker, palette, standard } from "../../kit";
import type { DemoContext, DemoModule } from "../../types";

/** 通路の端から端まで（m）。 */
const START = -5;
const END = 5;
const WALL_X = 1.5;
const WALL_THICKNESS = 0.12;
const RADIUS = 0.14;
/** 弾の中心がこの幅の中にあるとき、弾は壁と重なっている。 */
const CONTACT_WIDTH = WALL_THICKNESS + RADIUS * 2;
/** サブステップ 1 回で進む長さの上限。壁と重なる範囲より短くする。 */
const SUBSTEP = 0.2;
const LANE_DEPTH = 1.25;
const MAX_POINTS = 700;
/** 結果を見せてから、次の弾を撃つまでの秒数。 */
const PAUSE = 1.4;
/** 1 発ごとに出発点をずらす割合。壁との位置関係が、毎回変わる。 */
const GOLDEN = 0.618;

const LANES = [
  { method: "discrete", name: "離散", note: "各ステップの位置だけ", z: -2 },
  { method: "substep", name: "サブステップ", note: "細かく刻む", z: 0 },
  { method: "sweep", name: "連続", note: "通り道を掃引する", z: 2 },
] as const;
type Method = (typeof LANES)[number]["method"];

const overlapsWall = (x: number) => Math.abs(x - WALL_X) < CONTACT_WIDTH / 2;

/** from から to へ動く間の判定。調べた位置と、当たったときの位置を返す。 */
function detect(method: Method, from: number, to: number) {
  if (method === "sweep") {
    // 太さのある線分と壁の交差：弾の中心が、弾の半径だけ太らせた壁の面に来る位置
    const face = WALL_X - CONTACT_WIDTH / 2;
    const touches = from < face && to >= face;
    return { probes: [touches ? face : to], hit: touches ? face : null };
  }
  const count =
    method === "substep" ? Math.max(1, Math.ceil((to - from) / SUBSTEP)) : 1;
  const probes: number[] = [];
  for (let index = 1; index <= count; index++) {
    const x = from + ((to - from) * index) / count;
    probes.push(x);
    if (overlapsWall(x)) {
      return { probes, hit: x };
    }
  }
  return { probes, hit: null };
}

/** 1 発分の物理を、当たるか通路の端を越えるまで進める。 */
function simulate(method: Method, start: number, stepLength: number) {
  /** 物理のステップごとの位置と、判定した位置。 */
  const steps: number[] = [];
  const checks: number[] = [];
  let x = start;
  while (x < END) {
    const { probes, hit } = detect(method, x, x + stepLength);
    checks.push(...probes);
    x = hit ?? x + stepLength;
    steps.push(x);
    if (hit !== null) {
      return { steps, checks, stop: hit, hit: true };
    }
  }
  return { steps, checks, stop: END, hit: false };
}

function createLane(context: DemoContext, spec: (typeof LANES)[number]) {
  const { method, z } = spec;
  const floor = new Mesh(
    new BoxGeometry(END - START, 0.04, LANE_DEPTH),
    standard("#1f2a3a", { roughness: 0.95 })
  );
  floor.position.set(0, -0.02, z);
  floor.receiveShadow = true;
  const band = new Mesh(
    new PlaneGeometry(CONTACT_WIDTH, LANE_DEPTH).rotateX(-Math.PI / 2),
    new MeshBasicMaterial({
      color: palette.violet,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    })
  );
  band.position.set(WALL_X, 0.005, z);
  const wall = new Mesh(
    new BoxGeometry(WALL_THICKNESS, 0.75, LANE_DEPTH),
    standard("#9aa7bb")
  );
  wall.position.set(WALL_X, 0.375, z);
  wall.castShadow = true;
  const dots = (radius: number, opacity: number) => {
    const mesh = new InstancedMesh(
      new SphereGeometry(radius, 16, 10),
      new MeshBasicMaterial({
        color: palette.sky,
        transparent: true,
        opacity,
        depthWrite: false,
      }),
      MAX_POINTS
    );
    mesh.frustumCulled = false;
    return mesh;
  };
  const stepDots = dots(RADIUS, 0.6);
  const checkDots = dots(RADIUS * 0.4, 0.9);
  const tube = new Mesh(
    new CylinderGeometry(RADIUS, RADIUS, 1, 16, 1, true).rotateZ(Math.PI / 2),
    new MeshBasicMaterial({
      color: palette.amber,
      transparent: true,
      opacity: 0.4,
      depthWrite: false,
    })
  );
  const bullet = marker(palette.ink, RADIUS);
  const label = context.label(`${spec.name}：${spec.note}`, {
    tone: "muted",
    short: spec.name,
  });
  label.position.set(START + 1.5, 0, z - LANE_DEPTH / 2 - 0.2);
  context.scene.add(
    floor,
    band,
    wall,
    stepDots,
    checkDots,
    tube,
    bullet,
    label
  );

  const matrix = new Matrix4();
  const place = (mesh: InstancedMesh, positions: readonly number[]) => {
    for (const [index, x] of positions.slice(0, MAX_POINTS).entries()) {
      mesh.setMatrixAt(index, matrix.makeTranslation(x, RADIUS, z));
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
  const paint = (color: string) => {
    bullet.material.color.set(color);
    bullet.material.emissive.set(color);
  };

  let shot = simulate(method, START, 1);
  const onLane = (positions: readonly number[]) =>
    positions.filter((position) => position >= START && position < END);
  let shots = 0;
  let tunnels = 0;
  let checks = 0;
  let passed = false;

  return {
    name: spec.name,
    fire(offset: number, stepLength: number) {
      shot = simulate(method, START - offset, stepLength);
      place(stepDots, onLane(shot.steps));
      place(checkDots, onLane(shot.checks));
      shots++;
      passed = false;
    },
    clearCounts() {
      shots = 0;
      tunnels = 0;
    },
    /** 弾が front まで進んだときの様子を描く。 */
    draw(front: number) {
      const x = Math.min(front, shot.stop);
      const reached = (positions: readonly number[]) =>
        positions.filter((position) => position <= x).length;
      checks = x >= shot.stop ? shot.checks.length : reached(shot.checks);
      stepDots.count = Math.min(MAX_POINTS, reached(onLane(shot.steps)));
      checkDots.count =
        method === "substep"
          ? Math.min(MAX_POINTS, reached(onLane(shot.checks)))
          : 0;
      tube.visible = method === "sweep";
      tube.scale.x = Math.max(1e-3, x - START);
      tube.position.set((START + x) / 2, RADIUS, z);
      bullet.visible = x < END;
      bullet.position.set(x, RADIUS, z);
      if (!shot.hit && !passed && x > WALL_X + CONTACT_WIDTH / 2) {
        passed = true;
        tunnels++;
      }
      const stopped = shot.hit && front >= shot.stop;
      const landed = stopped ? palette.coral : palette.ink;
      paint(passed ? palette.lime : landed);
    },
    summary: () => `すり抜け ${tunnels} / ${shots} 発・判定 ${checks} 回`,
  };
}

function describe(distance: number) {
  if (distance <= CONTACT_WIDTH) {
    return "1 ステップの移動が壁と重なる範囲より短いので、離散でもどこかの位置が壁に重なる。ただし、壁に入り込んでから見つかる。";
  }
  const missed = Math.round((1 - CONTACT_WIDTH / distance) * 100);
  return `離散は壁の手前と向こう側の位置しか調べず、約 ${missed}% の割合ですり抜ける。連続は通り道を調べるので、1 回の判定で当たる。`;
}

export const demo: DemoModule = {
  alt: "速い弾が薄い壁をすり抜ける問題と、それを防ぐ連続衝突判定のデモ。3 本の通路で同じ弾を撃ち、スローモーションで比べる。物理の更新ごとの位置だけを調べる離散の判定では、1 回に進む距離が壁と重なる範囲より長いと、壁の手前から向こう側へ飛び越えてしまう。1 回をさらに細かく刻むサブステップは、判定の回数を増やして当てる。連続衝突判定は、前の位置から次の位置までの通り道と壁の交差から、最初に触れる位置を求める。",
  camera: { position: [-1.2, 7.2, 8], target: [-0.2, 0, 1.35], fov: 40 },
  controls: [
    {
      type: "range",
      key: "speed",
      label: "弾の速さ",
      min: 5,
      max: 300,
      step: 5,
      value: 120,
      format: (value) => `${value} m/s`,
    },
    {
      type: "range",
      key: "rate",
      label: "物理の更新回数",
      min: 15,
      max: 240,
      step: 15,
      value: 60,
      format: (value) => `${value} 回/秒`,
    },
    {
      type: "range",
      key: "slow",
      label: "1 発を見せる時間",
      min: 1,
      max: 6,
      step: 0.5,
      value: 3,
      format: (value) => `${value} 秒`,
    },
  ],
  legend: [
    { color: palette.sky, label: "判定した位置" },
    { color: palette.amber, label: "掃引した通り道" },
    { color: palette.violet, label: "弾の中心があれば、壁と重なる範囲" },
    { color: palette.coral, label: "当たった弾" },
    { color: palette.lime, label: "すり抜けた弾" },
  ],
  setup(context) {
    const { params } = context;
    const lanes = LANES.map((spec) => createLane(context, spec));
    let phase = 0;
    /** 通路の端から端までを 1 とした、弾の進み具合。 */
    let progress = 0;

    const stepLength = () => Number(params["speed"]) / Number(params["rate"]);
    const fire = () => {
      phase = fract(phase + GOLDEN);
      progress = 0;
      for (const lane of lanes) {
        lane.fire(phase * stepLength(), stepLength());
      }
    };
    const restart = () => {
      phase = 0;
      for (const lane of lanes) {
        lane.clearCounts();
      }
      fire();
      // 弾が壁に近づいた所から見せる
      progress = 0.45;
    };
    restart();

    return {
      update({ dt }) {
        const seconds = Number(params["slow"]);
        progress += dt / seconds;
        if (progress > 1 + PAUSE / seconds) {
          fire();
        }
        for (const lane of lanes) {
          lane.draw(START + progress * (END - START));
          context.readout(lane.name, lane.summary());
        }
        context.readout("1 ステップに進む距離", `${stepLength().toFixed(2)} m`);
        context.readout(
          "壁と重なる範囲",
          `${CONTACT_WIDTH.toFixed(2)} m（壁 ${WALL_THICKNESS} ＋ 弾 ${RADIUS * 2}）`
        );
        context.caption(describe(stepLength()));
      },
      change(key) {
        if (key !== "slow") {
          restart();
        }
      },
    };
  },
};
