import type DecodeLibrary from "@l2js/engine/decode-library";
import type { LoadSettings_T } from "@l2js/engine/contracts/config";
import { isETC2 } from "../asset-source";
import { deserializeLibrary } from "./library-serializer";

type CharacterParts_T = { geometries: Record<string, any>, textures: Record<string, any> };
type CharacterModel_T = { parts: CharacterParts_T | null, soon: Promise<unknown> };

// Redrawn parts of the client's characters by character index. The optional files lie next to the build in models/.
const names: Record<number, string> = { 3: "FDarkElf" };
const models = new Map<string, CharacterModel_T>();
const MAX_WAIT_MS = 1500; // on a slow line the file keeps loading, and characters seen later get the new parts

/** Phones always keep the client's own parts. Everybody else keeps them while there is no file. */
export function loadCharacterModel(settings: LoadSettings_T, charIndex: number): CharacterModel_T | null {
    const name = names[charIndex];
    if (!name || isETC2 || settings.loadCharacterLods || settings.rgbaTextures !== false) return null;

    let model = models.get(name);
    if (!model) {
        model = { parts: null, soon: null };
        models.set(name, model);
        model.soon = Promise.race([fetchParts(name).then(parts => { model.parts = parts; }), new Promise(resolve => setTimeout(resolve, MAX_WAIT_MS))]);
    }
    return model;
}

async function fetchParts(name: string): Promise<CharacterParts_T | null> {
    try {
        const response = await fetch(`models/${name}.bin.gz`);
        if (response.status === 404) return null;
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const parts = deserializeLibrary(await new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
        if (!parts.geometries || !parts.textures) throw new Error("no geometries or textures");
        return parts;
    } catch (error) {
        console.warn(`[character] '${name}' keeps the client's parts:`, error);
        return null;
    }
}

export async function replaceCharacterParts(library: DecodeLibrary, model: CharacterModel_T | null): Promise<void> {
    await model?.soon;
    if (!model?.parts) return;
    const { geometries, textures } = model.parts;
    for (const [id, geometry] of Object.entries<any>(library.geometries))
        if (geometries[geometry.assetName]) library.geometries[id] = { ...geometry, ...geometries[geometry.assetName] };
    for (const [id, material] of Object.entries<any>(library.materials))
        if (textures[material.name]) library.materials[id] = { ...material, ...textures[material.name] };
}
