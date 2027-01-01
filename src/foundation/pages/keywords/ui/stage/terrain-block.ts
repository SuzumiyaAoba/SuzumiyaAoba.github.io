import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  Mesh,
  MeshStandardMaterial,
  Vector3,
} from "three";

/** 高さごとに色と厚さの違う帯で描く地層。わずかに波打たせる。 */
const glslStrata = /* glsl */ `
  float strataHash(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
  vec3 strataColor(vec3 p) {
    float wave = 0.28 * sin(p.x * 0.8 + p.z * 0.55) + 0.1 * sin(p.x * 2.1 - p.z * 1.3 + 1.7);
    float level = p.y * 4.4 + wave;
    float layer = floor(level);
    float pick = strataHash(layer + 3.0);
    vec3 color = mix(vec3(0.42, 0.33, 0.25), vec3(0.64, 0.54, 0.42), pick);
    color = mix(color, vec3(0.51, 0.39, 0.3), step(0.7, strataHash(layer + 41.0)));
    // 層の境目に細い影を入れる。1 画素より細くなる所では薄くする
    float width = fwidth(level);
    float seam = 1.0 - smoothstep(0.0, 0.07 + width * 1.5, fract(level));
    return color * (1.0 - 0.3 * seam * clamp(0.4 / (width + 0.4), 0.0, 1.0));
  }
`;

const toLinear = "pow(max(rockSrgb, vec3(0.0)), vec3(2.2))";

/** 上面の材質。頂点の色と、地層の見える割合（bare）を混ぜる。 */
function topMaterial() {
  const material = new MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.95,
  });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        "#include <common>\nattribute float bare;\nvarying float vBare;\nvarying vec3 vGround;"
      )
      .replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvBare = bare;\nvGround = position;"
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>\nvarying float vBare;\nvarying vec3 vGround;\n${glslStrata}`
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        vec3 rockSrgb = strataColor(vGround);
        diffuseColor.rgb = mix(diffuseColor.rgb, ${toLinear}, clamp(vBare, 0.0, 1.0));`
      );
  };
  material.customProgramCacheKey = () => "terrain-block-top";
  return material;
}

/** 切り口の材質。firm より上は、あとから積もった土として色を変える。 */
function sideMaterial(loose: Color) {
  const material = new MeshStandardMaterial({ roughness: 0.95 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms["uLoose"] = { value: loose };
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        "#include <common>\nattribute float firm;\nvarying float vFirm;\nvarying vec3 vGround;"
      )
      .replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvFirm = firm;\nvGround = position;"
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>\nuniform vec3 uLoose;\nvarying float vFirm;\nvarying vec3 vGround;\n${glslStrata}`
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        vec3 rockSrgb = strataColor(vGround);
        float above = vGround.y - vFirm;
        float edge = max(fwidth(above), 1e-4);
        diffuseColor.rgb = mix(${toLinear}, uLoose, smoothstep(0.0, edge * 1.5, above));`
      );
  };
  material.customProgramCacheKey = () => "terrain-block-side";
  return material;
}

