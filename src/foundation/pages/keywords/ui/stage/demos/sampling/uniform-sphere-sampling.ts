import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  LineSegments,
  Mesh,
  MeshStandardMaterial,
  Points,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
} from "three";
import {
  TAU,
  boxEdges,
  clamp,
  palette,
  pointCloud,
  rng,
  segments,
} from "../../kit";
import type { DemoContext, DemoModule } from "../../types";
import { HUD_FONT, hudCanvas, reserveRight } from "../../widgets";

const RADIUS = 1.8;
/** 左右の球の、中央からの距離。 */
const SIDE = 2.2;
const MAX = 4000;
const BANDS = 12;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
/** 点が出そろうまでの秒数。 */
const FILL_SECONDS = 1.6;
const BURST_SECONDS = 2.4;
/** 混み具合を測るときの点の数と、測る範囲の角度。 */
const MEASURED = 300_000;
const REACH = (12 * Math.PI) / 180;
const COLUMNS = 72;
const ROWS = 36;

type Method = "latlong" | "cube" | "height" | "reject" | "normal" | "fibonacci";
const NAMES: Record<Method, string> = {
  latlong: "緯度と経度を一様に",
  cube: "立方体の点を正規化",
  height: "高さと経度を一様に",
  reject: "棄却法",
  normal: "正規乱数 3 つを正規化",
  fibonacci: "フィボナッチ格子",
};

/** 高さ y と経度 phi の方向。 */
const atHeight = (y: number, phi: number, out: Vector3) => {
  const ring = Math.sqrt(Math.max(0, 1 - y * y));
  return out.set(ring * Math.cos(phi), y, ring * Math.sin(phi));
};

/** 1 辺 2 の立方体の中の点。 */
const inCube = (random: () => number, out: Vector3) =>
  out.set(random() * 2 - 1, random() * 2 - 1, random() * 2 - 1);

const normalPair = (random: () => number) => {
  const radius = Math.sqrt(-2 * Math.log(1 - random()));
  const angle = TAU * random();
  return [radius * Math.cos(angle), radius * Math.sin(angle)] as const;
};

/** count 個のうち index 番目の方向（単位ベクトル。y が極の向き）。 */
function direction(
  method: Method,
  index: number,
  count: number,
  random: () => number,
  out: Vector3
): Vector3 {
  switch (method) {
    case "latlong": {
      return atHeight(Math.cos(random() * Math.PI), random() * TAU, out);
    }
    case "cube": {
      return inCube(random, out).normalize();
    }
    case "height": {
      return atHeight(1 - 2 * random(), random() * TAU, out);
    }
    case "reject": {
      do {
        inCube(random, out);
      } while (out.lengthSq() > 1 || out.lengthSq() < 1e-6);
      return out.normalize();
    }
    case "normal": {
      const [x, y] = normalPair(random);
      const [z] = normalPair(random);
      return out.set(x, y, z).normalize();
    }
    case "fibonacci": {
      return atHeight(1 - (2 * index + 1) / count, index * GOLDEN_ANGLE, out);
    }
    // no default
  }
}

const bandOf = (y: number) =>
  Math.min(BANDS - 1, Math.floor(((y + 1) / 2) * BANDS));

/** 球面の頂点ごとに、近くにある升目の番号を並べておく。 */
function nearbyCells(vertices: readonly Vector3[]) {
  const centers = Array.from({ length: COLUMNS * ROWS }, (_, index) => {
    const theta = ((Math.floor(index / COLUMNS) + 0.5) / ROWS) * Math.PI;
    const phi = (((index % COLUMNS) + 0.5) / COLUMNS) * TAU;
    return atHeight(Math.cos(theta), phi, new Vector3());
  });
  const least = Math.cos(REACH);
  return vertices.map((vertex) =>
    centers.flatMap((center, index) =>
      center.dot(vertex) > least ? [index] : []
    )
  );
}

