import type { ILazyAssetHandle, IReadyAssetHandle } from "@l2js/core";
import fetchAsset, { getAssetFiles, getAssetFile, openAssetFile, openAssetReader, getRawAssetSourceId, getServedAssets, isServedAsset, readsParts } from "../asset-source";
import type { LoadSettings_T } from "@l2js/engine/contracts/config";
import requestWebLock from "../web-lock";
import { handleLocalCacheError, isFirefox, localCacheFull, supportsFileStorage } from "../../browser";
import { openSharedFile, SharedFile } from "../decode-worker/shared-cache";

type FileSystemSyncAccessHandle_T = {
    read(buffer: BufferSource, options?: { at: number }): number;
    getSize(): number;
    close(): void;
};

type SyncFileSystemFileHandle_T = FileSystemFileHandle & { createSyncAccessHandle?(options?: { mode: "read-only" }): Promise<FileSystemSyncAccessHandle_T> };

const cacheWindows = new Map<string, { buffer: ArrayBuffer, byteLength: number }>();
const MAX_WINDOW_BYTES = 64 * 1024 * 1024;
let cachedWindowBytes = 0;

function discardWindow(key: string) {
    const entry = cacheWindows.get(key);
    if (!entry) return;
    cacheWindows.delete(key);
    cachedWindowBytes -= entry.byteLength;
}

const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
let cacheDatabase: Promise<IDBDatabase> = null;
let sourceId = 0;
const retainedAssets = new Set<string>();
const convertedAssets = new Map<string, { settings: LoadSettings_T, identity: string }>();

export function queueConvertedAssetRelease(path: string, settings: LoadSettings_T, identity: string): void {
    if (!/\.(usx|utx|uax)$/i.test(path)) throw new Error(`Cannot release unconverted package '${path}'.`);
    if (!retainedAssets.has(path)) convertedAssets.set(path, { settings, identity });
}

export async function retainAssetSource(path: string): Promise<void> {
    convertedAssets.delete(path);
    if (retainedAssets.has(path)) return;
    await touchCachedFile(`native:asset-cache/${getRawAssetSourceId()}/${path.toLowerCase()}`);
    retainedAssets.add(path);
}

export async function isAssetSourceRetained(path: string): Promise<boolean> {
    // Without a writable index we can't safely decide that another worker no longer needs it.
    if (localCacheFull || retainedAssets.has(path)) return true;
    const transaction = await openCacheTransaction();
    return new Promise((resolve, reject) => {
        const request = transaction.objectStore("files").get(`native:asset-cache/${getRawAssetSourceId()}/${path.toLowerCase()}`);
        transaction.oncomplete = () => resolve(request.result !== undefined);
        transaction.onabort = () => reject(transaction.error);
    });
}

async function releaseConvertedAssets(): Promise<void> {
    if (!convertedAssets.size) return;
    await requestWebLock("asset-cache-work", async lock => {
        if (lock) await releaseConvertedFiles();
    }, { ifAvailable: true });
}

async function releaseConvertedFiles(): Promise<void> {
    const { loadCachedPackage } = await import("../decode-worker/cache-storage");
    const { validatePackageResolver, canReleasePackageSource } = await import("./package-resolver");
    for (const [path, converted] of convertedAssets) {
        const cachePath = `asset-cache/${getRawAssetSourceId()}/${path.toLowerCase()}`;
        await requestWebLock(`asset-reader:${cachePath}`, async lock => {
            if (!lock) return;
            const cached = await loadCachedPackage(path, converted.settings);
            if (!cached?.library.complete || cached.library.identity !== converted.identity || !await canReleasePackageSource(cached.library, converted.settings)) {
                convertedAssets.delete(path);
                return;
            }
            validatePackageResolver(cached.library);
            await requestWebLock("asset-cache-tree", async () => {
                const parts = cachePath.split("/");
                const name = parts.pop();
                let dir = await navigator.storage.getDirectory();
                try {
                    for (const part of parts) dir = await dir.getDirectoryHandle(part);
                    await dir.removeEntry(name);
                    await touchCachedFile(cachePath, null);
                } catch (error) {
                    if (!(error instanceof DOMException && error.name === "NotFoundError")) throw error;
                }
                convertedAssets.delete(path);
            }, { mode: "shared" });
        }, { ifAvailable: true });
    }
}

