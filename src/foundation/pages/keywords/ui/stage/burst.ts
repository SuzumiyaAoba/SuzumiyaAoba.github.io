import {
  AdditiveBlending,
  Group,
  Sprite,
  SpriteMaterial,
  Vector3,
} from "three";
import type { ColorRepresentation } from "three";
import { glowSprite, rng, segments } from "./kit";

const SECONDS = 0.45;
const SPARKS = 14;

/** 弾が当たった所で広がる火花。start で始め、毎フレーム advance を呼ぶ。 */
export function burst(color: ColorRepresentation) {
  const flash = new Sprite(
    new SpriteMaterial({
      map: glowSprite(),
      color,
      blending: AdditiveBlending,
      depthWrite: false,
      transparent: true,
    })
  );
  const sparks = segments([], color, { width: 2.4 });
  const random = rng(9);
  const directions = Array.from({ length: SPARKS }, () =>
    new Vector3(random() * 2 - 1, random() * 1.4 - 0.3, random() * 2 - 1)
      .normalize()
      .multiplyScalar(0.55 + random() * 0.6)
  );
  const group = new Group().add(flash, sparks);
  group.visible = false;
  let age = SECONDS;
  const start = (at: Vector3) => {
    age = 0;
    group.position.copy(at);
  };
  const advance = (dt: number) => {
    age += dt;
    const share = age / SECONDS;
    group.visible = share < 1;
    if (!group.visible) {
      return;
    }
    flash.scale.setScalar(0.5 + share * 1.5);
    flash.material.opacity = (1 - share) ** 2;
    const reach = 1 - (1 - share) ** 2;
    const tail = 0.2 * (1 - share);
    sparks.setPoints(
      directions.flatMap((direction) => [
        direction.clone().multiplyScalar(reach),
        direction.clone().multiplyScalar(Math.max(0, reach - tail)),
      ])
    );
  };
  return Object.assign(group, { start, advance });
}
