import { Box3, ShaderLib, Triangle, Vector3 } from "three";
import type {
  BufferGeometry,
  Material,
  WebGLProgramParametersWithUniforms,
  WebGLRenderer,
} from "three";
import { vi } from "vite-plus/test";

function noop() {
  // 描いた内容は確かめない。
}

// 値を返すメソッドだけを並べる。ほかのメソッドは、何もしない関数で代える。
const methods = {
  createImageData: (width: number, height: number) => ({
    data: new Uint8ClampedArray(width * height * 4),
  }),
  createRadialGradient: () => ({ addColorStop: noop }),
  getImageData: () => ({ data: [] }),
  measureText: (text: string) => ({ width: text.length }),
};

/** 何も描かない canvas を用意し、Node の中でも印字のある模型を組み立てられるようにする。 */
export function stubCanvas() {
  const context = new Proxy(
    { ...methods },
    { get: (target, name): unknown => Reflect.get(target, name) ?? noop }
  );
  vi.stubGlobal("document", {
    createElement: () => ({ width: 0, height: 0, getContext: () => context }),
  });
  vi.stubGlobal("Path2D", noop);
}

function ImageStub(this: unknown) {
  return { decode: vi.fn<() => Promise<void>>() };
}

/** 画像をすぐに読み込めたことにする。 */
export function stubImage() {
  vi.stubGlobal("Image", ImageStub);
}

/** ブラウザーの ImageData と同じ、透明な画素を並べた入れ物。 */
class ImageDataStub {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.data = new Uint8ClampedArray(width * height * 4);
  }
}

/** 模様を画素の並びとして計算する処理を、Node の中でも動かせるようにする。 */
export function stubImageData() {
  vi.stubGlobal("ImageData", ImageDataStub);
}

/** three.js の元のシェーダーを材質に渡し、書き換えた結果を返す。 */
export function rewriteShader(material: Material) {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 書き換えが読み書きする項目だけを渡す。
  const shader = {
    uniforms: {},
    vertexShader: ShaderLib.physical.vertexShader,
    fragmentShader: ShaderLib.physical.fragmentShader,
  } as WebGLProgramParametersWithUniforms;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 書き換えではレンダラーを使わない。
  material.onBeforeCompile(shader, {} as WebGLRenderer);
  return shader;
}

export function trianglesOf(geometry: BufferGeometry) {
  const positions = geometry.getAttribute("position");
  const indices = geometry.index?.array;
  const cornerAt = (corner: number) =>
    new Vector3().fromBufferAttribute(positions, indices?.[corner] ?? corner);
  return Array.from(
    { length: (indices?.length ?? positions.count) / 3 },
    (_, face) =>
      new Triangle(
        cornerAt(face * 3),
        cornerAt(face * 3 + 1),
        cornerAt(face * 3 + 2)
      )
  );
}

/** 閉じた形の体積。面が裏返っていると負になる。 */
export function volumeOf(geometry: BufferGeometry) {
  let volume = 0;
  for (const { a, b, c } of trianglesOf(geometry)) {
    volume += a.dot(b.clone().cross(c)) / 6;
  }
  return volume;
}

/** 法線や UV の違いで分かれた頂点も、位置が同じなら同じ名前にする。 */
function placeName(point: Vector3) {
  return point
    .toArray()
    .map((value) => Math.round(value * 1e4))
    .join(",");
}

/** 隣の三角形とつながっていない辺の中点。閉じた形では 1 つもない。 */
export function openEdgesOf(geometry: BufferGeometry) {
  const open = new Map<string, Vector3>();
  for (const { a, b, c } of trianglesOf(geometry)) {
    for (const [from, to] of [
      [a, b],
      [b, c],
      [c, a],
    ] as const) {
      const [start, end] = [placeName(from), placeName(to)];
      // 隣の三角形は、同じ辺を逆向きにたどる。
      if (start !== end && !open.delete(`${end}/${start}`)) {
        open.set(`${start}/${end}`, from.clone().lerp(to, 0.5));
      }
    }
  }
  return [...open.values()];
}

/** 点から、形のいちばん近い面までの距離を求める関数を返す。 */
export function distanceTo(geometry: BufferGeometry) {
  const faces = trianglesOf(geometry).map((triangle) => ({
    triangle,
    bounds: new Box3().setFromPoints([triangle.a, triangle.b, triangle.c]),
  }));
  const closest = new Vector3();
  return (point: Vector3) => {
    let nearest = Infinity;
    for (const { triangle, bounds } of faces) {
      // 面を囲む箱のほうが遠ければ、面までの距離は求めなくてよい。
      if (bounds.distanceToPoint(point) < nearest) {
        triangle.closestPointToPoint(point, closest);
        nearest = Math.min(nearest, closest.distanceTo(point));
      }
    }
    return nearest;
  };
}

export function verticesOf(geometry: BufferGeometry) {
  const positions = geometry.getAttribute("position");
  return Array.from({ length: positions.count }, (_, index) =>
    new Vector3().fromBufferAttribute(positions, index)
  );
}

/** source の頂点のうち、geometry の面からいちばん離れたものの距離。 */
export function deviationOf(source: BufferGeometry, geometry: BufferGeometry) {
  // 面ごとに分かれた頂点も、位置が同じなら 1 度だけ調べる。
  const places = new Map(
    verticesOf(source).map((point) => [placeName(point), point])
  );
  return Math.max(...[...places.values()].map(distanceTo(geometry)));
}
