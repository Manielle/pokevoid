/**
 * my-version: Quick Play.
 *
 * A 100-wave Chaos Rogue run (same rules, saves and rewards as Chaos Rogue FTL)
 * that skips the character / champion / skill-tree setup and starts with three
 * draft picks instead. During the run (scene.quickPlayRun) there is no path map:
 * waves follow each other, with one shop (no rerolls) after each fight, and some
 * waves are events (see quick-play-events.ts and BattlePathPhase.autoAdvanceQuickPlay).
 * Draft details:
 *  - the draft pool is any species, including evolved forms and legendaries,
 *    so high base-stat-total Pokemon can show up (the normal draft only offers
 *    unevolved, non-legendary species);
 *  - every drafted Pokemon is guaranteed a damaging move of its own type (STAB).
 */
import BattleScene from "#app/battle-scene";
import { BattleType, resetBattlePathGlobalState } from "#app/battle";
import { GameModes, getGameMode } from "#app/game-mode";
import { allSpecies, getPokemonSpecies } from "#app/data/pokemon-species";
import { allMoves, MoveCategory } from "#app/data/move";
import { PlayerPokemon, PokemonMove } from "#app/field/pokemon";
import { AddPokemonModifierType, ModifierTypeOption, PathNodeTypeFilter } from "#app/modifier/modifier-type";
import { SelectModifierPhase } from "#app/phases/select-modifier-phase";
import { getEvolutionPotential } from "#app/system/evolution-potential";
import { handleSaveSlotSelection, setupBattleFlow } from "#app/system/champion-mode-integration";
import { Species } from "#enums/species";
import { Moves } from "#enums/moves";
import { PlayerGender } from "#enums/player-gender";
import * as Utils from "#app/utils";

export const QUICK_PLAY_DRAFT_PICKS = 3;
const QUICK_PLAY_OPTIONS_PER_PICK = 4;

/**
 * A draft card that also shows the Pokemon's base stat total and what it can become (final evolution, best form), on
 * the card and in its details. (Overridden per instance rather than subclassed: subclassing at module load hits an
 * import cycle.)
 */
function makeDraftCard(pokemon: PlayerPokemon): AddPokemonModifierType {
  const card = new AddPokemonModifierType(pokemon, true);
  const baseDescription = card.getDescription.bind(card);
  card.getDescription = (scene: BattleScene) => `BST ${pokemon.species.baseTotal} - ${baseDescription(scene)}`;
  // Both read by the draft card renderer (loot-reward-select-ui-handler) and the details (modifier-select-ui-handler)
  (card as any).showBaseStatTotal = true;
  (card as any).evolutionPotential = getEvolutionPotential(pokemon);
  return card;
}

function getQuickPlaySpeciesPool() {
  return allSpecies.filter(s =>
    s.generation >= 1 && s.generation <= 9 // main-series species only (no Duelmons / glitch forms)
    && s.speciesId !== Species.ETERNATUS // also excluded from the normal draft
  );
}

const isUsableMove = (moveId: Moves): boolean => {
  const move = allMoves[moveId];
  return !!move && !move.name.endsWith(" (N)");
};

/** Gives the Pokemon a damaging same-type (STAB) move if its moveset has none. */
export function ensureStabMove(pokemon: PlayerPokemon): void {
  const isStab = (moveId: Moves): boolean => {
    const move = allMoves[moveId];
    return !!move && move.category !== MoveCategory.STATUS && move.power > 0 && pokemon.isOfType(move.type);
  };
  if (pokemon.moveset.some(m => m && isStab(m.moveId))) {
    return;
  }

  const learnset = pokemon.getSpeciesForm(true).getLevelMoves()
    .filter(([ , moveId ]) => isUsableMove(moveId) && isStab(moveId));
  if (!learnset.length) {
    return; // nothing learnable of its own type; keep the generated moveset
  }
  // Prefer the strongest STAB move it could know at its level (0 = evolution move,
  // -1 = relearner move); otherwise the earliest one it would learn, to stay fair.
  const known = learnset.filter(([ level ]) => level <= pokemon.level);
  const moveId = known.length
    ? known.reduce((best, cur) => allMoves[cur[1]].power > allMoves[best[1]].power ? cur : best)[1]
    : learnset.reduce((best, cur) => cur[0] < best[0] ? cur : best)[1];

  if (pokemon.moveset.some(m => m?.moveId === moveId)) {
    return;
  }
  if (pokemon.moveset.length < 4) {
    pokemon.moveset.push(new PokemonMove(moveId));
    return;
  }
  // Replace the weakest damaging non-STAB move, or else the last move.
  let replaceIndex = pokemon.moveset.length - 1;
  let weakest = Number.MAX_SAFE_INTEGER;
  pokemon.moveset.forEach((m, i) => {
    const move = m ? allMoves[m.moveId] : null;
    if (move && move.category !== MoveCategory.STATUS && move.power < weakest) {
      weakest = move.power;
      replaceIndex = i;
    }
  });
  pokemon.moveset[replaceIndex] = new PokemonMove(moveId);
}

