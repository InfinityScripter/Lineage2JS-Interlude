import "../../style/town-board.scss";
import { useRussian } from "../preferences";
import { hasTouchLayout } from "../touch/touch-mode";
import { huntRows, type ServiceButton, type ServiceRow } from "./hunt-panel";
import { shopRows } from "./shop-navigation";
import { raidRows } from "./raid-navigation";
import type { HtmlToken_T } from "./nc-html-viewer";

// Read text and commands from the same parsed rows as the classic client. Never mount server markup.
function boardRows(tokens: HtmlToken_T[], ru: boolean): ServiceRow[] | null {
    const rows: ServiceRow[] = [];
    let row: ServiceRow = null;
    for (const token of tokens) {
        const { tag, isOpen, attrs } = token;
        if (tag === "TR") {
            row = null;
            if (!isOpen || !attrs.VIEW) continue;
            if (!["heading", "stats", "notice", "note", "actions", "role"].includes(attrs.VIEW)) return null;
            row = { view: attrs.VIEW, title: ru ? attrs.TITLE : null, hint: ru ? attrs.HINT : null, text: "", buttons: [] };
            rows.push(row);
        } else if (row && isOpen && (tag === "BUTTON" || tag === "A")) {
            if (tag === "A" || !attrs.ACTION || !attrs.VALUE) return null;
            row.buttons.push({ label: ru && attrs.TITLE || attrs.VALUE, action: attrs.ACTION });
        } else if (row && tag === "TEXTCODE" && !row.title) {
            row.text += token.segments.map(segment => segment.text).join("");
        }
    }
    for (const row of rows) if (!row.title && row.text) {
        row.title = row.text;
        row.text = "";
    }
    return rows;
}

function destinationRows(tokens: HtmlToken_T[], ru: boolean): ServiceRow[] | null {
    const buttons: ServiceButton[] = [];
    for (const { tag, isOpen, attrs } of tokens) {
        if (!isOpen || tag !== "BUTTON" || !attrs.ACTION?.startsWith("bypass _bbsteleport;")) continue;
        if (!attrs.VALUE || attrs.ACTION !== "bypass _bbsteleport;" + attrs.VALUE) return null;
        buttons.push({ label: attrs.VALUE, action: attrs.ACTION });
    }
    if (!buttons.length) return null;
    return [{ view: "heading", title: ru ? "Куда переместиться?" : "Choose a town" }, { view: "actions", buttons }];
}

function npcRows(body: HtmlToken_T["attrs"], tokens: HtmlToken_T[], ru: boolean): ServiceRow[] | null {
    if (!["npc-merchant", "npc-buffer", "npc-clear"].includes(body.SERVICE)) return huntRows(body, tokens);
    if (!body.TITLE || !body.HINT) return null;
    const controls = tokens.filter(t => t.isOpen && (t.tag === "BUTTON" || t.tag === "A"));
    const confirmation = body.SERVICE === "npc-clear";
    if (confirmation) {
        const npc = /^bypass npc_(\d+)_menu$/.exec(controls[0]?.attrs.ACTION);
        if (!npc || controls.length !== 2 || controls[1].attrs.ACTION !== "bypass npc_" + npc[1] + "_cleanup") return null;
    }

    const english = !ru && body.SERVICE === "npc-merchant";
    const rows: ServiceRow[] = [{ view: "heading", title: english ? "GM Shop" : body.TITLE }];
    const info = english ? tokens.slice(0, tokens.indexOf(controls[0])).filter(t => t.tag === "TEXTCODE")
        .map(t => t.segments.map(s => s.text).join("")).slice(1).join(" ") : body.HINT;
    rows.push({ view: "notice", title: info || body.HINT });
    for (const token of controls) {
        const { attrs } = token;
        if (!attrs.TITLE || !attrs.ACTION?.startsWith("bypass ")) return null;
        if (attrs.GROUP) rows.push({ view: "note", title: attrs.GROUP });
        if (!rows[rows.length - 1].buttons) rows.push({ view: confirmation ? "primary" : "actions", buttons: [] });
        const label = english && (attrs.VALUE || tokens[tokens.indexOf(token) + 1]?.segments?.map(s => s.text).join(""));
        rows[rows.length - 1].buttons.push({ label: label || attrs.TITLE, action: attrs.ACTION });
    }
    return rows;
}

