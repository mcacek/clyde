import { chmodSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { ConfigError, parseProject, type ProjectConfig } from './config';
import type { Supervisor } from './supervisor';

/** The config section an entry belongs to. */
export type Kind = 'services' | 'scripts';

/** A service or script as typed by the user, before validation. */
export interface EntryDraft {
    name: string;
    command: string;
    cwd: string;
    /** Always empty for scripts. */
    port: string;
    /** `KEY=value` entries. */
    env: string[];
}

/** What the dashboard needs to edit a project. Methods throw with a message fit for the user. */
export interface ProjectEditor {
    readonly projectName: string;
    /** Directory that relative `cwd` settings start from. */
    readonly baseDir: string;
    load(kind: Kind, name: string): EntryDraft;
    /** Save an edited entry, or add one when `original` is null. */
    save(kind: Kind, original: string | null, draft: EntryDraft): void;
    /** Stops the process if needed, then removes the entry. */
    remove(kind: Kind, name: string): Promise<void>;
    renameProject(name: string): void;
}

type Json = Record<string, unknown>;
type RawProject = Json & { services: Record<string, Json>; scripts?: Record<string, Json> };

/**
 * Edits the project's config file and applies the result to the supervisors.
 *
 * Every change starts from the file as it is now and touches only what was
 * edited, so unknown keys and edits made in another program are kept.
 */
export class ConfigFileEditor implements ProjectEditor {
    readonly baseDir: string;

    constructor(
        private readonly file: string,
        public projectName: string,
        private readonly supervisors: Record<Kind, Supervisor>,
    ) {
        this.baseDir = dirname(file);
    }

    load(kind: Kind, name: string): EntryDraft {
        // Raw values, so a relative directory is shown the way it was written.
        const entry = requireEntry(this.read().json[kind], name);
        return {
            name,
            command: String(entry.command),
            cwd: entry.cwd === undefined ? '' : String(entry.cwd),
            port: entry.port === undefined ? '' : String(entry.port),
            env: Object.entries((entry.env ?? {}) as Json).map(([key, value]) => `${key}=${value}`),
        };
    }

    save(kind: Kind, original: string | null, draft: EntryDraft): void {
        const name = draft.name.trim();
        if (name === '') throw new ConfigError('Name is required');
        if (draft.command.trim() === '') throw new ConfigError('Command is required');
        const port = draft.port.trim();
        if (port !== '' && !(/^\d+$/.test(port) && Number(port) >= 1 && Number(port) <= 65535)) {
            throw new ConfigError('Port must be a number between 1 and 65535');
        }
        const env = parseEnv(draft.env);

        const renamed = original !== null && original !== name;
        if (renamed && this.isActive(kind, original)) throw new ConfigError(`Stop ${original} before renaming it`);

        this.change((json) => {
            const section = json[kind] ?? {};
            const existing = original === null ? {} : requireEntry(section, original);
            if (name !== original && Object.hasOwn(section, name)) {
                throw new ConfigError(`A ${kind === 'services' ? 'service' : 'script'} named ${name} already exists`);
            }
            const entry: Json = { ...existing, command: draft.command.trim() };
            setOrDelete(entry, 'cwd', draft.cwd.trim() || undefined);
            setOrDelete(entry, 'port', port === '' ? undefined : Number(port));
            setOrDelete(entry, 'env', Object.keys(env).length === 0 ? undefined : env);

            const entries = Object.entries(section);
            if (original === null) entries.push([name, entry]);
            json[kind] = Object.fromEntries(
                entries.map(([key, value]) => (key === original ? [name, entry] : [key, value])),
            );
        }, renamed ? () => this.supervisors[kind].renameStopped(original, name) : undefined);
    }

    async remove(kind: Kind, name: string): Promise<void> {
        await this.supervisors[kind].stop(name);
        this.change((json) => { delete json[kind]?.[name]; });
        this.supervisors[kind].forget(name);
    }

    renameProject(name: string): void {
        if (name.trim() === '') throw new ConfigError('Name is required');
        this.change((json) => { json.name = name.trim(); });
    }

    private isActive(kind: Kind, name: string): boolean {
        const status = this.supervisors[kind].getStates().find((s) => s.config.name === name)?.status;
        return status !== undefined && status !== 'stopped' && status !== 'crashed';
    }

    private read(): { json: RawProject; indent: string; project: ProjectConfig } {
        const text = readFileSync(this.file, 'utf8');
        let json: RawProject;
        try {
            json = JSON.parse(text) as RawProject;
        } catch (err) {
            throw new ConfigError(`${this.file} is not valid JSON: ${(err as Error).message}`);
        }
        const indent = /^[ \t]+(?=")/m.exec(text)?.[0] ?? '    ';
        return { json, indent, project: parseProject(json, this.baseDir) };
    }

    private change(edit: (json: RawProject) => void, beforeApply?: () => void): void {
        const { json, indent } = this.read();
        edit(json);
        const project = parseProject(json, this.baseDir); // never write a config we could not load

        // Write then rename, so a failure cannot leave a half-written config.
        const temp = `${this.file}.${process.pid}.tmp`;
        writeFileSync(temp, `${JSON.stringify(json, null, indent)}\n`);
        chmodSync(temp, statSync(this.file).mode);
        renameSync(temp, this.file);

        this.projectName = project.name;
        beforeApply?.();
        this.supervisors.services.reconfigure(project.services);
        this.supervisors.scripts.reconfigure(project.scripts);
    }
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
