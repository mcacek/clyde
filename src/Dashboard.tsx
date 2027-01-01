/** @jsxImportSource @termuijs/jsx */
import { useEffect, useInterval, useKeyboardNavigation, useKeymap, useState, useTerminalSize } from '@termuijs/jsx';
import { LogView } from './LogView';
import { STATUS } from './status';
import type { ServiceController, ServiceState, ServiceStatus } from './supervisor';

const COLUMNS = { cursor: 1, status: 10, port: 5, pid: 8, uptime: 8 };

/** Rows used by everything except the service list. */
const CHROME_ROWS = 7;

export interface DashboardProps {
    projectName: string;
    services: ServiceController;
    onQuit: () => void;
}

export function Dashboard({ projectName, services, onQuit }: DashboardProps) {
    const [states, setStates] = useState(services.getStates());
    useEffect(() => services.subscribe(() => setStates(services.getStates())), [services]);

    const [logsFor, setLogsFor] = useState<string | null>(null);
    const [selected, setSelected] = useState(0);

    const logService = states.find((s) => s.config.name === logsFor);
    if (logService) {
        return <LogView service={logService} services={services} onClose={() => setLogsFor(null)} onQuit={onQuit} />;
    }
    return (
        <ServiceList
            projectName={projectName}
            states={states}
            services={services}
            initialIndex={selected}
            onOpenLogs={(index) => {
                setSelected(index); // the list unmounts, so remember where to return
                setLogsFor(states[index]!.config.name);
            }}
            onQuit={onQuit}
        />
    );
}

interface ServiceListProps extends DashboardProps {
    states: readonly ServiceState[];
    initialIndex: number;
    onOpenLogs: (index: number) => void;
}

function ServiceList({ projectName, states, services, initialIndex, onOpenLogs, onQuit }: ServiceListProps) {
    const [now, setNow] = useState(Date.now());
    useInterval(() => setNow(Date.now()), 1000);

    const toggle = (index: number) => {
        const { config, status } = states[index]!;
        void (status === 'running' || status === 'starting' ? services.stop(config.name) : services.start(config.name));
    };

    const { selectedIndex, setSelectedIndex } = useKeyboardNavigation({ itemCount: states.length, onSelect: toggle });
    useEffect(() => setSelectedIndex(initialIndex), []);
    useKeymap([
        { key: 's', action: () => toggle(selectedIndex) },
        { key: 'l', action: () => onOpenLogs(selectedIndex) },
        { key: 'a', action: () => states.forEach((s) => void services.start(s.config.name)) },
        { key: 'x', action: () => states.forEach((s) => void services.stop(s.config.name)) },
        { key: 'q', action: onQuit },
    ]);

    // Keep the selection visible when the list is taller than the terminal.
    const visibleRows = Math.max(1, (useTerminalSize().rows || 24) - CHROME_ROWS);
    const firstRow = Math.max(0, Math.min(selectedIndex - visibleRows + 1, states.length - visibleRows));

    return (
        <box flexGrow={1}>
            <row height={1}>
                <text bold color="cyan" flexGrow={1}>{projectName}</text>
                <text width={36} align="right">{summarize(states)}</text>
            </row>
            <box border="round" borderColor="brightBlack" flexGrow={1}>
                <row height={1}>
                    <text width={COLUMNS.cursor}> </text>
                    <text width={1}> </text>
                    <text flexGrow={1} color="brightBlack">SERVICE</text>
                    <text width={COLUMNS.status} color="brightBlack">STATUS</text>
                    <text width={COLUMNS.port} color="brightBlack">PORT</text>
                    <text width={COLUMNS.pid} color="brightBlack">PID</text>
                    <text width={COLUMNS.uptime} color="brightBlack">UPTIME</text>
                </row>
                {states.slice(firstRow, firstRow + visibleRows).map((state, i) => (
                    <ServiceRow
                        key={state.config.name}
                        state={state}
                        selected={firstRow + i === selectedIndex}
                        now={now}
                    />
                ))}
            </box>
            <Details state={states[selectedIndex]!} />
            <text color="brightBlack">↑/↓ select  s start/stop  l logs  a start all  x stop all  q quit</text>
        </box>
    );
}

interface ServiceRowProps {
    key?: string; // termui's JSX types do not add this to components
    state: ServiceState;
    selected: boolean;
    now: number;
}

function ServiceRow({ state, selected, now }: ServiceRowProps) {
    const { icon, color } = STATUS[state.status];
    const alive = state.startedAt !== undefined;
    return (
        <row height={1}>
            <text width={COLUMNS.cursor} color="cyan">{selected ? '›' : ' '}</text>
            <text width={1} color={color}>{icon}</text>
            <text flexGrow={1} bold={selected}>{state.config.name}</text>
            <text width={COLUMNS.status} color={color}>{state.status}</text>
            <text width={COLUMNS.port}>{state.config.port ?? '-'}</text>
            <text width={COLUMNS.pid}>{alive ? state.pid : '-'}</text>
            <text width={COLUMNS.uptime}>{alive ? formatDuration(now - state.startedAt!) : '-'}</text>
        </row>
    );
}

function Details({ state }: { state: ServiceState }) {
    return (
        <box height={2}>
            <text color="brightBlack">{`$ ${state.config.command}`}</text>
            <text color={state.error ? 'red' : undefined}>
                {[state.error, state.lastOutput].filter(Boolean).join(': ') || 'No output yet'}
            </text>
        </box>
    );
}

function summarize(states: readonly ServiceState[]): string {
    const count = (status: ServiceStatus) => states.filter((s) => s.status === status).length;
    const crashed = count('crashed');
    return `${count('running')}/${states.length} running${crashed ? `, ${crashed} crashed` : ''}`;
}

export function formatDuration(ms: number): string {
    const seconds = Math.max(0, Math.floor(ms / 1000));
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);
    if (days) return `${days}d ${hours % 24}h`;
    if (hours) return `${hours}h ${minutes % 60}m`;
    if (minutes) return `${minutes}m ${seconds % 60}s`;
    return `${seconds}s`;
}
