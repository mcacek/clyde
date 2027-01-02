#!/usr/bin/env bun
/** @jsxImportSource @termuijs/jsx */
import { getCurrentApp, render, unmountAll } from '@termuijs/jsx';
import { App } from './App';
import { confirm, parseCommand } from './cli';
import { createConfig, missingConfig } from './config';
import { initConfig } from './init';
import { Workspace } from './workspace';

const workspace = new Workspace();

/** Open the project the arguments ask for, or none to start in the picker. */
async function openInitialProject(): Promise<void> {
    const command = parseCommand(process.argv.slice(2));
    if (command.type === 'print') {
        console.log(command.text);
        process.exit(0);
    }
    if (command.type === 'init') {
        if (command.detect) await loadPlugins();
        console.log(await initConfig(command.path, command.detect ? workspace.plugins.active() : undefined));
        process.exit(0);
    }
    const path = command.path ?? '.';
    const missing = missingConfig(path);
    if (missing && process.stdin.isTTY && process.stdout.isTTY) {
        if (command.path === undefined && workspace.projects().length > 0) return;
        if (!(await confirm(`There is no ${missing}. Create it?`))) process.exit(1);
        createConfig(missing);
    }
    workspace.open(path);
}

/** For commands without a dashboard to show the problems in. */
async function loadPlugins(): Promise<void> {
    await workspace.plugins.load();
    for (const problem of workspace.plugins.problems()) console.error(`Warning: ${problem}`);
}

try {
    await openInitialProject();
    await workspace.plugins.load();
} catch (err) {
    console.error((err as Error).message);
    process.exit(1);
}

const quit = () => {
    unmountAll();
    getCurrentApp()?.exit();
};

const exitCode = await render(<App workspace={workspace} cwd={process.cwd()} onQuit={quit} />);

// Processes deliberately outlive the UI; the next launch picks them up again.
workspace.close();
const running = workspace
    .projects()
    .filter((p) => p.running > 0)
    .map((p) => `${p.name} (${p.running})`);
if (running.length > 0) console.log(`Still running: ${running.join(', ')}. Reopen the dashboard to manage them.`);
process.exit(exitCode);
