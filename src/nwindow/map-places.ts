import type { WorldGuide_T } from "../assets/decode-worker/decode-protocol";
import type { Location_T } from "../network/game-packets";

export type NamedPlace_T = Location_T & { name: string, hunt?: boolean };
export type PlaceKind_T = "field" | "dungeon" | "raid";
export type MapPlace_T = NamedPlace_T & {
    kind: PlaceKind_T, territory: string, level: number, maxLevel: number, keywords: string[]
};

export const HIDDEN_RAIDS = [29066, 29067]; // The guide lists three variants of Antharas.
export const MAX_PLACES = 12;
export const MAX_PLACE_NAME = 28;

function normalize(text: string) { return text.toLowerCase().replace(/ё/g, "е").replace(/['’]/g, ""); }

export function placeName(name: string, ru: boolean) { return ru && russian[name] || name; }

export function mapPlaces(guide: WorldGuide_T, npcNames: Record<number, string>, ru: boolean) {
    const territories = new Map(guide.zones.filter(zone => !zone.type).map(zone => [zone.territory, zone.name.trim()]));
    const places: MapPlace_T[] = [];
    const add = (point: Location_T & { territory: number }, title: string, kind: PlaceKind_T, level: number, maxLevel = 0) => {
        const name = title.trim(), area = territories.get(point.territory) || "";
        const local = placeName(name, true), region = placeName(area, true);
        const keywords = [name, local, area, region, ...(aliases[name] || [])].map(normalize);
        places.push({
            x: point.x, y: point.y, z: point.z, kind, level, maxLevel, keywords,
            name: ru ? local : name, territory: ru ? region : area
        });
    };
    for (const zone of guide.zones) {
        if (zone.type === 1 || zone.type === 2) add(zone, zone.name, zone.type === 1 ? "field" : "dungeon", zone.minLevel, zone.maxLevel);
    }
    for (const raid of guide.raids) {
        if (!HIDDEN_RAIDS.includes(raid.npcId)) add(raid, npcNames[raid.npcId] || "#" + raid.npcId, "raid", raid.level);
    }
    return places;
}

// Some instanced destinations have only a guide entry, with zero map coordinates.
export function hasLocation({ x, y, z }: Location_T) {
    return (x !== 0 || y !== 0) && Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z);
}

export function distanceTo(a: Location_T, b: Pick<Location_T, "x" | "y">) {
    return Math.round(Math.hypot(a.x - b.x, a.y - b.y));
}

export function findPlaces(places: MapPlace_T[], origin: Location_T, kind: PlaceKind_T | "all", query: string) {
    const terms = normalize(query).trim().replace(/(\d)\s*[-–—]\s*(?=\d)/g, "$1-").split(/\s+/);
    const words: string[] = [];
    const matches = terms.map(term => {
        const range = /^(\d+)(?:-(\d+)|(\+))?$/.exec(term);
        if (!range) {
            words.push(term);
            return (place: MapPlace_T) => place.keywords.some(keyword => keyword.includes(term));
        }
        const first = Number(range[1]), last = range[3] ? Infinity : Number(range[2] || first);
        return (place: MapPlace_T) => place.level > 0 && place.level >= first && place.level <= last;
    });
    const name = words.join(" ");
    return places.filter(place => (kind === "all" || kind === place.kind) && matches.every(match => match(place)))
        .map(place => ({ place, exact: !!name && place.keywords.includes(name), distance: hasLocation(place) ? distanceTo(origin, place) : Infinity }))
        .sort((a, b) => Number(b.exact) - Number(a.exact) || a.distance - b.distance || a.place.level - b.place.level);
}

export function readPlaces(value: string | null): NamedPlace_T[] {
    if (!value) return [];
    let list: NamedPlace_T[];
    try { list = JSON.parse(value); }
    catch { return []; }
    if (!Array.isArray(list)) return [];

    return list.filter(point => point && typeof point.name === "string" && point.name.trim() &&
        point.name.length <= MAX_PLACE_NAME && hasLocation(point) && Math.abs(point.x) <= 500000 &&
        Math.abs(point.y) <= 500000 && Math.abs(point.z) <= 100000).slice(0, MAX_PLACES)
        .map(({ name, x, y, z }) => ({ name, x, y, z }));
}

const aliases: Record<string, string[]> = {
    "Cruma Tower": ["крума"], "Cruma Marshlands": ["крума"],
    "Tower of Insolence": ["тои", "toi"], "The Giant's Cave": ["гц", "gc"], "Forge of the Gods": ["фог", "fog"],
    "Monastery of Silence": ["мос", "mos"], "Queen Ant": ["ак", "aq", "муравьиная матка"], "Core": ["коре"], "Baium": ["баюм", "баиум"]
};

// Key by name, not row number. Custom client tables may use different IDs.
const russian: Record<string, string> = {
    "Talking Island": "Говорящий Остров",
    "Dark Elven Lands": "Земли тёмных эльфов",
    "Elven Lands": "Земли эльфов",
    "Dwarven Lands": "Земли гномов",
    "Immortal Plateau": "Плато Бессмертия",
    "Hardin's Academy": "Академия Хардина",
    "Dion Territory": "Дион",
    "Giran Territory": "Гиран",
    "Gludio Territory": "Глудио",
    "Oren Territory": "Орен",
    "Aden Territory": "Аден",
    "Innadril Territory": "Иннадрил",
    "Schuttgart Territory": "Шутгарт",
    "Border": "Граница",
    "Goddard Territory": "Годдард",
    "Rune Territory": "Руна",
    "Execution Grounds": "Земли Казнённых",
    "Partisan's Hideaway": "Укрепление Партизан",
    "Cruma Marshlands": "Болота Крумы",
    "Cruma Tower": "Башня Крумы",
    "Mandragora Farm": "Ферма Мандрагор",
    "Tanor Canyon": "Каньон Танор",
    "Bee Hive": "Пчелиные Соты",
    "Dion Hills": "Холмы Диона",
    "Floran Agricultural Area": "Поля Флорана",
    "Plains of Dion": "Равнины Диона",
    "Dragon Valley": "Долина Драконов",
    "Antharas' Lair": "Логово Антараса",
    "Antharas' Nest": "Гнездо Антараса",
    "Death Pass": "Ущелье Смерти",
    "Devil's Isle": "Остров Дьявола",
    "Breka's Stronghold": "Укрепление Орков Брека",
    "Gorgon Flower Garden": "Сад Горгон",
    "Ruins of Despair": "Руины Отчаяния",
    "Ruins of Agony": "Руины Страданий",
    "Wasteland": "Пустошь",
    "The Ant Nest": "Муравейник",
    "Abandoned Camp": "Заброшенный Лагерь",
    "Orc Barracks": "Казармы Орков",
    "Forgotten Temple": "Забытый Храм",
    "Windy Hill": "Холм Ветров",
    "Red Rock Ridge": "Гряда Красных Скал",
    "Langk Lizardmen Dwellings": "Поселение Ящеров Лангк",
    "Maille Lizardmen Barracks": "Казармы Ящеров Мэль",
    "Elven Ruins": "Эльфийские Руины",
    "Talking Island, Western Territory": "Говорящий Остров, запад",
    "Talking Island, Eastern Territory": "Говорящий Остров, восток",
    "Fellmere Harvesting Grounds": "Поля Фельмер",
    "Windmill Hill": "Холм Ветряных Мельниц",
    "Ruins of Agony Bend": "Поворот к Руинам Страданий",
    "Evil Hunting Grounds": "Охотничьи Угодья Зла",
    "Entrance to the Ruins of Despair": "Вход в Руины Отчаяния",
    "Windawood Manor": "Поместье Виндавуд",
    "Ol Mahum Checkpoint": "Застава Оль Махумов",
    "Ant Incubator": "Инкубатор Муравьёв",
    "The Neutral Zone": "Нейтральная Зона",
    "Elven Forest": "Эльфийский Лес",
    "Shadow of the Mother Tree": "Тень Древа Жизни",
    "Elven Fortress": "Эльфийская Крепость",
    "The Dark Forest": "Тёмный Лес",
    "School of Dark Arts": "Школа Тёмной Магии",
    "Swampland": "Топи",
    "Sea of Spores": "Море Спор",
    "Plains of the Lizardmen": "Равнины Ящеров",
    "Skyshadow Meadow": "Луг Небесной Тени",
    "Shilen's Garden": "Сад Шилен",
    "Black Rock Hill": "Холм Чёрной Скалы",
    "Spider Nest": "Гнездо Пауков",
    "Timak Outpost": "Застава Орков Тимак",
    "Ivory Tower Crater": "Кратер Башни Слоновой Кости",
    "Forest of Evil": "Лес Зла",
    "Outlaw Forest": "Лес Разбойников",
    "Tower of Insolence": "Башня Дерзости",
    "Blazing Swamp": "Раскалённые Топи",
    "The Forbidden Gateway": "Запретные Врата",
    "The Giant's Cave": "Пещера Гигантов",
    "The Enchanted Valley": "Волшебная Долина",
    "The Cemetery": "Кладбище",
    "The Forest of Mirrors": "Зеркальный Лес",
    "Ancient Battleground": "Древнее Поле Битвы",
    "Forsaken Plains": "Забытые Равнины",
    "Silent Valley": "Безмолвная Долина",
    "Hunters Valley": "Долина Охотников",
    "Plains of Glory": "Равнины Славы",
    "Fields of Massacre": "Поля Брани",
    "War-Torn Plains": "Разорённые Войной Равнины",
    "Field of Silence": "Поле Безмолвия",
    "Field of Whispers": "Поле Шёпота",
    "Garden of Eva": "Сады Евы",
    "Alligator Island": "Остров Аллигаторов",
    "Alligator Beach": "Пляж Аллигаторов",
    "Cave of Trials": "Пещера Испытаний",
    "Valley of Heroes": "Долина Героев",
    "Immortal Plateau, Northern Region": "Плато Бессмертия, север",
    "Immortal Plateau, Southern Region": "Плато Бессмертия, юг",
    "Abandoned Coal Mines": "Заброшенный Угольный Рудник",
    "Mithril Mines": "Мифриловый Рудник",
    "Frozen Valley": "Ледяная Долина",
    "Western Mining Zone": "Западный Рудник",
    "Eastern Mining Zone": "Восточный Рудник",
    "Plunderous Plains": "Разграбленные Равнины",
    "Frozen Labyrinth": "Ледяной Лабиринт",
    "The Ice Queen's Castle": "Замок Снежной Королевы",
    "Pavel Ruins": "Руины Павла",
    "Den of Evil": "Логово Зла",
    "Crypts of Disgrace": "Склепы Позора",
    "Archaic Laboratory": "Древняя Лаборатория",
    "Sky Wagon Relic": "Реликвия Небесного Вагона",
    "Necropolis of Sacrifice": "Некрополь Жертвоприношений",
    "Necropolis of Devotion": "Некрополь Послушников",
    "The Patriot's Necropolis": "Некрополь Патриотов",
    "Catacomb of Dark Omens": "Катакомбы Тёмного Пророчества",
    "Catacomb of the Branded": "Катакомбы Отлучённых",
    "Catacomb of the Heretic": "Катакомбы Еретиков",
    "The Pilgrim's Necropolis": "Некрополь Пилигримов",
    "The Saint's Necropolis": "Некрополь Святых",
    "Necropolis of Worship": "Некрополь Молельщиков",
    "Necropolis of Martyrdom": "Некрополь Мучеников",
    "Catacomb of the Apostate": "Катакомбы Отступников",
    "Catacomb of the Forbidden Path": "Катакомбы Запретного Пути",
    "Catacomb of the Witch": "Катакомбы Ведьм",
    "The Disciple's Necropolis": "Некрополь Апостолов",
    "Oracle of Dawn": "Оракул Рассвета",
    "Oracle of Dusk": "Оракул Заката",
    "Dimensional Rift": "Разлом Между Мирами",
    "Garden of Beasts": "Сад Чудовищ",
    "Hot Springs": "Горячие Источники",
    "Forge of the Gods": "Кузница Богов",
    "Hall of Flames": "Зал Пламени",
    "Valakas' Lair": "Логово Валакаса",
    "Ketra Orc Outpost": "Застава Орков Кетра",
    "Imperial Tomb": "Имперская Гробница",
    "Wall of Argos": "Стена Аргоса",
    "Shrine of Loyalty": "Храм Верности",
    "Varka Silenos Barracks": "Лагерь Фавнов Варка",
    "Four Sepulchers": "Четыре Гробницы",
    "Devil's Pass": "Перевал Дьявола",
    "The Last Imperial Tomb": "Последняя Имперская Гробница",
    "Beast Farm": "Ферма Диких Зверей",
    "Valley of Saints": "Долина Святых",
    "Forest of the Dead": "Лес Неупокоенных",
    "Swamp of Screams": "Болото Криков",
    "Monastery of Silence": "Монастырь Безмолвия",
    "The Pagan Temple": "Языческий Храм",
    "Stakato Nest": "Гнездо Стакато",
    "Primeval Isle": "Первобытный Остров",
    "Queen Ant": "Королева Муравьёв",
    "Core": "Ядро",
    "Orfen": "Орфен",
    "Antharas": "Антарас",
    "Baium": "Баюм",
    "Zaken": "Закен",
    "Valakas": "Валакас",
    "Scarlet van Halisha": "Скарлет Ван Халиша",
    "Captain of the Ice Queen's Royal Guard": "Капитан Стражи Снежной Королевы",
    "High Priestess van Halter": "Верховная Жрица Ван Халтер",
    "Ice Fairy Sirra": "Ледяная Фея Сирра",
    "Benom": "Беном",
    "Sailren": "Сэйлрен",
    "Gordon": "Гордон"
};
