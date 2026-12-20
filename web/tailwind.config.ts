import type { Config } from 'tailwindcss';

const config: Config = {
  content: [
    './src/pages/**/*.{js,ts,jsx,tsx,mdx}',
    './src/components/**/*.{js,ts,jsx,tsx,mdx}',
    './src/app/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: {
      colors: {
        studio: {
          stage: '#070709',
          bg: '#111114',
          panel: '#16161A',
          surface: '#16161A',
          elevated: '#1F1F24',
          elevatedHover: '#28282F',
          elevatedActive: '#2F2F38',
          border: 'rgba(255, 255, 255, 0.08)',
          borderStrong: 'rgba(255, 255, 255, 0.14)',
          accent: '#0A84FF',
          accentHover: '#2094FF',
          cyan: '#0A84FF',
          green: '#30D158',
          spotify: '#30D158',
          red: '#FF453A',
          crimson: '#D93838',
          amber: '#FF9F0A',
          orange: '#FF9F0A',
        },
      },
      fontFamily: {
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"SF Pro Display"',
          '"SF Pro Text"',
          '"Inter"',
          'var(--font-inter)',
          'system-ui',
          'sans-serif',
        ],
        montserrat: ['var(--font-montserrat)', 'Montserrat', 'sans-serif'],
        mono: [
          '"SF Mono"',
          'var(--font-jetbrains)',
          'ui-monospace',
          'SFMono-Regular',
          'monospace',
        ],
      },
      boxShadow: {
        'apple-sm':
          '0 1px 2px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.06)',
        'apple-card':
          '0 2px 8px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.06)',
        'apple-pill':
          '0 1px 3px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.10)',
        'apple-sheet':
          '0 20px 50px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(255, 255, 255, 0.09), inset 0 1px 0 rgba(255, 255, 255, 0.08)',
        'apple-stage':
          '0 24px 64px rgba(0, 0, 0, 0.68), 0 0 0 1px rgba(255, 255, 255, 0.08)',
      },
    },
  },
  plugins: [],
};

export default config;
