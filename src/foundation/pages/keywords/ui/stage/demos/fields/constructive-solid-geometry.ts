import {
  BoxGeometry,
  Color,
  EdgesGeometry,
  Euler,
  InstancedMesh,
  LineBasicMaterial,
  LineSegments,
  Matrix4,
  Quaternion,
  SphereGeometry,
  Vector3,
  Vector4,
  WireframeGeometry,
} from "three";
import { palette, rng, standard, TAU } from "../../kit";
import { glslSdf, raymarchWorld } from "../../raymarch";
import type { DemoModule } from "../../types";
import { handle } from "../../widgets";

/** 穴の置き場所の数と、同時に開けておく上限。差は、ふさがる途中の穴に使う。 */
const HOLES = 24;
const MAX_OPEN = 20;
const WALL_CENTER = { x: 0, y: 1.2, z: 0 };
const WALL_HALF = { x: 2.3, y: 1.2, z: 0.22 };
const FRONT = WALL_CENTER.z + WALL_HALF.z;

/** 箱と球の中心の高さと、球の動く範囲。 */
const BASE_Y = 1.1;
const START = new Vector3(0.55, 0.25, 0.3);

const DEBRIS_PER_HOLE = 9;
const DEBRIS = DEBRIS_PER_HOLE * 12;
const DEBRIS_LIFE = 2.6;

const modes = {
  union: 0,
  subtract: 1,
  intersect: 2,
  tree: 3,
  wall: 4,
} as const;

type Mode = keyof typeof modes;

const isMode = (value: unknown): value is Mode =>
  typeof value === "string" && Object.hasOwn(modes, value);

const formulas: Record<Mode, string> = {
  union: "min(dA, dB)",
  subtract: "max(dA, −dB)",
  intersect: "max(dA, dB)",
  tree: "max(max(箱, 球), −min(円柱×3))",
  wall: "max(壁, −min(穴₁, 穴₂, …))",
};

const captions: Record<Mode, string> = {
  union:
    "和は、2 つの距離の小さいほうを取る。どちらかの内側なら、結果も内側になる。",
  subtract:
    "差は、B の距離の符号を反転して大きいほうを取る。削ってできた面は B の形（赤）になる。",
  intersect:
    "交差は、2 つの距離の大きいほうを取る。両方の内側にある部分が残る。",
  tree: "箱と球の交差から 3 本の円柱を引いた部品。min と max を入れ子にして 1 つの式で表している。",
  wall: "壁から、穴の数だけ球を引く。メッシュを作り直さないので、球を足すとすぐに穴が開く。",
};

type Piece = {
  position: Vector3;
  velocity: Vector3;
  spin: Vector3;
  turn: Euler;
  age: number;
  size: number;
};

