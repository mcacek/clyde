import { getCurrentApp, useEffect, useRef } from '@termuijs/jsx';

/** Receive pasted text as a single line. */
export function usePaste(onPaste: (text: string) => void): void {
    const latest = useRef(onPaste);
    latest.current = onPaste;
    useEffect(() => {
        const app = getCurrentApp();
        if (!app) return;
        // Without bracketed paste, a newline in pasted text would act as Enter.
        app.terminal.enableBracketedPaste();
        const unsubscribe = app.events.on('paste', (text) => latest.current(text.trim().replace(/\s*[\r\n]+\s*/g, ' ')));
        return () => {
            unsubscribe();
            app.terminal.disableBracketedPaste();
        };
    }, []);
}
