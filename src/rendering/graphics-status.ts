import { useRussian } from "../preferences";

let retryTimer = 0;

export function showGraphicsStatus(status: "lost" | "ready" | "unavailable") {
    const panel = document.querySelector<HTMLElement>(".gpu-error");

    window.clearTimeout(retryTimer);
    panel.hidden = status === "ready";
    if (panel.hidden) return;

    const ru = useRussian(), heading = panel.querySelector("h1"), message = panel.querySelector("p");
    const retry = panel.querySelector("button");
    retry.textContent = ru ? "Перезапустить игру" : "Restart game";
    retry.onclick = () => location.reload();
    retry.hidden = status === "lost";

    if (status === "lost") {
        heading.textContent = ru ? "Восстанавливаем изображение" : "Restoring graphics";
        message.textContent = ru ? "Оставь вкладку открытой. Управление вернётся вместе с изображением." : "Keep this tab open. Controls will return with the picture.";
        retryTimer = window.setTimeout(() => {
            message.textContent = ru ? "Можно подождать или перезапустить игру. После перезапуска придётся войти заново." : "You can wait or restart the game. Restarting requires signing in again.";
            retry.hidden = false;
        }, 8000);
    } else {
        document.body.dataset.gpuUnavailable = "";
        heading.textContent = ru ? "Не удалось запустить графику" : "Could not start graphics";
        message.textContent = ru ? "Для игры нужен WebGL 2. Закрой другие вкладки и попробуй снова. Если это не поможет, перезапусти браузер." : "The game needs WebGL 2. Close other tabs and try again. If it still doesn’t work, restart the browser.";
    }
}
