/** @jsxImportSource @termuijs/jsx */
import { useTerminalSize } from '@termuijs/jsx';

const MIN_COLS = 60;
const MIN_ROWS = 12;

/**
 * The root of every view. Asks for more room when the terminal is too small to lay the view out.
 * The view itself stays mounted meanwhile, so nothing typed into a form is lost.
 */
export function Screen({ children }: { children?: unknown }) {
    const size = useTerminalSize();
    const cols = size.cols || 80;
    const rows = size.rows || 24;
    if (cols < MIN_COLS || rows < MIN_ROWS) {
        return (
            <box flexGrow={1}>
                <text bold color="yellow">
                    Terminal too small
                </text>
                <text>{`${cols}x${rows}, needs ${MIN_COLS}x${MIN_ROWS}`}</text>
            </box>
        );
    }
    return <box flexGrow={1}>{children}</box>;
}

/** Marks the selected row of a list. Its shape keeps the selection visible without color. */
export function Marker({ selected }: { selected: boolean }) {
    return (
        <text width={1} color="cyan">
            {selected ? '▌' : ' '}
        </text>
    );
}
