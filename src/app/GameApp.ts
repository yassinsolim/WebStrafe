import {
  AxesHelper,
  Box3,
  BufferGeometry,
  Color,
  GridHelper,
  Group,
  Line,
  LineBasicMaterial,
  MathUtils,
  Mesh,
  NoToneMapping,
  Object3D,
  PCFSoftShadowMap,
  PMREMGenerator,
  PerspectiveCamera,
  SRGBColorSpace,
  Scene,
  Vector2,
  Vector3,
  WebGLRenderTarget,
  WebGLRenderer,
} from 'three';
import { InputManager } from '../core/InputManager';
import { FixedInputActionBuffer } from '../core/FixedInputActionBuffer';
import { selectWeaponFromInput } from '../core/GameplayWeaponInput';
import { MovementController } from '../movement/MovementController';
import type { MovementDebugState } from '../movement/types';
import { KnifeAudio, type KnifeSoundProfile } from '../audio/KnifeAudio';
import { FoleyPlayer } from '../audio/Foley';
import { GunAudio, type GunAudioStatus } from '../audio/GunAudio';
import { WindRush } from '../audio/WindRush';
import { AttackSoundThrottle } from '../audio/AttackSoundThrottle';
import { defaultLoadout, loadCosmeticsManifest } from '../cosmetics/manifest';
import { ViewmodelRenderer } from '../cosmetics/ViewmodelRenderer';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { FirearmId as GunId } from '../combat/FirearmTiming';
import { ViewmodelSystem, type ViewAction } from '../viewmodel/ViewmodelSystem';
import { parseShotRequest, type ShotRequest } from './shotMode';
import { devToolsEnabled } from './devTools';
import { FramePerf } from './FramePerf';
import { AdaptiveResolution } from './AdaptiveResolution';
import { SpeedFeel } from './SpeedFeel';
import { RenderPipeline } from '../render/RenderPipeline';
import { AirStreaks } from '../render/AirStreaks';
import { installSafeCompile } from '../render/compileScene';
import { autoFallbackQuality, presetKey, readRendererName, resolveQuality, type QualityLevel, type QualityPreset } from '../render/quality';
import { EFFECTS_LAYER } from '../render/layers';
import { holdBackgroundDownloads } from '../assets/download';
import { configureTextureTranscoder, preloadTextureTranscoder } from '../assets/gltfLoader';
import { ViewmodelProbe } from '../render/ViewmodelProbe';
import { ProbeLight } from '../world/probeLight';
import type { LoadoutSelection } from '../cosmetics/types';
import { HUD } from '../ui/HUD';
import { LoadingScreen } from '../ui/LoadingScreen';
import { MainMenu } from '../ui/MainMenu';
import { cloneSettings, defaultSettings, loadSettings, saveSettings, type GameSettings } from '../ui/SettingsStore';
import { LeaderboardService, sanitizeLeaderboardName } from '../network/LeaderboardService';
import { createMultiplayer } from '../network/createMultiplayer';
import { OfflineMultiplayer } from '../network/OfflineMultiplayer';
import type { MultiplayerTransport } from '../network/MultiplayerTransport';
import type { AttackKind, LeaderboardEntry, PlayerModel } from '../network/types';
import {
  RemotePlayersRenderer,
} from '../multiplayer/RemotePlayersRenderer';
import { CombatHud } from '../ui/CombatHud';
import { planHitConfirmation } from '../ui/HitmarkerFeedback';
import { CombatEffects } from '../combat/CombatEffects';
import { MuzzleLight } from '../combat/effects/MuzzleLight';
import { ShellCasings } from '../combat/effects/ShellCasings';
import {
  createRemoteShotHandler,
} from '../combat/FirearmShotFeedback';
import { KillFeed } from '../combat/KillFeed';
import { fireLocalWeapon } from '../combat/LocalFirearmShot';
import {
  findBackstabOpportunity,
  type BackstabTarget,
} from '../combat/BackstabOpportunity';
import { WeaponController } from '../combat/WeaponController';
import { CombatAim } from '../combat/CombatAim';
import { PLAYER_CAPSULE_HEIGHT, PLAYER_CAPSULE_RADIUS } from '../combat/CombatArena';
import { resolveHit } from '../combat/HitResolver';
import { LocalKnife } from '../combat/LocalKnife';
import type { MeleeTarget } from '../combat/MeleeResolver';
import { DEFAULT_ZOOM_SENSITIVITY_RATIO } from '../combat/Scope';
import { ScopeOverlay } from '../ui/ScopeOverlay';
import { isCombatEnabled } from '../combat/combatConfig';
import { getWeapon, isMeleeWeapon, meleeStats, weaponMaxSpeed, type MeleeWeaponId, type WeaponId } from '../combat/weapons';
import { RoomFullNotice } from '../ui/RoomFullNotice';
import { DEFAULT_KNIFE_ID, getKnife, type KnifeId } from '../combat/knives';
import { knifeAttackContactTime } from '../viewmodel/knifeClips';
import {
  defaultKnifeSelection,
  loadKnifeSelection,
  saveKnifeSelection,
  type KnifeLoadoutSelection,
} from '../cosmetics/finishes/selection';
import { CollisionWorld } from '../world/CollisionWorld';
import { deleteCustomMap, listCustomMaps } from '../world/CustomMapStore';
import { MapLoader, type MapLoadReporter } from '../world/MapLoader';
import { loadBuiltinManifest } from '../world/MapManifestService';
import { loadSelectedMapId, saveSelectedMapId } from '../world/MapSelectionStore';
import { groundResolvedSpawn, type ResolvedSpawn } from '../world/SpawnResolver';
import { resolveRunGoal, type GoalPad } from '../world/RunGoal';
import { MapEnvironment } from '../world/MapEnvironment';
import { disposeLoadedMap } from '../world/disposeMap';
import { MapTriggers } from '../world/MapTriggers';
import { SurfaceProbe } from '../world/SurfaceProbe';
import { listMetaSpawns, pickSpawnAwayFrom, resolveBotAnchor } from '../world/SpawnPoints';
import type { CustomMapRecord, LoadedMap, MapManifestEntry } from '../world/types';
// v2 ui + audio
import { getAudioEngine } from '../audio/AudioEngine';
import { MovementAudioTracker } from '../audio/MovementAudio';
import type { DeathEvent, HitEvent, ShotEvent } from '../network/MultiplayerTransport';
import { GameHud } from '../ui/hud/GameHud';
import { damageDirection } from '../ui/hud/hudMath';
import { mapTypeFromId, showsRunTimer } from '../ui/menu/menuInfo';
import { PlayerCharacter } from '../characters/PlayerCharacter';
import { BODIES, SKINS } from '../characters/catalog';
import { loadCharacterBody, loadCharacterLibrary } from '../characters/CharacterFactory';
import { devCharacterRows, parseDevCharacters } from '../characters/devCharacters';
import { setCharacterDetail } from '../characters/ArmorCharacter';
import { decodeLook, encodeLook, lookToArmor } from '../characters/look';
import { SurfSession } from '../surf/SurfSession';
import { getSurfBoards } from '../surf/SurfBoards';
import { PRESPEED_CAP_FACTOR } from '../surf/RunTimer';
import { checkpointStages, hasTimedZones } from '../surf/mapModes';
import { LeaderboardPanel, type BoardsMap } from '../ui/surf/LeaderboardPanel';

type MapSource =
  | {
      kind: 'builtin';
      entry: MapManifestEntry;
    }
  | {
      kind: 'custom';
      entry: MapManifestEntry;
      record: CustomMapRecord;
    };

type DebugCameraMode = 'firstPerson' | 'thirdPerson' | 'freecam';

const FIXED_TICK_DT = 1 / 128;
/** share of the loading bar the map's download fills; decoding and compiling take the rest */
const MAP_DOWNLOAD_SHARE = 85;
/** how long a loaded map waits for the arms and the weapon in hand before it starts without them */
const EQUIPPED_WAIT_MS = 1500;
/** Gives the slowest remote round several rendered arrival frames before UI cover. */
const FATAL_CUE_LEAD_MS = 320;
const RESPAWN_DELAY_MS = 3000;
/** the radar only looks where the player looks: cosine of 65 degrees off the view direction */
const RADAR_VIEW_COS = 0.42;
/** built-in maps the menu opens on when nothing is stored */
const DEFAULT_RUN_MAP_ID = 'surf_prismline';
const DEFAULT_COMBAT_MAP_ID = 'aim_ochrecut';
/**
 * If the respawn for our death never arrives (the host that killed us left
 * before sending it), respawn locally after this long. The next host restores
 * the death from our state and respawns us itself, this only covers the gap.
 */
export const LOCAL_RESPAWN_FALLBACK_MS = RESPAWN_DELAY_MS + 3000;

export class GameApp {
  private readonly container: HTMLElement;
  private readonly renderer: WebGLRenderer;
  private readonly pipeline: RenderPipeline;
  private readonly viewmodelProbe: ViewmodelProbe;
  private readonly eyeLight = new ProbeLight();
  private quality: QualityPreset;
  /** auto's high pick couldn't hold its frame rate this session, auto means balanced now */
  private autoFallback: QualityLevel | null = null;
  private densePreset: { base: QualityPreset; preset: QualityPreset } | null = null;
  private readonly worldScene = new Scene();
  private readonly worldCamera: PerspectiveCamera;
  private readonly viewmodelRenderer: ViewmodelRenderer;
  private readonly input: InputManager;
  private readonly fixedInputActions = new FixedInputActionBuffer();
  private readonly movement = new MovementController();
  private readonly collisionWorld = new CollisionWorld();
  private readonly mapLoader = new MapLoader();
  private readonly hud: HUD;
  private readonly leaderboard = new LeaderboardService();
  // the real transport is picked in init(); until then nothing may connect
  private multiplayer: MultiplayerTransport = new OfflineMultiplayer();
  private readonly remotePlayers = new RemotePlayersRenderer();
  private readonly knifeAudio = new KnifeAudio();
  private readonly remoteKnifeAudio = new KnifeAudio();
  private readonly foley = new FoleyPlayer();
  private readonly gunAudio = new GunAudio(getAudioEngine(), this.foley);
  private readonly windRush = new WindRush();
  private heardZoomLevel = 0;
  private combatAudioStatus: GunAudioStatus | null = null;
  private readonly remoteAttackSound = new AttackSoundThrottle();
  private readonly knownRemoteIds = new Set<string>();

  private readonly combatEnabled = isCombatEnabled();
  private combatHud: CombatHud | null = null;
  private combatEffects: CombatEffects | null = null;
  private muzzleLight: MuzzleLight | null = null;
  private shellCasings: ShellCasings | null = null;
  private readonly killFeed = new KillFeed();
  private readonly weapon = new WeaponController('knife');
  private localAlive = true;
  private readonly roomFullNotice = new RoomFullNotice();
  private respawnFallbackTimer: ReturnType<typeof setTimeout> | null = null;
  private deathPresentationTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly deadMoveInput = { forwardMove: 0, sideMove: 0, jumpPressed: false, jumpHeld: false };
  private readonly remotePlayerNames = new Map<string, string>();
  private backstabTargets: BackstabTarget[] = [];
  // combat aim: recoil, awp scope and the local knife gate
  private readonly combatAim = new CombatAim();
  private readonly localKnife = new LocalKnife();
  private scopeOverlay: ScopeOverlay | null = null;
  private viewmodelHiddenForScope = false;
  /** current cone radius for the crosshair, radians */
  private crosshairSpreadRad = 0;

  private readonly viewmodel = new ViewmodelSystem();
  /** knife model and finish, persisted */
  private knifeSelection: KnifeLoadoutSelection = defaultKnifeSelection();
  private readonly muzzleScratch = new Vector3();
  private readonly tracerScratch = new Vector3();
  private readonly tracerForward = new Vector3();
  private surfaceProbe: SurfaceProbe | null = null;
  private readonly shot: ShotRequest | null = parseShotRequest(window.location.search);
  private framePerf: FramePerf | null = null;
  private qaMove: { forwardMove: number; sideMove: number; jumpHeld: boolean; jumpPressed: boolean } | null = null;
  private readonly adaptiveResolution = new AdaptiveResolution();
  private readonly speedFeel = new SpeedFeel();
  private readonly airStreaks = new AirStreaks();
  private readonly radarScratch = new Vector3();
  private viewmodelSunVisibility = 1;
  /** qa only: effects stop aging at this time */
  private effectsFreezeAtMs: number | null = null;

  private readonly crosshair: HTMLDivElement;
  private readonly statusLabel: HTMLDivElement;
  private statusHideAt = 0;
  private readonly loadingOverlay: HTMLDivElement;
  private readonly loadingTitle: HTMLDivElement;
  private readonly loadingProgress: HTMLDivElement;
  private readonly loadingDetail: HTMLPreElement;
  private readonly loadingScreen: LoadingScreen;
  private currentLoadToken = 0;
  private readonly timerLabel: HTMLDivElement;
  private readonly runInfoLabel: HTMLDivElement;
  private readonly runSubmitOverlay: HTMLDivElement;
  private readonly runSubmitInput: HTMLInputElement;
  private readonly runSubmitStatus: HTMLDivElement;
  private activeKnifeSoundProfile: KnifeSoundProfile = 'knifeGloves1';

  private readonly debugGrid = new GridHelper(420, 210, 0x9ec3df, 0x4d6378);
  private readonly debugAxes = new AxesHelper(8);
  private showWorldDebugHelpers = false;
  private drawSurfNormal = false;
  private readonly surfNormalGeometry = new BufferGeometry();
  private readonly surfNormalLine = new Line(
    this.surfNormalGeometry,
    new LineBasicMaterial({ color: 0xffc766 }),
  );
  private debugCameraMode: DebugCameraMode = 'firstPerson';
  private freecamInitialized = false;
  private readonly freecamPosition = new Vector3();

  private menu: MainMenu | null = null;
  private playerCharacter: PlayerCharacter | null = null;
  private settings: GameSettings = { ...defaultSettings };
  private loadout: LoadoutSelection | null = null;

  private mapSources = new Map<string, MapSource>();
  private selectedMapId = '';
  private loadedMap: LoadedMap | null = null;
  private loadedMapRoot: Group | null = null;
  /** the newest map's shader compile; a replaced map is only disposed once it settles */
  private shaderPrecompile: Promise<void> = Promise.resolve();
  private readonly mapEnvironment: MapEnvironment;
  private mapTriggers: MapTriggers | null = null;
  /** every authored spawn seated on the collision, spawns[0] first */
  private spawnPoints: ResolvedSpawn[] = [];

  private accumulator = 0;
  /** how far this frame is between the last two ticks, 0..1 */
  private renderAlpha = 1;
  private lastFrameTime = 0;
  private running = false;
  private playing = false;
  private didPlayInitialEquip = false;
  private voidResetY = -Infinity;
  private lastVoidResetAtMs = 0;
  private runStartTimeMs = 0;
  private runPauseStartedAtMs: number | null = null;
  private finishedRunTimeMs: number | null = null;
  private finishTargetY = -Infinity;
  private goalPad: GoalPad | null = null;
  private runComplete = false;
  private localPlayerName = loadPlayerName();
  private resumeToggleInFlight = false;
  /** settles once the transport is wired up and the loop runs */
  private online: Promise<void> = Promise.resolve();

  private readonly tmpForward = new Vector3();
  private readonly tmpDesiredCameraPos = new Vector3();
  private readonly tmpLookAt = new Vector3();
  private readonly tmpPlayerFeet = new Vector3();

  // --- v2 ui + audio state ---
  private readonly audio = getAudioEngine();
  private readonly gameHud: GameHud;
  private readonly movementAudio = new MovementAudioTracker();
  private runTimerAllowed = false;
  private readonly surf: SurfSession;
  private lastLocalHealth = 100;
  private boardsPanel: LeaderboardPanel | null = null;
  private readonly boardsMapInfo = new Map<string, Promise<BoardsMap>>();
  private lastShotDirectionAtMs = 0;
  private lastDryFireAtMs = 0;
  private readonly listenerForward = new Vector3();
  private readonly listenerUp = new Vector3();

  constructor(rootElement: HTMLElement) {
    this.container = rootElement;
    // the surveyed terrain of the flagship maps reaches about 10 km out
    this.worldCamera = new PerspectiveCamera(100, window.innerWidth / window.innerHeight, 0.1, 14000);
    this.worldCamera.rotation.order = 'YXZ';
    this.worldCamera.layers.enable(EFFECTS_LAYER);

    // the scene renders into the hdr pipeline's own msaa target, so the canvas
    // itself needs no multisampling
    this.renderer = new WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.outputColorSpace = SRGBColorSpace;
    // tone mapping and grading happen in the pipeline's composite pass
    this.renderer.toneMapping = NoToneMapping;
    this.renderer.autoClear = false;
    this.renderer.shadowMap.type = PCFSoftShadowMap;
    configureTextureTranscoder(this.renderer);
    installSafeCompile(this.renderer);
    this.container.appendChild(this.renderer.domElement);
    this.pipeline = new RenderPipeline(this.renderer);
    this.worldScene.add(this.airStreaks.mesh);
    this.viewmodelProbe = new ViewmodelProbe(this.renderer);
    this.quality = resolveQuality('auto', readRendererName(this.renderer));

    this.input = new InputManager(this.renderer.domElement);
    this.hud = new HUD(this.container);
    this.hud.setVisible(false);
    this.gameHud = new GameHud(this.container, {
      isActive: () => this.playing,
      onToggleMovementDebug: () => this.toggleMovementDebug(),
    });

    this.viewmodelRenderer = new ViewmodelRenderer(68, window.innerWidth / window.innerHeight);
    this.viewmodelRenderer.camera.add(this.viewmodel.root);
    this.viewmodel.onEvent = (name) => this.playViewmodelEvent(name);
    // Soft studio environment so metallic weapon materials (Deagle/AWP) read as
    // lit gunmetal instead of near-black, and the knife/gloves gain gentle IBL.
    const pmrem = new PMREMGenerator(this.renderer);
    this.viewmodelRenderer.setStudioEnvironment(pmrem.fromScene(new RoomEnvironment(), 0.04).texture);
    pmrem.dispose();

    this.crosshair = this.createCrosshair();
    this.statusLabel = this.createStatusLabel();
    const loadingOverlay = this.createLoadingOverlay();
    this.loadingOverlay = loadingOverlay.root;
    this.loadingTitle = loadingOverlay.title;
    this.loadingProgress = loadingOverlay.progress;
    this.loadingDetail = loadingOverlay.detail;
    this.loadingScreen = loadingOverlay.screen;
    const runHud = this.createRunHud();
    this.timerLabel = runHud.timer;
    this.runInfoLabel = runHud.info;
    this.surf = new SurfSession({
      container: document.body,
      worldScene: this.worldScene,
      boards: getSurfBoards(),
      localName: () => this.localPlayerName,
      localModel: () => (this.loadout ? this.getPlayerModelFromLoadout(this.loadout) : 'terrorist'),
      localId: () => this.multiplayer.getLocalId(),
      setTransportPvp: (on) => this.multiplayer.setPvp?.(on),
      showStatus: (text, ms) => this.showStatus(text, ms),
    });
    const submitOverlay = this.createRunSubmitOverlay();
    this.runSubmitOverlay = submitOverlay.root;
    this.runSubmitInput = submitOverlay.input;
    this.runSubmitStatus = submitOverlay.status;

    this.mapEnvironment = new MapEnvironment(this.worldScene, this.renderer);
    this.setupWorldDebugHelpers();
    this.worldScene.add(this.remotePlayers.root);
    window.addEventListener('resize', this.onResize);
    window.addEventListener('keydown', this.onGlobalKeyDown);
    document.addEventListener('pointerlockerror', this.onPointerLockError);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
  }

