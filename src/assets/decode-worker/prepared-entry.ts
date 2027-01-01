import { selectDecorations } from "../decoders/prepared-decorations";
import { isPreparedPart, type PreparedPart_T } from "../asset-source";
import type { LoadSettings_T } from "@l2js/engine/contracts/config";
import { CACHE_TTL_MS, findCacheFile, isCacheEnabled } from "./cache-storage";
import type { SeekableLibrary_T } from "./library-serializer";

export type TextureDetail_T = { part: PreparedPart_T, offset: number, levels: number, length: number };

// Prefer an existing full map. Only probe pieces unique to the old variant:
// the normal reader still checks the size and digest of every selected piece.
export async function chooseEntry(full: PreparedPart_T[], entry: PreparedPart_T[], settings: LoadSettings_T) {
    if (!entry || !full || !isCacheEnabled(settings)) return entry || full;
    const different = full.filter(([hash], i) => entry[i + 1]?.[0] !== hash);
    try {
        const cached = await findCacheFile(settings, async dir => {
            let last: File = null;
            for (const [hash, size] of different) {
                last = await (await dir.getFileHandle(hash + ".bin")).getFile();
                if (last.size !== size || Date.now() - last.lastModified > CACHE_TTL_MS) return null;
            }
            return last;
        });
        if (cached) return full;
    } catch (error) {
        console.warn("[decode-cache] cannot check for a previous map:", error);
    }
    return entry;
}

export async function prepareEntry(seekable: SeekableLibrary_T, directory: Blob) {
    const { groups, decorations } = JSON.parse(await directory.text());
    if (!Array.isArray(groups) || !groups.length || groups.length > 256) throw new Error("Invalid texture directory");
    const textures = new Map<number, any>();
    for (const texture of Object.values<any>(seekable.library.materials))
        if (texture.materialType === "texture" && texture.textureType === "dds" && texture.buffer?.isLibraryChunk)
            textures.set(texture.buffer.index, texture);

    for (const [part, items] of groups) {
        if (!isPreparedPart(part) || !Array.isArray(items)) throw new Error("Invalid texture detail");
        let offset = 0;
        for (const [index, levels, length] of items) {
            const texture = textures.get(index);
            if (!texture || texture.preparedMips || !Number.isInteger(levels) || levels < 1 || levels > texture.maxLOD ||
                !Number.isSafeInteger(length) || length < 1 || 128 + length >= texture.buffer.byteLength)
                throw new Error("Invalid texture range");
            texture.preparedMips = { part, offset, levels, length } satisfies TextureDetail_T;
            texture.sharedTextureKey = "entry:" + part[0] + ":" + offset + ":" + texture.sharedTextureKey;
            offset += length;
        }
        if (offset !== part[1]) throw new Error("Invalid texture part size");
    }
    return selectDecorations(seekable.library, decorations);
}
