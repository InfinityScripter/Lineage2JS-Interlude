import { setHeldElement } from "./touch-mode";

const TAP_DISTANCE = 10;
const HOLD_TIME = 350;
const DOUBLE_TAP_TIME = 400;
const DOUBLE_TAP_DISTANCE = 28;
const WHEEL_STEP = 15;
const WHEEL_DECAY = 0.996;
const MIN_WHEEL_SPEED = 0.05;
const PINCH_STEP = 9;
const BUTTON_REACH = 12;
const SNAP_DISTANCE = 34; // from the centre of a shortcut slot
const WINDOW_POINTER = 1;
const CAMERA_POINTER = 2;

const TEXT_INPUT = "input, textarea, select, [contenteditable]";
const DRAG_HANDLE = ".ndom-button, .ndom-drag, [role='slider']"; // pressed at once: buttons, title bars, scroll thumbs, map

export type TouchTracker_T = { move: (x: number, y: number, time: number) => void, end: (x: number, y: number, isCancelled: boolean) => void | boolean };

export type TouchHost_T = {
    layer: HTMLElement;
    viewport: HTMLElement;
    getCameraSpeed: () => number;
    getModifiers: () => { ctrl: boolean, shift: boolean };
    findTarget: (x: number, y: number) => [number, number];
    tapName: (x: number, y: number) => boolean;
    releaseModifiers: () => void;
    beginWorldTap: () => void;
    getSlotBinding: (x: number, y: number, isAimed: boolean) => string;
    useSlot: () => void;
    setCameraHeld: (isHeld: boolean) => void;
    isEditing: () => boolean;
    startControl: (target: Element, x: number, y: number, started: number) => TouchTracker_T;
    zoom: (isCloser: boolean) => void;
};

type MouseInit_T = { button?: number, buttons?: number, detail?: number, relatedTarget?: EventTarget, deltaY?: number, pointerId?: number };

export class TouchInput { // Fingers become the mouse events of the desktop client, so every window and the world keep their own rules.
    protected readonly trackers = new Map<number, TouchTracker_T>();
    protected readonly camera = new Map<number, [number, number]>();
    protected cameraTap: number = null;
    protected pinchDistance = 0;
    protected stopRotation: () => void = null;
    protected readonly ghost = document.createElement("div");
    protected hovered: Element = null;
    protected dropSlot: Element = null;
    protected lastTap = { time: 0, x: 0, y: 0 };
    protected closedButton: { time: number, x: number, y: number, bounds: DOMRect } = null;
    protected stopScroll: () => void = null;

    public constructor(protected readonly host: TouchHost_T) {
        const options = { capture: true, passive: false };

        window.addEventListener("touchstart", event => this.onStart(event), options);
        window.addEventListener("touchmove", event => this.onMove(event), options);
        window.addEventListener("touchend", event => this.onEnd(event, false), options);
        window.addEventListener("touchcancel", event => this.onEnd(event, true), options);
        for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel", "pointerover", "pointerout"])
            window.addEventListener(type, (event: PointerEvent) => { if (event.isTrusted && event.pointerType === "touch" && this.isOwn(event.target as Element)) event.stopImmediatePropagation(); }, true);

        this.ghost.className = "touch-ghost";
        this.ghost.hidden = true;
        document.body.appendChild(this.ghost);
    }

    public cancelAll() {
        this.stopScroll?.();
        const active = [...this.trackers.values()];

        this.trackers.clear();
        for (const tracker of active) tracker.end(0, 0, true);
        this.leave();
        this.lastTap.time = 0;
        this.closedButton = null;
    }

