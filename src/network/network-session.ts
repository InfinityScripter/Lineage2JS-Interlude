import { characterCreationRaces } from "../build-settings";
import type NetworkManager from "./network-manager";
import { Vector3 } from "three";
import BaseActor from "../base-actor";
import LoginClient, { type SessionKey_T } from "./login-client";
import GameClient, { type CharacterCreate_T } from "./game-client";
import L2Lobby from "./l2-lobby";
import L2ReplayFile from "./l2-replay-file";
import { isReplayCameraInput } from "./l2-replay-input";
import { saveReplayFile } from "./replay-files";
import * as GamePackets from "./game-packets";
import PacketReader from "./packet-reader";
import PacketWriter from "./packet-writer";
import type PawnMovementComponent from "../physics/components/pawn-movement-component";
import type { PawnCreateSelection_T } from "../nwindow/nc-pawn-create-wnd";
import { setVector } from "./network-location";
import { setLoadingProgress, showLoadingError, loadingTexts } from "../loading-progress";
import SystemMessage_T from "../nwindow/system-message";
import { isTouchMode } from "../touch/touch-mode";
import { watchPhoneResume } from "./phone-resume";
import { warmParts } from "../assets/warm-parts";
import { isWebKit } from "../browser";

export enum GMTransferPhase_T { Idle, Queued, Restart, Reconnect, Login, SelectServer, SelectCharacter, Complete }

type GMServerTransfer_T = { phase: GMTransferPhase_T, lastPhase: GMTransferPhase_T, serverId: number, position: GamePackets.Location_T, selectedSlot: number, error: string };

const GAME_TIME_SCALE = 1 / 6; // GameTimeController: one in-game day lasts four real hours.

type TimeCheck_T = { challenge: number, count: number };

const ACCOUNT_IN_USE_RETRIES = 3;
const LOGOUT_WINDOW_MS = 3000;
const RETURN_WINDOW_MS = 5 * 60_000;
const LOGIN_TIMEOUT_MS = 40_000;
type ReturnTarget = { server: number, charId: number, name: string, expires: number, busy: boolean };
export type ReturnState = "ready" | "area" | "connecting" | "waiting" | "retry";

export class NetworkSession {
    public login: LoginClient = null;
    public lobby: L2Lobby = null;
    protected loginUrl: string = null;
    protected connectingGame: LoginClient = null;
    public gameServerUrl: string = null;
    public game: GameClient = null;
    public account: string = null;
    protected loginAccount: string = null;
    protected loginPassword: string = null;
    protected serverId = 0;
    protected returnTarget: ReturnTarget = null;
    protected logoutTime = 0;
    protected returnTimer = 0;
    protected loginTimer = 0;
    protected resumeWatch: ReturnType<typeof watchPhoneResume> = null;
    public gmTransfer: GMServerTransfer_T = null;
    public sessionKey: SessionKey_T = null;
    public characters: GamePackets.CharSelectEntry_T[] = [];
    public templates: GamePackets.CharTemplate_T[] = [];
    public selectedSlot = -1;
    public replayLoading = false;
    public replayStopAt = -1;
    public timeCheck: TimeCheck_T = null;

    public constructor(protected readonly network: NetworkManager) {}

    public async showLogin(url: string) {
        this.loginUrl = url;

        const asset = this.network.getParent().getComponent("asset"), render = this.network.getParent().getComponent("render");

        asset.setStreaming(render, false);
        setLoadingProgress(0.1, loadingTexts.loginInterface(), true);

        const firstLogin = !this.lobby;
        if (firstLogin) {
            if (!this.network.ui) {
                this.network.ui = this.network.getParent().getComponent("gui");
                this.network.ui.create();
                await this.network.ui.setStrings(await asset.getGameStrings());
            }
            this.lobby = new L2Lobby(this.network.getParent(), (appearance, actor, deferSoundsAndEffects) => this.network.actors.loadAppearance(appearance, actor, deferSoundsAndEffects));

            void this.network.community.loadRadar();

            const tasks = {
                "interface textures": this.network.ui.createScreens(),
                "login scene": this.lobby.enter(this.network.ui.getStrings().logonSpots)
            };
            const pending = new Set(Object.keys(tasks));
            const total = pending.size;
            setLoadingProgress(0.2, loadingTexts.loginScreens(0, total, [...pending]), true);
            await Promise.all(Object.entries(tasks).map(async ([stage, task]) => {
                await task;
                pending.delete(stage);
                const done = total - pending.size;
                setLoadingProgress(0.2 + done * 0.3, loadingTexts.loginScreens(done, total, [...pending]), true);
            }));
        } else await this.lobby.enter(this.network.ui.getStrings().logonSpots);

        this.lobby.showLogin();
        setLoadingProgress(0.9, loadingTexts.loginLighting(), true);
        while (render.getLevel() && !render.isSectorWarm(render.getLevel())) await new Promise(resolve => setTimeout(resolve, 50));
        this.network.ui.showLogin();
        if (firstLogin) void asset.precacheCharacters().catch(error => console.warn("Character precache failed", error));
    }

