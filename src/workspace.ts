import { existsSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { ConfigError, createConfig, expandHome, loadProject, missingConfig, type ServiceConfig } from './config';
import { ConfigFileEditor, type ProjectEditor } from './config-editor';
import type { Plugin } from './plugin';
import { BUILTIN_PLUGINS, integrationsOf, isEnabled } from './plugins';
import { ProjectRegistry } from './project-registry';
import { projectStateDir, RunStore, stateBaseDir } from './run-store';
import { SettingsStore } from './settings';
import { isRunning, Supervisor } from './supervisor';

/** The open project. */
export interface Session {
    file: string;
    services: Supervisor;
    scripts: Supervisor;
    editor: ProjectEditor;
}

export interface ProjectSummary {
    file: string;
    name: string;
    /** Running services and scripts. */
    running: number;
    /** Why the project cannot be opened. */
    error?: string;
}

/** What the project picker needs. Methods throw with a message fit for the user. */
export interface ProjectSwitcher {
    readonly currentFile: string | undefined;
    projects(): ProjectSummary[];
    /** Open a config file, or a folder containing one. Opening the current project reloads it. */
    open(path: string): void;
    /** Open a folder's project, creating its config if there is none. */
    addFolder(folder: string): void;
    /** Drop a project from the list. Its files are not touched. */
    forget(file: string): void;
}

/** The known projects, and the one that is open. */
export class Workspace implements ProjectSwitcher {
    session: Session | undefined;
    readonly settings = new SettingsStore();
    private readonly registry = new ProjectRegistry(join(stateBaseDir(), 'projects.json'));

    constructor(readonly plugins: readonly Plugin[] = BUILTIN_PLUGINS) {}

    get currentFile(): string | undefined {
        return this.session?.file;
    }

    projects(): ProjectSummary[] {
        return this.registry.list().map((file) => {
            const running = countRunning(file);
            try {
                return { file, running, name: loadProject(file).name };
            } catch (err) {
                const error = existsSync(file) ? (err as Error).message : 'The config file no longer exists';
                return { file, running, name: basename(dirname(file)), error };
            }
        });
    }

    open(path: string): void {
        const project = loadProject(path); // throws before the open project is closed
        this.registry.add(project.file);
        if (project.file === this.session?.file) return this.session.editor.reload();

        this.close();
        const stateDir = projectStateDir(project.file);
        const enabledIntegrations = () => {
            const { settings } = this.settings.read();
            return integrationsOf(this.plugins).filter((integration) => isEnabled(integration, settings));
        };
        const supervise = (entries: ServiceConfig[], dir: string) => (
            new Supervisor(entries, new RunStore(dir), undefined, enabledIntegrations)
        );
        const services = supervise(project.services, stateDir);
        const scripts = supervise(project.scripts, join(stateDir, 'scripts'));
        const editor = new ConfigFileEditor(project, { services, scripts });
        this.session = { file: project.file, services, scripts, editor };
    }

    addFolder(folder: string): void {
        if (folder.trim() === '') throw new ConfigError('Folder is required');
        const path = resolve(expandHome(folder.trim()));
        if (!existsSync(path)) throw new ConfigError(`${path} does not exist`);
        const missing = missingConfig(path);
        if (missing) createConfig(missing);
        this.open(path);
    }

    forget(file: string): void {
        // Forgetting a project would hide its processes. One that cannot be opened has to go regardless.
        const project = this.projects().find((p) => p.file === file);
        if (project && !project.error && project.running > 0) {
            throw new ConfigError(`${project.name} has running processes. Stop them before removing it`);
        }
        this.registry.remove(file);
    }

    /** Stop watching the open project. Its processes keep running. */
    close(): void {
        this.session?.services.dispose();
        this.session?.scripts.dispose();
        this.session = undefined;
    }
}

function countRunning(file: string): number {
    const stateDir = projectStateDir(file);
    return [stateDir, join(stateDir, 'scripts')]
        .filter((dir) => existsSync(dir)) // opening a store would create it
        .flatMap((dir) => new RunStore(dir).list())
        .filter(isRunning).length;
}
