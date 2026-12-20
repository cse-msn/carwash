---
name: carwash-skills-maintenance
description: How to keep this project's skills and progress log current. Use at the end of every phase or whenever a decision, assumption, schema change, or business rule changes.
---

# Maintaining skills

1. When a decision/assumption is made or a rule changes, edit the relevant `carwash-*` skill in the same change (single source of truth). Keep each skill focused and under ~100 lines.
2. Record new assumptions in `docs/DECISIONS.md` (date, decision, reason) and mention the skill updated.
3. After each phase, update `docs/PROGRESS.md`: phase, what is implemented AND tested, what is not, known limitations. Only mark "done" if tests ran.
4. If a skill contradicts the code, fix whichever is wrong and note it in DECISIONS.md.
5. Add a new skill (e.g. `carwash-android-conventions`, `carwash-import-export`) when a topic recurs across tasks. Skill `description` must say what it does and when to use it.
6. Never put secrets, customer data, or personal emails in skills.

Skill index: overview, database-conventions, payments-ledger, whatsapp-reminders, photo-retention, security-privacy, deployment-accounts, skills-maintenance.