/** 選び方ごとに大量の点を打ち、頂点の周りの密度と帯ごとの数を、均等なら 1 になる値で返す。 */
function measure(method: Method, near: readonly (readonly number[])[]) {
  const random = rng(21);
  const cells = new Float32Array(COLUMNS * ROWS);
  const bands = new Float32Array(BANDS);
  const point = new Vector3();
  const band = BANDS / MEASURED;
  for (let index = 0; index < MEASURED; index++) {
    direction(method, index, MEASURED, random, point);
    const row = Math.floor((Math.acos(clamp(point.y, -1, 1)) / Math.PI) * ROWS);
    const turn = Math.atan2(point.z, point.x) / TAU;
    const column = Math.floor((turn < 0 ? turn + 1 : turn) * COLUMNS);
    const cell =
      Math.min(ROWS - 1, row) * COLUMNS + Math.min(COLUMNS - 1, column);
    cells[cell] = (cells[cell] ?? 0) + 1;
    const at = bandOf(point.y);
    bands[at] = (bands[at] ?? 0) + band;
  }
  /** 升目の面積が球全体に占める割合。 */
  const areaOf = (cell: number) => {
    const row = Math.floor(cell / COLUMNS);
    const top = Math.cos((row / ROWS) * Math.PI);
    const bottom = Math.cos(((row + 1) / ROWS) * Math.PI);
    return (top - bottom) / 2 / COLUMNS;
  };
  const density = near.map((list) => {
    let points = 0;
    let area = 0;
    for (const cell of list) {
      points += (cells[cell] ?? 0) / MEASURED;
      area += areaOf(cell);
    }
    return points / area;
  });
  return { bands: [...bands], density };
}

const SPARSE = new Color("#2f6fae");
const EVEN = new Color("#46423c");
const DENSE = new Color(palette.coral);
/** 混み具合（均等なら 1）の色。すいていれば青、混んでいれば赤に寄せる。 */
const heatColor = (density: number, out: Color) =>
  density < 1
    ? out.lerpColors(EVEN, SPARSE, clamp((1 - density) / 0.5))
    : out.lerpColors(EVEN, DENSE, clamp((density - 1) / 1.8));

/** 帯の境目の輪。 */
function bandRings() {
  const points: Vector3[] = [];
  for (let band = 1; band < BANDS; band++) {
    const y = (2 * band) / BANDS - 1;
    for (let step = 0; step < 72; step++) {
      for (const at of [step, step + 1]) {
        points.push(
          atHeight(y, (at / 72) * TAU, new Vector3()).multiplyScalar(
            RADIUS * 1.004
          )
        );
      }
    }
  }
  return segments(points, palette.ink, { width: 1, opacity: 0.28 });
}

const BURST_MOTION = /* glsl */ `
  uniform float age;
  attribute float speed;
  attribute float tail;
  // 空気の抵抗で、初めは速く、だんだん遅くなる
  vec3 burstPosition() {
    float t = max(0.0, age - tail * 0.09);
    return position * ${(RADIUS * 1.2).toFixed(3)} * speed * (1.0 - exp(-3.6 * t));
  }
`;
const BURST_COLOR = /* glsl */ `
  uniform float age;
  varying float vTail;
  vec4 burstColor() {
    vec3 color = mix(vec3(1.0, 0.8, 0.45), vec3(1.0, 0.3, 0.12), smoothstep(0.05, 0.7, age));
    return vec4(color, 0.42 * (1.0 - smoothstep(0.6, 1.0, age)) * (1.0 - vTail));
  }
`;

