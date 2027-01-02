import { BufferGeometry, Float32BufferAttribute, Vector3 } from "three";
import { adaptiveGeometry, arcSegments, thinLines } from "./curve-detail";

type ProfilePoint = readonly [radius: number, height: number];
const creaseCosine = Math.cos(Math.PI / 3);
const maxChordError = 0.006; // mm

function joinNormal(before: Vector3, after: Vector3) {
  if (before.dot(after) < creaseCosine) {
    return;
  }
  // 平らな端面と円筒の法線を面取りの端まで保つ。
  if (before.x === 0 || before.y === 0) {
    return before;
  }
  if (after.x === 0 || after.y === 0) {
    return after;
  }
  return before.clone().add(after).normalize();
}

/** 旋削断面を回転する。段差で法線を分け、丸みと UV の継ぎ目を滑らかにつなぐ。 */
export function turnedProfileGeometry(profile: readonly ProfilePoint[]) {
  return adaptiveGeometry(() => buildTurnedProfile(profile));
}

/** 断面の点に法線を付け、形と法線を保つのに要る点だけを残す。 */
function thinProfile(profile: readonly ProfilePoint[]) {
  const edges = profile.slice(1).map(([r, y], i) => {
    const [fromR, fromY] = profile[i] ?? [r, y];
    return new Vector3(y - fromY, fromR - r, 0).normalize();
  });
  const [first] = profile;
  const last = profile.at(-1);
  const closed = first && last && first[0] === last[0] && first[1] === last[1];
  const stations = profile.map(([r, y], i) => {
    const before = edges[i - 1] ?? (closed ? edges.at(-1) : undefined);
    const after = edges[i] ?? (closed ? edges[0] : undefined);
    const join = before && after ? joinNormal(before, after) : undefined;
    const facing = after ?? before ?? new Vector3();
    return {
      position: new Vector3(r, y, 0),
      before: join ?? before ?? facing,
      after: join ?? facing,
      isSmooth: join !== undefined,
      v: i / (profile.length - 1),
    };
  });
  const landmarks = stations.flatMap(({ isSmooth }, i) =>
    isSmooth && i > 0 && i < stations.length - 1 ? [] : [i]
  );
  return thinLines([stations], landmarks).flatMap((i) => stations[i] ?? []);
}

function buildTurnedProfile(profile: readonly ProfilePoint[]) {
  const radius = Math.max(...profile.map(([r]) => r), maxChordError);
  const halfAngle = Math.acos(1 - maxChordError / radius);
  const finest = Math.max(32, 4 * Math.ceil(Math.PI / (4 * halfAngle)));
  const segments = arcSegments(radius, finest);
  const circle = Array.from({ length: segments + 1 }, (_, i) => {
    const angle = ((i % segments) / segments) * Math.PI * 2;
    return [Math.sin(angle), Math.cos(angle)] as const;
  });
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const ring = ({ x: r, y }: Vector3, normal: Vector3, v: number) => {
    const start = positions.length / 3;
    for (const [column, [sin, cos]] of circle.entries()) {
      positions.push(r * sin, y, r * cos);
      normals.push(normal.x * sin, normal.y, normal.x * cos);
      uvs.push(column / segments, v);
    }
    return start;
  };
  const stations = thinProfile(profile);
  let previousRing = 0;
  for (const [i, to] of stations.entries()) {
    const from = stations[i - 1];
    if (!from) {
      continue;
    }
    const start =
      i > 1 && from.isSmooth
        ? previousRing
        : ring(from.position, from.after, from.v);
    const end = ring(to.position, to.before, to.v);
    for (let column = 0; column < segments; column += 1) {
      const a = start + column;
      const b = end + column;
      if (from.position.x > 0) {
        indices.push(a, a + 1, b);
      }
      if (to.position.x > 0) {
        indices.push(b + 1, b, a + 1);
      }
    }
    previousRing = end;
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  return geometry;
}
