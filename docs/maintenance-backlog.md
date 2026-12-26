# Maintenance backlog

Work that the automatic maintenance runs found but haven't done yet, most
important first. Each run removes what it finished and adds what it found.
This repository is public, so unfixed security weaknesses never go in here.

## Bugs

- `backend/src/plaindr/clients/policy_store.py`, `upsert_companies`: an update to a known company changes only the lookup by id, not the list, so its old name and category stay in the listing and in `companies.yaml`. Small, but it changes what is written to storage, so the owner has to approve it.

## Speed and usability

- `client/src/App.tsx`: every page is in one JavaScript file, so visitors to the home page download the whole dashboard too. Loading pages on demand would make the first visit faster. Medium.

## Messy code

- `client/src/components/AudioWaveform.tsx`, `SessionTimer.tsx`, `VoiceActivityIndicator.tsx`: no page uses them any more; only their test does. Delete them if the voice screen won't need them again. Small, about 500 lines.
- `client/src/pages/ComponentShowcase.tsx`: no route leads to this page, which is 1,437 lines of dead code. Small.
- `server/routers.ts`: 1,639 lines with every tRPC router in one file, hard to find things in. Split it into one file per router. Large.
- `client/src/pages/History.tsx`, `client/src/components/dashboard/AnswerCard.tsx`: about 1,000 lines each, hard to change safely. Large.
- `backend/src/plaindr/api/routers/user_policies.py`: 859 lines that mix endpoints, permission checks and storage steps. Large, and touches permission checks, so the owner has to approve it.

## Small to-dos

- `backend/src/plaindr/models/diff.py`, `policy.py`: `datetime.utcnow` is deprecated and causes most of the test warnings. Its replacement adds a time zone, so check every comparison and saved date first. Small.
- `package.json`: `add` and `pnpm` are listed as development packages, probably by accident. Small.
- `package.json`: many minor updates are waiting (Radix UI, AWS SDK, Anthropic SDK). Update them in small groups. Medium.