function getCacheDatabase(): Promise<IDBDatabase> {
    if (cacheDatabase) return cacheDatabase;

    const request = indexedDB.open("asset-cache-access", 1);
    const opening = new Promise<IDBDatabase>((resolve, reject) => {
        request.onupgradeneeded = () => request.result.createObjectStore("files");
        request.onerror = () => {
            invalidate();
            reject(request.error);
        };
        request.onsuccess = () => {
            const database = request.result;

            database.onclose = invalidate;
            database.onversionchange = () => {
                database.close();
                invalidate();
            };
            resolve(database);
        };
    });

    function invalidate() {
        if (cacheDatabase === opening) cacheDatabase = null;
    }

    return cacheDatabase = opening;
}

async function openCacheTransaction(mode: IDBTransactionMode = "readonly"): Promise<IDBTransaction> {
    const opening = getCacheDatabase();
    const database = await opening;

    try {
        return database.transaction("files", mode);
    } catch (error) {
        if (!(error instanceof DOMException) || error.name !== "InvalidStateError") throw error;

        if (cacheDatabase === opening) cacheDatabase = null;
        return (await getCacheDatabase()).transaction("files", mode);
    }
}

async function touchCachedFile(path: string, touched: number = Date.now()): Promise<void> {
    if (localCacheFull) return;
    const transaction = await openCacheTransaction("readwrite");

    await new Promise<void>((resolve, reject) => {
        const store = transaction.objectStore("files");

        if (touched === null) store.delete(path);
        else store.put(touched, path);
        transaction.oncomplete = () => resolve();
        transaction.onabort = () => reject(transaction.error);
    }).catch(handleLocalCacheError);
}

async function getCacheAccess(): Promise<Map<string, number>> {
    const transaction = await openCacheTransaction();

    return new Promise((resolve, reject) => {
        const store = transaction.objectStore("files");
        const keys = store.getAllKeys(), values = store.getAll();

        transaction.oncomplete = () => resolve(new Map(keys.result.map((key, index) => [key as string, values.result[index]])));
        transaction.onabort = () => reject(transaction.error);
    });
}

async function fetchCached(path: string, create = !localCacheFull): Promise<LazyFileSystemHandle | null> {
    try {
        return await new Promise<LazyFileSystemHandle>((resolve, reject) => { void holdCachedFile(path, create, resolve, reject); });
    } catch (error) {
        handleLocalCacheError(error);
        return null;
    }
}

// The light version saved by the site before the start. Anything wrong with it means reading from the server.
async function openSavedFile(path: string): Promise<LazyFileSystemHandle | null> {
    if (!supportsFileStorage || !navigator.locks || !readsParts()) return null;
    try {
        return await fetchCached(path, false);
    } catch (error) {
        console.warn(`Saved copy of '${path}' is unavailable`, error);
        return null;
    }
}

export async function hasSavedFile(path: string): Promise<boolean> {
    if (!supportsFileStorage || !navigator.locks) return false;
    try {
        const parts = `asset-cache/${getRawAssetSourceId()}/${path.toLowerCase()}`.split("/").filter(Boolean), name = parts.pop();
        let dir = await navigator.storage.getDirectory();
        for (const part of parts) dir = await dir.getDirectoryHandle(part);
        return (await (await dir.getFileHandle(name)).getFile()).size > 0;
    } catch {
        return false;
    }
}

