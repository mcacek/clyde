import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createConfig, loadProject, missingConfig, parseProject } from './config';

describe('parseProject', () => {
    it('applies defaults and resolves cwd against the config directory', () => {
        const project = parseProject(
            {
                name: 'Shop',
                services: { api: { command: 'run-api', cwd: 'api', port: 3000 }, worker: { command: 'w' } },
                scripts: { seed: { command: 's' } },
            },
            '/projects/shop',
        );
        expect(project).toEqual({
            name: 'Shop',
            services: [
                { name: 'api', command: 'run-api', cwd: '/projects/shop/api', env: {}, port: 3000 },
                { name: 'worker', command: 'w', cwd: '/projects/shop', env: {}, port: undefined },
            ],
            scripts: [{ name: 'seed', command: 's', cwd: '/projects/shop', env: {} }],
        });
    });

    it.each([
        [[], 'config must be an object'],
        [{ name: '' }, 'name must be a non-empty string'],
        [{ name: 'p', services: [] }, 'services must be an object'],
        [{ name: 'p', services: {}, scripts: { a: {} } }, 'scripts.a.command must be a non-empty string'],
        [{ name: 'p', services: { a: {} } }, 'services.a.command must be a non-empty string'],
        [{ name: 'p', services: { a: { command: 'x', port: '80' } } }, 'services.a.port must be an integer'],
        [{ name: 'p', services: { a: { command: 'x', env: { N: 1 } } } }, 'services.a.env.N must be a string'],
    ])('rejects %j', (json, message) => {
        expect(() => parseProject(json, '/')).toThrow(message);
    });
});

it('needs neither a name nor services', () => {
    expect(parseProject({}, '/projects/shop')).toEqual({ name: 'shop', services: [], scripts: [] });
});

describe('loadProject', () => {
    let dir: string;
    beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), 'clyde-'));
    });
    afterEach(() => rmSync(dir, { recursive: true }));

    it('accepts a directory or a file path', () => {
        const file = join(dir, 'clyde.json');
        writeFileSync(file, JSON.stringify({ name: 'p', services: { a: { command: 'x' } } }));
        expect(loadProject(dir)).toEqual(loadProject(file));
        expect(loadProject(dir).services[0]!.cwd).toBe(dir);
    });

    it('names the file in errors', () => {
        const file = join(dir, 'clyde.json');
        expect(() => loadProject(dir)).toThrow(`Cannot read project config ${file}`);
        writeFileSync(file, '{');
        expect(() => loadProject(dir)).toThrow(`${file} is not valid JSON`);
    });

    it('offers a config only for a folder that lacks one', () => {
        expect(missingConfig(dir)).toBe(join(dir, 'clyde.json'));
        expect(missingConfig(join(dir, 'missing'))).toBeUndefined();
        writeFileSync(join(dir, 'clyde.json'), '{}');
        expect(missingConfig(dir)).toBeUndefined();
        expect(missingConfig(join(dir, 'clyde.json'))).toBeUndefined();
    });

    it('creates a config that loads, and never overwrites one', () => {
        const shop = join(dir, 'shop');
        mkdirSync(shop);
        const file = missingConfig(shop)!;
        createConfig(file);
        expect(loadProject(shop)).toMatchObject({ name: 'shop', services: [], scripts: [] });
        expect(() => createConfig(file)).toThrow('EEXIST');
    });
});

describe('include', () => {
    let dir: string;
    beforeEach(() => {
        dir = realpathSync(mkdtempSync(join(tmpdir(), 'clyde-')));
    });
    afterEach(() => {
        vi.unstubAllEnvs();
        rmSync(dir, { recursive: true });
    });

    const write = (folder: string, json: unknown) => {
        mkdirSync(join(dir, folder), { recursive: true });
        writeFileSync(join(dir, folder, 'clyde.json'), typeof json === 'string' ? json : JSON.stringify(json));
    };
    const load = (include: unknown, rest = {}) => {
        write('.', { name: 'Shop', include, ...rest });
        return loadProject(dir);
    };
    const dev = { services: { dev: { command: 'run', cwd: 'src' } }, scripts: { seed: { command: 's' } } };

    it('adds prefixed entries that run in their own folder', () => {
        write('api', dev);
        write('web', { name: 'front', ...dev });
        const project = load(['./api', { path: 'web/clyde.json' }], { services: { dev: { command: 'own' } } });
        expect(project.problems).toEqual([]);
        expect(project.services.map((s) => [s.name, s.cwd])).toEqual([
            ['dev', dir],
            ['api/dev', join(dir, 'api/src')],
            ['front/dev', join(dir, 'web/src')],
        ]);
        expect(project.scripts.map((s) => s.name)).toEqual(['api/seed', 'front/seed']);
        expect(project.origins.services.get('front/dev')).toEqual({ file: join(dir, 'web/clyde.json'), name: 'dev', prefix: 'front' });
    });

    it('finds includes under the home directory', () => {
        vi.stubEnv('HOME', join(dir, 'home'));
        write('home/auth', dev);
        expect(load(['~/auth']).services[0]!.name).toBe('auth/dev');
    });

    it('needs an alias when two includes have the same name', () => {
        write('a/api', dev);
        write('b/api', dev);
        const clash = load(['a/api', 'b/api']);
        expect(clash.services.map((s) => s.name)).toEqual(['api/dev']);
        expect(clash.problems).toEqual([expect.stringContaining('b/api: another include is named api too')]);
        const aliased = load(['a/api', { path: 'b/api', as: 'api2' }]);
        expect(aliased.services.map((s) => s.name)).toEqual(['api/dev', 'api2/dev']);
        expect(aliased.problems).toEqual([]);
    });

    it.each([
        ['missing', undefined, 'config file not found'],
        ['invalid JSON', '{', 'not valid JSON'],
        ['an invalid entry', { services: { a: {} } }, 'services.a.command'],
        ['nested', { include: ['../ok'] }, 'cannot have its own "include"'],
        ['badly named', { name: 'a/b' }, 'contains a /'],
        ['clashing with an own entry', { services: { x: { command: 'x' } } }, 'already defines bad/x'],
    ])('leaves out an include that is %s, but keeps the rest', (_, json, message) => {
        write('ok', dev);
        if (json !== undefined) write('bad', json);
        const project = load(['bad', 'ok'], { services: { 'bad/x': { command: 'own' } } });
        expect(project.services.map((s) => s.name)).toEqual(['bad/x', 'ok/dev']);
        expect(project.problems).toEqual([expect.stringContaining(message)]);
        expect(project.problems[0]).toMatch(/^bad: /);
    });

    it('includes a file only once, and never itself', () => {
        write('api', dev);
        const project = load(['api', { path: './api/clyde.json', as: 'again' }, '.']);
        expect(project.services).toHaveLength(1);
        expect(project.problems).toHaveLength(2);
    });

    it.each([
        ['api', 'include must be an array'],
        [[1], 'include[0] must be an object'],
        [[{ as: 'x' }], 'include[0].path must be a non-empty string'],
        [[{ path: 'x', as: 'a/b' }], 'include[0].as must not contain a /'],
    ])('rejects include %j', (include, message) => {
        expect(() => load(include)).toThrow(message);
    });
});