// The server separates offers with BR and keeps the count and delivery link together with BR1.
function adventureRows(body: HtmlToken_T["attrs"], tokens: HtmlToken_T[]): ServiceRow[] | null {
    if (!body.TITLE || !["ru", "en"].includes(body.MODE)) return null;
    const rows: ServiceRow[] = [{ view: "heading", title: body.TITLE }];
    let text = "", link: ServiceButton = null, buttons: ServiceButton[] = [];
    for (const { tag, isOpen, attrs, segments } of tokens.slice(tokens.findIndex(t => t.tag === "BODY") + 1)) {
        if (tag === "A") {
            if (isOpen) {
                const action = attrs.ACTION || "";
                if (link || !/^bypass (?:_bbsadventure(?: (?:orders|friends(?: (?:add|call|page) \d+)?|join|leave|road|journal|news|quiet|ru|en|deliver \d+-[a-f0-9-]+))?|-h _bbsgmshop;mark|_bbsrbparty list 0 1)$/.test(action)) return null;
                link = { action, label: "" };
            } else {
                if (!link?.label) return null;
                buttons.push(link);
                link = null;
            }
        } else if (tag === "TEXTCODE") {
            const part = segments.map(s => s.text).join("").trim();
            if (link) link.label += part;
            else if (part !== "·" || !buttons.length) text += (text && !text.endsWith("\n") ? " " : "") + part;
        } else if (tag === "BR1") {
            text += "\n";
        } else if (tag === "BR" || tag === "TR" || tag === "BODY") {
            if (link) return null;
            text = text.trim();
            if (text || buttons.length) rows.push({ view: !text ? "primary" : buttons.length ? "notice" : "stats", title: text, buttons });
            text = "";
            buttons = [];
        } else if (!["TABLE", "TD", "FONT", "HTML"].includes(tag)) return null;
    }
    if (link || buttons.length || text.trim() || rows.length < 2) return null;
    // Keep navigation reachable even after a long log or a full page of companions.
    const footer = rows[rows.length - 1];
    if (footer.view === "primary") footer.view = "pager";
    return rows;
}

