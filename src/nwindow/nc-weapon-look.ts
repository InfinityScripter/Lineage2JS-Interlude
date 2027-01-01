import { preferences, useRussian } from "../preferences";
import { weaponModel, bladeStyle, hasBlades, type BladeKind_T, type BladeStyle_T } from "../objects/weapon-model";
import type NDomLayer from "./ndom";

function drawBlade(canvas: HTMLCanvasElement, kind: BladeKind_T, style: BladeStyle_T) {
    canvas.width = 296;
    canvas.height = 80;
    const context = canvas.getContext("2d");
    if (!context) return;

    const { position, uv, index, metal, origin, span } = weaponModel(kind, style);
    const scale = Math.min((canvas.width - 8) / span[0], (canvas.height - 6) / span[1]);
    const left = canvas.width / 2 - (origin[0] + span[0] / 2) * scale;
    const top = canvas.height / 2 + (origin[1] + span[1] / 2) * scale;
    const points = Array.from({ length: position.length / 3 }, (_, i) => ({
        x: left + position[3 * i] * scale, y: top - position[3 * i + 1] * scale,
        z: position[3 * i + 2], u: uv[2 * i], v: uv[2 * i + 1]
    }));
    const faces = Array.from({ length: index.length / 3 }, (_, i) => {
        const a = points[index[i * 3]], b = points[index[i * 3 + 1]], c = points[index[i * 3 + 2]];
        return { a, b, c, depth: a.z + b.z + c.z };
    });

    context.lineWidth = 0.8;
    for (const { a, b, c } of faces.sort((left, right) => left.depth - right.depth)) {
        const row = metal[Math.floor((a.v + b.v + c.v) * metal.length / 3)];
        const color = row[Math.floor((a.u + b.u + c.u) * row.length / 3)];
        context.fillStyle = context.strokeStyle = "#" + color.toString(16).padStart(6, "0");
        context.beginPath();
        context.moveTo(a.x, a.y);
        context.lineTo(b.x, b.y);
        context.lineTo(c.x, c.y);
        context.closePath();
        context.fill();
        context.stroke();
    }
}

export default class NCWeaponLook {
    protected readonly button = document.createElement("button");
    protected readonly pane: HTMLDivElement;
    protected readonly ru = useRussian();

    public constructor(layer: NDomLayer, protected readonly owner: HTMLElement, beforeOpen: () => BladeKind_T | null,
        protected readonly apply: (kind: BladeKind_T) => void) {
        const button = this.button;
        button.type = "button";
        button.hidden = !hasBlades;
        button.className = "ndom-absolute ndom-look-toggle";
        button.textContent = this.ru ? "Облик" : "Look";
        button.title = this.ru ? "Облик оружия" : "Weapon appearance";
        button.setAttribute("role", "button");
        button.setAttribute("aria-label", button.title);
        owner.append(button);
        layer.place(button, 82, 1, 60, 28);
        this.pane = layer.createWindow(6, 30, 244, 184, owner);
        this.pane.classList.add("ndom-weapon-look");
        this.close();
        button.addEventListener("click", () => {
            if (!this.pane.hidden) return this.close();

            this.open(beforeOpen() ?? "dagger");
        });
        owner.addEventListener("keydown", event => {
            if (event.key !== "Escape" || this.pane.hidden) return;
            event.stopImmediatePropagation();
            event.preventDefault();
            this.close();
            this.button.focus();
        }, true);
    }

    protected open(kind: BladeKind_T) {
        this.owner.classList.add("ndom-picker-open");
        this.pane.replaceChildren();
        this.pane.hidden = false;
        this.button.setAttribute("aria-expanded", "true");
        for (const type of ["dagger", "sword"] as const) {
            const tab = document.createElement("button");
            tab.type = "button";
            tab.setAttribute("role", "button");
            tab.setAttribute("aria-pressed", String(type === kind));
            tab.textContent = type === "dagger" ? this.ru ? "Кинжал" : "Dagger" : this.ru ? "Меч (1 рука)" : "1H sword";
            tab.addEventListener("click", () => {
                if (kind === type) return;
                this.open(type);
            });
            this.pane.append(tab);
        }
        const key = "appearance:" + kind, active = bladeStyle(kind);
        for (const [style, ru, en] of [[null, "Обычный", "Original"], ["antharas", "Антарас", "Antharas"], ["lindvior", "Линдвиор", "Lindvior"]] as const) {
            const choose = document.createElement("button");
            choose.type = "button";
            choose.setAttribute("role", "button");
            choose.setAttribute("aria-pressed", String(style === active));
            choose.textContent = this.ru ? ru : en;
            if (style) {
                const canvas = document.createElement("canvas");
                canvas.setAttribute("aria-hidden", "true");
                drawBlade(canvas, kind, style);
                choose.prepend(canvas);
            }
            choose.addEventListener("click", () => {
                if (style !== active) {
                    if (style) preferences.setItem(key, style);
                    else preferences.removeItem(key);
                    this.apply(kind);
                }
                this.close();
                this.button.focus();
            });
            this.pane.append(choose);
        }
        const note = document.createElement("span");
        note.textContent = this.ru ? "Облик виден только вам" : "Only you see this appearance";
        this.pane.append(note);
        this.pane.querySelector<HTMLButtonElement>('[aria-pressed="true"]').focus();
    }

    public close() {
        this.owner.classList.remove("ndom-picker-open");
        this.pane.hidden = true;
        this.pane.replaceChildren();
        this.button.setAttribute("aria-expanded", "false");
        this.button.classList.toggle("is-custom", !!(bladeStyle("dagger") || bladeStyle("sword")));
    }
}
