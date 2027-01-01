import { stringWidth } from '@termuijs/core';
import { expect, it } from 'vitest';
import { scriptStatus, serviceStatus } from './status';
import type { ServiceState, ServiceStatus } from './supervisor';

it('uses icons that are one column wide', () => {
    const config = { name: 'x', command: 'x', cwd: '/', env: {} };
    const lastRun = { startedAt: 0, finishedAt: 1, exitCode: 0 };
    const all: ServiceStatus[] = ['stopped', 'starting', 'running', 'stopping', 'crashed'];
    const states: ServiceState[] = all.flatMap((status) => [{ config, status }, { config, status, lastRun }]);
    for (const { icon } of [...states.map(serviceStatus), ...states.map(scriptStatus)]) {
        expect([icon, stringWidth(icon)]).toEqual([icon, 1]);
    }
});