let draftRollCount = 0;

/**
 * Builds one set of draft cards. Also used for rerolls. The game resets its seeded RNG
 * before each draft screen, so every roll gets its own seed offset; otherwise each draft
 * would offer the same Pokemon again.
 */
export function generateQuickPlayDraftOptions(scene: BattleScene): ModifierTypeOption[] {
  let options: ModifierTypeOption[] = [];
  draftRollCount++;
  scene.executeWithSeedOffset(() => {
    options = rollDraftOptions(scene);
  }, draftRollCount * 7919 + (Date.now() % 100000));
  return options;
}

function rollDraftOptions(scene: BattleScene): ModifierTypeOption[] {
  const pool = getQuickPlaySpeciesPool();
  const level = scene.currentBattle ? scene.currentBattle.getLvlForWave() : 5;
  const partySpecies = new Set(scene.getParty().map(p => p.species.speciesId));
  const chosen = new Set<Species>();
  const options: ModifierTypeOption[] = [];

  for (let attempt = 0; options.length < QUICK_PLAY_OPTIONS_PER_PICK && attempt < 50; attempt++) {
    const species = Utils.randSeedItem(pool);
    if (chosen.has(species.speciesId) || partySpecies.has(species.speciesId)) {
      continue;
    }
    chosen.add(species.speciesId);
    const pokemon = scene.addPlayerPokemon(species, level, 0, 0);
    ensureStabMove(pokemon);
    options.push(new ModifierTypeOption(makeDraftCard(pokemon), 0));
  }
  return options;
}

/**
 * Starts Quick Play from the title screen: pick a save slot, draft three Pokemon,
 * then begin wave 1. `onCancel` runs if the player backs out of the save-slot screen;
 * `endTitlePhase` is called once the draft has been queued.
 */
export function startQuickPlay(scene: BattleScene, onCancel: () => void, endTitlePhase: () => void): void {
  handleSaveSlotSelection(scene, (slotId: number) => {
    if (slotId === -1) {
      onCancel();
      return;
    }

    scene.gameMode = getGameMode(GameModes.CHAOS_ROGUE_FTL);

    // Start from a clean path state, as the title screen does for a new Chaos run (a returning
    // player could otherwise resume mid-way through an old run's path). Must run before the
    // skill tree is initialized: resetBattlePathData() also clears it.
    scene.battlePathWave = 1;
    scene.gameData.resetBattlePathData();
    resetBattlePathGlobalState();

    const championId = scene.gameData.gender === PlayerGender.FEMALE ? "diana" : "apollo";
    scene.gameData.selectedChampionId = championId;
    scene.gameData.initializeSkillTree(championId);

    const party = scene.getParty();
    while (party.length > 0) {
      party.pop()?.destroy();
    }
    // The draft screens expect a party; a hidden placeholder is removed after the picks.
    const placeholder = scene.addPlayerPokemon(getPokemonSpecies(Species.UNOWN), 1, undefined, undefined, undefined, false);
    placeholder.setVisible(false);
    party.push(placeholder);

    scene.currentBattle = null;
    scene.newBattle(1, BattleType.WILD);
    scene.money = 1000; // lets the player reroll a draft a few times; reset when the run starts
    scene.updateMoneyText();

    const finish = () => {
      const placeholderIndex = party.indexOf(placeholder);
      if (placeholderIndex >= 0) {
        party.splice(placeholderIndex, 1)[0]?.destroy();
      }
      scene.quickPlayRun = true;
      scene.quickPlayWeakenFights = 0;
      scene.quickPlayLastEventWave = 0;
      setupBattleFlow(scene, false);
    };

    const queuePick = (pickNumber: number) => {
      scene.unshiftPhase(new SelectModifierPhase(
        scene,
        0,
        undefined,
        true,
        () => (pickNumber < QUICK_PLAY_DRAFT_PICKS ? queuePick(pickNumber + 1) : finish()),
        PathNodeTypeFilter.NONE,
        0,
        generateQuickPlayDraftOptions(scene),
        undefined,
        undefined,
        1,
        () => generateQuickPlayDraftOptions(scene)
      ));
    };
    queuePick(1);
    endTitlePhase();
  });
}
