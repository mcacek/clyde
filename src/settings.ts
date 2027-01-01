import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { ConfigError, shortenHome } from './config';

/** Gives editors completion and validation. Update clyde-settings.schema.json along with the parser below. */
export const SETTINGS_SCHEMA_URL = 'https://raw.githubusercontent.com/mcacek/clyde/main/clyde-settings.schema.json';

/** The user's preferences for every project on this machine. */
export interface Settings {
    /** By name. An integration that is not listed is enabled. */
    integrations: Record<string, { enabled: boolean }>;
}

type Json = Record<string, unknown>;

export function settingsFile(): string {
    return join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'clyde', 'settings.json');
}

/**
 * Reads the settings file anew every time, so edits by hand or in another
 * clyde are picked up. Changes keep unknown keys and the file's style.
 */
export class SettingsStore {
    constructor(readonly file = settingsFile()) {}

    /** A broken file gives the defaults and a problem to show, so it never keeps clyde from working. */
    read(): { settings: Settings; problem?: string } {
        try {
            return { settings: this.load().settings };
        } catch (err) {
            return { settings: parseSettings({}), problem: `Using default settings. ${(err as Error).message}` };
        }
    }

    /** Throws when the file is broken, rather than replace what the user wrote. */
    setIntegrationEnabled(name: string, enabled: boolean): void {
        const { json, indent } = this.load();
        const integrations = (json.integrations ?? {}) as Record<string, Json>;
        this.write({ ...json, integrations: { ...integrations, [name]: { ...integrations[name], enabled } } }, indent);
    }

    private load(): { json: Json; settings: Settings; indent: string } {
        if (!existsSync(this.file)) {
            return { json: { $schema: SETTINGS_SCHEMA_URL }, settings: parseSettings({}), indent: '    ' };
        }
        try {
            const text = readFileSync(this.file, 'utf8');
            const json = asObject(JSON.parse(text), 'the file');
            return { json, settings: parseSettings(json), indent: /^[ \t]+(?=")/m.exec(text)?.[0] ?? '    ' };
        } catch (err) {
            throw new ConfigError(`${shortenHome(this.file)}: ${(err as Error).message}`);
        }
    }

    private write(json: Json, indent: string): void {
        mkdirSync(dirname(this.file), { recursive: true });
        // Follow a symlink, which is common for dotfiles, instead of replacing it.
        const exists = existsSync(this.file);
        const target = exists ? realpathSync(this.file) : this.file;
        const temp = `${target}.${process.pid}.tmp`;
        writeFileSync(temp, `${JSON.stringify(json, null, indent)}\n`);
        if (exists) chmodSync(temp, statSync(target).mode);
        renameSync(temp, target);
    }
}

function parseSettings(json: Json): Settings {
    const integrations: Settings['integrations'] = {};
    for (const [name, value] of Object.entries(asObject(json.integrations ?? {}, 'integrations'))) {
        const { enabled = true } = asObject(value, `integrations.${name}`);
        if (typeof enabled !== 'boolean') throw new ConfigError(`integrations.${name}.enabled must be true or false`);
        integrations[name] = { enabled };
    }
    return { integrations };
}

function asObject(value: unknown, at: string): Json {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new ConfigError(`${at} must be an object`);
    return value as Json;
}
