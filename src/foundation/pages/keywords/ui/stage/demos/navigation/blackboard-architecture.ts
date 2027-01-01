import { Vector3 } from "three";
import {
  actor,
  ARENA_CAMERA,
  arenaMap,
  at,
  patrolOf,
  playerActor,
  sightFan,
} from "../../arena";
import type { Actor } from "../../arena";
import { tablePanel } from "../../diagram";
import type { TableRow } from "../../diagram";
import { clamp, palette, segments } from "../../kit";
import { cellAt, floorRing, gridView, walkable } from "../../navgrid";
import { stackTags } from "../../tags";
import type { DemoModule } from "../../types";
import { reserveRight } from "../../widgets";

const GUARDS = [
  {
    name: "A",
    color: palette.coral,
    route: [
      [1, 1],
      [6, 1],
      [6, 6],
      [1, 6],
    ],
  },
  {
    name: "B",
    color: palette.amber,
    route: [
      [17, 5],
      [10, 5],
      [10, 1],
      [17, 1],
    ],
  },
  {
    name: "C",
    color: palette.pink,
    route: [
      [2, 13],
      [2, 9],
      [8, 9],
      [8, 13],
    ],
  },
  {
    name: "D",
    color: palette.violet,
    route: [
      [17, 9],
      [17, 14],
      [13, 13],
      [12, 9],
    ],
  },
] as const;
type GuardName = (typeof GUARDS)[number]["name"];

/** 敵を囲む方向と、その向き。奥を北とする。 */
const SIDES = [
  { name: "北", offset: new Vector3(0, 0, -1) },
  { name: "東", offset: new Vector3(1, 0, 0) },
  { name: "南", offset: new Vector3(0, 0, 1) },
  { name: "西", offset: new Vector3(-1, 0, 0) },
] as const;
/** 敵の位置から、囲む地点までの距離（m）。 */
const SURROUND = 1.2;

const SIGHT = { angle: (110 * Math.PI) / 180, range: 3.5 };
/** この距離（m）に 2 人の見張りがそろうと、プレイヤーはつかまる。1 人では取り逃がす。 */
const CATCH_RANGE = 1.3;
const CATCH_COUNT = 2;
/** 見えている相手に、これより近づかない（m）。 */
const KEEP_AWAY = 0.55;
const PATROL_SPEED = 1;
const RUN_SPEED = 1.9;
/** 追われている間の、プレイヤーの速さ（m/s）。 */
const FLEE_SPEED = 1.9;
/** つかまったプレイヤーが、遠くの地点から動き出すまでの時間（秒）。 */
const RESPAWN_WAIT = 3;
/** 黒板の書き込みが光っている時間（秒）。 */
const GLOW = 0.8;
/** 過去の位置を残しておく時間（秒）。遅れを途中で長くしても届くよう、遅れの最大（3 秒）より長くする。 */
const HISTORY = 4;

const POSITION = "敵の位置";
const sideKey = (name: string) => `囲む方向 ${name}`;

/** 黒板の 1 項目。だれが、いつ書いたかを一緒に残す。 */
type Entry = { value: Vector3 | GuardName; writer: GuardName; time: number };

const textOf = (value: Entry["value"]) =>
  typeof value === "string"
    ? `見張り ${value}`
    : `(${value.x.toFixed(1)}, ${value.z.toFixed(1)})`;

