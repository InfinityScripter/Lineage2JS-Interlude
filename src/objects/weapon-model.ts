import { ItemWeaponType_T } from "../assets/decode-worker/decode-protocol";
import { preferences } from "../preferences";
import { blades as antharas } from "./antharas-geometry";
import { blades as lindvior } from "./lindvior-geometry";

export type BladeKind_T = keyof typeof antharas;
export type BladeStyle_T = "antharas" | "lindvior";
export const hasBlades = !!(antharas.dagger.vertices as string); // the public copy of the sources has no meshes

export function bladeStyle(kind: BladeKind_T): BladeStyle_T | null {
    if (!hasBlades) return null;
    const saved = preferences.getItem("appearance:" + kind);
    return saved === "antharas" || saved === "lindvior" ? saved : null;
}

export function bladeKind(type: ItemWeaponType_T): BladeKind_T | null {
    if (type === ItemWeaponType_T.Dagger) return "dagger";
    if (type === ItemWeaponType_T.Sword) return "sword";
    return null;
}

// A four-row colour ramp shared by the inventory and the lit in-world material.
const bronze = [
    [0x092e34, 0x12675f, 0x50ac98, 0xbcecd7],
    [0x39211d, 0x6a3924, 0xb87e3a, 0xe9bd6c],
    [0x120e18, 0x302032, 0x503344, 0x975e49],
    [0x892812, 0xd25220, 0xf99030, 0xffd871]
];
const silver = [
    [0x163252, 0x3e76a5, 0xa2d5ee, 0xf2fcff],
    [0x182338, 0x3d4760, 0x818ca0, 0xcacdd0],
    [0x130e21, 0x272440, 0x51436a, 0x9587b8],
    [0x133277, 0x136bce, 0x45deff, 0xdbffff]
];

function unpack(data: string) {
    return new Uint16Array(Uint8Array.from(atob(data), c => c.charCodeAt(0)).buffer);
}

export function weaponModel(kind: BladeKind_T, style: BladeStyle_T) {
    const wind = style === "lindvior";
    const metal = wind ? silver : bronze;
    const { name, bone, vertices, triangles, origin, span } = (wind ? lindvior : antharas)[kind];
    const position = Float32Array.from(unpack(vertices), (value, i) => origin[i % 3] + span[i % 3] * value / 65535);
    const uv = new Float32Array(position.length / 3 * 2);
    const dagger = kind === "dagger";
    for (let i = 0; i < position.length / 3; i++) {
        const x = position[i * 3], y = position[i * 3 + 1], depth = Math.abs(position[i * 3 + 2] - (!wind && dagger ? 0.079 : 0));
        let edge: boolean, jewel: boolean;
        if (wind) {
            edge = x > (dagger ? 7 : 10);
            jewel = x > 2 && (depth > 1.25 || Math.abs(y) < 0.45 && depth > 0.23);
        } else {
            edge = dagger ? x >= 5 && y < 3.5 : x > 8 || x > 4 && Math.abs(y) < 0.65;
            jewel = dagger ? i >= 416 || i >= 234 && i < 252 : x > 1.6 && x < 5.3 && depth > 0.55;
        }
        const grip = x > (dagger ? -2.35 : -5) && x < 1 && (!wind || Math.abs(y) < 1);
        const row = jewel ? 3 : edge ? 0 : grip ? 2 : 1;
        const shine = edge ? 1 - depth * 2.2 : depth * 1.05 + (y > 0.6 ? 0.17 : 0);

        uv[i * 2] = (0.5 + 3 * Math.max(0, Math.min(1, shine))) / 4;
        uv[i * 2 + 1] = (row + 0.5) / metal.length;
    }
    return { name, bone, position, uv, index: unpack(triangles), metal, origin, span };
}
