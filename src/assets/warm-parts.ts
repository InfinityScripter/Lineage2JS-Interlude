import { getServedAssets, readsParts } from "./asset-source";
import { indexPartReads, type AssetPart_T } from "./part-read-ahead";
import { SharedFile } from "./decode-worker/shared-cache";
import { hasSavedFile } from "./unreal/asset-handle";
import { isWebKit } from "../browser";

type PartList_T = [path: string, ...bounds: number[]][]; // each file with its [from, to] pairs, in reading order

const PARALLEL = 4;
const queue: AssetPart_T[] = [];
let nextParts: ReturnType<typeof indexPartReads> = null;
let sector = 0;
const saved = new Map<string, Promise<boolean>>();
let running = 0, isCached: Promise<boolean> = null;

/**
 * The decode worker reads a hosted pack one part at a time, so on a real network every part waits for the previous one.
 * Fetch the parts recorded by check/record-parts.py into the browser cache ahead of the worker, several at once.
 */
export async function warmParts(name: string, character?: string): Promise<void> {
    const { parts, characterParts } = getServedAssets();

    if (!readsParts() || !parts) return;
    const connection = (navigator as any).connection;
    if (isWebKit && name !== "start") {
        // Only these ranges are shared with the decoder even if WebKit evicts them from the HTTP cache.
        if (name !== "common" && !(name === "characters" && character && characterParts)) return;
        if (navigator.serviceWorker?.controller?.scriptURL !== location.origin + "/play/parts-worker.js") return;
    }
    if ((character || name === "common") && (connection?.saveData || /2g$/.test(connection?.effectiveType))) return;
    const area = character || /^\d+_\d+$/.test(name) ? ++sector : 0;
    if (area) nextParts = null;
    try {
        const response = await fetch(`/parts/${name}.json`);
        if (!response.ok) return; // no list for this place, the worker reads by itself
        const files: AssetPart_T[] = [];
        const plans = await response.json();
        const list = character ? plans?.[character] : plans;
        if (!Array.isArray(list)) return;
        for (const [path, ...bounds] of list as PartList_T) {
            const size = parts.sizes[path.toLowerCase()];
            if (!size) continue;
            const file = new SharedFile(`assets/${path.split("/").map(encodeURIComponent).join("/")}`, parts.modified, size);
            for (let i = 0; i < bounds.length; i += 2)
                if (bounds[i + 1] <= size) files.push({ file: file.slice(bounds[i], bounds[i + 1]), path, sector: area });
        }
        if (!files.length || !await (isCached ??= keepsParts(files[0].file))) return;
        if (area && area !== sector) return;
        if (area && !isWebKit) {
            nextParts = indexPartReads(files);
            return;
        }
        queue.push(...files);
    } catch (error) {
        if (area && area !== sector) return;
        isCached = null; // a failed request says nothing about the cache, the next list tries again
        console.warn(`Cannot prepare the game files of '${name}'`, error);
    }

    start();
}

export function warmAfterRead(address: string): void {
    if (!nextParts) return;
    queue.push(...nextParts(address));
    start();
}

function start() {
    while (running < PARALLEL && queue.length) void run();
}

/** A private Safari window shares no cache with the worker, there everything would be downloaded twice. */
async function keepsParts(file: SharedFile): Promise<boolean> {
    await file.arrayBuffer();
    try {
        return (await fetch(file.address, { cache: "only-if-cached", mode: "same-origin" })).ok;
    } catch {
        return false;
    }
}

async function run(): Promise<void> {
    running++;
    try {
        while (queue.length) {
            const { file, path, sector: area } = queue.shift();
            if (area && area !== sector) continue;
            try {
                if (!saved.has(path)) saved.set(path, hasSavedFile(`assets/${path}`));
                if (!await saved.get(path) && (!area || area === sector)) await file.arrayBuffer();
            } catch {
                if (area && area !== sector) continue;
                nextParts = null;
                queue.length = 0; // the network is bad, leave all of it to the worker and its retries
            }
        }
    } finally {
        running--;
    }
}
