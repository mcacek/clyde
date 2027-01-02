import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Workspace } from './workspace';

let dir: string;
let workspace: Workspace;

function project(name: string): string {
    mkdirSync(join(dir, name));
    const file = join(dir, name, 'clyde.json');
    writeFileSync(file, JSON.stringify({ name, services: { svc: { command: 'sleep 60' } } }));
    return file;
}
const names = () => workspace.projects().map((p) => p.name);

beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'clyde-')));
    vi.stubEnv('XDG_STATE_HOME', join(dir, 'state'));
    vi.stubEnv('XDG_CONFIG_HOME', join(dir, 'config'));
    workspace = new Workspace();
});
afterEach(() => {
    workspace.close();
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true });
});

it('remembers opened projects, most recent first', () => {
    const [a, b] = [project('a'), project('b')];
    expect(workspace.projects()).toEqual([]);
    workspace.open(a);
    workspace.open(b);
    expect(names()).toEqual(['b', 'a']);
    workspace.open(a);
    expect(new Workspace().projects().map((p) => p.name)).toEqual(['a', 'b']);
    expect(workspace.currentFile).toBe(a);
});

it('keeps services running across a switch and counts them', async () => {
    const [a, b] = [project('a'), project('b')];
    workspace.open(a);
    await workspace.session!.services.start('svc');
    const { pid } = workspace.session!.services.getStates()[0]!;

    workspace.open(b);
    expect(workspace.projects()).toMatchObject([
        { name: 'b', running: 0 },
        { name: 'a', running: 1 },
    ]);
    expect(() => workspace.forget(a)).toThrow('a has running processes');

    workspace.open(a);
    expect(workspace.session!.services.getStates()[0]).toMatchObject({ status: 'running', pid });
    await workspace.session!.services.stop('svc');
    workspace.forget(a);
    expect(names()).toEqual(['b']);
    expect(existsSync(a)).toBe(true);
});

it('keeps the open project when another one fails to open', () => {
    const [a, b] = [project('a'), project('b')];
    workspace.open(b);
    workspace.open(a);
    rmSync(b);
    expect(() => workspace.open(b)).toThrow('Cannot read');
    expect(workspace.currentFile).toBe(a);
    expect(workspace.projects()[1]).toMatchObject({ name: 'b', error: 'The config file no longer exists' });
    workspace.forget(b);
    expect(names()).toEqual(['a']);
});

it('adds a folder, creating its config only when needed', () => {
    const a = project('a');
    workspace.addFolder(join(dir, 'a'));
    expect(workspace.currentFile).toBe(a);
    expect(names()).toEqual(['a']);

    mkdirSync(join(dir, 'fresh'));
    workspace.addFolder(` ${join(dir, 'fresh')} `);
    expect(names()).toEqual(['fresh', 'a']);
    expect(() => workspace.addFolder(join(dir, 'nope'))).toThrow('does not exist');
    expect(() => workspace.addFolder(' ')).toThrow('Folder is required');
});

it('survives a damaged project list', () => {
    const a = project('a');
    workspace.open(a);
    writeFileSync(join(dir, 'state', 'clyde', 'projects.json'), '{oops');
    expect(workspace.projects()).toEqual([]);
    workspace.open(a);
    expect(names()).toEqual(['a']);
});
