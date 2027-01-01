// Mouse presses and touch releases can activate media. Listen in capture so the game
// controls consuming the gesture don't prevent audio from starting.
export function listenForAudioGesture(retry: () => void) {
    const handler = (event: Event) => {
        const pointerEvent = (event as PointerEvent).pointerType === "mouse" ? "pointerdown" : "pointerup";
        if (event.type === "keydown" || event.type === pointerEvent) retry();
    };
    const events = ["pointerdown", "pointerup", "keydown"];
    const options = { capture: true, passive: true };
    for (const type of events) window.addEventListener(type, handler, options);
    return () => { for (const type of events) window.removeEventListener(type, handler, options); };
}

export class MusicSource {
    public readonly element: HTMLMediaElement;
    public readonly buffer: Blob;
    public readonly path: string;
    public error: Error = null;
    public readonly ready: Promise<MusicSource | null>;
    public onended: () => void = null;
    public hasStarted = false;
    public isDisposed = false;

    protected readonly node: MediaElementAudioSourceNode;
    protected readonly uri: string;
    protected stopSignal: ConstantSourceNode = null;
    protected resolveReady: (source: MusicSource | null) => void = null;
    protected isConnected = false;
    private cancelRetry?: () => void;

    public get waitingForGesture(): boolean { return !!this.cancelRetry; }

    public constructor(node: MediaElementAudioSourceNode, path: string, buffer: Blob) {
        this.node = node;
        this.element = node.mediaElement;
        this.buffer = buffer;
        this.path = path;
        this.uri = URL.createObjectURL(buffer);

        this.ready = new Promise((resolve, reject) => {
            this.resolveReady = resolve;
            this.element.oncanplay = () => {
                this.element.oncanplay = null;
                this.resolveReady = null;
                resolve(this);
            };
            this.element.onerror = () => {
                const error = this.error = new Error(`Music stream '${this.path}' ${this.element.error.code}: ${this.element.error.message}`);
                const pending = !!this.resolveReady;
                this.resolveReady = null;
                this.finish();
                if (pending) reject(error);
                else throw error;
            };
        });

        this.element.onended = () => this.finish();
        this.element.preload = "auto";
        this.element.src = this.uri;
        this.element.load();
    }

    public connect(destination: AudioNode): void {
        this.node.connect(destination);
        this.isConnected = true;
    }

    public disconnect(): void {
        if (!this.isConnected) return;
        this.node.disconnect();
        this.isConnected = false;
    }

    public async start(): Promise<void> {
        this.hasStarted = true;
        try { await this.element.play(); }
        catch (error) {
            if (this.isDisposed) return;
            if (error?.name === "NotAllowedError") {
                if (this.stopSignal) return this.finish();
                // This track never played. Treating the refusal as "ended" would loop every tick.
                this.cancelRetry = listenForAudioGesture(() => {
                    this.cancelRetry();
                    this.cancelRetry = undefined;
                    void this.start().catch(reason => console.warn("Audio playback failed after user input", reason));
                });
                return;
            }
            this.finish();
            throw error;
        }
    }

    public resume(): void { // a call or a locked screen pauses the element without ending it
        if (!this.hasStarted || this.isDisposed || this.stopSignal || this.waitingForGesture || !this.element.paused || this.element.ended) return;
        void this.element.play().catch(() => {}); // the next touch tries again
    }

    public stop(time = 0): void {
        if (this.isDisposed) return;
        const context = this.node.context;
        if (!this.waitingForGesture && time > context.currentTime) {
            if (!this.stopSignal) {
                // Stops must follow the audio clock while game ticks are paused.
                const signal = this.stopSignal = context.createConstantSource();
                signal.offset.value = 0;
                signal.onended = () => this.finish();
                signal.connect(context.destination);
                signal.start();
            }
            this.stopSignal.stop(time);
            return;
        }
        this.finish();
    }

    protected finish(): void {
        if (this.isDisposed) return;
        const onended = this.onended;
        this.dispose();
        if (onended) onended();
    }

    public dispose(): void {
        if (this.isDisposed) return;
        this.isDisposed = true;
        this.cancelRetry?.();
        this.cancelRetry = undefined;
        this.onended = null;
        if (this.stopSignal) {
            this.stopSignal.onended = null;
            this.stopSignal.stop();
            this.stopSignal.disconnect();
            this.stopSignal = null;
        }
        this.element.oncanplay = null;
        this.element.onerror = null;
        this.element.onended = null;
        this.element.pause();
        this.element.removeAttribute("src");
        this.element.load();
        this.disconnect();
        URL.revokeObjectURL(this.uri);

        if (this.resolveReady) {
            const resolve = this.resolveReady;
            this.resolveReady = null;
            resolve(null);
        }
    }
}

export default MusicSource;
