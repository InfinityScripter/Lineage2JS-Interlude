import "../../style/menu.scss";
import MENU_ICONS from "./menu-icons";
import { useRussian } from "../preferences";
import { isTouchMode } from "../touch/touch-mode";
import type NDomLayer from "./ndom";
import SysString_T from "./sys-string";

const TEX_OUTLINE = "L2UI_CH3.Etc.menu_outline";
const arrBack = ["L2UI_CH3.SmallWnd.Smallwindow_back1", "L2UI_CH3.SmallWnd.Smallwindow_back2", "L2UI_CH3.SmallWnd.Smallwindow_back3"];
const arrGrip = ["L2UI_CH3.FrameCtrl.smallbar1", "L2UI_CH3.FrameCtrl.smallbar2", "L2UI_CH3.FrameCtrl.smallbar3"];
export type MenuButton_T = "hunt" | "huntSetup" | "bots" | "stores" | "shop" | "buffer" | "raid" | "characterStatus" | "inventory" | "map" | "system";
const arrButtons: { id: MenuButton_T, label: SysString_T | [string, string], texture: string, icon?: string }[] = [
    { id: "hunt", label: ["Автоохота (Alt+Q)", "Auto hunt (Alt+Q)"], texture: TEX_OUTLINE },
    { id: "bots", label: ["Боты, охота и город (Alt+E)", "Bots, hunting and town (Alt+E)"], texture: TEX_OUTLINE },
    { id: "stores", label: ["Лавки рядом (Alt+S)", "Stores nearby (Alt+S)"], texture: TEX_OUTLINE, icon: "icon.etc_adena_i00" },
    { id: "shop", label: ["GM-шоп", "GM Shop"], texture: TEX_OUTLINE, icon: "icon.etc_treasure_box_i08" },
    { id: "characterStatus", label: SysString_T.CharacterStatusAltI, texture: "L2UI_CH3.MenuIcon.MenuButton1" },
    { id: "inventory", label: SysString_T.InventoryAltV, texture: "L2UI_CH3.MenuIcon.MenuButton2" },
    { id: "map", label: SysString_T.MapAltM, texture: "L2UI_CH3.MenuIcon.MenuButton3" },
    { id: "system", label: SysString_T.SystemAltX, texture: "L2UI_CH3.MenuIcon.MenuButton4" }
];
const STEP = 37;

export class NCMenuWnd {
    public static getTextures() { return [...arrBack, ...arrGrip, ...arrButtons.flatMap(({ texture, icon }) => [texture, `${texture}_down`, `?${texture}_over`, ...(icon ? [icon] : [])])]; }
    public readonly element: HTMLDivElement;
    public onSelect: (button: MenuButton_T) => void = null;
    protected readonly layer: NDomLayer;
    protected readonly icons = isTouchMode() ? arrButtons.filter(({ id }) => id !== "hunt" && id !== "shop") : arrButtons;
    protected readonly width = 25 + this.icons.length * STEP;
    protected readonly arrButtonElements: HTMLElement[] = [];
    protected readonly huntAction = document.createElement("button");
    private readonly potionLabel = document.createElement("span");
    private readonly ru = useRussian();
    protected isHunting = false;

