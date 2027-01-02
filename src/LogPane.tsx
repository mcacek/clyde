/** @jsxImportSource @termuijs/jsx */
import { useEffect, useInterval, useMemo, useState } from '@termuijs/jsx';
import { toLines, wrapLine } from './log-text';
import type { ServiceController } from './supervisor';

const REFRESH_MS = 250;

export interface Log {
    /** The rows that fit, already wrapped. */
    visible: string[];
    /** Scrolled up, so new output is not followed. */
    paused: boolean;
    /** Move by a number of rows. Scrolling up freezes the text until you return to the end. */
    scrollBy: (rows: number) => void;
    toStart: () => void;
    toEnd: () => void;
}

/** Follow the log of one service, or of none. Changing the service starts at the end again. */
export function useLog(services: ServiceController, name: string | undefined, width: number, height: number): Log {
    const read = () => (name === undefined ? '' : services.readLog(name));
    const [shown, setShown] = useState<{ name?: string; raw: string; pausedAt: number | null }>(() => ({
        name,
        raw: read(),
        pausedAt: null,
    }));
    // Right after a change of service the state is still about the previous one.
    const current = useMemo(() => (shown.name === name ? shown : { name, raw: read(), pausedAt: null }), [shown, name]);
    const { raw, pausedAt } = current;

    useEffect(() => {
        if (shown.name !== name) setShown(current);
    }, [name]);
    useInterval(() => {
        if (pausedAt !== null) return;
        const latest = read();
        if (latest !== raw || shown.name !== name) setShown({ name, raw: latest, pausedAt: null });
    }, REFRESH_MS);

    const rows = useMemo(() => toLines(raw).flatMap((line) => wrapLine(line, width)), [raw, width]);
    const end = Math.max(0, rows.length - height);
    const top = Math.min(pausedAt ?? end, end);
    const scrollBy = (delta: number) =>
        setShown((state) => {
            const from = state.name === name ? state : current;
            const next = Math.max(0, Math.min(from.pausedAt ?? end, end) + delta);
            return { ...from, pausedAt: next >= end ? null : next };
        });

    return {
        visible: rows.slice(top, top + height),
        paused: pausedAt !== null,
        scrollBy,
        toStart: () => scrollBy(-rows.length),
        toEnd: () => scrollBy(rows.length),
    };
}

export function FollowLabel({ paused }: { paused: boolean }) {
    return (
        <text width={9} align="right" color={paused ? 'yellow' : 'green'}>
            {paused ? 'paused' : 'following'}
        </text>
    );
}