export function createTouchService(parent: HTMLElement, tokens: HtmlToken_T[], dispatch: (action: string) => void,
    classic: () => Promise<void>, close: () => void,
    bindBoardButton?: (button: HTMLElement, label: string, action: string) => void): HTMLElement | null {
    const body = tokens.find(token => token.tag === "BODY" && token.isOpen)?.attrs;
    if (!body) return null;
    const board = parent?.dataset?.window === "community";
    if (!board && parent?.dataset?.window !== "npc") return null;
    const touch = hasTouchLayout();
    const shop = body.SERVICE === (board ? "merchant" : "npc-merchant");
    const adventure = !board && body.SERVICE === "adventure";
    const raid = !body.SERVICE && (board
        ? tokens.some(t => t.attrs.ACTION?.startsWith("bypass _bbsraid list "))
        : tokens.some(t => t.tag === "TITLE") && tokens.some(t => t.segments?.some(s => s.text === "Raid Party")));
    if (!touch && !shop && !raid && !adventure) return null;
    if (tokens.some(t => t.attrs.MSG || ["EDIT", "MULTIEDIT", "COMBOBOX"].includes(t.tag))) return null;
    const ru = adventure ? body.MODE === "ru" : (!board && !shop && !raid) || useRussian();
    const gate = board && !body.SERVICE && !raid && tokens.some(t => t.attrs.ACTION === "bypass _bbstop;gatekeeper/main.html");
    let rows: ServiceRow[] = null;
    if (shop) rows = shopRows(tokens, board ? boardRows(tokens, ru) : npcRows(body, tokens, ru), board, ru);
    else if (raid) rows = raidRows(tokens, board, ru);
    else if (adventure) rows = adventureRows(body, tokens);
    else if (board && body.SERVICE === "buffer") rows = boardRows(tokens, true);
    else if (gate) rows = destinationRows(tokens, ru);
    else if (!board && body.SERVICE) rows = npcRows(body, tokens, ru);
    if (!rows) return null;

    const page = document.createElement("section"), header = document.createElement("header"), list = document.createElement("div");
    page.className = touch ? "touch-board" : "touch-board board-window";
    if (shop || raid || adventure) page.dataset.service = shop ? "shop" : raid ? "raid" : "adventure";
    list.className = "touch-board-list";
    const button = (parent: HTMLElement, label: string, press: () => void) => {
        const control = document.createElement("button");
        control.type = "button";
        control.textContent = label;
        control.addEventListener("click", press);
        return parent.appendChild(control);
    };
    let pendingUntil = 0;
    let pager: HTMLElement;
    const departments = new Map<string, HTMLElement>();
    for (const { view, title, hint, text, buttons } of rows) {
        const row = document.createElement("div");
        row.className = "board-" + view;
        if (title) row.appendChild(document.createElement("strong")).textContent = title;
        if (hint) row.appendChild(document.createElement("span")).textContent = hint;
        if (text && view !== "boss") row.append(text);
        for (const { label, action, pressed } of buttons || []) {
            const control = button(row, label, () => {
                // Checkboxes are toggles, not setters. Wait for a new page before accepting another tap.
                if (!board) {
                    if (performance.now() < pendingUntil) return;
                    pendingUntil = performance.now() + 2000;
                }
                dispatch(action);
                if (!board && !raid && !adventure && action.startsWith("bypass _bbs")) close();
            });
            if (gate) bindBoardButton?.(control, label, action);
            if (view === "boss" && !row.dataset.status) {
                row.dataset.status = hint === "Alive" || hint === "Жив" ? "alive" : "absent";
                const badge = control.appendChild(document.createElement("small"));
                badge.textContent = text || (board ? ru ? "На карте" : "Show on map" : ru ? "Группа" : "Party");
                if (text) badge.className = "board-reward";
            }
            if (pressed !== undefined) control.setAttribute("aria-pressed", String(pressed));
        }
        if (view === "department") departments.set(title, row);
        if (view === "pager") pager = row;
        else (view === "heading" ? header : list).appendChild(row);
    }
    if (!header.childElementCount || !raid && !list.querySelector("button") && !pager?.querySelector("button")) return null;

    page.appendChild(header);
    if (board) {
        const links = document.createElement("nav");
        links.className = "board-links";
        for (const [action, label] of [
            ["bypass _bbstop;merchant/main.html", "GM Shop"],
            ["bypass _bbstop;buffer/main.html", ru ? "Бафы" : "Buffs"],
            ["bypass _bbstop;gatekeeper/main.html", ru ? "Телепорт" : "Teleport"],
            ["bypass _bbsraid", ru ? "Боссы на карте" : "Raid map"]
        ]) {
            if (!tokens.some(t => t.isOpen && t.tag === "BUTTON" && t.attrs.ACTION === action)) continue;
            const link = button(links, label, () => dispatch(action));
            if (action === (raid ? "bypass _bbsraid" : "bypass _bbstop;" + (gate ? "gatekeeper" : body.SERVICE) + "/main.html"))
                link.setAttribute("aria-current", "page");
        }
        if (links.childElementCount) {
            if (touch) {
                const toggle = button(header, ru ? "Город" : "Town", () => {
                    toggle.setAttribute("aria-expanded", String(toggle.getAttribute("aria-expanded") !== "true"));
                });
                toggle.className = "board-town";
                toggle.setAttribute("aria-expanded", "false");
            }
            page.appendChild(links);
        }
    }
    if (departments.size) {
        const tabs = page.appendChild(document.createElement("nav"));
        tabs.className = "board-categories";
        const choices = [ru ? "Все" : "All", ...departments.keys()].map((name, i) => {
            const tab = button(tabs, name, () => {
                choices.forEach(other => other.setAttribute("aria-pressed", String(other === tab)));
                departments.forEach((section, key) => { section.hidden = i > 0 && name !== key; });
                list.scrollTop = 0;
            });
            tab.setAttribute("aria-pressed", String(!i));
            return tab;
        });
    }
    let classicLabel = ru ? (shop || raid || adventure ? "Классика" : "Как на ПК") : "Classic";
    if (board) classicLabel = ru ? "Вся доска" : "Full board";
    if (body.SERVICE === "hunt") classicLabel = "Все настройки";
    const original = button(header, classicLabel, async () => {
        original.disabled = true;
        original.textContent = ru ? "Загрузка…" : "Loading…";
        try {
            await classic();
        } catch (error) {
            console.warn("Could not load the classic dialog.", error);
            original.textContent = ru ? "Повторить" : "Retry";
            original.disabled = false;
        }
    });
    if (touch) button(header, ru ? "Закрыть" : "Close", close);
    page.appendChild(list);
    if (pager && pager.querySelector("button")) page.appendChild(pager);
    return parent.appendChild(page);
}