/** 中心から飛び散る破片。1 つを、光る点と、後ろへ引く尾で描く。 */
function burstLines() {
  const directions = new Float32Array(MAX * 6);
  const speeds = new Float32Array(MAX * 2);
  const tails = new Float32Array(MAX * 2);
  const random = rng(5);
  for (let index = 0; index < MAX; index++) {
    const speed = 0.72 + 0.28 * random();
    speeds.fill(speed, index * 2, index * 2 + 2);
    tails[index * 2] = 1;
  }
  const geometry = new BufferGeometry();
  const heading = new BufferAttribute(directions, 3);
  geometry.setAttribute("position", heading);
  geometry.setAttribute("speed", new BufferAttribute(speeds, 1));
  geometry.setAttribute("tail", new BufferAttribute(tails, 1));
  const uniforms = { age: { value: 0 } };
  const glowing = (vertexShader: string, fragmentShader: string) =>
    new ShaderMaterial({
      uniforms,
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    });
  const trails = new LineSegments(
    geometry,
    glowing(
      /* glsl */ `
        ${BURST_MOTION}
        varying float vTail;
        void main() {
          vTail = tail;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(burstPosition(), 1.0);
        }
      `,
      /* glsl */ `
        ${BURST_COLOR}
        void main() {
          gl_FragColor = burstColor();
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `
    )
  );
  const heads = new Points(
    geometry,
    glowing(
      /* glsl */ `
        ${BURST_MOTION}
        varying float vTail;
        void main() {
          vTail = 0.0;
          vec4 view = modelViewMatrix * vec4(burstPosition(), 1.0);
          gl_Position = projectionMatrix * view;
          gl_PointSize = tail > 0.5 ? 0.0 : 0.045 * projectionMatrix[1][1] * 540.0 / -view.z;
        }
      `,
      /* glsl */ `
        ${BURST_COLOR}
        void main() {
          float soft = 1.0 - smoothstep(0.1, 0.5, length(gl_PointCoord - 0.5));
          gl_FragColor = burstColor() * vec4(1.0, 1.0, 1.0, soft);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `
    )
  );
  const group = new Group();
  for (const object of [trails, heads]) {
    object.frustumCulled = false;
    group.add(object);
  }
  const set = (index: number, { x, y, z }: Vector3) => {
    directions.set([x, y, z, x, y, z], index * 6);
  };
  const commit = (count: number, age: number) => {
    heading.needsUpdate = true;
    geometry.setDrawRange(0, count * 2);
    uniforms.age.value = age;
  };
  return Object.assign(group, { set, commit });
}

/** 1 つの球。混み具合の色を塗った面に、選んだ点を打っていく。 */
function globe(context: DemoContext, x: number) {
  const geometry = new SphereGeometry(RADIUS, COLUMNS, ROWS);
  const position = geometry.getAttribute("position");
  const near = nearbyCells(
    Array.from({ length: position.count }, (_, index) =>
      new Vector3().fromBufferAttribute(position, index).normalize()
    )
  );
  const colors = new BufferAttribute(new Float32Array(position.count * 3), 3);
  geometry.setAttribute("color", colors);
  const ball = new Mesh(
    geometry,
    new MeshStandardMaterial({ vertexColors: true, roughness: 0.95 })
  );
  const dots = pointCloud(MAX, { size: 5, color: palette.ink });
  const burst = burstLines();
  const corner = RADIUS / Math.sqrt(3);
  const cube = segments(
    boxEdges(
      new Vector3(-corner, -corner, -corner),
      new Vector3(corner, corner, corner)
    ).map((point) => point.multiplyScalar(1.02)),
    palette.amber,
    { width: 1.8, dashed: true, opacity: 0.9 }
  );
  const surface = new Group();
  surface.add(ball, dots, bandRings());
  const turning = new Group();
  turning.add(surface, burst, cube);
  turning.position.x = x;
  const label = context.label("", { tone: "strong" });
  label.position.set(x, -RADIUS - 0.42, 0);
  context.scene.add(turning, label);

  const tint = new Color();
  const point = new Vector3();
  let method: Method = "height";
  let result: ReturnType<typeof measure> = { bands: [], density: [] };

  /** 選び方を変え、点を打ち直す。 */
  const choose = (next: Method, count: number) => {
    if (next !== method || result.bands.length === 0) {
      method = next;
      result = measure(method, near);
      for (const [index, density] of result.density.entries()) {
        heatColor(density, tint).toArray(colors.array, index * 3);
      }
      colors.needsUpdate = true;
    }
    label.setText(NAMES[method]);
    const random = rng(8);
    // 決まった順に並ぶ格子も、乱数と同じように全体へ少しずつ出す
    const order = Array.from({ length: count }, (_, index) => index);
    for (let index = count - 1; index > 0; index--) {
      const other = Math.floor(random() * (index + 1));
      [order[index], order[other]] = [order[other] ?? 0, order[index] ?? 0];
    }
    for (const [slot, index] of order.entries()) {
      direction(method, index, count, random, point);
      burst.set(slot, point);
      point.multiplyScalar(RADIUS * 1.008).toArray(dots.positions, slot * 3);
    }
    dots.commit();
  };
  const draw = (shown: number, age: number | null, turn: number) => {
    turning.rotation.y = turn;
    surface.visible = age === null;
    burst.visible = age !== null;
    cube.visible = method === "cube" && age === null;
    dots.geometry.setDrawRange(0, shown);
    burst.commit(shown, age ?? 0);
  };
  return { choose, draw, stats: () => result };
}

