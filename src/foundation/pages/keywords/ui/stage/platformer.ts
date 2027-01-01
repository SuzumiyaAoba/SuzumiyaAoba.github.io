import { Vector2 } from "three";

/** 足場（左下 x・y、幅 w・高さ h）。 */
export type Block = { x: number; y: number; w: number; h: number };

export const PLAYER = {
  width: 0.6,
  height: 1,
  run: 6.5,
  accel: 45,
  jump: 12.5,
  gravity: 34,
} as const;

/** 標準のコース：段差、穴、浮き足場、天井のある通路、壁。 */
export const COURSE: readonly Block[] = [
  { x: -6, y: -2, w: 18, h: 2 },
  { x: 14, y: -2, w: 8, h: 2 },
  { x: 16, y: 1.4, w: 3, h: 0.5 },
  { x: 24, y: -2, w: 6, h: 3 },
  { x: 32, y: -2, w: 10, h: 2 },
  { x: 34, y: 2.3, w: 6, h: 0.6 },
  { x: 44, y: -2, w: 4, h: 4 },
  { x: 50, y: -2, w: 14, h: 2 },
  { x: 53, y: 2.5, w: 2.5, h: 0.5 },
  { x: 58, y: 1.6, w: 2, h: 0.5 },
  { x: 64, y: -2, w: 2, h: 9 },
  { x: -8, y: -2, w: 2, h: 9 },
];

export type Input = { move: number; jumpPressed: boolean; jumpHeld: boolean };

/** 何も押していない状態。 */
export const IDLE: Input = { move: 0, jumpPressed: false, jumpHeld: false };

export type PlayerOptions = {
  /** 足場を離れてからジャンプを受け付ける猶予（秒）。 */
  coyote?: number;
  /** 着地前に押したジャンプを覚えておく時間（秒）。 */
  buffer?: number;
  /** 天井の角にぶつかったとき、横へずらして通す最大距離（m）。 */
  corner?: number;
  /** 頂点付近（上下の速さが apexThreshold 未満）で重力に掛ける倍率。1 で変化なし。 */
  apexHang?: number;
  /** 「頂点付近」とみなす上下の速さ（m/s）。 */
  apexThreshold?: number;
  /** ボタンを離して上昇中のとき重力に掛ける倍率（押す長さで高さが変わる）。1 で変化なし。 */
  variableJump?: number;
  /** 落下中に重力に掛ける倍率。 */
  fallMultiplier?: number;
};

export type JumpEvent = {
  time: number;
  kind: "jump" | "miss" | "coyote" | "buffer" | "corner";
};

/** 時間の比較で、刻みを足し合わせた誤差を許す幅（秒）。 */
const TIME_EPSILON = 1e-6;

/** 横スクロールのプレイヤー（軸ごとに当たり判定を解く、よくある作り）。 */
export class Player {
  readonly position = new Vector2(0, 0);
  /** 1 刻み前の位置。描画するときの補間に使う。 */
  readonly previous = new Vector2(0, 0);
  readonly velocity = new Vector2();
  onGround = false;
  facing = 1;
  time = 0;
  sinceGround = 0;
  sincePressed = Number.POSITIVE_INFINITY;
  jumped = false;
  landedAt = -1;
  leftGroundAt = 0;
  events: JumpEvent[] = [];
  readonly blocks: readonly Block[];

  constructor(blocks: readonly Block[], start: Vector2) {
    this.blocks = blocks;
    this.place(start);
  }

  /** 止まった状態で置き直す。 */
  place(position: Vector2) {
    this.position.copy(position);
    this.previous.copy(position);
    this.velocity.set(0, 0);
    this.onGround = false;
    this.jumped = false;
    this.sinceGround = 0;
    this.sincePressed = Number.POSITIVE_INFINITY;
  }

  /** 前の刻みと今の刻みのあいだの位置。 */
  at(alpha: number, target: Vector2) {
    return target.lerpVectors(this.previous, this.position, alpha);
  }

