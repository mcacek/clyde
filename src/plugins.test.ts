import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Detected, Env, Integration, Plugin } from './plugin';
import { BUILTIN_PLUGINS, detectProject, integrationsOf, isEnabled, resolveEnvironment } from './plugins';

const cwd = '/repo';
const env: Env = { PATH: '/bin' };

describe('resolveEnvironment', () => {
    const integration = (name: string, environment: Integration['environment']): Integration => ({ name, description: '', environment });

    it('applies integrations in order, skipping those that do not apply', async () => {
        const result = await resolveEnvironment(
            [
                integration('a', async () => ({ A: '1', B: '1' })),
                integration('none', async () => undefined),
                integration('b', async (context) => ({ B: `${context.env.B}2` })),
            ],
            { cwd, env },
        );
        expect(result).toEqual({ ...env, A: '1', B: '12' });
        expect(env).not.toHaveProperty('A');
    });

    it('uses only the first of those that provide the same thing', async () => {
        const node = (name: string, result: Env | undefined) => ({ ...integration(name, async () => result), provides: 'node' });
        const unused = {
            ...integration('unused', async () => {
                throw new Error('should not run');
            }),
            provides: 'node',
        };
        const result = await resolveEnvironment(
            [node('not here', undefined), node('first', { NODE: 'first' }), unused, integration('other', async () => ({ A: '1' }))],
            { cwd, env },
        );
        expect(result).toEqual({ ...env, NODE: 'first', A: '1' });
    });

    it('names the integration that failed', async () => {
        const broken = integration('broken', async () => {
            throw new Error('oops');
        });
        await expect(resolveEnvironment([broken], { cwd, env })).rejects.toThrow('broken: oops');
    });
});

describe('detectProject', () => {
    const plugin = (name: string, found: Detected | undefined): Plugin => ({ name, apiVersion: 1, detect: async () => found });
    const command = (text: string) => ({ command: text });

    it('combines what the plugins find, keeping entries with the same name apart', async () => {
        expect(
            await detectProject(
                [
                    { name: 'no detection', apiVersion: 1 },
                    plugin('go', undefined),
                    plugin('node', { services: { dev: command('vite') }, scripts: { test: command('vitest') } }),
                    plugin('python', {
                        name: 'shop',
                        services: { dev: command('uvicorn'), worker: command('celery') },
                        scripts: { test: command('pytest') },
                    }),
                ],
                cwd,
            ),
        ).toEqual({
            name: 'shop',
            services: { dev: command('vite'), 'python:dev': command('uvicorn'), worker: command('celery') },
            scripts: { test: command('vitest'), 'python:test': command('pytest') },
        });
        expect(await detectProject([plugin('go', undefined)], cwd)).toBeUndefined();
    });

    it('names the plugin that returns an invalid entry', async () => {
        await expect(detectProject([plugin('bad', { services: { dev: command('') } })], cwd)).rejects.toThrow(
            'bad: services.dev.command must be a non-empty string',
        );
    });
});

it('has every integration on unless it is turned off', () => {
    const on = (settings: Parameters<typeof isEnabled>[1]) =>
        integrationsOf(BUILTIN_PLUGINS)
            .filter((i) => isEnabled(i, settings))
            .map((i) => i.name);
    expect(on({ integrations: {}, plugins: {} })).toEqual(['fnm', 'nvm']);
    expect(on({ integrations: { fnm: { enabled: false } }, plugins: {} })).toEqual(['nvm']);
});

// Otherwise the built-in plugins would not show that the interface is enough for others.
it('keeps the built-in plugins to the public interface', () => {
    const files = readdirSync('plugins', { recursive: true, encoding: 'utf8' }).filter(
        (file) => file.endsWith('.ts') && !file.endsWith('.test.ts'),
    );
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
        const imports = [...readFileSync(join('plugins', file), 'utf8').matchAll(/from '([^']+)'/g)].map((match) => match[1]!);
        expect(imports.filter((from) => !/^(node:|\.\/|clyde\/plugin$)/.test(from)).map((from) => `${file}: ${from}`)).toEqual([]);
    }
});
