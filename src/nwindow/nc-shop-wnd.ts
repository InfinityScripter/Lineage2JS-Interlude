import { CrystalGrade_T, ItemConsumeType_T, ItemEtcType_T, type ItemInfo_T, ItemWeaponType_T } from "../assets/decode-worker/decode-protocol";
import { ItemTooltipContext_T } from "./nc-inventory-wnd";
import NCFrameCtrl from "./nc-frame-ctrl";
import NDomLayer, { NDOM_SCROLL_TEXTURES, type NDomButton_T, type NDomScrollPane_T } from "./ndom";
import { FontType_T } from "./nwindow-canvas";
import type { ShopItem_T } from "../network/game-packets";
import { SKIN_SLOTS } from "./skin-textures";
import SysString_T from "./sys-string";
import NCItemSearch from "./nc-item-search";
import NWindowStyle from "./nwindow-style";
import { isTouchMode } from "../touch/touch-mode";
import { useRussian } from "../preferences";
import { createEnchantLabel, isEnchanted } from "./enchant-label";

const TEX_BACK = "L2UI_CH3.StoreWnd.Store1_back";
const TEX_SELECTED = "L2UI.NWindow.item_click";
const TEX_UP = "L2UI_CH3.Button.UpButton";
const TEX_DOWN = "L2UI_CH3.Button.DownButton";
const TEX_BUTTON = SKIN_SLOTS.button;
const TEX_BUTTON_DOWN = SKIN_SLOTS.buttonDown;
const TEX_DEFAULT_ICON = "NWindow.BlackTexture"; // NWindow 0x10103a3e: an item whose icon did not load gets this one

type ShopDrag_T = { side: number, item: ShopItem_T, isDragging: boolean };

export class NCShopWnd {
    public static getTextures() { return [TEX_BACK, TEX_SELECTED, TEX_UP, TEX_DOWN, TEX_BUTTON, TEX_BUTTON_DOWN, TEX_DEFAULT_ICON, ...NCFrameCtrl.getTextures(), ...NCItemSearch.getTextures(), ...NDOM_SCROLL_TEXTURES]; }
    public readonly element: HTMLDivElement;
    public onMove: (side: number, item: ShopItem_T, isPointer: boolean, isDrag: boolean) => void = null;
    public onConfirm: (isSell: boolean, items: ShopItem_T[]) => void = null;
    public onSelect: () => void = null;
    public onFocusDialog: () => void = null;
    public onHide: () => void = null;
    public onClose: () => void = null;
    public onTooltip: (item: ShopItem_T, button: HTMLElement, isDetailed: boolean, context: ItemTooltipContext_T) => void = null;
    public onHideTooltip: () => void = null;
    protected readonly lists: NDomScrollPane_T[] = [];
    protected readonly selected: ShopItem_T[] = [null, null];
    protected readonly pressed = [-1, -1];
    protected readonly hoveredIndices = [-1, -1];
    protected readonly doubleClicked = [false, false];
    protected heldSide = -1;
    protected hoveredSide = -1;
    protected hoveredIndex = -1;
    protected readonly labels: HTMLDivElement[] = [];
    protected readonly total: HTMLDivElement;
    protected readonly money: HTMLDivElement;
    protected readonly caption: HTMLDivElement;
    protected readonly okButton: NDomButton_T;
    protected readonly cancelButton: NDomButton_T;
    protected capacity = 160;
    protected isStore = false;
    protected items: ShopItem_T[][] = [[], []];
    protected isSell = false;
    protected drag: ShopDrag_T = null;
    protected generation = 0;
    protected readonly search: NCItemSearch;
    private readonly ru = useRussian();
    private readonly receipt: HTMLElement;
    private readonly selection = document.createElement("div");
    private readonly move = document.createElement("button");
    private readonly back = document.createElement("button");
    private readonly basket = document.createElement("div");
    private readonly balance = document.createElement("div");
    private weapon: ItemInfo_T;
    private receiptSide = 0;

