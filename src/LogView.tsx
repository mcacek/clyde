/** @jsxImportSource @termuijs/jsx */
import { useKeymap, useTerminalSize } from '@termuijs/jsx';
import { FollowLabel, useLog } from './LogPane';
import { Screen } from './Screen';
import type { StatusLabel } from './status';
import type { ServiceController, ServiceState } from './supervisor';

/** Title, borders and help line. */
const CHROME_ROWS = 4;

export interface LogViewProps {
    service: ServiceState;
    status: StatusLabel;
    services: ServiceController;
    onClose: () => void;
    onQuit: () => void;
}

/** A service's log on the whole screen. */
export function LogView({ service, status, services, onClose, onQuit }: LogViewProps) {
    const { name } = service.config;
    const size = useTerminalSize();
    const width = Math.max(1, (size.cols || 80) - 2);
    const height = Math.max(1, (size.rows || 24) - CHROME_ROWS);
    const { visible, paused, scrollBy, toStart, toEnd } = useLog(services, name, width, height);

    useKeymap([
        { key: 'up', action: () => scrollBy(-1) },
        { key: 'down', action: () => scrollBy(1) },
        { key: 'pageup', action: () => scrollBy(-height) },
        { key: 'pagedown', action: () => scrollBy(height) },
        { key: 'home', action: toStart },
        { key: 'end', action: toEnd },
        { key: 'escape', action: onClose },
        { key: 'l', action: onClose },
        { key: 'q', action: onQuit },
    ]);

    const { icon, color, label } = status;
    return (
        <Screen>
            <row height={1}>
                <text width={1} color={color}>
                    {icon}
                </text>
                <text bold color="cyan" flexGrow={1}>{`${name} logs`}</text>
                <text width={10} color={color}>
                    {label}
                </text>
                <FollowLabel paused={paused} />
            </row>
            <box border="round" borderColor="brightBlack" flexGrow={1}>
                {visible.length === 0 ? <text color="brightBlack">No output yet</text> : visible.map((row) => <text>{row}</text>)}
            </box>
            <text color="brightBlack">{'↑/↓ PgUp/PgDn scroll  Home oldest  End follow  esc back  q quit'}</text>
        </Screen>
    );
}
