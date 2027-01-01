import { serializeLibraryParts, openLibraryFile, type LibraryBytes_T } from "./library-serializer";
import type { LoadSettings_T } from "@l2js/engine/contracts/config";
import { getAssetSourceId } from "../asset-source";
import { supportsFileStorage, localCacheFull, handleLocalCacheError, stopLocalCache } from "../../browser";
import { DECODE_CACHE_VERSION } from "../decode-version";
import requestWebLock from "../web-lock";
import { startLoadingStep } from "../../loading-profile";
import { SharedDirectory, type SharedCacheMode_T } from "./shared-cache";

let cacheReady: Promise<void>;

const CACHE_TTL_DAYS = 7;
export const CACHE_TTL_MS = CACHE_TTL_DAYS * 24 * 60 * 60 * 1000;

export function getSharedCacheMode(settings: LoadSettings_T): SharedCacheMode_T | null { return settings.cache && settings.cache.shared || null; }

export function isCacheEnabled(settings: LoadSettings_T): boolean {
    return (supportsFileStorage || !!getSharedCacheMode(settings)) && (settings.cache === false ? false : settings.cache?.enabled ?? true);
}

export function isCacheWritable(settings: LoadSettings_T): boolean {
    return isCacheEnabled(settings) && ((!localCacheFull && supportsFileStorage) || getSharedCacheMode(settings) === "write");
}

// Keep reading existing entries. Preparing a shared cache, unlike playing, requires durable writes.
export function handleCacheWriteFailure(settings: LoadSettings_T, error: unknown) {
    if (getSharedCacheMode(settings) === "write") throw error;
    stopLocalCache(error); // a saved copy is optional, so failing to write one must not end the game
}

export function getCacheVersion(settings: LoadSettings_T): number {
    return settings.cache === false ? 0 : settings.cache?.version ?? 0;
}

export function hashSettings(settings: LoadSettings_T, characterBundle = false): string {
    // Keep the existing keys for maps, catalogs and desktop characters.
    const json = JSON.stringify({ ...settings, loadExtendedBoneInfluences: settings.loadExtendedBoneInfluences !== false, cache: undefined, textures: undefined, rgbaTextures: settings.rgbaTextures !== false, decodeWorkerPoolSize: undefined, loadCharacterLods: characterBundle && settings.loadCharacterLods || undefined });
    let hash = 5381;

    for (let i = 0; i < json.length; i++)
        hash = ((hash * 33) ^ json.charCodeAt(i)) >>> 0;

    return hash.toString(16).padStart(8, "0");
}

async function removeOldEntries(dir: FileSystemDirectoryHandle, root: boolean): Promise<void> {
    for await (const entry of dir.values()) {
        const directory = entry.kind === "directory";
        const match = directory ? /^packages\.v(\d+)\.[\da-f]{8}$/.exec(entry.name) : /\.v(\d+)\.[\da-f]{8}(?:\.[a-z]\d+)*\.bin(?:\.tmp)?$/.exec(entry.name);

        if (match && Number(match[1]) !== DECODE_CACHE_VERSION)
            await dir.removeEntry(entry.name, { recursive: directory });
        else if (root && directory && /^(?:http|files-[\da-f]+)(?:-|$)/.test(entry.name))
            await removeOldEntries(entry as FileSystemDirectoryHandle, false);
    }
}

async function checkCacheVersion(dir: FileSystemDirectoryHandle): Promise<void> {
    try {
        await requestWebLock("decode-cache-version", async () => {
            const marker = await dir.getFileHandle("version", { create: true });
            const version = String(DECODE_CACHE_VERSION);
            if (await (await marker.getFile()).text() === version) return;

            await removeOldEntries(dir, true);
            const writer = await marker.createWritable();
            await writer.write(version);
            await writer.close();
        });
    } catch (error) {
        cacheReady = null;
        throw error;
    }
}

function getSharedDir(): FileSystemDirectoryHandle { return new SharedDirectory(`cache/${getAssetSourceId()}`) as unknown as FileSystemDirectoryHandle; }

export async function getWritableCacheDir(settings: LoadSettings_T): Promise<FileSystemDirectoryHandle> {
    return getSharedCacheMode(settings) === "write" ? getSharedDir() : getCacheDir(true);
}

// The own copy goes first: it can hold assets that the prepared one does not have yet.
export async function findCacheFile(settings: LoadSettings_T, read: (dir: FileSystemDirectoryHandle, shared: boolean) => Promise<File | null>): Promise<File | null> {
    for (const shared of [false, true]) {
        if (shared ? !getSharedCacheMode(settings) : !supportsFileStorage) continue;

        try {
            const file = await read(shared ? getSharedDir() : await getCacheDir(false), shared);
            if (file) return file;
        } catch (error) {
            if (!(error instanceof DOMException && error.name === "NotFoundError")) throw error;
        }
    }

    return null;
}

export async function getCacheDir(create: boolean): Promise<FileSystemDirectoryHandle> {
    const root = await navigator.storage.getDirectory();

    const dir = await root.getDirectoryHandle("decode-cache", { create });
    // Even reads can be the first call after an update, when writing the version marker needs space.
    if (!cacheReady && !localCacheFull) cacheReady = checkCacheVersion(dir).catch(handleLocalCacheError);
    if (cacheReady) await cacheReady;

    return dir.getDirectoryHandle(getAssetSourceId(), { create });
}