async function holdCachedFile(path: string, create: boolean, resolve: (handle: LazyFileSystemHandle) => void, reject: (error: any) => void): Promise<void> {
    const cachePath = `asset-cache/${getRawAssetSourceId()}/${path.toLowerCase()}`;

    try {
        await requestWebLock(`asset-reader:${cachePath}`, async () => {
            let release: () => void;
            const closed = new Promise<void>(resolve => release = resolve);
            const handle = await requestWebLock("asset-cache-tree", () => populateCachedFile(path, cachePath, release, create), { mode: "shared" });

            resolve(handle);
            if (handle) {
                await closed;
                await requestWebLock("asset-cache-tree", () => touchCachedFile(cachePath), { mode: "shared" });
            }
        }, { mode: "shared" });
    } catch (error) {
        if (!create && error instanceof DOMException && error.name === "NotFoundError") resolve(null);
        else reject(error);
    } finally {
        try {
            await requestWebLock("asset-cache-work", async work => {
                if (!work) return;

                await requestWebLock(`asset-reader:${cachePath}`, async lock => {
                    if (!lock) return;

                    const parts = cachePath.split("/").filter(Boolean);
                    const name = parts.pop();
                    let dir = await navigator.storage.getDirectory();

                    for (const part of parts) dir = await dir.getDirectoryHandle(part);
                    if (!(await (await dir.getFileHandle(name)).getFile()).size) await dir.removeEntry(name);
                }, { ifAvailable: true });
            }, { ifAvailable: true });
        } catch (error) {
            if (!(error instanceof DOMException && error.name === "NotFoundError"))
                console.warn(`[asset-cache] failed to release '${path}':`, error);
        }
    }
}

export async function sweepAssetCache(force: boolean = false): Promise<void> {
    if (!supportsFileStorage || !navigator.locks) return;

    await requestWebLock("asset-cache-work", async lock => {
        if (lock) await sweepCachedTree(force);
    }, { ifAvailable: true });
}

async function sweepCachedTree(force: boolean): Promise<void> {
    await requestWebLock("asset-cache-tree", async () => {
        const access = await getCacheAccess();

        if (!force && Date.now() - (access.get("sweep") || 0) < 60 * 60 * 1000) return;

        const root = await navigator.storage.getDirectory();
        let dir: FileSystemDirectoryHandle;

        try { dir = await root.getDirectoryHandle("asset-cache"); }
        catch (error) {
            if (error instanceof DOMException && error.name === "NotFoundError") return;
            throw error;
        }

        if (await sweepCachedFiles(dir, "asset-cache", access)) await root.removeEntry("asset-cache");
        await touchCachedFile("sweep");
    });
}

async function sweepCachedFiles(dir: FileSystemDirectoryHandle, path: string, access: Map<string, number>): Promise<boolean> {
    let empty = true;

    for await (const [name, handle] of (dir as any).entries() as AsyncIterable<[string, FileSystemHandle]>) {
        const cachePath = `${path}/${name}`;

        if (handle.kind === "directory") {
            if (await sweepCachedFiles(handle as FileSystemDirectoryHandle, cachePath, access)) await dir.removeEntry(name);
            else empty = false;
            continue;
        }

        const removed = await requestWebLock(`asset-reader:${cachePath}`, async lock => {
            if (!lock) return false;

            try {
                const file = await (handle as FileSystemFileHandle).getFile();

                if (file.size && Date.now() - (access.get(cachePath) ?? file.lastModified) < CACHE_TTL_MS) return false;

                await dir.removeEntry(name);
                await touchCachedFile(cachePath, null);
            } catch (error) {
                if (error instanceof DOMException && error.name === "NotFoundError") return true;
                if (error instanceof DOMException && error.name === "NoModificationAllowedError") return false;
                throw error;
            }
            return true;
        }, { ifAvailable: true });

        if (!removed) empty = false;
    }

    return empty;
}

async function populateCachedFile(path: string, cachePath: string, release: () => void, create: boolean): Promise<LazyFileSystemHandle> {
    const root = await navigator.storage.getDirectory();

    const parts = cachePath.split("/").filter(Boolean);
    const baseName = parts.pop()!;

    let dir: FileSystemDirectoryHandle = root;
    for (const part of parts) {
        dir = await dir.getDirectoryHandle(part, { create });
    }

    const fh = await dir.getFileHandle(baseName, { create });

    if (!create && !(await fh.getFile()).size) return null;

    // multiple decode workers can race to populate the same shared package (native/core/
    // engine.u) on a cold cache - a named lock serializes the fetch+write so only one
    // context does it; the rest just wait, then see the now-populated file below
    await requestWebLock(`asset-cache:${cachePath}`, async () => {
        const existingFile = await fh.getFile();

        if (existingFile.size === 0) {
            const response = await fetchAsset(path);

            if (!response.ok) throw new Error(`${path}: ${response.statusText}`);

            const writable = await fh.createWritable();
            await response.body!.pipeTo(writable);
        }
        await touchCachedFile(cachePath);
    });

    return new LazyFileSystemHandle(fh, path, release);
}

