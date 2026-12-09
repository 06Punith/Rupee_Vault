import React from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
    ArrowRight,
    CheckCircle2,
    HelpCircle,
    Plug,
    Server,
    Sparkles,
} from 'lucide-react';
import { fetchPublicLanding, previewPublicRuleCheck, RulePreviewPayload } from '@/api';
import { OnboardingCheckoutModal } from '@/components/shared/OnboardingCheckoutModal';
import { DynamicIcon, RuleCheckAnimation, Stepper } from '@/components/shared/SharedComponents';
import { Button, Card, Switch } from '@/components/ui/Primitives';
import { MarketingLayout } from '@/pages/public/MarketingLayout';
import { usePublicStore } from '@/store';
import { formatINR } from '@/utils/currency';
import { Plan } from '@/types';

const MarketingPage: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <MarketingLayout>
        <main className="flex-1">{children}</main>
    </MarketingLayout>
);

const PageHeader: React.FC<{
    eyebrow: string;
    title: string;
    description: string;
}> = ({ eyebrow, title, description }) => (
    <section className="bg-header-gradient text-white py-14 sm:py-20 px-4 sm:px-6">
        <motion.div
            className="max-w-5xl mx-auto text-center"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35 }}
        >
            <span className="inline-block text-xs font-bold uppercase tracking-[0.18em] px-3 py-1 rounded-full bg-white/15">
                {eyebrow}
            </span>
            <h1 className="text-3xl sm:text-5xl font-extrabold leading-tight mt-5">{title}</h1>
            <p className="text-sm sm:text-base text-white/85 mt-4 max-w-3xl mx-auto leading-relaxed">{description}</p>
        </motion.div>
    </section>
);

const SectionHeading: React.FC<{ title: string; subtitle?: string }> = ({ title, subtitle }) => (
    <div className="text-center max-w-2xl mx-auto mb-10">
        <h2 className="text-2xl sm:text-3xl font-extrabold">{title}</h2>
        {subtitle && <p className="text-sm text-ink-secondary mt-2">{subtitle}</p>}
    </div>
);

const DemoLink: React.FC<{ label?: string }> = ({ label = 'Open Demo App' }) => (
    <Link to="/login">
        <Button className="bg-white text-brand-indigo hover:bg-slate-100">
            {label} <ArrowRight className="w-4 h-4" />
        </Button>
    </Link>
);