    public enteredWorld() {
        this.clearReturn();
        this.stopResumeWatch();
        const game = this.game;
        if (!this.loginPassword || !isTouchMode() || game.isPlayingReplay()) return;
        this.resumeWatch = watchPhoneResume(game, () => void this.recoverConnection(game));
    }

    public stopResumeWatch() {
        this.resumeWatch?.stop();
        this.resumeWatch = null;
    }

    protected async recoverConnection(game: GameClient) {
        if (game !== this.game || !this.network.actors.inWorld || !this.loginPassword || this.gmTransfer || game.isPlayingReplay()) return;
        game.onClose = null;
        game.close();
        await this.onDisconnected(this.network.ui.getSystemMessage(SystemMessage_T.DisconnectedFromServer), "connection");
        await this.reconnect();
    }

    protected clearReturn() {
        if (!this.returnTarget) return;
        this.returnTarget = null;
        window.clearTimeout(this.returnTimer);
        this.network.ui.setReconnect(null);
    }

    protected forgetLogin() {
        this.stopResumeWatch();
        window.clearTimeout(this.loginTimer);
        this.clearReturn();
        this.loginAccount = this.loginPassword = null;
        this.sessionKey = null;
    }

    protected setReturnState(state: ReturnState) {
        const target = this.returnTarget;
        target.busy = state === "connecting" || state === "waiting";
        this.network.ui.setReconnect(target.name, state);
        if (state === "waiting") return; // the original connection deadline still applies
        window.clearTimeout(this.returnTimer);
        const remaining = target.expires - Date.now();
        this.returnTimer = window.setTimeout(() => {
            if (this.returnTarget !== target) return;
            if (target.busy && Date.now() < target.expires) this.loginFailed(new Error("Reconnection timed out."));
            else this.cancelLogin();
        }, target.busy ? Math.min(LOGIN_TIMEOUT_MS, remaining) : remaining);
    }

    protected watchLogin(login: LoginClient) {
        window.clearTimeout(this.loginTimer);
        if (this.returnTarget || this.gmTransfer || !isTouchMode()) return;
        this.loginTimer = window.setTimeout(() => {
            if (this.login === login) this.loginFailed({ systemMessageIds: [SystemMessage_T.DisconnectedFromServer] });
        }, LOGIN_TIMEOUT_MS);
    }

    public async reconnect() {
        const target = this.returnTarget;
        if (!target || target.busy) return;
        if (Date.now() >= target.expires || !this.loginAccount || !this.loginPassword) return this.cancelLogin();
        this.setReturnState("connecting");
        await this.connectLogin(this.loginAccount, this.loginPassword, target);
    }

    protected loginFailed(error: any) {
        if (this.returnTarget && !error?.systemMessageIds && this.returnTarget.expires > Date.now()) {
            this.login?.close();
            this.login = null;
            const game = this.game;
            this.game = null;
            game?.close();
            this.sessionKey = null;
            this.setReturnState("retry");
            this.network.ui.showLogin();
            return;
        }
        this.cancelLogin();
        this.network.ui.showMessage(this.getLoginErrorMessage(error));
    }

