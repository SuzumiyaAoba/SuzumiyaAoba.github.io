import { Group, PerspectiveCamera, Vector2 } from "three";
import type { Vector3 } from "three";
import { fixedStep, palette } from "./kit";
import { autopilot, COURSE, IDLE, Player } from "./platformer";
import type { Block, Input, Route } from "./platformer";
import {
  cameraFrame,
  courseView,
  duskBackdrop,
  playerView,
} from "./platformer-view";
import type { DemoContext } from "./types";

/** 計算の刻み（秒）。 */
const STEP = 1 / 120;
/** ここより下へ落ちたら、直前に立っていた足場へ戻す。 */
const FALL_LIMIT = -9;

const JUMP_KEYS = ["Space", "ArrowUp", "KeyW"];
const LEFT_KEYS = ["ArrowLeft", "KeyA"];
const RIGHT_KEYS = ["ArrowRight", "KeyD"];
const GAME_KEYS = new Set([...JUMP_KEYS, ...LEFT_KEYS, ...RIGHT_KEYS]);

/**
 * キーボード入力（←→ / A D と スペース / ↑ / W）。
 * 描画面を選んでいるあいだだけ受け取り、ページのスクロールには渡さない。
 */
function keyboard(canvas: HTMLCanvasElement) {
  const keys = new Set<string>();
  let pressed = false;
  canvas.tabIndex = 0;
  const down = (event: KeyboardEvent) => {
    if (
      !GAME_KEYS.has(event.code) ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    if (!keys.has(event.code) && JUMP_KEYS.includes(event.code)) {
      pressed = true;
    }
    keys.add(event.code);
  };
  const up = (event: KeyboardEvent) => {
    keys.delete(event.code);
  };
  const release = () => keys.clear();
  canvas.addEventListener("keydown", down);
  canvas.addEventListener("keyup", up);
  canvas.addEventListener("blur", release);
  const held = (codes: readonly string[]) =>
    codes.some((code) => keys.has(code));
  return {
    read(): Input {
      const result = {
        move: (held(RIGHT_KEYS) ? 1 : 0) - (held(LEFT_KEYS) ? 1 : 0),
        jumpPressed: pressed,
        jumpHeld: held(JUMP_KEYS),
      };
      pressed = false;
      return result;
    },
    active: () => pressed || keys.size > 0,
    dispose() {
      canvas.tabIndex = -1;
      canvas.removeEventListener("keydown", down);
      canvas.removeEventListener("keyup", up);
      canvas.removeEventListener("blur", release);
    },
  };
}

/** キーボードで操作できるデモに出す案内。 */
export const KEYBOARD_HINT =
  "描画面をクリックすると、←→ で移動、スペースでジャンプできます。操作しないあいだは自動で走ります。";

/** ゲームカメラの設定：z = 14 から -Z を向く縦 40° の透視カメラ。 */
const DISTANCE = 14;
const FOV = 40;
const ASPECT = 16 / 9;
const HALF_HEIGHT = DISTANCE * Math.tan((FOV * Math.PI) / 360);

export const GAME_VIEW = {
  distance: DISTANCE,
  halfHeight: HALF_HEIGHT,
  halfWidth: HALF_HEIGHT * ASPECT,
} as const;

/** 描画面の幅がこれより狭いときは、小窓を大きめに取る。 */
const NARROW_VIEW = 520;
const INSET_MARGIN = 12;

/**
 * もう 1 台のカメラの映像を、画面左上の小窓に描く（下の隅は数値とグラフが使う）。
 * beforeInset には、小窓を描く直前に true、全体を描く直前に false を渡す。
 */
export function pictureInPicture(
  context: DemoContext,
  view: PerspectiveCamera,
  options: { title: string; beforeInset?: (inset: boolean) => void }
) {
  const { renderer, scene, camera } = context;
  const { title, beforeInset } = options;
  const frame = document.createElement("div");
  frame.className = "keyword-stage-inset";
  frame.dataset["side"] = "left";
  frame.textContent = title;
  context.overlay(frame);
  const { fov } = view;
  /** 縦の視野角は決めたまま、横長の画面に合わせる。縦長の画面では、左右の範囲を保つ。 */
  const fit = (aspect: number) => {
    const half = Math.tan((fov * Math.PI) / 360) * Math.max(1, ASPECT / aspect);
    view.fov = (Math.atan(half) * 360) / Math.PI;
    view.aspect = aspect;
    view.updateProjectionMatrix();
  };
  fit(ASPECT);
  const size = new Vector2();
  let frameWidth = 0;
  let full = false;
  context.setRender(() => {
    renderer.getSize(size);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, size.x, size.y);
    if (full) {
      fit(size.x / size.y);
      beforeInset?.(true);
      renderer.render(scene, view);
      beforeInset?.(false);
      return;
    }
    fit(ASPECT);
    beforeInset?.(false);
    renderer.render(scene, camera);
    const width = Math.round(size.x * (size.x < NARROW_VIEW ? 0.4 : 0.3));
    const height = Math.round(width / ASPECT);
    if (width !== frameWidth) {
      frameWidth = width;
      frame.style.setProperty("--inset-width", `${width}px`);
    }
    const x = INSET_MARGIN;
    const y = size.y - height - INSET_MARGIN;
    beforeInset?.(true);
    renderer.setScissorTest(true);
    renderer.setScissor(x, y, width, height);
    renderer.setViewport(x, y, width, height);
    renderer.render(scene, view);
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, size.x, size.y);
    beforeInset?.(false);
  });
  /** 小窓をやめて、その映像を画面全体に描く。 */
  const setFull = (next: boolean) => {
    full = next;
    frame.hidden = next;
  };
  const setTitle = (next: string) => {
    frame.textContent = next;
  };
  return { setFull, setTitle };
}

