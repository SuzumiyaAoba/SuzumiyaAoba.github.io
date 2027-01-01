import {
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  Group,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
} from "three";
import {
  clamp,
  marker,
  mix,
  palette,
  segments,
  smoothstep,
  TAU,
} from "../../kit";
import type { DemoModule } from "../../types";
import { hudCanvas, shiftScene } from "../../widgets";

/** 腕の高さと、曲げたりねじったりする関節の高さ。 */
const TOP = 3.25;
const JOINT = 1.5;
const RINGS = 110;
const SIDES = 64;
/** 縞の袖が終わり、手になる高さ。 */
const CUFF = 2.02;
/** 腕を置く横の位置。曲げた先が右へ倒れるので、右側をあけておく。 */
const PLACES = { lbs: -2.35, dqs: 0.75 } as const;
/** 自動で動かす 1 周の長さ（秒）。前半はねじり、後半は曲げを見せる。 */
const CYCLE = 13;

const radians = (degrees: number) => (degrees * Math.PI) / 180;
const AXIS = new Vector3(0, 1, 0);
const HINGE = new Vector3(0, 0, -1);
const CENTER = new Vector3(0, JOINT, 0);

/** デュアルクォータニオン（回転 real と、平行移動を表す dual の組）。 */
type Dual = { real: Quaternion; dual: Quaternion };

const add = (a: Quaternion, b: Quaternion, wa: number, wb: number) =>
  new Quaternion(
    a.x * wa + b.x * wb,
    a.y * wa + b.y * wb,
    a.z * wa + b.z * wb,
    a.w * wa + b.w * wb
  );

const scaled = (q: Quaternion, factor: number) => add(q, q, factor, 0);

/** 関節を中心に q だけ回す変換。平行移動 t を、dual = ½ t q として持つ。 */
function dualAround(q: Quaternion): Dual {
  const t = CENTER.clone().sub(CENTER.clone().applyQuaternion(q));
  const dual = scaled(new Quaternion(t.x, t.y, t.z, 0).multiply(q), 0.5);
  return { real: q.clone(), dual };
}

/** 重みで足して正規化し、1 つの剛体変換に直す。 */
function blendDual(a: Dual, b: Dual, weight: number) {
  // q と −q は同じ回転なので、足す前に向きをそろえる
  const sign = a.real.dot(b.real) < 0 ? -1 : 1;
  const real = add(a.real, b.real, 1 - weight, weight * sign);
  const dual = add(a.dual, b.dual, 1 - weight, weight * sign);
  const length = real.length();
  const rotation = scaled(real, 1 / length);
  // 平行移動 t = 2 · dual · conj(real)
  const t = scaled(dual, 2 / length).multiply(rotation.clone().conjugate());
  return new Matrix4().compose(
    new Vector3(t.x, t.y, t.z),
    rotation,
    new Vector3(1, 1, 1)
  );
}

const matrixAround = (q: Quaternion) =>
  new Matrix4()
    .makeTranslation(CENTER)
    .multiply(new Matrix4().makeRotationFromQuaternion(q))
    .multiply(new Matrix4().makeTranslation(CENTER.clone().negate()));

/** 2 つの行列を、要素ごとに重みで平均する。 */
function blendMatrix(a: Matrix4, b: Matrix4, weight: number) {
  const out = new Matrix4();
  for (const [index, value] of a.elements.entries()) {
    out.elements[index] = mix(value, b.elements[index] ?? 0, weight);
  }
  return out;
}

/** 腕の断面（横と奥行きの半径）。手首から先は、平たいミトンの形にする。 */
function sectionAt(y: number) {
  const palm = smoothstep(1.95, 2.35, y);
  const cap = Math.sqrt(Math.max(0, 1 - clamp((y - 2.7) / (TOP - 2.7)) ** 2));
  const cuff = y > CUFF - 0.16 && y < CUFF ? 0.035 : 0;
  return {
    x: (mix(0.31, 0.4, palm) + cuff) * cap,
    z: (mix(0.31, 0.2, palm) + cuff) * cap,
  };
}

