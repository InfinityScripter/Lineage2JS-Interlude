import "../style/style.scss";
import startCore from "./core";
import { canRefreshSystem } from "./asset-source-picker";
import runSkillViewer from "./skill-viewer/skill-viewer";
import { setLoadingProgress, showLoadingError, loadingTexts } from "./loading-progress";

const params = new URLSearchParams(location.search);
let isStarting = true;

async function start(): Promise<void> {
    if (params.has("clearCache")) {
        // Consume the one-shot request even if the browser denies storage or a worker holds a file.
        const url = new URL(location.href);
        url.searchParams.delete("clearCache");
        history.replaceState(history.state, "", url);

        if (navigator.storage?.getDirectory) {
            setLoadingProgress(null, loadingTexts.clearCache(), true, false);
            try {
                const root = await navigator.storage.getDirectory();
                for await (const name of root.keys()) {
                    if (name === "asset-cache" || name === "decode-cache") await root.removeEntry(name, { recursive: true });
                }
            } catch (error) {
                console.warn("Could not clear the local game cache. Continuing startup.", error);
            }
        }
    }

    if (params.has("skillViewer")) await runSkillViewer(params.get("skillViewer") === "player");
    else await startCore();

    isStarting = false;
}

function onLoadingError(error: any) {
    if (!isStarting && document.querySelector<HTMLElement>(".loading-progress").hidden) return;

    const errors = document.querySelector(".loading-error");
    errors.querySelector("a")?.remove();
    showLoadingError(error);

    if (isStarting && canRefreshSystem()) {
        const url = new URL(location.href);
        url.searchParams.set("refreshSystem", "1");
        const refresh = document.createElement("a");
        refresh.href = url.href;
        refresh.textContent = "\nChoose System folder again";
        refresh.style.color = "inherit";
        errors.append(refresh);
    }
}

window.addEventListener("error", event => onLoadingError(event.error ?? event.message));
window.addEventListener("unhandledrejection", event => onLoadingError(event.reason));

void start().catch(error => {
    if (!document.body.hasAttribute("data-gpu-unavailable")) throw error;
    // The dedicated graphics screen is already visible. Do not replace it with a file picker.
    console.warn("WebGL 2 could not start.", error);
});
