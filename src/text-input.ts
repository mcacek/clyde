import { printableChar, splitGraphemes, stringWidth, type KeyEvent } from '@termuijs/core';

/** A single line of text with a cursor. Positions count graphemes, not code units. */
export interface TextInput {
    chars: string[];
    cursor: number;
}

export function createInput(value: string): TextInput {
    const chars = splitGraphemes(value);
    return { chars, cursor: chars.length };
}

export function insertText(input: TextInput, text: string): TextInput {
    const added = splitGraphemes(text);
    return {
        chars: [...input.chars.slice(0, input.cursor), ...added, ...input.chars.slice(input.cursor)],
        cursor: input.cursor + added.length,
    };
}

/** Apply any key: text is inserted, and editing keys do what they say. */
export function typeKey(input: TextInput, key: string, event: KeyEvent): TextInput {
    const char = printableChar(event);
    return char !== null && !isNamedKey(key) ? insertText(input, char) : editInput(input, key, event.ctrl);
}

/** Multi-character names such as "left"; typed graphemes like emoji are never plain ASCII words. */
function isNamedKey(key: string): boolean {
    return key !== 'space' && /^[a-z0-9]{2,}$/.test(key);
}

/** Apply an editing key. Returns the same object when the key does nothing. */
export function editInput(input: TextInput, key: string, ctrl = false): TextInput {
    const { chars, cursor } = input;
    const without = (from: number, to: number) => ({ chars: [...chars.slice(0, from), ...chars.slice(to)], cursor: from });
    switch (ctrl ? `ctrl+${key}` : key) {
        case 'left':
            return cursor > 0 ? { chars, cursor: cursor - 1 } : input;
        case 'right':
            return cursor < chars.length ? { chars, cursor: cursor + 1 } : input;
        case 'home':
        case 'ctrl+a':
            return { chars, cursor: 0 };
        case 'end':
        case 'ctrl+e':
            return { chars, cursor: chars.length };
        case 'backspace':
        case 'ctrl+h':
            return cursor > 0 ? without(cursor - 1, cursor) : input;
        case 'delete':
            return cursor < chars.length ? without(cursor, cursor + 1) : input;
        case 'ctrl+u':
            return without(0, cursor);
        default:
            return input;
    }
}

/** The part of the line that fits in `width` columns, split at the cursor. One column is kept for the cursor. */
export function visibleParts({ chars, cursor }: TextInput, width: number): { before: string; after: string } {
    const shown = chars.map((c) => c.replace(/[\x00-\x1f\x7f-\x9f]/g, '␤')); // a JSON value may hold newlines
    let room = width - 1;
    let start = cursor;
    while (start > 0 && stringWidth(shown[start - 1]!) <= room) room -= stringWidth(shown[--start]!);
    let end = cursor;
    while (end < shown.length && stringWidth(shown[end]!) <= room) room -= stringWidth(shown[end++]!);
    return { before: shown.slice(start, cursor).join(''), after: shown.slice(cursor, end).join('') };
}