    public async connectLogin(account: string, password: string, target: ReturnTarget = null, enterOnlyWorld = false) {
        if (this.game?.isPlayingReplay()) throw new Error(`Cannot log in during replay playback.`);
        if (!target) this.clearReturn();
        this.gmTransfer = null;
        if (this.login) this.login.close();

        this.loginAccount = account;
        this.loginPassword = password;
        this.account = account.toLowerCase();
        this.network.ui.setLoginBusy(true);

        // A dropped character can remain in combat for 15 s. Retry only the explicit "account in use" response.
        for (let retries = target ? 10 : ACCOUNT_IN_USE_RETRIES; ; retries--) {
            if (target && Date.now() >= target.expires) return this.cancelLogin();
            const login = this.login = new LoginClient();
            this.watchLogin(login);

            try {
                const servers = await login.login(this.loginUrl, account, password);

                if (this.login !== login) return;
                if (target) {
                    if (Date.now() >= target.expires) return this.cancelLogin();
                    if (servers.some(server => server.id === target.server && server.isUp)) return this.connectGame(target.server);
                    this.clearReturn();
                } else if (enterOnlyWorld || isTouchMode()) {
                    const choices = enterOnlyWorld ? servers.filter(server => server.isUp) : servers;
                    if (choices.length === 1 && choices[0].isUp) return this.connectGame(choices[0].id);
                }
                window.clearTimeout(this.loginTimer);
                this.network.ui.showServers(servers, login.lastServerId);
                void login.pingServers((serverId, ping) => this.network.ui.setServerPing(serverId, ping));
                return;
            } catch (e) {
                if (this.login !== login) return;
                if (retries > 0 && (e as { systemMessageIds?: number[] }).systemMessageIds?.includes(SystemMessage_T.AccountInUse)) { // after a page reload the server first drops the old connection
                    if (target) this.setReturnState("waiting");
                    login.close();
                    await new Promise(resolve => setTimeout(resolve, 2000));
                    if (this.login !== login) return;
                    continue;
                }
                this.loginFailed(e);
                return;
            }
        }
    }

    public cancelLogin() {
        this.forgetLogin();
        this.gmTransfer = null;
        this.timeCheck = null;
        const login = this.login, game = this.game;

        this.login = null;
        this.game = null;
        if (login) login.close();
        if (game) game.close();
        this.network.ui.showLogin();
    }

    public async connectGame(serverId: number) {
        const login = this.login, transfer = this.gmTransfer;

        if (!login || this.connectingGame === login || this.game?.isConnected()) return;
        const server = login.servers.find(entry => entry.id === serverId);
        if (!server) return;

        this.connectingGame = login;
        this.watchLogin(login);
        try {
            const key = await login.selectServer(server.id);

            if (this.login !== login || this.gmTransfer !== transfer) return;
            this.sessionKey = key;
            this.serverId = server.id;
            this.network.ui.setCrestServer(server.id);
            const game = this.game = new GameClient();

            game.onTargetRequest = () => this.network.combat.onManualTargetRequest();
            game.clipMove = (target, origin) => this.network.plugins.clipMove(target, origin);
            game.onPacket = (opcode, packet) => {
                if (this.game !== game) return;
                if (opcode === GamePackets.GameServerPacket_T.SkillCoolTime) this.resumeWatch?.acknowledge();
                this.network.onPacket(opcode, packet);
            };
            game.onClose = (code, reason) => {
                if (this.game !== game) return;
                console.warn(`Game server closed the connection (${code} ${reason}).`);
                void this.onDisconnected(this.network.ui.getSystemMessage(SystemMessage_T.DisconnectedFromServer), "connection");
            };

            this.gameServerUrl = login.getGameServerUrl(server);
            await game.connect(this.gameServerUrl, login.takeSelectedServerSocket());
        } catch (e) {
            if (this.login !== login || this.gmTransfer !== transfer) return;
            if (transfer) transfer.error = (e as Error).message;
            this.loginFailed(e);
        } finally { if (this.connectingGame === login) this.connectingGame = null; }
    }

    protected getLoginErrorMessage(e: any): string {
        if (!e.systemMessageIds) return e.message;

        return e.systemMessageIds.map((id: number) => this.network.ui.getSystemMessage(id)).join(" ");
    }

    public relogin() {
        this.forgetLogin();
        this.game.close();
        this.game = null;
        this.lobby.showLogin();
        this.network.ui.showLogin();
    }