    public constructor(layer: NDomLayer) {
        this.layer = layer;
        this.element = layer.createWindow(0, 0, this.width, 46);
        this.element.classList.add("ndom-opaque"); // NCConsole 0x100617f6 creates NCMenuWnd with style 0x85002; bit 0x80000 skips TransparencyMode.
        this.element.hidden = true;
        this.element.setAttribute("role", "toolbar");
        this.element.setAttribute("aria-label", "Game menu");

        // NCMenuWnd::OnCreate 0x100a9290 / OnDestroy 0x100a9650.
        const grip = layer.createWindow(0, 0, 12, 46, this.element); // NCFrameCtrl grip in the 12px strip left of the back slices (L2.4_20 capture).

        layer.tile(grip, 0, 0, 12, 8, 0, 0, 12, 8, arrGrip[0]);
        layer.tile(grip, 0, 8, 12, 30, 0, 0, 12, 8, arrGrip[1]);
        layer.tile(grip, 0, 38, 12, 8, 0, 0, 12, 8, arrGrip[2]);
        grip.addEventListener("mousedown", event => {
            if (event.button !== 0) return;

            event.preventDefault();
            layer.dragWindow(this.element, event);
        });

        layer.tile(this.element, 12, 0, 16, 46, 0, 0, 16, 46, arrBack[0]);
        layer.tile(this.element, 28, 0, this.width - 44, 46, 0, 0, 16, 46, arrBack[1]);
        layer.tile(this.element, this.width - 16, 0, 16, 46, 0, 0, 16, 46, arrBack[2]);

        this.icons.forEach(({ id, texture, icon }, index) => {
            const x = 19 + index * STEP, select = () => { if (this.onSelect) this.onSelect(id); };

            if (id === "hunt" || id === "bots") {
                const picture = document.createElement("div");

                picture.className = `menu-icon menu-icon-${id}`;
                layer.place(picture, x + 1, 7, 32, 32);
                for (const svg of MENU_ICONS[id]) picture.appendChild(document.createElement("div")).style.backgroundImage = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
                this.element.appendChild(picture);
            }
            if (icon && layer.hasTexture(icon)) layer.tile(this.element, x + 1, 7, 32, 32, 0, 0, 32, 32, icon);
            const button = layer.button(this.element, x, 6, 34, 34, texture, `${texture}_down`, null, null, select, () => { });

            layer.tooltip(this.element, button, () => this.getLabel(index));
            button.addEventListener("mousedown", event => event.preventDefault()); // a click does not take the focus: Enter opens the chat instead of repeating it
            button.tabIndex = 0;
            button.setAttribute("role", "button");
            button.setAttribute("aria-label", this.getLabel(index));
            this.arrButtonElements.push(button);
            button.addEventListener("keydown", event => {
                if (event.repeat || event.key !== "Enter" && event.key !== " ") return;

                event.preventDefault();
                select();
            });
        });

        const shortcuts = document.createElement("div");
        shortcuts.className = "menu-actions";
        const ru = this.ru;
        const actions: [MenuButton_T, string][] = [
            ["hunt", ru ? "Автоохота" : "Auto hunt"], ["huntSetup", ru ? "Умения" : "Skills"],
            ["buffer", ru ? "Бафы" : "Buffs"], ["shop", "GM Shop"], ["raid", ru ? "Группа РБ" : "Raid party"]
        ];

        for (const [action, label] of actions) {
            const button = action === "hunt" ? this.huntAction : document.createElement("button");

            button.textContent = label;
            if (action === "huntSetup") {
                button.className = "menu-skills";
                this.potionLabel.className = "menu-potions";
                button.appendChild(this.potionLabel);
            }
            button.addEventListener("mousedown", event => event.preventDefault());
            button.addEventListener("click", () => this.onSelect?.(action));
            shortcuts.appendChild(button);
        }
        this.huntAction.setAttribute("aria-pressed", "false");
        this.element.appendChild(shortcuts);
    }

    public placeOnScreen(width: number, height: number) { this.layer.place(this.element, width - this.width, height - 46); }
    public updateKeyBindings() { this.arrButtonElements.forEach((button, index) => button.setAttribute("aria-label", this.getLabel(index))); }
    public setPotionCount(count: number | null) {
        const ru = this.ru, label = ru ? "Умения и зелья" : "Skills and potions";
        this.potionLabel.textContent = count === null ? ru ? "и зелья" : "& potions" : count > 999 ? "MP 999+" : `MP × ${count}`;
        this.potionLabel.classList.toggle("enabled", count !== null);
        this.potionLabel.classList.toggle("empty", count === 0);
        this.potionLabel.parentElement.setAttribute("aria-label", count === null ? label : label + (ru ? ". Запас зелий MP — " : ". MP potions — ") + count);
    }

    public setHunting(isHunting: boolean) {
        this.isHunting = isHunting;
        this.huntAction.textContent = this.ru ? isHunting ? "Стоп охоты" : "Автоохота" : isHunting ? "Stop hunt" : "Auto hunt";
        this.huntAction.setAttribute("aria-pressed", String(isHunting));
        this.element.querySelector(".menu-icon-hunt")?.classList.toggle("active", isHunting);
        this.updateKeyBindings();
    }
    protected getLabel(index: number) {
        const { id, label } = this.icons[index], manager = this.layer.getManager();

        if (id === "hunt" && this.isHunting) return manager.formatWindowKeyText(this.ru ? "Остановить автоохоту (Alt+Q)" : "Stop auto hunt (Alt+Q)");

        return Array.isArray(label) ? manager.formatWindowKeyText(label[Number(!this.ru)]) : manager.getSysString(label);
    }
    public setVisible(visible: boolean) { this.element.hidden = !visible; }
}

export default NCMenuWnd;
