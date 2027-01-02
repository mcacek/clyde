/** @jsxImportSource @termuijs/jsx */
import { stringWidth, type Screen } from '@termuijs/core';
import { useEffect, useInterval, useMemo, useState } from '@termuijs/jsx';
import { Widget } from '@termuijs/widgets';
import { findMatches, highlight, rowOfMatch, toStyledLines, wrapLines, type Line, type Match } from './log-text';
import type { ServiceController } from './supervisor';

const REFRESH_MS = 250;
const NO_MATCHES: Match[] = [];

export interface Log {
    /** The rows that fit, already wrapped. */
    visible: Line[];
    /** Scrolled up or at a match, so new output is not followed. */
    paused: boolean;
    /** The first visible row, or null while following. */
    position: number | null;
    matchCount: number;
    /** The match that was jumped to, if any. */
    matchIndex: number | null;
    /** Move by a number of rows. Scrolling up freezes the text until you return to the end. */
    scrollBy: (rows: number) => void;
    toStart: () => void;
    toEnd: () => void;
    /** Mark what matches, and jump to the last match seen from a position. Without a pattern, just return there. */
    find: (pattern: RegExp | undefined, from: number | null) => void;
    /** Jump to another match, going around at the ends. */
    stepMatch: (delta: number) => void;
    /** Remove the marks without moving. */
    clearFind: () => void;
}

interface Shown {
    name?: string;
    raw: string;
    pausedAt: number | null;
    pattern?: RegExp;
    matchIndex: number | null;
}

/** Follow the log of one service, or of none. Changing the service starts at the end again. */
export function useLog(services: ServiceController, name: string | undefined, width: number, height: number): Log {
    const readAnew = (): Shown => ({ name, raw: name === undefined ? '' : services.readLog(name), pausedAt: null, matchIndex: null });
    const [shown, setShown] = useState<Shown>(readAnew);
    // Right after a change of service the state is still about the previous one.
    const current = useMemo(() => (shown.name === name ? shown : readAnew()), [shown, name]);
    const { raw, pausedAt, pattern, matchIndex } = current;

    useEffect(() => {
        if (shown.name !== name) setShown(current);
    }, [name]);
    useInterval(() => {
        if (pausedAt !== null) return;
        const latest = readAnew();
        if (latest.raw !== raw || shown.name !== name) setShown({ ...latest, pattern });
    }, REFRESH_MS);

    const lines = useMemo(() => toStyledLines(raw), [raw]);
    const rows = useMemo(() => wrapLines(lines, width), [lines, width]);
    const matches = useMemo(() => (pattern ? findMatches(lines, pattern) : NO_MATCHES), [lines, pattern]);
    const end = Math.max(0, rows.length - height);
    const top = Math.min(pausedAt ?? end, end);
    const scrollBy = (delta: number) =>
        setShown((state) => {
            const from = state.name === name ? state : current;
            const next = Math.max(0, Math.min(Math.min(from.pausedAt ?? end, end) + delta, end));
            return next >= end ? { ...from, pausedAt: null, matchIndex: null } : { ...from, pausedAt: next };
        });

    /** Where to scroll to see a match, without moving if it is in view from `from`. */
    const showMatch = (match: Match, from: number) => {
        const row = rowOfMatch(rows, match);
        return row >= from && row < from + height ? from : Math.max(0, Math.min(end, row - Math.floor(height / 2)));
    };
    const find = (next: RegExp | undefined, from: number | null) => {
        const start = Math.min(from ?? end, end);
        const found = next ? findMatches(lines, next) : NO_MATCHES;
        if (found.length === 0) return setShown({ ...current, pausedAt: from, pattern: next, matchIndex: null });
        const lastRow = rows[Math.min(rows.length, start + height) - 1]!;
        const lastSeen = found.findLastIndex(
            ({ line, start: column }) =>
                line < lastRow.line ||
                (line === lastRow.line && column < lastRow.start + lastRow.spans.reduce((n, s) => n + s.text.length, 0)),
        );
        const index = Math.max(0, lastSeen);
        setShown({ ...current, pausedAt: showMatch(found[index]!, start), pattern: next, matchIndex: index });
    };
    const stepMatch = (delta: number) => {
        if (matches.length === 0) return;
        setShown((state) => {
            // While following there is no current match, so start with the newest or the oldest.
            const index = state.matchIndex === null ? (delta < 0 ? matches.length - 1 : 0) : state.matchIndex + delta;
            const next = (index + matches.length) % matches.length;
            return { ...current, pausedAt: showMatch(matches[next]!, Math.min(state.pausedAt ?? end, end)), matchIndex: next };
        });
    };

    const currentMatch = matchIndex === null ? undefined : matches[matchIndex];
    return {
        visible: rows.slice(top, top + height).map((row) => (matches.length > 0 ? highlight(row, matches, currentMatch) : row.spans)),
        paused: pausedAt !== null,
        position: pausedAt,
        matchCount: matches.length,
        matchIndex,
        scrollBy,
        toStart: () => scrollBy(-rows.length),
        toEnd: () => scrollBy(rows.length),
        find,
        stepMatch,
        clearFind: () => setShown({ ...current, pattern: undefined, matchIndex: null }),
    };
}

/** Draws styled text, which the `text` element cannot do within a line. */
class StyledLines extends Widget {
    constructor(private readonly lines: readonly Line[]) {
        super({ flexGrow: 1 });
    }

    protected _renderSelf(screen: Screen): void {
        // oxlint-disable-next-line no-underscore-dangle -- what widgets are meant to use
        const { x, y, height } = this._getContentRect();
        this.lines.slice(0, height).forEach((line, i) => {
            let column = x;
            for (const { text, style } of line) {
                screen.writeString(column, y + i, text, style);
                column += stringWidth(text);
            }
        });
    }
}

export function LogLines({ lines }: { lines: readonly Line[] }) {
    return new StyledLines(lines);
}

export function FollowLabel({ paused }: { paused: boolean }) {
    return (
        <text width={9} align="right" color={paused ? 'yellow' : 'green'}>
            {paused ? 'paused' : 'following'}
        </text>
    );
}
