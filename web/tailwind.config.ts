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
          bg: '#09090B',
          panel: '#111114',
          surface: '#18181C',
          elevated: '#222228',
          border: 'rgba(255, 255, 255, 0.08)',
          borderStrong: 'rgba(255, 255, 255, 0.14)',
          accent: '#0A84FF',
          accentHover: '#2994FF',
          cyan: '#0A84FF',
          green: '#30D158',
          spotify: '#30D158',
          red: '#FF453A',
          crimson: '#D93838',
          amber: '#FFD60A',
        },
      },
      fontFamily: {
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"SF Pro Display"',
          '"SF Pro Text"',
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
        'apple-sm': '0 1px 2px rgba(0, 0, 0, 0.4), inset 0 0.5px 0 rgba(255, 255, 255, 0.08)',
        'apple-pill':
          '0 1px 3px rgba(0, 0, 0, 0.48), inset 0 0.5px 0 rgba(255, 255, 255, 0.14)',
        'apple-sheet':
          '0 24px 72px rgba(0, 0, 0, 0.72), 0 0 0 1px rgba(255, 255, 255, 0.08)',
      },
    },
  },
  plugins: [],
};

export default config;
