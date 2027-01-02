import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { detectPackageJson } from './package-json';

let dir: string;
beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'clyde-')));
    mkdirSync(join(dir, '.git')); // ends the search for a lockfile
});
afterEach(() => rmSync(dir, { recursive: true }));

const packageJson = (json: unknown, folder = dir) => writeFileSync(join(folder, 'package.json'), JSON.stringify(json));
const detect = (scripts: Record<string, unknown>) => {
    packageJson({ scripts });
    const { services = {}, scripts: others = {} } = detectPackageJson(dir)!;
    return { services: Object.keys(services), scripts: Object.keys(others) };
};

it('reads the name, scripts and package manager', () => {
    packageJson({
        name: '@acme/store',
        packageManager: 'pnpm@10.0.0',
        scripts: { dev: 'vite dev --port 3000', build: 'vite build', prepare: 'lefthook install' },
    });
    expect(detectPackageJson(dir)).toEqual({
        name: 'store',
        services: { dev: { command: 'pnpm run dev', port: 3000 } },
        scripts: { build: { command: 'pnpm run build' } },
    });
});

it('tells services from scripts', () => {
    expect(
        detect({
            dev: 'x',
            'dev:api': 'x',
            'web:dev': 'x',
            worker: 'x',
            'css:watch': 'x',
            start: 'x',
            preview: 'x',
            'build:dev': 'x',
            'test:watch': 'x',
            seed: 'x',
        }),
    ).toEqual({
        services: ['dev', 'dev:api', 'web:dev', 'worker', 'css:watch'],
        scripts: ['start', 'preview', 'build:dev', 'test:watch', 'seed'],
    });
    expect(detect({ start: 'x', build: 'x' })).toEqual({ services: ['start'], scripts: ['build'] });
});

it('leaves out hooks and unusable scripts', () => {
    expect(detect({ postinstall: 'x', predev: 'x', dev: 'x', postgres: 'x', empty: '', number: 1 })).toEqual({
        services: ['dev'],
        scripts: ['postgres'],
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
    expect(detectPackageJson(dir)!.services!.dev!.port).toBe(port);
});

it.each([
    ['pnpm-lock.yaml', 'pnpm'],
    ['yarn.lock', 'yarn'],
    ['bun.lock', 'bun'],
    ['package-lock.json', 'npm'],
    ['none', 'npm'],
])('with %s uses %s, also from a workspace package', (lockfile, manager) => {
    writeFileSync(join(dir, lockfile), '');
    const web = join(dir, 'packages', 'web');
    mkdirSync(web, { recursive: true });
    packageJson({ scripts: { "it's": 'x' } }, web);
    expect(detectPackageJson(web)!.scripts!["it's"]!.command).toBe(`${manager} run 'it'\\''s'`);
});

it('recognizes only a folder with a readable package.json', () => {
    expect(detectPackageJson(dir)).toBeUndefined();
    writeFileSync(join(dir, 'package.json'), '{');
    expect(() => detectPackageJson(dir)).toThrow('Cannot read');
});
