import {
  AmbientLight,
  Box3,
  DirectionalLight,
  Group,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
} from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";

type Move = "talk" | "shake" | "chew" | "sag";

export interface Appearance {
  at: number;
  until: number;
  pose: string;
  move: Move;
  glow: number;
}
const STOP_MOTION_FPS = 12;

const MOVES: Record<Move, (figure: Group, time: number) => void> = {
  talk: (figure, time) => {
    figure.rotation.set(
      0.03 * Math.sin(time * 3.1),
      0.14 * Math.sin(time * 2.1),
      0.04 * Math.sin(time * 5.3),
    );
    figure.position.set(0, 0.04 * Math.abs(Math.sin(time * 7)), 0);
  },
  shake: (figure, time) => {
    figure.rotation.set(-0.05, 0.02 * Math.sin(time * 31), 0.035 * Math.sin(time * 39));
    figure.position.set(0.035 * Math.sin(time * 47), 0.02 * Math.sin(time * 53), 0);
  },
  chew: (figure, time) => {
    figure.rotation.set(
      0.07 * Math.sin(time * 6),
      0.1 * Math.sin(time * 1.3),
      0.03 * Math.sin(time * 3),
    );
    figure.position.set(0, 0.035 * Math.abs(Math.sin(time * 6)), 0);
  },
  sag: (figure, time) => {
    figure.rotation.set(0.14 + 0.03 * Math.sin(time * 1.5), 0.05 * Math.sin(time * 0.9), 0);
    figure.position.set(0, -0.06 + 0.015 * Math.sin(time * 1.5), 0);
  },
};
export const createPuppets = async (
  canvas: HTMLCanvasElement,
  assets: string,
  cast: Appearance[],
) => {
  const renderer = new WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    preserveDrawingBuffer: true,
  });
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
  renderer.setPixelRatio(2);
  const scene = new Scene();
  const camera = new PerspectiveCamera(26, canvas.clientWidth / canvas.clientHeight, 0.1, 50);
  camera.position.set(0, 0.12, 4.6);
  const glow = new DirectionalLight(0xffffff, 2.2);
  glow.position.set(0.4, 0.3, 3);
  const lamp = new DirectionalLight(0xffc68a, 1.6);
  lamp.position.set(3, 2.5, 1.5);
  scene.add(new AmbientLight(0xffffff, 0.55), glow, lamp);
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const figures = new Map<string, Group>();
  await Promise.all(
    [...new Set(cast.map((appearance) => appearance.pose))].map(async (pose) => {
      const model = (await loader.loadAsync(`${assets}${pose}.glb`)).scene;
      const box = new Box3().setFromObject(model);
      const size = box.getSize(new Vector3());
      model.position.sub(box.getCenter(new Vector3()));
      const holder = new Group();
      holder.add(model);
      holder.scale.setScalar(2 / Math.max(size.x, size.y));
      const figure = new Group();
      figure.add(holder);
      figure.visible = false;
      scene.add(figure);
      figures.set(pose, figure);
    }),
  );
  return (time: number) => {
    const appearance = cast.find((candidate) => time >= candidate.at && time < candidate.until);
    for (const [pose, figure] of figures) figure.visible = pose === appearance?.pose;
    const figure = appearance && figures.get(appearance.pose);
    if (appearance && figure) {
      glow.color.setHex(appearance.glow);
      MOVES[appearance.move](
        figure,
        Math.floor((time - appearance.at) * STOP_MOTION_FPS) / STOP_MOTION_FPS,
      );
    }
    renderer.render(scene, camera);
  };
};
