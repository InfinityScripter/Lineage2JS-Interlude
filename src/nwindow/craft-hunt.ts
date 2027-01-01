import type { RecipeInfo_T } from "../assets/decode-worker/decode-protocol";
import { ItemType2_T, type InventoryItem_T } from "../network/game-packets";
import type { AtlasMonster_T, AtlasPlace_T, AtlasPlayer_T } from "./nc-atlas-wnd";

export type RecipeMaterial_T = { itemId: number, count: number, required: number };
type Source_T = { monster: AtlasMonster_T, spoil: boolean, chance: number };
type Stop_T = AtlasPlace_T & { sources: Map<number, Source_T>, distance: number };
export const LEVEL_RANGE = 5;

export function materialCounts(items: InventoryItem_T[]) {
    const counts = new Map<number, number>();

    for (const item of items) if (!item.isEquipped && item.type2 !== ItemType2_T.TYPE2_QUEST)
        counts.set(item.itemId, (counts.get(item.itemId) ?? 0) + item.count);
    return counts;
}

export function recipeMaterials(recipe: RecipeInfo_T, inventory: InventoryItem_T[]): RecipeMaterial_T[] {
    const need = new Map<number, number>(), have = materialCounts(inventory);

    for (const [id, count] of recipe.materials) need.set(id, (need.get(id) ?? 0) + count);
    return Array.from(need, ([itemId, required]) => ({ itemId, required, count: have.get(itemId) ?? 0 }));
}

// Spawns in the same territory share a center. Never send a player to a boss,
// or require Spoil when a level-appropriate normal drop is available.
export function huntStops(materials: RecipeMaterial_T[], monsters: AtlasMonster_T[], player: AtlasPlayer_T) {
    const missing = new Set(materials.filter(item => item.count < item.required).map(item => item.itemId));
    const choices = new Map<number, Source_T[]>(), places = new Map<string, Stop_T>();
    const rank = ({ monster, spoil }: Source_T) => (Math.abs(monster.level - player.level) <= LEVEL_RANGE ? 0 : 2) + Number(spoil);

    if (!missing.size) return [];
    for (const monster of monsters) {
        if (monster.boss || !monster.spots.length) continue;
        for (const drops of [monster.drop, monster.spoil]) for (const [id, , , chance] of drops) {
            if (!missing.has(id) || !(chance > 0)) continue;
            const source = { monster, spoil: drops === monster.spoil, chance }, best = choices.get(id);

            if (!best || rank(source) < rank(best[0])) choices.set(id, [source]);
            else if (rank(source) === rank(best[0])) best.push(source);
        }
    }

    for (const [id, sources] of choices) for (const source of sources) for (const [x, y] of source.monster.spots) {
        const key = x + "," + y;
        let place = places.get(key);

        if (!place) {
            place = { x, y, sources: new Map(), distance: Math.hypot(x - player.x, y - player.y) };
            places.set(key, place);
        }
        if ((place.sources.get(id)?.chance ?? 0) < source.chance) place.sources.set(id, source);
    }

    const stops: Stop_T[] = [];

    while (places.size) {
        let best: Stop_T = null;

        for (const place of places.values()) if (!best || place.sources.size > best.sources.size ||
            place.sources.size === best.sources.size && place.distance < best.distance) best = place;
        stops.push(best);
        places.delete(best.x + "," + best.y);
        for (const [key, place] of places) {
            for (const id of best.sources.keys()) place.sources.delete(id);
            if (!place.sources.size) places.delete(key);
        }
    }
    return stops;
}
