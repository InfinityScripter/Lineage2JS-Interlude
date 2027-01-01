import { useRussian } from "../preferences";
import type GameClient from "./game-client";

// An OPEN socket can outlive its route after the phone changes networks. The server
// answers RequestSkillCoolTime even when no skill is cooling down. Actor updates
// alone only prove that traffic still gets through in one direction.
export function watchPhoneResume(game: GameClient, reconnect: () => void) {
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    let timer = 0, prompt: HTMLButtonElement = null;

    function clear() {
        window.clearTimeout(timer);
        timer = 0;
        prompt?.remove();
        prompt = null;
    }

    function check(attempt: number) {
        if (document.hidden || !game.isConnected() || listeners.signal.aborted) return clear();
        if (game.isRetrying()) {
            timer = window.setTimeout(() => check(0), 1000);
            return;
        }
        if (attempt < 2) {
            timer = window.setTimeout(() => check(attempt + 1), 6000);
            game.requestSkillCoolTime();
            return;
        }
        timer = 0;
        const button = prompt = document.createElement("button");
        button.className = "touch-resume";
        button.type = "button";
        button.textContent = useRussian() ? "Сервер не отвечает. Переподключиться" : "Server not responding. Reconnect";
        button.onclick = () => {
            if (button !== prompt) return;
            clear();
            if (!document.hidden && game.isConnected() && !game.isRetrying()) reconnect();
        };
        document.body.append(button);
    }

    function resume() {
        if (document.hidden) return clear();
        if (!timer && !prompt) check(0);
    }

    document.addEventListener("visibilitychange", resume, options);
    window.addEventListener("pageshow", event => { if (event.persisted) resume(); }, options);
    window.addEventListener("online", () => {
        if (prompt) clear();
        resume();
    }, options);

    return {
        acknowledge: clear,
        stop() { listeners.abort(); clear(); }
    };
}
