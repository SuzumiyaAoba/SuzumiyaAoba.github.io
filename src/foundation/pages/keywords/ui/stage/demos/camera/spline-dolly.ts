import {
  BoxGeometry,
  BufferGeometry,
  CatmullRomCurve3,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  PerspectiveCamera,
  Vector3,
} from "three";
import { clamp, palette, polyline, segments, standard } from "../../kit";
import { locomotion, mannequin } from "../../mannequin";
import { pictureInPicture } from "../../platformer-scene";
import type { DemoModule } from "../../types";

/** プレイヤーが歩く道（S 字の通路）。 */
const PATH = new CatmullRomCurve3(
  [
    new Vector3(-9, 0, 5),
    new Vector3(-5, 0, 1.5),
    new Vector3(-1, 0, 4),
    new Vector3(3, 0, 1),
    new Vector3(4.5, 0, -3.5),
    new Vector3(0.5, 0, -6.5),
    new Vector3(-5, 0, -5.5),
  ],
  false,
  "centripetal"
);
/** カメラを載せるレール。道の外側を、柱をよけて高い位置に通してある。 */
const RAIL = new CatmullRomCurve3(
  [
    new Vector3(-10, 3.2, 10),
    new Vector3(-4.5, 3.6, 7.5),
    new Vector3(1.5, 4, 8.5),
    new Vector3(8.5, 4.4, 4),
    new Vector3(9.5, 4.8, -3.5),
    new Vector3(4, 5, -11),
    new Vector3(-5.5, 4.6, -11.5),
  ],
  false,
  "centripetal"
);
/** 比較用の固定カメラ。道の外側から柱ごしに見る位置。 */
const FIXED = new Vector3(-14, 6, -2);
/** 柱は、レールから人への視線をさえぎらない位置に置いてある。 */
const PILLARS = [
  new Vector3(1.8, 0, -2.4),
  new Vector3(-7.5, 0, -1.5),
  new Vector3(-1.5, 0, -1.2),
  new Vector3(-8, 0, -5.2),
];
const PILLAR_RADIUS = 0.6;
const PILLAR_HEIGHT = 4.5;
const PATH_WIDTH = 1.5;
/** 2 本のレールの間隔の半分。 */
const GAUGE = 0.2;
const SPEED = 1.9;
const RAIL_SAMPLES = 400;
/** 一番近い点を探す範囲（前回の位置の前後。400 分割のうちの数）。 */
const SEARCH = 40;

const up = new Vector3(0, 1, 0);

