import NCFrameCtrl from "../nwindow/nc-frame-ctrl";
import type NDomLayer from "../nwindow/ndom";
import NWindowStyle from "../nwindow/nwindow-style";
import { SKIN_SLOTS } from "../nwindow/skin-textures";
import { useRussian } from "../preferences";
import { touchRanges, type TouchHud, type TouchOptions_T } from "./touch-hud";

const TEX_BACK = "L2UI_ch3.NpcWnd.Npc1_back";
const WIDTH = 312;
const HEIGHT = 312;
const EDITOR_HEIGHT = 96;

const arrSwitches = [
    { key: "isCameraAssisted", label: "Camera assist when walking or fighting", ruLabel: "Помощь камеры в движении и бою" },
    { key: "hasVibration", label: "Vibration", ruLabel: "Вибрация" },
    { key: "isMirrored", label: "Left-handed", ruLabel: "Режим для левшей" },
    { key: "allowAutoRun", label: "Auto-run at the joystick arrows", ruLabel: "Автобег у стрелок джойстика" }
] as const;

export type TouchOptionsHost_T = {
    getOptions: () => TouchOptions_T;
    setOptions: (options: Partial<TouchOptions_T>) => void;
    editLayout: TouchHud["editLayout"];
    showHelp: () => void;
};

export class TouchOptionsWnd { // Settings of the touch controls in the frame of the original windows.
    public readonly element: HTMLDivElement;
    protected readonly editor: HTMLDivElement;
    protected loading: Promise<void> = null;
    protected isOpening = false;

    public constructor(protected readonly layer: NDomLayer, protected readonly host: TouchOptionsHost_T) {
        this.element = layer.createWindow(0, 0, WIDTH, HEIGHT);
        this.element.classList.add("touch-options");
        this.editor = layer.createWindow(0, 0, WIDTH, EDITOR_HEIGHT);
        this.editor.classList.add("touch-editor");
        for (const element of [this.element, this.editor]) {
            element.hidden = true;
            element.classList.add("ndom-opaque");
        }
    }

    public async toggle() {
        if (this.isOpening || !this.element.hidden || !this.editor.hidden) return this.hide();

        this.isOpening = true;
        this.loading ??= this.layer.loadTextures([TEX_BACK, SKIN_SLOTS.smallButton, SKIN_SLOTS.smallButtonDown, SKIN_SLOTS.button, SKIN_SLOTS.buttonDown, SKIN_SLOTS.checkBox, SKIN_SLOTS.checkBoxChecked, ...NCFrameCtrl.getTextures()]).then(() => {
            this.create();
            this.createEditor();
        }, error => {
            this.loading = null;
            this.isOpening = false;
            throw error;
        });
        await this.loading;
        if (!this.isOpening) return;
        this.isOpening = false;
        this.open(this.element, HEIGHT);
    }

    public hide() {
        this.isOpening = false;
        this.element.hidden = true;
        if (!this.editor.hidden) this.closeEditor("cancel");
    }

    protected closeEditor(action: "save" | "cancel") {
        this.editor.hidden = true;
        this.host.editLayout(action);
    }

    protected open(element: HTMLElement, height: number) {
        const canvas = this.layer.getManager().canvas;

        element.hidden = false;
        this.layer.place(element, Math.trunc((canvas.width - WIDTH) / 2), Math.trunc((canvas.height - height) / 2));
        this.layer.activate(element);
    }

    protected createEditor() {
        const layer = this.layer, ru = useRussian();

        layer.tile(this.editor, 0, 0, WIDTH, EDITOR_HEIGHT, 0, 0, WIDTH, EDITOR_HEIGHT, TEX_BACK);
        layer.text(this.editor, ru ? "Перетащи кнопки и джойстик, как удобно." : "Drag the buttons and joystick into place.", NWindowStyle.DEFAULT_COLOR, undefined, 14, 14);
        layer.text(this.editor, ru ? "Тяни за ячейку, чтобы сдвинуть всю панель." : "Drag any slot to move the shortcut bar.", NWindowStyle.DEFAULT_COLOR, undefined, 14, 32);
        layer.button(this.editor, 14, 58, 88, 23, SKIN_SLOTS.button, SKIN_SLOTS.buttonDown, null, ru ? "Сбросить" : "Reset", () => this.host.setOptions({ offsets: {} }), null, 76);
        layer.button(this.editor, 112, 58, 88, 23, SKIN_SLOTS.button, SKIN_SLOTS.buttonDown, null, ru ? "Отмена" : "Cancel", () => this.closeEditor("cancel"), null, 76);
        layer.button(this.editor, 210, 58, 88, 23, SKIN_SLOTS.button, SKIN_SLOTS.buttonDown, null, ru ? "Готово" : "Done", () => this.closeEditor("save"), null, 76);
    }

    protected create() {
        const layer = this.layer, manager = layer.getManager(), ru = useRussian();

        layer.tile(this.element, 0, 20, WIDTH, HEIGHT - 20, 0, 0, WIDTH, HEIGHT - 20, TEX_BACK);
        NCFrameCtrl.createDOM(layer, this.element, WIDTH, ru ? "Сенсорное управление" : "Touch Controls");

        touchRanges.forEach(({ key, label, ruLabel, step, min, max }, index) => {
            const y = 38 + index * 38;
            const value = layer.text(this.element, "", NWindowStyle.VALUE_COLOR, undefined, 211, y + 5);
            const paint = () => layer.renderText(value, `${Math.round(this.host.getOptions()[key] * 100)}%`, NWindowStyle.VALUE_COLOR);
            const change = (direction: number) => {
                this.host.setOptions({ [key]: Math.round(Math.max(min, Math.min(max, this.host.getOptions()[key] + direction * step)) * 100) / 100 });
                paint();
            };

            layer.text(this.element, ru ? ruLabel : label, NWindowStyle.DEFAULT_COLOR, undefined, 20, y + 5);
            layer.button(this.element, 164, y, 38, 21, SKIN_SLOTS.smallButton, SKIN_SLOTS.smallButtonDown, null, "−", () => change(-1));
            layer.button(this.element, 254, y, 38, 21, SKIN_SLOTS.smallButton, SKIN_SLOTS.smallButtonDown, null, "+", () => change(1));
            paint();
        });

        arrSwitches.forEach(({ key, label, ruLabel }, index) => layer.checkbox(this.element, 20, 154 + index * 31, 272, 12, ru ? ruLabel : label, isOn => {
            manager.playButtonSound(true);
            this.host.setOptions({ [key]: isOn });
        }, this.host.getOptions()[key]));

        layer.button(this.element, 22, 273, 126, 23, SKIN_SLOTS.button, SKIN_SLOTS.buttonDown, null, ru ? "Раскладка" : "Move buttons", () => {
            this.element.hidden = true;
            this.host.editLayout("start");
            this.open(this.editor, EDITOR_HEIGHT);
        }, null, 76);
        layer.button(this.element, 164, 273, 126, 23, SKIN_SLOTS.button, SKIN_SLOTS.buttonDown, null, ru ? "Как играть" : "How to play", () => {
            this.element.hidden = true;
            this.host.showHelp();
        }, null, 76);
    }
}

export default TouchOptionsWnd;
