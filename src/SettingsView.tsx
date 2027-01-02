/** @jsxImportSource @termuijs/jsx */
import { useKeyboardNavigation, useKeymap, useState } from '@termuijs/jsx';
import { shortenHome } from './config';
import type { Integration } from './plugin';
import { isEnabled } from './plugins';
import type { SettingsStore } from './settings';

export interface SettingsViewProps {
    store: SettingsStore;
    integrations: readonly Integration[];
    onClose: () => void;
    onQuit: () => void;
}

/** Edits the user's settings. Every change is saved right away. */
export function SettingsView({ store, integrations, onClose, onQuit }: SettingsViewProps) {
    const [{ settings, problem }, setCurrent] = useState(() => store.read());
    const [error, setError] = useState<string | undefined>(undefined);

    const toggle = (index: number) => {
        const integration = integrations[index];
        if (!integration) return;
        try {
            // From the file, which may have changed since it was shown.
            store.setIntegrationEnabled(integration.name, !isEnabled(integration, store.read().settings));
            setError(undefined);
        } catch (err) {
            setError((err as Error).message);
        }
        setCurrent(store.read());
    };

    const { selectedIndex } = useKeyboardNavigation({ itemCount: integrations.length, onSelect: toggle });
    useKeymap([
        { key: 'space', action: () => toggle(selectedIndex) },
        { key: 'escape', action: onClose },
        { key: ',', action: onClose },
        { key: 'q', action: onQuit },
    ]);

    return (
        <box flexGrow={1}>
            <text bold color="cyan">Settings</text>
            <box border="round" borderColor="brightBlack" flexGrow={1}>
                <text color="brightBlack">INTEGRATIONS</text>
                {integrations.map((integration, i) => {
                    const selected = i === selectedIndex;
                    const enabled = isEnabled(integration, settings);
                    return (
                        <row height={1}>
                            <text width={2} color="cyan">{selected ? '›' : ' '}</text>
                            <text width={5} color={enabled ? 'green' : 'brightBlack'}>{enabled ? 'on' : 'off'}</text>
                            <text width={10} bold={selected}>{integration.name}</text>
                            <text flexGrow={1} color="brightBlack">{integration.description}</text>
                        </row>
                    );
                })}
            </box>
            <text color="brightBlack">{`Applies from the next start. Saved in ${shortenHome(store.file)}`}</text>
            <text color="red">{error ?? problem ?? ' '}</text>
            <text color="brightBlack">↑/↓ select  enter/space turn on or off  esc back  q quit</text>
        </box>
    );
}
