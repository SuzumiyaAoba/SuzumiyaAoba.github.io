import {
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Mesh,
  MeshStandardMaterial,
  Vector3,
} from "three";
import type { ColorRepresentation } from "three";

/** 進む向きに対して右へ offset（m）だけずらした点の列。点の列は床の上にあるものとする。 */
function offsetAlong(
  points: readonly Vector3[],
  offset: number,
  closed = false
) {
  const count = points.length;
  const at = (index: number) => {
    const wrapped = closed
      ? (index + count) % count
      : Math.min(count - 1, Math.max(0, index));
    return points[wrapped] ?? new Vector3();
  };
  return points.map((point, index) => {
    const before = at(index - 1);
    const after = at(index + 1);
    const dx = after.x - before.x;
    const dz = after.z - before.z;
    const length = Math.hypot(dx, dz) || 1;
    return new Vector3(
      point.x - (dz / length) * offset,
      point.y,
      point.z + (dx / length) * offset
    );
  });
}

/** 帯の、点 index から次の点までの色。null ならその区間を描かない。 */
type StripColor = (index: number) => ColorRepresentation | null;

/**
 * 床に置く帯。points に沿って、中心から左右に sides（m、右が正）の範囲を塗る。
 * 道路の面、縁石、区画線に使う。setPoints で形を変えられる。
 */
export function groundStrip(
  points: readonly Vector3[],
  sides: readonly [number, number],
  options: {
    height: number;
    color: StripColor;
    closed?: boolean;
    roughness?: number;
  }
) {
  const mesh = new Mesh(
    new BufferGeometry(),
    new MeshStandardMaterial({
      vertexColors: true,
      roughness: options.roughness ?? 0.92,
    })
  );
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  const closed = options.closed ?? false;
  const tint = new Color();
  const setPoints = (next: readonly Vector3[]) => {
    const [left, right] = [
      offsetAlong(next, sides[0], closed),
      offsetAlong(next, sides[1], closed),
    ];
    const positions: number[] = [];
    const colors: number[] = [];
    const spans = closed ? next.length : next.length - 1;
    for (let index = 0; index < spans; index++) {
      const color = options.color(index);
      const after = (index + 1) % next.length;
      const corners = [left[index], left[after], right[index], right[after]];
      const [a, b, c, d] = corners;
      if (color === null || !(a && b && c && d)) {
        continue;
      }
      tint.set(color);
      for (const corner of [a, c, b, b, c, d]) {
        positions.push(corner.x, options.height, corner.z);
        colors.push(tint.r, tint.g, tint.b);
      }
    }
    mesh.geometry.dispose();
    mesh.geometry = new BufferGeometry();
    mesh.geometry.setAttribute(
      "position",
      new Float32BufferAttribute(positions, 3)
    );
    mesh.geometry.setAttribute("color", new Float32BufferAttribute(colors, 3));
    mesh.geometry.computeVertexNormals();
  };
  setPoints(points);
  return Object.assign(mesh, { setPoints });
}