  public async init(): Promise<void> {
    this.settings = loadSettings();
    if (this.shot?.adaptive !== null && this.shot?.adaptive !== undefined) {
      this.settings.adaptiveResolution = this.shot.adaptive;
    }
    if (this.shot?.adaptiveLowFps) {
      this.adaptiveResolution.setThresholds(this.shot.adaptiveLowFps);
    }
    this.movement.setCvar('sv_autobhop_enabled', this.settings.autoBhop);
    this.audio.installGestureUnlock();
    this.applyUiSettings(this.settings);
    this.worldCamera.fov = this.settings.worldFov;
    this.worldCamera.updateProjectionMatrix();
    this.viewmodelRenderer.setFov(this.settings.viewmodelFov);
    this.viewmodel.setScale(this.settings.viewmodelScale);
    this.applyQuality();

    const [builtinMaps, customRecords, cosmeticsManifest] = await Promise.all([
      loadBuiltinManifest(),
      listCustomMaps(),
      loadCosmeticsManifest(),
    ]);
    // what arrives while a map runs compiles before it shows, not in a frame of play
    this.viewmodel.warm = (part) => (this.loadedMap
      ? this.renderer.compileAsync(part, this.viewmodelRenderer.camera, this.viewmodelRenderer.scene).then(() => undefined, () => undefined)
      : undefined);
    this.remotePlayers.warm = (body) => (this.loadedMap
      ? this.remotePlayers.warmUp(this.renderer, this.worldScene, this.worldCamera, (scene, camera) => this.pipeline.warmUp(scene, camera), [body])
      : undefined);
    this.viewmodel.equip(this.combatEnabled ? this.weapon.getActive() : 'knife');
    void this.remotePlayers.load();
    this.rebuildMapSources(builtinMaps, customRecords);
    const fallbackMapId =
      builtinMaps.find((map) => map.id === (this.combatEnabled ? DEFAULT_COMBAT_MAP_ID : DEFAULT_RUN_MAP_ID))?.id
      ?? builtinMaps.find((map) => map.id === 'movement_test_scene')?.id
      ?? builtinMaps[0]?.id
      ?? Array.from(this.mapSources.keys())[0]
      ?? '';
    this.selectedMapId = loadSelectedMapId(this.mapSources.keys(), fallbackMapId);

    this.loadout = defaultLoadout(cosmeticsManifest);
    this.playerCharacter = new PlayerCharacter({
      container: this.container,
      worldScene: this.worldScene,
      team: this.getPlayerModelFromLoadout(this.loadout),
      onLookChanged: () => this.syncCosmetics(),
      viewmodel: this.viewmodel,
    });
    this.knifeSelection = loadKnifeSelection();
    this.viewmodel.setKnifeFinish(this.knifeSelection);
    this.viewmodel.setKnife(this.knifeSelection.knifeId);
    this.activeKnifeSoundProfile = this.getKnifeSoundProfileFromLoadout(this.loadout);
    this.knifeAudio.setProfile(this.activeKnifeSoundProfile);
    this.syncViewmodelMotionStyle();

    this.menu = new MainMenu(this.container, this.settings, {
      onPlay: (mapId) => {
        void this.startPlaySession(mapId);
      },
      onReloadMap: () => {
        void this.reloadSelectedMap();
      },
      canResume: (mapId) => this.loadedMap?.entry.id === mapId && !this.runComplete && this.finishedRunTimeMs === null,
      onMapSelected: (mapId) => {
        this.selectMap(mapId);
        this.syncMultiplayerIdentity();
        void this.prefetchSelectedMap();
      },
      onSettingsChanged: (next) => this.applySettings(next),
      onLoadoutChanged: (next) => {
        this.loadout = next;
        void this.applyLoadout(next);
        this.playerCharacter?.setTeam(this.getPlayerModelFromLoadout(next));
        this.syncMultiplayerIdentity();
      },
      onCustomize: () => this.playerCharacter?.openCustomize(),
      onNameChanged: (name) => this.applyPlayerName(name),
      onKnifeSelected: (knifeId) => {
        this.viewmodel.setKnife(knifeId);
        this.knifeSelection = { ...this.knifeSelection, knifeId: this.viewmodel.getKnife() };
        saveKnifeSelection(this.knifeSelection);
        this.syncCosmetics();
        this.showStatus(`Knife: ${getKnife(knifeId ?? DEFAULT_KNIFE_ID).name}`);
        this.syncHudKnifeName();
      },
      onKnifeFinishChanged: (selection) => {
        this.knifeSelection = { ...selection, knifeId: this.viewmodel.getKnife() };
        this.viewmodel.setKnifeFinish(this.knifeSelection);
        saveKnifeSelection(this.knifeSelection);
        this.syncCosmetics();
      },
    });
    this.mountBoardsPanel();
    this.menu.setSelectedKnife(this.viewmodel.getKnife());
    this.menu.setKnifeFinish(this.knifeSelection);
    this.menu.setMaps(this.getMapEntries(), this.selectedMapId);
    this.menu.setCosmetics(cosmeticsManifest, this.loadout);
    this.playerCharacter.attachMenu(this.menu);
    this.menu.setLeaderboard([], this.getMapNameById(this.selectedMapId));
    this.menu.setPlayerName(this.localPlayerName);
    // Persist the (possibly auto-generated) name so identity is stable across reloads.
    savePlayerName(this.localPlayerName);
    this.menu.setVisible(true);
    this.setCrosshairVisible(false);
    this.dismissBootLoader();

    if (this.shot) {
      void this.runShot(this.shot);
    }

    void this.streamAssets();
    this.online = this.goOnline();
    await this.online;
  }

  /**
   * everything the menu itself doesn't need, one after the other and most wanted
   * first, so a slow link shows your character before it fetches the rest. play
   * waits for none of it: it takes over the map and holds the others back.
   */
  private async streamAssets(): Promise<void> {
    const optional = (what: string, load: Promise<unknown>): Promise<unknown> => load.catch((error: unknown) => {
      // eslint-disable-next-line no-console
      console.warn(`[GameApp] ${what} failed to load:`, error);
    });
    const worn = this.playerCharacter?.look.skin ?? SKINS[0];
    await optional('character', loadCharacterBody(worn, { detail: false }));
    await Promise.all([this.prefetchSelectedMap(), optional('texture transcoder', preloadTextureTranscoder())]);
    await optional('viewmodel', this.viewmodel.load());
    // the kit is 9 mb and nobody wears it by default: it loads when someone does
    for (const body of new Set([worn, ...SKINS])) {
      await optional('player model', this.remotePlayers.prepareBody(body));
    }
    this.knifeAudio.preload();
    this.foley.preload();
    this.windRush.preload();
  }

  /** has the map in the menu ready (or at least on its way) for play */
  private async prefetchSelectedMap(): Promise<void> {
    const source = this.mapSources.get(this.selectedMapId);
    if (source?.kind !== 'builtin' || this.loadedMap?.entry.id === source.entry.id) return;
    // another pick replaced it, or play will try again and say what's wrong
    await this.mapLoader.prefetch(source.entry).catch(() => undefined);
  }

  /** connects and starts the game loop; the menu is already up */
  private async goOnline(): Promise<void> {
    // Pick the transport: Supabase Realtime when configured (serverless deploy),
    // else the self-hosted WebSocket client (local dev / LAN).
    this.multiplayer = this.shot && !this.shot.qa ? new OfflineMultiplayer() : await createMultiplayer();
    this.syncCosmetics();

    this.multiplayer.onScoreboard = (rows) => this.surf.onScoreboard(rows);
    this.multiplayer.onSnapshot = (snapshot) => {
      if (snapshot.mapId !== this.selectedMapId) {
        return;
      }
      const localId = this.multiplayer.getLocalId();
      this.remotePlayers.applySnapshot(snapshot.players, localId);
      this.surf.onSnapshot(snapshot.players);
      this.backstabTargets = snapshot.players
        .filter((player) => player.id !== localId)
        .map((player) => ({
          id: player.id,
          position: player.position,
          yaw: player.yaw,
          alive: player.alive !== false,
        }));
      const local = localId
        ? snapshot.players.find((player) => player.id === localId)
        : undefined;
      if (
        this.combatEnabled
        && local
        && typeof local.health === 'number'
        && Number.isFinite(local.health)
        && typeof local.alive === 'boolean'
      ) {
        // Snapshot reconciliation recovers from a transport reconnect that
        // missed the one-shot respawn event while the page was paused.
        this.applyLocalHealth(local.health, local.alive);
      }
      const present = new Set<string>();
      for (const p of snapshot.players) {
        present.add(p.id);
        if (this.combatEnabled) {
          this.remotePlayerNames.set(p.id, p.name);
        }
      }
      // Prune per-player state for anyone who left, so these maps stay bounded.
      for (const id of this.remotePlayerNames.keys()) {
        if (!present.has(id)) {
          this.remotePlayerNames.delete(id);
        }
      }
      for (const id of this.knownRemoteIds) {
        if (!present.has(id)) {
          this.remoteAttackSound.forget(id);
          this.knownRemoteIds.delete(id);
        }
      }
      for (const id of present) {
        if (id !== this.multiplayer.getLocalId()) {
          this.knownRemoteIds.add(id);
        }
      }
    };
    this.multiplayer.onAttack = ({ mapId, playerId, kind }) => {
      if (mapId !== this.selectedMapId) {
        return;
      }
      this.remotePlayers.triggerAttack(playerId, kind);
      if (playerId !== this.multiplayer.getLocalId()) {
        // Throttle per player so a spammy peer/bot can't machine-gun the SFX.
        if (!this.remoteAttackSound.shouldPlay(playerId, performance.now())) {
          return;
        }
        const remoteModel = this.remotePlayers.getPlayerModel(playerId);
        const remoteProfile = remoteModel
          ? this.getKnifeSoundProfileFromModel(remoteModel)
          : this.activeKnifeSoundProfile;
        const at = this.remoteChestPosition(playerId) ?? undefined;
        if (this.remotePlayers.isHoldingKatana(playerId) && at) {
          this.audio.playAt('katanaSwing', at, { volume: 0.55, variant: kind === 'secondary' ? 1 : 0 });
        } else {
          this.remoteKnifeAudio.play(kind, 0.48, remoteProfile, at);
        }
      }
    };
    this.multiplayer.connect();
    this.setupCombat();
    this.wireUiEvents();
    this.syncMultiplayerIdentity();
    void this.refreshLeaderboard(this.selectedMapId);

    if (devToolsEnabled()) {
      void this.logMovementAcceptance();
    }

    this.running = true;
    this.lastFrameTime = performance.now();
    requestAnimationFrame(this.loop);
  }

  /**
   * dev builds only: a quick movement self-test in the console.
   * imported on demand so players neither download nor run it.
   */
  private async logMovementAcceptance(): Promise<void> {
    const [{ runMovementAcceptanceDiagnostics }, { logMovementAcceptance }] = await Promise.all([
      import('../movement/MovementAcceptanceDiagnostics'),
      import('../movement/MovementTestScene'),
    ]);
    logMovementAcceptance(runMovementAcceptanceDiagnostics());
  }

  /** cone radius of the held gun for the crosshair, radians, refreshed every frame */
  public getCrosshairSpreadRadians(): number {
    return this.crosshairSpreadRad;
  }

  public dispose(): void {
    this.running = false;
    if (this.deathPresentationTimer !== null) {
      clearTimeout(this.deathPresentationTimer);
      this.deathPresentationTimer = null;
    }
    if (this.respawnFallbackTimer !== null) {
      clearTimeout(this.respawnFallbackTimer);
      this.respawnFallbackTimer = null;
    }
    this.multiplayer.disconnect();
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('keydown', this.onGlobalKeyDown);
    document.removeEventListener('pointerlockerror', this.onPointerLockError);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    this.input.dispose();
    this.surf.dispose();
    this.boardsPanel?.dispose();
    this.playerCharacter?.dispose();
    this.surfaceProbe?.dispose();
    this.viewmodelProbe.dispose();
    this.mapEnvironment.dispose();
    if (this.loadedMap) {
      disposeLoadedMap(this.loadedMap);
      this.loadedMap = null;
    }
    this.pipeline.dispose();
    this.renderer.dispose();
    this.combatEffects?.dispose();
    this.muzzleLight?.dispose();
    this.shellCasings?.dispose();
    this.airStreaks.dispose();
    this.combatHud?.dispose();
    this.scopeOverlay?.dispose();
    this.gunAudio.dispose();
    this.windRush.dispose();
    this.knifeAudio.dispose();
    this.remoteKnifeAudio.dispose();
    this.viewmodelRenderer.clearPresentationTransient();
    this.menu?.dispose();
    this.gameHud.dispose();
    this.audio.dispose();
  }

