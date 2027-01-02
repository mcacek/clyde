/** @jsxImportSource @termuijs/jsx */
import { useKeymap } from '@termuijs/jsx';
import { Screen } from './Screen';

export interface ConfirmProps {
    title: string;
    lines: string[];
    /** What `y` does, such as "delete". */
    action: string;
    onConfirm: () => void;
    onCancel: () => void;
}

export function Confirm({ title, lines, action, onConfirm, onCancel }: ConfirmProps) {
    useKeymap([
        { key: 'y', action: onConfirm },
        { key: 'n', action: onCancel },
        { key: 'escape', action: onCancel },
    ]);
    return (
        <Screen>
            <text bold color="cyan">
                {title}
            </text>
            <box border="round" borderColor="yellow" flexGrow={1}>
                {lines.map((line) => (
                    <text>{line}</text>
                ))}
            </box>
            <text color="brightBlack">{`y ${action}  n/esc cancel`}</text>
        </Screen>
    );
}
