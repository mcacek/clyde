import { existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CONFIG_FILENAME, ConfigError, createConfig } from './config';
import type { Detected, DetectedService, Plugin } from './plugin';
import { detectProject } from './plugins';

/** Create a folder's config, filled with what the plugins detect, if any are given. Returns a report for the user. */
export async function initConfig(path: string, plugins?: readonly Plugin[]): Promise<string> {
    const dir = resolve(path);
    if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new ConfigError(`${dir} is not a folder`);
    const file = join(dir, CONFIG_FILENAME);
    if (existsSync(file)) throw new ConfigError(`${file} already exists`);

    const detected = plugins && (await detectProject(plugins, dir));
    createConfig(file, detected);

    const lines = [`Created ${file}`];
    if (detected) lines.push(...describe(detected));
    else if (plugins) lines.push('No services or scripts were detected, so it is empty.');
    return lines.join('\n');
}

function describe({ services = {}, scripts = {} }: Detected): string[] {
    const list = (title: string, entries: Record<string, DetectedService>) => {
        const names = Object.entries(entries).map(([name, { port }]) => (port === undefined ? name : `${name} (port ${port})`));
        return `  ${title} ${names.join(', ') || 'none'}`;
    };
    return [list('Services:', services), list('Scripts: ', scripts)];
}
