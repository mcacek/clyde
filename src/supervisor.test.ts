import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServiceConfig } from './config';
import type { Integration } from './plugin';
import { processIdentity } from './process';
import { RunStore } from './run-store';
import { Supervisor, type ServiceState } from './supervisor';

let dir: string;
let store: RunStore;
let services: ServiceConfig[];
let supervisor: Supervisor;
let server: Server | undefined;

function setup(command: string, { port, killAfterMs }: { port?: number; killAfterMs?: number } = {}) {
    services = [{ name: 'svc', command, cwd: process.cwd(), env: { GREETING: 'hi' }, port }];
    supervisor = new Supervisor(services, store, killAfterMs);
}
/** Replace the supervisor, as when the UI dies and is launched again. */
function relaunch(config = services) {
    supervisor.dispose();
    supervisor = new Supervisor(config, store);
}
const state = (): ServiceState => supervisor.getStates()[0]!;
const until = (fn: () => void) => vi.waitFor(fn, { timeout: 4000, interval: 20 });

/** Signal 0 would also reach a zombie, which a process is until its parent notices the exit. */
function isAlive(pid: number): boolean {
    return processIdentity(pid) !== undefined;
}

async function listen(): Promise<number> {
    server = createServer();
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    return (server.address() as AddressInfo).port;
}
async function closeServer() {
    await new Promise((resolve) => (server ? server.close(resolve) : resolve(undefined)));
    server = undefined;
}

beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'clyde-'));
    store = new RunStore(dir);
});
afterEach(async () => {
    await Promise.all(supervisor.getStates().map((s) => supervisor.stop(s.config.name)));
    supervisor.dispose();
    await closeServer();
    rmSync(dir, { recursive: true });
});

describe('Supervisor', () => {
    it('starts a service, captures output, and stops its child processes too', async () => {
        setup('sleep 60 & echo "$GREETING $!"; wait');
        await supervisor.start('svc');
        expect(state().status).toBe('running');
        await until(() => expect(state().lastOutput).toMatch(/^hi \d+$/));
        const grandchild = Number(state().lastOutput!.split(' ')[1]);
        expect(isAlive(grandchild)).toBe(true);

        await supervisor.stop('svc');
        expect(state()).toMatchObject({ status: 'stopped', pid: undefined, startedAt: undefined });
        await until(() => expect(isAlive(grandchild)).toBe(false));
    });

    it('reports a non-zero exit as crashed, and can start again', async () => {
        setup('echo boom >&2; exit 3');
        await supervisor.start('svc');
        await until(() => expect(state()).toMatchObject({ status: 'crashed', error: 'exit code 3', lastOutput: 'boom' }));
        await supervisor.start('svc');
        expect(state()).toMatchObject({ status: 'running', error: undefined });
    });

    it('reports a clean exit as stopped', async () => {
        setup('exit 0');
        await supervisor.start('svc');
        await until(() => expect(state()).toMatchObject({ status: 'stopped', lastRun: { exitCode: 0 } }));
        const { lastRun } = state();
        expect(lastRun!.finishedAt).toBeGreaterThanOrEqual(lastRun!.startedAt - 50); // file times are coarser
        relaunch();
        expect(state().lastRun).toEqual(lastRun);
    });

    it('force-kills a service that ignores SIGTERM', async () => {
        setup('trap "" TERM; echo ready; while true; do sleep 0.1; done', { killAfterMs: 200 });
        await supervisor.start('svc');
        await until(() => expect(state().lastOutput).toBe('ready'));
        const pid = state().pid!;
        await supervisor.stop('svc');
        await until(() => expect(isAlive(pid)).toBe(false));
    });

    it('stays in starting until the port accepts connections', async () => {
        const port = await listen();
        await closeServer();
        setup(`sleep 0.5; exec "${process.execPath}" -e "require('net').createServer().listen(${port}, '127.0.0.1')"`, { port });
        const started = supervisor.start('svc');
        await until(() => expect(state().pid).toBeDefined());
        expect(state().status).toBe('starting');
        await started;
        expect(state().status).toBe('running');
    });

    it('refuses to start when the port is taken', async () => {
        const port = await listen();
        setup('sleep 60', { port });
        await supervisor.start('svc');
        expect(state()).toMatchObject({ status: 'crashed', pid: undefined, error: `port ${port} is already in use` });
    });

    it('does not launch when stopped during the port check', async () => {
        const port = await listen();
        await closeServer();
        setup('sleep 60', { port });
        const started = supervisor.start('svc');
        await supervisor.stop('svc');
        await started;
        expect(state()).toMatchObject({ status: 'stopped', pid: undefined });
    });
});