/** 上面の格子。y は update で書き込む。 */
function gridGeometry(
  columns: number,
  rows: number,
  width: number,
  length: number
) {
  const count = columns * rows;
  const positions = new Float32Array(count * 3);
  const indices: number[] = [];
  for (let index = 0; index < count; index++) {
    const column = index % columns;
    const row = Math.floor(index / columns);
    positions[index * 3] = (column / (columns - 1) - 0.5) * width;
    positions[index * 3 + 2] = (row / (rows - 1) - 0.5) * length;
    if (column < columns - 1 && row < rows - 1) {
      const below = index + columns;
      indices.push(index, below, index + 1, below, below + 1, index + 1);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setAttribute(
    "normal",
    new BufferAttribute(new Float32Array(count * 3), 3)
  );
  geometry.setAttribute(
    "color",
    new BufferAttribute(new Float32Array(count * 3), 3)
  );
  geometry.setAttribute(
    "bare",
    new BufferAttribute(new Float32Array(count), 1)
  );
  geometry.setIndex(indices);
  return geometry;
}

/** まわりの 4 つの切り口。外から見て左から右へ、格子の点を上端と底に 1 つずつ置く。 */
function sideGeometry(
  columns: number,
  rows: number,
  width: number,
  length: number,
  bottom: number
) {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  /** 頂点の組ごとの、もとの格子の番号。 */
  const nodes: number[] = [];
  const last = columns - 1;
  const front = (rows - 1) * columns;
  const sides = [
    { steps: columns, at: (s: number) => front + s, face: [0, 1] },
    {
      steps: rows,
      at: (s: number) => (rows - 1 - s) * columns + last,
      face: [1, 0],
    },
    { steps: columns, at: (s: number) => last - s, face: [0, -1] },
    { steps: rows, at: (s: number) => s * columns, face: [-1, 0] },
  ] as const;
  for (const { steps, at, face } of sides) {
    for (let s = 0; s < steps; s++) {
      const node = at(s);
      const x = ((node % columns) / last - 0.5) * width;
      const z = (Math.floor(node / columns) / (rows - 1) - 0.5) * length;
      const base = nodes.length * 2;
      nodes.push(node);
      positions.push(x, 0, z, x, bottom, z);
      normals.push(face[0], 0, face[1], face[0], 0, face[1]);
      if (s < steps - 1) {
        indices.push(base, base + 1, base + 2, base + 1, base + 3, base + 2);
      }
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new BufferAttribute(new Float32Array(positions), 3)
  );
  geometry.setAttribute(
    "normal",
    new BufferAttribute(new Float32Array(normals), 3)
  );
  geometry.setAttribute(
    "firm",
    new BufferAttribute(new Float32Array(nodes.length * 2).fill(1e3), 1)
  );
  geometry.setIndex(indices);
  return { geometry, nodes };
}

/**
 * 四角く切り取った地形。縦横に並べた点の高さで上面を作り、切り口には地層を描く。
 * 番号は奥の行から、左の列から数える。1 行は columns 個。
 */
export function terrainBlock(options: {
  columns: number;
  rows: number;
  width: number;
  length: number;
  /** ブロックの底の高さ。 */
  bottom: number;
  /** 切り口に見える、あとから積もった土の色。 */
  loose?: string;
}) {
  const { columns, rows, width, length, bottom } = options;
  const top = new Mesh(
    gridGeometry(columns, rows, width, length),
    topMaterial()
  );
  const { geometry: sides, nodes } = sideGeometry(
    columns,
    rows,
    width,
    length,
    bottom
  );
  const walls = new Mesh(
    sides,
    sideMaterial(new Color(options.loose ?? "#c9b48c"))
  );
  const group = new Group();
  group.add(top, walls);
  for (const mesh of [top, walls]) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
  }
  const position = top.geometry.getAttribute("position");
  const normal = top.geometry.getAttribute("normal");
  const tint = top.geometry.getAttribute("color");
  const bare = top.geometry.getAttribute("bare");
  const wallPosition = sides.getAttribute("position");
  const wallFirm = sides.getAttribute("firm");
  const stepX = width / (columns - 1);
  const stepZ = length / (rows - 1);
  const color = new Color();

  /**
   * 高さを書き込み、点ごとの色を決め直す。
   * paint は色を out に入れ、地層の岩肌を見せる割合（0〜1）を返す。slope は傾き（水平 1 m あたりの高低差）。
   * firm を渡すと、切り口のうち firm より上を、あとから積もった土の色で描く。
   */
  const update = (
    heights: ArrayLike<number>,
    paint: (index: number, slope: number, out: Color) => number,
    firm?: ArrayLike<number>
  ) => {
    for (let row = 0; row < rows; row++) {
      const back = Math.max(0, row - 1);
      const front = Math.min(rows - 1, row + 1);
      const spanZ = (front - back) * stepZ;
      for (let column = 0; column < columns; column++) {
        const index = row * columns + column;
        const left = Math.max(0, column - 1);
        const right = Math.min(columns - 1, column + 1);
        const slopeX =
          ((heights[row * columns + right] ?? 0) -
            (heights[row * columns + left] ?? 0)) /
          ((right - left) * stepX);
        const slopeZ =
          ((heights[front * columns + column] ?? 0) -
            (heights[back * columns + column] ?? 0)) /
          spanZ;
        const steepness = slopeX * slopeX + slopeZ * slopeZ;
        const up = 1 / Math.sqrt(steepness + 1);
        position.setY(index, heights[index] ?? 0);
        normal.setXYZ(index, -slopeX * up, up, -slopeZ * up);
        bare.setX(index, paint(index, Math.sqrt(steepness), color));
        tint.setXYZ(index, color.r, color.g, color.b);
      }
    }
    for (const [pair, node] of nodes.entries()) {
      wallPosition.setY(pair * 2, heights[node] ?? 0);
      if (firm) {
        const solid = firm[node] ?? 0;
        wallFirm.setX(pair * 2, solid);
        wallFirm.setX(pair * 2 + 1, solid);
      }
    }
    for (const attribute of [
      position,
      normal,
      tint,
      bare,
      wallPosition,
      wallFirm,
    ]) {
      attribute.needsUpdate = true;
    }
  };

  /** eye から through へ向かう視線が、最初に当たる上面の点の番号。当たらなければ -1。 */
  const nodeAlong = (
    heights: ArrayLike<number>,
    eye: Vector3,
    through: Vector3
  ) => {
    const direction = through.clone().sub(eye).normalize();
    const at = new Vector3();
    for (let distance = 0; distance < 60; distance += stepX * 0.5) {
      at.copy(eye).addScaledVector(direction, distance);
      const column = Math.round((at.x + width / 2) / stepX);
      const row = Math.round((at.z + length / 2) / stepZ);
      const inside = column >= 0 && column < columns && row >= 0 && row < rows;
      const index = row * columns + column;
      if (inside && at.y <= (heights[index] ?? 0)) {
        return index;
      }
    }
    return -1;
  };
  return Object.assign(group, { update, nodeAlong });
}
