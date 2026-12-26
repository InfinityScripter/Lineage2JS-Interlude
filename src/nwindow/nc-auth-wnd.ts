import NDomLayer, { NDOM_EDIT_TEXTURES, type NDomButton_T, type NDomEdit_T } from "./ndom";
import { FontType_T } from "./nwindow-canvas";
import { SKIN_SLOTS } from "./skin-textures";
import SystemMessage_T from "./system-message";
import SysString_T from "./sys-string";
import NWindowStyle from "./nwindow-style";
import { isTouchMode } from "../touch/touch-mode";
import { useRussian } from "../preferences";

const TEXT_COLOR = NWindowStyle.DEFAULT_COLOR;
const TEX_BACK = "L2UI_CH3.LoginWnd.logon_back";
const TEX_BUTTON = SKIN_SLOTS.bigButton;
const TEX_BUTTON_DOWN = SKIN_SLOTS.bigButtonDown;
const SEND_RESET_INTERVAL = 1000;

export class NCAuthWnd { // NCAuthWnd: 256x108, OnCreate 0x1009f230, paint 0x1009ea90.
    public static getTextures(): string[] { return [TEX_BACK, TEX_BUTTON, TEX_BUTTON_DOWN, `?${TEX_BUTTON}_over`, ...NDOM_EDIT_TEXTURES]; }

    public readonly element: HTMLFormElement;
    public onLogin: (account: string, password: string) => void = null;
    public onExit: () => void = null;
    public onCancel: () => void = null;
    public onError: (text: string) => void = null;

    protected readonly height: number;
    protected readonly layer: NDomLayer;
    protected readonly accountEdit: NDomEdit_T;
    protected readonly passwordEdit: NDomEdit_T;
    public readonly loginButton: NDomButton_T;
    protected readonly exitButton: NDomButton_T;
    protected readonly cancelButton: NDomButton_T;
    protected isSent = false;
    protected isBusy = false;

    public constructor(layer: NDomLayer, parent: HTMLElement) {
        const manager = layer.getManager();
        const id = manager.getSysString(SysString_T.AccountId), pwd = manager.getSysString(SysString_T.Password);

        this.layer = layer;
        this.element = document.createElement("form");
        const touch = isTouchMode();
        this.element.className = "ndom-window ndom-auth";
        this.element.method = "post";
        this.element.addEventListener("submit", event => {
            event.preventDefault();
            this.login();
        });
        this.height = touch ? 130 : 108;
        layer.place(this.element, 0, 0, 256, this.height);
        parent.appendChild(this.element);

        layer.tile(this.element, 0, 0, 256, this.height, 0, 0, 256, 108, TEX_BACK);
        layer.text(this.element, id, TEXT_COLOR, FontType_T.SMALL, 78 - layer.measureText(id), touch ? 19 : 23);
        layer.text(this.element, pwd, TEXT_COLOR, FontType_T.SMALL, 78 - layer.measureText(pwd), touch ? 58 : 45);

        this.accountEdit = layer.edit(this.element, 84, touch ? 8 : 20, touch ? 154 : 128, touch ? 36 : 17);
        this.passwordEdit = layer.edit(this.element, 84, touch ? 47 : 42, touch ? 154 : 128, touch ? 36 : 17, true);

        this.accountEdit.input.name = "username";
        this.accountEdit.input.autocomplete = "username";
        this.accountEdit.input.setAttribute("aria-label", id);
        this.passwordEdit.input.name = "password";
        this.passwordEdit.input.autocomplete = "current-password";
        this.passwordEdit.input.setAttribute("aria-label", pwd);

        // Phone login already uses the game socket. A synthetic form submission
        // also asks password providers to handle the same action before we log in.
        const submit = touch ? () => this.login() : () => this.element.requestSubmit();
        this.loginButton = layer.button(this.element, 31, touch ? 86 : 72, 96, touch ? 36 : 23, TEX_BUTTON, TEX_BUTTON_DOWN, null, manager.getSysString(SysString_T.LogIn), submit);
        this.exitButton = layer.button(this.element, 131, touch ? 86 : 72, 96, touch ? 36 : 23, TEX_BUTTON, TEX_BUTTON_DOWN, null, manager.getSysString(SysString_T.Exit), () => { if (this.onExit) this.onExit(); });

        if (touch) {
            // Keep the keyboard in place until mouseup has hit the same button.
            this.loginButton.addEventListener("mousedown", event => event.preventDefault());
            // Separate hit targets so releasing Cancel just after a timeout cannot navigate away.
            this.cancelButton = layer.button(this.element, 131, 86, 96, 36, TEX_BUTTON, TEX_BUTTON_DOWN, null, useRussian() ? "Отмена" : "Cancel", () => {
                if (!this.isBusy) return;
                this.isSent = false;
                this.onCancel?.();
            });
            this.cancelButton.hidden = true;
            this.accountEdit.input.enterKeyHint = "next";
            this.passwordEdit.input.enterKeyHint = "go";
        }

        [this.accountEdit, this.passwordEdit].forEach(edit => {
            edit.input.autocapitalize = "none";
            edit.input.setAttribute("autocorrect", "off");
            edit.input.addEventListener("keydown", event => { // Retail Tab links ID<->PW (0x1009f53b); Enter is notified by PW (0x100bf260).
                if (event.key === "Tab") {
                    event.preventDefault();
                    (edit === this.accountEdit ? this.passwordEdit : this.accountEdit).focus();
                } else if (event.key === "Enter" && !event.isComposing) {
                    event.preventDefault();
                    if (touch && event.repeat) return;
                    if (touch && edit === this.accountEdit) {
                        this.passwordEdit.focus();
                        return;
                    }
                    manager.playButtonSound(true);
                    submit();
                }
            });
        });

        window.setInterval(() => { this.isSent = false; }, SEND_RESET_INTERVAL); // Timer 0xaff12013 (0x1009f25d) clears the sent flag [+0x110] every 1000 ms.
    }

