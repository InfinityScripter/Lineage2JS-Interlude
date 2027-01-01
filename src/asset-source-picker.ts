import { clientDownloadUrl } from "./build-settings";
import { initializeFileStorage } from "./browser";
import { isTouchMode } from "./touch/touch-mode";
import { prepareClientPack, readClientPack } from "./assets/client-pack";
import fetchAsset, { clearAssetFiles, findCabinetHeader, findInstallCore, getAssetFiles, getServedAssets, selectAssetFiles, setServedAssets, type AssetFiles_T } from "./assets/asset-source";
import DecodeWorkerClient from "./assets/decode-worker/decode-worker-client";
import decodeIcon from "./assets/decoders/icon-decoder";
import type { HTMLViewportElement_T } from "./rendering/render-manager";

type SystemImport_T = { handle: FileSystemDirectoryHandle; files: AssetFiles_T; path: string; core: File; paths: Set<string>; };
type SystemCache_T = { path: string; coreSize: number; coreModified: number; files: AssetFiles_T; };
type StoredDirectory_T = FileSystemDirectoryHandle & {
    queryPermission(options: { mode: "read" }): Promise<PermissionState>;
    requestPermission(options: { mode: "read" }): Promise<PermissionState>;
};

export function canRefreshSystem() {
    const files = getAssetFiles();
    return "showDirectoryPicker" in window && !!files && !findCabinetHeader(files);
}

function openHandleStore(mode: IDBTransactionMode) {
    return new Promise<IDBObjectStore>((resolve, reject) => {
        const request = indexedDB.open("asset-source", 1);

        request.onupgradeneeded = () => request.result.createObjectStore("handles");
        request.onsuccess = () => {
            try {
                resolve(request.result.transaction("handles", mode).objectStore("handles"));
            } catch (error) {
                reject(error);
            } finally {
                request.result.close();
            }
        };
        request.onblocked = () => reject(new Error("Directory storage is busy."));
        request.onerror = () => reject(request.error);
    });
}

