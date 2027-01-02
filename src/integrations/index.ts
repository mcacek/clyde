import type { Settings } from '../settings';
import { fnm } from './fnm';
import type { Integration } from './integration';
import { nvm } from './nvm';

/**
 * Applied in this order. A later one can override an earlier one, unless both provide the same thing.
 * Add new ones to clyde-settings.schema.json too.
 */
export const INTEGRATIONS: readonly Integration[] = [fnm, nvm];

export function isEnabled({ name }: Integration, settings: Settings): boolean {
    return settings.integrations[name]?.enabled ?? true;
}

export function enabledIntegrations(settings: Settings): Integration[] {
    return INTEGRATIONS.filter((integration) => isEnabled(integration, settings));
}