    public placeOnScreen(parentWidth: number, parentHeight: number) {
        // Leave space for half the form, a gap and the options menu (160 + 10 + 150 CSS pixels).
        let center = parentWidth * 0.5;
        if (isTouchMode()) center = Math.min(center, parentWidth - 34 - this.layer.toUI(320));
        this.layer.place(this.element, Math.trunc(center - 128), Math.trunc((parentHeight - this.height) * 0.5));
    }

    public setVisible(isVisible: boolean) {
        this.element.hidden = !isVisible;

        if (isVisible && !isTouchMode()) this.accountEdit.focus();
    }

    public setBusy(isBusy: boolean) {
        this.isBusy = isBusy;
        this.loginButton.setEnabled(!isBusy);
        if (this.cancelButton) {
            this.cancelButton.hidden = !isBusy;
            this.exitButton.hidden = isBusy;
            this.loginButton.setLabel(isBusy ? (useRussian() ? "Входим…" : "Signing in…") : this.layer.getManager().getSysString(SysString_T.LogIn));
        }
    }

    public clear() {
        this.accountEdit.setValue("");
        this.passwordEdit.setValue("");
    }

    public getAccount() { return this.accountEdit.getValue(); }
    public clearPassword() { this.passwordEdit.setValue(""); }

    protected login() { // OnLogin 0x1009e3d0 (mode 0).
        const account = this.accountEdit.getValue(), password = this.passwordEdit.getValue();
        const manager = this.layer.getManager();

        if (this.isBusy) return;

        if (!account) {
            if (this.onError) this.onError(manager.getSystemMessage(SystemMessage_T.EnterAccountId));
            return;
        }

        if (!password) {
            if (this.onError) this.onError(manager.getSystemMessage(SystemMessage_T.EnterPassword));
            return;
        }

        if (this.isSent) return;

        this.isSent = true;
        if (isTouchMode()) {
            this.accountEdit.input.blur();
            this.passwordEdit.input.blur();
        }

        if (this.onLogin) this.onLogin(account, password);
    }
}

export default NCAuthWnd;