    public tapWorld(x: number, y: number) {
        const target = this.host.viewport.querySelector("canvas") || this.host.viewport;

        this.blurInput();
        this.host.beginWorldTap();
        if (this.host.tapName(x, y)) {
            this.host.releaseModifiers();
            return;
        }

        [x, y] = this.host.findTarget(x, y);
        this.fire(target, "mousemove", x, y);
        this.fire(target, "mousedown", x, y, { buttons: 1, detail: 1 });
        this.fire(target, "mouseup", x, y, { detail: 1 });
        this.fire(target, "mouseout", x, y);
        this.host.releaseModifiers();
    }

    protected isOwn(target: Element) { return target instanceof Element && !target.closest(TEXT_INPUT) && !!target.closest(".ndom-layer, .touch-hud, viewport canvas"); }

    protected onStart(event: TouchEvent) {
        this.stopScroll?.();
        this.leave();

        for (const touch of event.changedTouches) {
            const target = touch.target as Element, x = touch.clientX, y = touch.clientY;

            if (!this.isOwn(target)) continue;

            if (event.cancelable) event.preventDefault();
            const closed = this.closedButton;

            // Block repeats anywhere on the vanished button, including a near miss at the edge.
            if (closed && event.timeStamp - closed.time < DOUBLE_TAP_TIME) {
                const { left, top, right, bottom } = closed.bounds;

                if (x >= left && x <= right && y >= top && y <= bottom || Math.hypot(x - closed.x, y - closed.y) < DOUBLE_TAP_DISTANCE) continue;
            }
            this.closedButton = null;
            if (this.host.isEditing() && !target.closest(".touch-editor") || target.closest(".touch-hud")) {
                this.lastTap.time = 0;
                this.trackers.set(touch.identifier, this.host.startControl(target, x, y, event.timeStamp));
            } else if (target.closest(".ndom-layer")) this.trackers.set(touch.identifier, this.startWindow(target, x, y));
            else this.trackers.set(touch.identifier, this.startWorld(touch.identifier, target, x, y));
        }
    }

    protected onMove(event: TouchEvent) {
        for (const touch of event.changedTouches) {
            const tracker = this.trackers.get(touch.identifier);

            if (!tracker) continue;

            if (event.cancelable) event.preventDefault();
            tracker.move(touch.clientX, touch.clientY, event.timeStamp);
        }

        if (this.camera.size === 2) {
            const steps = Math.trunc((this.getPinchDistance() - this.pinchDistance) / PINCH_STEP);
            this.pinchDistance += steps * PINCH_STEP;
            for (let i = 0; i < Math.abs(steps); i++) this.host.zoom(steps > 0);
        }
    }

    protected getPinchDistance() {
        const [first, second] = this.camera.values();
        return Math.hypot(first[0] - second[0], first[1] - second[1]);
    }

    protected onEnd(event: TouchEvent, isCancelled: boolean) {
        for (const touch of event.changedTouches) {
            const tracker = this.trackers.get(touch.identifier);

            if (!tracker) continue;

            if (event.cancelable) event.preventDefault();
            this.trackers.delete(touch.identifier);
            tracker.end(touch.clientX, touch.clientY, isCancelled);
        }
    }

