import {
  Color,
  CylinderGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  SphereGeometry,
  Vector3,
} from "three";
import { palette, standard } from "../../kit";
import type { DemoContext, DemoModule } from "../../types";
import { historyGraph, hudCanvas, reserveRight } from "../../widgets";

/** 弾が消えるまでの秒数。 */
const LIFE = 2.6;
const MAX_RATE = 700;
const MAX_DRAWN = Math.ceil(MAX_RATE * LIFE) + 100;
/** 弾 1 個を作るときに確保されるメモリの見積もり（バイト）。 */
const BYTES_PER_BULLET = 160;
/** この量のごみが溜まると、ガベージコレクションが走ることにする（バイト）。 */
const COLLECT_AT = 160_000;
/** ガベージコレクションで止まる秒数。見て分かるように、実際より長くしている。 */
const COLLECT_TIME = 0.35;
const FOV = 45;
const FREE_SLOT = "#3a3733";

type Bullet = { position: Vector3; velocity: Vector3; age: number };

const createBullet = (): Bullet => ({
  position: new Vector3(),
  velocity: new Vector3(),
  age: 0,
});

/** 弾の用意の仕方。take で 1 つ受け取り、消えたら release で返す。 */
type BulletSource = {
  take: () => Bullet | undefined;
  release: (bullet: Bullet) => void;
};

/** 決まった数だけ先に作っておき、使い回す。 */
function pooledBullets(size: number) {
  const bullets = Array.from({ length: size }, createBullet);
  const slotOf = new Map(bullets.map((bullet, slot) => [bullet, slot]));
  const used = new Uint8Array(size);
  const free = bullets.toReversed();
  const source: BulletSource = {
    take() {
      const bullet = free.pop();
      if (bullet) {
        used[slotOf.get(bullet) ?? 0] = 1;
      }
      return bullet;
    },
    release(bullet) {
      used[slotOf.get(bullet) ?? 0] = 0;
      free.push(bullet);
    },
  };
  return { source, used };
}

/** プールの枠を 1 マスずつ並べた図。 */
function slotPanel(context: DemoContext) {
  const columns = 48;
  const cell = 9;
  const { canvas, paint, setTitle, setVisible } = hudCanvas(context, {
    title: "プールの枠",
    height: cell * 34,
  });
  const draw = (used: Uint8Array) => {
    if (!paint) {
      return;
    }
    paint.clearRect(0, 0, canvas.width, canvas.height);
    for (const [slot, isUsed] of used.entries()) {
      paint.fillStyle = isUsed === 1 ? palette.lime : FREE_SLOT;
      paint.fillRect(
        (slot % columns) * cell,
        Math.floor(slot / columns) * cell,
        cell - 2,
        cell - 2
      );
    }
  };
  return { draw, setTitle, setVisible };
}

const CAPTIONS = {
  pool: "先に作っておいた弾を、撃つときに取り出し、消えたら空きへ戻す。撃っている間に新しく作る弾はないので、ごみも出ない。",
  short:
    "空いている枠がなく、撃てなかった弾がある。同時に飛ぶ弾の数は「撃つ数 × 消えるまでの 2.6 秒」なので、それより多めに用意する。",
  fresh:
    "撃つたびに弾を作り、消えたら捨てる。捨てた弾はごみとして溜まり、一定の量で回収が走る。回収の間は弾が止まる（止まる長さは誇張）。",
};