  private readonly loop = (time: number): void => {
    if (!this.running) {
      return;
    }
    const perf = this.framePerf;
    const loopStart = perf ? performance.now() : 0;
    if (perf) {
      perf.frame(time);
      this.renderer.info.reset();
    }

    const rawFrameMs = time - this.lastFrameTime;
    const frameDt = Math.min(0.1, rawFrameMs / 1000);
    if (this.playing && this.settings.adaptiveResolution && !this.shot?.pixelRatio
      && this.adaptiveResolution.sample(rawFrameMs)) {
      this.maybeFallBackFromAuto();
      this.applyRenderScale();
    }
    this.lastFrameTime = time;
    this.accumulator += frameDt;

    const look = this.input.consumeLookDelta();
    this.movement.applyLookDelta(
      look.x,
      look.y,
      this.settings.mouseSensitivity * this.getScopeSensitivityScale(),
    );

    const actions = this.input.consumeActions();
    this.fixedInputActions.enqueue(actions);
    if (!this.playing) {
      this.fixedInputActions.clear();
    }
    if (this.playing && this.loadedMap) {
      if (actions.restartRunPressed && (!this.combatEnabled || this.localAlive)) {
        this.resetToSpawn(this.surf.isTimed ? 'Run restarted' : 'Reset to spawn', true);
      }
      if (actions.togglePvpPressed && this.combatEnabled) {
        this.showStatus(this.surf.togglePvp(performance.now()), 2600);
      }
      if (actions.toggleGhostPressed && this.surf.isTimed) {
        this.showStatus(this.surf.toggleGhost(), 1400);
      }
    }
    if (actions.toggleGridPressed) {
      this.showWorldDebugHelpers = !this.showWorldDebugHelpers;
      this.debugGrid.visible = this.showWorldDebugHelpers;
      this.debugAxes.visible = this.showWorldDebugHelpers;
      this.showStatus(this.showWorldDebugHelpers ? 'World debug helpers ON' : 'World debug helpers OFF');
    }
    if (actions.toggleDebugCameraPressed) {
      this.debugCameraMode = this.nextDebugCameraMode(this.debugCameraMode);
      if (this.debugCameraMode === 'freecam') {
        this.freecamInitialized = false;
      }
      this.showStatus(this.describeDebugCameraMode(this.debugCameraMode));
    }
    if (actions.toggleSurfNormalPressed) {
      this.drawSurfNormal = !this.drawSurfNormal;
      this.showStatus(this.drawSurfNormal ? 'Surf normal debug ON' : 'Surf normal debug OFF');
    }

    if (this.playing && this.combatEnabled) {
      const selectedWeapon = selectWeaponFromInput(
        this.weapon.getActive(),
        actions.weaponSlotPressed,
        actions.weaponCycleDirection,
      );
      if (selectedWeapon !== this.weapon.getActive()) {
        this.equipCombatWeapon(selectedWeapon);
      }
      if (actions.resetPressed && this.localAlive) {
        this.reloadCombatWeapon(time);
      }
    }

    let inspectQueued = false;
    let resetQueued = false;
    let attackQueued = false;
    let attackAltQueued = false;
    if (this.accumulator >= FIXED_TICK_DT) {
      ({
        inspectPressed: inspectQueued,
        resetPressed: resetQueued,
        attackPressed: attackQueued,
        attackAltPressed: attackAltQueued,
      } = this.fixedInputActions.consume());
    }

    while (this.accumulator >= FIXED_TICK_DT) {
      this.accumulator -= FIXED_TICK_DT;
      if (this.playing) {
        // R resets to spawn only in non-combat (surf practice). In combat R is
        // the reload key (handled in updateCombat), so it must not teleport you.
        if (resetQueued && this.loadedMap && !this.combatEnabled) {
          this.resetToSpawn('Reset to spawn', true);
          resetQueued = false;
          inspectQueued = false;
          attackQueued = false;
          attackAltQueued = false;
          this.input.sampleMoveInput();
          continue;
        }
        const dead = this.combatEnabled && !this.localAlive;
        if (inspectQueued) {
          if (!dead && this.canInspectActiveWeapon(time)) {
            if (this.viewmodel.inspect()) this.knifeAudio.stopHandling();
          }
          inspectQueued = false;
        }
        if (attackQueued) {
          if (!dead) {
            this.viewmodel.cancelInspect();
            const activeWeapon = this.weapon.getActive();
            if (this.combatEnabled && !isMeleeWeapon(activeWeapon)) {
              this.fireCombatWeapon(time);
            } else if (this.combatEnabled) {
              this.attackCombatKnife('primary', time);
            } else {
              this.viewmodel.knifeAttack('primary');
              this.multiplayer.sendAttack('primary');
            }
          }
          attackQueued = false;
        }
        if (attackAltQueued) {
          if (!dead) {
            const activeWeapon = this.weapon.getActive();
            if (!this.combatEnabled) {
              this.viewmodel.cancelInspect();
              this.viewmodel.knifeAttack('secondary');
              this.multiplayer.sendAttack('secondary');
            } else if (isMeleeWeapon(activeWeapon)) {
              this.viewmodel.cancelInspect();
              this.attackCombatKnife('secondary', time);
            } else if (activeWeapon === 'awp') {
              this.combatAim.toggleScope(time, {
                reloading: this.weapon.isReloading(time),
                alive: this.localAlive,
              });
            }
            // deagle right click does nothing
          }
          attackAltQueued = false;
        }

        // Always drain the sampled input (to clear edge-triggered jump/keys),
        // but freeze movement while dead so a killed player can't keep running
        // around as a "ghost" until they respawn.
        const sampledMove = this.input.sampleMoveInput();
        const moveInput = dead ? this.deadMoveInput : this.qaMove ? { ...sampledMove, ...this.qaMove } : sampledMove;
        // cs2 run speed follows the held weapon, and the awp's scoped value while zoomed
        // (knife 250 u/s, deagle 230, awp 200 or 100). outside combat you hold the knife
        this.movement.setMaxSpeedCap(weaponMaxSpeed(this.weapon.getActive(), this.combatAim.isScoped()));
        // the tick ends `accumulator` seconds before this frame does, so that much of the
        // frame's mouse turn is still to come
        const lookFraction = Math.max(0, 1 - this.accumulator / frameDt);
        this.movement.tick(FIXED_TICK_DT, moveInput, this.collisionWorld, lookFraction);
        this.updateMapTriggers();
        if (this.combatEnabled) {
          this.tickCombatAim(FIXED_TICK_DT);
        }
        // the tick ends where the leftover accumulator begins
        this.sendMultiplayerState(Date.now() - this.accumulator * 1000);
        this.tryCompleteRun();
        if (this.loadedMap && this.movement.getFeetPosition().y < this.voidResetY) {
          const now = performance.now();
          const showMessage = now - this.lastVoidResetAtMs > 900;
          if (this.mapTriggers?.hasTriggers()) {
            // trigger maps keep the run going from the last checkpoint
            this.teleportTo(this.mapTriggers.getRespawn());
            if (showMessage) {
              this.showStatus('Back to checkpoint');
            }
          } else {
            this.resetToSpawn(showMessage ? 'Out of world reset' : null, true);
          }
          this.lastVoidResetAtMs = now;
          inspectQueued = false;
          attackQueued = false;
          attackAltQueued = false;
          continue;
        }
      } else {
        this.input.sampleMoveInput();
      }
    }

    this.updateSpeedFeel(frameDt);
    this.updateCameras(frameDt, look);
    this.airStreaks.update(this.worldCamera, this.movement.getVelocity(), this.airStreakAmount());
    this.renderAlpha = this.accumulator / FIXED_TICK_DT;
    this.updateCameras(frameDt, look);
    const cameraPosition = this.getDrawnEye();
    this.viewmodel.setBackstabReady(
      this.playing
      && this.combatEnabled
      && this.localAlive
      && isMeleeWeapon(this.weapon.getActive())
      && findBackstabOpportunity({
        attackerFeet: this.movement.getFeetPosition(),
        attackerForward: this.movement.getForwardVector(),
        targets: this.backstabTargets.filter((target) => this.surf.canFight(target.id)),
        hasLineOfSight: (target) => !this.collisionWorld.segmentIntersectsGeometry(
          cameraPosition,
          new Vector3(
            target.position[0],
            target.position[1] + 1.2,
            target.position[2],
          ),
        ),
      }) !== null,
    );
    const startedKnifeAttack = this.viewmodel.consumeStartedAttack();
    if (startedKnifeAttack) {
      this.playerCharacter?.triggerAttack(startedKnifeAttack);
      if (this.viewmodel.getActiveItem() === 'katana') {
        this.audio.play('katanaSwing', { variant: startedKnifeAttack === 'secondary' ? 1 : 0, delay: startedKnifeAttack === 'secondary' ? 0.26 : 0.06 });
      } else {
        this.knifeAudio.play(startedKnifeAttack, 1, undefined, undefined, this.knifeContactTime(startedKnifeAttack));
      }
      this.playKnifeWallHit(startedKnifeAttack);
    }
    // sway, bob, landing dip and recoil kick from ViewmodelRenderer on top of the clips
    this.viewmodel.root.position.copy(this.viewmodelRenderer.motionPos);
    this.viewmodel.root.rotation.copy(this.viewmodelRenderer.motionRot);
    this.viewmodel.update(frameDt);
    this.remotePlayers.update(frameDt);
    this.playerCharacter?.update(
      frameDt,
      time / 1000,
      this.movement.getRenderFeet(this.renderAlpha, this.tmpPlayerFeet),
      this.movement.getYawRad(),
      this.playing && this.debugCameraMode === 'thirdPerson',
      this.movement.getPitchRad(),
      this.movement.isGrounded(),
    );
    if (this.combatEnabled) {
      this.updateCombat(time);
    }
    const debug = this.movement.getDebugState();
    this.hud.update(debug);
    this.updateUiFrame(frameDt, time, debug);
    this.updateTimerHud();
    this.surf.frame({
      nowMs: time,
      playing: this.playing,
      showHud: this.settings.showHud,
      camera: this.worldCamera,
      displayed: this.remotePlayers.getDisplayedPlayers(),
      width: window.innerWidth,
      height: window.innerHeight,
      multiplayerActive: this.combatEnabled,
    });
    this.updateSurfNormalLine(debug);
    this.updateStatusVisibility(time);

    this.mapEnvironment.update(frameDt, this.worldCamera);
    const firstPerson = this.playing && this.debugCameraMode === 'firstPerson' && this.shot?.viewmodel !== false;
    if (this.playing) {
      this.pipeline.render(
        this.worldScene,
        this.worldCamera,
        firstPerson ? this.viewmodelRenderer.scene : null,
        firstPerson ? this.viewmodelRenderer.camera : null,
      );
    }
    if (perf) {
      perf.cpu(performance.now() - loopStart, this.renderer.info.render.calls, this.renderer.info.render.triangles);
    }

    requestAnimationFrame(this.loop);
  };

  private selectMap(mapId: string): void {
    this.selectedMapId = mapId;
    this.persistSelectedMapId(mapId);
    this.remotePlayers.applySnapshot([], null);
    this.backstabTargets = [];
    void this.refreshLeaderboard(mapId);
    this.syncBoardsPanel(mapId);
  }

  private persistSelectedMapId(mapId: string): void {
    if (!this.mapSources.has(mapId)) {
      return;
    }
    if (!saveSelectedMapId(mapId)) {
      // eslint-disable-next-line no-console
      console.warn(`[Maps] Could not persist selected map "${mapId}"; continuing without storage.`);
    }
  }

  private async startPlaySession(mapId: string): Promise<void> {
    if (!this.menu) {
      return;
    }
    // every mode has sound now; unlock inside the Play gesture
    this.audio.unlock();
    if (this.combatEnabled) {
      // Begin Web Audio while the Play gesture is still active, before any map
      // or model await can consume browser user activation.
      void this.prepareCombatAudio(false);
    }
    const source = this.mapSources.get(mapId);
    if (!source) {
      this.showLoadingError(new Error(`Unknown map id: ${mapId}`), mapId);
      return;
    }
    this.selectedMapId = mapId;
    this.persistSelectedMapId(mapId);
    if (await this.tryResumeLoadedMap(mapId, 'Could not lock cursor. Press Esc or click Play to resume.')) {
      return;
    }

    const loadToken = ++this.currentLoadToken;
    const mapName = source.entry.name;
    let lastResolvedUrl = '';

    this.showLoadingOverlay(mapName);
    this.playing = false;
    this.multiplayer.setCombatReady(false);
    this.setCrosshairVisible(false);

    const showProgress = (percent: number | null, stage: string): void => {
      if (loadToken === this.currentLoadToken) this.loadingScreen.setProgress(percent, stage);
    };

    const reporter: MapLoadReporter = {
      onStage: (message) => {
        this.appendLoadingDetail(message);
        showProgress(message === 'Building collision' ? 88 : 0, message);
      },
      onResolvedUrl: (url) => {
        lastResolvedUrl = url;
        // eslint-disable-next-line no-console
        console.log(`[MapLoader] resolved URL: ${url}`);
        this.appendLoadingDetail(`URL: ${url}`);
      },
      onDownload: ({ loaded, total }) => {
        const mb = (bytes: number) => (bytes / 1e6).toFixed(1);
        if (total > 0) showProgress((loaded / total) * MAP_DOWNLOAD_SHARE, `Downloading map · ${mb(loaded)} of ${mb(total)} MB`);
        else showProgress(null, `Downloading map · ${mb(loaded)} MB`);
      },
      onLog: (message) => {
        // eslint-disable-next-line no-console
        console.log(message);
        this.appendLoadingDetail(message);
      },
    };

    try {
      // the viewmodel waits for the map's own downloads; start it early so a
      // slow link plays without hands for a moment rather than waiting for it
      const loading =
        source.kind === 'builtin'
          ? this.mapLoader.loadManifestEntry(source.entry, reporter)
          : this.mapLoader.loadCustomMap(source.record, reporter);
      const release = holdBackgroundDownloads('viewmodel');
      const equipped = this.viewmodel.loadEquipped().catch((error: unknown) => {
        // eslint-disable-next-line no-console
        console.warn('[Viewmodel] Failed to load the first-person arms and weapon:', error);
      }).finally(release);
      this.knifeAudio.preload();
      const map = await loading;
      await this.online;

      if (loadToken !== this.currentLoadToken) {
        // a newer load won: loadedMap has to keep naming the map that is on screen
        disposeLoadedMap(map);
        return;
      }

      // a slow link plays without hands for a moment rather than waiting for them
      showProgress(90, 'Downloading viewmodel');
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([equipped, new Promise((resolve) => {
        timer = setTimeout(resolve, EQUIPPED_WAIT_MS);
      })]);
      clearTimeout(timer);
      if (loadToken !== this.currentLoadToken) {
        disposeLoadedMap(map);
        return;
      }

      showProgress(94, 'Compiling viewmodel');
      this.loadedMap = map;
      this.activateLoadedMap(map);
      // compile the map's shaders behind the loading screen, not in the first frames of play
      this.shaderPrecompile = this.precompileShaders();
      await this.shaderPrecompile;
      if (loadToken !== this.currentLoadToken) {
        return;
      }
      if (this.combatEnabled) {
        this.resetLocalCombatState();
      }
      this.debugCameraMode = 'firstPerson';
      this.freecamInitialized = false;
      showProgress(100, 'Ready');
      this.hideLoadingOverlay();
      this.hideRunSubmitOverlay();
      this.startRunTimer();
      const lockAcquired = this.shot ? true : await this.input.requestPointerLock();
      if (!lockAcquired) {
        this.pauseRunTimer();
        this.playing = false;
        this.menu.setVisible(true);
        this.setCrosshairVisible(false);
        this.showStatus('Map loaded. Click Play to lock cursor.');
        return;
      }
      this.menu.setVisible(false);
      this.playing = true;
      this.multiplayer.setCombatReady(true);
      this.syncMultiplayerIdentity();
      if (!this.didPlayInitialEquip) {
        this.viewmodel.equip(this.combatEnabled ? this.weapon.getActive() : 'knife');
        this.didPlayInitialEquip = true;
      }
      if (this.combatEnabled) {
        this.updateWeaponViewmodel(this.weapon.getActive());
      }
      this.setCrosshairVisible(this.debugCameraMode === 'firstPerson');
      this.showStatus('Map loaded');
      // after the map-loaded flash, so it isn't overwritten
      this.showRoomFullNoticeIfPlaying();
    } catch (error) {
      if (loadToken !== this.currentLoadToken) {
        return;
      }
      // eslint-disable-next-line no-console
      console.error(error);
      this.showLoadingError(error, lastResolvedUrl || source.entry.scenePath);
      this.playing = false;
      this.menu.setVisible(true);
      this.setCrosshairVisible(false);
    }
  }

  /**
   * everything play draws, compiled (in parallel where the browser can) and drawn
   * once while the loading screen still covers the canvas. a failure just means
   * compiling on first draw
   */
  private async precompileShaders(): Promise<void> {
    this.pipeline.clearWarmup();
    try {
      const auto = (this.shot?.quality ?? this.settings.graphicsQuality) === 'auto';
      if (auto && this.quality.level !== 'low') {
        const fallback = resolveQuality('low', null, this.settings.graphics);
        try {
          this.mapEnvironment.setQuality(fallback);
          await this.warmUpScenes(fallback);
          await this.pipeline.warmUpComposite(fallback);
        } finally {
          this.mapEnvironment.setQuality(this.quality);
        }
      }
      await this.warmUpScenes(this.quality);
      await this.pipeline.warmUpComposite(this.pipeline.getPreset());
      // texture uploads, the shadow map and the ao and bloom passes only happen in a real draw
      this.mapEnvironment.update(0, this.worldCamera);
      this.pipeline.render(this.worldScene, this.worldCamera, this.viewmodelRenderer.scene, this.viewmodelRenderer.camera);
    } catch (error) {
      // eslint-disable-next-line no-console
      console.warn('[GameApp] shader precompile failed, compiling on first draw', error);
    }
  }

  /** the world and viewmodel with everything play adds to them later: other players and shot effects */
  private async warmUpScenes(preset: QualityPreset): Promise<void> {
    const probes = this.remotePlayers.createWarmUpProbes();
    const effects = this.combatEffects?.createWarmUpObjects();
    try {
      await this.pipeline.warmUp(this.worldScene, this.worldCamera, [...(probes?.objects ?? []), ...(effects?.world ?? [])]);
    } finally {
      probes?.dispose();
    }
    // which lights the viewmodel gets decides its shaders, and they depend on a probe of
    // the world from the spawn. the frame loop overwrites this, so set it right before the compile
    this.updateCameras(0, { x: 0, y: 0 });
    this.syncViewmodelLighting(0, preset, true);
    await this.pipeline.warmUp(this.viewmodelRenderer.scene, this.viewmodelRenderer.camera, effects?.overlay);
  }

  private activateLoadedMap(map: LoadedMap): void {
    const previous = this.loadedMap;
    this.loadedMap = map;
    if (this.loadedMapRoot) {
      this.worldScene.remove(this.loadedMapRoot);
    }
    if (previous && previous !== map) {
      // three polls the programs of materials it is still compiling, so a superseded
      // precompile has to finish before the map it was compiling goes away
      void this.shaderPrecompile.then(() => disposeLoadedMap(previous));
    }

    const root = new Group();
    root.name = `LoadedMapRoot:${map.entry.id}`;
    root.add(map.sceneRoot);
    this.loadedMapRoot = root;
    this.worldScene.add(root);
    // sky, fog, grade, lights and lightmaps from meta.environment (or the old defaults)
    this.mapEnvironment.apply(map);
    this.viewmodelProbe.reset();
    this.eyeLight.reset();
    this.remotePlayers.lightField = map.probes ?? null;
    this.playerCharacter?.setLightField(map.probes ?? null);
    this.pipeline.setGrade(this.mapEnvironment.getGrade(), this.mapEnvironment.getResolved().sunDirection);

    this.collisionWorld.setCollisionFromRoot(map.collisionRoot);
    this.combatEffects?.clearDecals();
    this.shellCasings?.clear();
    this.surfaceProbe?.dispose();
    this.surfaceProbe = new SurfaceProbe(map.sceneRoot);

    const bounds = new Box3().setFromObject(map.sceneRoot);
    const triCount = this.countTriangles(map.sceneRoot);
    // eslint-disable-next-line no-console
    console.log(
      `[MapLoader] ${map.entry.id} bounds min=(${bounds.min.x.toFixed(2)}, ${bounds.min.y.toFixed(2)}, ${bounds.min.z.toFixed(2)}) max=(${bounds.max.x.toFixed(2)}, ${bounds.max.y.toFixed(2)}, ${bounds.max.z.toFixed(2)}) triangles=${triCount}`,
    );

    const spawn = this.resolveSpawnInLoadedWorld(map);
    // Persist the validated spawn so void resets and authoritative respawns use
    // the same grounded position as initial entry.
    map.spawnPosition.copy(spawn.position);
    map.spawnYawDeg = spawn.yawDeg;
    const mapCvars = this.movement.applyMapCvars(map.meta.cvars);
    if (mapCvars.rejected.length > 0) {
      // eslint-disable-next-line no-console
      console.warn(`[MapLoader] ${map.entry.id} ignored cvars: ${mapCvars.rejected.join(', ')}`);
    }
    // the player's autobhop setting wins over the map
    this.movement.setCvar('sv_autobhop_enabled', this.settings.autoBhop);
    this.movement.reset(spawn.position, spawn.yawDeg);
    // runs always start at spawns[0]; the rest are combat respawn points
    const spawnBounds = new Box3().setFromObject(map.collisionRoot);
    const extraSpawns = listMetaSpawns(map.meta).slice(1).map((s) =>
      groundResolvedSpawn(s, spawnBounds, this.collisionWorld, this.movement.capsule));
    this.spawnPoints = [{ position: spawn.position.clone(), yawDeg: spawn.yawDeg }, ...extraSpawns];
    this.mapTriggers = new MapTriggers(map.meta.triggers, {
      position: [spawn.position.x, spawn.position.y, spawn.position.z],
      yawDeg: spawn.yawDeg,
    });
    const mapBots = this.surf.mapActivated(map);
    // arena maps stage bots on the far side (first spawn with another `side`)
    const botAnchor = resolveBotAnchor(map.meta);
    const hostBotSpawn = botAnchor && map.meta.spawns?.[0]?.side !== undefined
      ? groundResolvedSpawn(botAnchor, spawnBounds, this.collisionWorld, this.movement.capsule)
      : { position: spawn.position.clone(), yawDeg: spawn.yawDeg };

    // In Supabase mode the elected host runs the bot/combat sim; give it this
    // map's collision + spawn. (The WebSocket transport ignores this.)
    this.multiplayer.setRoomContext(
      this.combatEnabled
        ? {
            mapId: map.entry.id,
            collisionWorld: this.collisionWorld,
            spawn: { position: hostBotSpawn.position.clone(), yawDeg: hostBotSpawn.yawDeg },
            botCount: mapBots,
          }
        : null,
    );

    const collisionBounds = new Box3().setFromObject(map.collisionRoot);
    if (collisionBounds.isEmpty()) {
      this.voidResetY = -1000;
      this.finishTargetY = -1000;
      this.goalPad = null;
    } else {
      const height = Math.max(1, collisionBounds.max.y - collisionBounds.min.y);
      const margin = Math.max(12, Math.min(120, height * 0.2));
      this.voidResetY = collisionBounds.min.y - margin;

      this.goalPad = this.resolveGoalPad(map);
      if (this.goalPad) {
        this.finishTargetY = this.goalPad.y;
      } else {
        const goalFromMeta = typeof map.meta.goalY === 'number' && Number.isFinite(map.meta.goalY)
          ? map.meta.goalY
          : null;
        this.finishTargetY = goalFromMeta ?? Number.NEGATIVE_INFINITY;
      }
    }
    this.combatHud?.setPracticeGuide(map.entry.id === 'movement_test_scene');
    this.updateRunInfoWithLeaderboard([]);
    this.onUiMapActivated(map);
  }

