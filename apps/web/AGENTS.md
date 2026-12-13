<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## Airlock interface languages

Ship English and Polish together with every user-facing change, including errors, pending states, tooltips and accessible names. Keep English as the default. Add new interface strings to both dictionaries in `lib/i18n.tsx` and render them with `useT()`. Store message keys in state so changing languages updates existing notices. Use the same hook for amounts, dates and durations. Keep wallet addresses, signatures, user labels and evidence files intact. Localize new agent events in `lib/agentCopy.ts`.

Run `npm run typecheck` from `apps/web` and check new screens with both flags.
