import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Ajv from 'ajv';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import schema from '../clyde-settings.schema.json';
import { BUILTIN_PLUGINS, integrationsOf } from './plugins';
import { SETTINGS_SCHEMA_URL, settingsFile, SettingsStore } from './settings';

const matchesSchema = new Ajv({ strict: false }).compile(schema);
let dir: string;
let file: string;
let store: SettingsStore;
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'clyde-'));
    file = join(dir, 'clyde', 'settings.json');
    store = new SettingsStore(file);
});
afterEach(() => {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true });
});

const write = (text: string) => {
    mkdirSync(join(dir, 'clyde'), { recursive: true });
    writeFileSync(file, text);
};
const json = () => JSON.parse(readFileSync(file, 'utf8'));

it('follows XDG_CONFIG_HOME', () => {
    vi.stubEnv('XDG_CONFIG_HOME', dir);
    expect(settingsFile()).toBe(file);
    vi.stubEnv('XDG_CONFIG_HOME', '');
    vi.stubEnv('HOME', '/home/me');
    expect(settingsFile()).toBe('/home/me/.config/clyde/settings.json');
});

it('uses the defaults without a file, and creates it on the first change', () => {
    expect(store.read()).toEqual({ settings: { integrations: {}, plugins: {} } });
    expect(existsSync(file)).toBe(false);
    store.setEnabled('integrations', 'fnm', false);
    expect(json()).toEqual({ $schema: SETTINGS_SCHEMA_URL, integrations: { fnm: { enabled: false } } });
    expect(matchesSchema(json())).toBe(true);
    expect(new SettingsStore(file).read().settings.integrations.fnm).toEqual({ enabled: false });
});

it('keeps unknown keys, the indentation and a symlink', () => {
    write('');
    const real = join(dir, 'dotfiles.json');
    writeFileSync(real, '{\n  "later": 1,\n  "integrations": { "fnm": { "x": 2 }, "other": {} }\n}');
    rmSync(file);
    symlinkSync(real, file);
    store.setEnabled('integrations', 'fnm', false);
    expect(json()).toEqual({ later: 1, integrations: { fnm: { x: 2, enabled: false }, other: {} } });
    expect(readFileSync(real, 'utf8')).toContain('\n  "later"');
    expect(lstatSync(file).isSymbolicLink()).toBe(true);
});

it.each([
    ['{', 'settings.json: '],
    ['[]', 'the file must be an object'],
    ['{ "plugins": { "py": { "path": 1 } } }', 'plugins.py.path must be a non-empty string'],
    ['{ "plugins": { "py": "x" } }', 'plugins.py must be an object'],
    ['{ "integrations": [] }', 'integrations must be an object'],
    ['{ "integrations": { "fnm": true } }', 'integrations.fnm must be an object'],
    ['{ "integrations": { "fnm": { "enabled": "no" } } }', 'integrations.fnm.enabled must be true or false'],
])('falls back to the defaults for %s, and never overwrites it', (text, message) => {
    write(text);
    expect(store.read().settings).toEqual({ integrations: {}, plugins: {} });
    expect(store.read().problem).toContain(message);
    expect(() => store.setEnabled('integrations', 'fnm', false)).toThrow(message);
    expect(readFileSync(file, 'utf8')).toBe(text);
});

it('has a schema that suggests the built-in plugins and integrations and allows others', () => {
    expect(Object.keys(schema.properties.integrations.properties)).toEqual(integrationsOf(BUILTIN_PLUGINS).map((i) => i.name));
    expect(schema.$id).toBe(SETTINGS_SCHEMA_URL);
    expect(matchesSchema({ integrations: { fnm: { enabled: 'no' } } })).toBe(false);
    expect(Object.keys(schema.properties.plugins.properties)).toEqual(BUILTIN_PLUGINS.map((p) => p.name));
    expect(matchesSchema({ plugins: { node: { enabled: false }, python: { path: '~/python' } } })).toBe(true);
    expect(matchesSchema({ plugins: { python: { enabled: true } } })).toBe(false); // no path
    expect(matchesSchema({ integrations: { venv: { enabled: false } } })).toBe(true);
    expect(matchesSchema({ integrations: { venv: { enabled: 'no' } } })).toBe(false);
});