/** 曲線に沿った幅のある帯（道の路面）。 */
function ribbon(curve: CatmullRomCurve3, width: number, steps: number) {
  const positions: number[] = [];
  const indices: number[] = [];
  for (let index = 0; index <= steps; index++) {
    const center = curve.getPointAt(index / steps);
    const side = curve
      .getTangentAt(index / steps)
      .cross(up)
      .normalize()
      .multiplyScalar(width / 2);
    positions.push(center.x - side.x, 0, center.z - side.z);
    positions.push(center.x + side.x, 0, center.z + side.z);
    if (index < steps) {
      const at = index * 2;
      indices.push(at, at + 1, at + 2, at + 2, at + 1, at + 3);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** 台座と柱頭の付いた石の柱。 */
function pillar(position: Vector3) {
  const group = new Group();
  const stone = standard("#cfc6b8", { roughness: 0.85 });
  const shaft = new Mesh(
    new CylinderGeometry(
      PILLAR_RADIUS * 0.82,
      PILLAR_RADIUS * 0.92,
      PILLAR_HEIGHT - 0.6,
      28
    ),
    stone
  );
  shaft.position.y = PILLAR_HEIGHT / 2;
  const slab = new BoxGeometry(PILLAR_RADIUS * 2.2, 0.3, PILLAR_RADIUS * 2.2);
  const base = new Mesh(slab, stone);
  base.position.y = 0.15;
  const capital = new Mesh(slab, stone);
  capital.position.y = PILLAR_HEIGHT - 0.15;
  for (const part of [shaft, base, capital]) {
    part.castShadow = true;
    part.receiveShadow = true;
  }
  group.add(shaft, base, capital);
  group.position.copy(position);
  return group;
}

/** カメラの模型（+Z がレンズの向き）と、映る範囲を示す四角すい。 */
function cameraModel(view: PerspectiveCamera) {
  const group = new Group();
  const shell = standard("#4a4f57", { roughness: 0.45, metalness: 0.4 });
  const body = new Mesh(new BoxGeometry(0.5, 0.5, 0.8), shell);
  const reel = new CylinderGeometry(0.26, 0.26, 0.14, 24);
  reel.rotateZ(Math.PI / 2);
  const barrel = new CylinderGeometry(0.24, 0.15, 0.4, 24);
  barrel.rotateX(Math.PI / 2);
  const lens = new Mesh(barrel, standard(palette.coral, { emissive: 0.25 }));
  lens.position.z = 0.58;
  group.add(body, lens);
  for (const z of [-0.22, 0.24]) {
    const wheel = new Mesh(reel, shell);
    wheel.position.set(0, 0.46, z);
    group.add(wheel);
  }
  const depth = 2.4;
  const halfHeight = depth * Math.tan((view.fov * Math.PI) / 360);
  const halfWidth = (halfHeight * 16) / 9;
  const tip = new Vector3(0, 0, 0.6);
  const corners = [
    new Vector3(-halfWidth, -halfHeight, depth),
    new Vector3(halfWidth, -halfHeight, depth),
    new Vector3(halfWidth, halfHeight, depth),
    new Vector3(-halfWidth, halfHeight, depth),
  ];
  const edges = corners.flatMap((corner, index) => [
    tip,
    corner,
    corner,
    corners[(index + 1) % corners.length] ?? corner,
  ]);
  group.add(segments(edges, palette.ink, { width: 1.5, opacity: 0.6 }));
  return group;
}

/** from から to への視線が、柱にさえぎられているか。 */
function isBlocked(from: Vector3, to: Vector3) {
  const dx = to.x - from.x;
  const dz = to.z - from.z;
  const lengthSq = dx * dx + dz * dz;
  return PILLARS.some((position) => {
    const t = clamp(
      ((position.x - from.x) * dx + (position.z - from.z) * dz) / lengthSq
    );
    const gap = Math.hypot(
      from.x + dx * t - position.x,
      from.z + dz * t - position.z
    );
    const height = from.y + (to.y - from.y) * t;
    return gap < PILLAR_RADIUS && height < PILLAR_HEIGHT;
  });
}

const captions: Record<string, string> = {
  progress:
    "人が道の何割まで進んだかを、そのままレールの上の位置に使う。道とレールの対応を、作る人が決められる。",
  nearest:
    "レールの上で、人に一番近い点へカメラを動かす。離れた場所へ飛ばないように、前回の位置の近くだけを探している。",
  fixed:
    "カメラが動かないので、人が遠ざかると小さく映り、柱の陰に入ると見えなくなる。",
};

export const demo: DemoModule = {
  alt: "カメラをレール（スプライン曲線）の上に載せ、プレイヤーの進み具合に合わせて滑らせるスプラインドリーのデモ。人が S 字の道を行き来し、道の外側の高い位置に張ったレールの上をカメラが追いかける。レールは柱をよけるように作ってあるので、人が柱に隠れない。固定カメラに切り替えると、人が遠くで小さく映ったり、柱の陰に隠れたりする。小窓がカメラの映像。",
  camera: { position: [13, 14.5, 16.8], target: [0, 0.4, -1] },
  studio: { fog: false },
  controls: [
    {
      type: "select",
      key: "mode",
      label: "カメラの位置の決め方",
      value: "progress",
      options: [
        { value: "progress", label: "道の進み具合をレールに写す" },
        { value: "nearest", label: "レール上で一番近い点" },
        { value: "fixed", label: "固定カメラ（比較用）" },
      ],
    },
    {
      type: "range",
      key: "damping",
      label: "カメラの追いかけ方",
      min: 0.5,
      max: 20,
      step: 0.5,
      value: 5,
      hint: "小さいほど、カメラがレールの上を遅れてついてきます。",
    },
    {
      type: "range",
      key: "speed",
      label: "歩く速さ",
      min: 0.3,
      max: 2,
      step: 0.05,
      value: 1,
      format: (value) => `${(value * SPEED).toFixed(1)} m/s`,
    },
  ],
  legend: [
    { color: palette.amber, label: "カメラのレール" },
    { color: palette.sky, label: "人の歩く道" },
    {
      color: palette.coral,
      label: "カメラから人への視線（さえぎられると灰色）",
    },
  ],
  setup(context) {
    const { scene, params } = context;
    const pathLength = PATH.getLength();
    const road = new Mesh(
      ribbon(PATH, PATH_WIDTH, 200),
      standard("#6d655a", { roughness: 0.95 })
    );
    road.position.y = 0.01;
    road.receiveShadow = true;
    const centerLine = polyline(
      PATH.getSpacedPoints(160).map((point) => point.setY(0.03)),
      palette.sky,
      { width: 2.5, opacity: 0.8 }
    );
    scene.add(road, centerLine);

    // レール 2 本と枕木、床まで下ろした支柱
    const rails: [Vector3[], Vector3[]] = [[], []];
    const ties: Vector3[] = [];
    const posts: Vector3[] = [];
    const steps = 120;
    for (let index = 0; index <= steps; index++) {
      const point = RAIL.getPointAt(index / steps);
      const side = RAIL.getTangentAt(index / steps)
        .cross(up)
        .normalize()
        .multiplyScalar(GAUGE);
      const left = point.clone().sub(side);
      const right = point.clone().add(side);
      rails[0].push(left);
      rails[1].push(right);
      if (index % 2 === 0) {
        ties.push(left, right);
      }
      if (index % 8 === 0) {
        posts.push(point, point.clone().setY(0));
      }
    }
    for (const rail of rails) {
      scene.add(polyline(rail, palette.amber, { width: 2.5 }));
    }
    scene.add(segments(ties, palette.amber, { width: 1.5, opacity: 0.6 }));
    const supports = segments(posts, palette.muted, {
      width: 1.5,
      opacity: 0.45,
    });
    scene.add(supports, ...PILLARS.map((position) => pillar(position)));

    const man = mannequin({ accent: palette.amber });
    scene.add(man.root);
    const view = new PerspectiveCamera(36, 16 / 9, 0.1, 120);
    const model = cameraModel(view);
    const sight = polyline([], palette.coral, { width: 2.5, opacity: 0.9 });
    scene.add(view, model, sight);
    pictureInPicture(context, view, {
      title: "カメラの映像",
      beforeInset: (inset) => {
        for (const object of [model, sight, supports]) {
          object.visible = !inset;
        }
      },
    });

    const railPoints = RAIL.getSpacedPoints(RAIL_SAMPLES);
    /** 前回の位置の近くから、人に一番近い点を探す。 */
    const nearestU = (target: Vector3, around: number) => {
      let best = around;
      let bestDistance = Number.POSITIVE_INFINITY;
      for (let step = -SEARCH; step <= SEARCH; step++) {
        const u = clamp(around + step / RAIL_SAMPLES);
        const distance =
          railPoints[Math.round(u * RAIL_SAMPLES)]?.distanceToSquared(target) ??
          Number.POSITIVE_INFINITY;
        if (distance < bestDistance) {
          bestDistance = distance;
          best = u;
        }
      }
      return best;
    };

    const animate = locomotion(man);
    const cameraPosition = RAIL.getPointAt(0.22);
    let progress = 0.22;
    let direction = 1;
    let railU = progress;
    return {
      update({ dt }) {
        const speed = SPEED * Number(params["speed"]);
        progress += (direction * speed * dt) / pathLength;
        if (progress >= 1 || progress <= 0) {
          progress = clamp(progress);
          direction *= -1;
        }
        const tangent = PATH.getTangentAt(progress).multiplyScalar(direction);
        man.root.position.copy(PATH.getPointAt(progress));
        man.root.rotation.y = Math.atan2(tangent.x, tangent.z);
        animate(speed * dt, speed, dt);

        const focus = man.root.position.clone().setY(1.2);
        const mode = String(params["mode"]);
        if (mode === "progress") {
          railU = progress;
        } else if (mode === "nearest") {
          railU = nearestU(focus, railU);
        }
        const wanted = mode === "fixed" ? FIXED : RAIL.getPointAt(railU);
        cameraPosition.lerp(
          wanted,
          1 - Math.exp(-Number(params["damping"]) * dt)
        );
        view.position.copy(cameraPosition);
        view.lookAt(focus);
        model.position.copy(cameraPosition);
        model.lookAt(focus);
        const blocked = isBlocked(cameraPosition, focus);
        sight.setPoints([cameraPosition, focus]);
        sight.material.color.set(blocked ? palette.muted : palette.coral);

        context.readout(
          "カメラと人の距離",
          `${cameraPosition.distanceTo(focus).toFixed(1)} m`
        );
        context.readout("人の進み具合", `${Math.round(progress * 100)}%`);
        context.readout(
          "レール上の位置",
          mode === "fixed" ? "" : `${Math.round(railU * 100)}%`
        );
        context.readout("柱との重なり", blocked ? "人が隠れている" : "なし");
        context.caption(captions[mode] ?? "");
      },
    };
  },
};