const SKIN = new Color("#e3b38d");
const STRIPE = [new Color("#d8d2c6"), new Color("#7c4a3a")] as const;
const LOWER = new Color(palette.coral);
const UPPER = new Color(palette.sky);

/** 腕と手の、動かす前の形。頂点は輪ごとに並べる。 */
function armShape() {
  const positions: number[] = [];
  const stripes: number[] = [];
  for (let ring = 0; ring <= RINGS; ring++) {
    const y = (ring / RINGS) * TOP;
    const section = sectionAt(y);
    for (let side = 0; side < SIDES; side++) {
      const angle = (side / SIDES) * TAU;
      positions.push(
        Math.cos(angle) * section.x,
        y,
        Math.sin(angle) * section.z
      );
      const isDark = Math.floor((side / SIDES) * 16) % 2 === 1;
      const stripe = STRIPE[isDark ? 1 : 0];
      const color = y < CUFF ? stripe : SKIN;
      stripes.push(color.r, color.g, color.b);
    }
  }
  const index: number[] = [];
  for (let ring = 0; ring < RINGS; ring++) {
    for (let side = 0; side < SIDES; side++) {
      const next = (side + 1) % SIDES;
      const a = ring * SIDES + side;
      const b = ring * SIDES + next;
      index.push(a, a + SIDES, b, b, a + SIDES, b + SIDES);
    }
  }
  addThumb(positions, stripes, index);
  return { positions: new Float32Array(positions), stripes, index };
}

/** 親指。手のひらの横から、斜め上へ伸ばす。 */
function addThumb(positions: number[], stripes: number[], index: number[]) {
  const first = positions.length / 3;
  const rings = 12;
  const sides = 16;
  const root = new Vector3(0.22, 2.15, 0);
  const along = new Vector3(0.42, 0.5, 0);
  const across = new Vector3(along.y, -along.x, 0).normalize();
  for (let ring = 0; ring <= rings; ring++) {
    const t = ring / rings;
    const radius =
      0.14 * Math.sqrt(Math.max(0, 1 - clamp((t - 0.6) / 0.4) ** 2));
    for (let side = 0; side < sides; side++) {
      const angle = (side / sides) * TAU;
      const point = root
        .clone()
        .addScaledVector(along, t)
        .addScaledVector(across, Math.cos(angle) * radius);
      positions.push(point.x, point.y, point.z + Math.sin(angle) * radius);
      stripes.push(SKIN.r, SKIN.g, SKIN.b);
    }
  }
  for (let ring = 0; ring < rings; ring++) {
    for (let side = 0; side < sides; side++) {
      const next = (side + 1) % sides;
      const a = first + ring * sides + side;
      const b = first + ring * sides + next;
      index.push(a, b, a + sides, b, b + sides, a + sides);
    }
  }
}

/** 関節の高さにいちばん近い輪。 */
const JOINT_RING = Math.round((JOINT / TOP) * RINGS);

/** 腕の断面が、変換で何倍の広さになるか。 */
function sectionScale(matrix: Matrix4) {
  const across = new Vector3().setFromMatrixColumn(matrix, 0);
  const deep = new Vector3().setFromMatrixColumn(matrix, 2);
  return across.cross(deep).length();
}

/** いちばん細くなった断面。 */
type Section = { points: Vector3[]; weight: number; share: number };

