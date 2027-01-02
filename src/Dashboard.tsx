/** @jsxImportSource @termuijs/jsx */
import { useEffect, useState } from '@termuijs/jsx';
import { shortenHome, type Kind } from './config';
import type { EntryDraft, EntryLocation, ProjectEditor } from './config-editor';
import { Confirm } from './Confirm';
import { Form, type FormField } from './Form';
import { LogView } from './LogView';
import { ProcessList, useSplitLayout, type Column } from './ProcessList';
import { scriptStatus, serviceStatus } from './status';
import type { ServiceController, ServiceState } from './supervisor';

const SERVICE_COLUMNS: Column[] = [
    { title: 'PORT', width: 6, value: formatPort },
    { title: 'PID', width: 8, aboveLog: true, value: (s) => (s.startedAt === undefined ? '-' : (s.pid ?? '-')) },
    { title: 'UPTIME', width: 8, aboveLog: true, value: (s, now) => (s.startedAt === undefined ? '-' : formatDuration(now - s.startedAt)) },
];
const SCRIPT_COLUMNS: Column[] = [
    {
        title: 'TOOK',
        width: 8,
        aboveLog: true,
        value: ({ startedAt, lastRun }, now) => {
            if (startedAt !== undefined) return formatDuration(now - startedAt);
            return lastRun ? formatDuration(lastRun.finishedAt - lastRun.startedAt) : '-';
        },
    },
    {
        title: 'FINISHED',
        width: 12,
        aboveLog: true,
        value: ({ lastRun }, now) => (lastRun ? `${formatDuration(now - lastRun.finishedAt)} ago` : '-'),
    },
];

export interface DashboardProps {
    services: ServiceController;
    scripts: ServiceController;
    editor: ProjectEditor;
    /** Why the user's settings could not be read. */
    /** Shown with those of the config. */
    problems: readonly string[];
    onOpenProjects: () => void;
    onOpenSettings: () => void;
    onQuit: () => void;
}

type View =
    | { type: 'list' }
    | { type: 'logs'; name: string }
    | { type: 'edit'; original: string | null; draft: EntryDraft; location: EntryLocation }
    | { type: 'delete'; name: string; location?: EntryLocation }
    | { type: 'project' };

