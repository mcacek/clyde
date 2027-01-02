import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Detected, DetectedScript, DetectedService } from 'clyde/plugin';

type Manager = 'pnpm' | 'yarn' | 'bun' | 'npm';

const LOCKFILES: [string, Manager][] = [
    ['pnpm-lock.yaml', 'pnpm'],
    ['yarn.lock', 'yarn'],
    ['bun.lock', 'bun'],
    ['bun.lockb', 'bun'],
    ['package-lock.json', 'npm'],
];

/** Run by the package manager itself, not by people. */
const LIFECYCLE = new Set(['preinstall', 'install', 'postinstall', 'prepare', 'prepublish', 'prepublishOnly', 'prepack', 'postpack']);

/** Names of scripts that finish, whatever follows them: `test:watch`, `build:dev`. */
const TASKS = new Set(['build', 'test', 'lint', 'format', 'check', 'typecheck', 'deploy', 'generate']);
const DEV = new Set(['dev', 'develop', 'watch', 'worker', 'storybook']);
/** These run the built app. With a dev server around, they would compete with it for the same port. */
const PRODUCTION = new Set(['start', 'serve', 'preview']);

/** Turn a folder's package.json scripts into config entries, or return undefined if it has no package.json. */
export function detectPackageJson(dir: string): Detected | undefined {
    const file = join(dir, 'package.json');
    if (!existsSync(file)) return undefined;

    let json: unknown;
    try {
        json = JSON.parse(readFileSync(file, 'utf8'));
    } catch (err) {
        throw new Error(`Cannot read ${file}: ${(err as Error).message}`, { cause: err });
    }
    if (!isObject(json)) throw new Error(`${file} must contain an object`);

    const commands = new Map(
        Object.entries(isObject(json.scripts) ? json.scripts : {}).filter(
            (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1].trim() !== '',
        ),
    );
    const names = [...commands.keys()].filter((name) => !isHook(name, commands));
    const hasDevServer = names.some((name) => ['dev', 'develop'].includes(name.split(':')[0]!));
    const manager = packageManager(dir, json.packageManager);

    const services: Record<string, DetectedService> = {};
    const scripts: Record<string, DetectedScript> = {};
    for (const name of names) {
        const command = `${manager} run ${quote(name)}`;
        if (isService(name, hasDevServer)) {
            const port = findPort(commands.get(name)!);
            services[name] = port === undefined ? { command } : { command, port };
        } else {
            scripts[name] = { command };
        }
    }
    return { name: projectName(json.name), services, scripts };
}

function isService(name: string, hasDevServer: boolean): boolean {
    const parts = name.split(':'); // both `dev:api` and `api:dev` are common
    if (TASKS.has(parts[0]!)) return false;
    return [parts[0]!, parts.at(-1)!].some((part) => DEV.has(part) || (!hasDevServer && PRODUCTION.has(part)));
}

function isHook(name: string, commands: Map<string, string>): boolean {
    if (LIFECYCLE.has(name)) return true;
    const base = /^(?:pre|post)(.+)$/.exec(name)?.[1];
    return base !== undefined && commands.has(base);
}

/** Only a port spelled out in the command. A wrong guess would leave the service `starting` forever. */
function findPort(command: string): number | undefined {
    const matches = command.matchAll(/(?:^|\s)(?:--port[=\s]|-p\s?|PORT=)(\d+)(?=\s|$)/g);
    const ports = new Set([...matches].map((match) => Number(match[1])));
    const [port] = ports;
    return ports.size === 1 && port! >= 1 && port! <= 65535 ? port : undefined;
}

/** The manager the package asks for, or else the one whose lockfile is nearest, as in a workspace. */
function packageManager(dir: string, field: unknown): Manager {
    const named = typeof field === 'string' ? field.split('@')[0] : undefined;
    const known = LOCKFILES.find(([, manager]) => manager === named);
    if (known) return known[1];

    for (let current = dir; ; current = dirname(current)) {
        const lockfile = LOCKFILES.find(([name]) => existsSync(join(current, name)));
        if (lockfile) return lockfile[1];
        if (existsSync(join(current, '.git')) || dirname(current) === current) return 'npm';
    }
}

/** Without the scope, because a name with a / cannot be used as an include's prefix. */
function projectName(name: unknown): string | undefined {
    return (typeof name === 'string' && name.split('/').at(-1)!.trim()) || undefined;
}

function quote(name: string): string {
    return /^[\w:.@/-]+$/.test(name) ? name : `'${name.replaceAll("'", "'\\''")}'`;
}

function isObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