    public constructor(protected readonly layer: NDomLayer, protected readonly isPreview = false) {
        this.element = layer.createWindow(0, 0, 256, 401);
        this.element.hidden = true;
        layer.tile(this.element, 0, 20, 256, 381, 0, 0, 256, 381, TEX_BACK);
        this.caption = NCFrameCtrl.createDOM(layer, this.element, 256, layer.getManager().getSysString(isPreview ? SysString_T.TryingOn : SysString_T.Store), false, () => this.setVisible(false), () => { if (this.onClose) this.onClose(); });
        this.labels.push(
            layer.text(this.element, "", NWindowStyle.DEFAULT_COLOR, FontType_T.SMALL, 11, 32),
            layer.text(this.element, "", NWindowStyle.DEFAULT_COLOR, FontType_T.SMALL, 11, 198),
            layer.text(this.element, "", NWindowStyle.DEFAULT_COLOR, FontType_T.SMALL, 0, 331)
        );
        const adena = layer.getManager().getSysString(SysString_T.Adena);

        layer.text(this.element, adena, NWindowStyle.DEFAULT_COLOR, FontType_T.SMALL, 156 - layer.measureText(adena), 350);
        this.total = layer.text(this.element, "", NWindowStyle.DEFAULT_COLOR, FontType_T.SMALL, 247, 331);
        this.money = layer.text(this.element, "", NWindowStyle.DEFAULT_COLOR, FontType_T.SMALL, 247, 350);
        for (const amount of [this.total, this.money]) {
            amount.style.pointerEvents = "auto";
            layer.tooltip(this.element, amount, () => layer.getManager().getAdenaText(Number(amount.dataset.value)));
        }
        [48, 215].forEach((y, side) => {
            const rows = side ? 3 : 4;
            const list = layer.scrollPane(this.element, 9, y, 239, rows * 35 - 1, 35);

            list.tabIndex = -1;
            list.style.outline = "none";
            this.lists.push(list);
            list.addEventListener("wheel", event => {
                event.stopImmediatePropagation();
                const delta = typeof (event as any).wheelDelta === "number" ? Math.trunc((event as any).wheelDelta / 120) : -Math.sign(event.deltaY);

                list.setScroll(list.getScroll() - delta * 35);
            }, true);
            list.addEventListener("mousemove", event => {
                if (list.content.contains(event.target as Node) || event.target === list)
                    this.hoverItem(side, this.getItemIndex(side, event), event.buttons);
            });
            list.addEventListener("mousedown", event => {
                if (event.button !== 0 && event.button !== 2) return;
                if (event.target !== list && !list.content.contains(event.target as Node)) return;

                event.preventDefault();
                list.focus();
                if (event.button !== 0) return;
                const index = this.getItemIndex(side, event), item = this.items[side][index];

                this.pressed[side] = index;
                if (this.receipt && !this.isSell) this.showSelection(side);
                this.heldSide = side;
                if (event.detail > 0 && event.detail % 2 === 0 && item && item === this.selected[side]) {
                    this.doubleClicked[side] = true;
                    this.endDrag();
                    if (this.onMove) this.onMove(side, item, true, false);
                    return;
                }
                this.hoveredIndices[side] = index;
                this.hoveredSide = side;
                this.hoveredIndex = index;
                if (!item) {
                    if (this.onHideTooltip) this.onHideTooltip();
                    return;
                }
                this.selected[side] = item;
                this.paintSelection(side);
                if (this.doubleClicked[side]) this.doubleClicked[side] = false;
                else {
                    this.drag = { side, item, isDragging: false };
                    if (this.onSelect) this.onSelect();
                    layer.getManager().playPickupSound();
                }
                if (this.onTooltip) this.onTooltip(item, list.content.children[index] as HTMLElement, true, this.getTooltipContext(side));
                if (this.onFocusDialog) this.onFocusDialog();
            });
        });
        layer.button(this.element, 112, 194, 15, 15, TEX_UP, TEX_UP, null, null, () => this.moveSelected(1));
        layer.button(this.element, 130, 194, 15, 15, TEX_DOWN, TEX_DOWN, null, null, () => this.moveSelected(0));
        this.okButton = layer.button(this.element, 51, 372, 76, 23, TEX_BUTTON, TEX_BUTTON_DOWN, null, layer.getManager().getSysString(SysString_T.OK), () => {
            if (this.onConfirm) this.onConfirm(this.isSell, this.items[1]);
        });
        this.cancelButton = layer.button(this.element, 131, 372, 76, 23, TEX_BUTTON, TEX_BUTTON_DOWN, null, layer.getManager().getSysString(SysString_T.Cancel), () => this.setVisible(false));
        if (new.target === NCShopWnd && !isPreview && isTouchMode()) {
            this.receipt = document.createElement("aside");
            this.receipt.className = "shop-receipt";
            const actions = document.createElement("div");
            actions.className = "shop-actions";
            actions.addEventListener("mousedown", event => event.preventDefault());
            this.move.type = this.back.type = "button";
            this.back.textContent = this.ru ? "К подбору" : "Back";
            actions.append(this.back, this.move);
            this.basket.className = "shop-basket";
            this.balance.setAttribute("aria-live", "polite");
            this.receipt.append(this.selection, actions, this.basket, this.balance);
            this.element.insertBefore(this.receipt, this.okButton);
            this.okButton.classList.add("shop-action");
            this.cancelButton.classList.add("shop-action");
        }
        window.addEventListener("mousemove", event => {
            if (!(event.buttons & 1)) this.heldSide = -1;
            if (this.heldSide >= 0 && document.activeElement === this.lists[this.heldSide]) this.hoveredIndices[this.heldSide] = this.getItemIndex(this.heldSide, event);
            if (!this.drag) return;
            if (!(event.buttons & 1) || !this.isVisible()) { this.endDrag(); return; }
            if (document.activeElement !== this.lists[this.drag.side]) return;
            if (this.drag.isDragging) return;

            this.drag.isDragging = true;
            this.layer.getManager().setCursor(`url(${layer.getWrapUrl(this.getIcon(this.drag.item))}) 16 16, default`);
            document.documentElement.classList.add("ndom-item-drag");
        }, true);
        window.addEventListener("mouseup", event => {
            if (event.button === 0) this.heldSide = -1;
            if (event.button !== 0 || !this.drag) return;

            const drag = this.drag;

            this.endDrag();
            if (this.isVisible() && document.activeElement === this.lists[drag.side]) this.dropItem(drag.side, drag.item, event);
        }, true);
        window.addEventListener("blur", () => this.endDrag());
        window.addEventListener("pointercancel", () => this.endDrag());
        this.search = new NCItemSearch(layer, this.element, [this.lists[0]], () => {
            this.endDrag();
            this.pressed.fill(-1);
            this.selected.forEach((item, side) => {
                if (!item) return;
                this.selected[side] = null;
                this.paintSelection(side);
            });
            if (this.receipt && !this.isSell) this.showSelection(0);
            this.hoveredIndices.fill(-1);
            this.heldSide = this.hoveredSide = this.hoveredIndex = -1;
            if (this.onHideTooltip) this.onHideTooltip();
        });
        layer.place(this.search.button, 124, 20, 67, 28);
    }

