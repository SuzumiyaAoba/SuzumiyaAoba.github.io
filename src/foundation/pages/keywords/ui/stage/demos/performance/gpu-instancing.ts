import {
  CircleGeometry,
  Group,
  Mesh,
  MeshStandardMaterial,
  Vector3,
} from "three";
import { plantField } from "../../flora";
import { mix, palette, rng, standard } from "../../kit";
import type { DemoModule } from "../../types";
import { historyGraph } from "../../widgets";

const MAX = 12_000;
/** 木の色の段階。1 本ずつ描くときは、色ごとに材質を分ける。 */
const TONES = Array.from({ length: 8 }, (_, i) => mix(0.7, 1.45, i / 7));
/** ひまわりの種の並び方で、中心から外へ均等に植える。 */
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const SPACING = 0.23;
/** 60 fps のとき、1 フレームに使える時間（ミリ秒）。 */
const FRAME_BUDGET = 1000 / 60;
const GRAPH_MAX = 30;

export const demo: DemoModule = {
  alt: "同じ形の物体をたくさん描くときに、1 回の描画命令でまとめて描く GPU インスタンシングのデモ。数千本の木が生えた森を、1 本ずつ別の物体として描く方法と、木の形を 1 つだけ渡して、木ごとの位置・向き・大きさ・色を配列で渡す方法とで描き比べる。描画命令の回数と、命令を出すために CPU が使う時間を表示する。",
  camera: { position: [0, 10, 15], target: [0, 0, 0], fov: 42, autoRotate: 6 },
  studio: { floor: false, shadows: false },
  controls: [
    {
      type: "select",
      key: "method",
      label: "描き方",
      value: "instanced",
      options: [
        { value: "instanced", label: "インスタンシング" },
        { value: "separate", label: "1 本ずつ別の物体" },
      ],
    },
    {
      type: "range",
      key: "count",
      label: "木の数",
      min: 500,
      max: MAX,
      step: 500,
      value: 4000,
      format: (value) => `${value.toLocaleString()} 本`,
    },
  ],
  setup(context) {
    const { scene, params, renderer, camera } = context;
    const ground = new Mesh(
      new CircleGeometry(140, 64),
      standard("#2a3024", { roughness: 1 })
    );
    ground.rotation.x = -Math.PI / 2;
    scene.add(ground);

    const random = rng(4);
    // 形は 1 つ。木ごとの行列と色は、配列にして一度だけ GPU へ送る
    const instanced = plantField("conifer", MAX);
    const materials = TONES.map((tone) => {
      const material = context.track(
        new MeshStandardMaterial({ vertexColors: true, roughness: 0.9 })
      );
      material.color.setScalar(tone);
      return material;
    });
    const up = new Vector3(0, 1, 0);
    const meshes: Mesh[] = [];
    let calls = 0;
    const countCall = () => {
      calls++;
    };
    for (let i = 0; i < MAX; i++) {
      const radius = SPACING * Math.sqrt(i + 0.5);
      const angle = i * GOLDEN_ANGLE;
      const at = new Vector3(
        Math.cos(angle) * radius + (random() - 0.5) * 0.14,
        0,
        Math.sin(angle) * radius + (random() - 0.5) * 0.14
      );
      const height = 0.6 + random() * 0.5;
      const turn = random() * Math.PI * 2;
      const tone = Math.floor(random() * TONES.length);
      instanced.plant(at, height, turn, TONES[tone] ?? 1);
      const mesh = new Mesh(instanced.geometry, materials[tone]);
      mesh.position.copy(at);
      mesh.quaternion.setFromAxisAngle(up, turn);
      mesh.scale.setScalar(height);
      mesh.updateMatrix();
      mesh.matrixAutoUpdate = false;
      // インスタンシングと同じく、画面の外の木も描く
      mesh.frustumCulled = false;
      mesh.onAfterRender = countCall;
      meshes.push(mesh);
    }
    instanced.commit();
    instanced.onAfterRender = countCall;
    const separate = new Group();
    scene.add(instanced, separate);

    const graph = historyGraph(context, {
      title: "CPU が命令を出す時間（ミリ秒）",
      min: 0,
      max: GRAPH_MAX,
      seconds: 6,
      series: [
        { color: palette.amber, label: "実際" },
        { color: palette.muted, label: "60 fps の 1 フレーム", dashed: true },
      ],
    });
    let settings = "";
    /** 切り替えた直後の、準備の時間を含むフレームは測らない。 */
    let settling = 0;
    let cost = 0;
    let smoothed = 0;
    let fps = 60;
    // 命令を出すまでの CPU の時間を測る（GPU が描き終わるのは待たない）
    context.setRender(() => {
      calls = 0;
      const start = performance.now();
      renderer.render(scene, camera);
      cost = performance.now() - start;
    });
    const record = (dt: number) => {
      if (settling > 0) {
        settling--;
        smoothed = cost;
        return;
      }
      smoothed += (cost - smoothed) * 0.1;
      fps += (1 / Math.max(dt, 1e-3) - fps) * 0.05;
      graph.push([smoothed, FRAME_BUDGET], dt);
    };

    return {
      update({ dt }) {
        const count = Number(params["count"]);
        const isInstanced = params["method"] !== "separate";
        const next = `${count}|${isInstanced}`;
        if (next !== settings) {
          settings = next;
          instanced.count = count;
          instanced.visible = isInstanced;
          separate.clear();
          if (!isInstanced) {
            separate.add(...meshes.slice(0, count));
          }
          settling = 3;
          graph.clear();
        }
        if (dt > 0) {
          record(dt);
        }
        const triangles =
          (instanced.geometry.getAttribute("position").count / 3) * count;
        context.readout("木を描く命令", `${calls.toLocaleString()} 回`);
        context.readout("木の三角形", triangles.toLocaleString());
        context.readout("CPU が命令を出す時間", `${smoothed.toFixed(2)} ms`);
        context.readout("フレームレート", `${fps.toFixed(0)} fps`);
        context.caption(
          isInstanced
            ? "木の形を 1 つと、木ごとの位置・向き・大きさ・色の配列を渡しておき、1 回の命令で描く。木を増やしても、CPU の時間はほとんど増えない。"
            : "木の数だけ命令を出す。命令のたびに CPU が状態を設定して確かめるので、三角形の数は同じでも、CPU の時間が木の数に比例して増える。"
        );
      },
      dispose() {
        instanced.dispose();
      },
    };
  },
};
