/** @jsxImportSource @termuijs/jsx */
import { render, type TestInstance } from '@termuijs/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Tests run without a terminal, so the size is set here. 0 means unknown, which gives 80 columns.
const size = vi.hoisted(() => ({ cols: 0, rows: 0 }));
vi.mock('@termuijs/jsx', async (original) => ({ ...(await original<typeof import('@termuijs/jsx')>()), useTerminalSize: () => size }));

import { Dashboard, formatDuration } from './Dashboard';
import { fitHints } from './hints';
import type { EntryDraft } from './config-editor';
import type { ServiceState } from './supervisor';

function service(name: string, patch: Partial<ServiceState> = {}): ServiceState {
    return { config: { name, command: `run-${name}`, cwd: '/', env: {} }, status: 'stopped', ...patch };
}

let states: ServiceState[];
let notify: () => void;
let screen: TestInstance;
let log: string;
const controller = {
    getStates: () => states,
    subscribe: (fn: () => void) => {
        notify = fn;
        return () => {};
    },
    start: (name: string) => start(name),
    stop: (name: string) => stop(name),
    restart: (name: string) => restart(name),
};
const start = vi.fn(async (_name: string) => {});
const stop = vi.fn(async (_name: string) => {});
const restart = vi.fn(async (_name: string) => {});
const runScript = vi.fn(async (_name: string) => {});
const stopScript = vi.fn(async (_name: string) => {});
const onOpenProjects = vi.fn();
const onQuit = vi.fn();
const editor = {
    projectName: 'Shop',
    problems: [] as string[],
    locate: vi.fn((_kind: string, name: string | null) =>
        name === 'web'
            ? { file: '/web/clyde.json', baseDir: '/web', included: true }
            : { file: '/shop/clyde.json', baseDir: '/shop', included: false },
    ),
    reload: vi.fn(),
    load: vi.fn((_kind: string, name: string): EntryDraft => ({ name, command: 'pnpm dev', cwd: './api', port: '3000', env: ['A=1'] })),
    save: vi.fn((_kind: string, _original: string | null, draft: EntryDraft) => draft.name),
    remove: vi.fn(async (_kind: string, _name: string) => {}),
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
        subscribe: (fn: () => void) => {
            notify = fn;
            return () => {};
        },
        start,
        stop,
        restart,
        readLog: () => log,
    };
    const now = Date.now();
    const scriptStates = [
        service('migrate', { lastRun: { startedAt: now - 70_000, finishedAt: now - 60_500, exitCode: 0 }, lastOutput: 'ok' }),
        service('seed', {
            status: 'crashed',
            error: 'exit code 2',
            lastRun: { startedAt: now - 9_000, finishedAt: now - 8_500, exitCode: 2 },
        }),
        service('backup', { status: 'running', pid: 7, startedAt: now - 3_000 }),
        service('lint'),
    ];
    const scripts = {
        ...services,
        getStates: () => scriptStates,
        subscribe: () => () => {},
        start: runScript,
        stop: stopScript,
        readLog: () => 'script output\n',
    };
    screen = render(
        <Dashboard
            services={services}
            scripts={scripts}
            editor={editor}
            problems={[]}
            onOpenProjects={onOpenProjects}
            onOpenSettings={() => {}}
            onQuit={onQuit}
        />,
        { width: 80, height: 24 },
    );
});
afterEach(() => screen.unmount());

