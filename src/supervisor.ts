import { spawn } from 'node:child_process';
import { closeSync, existsSync } from 'node:fs';
import { connect } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import type { ServiceConfig } from './config';
import { toLines } from './log-text';
import type { Env, Integration } from './plugin';
import { resolveEnvironment } from './plugins';
import { listeningPorts } from './ports';
import { isFromPreviousBoot, isGroupAlive, processIdentity, signalGroup } from './process';
import type { RunRecord, RunStore } from './run-store';

export type ServiceStatus = 'stopped' | 'starting' | 'running' | 'stopping' | 'crashed';

export interface ServiceState {
    config: ServiceConfig;
    status: ServiceStatus;
    pid?: number;
    startedAt?: number;
    /** TCP ports its processes listen on right now, ascending. Undefined when there are none. */
    ports?: number[];
    /** Why the service crashed. */
    error?: string;
    /** Most recent non-empty line the service printed. */
    lastOutput?: string;
    /** The process was started with settings that have been edited since. */
    outdated?: boolean;
    /** The latest run that ended by itself. Cleared by starting or stopping. */
    lastRun?: { startedAt: number; finishedAt: number; exitCode: number };
}

/** What the dashboard needs; lets tests supply fixed states. */
export interface ServiceController {
    getStates(): readonly ServiceState[];
    subscribe(listener: () => void): () => void;
    start(name: string): Promise<void>;
    stop(name: string): Promise<void>;
    restart(name: string): Promise<void>;
    /** Recent raw output, up to the last 256 KB. */
    readLog(name: string): string;
}

const LOG_VIEW_BYTES = 256 * 1024;
const REFRESH_MS = 500;
const PORT_SCAN_MS = 1000;
const PORT_POLL_MS = 250;
const GROUP_POLL_MS = 100;

// Records the exit code on disk, so it is known even if no UI was open at the time.
const WRAPPER = '/bin/sh -c "$1"; code=$?; echo "$code" > "$2.tmp" && mv "$2.tmp" "$2"; exit "$code"';

/**
 * Runs a project's services, or its scripts, and tracks their status.
 *
 * Services are independent of this process: each leads its own process group,
 * logs to a file, and has a record in the RunStore. A new Supervisor adopts
 * whatever an earlier one left running, however that one ended. Both kinds are
 * watched the same way, through the pid and the files, never the child handle.
 */
export class Supervisor implements ServiceController {
    private states: Map<string, ServiceState>;
    /** The latest start of each service, so one that was overtaken while waiting can tell. */
    private readonly launches = new Map<string, symbol>();
    private readonly stops = new Map<string, Promise<void>>();
    private readonly listeners = new Set<() => void>();
    private disposed = false;
    private readonly timer: ReturnType<typeof setInterval>;
    private readonly portTimer: ReturnType<typeof setInterval>;
    private scanning = false;

    constructor(
        services: ServiceConfig[],
        private readonly store: RunStore,
        private readonly killAfterMs = 5000,
        /** Asked at every start, so a change of settings applies to the next one. */
        private readonly integrations: () => readonly Integration[] = () => [],
        /** Command lines of processes whose ports are not the service's own. */
        private readonly toolProcesses: () => readonly RegExp[] = () => [],
    ) {
        this.states = new Map(services.map((config) => [config.name, { config, status: 'stopped' }]));
        for (const record of store.list()) this.hydrate(record);
        this.timer = setInterval(() => this.refresh(), REFRESH_MS);
        this.portTimer = setInterval(() => void this.scanPorts(), PORT_SCAN_MS);
    }

    /** Stop watching. Services keep running. */
    dispose(): void {
        this.disposed = true;
        clearInterval(this.timer);
        clearInterval(this.portTimer);
        this.listeners.clear();
    }

    getStates(): readonly ServiceState[] {
        return [...this.states.values()];
    }

    subscribe(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => void this.listeners.delete(listener);
    }

