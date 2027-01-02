import { stripVTControlCharacters } from 'node:util';
import { splitGraphemes, stringWidth } from '@termuijs/core';

const TAB = '    ';

/** Turn raw process output into plain lines that are safe to draw in the UI. */
export function toLines(raw: string): string[] {
    const lines = stripVTControlCharacters(raw)
        .split('\n')
        .map((line) => {
            // Progress bars redraw a line using \r; show only the latest version.
            const latest = line.split('\r').filter(Boolean).at(-1) ?? '';
            return latest.replaceAll('\t', TAB).replace(/[\x00-\x1f\x7f-\x9f]/g, '');
        });
    if (lines.at(-1) === '') lines.pop(); // trailing newline
    return lines;
}

/** Break a line into pieces at most `width` columns wide, so nothing is cut off. */
export function wrapLine(line: string, width: number): string[] {
    if (stringWidth(line) <= width) return [line];
    const rows: string[] = [];
    let row = '';
    let used = 0;
    for (const char of splitGraphemes(line)) {
        const w = stringWidth(char);
        if (used + w > width && row !== '') {
            rows.push(row);
            row = '';
            used = 0;
        }
        row += char;
        used += w;
    }
    rows.push(row);
    return rows;
}