    protected startWorld(id: number, target: Element, startX: number, startY: number): TouchTracker_T { // One finger turns the camera like the right mouse button, two fingers are the wheel.
        const startTime = performance.now(), speed = this.host.getCameraSpeed();
        let cameraX = startX, cameraY = startY;

        this.stopRotation?.();
        this.cameraTap = this.camera.size ? null : id; // A pinch cancels the tap of both fingers, including the stationary one.
        this.camera.set(id, [startX, startY]);
        if (this.camera.size === 2) this.pinchDistance = this.getPinchDistance();
        this.host.setCameraHeld(true);

        return {
            move: (x, y) => {
                const [lastX, lastY] = this.cameraTap === id ? [startX, startY] : this.camera.get(id);

                this.camera.set(id, [x, y]);
                if (this.cameraTap === id && Math.hypot(x - startX, y - startY) <= TAP_DISTANCE) return;

                this.cameraTap = null;
                if (this.camera.size > 1) return;

                if (!this.stopRotation) {
                    cameraX = lastX;
                    cameraY = lastY;
                    this.stopRotation = () => {
                        this.stopRotation = null;
                        this.fire(target, "pointerup", cameraX, cameraY, { button: 2, pointerId: CAMERA_POINTER });
                    };
                    this.fire(target, "pointerdown", cameraX, cameraY, { button: 2, buttons: 2, pointerId: CAMERA_POINTER });
                }
                cameraX += (x - lastX) * speed;
                cameraY += (y - lastY) * speed;
                this.fire(target, "pointermove", cameraX, cameraY, { button: -1, buttons: 2, pointerId: CAMERA_POINTER });
            },
            end: (x, y, isCancelled) => {
                this.stopRotation?.();
                this.camera.delete(id);
                if (this.camera.size === 2) this.pinchDistance = this.getPinchDistance();
                this.host.setCameraHeld(this.camera.size > 0);
                if (this.cameraTap === id && !isCancelled && Math.hypot(x - startX, y - startY) <= TAP_DISTANCE && performance.now() - startTime < HOLD_TIME * 2) this.tapWorld(startX, startY);
            }
        };
    }

    protected startWindow(element: Element, startX: number, startY: number): TouchTracker_T {
        const [target, x0, y0] = this.reachButton(element, startX, startY);

        // A near miss reaches a button even when the original touch landed on the window.
        const button = target.closest(".ndom-button, .ndom-link, .ndom-window button");
        const bounds = button?.getBoundingClientRect();
        const cell = target.closest(".ndom-inventory-item");
        const tracker = target.closest(DRAG_HANDLE) ? this.pressWindow(target, x0, y0) : this.waitWindow(target, x0, y0, cell, startX, startY);

        if (!button) return tracker;
        // A repaint can detach the original touch target. Its touchend then misses window.
        const detach = (event: TouchEvent) => { if (!cell.isConnected) this.onEnd(event, true); };
        cell?.addEventListener("touchend", detach);
        cell?.addEventListener("touchcancel", detach);
        return {
            move: tracker.move,
            end: (x, y, isCancelled) => {
                cell?.removeEventListener("touchend", detach);
                cell?.removeEventListener("touchcancel", detach);
                const tapped = tracker.end(x, y, isCancelled);
                // A busy frame may hold touchend for longer than the double-tap interval.
                // A service action replaces its page only after the server replies.
                if (!isCancelled && (!button.getClientRects().length || tapped && button.closest(".touch-board")))
                    this.closedButton = { time: performance.now(), x, y, bounds };
            }
        };
    }

    protected pressWindow(target: Element, startX: number, startY: number): TouchTracker_T {
        const offsetX = startX, offsetY = startY;
        let hasMoved = false;

        this.hover(target, startX, startY);
        this.press(target, startX, startY);

        return {
            move: (x, y) => {
                if (!hasMoved && Math.hypot(x - offsetX, y - offsetY) <= TAP_DISTANCE) return;

                hasMoved = true;
                this.drag(x, y);
            },
            end: (x, y, isCancelled) => {
                this.release(target, hasMoved ? x : startX, hasMoved ? y : startY, isCancelled);
                this.leave();
            }
        };
    }

