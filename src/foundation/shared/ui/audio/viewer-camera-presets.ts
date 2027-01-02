import type {
  AudioModel,
  AudioView,
} from "@/shared/ui/audio/definitions/viewer";

type CameraPose = {
  direction: readonly [number, number, number];
  target: readonly [number, number, number];
  width: number;
  height: number;
  depth: number;
};

const poses: Record<AudioView, CameraPose> = {
  housing: {
    direction: [0.05, 0.15, 1],
    target: [25, 14, 0],
    width: 32,
    height: 38,
    depth: 12,
  },
  eartips: {
    direction: [-0.4, 0.25, -1],
    target: [13, 16, -12],
    width: 28,
    height: 30,
    depth: 12,
  },
  cable: {
    direction: [0.1, 0.85, 1],
    target: [0, 24, 35],
    width: 145,
    height: 105,
    depth: 35,
  },
  dials: {
    direction: [0.65, 0.24, 1],
    target: [0, 83, 142],
    width: 130,
    height: 100,
    depth: 28,
  },
  tubes: {
    direction: [0, 0.02, 1],
    target: [0, 159, 141.5],
    width: 90,
    height: 90,
    depth: 12,
  },
  overview: {
    direction: [0.7, 0.44, 1],
    target: [0, 39, 0],
    width: 350,
    height: 230,
    depth: 140,
  },
  front: {
    direction: [0, 0, 1],
    target: [0, 42, 4],
    width: 315,
    height: 125,
    depth: 128,
  },
  rear: {
    direction: [0, 0.05, -1],
    target: [0, 42, -15],
    width: 315,
    height: 125,
    depth: 107,
  },
  top: {
    direction: [0, 1, 0.001],
    target: [0, 40, 0],
    width: 315,
    height: 280,
    depth: 44,
  },
  bottom: {
    direction: [0, -1, 0.001],
    target: [0, 40, 0],
    width: 315,
    height: 280,
    depth: 40,
  },
  headphones: {
    direction: [0.08, 0.12, 1],
    target: [25, 35, 113],
    width: 145,
    height: 85,
    depth: 22,
  },
  meter: {
    direction: [0.1, 0.08, 1],
    target: [0, 44.5, 113],
    width: 85,
    height: 70,
    depth: 12,
  },
  outputs: {
    direction: [0.08, 0.12, -1],
    target: [35, 32, -111],
    width: 190,
    height: 80,
    depth: 12,
  },
  controls: {
    direction: [0.02, 1, 0.28],
    target: [0, 45, 0],
    width: 170,
    height: 115,
    depth: 15,
  },
  display: {
    direction: [0, 1, 0.45],
    target: [0, 20, 54],
    width: 95,
    height: 40,
    depth: 12,
  },
  circuit: {
    direction: [0.14, 1, 0.25],
    target: [0, 17, -18],
    width: 90,
    height: 120,
    depth: 8,
  },
  connections: {
    direction: [0.06, 0.1, -1],
    target: [0, 25, -70],
    width: 215,
    height: 70,
    depth: 15,
  },
  side: {
    direction: [1, 0, 0.02],
    target: [0, 158, 0],
    width: 165,
    height: 305,
    depth: 110,
  },
  earpads: {
    direction: [1, 0.08, 0.7],
    target: [-82, 130, 0],
    width: 120,
    height: 150,
    depth: 30,
  },
  headband: {
    direction: [0.35, 0.65, 1],
    target: [0, 239, 0],
    width: 210,
    height: 135,
    depth: 45,
  },
  grille: {
    direction: [1, 0.12, 0.3],
    target: [82, 130, 0],
    width: 135,
    height: 165,
    depth: 40,
  },
};

