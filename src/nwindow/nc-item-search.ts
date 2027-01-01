import { type default as NDomLayer, NDOM_EDIT_TEXTURES, type NDomEdit_T, type NDomScrollPane_T } from "./ndom";
import { useRussian } from "../preferences";

type SearchPane_T = { pane: NDomScrollPane_T, x: number, y: number, height: number, order: number[] };

function normalizeName(name: string) { return name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim(); }

function wordScore(query: string, word: string) {
    if (word === query) return 1;
    if (word.startsWith(query)) return 0.95;
    if (word.includes(query)) return 0.9;
    if (query.length < 3) return 0;

    const arrRows: number[][] = [Array.from({ length: word.length + 1 }, (_, i) => i)];

    for (let i = 1; i <= query.length; i++) {
        const row = [i], previous = arrRows[i - 1];

        for (let j = 1; j <= word.length; j++) {
            row[j] = Math.min(row[j - 1] + 1, previous[j] + 1, previous[j - 1] + Number(query[i - 1] !== word[j - 1]));
            if (i > 1 && j > 1 && query[i - 1] === word[j - 2] && query[i - 2] === word[j - 1]) row[j] = Math.min(row[j], arrRows[i - 2][j - 2] + 1);
        }
        arrRows.push(row);
    }

    return 0.9 * (1 - arrRows[query.length][word.length] / Math.max(query.length, word.length));
}

function matchScore(query: string, name: string, literal: boolean) {
    if (name === query) return 1;
    if (name.startsWith(query)) return 0.98;
    if (name.includes(query)) return 0.96;
    if (literal) return 0;

    const arrQuery = query.split(" "), arrWords = name.split(" ");

    return 0.9 * arrQuery.reduce((score, part) => score + Math.max(...arrWords.map(word => wordScore(part, word))), 0) / arrQuery.length;
}

export class NCItemSearch {
    public static getTextures() { return NDOM_EDIT_TEXTURES; }
    public readonly button = document.createElement("button");
    public readonly element: HTMLDivElement;
    protected readonly count = document.createElement("span");
    protected readonly ru = useRussian();
    protected readonly edit: NDomEdit_T;
    protected readonly arrPanes: SearchPane_T[];
    protected query = "";
    protected timer: number = null;

