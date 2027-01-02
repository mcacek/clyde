/** @jsxImportSource @termuijs/jsx */
import { useKeyboardNavigation, useKeymap, useState } from '@termuijs/jsx';
import { shortenHome } from './config';
import type { PluginHost } from './plugin-host';
import { integrationsOf, isEnabled } from './plugins';
import type { SettingsStore } from './settings';

export interface SettingsViewProps {
    store: SettingsStore;
    plugins: PluginHost;
    onClose: () => void;
    onQuit: () => void;
}

interface Row {
    section: 'plugins' | 'integrations';
    name: string;
    enabled: boolean;
    description: string;
    problem?: string;
}

/** Edits the user's settings. Every change is saved right away. */
export function SettingsView({ store, plugins, onClose, onQuit }: SettingsViewProps) {
    const [error, setError] = useState<string | undefined>(undefined);
    const [, setChanges] = useState(0);
    const [loading, setLoading] = useState<string | undefined>(undefined);

    // From the file every time, which may have been edited elsewhere.
    const readRows = (): Row[] => {
        const { settings } = store.read();
        return [
            ...plugins.list().map(({ name, enabled, path, problem }): Row => ({
                section: 'plugins',
                name,
                enabled,
                problem,
                description: path === undefined ? 'Built in' : shortenHome(path),
            })),
            // After the plugins, so turning one on or off does not move the selection.
            ...integrationsOf(plugins.active()).map((integration): Row => ({
                section: 'integrations',
                name: integration.name,
                enabled: isEnabled(integration, settings),
                description: integration.description,
            })),
        ];
    };
    const rows = readRows();

    const toggle = (index: number) => {
        const shown = rows[index];
        const row = readRows().find(({ section, name }) => section === shown?.section && name === shown.name);
        if (!row) return;
        try {
            store.setEnabled(row.section, row.name, !row.enabled);
            setError(undefined);
            setChanges((count) => count + 1); // the rows are not state, so this shows them anew
        } catch (err) {
            return setError((err as Error).message);
        }
        if (row.section === 'plugins' && !row.enabled) {
            setLoading(row.name);
            void plugins.load().then(() => setLoading(undefined));
        }
    };

    const { selectedIndex } = useKeyboardNavigation({ itemCount: rows.length, onSelect: toggle });
    useKeymap([
        { key: 'space', action: () => toggle(selectedIndex) },
        { key: 'escape', action: onClose },
        { key: ',', action: onClose },
        { key: 'q', action: onQuit },
    ]);

    const section = (title: string, name: Row['section']) => [
        <text height={1} color="brightBlack">
            {title}
        </text>,
        ...rows
            .map((row, i) => {
                if (row.section !== name) return null;
                const selected = i === selectedIndex;
                const problem = row.name === loading ? undefined : row.problem;
                return (
                    <row height={1}>
                        <text width={2} color="cyan">
                            {selected ? '›' : ' '}
                        </text>
                        <text width={5} color={row.enabled ? 'green' : 'brightBlack'}>
                            {row.enabled ? 'on' : 'off'}
                        </text>
                        <text width={12} bold={selected}>
                            {row.name}
                        </text>
                        <text flexGrow={1} color={problem ? 'yellow' : 'brightBlack'}>
                            {problem ?? row.description}
                        </text>
                    </row>
                );
            })
            .filter((row) => row !== null),
    ];

    return (
        <box flexGrow={1}>
            <text bold color="cyan">
                Settings
            </text>
            <box border="round" borderColor="brightBlack" flexGrow={1}>
                {section('PLUGINS', 'plugins')}
                <text height={1}> </text>
                {section('INTEGRATIONS', 'integrations')}
            </box>
            <text color="brightBlack">{`Applies from the next start. Saved in ${shortenHome(store.file)}`}</text>
            <text color="red">{error ?? store.read().problem ?? ' '}</text>
            <text color="brightBlack">{'↑/↓ select  enter/space turn on or off  esc back  q quit'}</text>
        </box>
    );
}