// Written in pieces: Safari cannot read a large Blob of many parts back.
export async function writeCacheBytes(writable: FileSystemWritableFileStream, bytes: Uint8Array | Blob | LibraryBytes_T): Promise<void> {
    try {
        await writePieces(writable, bytes);
    } catch (error) {
        try { await writable.abort(); } catch { } // releases the unfinished copy
        throw error;
    }
}

async function writePieces(writable: FileSystemWritableFileStream, bytes: Uint8Array | Blob | LibraryBytes_T): Promise<void> {
    const limit = 4 * 1024 * 1024;
    // WebKit can write a view's entire backing buffer, including bytes outside the view.
    if ("parts" in bytes) {
        const buffer = new Uint8Array(Math.min(bytes.byteLength, limit));
        let used = 0;

        for (const part of bytes.parts) {
            const size = part instanceof Blob ? part.size : part.byteLength;

            for (let offset = 0; offset < size;) {
                const length = Math.min(size - offset, buffer.length - used);
                const value = part instanceof Blob ? new Uint8Array(await part.slice(offset, offset + length).arrayBuffer()) : part.subarray(offset, offset + length);

                buffer.set(value, used);
                used += length;
                offset += length;
                if (used === buffer.length) {
                    await writable.write(buffer);
                    used = 0;
                }
            }
        }

        if (used) await writable.write(buffer.slice(0, used));
        return;
    }

    if (bytes instanceof Blob) {
        for (let offset = 0; offset < bytes.size; offset += limit)
            await writable.write(await bytes.slice(offset, offset + limit).arrayBuffer());
        return;
    }

    for (let offset = 0; offset < bytes.byteLength; offset += limit) {
        const part = bytes.subarray(offset, offset + limit);
        await writable.write(part.byteLength === part.buffer.byteLength && part.buffer instanceof ArrayBuffer ? part.buffer : new Uint8Array(part));
    }
}

function hashPackageSettings(settings: LoadSettings_T): string {
    return hashSettings({ cache: settings.cache, textures: "auto", rgbaTextures: false });
}

async function getPackageCacheDir(settings: LoadSettings_T, create: boolean, path: string, dir: FileSystemDirectoryHandle): Promise<FileSystemDirectoryHandle> {
    const packages = await dir.getDirectoryHandle(`packages.v${getCacheVersion(settings)}.${hashPackageSettings(settings)}`, { create });
    return packages.getDirectoryHandle(path.slice(path.lastIndexOf(".") + 1).toLowerCase(), { create });
}

function packageFileName(path: string): string {
    return path.slice(path.lastIndexOf("/") + 1).replace(/\.[^.]+$/, ".bin").toLowerCase();
}

export async function loadCachedPackage(path: string, settings: LoadSettings_T): Promise<any> {
    return readCachedPackage(path, settings, openLibraryFile);
}

export async function getCachedPackageFile(path: string, settings: LoadSettings_T): Promise<File | null> {
    return readCachedPackage(path, settings, file => file);
}

async function readCachedPackage(path: string, settings: LoadSettings_T, read: (file: File) => any): Promise<any> {
    if (!isCacheEnabled(settings) || settings._packageCache === false) return null;
    return requestWebLock(`package:${path}:${hashPackageSettings(settings)}`, async () => {
        const file = await findCacheFile(settings, async root => {
            const dir = await getPackageCacheDir(settings, false, path, root);
            const file = await (await dir.getFileHandle(packageFileName(path))).getFile();
            return file.size ? file : null;
        });
        return file ? read(file) : null;
    }, { mode: "shared" });
}

export async function storeCachedPackage(path: string, settings: LoadSettings_T, data: any): Promise<void> {
    if (!isCacheWritable(settings) || settings._packageCache === false) return;
    const finish = startLoadingStep("cache", path);
    try {
        const sourcePixels = [];
        const entries: Record<string, any> = {};
        for (const [key, entry] of Object.entries(data.entries) as [string, any][]) {
            const source = entry.result?.source;
            if (!source) {
                entries[key] = entry;
                continue;
            }
            const pixelIndex = sourcePixels.length;
            const pixels = source.pixelIndex === undefined ? source : data.sourcePixels[source.pixelIndex];
            sourcePixels.push({ data: pixels.data, paletteRed: pixels.paletteRed });
            entries[key] = { ...entry, result: { ...entry.result, source: { ...source, data: null, paletteRed: null, pixelIndex } } };
        }
        const stored = { ...data, entries, sourcePixels };
        const bytes = serializeLibraryParts(stored);
        await requestWebLock(`package:${path}:${hashPackageSettings(settings)}`, async () => {
            const dir = await getPackageCacheDir(settings, true, path, await getWritableCacheDir(settings));
            const name = packageFileName(path);
            const handle = await dir.getFileHandle(name, { create: true });
            const writable = await handle.createWritable();
            await writeCacheBytes(writable, bytes);
            await writable.close();
        });
    } catch (error) {
        handleCacheWriteFailure(settings, error);
    } finally {
        finish();
    }
}
