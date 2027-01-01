# Maintenance backlog

Work that the automatic maintenance runs found but haven't done yet, most
important first. Each run removes what it finished and adds what it found.
This repository is public, so unfixed security weaknesses never go in here.

## Bugs

- `backend/src/plaindr/clients/policy_store.py`, `upsert_companies`: an update to a known company changes only the lookup by id, not the list, so its old name and category stay in the listing and in `companies.yaml`. Small, but it changes what is written to storage, so the owner has to approve it.

- `backend/src/plaindr/clients/policy_store.py`, `_resolve_companies`: names that are ordinary words in full, such as Consensus, Cursor or Resemble, still match that word in any question. Small.
- The same place: "Does box keep my files, and does canva?" and "Do copy and jasper train on my texts?" find only the second company, because "box" and "copy" are everyday words there. Small.
- `backend/src/plaindr/clients/policy_store.py`, `list_policies` and `register_policy`: when two companies share one policy page, only one copy is checked again and the other gets old. Needs care, because both would then report the same change. Medium.
- `backend/src/plaindr/models/diff.py`: "Computed ... ago" is off by the reader's time zone, because the saved time has no zone. Fix together with the `utcnow` item below. Small.

## Speed and usability

- Dashboard pages: about 130 texts have too little contrast, mostly the small grey labels (`text-muted-foreground/70`, the sidebar headings, the green and red numbers). The browser suite lists them per page. Medium.
- `client/src/components/dashboard/DashboardShell.tsx`: a `<main>` inside a `<main>`, and `/sign-up` has none, which confuses screen readers. Small.
- `client/src/pages/Home.tsx`: the home page still loads 243 kB of compressed JavaScript. Find out which packages it could do without. Medium.

## Messy code

- `client/src/components/AudioWaveform.tsx`, `SessionTimer.tsx`, `VoiceActivityIndicator.tsx`: no page uses them any more; only their test does. Delete them if the voice screen won't need them again. Small, about 500 lines.
- About 7,000 more lines that no page or server code leads to, for example `DashboardLayout.tsx`, `AskWidget.tsx`, `ChatHistory.tsx`, `Map.tsx`, half of `components/ui/` and `server/_core/map.ts`. About 15 packages in `package.json` are only there for them. Remove them in groups and let the type check and the browser journeys prove it. Medium.
- `server/routers.ts`: 1,639 lines with every tRPC router in one file, hard to find things in. Split it into one file per router. Large.
- `client/src/pages/History.tsx`, `client/src/components/dashboard/AnswerCard.tsx`: about 1,000 lines each, hard to change safely. Large.
- `backend/src/plaindr/api/routers/user_policies.py`: 859 lines that mix endpoints, permission checks and storage steps. Large, and touches permission checks, so the owner has to approve it.

## Small to-dos

- `server/tags.test.ts`, `conversationManagement.test.ts`, `seo.test.ts`: they test copies of the code or fixed values, so they can't notice a fault. Test the real code instead. Small.
- `backend/src/plaindr/models/diff.py`, `policy.py`: `datetime.utcnow` is deprecated and causes most of the test warnings. Its replacement adds a time zone, so check every comparison and saved date first. Small.
- `package.json`: many minor updates are waiting (Radix UI, Anthropic SDK). Update them in small groups, and compare the size of the home page: the newest `supabase-js` adds 15 kB. Medium.
- `vitest` 2 and `@tailwindcss/vite`: known weaknesses in tools that only run while developing and testing. Needs vitest 4 and a newer Tailwind. Medium.
