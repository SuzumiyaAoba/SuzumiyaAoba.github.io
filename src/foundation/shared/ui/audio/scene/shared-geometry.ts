import type { BufferGeometry, Shape, Vector3 } from "three";
import { currentTolerance } from "./curve-detail";

/** 中身を文字列にして比べられる引数。関数は中身で比べられないので含めない。 */
type Plain =
  | boolean
  | number
  | string
  | undefined
  | Shape
  | Vector3
  | readonly Plain[]
  | { readonly [name: string]: Plain };

/** 図形の uuid は、同じ輪郭でも作るたびに変わる。 */
function withoutUuid(name: string, value: unknown) {
  return name === "uuid" ? undefined : value;
}

/**
 * 同じ関数に同じ引数を渡して作る形状を、1 つだけ作って使い回す。
 * ほかの部品の形まで変わるので、受け取った形状を後から加工してはいけない。
 */
export function createSharedGeometries() {
  const shapes = new Map<unknown, Map<string, BufferGeometry>>();
  return <Args extends readonly Plain[]>(
    build: (...args: Args) => BufferGeometry,
    ...args: Args
  ) => {
    const known = shapes.get(build) ?? new Map<string, BufferGeometry>();
    shapes.set(build, known);
    const key = JSON.stringify([currentTolerance(), args], withoutUuid);
    const geometry = known.get(key) ?? build(...args);
    known.set(key, geometry);
    return geometry;
  };
}
