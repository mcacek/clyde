import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { enabledIntegrations } from '.';
import { fnm } from './fnm';
import { resolveEnvironment, type Env, type Integration } from './integration';

let dir: string;
let cwd: string;
let env: Env;

beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'clyde-')));
    cwd = join(dir, 'repo', 'src');
    mkdirSync(cwd, { recursive: true });
    mkdirSync(join(dir, 'bin'));
    env = { PATH: `${join(dir, 'bin')}:/usr/bin:/bin` };
});
afterEach(() => rmSync(dir, { recursive: true }));

describe('resolveEnvironment', () => {
    const integration = (name: string, environment: Integration['environment']): Integration => ({ name, description: '', environment });

    it('applies integrations in order, skipping those that do not apply', async () => {
        const result = await resolveEnvironment([
            integration('a', async () => ({ A: '1', B: '1' })),
            integration('none', async () => undefined),
            integration('b', async (context) => ({ B: `${context.env.B}2` })),
        ], { cwd, env });
        expect(result).toEqual({ ...env, A: '1', B: '12' });
        expect(env).not.toHaveProperty('A');
    });

    it('names the integration that failed', async () => {
        const broken = integration('broken', async () => { throw new Error('oops'); });
        await expect(resolveEnvironment([broken], { cwd, env })).rejects.toThrow('broken: oops');
    });
});

describe('fnm', () => {
    /** Stands in for fnm: prepends a folder to PATH and runs what follows `--`. */
    const install = (script = `while [ "$1" != -- ]; do shift; done; shift; PATH="/node:$PATH" exec "$@"`) => {
        writeFileSync(join(dir, 'bin', 'fnm'), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    };
    const pin = (name: string, content: string) => writeFileSync(join(dir, 'repo', name), content);

    it.each(['.node-version', '.nvmrc'])('uses the version in a parent folder\'s %s', async (name) => {
        install();
        pin(name, '20');
        expect(await fnm.environment({ cwd, env })).toEqual({ PATH: `/node:${env.PATH}` });
    });

    it('follows fnm\'s own setting for package.json engines', async () => {
        install();
        pin('package.json', '{ "engines": { "node": ">=20" } }');
        expect(await fnm.environment({ cwd, env })).toBeUndefined();
        env.FNM_RESOLVE_ENGINES = 'true';
        expect(await fnm.environment({ cwd, env })).toBeDefined();
        pin('package.json', '{}');
        expect(await fnm.environment({ cwd, env })).toBeUndefined();
    });

    it('does nothing without a pinned version, or without fnm', async () => {
        install('exit 1');
        expect(await fnm.environment({ cwd, env })).toBeUndefined();
        rmSync(join(dir, 'bin', 'fnm'));
        pin('.nvmrc', '20');
        expect(await fnm.environment({ cwd, env })).toBeUndefined();
    });

    it('reports a version that is not installed', async () => {
        install('echo "error: Requested version v20 is not currently installed" >&2; exit 1');
        pin('.nvmrc', '20');
        await expect(fnm.environment({ cwd, env })).rejects.toThrow(/^Requested version v20 is not currently installed$/);
    });
});

it('can be turned off by name', () => {
    expect(enabledIntegrations({ integrations: {} }).map((i) => i.name)).toEqual(['fnm']);
    expect(enabledIntegrations({ integrations: { fnm: { enabled: false } } })).toEqual([]);
});