async function uncachedFetch(path: string): Promise<IReadyAssetHandle> {
    let response = await fetchAsset(path);

    // A failed shared table would leave every dependent NPC missing until the next login.
    if (readsParts() && /\.dat$/i.test(path) && [502, 503, 504].includes(response.status) && !response.headers.has("Retry-After")) {
        await response.body?.cancel();
        await new Promise(resolve => setTimeout(resolve, 300));
        response = await fetchAsset(path);
    }

    if (!response.ok) throw new Error(`${path}: ${response.statusText}`);

    const buffer = await response.arrayBuffer();

    return new ReadAssetHandle(buffer);
}

let onPartRead: (address: string) => void;

export function setPartReadHandler(handler: typeof onPartRead) { onPartRead = handler; }

class PartsReader implements FileSystemSyncAccessHandle_T {
    protected readonly file: SharedFile;
    public readonly windowSize: number;
    public readonly streamAnimation: boolean;

    public constructor(file: SharedFile) {
        this.file = file;
        this.streamAnimation = !!getServedAssets().parts && /\.ukx$/i.test(file.name);
        // These maps and UI textures are read sequentially. Audio and character files have sparse reads.
        this.windowSize = /^(?:l2ui(?:_ch3)?\.utx|l2zonename\.utx|\d+_\d+\.unr)$/i.test(file.name) ? 524288 : 262144;
    }

    public read(buffer: BufferSource, { at }: { at: number }): number {
        const target = buffer as Uint8Array, part = this.file.slice(at, at + target.byteLength);
        onPartRead?.(part.address);
        const bytes = new Uint8Array(part.readSync());
        target.set(bytes);
        return bytes.length;
    }

    public getSize(): number { return this.file.size; }
    public close(): void { }
}

export async function fetchAssetHandle(path: string): Promise<ILazyAssetHandle> {
    if (isServedAsset(path)) return uncachedFetch(path) as unknown as ILazyAssetHandle;

    const file = getAssetFile(path) || await openAssetFile(path);

    if (file) return new ReadFileHandle(file);

    const saved = await openSavedFile(path);

    if (saved) return saved;

    if (supportsFileStorage && navigator.locks && !readsParts() && (!getAssetFiles() || /\.int$/i.test(path))) {
        const cached = await fetchCached(path);
        if (cached) return cached;
    }

    return uncachedFetch(path) as unknown as ILazyAssetHandle;
}