    public pickLobbyPawn(actor: BaseActor) {
        if (!this.lobby || !this.network.ui.isLobbyVisible()) return;

        const index = this.lobby.getPawnIndex(actor);

        if (index < 0) return;
        if (actor === this.lobby.getSelectedPawn()) this.network.combat.playSocialAction(actor, 3);
        this.network.ui.pickCharacter(index);
    }

    public previewCharacter(index: number) {
        if (this.gmTransfer) this.gmTransfer.selectedSlot = index;
        this.lobby.select(index);
        this.network.ui.setSelectedCharacter(index);
    }

    public async showCreate() {
        if (this.lobby.hasPicture()) setLoadingProgress(0.5, loadingTexts.loginScreens(0, 1, ["character creation"]), true);
        await this.lobby.showCreate();
        this.network.ui.showCreateCharacter(this.templates);
    }

    public cancelCreate() {
        this.network.ui.showCharacters(this.characters);
        void this.lobby.showSelect(this.characters);
    }

    public previewCreate(selection: PawnCreateSelection_T) { void this.lobby.previewCreate(selection); }

    public rotateCreatePreview(direction: number) { this.lobby.rotateCreate(direction); }

    public zoomCreatePreview(isIn: boolean) { this.lobby.zoomCreate(isIn); }

    public selectCharacter(slot: number) {
        const character = this.characters[slot];

        if (slot < 0 || slot >= 7 || !character || character.deleteSeconds > 0 || character.isDeletionMarked) return;
        if (character.name && !this.network.ui.getScreenCanvas().hasGlyphs(character.name)) { this.network.ui.showMessage(this.network.ui.getSystemMessage(SystemMessage_T.IncorrectCharacterName)); return; }

        this.selectedSlot = slot;
        this.network.ui.showLoading(false, !!this.returnTarget);
        this.game.characterSelected(slot, this.gmTransfer ? this.gmTransfer.position : null);
    }

    public startGMServerTransfer(serverId: number) {
        if (!this.network.actors.inWorld) return;
        if (this.loginAccount === null || this.loginPassword === null) throw new Error(`GM server transfer has no saved authentication.`);
        const position = this.network.getParent().getComponent("render").player.position;

        this.gmTransfer = { phase: GMTransferPhase_T.Queued, lastPhase: GMTransferPhase_T.Idle, serverId, position: { x: Math.fround(position.x), y: Math.fround(position.y), z: Math.fround(position.z) }, selectedSlot: -1, error: null };
    }

    public tickGMServerTransfer() {
        const transfer = this.gmTransfer;

        if (!transfer || transfer.error || transfer.phase === transfer.lastPhase) return;
        transfer.lastPhase = transfer.phase;
        switch (transfer.phase) {
            case GMTransferPhase_T.Queued: transfer.phase = GMTransferPhase_T.Restart; break;
            case GMTransferPhase_T.Restart: this.game.requestRestart(); break;
            case GMTransferPhase_T.Reconnect: void this.reconnectGMServer(transfer); break;
            case GMTransferPhase_T.Login: break;
            case GMTransferPhase_T.SelectServer:
                if (transfer.serverId > 0 && this.login.servers.some(server => server.id === transfer.serverId)) void this.connectGame(transfer.serverId);
                break;
            case GMTransferPhase_T.SelectCharacter:
                this.selectCharacter(transfer.selectedSlot);
                transfer.phase = GMTransferPhase_T.Complete;
                this.gmTransfer = null;
                break;
            case GMTransferPhase_T.Complete: this.gmTransfer = null; break;
            default: throw new Error(`Invalid GM transfer phase ${transfer.phase}.`);
        }
    }

    protected async reconnectGMServer(transfer: GMServerTransfer_T) {
        this.game.logout();
        this.game.onClose = null;
        this.game.close();
        this.game = null;
        this.login.close();
        const login = this.login = new LoginClient();

        login.onLoginOk = async () => {
            if (this.gmTransfer !== transfer || transfer.phase !== GMTransferPhase_T.Reconnect) return;
            transfer.phase = GMTransferPhase_T.Login;
            await this.network.waitNextTick();
        };
        try {
            await login.login(this.loginUrl, this.loginAccount, this.loginPassword);
            if (this.gmTransfer === transfer && transfer.phase === GMTransferPhase_T.Login) transfer.phase = GMTransferPhase_T.SelectServer;
        } catch (e) {
            if (this.gmTransfer !== transfer) return;
            transfer.error = (e as Error).message;
            this.network.ui.showLogin();
            this.network.ui.showMessage(transfer.error);
        }
    }

