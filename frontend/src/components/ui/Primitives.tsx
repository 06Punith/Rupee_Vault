import React from 'react';
import { X } from 'lucide-react';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
    variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline';
    size?: 'sm' | 'md' | 'lg';
    loading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
    ({ variant = 'primary', size = 'md', loading, disabled, className = '', children, ...props }, ref) => {
        const base =
            'inline-flex items-center justify-center gap-2 font-medium rounded-control transition-all duration-150 disabled:opacity-50 disabled:cursor-not-allowed select-none';
        const sizes = {
            sm: 'text-xs px-3 py-1.5 h-8',
            md: 'text-sm px-4 py-2 h-10',
            lg: 'text-sm px-5 py-2.5 h-11',
        };
        const variants = {
            primary: 'bg-brand-gradient text-white shadow-sm hover:brightness-110 active:scale-[0.99]',
            secondary: 'bg-surface-subtle text-ink-primary hover:bg-hover border border-line-subtle',
            outline: 'bg-transparent text-ink-primary border border-line-strong hover:bg-hover',
            ghost: 'bg-transparent text-ink-secondary hover:bg-hover hover:text-ink-primary',
            danger: 'bg-red-600 text-white hover:bg-red-700 shadow-sm',
        };
        return (
            <button
                ref={ref}
                disabled={disabled || loading}
                className={`${base} ${sizes[size]} ${variants[variant]} ${className}`}
                {...props}
            >
                {loading && (
                    <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
                )}
                {children}
            </button>
        );
    }
);
Button.displayName = 'Button';

export const Card: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({ className = '', children, ...props }) => (
    <div
        className={`bg-surface border border-brand-blue/30 dark:border-brand-blue/40 rounded-card shadow-card ${className}`}
        {...props}
    >
        {children}
    </div>
);

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
    label?: string;
    error?: string;
    hint?: string;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
    ({ label, error, hint, id, className = '', ...props }, ref) => {
        const generatedId = React.useId();
        const inputId = id || generatedId;
        return (
            <div className="space-y-1.5">
                {label && (
                    <label htmlFor={inputId} className="block text-xs font-medium text-ink-secondary">
                        {label}
                    </label>
                )}
                <input
                    ref={ref}
                    id={inputId}
                    className={`w-full h-10 px-3 rounded-control border bg-[var(--bg-input)] text-sm text-ink-primary placeholder:text-ink-muted transition ${error ? 'border-red-500' : 'border-line-strong focus:border-[var(--border-focus)]'
                        } ${className}`}
                    {...props}
                />
                {error && <p className="text-xs text-red-500">{error}</p>}
                {hint && !error && <p className="text-xs text-ink-muted">{hint}</p>}
            </div>
        );
    }
);
Input.displayName = 'Input';

interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
    label?: string;
    error?: string;
}

export const Select = React.forwardRef<HTMLSelectElement, SelectProps>(
    ({ label, error, id, className = '', children, ...props }, ref) => {
        const generatedId = React.useId();
        const selectId = id || generatedId;
        return (
            <div className="space-y-1.5">
                {label && (
                    <label htmlFor={selectId} className="block text-xs font-medium text-ink-secondary">
                        {label}
                    </label>
                )}
                <select
                    ref={ref}
                    id={selectId}
                    className={`w-full h-10 px-3 rounded-control border bg-[var(--bg-input)] text-sm text-ink-primary border-line-strong focus:border-[var(--border-focus)] ${className}`}
                    {...props}
                >
                    {children}
                </select>
                {error && <p className="text-xs text-red-500">{error}</p>}
            </div>
        );
    }
);
Select.displayName = 'Select';

export const Modal: React.FC<{
    open: boolean;
    onClose: () => void;
    title: string;
    subtitle?: string;
    maxWidth?: string;
    children: React.ReactNode;
}> = ({ open, onClose, title, subtitle, maxWidth = 'max-w-xl', children }) => {
    React.useEffect(() => {
        if (!open) return;
        const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [open, onClose]);

    if (!open) return null;
    return (
        <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4"
            role="dialog"
            aria-modal="true"
            aria-label={title}
            onClick={onClose}
        >
            <div
                className={`w-full ${maxWidth} bg-surface border border-line-subtle rounded-modal shadow-elevated overflow-hidden max-h-[90vh] flex flex-col`}
                onClick={(e) => e.stopPropagation()}
            >
                <div className="flex items-start justify-between px-5 py-4 border-b border-line-subtle">
                    <div>
                        <h3 className="text-base font-bold text-ink-primary">{title}</h3>
                        {subtitle && <p className="text-xs text-ink-muted mt-0.5">{subtitle}</p>}
                    </div>
                    <button
                        onClick={onClose}
                        aria-label="Close modal"
                        className="p-1.5 rounded-control text-ink-muted hover:bg-hover hover:text-ink-primary"
                    >
                        <X className="w-4 h-4" />
                    </button>
                </div>
                <div className="p-5 overflow-y-auto">{children}</div>
            </div>
        </div>
    );
};

export const Tooltip: React.FC<{ content: string; children: React.ReactNode }> = ({ content, children }) => (
    <div className="relative group inline-flex">
        {children}
        <div
            role="tooltip"
            className="pointer-events-none opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity absolute bottom-full left-1/2 -translate-x-1/2 mb-2 z-40 w-60 rounded-control bg-slate-900 text-white text-xs px-2.5 py-1.5 shadow-lg text-center"
        >
            {content}
        </div>
    </div>
);

export const Switch: React.FC<{
    checked: boolean;
    onChange: (checked: boolean) => void;
    label?: string;
}> = ({ checked, onChange, label }) => (
    <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${checked ? 'bg-brand-blue' : 'bg-slate-300 dark:bg-slate-700'
            }`}
    >
        <span
            className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-5' : 'translate-x-0'
                }`}
        />
    </button>
);

export const Tabs: React.FC<{
    tabs: Array<{ id: string; label: string; badge?: string | number }>;
    activeId: string;
    onChange: (id: string) => void;
}> = ({ tabs, activeId, onChange }) => (
    <div className="flex flex-wrap gap-1 border-b border-line-subtle pb-1">
        {tabs.map((t) => {
            const active = t.id === activeId;
            return (
                <button
                    key={t.id}
                    type="button"
                    onClick={() => onChange(t.id)}
                    className={`px-3.5 py-2 text-xs font-semibold rounded-control transition ${active
                        ? 'bg-brand-gradient text-white shadow-sm'
                        : 'text-ink-secondary hover:bg-hover hover:text-ink-primary'
                        }`}
                >
                    {t.label}
                    {t.badge !== undefined && (
                        <span className={`ml-1.5 px-1.5 py-0.5 rounded-full text-[10px] ${active ? 'bg-white/20' : 'bg-surface-subtle'}`}>
                            {t.badge}
                        </span>
                    )}
                </button>
            );
        })}
    </div>
);

export const Skeleton: React.FC<{ className?: string }> = ({ className = 'h-6 w-full' }) => (
    <div className={`animate-pulse rounded-control bg-surface-subtle ${className}`} />
);