  overlaps(x: number, y: number) {
    const hw = PLAYER.width / 2;
    for (const block of this.blocks) {
      if (
        x + hw > block.x &&
        x - hw < block.x + block.w &&
        y + PLAYER.height > block.y &&
        y < block.y + block.h
      ) {
        return block;
      }
    }
    return null;
  }

  update(dt: number, input: Input, options: PlayerOptions = {}) {
    this.previous.copy(this.position);
    this.time += dt;
    // 横の動き：入力へ向かって加速する
    const targetVx = input.move * PLAYER.run;
    const change = PLAYER.accel * dt;
    this.velocity.x += Math.max(
      -change,
      Math.min(change, targetVx - this.velocity.x)
    );
    if (Math.abs(input.move) > 0.1) {
      this.facing = Math.sign(input.move);
    }
    // ジャンプの受付：押した時刻を覚え、条件を満たした瞬間に跳ぶ
    if (input.jumpPressed) {
      this.sincePressed = 0;
    } else {
      this.sincePressed += dt;
    }
    this.sinceGround = this.onGround ? 0 : this.sinceGround + dt;
    const buffer = options.buffer ?? 0;
    const coyote = options.coyote ?? 0;
    const wantsJump = this.sincePressed <= buffer + TIME_EPSILON;
    const canJump =
      !this.jumped &&
      (this.onGround ||
        (coyote > 0 && this.sinceGround <= coyote + TIME_EPSILON));
    this.applyBufferedJump(wantsJump, canJump, input, buffer);
    this.velocity.y = Math.max(
      -22,
      this.velocity.y - this.gravity(input, options) * dt
    );

    // 横に動いて、ぶつかれば押し戻す
    let x = this.position.x + this.velocity.x * dt;
    const hitX = this.overlaps(x, this.position.y);
    if (hitX) {
      x =
        this.velocity.x > 0
          ? hitX.x - PLAYER.width / 2 - 1e-4
          : hitX.x + hitX.w + PLAYER.width / 2 + 1e-4;
      this.velocity.x = 0;
    }
    this.position.x = x;
    // 縦に動いて、ぶつかれば押し戻す
    let y = this.position.y + this.velocity.y * dt;
    const hitY = this.overlaps(x, y);
    const wasGround = this.onGround;
    this.onGround = false;
    y = this.resolveVerticalCollision(hitY, options, x, y, wasGround);
    if (wasGround && !this.onGround) {
      this.leftGroundAt = this.time;
    }
    this.position.y = y;
  }

  /** 重力：頂点付近で弱める・ボタンを離したら強める・落ちるときは強める。 */
  private gravity(input: Input, options: PlayerOptions) {
    let gravity: number = PLAYER.gravity;
    if (
      input.jumpHeld &&
      Math.abs(this.velocity.y) < (options.apexThreshold ?? 2.5)
    ) {
      gravity *= options.apexHang ?? 1;
    }
    if (!input.jumpHeld && this.velocity.y > 0) {
      gravity *= options.variableJump ?? 1;
    }
    if (this.velocity.y < 0) {
      gravity *= options.fallMultiplier ?? 1.2;
    }
    return gravity;
  }

  private applyBufferedJump(
    wantsJump: boolean,
    canJump: boolean,
    input: Input,
    buffer: number
  ) {
    if (wantsJump && canJump) {
      this.velocity.y = PLAYER.jump;
      this.jumped = true;
      let kind: JumpEvent["kind"] = "coyote";
      if (this.onGround) {
        kind = this.sincePressed > TIME_EPSILON ? "buffer" : "jump";
      }
      this.events.push({ time: this.time, kind });
      this.sincePressed = Number.POSITIVE_INFINITY;
      this.onGround = false;
    } else if (input.jumpPressed && !canJump && !(buffer > 0)) {
      this.events.push({ time: this.time, kind: "miss" });
    }
  }

