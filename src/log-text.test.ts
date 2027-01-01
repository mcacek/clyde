import { stringWidth } from '@termuijs/core';
import { expect, it } from 'vitest';
import { toLines, wrapLine } from './log-text';

it('cleans terminal output into plain lines', () => {
    expect(toLines('\x1b[32mok\x1b[0m\r\n\n10%\r50%\r\n\tindented\x07\n')).toEqual(['ok', '', '50%', '    indented']);
    expect(toLines('')).toEqual([]);
});

it('wraps by display width without losing text', () => {
    expect(wrapLine('abcdefg', 3)).toEqual(['abc', 'def', 'g']);
    expect(wrapLine('日本語', 4)).toEqual(['日本', '語']);
    expect(wrapLine('', 4)).toEqual(['']);
});

// patches/@termuijs__core fixes this. Without it, the border next to such a log line is drawn in the wrong place.
it('measures symbols the way terminals draw them', () => {
    const width = (symbols: string[]) => symbols.map((symbol) => [symbol, stringWidth(symbol)]);
    const narrow = ['✔', '✓', '✖', '➜', '❯', '⚠', '⚙', 'ℹ'];
    const wide = ['✅', '⚡', '⏳', '🚀', '✔\uFE0F', '⚠\uFE0F', '中'];
    expect(width(narrow)).toEqual(narrow.map((symbol) => [symbol, 1]));
    expect(width(wide)).toEqual(wide.map((symbol) => [symbol, 2]));
});
