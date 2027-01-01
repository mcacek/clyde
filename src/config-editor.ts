import { chmodSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { ConfigError, parseProject, type ProjectConfig } from './config';
import type { Supervisor } from './supervisor';

/** A service as typed by the user, before validation. */
export interface ServiceDraft {
    name: string;
    command: string;
    cwd: string;
    port: string;
    /** `KEY=value` entries. */
    env: string[];
}

/** What the dashboard needs to edit a project. Methods throw with a message fit for the user. */
export interface ProjectEditor {
    readonly projectName: string;
    /** Directory that relative service directories start from. */
    readonly baseDir: string;
    loadService(name: string): ServiceDraft;
    /** Save an edited service, or add one when `original` is null. */
    saveService(original: string | null, draft: ServiceDraft): void;
    /** Stops the service if needed, then removes it. */
    deleteService(name: string): Promise<void>;
    renameProject(name: string): void;
}

type Json = Record<string, unknown>;
type RawProject = Json & { services: Record<string, Json> };

/**
 * Edits the project's config file and applies the result to the supervisor.
 *
 * Every change starts from the file as it is now and touches only what was
 * edited, so unknown keys and edits made in another program are kept.
 */
export class ConfigFileEditor implements ProjectEditor {
    readonly baseDir: string;

    constructor(
        private readonly file: string,
        public projectName: string,
        private readonly supervisor: Supervisor,
    ) {
        this.baseDir = dirname(file);
    }

    loadService(name: string): ServiceDraft {
        // Raw values, so a relative directory is shown the way it was written.
        const service = requireService(this.read().json, name);
        return {
            name,
            command: String(service.command),
            cwd: service.cwd === undefined ? '' : String(service.cwd),
            port: service.port === undefined ? '' : String(service.port),
            env: Object.entries((service.env ?? {}) as Json).map(([key, value]) => `${key}=${value}`),
        };
    }

    saveService(original: string | null, draft: ServiceDraft): void {
        const name = draft.name.trim();
        if (name === '') throw new ConfigError('Name is required');
        if (draft.command.trim() === '') throw new ConfigError('Command is required');
        const port = draft.port.trim();
        if (port !== '' && !(/^\d+$/.test(port) && Number(port) >= 1 && Number(port) <= 65535)) {
            throw new ConfigError('Port must be a number between 1 and 65535');
        }
        const env = parseEnv(draft.env);

        const renamed = original !== null && original !== name;
        if (renamed && this.isActive(original)) throw new ConfigError(`Stop ${original} before renaming it`);

        this.change((json) => {
            const existing = original === null ? {} : requireService(json, original);
            if (name !== original && Object.hasOwn(json.services, name)) {
                throw new ConfigError(`A service named ${name} already exists`);
            }
            const service: Json = { ...existing, command: draft.command.trim() };
            setOrDelete(service, 'cwd', draft.cwd.trim() || undefined);
            setOrDelete(service, 'port', port === '' ? undefined : Number(port));
            setOrDelete(service, 'env', Object.keys(env).length === 0 ? undefined : env);

            const entries = Object.entries(json.services);
            if (original === null) entries.push([name, service]);
            json.services = Object.fromEntries(
                entries.map(([key, value]) => (key === original ? [name, service] : [key, value])),
            );
        }, renamed ? () => this.supervisor.renameStopped(original, name) : undefined);
    }

    async deleteService(name: string): Promise<void> {
        await this.supervisor.stop(name);
        this.change((json) => { delete json.services[name]; });
        this.supervisor.forget(name);
    }

    renameProject(name: string): void {
        if (name.trim() === '') throw new ConfigError('Name is required');
        this.change((json) => { json.name = name.trim(); });
    }

    private isActive(name: string): boolean {
        const status = this.supervisor.getStates().find((s) => s.config.name === name)?.status;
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
        this.supervisor.reconfigure(project.services);
    }
}

function requireService(json: RawProject, name: string): Json {
    if (!Object.hasOwn(json.services, name)) throw new ConfigError(`${name} is no longer in the config file`);
    return json.services[name]!;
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
