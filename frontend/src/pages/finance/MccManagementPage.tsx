import React from 'react';
import { ColumnDef } from '@tanstack/react-table';
import * as XLSX from 'xlsx';
import { Pencil, Plus, RefreshCw, Upload } from 'lucide-react';
import { MccCatalogItem } from '@/types';
import {
    createMccCatalogItem,
    fetchMccCatalog,
    importMccCatalogRows,
    MccCatalogPageData,
    updateMccCatalogItem,
} from '@/api';
import { useToastStore } from '@/store';
import { formatDateTimeIN } from '@/utils/dates';
import { PageHeader } from '@/components/layout/AppShell';
import { Button, Card, Input, Modal, Select } from '@/components/ui/Primitives';
import { DataTable } from '@/components/shared/DataTable';

type MccEditorForm = {
    code: string;
    label: string;
    category: string;
    description: string;
    examples: string;
    status: 'active' | 'inactive';
    source: string;
};

const emptyMccForm: MccEditorForm = {
    code: '',
    label: '',
    category: '',
    description: '',
    examples: '',
    status: 'active',
    source: 'Finance manual entry',
};

type ImportRow = {
    code: string;
    label: string;
    category?: string;
    description?: string;
    examples?: string;
    status?: 'active' | 'inactive';
    source?: string;
};

