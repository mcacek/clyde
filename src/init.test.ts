import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { SCHEMA_URL } from './config';
import { initConfig } from './init';
import type { Plugin } from './plugin';
import { BUILTIN_PLUGINS } from './plugins';

let dir: string;
let file: string;
beforeEach(() => {
    dir = join(realpathSync(mkdtempSync(join(tmpdir(), 'clyde-'))), 'shop');
    mkdirSync(join(dir, '.git'), { recursive: true });
    file = join(dir, 'clyde.json');
});
afterEach(() => rmSync(join(dir, '..'), { recursive: true }));

const json = () => JSON.parse(readFileSync(file, 'utf8'));
const plugin = (detect: Plugin['detect']): Plugin => ({ name: 'test', apiVersion: 1, detect });

it('creates an empty config without plugins', async () => {
    expect(await initConfig(dir)).toBe(`Created ${file}`);
    expect(json()).toEqual({ $schema: SCHEMA_URL, name: 'shop', services: {}, scripts: {} });
});

it('fills the config with what is detected, and reports it', async () => {
    writeFileSync(
        join(dir, 'package.json'),
        JSON.stringify({ name: '@acme/store', scripts: { dev: 'vite --port 3000', build: 'vite build' } }),
    );
    expect(await initConfig(dir, BUILTIN_PLUGINS)).toBe(`Created ${file}\n  Services: dev (port 3000)\n  Scripts:  build`);
    expect(json()).toEqual({
        $schema: SCHEMA_URL,
        name: 'store',
        services: { dev: { command: 'npm run dev', port: 3000 } },
        scripts: { build: { command: 'npm run build' } },
    });
});

it('creates an empty config when there is nothing to detect', async () => {
    expect(await initConfig(dir, [plugin(() => undefined)])).toContain('No services or scripts were detected');
    expect(json().services).toEqual({});
});

it('never overwrites a config, and creates none on failure', async () => {
    await expect(
        initConfig(dir, [
            plugin(() => {
                throw new Error('oops');
            }),
        ]),
    ).rejects.toThrow('test: oops');
    expect(existsSync(file)).toBe(false);
    await expect(initConfig(join(dir, 'nope'))).rejects.toThrow('is not a folder');
    writeFileSync(file, 'mine');
    await expect(initConfig(dir)).rejects.toThrow('already exists');
    expect(readFileSync(file, 'utf8')).toBe('mine');
});
