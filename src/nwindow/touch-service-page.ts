import "../../style/town-board.scss";
import { useRussian } from "../preferences";
import { huntRows, type ServiceButton, type ServiceRow } from "./hunt-panel";
import type { HtmlToken_T } from "./nc-html-viewer";

// Read text and commands from the same parsed rows as the classic client. Never mount server markup.
function boardRows(tokens: HtmlToken_T[]): ServiceRow[] | null {
    const rows: ServiceRow[] = [];
    let row: ServiceRow = null;
    for (const token of tokens) {
        const { tag, isOpen, attrs } = token;
        if (tag === "TR") {
            row = null;
            if (!isOpen || !attrs.VIEW) continue;
            if (!["heading", "stats", "notice", "note", "actions", "role"].includes(attrs.VIEW)) return null;
            row = { view: attrs.VIEW, title: attrs.TITLE, hint: attrs.HINT, text: "", buttons: [] };
            rows.push(row);
        } else if (row && tag === "BUTTON" && isOpen) {
            if (!attrs.ACTION || !attrs.VALUE) return null;
            row.buttons.push({ label: attrs.TITLE || attrs.VALUE, action: attrs.ACTION });
        } else if (row && tag === "TEXTCODE" && !row.title) {
            row.text += token.segments.map(segment => segment.text).join("");
        }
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

function npcRows(body: HtmlToken_T["attrs"], tokens: HtmlToken_T[]): ServiceRow[] | null {
    if (!["npc-merchant", "npc-buffer", "npc-clear"].includes(body.SERVICE)) return huntRows(body, tokens);
    if (!body.TITLE || !body.HINT) return null;
    const controls = tokens.filter(t => t.isOpen && (t.tag === "BUTTON" || t.tag === "A"));
    const confirmation = body.SERVICE === "npc-clear";
    if (confirmation) {
        const npc = /^bypass npc_(\d+)_menu$/.exec(controls[0]?.attrs.ACTION);
        if (!npc || controls.length !== 2 || controls[1].attrs.ACTION !== "bypass npc_" + npc[1] + "_cleanup") return null;
    }

    const rows: ServiceRow[] = [{ view: "heading", title: body.TITLE }];
    rows.push({ view: "notice", title: body.HINT });
    for (const { attrs } of controls) {
        if (!attrs.TITLE || !attrs.ACTION?.startsWith("bypass ")) return null;
        if (attrs.GROUP) rows.push({ view: "note", title: attrs.GROUP });
        if (!rows[rows.length - 1].buttons) rows.push({ view: confirmation ? "primary" : "actions", buttons: [] });
        rows[rows.length - 1].buttons.push({ label: attrs.TITLE, action: attrs.ACTION });
    }
    return rows;
}

export function createTouchService(parent: HTMLElement, tokens: HtmlToken_T[], dispatch: (action: string) => void,
    classic: () => Promise<void>, close: () => void,
    bindBoardButton?: (button: HTMLElement, label: string, action: string) => void): HTMLElement | null {
    const body = tokens.find(token => token.tag === "BODY" && token.isOpen)?.attrs;
    if (!body) return null;
    const board = parent.dataset.window === "community";
    const ru = !board || useRussian();
    const shop = body.SERVICE === "buffer" || body.SERVICE === "merchant";
    const gate = board && tokens.find(t => t.isOpen && t.tag === "BUTTON" && t.attrs.ACTION === "bypass _bbstop;gatekeeper/main.html");
    let rows: ServiceRow[] = null;
    if (board && shop) rows = boardRows(tokens);
    else if (gate && !body.SERVICE) rows = destinationRows(tokens, ru);
    else if (parent.dataset.window === "npc" && body.SERVICE) rows = npcRows(body, tokens);
    if (!rows) return null;

    const page = document.createElement("section"), header = document.createElement("header"), list = document.createElement("div");
    page.className = "touch-board";
    list.className = "touch-board-list";
    const button = (parent: HTMLElement, label: string, press: () => void) => {
        const control = document.createElement("button");
        control.type = "button";
        control.textContent = label;
        control.addEventListener("click", press);
        return parent.appendChild(control);
    };
    let pendingUntil = 0;
    for (const { view, title, hint, text, buttons } of rows) {
        const row = document.createElement("div");
        row.className = "board-" + view;
        if (title) row.appendChild(document.createElement("strong")).textContent = title;
        if (hint) row.appendChild(document.createElement("span")).textContent = hint;
        if (text) row.append(text);
        for (const { label, action, pressed } of buttons || []) {
            const control = button(row, label, () => {
                // Checkboxes are toggles, not setters. Wait for a new page before accepting another tap.
                if (!board) {
                    if (performance.now() < pendingUntil) return;
                    pendingUntil = performance.now() + 2000;
                }
                dispatch(action);
                if (!board && action.startsWith("bypass _bbs")) close();
            });
            if (gate && !body.SERVICE) bindBoardButton?.(control, label, action);
            if (pressed !== undefined) control.setAttribute("aria-pressed", String(pressed));
        }
        (view === "heading" ? header : list).appendChild(row);
    }
    if (!header.childElementCount || !list.querySelector("button")) return null;

    if (shop && gate) button(header, ru ? "Телепорт" : "Teleport", () => dispatch(gate.attrs.ACTION));
    const original = button(header, board ? (ru ? "Вся доска" : "Full board") : body.SERVICE === "hunt" ? "Все настройки" : "Как на ПК", async () => {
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
    button(header, ru ? "Закрыть" : "Close", close);
    page.append(header, list);
    return parent.appendChild(page);
}
