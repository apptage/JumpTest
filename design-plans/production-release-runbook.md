# Production release runbook: audit stages 1–13

Written 17 Dec 2026 (audit stage 14). **Nothing here runs without the owner's explicit go-ahead.**
Staging `a1eaa64` is the release candidate. Production `main` is `9af8379` (workload stages 3–5).
`main` is an ancestor of `staging`, so the code goes up as a fast-forward with no merge and no force.

**Owner's decisions (17 Dec):** release both held access files with the rest, in version order; add the
history records now on both servers for files already present.

## What production is missing (checked 17 Dec, by looking for each file's objects)

| File | Production | Staging |
|---|---|---|
| everything up to `202612150001`, plus `202612180001`–`202612300001` | present | present |
| `202612160001_read_scope` (held, decision 6) | **missing** | present |
| `202612170001_department_manager` (held, decision 6) | **missing** | present |
| `202612310001`–`202612310007` (this audit) | **missing** | present |

The history table (`supabase_migrations.schema_migrations`) stops at `202612090001` on **both** servers:
everything after was applied by hand as single files. See step 6.

**Prerequisites on production (checked):**
- `pg_cron` is available but not switched on; `0001` and `0004` switch it on themselves.
- The sign-up trigger `on_auth_user_created` and the `release_project` function exist.
- No function or rule is changed by both the held files and the seven new ones, so version order is safe.
  That is the order staging ran them in.

## Order (database first: old code works with the new database, new code needs it)

Never run `supabase db push`: the CLI is linked to production and would apply every file it thinks is missing.
Apply one file at a time, each wrapped in `begin; … commit;`:

```
{ echo "begin;"; cat supabase/migrations/<file>; echo "commit;"; } > /tmp/apply.sql
supabase db query --linked --yes -f /tmp/apply.sql
```

| # | File | What it does | Verify (read-only) | Undo |
|---|---|---|---|---|
| 1 | `202612160001_read_scope` | people read only their projects (Admin, PM, Manager: all) | `select count(*) from pg_proc where proname='can_see_project'` = 1 | `stage2-read-scope-rollback.sql` |
| 2 | `202612170001_department_manager` | the Manager role's powers | `manages_team_project` exists | `stage3-manager-rollback.sql` |
| 3 | `202612310001_daily_reminders` | reminders at 08:00 PKT, Mon–Fri (cron `daily-reminders`) | `select jobname from cron.job` lists it | `daily-reminders-rollback.sql` |
| 4 | `202612310002_bulk_completion` | complete a module's tasks with a reason | `wbs_bulk_completions` exists | `bulk-completion-rollback.sql` |
| 5 | `202612310003_bug_developer` | who fixes a bug; Overdue = with the developer ≥5 days | `bugs.assigned_to` exists | `bug-developer-rollback.sql` |
| 6 | `202612310004_timer_still_working` | "Still working?" and the 10h auto-stop (cron `timer-auto-stop`) | `time_logs.still_working_at` exists | `timer-still-working-rollback.sql` |
| 7 | `202612310005_bug_sort_urgent` | "Most urgent first" bug sort | `list_bugs` mentions `urgent` | `bug-sort-rollback.sql` |
| 8 | `202612310006_accounts_permissions` | new sign-ups wait for an Admin; only Admins delete projects | `profiles.pending_approval` exists; 0 people pending | `accounts-rollback.sql` |
| 9 | `202612310007_park_old_work` | park old work with a reason | `bugs.parked_at` exists; 0 parked | `park-rollback.sql` |

Right after step 9:

**10. Account functions** (from the committed code):

```
supabase functions deploy admin-update-user --project-ref vjbzjgowhdzwomthsmsr
supabase functions deploy admin-user-status --project-ref vjbzjgowhdzwomthsmsr
supabase functions deploy admin-create-user --project-ref vjbzjgowhdzwomthsmsr
```

Undo: redeploy each from `9af8379`.

**11. Code:**
```
git fetch origin
git merge-base --is-ancestor origin/main origin/staging   # must succeed
git push origin origin/staging:main                        # fast-forward, never --force
```
GitHub Actions (`deploy.yml`) builds and deploys to Vercel on the push. Undo: push `9af8379` back only with
the owner's say-so (that is a force push), or revert commits on top.

Between step 8 and step 11 (minutes), a brand-new sign-up has no role and sees an empty app until the new code
is live and an Admin approves them. Do steps 8–11 back to back.

## After release: check (read-only, then on screen)

- People: 0 waiting for approval; every existing person still has their role.
- Team Lead, Developer, QA and PM each sign in: Home loads, numbers match staging's behaviour, Help opens,
  the first-run guide shows once.
- A Developer can't see another team's project (read scope); an Admin sees all.
- Next morning 08:00 PKT: `cron.job_run_details` shows `daily-reminders` succeeded and reminders arrived.
- 23:30 PKT: `timer-auto-stop` ran.

## Before release: still to confirm on staging

- The first `daily-reminders` run: 08:00 PKT on 17 Dec. No run yet when checked at 01:45 PKT.
- The first `timer-auto-stop` run: 23:30 PKT. No run was recorded when checked.

## 6. History table (records only, both servers)

After each file is confirmed present, add its row so the CLI's view matches reality:
```
insert into supabase_migrations.schema_migrations (version, name)
values ('202612100001', 'time_log_precise'), …
on conflict (version) do nothing;
```
- **Staging:** all 26 files from `202612100001` to `202612310007`. Each was checked present on 17 Dec.
- **Production:** the 17 present today (`202612100001`–`202612150001`, `202612180001`–`202612300001`).
  Add the other nine as part of the release, after each is verified.

This changes no app data. It means a future `supabase db push` won't try to re-run files that are already
there. It does not make `db push` safe to use without checking.

## Not in this release

- Tab switching showed a full-page loading screen locally (finding 54). It needs measuring on production while
  signed in. That is a read-only check the owner does, or I do with their sign-in.
