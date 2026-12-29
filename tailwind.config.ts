import type { Config } from "tailwindcss";
import tailwindcssAnimate from "tailwindcss-animate";

export default {
	darkMode: ["class"],
	content: [
		"./pages/**/*.{ts,tsx}",
		"./components/**/*.{ts,tsx}",
		"./app/**/*.{ts,tsx}",
		"./src/**/*.{ts,tsx}",
	],
	prefix: "",
	theme: {
		container: {
			center: true,
			padding: '2rem',
			screens: {
				'2xl': '1400px'
			}
		},
		// Sistema visual de SIEM WordPress:
		// esquinas de 4px en botones, campos y tarjetas; píldora solo en
		// etiquetas, avatares y puntos de estado (rounded-full).
		borderRadius: {
			none: '0',
			sm: '4px',
			DEFAULT: '4px',
			md: '4px',
			lg: '4px',
			xl: '4px',
			'2xl': '4px',
			'3xl': '4px',
			full: '9999px'
		},
		extend: {
			fontFamily: {
				sans: ["var(--font-sans)"],
			},
			// Pesos ligeros: texto a 400 y nada por encima de 500. font-light (300)
			// es el de titulares y cifras grandes (regla en index.css).
			fontWeight: {
				medium: '400',
				semibold: '500',
				bold: '500',
				extrabold: '500',
			},
			// Mismos tamaños y alturas de línea que Tailwind, con un tracking que
			// se cierra al crecer el tamaño.
			fontSize: {
				xs: ['0.75rem', { lineHeight: '1rem', letterSpacing: '-0.01em' }],
				sm: ['0.875rem', { lineHeight: '1.25rem', letterSpacing: '-0.01em' }],
				base: ['1rem', { lineHeight: '1.5rem', letterSpacing: '-0.01em' }],
				lg: ['1.125rem', { lineHeight: '1.75rem', letterSpacing: '-0.01em' }],
				xl: ['1.25rem', { lineHeight: '1.75rem', letterSpacing: '-0.01em' }],
				'2xl': ['1.5rem', { lineHeight: '2rem', letterSpacing: '-0.02em' }],
				'3xl': ['1.875rem', { lineHeight: '2.25rem', letterSpacing: '-0.02em' }],
				'4xl': ['2.25rem', { lineHeight: '2.5rem', letterSpacing: '-0.02em' }],
				'5xl': ['3rem', { lineHeight: '1', letterSpacing: '-0.025em' }],
				'6xl': ['3.75rem', { lineHeight: '1', letterSpacing: '-0.025em' }],
				'7xl': ['4.5rem', { lineHeight: '1', letterSpacing: '-0.025em' }],
				'8xl': ['6rem', { lineHeight: '1', letterSpacing: '-0.025em' }],
				'9xl': ['8rem', { lineHeight: '1', letterSpacing: '-0.025em' }],
			},
			colors: {
				border: 'hsl(var(--border))',
				input: 'hsl(var(--input))',
				ring: 'hsl(var(--ring))',
				background: 'hsl(var(--background))',
				foreground: 'hsl(var(--foreground))',
				primary: {
					DEFAULT: 'hsl(var(--primary))',
					foreground: 'hsl(var(--primary-foreground))',
					hover: 'hsl(var(--primary-hover))',
					active: 'hsl(var(--primary-active))',
					soft: 'hsl(var(--primary-soft))'
				},
				secondary: {
					DEFAULT: 'hsl(var(--secondary))',
					foreground: 'hsl(var(--secondary-foreground))',
					hover: 'hsl(var(--secondary-hover))',
					soft: 'hsl(var(--secondary-soft))'
				},
				destructive: {
					DEFAULT: 'hsl(var(--destructive))',
					foreground: 'hsl(var(--destructive-foreground))'
				},
				warning: {
					DEFAULT: 'hsl(var(--warning))',
					foreground: 'hsl(var(--warning-foreground))'
				},
				success: {
					DEFAULT: 'hsl(var(--success))',
					foreground: 'hsl(var(--success-foreground))'
				},
				muted: {
					DEFAULT: 'hsl(var(--muted))',
					foreground: 'hsl(var(--muted-foreground))'
				},
				accent: {
					DEFAULT: 'hsl(var(--accent))',
					foreground: 'hsl(var(--accent-foreground))'
				},
				popover: {
					DEFAULT: 'hsl(var(--popover))',
					foreground: 'hsl(var(--popover-foreground))'
				},
			card: {
					DEFAULT: 'hsl(var(--card))',
					foreground: 'hsl(var(--card-foreground))'
				},
				sidebar: {
					DEFAULT: 'hsl(var(--sidebar-background))',
					foreground: 'hsl(var(--sidebar-foreground))',
					primary: 'hsl(var(--sidebar-primary))',
					'primary-foreground': 'hsl(var(--sidebar-primary-foreground))',
					accent: 'hsl(var(--sidebar-accent))',
					'accent-foreground': 'hsl(var(--sidebar-accent-foreground))',
					border: 'hsl(var(--sidebar-border))',
					ring: 'hsl(var(--sidebar-ring))'
				}
			},
			// Sin sombras: la profundidad viene del fondo y del borde fino. La
			// única excepción es shadow-float, para capas flotantes (menús,
			// selectores, diálogos, avisos).
			boxShadow: {
				sm: '0 0 #0000',
				DEFAULT: '0 0 #0000',
				md: '0 0 #0000',
				lg: '0 0 #0000',
				xl: '0 0 #0000',
				'2xl': '0 0 #0000',
				inner: '0 0 #0000',
				soft: '0 0 #0000',
				medium: '0 0 #0000',
				large: '0 0 #0000',
				brand: '0 0 #0000',
				float: 'var(--shadow-float)'
			},
			keyframes: {
				'accordion-down': {
					from: { height: '0' },
					to: { height: 'var(--radix-accordion-content-height)' }
				},
				'accordion-up': {
					from: { height: 'var(--radix-accordion-content-height)' },
					to: { height: '0' }
				},
				'tab-in': {
					'0%': { opacity: '0', transform: 'translateY(4px)' },
					'100%': { opacity: '1', transform: 'none' }
				},
				'loading-bar': {
					'0%': { transform: 'translateX(-100%)' },
					'100%': { transform: 'translateX(250%)' }
				}
			},
			animation: {
				'accordion-down': 'accordion-down 0.2s ease-out',
				'accordion-up': 'accordion-up 0.2s ease-out',
				'loading-bar': 'loading-bar 1.1s cubic-bezier(0.4, 0, 0.2, 1) infinite',
				'tab-in': 'tab-in 220ms cubic-bezier(0.2, 0.8, 0.2, 1)'
			}
		}
	},
	plugins: [tailwindcssAnimate],
} satisfies Config;
