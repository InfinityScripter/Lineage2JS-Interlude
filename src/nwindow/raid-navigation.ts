import type { ServiceButton, ServiceRow } from "./hunt-panel";
import type { HtmlToken_T } from "./nc-html-viewer";

type Line = { text: string[], controls: HtmlToken_T["attrs"][] };

// RaidBossBoard and RaidPartyModule send ordinary HTML without service attributes.
// Only fold the current response into rows. Nested tables never share a row.
function lines(tokens: HtmlToken_T[]): Line[] {
    const result: Line[] = [];
    let line: Line = { text: [], controls: [] };
    for (const { tag, isOpen, attrs, segments } of tokens) {
        if (tag === "TR" || tag === "BR" || tag === "BR1" || tag === "BODY") {
            if (line.text.length || line.controls.length) result.push(line);
            line = { text: [], controls: [] };
        } else if (tag === "TEXTCODE") {
            const text = segments.map(s => s.text).join("").trim();
            if (text) line.text.push(text);
        } else if (isOpen && (tag === "A" || tag === "BUTTON")) line.controls.push(attrs);
    }
    return result;
}

const orders = [
    ["Tank pulls", "Танк начинает"], ["All attack", "Атаковать всем"], ["Kill my target", "Моя цель"],
    ["Only the boss", "Только босс"], ["Hold fire", "Прекратить огонь"], ["Stop", "Стоп"],
    ["Follow me", "За мной"], ["Stay here", "Стоять здесь"], ["Buff all", "Бафы всем"],
    ["Resurrect", "Воскресить"], ["Sit", "Сесть"], ["Stand up", "Встать"],
    ["Call 9 more", "Позвать ещё 9"], ["Dismiss the 9", "Отпустить девятку"]
];
const messages = new Map([
    ["Raid bonuses disabled.", "Рейдовые бонусы отключены."],
    ["Daily raid bonuses unavailable.", "Не удалось узнать остаток рейдовых бонусов."],
    ["Only the party leader can call bots.", "Только лидер группы может позвать ботов."],
    ["The party is full.", "В группе нет мест."],
    ["Your bots are on the way, wait a little.", "Боты уже в пути. Подожди немного."],
    ["Nobody is free now, try again later.", "Сейчас нет свободных ботов. Попробуй позже."],
    ["Gather a party first.", "Сначала собери группу."],
    ["The boss is not there now.", "Сейчас босса нет на месте."],
    ["You are too strong for this boss: it would curse you.", "Уровень слишком высок. Босс наложит проклятие."],
    ["There is no safe place near this boss, walk there.", "Рядом нет безопасной точки. Придётся идти пешком."],
    ["Wait for your bots, buff, then let the tank pull.", "Дождись ботов, наложи бафы и дай танку начать бой."],
    ["Do this in a town.", "Для этого нужно быть в городе."],
    ["You cannot do this now.", "Сейчас это действие недоступно."],
    ["You have no party yet.", "Ты пока без группы."],
    ["The allied party is dismissed.", "Союзная группа распущена."],
    ["Come closer to the boss or click a target.", "Подойди к боссу или выбери цель."],
    ["That raid boss has no known spawn.", "Место появления босса неизвестно."],
    ["You cannot respawn raid bosses.", "Возрождение боссов недоступно."]
]);

function message(text: string, ru: boolean) {
    if (!ru) return text;
    const order = orders.find(([name]) => text === "Order: " + name + ".");
    if (order) return "Приказ — " + order[1];
    return messages.get(text) || text
        .replace(/^(\d+) bots of level (\d+) joined you\.$/, "В группу вошли боты уровня $2 ($1).")
        .replace(/^(.+) is marked on your map\.$/, "$1 отмечен на карте.")
        .replace(/^(.+) has respawned\.$/, "$1 возродился.")
        .replace(/^(.+) is not dead, it cannot be respawned\.$/, "$1 ещё жив.");
}

function status(text: string, ru: boolean) {
    if (!ru) return text;
    return text.replace(/^Alive$/, "Жив").replace(/^Dead/, "Убит").replace(/^Not spawned$/, "Не появился")
        .replace(/^in /, "Через ").replace(/(\d+)d/g, "$1 д").replace(/(\d+)h/g, "$1 ч").replace(/(\d+)m/g, "$1 мин");
}

const legacyBonus = "Five bosses a day pay adena, the first one triple.";

