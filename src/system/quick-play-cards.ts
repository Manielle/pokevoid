/**
 * my-version: Quick Play extras for every Pokemon offered during a run, not just the draft:
 * a guaranteed damaging same-type (STAB) move and the "what it can become" potential panel.
 * Kept apart from quick-play.ts so phases can import it without an import cycle.
 */
import { allMoves, MoveCategory } from "#app/data/move";
import { PlayerPokemon, PokemonMove } from "#app/field/pokemon";
import { getEvolutionPotential, type EvolutionPotential } from "#app/system/evolution-potential";
import type BattleScene from "#app/battle-scene";
import type { ModifierTypeOption } from "#app/modifier/modifier-type";
import { Moves } from "#enums/moves";

export function getQuickPlayPotential(pokemon: PlayerPokemon): EvolutionPotential {
  return getEvolutionPotential(pokemon);
}

/**
 * Gives Pokemon offered in a Quick Play shop the same treatment as draft picks: a STAB move and the
 * potential panel (read from `type.evolutionPotential` by the card and details renderers).
 */
export function applyQuickPlayPokemonExtras(scene: BattleScene, options: ModifierTypeOption[]): void {
  if (!scene.quickPlayRun) {
    return;
  }
  for (const option of options) {
    const type = option?.type as any;
    if (!type || type.evolutionPotential || typeof type.getPokemon !== "function") {
      continue;
    }
    const pokemon = type.getPokemon();
    if (!(pokemon instanceof PlayerPokemon)) {
      continue;
    }
    ensureStabMove(pokemon);
    type.evolutionPotential = getEvolutionPotential(pokemon);
  }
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
