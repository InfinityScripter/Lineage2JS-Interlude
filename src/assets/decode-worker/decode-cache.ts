import { serializeLibraryParts, isSerializedLibrary, openLibraryFile, hydrateLibraryFile, type LibraryBytes_T, type SeekableLibrary_T } from "./library-serializer";
import type { LoadSettings_T } from "@l2js/engine/contracts/config";
import type { RejectedSector_T, SectorProgress_T } from "./decode-protocol";
import { openAssetCatalog, storeAssetCatalog } from "./asset-catalog";
import { restorePackageAssets } from "./package-cache";
import { getServedAssets, hasStreamedPack, isETC2 } from "../asset-source";
import { readPreparedPart, receivePrepared, InvalidPreparedSector } from "./prepared-download";
import { chooseEntry, prepareEntry } from "./prepared-entry";
import { preparedSoundUri } from "./prepared-sounds";
import { restoreDecorations } from "../decoders/prepared-decorations";
import { restorePreparedBatches } from "../decoders/batch-data";
import requestWebLock from "../web-lock";
import { startLoadingStep } from "../../loading-profile";
import { CACHE_TTL_MS, isCacheEnabled, isCacheWritable, getCacheVersion, hashSettings, getCacheDir, getWritableCacheDir, findCacheFile, getSharedCacheMode, writeCacheBytes, handleCacheWriteFailure } from "./cache-storage";

const ASSET_CATALOGS = ["npc_runtime", "skill_visuals", "effect_templates", "character_effects", "character_sounds", "character_equipment", "character_parts"];
const COPY_SIZE = 32 * 1024 * 1024;
let lastPrefetch: { version: string, file: string, signal: AbortSignal, until: number } = null;

let progressHandler: (progress: SectorProgress_T, rejected?: RejectedSector_T) => void;

export function setSectorProgressHandler(handler: typeof progressHandler): void {
    progressHandler = handler;
}

export function reportSectorProgress(detail: SectorProgress_T, rejected?: RejectedSector_T): void {
    // Drop a malformed file from this pack's manifest in the worker and the page.
    // A replacement worker must not fetch it again while the original files retry.
    const assets = getServedAssets();
    if (rejected && assets.version === rejected.version) delete assets[rejected.variant ?? "prepared"]?.[rejected.file];
    if (progressHandler) progressHandler(detail, rejected);
    else globalThis.window?.dispatchEvent(new CustomEvent("l2-sector-progress", { detail }));
}

function isAssetCatalog(sectorName: string): boolean { return ASSET_CATALOGS.includes(sectorName); }

const CHARACTER_BUNDLE = /^character_\d+_/;

function cacheFileName(sectorName: string, settings: LoadSettings_T): string {
    return `${sectorName}.v${getCacheVersion(settings)}.${hashSettings(settings, CHARACTER_BUNDLE.test(sectorName))}.bin`;
}

function preparedSize(file: string, settings: LoadSettings_T): number {
    if (settings._packageCache !== false || getSharedCacheMode(settings) || !hasStreamedPack() || settings.cache === false || settings.cache?.enabled === false) return 0;
    return getServedAssets().prepared?.[file] || 0;
}

export function hasPreparedSector(sector: string, settings: LoadSettings_T): boolean {
    return !!preparedSize(cacheFileName(sector, settings), settings);
}

export function reportSectorFile(sector: string, settings: LoadSettings_T, file: Blob, state: "cache" | "fallback"): void {
    if (hasPreparedSector(sector, settings))
        reportSectorProgress({ sector, state, loaded: file.size, total: file.size });
}

function allowExtraRequests(settings: LoadSettings_T): boolean {
    const connection = (navigator as any).connection;
    return !connection?.saveData && !/2g$/.test(connection?.effectiveType) && isCacheWritable(settings);
}

