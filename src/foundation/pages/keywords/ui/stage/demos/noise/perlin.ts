import { Color, InstancedMesh, Matrix4, SphereGeometry, Vector3 } from "three";
import {
  arrow,
  hash2,
  palette,
  perlin2,
  standard,
  TAU,
  terrainColor,
} from "../../kit";
import { gridTerrain } from "../../surface";
import type { DemoModule } from "../../types";

const SIZE = 8;
const SEGMENTS = 150;
const MAX_LATTICE = 11;

/** kit の perlin2 と同じ規則で格子点の勾配ベクトルを返す。 */
const gradientAt = (ix: number, iy: number) => {
  const angle = (Math.floor(hash2(ix, iy) * 16) % 16) * (TAU / 16);
  return [Math.cos(angle), Math.sin(angle)] as const;
};

export const demo: DemoModule = {
  alt: "パーリンノイズで作った起伏のある島の地形。格子点には勾配ベクトルの矢印が立ち、地形を流すと新しい地形が継ぎ目なく生成され続ける。",
  camera: { position: [7.5, 6.2, 8.5], target: [0, 0, 0] },
  controls: [
    {
      type: "select",
      key: "source",
      label: "高さの元になる値",
      value: "perlin",
      options: [
        { value: "perlin", label: "パーリンノイズ" },
        { value: "white", label: "ただの乱数" },
      ],
      hint: "乱数を頂点ごとに使うと、隣同士のつながりがなくトゲだらけになります。",
    },
    {
      type: "range",
      key: "frequency",
      label: "周波数（格子の数）",
      min: 1,
      max: 8,
      step: 0.5,
      value: 3,
    },
    {
      type: "range",
      key: "amplitude",
      label: "高さの倍率",
      min: 0.2,
      max: 3,
      step: 0.1,
      value: 1.8,
    },
    { type: "toggle", key: "scroll", label: "地形を流す", value: true },
    {
      type: "toggle",
      key: "lattice",
      label: "格子点と勾配ベクトル",
      value: true,
    },
  ],
  legend: [
    {
      color: palette.amber,
      label: "格子点の勾配ベクトル",
      when: [{ key: "lattice", is: [true] }],
    },
    {
      color: palette.ink,
      label: "格子点（高さは 0）",
      when: [{ key: "lattice", is: [true] }],
    },
  ],
  setup(context) {
    const { scene, params } = context;
    const terrain = gridTerrain({ width: SIZE, segments: SEGMENTS });
    scene.add(terrain);

    const dotMatrix = new Matrix4();
    const dots = new InstancedMesh(
      new SphereGeometry(0.06, 16, 12),
      standard(palette.ink, { emissive: 0.4 }),
      MAX_LATTICE * MAX_LATTICE
    );
    dots.material.depthTest = false;
    dots.material.transparent = true;
    dots.renderOrder = 10;
    scene.add(dots);
    const arrows = Array.from({ length: MAX_LATTICE * MAX_LATTICE }, () => {
      const item = arrow(palette.amber, {
        radius: 0.02,
        headLength: 0.16,
        overlay: true,
      });
      scene.add(item);
      return item;
    });

    const origin = new Vector3();
    const direction = new Vector3();
    const waterColor = new Color("#1d5c80").lerp(new Color("#3fa7c4"), 0.25);
    let offset = 0;
    let lastKey = "";

    const noiseOf = (source: string, cell: number) => {
      if (source === "white") {
        return (x: number, z: number) => {
          const gx = Math.round((x + SIZE / 2) * (SEGMENTS / SIZE));
          const gz = Math.round((z + SIZE / 2) * (SEGMENTS / SIZE));
          return hash2(gx + 0.5, gz + 0.5) - 0.5;
        };
      }
      return (x: number, z: number) => perlin2((x + offset) / cell, z / cell);
    };
    const range = { low: 0, high: 0 };
    /** 地形を作り直し、画面に出ているノイズ値の範囲を range に残す。 */
    const rebuild = (source: string, cell: number, amplitude: number) => {
      const noise = noiseOf(source, cell);
      const scale = source === "white" ? amplitude : amplitude * 1.4;
      const water = -0.12 * amplitude;
      const top = amplitude * 0.7 * 1.4;
      range.low = Number.POSITIVE_INFINITY;
      range.high = Number.NEGATIVE_INFINITY;
      terrain.update(
        (x, z) => {
          const n = noise(x, z);
          range.low = Math.min(range.low, n);
          range.high = Math.max(range.high, n);
          return Math.max(water, n * scale);
        },
        (_x, _z, h, out, slope) => {
          if (h <= water + 1e-4) {
            out.copy(waterColor);
            return;
          }
          const steep = source === "white" ? 0 : Math.min(1, slope / 2.5);
          terrainColor(0.36 + (h / top) * 0.64, steep, out);
        }
      );
    };

    return {
      update({ dt }) {
        const source = String(params["source"]);
        const frequency = Number(params["frequency"]);
        const amplitude = Number(params["amplitude"]);
        const cell = SIZE / frequency;
        if (params["scroll"] === true) {
          offset += dt * 0.45;
        }
        const key = `${source}:${frequency}:${amplitude}:${offset.toFixed(4)}`;
        if (key !== lastKey) {
          lastKey = key;
          rebuild(source, cell, amplitude);
        }

        const showLattice = params["lattice"] === true && source === "perlin";
        let used = 0;
        used = renderGradientLattice(showLattice, cell, used, amplitude);
        for (let index = used; index < arrows.length; index++) {
          const item = arrows[index];
          if (item) {
            item.visible = false;
          }
        }
        dots.count = used;
        dots.instanceMatrix.needsUpdate = true;

        context.readout("格子の間隔", `${cell.toFixed(2)} m`);
        context.readout(
          "ノイズ値の範囲",
          `${range.low.toFixed(2)} 〜 ${range.high.toFixed(2)}`
        );
        context.readout("流した距離", `${offset.toFixed(1)} m`);
        context.caption(
          source === "perlin"
            ? "格子点の勾配（矢印）と、格子点から見た位置との内積を滑らかに補間する。格子点では 0、その間で山と谷ができる。"
            : "頂点ごとの乱数には隣とのつながりがない。自然物に使うには「連続した乱数」が必要。"
        );
      },
    };

    function renderGradientLattice(
      showLattice: boolean,
      cell: number,
      initialUsed: number,
      amplitude: number
    ) {
      let used = initialUsed;

      if (showLattice) {
        const first = Math.ceil((-SIZE / 2 + offset) / cell);
        const last = Math.floor((SIZE / 2 + offset) / cell);
        const firstZ = Math.ceil(-SIZE / 2 / cell);
        const lastZ = Math.floor(SIZE / 2 / cell);
        for (let ix = first; ix <= last; ix++) {
          for (let iz = firstZ; iz <= lastZ; iz++) {
            const item = arrows[used];
            if (!item || used >= MAX_LATTICE * MAX_LATTICE) {
              continue;
            }
            const x = ix * cell - offset;
            const z = iz * cell;
            const [gx, gz] = gradientAt(ix, iz);
            origin.set(x, Math.max(0, -0.12 * amplitude) + 0.02, z);
            direction.set(gx, 0, gz).multiplyScalar(Math.min(0.9, cell * 0.38));
            item.set(origin, direction);
            dotMatrix.makeTranslation(origin.x, origin.y, origin.z);
            dots.setMatrixAt(used, dotMatrix);
            used++;
          }
        }
      }
      return used;
    }
  },
};
