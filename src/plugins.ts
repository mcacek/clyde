import node from '../plugins/node';
import { ConfigError, parseProject } from './config';
import type { Detected, Env, Integration, LaunchContext, Plugin } from './plugin';
import type { Settings } from './settings';

/** Shipped with clyde. They use nothing but the public interface, as any other plugin would. */
export const BUILTIN_PLUGINS: readonly Plugin[] = [node];

/** In the order they are applied. A later one can override an earlier one, unless both provide the same thing. */
export function integrationsOf(plugins: readonly Plugin[]): Integration[] {
    return plugins.flatMap((plugin) => plugin.integrations ?? []);
}

export function isEnabled({ name }: Integration, settings: Settings): boolean {
    return settings.integrations[name]?.enabled ?? true;
}

/** Apply the integrations in order; each one sees the changes of those before it. */
export async function resolveEnvironment(integrations: readonly Integration[], context: LaunchContext): Promise<Env> {
    let { env } = context;
    const provided = new Set<string>();
    for (const integration of integrations) {
        const { provides } = integration;
        if (provides !== undefined && provided.has(provides)) continue;
        try {
            const changes = await integration.environment({ ...context, env });
            if (!changes) continue;
            env = { ...env, ...changes };
            if (provides !== undefined) provided.add(provides);
        } catch (err) {
            throw new Error(`${integration.name}: ${(err as Error).message}`, { cause: err });
        }
    }
    return env;
}

/**
 * Combine what the plugins find in a folder, or return undefined if none of them
 * recognizes it. When two find an entry of the same name, the later one's gets
 * its plugin's name in front.
 */
export async function detectProject(plugins: readonly Plugin[], dir: string): Promise<Detected | undefined> {
    let result: (Required<Omit<Detected, 'name'>> & Pick<Detected, 'name'>) | undefined;
    for (const plugin of plugins) {
        let found: Detected | undefined;
        try {
            found = await plugin.detect?.({ dir });
            if (found) parseProject(found, dir); // never pass on entries that clyde could not load
        } catch (err) {
            throw new ConfigError(`${plugin.name}: ${(err as Error).message}`);
        }
        if (!found) continue;

        result ??= { services: {}, scripts: {} };
        result.name ??= found.name;
        for (const kind of ['services', 'scripts'] as const) {
            for (const [name, entry] of Object.entries(found[kind] ?? {})) {
                result[kind][Object.hasOwn(result[kind], name) ? `${plugin.name}:${name}` : name] = entry;
            }
        }
    }
    return result;
}