    public requestNewCharacter() { this.game.newCharacter(); }

    public createCharacter(info: CharacterCreate_T) {
        if (!characterCreationRaces.includes(info.race)) throw new Error(`Character creation is disabled for race ${info.race}.`);

        this.game.characterCreate(info);
    }

    public deleteCharacter(slot: number) { this.game.characterDelete(slot); }

    public restoreCharacter(slot: number) { this.game.characterRestore(slot); }

    public async onDisconnected(reason: string, interruption?: "connection" | "area") {
        window.clearTimeout(this.loginTimer);
        const actor = this.network.actors, entry = this.characters[this.selectedSlot];
        const isLogout = Date.now() - this.logoutTime < LOGOUT_WINDOW_MS;
        const offer = interruption && !isLogout && actor.inWorld && entry && entry.charId === actor.userId &&
            this.serverId && this.loginPassword && !this.gmTransfer && !this.network.isPlayingReplay() && isTouchMode();
        if (this.gmTransfer) this.gmTransfer.error = reason;
        this.network.leaveWorld();
        this.game = null;
        this.sessionKey = null;
        if (offer) {
            this.returnTarget = { server: this.serverId, charId: entry.charId, name: entry.name, expires: Date.now() + RETURN_WINDOW_MS, busy: false };
            this.setReturnState(interruption === "area" ? "area" : "ready");
        } else if (interruption && this.returnTarget?.busy && this.returnTarget.expires > Date.now()) {
            this.setReturnState(interruption === "area" ? "area" : "retry");
        } else this.forgetLogin();
        await this.showLogin(this.loginUrl);
        if (!this.game && !this.returnTarget) this.network.ui.showMessage(reason);
    }

    public onCharCreateOk(packet: PacketReader) {
        if (packet.d() !== 1) throw new Error("Invalid CharCreateOk payload.");
    }

    public onCharDeleteOk() {
    }

    public onCharSelected(packet: PacketReader) {
        const selected = GamePackets.readCharSelected(packet);
        const target = this.returnTarget;
        if (target && (target.charId !== selected.charId || target.name !== selected.name || Date.now() >= target.expires)) return this.cancelLogin();
        // Login succeeded. Keep the confirmed hero through map loading, which can outlast the login timeout.
        if (target) window.clearTimeout(this.returnTimer);
        const entry = this.characters[this.selectedSlot];
        const render = this.network.getParent().getComponent("render");
        const environment = render.getEnvironment();

        environment.setTimeOfDay(selected.gameTime / 60);
        environment.setTimeScale(GAME_TIME_SCALE);

        this.lobby.leave();
        render.player.teleportTo(setVector(new Vector3(), selected), true);
        this.network.getParent().getComponent("input").resetFollowCamera();

        const sector = render.getSectorId(render.player.position);
        void warmParts(isWebKit ? "common" : sector.join("_"));
        void this.network.movement.townPrefetch.request(...sector, true);
        void this.waitForWorld(this.network.actors.enterWorld(entry));
    }

    public async waitForWorld(load: Promise<void>): Promise<void> {
        const game = this.game, actors = this.network.actors, generation = actors.teleportGeneration;

        try {
            await load;
        } catch (error) {
            if (this.game !== game || actors.teleportGeneration !== generation) return;

            await this.reportWorldEntryFailure("Unable to enter the world", error, async reason => {
                game.onClose = null;
                game.close();
                await this.onDisconnected(reason, "area");
            });
        }
    }

    protected async reportWorldEntryFailure(title: string, error: unknown, recover: (reason: string) => Promise<void>): Promise<string> {
        const detail = (error instanceof Error ? error.message : String(error ?? "")).trim();
        const reason = `${title}. ${detail || "No error details were provided."}`;
        const login = this.login, game = this.game;

        console.error(`[network] ${title}:`, error);
        try {
            await recover(reason);
            return reason;
        } catch (recoveryError) {
            console.error("[network] Could not restore the login screen:", recoveryError);
            const detail = (recoveryError instanceof Error ? recoveryError.message : String(recoveryError ?? "")).trim();
            const message = `${reason}\nCould not restore the login screen.${detail ? ` ${detail}` : ""} Reload the page to retry.`;

            if (this.login === login && (!this.game || this.game === game)) {
                this.game = null;
                setLoadingProgress(0, { stage: title }, true, false);
                showLoadingError(message);
            }
            return message;
        }
    }

