import { Matrix4 } from "three";
import type RenderManager from "../rendering/render-manager";
import type NetworkManager from "../network/network-manager";

const IDLE_INTERVAL = 1000 / 30;

// A stationary view of a busy town can otherwise produce minutes of short-lived
// allocations at display refresh rate. Never pace interaction or map preparation.
export class IdleCrowdFrames {
    private readonly view = new Matrix4();
    private activeUntil = 0;
    private due = 0;
    private touching = false;

    public constructor(host: Window) {
        const wake = (event: Event) => {
            if (event.type === "blur") this.touching = false;
            else if ("touches" in event) this.touching = (event as TouchEvent).touches.length > 0;
            this.activeUntil = performance.now() + 3000;
        };
        for (const type of ["touchstart", "touchmove", "touchend", "touchcancel", "pointerdown", "pointermove", "wheel", "keydown", "blur"])
            host.addEventListener(type, wake, { capture: true, passive: true });
    }

    public shouldSkip(now: number, render: RenderManager, network: NetworkManager): boolean {
        const view = render.camera.matrixWorld;
        if (!this.view.equals(view) || this.touching || render.getPawnCount() < 20 ||
            !network.isInWorld() || network.isWorldLoading() || network.isPlayingReplay() ||
            network.isObserving() || network.actors.objects.get(network.actors.userId)?.isInCombat) {
            this.view.copy(view);
            this.activeUntil = now + 3000;
        }
        if (now < this.activeUntil) {
            this.due = 0;
            return false;
        }
        // Keep fractional time across frames so a 40 Hz device does not drop to 20 Hz.
        if (now + 1.6 < this.due) return true;
        this.due = (this.due && now - this.due < IDLE_INTERVAL ? this.due : now) + IDLE_INTERVAL;
        return false;
    }
}
