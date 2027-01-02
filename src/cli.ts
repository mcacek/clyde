import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { version } from '../package.json';
import { CONFIG_FILENAME } from './config';

const HELP = `Usage: clyde [path]
       clyde init [folder] [--detect]

Opens the dashboard for a project. The path is a config file, or a folder
containing ${CONFIG_FILENAME}. Without a path it opens the current folder's project,
or lists the projects you have opened before if the folder has none.

init creates a ${CONFIG_FILENAME} in the folder, by default the current one. To open a
folder that is itself called init, use ./init.

Options:
  -d, --detect   With init: add services and scripts found in the folder,
                 such as those in package.json
  -h, --help     Show this help
  -v, --version  Show the version`;

export type Command =
    | { type: 'open'; path?: string }
    | { type: 'init'; path: string; detect: boolean }
    | { type: 'print'; text: string };

/** Throws with a message fit for the user when the arguments are wrong. */
export function parseCommand(args: string[]): Command {
    const { values, positionals } = parseArgs({
        args,
        allowPositionals: true,
        options: {
            help: { type: 'boolean', short: 'h' },
            version: { type: 'boolean', short: 'v' },
            detect: { type: 'boolean', short: 'd' },
        },
    });
    if (values.help) return { type: 'print', text: HELP };
    if (values.version) return { type: 'print', text: version };
    const isInit = positionals[0] === 'init';
    if (isInit) positionals.shift();
    if (values.detect && !isInit) throw new Error('--detect only works with clyde init. See clyde --help');
    if (positionals.length > 1) throw new Error(`Expected one path, got ${positionals.length}. See clyde --help`);
    if (isInit) return { type: 'init', path: positionals[0] ?? '.', detect: values.detect ?? false };
    return { type: 'open', path: positionals[0] };
}

/** Ask a yes/no question. Enter means yes; Ctrl+C and end of input mean no. */
export async function confirm(question: string): Promise<boolean> {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const closed = new Promise<string>((resolve) => rl.once('close', () => resolve('no')));
    const answer = await Promise.race([rl.question(`${question} [Y/n] `), closed]);
    rl.close();
    return ['', 'y', 'yes'].includes(answer.trim().toLowerCase());
}