  private rebuildMapSources(builtinEntries: MapManifestEntry[], customRecords: CustomMapRecord[]): void {
    this.mapSources = new Map<string, MapSource>();

    for (const entry of builtinEntries) {
      this.mapSources.set(entry.id, {
        kind: 'builtin',
        entry,
      });
    }

    for (const record of customRecords) {
      const entry: MapManifestEntry = {
        id: record.id,
        name: record.meta?.name ?? record.name,
        author: record.meta?.author ?? 'Custom',
        source: record.meta?.source ?? 'Local import',
        license: record.meta?.license ?? 'User supplied',
        scenePath: '',
        metaPath: '',
      };
      this.mapSources.set(record.id, {
        kind: 'custom',
        entry,
        record,
      });
    }
  }

  private getMapEntries(): MapManifestEntry[] {
    return Array.from(this.mapSources.values()).map((source) => source.entry);
  }

  private async reloadSelectedMap(): Promise<void> {
    if (!this.selectedMapId) {
      return;
    }
    if (this.loadedMap && this.loadedMap.entry.id === this.selectedMapId) {
      if (this.combatEnabled) {
        this.resetLocalCombatState();
      } else {
        this.resetToSpawn('Run restarted', true);
      }
      this.hideRunSubmitOverlay();
      this.debugCameraMode = 'firstPerson';
      this.freecamInitialized = false;
      const lockAcquired = await this.input.requestPointerLock();
      if (!lockAcquired) {
        this.pauseRunTimer();
        this.playing = false;
        this.multiplayer.setCombatReady(false);
        this.menu?.setVisible(true);
        this.setCrosshairVisible(false);
        this.showStatus('Could not lock cursor. Click Play to resume.');
        return;
      }
      if (this.combatEnabled) {
        this.startRunTimer();
      }
      this.menu?.setVisible(false);
      this.playing = true;
      this.multiplayer.setCombatReady(true);
      this.syncMultiplayerIdentity();
      this.setCrosshairVisible(true);
      this.showStatus('Run restarted');
      return;
    }
    await this.startPlaySession(this.selectedMapId);
  }

  private getMapNameById(mapId: string): string {
    return this.mapSources.get(mapId)?.entry.name ?? mapId;
  }

  private async refreshLeaderboard(mapId: string): Promise<void> {
    const mapName = this.getMapNameById(mapId);
    try {
      const entries = await this.leaderboard.fetchLeaderboard(mapId);
      this.menu?.setLeaderboard(entries, mapName);
      this.updateRunInfoWithLeaderboard(entries);
    } catch (error) {
      // eslint-disable-next-line no-console
      console.warn('[Leaderboard] Failed to refresh:', error);
      this.menu?.setLeaderboard([], mapName);
      this.updateRunInfoWithLeaderboard([]);
    }
  }

  private updateRunInfoWithLeaderboard(entries: LeaderboardEntry[]): void {
    if (entries.length === 0) {
      this.runInfoLabel.textContent = 'No best time yet';
      return;
    }
    const best = entries[0];
    this.runInfoLabel.textContent = `Best ${formatRunTime(best.timeMs)} · ${best.name}`;
  }

  private resolveGoalPad(map: LoadedMap): GoalPad | null {
    const goal = resolveRunGoal(map.meta);
    if (!goal) {
      // Maps without an authored finish are open-ended play spaces. Guessing a
      // goal from their lowest floor can terminate combat as soon as a player
      // lands on a catch plane.
      // eslint-disable-next-line no-console
      console.log(`[GoalPad] ${map.entry.id} has no configured run finish; Play remains open-ended.`);
    }
    return goal;
  }

  private syncMultiplayerIdentity(): void {
    if (!this.loadout || !this.selectedMapId) {
      return;
    }
    this.multiplayer.join(
      this.selectedMapId,
      this.localPlayerName,
      this.getPlayerModelFromLoadout(this.loadout),
    );
  }

  /**
   * Central place to accept a user-entered username: sanitize, keep the last
   * valid name if the new one is too short, persist it, sync it to multiplayer,
   * and reflect the cleaned value back into every name field.
   */
  private applyPlayerName(raw: string): void {
    const cleaned = sanitizeLeaderboardName(raw);
    const next = cleaned.length >= 2 ? cleaned : this.localPlayerName;
    this.localPlayerName = next;
    savePlayerName(next);
    this.menu?.setPlayerName(next);
    this.runSubmitInput.value = next;
    this.syncMultiplayerIdentity();
  }

  private setupCombat(): void {
    if (!this.combatEnabled) {
      return;
    }
    this.combatHud = new CombatHud(document.body);
    this.combatEffects = new CombatEffects(this.worldScene, this.viewmodel.root, {
      impactEffects: true,
      getLocalMuzzleWorldPosition: () => this.viewmodel.getGunSocketPosition('muzzle', this.muzzleScratch),
      getLocalTracerOrigin: () => this.localTracerOrigin(),
      resolveSurface: (point, direction) => this.surfaceProbe?.surfaceAt(point, direction) ?? null,
      lightAt: (point) => this.sunVisibilityAt(point),
      onLocalMuzzleFlash: (weapon, nowMs) => this.flashMuzzleLights(weapon, nowMs),
    });
    this.combatEffects.setQuality(this.quality);
    this.muzzleLight = new MuzzleLight(this.worldScene);
    this.muzzleLight.setEnabled(this.quality.level !== 'low');
    this.shellCasings = new ShellCasings(this.worldScene, this.collisionWorld, {
      onBounce: (_weapon, point, speed) => this.foley.play('brass', { position: point, volume: Math.min(1, speed / 4) }),
    });
    this.syncPipelineSize();
    this.scopeOverlay = new ScopeOverlay(this.container);
    this.combatHud.setWeapon(this.weapon.getActive(), this.weapon.getAmmo());

    this.multiplayer.onHealth = ({ playerId, health, alive }) => {
      if (playerId !== this.multiplayer.getLocalId()) {
        return;
      }
      this.applyLocalHealth(health, alive);
    };
    this.multiplayer.onConnectedChange = (connected) => {
      // subscribing to a room means we got a seat; a turn-away follows the
      // presence sync, so it re-raises the notice afterwards if needed
      if (connected) this.roomFullNotice.clear();
    };
    this.multiplayer.onRoomFull = () => {
      this.roomFullNotice.raise();
      this.showRoomFullNoticeIfPlaying();
    };
    this.multiplayer.onRespawn = ({ playerId }) => {
      if (playerId === this.multiplayer.getLocalId()) {
        this.restoreLocalAfterRespawn();
      }
    };
    this.multiplayer.onHit = ({ shooterId, hitbox, killed, weaponId, melee }) => {
      if (shooterId === this.multiplayer.getLocalId()) {
        if (isMeleeWeapon(weaponId as WeaponId) && melee) {
          this.localKnife.onServerHit(melee);
        }
        const confirmation = planHitConfirmation(hitbox, killed);
        this.combatHud?.flashHitmarker(confirmation.visual);
        // Lethal headshots intentionally sequence ◆ then ✦ visually while
        // retaining one concise confirmation sound for the single hit event.
        this.gunAudio.confirm(confirmation.audio);
      }
    };
    this.multiplayer.onDeath = ({ killerId, victimId, weaponId, headshot }) => {
      const nameOf = (id: string) =>
        id === this.multiplayer.getLocalId()
          ? this.localPlayerName
          : this.remotePlayerNames.get(id) ?? 'Player';
      this.killFeed.add(
        {
          killer: nameOf(killerId),
          victim: nameOf(victimId),
          weaponId,
          headshot,
          killerIsLocal: killerId === this.multiplayer.getLocalId(),
          victimIsLocal: victimId === this.multiplayer.getLocalId(),
        },
        performance.now(),
      );
    };
    const presentRemoteShot = createRemoteShotHandler({
      effects: this.combatEffects,
      collisionWorld: this.collisionWorld,
      getLocalPlayerId: () => this.multiplayer.getLocalId(),
      nowMs: () => performance.now(),
    });
    this.multiplayer.onShot = (event) => {
      presentRemoteShot(event);
      const localId = this.multiplayer.getLocalId();
      if (
        localId
        && event.playerId !== localId
        && event.targetId === localId
        && (event.result === 'hit' || event.result === 'kill')
      ) {
        this.combatHud?.flashIncomingDamage(event.result === 'kill');
      }
    };
  }

  private applyLocalHealth(health: number, alive: boolean): void {
    const wasAlive = this.localAlive;
    this.lastLocalHealth = health;
    this.localAlive = alive;
    // Authoritative health applies immediately, while the centered death
    // presentation waits for the incoming round to travel to its endpoint.
    // Repeated dead snapshots must not hide the delayed death banner after its
    // fatal-cue lead has elapsed. The transition snapshot still updates health
    // to zero immediately, and all living snapshots continue to reconcile it.
    if (wasAlive || alive) {
      this.combatHud?.setHealth(health, alive, false);
    }
    if (wasAlive && !alive) {
      this.surf.cancelRun();
      this.combatAim.cancelScope(performance.now());
      this.armRespawnFallback();
      this.viewmodel.setAlive(false);
      this.combatEffects?.clearForDeath(performance.now());
      this.combatHud?.clearTransient(true);
      this.viewmodelRenderer.clearPresentationTransient();
      this.viewmodel.cancelInspect();
      this.knifeAudio.stopAll();
      this.gunAudio.stopReload();
      if (this.deathPresentationTimer !== null) {
        clearTimeout(this.deathPresentationTimer);
      }
      this.deathPresentationTimer = setTimeout(() => {
        this.deathPresentationTimer = null;
        if (!this.localAlive) {
          this.combatHud?.setDeathVisible(true);
          this.showStatus(
            'You died, respawning…',
            RESPAWN_DELAY_MS - FATAL_CUE_LEAD_MS,
          );
        }
      }, FATAL_CUE_LEAD_MS);
    } else if (!wasAlive && alive) {
      this.restoreLocalAfterRespawn();
      this.combatHud?.setHealth(health, true);
    }
  }

  private armRespawnFallback(): void {
    if (this.respawnFallbackTimer !== null) {
      clearTimeout(this.respawnFallbackTimer);
    }
    this.respawnFallbackTimer = setTimeout(() => {
      this.respawnFallbackTimer = null;
      if (!this.localAlive) {
        console.warn('[Combat] no respawn from the host, respawning locally');
        this.restoreLocalAfterRespawn();
      }
    }, LOCAL_RESPAWN_FALLBACK_MS);
  }

  private resetLocalCombatState(): void {
    this.localAlive = true;
    if (this.respawnFallbackTimer !== null) {
      clearTimeout(this.respawnFallbackTimer);
      this.respawnFallbackTimer = null;
    }
    if (this.deathPresentationTimer !== null) {
      clearTimeout(this.deathPresentationTimer);
      this.deathPresentationTimer = null;
    }
    this.viewmodel.setAlive(true);
    this.combatEffects?.clear();
    this.combatHud?.clearTransient();
    this.viewmodelRenderer.clearPresentationTransient();
    this.viewmodel.cancelInspect();
    this.knifeAudio.stopAll();
    this.crosshair.classList.remove('shot-deagle', 'shot-awp');
    this.weapon.reset();
    this.combatAim.reset();
    this.combatAim.setWeapon(this.weapon.getActive(), performance.now());
    this.localKnife.reset();
    this.updateWeaponViewmodel(this.weapon.getActive());
    this.combatHud?.setWeapon(this.weapon.getActive(), this.weapon.getAmmo());
    this.combatHud?.setHealth(100, true);
    this.respawnLocalPlayer();
  }

  private restoreLocalAfterRespawn(): void {
    this.resetLocalCombatState();
    this.showStatus('Respawned', 1200);
    this.audio.play('respawn');
  }

  private pulseCrosshair(weaponId: GunId): void {
    this.crosshair.classList.remove('shot-deagle', 'shot-awp');
    void this.crosshair.offsetWidth;
    this.crosshair.classList.add(`shot-${weaponId}`);
  }

  private fireCombatWeapon(nowMs: number): void {
    if (!this.combatEnabled || !this.localAlive) {
      return;
    }
    if (!this.combatEffects) {
      throw new Error('[Combat] local firearm effects were not initialized');
    }
    const origin = this.getDrawnEye();
    // view angles + aim punch, without random spread; camera punch is visual only
    const forward = this.combatAim.shotDirection(this.movement.getYawRad(), this.movement.getPitchRad());
    const result = fireLocalWeapon(
      {
        weapon: this.weapon,
        effects: this.combatEffects,
        collisionWorld: this.collisionWorld,
        playerOcclusion: (from, direction, maxDistance) =>
          resolveHit(from, direction, maxDistance, this.getDrawnPlayerCapsules())?.distance ?? null,
        onPresented: (weaponId) => {
          this.viewmodel.fire();
          this.viewmodelRenderer.addFireKick(weaponId);
          this.gunAudio.shot(weaponId);
          this.pulseCrosshair(weaponId);
        },
      },
      {
        origin,
        direction: forward,
        cameraUp: new Vector3(0, 1, 0).applyQuaternion(this.worldCamera.quaternion),
        nowMs,
      },
    );
    this.combatHud?.setWeapon(this.weapon.getActive(), this.weapon.getAmmo());
    if (!result.fired) {
      this.maybeDryFire(result.weapon.id, result.ammoRemaining, nowMs);
      return;
    }
    this.multiplayer.sendFire(
      [origin.x, origin.y, origin.z],
      [forward.x, forward.y, forward.z],
      { ...this.remotePlayers.getFireView(), ammo: result.ammoRemaining + 1 },
    );
    this.combatAim.onShotFired(nowMs);
    if (result.magazineEmptied) {
      this.reloadCombatWeapon(nowMs);
    }
  }

  /**
   * Knife input: gated locally with the same cs cooldowns the authority uses
   * (hit or miss predicted against the drawn remotes), then the swing visual,
   * the 'attack' broadcast for remote swing visuals and the melee fire.
   */
  private attackCombatKnife(kind: AttackKind, nowMs: number): void {
    if (!this.localAlive) {
      return;
    }
    const origin = this.getDrawnEye();
    const direction = this.movement.getForwardVector();
    const held = this.weapon.getActive();
    const swing = this.localKnife.tryAttack(kind, nowMs, {
      origin,
      direction,
      targets: this.getDrawnPlayerCapsules(),
      isBlocked: (from, to) => this.collisionWorld.segmentIntersectsGeometry(from, to),
    }, meleeStats(isMeleeWeapon(held) ? held : 'knife'));
    if (!swing.accepted) {
      return;
    }
    if (kind === 'primary') {
      this.viewmodel.knifeAttack('primary');
    } else {
      this.viewmodel.knifeAttack('secondary');
    }
    this.multiplayer.sendAttack(kind);
    this.multiplayer.sendFire(
      [origin.x, origin.y, origin.z],
      [direction.x, direction.y, direction.z],
      this.remotePlayers.getFireView(),
      kind,
    );
  }

  /** living remotes where they are drawn, as hit capsules (knife prediction, local tracer stops) */
  private getDrawnPlayerCapsules(): MeleeTarget[] {
    const alive = new Map(this.backstabTargets.map((target) => [target.id, target.alive]));
    return this.remotePlayers.getDisplayedPlayers()
      .filter((player) => alive.get(player.id) !== false)
      .map((player) => ({
        id: player.id,
        feet: player.position,
        height: PLAYER_CAPSULE_HEIGHT,
        radius: PLAYER_CAPSULE_RADIUS,
      }));
  }

  private tickCombatAim(dt: number): void {
    const cvars = this.movement.getCvars();
    this.combatAim.tick(dt, {
      velocity: this.movement.getVelocity(),
      grounded: this.movement.isGrounded(),
      // cs measures move inaccuracy against the held weapon's own max speed
      maxSpeed: this.movement.getMaxSpeed(),
      jumpImpulse: cvars.sv_jump_impulse,
    });
  }

  /** per frame: re-scope timer, zoomed fov, overlay, viewmodel and crosshair hooks */
  private updateCombatAimPresentation(nowMs: number): void {
    this.combatAim.update(nowMs, {
      reloading: this.weapon.isReloading(nowMs),
      alive: this.localAlive,
    });
    const scoped = this.combatAim.isScoped();
    const fov = this.combatAim.getFovDeg(this.speedFeel.getFov(this.settings.worldFov), nowMs);
    if (Math.abs(this.worldCamera.fov - fov) > 1e-4) {
      this.worldCamera.fov = fov;
      this.worldCamera.updateProjectionMatrix();
    }
    const zoomLevel = this.combatAim.getZoomLevel();
    if (zoomLevel > this.heardZoomLevel) this.foley.play('scopeIn', { pitch: zoomLevel > 1 ? 1.08 : 1 });
    this.heardZoomLevel = zoomLevel;
    this.scopeOverlay?.setZoomLevel(zoomLevel);
    this.scopeOverlay?.setVisible(this.playing && scoped && this.debugCameraMode === 'firstPerson');
    if (scoped !== this.viewmodelHiddenForScope) {
      this.setViewmodelHiddenForScope(scoped);
    }
    this.crosshairSpreadRad = this.combatAim.getInaccuracyRadians();
    // player shots have no random spread, including during movement
  }