    public requestRestart() { if (this.game?.isPlayingReplay()) void this.stopReplayPlayback(); else if (this.network.actors.inWorld) this.game.requestRestart(); }

    public logout() {
        if (this.game?.isPlayingReplay()) void this.stopReplayPlayback();
        else if (this.network.actors.inWorld) {
            this.logoutTime = Date.now(); // The server can refuse in a fight, then the login must still be there after a real disconnect.
            this.game.logout();
        }
    }

    public async playReplay(bytes: Uint8Array, lockCamera = true, useChatData = false): Promise<void> {
        if (this.network.actors.inWorld || this.game || this.network.ui.getScreen() !== "login" && this.network.ui.getScreen() !== "replay") throw new Error(`Replay playback requires the login screen.`);
        const file = new L2ReplayFile(bytes), scene = file.getScene(), first = file.arrPackets[0];
        const properties = this.network.getParent().getComponent("asset").playerController.scriptProperties;

        file.setScene(scene);
        const presetCount = properties.get("FixedDefaultViewNum") as number;

        if (scene.fixedCamera < 0 || scene.fixedCamera >= Math.max(1, presetCount)) throw new Error(`Invalid replay camera preset '${scene.fixedCamera}'.`);
        if (!first || first.opcode !== GamePackets.GameServerPacket_T.UserInfo) throw new Error(`Replay requires an initial UserInfo snapshot.`);
        if (lockCamera) {
            for (const { key, action } of file.arrCameraInstructions) {
                if (!isReplayCameraInput(key, action, true)) throw new Error(`Replay camera key/action '${key}/${action}' is not implemented.`);
            }
        }
        const info = GamePackets.readUserInfo(new PacketReader(first.payload)),
            render = this.network.getParent().getComponent("render"),
            input = this.network.getParent().getComponent("input");
        const game = new GameClient();

        game.onPacket = (opcode, packet) => { if (this.game === game) this.network.onPacket(opcode, packet); };
        game.onReplayCamera = instruction => input.applyReplayCamera(instruction);
        game.startReplayPlayback(file, lockCamera, useChatData);
        this.game = game;
        this.replayLoading = true;

        try {
            this.gmTransfer = null;
            const login = this.login;

            this.login = null;
            if (login) login.close();
            this.network.ui.showLoading();
            this.lobby.leave();
            render.player.teleportTo(setVector(new Vector3(), info), true);
            input.resetFollowCamera();
            await this.network.actors.enterWorld(info);
            if (this.game !== game) return;

            if (scene.observerMode) this.network.movement.startReplayObservation(info); // SetCameraPosition 0x10489775: GL2 observer flag and controller observer bit
            render.getEnvironment().setTimeOfDay(scene.hour + scene.minute / 60 + scene.second / 3600);
            render.getEnvironment().setTimeScale(GAME_TIME_SCALE);
            game.prepareReplayPlayback();
            await this.network.actors.worldLoad;
            if (this.game !== game) return;

            const yaw = Math.trunc(scene.actorYaw);

            render.player.setUnrealScriptProperty("Rotation", [0, yaw, 0]);
            render.player.setUnrealScriptProperty("DesiredRotation", [0, yaw, 0]);
            render.player.setRotationYaw(yaw);
            input.startReplayCamera(scene);
            this.network.movement.cameraMode = scene.cameraMode;
            game.tickReplayPlayback(0);
            const vehicle = this.network.movement.vehicles.get(this.network.movement.getVehicleId());

            if (vehicle) await vehicle.actorReady;
            if (this.game !== game) return;

            this.replayLoading = false;
            this.network.ui.showWorld();
        } catch (error) {
            if (this.game !== game) throw error;
            const reason = await this.reportWorldEntryFailure("Unable to enter the replay world", error, () => this.stopReplayPlayback());
            throw new Error(reason, { cause: error });
        }
    }