describe('after a relaunch', () => {
    it('adopts a running service and can stop it', async () => {
        setup('echo up; sleep 60');
        await supervisor.start('svc');
        await until(() => expect(state().lastOutput).toBe('up'));
        const before = state();

        relaunch();
        expect(state()).toEqual(before);
        await supervisor.stop('svc');
        expect(state().status).toBe('stopped');
        expect(isAlive(before.pid!)).toBe(false);
    });

    it('reports a crash that happened while no UI was open', async () => {
        setup('sleep 0.2; echo boom; exit 7');
        await supervisor.start('svc');
        supervisor.dispose();
        await until(() => expect(store.exit('svc')?.code).toBe(7));
        await until(() => {
            relaunch();
            expect(state()).toMatchObject({ status: 'crashed', error: 'exit code 7', lastOutput: 'boom' });
        });
    });

    it('never adopts or signals an unrelated process that reused the pid', async () => {
        setup('sleep 60');
        const stranger = spawn('sleep', ['60'], { detached: true });
        try {
            store.write({ config: services[0]!, pid: stranger.pid!, identity: 'someone-else', startedAt: 1 });
            relaunch();
            expect(state()).toMatchObject({ status: expect.stringMatching(/stopped|crashed/), pid: undefined });
            await supervisor.stop('svc');
            expect(isAlive(stranger.pid!)).toBe(true);
        } finally {
            stranger.kill();
        }
    });

    it('finishes a stop that was interrupted', async () => {
        setup('sleep 60');
        await supervisor.start('svc');
        store.write({ ...store.read('svc')!, stopping: true });
        relaunch();
        await until(() => expect(state().status).toBe('stopped'));
    });

    it('still lists a running service that was removed from the config', async () => {
        setup('sleep 60');
        await supervisor.start('svc');
        relaunch([]);
        expect(state()).toMatchObject({ status: 'running', config: { name: 'svc' } });
        await supervisor.stop('svc');
        relaunch([]);
        expect(supervisor.getStates()).toEqual([]);
    });

    it('adopts instead of starting a duplicate when another UI started the service', async () => {
        setup('sleep 60');
        const other = new Supervisor(services, store);
        await other.start('svc');
        await supervisor.start('svc');
        expect(state().pid).toBe(other.getStates()[0]!.pid);
        await supervisor.stop('svc');
        await until(() => expect(other.getStates()[0]!.status).toBe('stopped'));
        other.dispose();
    });
});

describe('integrations', () => {
    const start = (command: string, environment: Integration['environment']) => {
        services = [{ name: 'svc', command, cwd: dir, env: { GREETING: 'hi' } }];
        supervisor = new Supervisor(services, store, undefined, () => [{ name: 'tool', description: '', environment }]);
        return supervisor.start('svc');
    };

    it("sets up the environment, which the service's own settings override", async () => {
        await start('echo "$TOOL $GREETING"; sleep 60', async ({ cwd }) => ({ TOOL: cwd, GREETING: 'tool' }));
        await until(() => expect(supervisor.readLog('svc')).toBe(`${dir} hi\n`));
    });

    it('asks for color, unless the environment says otherwise', async () => {
        vi.stubEnv('FORCE_COLOR', undefined);
        vi.stubEnv('NO_COLOR', undefined);
        const show = 'echo "color:$FORCE_COLOR"; sleep 60';
        await start(show, async () => ({}));
        await until(() => expect(supervisor.readLog('svc')).toBe('color:1\n'));
        await supervisor.stop('svc');
        supervisor.dispose();
        await start(show, async () => ({ FORCE_COLOR: '0' }));
        await until(() => expect(supervisor.readLog('svc')).toBe('color:0\n'));
        await supervisor.stop('svc');
        supervisor.dispose();
        await start(show, async () => ({ NO_COLOR: '1' }));
        await until(() => expect(supervisor.readLog('svc')).toBe('color:\n'));
        vi.unstubAllEnvs();
    });

    it('does not launch when an integration fails', async () => {
        await start('echo ran', async () => {
            throw new Error('version not installed');
        });
        expect(state()).toMatchObject({ status: 'crashed', error: 'tool: version not installed', pid: undefined });
        expect(supervisor.readLog('svc')).toBe('');
    });

    it('launches once when stopped and started again during the setup', async () => {
        const ready: (() => void)[] = [];
        const first = start('echo ran; sleep 60', () => new Promise((resolve) => ready.push(() => resolve({}))));
        await until(() => expect(ready).toHaveLength(1));
        await supervisor.stop('svc');
        const second = supervisor.start('svc');
        await until(() => expect(ready).toHaveLength(2));
        ready.forEach((resolve) => resolve());
        await Promise.all([first, second]);
        await until(() => expect(supervisor.readLog('svc')).toBe('ran\n'));
        expect(state().status).toBe('running');
    });
});

it('reports the port a service really listens on, until it stops', async () => {
    const listenOnAny = 'node -e \'require("net").createServer().listen(0, function () { console.log(String(this.address().port)) })\'';
    setup(listenOnAny);
    await supervisor.start('svc');
    expect(state().ports).toBeUndefined();
    await until(() => expect(state().ports).toEqual([Number(supervisor.readLog('svc'))]));
    expect(state().status).toBe('running');
    await supervisor.stop('svc');
    expect(state().ports).toBeUndefined();
});
