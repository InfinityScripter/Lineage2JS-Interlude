import { Say2_T } from "../network/game-packets";
import { useRussian } from "../preferences";
import type { HuntPotions, PotionMode } from "../network/hunt-potions";
import type NDomLayer from "./ndom";
import NCFrameCtrl from "./nc-frame-ctrl";
import type { WindowAction_T } from "../game/window-key-bindings";

export type BotsWindow_T = Extract<WindowAction_T, "atlas" | "stores" | "map"> | "shop" | "buffer" | "adventure";
type Row_T = { label: string, note: string, text?: string, type?: Say2_T, window?: BotsWindow_T };

const { ALL, SHOUT, PARTY } = Say2_T;
const WIDTH = 440;
const HEIGHT = 470;
const CALL_TIME = 170000; // a called bot leaves after 150 seconds without an invitation
const MAX_CALLED = 8;
const MAX_ROLE = 6;
const ROLES: [string, string, string][] = [ // the words the server reads, checked in FakePlayerChatParsing
    ["Танк", "tank", "Держит мобов на себе"],
    ["Хил", "healer", "Лечит и воскрешает"],
    ["Баффер", "buffer", "Держит на группе баффы"],
    ["Воин", "warrior", "Бьёт вблизи"],
    ["Лучник", "archer", "Бьёт издалека"],
    ["Кинжал", "dagger", "Бьёт в спину"],
    ["Маг", "mage", "Бьёт магией"],
    ["Певец", "sws", "Песни, с 40 уровня"],
    ["Танцор", "bd", "Танцы, с 40 уровня"]
];
const TABS: [string, (string | Row_T)[]][] = [
    ["Позвать", []],
    ["Приказы", [
        "Нажми, и приказ уйдёт в чат группы. Слушаются боты, которых позвал ты.",
        { label: "Бей мою цель", note: "Все бьют того, кого выбрал ты", text: "бей мою цель", type: PARTY },
        { label: "Охотьтесь сами", note: "Сами выбирают мобов рядом", text: "свободная охота", type: PARTY },
        { label: "Не бейте", note: "Прекращают бой", text: "не бей", type: PARTY },
        { label: "За мной", note: "Идут за тобой", text: "за мной", type: PARTY },
        { label: "Стойте", note: "Ждут на месте", text: "стой", type: PARTY },
        { label: "Лагерь тут", note: "Качают на этом месте", text: "лагерь тут", type: PARTY },
        { label: "Снимаемся", note: "Сворачивают лагерь", text: "снимаемся", type: PARTY },
        { label: "Баффы всем", note: "Обновляют баффы группе", text: "ребаф", type: PARTY },
        { label: "Лечи меня", note: "Если есть хил", text: "хил", type: PARTY },
        { label: "Воскреси", note: "Если есть кому", text: "рес", type: PARTY },
        { label: "Дай маны", note: "Умеют Elven и Shillien Elder", text: "реч", type: PARTY },
        { label: "Сядьте", note: "Отдыхают", text: "сядьте", type: PARTY },
        { label: "Встаньте", note: "Снова в строю", text: "встань", type: PARTY },
        { label: "Верните лут", note: "Отдают подобранное обменом", text: "party return loot", type: PARTY },
        { label: "Всем спасибо", note: "Боты прощаются и уходят", text: "всем спасибо", type: PARTY },
        "Мобов к лагерю приводит один бот: #Имя пуль. Рейд: выбери босса и напиши #engage, танк начнёт первым. Ещё девять бойцов: #raid party."
    ]],
    ["Автоохота", [
        { label: "Подобрать умения", note: "Посмотри набор для своей профессии и оружия. Замена только после подтверждения.", text: ".play preset" },
        { label: "Настройки охоты", note: "Текущий набор, цели, дистанция и лечение", text: ".play" },
        { label: "Выбрать вручную", note: "Правка выключит автоподбор. Чтобы включить его снова, нажми «Подобрать умения» и подтверди замену.", text: ".playskills" },
        { label: "Бафы", note: "Магу для каста и урона выбери Mage. У городского бафера доступны песни и танцы.", window: "buffer" },
        "У новых героев автоподбор включён. Воин бьёт и оружием, маг с атакующим заклинанием бережёт дистанцию.",
        "Для охоты выйди из города. Respectful Hunting пропускает занятых мобов. Запуск и остановка доступны в меню и по Alt+Q."
    ]],
    ["Разговор", [
        "Эти слова услышат боты рядом с тобой. Пиши и своими словами, по-русски.",
        { label: "Бафни", note: "Баффер рядом подойдёт и поможет", text: "бафни" },
        { label: "Хильни", note: "Полечит, если умеет", text: "хильни" },
        { label: "Ресни", note: "Если тебя убили, не спеши в город", text: "ресни" },
        { label: "Помогите", note: "Отобьют от мобов", text: "спасите, меня бьют" },
        { label: "Где телепорт?", note: "Ответит. Потом жми «Покажи»", text: "где гк?" },
        { label: "Покажи", note: "Проводит до места", text: "покажи" },
        { label: "Где качаться?", note: "Крик на всех: подскажут место по уровню", text: "где качаться на {level}", type: SHOUT },
        { label: "Кланы ботов", note: "Список, где есть место. Вступить с 20 уровня: .clanjoin Название", text: ".clanjoin" },
        "Одному боту: \"Имя го в пати. Торговый чат с 20 уровня: +куплю Bastard Sword или +продам Bastard Sword.",
        "Осторожно, есть обманщики. Второе окно обмена проверяй заново, считай нули и не отдавай вещь «на заточку». «Трейд сломан, кинь адену на землю» всегда обман."
    ]],
    ["Город", [
        { label: "GM Shop", note: "Расходники и снаряжение по рангу. «Найти магазин» отметит торговца на радаре.", window: "shop" },
        { label: "Бафы", note: "Бесплатно на час. Basic работает вне боя, Town добавляет песни и танцы у бафера.", window: "buffer" },
        "Для мага выбери Mage. Fighter усиливает удары, Archer повышает точность, Tank даёт защиту. Новые эффекты могут заменить похожие.",
        { label: "Группа РБ", note: "Выбери босса, собери группу в городе и отправляйся в рейд. Команда .raid", text: ".raid" },
        { label: "Лавки рядом", note: "Поиск по вывескам всех торговцев вокруг, Alt+S", window: "stores" },
        { label: "Атлас монстров", note: "Кто где живёт и что роняет, Alt+L", window: "atlas" },
        { label: "Карта", note: "Мир, города и группа, Alt+M", window: "map" },
        { label: "Сменить пароль", note: "Команда .changepassword", text: ".changepassword" },
        { label: "Лавка без тебя", note: "Открой свою лавку и нажми: герой торгует, пока ты не в игре", text: ".offline" },
        "Профессии: Class Master в городе рядом с баффером. На 20 уровне бесплатно, на 40 за 1 000 000, на 76 за 3 000 000 адены. Сабкласс без квестов.",
        "Деньги: 1 000 000 адены новому герою. Ещё 500 тыс. на 20 уровне, 2,5 млн на 40, 5 млн на 52, 8 млн на 61 и 15 млн на 76, один раз на аккаунт.",
        "Рейд-босс платит адену каждому игроку группы, если он не ниже босса больше чем на 10 уровней. Платят пять боссов в день, первый втройне: за босса 40 уровня это около 1,9 млн.",
        "Торговец и кузнец Мамона стоят в Гиране рядом с GM Shop. Им нужна древняя адена: её роняют монстры катакомб камнями печатей, ещё её продаёт GM Shop.",
        "Баффер в каждом городе бесплатный, баффы держатся час. Добыча сама падает в сумку, умения учатся сами.",
        "Бот понравился? Добавь его в друзья: он останется с тобой и будет приходить, когда ты в игре.",
        "Цифры боя, красные края при низком здоровье и другие мелочи отключаются в настройках: Alt+X, Options, Game."
    ]]
];

