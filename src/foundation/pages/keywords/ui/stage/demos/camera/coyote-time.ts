import {
  BoxGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  Vector2,
  Vector3,
} from "three";
import { fixedStep, palette, polyline } from "../../kit";
import { gapCourse, PLAYER, Player } from "../../platformer";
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
const PLATFORM = 7;
const GAP = 3.2;
const COUNT = 7;
const PITCH = PLATFORM + GAP;
const COURSE_END = (COUNT - 1) * PITCH + PLATFORM;
const FALL_LIMIT = -6;
const TRAIL_LENGTH = 420;

const milliseconds = (value: number) => `${Math.round(value * 1000)} ms`;

/** jumped は直前の踏み切りで跳べたか。まだ押していなければ null。 */
const describe = (jumped: boolean | null, late: number, coyote: number) => {
  if (jumped === null) {
    return `端まで走り、足場を離れてから ${milliseconds(late)} 遅れてジャンプを押す。猶予は ${milliseconds(coyote)}。`;
  }
  if (late === 0) {
    return "足場を離れる直前に押しているので、猶予がなくても跳べる。";
  }
  if (jumped) {
    return `足場を離れて ${milliseconds(late)} 後に押しても、猶予の ${milliseconds(coyote)} 以内なので、まだ地面にいるものとして跳べる。`;
  }
  return coyote === 0
    ? "猶予がないので、足場を離れたあとに押しても跳べない。端で踏み切ったつもりの人には、押したのに落ちたように見える。"
    : `押したのが足場を離れて ${milliseconds(late)} 後で、猶予の ${milliseconds(coyote)} を過ぎている。空中にいるものとして扱われ、跳べずに落ちる。`;
};

