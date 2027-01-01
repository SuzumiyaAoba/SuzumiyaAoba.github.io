import {
  AdditiveBlending,
  Color,
  DoubleSide,
  HalfFloatType,
  LinearFilter,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderTarget,
} from "three";
import type { MeshStandardMaterial } from "three";
import type { DemoContext } from "./types";
import type { WaterShape } from "./water";

/** 空気から水へ入るときの、屈折率の比。 */
const AIR_TO_WATER = 1 / 1.33;
/** 底より広い水面を通った光も届くので、格子は底よりこの倍率だけ広く取る。 */
const MARGIN = 1.35;

/** 光の向き incident が、法線 normal の水面で曲がった向き（スネルの法則）。 */
export function refractDown(incident: Vector3, normal: Vector3) {
  const cosine = -normal.dot(incident);
  const inside = 1 - AIR_TO_WATER ** 2 * (1 - cosine * cosine);
  return incident
    .clone()
    .multiplyScalar(AIR_TO_WATER)
    .addScaledVector(
      normal,
      AIR_TO_WATER * cosine - Math.sqrt(Math.max(inside, 0))
    );
}

/**
 * 水面の格子の 1 マスを光の束とみなし、屈折した先（底）へ頂点を移して描く。
 * 狭い面積に集まるほど明るく、広がるほど暗い（面積の比 = 明るさ）。
 */
const causticVertex = (shape: WaterShape) => /* glsl */ `
  uniform vec3 uLight;
  uniform float uDepth;
  uniform vec2 uHalf;
  varying vec2 vFlat;
  varying vec2 vBent;
  ${shape.glsl}
  vec2 reachFloor(vec3 origin, vec3 normal) {
    vec3 ray = refract(uLight, normal, ${AIR_TO_WATER.toFixed(4)});
    return origin.xz + ray.xz * ((-uDepth - origin.y) / ray.y);
  }
  void main() {
    vec2 rest = position.xz;
    float foam;
    vec3 surface = vec3(rest.x, 0.0, rest.y) + seaOffset(rest);
    vec3 normal = seaNormal(rest, foam);
    // 波がなければ届いた場所と、実際に届く場所
    vFlat = reachFloor(vec3(rest.x, 0.0, rest.y), vec3(0.0, 1.0, 0.0));
    vBent = reachFloor(surface, normal);
    gl_Position = vec4(vBent.x / uHalf.x, -vBent.y / uHalf.y, 0.0, 1.0);
  }
`;

const causticFragment = /* glsl */ `
  varying vec2 vFlat;
  varying vec2 vBent;
  float area(vec2 p) {
    vec2 across = dFdx(p);
    vec2 down = dFdy(p);
    return abs(across.x * down.y - across.y * down.x);
  }
  void main() {
    gl_FragColor = vec4(vec3(min(area(vFlat) / max(area(vBent), 1e-7), 8.0)), 1.0);
  }
`;

/** 底や水中の物を照らす光の強さ。uMethod は 0 = 屈折を計算、1 = 模様を流す、2 = なし。 */
const causticLight = /* glsl */ `
  uniform sampler2D uCaustic;
  uniform vec3 uInside; // 平らな水面で曲がったあとの光の向き
  uniform vec2 uHalf;
  uniform float uFloor;
  uniform float uSurface;
  uniform float uMethod;
  uniform float uClock;
  varying vec3 vCausticPoint;
  vec2 netPoint(vec2 cell) {
    return fract(sin(vec2(dot(cell, vec2(127.1, 311.7)), dot(cell, vec2(269.5, 183.3)))) * 43758.5453);
  }
  /** くり返しのない網目模様。いちばん近い 2 点への距離の差が小さい所が、線になる。 */
  float net(vec2 p) {
    vec2 cell = floor(p);
    float nearest = 8.0;
    float second = 8.0;
    for (int j = -1; j <= 1; j++) {
      for (int i = -1; i <= 1; i++) {
        vec2 corner = cell + vec2(float(i), float(j));
        float d = distance(corner + 0.1 + 0.8 * netPoint(corner), p);
        if (d < nearest) { second = nearest; nearest = d; }
        else if (d < second) { second = d; }
      }
    }
    return 1.0 - smoothstep(0.0, 0.45, second - nearest);
  }
  float causticAt(vec3 point) {
    if (uMethod > 1.5 || point.y > uSurface) { return 1.0; }
    // 光の向きに沿って底まで延ばした点で、模様を読む。どんな形の物にも同じ光が落ちる
    vec2 onFloor = point.xz + uInside.xz * ((uFloor - point.y) / uInside.y);
    if (uMethod < 0.5) {
      return texture2D(uCaustic, vec2(onFloor.x, -onFloor.y) / (2.0 * uHalf) + 0.5).r;
    }
    vec2 bend = 0.12 * sin(onFloor.yx * 2.3 + uClock * vec2(0.9, 1.1));
    float a = net((onFloor + bend) * 1.5 + uClock * vec2(0.22, 0.1));
    float b = net((onFloor - bend) * 1.9 + 7.0 - uClock * vec2(0.12, 0.2));
    return 0.35 + 3.6 * min(a, b);
  }
`;

