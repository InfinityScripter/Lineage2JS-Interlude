import type { WorldGuide_T } from "../assets/decode-worker/decode-protocol";
import { preferences, useRussian } from "../preferences";
import { isTouchMode } from "../touch/touch-mode";
import { LEVEL_RANGE } from "./craft-hunt";
import { levelingSpots, LEVEL_GAP, MAX_LEVEL, type LevelingOrder_T } from "./leveling-areas";
import type { AtlasMonster_T, AtlasPlayer_T } from "./nc-atlas-wnd";
import type NDomLayer from "./ndom";
import {
    distanceTo, findPlaces, hasLocation, mapPlaces, MAX_PLACE_NAME, MAX_PLACES, placeName, readPlaces,
    type MapPlace_T, type NamedPlace_T, type PlaceKind_T
} from "./map-places";

type Tab_T = PlaceKind_T | "all" | "saved";
const TABS: [Tab_T, string, string][] = [
    ["all", "Все", "All"], ["field", "Охота", "Fields"], ["dungeon", "Подземелья", "Dungeons"],
    ["raid", "Рейды", "Raids"], ["saved", "Мои", "Saved"]
];
const ORDERS: [LevelingOrder_T, string, string][] = [
    ["level", "По уровню", "By level"], ["near", "Поближе", "Nearest"], ["hp", "Меньше HP", "Lowest HP"]
];

export function placeButton(parent: HTMLElement, label: string, press: () => void) {
    const button = document.createElement("button");
    button.type = "button";
    button.setAttribute("role", "button");
    button.textContent = label;
    button.addEventListener("click", press);
    parent.append(button);
    return button;
}

export default class NCMapSearch {
    public getPlayer: () => AtlasPlayer_T;
    public getGuide: () => Promise<WorldGuide_T>;
    public getMonsters: () => Promise<AtlasMonster_T[] | null>;
    protected readonly ru = useRussian();
    public readonly distances = new Intl.NumberFormat(this.ru ? "ru-RU" : "en-US");
    protected readonly button: HTMLButtonElement;
    protected readonly huntButton: HTMLButtonElement;
    protected readonly pane: HTMLDivElement;
    protected readonly filters = document.createElement("div");
    protected readonly hunt = document.createElement("div");
    protected readonly level = document.createElement("input");
    protected readonly lower: HTMLButtonElement;
    protected readonly higher: HTMLButtonElement;
    protected readonly myLevel: HTMLButtonElement;
    protected readonly orders = new Map<LevelingOrder_T, HTMLButtonElement>();
    protected order: LevelingOrder_T = "level";
    protected monsters: AtlasMonster_T[] = null;
    protected loadingMonsters = false;
    protected readonly tabs = new Map<Tab_T, HTMLButtonElement>();
    protected readonly input = document.createElement("input");
    protected readonly action: HTMLButtonElement;
    protected readonly summary = document.createElement("div");
    protected readonly list = document.createElement("div");
    protected tab: Tab_T = "all";
    protected places: MapPlace_T[] = null;
    protected loading = false;
    protected key: string = null;
    protected saved: NamedPlace_T[] = [];

