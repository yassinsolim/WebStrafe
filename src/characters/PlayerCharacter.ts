import type { Scene, Vector3 } from 'three';
import type { AttackKind, PlayerModel } from '../network/types';
import type { MainMenu } from '../ui/MainMenu';
import { CustomizeScreen } from '../ui/customize/CustomizeScreen';
import { withBody } from '../ui/customize/customizeLogic';
import { loadCharacterBody } from './CharacterFactory';
import { LocalAvatar } from './LocalAvatar';
import { defaultLook, encodeLook, looksEqual, operatorTeam, type CharacterLook } from './look';
import { hasStoredLook, loadLook, saveLook } from './lookStore';
import { parseDevLook } from './devCharacters';
import type { SH9ProbeField } from '../world/sh9Probes';

export interface PlayerCharacterOptions {
  container: HTMLElement;
  worldScene: Scene;
  team: PlayerModel;
  /** the look changed for good (Done in the customize screen, or a team default swap) */
  onLookChanged: (look: CharacterLook) => void;
  /** first-person arms that wear the look */
  viewmodel?: { setArmsLook(look: CharacterLook, team: PlayerModel): void };
}

/**
 * the local player's character: the saved look, the customize screen, the
 * menu stage and the third-person avatar. GameApp talks to this one object.
 */
export class PlayerCharacter {
  private lookValue: CharacterLook;
  private team: PlayerModel;
  private screen: CustomizeScreen | null = null;
  /** Done was pressed: the look stays even when it couldn't be stored */
  /** Done was pressed: the look stays even when it couldn't be stored */
  private customized = false;
  private menu: MainMenu | null = null;
  private readonly avatar: LocalAvatar;

  constructor(private readonly options: PlayerCharacterOptions) {
    this.team = options.team;
    this.lookValue = parseDevLook(globalThis.location?.search ?? '', options.team) ?? loadLook(options.team);
    this.avatar = new LocalAvatar(this.lookValue, this.team);
    options.worldScene.add(this.avatar.root);
    options.viewmodel?.setArmsLook(this.lookValue, this.team);
    // start fetching the body it wears; the others can wait until someone wears them
    void loadCharacterBody(this.lookValue.skin);
  }

  get look(): CharacterLook {
    return this.lookValue;
  }

  /** the look as sent in join/presence */
  wire(): string {
    return encodeLook(this.lookValue);
  }

  attachMenu(menu: MainMenu): void {
    this.menu = menu;
    menu.setCharacterLook(this.lookValue);
  }

  /**
   * the player picked a side: an uncustomized one takes its default look, a saved
   * operator of the other side is swapped for this side's, and a look the player
   * customized for this session keeps its picked colours
   */
  setTeam(team: PlayerModel): void {
    let next = this.lookValue;
    if (this.customized || hasStoredLook()) {
      if (operatorTeam(next.skin, team) !== team) {
        next = withBody(next, defaultLook(team).skin);
        if (this.customized) {
          next = { ...next, primary: this.lookValue.primary, secondary: this.lookValue.secondary, accent: this.lookValue.accent, finish: this.lookValue.finish };
        }
      }
      saveLook(next);
    } else {
      next = loadLook(team);
    }
    const changed = !looksEqual(next, this.lookValue);
    if (team === this.team && !changed) return;
    this.team = team;
    this.apply(next, changed);
  }

  /** qa and tooling: wear a look now (not saved) and share it like Done would */
  wearForTest(look: CharacterLook): void {
    this.apply(look, true);
  }

  openCustomize(): void {
    this.screen ??= new CustomizeScreen(this.options.container, {
      onClose: (look, saved) => {
        this.menu?.setVisible(true);
        if (saved) {
          this.customized = true;
          this.apply(look, true);
        } else {
          this.menu?.setCharacterLook(this.lookValue);
        }
      },
    });
    // the screen is opaque; hiding the menu also pauses its 3d stage
    this.menu?.setVisible(false);
    this.screen.open(this.lookValue, this.team);
  }

  isCustomizing(): boolean {
    return this.screen?.isOpen() ?? false;
  }

  /** per frame: the avatar only shows when the camera is out of your head */
  update(dt: number, nowSec: number, feet: Vector3, yawRad: number, thirdPerson: boolean, pitchRad = 0, grounded?: boolean): void {
    this.avatar.update(dt, nowSec, feet, yawRad, thirdPerson, pitchRad, grounded);
  }

  /** the avatar swings the knife too (seen from the third person camera) */
  triggerAttack(kind: AttackKind): void {
    this.avatar.triggerAttack(kind);
  }

  setLightField(field: SH9ProbeField | null): void {
    this.avatar.lightField = field;
  }

  dispose(): void {
    this.screen?.dispose();
    this.avatar.dispose();
  }

  private apply(look: CharacterLook, notify: boolean): void {
    this.lookValue = look;
    this.avatar.setLook(look, this.team);
    this.menu?.setCharacterLook(look);
    this.options.viewmodel?.setArmsLook(look, this.team);
    if (notify) this.options.onLookChanged(look);
  }
}
