import { useRussian } from "../preferences";
import type NetworkManager from "./network-manager";
import SystemMessage_T from "../nwindow/system-message";
import { AbnormalEffect_T, OlympiadMode_T, Say2_T } from "./game-packets";

export type PotionMode = "off" | "mana" | "all";

const MANA_POTION = 728; // The shop's Mana Potion. Mana Drug (726) is a different item.
const REPLY_TIMEOUT = 5000;
// UseItem silently rejects these states. Wait instead of starting the inventory timeout.
const ITEM_BLOCKED = AbnormalEffect_T.ABNORMAL_EFFECT_STUN | AbnormalEffect_T.ABNORMAL_EFFECT_SLEEP
    | AbnormalEffect_T.ABNORMAL_EFFECT_HOLD_1 | AbnormalEffect_T.ABNORMAL_EFFECT_HOLD_2 | AbnormalEffect_T.ABNORMAL_EFFECT_TURN_FLEE;

export class HuntPotions {
    public onChange: () => void = null;
    public mode: PotionMode = "off";
    public pending: PotionMode = null;
    public warning = "";
    public count = 0;
    private objectId = 0;
    private replyBy = 0;
    private lastUse = -Infinity;
    private awaitingUse = false;

    public constructor(private readonly network: NetworkManager) {}

    public reset() {
        this.mode = "off";
        this.pending = null;
        this.warning = "";
        this.objectId = this.count = 0;
        this.lastUse = -Infinity;
        this.awaitingUse = false;
        this.onChange?.();
    }

    public updateInventory() {
        for (const item of this.network.items.inventory.values()) {
            if (item.itemId !== MANA_POTION || item.count <= 0) continue;
            if (item.objectId === this.objectId && item.count === this.count) return;
            if (item.objectId !== this.objectId || item.count < this.count) this.awaitingUse = false;
            this.objectId = item.objectId;
            this.count = item.count;
            this.onChange?.();
            return;
        }
        if (!this.count) return;
        if (this.mode === "mana" && this.awaitingUse)
            this.network.community.showSystemMessage(SystemMessage_T.ServerText, useRussian() ? "Зелья MP закончились. Пополнить запас можно в GM Shop." : "Out of MP potions. The GM Shop sells more.");
        this.objectId = this.count = 0;
        this.awaitingUse = false;
        this.onChange?.();
    }

    private canSend() {
        const game = this.network.getGameClient();
        return this.network.actors.inWorld && game?.isConnected() && !game.isRetrying() && !game.isPlayingReplay();
    }

    public choose(mode: PotionMode, now = performance.now()) {
        if (this.pending === "mana" && mode === "off") {
            // Both choices await the same .apoff reply. Cancel the local opt-in immediately.
            this.pending = "off";
            this.onChange?.();
            return;
        }
        if (this.pending || (this.mode === mode && !this.warning)) return;
        if (mode !== "off" && this.network.community.olympiadMode !== OlympiadMode_T.None) {
            this.warning = "На Олимпиаде автозелья недоступны.";
            this.onChange?.();
            return;
        }
        // The server's .apon also spends HP and CP. Never run two consumers of the same stack.
        if (this.mode === "mana") this.mode = "off";
        if (!this.canSend() || !this.network.say(mode === "all" ? ".apon" : ".apoff", Say2_T.ALL)) {
            this.warning = "Нет связи. Выбери режим ещё раз.";
        } else {
            this.warning = "";
            this.pending = mode;
            this.replyBy = now + REPLY_TIMEOUT;
        }
        this.onChange?.();
    }

    public onChat(text: string, type: Say2_T) {
        // A manual command supersedes the local choice even if the server reply is delayed.
        if (type !== Say2_T.ALL || !/^\.(?:apon|apoff|potionon|potionoff)(?:\s|$)/.test(text)) return;
        if (this.pending === "mana") this.pending = "off";
        else if (this.mode === "mana") this.mode = "off";
        else return;
        this.onChange?.();
    }

    public onServerText(text: string, now = performance.now()) {
        if (text === "Auto potions is enabled.") this.mode = "all";
        else if (text === "Auto potions is disabled.")
            this.mode = this.pending === "mana" && now < this.replyBy ? "mana" : "off";
        else return undefined;

        this.pending = null;
        this.warning = "";
        this.onChange?.();
        return this.mode === "mana" ? "На автоохоте будут расходоваться только зелья MP." : undefined;
    }

    public onOlympiadMode() {
        const mode = this.network.community.olympiadMode;
        // The server removes competitors from its potion service, but not spectators.
        if (mode === OlympiadMode_T.PlayerOne || mode === OlympiadMode_T.PlayerTwo) {
            this.mode = "off";
            this.pending = null;
            this.warning = "На Олимпиаде автозелья недоступны.";
        } else if (mode === OlympiadMode_T.None) this.warning = "";
        this.onChange?.();
    }

    public tick(hunting: boolean, now = performance.now()) {
        if (this.pending && now >= this.replyBy) {
            this.pending = null;
            this.warning = "Сервер не подтвердил режим. Повтори выбор.";
            this.onChange?.();
        }
        if (this.mode !== "mana" || this.pending || !hunting || !this.count || now - this.lastUse < 1000) return;
        if (!this.canSend() || this.network.community.olympiadMode !== OlympiadMode_T.None) return;
        const { actors } = this.network, player = actors.objects.get(actors.userId);
        if (!player || player.isDead || !(player.curHp > 0) || (player.abnormalState & ITEM_BLOCKED)) return;
        if (!(player.maxMp > 0 && player.curMp >= 0 && player.curMp * 10 < player.maxMp * 7)) return;

        // A slow frame or a missing inventory reply must never cause a burst of uses.
        if (this.awaitingUse) {
            if (now - this.lastUse >= REPLY_TIMEOUT) {
                this.mode = "off";
                this.awaitingUse = false;
                this.warning = "Расход не подтверждён. Проверь сумку и включи MP снова.";
                this.network.community.showSystemMessage(SystemMessage_T.ServerText, this.warning);
                this.onChange?.();
            }
            return;
        }
        this.lastUse = now;
        this.awaitingUse = true;
        this.network.getGameClient().useItem(this.objectId);
    }
}
