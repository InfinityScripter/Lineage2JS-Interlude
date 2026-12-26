import { useRussian } from "../preferences";
import NCFrameCtrl from "../nwindow/nc-frame-ctrl";
import type NDomLayer from "../nwindow/ndom";
import NWindowStyle from "../nwindow/nwindow-style";
import { SKIN_SLOTS } from "../nwindow/skin-textures";

const TEX_BACK = "L2UI_ch3.NpcWnd.Npc1_back";
const WIDTH = 316;
const HEIGHT = 392;
const LINE_HEIGHT = 14;

const english: [string, string[]][] = [
    ["Walk", ["Drag the stick. Pull it up to the arrows", "to keep running."]],
    ["Camera", ["Drag the view to turn, pinch to zoom."]],
    ["Creatures and people", ["Tap to select, tap again to attack or talk."]],
    ["Hunting", ["Tap Автоохота to start, Стоп охоты to stop.", "Use Умения to choose skills."]],
    ["Shortcuts", ["Tap to use, swipe to change the page,", "hold to switch auto soulshots."]],
    ["Ctrl and Shift", ["Tap: for the next action. Hold: stays on."]],
    ["GM Shop", ["Select an item, tap Добавить, then review", "the total. Купить completes the purchase."]]
];

const russian: [string, string[]][] = [
    ["Движение", ["Тяни джойстик. Потяни до стрелок,", "чтобы бежать без удержания."]],
    ["Камера", ["Веди пальцем для поворота, разведи два", "пальца для приближения."]],
    ["Цель", ["Коснись для выбора, ещё раз для атаки", "или разговора. Меч сам найдёт монстра."]],
    ["Автоохота", ["За городом нажми «Автоохота». Останови", "той же кнопкой. Подбор атак в «Умениях»."]],
    ["Быстрые ячейки", ["Смахни для смены страницы. Удерживай", "заряды, чтобы включить их автоматически."]],
    ["Ctrl и Shift", ["Касание на один раз, удержание фиксирует."]],
    ["GM Shop", ["Выбери товар и нажми «Добавить». Проверь", "сумму в корзине и нажми «Купить»."]]
];

export class TouchHelpWnd { // Shown once, when a player first enters the world with fingers.
    public readonly element: HTMLDivElement;
    protected isLoaded = false;

    public constructor(protected readonly layer: NDomLayer, protected readonly onClose: () => void) {
        this.element = layer.createWindow(0, 0, WIDTH, HEIGHT);
        this.element.hidden = true;
        this.element.classList.add("ndom-opaque");
    }

    public async show() {
        const layer = this.layer;

        if (!this.isLoaded) {
            this.isLoaded = true;
            await layer.loadTextures([TEX_BACK, SKIN_SLOTS.button, SKIN_SLOTS.buttonDown, ...NCFrameCtrl.getTextures()]);
            this.create();
        }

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
            this.element.hidden = true;
            this.onClose();
        };
        NCFrameCtrl.createDOM(layer, this.element, WIDTH, ru ? "Управление на телефоне" : "Touch controls", false, close);
        for (const [title, lines] of ru ? russian : english) {
            layer.text(this.element, title, NWindowStyle.VALUE_COLOR, undefined, 20, y);
            for (const line of lines) layer.text(this.element, line, NWindowStyle.DEFAULT_COLOR, undefined, 20, y += LINE_HEIGHT);
            y += LINE_HEIGHT + 5;
        }
        layer.button(this.element, (WIDTH - 76) / 2, HEIGHT - 42, 76, 23, SKIN_SLOTS.button, SKIN_SLOTS.buttonDown, null, "OK", close).style.scale = "1.65";
    }
}

export default TouchHelpWnd;
