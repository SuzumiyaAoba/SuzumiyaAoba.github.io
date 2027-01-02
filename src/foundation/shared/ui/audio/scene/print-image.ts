import { CanvasTexture, SRGBColorSpace } from "three";
import { createGeometryBuilder } from "./geometry-builder";

/** 印字の寸法(mm)と描き方。draw には、左上を原点とする mm の座標で描かせる。 */
export type Print = {
  width: number;
  height: number;
  /** 画像の長辺の画素数。縦長の印字でも、画像とミップマップを過大にしない。 */
  resolution: number;
  draw: (context: CanvasRenderingContext2D) => void;
};

/** 画像の範囲(px)。right と bottom は範囲に含まない。 */
type Area = { left: number; top: number; right: number; bottom: number };

/** 印字の範囲と、詰めた画像の中で左上を置く位置(px)。 */
type Placement = { area: Area; x: number; y: number };

// 印字を探すときの升の大きさ(px)。升の境目は、ミップマップの 3 段目の画素とそろう。
const cell = 8;
// 印字のまわりに残す透明な余白(px)。縮小して表示しても、隣の印字がにじまない。
const gutter = 24;
// 画像を切り詰めたときの余白。外側は縁の画素で塗られるので、縮小しても透明な幅にする。
const border = 64;
// 詰めた画像の幅を変えて試す間隔(px)。
const widthStep = 64;
// 元の面積に対してこの割合より小さくなるときだけ詰める。
const worthwhile = 0.8;

function sizeOf({ width, height, resolution }: Print) {
  const pixelsPerMillimetre = resolution / Math.max(width, height);
  return {
    width: Math.max(1, Math.round(width * pixelsPerMillimetre)),
    height: Math.max(1, Math.round(height * pixelsPerMillimetre)),
  };
}

function createCanvas(
  width: number,
  height: number,
  options?: CanvasRenderingContext2DSettings
) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", options);
  if (!context) {
    throw new Error("Cannot create the product lettering texture.");
  }
  return { canvas, context };
}

/** 印字を描く。shrink を指定すると、画像をその分の 1 に縮める。 */
function paint(print: Print, shrink = 1) {
  const size = sizeOf(print);
  const surface = createCanvas(
    Math.ceil(size.width / shrink),
    Math.ceil(size.height / shrink),
    // 縮めた画像は読み出すためのもの。CPU 側に置き、GPU との往復を避ける。
    { willReadFrequently: shrink > 1 }
  );
  surface.context.scale(
    size.width / print.width / shrink,
    size.height / print.height / shrink
  );
  print.draw(surface.context);
  return surface;
}

function unite(a: Area, b: Area): Area {
  return {
    left: Math.min(a.left, b.left),
    top: Math.min(a.top, b.top),
    right: Math.max(a.right, b.right),
    bottom: Math.max(a.bottom, b.bottom),
  };
}

/** 範囲を加える。重なる範囲は、全体を囲む 1 つの範囲にまとめる。 */
function addArea(areas: Area[], added: Area) {
  let area = added;
  for (;;) {
    const { left, top, right, bottom } = area;
    const index = areas.findIndex(
      (other) =>
        other.left < right &&
        left < other.right &&
        other.top < bottom &&
        top < other.bottom
    );
    const [overlapped] = index === -1 ? [] : areas.splice(index, 1);
    if (!overlapped) {
      areas.push(area);
      return;
    }
    area = unite(area, overlapped);
  }
}

/** 印字のある範囲を、まわりに margin の余白を付けて返す。1 升を 1 画素に縮めて描き、色の付いた画素を探す。 */
function findInk(print: Print, margin: number) {
  const { canvas, context } = paint(print, cell);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  const areas: Area[] = [];
  for (let index = 0; index < data.length / 4; index += 1) {
    if (data[index * 4 + 3] !== 0) {
      const left = (index % canvas.width) * cell;
      const top = Math.floor(index / canvas.width) * cell;
      addArea(areas, {
        left: left - margin,
        top: top - margin,
        right: left + cell + margin,
        bottom: top + cell + margin,
      });
    }
  }
  return areas;
}

function sheetArea({ width, height }: { width: number; height: number }) {
  return width * height;
}

