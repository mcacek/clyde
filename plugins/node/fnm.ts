import { readFileSync } from 'node:fs';
import { findUp, runTool, type Integration } from 'clyde/plugin';

/**
 * Runs processes with the Node version their folder asks for. This covers
 * corepack too, whose `pnpm` and `yarn` are installed next to each Node version.
 */
export const fnm: Integration = {
    name: 'fnm',
    description: 'Run with the Node version the folder pins',
    provides: 'node',
    async environment(context) {
        // Without a version file fnm would switch to its default version.
        const { cwd, env } = context;
        const pinned =
            findUp(cwd, ['.node-version', '.nvmrc']) ??
            (env.FNM_RESOLVE_ENGINES === 'true' ? findUp(cwd, ['package.json'], hasNodeEngine) : undefined);
        if (!pinned) return undefined;

        const path = await runTool(
            'fnm',
            ['exec', '--version-file-strategy=recursive', '--log-level=error', '--', 'sh', '-c', 'printf %s "$PATH"'],
            context,
        );
        return path ? { PATH: path } : undefined;
    },
};

function hasNodeEngine(packageJson: string): boolean {
    try {
        return typeof JSON.parse(readFileSync(packageJson, 'utf8')).engines?.node === 'string';
    } catch {
        return false;
    }
}