describe('Dashboard', () => {
    it('shows the status of every service', () => {
        expect(line('Shop')).toMatch(/\[Services\] +● 1\/3 +× 1 +Scripts +● 1\/4 +× 1/);
        expect(line('● api')).toMatch(/running\s+3000\s+4242\s+2m 5s/);
        expect(line('○ web')).toMatch(/stopped\s+-\s+-\s+-/);
        expect(line('× worker')).toContain('crashed');
    });

    it('shows details for the selected service', () => {
        expect(screen.renderToString()).toContain('$ run-api');
        screen.fireKey('up'); // wraps to the last service
        expect(line('worker')).toContain('▌');
        expect(screen.renderToString()).toContain('exit code 1: boom');
    });

    it('re-renders when a service changes', async () => {
        states = [states[0]!, service('web', { status: 'running', pid: 1, startedAt: Date.now() }), states[2]!];
        notify();
        await screen.waitFor(() => expect(line('Shop')).toContain('● 2/3'));
    });

    it('starts and stops services from the keyboard', () => {
        screen.fireKey('s');
        expect(stop.mock.calls).toEqual([['api']]);
        screen.fireKey('down');
        screen.fireKey('enter');
        expect(start.mock.calls).toEqual([['web']]);

        vi.clearAllMocks();
        screen.fireKey('a');
        expect(start.mock.calls).toEqual([['api'], ['web'], ['worker']]);

        screen.fireKey('q');
        expect(onQuit).toHaveBeenCalledOnce();
    });
});

it('asks before stopping all services that run', async () => {
    screen.fireKey('down');
    screen.fireKey('x');
    expect(line('Stop 1 service?')).toBeTruthy();
    expect(line('y stop')).toBeTruthy();
    screen.fireKey('n');
    expect(stop).not.toHaveBeenCalled();
    await screen.waitFor(() => expect(line('○ web')).toContain('▌')); // the selection is restored
    screen.pressKeys(['x', 'y']);
    expect(stop.mock.calls).toEqual([['api']]);

    states = [service('api')];
    notify();
    await screen.waitFor(() => expect(line('Shop')).toContain('○ 0/1'));
    screen.fireKey('x');
    expect(line('Stop')).toBe('');
});

describe('key hints', () => {
    it('depend on the selected entry', () => {
        expect(line('? all keys')).toContain('s stop  r restart');
        screen.fireKey('down');
        expect(line('? all keys')).toContain('s start  l log  / search');
        screen.fireKey('tab');
        expect(line('? all keys')).toContain('enter run');
    });

    it('leave out what does not fit, but never the way to the others', () => {
        expect(fitHints(['s stop', 'r restart'], ['? all keys', 'q quit'], 80)).toBe('s stop  r restart  ? all keys  q quit');
        expect(fitHints(['s stop', 'r restart'], ['? all keys', 'q quit'], 30)).toBe('s stop  ? all keys  q quit');
        expect(fitHints(['s stop'], ['? all keys', 'q quit'], 5)).toBe('? all keys  q quit');
    });

    it('are all listed on the help screen', () => {
        screen.fireKey('?');
        expect(line('stop all')).toMatch(/x +stop all/);
        expect(line('rename project')).toMatch(/p +rename project/);
        screen.fireKey('x'); // only explained here
        expect(line('Stop 1')).toBe('');
        screen.fireKey('?');
        expect(line('Shop')).toBeTruthy();
    });
});