  private resolveVerticalCollision(
    hitY: Block | null,
    options: PlayerOptions,
    x: number,
    initialY: number,
    wasGround: boolean
  ) {
    let y = initialY;

    if (hitY) {
      if (this.velocity.y > 0) {
        // 天井の角：少しだけ横にずらせば通れるなら通す（コーナー補正）
        const corner = options.corner ?? 0;
        const hw = PLAYER.width / 2;
        const leftGap = x + hw - hitY.x;
        const rightGap = hitY.x + hitY.w - (x - hw);
        if (
          corner > 0 &&
          leftGap <= corner + 1e-6 &&
          !this.overlaps(hitY.x - hw - 1e-3, y)
        ) {
          this.position.x = hitY.x - hw - 1e-3;
          this.events.push({ time: this.time, kind: "corner" });
        } else if (
          corner > 0 &&
          rightGap <= corner + 1e-6 &&
          !this.overlaps(hitY.x + hitY.w + hw + 1e-3, y)
        ) {
          this.position.x = hitY.x + hitY.w + hw + 1e-3;
          this.events.push({ time: this.time, kind: "corner" });
        } else {
          y = hitY.y - PLAYER.height - 1e-4;
          this.velocity.y = 0;
        }
      } else {
        y = hitY.y + hitY.h + 1e-4;
        this.velocity.y = 0;
        this.onGround = true;
        this.jumped = false;
        if (!wasGround) {
          this.landedAt = this.time;
        }
      }
    }
    return y;
  }

  /** 足元の少し先に地面があるか（自動操縦用）。 */
  groundAhead(distance: number) {
    const probeX = this.position.x + this.facing * distance;
    return this.overlaps(probeX, this.position.y - 0.3) !== null;
  }

  /** 正面に壁があるか（自動操縦用）。 */
  wallAhead(distance: number) {
    return (
      this.overlaps(
        this.position.x + this.facing * distance,
        this.position.y + 0.3
      ) !== null
    );
  }
}

export type Route = {
  /** 折り返す位置（左・右）。 */
  from?: number;
  to?: number;
  /** 折り返す前に立ち止まる秒数。 */
  rest?: number;
  /** 途中で立ち止まる位置。 */
  stops?: readonly number[];
};

/** 簡単な自動操縦：穴や壁の手前で跳びながら、決めた範囲を行き来する。 */
export function autopilot(player: Player, route: Route = {}) {
  const { from = -4, to = 61, rest = 0.6, stops = [] } = route;
  let held = 0;
  let resting = 0;
  let turning = false;
  let lastX = player.position.x;
  return (dt: number): Input => {
    if (resting > 0) {
      resting -= dt;
      if (resting <= 0 && turning) {
        turning = false;
        player.facing *= -1;
      }
      lastX = player.position.x;
      return IDLE;
    }
    const { x } = player.position;
    const atEnd = player.facing > 0 ? x > to : x < from;
    const passedStop = stops.some(
      (stop) =>
        Math.min(lastX, x) < stop &&
        Math.max(lastX, x) >= stop &&
        player.onGround
    );
    lastX = x;
    if (atEnd || passedStop) {
      resting = rest;
      turning = atEnd;
      return IDLE;
    }
    let jumpPressed = false;
    if (
      player.onGround &&
      (!player.groundAhead(0.9) || player.wallAhead(1.2))
    ) {
      jumpPressed = true;
      held = 0.35;
    }
    held -= dt;
    return { move: player.facing, jumpPressed, jumpHeld: held > 0 };
  };
}

/** 足場と穴が交互に並ぶコース（左端から right 方向へ）。 */
export function gapCourse(
  count: number,
  platform: number,
  gap: number
): Block[] {
  const blocks: Block[] = [{ x: -8, y: -3, w: 8 + platform, h: 3 }];
  for (let i = 1; i < count; i++) {
    blocks.push({ x: i * (platform + gap), y: -3, w: platform, h: 3 });
  }
  return blocks;
}
