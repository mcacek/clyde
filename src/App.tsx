/** @jsxImportSource @termuijs/jsx */
import { useState } from '@termuijs/jsx';
import { Dashboard } from './Dashboard';
import { ProjectPicker } from './ProjectPicker';
import { integrationsOf } from './plugins';
import { SettingsView } from './SettingsView';
import type { Workspace } from './workspace';

export interface AppProps {
    workspace: Workspace;
    cwd: string;
    onQuit: () => void;
}

/** Shows the open project, or the picker when there is none or the user asks for it. */
export function App({ workspace, cwd, onQuit }: AppProps) {
    const [picking, setPicking] = useState(workspace.session === undefined);
    const [inSettings, setInSettings] = useState(false);
    const { session } = workspace;
    const openSettings = () => setInSettings(true);

    if (inSettings) {
        return (
            <SettingsView
                store={workspace.settings}
                integrations={integrationsOf(workspace.plugins)}
                onClose={() => setInSettings(false)}
                onQuit={onQuit}
            />
        );
    }

    // Going through the picker unmounts the dashboard, so no state carries over between projects.
    if (picking || !session) {
        const close = () => setPicking(false);
        return (
            <ProjectPicker
                switcher={workspace}
                cwd={cwd}
                onOpen={close}
                onCancel={session && close}
                onOpenSettings={openSettings}
                onQuit={onQuit}
            />
        );
    }
    return (
        <Dashboard
            services={session.services}
            scripts={session.scripts}
            editor={session.editor}
            settingsProblem={workspace.settings.read().problem}
            onOpenProjects={() => setPicking(true)}
            onOpenSettings={openSettings}
            onQuit={onQuit}
        />
    );
}