export const demo: DemoModule = {
  alt: "4 人の見張りが、共有の黒板（ブラックボード）を介して連携するデモ。だれかがプレイヤーを見つけると、位置と時刻を黒板に書く。ほかの見張りは黒板を読んで駆けつけ、囲む方向（北・東・南・西）のうち空いているものに自分の名前を書いて、別々の側へ回る。表に、黒板の項目、値、書いた見張り、経過時間が出る。見張りごとの記憶だけにすると、見つけた見張りしか動かない。",
  camera: ARENA_CAMERA,
  controls: [
    {
      type: "select",
      key: "mode",
      label: "情報の持ち方",
      value: "shared",
      options: [
        { value: "shared", label: "黒板で共有する" },
        { value: "private", label: "見張りごとの記憶だけ" },
      ],
    },
    {
      type: "range",
      key: "expiry",
      label: "位置の情報を捨てるまで（秒）",
      min: 1,
      max: 15,
      step: 1,
      value: 6,
    },
    {
      type: "range",
      key: "delay",
      label: "ほかの見張りに届くまでの遅れ（秒）",
      min: 0,
      max: 3,
      step: 0.1,
      value: 0.4,
      hint: "遅れるのは敵の位置だけです。囲む方向は、取り合いにならないよう、すぐに伝わります。",
      when: { key: "mode", is: ["shared"] },
    },
    {
      type: "toggle",
      key: "auto",
      label: "プレイヤーを自動で動かす",
      value: true,
    },
  ],
  legend: [
    { color: palette.lime, label: "プレイヤー" },
    {
      color: palette.ink,
      label: "黒板に書かれた敵の位置",
      when: [{ key: "mode", is: ["shared"] }],
    },
    ...GUARDS.map(({ name, color }) => ({ color, label: `見張り ${name}` })),
  ],
  hint: "床をクリックすると、プレイヤーがそこへ歩きます。",
  setup(context) {
    const { scene, params } = context;
    reserveRight(context, ARENA_CAMERA.fov, 370);
    const map = arenaMap();
    const view = gridView(map);
    const player = playerActor(context, map, [
      at(map, 17, 3),
      at(map, 13, 6),
      at(map, 13, 9),
      at(map, 8, 9),
      at(map, 4, 8),
      at(map, 4, 6),
      at(map, 10, 4),
      at(map, 11, 1),
    ]);
    const guards = GUARDS.map(({ name, color, route }) => {
      const points = route.map(([col, row]) => at(map, col, row));
      const body: Actor = actor(context, map, {
        accent: color,
        start: points[0] ?? new Vector3(),
      });
      body.tag.setText(name);
      const fan = sightFan(map, 0.26);
      const spot = floorRing(color, 0.16);
      const line = segments([], color, {
        width: 2,
        dashed: true,
        dashSize: 0.14,
        gapSize: 0.1,
      });
      scene.add(fan, spot, line);
      return {
        name,
        color,
        body,
        fan,
        spot,
        line,
        patrol: patrolOf(points, 1),
        sees: false,
        /** 自分で最後に見た位置と時刻。 */
        memory: { value: new Vector3(), time: Number.NEGATIVE_INFINITY },
        /** 向かっている地点。巡回中は null。 */
        target: null as Vector3 | null,
      };
    });
    type Guard = (typeof guards)[number];
    const known = floorRing(palette.ink, 0.3);
    const knownLabel = context.label("");
    scene.add(view, known, knownLabel);
    const settleTags = stackTags(
      context,
      [...guards.map(({ body }) => body.tag), player.tag],
      [knownLabel]
    );
    context.onPick(player.walkTo);

    const table = tablePanel(context, {
      title: "",
      width: 336,
      rem: 21,
      rows: 5,
      columns: [
        { title: "項目", x: 6 },
        { title: "値", x: 104 },
        { title: "書いた見張り", x: 204 },
        { title: "経過", x: 330, anchor: "end" },
      ],
    });

    /** 黒板。書いた順に残し、同じ項目は新しいものを使う。 */
    let board: (Entry & { key: string })[] = [];
    let now = 0;
    let caught = 0;
    let caughtAt = Number.NEGATIVE_INFINITY;
    let settings = "";

    const write = (key: string, value: Entry["value"], writer: GuardName) => {
      board.push({ key, value, writer, time: now });
    };
    /** 黒板を読む。ほかの見張りが書いた項目は、遅れて届く。 */
    const read = (key: string, reader?: GuardName) =>
      board.findLast(
        (entry) =>
          entry.key === key &&
          (reader === undefined ||
            entry.writer === reader ||
            entry.time <= now - Number(params["delay"]))
      );
    /** 新しい位置が書かれなくなったら、担当も含めて黒板を空にする。それまでは、使う位置だけを残す。 */
    const tidy = () => {
      const latest = read(POSITION);
      if (!latest || latest.time < now - Number(params["expiry"])) {
        board = [];
        return;
      }
      // しばらく見失った後では、もう届いている位置のほうが HISTORY より古いことがある
      const arrived = board.findLast(
        ({ key, time }) =>
          key === POSITION && time <= now - Number(params["delay"])
      );
      const oldest = Math.min(now - HISTORY, arrived?.time ?? now);
      board = board.filter(
        ({ key, time }) => key !== POSITION || time >= oldest
      );
    };

    /**
     * 担当の方向。まだなければ、空いている中で近い側に、自分の名前を書く。
     * 2 人が同じ側を選ばないよう、担当は遅れなしで読む。
     */
    const claimSide = (guard: Guard, enemy: Vector3) => {
      const mine = SIDES.find(
        ({ name }) => read(sideKey(name))?.value === guard.name
      );
      if (mine) {
        return mine;
      }
      const distance = ({ offset }: (typeof SIDES)[number]) =>
        guard.body.position.distanceTo(
          enemy.clone().addScaledVector(offset, SURROUND)
        );
      const [free] = SIDES.filter(
        ({ name }) => read(sideKey(name)) === undefined
      ).toSorted((a, b) => distance(a) - distance(b));
      if (free) {
        write(sideKey(free.name), guard.name, guard.name);
      }
      return free;
    };
    /** 黒板だけを見て、行き先を決める。敵が今どこにいるかは使わない。 */
    const targetFromBoard = (guard: Guard) => {
      const entry = read(POSITION, guard.name);
      if (!entry || typeof entry.value === "string") {
        return null;
      }
      const side = claimSide(guard, entry.value);
      const spot = entry.value
        .clone()
        .addScaledVector(side?.offset ?? new Vector3(), SURROUND);
      return walkable(map, cellAt(map, spot.x, spot.z)) ? spot : entry.value;
    };
    const targetFromMemory = ({ memory }: Guard) =>
      now - memory.time < Number(params["expiry"]) ? memory.value : null;

    const look = (guard: Guard, shared: boolean) => {
      guard.sees = guard.body.sees(player.position, SIGHT);
      if (!guard.sees) {
        return;
      }
      guard.memory = { value: player.position.clone(), time: now };
      if (shared) {
        write(POSITION, player.position.clone(), guard.name);
      }
    };
    const decide = (guard: Guard, shared: boolean) => {
      if (guard.sees) {
        return player.position;
      }
      return shared ? targetFromBoard(guard) : targetFromMemory(guard);
    };
    const move = (guard: Guard, dt: number) => {
      const { body, target } = guard;
      if (!target) {
        guard.patrol(body);
      } else if (
        body.position.distanceTo(target) > (guard.sees ? KEEP_AWAY : 0.2)
      ) {
        body.goTo(target);
      } else {
        body.stop();
      }
      body.update(dt, target ? RUN_SPEED : PATROL_SPEED);
    };
    const draw = ({ body, fan, spot, line, color, target, sees }: Guard) => {
      fan.draw(body.position, { ...SIGHT, heading: body.heading, color });
      const going = target !== null && !sees;
      spot.visible = going;
      line.visible = going;
      if (target) {
        spot.position.copy(target);
        line.setPoints([
          body.position.clone().setY(0.05),
          target.clone().setY(0.05),
        ]);
      }
    };

    const boardRows = (): TableRow[] => {
      const keys = [POSITION, ...SIDES.map(({ name }) => sideKey(name))];
      return keys.map((key) => {
        const entry = read(key);
        if (!entry) {
          return { cells: [key, "—", "", ""], color: "#6b6660" };
        }
        const age = now - entry.time;
        const { color } =
          GUARDS.find(({ name }) => name === entry.writer) ?? GUARDS[0];
        return {
          cells: [
            key,
            textOf(entry.value),
            entry.writer,
            `${age.toFixed(1)} 秒`,
          ],
          color,
          glow: clamp(1 - age / GLOW, 0, 1),
        };
      });
    };
    const memoryRows = (): TableRow[] =>
      guards.map((guard) => {
        const target = targetFromMemory(guard);
        const age = now - guard.memory.time;
        return target
          ? {
              cells: [
                `${guard.name} の記憶`,
                textOf(target),
                guard.name,
                `${age.toFixed(1)} 秒`,
              ],
              color: guard.color,
              glow: clamp(1 - age / GLOW, 0, 1),
            }
          : { cells: [`${guard.name} の記憶`, "—", "", ""], color: "#6b6660" };
      });

    const describe = (shared: boolean, finders: string, active: number) => {
      if (now - caughtAt < RESPAWN_WAIT && active === 0) {
        return "2 人の見張りに挟まれて、プレイヤーがつかまった。遠くの地点から、もう一度歩き始める。";
      }
      if (!shared) {
        return active === 0
          ? "見張りごとの記憶だけ。だれかが見つけても、ほかの見張りには伝わらない。"
          : `見つけた見張りだけが追うので、挟み込めない。残りの ${GUARDS.length - active} 人は、知らないまま巡回を続ける。`;
      }
      if (active === 0) {
        return "黒板は空。見張りは決めた道を回り、だれかがプレイヤーを見つけるのを待つ。";
      }
      if (finders !== "") {
        return `${finders} が位置を黒板に書いた。ほかの見張りは、空いている方向に自分の名前を書き、その側へ回る。`;
      }
      return "だれからも見えていない。黒板に残った位置の周りへ集まり、古くなったら消して巡回へ戻る。";
    };

    return {
      update({ dt }) {
        now += dt;
        const shared = params["mode"] !== "private";
        if (settings !== String(params["mode"])) {
          settings = String(params["mode"]);
          board = [];
          caught = 0;
        }
        // 見つかったプレイヤーは、4 人全員から見えない所へ逃げる
        const spotted = guards.some(({ sees }) => sees);
        player.update(
          dt,
          spotted ? FLEE_SPEED : 1.2,
          spotted ? guards.map(({ body }) => body.position) : []
        );
        for (const guard of guards) {
          look(guard, shared);
        }
        tidy();
        for (const guard of guards) {
          guard.target = decide(guard, shared);
          move(guard, dt);
          draw(guard);
        }
        const near = guards.filter(
          ({ sees, body }) =>
            sees && body.position.distanceTo(player.position) < CATCH_RANGE
        ).length;
        if (near >= CATCH_COUNT) {
          caught++;
          caughtAt = now;
          player.respawn(
            guards.map(({ body }) => body.position),
            RESPAWN_WAIT
          );
          board = [];
          for (const guard of guards) {
            guard.memory.time = Number.NEGATIVE_INFINITY;
          }
        }

        const entry = shared ? read(POSITION) : undefined;
        known.visible = entry !== undefined;
        knownLabel.visible = known.visible && !guards.some(({ sees }) => sees);
        if (entry && typeof entry.value !== "string") {
          known.position.copy(entry.value);
          knownLabel.position.copy(entry.value).setY(0.3);
          knownLabel.setText(`${(now - entry.time).toFixed(0)} 秒前の位置`);
        }
        settleTags(dt);
        table.setTitle(shared ? "黒板の中身" : "見張りごとの記憶");
        table.paint(shared ? boardRows() : memoryRows());
        const active = guards.filter(({ target }) => target !== null).length;
        const finders = guards
          .filter(({ sees }) => sees)
          .map(({ name }) => name)
          .join("・");
        context.readout("動いている見張り", `${active} / ${GUARDS.length}`);
        context.readout("つかまえた回数", `${caught}`);
        context.caption(describe(shared, finders, active));
      },
      dispose() {
        view.dispose();
      },
    };
  },
};
