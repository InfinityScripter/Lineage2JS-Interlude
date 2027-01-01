import { distanceTo } from "./map-places";
import type { AtlasMonster_T, AtlasPlace_T, AtlasPlayer_T } from "./nc-atlas-wnd";

export type LevelingOrder_T = "level" | "near" | "hp";
type Spot_T = AtlasPlace_T & { area: string, monster: AtlasMonster_T, distance: number };
export const MAX_LEVEL = 80;
export const LEVEL_GAP = 2;

// Monster IDs unique to one named outdoor spawn file. Levels, HP and locations come from the atlas.
const levelingAreas: Record<string, number[]> = {
    "Talking Island": [20432, 20481, 20544, 20121, 20442, 20130, 20131, 20006, 20326, 20132, 20093, 20343, 20096, 20098, 20342, 20016, 20101, 20103, 20106, 20108],
    "Dark Elven Lands": [20529, 20532, 20536, 20456, 20003, 20004, 20005, 20328, 20385, 20007, 20321, 20386, 20388, 20387, 20400],
    "Elven Lands": [20530, 20534, 20537, 20525, 20325, 20468, 20470, 20336, 20469, 20509, 20471, 20473, 20472, 20013, 20019, 20460, 20308, 20466, 20036, 20044],
    "Immortal Plateau": [20531, 20535, 20538, 20475, 20319, 20311, 20477, 20312, 20365, 20363, 20313, 20426, 20316, 20143, 20320, 20333, 20364, 20428, 20474, 20479, 20476, 20478, 21257, 21117, 21118, 21119, 21120, 21121, 21122, 21123],
    "Dwarven Lands": [20533, 20539, 20317, 20327, 20318, 20446, 20448, 20322, 20447, 20307, 20324, 20480, 20153, 20370, 20510, 20528, 20323, 20521, 20777, 20502, 20526, 20403, 20508, 21124, 21125, 21126, 21127, 21128, 21129, 21130, 21131],
    "Execution Grounds": [20223, 20154, 20155, 20156, 20171, 20197, 20160, 20198, 20200, 20201, 20202, 20144],
    "Plains of Dion": [20205, 20206, 20266, 20250, 20251, 20254, 20252, 20168],
    "Orc Barracks": [20494, 20500, 20499, 20496, 20498, 20497, 20501, 20495, 20546],
    "Wasteland": [20067, 20070, 20072, 20074, 20075, 20077, 20079, 20191, 20080, 20081, 20082, 21014, 20084, 20085, 21015, 20086, 20087, 20192, 20745, 21016, 20088, 20193, 20089, 20090],
    "Cruma Marshlands": [20225, 20226, 20227, 20228, 20157, 20229, 20230, 20231, 20232, 20233, 20234],
    "Bee Hive": [20928, 20929, 20930, 20931, 20935, 20932, 20933],
    "Gorgon Flower Garden": [20248, 20145, 20249, 20158],
    "Breka's Stronghold": [20267, 20268, 20271, 20269, 20270],
    "Plains of the Lizardmen": [20577, 20780, 20578, 20579, 20580, 20581, 20582, 20763],
    "Field of Silence": [20783, 21638, 20784, 21639, 20785, 21640, 21034, 21641, 20786, 21642, 21643, 21644, 20787, 21645],
    "Field of Whispers": [20788, 20789, 20790, 20989],
    "Death Pass": [20551],
    "Hardin's Academy": [20552, 20553, 20554],
    "Sea of Spores": [20555, 20556, 20557, 20558, 20559, 20560, 20561, 20562],
    "Ivory Tower Crater": [20563, 20564, 20565, 20566, 20567, 20568, 20569, 20570, 20571, 20572],
    "Timak Outpost": [20583, 20584, 20585, 20586, 20587, 20588, 20767],
    "Den of Evil": [22029, 22045, 22030, 22048, 22031, 22032, 22047, 22033, 22034, 22046, 22038, 22039, 22049, 22041],
    "Alligator Island": [20804, 20805, 20806, 20807, 20808, 20991],
    "The Enchanted Valley": [20589, 20590, 20591, 20592, 20593, 20594, 20595, 20596, 20597, 20598, 20599],
    "War-Torn Plains": [20659, 20660, 20661, 20662, 20663, 20664, 20665, 20667],
    "Plains of Glory": [20681, 20682, 20683, 20684, 20685, 20686],
    "Dragon Valley": [20236, 20237, 20238, 20239, 20758, 20146, 20240, 20242, 20243, 20244, 20245, 20137, 20246, 20134],
    "Tanor Canyon": [20939, 20944, 20941],
    "Pavel Ruins": [22051, 22052, 22053, 22054, 22055, 22056, 22057, 22060, 22062, 22063, 22065, 22072, 22074, 22076, 22077],
    "The Cemetery": [20675, 20996, 20997, 20666, 20998, 20678, 20999, 20668, 21000, 20669],
    "Outlaw Forest": [21261, 20161, 20575, 20576],
    "Skyshadow Meadow": [20947, 20953, 20950],
    "Frozen Labyrinth": [22080, 22082, 22084, 22086, 22088, 22089, 22090, 22092, 22094, 22096, 22098],
    "Fields of Massacre": [21001, 21002, 21003, 21004, 21005, 21006, 21007, 21008, 21009, 21010, 20974],
    "Valley of Saints": [21520, 21521, 21523, 21524, 21526, 21527, 21529, 21541, 21530, 21531, 21532, 21533, 21535, 21536, 21537, 21539],
    "The Forbidden Gateway": [20670, 20671, 20672, 20673],
    "Blazing Swamp": [20676, 20677, 21108, 21109, 21110, 21111, 21112, 20773, 21113, 21114, 21115, 21116],
    "Swamp of Screams": [21508, 21509, 21510, 21511, 21512, 21513, 21514, 21515, 21516, 21517],
    "Garden of Beasts": [21274, 21275, 21276, 21277, 21278, 21279, 21280, 21281, 21282, 21283, 21284, 21285, 21286, 21287, 21288, 21289, 21290, 21291, 21292, 21293],
    "Wall of Argos": [21294, 21295, 21296, 21297, 21298, 21299, 21300, 21301, 21302, 21303, 21304, 21305, 21306, 21312, 21307, 21308, 21309, 21310, 21311],
    "Beast Farm": [21449, 21450],
    "Hot Springs": [21314, 21315, 21316, 21317, 21318, 21319, 21320, 21321, 21322, 21323],
    "Silent Valley": [20966, 20973, 20969],
    "Ketra Orc Outpost": [21324, 21325, 21326, 21327, 21328, 21329, 21330, 21331, 21332, 21333, 21334, 21335, 21336, 21337, 21338, 21339, 21340, 21341, 21342, 21343, 21345, 21347],
    "Varka Silenos Barracks": [21350, 21351, 21352, 21353, 21354, 21355, 21356, 21357, 21358, 21359, 21360, 21361, 21362, 21363, 21364, 21365, 21366, 21367, 21368, 21369, 21371, 21373]
};