    protected waitWindow(target: Element, startX: number, startY: number, cell: Element = null, touchX = startX, touchY = startY): TouchTracker_T {
        let mode: "wait" | "hold" | "drag" | "scroll" = "wait", wheel = 0, lastY = touchY, lastTime = performance.now(), speed = 0;
        // reachButton can aim at the middle of a wide label. Only finger travel counts as a swipe.
        const moved = (x: number, y: number) => Math.hypot(x - touchX, y - touchY) > TAP_DISTANCE;
        const slot = target.closest(".ndom-touch-press");
        const isEmpty = !!slot?.classList.contains("is-empty"); // An empty cell only turns the page.
        const getBinding = (isAimed: boolean) => slot && this.host.getSlotBinding(startX, startY, isAimed);
        const icon = getBinding(false), use = getBinding(true); // A drag moves the icon, only its use depends on the target.
        const changed = (isDrag: boolean) => {
            if (cell) return !cell.isConnected || !cell.contains(document.elementFromPoint(startX, startY));
            return isDrag ? icon !== getBinding(false) : use !== getBinding(true);
        };
        const list = target.closest<HTMLElement>(".atlas-list, .atlas-details, .shop-basket, .touch-board-list, .map-place-list");
        const grid = target.closest<HTMLElement>(".touch-shop-grid");
        const pane = list ?? grid;
        const scale = pane ? pane.getBoundingClientRect().height / pane.offsetHeight : 1;
        const rows = pane ? null : target.closest<HTMLElement>("[data-step]");
        const notch = rows ? Number(rows.dataset.step) * rows.getBoundingClientRect().height / rows.offsetHeight : WHEEL_STEP; // the rows keep up with the finger
        const hold = list || isEmpty ? 0 : window.setTimeout(() => {
            mode = "hold";
            navigator.vibrate?.(12);
            this.hover(target, startX, startY);
        }, HOLD_TIME);
        const scroll = (delta: number) => {
            // A synthetic wheel drives the old windows, but has no browser scroll action.
            if (list) {
                list.scrollTop += delta / (scale || 1);
                return;
            }
            for (wheel += delta / (scale || 1); Math.abs(wheel) >= notch; wheel -= Math.sign(wheel) * notch) this.fire(target, "wheel", startX, startY, { deltaY: Math.sign(wheel) * 120 });
        };

        if (!isEmpty) slot?.classList.add("is-pressed");

        return {
            move: (x, y, time) => {
                const isFar = moved(x, y);

                // A long press shows item details. Moving from there scrolls the shop,
                // since adding to the cart already has its own button on a phone.
                if (isFar && (mode === "wait" || mode === "hold" && grid)) {
                    if (mode === "hold") this.leave();
                    window.clearTimeout(hold);
                    slot?.classList.remove("is-pressed");
                    mode = "scroll";
                } else if (mode === "hold" && isFar) {
                    if (changed(true)) return;
                    mode = "drag";
                    this.leave();
                    this.press(target, startX, startY);
                }

                if (mode === "scroll") {
                    speed = (lastY - y) / Math.max(1, time - lastTime);
                    scroll(lastY - y);
                    lastY = y;
                    lastTime = time;
                } else if (mode === "drag") this.drag(x, y);
            },
            end: (x, y, isCancelled) => {
                window.clearTimeout(hold);
                slot?.classList.remove("is-pressed");
                if (isEmpty || mode !== "scroll" && changed(mode === "drag")) isCancelled = true;
                // A short flick can arrive as just touchstart and touchend.
                if ((mode === "wait" || mode === "hold") && moved(x, y)) isCancelled = true;

                if (mode === "drag") {
                    this.release(target, x, y, isCancelled);
                    this.hovered = document.elementFromPoint(x, y); // no finger is left over the place of the drop
                    this.leave();
                }
                else if (!isCancelled && (mode === "wait" || mode === "hold" && !slot && !cell && target.closest(".ndom-link, [role='checkbox']"))) { // a slow press on a link is still a press
                    this.leave();
                    this.tap(target, startX, startY);
                    return true;
                }
                else if (mode === "hold" && !isCancelled && slot) this.rightClick(target, startX, startY); // auto soul shots on the shortcut bar
                else if (mode === "scroll" && !isCancelled && !slot && performance.now() - lastTime < 100) this.coast(scroll, speed);
                return false;
            }
        };
    }