export const MccManagementPage: React.FC = () => {
    const pushToast = useToastStore((s) => s.pushToast);
    const [rows, setRows] = React.useState<MccCatalogItem[]>([]);
    const [meta, setMeta] = React.useState<MccCatalogPageData | null>(null);
    const [category, setCategory] = React.useState('');
    const [status, setStatus] = React.useState('');
    const [loading, setLoading] = React.useState(false);
    const [editorOpen, setEditorOpen] = React.useState(false);
    const [editing, setEditing] = React.useState<MccCatalogItem | null>(null);
    const [form, setForm] = React.useState<MccEditorForm>(emptyMccForm);
    const [saving, setSaving] = React.useState(false);
    const [importOpen, setImportOpen] = React.useState(false);
    const [importRows, setImportRows] = React.useState<ImportRow[]>([]);
    const [importFileName, setImportFileName] = React.useState('');
    const [importError, setImportError] = React.useState('');
    const [importing, setImporting] = React.useState(false);

    const load = React.useCallback(async () => {
        setLoading(true);
        try {
            const res = await fetchMccCatalog({
                category: category || undefined,
                status: status || undefined,
                pageSize: 2000,
            });
            setRows(res.data.items);
            setMeta(res.data);
        } catch (e: any) {
            pushToast({ title: 'MCC Load Failed', description: e?.message || 'Unable to load MCC catalogue.', variant: 'error' });
        } finally {
            setLoading(false);
        }
    }, [category, status, pushToast]);

    React.useEffect(() => {
        void load();
    }, [load]);

    const openCreate = () => {
        setEditing(null);
        setForm(emptyMccForm);
        setEditorOpen(true);
    };

    const openEdit = (item: MccCatalogItem) => {
        setEditing(item);
        setForm({
            code: item.code,
            label: item.label,
            category: item.category,
            description: item.description,
            examples: item.examples,
            status: item.status,
            source: item.source,
        });
        setEditorOpen(true);
    };

    const save = async () => {
        if (!/^\d{4}$/.test(form.code.trim())) {
            pushToast({ title: 'Invalid MCC Code', description: 'MCC code must be exactly 4 digits.', variant: 'error' });
            return;
        }
        if (!form.label.trim()) {
            pushToast({ title: 'Description Required', description: 'Enter a description for this MCC.', variant: 'error' });
            return;
        }
        setSaving(true);
        try {
            if (editing) {
                await updateMccCatalogItem(editing.code, {
                    label: form.label,
                    category: form.category,
                    description: form.description,
                    examples: form.examples,
                    status: form.status,
                    source: form.source,
                });
                pushToast({ title: 'MCC Updated', description: `${editing.code} • ${form.label}`, variant: 'success' });
            } else {
                await createMccCatalogItem(form);
                pushToast({ title: 'MCC Created', description: `${form.code} • ${form.label}`, variant: 'success' });
            }
            setEditorOpen(false);
            await load();
        } catch (e: any) {
            pushToast({ title: 'Save Failed', description: e?.message || 'Unable to save MCC record.', variant: 'error' });
        } finally {
            setSaving(false);
        }
    };

    const parseImportFile = async (file: File) => {
        setImportError('');
        setImportRows([]);
        setImportFileName(file.name);
        try {
            const isCsv = /\.csv$/i.test(file.name);
            const workbook = isCsv
                ? XLSX.read(await file.text(), { type: 'string' })
                : XLSX.read(await file.arrayBuffer(), { type: 'array' });
            const sheet = workbook.Sheets[workbook.SheetNames[0]];
            if (!sheet) throw new Error('The file has no worksheet.');
            const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });
            const parsed = rawRows
                .map((raw) => {
                    const lookup = (keys: string[]) => {
                        const wanted = keys.map((k) => k.toLowerCase().replace(/[^a-z0-9]/g, ''));
                        for (const [key, value] of Object.entries(raw)) {
                            const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '');
                            if (wanted.includes(normalized) && String(value ?? '').trim()) {
                                return String(value).trim();
                            }
                        }
                        return '';
                    };
                    const rawCode = lookup(['mcc', 'code', 'mcccode']);
                    const code = rawCode ? rawCode.replace(/\D/g, '').padStart(4, '0').slice(-4) : '';
                    const label =
                        lookup(['label', 'combineddescription', 'editeddescription', 'description', 'name', 'merchantcategory']) ||
                        lookup(['mccdescription']);
                    const statusValue = lookup(['status', 'active']);
                    return {
                        code,
                        label,
                        category: lookup(['category', 'group', 'mccgroup']),
                        description: lookup(['description', 'details', 'editeddescription', 'combineddescription']),
                        examples: lookup(['examples', 'example', 'usdadescription', 'irsdescription']),
                        status: /inactive|disabled|false/i.test(statusValue) ? ('inactive' as const) : ('active' as const),
                        source: lookup(['source']),
                    };
                })
                .filter((r) => /^\d{4}$/.test(r.code));
            setImportRows(parsed);
            if (!parsed.length) {
                setImportError('No valid MCC rows found. Expected a code/MCC column and a description/label column.');
            }
        } catch (e: any) {
            setImportError(e?.message || 'Could not read that file.');
        }
    };

    const runImport = async () => {
        if (!importRows.length) return;
        setImporting(true);
        try {
            const res = await importMccCatalogRows(importRows, undefined, importFileName);
            pushToast({
                title: 'MCC Import Complete',
                description: `${res.data.inserted} inserted • ${res.data.updated} updated • ${res.data.skipped} skipped`,
                variant: 'success',
            });
            setImportOpen(false);
            setImportRows([]);
            setImportFileName('');
            await load();
        } catch (e: any) {
            pushToast({ title: 'Import Failed', description: e?.message || 'Unable to import MCC rows.', variant: 'error' });
        } finally {
            setImporting(false);
        }
    };

    const columns: ColumnDef<MccCatalogItem>[] = [
        {
            accessorKey: 'code',
            header: 'MCC Code',
            cell: ({ row }) => <span className="font-mono font-semibold">{row.original.code}</span>,
        },
        { accessorKey: 'category', header: 'Category' },
        {
            accessorKey: 'label',
            header: 'Description',
            cell: ({ row }) => (
                <div className="max-w-md">
                    <p className="font-medium text-ink-primary">{row.original.label}</p>
                    {row.original.description && row.original.description !== row.original.label && (
                        <p className="mt-0.5 text-[11px] text-ink-muted">{row.original.description}</p>
                    )}
                </div>
            ),
        },
        {
            accessorKey: 'examples',
            header: 'Examples',
            cell: ({ row }) => <span className="text-xs text-ink-muted">{row.original.examples || '—'}</span>,
        },
        {
            accessorKey: 'status',
            header: 'Status',
            cell: ({ row }) => (
                <span
                    className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                        row.original.status === 'active'
                            ? 'border-[var(--status-success-border)] bg-[var(--status-success-bg)] text-[var(--status-success-text)]'
                            : 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--status-danger-text)]'
                    }`}
                >
                    {row.original.status === 'active' ? 'Active' : 'Inactive'}
                </span>
            ),
        },
        {
            accessorKey: 'source',
            header: 'Source',
            cell: ({ row }) => <span className="text-[11px] text-ink-muted">{row.original.source}</span>,
        },
        {
            accessorKey: 'updatedAt',
            header: 'Last Updated',
            cell: ({ row }) => (
                <span className="whitespace-nowrap text-[11px] text-ink-muted">
                    {row.original.updatedAt ? formatDateTimeIN(row.original.updatedAt) : '—'}
                </span>
            ),
        },
        {
            id: 'actions',
            header: 'Action',
            cell: ({ row }) => (
                <Button
                    size="sm"
                    variant="outline"
                    onClick={(e) => {
                        e.stopPropagation();
                        openEdit(row.original);
                    }}
                >
                    <Pencil className="h-3.5 w-3.5" /> Edit
                </Button>
            ),
        },
    ];

    return (
        <div>
            <PageHeader
                title="MCC Master Management"
                breadcrumbs={['Finance', 'MCC Management']}
                action={
                    <div className="flex flex-wrap gap-2">
                        <Button variant="secondary" onClick={() => setImportOpen(true)}>
                            <Upload className="h-4 w-4" /> Import CSV / Excel
                        </Button>
                        <Button onClick={openCreate}>
                            <Plus className="h-4 w-4" /> Add MCC
                        </Button>
                    </div>
                }
            />

            <div className="mb-4 grid gap-3 sm:grid-cols-3">
                <Card className="p-4">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Catalogue Records</p>
                    <p className="mt-1 text-xl font-extrabold tabular-nums">{meta?.total ?? rows.length}</p>
                </Card>
                <Card className="p-4">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Source</p>
                    <p className="mt-1 text-xs font-medium text-ink-secondary">{meta?.sources.join(' • ') || 'Rupee Vault seed'}</p>
                </Card>
                <Card className="p-4">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-ink-muted">Last Updated</p>
                    <p className="mt-1 text-xs font-medium text-ink-secondary">
                        {meta?.lastUpdated ? formatDateTimeIN(meta.lastUpdated) : '—'}
                    </p>
                </Card>
            </div>

            <div className="mb-3 flex flex-wrap items-end gap-2">
                <Select label="Category" value={category} onChange={(e) => setCategory(e.target.value)} className="w-56">
                    <option value="">All categories</option>
                    {(meta?.categories || []).map((c) => (
                        <option key={c} value={c}>
                            {c}
                        </option>
                    ))}
                </Select>
                <Select label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className="w-44">
                    <option value="">All statuses</option>
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                </Select>
                <Button
                    variant="ghost"
                    onClick={() => {
                        setCategory('');
                        setStatus('');
                    }}
                >
                    <RefreshCw className="h-3.5 w-3.5" /> Reset
                </Button>
                {loading && <span className="pb-2 text-xs text-ink-muted">Loading…</span>}
            </div>

            <DataTable
                data={rows}
                columns={columns}
                tableKey="mcc-catalog"
                searchPlaceholder="Search MCC code, category, description…"
                exportFilename="mcc-catalog.csv"
                onRowClick={openEdit}
            />

            <Modal
                open={editorOpen}
                onClose={() => setEditorOpen(false)}
                title={editing ? `Edit MCC ${editing.code}` : 'Add MCC Record'}
                subtitle="Changes to this master catalogue do not alter any merchant's verified MCC."
            >
                <div className="space-y-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                        <Input
                            label="MCC Code *"
                            value={form.code}
                            disabled={Boolean(editing)}
                            onChange={(e) => setForm((f) => ({ ...f, code: e.target.value.replace(/\D/g, '').slice(0, 4) }))}
                            placeholder="4511"
                        />
                        <Select
                            label="Status"
                            value={form.status}
                            onChange={(e) => setForm((f) => ({ ...f, status: e.target.value as 'active' | 'inactive' }))}
                        >
                            <option value="active">Active</option>
                            <option value="inactive">Inactive</option>
                        </Select>
                    </div>
                    <Input
                        label="Description *"
                        value={form.label}
                        onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))}
                        placeholder="Airlines & Air Carriers"
                    />
                    <div className="grid gap-3 sm:grid-cols-2">
                        <Input
                            label="Category"
                            value={form.category}
                            onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
                            placeholder="Airlines"
                            list="mcc-category-suggestions"
                        />
                        <datalist id="mcc-category-suggestions">
                            {(meta?.categories || []).map((c) => (
                                <option key={c} value={c} />
                            ))}
                        </datalist>
                        <Input
                            label="Source"
                            value={form.source}
                            onChange={(e) => setForm((f) => ({ ...f, source: e.target.value }))}
                            placeholder="Finance manual entry"
                        />
                    </div>
                    <label className="block text-xs font-semibold text-ink-secondary">
                        Details
                        <textarea
                            value={form.description}
                            onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                            rows={3}
                            className="mt-1.5 w-full rounded-control border border-line-strong bg-[var(--bg-input)] px-3 py-2 text-sm text-ink-primary focus:outline-none focus:ring-2 focus:ring-brand-blue/40"
                            placeholder="What this MCC covers…"
                        />
                    </label>
                    <Input
                        label="Examples"
                        value={form.examples}
                        onChange={(e) => setForm((f) => ({ ...f, examples: e.target.value }))}
                        placeholder="IndiGo, Air India"
                    />
                    <div className="flex justify-end gap-2 pt-1">
                        <Button variant="secondary" onClick={() => setEditorOpen(false)}>
                            Cancel
                        </Button>
                        <Button loading={saving} onClick={() => void save()}>
                            {editing ? 'Save Changes' : 'Create MCC'}
                        </Button>
                    </div>
                </div>
            </Modal>

            <Modal
                open={importOpen}
                onClose={() => setImportOpen(false)}
                title="Import MCC Catalogue"
                subtitle="Upload a CSV or Excel file. Rows are merged by MCC code; existing codes are updated, not deleted."
            >
                <div className="space-y-4">
                    <label className="block text-xs font-semibold text-ink-secondary">
                        CSV / Excel file
                        <input
                            type="file"
                            accept=".csv,.xlsx,.xls"
                            onChange={(e) => {
                                const file = e.target.files?.[0];
                                if (file) void parseImportFile(file);
                                e.target.value = '';
                            }}
                            className="mt-1.5 block w-full rounded-control border border-line-strong bg-[var(--bg-input)] px-3 py-2 text-xs text-ink-primary file:mr-3 file:rounded file:border-0 file:bg-brand-blue file:px-2.5 file:py-1 file:text-xs file:font-semibold file:text-white"
                        />
                    </label>
                    {importFileName && !importError && (
                        <p className="text-xs text-ink-secondary">
                            <strong>{importFileName}</strong> • {importRows.length} valid MCC rows ready to import.
                        </p>
                    )}
                    {importError && <p className="text-xs font-medium text-[var(--status-danger-text)]">{importError}</p>}
                    <div className="rounded-control bg-surface-subtle p-3 text-[11px] leading-relaxed text-ink-muted">
                        Recognised columns: <span className="font-mono">code/mcc</span>,{' '}
                        <span className="font-mono">label/description</span>, <span className="font-mono">category</span>,{' '}
                        <span className="font-mono">examples</span>, <span className="font-mono">status</span>,{' '}
                        <span className="font-mono">source</span>. This import only touches the MCC master catalogue, never
                        merchant-specific verified MCC records.
                    </div>
                    <div className="flex justify-end gap-2">
                        <Button variant="secondary" onClick={() => setImportOpen(false)}>
                            Cancel
                        </Button>
                        <Button loading={importing} disabled={!importRows.length} onClick={() => void runImport()}>
                            Import {importRows.length || ''} Rows
                        </Button>
                    </div>
                </div>
            </Modal>
        </div>
    );
};
