/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: ['selector', '[data-theme="dark"]'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        heading: ['Plus Jakarta Sans', 'Inter', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      colors: {
        canvas: 'var(--bg-canvas)',
        surface: 'var(--bg-surface)',
        'surface-subtle': 'var(--bg-surface-subtle)',
        'surface-elevated': 'var(--bg-surface-elevated)',
        hover: 'var(--bg-hover)',
        sidebar: 'var(--bg-sidebar)',
        'ink-primary': 'var(--text-primary)',
        'ink-secondary': 'var(--text-secondary)',
        'ink-muted': 'var(--text-muted)',
        'line-subtle': 'var(--border-subtle)',
        'line-strong': 'var(--border-strong)',
        'brand-indigo': 'rgb(var(--brand-deep-rgb) / <alpha-value>)',
        'brand-purple': 'rgb(var(--brand-deep-rgb) / <alpha-value>)',
        'brand-royal': 'rgb(var(--brand-mid-rgb) / <alpha-value>)',
        'brand-blue': 'rgb(var(--brand-accent-rgb) / <alpha-value>)',
        'brand-mint': 'rgb(var(--brand-mint-rgb) / <alpha-value>)',
        'brand-navy': 'rgb(var(--brand-deep-rgb) / <alpha-value>)',
      },
      backgroundImage: {
        'brand-gradient': 'var(--brand-gradient)',
        'header-gradient': 'var(--header-gradient)',
        'sidebar-active': 'var(--sidebar-active)',
        'accent-gradient': 'var(--accent-gradient)',
        'footer-gradient': 'var(--footer-gradient)',
      },
      borderRadius: {
        control: '0.5rem',
        card: '0.75rem',
        modal: '1rem',
      },
      boxShadow: {
        card: '0 1px 3px 0 rgba(6, 43, 74, 0.07), 0 1px 2px -1px rgba(6, 43, 74, 0.05)',
        elevated: '0 12px 32px -4px rgba(6, 43, 74, 0.16), 0 4px 12px -2px rgba(6, 43, 74, 0.09)',
      },
    },
  },
  plugins: [],
};
