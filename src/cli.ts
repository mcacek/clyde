import { existsSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { version } from '../package.json';
import { CONFIG_FILENAME } from './config';

const HELP = `Usage: curated [path]

Opens the dashboard for a project. The path is a config file, or a folder
containing ${CONFIG_FILENAME}. It defaults to the current folder.

Options:
  -h, --help     Show this help
  -v, --version  Show the version`;

export type Command = { type: 'open'; path: string } | { type: 'print'; text: string };

/** Throws with a message fit for the user when the arguments are wrong. */
export function parseCommand(args: string[]): Command {
    const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: { help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } },
    });
    if (values.help) return { type: 'print', text: HELP };
    if (values.version) return { type: 'print', text: version };
    if (positionals.length > 1) throw new Error(`Expected one path, got ${positionals.length}. See curated --help`);
    return { type: 'open', path: positionals[0] ?? '.' };
}

/** The config file to create when `path` is a folder without one, otherwise undefined. */
export function missingConfig(path: string): string | undefined {
    const dir = resolve(path);
    if (!existsSync(dir) || !statSync(dir).isDirectory()) return undefined;
    const file = join(dir, CONFIG_FILENAME);
    return existsSync(file) ? undefined : file;
}

/** Create an empty project named after its folder. Never overwrites a file. */
export function createConfig(file: string): void {
    const name = basename(resolve(file, '..')) || 'project';
    writeFileSync(file, `${JSON.stringify({ name, services: {}, scripts: {} }, null, 4)}\n`, { flag: 'wx' });
}

/** Ask a yes/no question. Enter means yes; Ctrl+C and end of input mean no. */
export async function confirm(question: string): Promise<boolean> {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const closed = new Promise<string>((resolve) => rl.once('close', () => resolve('no')));
    const answer = await Promise.race([rl.question(`${question} [Y/n] `), closed]);
    rl.close();
    return ['', 'y', 'yes'].includes(answer.trim().toLowerCase());
}
