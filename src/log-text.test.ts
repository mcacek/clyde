import { stringWidth } from '@termuijs/core';
import { describe, expect, it } from 'vitest';
import { ERROR_PATTERN, findMatches, highlight, lineText, rowOfMatch, textPattern, toLines, toStyledLines, wrapLines } from './log-text';

it('cleans terminal output into plain lines', () => {
    expect(toLines('\x1b[32mok\x1b[0m\r\n\n10%\r50%\r\n\tindented\x07\n')).toEqual(['ok', '', '50%', '    indented']);
    expect(toLines('')).toEqual([]);
});

it('wraps by display width without losing text', () => {
    const wrap = (text: string, width: number) => wrapLines(toStyledLines(`${text}\n`), width).map(({ spans }) => lineText(spans));
    expect(wrap('abcdefg', 3)).toEqual(['abc', 'def', 'g']);
    expect(wrap('日本語', 4)).toEqual(['日本', '語']);
    expect(wrap('日', 1)).toEqual(['日']);
    expect(wrap('', 4)).toEqual(['']);
});

describe('styles', () => {
    const named = (name: string) => ({ type: 'named', name });
    const styles = (raw: string) => toStyledLines(raw).map((line) => line.map(({ text, style }) => [text, style]));

    it('are kept until they are reset, also on the next line', () => {
        expect(styles('a\x1b[1;31mb\nc\x1b[22md\x1b[me')).toEqual([
            [
                ['a', {}],
                ['b', { bold: true, fg: named('red') }],
            ],
            [
                ['c', { bold: true, fg: named('red') }],
                ['d', { bold: false, dim: false, fg: named('red') }],
                ['e', {}],
            ],
        ]);
    });

    it.each([
        ['92', { fg: named('brightGreen') }],
        ['44', { bg: named('blue') }],
        ['38;5;9;1', { fg: named('brightRed'), bold: true }],
        ['38;5;200', { fg: { type: 'ansi256', code: 200 } }],
        ['48;2;1;2;3;4', { bg: { type: 'rgb', r: 1, g: 2, b: 3 }, underline: true }],
        ['38:2::1:2:3', { fg: { type: 'rgb', r: 1, g: 2, b: 3 } }],
        ['58;5;1;3', { italic: true }], // the color of underlines is left out
        ['38;5', {}],
        ['38;5;999', {}],
        ['999', {}],
    ])('understands %s', (codes, style) => {
        expect(styles(`\x1b[${codes}mx`)).toEqual([[['x', style]]]);
    });

    it('survive a redrawn line, and other control sequences are removed', () => {
        expect(styles('\x1b[32m10%\r\x1b[2K20%\r\x1b[K\n')).toEqual([[['20%', { fg: named('green') }]]]);
        expect(styles('\x1b]8;;http://x\x07link\x1b]8;;\x07\x1b[3A')).toEqual([[['link', {}]]]);
    });
});

describe('search', () => {
    const find = (raw: string, pattern: RegExp) => findMatches(toStyledLines(raw), pattern);

    it('matches plain text, with case only if the query has any', () => {
        expect(find('a.b A.B\naxb\n', textPattern('a.b')!)).toEqual([
            { line: 0, start: 0, end: 3 },
            { line: 0, start: 4, end: 7 },
        ]);
        expect(find('a.b A.B\n', textPattern('A.')!)).toEqual([{ line: 0, start: 4, end: 6 }]);
        expect(textPattern('')).toBeUndefined();
    });

    it('ignores where styles and rows begin', () => {
        const lines = toStyledLines('ab\x1b[31mcdef\x1b[0mgh\n');
        const matches = findMatches(lines, textPattern('bcde')!);
        expect(matches).toEqual([{ line: 0, start: 1, end: 5 }]);
        const rows = wrapLines(lines, 3);
        expect(rowOfMatch(rows, matches[0]!)).toBe(0);
        const shown = rows.map((row) => highlight(row, matches).map(({ text, style }) => (style.inverse ? `[${text}]` : text)));
        expect(shown).toEqual([['a', '[bc]'], ['[de]', 'f'], ['gh']]);
    });

    it.each([
        ['TypeError: x', 1],
        ['[ERROR] x', 1],
        ['java.lang.NullPointerException', 1],
        ['2 tests failed', 1],
        ['ERROR TypeError: x', 1],
        ['0 failed, 3 passed', 0],
        ['found 0 errors', 0],
        ['GET /items 200', 0],
    ])('counts the errors in %j', (line, count) => {
        expect(find(line, ERROR_PATTERN)).toHaveLength(count);
    });
});

// patches/@termuijs__core fixes this. Without it, the border next to such a log line is drawn in the wrong place.
it('measures symbols the way terminals draw them', () => {
    const width = (symbols: string[]) => symbols.map((symbol) => [symbol, stringWidth(symbol)]);
    const narrow = ['✔', '✓', '✖', '➜', '❯', '⚠', '⚙', 'ℹ'];
    const wide = ['✅', '⚡', '⏳', '🚀', '✔\uFE0F', '⚠\uFE0F', '中'];
    expect(width(narrow)).toEqual(narrow.map((symbol) => [symbol, 1]));
    expect(width(wide)).toEqual(wide.map((symbol) => [symbol, 2]));
});