  /**
   * Hides the first-person weapon while scoped (cs hides the AWP viewmodel
   * zoomed). The one place that decides it, so a new viewmodel can re-point it.
   */
  private setViewmodelHiddenForScope(hidden: boolean): void {
    this.viewmodelHiddenForScope = hidden;
    this.viewmodel.setHidden(hidden);
  }

  /** zoom sensitivity: fov ratio x zoom ratio (settings.zoomSensitivityRatio if present) */
  private getScopeSensitivityScale(): number {
    if (!this.combatEnabled) {
      return 1;
    }
    const configured = (this.settings as Partial<{ zoomSensitivityRatio: number }>).zoomSensitivityRatio;
    const ratio = typeof configured === 'number' && Number.isFinite(configured) && configured > 0
      ? configured
      : DEFAULT_ZOOM_SENSITIVITY_RATIO;
    return this.combatAim.getSensitivityScale(this.settings.worldFov, ratio);
  }

  private equipCombatWeapon(id: WeaponId): void {
    if (!this.combatEnabled) {
      return;
    }
    this.weapon.equip(id, performance.now());
    this.combatAim.setWeapon(id, performance.now());
    this.multiplayer.sendEquip(id);
    // knives and the katana get their own draw sound from the viewmodel clip
    if (!isMeleeWeapon(id)) this.foley.play('gunDraw');
    this.combatEffects?.clear();
    this.combatHud?.clearTransient();
    this.crosshair.classList.remove('shot-deagle', 'shot-awp');
    this.combatHud?.setWeapon(id, this.weapon.getAmmo());
    this.updateWeaponViewmodel(id);
  }

  /**
   * Atomically transfers first-person visibility ownership between the authored
   * knife presentation and exactly one production firearm presentation.
   */
  private updateWeaponViewmodel(id: WeaponId): void {
    this.gunAudio.stopReload();
    this.knifeAudio.stopAll();
    const gun: GunId | null = id === 'deagle' || id === 'awp' ? id : null;
    this.viewmodelRenderer.setFirearm(gun);
    this.viewmodel.equip(id);
  }

  private reloadCombatWeapon(nowMs: number): void {
    const active = this.weapon.getActive();
    if (!this.weapon.reload(nowMs)) {
      return;
    }
    this.combatAim.cancelScope(nowMs);
    this.multiplayer.sendReload();
    if (active === 'deagle' || active === 'awp') {
      this.viewmodel.reload(getWeapon(active).reloadMs);
      this.gunAudio.reload(active);
    }
  }

  private canInspectActiveWeapon(nowMs: number): boolean {
    const active = this.weapon.getActive();
    if (isMeleeWeapon(active)) {
      return this.viewmodel.canInspect();
    }
    return !this.weapon.isReloading(nowMs)
      && this.viewmodel.getActiveItem() === active
      && this.viewmodel.canInspect();
  }

  private async prepareCombatAudio(announce: boolean): Promise<void> {
    const status = await this.gunAudio.resume();
    const changed = status !== this.combatAudioStatus;
    this.combatAudioStatus = status;
    this.combatHud?.setAudioStatus(status);

    if (changed) {
      if (status === 'running') {
        console.info('[GunAudio] Audio context ready (running).');
      } else if (status === 'suspended') {
        console.info('[GunAudio] Audio context is suspended pending a browser gesture.');
      }
    }
    if (!announce && !changed) {
      return;
    }

    const message = status === 'running'
      ? 'Audio ready'
      : status === 'suspended'
        ? 'Audio paused by browser'
        : status === 'unavailable'
          ? 'Audio unavailable'
          : 'Audio failed to start';
    this.showStatus(message, status === 'running' ? 3200 : 5000);
  }

  private updateCombat(nowMs: number): void {
    this.weapon.update(nowMs);
    this.updateCombatAimPresentation(nowMs);
    this.combatHud?.setWeapon(
      this.weapon.getActive(),
      this.weapon.getAmmo(),
      this.weapon.isReloading(nowMs),
    );
    const effectsMs = this.effectsFreezeAtMs === null ? nowMs : Math.min(nowMs, this.effectsFreezeAtMs);
    this.combatEffects?.update(effectsMs);
    this.muzzleLight?.update(effectsMs);
    this.shellCasings?.update(effectsMs);
    this.combatHud?.update(nowMs);
    this.killFeed.prune(nowMs);
    this.combatHud?.setVisible(this.playing);
    if (!this.playing) {
      return;
    }
    this.combatHud?.renderKillFeed(this.killFeed, nowMs);
  }

  private getPlayerModelFromLoadout(loadout: LoadoutSelection): PlayerModel {
    return loadout.knifeId === 'real_knife_viewmodel' ? 'terrorist' : 'counterterrorist';
  }

  private getKnifeSoundProfileFromLoadout(loadout: LoadoutSelection): KnifeSoundProfile {
    return this.getPlayerModelFromLoadout(loadout) === 'terrorist' ? 'knifeGloves1' : 'knifeGloves2';
  }

  private getKnifeSoundProfileFromModel(model: PlayerModel): KnifeSoundProfile {
    return model === 'terrorist' ? 'knifeGloves1' : 'knifeGloves2';
  }

  private sendMultiplayerState(tickWallMs: number): void {
    if (!this.playing || !this.loadedMap) {
      return;
    }

    const position = this.movement.getFeetPosition();
    const velocity = this.movement.getVelocity();
    this.multiplayer.sendState({
      position: [position.x, position.y, position.z],
      velocity: [velocity.x, velocity.y, velocity.z],
      yaw: this.movement.getYawRad(),
      pitch: this.movement.getPitchRad(),
      t: tickWallMs,
      duck: this.movement.getDuckAmount(),
    });
  }

  private startRunTimer(): void {
    this.runStartTimeMs = performance.now();
    this.runPauseStartedAtMs = null;
    this.finishedRunTimeMs = null;
    this.runComplete = false;
    this.updateTimerHud();
  }

  private updateTimerHud(): void {
    // untimed maps never show it, so don't restyle a hidden label every frame
    const text = this.runStartTimeMs <= 0 || !this.runTimerAllowed ? '' : formatRunTime(this.getCurrentRunTimeMs());
    // whole seconds and milliseconds are separate spans, each only written when it changes
    const dot = text.lastIndexOf('.');
    const main = dot >= 0 ? text.slice(0, dot) : text;
    const ms = dot >= 0 ? text.slice(dot) : '';
    const [mainEl, msEl] = this.timerLabel.children;
    if (mainEl && mainEl.textContent !== main) {
      mainEl.textContent = main;
    }
    if (msEl && msEl.textContent !== ms) {
      msEl.textContent = ms;
    }
  }

  private tryCompleteRun(): void {
    if (!this.playing || this.runComplete || !this.loadedMap || this.surf.isTimed) {
      return;
    }

    const feet = this.movement.getFeetPosition();

    if (this.goalPad) {
      if (!this.movement.isGrounded()) {
        return;
      }
      const dy = Math.abs(feet.y - this.goalPad.y);
      if (dy > this.goalPad.tolerance) {
        return;
      }
      const dx = feet.x - this.goalPad.center.x;
      const dz = feet.z - this.goalPad.center.z;
      if (dx * dx + dz * dz > this.goalPad.radius * this.goalPad.radius) {
        return;
      }
    } else {
      if (!Number.isFinite(this.finishTargetY)) {
        return;
      }
      if (feet.y > this.finishTargetY + 0.08) {
        return;
      }
    }

    this.completeRun();
  }

  /** stops the timer and opens the leaderboard prompt, shared by goal pads and finish triggers */
  private completeRun(): void {
    if (!this.playing || this.runComplete || !this.loadedMap) {
      return;
    }
    this.runComplete = true;
    this.finishedRunTimeMs = this.getCurrentRunTimeMs();
    this.runPauseStartedAtMs = null;
    this.playing = false;
    this.showStatus(`Run complete: ${formatRunTime(this.finishedRunTimeMs)}`);
    this.openRunSubmitOverlay();
    if (document.pointerLockElement === this.renderer.domElement) {
      void document.exitPointerLock();
    }
  }

  private openRunSubmitOverlay(): void {
    this.runSubmitOverlay.style.display = 'grid';
    this.runSubmitInput.value = this.localPlayerName;
    this.runSubmitStatus.textContent = this.surf.isTimed
      ? this.surf.describeFinish()
      : this.finishedRunTimeMs !== null
        ? `Finished in ${formatRunTime(this.finishedRunTimeMs)}`
        : '';
    this.runSubmitInput.focus();
    this.runSubmitInput.select();
  }

  private hideRunSubmitOverlay(): void {
    this.runSubmitOverlay.style.display = 'none';
    this.runSubmitStatus.textContent = '';
  }

  private async submitRunResult(): Promise<void> {
    if (!this.loadedMap || this.finishedRunTimeMs === null || !this.loadout) {
      return;
    }

    const cleanedName = sanitizeLeaderboardName(this.runSubmitInput.value);
    if (cleanedName.length < 2) {
      this.runSubmitStatus.textContent = 'Name must be at least 2 characters.';
      return;
    }

    this.localPlayerName = cleanedName;
    savePlayerName(cleanedName);
    this.syncMultiplayerIdentity();

    this.runSubmitStatus.textContent = 'Submitting...';
    if (this.surf.isTimed) {
      const outcome = await this.surf.submit(cleanedName, this.getPlayerModelFromLoadout(this.loadout));
      if (outcome.handled) {
        this.runSubmitStatus.textContent = outcome.text;
        this.boardsPanel?.refresh();
        if (outcome.ok) {
          window.setTimeout(() => this.hideRunSubmitOverlay(), 1400);
        }
        return;
      }
    }
    try {
      const model = this.getPlayerModelFromLoadout(this.loadout);
      const entries = await this.leaderboard.submitRun(
        this.loadedMap.entry.id,
        cleanedName,
        this.finishedRunTimeMs,
        model,
      );
      this.menu?.setLeaderboard(entries, this.getMapNameById(this.loadedMap.entry.id));
      this.updateRunInfoWithLeaderboard(entries);
      this.runSubmitStatus.textContent = 'Run submitted.';
      window.setTimeout(() => {
        this.hideRunSubmitOverlay();
      }, 650);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.runSubmitStatus.textContent = message;
    }
  }

  private resolveSpawnInLoadedWorld(map: LoadedMap): { position: Vector3; yawDeg: number } {
    const bounds = new Box3().setFromObject(map.collisionRoot);
    return groundResolvedSpawn(
      {
        position: map.spawnPosition,
        yawDeg: map.spawnYawDeg,
      },
      bounds,
      this.collisionWorld,
      this.movement.capsule,
    );
  }

  private countTriangles(root: Object3D): number {
    let triangles = 0;

    root.traverse((child) => {
      if (!(child instanceof Mesh) || !child.geometry) {
        return;
      }
      const geometry = child.geometry as BufferGeometry;
      if (geometry.index) {
        triangles += Math.floor(geometry.index.count / 3);
      } else {
        const positions = geometry.getAttribute('position');
        if (positions) {
          triangles += Math.floor(positions.count / 3);
        }
      }
    });

    return triangles;
  }

  private nextDebugCameraMode(current: DebugCameraMode): DebugCameraMode {
    if (current === 'firstPerson') {
      return 'thirdPerson';
    }
    if (current === 'thirdPerson') {
      return 'freecam';
    }
    return 'firstPerson';
  }

  private describeDebugCameraMode(mode: DebugCameraMode): string {
    if (mode === 'thirdPerson') {
      return 'Third-person debug camera';
    }
    if (mode === 'freecam') {
      return 'Freecam debug camera';
    }
    return 'First-person camera';
  }

  private applySettings(next: GameSettings): void {
    const qualityChanged = next.graphicsQuality !== this.settings.graphicsQuality
      || JSON.stringify(next.graphics) !== JSON.stringify(this.settings.graphics);
    this.settings = cloneSettings(next);
    saveSettings(next);
    if (qualityChanged) {
      this.autoFallback = null;
      this.applyQuality();
    }
    this.movement.setCvar('sv_autobhop_enabled', next.autoBhop);
    this.worldCamera.fov = next.worldFov;
    this.worldCamera.updateProjectionMatrix();
    this.viewmodelRenderer.setFov(next.viewmodelFov);
    this.viewmodel.setScale(next.viewmodelScale);
    if (!next.adaptiveResolution) {
      this.adaptiveResolution.reset();
    }
    this.applyRenderScale();
    this.applyUiSettings(next);
  }

  private async applyLoadout(selection: LoadoutSelection): Promise<void> {
    this.activeKnifeSoundProfile = this.getKnifeSoundProfileFromLoadout(selection);
    this.knifeAudio.setProfile(this.activeKnifeSoundProfile);
    this.syncViewmodelMotionStyle();
  }

  private syncViewmodelMotionStyle(): void {
    this.viewmodelRenderer.setIntegratedMode(false);
    this.viewmodelRenderer.setMotionScale(1);
  }

  /** picture only: aim and shots keep reading the movement controller's own camera */
  private updateSpeedFeel(dt: number): void {
    const velocity = this.movement.getVelocity();
    this.speedFeel.update(dt, {
      speed: velocity.length(),
      verticalSpeed: velocity.y,
      grounded: this.movement.isGrounded(),
      active: this.playing && this.settings.speedEffects && (!this.combatEnabled || this.localAlive),
    });
    if (this.combatEnabled) return;
    // with combat on, the scope zoom sits on top (updateCombatAimPresentation)
    const fov = this.speedFeel.getFov(this.settings.worldFov);
    if (Math.abs(this.worldCamera.fov - fov) > 1e-4) {
      this.worldCamera.fov = fov;
      this.worldCamera.updateProjectionMatrix();
    }
  }

  private airStreakAmount(): number {
    if (this.debugCameraMode !== 'firstPerson' || this.combatAim.isScoped()) return 0;
    return this.speedFeel.getAmount();
  }

  /** the eye as last drawn, so shots leave from where the crosshair was seen */
  private getDrawnEye(): Vector3 {
    const eye = this.movement.getRenderFeet(this.renderAlpha, new Vector3());
    eye.y += this.movement.getRenderEyeHeight(this.renderAlpha);
    return eye;
  }

  private updateCameras(dt: number, look: { x: number; y: number }): void {
    const cameraPos = this.getDrawnEye();

    if (this.debugCameraMode === 'firstPerson') {
      this.freecamInitialized = false;
      this.worldCamera.position.copy(cameraPos);
      this.worldCamera.position.y += this.speedFeel.getEyeOffset();
      // cs style view punch: a camera offset on top of the real view angles
      const punch = this.combatEnabled ? this.combatAim.getViewPunch() : { pitch: 0, yaw: 0 };
      this.worldCamera.rotation.set(
        this.movement.getPitchRad() + punch.pitch,
        this.movement.getYawRad() + punch.yaw,
        0,
        'YXZ',
      );
    } else if (this.debugCameraMode === 'thirdPerson') {
      this.freecamInitialized = false;
      this.tmpForward.copy(this.movement.getForwardVector()).setY(0);
      if (this.tmpForward.lengthSq() < 1e-6) {
        this.tmpForward.set(0, 0, 1);
      } else {
        this.tmpForward.normalize();
      }

      this.tmpDesiredCameraPos
        .copy(cameraPos)
        .addScaledVector(this.tmpForward, -8.2)
        .add(new Vector3(0, 3.2, 0));
      // 0.15 per frame at 60 fps, the same follow speed at any frame rate
      this.worldCamera.position.lerp(this.tmpDesiredCameraPos, 1 - 0.85 ** (dt * 60));
      this.tmpLookAt.copy(cameraPos).add(new Vector3(0, 1.1, 0));
      this.worldCamera.lookAt(this.tmpLookAt);
    } else {
      if (!this.freecamInitialized) {
        this.freecamPosition.copy(cameraPos);
        this.freecamInitialized = true;
      }

      const freecamSpeed = (this.input.isKeyDown('ShiftLeft') || this.input.isKeyDown('ShiftRight')) ? 24 : 12;
      const forwardMove = (this.input.isKeyDown('KeyW') ? 1 : 0) + (this.input.isKeyDown('KeyS') ? -1 : 0);
      const sideMove = (this.input.isKeyDown('KeyD') ? 1 : 0) + (this.input.isKeyDown('KeyA') ? -1 : 0);
      const verticalMove = (this.input.isKeyDown('KeyE') ? 1 : 0) + (this.input.isKeyDown('KeyQ') ? -1 : 0);

      const yaw = this.movement.getYawRad();
      const forward = new Vector3(Math.sin(yaw), 0, Math.cos(yaw));
      const right = new Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
      this.freecamPosition
        .addScaledVector(forward, forwardMove * freecamSpeed * dt)
        .addScaledVector(right, sideMove * freecamSpeed * dt)
        .add(new Vector3(0, verticalMove * freecamSpeed * dt, 0));

      this.worldCamera.position.copy(this.freecamPosition);
      this.worldCamera.rotation.set(this.movement.getPitchRad(), this.movement.getYawRad(), 0, 'YXZ');
    }

    this.viewmodelRenderer.update(dt, this.worldCamera, this.movement.getVelocity(), look, this.movement.isGrounded());
    this.syncViewmodelLighting(dt);
    this.setCrosshairVisible(
      this.playing && this.debugCameraMode === 'firstPerson' && !this.combatAim.isScoped(),
    );
  }