    public placeOnScreen(_width: number, height: number) { this.layer.place(this.element, 0, Math.trunc(height * 0.5 - 252)); }
    public isVisible() { return !this.element.hidden; }
    public isSellMode() { return this.isSell; }
    public isPreviewMode() { return this.isPreview; }
    public isStoreMode() { return this.isStore; }
    public getGrid(side: number) { return this.lists[side]; }
    public getItems(side: number) { return this.items[side]; }
    public getPressedItem(side: number) { return this.items[side][this.pressed[side]]; }
    public setVisible(visible: boolean) {
        if (!visible) this.reset();
        this.element.hidden = !visible;
        if (!visible && this.onHide) this.onHide();
    }
    public reset() {
        this.search.close(false);
        this.generation++;
        this.endDrag();
        this.items = [[], []];
        this.selected.fill(null);
        this.pressed.fill(-1);
        this.hoveredIndices.fill(-1);
        this.heldSide = this.hoveredSide = this.hoveredIndex = -1;
        this.lists.forEach(list => { list.content.replaceChildren(); list.setContentHeight(0); });
        this.drawAmount(this.money, "0", 350);
        this.drawTotal();
        if (this.onHideTooltip) this.onHideTooltip();
    }

    public async show(isSell: boolean, money: number, items: ShopItem_T[], selectedItems: ShopItem_T[] = []) {
        this.setVisible(false);
        this.setVisible(true);
        this.isSell = isSell;
        if (this.receipt) {
            this.receipt.hidden = isSell;
            for (const list of this.lists) list.classList.toggle("touch-shop-grid", !isSell);
            this.element.style.width = isSell ? "256px" : "500px";
            this.okButton.setLabel(isSell ? this.layer.getManager().getSysString(SysString_T.OK) : this.ru ? "Купить" : "Buy");
            this.layer.place(this.okButton, isSell ? 51 : 281, isSell ? 372 : 358);
            this.layer.place(this.cancelButton, isSell ? 131 : 399, isSell ? 372 : 358);
            this.cancelButton.setLabel(isSell ? this.layer.getManager().getSysString(SysString_T.Cancel) : this.ru ? "Отмена" : "Cancel");
            this.okButton.setEnabled(true);
        }
        this.items = [items.slice(0, this.capacity).map(item => ({ ...item })), selectedItems.slice(0, this.capacity).map(item => ({ ...item }))];
        const strings = this.layer.getManager();

        const labels = this.getLabelIds();

        labels.forEach((id, index) => this.layer.renderText(this.labels[index], strings.getSysString(id), NWindowStyle.DEFAULT_COLOR));
        this.layer.place(this.labels[2], 156 - this.layer.measureText(strings.getSysString(labels[2])), 331);
        this.drawAmount(this.money, String(money), 350);
        this.drawTotal();
        await this.paintItems();
    }

