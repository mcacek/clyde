import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Plugin } from './plugin';
import { PluginHost } from './plugin-host';
import { SettingsStore } from './settings';

let dir: string;
let store: SettingsStore;
beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'clyde-')));
    store = new SettingsStore(join(dir, 'settings.json'));
});
afterEach(() => rmSync(dir, { recursive: true }));

const plugin = (name: string, ...integrations: string[]): Plugin => ({
    name,
    apiVersion: 1,
    integrations: integrations.map((it) => ({ name: it, description: '', environment: async () => undefined })),
});
const configure = (plugins: unknown, rest = {}) => writeFileSync(store.file, JSON.stringify({ plugins, ...rest }));
/** A host for which the files are the given values, by path relative to the settings. */
const host = (files: Record<string, unknown> = {}) => {
    const load = vi.fn(async (path: string) => files[path.slice(dir.length + 1)]);
    return { load, plugins: new PluginHost(store, [plugin('node', 'fnm')], load, 50) };
};

it('uses the built-in plugins, then those in the settings', async () => {
    configure({ b: { path: './b' }, a: { path: join(dir, 'a') } });
    const { plugins } = host({ b: plugin('b', 'x'), a: plugin('a') });
    await plugins.load();
    expect(plugins.active().map((p) => p.name)).toEqual(['node', 'b', 'a']);
    expect(plugins.activeIntegrations().map((i) => i.name)).toEqual(['fnm', 'x']);
    expect(plugins.problems()).toEqual([]);
});

it('does not load a plugin until it is turned on, and loads it once', async () => {
    configure({ node: { enabled: false }, a: { path: 'a', enabled: false } });
    const { plugins, load } = host({ a: { ...plugin('a', 'x'), toolProcesses: [/tool/] } });
    await plugins.load();
    expect(load).not.toHaveBeenCalled();
    expect(plugins.active()).toEqual([]);

    store.setEnabled('plugins', 'a', true);
    await plugins.load();
    await plugins.load();
    expect(load).toHaveBeenCalledTimes(1);
    expect(plugins.toolProcesses()).toEqual([/tool/]);
    expect(plugins.active().map((p) => p.name)).toEqual(['a']);

    store.setEnabled('integrations', 'x', false);
    expect(plugins.activeIntegrations()).toEqual([]);
    store.setEnabled('plugins', 'a', false);
    expect(plugins.toolProcesses()).toEqual([]);
    expect(plugins.active()).toEqual([]);
});

const environment = () => undefined;
it.each([
    [undefined, 'its default export is not a plugin'],
    [{ name: 'a', apiVersion: 2 }, 'it needs plugin API version 2'],
    [{ name: 'b', apiVersion: 1 }, 'it is named b, so list it under that name'],
    [{ name: 'a', apiVersion: 1, detect: true }, 'detect must be a function'],
    [{ name: 'a', apiVersion: 1, integrations: {} }, 'integrations must be a list'],
    [{ name: 'a', apiVersion: 1, integrations: [{}] }, 'each integration needs a name'],
    [{ name: 'a', apiVersion: 1, integrations: [{ name: 'x', environment }] }, 'integration x needs a description'],
    [{ name: 'a', apiVersion: 1, integrations: [{ name: 'x', description: '' }] }, 'integration x needs an environment function'],
    [{ name: 'a', apiVersion: 1, toolProcesses: ['tool'] }, 'toolProcesses must be a list of regular expressions'],
    [plugin('a', 'x', 'x'), 'it has two integrations named x'],
    [plugin('a', 'fnm'), 'node already has an integration named fnm'],
])('leaves out a faulty plugin and says why: %j', async (value, problem) => {
    configure({ a: { path: 'a' }, good: { path: 'good' } });
    const { plugins } = host({ a: value, good: plugin('good') });
    await plugins.load();
    expect(plugins.active().map((p) => p.name)).toEqual(['node', 'good']);
    expect(plugins.problems()).toEqual([expect.stringContaining(`Plugin a: ${problem}`)]);
});

it('reports a plugin that hangs, has no path, or takes the name of a built-in one', async () => {
    configure({ node: { path: 'mine' }, slow: { path: 'slow' }, lost: {} });
    const plugins = new PluginHost(store, [plugin('node')], () => new Promise(() => {}), 10);
    await plugins.load();
    expect(plugins.problems()).toEqual([
        'Plugin node: this name is taken by a built-in plugin, so its path is ignored',
        'Plugin slow: did not load within 0.01 seconds',
        'Plugin lost: it needs a path in the settings',
    ]);
    expect(plugins.active().map((p) => p.name)).toEqual(['node']);
});

it('imports a file or a folder, and reports one that is missing or throws', async () => {
    mkdirSync(join(dir, 'folder'));
    writeFileSync(join(dir, 'folder', 'package.json'), '{ "type": "module", "main": "main.js" }');
    writeFileSync(join(dir, 'folder', 'main.js'), 'export default { name: "folder", apiVersion: 1 };');
    writeFileSync(join(dir, 'broken.mjs'), 'throw new Error("oops\\n  twice");');
    configure({ folder: { path: './folder' }, broken: { path: './broken.mjs' }, gone: { path: './gone' } });
    const plugins = new PluginHost(store, []);
    await plugins.load();
    expect(plugins.active().map((p) => p.name)).toEqual(['folder']);
    expect(plugins.problems()).toEqual(['Plugin broken: oops twice', `Plugin gone: there is no plugin at ${join(dir, 'gone')}`]);
});
