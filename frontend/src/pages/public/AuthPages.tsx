import React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, ShieldAlert, ShieldCheck } from 'lucide-react';
import {
    fetchPublicAuthOptions,
    loginWithApi,
    requestLoginOtp,
    requestPasswordReset,
    signupOrg,
    superAdminLoginWithApi,
    superAdminRequestOtp,
} from '@/api';
import { getRoleDefaultHome } from '@/routes/routeConfig';
import { useAuthStore, useDbStore, useToastStore } from '@/store';
import { Plan, PlatformSettings, RoleDefinition } from '@/types';
import { formatINR } from '@/utils/currency';
import { Button, Card, Input } from '@/components/ui/Primitives';
import { BrandVaultIcon, Stepper } from '@/components/shared/SharedComponents';

export const LoginPage: React.FC = () => {
    const navigate = useNavigate();
    const { isAuthenticated } = useAuthStore();
    const pushToast = useToastStore((s) => s.pushToast);

    const [roleDefinitions, setRoleDefinitions] = React.useState<RoleDefinition[]>([]);
    const [settings, setSettings] = React.useState<PlatformSettings | null>(null);

    const [step, setStep] = React.useState<'creds' | 'otp'>('creds');
    const [email, setEmail] = React.useState('');
    const [password, setPassword] = React.useState('');
    const [otp, setOtp] = React.useState('');
    const [challengeId, setChallengeId] = React.useState('');
    const [maskedEmail, setMaskedEmail] = React.useState('');
    const [submitting, setSubmitting] = React.useState(false);

    React.useEffect(() => {
        let active = true;
        fetchPublicAuthOptions()
            .then((data) => {
                if (!active) return;
                setRoleDefinitions(data.roleDefinitions || []);
                setSettings(data.settings || null);
            })
            .catch((err: any) => {
                if (active) {
                    pushToast({
                        title: 'Unable to Load Sign-in Options',
                        description: err?.message || 'Check backend database connection.',
                        variant: 'error',
                    });
                }
            });
        return () => {
            active = false;
        };
    }, [pushToast]);

    const otpLength = settings?.otpLength || 6;

    const handleLogin = async (e: React.FormEvent) => {
        e.preventDefault();
        if (step === 'creds') {
            if (!email.trim() || !password.trim()) {
                pushToast({ title: 'Missing Credentials', description: 'Enter work email or employee username and password.', variant: 'error' });
                return;
            }
            setSubmitting(true);
            try {
                const res = await requestLoginOtp({ email: email.trim(), password });
                setChallengeId(res.data.challengeId);
                setMaskedEmail(res.data.maskedEmail || '');
                setStep('otp');
            } catch (err: any) {
                pushToast({ title: 'Authentication Failed', description: err?.message || 'Invalid credentials.', variant: 'error' });
            } finally {
                setSubmitting(false);
            }
            return;
        }
        const otpRegex = new RegExp(`^\\d{${otpLength}}$`);
        if (!otpRegex.test(otp.trim())) {
            pushToast({ title: 'Invalid OTP', description: `Enter the ${otpLength}-digit OTP issued for your login.`, variant: 'error' });
            return;
        }
        setSubmitting(true);
        try {
            const res = await loginWithApi({
                email: email.trim(),
                password,
                otp: otp.trim(),
                challengeId,
            });
            const fallbackHome = getRoleDefaultHome(
                res.data.user.role,
                roleDefinitions.length ? roleDefinitions : useDbStore.getState().referenceData.roleDefinitions
            );
            navigate(res.data.redirectUrl || fallbackHome);
        } catch (err: any) {
            pushToast({ title: 'Sign In Failed', description: err?.message || 'Unable to sign in.', variant: 'error' });
        } finally {
            setSubmitting(false);
        }
    };

    const handleBack = () => {
        if (step === 'otp') {
            setStep('creds');
            setOtp('');
            return;
        }
        if (isAuthenticated && window.history.length > 1) {
            navigate(-1);
        } else {
            navigate('/');
        }
    };

    return (
        <div className="min-h-screen bg-canvas flex items-center justify-center p-4">
            <Card className="w-full max-w-md p-6 space-y-5">
                <div className="flex items-center justify-between">
                    <Link to="/" className="flex items-center gap-2 font-heading font-extrabold text-lg">
                        <BrandVaultIcon size="sm" />
                        {settings?.brandName || 'Rupee Vault'}
                    </Link>
                </div>

                <div>
                    <button
                        type="button"
                        onClick={handleBack}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-secondary hover:text-ink-primary mb-3 transition"
                    >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        {step === 'otp' ? 'Back to credentials' : 'Back'}
                    </button>
                    <h1 className="text-xl font-extrabold">{step === 'creds' ? 'Sign in to workspace' : 'Verify 2FA OTP'}</h1>
                </div>

                <form onSubmit={handleLogin} className="space-y-3.5">
                    {step === 'creds' ? (
                        <>
                            <Input
                                label="Work Email or Employee Username"
                                type="text"
                                value={email}
                                onChange={(e) => setEmail(e.target.value)}
                                placeholder="name@company.in or username"
                                required
                            />
                            <Input
                                label="Password"
                                type="password"
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                placeholder="Enter your password"
                                required
                            />
                            <div className="flex justify-end">
                                <Link to="/forgot-password" className="text-xs text-[var(--text-link)]">Forgot password?</Link>
                            </div>
                        </>
                    ) : (
                        <>
                            <p className="rounded-control bg-surface-subtle px-3 py-2 text-xs text-ink-secondary">
                                OTP sent to <strong>{maskedEmail || 'your verified email'}</strong>
                            </p>
                            <Input
                                label={`${otpLength}-Digit OTP`}
                                value={otp}
                                onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                                maxLength={otpLength}
                                inputMode="numeric"
                                placeholder={`Enter ${otpLength}-digit OTP`}
                                required
                            />
                        </>
                    )}
                    <div className="flex gap-2">
                        {step === 'otp' && (
                            <Button
                                type="button"
                                variant="secondary"
                                onClick={() => {
                                    setStep('creds');
                                    setOtp('');
                                }}
                                className="shrink-0"
                            >
                                <ArrowLeft className="w-4 h-4" /> Back
                            </Button>
                        )}
                        <Button type="submit" className="w-full" loading={submitting}>
                            {step === 'creds' ? 'Continue to OTP' : 'Verify & Enter Workspace'}
                        </Button>
                    </div>
                </form>

                <div className="pt-3 border-t border-line-subtle text-center">
                    <Link to="/signup" className="text-xs text-[var(--text-link)] font-medium">
                        New organisation? Launch workspace
                    </Link>
                </div>
            </Card>
        </div>
    );
};

