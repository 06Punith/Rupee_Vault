import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Moon, Sun, Vault } from 'lucide-react';
import { fetchPublicLanding } from '@/api';
import { Button } from '@/components/ui/Primitives';
import { BrandVaultIcon } from '@/components/shared/SharedComponents';
import { usePublicStore, useThemeStore } from '@/store';

export const MarketingNav: React.FC = () => {
    const { pathname } = useLocation();
    const { theme, toggleTheme } = useThemeStore();
    const landing = usePublicStore((s) => s.landing);
    const prefersReducedMotion = useReducedMotion();
    const [hoveredNav, setHoveredNav] = React.useState<string | null>(null);

    const navLinks = landing?.marketing.navLinks ?? [];
    const brandName = landing?.settings.brandName || 'Rupee Vault';

    return (
        <header className="sticky top-0 z-40 backdrop-blur-md bg-surface/85 border-b border-line-subtle">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-2">
                <Link to="/" className="flex items-center gap-2.5">
                    <BrandVaultIcon />
                    <span className="font-heading font-extrabold text-lg">{brandName}</span>
                </Link>

                <nav
                    className="hidden md:flex items-center gap-0.5 text-[13px] font-medium text-ink-secondary lg:gap-1 lg:text-sm"
                    onMouseLeave={() => setHoveredNav(null)}
                >
                    {navLinks.map((link, index) => {
                        const tooltipId = `nav-tooltip-${index}`;
                        const isHovered = hoveredNav === link.pagePath;
                        const isActive = pathname === link.pagePath;
                        return (
                            <div key={link.id} className="relative">
                                <Link
                                    to={link.pagePath}
                                    aria-current={isActive ? 'page' : undefined}
                                    aria-describedby={isHovered ? tooltipId : undefined}
                                    onMouseEnter={() => setHoveredNav(link.pagePath)}
                                    onFocus={() => setHoveredNav(link.pagePath)}
                                    onBlur={() => setHoveredNav(null)}
                                    className={`relative block rounded-control px-2 py-2 transition-colors duration-150 lg:px-3 ${
                                        isActive
                                            ? 'text-brand-blue'
                                            : 'hover:text-ink-primary'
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
                                </Link>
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
    );
};

export const MarketingFooter: React.FC = () => {
    const landing = usePublicStore((s) => s.landing);
    const title = landing?.marketing.copy.footerCtaTitle || 'Ready to test programmable e₹?';
    const subtitle =
        landing?.marketing.copy.footerCtaSubtitle || 'Sign in or launch a workspace backed by SQLite persistence.';
    return (
        <footer className="bg-footer-gradient text-white py-12 px-4 sm:px-6 border-t-2 border-brand-mint/70">
            <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-6">
                <div>
                    <div className="flex items-center gap-2 font-heading font-extrabold text-xl">
                        <Vault className="w-5 h-5" /> {title}
                    </div>
                    <p className="text-sm text-white/80 mt-1">{subtitle}</p>
                </div>
                <div className="flex gap-3">
                    <Link to="/login">
                        <Button className="bg-white text-brand-indigo hover:bg-slate-100">Open App Login</Button>
                    </Link>
                </div>
            </div>
        </footer>
    );
};

export const MarketingLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const landing = usePublicStore((s) => s.landing);

    React.useEffect(() => {
        if (!landing) {
            void fetchPublicLanding();
        }
    }, [landing]);

    return (
        <div className="flex min-h-screen flex-col bg-canvas text-ink-primary">
            <MarketingNav />
            {children}
            <MarketingFooter />
        </div>
    );
};
