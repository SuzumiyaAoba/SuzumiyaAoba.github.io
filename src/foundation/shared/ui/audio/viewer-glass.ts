import {
  Color,
  HalfFloatType,
  InstancedMesh,
  LinearMipmapLinearFilter,
  LinearSRGBColorSpace,
  Mesh,
  MeshPhysicalMaterial,
  PerspectiveCamera,
  Scene,
  ShaderChunk,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
} from "three";
import type { Box3, Material, Object3D, WebGLRenderer } from "three";
import { isShownThroughGlass, sealedColorOf } from "./scene/glass-visibility";
import { deviceOf } from "./viewer-device";

// ガラスが画面いっぱいに写るときも、印字が読める解像度を保ちつつ
// GPU メモリーの使用量を制限する。
const pixelBudget = 2_000_000;
// 屈折とぼかしで範囲の外を参照しても、端の色が伸びないだけの余白。
const marginPixels = 16;
// 視点を動かすたびに GPU の領域を確保し直さないよう、大きさを粗く刻む。
const sizeStep = 128;

/** ガラス越しに見える部品と、背後の画像に描く複製。 */
type Backdrop = { part: Mesh; copy: Mesh };

/** 1 台の機器にあるガラスをまとめたもの。背後の画像は 1 枚で足りる。 */
type Glass = {
  meshes: Mesh[];
  /** 奥のふさがった窓で、部品を描かない所に置く色。 */
  sealedColor: number | undefined;
  thickness: number;
  target: WebGLRenderTarget;
  /** 背後の部品と照明だけを並べた場面。 */
  scene: Scene;
  backdrops: Backdrop[];
  camera: PerspectiveCamera;
  /** 切り出す範囲。画面の左下を原点とし、画面全体を 1 とする。 */
  region: Vector4;
  /** 画面全体を描いた場合の画素数。ぼかしの強さを切り出す範囲に左右させない。 */
  fullSize: Vector2;
};
type Bounds = {
  left: number;
  right: number;
  bottom: number;
  top: number;
  nearest: number;
};

function isMesh(part: Object3D): part is Mesh {
  return part instanceof Mesh;
}

function isLight(part: Object3D) {
  return "isLight" in part;
}

function materialsOf(part: Mesh) {
  return Array.isArray(part.material) ? part.material : [part.material];
}

function glassMaterialOf(part: Mesh) {
  return part.material instanceof MeshPhysicalMaterial
    ? part.material
    : undefined;
}

/** clone が引き継がない、シェーダーの指定と書き換えも写す。 */
function copyMaterial(material: Material) {
  const copy = material.clone();
  copy.defines = { ...material.defines };
  copy.onBeforeCompile = (shader, renderer) => {
    material.onBeforeCompile(shader, renderer);
  };
  copy.customProgramCacheKey = () => material.customProgramCacheKey();
  return copy;
}

/**
 * three.js の透過は、ガラスが 1 枚でもあると全部品を画面全体へもう一度描く。
 * その処理を止め、切り出した範囲だけを描いた画像を同じ計算式で屈折させる。
 */
function takeOverTransmission(material: MeshPhysicalMaterial, glass: Glass) {
  const uniforms = {
    transmission: { value: material.transmission },
    thickness: { value: material.thickness },
    attenuationDistance: { value: material.attenuationDistance },
    attenuationColor: { value: material.attenuationColor },
    transmissionSamplerMap: { value: glass.target.texture },
    transmissionSamplerSize: { value: glass.fullSize },
    audioGlassRegion: { value: glass.region },
  };
  material.transmission = 0;
  material.defines = { ...material.defines, USE_TRANSMISSION: "" };
  material.customProgramCacheKey = () => "audio-glass";
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <transmission_pars_fragment>",
      `uniform vec4 audioGlassRegion;
${ShaderChunk.transmission_pars_fragment.replace(
  "textureBicubic( transmissionSamplerMap, fragCoord.xy, lod )",
  "textureBicubic( transmissionSamplerMap, ( fragCoord.xy - audioGlassRegion.xy ) / audioGlassRegion.zw, lod )"
)}`
    );
  };
}

/** 箱の 8 つの角を、index で 1 つずつ取り出す。 */
function setCorner(corner: Vector3, { min, max }: Box3, index: number) {
  return corner.set(
    index % 2 === 0 ? min.x : max.x,
    index % 4 < 2 ? min.y : max.y,
    index < 4 ? min.z : max.z
  );
}

