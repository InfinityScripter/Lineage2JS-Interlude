import type { SharedFile } from "./decode-worker/shared-cache";

export type AssetPart_T = { file: SharedFile, path: string, sector: number };

const LOOKAHEAD = 5;

export function indexPartReads(parts: AssetPart_T[]) {
    const positions = new Map<string, number>();
    const requested = new Set<string>();
    for (const [index, part] of parts.entries()) positions.set(part.file.address, index);

    return (address: string): AssetPart_T[] => {
        const index = positions.get(address);
        if (index === undefined) return [];

        requested.add(address);
        const next: AssetPart_T[] = [];
        for (let i = index + 1; i < parts.length && i <= index + LOOKAHEAD; i++) {
            const part = parts[i];
            if (part.path !== parts[index].path) break;
            if (requested.has(part.file.address)) continue;
            requested.add(part.file.address);
            next.push(part);
        }
        return next;
    };
}
