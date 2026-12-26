import type AssetManager from "../assets/asset-manager";
import type RenderManager from "../rendering/render-manager";
import { setLoadingProgress, loadingTexts } from "../loading-progress";

const SECTOR_RETRIES = 3; // A short network loss must not throw the player out of the world.

export async function waitForAreaLoad(asset: AssetManager, render: RenderManager, isActive: () => boolean, fogPreset?: number): Promise<void> {
    let failures = 0;

    while (isActive()) {
        const progress = asset.getAreaLoadProgress(render, render.player.position, fogPreset);

        if (progress.failedCenter) {
            if (++failures > SECTOR_RETRIES) throw new Error(`Could not load sector '${progress.failedCenter}'. Please try again.`);
            await new Promise(resolve => setTimeout(resolve, 1000 * failures));
            asset.retrySector(progress.failedCenter);
        }
        if (progress.ready === progress.total) return;

        const value = 0.85 * (progress.decoded + progress.built + progress.ready) / (3 * progress.total);

        setLoadingProgress(value || null, loadingTexts.areaParts(progress));
        await new Promise(resolve => setTimeout(resolve, 100));
    }
}

export default waitForAreaLoad;
