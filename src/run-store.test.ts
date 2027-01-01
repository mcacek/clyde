import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { RunStore } from './run-store';

it('cuts a long log at a line boundary', () => {
    const dir = mkdtempSync(join(tmpdir(), 'curated-'));
    try {
        const store = new RunStore(dir);
        expect(store.logTail('svc')).toBe('');
        writeFileSync(store.path('svc', 'log'), 'first\nsecond\nthird\n');
        expect(store.logTail('svc')).toBe('first\nsecond\nthird\n');
        expect(store.logTail('svc', 9)).toBe('third\n');
    } finally {
        rmSync(dir, { recursive: true });
    }
});
