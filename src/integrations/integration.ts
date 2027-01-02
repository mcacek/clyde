import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';

export type Env = Record<string, string | undefined>;

export interface LaunchContext {
    /** The folder the process will run in. */
    cwd: string;
    /** The environment so far. Do not modify it. */
    env: Env;
}

/**
 * Support for a tool that normally works through a shell hook, such as a version
 * manager that switches on `cd`. Processes are not started from an interactive
 * shell, so without an integration they get whatever clyde was launched with.
 *
 * To add one, implement this and list it in `index.ts`.
 */
export interface Integration {
    /** Shown in errors, and its key in the user's settings. */
    name: string;
    /** One short line for the settings screen. */
    description: string;
    /** What it sets up, such as `node`. Of the integrations that provide the same thing, only the first that applies is used. */
    provides?: string;
    /**
     * The variables to set for a process, or undefined when the tool is not
     * installed or the folder does not use it. Runs at every start, so keep it
     * fast. Throw if the folder does use the tool but it fails: that stops the
     * launch, which is better than running with the wrong environment.
     */
    environment(context: LaunchContext): Promise<Env | undefined>;
}

/** Apply the integrations in order; each one sees the changes of those before it. */
export async function resolveEnvironment(integrations: readonly Integration[], context: LaunchContext): Promise<Env> {
    let { env } = context;
    const provided = new Set<string>();
    for (const integration of integrations) {
        const { provides } = integration;
        if (provides !== undefined && provided.has(provides)) continue;
        try {
            const changes = await integration.environment({ ...context, env });
            if (!changes) continue;
            env = { ...env, ...changes };
            if (provides !== undefined) provided.add(provides);
        } catch (err) {
            throw new Error(`${integration.name}: ${(err as Error).message}`);
        }
    }
    return env;
}

const TOOL_TIMEOUT_MS = 10_000;

/** Run a tool in the process's folder and return its output, or undefined if it is not installed. */
export function runTool(command: string, args: string[], { cwd, env }: LaunchContext): Promise<string | undefined> {
    return new Promise((resolve, reject) => {
        // The casts are for bun's types, which want NODE_ENV and the like to be present.
        const options = { cwd, env: env as NodeJS.ProcessEnv, timeout: TOOL_TIMEOUT_MS };
        execFile(command, args, options, (err, stdout, stderr) => {
            if (!err) resolve(stdout);
            else if (err.code as unknown === 'ENOENT') resolve(undefined);
            else if (err.killed) reject(new Error(`no answer after ${TOOL_TIMEOUT_MS / 1000} seconds`));
            else reject(new Error(stripVTControlCharacters(stderr).trim().replace(/^error:\s*/i, '').replace(/\s*\n\s*/g, ' ') || err.message));
        });
    });
}

/** The closest of the named files, looking in `dir` and then in each parent. */
export function findUp(dir: string, names: string[], accept: (file: string) => boolean = () => true): string | undefined {
    for (let current = dir; ; current = dirname(current)) {
        const file = names.map((name) => join(current, name)).find((path) => existsSync(path) && accept(path));
        if (file) return file;
        if (dirname(current) === current) return undefined;
    }
}
