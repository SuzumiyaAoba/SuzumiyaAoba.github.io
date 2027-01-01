import { CylinderGeometry, Group, Mesh, TorusGeometry, Vector3 } from "three";
import { cannon, MUZZLE } from "../../cannon";
import { flagstones } from "../../flagstones";
import { part, solidProp } from "../../flora";
import { marker, palette, rng, segments, standard, trail } from "../../kit";
import { moonlight } from "../../night";
import { hudGraph, reserveRight } from "../../widgets";
import type { DemoModule } from "../../types";

const SUBSTEPS = 8;
const FOV = 40;
const RATIOS = [0.35, 1, 2.5] as const;
const COLORS = [palette.coral, palette.cyan, palette.violet] as const;
const NAMES = [
  "ζ = 0.35（不足減衰）",
  "ζ = 1（臨界減衰）",
  "ζ = 2.5（過減衰）",
] as const;

/** 砲台の間隔と、砲身の高さ、的までの距離（m）。 */
const LANE = 3.7;
const HEIGHT = 0.85;
const RANGE = 3.2;
/** 砲台から見た的の向き（ラジアン。正面が 0、右が正）。 */
const BEARINGS = [-0.46, 0, 0.46] as const;

/** 初期ずれ 1・初速 0 から目標へ向かうときの「進み具合」（0 → 1）。 */
function stepResponse(zeta: number, omega: number, t: number) {
  let x: number;
  if (zeta < 0.999) {
    const wd = omega * Math.sqrt(1 - zeta * zeta);
    x =
      Math.exp(-zeta * omega * t) *
      (Math.cos(wd * t) + ((zeta * omega) / wd) * Math.sin(wd * t));
  } else if (zeta < 1.001) {
    x = (1 + omega * t) * Math.exp(-omega * t);
  } else {
    const root = Math.sqrt(zeta * zeta - 1);
    const r1 = -omega * (zeta - root);
    const r2 = -omega * (zeta + root);
    x = (r2 * Math.exp(r1 * t) - r1 * Math.exp(r2 * t)) / (r2 - r1);
  }
  return 1 - x;
}

function settleTime(zeta: number, omega: number) {
  let last = 0;
  for (let t = 0; t < 10; t += 0.005) {
    if (Math.abs(1 - stepResponse(zeta, omega, t)) > 0.02) {
      last = t;
    }
  }
  return last;
}

/** 砲台から bearing の向きへ distance だけ離れた、砲身の高さの点。 */
const aimAt = (bearing: number, distance: number, out = new Vector3()) =>
  out.set(Math.sin(bearing) * distance, HEIGHT, -Math.cos(bearing) * distance);

/** 的に描く円。 */
const disc = (radius: number, z: number, color: string) =>
  part(
    new CylinderGeometry(radius, radius, 0.04, 24)
      .rotateX(Math.PI / 2)
      .translate(0, 0, z),
    color
  );

/** 柱に付いた丸い的。+Z を向く。狙う的は、まわりの輪が光る。 */
function bullseye() {
  const board = solidProp([
    disc(0.32, 0, "#d9d4ca"),
    disc(0.22, 0.012, "#a8443d"),
    disc(0.11, 0.024, "#d9d4ca"),
    part(
      new CylinderGeometry(0.035, 0.05, HEIGHT, 8).translate(
        0,
        -HEIGHT / 2,
        -0.05
      ),
      "#6f665b"
    ),
  ]);
  const lamp = new Mesh(
    new TorusGeometry(0.37, 0.035, 10, 40),
    standard(palette.amber, { emissive: 1.6 })
  );
  return Object.assign(new Group().add(board, lamp), { lamp });
}

