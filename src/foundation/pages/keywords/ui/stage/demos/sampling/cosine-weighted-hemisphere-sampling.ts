import { BoxGeometry, Group, Mesh, MeshStandardMaterial, Vector3 } from "three";
import { convergenceChart } from "../../charts";
import type { Curve } from "../../charts";
import { pixelPicture } from "../../flat-stage";
import {
  TAU,
  clamp,
  fixedStep,
  palette,
  pointCloud,
  rng,
  segments,
} from "../../kit";
import {
  ROOM_BOXES,
  ROOM_SIZE,
  estimateSky,
  exactSky,
  hemisphereDirection,
  roomDistance,
  skyWeight,
} from "../../sky-room";
import type { HemisphereMethod } from "../../sky-room";
import type { DemoContext, DemoModule } from "../../types";
import { handle, hudGraph, reserveRight } from "../../widgets";

const FOV = 38;
/** 左右の部屋の中心。 */
const SIDES: readonly {
  method: HemisphereMethod;
  name: string;
  color: string;
  x: number;
}[] = [
  { method: "even", name: "半球に一様", color: palette.coral, x: -2.35 },
  { method: "cosine", name: "余弦重み", color: palette.lime, x: 2.35 },
];
/** 床の明るさを書き込む絵の 1 辺の画素数と、1 フレームに飛ばす光線の数。 */
const TEXELS = 72;
const RAYS_PER_FRAME = 40_000;
const RAY_LENGTH = 1.9;
/** 1 秒に、つかめる点から光線を飛ばし直す回数。 */
const REDRAWS = 2;
/** 半球の半径と、点と線の数の上限。 */
const DOME = 1.75;
const MOST_DOTS = 1000;
const LIFTS = 48;

/** 光線を、数える重みの大きさで太さの違う 4 組に分けて描く。 */
function rayFan() {
  const groups = [0, 1, 2, 3].map((level) =>
    segments([], palette.sky, {
      width: 1.1 + level * 0.9,
      opacity: 0.35 + level * 0.2,
    })
  );
  const blocked = segments([], palette.muted, { width: 1.1, opacity: 0.55 });
  const group = new Group();
  group.add(...groups, blocked);
  /** 床の点 (x, z) から rays 本を飛ばし、見積もった明るさを返す。 */
  const cast = (
    method: HemisphereMethod,
    at: Vector3,
    options: { rays: number; hasWalls: boolean; random: () => number }
  ) => {
    const lines: Vector3[][] = [[], [], [], []];
    const stopped: Vector3[] = [];
    let sum = 0;
    const from = new Vector3(at.x, 0.02, at.z);
    for (let index = 0; index < options.rays; index++) {
      const ray = hemisphereDirection(
        method,
        options.random(),
        options.random()
      );
      const distance = options.hasWalls
        ? roomDistance(at.x, at.z, ray)
        : Number.POSITIVE_INFINITY;
      const end = from
        .clone()
        .addScaledVector(new Vector3(...ray), Math.min(distance, RAY_LENGTH));
      if (Number.isFinite(distance)) {
        stopped.push(from, end);
      } else {
        const weight = skyWeight(method, ray[1]);
        sum += weight;
        lines[Math.min(3, Math.floor(weight * 2))]?.push(from, end);
      }
    }
    for (const [level, line] of groups.entries()) {
      line.setPoints(lines[level] ?? []);
      line.visible = (lines[level]?.length ?? 0) > 0;
    }
    blocked.setPoints(stopped);
    blocked.visible = stopped.length > 0;
    return sum / options.rays;
  };
  return { group, cast };
}

