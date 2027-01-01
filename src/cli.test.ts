import { expect, it } from 'vitest';
import { version } from '../package.json';
import { parseCommand } from './cli';

it('parses arguments', () => {
    expect(parseCommand([])).toEqual({ type: 'open', path: undefined });
    expect(parseCommand(['shop'])).toEqual({ type: 'open', path: 'shop' });
    expect(parseCommand(['-v'])).toEqual({ type: 'print', text: version });
    expect(parseCommand(['--help'])).toMatchObject({ type: 'print', text: expect.stringContaining('Usage: curated') });
    expect(() => parseCommand(['a', 'b'])).toThrow('Expected one path');
    expect(() => parseCommand(['--nope'])).toThrow('--nope');
});
