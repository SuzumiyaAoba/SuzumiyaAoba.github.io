import { BoxGeometry, DirectionalLight, Mesh, Vector3 } from "three";
import type { Texture } from "three";
import type { causticMap } from "./caustics";
import { standard } from "./kit";
import type { DemoContext } from "./types";
import type { waterBlock } from "./water";

const WALL = 0.3;

/** 手前と右を切り取ったプール：底と、奥・左の壁。底の中心は原点に置く。 */
export function cutawayPool(
  context: DemoContext,
  options: {
    width: number;
    length: number;
    /** 底の上面の高さ。 */
    floor: number;
    texture: Texture;
    /** 画像 1 枚を貼る幅（m）。 */
    textureWidth: number;
    caustics: ReturnType<typeof causticMap>;
  }
) {
  const { width, length, floor, texture, textureWidth, caustics } = options;
  /** 水中の光を受ける面。縦横の長さに合わせて、画像の大きさを一定に保つ。 */
  const surface = (across: number, along: number) => {
    const map = context.track(texture.clone());
    map.repeat.set(across / textureWidth, along / textureWidth);
    const material = caustics.receive(standard("#ffffff", { roughness: 0.6 }));
    material.map = map;
    return { map, material };
  };

  /** 切り口や裏側など、模様を貼らない面。 */
  const plain = standard("#8d867a", { roughness: 0.9 });
  const ground = surface(width, length).material;
  // 箱の面は、右・左・上・下・手前・奥の順に並ぶ
  const base = new Mesh(new BoxGeometry(width, floor, length), [
    plain,
    plain,
    ground,
    plain,
    plain,
    plain,
  ]);
  base.position.y = floor / 2;
  base.receiveShadow = true;
  context.scene.add(base);

  const walls = [
    { x: 0, z: -(length + WALL) / 2, w: width, d: WALL, inner: 4 },
    {
      x: -(width + WALL) / 2,
      z: -WALL / 2,
      w: WALL,
      d: length + WALL,
      inner: 0,
    },
  ].map(({ x, z, w, d, inner }) => {
    const { map, material } = surface(Math.max(w, d), 1);
    const faces = Array.from({ length: 6 }, (_, face) =>
      face === inner ? material : plain
    );
    const mesh = new Mesh(new BoxGeometry(w, 1, d), faces);
    mesh.receiveShadow = true;
    const coping = new Mesh(
      new BoxGeometry(w + 0.06, 0.1, d + 0.06),
      standard("#d8d2c6")
    );
    mesh.position.set(x, 0, z);
    coping.position.set(x, 0, z);
    context.scene.add(mesh, coping);
    return { mesh, coping, map };
  });
  /** 壁の上端の高さを変える。 */
  const setWallTop = (top: number) => {
    for (const { mesh, coping, map } of walls) {
      mesh.scale.y = top;
      mesh.position.y = top / 2;
      map.repeat.y = top / textureWidth;
      coping.position.y = top + 0.05;
    }
  };
  return { setWallTop };
}

/**
 * 太陽の向きを、コースティクス・水面の反射・場面の照明にそろえる。
 * 返す関数は、太陽の高さ（度）と水深から、空気中を進む光の向きを決めて返す。
 */
export function poolSun(
  context: DemoContext,
  caustics: ReturnType<typeof causticMap>,
  water: ReturnType<typeof waterBlock>
) {
  const sun = context.scene.children.find(
    (child): child is DirectionalLight =>
      child instanceof DirectionalLight && child.castShadow
  );
  const light = new Vector3();
  return (elevation: number, depth: number) => {
    const angle = (elevation * Math.PI) / 180;
    // 左上から右下へ、わずかに手前へ向かって進む
    light.set(Math.cos(angle) * 0.96, -Math.sin(angle), Math.cos(angle) * 0.28);
    caustics.set(light, depth);
    water.uniforms.uSun.value.copy(light).negate();
    // 水中の物に落ちる影は、曲がったあとの光の向きで作る
    sun?.position.copy(caustics.uniforms.uInside.value).multiplyScalar(-12);
    return light;
  };
}
