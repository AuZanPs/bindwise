// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import { rules, ruleSlug, severityBadge } from './src/data/rules.mjs';

const repo = 'https://github.com/AuZanPs/bindwise';

export default defineConfig({
	site: 'https://auzanps.github.io',
	base: '/bindwise',
	trailingSlash: 'ignore',
	integrations: [
		starlight({
			title: 'Bindwise',
			description:
				'Lint Cloudflare Workers Wrangler config, cross-check bindings against source, and detect drift from what is deployed.',
			favicon: '/favicon.svg',
			social: [{ icon: 'github', label: 'GitHub', href: repo }],
			editLink: { baseUrl: `${repo}/edit/main/docs/` },
			lastUpdated: false,
			credits: false,
			customCss: [
				'@fontsource-variable/inter',
				'@fontsource/libre-caslon-text/400.css',
				'@fontsource/libre-caslon-text/400-italic.css',
				'@fontsource/ibm-plex-mono/400.css',
				'@fontsource/ibm-plex-mono/500.css',
				'@fontsource/ibm-plex-mono/600.css',
				'./src/styles/theme.css',
				'./src/styles/landing.css',
			],
			head: [
				{ tag: 'meta', attrs: { name: 'author', content: 'Auzan PS' } },
				{ tag: 'meta', attrs: { name: 'theme-color', content: '#ffffff' } },
			],
			components: {
				Header: './src/components/Header.astro',
				SiteTitle: './src/components/SiteTitle.astro',
				Hero: './src/components/Hero.astro',
				Footer: './src/components/Footer.astro',
				ThemeProvider: './src/components/ThemeProvider.astro',
				ThemeSelect: './src/components/ThemeSelect.astro',
			},
			expressiveCode: {
				themes: ['github-dark-default', 'github-light-default'],
				styleOverrides: {
					borderRadius: '16px',
					borderColor: 'var(--bw-divider)',
					codeBackground: 'var(--bw-surface)',
					codeFontFamily: "'IBM Plex Mono', ui-monospace, monospace",
					codeFontSize: '0.8125rem',
					codeLineHeight: '1.65',
					uiFontFamily: "'Inter Variable', system-ui, sans-serif",
					frames: {
						shadowColor: 'transparent',
						frameBoxShadowCssValue: 'none',
						editorTabBarBackground: 'var(--bw-control)',
						editorActiveTabBackground: 'var(--bw-surface)',
						editorActiveTabIndicatorTopColor: 'transparent',
						editorActiveTabIndicatorBottomColor: 'var(--bw-accent)',
						editorTabBarBorderBottomColor: 'var(--bw-divider)',
						terminalTitlebarBackground: 'var(--bw-control)',
						terminalTitlebarBorderBottomColor: 'var(--bw-divider)',
						terminalBackground: 'var(--bw-surface)',
						inlineButtonBorder: 'var(--bw-divider)',
					},
				},
			},
			sidebar: [
				{
					label: 'Start here',
					items: [
						{ label: 'Introduction', slug: 'introduction' },
						{ label: 'Getting started', slug: 'getting-started' },
						{ label: 'Why Bindwise', slug: 'why-bindwise' },
					],
				},
				{
					label: 'Guides',
					items: [
						{ label: 'CI and GitHub Action', slug: 'guides/ci' },
						{ label: 'Monorepos', slug: 'guides/monorepos' },
						{ label: 'Drift detection', slug: 'guides/drift' },
						{ label: 'Configuration', slug: 'guides/configuration' },
					],
				},
				{
					label: 'Reference',
					items: [
						{ label: 'CLI', slug: 'reference/cli' },
						{ label: 'Rules index', slug: 'rules' },
						{
							label: 'Rules',
							collapsed: false,
							items: rules.map((rule) => ({
								label: `${rule.id} ${rule.name}`,
								slug: ruleSlug(rule),
								badge: severityBadge[rule.severity],
							})),
						},
					],
				},
				{
					label: 'Bindwise Cloud',
					items: [{ label: 'Overview & pricing', slug: 'cloud' }],
				},
			],
		}),
	],
});