/** 重みで動かした腕 1 本。 */
function skinnedArm(
  shape: ReturnType<typeof armShape>,
  material: MeshStandardMaterial
) {
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new BufferAttribute(Float32Array.from(shape.positions), 3)
  );
  geometry.setAttribute(
    "color",
    new BufferAttribute(new Float32Array(shape.stripes), 3)
  );
  geometry.setIndex(shape.index);
  geometry.computeVertexNormals();
  const mesh = new Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  const point = new Vector3();

  /** 高さごとの重みから変換を作り、頂点を動かす。重みは高さだけで決まるので、輪ごとに 1 回でよい。 */
  const pose = (
    weightAt: (y: number) => number,
    blend: (w: number) => Matrix4
  ): Section => {
    const place = geometry.getAttribute("position");
    const { positions } = shape;
    const move = (vertex: number, matrix: Matrix4) =>
      point.fromArray(positions, vertex * 3).applyMatrix4(matrix);
    let thinnest: Section = { points: [], weight: 0.5, share: 1 };
    let thinRing = JOINT_RING;
    for (let ring = 0; ring <= RINGS; ring++) {
      const weight = weightAt((ring / RINGS) * TOP);
      const matrix = blend(weight);
      const share = sectionScale(matrix);
      if (share < thinnest.share - 1e-3) {
        thinnest = { points: [], weight, share };
        thinRing = ring;
      }
      for (let vertex = ring * SIDES; vertex < (ring + 1) * SIDES; vertex++) {
        const { x, y, z } = move(vertex, matrix);
        place.setXYZ(vertex, x, y, z);
      }
    }
    const thumb = blend(1);
    for (let vertex = (RINGS + 1) * SIDES; vertex < place.count; vertex++) {
      const { x, y, z } = move(vertex, thumb);
      place.setXYZ(vertex, x, y, z);
    }
    place.needsUpdate = true;
    geometry.computeVertexNormals();
    for (let side = 0; side < SIDES; side++) {
      const vertex = thinRing * SIDES + side;
      thinnest.points.push(new Vector3().fromBufferAttribute(place, vertex));
    }
    return thinnest;
  };
  /** 縞の色と、重みの色を切り替える。 */
  const paint = (weightAt: ((y: number) => number) | null) => {
    const colors = geometry.getAttribute("color");
    const color = new Color();
    for (let vertex = 0; vertex < colors.count; vertex++) {
      if (weightAt) {
        const isArm = vertex < (RINGS + 1) * SIDES;
        const y = shape.positions[vertex * 3 + 1] ?? 0;
        color.lerpColors(LOWER, UPPER, isArm ? weightAt(y) : 1);
      } else {
        color.fromArray(shape.stripes, vertex * 3);
      }
      colors.setXYZ(vertex, color.r, color.g, color.b);
    }
    colors.needsUpdate = true;
  };
  return { mesh, pose, paint };
}

/** 断面を、腕と一緒に回る向きから見た図。破線は動かす前の太さ。 */
function sectionFigure(paint: CanvasRenderingContext2D | null, height: number) {
  const scale = 190;
  return (
    sections: readonly {
      points: readonly Vector3[];
      /** その断面の、縮みを除いた変換。 */
      frame: Matrix4;
      color: string;
      name: string;
    }[]
  ) => {
    if (!paint) {
      return;
    }
    paint.clearRect(0, 0, 432, height);
    paint.font = "600 20px system-ui, sans-serif";
    paint.textAlign = "center";
    for (const [index, { points, frame, color, name }] of sections.entries()) {
      const middle = { x: 112 + index * 208, y: height / 2 - 14 };
      const back = frame.clone().invert();
      paint.setLineDash([5, 6]);
      paint.lineWidth = 2;
      paint.strokeStyle = palette.muted;
      paint.beginPath();
      paint.arc(middle.x, middle.y, 0.31 * scale, 0, TAU);
      paint.stroke();
      paint.setLineDash([]);
      paint.lineWidth = 5;
      paint.strokeStyle = color;
      paint.fillStyle = `${color}40`;
      paint.beginPath();
      for (const point of points) {
        const local = point.clone().applyMatrix4(back);
        paint.lineTo(middle.x + local.x * scale, middle.y + local.z * scale);
      }
      paint.closePath();
      paint.fill();
      paint.stroke();
      paint.fillStyle = palette.ink;
      paint.fillText(name, middle.x, height - 8);
    }
  };
}

