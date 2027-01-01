import {
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  DataTexture,
  LinearFilter,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PlaneGeometry,
  Points,
  RGBAFormat,
  ShaderMaterial,
  SrcAlphaFactor,
  Vector2,
} from "three";
import { clamp, palette, rng, smoothstep } from "../../kit";
import type { DemoModule, DemoParams } from "../../types";

const SIZE = 24;
const PARTICLES = 150;
const PANEL_WIDTH = 8.6;
const LEAF_Y = 3.05;
const FIRE_Y = -0.05;

/** 葉の形の被覆率（0〜1）と葉脈。u, v は -1〜1。 */
function leafCoverage(u: number, v: number) {
  const x = u * 1.3;
  const y = v * 1.18;
  const width = 0.55 * Math.sqrt(Math.max(0, 1 - y * y)) * (1 - 0.25 * y);
  const edge = width - Math.abs(x);
  const vein = Math.abs(x) < 0.05 && y > -0.95 ? 1 : 0;
  return { alpha: smoothstep(-0.04, 0.04, edge), vein };
}

/** 3 通りの葉の画像：透明部分が黒のストレート / 色を広げたストレート / 乗算済み。 */
function leafTextures() {
  const straightBlack = new Uint8Array(SIZE * SIZE * 4);
  const straightBleed = new Uint8Array(SIZE * SIZE * 4);
  const premultiplied = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const u = ((x + 0.5) / SIZE) * 2 - 1;
      const v = ((y + 0.5) / SIZE) * 2 - 1;
      const { alpha, vein } = leafCoverage(u, v);
      const green = [0.3 + vein * 0.18, 0.6 + vein * 0.14, 0.24 + vein * 0.12];
      const index = (y * SIZE + x) * 4;
      for (let channel = 0; channel < 3; channel++) {
        const value = clamp(green[channel] ?? 0);
        straightBlack[index + channel] = alpha > 0.001 ? value * 255 : 0;
        straightBleed[index + channel] = value * 255;
        premultiplied[index + channel] = value * alpha * 255;
      }
      straightBlack[index + 3] = alpha * 255;
      straightBleed[index + 3] = alpha * 255;
      premultiplied[index + 3] = alpha * 255;
    }
  }
  const make = (data: Uint8Array) => {
    const texture = new DataTexture(data, SIZE, SIZE, RGBAFormat);
    texture.magFilter = LinearFilter;
    texture.minFilter = LinearFilter;
    texture.needsUpdate = true;
    return texture;
  };
  return {
    straightBlack: make(straightBlack),
    straightBleed: make(straightBleed),
    premultiplied: make(premultiplied),
  };
}

const describe = (params: DemoParams) => {
  if (params["zoom"] === true) {
    return "縁の画素は、葉の画素と透明な画素の中間の値になる。透明な画素の色が黒いと、その黒が混ざって縁が暗くなる。";
  }
  const flame = Number(params["flame"]);
  if (flame < 0.15) {
    return "炎の不透明度は 0。乗算済みなら色だけを足せるので光って見え、ストレートでは色に 0 が掛かって消える。";
  }
  if (flame > 0.85) {
    return "炎の不透明度を 1 にすると、どちらの合成でも奥の壁を隠す。乗算済みとストレートの差は小さくなる。";
  }
  return "不透明度を上げるほど、炎は光を足すだけでなく奥の壁も隠すようになる。乗算済みなら、この間を連続して変えられる。";
};

