import { WebGLRenderer, LinearFilter, NearestFilter, LinearMipmapLinearFilter, NearestMipmapNearestFilter, RGBA_S3TC_DXT1_Format, RGBA_S3TC_DXT3_Format, RGBA_S3TC_DXT5_Format, RGB_ETC2_Format, RGBA_ETC2_EAC_Format } from "three";

import { availableTextureLevel, nextDetailedTexture, textureUploaded } from "./texture-detail";

const cacheTextureFilters = new WeakMap<THREE.Texture, [THREE.MinificationTextureFilter, THREE.MagnificationTextureFilter]>();
const cacheTextureReferences = new Set<WeakRef<THREE.Texture>>();
const textureFinalizer = new FinalizationRegistry<WeakRef<THREE.Texture>>(texture => cacheTextureReferences.delete(texture));
const cacheTextureLOD = new WeakMap<THREE.Texture, [number, number]>();
const previews = new Map<THREE.Texture, number>();
const previewFormats = new Set<number>([RGBA_S3TC_DXT1_Format, RGBA_S3TC_DXT3_Format, RGBA_S3TC_DXT5_Format, RGB_ETC2_Format, RGBA_ETC2_EAC_Format]);
const MAX_PIXELS_PER_FRAME = 1024 * 1024;
let textureRenderer: WebGLRenderer = null;
let textureDetail = 0;
let useTrilinear = true;

export function setUseTrilinear(enabled: boolean) {
    if (useTrilinear === enabled) return;

    useTrilinear = enabled;
    for (const reference of cacheTextureReferences) {
        const texture = reference.deref();
        if (texture) updateTextureFiltering(texture);
        else cacheTextureReferences.delete(reference);
    }
}

export function updateTextureFiltering(texture: THREE.Texture, minFilter: THREE.MinificationTextureFilter = null): void {
    if (texture.isRenderTargetTexture || (texture as any).isCanvasTexture) return;

    let filters = cacheTextureFilters.get(texture);
    if (!filters) {
        const originalMin = minFilter ?? texture.minFilter;
        if (texture.magFilter !== LinearFilter || originalMin !== LinearFilter && originalMin !== LinearMipmapLinearFilter) return;

        filters = [originalMin, texture.magFilter];
        cacheTextureFilters.set(texture, filters);
        const reference = new WeakRef(texture);

        cacheTextureReferences.add(reference);
        textureFinalizer.register(texture, reference);
    } else if (minFilter !== null) filters[0] = minFilter;

    const nextMin = useTrilinear ? filters[0] : filters[0] === LinearFilter ? NearestFilter : NearestMipmapNearestFilter;
    const magFilter = useTrilinear ? filters[1] : NearestFilter;
    if (texture.minFilter === nextMin && texture.magFilter === magFilter) return;

    texture.minFilter = nextMin;
    texture.magFilter = magFilter;
    if ((texture as any).isCompressedArrayTexture) // its layers live only on the graphics card, a new upload would leave them black
        updateBoundTexture(texture, (gl, target) => {
            gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, nextMin === LinearFilter ? gl.LINEAR : nextMin === NearestFilter ? gl.NEAREST : nextMin === LinearMipmapLinearFilter ? gl.LINEAR_MIPMAP_LINEAR : gl.NEAREST_MIPMAP_NEAREST);
            gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, magFilter === LinearFilter ? gl.LINEAR : gl.NEAREST);
        });
    else texture.needsUpdate = true;
}

export function copyTextureFiltering(source: THREE.Texture, target: THREE.Texture): void {
    const filters = cacheTextureFilters.get(source);

    target.minFilter = filters ? filters[0] : source.minFilter;
    target.magFilter = filters ? filters[1] : source.magFilter;
    updateTextureFiltering(target);
}

export function setTextureDetail(renderer: WebGLRenderer, detail: number): void {
    if (textureRenderer === renderer && textureDetail === detail) return;

    if (textureRenderer !== renderer) clearTexturePreviews();
    textureRenderer = renderer;
    textureDetail = detail;
    for (const reference of cacheTextureReferences) {
        const texture = reference.deref();
        if (texture) updateTextureLOD(texture);
        else cacheTextureReferences.delete(reference);
    }
}

function forgetPreview(texture: THREE.Texture) {
    if (previews.delete(texture)) texture.removeEventListener("dispose", discardPreview);
}

function discardPreview(event: { target: THREE.Texture }) { forgetPreview(event.target); }

export function clearTexturePreviews() {
    for (const texture of previews.keys()) forgetPreview(texture);
}

function pixels(texture: THREE.Texture): number {
    const { width, height, depth = 1 } = (texture as THREE.CompressedArrayTexture).image;
    return width * height * depth;
}

