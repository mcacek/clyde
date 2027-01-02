/** @jsxImportSource @termuijs/jsx */
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { render, type TestInstance } from '@termuijs/testing';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from './App';
import { Workspace } from './workspace';

let dir: string;
let workspace: Workspace;
let screen: TestInstance;

const line = (text: string) => screen.lastFrame().find((row) => row.includes(text)) ?? '';
const show = () => {
    screen = render(<App workspace={workspace} cwd={dir} onQuit={() => {}} />, { width: 100, height: 20 });
};

beforeEach(() => {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'clyde-')));
    vi.stubEnv('XDG_STATE_HOME', join(dir, 'state'));
    vi.stubEnv('XDG_CONFIG_HOME', join(dir, 'config'));
    workspace = new Workspace();
    for (const name of ['alpha', 'beta']) {
        mkdirSync(join(dir, name));
        writeFileSync(join(dir, name, 'clyde.json'), JSON.stringify({ name, services: { [`${name}-svc`]: { command: 'x' } } }));
        workspace.open(join(dir, name));
    }
});
afterEach(() => {
    screen.unmount();
    workspace.close();
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true });
});

it('switches projects from the dashboard', () => {
    show();
    expect(line('beta-svc')).toBeTruthy();
    screen.fireKey('o');
    expect(line('○ beta')).toContain('▌');
    expect(line('○ alpha')).toContain(join(dir, 'alpha'));
    screen.fireKey('escape');
    expect(line('beta-svc')).toBeTruthy();

    screen.pressKeys(['o', 'down', 'enter']);
    expect(line('alpha-svc')).toBeTruthy();
    expect(line('beta-svc')).toBe('');
});

it('starts in the picker without an open project', () => {
    workspace.close();
    show();
    expect(line('esc back')).toBe('');
    screen.fireKey('escape');
    expect(line('Projects')).toBeTruthy();
    screen.fireKey('enter');
    expect(line('beta-svc')).toBeTruthy();
});

it('shows why a project cannot be opened, and removes it from the list', () => {
    rmSync(join(dir, 'alpha', 'clyde.json'));
    show();
    screen.pressKeys(['o', 'down', 'enter']);
    expect(line('Projects')).toBeTruthy();
    expect(line('× alpha')).toContain('error');
    expect(line('Cannot read project config')).toBeTruthy();
    screen.fireKey('d');
    expect(line('alpha')).toBe('');
});

it('adds a project', () => {
    mkdirSync(join(dir, 'gamma'));
    show();
    screen.pressKeys(['o', 'n']);
    screen.typeText('/nope');
    screen.fireKey('enter');
    expect(line('does not exist')).toBeTruthy();
    screen.pressKeys(['backspace', 'backspace', 'backspace', 'backspace']);
    screen.typeText('gamma');
    screen.fireKey('enter');
    expect(line('gamma')).toContain('[Services]');
    expect(line('No services yet')).toBeTruthy();
});

it('shows a broken include, and picks up the fix when the project is reopened', () => {
    const write = (name: string, json: unknown) => writeFileSync(join(dir, name, 'clyde.json'), JSON.stringify(json));
    write('beta', { name: 'beta', include: ['../alpha', '../gamma'], services: { own: { command: 'x' } } });
    workspace.open(join(dir, 'beta'));
    show();
    expect(line('alpha/alpha-svc')).toBeTruthy();
    expect(line('! ../gamma')).toContain('config file not found');

    mkdirSync(join(dir, 'gamma'));
    write('gamma', { services: { dev: { command: 'x' } } });
    screen.pressKeys(['o', 'enter']);
    expect(line('gamma/dev')).toBeTruthy();
    expect(line('! ../gamma')).toBe('');
});

it('changes settings from the dashboard and the picker', () => {
    const saved = () => JSON.parse(readFileSync(join(dir, 'config', 'clyde', 'settings.json'), 'utf8')).integrations;
    show();
    screen.fireKey(',');
    expect(line('node ')).toMatch(/▌ +on +node +Built in/);
    screen.fireKey('down');
    expect(line('fnm ')).toMatch(/▌ +on +fnm/);
    screen.fireKey('enter');
    expect(line('fnm ')).toMatch(/▌ +off +fnm/);
    expect(saved()).toEqual({ fnm: { enabled: false } });
    screen.fireKey('escape');
    expect(line('beta-svc')).toBeTruthy();

    screen.pressKeys(['o', ',']);
    expect(line('fnm ')).toMatch(/off/);
    screen.pressKeys(['down', 'space']);
    expect(saved()).toEqual({ fnm: { enabled: true } });
    screen.fireKey('escape');
    expect(line('○ alpha')).toBeTruthy();
});

it('turns plugins on and off, along with their integrations', async () => {
    const config = join(dir, 'config', 'clyde');
    mkdirSync(config, { recursive: true });
    writeFileSync(
        join(dir, 'tool.mjs'),
        `export default { name: 'tool', apiVersion: 1, integrations: [
        { name: 'hook', description: 'A test', environment: () => undefined }] }`,
    );
    writeFileSync(
        join(config, 'settings.json'),
        JSON.stringify({
            plugins: {
                tool: { path: join(dir, 'tool.mjs'), enabled: false },
                lost: { path: './lost' },
            },
        }),
    );
    await workspace.plugins.load();
    show();
    expect(line('! Plugin lost: there is no plugin at')).toBeTruthy();

    screen.pressKeys([',', 'enter']); // node
    expect(line('node ')).toMatch(/off/);
    expect(line('fnm ')).toBe('');
    expect(line('hook ')).toBe('');
    screen.pressKeys(['down', 'enter']);
    await vi.waitFor(() => expect(line('hook ')).toMatch(/on +hook +A test/));
    expect(line('tool ')).toMatch(/▌ +on +tool/);
    expect(workspace.plugins.activeIntegrations().map((i) => i.name)).toEqual(['hook']);
});

it('reports broken settings without overwriting them', () => {
    mkdirSync(join(dir, 'config', 'clyde'), { recursive: true });
    writeFileSync(join(dir, 'config', 'clyde', 'settings.json'), '{');
    show();
    expect(line('! Using default settings')).toContain('settings.json');
    screen.pressKeys([',', 'enter']);
    expect(line('settings.json: ')).toBeTruthy();
    expect(readFileSync(join(dir, 'config', 'clyde', 'settings.json'), 'utf8')).toBe('{');
});
