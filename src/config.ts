import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

export const CONFIG_FILENAME = 'curated.json';

/** Something the project runs: a long-lived service, or a script that is expected to finish. */
export interface ServiceConfig {
    name: string;
    /** Shell command that runs the service in the foreground. */
    command: string;
    /** Absolute working directory. */
    cwd: string;
    env: Record<string, string>;
    /** When set, the service counts as running once this port accepts connections. */
    port?: number;
}

export interface ProjectConfig {
    name: string;
    services: ServiceConfig[];
    /** Run on demand. Never have a port. */
    scripts: ServiceConfig[];
}

export interface LoadedProject extends ProjectConfig {
    /** Absolute path of the config file, with symlinks resolved. */
    file: string;
}

export class ConfigError extends Error {}

/** Load a project from a config file, or from a directory containing `curated.json`. */
export function loadProject(path: string): LoadedProject {
    let file = resolve(path);
    let raw: string;
    try {
        if (statSync(file).isDirectory()) file = join(file, CONFIG_FILENAME);
        file = realpathSync(file);
        raw = readFileSync(file, 'utf8');
    } catch (err) {
        throw new ConfigError(`Cannot read project config ${file}: ${(err as Error).message}`);
    }

    let json: unknown;
    try {
        json = JSON.parse(raw);
    } catch (err) {
        throw new ConfigError(`${file} is not valid JSON: ${(err as Error).message}`);
    }

    try {
        return { ...parseProject(json, dirname(file)), file };
    } catch (err) {
        if (err instanceof ConfigError) throw new ConfigError(`${file}: ${err.message}`);
        throw err;
    }
}

/** The config file to create when `path` is a folder without one, otherwise undefined. */
export function missingConfig(path: string): string | undefined {
    const dir = resolve(path);
    if (!existsSync(dir) || !statSync(dir).isDirectory()) return undefined;
    const file = join(dir, CONFIG_FILENAME);
    return existsSync(file) ? undefined : file;
}

/** Create an empty project named after its folder. Never overwrites a file. */
export function createConfig(file: string): void {
    const name = basename(resolve(file, '..')) || 'project';
    writeFileSync(file, `${JSON.stringify({ name, services: {}, scripts: {} }, null, 4)}\n`, { flag: 'wx' });
}

/** Validate parsed JSON. Relative service directories resolve against `baseDir`. */
export function parseProject(json: unknown, baseDir: string): ProjectConfig {
    const root = asObject(json, 'config');
    const services = Object.entries(asObject(root.services, 'services'));
    const scripts = Object.entries(root.scripts === undefined ? {} : asObject(root.scripts, 'scripts'));

    return {
        name: asString(root.name, 'name'),
        services: services.map(([name, value]) => parseService(`services.${name}`, name, value, baseDir)),
        scripts: scripts.map(([name, value]) => parseCommand(`scripts.${name}`, name, asObject(value, `scripts.${name}`), baseDir)),
    };
}

function parseService(at: string, name: string, value: unknown, baseDir: string): ServiceConfig {
    const service = asObject(value, at);
    const { port } = service;
    if (port !== undefined && !(Number.isInteger(port) && (port as number) > 0 && (port as number) < 65536)) {
        throw new ConfigError(`${at}.port must be an integer between 1 and 65535`);
    }
    return { ...parseCommand(at, name, service, baseDir), port: port as number | undefined };
}

/** The settings that services and scripts share. */
function parseCommand(at: string, name: string, entry: Record<string, unknown>, baseDir: string): ServiceConfig {
    const env = entry.env === undefined ? {} : asObject(entry.env, `${at}.env`);
    for (const [key, v] of Object.entries(env)) {
        if (typeof v !== 'string') throw new ConfigError(`${at}.env.${key} must be a string`);
    }
    return {
        name,
        command: asString(entry.command, `${at}.command`),
        cwd: resolve(baseDir, entry.cwd === undefined ? '.' : asString(entry.cwd, `${at}.cwd`)),
        env: env as Record<string, string>,
    };
}

function asObject(value: unknown, at: string): Record<string, unknown> {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new ConfigError(`${at} must be an object`);
    }
    return value as Record<string, unknown>;
}

function asString(value: unknown, at: string): string {
    if (typeof value !== 'string' || value.trim() === '') {
        throw new ConfigError(`${at} must be a non-empty string`);
    }
    return value;
}
