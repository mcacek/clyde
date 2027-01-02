/** @jsxImportSource @termuijs/jsx */
import { useKeymap } from '@termuijs/jsx';

export interface ConfirmProps {
    title: string;
    lines: string[];
    onConfirm: () => void;
    onCancel: () => void;
}

export function Confirm({ title, lines, onConfirm, onCancel }: ConfirmProps) {
    useKeymap([
        { key: 'y', action: onConfirm },
        { key: 'n', action: onCancel },
        { key: 'escape', action: onCancel },
    ]);
    return (
        <box flexGrow={1}>
            <text bold color="cyan">
                {title}
            </text>
            <box border="round" borderColor="yellow" flexGrow={1}>
                {lines.map((line) => (
                    <text>{line}</text>
                ))}
            </box>
            <text color="brightBlack">{'y delete  n/esc cancel'}</text>
        </box>
    );
}
