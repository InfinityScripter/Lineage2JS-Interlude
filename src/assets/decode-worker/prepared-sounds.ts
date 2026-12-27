import type { LoadSettings_T } from "@l2js/engine/contracts/config";
import { getServedAssets, isPreparedPart, type PreparedPart_T } from "../asset-source";
import { readPreparedPart } from "./prepared-download";

export function preparedSoundUri(part: PreparedPart_T): string {
    const { version } = getServedAssets();
    if (!/^[a-z0-9]+-[a-z0-9]+$/.test(version) || !isPreparedPart(part)) throw new Error("Invalid prepared sound");
    return `prepared/${version}/${part[0]}.bin#${part[1]}`;
}

export async function readPreparedSound(uri: string, settings: LoadSettings_T, signal?: AbortSignal): Promise<ArrayBuffer> {
    const match = /^prepared\/[^/]+\/([a-f0-9]+)\.bin#(\d+)$/.exec(uri);
    if (!match) throw new Error("Invalid prepared sound URI");
    const part: PreparedPart_T = [match[1], Number(match[2])];
    if (preparedSoundUri(part) !== uri) throw new Error("Stale prepared sound URI");
    const file = await readPreparedPart(part, settings, { signal });
    signal?.throwIfAborted();
    if (preparedSoundUri(part) !== uri) throw new Error("Stale prepared sound URI");
    return file.arrayBuffer();
}