  /**
   * the gun and arms take the world's light: the baked light grid at the eye with
   * one capture of the spawn to reflect, on maps without a grid a live probe of the
   * world (the sky capture on low), sun direction and color, and a sun ray from the
   * eye so a shadow darkens them
   */
  private syncViewmodelLighting(
    dt: number,
    preset = this.quality,
    // only refresh the probe while the viewmodel is on screen
    capture = this.playing && this.debugCameraMode === 'firstPerson',
  ): void {
    const env = this.mapEnvironment.getResolved();
    const sun = this.mapEnvironment.getSunLight();
    let target = 1;
    if (this.loadedMap && env.sky) {
      const eye = this.worldCamera.position;
      target = this.collisionWorld.raycastGeometry(eye, env.sunDirection, 600) ? 0 : 1;
    }
    // ease so walking past a pole doesn't flicker the gun
    this.viewmodelSunVisibility += (target - this.viewmodelSunVisibility) * (1 - Math.exp(-dt / 0.12));
    const hemi = this.mapEnvironment.getHemisphereLight();
    let environment = this.mapEnvironment.getEnvironmentTexture();
    const field = this.loadedMap?.probes;
    if (this.loadedMap && (field || preset.viewmodelProbe)) {
      // only refresh while the viewmodel is on screen, and never with a muzzle flash in the capture
      if (capture && !this.muzzleLight?.isLit()) {
        if (field) this.viewmodelProbe.captureOnce(this.worldScene, this.worldCamera.position);
        else this.viewmodelProbe.update(this.worldScene, this.worldCamera.position, dt);
      }
      environment = this.viewmodelProbe.getTexture() ?? environment;
    }
    const captured = this.viewmodelProbe.getLight();
    this.viewmodelRenderer.syncWorldLighting({
      environment,
      environmentIntensity: env.envIntensity,
      sunDirection: env.sunDirection,
      sunColor: sun.color,
      sunIntensity: sun.intensity,
      sunVisibility: this.viewmodelSunVisibility,
      hemiSky: hemi.color,
      hemiGround: hemi.groundColor,
      hemiIntensity: hemi.visible ? hemi.intensity : 0,
      bounce: field && captured ? { light: this.eyeLight.follow(field, this.worldCamera.position, dt), captured } : null,
    });
  }

  private updateSurfNormalLine(debug: MovementDebugState): void {
    const show = this.showWorldDebugHelpers && this.drawSurfNormal && debug.contactPoint !== null;
    this.surfNormalLine.visible = show;
    if (!show || !debug.contactPoint) {
      return;
    }

    const start = debug.contactPoint.clone();
    const end = start.clone().addScaledVector(debug.surfaceNormal, 3);
    this.surfNormalGeometry.setFromPoints([start, end]);
  }

  private setupWorldDebugHelpers(): void {
    this.debugGrid.position.y = 0.03;
    this.debugGrid.visible = false;
    this.debugAxes.visible = false;
    this.debugAxes.position.set(0, 0.04, 0);
    this.surfNormalGeometry.setFromPoints([new Vector3(), new Vector3()]);
    this.surfNormalLine.visible = false;
    this.worldScene.add(this.debugGrid);
    this.worldScene.add(this.debugAxes);
    this.worldScene.add(this.surfNormalLine);
  }

  private setCrosshairVisible(visible: boolean): void {
    this.crosshair.style.display = visible ? 'block' : 'none';
  }

  /**
   * teleports the local player to a spawn after a combat death. maps with several
   * spawns pick one away from living enemies, others use the map spawn.
   */
  private respawnLocalPlayer(): void {
    if (!this.loadedMap) {
      return;
    }
    // peaceful surfers go straight back to the run spawn, the arena spawns are for fighters
    const pick = this.spawnPoints.length > 1 && !(this.surf.isTimed && !this.surf.pvp)
      ? pickSpawnAwayFrom(this.spawnPoints, this.backstabTargets)
      : null;
    if (pick) {
      this.movement.reset(pick.position, pick.yawDeg);
    } else {
      this.movement.reset(this.loadedMap.spawnPosition, this.loadedMap.spawnYawDeg);
    }
    this.mapTriggers?.reset();
    this.resetMovementFeedback();
  }

  /**
   * feeds the feet position to the map's trigger volumes after each movement
   * tick. the start zone holds the timer at zero, checkpoints store the respawn,
   * teleports move the player (velocity zeroed) and the finish ends the run.
   */
  private updateMapTriggers(): void {
    if (!this.loadedMap || !this.mapTriggers?.hasTriggers()) {
      return;
    }
    const feet = this.movement.getFeetPosition();
    const update = this.mapTriggers.update(feet);
    if (update.inStartZone && !this.runComplete) {
      this.startRunTimer();
    }
    if (this.surf.tick(update.inStartZone && !this.runComplete, feet, this.movement.getYawRad())) {
      this.capPrespeed();
    }
    for (const event of update.events) {
      if (event.type === 'checkpoint') {
        const split = this.surf.checkpoint(event.stage, performance.now());
        if (event.changed && !split && !this.surf.isTimed) {
          this.showStatus(`Checkpoint ${event.stage}`, 1200);
        }
      } else if (event.type === 'teleport') {
        this.teleportTo(event.respawn);
      } else if (event.type === 'finish') {
        if (!this.surf.isTimed || this.surf.finish(performance.now())) {
          this.completeRun();
        }
      }
    }
  }

  private teleportTo(target: { position: [number, number, number]; yawDeg: number }): void {
    this.movement.reset(new Vector3(target.position[0], target.position[1], target.position[2]), target.yawDeg);
    this.speedFeel.reset();
  }

  /** leaving the start zone faster than the cap gets clamped, like surf server timers do */
  private capPrespeed(): void {
    const velocity = this.movement.getVelocity();
    const cap = this.movement.getCvars().sv_maxspeed * PRESPEED_CAP_FACTOR;
    const horizontal = Math.hypot(velocity.x, velocity.z);
    if (horizontal > cap) {
      velocity.x *= cap / horizontal;
      velocity.z *= cap / horizontal;
      this.movement.setVelocity(velocity);
    }
  }

  /** the ranked boards live inside the menu's leaderboard tab, the legacy list stays as a fallback */
  private mountBoardsPanel(): void {
    const section = this.container.querySelector<HTMLElement>('[data-tab="leaderboard"]');
    if (!section || this.boardsPanel) {
      return;
    }
    const legacy = Array.from(section.children) as HTMLElement[];
    this.boardsPanel = new LeaderboardPanel(section, getSurfBoards(), legacy, () => this.localPlayerName);
    this.syncBoardsPanel(this.selectedMapId);
  }

  private syncBoardsPanel(mapId: string): void {
    if (!this.boardsPanel || !mapId) {
      return;
    }
    let info = this.boardsMapInfo.get(mapId);
    if (!info) {
      const entry = this.mapSources.get(mapId)?.entry;
      const name = entry?.name ?? mapId;
      info = (async (): Promise<BoardsMap> => {
        try {
          if (!entry?.metaPath) return { id: mapId, name, stageCount: 0 };
          const meta = await (await fetch(entry.metaPath)).json() as { triggers?: Parameters<typeof checkpointStages>[0] };
          return { id: mapId, name, stageCount: hasTimedZones(meta.triggers) ? checkpointStages(meta.triggers).length + 1 : 0 };
        } catch {
          return { id: mapId, name, stageCount: 0 };
        }
      })();
      this.boardsMapInfo.set(mapId, info);
    }
    void info.then((map) => {
      if (this.selectedMapId === mapId) this.boardsPanel?.setMap(map);
    });
  }

  private resetToSpawn(message: string | null, restartTimer = false): void {
    if (!this.loadedMap) {
      return;
    }
    this.movement.reset(this.loadedMap.spawnPosition, this.loadedMap.spawnYawDeg);
    this.mapTriggers?.reset();
    this.surf.cancelRun();
    this.resetMovementFeedback();
    this.runComplete = false;
    this.finishedRunTimeMs = null;
    if (restartTimer) {
      this.startRunTimer();
    }
    if (message) {
      this.showStatus(message);
    }
  }

  /** Room-full is raised on the menu; only spend a showing once the player is in the map. */
  private showRoomFullNoticeIfPlaying(): void {
    if (!this.playing) {
      return;
    }
    const notice = this.roomFullNotice.takeForPlay();
    if (notice) {
      this.showStatus(notice.text, notice.durationMs);
    }
  }

  private showStatus(text: string, durationMs = 1800): void {
    this.statusLabel.textContent = text;
    this.statusLabel.style.display = 'block';
    this.statusHideAt = performance.now() + durationMs;
  }

  private updateStatusVisibility(timeMs: number): void {
    if (this.statusLabel.style.display === 'none') {
      return;
    }
    if (timeMs > this.statusHideAt) {
      this.statusLabel.style.display = 'none';
    }
  }

  private showLoadingOverlay(mapName: string): void {
    // startPlaySession sets selectedMapId first, so its entry carries the thumbnail and author
    const entry = this.mapSources.get(this.selectedMapId)?.entry;
    this.loadingScreen.show(
      entry && entry.name === mapName ? entry : { id: this.selectedMapId, name: mapName },
      { combat: this.combatEnabled },
    );
  }

  private appendLoadingDetail(detail: string): void {
    const trimmed = detail.trim();
    if (trimmed.length === 0) {
      return;
    }

    const lines = this.loadingDetail.textContent.length > 0
      ? this.loadingDetail.textContent.split('\n')
      : [];
    lines.push(trimmed);
    const maxLines = 18;
    const recent = lines.slice(Math.max(0, lines.length - maxLines));
    this.loadingDetail.textContent = recent.join('\n');
  }

  private hideLoadingOverlay(): void {
    this.loadingScreen.hide();
  }

  private showLoadingError(error: unknown, assetUrl: string): void {
    const normalized = error instanceof Error ? error : new Error(String(error));
    const stack = normalized.stack ?? '';
    this.loadingOverlay.classList.add('loading-overlay-error');
    this.loadingOverlay.style.display = 'grid';
    this.loadingTitle.textContent = 'Map load failed';
    this.loadingProgress.textContent = 'Error';
    this.loadingDetail.textContent = `Asset URL: ${assetUrl || '(unknown)'}\n${normalized.message}\n${stack}`.trim();
  }

  private createCrosshair(): HTMLDivElement {
    // the settings driven crosshair keeps the .crosshair root and kick classes
    return this.gameHud.crosshair.root;
  }

  private createStatusLabel(): HTMLDivElement {
    const el = document.createElement('div');
    el.className = 'status-label';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.style.display = 'none';
    this.container.appendChild(el);
    return el;
  }

  /** Fades out and removes the instant boot loader painted from index.html. */
  private dismissBootLoader(): void {
    const boot = document.getElementById('boot-loader');
    if (!boot) {
      return;
    }
    boot.classList.add('is-hiding');
    window.setTimeout(() => boot.remove(), 360);
  }

  private createLoadingOverlay(): {
    root: HTMLDivElement;
    title: HTMLDivElement;
    progress: HTMLDivElement;
    detail: HTMLPreElement;
    screen: LoadingScreen;
  } {
    // map themed screen; title, progress and detail keep their roles for the error path
    const screen = new LoadingScreen(this.container);
    return { root: screen.root, title: screen.title, progress: screen.progress, detail: screen.detail, screen };
  }

  private createRunHud(): { timer: HTMLDivElement; info: HTMLDivElement } {
    const timer = document.createElement('div');
    timer.className = 'run-timer';
    const timerMain = document.createElement('span');
    timerMain.className = 'run-timer-main';
    const timerMs = document.createElement('span');
    timerMs.className = 'run-timer-ms';
    timer.append(timerMain, timerMs);

    const info = document.createElement('div');
    info.className = 'run-info';

    // the timer sits in the middle of the hud's top bar, which also decides when it shows
    this.gameHud.mountRunTimer(timer, info);
    this.gameHud.setCombatMode(this.combatEnabled);
    return { timer, info };
  }

