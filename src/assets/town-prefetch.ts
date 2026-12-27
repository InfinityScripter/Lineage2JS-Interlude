import type NetworkManager from "../network/network-manager";

type Transfer = { sector: string, controller: AbortController, confirmed: boolean, timeout: number };

export class TownPrefetch {
    private active: Transfer = null;

    public constructor(private readonly network: NetworkManager) {}

    public cancel() {
        const current = this.active;
        if (!current) return;
        this.active = null;
        window.clearTimeout(current.timeout);
        current.controller.abort();
    }

    public leave(x: number, y: number) {
        if (this.active?.sector === `${x}_${y}` && !this.active.confirmed) this.cancel();
    }

    public async request(x: number, y: number, confirmed = false): Promise<void> {
        const sector = `${x}_${y}`;
        if (this.active?.confirmed && !confirmed) return;
        if (this.active?.sector === sector) {
            if (confirmed) {
                this.active.confirmed = true;
                window.clearTimeout(this.active.timeout);
            }
            return;
        }
        this.cancel();
        if ((!confirmed && !this.network.isInWorld()) || this.network.isPlayingReplay()) return;
        const game = this.network.getParent(), asset = game.getComponent("asset");
        if (!asset.hasSector(sector) || game.getComponent("render").getSectorByCoords(x, y)) return;

        const controller = new AbortController();
        const timeout = confirmed ? 0 : window.setTimeout(() => this.cancel(), 8000);
        const transfer = this.active = { sector, controller, confirmed, timeout };
        try {
            await asset.prefetchTown(sector, controller.signal);
        } catch (error) {
            if (!controller.signal.aborted) console.warn(`Could not prefetch ${sector}`, error);
        } finally {
            if (this.active === transfer) {
                window.clearTimeout(timeout);
                this.active = null;
            }
        }
    }
}
