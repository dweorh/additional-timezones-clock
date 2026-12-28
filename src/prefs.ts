// SPDX-License-Identifier: GPL-3.0-or-later

import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk';
import Pango from 'gi://Pango';

import {
    ExtensionPreferences,
    gettext as _,
} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {
    CLOCKS_KEY,
    createClock,
    LABEL_MODE_VALUES,
    loadClocks,
    moveClock,
    POSITION_VALUES,
    saveClocks,
    TIME_FORMAT_VALUES,
    type ClockConfig,
} from './lib/clockConfig.js';
import {
    formatPanelClock,
    formatTimeString,
    getEffectiveTimeFormat,
    toTargetDateTime,
    type ClockFormatOptions,
    type TimeFormatMode,
} from './lib/clockFormatter.js';
import {
    findTimezoneEntry,
    formatUtcOffset,
    loadTimezoneCatalog,
    type TimezoneEntry,
} from './lib/timezones.js';

class TimezoneRowItem extends GObject.Object {
    static {
        GObject.registerClass(this);
    }

    readonly entry: TimezoneEntry;
    readonly searchBlob: string;
    readonly currentOffset: string;

    constructor(entry: TimezoneEntry, nowLocal: GLib.DateTime) {
        super();
        this.entry = entry;
        const targetNow = toTargetDateTime(nowLocal, entry.id);
        this.currentOffset = formatUtcOffset(targetNow.get_utc_offset());
        const abbr = targetNow.get_timezone_abbreviation() ?? '';
        this.searchBlob = `${entry.searchText} ${abbr.toLowerCase()} ${this.currentOffset.toLowerCase()}`;
    }
}

interface RowWidgets {
    titleLabel: Gtk.Label;
    subtitleLabel: Gtk.Label;
    timeLabel: Gtk.Label;
    offsetLabel: Gtk.Label;
    checkIcon: Gtk.Image;
}

