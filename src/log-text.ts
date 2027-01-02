import { stripVTControlCharacters } from 'node:util';
import { splitGraphemes, stringWidth, type Color, type NamedColor } from '@termuijs/core';

const TAB = '    ';
const SGR = /\x1b\[([\d;:]*)m/; // sets colors and the like

export interface TextStyle {
    fg?: Color;
    bg?: Color;
    bold?: boolean;
    dim?: boolean;
    italic?: boolean;
    underline?: boolean;
    inverse?: boolean;
    strikethrough?: boolean;
}

/** A piece of text in one style. */
export interface Span {
    text: string;
    style: TextStyle;
}

export type Line = Span[];

/** What one row of the screen shows: a line, or the part of it that fits. */
export interface Row {
    line: number;
    /** Where this part starts in the text of the line. */
    start: number;
    spans: Line;
}

export interface Match {
    line: number;
    start: number;
    end: number;
}

/** Turn raw process output into lines that are safe to draw in the UI. Of the control sequences, only styles are kept. */
export function toStyledLines(raw: string): Line[] {
    const lines: Line[] = [[]];
    let style: TextStyle = {};
    let redraw = false;
    // Splitting by a pattern with a group gives text and styles in turn.
    raw.split(new RegExp(SGR, 'g')).forEach((part, i) => {
        if (i % 2 === 1) {
            style = applySgr(style, part);
            return;
        }
        for (const piece of stripVTControlCharacters(part).split(/([\n\r])/)) {
            if (piece === '\n') {
                lines.push([]);
                redraw = false;
            } else if (piece === '\r') {
                redraw = true;
            } else if (piece !== '') {
                // Progress bars redraw a line using \r; show only the latest version.
                if (redraw) lines[lines.length - 1] = [];
                redraw = false;
                const text = piece.replaceAll('\t', TAB).replace(/[\x00-\x1f\x7f-\x9f]/g, '');
                if (text !== '') lines.at(-1)!.push({ text, style });
            }
        }
    });
    if (lines.at(-1)!.length === 0) lines.pop(); // trailing newline
    return lines;
}

/** The same without styles. */
export function toLines(raw: string): string[] {
    return toStyledLines(raw).map(lineText);
}

export function lineText(line: Line): string {
    return line.map(({ text }) => text).join('');
}

/** Break lines into pieces at most `width` columns wide, so nothing is cut off. */
export function wrapLines(lines: readonly Line[], width: number): Row[] {
    return lines.flatMap((spans, line) => wrapLine(spans, width).map((row) => ({ line, ...row })));
}

function wrapLine(line: Line, width: number): Omit<Row, 'line'>[] {
    const text = lineText(line);
    if (stringWidth(text) <= width) return [{ start: 0, spans: line }];
    const starts = [0];
    let used = 0;
    let at = 0;
    for (const char of splitGraphemes(text)) {
        const w = stringWidth(char);
        if (used + w > width && at > starts.at(-1)!) {
            starts.push(at);
            used = 0;
        }
        at += char.length;
        used += w;
    }
    return starts.map((start, i) => ({ start, spans: sliceLine(line, start, starts[i + 1] ?? text.length) }));
}

function sliceLine(line: Line, start: number, end: number): Line {
    const spans: Line = [];
    let at = 0;
    for (const { text, style } of line) {
        const part = text.slice(Math.max(0, start - at), Math.max(0, end - at));
        if (part !== '') spans.push({ text: part, style });
        at += text.length;
    }
    return spans;
}

/** Matches from top to bottom. Without the `g` flag, only the first one of each line. */
export function findMatches(lines: readonly Line[], pattern: RegExp): Match[] {
    return lines.flatMap((spans, line) =>
        (pattern.global ? [...lineText(spans).matchAll(pattern)] : [pattern.exec(lineText(spans))])
            .filter((match) => match !== null)
            .map((match) => ({ line, start: match.index, end: match.index + match[0].length })),
    );
}

/** The row in which a match starts. */
export function rowOfMatch(rows: readonly Row[], { line, start }: Match): number {
    return rows.findLastIndex((row) => row.line === line && row.start <= start);
}

/** The spans of a row with the matches in it marked, also where they continue from the row above. */
export function highlight(row: Row, matches: readonly Match[], current?: Match): Line {
    const length = lineText(row.spans).length;
    const spans: Line = [];
    let at = 0;
    for (const match of matches) {
        if (match.line !== row.line) continue;
        const start = Math.max(at, match.start - row.start);
        const end = Math.min(length, match.end - row.start);
        if (start >= end) continue;
        spans.push(...sliceLine(row.spans, at, start));
        spans.push({
            text: lineText(sliceLine(row.spans, start, end)),
            style: match === current ? { inverse: true, bold: true, fg: { type: 'named', name: 'yellow' } } : { inverse: true },
        });
        at = end;
    }
    return [...spans, ...sliceLine(row.spans, at, length)];
}

/** Ignores case unless the query has an uppercase letter. Undefined for an empty query. */
export function textPattern(query: string): RegExp | undefined {
    if (query === '') return undefined;
    return new RegExp(query.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'), query === query.toLowerCase() ? 'gi' : 'g');
}

/** Words that programs use when something goes wrong, but not in "0 failed". Counts lines, which often have several. */
export const ERROR_PATTERN = /(?<!\b0 )(?:\w*(?:error|exception)\b|\b(?:fatal|panic|failed|traceback)\b)/i;

const COLORS: NamedColor[] = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'];
const BRIGHT_COLORS: NamedColor[] = [
    'brightBlack',
    'brightRed',
    'brightGreen',
    'brightYellow',
    'brightBlue',
    'brightMagenta',
    'brightCyan',
    'brightWhite',
];

function applySgr(from: TextStyle, params: string): TextStyle {
    let style = { ...from };
    const codes = params.split(';');
    for (let i = 0; i < codes.length; i++) {
        // Options of a code follow after colons, or for colors also as further codes.
        const [code = 0, ...options] = codes[i]!.split(':').map(Number);
        if (code === 0) style = {};
        else if (code === 1) style.bold = true;
        else if (code === 2) style.dim = true;
        else if (code === 3) style.italic = true;
        else if (code === 4) style.underline = options[0] !== 0;
        else if (code === 7) style.inverse = true;
        else if (code === 9) style.strikethrough = true;
        else if (code === 22) style.bold = style.dim = false;
        else if (code === 23) style.italic = false;
        else if (code === 24) style.underline = false;
        else if (code === 27) style.inverse = false;
        else if (code === 29) style.strikethrough = false;
        else if (code === 39) style.fg = undefined;
        else if (code === 49) style.bg = undefined;
        else if (code >= 30 && code <= 37) style.fg = paletteColor(code - 30);
        else if (code >= 40 && code <= 47) style.bg = paletteColor(code - 40);
        else if (code >= 90 && code <= 97) style.fg = paletteColor(code - 90 + 8);
        else if (code >= 100 && code <= 107) style.bg = paletteColor(code - 100 + 8);
        else if (code === 38 || code === 48 || code === 58) {
            let color = options;
            if (options.length === 0) {
                color = codes.slice(i + 1, i + (codes[i + 1] === '2' ? 5 : 3)).map(Number);
                i += color.length;
            }
            if (code === 38) style.fg = extendedColor(color) ?? style.fg;
            if (code === 48) style.bg = extendedColor(color) ?? style.bg;
        }
    }
    return style;
}

function extendedColor([mode, ...values]: number[]): Color | undefined {
    if (mode === 5) return paletteColor(values[0] ?? -1);
    const [r, g, b] = values.slice(-3); // a color space may come first
    if (mode !== 2 || ![r, g, b].every(isByte)) return undefined;
    return { type: 'rgb', r: r!, g: g!, b: b! };
}

function paletteColor(code: number): Color | undefined {
    if (!isByte(code)) return undefined;
    const name = [...COLORS, ...BRIGHT_COLORS][code];
    return name ? { type: 'named', name } : { type: 'ansi256', code };
}

function isByte(value: number | undefined): boolean {
    return value !== undefined && Number.isInteger(value) && value >= 0 && value <= 255;
}
