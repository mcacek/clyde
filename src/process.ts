import { execFile, execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';

const LINUX = process.platform === 'linux';

/**
 * A value unique to this run of `pid`, or undefined when it is not running.
 *
 * A saved pid alone is unsafe: after a crash or reboot the OS may have given it
 * to an unrelated process, which we must never adopt or signal. Zombies count as
 * not running.
 */
export function processIdentity(pid: number): string | undefined {
    try {
        if (LINUX) {
            const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
            // The command name (field 2) may contain spaces, so split after its closing paren.
            const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
            if (fields[0] === 'Z' || fields[0] === 'X') return undefined;
            return `${bootId()}:${fields[19]}`; // field 22: start time in ticks since boot
        }
        const out = execFileSync('ps', ['-o', 'stat=,lstart=', '-p', String(pid)], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
            env: { ...process.env, LC_ALL: 'C' },
        }).trim();
        const [stat = '', ...started] = out.split(/\s+/);
        return stat === '' || stat.startsWith('Z') ? undefined : started.join(' ');
    } catch {
        return undefined;
    }
}

/** True when the identity was recorded before the last reboot. Only detectable on Linux. */
export function isFromPreviousBoot(identity: string): boolean {
    return LINUX && !identity.startsWith(`${bootId()}:`);
}

function bootId(): string {
    return readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
}

export function signalGroup(pgid: number, signal: NodeJS.Signals): void {
    try {
        process.kill(-pgid, signal);
    } catch {
        // Already gone.
    }
}

/** True while the group has a member that is not a zombie. */
export async function isGroupAlive(pgid: number): Promise<boolean> {
    try {
        process.kill(-pgid, 0);
    } catch {
        return false;
    }
    const { stdout } = await promisify(execFile)('ps', ['-A', '-o', 'pgid=,stat=']);
    return stdout.split('\n').some((line) => {
        const [group, stat] = line.trim().split(/\s+/);
        return Number(group) === pgid && !stat?.startsWith('Z');
    });
}