export function initSectorTexture(renderer: WebGLRenderer, texture: THREE.Texture, material: THREE.Material): void {
    const surface = material as THREE.ShaderMaterial & { isStaticMeshMaterial?: boolean, isTerrainMaterial?: boolean, isUpdatable?: boolean };
    const bounds = cacheTextureLOD.get(texture);
    if (renderer !== textureRenderer || !bounds || (!surface.isStaticMeshMaterial && !surface.isTerrainMaterial) ||
        surface.transparent || surface.alphaTest || surface.isUpdatable || surface.defines?.USE_ALPHATEST !== undefined ||
        !(texture as THREE.CompressedTexture).isCompressedTexture || (texture as THREE.CubeTexture).isCubeTexture || (texture as any).isUpdatable ||
        texture.colorSpace || !previewFormats.has(texture.format) || !texture.source.dataReady || renderer.properties.has(texture.source) ||
        pixels(texture) > MAX_PIXELS_PER_FRAME) return renderer.initTexture(texture);

    const { width, height } = (texture as THREE.CompressedTexture).image;
    const level = Math.min(bounds[1], texture.mipmaps.length - 1, Math.floor(Math.log2(Math.max(width, height) / 128)));
    if (level <= Math.max(bounds[0], textureDetail)) return renderer.initTexture(texture);

    previews.set(texture, level);
    texture.addEventListener("dispose", discardPreview);
    texture.source.dataReady = false;
    try {
        return renderer.initTexture(texture);
    } catch (error) {
        forgetPreview(texture);
        console.warn("Could not upload texture preview, loading full texture", error);
    } finally {
        texture.source.dataReady = true;
    }
    texture.needsUpdate = true;
    renderer.initTexture(texture);
}

export function refineSectorTextures(renderer: WebGLRenderer, budget: number): void {
    if (renderer !== textureRenderer) return;
    const deadline = performance.now() + Math.min(budget, 1);
    let remaining = MAX_PIXELS_PER_FRAME;
    while (remaining > 0) {
        const texture = nextDetailedTexture();
        if (!texture) break;
        if (!renderer.properties.has(texture)) continue;
        remaining -= pixels(texture);
        texture.needsUpdate = true;
        renderer.initTexture(texture);
        if (performance.now() >= deadline) return;
    }
    for (const texture of previews.keys()) {
        remaining -= pixels(texture);
        if (remaining < 0) break;
        forgetPreview(texture);
        texture.needsUpdate = true;
        renderer.initTexture(texture);
        if (performance.now() >= deadline) break;
    }
}

function updateTextureLOD(texture: THREE.Texture): void {
    const bounds = cacheTextureLOD.get(texture);
    if (bounds) updateBoundTexture(texture, (gl, target) => {
        const preview = Math.max(previews.get(texture) ?? 0, availableTextureLevel(texture));
        if (preview && !texture.source.dataReady) {
            const compressed = texture as THREE.CompressedArrayTexture;
            for (let level = preview; level < compressed.mipmaps.length; level++) {
                const mip = compressed.mipmaps[level], data = mip.data as Uint8Array;
                if (compressed.isCompressedArrayTexture)
                    gl.compressedTexSubImage3D(target, level, 0, 0, 0, mip.width, mip.height, compressed.image.depth, texture.format, data);
                else gl.compressedTexSubImage2D(target, level, 0, 0, mip.width, mip.height, texture.format, data);
            }
        }
        gl.texParameteri(target, gl.TEXTURE_BASE_LEVEL, Math.max(preview, bounds[0], Math.min(bounds[1], textureDetail)));
    });
}

function updateBoundTexture(texture: THREE.Texture, update: (gl: WebGL2RenderingContext, target: number) => void): void {
    if (!textureRenderer) return;

    const object = (textureRenderer.properties.get(texture) as { __webglTexture: WebGLTexture }).__webglTexture;
    if (!object) return;

    const gl = textureRenderer.getContext() as WebGL2RenderingContext;
    const target = (texture as any).isCubeTexture ? gl.TEXTURE_CUBE_MAP : (texture as any).isCompressedArrayTexture ? gl.TEXTURE_2D_ARRAY : gl.TEXTURE_2D;
    const binding = target === gl.TEXTURE_CUBE_MAP ? gl.TEXTURE_BINDING_CUBE_MAP : target === gl.TEXTURE_2D_ARRAY ? gl.TEXTURE_BINDING_2D_ARRAY : gl.TEXTURE_BINDING_2D;
    const previous = gl.getParameter(binding);

    gl.bindTexture(target, object);
    try {
        update(gl, target);
    } finally {
        gl.bindTexture(target, previous);
    }
}

export function registerTextureLOD(texture: THREE.Texture, bounds: [number, number]): void {
    if (!Number.isInteger(bounds[0]) || !Number.isInteger(bounds[1]) || bounds[0] < 0 || bounds[1] < 0) throw new Error(`Invalid texture LOD bounds for '${texture.name}'.`);

    cacheTextureLOD.set(texture, bounds);
    const onUpdate = texture.onUpdate;

    texture.onUpdate = function () {
        if (texture.source?.dataReady) forgetPreview(texture);
        textureUploaded(texture);
        updateTextureLOD(texture);
        if (onUpdate) onUpdate.call(this, texture);
    };
    updateTextureLOD(texture);
}

export function getTextureLODBounds(texture: THREE.Texture): [number, number] { return cacheTextureLOD.get(texture); }

export function copyTextureLOD(source: THREE.Texture, target: THREE.Texture): void {
    const bounds = cacheTextureLOD.get(source);
    if (bounds) registerTextureLOD(target, bounds);
}