/** 空の光だけで照らした部屋。床の明るさを 1 画素ずつ見積もって塗る。 */
function litRoom(context: DemoContext, method: HemisphereMethod) {
  const group = new Group();
  const floor = pixelPicture(context, TEXELS);
  floor.mesh.scale.setScalar(ROOM_SIZE);
  floor.mesh.rotation.x = -Math.PI / 2;
  floor.mesh.position.set(-ROOM_SIZE / 2, 0.012, ROOM_SIZE / 2);
  const material = new MeshStandardMaterial({
    color: "#7d8796",
    roughness: 0.9,
  });
  const walls = new Group();
  for (const { min, max } of ROOM_BOXES) {
    const box = new Mesh(
      new BoxGeometry(max[0] - min[0], max[1] - min[1], max[2] - min[2]),
      material
    );
    box.position.set(
      (min[0] + max[0]) / 2,
      (min[1] + max[1]) / 2,
      (min[2] + max[2]) / 2
    );
    box.castShadow = true;
    walls.add(box);
  }
  const fan = rayFan();
  group.add(floor.mesh, walls, fan.group);

  const texelAt = (index: number) => ((index + 0.5) / TEXELS - 0.5) * ROOM_SIZE;
  let next = 0;
  let random = rng(17);
  const restart = () => {
    next = 0;
    random = rng(17);
  };
  /** 奥の行から順に、budget 本までの光線で床を塗る。 */
  const bake = (rays: number, hasWalls: boolean, budget: number) => {
    const total = TEXELS * TEXELS;
    if (next >= total) {
      return;
    }
    const until = Math.min(total, next + Math.ceil(budget / rays));
    for (; next < until; next++) {
      const column = next % TEXELS;
      const row = Math.floor(next / TEXELS);
      const light = estimateSky(method, texelAt(column), texelAt(row), {
        rays,
        hasWalls,
        random,
      });
      const tone = (albedo: number) =>
        255 * clamp(light * albedo * 0.78) ** (1 / 2.2);
      floor.setPixel(column, row, tone(0.92), tone(0.84), tone(0.7));
    }
    floor.commit();
  };
  return { group, walls, fan, restart, bake };
}

/** 選んだ向きを半球の上に点で打ち、真下の円盤へ写した図。 */
function dottedDome(method: HemisphereMethod, color: string) {
  const group = new Group();
  const arcs: Vector3[] = [];
  const ringAt = (height: number, radius: number) => {
    for (let step = 0; step < 72; step++) {
      for (const at of [step, step + 1]) {
        const turn = (at / 72) * TAU;
        arcs.push(
          new Vector3(Math.cos(turn) * radius, height, Math.sin(turn) * radius)
        );
      }
    }
  };
  for (const tilt of [30, 60, 90]) {
    const angle = (tilt * Math.PI) / 180;
    ringAt(Math.cos(angle) * DOME + 0.012, Math.sin(angle) * DOME);
  }
  for (let rib = 0; rib < 8; rib++) {
    const turn = (rib / 8) * TAU;
    for (let step = 0; step < 24; step++) {
      for (const at of [step, step + 1]) {
        const tilt = (at / 24) * (Math.PI / 2);
        arcs.push(
          new Vector3(
            Math.cos(turn) * Math.sin(tilt) * DOME,
            Math.cos(tilt) * DOME + 0.012,
            Math.sin(turn) * Math.sin(tilt) * DOME
          )
        );
      }
    }
  }
  const dots = pointCloud(MOST_DOTS, { size: 13, color });
  const flat = pointCloud(MOST_DOTS, { size: 10, color: palette.amber });
  const lifts = segments([], palette.amber, { width: 1.2, opacity: 0.45 });
  group.add(
    segments(arcs, palette.muted, { width: 1, opacity: 0.45 }),
    dots,
    flat,
    lifts
  );

  const random = rng(method === "even" ? 70 : 102);
  const directions = Array.from({ length: MOST_DOTS }, () =>
    hemisphereDirection(method, random(), random())
  );
  for (const [index, [x, y, z]] of directions.entries()) {
    dots.positions.set([x * DOME, y * DOME, z * DOME], index * 3);
    flat.positions.set([x * DOME, 0.02, z * DOME], index * 3);
  }
  dots.commit();
  flat.commit();
  lifts.setPoints(
    directions
      .slice(0, LIFTS)
      .flatMap(([x, y, z]) => [
        new Vector3(x * DOME, 0.02, z * DOME),
        new Vector3(x * DOME, y * DOME, z * DOME),
      ])
  );
  const show = (count: number, hasLifts: boolean) => {
    dots.geometry.setDrawRange(0, count);
    flat.geometry.setDrawRange(0, count);
    lifts.visible = hasLifts;
  };
  /** 法線から 60° より寝た向きの割合。 */
  const lowShare = (count: number) =>
    directions.slice(0, count).filter(([, height]) => height < 0.5).length /
    count;
  return { group, show, lowShare };
}

const percent = (value: number) => `${(value * 100).toFixed(0)}%`;

const describe = (isRoom: boolean, hasWalls: boolean) => {
  if (!isRoom) {
    return "余弦重みの点を真下へ写すと、円盤の上に均等に散らばる。一様に選んだ点は、ふちに集まる。";
  }
  return hasWalls
    ? "どの点からも同じ本数を飛ばし、空に抜けた光線で明るさを見積もる。余弦重みの床は、ざらつきが少ない。"
    : "遮る物がないと、余弦重みではどの光線も同じ重みで数えるので、床はまったくざらつかない。";
};

