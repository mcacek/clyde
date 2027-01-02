import { spawn, type ChildProcess } from 'node:child_process';
import { afterEach, expect, it, vi } from 'vitest';
import { commandsFromPs, findOwners, listeningPorts, parseLsof, parseProcNet } from './ports';

let child: ChildProcess | undefined;
afterEach(() => {
    if (child?.pid) process.kill(-child.pid, 'SIGKILL');
    child = undefined;
});

it('finds the ports of a group, including a child that left it', async () => {
    const server = (then = '') => `const s = require("net").createServer().listen(0, () => { console.log(s.address().port); ${then} });`;
    // The child exits with its parent's pipe, so that it cannot outlive the test.
    const nested = `process.stdin.resume().on("end", () => process.exit()); ${server()}`;
    const script = server(
        `require("child_process").spawn(process.execPath, ["-e", ${JSON.stringify(nested)}], { detached: true, stdio: ["pipe", "inherit", "inherit"] });`,
    );
    child = spawn(process.execPath, ['-e', script], { detached: true, stdio: ['ignore', 'pipe', 'inherit'] });
    let output = '';
    child.stdout!.on('data', (data) => {
        output += data;
    });
    const ports = await vi.waitFor(
        () => {
            const lines = output.trim().split('\n').map(Number);
            expect(lines).toHaveLength(2);
            return lines;
        },
        { timeout: 4000 },
    );

    expect(await listeningPorts([child.pid!])).toEqual(new Map([[child.pid!, ports.sort((a, b) => a - b)]]));
    expect(await listeningPorts([])).toEqual(new Map());

    // Matches only the child, whose code starts with that. Twice, as a global pattern keeps state.
    const own = Number(output.trim().split('\n')[0]);
    for (const pattern of [/ -e process\.stdin/g, / -e process\.stdin/g]) {
        expect(await listeningPorts([child.pid!], [/no match/, pattern])).toEqual(new Map([[child.pid!, [own]]]));
    }
    expect(await listeningPorts([child.pid!], [/createServer/])).toEqual(new Map());
    expect(await commandsFromPs([child.pid!])).toEqual([[child.pid!, expect.stringContaining('createServer')]]);
});

it('assigns processes to groups through their ancestors, and survives a loop', () => {
    expect(
        findOwners(
            [
                { pid: 10, ppid: 1, pgid: 10 },
                { pid: 11, ppid: 10, pgid: 10 },
                { pid: 12, ppid: 11, pgid: 12 },
                { pid: 20, ppid: 1, pgid: 20 },
                { pid: 30, ppid: 31, pgid: 30 },
                { pid: 31, ppid: 30, pgid: 31 },
            ],
            new Set([10]),
        ),
    ).toEqual(
        new Map([
            [10, 10],
            [11, 10],
            [12, 10],
        ]),
    );
});

it('reads listening sockets from /proc/net', () => {
    expect(
        parseProcNet(
            [
                '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode',
                '   0: 0100007F:0BB8 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 111 1 0 100 0 0 10 0',
                '   1: 0100007F:0BB8 0100007F:D431 01 00000000:00000000 00:00000000 00000000  1000        0 222 1 0 20 4 30 10 -1',
                '   2: 00000000000000000000000001000000:1F90 00000000000000000000000000000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 333 1 0 100 0 0 10 0',
                '',
            ].join('\n'),
        ),
    ).toEqual([
        ['111', 3000],
        ['333', 8080],
    ]);
});

it('reads listening sockets from lsof', () => {
    expect(parseLsof('p10\nf20\nn*:3000\nf21\nn[::1]:3001\np11\nf5\nn127.0.0.1:9229\n')).toEqual(
        new Map([
            [10, [3000, 3001]],
            [11, [9229]],
        ]),
    );
    expect(parseLsof('')).toEqual(new Map());
});