    protected coast(scroll: (delta: number) => void, speed: number) {
        let frame = 0, last = performance.now();
        const tick = (now: number) => {
            const elapsed = now - last;

            last = now;
            scroll(speed * elapsed);
            speed *= WHEEL_DECAY ** elapsed;
            if (Math.abs(speed) < MIN_WHEEL_SPEED) this.stopScroll = null;
            else frame = requestAnimationFrame(tick);
        };

        frame = requestAnimationFrame(tick);
        this.stopScroll = () => { cancelAnimationFrame(frame); this.stopScroll = null; };
    }

    protected reachButton(target: Element, x: number, y: number): [Element, number, number] { // The original close boxes are 15 px, a finger is not.
        const wnd = target.closest(".ndom-window");

        if (!wnd || target.closest("button, .ndom-button, .ndom-link, .ndom-inventory-item, .ndom-touch-press, [role='combobox']")) return [target, x, y];

        let owner = wnd;

        while (owner.parentElement && !owner.parentElement.matches(".ndom-layer, .ndom-console")) owner = owner.parentElement;

        let nearest: Element = null, reach = BUTTON_REACH, place: [number, number] = [x, y];

        for (const button of owner.querySelectorAll(".ndom-button, .ndom-link, [role='checkbox']")) {
            const rect = button.getBoundingClientRect();

            if (!rect.width) continue;

            const left = Math.max(rect.left, Math.min(rect.right, x)), top = Math.max(rect.top, Math.min(rect.bottom, y)), distance = Math.hypot(left - x, top - y);

            if (distance >= reach || button.closest("[hidden]")) continue;

            reach = distance;
            nearest = button;
            place = [rect.left + rect.width / 2, rect.top + rect.height / 2];
        }

        return nearest ? [nearest, ...place] : [target, x, y];
    }

    protected tap(target: Element, x: number, y: number) {
        const detail = this.countTap(x, y);

        if (target.closest(".ndom-touch-press")) this.host.useSlot();
        this.press(target, x, y, detail);
        this.release(target, x, y, false, detail);
        this.host.releaseModifiers();
    }

    protected countTap(x: number, y: number) {
        const now = performance.now(), last = this.lastTap, isDouble = last.time > 0 && now - last.time < DOUBLE_TAP_TIME && Math.hypot(x - last.x, y - last.y) < DOUBLE_TAP_DISTANCE;

        this.lastTap = { time: isDouble ? 0 : now, x, y };

        return isDouble ? 2 : 1;
    }

    protected press(target: Element, x: number, y: number, detail = 1) {
        this.fire(target, "pointerdown", x, y, { buttons: 1 });
        if (!this.fire(target, "mousedown", x, y, { buttons: 1, detail })) return;

        this.blurInput();
    }

    protected snap(x: number, y: number): [number, number] { // A dragged item falls into the nearest shortcut slot, a finger hides the exact place.
        if (this.ghost.hidden || document.elementFromPoint(x, y)?.closest(".ndom-window:not(.ndom-shortcuts-touch)")) return [x, y];

        let nearest: [number, number] = [x, y], reach = SNAP_DISTANCE;

        for (const slot of this.host.layer.querySelectorAll(".ndom-touch-press")) {
            const rect = slot.getBoundingClientRect(), slotX = rect.left + rect.width / 2, slotY = rect.top + rect.height / 2, distance = Math.hypot(slotX - x, slotY - y);

            if (!rect.width || distance >= reach) continue;

            reach = distance;
            nearest = [slotX, slotY];
        }

        return nearest;
    }

    protected markDrop(slot: Element) {
        if (this.dropSlot === slot) return;

        this.dropSlot?.classList.remove("is-drop");
        slot?.classList.add("is-drop");
        this.dropSlot = slot;
    }

