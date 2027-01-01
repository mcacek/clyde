import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { loadProject, SCHEMA_URL } from './config';
import { initConfig } from './init';

let dir: string;
let file: string;
beforeEach(() => {
    dir = join(realpathSync(mkdtempSync(join(tmpdir(), 'clyde-'))), 'shop');
    mkdirSync(join(dir, '.git'), { recursive: true }); // ends the search for a lockfile
    file = join(dir, 'clyde.json');
});
afterEach(() => rmSync(join(dir, '..'), { recursive: true }));

const packageJson = (json: unknown, folder = dir) => writeFileSync(join(folder, 'package.json'), JSON.stringify(json));
const json = () => JSON.parse(readFileSync(file, 'utf8'));
const detect = (scripts: Record<string, unknown>) => {
    rmSync(file, { force: true });
    packageJson({ scripts });
    initConfig(dir, true);
    return { services: Object.keys(json().services), scripts: Object.keys(json().scripts) };
};

it('creates an empty config unless asked to detect', () => {
    packageJson({ scripts: { dev: 'vite' } });
    expect(initConfig(dir, false)).toBe(`Created ${file}`);
    expect(json()).toEqual({ $schema: SCHEMA_URL, name: 'shop', services: {}, scripts: {} });
});

it('fills the config from package.json', () => {
    packageJson({
        name: '@acme/store',
        packageManager: 'pnpm@10.0.0',
        scripts: { dev: 'vite dev --port 3000', build: 'vite build', prepare: 'lefthook install' },
    });
    expect(initConfig(dir, true)).toBe(`Created ${file}\n  Services: dev (port 3000)\n  Scripts:  build`);
    expect(json()).toEqual({
        $schema: SCHEMA_URL,
        name: 'store',
        services: { dev: { command: 'pnpm run dev', port: 3000 } },
        scripts: { build: { command: 'pnpm run build' } },
    });
    expect(loadProject(dir).services[0]!.cwd).toBe(dir);
});

it('tells services from scripts', () => {
    expect(detect({
        dev: 'x', 'dev:api': 'x', 'web:dev': 'x', worker: 'x', 'css:watch': 'x', start: 'x', preview: 'x', 'build:dev': 'x', 'test:watch': 'x', seed: 'x',
    })).toEqual({
        services: ['dev', 'dev:api', 'web:dev', 'worker', 'css:watch'],
        scripts: ['start', 'preview', 'build:dev', 'test:watch', 'seed'],
    });
    expect(detect({ start: 'x', build: 'x' })).toEqual({ services: ['start'], scripts: ['build'] });
});

it('leaves out hooks and unusable scripts', () => {
    expect(detect({ postinstall: 'x', predev: 'x', dev: 'x', postgres: 'x', empty: '', number: 1 })).toEqual({
        services: ['dev'], scripts: ['postgres'],
    });
});

it.each([
    ['PORT=4000 node .', 4000],
    ['next dev -p 4000', 4000],
    ['vite --port=4000', 4000],
    ['a --port 1 & b --port 2', undefined],
    ['docker run -p 80:80 x', undefined],
    ['vite --port 70000', undefined],
    ['next dev', undefined],
])('reads the port of %j', (command, port) => {
    detect({ dev: command });
    expect(json().services.dev.port).toBe(port);
});

it.each([
    ['pnpm-lock.yaml', 'pnpm'], ['yarn.lock', 'yarn'], ['bun.lock', 'bun'], ['package-lock.json', 'npm'], ['none', 'npm'],
])('with %s uses %s, also from a workspace package', (lockfile, manager) => {
    writeFileSync(join(dir, lockfile), '');
    const web = join(dir, 'packages', 'web');
    mkdirSync(web, { recursive: true });
    packageJson({ scripts: { "it's": 'x' } }, web);
    initConfig(web, true);
    expect(loadProject(web).scripts[0]!.command).toBe(`${manager} run 'it'\\''s'`);
});

it('creates an empty config when there is nothing to detect', () => {
    expect(initConfig(dir, true)).toContain('no package.json');
    expect(json().services).toEqual({});
});

it('never overwrites a config, and creates none on failure', () => {
    writeFileSync(join(dir, 'package.json'), '{');
    expect(() => initConfig(dir, true)).toThrow('Cannot read');
    expect(existsSync(file)).toBe(false);
    expect(() => initConfig(join(dir, 'nope'), false)).toThrow('is not a folder');
    writeFileSync(file, 'mine');
    expect(() => initConfig(dir, false)).toThrow('already exists');
    expect(readFileSync(file, 'utf8')).toBe('mine');
});
