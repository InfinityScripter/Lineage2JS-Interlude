import NDomLayer from "./ndom";
import { SKIN_SLOTS } from "./skin-textures";
import { isTouchMode } from "../touch/touch-mode";
import SysString_T from "./sys-string";

const TEX_BACK = "L2UI_CH3.LobbyWnd.lobby_menuback";
const TEX_BUTTON = SKIN_SLOTS.bigButton;
const TEX_BUTTON_DOWN = SKIN_SLOTS.bigButtonDown;

const BUTTON_LABELS = [SysString_T.NewAccount, SysString_T.LostAccount, SysString_T.LoginOptions, SysString_T.ProductionTeam, SysString_T.Replay]; // New Account, Lost Account, Options, Production Team, Replay (OnCreate 0x1009d9a0).
const BUTTON_Y = [8, 33, 58, 83, 107];

export class NCLoginFunctionWnd { // NCLoginFunctionWnd: 120x138, paint 0x1009d760, OnCommand 0x1009d360.
    public static getTextures(): string[] { return [TEX_BACK, TEX_BUTTON, TEX_BUTTON_DOWN, `?${TEX_BUTTON}_over`]; }

    public readonly element: HTMLDivElement;
    public onOption: (index: number) => void = null;

    protected readonly height: number;
    protected readonly layer: NDomLayer;

    public constructor(layer: NDomLayer, parent: HTMLElement) {
        const manager = layer.getManager();

        const touch = isTouchMode();
        this.height = touch ? 98 : 138;
        this.layer = layer;
        this.element = layer.createWindow(0, 0, 120, this.height, parent);

        layer.tile(this.element, 0, 0, 120, this.height, 0, 0, 120, 138, TEX_BACK);

        BUTTON_LABELS.forEach((label, index) => {
            // Preserve the command indices consumed by NConsoleWnd. Only Options and Replay are wired.
            if (touch && index !== 2 && index !== 4) return;
            const y = touch ? (index === 2 ? 8 : 51) : BUTTON_Y[index];
            layer.button(this.element, 13, y, 96, touch ? 39 : 23, TEX_BUTTON, TEX_BUTTON_DOWN, null, manager.getSysString(label), () => { if (this.onOption) this.onOption(index); });
        });
    }

    public placeOnScreen(parentWidth: number, parentHeight: number) { // SetAnchor(9 bottom-right, -34, -10) at 0x1009fdc8.
        this.layer.place(this.element, parentWidth - 120 - 34, parentHeight - this.height - 10);
    }

    public setVisible(isVisible: boolean) { this.element.hidden = !isVisible; }
}

export default NCLoginFunctionWnd;