    protected drag(fingerX: number, fingerY: number) {
        const [x, y] = this.snap(fingerX, fingerY), target = document.elementFromPoint(x, y) || document.documentElement;

        this.markDrop(this.ghost.hidden ? null : target.closest(".ndom-touch-press"));

        this.fire(target, "pointermove", x, y, { button: -1, buttons: 1 });
        this.fire(target, "mousemove", x, y, { buttons: 1 });

        const image = /url\(("|')?(.*?)\1\)/.exec(document.documentElement.style.cursor); // the client drags items as a mouse cursor picture

        this.ghost.hidden = !image;
        if (!image) return;

        this.ghost.style.backgroundImage = image[0];
        this.ghost.style.transform = `translate(${fingerX}px, ${fingerY}px)`;
    }

    protected release(source: Element, x: number, y: number, isCancelled: boolean, detail = 1) {
        [x, y] = this.snap(x, y);
        this.ghost.hidden = true;
        this.markDrop(null);

        if (isCancelled) {
            this.fire(source.isConnected ? source : document.documentElement, "pointercancel", x, y);
            return;
        }

        const target = document.elementFromPoint(x, y) || document.documentElement;

        this.fire(target, "pointerup", x, y);
        this.fire(target, "mouseup", x, y, { detail });
        if (!source.isConnected || !source.contains(target) && !target.contains(source)) return;

        this.fire(source, "click", x, y, { detail });
        if (detail === 2) this.fire(source, "dblclick", x, y, { detail });
    }

    protected rightClick(target: Element, x: number, y: number) {
        this.leave();
        this.fire(target, "pointerdown", x, y, { button: 2, buttons: 2 });
        this.fire(target, "mousedown", x, y, { button: 2, buttons: 2, detail: 1 });
        this.fire(target, "pointerup", x, y, { button: 2 });
        this.fire(target, "mouseup", x, y, { button: 2, detail: 1 });
        this.fire(target, "contextmenu", x, y, { button: 2 });
    }

    protected hover(target: Element, x: number, y: number) {
        const path: Element[] = [];

        for (let element = target; element && element !== document.body; element = element.parentElement) path.push(element);

        this.leave();
        this.hovered = target;
        setHeldElement(target);
        this.fire(target, "mouseover", x, y);
        for (const element of path.reverse()) this.fire(element, "mouseenter", x, y);
        this.fire(target, "pointermove", x, y, { button: -1 });
        this.fire(target, "mousemove", x, y);
    }

    protected leave() {
        const target = this.hovered;

        if (!target) return;

        this.hovered = null;
        setHeldElement(null);
        this.fire(target, "mouseout", -1, -1, { relatedTarget: document.body });
        for (let element = target; element && element !== document.body; element = element.parentElement) this.fire(element, "mouseleave", -1, -1, { relatedTarget: document.body });
    }

    protected blurInput() {
        const input = document.activeElement;

        if (input instanceof HTMLElement && input.matches(TEXT_INPUT)) input.blur();
    }

    protected fire(target: Element, type: string, x: number, y: number, { button = 0, buttons = 0, detail = 0, relatedTarget = null, deltaY = 0, pointerId = WINDOW_POINTER }: MouseInit_T = {}) {
        const { ctrl, shift } = this.host.getModifiers();
        const bubbles = type !== "mouseenter" && type !== "mouseleave";
        const init = { bubbles, cancelable: bubbles, composed: true, view: window, clientX: x, clientY: y, screenX: x, screenY: y, button, buttons, detail, relatedTarget, ctrlKey: ctrl, shiftKey: shift };

        if (type === "wheel") {
            const event = new WheelEvent(type, { ...init, deltaY });

            // Legacy grids count 120-unit notches in the opposite direction. A synthetic
            // wheelDelta can be zero or a copy of deltaY, depending on the browser.
            Object.defineProperty(event, "wheelDelta", { value: -Math.sign(deltaY) * 120 });
            return target.dispatchEvent(event);
        }
        if (type.startsWith("pointer")) return target.dispatchEvent(new PointerEvent(type, { ...init, pointerId, pointerType: "mouse", isPrimary: true }));

        return target.dispatchEvent(new MouseEvent(type, init));
    }
}

export default TouchInput;
