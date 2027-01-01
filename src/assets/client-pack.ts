import type { AssetFiles_T } from "./asset-source";

// L2P1, little-endian index length, UTF-8 JSON, then the files in index order.
// Only the index goes into JS memory. Client folders can exceed 4 GiB.
const MAGIC = 0x3150324c;
const MAX_INDEX = 4 * 1024 * 1024;
const DATA_FILE = /^(?:(?:animations|maps|music|sounds|staticmeshes|systextures|textures|voice)\/[^/]+\.(?:ukx|usk|unr|ogg|uax|usx|utx|bmp)|l2text\/[^/]+\.html?|system\/(?:[^/]+\.(?:u|dat|int|gly|xdat|ttf)|n?window\.dll|(?:l2|user|ttfontinfo|localization)\.ini))$/i;
type Entry = [string, number, number];

function checkIndex(entries: Entry[]) {
    if (!Array.isArray(entries) || entries.length > 20000) throw new Error("Invalid client pack index.");

    const paths = new Set<string>();
    for (const entry of entries) {
        if (!Array.isArray(entry) || entry.length !== 3) throw new Error("Invalid client pack entry.");
        const [path, size, modified] = entry;
        if (typeof path !== "string" || path.length > 512 || /[\\:\x00-\x1f]/.test(path) || !DATA_FILE.test(path)
            || paths.has(path.toLowerCase()) || !Number.isSafeInteger(size) || size <= 0 || !Number.isSafeInteger(modified))
            throw new Error("Invalid client pack entry.");
        paths.add(path.toLowerCase());
    }

    const required = ["core.u", "engine.u", "window.dll", "nwindow.dll", "l2.ini", "user.ini", "ttfontinfo.ini", "localization.ini"];
    const missing = required.map(name => "system/" + name).filter(path => !paths.has(path));
    for (const dir of ["animations", "maps", "staticmeshes", "systextures", "textures"])
        if (!entries.some(([path]) => path.toLowerCase().startsWith(dir + "/"))) missing.push(dir);

    if (missing.length) throw new Error(`Incomplete client pack: ${missing.join(", ")}`);
}

export function prepareClientPack(selected: FileList) {
    const entries: Entry[] = [], files: File[] = [];

    for (const file of Array.from(selected)) {
        const path = file.webkitRelativePath.replace(/^[^/]+\//, "");
        if (!DATA_FILE.test(path)) continue;
        entries.push([path, file.size, file.lastModified]);
        files.push(file);
    }
    checkIndex(entries);

    const index = new TextEncoder().encode(JSON.stringify(entries));
    if (index.byteLength > MAX_INDEX) throw new Error("Invalid client pack index.");
    const header = new DataView(new ArrayBuffer(8));
    header.setUint32(0, MAGIC, true);
    header.setUint32(4, index.byteLength, true);
    return new Blob([header, index, ...files]);
}

export async function readClientPack(pack: Blob): Promise<AssetFiles_T> {
    const header = new DataView(await pack.slice(0, 8).arrayBuffer());
    if (header.byteLength !== 8 || header.getUint32(0, true) !== MAGIC) throw new Error("Invalid client pack header.");
    const length = header.getUint32(4, true);
    let offset = 8 + length;
    if (length > MAX_INDEX || offset > pack.size) throw new Error("Invalid client pack index.");

    let entries: Entry[];
    try { entries = JSON.parse(await pack.slice(8, offset).text()); }
    catch { throw new Error("Invalid client pack index."); }
    checkIndex(entries);

    const files: AssetFiles_T = [];
    for (const [path, size, lastModified] of entries) {
        if (size > pack.size - offset) throw new Error("Invalid client pack size.");
        files.push([path, new File([pack.slice(offset, offset + size)], path.split("/").pop(), { lastModified })]);
        offset += size;
    }
    if (offset !== pack.size) throw new Error("Invalid client pack size.");
    return files;
}