    public transfer(side: number, item: ShopItem_T, count: number) {
        const source = this.items[side], destination = this.getDestinationItems(side);

        if (!source.includes(item) || count <= 0) return;

        const consumeType = this.layer.getManager().strings.itemInfos[item.itemId].consumeType;
        const isStackable = consumeType >= ItemConsumeType_T.Charge && consumeType <= ItemConsumeType_T.Asset;
        count = this.getTransferCount(item, count);
        if (!isStackable) count = 1;
        if (!(side === 1 && !this.isSell && !this.isPreview && !this.isStore)) {
            const existing = isStackable ? destination.find(entry => entry.itemId === item.itemId) : null;

            if (existing) existing.count += count;
            else if (destination.length < this.capacity) destination.push({ ...item, count });
        }
        if (this.isSell || this.isPreview || this.isStore || side === 1) {
            if (isStackable && item.count > count) item.count -= count;
            else source.splice(source.indexOf(item), 1);
        }
        this.selected[side] = null;
        this.pressed[side] = -1;
        if (this.onHideTooltip) this.onHideTooltip();
        this.drawTotal();
        void this.paintItems();
    }

    protected getTransferCount(item: ShopItem_T, count: number) { return this.isSell || this.isStore ? Math.min(count, item.count) : count; }
    protected getDestinationItems(side: number) { return this.items[1 - side]; }
    protected dropItem(side: number, item: ShopItem_T, event: MouseEvent) {
        const target = document.elementFromPoint(event.clientX, event.clientY), list = this.lists[1 - side];

        if (!target || !(list.content.contains(target) || target === list && (list.children[1] as HTMLElement).hidden)) return;
        if (this.onMove) this.onMove(side, item, true, true);
    }
    protected moveSelected(side: number) {
        const item = this.getPressedItem(side);
        if (item && this.onMove) this.onMove(side, item, false, false);
    }
    protected getLabelIds() { return this.isPreview ? [SysString_T.TryOnList, SysString_T.SelectionList, SysString_T.Cost] : [this.isSell ? SysString_T.Inventory : SysString_T.ItemsOnSale, this.isSell ? SysString_T.ItemsOnSale : SysString_T.ItemsToBuy, this.isSell ? SysString_T.SellListPrice : SysString_T.BuyListPrice]; }
    protected showsEnchant() { return true; }
    protected getTooltipContext(side: number): ItemTooltipContext_T { return this.isStore ? ItemTooltipContext_T.None : this.isSell ? ItemTooltipContext_T.UnitPrice : side ? ItemTooltipContext_T.Price : ItemTooltipContext_T.HideEnchant | ItemTooltipContext_T.HideCount | ItemTooltipContext_T.Price; }
    protected getIcon(item: ShopItem_T) {
        const icon = this.layer.getManager().strings.itemIcons[item.itemId];

        return icon && this.layer.hasTexture(icon) ? icon : TEX_DEFAULT_ICON;
    }
    protected hoverItem(side: number, index: number, buttons: number) {
        if ((buttons & 1) && (this.heldSide !== side || document.activeElement !== this.lists[side])) index = this.hoveredIndices[side];
        else this.hoveredIndices[side] = index;

        if (this.hoveredSide === side && this.hoveredIndex === index) return;

        this.hoveredSide = side;
        this.hoveredIndex = index;
        const item = this.items[side][index], button = this.lists[side].content.children[index] as HTMLElement;

        if (item && this.onTooltip) this.onTooltip(item, button, item === this.selected[side], this.getTooltipContext(side));
        else if (this.onHideTooltip) this.onHideTooltip();
    }
    protected endDrag() {
        if (!this.drag) return;

        this.drag = null;
        this.layer.getManager().setCursor("");
        document.documentElement.classList.remove("ndom-item-drag");
    }
    protected getItemIndex(side: number, event: MouseEvent) {
        const list = this.lists[side], rect = list.getBoundingClientRect();
        const x = this.layer.toUI(event.clientX - rect.left), y = this.layer.toUI(event.clientY - rect.top);

        const rows = Math.ceil(parseFloat(list.style.height) / 35);

        if (x < 0 || x > 222 || y < 0 || y > rows * 35) return -1;

        const index = (list.getScroll() / 35 + Math.min(rows - 1, Math.trunc(y / 35))) * 6 + Math.min(5, Math.trunc(x / 37));

        if (index >= list.content.children.length) return -1;

        return side === 0 ? this.search.getIndex(0, index) : index;
    }
    protected paintSelection(side: number) {
        this.lists[side].content.querySelectorAll<HTMLElement>("[data-selected]").forEach((frame, index) => frame.hidden = this.items[side][index] !== this.selected[side]);
    }
    public async paintItems(scrollSide = -1) {
        const generation = ++this.generation, strings = this.layer.getManager().strings;

        await this.layer.loadTextures([...new Set(this.items.flat().map(item => strings.itemIcons[item.itemId]).filter(path => !!path).map(path => `?${path}`))]);
        if (generation !== this.generation) return;

        this.lists.forEach((list, side) => {
            list.content.replaceChildren();
            const rows = Math.ceil(parseFloat(list.style.height) / 35);
            const rowCount = Math.ceil(this.items[side].length / 6);
            const scroll = rowCount >= rows ? Math.min(list.getScroll(), (rowCount - rows) * 35) : list.getScroll();

            if (scrollSide < 0 || scrollSide === side) {
                list.setContentHeight(rows * 35 - 1 + Math.max(0, rowCount - rows) * 35);
                list.setScroll(scroll, false);
            }
            this.items[side].forEach((item, index) => {
                const button = document.createElement("button");

                button.type = "button";
                button.tabIndex = -1;
                button.draggable = false;
                button.className = "ndom-inventory-item";
                button.dataset.objectId = String(item.objectId);
                button.dataset.itemId = String(item.itemId);
                button.setAttribute("aria-label", strings.itemNames[item.itemId]);
                this.layer.place(button, index % 6 * 37, Math.trunc(index / 6) * 35, index % 6 === 5 ? 38 : 37, 35);
                const frame = this.layer.tile(button, 0, 0, 34, 34, 0, 0, 34, 34, TEX_SELECTED);

                frame.dataset.selected = "";
                frame.hidden = item !== this.selected[side];
                this.layer.tile(button, 1, 1, 32, 32, 0, 0, 32, 32, this.getIcon(item));
                if (this.showsEnchant() && isEnchanted(item)) createEnchantLabel(this.layer, button, item.enchantLevel);
                else if (!this.isSell && !this.isPreview && !this.isStore && side === 0 && item.count > 0) this.layer.text(button, String(item.count), NWindowStyle.RED_COLOR, FontType_T.SMALL, 1, 1);
                button.addEventListener("mouseenter", event => this.hoverItem(side, index, event.buttons));
                button.addEventListener("mouseleave", () => {
                    if (this.hoveredSide !== side) return;

                    this.hoveredSide = this.hoveredIndex = -1;
                    if (this.onHideTooltip) this.onHideTooltip();
                });
                list.content.appendChild(button);
            });
            if (side === this.hoveredSide) {
                const item = this.items[side][this.hoveredIndex], button = list.content.children[this.hoveredIndex] as HTMLElement;

                if (item && this.onTooltip) this.onTooltip(item, button, item === this.selected[side], this.getTooltipContext(side));
            }
        });
        if (this.receipt && !this.isSell) this.markSupplies();
        this.search.refresh();
    }
    protected drawTotal() {
        let total = 0n;

        for (const item of this.items[1]) total = BigInt.asIntN(64, total + BigInt(item.price) * BigInt(item.count));
        this.drawAmount(this.total, total.toString(), 331);
        if (!this.receipt || this.isSell) return;

        this.showSelection(0);
        const names = this.layer.getManager().strings.itemNames;
        this.basket.textContent = this.items[1].map(item => item.count + " × " + names[item.itemId]).join("\n") || (this.ru ? "Корзина пуста" : "Cart is empty");
        const missing = total - BigInt(this.money.dataset.value);
        this.balance.textContent = this.ru
            ? "Итого   " + total.toLocaleString("ru") + " аден" + (missing > 0n ? "\nНе хватает " + missing.toLocaleString("ru") : "")
            : "Total   " + total.toLocaleString("en") + " Adena" + (missing > 0n ? "\nShort by " + missing.toLocaleString("en") : "");
        this.balance.classList.toggle("shortfall", missing > 0n);
        this.okButton.setEnabled(this.items[1].length > 0 && missing <= 0n && total >= 0n);
    }

