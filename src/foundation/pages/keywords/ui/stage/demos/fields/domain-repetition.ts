import { glslHash } from "../../glsl";
import { palette } from "../../kit";
import { glslSdf, raymarchWorld } from "../../raymarch";
import type { DemoModule, DemoParams } from "../../types";

const modes = { colonnade: 0, city: 1, gear: 2 } as const;
type Mode = keyof typeof modes;
const isMode = (value: unknown): value is Mode =>
  typeof value === "string" && Object.hasOwn(modes, value);

const defined: Record<Mode, string> = {
  colonnade: "柱 1 本",
  city: "ビル 1 棟",
  gear: "歯 1 本とスポーク 1 本",
};

function describe(params: DemoParams, mode: Mode) {
  if (mode === "colonnade") {
    return "x を間隔ごとに折り返すと、どの点も「元の 1 本」の近くの点として扱える。柱の式は 1 本分しかない。";
  }
  if (mode === "gear") {
    return "角度を歯の数で等分して折り返すと、歯 1 本の式が円周に並ぶ。スポークも同じ方法で 5 本にしている。";
  }
  return params["neighbors"] === true
    ? "x と z の両方を折り返し、高さはセル番号の乱数で決める。隣のビルのほうが近いこともあるので、周りの 8 セルも調べる。"
    : "自分のセルのビルしか見ないので、隣の高いビルを見落とす。光線が進みすぎて、壁や影が欠ける。";
}