async function downloadSector(sector: string, settings: LoadSettings_T, signal?: AbortSignal, cachedOnly = false): Promise<{ file: Blob, directory?: Blob } | null> {
    const file = cacheFileName(sector, settings);
    const { version, preparedParts, preparedETC2, preparedETC2Entry, preparedDXTEntry } = getServedAssets();
    const fullSize = preparedSize(file, settings);
    if (!fullSize || signal?.aborted) return null;
    const complete = (isETC2 && preparedETC2?.[file]) || preparedParts?.[file];
    const entry = isETC2 ? preparedETC2Entry?.[file] : settings.rgbaTextures === false ? preparedDXTEntry?.[file] : undefined;
    const parts = entry ? await chooseEntry(complete, entry, settings) : complete;
    if (signal?.aborted || cachedOnly && !parts) return null;

    const bytes = parts ? parts.reduce((sum, [, size]) => sum + size, 0) : fullSize;
    const priority = signal ? "low" : "high";
    let received = 0, lastUpdate = 0;
    const report = (state: SectorProgress_T["state"], rejected?: RejectedSector_T) =>
        reportSectorProgress({ sector, state, loaded: received, total: bytes }, rejected);
    function progress(loaded: number) {
        received = Math.max(received, loaded);
        const now = performance.now();
        if (now - lastUpdate >= 100) {
            lastUpdate = now;
            report("downloading");
        }
    }

    try {
        if (parts) {
            const files: Blob[] = [];
            const controller = new AbortController();
            const cancel = () => controller.abort();
            let next = 0, downloaded = false;
            async function readParts() {
                while (next < parts.length) {
                    const index = next++;
                    let counted = 0;
                    const data = await readPreparedPart(parts[index], settings, {
                        signal: controller.signal, cachedOnly, priority,
                        progress(count) {
                            if (count <= counted || controller.signal.aborted) return;
                            if (!downloaded) report("downloading");
                            downloaded = true;
                            progress(received + count - counted);
                            counted = count;
                        }
                    });
                    controller.signal.throwIfAborted();
                    if (!data) return;
                    if (signal && !(data instanceof File)) throw new Error("Cannot save prefetched map part");
                    files[index] = data;
                    received += data.size - counted;
                }
            }
            signal?.addEventListener("abort", cancel, { once: true });
            const readers = [readParts()];
            if (!cachedOnly && allowExtraRequests(settings)) readers.push(readParts());
            try {
                await Promise.all(readers);
            } catch (error) {
                cancel();
                await Promise.allSettled(readers);
                throw error;
            } finally {
                signal?.removeEventListener("abort", cancel);
            }
            if (files.length !== parts.length) return null;
            const directory = parts === entry ? files[0] : undefined;
            const result = new Blob(directory ? files.slice(1) : files);
            if (!isSerializedLibrary(await result.slice(0, 5).arrayBuffer())) throw new InvalidPreparedSector("Invalid prepared map");
            signal?.throwIfAborted();
            report(!downloaded ? "cache" : files.every(part => part instanceof File) ? "saved" : "memory");
            return { file: result, directory };
        }

        report("downloading");
        return await receivePrepared(file, bytes, { signal, progress, priority }, async (body, aborted) => {
            let handle: FileSystemFileHandle, writable: FileSystemWritableFileStream;
            if (isCacheWritable(settings)) {
                try {
                    handle = await (await getWritableCacheDir(settings)).getFileHandle(file, { create: true });
                    writable = await handle.createWritable();
                } catch (error) { handleCacheWriteFailure(settings, error); }
            }
            if (!writable) {
                if (signal) {
                    await body.cancel();
                    report("fallback");
                    return null;
                }
                const data = await new Response(body).blob();
                report("memory");
                return { file: data };
            }
            await body.pipeTo(writable, { signal: aborted });
            const saved = await handle.getFile();
            report("saved");
            return { file: saved };
        }, true);
    } catch (error) {
        report(signal?.aborted ? "cancelled" : "fallback", error instanceof InvalidPreparedSector ? { file, version } : undefined);
        if (error instanceof DOMException && error.name === "QuotaExceededError") handleCacheWriteFailure(settings, error);
        if (!signal?.aborted) console.warn(`[decode-cache] cannot download '${sector}', using the original files:`, error);
        return null;
    }
}

