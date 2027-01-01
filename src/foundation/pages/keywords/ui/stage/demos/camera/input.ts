import { Group, Vector2, Vector3 } from "three";
import { fixedStep, palette, polyline } from "../../kit";
import { gapCourse, Player } from "../../platformer";
import type { Input } from "../../platformer";
import {
  courseView,
  duskBackdrop,
  FRONT_Z,
  hitboxFrame,
  playerView,
  sideView,
  timelineHud,
} from "../../platformer-view";
import type { DemoModule } from "../../types";

/** 計算の刻み。操作パネルの 10 ms の目盛りを割り切れる長さにする。 */
const STEP = 1 / 200;
// 1 回のジャンプで進む距離（約 4.6 m）と、足場の間隔をそろえてある。
// 着地した瞬間に跳べば次の足場の同じ位置に降り、跳ばなければ足場の端から落ちる。
const PLATFORM = 2.4;
const GAP = 2.2;
const COUNT = 10;
const COURSE_END = (COUNT - 1) * (PLATFORM + GAP) + PLATFORM;
/** 最初のジャンプの踏み切り位置。 */
const TAKEOFF = 0.8;
const START = new Vector2(-1.6, 0);
const FALL_LIMIT = -5;
const TRAIL_LENGTH = 420;

const RUN: Input = { move: 1, jumpPressed: false, jumpHeld: true };

const milliseconds = (value: number) => `${Math.round(value * 1000)} ms`;

/** jumped は直前の着地で跳べたか。まだ着地していなければ null。 */
const describe = (jumped: boolean | null, early: number, buffer: number) => {
  if (jumped === null) {
    return `着地の ${milliseconds(early)} 前にジャンプを押す。押したことは ${milliseconds(buffer)} のあいだ覚えておく。`;
  }
  if (early === 0) {
    return "着地したときに押しているので、入力バッファがなくても跳べる。";
  }
  if (jumped) {
    return `着地の ${milliseconds(early)} 前に押した入力を、入力バッファがまだ覚えている（${milliseconds(buffer)} 以内）ので、着地と同時に跳ぶ。`;
  }
  return buffer === 0
    ? "押したときはまだ空中なので、入力は捨てられる。着地しても跳ばず、足場の端から落ちる。"
    : `着地の ${milliseconds(early)} 前に押した入力を、${milliseconds(buffer)} で忘れてしまった。着地しても跳ばず、足場の端から落ちる。`;
};

/** いまの状態から、何もしないで着地するまでの刻みの数を先に計算する。 */
const stepsToLand = (player: Player) => {
  const ghost = new Player(player.blocks, player.position);
  ghost.velocity.copy(player.velocity);
  ghost.jumped = true;
  for (let step = 1; step < 400; step++) {
    ghost.update(STEP, RUN);
    if (ghost.onGround) {
      return step;
    }
  }
  return Number.POSITIVE_INFINITY;
};

/** 体の中ほどの高さの点。 */
const pointAt = (position: Vector2) =>
  new Vector3(position.x, position.y + 0.5, FRONT_Z);

