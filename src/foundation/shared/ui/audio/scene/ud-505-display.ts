import {
  BufferGeometry,
  Float32BufferAttribute,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  PlaneGeometry,
} from "three";
import type { ModelParts } from "./parts";
import { adaptiveGeometry } from "./curve-detail";
import {
  sealedGlass,
  showOnlyThroughGlass,
  showThroughGlass,
} from "./glass-visibility";
import { thinGrid } from "./thin-grid";

function displaySurroundGeometry() {
  return adaptiveGeometry(buildDisplaySurround);
}

function buildDisplaySurround() {
  const profiles = [
    [70.9, 23.9, 3, -0.3],
    [70.6, 23.6, 2.9, 0],
    [69.8, 22.8, 2.8, -0.12],
    [65.8, 18.8, 1.8, -1.65],
    [65.4, 18.4, 1.6, -2],
    [65.4, 18.4, 1.6, -3.4],
  ] as const;
  const points: number[] = [];
  const indices: number[] = [];
  const cornerSegments = 16;
  const count = 4 * (cornerSegments + 1);
  for (const [width, height, radius, z] of profiles) {
    for (let corner = 0; corner < 4; corner += 1) {
      const cx = (corner === 0 || corner === 3 ? 1 : -1) * (width / 2 - radius);
      const cy = (corner < 2 ? 1 : -1) * (height / 2 - radius);
      for (let step = 0; step <= cornerSegments; step += 1) {
        const angle = ((corner + step / cornerSegments) * Math.PI) / 2;
        points.push(
          cx + Math.cos(angle) * radius,
          cy + Math.sin(angle) * radius,
          z
        );
      }
    }
  }
  for (let profile = 0; profile < profiles.length - 1; profile += 1) {
    for (let point = 0; point < count; point += 1) {
      const next = (point + 1) % count;
      const a = profile * count + point;
      const b = profile * count + next;
      const c = (profile + 1) * count + point;
      const d = (profile + 1) * count + next;
      indices.push(a, b, c, b, d, c);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(points, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return thinGrid(geometry, {
    columns: count,
    rows: profiles.length - 1,
    vertexAt: (point, profile) => profile * count + (point % count),
  });
}

export function createUd505Display(parts: ModelParts) {
  const surround = new MeshPhysicalMaterial({
    color: 0xb8_bb_bd,
    metalness: 0.65,
    roughness: 0.5,
  });
  const window = parts.mesh(
    displaySurroundGeometry(),
    surround,
    [25.5, 56.5, 115],
    "Recessed rounded OLED window surround"
  );
  const backplane = parts.facePlate(
    [65.4, 18.4, 0.4],
    [25.5, 56.5, 112.65],
    parts.cavity,
    "Black OLED backplane",
    1.6
  );
  // 文字のない所は一様な黒なので、画像は文字のまわりだけに使う。
  const pixels = parts.mesh(
    new PlaneGeometry(65.3, 18.3),
    new MeshBasicMaterial({ color: 0x02_04_05, toneMapped: false }),
    [25.5, 56.5, 112.9],
    "Dark OLED pixels beneath the cover glass"
  );
  const display = parts.print(
    17,
    9,
    [9.85, 56.65, 112.92],
    (context) => {
      context.fillStyle = "#020405";
      context.fillRect(0, 0, 17, 9);
      context.translate(-8.5, -4.5);
      // USB の発光部分はガラス幅の約 1/5。細い丸文字の筆画をドットの下に描く。
      context.strokeStyle = "#96c7c9";
      context.lineWidth = 0.36;
      context.beginPath();
      context.moveTo(9.7, 6.1);
      context.lineTo(9.7, 9.8);
      context.bezierCurveTo(9.7, 12.5, 13.4, 12.5, 13.4, 9.8);
      context.lineTo(13.4, 6.1);
      context.moveTo(18.1, 6.5);
      context.bezierCurveTo(15.8, 5, 14.2, 7.7, 16.5, 8.8);
      context.bezierCurveTo(19.5, 10.1, 17.9, 13.1, 15.1, 11.4);
      context.moveTo(19.9, 11.8);
      context.lineTo(19.9, 6.1);
      context.lineTo(21.4, 6.1);
      context.bezierCurveTo(23.5, 6.1, 23.5, 8.8, 21.4, 8.8);
      context.lineTo(19.9, 8.8);
      context.lineTo(21.5, 8.8);
      context.bezierCurveTo(23.8, 8.8, 23.8, 11.8, 21.5, 11.8);
      context.closePath();
      context.stroke();
      // 細い文字の上へサブピクセルの間隙を載せる。低解像度の記号にはしない。
      context.fillStyle = "#020405";
      for (let x = 8.9; x < 25; x += 0.19) {
        context.fillRect(x, 5, 0.026, 8);
      }
      for (let y = 5; y < 13; y += 0.19) {
        context.fillRect(8.9, y, 16.1, 0.026);
      }
    },
    "OLED dot-matrix input indication beneath the cover glass",
    533,
    true
  );
  display.material.transparent = false;
  display.material.depthWrite = true;
  // 画素の板は、ガラスの縁と枠のすき間からじかにも見える。
  showThroughGlass(window, backplane, pixels);
  showOnlyThroughGlass(display);
  const glass = sealedGlass(
    new MeshPhysicalMaterial({
      color: 0xff_ff_ff,
      metalness: 0,
      roughness: 0.06,
      transmission: 1,
      thickness: 0.45,
      ior: 1.5,
      attenuationColor: 0xb0_b7_bd,
      attenuationDistance: 15,
    }),
    0x80_80_80
  );
  const cover = parts.facePlate(
    [65.3, 18.3, 0.45],
    [25.5, 56.5, 113.45],
    glass,
    "Recessed polished OLED cover glass",
    1.6
  );
  cover.userData["castShadow"] = false;
}
