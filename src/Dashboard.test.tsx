/** @jsxImportSource @termuijs/jsx */
import { render, type TestInstance } from '@termuijs/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dashboard, formatDuration } from './Dashboard';
import type { ServiceDraft } from './config-editor';
import type { ServiceState } from './supervisor';

function service(name: string, patch: Partial<ServiceState> = {}): ServiceState {
    return { config: { name, command: `run-${name}`, cwd: '/', env: {} }, status: 'stopped', ...patch };
}

let states: ServiceState[];
let notify: () => void;
let screen: TestInstance;
let log: string;
const start = vi.fn(async (_name: string) => {});
const stop = vi.fn(async (_name: string) => {});
const restart = vi.fn(async (_name: string) => {});
const onQuit = vi.fn();
const editor = {
    projectName: 'Shop',
    baseDir: '/shop',
    loadService: vi.fn((name: string): ServiceDraft => ({ name, command: 'pnpm dev', cwd: './api', port: '3000', env: ['A=1'] })),
    saveService: vi.fn((_original: string | null, _draft: ServiceDraft) => {}),
    deleteService: vi.fn(async (_name: string) => {}),
    renameProject: vi.fn((_name: string) => {}),
};

const line = (text: string) => screen.lastFrame().find((row) => row.includes(text)) ?? '';

beforeEach(() => {
    vi.clearAllMocks();
    log = Array.from({ length: 50 }, (_, i) => `line ${i + 1}.\n`).join('');
    states = [
        service('api', { status: 'running', pid: 4242, startedAt: Date.now() - 125_000, lastOutput: 'listening' }),
        service('web'),
        service('worker', { status: 'crashed', error: 'exit code 1', lastOutput: 'boom' }),
    ];
    states[0]!.config.port = 3000;
    const services = {
        getStates: () => states,
        subscribe: (fn: () => void) => { notify = fn; return () => {}; },
        start,
        stop,
        restart,
        readLog: () => log,
    };
    screen = render(<Dashboard services={services} editor={editor} onQuit={onQuit} />, { width: 80, height: 24 });
});
afterEach(() => screen.unmount());

describe('Dashboard', () => {
    it('shows the status of every service', () => {
        expect(line('Shop')).toContain('1/3 running, 1 crashed');
        expect(line('● api')).toMatch(/running\s+3000\s+4242\s+2m 5s/);
        expect(line('○ web')).toMatch(/stopped\s+-\s+-\s+-/);
        expect(line('× worker')).toContain('crashed');
    });

    it('shows details for the selected service', () => {
        expect(screen.renderToString()).toContain('$ run-api');
        screen.fireKey('up'); // wraps to the last service
        expect(line('worker')).toContain('›');
        expect(screen.renderToString()).toContain('exit code 1: boom');
    });

    it('re-renders when a service changes', async () => {
        states = [states[0]!, service('web', { status: 'running', pid: 1, startedAt: Date.now() }), states[2]!];
        notify();
        await screen.waitFor(() => expect(line('Shop')).toContain('2/3 running'));
    });

    it('starts and stops services from the keyboard', () => {
        screen.fireKey('s');
        expect(stop.mock.calls).toEqual([['api']]);
        screen.fireKey('down');
        screen.fireKey('enter');
        expect(start.mock.calls).toEqual([['web']]);

        vi.clearAllMocks();
        screen.fireKey('a');
        screen.fireKey('x');
        expect(start.mock.calls).toEqual([['api'], ['web'], ['worker']]);
        expect(stop.mock.calls).toEqual([['api'], ['web'], ['worker']]);

        screen.fireKey('q');
        expect(onQuit).toHaveBeenCalledOnce();
    });
});

