import {
  CanvasTexture,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  Vector3,
} from "three";
import { pawns } from "../../agents";
import { TAU, arrow, fixedStep, palette, polyline, rng } from "../../kit";
import { floorRing } from "../../navgrid";
import {
  add,
  chooseVelocity,
  clipPolygon,
  distance,
  excess,
  lengthOf,
  limited,
  orcaLine,
  scale,
  sub,
} from "../../orca";
import type { HalfPlane, V2 } from "../../orca";
import type { DemoContext, DemoModule } from "../../types";
import { hudCanvas, reserveRight } from "../../widgets";
import { length2 } from "../../numeric";

/** 体の半径（m）。駒の土台の大きさと同じ。 */
const RADIUS = 0.23;
const PAWN_SCALE = RADIUS / 0.13;
const MAX_SPEED = 1.3;
const STEP = 1 / 60;
/** 相手にするのは、この距離（m）までの近い順に、この人数まで。 */
const RANGE = 4;
const MAX_NEIGHBORS = 10;
const MOST = 24;
/** 近い相手から離れる力の、届く距離（m）と強さ。 */
const PUSH_REACH = 0.8;
const PUSH_GAIN = 4;
/** 行きたい向きの、人ごとのずれの上限（rad）。 */
const HABIT = 0.2;
/** 全員が着いてから、次に動き出すまでの時間（秒）。 */
const REST = 1.8;
/** 着いていない人の速さの平均がこれ（m/s）を下回ったら、止まったとみなす。 */
const STALLED = 0.12;
/** 「混んでいる」の説明を出しておく、最も短い時間（秒）。 */
const CROWDED_NOTE = 1.2;

type Person = {
  position: V2;
  velocity: V2;
  preferred: V2;
  home: V2;
  goal: V2;
  /** 向きのずれ。-1〜1。 */
  habit: number;
  color: string;
  neighbors: Person[];
  lines: HalfPlane[];
  feasible: boolean;
};

/** 出発点と行き先を並べる。 */
function lineUp(scenario: string, count: number): Person[] {
  const random = rng(1);
  const person = (home: V2, goal: V2, color: string): Person => ({
    position: home,
    velocity: { x: 0, y: 0 },
    preferred: { x: 0, y: 0 },
    home,
    goal,
    habit: random() * 2 - 1,
    color,
    neighbors: [],
    lines: [],
    feasible: true,
  });
  if (scenario === "circle") {
    return Array.from({ length: count }, (_, index) => {
      const angle = (index / count) * TAU;
      const home = { x: Math.cos(angle) * 4, y: Math.sin(angle) * 3.3 };
      const color = home.x < -1e-6 ? palette.sky : palette.amber;
      return person(home, scale(home, -1), color);
    });
  }
  const columns = 4;
  const gap = 0.95;
  const team = count / 2;
  const depth = (Math.ceil(team / columns) - 1) * gap;
  return Array.from({ length: count }, (_, index) => {
    const place = Math.floor(index / 2);
    const column = place % columns;
    const inRow = Math.min(columns, team - place + column);
    const row = ((place - column) / columns) * gap;
    const side = (column - (inRow - 1) / 2) * gap;
    return index % 2 === 0
      ? person(
          { x: 4.4 - row, y: side },
          { x: depth - 4.4 - row, y: side },
          palette.amber
        )
      : person(
          { x: side, y: row - 3.4 },
          { x: side, y: 3.4 - depth + row },
          palette.sky
        );
  });
}

const hasArrived = ({ goal, position }: Person) =>
  distance(goal, position) < 0.15;

/** 行き先へまっすぐ向かう速度。近づいたら減速する。 */
function towardGoal(person: Person, hasHabit: boolean): V2 {
  const toGoal = sub(person.goal, person.position);
  const left = lengthOf(toGoal);
  if (left < 0.02) {
    return { x: 0, y: 0 };
  }
  const { x, y } = scale(toGoal, Math.min(MAX_SPEED, left * 2) / left);
  const turn = hasHabit ? person.habit * HABIT : 0;
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  return { x: x * cos - y * sin, y: x * sin + y * cos };
}

/** 近い相手から離れる力を、行きたい速度に足す。 */
function pushedAway(person: Person, people: readonly Person[]): V2 {
  let velocity = person.preferred;
  for (const other of people) {
    const away = sub(person.position, other.position);
    const gap = lengthOf(away);
    if (other !== person && gap < PUSH_REACH) {
      const push = ((PUSH_REACH - gap) * PUSH_GAIN) / Math.max(gap, 1e-6);
      velocity = add(velocity, scale(away, push));
    }
  }
  return limited(velocity, MAX_SPEED);
}