/** ガラスが画面を覆う範囲を画素で返す。カメラの背後にかかるときは画面全体とする。 */
function screenBounds(
  meshes: readonly Mesh[],
  camera: PerspectiveCamera,
  size: Vector2
): Bounds {
  const bounds = {
    left: Infinity,
    right: -Infinity,
    bottom: Infinity,
    top: -Infinity,
    nearest: Infinity,
  };
  const corner = new Vector3();
  for (const mesh of meshes) {
    if (!mesh.geometry.boundingBox) {
      mesh.geometry.computeBoundingBox();
    }
    const box = mesh.geometry.boundingBox;
    if (!box) {
      continue;
    }
    for (let index = 0; index < 8; index += 1) {
      setCorner(corner, box, index)
        .applyMatrix4(mesh.matrixWorld)
        .applyMatrix4(camera.matrixWorldInverse);
      const depth = -corner.z;
      if (depth <= camera.near) {
        return {
          left: 0,
          right: size.x,
          bottom: 0,
          top: size.y,
          nearest: camera.near,
        };
      }
      corner.applyMatrix4(camera.projectionMatrix);
      const x = ((corner.x + 1) / 2) * size.x;
      const y = ((corner.y + 1) / 2) * size.y;
      bounds.left = Math.min(bounds.left, x);
      bounds.right = Math.max(bounds.right, x);
      bounds.bottom = Math.min(bounds.bottom, y);
      bounds.top = Math.max(bounds.top, y);
      bounds.nearest = Math.min(bounds.nearest, depth);
    }
  }
  return bounds;
}

function createGlass(): Glass {
  const scene = new Scene();
  scene.matrixWorldAutoUpdate = false;
  return {
    meshes: [],
    sealedColor: undefined,
    thickness: 0,
    target: new WebGLRenderTarget(1, 1, {
      generateMipmaps: true,
      type: HalfFloatType,
      minFilter: LinearMipmapLinearFilter,
      colorSpace: LinearSRGBColorSpace,
      samples: 4,
      resolveDepthBuffer: false,
      storeMultisampledDepthBuffer: false,
    }),
    scene,
    backdrops: [],
    camera: new PerspectiveCamera(),
    region: new Vector4(0, 0, 1, 1),
    fullSize: new Vector2(1, 1),
  };
}

