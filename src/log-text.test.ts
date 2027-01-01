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