function describe(twist: number, bend: number, hasHelper: boolean) {
  if (twist > 180) {
    return "180° を超えたので、DQS は近い方の向き（逆回り）を選んだ。関節の途中のねじれが、反対向きになっている。";
  }
  if (twist >= 90 && hasHelper) {
    return "半分だけねじる補助の骨を関節に足した。1 か所で混ぜるねじりが半分になり、LBS のつぶれが小さくなる。";
  }
  if (twist >= 90) {
    return "左の LBS は、ねじる前と後の位置を平均するので、関節が中心へ寄って細くなる。右の DQS は太さが変わらない。";
  }
  if (bend >= 60) {
    return "左の LBS は、曲げた所がつぶれて薄くなる。右の DQS はつぶれない代わりに、外側が丸くふくらむ。";
  }
  return "動きが小さいうちは、2 つの方法の差はほとんどない。大きくねじるか曲げると、関節の形が変わってくる。";
}

const percentOf = (section: Section) => Math.round(section.share * 100);

export const demo: DemoModule = {
  alt: "関節で骨が回ったときに、まわりの皮膚（頂点）をどう動かすかを比べるデモ。縞の袖を付けた腕が 2 本立っていて、手首から先をねじったり曲げたりする。左の線形ブレンドスキニング（LBS）は、関節を大きくねじると、ねじれの真ん中が細くつぶれる。右のデュアルクォータニオンスキニング（DQS）は、ねじっても太さが保たれ、曲げると外側が丸くふくらむ。図は、いちばん細くなった所の断面。",
  camera: { position: [0.55, 2.55, 7.6], target: [0.2, 1.52, 0], fov: 36 },
  controls: [
    {
      type: "range",
      key: "twist",
      label: "ねじり（度）",
      min: 0,
      max: 240,
      step: 1,
      value: 0,
    },
    {
      type: "range",
      key: "bend",
      label: "曲げ（度）",
      min: 0,
      max: 140,
      step: 1,
      value: 0,
    },
    { type: "toggle", key: "auto", label: "自動で動かす", value: true },
    {
      type: "range",
      key: "blend",
      label: "重みを混ぜる幅",
      min: 0.1,
      max: 1.2,
      step: 0.05,
      value: 0.8,
      format: (value) => `${value.toFixed(2)} m`,
    },
    {
      type: "toggle",
      key: "helper",
      label: "LBS にねじり用の補助骨を足す",
      value: false,
    },
    { type: "toggle", key: "weights", label: "重みを色で表示", value: false },
  ],
  legend: [
    { color: palette.amber, label: "骨と関節" },
    {
      color: palette.coral,
      label: "動かない骨の重み",
      when: [{ key: "weights", is: [true] }],
    },
    {
      color: palette.sky,
      label: "動く骨の重み",
      when: [{ key: "weights", is: [true] }],
    },
  ],
  setup(context) {
    const { scene, params } = context;
    // 広い画面では、右に断面の図の場所を空けてある
    shiftScene(context, {
      wide: { right: 0, down: 0 },
      narrow: { right: 0.12, down: 0, zoom: 1.12 },
    });
    const shape = armShape();
    const material = new MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.75,
    });
    const makeArm = (x: number, name: string, short: string) => {
      const group = new Group();
      group.position.x = x;
      const arm = skinnedArm(shape, material);
      const stand = new Mesh(
        new CylinderGeometry(0.5, 0.56, 0.12, 48).translate(0, 0.06, 0),
        new MeshStandardMaterial({ color: "#3a3630", roughness: 0.8 })
      );
      stand.receiveShadow = true;
      const bones = segments([], palette.amber, { width: 3 });
      const joint = marker(palette.amber, 0.07);
      joint.position.copy(CENTER);
      for (const line of [bones, joint]) {
        // 腕の中の骨が透けて見えるようにする
        line.material.depthTest = false;
        line.material.transparent = true;
        line.renderOrder = 2;
      }
      group.add(arm.mesh, stand, bones, joint);
      const label = context.label(name, { tone: "strong", short });
      label.position.set(x, 3.62, 0);
      scene.add(group, label);
      return { ...arm, bones };
    };
    const lbs = makeArm(PLACES.lbs, "線形ブレンド（LBS）", "LBS");
    const dqs = makeArm(PLACES.dqs, "デュアルクォータニオン（DQS）", "DQS");
    const height = 176;
    const { paint } = hudCanvas(context, {
      title: "いちばん細い断面",
      height,
    });
    const drawSections = sectionFigure(paint, height);

    let clock = 1.2;
    let painted = "";
    const identity = new Quaternion();

    /** 前半はねじって戻し、後半は曲げて戻す。端では少し止める。 */
    const advance = (dt: number) => {
      if (params["auto"] !== true) {
        return;
      }
      clock = (clock + dt) % CYCLE;
      const swing = (from: number, length: number) => {
        const t = clamp((clock - from) / length);
        return clamp(0.5 - 0.62 * Math.cos(t * TAU));
      };
      context.setParam("twist", Math.round(170 * swing(0, CYCLE / 2)));
      context.setParam("bend", Math.round(125 * swing(CYCLE / 2, CYCLE / 2)));
    };

    /** 動く骨の重み。関節の前後 width の範囲で、なめらかに 0 から 1 へ変える。 */
    const weightAt = (y: number) => {
      const width = Number(params["blend"]);
      return smoothstep(JOINT - width / 2, JOINT + width / 2, y);
    };

    const paintArms = () => {
      const isWeights = params["weights"] === true;
      const key = `${isWeights}|${params["blend"]}`;
      if (key !== painted) {
        painted = key;
        lbs.paint(isWeights ? weightAt : null);
        dqs.paint(isWeights ? weightAt : null);
      }
    };

    return {
      change(key) {
        if (key === "twist" || key === "bend") {
          context.setParam("auto", false);
        }
      },
      update({ dt }) {
        advance(dt);
        paintArms();
        const twist = Number(params["twist"]);
        const bend = Number(params["bend"]);
        const hasHelper = params["helper"] === true;
        // 動く骨は、関節のまわりで、まず自分の軸でねじり、次に曲げる
        const turned = (share: number) =>
          new Quaternion()
            .setFromAxisAngle(HINGE, radians(bend * share))
            .multiply(
              new Quaternion().setFromAxisAngle(AXIS, radians(twist * share))
            );
        const full = turned(1);
        const still = new Matrix4();
        const half = matrixAround(turned(0.5));
        const moved = matrixAround(full);
        const lbsSection = lbs.pose(weightAt, (weight) => {
          if (!hasHelper) {
            return blendMatrix(still, moved, weight);
          }
          return weight < 0.5
            ? blendMatrix(still, half, weight * 2)
            : blendMatrix(half, moved, weight * 2 - 1);
        });
        const from = dualAround(identity);
        const to = dualAround(full);
        const dqsSection = dqs.pose(weightAt, (weight) =>
          blendDual(from, to, weight)
        );
        const tip = new Vector3(0, 2.6, 0).applyMatrix4(moved);
        for (const { bones } of [lbs, dqs]) {
          bones.setPoints([new Vector3(0, 0.1, 0), CENTER, CENTER, tip]);
        }
        const frameOf = ({ weight }: Section) => blendDual(from, to, weight);
        drawSections([
          {
            points: lbsSection.points,
            frame: frameOf(lbsSection),
            color: palette.coral,
            name: "LBS",
          },
          {
            points: dqsSection.points,
            frame: frameOf(dqsSection),
            color: palette.sky,
            name: "DQS",
          },
        ]);
        context.readout("ねじり / 曲げ", `${twist}° / ${bend}°`);
        context.readout(
          "いちばん細い断面（LBS / DQS）",
          `${percentOf(lbsSection)} / ${percentOf(dqsSection)}%`
        );
        context.caption(describe(twist, bend, hasHelper));
      },
    };
  },
};
