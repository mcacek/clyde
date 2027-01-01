import type { Settings } from '../settings';
import { fnm } from './fnm';
import type { Integration } from './integration';

/**
 * Applied in this order, so a later integration can override an earlier one.
 * Add new ones to clyde-settings.schema.json too.
 */
export const INTEGRATIONS: readonly Integration[] = [fnm];

export function isEnabled({ name }: Integration, settings: Settings): boolean {
    return settings.integrations[name]?.enabled ?? true;
}

export function enabledIntegrations(settings: Settings): Integration[] {
    return INTEGRATIONS.filter((integration) => isEnabled(integration, settings));
}
