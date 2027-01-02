/**
 * 生成元: src/foundation/shared/ui/audio/scene/texture-sources/
 * 再生成: npm run build:audio-textures（初回は npx playwright install chromium）
 * 検証: npm run check:audio-textures（ブラウザー不要）
 * 別の Chromium を使う場合: AUDIO_TEXTURE_BROWSER=/path/to/chromium
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { z } from "zod";

// 端末側で描き直す模様は、描き終わるまでの間だけ使うので、この幅まで縮めて配る。
const previewWidth = 128;

const root = path.resolve(import.meta.dirname, "..");
const sceneDirectory = path.join(root, "src/foundation/shared/ui/audio/scene");
const manifestPath = path.join(sceneDirectory, "audio-textures.json");
const outputDirectory = path.join(root, "public/assets/audio/textures");
const publicPath = "/assets/audio/textures";

/** @param {Buffer} content 名前に付ける要約を求めるファイルの中身。 */
function shortDigest(content) {
  return createHash("sha256").update(content).digest("hex").slice(0, 12);
}

async function hashSources() {
  const generators = await readdir(
    path.join(sceneDirectory, "texture-sources")
  );
  const files = [
    ...generators
      .filter((file) => !file.endsWith(".test.ts"))
      .toSorted()
      .map((file) => `texture-sources/${file}`),
    "hd-800s-grille-layout.ts",
    "value-noise.ts",
  ];
  const sources = await Promise.all(
    files.map(async (file) => await readFile(path.join(sceneDirectory, file)))
  );
  const hash = createHash("sha256");
  for (const [index, source] of sources.entries()) {
    hash.update(files[index] ?? "");
    hash.update(source);
  }
  return hash.digest("hex");
}

/** @param {string} sourceHash 今の生成元から求めた要約。 */
async function checkTextures(sourceHash) {
  const manifest = z
    .object({ sourceHash: z.string(), urls: z.record(z.string(), z.string()) })
    .parse(JSON.parse(await readFile(manifestPath, "utf-8")));
  if (manifest.sourceHash !== sourceHash) {
    throw new Error(
      "Audio textures are stale. Run npm run build:audio-textures."
    );
  }
  await Promise.all(
    Object.entries(manifest.urls).map(async ([name, url]) => {
      const image = await readFile(path.join(root, "public", url));
      if (url !== `${publicPath}/${name}.${shortDigest(image)}.webp`) {
        throw new Error(`Audio texture is modified: ${url}`);
      }
    })
  );
  console.log("Audio textures are up to date.");
}

async function captureTextures() {
  const { createServer } = await import("vite");
  const { chromium } = await import("playwright");
  const server = await createServer({
    configFile: false,
    root,
    plugins: [
      {
        name: "audio-texture-generator-entry",
        configureServer(vite) {
          vite.middlewares.use((request, response, next) => {
            if (request.url !== "/") {
              next();
              return;
            }
            // Next.js の作業ツリーには Vite 用 index.html がない。
            response.setHeader("Content-Type", "text/html; charset=utf-8");
            response.end(
              "<!doctype html><html><head><title>Audio textures</title></head><body></body></html>"
            );
          });
        },
      },
    ],
    server: { host: "127.0.0.1", port: 0, strictPort: true },
  });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({
      headless: true,
      ...(process.env["AUDIO_TEXTURE_BROWSER"]
        ? { executablePath: process.env["AUDIO_TEXTURE_BROWSER"] }
        : {}),
    });
    const page = await browser.newPage();
    const url = server.resolvedUrls?.local[0];
    if (!url) {
      throw new Error("Cannot start the audio texture generator.");
    }
    await page.goto(url);
    return await page.evaluate(async () => {
      const { captureAudioTextures } =
        await import("../src/foundation/shared/ui/audio/scene/texture-sources/catalog.ts");
      return captureAudioTextures();
    });
  } finally {
    await browser?.close();
    await server.close();
  }
}

/** @param {{ name: string; painted: boolean; png: string }} texture 描いた模様。png は base64。 */
async function encodeTexture({ name, painted, png }) {
  const source = sharp(Buffer.from(png, "base64")).removeAlpha();
  const image = painted ? source.resize({ width: previewWidth }) : source;
  const [pixels, content] = await Promise.all([
    image.clone().raw().toBuffer(),
    image.clone().webp({ lossless: true, effort: 6 }).toBuffer(),
  ]);
  const decoded = await sharp(content).removeAlpha().raw().toBuffer();
  if (!pixels.equals(decoded)) {
    throw new Error(`Audio texture compression changed the pixels: ${name}`);
  }
  return { name, content, file: `${name}.${shortDigest(content)}.webp` };
}

/** @param {string} sourceHash 今の生成元から求めた要約。 */
async function buildTextures(sourceHash) {
  const captured = await captureTextures();
  const images = await Promise.all(captured.map(encodeTexture));
  images.sort((a, b) => a.name.localeCompare(b.name, "en"));
  await mkdir(outputDirectory, { recursive: true });
  await Promise.all(
    images.map(async ({ content, file }) => {
      await writeFile(path.join(outputDirectory, file), content);
    })
  );
  const files = new Set(images.map(({ file }) => file));
  const outdated = (await readdir(outputDirectory)).filter(
    (file) => /\.[a-f0-9]{12}\.(?:png|webp)$/u.test(file) && !files.has(file)
  );
  await Promise.all(
    outdated.map(async (file) => {
      await unlink(path.join(outputDirectory, file));
    })
  );
  const urls = Object.fromEntries(
    images.map(({ name, file }) => [name, `${publicPath}/${file}`])
  );
  await writeFile(
    manifestPath,
    `${JSON.stringify({ sourceHash, urls }, null, 2)}\n`
  );
  const bytes = images.reduce((sum, { content }) => sum + content.length, 0);
  console.log(
    `Generated ${images.length} audio textures (${Math.round(bytes / 1024)} KiB).`
  );
}

const run = process.argv.includes("--check") ? checkTextures : buildTextures;
await run(await hashSources());
