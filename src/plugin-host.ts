import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expandHome, shortenHome } from './config';
import * as pluginApi from './plugin';
import type { Integration, Plugin } from './plugin';
import { BUILTIN_PLUGINS, integrationsOf, isEnabled } from './plugins';
import type { Settings, SettingsStore } from './settings';

const LOAD_TIMEOUT_MS = 5_000;

export interface PluginStatus {
    name: string;
    enabled: boolean;
    /** Where it is loaded from. Undefined if it ships with clyde. */
    path?: string;
    /** Why it cannot be used. */
    problem?: string;
}

/** The result of loading a path. Undefined in the host until loading is done. */
type Loaded = { plugin: Plugin } | { problem: string };

/**
 * The plugins that ship with clyde and those in the user's settings. One that is
 * turned off is never loaded, so none of its code runs. A loaded one stays in
 * memory until clyde exits, but is not used while it is turned off.
 */
export class PluginHost {
    /** By name and path, so that a corrected path counts as new. */
    private readonly loaded = new Map<string, Loaded>();

    constructor(
        private readonly settings: SettingsStore,
        private readonly builtins: readonly Plugin[] = BUILTIN_PLUGINS,
        private readonly importPlugin: (file: string) => Promise<unknown> = importFile,
        private readonly timeoutMs = LOAD_TIMEOUT_MS,
    ) {}

    /** Load what is turned on and not loaded yet. Failures end up in `list` and `problems`, so this never throws. */
    async load(): Promise<void> {
        const { settings } = this.settings.read();
        await Promise.all(
            this.external(settings).map(async ({ name, path, enabled, key }) => {
                const before = this.loaded.get(key);
                if (!enabled || path === undefined || (before && 'plugin' in before)) return;
                try {
                    this.loaded.set(key, { plugin: await this.loadPlugin(name, path) });
                } catch (err) {
                    const message = err instanceof Error ? err.message : String(err);
                    this.loaded.set(key, { problem: message.replace(/\s*\n\s*/g, ' ') });
                }
            }),
        );
    }

    /** Every known plugin, those of clyde first. */
    list(): PluginStatus[] {
        return this.resolve().map(({ plugin, ...status }) => status);
    }

    /** The plugins to use, in order. */
    active(): Plugin[] {
        return this.resolve().flatMap(({ plugin }) => plugin ?? []);
    }

    /** The integrations to use, in order. */
    activeIntegrations(): Integration[] {
        const { settings } = this.settings.read();
        return integrationsOf(this.active()).filter((integration) => isEnabled(integration, settings));
    }

    /** Recognizes processes whose ports are not those of a service. */
    toolProcesses(): RegExp[] {
        return this.active().flatMap((plugin) => plugin.toolProcesses ?? []);
    }

    /** What the user should know, also about the settings themselves. */
    problems(): string[] {
        const { problem } = this.settings.read();
        const plugins = this.list().flatMap((plugin) => (plugin.problem ? [`Plugin ${plugin.name}: ${plugin.problem}`] : []));
        return problem ? [problem, ...plugins] : plugins;
    }

    /** `plugin` is set only for those that are turned on and work. */
    private resolve(): (PluginStatus & { plugin?: Plugin })[] {
        const { settings } = this.settings.read();
        const builtins = this.builtins.map((plugin) => {
            const { enabled = true, path } = settings.plugins[plugin.name] ?? {};
            const problem = path === undefined ? undefined : 'this name is taken by a built-in plugin, so its path is ignored';
            return { name: plugin.name, enabled, problem, plugin: enabled ? plugin : undefined };
        });

        // Integrations are turned on and off by name, so two with the same name cannot be told apart.
        const taken = new Map(builtins.flatMap(({ name, plugin }) => (plugin?.integrations ?? []).map((i) => [i.name, name] as const)));
        const external = this.external(settings).map(({ name, path, enabled, key }) => {
            const status = { name, path, enabled };
            if (!enabled) return status;
            if (path === undefined) return { ...status, problem: 'it needs a path in the settings' };
            const result = this.loaded.get(key);
            if (!result) return { ...status, problem: 'not loaded yet, restart clyde to use it' };
            if ('problem' in result) return { ...status, problem: result.problem };

            const { plugin } = result;
            const clash = plugin.integrations?.find((i) => taken.has(i.name));
            if (clash) return { ...status, problem: `${taken.get(clash.name)} already has an integration named ${clash.name}` };
            plugin.integrations?.forEach((i) => taken.set(i.name, name));
            return { ...status, plugin };
        });
        return [...builtins, ...external];
    }

