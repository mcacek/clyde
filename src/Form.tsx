/** @jsxImportSource @termuijs/jsx */
import { printableChar } from '@termuijs/core';
import { getCurrentApp, useEffect, useInput, useRef, useState, useTerminalSize } from '@termuijs/jsx';
import { createInput, editInput, insertText, visibleParts, type TextInput } from './text-input';

const LABEL_WIDTH = 10;
/** Title, borders, hint, error and help line. */
const CHROME_ROWS = 6;

export interface FormField {
    id: string;
    label: string;
    hint?: string;
    /** One value per row. Only a `repeat` field may have more than one. */
    values: string[];
    /** Always offer an empty row after the last filled one. */
    repeat?: boolean;
}

export interface FormProps {
    title: string;
    fields: FormField[];
    /** Save the values. A thrown error is shown and the form stays open. */
    onSubmit: (values: Record<string, string[]>) => void;
    onCancel: () => void;
}

interface Row {
    field: FormField;
    label: string;
    input: TextInput;
}

interface FormState {
    rows: Row[];
    active: number;
    error?: string;
}

export function Form({ title, fields, onSubmit, onCancel }: FormProps) {
    // Fast typing delivers several keys before the next render, so handlers must
    // read the latest state from a ref rather than from the render's closure.
    const form = useRef<FormState | null>(null);
    form.current ??= { rows: withSpareRows(fields.flatMap(toRows)), active: 0 };
    const [, redraw] = useState(0);
    const set = (patch: Partial<FormState>) => {
        form.current = { ...form.current!, ...patch };
        redraw((n) => n + 1);
    };
    const editActive = (edit: (input: TextInput) => TextInput) => {
        const { rows, active } = form.current!;
        const changed = rows.map((row, i) => (i === active ? { ...row, input: edit(row.input) } : row));
        set({ rows: withSpareRows(changed), error: undefined });
    };
    const move = (delta: number) => {
        const { rows, active } = form.current!;
        set({ active: (active + delta + rows.length) % rows.length });
    };
    const submit = () => {
        const values: Record<string, string[]> = {};
        for (const { field, input } of form.current!.rows) (values[field.id] ??= []).push(input.chars.join(''));
        try {
            onSubmit(values);
        } catch (err) {
            set({ error: (err as Error).message });
        }
    };

    useInput((key, event) => {
        if (key === 'escape') onCancel();
        else if (key === 'enter') submit();
        else if (key === 'up' || (key === 'tab' && event.shift)) move(-1);
        else if (key === 'down' || key === 'tab') move(1);
        else {
            const char = printableChar(event);
            editActive((input) => (char !== null && !isNamedKey(key) ? insertText(input, char) : editInput(input, key, event.ctrl)));
        }
    });

    useEffect(() => {
        const app = getCurrentApp();
        if (!app) return;
        // Without bracketed paste, a newline in pasted text would act as Enter.
        app.terminal.enableBracketedPaste();
        const unsubscribe = app.events.on('paste', (text) => {
            editActive((input) => insertText(input, text.trim().replace(/\s*[\r\n]+\s*/g, ' ')));
        });
        return () => {
            unsubscribe();
            app.terminal.disableBracketedPaste();
        };
    }, []);

    const size = useTerminalSize();
    const inputWidth = Math.max(4, (size.cols || 80) - 2 - 1 - LABEL_WIDTH - 2);
    const visibleRows = Math.max(1, (size.rows || 24) - CHROME_ROWS);
    const { rows, active, error } = form.current;
    const first = Math.max(0, Math.min(active - visibleRows + 1, rows.length - visibleRows));

    return (
        <box flexGrow={1}>
            <text bold color="cyan">
                {title}
            </text>
            <box border="round" borderColor="brightBlack" flexGrow={1}>
                {rows.slice(first, first + visibleRows).map(({ label, input }, i) => {
                    const isActive = first + i === active;
                    // Inactive rows show the start of the value, the active one follows its cursor.
                    const { before, after } = visibleParts(isActive ? input : { ...input, cursor: 0 }, inputWidth);
                    return (
                        <row height={1}>
                            <text width={1} color="cyan">
                                {isActive ? '›' : ' '}
                            </text>
                            <text width={LABEL_WIDTH} color={isActive ? 'cyan' : 'brightBlack'}>
                                {label}
                            </text>
                            <text flexGrow={1}>{isActive ? `${before}▏${after}` : after}</text>
                        </row>
                    );
                })}
            </box>
            <text color="brightBlack">{rows[active]!.field.hint ?? ' '}</text>
            <text color="red">{error ?? ' '}</text>
            <text color="brightBlack">{'↑/↓ field  enter save  esc cancel'}</text>
        </box>
    );
}

/** Multi-character names such as "left"; typed graphemes like emoji are never plain ASCII words. */
function isNamedKey(key: string): boolean {
    return key !== 'space' && /^[a-z0-9]{2,}$/.test(key);
}

function toRows(field: FormField): Row[] {
    const values = field.values.length > 0 ? field.values : [''];
    return values.map((value, i) => ({ field, label: i === 0 ? field.label : '', input: createInput(value) }));
}

function withSpareRows(rows: Row[]): Row[] {
    return rows.flatMap((row, i) => {
        const isLast = rows[i + 1]?.field !== row.field;
        return row.field.repeat && isLast && row.input.chars.length > 0
            ? [row, { field: row.field, label: '', input: createInput('') }]
            : [row];
    });
}
