/**
 * my-version: what a Pokemon can become during a run (final evolutions and obtainable forms), with base stat
 * totals and types. Shown on the Quick Play draft cards and in their details.
 *
 * Follows the rules the game itself uses: Pokemon.getEvolution() / evolve() for evolutions, and
 * FormChangeItemModifierTypeGenerator for forms. Glitch and Smitty forms only count once unlocked.
 */
import type Pokemon from "#app/field/pokemon";
import { pokemonEvolutions, SpeciesFormEvolution } from "#app/data/pokemon-evolutions";
import { pokemonFormChanges, SmittyFormTrigger, SpeciesFormChange, SpeciesFormChangeItemTrigger } from "#app/data/pokemon-forms";
import PokemonSpecies, { getPokemonSpecies, isGlitchFormKey, isSmittyFormKey, PokemonSpeciesForm } from "#app/data/pokemon-species";
import { Gender } from "#app/data/gender";
import { Type } from "#app/data/type";
import { RewardType } from "#enums/reward-type";
import { Abilities } from "#enums/abilities";
import { SpeciesFormKey } from "#enums/species-form-key";

export interface PotentialEntry {
  name: string;
  /** Short form label for tight spaces ("Mega X", "G-Max"); same as name for evolutions. */
  shortName: string;
  baseTotal: number;
  types: Type[];
}

export interface EvolutionPotential {
  /** Base stat total it has now. */
  baseTotal: number;
  /** Fully evolved species it can reach, best first. Empty if it does not evolve. */
  evolutions: PotentialEntry[];
  /** Forms it, or one of its evolutions, can take (Mega, G-Max, Primal...), best first. */
  forms: PotentialEntry[];
}

/** Forms taken in battle through an ability rather than an item. */
const ABILITY_FORMS: Record<string, Abilities> = {
  "zen": Abilities.ZEN_MODE,
  "school": Abilities.SCHOOLING,
  "hero": Abilities.ZERO_TO_HERO,
  "complete": Abilities.POWER_CONSTRUCT,
  "ash": Abilities.BATTLE_BOND,
  "terastal": Abilities.TERA_SHIFT,
};

const UNLOCKABLE_FORMS: Record<string, RewardType> = {
  [SpeciesFormKey.GLITCH]: RewardType.GLITCH_FORM_A,
  [SpeciesFormKey.GLITCH_B]: RewardType.GLITCH_FORM_B,
  [SpeciesFormKey.GLITCH_C]: RewardType.GLITCH_FORM_C,
  [SpeciesFormKey.GLITCH_D]: RewardType.GLITCH_FORM_D,
  [SpeciesFormKey.GLITCH_E]: RewardType.GLITCH_FORM_E,
  [SpeciesFormKey.SMITTY]: RewardType.SMITTY_FORM,
  [SpeciesFormKey.SMITTY_B]: RewardType.SMITTY_FORM_B,
};

const SHORT_FORM_NAMES: Record<string, string> = {
  [SpeciesFormKey.MEGA]: "Mega",
  [SpeciesFormKey.MEGA_X]: "Mega X",
  [SpeciesFormKey.MEGA_Y]: "Mega Y",
  [SpeciesFormKey.MEGA_Z]: "Mega Z",
  [SpeciesFormKey.GIGANTAMAX]: "G-Max",
  [SpeciesFormKey.GIGANTAMAX_SINGLE]: "G-Max",
  [SpeciesFormKey.GIGANTAMAX_RAPID]: "G-Max",
};

interface Stage {
  species: PokemonSpecies;
  formIndex: number;
}

const formKeyOf = ({ species, formIndex }: Stage): string => species.forms[formIndex]?.formKey ?? "";
const formOf = ({ species, formIndex }: Stage): PokemonSpeciesForm => species.forms[formIndex] ?? species;

/** True if only this Pokemon's gender rules the evolution out (e.g. Gallade for a female Kirlia). */
function isBlockedByGender(evolution: SpeciesFormEvolution, pokemon: Pokemon): boolean {
  if (!evolution.condition || pokemon.gender === Gender.GENDERLESS) {
    return false;
  }
  const otherGender = pokemon.gender === Gender.MALE ? Gender.FEMALE : Gender.MALE;
  const opposite = Object.create(pokemon, { gender: { value: otherGender } }) as Pokemon;
  try {
    return !evolution.condition.predicate(pokemon) && evolution.condition.predicate(opposite);
  } catch {
    return false;
  }
}

