# SaloneHire

aliases: Salone Hire, salon hire, SL hire, SaloneWorks, Salone Works, salon walks, SL jobs, CV ranking, SW [src: tools/lavaall-ai/projects.json, 2026-11-26]

## What it is
- SaloneHire is the public brand and GCP project for the SaloneWorks recruitment app; Cloud Run in Iowa, private test. [src: tools/lavaall-ai/handoffs/salonehire.md, 2026-11-25]
- Code: github.com/osman-jalloh-lab/saloneworks; deploy target Cloud Run (deploy/cloudrun/). [src: tools/lavaall-ai/projects.json, 2026-11-26]
- Launch date in the catalog: 2026-12-01. [src: tools/lavaall-ai/projects.json, 2026-11-26]

## Codebase (SaloneWorks)
- SaloneWorks is not a separate business: it is the name of SaloneHire's code, the jobs and applicant platform. The saloneworks repo ships under the public brand SaloneHire. [src: tools/lavaall-ai/handoffs/salonehire.md, 2026-11-25]
- 25 Nov: merged #71 (each CV scanned once), #72 (GitHub Actions: pytest and Postgres 16 migrations), #69 (listing expiry), #70 (share-consent wording, migration 0025). [src: tools/lavaall-ai/projects.json, 2026-11-26]
- 21 stale or superseded PRs were closed; open: #42 (visual polish), #32 (reference only). [src: tools/lavaall-ai/projects.json, 2026-11-26]

## State
- Interview tools (#65) and the listing-expiry job (#66) are in the MVP branch; #69 to #72 merged on 25 Nov, so every PR runs the tests. [src: tools/lavaall-ai/projects.json, 2026-11-26]
- Launch gaps: Tailwind Play CDN, two placeholder candidate pages, placeholder logo. [src: tools/lavaall-ai/projects.json, 2026-11-26]
- Free plan job limit raised from 2 to 5 (migration 0026), merged as d85cd33. [src: github.com/osman-jalloh-lab/saloneworks/pull/73, 2026-11-26]
- DNS for salonehire.com is on hold until Osman has tested. [src: tools/lavaall-ai/handoffs/salonehire.md, 2026-11-25]

## Rules
- Synthetic data only; no real CVs or applicant data. EMAIL_ENABLED stays false. [src: tools/lavaall-ai/handoffs/salonehire.md, 2026-11-25]
- Public prices go on the site only after Osman approves the tiers. [src: tools/lavaall-ai/handoffs/salonehire.md, 2026-11-25]
