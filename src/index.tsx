/** @jsxImportSource @termuijs/jsx */
import { join } from 'node:path';
import { getCurrentApp, render, unmountAll } from '@termuijs/jsx';
import { ConfigError, loadProject, type LoadedProject } from './config';
import { ConfigFileEditor } from './config-editor';
import { Dashboard } from './Dashboard';
import { projectStateDir, RunStore } from './run-store';
import { Supervisor } from './supervisor';

function loadOrExit(path: string): LoadedProject {
    try {
        return loadProject(path);
    } catch (err) {
        if (!(err instanceof ConfigError)) throw err;
        console.error(err.message);
        process.exit(1);
    }
}

const project = loadOrExit(process.argv[2] ?? '.');
const stateDir = projectStateDir(project.file);
const services = new Supervisor(project.services, new RunStore(stateDir));
const scripts = new Supervisor(project.scripts, new RunStore(join(stateDir, 'scripts')));
const editor = new ConfigFileEditor(project.file, project.name, { services, scripts });

const quit = () => {
    unmountAll();
    getCurrentApp()?.exit();
};

const exitCode = await render(<Dashboard services={services} scripts={scripts} editor={editor} onQuit={quit} />);

// Processes deliberately outlive the UI; the next launch picks them up again.
services.dispose();
scripts.dispose();
const running = [...services.getStates(), ...scripts.getStates()]
    .filter((s) => s.pid !== undefined)
    .map((s) => s.config.name);
if (running.length > 0) console.log(`Still running: ${running.join(', ')}. Reopen the dashboard to manage them.`);
process.exit(exitCode);
