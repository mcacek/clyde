/** @jsxImportSource @termuijs/jsx */
import { useKeymap, useState, useTerminalSize } from '@termuijs/jsx';
import type { Kind } from './config';
import { Screen } from './Screen';

/** Title, borders and help line. */
const CHROME_ROWS = 4;
const KEY_WIDTH = 10;
/** Leaves as much for the other column in the smallest terminal. */
const LEFT_WIDTH = 28;

/** A heading, a key with what it does, or an empty line. */
type Line = string | [key: string, label: string] | undefined;

export interface HelpProps {
    kind: Kind;
    /** Whether the log is shown next to the list. */
    split: boolean;
    onClose: () => void;
    onQuit: () => void;
}

/** Every key of the dashboard. */
export function Help({ kind, split, onClose, onQuit }: HelpProps) {
    const isScript = kind === 'scripts';
    const scrolled = split ? 'log' : 'list';
    const left: Line[] = [
        isScript ? 'SELECTED SCRIPT' : 'SELECTED SERVICE',
        ...(isScript
            ? ([
                  ['enter', split ? 'run' : 'run and watch'],
                  ['s', 'run or stop'],
              ] satisfies Line[])
            : ([
                  ['enter, s', 'start or stop'],
                  ['r', 'restart'],
              ] satisfies Line[])),
        ['l', 'full-screen log'],
        ['/', 'search the log'],
        ['e', 'edit'],
        ['d', 'delete'],
        ...(isScript ? [] : ([undefined, 'ALL SERVICES', ['a', 'start all'], ['x', 'stop all']] satisfies Line[])),
    ];
    const right: Line[] = [
        'MOVE AROUND',
        ['↑ ↓', 'select'],
        ['PgUp PgDn', `scroll ${scrolled}`],
        ['Home End', `ends of ${scrolled}`],
        ['tab', isScript ? 'services' : 'scripts'],
        undefined,
        'PROJECT',
        ['n', isScript ? 'new script' : 'new service'],
        ['p', 'rename project'],
        ['o', 'all projects'],
        [',', 'settings'],
    ];

    const count = Math.max(left.length, right.length);
    const height = Math.max(1, (useTerminalSize().rows || 24) - CHROME_ROWS);
    const end = Math.max(0, count - height);
    const [offset, setOffset] = useState(0);
    const top = Math.min(offset, end);
    const scroll = (delta: number) => setOffset((from) => Math.max(0, Math.min(end, Math.min(from, end) + delta)));
    useKeymap([
        { key: 'up', action: () => scroll(-1) },
        { key: 'down', action: () => scroll(1) },
        { key: '?', action: onClose },
        { key: 'escape', action: onClose },
        { key: 'q', action: onQuit },
    ]);

    return (
        <Screen>
            <text bold color="cyan">
                Keys
            </text>
            <box border="round" borderColor="brightBlack" flexGrow={1}>
                {Array.from({ length: Math.min(height, count) }, (_, i) => (
                    <row height={1} gap={1}>
                        {cells(left[top + i], LEFT_WIDTH)}
                        {cells(right[top + i])}
                    </row>
                ))}
            </box>
            <text color="brightBlack">{`${end > 0 ? '↑/↓ scroll  ' : ''}esc back  q quit`}</text>
        </Screen>
    );
}

/** Without a width, it takes what is left of the row. */
function cells(line: Line, width?: number) {
    const flexGrow = width === undefined ? 1 : 0;
    if (typeof line === 'string') {
        return (
            <text width={width} flexGrow={flexGrow} color="brightBlack">
                {line}
            </text>
        );
    }
    const [key, label] = line ?? [' ', ' '];
    return (
        <row width={width} flexGrow={flexGrow} height={1} gap={1}>
            <text width={KEY_WIDTH} color="cyan">
                {key}
            </text>
            <text flexGrow={1}>{label}</text>
        </row>
    );
}
