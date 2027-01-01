import {
  BoxGeometry,
  CircleGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  SphereGeometry,
  TorusGeometry,
  Vector3,
} from "three";
import { part, plantField, propField, solidProp } from "../../flora";
import {
  marker,
  palette,
  polyline,
  rng,
  segments,
  standard,
  TAU,
} from "../../kit";
import { meadow } from "../../meadow";
import { groundStrip } from "../../roadway";
import { COACH_PITCH, toyTrain } from "../../toy-train";
import type { DemoModule } from "../../types";

const SPAN_SAMPLES = 24;
const SLEEPER_PITCH = 0.2;
const MAX_SLEEPERS = 480;
/** 左右のレールの、中心からの距離（m）。 */
const GAUGE = 0.12;
/** 制御点に立てる針の高さ。両端はトンネルの山に隠れないように高くする。 */
const PIN_HEIGHT = 0.42;
const END_PIN_HEIGHT = 1;
/** 山の中の、線路の端からトンネルの口までの長さ。 */
const TUNNEL_DEPTH = 0.55;
const TRAIN_SPEED = 1.7;

/** 両端でクランプした一様ノット列。 */
function clampedKnots(count: number, degree: number) {
  const knots: number[] = [];
  const spans = count - degree;
  for (let index = 0; index <= count + degree; index++) {
    knots.push(Math.min(Math.max(index - degree, 0), spans));
  }
  return knots;
}

/** de Boor のアルゴリズムで B スプライン上の点を求める。 */
function deBoor(
  points: readonly Vector3[],
  knots: readonly number[],
  degree: number,
  u: number,
  out: Vector3
) {
  const spans = points.length - degree;
  const clampedU = Math.min(Math.max(u, 0), spans - 1e-6);
  const k = Math.floor(clampedU) + degree;
  const d: Vector3[] = [];
  for (let j = 0; j <= degree; j++) {
    d.push((points[j + k - degree] ?? new Vector3()).clone());
  }
  for (let r = 1; r <= degree; r++) {
    for (let j = degree; j >= r; j--) {
      const left = knots[j + k - degree] ?? 0;
      const right = knots[j + 1 + k - r] ?? 1;
      const alpha = (clampedU - left) / Math.max(1e-6, right - left);
      const previous = d[j - 1];
      const current = d[j];
      if (previous && current) {
        current.multiplyScalar(alpha).addScaledVector(previous, 1 - alpha);
      }
    }
  }
  return out.copy(d[degree] ?? new Vector3());
}

/** 線路の端を隠す、トンネルの付いた小山。+Z の側に口がある。 */
function tunnel() {
  const hill = solidProp([
    part(
      new SphereGeometry(0.78, 9, 5, 0, TAU, 0, Math.PI / 2).scale(
        1,
        0.92,
        0.92
      ),
      "#5c7044"
    ),
  ]);
  hill.position.z = -0.1;
  hill.rotation.y = 0.3;
  const stone = standard("#a39c8f", { roughness: 0.9 });
  const arch = new Mesh(new TorusGeometry(0.3, 0.075, 6, 12, Math.PI), stone);
  arch.position.set(0, 0.24, TUNNEL_DEPTH);
  const legs = [-0.3, 0.3].map((x) => {
    const leg = new Mesh(new BoxGeometry(0.15, 0.25, 0.16), stone);
    leg.position.set(x, 0.12, TUNNEL_DEPTH);
    return leg;
  });
  const dark = new MeshBasicMaterial({ color: "#0b0a09" });
  const top = new Mesh(new CircleGeometry(0.3, 16, 0, Math.PI), dark);
  top.position.set(0, 0.24, TUNNEL_DEPTH);
  const bottom = new Mesh(
    new BoxGeometry(0.6, 0.24, 0.002).translate(0, 0.12, 0),
    dark
  );
  bottom.position.z = TUNNEL_DEPTH;
  const group = new Group().add(hill, arch, ...legs, top, bottom);
  for (const mesh of [arch, ...legs]) {
    mesh.castShadow = true;
  }
  return group;
}

/** 線路にかからない、草地の端の木や岩。 */
function surroundings() {
  const random = rng(21);
  const trees = plantField("broadleaf", 12);
  const conifers = plantField("conifer", 12);
  const rocks = plantField("rock", 8);
  const at = new Vector3();
  for (const [x, z] of [
    [-2.2, -3.9],
    [-1.2, -4.1],
    [0.2, -3.8],
    [1.1, -4.1],
    [5.4, -3.9],
    [6, -3.1],
  ] as const) {
    const field = random() < 0.55 ? conifers : trees;
    field.plant(at.set(x, 0, z), 1 + random() * 0.5, random() * TAU);
  }
  for (const [x, z] of [
    [-6, 0.6],
    [6.1, 1.8],
    [-3, -3.6],
    [2, 3.9],
  ] as const) {
    rocks.plant(at.set(x, 0, z), 0.25 + random() * 0.15, random() * TAU);
  }
  const fields = [trees, conifers, rocks];
  for (const field of fields) {
    field.commit();
  }
  return fields;
}

