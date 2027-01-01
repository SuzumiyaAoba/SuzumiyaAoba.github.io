import { Color } from "three";
import type { Vector3 } from "three";
import { rng, smoothstep } from "./kit";
import { terrainBlock } from "./terrain-block";
import type { DemoContext } from "./types";
import { gridSurface, waterBlock } from "./water";

const ground = {
  seabed: new Color("#a99b78"),
  sand: new Color("#cdbd92"),
  grass: new Color("#6d8a49"),
  forest: new Color("#4c6a3c"),
  heath: new Color("#8a8466"),
  snow: new Color("#eef1f4"),
};

/**
 * 高さと傾きだけで決める、地面の色。height は海面からの高さ（m）、top は雪の積もり始める高さ。
 * 戻り値は、地層の岩肌を見せる割合（0〜1）。
 */
export function paintGround(
  height: number,
  slope: number,
  top: number,
  out: Color
) {
  const snowy = smoothstep(top * 0.88, top * 1.04, height);
  out
    .copy(ground.seabed)
    .lerp(ground.sand, smoothstep(-0.12, 0.01, height))
    .lerp(ground.grass, smoothstep(0.03, 0.07, height))
    .lerp(ground.forest, smoothstep(top * 0.2, top * 0.5, height))
    .lerp(ground.heath, smoothstep(top * 0.6, top * 0.82, height))
    .lerp(ground.snow, snowy);
  const steep = smoothstep(1.05, 1.7, slope);
  return steep * smoothstep(0.04, 0.12, height) * (1 - 0.6 * snowy);
}

/**
 * 海や川のある地形を、四角く切り取って見せる。点は奥の行から、左の列から並べる。
 * 高さは水面を 0 とした m で渡す。
 */
export function landAndWater(
  context: DemoContext,
  options: {
    columns: number;
    rows: number;
    width: number;
    length: number;
    /** 水の深さ（m）。水底は、これより浅い所に置く。 */
    depth: number;
    /** 波打ちぎわの泡の濃さ（0〜1）。 */
    surf?: number;
  }
) {
  const { columns, rows, width, length, depth } = options;
  const surf = options.surf ?? 0.62;
  const count = columns * rows;
  const block = terrainBlock({
    columns,
    rows,
    width,
    length,
    bottom: -depth - 0.2,
  });
  context.scene.add(block);
  const surface = gridSurface(context, { width, length, columns, rows });
  const water = waterBlock(context, {
    shape: surface.shape,
    // 地形の切り口と重ならないよう、水はわずかに内側で切る
    width: width - 0.02,
    length: length - 0.02,
    depth,
    level: 0,
    segments: 96,
    look: {
      absorption: [3.4, 1.15, 0.72],
      scatter: "#16607c",
      turbidity: 1.5,
      ripple: 0.55,
      crest: 4,
      grain: 2.4,
    },
  });
  const speckle = rng(17);
  /** 点ごとの明るさのむら。同じ色の広い面がのっぺりしないようにする。 */
  const tones = Float32Array.from(
    { length: count },
    () => 0.94 + speckle() * 0.12
  );

  /** 高さ（m）を渡して、地形と波打ちぎわを描き直す。paint は terrainBlock と同じ。 */
  const show = (
    heights: ArrayLike<number>,
    paint: (index: number, slope: number, out: Color) => number
  ) => {
    block.update(heights, (index, slope, out) => {
      const bare = paint(index, slope, out);
      out.multiplyScalar(tones[index] ?? 1);
      return bare;
    });
    surface.write(
      () => 0,
      (index) => {
        const deep = -(heights[index] ?? 0);
        return surf * smoothstep(0.075, 0.012, deep);
      }
    );
  };

  /** ポインターなどで指した場所 through の下にある、地形の点の番号。なければ -1。 */
  const nodeUnder = (heights: ArrayLike<number>, through: Vector3) =>
    block.nodeAlong(heights, context.camera.position, through);

  return {
    /** 水に隠れず、手前に描く物を入れる場所。 */
    overlay: water.overlay,
    show,
    nodeUnder,
    /** さざ波を進める。 */
    advance: (dt: number) => water.advance(dt),
    xAt: (index: number) => ((index % columns) / (columns - 1) - 0.5) * width,
    zAt: (index: number) =>
      (Math.floor(index / columns) / (rows - 1) - 0.5) * length,
  };
}