    public constructor(protected readonly layer: NDomLayer, protected readonly owner: HTMLElement, protected readonly choose: (place: NamedPlace_T) => void,
        protected readonly forget: (place: NamedPlace_T) => void) {
        this.button = placeButton(owner, "", () => this.toggle(false));
        this.huntButton = placeButton(owner, "", () => this.toggle(true));
        this.button.className = this.huntButton.className = "ndom-absolute map-place-toggle";
        layer.place(this.button, 66, 1, 90, 28);
        layer.place(this.huntButton, 159, 1, 111, 28);
        this.pane = layer.createWindow(3, 29, 328, 351, owner);
        this.pane.classList.add("map-place-search");
        const tabs = document.createElement("div"), line = document.createElement("div");
        tabs.className = "map-place-tabs";
        for (const [tab, ru, en] of TABS) this.tabs.set(tab, placeButton(tabs, this.ru ? ru : en, () => this.select(tab)));

        line.className = "map-place-line";
        this.input.spellcheck = false;
        this.input.autocomplete = "off";
        this.input.autocapitalize = "off";
        this.input.enterKeyHint = "done";
        this.input.addEventListener("input", () => this.render());
        this.input.addEventListener("keydown", event => {
            if (event.key !== "Enter" || event.isComposing) return;
            event.preventDefault();
            if (this.tab === "saved") this.save();
            else this.list.querySelector<HTMLButtonElement>(".map-place-row")?.click();
        });
        line.append(this.input);
        const clear = placeButton(line, "×", () => {
            this.input.value = "";
            this.render();
            this.input.focus();
        });
        clear.setAttribute("aria-label", this.ru ? "Очистить" : "Clear");
        this.action = placeButton(line, "", () => {
            if (this.tab === "saved") return this.save();
            const { level } = this.getPlayer();
            this.input.value = Math.max(1, level - LEVEL_RANGE) + "–" + (level + LEVEL_RANGE);
            this.render();
        });
        this.filters.className = this.hunt.className = "map-place-controls";
        this.filters.append(tabs, line);
        const levels = document.createElement("div"), sorts = document.createElement("div");
        levels.className = "map-hunt-level";
        sorts.className = "map-hunt-order";
        const label = document.createElement("span");
        label.textContent = this.ru ? "Уровень" : "Level";
        levels.append(label);
        this.lower = placeButton(levels, "−", () => this.step(-1));
        this.lower.setAttribute("aria-label", this.ru ? "Уровень ниже" : "Lower level");
        this.level.inputMode = "numeric";
        this.level.autocomplete = "off";
        this.level.enterKeyHint = "done";
        this.level.placeholder = "1–" + MAX_LEVEL;
        this.level.setAttribute("aria-label", label.textContent);
        this.level.addEventListener("focus", () => this.level.select());
        this.level.addEventListener("input", () => this.render());
        this.level.addEventListener("keydown", event => {
            if (event.isComposing) return;
            if (event.key === "Enter") {
                event.preventDefault();
                this.level.blur();
                this.list.querySelector<HTMLButtonElement>(".map-place-row")?.focus({ preventScroll: true });
            } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                event.preventDefault();
                this.step(event.key === "ArrowUp" ? 1 : -1);
            }
        });
        levels.append(this.level);
        this.higher = placeButton(levels, "+", () => this.step(1));
        this.higher.setAttribute("aria-label", this.ru ? "Уровень выше" : "Higher level");
        this.myLevel = placeButton(levels, "", () => this.step(0));
        for (const [order, ru, en] of ORDERS) this.orders.set(order, placeButton(sorts, this.ru ? ru : en, () => {
            this.order = order;
            this.render();
        }));
        this.hunt.append(levels, sorts);
        this.summary.className = "map-place-summary";
        this.summary.setAttribute("role", "status");
        this.list.className = "map-place-list";
        this.pane.append(this.filters, this.hunt, this.summary, this.list);
        owner.addEventListener("keydown", event => {
            if (event.key !== "Escape" || this.pane.hidden || event.isComposing) return;
            event.stopImmediatePropagation();
            event.preventDefault();
            this.close();
            (this.hunt.hidden ? this.button : this.huntButton).focus();
        }, true);
        this.close();
    }

    public setOwner(name: string | null, namespace: number) {
        const key = name === null ? null : "places:" + JSON.stringify([name, namespace]);
        if (key === this.key) return;
        this.close();
        this.key = key;
        this.saved = key ? readPlaces(preferences.getItem(key)) : [];
        this.tab = "all";
        this.input.value = "";
    }

    public close() {
        this.owner.classList.remove("ndom-picker-open");
        this.button.textContent = this.ru ? "Куда идти" : "Find places";
        this.button.setAttribute("aria-expanded", "false");
        this.huntButton.textContent = this.ru ? "Где качаться" : "Leveling";
        this.huntButton.setAttribute("aria-expanded", "false");
        this.pane.hidden = true;
        this.list.replaceChildren();
        if (this.tab === "saved") this.input.value = "";
        if (document.activeElement === this.input) this.input.blur();
        if (document.activeElement === this.level) this.level.blur();
    }

    protected toggle(hunt: boolean) {
        if (!this.pane.hidden) {
            const same = hunt === !this.hunt.hidden;
            this.close();
            if (same) return;
        }
        this.owner.classList.add("ndom-picker-open");
        const button = hunt ? this.huntButton : this.button;
        button.textContent = this.ru ? "К карте" : "Back to map";
        button.setAttribute("aria-expanded", "true");
        this.pane.hidden = false;
        this.filters.hidden = hunt;
        this.hunt.hidden = !hunt;
        if (hunt) {
            if (!this.monsters && !this.loadingMonsters) void this.loadHunt();
            this.step(0);
        } else this.select(this.tab);
        if (isTouchMode() || hunt) button.focus();
        else this.input.focus();
    }

    protected readLevel() {
        const value = this.level.value.trim();
        const level = /^\d{1,2}$/.test(value) ? Number(value) : 0;
        return level >= 1 && level <= MAX_LEVEL ? level : 0;
    }

    protected step(delta: number) {
        const current = this.getPlayer().level;
        const level = delta ? (this.readLevel() || current || 1) + delta : current;
        this.level.value = delta || level ? String(Math.max(1, Math.min(MAX_LEVEL, level))) : "";
        this.render();
    }

    protected async loadHunt() {
        this.loadingMonsters = true;
        this.monsters = await this.getMonsters();
        this.loadingMonsters = false;
        if (!this.pane.hidden && !this.hunt.hidden) this.render();
    }

    protected select(tab: Tab_T) {
        const save = tab === "saved";
        if (save !== (this.tab === "saved")) this.input.value = "";
        this.tab = tab;
        for (const [key, button] of this.tabs) button.setAttribute("aria-pressed", String(key === tab));
        this.input.maxLength = save ? MAX_PLACE_NAME : 64;
        this.input.placeholder = save ? this.ru ? "Название точки" : "Name this spot" :
            this.ru ? "Название или 30–40" : "Name or level 30–40";
        this.input.setAttribute("aria-label", this.input.placeholder);
        this.action.textContent = save ? this.ru ? "Сохранить" : "Save here" : this.ru ? "Мой ур." : "My level";
        if (!save && !this.places && !this.loading) void this.load();
        this.render();
    }

    protected async load() {
        this.loading = true;
        try {
            const guide = await this.getGuide();
            this.places = mapPlaces(guide, this.layer.getManager().strings.npcNames, this.ru);
        } catch (error) {
            console.warn("Could not load map places", error);
        } finally {
            this.loading = false;
            if (!this.pane.hidden && this.hunt.hidden && this.tab !== "saved") this.render();
        }
    }

    protected render() {
        const { ru, list, summary, tab } = this;
        list.replaceChildren();
        list.scrollTop = 0;
        if (!this.hunt.hidden) return this.renderHunt();
        if (tab === "saved") return this.renderSaved();
        const player = this.getPlayer();
        this.action.disabled = !player.level;
        if (!this.places) {
            summary.textContent = this.loading ? ru ? "Загрузка…" : "Loading…" : ru ? "Не удалось загрузить места" : "Could not load places";
            if (!this.loading) placeButton(list, ru ? "Повторить" : "Retry", () => this.select(tab));
            return;
        }
        const rows = findPlaces(this.places, player, tab, this.input.value);
        const order = rows[0]?.exact && !rows[rows.length - 1].exact ?
            ru ? "Сначала точные совпадения" : "Exact matches first" : ru ? "Сначала ближайшие" : "Nearest first";
        summary.textContent = rows.length ? (ru ? "Найдено " : "Found ") + rows.length + "  ·  " + order :
            ru ? "Ничего не найдено. Измените запрос или вкладку." : "No results. Try another name or tab.";
        let index = 0;
        const more = () => {
            for (const { place, distance } of rows.slice(index, index + 24)) {
                const level = place.level ? String(place.level) + (place.maxLevel ? "–" + place.maxLevel : place.kind === "raid" ? "" : "+") : "—";
                const kind = this.tabs.get(place.kind).textContent;
                const detail = Number.isFinite(distance) ? [kind, place.territory].filter(Boolean).join("  ·  ") :
                    ru ? "Нет координат" : "No location";
                this.row(list, place, level, detail, distance);
                index++;
            }
            if (index >= rows.length) return;
            const button = placeButton(list, ru ? "Показать ещё" : "Show more", () => {
                button.remove();
                more();
            });
        };
        more();
    }

    protected renderHunt() {
        const { ru, list, summary } = this, player = this.getPlayer();
        const level = this.readLevel();
        this.lower.disabled = level === 1;
        this.higher.disabled = level === MAX_LEVEL;
        this.myLevel.disabled = !player.level;
        this.myLevel.textContent = (ru ? "Мой ур." : "My level") + (player.level ? " " + player.level : "");
        for (const [order, button] of this.orders) button.setAttribute("aria-pressed", String(this.order === order));
        if (!level) {
            summary.textContent = (ru ? "Введите уровень 1–" : "Enter a level from 1 to ") + MAX_LEVEL;
            return;
        }
        if (!this.monsters) {
            summary.textContent = this.loadingMonsters ? ru ? "Загрузка…" : "Loading…" : ru ? "Атлас не загрузился" : "Could not load atlas";
            if (!this.loadingMonsters) placeButton(list, ru ? "Повторить" : "Retry", () => {
                void this.loadHunt();
                this.render();
            });
            return;
        }
        const rows = levelingSpots(this.monsters, player, level, this.order);
        const range = Math.max(1, level - LEVEL_GAP) + "–" + Math.min(MAX_LEVEL, level + LEVEL_GAP);
        summary.textContent = rows.length ? (ru ? "Мобы ур. " : "Mobs Lv. ") + range + (ru ? "  ·  Выбери место на карте" : "  ·  Pick a spot to mark it") :
            ru ? "Для этого уровня нет мест" : "No spots at this level";
        for (const { area, monster, x, y, distance } of rows) {
            const name = placeName(area, ru);
            const npc = this.layer.getManager().strings.npcNames[monster.id] || "#" + monster.id;
            this.row(list, { name, x, y, z: player.z, hunt: true }, String(monster.level), npc + "  ·  " + this.distances.format(monster.hp) + " HP", distance);
        }
    }

    protected row(parent: HTMLElement, place: NamedPlace_T, level: string, detail: string, distance: number) {
        const { x, y, z, name, hunt } = place;
        const button = placeButton(parent, "", () => {
            this.close();
            this.choose({ x, y, z, name, hunt });
        });
        button.className = "map-place-row";
        button.disabled = !Number.isFinite(distance);
        const badge = document.createElement("span"), text = document.createElement("span"), subtitle = document.createElement("small");
        const range = document.createElement("span");
        badge.textContent = level;
        text.textContent = name;
        subtitle.textContent = detail;
        text.append(subtitle);
        range.textContent = button.disabled ? "—" : this.distances.format(distance);
        button.title = name + " · " + detail;
        button.append(badge, text, range);
    }

    protected save() {
        const name = this.input.value.trim();
        if (!name || !this.key || this.saved.length >= MAX_PLACES) return;
        if (this.saved.some(point => point.name.toLowerCase() === name.toLowerCase())) {
            this.summary.textContent = this.ru ? "Это название уже занято" : "That name is already in use";
            return;
        }
        const { x, y, z } = this.getPlayer();
        const point = { name, x: Math.round(x), y: Math.round(y), z: Math.round(z) };
        if (!hasLocation(point)) {
            this.summary.textContent = this.ru ? "Координаты недоступны" : "Position unavailable";
            return;
        }
        this.saved.unshift(point);
        this.input.value = "";
        preferences.setItem(this.key, JSON.stringify(this.saved));
        this.render();
    }

    protected renderSaved() {
        const { ru, saved } = this, player = this.getPlayer();
        this.action.disabled = !this.key || !this.input.value.trim() || saved.length >= MAX_PLACES;
        this.summary.textContent = !this.key ? ru ? "Выберите персонажа" : "Select a character" :
            (saved.length === MAX_PLACES ? ru ? "Нет свободных мест" : "No free slots" :
                ru ? "Сохранить, где я стою" : "Save my current location") + "  ·  " + saved.length + "/" + MAX_PLACES;
        for (const [i, point] of saved.entries()) {
            const line = document.createElement("div");
            line.className = "map-place-saved";
            this.list.append(line);
            this.row(line, point, "◆", point.x + ", " + point.y + ", " + point.z, distanceTo(player, point));
            const remove = placeButton(line, "×", () => {
                const label = document.createElement("span");
                label.textContent = point.name;
                line.replaceChildren(label);
                line.classList.add("confirm");
                placeButton(line, ru ? "Удалить" : "Delete", () => {
                    this.forget(point);
                    saved.splice(i, 1);
                    preferences.setItem(this.key, JSON.stringify(saved));
                    this.render();
                });
                placeButton(line, ru ? "Отмена" : "Cancel", () => this.render()).focus();
            });
            remove.setAttribute("aria-label", (ru ? "Удалить " : "Delete ") + point.name);
        }
    }
}
