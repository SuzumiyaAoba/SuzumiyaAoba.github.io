import {
  BoxGeometry,
  CanvasTexture,
  Group,
  Mesh,
  SphereGeometry,
  SRGBColorSpace,
  Vector3,
} from "three";
import {
  arrow,
  clamp,
  fixedStep,
  palette,
  pointCloud,
  polyline,
  segments,
  smoothstep,
  standard,
} from "../../kit";
import { stackTags } from "../../tags";
import type { DemoContext, DemoModule } from "../../types";
import { shiftScene } from "../../widgets";

const GRAVITY = 9.81;
const STEP = 1 / 240;
const DEGREES = 180 / Math.PI;

const SURFACE_FRICTION = 0.5;
/** 滑っている間の摩擦は、止まっているときの上限より小さい。 */
const KINETIC_RATIO = 0.8;
const RAMP_LENGTH = 5;
/** 坂の下の端。ここを軸に坂が傾く。 */
const HINGE_X = 0.8;
const STOPPER_X = 3.7;
const BOX = 0.62;
const LANE = 1.3;
const START = 0.55;
/** 矢印の長さ：重力と同じ大きさの力を何 m で描くか。 */
const FORCE_SCALE = 1.7;

const DROP_HEIGHT = 3.3;
const BALL_RADIUS = 0.22;
const BALL_START = -4;
const BALL_SPEED = 1.45;
const BALL_END = 4.1;
/** これより遅い衝突では跳ね返らせない。 */
const REST_SPEED = 0.35;
const TRAIL_INTERVAL = 0.035;
const TRAIL_DOTS = 240;

/** 全部止まってから、やり直すまでの時間。 */
const PAUSE = 1.8;

const COMBINE = {
  average: (a: number, b: number) => (a + b) / 2,
  minimum: Math.min,
  multiply: (a: number, b: number) => a * b,
  maximum: Math.max,
} as const;
type Combine = keyof typeof COMBINE;
const isCombine = (value: unknown): value is Combine =>
  typeof value === "string" && value in COMBINE;

const BOXES = [
  { name: "氷", friction: 0.02, color: "#bfe6ff", ink: "#1c3a4d", z: -LANE },
  { name: "木", friction: 0.45, color: "#c8955c", ink: "#3a2411", z: 0 },
  { name: "ゴム", friction: 1.1, color: "#5b6170", ink: "#f2efe9", z: LANE },
] as const;

const BALLS = [
  { name: "粘土", short: "粘土", restitution: 0.1, color: "#d9825b", z: -0.4 },
  {
    name: "テニスボール",
    short: "テニス",
    restitution: 0.7,
    color: "#d7f25c",
    z: 0,
  },
  {
    name: "スーパーボール",
    short: "スーパー",
    restitution: 0.95,
    color: "#ff7fb4",
    z: 0.4,
  },
] as const;