export const demo: DemoModule = {
  alt: "たくさん作ってはすぐに消える弾を、オブジェクトプールで使い回すデモ。砲台が渦巻き状に弾を撃ち続ける。プールでは、決まった数の弾を先に作り、消えた弾を空きに戻して次に使う。枠の図で、使っている枠と空いている枠が分かる。撃つたびに作って捨てる方法では、捨てた弾がごみとして溜まり、回収のたびに全体が一瞬止まる。",
  camera: { position: [0, 11, 7], target: [0, 0, 0.3], fov: FOV, orbit: false },
  controls: [
    {
      type: "select",
      key: "mode",
      label: "弾の用意の仕方",
      value: "pool",
      options: [
        { value: "pool", label: "オブジェクトプールで使い回す" },
        { value: "fresh", label: "撃つたびに作って捨てる" },
      ],
    },
    {
      type: "range",
      key: "rate",
      label: "1 秒に撃つ弾の数",
      min: 50,
      max: MAX_RATE,
      step: 50,
      value: 400,
    },
    {
      type: "range",
      key: "pool",
      label: "プールの大きさ",
      min: 200,
      max: 1600,
      step: 100,
      value: 1200,
      when: { key: "mode", is: ["pool"] },
    },
  ],
  legend: [
    { color: palette.amber, label: "弾" },
    { color: palette.lime, label: "使っている枠" },
    { color: palette.coral, label: "ごみの量と、回収中の砲台" },
  ],
  setup(context) {
    const { scene, params } = context;
    reserveRight(context, FOV, 262);
    const turretMaterial = standard(palette.sky, { emissive: 0.3 });
    const turret = new Mesh(
      new CylinderGeometry(0.35, 0.5, 0.6, 16),
      turretMaterial
    );
    turret.position.y = 0.3;
    const swarm = new InstancedMesh(
      new SphereGeometry(0.07, 8, 6),
      standard(palette.amber, { emissive: 0.8 }),
      MAX_DRAWN
    );
    swarm.frustumCulled = false;
    scene.add(turret, swarm);
    const slots = slotPanel(context);
    const graph = historyGraph(context, {
      title: "回収を待つごみ（MB、見積もり）",
      min: 0,
      max: 0.2,
      seconds: 10,
      series: [{ color: palette.coral }],
    });
    const normalColor = new Color(palette.sky);
    const collectColor = new Color(palette.coral);
    const matrix = new Matrix4();
    const direction = new Vector3();

    let settings = "";
    let pool = pooledBullets(0);
    let bullets: Bullet[] = [];
    let created = 0;
    let missed = 0;
    let garbage = 0;
    let collections = 0;
    let pause = 0;
    let budget = 0;
    let angle = 0;

    const fresh: BulletSource = {
      take() {
        created++;
        return createBullet();
      },
      release() {
        garbage += BYTES_PER_BULLET;
      },
    };
    const isPooled = () => params["mode"] !== "fresh";
    const restart = () => {
      const size = isPooled() ? Number(params["pool"]) : 0;
      pool = pooledBullets(size);
      bullets = [];
      created = size;
      missed = 0;
      garbage = 0;
      collections = 0;
      pause = 0;
      graph.clear();
      slots.setVisible(isPooled());
      slots.setTitle(`プールの枠（${size.toLocaleString()} 個）`);
    };

    const shoot = (source: BulletSource) => {
      angle += 0.37;
      const bullet = source.take();
      if (!bullet) {
        missed++;
        return;
      }
      direction.set(Math.cos(angle), 0, Math.sin(angle));
      bullet.position.set(0, 0.5, 0);
      bullet.velocity
        .copy(direction)
        .multiplyScalar(3 + Math.sin(angle * 0.13) * 0.8);
      bullet.age = 0;
      bullets.push(bullet);
    };
    const advance = (source: BulletSource, dt: number) => {
      budget += dt * Number(params["rate"]);
      while (budget >= 1) {
        budget -= 1;
        shoot(source);
      }
      const flying: Bullet[] = [];
      for (const bullet of bullets) {
        bullet.age += dt;
        bullet.position.addScaledVector(bullet.velocity, dt);
        if (bullet.age > LIFE) {
          source.release(bullet);
        } else {
          flying.push(bullet);
        }
      }
      bullets = flying;
      if (garbage > COLLECT_AT) {
        garbage = 0;
        collections++;
        pause = COLLECT_TIME;
      }
    };
    const drawBullets = () => {
      swarm.count = Math.min(MAX_DRAWN, bullets.length);
      for (const [index, { position }] of bullets.entries()) {
        if (index < swarm.count) {
          matrix.makeTranslation(position);
          swarm.setMatrixAt(index, matrix);
        }
      }
      swarm.instanceMatrix.needsUpdate = true;
    };
    const showReadouts = () => {
      const pooled = isPooled();
      context.readout("飛んでいる弾", bullets.length.toLocaleString());
      context.readout("作った弾（累計）", created.toLocaleString());
      context.readout("撃てなかった弾", pooled ? missed.toLocaleString() : "");
      context.readout("回収の回数", pooled ? "" : `${collections}`);
    };

    return {
      update({ dt }) {
        const next = `${params["mode"]}|${params["pool"]}`;
        if (next !== settings) {
          settings = next;
          restart();
        }
        if (pause > 0) {
          pause -= dt;
        } else {
          advance(isPooled() ? pool.source : fresh, dt);
        }
        turretMaterial.color.copy(pause > 0 ? collectColor : normalColor);
        turretMaterial.emissive.copy(turretMaterial.color);
        drawBullets();
        slots.draw(pool.used);
        graph.push([garbage / 1_000_000], dt);
        showReadouts();
        const poolCaption = missed > 0 ? CAPTIONS.short : CAPTIONS.pool;
        context.caption(isPooled() ? poolCaption : CAPTIONS.fresh);
      },
      dispose() {
        swarm.dispose();
      },
    };
  },
};
