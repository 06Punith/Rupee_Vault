import React from 'react';
import { RouterProvider } from 'react-router-dom';
import { router } from '@/routes';
import { useAuthStore, useDbStore, useThemeStore } from '@/store';
import { ToastContainer } from '@/components/shared/SharedComponents';

export function App() {
    const theme = useThemeStore((s) => s.theme);
    const { token, authChecking, verifySession } = useAuthStore();
    const { dbSynced, dbSyncing, dbError, hydrateFromServer } = useDbStore();

    React.useEffect(() => {
        document.documentElement.setAttribute('data-theme', theme);
    }, [theme]);

    React.useEffect(() => {
        if (token) {
            void verifySession();
        }
    }, [token, verifySession]);

    if (token && (authChecking || (!dbSynced && dbSyncing))) {
        return (
            <div className="min-h-screen bg-canvas text-ink-primary flex items-center justify-center p-6">
                <div className="max-w-md w-full bg-surface border border-line-subtle rounded-card p-6 text-center space-y-3 shadow-card">
                    <h1 className="text-lg font-extrabold">Connecting to SQLite Database…</h1>
                    <p className="text-xs text-ink-secondary">
                        Verifying your session and loading Rupee Vault workspace from Node.js API.
                    </p>
                </div>
            </div>
        );
    }

    if (token && dbError && !dbSynced) {
        return (
            <div className="min-h-screen bg-canvas text-ink-primary flex items-center justify-center p-6">
                <div className="max-w-md w-full bg-surface border border-line-subtle rounded-card p-6 text-center space-y-3 shadow-card">
                    <h1 className="text-lg font-extrabold">Backend Connection Error</h1>
                    <p className="text-xs text-ink-secondary">{dbError}</p>
                    <button
                        type="button"
                        onClick={() => void hydrateFromServer()}
                        className="px-4 py-2 rounded-control bg-brand-gradient text-white text-xs font-semibold"
                    >
                        Retry Connection
                    </button>
                </div>
            </div>
        );
    }

    return (
        <>
            <RouterProvider router={router} />
            <ToastContainer />
        </>
    );
}

export default App;
