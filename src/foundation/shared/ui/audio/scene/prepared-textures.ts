import {
  RedFormat,
  RepeatWrapping,
  RGBAFormat,
  RGFormat,
  SRGBColorSpace,
  Texture,
} from "three";
import type { PixelFormat } from "three";
import { bindTexture, getTextureSource } from "./texture-images";
import type { TextureName } from "./texture-images";

// 材質が読む成分だけを GPU に置く。凹凸には R、粗さと透過には G が使われる。
const formats: Partial<Record<TextureName, PixelFormat>> = {
  "cinnamon-braid-surface": RGFormat,
  "ha-dial-bump": RedFormat,
  "hd-cloth": RGFormat,
  "hd-fabric-surface": RGFormat,
  "hd-grille-mask": RGFormat,
  "hd-mesh-surface": RGFormat,
  "hd-metal-roughness": RGFormat,
  "wood-surface": RGFormat,
};

export function createPreparedTexture(
  name: TextureName,
  color = false,
  repeat = false
) {
  const texture = new Texture();
  texture.source = getTextureSource(name);
  texture.format = formats[name] ?? RGBAFormat;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  if (color) {
    texture.colorSpace = SRGBColorSpace;
  }
  if (repeat) {
    texture.wrapS = RepeatWrapping;
    texture.wrapT = RepeatWrapping;
  }
  bindTexture(name, texture);
  return texture;
}