export const RulesPage: React.FC = () => {
    const landing = usePublicStore((s) => s.landing);
    const [blocked, setBlocked] = React.useState(false);
    const [preview, setPreview] = React.useState<RulePreviewPayload | null>(null);
    const [previewLoading, setPreviewLoading] = React.useState(false);

    React.useEffect(() => {
        if (landing?.previews.valid && !preview) {
            setPreview(landing.previews.valid);
        }
    }, [landing, preview]);

    const handleToggle = async () => {
        const nextBlocked = !blocked;
        setBlocked(nextBlocked);
        setPreviewLoading(true);
        try {
            const res = await previewPublicRuleCheck({ mode: nextBlocked ? 'blocked' : 'valid' });
            setPreview(res);
        } catch {
            // keep existing preview
        } finally {
            setPreviewLoading(false);
        }
    };

    const rules = landing?.marketing.rulesShowcase ?? [];

    return (
        <MarketingPage>
            <PageHeader
                eyebrow="4 Rules Dashboard"
                title="Four checks on every rupee, before it moves"
                description="See how WHO, WHERE, WHEN and TRIGGER are embedded in each e₹ allocation and vendor escrow."
            />

            <section className="py-14 px-4 sm:px-6 max-w-7xl mx-auto">
                <SectionHeading
                    title="Programmable guardrails"
                    subtitle="Deterministic checks run at settlement time, not during month-end reconciliation."
                />
                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
                    {rules.map((rule) => (
                        <Card key={rule.id} className="p-5 space-y-3">
                            <div className="w-11 h-11 rounded-card bg-surface-subtle flex items-center justify-center">
                                <DynamicIcon name={rule.iconName} className="w-6 h-6 text-brand-blue" />
                            </div>
                            <h3 className="text-lg font-extrabold">{rule.title}</h3>
                            <p className="text-sm text-ink-secondary leading-relaxed">{rule.description}</p>
                            <p className="text-[11px] font-mono text-ink-muted">{rule.sampleTag}</p>
                        </Card>
                    ))}
                </div>
            </section>

            <section className="py-14 px-4 sm:px-6 bg-surface border-y border-line-subtle">
                <div className="max-w-4xl mx-auto">
                    <SectionHeading
                        title="Live rule check"
                        subtitle="Evaluated live against active policies, allocations, and merchants in SQLite."
                    />
                    <Card className="p-6">
                        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-line-subtle">
                            <div>
                                <p className="text-xs font-bold uppercase tracking-wider text-ink-muted">Database rule evaluation</p>
                                <p className="text-sm font-bold mt-0.5">
                                    {preview
                                        ? `${preview.merchant.merchantName} • ${formatINR(preview.merchant.suggestedAmount)}`
                                        : 'Loading merchant rule check from SQLite…'}
                                </p>
                            </div>
                            <button
                                type="button"
                                disabled={previewLoading}
                                onClick={() => void handleToggle()}
                                className="text-xs font-semibold px-3 py-1.5 rounded-control bg-surface-subtle hover:bg-hover text-[var(--text-link)]"
                            >
                                {blocked ? 'Test Valid Merchant' : 'Test Blocked Merchant'}
                            </button>
                        </div>
                        <div className="mt-5">
                            {preview ? (
                                <RuleCheckAnimation results={preview.evaluation.ruleResults} />
                            ) : (
                                <p className="text-xs text-ink-muted py-6 text-center">Loading rule preview from SQLite…</p>
                            )}
                        </div>
                        {preview && (
                            <div className="mt-5 pt-4 border-t border-line-subtle flex flex-wrap items-center justify-between gap-3 text-xs">
                                <span className="font-mono text-ink-muted">Allocation: {preview.allocationId}</span>
                                <span className={`font-bold ${preview.evaluation.decision === 'declined' ? 'text-red-500' : 'text-emerald-600'}`}>
                                    {preview.evaluation.decision === 'declined'
                                        ? `DECLINED • ${preview.evaluation.reasonCode}`
                                        : 'AUTHORIZED • e₹ SETTLED'}
                                </span>
                            </div>
                        )}
                    </Card>
                </div>
            </section>

            <section className="py-12 px-4 sm:px-6 text-center">
                <p className="text-sm text-ink-secondary mb-5">Want to see the rules enforced inside the workspace?</p>
                <DemoLink label="Try the Rule Engine" />
            </section>
        </MarketingPage>
    );
};

export const WorkflowsPage: React.FC = () => {
    const landing = usePublicStore((s) => s.landing);
    const workflows = landing?.marketing.workflows ?? [];
    const controls = (landing?.marketing.highlights ?? []).filter((h) => h.section === 'built_in_controls');

    return (
        <MarketingPage>
            <PageHeader
                eyebrow="Workflows Dashboard"
                title="Two flows, one controlled e₹ ledger"
                description="Follow employee travel spend and vendor milestone escrow from policy creation through settlement."
            />

            <section className="py-14 px-4 sm:px-6 bg-surface border-y border-line-subtle">
                <div className="max-w-7xl mx-auto space-y-8">
                    <SectionHeading title="How the money moves" subtitle="Every step is role-gated and written to the audit log." />
                    <div className="grid lg:grid-cols-2 gap-6">
                        {workflows.map((wf) => (
                            <Card key={wf.id} className="p-6 space-y-5">
                                <div className="flex items-center gap-3">
                                    <div className="w-10 h-10 rounded-card bg-surface-subtle flex items-center justify-center">
                                        <DynamicIcon name={wf.iconName} className="w-5 h-5 text-brand-blue" />
                                    </div>
                                    <div>
                                        <h3 className="text-base font-bold">{wf.title}</h3>
                                        <p className="text-xs text-ink-muted">{wf.subtitle}</p>
                                    </div>
                                </div>
                                <Stepper steps={wf.steps} currentStep={wf.steps.length} />
                                <p className="text-xs text-ink-secondary leading-relaxed">{wf.summary}</p>
                            </Card>
                        ))}
                    </div>
                </div>
            </section>

            <section className="py-14 px-4 sm:px-6 max-w-7xl mx-auto">
                <SectionHeading title="Built-in controls" subtitle="Guardrails that keep each workflow auditable from end to end." />
                <div className="grid md:grid-cols-3 gap-5">
                    {controls.map((item) => (
                        <Card key={item.id} className="p-5 flex gap-3 items-start">
                            <div className="p-2 rounded-control bg-surface-subtle">
                                <DynamicIcon name={item.iconName} className="w-5 h-5 text-brand-blue" />
                            </div>
                            <div>
                                <h4 className="text-sm font-bold">{item.title}</h4>
                                <p className="text-xs text-ink-secondary mt-1">{item.description}</p>
                            </div>
                        </Card>
                    ))}
                </div>
                <div className="text-center mt-10">
                    <DemoLink label="Run Both Workflows" />
                </div>
            </section>
        </MarketingPage>
    );
};