export const SuperAdminLoginPage: React.FC = () => {
    const navigate = useNavigate();
    const pushToast = useToastStore((s) => s.pushToast);
    const settings = useDbStore((s) => s.settings);

    const [username, setUsername] = React.useState('');
    const [password, setPassword] = React.useState('');
    const [step, setStep] = React.useState<'creds' | 'otp'>('creds');
    const [otp, setOtp] = React.useState('');
    const [challengeId, setChallengeId] = React.useState('');
    const [maskedEmail, setMaskedEmail] = React.useState('');
    const [submitting, setSubmitting] = React.useState(false);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (step === 'creds') {
            if (!username.trim() || !password) {
                pushToast({
                    title: 'Missing Credentials',
                    description: 'Enter Super Admin username and password.',
                    variant: 'error',
                });
                return;
            }
            setSubmitting(true);
            try {
                const res = await superAdminRequestOtp({ username: username.trim(), password });
                setChallengeId(res.data.challengeId);
                setMaskedEmail(res.data.maskedEmail || '');
                setStep('otp');
            } catch (err: any) {
                pushToast({
                    title: 'Super Admin Login Failed',
                    description: err?.message || 'Invalid Super Admin credentials.',
                    variant: 'error',
                });
            } finally {
                setSubmitting(false);
            }
            return;
        }
        if (!otp.trim()) {
            pushToast({ title: 'OTP Required', variant: 'error' });
            return;
        }
        setSubmitting(true);
        try {
            const res = await superAdminLoginWithApi({
                username: username.trim(),
                password,
                otp: otp.trim(),
                challengeId,
            });
            navigate(res.data.redirectUrl || '/platform/dashboard', { replace: true });
        } catch (err: any) {
            pushToast({
                title: 'Super Admin Login Failed',
                description: err?.message || 'Invalid or expired OTP.',
                variant: 'error',
            });
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="min-h-screen bg-canvas flex items-center justify-center p-4">
            <Card className="w-full max-w-md p-6 space-y-5">
                <div className="flex items-center justify-between">
                    <Link to="/" className="flex items-center gap-2 font-heading font-extrabold text-lg">
                        <BrandVaultIcon size="sm" />
                        {settings?.brandName || 'Rupee Vault'}
                    </Link>
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-brand-blue/10 text-brand-blue border border-brand-blue/20">
                        <ShieldCheck className="w-3.5 h-3.5" /> Super Admin
                    </span>
                </div>

                <div>
                    <button
                        type="button"
                        onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/'))}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-secondary hover:text-ink-primary mb-3 transition"
                    >
                        <ArrowLeft className="w-3.5 h-3.5" /> Back
                    </button>
                    <h1 className="text-xl font-extrabold">{step === 'creds' ? 'Super Admin Login' : 'Verify Super Admin OTP'}</h1>
                    <p className="text-xs text-ink-muted mt-1">
                        {step === 'creds'
                            ? 'Platform Control Portal • Authenticated via environment credentials'
                            : `Enter the OTP sent to ${maskedEmail || 'your verified email'}.`}
                    </p>
                </div>

                <form onSubmit={handleSubmit} className="space-y-3.5" autoComplete="off">
                    {step === 'creds' ? (
                        <>
                            <Input
                                label="Username"
                                type="text"
                                value={username}
                                onChange={(e) => setUsername(e.target.value)}
                                placeholder="Enter super admin username"
                                autoComplete="off"
                                required
                            />
                            <Input
                                label="Password"
                                type="password"
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                placeholder="Enter super admin password"
                                autoComplete="new-password"
                                required
                            />
                        </>
                    ) : (
                        <>
                            <Input
                                label="OTP"
                                value={otp}
                                onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                                maxLength={8}
                                inputMode="numeric"
                                placeholder="Enter email OTP"
                                required
                            />
                            <Button type="button" variant="secondary" onClick={() => { setStep('creds'); setOtp(''); }}>
                                Back to credentials
                            </Button>
                        </>
                    )}
                    <Button type="submit" className="w-full" loading={submitting}>
                        {step === 'creds' ? 'Continue to OTP' : 'Verify & Enter Super Admin Dashboard'}
                    </Button>
                </form>
            </Card>
        </div>
    );
};

