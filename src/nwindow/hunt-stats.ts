import EXPERIENCE_TABLE from "../game/experience";
import { useRussian } from "../preferences";
import SystemMessage_T from "./system-message";

const PAUSE = 120000; // a longer wait between two rewards is a break, not a hunt

function formatTime(time: number) {
    const minutes = Math.max(1, Math.round(time / 60000));

    const [hour, minute] = useRussian() ? ["ч", "мин"] : ["h", "min"];

    return minutes < 60 ? `${minutes} ${minute}` : `${Math.floor(minutes / 60)} ${hour} ${minutes % 60} ${minute}`;
}

export class HuntStats { // Our own addition: what the hunt has brought and when the next level comes.
    protected exp = 0;
    protected adena = 0;
    protected time = 0;
    protected lastTime = 0;

    public reset() { this.exp = this.adena = this.time = this.lastTime = 0; }

    public onSystemMessage(id: SystemMessage_T, params: string[]) {
        const isExp = id === SystemMessage_T.EarnedExperience || id === SystemMessage_T.EarnedExperienceAndSp;

        if (!isExp && id !== SystemMessage_T.EarnedAdena) return;
        const now = performance.now();

        if (this.lastTime) this.time += Math.min(now - this.lastTime, PAUSE);
        this.lastTime = now;
        if (isExp) this.exp += Number(params[0]);
        else this.adena += Number(params[0]);
    }

    public getText(level: number, exp: number) {
        const ru = useRussian(), format = (value: number) => value.toLocaleString(ru ? "ru" : "en");
        const total = `${ru ? "Опыт" : "XP"} +${format(this.exp)}   ${ru ? "Адена" : "Adena"} +${format(this.adena)}`;

        if (this.time < 30000) return total;
        const perHour = (value: number) => format(Math.round(value * 3600000 / this.time)), left = EXPERIENCE_TABLE[level + 1] - exp;
        const time = this.exp && left > 0 ? formatTime(left * this.time / this.exp) : "";

        return ru
            ? `${total}. За час примерно ${perHour(this.exp)} опыта и ${perHour(this.adena)} аден.${time && ` До ${level + 1} уровня примерно ${time}`}`
            : `${total}. About ${perHour(this.exp)} XP and ${perHour(this.adena)} Adena per hour.${time && ` Level ${level + 1} in about ${time}`}`;
    }
}

export default HuntStats;
