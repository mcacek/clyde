import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { findUp, runTool, type Env, type Integration } from './integration';

/** Homebrew keeps the script apart from NVM_DIR. */
const HOMEBREW_SCRIPTS = ['/opt/homebrew/opt/nvm/nvm.sh', '/usr/local/opt/nvm/nvm.sh'];

/** nvm is a shell function rather than a program, so it has to be loaded first. Its own output is not needed. */
const USE_PINNED_VERSION = '. "$1" --no-use >/dev/null && nvm use >/dev/null && printf "%s\\n" "$PATH" "$NVM_BIN" "$NVM_INC"';

/** Runs processes with the Node version in their folder's .nvmrc, including its corepack `pnpm` and `yarn`. */
export const nvm: Integration = {
    name: 'nvm',
    description: 'Run with the Node version in .nvmrc',
    provides: 'node',
    async environment(context) {
        const { cwd, env } = context;
        if (!findUp(cwd, ['.nvmrc'])) return undefined;
        const installed = findNvm(env);
        if (!installed) return undefined;

        const { script, dir } = installed;
        const output = await runTool('sh', ['-c', USE_PINNED_VERSION, 'sh', script], { cwd, env: { ...env, NVM_DIR: dir } });
        const [PATH, NVM_BIN, NVM_INC] = output?.split('\n') ?? [];
        return PATH ? { PATH, NVM_DIR: dir, NVM_BIN, NVM_INC } : undefined;
    },
};

/** NVM_DIR is only set if clyde was started from a shell that loads nvm, so try the default folders too. */
function findNvm(env: Env): { script: string; dir: string } | undefined {
    const home = env.HOME || homedir();
    const dirs = env.NVM_DIR ? [env.NVM_DIR] : [join(env.XDG_CONFIG_HOME || join(home, '.config'), 'nvm'), join(home, '.nvm')];
    for (const dir of dirs.filter((path) => existsSync(path))) {
        const script = [join(dir, 'nvm.sh'), ...HOMEBREW_SCRIPTS].find((path) => existsSync(path));
        if (script) return { script, dir };
    }
    return undefined;
}