export const demo: DemoModule = {
  alt: "床の各点から半球の方向へ光線を飛ばし、空がどれだけ見えるかで床の明るさを求めるデモ。左の部屋は半球に一様に、右の部屋は法線に近い向きを多く選ぶ余弦重みで、同じ本数の光線を飛ばす。右の床の方がざらつきが少なく、何も遮らない所ではまったくざらつかない。向きを半球に点で打つ図では、余弦重みの点を真下の円盤へ写すと、円盤の上に均等に散らばる。一様に選んだ点を写すと、円盤のふちに集まる。",
  camera: { position: [0, 5.3, 8.1], target: [0, 0.42, -0.1], fov: FOV },
  controls: [
    {
      type: "select",
      key: "view",
      label: "見るもの",
      value: "room",
      options: [
        { value: "room", label: "床の明るさを求める" },
        { value: "dome", label: "選んだ向きを半球に打つ" },
      ],
    },
    {
      type: "range",
      key: "rays",
      label: "1 点から飛ばす光線の数",
      min: 0,
      max: 6,
      step: 1,
      value: 4,
      format: (value) => String(2 ** value),
      when: { key: "view", is: ["room"] },
    },
    {
      type: "toggle",
      key: "walls",
      label: "壁と屋根",
      value: true,
      when: { key: "view", is: ["room"] },
    },
    {
      type: "range",
      key: "dots",
      label: "打つ点の数",
      min: 50,
      max: MOST_DOTS,
      step: 50,
      value: 400,
      when: { key: "view", is: ["dome"] },
    },
    {
      type: "toggle",
      key: "lifts",
      label: "円盤と半球を結ぶ線",
      value: true,
      when: { key: "view", is: ["dome"] },
    },
  ],
  legend: [
    {
      color: palette.sky,
      label: "空に抜けた光線（太いほど、明るさによく効く）",
      when: [{ key: "view", is: ["room"] }],
    },
    {
      color: palette.muted,
      label: "壁や屋根に当たった光線",
      when: [{ key: "view", is: ["room"] }],
    },
    {
      color: palette.amber,
      label: "つかめる点",
      when: [{ key: "view", is: ["room"] }],
    },
    {
      color: palette.amber,
      label: "円盤へ写した点",
      when: [{ key: "view", is: ["dome"] }],
    },
  ],
  hint: "「床の明るさを求める」では、黄色い点を床の上でドラッグできます。",
  setup(context) {
    const { scene, params } = context;
    reserveRight(context, FOV, 262);
    const rooms = SIDES.map(({ method, x }) => {
      const room = litRoom(context, method);
      room.group.position.x = x;
      return room;
    });
    const domes = SIDES.map(({ method, color, x }) => {
      const dome = dottedDome(method, color);
      dome.group.position.x = x;
      return dome;
    });
    const probes = SIDES.map(({ x }) => {
      const probe = handle(palette.amber, 0.085);
      probe.position.set(x - 0.75, 0.06, 0.35);
      return probe;
    });
    for (const { name, color, x } of SIDES) {
      const label = context.label(name, { color });
      label.position.set(x, 0, ROOM_SIZE / 2 + 0.42);
      scene.add(label);
    }
    scene.add(
      ...rooms.map(({ group }) => group),
      ...domes.map(({ group }) => group),
      ...probes
    );

    const chart = convergenceChart(context, {
      title: "光線の数と、床の明るさの誤差",
      xMax: 256,
      yMin: 0.02,
      yMax: 1,
    });
    const angles = hudGraph(context, {
      title: "法線からの角度と、選ぶ割合",
      max: 1.2,
      xStart: "真上",
      xLabel: "真横",
    });
    angles.setSeries([
      {
        fn: (t) => Math.sin((t * Math.PI) / 2),
        color: palette.coral,
      },
      { fn: (t) => Math.sin(t * Math.PI), color: palette.lime },
    ]);

    /** 床を格子状に調べ、光線の数と誤差の関係を求める。 */
    const measure = (hasWalls: boolean) => {
      const spots = Array.from({ length: 64 }, (_, index) =>
        exactSky(
          (((index % 8) + 0.5) / 8 - 0.5) * ROOM_SIZE,
          ((Math.floor(index / 8) + 0.5) / 8 - 0.5) * ROOM_SIZE,
          hasWalls,
          24
        )
      );
      return SIDES.map(({ method, color }): Curve => {
        const variance =
          spots.reduce((sum, spot) => sum + spot.variance[method], 0) /
          spots.length;
        return {
          color,
          points: [
            [1, Math.sqrt(variance)],
            [256, Math.sqrt(variance / 256)],
          ],
        };
      });
    };

    let settings = "";
    let random = rng(9);
    let tick = fixedStep(1 / REDRAWS, 1);
    let answer = 0;

    const probeAt = (side: number) => {
      const probe = probes[side];
      const room = SIDES[side];
      return new Vector3(
        (probe?.position.x ?? 0) - (room?.x ?? 0),
        0,
        probe?.position.z ?? 0
      );
    };
    const castRays = () => {
      const rays = 2 ** Number(params["rays"]);
      const hasWalls = params["walls"] === true;
      const guesses = rooms.map(({ fan }, side) =>
        fan.cast(SIDES[side]?.method ?? "even", probeAt(side), {
          rays,
          hasWalls,
          random,
        })
      );
      context.readout(
        "黄色い点の見積もり（左 / 右）",
        guesses.map((guess) => guess.toFixed(2)).join(" / ")
      );
      context.readout("正しい明るさ（空が全部見えれば 1）", answer.toFixed(2));
    };
    const moveProbes = () => {
      const { x, z } = probeAt(0);
      answer = exactSky(x, z, params["walls"] === true).light;
      castRays();
    };
    for (const [side, probe] of probes.entries()) {
      const center = SIDES[side]?.x ?? 0;
      const limit = ROOM_SIZE / 2 - 0.08;
      context.draggable(probe, {
        clamp: (position) => {
          position.x = center + clamp(position.x - center, -limit, limit);
          position.z = clamp(position.z, -limit, limit);
        },
        // もう一方の部屋の点も、同じ場所へ動かす
        onDrag: ({ x, z }) => {
          probes[1 - side]?.position.set(
            x - center + (SIDES[1 - side]?.x ?? 0),
            probe.position.y,
            z
          );
          moveProbes();
        },
      });
    }

    const beginRoom = (rays: number, hasWalls: boolean) => {
      for (const { walls, restart } of rooms) {
        walls.visible = hasWalls;
        restart();
      }
      random = rng(9);
      tick = fixedStep(1 / REDRAWS, 1);
      const curves = measure(hasWalls);
      chart.draw(curves, rays);
      context.readout(
        "床全体の誤差（左 / 右）",
        curves
          .map(({ points }) =>
            ((points[0]?.[1] ?? 0) / Math.sqrt(rays)).toFixed(3)
          )
          .join(" / ")
      );
      moveProbes();
    };
    const beginDome = (count: number, hasLifts: boolean) => {
      for (const { show } of domes) {
        show(count, hasLifts);
      }
      context.readout(
        "60° より寝た向きの割合（左 / 右）",
        domes.map(({ lowShare }) => percent(lowShare(count))).join(" / ")
      );
    };
    const begin = (isRoom: boolean) => {
      for (const { group } of rooms) {
        group.visible = isRoom;
      }
      for (const { group } of domes) {
        group.visible = !isRoom;
      }
      for (const probe of probes) {
        probe.visible = isRoom;
      }
      chart.setVisible(isRoom);
      angles.setVisible(!isRoom);
      const names = isRoom
        ? ["60° より寝た向きの割合（左 / 右）"]
        : [
            "床全体の誤差（左 / 右）",
            "黄色い点の見積もり（左 / 右）",
            "正しい明るさ（空が全部見えれば 1）",
          ];
      for (const name of names) {
        context.readout(name, "");
      }
    };

    return {
      update({ dt }) {
        const isRoom = params["view"] === "room";
        const rays = 2 ** Number(params["rays"]);
        const hasWalls = params["walls"] === true;
        const now = isRoom
          ? `room|${rays}|${hasWalls}`
          : `dome|${params["dots"]}|${params["lifts"]}`;
        if (now !== settings) {
          settings = now;
          begin(isRoom);
          if (isRoom) {
            beginRoom(rays, hasWalls);
          } else {
            beginDome(Number(params["dots"]), params["lifts"] === true);
          }
        }
        if (isRoom) {
          for (const { bake } of rooms) {
            bake(rays, hasWalls, RAYS_PER_FRAME / rooms.length);
          }
          tick(dt, castRays);
        }
        context.caption(describe(isRoom, hasWalls));
      },
    };
  },
};
