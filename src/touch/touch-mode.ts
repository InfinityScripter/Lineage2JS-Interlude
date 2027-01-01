import { preferences } from "../preferences";
const OPTION = "option:TouchControls";
let probe: HTMLDivElement;
let heldElement: Element = null;

export type SafeInsets_T = { top: number, right: number, bottom: number, left: number };

export function isTouchMode(): boolean { // The phone layout: chosen by the player, otherwise by the main pointer of the device.
    const requested = new URLSearchParams(location.search).get("touch") ?? preferences.getItem(OPTION);

    if (requested === "1" || requested === "0") return requested === "1";
    return navigator.maxTouchPoints > 0 && matchMedia("(pointer: coarse)").matches;
}

export const hasTouchLayout = () => document.documentElement.classList.contains("touch-mode");

// Keep streaming and local fog volumes on the same budget. A thin strip
// across a boundary otherwise requires decoding an entire second sector.
export function limitTerrainDistance(preset: number, distance: number): number {
    return preset === 1 && distance > 6144 && isTouchMode() ? 6144 : distance;
}

export function getScenePixelRatio(width: number, height: number): number {
    if (!isTouchMode()) return window.devicePixelRatio;

    // At 2x an 11-inch tablet needs four million pixels per color and depth surface.
    // Leave the HUD at native resolution and the scene at least one pixel per CSS pixel.
    const budget = Math.sqrt(2_250_000 / Math.max(1, width * height));
    return Math.min(window.devicePixelRatio, 2, Math.max(1, budget));
}

export function setHeldElement(element: Element) { heldElement = element; }
export function isHovered(element: Element): boolean { return hasTouchLayout() ? !!heldElement && element.contains(heldElement) : element.matches(":hover"); } // browsers give a finger no :hover
export function isFingerAway(element: Element): boolean { return hasTouchLayout() && !isHovered(element); } // a tap uses an item, only a held finger asks what it is

export function setTouchMode(isEnabled: boolean) { preferences.setItem(OPTION, isEnabled ? "1" : "0"); }

export function getSafeInsets(): SafeInsets_T { // Notch and home indicator, CSS pixels.
    probe ??= document.createElement("div");
    if (!probe.isConnected) {
        probe.className = "touch-insets";
        document.body.appendChild(probe);
    }

    const style = getComputedStyle(probe);

    return { top: parseFloat(style.paddingTop), right: parseFloat(style.paddingRight), bottom: parseFloat(style.paddingBottom), left: parseFloat(style.paddingLeft) };
}
