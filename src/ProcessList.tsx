/** @jsxImportSource @termuijs/jsx */
import {
    useEffect, useInterval, useKeyboardNavigation, useKeymap, useState, useTerminalSize, type KeyBinding,
} from '@termuijs/jsx';
import type { StatusLabel } from './status';
import type { ServiceState } from './supervisor';

/** Header, borders, column titles, details and help. */
const CHROME_ROWS = 8;
const MAX_PROBLEMS = 3;
const STATUS_WIDTH = 10;

export interface Column {
    title: string;
    width: number;
    value: (state: ServiceState, now: number) => string | number;
}

export interface ProcessListProps {
    /** Identifies the tab. Changing it moves the selection to `initialIndex`. */
    id: string;
    projectName: string;
    tabs: { label: string; active: boolean }[];
    summary: string;
    nameTitle: string;
    columns: Column[];
    status: (state: ServiceState) => StatusLabel;
    states: readonly ServiceState[];
    emptyText: string;
    outdatedText: string;
    notice?: string;
    /** Settings or includes that could not be loaded. */
    problems: readonly string[];
    help: [string, string];
    initialIndex: number;
    /** Keys that act on the selected entry. They do nothing in an empty list. */
    entryKeys: Record<string, (state: ServiceState) => void>;
    keys: KeyBinding[];
    onSwitchTab: (current?: ServiceState) => void;
}

/** A tab of the dashboard: a selectable table of processes with details of the selected one. */
export function ProcessList(props: ProcessListProps) {
    const { columns, states, notice } = props;
    const [now, setNow] = useState(Date.now());
    useInterval(() => setNow(Date.now()), 1000);

    const { selectedIndex, setSelectedIndex } = useKeyboardNavigation({ itemCount: states.length });
    useEffect(() => setSelectedIndex(props.initialIndex), [props.id]);
    // Deleting the last row leaves the index past the end until the next render.
    const current = states[Math.min(selectedIndex, states.length - 1)];
    useKeymap([
        ...Object.entries(props.entryKeys).map(([key, act]) => ({ key, action: () => { if (current) act(current); } })),
        ...props.keys,
        { key: 'tab', action: () => props.onSwitchTab(current) },
    ]);

    const problems = props.problems.length > MAX_PROBLEMS
        ? [...props.problems.slice(0, MAX_PROBLEMS - 1), `${props.problems.length - MAX_PROBLEMS + 1} more problems`]
        : props.problems;

    // Keep the selection visible when the list is taller than the terminal.
    const visibleRows = Math.max(1, (useTerminalSize().rows || 24) - CHROME_ROWS - problems.length);
    const firstRow = Math.max(0, Math.min(selectedIndex - visibleRows + 1, states.length - visibleRows));

    return (
        <box flexGrow={1}>
            <row height={1} gap={2}>
                <text bold color="cyan" flexGrow={1}>{props.projectName}</text>
                {props.tabs.map(({ label, active }) => (
                    <text width={label.length + 2} bold={active} color={active ? 'cyan' : 'brightBlack'}>
                        {active ? `[${label}]` : ` ${label} `}
                    </text>
                ))}
                <text width={24} align="right">{props.summary}</text>
            </row>
            <box border="round" borderColor="brightBlack" flexGrow={1}>
                <row height={1}>
                    <text width={1}> </text>
                    <text width={1}> </text>
                    <text flexGrow={1} color="brightBlack">{props.nameTitle}</text>
                    <text width={STATUS_WIDTH} color="brightBlack">STATUS</text>
                    {columns.map(({ title, width }) => <text width={width} color="brightBlack">{title}</text>)}
                </row>
                {states.slice(firstRow, firstRow + visibleRows).map((state, i) => {
                    const selected = firstRow + i === selectedIndex;
                    const { icon, color, label } = props.status(state);
                    return (
                        <row height={1}>
                            <text width={1} color="cyan">{selected ? '›' : ' '}</text>
                            <text width={1} color={color}>{icon}</text>
                            <text flexGrow={1} bold={selected}>{state.config.name}</text>
                            <text width={STATUS_WIDTH} color={color}>{label}</text>
                            {columns.map(({ width, value }) => <text width={width}>{value(state, now)}</text>)}
                        </row>
                    );
                })}
                {states.length === 0 ? <text color="brightBlack">{props.emptyText}</text> : null}
            </box>
            {problems.map((problem) => <text height={1} color="yellow">{`! ${problem}`}</text>)}
            <Details state={current} notice={notice} outdatedText={props.outdatedText} />
            <text color="brightBlack">{props.help[0]}</text>
            <text color="brightBlack">{props.help[1]}</text>
        </box>
    );
}

function Details({ state, notice, outdatedText }: { state?: ServiceState; notice?: string; outdatedText: string }) {
    const { config, status, ports = [] } = state ?? {};
    const waitsForOtherPort = status === 'starting' && config?.port !== undefined && ports.length > 0 && !ports.includes(config.port);
    const allPorts = ports.length > 1 ? `${ports.map((port) => `:${port}`).join(' ')}  ` : '';
    const message = state && ([state.error, state.lastOutput].filter(Boolean).join(': ') || 'No output yet');
    return (
        <box height={2}>
            <text color="brightBlack">{state ? `${allPorts}$ ${state.config.command}` : ' '}</text>
            {notice
                ? <text color="red">{notice}</text>
                : waitsForOtherPort
                    ? <text color="yellow">{`Waiting for port ${config.port}, but it listens on ${ports.join(', ')}. Press e if that is right.`}</text>
                    : state?.outdated
                        ? <text color="yellow">{outdatedText}</text>
                        : <text color={state?.error ? 'red' : undefined}>{message ?? ' '}</text>}
        </box>
    );
}
