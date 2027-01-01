import {
  BoxGeometry,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  PointLight,
  RingGeometry,
  SphereGeometry,
  Vector3,
} from "three";
import { part, propField } from "../../flora";
import { clamp, palette, rng, standard, TAU } from "../../kit";
import { locomotion, mannequin } from "../../mannequin";
import { hudGraph } from "../../widgets";
import type { DemoModule } from "../../types";

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const inverseLerp = (a: number, b: number, value: number) =>
  (value - a) / (b - a);

/** 明るさの上限（明かりがいちばん強いとき）。 */
const FULL_LIGHT = 18;
const LAMP_HEIGHT = 2.5;
const PLAZA_RADIUS = 6.8;
const IRON = "#3d3a36";

function describe(
  distance: number,
  near: number,
  far: number,
  clamped: boolean
) {
  if (distance >= near && distance <= far) {
    return "Inverse Lerp で「距離が a と b のどこにあるか」を比率 t に直し、Lerp で明るさと色に写す。";
  }
  if (clamped) {
    return distance < near
      ? "a より近いので、比率は 1 に抑えられている。明るさは最大のまま変わらない。"
      : "b より遠いので、比率は 0 に抑えられている。明かりは消えたまま変わらない。";
  }
  return distance < near
    ? "a より近いと比率が 1 を超え、明るさも決めておいた最大値を超える。"
    : "b より遠いと比率が負になる。明るさと色も決めた範囲の外へ出て、周りが元より暗くなったり、あり得ない色で光ったりする。";
}

/** 街灯を囲むように、輪の形に並べた石畳。 */
function paving() {
  const random = rng(5);
  const ROW = 0.42;
  const rows = Math.floor(PLAZA_RADIUS / ROW);
  const stones = propField(
    [part(new BoxGeometry(0.41, 0.06, 0.39).translate(0, -0.03, 0), "#8d8880")],
    1200
  );
  stones.castShadow = false;
  const joints = new Mesh(
    new CircleGeometry(PLAZA_RADIUS + 0.1, 96).rotateX(-Math.PI / 2),
    standard("#4b4741", { roughness: 1 })
  );
  joints.position.y = -0.03;
  joints.receiveShadow = true;
  const at = new Vector3();
  for (let row = 1; row <= rows; row++) {
    const radius = row * ROW;
    const count = Math.max(4, Math.round((radius * TAU) / 0.44));
    for (let index = 0; index < count; index++) {
      const angle = ((index + (row % 2) * 0.5) / count) * TAU;
      at.set(Math.sin(angle) * radius, 0, Math.cos(angle) * radius);
      at.y = -random() * 0.012;
      stones.plant(at, 1, angle, 0.72 + random() * 0.4);
    }
  }
  stones.commit();
  return new Group().add(joints, stones);
}

/** 鉄の柱の上に、ガラスの火屋を載せた街灯。 */
function streetLamp() {
  const iron = propField(
    [
      part(
        new CylinderGeometry(0.2, 0.26, 0.16, 8).translate(0, 0.08, 0),
        IRON
      ),
      part(
        new CylinderGeometry(0.1, 0.15, 0.24, 8).translate(0, 0.28, 0),
        IRON
      ),
      part(
        new CylinderGeometry(0.045, 0.07, LAMP_HEIGHT - 0.7, 8).translate(
          0,
          (LAMP_HEIGHT + 0.1) / 2,
          0
        ),
        IRON
      ),
      part(
        new BoxGeometry(0.5, 0.035, 0.035).translate(0, LAMP_HEIGHT - 0.42, 0),
        IRON
      ),
      part(
        new CylinderGeometry(0.17, 0.08, 0.08, 6).translate(
          0,
          LAMP_HEIGHT - 0.24,
          0
        ),
        IRON
      ),
      part(
        new ConeGeometry(0.29, 0.2, 6).translate(0, LAMP_HEIGHT + 0.34, 0),
        IRON
      ),
      part(
        new SphereGeometry(0.045, 8, 6).translate(0, LAMP_HEIGHT + 0.47, 0),
        IRON
      ),
    ],
    1
  );
  // 火屋の中の光で、柱や傘の影が広場に大きく落ちないようにする
  iron.castShadow = false;
  iron.plant(new Vector3(), 1, 0);
  iron.commit();
  const glass = standard("#ffffff", { emissive: 1, roughness: 0.25 });
  const lantern = new Mesh(
    new CylinderGeometry(0.21, 0.14, 0.42, 6).translate(0, LAMP_HEIGHT, 0),
    glass
  );
  const light = new PointLight("#ffffff", 0, 13, 1.6);
  light.position.y = LAMP_HEIGHT;
  light.castShadow = true;
  light.shadow.mapSize.set(1024, 1024);
  light.shadow.bias = -0.002;
  light.shadow.radius = 3;
  return { group: new Group().add(iron, lantern, light), glass, light };
}