export function Dashboard({ services, scripts, editor, problems, onOpenProjects, onOpenSettings, onQuit }: DashboardProps) {
    const serviceStates = useStates(services);
    const scriptStates = useStates(scripts);

    /** The open tab. Every view other than `project` is about an entry of this kind. */
    const [kind, setKind] = useState<Kind>('services');
    const [view, setView] = useState<View>({ type: 'list' });
    /** The list unmounts while another view is open, so remember where to return. */
    const [selected, setSelected] = useState<Partial<Record<Kind, string>>>({});
    const [notice, setNotice] = useState<string | undefined>(undefined);

    const split = useSplitLayout();
    const isScript = kind === 'scripts';
    const controller = isScript ? scripts : services;
    const states = isScript ? scriptStates : serviceStates;
    const status = isScript ? scriptStatus : serviceStatus;

    const showList = () => setView({ type: 'list' });
    const select = (name: string) => setSelected((all) => ({ ...all, [kind]: name }));
    const open = (next: View) => {
        setNotice(undefined);
        setView(next);
    };
    const openFor =
        (next: (name: string) => View) =>
        ({ config: { name } }: ServiceState) => {
            select(name);
            try {
                open(next(name));
            } catch (err) {
                setNotice((err as Error).message);
            }
        };
    const openLogs = openFor((name) => ({ type: 'logs', name }));
    const toggle = ({ config: { name }, status: current }: ServiceState) => {
        void (current === 'running' || current === 'starting' ? controller.stop(name) : controller.start(name));
    };

    if (view.type === 'logs') {
        const state = states.find((s) => s.config.name === view.name);
        if (state) {
            return <LogView service={state} status={status(state)} services={controller} onClose={showList} onQuit={onQuit} />;
        }
    }
    if (view.type === 'edit') {
        const { original, draft, location } = view;
        const source = location.included ? ` in ${shortenHome(location.file)}` : '';
        return (
            <Form
                title={original === null ? `New ${isScript ? 'script' : 'service'}` : `Edit ${original}${source}`}
                fields={entryFields(kind, draft, location.baseDir)}
                onSubmit={(values) => {
                    const name = editor.save(kind, original, {
                        name: values.name![0]!,
                        command: values.command![0]!,
                        cwd: values.cwd![0]!,
                        port: values.port?.[0] ?? '',
                        env: values.env!,
                    });
                    select(name);
                    showList();
                }}
                onCancel={showList}
            />
        );
    }
    if (view.type === 'project') {
        return (
            <Form
                title="Edit project"
                fields={[{ id: 'name', label: 'Name', values: [editor.projectName] }]}
                onSubmit={(values) => {
                    editor.renameProject(values.name![0]!);
                    showList();
                }}
                onCancel={showList}
            />
        );
    }
    if (view.type === 'delete') {
        const { name, location } = view;
        const active = states.some((s) => s.config.name === name && s.startedAt !== undefined);
        return (
            <Confirm
                title={`Delete ${name}?`}
                lines={[
                    ...(location?.included
                        ? [
                              'This deletes its log and removes it from an included file,',
                              'for every project using it:',
                              shortenHome(location.file),
                          ]
                        : ['This removes it from the config file and deletes its log.']),
                    ...(active ? ['It is running and will be stopped first.'] : []),
                ]}
                onConfirm={() => {
                    showList();
                    editor.remove(kind, name).catch((err: Error) => setNotice(err.message));
                }}
                onCancel={showList}
            />
        );
    }

    /** A process can outlive its entry, and can still be deleted then. */
    const locateIfDefined = (name: string) => {
        try {
            return editor.locate(kind, name);
        } catch {
            return undefined;
        }
    };
    const shared = {
        id: kind,
        projectName: editor.projectName,
        tabs: [
            { label: 'Services', active: !isScript },
            { label: 'Scripts', active: isScript },
        ],
        states,
        controller,
        status,
        notice,
        problems: [...problems, ...editor.problems],
        initialIndex: Math.max(
            0,
            states.findIndex((s) => s.config.name === selected[kind]),
        ),
    };
    const entryKeys = {
        s: toggle,
        l: openLogs,
        e: openFor((name) => ({ type: 'edit', original: name, draft: editor.load(kind, name), location: editor.locate(kind, name) })),
        d: openFor((name) => ({ type: 'delete', name, location: locateIfDefined(name) })),
    };
    const switchTab = (current?: ServiceState) => {
        if (current) select(current.config.name);
        setNotice(undefined);
        setKind(isScript ? 'services' : 'scripts');
    };
    const keys = [
        {
            key: 'n',
            action: () =>
                open({
                    type: 'edit',
                    original: null,
                    location: editor.locate(kind, null),
                    draft: { name: '', command: '', cwd: '', port: '', env: [] },
                }),
        },
        { key: 'p', action: () => open({ type: 'project' }) },
        { key: 'o', action: onOpenProjects },
        { key: ',', action: onOpenSettings },
        { key: 'q', action: onQuit },
    ];
    const helpEdit = 'e edit  n new  d delete  p rename  o projects  , settings';

    if (isScript) {
        return (
            <ProcessList
                {...shared}
                summary={summarize(states, 'failed')}
                nameTitle="SCRIPT"
                columns={SCRIPT_COLUMNS}
                emptyText="No scripts yet. Press n to add one."
                outdatedText="Settings changed since it started. They apply to the next run."
                help={[`↑/↓ select  enter run${split ? '' : ' and watch'}  s run/stop  l logs`, `${helpEdit}  tab services  q quit`]}
                entryKeys={{
                    ...entryKeys,
                    enter: (state) => {
                        void controller.start(state.config.name); // does nothing if it is already running
                        if (!split) openLogs(state); // otherwise the log is already next to the list
                    },
                }}
                keys={keys}
                onSwitchTab={switchTab}
            />
        );
    }
    return (
        <ProcessList
            {...shared}
            summary={summarize(states, 'crashed')}
            nameTitle="SERVICE"
            columns={SERVICE_COLUMNS}
            emptyText="No services yet. Press n to add one."
            outdatedText="Settings changed since it started. Press r to restart and apply them."
            help={['↑/↓ select  s start/stop  r restart  l logs  a start all  x stop all', `${helpEdit}  tab scripts  q quit`]}
            entryKeys={{ ...entryKeys, enter: toggle, r: ({ config }) => void services.restart(config.name) }}
            keys={[
                ...keys,
                { key: 'a', action: () => states.forEach((s) => void services.start(s.config.name)) },
                { key: 'x', action: () => states.forEach((s) => void services.stop(s.config.name)) },
            ]}
            onSwitchTab={switchTab}
        />
    );
}

function useStates(controller: ServiceController): readonly ServiceState[] {
    const [states, setStates] = useState(controller.getStates());
    useEffect(() => controller.subscribe(() => setStates(controller.getStates())), [controller]);
    return states;
}

function entryFields(kind: Kind, draft: EntryDraft, baseDir: string): FormField[] {
    const isScript = kind === 'scripts';
    return [
        { id: 'name', label: 'Name', values: [draft.name] },
        {
            id: 'command',
            label: 'Command',
            values: [draft.command],
            hint: isScript ? 'Shell command. It cannot ask for input' : 'Shell command that keeps running in the foreground',
        },
        { id: 'cwd', label: 'Directory', values: [draft.cwd], hint: `Optional, relative to ${baseDir}` },
        ...(isScript
            ? []
            : [
                  {
                      id: 'port',
                      label: 'Port',
                      values: [draft.port],
                      hint: 'Optional. The service counts as running once this port accepts connections',
                  },
              ]),
        { id: 'env', label: 'Env', values: draft.env, repeat: true, hint: 'Optional KEY=value, one per row. Clear a row to remove it' },
    ];
}

/** The configured port, unless the service turns out to listen elsewhere. A + stands for further ports. */
function formatPort({ config: { port }, ports = [] }: ServiceState): string {
    const main = port !== undefined && (ports.length === 0 || ports.includes(port)) ? port : ports[0];
    return main === undefined ? '-' : `${main}${ports.length > 1 ? '+' : ''}`;
}

function summarize(states: readonly ServiceState[], failedLabel: string): string {
    const running = states.filter((s) => s.status === 'running').length;
    const failed = states.filter((s) => s.status === 'crashed').length;
    return `${running}/${states.length} running${failed ? `, ${failed} ${failedLabel}` : ''}`;
}

export function formatDuration(ms: number): string {
    const seconds = Math.max(0, Math.floor(ms / 1000));
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);
    if (days) return `${days}d ${hours % 24}h`;
    if (hours) return `${hours}h ${minutes % 60}m`;
    if (minutes) return `${minutes}m ${seconds % 60}s`;
    return `${seconds}s`;
}
