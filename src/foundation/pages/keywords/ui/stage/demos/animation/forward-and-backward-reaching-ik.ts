import {
  CylinderGeometry,
  Mesh,
  Quaternion,
  SphereGeometry,
  Vector3,
} from "three";
import { clamp, palette, polyline, standard } from "../../kit";
import type { DemoModule, DemoParams } from "../../types";
import { handle } from "../../widgets";

const MAX_SEGMENTS = 20;
const TOTAL_LENGTH = 2.6;
/** 先端と目標がこれより近づいたら終える（m）。 */
const TOLERANCE = 0.001;
const UP = new Vector3(0, 1, 0);

/** from から見た向きを保ったまま、距離がちょうど length になるように point を動かす。 */
function pullTo(point: Vector3, from: Vector3, length: number) {
  point.sub(from).setLength(length).add(from);
}

/** 後ろ向き：先端を目標に置き、根元へ向かって順に引き寄せる。 */
function backwardPass(points: Vector3[], target: Vector3, length: number) {
  points.at(-1)?.copy(target);
  for (let i = points.length - 2; i >= 0; i--) {
    const [current, next] = [points[i], points[i + 1]];
    if (current && next) {
      pullTo(current, next, length);
    }
  }
}

/** 前向き：根元を元の位置に戻し、先端へ向かって順に引き寄せる。 */
function forwardPass(points: Vector3[], base: Vector3, length: number) {
  points[0]?.copy(base);
  for (let i = 1; i < points.length; i++) {
    const [previous, current] = [points[i - 1], points[i]];
    if (previous && current) {
      pullTo(current, previous, length);
    }
  }
}

type Solution = { passes: number; isReachable: boolean };

function fabrik(
  points: Vector3[],
  base: Vector3,
  target: Vector3,
  length: number,
  limit: number
): Solution {
  if (base.distanceTo(target) >= length * (points.length - 1)) {
    // 届かない：目標の方へまっすぐ伸ばす
    const direction = target.clone().sub(base).normalize();
    for (const [i, point] of points.entries()) {
      point.copy(base).addScaledVector(direction, length * i);
    }
    return { passes: 0, isReachable: false };
  }
  let passes = 0;
  while (passes < limit) {
    passes++;
    backwardPass(points, target, length);
    forwardPass(points, base, length);
    if ((points.at(-1)?.distanceTo(target) ?? 0) < TOLERANCE) {
      break;
    }
  }
  return { passes, isReachable: true };
}

/** 手順の 1 コマ。moved は、いま動かした関節の番号。 */
type Snapshot = {
  points: Vector3[];
  stage: "start" | "backward" | "forward" | "done";
  pass: number;
  moved: number;
};

/** まっすぐ立った鎖から始めて、関節を 1 つ動かすたびの形を記録する。 */
function recordSteps(
  base: Vector3,
  target: Vector3,
  count: number,
  passes: number
) {
  const length = TOTAL_LENGTH / count;
  const points = Array.from({ length: count + 1 }, (_, i) =>
    base.clone().addScaledVector(UP, i * length)
  );
  const steps: Snapshot[] = [];
  const save = (stage: Snapshot["stage"], pass: number, moved: number) => {
    steps.push({ points: points.map((p) => p.clone()), stage, pass, moved });
  };
  save("start", 1, -1);
  for (let pass = 1; pass <= passes; pass++) {
    points.at(-1)?.copy(target);
    save("backward", pass, count);
    for (let i = count - 1; i >= 0; i--) {
      const [current, next] = [points[i], points[i + 1]];
      if (current && next) {
        pullTo(current, next, length);
        save("backward", pass, i);
      }
    }
    points[0]?.copy(base);
    save("forward", pass, 0);
    for (let i = 1; i <= count; i++) {
      const [previous, current] = [points[i - 1], points[i]];
      if (previous && current) {
        pullTo(current, previous, length);
        save("forward", pass, i);
      }
    }
  }
  save("done", passes, -1);
  return steps;
}

const STEP_CAPTIONS: Record<Snapshot["stage"], string> = {
  start: "解く前の形。先端はまだ目標から離れている。",
  backward:
    "後ろ向き。先端を目標に置き、根元へ向かって、隣の関節から骨の長さの位置へ 1 つずつ引き寄せる。",
  forward:
    "前向き。根元を台の上に戻し、先端へ向かって同じように引き寄せる。今度は先端が目標からずれる。",
  done: "往復をくり返すたびに、先端のずれが小さくなる。ずれが十分に小さくなったら終える。",
};

