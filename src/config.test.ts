import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createConfig, loadProject, missingConfig, parseProject } from './config';

describe('parseProject', () => {
    it('applies defaults and resolves cwd against the config directory', () => {
        const project = parseProject(
            { name: 'Shop', services: { api: { command: 'run-api', cwd: 'api', port: 3000 }, worker: { command: 'w' } }, scripts: { seed: { command: 's' } } },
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
        [{ services: { a: { command: 'x' } } }, 'name must be a non-empty string'],
        [{ name: 'p' }, 'services must be an object'],
        [{ name: 'p', services: {}, scripts: { a: {} } }, 'scripts.a.command must be a non-empty string'],
        [{ name: 'p', services: { a: {} } }, 'services.a.command must be a non-empty string'],
        [{ name: 'p', services: { a: { command: 'x', port: '80' } } }, 'services.a.port must be an integer'],
        [{ name: 'p', services: { a: { command: 'x', env: { N: 1 } } } }, 'services.a.env.N must be a string'],
    ])('rejects %j', (json, message) => {
        expect(() => parseProject(json, '/')).toThrow(message);
    });
});

describe('loadProject', () => {
    let dir: string;
    beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'curated-')); });
    afterEach(() => rmSync(dir, { recursive: true }));

    it('accepts a directory or a file path', () => {
        const file = join(dir, 'curated.json');
        writeFileSync(file, JSON.stringify({ name: 'p', services: { a: { command: 'x' } } }));
        expect(loadProject(dir)).toEqual(loadProject(file));
        expect(loadProject(dir).services[0]!.cwd).toBe(dir);
    });

    it('names the file in errors', () => {
        const file = join(dir, 'curated.json');
        expect(() => loadProject(dir)).toThrow(`Cannot read project config ${file}`);
        writeFileSync(file, '{');
        expect(() => loadProject(dir)).toThrow(`${file} is not valid JSON`);
    });

    it('offers a config only for a folder that lacks one', () => {
        expect(missingConfig(dir)).toBe(join(dir, 'curated.json'));
        expect(missingConfig(join(dir, 'missing'))).toBeUndefined();
        writeFileSync(join(dir, 'curated.json'), '{}');
        expect(missingConfig(dir)).toBeUndefined();
        expect(missingConfig(join(dir, 'curated.json'))).toBeUndefined();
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
