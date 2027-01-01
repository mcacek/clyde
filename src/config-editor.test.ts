import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { loadProject } from './config';
import { ConfigFileEditor, type ServiceDraft } from './config-editor';
import { RunStore } from './run-store';
import { Supervisor } from './supervisor';

let dir: string;
let file: string;
let supervisor: Supervisor;
let editor: ConfigFileEditor;

const original = {
    $schema: 'kept',
    name: 'Shop',
    services: {
        api: { command: 'sleep 60', cwd: '.', note: 'kept', env: { A: '1' } },
        web: { command: 'sleep 61' },
    },
};
const json = () => JSON.parse(readFileSync(file, 'utf8'));
const names = () => supervisor.getStates().map((s) => s.config.name);
const state = (name: string) => supervisor.getStates().find((s) => s.config.name === name)!;
const draft = (patch: Partial<ServiceDraft>): ServiceDraft => ({ name: 'new', command: 'run', cwd: '', port: '', env: [], ...patch });

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'curated-'));
    file = join(dir, 'curated.json');
    writeFileSync(file, JSON.stringify(original, null, 2), { mode: 0o600 });
    const project = loadProject(file);
    supervisor = new Supervisor(project.services, new RunStore(join(dir, 'state')));
    editor = new ConfigFileEditor(project.file, project.name, supervisor);
});
afterEach(async () => {
    await Promise.all(names().map((name) => supervisor.stop(name)));
    supervisor.dispose();
    rmSync(dir, { recursive: true });
});

it('changes only the edited values and keeps the file style', () => {
    editor.saveService('api', { ...editor.loadService('api'), port: '3000', env: ['B=x=y', ''] });
    expect(json()).toEqual({
        ...original,
        services: { ...original.services, api: { command: 'sleep 60', cwd: '.', note: 'kept', env: { B: 'x=y' }, port: 3000 } },
    });
    expect(readFileSync(file, 'utf8')).toContain('\n  "name"');
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(state('api').config.port).toBe(3000);
});

it('removes optional settings that were cleared', () => {
    editor.saveService('api', { ...editor.loadService('api'), cwd: '', env: [''] });
    expect(json().services.api).toEqual({ command: 'sleep 60', note: 'kept' });
});

it('keeps edits made to the file by another program', () => {
    const loaded = editor.loadService('api');
    writeFileSync(file, JSON.stringify({ ...original, services: { ...original.services, db: { command: 'db' } } }));
    editor.saveService('api', { ...loaded, command: 'changed' });
    expect(Object.keys(json().services)).toEqual(['api', 'web', 'db']);
    expect(names()).toEqual(['api', 'web', 'db']);
});

it('adds, renames in place, and deletes', async () => {
    editor.saveService(null, draft({}));
    expect(names()).toEqual(['api', 'web', 'new']);
    editor.saveService('api', { ...editor.loadService('api'), name: 'backend' });
    expect(Object.keys(json().services)).toEqual(['backend', 'web', 'new']);
    expect(names()).toEqual(['backend', 'web', 'new']);
    await editor.deleteService('web');
    expect(names()).toEqual(['backend', 'new']);
    editor.renameProject('Store');
    expect(json().name).toBe('Store');
    expect(editor.projectName).toBe('Store');
});

it.each([
    [{ name: ' ' }, 'Name is required'],
    [{ command: '' }, 'Command is required'],
    [{ name: 'web' }, 'already exists'],
    [{ port: '3000x' }, 'Port must be a number'],
    [{ port: '70000' }, 'Port must be a number'],
    [{ env: ['oops'] }, 'KEY=value'],
    [{ env: ['A=1', 'A=2'] }, 'A more than once'],
])('rejects %j without touching the file', (patch, message) => {
    const before = readFileSync(file, 'utf8');
    expect(() => editor.saveService(null, draft(patch))).toThrow(message);
    expect(readFileSync(file, 'utf8')).toBe(before);
});

it('leaves a running service alone until it is restarted', async () => {
    await supervisor.start('api');
    const { pid } = state('api');
    const loaded = editor.loadService('api');
    expect(() => editor.saveService('api', { ...loaded, name: 'other' })).toThrow('Stop api before renaming it');

    editor.saveService('api', { ...loaded, command: 'sleep 62' });
    expect(state('api')).toMatchObject({ pid, status: 'running', outdated: true });
    editor.saveService('api', loaded); // reverting clears the marker
    expect(state('api').outdated).toBe(false);

    editor.saveService('api', { ...loaded, command: 'sleep 62' });
    await supervisor.restart('api');
    expect(state('api')).toMatchObject({ status: 'running', outdated: false });
    expect(state('api').pid).not.toBe(pid);
});

it('stops a running service before deleting it', async () => {
    await supervisor.start('api');
    const pid = state('api').pid!;
    await editor.deleteService('api');
    expect(names()).toEqual(['web']);
    expect(() => process.kill(pid, 0)).toThrow();
});

it('explains a missing directory', async () => {
    editor.saveService('web', { ...editor.loadService('web'), cwd: 'nope' });
    await supervisor.start('web');
    expect(state('web')).toMatchObject({ status: 'crashed', error: `directory not found: ${join(dir, 'nope')}` });
});

it('waits for a stop that is already under way', async () => {
    await supervisor.start('api');
    const pid = state('api').pid!;
    void supervisor.stop('api');
    await supervisor.restart('api');
    expect(state('api').status).toBe('running');
    expect(state('api').pid).not.toBe(pid);

    void supervisor.stop('api');
    await editor.deleteService('api');
    expect(names()).toEqual(['web']);
});
