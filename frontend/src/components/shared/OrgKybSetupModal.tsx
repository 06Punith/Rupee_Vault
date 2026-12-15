import React from 'react';
import { Building2, CreditCard, KeyRound } from 'lucide-react';
import { setupOrgKybWallet } from '@/api';
import { useAuthStore, useDbStore, useToastStore } from '@/store';
import { Button, Input, Modal } from '@/components/ui/Primitives';

export const OrgKybSetupModal: React.FC<{
    open: boolean;
    onClose: () => void;
    required?: boolean;
    onCompleted?: () => void;
}> = ({ open, onClose, required = false, onCompleted }) => {
    const { orgs } = useDbStore();
    const activeOrgId = useAuthStore((s) => s.activeOrgId);
    const pushToast = useToastStore((s) => s.pushToast);
    const org = orgs.find((o) => o.id === activeOrgId);
    const [step, setStep] = React.useState(0);
    const [saving, setSaving] = React.useState(false);
    const [form, setForm] = React.useState({
        pan: '',
        cin: '',
        signatoryName: '',
        bankAccountHolderName: '',
        bankName: '',
        bankAccountNumber: '',
        bankIfsc: '',
        pin: '',
        confirmPin: '',
    });

    React.useEffect(() => {
        if (!open) return;
        setStep(0);
        setForm({
            pan: org?.kybPan || '',
            cin: org?.kybCin || '',
            signatoryName: org?.kybSignatoryName || '',
            bankAccountHolderName: org?.bankAccountHolderName || '',
            bankName: org?.bankName || '',
            bankAccountNumber: '',
            bankIfsc: org?.bankIfsc || '',
            pin: '',
            confirmPin: '',
        });
    }, [open, org]);

    const update = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

    const validateStep = (): boolean => {
        if (step === 0) {
            if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(form.pan.trim().toUpperCase())) {
                pushToast({ title: 'Invalid PAN', description: 'Enter a valid 10-character PAN.', variant: 'error' });
                return false;
            }
            if (!form.signatoryName.trim()) {
                pushToast({ title: 'Signatory Required', variant: 'error' });
                return false;
            }
        }
        if (step === 1) {
            if (!form.bankAccountHolderName.trim() || !form.bankName.trim()) {
                pushToast({ title: 'Bank Details Required', variant: 'error' });
                return false;
            }
            if (!/^\d{8,18}$/.test(form.bankAccountNumber.replace(/\s+/g, ''))) {
                pushToast({ title: 'Invalid Account Number', description: 'Enter 8-18 digits.', variant: 'error' });
                return false;
            }
            if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(form.bankIfsc.trim().toUpperCase())) {
                pushToast({ title: 'Invalid IFSC', variant: 'error' });
                return false;
            }
        }
        if (step === 2) {
            if (!/^\d{4,6}$/.test(form.pin)) {
                pushToast({ title: 'Invalid PIN', description: 'Use 4-6 digits.', variant: 'error' });
                return false;
            }
            if (form.pin !== form.confirmPin) {
                pushToast({ title: 'PIN Mismatch', variant: 'error' });
                return false;
            }
        }
        return true;
    };

    const submit = async () => {
        if (!validateStep()) return;
        setSaving(true);
        try {
            await setupOrgKybWallet({
                pan: form.pan.trim().toUpperCase(),
                cin: form.cin.trim().toUpperCase() || undefined,
                signatoryName: form.signatoryName.trim(),
                bankAccountHolderName: form.bankAccountHolderName.trim(),
                bankName: form.bankName.trim(),
                bankAccountNumber: form.bankAccountNumber.replace(/\s+/g, ''),
                bankIfsc: form.bankIfsc.trim().toUpperCase(),
                pin: form.pin,
                confirmPin: form.confirmPin,
            });
            pushToast({
                title: 'KYB & Treasury Wallet Ready',
                description: 'Bank account linked and Master Treasury wallet created with ₹0 balance.',
                variant: 'success',
            });
            onCompleted?.();
            onClose();
        } catch (e: any) {
            pushToast({ title: 'Setup Failed', description: e?.message || 'Unable to complete KYB setup.', variant: 'error' });
        } finally {
            setSaving(false);
        }
    };

    const steps = [
        { label: 'KYB Details', icon: Building2 },
        { label: 'Bank Account', icon: CreditCard },
        { label: 'Wallet PIN', icon: KeyRound },
    ];

    return (
        <Modal open={open} onClose={onClose} title="Complete KYB & Add Bank Account" subtitle="Verify your organisation and create the PIN-protected Master Treasury wallet." maxWidth="max-w-2xl">
            <div className="space-y-5">
                <div className="grid grid-cols-3 gap-2">
                    {steps.map((s, i) => {
                        const Icon = s.icon;
                        return (
                            <button
                                key={s.label}
                                type="button"
                                onClick={() => i < step && setStep(i)}
                                className={`rounded-control border p-2.5 text-left text-xs font-semibold ${i === step ? 'border-brand-blue bg-brand-blue/10 text-ink-primary' : i < step ? 'border-line-strong bg-surface text-ink-secondary' : 'border-line-subtle bg-surface-subtle text-ink-muted'}`}
                            >
                                <Icon className="mb-1 h-4 w-4" />
                                {i + 1}. {s.label}
                            </button>
                        );
                    })}
                </div>

                {step === 0 && (
                    <div className="space-y-3">
                        <Input label="Organisation PAN *" value={form.pan} maxLength={10} onChange={(e) => update({ pan: e.target.value.toUpperCase() })} placeholder="ABCDE1234F" />
                        <Input label="CIN (optional)" value={form.cin} maxLength={21} onChange={(e) => update({ cin: e.target.value.toUpperCase() })} placeholder="U12345MH2020PTC123456" />
                        <Input label="Authorised Signatory *" value={form.signatoryName} onChange={(e) => update({ signatoryName: e.target.value })} placeholder="Full legal name" />
                    </div>
                )}

                {step === 1 && (
                    <div className="space-y-3">
                        <Input label="Account Holder Name *" value={form.bankAccountHolderName} onChange={(e) => update({ bankAccountHolderName: e.target.value })} />
                        <Input label="Bank Name *" value={form.bankName} onChange={(e) => update({ bankName: e.target.value })} placeholder="HDFC Bank" />
                        <div className="grid sm:grid-cols-2 gap-3">
                            <Input label="Account Number *" value={form.bankAccountNumber} inputMode="numeric" onChange={(e) => update({ bankAccountNumber: e.target.value.replace(/[^\d\s]/g, '') })} placeholder="8-18 digits" />
                            <Input label="IFSC *" value={form.bankIfsc} maxLength={11} onChange={(e) => update({ bankIfsc: e.target.value.toUpperCase() })} placeholder="HDFC0000001" />
                        </div>
                        <div className="rounded-control bg-surface-subtle p-3 text-[11px] text-ink-muted">
                            Only a masked account reference is shown after setup. No bank balance is requested, stored or displayed.
                        </div>
                    </div>
                )}

                {step === 2 && (
                    <div className="space-y-3">
                        <div className="grid sm:grid-cols-2 gap-3">
                            <Input label="4-6 Digit PIN *" type="password" inputMode="numeric" maxLength={6} value={form.pin} onChange={(e) => update({ pin: e.target.value.replace(/\D/g, '') })} />
                            <Input label="Confirm PIN *" type="password" inputMode="numeric" maxLength={6} value={form.confirmPin} onChange={(e) => update({ confirmPin: e.target.value.replace(/\D/g, '') })} />
                        </div>
                        <div className="rounded-control bg-surface-subtle p-3 text-xs text-ink-secondary">
                            Creates <strong>ORG_POOL</strong> at ₹0 and a companion <strong>ESCROW_POOL</strong>. The PIN is stored as a one-way scrypt hash.
                        </div>
                    </div>
                )}

                <div className="flex justify-between gap-2">
                    {(!required || step > 0) && (
                        <Button variant="secondary" onClick={() => (step === 0 ? onClose() : setStep(step - 1))}>
                            {step === 0 ? 'Cancel' : 'Back'}
                        </Button>
                    )}
                    {step < 2 ? (
                        <Button className="ml-auto" onClick={() => validateStep() && setStep(step + 1)}>Continue</Button>
                    ) : (
                        <Button className="ml-auto" loading={saving} onClick={() => void submit()}>
                            Create Treasury Wallet
                        </Button>
                    )}
                </div>
            </div>
        </Modal>
    );
};