function dailyBonus(left: number, ru: boolean) {
    if (!left) return ru ? "Осталось 0/5 выплат. Следующие — завтра." : "0/5 bonuses left. More tomorrow.";
    const title = (ru ? "Осталось выплат адены за сегодня: " : "Adena bonuses left today: ") + left + "/5";
    return left === 5 ? title + (ru ? " · первая ×3" : " · first ×3") : title;
}

// Mirrors RewardsModule.killed. A quote is valid only for this list response, never a promise at kill time.
function rewardBadge(level: number, player: number, left: number | undefined, ru: boolean) {
    if (!player || left === 0) return undefined;
    if (level - player > 10) return (ru ? "Бонус с ур. " : "Bonus at Lv. ") + (level - 10);
    return left ? "≈ " + (10 * level ** 3 * (left === 5 ? 3 : 1)).toLocaleString(ru ? "ru-RU" : "en-US") : undefined;
}

function partyDetail(data: Line[], ru: boolean): ServiceRow[] | null {
    const boss = /^(.+), level (\d+) (.+)$/.exec(data[1]?.text[0]);
    const actions = data.flatMap(line => line.controls);
    const [gather, go] = actions, back = actions.at(-1);
    const ids = /^bypass _bbsrbparty gather (\d+) (\d+)$/.exec(gather?.ACTION);
    if (!boss || !ids || gather.VALUE !== "1. Gather a party" || go?.VALUE !== "2. Go to the boss" ||
        go.ACTION !== "bypass _bbsrbparty go " + ids[1] + " " + ids[2] ||
        back.ACTION !== "bypass _bbsrbparty list 0 " + ids[2]) return null;

    const rows: ServiceRow[] = [
        { view: "heading", title: boss[1], hint: (ru ? "Ур. " : "Lv. ") + boss[2] + " · " + status(boss[3], ru),
            buttons: [{ label: ru ? "К списку" : "Boss list", action: back.ACTION }] },
        { view: "notice", title: data[0].text[0] === "Raid bosses with bots"
            ? (ru ? "Собери группу в городе. К боссу можно отправиться отдельно." : "Gather a party in town. Travel to the boss when ready.")
            : message(data[0].text[0], ru) },
        { view: "primary", buttons: [
            { label: ru ? "1. Собрать группу" : gather.VALUE, action: gather.ACTION },
            { label: ru ? "2. К боссу" : go.VALUE, action: go.ACTION }
        ] }
    ];
    const level = /^Your level: (\d+)$/.exec(data[2]?.text[0]);
    if (level && boss[3] === "Alive") {
        const warning = rewardBadge(+boss[2], +level[1], undefined, ru);
        rows.push({ view: "note", title: warning || (ru
            ? "Для бонуса будь рядом, когда твоя группа убьёт босса."
            : "Stay nearby when your party kills the boss to qualify for the bonus.") });
    }
    const groups = [
        { end: 6, title: ru ? "Бой" : "Combat" }, { end: 8, title: ru ? "Движение" : "Movement" },
        { end: 12, title: ru ? "Поддержка" : "Support" }, { end: 14, title: ru ? "Подкрепление" : "Reinforcements" }
    ];
    let last = -1;
    for (const { VALUE, ACTION } of actions.slice(2, -1)) {
        const index = orders.findIndex(([name]) => name === VALUE);
        if (index <= last || ACTION !== "bypass _bbsrbparty order " + ids[1] + " " + ids[2] + " " + index) return null;
        const { title } = groups.find(group => index < group.end);
        if (rows.at(-1).title !== title) rows.push({ view: "orders", title, buttons: [] });
        rows.at(-1).buttons.push({ label: ru ? orders[index][1] : VALUE, action: ACTION });
        last = index;
    }
    return rows;
}

