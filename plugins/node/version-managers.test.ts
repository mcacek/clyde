import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Env } from 'clyde/plugin';
import { fnm } from './fnm';
import { nvm } from './nvm';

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

describe('fnm', () => {
    /** Stands in for fnm: prepends a folder to PATH and runs what follows `--`. */
    const install = (script = `while [ "$1" != -- ]; do shift; done; shift; PATH="/node:$PATH" exec "$@"`) => {
        writeFileSync(join(dir, 'bin', 'fnm'), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    };
    const pin = (name: string, content: string) => writeFileSync(join(dir, 'repo', name), content);

    it.each(['.node-version', '.nvmrc'])("uses the version in a parent folder's %s", async (name) => {
        install();
        pin(name, '20');
        expect(await fnm.environment({ cwd, env })).toEqual({ PATH: `/node:${env.PATH}` });
    });

    it("follows fnm's own setting for package.json engines", async () => {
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

describe('nvm', () => {
    /** Stands in for nvm.sh: defines the shell function, which prepends a folder to PATH. */
    const install = (folder: string, body = `echo "Now using node"; NVM_BIN=/nvm/bin; NVM_INC=/nvm/include; PATH="/nvm/bin:$PATH"`) => {
        mkdirSync(join(dir, folder), { recursive: true });
        writeFileSync(join(dir, folder, 'nvm.sh'), `echo loading\nnvm() {\n${body}\n}\n`);
        return join(dir, folder);
    };
    const pin = (name = '.nvmrc') => writeFileSync(join(dir, 'repo', name), '20');
    beforeEach(() => {
        env.HOME = join(dir, 'home');
    });

    it.each([
        ['home/.nvm', {}],
        ['home/.config/nvm', {}],
        ['custom', { NVM_DIR: 'custom' }],
    ])("uses the version in a parent folder's .nvmrc, with nvm in %s", async (folder, extra: { NVM_DIR?: string }) => {
        const NVM_DIR = install(folder);
        if (extra.NVM_DIR) env.NVM_DIR = join(dir, extra.NVM_DIR);
        pin();
        expect(await nvm.environment({ cwd, env })).toEqual({
            PATH: `/nvm/bin:${env.PATH}`,
            NVM_DIR,
            NVM_BIN: '/nvm/bin',
            NVM_INC: '/nvm/include',
        });
    });

    it('does nothing without an .nvmrc, or without nvm', async () => {
        pin();
        expect(await nvm.environment({ cwd, env })).toBeUndefined();
        install('home/.nvm', 'return 1');
        rmSync(join(dir, 'repo', '.nvmrc'));
        pin('.node-version'); // nvm does not read this one
        expect(await nvm.environment({ cwd, env })).toBeUndefined();
    });

    it('reports a version that is not installed, without colors', async () => {
        install('home/.nvm', `printf '\\033[31mN/A: version "v20" is not yet installed.\\033[0m\\n\\nRun nvm install\\n' >&2; return 3`);
        pin();
        await expect(nvm.environment({ cwd, env })).rejects.toThrow(/^N\/A: version "v20" is not yet installed\. Run nvm install$/);
    });
});
