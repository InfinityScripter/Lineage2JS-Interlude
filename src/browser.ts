export const isFirefox = /Firefox\//.test(navigator.userAgent);
export const isWebKit = /AppleWebKit\//.test(navigator.userAgent) && !/Chrom(?:e|ium)\//.test(navigator.userAgent); // every browser on an iPhone

export let supportsBitmap = false;
export let supportsFileStorage = false;
export let localCacheFull = false;

export function handleLocalCacheError(error: unknown) {
    if (!(error instanceof DOMException) || error.name !== "QuotaExceededError") throw error;
    stopLocalCache(error);
}

export function stopLocalCache(error: unknown) {
    if (!localCacheFull) console.warn("Local cache unavailable. Continuing without saving game data.", error);
    localCacheFull = true;
}

// WebKit can expose the origin-private filesystem in a private window but reject opening it.
// Check the actual store in both the page and the workers before using our optional caches.
export async function initializeFileStorage(): Promise<void> {
    if (!globalThis.isSecureContext || !navigator.storage?.getDirectory) return;
    if (typeof globalThis.FileSystemFileHandle?.prototype?.createWritable !== "function") return; // Safari before 26 can open the store but not write to it.
    try {
        await navigator.storage.getDirectory();
        supportsFileStorage = true;
    } catch (error) {
        supportsFileStorage = false;
        console.warn("Local file cache unavailable. Reading game files directly.", error);
    }
}

export async function initializeBrowserCapabilities(): Promise<void> {
    supportsBitmap = await probeBitmap();
}

async function probeBitmap(): Promise<boolean> {
    const image = new Image();

    // The same top-down, RGBA-bitfield BITMAPV4 format used by NDomLayer.
    const loaded = await new Promise<boolean>(resolve => {
        image.onload = () => resolve(true);
        image.onerror = () => resolve(false);
        image.src = "data:image/bmp;base64,Qk2KAAAAAAAAAHoAAABsAAAAAgAAAP7///8BACAAAwAAABAAAAAAAAAAAAAAAAAAAAAAAAAA/wAAAAD/AAAAAP8AAAAA/0JHUnMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD/AAD/AP8AgAAAAAARIjP/";
    });
    if (!loaded) return false;

    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 2;
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    const actual = context.getImageData(0, 0, 2, 2).data;
    const expected = [255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 0, 0, 17, 34, 51, 255];

    return actual.every((value, index) => Math.abs(value - expected[index]) <= 1);
}