/** 近い人ごとに半平面を作り、全部を満たす速度を選ぶ。 */
function reciprocal(
  person: Person,
  people: readonly Person[],
  horizon: number
): V2 {
  person.neighbors = people
    .filter(
      (other) =>
        other !== person && distance(other.position, person.position) < RANGE
    )
    .toSorted(
      (a, b) =>
        distance(a.position, person.position) -
        distance(b.position, person.position)
    )
    .slice(0, MAX_NEIGHBORS);
  person.lines = person.neighbors.map((other) =>
    orcaLine(person, other, { combined: RADIUS * 2, horizon, step: STEP })
  );
  const { velocity, feasible } = chooseVelocity(
    person.lines,
    MAX_SPEED,
    person.preferred
  );
  person.feasible = feasible;
  return velocity;
}

const FLOOR = { width: 10.4, depth: 8.4 };
const PIXELS_PER_METER = 90;

/** 通った跡を描き足していく床。 */
function floorTrails(context: DemoContext) {
  const canvas = document.createElement("canvas");
  canvas.width = FLOOR.width * PIXELS_PER_METER;
  canvas.height = FLOOR.depth * PIXELS_PER_METER;
  const paint = canvas.getContext("2d");
  const texture = context.track(new CanvasTexture(canvas));
  texture.colorSpace = SRGBColorSpace;
  const plane = new Mesh(
    new PlaneGeometry(FLOOR.width, FLOOR.depth).rotateX(-Math.PI / 2),
    new MeshBasicMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    })
  );
  plane.position.y = 0.012;
  const pixel = ({ x, y }: V2) =>
    [
      (x + FLOOR.width / 2) * PIXELS_PER_METER,
      (y + FLOOR.depth / 2) * PIXELS_PER_METER,
    ] as const;
  const draw = (from: V2, to: V2, color: string) => {
    if (!paint) {
      return;
    }
    paint.globalAlpha = 0.6;
    paint.strokeStyle = color;
    paint.lineWidth = 2.6;
    paint.lineCap = "round";
    paint.beginPath();
    paint.moveTo(...pixel(from));
    paint.lineTo(...pixel(to));
    paint.stroke();
    texture.needsUpdate = true;
  };
  const clear = () => {
    paint?.clearRect(0, 0, canvas.width, canvas.height);
    texture.needsUpdate = true;
  };
  return Object.assign(plane, { draw, clear });
}

const CIRCLE = Array.from({ length: 72 }, (_, index) => ({
  x: Math.cos((index / 72) * TAU) * MAX_SPEED,
  y: Math.sin((index / 72) * TAU) * MAX_SPEED,
}));

/** 選んだ人の速度の平面。中心が止まっている状態で、上が画面の奥へ進む速度。 */
function velocityPlane(context: DemoContext) {
  const { canvas, paint } = hudCanvas(context, {
    title: "図の人の速度（中心が停止）",
    height: 416,
  });
  const center = { x: canvas.width / 2, y: canvas.height / 2 };
  const unit = 190 / MAX_SPEED;
  const at = ({ x, y }: V2) =>
    [center.x + x * unit, center.y + y * unit] as const;

  const trace = (points: readonly V2[]) => {
    paint?.beginPath();
    for (const point of points) {
      paint?.lineTo(...at(point));
    }
  };
  const segment = (from: V2, to: V2, color: string, width: number) => {
    if (!paint) {
      return;
    }
    trace([from, to]);
    paint.strokeStyle = color;
    paint.lineWidth = width;
    paint.stroke();
  };
  const dot = (point: V2, color: string, radius: number) => {
    if (!paint) {
      return;
    }
    paint.beginPath();
    paint.arc(...at(point), radius, 0, TAU);
    paint.fillStyle = color;
    paint.fill();
  };

  return ({ preferred, velocity, lines }: Person, showsAllowed: boolean) => {
    if (!paint) {
      return;
    }
    paint.clearRect(0, 0, canvas.width, canvas.height);
    paint.save();
    trace(CIRCLE);
    paint.closePath();
    paint.fillStyle = "rgb(255 255 255 / 0.05)";
    paint.fill();
    paint.clip();
    let allowed: V2[] = CIRCLE;
    for (const line of lines) {
      allowed = clipPolygon(allowed, line);
    }
    if (showsAllowed && allowed.length > 2) {
      trace(allowed);
      paint.closePath();
      paint.fillStyle = "rgb(166 217 106 / 0.28)";
      paint.fill();
    }
    for (const line of lines) {
      const binding = Math.abs(excess(line, velocity)) < 1e-3;
      paint.globalAlpha = binding ? 1 : 0.5;
      segment(
        add(line.point, scale(line.direction, -4)),
        add(line.point, scale(line.direction, 4)),
        palette.violet,
        binding ? 4 : 2
      );
    }
    paint.restore();
    trace([...CIRCLE, { x: MAX_SPEED, y: 0 }]);
    paint.strokeStyle = "#5f5a53";
    paint.lineWidth = 2;
    paint.stroke();
    segment({ x: 0, y: 0 }, preferred, palette.muted, 3);
    dot(preferred, palette.muted, 8);
    segment({ x: 0, y: 0 }, velocity, palette.lime, 5);
    dot(velocity, palette.lime, 10);
    dot({ x: 0, y: 0 }, palette.ink, 4);
  };
}

