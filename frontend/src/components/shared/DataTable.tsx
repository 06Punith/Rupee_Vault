import React from 'react';
import {
    ColumnDef,
    flexRender,
    getCoreRowModel,
    getFilteredRowModel,
    getPaginationRowModel,
    getSortedRowModel,
    SortingState,
    useReactTable,
} from '@tanstack/react-table';
import { ArrowUpDown, Bookmark, ChevronLeft, ChevronRight, Download, Search, X } from 'lucide-react';
import { createSavedView, deleteSavedView } from '@/api';
import { exportToCsv } from '@/utils/csv';
import { useDbStore, useToastStore } from '@/store';
import { Button, Card } from '@/components/ui/Primitives';

interface DataTableProps<T extends object> {
    data: T[];
    columns: ColumnDef<T, any>[];
    tableKey?: string;
    searchPlaceholder?: string;
    exportFilename?: string;
    filterTabs?: Array<{ label: string; predicate: (row: T) => boolean }>;
    bulkActions?: Array<{ label: string; onAction: (selected: T[]) => void }>;
    onRowClick?: (row: T) => void;
    mobileCardRender?: (row: T) => React.ReactNode;
}

export function DataTable<T extends object>({
    data,
    columns,
    tableKey,
    searchPlaceholder = 'Search records…',
    exportFilename = 'rupee-vault-export.csv',
    filterTabs,
    bulkActions,
    onRowClick,
    mobileCardRender,
}: DataTableProps<T>) {
    const effectiveTableKey = tableKey || exportFilename;
    const [sorting, setSorting] = React.useState<SortingState>([]);
    const [globalFilter, setGlobalFilter] = React.useState('');
    const [activeTab, setActiveTab] = React.useState(0);
    const [rowSelection, setRowSelection] = React.useState<Record<string, boolean>>({});
    const allSavedViews = useDbStore((s) => s.savedViews);
    const savedViews = React.useMemo(
        () => (allSavedViews || []).filter((v) => v.tableKey === effectiveTableKey),
        [allSavedViews, effectiveTableKey]
    );
    const pushToast = useToastStore((s) => s.pushToast);

    const filteredData = React.useMemo(() => {
        if (!filterTabs || !filterTabs[activeTab]) return data;
        return data.filter(filterTabs[activeTab].predicate);
    }, [data, filterTabs, activeTab]);

    const table = useReactTable({
        data: filteredData,
        columns,
        state: { sorting, globalFilter, rowSelection },
        onSortingChange: setSorting,
        onGlobalFilterChange: setGlobalFilter,
        onRowSelectionChange: setRowSelection,
        enableRowSelection: Boolean(bulkActions?.length),
        getCoreRowModel: getCoreRowModel(),
        getSortedRowModel: getSortedRowModel(),
        getFilteredRowModel: getFilteredRowModel(),
        getPaginationRowModel: getPaginationRowModel(),
        initialState: { pagination: { pageSize: 10 } },
    });

    const selectedRows = table.getSelectedRowModel().rows.map((r) => r.original);

    return (
        <Card className="overflow-hidden">
            {/* Toolbar */}
            <div className="p-4 border-b border-line-subtle flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                    <div className="relative w-full sm:w-64">
                        <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                            value={globalFilter ?? ''}
                            onChange={(e) => setGlobalFilter(e.target.value)}
                            placeholder={searchPlaceholder}
                            className="w-full h-9 pl-9 pr-3 rounded-control border border-line-strong bg-[var(--bg-input)] text-xs text-ink-primary"
                        />
                    </div>
                    {filterTabs?.map((tab, i) => (
                        <button
                            key={tab.label}
                            type="button"
                            onClick={() => {
                                setActiveTab(i);
                                table.setPageIndex(0);
                            }}
                            className={`px-3 py-1.5 rounded-control text-xs font-semibold transition ${activeTab === i
                                ? 'bg-brand-gradient text-white'
                                : 'bg-surface-subtle text-ink-secondary hover:bg-hover'
                                }`}
                        >
                            {tab.label}
                        </button>
                    ))}
                    {savedViews.map((v) => (
                        <span
                            key={v.id}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-control text-xs bg-brand-blue/10 text-[var(--text-link)]"
                        >
                            <button
                                type="button"
                                onClick={() => {
                                    setActiveTab(v.tabIndex);
                                    setGlobalFilter(v.searchQuery);
                                    table.setPageIndex(0);
                                }}
                                className="inline-flex items-center gap-1"
                            >
                                <Bookmark className="w-3 h-3" /> {v.name}
                            </button>
                            <button
                                type="button"
                                aria-label={`Delete ${v.name}`}
                                onClick={() => void deleteSavedView(v.id)}
                                className="ml-0.5 opacity-70 hover:opacity-100"
                            >
                                <X className="w-3 h-3" />
                            </button>
                        </span>
                    ))}
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Button
                        variant="secondary"
                        size="sm"
                        onClick={async () => {
                            try {
                                const created = await createSavedView({
                                    tableKey: effectiveTableKey,
                                    tabIndex: activeTab,
                                    searchQuery: globalFilter,
                                });
                                pushToast({
                                    title: `Saved view "${created.name}"`,
                                    variant: 'info',
                                    undoLabel: 'Undo',
                                    onUndo: () => void deleteSavedView(created.id),
                                });
                            } catch (err: any) {
                                pushToast({
                                    title: 'Save View Failed',
                                    description: err?.message || 'Unable to persist view in database.',
                                    variant: 'error',
                                });
                            }
                        }}
                    >
                        <Bookmark className="w-3.5 h-3.5" /> Save View
                    </Button>
                    <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                            const rowsToExport = table.getFilteredRowModel().rows.map((r) => r.original as Record<string, unknown>);
                            if (!rowsToExport.length) {
                                pushToast({ title: 'Nothing to Export', description: 'No matching rows for CSV export.', variant: 'warning' });
                                return;
                            }
                            exportToCsv(exportFilename, rowsToExport);
                        }}
                    >
                        <Download className="w-3.5 h-3.5" /> CSV
                    </Button>
                </div>
            </div>

            {/* Bulk actions bar */}
            {bulkActions && selectedRows.length > 0 && (
                <div className="px-4 py-2.5 bg-surface-subtle border-b border-line-subtle flex items-center justify-between">
                    <span className="text-xs font-semibold text-ink-primary">{selectedRows.length} selected</span>
                    <div className="flex gap-2">
                        {bulkActions.map((b) => (
                            <Button key={b.label} size="sm" variant="primary" onClick={() => b.onAction(selectedRows)}>
                                {b.label}
                            </Button>
                        ))}
                    </div>
                </div>
            )}

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                    <thead className="bg-surface-subtle/70 border-b border-line-subtle">
                        {table.getHeaderGroups().map((hg) => (
                            <tr key={hg.id}>
                                {hg.headers.map((header) => (
                                    <th
                                        key={header.id}
                                        onClick={header.column.getToggleSortingHandler()}
                                        className="px-4 py-3 text-[11px] font-semibold uppercase tracking-wider text-ink-muted cursor-pointer select-none"
                                    >
                                        <div className="inline-flex items-center gap-1">
                                            {flexRender(header.column.columnDef.header, header.getContext())}
                                            {header.column.getCanSort() && <ArrowUpDown className="w-3 h-3 opacity-50" />}
                                        </div>
                                    </th>
                                ))}
                            </tr>
                        ))}
                    </thead>
                    <tbody className="divide-y divide-line-subtle">
                        {table.getRowModel().rows.length === 0 ? (
                            <tr>
                                <td colSpan={columns.length} className="px-4 py-10 text-center text-sm text-ink-muted">
                                    No matching records found.
                                </td>
                            </tr>
                        ) : (
                            table.getRowModel().rows.map((row) => (
                                <tr
                                    key={row.id}
                                    onClick={() => onRowClick?.(row.original)}
                                    className={`transition ${onRowClick ? 'cursor-pointer hover:bg-hover' : ''}`}
                                >
                                    {row.getVisibleCells().map((cell) => (
                                        <td key={cell.id} className="px-4 py-3 text-sm text-ink-primary">
                                            {flexRender(cell.column.columnDef.cell, cell.getContext())}
                                        </td>
                                    ))}
                                </tr>
                            ))
                        )}
                    </tbody>
                </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-line-subtle">
                {table.getRowModel().rows.map((row) => (
                    <div key={row.id} onClick={() => onRowClick?.(row.original)} className="p-4">
                        {mobileCardRender ? (
                            mobileCardRender(row.original)
                        ) : (
                            <div className="space-y-1.5 text-sm">
                                {row.getVisibleCells().map((cell) => (
                                    <div key={cell.id} className="flex justify-between gap-2">
                                        <span className="text-xs text-ink-muted">{String(cell.column.columnDef.header)}</span>
                                        <span className="text-right">{flexRender(cell.column.columnDef.cell, cell.getContext())}</span>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                ))}
            </div>

            {/* Pagination */}
            <div className="px-4 py-3 border-t border-line-subtle flex items-center justify-between text-xs text-ink-muted">
                <span>
                    Showing {table.getRowModel().rows.length} of {table.getFilteredRowModel().rows.length} entries
                </span>
                <div className="flex items-center gap-2">
                    <Button
                        size="sm"
                        variant="ghost"
                        disabled={!table.getCanPreviousPage()}
                        onClick={() => table.previousPage()}
                    >
                        <ChevronLeft className="w-4 h-4" /> Prev
                    </Button>
                    <span>
                        Page {table.getState().pagination.pageIndex + 1} of {Math.max(1, table.getPageCount())}
                    </span>
                    <Button
                        size="sm"
                        variant="ghost"
                        disabled={!table.getCanNextPage()}
                        onClick={() => table.nextPage()}
                    >
                        Next <ChevronRight className="w-4 h-4" />
                    </Button>
                </div>
            </div>
        </Card>
    );
}