import type { LibraryChunkRef_T, SeekableLibrary_T } from "../decode-worker/library-serializer";

type WindLayer_T = { matrices: LibraryChunkRef_T, windPlacements: LibraryChunkRef_T };

function* windLayers(library: any): Generator<WindLayer_T> {
    for (const zone of library.bspZones ?? []) {
        for (const terrain of zone.zoneInfo?.children ?? []) {
            if (terrain.type !== "TerrainInfo") continue;
            for (const layer of terrain.children)
                if (layer.type === "TerrainDecoration" && layer.matrices?.isLibraryChunk && layer.windPlacements?.isLibraryChunk)
                    yield layer;
        }
    }
}

// Flat wind layers in un-deco-layer.ts use zero pitch and integral yaw. The
// original scales can be more precise than their stored Float32 values, so
// keep small rounding corrections as ordinary numbers in the same columns.
function transform(matrices: Float32Array, wind: Float32Array, pack: boolean): boolean {
    if (!matrices.length || matrices.length % 16 || matrices.length / 16 * 5 !== wind.length) return false;
    const words = new Int32Array(matrices.buffer, matrices.byteOffset, matrices.length);
    const basis = new Float32Array(12), predicted = new Int32Array(basis.buffer);
    for (let m = 0, i = 0; m < matrices.length; m += 16, i += 5) {
        const pitch = wind[i], yaw = wind[i + 1], x = wind[i + 2], y = wind[i + 3], z = wind[i + 4];
        if (pitch !== 0 || !Number.isSafeInteger(yaw) || !Number.isFinite(x + y + z) ||
            matrices[m + 15] !== (pack ? 1 : 0)) return false;
        const angle = yaw * (Math.PI / 32768), c = Math.cos(angle), s = Math.sin(angle);
        basis[0] = c * x;
        basis[1] = s * x;
        basis[2] = pitch * x;
        basis[4] = -s * y;
        basis[5] = c * y;
        basis[8] = -c * pitch * z;
        basis[9] = -s * pitch * z;
        basis[10] = z;

        // Integer word differences preserve the sign of zero. Translation
        // (columns 12–14) and the original wind placements never change.
        for (let k = 0; k < 12; k++) {
            const delta = pack ? words[m + k] - predicted[k] : matrices[m + k];
            if (delta !== 0 && (Math.abs(delta) !== 1 || (k !== 0 && k !== 1 && k !== 4 && k !== 5))) return false;
            if (pack) matrices[m + k] = delta;
            else words[m + k] = predicted[k] + delta;
        }
        matrices[m + 15] = pack ? 0 : 1;
    }
    return true;
}

// Offline only. If a row cannot be represented (e.g. truncated yaw), keep
// the entire layer intact. Never change chunk sizes or directory offsets.
export function compactDecorations(bytes: Uint8Array, opened: Pick<SeekableLibrary_T, "library" | "entries">): number[] {
    const selected: number[] = [];
    function view(ref: LibraryChunkRef_T) {
        const entry = opened.entries[ref.index];
        // Float32Array is kind 7 in the v0 library format.
        if (ref.kind !== 7 || !entry || entry.length !== ref.byteLength || entry.length % 4 ||
            (bytes.byteOffset + entry.offset) % 4 || entry.offset + entry.length > bytes.byteLength) return null;
        return new Float32Array(bytes.buffer, bytes.byteOffset + entry.offset, entry.length / 4);
    }

    for (const layer of windLayers(opened.library)) {
        const matrices = view(layer.matrices), wind = view(layer.windPlacements);
        if (!matrices || !wind) continue;
        const packed = matrices.slice();
        if (!transform(packed, wind, true)) continue;
        const restored = packed.slice();
        const original = new Uint32Array(matrices.buffer, matrices.byteOffset, matrices.length);
        if (!transform(restored, wind, false) || !new Uint32Array(restored.buffer).every((word, i) => word === original[i]))
            throw new Error("Prepared decoration round trip failed");
        matrices.set(packed);
        selected.push(layer.matrices.index);
    }
    return selected;
}

export function selectDecorations(library: any, indices: number[]): WindLayer_T[] {
    if (!Array.isArray(indices)) throw new Error("Missing prepared decoration index");
    if (!indices.length) return [];
    const pending = new Set(indices);
    const layers: WindLayer_T[] = [];
    for (const layer of windLayers(library))
        if (pending.delete(layer.matrices.index)) layers.push(layer);
    if (layers.length !== indices.length) throw new Error("Invalid prepared decoration index");
    return layers;
}

// hydrateLibraryFile replaces the selected chunk references with arrays in place.
export function restoreDecorations(layers: { matrices: unknown, windPlacements: unknown }[]): void {
    for (const { matrices, windPlacements: wind } of layers) {
        if (!(matrices instanceof Float32Array) || !(wind instanceof Float32Array) || !transform(matrices, wind, false))
            throw new Error("Invalid prepared wind matrix");
    }
}
