// SPDX-License-Identifier: GPL-3.0-or-later

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {
    clocksFromVariant,
    clocksToVariant,
    createClock,
    DEFAULT_CLOCK,
    loadClocks,
    moveClock,
    saveClocks,
    type ClockConfig,
} from '../src/lib/clockConfig.js';

function assertDeepEqual(actual: unknown, expected: unknown, message: string): void {
    if (JSON.stringify(actual) !== JSON.stringify(expected))
        throw new Error(`Assertion failed: ${message} (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`);
}

const tokyo: ClockConfig = {
    timezoneId: 'Asia/Tokyo',
    position: 'left',
    showLabel: false,
    labelMode: 'custom',
    customLabel: 'HQ & Co',
    timeFormat: '24h',
    showSeconds: true,
    showDayOffset: false,
};
const utc: ClockConfig = {...DEFAULT_CLOCK};

// 1. Variant round trip
assertDeepEqual(clocksFromVariant(clocksToVariant([tokyo, utc])), [tokyo, utc], 'Round trip');
assertDeepEqual(clocksFromVariant(clocksToVariant([])), [], 'Empty round trip');

// 2. Missing, invalid and mistyped properties fall back to defaults
const malformed = new GLib.Variant('aa{sv}', [
    {},
    {
        'timezone': GLib.Variant.new_string('Europe/Oslo'),
        'position': GLib.Variant.new_string('middle'),
        'show-seconds': GLib.Variant.new_string('yes'),
    },
]);
assertDeepEqual(
    clocksFromVariant(malformed),
    [utc, {...utc, timezoneId: 'Europe/Oslo'}],
    'Malformed properties use defaults',
);

// 3. Loading and saving through GSettings, starting from a single-clock setup
const schemaSource = Gio.SettingsSchemaSource.new_from_directory(
    'build/schemas',
    Gio.SettingsSchemaSource.get_default(),
    false,
);
const settings = new Gio.Settings({
    settings_schema: schemaSource.lookup(
        'org.gnome.shell.extensions.additional-timezone-clock', false)!,
    backend: Gio.memory_settings_backend_new(),
});
assertDeepEqual(loadClocks(settings), [utc], 'Fresh install shows one UTC clock');

settings.set_string('timezone', 'Asia/Tokyo');
settings.set_string('position', 'left');
settings.set_boolean('show-label', false);
settings.set_string('label-mode', 'custom');
settings.set_string('custom-label', 'HQ & Co');
settings.set_string('time-format', '24h');
settings.set_boolean('show-seconds', true);
settings.set_boolean('show-day-offset', false);
assertDeepEqual(loadClocks(settings), [tokyo], 'Single-clock settings are kept on upgrade');

saveClocks(settings, [utc, tokyo]);
assertDeepEqual(loadClocks(settings), [utc, tokyo], 'Saved list replaces single-clock settings');
saveClocks(settings, []);
assertDeepEqual(loadClocks(settings), [], 'Saved empty list stays empty');

// 4. New clocks inherit the look of an existing clock but not its custom label
assertDeepEqual(createClock('UTC'), utc, 'New clock without a template');
assertDeepEqual(
    createClock('Europe/Oslo', tokyo),
    {...tokyo, timezoneId: 'Europe/Oslo', labelMode: 'city', customLabel: ''},
    'New clock from a template',
);

// 5. Reordering
assertDeepEqual(moveClock([utc, tokyo], 1, -1), [tokyo, utc], 'Move up');
assertDeepEqual(moveClock([utc, tokyo], 0, 1), [tokyo, utc], 'Move down');
assertDeepEqual(moveClock([utc, tokyo], 1, 1), [utc, tokyo], 'Moving past the end does nothing');

print('test_clock_config.js passed');