function awaitRequest<T>(request: IDBRequest<T>) {
    return new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

async function readDirectory(handle: any, path: string, files: AssetFiles_T): Promise<AssetFiles_T> {
    const entries: any[] = [];

    for await (const entry of handle.values()) entries.push(entry);

    await Promise.all(entries.map(async entry => {
        if (entry.kind === "directory") await readDirectory(entry, `${path}${entry.name}/`, files);
        else files.push([`${path}${entry.name}`, await entry.getFile()]);
    }));

    return files;
}

async function saveDirectory(handle: FileSystemDirectoryHandle, system?: SystemCache_T) {
    try {
        const store = await openHandleStore("readwrite");

        await new Promise<void>((resolve, reject) => {
            store.transaction.oncomplete = () => resolve();
            store.transaction.onabort = () => reject(store.transaction.error);
            try {
                store.put(handle, "directory");
                if (system) store.put(system, "system");
                else store.delete("system");
            } catch (error) {
                // A synchronous clone error does not roll back an already queued directory write.
                store.transaction.abort();
                reject(error);
            }
        });
    } catch (error) {
        // The files were already validated. Only remembering the selection is optional.
        console.warn("Could not remember the game folder for the next visit.", error);
    }
}

function hasSystemFiles(path: string, files: AssetFiles_T) {
    const names = files.filter(([key]) => key.startsWith(path)).map(([key]) => key.slice(path.length));
    return names.some(name => /^[^/]+\.ini$/i.test(name)) && names.some(name => /^[^/]+\.dll$/i.test(name));
}

async function selectDirectory(handle: FileSystemDirectoryHandle, cached?: SystemCache_T, refresh = false): Promise<SystemImport_T> {
    const files = await readDirectory(handle, `${handle.name}/`, []);

    if (!findCabinetHeader(files)) {
        const [marker, core] = findInstallCore(files);
        const path = marker.slice(0, -core.name.length);
        const paths = new Set(files.map(([key]) => key.toLowerCase()));
        const pending = { handle, files, path, core, paths };

        const compared = cached?.path === path && cached.coreSize === core.size && cached.coreModified === core.lastModified;

        if (refresh || (!compared && navigator.platform.startsWith("Win"))) return pending;

        const system = compared ? cached.files.filter(([key]) => !paths.has(key.toLowerCase())) : [];
        const merged = files.concat(system);
        if (!hasSystemFiles(path, merged)) return pending;

        try {
            await validateAssetFiles(merged);
        } catch (e) {
            if (e instanceof MissingSystemFile) return pending;
            throw e;
        }

        if (!compared) await saveDirectory(handle);
        return null;
    }

    await validateAssetFiles(files);
    await saveDirectory(handle);
    return null;
}

async function importSystem({ handle, files, path, core, paths }: SystemImport_T, selected: FileList) {
    const entries = Array.from(selected);
    const marker = entries.find(file => file.webkitRelativePath.toLowerCase() === "system/core.u");

    if (!marker || marker.size !== core.size || marker.lastModified !== core.lastModified)
        throw new Error(`Choose the '${path}' folder from the same installation.`);

    const system: AssetFiles_T = [];

    for (const file of entries) {
        const key = path + file.webkitRelativePath.slice("system/".length);
        if (!/\.(ini|dll)$/i.test(key) || paths.has(key.toLowerCase())) continue;

        system.push([key, new File([await file.arrayBuffer()], file.name, { lastModified: file.lastModified })]);
    }

    const merged = files.concat(system);
    if (!hasSystemFiles(path, merged)) throw new Error(`Expected .ini and .dll files in '${path}'.`);

    await validateAssetFiles(merged);
    await saveDirectory(handle, { path, coreSize: core.size, coreModified: core.lastModified, files: system });
}

async function validateAssetFiles(files: AssetFiles_T, fromPack = false): Promise<void> {
    await selectAssetFiles(files);

    const worker = new DecodeWorkerClient();

    try {
        await worker.ready;
        await updateAssetIcon();
        const served = getServedAssets();
        if (!fromPack && served.parts && !Object.keys(served.files).length) setServedAssets({ files: {}, version: "" });
    } finally {
        worker.terminate();
    }
}

export async function pickAssetSource(): Promise<void> {
    await initializeFileStorage();
    const servedResponse = await fetch("served-assets.json", { cache: "no-store" });

    if (servedResponse.ok) setServedAssets(await servedResponse.json());
    else if (servedResponse.status !== 404) throw new Error(`served-assets.json: ${servedResponse.statusText}`);

    const url = new URL(location.href);
    const automatic = !url.searchParams.has("diskAssets");
    const hosted = automatic && document.documentElement.hasAttribute("data-pack-ready");
    if (automatic) {
        if (hosted) {
            // The page server already checked the pack. Never fall back to whole downloads or a folder prompt here.
            const { readParts, parts, files, version } = getServedAssets();
            if (!servedResponse.ok || !version || !readParts || !parts?.sizes["system/core.u"] || !parts.sizes["system/engine.u"] || Object.keys(files).length)
                throw new Error("Invalid hosted game pack manifest.");
            if (url.searchParams.has("serverAssets") || isTouchMode()) return;
        } else if ((await fetch("asset-list.json", { method: "HEAD" })).ok) {
            await updateAssetIcon();
            return;
        }
    }

    const hasDirectoryPicker = "showDirectoryPicker" in window;
    const refresh = url.searchParams.has("refreshSystem");

    if (refresh) {
        url.searchParams.delete("refreshSystem");
        history.replaceState(history.state, "", url);
    }

    let storedError = "";
    let stored: StoredDirectory_T;
    let systemCache: SystemCache_T;
    let pending: SystemImport_T = null;

    if (hasDirectoryPicker && !url.searchParams.has("phone") && !url.searchParams.has("chooseFiles")) {
        try {
            const store = await openHandleStore("readonly");
            [stored, systemCache] = await Promise.all([awaitRequest(store.get("directory")), awaitRequest(store.get("system"))]);
            if (stored && await stored.queryPermission({ mode: "read" }) === "granted") {
                pending = await selectDirectory(stored, systemCache, refresh);
                if (!pending) return;
            }
        } catch (e) {
            if (stored) storedError = `Could not load game files from '${stored.name}': ${(e as Error).message}\nChoose another Lineage II client or installer folder.`;
            else console.warn("Could not read the previous folder. Choose game files again.", e);
        }
    }

    if (hosted && !refresh) {
        clearAssetFiles();
        return;
    }

    const viewport = document.querySelector("viewport") as HTMLViewportElement_T;

    const storageWarning = document.querySelector<HTMLElement>(".storage-warning");

    viewport.classList.add("asset-source");
    const canPickFolder = "webkitdirectory" in HTMLInputElement.prototype;
    viewport.innerHTML = `<main>
        <h1>Game files</h1>
        <p>Select your Interlude folder, installer folder or .l2pack file. Game files stay on your device.</p>
        ${hasDirectoryPicker ? "" : '<p class="browser-notice">Choose the folder or file again each time you play.</p>'}
        ${storageWarning.hidden ? "" : storageWarning.outerHTML}
        <div>
            ${stored ? '<button class="continue"></button>' : ""}
            <button class="choose">Choose folder</button>
            <button class="open-pack">Open .l2pack file</button>
            ${clientDownloadUrl ? '<a class="client-download">Client download</a>' : ""}
        </div>
        <p class="checking" role="status" hidden>Checking game files…</p>
        <pre role="alert"></pre>
        <details class="phone-pack">
            <summary>Prepare a file for a phone</summary>
            <p>On a computer select the installed game folder, save the file, then move it to Files on your phone. The file is as large as the game.</p>
            <button class="prepare-pack">Select folder to pack</button>
            <a hidden download="Interlude.l2pack">Save Interlude.l2pack</a>
        </details>
    </main>`;
    if (clientDownloadUrl) viewport.querySelector<HTMLAnchorElement>(".client-download").href = clientDownloadUrl;
    if (!canPickFolder) {
        viewport.querySelector<HTMLButtonElement>(".prepare-pack").hidden = true;
        viewport.querySelector<HTMLButtonElement>(".choose").hidden = !hasDirectoryPicker;
    }
    if (stored) viewport.querySelector(".continue").textContent = `Continue with ${stored.name}`;
    if (url.searchParams.has("phone")) viewport.querySelector("details").open = true;

    const errors = viewport.querySelector("pre");

    errors.textContent = storedError;

    await new Promise<void>(resolve => {
        const choose = viewport.querySelector<HTMLButtonElement>("button.choose");
        const input = document.createElement("input");
        const pack = document.createElement("input");
        const folder = document.createElement("input");
        const download = viewport.querySelector<HTMLAnchorElement>(".phone-pack a");
        const checking = viewport.querySelector<HTMLElement>(".checking");
        const system = document.createElement("button");
        const notice = document.createElement("p");
        let selecting = false;

        input.type = "file";
        input.webkitdirectory = true;
        pack.type = folder.type = "file";
        folder.webkitdirectory = true;
        system.className = "choose-system";
        system.textContent = "Choose System folder";
        notice.className = "browser-notice";

        function showSystemPicker() {
            notice.textContent = `Select '${pending.path}' to save any .ini and .dll files your browser couldn't read from the game folder.`;
            choose.parentElement.before(notice);
            choose.parentElement.prepend(system);
            system.focus();
        }

        async function select(selectFiles: () => Promise<void | SystemImport_T>, preparing = false) {
            if (selecting) return;

            const controls = viewport.querySelectorAll("button");
            selecting = true;
            checking.hidden = false;
            controls.forEach(control => control.disabled = true);
            errors.textContent = "";

            try {
                const result = await selectFiles();
                if (result) {
                    pending = result;
                    showSystemPicker();
                } else if (!preparing) {
                    if (download.href) URL.revokeObjectURL(download.href);
                    resolve();
                }
            } catch (e) {
                if ((e as Error).name !== "AbortError")
                    errors.textContent = `Could not load the selected game files: ${(e as Error).message}`;
            } finally {
                selecting = false;
                checking.hidden = true;
                controls.forEach(control => control.disabled = false);
            }
        }

        if (stored) viewport.querySelector<HTMLButtonElement>("button.continue").onclick = () => select(async () => {
            if (await stored.requestPermission({ mode: "read" }) !== "granted") throw new Error(`Read access to '${stored.name}' was denied.`);

            return await selectDirectory(stored, systemCache, refresh);
        });

        if (hasDirectoryPicker) choose.onclick = () => select(async () => selectDirectory(await (window as any).showDirectoryPicker({ id: "lineage2", mode: "read" }), null, refresh));
        if (pending) showSystemPicker();

        viewport.querySelector<HTMLButtonElement>(".open-pack").onclick = () => {
            pack.value = "";
            pack.click();
        };
        pack.onchange = () => {
            if (pack.files.length) void select(async () => validateAssetFiles(await readClientPack(pack.files[0]), true));
        };
        viewport.querySelector<HTMLButtonElement>(".prepare-pack").onclick = () => {
            folder.value = "";
            folder.click();
        };
        folder.onchange = () => {
            if (!folder.files.length) return;
            void select(async () => {
                if (download.href) URL.revokeObjectURL(download.href);
                download.hidden = true;
                const blob = prepareClientPack(folder.files);
                download.href = URL.createObjectURL(blob);
                download.hidden = false;
                download.focus();
            }, true);
        };
        input.onchange = () => select(() => pending ? importSystem(pending, input.files) : validateAssetFiles(Array.from(input.files, file => [file.webkitRelativePath, file])));
        (hasDirectoryPicker ? system : choose).onclick = () => {
            input.value = "";
            input.click();
        };
    });

    viewport.classList.remove("asset-source");
    viewport.innerHTML = "";
}

class MissingSystemFile extends Error {}

async function updateAssetIcon(): Promise<void> {
    const response = await fetchAsset("assets/system/Window.dll");

    if (response.status === 404) throw new MissingSystemFile(`Window.dll: ${response.statusText}`);
    if (!response.ok) throw new Error(`Window.dll: ${response.statusText}`);

    const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    const url = link.href;

    link.href = URL.createObjectURL(new Blob([decodeIcon(await response.arrayBuffer(), 128)], { type: "image/x-icon" }));
    if (url.startsWith("blob:")) URL.revokeObjectURL(url);
}

export default pickAssetSource;
