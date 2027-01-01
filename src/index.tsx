/** @jsxImportSource @termuijs/jsx */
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
const supervisor = new Supervisor(project.services, new RunStore(projectStateDir(project.file)));
const editor = new ConfigFileEditor(project.file, project.name, supervisor);

const quit = () => {
    unmountAll();
    getCurrentApp()?.exit();
};

const exitCode = await render(<Dashboard services={supervisor} editor={editor} onQuit={quit} />);

// Services deliberately outlive the UI; the next launch picks them up again.
supervisor.dispose();
const running = supervisor.getStates().filter((s) => s.pid !== undefined).map((s) => s.config.name);
if (running.length > 0) console.log(`Still running: ${running.join(', ')}. Reopen the dashboard to manage them.`);
process.exit(exitCode);
