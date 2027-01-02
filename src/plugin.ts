import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';

/**
 * The interface for plugins, which they import as `clyde/plugin`. Everything a
 * plugin may rely on is in this file, so changes here can break plugins.
 */
export interface Plugin {
    /** Short and unique, such as the technology it is for. */
    name: string;
    /** The version of this interface that it was written for. */
    apiVersion: 1;
    /**
     * Find services and scripts for the config of a folder, for `clyde init --detect`.
     * Return undefined if the folder does not use this technology. Throw if it does
     * but cannot be read, so that no incomplete config is created.
     */
    detect?(context: DetectContext): Detected | undefined | Promise<Detected | undefined>;
    integrations?: readonly Integration[];
    /**
     * Recognizes processes of a tool by their command line, such as a build tool
     * that starts the actual service. Ports that they open for themselves are not
     * shown. Those of the processes they start are.
     */
    toolProcesses?: readonly RegExp[];
}

/** Gives a plugin its types. */
export function definePlugin(plugin: Plugin): Plugin {
    return plugin;
}

export interface DetectContext {
    /** The folder that gets a config. */
    dir: string;
}

/** What to put in a new config. */
export interface Detected {
    /** The project's name. Defaults to the folder's name. */
    name?: string;
    services?: Record<string, DetectedService>;
    scripts?: Record<string, DetectedScript>;
}

/** An entry as written in a config file. */
export interface DetectedScript {
    command: string;
    /** Relative to the folder. */
    cwd?: string;
    env?: Record<string, string>;
}

export interface DetectedService extends DetectedScript {
    /** Only when certain: clyde waits for this port before it counts the service as running. */
    port?: number;
}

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

const TOOL_TIMEOUT_MS = 10_000;

/** Run a tool in the process's folder and return its output, or undefined if it is not installed. */
export function runTool(command: string, args: string[], { cwd, env }: LaunchContext): Promise<string | undefined> {
    return new Promise((resolve, reject) => {
        // The casts are for bun's types, which want NODE_ENV and the like to be present.
        const options = { cwd, env: env as NodeJS.ProcessEnv, timeout: TOOL_TIMEOUT_MS };
        execFile(command, args, options, (err, stdout, stderr) => {
            if (!err) resolve(stdout);
            else if ((err.code as unknown) === 'ENOENT') resolve(undefined);
            else if (err.killed) reject(new Error(`no answer after ${TOOL_TIMEOUT_MS / 1000} seconds`));
            else
                reject(
                    new Error(
                        stripVTControlCharacters(stderr)
                            .trim()
                            .replace(/^error:\s*/i, '')
                            .replace(/\s*\n\s*/g, ' ') || err.message,
                    ),
                );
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