/** 石畳に引く輪。線の太さは、半径によらず同じにする。 */
function groundRing(color: string) {
  const ring = new Mesh(
    new RingGeometry(0.5, 1),
    standard(color, { emissive: 0.9 })
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.012;
  const setRadius = (radius: number) => {
    ring.geometry.dispose();
    ring.geometry = new RingGeometry(radius - 0.018, radius + 0.018, 128);
  };
  return Object.assign(ring, { setRadius });
}

export const demo: DemoModule = {
  alt: "夜の広場で、人が街灯に近づくほど明かりが強く、白っぽい暖色になるデモ。距離を Inverse Lerp で 0〜1 の比率に変換し、その比率を Lerp で明るさと色に写す。石畳の 2 つの輪が、近い距離 a と遠い距離 b を示す。",
  camera: { position: [0.6, 6.8, 10.2], target: [0.6, 0.9, 0.1] },
  bloom: { strength: 0.55, radius: 0.55, threshold: 0.85 },
  studio: false,
  controls: [
    {
      type: "range",
      key: "near",
      label: "近い距離 a（明るさ最大）",
      min: 0.5,
      max: 3,
      step: 0.1,
      value: 1.5,
      format: (value) => `${value.toFixed(1)} m`,
    },
    {
      type: "range",
      key: "far",
      label: "遠い距離 b（消灯）",
      min: 3.5,
      max: 6,
      step: 0.1,
      value: 4.5,
      format: (value) => `${value.toFixed(1)} m`,
    },
    {
      type: "toggle",
      key: "clamp",
      label: "比率を 0〜1 にクランプ",
      value: true,
    },
    {
      type: "toggle",
      key: "walk",
      label: "自動で歩く",
      value: true,
    },
  ],
  legend: [
    { color: palette.amber, label: "近い距離 a" },
    { color: palette.sky, label: "遠い距離 b" },
  ],
  hint: "人物をドラッグすると、街灯との距離を変えられます。",
  setup(context) {
    const { scene, params } = context;
    const lamp = streetLamp();
    const nearRing = groundRing(palette.amber);
    const farRing = groundRing(palette.sky);
    const nearLabel = context.label("a", { color: palette.amber });
    const farLabel = context.label("b", { color: palette.sky });
    // 街灯の効き目が分かるように、ほかは弱い月明かりだけにする
    const moon = new DirectionalLight("#9db4e6", 0.42);
    moon.position.set(-5, 8, 3);
    scene.add(
      new HemisphereLight("#8295bd", "#2a2622", 0.5),
      moon,
      paving(),
      lamp.group,
      nearRing,
      farRing,
      nearLabel,
      farLabel
    );

    const man = mannequin({ accent: palette.lime });
    const walk = locomotion(man);
    const player = man.root;
    const hit = new Mesh(
      new CylinderGeometry(0.5, 0.5, 1.9, 8).translate(0, 0.95, 0),
      standard("#000")
    );
    hit.material.visible = false;
    player.add(hit);
    scene.add(player);
    const playerLabel = context.label("", { color: palette.lime });
    playerLabel.position.set(0, 2, 0);
    player.add(playerLabel);
    context.draggable(player, {
      clamp: (position) => {
        position.y = 0;
        const length = Math.hypot(position.x, position.z);
        if (length > PLAZA_RADIUS - 0.4) {
          position.multiplyScalar((PLAZA_RADIUS - 0.4) / length);
        }
        if (length < 0.5) {
          position.setLength(0.5);
        }
      },
      onDrag: () => context.setParam("walk", false),
    });

    const graph = hudGraph(context, {
      title: "距離 d に対する比率 t",
      min: -0.4,
      max: 1.4,
      xMax: 7,
      xLabel: "距離 m",
    });
    const dim = new Color("#ff6a2b");
    const bright = new Color("#ffdcae");
    const color = new Color();
    const before = new Vector3();
    const step = new Vector3();
    // 街灯に近づき始める所から歩く。angle は街灯のまわりの向き、phase は遠近のくり返し
    let angle = 0.35;
    let phase = 1.05;
    let lastKey = "";
    let speed = 0;

    /** 街灯に近づいたり離れたりしながら、まわりを歩く。 */
    const stroll = (dt: number) => {
      phase += dt * 0.42;
      angle += dt * 0.24;
      const radius = 3.1 + Math.cos(phase) * 2.2;
      player.position.set(
        Math.sin(angle) * radius,
        0,
        Math.cos(angle) * radius
      );
    };
    stroll(0);
    before.copy(player.position);

    return {
      update({ dt }) {
        const near = Number(params["near"]);
        const far = Number(params["far"]);
        const clamped = params["clamp"] === true;
        nearLabel.position.set(-near, 0.15, 0);
        // a と b が近いときも札が重ならないよう、向きをずらす
        farLabel.position.set(-far * 0.87, 0.15, -far * 0.5);
        const ratioAt = (distance: number) => {
          const t = 1 - inverseLerp(near, far, distance);
          return clamped ? clamp(t) : t;
        };
        const key = `${near}:${far}:${clamped}`;
        if (key !== lastKey) {
          lastKey = key;
          nearRing.setRadius(near);
          farRing.setRadius(far);
          graph.setSeries([
            {
              fn: ratioAt,
              color: palette.amber,
              label: "t = 1 − invLerp(a, b, d)",
            },
          ]);
        }

        if (params["walk"] === true) {
          stroll(dt);
        }
        step.subVectors(player.position, before);
        before.copy(player.position);
        const moved = step.length();
        if (dt > 0) {
          speed += (moved / dt - speed) * (1 - Math.exp(-dt * 12));
          walk(moved, speed, dt);
        }
        if (moved > 1e-4) {
          player.rotation.y = Math.atan2(step.x, step.z);
        }

        const distance = Math.hypot(player.position.x, player.position.z);
        const t = ratioAt(distance);
        const intensity = lerp(0, FULL_LIGHT, t);
        color.lerpColors(dim, bright, t);
        lamp.light.color.copy(color);
        lamp.light.intensity = intensity;
        lamp.glass.color.copy(color).multiplyScalar(0.4);
        lamp.glass.emissive.copy(color);
        lamp.glass.emissiveIntensity = Math.max(0, lerp(0.04, 2.2, t));
        playerLabel.setText(`${distance.toFixed(1)} m`);
        graph.setMarker(distance);

        context.readout("距離 d", `${distance.toFixed(2)} m`);
        context.readout("比率 t", t.toFixed(2));
        context.readout(
          `明るさ = lerp(0, ${FULL_LIGHT}, t)`,
          intensity.toFixed(1)
        );
        context.caption(describe(distance, near, far, clamped));
      },
    };
  },
};
