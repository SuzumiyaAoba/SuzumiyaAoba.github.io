import { MathUtils } from "three";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { createPrintSheet, createPrintTexture } from "./print-image";

const print = { width: 100, height: 50, resolution: 1024 };
const scale = print.resolution / print.width; // 1 mm あたりの画素数
type Mark = readonly [x: number, y: number, width: number, height: number];

/** fillRect と drawImage だけを、透明度として 1 画素ずつ記録する canvas。 */
function createCanvas() {
  let [width, height] = [0, 0];
  let [scaleX, scaleY] = [1, 1];
  let pixels = new Uint8Array();
  const clear = () => {
    pixels = new Uint8Array(width * height);
  };
  const alphaAt = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < width && y < height
      ? (pixels[y * width + x] ?? 0)
      : 0;
  const paint = (
    [left, top, right, bottom]: readonly number[],
    valueAt: (x: number, y: number) => number
  ) => {
    for (
      let y = Math.max(0, top ?? 0);
      y < Math.min(height, bottom ?? 0);
      y += 1
    ) {
      for (
        let x = Math.max(0, left ?? 0);
        x < Math.min(width, right ?? 0);
        x += 1
      ) {
        pixels[y * width + x] = Math.max(alphaAt(x, y), valueAt(x, y));
      }
    }
  };
  const context = {
    scale(x: number, y: number) {
      [scaleX, scaleY] = [scaleX * x, scaleY * y];
    },
    fillRect(x: number, y: number, w: number, h: number) {
      // 画素に少しでもかかれば、縁のぼかしとして色が付く。
      const edges = [
        Math.floor(x * scaleX),
        Math.floor(y * scaleY),
        Math.ceil((x + w) * scaleX),
        Math.ceil((y + h) * scaleY),
      ];
      paint(edges, () => 255);
    },
    drawImage(source: Canvas, sx: number, sy: number, ...rest: number[]) {
      const [w = 0, h = 0, dx = 0, dy = 0] = rest;
      const edges = [dx, dy, dx + w, dy + h];
      paint(edges, (x, y) => source.alphaAt(x - dx + sx, y - dy + sy));
    },
    getImageData: () => ({
      data: Array.from({ length: pixels.length * 4 }, (_, index) =>
        index % 4 === 3 ? pixels[(index - 3) / 4] : 0
      ),
    }),
  };
  return {
    get width() {
      return width;
    },
    set width(value) {
      width = value;
      clear();
    },
    get height() {
      return height;
    },
    set height(value) {
      height = value;
      clear();
    },
    alphaAt,
    getContext: () => context,
  };
}
type Canvas = ReturnType<typeof createCanvas>;

beforeEach(() => {
  vi.stubGlobal("document", { createElement: createCanvas });
});
afterEach(() => vi.unstubAllGlobals());

function printOf(marks: readonly Mark[]) {
  const draw = (context: CanvasRenderingContext2D) => {
    for (const mark of marks) {
      context.fillRect(...mark);
    }
  };
  return { ...print, draw };
}

function isInked(marks: readonly Mark[], x: number, y: number) {
  return marks.some(
    ([left, top, width, height]) =>
      x > left && x < left + width && y > top && y < top + height
  );
}

/** 印字の縁から 1 画素より離れた、mm 単位の点。 */
function samplePoints(marks: readonly Mark[]) {
  const margin = 1 / scale;
  return Array.from({ length: 200 * 100 }, (_, index) => ({
    x: ((index % 200) + 0.5) / 2,
    y: (Math.floor(index / 200) + 0.5) / 2,
  })).filter(({ x, y }) =>
    [-margin, margin].every((shift) =>
      [isInked(marks, x + shift, y), isInked(marks, x, y + shift)].every(
        (inked) => inked === isInked(marks, x, y)
      )
    )
  );
}

function imageOf({ image }: { image: unknown }) {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- document の代わりに渡した canvas が入っている。
  return image as Canvas;
}

/** 画像の上の点に印字があるか。範囲の外では、縁の画素が伸びる。 */
function inkAt(canvas: Canvas, u: number, v: number) {
  const { width, height } = canvas;
  const x = MathUtils.clamp(Math.floor(u * width), 0, width - 1);
  const y = MathUtils.clamp(Math.floor((1 - v) * height), 0, height - 1);
  return canvas.alphaAt(x, y) > 0;
}

it("離れた印字を小さな画像に詰めても、元の位置に同じ印字を写す", () => {
  const marks = [
    [4, 3, 9, 4],
    [80, 40, 12, 3],
    [45, 20, 2, 2],
  ] as const;
  const { texture, geometry } = createPrintSheet(printOf(marks));
  const canvas = imageOf(texture);
  expect(canvas.width * canvas.height).toBeLessThan((1024 * 512) / 8);
  const positions = geometry.getAttribute("position");
  const uvs = geometry.getAttribute("uv");
  const sheets = Array.from({ length: positions.count / 4 }, (_, sheet) => {
    // 左上から左回りの 4 点。対角の 2 点で、範囲と画像の対応が決まる。
    const [start, end] = [sheet * 4, sheet * 4 + 2];
    return {
      left: positions.getX(start) + print.width / 2,
      top: print.height / 2 - positions.getY(start),
      right: positions.getX(end) + print.width / 2,
      bottom: print.height / 2 - positions.getY(end),
      from: [uvs.getX(start), uvs.getY(start)] as const,
      to: [uvs.getX(end), uvs.getY(end)] as const,
    };
  });
  expect(sheets).toHaveLength(3);
  for (const { x, y } of samplePoints(marks)) {
    const covering = sheets.filter(
      ({ left, top, right, bottom }) =>
        x > left && x < right && y > top && y < bottom
    );
    const shown = covering.some(({ left, top, right, bottom, from, to }) => {
      const across = (x - left) / (right - left);
      const down = (y - top) / (bottom - top);
      return inkAt(
        canvas,
        from[0] + (to[0] - from[0]) * across,
        from[1] + (to[1] - from[1]) * down
      );
    });
    expect(shown).toBe(isInked(marks, x, y));
  }
});

it("全体に広がる印字は、詰めずに 1 枚のまま使う", () => {
  const marks = [[1, 1, 98, 48]] as const;
  const { texture, geometry } = createPrintSheet(printOf(marks));
  const canvas = imageOf(texture);
  expect([canvas.width, canvas.height]).toStrictEqual([1024, 512]);
  expect(geometry.getAttribute("position").count).toBe(4);
});

it("曲面に貼る画像は印字の範囲に切り詰め、UV の対応を変えない", () => {
  const marks = [
    [40, 20, 9, 4],
    [55, 22, 4, 6],
  ] as const;
  const texture = createPrintTexture(printOf(marks));
  const canvas = imageOf(texture);
  expect(canvas.width).toBeLessThan(512);
  expect(canvas.height).toBeLessThan(256);
  for (const { x, y } of samplePoints(marks)) {
    const u = (x / print.width) * texture.repeat.x + texture.offset.x;
    const v = (1 - y / print.height) * texture.repeat.y + texture.offset.y;
    expect(inkAt(canvas, u, v)).toBe(isInked(marks, x, y));
  }
});
