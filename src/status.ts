import type { ServiceState, ServiceStatus } from './supervisor';

export interface StatusLabel {
    icon: string;
    color: string;
    label: string;
}

// Named ANSI colors follow the user's terminal theme. Icons differ by shape so
// status does not depend on color alone. Each must be one column wide to termui's
// stringWidth (✓ and ✖ are not), or the rest of the row is drawn in the wrong place.
// Stick to characters that common monospace fonts have: when Ghostty finds no font for
// one, as happened with ◐, it leaves out the whole row.
const SERVICE: Record<ServiceStatus, StatusLabel> = {
    running: { icon: '●', color: 'green', label: 'running' },
    starting: { icon: '…', color: 'yellow', label: 'starting' },
    stopping: { icon: '…', color: 'yellow', label: 'stopping' },
    stopped: { icon: '○', color: 'brightBlack', label: 'stopped' },
    crashed: { icon: '×', color: 'red', label: 'crashed' },
};

export function serviceStatus({ status }: ServiceState): StatusLabel {
    return SERVICE[status];
}

/** Scripts are meant to finish, so their outcomes read differently from a service's. */
export function scriptStatus({ status, lastRun }: ServiceState): StatusLabel {
    if (status === 'crashed') return { ...SERVICE.crashed, label: 'failed' };
    if (status === 'stopped') {
        return lastRun ? { icon: '√', color: 'green', label: 'done' } : { ...SERVICE.stopped, label: 'ready' };
    }
    return SERVICE[status];
}
