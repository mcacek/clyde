import type { ServiceStatus } from './supervisor';

// Named ANSI colors follow the user's terminal theme. Icons differ by shape so
// status does not depend on color alone.
export const STATUS: Record<ServiceStatus, { icon: string; color: string }> = {
    running: { icon: '●', color: 'green' },
    starting: { icon: '◐', color: 'yellow' },
    stopping: { icon: '◑', color: 'yellow' },
    stopped: { icon: '○', color: 'brightBlack' },
    crashed: { icon: '×', color: 'red' },
};
