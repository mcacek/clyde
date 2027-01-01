import { fnm } from './fnm';
import type { Env, Integration } from './integration';

/** Applied in this order, so a later integration can override an earlier one. */
const INTEGRATIONS: readonly Integration[] = [fnm];

/** All integrations except those listed in `CLYDE_DISABLE_INTEGRATIONS`, separated by commas. */
export function enabledIntegrations(env: Env = process.env): Integration[] {
    const disabled = new Set((env.CLYDE_DISABLE_INTEGRATIONS ?? '').split(',').map((name) => name.trim()));
    return INTEGRATIONS.filter(({ name }) => !disabled.has(name));
}