  private createRunSubmitOverlay(): {
    root: HTMLDivElement;
    input: HTMLInputElement;
    status: HTMLDivElement;
  } {
    const root = document.createElement('div');
    root.className = 'run-submit-overlay';
    root.style.display = 'none';

    const panel = document.createElement('div');
    panel.className = 'run-submit-panel';

    const title = document.createElement('div');
    title.className = 'run-submit-title';
    title.textContent = 'Run Complete';

    const subtitle = document.createElement('div');
    subtitle.className = 'run-submit-subtitle';
    subtitle.textContent = 'Enter a name to submit your run to the leaderboard.';

    const input = document.createElement('input');
    input.className = 'run-submit-input';
    input.type = 'text';
    input.maxLength = 24;
    input.value = this.localPlayerName;
    input.placeholder = 'Player name';

    const actions = document.createElement('div');
    actions.className = 'run-submit-actions';

    const submitButton = document.createElement('button');
    submitButton.className = 'run-submit-button';
    submitButton.type = 'button';
    submitButton.textContent = 'Submit';
    submitButton.addEventListener('click', () => {
      void this.submitRunResult();
    });

    const skipButton = document.createElement('button');
    skipButton.className = 'run-submit-button run-submit-button-secondary';
    skipButton.type = 'button';
    skipButton.textContent = 'Skip';
    skipButton.addEventListener('click', () => {
      this.hideRunSubmitOverlay();
    });

    actions.append(submitButton, skipButton);

    const status = document.createElement('div');
    status.className = 'run-submit-status';
    status.textContent = '';

    panel.append(title, subtitle, input, actions, status);
    root.appendChild(panel);
    this.container.appendChild(root);

    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        void this.submitRunResult();
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        this.hideRunSubmitOverlay();
      }
    });

    return { root, input, status };
  }

  private readonly onResize = (): void => {
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.syncPipelineSize();
    this.worldCamera.aspect = window.innerWidth / Math.max(window.innerHeight, 1);
    this.worldCamera.updateProjectionMatrix();
    this.viewmodelRenderer.resize(window.innerWidth, window.innerHeight);
  };

  private readonly onPointerLockChange = (): void => {
    const locked = this.input.isPointerLocked();
    if (!locked) {
      this.fixedInputActions.clear();
      if (this.playing && !this.runComplete && this.finishedRunTimeMs === null) {
        this.pauseRunTimer();
      }
      this.playing = false;
      this.multiplayer.setCombatReady(false);
      this.combatAim.cancelScope(performance.now());
      this.viewmodelRenderer.clearPresentationTransient();
      this.viewmodel.cancelInspect();
      this.knifeAudio.stopAll();
      this.menu?.setVisible(true);
      this.setCrosshairVisible(false);
      return;
    }
    if (this.loadedMap !== null && !this.runComplete && this.finishedRunTimeMs === null) {
      this.resumeRunTimer();
    }
    this.playing = this.loadedMap !== null && !this.runComplete;
    this.multiplayer.setCombatReady(this.playing);
    void this.prepareCombatAudio(true);
    if (this.combatEnabled && this.localAlive && isMeleeWeapon(this.weapon.getActive())) {
      this.viewmodel.equip(this.weapon.getActive());
    }
    this.menu?.setVisible(false);
    this.setCrosshairVisible(this.playing && this.debugCameraMode === 'firstPerson');
  };

  private readonly onPointerLockError = (): void => {
    if (!this.loadedMap || this.input.isPointerLocked()) {
      return;
    }
    this.playing = false;
    this.menu?.setVisible(true);
    this.setCrosshairVisible(false);
    this.showStatus('Cursor lock was blocked. Press Esc again or click Play.');
  };

  private readonly onGlobalKeyDown = (event: KeyboardEvent): void => {
    if (event.code !== 'Escape') {
      return;
    }
    if (this.input.isPointerLocked()) {
      // Do not rely on the browser's implicit Escape default: automated native
      // input and some kiosk shells suppress it. Explicitly release the same
      // pointer lock a normal player entered, then pointerlockchange opens menu.
      event.preventDefault();
      document.exitPointerLock();
      return;
    }
    if (!this.loadedMap || this.runComplete || this.finishedRunTimeMs !== null) {
      return;
    }
    if (this.loadingOverlay.style.display !== 'none') {
      return;
    }
    if (this.runSubmitOverlay.style.display !== 'none') {
      return;
    }
    if (this.resumeToggleInFlight) {
      return;
    }

    event.preventDefault();
    this.resumeToggleInFlight = true;
    const mapId = this.loadedMap.entry.id;
    void this.tryResumeLoadedMap(
      mapId,
      'Could not lock cursor. Press Esc again or click Play to resume.',
      false,
    ).finally(() => {
      this.resumeToggleInFlight = false;
    });
  };

  private async tryResumeLoadedMap(
    mapId: string,
    lockFailureMessage: string,
    showResumedStatus = true,
  ): Promise<boolean> {
    if (
      !this.loadedMap
      || this.loadedMap.entry.id !== mapId
      || this.runComplete
      || this.finishedRunTimeMs !== null
      || this.input.isPointerLocked()
    ) {
      return false;
    }

    this.hideLoadingOverlay();
    this.hideRunSubmitOverlay();
    this.debugCameraMode = 'firstPerson';
    this.freecamInitialized = false;
    if (this.combatEnabled) {
      this.resetLocalCombatState();
    }
    const lockAcquired = await this.input.requestPointerLock();
    if (!lockAcquired) {
      this.playing = false;
      this.multiplayer.setCombatReady(false);
      this.menu?.setVisible(true);
      this.setCrosshairVisible(false);
      this.showStatus(lockFailureMessage);
      return true;
    }
    if (this.selectedMapId !== mapId) {
      // another map was picked in the menu, but Esc resumes the loaded one: join its room, not the pick's
      this.selectMap(mapId);
      this.menu?.setMaps(this.getMapEntries(), mapId);
    }

    if (this.combatEnabled) {
      this.startRunTimer();
    } else {
      this.resumeRunTimer();
    }
    this.menu?.setVisible(false);
    this.playing = true;
    this.multiplayer.setCombatReady(true);
    this.syncMultiplayerIdentity();
    if (this.combatEnabled) {
      this.updateWeaponViewmodel(this.weapon.getActive());
    }
    this.setCrosshairVisible(true);
    if (showResumedStatus) {
      this.showStatus(this.combatEnabled ? 'Combat restarted' : 'Resumed');
    }
    this.showRoomFullNoticeIfPlaying();
    return true;
  }

  private pauseRunTimer(): void {
    if (this.runPauseStartedAtMs !== null || this.runStartTimeMs <= 0 || this.finishedRunTimeMs !== null) {
      return;
    }
    this.runPauseStartedAtMs = performance.now();
    this.updateTimerHud();
  }

  private resumeRunTimer(): void {
    if (this.runPauseStartedAtMs === null || this.runStartTimeMs <= 0 || this.finishedRunTimeMs !== null) {
      return;
    }
    const pausedDuration = Math.max(0, performance.now() - this.runPauseStartedAtMs);
    this.runPauseStartedAtMs = null;
    this.runStartTimeMs += pausedDuration;
    this.updateTimerHud();
  }

  private getCurrentRunTimeMs(): number {
    if (this.finishedRunTimeMs !== null) {
      return this.finishedRunTimeMs;
    }
    if (this.surf.isTimed) {
      return this.surf.elapsedMs();
    }
    const nowMs = this.runPauseStartedAtMs ?? performance.now();
    return Math.max(0, nowMs - this.runStartTimeMs);
  }

  // --- v2 ui + audio wiring ------------------------------------------------

  /** everything the hud, crosshair and sound engine take from settings */
  private applyUiSettings(settings: GameSettings): void {
    this.hud.setVisible(settings.showMovementDebug);
    this.gameHud.applySettings(settings);
    this.gameHud.setVerticalFov(settings.worldFov);
    this.combatHud?.setHudEnabled(settings.showHud);
    this.audio.setVolumes({
      master: settings.masterVolume,
      effects: settings.effectsVolume,
      ui: settings.uiVolume,
    });
  }

  private toggleMovementDebug(): void {
    const next = { ...this.settings, showMovementDebug: !this.settings.showMovementDebug };
    this.applySettings(next);
    this.menu?.updateSettings(next);
    this.showStatus(next.showMovementDebug ? 'Movement debug on (F3)' : 'Movement debug off (F3)', 1200);
  }

  /**
   * Layers hud and audio feedback on top of the transport handlers that init
   * and setupCombat installed. Call once, after setupCombat.
   */
  private wireUiEvents(): void {
    const onSnapshot = this.multiplayer.onSnapshot;
    this.multiplayer.onSnapshot = (snapshot) => {
      onSnapshot?.(snapshot);
      if (snapshot.mapId === this.selectedMapId) {
        this.gameHud.setPlayers(snapshot.players, this.multiplayer.getLocalId());
      }
    };
    const onDeath = this.multiplayer.onDeath;
    this.multiplayer.onDeath = (event) => {
      onDeath?.(event);
      this.handleDeathFeedback(event);
    };
    const onHit = this.multiplayer.onHit;
    this.multiplayer.onHit = (event) => {
      onHit?.(event);
      this.handleHitFeedback(event);
    };
    const onShot = this.multiplayer.onShot;
    this.multiplayer.onShot = (event) => {
      onShot?.(event);
      this.handleShotFeedback(event);
    };
    this.syncHudKnifeName();
  }

  private updateUiFrame(frameDt: number, nowMs: number, debug: MovementDebugState): void {
    const live = this.playing && (!this.combatEnabled || this.localAlive);
    let jumped = false;
    if (live) {
      const events = this.movementAudio.update(
        { grounded: debug.grounded, surfing: debug.surfing, velocity: debug.velocity, position: debug.feetPosition },
        frameDt,
      );
      for (const event of events) {
        if (event.kind === 'footstep') {
          this.foley.play('footstep', { intensity: event.intensity, variant: event.foot });
        } else if (event.kind === 'jump') {
          jumped = true;
          this.foley.play('jump');
        } else {
          this.foley.play('land', { intensity: event.intensity, volume: event.withJump ? 0.7 : 1 });
        }
      }
      const { x, y, z } = debug.velocity;
      this.windRush.update(Math.hypot(x, y, z), debug.grounded);
    } else {
      this.movementAudio.reset();
      this.windRush.update(0, true);
    }

    this.gameHud.setPlaying(this.playing);
    this.gameHud.setSpread(this.crosshairSpreadRad);
    this.gameHud.update({
      nowMs,
      frameMs: frameDt * 1000,
      speed: debug.speed,
      grounded: debug.grounded,
      jumped,
      strafeStats: this.movement.getStrafeStats(),
      pingMs: this.multiplayer.getPingMs?.() ?? null,
    });
    // timed maps use the tick timer hud from src/ui/surf instead
    this.gameHud.setTimedRun(this.surf.isTimed);
    this.gameHud.setRunTimerVisible(this.playing && this.runTimerAllowed && this.settings.showHud && !this.surf.isTimed);
    this.updateRadar(nowMs);

    this.worldCamera.getWorldDirection(this.listenerForward);
    this.listenerUp.set(0, 1, 0).applyQuaternion(this.worldCamera.quaternion);
    this.audio.setListener(this.worldCamera.position, this.listenerForward, this.listenerUp);
  }

  /** arena plan with the players in view on it, the line of sight check keeps it honest */
  private updateRadar(nowMs: number): void {
    const radar = this.gameHud.radar;
    radar.setVisible(radar.hasPlan() && this.playing && this.localAlive && this.settings.showHud && this.settings.showRadar);
    const eye = this.movement.getCameraPosition();
    const forward = this.movement.getForwardVector();
    radar.update({
      nowMs,
      position: eye,
      yawRad: this.movement.getYawRad(),
      targets: this.backstabTargets,
      canSee: ({ position: [x, y, z] }) => {
        const chest = this.radarScratch.set(x, y + 1.2, z);
        const ahead = (x - eye.x) * forward.x + (chest.y - eye.y) * forward.y + (z - eye.z) * forward.z;
        if (ahead < chest.distanceTo(eye) * RADAR_VIEW_COS) return false;
        return !this.collisionWorld.segmentIntersectsGeometry(eye, chest);
      },
    });
  }


  private onUiMapActivated(map: LoadedMap): void {
    const hasFinish = this.goalPad !== null || Number.isFinite(this.finishTargetY);
    this.runTimerAllowed = showsRunTimer(map.entry.id, hasFinish);
    this.gameHud.setMap(map.entry.id, map.entry.name);
    const arena = this.combatEnabled && mapTypeFromId(map.entry.id) === 'aim';
    this.gameHud.radar.setPlan(arena ? this.collisionWorld.getCollisionMesh()?.geometry ?? null : null);
    this.gameHud.resetScores();
    this.resetMovementFeedback();
  }

  /** after teleports: no landing thud, no stale jump chain */
  private resetMovementFeedback(): void {
    this.movementAudio.reset();
    this.gameHud.resetMovement();
    this.speedFeel.reset();
  }

  /** test hooks for the multiplayer smoke test, only with ?shot=...&qa=1 */
  private installQaHooks(): void {
    const qa = {
      state: () => ({
        localId: this.multiplayer.getLocalId(),
        name: this.localPlayerName,
        hosting: this.multiplayer.isHosting?.() ?? null,
        alive: this.localAlive,
        weapon: this.weapon.getActive(),
        ammo: this.weapon.getAmmo(),
        feet: this.movement.getFeetPosition().toArray(),
        players: this.remotePlayers.getDisplayedPlayers().map((p) => {
          const look = this.remotePlayers.getPlayerLook(p.id);
          return { id: p.id, pos: p.position.toArray(), look: look ? encodeLook(look) : null };
        }),
        look: this.playerCharacter?.wire() ?? null,
        health: this.lastLocalHealth,
        surf: this.surf.qaState(),
      }),
      playMap: (mapId: string) => this.startPlaySession(mapId),
      togglePvp: () => this.surf.togglePvp(performance.now() + 60_000),
      hostArena: () => {
        const sim = (this.multiplayer as unknown as { hostSim?: { arena: { players: Map<string, Record<string, unknown>> } } }).hostSim;
        if (!sim) return null;
        return [...sim.arena.players.values()].map((p) => ({
          id: p.id,
          pvp: p.pvp,
          feet: (p.feet as Vector3).toArray().map((v) => Math.round(v * 10) / 10),
          protectedMs: Math.max(0, Number(p.spawnProtectedUntilMs) - Date.now()),
          history: (p.positionHistory as unknown[]).length,
          weapon: (p.weapon as { getActive?: () => string }).getActive?.(),
        }));
      },
      restartRun: () => this.resetToSpawn('Run restarted', true),
      // what the menu's restart run does after a finish, minus the pointer lock
      playAgain: () => {
        this.hideRunSubmitOverlay();
        this.resetToSpawn(null, true);
        this.playing = true;
        this.multiplayer.setCombatReady(true);
      },
      nameplates: () => Array.from(document.querySelectorAll('.surf-nameplate:not([hidden])')).map((el) => el.textContent ?? ''),
      roomBoardText: () => document.querySelector('.surf-room-board')?.textContent ?? null,
      pvpBadgeText: () => document.querySelector('.surf-pvp')?.textContent ?? null,
      timerText: () => document.querySelector('.surf-timer')?.textContent ?? null,
      equip: (id: WeaponId) => this.equipCombatWeapon(id),
      setLook: (wire: string) => {
        const look = decodeLook(wire);
        if (look) this.playerCharacter?.wearForTest(look);
        return look !== null;
      },
      teleport: (x: number, y: number, z: number, yawDeg: number) => this.movement.reset(new Vector3(x, y, z), yawDeg),
      view: (yawDeg: number, pitchDeg: number) => this.movement.setView((yawDeg * Math.PI) / 180, (pitchDeg * Math.PI) / 180),
      launch: (x: number, y: number, z: number) => this.movement.setVelocity(new Vector3(x, y, z)),
      move: (forwardMove: number, sideMove: number, jump = false) => {
        this.qaMove = forwardMove === 0 && sideMove === 0 && !jump ? null : { forwardMove, sideMove, jumpHeld: jump, jumpPressed: jump };
      },
      aimAt: (id: string) => {
        const target = this.remotePlayers.getDisplayedPlayers().find((p) => p.id === id);
        if (!target) return false;
        const eye = this.movement.getCameraPosition();
        const d = target.position.clone().add(new Vector3(0, 1.3, 0)).sub(eye);
        const yaw = Math.atan2(-d.x, -d.z);
        const pitch = Math.atan2(d.y, Math.hypot(d.x, d.z));
        this.movement.setView(yaw, pitch);
        return true;
      },
      fire: () => {
        const now = performance.now();
        if (isMeleeWeapon(this.weapon.getActive())) this.attackCombatKnife('primary', now);
        else this.fireCombatWeapon(now);
      },
      stab: () => this.attackCombatKnife('secondary', performance.now()),
      scope: () => this.combatAim.toggleScope(performance.now(), { reloading: this.weapon.isReloading(performance.now()), alive: this.localAlive }),
      scoped: () => this.combatAim.isScoped(),
      canSee: (id: string) => {
        const target = this.remotePlayers.getDisplayedPlayers().find((p) => p.id === id);
        if (!target) return false;
        const eye = this.movement.getCameraPosition();
        return !this.collisionWorld.segmentIntersectsGeometry(eye, target.position.clone().add(new Vector3(0, 1.3, 0)));
      },
      // pins the effects clock this long after now, so screenshots catch a round in flight
      freezeEffects: (delayMs: number | null) => {
        const shotAt = this.combatEffects?.getLastLocalShotMs() ?? performance.now();
        this.effectsFreezeAtMs = delayMs === null ? null : shotAt + delayMs;
      },
      scoreboardText: () => document.querySelector('.hud-scoreboard')?.textContent ?? null,
      killfeedLines: () => Array.from(document.querySelectorAll('.combat-killfeed-line')).map((el) => el.textContent ?? ''),
    };
    (window as unknown as { __qa?: unknown }).__qa = qa;
  }

  /** screen pixel ratio (capped by the preset) x the resolution scale setting x the adaptive scale */
  private applyRenderScale(): void {
    const adaptive = this.settings.adaptiveResolution ? this.adaptiveResolution.getScale() : 1;
    const density = this.renderDensity();
    // a scale over 1 supersamples, up to 3 drawing buffer pixels per css pixel
    const ratio = this.shot?.pixelRatio ?? Math.min(3, Math.round(density * adaptive * 100) / 100);
    const preset = this.pipelinePreset(density);
    if (preset !== this.pipeline.getPreset()) this.pipeline.setPreset(preset);
    if (Math.abs(ratio - this.renderer.getPixelRatio()) < 1e-3) {
      this.syncPipelineSize();
      return;
    }
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.syncPipelineSize();
  }

  private syncPipelineSize(): void {
    const size = this.renderer.getDrawingBufferSize(new Vector2());
    this.pipeline.setSize(size.x, size.y);
    this.combatEffects?.setResolution(size.x, size.y);
    this.airStreaks.setResolution(size.x, size.y);
  }

  /** drawing buffer pixels per css pixel before adaptive resolution: the screen's (capped) x the scale setting */
  private renderDensity(): number {
    if (this.shot?.pixelRatio) return this.shot.pixelRatio;
    return Math.min(this.shot?.dpr ?? (window.devicePixelRatio || 1), 2, this.quality.maxPixelRatio) * this.settings.renderScale;
  }

  /**
   * the preset as the pipeline runs it. on a dense screen (retina) the msaa
   * resolve about halves the frame rate (measured on an m5 at 2880x1800) and the
   * small pixels hide the edges anyway, so high takes fxaa and ultra 4x there
   * unless the player picked an anti-aliasing mode. `density` leaves the
   * adaptive scale out so a resolution drop can't bring the msaa back.
   */
  private pipelinePreset(density: number): QualityPreset {
    const q = this.quality;
    if (q.msaa === 0 || density < 1.75 || this.settings.graphics.antiAliasing !== 'preset') return q;
    const msaa = q.level === 'ultra' ? Math.min(q.msaa, 4) : 0;
    if (msaa === q.msaa) return q;
    if (this.densePreset?.base !== q) this.densePreset = { base: q, preset: { ...q, msaa, fxaa: msaa === 0 } };
    return this.densePreset.preset;
  }

  /** where a local tracer starts: about a metre out of the barrel, so the streak leaves it on screen */
  private localTracerOrigin(): Vector3 | null {
    const muzzle = this.viewmodel.getGunSocketPosition('muzzle', this.muzzleScratch);
    return muzzle && this.drawnInWorld(muzzle, 0.9);
  }

  /**
   * the world point that covers `point` of the viewmodel on screen, `depthM` in
   * front of the eye. the two cameras have their own fov, so the same position
   * sits elsewhere on screen in the other one. null when it is off screen
   */
  private drawnInWorld(point: Vector3, depthM: number): Vector3 | null {
    const vmCamera = this.viewmodelRenderer.camera;
    vmCamera.updateMatrixWorld();
    this.worldCamera.updateMatrixWorld();
    const ndc = this.tracerScratch.copy(point).project(vmCamera);
    if (!Number.isFinite(ndc.x + ndc.y) || Math.abs(ndc.x) > 1.2 || Math.abs(ndc.y) > 1.2) return null;
    const eye = this.worldCamera.position;
    const through = ndc.setZ(0.5).unproject(this.worldCamera).sub(eye).normalize();
    const forward = this.worldCamera.getWorldDirection(this.tracerForward);
    return eye.clone().addScaledVector(through, depthM / Math.max(0.3, through.dot(forward)));
  }

  /** 1 in the sun, 0 in shadow (maps with a sky), for lighting impact dust and smoke */
  private sunVisibilityAt(point: Vector3): number {
    const env = this.mapEnvironment.getResolved();
    if (!env.sky || !this.loadedMap) return 1;
    return this.collisionWorld.raycastGeometry(point, env.sunDirection, 600) ? 0 : 1;
  }

  /** the shot lights the gloves and receiver, and the walls around the muzzle */
  private flashMuzzleLights(weapon: GunId, nowMs: number): void {
    const muzzle = this.viewmodel.getGunSocketPosition('muzzle', this.muzzleScratch);
    if (!muzzle) return;
    this.viewmodelRenderer.flashAt(muzzle, weapon === 'awp' ? 0xffd9a0 : 0xffb870, weapon === 'awp' ? 7 : 5);
    // half a metre out, so the light stays on this side of a wall the player leans on
    const lamp = this.drawnInWorld(muzzle, 0.5);
    if (lamp) this.muzzleLight?.flash(lamp, weapon, nowMs);
  }

  /** throws the spent case out of the port, to the right of the gun and along with the player */
  private ejectCasing(): void {
    const weapon = this.weapon.getActive();
    if (!this.playing || !this.localAlive || isMeleeWeapon(weapon)) return;
    const port = this.viewmodel.getGunSocketPosition('eject', this.muzzleScratch);
    if (!port) return;
    const vmCamera = this.viewmodelRenderer.camera;
    const depth = -this.tracerScratch.copy(port).applyMatrix4(vmCamera.matrixWorldInverse).z;
    // the world camera has a wider lens: this much nearer, the case is as big on screen as the gun it leaves
    const lens = Math.tan(MathUtils.degToRad(vmCamera.fov / 2)) / Math.tan(MathUtils.degToRad(this.worldCamera.fov / 2));
    const from = this.drawnInWorld(port, Math.max(0.15, depth * lens));
    if (!from) return;
    const [rx, ry, rz, , ux, uy, uz] = this.worldCamera.matrixWorld.elements;
    const right = 1.8 + Math.random() * 0.5;
    const up = 1.1 + Math.random() * 0.4;
    const back = 0.15 + Math.random() * 0.25;
    const bore = this.worldCamera.getWorldDirection(this.tracerForward);
    const velocity = this.tracerScratch.copy(this.movement.getVelocity());
    velocity.x += rx * right + ux * up - bore.x * back;
    velocity.y += ry * right + uy * up - bore.y * back;
    velocity.z += rz * right + uz * up - bore.z * back;
    this.shellCasings?.eject(weapon, from, velocity, bore, performance.now());
  }

  /** picks the preset from the setting (or the gpu on auto) and pushes it everywhere */
  private applyQuality(): void {
    const setting = this.shot?.quality ?? this.settings.graphicsQuality;
    const level = setting === 'auto' ? this.autoFallback ?? setting : setting;
    const next = resolveQuality(level, readRendererName(this.renderer), this.settings.graphics);
    const changed = presetKey(next) !== presetKey(this.quality);
    this.quality = next;
    this.pipeline.setPreset(this.pipelinePreset(this.renderDensity()));
    this.mapEnvironment.setQuality(next);
    this.combatEffects?.setQuality(next);
    this.muzzleLight?.setEnabled(next.level !== 'low');
    this.airStreaks.setDensity(next.effectDensity);
    this.viewmodelRenderer.setQuality(next);
    // characters switch to their lighter lods sooner on the lighter presets (a dev ?chardetail wins)
    if (!parseDevCharacters(window.location.search)?.detail) setCharacterDetail(next.level === 'ultra' ? 'high' : next.level);
    if (changed && this.autoFallback === null) {
      this.adaptiveResolution.reset();
    }
    this.applyRenderScale();
  }

  private maybeFallBackFromAuto(): void {
    const auto = (this.shot?.quality ?? this.settings.graphicsQuality) === 'auto';
    if (!auto) return;
    const fallback = autoFallbackQuality(this.quality.level, this.adaptiveResolution.getScale());
    if (!fallback) return;
    this.autoFallback = fallback;
    this.applyQuality();
  }

  private async runShot(shot: ShotRequest): Promise<void> {
    // dev and preview builds only (shot mode is gated): lets capture tools inspect the live rig
    (window as unknown as { __viewmodel?: ViewmodelSystem }).__viewmodel = this.viewmodel;
    // dev and preview only (shot mode is), for poking at the render state from devtools
    (window as unknown as { __webstrafe?: unknown }).__webstrafe = {
      scene: this.worldScene,
      camera: this.worldCamera,
      viewmodelScene: this.viewmodelRenderer.scene,
      viewmodelCamera: this.viewmodelRenderer.camera,
      renderer: this.renderer,
      pipeline: this.pipeline,
      environment: this.mapEnvironment,
      remotePlayers: this.remotePlayers,
    };
    if (shot.time) this.viewmodel.setClockOverride(shot.time);
    if (shot.knife) this.viewmodel.setKnife(shot.knife as KnifeId);
    await this.viewmodel.load();
    await this.startPlaySession(shot.mapId);
    if (shot.weapon && this.combatEnabled) {
      this.equipCombatWeapon(shot.weapon);
    } else if (shot.weapon) {
      this.viewmodel.equip(shot.weapon);
    }
    if (shot.position || shot.yawDeg !== null) {
      const pos = shot.position
        ? new Vector3(...shot.position)
        : this.movement.getFeetPosition().clone();
      this.movement.reset(pos, shot.yawDeg ?? 0);
    }
    if (shot.yawDeg !== null || shot.pitchDeg !== null) {
      this.movement.setView(
        ((shot.yawDeg ?? 0) * Math.PI) / 180,
        ((shot.pitchDeg ?? 0) * Math.PI) / 180,
      );
    }
    if (shot.camera) {
      this.debugCameraMode = 'freecam';
      this.freecamPosition.set(...shot.camera);
      this.freecamInitialized = true;
    }
    if (!shot.hud) {
      this.container.classList.add('shot-no-hud');
    }
    if (shot.pixelRatio) {
      this.applyRenderScale();
    }
    if (shot.scope > 0 && this.combatEnabled) {
      for (let i = 0; i < shot.scope; i += 1) {
        this.combatAim.toggleScope(performance.now() + i * 100, { reloading: false, alive: true });
      }
    }
    await this.spawnDevCharacters();
    await this.viewmodel.armsReady();
    this.viewmodel.seek(shot.clip as ViewAction, shot.t);
    // tools: scrub clips in one page load (filmstrips)
    (window as unknown as { __vmSeek?: (clip: string, t: number) => void }).__vmSeek = (clip, t) => this.viewmodel.seek(clip as ViewAction, t);
    (window as unknown as { __vmProbe?: () => unknown }).__vmProbe = () => this.viewmodel.probe(this.viewmodelRenderer.camera);
    (window as unknown as { __vmSetPose?: (name: string, g: number[], b: number[], s: number[], pole?: number[]) => void }).__vmSetPose =
      (name, g, b, s, pole) => this.viewmodel.debugSetKnifePose(name, g, b, s, pole);
    (window as unknown as { __vmSetHand?: (name: string, f: number[], k: number[], b: number[], pole?: number[]) => void }).__vmSetHand =
      (name, f, k, b, pole) => this.viewmodel.debugSetHandPose(name, f, k, b, pole);
    (window as unknown as { __vmSetLeft?: (f: number[] | null, k?: number[], b?: number[], pole?: number[], open?: number) => void }).__vmSetLeft =
      (f, k, b, pole, open) => this.viewmodel.debugSetLeftFist(f, k, b, pole, open);
    (window as unknown as { __vmHideLeft?: (hidden: boolean) => void }).__vmHideLeft = (hidden) => this.viewmodel.debugHideLeft(hidden);
    (window as unknown as { __vmFov?: (fov: number) => void }).__vmFov = (fov) => this.viewmodelRenderer.setFov(fov);
    // tools: the viewmodel's silhouette (1 = arm or knife), rows top to bottom
    let maskTarget: WebGLRenderTarget | null = null;
    const maskBits = (w: number, h: number): Uint8Array => {
      if (!maskTarget || maskTarget.width !== w || maskTarget.height !== h) {
        maskTarget?.dispose();
        maskTarget = new WebGLRenderTarget(w, h);
      }
      const vm = this.viewmodelRenderer;
      const background = vm.scene.background;
      const clearColor = this.renderer.getClearColor(new Color());
      const clearAlpha = this.renderer.getClearAlpha();
      vm.scene.background = null;
      this.renderer.setRenderTarget(maskTarget);
      this.renderer.setClearColor(0x000000, 0);
      this.renderer.clear();
      this.renderer.render(vm.scene, vm.camera);
      const px = new Uint8Array(w * h * 4);
      this.renderer.readRenderTargetPixels(maskTarget, 0, 0, w, h, px);
      this.renderer.setRenderTarget(null);
      this.renderer.setClearColor(clearColor, clearAlpha);
      vm.scene.background = background;
      const out = new Uint8Array(w * h);
      for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) out[y * w + x] = px[((h - 1 - y) * w + x) * 4 + 3] > 0 ? 1 : 0;
      }
      return out;
    };
    (window as unknown as { __vmMaskBits?: (w: number, h: number) => Uint8Array }).__vmMaskBits = maskBits;
    (window as unknown as { __vmKnifeBits?: (w: number, h: number) => Uint8Array }).__vmKnifeBits = (w, h) => {
      this.viewmodel.debugShowParts('all', false);
      const knife = maskBits(w, h);
      this.viewmodel.debugShowParts('all', true);
      return knife;
    };
    // tools: 3 where the blade steel shows, 2 the rest of the knife, 1 the arms, 0 nothing
    (window as unknown as { __vmPartBits?: (w: number, h: number) => Uint8Array }).__vmPartBits = (w, h) => {
      this.viewmodel.debugShowParts('blade', false);
      const blade = maskBits(w, h).slice();
      this.viewmodel.debugShowParts('all', false);
      const knife = maskBits(w, h).slice();
      this.viewmodel.debugShowParts('none', true);
      const arms = maskBits(w, h);
      this.viewmodel.debugShowParts('all', true);
      for (let i = 0; i < arms.length; i += 1) arms[i] = blade[i] ? 3 : knife[i] ? 2 : arms[i];
      return arms;
    };
    (window as unknown as { __vmMask?: (w: number, h: number) => string }).__vmMask = (w, h) => maskBits(w, h).join('');
    if (shot.gripCheck) {
      // imported on demand: capture tooling stays out of the player bundle
      const { runGripCheck } = await import('../viewmodel/gripCheckRun');
      (window as unknown as { __gripReport?: unknown }).__gripReport = await runGripCheck(this.viewmodel, shot.gripStep);
      (window as unknown as { __shotReady?: boolean }).__shotReady = true;
      return;
    }
    if (shot.qa) {
      this.installQaHooks();
      this.viewmodel.setPaused(false);
      (window as unknown as { __shotReady?: boolean }).__shotReady = true;
      return;
    }
    if (shot.perfSeconds > 0) {
      this.renderer.info.autoReset = false;
      this.viewmodel.setLoopAction(shot.clip !== 'idle');
      const perf = new FramePerf(shot.perfSeconds * 1000);
      this.framePerf = perf;
      while (!perf.done) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      this.framePerf = null;
      this.renderer.info.autoReset = true;
      const size = this.renderer.getDrawingBufferSize(new Vector2());
      (window as unknown as { __perfResult?: unknown }).__perfResult = perf.result(this.renderer.getPixelRatio(), [size.x, size.y]);
    } else {
      this.viewmodel.setPaused(true);
    }
    // let the map, lightmaps and a few frames settle before the capture
    await new Promise((resolve) => setTimeout(resolve, 1500));
    if (shot.hudDemo) {
      // imported on demand: capture tooling stays out of the player bundle
      const { runHudDemo } = await import('../ui/hud/hudDemo');
      runHudDemo({ variant: shot.hudDemo, gameHud: this.gameHud, combatHud: this.combatHud, killFeed: this.killFeed, localId: this.multiplayer.getLocalId(), localName: this.localPlayerName });
    }
    const info = this.renderer.info.render;
    (window as unknown as { __shotInfo?: unknown }).__shotInfo = { calls: info.calls, triangles: info.triangles };
    (window as unknown as { __shotReady?: boolean }).__shotReady = true;
  }

  /** dev/preview only: ?chars=n lines up armored characters for perf and screenshots */
  private async spawnDevCharacters(): Promise<void> {
    const request = parseDevCharacters(window.location.search);
    if (!request) return;
    if (request.detail) setCharacterDetail(request.detail);
    const library = await loadCharacterLibrary();
    await Promise.all(BODIES.map((body) => this.remotePlayers.prepareBody(body)));
    const eye = this.movement.getCameraPosition();
    const rows = devCharacterRows(request, eye, this.movement.getFeetPosition().y, this.movement.getYawRad(), library);
    this.remotePlayers.applySnapshot(rows, null);
    if (request.thirdPerson) this.debugCameraMode = 'thirdPerson';
  }

  /** tells other players which knife (and finish) we hold */
  private syncCosmetics(): void {
    const { finishId, wear, seed } = this.knifeSelection;
    this.multiplayer?.setCosmetics?.({
      knife: { id: this.viewmodel.getKnife(), finish: finishId, wear, seed },
      ...(this.playerCharacter ? { armor: lookToArmor(this.playerCharacter.look) } : {}),
    });
  }

  /** sounds for viewmodel clip events GunAudio doesn't already schedule */
  private playViewmodelEvent(name: string): void {
    switch (name) {
      case 'eject':
        this.ejectCasing();
        break;
      case 'sound:slide_back':
        this.foley.play('slideBack');
        break;
      case 'sound:slide_forward':
        this.foley.play('slideForward');
        break;
      case 'sound:bolt_up':
        this.foley.play('boltUp');
        break;
      case 'sound:bolt_back':
        this.foley.play('boltBack');
        break;
      case 'sound:bolt_forward':
        this.foley.play('boltForward');
        break;
      case 'sound:bolt_down':
        this.foley.play('boltDown');
        break;
      case 'sound:knife_draw':
        this.knifeAudio.playHandling('knifeDeploy', this.viewmodel.getKnife());
        break;
      case 'sound:knife_open':
        this.knifeAudio.playHandling('knifeOpen', this.viewmodel.getKnife());
        break;
      case 'sound:knife_close':
        this.knifeAudio.playHandling('knifeClose', this.viewmodel.getKnife());
        break;
      case 'sound:knife_cloth':
        this.knifeAudio.playHandling('knifeCloth', this.viewmodel.getKnife());
        break;
      case 'sound:knife_spin':
      case 'sound:knife_toss':
        this.knifeAudio.playHandling('knifeFlick', this.viewmodel.getKnife());
        break;
      case 'sound:knife_catch':
        this.knifeAudio.playHandling('knifeCatch', this.viewmodel.getKnife());
        break;
      case 'sound:katana_draw':
        this.audio.play('katanaDraw');
        break;
      case 'sound:katana_flourish':
        this.audio.play('katanaSwing', { volume: 0.4 });
        break;
      default:
        break;
    }
  }

  private syncHudKnifeName(): void {
    this.combatHud?.setKnifeName(getKnife(this.viewmodel.getKnife()).name);
  }

  private handleDeathFeedback(event: DeathEvent): void {
    this.gameHud.recordDeath(event);
    const localId = this.multiplayer.getLocalId();
    if (!localId || event.victimId !== localId) {
      return;
    }
    const bySelf = event.killerId === localId || !event.killerId;
    this.combatHud?.setDeathInfo(
      {
        killerName: this.remotePlayerNames.get(event.killerId) ?? 'Player',
        weaponId: event.weaponId,
        headshot: event.headshot,
        bySelf,
      },
      performance.now() + RESPAWN_DELAY_MS,
    );
  }

  private handleHitFeedback(event: HitEvent): void {
    const localId = this.multiplayer.getLocalId();
    if (isMeleeWeapon(event.weaponId as WeaponId)) {
      const katana = event.weaponId === 'katana';
      const heavy = event.damage >= meleeStats(event.weaponId as MeleeWeaponId).damage.primaryBackstab;
      const sound = heavy ? 'backstab' : katana ? 'katanaHit' : 'knifeHitFlesh';
      const knifeSound = heavy ? 'backstab' : 'knifeHitFlesh';
      if (event.shooterId === localId) {
        if (katana) this.audio.play(sound);
        else this.knifeAudio.playImpact(knifeSound, 1, undefined, this.knifeHitDelay());
      } else if (event.targetId === localId) {
        if (katana) this.audio.play(sound, { volume: 0.8 });
        else this.knifeAudio.playImpact(knifeSound, 0.8);
      } else {
        const at = this.remoteChestPosition(event.targetId);
        if (at) {
          if (katana) this.audio.playAt(sound, at);
          else this.knifeAudio.playImpact(knifeSound, 1, at);
        }
      }
    }
    if (!localId || event.targetId !== localId || event.shooterId === localId) {
      return;
    }
    // firearm hits already got a precise arc from the shot event just before
    if (!isMeleeWeapon(event.weaponId as WeaponId) && performance.now() - this.lastShotDirectionAtMs < 150) {
      return;
    }
    const attacker = this.remoteChestPosition(event.shooterId);
    this.combatHud?.flashDamageDirection(
      attacker ? damageDirection(this.movement.getFeetPosition(), this.movement.getYawRad(), attacker) : null,
    );
  }

  private handleShotFeedback(event: ShotEvent): void {
    const localId = this.multiplayer.getLocalId();
    if (event.playerId === localId) {
      return;
    }
    if (event.weaponId === 'deagle' || event.weaponId === 'awp') {
      this.gunAudio.shotAt(event.weaponId, event.origin);
    }
    if (localId && event.targetId === localId && (event.result === 'hit' || event.result === 'kill')) {
      this.lastShotDirectionAtMs = performance.now();
      this.combatHud?.flashDamageDirection(
        damageDirection(this.movement.getFeetPosition(), this.movement.getYawRad(), event.origin),
      );
    }
  }

  private remoteChestPosition(playerId: string): [number, number, number] | null {
    const target = this.backstabTargets.find((candidate) => candidate.id === playerId);
    if (!target) {
      return null;
    }
    return [target.position[0], target.position[1] + 1.2, target.position[2]];
  }

  private knifeContactTime(kind: 'primary' | 'secondary'): number {
    const action = this.viewmodel.getPresentationState().action;
    return knifeAttackContactTime(getKnife(this.viewmodel.getKnife()),
      kind === 'primary' ? 'slashA' : action === 'backstab' ? 'backstab' : 'stab');
  }

  private knifeHitDelay(): number {
    const { active, action } = this.viewmodel.getPresentationState();
    if (active !== 'knife' || (action !== 'slashA' && action !== 'slashB' && action !== 'stab' && action !== 'backstab')) return 0;
    return Math.max(0, knifeAttackContactTime(getKnife(this.viewmodel.getKnife()), action) - this.viewmodel.getActionTime());
  }

  /** clink when a local swing reaches world geometry and no player is in the way */
  private playKnifeWallHit(kind: 'primary' | 'secondary'): void {
    if (!this.playing || !this.loadedMap || (this.combatEnabled && !this.localAlive)) {
      return;
    }
    const origin = this.getDrawnEye();
    const forward = this.movement.getForwardVector();
    const held = this.weapon.getActive();
    const reach = meleeStats(isMeleeWeapon(held) ? held : 'knife').range[kind] + 0.35;
    const hit = this.collisionWorld.raycastGeometry(origin, forward, reach);
    if (!hit) {
      return;
    }
    const playerInWay = this.backstabTargets.some((target) => {
      if (!target.alive) {
        return false;
      }
      const dx = target.position[0] - origin.x;
      const dz = target.position[2] - origin.z;
      const distance = Math.hypot(dx, dz);
      return distance < hit.distance + 0.5 && (dx * forward.x + dz * forward.z) / Math.max(distance, 1e-3) > 0.7;
    });
    if (!playerInWay) {
      const delay = held === 'katana' ? (kind === 'primary' ? 0.09 : 0.16) : this.knifeContactTime(kind);
      if (held === 'katana') this.audio.playAt('knifeHitWall', hit.point, { delay });
      else this.knifeAudio.playImpact('knifeHitWall', 1, hit.point, delay);
    }
  }

  private maybeDryFire(weaponId: WeaponId, ammoRemaining: number, nowMs: number): void {
    if (isMeleeWeapon(weaponId) || ammoRemaining > 0 || nowMs - this.lastDryFireAtMs < 250) {
      return;
    }
    this.lastDryFireAtMs = nowMs;
    this.gunAudio.dryFire();
  }
}