export const demo: DemoModule = {
  alt: "1 つの形の距離関数から、列柱・高さの違うビル街・歯車の歯を並べる空間反復のデモ。評価する座標をセルの大きさで折り返すので、並ぶ数が増えても、1 点あたりの計算量は変わらない。元になった 1 セルをオレンジで示す。",
  camera: { position: [6.4, 4.6, 9.4], target: [0, 1.5, 0] },
  studio: { floor: false },
  controls: [
    {
      type: "select",
      key: "mode",
      label: "反復のしかた",
      value: "colonnade",
      options: [
        { value: "colonnade", label: "1 方向（列柱）" },
        { value: "city", label: "2 方向（ビル街）" },
        { value: "gear", label: "極座標（歯車）" },
      ],
    },
    {
      type: "range",
      key: "spacing",
      label: "間隔（列柱・ビル街）",
      min: 1.2,
      max: 3.2,
      step: 0.05,
      value: 2,
      format: (value) => `${value.toFixed(2)} m`,
    },
    {
      type: "range",
      key: "teeth",
      label: "歯の数（歯車）",
      min: 8,
      max: 32,
      step: 1,
      value: 16,
    },
    {
      type: "toggle",
      key: "variation",
      label: "セルごとに変化を付ける",
      value: true,
      hint: "セル番号から作った乱数で、柱の太さ・ビルの高さ・歯の長さを変えます。",
    },
    {
      type: "toggle",
      key: "neighbors",
      label: "隣のセルも調べる（ビル街）",
      value: true,
    },
    {
      type: "toggle",
      key: "highlight",
      label: "元の 1 セルを強調",
      value: true,
    },
  ],
  legend: [
    {
      color: palette.amber,
      label: "元の 1 セル（セル番号 0）",
      when: [{ key: "highlight", is: [true] }],
    },
  ],
  setup(context) {
    const { params } = context;
    const uniforms = {
      uTime: { value: 0 },
      uMode: { value: 0 },
      uSpacing: { value: 2 },
      uTeeth: { value: 16 },
      uVariation: { value: 1 },
      uHighlight: { value: 1 },
      uNeighbors: { value: 1 },
    };
    raymarchWorld(context, {
      uniforms,
      stepScale: 0.7,
      steps: 160,
      functions: /* glsl */ `
        ${glslSdf}
        ${glslHash}
        const float GEAR_SCALE = 1.62;
        // 歯車 1 つ。turn は回転角、cell には歯の番号を返す
        float gear(vec3 g, float turn, out float cell) {
          g.xy = rot2(turn) * g.xy;
          // 極座標の反復：角度をセクターごとに折り返し、歯は 1 本だけ定義する
          float sector = 6.2831853 / uTeeth;
          float angle = atan(g.y, g.x);
          cell = round(angle / sector);
          float a = angle - sector * cell;
          vec2 local = length(g.xy) * vec2(cos(a), sin(a));
          float reach = 0.13 - uVariation * 0.05 * hash12(vec2(cell, 3.0));
          float tooth = sdRoundBox(vec3(local.x - 1.12 - reach, local.y, g.z), vec3(reach, 0.22 * sector * 1.2, 0.16), 0.02);
          float ring = sdCappedCylinder(g.xzy, 0.16, 1.14);
          float rim = max(ring, -sdCappedCylinder(g.xzy, 0.5, 0.88));
          // スポークは 5 本の極座標反復
          float spokeSector = 6.2831853 / 5.0;
          float sa = mod(angle + spokeSector * 0.5, spokeSector) - spokeSector * 0.5;
          vec2 sl = length(g.xy) * vec2(cos(sa), sin(sa));
          float spoke = sdRoundBox(vec3(sl.x - 0.5, sl.y, g.z), vec3(0.42, 0.07, 0.1), 0.02);
          float hub = sdCappedCylinder(g.xzy, 0.2, 0.26);
          return min(min(tooth, rim), min(spoke, hub));
        }
        // cell には、評価した点が属するセルの番号を返す
        float scene(vec3 p, out vec2 cell) {
          cell = vec2(0.0);
          float s = uSpacing;
          if (uMode < 0.5) {
            // x 方向に並ぶ列柱。z は abs で左右 2 列にする
            cell.x = round(p.x / s);
            vec3 q = vec3(p.x - s * cell.x, p.y, abs(p.z) - 1.3);
            float thick = 0.24 + uVariation * 0.1 * (hash12(vec2(cell.x, 1.0)) - 0.5);
            float shaft = sdCappedCylinder(q - vec3(0.0, 1.35, 0.0), 1.35, thick);
            shaft -= 0.02 * cos(atan(q.z, q.x) * 16.0);
            float capital = sdRoundBox(q - vec3(0.0, 2.78, 0.0), vec3(0.38, 0.08, 0.38), 0.02);
            float plinth = sdRoundBox(q - vec3(0.0, 0.08, 0.0), vec3(0.36, 0.08, 0.36), 0.02);
            // 梁は x によらない形なので、途切れずに続く
            float beam = sdBox(vec3(0.0, p.y - 3.0, abs(p.z) - 1.3), vec3(1.0, 0.14, 0.42));
            return min(min(shaft, capital), min(plinth, beam));
          }
          if (uMode < 1.5) {
            // xz の 2 方向に並ぶビル。高さはセル番号から作る乱数で決める
            vec2 home = round(p.xz / s);
            float best = 1e5;
            for (int j = -1; j <= 1; j++) {
              for (int i = -1; i <= 1; i++) {
                if (uNeighbors < 0.5 && (i != 0 || j != 0)) continue;
                vec2 c = home + vec2(float(i), float(j));
                vec2 q = p.xz - s * c;
                float h = mix(1.2, 0.3 + 3.2 * pow(hash12(c + 40.0), 2.0), uVariation);
                float building = sdRoundBox(vec3(q.x, p.y - h * 0.5, q.y), vec3(s * 0.32, h * 0.5, s * 0.32), 0.03);
                if (building < best) {
                  best = building;
                  cell = c;
                }
              }
            }
            return best;
          }
          // かみ合う 2 つの歯車。右側は逆向きに、歯半分ずらして回す
          vec3 left = (p - vec3(-2.05, 2.5, 0.0)) / GEAR_SCALE;
          vec3 right = (p - vec3(1.95, 2.5, 0.0)) / GEAR_SCALE;
          float turn = uTime * 0.35;
          float leftCell;
          float rightCell;
          float a = gear(left, turn, leftCell);
          float b = gear(right, -turn + 3.14159265 + 3.14159265 / uTeeth, rightCell);
          cell.x = a < b ? leftCell : 99.0;
          return min(a, b) * GEAR_SCALE;
        }
        float map(vec3 p) { vec2 cell; return scene(p, cell); }
        vec4 surface(vec3 p, vec3 n) {
          vec2 cell;
          scene(p, cell);
          bool origin = uHighlight > 0.5 && all(equal(cell, vec2(0.0)));
          if (origin) return vec4(0.97, 0.66, 0.26, 0.4);
          if (uMode < 0.5) return vec4(0.8, 0.78, 0.72, 0.7);
          if (uMode < 1.5) {
            float along = abs(n.x) > 0.5 ? p.z : p.x;
            float windows = step(0.45, fract(p.y * 4.0)) * step(0.35, fract(along * 3.0 / uSpacing * 2.0));
            vec3 wall = mix(vec3(0.5, 0.48, 0.45), vec3(0.76, 0.73, 0.68), hash12(cell));
            return vec4(mix(wall, vec3(0.2, 0.23, 0.28), windows * step(abs(n.y), 0.5)), 0.5);
          }
          return vec4(0.66, 0.65, 0.63, 0.35);
        }
      `,
    });

    let time = 0;
    return {
      update({ dt }) {
        time += dt;
        const mode: Mode = isMode(params["mode"])
          ? params["mode"]
          : "colonnade";
        const spacing = Number(params["spacing"]);
        const teeth = Number(params["teeth"]);
        uniforms.uMode.value = modes[mode];
        uniforms.uSpacing.value = spacing;
        uniforms.uTeeth.value = teeth;
        uniforms.uVariation.value = params["variation"] === true ? 1 : 0;
        uniforms.uHighlight.value = params["highlight"] === true ? 1 : 0;
        uniforms.uNeighbors.value = params["neighbors"] === true ? 1 : 0;
        uniforms.uTime.value = time;
        context.readout(
          "反復の単位",
          mode === "gear"
            ? `${(360 / teeth).toFixed(1)}°（${teeth} 等分）`
            : `${spacing.toFixed(2)} m`
        );
        context.readout("定義した形", defined[mode]);
        context.caption(describe(params, mode));
      },
    };
  },
};