export const ErpSyncPage: React.FC = () => {
    const landing = usePublicStore((s) => s.landing);
    const erpIntegrations = landing?.erpIntegrations ?? [];
    const compliance = (landing?.marketing.highlights ?? []).filter((h) => h.section === 'compliance');

    return (
        <MarketingPage>
            <PageHeader
                eyebrow="ERP Sync Dashboard"
                title="Connect treasury rules to the books you already use"
                description="Native connectors keep vouchers, reconciliations and cost centres aligned with every programmable e₹ movement."
            />

            <section className="py-14 px-4 sm:px-6 max-w-7xl mx-auto">
                <SectionHeading
                    title="Native Indian & enterprise integrations"
                    subtitle="Database-backed adapters with role-based approval before any ledger write."
                />
                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
                    {erpIntegrations.map((erp) => (
                        <Card key={erp.id} className="p-5 space-y-3">
                            <div className="w-10 h-10 rounded-card bg-surface-subtle flex items-center justify-center">
                                <Plug className="w-5 h-5 text-brand-blue" />
                            </div>
                            <h3 className="text-sm font-extrabold">{erp.name}</h3>
                            <p className="text-xs font-mono text-ink-muted">{erp.method}</p>
                            <p className="text-xs text-ink-secondary leading-relaxed">
                                {erp.fieldMappings.length} mapped ledger fields configured
                            </p>
                            <span className={`inline-flex items-center gap-1.5 text-[11px] font-bold ${erp.connected ? 'text-emerald-600' : 'text-ink-muted'}`}>
                                <CheckCircle2 className="w-3.5 h-3.5" /> {erp.connected ? 'Connected in database' : 'Available connector'}
                            </span>
                        </Card>
                    ))}
                </div>
            </section>

            <section className="py-14 px-4 sm:px-6 bg-surface border-y border-line-subtle">
                <div className="max-w-7xl mx-auto grid lg:grid-cols-3 gap-6">
                    {compliance.map((item) => (
                        <Card key={item.id} className="p-5 flex gap-3 items-start">
                            <div className="p-2 rounded-control bg-surface-subtle">
                                <DynamicIcon name={item.iconName} className="w-5 h-5 text-brand-blue" />
                            </div>
                            <div>
                                <h4 className="text-sm font-bold">{item.title}</h4>
                                <p className="text-xs text-ink-secondary mt-1">{item.description}</p>
                            </div>
                        </Card>
                    ))}
                </div>
            </section>

            <section className="py-12 px-4 sm:px-6 text-center">
                <p className="text-sm text-ink-secondary mb-5">Review connectors inside the workspace.</p>
                <DemoLink label="Open Integration Monitor" />
            </section>
        </MarketingPage>
    );
};