function presentTimezonePicker(
    parentWindow: Adw.PreferencesWindow,
    catalog: TimezoneEntry[],
    selectedTimezoneId: string | null,
    effectiveFormat: '12h' | '24h',
    onSelect: (tzId: string) => void,
): void {
    const dialog = new Adw.Dialog({
        title: _('Select Timezone'),
        content_width: 500,
        content_height: 600,
    });

    const toolbarView = new Adw.ToolbarView();
    const headerBar = new Adw.HeaderBar();
    toolbarView.add_top_bar(headerBar);

    const searchEntry = new Gtk.SearchEntry({
        placeholder_text: _('Search country, city, region, or timezone…'),
        hexpand: true,
        margin_start: 12,
        margin_end: 12,
        margin_top: 6,
        margin_bottom: 10,
    });
    toolbarView.add_top_bar(searchEntry);

    const nowLocal = GLib.DateTime.new_now_local();
    const listStore = new Gio.ListStore({item_type: TimezoneRowItem.$gtype});
    for (const entry of catalog)
        listStore.append(new TimezoneRowItem(entry, nowLocal));

    let searchTerms: string[] = [];
    const customFilter = Gtk.CustomFilter.new((obj: GObject.Object) => {
        if (searchTerms.length === 0)
            return true;
        const item = obj as TimezoneRowItem;
        return searchTerms.every(term => item.searchBlob.includes(term));
    });

    const filterModel = new Gtk.FilterListModel({
        model: listStore,
        filter: customFilter,
    });

    const selectionModel = new Gtk.NoSelection({model: filterModel});

    const factory = new Gtk.SignalListItemFactory();
    const rowWidgetMap = new WeakMap<Gtk.ListItem, RowWidgets>();

    factory.connect('setup', (_factory, listItemObj) => {
        const listItem = listItemObj as Gtk.ListItem;

        const rowBox = new Gtk.Box({
            orientation: Gtk.Orientation.HORIZONTAL,
            spacing: 12,
            margin_start: 12,
            margin_end: 12,
            margin_top: 8,
            margin_bottom: 8,
        });

        const leftBox = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            spacing: 2,
            hexpand: true,
            valign: Gtk.Align.CENTER,
        });

        const titleLabel = new Gtk.Label({
            xalign: 0,
            ellipsize: Pango.EllipsizeMode.END,
            css_classes: ['heading'],
        });

        const subtitleLabel = new Gtk.Label({
            xalign: 0,
            ellipsize: Pango.EllipsizeMode.END,
            css_classes: ['dim-label', 'caption'],
        });

        leftBox.append(titleLabel);
        leftBox.append(subtitleLabel);

        const rightBox = new Gtk.Box({
            orientation: Gtk.Orientation.HORIZONTAL,
            spacing: 10,
            valign: Gtk.Align.CENTER,
        });

        const timeMetaBox = new Gtk.Box({
            orientation: Gtk.Orientation.VERTICAL,
            spacing: 2,
            valign: Gtk.Align.CENTER,
        });

        const timeLabel = new Gtk.Label({
            xalign: 1,
            css_classes: ['numeric'],
        });

        const offsetLabel = new Gtk.Label({
            xalign: 1,
            css_classes: ['dim-label', 'caption', 'numeric'],
        });

        timeMetaBox.append(timeLabel);
        timeMetaBox.append(offsetLabel);

        const checkIcon = new Gtk.Image({
            icon_name: 'object-select-symbolic',
            valign: Gtk.Align.CENTER,
        });

        rightBox.append(timeMetaBox);
        rightBox.append(checkIcon);

        rowBox.append(leftBox);
        rowBox.append(rightBox);

        listItem.set_child(rowBox);
        rowWidgetMap.set(listItem, {
            titleLabel,
            subtitleLabel,
            timeLabel,
            offsetLabel,
            checkIcon,
        });
    });

    factory.connect('bind', (_factory, listItemObj) => {
        const listItem = listItemObj as Gtk.ListItem;
        const item = listItem.get_item() as TimezoneRowItem | null;
        const widgets = rowWidgetMap.get(listItem);
        if (!item || !widgets)
            return;

        const {entry} = item;
        const countryText = entry.countries.slice(0, 3).join(', ');
        widgets.titleLabel.label = countryText
            ? `${entry.city} — ${countryText}`
            : entry.city;

        const subtitleParts = [entry.regionNote, entry.id].filter(s => s.length > 0);
        widgets.subtitleLabel.label = subtitleParts.join(' · ');

        const currentNow = toTargetDateTime(GLib.DateTime.new_now_local(), entry.id);
        widgets.timeLabel.label = formatTimeString(currentNow, effectiveFormat, false);
        widgets.offsetLabel.label = item.currentOffset;
        widgets.checkIcon.visible = entry.id === selectedTimezoneId;
    });

    const listView = new Gtk.ListView({
        model: selectionModel,
        factory,
        single_click_activate: true,
        css_classes: ['navigation-sidebar'],
    });

    listView.connect('activate', (_view, position: number) => {
        const item = filterModel.get_item(position) as TimezoneRowItem | null;
        if (!item)
            return;
        onSelect(item.entry.id);
        dialog.close();
    });

    const scrolledWindow = new Gtk.ScrolledWindow({
        hscrollbar_policy: Gtk.PolicyType.NEVER,
        vexpand: true,
        child: listView,
    });

    const emptyPage = new Adw.StatusPage({
        icon_name: 'edit-find-symbolic',
        title: _('No Matching Timezones'),
        description: _('Try searching by country name, city, region, or UTC offset.'),
    });

    const stack = new Gtk.Stack();
    stack.add_named(scrolledWindow, 'list');
    stack.add_named(emptyPage, 'empty');
    stack.set_visible_child_name('list');

    toolbarView.set_content(stack);
    dialog.set_child(toolbarView);

    const updateEmptyState = (): void => {
        stack.set_visible_child_name(
            filterModel.get_n_items() > 0 ? 'list' : 'empty',
        );
    };

    searchEntry.connect('search-changed', () => {
        searchTerms = searchEntry.text
            .trim()
            .toLowerCase()
            .split(/\s+/)
            .filter(term => term.length > 0);
        customFilter.changed(Gtk.FilterChange.DIFFERENT);
        updateEmptyState();
    });

    searchEntry.connect('activate', () => {
        if (filterModel.get_n_items() > 0) {
            const firstItem = filterModel.get_item(0) as TimezoneRowItem | null;
            if (firstItem) {
                onSelect(firstItem.entry.id);
                dialog.close();
            }
        }
    });

    dialog.present(parentWindow);
    searchEntry.grab_focus();
}

