import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Ajv from 'ajv';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import schema from '../clyde.schema.json';
import { createConfig, loadProject, SCHEMA_URL } from './config';

const matchesSchema = new Ajv().compile(schema);
const service = (patch: object) => ({ services: { a: { command: 'x', ...patch } } });
const script = (patch: object) => ({ scripts: { a: { command: 'x', ...patch } } });

let dir: string;
let file: string;
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'clyde-'));
    file = join(dir, 'clyde.json');
});
afterEach(() => rmSync(dir, { recursive: true }));

function loads(json: unknown): boolean {
    writeFileSync(file, JSON.stringify(json));
    try {
        loadProject(file);
        return true;
    } catch {
        return false;
    }
}

// The schema and the loader are written separately, so check that they agree.
describe('the schema and the loader', () => {
    it.each([
        {},
        { $schema: SCHEMA_URL, name: 'Shop', services: {}, scripts: {}, include: [] },
        service({ cwd: './api', port: 1, env: { A: '1' } }),
        service({ port: 65535 }),
        script({ cwd: '~', env: {} }),
        { include: ['./api', { path: '~/auth' }, { path: 'b', as: 'my api' }] },
    ])('both accept %j', (json) => {
        expect(matchesSchema(json)).toBe(true);
        expect(loads(json)).toBe(true);
    });

    it.each([
        [[]],
        [{ name: ' ' }],
        [{ name: 1 }],
        [{ services: [] }],
        [{ scripts: null }],
        [{ services: { a: {} } }],
        [{ services: { a: 'run' } }],
        [service({ command: ' ' })],
        [service({ cwd: '' })],
        [service({ port: '80' })],
        [service({ port: 0 })],
        [service({ port: 65536 })],
        [service({ port: 1.5 })],
        [service({ env: { A: 1 } })],
        [script({ command: '' })],
        [script({ env: [] })],
        [{ include: './api' }],
        [{ include: [''] }],
        [{ include: [{ as: 'x' }] }],
        [{ include: [{ path: 'x', as: 'a/b' }] }],
        [{ include: [{ path: 'x', as: ' ' }] }],
    ])('both reject %j', (json) => {
        expect(matchesSchema(json)).toBe(false);
        expect(loads(json)).toBe(false);
    });
});

// The loader ignores these, so only the editor can point out a likely typo.
it.each([{ servcies: {} }, service({ prot: 80 }), script({ port: 80 })])('flags the unknown key in %j', (json) => {
    expect(matchesSchema(json)).toBe(false);
    expect(loads(json)).toBe(true);
});

it('is referenced by new configs and the example', () => {
    createConfig(file);
    for (const path of [file, 'clyde.example.json']) {
        const json = JSON.parse(readFileSync(path, 'utf8'));
        expect(json.$schema).toBe(schema.$id);
        expect(matchesSchema(json)).toBe(true);
    }
    expect(SCHEMA_URL).toBe(schema.$id);
});