    public requestReplayStop(): void {
        if (!this.game?.isPlayingReplay() || this.replayStopAt >= 0) return;
        if (this.replayLoading) { void this.stopReplayPlayback(); return; }

        const parent = this.network.getParent();

        this.replayStopAt = parent.getCurrentTime() + 1000;
        parent.getComponent("render").screenFadeOut(1000, [0, 0, 0, 255]);
    }

    public async stopReplayPlayback(): Promise<void> {
        const game = this.game;

        if (!game || !game.isPlayingReplay()) return;
        if (this.network.actors.inWorld) this.network.getParent().getComponent("render").player.setUnrealScriptProperty("bGetOnVehicle", false);
        this.network.leaveWorld();
        game.close();
        this.game = null;
        this.replayLoading = false;
        if (this.replayStopAt >= 0) this.network.getParent().getComponent("render").resetScreenFade();
        this.replayStopAt = -1;
        this.network.getParent().getComponent("input").endReplayCamera();
        await this.showLogin(this.loginUrl);
    }

    public startReplayRecording(): void {
        if (!this.network.actors.inWorld || this.game.isRecording()) return;
        const render = this.network.getParent().getComponent("render"), properties = this.network.getParent().getComponent("asset").playerController.scriptProperties;
        const file = new L2ReplayFile(), direction = render.camera.getWorldDirection(new Vector3());
        const time = (render.getEnvironment().getTimeSeconds() % (24 * 60 * 60) + (24 * 60 * 60)) % (24 * 60 * 60);
        const zoom = properties.get("CurZoomingDist") as number;
        const fixedCamera = properties.get("CurFixedDefaultCameraNo") as number;

        file.setScene({
            position: render.camera.position.toArray(),
            yaw: Math.trunc(Math.atan2(direction.y, direction.x) * 32768 / Math.PI),
            pitch: Math.trunc(Math.atan2(direction.z, Math.hypot(direction.x, direction.y)) * 32768 / Math.PI),
            zoom,
            desiredZoom: properties.get("DesiredZoomingDist") as number,
            hour: Math.floor(time / 3600),
            minute: Math.floor(time / 60) % 60,
            second: time % 60,
            duration: 0,
            cameraMode: properties.get("bCameraWalking") ? 1 : 0,
            firstPerson: fixedCamera === 1 ? 1 : 0,
            observerMode: this.network.movement.observation ? 1 : 0,
            actorYaw: render.player.getRotationYaw(),
            fixedCamera
        });
        file.arrUserIds = [...this.network.actors.objects.keys()];
        const player = render.player, object = this.network.actors.objects.get(this.network.actors.userId);
        const vehicle = this.network.movement.vehicles.get(this.network.movement.getVehicleId());
        const arrPackets: Uint8Array[] = [], opcodes = GamePackets.GameServerPacket_T;
        let local: Vector3 = null;

        if (object && vehicle && vehicle.actor) {
            const { x, y, z } = vehicle.actor.position;
            local = player.getBaseActor() === vehicle.actor
                ? vehicle.actor.getLocalLocation(new Vector3().fromArray(player.getUnrealScriptProperty("Location") as number[]), new Vector3())
                : vehicle.riders.get(object.objectId);

            arrPackets.push(new PacketWriter().c(opcodes.VehicleInfo).d(vehicle.objectId).d(x).d(y).d(z).d(vehicle.heading).toBytes());
            if (vehicle.destination) {
                const { x, y, z } = vehicle.destination;

                arrPackets.push(new PacketWriter().c(opcodes.VehicleDeparture).d(vehicle.objectId).d(vehicle.moveSpeed).d(vehicle.rotationSpeed).d(x).d(y).d(z).toBytes());
            }
            arrPackets.push(new PacketWriter().c(opcodes.GetOnVehicle).d(object.objectId).d(vehicle.objectId).d(local.x).d(local.y).d(local.z).toBytes());
        }
        if (object && object.waitType === GamePackets.WaitType_T.WT_SITTING) {
            const { x, y, z } = player.position;

            arrPackets.push(new PacketWriter().c(opcodes.ChangeWaitType).d(object.objectId).d(object.waitType).d(x).d(y).d(z).toBytes());
        } else if (object && object.waitType === GamePackets.WaitType_T.WT_STANDING) {
            const move = player.getComponent<PawnMovementComponent>("pawnMovement").getMoveDestination();

            if (move && (local ? move.vehicleId === vehicle.objectId : !move.vehicleId)) {
                const { objectId } = object, destination = move.position;
                const environment = player.getUnrealScriptProperty("Environment") as number;

                arrPackets.push(new PacketWriter().c(opcodes.ChangeMoveType).d(objectId).d(this.network.movement.isRunning ? 1 : 0).d(environment).toBytes());
                if (local) {
                    arrPackets.push(new PacketWriter().c(opcodes.MoveToLocationInVehicle).d(objectId).d(move.vehicleId).d(destination.x).d(destination.y).d(destination.z).d(local.x).d(local.y).d(local.z).toBytes());
                } else {
                    const { x, y, z } = player.position, targetId = this.network.getActorObjectId(move.actor);

                    arrPackets.push(new PacketWriter().c(opcodes.ValidateLocation).d(objectId).d(x).d(y).d(z).d(player.getRotationYaw()).toBytes());
                    if (targetId)
                        arrPackets.push(new PacketWriter().c(opcodes.MoveToPawn).d(objectId).d(targetId).d(move.offset).d(x).d(y).d(z).d(destination.x).d(destination.y).d(destination.z).toBytes());
                    else
                        arrPackets.push(new PacketWriter().c(opcodes.CharMoveToLocation).d(objectId).d(destination.x).d(destination.y).d(destination.z).d(x).d(y).d(z).toBytes());
                }
            }
        }
        this.game.startRecording(file, arrPackets);
        this.network.ui.setReplayRecording(true);
        this.network.ui.addSystemMessage(this.network.ui.getSystemMessage(SystemMessage_T.ReplayRecordingStarted), this.network.ui.getStrings().systemMessageColors[SystemMessage_T.ReplayRecordingStarted]);
    }

