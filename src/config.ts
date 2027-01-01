import { readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export const CONFIG_FILENAME = 'curated.json';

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

/** Validate parsed JSON. Relative service directories resolve against `baseDir`. */
export function parseProject(json: unknown, baseDir: string): ProjectConfig {
    const root = asObject(json, 'config');
    const services = Object.entries(asObject(root.services, 'services'));
    if (services.length === 0) throw new ConfigError('services must define at least one service');

    return {
        name: asString(root.name, 'name'),
        services: services.map(([name, value]) => parseService(name, value, baseDir)),
    };
}

function parseService(name: string, value: unknown, baseDir: string): ServiceConfig {
    const at = `services.${name}`;
    const service = asObject(value, at);

    const env = service.env === undefined ? {} : asObject(service.env, `${at}.env`);
    for (const [key, v] of Object.entries(env)) {
        if (typeof v !== 'string') throw new ConfigError(`${at}.env.${key} must be a string`);
    }

    const { port } = service;
    if (port !== undefined && !(Number.isInteger(port) && (port as number) > 0 && (port as number) < 65536)) {
        throw new ConfigError(`${at}.port must be an integer between 1 and 65535`);
    }

    return {
        name,
        command: asString(service.command, `${at}.command`),
        cwd: resolve(baseDir, service.cwd === undefined ? '.' : asString(service.cwd, `${at}.cwd`)),
        env: env as Record<string, string>,
        port: port as number | undefined,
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