/** 材質の名前を書いた面。 */
function nameTexture(name: string, color: string, ink: string) {
  const canvas = document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const context2d = canvas.getContext("2d");
  if (context2d) {
    context2d.fillStyle = color;
    context2d.fillRect(0, 0, 128, 128);
    context2d.fillStyle = ink;
    context2d.font = `600 ${name.length > 1 ? 50 : 68}px sans-serif`;
    context2d.textAlign = "center";
    context2d.textBaseline = "middle";
    context2d.fillText(name, 64, 68);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** 坂に沿った位置 s（上の端から測る）での、箱の中心と傾き。 */
function onSlope(s: number, angle: number, z: number, out: Vector3) {
  // 坂から床へ移る所では、傾きをなめらかに 0 へ戻す
  const tilt =
    angle * (1 - smoothstep(RAMP_LENGTH - BOX / 2, RAMP_LENGTH + BOX / 2, s));
  const down = Math.min(0, s - RAMP_LENGTH);
  const along = Math.max(0, s - RAMP_LENGTH);
  out.set(
    HINGE_X + down * Math.cos(angle) + along + (Math.sin(tilt) * BOX) / 2,
    -down * Math.sin(angle) + (Math.cos(tilt) * BOX) / 2,
    z
  );
  return tilt;
}

type Slider = { s: number; v: number; mu: number };

/** クーロン摩擦：止まっている物は上限まで踏ん張り、動いている物には一定の力が働く。 */
function slide(box: Slider, angle: number) {
  const slope = box.s < RAMP_LENGTH ? angle : 0;
  const pull = GRAVITY * Math.sin(slope);
  const press = GRAVITY * Math.cos(slope);
  const moving = box.v > 0;
  if (!moving && pull <= box.mu * press) {
    return;
  }
  box.v = Math.max(0, box.v + (pull - KINETIC_RATIO * box.mu * press) * STEP);
  box.s += box.v * STEP;
  const limit = RAMP_LENGTH + STOPPER_X - HINGE_X - BOX / 2;
  if (box.s >= limit) {
    box.s = limit;
    box.v = 0;
  }
}

function rampView(context: DemoContext) {
  const root = new Group();
  context.scene.add(root);
  const depth = LANE * 2 + 1.1;
  const ramp = new Mesh(
    new BoxGeometry(RAMP_LENGTH, 0.14, depth),
    standard("#7a7f8c", { roughness: 0.6 })
  );
  ramp.castShadow = true;
  ramp.receiveShadow = true;
  const prop = new Mesh(
    new BoxGeometry(0.16, 1, depth * 0.8),
    standard("#4a4f5a", { roughness: 0.8 })
  );
  prop.castShadow = true;
  const stopper = new Mesh(
    new BoxGeometry(0.2, 0.5, depth),
    standard("#8a5a44", { roughness: 0.8 })
  );
  stopper.position.set(STOPPER_X + 0.1, 0.25, 0);
  stopper.castShadow = true;
  root.add(ramp, prop, stopper);

  // 坂の先が通る弧。材質ごとに、滑り出す角度へ印を付ける
  const arcZ = depth / 2 + 0.05;
  const onArc = (angle: number, radius: number) =>
    new Vector3(
      HINGE_X - Math.cos(angle) * radius,
      Math.sin(angle) * radius,
      arcZ
    );
  root.add(
    polyline(
      Array.from({ length: 41 }, (_, index) =>
        onArc(((index / 40) * 58) / DEGREES, RAMP_LENGTH + 0.12)
      ),
      palette.ink,
      { width: 1.3, opacity: 0.55 }
    )
  );
  const ticks = segments([], palette.ink, { width: 2.4 });
  root.add(ticks);
  const tickLabels = BOXES.map(() => {
    const label = context.label("", { size: "sm" });
    context.scene.add(label);
    return label;
  });

  const boxes = BOXES.map((spec) => {
    const plain = standard(spec.color, {
      roughness: spec.name === "氷" ? 0.08 : 0.75,
    });
    const named = standard("#ffffff", { roughness: 0.6 });
    named.map = context.track(nameTexture(spec.name, spec.color, spec.ink));
    const mesh = new Mesh(new BoxGeometry(BOX, BOX, BOX), [
      plain,
      plain,
      plain,
      plain,
      named,
      plain,
    ]);
    mesh.castShadow = true;
    const options = { radius: 0.03, headLength: 0.17, overlay: true };
    const resistArrow = arrow(palette.coral, options);
    const pullArrow = arrow(palette.sky, options);
    root.add(mesh, resistArrow, pullArrow);
    return { ...spec, mesh, resistArrow, pullArrow, s: START, v: 0, mu: 0 };
  });

  let angle = 0;
  let rested = 0;
  const reset = () => {
    rested = 0;
    for (const box of boxes) {
      box.s = START;
      box.v = 0;
    }
  };

  /** 角度の近い印は 1 つの札にまとめて、文字が重ならないようにする。 */
  const placeTicks = () => {
    const marks = boxes
      .map((box) => ({
        text: `${box.name} ${Math.round(Math.atan(box.mu) * DEGREES)}°`,
        angle: Math.atan(box.mu),
      }))
      .toSorted((a, b) => a.angle - b.angle);
    ticks.setPoints(
      marks.flatMap((mark) => [
        onArc(mark.angle, RAMP_LENGTH + 0.02),
        onArc(mark.angle, RAMP_LENGTH + 0.3),
      ])
    );
    const groups: { texts: string[]; angle: number }[] = [];
    for (const mark of marks) {
      const last = groups.at(-1);
      if (last && mark.angle - last.angle < 6 / DEGREES) {
        last.texts.push(mark.text);
      } else {
        groups.push({ texts: [mark.text], angle: mark.angle });
      }
    }
    for (const [index, label] of tickLabels.entries()) {
      const group = groups[index];
      label.visible = root.visible && group !== undefined;
      if (group) {
        label.setText(group.texts.join("・"));
        label.position.copy(
          onArc(group.angle, RAMP_LENGTH + 0.62 + group.texts.length * 0.16)
        );
      }
    }
  };

  const center = new Vector3();
  const force = new Vector3();
  const drawForces = (box: (typeof boxes)[number], tilt: number) => {
    const onRamp = box.s < RAMP_LENGTH;
    const slope = onRamp ? angle : 0;
    const pull = Math.sin(slope);
    const limit = box.mu * Math.cos(slope);
    const resistance =
      box.v > 0 ? KINETIC_RATIO * limit : Math.min(pull, limit);
    // 箱のすぐ上に、坂に沿って描く
    center.x += Math.sin(tilt) * (BOX / 2 + 0.1);
    center.y += Math.cos(tilt) * (BOX / 2 + 0.1);
    const along = (size: number) =>
      force
        .set(Math.cos(tilt), -Math.sin(tilt), 0)
        .multiplyScalar(size * FORCE_SCALE);
    box.pullArrow.set(center, along(pull));
    box.resistArrow.set(center, along(-resistance));
  };

  return {
    root,
    reset,
    configure(nextAngle: number, combine: Combine) {
      angle = nextAngle;
      for (const box of boxes) {
        box.mu = COMBINE[combine](box.friction, SURFACE_FRICTION);
      }
      const top = Math.sin(angle) * RAMP_LENGTH;
      ramp.rotation.z = -angle;
      ramp.position.set(
        HINGE_X - (Math.cos(angle) * RAMP_LENGTH) / 2 - Math.sin(angle) * 0.07,
        top / 2 - Math.cos(angle) * 0.07,
        0
      );
      prop.scale.y = Math.max(0.01, top - 0.15);
      prop.position.set(
        HINGE_X - Math.cos(angle) * (RAMP_LENGTH - 0.2),
        prop.scale.y / 2,
        0
      );
      placeTicks();
      reset();
    },
    advance() {
      for (const box of boxes) {
        slide(box, angle);
      }
      const moved = boxes.some((box) => box.s > START);
      const still = boxes.every((box) => box.v === 0);
      rested = moved && still ? rested + STEP : 0;
      if (rested > PAUSE) {
        reset();
      }
    },
    draw() {
      for (const box of boxes) {
        const tilt = onSlope(box.s, angle, box.z, center);
        box.mesh.position.copy(center);
        box.mesh.rotation.z = -tilt;
        drawForces(box, tilt);
      }
      context.readout(
        "摩擦係数（氷 / 木 / ゴム）",
        boxes.map((box) => box.mu.toFixed(2)).join(" / ")
      );
    },
    describe() {
      const names = (sliding: boolean) =>
        boxes
          .filter((box) => Math.tan(angle) > box.mu === sliding)
          .map((box) => box.name)
          .join("と");
      const held = names(false);
      if (held === "") {
        return "坂が急なので、どの箱も、下る力（青）が止まっていられる摩擦の上限を超えて滑り出す。滑る間は動摩擦（赤）が働く。";
      }
      const sliding = names(true);
      if (sliding === "") {
        return "どの箱も止まったまま。坂を下る力（青）と同じ大きさの静止摩擦（赤）が、逆向きに働いて打ち消している。";
      }
      return `${sliding}は、坂を下る力（青）が摩擦の上限を超えて滑り出す。${held}は、同じ大きさの静止摩擦（赤）が打ち消して止まったまま。`;
    },
    hide() {
      for (const label of tickLabels) {
        label.visible = false;
      }
      context.readout("摩擦係数（氷 / 木 / ゴム）", "");
    },
  };
}

function bounceView(context: DemoContext) {
  const root = new Group();
  context.scene.add(root);
  root.add(
    polyline(
      [
        new Vector3(BALL_START - 0.6, DROP_HEIGHT, 0),
        new Vector3(BALL_END + 0.4, DROP_HEIGHT, 0),
      ],
      palette.ink,
      { width: 1.3, dashed: true, opacity: 0.6 }
    )
  );
  const startLabel = context.label("落とす高さ", { size: "sm", tone: "muted" });
  startLabel.position.set(BALL_END - 1.1, DROP_HEIGHT + 0.28, 0);
  context.scene.add(startLabel);

  const balls = BALLS.map((spec) => {
    const mesh = new Mesh(
      new SphereGeometry(BALL_RADIUS, 32, 20),
      standard(spec.color, { roughness: 0.45 })
    );
    mesh.castShadow = true;
    const dots = pointCloud(TRAIL_DOTS, {
      size: 17,
      color: spec.color,
      opacity: 0.8,
    });
    const mark = segments([], spec.color, { width: 3 });
    const label = context.label("", { color: spec.color, size: "sm" });
    root.add(mesh, dots, mark);
    context.scene.add(label);
    return {
      ...spec,
      mesh,
      dots,
      mark,
      label,
      e: 0,
      x: 0,
      y: 0,
      vy: 0,
      count: 0,
      bounces: 0,
      peak: null as Vector3 | null,
    };
  });
  type Ball = (typeof balls)[number];
  const settleTags = stackTags(
    context,
    balls.map(({ label }) => label)
  );

  let elapsed = 0;
  let sinceDot = 0;
  let rested = 0;
  const reset = () => {
    elapsed = 0;
    sinceDot = 0;
    rested = 0;
    for (const ball of balls) {
      ball.x = BALL_START;
      ball.y = DROP_HEIGHT;
      ball.vy = 0;
      ball.count = 0;
      ball.bounces = 0;
      ball.peak = null;
      ball.dots.sizes.fill(0);
    }
  };

  const resting = (ball: Ball) => ball.vy === 0 && ball.y <= BALL_RADIUS;
  const fly = (ball: Ball) => {
    if (resting(ball)) {
      return;
    }
    const rising = ball.vy > 0;
    ball.vy -= GRAVITY * STEP;
    ball.y += ball.vy * STEP;
    // 右端に着いたら、横へ流すのをやめて、その場で跳ね続ける
    ball.x = Math.min(BALL_END, ball.x + BALL_SPEED * STEP);
    if (rising && ball.vy <= 0 && ball.bounces === 1) {
      ball.peak = new Vector3(ball.x, ball.y, ball.z);
    }
    if (ball.y < BALL_RADIUS) {
      ball.y = BALL_RADIUS;
      ball.bounces++;
      // 反発係数：ぶつかる直前の速さに対する、跳ね返った直後の速さの比
      ball.vy = -ball.vy < REST_SPEED ? 0 : -ball.vy * ball.e;
    }
  };
  const leaveDots = () => {
    for (const ball of balls) {
      if (ball.count < TRAIL_DOTS && !resting(ball) && ball.x < BALL_END) {
        ball.dots.positions.set([ball.x, ball.y, ball.z], ball.count * 3);
        ball.dots.sizes[ball.count] = 1;
        ball.count++;
      }
    }
  };

  return {
    root,
    reset,
    configure(floor: number, combine: Combine) {
      for (const ball of balls) {
        ball.e = COMBINE[combine](ball.restitution, floor);
      }
      reset();
    },
    advance() {
      elapsed += STEP;
      for (const ball of balls) {
        fly(ball);
      }
      sinceDot += STEP;
      if (sinceDot >= TRAIL_INTERVAL) {
        sinceDot = 0;
        leaveDots();
      }
      const finished = balls.every(
        (ball) => resting(ball) || ball.x >= BALL_END
      );
      rested = finished ? rested + STEP : 0;
      if (rested > PAUSE) {
        reset();
      }
    },
    draw(dt: number) {
      startLabel.visible = true;
      for (const ball of balls) {
        ball.mesh.position.set(ball.x, ball.y, ball.z);
        ball.dots.commit();
        const { peak } = ball;
        ball.mark.visible = peak !== null;
        ball.label.visible = peak !== null;
        if (peak) {
          const height = (peak.y - BALL_RADIUS) / (DROP_HEIGHT - BALL_RADIUS);
          ball.mark.setPoints([
            new Vector3(peak.x - 0.4, peak.y, ball.z),
            new Vector3(peak.x + 0.4, peak.y, ball.z),
          ]);
          const percent = `${Math.round(height * 100)}%`;
          ball.label.setText(
            `${ball.name} ${percent}`,
            `${ball.short} ${percent}`
          );
          ball.label.position.set(peak.x, peak.y + 0.36, ball.z);
        }
      }
      settleTags(dt);
      context.readout(
        "床との反発係数（粘土 / テニス / スーパー）",
        balls.map((ball) => ball.e.toFixed(2)).join(" / ")
      );
    },
    describe: () =>
      elapsed < 0.8
        ? "3 つのボールを、同じ高さから同時に落とす。右へ流しながら描くので、跳ね方の違いが横に並んで見える。"
        : "跳ね返る速さは、ぶつかる直前の速さ × 反発係数。上がる高さは速さの 2 乗に比例するので、反発係数の 2 乗倍になる。",
    hide() {
      startLabel.visible = false;
      for (const ball of balls) {
        ball.label.visible = false;
      }
      context.readout("床との反発係数（粘土 / テニス / スーパー）", "");
    },
  };
}

export const demo: DemoModule = {
  alt: "摩擦係数と反発係数を、2 つの実験で確かめるデモ。坂の実験では、氷・木・ゴムの箱が同じ坂に載っていて、坂を急にすると、摩擦係数の小さい氷、木、ゴムの順に滑り出す。滑り出す角度は、坂の先が通る弧に印で示す。ボールの実験では、粘土・テニスボール・スーパーボールを同じ高さから落とし、反発係数によって跳ね返る高さが変わる様子を、軌跡で並べて見せる。",
  camera: { position: [1.9, 4.6, 9.4], target: [-0.55, 1.65, 0], fov: 38 },
  controls: [
    {
      type: "select",
      key: "experiment",
      label: "実験",
      value: "ramp",
      options: [
        { value: "ramp", label: "坂の箱（摩擦）" },
        { value: "bounce", label: "落とすボール（反発）" },
      ],
    },
    {
      type: "range",
      key: "angle",
      label: "坂の角度",
      min: 0,
      max: 55,
      step: 1,
      value: 28,
      format: (value) => `${value}°`,
    },
    {
      type: "range",
      key: "floor",
      label: "床の反発係数",
      min: 0,
      max: 1,
      step: 0.01,
      value: 0.8,
    },
    {
      type: "select",
      key: "combine",
      label: "係数の組み合わせ方",
      value: "average",
      options: [
        { value: "average", label: "平均" },
        { value: "minimum", label: "小さい方" },
        { value: "multiply", label: "掛け算" },
        { value: "maximum", label: "大きい方" },
      ],
      hint: "触れ合う 2 つの物体の係数を、1 つの値にまとめる方法です。",
    },
    { type: "button", key: "again", label: "もう一度" },
  ],
  legend: [
    {
      color: palette.sky,
      label: "坂を下る力（重力の成分）",
      when: [{ key: "experiment", is: ["ramp"] }],
    },
    {
      color: palette.coral,
      label: "摩擦力",
      when: [{ key: "experiment", is: ["ramp"] }],
    },
    ...BALLS.map(({ name, color }) => ({
      color,
      label: name,
      when: [{ key: "experiment", is: ["bounce"] }],
    })),
  ],
  setup(context) {
    const { params } = context;
    // 狭い画面では、弧の左の札がはみ出さないように少し右へ寄せる
    shiftScene(context, {
      wide: { right: 0, down: 0 },
      narrow: { right: 0.05, down: 0 },
    });
    const ramp = rampView(context);
    const bounce = bounceView(context);
    const run = fixedStep(STEP, 24);
    const isRamp = () => params["experiment"] !== "bounce";
    const combine = () =>
      isCombine(params["combine"]) ? params["combine"] : "average";

    const configure = () => {
      ramp.root.visible = isRamp();
      bounce.root.visible = !isRamp();
      if (isRamp()) {
        bounce.hide();
        ramp.configure(Number(params["angle"]) / DEGREES, combine());
      } else {
        ramp.hide();
        bounce.configure(clamp(Number(params["floor"])), combine());
      }
    };
    configure();
    // 開いた時点で違いが見えるよう、少しだけ先に進めておく
    for (let time = 0; time < 1; time += STEP) {
      ramp.advance();
    }

    return {
      action() {
        ramp.reset();
        bounce.reset();
      },
      change(key) {
        // 操作した係数に関係する実験へ切り替える
        if (key === "angle" && !isRamp()) {
          context.setParam("experiment", "ramp");
        }
        if (key === "floor" && isRamp()) {
          context.setParam("experiment", "bounce");
        }
        configure();
      },
      update({ dt }) {
        const view = isRamp() ? ramp : bounce;
        run(dt, () => view.advance());
        view.draw(dt);
        context.caption(view.describe());
      },
    };
  },
};
