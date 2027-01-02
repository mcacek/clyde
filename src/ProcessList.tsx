/** @jsxImportSource @termuijs/jsx */
import { useEffect, useInterval, useKeymap, useState, useTerminalSize, type KeyBinding } from '@termuijs/jsx';
import { FollowLabel, useLog } from './LogPane';
import { Marker, Screen } from './Screen';
import type { StatusLabel } from './status';
import type { ServiceController, ServiceState } from './supervisor';

/** Header, borders, column titles, details and help. */
const CHROME_ROWS = 7;
const MAX_PROBLEMS = 3;
const STATUS_WIDTH = 10;
/** Below this many columns there is no room for the log next to the list. */
const SPLIT_MIN_COLS = 100;

export interface Column {
    title: string;
    width: number;
    value: (state: ServiceState, now: number) => string | number;
    /** Shown above the log instead of in the list when they are side by side. */
    aboveLog?: boolean;
}

/** Whether the terminal is wide enough to show the selected entry's log next to the list. */
export function useSplitLayout(): boolean {
    return (useTerminalSize().cols || 80) >= SPLIT_MIN_COLS;
}

export interface Tab {
    label: string;
    active: boolean;
    total: number;
    running: number;
    failed: number;
}

export interface ProcessListProps {
    /** Identifies the tab. Changing it moves the selection to `initialIndex`. */
    id: string;
    projectName: string;
    tabs: Tab[];
    nameTitle: string;
    columns: Column[];
    status: (state: ServiceState) => StatusLabel;
    states: readonly ServiceState[];
    /** Where the logs come from. */
    controller: ServiceController;
    emptyText: string;
    outdatedText: string;
    notice?: string;
    /** Settings or includes that could not be loaded. */
    problems: readonly string[];
    /** The most useful keys for the selected entry, most important first. Those that do not fit are left out. */
    hints: (selected?: ServiceState) => string[];
    initialIndex: number;
    /** Keys that act on the selected entry. They do nothing in an empty list. */
    entryKeys: Record<string, (state: ServiceState) => void>;
    keys: KeyBinding[];
    /** Called before any of `keys`, which may lead to another view. */
    onLeave: (current: ServiceState) => void;
    onSwitchTab: (current?: ServiceState) => void;
}

/** A tab of the dashboard: a selectable table of processes with details of the selected one. */
export function ProcessList(props: ProcessListProps) {
    const { states, notice } = props;
    const split = useSplitLayout();
    const [now, setNow] = useState(Date.now());
    useInterval(() => setNow(Date.now()), 1000);

    const [index, setSelectedIndex] = useState(props.initialIndex);
    useEffect(() => setSelectedIndex(props.initialIndex), [props.id]);
    const last = Math.max(0, states.length - 1);
    const selectedIndex = Math.min(index, last); // rows may have been deleted
    const current = states[selectedIndex];
    const move = (delta: number) => setSelectedIndex((i) => (Math.min(i, last) + delta + last + 1) % (last + 1));
    const jump = (delta: number) => setSelectedIndex((i) => Math.max(0, Math.min(last, Math.min(i, last) + delta)));

    const problems =
        props.problems.length > MAX_PROBLEMS
            ? [...props.problems.slice(0, MAX_PROBLEMS - 1), `${props.problems.length - MAX_PROBLEMS + 1} more problems`]
            : props.problems;
    const size = useTerminalSize();
    const cols = size.cols || 80;
    const visibleRows = Math.max(1, (size.rows || 24) - CHROME_ROWS - problems.length);
    const listWidth = split ? Math.min(60, Math.max(42, Math.floor(cols * 0.38))) : cols;
    const logWidth = cols - listWidth - 2;
    const log = useLog(props.controller, split ? current?.config.name : undefined, logWidth, visibleRows);

    useKeymap([
        { key: 'up', action: () => move(-1) },
        { key: 'down', action: () => move(1) },
        { key: 'pageup', action: () => (split ? log.scrollBy(-visibleRows) : jump(-visibleRows)) },
        { key: 'pagedown', action: () => (split ? log.scrollBy(visibleRows) : jump(visibleRows)) },
        { key: 'home', action: () => (split ? log.toStart() : jump(-states.length)) },
        { key: 'end', action: () => (split ? log.toEnd() : jump(states.length)) },
        ...Object.entries(props.entryKeys).map(([key, act]) => ({
            key,
            action: () => {
                if (current) act(current);
            },
        })),
        ...props.keys.map((binding) => ({
            ...binding,
            action: () => {
                if (current) props.onLeave(current);
                binding.action();
            },
        })),
        { key: 'tab', action: () => props.onSwitchTab(current) },
    ]);

    // Keep the selection visible when the list is taller than the terminal.
    const firstRow = Math.max(0, Math.min(selectedIndex - visibleRows + 1, states.length - visibleRows));

    const columns = props.columns.filter((column) => !split || !column.aboveLog);
    const logColumns = props.columns.filter((column) => column.aboveLog);
    const list = (
        <box border="round" borderColor="brightBlack" width={split ? listWidth : undefined} flexGrow={split ? 0 : 1}>
            <row height={1}>
                <text width={1}> </text>
                <text width={1}> </text>
                <text flexGrow={1} color="brightBlack">
                    {props.nameTitle}
                </text>
                <text width={STATUS_WIDTH} color="brightBlack">
                    STATUS
                </text>
                {columns.map(({ title, width }) => (
                    <text width={width} color="brightBlack">
                        {title}
                    </text>
                ))}
            </row>
            {states.slice(firstRow, firstRow + visibleRows).map((state, i) => {
                const selected = firstRow + i === selectedIndex;
                const { icon, color, label } = props.status(state);
                return (
                    <row height={1}>
                        <Marker selected={selected} />
                        <text width={1} color={color}>
                            {icon}
                        </text>
                        <text flexGrow={1} bold={selected} color={selected ? 'cyan' : undefined}>
                            {state.config.name}
                        </text>
                        <text width={STATUS_WIDTH} color={color}>
                            {label}
                        </text>
                        {columns.map(({ width, value }) => (
                            <text width={width}>{value(state, now)}</text>
                        ))}
                    </row>
                );
            })}
            {states.length === 0 ? <text color="brightBlack">{props.emptyText}</text> : null}
        </box>
    );

    return (
        <Screen>
            <row height={1} gap={2}>
                <text bold color="cyan" flexGrow={1}>
                    {props.projectName}
                </text>
                {props.tabs.map(tabTitle)}
            </row>
            {split ? (
                <row flexGrow={1} gap={0}>
                    {list}
                    <box border="round" borderColor="brightBlack" width={cols - listWidth}>
                        <row height={1}>
                            <Marker selected={current !== undefined} />
                            <text bold color="cyan" flexGrow={1}>
                                {current ? `${current.config.name} log` : 'Log'}
                            </text>
                            {current
                                ? logColumns.map(({ title, value }) => {
                                      const text = `${title} ${value(current, now)} `;
                                      return (
                                          <text width={text.length} color="brightBlack">
                                              {text}
                                          </text>
                                      );
                                  })
                                : null}
                            <FollowLabel paused={log.paused} />
                        </row>
                        {log.visible.length === 0 ? (
                            <text color="brightBlack">{current ? 'No output yet' : ' '}</text>
                        ) : (
                            log.visible.map((row) => <text height={1}>{row || ' '}</text>)
                        )}
                    </box>
                </row>
            ) : (
                list
            )}
            {problems.map((problem) => (
                <text height={1} color="yellow">{`! ${problem}`}</text>
            ))}
            <Details state={current} notice={notice} outdatedText={props.outdatedText} showOutput={!split} />
            <text color="brightBlack">{fitHints(props.hints(current), cols)}</text>
        </Screen>
    );
}