export const SignupPage: React.FC = () => {
    const navigate = useNavigate();
    const pushToast = useToastStore((s) => s.pushToast);
    const [plans, setPlans] = React.useState<Plan[]>([]);
    const [roleDefinitions, setRoleDefinitions] = React.useState<RoleDefinition[]>([]);
    const [settings, setSettings] = React.useState<PlatformSettings | null>(null);
    const [step, setStep] = React.useState(0);
    const [orgName, setOrgName] = React.useState('');
    const [industry, setIndustry] = React.useState('');
    const [city, setCity] = React.useState('');
    const [gstin, setGstin] = React.useState('');
    const [planId, setPlanId] = React.useState('');
    const [adminName, setAdminName] = React.useState('');
    const [adminEmail, setAdminEmail] = React.useState('');
    const [adminPassword, setAdminPassword] = React.useState('');
    const [inviteEmails, setInviteEmails] = React.useState('');
    const [submitting, setSubmitting] = React.useState(false);

    React.useEffect(() => {
        fetchPublicAuthOptions()
            .then((data) => {
                setPlans(data.plans);
                setRoleDefinitions(data.roleDefinitions || []);
                setSettings(data.settings || null);
                if (data.plans[0]) {
                    setPlanId((prev) => prev || data.plans[0].id);
                }
            })
            .catch(() => {
                // handled by UI
            });
    }, []);

    return (
        <div className="min-h-screen bg-canvas flex items-center justify-center p-4">
            <Card className="w-full max-w-2xl p-6 space-y-6">
                <div className="flex items-center justify-between gap-2">
                    <div>
                        <button
                            type="button"
                            onClick={() => (step > 0 ? setStep(step - 1) : navigate('/'))}
                            className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-secondary hover:text-ink-primary mb-2 transition"
                        >
                            <ArrowLeft className="w-3.5 h-3.5" />
                            {step > 0 ? 'Previous step' : 'Back to Home'}
                        </button>
                        <h1 className="text-xl font-extrabold">Organisation Onboarding Wizard</h1>
                    </div>
                    <Link to="/login" className="text-xs text-[var(--text-link)] shrink-0">Already registered?</Link>
                </div>

                <Stepper steps={['Org Details', 'Entity KYC', 'Select Plan', 'Admin & Team']} currentStep={step} onStepClick={setStep} />

                {step === 0 && (
                    <div className="space-y-3">
                        <Input label="Legal Organisation Name" value={orgName} onChange={(e) => setOrgName(e.target.value)} placeholder="Legal company name" />
                        <Input label="Industry" value={industry} onChange={(e) => setIndustry(e.target.value)} placeholder={settings?.defaultIndustry || 'Industry sector'} />
                        <Input label="Headquarters City" value={city} onChange={(e) => setCity(e.target.value)} placeholder={settings?.defaultCity || 'Headquarters city'} />
                    </div>
                )}
                {step === 1 && (
                    <div className="space-y-3">
                        <Input label="GSTIN" value={gstin} onChange={(e) => setGstin(e.target.value)} placeholder="15-character GSTIN" />
                    </div>
                )}
                {step === 2 && (
                    <div className="grid sm:grid-cols-3 gap-3">
                        {plans.map((p) => (
                            <button
                                key={p.id}
                                type="button"
                                onClick={() => setPlanId(p.id)}
                                className={`p-3.5 text-left rounded-card border ${planId === p.id ? 'border-brand-blue bg-brand-blue/10' : 'border-line-subtle'}`}
                            >
                                <p className="font-bold text-sm">{p.name}</p>
                                <p className="text-lg font-extrabold mt-1">{formatINR(p.monthlyPriceInr)}/mo</p>
                                <p className="text-xs text-ink-muted">{p.maxUsers} users</p>
                            </button>
                        ))}
                    </div>
                )}
                {step === 3 && (
                    <div className="space-y-3">
                        <Input label="Admin Full Name" value={adminName} onChange={(e) => setAdminName(e.target.value)} placeholder="Full name" required />
                        <Input label="Admin Work Email" type="email" value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} placeholder="admin@company.in" required />
                        <Input label="Admin Password" type="password" value={adminPassword} onChange={(e) => setAdminPassword(e.target.value)} placeholder="Create a strong password" required />
                        <Input label="Invite Finance & Employee Emails (optional, comma-separated)" value={inviteEmails} onChange={(e) => setInviteEmails(e.target.value)} />
                    </div>
                )}

                <div className="flex justify-between">
                    <Button
                        variant="secondary"
                        onClick={() => (step > 0 ? setStep(step - 1) : navigate('/'))}
                    >
                        <ArrowLeft className="w-4 h-4" /> {step > 0 ? 'Back' : 'Back to Home'}
                    </Button>
                    {step < 3 ? (
                        <Button onClick={() => setStep(step + 1)}>Continue</Button>
                    ) : (
                        <Button
                            loading={submitting}
                            onClick={async () => {
                                if (!orgName.trim() || !gstin.trim() || !adminName.trim() || !adminEmail.trim() || !adminPassword.trim()) {
                                    pushToast({
                                        title: 'Required Details Missing',
                                        description: 'Complete organisation name, GSTIN, and admin credentials.',
                                        variant: 'error',
                                    });
                                    return;
                                }
                                setSubmitting(true);
                                try {
                                    const res = await signupOrg({
                                        orgName: orgName.trim(),
                                        gstin: gstin.trim(),
                                        city: city.trim() || undefined,
                                        industry: industry.trim() || undefined,
                                        planId,
                                        adminName: adminName.trim(),
                                        adminEmail: adminEmail.trim(),
                                        adminPassword,
                                        inviteEmails,
                                    });
                                    pushToast({
                                        title: 'Workspace Created',
                                        description: `Onboarded ${res.data.org.name} in SQLite database.`,
                                        variant: 'success',
                                    });
                                    const fallbackHome = getRoleDefaultHome(
                                        res.data.user.role,
                                        roleDefinitions.length ? roleDefinitions : useDbStore.getState().referenceData.roleDefinitions
                                    );
                                    navigate(res.data.redirectUrl || fallbackHome);
                                } catch (err: any) {
                                    pushToast({ title: 'Onboarding Failed', description: err?.message || 'Unable to onboard organisation.', variant: 'error' });
                                } finally {
                                    setSubmitting(false);
                                }
                            }}
                        >
                            Finish Onboarding
                        </Button>
                    )}
                </div>
            </Card>
        </div>
    );
};

