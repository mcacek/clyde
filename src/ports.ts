import { execFile } from 'node:child_process';
import { readdir, readFile, readlink } from 'node:fs/promises';

interface ProcessInfo {
    pid: number;
    ppid: number;
    pgid: number;
}

/**
 * The TCP ports that processes listen on, ascending, by process group. Includes
 * descendants that moved to a group of their own. Groups without ports are left
 * out. Servers in a container are not found, as they are not our processes. Nor
 * are the ports of a process whose command line matches one of `ignored`.
 */
export async function listeningPorts(groups: number[], ignored: readonly RegExp[] = []): Promise<Map<number, number[]>> {
    const linux = process.platform === 'linux';
    const owners = findOwners(await (linux ? processesFromProc() : processesFromPs()), new Set(groups));
    const pids = [...owners.keys()];
    const byPid = pids.length === 0 ? new Map<number, number[]>() : await (linux ? portsFromProc(pids) : portsFromLsof(pids));

    if (ignored.length > 0) {
        const listening = [...byPid].filter(([, ports]) => ports.length > 0).map(([pid]) => pid);
        for (const [pid, command] of await (linux ? commandsFromProc(listening) : commandsFromPs(listening))) {
            if (ignored.some((pattern) => command.search(pattern) !== -1)) byPid.delete(pid); // unlike `test`, `search` has no state
        }
    }

    const found = new Map<number, Set<number>>();
    for (const [pid, ports] of byPid) {
        const group = owners.get(pid);
        if (group === undefined) continue;
        const all = found.get(group) ?? new Set();
        ports.forEach((port) => all.add(port));
        found.set(group, all);
    }
    return new Map([...found].filter(([, ports]) => ports.size > 0).map(([group, ports]) => [group, [...ports].sort((a, b) => a - b)]));
}

/** Map each process that belongs to one of the groups, itself or through an ancestor, to that group. */
export function findOwners(processes: ProcessInfo[], groups: Set<number>): Map<number, number> {
    const byPid = new Map(processes.map((process) => [process.pid, process]));
    const owners = new Map<number, number>();
    for (const { pid } of processes) {
        const seen = new Set<number>(); // the list is not a snapshot, so a reused pid could form a loop
        for (let current = byPid.get(pid); current && !seen.has(current.pid); current = byPid.get(current.ppid)) {
            if (groups.has(current.pgid)) {
                owners.set(pid, current.pgid);
                break;
            }
            seen.add(current.pid);
        }
    }
    return owners;
}

async function processesFromProc(): Promise<ProcessInfo[]> {
    const pids = (await readdir('/proc')).filter((name) => /^\d+$/.test(name));
    const processes = await Promise.all(
        pids.map(async (pid) => {
            const stat = await readFile(`/proc/${pid}/stat`, 'utf8').catch(() => undefined); // it may have exited
            if (stat === undefined) return [];
            // The command name may contain spaces and parens, so start after the last one.
            const [, ppid, pgid] = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
            return [{ pid: Number(pid), ppid: Number(ppid), pgid: Number(pgid) }];
        }),
    );
    return processes.flat();
}

async function portsFromProc(pids: number[]): Promise<Map<number, number[]>> {
    const tables = await Promise.all(['tcp', 'tcp6'].map((name) => readFile(`/proc/net/${name}`, 'utf8').catch(() => '')));
    const portByInode = new Map(tables.flatMap(parseProcNet));
    return new Map(
        await Promise.all(
            pids.map(async (pid): Promise<[number, number[]]> => {
                const fds = await readdir(`/proc/${pid}/fd`).catch(() => []); // it exited, or belongs to another user
                const links = await Promise.all(fds.map((fd) => readlink(`/proc/${pid}/fd/${fd}`).catch(() => '')));
                const ports = links.map((link) => portByInode.get(/^socket:\[(\d+)\]$/.exec(link)?.[1] ?? ''));
                return [pid, ports.filter((port) => port !== undefined)];
            }),
        ),
    );
}

/** Listening sockets in /proc/net/tcp, as inode and port. */
export function parseProcNet(table: string): [string, number][] {
    return table
        .split('\n')
        .slice(1)
        .flatMap((line): [string, number][] => {
            const fields = line.trim().split(/\s+/);
            const [, local, , state] = fields;
            if (state !== '0A') return []; // LISTEN
            return [[fields[9]!, parseInt(local!.slice(local!.lastIndexOf(':') + 1), 16)]];
        });
}

async function commandsFromProc(pids: number[]): Promise<[pid: number, command: string][]> {
    return Promise.all(
        pids.map(async (pid): Promise<[number, string]> => {
            const args = await readFile(`/proc/${pid}/cmdline`, 'utf8').catch(() => '');
            return [pid, args.replaceAll('\0', ' ').trim()];
        }),
    );
}

export async function commandsFromPs(pids: number[]): Promise<[pid: number, command: string][]> {
    if (pids.length === 0) return [];
    const lines = (await run('ps', ['-ww', '-o', 'pid=,args=', '-p', pids.join(',')])).split('\n');
    return lines.flatMap((line): [number, string][] => {
        const [, pid, command] = /^\s*(\d+)\s+(.*)$/.exec(line) ?? [];
        return pid ? [[Number(pid), command!]] : [];
    });
}

async function processesFromPs(): Promise<ProcessInfo[]> {
    return (await run('ps', ['-A', '-o', 'pid=,ppid=,pgid=']))
        .split('\n')
        .filter((line) => line.trim())
        .map((line) => {
            const [pid, ppid, pgid] = line.trim().split(/\s+/).map(Number);
            return { pid: pid!, ppid: ppid!, pgid: pgid! };
        });
}

export async function portsFromLsof(pids: number[]): Promise<Map<number, number[]>> {
    return parseLsof(await run('lsof', ['-nP', '-a', '-iTCP', '-sTCP:LISTEN', '-p', pids.join(','), '-Fn']));
}

/** `lsof -Fn` prints a `p` line with the pid, then an `n` line like `n127.0.0.1:3000` for each socket. */
export function parseLsof(output: string): Map<number, number[]> {
    const ports = new Map<number, number[]>();
    let current: number[] = [];
    for (const line of output.split('\n')) {
        if (line.startsWith('p')) ports.set(Number(line.slice(1)), (current = []));
        const port = /^n.*:(\d+)$/.exec(line)?.[1];
        if (port) current.push(Number(port));
    }
    return ports;
}

/** Output of a command, also when it fails: lsof does when any of the processes has no match. */
function run(command: string, args: string[]): Promise<string> {
    return new Promise((resolve) => {
        execFile(command, args, { timeout: 5000, maxBuffer: 16 * 1024 * 1024 }, (_, stdout) => resolve(stdout));
    });
}
