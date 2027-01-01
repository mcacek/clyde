/** @jsxImportSource @termuijs/jsx */
import { describe, expect, it } from 'vitest';
import { render } from '@termuijs/testing';

function StarterApp() {
    return <text>Starter test passed</text>;
}

describe('starter app', () => {
    it('renders the starter text', () => {
        const testInstance = render(<StarterApp />);
        expect(testInstance.renderToString()).toContain('Starter test passed');
        testInstance.unmount();
    });
});