const nodePoses: Partial<Record<AudioView, CameraPose>> = {
  overview: {
    direction: [0.65, 0.7, 1],
    target: [0, 22, 0],
    width: 270,
    height: 180,
    depth: 85,
  },
  front: {
    direction: [0, 0, 1],
    target: [0, 23, 0],
    width: 240,
    height: 80,
    depth: 80,
  },
  rear: {
    direction: [0, 0.05, -1],
    target: [0, 23, -4],
    width: 240,
    height: 85,
    depth: 75,
  },
  top: {
    direction: [0, 1, 0.001],
    target: [0, 23, 0],
    width: 245,
    height: 175,
    depth: 24,
  },
  bottom: {
    direction: [0, -1, 0.001],
    target: [0, 23, 0],
    width: 245,
    height: 175,
    depth: 24,
  },
  headphones: {
    direction: [0.1, 0.06, 1],
    target: [0, 15, 70.5],
    width: 55,
    height: 42,
    depth: 8,
  },
};

const hd800sPoses: Partial<Record<AudioView, CameraPose>> = {
  grille: {
    direction: [1, 0.08, 0.33],
    target: [77, 123, -9],
    width: 120,
    height: 108,
    depth: 16,
  },
  headband: {
    direction: [0.2, 0.12, 1],
    target: [0, 241, 0],
    width: 230,
    height: 125,
    depth: 35,
  },
  earpads: {
    direction: [1, 0.05, 1.3],
    target: [-65, 128, -4],
    width: 110,
    height: 145,
    depth: 25,
  },
  overview: {
    direction: [1.6, 0.22, 1],
    target: [0, 157, 0],
    width: 265,
    height: 305,
    depth: 85,
  },
  front: {
    direction: [0, 0, 1],
    target: [0, 157, 0],
    width: 265,
    height: 305,
    depth: 65,
  },
  rear: {
    direction: [0, 0, -1],
    target: [0, 157, 0],
    width: 265,
    height: 305,
    depth: 65,
  },
  top: {
    direction: [0, 1, 0.001],
    target: [0, 157, 0],
    width: 265,
    height: 180,
    depth: 140,
  },
};

const clearMgPoses: Partial<Record<AudioView, CameraPose>> = {
  overview: {
    direction: [2.55, 0.38, 1],
    target: [0, 117, 0],
    width: 245,
    height: 260,
    depth: 65,
  },
  front: {
    direction: [0, 0, 1],
    target: [0, 117, 0],
    width: 245,
    height: 260,
    depth: 45,
  },
  rear: {
    direction: [0, 0.04, -1],
    target: [0, 117, 0],
    width: 245,
    height: 260,
    depth: 45,
  },
  top: {
    direction: [0, 1, 0.001],
    target: [0, 117, 0],
    width: 250,
    height: 155,
    depth: 125,
  },
  side: {
    direction: [1, 0.025, 0.025],
    target: [75, 59, 0],
    width: 130,
    height: 160,
    depth: 12,
  },
  earpads: {
    direction: [1, 0.05, 1.7],
    target: [-53, 66, 0],
    width: 110,
    height: 140,
    depth: 25,
  },
  headband: {
    direction: [0.25, 0.1, 1],
    target: [0, 183, 0],
    width: 220,
    height: 125,
    depth: 35,
  },
  connections: {
    direction: [0.85, -1, 1],
    target: [50, 5, -0.5],
    width: 50,
    height: 50,
    depth: 18,
  },
};

const modelPoses: Partial<
  Record<AudioModel, Partial<Record<AudioView, CameraPose>>>
