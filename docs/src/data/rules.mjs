/**
 * Single source of truth for rule metadata. Used by the sidebar,
 * the rules index, rule pages and the landing page.
 */
export const rules = [
	{ id: 'BW001', name: 'env-missing-binding', severity: 'error', category: 'Environments', scope: 'config', summary: 'A binding declared at the top level is missing from a named environment.' },
	{ id: 'BW002', name: 'env-missing-var', severity: 'error', category: 'Environments', scope: 'config', summary: 'A top-level `vars` key is missing from a named environment.' },
	{ id: 'BW003', name: 'service-env-target', severity: 'warning', category: 'Environments', scope: 'config', summary: 'A service binding inside `env.<name>` targets the same Worker as the top level instead of its environment.' },
	{ id: 'BW004', name: 'shared-resource', severity: 'warning', category: 'Environments', scope: 'config', summary: 'A production and a non-production environment point at the same KV, D1, R2, queue or Hyperdrive resource.' },
	{ id: 'BW005', name: 'missing-resource-id', severity: 'warning', category: 'Resources', scope: 'config', summary: 'A KV, D1, R2 or Hyperdrive binding has no resource id, so automatic provisioning creates a new, empty resource.' },
	{ id: 'BW006', name: 'remote-binding', severity: 'warning', category: 'Resources', scope: 'config', summary: 'A binding sets `remote: true`, so `wrangler dev` reads and writes the deployed resource.' },
	{ id: 'BW007', name: 'secret-in-vars', severity: 'error', category: 'Security', scope: 'config', summary: 'A `vars` entry looks like a secret by name or by value.' },
	{ id: 'BW008', name: 'compatibility-date', severity: 'warning', category: 'Runtime', scope: 'config', summary: 'The compatibility date is missing, in the future, or older than the configured maximum age.' },
	{ id: 'BW009', name: 'do-missing-migration', severity: 'error', category: 'Resources', scope: 'config', summary: 'A Durable Object binding for a local class has no migration that creates the class.' },
	{ id: 'BW010', name: 'duplicate-binding', severity: 'error', category: 'Environments', scope: 'config', summary: 'Two bindings share a name in the same environment.' },
	{ id: 'BW011', name: 'undeclared-binding', severity: 'error', category: 'Source', scope: 'source', summary: 'Source code reads `env.X`, but no environment declares a binding, var or required secret named X.' },
	{ id: 'BW012', name: 'unused-binding', severity: 'info', category: 'Source', scope: 'source', summary: 'A binding is declared but never referenced in source.' },
	{ id: 'BW013', name: 'nodejs-compat', severity: 'warning', category: 'Runtime', scope: 'source', summary: 'Source imports Node.js built-ins but `nodejs_compat` is not in `compatibility_flags`.' },
	{ id: 'BW014', name: 'assets-partial-override', severity: 'warning', category: 'Environments', scope: 'config', summary: '`env.<name>.assets` replaces the top-level `assets` block but omits fields the top level sets.' },
	{ id: 'BW015', name: 'workers-dev-production', severity: 'info', category: 'Security', scope: 'config', summary: 'A production environment leaves `workers_dev` enabled, exposing a public `*.workers.dev` URL.' },
	{ id: 'BW016', name: 'multiple-config-files', severity: 'warning', category: 'Project', scope: 'filesystem', summary: 'More than one Wrangler config file exists in the same directory.' },
	{ id: 'BW017', name: 'dev-vars-ignored', severity: 'error', category: 'Security', scope: 'filesystem', summary: '`.dev.vars` or `.env` exists but is not covered by `.gitignore`.' },
	{ id: 'BW018', name: 'secrets-required', severity: 'warning', category: 'Security', scope: 'config', summary: 'A `secrets.required` name is missing from `.dev.vars.example`, or is also defined in `vars`.' },
];

export const ruleSlug = (rule) => `rules/${rule.id.toLowerCase()}-${rule.name}`;

export const severityBadge = {
	error: { text: 'error', variant: 'danger' },
	warning: { text: 'warn', variant: 'caution' },
	info: { text: 'info', variant: 'note' },
};
