import { expect, it } from 'vitest';
import { createInput, editInput, insertText, visibleParts, type TextInput } from './text-input';

const show = ({ chars, cursor }: TextInput) => `${chars.slice(0, cursor).join('')}|${chars.slice(cursor).join('')}`;

it('inserts and deletes at the cursor', () => {
    let input = editInput(editInput(createInput('abc'), 'left'), 'left');
    input = insertText(input, 'XY');
    expect(show(input)).toBe('aXY|bc');
    expect(show(editInput(input, 'backspace'))).toBe('aX|bc');
    expect(show(editInput(input, 'delete'))).toBe('aXY|c');
    expect(show(editInput(input, 'u', true))).toBe('|bc');
    expect(show(editInput(input, 'home'))).toBe('|aXYbc');
    expect(editInput(input, 'f5')).toBe(input);
});

it('treats a multi-code-point character as one', () => {
    expect(show(editInput(createInput('a👨‍👩‍👧'), 'backspace'))).toBe('a|');
});

it('keeps the cursor visible in long values', () => {
    expect(visibleParts(createInput('abcdefgh'), 5)).toEqual({ before: 'efgh', after: '' });
    expect(visibleParts({ ...createInput('abcdefgh'), cursor: 0 }, 5)).toEqual({ before: '', after: 'abcd' });
});
