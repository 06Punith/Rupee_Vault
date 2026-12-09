import React from 'react';
import {
    Area,
    AreaChart,
    Bar,
    BarChart,
    CartesianGrid,
    Cell,
    Legend,
    Pie,
    PieChart,
    ResponsiveContainer,
    Tooltip,
    XAxis,
    YAxis,
} from 'recharts';
import { formatINR } from '@/utils/currency';

const PALETTE = ['#106EBE', '#0FFCBE', '#0A4A7A', '#5EEAD4', '#7DC4F7'];

export const SpendAreaChart: React.FC<{
    data: Array<{ label: string; amount: number }>;
    height?: number;
}> = ({ data, height = 240 }) => (
    <div style={{ width: '100%', height }}>
        <ResponsiveContainer>
            <AreaChart data={data}>
                <defs>
                    <linearGradient id="rvAreaGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#106EBE" stopOpacity={0.38} />
                        <stop offset="95%" stopColor="#0FFCBE" stopOpacity={0.04} />
                    </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--text-muted)' }} />
                <YAxis tick={{ fontSize: 11, fill: 'var(--text-muted)' }} tickFormatter={(v) => `₹${v / 1000}k`} />
                <Tooltip
                    contentStyle={{
                        backgroundColor: 'var(--bg-surface-elevated)',
                        borderColor: 'var(--border-subtle)',
                        borderRadius: 8,
                        color: 'var(--text-primary)',
                    }}
                    formatter={(v: number) => [formatINR(v), 'Amount']}
                />
                <Area type="monotone" dataKey="amount" stroke="#106EBE" strokeWidth={2.5} fill="url(#rvAreaGrad)" />
            </AreaChart>
        </ResponsiveContainer>
    </div>
);

export const CategoryBarChart: React.FC<{
    data: Array<{ label: string; value: number }>;
    height?: number;
}> = ({ data, height = 240 }) => (
    <div style={{ width: '100%', height }}>
        <ResponsiveContainer>
            <BarChart data={data}>
                <defs>
                    <linearGradient id="rvBarGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#0A4A7A" />
                        <stop offset="100%" stopColor="#0FFCBE" />
                    </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--text-muted)' }} />
                <YAxis tick={{ fontSize: 11, fill: 'var(--text-muted)' }} />
                <Tooltip
                    contentStyle={{
                        backgroundColor: 'var(--bg-surface-elevated)',
                        borderColor: 'var(--border-subtle)',
                        borderRadius: 8,
                    }}
                />
                <Bar dataKey="value" fill="url(#rvBarGrad)" radius={[6, 6, 0, 0]} />
            </BarChart>
        </ResponsiveContainer>
    </div>
);

export const DistributionPieChart: React.FC<{
    data: Array<{ name: string; value: number }>;
    height?: number;
    valueType?: 'number' | 'currency';
}> = ({ data, height = 220, valueType = 'number' }) => (
    <div style={{ width: '100%', height }}>
        <ResponsiveContainer>
            <PieChart>
                <Pie data={data} dataKey="value" nameKey="name" innerRadius={52} outerRadius={82} paddingAngle={3}>
                    {data.map((_, i) => (
                        <Cell key={i} fill={PALETTE[i % PALETTE.length]} />
                    ))}
                </Pie>
                <Tooltip
                    contentStyle={{
                        backgroundColor: 'var(--bg-surface-elevated)',
                        borderColor: 'var(--border-subtle)',
                        borderRadius: 8,
                    }}
                    formatter={(v: number) => (valueType === 'currency' ? formatINR(v) : v)}
                />
            </PieChart>
        </ResponsiveContainer>
    </div>
);

export const CashflowTrendChart: React.FC<{
    data: Array<{ label: string; settled: number; blocked: number }>;
    height?: number;
}> = ({ data, height = 260 }) => (
    <div style={{ width: '100%', height }}>
        <ResponsiveContainer>
            <AreaChart data={data}>
                <defs>
                    <linearGradient id="rvSettledGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#106EBE" stopOpacity={0.35} />
                        <stop offset="95%" stopColor="#0FFCBE" stopOpacity={0.04} />
                    </linearGradient>
                    <linearGradient id="rvBlockedGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#ef4444" stopOpacity={0.28} />
                        <stop offset="95%" stopColor="#ef4444" stopOpacity={0.02} />
                    </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: 'var(--text-muted)' }} />
                <YAxis
                    tick={{ fontSize: 11, fill: 'var(--text-muted)' }}
                    tickFormatter={(v) => (v >= 1000 ? `₹${Math.round(v / 1000)}k` : `₹${v}`)}
                />
                <Tooltip
                    contentStyle={{
                        backgroundColor: 'var(--bg-surface-elevated)',
                        borderColor: 'var(--border-subtle)',
                        borderRadius: 8,
                        color: 'var(--text-primary)',
                    }}
                    formatter={(v: number, name: string) => [formatINR(v), name]}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Area
                    type="monotone"
                    dataKey="settled"
                    name="Settled (₹)"
                    stroke="#106EBE"
                    strokeWidth={2.5}
                    fill="url(#rvSettledGrad)"
                />
                <Area
                    type="monotone"
                    dataKey="blocked"
                    name="Rule-Blocked (₹)"
                    stroke="#ef4444"
                    strokeWidth={2}
                    fill="url(#rvBlockedGrad)"
                />
            </AreaChart>
        </ResponsiveContainer>
    </div>
);

export const PolicyComparisonBarChart: React.FC<{
    data: Array<{ fullName: string; shortName: string; budget: number; spent: number }>;
    height?: number;
}> = ({ data, height = 260 }) => (
    <div style={{ width: '100%', height }}>
        <ResponsiveContainer>
            <BarChart data={data} barGap={4}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border-subtle)" />
                <XAxis dataKey="shortName" tick={{ fontSize: 11, fill: 'var(--text-muted)' }} />
                <YAxis
                    tick={{ fontSize: 11, fill: 'var(--text-muted)' }}
                    tickFormatter={(v) => (v >= 1000 ? `₹${Math.round(v / 1000)}k` : `₹${v}`)}
                />
                <Tooltip
                    contentStyle={{
                        backgroundColor: 'var(--bg-surface-elevated)',
                        borderColor: 'var(--border-subtle)',
                        borderRadius: 8,
                        color: 'var(--text-primary)',
                    }}
                    labelFormatter={(_, payload) => payload?.[0]?.payload?.fullName || ''}
                    formatter={(v: number, name: string) => [formatINR(v), name]}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="budget" name="Budget Cap" fill="#5EEAD4" radius={[6, 6, 0, 0]} />
                <Bar dataKey="spent" name="Spent" fill="#106EBE" radius={[6, 6, 0, 0]} />
            </BarChart>
        </ResponsiveContainer>
    </div>
);