/** ガラスの背後を、ガラスが写る範囲に限って描く。 */
export function createViewerGlass(scene: Scene, root: Object3D) {
  const glasses = new Map<Object3D, Glass>();
  const owners = new Map<Material, Glass>();
  const copies = new Map<Material, Material>();
  const viewport = new Vector2();
  const clearColor = new Color();

  const register = (part: Mesh, material: MeshPhysicalMaterial) => {
    // ガラス越しに見えるのは、同じ筐体に収まる部品だけになる。
    const device = deviceOf(part, root);
    const glass = glasses.get(device) ?? createGlass();
    glass.sealedColor ??= sealedColorOf(material);
    glass.thickness = Math.max(glass.thickness, material.thickness);
    takeOverTransmission(material, glass);
    glasses.set(device, glass);
    owners.set(material, glass);
    return glass;
  };

  /**
   * 背後の画像専用の材質。画面とは出力の色空間が異なり、同じ材質を使い回すと
   * three.js が描画のたびにシェーダーを選び直す。
   */
  const backdropMaterial = (material: Material) => {
    const copy = copies.get(material) ?? copyMaterial(material);
    copies.set(material, copy);
    return copy;
  };

  const createBackdrop = (part: Mesh): Backdrop => {
    const copy = part.clone(false);
    copy.material = Array.isArray(part.material)
      ? part.material.map(backdropMaterial)
      : backdropMaterial(part.material);
    if (part instanceof InstancedMesh && copy instanceof InstancedMesh) {
      // 同じ形を並べた部品の置き場所も、元の部品と同じものを GPU で共有する。
      copy.instanceMatrix = part.instanceMatrix;
    }
    // 背後の画像は照明と同じ通常のレイヤーで描く。
    copy.layers.set(0);
    return { part, copy };
  };

  /** ガラスの背後に描く部品。写る部品に印のない機器では、不透明なものをすべて描く。 */
  const partsBehind = (device: Object3D) => {
    const parts: Mesh[] = [];
    device.traverseVisible((part) => {
      if (
        isMesh(part) &&
        materialsOf(part).every(
          (material) => !material.transparent && !owners.has(material)
        )
      ) {
        parts.push(part);
      }
    });
    const marked = parts.filter(isShownThroughGlass);
    return marked.length > 0 ? marked : parts;
  };

  /** 範囲とバッファーの大きさを視点に合わせる。画面の外なら false を返す。 */
  const frame = (glass: Glass, camera: PerspectiveCamera) => {
    const bounds = screenBounds(glass.meshes, camera, viewport);
    const focalLength = (camera.projectionMatrix.elements[5] * viewport.y) / 2;
    const margin =
      marginPixels + (glass.thickness * focalLength) / bounds.nearest;
    const left = Math.max(0, bounds.left - margin);
    const right = Math.min(viewport.x, bounds.right + margin);
    const bottom = Math.max(0, bounds.bottom - margin);
    const top = Math.min(viewport.y, bounds.top + margin);
    if (right <= left || top <= bottom) {
      return false;
    }
    const scale = Math.min(
      1,
      Math.sqrt(pixelBudget / ((right - left) * (top - bottom)))
    );
    const { fullSize, region, target } = glass;
    fullSize.copy(viewport).multiplyScalar(scale).floor();
    const width = Math.min(
      fullSize.x,
      Math.ceil(((right - left) * scale) / sizeStep) * sizeStep
    );
    const height = Math.min(
      fullSize.y,
      Math.ceil(((top - bottom) * scale) / sizeStep) * sizeStep
    );
    target.setSize(width, height);
    const x = Math.min(Math.floor(left * scale), fullSize.x - width);
    const y = Math.min(Math.floor(bottom * scale), fullSize.y - height);
    region.set(
      x / fullSize.x,
      y / fullSize.y,
      width / fullSize.x,
      height / fullSize.y
    );
    glass.camera.copy(camera, false);
    glass.camera.setViewOffset(
      fullSize.x,
      fullSize.y,
      x,
      fullSize.y - y - height,
      width,
      height
    );
    return true;
  };

  const withTarget = <T>(
    renderer: WebGLRenderer,
    glass: Glass,
    draw: () => T
  ) => {
    const target = renderer.getRenderTarget();
    const alpha = renderer.getClearAlpha();
    renderer.getClearColor(clearColor);
    renderer.setRenderTarget(glass.target);
    if (glass.sealedColor === undefined) {
      // 背景が透明な画面では、three.js の透過と同じ半透明の白を背後に置く。
      renderer.setClearColor(0xff_ff_ff, 0.5);
    } else {
      renderer.setClearColor(glass.sealedColor, 1);
    }
    try {
      return draw();
    } finally {
      renderer.setRenderTarget(target);
      renderer.setClearColor(clearColor, alpha);
    }
  };

  const visibleGlasses = (
    renderer: WebGLRenderer,
    camera: PerspectiveCamera
  ) => {
    renderer.getDrawingBufferSize(viewport);
    camera.updateMatrixWorld();
    return [...glasses.values()].filter(
      (glass) => glass.meshes.length > 0 && frame(glass, camera)
    );
  };

  return {
    /** 部品の追加や結合の後に、ガラスとその背後の部品を調べ直す。 */
    refresh() {
      for (const glass of glasses.values()) {
        glass.meshes.length = 0;
      }
      root.traverseVisible((part) => {
        const material = isMesh(part) ? glassMaterialOf(part) : undefined;
        if (!isMesh(part) || !material) {
          return;
        }
        const glass =
          material.transmission > 0
            ? register(part, material)
            : owners.get(material);
        glass?.meshes.push(part);
      });
      const lights = scene.children.filter(isLight);
      for (const [device, glass] of glasses) {
        glass.backdrops = partsBehind(device).map(createBackdrop);
        glass.scene.environment = scene.environment;
        glass.scene.environmentIntensity = scene.environmentIntensity;
        // 照明は元の場面と共有するので、親を替える add は使わない。
        glass.scene.children = [
          ...lights,
          ...glass.backdrops.map(({ copy }) => copy),
        ];
      }
    },
    /** 切り出しに使うシェーダーを、最初の描画を止めないよう先に用意する。 */
    async prepare(renderer: WebGLRenderer, camera: PerspectiveCamera) {
      await Promise.all(
        visibleGlasses(renderer, camera).map(async (glass) => {
          await withTarget(
            renderer,
            glass,
            async () => await renderer.compileAsync(glass.scene, glass.camera)
          );
        })
      );
    },
    render(renderer: WebGLRenderer, camera: PerspectiveCamera) {
      for (const glass of visibleGlasses(renderer, camera)) {
        for (const { part, copy } of glass.backdrops) {
          copy.geometry = part.geometry;
        }
        withTarget(renderer, glass, () => {
          renderer.render(glass.scene, glass.camera);
        });
      }
    },
    dispose() {
      for (const glass of glasses.values()) {
        glass.target.dispose();
      }
      for (const copy of copies.values()) {
        copy.dispose();
      }
      glasses.clear();
      owners.clear();
      copies.clear();
    },
  };
}
