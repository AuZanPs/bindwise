# Security

Bindwise reads your Wrangler config, source files and, for `bindwise drift`, the settings of a deployed
Worker through the Cloudflare API with a read-only token you provide. It never sends your config anywhere
and never reads secret values.

To report a vulnerability, please open a [private security advisory](https://github.com/AuZanPs/bindwise/security/advisories/new)
rather than a public issue.