/** 範囲を左から順に並べ、width を超えたら次の段へ移る。 */
function shelve(areas: readonly Area[], width: number) {
  const placements: Placement[] = [];
  let [x, y, height] = [0, 0, 0];
  for (const area of areas) {
    const advance = area.right - area.left;
    if (x + advance > width) {
      [x, y] = [0, height];
    }
    placements.push({ area, x, y });
    x += advance;
    height = Math.max(height, y + area.bottom - area.top);
  }
  return { width, height, placements };
}

/** 印字のある範囲を、画像がいちばん小さくなる幅で並べる。詰めても小さくならないときは全体を使う。 */
function packInk(print: Print) {
  const { width: limit, height } = sizeOf(print);
  const whole = { left: 0, top: 0, right: limit, bottom: height };
  const areas = findInk(print, gutter).toSorted(
    (a, b) => b.bottom - b.top - (a.bottom - a.top)
  );
  const widest = Math.max(
    cell,
    ...areas.map(({ left, right }) => right - left)
  );
  const sheets = [];
  for (let width = widest; width <= limit; width += widthStep) {
    sheets.push(shelve(areas, width));
  }
  const [smallest] = sheets.toSorted((a, b) => sheetArea(a) - sheetArea(b));
  const isSmaller =
    smallest &&
    smallest.height > 0 &&
    sheetArea(smallest) < limit * height * worthwhile;
  return isSmaller
    ? smallest
    : { width: limit, height, placements: [{ area: whole, x: 0, y: 0 }] };
}

/** 印字を描き、指定した範囲だけを写した画像を返す。大きな画像のメモリは、写したらすぐに手放す。 */
function paintAreas(
  print: Print,
  width: number,
  height: number,
  placements: readonly Placement[]
) {
  const { canvas: source } = paint(print);
  if (source.width === width && source.height === height) {
    return source;
  }
  const { canvas, context } = createCanvas(width, height);
  for (const { area, x, y } of placements) {
    const { left, top } = area;
    const size = [area.right - left, area.bottom - top] as const;
    context.drawImage(source, left, top, ...size, x, y, ...size);
  }
  source.width = 0;
  source.height = 0;
  return canvas;
}

function createTexture(canvas: HTMLCanvasElement) {
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** 印字のある範囲だけを詰めた画像と、それを元の位置に並べた平面。 */
export function createPrintSheet(print: Print) {
  const size = sizeOf(print);
  const { width, height, placements } = packInk(print);
  const { addVertex, indices, build } = createGeometryBuilder();
  for (const { area, x, y } of placements) {
    const left = Math.max(0, area.left);
    const top = Math.max(0, area.top);
    const right = Math.min(size.width, area.right);
    const bottom = Math.min(size.height, area.bottom);
    const [a = 0, b = 0, c = 0, d = 0] = [
      [left, top],
      [left, bottom],
      [right, bottom],
      [right, top],
    ].map(([px = 0, py = 0]) =>
      addVertex(
        {
          x: (px / size.width - 1 / 2) * print.width,
          y: (1 / 2 - py / size.height) * print.height,
          z: 0,
        },
        { x: 0, y: 0, z: 1 },
        (px - area.left + x) / width,
        1 - (py - area.top + y) / height
      )
    );
    indices.push(a, b, d, b, c, d);
  }
  const canvas = paintAreas(print, width, height, placements);
  return { texture: createTexture(canvas), geometry: build() };
}

/** 印字を囲む範囲に切り詰めた画像。UV が 0 から 1 までの曲面には、切り詰める前と同じ位置に写る。 */
export function createPrintTexture(print: Print) {
  const size = sizeOf(print);
  const whole = { left: 0, top: 0, right: size.width, bottom: size.height };
  const [first = whole, ...rest] = findInk(print, border);
  let ink = first;
  for (const area of rest) {
    ink = unite(ink, area);
  }
  const area = {
    left: Math.max(0, ink.left),
    top: Math.max(0, ink.top),
    right: Math.min(size.width, ink.right),
    bottom: Math.min(size.height, ink.bottom),
  };
  const width = area.right - area.left;
  const height = area.bottom - area.top;
  const texture = createTexture(
    paintAreas(print, width, height, [{ area, x: 0, y: 0 }])
  );
  texture.repeat.set(size.width / width, size.height / height);
  texture.offset.set(-area.left / width, (area.bottom - size.height) / height);
  return texture;
}
