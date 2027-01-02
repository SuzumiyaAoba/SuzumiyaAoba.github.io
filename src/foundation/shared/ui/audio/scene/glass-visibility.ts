import type { Material, Object3D } from "three";

/**
 * ガラス越しに写る部品のレイヤー。画面には通常の 0 番だけを描き、
 * ガラスの背後の画像には、この番号の部品だけを描く。
 */
const throughGlassLayer = 1;
const sealedKey = "audioSealedGlass";

function eachPart(parts: readonly Object3D[], mark: (part: Object3D) => void) {
  for (const part of parts) {
    part.traverse(mark);
  }
}

/**
 * 窓の縁や筐体の内壁など、じかにもガラス越しにも見える部品に印を付ける。
 * ガラスの奥をふさぐ板も、縁のわずかな隙間からじかに見えるのでこちらに含める。
 */
export function showThroughGlass(...parts: readonly Object3D[]) {
  eachPart(parts, ({ layers }) => {
    layers.enable(throughGlassLayer);
  });
}

/** 基板や表示の発光部など、ガラス越しにしか見えない部品を画面の描画から外す。 */
export function showOnlyThroughGlass(...parts: readonly Object3D[]) {
  eachPart(parts, ({ layers }) => {
    layers.set(throughGlassLayer);
  });
}

export function isShownThroughGlass({ layers }: Object3D) {
  return layers.isEnabled(throughGlassLayer);
}

/**
 * 奥が筐体でふさがれ、背景まで見通せない窓の材質に印を付ける。color は筐体に近い色で、
 * 背後に描かない部品の代わりに、継ぎ目の隙間や細い縁のぼかしに混ざる。
 * 1 台の機器のガラスは背後の画像を共有するので、どれか 1 つに付ければよい。
 * 部品は結合されて別の部品に替わるので、材質に残す。
 */
export function sealedGlass<Glass extends Material>(
  material: Glass,
  color: number
) {
  material.userData[sealedKey] = color;
  return material;
}

/** 窓の奥に置く色。背景まで見通せるガラスでは undefined を返す。 */
export function sealedColorOf({ userData }: Material) {
  const color: unknown = userData[sealedKey];
  return typeof color === "number" ? color : undefined;
}

/** build の中で parent に加わった部品を返す。 */
export function partsAddedBy(parent: Object3D, build: () => void) {
  const count = parent.children.length;
  build();
  return parent.children.slice(count);
}
