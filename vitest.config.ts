import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        environment: 'node',
        // The UI draws plain borders in a dumb terminal, as on CI.
        env: { TERM: 'xterm-256color' },
        include: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'plugins/**/*.test.ts'],
    },
});
