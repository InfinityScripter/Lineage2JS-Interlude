import { useRussian } from "../preferences";
import NCFrameCtrl from "../nwindow/nc-frame-ctrl";
import type NDomLayer from "../nwindow/ndom";
import NWindowStyle from "../nwindow/nwindow-style";
import { SKIN_SLOTS } from "../nwindow/skin-textures";

const TEX_BACK = "L2UI_ch3.NpcWnd.Npc1_back";
const WIDTH = 316;
const HEIGHT = 392;
const LINE_HEIGHT = 14;

const movement = {
    ru: {
        auto: ["Тяни джойстик до стрелок для автобега.", "Коснись его ещё раз, чтобы остановиться."],
        manual: ["Тяни джойстик, чтобы идти. Отпусти,", "чтобы остановиться. Автобег выключен."]
    },
    en: {
        auto: ["Drag the stick to the arrows to auto-run.", "Tap the stick again to stop."],
        manual: ["Drag the stick to walk. Release it to stop.", "Auto-run is off."]
    }
};

const english: [string, string[]][] = [
    ["Camera", ["Drag the view to turn, pinch to zoom."]],
    ["Creatures and people", ["Tap to select, tap again to attack or talk."]],
    ["Hunting", ["Tap Auto hunt to start or stop hunting.", "Set skills and potions in Skills."]],
    ["Shortcuts", ["Tap to use, swipe to change the page,", "hold to switch auto soulshots."]],
    ["Ctrl and Shift", ["Tap: for the next action. Hold: stays on."]],
    ["GM Shop", ["Select an item, tap Add to cart, then", "review the total. Buy completes it."]]
];

const russian: [string, string[]][] = [
    ["Камера", ["Веди пальцем для поворота, разведи два", "пальца для приближения."]],
    ["Цель", ["Коснись для выбора, ещё раз для атаки", "или разговора. Меч сам найдёт монстра."]],
    ["Автоохота", ["За городом нажми «Автоохота». Останови", "той же кнопкой. Атаки и зелья в «Умениях»."]],
    ["Быстрые ячейки", ["Смахни для смены страницы. Удерживай", "заряды, чтобы включить их автоматически."]],
    ["Ctrl и Shift", ["Касание на один раз, удержание фиксирует."]],
    ["GM Shop", ["Выбери товар и нажми «Добавить». Проверь", "сумму в корзине и нажми «Купить»."]]
];

export class TouchHelpWnd { // Shown once, when a player first enters the world with fingers.
    public readonly element: HTMLDivElement;
    protected readonly movementLines: HTMLDivElement[] = [];
    protected isLoaded = false;
    protected request = 0;

    public constructor(protected readonly layer: NDomLayer, protected readonly onClose: () => void) {
        this.element = layer.createWindow(0, 0, WIDTH, HEIGHT);
        this.element.hidden = true;
        this.element.classList.add("ndom-opaque");
    }

    public hide() {
        this.request++;
        this.element.hidden = true;
    }

    public async show(allowAutoRun: boolean) {
        const layer = this.layer;

        if (!this.isLoaded) {
            const request = ++this.request;
            await layer.loadTextures([TEX_BACK, SKIN_SLOTS.button, SKIN_SLOTS.buttonDown, ...NCFrameCtrl.getTextures()]);
            if (request !== this.request) return;
            this.create();
            this.isLoaded = true;
        }

        const lines = movement[useRussian() ? "ru" : "en"][allowAutoRun ? "auto" : "manual"];
        this.movementLines.forEach((element, index) => layer.renderText(element, lines[index], NWindowStyle.DEFAULT_COLOR));
        const { width, height } = layer.getManager().canvas;
        layer.place(this.element, Math.trunc((width - WIDTH) / 2), Math.trunc((height - HEIGHT) / 2));
        this.element.hidden = false;
        layer.activate(this.element);
    }

    protected create() {
        const layer = this.layer;
        let y = 32;

        layer.tile(this.element, 0, 20, WIDTH, HEIGHT - 20, 0, 0, WIDTH, HEIGHT - 20, TEX_BACK);
        const ru = useRussian();
        const close = () => {
            this.hide();
            this.onClose();
        };
        NCFrameCtrl.createDOM(layer, this.element, WIDTH, ru ? "Сенсорное управление" : "Touch Controls", false, close);
        layer.text(this.element, ru ? "Движение" : "Walk", NWindowStyle.VALUE_COLOR, undefined, 20, y);
        for (let i = 0; i < 2; i++) this.movementLines.push(layer.text(this.element, "", NWindowStyle.DEFAULT_COLOR, undefined, 20, y += LINE_HEIGHT));
        y += LINE_HEIGHT + 5;
        for (const [title, lines] of ru ? russian : english) {
            layer.text(this.element, title, NWindowStyle.VALUE_COLOR, undefined, 20, y);
            for (const line of lines) layer.text(this.element, line, NWindowStyle.DEFAULT_COLOR, undefined, 20, y += LINE_HEIGHT);
            y += LINE_HEIGHT + 5;
        }
        layer.button(this.element, (WIDTH - 76) / 2, HEIGHT - 42, 76, 23, SKIN_SLOTS.button, SKIN_SLOTS.buttonDown, null, "OK", close).style.scale = "1.65";
    }
}

export default TouchHelpWnd;
