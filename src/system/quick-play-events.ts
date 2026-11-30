/**
 * my-version: Quick Play events (Slay the Spire style).
 *
 * In a Quick Play run some waves are an event instead of a fight: a short scene with
 * a few choices. Each choice either helps the team (heal, levels, an item, money) or
 * weakens the enemies of the next fights, usually at a cost. The wave is used up like
 * an item node on the battle path; `onDone` hands control back to the path flow.
 */
import BattleScene from "#app/battle-scene";
import { Phase } from "#app/phase";
import { Mode } from "#app/ui/ui";
import { PathNodeTypeFilter } from "#app/modifier/modifier-type";
import { SelectModifierPhase } from "#app/phases/select-modifier-phase";
import { LevelUpPhase } from "#app/phases/level-up-phase";
import { getLevelTotalExp } from "#app/data/exp";
import { PlayerPokemon } from "#app/field/pokemon";
import * as Utils from "#app/utils";

/** Enemy levels are multiplied by this in fights weakened by an event. */
export const QUICK_PLAY_WEAKEN_LEVEL_FACTOR = 0.8;
/** Chance that an eligible wave becomes an event. */
export const QUICK_PLAY_EVENT_CHANCE = 20;
/** Waves that must pass between two events. */
export const QUICK_PLAY_EVENT_MIN_GAP = 3;

interface EventChoice {
  label: string;
  /** Applies the choice. Returns the message to show, or null if the choice is not possible right now. */
  apply: () => string | null;
  /** When true, the player picks one item (no rerolls) after the message. */
  itemPick?: boolean;
}

interface QuickPlayEvent {
  title: string;
  text: string;
  choices: (scene: BattleScene) => EventChoice[];
}

const party = (scene: BattleScene): PlayerPokemon[] => scene.getParty();
const alive = (scene: BattleScene): PlayerPokemon[] => party(scene).filter(p => !p.isFainted());
const moneyFor = (scene: BattleScene, base: number): number => base + (scene.currentBattle?.waveIndex ?? 1) * 20;
const money = (amount: number): string => `₽${amount.toLocaleString("en-US")}`;

function healParty(scene: BattleScene, fraction: number, revive: boolean): void {
  for (const p of party(scene)) {
    if (p.isFainted() && !revive) {
      continue;
    }
    const max = p.getMaxHp();
    p.hp = Math.min(max, Math.max(p.hp, 0) + Math.ceil(max * fraction));
    if (fraction >= 1) {
      p.resetStatus();
    }
    p.updateInfo();
  }
}

/** Costs HP but never knocks a Pokemon out. */
function hurtParty(scene: BattleScene, fraction: number): void {
  for (const p of alive(scene)) {
    p.hp = Math.max(1, p.hp - Math.floor(p.getMaxHp() * fraction));
    p.updateInfo();
  }
}

function addLevels(scene: BattleScene, pokemon: PlayerPokemon, levels: number): void {
  const oldLevel = pokemon.level;
  const newLevel = Math.min(oldLevel + levels, scene.getMaxExpLevel(true));
  if (newLevel <= oldLevel) {
    return;
  }
  pokemon.level = newLevel;
  pokemon.exp = getLevelTotalExp(newLevel, pokemon.species.growthRate);
  pokemon.levelExp = 0;
  // Same as a Rare Candy: recalculates stats and offers new moves.
  scene.unshiftPhase(new LevelUpPhase(scene, party(scene).indexOf(pokemon), oldLevel, newLevel));
}

function gainMoney(scene: BattleScene, amount: number): void {
  scene.money += amount;
  scene.updateMoneyText();
  scene.animateMoneyChanged(true);
}

function spendMoney(scene: BattleScene, amount: number): boolean {
  if (scene.money < amount) {
    return false;
  }
  scene.money -= amount;
  scene.updateMoneyText();
  scene.animateMoneyChanged(false);
  return true;
}

const leave = (text = "You move on."): EventChoice => ({ label: "Leave", apply: () => text });