function describe(params: DemoParams, solutions: readonly Solution[]) {
  if (solutions.some(({ isReachable }) => !isReachable)) {
    return "目標が触手の長さより遠いときは、反復せずに、目標の方へまっすぐ伸ばす。";
  }
  if (Number(params["iterations"]) === 1) {
    return "1 往復で打ち切ると、先端が目標からずれたまま残ることがある。前のフレームの形から解き始めるので、続けるうちに近づく。";
  }
  return "3 本の触手が、それぞれ前のフレームの形から解き始めて、同じ目標へ先端を届かせている。";
}

/** 1 本の触手。骨の長さが合っていないところは赤く描く。 */
function tentacle(scene: Parameters<DemoModule["setup"]>[0]["scene"]) {
  const skin = standard("#7fae5e", { roughness: 0.5 });
  const wrong = standard(palette.coral, { roughness: 0.5, emissive: 0.25 });
  const knot = standard("#3c5b35", { roughness: 0.55 });
  const radius = (i: number) => 0.095 * (1 - (i / MAX_SEGMENTS) * 0.72);
  const bones = Array.from({ length: MAX_SEGMENTS }, () => {
    const mesh = new Mesh(new CylinderGeometry(0.8, 1, 1, 14), skin);
    mesh.castShadow = true;
    scene.add(mesh);
    return mesh;
  });
  const joints = Array.from({ length: MAX_SEGMENTS + 1 }, () => {
    const mesh = new Mesh(new SphereGeometry(1, 14, 10), knot);
    mesh.castShadow = true;
    scene.add(mesh);
    return mesh;
  });
  const direction = new Vector3();
  const rotation = new Quaternion();
  const draw = (points: readonly Vector3[], length: number) => {
    const count = points.length - 1;
    // 関節の数を変えても、根元から先端への細り方は同じにする
    const at = (i: number) => radius((i / count) * MAX_SEGMENTS);
    for (const [i, mesh] of joints.entries()) {
      const point = points[i];
      mesh.visible = point !== undefined;
      if (point) {
        mesh.position.copy(point);
        mesh.scale.setScalar(at(i) * 1.08);
      }
    }
    for (const [i, mesh] of bones.entries()) {
      const [from, to] = [points[i], points[i + 1]];
      mesh.visible = from !== undefined && to !== undefined;
      if (!from || !to) {
        continue;
      }
      direction.subVectors(to, from);
      const distance = direction.length();
      mesh.position.copy(from).addScaledVector(direction, 0.5);
      mesh.quaternion.copy(
        rotation.setFromUnitVectors(UP, direction.normalize())
      );
      mesh.scale.set(at(i), distance, at(i));
      mesh.material = Math.abs(distance - length) > 0.004 ? wrong : skin;
    }
  };
  const hide = () => {
    for (const mesh of [...bones, ...joints]) {
      mesh.visible = false;
    }
  };
  return { draw, hide };
}

const BASES = [-1.35, 0, 1.35] as const;
const STEP_TARGET = new Vector3(1.1, 1.6, 0.3);
const MIDDLE = 1;