export const demo: DemoModule = {
  alt: "横に並んだ 3 台の砲台が、点灯した的へ向き直るデモ。3 台は減衰比だけが違う。不足減衰の砲台は的を行き過ぎて左右に揺れ、過減衰の砲台は遅れてゆっくり近づき、臨界減衰の砲台は揺れずに最も早く的に収まる。",
  camera: { position: [0, 6.3, 7.3], target: [0, 0.1, 0], fov: FOV },
  studio: false,
  bloom: { strength: 0.6, radius: 0.4, threshold: 0.85 },
  controls: [
    {
      type: "range",
      key: "omega",
      label: "固有角振動数 ω（反応の速さ）",
      min: 3,
      max: 20,
      step: 0.5,
      value: 9,
      format: (value) => `${value.toFixed(1)} rad/s`,
    },
    {
      type: "range",
      key: "interval",
      label: "的が切り替わる間隔",
      min: 0.6,
      max: 3,
      step: 0.1,
      value: 1.6,
      format: (value) => `${value.toFixed(1)} 秒`,
    },
  ],
  legend: COLORS.map((color, index) => ({ color, label: NAMES[index] ?? "" })),
  setup(context) {
    const { scene, params } = context;
    const random = rng(21);
    scene.add(moonlight(), flagstones(12.6, 6.6, { tile: 0.6 }));

    const turrets = RATIOS.map((zeta, index) => {
      const color = COLORS[index] ?? palette.ink;
      const lane = new Group();
      lane.position.set((index - 1) * LANE, 0, 1.75);
      const { group, head } = cannon(HEIGHT);
      const boards = BEARINGS.map((bearing) => {
        const board = bullseye();
        aimAt(bearing, RANGE + 0.08, board.position);
        board.rotation.y = -bearing;
        return board;
      });
      const beam = segments([], color, { width: 3.4 });
      const dot = marker(color, 0.075);
      dot.material.emissiveIntensity = 2.4;
      const sweep = trail(30, color, { width: 3 });
      const label = context.label(`ζ = ${zeta}`, { color });
      // 砲身やビームに重ならないように、奥の的の上に出す
      label.position.set(0, HEIGHT + 0.85, -RANGE);
      lane.add(group, ...boards, beam, dot, sweep, label);
      scene.add(lane);
      return { zeta, head, boards, beam, dot, sweep, bearing: 0, speed: 0 };
    });

    reserveRight(context, FOV, 200);
    const graph = hudGraph(context, {
      title: "止まった状態から切り替わったときの進み具合",
      min: -0.1,
      max: 1.5,
      xMax: 1.5,
      xLabel: "1.5 秒",
    });
    let lastOmega = 0;
    let settleTimes: number[] = [];
    let sinceJump = 0;
    let lit = 1;

    /** 砲台の向きを、的の向きへ引くばねとダンパーで動かす。 */
    const turn = (
      turret: (typeof turrets)[number],
      goal: number,
      omega: number,
      dt: number
    ) => {
      const h = dt / SUBSTEPS;
      const steps = dt > 0 ? SUBSTEPS : 0;
      for (let step = 0; step < steps; step++) {
        const pull =
          omega * omega * (goal - turret.bearing) -
          2 * turret.zeta * omega * turret.speed;
        turret.speed += pull * h;
        turret.bearing += turret.speed * h;
      }
      turret.head.rotation.y = Math.PI / 2 - turret.bearing;
      const end = aimAt(turret.bearing, RANGE, turret.dot.position);
      turret.beam.setPoints([aimAt(turret.bearing, MUZZLE), end]);
      turret.sweep.push(end);
    };

    return {
      update({ dt }) {
        const omega = Number(params["omega"]);
        if (omega !== lastOmega) {
          lastOmega = omega;
          settleTimes = RATIOS.map((zeta) => settleTime(zeta, omega));
          graph.setSeries(
            RATIOS.map((zeta, index) => ({
              fn: (t: number) => stepResponse(zeta, omega, t),
              color: COLORS[index] ?? palette.ink,
            }))
          );
        }
        sinceJump += dt;
        if (sinceJump > Number(params["interval"])) {
          sinceJump = 0;
          // いまの的とは別の的を選ぶ
          lit = (lit + 1 + Math.floor(random() * 2)) % BEARINGS.length;
        }
        graph.setMarker(Math.min(1.5, sinceJump));
        for (const turret of turrets) {
          turn(turret, BEARINGS[lit] ?? 0, omega, dt);
          for (const [index, board] of turret.boards.entries()) {
            board.lamp.visible = index === lit;
          }
        }
        for (const index of RATIOS.keys()) {
          context.readout(
            `${NAMES[index]?.split("（")[0] ?? ""} の整定時間`,
            `${(settleTimes[index] ?? 0).toFixed(2)} 秒`
          );
        }
        context.caption(
          "同じ硬さ（ω）でも、減衰が足りなければ揺れ、多すぎれば遅れる。ζ = 1 は「揺れない範囲で最も速い」境界。"
        );
      },
    };
  },
};
