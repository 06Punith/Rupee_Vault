import React from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
    ArrowRight,
    CalendarClock,
    CheckCircle2,
    Handshake,
    HelpCircle,
    Moon,
    Server,
    Sparkles,
    Sun,
} from 'lucide-react';
import { fetchPublicLanding, previewPublicRuleCheck, RulePreviewPayload } from '@/api';
import { usePublicStore, useThemeStore } from '@/store';
import { Plan } from '@/types';
import { formatINR } from '@/utils/currency';
import { Button, Card } from '@/components/ui/Primitives';
import { BrandVaultIcon, DynamicIcon, RuleCheckAnimation, Stepper } from '@/components/shared/SharedComponents';
import { OnboardingCheckoutModal } from '@/components/shared/OnboardingCheckoutModal';

export const LandingPage: React.FC = () => {
    const { theme, toggleTheme } = useThemeStore();
    const landing = usePublicStore((s) => s.landing);
    const prefersReducedMotion = useReducedMotion();

    const [preview, setPreview] = React.useState<RulePreviewPayload | null>(null);
    const [annual, setAnnual] = React.useState(false);
    const [deploymentId, setDeploymentId] = React.useState<'shared' | 'dedicated'>('shared');
    const [checkoutPlan, setCheckoutPlan] = React.useState<Plan | null>(null);
    const [demoBlocked, setDemoBlocked] = React.useState(false);
    const [previewLoading, setPreviewLoading] = React.useState(false);
    const [hoveredNav, setHoveredNav] = React.useState<string | null>(null);
    const [activeNav, setActiveNav] = React.useState<string>('');

    const navLinks = landing?.marketing.navLinks ?? [];
    const plans = landing?.plans ?? [];
    const erpIntegrations = landing?.erpIntegrations ?? [];
    const deploymentTiers = landing?.deploymentTiers ?? [];
    const selectedTier = deploymentTiers.find((t) => t.id === deploymentId) ?? deploymentTiers[0];
    const priceMultiplier = selectedTier?.priceMultiplier ?? 1;
    const rulesShowcase = landing?.marketing.rulesShowcase ?? [];
    const workflows = landing?.marketing.workflows ?? [];
    const roleWorkflow = (landing?.marketing.highlights ?? []).filter((h) => h.section === 'role_workflow');
    const complianceHighlights = (landing?.marketing.highlights ?? []).filter((h) => h.section === 'compliance');
    const supportChannels = landing?.marketing.supportChannels ?? [];
    const partners = landing?.marketing.partners ?? [];
    const roadmap = landing?.marketing.roadmap ?? [];
    const faqs = (landing?.marketing.faqs ?? []).filter((f) => f.showOnLanding);
    const copy = landing?.marketing.copy ?? {};
    const brandName = landing?.settings.brandName || 'Rupee Vault';

    React.useEffect(() => {
        if (!navLinks.length) return;
        const sections = navLinks
            .map((link) => document.getElementById(link.landingHref.slice(1)))
            .filter((el): el is HTMLElement => Boolean(el));
        if (!sections.length) return;

        const onScroll = () => {
            const offset = 96;
            let current = '';
            for (const section of sections) {
                if (section.getBoundingClientRect().top - offset <= 0) {
                    current = `#${section.id}`;
                }
            }
            setActiveNav(current);
        };

        onScroll();
        window.addEventListener('scroll', onScroll, { passive: true });
        return () => window.removeEventListener('scroll', onScroll);
    }, [navLinks]);

    React.useEffect(() => {
        let active = true;
        fetchPublicLanding()
            .then((data) => {
                if (!active) return;
                setPreview(data.previews.valid);
            })
            .catch(() => {
                // handled gracefully
            });
        return () => {
            active = false;
        };
    }, []);

    const toggleRulePreview = async () => {
        const nextBlocked = !demoBlocked;
        setDemoBlocked(nextBlocked);
        setPreviewLoading(true);
        try {
            const res = await previewPublicRuleCheck({ mode: nextBlocked ? 'blocked' : 'valid' });
            setPreview(res);
        } catch {
            // keep current preview on error
        } finally {
            setPreviewLoading(false);
        }
    };

    return (
        <div className="landing-page min-h-screen bg-canvas text-ink-primary">
            {/* Sticky Navbar */}
            <header className="sticky top-0 z-40 backdrop-blur-md bg-surface/85 border-b border-line-subtle">
                <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
                    <Link to="/" className="flex items-center gap-2.5">
                        <BrandVaultIcon />
                        <span className="font-heading font-extrabold text-lg">{brandName}</span>
                    </Link>

                    <nav
                        className="hidden md:flex items-center gap-0.5 text-[13px] font-medium text-ink-secondary lg:gap-1 lg:text-sm"
                        onMouseLeave={() => setHoveredNav(null)}
                    >
                        {navLinks.map((link, index) => {
                            const tooltipId = `landing-nav-tooltip-${index}`;
                            const isHovered = hoveredNav === link.landingHref;
                            const isActive = activeNav === link.landingHref;
                            return (
                                <div key={link.id} className="relative">
                                    <a
                                        href={link.landingHref}
                                        aria-current={isActive ? 'location' : undefined}
                                        aria-describedby={isHovered ? tooltipId : undefined}
                                        onMouseEnter={() => setHoveredNav(link.landingHref)}
                                        onFocus={() => setHoveredNav(link.landingHref)}
                                        onBlur={() => setHoveredNav(null)}
                                        className={`relative block rounded-control px-2 py-2 transition-colors duration-150 lg:px-3 ${
                                            isActive ? 'text-brand-blue' : 'hover:text-ink-primary'
                                        }`}
                                    >
                                        {isActive && (
                                            <motion.span
                                                layoutId="nav-active-pill"
                                                className="absolute inset-0 rounded-control bg-brand-blue/10 ring-1 ring-brand-mint/40"
                                                transition={
                                                    prefersReducedMotion
                                                        ? { duration: 0 }
                                                        : { type: 'spring', stiffness: 420, damping: 32 }
                                                }
                                            />
                                        )}
                                        {isHovered && (
                                            <motion.span
                                                layoutId="nav-floating-pill"
                                                className="absolute inset-0 rounded-control bg-hover"
                                                transition={
                                                    prefersReducedMotion
                                                        ? { duration: 0 }
                                                        : { type: 'spring', stiffness: 420, damping: 32 }
                                                }
                                            />
                                        )}
                                        <motion.span
                                            className="relative z-10 inline-block"
                                            animate={
                                                prefersReducedMotion ? undefined : { y: isHovered ? -1.5 : 0 }
                                            }
                                            transition={{ type: 'spring', stiffness: 400, damping: 26 }}
                                        >
                                            {link.label}
                                        </motion.span>
                                    </a>
                                    <AnimatePresence>
                                        {isHovered && (
                                            <motion.span
                                                id={tooltipId}
                                                role="tooltip"
                                                initial={{ opacity: 0, y: -4 }}
                                                animate={{ opacity: 1, y: 0 }}
                                                exit={{ opacity: 0, y: -4 }}
                                                transition={{
                                                    duration: prefersReducedMotion ? 0 : 0.16,
                                                    ease: 'easeOut',
                                                }}
                                                style={{ x: '-50%' }}
                                                className="pointer-events-none absolute top-full left-1/2 z-50 mt-3 w-56 rounded-card border border-line-subtle bg-surface-elevated p-3 text-left text-xs font-normal leading-relaxed text-ink-secondary shadow-elevated"
                                            >
                                                <span className="mb-1 block text-[11px] font-bold tracking-wide text-ink-primary uppercase">
                                                    {link.label}
                                                </span>
                                                {link.description}
                                                <span className="absolute -top-1.5 left-1/2 h-3 w-3 -translate-x-1/2 rotate-45 border-t border-l border-line-subtle bg-surface-elevated" />
                                            </motion.span>
                                        )}
                                    </AnimatePresence>
                                </div>
                            );
                        })}
                    </nav>

                    <div className="flex items-center gap-2.5">
                        <button
                            type="button"
                            onClick={toggleTheme}
                            aria-label="Toggle theme"
                            className="p-2 rounded-control border border-line-subtle hover:bg-hover"
                        >
                            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                        </button>
                        <Link to="/login">
                            <Button variant="ghost" size="sm">Log in</Button>
                        </Link>
                        <Link to="/signup">
                            <Button size="sm">Launch Workspace</Button>
                        </Link>
                    </div>
                </div>
            </header>

            {/* Hero Section */}
            <section className="bg-header-gradient text-white py-16 sm:py-24 px-4 sm:px-6">
                <div className="max-w-7xl mx-auto grid lg:grid-cols-2 gap-12 items-center">
                    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }}>
                        {copy.heroEyebrow && (
                            <div className="flex flex-wrap items-center gap-2 mb-5">
                                <span className="text-xs px-2.5 py-1 rounded-full bg-white/10 ring-1 ring-brand-mint/40 font-medium">
                                    {copy.heroEyebrow}
                                </span>
                            </div>
                        )}
                        <h1 className="text-3xl sm:text-5xl font-extrabold leading-tight">
                            {copy.heroHeadlinePrefix || 'Release Digital Rupee funds'}{' '}
                            <span className="text-brand-mint">{copy.heroHeadlineHighlight || 'only'}</span>{' '}
                            {copy.heroHeadlineSuffix || 'for their intended purpose.'}
                        </h1>
                        <p className="text-base sm:text-lg text-white/85 mt-5 max-w-xl leading-relaxed">
                            {copy.heroSubheadline}
                        </p>
                        <div className="flex flex-wrap gap-3 mt-8">
                            <Link to="/login">
                                <Button size="lg" className="bg-white text-brand-indigo hover:bg-slate-100">
                                    Sign In to Workspace <ArrowRight className="w-4 h-4" />
                                </Button>
                            </Link>
                            <Link to="/signup">
                                <Button size="lg" variant="outline" className="border-white/40 text-white hover:bg-white/10">
                                    Launch Workspace
                                </Button>
                            </Link>
                        </div>
                    </motion.div>

                    {/* Database-Evaluated Live Rule Check */}
                    <Card className="p-5 sm:p-6 bg-surface text-ink-primary rounded-modal shadow-elevated !border-brand-blue/40">
                        <div className="flex items-center justify-between gap-2 pb-4 border-b border-line-subtle">
                            <div>
                                <p className="text-xs font-bold uppercase tracking-wider text-ink-muted">Live Rule Authorization Preview</p>
                                <p className="text-sm font-bold mt-0.5">
                                    {preview
                                        ? `Attempt: ${preview.merchant.merchantName} • ${formatINR(preview.merchant.suggestedAmount)}`
                                        : 'Evaluating rules against database…'}
                                </p>
                            </div>
                            <button
                                type="button"
                                disabled={previewLoading}
                                onClick={() => void toggleRulePreview()}
                                className="text-xs font-semibold px-2.5 py-1 rounded-control bg-surface-subtle hover:bg-hover text-[var(--text-link)]"
                            >
                                {demoBlocked ? 'Test Valid Merchant' : 'Test Blocked Merchant'}
                            </button>
                        </div>
                        <div className="mt-4">
                            {preview ? (
                                <RuleCheckAnimation results={preview.evaluation.ruleResults} />
                            ) : (
                                <p className="text-xs text-ink-muted py-6 text-center">Loading rule preview from SQLite…</p>
                            )}
                        </div>
                        {preview && (
                            <div className="mt-4 pt-3 border-t border-line-subtle flex items-center justify-between text-xs">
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

            {/* WHO / WHERE / WHEN / TRIGGER 4-Card Section */}
            <section id="rules" className="py-16 px-4 sm:px-6 max-w-7xl mx-auto">
                <div className="text-center max-w-2xl mx-auto mb-10">
                    <h2 className="text-2xl sm:text-3xl font-extrabold">Four Programmable Guardrails on Every Rupee</h2>
                    <p className="text-sm text-ink-secondary mt-2">
                        Every tagged allocation and vendor escrow embeds a cryptographic rules hash enforced before settlement.
                    </p>
                </div>
                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
                    {rulesShowcase.map((c) => (
                        <Card key={c.id} className="p-5 space-y-3">
                            <div className="w-11 h-11 rounded-card bg-surface-subtle flex items-center justify-center">
                                <DynamicIcon name={c.iconName} className="w-6 h-6 text-brand-blue" />
                            </div>
                            <h3 className="text-lg font-extrabold">{c.title}</h3>
                            <p className="text-sm text-ink-secondary leading-relaxed">{c.description}</p>
                        </Card>
                    ))}
                </div>
            </section>

            {/* How It Works: Two Stepper Diagrams */}
            <section id="workflows" className="py-16 px-4 sm:px-6 bg-surface border-y border-line-subtle">
                <div className="max-w-7xl mx-auto space-y-10">
                    <h2 className="text-2xl sm:text-3xl font-extrabold text-center">How {brandName} Works</h2>
                    <div className="grid lg:grid-cols-2 gap-6">
                        {workflows.map((wf, idx) => (
                            <Card key={wf.id} className="p-6 space-y-4">
                                <h3 className="text-base font-bold">
                                    {idx + 1}. {wf.title}
                                </h3>
                                <Stepper steps={wf.steps} currentStep={wf.steps.length} />
                                <p className="text-xs text-ink-secondary">{wf.summary}</p>
                            </Card>
                        ))}
                    </div>
                </div>
            </section>

            {/* Role-Based Security & ERP Strip */}
            <section id="erps" className="py-16 px-4 sm:px-6 max-w-7xl mx-auto space-y-12">
                <div>
                    <div className="max-w-2xl mb-12">
                        <p className="text-xs font-bold uppercase tracking-wider text-brand-blue mb-2">Role-based workflow</p>
                        <h2 className="text-2xl sm:text-3xl font-extrabold">Strict Segregation of Duties</h2>
                        <p className="text-sm text-ink-secondary mt-2 leading-relaxed">
                            From policy setup to compliant spend — clear ownership at every step.
                        </p>
                    </div>
                    <div className="grid grid-cols-1 lg:grid-cols-4">
                        {roleWorkflow.map((item, idx) => {
                            const isLast = idx === roleWorkflow.length - 1;
                            return (
                                <div key={item.id} className="relative flex gap-4 lg:flex-col lg:gap-0">
                                    <div className="flex flex-col items-center lg:mb-5 lg:w-full lg:flex-row">
                                        <div className="w-11 h-11 shrink-0 rounded-full bg-brand-mint text-brand-navy flex items-center justify-center text-base font-extrabold shadow-elevated ring-4 ring-brand-mint/20">
                                            {idx + 1}
                                        </div>
                                        {!isLast && (
                                            <>
                                                <div className="flex flex-1 flex-col items-center py-1 lg:hidden" aria-hidden="true">
                                                    <div className="w-px flex-1 bg-brand-blue/25" />
                                                    <ArrowRight className="w-4 h-4 text-brand-blue/70 rotate-90 my-0.5" />
                                                    <div className="w-px flex-1 bg-brand-blue/25" />
                                                </div>
                                                <div className="hidden lg:flex flex-1 items-center px-2" aria-hidden="true">
                                                    <div className="h-px flex-1 bg-brand-blue/25" />
                                                    <ArrowRight className="w-4 h-4 text-brand-blue/70 shrink-0" />
                                                </div>
                                            </>
                                        )}
                                    </div>
                                    <div className="min-w-0 pb-8 lg:pb-0 lg:pr-8">
                                        <p className="text-[11px] font-bold uppercase tracking-wider text-ink-muted mb-2">{item.roleLabel}</p>
                                        <h3 className="text-lg font-extrabold text-ink-primary leading-snug">{item.title}</h3>
                                        <p className="text-sm text-ink-secondary mt-2 leading-relaxed">{item.description}</p>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>

                <Card className="p-6 !border-brand-blue/40">
                    <h3 className="text-lg font-extrabold mb-4">Native Indian &amp; Enterprise ERP Integrations</h3>
                    <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                        {erpIntegrations.map((erp) => (
                            <div key={erp.id} className="p-3.5 rounded-card bg-surface-subtle border border-line-strong">
                                <p className="text-sm font-bold">{erp.name}</p>
                                <p className="text-xs text-ink-muted mt-1">{erp.method}</p>
                            </div>
                        ))}
                    </div>
                </Card>

                {/* Audit & Compliance */}
                <div className="grid md:grid-cols-3 gap-5">
                    {complianceHighlights.map((item) => (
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

            {/* Pricing */}
            <section id="pricing" className="py-16 px-4 sm:px-6 bg-surface border-y border-line-subtle">
                <div className="max-w-7xl mx-auto">
                    <div className="flex flex-col items-center text-center mb-10">
                        <h2 className="text-2xl sm:text-3xl font-extrabold">Simple Pricing for Indian Businesses</h2>
                        <p className="mt-2 max-w-2xl text-sm text-ink-secondary">
                            Choose your billing cycle and server deployment tier loaded directly from the database.
                        </p>

                        <div className="mt-6 grid w-full max-w-2xl gap-3 text-left sm:grid-cols-2">
                            <div className="rounded-card border border-line-strong bg-surface-subtle p-3">
                                <p className="flex items-center gap-1.5 px-1 pb-2 text-[11px] font-bold uppercase tracking-wider text-ink-muted">
                                    <CalendarClock className="h-3.5 w-3.5" /> Billing cycle
                                </p>
                                <div role="group" aria-label="Billing period" className="grid grid-cols-2 gap-2">
                                    <button
                                        type="button"
                                        aria-pressed={!annual}
                                        onClick={() => setAnnual(false)}
                                        className={`rounded-card border px-3 py-2 text-left transition-all duration-150 ${
                                            !annual
                                                ? 'border-brand-blue bg-brand-blue text-white shadow-sm'
                                                : 'border-line-strong bg-surface text-ink-primary hover:border-brand-blue/60'
                                        }`}
                                    >
                                        <span className="flex items-center justify-between gap-1">
                                            <span className="text-sm font-bold">Monthly</span>
                                            {!annual && <CheckCircle2 className="h-3.5 w-3.5" />}
                                        </span>
                                        <span className={`block text-[11px] ${!annual ? 'text-white/80' : 'text-ink-muted'}`}>
                                            Pay every month
                                        </span>
                                    </button>
                                    <button
                                        type="button"
                                        aria-pressed={annual}
                                        onClick={() => setAnnual(true)}
                                        className={`rounded-card border px-3 py-2 text-left transition-all duration-150 ${
                                            annual
                                                ? 'border-brand-blue bg-brand-blue text-white shadow-sm'
                                                : 'border-line-strong bg-surface text-ink-primary hover:border-brand-blue/60'
                                        }`}
                                    >
                                        <span className="flex items-center justify-between gap-1">
                                            <span className="text-sm font-bold">Annual</span>
                                            {annual && <CheckCircle2 className="h-3.5 w-3.5" />}
                                        </span>
                                        <span className={`block text-[11px] ${annual ? 'text-white/80' : 'text-ink-muted'}`}>
                                            Billed once a year
                                        </span>
                                    </button>
                                </div>
                            </div>

                            <div className="rounded-card border border-line-strong bg-surface-subtle p-3">
                                <p className="flex items-center gap-1.5 px-1 pb-2 text-[11px] font-bold uppercase tracking-wider text-ink-muted">
                                    <Server className="h-3.5 w-3.5" /> Server &amp; database
                                </p>
                                <div role="group" aria-label="Deployment type" className="grid grid-cols-2 gap-2">
                                    {deploymentTiers.map((tier) => {
                                        const active = selectedTier?.id === tier.id;
                                        return (
                                            <button
                                                key={tier.id}
                                                type="button"
                                                aria-pressed={active}
                                                onClick={() => setDeploymentId(tier.id)}
                                                className={`rounded-card border px-3 py-2 text-left transition-all duration-150 ${
                                                    active
                                                        ? 'border-brand-blue bg-brand-blue text-white shadow-sm'
                                                        : 'border-line-strong bg-surface text-ink-primary hover:border-brand-blue/60'
                                                }`}
                                            >
                                                <span className="flex items-center justify-between gap-1">
                                                    <span className="text-sm font-bold">{tier.label}</span>
                                                    {active && <CheckCircle2 className="h-3.5 w-3.5" />}
                                                </span>
                                                <span className={`block text-[11px] ${active ? 'text-white/80' : 'text-ink-muted'}`}>
                                                    {tier.shortDescription}
                                                </span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        </div>

                        {selectedTier && (
                            <p className="text-xs text-ink-muted mt-3 max-w-2xl">
                                {annual ? 'Billed once a year.' : 'Billed every month. Cancel anytime.'}{' '}
                                {selectedTier.detailText}
                            </p>
                        )}
                    </div>

                    <div className="grid md:grid-cols-3 gap-6">
                        {plans.map((plan) => {
                            const monthlyPrice = Math.round(plan.monthlyPriceInr * priceMultiplier);
                            const annualPrice = Math.round(plan.annualPriceInr * priceMultiplier);
                            return (
                                <Card
                                    key={plan.id}
                                    className="group p-6 flex flex-col justify-between border-2 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-elevated hover:!border-brand-blue"
                                >
                                    <div>
                                        <div className="flex items-center justify-between">
                                            <h3 className="text-lg font-extrabold">{plan.name}</h3>
                                            <span className="text-xs px-2 py-0.5 rounded-full bg-surface-subtle">Up to {plan.maxUsers} users</span>
                                        </div>
                                        <div className="mt-4">
                                            <p className="text-3xl font-extrabold tabular-nums">
                                                {formatINR(annual ? annualPrice : monthlyPrice)}
                                                <span className="text-sm font-normal text-ink-muted">
                                                    {' '}/{annual ? 'year' : 'month'}
                                                </span>
                                            </p>
                                            <p className="text-xs text-ink-muted mt-1">
                                                {annual
                                                    ? `${formatINR(Math.round(annualPrice / 12))}/month billed annually`
                                                    : 'Billed monthly'}
                                            </p>
                                        </div>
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
                                            {plan.features.map((f) => (
                                                <li key={f} className="flex items-center gap-2">
                                                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" /> {f}
                                                </li>
                                            ))}
                                        </ul>
                                    </div>
                                    <Button
                                        className="mt-6 w-full"
                                        variant="primary"
                                        onClick={() => setCheckoutPlan(plan)}
                                    >
                                        Start {plan.name} Trial
                                    </Button>
                                </Card>
                            );
                        })}
                    </div>
                </div>
            </section>

            {/* Customer Hub */}
            <section id="customer-hub" className="py-16 px-4 sm:px-6 max-w-7xl mx-auto">
                <div className="text-center max-w-2xl mx-auto mb-10">
                    <p className="text-xs font-bold uppercase tracking-wider text-brand-blue mb-2">Customer Hub</p>
                    <h2 className="text-2xl sm:text-3xl font-extrabold">We're here to help</h2>
                    <p className="text-sm text-ink-secondary mt-2">
                        Reach our support team, manage your subscription, or find answers — all in one place.
                    </p>
                </div>

                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
                    {supportChannels.map((item) => {
                        const content = (
                            <>
                                <div className="flex items-start justify-between gap-3">
                                    <div className="w-11 h-11 rounded-card bg-surface-subtle flex items-center justify-center shrink-0">
                                        <DynamicIcon name={item.iconName} className="w-5 h-5 text-brand-blue" />
                                    </div>
                                    <ArrowRight className="w-4 h-4 text-ink-muted mt-1 shrink-0 transition-transform group-hover:translate-x-1" />
                                </div>
                                <div>
                                    <h3 className="text-base font-bold text-ink-primary">{item.title}</h3>
                                    <p className="text-sm text-ink-secondary mt-1 leading-relaxed">{item.description}</p>
                                </div>
                                <p className="text-sm font-semibold text-[var(--text-link)] mt-auto">{item.actionLabel}</p>
                            </>
                        );

                        const cardClass =
                            'group p-5 flex flex-col gap-4 !border-brand-blue/45 dark:!border-brand-blue/60 transition-all duration-200 hover:-translate-y-0.5 hover:!border-brand-blue hover:shadow-elevated';

                        if (item.isExternal) {
                            return (
                                <a
                                    key={item.id}
                                    href={item.href}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="block rounded-modal focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
                                >
                                    <Card className={`${cardClass} h-full`}>{content}</Card>
                                </a>
                            );
                        }

                        if (item.href.startsWith('#') || item.href.startsWith('tel:') || item.href.startsWith('mailto:')) {
                            return (
                                <a
                                    key={item.id}
                                    href={item.href}
                                    className="block rounded-modal focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
                                >
                                    <Card className={`${cardClass} h-full`}>{content}</Card>
                                </a>
                            );
                        }

                        return (
                            <Link
                                key={item.id}
                                to={item.href}
                                className="block rounded-modal focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-blue"
                            >
                                <Card className={`${cardClass} h-full`}>{content}</Card>
                            </Link>
                        );
                    })}
                </div>
            </section>

            {/* Partners */}
            <section id="partners" className="py-16 px-4 sm:px-6 bg-surface border-y border-line-subtle">
                <div className="max-w-7xl mx-auto">
                    <div className="max-w-2xl mb-10">
                        <p className="text-xs font-bold uppercase tracking-wider text-brand-blue mb-2">Partners</p>
                        <h2 className="text-2xl sm:text-3xl font-extrabold">Find a partner for {brandName}</h2>
                        <p className="text-sm text-ink-secondary mt-2 leading-relaxed">
                            Collaborate with trusted partners to tailor {brandName} to your business, integrate it with your
                            workflows, and scale with confidence.
                        </p>
                    </div>

                    <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
                        {partners.map((partner) => (
                            <Card key={partner.id} className="p-6 flex flex-col gap-4">
                                <div className="flex items-center gap-4">
                                    <div className="w-12 h-12 rounded-card bg-brand-gradient text-white flex items-center justify-center font-heading font-extrabold text-sm shrink-0">
                                        {partner.initials}
                                    </div>
                                    <div>
                                        <p className="text-xs font-semibold uppercase tracking-wide text-ink-muted">{partner.roleLabel}</p>
                                        <h3 className="text-lg font-extrabold text-ink-primary leading-tight">{partner.name}</h3>
                                    </div>
                                </div>
                                <p className="text-sm text-ink-secondary leading-relaxed">{partner.description}</p>
                                <div className="pt-2 mt-auto">
                                    <span className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--text-link)]">
                                        <Handshake className="w-4 h-4" /> Partner
                                    </span>
                                </div>
                            </Card>
                        ))}
                    </div>
                </div>
            </section>

            {/* Roadmap & FAQ */}
            <section id="faq" className="py-16 px-4 sm:px-6 bg-surface border-y border-line-subtle">
                <div className="max-w-7xl mx-auto grid lg:grid-cols-2 gap-10">
                    <div>
                        <h2 className="text-2xl font-extrabold mb-5">Product Roadmap</h2>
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
                        <div className="flex items-center gap-2 mb-5">
                            <HelpCircle className="w-5 h-5 text-brand-blue" />
                            <h2 className="text-2xl font-extrabold">Frequently Asked Questions</h2>
                        </div>
                        <div className="space-y-3">
                            {faqs.map((faq) => (
                                <Card key={faq.id} className="p-4">
                                    <p className="text-sm font-bold">{faq.question}</p>
                                    <p className="text-xs text-ink-secondary mt-1 leading-relaxed">{faq.answer}</p>
                                </Card>
                            ))}
                        </div>
                    </div>
                </div>
            </section>

            {/* Footer CTA */}
            <footer className="bg-footer-gradient text-white py-12 px-4 sm:px-6 border-t-2 border-brand-mint/70">
                <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-6">
                    <div>
                        <div className="flex items-center gap-2 font-heading font-extrabold text-xl">
                            <Sparkles className="w-5 h-5" /> {copy.footerCtaTitle || 'Ready to test programmable e₹?'}
                        </div>
                        <p className="text-sm text-white/80 mt-1">
                            {copy.footerCtaSubtitle || 'Sign in or launch a workspace backed by SQLite persistence.'}
                        </p>
                    </div>
                    <div className="flex gap-3">
                        <Link to="/login"><Button className="bg-white text-brand-indigo hover:bg-slate-100">Open App Login</Button></Link>
                    </div>
                </div>
            </footer>

            <OnboardingCheckoutModal
                plan={checkoutPlan}
                billingCycle={annual ? 'annual' : 'monthly'}
                deployment={selectedTier?.id || 'shared'}
                deploymentTiers={deploymentTiers}
                settings={landing?.settings}
                onClose={() => setCheckoutPlan(null)}
            />
        </div>
    );
};
