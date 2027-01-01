import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';

export const CONFIG_FILENAME = 'clyde.json';
/** Gives editors completion and validation. Update clyde.schema.json along with the parser below. */
export const SCHEMA_URL = 'https://raw.githubusercontent.com/mcacek/clyde/main/clyde.schema.json';

/** The config section an entry belongs to. */
export type Kind = 'services' | 'scripts';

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

/** Where a service or script is defined. */
export interface Origin {
    /** Absolute path of the defining config file, with symlinks resolved. */
    file: string;
    /** Its name in that file, without the include's prefix. */
    name: string;
    /** Set when the entry comes from an included file. */
    prefix?: string;
}

/** A project with the entries of its included files, which are named `prefix/name`. */
export interface LoadedProject extends ProjectConfig {
    /** Absolute path of the config file, with symlinks resolved. */
    file: string;
    /** Every entry's origin, by its name in the project. */
    origins: Record<Kind, Map<string, Origin>>;
    /** Why some includes are left out. The rest of the project still works. */
    problems: string[];
}

interface Include {
    /** As written in the config. */
    path: string;
    as?: string;
}

export class ConfigError extends Error {}

/** Load a project from a config file, or from a directory containing `clyde.json`. */
export function loadProject(path: string): LoadedProject {
    let file = resolve(path);
    let raw: string;
    try {
        file = findConfig(file);
        raw = readFileSync(file, 'utf8');
    } catch (err) {
        if (existsSync(file) && statSync(file).isDirectory()) file = join(file, CONFIG_FILENAME);
        throw new ConfigError(`Cannot read project config ${file}: ${(err as Error).message}`);
    }

    const json = parseJson(raw, file);
    try {
        const own = parseProject(json, dirname(file));
        return addIncludes(own, parseIncludes(json), file);
    } catch (err) {
        if (err instanceof ConfigError) throw new ConfigError(`${file}: ${err.message}`);
        throw err;
    }
}

function addIncludes(own: ProjectConfig, includes: Include[], file: string): LoadedProject {
    const project: LoadedProject = {
        ...own,
        file,
        origins: { services: new Map(), scripts: new Map() },
        problems: [],
    };
    for (const kind of ['services', 'scripts'] as const) {
        for (const { name } of own[kind]) project.origins[kind].set(name, { file, name });
    }

    const files = new Set([file]);
    const prefixes = new Set<string>();
    for (const include of includes) {
        try {
            const included = loadInclude(include, dirname(file));
            const { prefix } = included;
            if (files.has(included.file)) throw new ConfigError('this file is already part of the project');
            if (prefixes.has(prefix)) throw new ConfigError(`another include is named ${prefix} too. Set "as" to rename one`);

            const qualify = (entry: ServiceConfig) => ({ ...entry, name: `${prefix}/${entry.name}` });
            const services = included.services.map(qualify);
            const scripts = included.scripts.map(qualify);
            const clash = services.find(({ name }) => project.origins.services.has(name))
                ?? scripts.find(({ name }) => project.origins.scripts.has(name));
            if (clash) throw new ConfigError(`the project already defines ${clash.name}`);

            files.add(included.file);
            prefixes.add(prefix);
            project.services = [...project.services, ...services];
            project.scripts = [...project.scripts, ...scripts];
            for (const kind of ['services', 'scripts'] as const) {
                for (const { name } of included[kind]) {
                    project.origins[kind].set(`${prefix}/${name}`, { file: included.file, name, prefix });
                }
            }
        } catch (err) {
            project.problems.push(`${include.path}: ${(err as Error).message}`);
        }
    }
    return project;
}

function loadInclude(include: Include, baseDir: string): ProjectConfig & { file: string; prefix: string } {
    let file: string;
    try {
        file = findConfig(resolve(baseDir, expandHome(include.path)));
    } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw new ConfigError('config file not found');
        throw err;
    }
    const json = parseJson(readFileSync(file, 'utf8'));
    const project = parseProject(json, dirname(file));
    // One level only, so there are no cycles and names stay short.
    if (parseIncludes(json).length > 0) throw new ConfigError('an included file cannot have its own "include"');
    const prefix = include.as ?? project.name;
    if (prefix.includes('/')) throw new ConfigError(`its name ${prefix} contains a /. Set "as" to rename it`);
    return { ...project, file, prefix };
}

/** Resolve a config file, or the one in a directory. Throws if there is none. */
function findConfig(path: string): string {
    return realpathSync(statSync(path).isDirectory() ? join(path, CONFIG_FILENAME) : path);
}

function parseJson(raw: string, file = 'the file'): unknown {
    try {
        return JSON.parse(raw);
    } catch (err) {
        throw new ConfigError(`${file} is not valid JSON: ${(err as Error).message}`);
    }
}

/** Replace a leading `~` with the home directory. */
export function expandHome(path: string): string {
    return path.replace(/^~(?=\/|$)/, homedir());
}

/** The config file to create when `path` is a folder without one, otherwise undefined. */
export function missingConfig(path: string): string | undefined {
    const dir = resolve(path);
    if (!existsSync(dir) || !statSync(dir).isDirectory()) return undefined;
    const file = join(dir, CONFIG_FILENAME);
    return existsSync(file) ? undefined : file;
}

/** An entry as written in a config file. */
export interface ConfigEntry {
    command: string;
    port?: number;
}

/** What to put in a new config. */
export interface NewConfig {
    /** Defaults to the folder's name. */
    name?: string;
    services?: Record<string, ConfigEntry>;
    scripts?: Record<string, ConfigEntry>;
}

/** Create a config file, empty by default. Never overwrites a file. */
export function createConfig(file: string, { name, services = {}, scripts = {} }: NewConfig = {}): void {
    const json = { $schema: SCHEMA_URL, name: name ?? (basename(resolve(file, '..')) || 'project'), services, scripts };
    writeFileSync(file, `${JSON.stringify(json, null, 4)}\n`, { flag: 'wx' });
}

/**
 * Validate a file's own entries; includes are not followed. Relative service
 * directories resolve against `baseDir`, which also provides the default name.
 */
export function parseProject(json: unknown, baseDir: string): ProjectConfig {
    const root = asObject(json, 'config');
    const services = Object.entries(root.services === undefined ? {} : asObject(root.services, 'services'));
    const scripts = Object.entries(root.scripts === undefined ? {} : asObject(root.scripts, 'scripts'));

    return {
        name: root.name === undefined ? basename(baseDir) || 'project' : asString(root.name, 'name'),
        services: services.map(([name, value]) => parseService(`services.${name}`, name, value, baseDir)),
        scripts: scripts.map(([name, value]) => parseCommand(`scripts.${name}`, name, asObject(value, `scripts.${name}`), baseDir)),
    };
}

function parseIncludes(json: unknown): Include[] {
    const { include } = asObject(json, 'config');
    if (include === undefined) return [];
    if (!Array.isArray(include)) throw new ConfigError('include must be an array');
    return include.map((value: unknown, i) => {
        const at = `include[${i}]`;
        if (typeof value === 'string') return { path: asString(value, at) };
        const entry = asObject(value, at);
        const as = entry.as === undefined ? undefined : asString(entry.as, `${at}.as`);
        if (as?.includes('/')) throw new ConfigError(`${at}.as must not contain a /`);
        return { path: asString(entry.path, `${at}.path`), as };
    });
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

/** The reverse of `expandHome`, for display. */
export function shortenHome(path: string): string {
    const home = homedir();
    return path === home || path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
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