    async start(name: string): Promise<void> {
        const { config, status } = this.state(name);
        if (status !== 'stopped' && status !== 'crashed') return;

        // Another UI may have started it since we last looked.
        const existing = this.store.read(name);
        if (existing && isRunning(existing)) return this.adopt(existing);

        this.update(name, {
            status: 'starting',
            pid: undefined,
            startedAt: undefined,
            error: undefined,
            lastOutput: undefined,
            lastRun: undefined,
        });

        const launch = Symbol(name);
        this.launches.set(name, launch);
        // False once it was stopped, and perhaps started again, during one of the waits below.
        const isCurrent = () => this.launches.get(name) === launch && this.states.get(name)?.status === 'starting';

        // Otherwise the readiness check would mistake the other process for this service.
        if (config.port !== undefined && (await isPortOpen(config.port))) {
            if (isCurrent()) {
                this.update(name, { status: 'crashed', error: `port ${config.port} is already in use` });
            }
            return;
        }
        if (!isCurrent()) return;
        if (!existsSync(config.cwd)) {
            this.update(name, { status: 'crashed', error: `directory not found: ${config.cwd}` });
            return;
        }

        let env: Env;
        try {
            env = await resolveEnvironment(this.integrations(), { cwd: config.cwd, env: withColor(process.env) });
        } catch (err) {
            if (isCurrent()) this.update(name, { status: 'crashed', error: (err as Error).message });
            return;
        }
        if (!isCurrent()) return;

        this.store.clear(name);
        const log = this.store.openLog(name);
        const childEnv = { ...env, ...config.env };
        if (childEnv.NO_COLOR) delete childEnv.FORCE_COLOR; // tools complain about having both
        const child = spawn('/bin/sh', ['-c', WRAPPER, 'sh', config.command, this.store.path(name, 'exit')], {
            cwd: config.cwd,
            env: childEnv as NodeJS.ProcessEnv,
            detached: true,
            stdio: ['ignore', log, log],
        });
        closeSync(log);
        child.on('error', (err) => {
            if (child.pid === undefined) this.update(name, { status: 'crashed', error: err.message });
        });
        if (child.pid === undefined) return;

        const record: RunRecord = {
            config,
            pid: child.pid,
            identity: processIdentity(child.pid) ?? '',
            startedAt: Date.now(),
        };
        this.store.write(record);
        child.on('exit', () => this.refresh()); // notice sooner than the next poll
        child.unref();
        await this.adopt(record);
    }

    /** Resolves once the whole process group is gone, also when a stop was already under way. */
    stop(name: string): Promise<void> {
        const pending = this.stops.get(name) ?? this.stopNow(name).finally(() => this.stops.delete(name));
        this.stops.set(name, pending);
        return pending;
    }

    private async stopNow(name: string): Promise<void> {
        const { status, pid } = this.state(name);
        if (status !== 'starting' && status !== 'running') return;
        const record = this.store.read(name);
        if (pid === undefined || record?.pid !== pid || !isRunning(record)) {
            // Not launched yet, or already gone: there is nothing safe to signal.
            if (pid === undefined) this.update(name, { status: 'stopped' });
            else this.refresh();
            return;
        }

        this.update(name, { status: 'stopping' });
        this.store.write({ ...record, stopping: true });
        signalGroup(pid, 'SIGTERM');
        const deadline = Date.now() + this.killAfterMs;
        while (await isGroupAlive(pid)) {
            if (Date.now() >= deadline) {
                signalGroup(pid, 'SIGKILL');
                break;
            }
            await sleep(GROUP_POLL_MS);
        }
        this.store.clear(name);
        this.update(name, {
            status: 'stopped',
            pid: undefined,
            startedAt: undefined,
            outdated: undefined,
            ports: undefined,
            lastRun: undefined,
        });
    }

    async restart(name: string): Promise<void> {
        await this.stop(name);
        if (this.states.has(name)) await this.start(name);
    }

    /**
     * Switch to an edited list of services. Running processes are left alone: new
     * settings apply at the next start, and removed services stay listed until stopped.
     */
    reconfigure(services: ServiceConfig[]): void {
        const old = this.states;
        this.states = new Map();
        for (const config of services) {
            const state = old.get(config.name) ?? { config, status: 'stopped' };
            const launched = state.pid === undefined ? undefined : this.store.read(config.name)?.config;
            this.states.set(config.name, {
                ...state,
                config,
                outdated: launched && !isSameConfig(launched, config),
            });
        }
        for (const [name, state] of old) {
            const active = state.status !== 'stopped' && state.status !== 'crashed';
            if (active && !this.states.has(name)) this.states.set(name, state);
        }
        this.notify();
    }

    /** Carry a stopped service's log over to its new name. Call before `reconfigure`. */
    renameStopped(from: string, to: string): void {
        this.store.clear(from);
        this.store.renameLog(from, to);
        const state = this.states.get(from);
        if (state) this.states.set(to, state);
        this.states.delete(from);
    }

    /** Drop a stopped service and its files. */
    forget(name: string): void {
        this.states.delete(name);
        this.store.remove(name);
        this.notify();
    }

    readLog(name: string): string {
        return this.store.logTail(name, LOG_VIEW_BYTES);
    }

    /** Restore one service from the record an earlier Supervisor left. */
    private hydrate(record: RunRecord): void {
        const { name } = record.config;
        const running = isRunning(record);
        if (!this.states.has(name)) {
            // Removed from the config since: still list it while it runs, so it can be stopped.
            if (!running) return this.store.clear(name);
            this.states.set(name, { config: record.config, status: 'stopped' });
        }
        if (!running) return this.settle(name, record);
        void this.adopt(record);
        if (record.stopping) void this.stop(name); // finish an interrupted stop
    }