export const demo: DemoModule = {
  alt: "関節がいくつもつながった触手の先端を、FABRIK で目標へ届かせるデモ。先端を目標に置いてから、根元へ向かって各関節を隣の関節から骨の長さだけ離れた位置へ引き寄せ、次に根元を元の場所へ戻して、先端へ向かって同じことをする。手順を 1 つずつ再生する表示では、長さの合っていない骨が赤く示される。",
  camera: { position: [0, 1.75, 6], target: [0, 1.25, 0], fov: 36 },
  controls: [
    {
      type: "select",
      key: "view",
      label: "表示",
      value: "follow",
      options: [
        { value: "follow", label: "目標を追いかける" },
        { value: "steps", label: "手順を 1 つずつ再生" },
      ],
    },
    {
      type: "range",
      key: "segments",
      label: "骨の数",
      min: 2,
      max: MAX_SEGMENTS,
      step: 1,
      value: 8,
    },
    {
      type: "range",
      key: "iterations",
      label: "往復の上限",
      min: 1,
      max: 20,
      step: 1,
      value: 10,
      hint: "先端のずれが 1 mm より小さくなれば、上限の前に終えます。",
    },
    { type: "toggle", key: "auto", label: "目標を自動で動かす", value: true },
  ],
  legend: [
    { color: palette.amber, label: "目標（ドラッグ）" },
    {
      color: palette.coral,
      label: "長さが合っていない骨",
      when: [{ key: "view", is: ["steps"] }],
    },
  ],
  hint: "黄色の球をドラッグすると、目標が動きます。",
  setup(context) {
    const { scene, params } = context;
    const target = handle(palette.amber, 0.085);
    target.position.set(0.9, 1.7, 0.3);
    scene.add(target);
    let steps: Snapshot[] = [];
    let playhead = 0;
    context.draggable(target, {
      normal: [0, 0, 1],
      origin: [0, 0, 0.3],
      clamp: (p) => p.set(clamp(p.x, -2.4, 2.4), clamp(p.y, 0.15, 2.7), p.z),
      onDrag: () => {
        context.setParam("auto", false);
        steps = [];
      },
    });
    const pads = BASES.map((x) => {
      const pad = new Mesh(
        new CylinderGeometry(0.2, 0.25, 0.08, 28),
        standard("#4a4641", { roughness: 0.7 })
      );
      pad.position.set(x, 0.04, 0);
      pad.receiveShadow = true;
      scene.add(pad);
      return pad;
    });
    const chains = BASES.map((x) => ({
      base: new Vector3(x, 0.08, 0),
      points: [] as Vector3[],
      body: tentacle(scene),
    }));
    const ghost = polyline([], palette.ink, {
      width: 1.5,
      dashed: true,
      opacity: 0.45,
    });
    const ring = new Mesh(
      new SphereGeometry(0.13, 20, 14),
      standard(palette.ink, { emissive: 0.5 })
    );
    ring.material.transparent = true;
    ring.material.opacity = 0.35;
    ring.material.depthWrite = false;
    scene.add(ghost, ring);
    let time = 0;

    const follow = (count: number) => {
      const length = TOTAL_LENGTH / count;
      const solutions = chains.map(({ base, points, body }, index) => {
        if (points.length !== count + 1) {
          points.splice(
            0,
            points.length,
            ...Array.from({ length: count + 1 }, (_, i) =>
              // まっすぐな鎖は曲がる向きが決まらないので、わずかに傾けておく
              base
                .clone()
                .add(new Vector3((index - 1) * 0.02 * i, i * length, 0.01 * i))
            )
          );
        }
        const solution = fabrik(
          points,
          base,
          target.position,
          length,
          Number(params["iterations"])
        );
        body.draw(points, length);
        return solution;
      });
      context.readout(
        "往復の回数（左・中・右）",
        solutions
          .map(({ passes, isReachable }) =>
            isReachable ? String(passes) : "届かない"
          )
          .join("・")
      );
      context.caption(describe(params, solutions));
    };

    const replay = (count: number, dt: number) => {
      const [, middle] = chains;
      if (!middle) {
        return;
      }
      if (steps.length === 0) {
        steps = recordSteps(middle.base, target.position, count, 3);
        playhead = 0;
      }
      playhead += dt * (count + 1) * 0.45;
      if (playhead > steps.length + count * 1.2) {
        playhead = 0;
      }
      const step = steps[Math.min(steps.length - 1, Math.floor(playhead))];
      if (!step) {
        return;
      }
      middle.body.draw(step.points, TOTAL_LENGTH / count);
      ghost.setPoints(steps[0]?.points ?? []);
      const moved = step.points[step.moved];
      ring.visible = moved !== undefined;
      if (moved) {
        ring.position.copy(moved);
      }
      const gap = step.points.at(-1)?.distanceTo(target.position) ?? 0;
      context.readout("往復", `${step.pass} 回目`);
      context.readout("先端と目標のずれ", `${(gap * 100).toFixed(1)} cm`);
      context.caption(STEP_CAPTIONS[step.stage]);
    };

    return {
      change(key, value) {
        if (key === "segments" || key === "view") {
          steps = [];
        }
        if (value === "steps") {
          // 鎖の曲がり方が見やすい位置から始める（そのあとはドラッグで動かせる）
          target.position.copy(STEP_TARGET);
        }
        if (key === "view") {
          for (const name of [
            "往復の回数（左・中・右）",
            "往復",
            "先端と目標のずれ",
          ]) {
            context.readout(name, "");
          }
        }
      },
      update({ dt }) {
        const isReplay = params["view"] === "steps";
        const count = Number(params["segments"]);
        if (params["auto"] === true && !isReplay) {
          time += dt;
          target.position.set(
            Math.sin(time * 0.6) * 1.5,
            1.5 + Math.sin(time * 1.1) * 0.75,
            0.3
          );
        }
        ghost.visible = isReplay;
        ring.visible = false;
        for (const [index, { body }] of chains.entries()) {
          const isShown = !isReplay || index === MIDDLE;
          const pad = pads[index];
          if (pad) {
            pad.visible = isShown;
          }
          if (!isShown) {
            body.hide();
          }
        }
        if (isReplay) {
          replay(count, dt);
        } else {
          follow(count);
        }
      },
    };
  },
};