/** 背景のパネル。上は空、下は石の壁。 */
const panel = (fragment: string) =>
  new ShaderMaterial({
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec2 vPlane;
      void main() {
        vUv = uv;
        vPlane = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying vec2 vPlane;
      void main() {
        ${fragment}
        gl_FragColor = vec4(color, 1.0);
      }
    `,
  });

export const demo: DemoModule = {
  alt: "乗算済みアルファのデモ。上の段は、同じ小さな葉の画像を大きく拡大したもの。色と不透明度を別々に持つ（ストレート）画像で、透明な部分の色が黒いと、補間で縁に黒い線が出る。あらかじめ色に不透明度を掛けておく（乗算済み）と、縁に線が出ない。下の段は、光る炎から暗い煙へ変わる粒子を 2 つの合成方法で描いたもの。乗算済みなら炎を加算で、煙を半透明で、1 回の描画で表せる。",
  camera: { position: [0, 1.95, 13.5], target: [0, 1.95, 0], fov: 25 },
  studio: { floor: false },
  controls: [
    {
      type: "range",
      key: "flame",
      label: "炎の不透明度",
      min: 0,
      max: 1,
      step: 0.01,
      value: 0,
      hint: "粒子の色は変えず、書き出すアルファだけを変えます。煙の不透明度は 1 のままです。",
    },
    { type: "toggle", key: "zoom", label: "葉をさらに拡大", value: false },
  ],
  legend: [
    { color: palette.amber, label: "炎（若い粒子）" },
    { color: palette.muted, label: "煙（年を取った粒子、不透明度 1）" },
  ],
  setup(context) {
    const { scene, params, renderer } = context;
    const textures = leafTextures();
    for (const texture of Object.values(textures)) {
      context.track(texture);
    }
    const sky = new Mesh(
      new PlaneGeometry(PANEL_WIDTH, 2.1),
      panel(
        /* glsl */ `vec3 color = mix(vec3(0.93, 0.92, 0.86), vec3(0.62, 0.78, 0.94), vUv.y);`
      )
    );
    sky.position.set(0, LEAF_Y, -0.2);
    const wall = new Mesh(
      new PlaneGeometry(PANEL_WIDTH, 2.35),
      panel(/* glsl */ `
        vec2 q = vPlane / vec2(0.62, 0.29);
        q.x += 0.5 * mod(floor(q.y), 2.0);
        vec2 edge = min(fract(q), 1.0 - fract(q)) * vec2(0.62, 0.29);
        float joint = 1.0 - smoothstep(0.012, 0.022, min(edge.x, edge.y));
        float tone = 0.4 + 0.07 * fract(sin(dot(floor(q), vec2(12.9898, 78.233))) * 43758.5453);
        vec3 color = mix(vec3(1.0, 0.94, 0.88) * tone, vec3(0.2, 0.19, 0.18), joint);
      `)
    );
    wall.position.set(0, FIRE_Y + 1.02, -0.2);
    scene.add(sky, wall);

    const zoom = { value: 1 };
    const leaf = (map: DataTexture, premultiplied: boolean) =>
      new ShaderMaterial({
        uniforms: { uMap: { value: map }, uZoom: zoom },
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          uniform float uZoom;
          void main() {
            // 拡大するときは、葉の右の縁を中心に寄せる
            vec2 focus = mix(vec2(0.5), vec2(0.71, 0.5), step(1.5, uZoom));
            vUv = (uv - 0.5) / uZoom + focus;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform sampler2D uMap;
          varying vec2 vUv;
          void main() {
            gl_FragColor = texture2D(uMap, vUv);
          }
        `,
        transparent: true,
        depthWrite: false,
        blending: CustomBlending,
        blendSrc: premultiplied ? OneFactor : SrcAlphaFactor,
        blendDst: OneMinusSrcAlphaFactor,
      });
    const leaves = [
      {
        material: leaf(textures.straightBlack, false),
        title: "ストレート（透明部分が黒）",
        short: "透明部分が黒",
      },
      {
        material: leaf(textures.straightBleed, false),
        title: "ストレート（葉の色を外へ広げた）",
        short: "色を広げた",
      },
      {
        material: leaf(textures.premultiplied, true),
        title: "乗算済みアルファ",
        short: "乗算済み",
      },
    ];
    for (const [index, { material, title, short }] of leaves.entries()) {
      const x = (index - 1) * 2.8;
      const mesh = new Mesh(new PlaneGeometry(1.95, 1.95), material);
      mesh.position.set(x, LEAF_Y, -0.1);
      const label = context.label(title, { size: "md", short });
      label.position.set(x, LEAF_Y + 1.25, -0.1);
      scene.add(mesh, label);
    }

    // 炎から煙へ変わる粒子。同じ粒子を 2 つの合成方法で並べて描く
    const random = rng(4);
    const positions = new Float32Array(PARTICLES * 3);
    const colors = new Float32Array(PARTICLES * 4);
    const sizes = new Float32Array(PARTICLES);
    const ages = Float32Array.from({ length: PARTICLES }, () => random());
    const seeds = Float32Array.from({ length: PARTICLES }, () => random());
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(positions, 3));
    geometry.setAttribute("tint", new BufferAttribute(colors, 4));
    geometry.setAttribute("size", new BufferAttribute(sizes, 1));
    const height = { value: 1 };
    const buffer = new Vector2();
    context.onResize(() => {
      height.value = renderer.getDrawingBufferSize(buffer).y;
    });
    const fire = (premultiplied: boolean) =>
      new ShaderMaterial({
        uniforms: { uHeight: height },
        defines: premultiplied ? { PREMULTIPLIED: "" } : {},
        vertexShader: /* glsl */ `
          attribute vec4 tint;
          attribute float size;
          uniform float uHeight;
          varying vec4 vTint;
          void main() {
            vTint = tint;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            gl_Position = projectionMatrix * mv;
            gl_PointSize = size * uHeight * 0.5 * projectionMatrix[1][1] / -mv.z;
          }
        `,
        fragmentShader: /* glsl */ `
          varying vec4 vTint;
          void main() {
            float d = min(length(gl_PointCoord - 0.5) * 2.0, 1.0);
            float coverage = (1.0 - d * d) * (1.0 - d * d);
            float alpha = vTint.a * coverage;
            #ifdef PREMULTIPLIED
            // 色には粒の形だけを掛ける。アルファが 0 でも色は残る
            gl_FragColor = vec4(vTint.rgb * coverage, alpha);
            #else
            gl_FragColor = vec4(vTint.rgb, alpha);
            #endif
          }
        `,
        transparent: true,
        depthWrite: false,
        blending: CustomBlending,
        blendSrc: premultiplied ? OneFactor : SrcAlphaFactor,
        blendDst: OneMinusSrcAlphaFactor,
      });
    const fires = [
      { premultiplied: false, x: -2.1, title: "ストレートで合成" },
      { premultiplied: true, x: 2.1, title: "乗算済みで合成" },
    ];
    for (const { premultiplied, x, title } of fires) {
      const particles = new Points(geometry, fire(premultiplied));
      particles.frustumCulled = false;
      particles.position.set(x, FIRE_Y + 0.12, 0);
      const label = context.label(title, { size: "md" });
      label.position.set(x, FIRE_Y - 0.4, 0);
      scene.add(particles, label);
    }

    return {
      update({ dt }) {
        zoom.value = params["zoom"] === true ? 3.2 : 1;
        const flame = Number(params["flame"]);
        for (let index = 0; index < PARTICLES; index++) {
          const age = ((ages[index] ?? 0) + dt / 2.4) % 1;
          ages[index] = age;
          const seed = seeds[index] ?? 0;
          const smoke = smoothstep(0.36, 0.66, age);
          // 炎は上へ行くほど細くまとまり、煙になると広がる
          const spread =
            0.26 * Math.max(0, 1 - age * 1.8) + 0.08 + 0.62 * age * smoke;
          positions[index * 3] =
            Math.sin(seed * 40 + age * 4) * spread * (0.3 + seed * 0.7);
          positions[index * 3 + 1] = age * (1.45 + seed * 0.4);
          const fade =
            smoothstep(0, 0.06, age) * (1 - smoothstep(0.72, 1, age));
          const soot = 0.08 + 0.17 * seed;
          colors[index * 4] = (0.3 * (1 - smoke) + soot * smoke) * fade;
          colors[index * 4 + 1] = (0.11 * (1 - smoke) + soot * smoke) * fade;
          colors[index * 4 + 2] = (0.03 * (1 - smoke) + soot * smoke) * fade;
          colors[index * 4 + 3] = (flame * (1 - smoke) + smoke) * fade;
          sizes[index] = 0.36 + smoke * 0.5 * age;
        }
        for (const name of ["position", "tint", "size"]) {
          const attribute = geometry.getAttribute(name);
          attribute.needsUpdate = true;
        }
        context.caption(describe(params));
      },
    };
  },
};
