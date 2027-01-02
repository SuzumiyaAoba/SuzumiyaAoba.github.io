import { TextureSource } from "three";
import type { Texture } from "three";
import type { AudioModel } from "@/shared/ui/audio/definitions/viewer";
import { urls } from "./audio-textures.json";
import type { painters } from "./texture-sources/painters";
import { runInSlices } from "./time-slices";

export type TextureName = keyof typeof urls;
type Painters = typeof painters;
type PaintedBy<Painter extends keyof Painters> =
  ReturnType<Painters[Painter]> extends Generator<unknown, infer Images>
    ? keyof Images
    : never;

/** 元の大きさの模様を、端末側で描く関数。載せていない模様は、元の大きさの画像を配る。 */
const painterOf: {
  [Painter in keyof Painters as PaintedBy<Painter>]: Painter;
} = {
  "cinnamon-braid-color": "braid",
  "cinnamon-braid-surface": "braid",
  "ha-dial-anisotropy": "dial",
  "ha-dial-bump": "dial",
  "ha-wood": "wood",
  "hd-fabric-color": "microfiber",
  "hd-fabric-surface": "microfiber",
  "kantof-wood": "wood",
  "wood-surface": "wood",
};
const groups: Partial<Record<AudioModel, readonly string[]>> = {
  system: ["hd-", "ha-", "cinnamon-", "kantof-", "wood-"],
  "kantof-headphone-stand": ["kantof-", "wood-"],
  "audioquest-cinnamon": ["cinnamon-"],
  "hd-800s": ["hd-"],
  "ha-1a-mk2": ["ha-", "wood-"],
};

const images = new Map<string, TextureSource<HTMLImageElement>>();
const paintings = new Map<string, TextureSource<ImageData>>();
const loading = new Map<string, Promise<void>>();
const painting = new Map<string, Promise<void>>();
const bindings = new Map<string, Set<Texture>>();

/** 同じ処理を重ねて始めない。失敗したときは、次の呼び出しでやり直す。 */
async function startOnce(
  started: Map<string, Promise<void>>,
  key: string,
  start: () => Promise<void>
) {
  const running = started.get(key) ?? start();
  started.set(key, running);
  try {
    await running;
  } catch (error) {
    started.delete(key);
    throw error;
  }
}

async function loadImage(name: string, url: string) {
  const image = new Image();
  image.decoding = "async";
  image.fetchPriority = "high";
  image.src = url;
  try {
    await image.decode();
  } catch (error) {
    throw new Error(`Cannot load audio texture: ${url}`, { cause: error });
  }
  images.set(name, new TextureSource(image));
}

/** 使用中のテクスチャーの画像を、描き終えた模様に替える。 */
function replaceSource(name: string, source: TextureSource<ImageData>) {
  // GPU 資源の破棄と再登録で Set が変わるため、対象を先に固定する。
  const textures = [...(bindings.get(name) ?? [])];
  for (const texture of textures) {
    // texStorage2D で確保された縮小画像の領域は needsUpdate だけでは拡張できない。
    // 材質からの参照と UV 設定を保ち、GPU 領域と画像ソースを再作成する。
    texture.dispose();
    texture.source = source;
    texture.needsUpdate = true;
    bindTexture(name, texture);
  }
}

async function paint(painter: keyof Painters) {
  const { painters } = await import("./texture-sources/painters");
  const painted = await runInSlices<Record<string, ImageData>>(
    painters[painter]()
  );
  for (const [name, pixels] of Object.entries(painted)) {
    const source = new TextureSource(pixels);
    paintings.set(name, source);
    replaceSource(name, source);
  }
}

function isUsedBy(model: AudioModel, name: string) {
  return groups[model]?.some((prefix) => name.startsWith(prefix)) ?? false;
}

/** 模型の生成に使う画像を読み込む。端末側で描く模様は、縮小した画像で始める。 */
export async function preloadAudioTextures(model: AudioModel) {
  await Promise.all(
    Object.entries(urls).map(async ([name, url]) => {
      if (isUsedBy(model, name) && !paintings.has(name)) {
        await startOnce(loading, name, async () => {
          await loadImage(name, url);
        });
      }
    })
  );
}

/**
 * 縮小した画像を、端末側で描いた元の大きさの模様に替える。初回の描画の後に呼ぶ。
 * GPU への転送が 1 コマに集まらないよう 1 組ずつ描き、替えるたびに onUpdate を呼ぶ。
 * 失敗しても、読み込んだ画像のまま表示を続けられる。
 */
export async function upgradeAudioTextures(
  model: AudioModel,
  onUpdate: () => void
) {
  const needed = new Set(
    Object.entries(painterOf).flatMap(([name, painter]) =>
      isUsedBy(model, name) ? [painter] : []
    )
  );
  for (const painter of needed) {
    // oxlint-disable-next-line no-await-in-loop -- 同時に描くと、GPU への転送が同じ頃に集まる。
    await startOnce(painting, painter, async () => {
      await paint(painter);
    });
    onUpdate();
  }
}

export function getTextureSource(name: TextureName) {
  const source = paintings.get(name) ?? images.get(name);
  if (!source) {
    throw new Error(`Audio texture was not prepared: ${name}`);
  }
  return source;
}

export function bindTexture(name: string, texture: Texture) {
  const textures = bindings.get(name) ?? new Set<Texture>();
  textures.add(texture);
  bindings.set(name, textures);
  const unbind = () => {
    textures.delete(texture);
    texture.removeEventListener("dispose", unbind);
  };
  texture.addEventListener("dispose", unbind);
}