describe('a small terminal', () => {
    afterEach(() => void Object.assign(size, { cols: 0, rows: 0 }));

    it('asks for more room, and keeps what was typed', () => {
        screen.fireKey('n');
        screen.typeText('abc');
        Object.assign(size, { cols: 59, rows: 24 });
        screen.fireKey('down');
        expect(line('Terminal too small')).toBeTruthy();
        expect(line('59x24, needs 60x12')).toBeTruthy();
        expect(line('New service')).toBe('');
        Object.assign(size, { cols: 60, rows: 12 });
        screen.fireKey('up');
        expect(line('Name')).toContain('abc');
    });

    it('scrolls the help', () => {
        Object.assign(size, { cols: 60, rows: 12 });
        screen.fireKey('?');
        expect(line('settings')).toBe('');
        screen.pressKeys(['down', 'down', 'down', 'down']);
        expect(line('settings')).toBeTruthy();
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

    describe('search', () => {
        const styleOf = (text: string) => {
            const row = screen.lastFrame().findIndex((r) => r.includes(text));
            return screen.screen.back[row]![screen.lastFrame()[row]!.indexOf(text)]!;
        };
        const bottom = () => screen.lastFrame().findLast((row) => row.trim() !== '') ?? '';

        it('shows colors', () => {
            log = 'plain \x1b[31mred\x1b[0m\n';
            screen.fireKey('l');
            expect(styleOf('red')).toMatchObject({ fg: { type: 'named', name: 'red' } });
            expect(styleOf('plain').fg).toEqual({ type: 'none' });
        });

        it('jumps to matches while typing, and between them', () => {
            screen.fireKey('/');
            expect(line('api logs')).toContain('following');
            screen.typeText('line 1');
            expect(bottom()).toContain('11/11'); // 1 and 10 to 19
            expect(line('line 19.')).toBeTruthy();
            expect(styleOf('line 19.')).toMatchObject({ inverse: true, bold: true });
            expect(styleOf('line 18.')).toMatchObject({ inverse: true, bold: false });
            expect(line('api logs')).toContain('paused');

            screen.fireKey('enter');
            screen.pressKeys(['n', 'n']);
            expect(bottom()).toContain('9/11');
            screen.pressKeys(['N', 'N', 'N']); // around the end
            expect(bottom()).toContain('1/11');
            expect(line('line 1.')).toBeTruthy();

            screen.fireKey('escape');
            expect(bottom()).toContain('/ search');
            expect(styleOf('line 1.').inverse).toBe(false);
            expect(line('line 1.')).toBeTruthy(); // stays there
            screen.fireKey('escape');
            expect(line('Shop')).toBeTruthy();
        });

        it('returns to where it began when cancelled, or when nothing is found', () => {
            screen.pressKeys(['l', '/']);
            screen.typeText('line 7.');
            expect(line('line 7.')).toBeTruthy();
            screen.typeText('q'); // just text here
            expect(onQuit).not.toHaveBeenCalled();
            expect(bottom()).toContain('none found');
            expect(line('line 50.')).toBeTruthy();
            screen.fireKey('backspace');
            expect(line('line 7.')).toBeTruthy();
            screen.fireKey('escape');
            expect(line('line 50.')).toBeTruthy();
            expect(line('api logs')).toContain('following');
        });

        it('finds errors, and keeps marking new ones after returning to the end', async () => {
            log = `TypeError: x\n${log}`;
            screen.pressKeys(['l', 'e']);
            expect(bottom()).toMatch(/errors +1\/1/);
            expect(line('TypeError: x')).toBeTruthy();
            screen.fireKey('end');
            expect(line('api logs')).toContain('following');
            log += 'fatal: y\n';
            await screen.waitFor(() => expect(bottom()).toContain('-/2'));
            expect(styleOf('fatal').inverse).toBe(true);
            screen.fireKey('n');
            expect(bottom()).toContain('2/2');
        });
    });

    it('returns to the same selected service', async () => {
        screen.fireKey('down');
        screen.fireKey('l');
        expect(line('web logs')).toBeTruthy();
        screen.fireKey('s'); // list shortcuts are inactive here
        expect(start).not.toHaveBeenCalled();
        screen.fireKey('escape');
        await screen.waitFor(() => expect(line('○ web')).toContain('▌'));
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
        expect(editor.save.mock.calls).toEqual([
            ['services', 'api', { name: 'api', command: 'pnpm dev --q', cwd: './api', port: '3000', env: ['A=1', 'B=x=y', ''] }],
        ]);
        expect(onQuit).not.toHaveBeenCalled();
        expect(line('Shop')).toBeTruthy();
    });

    it('keeps the form open and shows why saving failed', () => {
        editor.save.mockImplementationOnce(() => {
            throw new Error('Name is required');
        });
        screen.fireKey('n');
        type('x');
        screen.fireKey('enter');
        expect(line('Name is required')).toBeTruthy();
        expect(line('New service')).toBeTruthy();
        expect(editor.save.mock.calls[0]![1]).toBeNull();
        screen.fireKey('escape');
        expect(line('Shop')).toBeTruthy();
    });

    it('asks before deleting', () => {
        screen.fireKey('d');
        expect(line('Delete api?')).toBeTruthy();
        expect(screen.renderToString()).toContain('will be stopped first');
        screen.fireKey('n');
        expect(editor.remove).not.toHaveBeenCalled();
        screen.fireKey('d');
        screen.fireKey('y');
        expect(editor.remove.mock.calls).toEqual([['services', 'api']]);
    });

    it('renames the project', () => {
        screen.fireKey('p');
        type('2');
        screen.fireKey('enter');
        expect(editor.renameProject.mock.calls).toEqual([['Shop2']]);
    });

    it('explains when a service cannot be edited, and when it needs a restart', async () => {
        editor.load.mockImplementationOnce(() => {
            throw new Error('not in the config');
        });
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

describe('scripts tab', () => {
    beforeEach(() => screen.fireKey('tab'));

    it('shows how each script last ended', () => {
        expect(line('Shop')).toContain('[Scripts]');
        expect(line('Shop')).toMatch(/● 1\/3 +× 1 .*● 1\/4 +× 1/);
        expect(line('√ migrate')).toMatch(/done\s+9s\s+1m 0s ago/);
        expect(line('× seed')).toMatch(/failed\s+0s\s+8s ago/);
        expect(line('● backup')).toMatch(/running\s+3s\s+-/);
        expect(line('○ lint')).toMatch(/ready\s+-\s+-/);
    });

    it('runs a script and shows its output', () => {
        screen.fireKey('enter');
        expect(runScript.mock.calls).toEqual([['migrate']]);
        expect(line('migrate logs')).toContain('done');
        expect(line('script output')).toBeTruthy();
        screen.fireKey('escape');
        expect(line('Shop')).toContain('[Scripts]');
    });

    it('stops a running script, and has no bulk actions', () => {
        screen.pressKeys(['a', 'x', 'r']);
        expect(runScript).not.toHaveBeenCalled();
        expect(stopScript).not.toHaveBeenCalled();
        screen.pressKeys(['down', 'down', 's']);
        expect(stopScript.mock.calls).toEqual([['backup']]);
        expect(stop).not.toHaveBeenCalled();
    });

    it('edits scripts without a port', () => {
        screen.fireKey('n');
        expect(line('New script')).toBeTruthy();
        expect(line('Port')).toBe('');
        screen.typeText('x');
        screen.fireKey('enter');
        expect(editor.save.mock.calls).toEqual([['scripts', null, { name: 'x', command: '', cwd: '', port: '', env: [''] }]]);
    });

    it('remembers the selection of each tab', async () => {
        screen.fireKey('down');
        screen.fireKey('tab');
        expect(line('Shop')).toContain('[Services]');
        await screen.waitFor(() => expect(line('● api')).toContain('▌'));
        screen.fireKey('tab');
        await screen.waitFor(() => expect(line('× seed')).toContain('▌'));
    });
});

it('formats durations', () => {
    expect([5_000, 65_000, 3_700_000, 90_000_000].map(formatDuration)).toEqual(['5s', '1m 5s', '1h 1m', '1d 1h']);
});

describe('includes', () => {
    it('names the file when editing or deleting an included entry', async () => {
        screen.fireKey('e');
        expect(line('Edit api')).not.toContain('clyde.json');
        screen.pressKeys(['escape', 'down', 'e']);
        expect(line('Edit web')).toContain('/web/clyde.json');
        screen.fireKey('escape');
        await screen.waitFor(() => expect(line('○ web')).toContain('▌')); // the selection is restored
        screen.fireKey('d');
        expect(line('every project using it')).toBeTruthy();
        expect(line('/web/clyde.json')).toBeTruthy();
    });
});

describe('ports', () => {
    const show = async (port: number | undefined, patch: Partial<ServiceState>) => {
        states = [service('api', { status: 'running', pid: 1, startedAt: Date.now(), ...patch })];
        states[0]!.config.port = port;
        notify();
        await screen.waitFor(() => expect(line('Shop')).toMatch(/[01]\/1 /));
        return line('● api') || line('api');
    };

    it.each([
        [undefined, undefined, / - /],
        [undefined, [3001], / 3001 /],
        [3000, undefined, / 3000 /],
        [9229, [3000, 9229], / 9229\+ /],
        [undefined, [3000, 24678], / 3000\+ /],
        [3000, [3001], / 3001 /],
    ])('with port %j configured and %j open', async (port, ports, expected) => {
        expect(await show(port, { ports })).toMatch(expected);
    });

    it('lists several ports, and explains a service that waits for the wrong one', async () => {
        await show(undefined, { ports: [3000, 24678] });
        expect(line(':3000 :24678  $ run-api')).toBeTruthy();
        await show(3000, { status: 'starting', ports: [3001] });
        expect(line('Waiting for port 3000, but it listens on 3001')).toBeTruthy();
    });
});

describe('next to the list on a wide terminal', () => {
    beforeEach(() => {
        screen.unmount();
        Object.assign(size, { cols: 120, rows: 24 });
        const scripts = {
            ...controller,
            getStates: () => [service('seed'), service('lint')],
            readLog: (name: string) => `${name} output\n`,
            start: runScript,
        };
        const services = { ...controller, readLog: (name: string) => (name === 'api' ? log : `${name} output\n`) };
        screen = render(
            <Dashboard
                services={services}
                scripts={scripts}
                editor={editor}
                problems={[]}
                onOpenProjects={onOpenProjects}
                onOpenSettings={() => {}}
                onQuit={onQuit}
            />,
            { width: 120, height: 24 },
        );
    });
    afterEach(() => void Object.assign(size, { cols: 0, rows: 0 }));

    it('shows the log of the selected service', async () => {
        expect(line('● api')).toMatch(/3000.*line \d+\./);
        expect(line('api log')).toMatch(/PID 4242\s+UPTIME 2m 5s\s+following/);
        expect(line('line 50.')).toBeTruthy();
        log += 'line 51.\n';
        await screen.waitFor(() => expect(line('line 51.')).toBeTruthy());

        screen.fireKey('down');
        expect(line('web log')).toBeTruthy();
        expect(line('web output')).toBeTruthy();
        expect(line('line 51.')).toBe('');
    });

    it('scrolls the log without moving the selection, until another one is selected', () => {
        screen.fireKey('pageup');
        expect(line('api log')).toContain('paused');
        expect(line('line 50.')).toBe('');
        screen.fireKey('home');
        expect(line('line 1.')).toBeTruthy();
        expect(line('● api')).toContain('▌');
        screen.fireKey('end');
        expect(line('api log')).toContain('following');

        screen.fireKey('pageup');
        screen.pressKeys(['down', 'up']);
        expect(line('api log')).toContain('following');
    });

    it('wraps long lines without losing any text', async () => {
        const words = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ');
        log = `${words}\n`;
        await screen.waitFor(() => expect(line('word59')).toBeTruthy());
        const pane = screen
            .lastFrame()
            .slice(3)
            .map((row) => row.split('│')[3] ?? '');
        expect(pane.join('').replace(/\s/g, '')).toContain(words.replaceAll(' ', ''));
    });

    it('runs a script without leaving the list, and still opens the full log', () => {
        screen.pressKeys(['tab', 'down', 'enter']);
        expect(runScript.mock.calls).toEqual([['lint']]);
        expect(line('lint output')).toBeTruthy();
        expect(line('[Scripts]')).toBeTruthy();
        screen.fireKey('l');
        expect(line('lint logs')).toBeTruthy();
        expect(line('[Scripts]')).toBe('');
    });
});
