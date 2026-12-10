/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Heebo', 'Segoe UI', 'system-ui', 'sans-serif'],
      },
      colors: {
        // Primary — orange (brand)
        brand: {
          DEFAULT: '#F97316',
          hover: '#EA580C',
          light: '#FB923C',
          dark: '#C2410C',
        },
        // Secondary — leaf (success)
        accent: {
          DEFAULT: '#22C55E',
          hover: '#16A34A',
          light: '#4ADE80',
          dark: '#15803D',
        },
        surface: {
          base: '#0F172A',
          elevated: '#1E293B',
          border: '#334155',
        },
        ink: {
          primary: '#F8FAFC',
          secondary: '#94A3B8',
          muted: '#64748B',
        },
      },
    },
  },
  plugins: [],
};