> = {
  "kantof-headphone-stand": {
    overview: {
      direction: [0.8, 0.3, 1.4],
      target: [0, 145, 0],
      width: 170,
      height: 330,
      depth: 90,
    },
    front: {
      direction: [0, 0, 1],
      target: [0, 145, 0],
      width: 140,
      height: 320,
      depth: 65,
    },
    side: {
      direction: [1, 0.03, 0],
      target: [0, 145, 0],
      width: 140,
      height: 320,
      depth: 65,
    },
    top: {
      direction: [0, 1, 0.001],
      target: [0, 145, 0],
      width: 145,
      height: 145,
      depth: 150,
    },
    bottom: {
      direction: [0, -1, 0.001],
      target: [0, 145, 0],
      width: 145,
      height: 145,
      depth: 150,
    },
  },
  "cybershaft-bnc": {
    overview: {
      direction: [0.35, 1.25, 1],
      target: [0, 7, 5],
      width: 135,
      height: 160,
      depth: 35,
    },
    top: {
      direction: [0, 1, 0.001],
      target: [0, 7, 5],
      width: 125,
      height: 155,
      depth: 8,
    },
    connections: {
      direction: [0.54, 0.62, 1],
      target: [0, 7, 49],
      width: 100,
      height: 40,
      depth: 15,
    },
    cable: {
      direction: [0.15, 1, 0.4],
      target: [0, 7, -35],
      width: 95,
      height: 70,
      depth: 10,
    },
  },
  "audioquest-cinnamon": {
    overview: {
      direction: [0.25, 1.1, 1],
      target: [-50, 15, 35],
      width: 380,
      height: 300,
      depth: 65,
    },
    top: {
      direction: [0, 1, 0.001],
      target: [-50, 10, 35],
      width: 360,
      height: 320,
      depth: 20,
    },
    connections: {
      direction: [0.15, 0.7, 1],
      target: [-5, 14, 150],
      width: 110,
      height: 65,
      depth: 25,
    },
    cable: {
      direction: [0.05, 1, 0.4],
      target: [-138, 8, 13],
      width: 80,
      height: 65,
      depth: 15,
    },
  },
  system: {
    overview: {
      direction: [0.5, 0.8, 1.4],
      target: [118, 72, 20],
      width: 800,
      height: 445,
      depth: 220,
    },
    front: {
      direction: [0, 0.1, 1],
      target: [110, 150, 0],
      width: 800,
      height: 360,
      depth: 200,
    },
    rear: {
      direction: [0, 0.42, -1],
      target: [110, 140, -40],
      width: 800,
      height: 420,
      depth: 230,
    },
    top: {
      direction: [0, 1, 0.001],
      target: [110, 80, -10],
      width: 800,
      height: 620,
      depth: 160,
    },
    headphones: {
      direction: [0.1, 0.55, 1],
      target: [265, 150, 95],
      width: 510,
      height: 380,
      depth: 160,
    },
    connections: {
      direction: [-0.2, 0.7, -1],
      target: [25, 100, -160],
      width: 560,
      height: 390,
      depth: 180,
    },
  },
  "node-n130": nodePoses,
  "sigma-pro": {
    overview: {
      direction: [0.6, 1.15, 1],
      target: [0, 10, 0],
      width: 150,
      height: 175,
      depth: 40,
    },
    front: {
      direction: [0, 0.08, 1],
      target: [0, 10, 66],
      width: 100,
      height: 35,
      depth: 12,
    },
    rear: {
      direction: [0, 0.08, -1],
      target: [0, 10, -76],
      width: 100,
      height: 35,
      depth: 12,
    },
    side: {
      direction: [1, 0.17, 0.02],
      target: [0, 10, 0],
      width: 175,
      height: 40,
      depth: 44,
    },
    top: {
      direction: [0, 1, 0.001],
      target: [0, 10, 0],
      width: 100,
      height: 175,
      depth: 12,
    },
    bottom: {
      direction: [0, -1, 0.001],
      target: [0, 10, 0],
      width: 100,
      height: 175,
      depth: 12,
    },
    headphones: {
      direction: [0.1, 0.2, 1],
      target: [-10, 9, 68],
      width: 66,
      height: 30,
      depth: 8,
    },
    connections: {
      direction: [0.1, 0.15, -1],
      target: [0, 10, -77],
      width: 95,
      height: 30,
      depth: 8,
    },
  },
  "hd-800s": hd800sPoses,
  btr17: {
    overview: {
      direction: [0.85, 0.3, 1],
      target: [0, 43, 0],
      width: 65,
      height: 102,
      depth: 22,
    },
    front: {
      direction: [0, 0, 1],
      target: [0, 43, 0],
      width: 52,
      height: 102,
      depth: 12,
    },
    rear: {
      direction: [0, 0.03, -1],
      target: [0, 43, 0],
      width: 52,
      height: 102,
      depth: 12,
    },
    side: {
      direction: [1, 0.03, 0],
      target: [0, 43, 0],
      width: 25,
      height: 102,
      depth: 24,
    },
    top: {
      direction: [0, 1, 0.001],
      target: [0, 85, 0],
      width: 50,
      height: 23,
      depth: 10,
    },
    bottom: {
      direction: [0, -1, 0.001],
      target: [0, 1, 0],
      width: 50,
      height: 23,
      depth: 10,
    },
    display: {
      direction: [0, 0.02, 1],
      target: [-0.6, 60.2, 7.6],
      width: 39,
      height: 40,
      depth: 5,
    },
    dials: {
      direction: [1, 0.2, 0.65],
      target: [16.8, 81, 0],
      width: 20,
      height: 20,
      depth: 8,
    },
    headphones: {
      direction: [0.08, 1, 0.35],
      target: [-5, 86, 0],
      width: 38,
      height: 21,
      depth: 6,
    },
    connections: {
      direction: [0.05, -1, 0.25],
      target: [0, 0, 0],
      width: 40,
      height: 20,
      depth: 7,
    },
  },
  "clear-mg-pro": clearMgPoses,
  "ie-600": {
    overview: {
      direction: [0.18, 0.6, 1],
      target: [0, 22, 36],
      width: 145,
      height: 100,
      depth: 60,
    },
    cable: {
      direction: [0.15, 1.5, 1],
      target: [-5, 4, 74],
      width: 90,
      height: 65,
      depth: 30,
    },
    front: {
      direction: [0, 0.05, 1],
      target: [0, 27, 10],
      width: 145,
      height: 75,
      depth: 80,
    },
    rear: {
      direction: [0.7, 0.26, -1],
      target: [28, 17, -2],
      width: 32,
      height: 38,
      depth: 16,
    },
    top: {
      direction: [0, 1, 0.001],
      target: [0, 22, 35],
      width: 145,
      height: 130,
      depth: 35,
    },
    connections: {
      direction: [-0.65, 0.65, 1],
      target: [-28, 33, 0],
      width: 22,
      height: 24,
      depth: 8,
    },
  },
  "ha-1a-mk2": {
    overview: {
      direction: [0.95, 0.72, 1.3],
      target: [0, 105, 0],
      width: 310,
      height: 290,
      depth: 90,
    },
    front: {
      direction: [0, 0, 1],
      target: [0, 107.5, 0],
      width: 160,
      height: 240,
      depth: 155,
    },
    rear: {
      direction: [0, 0, -1],
      target: [0, 107.5, 0],
      width: 160,
      height: 240,
      depth: 155,
    },
    side: {
      direction: [1, 0.03, 0],
      target: [0, 107.5, 0],
      width: 325,
      height: 240,
      depth: 65,
    },
    top: {
      direction: [0, 1, 0.001],
      target: [0, 107.5, 0],
      width: 160,
      height: 325,
      depth: 110,
    },
    bottom: {
      direction: [0, -1, 0.001],
      target: [0, 107.5, 0],
      width: 160,
      height: 325,
      depth: 110,
    },
    headphones: {
      direction: [0.05, 0.08, 1],
      target: [0, 52, 141.5],
      width: 118,
      height: 106,
      depth: 16,
    },
    connections: {
      direction: [0.08, 0.08, -1],
      target: [0, 153, -143],
      width: 115,
      height: 135,
      depth: 18,
    },
  },
};

export function getCameraPose(model: AudioModel, view: AudioView): CameraPose {
  return modelPoses[model]?.[view] ?? poses[view];
}

// 模型の外側に残す余白。
export const poseMargin = 1.1;

/** 概観で 1 画素に写る長さ(mm)。いちばん手前の部品を基準にする。 */
export function overviewPixelSize(
  model: AudioModel,
  width: number,
  height: number
) {
  const pose = getCameraPose(model, "overview");
  return Math.max(pose.width / width, pose.height / height) * poseMargin;
}