// A worker queues behind the same file lock. If the speculative transfer failed
// (including a full disk), read the original parts instead of fetching the city twice.
export function skipPreparedDownload(sector: string, settings: LoadSettings_T): boolean {
    const file = cacheFileName(sector, settings);
    return !preparedSize(file, settings) || !!lastPrefetch && !lastPrefetch.signal.aborted && performance.now() < lastPrefetch.until &&
        lastPrefetch.version === getServedAssets().version && lastPrefetch.file === file;
}

export async function prefetchTown(sector: string, signal: AbortSignal, settings: LoadSettings_T): Promise<void> {
    if (signal.aborted || !navigator.locks || !allowExtraRequests(settings)) return;
    const file = cacheFileName(sector, settings);
    if (skipPreparedDownload(sector, settings)) return;
    // Keep the worker behind the same transfer until its lock is released, even on a slow link.
    const attempt = lastPrefetch = { version: getServedAssets().version, file, signal, until: Infinity };
    let started = false;
    try {
        await requestWebLock(file, async () => {
            const cached = await getCachedFile(sector, settings);
            if (signal.aborted) return;
            if (cached) {
                reportSectorFile(sector, settings, cached, "cache");
                return;
            }
            started = true;
            await downloadSector(sector, settings, signal);
        }, { signal });
    } finally {
        attempt.until = started ? performance.now() + 15000 : 0;
    }
}

async function getCachedFile(sectorName: string, settings: LoadSettings_T): Promise<File | null> {
    if (!isCacheEnabled(settings)) return null;

    try {
        return await findCacheFile(settings, async (dir, shared) => {
            const handle = await dir.getFileHandle(cacheFileName(sectorName, settings));
            const file = await handle.getFile();

            // An unlocked presence check can see the empty file before the writer commits.
            if (!file.size) return null;
            if (!shared && Date.now() - file.lastModified > CACHE_TTL_MS || !isAssetCatalog(sectorName) && !isSerializedLibrary(await file.slice(0, 5).arrayBuffer())) {
                try { await dir.removeEntry(handle.name); } catch (e) { }
                return null;
            }

            return file;
        });
    } catch (e) {
        console.warn(`[decode-cache] failed to inspect cached sector '${sectorName}', re-decoding:`, e);
        return null;
    }
}

export async function hasCachedLibrary(sectorName: string, settings: LoadSettings_T): Promise<boolean> {
    return (await getCachedFile(sectorName, settings)) !== null;
}

export async function loadCachedLibrary(sectorName: string, settings: LoadSettings_T): Promise<any | null> {
    const seekable = await openCachedLibrary(sectorName, settings);

    if (!seekable) return null;

    try {
        return await hydrateLibraryFile(seekable);
    } catch (e) {
        console.warn(`[decode-cache] failed to read cached sector '${sectorName}', re-decoding:`, e);
        return null;
    }
}

