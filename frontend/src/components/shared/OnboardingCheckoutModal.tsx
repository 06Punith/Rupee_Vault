import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { createOnboardingOrder, verifyOnboardingPayment } from '@/api';
import { useToastStore } from '@/store';
import { DeploymentTier, Plan, PlatformSettings } from '@/types';
import { formatINR } from '@/utils/currency';
import { ensureRazorpayLoaded } from '@/utils/razorpay';
import { Button, Input, Modal } from '@/components/ui/Primitives';

export interface OnboardingCheckoutModalProps {
    plan: Plan | null;
    billingCycle: 'monthly' | 'annual';
    deployment?: 'shared' | 'dedicated';
    deploymentTiers?: DeploymentTier[];
    settings?: PlatformSettings;
    onClose: () => void;
}

export const OnboardingCheckoutModal: React.FC<OnboardingCheckoutModalProps> = ({
    plan,
    billingCycle,
    deployment = 'shared',
    deploymentTiers = [],
    settings,
    onClose,
}) => {
    const navigate = useNavigate();
    const pushToast = useToastStore((s) => s.pushToast);

    const [companyName, setCompanyName] = React.useState('');
    const [gstin, setGstin] = React.useState('');
    const [industry, setIndustry] = React.useState('');
    const [city, setCity] = React.useState('');
    const [adminName, setAdminName] = React.useState('');
    const [adminEmail, setAdminEmail] = React.useState('');
    const [adminPassword, setAdminPassword] = React.useState('');
    const [submitting, setSubmitting] = React.useState(false);

    if (!plan) return null;

    const selectedTier = deploymentTiers.find((t) => t.id === deployment);
    const priceMultiplier = selectedTier?.priceMultiplier ?? 1;
    const basePlanPrice = billingCycle === 'annual' ? plan.annualPriceInr : plan.monthlyPriceInr;
    const totalInr = Math.round(basePlanPrice * priceMultiplier);
    const brandName = settings?.brandName || 'Rupee Vault';
    const themeColor = settings?.razorpayThemeColor || '#106EBE';
    const locale = settings?.locale || 'en-IN';
    const testMode = settings?.testMode ?? true;

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!companyName.trim() || !adminName.trim() || !adminEmail.trim() || !adminPassword.trim()) {
            pushToast({
                title: 'Missing Details',
                description: 'Please enter company name, admin name, work email, and password.',
                variant: 'error',
            });
            return;
        }

        setSubmitting(true);
        try {
            await ensureRazorpayLoaded();
            if (!window.Razorpay) {
                throw new Error('Razorpay Checkout is unavailable in this browser.');
            }

            const order = await createOnboardingOrder({
                planId: plan.id,
                billingCycle,
                deployment: selectedTier?.id || deployment,
                companyName: companyName.trim(),
                gstin: gstin.trim() || undefined,
                industry: industry.trim() || undefined,
                city: city.trim() || undefined,
                adminName: adminName.trim(),
                adminEmail: adminEmail.trim(),
                adminPassword,
            });

            const rzp = new window.Razorpay({
                key: order.keyId,
                amount: order.amount,
                currency: order.currency,
                name: brandName,
                description: `${plan.name} Plan (${billingCycle === 'annual' ? 'Annual' : 'Monthly'}${selectedTier ? ` • ${selectedTier.label}` : ''})`,
                order_id: order.orderId,
                prefill: {
                    name: adminName.trim(),
                    email: adminEmail.trim(),
                },
                notes: {
                    orgId: order.orgId,
                    planId: order.planId,
                    billingCycle,
                    deployment: selectedTier?.id || deployment,
                },
                theme: {
                    color: themeColor,
                },
                modal: {
                    ondismiss: () => {
                        setSubmitting(false);
                    },
                },
                handler: async (response) => {
                    try {
                        const verified = await verifyOnboardingPayment({
                            razorpay_order_id: response.razorpay_order_id,
                            razorpay_payment_id: response.razorpay_payment_id,
                            razorpay_signature: response.razorpay_signature,
                        });
                        pushToast({
                            title: 'Workspace Activated',
                            description: `${verified.org.name} & ORG_POOL Treasury Wallet provisioned.`,
                            variant: 'success',
                        });
                        onClose();
                        navigate(verified.redirectUrl);
                    } catch (err: any) {
                        pushToast({
                            title: 'Payment Verification Failed',
                            description: err?.message || 'Could not verify Razorpay payment signature.',
                            variant: 'error',
                        });
                    } finally {
                        setSubmitting(false);
                    }
                },
            });

            rzp.on('payment.failed', (resp: any) => {
                setSubmitting(false);
                pushToast({
                    title: 'Payment Failed',
                    description: resp?.error?.description || 'Razorpay payment could not be completed.',
                    variant: 'error',
                });
            });

            rzp.open();
        } catch (err: any) {
            setSubmitting(false);
            pushToast({
                title: 'Checkout Initialization Failed',
                description: err?.message || 'Unable to start Razorpay checkout.',
                variant: 'error',
            });
        }
    };

    return (
        <Modal
            open={Boolean(plan)}
            onClose={() => {
                if (!submitting) onClose();
            }}
            title={`Launch ${plan.name} Workspace`}
            subtitle={`${billingCycle === 'annual' ? 'Annual billing' : 'Monthly billing'}${selectedTier ? ` • ${selectedTier.badgeLabel}` : ''} • Up to ${plan.maxUsers.toLocaleString(locale)} users`}
        >
            <form onSubmit={handleSubmit} className="space-y-4">
                <div className="p-3.5 rounded-card bg-surface-subtle border border-line-subtle flex items-center justify-between gap-3">
                    <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-ink-muted">Server-Verified Plan</p>
                        <p className="text-sm font-extrabold mt-0.5">
                            {plan.name} • {billingCycle === 'annual' ? 'Annual' : 'Monthly'}
                            {selectedTier ? ` • ${selectedTier.label}` : ''}
                        </p>
                    </div>
                    <div className="text-right">
                        <p className="text-lg font-extrabold tabular-nums">{formatINR(totalInr)}</p>
                        <p className="text-[11px] text-ink-muted">
                            {billingCycle === 'annual' ? 'per year' : 'per month'}
                        </p>
                    </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-3">
                    <div className="sm:col-span-2">
                        <Input
                            label="Company / Organisation Name"
                            value={companyName}
                            onChange={(e) => setCompanyName(e.target.value)}
                            placeholder="Legal company name"
                            required
                        />
                    </div>
                    <Input
                        label="GSTIN (Optional)"
                        value={gstin}
                        onChange={(e) => setGstin(e.target.value)}
                        placeholder={settings?.defaultGstinPlaceholder || '15-character GSTIN'}
                    />
                    <Input
                        label="City (Optional)"
                        value={city}
                        onChange={(e) => setCity(e.target.value)}
                        placeholder={settings?.defaultCity || 'Headquarters city'}
                    />
                    <div className="sm:col-span-2">
                        <Input
                            label="Industry (Optional)"
                            value={industry}
                            onChange={(e) => setIndustry(e.target.value)}
                            placeholder={settings?.defaultIndustry || 'Industry sector'}
                        />
                    </div>
                </div>

                <div className="pt-2 border-t border-line-subtle grid sm:grid-cols-2 gap-3">
                    <Input
                        label="Admin Full Name"
                        value={adminName}
                        onChange={(e) => setAdminName(e.target.value)}
                        placeholder="Full name"
                        required
                    />
                    <Input
                        label="Admin Work Email"
                        type="email"
                        value={adminEmail}
                        onChange={(e) => setAdminEmail(e.target.value)}
                        placeholder="admin@company.in"
                        required
                    />
                    <div className="sm:col-span-2">
                        <Input
                            label="Admin Password"
                            type="password"
                            value={adminPassword}
                            onChange={(e) => setAdminPassword(e.target.value)}
                            placeholder="Create a strong password"
                            required
                        />
                    </div>
                </div>

                <div className="flex items-center justify-between gap-3 pt-2">
                    <span className="inline-flex items-center gap-1.5 text-xs text-ink-muted">
                        <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                        {testMode ? 'Razorpay Test Mode • Provisions ORG_POOL wallet' : 'Razorpay Checkout • Provisions ORG_POOL wallet'}
                    </span>
                    <div className="flex gap-2">
                        <Button type="button" variant="secondary" onClick={onClose} disabled={submitting}>
                            Cancel
                        </Button>
                        <Button type="submit" loading={submitting}>
                            Pay {formatINR(totalInr)} &amp; Activate
                        </Button>
                    </div>
                </div>
            </form>
        </Modal>
    );
};
