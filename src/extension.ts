// SPDX-License-Identifier: GPL-3.0-or-later

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GnomeDesktop from 'gi://GnomeDesktop';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {Extension, gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {CLOCKS_KEY, loadClocks, type ClockConfig} from './lib/clockConfig.js';
import {
    formatPanelClock,
    formatPopoverDetails,
    type ClockFormatOptions,
    type PanelClockParts,
    type PopoverClockDetails,
} from './lib/clockFormatter.js';
import {loadTimezoneCatalog} from './lib/timezones.js';

class AdditionalTimezoneIndicator extends PanelMenu.Button {
    static {
        GObject.registerClass(this);
    }

    private _placeLabel: St.Label;
    private _timeLabel: St.Label;
    private _dayBadgeLabel: St.Label;

    private _popoverTitleLabel: St.Label;
    private _popoverTimeLabel: St.Label;
    private _popoverDateLabel: St.Label;
    private _popoverMetaLabel: St.Label;

    private _menuOpenSignalId: number | null = null;
    private _onOpenCallback: () => void;

    constructor(onOpenPreferences: () => void, onMenuOpened: () => void) {
        super(0.5, _('Additional Timezone Clock'), false);

        this._onOpenCallback = onMenuOpened;

        const panelBox = new St.BoxLayout({
            style_class: 'atc-panel-box',
            y_align: Clutter.ActorAlign.CENTER,
        });

        this._placeLabel = new St.Label({
            style_class: 'atc-place-label',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._timeLabel = new St.Label({
            style_class: 'atc-time-label',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._dayBadgeLabel = new St.Label({
            style_class: 'atc-day-badge',
            y_align: Clutter.ActorAlign.CENTER,
        });

        panelBox.add_child(this._placeLabel);
        panelBox.add_child(this._timeLabel);
        panelBox.add_child(this._dayBadgeLabel);
        this.add_child(panelBox);

        const infoItem = new PopupMenu.PopupBaseMenuItem({
            reactive: false,
            can_focus: false,
            style_class: 'atc-popover-item',
        });

        const infoBox = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'atc-popover-box',
            x_expand: true,
        });

        this._popoverTitleLabel = new St.Label({
            style_class: 'atc-popover-title',
            x_expand: true,
        });
        this._popoverTimeLabel = new St.Label({
            style_class: 'atc-popover-time',
            x_expand: true,
        });
        this._popoverDateLabel = new St.Label({
            style_class: 'atc-popover-date',
            x_expand: true,
        });
        this._popoverMetaLabel = new St.Label({
            style_class: 'atc-popover-meta',
            x_expand: true,
        });

        infoBox.add_child(this._popoverTitleLabel);
        infoBox.add_child(this._popoverTimeLabel);
        infoBox.add_child(this._popoverDateLabel);
        infoBox.add_child(this._popoverMetaLabel);
        infoItem.add_child(infoBox);

        const menu = this.menu as PopupMenu.PopupMenu;
        menu.addMenuItem(infoItem);
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        const prefsItem = new PopupMenu.PopupMenuItem(_('Preferences…'));
        prefsItem.connect('activate', () => {
            onOpenPreferences();
        });
        menu.addMenuItem(prefsItem);

        this._menuOpenSignalId = menu.connect('open-state-changed', (_menu, isOpen: boolean) => {
            if (isOpen)
                this._onOpenCallback();
        });
    }

    updatePanel(parts: PanelClockParts): void {
        const hasLabel = parts.label.length > 0;
        this._placeLabel.text = parts.label;
        this._placeLabel.visible = hasLabel;

        this._timeLabel.text = parts.time;

        const hasBadge = parts.dayBadge.length > 0;
        this._dayBadgeLabel.text = parts.dayBadge;
        this._dayBadgeLabel.visible = hasBadge;

        this.accessible_name = parts.fullText;
    }

    updatePopover(details: PopoverClockDetails): void {
        this._popoverTitleLabel.text = details.title;
        this._popoverTimeLabel.text = details.time;
        this._popoverDateLabel.text = details.date;
        this._popoverMetaLabel.text = details.meta;
    }

    isPopoverOpen(): boolean {
        return (this.menu as PopupMenu.PopupMenu).isOpen;
    }

    override destroy(): void {
        if (this._menuOpenSignalId !== null) {
            (this.menu as PopupMenu.PopupMenu).disconnect(this._menuOpenSignalId);
            this._menuOpenSignalId = null;
        }
        super.destroy();
    }
}

export default class AdditionalTimezoneClockExtension extends Extension {
    private _settings: Gio.Settings | null = null;
    private _interfaceSettings: Gio.Settings | null = null;
    private _wallClock: GnomeDesktop.WallClock | null = null;

    // _indicators[i] always displays _clocks[i].
    private _clocks: ClockConfig[] = [];
    private _indicators: AdditionalTimezoneIndicator[] = [];

    private _settingsSignalId: number | null = null;
    private _interfaceSignalId: number | null = null;
    private _wallClockSignalId: number | null = null;
    private _timeoutId: number | null = null;
    private _cancellable: Gio.Cancellable | null = null;

    override enable(): void {
        this._cancellable = new Gio.Cancellable();
        this._settings = this.getSettings();
        this._interfaceSettings = new Gio.Settings({
            schema_id: 'org.gnome.desktop.interface',
        });
        this._wallClock = new GnomeDesktop.WallClock();

        this._settingsSignalId = this._settings.connect(`changed::${CLOCKS_KEY}`, () => {
            this._onClocksChanged();
        });

        this._interfaceSignalId = this._interfaceSettings.connect('changed::clock-format', () => {
            this._refresh();
        });

        this._wallClockSignalId = this._wallClock.connect('notify::clock', () => {
            this._refresh();
            this._scheduleNextTick();
        });

        this._clocks = loadClocks(this._settings);
        this._addIndicators();
        this._refresh();
        this._scheduleNextTick();

        loadTimezoneCatalog(this._cancellable)
            .then(() => {
                this._refresh();
            })
            .catch(() => {
                // Ignore cancellation on disable; fallback city labels remain available.
            });
    }

    override disable(): void {
        if (this._cancellable) {
            this._cancellable.cancel();
            this._cancellable = null;
        }

        if (this._timeoutId !== null) {
            GLib.Source.remove(this._timeoutId);
            this._timeoutId = null;
        }

        if (this._wallClock && this._wallClockSignalId !== null) {
            this._wallClock.disconnect(this._wallClockSignalId);
            this._wallClockSignalId = null;
        }
        this._wallClock = null;

        if (this._interfaceSettings && this._interfaceSignalId !== null) {
            this._interfaceSettings.disconnect(this._interfaceSignalId);
            this._interfaceSignalId = null;
        }
        this._interfaceSettings = null;

        if (this._settings && this._settingsSignalId !== null) {
            this._settings.disconnect(this._settingsSignalId);
            this._settingsSignalId = null;
        }
        this._settings = null;

        this._destroyIndicators();
        this._clocks = [];
    }

    private _onClocksChanged(): void {
        if (!this._settings)
            return;

        const previousPositions = this._clocks.map(clock => clock.position).join();
        this._clocks = loadClocks(this._settings);

        // Only adding, removing, or repositioning clocks affects the panel layout.
        if (this._clocks.map(clock => clock.position).join() !== previousPositions) {
            this._destroyIndicators();
            this._addIndicators();
        }

        this._refresh();
        this._scheduleNextTick();
    }

    private _getClockOptions(clock: ClockConfig): ClockFormatOptions {
        const systemClockFormat =
            this._interfaceSettings?.get_string('clock-format') === '12h' ? '12h' : '24h';
        return {...clock, systemClockFormat};
    }

    private _getDateMenuIndex(): number {
        const dateMenu = Main.panel.statusArea['dateMenu'] as PanelMenu.Button | undefined;
        const centerBox = (Main.panel as unknown as {_centerBox?: St.BoxLayout})._centerBox;

        if (dateMenu?.container && centerBox)
            return centerBox.get_children().indexOf(dateMenu.container);

        return -1;
    }

    private _addIndicators(): void {
        const dateMenuIndex = this._getDateMenuIndex();
        const leftCount = this._clocks.filter(clock => clock.position === 'left').length;

        // Insert left clocks first, so that right clocks can be placed after the
        // default clock's final index. Both sides keep the configured order.
        let nextLeftIndex = Math.max(0, dateMenuIndex);
        let nextRightIndex = dateMenuIndex + leftCount + 1;

        const addAt = (index: number, insertIndex: number): void => {
            const indicator: AdditionalTimezoneIndicator = new AdditionalTimezoneIndicator(
                () => this.openPreferences(),
                () => this._refreshPopover(indicator),
            );
            this._indicators[index] = indicator;
            Main.panel.addToStatusArea(`${this.uuid}-${index}`, indicator, insertIndex, 'center');
        };

        this._clocks.forEach((clock, index) => {
            if (clock.position === 'left')
                addAt(index, nextLeftIndex++);
        });
        this._clocks.forEach((clock, index) => {
            if (clock.position === 'right')
                addAt(index, dateMenuIndex === -1 ? -1 : nextRightIndex++);
        });
    }

    private _destroyIndicators(): void {
        for (const indicator of this._indicators)
            indicator.destroy();
        this._indicators = [];
    }

    private _refresh(): void {
        const now = GLib.DateTime.new_now_local();

        this._indicators.forEach((indicator, index) => {
            const options = this._getClockOptions(this._clocks[index]);
            indicator.updatePanel(formatPanelClock(options, now));
            if (indicator.isPopoverOpen())
                indicator.updatePopover(formatPopoverDetails(options, now));
        });
    }

    private _refreshPopover(indicator: AdditionalTimezoneIndicator): void {
        const clock = this._clocks[this._indicators.indexOf(indicator)];
        if (!clock)
            return;

        const now = GLib.DateTime.new_now_local();
        indicator.updatePopover(formatPopoverDetails(this._getClockOptions(clock), now));
    }

    private _scheduleNextTick(): void {
        if (this._timeoutId !== null) {
            GLib.Source.remove(this._timeoutId);
            this._timeoutId = null;
        }

        if (this._clocks.length === 0)
            return;

        const showSeconds = this._clocks.some(clock => clock.showSeconds);
        const now = GLib.DateTime.new_now_local();
        const delaySeconds = showSeconds ? 1 : Math.max(1, 60 - now.get_second());

        this._timeoutId = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT,
            delaySeconds,
            () => {
                this._timeoutId = null;
                this._refresh();
                this._scheduleNextTick();
                return GLib.SOURCE_REMOVE;
            },
        );
    }
}
