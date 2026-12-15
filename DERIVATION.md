# open-cloudflare

open-cloudflare was independently extracted from an earlier internal Cloudflare prototype on 2026-12-12, then renamed and restructured into a standalone project.

The repository contains only the Cloudflare browser channel. It does not include SafeLine support, WAF payload knowledge bases, payload mutation tools, differential bypass experiments, runtime credentials, captured evidence, browser profiles, or historical backups.

A fail-closed scope allowlist existed briefly in 0.9.0 and was removed in 0.9.1; target authorization is the operator's responsibility. Before distributing the project, review repository visibility, licensing, and the safety boundary around reusable challenge tooling.

On 2026-12-13 the project was renamed from Open Cloud Fire to open-cloudflare; version 0.9.0 completes the rename of the binary, entry file and runtime directory.