export const ForgotPasswordPage: React.FC = () => {
    const navigate = useNavigate();
    const pushToast = useToastStore((s) => s.pushToast);
    const [email, setEmail] = React.useState('');
    const [loading, setLoading] = React.useState(false);

    return (
        <div className="min-h-screen bg-canvas flex items-center justify-center p-4">
            <Card className="w-full max-w-md p-6 space-y-4">
                <button
                    type="button"
                    onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/login'))}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-secondary hover:text-ink-primary transition"
                >
                    <ArrowLeft className="w-3.5 h-3.5" /> Back
                </button>
                <h1 className="text-xl font-extrabold">Reset Password</h1>
                <p className="text-xs text-ink-muted">Enter your corporate email to verify your account and issue a reset token.</p>
                <Input label="Work Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.in" />
                <Button
                    className="w-full"
                    loading={loading}
                    onClick={async () => {
                        if (!email.trim()) {
                            pushToast({ title: 'Email Required', description: 'Enter your corporate work email.', variant: 'error' });
                            return;
                        }
                        setLoading(true);
                        try {
                            await requestPasswordReset(email.trim());
                            pushToast({ title: 'Reset Token Created', description: `Password reset logged for ${email.trim()}.`, variant: 'info' });
                        } catch (err: any) {
                            pushToast({ title: 'Reset Failed', description: err?.message || 'Unable to send reset link.', variant: 'error' });
                        } finally {
                            setLoading(false);
                        }
                    }}
                >
                    Send Reset Link
                </Button>
                <Link to="/login" className="block text-center text-xs text-[var(--text-link)]">Back to login</Link>
            </Card>
        </div>
    );
};