/** 水面で曲がった光が底に集まる模様（コースティクス）を、毎フレーム画像に描く。 */
export function causticMap(
  context: DemoContext,
  options: {
    shape: WaterShape;
    /** 底の大きさ（m）。中心は原点。 */
    width: number;
    length: number;
    /** 底の高さ。 */
    floor: number;
    /** 画像と格子の、横の細かさ。 */
    resolution?: number;
  }
) {
  const { renderer } = context;
  const { shape, width, length } = options;
  const resolution = options.resolution ?? 512;
  const rows = Math.round((resolution * length) / width);
  const target = context.track(
    new WebGLRenderTarget(resolution, rows, {
      type: HalfFloatType,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      depthBuffer: false,
      samples: 4,
    })
  );
  const light = new Vector3(0, -1, 0);
  const uniforms = {
    ...shape.uniforms,
    uLight: { value: light },
    uDepth: { value: 1 },
    uHalf: { value: new Vector2(width / 2, length / 2) },
    uCaustic: { value: target.texture },
    uInside: { value: new Vector3(0, -1, 0) },
    uFloor: { value: options.floor },
    uSurface: { value: options.floor + 1 },
    uMethod: { value: 0 },
    uClock: { value: 0 },
  };
  const geometry = context.track(
    new PlaneGeometry(width * MARGIN, length * MARGIN, resolution, rows)
  );
  geometry.rotateX(-Math.PI / 2);
  const mesh = new Mesh(
    geometry,
    context.track(
      new ShaderMaterial({
        uniforms,
        vertexShader: causticVertex(shape),
        fragmentShader: causticFragment,
        blending: AdditiveBlending,
        // 光の束は交差すると裏返る。裏向きも描かないと、焦点より深い所の光が抜ける
        side: DoubleSide,
        depthTest: false,
        depthWrite: false,
        transparent: true,
      })
    )
  );
  mesh.frustumCulled = false;
  const scene = new Scene();
  scene.add(mesh);
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const background = new Color();

  return {
    uniforms,
    /** 太陽の光が進む向き（空気中）と、水の深さを決める。 */
    set(direction: Vector3, depth: number) {
      light.copy(direction).normalize();
      uniforms.uDepth.value = depth;
      uniforms.uSurface.value = options.floor + depth;
      uniforms.uInside.value.copy(refractDown(light, new Vector3(0, 1, 0)));
    },
    render() {
      renderer.getClearColor(background);
      const alpha = renderer.getClearAlpha();
      renderer.setRenderTarget(target);
      renderer.setClearColor(0x00_00_00, 1);
      renderer.clear();
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      renderer.setClearColor(background, alpha);
    },
    /** マテリアルに当たる直射光の強さを、コースティクスの明るさに置き換える。 */
    receive<T extends MeshStandardMaterial>(material: T) {
      material.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, uniforms);
        shader.vertexShader = shader.vertexShader
          .replace(
            "#include <common>",
            "#include <common>\nvarying vec3 vCausticPoint;"
          )
          .replace(
            "#include <project_vertex>",
            "#include <project_vertex>\nvCausticPoint = (modelMatrix * vec4(transformed, 1.0)).xyz;"
          );
        shader.fragmentShader = shader.fragmentShader
          .replace("#include <common>", `#include <common>\n${causticLight}`)
          .replace(
            "#include <lights_fragment_end>",
            `#include <lights_fragment_end>
            float caustic = causticAt(vCausticPoint);
            reflectedLight.directDiffuse *= caustic;
            reflectedLight.directSpecular *= caustic;`
          );
      };
      material.customProgramCacheKey = () => "caustic-receiver";
      return material;
    },
  };
}
