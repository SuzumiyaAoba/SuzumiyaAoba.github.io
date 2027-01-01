import { BoxGeometry, Group, Mesh, Vector3 } from "three";
import { part, propField } from "./flora";
import { rng, standard } from "./kit";

/** 四角い石を敷いた床。上の面が y = 0 で、横から見ると厚みが見える。tile は石の 1 辺（m）。 */
export function flagstones(
  width: number,
  depth: number,
  { tile = 0.6, color = "#8d8880" } = {}
) {
  const random = rng(8);
  const columns = Math.round(width / tile);
  const rows = Math.round(depth / tile);
  const stones = propField(
    [
      part(
        new BoxGeometry(tile * 0.965, 0.08, tile * 0.965).translate(
          0,
          -0.04,
          0
        ),
        color
      ),
    ],
    columns * rows
  );
  stones.castShadow = false;
  const at = new Vector3();
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      at.set(
        (column - (columns - 1) / 2) * tile,
        -random() * 0.012,
        (row - (rows - 1) / 2) * tile
      );
      stones.plant(at, 1, 0, 0.78 + random() * 0.3);
    }
  }
  stones.commit();
  const bed = new Mesh(
    new BoxGeometry(columns * tile, 0.24, rows * tile).translate(0, -0.15, 0),
    standard("#45413b", { roughness: 1 })
  );
  bed.receiveShadow = true;
  return new Group().add(bed, stones);
}
