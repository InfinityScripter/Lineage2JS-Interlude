import type { LoadSettings_T } from "@l2js/engine/contracts/config";
import { getServedAssets, isPreparedPart, type PreparedPart_T } from "../asset-source";
import requestWebLock from "../web-lock";
import { isSerializedLibrary } from "./library-serializer";
import { CACHE_TTL_MS, findCacheFile, getWritableCacheDir, handleCacheWriteFailure, isCacheEnabled, isCacheWritable, writeCacheBytes } from "./cache-storage";

const PREPARED_IDLE_MS = 10000;
const PREPARED_WINDOW_MS = 120000;
const PREPARED_WINDOWS = 3;

export class InvalidPreparedSector extends Error {}
class ShortRead extends InvalidPreparedSector {}
class TemporaryResponse extends Error {}

type TransferOptions_T = { signal?: AbortSignal, progress?: (received: number) => void, cachedOnly?: boolean, priority?: "low" | "high" };

export async function receivePrepared<T>(
    file: string, bytes: number, { signal, progress, priority = "low" }: TransferOptions_T,
    consume: (body: ReadableStream<Uint8Array>, aborted: AbortSignal) => Promise<T>,
    whole = false
): Promise<T> {
    signal?.throwIfAborted();
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    let received = 0, checkpoint = 1;
    function checkProgress() {
        if (checkpoint >= PREPARED_WINDOWS || received * PREPARED_WINDOWS < bytes * checkpoint) return abort();
        checkpoint++;
        deadline = setTimeout(checkProgress, PREPARED_WINDOW_MS);
    }
    let deadline = setTimeout(checkProgress, PREPARED_WINDOW_MS);
    let timeout = setTimeout(abort, PREPARED_IDLE_MS);
    try {
        const response = await fetch(`prepared/${getServedAssets().version}/${file}`, {
            signal: controller.signal, priority, redirect: "error"
        });
        if (response.status !== 200 || !response.body) {
            abort();
            if (response.status === 408 || response.status >= 500) throw new TemporaryResponse(`HTTP ${response.status}`);
            throw new Error(`HTTP ${response.status}`);
        }
        const blockSize = 4 * 1024 * 1024;
        let used = 0, buffer = new Uint8Array(Math.min(bytes, blockSize));
        const body = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
            transform(chunk, stream) {
                if (!chunk.byteLength) return;
                clearTimeout(timeout);
                timeout = setTimeout(abort, PREPARED_IDLE_MS);
                if (received + chunk.byteLength > bytes) throw new InvalidPreparedSector("Oversized prepared sector");
                for (let offset = 0; offset < chunk.byteLength;) {
                    const count = Math.min(buffer.length - used, chunk.byteLength - offset);
                    buffer.set(chunk.subarray(offset, offset + count), used);
                    offset += count;
                    received += count;
                    used += count;
                    if (used === buffer.length) {
                        if (whole && received === used && !isSerializedLibrary(buffer.buffer)) throw new InvalidPreparedSector("Invalid prepared sector");
                        stream.enqueue(buffer);
                        buffer = new Uint8Array(Math.min(bytes - received, blockSize));
                        used = 0;
                    }
                }
                progress?.(received);
            },
            flush() {
                if (received !== bytes) throw new ShortRead("Incomplete prepared sector");
            }
        }), { signal: controller.signal });
        return await consume(body, controller.signal);
    } finally {
        clearTimeout(deadline);
        clearTimeout(timeout);
        signal?.removeEventListener("abort", abort);
    }
}

const verifiedParts = new Set<string>();

async function matchesHash(bytes: ArrayBuffer, hash: string): Promise<boolean> {
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("") === hash;
}

async function verified(file: Blob, hash: string): Promise<boolean> {
    const key = file instanceof File ? `${hash}:${file.size}:${file.lastModified}` : null;
    if (key && verifiedParts.has(key)) return true;
    const bytes = await file.arrayBuffer();
    try {
        const ok = await matchesHash(bytes, hash);
        if (ok && key) verifiedParts.add(key);
        return ok;
    } finally {
        bytes.transfer?.(0);
    }
}

export async function readPreparedPart(part: PreparedPart_T, settings: LoadSettings_T, options: TransferOptions_T = {}): Promise<Blob> {
    if (!isPreparedPart(part)) throw new InvalidPreparedSector("Invalid prepared part");
    const [hash, bytes] = part, name = hash + ".bin";
    const { signal, cachedOnly } = options;
    return requestWebLock(name, async () => {
        signal?.throwIfAborted();
        if (isCacheEnabled(settings)) {
            try {
                const local = await findCacheFile(settings, async dir => {
                    const file = await (await dir.getFileHandle(name)).getFile();
                    return file.size === bytes && Date.now() - file.lastModified <= CACHE_TTL_MS && await verified(file, hash) ? file : null;
                });
                if (local) return local;
            } catch (error) {
                console.warn("[decode-cache] cannot read prepared part:", error);
            }
        }
        if (cachedOnly) return null;
        const fetchPart = () => receivePrepared(name, bytes, options, body => new Response(body).arrayBuffer());
        const data = await fetchPart().catch(error => {
            if (signal?.aborted || !(error instanceof TemporaryResponse || error instanceof TypeError || error instanceof ShortRead)) throw error;
            return fetchPart();
        });
        // Keep one verified payload until the writer has closed, including its final partial write.
        try {
            if (!await matchesHash(data, hash)) throw new InvalidPreparedSector("Invalid prepared part digest");
            if (isCacheWritable(settings)) {
                try {
                    const handle = await (await getWritableCacheDir(settings)).getFileHandle(name, { create: true });
                    const writer = await handle.createWritable();
                    await writeCacheBytes(writer, new Uint8Array(data));
                    await writer.close();
                    const saved = await handle.getFile();
                    if (saved.size !== bytes) throw new DOMException("Incorrect prepared file size", "NotReadableError");
                    return saved;
                } catch (error) { handleCacheWriteFailure(settings, error); }
            }
            return new Blob([data]);
        } finally {
            data.transfer?.(0);
        }
    }, { signal });
}
