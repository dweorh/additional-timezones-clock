// SPDX-License-Identifier: GPL-3.0-or-later

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import type {
    ClockFormatOptions,
    ClockPosition,
    LabelMode,
    TimeFormatMode,
} from './clockFormatter.js';

export const CLOCKS_KEY = 'clocks';

export const POSITION_VALUES: ClockPosition[] = ['left', 'right'];
export const LABEL_MODE_VALUES: LabelMode[] = ['city', 'abbreviation', 'custom'];
export const TIME_FORMAT_VALUES: TimeFormatMode[] = ['system', '12h', '24h'];

/** Everything the user can configure for a single top-bar clock. */
export interface ClockConfig extends Omit<ClockFormatOptions, 'systemClockFormat'> {
    position: ClockPosition;
}

export const DEFAULT_CLOCK: Readonly<ClockConfig> = {
    timezoneId: 'UTC',
    position: 'right',
    showLabel: true,
    labelMode: 'city',
    customLabel: '',
    timeFormat: 'system',
    showSeconds: false,
    showDayOffset: true,
};

function stringOr(value: unknown, fallback: string): string {
    return typeof value === 'string' ? value : fallback;
}

function booleanOr(value: unknown, fallback: boolean): boolean {
    return typeof value === 'boolean' ? value : fallback;
}

function choiceOr<T extends string>(value: unknown, choices: T[], fallback: T): T {
    return choices.includes(value as T) ? value as T : fallback;
}

/** Builds a clock from stored properties, using defaults for missing or invalid ones. */
export function parseClock(raw: Record<string, unknown>): ClockConfig {
    return {
        timezoneId: stringOr(raw['timezone'], DEFAULT_CLOCK.timezoneId),
        position: choiceOr(raw['position'], POSITION_VALUES, DEFAULT_CLOCK.position),
        showLabel: booleanOr(raw['show-label'], DEFAULT_CLOCK.showLabel),
        labelMode: choiceOr(raw['label-mode'], LABEL_MODE_VALUES, DEFAULT_CLOCK.labelMode),
        customLabel: stringOr(raw['custom-label'], DEFAULT_CLOCK.customLabel),
        timeFormat: choiceOr(raw['time-format'], TIME_FORMAT_VALUES, DEFAULT_CLOCK.timeFormat),
        showSeconds: booleanOr(raw['show-seconds'], DEFAULT_CLOCK.showSeconds),
        showDayOffset: booleanOr(raw['show-day-offset'], DEFAULT_CLOCK.showDayOffset),
    };
}

export function clocksToVariant(clocks: ClockConfig[]): GLib.Variant<'aa{sv}'> {
    return new GLib.Variant('aa{sv}', clocks.map(clock => ({
        'timezone': GLib.Variant.new_string(clock.timezoneId),
        'position': GLib.Variant.new_string(clock.position),
        'show-label': GLib.Variant.new_boolean(clock.showLabel),
        'label-mode': GLib.Variant.new_string(clock.labelMode),
        'custom-label': GLib.Variant.new_string(clock.customLabel),
        'time-format': GLib.Variant.new_string(clock.timeFormat),
        'show-seconds': GLib.Variant.new_boolean(clock.showSeconds),
        'show-day-offset': GLib.Variant.new_boolean(clock.showDayOffset),
    })));
}

export function clocksFromVariant(variant: GLib.Variant): ClockConfig[] {
    return (variant.recursiveUnpack() as Record<string, unknown>[]).map(parseClock);
}

/** Reads the single clock configured by releases that predate the `clocks` key. */
function loadLegacyClock(settings: Gio.Settings): ClockConfig {
    const keys = [
        'timezone',
        'position',
        'show-label',
        'label-mode',
        'custom-label',
        'time-format',
        'show-seconds',
        'show-day-offset',
    ];
    return parseClock(Object.fromEntries(
        keys.map(key => [key, settings.get_value(key).recursiveUnpack()]),
    ));
}

export function loadClocks(settings: Gio.Settings): ClockConfig[] {
    // Until the list is saved for the first time, keep showing the pre-upgrade clock.
    if (settings.get_user_value(CLOCKS_KEY) === null)
        return [loadLegacyClock(settings)];

    return clocksFromVariant(settings.get_value(CLOCKS_KEY));
}

export function saveClocks(settings: Gio.Settings, clocks: ClockConfig[]): void {
    settings.set_value(CLOCKS_KEY, clocksToVariant(clocks));
}

/** Creates a clock for a new timezone that matches the look of an existing one. */
export function createClock(timezoneId: string, template?: ClockConfig): ClockConfig {
    const clock: ClockConfig = {...DEFAULT_CLOCK, ...template, timezoneId, customLabel: ''};
    if (clock.labelMode === 'custom')
        clock.labelMode = DEFAULT_CLOCK.labelMode;
    return clock;
}

/** Moves the clock at `index` by `delta` places, returning a new list. */
export function moveClock(clocks: ClockConfig[], index: number, delta: number): ClockConfig[] {
    const target = index + delta;
    if (!clocks[index] || !clocks[target])
        return clocks;

    const moved = [...clocks];
    const [clock] = moved.splice(index, 1);
    moved.splice(target, 0, clock);
    return moved;
}