    public async stopReplayRecording(): Promise<void> {
        if (!this.game || !this.game.isRecording()) return;
        const file = this.game.stopRecording(), bytes = file.toBytes();
        this.network.ui.setReplayRecording(false);
        const name = await saveReplayFile(bytes);
        this.network.ui.addSystemMessage(this.network.ui.getSystemMessage(SystemMessage_T.ReplayFileStored).replace("$s1", name), this.network.ui.getStrings().systemMessageColors[SystemMessage_T.ReplayFileStored]);
    }

    public getReplayRecordingTime() { return this.game ? this.game.getRecordingTime() : null; }

    public async showLobby() {
        window.clearTimeout(this.loginTimer);
        const game = this.game, characters = this.characters, transfer = this.gmTransfer;
        const isTransferList = transfer && transfer.phase === GMTransferPhase_T.SelectServer;

        await this.lobby.enter(this.network.ui.getStrings().logonSpots);
        if (this.game !== game || this.characters !== characters) return;

        const target = this.returnTarget;
        if (target?.busy) {
            if (Date.now() >= target.expires) return this.cancelLogin();
            const slot = characters.findIndex(c => c.charId === target.charId && c.name === target.name && !c.isDeletionMarked && c.deleteSeconds <= 0);
            if (slot >= 0 && this.network.ui.getScreenCanvas().hasGlyphs(target.name)) return this.selectCharacter(slot);
            this.clearReturn(); // changed roster: never substitute the last played or first character
        }
        this.network.ui.showCharacters(characters);
        let lastUsed = characters.findIndex(character => character.isLastUsed);

        if (isTransferList) {
            lastUsed = -1;
            characters.slice(0, 7).forEach((character, index) => { if (character.isLastUsed && (character.deleteSeconds <= 0 || character.isDeletionMarked)) lastUsed = index; });
            transfer.selectedSlot = lastUsed;
        }
        // const asset = this.network.getParent().getComponent("asset");

        const loading = this.lobby.showSelect(characters, lastUsed);
        if (lastUsed >= 0) this.previewCharacter(lastUsed);
        if (isTransferList && this.gmTransfer === transfer && transfer.phase === GMTransferPhase_T.SelectServer) transfer.phase = GMTransferPhase_T.SelectCharacter;
        await loading;
    }
}

export default NetworkSession;