interface ClockRow {
    row: Adw.ExpanderRow;
    refresh: (options: ClockFormatOptions, now: GLib.DateTime) => void;
}

interface ClockRowActions {
    /** Opens the timezone picker for this clock. */
    pickTimezone: () => void;
    update: (changes: Partial<ClockConfig>) => void;
    /** Null when the clock cannot be moved or removed in that way. */
    moveUp: (() => void) | null;
    moveDown: (() => void) | null;
    remove: (() => void) | null;
}

function createComboRow<T>(
    title: string,
    labels: string[],
    values: T[],
    selected: T,
    onSelect: (value: T) => void,
): Adw.ComboRow {
    const row = new Adw.ComboRow({title, model: Gtk.StringList.new(labels)});
    row.selected = Math.max(0, values.indexOf(selected));
    row.connect('notify::selected', () => onSelect(values[row.selected] ?? values[0]));
    return row;
}

function createSwitchRow(
    title: string,
    subtitle: string,
    active: boolean,
    onToggle: (active: boolean) => void,
): Adw.SwitchRow {
    const row = new Adw.SwitchRow({title, subtitle, active});
    row.connect('notify::active', () => onToggle(row.active));
    return row;
}

function createIconButton(
    iconName: string,
    tooltip: string,
    onClick: (() => void) | null,
): Gtk.Button {
    const button = new Gtk.Button({
        icon_name: iconName,
        tooltip_text: tooltip,
        valign: Gtk.Align.CENTER,
        css_classes: ['flat'],
        sensitive: onClick !== null,
    });
    if (onClick)
        button.connect('clicked', onClick);
    return button;
}

function createClockRow(clock: ClockConfig, actions: ClockRowActions): ClockRow {
    const row = new Adw.ExpanderRow({use_markup: false});
    // Adw.ExpanderRow places each new suffix before the previous ones.
    row.add_suffix(createIconButton('user-trash-symbolic', _('Remove Clock'), actions.remove));
    row.add_suffix(createIconButton('go-down-symbolic', _('Move Down'), actions.moveDown));
    row.add_suffix(createIconButton('go-up-symbolic', _('Move Up'), actions.moveUp));

    const timezoneRow = new Adw.ActionRow({
        title: _('Timezone'),
        activatable: true,
        use_markup: false,
    });
    timezoneRow.add_suffix(new Gtk.Image({
        icon_name: 'go-next-symbolic',
        valign: Gtk.Align.CENTER,
    }));
    timezoneRow.connect('activated', () => actions.pickTimezone());
    row.add_row(timezoneRow);

    row.add_row(createComboRow(
        _('Position'),
        [_('Left of default clock'), _('Right of default clock')],
        POSITION_VALUES,
        clock.position,
        position => actions.update({position}),
    ));

    row.add_row(createSwitchRow(
        _('Show Place or Timezone Label'),
        _('Display a label alongside the time (e.g. New York 04:30 AM)'),
        clock.showLabel,
        showLabel => actions.update({showLabel}),
    ));

    const labelModeRow = createComboRow(
        _('Label Style'),
        [
            _('City name (e.g. New York)'),
            _('Timezone abbreviation (e.g. EST)'),
            _('Custom text'),
        ],
        LABEL_MODE_VALUES,
        clock.labelMode,
        labelMode => actions.update({labelMode}),
    );
    row.add_row(labelModeRow);

    const customLabelRow = new Adw.EntryRow({
        title: _('Custom Label'),
        text: clock.customLabel,
    });
    customLabelRow.connect('changed', () => actions.update({customLabel: customLabelRow.text}));
    row.add_row(customLabelRow);

    row.add_row(createComboRow<TimeFormatMode>(
        _('Time Format'),
        [_('Follow System'), _('12-hour (AM/PM)'), _('24-hour')],
        TIME_FORMAT_VALUES,
        clock.timeFormat,
        timeFormat => actions.update({timeFormat}),
    ));

    row.add_row(createSwitchRow(
        _('Show Seconds'),
        '',
        clock.showSeconds,
        showSeconds => actions.update({showSeconds}),
    ));

    row.add_row(createSwitchRow(
        _('Show Day Difference Badge'),
        _('Append +1d or -1d when the timezone is on a different date'),
        clock.showDayOffset,
        showDayOffset => actions.update({showDayOffset}),
    ));

    const refresh = (options: ClockFormatOptions, now: GLib.DateTime): void => {
        const entry = findTimezoneEntry(options.timezoneId);
        const targetNow = toTargetDateTime(now, options.timezoneId);
        const offset = formatUtcOffset(targetNow.get_utc_offset());
        const countrySummary = entry.countries.slice(0, 2).join(', ');

        row.title = formatPanelClock(options, now).fullText;
        row.subtitle = `${entry.id} (${offset})`;
        timezoneRow.subtitle = countrySummary
            ? `${entry.city}, ${countrySummary} · ${entry.id} (${offset})`
            : `${entry.id} (${offset})`;

        labelModeRow.sensitive = options.showLabel;
        customLabelRow.visible = options.showLabel && options.labelMode === 'custom';
    };

    return {row, refresh};
}