    public setWeapon(weapon: ItemInfo_T) {
        if (!this.receipt || this.weapon === weapon) return;
        this.weapon = weapon;
        if (!this.isVisible() || this.isSell) return;
        this.markSupplies();
        this.showSelection(this.receiptSide);
    }

    private supply(itemId: number) {
        const info = this.layer.getManager().strings.itemInfos[itemId];
        if (info?.templateClass !== "etc") return null;
        // Standard shots all share the generic Etc type. The item table supplies the grade.
        const arrow = info.etcType === ItemEtcType_T.Arrow;
        const physical = itemId === 1835 || (itemId >= 1463 && itemId <= 1467);
        const blessed = itemId >= 3947 && itemId <= 3952;
        const magic = (itemId >= 2509 && itemId <= 2514) || blessed;
        if (!arrow && !physical && !magic) return null;
        const supported = arrow ? this.weapon?.weaponType === ItemWeaponType_T.Bow :
            (physical ? this.weapon?.soulshots : this.weapon?.spiritshots) > 0;
        const label = this.ru ? (arrow ? "Лук" : physical ? "Удар" : blessed ? "Магия+" : "Магия")
            : (arrow ? "Bow" : physical ? "Attack" : blessed ? "Magic+" : "Magic");
        return { grade: info.crystalType, arrow, fits: supported && this.weapon.crystalType === info.crystalType, label,
            name: arrow ? (this.ru ? "Стрелы" : "Arrows") : physical ? "Soulshot" : blessed ? "Blessed" : "Spiritshot" };
    }