export const demo: DemoModule = {
  alt: "足場の端から落ち始めた直後でも、短いあいだだけジャンプを受け付けるコヨーテタイムのデモ。プレイヤーは足場を離れてから、わざと少し遅れてジャンプを押す。猶予のあいだに押せば、まだ地面にいるものとして跳べる。猶予がないと、押したときにはもう空中なので跳べず、穴へ落ちる。猶予は、足場の端から先に伸びた水色の板で示している。",
  camera: sideView([0, 1], 5.2),
  studio: { floor: false, fog: false },
  controls: [
    {
      type: "range",
      key: "coyote",
      label: "コヨーテタイム",
      min: 0,
      max: 0.25,
      step: 0.01,
      value: 0.1,
      format: milliseconds,
    },
    {
      type: "range",
      key: "late",
      label: "ボタンを押すのが遅れる時間",
      min: 0,
      max: 0.2,
      step: 0.01,
      value: 0.07,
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
    { color: palette.cyan, label: "コヨーテタイムのあいだに進む範囲" },
    { color: palette.coral, label: "足場を離れた瞬間" },
    { color: palette.amber, label: "ジャンプを押した瞬間" },
  ],
  setup(context) {
    const { scene, params } = context;
    const blocks = gapCourse(COUNT, PLATFORM, GAP);
    const world = new Group();
    scene.add(world);
    duskBackdrop(context, world);
    courseView(context, blocks, world);
    const player = new Player(blocks, new Vector2(-2, 0));
    const avatar = playerView(palette.violet);
    const trail = polyline([], palette.ink, { width: 2, opacity: 0.55 });
    world.add(avatar, trail);

    // 猶予のあいだは、足場がこの長さだけ伸びているのと同じ
    const extensions = blocks.map((block) => {
      const mesh = new Mesh(
        new BoxGeometry(1, 0.12, 1.9),
        new MeshBasicMaterial({
          color: palette.cyan,
          transparent: true,
          opacity: 0.6,
          toneMapped: false,
        })
      );
      world.add(mesh);
      return { mesh, edge: block.x + block.w };
    });
    const leftBox = hitboxFrame(world, palette.coral);
    const pressedBox = hitboxFrame(world, palette.amber);
    const timeline = timelineHud(context, {
      title: "足場を離れてからジャンプを押すまで",
      from: -70,
      to: 290,
      bandColor: palette.cyan,
    });

    const run = fixedStep(STEP);
    const points: Vector3[] = [];
    const shown = new Vector2();
    /** 足場を離れた位置と、ボタンを押した位置。 */
    let leftAt: Vector2 | null = null;
    let pressedAt: Vector2 | null = null;
    let outcome: boolean | null = null;
    /** 足場を離れてからの刻みの数。地面にいるあいだは -1。 */
    let airSteps = -1;
    let success = 0;
    let fail = 0;
    let observer = 1;

    const lateSteps = () => Math.round(Number(params["late"]) / STEP);
    /** いまいる足場の始まりへ戻す。 */
    const retry = () => {
      const index = Math.max(0, Math.floor(player.position.x / PITCH));
      player.place(new Vector2(Math.max(-2, index * PITCH + 1), 0));
      points.length = 0;
      airSteps = -1;
      leftAt = null;
      pressedAt = null;
    };
    /** 次の刻みで、足場の右端を越えるか。 */
    const leavesNext = () => {
      const rear =
        player.position.x + player.velocity.x * STEP - PLAYER.width / 2;
      const index = Math.max(0, Math.floor(player.position.x / PITCH));
      return player.onGround && rear >= index * PITCH + PLATFORM;
    };
    const advance = () => {
      const late = lateSteps();
      if (airSteps >= 0) {
        airSteps += 1;
      }
      const jumpPressed = late === 0 ? leavesNext() : airSteps === late;
      if (jumpPressed) {
        pressedAt = player.position.clone();
      }
      const wasGround = player.onGround;
      player.update(
        STEP,
        { move: 1, jumpPressed, jumpHeld: true },
        { coyote: Number(params["coyote"]) }
      );
      if (jumpPressed) {
        outcome = player.jumped;
        success += player.jumped ? 1 : 0;
        fail += player.jumped ? 0 : 1;
      }
      if (player.onGround) {
        airSteps = -1;
      } else if (wasGround && !jumpPressed) {
        airSteps = 0;
        leftAt = player.position.clone();
        pressedAt = null;
      }
      points.push(
        new Vector3(player.position.x, player.position.y + 0.5, FRONT_Z)
      );
      if (points.length > TRAIL_LENGTH) {
        points.shift();
      }
      if (player.position.y < FALL_LIMIT) {
        retry();
      } else if (player.position.x > COURSE_END - 1) {
        player.place(new Vector2(-2, 0));
        points.length = 0;
        leftAt = null;
        pressedAt = null;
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
        const coyote = Number(params["coyote"]);
        const late = Number(params["late"]);
        const alpha = run(dt * speed, advance);
        player.at(alpha, shown);
        avatar.update(player, dt * speed, alpha);
        trail.setPoints(points);
        const reach = PLAYER.run * coyote;
        for (const { mesh, edge } of extensions) {
          mesh.visible = reach > 0;
          mesh.scale.x = Math.max(reach, 1e-3);
          mesh.position.set(edge + reach / 2, -0.06, 0);
        }
        leftBox.visible = leftAt !== null;
        pressedBox.visible = pressedAt !== null;
        if (leftAt) {
          leftBox.follow(leftAt);
        }
        if (pressedAt) {
          pressedBox.follow(pressedAt);
        }
        observer += (shown.x + 2 - observer) * (1 - Math.exp(-5 * dt * speed));
        world.position.x = -observer;
        timeline.draw(coyote * 1000, [
          { at: 0, color: palette.coral, label: "離れた", side: "left" },
          {
            at: late * 1000,
            color: palette.amber,
            label: "押した",
            side: "right",
          },
        ]);
        context.readout("跳べた回数", `${success}`);
        context.readout("落ちた回数", `${fail}`);
        context.caption(describe(outcome, late, coyote));
      },
    };
  },
};