export const demo: DemoModule = {
  alt: "距離場の最小値・最大値で形を組み合わせる CSG のデモ。箱（A）と球（B）の和・差・交差を切り替えられ、削られた面は削った側の色で塗られる。「壊せる壁」では、クリックした場所の壁から球を差し引いて穴を開ける。",
  camera: { position: [2.9, 2.5, 4.9], target: [0.05, 1.12, 0] },
  studio: { floor: false },
  bloom: { strength: 0.6, radius: 0.4, threshold: 0.85 },
  controls: [
    {
      type: "select",
      key: "mode",
      label: "組み合わせ方",
      value: "subtract",
      options: [
        { value: "union", label: "和 A ∪ B" },
        { value: "subtract", label: "差 A − B" },
        { value: "intersect", label: "交差 A ∩ B" },
        { value: "tree", label: "CSG 木（部品）" },
        { value: "wall", label: "壊せる壁" },
      ],
    },
    { type: "toggle", key: "move", label: "B を動かす", value: true },
    {
      type: "toggle",
      key: "ghost",
      label: "元の形（A と B）を線で表示",
      value: true,
    },
    { type: "toggle", key: "auto", label: "壁に自動で穴を開ける", value: true },
    { type: "button", key: "reset", label: "壁を元に戻す" },
  ],
  legend: [
    {
      color: palette.sky,
      label: "A（箱）の面",
      when: [{ key: "mode", is: ["union", "subtract", "intersect", "tree"] }],
    },
    {
      color: palette.coral,
      label: "B（球）の面",
      when: [{ key: "mode", is: ["union", "subtract", "intersect", "tree"] }],
    },
    {
      color: palette.lime,
      label: "円柱の面",
      when: [{ key: "mode", is: ["tree"] }],
    },
  ],
  hint: "球の中心の赤い点をドラッグすると B を動かせます。「壊せる壁」では、壁をクリックした位置に穴が開きます。",
  setup(context) {
    const { scene, params } = context;
    const random = rng(11);
    const holes = Array.from(
      { length: HOLES },
      () => new Vector4(0, -99, 0, 0)
    );
    const holeAges = Array.from({ length: HOLES }, () => 99);
    /** 開いている穴を、開けた順に並べたもの。 */
    let open: number[] = [];
    const closing = new Set<number>();
    const center = START.clone();
    const uniforms = {
      uMode: { value: 1 },
      uB: { value: center },
      uSpin: { value: 0 },
    };
    raymarchWorld(context, {
      uniforms,
      rawUniforms: {
        uHoles: { value: holes },
        uHoleAges: { value: holeAges },
      },
      emission: true,
      stepScale: 0.9,
      functions: /* glsl */ `
        ${glslSdf}
        uniform vec4 uHoles[${HOLES}];
        uniform float uHoleAges[${HOLES}];
        // id: 0 = A, 1 = B, 2 = 円柱, 3 = 壁, 4 = 穴
        float scene(vec3 p, out float id) {
          if (uMode > 3.5) {
            vec3 q = p - vec3(${WALL_CENTER.x.toFixed(1)}, ${WALL_CENTER.y.toFixed(1)}, ${WALL_CENTER.z.toFixed(1)});
            float wall = sdBox(q, vec3(${WALL_HALF.x}, ${WALL_HALF.y}, ${WALL_HALF.z}));
            // 壁から離れた場所では、穴を調べても結果は変わらない
            if (wall > 0.6) { id = 3.0; return wall; }
            float cut = 1e5;
            for (int i = 0; i < ${HOLES}; i++) {
              cut = min(cut, sdSphere(p - uHoles[i].xyz, uHoles[i].w));
            }
            id = wall > -cut ? 3.0 : 4.0;
            return max(wall, -cut);
          }
          vec3 c = p - vec3(0.0, ${BASE_Y.toFixed(1)}, 0.0);
          c.xz = rot2(uSpin) * c.xz;
          float a = sdRoundBox(c, vec3(0.8), 0.05);
          float b = sdSphere(c - uB, 1.0);
          if (uMode < 0.5) {
            id = a < b ? 0.0 : 1.0;
            return min(a, b);
          }
          if (uMode < 1.5) {
            id = a > -b ? 0.0 : 1.0;
            return max(a, -b);
          }
          if (uMode < 2.5) {
            id = a > b ? 0.0 : 1.0;
            return max(a, b);
          }
          float ball = sdSphere(c, 1.08);
          float body = max(a, ball);
          id = a > ball ? 0.0 : 1.0;
          float cx = sdCappedCylinder(c.yxz, 1.2, 0.45);
          float cy = sdCappedCylinder(c, 1.2, 0.45);
          float cz = sdCappedCylinder(c.xzy, 1.2, 0.45);
          float cylinders = min(cx, min(cy, cz));
          if (-cylinders > body) id = 2.0;
          return max(body, -cylinders);
        }
        float map(vec3 p) { float id; return scene(p, id); }
        vec4 surface(vec3 p, vec3 n) {
          float id;
          scene(p, id);
          if (id < 0.5) return vec4(0.42, 0.66, 0.95, 0.35);
          if (id < 1.5) return vec4(0.96, 0.46, 0.42, 0.4);
          if (id < 2.5) return vec4(0.66, 0.88, 0.32, 0.4);
          if (id < 3.5) {
            vec2 brick = p.xy * vec2(2.4, 4.8);
            brick.x += mod(floor(brick.y), 2.0) * 0.5;
            vec2 f = fract(brick);
            float mortar = step(0.05, f.x) * step(0.08, f.y);
            float tone = fract(sin(dot(floor(brick), vec2(12.9898, 78.233))) * 43758.5);
            vec3 face = mix(vec3(0.55, 0.33, 0.26), vec3(0.72, 0.45, 0.34), tone);
            return vec4(mix(vec3(0.3, 0.29, 0.28), face, abs(n.z) > 0.9 ? mortar : 1.0), 0.85);
          }
          return vec4(0.66, 0.56, 0.5, 0.95);
        }
        vec3 emission(vec3 p, vec3 n) {
          if (uMode < 3.5) return vec3(0.0);
          float id;
          scene(p, id);
          if (id < 3.5) return vec3(0.0);
          vec3 glow = vec3(0.0);
          for (int i = 0; i < ${HOLES}; i++) {
            float near = 1.0 - smoothstep(0.0, 0.05, abs(sdSphere(p - uHoles[i].xyz, uHoles[i].w)));
            glow += vec3(1.0, 0.45, 0.12) * near * exp(-uHoleAges[i] * 2.4) * 0.8;
          }
          return glow;
        }
      `,
    });

    const ghostMaterial = new LineBasicMaterial({
      color: palette.base,
      transparent: true,
      opacity: 0.2,
      depthTest: false,
    });
    const boxGhost = new LineSegments(
      new EdgesGeometry(new BoxGeometry(1.6, 1.6, 1.6)),
      ghostMaterial
    );
    const sphereGhost = new LineSegments(
      new WireframeGeometry(new SphereGeometry(1, 14, 8)),
      ghostMaterial
    );
    boxGhost.renderOrder = 5;
    sphereGhost.renderOrder = 5;
    boxGhost.position.y = BASE_Y;
    const labelA = context.label("A", { color: palette.sky, size: "md" });
    const labelB = context.label("B", { color: palette.coral, size: "md" });
    labelA.position.set(-0.95, 2.1, 0.8);
    const grip = handle(palette.coral, 0.07);
    grip.material.depthTest = false;
    grip.castShadow = false;
    grip.renderOrder = 6;
    scene.add(boxGhost, sphereGhost, labelA, labelB, grip);
    context.draggable(grip, {
      normal: [0, 0, 1],
      clamp: (position) =>
        position.set(
          Math.max(-1.7, Math.min(1.7, position.x)),
          Math.max(BASE_Y - 0.6, Math.min(BASE_Y + 1.4, position.y)),
          START.z
        ),
      onDrag: (position) => {
        center.set(position.x, position.y - BASE_Y, position.z);
        context.setParam("move", false);
      },
    });

    // 飛び散る破片
    const pieces: Piece[] = Array.from({ length: DEBRIS }, () => ({
      position: new Vector3(),
      velocity: new Vector3(),
      spin: new Vector3(),
      turn: new Euler(),
      age: DEBRIS_LIFE,
      size: 1,
    }));
    const debris = new InstancedMesh(
      new BoxGeometry(0.11, 0.08, 0.08),
      standard("#ffffff", { roughness: 0.9 }),
      DEBRIS
    );
    debris.castShadow = true;
    debris.frustumCulled = false;
    const tone = new Color();
    for (let index = 0; index < DEBRIS; index++) {
      debris.setColorAt(
        index,
        tone.setRGB(0.5 + random() * 0.18, 0.3, 0.22, "srgb")
      );
    }
    scene.add(debris);
    let nextPiece = 0;

    const scatter = (x: number, y: number, radius: number) => {
      for (let index = 0; index < DEBRIS_PER_HOLE; index++) {
        const piece = pieces[nextPiece];
        nextPiece = (nextPiece + 1) % DEBRIS;
        if (!piece) {
          continue;
        }
        const angle = random() * TAU;
        const reach = Math.sqrt(random()) * radius;
        const dx = Math.cos(angle) * reach;
        const dy = Math.sin(angle) * reach;
        piece.position.set(x + dx, y + dy, FRONT + 0.05);
        piece.velocity.set(dx * 3, dy * 3 + 1, 1.2 + random() * 1.6);
        piece.spin.set(random() * 10 - 5, random() * 10 - 5, random() * 10 - 5);
        piece.age = 0;
        piece.size = 0.6 + random() * 1.1;
      }
    };

    const stepDebris = (dt: number) => {
      for (const piece of pieces) {
        if (piece.age >= DEBRIS_LIFE) {
          continue;
        }
        piece.age += dt;
        piece.velocity.y -= 9.8 * dt;
        piece.position.addScaledVector(piece.velocity, dt);
        piece.turn.x += piece.spin.x * dt;
        piece.turn.y += piece.spin.y * dt;
        piece.turn.z += piece.spin.z * dt;
        const rest = 0.04 * piece.size;
        if (piece.position.y < rest) {
          piece.position.y = rest;
          piece.velocity.set(
            piece.velocity.x * 0.5,
            Math.abs(piece.velocity.y) * 0.28,
            piece.velocity.z * 0.5
          );
          piece.spin.multiplyScalar(0.4);
        }
      }
    };

    const matrix = new Matrix4();
    const rotation = new Quaternion();
    const scale = new Vector3();
    const drawDebris = () => {
      for (const [index, piece] of pieces.entries()) {
        const left = Math.max(0, DEBRIS_LIFE - piece.age);
        scale.setScalar(piece.size * Math.min(1, left * 2.5));
        matrix.compose(
          piece.position,
          rotation.setFromEuler(piece.turn),
          scale
        );
        debris.setMatrixAt(index, matrix);
      }
      debris.instanceMatrix.needsUpdate = true;
    };

    const addHole = (x: number, y: number, radius: number) => {
      const index = holes.findIndex((hole) => hole.w === 0);
      const hole = holes[index];
      if (!hole) {
        return;
      }
      hole.set(x, y, FRONT, radius);
      holeAges[index] = 0;
      open.push(index);
      scatter(x, y, radius);
      if (open.length > MAX_OPEN) {
        const [oldest] = open;
        open = open.slice(1);
        if (oldest !== undefined) {
          closing.add(oldest);
        }
      }
    };
    const stepHoles = (dt: number) => {
      for (let index = 0; index < HOLES; index++) {
        holeAges[index] = (holeAges[index] ?? 99) + dt;
      }
      for (const index of closing) {
        const hole = holes[index];
        if (hole) {
          hole.w = Math.max(0, hole.w - dt * 0.5);
        }
        if (!hole || hole.w === 0) {
          closing.delete(index);
        }
      }
    };
    const resetWall = () => {
      for (const hole of holes) {
        hole.set(0, -99, 0, 0);
      }
      open = [];
      closing.clear();
    };
    context.onPick(
      (point) => {
        if (params["mode"] !== "wall") {
          return;
        }
        const inside =
          Math.abs(point.x - WALL_CENTER.x) < WALL_HALF.x &&
          Math.abs(point.y - WALL_CENTER.y) < WALL_HALF.y;
        if (inside) {
          addHole(point.x, point.y, 0.28 + random() * 0.18);
        }
      },
      { normal: [0, 0, 1], origin: [0, 0, FRONT] }
    );

    let clock = 0;
    let autoTimer = 0;

    const stepAuto = (dt: number) => {
      autoTimer += dt;
      if (autoTimer > 1.5) {
        autoTimer = 0;
        addHole(
          (random() - 0.5) * 3.8,
          0.45 + random() * 1.6,
          0.2 + random() * 0.26
        );
      }
    };

    return {
      action(key) {
        if (key === "reset") {
          resetWall();
        }
      },
      change(key, value) {
        if (key === "mode" && value === "wall" && open.length === 0) {
          addHole(-0.75, 1.5, 0.42);
          autoTimer = 0;
        }
      },
      update({ dt }) {
        const mode: Mode = isMode(params["mode"]) ? params["mode"] : "subtract";
        const isPair = mode !== "tree" && mode !== "wall";
        uniforms.uMode.value = modes[mode];
        if (params["move"] === true) {
          clock += dt;
          center.set(
            START.x + Math.sin(clock * 0.8) * 0.45,
            START.y + Math.sin(clock * 0.5) * 0.2,
            START.z
          );
        }
        uniforms.uSpin.value = mode === "tree" ? clock * 0.3 : 0;
        if (mode === "wall") {
          stepHoles(dt);
          if (params["auto"] === true) {
            stepAuto(dt);
          }
        }
        stepDebris(dt);
        drawDebris();
        debris.visible = mode === "wall";
        const ghost = params["ghost"] === true && isPair;
        for (const item of [boxGhost, sphereGhost, labelA, labelB]) {
          item.visible = ghost;
        }
        grip.visible = isPair;
        // 使わないあいだは、つかめない場所へどけておく
        grip.position.set(center.x, isPair ? BASE_Y + center.y : -50, center.z);
        sphereGhost.position.set(center.x, BASE_Y + center.y, center.z);
        labelB.position.set(center.x + 0.5, BASE_Y + center.y + 0.98, center.z);
        context.readout("距離の式", formulas[mode]);
        context.readout(
          "開いている穴",
          mode === "wall" ? `${open.length} 個（最大 ${MAX_OPEN}）` : ""
        );
        context.caption(captions[mode]);
      },
    };
  },
};
