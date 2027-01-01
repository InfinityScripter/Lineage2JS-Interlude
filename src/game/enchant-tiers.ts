type EnchantLook_T = { text: number, glow: [number[], number[]], period: number };

const STEADY = 1, BREATHING = 1.1, FLICKERING = 0.2; // seconds from one color to the other, a flicker stays below three flashes per second

// Our own look for +1 to +16 instead of the original "nothing up to +3, blue up to +15, then red". Each level has its own color, and the three levels of a row also move differently.
const ENCHANT_LOOKS: EnchantLook_T[] = [
    { text: 0xffe4e6ee, glow: [[120, 124, 140], [120, 124, 140]], period: STEADY },
    { text: 0xff5fe0c8, glow: [[0, 150, 120], [0, 45, 38]], period: BREATHING },
    { text: 0xffff9ab4, glow: [[190, 50, 85], [60, 12, 25]], period: FLICKERING },
    { text: 0xff7cc4ff, glow: [[20, 75, 190], [20, 75, 190]], period: STEADY },
    { text: 0xffb4ecff, glow: [[100, 180, 215], [25, 70, 100]], period: BREATHING },
    { text: 0xff6f8dff, glow: [[25, 20, 255], [0, 130, 255]], period: FLICKERING },
    { text: 0xff7dea7a, glow: [[25, 175, 50], [25, 175, 50]], period: STEADY },
    { text: 0xffcdf04a, glow: [[150, 200, 0], [55, 80, 0]], period: BREATHING },
    { text: 0xff8dffbe, glow: [[0, 200, 90], [150, 255, 190]], period: FLICKERING },
    { text: 0xffffc64a, glow: [[230, 150, 15], [230, 150, 15]], period: STEADY },
    { text: 0xffff9440, glow: [[255, 85, 0], [120, 30, 0]], period: BREATHING },
    { text: 0xffffeaa0, glow: [[240, 150, 10], [255, 240, 170]], period: FLICKERING },
    { text: 0xffc58bff, glow: [[150, 45, 255], [150, 45, 255]], period: STEADY },
    { text: 0xffff7be0, glow: [[255, 20, 190], [115, 0, 85]], period: BREATHING },
    { text: 0xffe2ccff, glow: [[225, 185, 255], [60, 25, 255]], period: FLICKERING },
    { text: 0xffff5a4a, glow: [[255, 0, 0], [255, 95, 0]], period: FLICKERING }
];

export function getEnchantLook(level: number) { return ENCHANT_LOOKS[Math.min(level, ENCHANT_LOOKS.length) - 1] ?? null; }

export function getEnchantChance(level: number, isFullArmor: boolean) { // EnchantItemGroups.xml of the server: safe up to +3 (+4 for one-piece armor), +16 is the limit
    return level < (isFullArmor ? 4 : 3) ? 100 : level < 16 ? 66 : 0;
}