export default class AdditionalTimezoneClockPreferences extends ExtensionPreferences {
    override async fillPreferencesWindow(window: Adw.PreferencesWindow): Promise<void> {
        const cancellable = new Gio.Cancellable();
        const catalog = await loadTimezoneCatalog(cancellable);

        const settings = this.getSettings();
        const interfaceSettings = new Gio.Settings({
            schema_id: 'org.gnome.desktop.interface',
        });

        // clockRows[i] always edits clocks[i].
        let clocks = loadClocks(settings);
        let clockRows: ClockRow[] = [];

        const page = new Adw.PreferencesPage({
            title: _('Clocks'),
            icon_name: 'preferences-system-time-symbolic',
        });
        window.add(page);

        // 1. Live Preview Group
        const previewGroup = new Adw.PreferencesGroup({
            title: _('Top Bar Preview'),
        });
        page.add(previewGroup);

        const previewLabel = new Gtk.Label({
            css_classes: ['title-4', 'numeric'],
            justify: Gtk.Justification.CENTER,
            wrap: true,
            hexpand: true,
            margin_top: 14,
            margin_bottom: 14,
            margin_start: 16,
            margin_end: 16,
        });
        const previewFrame = new Gtk.Box({css_classes: ['card']});
        previewFrame.append(previewLabel);
        previewGroup.add(previewFrame);

        // 2. Clock List Group
        const addButton = new Gtk.Button({
            valign: Gtk.Align.CENTER,
            css_classes: ['flat'],
            child: new Adw.ButtonContent({
                icon_name: 'list-add-symbolic',
                label: _('Add Clock'),
            }),
        });
        const clocksGroup = new Adw.PreferencesGroup({
            title: _('Clocks'),
            description: _('Expand a clock to change its timezone, position, and appearance.'),
            header_suffix: addButton,
        });
        page.add(clocksGroup);

        const getClockOptions = (clock: ClockConfig): ClockFormatOptions => ({
            ...clock,
            systemClockFormat:
                interfaceSettings.get_string('clock-format') === '12h' ? '12h' : '24h',
        });

        const refresh = (): void => {
            const now = GLib.DateTime.new_now_local();
            clockRows.forEach((clockRow, index) =>
                clockRow.refresh(getClockOptions(clocks[index]), now));

            const textsAt = (position: ClockConfig['position']): string[] => clocks
                .filter(clock => clock.position === position)
                .map(clock => formatPanelClock(getClockOptions(clock), now).fullText);
            previewLabel.label = [
                ...textsAt('left'),
                `[${_('Default clock')}]`,
                ...textsAt('right'),
            ].join('   ');
        };

        let previewTimeoutId: number | null = null;
        const schedulePreviewTick = (): void => {
            if (previewTimeoutId !== null) {
                GLib.Source.remove(previewTimeoutId);
                previewTimeoutId = null;
            }

            const showSeconds = clocks.some(clock => clock.showSeconds);
            const now = GLib.DateTime.new_now_local();
            const delaySeconds = showSeconds ? 1 : Math.max(1, 60 - now.get_second());

            previewTimeoutId = GLib.timeout_add_seconds(
                GLib.PRIORITY_DEFAULT,
                delaySeconds,
                () => {
                    previewTimeoutId = null;
                    refresh();
                    schedulePreviewTick();
                    return GLib.SOURCE_REMOVE;
                },
            );
        };

        const pickTimezone = (
            template: ClockConfig | undefined,
            selectedTimezoneId: string | null,
            onSelect: (tzId: string) => void,
        ): void => {
            const effectiveFormat = getEffectiveTimeFormat(
                template?.timeFormat ?? 'system',
                interfaceSettings.get_string('clock-format') === '12h' ? '12h' : '24h',
            );
            presentTimezonePicker(window, catalog, selectedTimezoneId, effectiveFormat, onSelect);
        };

        const updateClock = (index: number, changes: Partial<ClockConfig>): void => {
            clocks = clocks.map((clock, i) => i === index ? {...clock, ...changes} : clock);
            saveClocks(settings, clocks);
            refresh();
            schedulePreviewTick();
        };

        const rebuildRows = (expandedIndex = -1): void => {
            for (const {row} of clockRows)
                clocksGroup.remove(row);

            clockRows = clocks.map((clock, index) => createClockRow(clock, {
                pickTimezone: () => pickTimezone(clocks[index], clocks[index].timezoneId, timezoneId =>
                    updateClock(index, {timezoneId})),
                update: changes => updateClock(index, changes),
                moveUp: index > 0 ? () => moveRow(index, -1) : null,
                moveDown: index < clocks.length - 1 ? () => moveRow(index, 1) : null,
                remove: clocks.length > 1
                    ? () => replaceClocks(clocks.filter((_clock, i) => i !== index))
                    : null,
            }));

            clockRows.forEach(({row}, index) => {
                row.expanded = index === expandedIndex;
                clocksGroup.add(row);
            });
            refresh();
            schedulePreviewTick();
        };

        const replaceClocks = (newClocks: ClockConfig[], expandedIndex = -1): void => {
            clocks = newClocks;
            saveClocks(settings, clocks);
            rebuildRows(expandedIndex);
        };

        const moveRow = (index: number, delta: number): void => {
            const wasExpanded = clockRows[index].row.expanded;
            replaceClocks(moveClock(clocks, index, delta), wasExpanded ? index + delta : -1);
        };

        addButton.connect('clicked', () => {
            pickTimezone(clocks.at(-1), null, timezoneId => {
                replaceClocks([...clocks, createClock(timezoneId, clocks.at(-1))], clocks.length);
            });
        });

        // Rebuild only for changes made outside this window (e.g. with dconf), so
        // that editing a row never replaces the widget being edited.
        const settingsSignalId = settings.connect(`changed::${CLOCKS_KEY}`, () => {
            const storedClocks = loadClocks(settings);
            if (JSON.stringify(storedClocks) === JSON.stringify(clocks))
                return;
            clocks = storedClocks;
            rebuildRows();
        });

        const interfaceSignalId = interfaceSettings.connect('changed::clock-format', refresh);

        window.connect('close-request', () => {
            cancellable.cancel();
            if (previewTimeoutId !== null) {
                GLib.Source.remove(previewTimeoutId);
                previewTimeoutId = null;
            }
            settings.disconnect(settingsSignalId);
            interfaceSettings.disconnect(interfaceSignalId);
            return false;
        });

        rebuildRows();
    }
}
