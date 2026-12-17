import {
  ACESFilmicToneMapping,
  BoxGeometry,
  Color,
  DirectionalLight,
  ExtrudeGeometry,
  Fog,
  HalfFloatType,
  HemisphereLight,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
  PCFSoftShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  Shape,
  SphereGeometry,
  Vector2,
  WebGLRenderer,
  WebGLRenderTarget,
  type BufferGeometry,
  type Material,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import type { PlainBoard, PlainCamera, Square, Tried } from "./maze-scene";

const PITCH = 9;
const WALL_HEIGHT = 0.8;
const SLAB_HEIGHT = 0.6;
const NIGHT = new Color("#0a0c1d");
const WHITE = new Color(1, 1, 1);
const SLAB = new Color("#e8e2d6");
const CHECKING = new Color("#a9c8ff");
const PASSED = new Color("#5fd99a");
const FAILED = new Color(1.05, 0.1, 0.16);
const WALL = new Color("#8a8ff2");
const WALL_PASSED = new Color("#3fae78");
const WALL_FAILED = new Color(0.62, 0.05, 0.1);
const WAY = new Color(0.35, 0.8, 2.2);
const WAY_FAILED = new Color(4, 1.6, 1.2);
const SUN = [-0.55, 1, 0.42];
const NEAR_TILES = 24_000;
const NEAR_FIGURES = 600;
const WAY_PARTS = 2400;

interface Layout {
  walls: Square[];
  heart: Square;
  tried: Tried[];
}

const getHeartGeometry = () => {
  const outline = new Shape();
  outline.moveTo(0, -0.5);
  outline.bezierCurveTo(-0.75, 0.05, -0.55, 0.62, 0, 0.3);
  outline.bezierCurveTo(0.55, 0.62, 0.75, 0.05, 0, -0.5);
  const geometry = new ExtrudeGeometry(outline, {
    depth: 0.16,
    bevelEnabled: true,
    bevelThickness: 0.1,
    bevelSize: 0.1,
    bevelSegments: 6,
    curveSegments: 20,
  });
  geometry.translate(0, 0, -0.08);
  return geometry;
};

export const createMazeWorld = (canvas: HTMLCanvasElement) => {
  const renderer = new WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(1);
  renderer.setSize(canvas.width, canvas.height, false);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const scene = new Scene();
  scene.background = NIGHT;
  scene.fog = new Fog(NIGHT, 10, 100);
  const camera = new PerspectiveCamera(38, canvas.width / canvas.height, 1, 1000);

  scene.add(new HemisphereLight("#b6c4ff", "#2b1c3d", 1.25));
  const sun = new DirectionalLight("#ffe0bd", 3.1);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);

  const ground = new Mesh(
    new PlaneGeometry(1, 1),
    new MeshStandardMaterial({ color: "#161a3a", roughness: 0.9 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -SLAB_HEIGHT;
  ground.receiveShadow = true;
  scene.add(ground);

  const addInstances = (geometry: BufferGeometry, material: Material, capacity: number) => {
    const mesh = new InstancedMesh(geometry, material, capacity);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.setColorAt(0, WHITE);
    mesh.count = 0;
    scene.add(mesh);
    return mesh;
  };

  const boardMaterial = new MeshStandardMaterial({ roughness: 0.72 });
  const slabs = addInstances(
    new RoundedBoxGeometry(6.9, SLAB_HEIGHT, 6.9, 3, 0.14),
    boardMaterial,
    2400,
  );
  const walls = addInstances(
    new RoundedBoxGeometry(0.96, WALL_HEIGHT, 0.96, 3, 0.1),
    new MeshStandardMaterial({ roughness: 0.5 }),
    2400 * 14,
  );
  const tiles = addInstances(
    new RoundedBoxGeometry(0.9, 0.06, 0.9, 2, 0.03),
    new MeshStandardMaterial({ roughness: 0.6 }),
    NEAR_TILES,
  );
  const ways = addInstances(
    new BoxGeometry(1, 0.05, 1),
    new MeshBasicMaterial({ toneMapped: false }),
    WAY_PARTS,
  );
  ways.castShadow = false;
  const hearts = addInstances(
    getHeartGeometry(),
    new MeshPhysicalMaterial({
      color: "#ff4f86",
      emissive: "#ff2f6e",
      emissiveIntensity: 0.9,
      roughness: 0.25,
      clearcoat: 1,
    }),
    NEAR_FIGURES,
  );
  const bodies = addInstances(
    new RoundedBoxGeometry(0.62, 0.6, 0.58, 5, 0.2),
    new MeshPhysicalMaterial({ color: "#f4f6ff", roughness: 0.3, clearcoat: 0.6 }),
    NEAR_FIGURES,
  );
  const visors = addInstances(
    new RoundedBoxGeometry(0.46, 0.26, 0.08, 4, 0.04),
    new MeshStandardMaterial({ color: "#12162c", roughness: 0.2 }),
    NEAR_FIGURES,
  );
  const eyes = addInstances(
    new SphereGeometry(0.055, 12, 10),
    new MeshBasicMaterial({ color: new Color(0.6, 2.4, 3), toneMapped: false }),
    NEAR_FIGURES * 2,
  );
  eyes.castShadow = false;
  const feet = addInstances(
    new RoundedBoxGeometry(0.2, 0.14, 0.26, 3, 0.06),
    new MeshStandardMaterial({ color: "#6c74e8", roughness: 0.5 }),
    NEAR_FIGURES * 2,
  );

  const target = new WebGLRenderTarget(canvas.width, canvas.height, {
    type: HalfFloatType,
    samples: 4,
  });
  const composer = new EffectComposer(renderer, target);
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(new UnrealBloomPass(new Vector2(canvas.width, canvas.height), 0.55, 0.7, 0.92));
  composer.addPass(new OutputPass());

  const layouts: Layout[] = [];
  const addLayout = (map: string[], tried: Tried[]) => {
    const squares = map.flatMap((row, y) => [...row].map((kind, x) => ({ x, y, kind })));
    layouts.push({
      walls: squares.filter((square) => square.kind === "#"),
      heart: squares.find((square) => square.kind === "o") ?? { x: 0, y: 0 },
      tried,
    });
    return layouts.length - 1;
  };

  const pose = new Object3D();
  const figure = new Matrix4();
  const part = new Matrix4();
  const tint = new Color();

  const put = (
    mesh: InstancedMesh,
    x: number,
    y: number,
    z: number,
    scaleX: number,
    scaleY: number,
    scaleZ: number,
    colour: Color | undefined,
  ) => {
    if (mesh.count >= mesh.instanceMatrix.count) return;
    pose.position.set(x, y, z);
    pose.rotation.set(0, 0, 0);
    pose.scale.set(scaleX, scaleY, scaleZ);
    pose.updateMatrix();
    mesh.setMatrixAt(mesh.count, pose.matrix);
    if (colour) mesh.setColorAt(mesh.count, colour);
    mesh.count += 1;
  };

  const putPart = (mesh: InstancedMesh, x: number, y: number, z: number) => {
    if (mesh.count >= mesh.instanceMatrix.count) return;
    part.makeTranslation(x, y, z).premultiply(figure);
    mesh.setMatrixAt(mesh.count, part);
    mesh.count += 1;
  };

  const draw = (view: PlainCamera, boards: PlainBoard[], now: number) => {
    const seconds = now / 1000;
    const distance = Math.hypot(
      view.eye.x - view.target.x,
      view.eye.y - view.target.y,
      view.eye.z - view.target.z,
    );
    camera.position.set(view.eye.x, view.eye.y, view.eye.z);
    camera.lookAt(view.target.x, view.target.y, view.target.z);
    camera.fov = (Math.atan(view.reach / distance) * 360) / Math.PI;
    camera.near = distance * 0.05;
    camera.far = distance * 9;
    camera.updateProjectionMatrix();
    if (scene.fog instanceof Fog) {
      scene.fog.near = view.fog[0];
      scene.fog.far = view.fog[1];
    }
    const spread = Math.min(90, Math.max(14, view.reach * 2.6));
    sun.target.position.set(view.target.x, 0, view.target.z - spread * 0.25);
    sun.position.set(
      sun.target.position.x + SUN[0] * 120,
      SUN[1] * 120,
      sun.target.position.z + SUN[2] * 120,
    );
    sun.shadow.camera.left = -spread;
    sun.shadow.camera.right = spread;
    sun.shadow.camera.top = spread;
    sun.shadow.camera.bottom = -spread;
    sun.shadow.camera.near = 20;
    sun.shadow.camera.far = 260;
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.intensity = Math.min(1, Math.max(0, (70 - view.reach) / 35));
    ground.position.set(view.target.x, -SLAB_HEIGHT, view.target.z);
    ground.scale.setScalar(distance * 20);

    for (const mesh of [slabs, walls, tiles, ways, hearts, bodies, visors, eyes, feet])
      mesh.count = 0;
    for (const board of boards) {
      const layout = layouts[board.layout];
      const size = board.width;
      const middleX = board.column * PITCH + 0.5;
      const middleZ = board.row * PITCH + 0.5;
      const checked = Math.min(1, board.reached / layout.tried.length);
      tint.copy(SLAB);
      if (board.end === "pass") tint.lerp(PASSED, board.isFar ? 0.85 : 0.3);
      else if (board.end === "bug") tint.lerp(FAILED, board.isFar ? 0.92 : 0.45);
      else if (board.isFar) tint.lerp(CHECKING, checked * 0.6);
      put(slabs, middleX, (-SLAB_HEIGHT / 2) * size, middleZ, size, size, size, tint);
      const wallTint =
        board.end === "pass" ? WALL_PASSED : board.end === "bug" ? WALL_FAILED : WALL;
      for (const wall of layout.walls)
        put(
          walls,
          middleX + (wall.x - 3) * size,
          (WALL_HEIGHT / 2) * size,
          middleZ + (wall.y - 3) * size,
          size,
          size,
          size,
          wallTint,
        );
      if (board.isFar) continue;
      const tileTint = board.end === "pass" ? PASSED : board.end === "bug" ? FAILED : CHECKING;
      for (let index = 0; index < board.reached && index < layout.tried.length; index += 1) {
        const square = layout.tried[index].square;
        put(
          tiles,
          middleX + (square.x - 3) * size,
          0.02 * size,
          middleZ + (square.y - 3) * size,
          size,
          size,
          size,
          tileTint,
        );
      }
      if (board.way !== undefined)
        for (
          let index = board.way;
          layout.tried[index].parent !== -1;
          index = layout.tried[index].parent
        ) {
          const to = layout.tried[index].square;
          const from = layout.tried[layout.tried[index].parent].square;
          put(
            ways,
            middleX + ((from.x + to.x) / 2 - 3) * size,
            0.09 * size,
            middleZ + ((from.y + to.y) / 2 - 3) * size,
            (Math.abs(to.x - from.x) + 0.14) * size,
            size,
            (Math.abs(to.y - from.y) + 0.14) * size,
            board.isHeartTaken ? WAY_FAILED : WAY,
          );
        }
      if (!board.isHeartTaken) {
        pose.position.set(
          middleX + (layout.heart.x - 3) * size,
          (0.72 + 0.08 * Math.sin(seconds * 2.4 + board.column)) * size,
          middleZ + (layout.heart.y - 3) * size,
        );
        pose.rotation.set(0, seconds * 1.6 + board.row, 0);
        pose.scale.setScalar(0.62 * size);
        pose.updateMatrix();
        if (hearts.count < hearts.instanceMatrix.count) {
          hearts.setMatrixAt(hearts.count, pose.matrix);
          hearts.count += 1;
        }
      }
      pose.position.set(
        middleX + (board.player.x - 3) * size,
        (0.44 + board.hop) * size,
        middleZ + (board.player.y - 3) * size,
      );
      pose.rotation.set(0, board.yaw, 0);
      pose.scale.setScalar(size);
      pose.updateMatrix();
      figure.copy(pose.matrix);
      putPart(bodies, 0, 0, 0);
      putPart(visors, 0, 0.06, 0.27);
      putPart(eyes, -0.11, 0.06, 0.31);
      putPart(eyes, 0.11, 0.06, 0.31);
      const stride = Math.sin(Math.PI * Math.min(1, board.hop / 0.22)) * 0.08;
      putPart(feet, -0.17, -0.34, stride);
      putPart(feet, 0.17, -0.34, -stride);
    }
    for (const mesh of [slabs, walls, tiles, ways, hearts, bodies, visors, eyes, feet]) {
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    composer.render();
  };

  const dispose = () => {
    composer.dispose();
    target.dispose();
    renderer.dispose();
  };

  return { addLayout, draw, dispose };
};
