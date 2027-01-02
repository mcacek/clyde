/** @jsxImportSource @termuijs/jsx */
import { dirname } from 'node:path';
import { useEffect, useInterval, useKeyboardNavigation, useKeymap, useState, useTerminalSize } from '@termuijs/jsx';
import { Form } from './Form';
import { shortenHome } from './config';
import type { ProjectSummary, ProjectSwitcher } from './workspace';

/** Title, borders, column titles, detail and help. */
const CHROME_ROWS = 6;

export interface ProjectPickerProps {
    switcher: ProjectSwitcher;
    /** Suggested when adding a project. */
    cwd: string;
    /** The session in the switcher has changed or been chosen again. */
    onOpen: () => void;
    /** Return to the open project. Absent when there is none. */
    onCancel?: () => void;
    onOpenSettings: () => void;
    onQuit: () => void;
}

export function ProjectPicker({ switcher, cwd, onOpen, onCancel, onOpenSettings, onQuit }: ProjectPickerProps) {
    const [adding, setAdding] = useState(false);
    if (adding) {
        return (
            <Form
                title="Add project"
                fields={[{ id: 'folder', label: 'Folder', values: [cwd], hint: 'A clyde.json is created if the folder has none' }]}
                onSubmit={(values) => {
                    switcher.addFolder(values.folder![0]!);
                    onOpen();
                }}
                onCancel={() => setAdding(false)}
            />
        );
    }
    return (
        <ProjectTable
            switcher={switcher}
            onOpen={onOpen}
            onCancel={onCancel}
            onOpenSettings={onOpenSettings}
            onQuit={onQuit}
            onAdd={() => setAdding(true)}
        />
    );
}

interface ProjectTableProps extends Omit<ProjectPickerProps, 'cwd'> {
    onAdd: () => void;
}

function ProjectTable({ switcher, onOpen, onCancel, onOpenSettings, onQuit, onAdd }: ProjectTableProps) {
    const [projects, setProjects] = useState(() => switcher.projects());
    const [notice, setNotice] = useState<string | undefined>(undefined);
    useInterval(() => setProjects(switcher.projects()), 1000);

    const attempt = (action: () => void) => {
        try {
            setNotice(undefined);
            action();
        } catch (err) {
            setNotice((err as Error).message);
        }
    };
    const open = (project: ProjectSummary | undefined) => {
        if (!project) return;
        attempt(() => {
            switcher.open(project.file);
            onOpen();
        });
    };

    const { selectedIndex, setSelectedIndex } = useKeyboardNavigation({
        itemCount: projects.length,
        onSelect: (index) => open(projects[index]),
    });
    useEffect(
        () =>
            setSelectedIndex(
                Math.max(
                    0,
                    projects.findIndex((p) => p.file === switcher.currentFile),
                ),
            ),
        [],
    );
    const current = projects[Math.min(selectedIndex, projects.length - 1)];

    useKeymap([
        { key: 'n', action: onAdd },
        {
            key: 'd',
            action: () =>
                attempt(() => {
                    if (!current) return;
                    switcher.forget(current.file);
                    setProjects(switcher.projects());
                }),
        },
        { key: 'escape', action: () => onCancel?.() },
        { key: ',', action: onOpenSettings },
        { key: 'q', action: onQuit },
    ]);

    const visibleRows = Math.max(1, (useTerminalSize().rows || 24) - CHROME_ROWS);
    const firstRow = Math.max(0, Math.min(selectedIndex - visibleRows + 1, projects.length - visibleRows));

    return (
        <box flexGrow={1}>
            <text bold color="cyan">
                Projects
            </text>
            <box border="round" borderColor="brightBlack" flexGrow={1}>
                <row height={1}>
                    <text width={1}> </text>
                    <text width={1}> </text>
                    <text width={24} color="brightBlack">
                        PROJECT
                    </text>
                    <text width={10} color="brightBlack">
                        STATUS
                    </text>
                    <text flexGrow={1} color="brightBlack">
                        FOLDER
                    </text>
                </row>
                {projects.slice(firstRow, firstRow + visibleRows).map((project, i) => {
                    const selected = firstRow + i === selectedIndex;
                    const { icon, color, label } = projectStatus(project);
                    return (
                        <row height={1}>
                            <text width={1} color="cyan">
                                {selected ? '›' : ' '}
                            </text>
                            <text width={1} color={color}>
                                {icon}
                            </text>
                            <text width={24} bold={selected}>
                                {project.name}
                            </text>
                            <text width={10} color={color}>
                                {label}
                            </text>
                            <text flexGrow={1}>{shortenHome(dirname(project.file))}</text>
                        </row>
                    );
                })}
                {projects.length === 0 ? <text color="brightBlack">No projects yet. Press n to add one.</text> : null}
            </box>
            <text color="red">{notice ?? current?.error ?? ' '}</text>
            <text color="brightBlack">{`↑/↓ select  enter open  n add  d remove  , settings  ${onCancel ? 'esc back  ' : ''}q quit`}</text>
        </box>
    );
}

function projectStatus({ error, running }: ProjectSummary): { icon: string; color: string; label: string } {
    if (error) return { icon: '×', color: 'red', label: 'error' };
    if (running > 0) return { icon: '●', color: 'green', label: `${running} running` };
    return { icon: '○', color: 'brightBlack', label: 'idle' };
}
