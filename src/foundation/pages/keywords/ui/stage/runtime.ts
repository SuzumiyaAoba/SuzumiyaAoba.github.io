import {
  ACESFilmicToneMapping,
  Color,
  DirectionalLight,
  Fog,
  HemisphereLight,
  InstancedMesh,
  Mesh,
  PCFShadowMap,
  PerspectiveCamera,
  Plane,
  PlaneGeometry,
  PMREMGenerator,
  Raycaster,
  Scene,
  ShaderMaterial,
  ShadowMaterial,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import type { Object3D, Texture } from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import {
  CSS2DObject,
  CSS2DRenderer,
} from "three/addons/renderers/CSS2DRenderer.js";
import { clamp, disposeObject, gradientBackdrop, palette } from "./kit";
import type {
  DemoContext,
  DemoInstance,
  DemoModule,
  DemoParams,
  Vec3,
} from "./types";
import { viewInput } from "./view-input";

type StageCallbacks = {
  onReadout: (values: readonly (readonly [string, string])[]) => void;
  onCaption: (text: string) => void;
  onParam: (key: string, value: number | boolean | string) => void;
};

/** 描画面がこの幅（px）より狭いと、ラベルを short に切り替える。 */
const NARROW_STAGE = 520;

/** 親までさかのぼって、どこも非表示になっていないか。 */
function isShown(object: Object3D) {
  let current: Object3D | null = object;
  while (current) {
    if (!current.visible) {
      return false;
    }
    current = current.parent;
  }
  return true;
}

export type StageHandle = {
  setPlaying: (playing: boolean) => void;
  setActive: (active: boolean) => void;
  setParam: (key: string, value: number | boolean | string) => void;
  action: (key: string) => void;
  resetCamera: () => void;
  restart: () => void;
  dispose: () => void;
};

/** 描画面と、その上や下に置く要素。 */
type StageElements = {
  /** 描画面の大きさを決める枠。 */
  container: HTMLElement;
  canvas: HTMLCanvasElement;
  /** 3D ラベルと、描画面に重ねる要素。 */
  labelLayer: HTMLElement;
  /** デモが追加するグラフの置き場所。 */
  hud: HTMLElement;
};

const MAX_DT = 1 / 20;
/** 床のある場面で、視点を下げられる高さの下限（m）。 */
const MIN_EYE_HEIGHT = 0.15;
const READOUT_INTERVAL = 120;
/** 各デモの構図を決めたときの縦横比。これより縦長の画面では視野を縦に広げる。 */
const DESIGN_ASPECT = 16 / 9;

/** 距離で消えていく方眼の床。 */
function gridFloor() {
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uColor: { value: new Color(palette.muted) },
      uFade: { value: 11 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vWorld;
      uniform vec3 uColor;
      uniform float uFade;
      float gridLine(vec2 p, float scale) {
        vec2 coord = p / scale;
        vec2 derivative = fwidth(coord);
        vec2 g = abs(fract(coord - 0.5) - 0.5) / derivative;
        return 1.0 - min(min(g.x, g.y), 1.0);
      }
      void main() {
        float minor = gridLine(vWorld.xz, 0.5) * 0.12;
        float major = gridLine(vWorld.xz, 2.0) * 0.28;
        float fade = 1.0 - smoothstep(uFade * 0.35, uFade, length(vWorld.xz));
        float alpha = max(minor, major) * fade;
        if (alpha < 0.003) discard;
        gl_FragColor = vec4(uColor, alpha);
        #include <colorspace_fragment>
      }
    `,
  });
  const mesh = new Mesh(new PlaneGeometry(60, 60), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.renderOrder = -1;
  return mesh;
}

const toVector = (value: Vec3 | undefined, fallback: Vec3) =>
  new Vector3(...(value ?? fallback));

/** 左右が切れないように、縦長の画面で縦の視野角（度）を広げる。 */
const fitFov = (fov: number, aspect: number) => {
  if (aspect >= DESIGN_ASPECT) {
    return fov;
  }
  const half = Math.tan((fov * Math.PI) / 360) * (DESIGN_ASPECT / aspect);
  return (Math.atan(half) * 360) / Math.PI;
};

export function createStage(
  { container, canvas, labelLayer, hud }: StageElements,
  demo: DemoModule,
  params: DemoParams,
  callbacks: StageCallbacks
): StageHandle {
  const renderer = new WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;

  const labels = new CSS2DRenderer({ element: labelLayer });
  const overlayRoot = document.createElement("div");
  overlayRoot.className = "keyword-stage-overlay-slot";
  labelLayer.append(overlayRoot);

  const scene = new Scene();
  const cameraOptions = demo.camera ?? { position: [4, 3, 6] as const };
  const designFov = cameraOptions.fov ?? 40;
  const camera = new PerspectiveCamera(designFov, 1, 0.05, 200);
  const initialPosition = toVector(cameraOptions.position, [4, 3, 6]);
  const initialTarget = toVector(cameraOptions.target, [0, 0.5, 0]);
  camera.position.copy(initialPosition);

  const disposables: { dispose: () => void }[] = [];
  const track = <T extends { dispose: () => void }>(resource: T) => {
    disposables.push(resource);
    return resource;
  };

  const studioOptions = typeof demo.studio === "object" ? demo.studio : {};
  const studio = demo.studio === false ? undefined : studioOptions;
  let environment: Texture | undefined;
  if (studio) {
    const background = studio.background ?? palette.background;
    scene.background = track(
      gradientBackdrop([
        [0, palette.backgroundTop],
        [0.55, background],
      ])
    );
    if (studio.fog ?? true) {
      scene.fog = new Fog(background, 14, 34);
    }
    const pmrem = new PMREMGenerator(renderer);
    environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
    scene.environment = environment;
    scene.environmentIntensity = 0.25;
    const hemisphere = new HemisphereLight("#e9e5df", "#1f1d1b", 0.55);
    const key = new DirectionalLight("#fff4e6", 1.6);
    key.position.set(5, 9, 4);
    key.castShadow = studio.shadows ?? true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -8;
    key.shadow.camera.right = 8;
    key.shadow.camera.top = 8;
    key.shadow.camera.bottom = -8;
    key.shadow.camera.far = 30;
    key.shadow.bias = -0.0004;
    key.shadow.normalBias = 0.02;
    key.shadow.radius = 4;
    const rim = new DirectionalLight(palette.ink, 0.9);
    rim.position.set(-6, 4, -7);
    scene.add(hemisphere, key, rim);
    if (studio.floor ?? true) {
      const shadowCatcher = new Mesh(
        new PlaneGeometry(60, 60),
        new ShadowMaterial({ opacity: 0.32 })
      );
      shadowCatcher.rotation.x = -Math.PI / 2;
      shadowCatcher.position.y = -0.001;
      shadowCatcher.receiveShadow = true;
      scene.add(shadowCatcher, gridFloor());
    }
  } else {
    scene.background = new Color(palette.background);
  }

  const orbit = cameraOptions.orbit ?? true;
  const controls = new OrbitControls(camera, canvas);
  controls.target.copy(initialTarget);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.enableZoom = false;
  controls.enablePan = false;
  controls.minDistance = 1;
  controls.maxDistance = 40;
  controls.enabled = orbit;
  controls.autoRotate = (cameraOptions.autoRotate ?? 0) !== 0;
  controls.autoRotateSpeed = (cameraOptions.autoRotate ?? 0) / 6;
  controls.update();
  const hasFloor = studio !== undefined && (studio.floor ?? true);
  /** 床のある場面では、視点が床の下へ回り込まないようにする。 */
  const keepAboveFloor = () => {
    if (!hasFloor) {
      return;
    }
    const lowest = Math.min(MIN_EYE_HEIGHT, initialPosition.y);
    const distance = camera.position.distanceTo(controls.target);
    controls.maxPolarAngle = Math.acos(
      clamp((lowest - controls.target.y) / distance, -1, 1)
    );
  };
  let needsRender = true;
  const goHome = () => {
    camera.position.copy(initialPosition);
    controls.target.copy(initialTarget);
    controls.update();
    needsRender = true;
  };
  // 縦のスクロールはページに渡す。視点を動かさない場面では、ページの拡大も渡す
  canvas.style.touchAction = orbit ? "pan-y" : "pan-y pinch-zoom";
  const stopViewInput = orbit
    ? viewInput(canvas, camera, controls, () => {
        needsRender = true;
      })
    : undefined;

  const size = new Vector2(1, 1);
  const pointer = { ndc: new Vector2(), inside: false, down: false };
  const readouts = new Map<string, string>();
  const resizeHandlers: ((width: number, height: number) => void)[] = [];
  let customRender: (() => void) | null = null;

  const raycaster = new Raycaster();
  const hoverRaycaster = new Raycaster();
  const hoverPlane = new Plane();
  type Draggable = {
    object: Object3D;
    normal: Vector3 | "view";
    origin: Vec3 | undefined;
    clamp: ((position: Vector3) => unknown) | undefined;
    onDrag: ((position: Vector3) => unknown) | undefined;
  };
  const draggables: Draggable[] = [];
  type Picker = {
    handler: (point: Vector3) => void;
    normal: Vector3;
    origin: Vector3;
  };
  const pickers: Picker[] = [];

  const context: DemoContext = {
    scene,
    camera,
    renderer,
    canvas,
    params,
    pointer,
    size,
    readout: (label, value) => {
      if (value === "") {
        readouts.delete(label);
      } else {
        readouts.set(label, value);
      }
    },
    caption: (text) => callbacks.onCaption(text),
    setAutoRotate: (enabled) => {
      controls.autoRotate = enabled && (cameraOptions.autoRotate ?? 0) !== 0;
    },
    setView: (position, target) => {
      initialPosition.set(...position);
      initialTarget.set(...target);
      goHome();
    },
    setParam: (key, value) => {
      params[key] = value;
      callbacks.onParam(key, value);
      needsRender = true;
    },
    label: (text, options = {}) => {
      const element = document.createElement("div");
      element.className = "keyword-stage-label";
      element.dataset["tone"] = options.tone ?? "strong";
      element.dataset["size"] = options.size ?? "sm";
      const setColor = (color: string) => {
        element.style.setProperty("--label-color", color);
      };
      if (options.color) {
        setColor(options.color);
      }
      const object = new CSS2DObject(element);
      let full = text;
      let { short } = options;
      const refresh = () => {
        const next =
          size.x < NARROW_STAGE && short !== undefined ? short : full;
        if (element.textContent !== next) {
          element.textContent = next;
        }
        element.hidden = next === "";
      };
      refresh();
      resizeHandlers.push(refresh);
      const setText = (next: string, nextShort?: string) => {
        full = next;
        short = nextShort;
        refresh();
      };
      return Object.assign(object, { setText, setColor });
    },
    hud: (element) => {
      hud.append(element);
    },
    overlay: (element) => {
      overlayRoot.append(element);
    },
    setRender: (render) => {
      customRender = render;
    },
    onResize: (handler) => {
      resizeHandlers.push(handler);
    },
    draggable: (object, options) => {
      draggables.push({
        object,
        normal:
          options.normal === "view"
            ? "view"
            : toVector(options.normal, [0, 1, 0]).normalize(),
        origin: options.origin,
        clamp: options.clamp,
        onDrag: options.onDrag,
      });
    },
    onPick: (handler, plane = {}) => {
      pickers.push({
        handler,
        normal: toVector(plane.normal, [0, 1, 0]).normalize(),
        origin: toVector(plane.origin, [0, 0, 0]),
      });
    },
    pointerOnPlane: (options = {}, target = new Vector3()) => {
      if (!pointer.inside) {
        return null;
      }
      hoverRaycaster.setFromCamera(pointer.ndc, camera);
      hoverPlane.setFromNormalAndCoplanarPoint(
        toVector(options.normal, [0, 1, 0]).normalize(),
        toVector(options.origin, [0, 0, 0])
      );
      return hoverRaycaster.ray.intersectPlane(hoverPlane, target);
    },
    track,
  };

  let composer: EffectComposer | undefined;
  if (demo.bloom) {
    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(
      new UnrealBloomPass(
        new Vector2(256, 256),
        demo.bloom.strength ?? 0.8,
        demo.bloom.radius ?? 0.5,
        demo.bloom.threshold ?? 0.2
      )
    );
    composer.addPass(new OutputPass());
    track(composer);
  }

  /**
   * デモの物を場面に足す。
   * InstancedMesh を包む球は、最初に描くときに 1 度だけ計算される。そのあと個体を動かすと、
   * 見えている物まで画面の外と判定されて消えるので、判定せずにいつも描く。
   */
  const setUpDemo = () => {
    const created = demo.setup(context);
    scene.traverse((object) => {
      if (object instanceof InstancedMesh) {
        object.frustumCulled = false;
      }
    });
    return created;
  };

  const baseChildren = scene.children.length;
  const baseDisposables = disposables.length;
  let instance: DemoInstance = setUpDemo();
  let time = 0;
  let previous = 0;
  let frame = 0;
  let playing = true;
  let active = false;
  let lastReadout = 0;
  let disposed = false;

  const render = () => {
    if (customRender) {
      customRender();
    } else if (composer) {
      composer.render();
    } else {
      renderer.render(scene, camera);
    }
    labels.render(scene, camera);
  };

  const flushReadouts = (timestamp: number) => {
    if (timestamp - lastReadout < READOUT_INTERVAL) {
      return;
    }
    lastReadout = timestamp;
    callbacks.onReadout([...readouts.entries()]);
  };

  const tick = (timestamp: number) => {
    if (disposed || !active) {
      return;
    }
    frame = requestAnimationFrame(tick);
    const dt =
      previous === 0 ? 1 / 60 : Math.min(MAX_DT, (timestamp - previous) / 1000);
    previous = timestamp;
    keepAboveFloor();
    // 一時停止中は、自動回転も進めない
    const moved = controls.update(playing ? dt : 0);
    if (playing) {
      time += dt;
      instance.update({ time, dt });
      needsRender = true;
    } else if (needsRender) {
      instance.update({ time, dt: 0 });
    }
    if (needsRender || moved) {
      render();
      needsRender = false;
    }
    flushReadouts(timestamp);
  };

  const start = () => {
    cancelAnimationFrame(frame);
    previous = 0;
    if (active && !disposed) {
      frame = requestAnimationFrame(tick);
    }
  };

  controls.addEventListener("change", () => {
    needsRender = true;
  });

  const applySize = () => {
    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    size.set(width, height);
    renderer.setSize(width, height, false);
    composer?.setPixelRatio(renderer.getPixelRatio());
    composer?.setSize(width, height);
    labels.setSize(width, height);
    camera.aspect = width / height;
    camera.fov = fitFov(designFov, camera.aspect);
    camera.updateProjectionMatrix();
    for (const handler of resizeHandlers) {
      handler(width, height);
    }
    needsRender = true;
  };
  const resizeObserver = new ResizeObserver(() => {
    // 隠れていて大きさがない間は、前の大きさのまま残す
    if (container.clientWidth === 0 || container.clientHeight === 0) {
      return;
    }
    applySize();
    // 大きさを変えると描画面は消える。空のまま画面に出ないように、ここで描き直す
    instance.update({ time, dt: 0 });
    render();
    needsRender = false;
  });
  resizeObserver.observe(container);
  // 最初の update より前には描かない。法線を update で計算する形は、法線のないまま
  // 描くと、平らな陰影のシェーダーが作られて、そのまま使われ続ける
  applySize();

  // ---- ポインター操作 ----
  const plane = new Plane();
  const hit = new Vector3();
  let dragging: Draggable | undefined;
  let downAt: { x: number; y: number } | undefined;

  const updatePointer = (event: PointerEvent) => {
    const rect = canvas.getBoundingClientRect();
    pointer.ndc.set(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
    raycaster.setFromCamera(pointer.ndc, camera);
    // 小窓に写さない物は別の層にある。カメラに見える層は、すべてつかめるようにする
    raycaster.layers.mask = camera.layers.mask;
  };

  const findDraggable = () => {
    // 隠してある物は、線の上にあってもつかめないようにする
    const shown = draggables.filter((item) => isShown(item.object));
    if (shown.length === 0) {
      return;
    }
    const first = raycaster
      .intersectObjects(
        shown.map((item) => item.object),
        true
      )
      .find(({ object }) => isShown(object));
    if (!first) {
      return;
    }
    return shown.find((item) => {
      let current: Object3D | null = first.object;
      while (current) {
        if (current === item.object) {
          return true;
        }
        current = current.parent;
      }
      return false;
    });
  };

  const onPointerDown = (event: PointerEvent) => {
    // 2 本目の指は視点の操作に使う。1 本目を離しても、押したことにしない
    if (!event.isPrimary) {
      downAt = undefined;
      return;
    }
    updatePointer(event);
    pointer.down = true;
    pointer.inside = true;
    needsRender = true;
    downAt = { x: event.clientX, y: event.clientY };
    const target = findDraggable();
    if (target) {
      dragging = target;
      controls.enabled = false;
      canvas.setPointerCapture(event.pointerId);
      const origin = target.origin
        ? new Vector3(...target.origin)
        : target.object.getWorldPosition(new Vector3());
      const normal =
        target.normal === "view"
          ? camera.getWorldDirection(new Vector3())
          : target.normal;
      plane.setFromNormalAndCoplanarPoint(normal, origin);
      canvas.style.cursor = "grabbing";
    }
  };

  /** つかめる物の上か、押せる場所があるかを示すカーソル。 */
  const hoverCursor = () => {
    if (findDraggable()) {
      return "grab";
    }
    return pickers.length > 0 ? "crosshair" : "";
  };

  const onPointerMove = (event: PointerEvent) => {
    if (!event.isPrimary) {
      return;
    }
    updatePointer(event);
    pointer.inside = true;
    needsRender = true;
    if (dragging) {
      if (raycaster.ray.intersectPlane(plane, hit)) {
        const local = dragging.object.parent
          ? dragging.object.parent.worldToLocal(hit.clone())
          : hit.clone();
        dragging.clamp?.(local);
        dragging.object.position.copy(local);
        dragging.onDrag?.(local);
        needsRender = true;
      }
      return;
    }
    if (event.pointerType === "mouse") {
      canvas.style.cursor = hoverCursor();
    }
  };

  /** つかんでいた物を放す。つかんでいなければ false を返す。 */
  const release = () => {
    pointer.down = false;
    if (!dragging) {
      return false;
    }
    dragging = undefined;
    downAt = undefined;
    controls.enabled = orbit;
    canvas.style.cursor = "";
    return true;
  };

  const onPointerUp = (event: PointerEvent) => {
    if (!event.isPrimary || release()) {
      return;
    }
    const moved = downAt
      ? Math.hypot(event.clientX - downAt.x, event.clientY - downAt.y)
      : 99;
    downAt = undefined;
    if (moved > 5 || pickers.length === 0) {
      return;
    }
    updatePointer(event);
    for (const picker of pickers) {
      plane.setFromNormalAndCoplanarPoint(picker.normal, picker.origin);
      if (raycaster.ray.intersectPlane(plane, hit)) {
        picker.handler(hit.clone());
        needsRender = true;
      }
    }
  };

  /** ブラウザが操作を引き取ったとき。押したことにはしない。 */
  const onPointerCancel = (event: PointerEvent) => {
    if (event.isPrimary) {
      release();
      downAt = undefined;
    }
  };

  const onPointerLeave = () => {
    pointer.inside = false;
    needsRender = true;
  };

  /** 物をつかむ指と、視点を動かす 2 本の指を、ページのスクロールに取られないようにする。 */
  const onTouch = (event: TouchEvent) => {
    const isView = orbit && event.touches.length > 1;
    if ((dragging || isView) && event.cancelable) {
      event.preventDefault();
    }
  };

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerCancel);
  canvas.addEventListener("pointerleave", onPointerLeave);
  canvas.addEventListener("touchstart", onTouch, { passive: false });
  canvas.addEventListener("touchmove", onTouch, { passive: false });

  const teardownInstance = () => {
    instance.dispose?.();
  };

  instance.update({ time: 0, dt: 0 });
  render();

  return {
    setPlaying: (next) => {
      playing = next;
      needsRender = true;
    },
    setActive: (next) => {
      active = next;
      start();
    },
    setParam: (key, value) => {
      params[key] = value;
      instance.change?.(key, value);
      needsRender = true;
    },
    action: (key) => {
      instance.action?.(key);
      needsRender = true;
    },
    resetCamera: goHome,
    restart: () => {
      time = 0;
      teardownInstance();
      // 以前のシーン要素を片付けてから作り直す。
      const keep = new Set(scene.children.slice(0, baseChildren));
      const added = scene.children.filter((child) => !keep.has(child));
      for (const child of added) {
        scene.remove(child);
        disposeObject(child);
      }
      for (const resource of disposables.splice(baseDisposables)) {
        resource.dispose();
      }
      hud.replaceChildren();
      overlayRoot.replaceChildren();
      draggables.length = 0;
      pickers.length = 0;
      resizeHandlers.length = 0;
      customRender = null;
      readouts.clear();
      // デモが前に変えた視野や位置のずれを、開いたときの値に戻す
      camera.fov = designFov;
      camera.zoom = 1;
      camera.clearViewOffset();
      instance = setUpDemo();
      applySize();
      instance.update({ time: 0, dt: 0 });
      needsRender = true;
      if (!active) {
        render();
      }
    },
    dispose: () => {
      disposed = true;
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerCancel);
      canvas.removeEventListener("pointerleave", onPointerLeave);
      canvas.removeEventListener("touchstart", onTouch);
      canvas.removeEventListener("touchmove", onTouch);
      stopViewInput?.();
      teardownInstance();
      controls.dispose();
      disposeObject(scene);
      for (const resource of disposables) {
        resource.dispose();
      }
      environment?.dispose();
      labelLayer.replaceChildren();
      hud.replaceChildren();
      renderer.dispose();
      // 取り上げられた後に重ねて手放すと、警告が出る
      if (!renderer.getContext().isContextLost()) {
        renderer.forceContextLoss();
      }
    },
  };
}
