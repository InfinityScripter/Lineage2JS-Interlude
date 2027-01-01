// Browser privacy settings can block even reading window.localStorage.
// Retain unsaved preferences only for this page, including resets of persisted values.
const temporary = new Map<string, string | null>();
let warned = false;

function unavailable() {
    if (!warned) console.warn("Browser storage unavailable. Some settings will only last for this page.");
    warned = true;
}

export function useRussian(): boolean {
    return (new URLSearchParams(location.search).get("lang") || preferences.getItem("lang") || navigator.language).startsWith("ru");
}

export function fogPresetKey(touch: boolean): string {
    return touch ? "fogPreset:touch" : "fogPreset:desktop";
}

export function readFogPreset(touch: boolean): string {
    const saved = preferences.getItem(fogPresetKey(touch));
    if (saved !== null) return saved;

    // Older clients saved the touch default (3) on every first visit, even without opening settings.
    const legacy = preferences.getItem("fogPreset:*");
    if (touch && (legacy === null || legacy === "3")) return "1";
    return legacy ?? "4";
}

export const preferences = {
    getItem(key: string): string | null {
        if (temporary.has(key)) return temporary.get(key);
        try { return localStorage.getItem(key); }
        catch { unavailable(); return null; }
    },

    setItem(key: string, value: string) {
        try {
            localStorage.setItem(key, value);
            temporary.delete(key);
        } catch {
            unavailable();
            temporary.set(key, value);
        }
    },

    removeItem(key: string) {
        try {
            localStorage.removeItem(key);
            temporary.delete(key);
        } catch {
            unavailable();
            temporary.set(key, null);
        }
    },

    keys() {
        const keys = new Set(temporary.keys());
        try { for (const key of Object.keys(localStorage)) keys.add(key); }
        catch { unavailable(); }
        return keys;
    }
};
