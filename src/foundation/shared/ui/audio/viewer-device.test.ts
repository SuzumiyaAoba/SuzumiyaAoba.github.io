import { Group, Mesh } from "three";
import { expect, it } from "vite-plus/test";
import { deviceOf } from "./viewer-device";

function group(isDevice: boolean, parent?: Group) {
  const created = new Group();
  created.userData["audioStaticRoot"] = isDevice;
  parent?.add(created);
  return created;
}

it("部品を、それを収めるいちばん外側の機器に振り分ける", () => {
  const root = group(false);
  const device = group(true, root);
  const socket = group(true, group(false, device));
  const part = new Mesh();
  socket.add(part);
  const loose = new Mesh();
  root.add(loose);
  expect(deviceOf(part, root)).toBe(device);
  expect(deviceOf(loose, root)).toBe(root);
});

it("1 台だけを表示するときは、模型全体を 1 つの機器とみなす", () => {
  const scene = group(true);
  const root = group(true, scene);
  const part = new Mesh();
  group(true, root).add(part);
  expect(deviceOf(part, root)).toBe(root);
});