export async function fetchPackageSource(path: string): Promise<FileAssetSource> {
    if (isServedAsset(path)) return null;

    if (!(globalThis as any).WorkerGlobalScope) return null;

    const file = getAssetFile(path) || await openAssetFile(path);

    if (file) return new FileAssetSource(file);

    const saved = await openSavedFile(path);

    if (saved) return saved.getSource();

    if (readsParts()) {
        const url = path.split("/").map(encodeURIComponent).join("/");
        const parts = getServedAssets().parts;
        const size = parts?.sizes[path.replace(/^\/?assets\//, "").toLowerCase()];
        const remote = size ? new SharedFile(url, parts.modified, size) : await openSharedFile(url);
        return new FileAssetSource(new PartsReader(remote));
    }

    if (supportsFileStorage && navigator.locks) {
        const cached = await fetchCached(path);
        if (cached) return cached.getSource();
    }

    const reader = await openAssetReader(path);

    return reader ? new FileAssetSource(reader) : null;
}

export async function withAssetSources(callback: () => Promise<void>): Promise<void> {
    if (!globalThis.isSecureContext || !navigator.locks) return callback();

    await requestWebLock("asset-cache-work", callback, { mode: "shared" });
}

export async function releaseAssetSources(): Promise<void> {
    if (!supportsFileStorage || !navigator.locks) return;

    await releaseConvertedAssets();
    await sweepAssetCache();
}

class FileAssetSource {
    public readonly size: number;
    protected readonly cachePrefix = `${sourceId++}:`;
    protected file: FileSystemSyncAccessHandle_T | File;
    protected reader: { readAsArrayBuffer(blob: Blob): ArrayBuffer };
    protected buffer = new ArrayBuffer(0);
    protected offset = 0;
    protected window = { offset: 0, view: new DataView(this.buffer) };
    protected key: number = undefined;
    protected contentOffset = 0;
    protected release: () => void;
    protected readonly windowSize: number;

    public constructor(file: FileSystemSyncAccessHandle_T | File, release: () => void = null) {
        this.file = file;
        this.windowSize = file instanceof File ? 1048576 : file instanceof PartsReader ? file.windowSize : 65536;
        this.release = release;
        this.size = file instanceof File ? file.size : file.getSize();
        if (file instanceof File) this.reader = new (globalThis as any).FileReaderSync();
    }

    public read(offset: number, length: number): DataView {
        const window = this.readWindow(offset, length);
        return new DataView(window.view.buffer, offset - window.offset, length);
    }

    public readWindow(offset: number, length: number) {
        if (offset < 0 || length < 0 || offset + length > this.size) throw new Error(`Asset read outside file: ${offset}+${length}/${this.size}`);

        if (offset < this.offset || offset + length > this.offset + this.buffer.byteLength) {
            const nextOffset = Math.floor(offset / this.windowSize) * this.windowSize;
            const cacheKey = `${this.cachePrefix}${nextOffset}`;
            let buffer = cacheWindows.get(cacheKey)?.buffer;

            // Leave both windows intact until the whole replacement has been read.
            if (!buffer || offset + length > nextOffset + buffer.byteLength) {
                // Animation frames often straddle a boundary by just a byte or two.
                // Finish that window in one request. Sparse audio and textures stay exact.
                const required = offset - nextOffset + length;
                const extend = this.file instanceof PartsReader && this.file.streamAnimation &&
                    nextOffset >= this.offset && nextOffset < this.offset + this.buffer.byteLength && required > this.windowSize;
                const size = Math.min(this.size - nextOffset, extend ? Math.ceil(required / this.windowSize) * this.windowSize : Math.max(this.windowSize, required));
                buffer = this.file instanceof File ? this.reader.readAsArrayBuffer(this.file.slice(nextOffset, nextOffset + size)) : new ArrayBuffer(size);
                const bytes = new Uint8Array(buffer);
                let reused = 0;
                if (this.file instanceof PartsReader && nextOffset >= this.offset && nextOffset < this.offset + this.buffer.byteLength) {
                    // This part has already been decoded. Only fetch and decode the missing tail.
                    const prefix = new Uint8Array(this.buffer, nextOffset - this.offset);
                    bytes.set(prefix);
                    reused = prefix.length;
                    if (reused === this.windowSize) {
                        const next = cacheWindows.get(`${this.cachePrefix}${nextOffset + reused}`)?.buffer;
                        if (next && next.byteLength >= size - reused) {
                            bytes.set(new Uint8Array(next, 0, size - reused), reused);
                            reused = size;
                        }
                    }
                }

                if (reused < size) {
                    const count = this.file instanceof File ? bytes.length : this.file.read(bytes.subarray(reused), { at: nextOffset + reused });
                    if (count !== size - reused) throw new Error(`Short asset read at ${nextOffset + reused}.`);
                }

                if (this.key !== undefined)
                    for (let i = Math.max(reused, this.contentOffset - nextOffset); i < bytes.length; i++) bytes[i] ^= this.key;
            }

            const view = new DataView(buffer);
            discardWindow(cacheKey);

            if (this.buffer.byteLength && this.buffer.byteLength <= this.windowSize) {
                const previousKey = `${this.cachePrefix}${this.offset}`;

                discardWindow(previousKey);
                // A transferred buffer can shrink to zero. Retain the size counted at insertion.
                cacheWindows.set(previousKey, { buffer: this.buffer, byteLength: this.buffer.byteLength });
                cachedWindowBytes += this.buffer.byteLength;
                if (cacheWindows.size > (this.file instanceof File ? 16 : 256)) discardWindow(cacheWindows.keys().next().value);
                while (cachedWindowBytes > MAX_WINDOW_BYTES) discardWindow(cacheWindows.keys().next().value);
            }

            this.offset = nextOffset;
            this.buffer = buffer;
            this.window.offset = nextOffset;
            this.window.view = view;
        }

        return this.window;
    }

    public decrypt(key: number, offset: number): void {
        this.clearWindows();
        this.key = key;
        this.contentOffset = offset;
        this.buffer = new ArrayBuffer(0);
        this.window.view = new DataView(this.buffer);
    }

    public getMemorySize(): number { return this.buffer.byteLength; }

    public close(): void {
        this.clearWindows();
        if (!(this.file instanceof File)) this.file.close();
        this.file = null;
        this.reader = null;
        this.buffer = new ArrayBuffer(0);
        this.window.view = new DataView(this.buffer);
        if (this.release) this.release();
        this.release = null;
    }

    protected clearWindows(): void {
        for (const key of cacheWindows.keys())
            if (key.startsWith(this.cachePrefix)) discardWindow(key);
    }
}

class ReadAssetHandle implements IReadyAssetHandle {
    public readonly isReadable = true;
    public readonly buffer: ArrayBuffer;

    public async getReadable(): Promise<this> {
        return this;
    }

    public constructor(buffer: ArrayBuffer) {
        this.buffer = buffer;
    }
}

class ReadFileHandle implements ILazyAssetHandle {
    public readonly isReadable = false;
    protected readonly file: File;

    public constructor(file: File) { this.file = file; }

    public async getReadable(): Promise<IReadyAssetHandle> {
        return new ReadAssetHandle(await this.file.arrayBuffer());
    }
}

class LazyFileSystemHandle implements ILazyAssetHandle {
    public readonly isReadable = false;

    protected readonly fh: SyncFileSystemFileHandle_T;
    protected readonly path: string;
    protected readonly release: () => void;

    public constructor(fh: FileSystemFileHandle, path: string, release: () => void) {
        this.fh = fh as SyncFileSystemFileHandle_T;
        this.path = path;
        this.release = release;
    }

    public async getReadable(): Promise<IReadyAssetHandle> {
        try {
            return await this.readFile();
        } finally {
            this.release();
        }
    }

    protected async readFile(): Promise<IReadyAssetHandle> {
        if ("createSyncAccessHandle" in this.fh) {
            return requestWebLock(`asset-cache:${this.path}`, async () => {
                const accessHandle = await this.fh.createSyncAccessHandle({ mode: "read-only" });
                const size = accessHandle.getSize();
                const buffer = new ArrayBuffer(size);
                accessHandle.read(new Uint8Array(buffer), { at: 0 });
                accessHandle.close();

                return new ReadAssetHandle(buffer);
            });
        }

        const f = await this.fh.getFile();
        const b = await f.arrayBuffer();

        return new ReadAssetHandle(b);
    }

    public async getSource(): Promise<FileAssetSource> {
        try {
            const source = await this.openSource();

            if (!source) this.release();
            return source;
        } catch (error) {
            this.release();
            throw error;
        }
    }

    protected async openSource(): Promise<FileAssetSource> {
        // Firefox has exclusive sync handles; file slices keep package reads bounded across workers.
        if (isFirefox) return new FileAssetSource(await this.fh.getFile(), this.release);

        if (!this.fh.createSyncAccessHandle) return null;

        return requestWebLock(`asset-cache:${this.path}`, async () => {
            let isReadOnly = false;
            const access = await this.fh.createSyncAccessHandle({ get mode() {
                isReadOnly = true;
                return "read-only" as const;
            } });

            if (isReadOnly) return new FileAssetSource(access, this.release);

            access.close();
            return null;
        });
    }

}

export default fetchAssetHandle;
