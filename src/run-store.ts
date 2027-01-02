import { createHash } from 'node:crypto';
import {
    closeSync,
    existsSync,
    fstatSync,
    mkdirSync,
    openSync,
    readdirSync,
    readFileSync,
    readSync,
    renameSync,
    rmSync,
    statSync,
    writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import type { ServiceConfig } from './config';

/** What a new UI needs to pick up a service that an earlier UI started. */
export interface RunRecord {
    config: ServiceConfig;
    pid: number;
    identity: string;
    startedAt: number;
    /** A stop was requested, so the process going away is not a crash. */
    stopping?: boolean;
}

export function stateBaseDir(): string {
    return join(process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'clyde');
}

/** Per-project state directory, keyed by the config file's path. */
export function projectStateDir(configFile: string): string {
    const hash = createHash('sha256').update(configFile).digest('hex').slice(0, 12);
    return join(stateBaseDir(), `${basename(dirname(configFile))}-${hash}`);
}

/** Stores each service's run record, exit code and log. */
export class RunStore {
    constructor(private readonly dir: string) {
        // Private because records hold configured env values and logs may hold secrets.
        mkdirSync(dir, { recursive: true, mode: 0o700 });
    }

    path(name: string, kind: 'json' | 'exit' | 'log'): string {
        return join(this.dir, `${encodeURIComponent(name)}.${kind}`);
    }

    list(): RunRecord[] {
        return readdirSync(this.dir)
            .filter((file) => file.endsWith('.json'))
            .map((file) => this.read(decodeURIComponent(file.slice(0, -'.json'.length))))
            .filter((record) => record !== undefined);
    }

    read(name: string): RunRecord | undefined {
        try {
            return JSON.parse(readFileSync(this.path(name, 'json'), 'utf8')) as RunRecord;
        } catch {
            return undefined;
        }
    }

    /** Atomic, so dying mid-write cannot lose track of a running service. */
    write(record: RunRecord): void {
        const file = this.path(record.config.name, 'json');
        writeFileSync(`${file}.tmp`, JSON.stringify(record), { mode: 0o600 });
        renameSync(`${file}.tmp`, file);
    }

    /** Forget the last run but keep its log. */
    clear(name: string): void {
        rmSync(this.path(name, 'json'), { force: true });
        rmSync(this.path(name, 'exit'), { force: true });
    }

    /** Forget a service entirely, including its log. */
    remove(name: string): void {
        this.clear(name);
        rmSync(this.path(name, 'log'), { force: true });
    }

    renameLog(from: string, to: string): void {
        if (existsSync(this.path(from, 'log'))) renameSync(this.path(from, 'log'), this.path(to, 'log'));
    }

    /** How and when the last run ended, if it ended by itself. */
    exit(name: string): { code: number; at: number } | undefined {
        const file = this.path(name, 'exit');
        if (!existsSync(file)) return undefined;
        return { code: Number(readFileSync(file, 'utf8')), at: statSync(file).mtimeMs };
    }

    /** Empties the log and opens it for appending. The caller closes the descriptor. */
    openLog(name: string): number {
        writeFileSync(this.path(name, 'log'), '', { mode: 0o600 });
        return openSync(this.path(name, 'log'), 'a');
    }

    /** The end of the log, starting at a whole line when it has to be cut. */
    logTail(name: string, bytes = 4096): string {
        let fd: number;
        try {
            fd = openSync(this.path(name, 'log'), 'r');
        } catch {
            return '';
        }
        try {
            const { size } = fstatSync(fd);
            const buffer = Buffer.alloc(Math.min(size, bytes));
            const read = readSync(fd, buffer, 0, buffer.length, size - buffer.length);
            const start = size > bytes ? buffer.indexOf('\n') + 1 : 0;
            return buffer.toString('utf8', start, read);
        } finally {
            closeSync(fd);
        }
    }
}
