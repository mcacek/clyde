import { existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CONFIG_FILENAME, ConfigError, createConfig, type ConfigEntry, type NewConfig } from './config';
import { detectPackageJson } from './package-json';

/** Create a folder's config, optionally filled from its package.json. Returns a report for the user. */
export function initConfig(path: string, detect: boolean): string {
    const dir = resolve(path);
    if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new ConfigError(`${dir} is not a folder`);
    const file = join(dir, CONFIG_FILENAME);
    if (existsSync(file)) throw new ConfigError(`${file} already exists`);

    const detected = detect ? detectPackageJson(dir) : undefined;
    createConfig(file, detected);

    const lines = [`Created ${file}`];
    if (detected) lines.push(...describe(detected));
    else if (detect) lines.push('There is no package.json to take services and scripts from, so it is empty.');
    return lines.join('\n');
}

function describe({ services = {}, scripts = {} }: NewConfig): string[] {
    const list = (title: string, entries: Record<string, ConfigEntry>) => {
        const names = Object.entries(entries).map(([name, { port }]) => (port === undefined ? name : `${name} (port ${port})`));
        return `  ${title} ${names.join(', ') || 'none'}`;
    };
    return [list('Services:', services), list('Scripts: ', scripts)];
}