export const demo: DemoModule = {
  alt: "大勢の人が、相手も避けてくれることを前提に、ぶつからない速度を選ぶ ORCA のデモ。円に並んだ 20 人が、反対側へ一斉に入れ替わる。近い相手ごとに、先読みの時間のうちにぶつかる速度を半平面で除き、残った範囲から行きたい速度に最も近いものを選ぶ。避けないと真ん中で体が重なり、近い相手から離れる力だけでは押し合って時間がかかる。ORCA では重ならずにすれ違う。選んだ 1 人については、半平面の境目と、選べる速度の範囲を図に描く。",
  camera: { position: [0, 8.3, 6.2], target: [0, 0, 0.2], fov: 38 },
  controls: [
    {
      type: "select",
      key: "method",
      label: "避け方",
      value: "orca",
      options: [
        { value: "none", label: "避けない" },
        { value: "repel", label: "近い相手から離れる力" },
        { value: "orca", label: "ORCA" },
      ],
    },
    {
      type: "select",
      key: "scenario",
      label: "並び方",
      value: "circle",
      options: [
        { value: "circle", label: "円の反対側へ入れ替わる" },
        { value: "cross", label: "2 つの組が直角に交わる" },
      ],
    },
    {
      type: "range",
      key: "count",
      label: "人数",
      min: 2,
      max: MOST,
      step: 2,
      value: 20,
    },
    {
      type: "range",
      key: "horizon",
      label: "先読みの時間（秒）",
      min: 0.5,
      max: 4,
      step: 0.5,
      value: 2,
      when: { key: "method", is: ["orca"] },
    },
    {
      type: "toggle",
      key: "habit",
      label: "行きたい向きを人ごとに少しずらす",
      value: false,
    },
  ],
  legend: [
    { color: palette.amber, label: "右から出発した人" },
    { color: palette.sky, label: "左か奥から出発した人" },
    { color: palette.coral, label: "ほかの人と重なっている" },
    {
      color: palette.violet,
      label: "半平面の境目と、速度を決めている相手",
      when: [{ key: "method", is: ["orca"] }],
    },
    { color: palette.muted, label: "行きたい速度" },
    { color: palette.lime, label: "選んだ速度と、選べる範囲" },
  ],
  hint: "人をクリックすると、その人の図に替わります。",
  setup(context) {
    const { scene, params, camera } = context;
    reserveRight(context, camera.fov, 262);
    const figures = pawns(MOST, palette.ink);
    const trails = floorTrails(context);
    const plane = velocityPlane(context);
    const preferredArrow = arrow(palette.muted, { overlay: true });
    const chosenArrow = arrow(palette.lime, { overlay: true, radius: 0.034 });
    const wayToGoal = polyline([], palette.muted, {
      width: 1.5,
      dashed: true,
      opacity: 0.7,
    });
    const selection = floorRing(palette.ink, RADIUS * 1.35);
    const tag = context.label("図の人");
    const partners = [0, 1, 2].map(() =>
      floorRing(palette.violet, RADIUS * 1.35)
    );
    scene.add(
      figures,
      trails,
      preferredArrow,
      chosenArrow,
      wayToGoal,
      selection,
      tag,
      ...partners
    );

    let people: Person[] = [];
    let selected = 0;
    let settings = "";
    let elapsed = 0;
    let finished = 0;
    let still = 0;
    let crowded = 0;
    let touching = new Set<Person>();
    const met = new Set<string>();
    const advance = fixedStep(STEP, 6);
    const place = new Vector3();
    const heading = new Vector3();

    const begin = () => {
      elapsed = 0;
      finished = 0;
      still = 0;
      crowded = 0;
      met.clear();
      trails.clear();
    };
    const restart = () => {
      people = lineUp(String(params["scenario"]), Number(params["count"]));
      selected = Math.min(selected, people.length - 1);
      begin();
    };
    /** 着いた所から、もとの場所へ戻る。 */
    const turnBack = () => {
      for (const person of people) {
        const { home, goal } = person;
        person.home = goal;
        person.goal = home;
      }
      begin();
    };

    const measureOverlap = () => {
      touching = new Set();
      for (const [index, person] of people.entries()) {
        for (const [offset, other] of people.slice(index + 1).entries()) {
          const gap = distance(person.position, other.position) - RADIUS * 2;
          if (gap < -0.01) {
            touching.add(person).add(other);
            met.add(`${index}-${index + 1 + offset}`);
          }
        }
      }
    };
    const step = () => {
      const method = String(params["method"]);
      const horizon = Number(params["horizon"]);
      for (const person of people) {
        person.preferred = towardGoal(person, params["habit"] === true);
        person.lines = [];
        person.neighbors = [];
        person.feasible = true;
      }
      // 全員の速度を決めてから、一斉に動かす
      const velocities = people.map((person) => {
        if (method === "none") {
          return person.preferred;
        }
        return method === "repel"
          ? pushedAway(person, people)
          : reciprocal(person, people, horizon);
      });
      for (const [index, person] of people.entries()) {
        person.velocity = velocities[index] ?? person.velocity;
        const next = add(person.position, scale(person.velocity, STEP));
        trails.draw(person.position, next, person.color);
        person.position = next;
      }
      measureOverlap();
      const walking = people.filter((person) => !hasArrived(person));
      if (walking.length === 0) {
        finished += STEP;
        return;
      }
      elapsed += STEP;
      const total = walking.reduce(
        (sum, { velocity }) => sum + lengthOf(velocity),
        0
      );
      still = total / walking.length < STALLED ? still + STEP : 0;
      crowded =
        people[selected]?.feasible === false
          ? CROWDED_NOTE
          : Math.max(0, crowded - STEP);
    };

    const drawPeople = () => {
      figures.count = people.length;
      for (const [index, { position, velocity, color }] of people.entries()) {
        place.set(position.x, 0, position.y);
        heading.set(velocity.x, 0, velocity.y);
        figures.set(index, place, heading, PAWN_SCALE);
        const person = people[index];
        const overlaps = person !== undefined && touching.has(person);
        figures.paint(index, overlaps ? palette.coral : color);
      }
      figures.commit();
    };
    const drawSelected = (person: Person) => {
      place.set(person.position.x, 0.03, person.position.y);
      selection.position.copy(place).setY(0);
      tag.position.copy(place).setY(1.15);
      wayToGoal.setPoints([
        place.clone(),
        new Vector3(person.goal.x, 0.03, person.goal.y),
      ]);
      for (const [marker, { x, y }] of [
        [preferredArrow, person.preferred],
        [chosenArrow, person.velocity],
      ] as const) {
        marker.visible = length2(x, y) > 0.05;
        marker.set(place, heading.set(x, 0, y).multiplyScalar(0.8));
      }
      const deciding = person.neighbors.filter((_, index) => {
        const line = person.lines[index];
        return line && Math.abs(excess(line, person.velocity)) < 1e-3;
      });
      for (const [index, ring] of partners.entries()) {
        const partner = deciding[index];
        ring.visible = partner !== undefined;
        ring.position.set(
          partner?.position.x ?? 0,
          0,
          partner?.position.y ?? 0
        );
      }
      plane(person, params["method"] === "orca");
    };

    const describe = () => {
      if (finished > 0) {
        return `全員が着いた。かかった時間は ${elapsed.toFixed(1)} 秒、途中で重なった組は ${met.size}。`;
      }
      if (still > 1) {
        return "避け方が釣り合って、全員が止まった。「行きたい向きを人ごとに少しずらす」を使うと、通り抜けられる。";
      }
      if (params["method"] === "none") {
        return "全員が行き先へまっすぐ進む。真ん中で体が重なり（赤）、すり抜けてしまう。";
      }
      if (params["method"] === "repel") {
        return "近い相手から離れる力を足す。相手の速度を見ていないので、近づいてから押し合い、真ん中で手間取る。";
      }
      return crowded > 0
        ? "図の人のまわりが混んで、全部の半平面を満たす速度がない。はみ出しが最も小さい速度を選んでいる。"
        : `近い相手ごとに、${Number(params["horizon"])} 秒のうちにぶつかる速度を半平面で除く。残った範囲から、行きたい速度に最も近いものを選ぶ。`;
    };

    context.onPick((point) => {
      const near = people.map(({ position }) =>
        distance(position, { x: point.x, y: point.z })
      );
      const best = near.indexOf(Math.min(...near));
      if ((near[best] ?? Number.POSITIVE_INFINITY) < 0.8) {
        selected = best;
      }
    });

    return {
      update({ dt }) {
        const now = [
          params["method"],
          params["scenario"],
          params["count"],
          params["horizon"],
          params["habit"],
        ].join("|");
        if (now !== settings) {
          settings = now;
          restart();
        }
        advance(dt, step);
        if (finished > REST) {
          turnBack();
        }
        drawPeople();
        const person = people[selected];
        if (person) {
          drawSelected(person);
        }
        context.caption(describe());
        context.readout(
          "着いた人",
          `${people.filter(hasArrived).length} / ${people.length}`
        );
        context.readout("かかった時間", `${elapsed.toFixed(1)} 秒`);
        context.readout("重なった組", String(met.size));
      },
    };
  },
};
