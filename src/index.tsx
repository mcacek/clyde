/** @jsxImportSource @termuijs/jsx */
import { render, useState, useKeymap, ErrorBoundary } from '@termuijs/jsx';
import { AutoThemeProvider } from '@termuijs/tss';

function App() {
    const [count, setCount] = useState(0);

    useKeymap([
        { key: 'q', action: () => process.exit(0), description: 'Quit' },
        { key: 'c', ctrl: true, action: () => process.exit(0), description: 'Quit' },
        { key: '+', action: () => setCount(c => c + 1), description: 'Increment' },
        { key: '-', action: () => setCount(c => Math.max(0, c - 1)), description: 'Decrement' },
    ]);

    return (
        <AutoThemeProvider>
            <ErrorBoundary fallback={(err) => <text color="red">{err.message}</text>}>
                <box border="single" padding={1}>
                    <text bold>Welcome to curated-tui!</text>
                    <text>Edit src/index.tsx to get started.</text>
                    <text>Count: {count}  (+/- to change, q to quit)</text>
                </box>
            </ErrorBoundary>
        </AutoThemeProvider>
    );
}

render(<App />, { title: 'curated-tui' });