/** 制御点を選ぶ前の答え。どの区間も影響を受けない。 */
const affectsNothing = (_index: number) => false;

export const demo: DemoModule = {
  alt: "10 個の制御点で作った長い線路の上を、おもちゃの列車が走る。制御点を 1 つ動かすと、その点が影響する数区間だけが黄色く示されて形が変わり、それ以外の区間の線路はまったく動かない。",
  camera: { position: [0.1, 8.6, 7.9], target: [0.1, 0, 0.35] },
  controls: [
    {
      type: "select",
      key: "degree",
      label: "次数",
      value: "3",
      options: [
        { value: "1", label: "1 次（折れ線）" },
        { value: "2", label: "2 次" },
        { value: "3", label: "3 次" },
      ],
      hint: "次数 p の B スプラインでは、1 つの制御点が影響するのは多くても p+1 区間です。",
    },
    { type: "toggle", key: "polygon", label: "制御ポリゴン", value: true },
    { type: "toggle", key: "train", label: "列車を走らせる", value: true },
  ],
  legend: [
    { color: palette.amber, label: "選んだ制御点が影響する区間" },
    { color: palette.ink, label: "制御点と、区間の境目" },
  ],
  hint: "白い針の頭をドラッグすると、制御点を動かせます。",
  setup(context) {
    const { scene, params } = context;
    const points = [
      [-5, -2.7],
      [-3.4, 0.2],
      [-4.8, 2.8],
      [-1.7, 3.3],
      [-0.6, 0.6],
      [1.1, -2],
      [2.4, 1.6],
      [4.6, 3.1],
      [5.4, 0.1],
      [3.3, -3],
    ].map(([x = 0, z = 0]) => new Vector3(x, 0, z));
    let active = 4;
    let isDirty = true;
    scene.add(meadow(13.2, 9), ...surroundings());

    const lastIndex = points.length - 1;
    const pins = points.map((point, index) => {
      const isEnd = index === 0 || index === lastIndex;
      const height = isEnd ? END_PIN_HEIGHT : PIN_HEIGHT;
      const pin = new Group();
      const stick = new Mesh(
        new CylinderGeometry(0.018, 0.018, height, 6).translate(
          0,
          height / 2,
          0
        ),
        standard("#cfc8bb")
      );
      const head = marker(palette.ink, 0.13);
      head.position.y = height;
      const hit = new Mesh(new SphereGeometry(0.34, 10, 8), stick.material);
      hit.position.y = height;
      hit.visible = false;
      pin.add(stick, head, hit);
      pin.position.copy(point);
      scene.add(pin);
      context.draggable(pin, {
        // 針の頭の高さの面で動かすと、つかんだ所がポインターについてくる
        origin: [0, height, 0],
        clamp: (position) => {
          position.y = 0;
          position.x = Math.max(-6.1, Math.min(6.1, position.x));
          position.z = Math.max(-4, Math.min(4, position.z));
        },
        onDrag: (position) => {
          point.copy(position);
          active = index;
          isDirty = true;
        },
      });
      return { pin, head };
    });
    const polygon = polyline(points, palette.ink, {
      width: 1.4,
      dashed: true,
      dashSize: 0.16,
      gapSize: 0.12,
      opacity: 0.55,
    });
    polygon.position.y = 0.05;

    /** 点の番号から、選んだ制御点が影響する区間かどうかを答える。 */
    let isAffected = affectsNothing;
    const ballast = groundStrip(points, [-0.3, 0.3], {
      height: 0.012,
      color: (index) => (isAffected(index) ? "#dc9f38" : "#857d71"),
    });
    const rails = [-GAUGE, GAUGE].map((side) =>
      groundStrip(points, [side - 0.018, side + 0.018], {
        height: 0.05,
        color: () => "#cfcac0",
        roughness: 0.4,
      })
    );
    const sleepers = propField(
      [
        part(
          new BoxGeometry(0.4, 0.03, 0.08).translate(0, 0.025, 0),
          "#5b4433"
        ),
      ],
      MAX_SLEEPERS
    );
    const joints = segments([], palette.ink, { width: 3 });
    const portals = [tunnel(), tunnel()];
    const train = toyTrain();
    scene.add(
      polygon,
      ballast,
      ...rails,
      sleepers,
      joints,
      ...portals,
      ...train
    );

    let track: Vector3[] = [];
    let lengths: number[] = [];
    let spans = 0;
    const heading = new Vector3();
    const spot = new Vector3();

    /** 端から distance（m）進んだ位置を spot に、向きを heading に入れる。 */
    const travelTo = (distance: number) => {
      let low = 0;
      let high = lengths.length - 1;
      while (low < high - 1) {
        const middle = (low + high) >> 1;
        if ((lengths[middle] ?? 0) < distance) {
          low = middle;
        } else {
          high = middle;
        }
      }
      const from = track[low] ?? spot;
      const to = track[high] ?? spot;
      const reach = (lengths[high] ?? 0) - (lengths[low] ?? 0);
      const share = (distance - (lengths[low] ?? 0)) / Math.max(1e-6, reach);
      heading.subVectors(to, from);
      spot.lerpVectors(from, to, share);
      return Math.atan2(heading.x, heading.z);
    };

    const layTrack = (degree: number) => {
      const knots = clampedKnots(points.length, degree);
      spans = points.length - degree;
      track = [];
      const marks: Vector3[] = [];
      const samples = spans * SPAN_SAMPLES;
      for (let sample = 0; sample <= samples; sample++) {
        const u = sample / SPAN_SAMPLES;
        track.push(deBoor(points, knots, degree, u, new Vector3()));
      }
      lengths = [0];
      for (let index = 1; index < track.length; index++) {
        const from = track[index - 1] ?? spot;
        const step = track[index]?.distanceTo(from) ?? 0;
        lengths.push((lengths[index - 1] ?? 0) + step);
      }
      const first = Math.max(0, active - degree);
      const last = Math.min(spans - 1, active);
      isAffected = (index) => {
        const span = Math.floor(index / SPAN_SAMPLES);
        return span >= first && span <= last;
      };
      ballast.setPoints(track);
      for (const rail of rails) {
        rail.setPoints(track);
      }
      // 区間の境目に、線路と直角の線を引く
      for (let span = 1; span < spans; span++) {
        const turn = travelTo(lengths[span * SPAN_SAMPLES] ?? 0);
        for (const side of [-0.42, 0.42]) {
          marks.push(
            new Vector3(
              spot.x + Math.cos(turn) * side,
              0.06,
              spot.z - Math.sin(turn) * side
            )
          );
        }
      }
      joints.setPoints(marks);
      sleepers.restart();
      const total = lengths.at(-1) ?? 0;
      for (let at = SLEEPER_PITCH / 2; at < total; at += SLEEPER_PITCH) {
        const turn = travelTo(at);
        sleepers.plant(spot, 1, turn);
      }
      sleepers.commit();
      const [entrance, exit] = portals;
      if (entrance && exit) {
        entrance.rotation.y = travelTo(TUNNEL_DEPTH * 0.6);
        entrance.position.copy(track[0] ?? spot);
        exit.rotation.y = travelTo(total - TUNNEL_DEPTH * 0.6) + Math.PI;
        exit.position.copy(track.at(-1) ?? spot);
      }
      polygon.setPoints(points);
      return last - first + 1;
    };

    let influence = 0;
    let shownDegree = 0;
    // 列車が線路のまん中あたりにいる所から始める
    let front = 11;

    return {
      update({ dt }) {
        const degree = Number(params["degree"]);
        if (isDirty || degree !== shownDegree) {
          isDirty = false;
          shownDegree = degree;
          influence = layTrack(degree);
        }
        polygon.visible = params["polygon"] === true;
        for (const [index, { pin, head }] of pins.entries()) {
          pin.position.copy(points[index] ?? pin.position);
          head.scale.setScalar(index === active ? 1.4 : 1);
          head.material.color.set(
            index === active ? palette.amber : palette.ink
          );
          head.material.emissive.copy(head.material.color);
        }

        const total = lengths.at(-1) ?? 1;
        const trainLength = COACH_PITCH * train.length;
        front = (front + dt * TRAIN_SPEED) % (total + trainLength);
        for (const [index, car] of train.entries()) {
          const at = front - index * COACH_PITCH;
          // 山の中にいる車両は描かない
          car.visible =
            params["train"] === true && at > 0.1 && at < total - 0.1;
          if (car.visible) {
            car.rotation.y = travelTo(at);
            car.position.copy(spot).setY(0.05);
          }
        }

        context.readout("制御点", `${points.length} 個`);
        context.readout("区間の数", `${spans}`);
        context.readout(`点 ${active + 1} が影響する区間`, `${influence} 区間`);
        context.caption(
          "線路の各点は、近くの制御点 p+1 個の重み付き平均で決まる。制御点を動かしても、形が変わるのは黄色い区間だけ。"
        );
      },
    };
  },
};