describe('LogView', () => {
    it('follows new output, pauses while scrolled up, and resumes', async () => {
        screen.fireKey('l');
        expect(line('api logs')).toMatch(/running\s+following/);
        expect(line('line 50.')).toBeTruthy();
        expect(line('line 30.')).toBe('');

        log += 'line 51.\n';
        await screen.waitFor(() => expect(line('line 51.')).toBeTruthy());

        screen.fireKey('home');
        expect(line('api logs')).toContain('paused');
        expect(line('line 1.')).toBeTruthy();
        log += 'line 52.\n';
        screen.fireKey('down');
        expect(line('line 1.')).toBe('');
        expect(line('line 2.')).toBeTruthy();

        screen.fireKey('end');
        await screen.waitFor(() => expect(line('line 52.')).toBeTruthy());
        expect(line('api logs')).toContain('following');
    });

    it('returns to the same selected service', async () => {
        screen.fireKey('down');
        screen.fireKey('l');
        expect(line('web logs')).toBeTruthy();
        screen.fireKey('s'); // list shortcuts are inactive here
        expect(start).not.toHaveBeenCalled();
        screen.fireKey('escape');
        await screen.waitFor(() => expect(line('○ web')).toContain('›'));
    });

    it('says so when there is no output', () => {
        log = '';
        screen.fireKey('l');
        expect(screen.renderToString()).toContain('No output yet');
    });
});

describe('editing', () => {
    const type = (text: string) => screen.typeText(text);

    it('edits the selected service', () => {
        screen.fireKey('e');
        expect(line('Edit api')).toBeTruthy();
        expect(line('Command')).toContain('pnpm dev');
        screen.fireKey('down');
        type(' --q'); // letters that are shortcuts elsewhere are just text
        screen.pressKeys(['down', 'down', 'down', 'down']);
        type('B=x=y');
        screen.fireKey('enter');
        expect(editor.saveService.mock.calls).toEqual([
            ['api', { name: 'api', command: 'pnpm dev --q', cwd: './api', port: '3000', env: ['A=1', 'B=x=y', ''] }],
        ]);
        expect(onQuit).not.toHaveBeenCalled();
        expect(line('Shop')).toBeTruthy();
    });

    it('keeps the form open and shows why saving failed', () => {
        editor.saveService.mockImplementationOnce(() => { throw new Error('Name is required'); });
        screen.fireKey('n');
        type('x');
        screen.fireKey('enter');
        expect(line('Name is required')).toBeTruthy();
        expect(line('New service')).toBeTruthy();
        expect(editor.saveService.mock.calls[0]![0]).toBeNull();
        screen.fireKey('escape');
        expect(line('Shop')).toBeTruthy();
    });

    it('asks before deleting', () => {
        screen.fireKey('d');
        expect(line('Delete api?')).toBeTruthy();
        expect(screen.renderToString()).toContain('will be stopped first');
        screen.fireKey('n');
        expect(editor.deleteService).not.toHaveBeenCalled();
        screen.fireKey('d');
        screen.fireKey('y');
        expect(editor.deleteService.mock.calls).toEqual([['api']]);
    });

    it('renames the project', () => {
        screen.fireKey('p');
        type('2');
        screen.fireKey('enter');
        expect(editor.renameProject.mock.calls).toEqual([['Shop2']]);
    });

    it('explains when a service cannot be edited, and when it needs a restart', async () => {
        editor.loadService.mockImplementationOnce(() => { throw new Error('not in the config'); });
        screen.fireKey('e');
        expect(line('not in the config')).toBeTruthy();
        screen.fireKey('l');
        screen.fireKey('escape');
        states = [{ ...states[0]!, outdated: true }, ...states.slice(1)];
        notify();
        await screen.waitFor(() => expect(line('Press r to restart')).toBeTruthy());
        screen.fireKey('r');
        expect(restart.mock.calls).toEqual([['api']]);
    });

    it('handles a project without services', async () => {
        states = [];
        notify();
        await screen.waitFor(() => expect(line('Press n to add one')).toBeTruthy());
        screen.pressKeys(['s', 'r', 'l', 'e', 'd', 'enter']);
        expect(line('Press n to add one')).toBeTruthy();
    });
});

it('formats durations', () => {
    expect([5_000, 65_000, 3_700_000, 90_000_000].map(formatDuration)).toEqual(['5s', '1m 5s', '1h 1m', '1d 1h']);
});