export const PricingPage: React.FC = () => {
    const landing = usePublicStore((s) => s.landing);
    const loading = usePublicStore((s) => s.loading);
    const [annual, setAnnual] = React.useState(false);
    const [deploymentId, setDeploymentId] = React.useState<'shared' | 'dedicated'>('shared');
    const [checkoutPlan, setCheckoutPlan] = React.useState<Plan | null>(null);

    React.useEffect(() => {
        if (!landing) {
            void fetchPublicLanding();
        }
    }, [landing]);

    const plans = landing?.plans ?? [];
    const deploymentTiers = landing?.deploymentTiers ?? [];
    const selectedTier = deploymentTiers.find((t) => t.id === deploymentId) ?? deploymentTiers[0];
    const priceMultiplier = selectedTier?.priceMultiplier ?? 1;
    const copy = landing?.marketing.copy ?? {};

    return (
        <MarketingPage>
            <PageHeader
                eyebrow="Pricing Dashboard"
                title="Simple plans for programmable treasury"
                description="Choose a monthly or annual workspace plan. Transaction fees apply only when an e₹ payment settles."
            />

            <section className="py-14 px-4 sm:px-6 bg-surface border-y border-line-subtle">
                <div className="max-w-7xl mx-auto">
                    <div className="flex flex-col items-center text-center mb-10">
                        <h2 className="text-2xl sm:text-3xl font-extrabold">Plans for Indian businesses</h2>
                        <div className="flex items-center gap-3 mt-4 text-sm font-medium">
                            <span>Monthly</span>
                            <Switch checked={annual} onChange={setAnnual} label="Toggle annual billing" />
                            <span>Annual</span>
                        </div>
                        {deploymentTiers.length > 1 && (
                            <div className="flex items-center gap-3 mt-3 text-sm font-medium">
                                <span>{deploymentTiers[0]?.label}</span>
                                <Switch
                                    checked={deploymentId === 'dedicated'}
                                    onChange={(checked) => setDeploymentId(checked ? 'dedicated' : 'shared')}
                                    label="Toggle dedicated server"
                                />
                                <span className="inline-flex items-center gap-1">
                                    <Server className="h-4 w-4" /> {deploymentTiers[1]?.badgeLabel || deploymentTiers[1]?.label}
                                </span>
                            </div>
                        )}
                    </div>

                    {loading && plans.length === 0 ? (
                        <p className="text-sm text-ink-muted text-center py-8">Loading plans from SQLite…</p>
                    ) : (
                        <div className="grid md:grid-cols-3 gap-6">
                            {plans.map((plan, idx) => {
                                const displayMonthly = Math.round(
                                    (annual ? Math.round(plan.annualPriceInr / 12) : plan.monthlyPriceInr) * priceMultiplier
                                );
                                return (
                                    <Card key={plan.id} className={`p-6 flex flex-col justify-between ${idx === 1 ? 'border-2 border-brand-blue' : ''}`}>
                                        <div>
                                            <div className="flex items-center justify-between gap-3">
                                                <h3 className="text-lg font-extrabold">{plan.name}</h3>
                                                <span className="text-xs px-2 py-0.5 rounded-full bg-surface-subtle whitespace-nowrap">
                                                    Up to {plan.maxUsers} users
                                                </span>
                                            </div>
                                            <p className="text-3xl font-extrabold mt-4 tabular-nums">
                                                {formatINR(displayMonthly)}
                                                <span className="text-sm font-normal text-ink-muted"> /month</span>
                                            </p>
                                            <p className="text-xs text-ink-muted mt-1">+ ₹{plan.perTxnFeeInr} per settled e₹ txn</p>
                                            {selectedTier && (
                                                <p
                                                    className={`mt-2 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                                                        selectedTier.id === 'dedicated'
                                                            ? 'bg-brand-blue/10 text-brand-blue'
                                                            : 'bg-surface-subtle text-ink-secondary'
                                                    }`}
                                                >
                                                    <Server className="h-3 w-3" />
                                                    {selectedTier.badgeLabel}
                                                </p>
                                            )}
                                            <ul className="mt-5 space-y-2 text-sm text-ink-secondary">
                                                {plan.features.map((feature) => (
                                                    <li key={feature} className="flex items-start gap-2">
                                                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" /> {feature}
                                                    </li>
                                                ))}
                                            </ul>
                                        </div>
                                        <div className="mt-6">
                                            <Button
                                                type="button"
                                                className="w-full"
                                                variant={idx === 1 ? 'primary' : 'secondary'}
                                                onClick={() => setCheckoutPlan(plan)}
                                            >
                                                Start {plan.name} Trial
                                            </Button>
                                        </div>
                                    </Card>
                                );
                            })}
                        </div>
                    )}
                </div>
            </section>

            <OnboardingCheckoutModal
                plan={checkoutPlan}
                billingCycle={annual ? 'annual' : 'monthly'}
                deployment={selectedTier?.id || 'shared'}
                deploymentTiers={deploymentTiers}
                settings={landing?.settings}
                onClose={() => setCheckoutPlan(null)}
            />

            <section className="py-12 px-4 sm:px-6 text-center">
                <div className="max-w-2xl mx-auto">
                    <Sparkles className="w-6 h-6 text-brand-blue mx-auto" />
                    <h2 className="text-lg font-extrabold mt-3">
                        {copy.sandboxSummaryTitle || 'Every plan includes the full workspace sandbox'}
                    </h2>
                    <p className="text-sm text-ink-secondary mt-2">
                        {copy.sandboxSummaryBody}
                    </p>
                    <div className="mt-5">
                        <DemoLink label="Preview the Workspace" />
                    </div>
                </div>
            </section>
        </MarketingPage>
    );
};