function createElement(parent: HTMLElement, className: string, text = "", tag = "div") {
    const element = document.createElement(tag);

    element.className = className;
    element.textContent = text;
    parent.appendChild(element);

    return element;
}

export class NCBotsWnd { // Our own window: living bots can be called and led, and other things nobody finds without being told.
    public readonly element: HTMLDivElement;
    public onSay: (text: string, type: Say2_T) => void = null;
    public onInvite: (name: string) => void = null;
    public onWindow: (window: BotsWindow_T) => void = null;
    public getLevel: () => number = null;
    public getHunt: () => string = null;
    public isHunting: () => boolean = null;
    public onHuntToggle: () => void = null;
    public onHuntReset: () => void = null;
    protected readonly tabs: HTMLElement[];
    protected readonly list: HTMLElement;
    protected readonly counts = new Map<string, number>([["tank", 1], ["healer", 1], ["buffer", 1], ["archer", 2]]);
    protected readonly called = new Set<string>(); // who has come and waits for the invitation
    protected callTime = -Infinity;
    protected tab = 0;
    protected hunt: HTMLElement = null;
    protected huntAction: HTMLElement = null;
    private potionStock: HTMLElement;
    private potionHint: HTMLElement;
    private readonly potionButtons = new Map<PotionMode, HTMLButtonElement>();