    private external(settings: Settings) {
        return Object.entries(settings.plugins)
            .filter(([name]) => !this.builtins.some((plugin) => plugin.name === name))
            .map(([name, { path, enabled }]) => ({ name, path, enabled, key: JSON.stringify([name, path]) }));
    }

    private async loadPlugin(name: string, path: string): Promise<Plugin> {
        // Relative to the settings, as clyde can be started from anywhere.
        const file = resolve(dirname(this.settings.file), expandHome(path));
        let timer: NodeJS.Timeout | undefined;
        const timeout = new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error(`did not load within ${this.timeoutMs / 1000} seconds`)), this.timeoutMs);
        });
        try {
            return checkPlugin(await Promise.race([this.importPlugin(file), timeout]), name);
        } finally {
            clearTimeout(timer);
        }
    }
}

let apiProvided = false;

/** Import a plugin's file, or the entry file of its folder. */
async function importFile(path: string): Promise<unknown> {
    if (!apiProvided && typeof Bun !== 'undefined') {
        // the tests run on Node
        // Plugins live anywhere on disk, where `clyde/plugin` could not be found otherwise.
        Bun.plugin({
            name: 'clyde',
            setup: (build) => {
                build.module('clyde/plugin', () => ({ exports: { ...pluginApi }, loader: 'object' }));
            },
        });
        apiProvided = true;
    }
    let file: string;
    try {
        file = createRequire(import.meta.url).resolve(path);
    } catch {
        throw new Error(`there is no plugin at ${shortenHome(path)}`);
    }
    return ((await import(pathToFileURL(file).href)) as { default?: unknown }).default;
}

/** A plugin is someone else's code, possibly without types, so check what clyde relies on. */
function checkPlugin(value: unknown, name: string): Plugin {
    const isObject = (it: unknown): it is Record<string, unknown> => typeof it === 'object' && it !== null;
    if (!isObject(value)) throw new Error('its default export is not a plugin');
    if (value.apiVersion !== 1) throw new Error(`it needs plugin API version ${String(value.apiVersion)}, and this clyde has version 1`);
    if (value.name !== name) throw new Error(`it is named ${String(value.name)}, so list it under that name`);
    if (value.detect !== undefined && typeof value.detect !== 'function') throw new Error('detect must be a function');

    const { integrations = [], toolProcesses = [] } = value;
    if (!Array.isArray(toolProcesses) || !toolProcesses.every((it) => it instanceof RegExp)) {
        throw new Error('toolProcesses must be a list of regular expressions');
    }
    if (!Array.isArray(integrations)) throw new Error('integrations must be a list');
    const names = new Set<unknown>();
    for (const integration of integrations as unknown[]) {
        if (!isObject(integration) || typeof integration.name !== 'string' || integration.name === '') {
            throw new Error('each integration needs a name');
        }
        if (names.has(integration.name)) throw new Error(`it has two integrations named ${integration.name}`);
        names.add(integration.name);
        if (typeof integration.description !== 'string') throw new Error(`integration ${integration.name} needs a description`);
        if (typeof integration.environment !== 'function') throw new Error(`integration ${integration.name} needs an environment function`);
    }
    return value as unknown as Plugin;
}
