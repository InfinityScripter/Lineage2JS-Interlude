import { getEnchantLook } from "../game/enchant-tiers";
import { ItemType2_T, type ShopItem_T } from "../network/game-packets";
import type NDomLayer from "./ndom";
import { FontType_T } from "./nwindow-canvas";
import NWindowStyle from "./nwindow-style";

export function getEnchantColor(level: number, color = NWindowStyle.DEFAULT_COLOR) { return getEnchantLook(level)?.text ?? color; }

export function isEnchanted(item: Pick<ShopItem_T, "enchantLevel" | "type2">) { return item.enchantLevel > 0 && item.type2 < ItemType2_T.TYPE2_MONEY; }

export function createEnchantLabel(layer: NDomLayer, icon: HTMLElement, level: number) { // our own "+7" in the corner of an item icon
    if (level > 0) layer.text(icon, `+${level}`, getEnchantColor(level), FontType_T.SMALL, 3, 2).classList.add("ndom-enchant");
}