export async function clearAllCustomMaps(): Promise<void> {
  const maps = await listCustomMaps();
  await Promise.all(maps.map((map) => deleteCustomMap(map.id)));
}

const PLAYER_NAME_STORAGE_KEY = 'webstrafe-player-name-v1';

function loadPlayerName(): string {
  try {
    const value = localStorage.getItem(PLAYER_NAME_STORAGE_KEY);
    if (!value) {
      return `Player_${Math.floor(Math.random() * 900 + 100)}`;
    }
    const cleaned = sanitizeLeaderboardName(value);
    return cleaned.length >= 2 ? cleaned : `Player_${Math.floor(Math.random() * 900 + 100)}`;
  } catch {
    return `Player_${Math.floor(Math.random() * 900 + 100)}`;
  }
}

function savePlayerName(name: string): void {
  try {
    localStorage.setItem(PLAYER_NAME_STORAGE_KEY, name);
  } catch {
    // storage blocked or full: the name still holds for this session
  }
}

function formatRunTime(totalMs: number): string {
  const clamped = Math.max(0, totalMs);
  const ms = Math.floor(clamped % 1000);
  const totalSeconds = Math.floor(clamped / 1000);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60);
  const minutePrefix = minutes > 0 ? `${minutes}:` : '';
  const secondText = minutes > 0 ? seconds.toString().padStart(2, '0') : seconds.toString();
  return `${minutePrefix}${secondText}.${ms.toString().padStart(3, '0')}`;
}