    public constructor(protected readonly layer: NDomLayer, private readonly potions: HuntPotions) {
        this.element = layer.createWindow(0, 0, WIDTH, HEIGHT);
        this.element.hidden = true;
        NCFrameCtrl.createDOM(layer, this.element, WIDTH, "Боты, охота и город", false, () => this.setVisible(false));

        const body = createElement(this.element, "atlas stores");
        const tabs = createElement(body, "atlas-filters");

        body.addEventListener("mousedown", event => event.preventDefault()); // the keys stay with the game
        this.tabs = TABS.map(([label], index) => this.createButton(tabs, label, () => {
            this.tab = index;
            this.refresh();
        }));
        this.list = createElement(body, "atlas-list bots");
    }

    public isVisible() { return !this.element.hidden; }
    public placeOnScreen(width: number, height: number) { this.layer.place(this.element, Math.trunc((width - WIDTH) / 2), Math.trunc((height - HEIGHT) / 2)); }

    public setVisible(isVisible: boolean) {
        this.element.hidden = !isVisible;
        if (isVisible) this.refresh();
    }

    public showHunt() {
        this.tab = TABS.findIndex(([title]) => title === "Автоохота");
        this.setVisible(true);
        this.list.scrollTop = 0;
        this.layer.activate(this.element);
    }

    public onWhisper(name: string, text: string) { // a called bot comes and whispers that it waits for the invitation
        if (!this.isCalling() || this.called.has(name) || !/\binv|инв|pati kin|пати кинь/i.test(text)) return;

        this.called.add(name);
        if (this.isVisible() && this.tab === 0) this.refresh();
    }

    public onPartyMember(name: string) { if (this.called.delete(name) && this.isVisible() && this.tab === 0) this.refresh(); }

    public resetCall() {
        this.called.clear();
        this.callTime = -Infinity;
    }

    public render() {
        if (this.called.size && !this.isCalling()) { // nobody waits any more
            this.resetCall();
            if (this.isVisible() && this.tab === 0) this.refresh();
        }
        if (this.isVisible() && this.hunt) this.updateHunt();
    }

    protected isCalling() { return performance.now() - this.callTime < CALL_TIME; }

    protected updateHunt() {
        const text = this.getHunt();
        const label = this.isHunting() ? "Остановить охоту" : "Начать охоту";

        if (this.huntAction.textContent !== label) this.huntAction.textContent = label;
        if (this.hunt.textContent !== text) this.hunt.textContent = text;
    }

    private showPotions() {
        const panel = createElement(this.list, "bots-potions");
        const heading = createElement(panel, "bots-potions-title", "Автозелья · ниже 70%");
        this.potionStock = createElement(heading, "bots-potions-stock");
        const controls = createElement(panel, "atlas-filters");
        controls.setAttribute("role", "group");
        controls.setAttribute("aria-label", "Автозелья");
        for (const [mode, label] of [["off", "Выкл."], ["mana", "Только MP"], ["all", "HP, MP и CP"]] as const) {
            const button = this.createButton(controls, label, () => this.potions.choose(mode));
            this.potionButtons.set(mode, button as HTMLButtonElement);
        }
        this.potionHint = createElement(panel, "bots-note");
        this.potionHint.setAttribute("role", "status");
        this.updatePotions();
    }

    public updatePotions() {
        if (!this.potionStock || !this.isVisible()) return;
        const { count, mode, pending, warning } = this.potions;
        this.potionStock.textContent = count ? `Зелья MP × ${count}` : "Нет зелий MP";
        this.potionStock.classList.toggle("empty", !count);
        for (const [key, button] of this.potionButtons) {
            const selected = key === mode && !pending;
            button.classList.toggle("active", selected);
            button.setAttribute("aria-pressed", String(selected));
            button.disabled = !!pending && !(key === "off" && pending === "mana");
        }
        this.potionHint.textContent = warning || (pending ? "Ждём ответа сервера…"
            : mode === "all" ? "Все три вида зелий расходуются даже вне охоты."
            : mode === "mana" ? count ? "Зелья MP расходуются только на автоохоте." : "Купи Mana Potion в GM Shop."
            : "Только MP — на охоте. Все три вида — и вне охоты.");
    }