/** 帯ごとの点の数を、左右の球で背中合わせに並べた図。上が北極。 */
function bandChart(context: DemoContext) {
  const { canvas, paint } = hudCanvas(context, {
    title: "帯ごとの点の数（縦の線が均等）",
    height: 336,
  });
  const center = canvas.width / 2;
  const gap = 34;
  const unit = 66;
  const top = 38;
  const row = 23;
  const tint = new Color();
  return (left: readonly number[], right: readonly number[]) => {
    if (!paint) {
      return;
    }
    paint.clearRect(0, 0, canvas.width, canvas.height);
    paint.font = `20px ${HUD_FONT}`;
    paint.fillStyle = palette.muted;
    paint.textAlign = "center";
    paint.fillText("左の球", center - gap - unit, 20);
    paint.fillText("右の球", center + gap + unit, 20);
    paint.font = `18px ${HUD_FONT}`;
    paint.fillText("北極", center, top + 18);
    paint.fillText("赤道", center, top + (BANDS / 2) * row + 6);
    paint.fillText("南極", center, top + BANDS * row - 6);
    for (const [side, bands] of [
      [-1, left],
      [1, right],
    ] as const) {
      const base = center + side * gap;
      for (const [index, value] of bands.entries()) {
        const width = Math.min(value * unit, center - gap - 4);
        paint.fillStyle = `#${heatColor(value, tint).getHexString()}`;
        paint.fillRect(
          side < 0 ? base - width : base,
          top + (BANDS - 1 - index) * row,
          width,
          row - 4
        );
      }
      paint.strokeStyle = palette.ink;
      paint.lineWidth = 2;
      paint.setLineDash([6, 5]);
      paint.beginPath();
      paint.moveTo(base + side * unit, top - 6);
      paint.lineTo(base + side * unit, top + BANDS * row);
      paint.stroke();
      paint.setLineDash([]);
    }
  };
}

const LEFT_NOTES: Partial<Record<Method, string>> = {
  latlong: "左は、どの緯度にも同じ数の点が行き、緯線の短い極に集まる。",
  cube: "左は、中心から遠い、立方体の角の方向に多く集まる。",
};
const RIGHT_NOTES: Partial<Record<Method, string>> = {
  height: "右は、どこも同じ混み具合になる。",
  reject: "右は、球の外の点を捨てたので、角に偏らない。",
  normal: "右は、どの向きにも偏りがない。",
  fibonacci: "右は、乱数を使わないらせんの配置で、間隔もそろう。",
};

