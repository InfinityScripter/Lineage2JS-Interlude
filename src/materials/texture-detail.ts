import type { PreparedPart_T } from "../assets/asset-source";
import type { TextureDetail_T } from "../assets/decode-worker/prepared-entry";

type Layer_T = TextureDetail_T & { data: Uint8Array, loaded: boolean, retryAt: number };
type Binding_T = { layers: Layer_T[], reference: WeakRef<THREE.Texture>, minimum: number };
type Read_T = (part: PreparedPart_T, signal: AbortSignal) => Promise<Blob>;

const sources = new WeakMap<ArrayBufferLike, Layer_T>();
const surfaces = new WeakMap<THREE.Texture, Binding_T>();
const waiting = new Set<WeakRef<THREE.Texture>>();
const ready = new Set<WeakRef<THREE.Texture>>();
let transfer: AbortController;
let nextCheck = 0;

export function registerTextureDetail(texture: THREE.CompressedTexture, detail: TextureDetail_T) {
    const mips = texture.mipmaps, first = mips[0].data;
    if (detail.levels >= mips.length || mips[detail.levels].data.byteOffset - first.byteOffset !== detail.length)
        throw new Error("Missing texture mip levels");
    let source = sources.get(first.buffer);
    if (!source) {
        const data = new Uint8Array(first.buffer, first.byteOffset, detail.length);
        source = { ...detail, data, loaded: false, retryAt: 0 };
        sources.set(data.buffer, source);
    }
    if (!source.loaded) bind(texture, [source]);
}

export function registerArrayDetail(texture: THREE.Texture, layers: THREE.Texture[]) {
    const pending = new Set<Layer_T>();
    for (const layer of layers)
        for (const source of surfaces.get(layer)?.layers ?? [])
            if (!source.loaded) pending.add(source);
    if (pending.size) bind(texture, [...pending]);
}

function bind(texture: THREE.Texture, layers: Layer_T[]) {
    surfaces.set(texture, { layers, reference: new WeakRef(texture), minimum: Math.max(...layers.map(layer => layer.levels)) });
    texture.addEventListener("dispose", unwatch);
}

function unwatch({ target }: { target: THREE.Texture }) {
    const binding = surfaces.get(target);
    if (!binding) return;
    waiting.delete(binding.reference);
    ready.delete(binding.reference);
}

// CPU data can arrive between two frames. Keep the old base level until
// Three has actually uploaded every layer, including after a context restore.
export function textureUploaded(texture: THREE.Texture) {
    const binding = surfaces.get(texture);
    if (!binding) return;
    if (texture.source.dataReady && binding.layers.every(layer => layer.loaded)) {
        unwatch({ target: texture });
        texture.removeEventListener("dispose", unwatch);
        surfaces.delete(texture);
    } else {
        waiting.add(binding.reference);
        nextCheck = 0;
    }
}

export function availableTextureLevel(texture: THREE.Texture) { return surfaces.get(texture)?.minimum ?? 0; }

export function nextDetailedTexture() {
    for (const reference of ready) {
        ready.delete(reference);
        const texture = reference.deref();
        if (texture) return texture;
    }
    return undefined;
}

function* activeSurfaces() {
    for (const reference of waiting) {
        const texture = reference.deref();
        if (texture) yield surfaces.get(texture);
        else waiting.delete(reference);
    }
}

// One low-priority request across all visible sectors. The queue retains no
// scene objects, and a teleport can interrupt the transfer before its next part.
export async function requestTextureDetail(read: Read_T) {
    if (!read) {
        transfer?.abort();
        return;
    }
    if (transfer || !waiting.size || performance.now() < nextCheck) return;
    const now = performance.now();
    let part: PreparedPart_T;
    for (const binding of activeSurfaces()) {
        part = binding.layers.find(layer => !layer.loaded && layer.retryAt <= now)?.part;
        if (part) break;
    }
    if (!part) {
        nextCheck = now + 1000;
        return;
    }
    transfer = new AbortController();
    try {
        const data = new Uint8Array(await (await read(part, transfer.signal)).arrayBuffer());
        if (transfer.signal.aborted) return;
        if (data.length !== part[1]) throw new Error("Incomplete texture detail");
        for (const { layers, reference } of activeSurfaces()) {
            for (const layer of layers) {
                if (layer.loaded || layer.part[0] !== part[0]) continue;
                layer.data.set(data.subarray(layer.offset, layer.offset + layer.length));
                layer.loaded = true;
            }
            if (layers.every(layer => layer.loaded)) {
                waiting.delete(reference);
                ready.add(reference);
            }
        }
    } catch (error) {
        if (transfer.signal.aborted) return;
        console.warn("Keeping lower texture levels until detail is available:", error);
        const retryAt = performance.now() + 60000;
        for (const { layers } of activeSurfaces())
            for (const layer of layers)
                if (layer.part[0] === part[0]) layer.retryAt = retryAt;
    } finally {
        transfer = null;
    }
}