const EVENTS: QuickPlayEvent[] = [
  {
    title: "Void Spring",
    text: "A spring glows with pale light. The water hums softly.",
    choices: scene => {
      const bottled = moneyFor(scene, 300);
      return [
        { label: "Drink", apply: () => {
          healParty(scene, 1, true);
          return "Your team is fully healed and revived!";
        } },
        { label: `Bottle it (+${money(bottled)})`, apply: () => {
          gainMoney(scene, bottled);
          return `You sell the bottles for ${money(bottled)}.`;
        } },
        leave()
      ];
    }
  },
  {
    title: "Training Grounds",
    text: "An old trainer offers your team a brutal workout.",
    choices: scene => [
      { label: "Train hard", apply: () => {
        alive(scene).forEach(p => addLevels(scene, p, 2));
        hurtParty(scene, 0.3);
        return "Your Pokémon gain 2 levels, but they're worn out (-30% HP).";
      } },
      { label: "Light practice", apply: () => {
        const pick = Utils.randSeedItem(alive(scene));
        if (pick) {
          addLevels(scene, pick, 1);
        }
        return pick ? `${pick.name} gains a level.` : "Nobody is fit to train.";
      } },
      leave()
    ]
  },
  {
    title: "Abandoned Cache",
    text: "A cracked crate sits half-buried. Something inside is sparking.",
    choices: scene => [
      { label: "Pry it open", itemPick: true, apply: () => {
        hurtParty(scene, 0.2);
        return "Sparks fly! Your team takes damage (-20% HP), but the crate opens.";
      } },
      leave("You leave the crate alone.")
    ]
  },
  {
    title: "Void Altar",
    text: "A black altar drinks the light around it. It wants something.",
    choices: scene => [
      { label: "Offer your strength", apply: () => {
        hurtParty(scene, 0.25);
        scene.quickPlayWeakenFights += 3;
        return "Your team loses 25% HP. The next 3 fights' enemies will be weaker!";
      } },
      { label: "Pray", apply: () => {
        healParty(scene, 0.3, false);
        return "A calm settles over your team (+30% HP).";
      } },
      leave()
    ]
  },
  {
    title: "Shady Saboteur",
    text: "A hooded figure offers to tamper with the opponents ahead... for a price.",
    choices: scene => {
      const price = moneyFor(scene, 400);
      return [
        { label: `Pay ${money(price)}`, apply: () => {
          if (!spendMoney(scene, price)) {
            return null;
          }
          scene.quickPlayWeakenFights += 2;
          return "\"Consider it done.\" The next 2 fights' enemies will be weaker!";
        } },
        leave("You decline. The figure vanishes.")
      ];
    }
  },
  {
    title: "Wandering Merchant",
    text: "A merchant with an enormous backpack waves you over.",
    choices: scene => {
      const price = moneyFor(scene, 250);
      return [
        { label: `Buy something (${money(price)})`, itemPick: true, apply: () => spendMoney(scene, price) ? `You pay ${money(price)}. Pick one item.` : null },
        { label: "Trade stories", apply: () => {
          const tip = moneyFor(scene, 100);
          gainMoney(scene, tip);
          return `The merchant enjoys your stories and tips you ${money(tip)}.`;
        } },
        leave()
      ];
    }
  }
];

export class QuickPlayEventPhase extends Phase {
  private onDone: () => void;

  constructor(scene: BattleScene, onDone: () => void) {
    super(scene);
    this.onDone = onDone;
  }

  start(): void {
    super.start();
    const event = Utils.randSeedItem(EVENTS);
    const choices = event.choices(this.scene);

    this.scene.ui.showText(`${event.title}\n${event.text}`, null, () => {
      this.scene.ui.setMode(Mode.OPTION_SELECT, {
        noCancel: true,
        options: choices.map(choice => ({
          label: choice.label,
          handler: () => {
            const message = choice.apply();
            if (message === null) {
              return false; // not possible (e.g. not enough money): the menu stays open
            }
            this.scene.ui.setMode(Mode.MESSAGE).then(() => {
              this.scene.ui.showText(message, null, () => this.finish(!!choice.itemPick), null, true);
            });
            return true;
          }
        }))
      });
    }, null, true);
  }

  private finish(itemPick: boolean): void {
    this.scene.ui.clearText();
    if (itemPick) {
      const pick = new SelectModifierPhase(this.scene, 0, undefined, false, this.onDone, PathNodeTypeFilter.NONE);
      pick.suppressReroll = true;
      this.scene.unshiftPhase(pick);
    } else {
      this.onDone();
    }
    this.end();
  }
}
