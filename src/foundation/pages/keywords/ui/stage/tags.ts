import { Vector3 } from "three";
import type { CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";
import type { DemoContext } from "./types";

/** 上下に積んだ札の間に空ける隙間（px）。 */
const GAP = 2;
/** 横から近づく札が、重なる前に動き始める距離（px）。 */
const LEAD = 16;
/** 札が動く速さ（1/秒）。 */
const EASE = 14;

type Tag = {
  object: CSS2DObject;
  /** 最後に大きさを測ったときの文字。 */
  text: string;
  width: number;
  height: number;
  /** 画面の上での中心（px）。y は下向き。 */
  x: number;
  y: number;
  /** 持ち上げたい量と、今の量（px）。 */
  goal: number;
  lift: number;
};

const toTag = (object: CSS2DObject): Tag => ({
  object,
  text: "",
  width: 0,
  height: 0,
  x: 0,
  y: 0,
  goal: 0,
  lift: 0,
});

const isShown = ({ object }: Tag) =>
  object.visible && object.element.hidden === false;

/** tag が、下にある札 below と重なりそうなときに、その上へ出るまで持ち上げる。 */
function rise(tag: Tag, below: Tag) {
  const reachX = (tag.width + below.width) / 2 + LEAD;
  const reachY = (tag.height + below.height) / 2 + GAP;
  const above = below.y - below.goal - (tag.y - tag.goal);
  if (Math.abs(tag.x - below.x) < reachX && Math.abs(above) < reachY) {
    tag.goal += reachY - above;
  }
}

/**
 * 動く札が重なったら、画面で上にある方を持ち上げて、どちらも読めるようにする。
 * fixed は、動かさずに避ける札。返す関数を、毎フレーム、位置を決めた後に呼ぶ。
 */
export function stackTags(
  { camera, size }: DemoContext,
  moving: readonly CSS2DObject[],
  fixed: readonly CSS2DObject[] = []
) {
  const movers = moving.map(toTag);
  const anchors = fixed.map(toTag);
  const point = new Vector3();

  const measure = (tag: Tag) => {
    const { element } = tag.object;
    const text = element.textContent ?? "";
    if (text !== tag.text || tag.width === 0) {
      tag.text = text;
      tag.width = element.offsetWidth;
      tag.height = element.offsetHeight;
    }
    tag.object.getWorldPosition(point).project(camera);
    tag.x = ((point.x + 1) / 2) * size.x;
    tag.y = ((1 - point.y) / 2) * size.y;
    tag.goal = 0;
  };

  return (dt: number) => {
    const settled = anchors.filter(isShown);
    const waiting = movers.filter(isShown);
    for (const tag of [...settled, ...waiting]) {
      measure(tag);
    }
    const ease = 1 - Math.exp(-EASE * dt);
    // 低い所の札から決めて、上の札をその上へ積む
    for (const tag of waiting.toSorted((a, b) => b.y - a.y)) {
      for (const below of settled.toSorted(
        (a, b) => b.y - b.goal - (a.y - a.goal)
      )) {
        rise(tag, below);
      }
      settled.push(tag);
      tag.lift += (tag.goal - tag.lift) * ease;
      tag.object.center.y = 0.5 + tag.lift / Math.max(1, tag.height);
    }
  };
}
