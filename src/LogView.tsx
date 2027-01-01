/** @jsxImportSource @termuijs/jsx */
import { useInterval, useKeymap, useMemo, useState, useTerminalSize } from '@termuijs/jsx';
import { toLines, wrapLine } from './log-text';
import type { StatusLabel } from './status';
import type { ServiceController, ServiceState } from './supervisor';

const REFRESH_MS = 250;
/** Title, borders and help line. */
const CHROME_ROWS = 4;

export interface LogViewProps {
    service: ServiceState;
    status: StatusLabel;
    services: ServiceController;
    onClose: () => void;
    onQuit: () => void;
}

/** Follows a service's log. Scrolling up freezes the text until you return to the end. */
export function LogView({ service, status, services, onClose, onQuit }: LogViewProps) {
    const { name } = service.config;
    const [raw, setRaw] = useState(() => services.readLog(name));
    /** First visible row while scrolled up, or null while following. */
    const [pausedAt, setPausedAt] = useState<number | null>(null);
    useInterval(() => {
        if (pausedAt === null) setRaw(services.readLog(name));
    }, REFRESH_MS);

    const size = useTerminalSize();
    const width = Math.max(1, (size.cols || 80) - 2);
    const height = Math.max(1, (size.rows || 24) - CHROME_ROWS);
    const rows = useMemo(() => toLines(raw).flatMap((line) => wrapLine(line, width)), [raw, width]);

    const end = Math.max(0, rows.length - height);
    const top = Math.min(pausedAt ?? end, end);
    const scrollBy = (delta: number) => setPausedAt((current) => {
        const next = Math.max(0, Math.min(current ?? end, end) + delta);
        return next >= end ? null : next;
    });

    useKeymap([
        { key: 'up', action: () => scrollBy(-1) },
        { key: 'down', action: () => scrollBy(1) },
        { key: 'pageup', action: () => scrollBy(-height) },
        { key: 'pagedown', action: () => scrollBy(height) },
        { key: 'home', action: () => scrollBy(-rows.length) },
        { key: 'end', action: () => setPausedAt(null) },
        { key: 'escape', action: onClose },
        { key: 'l', action: onClose },
        { key: 'q', action: onQuit },
    ]);

    const { icon, color, label } = status;
    return (
        <box flexGrow={1}>
            <row height={1}>
                <text width={1} color={color}>{icon}</text>
                <text bold color="cyan" flexGrow={1}>{`${name} logs`}</text>
                <text width={10} color={color}>{label}</text>
                <text width={9} align="right" color={pausedAt === null ? 'green' : 'yellow'}>
                    {pausedAt === null ? 'following' : 'paused'}
                </text>
            </row>
            <box border="round" borderColor="brightBlack" flexGrow={1}>
                {rows.length === 0
                    ? <text color="brightBlack">No output yet</text>
                    : rows.slice(top, top + height).map((row) => <text>{row}</text>)}
            </box>
            <text color="brightBlack">↑/↓ PgUp/PgDn scroll  Home oldest  End follow  esc back  q quit</text>
        </box>
    );
}