export const ForbiddenPage: React.FC = () => {
    const navigate = useNavigate();
    const currentUserId = useAuthStore((s) => s.currentUserId);
    const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
    const user = useDbStore((s) => s.users.find((u) => u.id === currentUserId));
    const roleDefinitions = useDbStore((s) => s.referenceData.roleDefinitions);
    return (
        <div className="min-h-screen bg-canvas flex items-center justify-center p-4">
            <Card className="max-w-md p-8 text-center space-y-4">
                <ShieldAlert className="w-10 h-10 text-red-500 mx-auto" />
                <h1 className="text-2xl font-extrabold">403 — Role Access Restricted</h1>
                <p className="text-sm text-ink-secondary">
                    Your current role (<strong>{user?.role || 'guest'}</strong>) does not have permission to view this page under segregation of duties.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                    <Button variant="secondary" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/'))}>
                        <ArrowLeft className="w-4 h-4" /> Go Back
                    </Button>
                    <Link to={isAuthenticated && user ? getRoleDefaultHome(user.role, roleDefinitions) : '/'}>
                        <Button>Return to My Dashboard</Button>
                    </Link>
                </div>
            </Card>
        </div>
    );
};

export const NotFoundPage: React.FC = () => {
    const navigate = useNavigate();
    return (
        <div className="min-h-screen bg-canvas flex items-center justify-center p-4">
            <Card className="max-w-md p-8 text-center space-y-4">
                <h1 className="text-3xl font-extrabold">404</h1>
                <p className="text-sm text-ink-secondary">The requested Rupee Vault route could not be found.</p>
                <div className="flex items-center justify-center gap-2">
                    <Button variant="secondary" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/'))}>
                        <ArrowLeft className="w-4 h-4" /> Go Back
                    </Button>
                    <Link to="/"><Button>Go Home</Button></Link>
                </div>
            </Card>
        </div>
    );
};
