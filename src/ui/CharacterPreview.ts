import {
  ACESFilmicToneMapping,
  AmbientLight,
  Box3,
  CanvasTexture,
  CircleGeometry,
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  PerspectiveCamera,
  PMREMGenerator,
  PointLight,
  Scene,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { PlayerModel } from '../network/types';
import { createCharacter, type CharacterHandle } from '../characters/CharacterFactory';
import { defaultLook, type CharacterLook } from '../characters/look';
import { getKnife } from '../combat/knives';
import { buildProceduralKnife, disposeProceduralKnife, KNIFE_NODES } from '../cosmetics/ProceduralKnife';
import { disposeKnifeModel, isKnifeModel, loadKnifeModel } from '../cosmetics/knifeAssets';
import { applyKnifeFinish } from '../cosmetics/finishes/applyFinish';
import { defaultKnifeSelection, type KnifeLoadoutSelection } from '../cosmetics/finishes/selection';
import { gripKindFor, type KnifeGripKind } from '../viewmodel/knifeGrips';

const TAU = Math.PI * 2;
const FRAME_PADDING = 1.18;
/** skips refreshes of fast displays evenly: 60 to 118 fps, never under 60 */
const PREVIEW_FRAME_MS = 1000 / 60;

/** Slow normalized breathing cycle for the preview skeleton. */
export function previewBreath(elapsedMs: number, periodMs = 4400): number {
  return Math.sin((elapsedMs / periodMs) * TAU);
}

/** Camera distance that fits a complete bounding box in a perspective frame. */
export function previewCameraDistance(
  width: number,
  height: number,
  depth: number,
  aspect: number,
  verticalFovDeg: number,
  padding = FRAME_PADDING,
): number {
  const verticalFov = (verticalFovDeg * Math.PI) / 180;
  const safeAspect = Math.max(0.1, aspect);
  const horizontalFov = 2 * Math.atan(Math.tan(verticalFov / 2) * safeAspect);
  const verticalDistance = (height * 0.5 * padding) / Math.tan(verticalFov / 2);
  const horizontalDistance = (width * 0.5 * padding) / Math.tan(horizontalFov / 2);
  return Math.max(verticalDistance, horizontalDistance) + depth * 0.5;
}

// the armored characters are authored at real scale; the stage frames this box
const STAGE_BOUNDS = new Box3(new Vector3(-0.42, 0, -0.3), new Vector3(0.42, 1.86, 0.3));

/**
 * Self-contained 3D character stage for the main menu: its own transparent
 * renderer and scene with the player's armored character relaxed in the menu
 * idle, holding the player's own knife and finish, lit by a studio environment
 * so paint finishes read. Paused while hidden.
 */
export class CharacterPreview {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera: PerspectiveCamera;
  private readonly pivot = new Group();
  private readonly ground = new Group();
  private readonly groundViewport = new Vector2(1, 1);
  private readonly contactShadows = new Map<'left' | 'right', Mesh<CircleGeometry, MeshBasicMaterial>>();
  private readonly contactPosition = new Vector3();
  private readonly environmentTarget: WebGLRenderTarget;
  private character: CharacterHandle | null = null;
  private look: CharacterLook = defaultLook('terrorist');
  private team: PlayerModel = 'terrorist';
  private loadToken = 0;
  private knifePick: KnifeLoadoutSelection = defaultKnifeSelection();
  private knifeKey = '';
  private knifeHand: Object3D | null = null;
  private knifeToken = 0;
  private knife: Object3D | null = null;
  private clock: number | null = null;
  private rafHandle: number | null = null;
  private startTime = 0;
  private lastFrame = 0;
  private frameSlot = 0;
  private baseYaw = 0;
  private running = false;
  private readonly resizeObserver: ResizeObserver;

  constructor(private readonly container: HTMLElement) {
    this.renderer = new WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.renderer.domElement.className = 'character-preview-canvas';
    container.appendChild(this.renderer.domElement);

    this.camera = new PerspectiveCamera(30, 1, 0.1, 100);
    this.camera.position.set(0, 1.12, 4.2);
    this.camera.lookAt(0, 1.0, 0);

    const pmrem = new PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.environmentTarget = pmrem.fromScene(room, 0.04);
    this.scene.environment = this.environmentTarget.texture;
    this.scene.environmentIntensity = 0.68;
    room.dispose();
    pmrem.dispose();

    this.scene.add(this.pivot);
    this.setupLights();
    this.setupFloor();

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
  }

  private setupLights(): void {
    this.scene.add(new HemisphereLight(0xdcebff, 0x0b1018, 0.72));
    this.scene.add(new AmbientLight(0xffffff, 0.08));
    // crisp studio key from front-upper-left
    const key = new DirectionalLight(0xfff5ec, 2.5);
    key.position.set(-2.4, 3.5, 3.2);
    this.scene.add(key);
    // cool cyan-slate fill from the right
    const fill = new DirectionalLight(0x9ecaff, 0.75);
    fill.position.set(3.2, 1.8, 1.6);
    this.scene.add(fill);
    // warm ember kicker from back-right for silhouette separation
    const rim = new PointLight(0xff6b3d, 3.6, 12, 2);
    rim.position.set(0.9, 2.5, -2.5);
    this.scene.add(rim);
    // crisp ice-blue rim from back-left
    const rimCool = new DirectionalLight(0x7cc8ff, 1.65);
    rimCool.position.set(-2.6, 2.4, -3.4);
    this.scene.add(rimCool);
  }

  private setupFloor(): void {
    // Crisp circular CS2-style studio floor stage disc with subtle concentric rim
    const surface = document.createElement('canvas');
    surface.width = surface.height = 512;
    const ctx2 = surface.getContext('2d');
    if (!ctx2) return;
    const radial = ctx2.createRadialGradient(256, 256, 18, 256, 256, 248);
    radial.addColorStop(0, 'rgba(130, 175, 220, 0.34)');
    radial.addColorStop(0.45, 'rgba(72, 102, 134, 0.22)');
    radial.addColorStop(0.72, 'rgba(34, 48, 66, 0.12)');
    radial.addColorStop(1, 'rgba(11, 15, 20, 0)');
    ctx2.fillStyle = radial;
    ctx2.fillRect(0, 0, 512, 512);
    // Subtle precision stage rings under the operator
    ctx2.strokeStyle = 'rgba(155, 198, 236, 0.22)';
    ctx2.lineWidth = 2;
    ctx2.beginPath();
    ctx2.arc(256, 256, 122, 0, TAU);
    ctx2.stroke();
    ctx2.strokeStyle = 'rgba(240, 78, 62, 0.28)';
    ctx2.lineWidth = 1.5;
    ctx2.beginPath();
    ctx2.arc(256, 256, 168, 0, TAU);
    ctx2.stroke();
    const floor = new Mesh(new CircleGeometry(2.35, 64), new MeshBasicMaterial({
      color: 0xffffff, map: new CanvasTexture(surface), transparent: true, opacity: 0.92, depthWrite: false, toneMapped: false,
    }));
    floor.material.onBeforeCompile = shader => {
      shader.uniforms.groundViewport = { value: this.groundViewport };
      shader.fragmentShader = `uniform vec2 groundViewport;\n${shader.fragmentShader}`.replace('#include <opaque_fragment>', `
        vec2 groundUv = gl_FragCoord.xy / groundViewport;
        vec2 groundEdge = smoothstep(vec2(0.0), vec2(0.1), min(groundUv, vec2(1.0) - groundUv));
        diffuseColor.a *= groundEdge.x * groundEdge.y;
        #include <opaque_fragment>
      `);
    };
    floor.material.customProgramCacheKey = () => 'preview-ground-edge-fade';
    floor.name = 'PreviewGround';
    floor.renderOrder = -2;
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.002;
    this.ground.add(floor);
    this.scene.add(this.ground);
    // a soft contact shadow under the feet
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const g = ctx.createRadialGradient(64, 64, 4, 64, 64, 64);
    g.addColorStop(0, 'rgba(0,0,0,0.85)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    for (const side of ['left', 'right'] as const) {
      const material = new MeshBasicMaterial({ map: new CanvasTexture(canvas), transparent: true, depthWrite: false, toneMapped: false });
      const shadow = new Mesh(new CircleGeometry(0.21, 32), material);
      shadow.rotation.x = -Math.PI / 2;
      shadow.renderOrder = -1;
      shadow.scale.set(0.65, 1, 1);
      shadow.position.y = 0.002;
      this.contactShadows.set(side, shadow);
      this.ground.add(shadow);
    }
  }

  /** Shows the team's side (keeps the current look). */
  async setModel(model: PlayerModel): Promise<void> {
    this.team = model;
    await this.rebuild();
  }

  /** Shows a look, for the given team when passed. */
  async setLook(look: CharacterLook, team: PlayerModel = this.team): Promise<void> {
    this.look = look;
    const teamChanged = team !== this.team;
    this.team = team;
    if (this.character && !teamChanged) {
      this.character.setLook(look, team);
      return;
    }
    await this.rebuild();
  }

  private async rebuild(): Promise<void> {
    const token = ++this.loadToken;
    if (this.character) {
      this.character.setLook(this.look, this.team);
      // the fallback body comes with a new rig, the knife has to follow
      void this.syncKnife();
      return;
    }
    this.container.classList.add('is-loading');
    const character = await createCharacter(this.look, this.team, { pose: 'menu', lod: 0, toneMap: 'aces' });
    if (token !== this.loadToken) {
      character.dispose();
      return;
    }
    this.container.classList.remove('is-loading');
    this.character = character;
    this.pivot.add(character.root);
    this.frameCharacter();
    this.knifeKey = '';
    void this.syncKnife();
  }

  /** the knife the character holds: the player's pick, with its finish */
  setKnife(selection: KnifeLoadoutSelection): void {
    this.knifePick = { ...selection };
    void this.syncKnife();
  }

  private async syncKnife(): Promise<void> {
    const hand = this.character?.rig?.rightWeaponHand;
    const pick = this.knifePick;
    const key = `${pick.knifeId}|${pick.finishId}|${pick.wear}|${pick.seed}`;
    if (!hand || (key === this.knifeKey && hand === this.knifeHand)) return;
    this.knifeKey = key;
    this.knifeHand = hand;
    const token = ++this.knifeToken;
    const model = (await loadKnifeModel(pick.knifeId)) ?? buildProceduralKnife(getKnife(pick.knifeId));
    if (token !== this.knifeToken || this.character?.rig?.rightWeaponHand !== hand) {
      disposeHeldKnife(model);
      return;
    }
    applyKnifeFinish(model, pick);
    if (this.knife) {
      this.knife.removeFromParent();
      disposeHeldKnife(this.knife);
    }
    this.knife = holdKnife(model, gripKindFor(getKnife(pick.knifeId)));
    hand.add(this.knife);
  }

  /** Static model yaw in radians. */
  setBaseYaw(yaw: number): void {
    this.baseYaw = yaw;
  }

  /** dev tools: hold the idle at `t` seconds (null runs the real clock) */
  setClock(t: number | null): void {
    this.clock = t;
  }

  start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    this.startTime = performance.now();
    this.lastFrame = this.startTime;
    this.frameSlot = this.startTime;
    const loop = () => {
      if (!this.running) {
        return;
      }
      const now = performance.now();
      const sinceSlot = now - this.frameSlot;
      if (document.hidden || (this.clock === null && sinceSlot < PREVIEW_FRAME_MS - 0.5)) {
        if (document.hidden) this.lastFrame = this.frameSlot = now;
        this.rafHandle = requestAnimationFrame(loop);
        return;
      }
      // step by whole slots so the cap averages 60 fps on any refresh rate, resync after a gap
      this.frameSlot = sinceSlot < PREVIEW_FRAME_MS * 2 ? this.frameSlot + PREVIEW_FRAME_MS : now;
      const dt = Math.min(0.05, (now - this.lastFrame) / 1000);
      this.lastFrame = now;
      this.pivot.rotation.y = this.baseYaw;
      this.character?.update(dt, this.clock ?? (now - this.startTime) / 1000);
      for (const [side, shadow] of this.contactShadows) {
        const foot = this.character?.rig?.legs?.[side]?.foot;
        shadow.visible = !!foot;
        if (foot) {
          foot.getWorldPosition(this.contactPosition);
          shadow.position.set(this.contactPosition.x, 0.002, this.contactPosition.z);
        }
      }
      this.renderer.render(this.scene, this.camera);
      this.rafHandle = requestAnimationFrame(loop);
    };
    this.rafHandle = requestAnimationFrame(loop);
  }

  stop(): void {
    this.running = false;
    if (this.rafHandle !== null) {
      cancelAnimationFrame(this.rafHandle);
      this.rafHandle = null;
    }
  }

  dispose(): void {
    this.stop();
    // a character still loading must not attach to a dead stage
    this.loadToken += 1;
    this.resizeObserver.disconnect();
    if (this.knife) disposeHeldKnife(this.knife);
    this.knife = null;
    this.character?.dispose();
    this.character = null;
    this.ground.traverse(node => {
      if (!(node instanceof Mesh)) return;
      node.geometry.dispose();
      const materials = Array.isArray(node.material) ? node.material : [node.material];
      for (const material of materials) {
        if (material instanceof MeshBasicMaterial) material.map?.dispose();
        material.dispose();
      }
    });
    this.scene.environment = null;
    this.environmentTarget.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  private resize(): void {
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(width, height, false);
    this.renderer.getDrawingBufferSize(this.groundViewport);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.frameCharacter();
  }

  private frameCharacter(): void {
    if (this.character) {
      this.character.update(0, this.clock ?? 0);
      const bounds = new Box3().setFromObject(this.character.root, true);
      if (!bounds.isEmpty()) this.pivot.position.y -= bounds.min.y;
    }
    const size = STAGE_BOUNDS.getSize(new Vector3());
    const center = STAGE_BOUNDS.getCenter(new Vector3());
    const distance = previewCameraDistance(size.x, size.y, size.z, this.camera.aspect, this.camera.fov);
    const targetY = center.y - size.y * 0.025;
    this.camera.position.set(center.x, targetY + 0.42, center.z + distance);
    this.camera.lookAt(center.x, targetY, center.z);
  }
}

export const PREVIEW_BG = new Color(0x0a0c12);

/**
 * wraps a knife for the hand the way the remote players' knives are: grip
 * socket at the origin, blade along the hand bone's pointing axis, under a
 * holder named like theirs so the menu idle seats and twirls it. ring knives
 * are turned end for end so the claw comes out under the little finger and
 * the ring sits at the index, and they twirl round the ring
 */
function holdKnife(model: Object3D, kind: KnifeGripKind): Object3D {
  const reverse = kind === 'reverse_ring';
  model.updateMatrixWorld(true);
  const grip = model.getObjectByName(KNIFE_NODES.grip);
  if (grip) model.position.sub(grip.getWorldPosition(new Vector3()));
  const wrapper = new Group();
  wrapper.name = 'RemoteKnifeTemplate';
  wrapper.rotation.set(0, 0, Math.PI / 2);
  if (reverse) {
    // turned about the spine axis, so the edge still faces the same way
    model.updateMatrixWorld(true);
    const ring = model.getObjectByName(KNIFE_NODES.ring)?.getWorldPosition(new Vector3());
    const flip = new Group();
    flip.name = 'RemoteKnifeFlip';
    flip.rotation.y = Math.PI;
    flip.add(model);
    if (ring) {
      // the ring at the wrapper's origin (the twirl's pivot), the grip still in the fist
      const pivot = ring.applyQuaternion(flip.quaternion);
      flip.position.copy(pivot).negate();
      wrapper.position.copy(pivot).applyQuaternion(wrapper.quaternion);
    }
    wrapper.add(flip);
  } else {
    wrapper.add(model);
  }
  const holder = new Group();
  holder.name = 'RemoteKnifeModel';
  holder.userData.grip = kind;
  holder.position.set(0.039, -0.0034, 0.0602);
  holder.rotation.set(1.18, -0.58, -0.5);
  holder.add(wrapper);
  holder.traverse((node) => {
    node.frustumCulled = false;
  });
  return holder;
}

function disposeHeldKnife(root: Object3D): void {
  // a held knife is the model wrapped twice (three times for ring knives); a bare model comes straight from the loader
  let model = root.name === 'RemoteKnifeModel' ? root.children[0]?.children[0] : root;
  if (model?.name === 'RemoteKnifeFlip') model = model.children[0];
  if (!model) return;
  if (isKnifeModel(model)) disposeKnifeModel(model);
  else disposeProceduralKnife(model as Group);
}