const areaByMonster = new Map<number, string>();
for (const [area, ids] of Object.entries(levelingAreas)) for (const id of ids) areaByMonster.set(id, area);

export function levelingSpots(monsters: readonly AtlasMonster_T[], player: AtlasPlayer_T, level: number, order: LevelingOrder_T) {
    if (!Number.isInteger(level) || level < 1 || level > MAX_LEVEL) return [];

    const best = new Map<string, Spot_T>();
    const compare = (a: Spot_T, b: Spot_T) => {
        const byLevel = Math.abs(level - a.monster.level) - Math.abs(level - b.monster.level);
        const byDistance = a.distance - b.distance;
        if (order === "near") return byDistance || byLevel;
        if (order === "hp") return a.monster.hp - b.monster.hp || byLevel || byDistance;
        return byLevel || byDistance;
    };

    for (const monster of monsters) {
        if (monster.boss || !(monster.exp > 0) || !(monster.hp > 0)) continue;
        if (!Number.isInteger(monster.level) || monster.level < 1 || monster.level > MAX_LEVEL || Math.abs(level - monster.level) > LEVEL_GAP) continue;
        const area = areaByMonster.get(monster.id);
        if (!area) continue;
        for (const [x, y, count] of monster.spots) {
            if (!(count >= 2) || !x && !y) continue;
            const distance = distanceTo(player, { x, y });
            if (!Number.isFinite(distance)) continue;
            const spot = { area, monster, x, y, distance }, current = best.get(area);
            if (!current || compare(spot, current) < 0) best.set(area, spot);
        }
    }
    return Array.from(best.values()).sort(compare);
}