    /** Track a live process. Resolves once it is ready or no longer starting. */
    private async adopt({ config, pid, startedAt }: RunRecord): Promise<void> {
        const { name, port } = config; // as launched, which may differ from the current config
        this.update(name, {
            status: port === undefined ? 'running' : 'starting',
            pid,
            startedAt,
            error: undefined,
            lastOutput: this.lastOutput(name),
            outdated: !isSameConfig(config, this.state(name).config),
        });
        if (port === undefined) return;

        const isStarting = () => {
            const current = this.states.get(name);
            return !this.disposed && current?.pid === pid && current.status === 'starting';
        };
        while (!(await isPortOpen(port))) {
            await sleep(PORT_POLL_MS);
            if (!isStarting()) return;
        }
        if (isStarting()) this.update(name, { status: 'running' });
    }

    private refresh(): void {
        for (const {
            config: { name },
            status,
            pid,
            lastOutput,
        } of this.states.values()) {
            if (pid === undefined || (status !== 'starting' && status !== 'running')) continue;

            const record = this.store.read(name);
            if (record?.pid !== pid || !isRunning(record)) {
                if (record?.pid === pid) signalGroup(pid, 'SIGTERM'); // children left behind by a dead leader
                this.settle(name, record);
                continue;
            }
            const output = this.lastOutput(name);
            if (output !== lastOutput) this.update(name, { lastOutput: output });
        }
    }

    /** Only for display: whether a service is ready depends on its configured port alone. */
    private async scanPorts(): Promise<void> {
        const active = [...this.states.values()].filter((s) => s.pid !== undefined && (s.status === 'starting' || s.status === 'running'));
        if (this.scanning || active.length === 0) return;
        this.scanning = true;
        try {
            const found = await listeningPorts(
                active.map((s) => s.pid!),
                this.toolProcesses(),
            );
            for (const {
                config: { name },
                pid,
            } of active) {
                const current = this.states.get(name);
                const ports = found.get(pid!);
                // It may have been stopped or restarted during the scan.
                if (this.disposed || current?.pid !== pid || isDeepStrictEqual(current?.ports, ports)) continue;
                this.update(name, { ports });
            }
        } catch {
            // Try again at the next tick.
        } finally {
            this.scanning = false;
        }
    }

    /** Work out how a process that is no longer running ended. */
    private settle(name: string, record: RunRecord | undefined): void {
        const exit = this.store.exit(name);
        const code = exit?.code;
        const expected = !record || record.stopping || code === 0 || (code === undefined && isFromPreviousBoot(record.identity));
        this.update(name, {
            status: expected ? 'stopped' : 'crashed',
            pid: undefined,
            startedAt: undefined,
            outdated: undefined,
            ports: undefined,
            error: expected ? undefined : code === undefined ? 'killed unexpectedly' : `exit code ${code}`,
            lastOutput: this.lastOutput(name),
            lastRun: record && exit && { startedAt: record.startedAt, finishedAt: exit.at, exitCode: exit.code },
        });
    }

    private lastOutput(name: string): string | undefined {
        return toLines(this.store.logTail(name))
            .filter((line) => line.trim())
            .at(-1)
            ?.trim();
    }

    private state(name: string): ServiceState {
        const state = this.states.get(name);
        if (!state) throw new Error(`Unknown service: ${name}`);
        return state;
    }

    private update(name: string, patch: Partial<ServiceState>): void {
        const state = this.states.get(name);
        if (!state) return; // deleted while an operation was in flight
        this.states.set(name, { ...state, ...patch });
        this.notify();
    }

    private notify(): void {
        for (const listener of this.listeners) listener();
    }
}

/** Many tools only use color in a terminal, and here they write to a file. 1 stands for the 16 basic colors. */
function withColor(env: Env): Env {
    return { FORCE_COLOR: '1', ...env };
}

export function isRunning({ pid, identity }: RunRecord): boolean {
    return processIdentity(pid) === identity;
}

function isSameConfig(a: ServiceConfig, b: ServiceConfig): boolean {
    return isDeepStrictEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b))); // drop undefined keys
}

/** Dev servers bind to IPv4, IPv6 or both, so either counts. */
async function isPortOpen(port: number): Promise<boolean> {
    const results = await Promise.all(['127.0.0.1', '::1'].map((host) => canConnect(port, host)));
    return results.includes(true);
}

function canConnect(port: number, host: string): Promise<boolean> {
    return new Promise((resolve) => {
        const socket = connect({ port, host });
        const done = (open: boolean) => {
            socket.destroy();
            resolve(open);
        };
        socket.setTimeout(1000, () => done(false));
        socket.once('connect', () => done(true));
        socket.once('error', () => done(false));
    });
}
