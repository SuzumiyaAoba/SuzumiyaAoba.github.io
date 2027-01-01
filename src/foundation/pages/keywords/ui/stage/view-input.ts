import { Spherical, TOUCH } from "three";
import type { PerspectiveCamera } from "three";
import type { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { clamp } from "./kit";

/** 矢印キーを 1 回押したときに、視点を回す角度（ラジアン）。 */
const TURN = Math.PI / 36;
/** 真上では左右の向きが決まらないので、その手前で止める（ラジアン）。 */
const POLE = 0.01;
/** 矢印キーごとの、横と縦に回す角度。 */
const TURNS = new Map<string, readonly [theta: number, phi: number]>([
  ["ArrowLeft", [-TURN, 0]],
  ["ArrowRight", [TURN, 0]],
  ["ArrowUp", [0, -TURN]],
  ["ArrowDown", [0, TURN]],
]);

/**
 * マウスのドラッグ以外で、視点を動かす操作を受け付ける。
 * 1 本指のスクロールと普通のホイールはページに渡し、2 本指・Ctrl（⌘）+ ホイール・矢印キーを使う。
 * 返す関数で、受け付けをやめる。
 */
export function viewInput(
  canvas: HTMLCanvasElement,
  camera: PerspectiveCamera,
  controls: OrbitControls,
  onMove: () => void
) {
  controls.touches = { ONE: null, TWO: TOUCH.DOLLY_ROTATE };
  canvas.tabIndex = 0;

  /** 指で触れている間だけ、ピンチでの拡大を許す。許したままだと、ホイールがページに届かない。 */
  const onPointerDown = (event: PointerEvent) => {
    controls.enableZoom = event.pointerType === "touch";
  };
  const onPointerUp = () => {
    controls.enableZoom = false;
  };

  const onWheel = (event: WheelEvent) => {
    // トラックパッドのピンチは、Ctrl を押したホイールとして届く
    if (!(event.ctrlKey || event.metaKey)) {
      return;
    }
    event.preventDefault();
    const offset = camera.position.clone().sub(controls.target);
    offset.setLength(
      clamp(
        offset.length() * Math.exp(event.deltaY * 0.004),
        controls.minDistance,
        controls.maxDistance
      )
    );
    camera.position.copy(controls.target).add(offset);
    onMove();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const turn = TURNS.get(event.key);
    const isShortcut =
      event.ctrlKey || event.metaKey || event.altKey || event.shiftKey;
    if (!turn || isShortcut) {
      return;
    }
    event.preventDefault();
    const [theta, phi] = turn;
    const offset = camera.position.clone().sub(controls.target);
    const angles = new Spherical().setFromVector3(offset);
    angles.theta += theta;
    angles.phi = clamp(angles.phi + phi, POLE, controls.maxPolarAngle);
    camera.position.copy(controls.target).add(offset.setFromSpherical(angles));
    onMove();
  };

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerUp);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  canvas.addEventListener("keydown", onKeyDown);
  return () => {
    canvas.removeAttribute("tabindex");
    canvas.removeEventListener("pointerdown", onPointerDown);
    canvas.removeEventListener("pointerup", onPointerUp);
    canvas.removeEventListener("pointercancel", onPointerUp);
    canvas.removeEventListener("wheel", onWheel);
    canvas.removeEventListener("keydown", onKeyDown);
  };
}