export const FaqPage: React.FC = () => {
    const landing = usePublicStore((s) => s.landing);
    const roadmap = landing?.marketing.roadmap ?? [];
    const faqs = landing?.marketing.faqs ?? [];

    return (
        <MarketingPage>
            <PageHeader
                eyebrow="FAQ Dashboard"
                title="Answers, limits and the product roadmap"
                description="Understand what the workspace proves today and what comes next on the regulated e₹ rails."
            />

            <section className="py-14 px-4 sm:px-6 max-w-7xl mx-auto grid lg:grid-cols-2 gap-10">
                <div>
                    <h2 className="text-2xl font-extrabold mb-5">Product roadmap</h2>
                    <div className="space-y-3">
                        {roadmap.map((item) => (
                            <Card key={item.id} className="p-4">
                                <p className="text-sm font-bold">{item.phase}</p>
                                <p className="text-xs text-ink-secondary mt-1">{item.description}</p>
                            </Card>
                        ))}
                    </div>
                </div>

                <div>
                    <h2 className="text-2xl font-extrabold mb-5">Frequently asked questions</h2>
                    <div className="space-y-3">
                        {faqs.map((item) => (
                            <Card key={item.id} className="p-4">
                                <details className="group">
                                    <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-sm font-bold">
                                        {item.question}
                                        <HelpCircle className="w-4 h-4 text-ink-muted shrink-0" />
                                    </summary>
                                    <p className="text-xs text-ink-secondary mt-3 leading-relaxed">{item.answer}</p>
                                </details>
                            </Card>
                        ))}
                    </div>
                </div>
            </section>

            <section className="py-12 px-4 sm:px-6 text-center bg-surface border-t border-line-subtle">
                <p className="text-sm text-ink-secondary mb-5">Still exploring? The workspace shows every answer in action.</p>
                <DemoLink />
            </section>
        </MarketingPage>
    );
};

export const CustomersPage: React.FC = () => {
    const landing = usePublicStore((s) => s.landing);
    const stats = landing?.marketing.stats ?? [];
    const testimonials = landing?.marketing.testimonials ?? [];
    const roles = landing?.roleDefinitions ?? [];

    return (
        <MarketingPage>
            <PageHeader
                eyebrow="Customers Dashboard"
                title="Built for finance, admin and vendor teams"
                description="See how teams use purpose-bound e₹ to stop out-of-policy spend before it leaves treasury."
            />

            <section className="py-14 px-4 sm:px-6 max-w-7xl mx-auto">
                <SectionHeading title="What teams get" subtitle="A controlled workspace backed by SQLite persistence." />
                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
                    {stats.map((s) => (
                        <Card key={s.label} className="p-6 text-center">
                            <p className="text-3xl font-extrabold text-brand-blue">{s.value}</p>
                            <p className="text-xs text-ink-secondary mt-2">{s.label}</p>
                        </Card>
                    ))}
                </div>
            </section>

            <section className="py-14 px-4 sm:px-6 bg-surface border-y border-line-subtle">
                <div className="max-w-7xl mx-auto">
                    <SectionHeading title="Trusted by finance teams across India" subtitle="Org admins, controllers and vendors running purpose-bound e₹." />
                    <div className="grid md:grid-cols-3 gap-5">
                        {testimonials.map((t) => (
                            <Card key={t.id} className="p-5 flex flex-col justify-between gap-5">
                                <p className="text-sm text-ink-secondary leading-relaxed">“{t.quote}”</p>
                                <div className="flex items-center gap-3">
                                    <div className="w-10 h-10 rounded-full bg-brand-gradient text-white flex items-center justify-center text-xs font-bold shrink-0">
                                        {t.initials}
                                    </div>
                                    <div>
                                        <p className="text-sm font-bold">{t.authorName}</p>
                                        <p className="text-xs text-ink-muted">
                                            {t.authorRole} · {t.companyName}
                                        </p>
                                    </div>
                                </div>
                            </Card>
                        ))}
                    </div>
                </div>
            </section>

            <section className="py-14 px-4 sm:px-6 max-w-7xl mx-auto">
                <SectionHeading title="Who uses Rupee Vault" subtitle="Different roles, one shared control plane." />
                <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-4">
                    {roles.map((r) => (
                        <Card key={r.role} className="p-4 text-center space-y-2">
                            <p className="text-sm font-bold">{r.label}</p>
                            <p className="text-xs text-ink-secondary">{r.description}</p>
                        </Card>
                    ))}
                </div>
                <div className="text-center mt-10">
                    <DemoLink label="Join the Workspace" />
                </div>
            </section>
        </MarketingPage>
    );
};