    protected createButton(parent: HTMLElement, label: string, onClick: () => void) {
        const button = createElement(parent, "atlas-button", label, "button");

        button.addEventListener("click", () => {
            this.layer.getManager().playButtonSound(true);
            onClick();
        });

        return button;
    }

    protected refresh() {
        const { list } = this, top = list.scrollTop, isSameTab = this.tabs[this.tab].classList.contains("active");

        this.tabs.forEach((button, index) => button.classList.toggle("active", index === this.tab));
        this.hunt = null;
        this.potionStock = this.potionHint = null;
        this.potionButtons.clear();
        list.replaceChildren();
        if (this.tab === 0 || TABS[this.tab][0] === "Город") {
            const ru = useRussian();
            this.showRow({ window: "adventure", label: ru ? "Приключения" : "Adventures",
                note: ru ? "Защита города, заказы, напарники и дневник" : "Town defense, orders, companions and log" });
        }
        if (TABS[this.tab][0] === "Автоохота") {
            const line = createElement(list, "bots-row");
            this.huntAction = this.createButton(line, "", () => this.onHuntToggle());
            this.hunt = createElement(line, "bots-hunt");
            this.updateHunt();
            this.showPotions();
        }
        if (this.tab === 0) this.showCall();
        else for (const row of TABS[this.tab][1]) this.showRow(row);
        if (this.hunt) {
            this.createButton(list, "Считать заново", () => {
                this.onHuntReset();
                this.updateHunt();
            });
        }
        list.scrollTop = isSameTab ? top : 0;
    }

    protected showRow(row: string | Row_T) {
        if (typeof row === "string") {
            createElement(this.list, "bots-text", row);
            return;
        }

        const line = createElement(this.list, "bots-row");

        this.createButton(line, row.label, () => {
            if (row.window || row.text === ".raid" || row.text?.startsWith(".play")) this.setVisible(false);
            if (row.window) this.onWindow(row.window);
            else this.onSay(row.text.replace("{level}", String(this.getLevel())), row.type ?? ALL);
        });
        createElement(line, "bots-note", row.note);
    }

    protected showCall() {
        const { list, counts } = this;
        const total = [...counts.values()].reduce((sum, count) => sum + count, 0);

        createElement(list, "bots-text", "Собери себе группу из ботов. Они твоего уровня и не берут долю опыта, добычи и адены.");
        const roles = createElement(list, "bots-roles");

        for (const [label, word, note] of ROLES) {
            const count = counts.get(word) || 0;
            const role = createElement(roles, "bots-role");

            role.classList.toggle("active", count > 0);
            const add = this.createButton(role, count ? `${label} × ${count}` : label, () => {
                if (total >= MAX_CALLED || count >= MAX_ROLE) return;

                counts.set(word, count + 1);
                this.refresh();
            });

            add.title = note;
            if (count) this.createButton(role, "−", () => {
                if (count === 1) counts.delete(word);
                else counts.set(word, count - 1);
                this.refresh();
            });
        }

        const call = this.createButton(list, total ? `Позвать: ${total}` : "Выбери, кого позвать", () => {
            if (!total) return;

            this.callTime = performance.now();
            this.called.clear();
            this.onSay(`lfm ${[...counts].map(([word, count]) => `${count} ${word}`).join(", ")}`, SHOUT);
            this.refresh();
        });

        call.classList.add("bots-call");
        if (this.called.size) {
            createElement(list, "atlas-caption", "Пришли и ждут приглашения");
            for (const name of this.called) {
                const line = createElement(list, "bots-row");

                this.createButton(line, "Пригласить", () => this.onInvite(name));
                createElement(line, "bots-note", name);
            }
        } else if (this.isCalling()) createElement(list, "bots-text", "Крикнул. Боты подходят по одному и шепчут тебе, а здесь появятся кнопки «Пригласить».");
        createElement(list, "bots-text", "1. Нажми на роль, чтобы добавить бойца. 2. Нажми «Позвать»: герой крикнет в общий чат. 3. Пригласи каждого, кто подошёл. Без приглашения бот уйдёт через две с половиной минуты.");
        createElement(list, "bots-text", "То же самое словами: !lfm 1 tank, 1 healer или !нужен танк и хил. Приглашение: /invite Имя. Дальше смотри вкладку «Приказы».");
        createElement(list, "bots-text", "Убили? Крикни !need healer: лекарь придёт и воскресит сам.");
    }
}

export default NCBotsWnd;
