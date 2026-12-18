import * as field from "../../../room/code/her_3d/tail_live/vf_pack/lean/field/recipes.mjs";
import * as hairmo from "../../../room/code/her_3d/tail_live/vf_pack/lean/hairmo/recipes.mjs";
import leanIndex from "../../../room/code/her_3d/tail_live/vf_pack/lean/index.json";
import * as leg from "../../../room/code/her_3d/tail_live/vf_pack/lean/leg/recipes.mjs";
import * as lists from "../../../room/code/her_3d/tail_live/vf_pack/lean/lists/recipes.mjs";
import * as pack from "../../../room/code/her_3d/tail_live/vf_pack/lean/pack/recipes.mjs";
import * as planes from "../../../room/code/her_3d/tail_live/vf_pack/lean/planes/recipes.mjs";
import * as room from "../../../room/code/her_3d/tail_live/vf_pack/lean/room/recipes.mjs";
import {
  makeLean,
  pickRecipes,
  VF_LEAN_VERSION,
} from "../../../room/code/her_3d/tail_live/vf_pack/vf_lean.mjs";
import type { RoomBuilder } from "./room-data.js";

/**
 * The builder of the room's rebuilt files (ADR 0090 §4): the engine's own
 * reader of its recipes, with the recipes of every family.
 *
 * About half of the room's data by size is not stored: 155 files are built
 * at load from stored parts, byte for byte what the study measured. The
 * reader and the recipes are the engine's code, imported here so that the
 * build puts them INTO the data worker. Nothing is imported from the
 * archive while the app runs, so there is no module of the room's folder
 * for the data worker to trust at run time (ADR 0090, amendment 2026-12-18,
 * question 28).
 *
 * A family the engine's index names without a module here stops the data
 * worker at its start (`pickRecipes`), and a test keeps the two lists equal.
 */
export const LEAN_FAMILIES = { field, hairmo, leg, lists, pack, planes, room };

export const LEAN_VERSION: string = VF_LEAN_VERSION;

/** The families the engine's index switches on. */
export function leanIndexFamilies(): string[] {
  return Object.keys(leanIndex.families);
}

/**
 * Make the builder for the files the manifest lists as rebuilt. Throws when
 * the recipes and the manifest's list are not the same set of paths: a
 * manifest and a build of different versions.
 */
export function makeRoomBuilder(
  builtPaths: Iterable<string>,
): (raw: (path: string) => Promise<Uint8Array>) => RoomBuilder {
  const recipes = pickRecipes(leanIndex, LEAN_FAMILIES);
  const want = new Set(builtPaths);
  const have = new Set(Object.keys(recipes));
  for (const path of have) {
    if (!want.has(path)) {
      throw new Error(`a recipe the manifest does not list as built: ${path}`);
    }
  }
  for (const path of want) {
    if (!have.has(path)) {
      throw new Error(`a built file of the manifest with no recipe: ${path}`);
    }
  }
  return (raw) => {
    const lean = makeLean(recipes, raw);
    return {
      read: (path, hold) => lean.read(path, hold),
      sweep: (keep) => {
        lean.sweep(keep);
      },
      heldPaths: () => lean.heldPaths(),
    };
  };
}
