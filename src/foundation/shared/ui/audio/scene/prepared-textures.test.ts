import { beforeEach, afterEach, expect, it, vi } from "vite-plus/test";
import type * as Images from "./texture-images";
import type * as Prepared from "./prepared-textures";
import { urls } from "./audio-textures.json";
import { stubImageData } from "./test-fixtures";
import { painters } from "./texture-sources/painters";

const requests = new Map<
  string,
  ReturnType<typeof Promise.withResolvers<undefined>>
>();
let textures: typeof Images & typeof Prepared;

class ImageStub {
  src = "";
  decoding = "";
  fetchPriority = "";
  async decode() {
    const pending = Promise.withResolvers<undefined>();
    requests.set(this.src, pending);
    await pending.promise;
  }
}

vi.mock(import("./texture-sources/painters"), () => ({
  painters: {
    braid: vi.fn<typeof painters.braid>(function* braid() {
      yield;
      return {
        "cinnamon-braid-color": new ImageData(8, 8),
        "cinnamon-braid-surface": new ImageData(8, 8),
      };
    }),
    dial: vi.fn<typeof painters.dial>(function* dial() {
      yield;
      return {
        "ha-dial-anisotropy": new ImageData(8, 8),
        "ha-dial-bump": new ImageData(8, 8),
      };
    }),
    microfiber: vi.fn<typeof painters.microfiber>(function* microfiber() {
      yield;
      return {
        "hd-fabric-color": new ImageData(8, 8),
        "hd-fabric-surface": new ImageData(8, 8),
      };
    }),
    wood: vi.fn<typeof painters.wood>(function* wood() {
      yield;
      return {
        "ha-wood": new ImageData(8, 8),
        "kantof-wood": new ImageData(8, 8),
        "wood-surface": new ImageData(8, 8),
      };
    }),
  },
}));

beforeEach(async () => {
  requests.clear();
  vi.clearAllMocks();
  vi.resetModules();
  vi.stubGlobal("Image", ImageStub);
  stubImageData();
  textures = {
    ...(await import("./texture-images")),
    ...(await import("./prepared-textures")),
  };
});
afterEach(() => vi.unstubAllGlobals());

async function preload(
  model: Parameters<typeof Images.preloadAudioTextures>[0]
) {
  const loading = textures.preloadAudioTextures(model);
  for (const request of requests.values()) {
    request.resolve(undefined);
  }
  await loading;
}

it("初回は配った画像だけを読み込み、同じ画像の要求を共有する", async () => {
  const first = textures.preloadAudioTextures("system");
  const requested = [...requests.keys()];
  expect(new Set(requested)).toStrictEqual(new Set(Object.values(urls)));
  const second = textures.preloadAudioTextures("hd-800s");
  expect([...requests.keys()]).toStrictEqual(requested);
  for (const request of requests.values()) {
    request.resolve(undefined);
  }
  await Promise.all([first, second]);
  const texture = textures.createPreparedTexture("hd-fabric-color", true, true);
  expect(texture.colorSpace).toBe("srgb");
  expect(painters.microfiber).not.toHaveBeenCalled();
  texture.dispose();
});

it("USBケーブル単体では編組の画像だけを読み込む", async () => {
  await preload("audioquest-cinnamon");
  expect([...requests.keys()]).toStrictEqual([
    urls["cinnamon-braid-color"],
    urls["cinnamon-braid-surface"],
  ]);
});

it("画像の取得に失敗したときは原因を伝え、次の呼び出しで読み込み直す", async () => {
  const loading = textures.preloadAudioTextures("audioquest-cinnamon");
  const url = urls["cinnamon-braid-color"];
  requests.get(url)?.reject(new Error("Offline"));
  await expect(loading).rejects.toThrow(`Cannot load audio texture: ${url}`);
  requests.get(urls["cinnamon-braid-surface"])?.resolve(undefined);
  requests.clear();
  await preload("audioquest-cinnamon");
  expect([...requests.keys()]).toStrictEqual([url]);
});

it("元の大きさの模様へ替えても材質が参照するTextureを交換せず、破棄済み資源は更新しない", async () => {
  await preload("ha-1a-mk2");
  const active = textures.createPreparedTexture("ha-wood");
  const second = textures.createPreparedTexture("ha-wood");
  expect(second.source).toBe(active.source);
  const disposed = textures.createPreparedTexture("ha-wood");
  const originalImage: unknown = active.image;
  active.repeat.set(3, 2);
  const releaseGpu = vi.fn<() => void>();
  active.addEventListener("dispose", releaseGpu);
  disposed.dispose();
  const onUpdate = vi.fn<() => void>();
  await textures.upgradeAudioTextures("ha-1a-mk2", onUpdate);
  // つまみと木目の 2 組を、別々に差し替える。
  expect(onUpdate).toHaveBeenCalledTimes(2);
  expect(active.image).toBeInstanceOf(ImageData);
  expect(second.source).toBe(active.source);
  expect(active.repeat.toArray()).toStrictEqual([3, 2]);
  expect(releaseGpu).toHaveBeenCalledTimes(1);
  expect(disposed.image).toBe(originalImage);
  const created = textures.createPreparedTexture("ha-wood");
  expect(created.source).toBe(active.source);
  for (const texture of [active, second, created]) {
    texture.dispose();
  }
});

it("描き終えた模様は、ほかの製品でも描き直さず、画像も読み込まない", async () => {
  await preload("ha-1a-mk2");
  await textures.upgradeAudioTextures("ha-1a-mk2", () => {});
  requests.clear();
  await preload("kantof-headphone-stand");
  await textures.upgradeAudioTextures("kantof-headphone-stand", () => {});
  expect(requests.size).toBe(0);
  expect(painters.wood).toHaveBeenCalledTimes(1);
  expect(painters.dial).toHaveBeenCalledTimes(1);
  expect(painters.braid).not.toHaveBeenCalled();
});

it("模様を描けないときは読み込んだ画像を保ち、次の呼び出しで描き直す", async () => {
  await preload("kantof-headphone-stand");
  const texture = textures.createPreparedTexture("kantof-wood");
  const originalImage: unknown = texture.image;
  vi.mocked(painters.wood).mockImplementationOnce(() => {
    throw new Error("Out of memory");
  });
  const onUpdate = vi.fn<() => void>();
  await expect(
    textures.upgradeAudioTextures("kantof-headphone-stand", onUpdate)
  ).rejects.toThrow("Out of memory");
  expect(onUpdate).not.toHaveBeenCalled();
  expect(texture.image).toBe(originalImage);
  await textures.upgradeAudioTextures("kantof-headphone-stand", onUpdate);
  expect(onUpdate).toHaveBeenCalledTimes(1);
  expect(texture.image).toBeInstanceOf(ImageData);
  texture.dispose();
});