    private markSupplies() {
        const buttons = this.lists[0].content.children;
        this.items[0].forEach((item, index) => {
            buttons[index]?.classList.toggle("fits-weapon", !!this.supply(item.itemId)?.fits);
        });
    }

    private selectSupply(item: ShopItem_T | null) {
        const index = this.items[0].indexOf(item);
        if (this.isSell || (item && (index < 0 || !this.supply(item.itemId)?.fits))) return;
        this.search.close(false);
        this.onSelect?.();
        this.onHideTooltip?.();
        this.pressed[0] = index;
        this.selected[0] = item;
        if (item) this.lists[0].setScroll(Math.floor(index / 6) * 35);
        this.paintSelection(0);
        this.showSelection(0);
    }

    private showSelection(side: number) {
        this.receiptSide = side;
        const item = this.getPressedItem(side);
        const grade = (rank: CrystalGrade_T) => rank === CrystalGrade_T.None ? "NG" : CrystalGrade_T[rank];
        const current = this.weapon && grade(this.weapon.crystalType);
        const ru = this.ru, perItem = ru ? " аден за шт." : " Adena each";
        const matches = this.search.isOpen() ? [] : this.items[0].filter(entry => this.supply(entry.itemId)?.fits);
        const quickPick = matches.length > 0 && matches.length <= 4;
        let text = ru ? "Нажми на товар сверху или на покупку внизу" : "Tap an item above or a cart item below";

        if (item) {
            text = this.layer.getManager().strings.itemNames[item.itemId] + "\n" + item.price.toLocaleString(ru ? "ru" : "en") + perItem;
            const ammo = this.supply(item.itemId);
            if (ammo) {
                if (ammo.fits) text += "\n✓ " + ammo.label + " " + current;
                else if (ammo.arrow) text += ru ? "\nНужен лук " + grade(ammo.grade) : "\nRequires a " + grade(ammo.grade) + " bow";
                else if (!current) text += ru ? "\nСверь ранг оружия" : "\nCheck weapon grade";
                else if (ammo.grade !== this.weapon.crystalType) text += ru ? "\nДля оружия нужен " + current : "\nWeapon needs " + current + " shots";
                else text += ru ? "\nОружие не подходит" : "\nIncompatible weapon";
            }
        } else if (!this.search.isOpen() && this.items[0].some(entry => this.supply(entry.itemId))) {
            text = ru ? (current ? "Оружие " + current + " · ✓ подходит" : "Сверь ранг оружия") + "\nУдары — Soulshot\nМагия — Spiritshot"
                : (current ? "Weapon " + current + " · ✓ compatible" : "Check weapon grade") + "\nAttacks · Soulshot\nSpells · Spiritshot";
        }
        this.selection.className = !item && quickPick ? "shop-choices" : "";
        this.selection.textContent = !item && quickPick ? "" : text;
        if (!item && quickPick) {
            const title = document.createElement("span");
            title.textContent = (ru ? "Оружие " : "Weapon ") + current + " ·" + perItem;
            this.selection.append(title);
            for (const match of matches) {
                const button = document.createElement("button"), ammo = this.supply(match.itemId);
                button.type = "button";
                button.textContent = ammo.label + " · " + match.price.toLocaleString(ru ? "ru" : "en") + "\n" + ammo.name;
                button.addEventListener("mousedown", event => event.preventDefault());
                button.onclick = () => this.selectSupply(match);
                this.selection.append(button);
            }
        }
        this.back.hidden = !item || !quickPick || side !== 0;
        this.back.onclick = () => this.selectSupply(null);
        this.move.disabled = !item;
        this.move.textContent = side ? (ru ? "Убрать из корзины" : "Remove from cart") : (ru ? "Добавить" : "Add to cart");
        this.move.onclick = () => this.moveSelected(side);
    }
    protected drawAmount(element: HTMLDivElement, value: string, y: number) {
        const text = value.replace(/(.)(?=(.{3})+$)/g, "$1,");

        element.dataset.value = value;
        this.layer.renderText(element, text, NWindowStyle.DEFAULT_COLOR);
        this.layer.place(element, 247 - this.layer.measureText(text), y);
    }
}

export default NCShopWnd;
