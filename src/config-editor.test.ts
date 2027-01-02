import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { loadProject } from './config';
import { ConfigFileEditor, type EntryDraft } from './config-editor';
import { processIdentity } from './process';
import { RunStore } from './run-store';
import { Supervisor } from './supervisor';

let dir: string;
let file: string;
let supervisor: Supervisor;
let scripts: Supervisor;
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
const draft = (patch: Partial<EntryDraft>): EntryDraft => ({ name: 'new', command: 'run', cwd: '', port: '', env: [], ...patch });

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'clyde-'));
    file = join(dir, 'clyde.json');
    writeFileSync(file, JSON.stringify(original, null, 2), { mode: 0o600 });
    const project = loadProject(file);
    supervisor = new Supervisor(project.services, new RunStore(join(dir, 'state')));
    scripts = new Supervisor(project.scripts, new RunStore(join(dir, 'state', 'scripts')));
    editor = new ConfigFileEditor(project, { services: supervisor, scripts });
});
afterEach(async () => {
    await Promise.all(names().map((name) => supervisor.stop(name)));
    supervisor.dispose();
    scripts.dispose();
    rmSync(dir, { recursive: true });
});

it('changes only the edited values and keeps the file style', () => {
    editor.save('services', 'api', { ...editor.load('services', 'api'), port: '3000', env: ['B=x=y', ''] });
    expect(json()).toEqual({
        ...original,
        services: { ...original.services, api: { command: 'sleep 60', cwd: '.', note: 'kept', env: { B: 'x=y' }, port: 3000 } },
    });
    expect(readFileSync(file, 'utf8')).toContain('\n  "name"');
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(state('api').config.port).toBe(3000);
});

it('removes optional settings that were cleared', () => {
    editor.save('services', 'api', { ...editor.load('services', 'api'), cwd: '', env: [''] });
    expect(json().services.api).toEqual({ command: 'sleep 60', note: 'kept' });
});

it('keeps edits made to the file by another program', () => {
    const loaded = editor.load('services', 'api');
    writeFileSync(file, JSON.stringify({ ...original, services: { ...original.services, db: { command: 'db' } } }));
    editor.save('services', 'api', { ...loaded, command: 'changed' });
    expect(Object.keys(json().services)).toEqual(['api', 'web', 'db']);
    expect(names()).toEqual(['api', 'web', 'db']);
});

it('adds, renames in place, and deletes', async () => {
    editor.save('services', null, draft({}));
    expect(names()).toEqual(['api', 'web', 'new']);
    editor.save('services', 'api', { ...editor.load('services', 'api'), name: 'backend' });
    expect(Object.keys(json().services)).toEqual(['backend', 'web', 'new']);
    expect(names()).toEqual(['backend', 'web', 'new']);
    await editor.remove('services', 'web');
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
    expect(() => editor.save('services', null, draft(patch))).toThrow(message);
    expect(readFileSync(file, 'utf8')).toBe(before);
});

it('leaves a running service alone until it is restarted', async () => {
    await supervisor.start('api');
    const { pid } = state('api');
    const loaded = editor.load('services', 'api');
    expect(() => editor.save('services', 'api', { ...loaded, name: 'other' })).toThrow('Stop api before renaming it');

    editor.save('services', 'api', { ...loaded, command: 'sleep 62' });
    expect(state('api')).toMatchObject({ pid, status: 'running', outdated: true });
    editor.save('services', 'api', loaded); // reverting clears the marker
    expect(state('api').outdated).toBe(false);

    editor.save('services', 'api', { ...loaded, command: 'sleep 62' });
    await supervisor.restart('api');
    expect(state('api')).toMatchObject({ status: 'running', outdated: false });
    expect(state('api').pid).not.toBe(pid);
});

it('stops a running service before deleting it', async () => {
    await supervisor.start('api');
    const pid = state('api').pid!;
    await editor.remove('services', 'api');
    expect(names()).toEqual(['web']);
    expect(processIdentity(pid)).toBeUndefined();
});

it('explains a missing directory', async () => {
    editor.save('services', 'web', { ...editor.load('services', 'web'), cwd: 'nope' });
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
    await editor.remove('services', 'api');
    expect(names()).toEqual(['web']);
});

it('edits scripts separately from services, creating the section when needed', async () => {
    editor.save('scripts', null, draft({ name: 'api', command: 'seed' })); // same name as a service is fine
    editor.save('scripts', 'api', { ...editor.load('scripts', 'api'), name: 'seed', cwd: 'db' });
    expect(json()).toEqual({ ...original, scripts: { seed: { command: 'seed', cwd: 'db' } } });
    expect(scripts.getStates().map((s) => s.config.name)).toEqual(['seed']);
    expect(names()).toEqual(['api', 'web']);
    await editor.remove('scripts', 'seed');
    expect(json().scripts).toEqual({});
    expect(scripts.getStates()).toEqual([]);
});

it('edits an included entry in the file that defines it', async () => {
    const included = join(dir, 'auth', 'clyde.json');
    const includedJson = () => JSON.parse(readFileSync(included, 'utf8'));
    mkdirSync(join(dir, 'auth'));
    writeFileSync(included, JSON.stringify({ note: 'kept', services: { dev: { command: 'sleep 60' }, db: { command: 'db' } } }));
    const root = { ...original, include: ['auth'] };
    writeFileSync(file, JSON.stringify(root));
    editor.reload();
    expect(names()).toEqual(['api', 'web', 'auth/dev', 'auth/db']);
    expect(editor.locate('services', 'auth/dev')).toMatchObject({ baseDir: join(dir, 'auth'), included: true });
    expect(editor.locate('services', null)).toMatchObject({ baseDir: dir, included: false });

    const loaded = editor.load('services', 'auth/dev');
    expect(loaded.name).toBe('dev');
    expect(() => editor.save('services', 'auth/dev', { ...loaded, name: 'db' })).toThrow('auth/db already exists');
    expect(() => editor.save('services', null, draft({ name: 'auth/db' }))).toThrow('auth/db already exists');
    expect(editor.save('services', 'auth/dev', { ...loaded, name: 'server', port: '3000' })).toBe('auth/server');
    expect(includedJson()).toEqual({ note: 'kept', services: { server: { command: 'sleep 60', port: 3000 }, db: { command: 'db' } } });

    await editor.remove('services', 'auth/db');
    expect(Object.keys(includedJson().services)).toEqual(['server']);
    expect(names()).toEqual(['api', 'web', 'auth/server']);
    expect(json()).toEqual(root);
});

it('keeps a running service whose include breaks, and refuses to delete it', async () => {
    const included = join(dir, 'auth.json');
    writeFileSync(included, JSON.stringify({ name: 'auth', services: { dev: { command: 'sleep 60' } } }));
    writeFileSync(file, JSON.stringify({ ...original, include: ['auth.json'] }));
    editor.reload();
    await supervisor.start('auth/dev');
    const { pid } = state('auth/dev');

    writeFileSync(included, '{');
    editor.reload();
    expect(editor.problems).toEqual([expect.stringContaining('auth.json: ')]);
    expect(state('auth/dev')).toMatchObject({ status: 'running', pid });
    await expect(editor.remove('services', 'auth/dev')).rejects.toThrow('Fix the includes first');
    expect(state('auth/dev').status).toBe('running');
});
