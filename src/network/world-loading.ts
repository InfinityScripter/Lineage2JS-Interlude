import type AssetManager from "../assets/asset-manager";
import type RenderManager from "../rendering/render-manager";
import { setLoadingProgress, loadingTexts } from "../loading-progress";

export const ENTRY_FOG_PRESET = 1;
const SECTOR_RETRIES = 3; // A short network loss must not throw the player out of the world.
const DESTINATION_RETRY_MS = 50_000;

export async function waitForAreaLoad(asset: AssetManager, render: RenderManager, isActive: () => boolean, fogPreset?: number, waitForRetry?: (delay: number) => Promise<void>): Promise<void> {
    let failures = 0, retryUntil = 0;

    while (isActive()) {
        const progress = asset.getAreaLoadProgress(render, render.player.position, fogPreset);

        if (progress.blockedSector) throw new Error(`The map worker stopped while loading sector '${progress.blockedSector}'. Reload the page.`);
        if (progress.failedCenter) {
            if (++failures <= SECTOR_RETRIES) {
                await new Promise(resolve => setTimeout(resolve, 1000 * failures));
            } else {
                retryUntil ||= Date.now() + DESTINATION_RETRY_MS;
                const remaining = retryUntil - Date.now();
                if (!waitForRetry || remaining <= 0) throw new Error(`Could not load sector '${progress.failedCenter}'. Please try again.`);
                setLoadingProgress(null, loadingTexts.retryDestination());
                await waitForRetry(Math.min(remaining, 5000 * (failures - SECTOR_RETRIES)));
            }
            if (!isActive()) return;
            asset.retrySector(progress.failedCenter);
        }
        if (progress.ready === progress.total) return;

        const value = 0.85 * (progress.decoded + progress.built + progress.ready) / (3 * progress.total);

        setLoadingProgress(value || null, loadingTexts.areaParts(progress));
        await new Promise(resolve => setTimeout(resolve, 100));
    }
}

export default waitForAreaLoad;
