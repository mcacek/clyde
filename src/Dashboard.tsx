/** @jsxImportSource @termuijs/jsx */
import { useEffect, useInterval, useKeyboardNavigation, useKeymap, useState, useTerminalSize } from '@termuijs/jsx';
import type { ProjectEditor, ServiceDraft } from './config-editor';
import { Confirm } from './Confirm';
import { Form } from './Form';
import { LogView } from './LogView';
import { STATUS } from './status';
import type { ServiceController, ServiceState, ServiceStatus } from './supervisor';

const COLUMNS = { cursor: 1, status: 10, port: 5, pid: 8, uptime: 8 };

/** Rows used by everything except the service list. */
const CHROME_ROWS = 8;

export interface DashboardProps {
    services: ServiceController;
    editor: ProjectEditor;
    onQuit: () => void;
}

type View =
    | { type: 'list' }
    | { type: 'logs'; name: string }
    | { type: 'service'; original: string | null; draft: ServiceDraft }
    | { type: 'delete'; name: string }
    | { type: 'project' };

export function Dashboard({ services, editor, onQuit }: DashboardProps) {
    const [states, setStates] = useState(services.getStates());
    useEffect(() => services.subscribe(() => setStates(services.getStates())), [services]);

    const [view, setView] = useState<View>({ type: 'list' });
    /** The list unmounts while another view is open, so remember where to return. */
    const [selectedName, setSelectedName] = useState<string | undefined>(undefined);
    const [notice, setNotice] = useState<string | undefined>(undefined);
    const showList = () => setView({ type: 'list' });

    const open = (next: View) => {
        setNotice(undefined);
        setView(next);
    };
    const editService = (name: string) => {
        try {
            open({ type: 'service', original: name, draft: editor.loadService(name) });
        } catch (err) {
            setNotice((err as Error).message);
        }
    };

    if (view.type === 'logs') {
        const service = states.find((s) => s.config.name === view.name);
        if (service) return <LogView service={service} services={services} onClose={showList} onQuit={onQuit} />;
    }
    if (view.type === 'service') {
        const { original, draft } = view;
        return (
            <Form
                title={original === null ? 'New service' : `Edit ${original}`}
                fields={[
                    { id: 'name', label: 'Name', values: [draft.name] },
                    { id: 'command', label: 'Command', values: [draft.command], hint: 'Shell command that keeps running in the foreground' },
                    { id: 'cwd', label: 'Directory', values: [draft.cwd], hint: `Optional, relative to ${editor.baseDir}` },
                    { id: 'port', label: 'Port', values: [draft.port], hint: 'Optional. The service counts as running once this port accepts connections' },
                    { id: 'env', label: 'Env', values: draft.env, repeat: true, hint: 'Optional KEY=value, one per row. Clear a row to remove it' },
                ]}
                onSubmit={(values) => {
                    const name = values.name![0]!.trim();
                    editor.saveService(original, {
                        name, command: values.command![0]!, cwd: values.cwd![0]!, port: values.port![0]!, env: values.env!,
                    });
                    setSelectedName(name);
                    showList();
                }}
                onCancel={showList}
            />
        );
    }
    if (view.type === 'project') {
        return (
            <Form
                title="Edit project"
                fields={[{ id: 'name', label: 'Name', values: [editor.projectName] }]}
                onSubmit={(values) => {
                    editor.renameProject(values.name![0]!);
                    showList();
                }}
                onCancel={showList}
            />
        );
    }
    if (view.type === 'delete') {
        const { name } = view;
        const active = states.some((s) => s.config.name === name && s.startedAt !== undefined);
        return (
            <Confirm
                title={`Delete ${name}?`}
                lines={[
                    'This removes it from the config file and deletes its log.',
                    ...(active ? ['It is running and will be stopped first.'] : []),
                ]}
                onConfirm={() => {
                    showList();
                    editor.deleteService(name).catch((err: Error) => setNotice(err.message));
                }}
                onCancel={showList}
            />
        );
    }
    return (
        <ServiceList
            projectName={editor.projectName}
            states={states}
            services={services}
            notice={notice}
            initialIndex={Math.max(0, states.findIndex((s) => s.config.name === selectedName))}
            onSelect={setSelectedName}
            onLogs={(name) => open({ type: 'logs', name })}
            onEdit={editService}
            onAdd={() => open({ type: 'service', original: null, draft: { name: '', command: '', cwd: '', port: '', env: [] } })}
            onDelete={(name) => open({ type: 'delete', name })}
            onEditProject={() => open({ type: 'project' })}
            onQuit={onQuit}
        />
    );
}

interface ServiceListProps {
    projectName: string;
    states: readonly ServiceState[];
    services: ServiceController;
    notice?: string;
    initialIndex: number;
    onSelect: (name: string) => void;
    onLogs: (name: string) => void;
    onEdit: (name: string) => void;
    onAdd: () => void;
    onDelete: (name: string) => void;
    onEditProject: () => void;
    onQuit: () => void;
}

function ServiceList(props: ServiceListProps) {
    const { projectName, states, services, notice, initialIndex } = props;
    const [now, setNow] = useState(Date.now());
    useInterval(() => setNow(Date.now()), 1000);

    const toggle = (index: number) => {
        const state = states[index];
        if (!state) return;
        const { config, status } = state;
        void (status === 'running' || status === 'starting' ? services.stop(config.name) : services.start(config.name));
    };

    const { selectedIndex, setSelectedIndex } = useKeyboardNavigation({ itemCount: states.length, onSelect: toggle });
    useEffect(() => setSelectedIndex(initialIndex), []);
    // Deleting the last row leaves the index past the end until the next render.
    const current = states[Math.min(selectedIndex, states.length - 1)];
    const withCurrent = (action: (name: string) => void) => () => {
        if (!current) return;
        props.onSelect(current.config.name);
        action(current.config.name);
    };
    useKeymap([
        { key: 's', action: () => toggle(selectedIndex) },
        { key: 'r', action: withCurrent((name) => void services.restart(name)) },
        { key: 'l', action: withCurrent(props.onLogs) },
        { key: 'a', action: () => states.forEach((s) => void services.start(s.config.name)) },
        { key: 'x', action: () => states.forEach((s) => void services.stop(s.config.name)) },
        { key: 'e', action: withCurrent(props.onEdit) },
        { key: 'n', action: props.onAdd },
        { key: 'd', action: withCurrent(props.onDelete) },
        { key: 'p', action: props.onEditProject },
        { key: 'q', action: props.onQuit },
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
                {states.length === 0 ? <text color="brightBlack">No services yet. Press n to add one.</text> : null}
            </box>
            <Details state={current} notice={notice} />
            <text color="brightBlack">↑/↓ select  s start/stop  r restart  l logs  a start all  x stop all</text>
            <text color="brightBlack">e edit  n new  d delete  p project name  q quit</text>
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

function Details({ state, notice }: { state?: ServiceState; notice?: string }) {
    const message = state && ([state.error, state.lastOutput].filter(Boolean).join(': ') || 'No output yet');
    return (
        <box height={2}>
            <text color="brightBlack">{state ? `$ ${state.config.command}` : ' '}</text>
            {notice
                ? <text color="red">{notice}</text>
                : state?.outdated
                    ? <text color="yellow">Settings changed since it started. Press r to restart and apply them.</text>
                    : <text color={state?.error ? 'red' : undefined}>{message ?? ' '}</text>}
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
