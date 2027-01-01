import type { HtmlToken_T } from "./nc-html-viewer";

export type ServiceButton = { label: string, action: string, pressed?: boolean };
export type ServiceRow = { view: string, title?: string, hint?: string, text?: string, buttons?: ServiceButton[] };

// Only translate controls offered by this response. Unknown layouts stay in the regular NPC window.
export function huntRows(body: HtmlToken_T["attrs"], tokens: HtmlToken_T[]): ServiceRow[] | null {
    if (!body.STATUS) return null;
    const actions = new Map<string, HtmlToken_T["attrs"]>();
    for (const { tag, isOpen, attrs } of tokens) {
        if (isOpen && (tag === "BUTTON" || tag === "A") && attrs.ACTION?.startsWith("bypass voice ."))
            actions.set(attrs.ACTION.slice("bypass voice .".length), attrs);
    }
    const button = (key: string, label: string): ServiceButton => ({ label, action: actions.get(key).ACTION });
    if (body.SERVICE === "preset") {
        if (!body.SUGGESTION || !actions.has("play apply") || !actions.has("play")) return null;
        return [
            { view: "heading", title: "Умения для охоты", hint: body.STATUS },
            { view: "stats", title: body.SUGGESTION },
            { view: "notice", title: "Изменятся боевые умения, бафы охоты и автоатака. Предметы, цели и места на панели сохранятся." },
            { view: "notice", title: "Набор обновится при смене уровня или оружия. Ручная правка отключит подбор." },
            { view: "primary", buttons: [button("play apply", "Применить подбор"), button("play", "Отмена")] },
        ];
    }

    const running = actions.has("play stop");
    if (body.SERVICE !== "hunt" || running === actions.has("play start")) return null;
    const main = [running ? button("play stop", "Остановить охоту") : button("play start", "Начать охоту")];
    const rows: ServiceRow[] = [{ view: "heading", title: "Автоохота", hint: body.STATUS }, { view: "primary", buttons: main }];
    if (body.MODE === "auto" && actions.has("play manual") && body.SUGGESTION) {
        main.push(button("play manual", "Оставить вручную"));
        rows.push({ view: "stats", title: "Автоподбор включён", hint: body.SUGGESTION });
        rows.push({ view: "notice", title: "Если изменить умение или автоатаку, подбор отключится." });
    } else if (body.MODE === "manual" && actions.has("play preset")) {
        main.push(button("play preset", "Подобрать умения"));
        rows.push({ view: "stats", title: "Ручной выбор", hint: "При смене уровня или оружия набор останется прежним." });
    } else if (body.MODE !== "off") return null;

    const settings: ServiceButton[] = [];
    for (const [command, label] of [["playskills", "Умения вручную"], ["playitems", "Предметы"], ["playpotion", "Зелье HP"]])
        if (actions.has(command)) settings.push(button(command, label));
    if (settings.length) rows.push({ view: "actions", buttons: settings });

    const options = (keys: string[][], on: string, off: string) => {
        const buttons: ServiceButton[] = [];
        for (const [key, label] of keys) {
            const control = actions.get("play " + key);
            if (control && (control.FORE === on || control.FORE === off))
                buttons.push({ label, action: control.ACTION, pressed: control.FORE === on });
        }
        if (buttons.length) rows.push({ view: "actions", buttons });
    };
    options([["attack", "Автоатака"], ["loot", "Сбор добычи"], ["respect", "Не бить чужих"], ["range", "Дальний поиск"]],
        "L2UI.CheckBox_checked", "L2UI.CheckBox");
    options([["mode0", "Любая цель"], ["mode1", "Монстры"], ["mode2", "Персонажи"], ["mode3", "NPC"]],
        "L2UI_CH3.radiobutton2", "L2UI_CH3.radiobutton1");
    return rows;
}