/**
 * 横スクロールの場面一式。プレイヤーの操作（自動・キーボード）、
 * ゲームカメラ、その映る範囲を示す枠、小窓をまとめて用意する。
 */
export function sideScroller(
  context: DemoContext,
  options: {
    route?: Route;
    blocks?: readonly Block[];
    /** 草と土の足場として描くもの。省略すると blocks をすべて描く。 */
    visible?: readonly Block[];
    /** 夕景の背景を置き、地面を崖として画面の下まで伸ばすか（既定 true）。 */
    outdoor?: boolean;
    /** キーボードで操作できるか（既定 true）。 */
    playable?: boolean;
    beforeInset?: (inset: boolean) => void;
  } = {}
) {
  const { scene, canvas } = context;
  const blocks = options.blocks ?? COURSE;
  const world = new Group();
  scene.add(world);
  const outdoor = options.outdoor ?? true;
  if (outdoor) {
    duskBackdrop(context, world);
  }
  courseView(context, options.visible ?? blocks, world, outdoor);
  const player = new Player(blocks, new Vector2(0, 0));
  const avatar = playerView(palette.amber);
  world.add(avatar);
  const auto = autopilot(player, options.route);
  const keys = (options.playable ?? true) ? keyboard(canvas) : undefined;
  const game = new PerspectiveCamera(FOV, ASPECT, 0.1, 200);
  const frame = cameraFrame(world, palette.ink);
  const inset = pictureInPicture(context, game, {
    title: "ゲームの画面",
    beforeInset: (drawing) => {
      frame.visible = !drawing;
      options.beforeInset?.(drawing);
    },
  });

  const run = fixedStep(STEP);
  const safe = new Vector2();
  /** 描画に使う、刻みのあいだを補間した位置。 */
  const shown = new Vector2();
  let manual = 0;
  let observer = 0;

  const advance = () => {
    const pressed = keys?.active() ?? false;
    const input = keys?.read() ?? IDLE;
    manual = pressed ? 3 : Math.max(0, manual - STEP);
    player.update(STEP, manual > 0 ? input : auto(STEP), {
      coyote: 0.1,
      buffer: 0.1,
    });
    if (player.onGround) {
      safe.copy(player.position);
    } else if (player.position.y < FALL_LIMIT) {
      player.place(safe.setY(safe.y + 0.2));
    }
  };

  /** 時間を進め、プレイヤーを描く位置を返す。 */
  const step = (dt: number) => {
    const alpha = run(dt, advance);
    player.at(alpha, shown);
    avatar.update(player, dt, alpha);
    return shown;
  };

  /** ゲームカメラの中心を決める。観察用の視点は、それをゆっくり追う（世界の方を動かす）。 */
  const look = (center: Vector2, dt: number, shake?: Vector3) => {
    observer += (center.x - observer) * (1 - Math.exp(-3 * dt));
    world.position.x = -observer;
    const x = center.x + (shake?.x ?? 0);
    const y = center.y + (shake?.y ?? 0);
    const roll = shake?.z ?? 0;
    game.position.set(x - observer, y, DISTANCE);
    game.rotation.set(0, 0, roll);
    frame.set(new Vector2(x, y), GAME_VIEW.halfWidth, HALF_HEIGHT, roll);
  };

  return {
    world,
    player,
    game,
    frame,
    inset,
    step,
    look,
    isManual: () => manual > 0,
    dispose: () => keys?.dispose(),
  };
}