export async function openCachedLibrary(sectorName: string, settings: LoadSettings_T, preparePackageAsset: (value: any, name: string, uuid: string) => any = null, skipPrepared = skipPreparedDownload(sectorName, settings), owned?: WeakSet<ArrayBuffer>): Promise<SeekableLibrary_T | null> {
    const fileName = cacheFileName(sectorName, settings);
    if (!isCacheEnabled(settings) && !preparedSize(fileName, settings)) return null;

    return requestWebLock(fileName, () => read(false));

    async function read(retryFull: boolean): Promise<SeekableLibrary_T | null> {
        const local = retryFull ? null : await getCachedFile(sectorName, settings);
        const assets = getServedAssets();
        const variant = isETC2 ? "preparedETC2Entry" : "preparedDXTEntry";
        const download = local ? null : await downloadSector(sectorName, settings, undefined, !retryFull && skipPrepared);
        const file = local ?? download?.file;
        if (!file) return null;

        try {
            const seekable = isAssetCatalog(sectorName) ? await openAssetCatalog(file) : await openLibraryFile(file);
            if (/^\d{2}_\d{2}$/.test(sectorName) && seekable.library.sector?.join("_") !== sectorName)
                throw new Error("Cached coordinates do not match " + sectorName);
            const library = seekable.library;
            const layers = download?.directory ? await prepareEntry(seekable, download.directory) : [];
            if (download?.directory && !library.preparedSounds) throw new Error("Incomplete entry map");
            if (library.preparedSounds) {
                for (const [name, part] of library.preparedSounds) {
                    const sound = library.soundBlobCache.get(name);
                    if (sound?.assetName !== name || sound.data) throw new Error("Invalid prepared sound: " + name);
                    sound.uri = preparedSoundUri(part);
                }
                delete library.preparedSounds;
                await hydrateLibraryFile(seekable, [library.geometries, library.staticMeshBatches, layers], owned);
                restoreDecorations(layers);
                restorePreparedBatches(library, owned);
            }
            seekable.packageBuffers = new Set();
            if (!await restorePackageAssets(seekable.library, settings, preparePackageAsset, seekable.packageBuffers)) {
                reportSectorFile(sectorName, settings, file, "fallback");
                return null;
            }
            if (local) reportSectorFile(sectorName, settings, local, "cache");
            return seekable;
        } catch (e) {
            // A valid digest can still describe a malformed optional directory.
            // Reuse the unchanged parts under this lock before trying raw assets.
            if (download?.directory && !retryFull && getServedAssets() === assets) {
                console.warn(`[decode-cache] invalid entry for '${sectorName}', using the complete map:`, e);
                reportSectorProgress({ sector: sectorName, state: "fallback", loaded: file.size, total: file.size },
                    { file: fileName, version: assets.version, variant });
                return read(true);
            }
            reportSectorFile(sectorName, settings, file, "fallback");
            if (isAssetCatalog(sectorName) && file instanceof File) {
                const dir = await getCacheDir(false);

                try { await dir.removeEntry(cacheFileName(sectorName, settings)); } catch (e) { }
            }
            console.warn(`[decode-cache] failed to open cached sector '${sectorName}', re-decoding:`, e);
            return null;
        }
    }
}

export async function loadCachedLibraryBuffer(sectorName: string, settings: LoadSettings_T): Promise<ArrayBuffer | null> {
    const file = await getCachedFile(sectorName, settings);

    return file ? file.arrayBuffer() : null;
}

export async function readCachedLibrary<T>(sectorName: string, settings: LoadSettings_T, read: (file: File) => Promise<T>): Promise<T> {
    return requestWebLock(cacheFileName(sectorName, settings), async () => {
        const file = await getCachedFile(sectorName, settings);

        if (!file) throw new Error(`Missing cached library '${sectorName}'.`);

        return read(file);
    }, { mode: "shared" });
}

export async function storeCachedLibraryDurable(sectorName: string, settings: LoadSettings_T, library: any, seekable: SeekableLibrary_T = null, shouldReplace: (cached: any) => boolean = null): Promise<number> {
    if (!isCacheWritable(settings)) return 0;
    const finish = startLoadingStep("cache", sectorName);
    try {

        if (isAssetCatalog(sectorName)) { // grows in place, so it stays in the browser; shareCatalogs copies it to the server
            const isShared = !!seekable && !(seekable.file instanceof File);
            if (!globalThis.isSecureContext || isShared && getSharedCacheMode(settings) !== "write") return 0;

            const dir = await getCacheDir(true);
            const handle = await dir.getFileHandle(cacheFileName(sectorName, settings), { create: true });

            return await requestWebLock(cacheFileName(sectorName, settings), async () => {
                if (isShared && !(await handle.getFile()).size) {
                    const writable = await handle.createWritable();
                    for (let start = 0; start < seekable.file.size; start += COPY_SIZE)
                        await writable.write(await seekable.file.slice(start, start + COPY_SIZE).arrayBuffer());
                    await writable.close();
                }
                return storeAssetCatalog(handle, library.entries, seekable);
            });
        }

        return await requestWebLock(cacheFileName(sectorName, settings), async () => {
            if (sectorName.startsWith("npc_") || CHARACTER_BUNDLE.test(sectorName)) {
                const file = await getCachedFile(sectorName, settings);

                if (file) {
                    if (!shouldReplace) return 0;

                    let cached: SeekableLibrary_T = null;
                    try { cached = await openLibraryFile(file); }
                    catch (e) { console.warn(`[decode-cache] failed to read cached sector '${sectorName}', replacing:`, e); }
                    if (cached && !shouldReplace(cached.library)) return 0;
                }
            }

            const bytes = serializeLibraryParts(library, seekable);

            await writeCacheFile(settings, cacheFileName(sectorName, settings), sectorName, bytes, seekable);

            return bytes.byteLength;
        });
    } catch (error) {
        handleCacheWriteFailure(settings, error);
        return 0;
    } finally {
        finish();
    }
}

