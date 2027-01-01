#!/usr/bin/env bun
/** @jsxImportSource @termuijs/jsx */
import { join } from 'node:path';
import { getCurrentApp, render, unmountAll } from '@termuijs/jsx';
import { confirm, createConfig, missingConfig, parseCommand } from './cli';
import { loadProject, type LoadedProject } from './config';
import { ConfigFileEditor } from './config-editor';
import { Dashboard } from './Dashboard';
import { projectStateDir, RunStore } from './run-store';
import { Supervisor } from './supervisor';

function fail(message: string): never {
    console.error(message);
    process.exit(1);
}

async function openProject(): Promise<LoadedProject> {
    try {
        const command = parseCommand(process.argv.slice(2));
        if (command.type === 'print') {
            console.log(command.text);
            process.exit(0);
        }
        const missing = missingConfig(command.path);
        if (missing && process.stdin.isTTY && process.stdout.isTTY) {
            if (!(await confirm(`There is no ${missing}. Create it?`))) process.exit(1);
            createConfig(missing);
        }
        return loadProject(command.path);
    } catch (err) {
        return fail((err as Error).message);
    }
}

const project = await openProject();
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
