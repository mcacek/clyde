/** @jsxImportSource @termuijs/jsx */
import { stringWidth } from '@termuijs/core';
import { useInput, useRef, useState, useTerminalSize } from '@termuijs/jsx';
import { fitHints } from './hints';
import { FollowLabel, LogLines, useLog, type Log } from './LogPane';
import { ERROR_PATTERN, textPattern } from './log-text';
import { Screen } from './Screen';
import type { StatusLabel } from './status';
import type { ServiceController, ServiceState } from './supervisor';
import { createInput, insertText, typeKey, visibleParts, type TextInput } from './text-input';
import { usePaste } from './use-paste';

/** Title, borders and help line. */
const CHROME_ROWS = 4;
/** For the number of matches and the keys next to the search text. */
const SEARCH_HINT_WIDTH = 42;

export interface LogViewProps {
    service: ServiceState;
    status: StatusLabel;
    services: ServiceController;
    /** Start with typing a search. */
    searching?: boolean;
    onClose: () => void;
    onQuit: () => void;
}

/** What is marked in the log. */
interface Search {
    /** Undefined when looking for errors. */
    input?: TextInput;
    typing: boolean;
    /** The position in the log when the search began. */
    from: number | null;
}

/** A service's log on the whole screen. */
export function LogView({ service, status, services, searching = false, onClose, onQuit }: LogViewProps) {
    const { name } = service.config;
    const size = useTerminalSize();
    const cols = size.cols || 80;
    const height = Math.max(1, (size.rows || 24) - CHROME_ROWS);
    const log = useLog(services, name, Math.max(1, cols - 2), height);

    // Fast typing delivers several keys before the next render, so handlers must
    // read the latest state from a ref rather than from the render's closure.
    const search = useRef<Search | undefined>(searching ? { input: createInput(''), typing: true, from: null } : undefined);
    const [, redraw] = useState(0);
    const setSearch = (next: Search | undefined) => {
        search.current = next;
        redraw((n) => n + 1);
    };
    const startTyping = () => setSearch({ input: createInput(''), typing: true, from: log.position });
    const edit = (change: (input: TextInput) => TextInput) => {
        const now = search.current;
        if (!now?.input || !now.typing) return;
        const input = change(now.input);
        setSearch({ ...now, input });
        log.find(textPattern(input.chars.join('')), now.from);
    };
    const findErrors = () => {
        setSearch({ typing: false, from: log.position });
        log.find(ERROR_PATTERN, log.position);
    };
    const stopSearch = () => {
        log.clearFind();
        setSearch(undefined);
    };
    usePaste((text) => edit((input) => insertText(input, text)));

    const keys: Record<string, () => void> = {
        up: () => log.scrollBy(-1),
        down: () => log.scrollBy(1),
        pageup: () => log.scrollBy(-height),
        pagedown: () => log.scrollBy(height),
        home: log.toStart,
        end: log.toEnd,
        '/': startTyping,
        e: findErrors,
        n: () => log.stepMatch(-1),
        N: () => log.stepMatch(1),
        escape: () => (search.current ? stopSearch() : onClose()),
        l: onClose,
        q: onQuit,
    };
    useInput((key, event) => {
        const now = search.current;
        if (now?.typing && now.input) {
            if (key === 'escape') {
                log.find(undefined, now.from);
                setSearch(undefined);
            } else if (key === 'enter') {
                if (now.input.chars.length > 0) setSearch({ ...now, typing: false });
                else stopSearch();
            } else if (key === 'up') log.stepMatch(-1);
            else if (key === 'down') log.stepMatch(1);
            else edit((input) => typeKey(input, key, event));
        } else if (!event.ctrl && !event.alt && Object.hasOwn(keys, key)) {
            keys[key]!();
        }
    });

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
                <FollowLabel paused={log.paused} />
            </row>
            <box border="round" borderColor="brightBlack" flexGrow={1}>
                {log.visible.length === 0 ? <text color="brightBlack">No output yet</text> : <LogLines lines={log.visible} />}
            </box>
            {search.current ? (
                <SearchLine search={search.current} log={log} cols={cols} />
            ) : (
                <text color="brightBlack">
                    {fitHints(['/ search', 'e errors', '↑/↓ PgUp/PgDn scroll', 'End follow', 'Home oldest'], ['esc back', 'q quit'], cols)}
                </text>
            )}
        </Screen>
    );
}

function SearchLine({ search: { input, typing }, log, cols }: { search: Search; log: Log; cols: number }) {
    const query = input?.chars.join('');
    const { before, after } = visibleParts(input ?? createInput(''), Math.max(4, cols - SEARCH_HINT_WIDTH));
    const title = query === undefined ? 'errors' : typing ? `/${before}▏${after}` : `/${before}${after}`;
    const { matchCount, matchIndex } = log;
    const count = matchCount > 0 ? `${matchIndex === null ? '-' : matchIndex + 1}/${matchCount}` : query === '' ? '' : 'none found';
    const hints = typing ? ['↑ older  ↓ newer'] : matchCount > 0 ? ['n older  N newer', 'End follow'] : [];
    const room = cols - stringWidth(title) - stringWidth(count) - 4;
    return (
        <row height={1} gap={2}>
            <text width={stringWidth(title)} color="cyan">
                {title}
            </text>
            <text width={stringWidth(count)} color={matchCount > 0 ? undefined : 'yellow'}>
                {count}
            </text>
            <text flexGrow={1} color="brightBlack">
                {fitHints(hints, typing ? ['enter done', 'esc cancel'] : ['esc clear'], room)}
            </text>
        </row>
    );
}
