import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { version } from '../package.json';
import { createConfig, missingConfig, parseCommand } from './cli';
import { loadProject } from './config';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'curated-')); });
afterEach(() => rmSync(dir, { recursive: true }));

it('parses arguments', () => {
    expect(parseCommand([])).toEqual({ type: 'open', path: '.' });
    expect(parseCommand(['shop'])).toEqual({ type: 'open', path: 'shop' });
    expect(parseCommand(['-v'])).toEqual({ type: 'print', text: version });
    expect(parseCommand(['--help'])).toMatchObject({ type: 'print', text: expect.stringContaining('Usage: curated') });
    expect(() => parseCommand(['a', 'b'])).toThrow('Expected one path');
    expect(() => parseCommand(['--nope'])).toThrow('--nope');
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