const isMethod = (value: unknown): value is Method =>
  typeof value === "string" && value in NAMES;

const range = (values: readonly number[]) =>
  `${Math.min(...values).toFixed(2)} 〜 ${Math.max(...values).toFixed(2)} 倍`;

export const demo: DemoModule = {
  alt: "球の表面に方向をランダムに選ぶ方法を、2 つの球で比べるデモ。左の球では、緯度と経度を一様に選ぶと、点が北極と南極に集まり、その付近が赤くなる。立方体の中の点を正規化すると、8 つの角の方向に集まる。右の球では、高さと経度を一様に選ぶ方法、棄却法、正規乱数、フィボナッチ格子のどれでも、面全体が同じ色になる。球を面積の等しい 12 本の帯に分け、帯ごとの点の数を図に示す。爆発の破片として飛ばすと、左だけ偏って飛び散る。",
  camera: { position: [0, 2.7, 9.6], target: [0, -0.12, 0], fov: 30 },
  studio: { floor: false },
  controls: [
    {
      type: "select",
      key: "biased",
      label: "左の球（偏る選び方）",
      value: "latlong",
      options: [
        { value: "latlong", label: NAMES.latlong },
        { value: "cube", label: NAMES.cube },
      ],
    },
    {
      type: "select",
      key: "even",
      label: "右の球（均等な選び方）",
      value: "height",
      options: [
        { value: "height", label: NAMES.height },
        { value: "reject", label: "棄却法（球の外の点を捨てる）" },
        { value: "normal", label: NAMES.normal },
        { value: "fibonacci", label: NAMES.fibonacci },
      ],
    },
    {
      type: "range",
      key: "count",
      label: "点の数",
      min: 200,
      max: MAX,
      step: 100,
      value: 1500,
    },
    {
      type: "toggle",
      key: "burst",
      label: "爆発の破片として飛ばす",
      value: false,
    },
  ],
  legend: [
    { color: palette.ink, label: "選んだ方向の点" },
    { color: palette.coral, label: "均等より混んでいる所" },
    { color: "#2f6fae", label: "均等よりすいている所" },
  ],
  setup(context) {
    const { params } = context;
    reserveRight(context, 30, 262);
    const left = globe(context, -SIDE);
    const right = globe(context, SIDE);
    const chart = bandChart(context);
    let settings = "";
    let age = 0;

    const caption = (biased: Method, even: Method) => {
      if (params["burst"] !== true) {
        return `${LEFT_NOTES[biased] ?? ""}${RIGHT_NOTES[even] ?? ""}`;
      }
      return biased === "latlong"
        ? "左の破片は、上と下に固まって飛ぶ。右は、どの方向にも同じ密度で飛び散る。"
        : "左の破片は、立方体の 8 つの角の方向に多く飛ぶ。右は、どの方向にも同じ密度で飛び散る。";
    };

    return {
      update({ dt, time }) {
        const { biased, even } = params;
        if (!(isMethod(biased) && isMethod(even))) {
          return;
        }
        const count = Number(params["count"]);
        const isBurst = params["burst"] === true;
        const now = [biased, even, count, isBurst].join("|");
        if (now !== settings) {
          settings = now;
          age = 0;
          left.choose(biased, count);
          right.choose(even, count);
          chart(left.stats().bands, right.stats().bands);
          context.readout(
            "左の混み具合（均等なら 1）",
            range(left.stats().density)
          );
          context.readout(
            "右の混み具合（均等なら 1）",
            range(right.stats().density)
          );
          context.caption(caption(biased, even));
        }
        age += dt;
        const shown = isBurst
          ? count
          : Math.min(count, Math.ceil((age / FILL_SECONDS) * count));
        const phase = isBurst ? (age % BURST_SECONDS) / BURST_SECONDS : null;
        for (const side of [left, right]) {
          side.draw(shown, phase, time * 0.14 + 0.3);
        }
      },
    };
  },
};