export async function storeCachedLibraryBufferDurable(sectorName: string, settings: LoadSettings_T, buffer: ArrayBuffer): Promise<void> {
    if (!isCacheWritable(settings)) return;

    await writeCacheFile(settings, cacheFileName(sectorName, settings), sectorName, new Uint8Array(buffer));
}

async function writeCacheFile(settings: LoadSettings_T, fileName: string, sectorName: string, bytes: Uint8Array | Blob | LibraryBytes_T, seekable: SeekableLibrary_T = null): Promise<void> {
    const dir = await getWritableCacheDir(settings);
    const temporaryName = `${fileName}.tmp`;

    if (seekable) {
        const temporary = await dir.getFileHandle(temporaryName, { create: true });
        const writable = await temporary.createWritable();

        await writeCacheBytes(writable, bytes);
        await writable.close();
        if (typeof (temporary as any).move === "function") {
            await (temporary as any).move(fileName);
            return;
        }
        bytes = await temporary.getFile();
    }

    const handle = await dir.getFileHandle(fileName, { create: true });
    const writable = await handle.createWritable();

    await writeCacheBytes(writable, bytes);
    await writable.close();
    if (seekable) await dir.removeEntry(temporaryName);

    console.log(`[decode-cache] cached sector '${sectorName}' (${((bytes instanceof Blob ? bytes.size : bytes.byteLength) / 1024 / 1024).toFixed(1)} MB)`);
}

export async function shareCatalogs(settings: LoadSettings_T): Promise<void> {
    if (getSharedCacheMode(settings) !== "write" || !globalThis.isSecureContext) return;

    const local = await getCacheDir(true), shared = await getWritableCacheDir(settings);

    for (const name of ASSET_CATALOGS) {
        const fileName = cacheFileName(name, settings);

        await requestWebLock(fileName, async () => {
            const file = await local.getFileHandle(fileName).then(handle => handle.getFile()).catch((): File => null);
            const target = await shared.getFileHandle(fileName);
            const stored = file && await target.getFile().catch((): File => null);

            if (!file || stored && stored.size >= file.size) return;

            const writable = await target.createWritable();
            await writable.write(file);
            await writable.close();
        }, { mode: "shared" });
    }
}

export async function sweepDecodeCache(settings: LoadSettings_T): Promise<void> {
    if (!isCacheEnabled(settings) || !globalThis.isSecureContext) return;

    let dir: FileSystemDirectoryHandle;

    try {
        dir = await getCacheDir(false);
    } catch (e) {
        return; // no cache directory yet
    }

    const doomed: string[] = [];

    for await (const [name, handle] of (dir as any).entries() as AsyncIterable<[string, FileSystemHandle]>) {
        if (handle.kind !== "file") continue;

        try {
            const file = await (handle as FileSystemFileHandle).getFile();

            if (Date.now() - file.lastModified > CACHE_TTL_MS) doomed.push(name);
        } catch (e) { } // unreadable entry - leave it alone
    }

    for (const name of doomed) {
        try { await dir.removeEntry(name); } catch (e) { }
    }

    if (doomed.length > 0)
        console.log(`[decode-cache] swept ${doomed.length} cache entries`);
}