export function raidRows(tokens: HtmlToken_T[], board: boolean, ru: boolean): ServiceRow[] | null {
    const data = lines(tokens);
    const rows: ServiceRow[] = [];
    const filters: ServiceButton[] = [];
    let playerLevel = 0, left: number | undefined;
    if (board) {
        const first = data.findIndex(row => row.controls.some(c => c.ACTION?.startsWith("bypass _bbsraid list ") && c.VALUE));
        if (first < 0) return null;
        const tabs = data[first];
        data.splice(0, first + 1);
        for (const { ACTION, VALUE } of tabs.controls) {
            const key = /^bypass _bbsraid list (all|alive|dead) 1$/.exec(ACTION)?.[1];
            if (!key || /^(All|Alive|Dead) \(\d+\)$/.exec(VALUE)?.[1].toLowerCase() !== key) return null;
            const label = ru ? VALUE.replace(/^All/, "Все").replace(/^Alive/, "Живы").replace(/^Dead/, "Убиты") : VALUE;
            filters.push({ label, action: ACTION });
        }
        rows.push({ view: "heading", title: ru ? "Боссы на карте" : "Raid map" }, { view: "filters", buttons: filters });
    } else {
        if (data.shift()?.text[0] !== "Raid Party" || !data[0]?.text[0]) return null;
        if (data.some(row => row.controls.some(c => c.ACTION?.startsWith("bypass _bbsrbparty gather ")))) return partyDetail(data, ru);
        const info = data.shift(), level = /^Choose a boss\. Your level: (\d+)$/.exec(data.shift()?.text[0]);
        if (!level) return null;
        rows.push({ view: "heading", title: ru ? "Группа РБ" : "Raid party", hint: (ru ? "Твой уровень — " : "Your level · ") + level[1] });
        if (info.text[0] !== "Raid bosses with bots") rows.push({ view: "notice", title: message(info.text[0], ru) });
        const note = data[0];
        if (note && !note.controls.length && note.text.length === 1) {
            const count = /^Daily raid bonuses left: ([0-5])\/5\.$/.exec(note.text[0]);
            if (count) {
                data.shift();
                left = +count[1];
                playerLevel = +level[1];
                rows.push({ view: "note", title: dailyBonus(left, ru) });
            } else if (note.text[0] === legacyBonus) playerLevel = +level[1];
        }
    }

    let current: string, filter: string;
    let pager: ServiceRow;
    for (const { controls, text } of data) {
        const [first, extra] = controls;
        const page = text.map(t => /^(?:Page )?(\d+) \/ (\d+)$/.exec(t)).find(Boolean);
        if (page) {
            if (pager || current && page[1] !== current) return null;
            pager = { view: "pager", title: page[1] + " / " + page[2], buttons: [] };
            for (const { ACTION, FORE } of controls) {
                const prev = board ? FORE === "l2ui_ch3.prev1" : text[0] === "Back" && !pager.buttons.length;
                const to = Number(page[1]) + (prev ? -1 : 1);
                const expected = board ? "bypass _bbsraid list " + filter : "bypass _bbsrbparty list 0";
                if (ACTION !== expected + " " + to) return null;
                pager.buttons.push({ label: prev ? ru ? "Назад" : "Previous" : ru ? "Далее" : "Next", action: ACTION });
            }
        } else if (first) {
            const match = board ? /^bypass _bbsraid locate (\d+) (all|alive|dead) (\d+)$/.exec(first.ACTION)
                : /^bypass _bbsrbparty boss (\d+) (\d+)$/.exec(first.ACTION);
            if (!match || text.length !== 3 || !/^\d+$/.test(text[0]) || controls.length > 2 || pager) return null;
            if (extra && (!board || extra.VALUE !== "Respawn" || extra.ACTION !== first.ACTION.replace(" locate ", " respawn "))) return null;
            if (current && (current !== match.at(-1) || board && filter !== match[2])) return null;
            current = match.at(-1);
            if (board) filter = match[2];
            const buttons = [{ label: text[1], action: first.ACTION }];
            if (extra) buttons.push({ label: ru ? "Возродить" : extra.VALUE, action: extra.ACTION });
            const badge = text[2] === "Alive" ? rewardBadge(+text[0], playerLevel, left, ru) : undefined;
            rows.push({ view: "boss", title: text[0], hint: status(text[2], ru), text: badge, buttons });
        } else if (!pager && text.length) {
            const title = text[0];
            if (title === "Lvl" || title === "Click a name to mark the boss on your map.") continue;
            if (title === legacyBonus)
                rows.push({ view: "note", title: ru ? "Адены за первых пять боссов в день. За первого — втрое больше." : title });
            else if (title === "No raid bosses match this filter.")
                rows.push({ view: "notice", title: ru ? "По этому фильтру боссов нет." : title });
            else rows.push({ view: "notice", title: message(title, ru) });
        }
    }
    if (!pager) return null;
    if (filter) for (const tab of filters) tab.pressed = tab.action === "bypass _bbsraid list " + filter + " 1";
    if (!board && !current) rows.push({ view: "notice", title: ru ? "Нет подходящих боссов." : "No bosses available." });
    rows.push(pager);
    return rows;
}