function nextEvolutions(stage: Stage, pokemon: Pokemon): Stage[] {
  const stages: Stage[] = [];
  for (const evolution of pokemonEvolutions[stage.species.speciesId] ?? []) {
    if ((evolution.preFormKey && evolution.preFormKey !== formKeyOf(stage)) || isBlockedByGender(evolution, pokemon)) {
      continue;
    }
    const species = getPokemonSpecies(evolution.speciesId);
    // Same as Pokemon.evolve(): the form index only changes when the evolution names a form.
    const formIndex = evolution.preFormKey !== null
      ? Math.max(species.forms.findIndex(f => f.formKey === evolution.evoFormKey), 0)
      : stage.formIndex;
    stages.push({ species, formIndex: species.forms[formIndex] ? formIndex : 0 });
  }
  return stages;
}

function isFormObtainable(change: SpeciesFormChange, stage: Stage, pokemon: Pokemon): boolean {
  const { formKey } = change;
  const gameData = pokemon.scene.gameData;
  if (isGlitchFormKey(formKey) || isSmittyFormKey(formKey)) {
    if (!change.findTrigger(SpeciesFormChangeItemTrigger) && !change.findTrigger(SmittyFormTrigger)) {
      return false;
    }
    return change.isModForm()
      ? gameData.isModFormUnlocked(change.modFormName)
      : gameData.canUseGlitchOrSmittyForm(stage.species.speciesId, UNLOCKABLE_FORMS[formKey]);
  }
  if (change.preFormKey !== formKeyOf(stage)) {
    return false;
  }
  const itemTrigger = change.findTrigger(SpeciesFormChangeItemTrigger) as SpeciesFormChangeItemTrigger | null;
  if (itemTrigger) {
    return itemTrigger.active; // inactive = going back to the previous form
  }
  const ability = ABILITY_FORMS[formKey];
  return ability !== undefined && formOf(stage).getAbility(pokemon.abilityIndex) === ability;
}

function nextForms(stage: Stage, pokemon: Pokemon): Stage[] {
  const currentKey = formKeyOf(stage);
  if (isGlitchFormKey(currentKey) || isSmittyFormKey(currentKey)) {
    return [];
  }
  return (pokemonFormChanges[stage.species.speciesId] ?? [])
    .filter(change => isFormObtainable(change, stage, pokemon))
    .map(change => ({ species: stage.species, formIndex: stage.species.forms.findIndex(f => f.formKey === change.formKey) }))
    .filter(({ formIndex }) => formIndex >= 0);
}

/** Every stage reachable by repeating `next`, without the starting stages. */
function reachable(from: Stage[], next: (stage: Stage) => Stage[]): Stage[] {
  const idOf = (stage: Stage) => `${stage.species.speciesId}:${stage.formIndex}`;
  const seen = new Set(from.map(idOf));
  const found: Stage[] = [];
  const queue = [...from];
  while (queue.length) {
    for (const stage of next(queue.shift()!)) {
      if (!seen.has(idOf(stage))) {
        seen.add(idOf(stage));
        found.push(stage);
        queue.push(stage);
      }
    }
  }
  return found;
}

function toEntry(stage: Stage, isForm: boolean): PotentialEntry {
  const form = formOf(stage);
  const formKey = formKeyOf(stage);
  const speciesName = stage.species.getName();
  let name = isForm ? stage.species.getName(stage.formIndex) : speciesName;
  let shortName = name;
  if (isForm && !isGlitchFormKey(formKey) && !isSmittyFormKey(formKey)) {
    shortName = SHORT_FORM_NAMES[formKey]
      ?? formKey.split("-").map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
    if (name === speciesName) {
      name = `${speciesName} ${shortName}`; // most non-Mega forms have no display name of their own
    }
  }
  return {
    name,
    shortName,
    baseTotal: form.baseTotal,
    types: [ form.type1, form.type2 ].filter((type): type is Type => type !== null && type !== undefined),
  };
}

/** Best first; stages that look identical to the player (e.g. Alcremie's flavours) are merged. */
function toSortedEntries(stages: Stage[], isForm: boolean): PotentialEntry[] {
  const entries = new Map<string, PotentialEntry>();
  for (const stage of stages) {
    const entry = toEntry(stage, isForm);
    entries.set(`${entry.name}|${entry.baseTotal}|${entry.types.join()}`, entry);
  }
  return [...entries.values()].sort((a, b) => b.baseTotal - a.baseTotal);
}

export function getEvolutionPotential(pokemon: Pokemon): EvolutionPotential {
  const current: Stage = { species: pokemon.species, formIndex: pokemon.formIndex };
  const { baseTotal } = formOf(current);
  if (pokemon.species.generation === 20 || pokemon.isEvolutionLocked() || pokemon.isGlitchOrSmittyForm()) {
    return { baseTotal, evolutions: [], forms: [] };
  }
  const evolved = reachable([ current ], stage => nextEvolutions(stage, pokemon));
  const finalStages = evolved.filter(stage => !nextEvolutions(stage, pokemon).length);
  const forms = reachable([ current, ...evolved ], stage => nextForms(stage, pokemon));
  return { baseTotal, evolutions: toSortedEntries(finalStages, false), forms: toSortedEntries(forms, true) };
}