    public constructor(protected readonly layer: NDomLayer, protected readonly owner: HTMLElement, panes: NDomScrollPane_T[], protected readonly onChange: () => void) {
        this.arrPanes = panes.map<SearchPane_T>(pane => ({ pane, x: parseFloat(pane.style.left), y: parseFloat(pane.style.top), height: parseFloat(pane.style.height), order: null }));
        const first = this.arrPanes[0], width = parseFloat(first.pane.style.width);

        this.button.type = "button";
        this.button.className = "ndom-absolute ndom-search-toggle";
        this.button.textContent = this.ru ? "Поиск" : "Search";
        this.button.setAttribute("role", "button");
        this.button.setAttribute("aria-expanded", "false");
        this.button.setAttribute("aria-keyshortcuts", "Control+F Meta+F");
        this.button.addEventListener("click", () => this.isOpen() ? this.close() : this.open());
        owner.appendChild(this.button);

        this.element = layer.createWindow(first.x, first.y, width, 33, owner);
        this.element.classList.add("ndom-item-search");
        this.element.hidden = true;
        this.element.setAttribute("role", "search");
        this.edit = layer.edit(this.element, 3, 3, width - 91, 25, false, 100);
        this.edit.input.placeholder = this.ru ? "По названию" : "Search by name";
        this.edit.input.setAttribute("aria-label", this.edit.input.placeholder);
        this.edit.input.autocapitalize = "off";
        this.edit.input.enterKeyHint = "done";
        this.count.setAttribute("role", "status");
        const close = document.createElement("button");

        close.type = "button";
        close.textContent = "×";
        close.setAttribute("role", "button");
        close.setAttribute("aria-label", this.ru ? "Закрыть поиск" : "Close search");
        close.addEventListener("click", () => this.close());
        this.element.append(this.count, close);
        const apply = () => {
            this.timer = null;
            this.query = normalizeName(this.edit.getValue());
            this.arrPanes.forEach(({ pane }) => pane.setScroll(0));
            this.onChange();
            this.refresh();
        };
        this.edit.input.addEventListener("input", event => {
            window.clearTimeout(this.timer);
            this.timer = (event as InputEvent).isComposing ? null : window.setTimeout(apply, 100);
        });
        this.element.addEventListener("keydown", event => {
            event.stopPropagation();
            if (event.isComposing) return;
            if (event.key === "Enter" && event.target === this.edit.input) {
                event.preventDefault();
                if (this.timer !== null) {
                    window.clearTimeout(this.timer);
                    apply();
                }
                this.edit.input.blur();
            }
            if (event.key !== "Escape") return;

            event.preventDefault();
            this.close();
        });
        window.addEventListener("keydown", event => {
            if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.code !== "KeyF" || !owner.getClientRects().length) return;

            const active = layer.getActiveWindow(), focused = document.activeElement;

            if (!active || !active.contains(owner)) return;
            if (focused.matches("input, textarea") && !owner.contains(focused)) return;

            event.preventDefault();
            event.stopImmediatePropagation();
            this.open();
        }, true);
    }

    public isOpen() { return !this.element.hidden; }
    public setHeight(height: number) { // of the panes without the search line
        for (const entry of this.arrPanes) {
            entry.height = height;
            entry.pane.setHeight(this.isOpen() ? height - 35 : height);
        }
    }
    public getIndex(pane: number, index: number) {
        const order = this.arrPanes[pane].order;
        return order ? order[index] ?? -1 : index;
    }

    public open() {
        if (!this.isOpen()) {
            this.button.setAttribute("aria-expanded", "true");
            this.element.hidden = false;
            this.arrPanes.forEach(({ pane, x, y, height }) => {
                this.layer.place(pane, x, y + 35);
                pane.setHeight(height - 35);
                pane.setScroll(0);
            });
            this.onChange();
            this.refresh();
        }
        this.edit.focus();
        this.edit.input.select();
    }

    public close(focus = true) {
        if (!this.isOpen()) return;

        window.clearTimeout(this.timer);
        this.timer = null;
        this.query = "";
        this.edit.setValue("");
        this.button.setAttribute("aria-expanded", "false");
        this.element.hidden = true;
        this.arrPanes.forEach(({ pane, x, y, height }) => {
            this.layer.place(pane, x, y);
            pane.setHeight(height);
            pane.setScroll(0);
        });
        this.onChange();
        this.refresh();
        if (focus) this.arrPanes.find(({ pane }) => !pane.hidden)?.pane.focus();
    }

    public refresh() {
        this.arrPanes.forEach(entry => {
            const { pane } = entry, cells = pane.content.children;
            let shown = cells.length, approximate = false;

            if (this.query || entry.order) {
                const items = Array.from(cells, (element: HTMLElement, index) => ({
                    element, index, score: 1, name: this.query ? normalizeName(element.dataset.searchName || element.getAttribute("aria-label") || "") : ""
                }));
                if (this.query) {
                    // Skip spelling suggestions (and edit distance) when a literal match exists.
                    const literal = items.some(item => item.name.includes(this.query));
                    for (const item of items) item.score = matchScore(this.query, item.name, literal);
                    items.sort((a, b) => b.score - a.score || a.index - b.index);
                    approximate = !literal;
                }
                const order: number[] = [];
                for (const { element, index, score } of items) {
                    element.hidden = score < 0.6;
                    if (element.hidden) continue;

                    element.style.left = `${order.length % 6 * 37}px`;
                    element.style.top = `${Math.trunc(order.length / 6) * 35}px`;
                    order.push(index);
                }
                entry.order = this.query ? order : null;
                shown = order.length;
                pane.setContentHeight(Math.ceil(shown / 6) * 35);
            }
            if (this.query && !shown) pane.dataset.searchEmpty = this.ru ? "Ничего не найдено" : "No matches";
            else delete pane.dataset.searchEmpty;
            if (!pane.hidden && this.isOpen()) this.count.textContent = `${approximate && shown ? "≈" : ""}${shown}/${cells.length}`;
        });
    }
}

export default NCItemSearch;
