import {
  CanvasTexture,
  DataTexture,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  Vector3,
} from "three";
import type { Object3D, Texture } from "three";
import type { DemoContext } from "./types";
import { isHudOverStage } from "./widgets";

export type FlatStage = {
  /** 描画面の大きさ（CSS ピクセル）。 */
  width: number;
  height: number;
  /** 図や数値欄が描画面に重なる広い画面か。 */
  isWide: boolean;
  /** 描画面の左上から数えた画素の位置を、場面の座標に直す。 */
  at: (left: number, top: number, z?: number) => Vector3;
  /** 左下が原点で 1 辺 1 の正方形を、指定した長方形にぴったり重ねる。height を省くと正方形。 */
  put: (
    object: Object3D,
    rect: { left: number; top: number; width: number; height?: number }
  ) => void;
  /** size に収まり、cells 個のマスがどれも画面の画素の整数倍になる、最も大きい幅。 */
  crisp: (size: number, cells: number) => number;
};

/**
 * 画面に平行な図を、画素の単位で並べる。描画面の大きさが変わるたびに place を呼ぶ。
 * 視点は原点を正面から見て、動かないこと（camera.orbit が false）が前提。
 */
export function flatStage(
  { camera, onResize, renderer }: DemoContext,
  place: (stage: FlatStage) => void
) {
  onResize((width, height) => {
    const ratio = renderer.getPixelRatio();
    const unit =
      (2 * camera.position.z * Math.tan((camera.fov * Math.PI) / 360)) / height;
    const at = (left: number, top: number, z = 0) =>
      new Vector3((left - width / 2) * unit, (height / 2 - top) * unit, z);
    place({
      width,
      height,
      isWide: isHudOverStage(),
      at,
      put: (object, rect) => {
        const rectHeight = rect.height ?? rect.width;
        object.position.copy(at(rect.left, rect.top + rectHeight));
        object.scale.set(rect.width * unit, rectHeight * unit, 1);
      },
      crisp: (size, cells) =>
        (Math.max(1, Math.floor((size * ratio) / cells)) * cells) / ratio,
    });
  });
}

/** 左下が原点で 1 辺 1 の正方形に貼った絵。flatStage の put で置く。 */
function pictureMesh(texture: Texture) {
  texture.colorSpace = SRGBColorSpace;
  return new Mesh(
    new PlaneGeometry(1, 1).translate(0.5, 0.5, 0),
    new MeshBasicMaterial({ map: texture, toneMapped: false })
  );
}

/** 2D キャンバスに描く絵。 */
export function canvasPicture(
  context: DemoContext,
  width: number,
  height = width
) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const texture = context.track(new CanvasTexture(canvas));
  const commit = () => {
    texture.needsUpdate = true;
  };
  return { mesh: pictureMesh(texture), paint: canvas.getContext("2d"), commit };
}

/**
 * 描画面いっぱいに、2D キャンバスで描く図。キャンバスと画面の画素がそろうので、文字もにじまない。
 * draw の座標は、左上を原点とする CSS ピクセル。描き直すときは repaint を呼ぶ。
 */
export function stagePicture(
  context: DemoContext,
  draw: (paint: CanvasRenderingContext2D, stage: FlatStage) => void
) {
  const canvas = document.createElement("canvas");
  const paint = canvas.getContext("2d");
  const texture = context.track(new CanvasTexture(canvas));
  texture.generateMipmaps = false;
  texture.minFilter = LinearFilter;
  const mesh = pictureMesh(texture);
  mesh.material.transparent = true;
  // ほかの絵と同じ面に置くので、描く順番で手前に出す
  mesh.material.depthTest = false;
  mesh.renderOrder = 1;
  context.scene.add(mesh);
  let stage: FlatStage | null = null;
  const repaint = () => {
    if (!(paint && stage)) {
      return;
    }
    const ratio = context.renderer.getPixelRatio();
    paint.setTransform(ratio, 0, 0, ratio, 0, 0);
    paint.clearRect(0, 0, stage.width, stage.height);
    draw(paint, stage);
    texture.needsUpdate = true;
  };
  flatStage(context, (next) => {
    const ratio = context.renderer.getPixelRatio();
    stage = next;
    canvas.width = Math.round(next.width * ratio);
    canvas.height = Math.round(next.height * ratio);
    // 大きさの変わった絵は、テクスチャを作り直さないと送れない
    texture.dispose();
    next.put(mesh, {
      left: 0,
      top: 0,
      width: next.width,
      height: next.height,
    });
    repaint();
  });
  return { repaint };
}

/** 画素を 1 つずつ塗る絵。 */
export function pixelPicture(
  context: DemoContext,
  columns: number,
  rows = columns
) {
  const data = new Uint8Array(columns * rows * 4);
  // 塗る前の画素は、不透明な暗い色にしておく
  data.fill(28);
  for (let alpha = 3; alpha < data.length; alpha += 4) {
    data[alpha] = 255;
  }
  const texture = context.track(new DataTexture(data, columns, rows));
  /** 左から column 番目、上から row 番目の画素を塗る。色は 0〜255。 */
  const setPixel = (
    column: number,
    row: number,
    red: number,
    green = red,
    blue = red
  ) => {
    const at = ((rows - 1 - row) * columns + column) * 4;
    data[at] = red;
    data[at + 1] = green;
    data[at + 2] = blue;
  };
  const commit = () => {
    texture.needsUpdate = true;
  };
  return { mesh: pictureMesh(texture), setPixel, commit };
}