export const demo: DemoModule = {
  alt: "着地の少し前に押したジャンプを覚えておき、着地した瞬間に跳ばせる入力バッファのデモ。小さな足場が穴をはさんで並び、着地してすぐに跳ばないと端から落ちる。プレイヤーは着地の少し前にボタンを押す。バッファがあれば、覚えておいた入力で着地と同時に跳ぶ。バッファがないと、押したときはまだ空中なので入力が捨てられ、着地しても跳ばずに落ちる。",
  camera: sideView([0, 1.2], 5),
  studio: { floor: false, fog: false },
  controls: [
    {
      type: "range",
      key: "buffer",
      label: "入力バッファ",
      min: 0,
      max: 0.25,
      step: 0.01,
      value: 0.12,
      format: milliseconds,
    },
    {
      type: "range",
      key: "early",
      label: "着地より早く押す時間",
      min: 0,
      max: 0.2,
      step: 0.01,
      value: 0.08,
      format: milliseconds,
    },
    {
      type: "range",
      key: "speed",
      label: "再生の速さ",
      min: 0.1,
      max: 1,
      step: 0.05,
      value: 0.5,
      format: (value) => `${Math.round(value * 100)}%`,
    },
  ],
  legend: [
    { color: palette.sky, label: "入力を覚えているあいだの道すじ" },
    { color: palette.amber, label: "ジャンプを押した瞬間" },
    { color: palette.coral, label: "着地した瞬間" },
  ],
  setup(context) {
    const { scene, params } = context;
    const blocks = gapCourse(COUNT, PLATFORM, GAP);
    const world = new Group();
    scene.add(world);
    duskBackdrop(context, world);
    courseView(context, blocks, world);
    const player = new Player(blocks, START);
    const avatar = playerView(palette.violet);
    const trail = polyline([], palette.ink, { width: 2, opacity: 0.55 });
    const memory = polyline([], palette.sky, { width: 7, opacity: 0.9 });
    world.add(avatar, trail, memory);
    const pressedBox = hitboxFrame(world, palette.amber);
    const landedBox = hitboxFrame(world, palette.coral);
    const timeline = timelineHud(context, {
      title: "ジャンプを押してから着地するまで",
      from: -70,
      to: 290,
      bandColor: palette.sky,
    });

    const run = fixedStep(STEP);
    const points: Vector3[] = [];
    const remembered: Vector3[] = [];
    const shown = new Vector2();
    /** ボタンを押した位置と、着地した位置。 */
    let pressedAt: Vector2 | null = null;
    let landedAt: Vector2 | null = null;
    /** 着地するまでの残りの刻み。落下が始まるまでは分からない。 */
    let remaining = Number.POSITIVE_INFINITY;
    let predicted = false;
    let outcome: boolean | null = null;
    let success = 0;
    let fail = 0;
    let observer = START.x + 2;

    const retry = () => {
      player.place(START);
      points.length = 0;
      remembered.length = 0;
      pressedAt = null;
      landedAt = null;
      remaining = Number.POSITIVE_INFINITY;
      predicted = false;
    };

    /** この刻みでボタンを押すか。 */
    const presses = (early: number) => {
      if (player.onGround) {
        const first =
          pressedAt === null &&
          player.position.x >= TAKEOFF &&
          player.position.x < PLATFORM;
        // 着地した次の刻みで押すのは、着地と同時に押す設定のときだけ
        return first || (early === 0 && remaining === 0);
      }
      if (!predicted && player.velocity.y < 0) {
        predicted = true;
        remaining = stepsToLand(player);
      }
      return early > 0 && remaining === early;
    };
    /** 着地した次の刻みで跳べたかどうかを、結果として数える。 */
    const judge = (jumped: boolean) => {
      remaining = Number.POSITIVE_INFINITY;
      outcome = jumped;
      success += jumped ? 1 : 0;
      fail += jumped ? 0 : 1;
    };
    const advance = () => {
      const early = Math.round(Number(params["early"]) / STEP);
      const buffer = Number(params["buffer"]);
      const waiting = remaining === 0;
      const jumpPressed = presses(early);
      if (jumpPressed && (predicted || waiting)) {
        remembered.length = 0;
        pressedAt = player.position.clone();
        landedAt = waiting ? pressedAt : null;
      }
      const before = player.events.length;
      const wasGround = player.onGround;
      player.update(STEP, { ...RUN, jumpPressed }, { buffer });
      const jumped = player.events
        .slice(before)
        .some((event) => event.kind !== "miss");
      if (waiting) {
        judge(jumped);
      } else if (predicted) {
        remaining -= 1;
      }
      if (!wasGround && player.onGround) {
        predicted = false;
        landedAt = player.position.clone();
      }
      points.push(pointAt(player.position));
      if (points.length > TRAIL_LENGTH) {
        points.shift();
      }
      if (pressedAt && player.sincePressed <= buffer + 1e-6) {
        remembered.push(pointAt(player.position));
      }
      if (
        player.position.y < FALL_LIMIT ||
        player.position.x > COURSE_END - 0.4
      ) {
        retry();
      }
    };

    return {
      change(key) {
        if (key !== "speed") {
          success = 0;
          fail = 0;
          outcome = null;
          retry();
        }
      },
      update({ dt }) {
        const speed = Number(params["speed"]);
        const buffer = Number(params["buffer"]);
        const early = Number(params["early"]);
        const alpha = run(dt * speed, advance);
        player.at(alpha, shown);
        avatar.update(player, dt * speed, alpha);
        trail.setPoints(points);
        memory.setPoints(remembered);
        pressedBox.visible = pressedAt !== null;
        landedBox.visible = landedAt !== null;
        if (pressedAt) {
          pressedBox.follow(pressedAt);
        }
        if (landedAt) {
          landedBox.follow(landedAt);
        }
        observer += (shown.x + 2 - observer) * (1 - Math.exp(-5 * dt * speed));
        world.position.x = -observer;
        timeline.draw(buffer * 1000, [
          { at: 0, color: palette.amber, label: "押した", side: "left" },
          {
            at: early * 1000,
            color: palette.coral,
            label: "着地",
            side: "right",
          },
        ]);
        context.readout("着地と同時に跳べた回数", `${success}`);
        context.readout("跳ばずに落ちた回数", `${fail}`);
        context.caption(describe(outcome, early, buffer));
      },
    };
  },
};
