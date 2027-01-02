import { chmodSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { ConfigError, loadProject, parseProject, type Kind, type LoadedProject, type Origin } from './config';
import type { Supervisor } from './supervisor';

/** A service or script as typed by the user, before validation. */
export interface EntryDraft {
    /** As in the defining file, so without an include's prefix. */
    name: string;
    command: string;
    cwd: string;
    /** Always empty for scripts. */
    port: string;
    /** `KEY=value` entries. */
    env: string[];
}

/** The file an entry is, or would be, saved in. */
export interface EntryLocation {
    file: string;
    /** Directory that a relative `cwd` starts from. */
    baseDir: string;
    /** The file is an included one, which other projects may use too. */
    included: boolean;
}

/** What the dashboard needs to edit a project. Methods throw with a message fit for the user. */
export interface ProjectEditor {
    readonly projectName: string;
    /** Includes that could not be loaded, and why. */
    readonly problems: readonly string[];
    /** Where an entry is defined, or where a new one goes when `name` is null. */
    locate(kind: Kind, name: string | null): EntryLocation;
    load(kind: Kind, name: string): EntryDraft;
    /** Save an edited entry, or add one when `original` is null. Returns its name in the project. */
    save(kind: Kind, original: string | null, draft: EntryDraft): string;
    /** Stops the process if needed, then removes the entry. */
    remove(kind: Kind, name: string): Promise<void>;
    renameProject(name: string): void;
    /** Pick up changes made to the files by other programs. */
    reload(): void;
}

type Json = Record<string, unknown>;
type RawConfig = Json & Partial<Record<Kind, Record<string, Json>>>;

/**
 * Edits the project's config files and applies the result to the supervisors.
 * An included entry is edited in the file that defines it.
 *
 * Every change starts from the file as it is now and touches only what was
 * edited, so unknown keys and edits made in another program are kept.
 */
export class ConfigFileEditor implements ProjectEditor {
    projectName: string;
    problems: readonly string[];
    private readonly file: string;

    constructor(
        project: LoadedProject,
        private readonly supervisors: Record<Kind, Supervisor>,
    ) {
        this.file = project.file;
        this.projectName = project.name;
        this.problems = project.problems;
    }

    locate(kind: Kind, name: string | null): EntryLocation {
        const file = name === null ? this.file : requireOrigin(loadProject(this.file), kind, name).file;
        return { file, baseDir: dirname(file), included: file !== this.file };
    }

    load(kind: Kind, name: string): EntryDraft {
        const origin = requireOrigin(loadProject(this.file), kind, name);
        // Raw values, so a relative directory is shown the way it was written.
        const entry = requireEntry(readConfig(origin.file).json[kind], origin.name);
        return {
            name: origin.name,
            command: String(entry.command),
            cwd: entry.cwd === undefined ? '' : String(entry.cwd),
            port: entry.port === undefined ? '' : String(entry.port),
            env: Object.entries((entry.env ?? {}) as Json).map(([key, value]) => `${key}=${value}`),
        };
    }

    save(kind: Kind, original: string | null, draft: EntryDraft): string {
        const localName = draft.name.trim();
        if (localName === '') throw new ConfigError('Name is required');
        if (draft.command.trim() === '') throw new ConfigError('Command is required');
        const port = draft.port.trim();
        if (port !== '' && !(/^\d+$/.test(port) && Number(port) >= 1 && Number(port) <= 65535)) {
            throw new ConfigError('Port must be a number between 1 and 65535');
        }
        const env = parseEnv(draft.env);

        const project = loadProject(this.file);
        const origin: Origin | null = original === null ? null : requireOrigin(project, kind, original);
        const name = origin?.prefix === undefined ? localName : `${origin.prefix}/${localName}`;
        if (name !== original && project.origins[kind].has(name)) {
            throw new ConfigError(`A ${kind === 'services' ? 'service' : 'script'} named ${name} already exists`);
        }
        const renamed = original !== null && original !== name;
        if (renamed && this.isActive(kind, original)) throw new ConfigError(`Stop ${original} before renaming it`);

        this.change(
            origin?.file ?? this.file,
            (json) => {
                const section = json[kind] ?? {};
                const existing = origin === null ? {} : requireEntry(section, origin.name);
                const entry: Json = { ...existing, command: draft.command.trim() };
                setOrDelete(entry, 'cwd', draft.cwd.trim() || undefined);
                setOrDelete(entry, 'port', port === '' ? undefined : Number(port));
                setOrDelete(entry, 'env', Object.keys(env).length === 0 ? undefined : env);

                const entries = Object.entries(section);
                if (origin === null) entries.push([localName, entry]);
                json[kind] = Object.fromEntries(entries.map(([key, value]) => (key === origin?.name ? [localName, entry] : [key, value])));
            },
            renamed ? () => this.supervisors[kind].renameStopped(original, name) : undefined,
        );
        return name;
    }

    async remove(kind: Kind, name: string): Promise<void> {
        const project = loadProject(this.file);
        const origin = project.origins[kind].get(name);
        // It may be defined in an include that is broken right now, and would come back later.
        if (!origin && project.problems.length > 0) {
            throw new ConfigError(`Cannot find where ${name} is defined. Fix the includes first`);
        }
        await this.supervisors[kind].stop(name);
        if (origin)
            this.change(origin.file, (json) => {
                delete json[kind]?.[origin.name];
            });
        else this.reload(); // a leftover process whose entry is already gone
        this.supervisors[kind].forget(name);
    }

    renameProject(name: string): void {
        if (name.trim() === '') throw new ConfigError('Name is required');
        this.change(this.file, (json) => {
            json.name = name.trim();
        });
    }

    reload(): void {
        this.apply(loadProject(this.file));
    }

    private isActive(kind: Kind, name: string): boolean {
        const status = this.supervisors[kind].getStates().find((s) => s.config.name === name)?.status;
        return status !== undefined && status !== 'stopped' && status !== 'crashed';
    }

    private change(file: string, edit: (json: RawConfig) => void, beforeApply?: () => void): void {
        const { json, indent } = readConfig(file);
        edit(json);
        parseProject(json, dirname(file)); // never write a config we could not load

        // Write then rename, so a failure cannot leave a half-written config.
        const temp = `${file}.${process.pid}.tmp`;
        writeFileSync(temp, `${JSON.stringify(json, null, indent)}\n`);
        chmodSync(temp, statSync(file).mode);
        renameSync(temp, file);

        const project = loadProject(this.file);
        beforeApply?.();
        this.apply(project);
    }

    private apply(project: LoadedProject): void {
        this.projectName = project.name;
        this.problems = project.problems;
        this.supervisors.services.reconfigure(project.services);
        this.supervisors.scripts.reconfigure(project.scripts);
    }
}

function readConfig(file: string): { json: RawConfig; indent: string } {
    const text = readFileSync(file, 'utf8');
    let json: RawConfig;
    try {
        json = JSON.parse(text) as RawConfig;
    } catch (err) {
        throw new ConfigError(`${file} is not valid JSON: ${(err as Error).message}`);
    }
    parseProject(json, dirname(file));
    return { json, indent: /^[ \t]+(?=")/m.exec(text)?.[0] ?? '    ' };
}

function requireOrigin(project: LoadedProject, kind: Kind, name: string): Origin {
    const origin = project.origins[kind].get(name);
    if (!origin) throw new ConfigError(`${name} is no longer in the config file`);
    return origin;
}

function requireEntry(section: Record<string, Json> | undefined, name: string): Json {
    if (!section || !Object.hasOwn(section, name)) throw new ConfigError(`${name} is no longer in the config file`);
    return section[name]!;
}

function setOrDelete(target: Json, key: string, value: unknown): void {
    if (value === undefined) delete target[key];
    else target[key] = value;
}

function parseEnv(entries: string[]): Record<string, string> {
    const env = new Map<string, string>();
    for (const entry of entries) {
        if (entry.trim() === '') continue;
        const eq = entry.indexOf('=');
        const key = entry.slice(0, eq).trim();
        if (eq < 0 || key === '') throw new ConfigError(`Env must look like KEY=value: ${entry.trim()}`);
        if (env.has(key)) throw new ConfigError(`Env has ${key} more than once`);
        env.set(key, entry.slice(eq + 1));
    }
    return Object.fromEntries(env);
}