/** The counts use the icons of the rows, and show failures on the tab that is not open too. */
function tabTitle({ label, active, total, running, failed }: Tab) {
    const title = active ? `[${label}]` : ` ${label} `;
    const count = `${running > 0 ? '●' : '○'} ${running}/${total}`;
    const failures = `× ${failed}`;
    return [
        <text width={title.length} bold={active} color={active ? 'cyan' : 'brightBlack'}>
            {title}
        </text>,
        <text width={count.length} color={running > 0 ? 'green' : 'brightBlack'}>
            {count}
        </text>,
        failed > 0 ? (
            <text width={failures.length} color="red">
                {failures}
            </text>
        ) : null,
    ];
}

/** Always ends with how to find the other keys. */
export function fitHints(hints: readonly string[], width: number): string {
    const line = (count: number) => [...hints.slice(0, count), '? all keys', 'q quit'].join('  ');
    let count = hints.length;
    while (count > 0 && line(count).length > width) count--;
    return line(count);
}

interface DetailsProps {
    state?: ServiceState;
    notice?: string;
    outdatedText: string;
    /** Include the latest output, for when the log is not on screen. */
    showOutput: boolean;
}

function Details({ state, notice, outdatedText, showOutput }: DetailsProps) {
    const { config, status, ports = [] } = state ?? {};
    const waitsForOtherPort = status === 'starting' && config?.port !== undefined && ports.length > 0 && !ports.includes(config.port);
    const allPorts = ports.length > 1 ? `${ports.map((port) => `:${port}`).join(' ')}  ` : '';
    const message = showOutput ? state && ([state.error, state.lastOutput].filter(Boolean).join(': ') || 'No output yet') : state?.error;
    return (
        <box height={2}>
            <text color="brightBlack">{state ? `${allPorts}$ ${state.config.command}` : ' '}</text>
            {notice ? (
                <text color="red">{notice}</text>
            ) : waitsForOtherPort ? (
                <text color="yellow">{`Waiting for port ${config.port}, but it listens on ${ports.join(', ')}. Press e if that is right.`}</text>
            ) : state?.outdated ? (
                <text color="yellow">{outdatedText}</text>
            ) : (
                <text color={state?.error ? 'red' : undefined}>{message ?? ' '}</text>
            )}
        </box>
    );
}
