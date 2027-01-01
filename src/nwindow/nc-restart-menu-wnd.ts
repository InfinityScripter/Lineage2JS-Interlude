import type NDomLayer from "./ndom";
import type { NDomButton_T } from "./ndom";
import { SKIN_SLOTS } from "./skin-textures";
import { RestartPointType_T } from "../network/game-packets";
import { useRussian } from "../preferences";
import SysString_T from "./sys-string";

const TEX_BACK = "L2UI_CH3.SystemMenuWnd.system2_back";
const TEX_BUTTON = SKIN_SLOTS.bigButton;
const TEX_BUTTON_DOWN = SKIN_SLOTS.bigButtonDown;

const BUTTON_LABELS = [SysString_T.ToVillage, SysString_T.ToHideaway, SysString_T.ToCastle, SysString_T.ToSiegeHQ, SysString_T.Fixed]; // village, hideaway, castle, siege HQ, fixed (0x100b7518..0x100b77f4); index is the restart type sent.
const BUTTON_Y = [6, 30, 54, 78, 102];

export class NCRestartMenuWnd { // NCRestartMenuWnd: NCConsole 0x10064824 SetWindowPos(W/2 - 64, H/2 - 64, 128, 128); paint 0x100b6aa0.
    public static getTextures(): string[] { return [TEX_BACK, TEX_BUTTON, TEX_BUTTON_DOWN, `?${TEX_BUTTON}_over`]; }

    public readonly element: HTMLDivElement;
    protected readonly buttons: NDomButton_T[] = [];
    protected isActive = false;
    protected readonly rescue: NDomButton_T;
    protected requested = false;
    protected readonly rescueLabel = useRussian() ? "Попросить рес" : "Ask for revive";

    public onRescue: () => void = null;
    public onRestart: (type: RestartPointType_T) => void = null;

    public constructor(protected readonly layer: NDomLayer) {
        const manager = layer.getManager();

        this.element = layer.createWindow(0, 0, 128, 164);
        this.element.hidden = true;
        this.element.style.overflow = "hidden";
        layer.tile(this.element, 0, 0, 141, 131, 0, 0, 141, 131, TEX_BACK); // 0x100b6b15 draws a 141x131 rect; only the part inside the window is decoded.

        for (let i = 0; i < BUTTON_LABELS.length; i++)
            this.buttons.push(layer.button(this.element, 16, BUTTON_Y[i], 96, 23, TEX_BUTTON, TEX_BUTTON_DOWN, null, manager.getSysString(BUTTON_LABELS[i]), () => this.restart(i as RestartPointType_T)));

        this.rescue = layer.button(this.element, 2, 133, 124, 29, TEX_BUTTON, TEX_BUTTON_DOWN, null, this.rescueLabel, () => this.requestRescue(), null, 96);
    }

    public isVisible() { return !this.element.hidden; }
    public getIsActive() { return this.isActive; }
    public setVisible(isVisible: boolean) { this.element.hidden = !isVisible; }

    public placeOnScreen(screenWidth: number, screenHeight: number) { this.layer.place(this.element, Math.trunc(screenWidth * 0.5 - 64), Math.trunc(screenHeight * 0.5 - 82)); }

    public setOptions(available: boolean[]) { // 0x100b6280 / 0x100b6200: unavailable buttons are hidden, the rest keep their slots.
        for (let i = 0; i < this.buttons.length; i++)
            this.buttons[i].hidden = !available[i];
        if (!this.isActive) {
            this.requested = false;
            this.rescue.setLabel(this.rescueLabel);
            this.rescue.setEnabled(true);
        }
        this.isActive = true;
    }

    public reset() {
        this.setVisible(false);
        this.isActive = false;
    }

    protected requestRescue() {
        if (!this.isActive || !this.isVisible() || this.requested || !this.onRescue) return;

        this.requested = true;
        this.rescue.setEnabled(false);
        this.rescue.setLabel(useRussian() ? "Запрошено" : "Requested");
        this.onRescue();
    }

    protected restart(type: RestartPointType_T) { // 0x100b62c0..0x100b6500: restart point selection.
        if (!this.isActive || !this.isVisible() || this.buttons[type].hidden) return;
        this.reset();
        this.onRestart?.(type);
    }
}

export default NCRestartMenuWnd;
