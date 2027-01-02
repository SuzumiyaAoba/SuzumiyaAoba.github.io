import { readFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { urls } from "../audio-textures.json";
import { stubImageData } from "../test-fixtures";
import { painters } from "./painters";

beforeEach(stubImageData);
afterEach(() => vi.unstubAllGlobals());

function finish<Result>(steps: Generator<unknown, Result>) {
  let count = 0;
  let step = steps.next();
  while (!step.done) {
    count += 1;
    step = steps.next();
  }
  return { count, result: step.value };
}

it("模様を描く間、操作に応えられるよう 1 行ごとに区切る", () => {
  expect(finish(painters.dial()).count).toBe(512);
  expect(finish(painters.braid()).count).toBe(512);
  expect(finish(painters.wood()).count).toBe(768);
});

// 起毛は canvas の線で描くので、ブラウザーの中でしか確かめられない。
it.each(["dial", "braid", "wood"] as const)(
  "端末側で描く模様 (%s) は、先に見せる縮小画像と同じ絵になる",
  async (painter) => {
    expect.hasAssertions();
    const painted: Record<string, ImageData> = finish<
      Record<string, ImageData>
    >(painters[painter]()).result;
    for (const [name, { data, width, height }] of Object.entries(painted)) {
      const url = Object.entries(urls).find(([known]) => known === name)?.[1];
      // oxlint-disable-next-line no-await-in-loop -- 1 枚ずつ比べる。
      const file = await readFile(path.resolve("public", `.${url}`));
      // oxlint-disable-next-line no-await-in-loop -- 1 枚ずつ比べる。
      const preview = await sharp(file)
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      // oxlint-disable-next-line no-await-in-loop -- 1 枚ずつ比べる。
      const reduced = await sharp(Buffer.from(data.buffer), {
        raw: { width, height, channels: 4 },
      })
        .removeAlpha()
        .resize({ width: preview.info.width })
        .raw()
        .toBuffer();
      expect(reduced).toHaveLength(preview.data.length);
      const gaps = Array.from(reduced, (value, index) =>
        Math.abs(value - (preview.data[index] ?? 0))
      );
      expect(Math.max(...gaps)).toBeLessThanOrEqual(1);
    }
  }
);
