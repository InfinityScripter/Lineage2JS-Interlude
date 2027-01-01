import type { ServiceButton, ServiceRow } from "./hunt-panel";
import type { HtmlToken_T } from "./nc-html-viewer";

// The board and the merchant sell the same lists through different commands.
// Use the list number only to group items. Keep the whole original command for dispatch.
const departments = [
    ["Расходники", "Supplies", ["5010001", "5010002", "5010003", "600012"]],
    ["Оружие", "Weapons", ["5010004", "5010005", "5010006", "600014"]],
    ["Броня", "Armor", ["5010007", "5010008", "5010009", "5010010", "600016"]],
    ["Бижутерия", "Jewelry", ["5010011", "600010"]],
    ["Услуги", "Services", ["600024", "600018", "orders", "sell", "prices", "buffs"]]
] as const;

export function shopRows(tokens: HtmlToken_T[], rows: ServiceRow[], board: boolean, ru: boolean): ServiceRow[] | null {
    if (!rows) return null;
    const items = new Map<string, ServiceButton>();
    const heading = rows.find(row => row.view === "heading");
    const notice = rows.find(row => row.view === "notice");
    if (!heading) return null;

    for (const { buttons } of rows) for (const button of buttons || []) {
        const { action } = button;
        const id = board ? /^bypass (?:_bbsgmshop;(\d+)|_bbsmultisell;(\d+),merchant\/main)$/.exec(action)
            : /^bypass -h npc_\d+_(?:Buy|multisell) (\d+)$/.exec(action);
        let key = id?.[1] || id?.[2];
        if (action === "bypass _bbsgmshop;mark" || action === "bypass _bbstop;merchant/main.html") key = "find";
        if (action === "bypass _bbsgmshop;exchange") key = "600018";
        if (action === "bypass _bbsadventure orders") key = "orders";
        if (action === "bypass _bbstop;buffer/main.html") {
            if (board) continue; // already in the board's service bar
            key = "buffs";
        }
        if (action === "bypass _bbssell;merchant/main" || /^bypass -h npc_\d+_Sell$/.test(action)) key = "sell";
        if (/^bypass -h npc_\d+_Chat 1$/.test(action)) key = "prices";
        if (!key || items.has(key)) return null;
        if (key.startsWith("600") && !button.label.includes("·")) button.label += ru ? " · обмен" : " · Exchange";
        items.set(key, button);
    }
    const result = [heading];
    if (notice) {
        if (items.has("find")) {
            notice.buttons = [items.get("find")];
            items.delete("find");
        }
        result.push(notice);
    } else if (items.has("find")) {
        result.push({ view: "actions", buttons: [items.get("find")] });
        items.delete("find");
    }
    const price = tokens.find(t => t.attrs.ACTION?.endsWith("_multisell 600018"))?.attrs.GROUP;
    for (const [title, english, ids] of departments) {
        const buttons: ServiceButton[] = [];
        for (const id of ids) {
            if (!items.has(id)) continue;
            buttons.push(items.get(id));
            items.delete(id);
        }
        if (!buttons.length) continue;
        const hint = ids.some(id => id === "600018") && price
            ? ru ? price : price.replace(/^Обмен · /, "Exchange · ").replace(" аден за ", " adena for ").replace(" древних аден", " ancient adena")
            : undefined;
        result.push({ view: "department", title: ru ? title : english, hint, buttons });
    }
    if (items.size) return null;
    if (board) result.push(...rows.filter(row => row.view === "note" || row.view === "stats"));
    return result;
}
