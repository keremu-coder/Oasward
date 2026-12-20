#!/usr/bin/env python3
"""Regenerates db/core/recovery/073_resume.sql from db/core/073_freeze_step_up.sql. Run from the repository root after any change to 073.
db/tests/79 proves the result completes a half-applied 073 to the same catalog state as a normal migration, so a stale resume script fails the test."""
import re
s = open('db/core/073_freeze_step_up.sql').read()
pre = s[s.index('-- Precondition: 073 builds on 071.'):s.index('set role oasward_core;')]
body = s[s.index('set role oasward_core;'):]
body = body.replace("alter table step_up_events add column action", "alter table step_up_events add column if not exists action")
body = body.replace("create function core.", "create or replace function core.")
body = body.replace("create trigger step_up_action_guard", "drop trigger if exists step_up_action_guard on step_up_events;\ncreate trigger step_up_action_guard")
body = body.replace("drop function core.set_payment_freeze(uuid, uuid, boolean, text, text);", "drop function if exists core.set_payment_freeze(uuid, uuid, boolean, text, text);")
body = body.replace("create table totp_steps_used", "create table if not exists totp_steps_used")
body = body.replace("create table step_up_spend_ctx", "create table if not exists step_up_spend_ctx")
head = '''-- RESUME script for migration 073. NOT a migration (outside db/core/*.sql). Use only to finish 073 on a database where 073 stopped halfway
-- (see "Forward recovery for 073" in docs/OASWARD_PAYMENT_FREEZE_AND_SECURITY_AUDIT.md). It is 073 made repeatable: every statement can be run again.
-- It never touches migration 071's triggers or tables, so the freeze guards on payments, holds, dispatches, payroll and crew sheets stay enforced throughout.
-- Generated from 073 by db/core/recovery/make_073_resume.py (create becomes create or replace / if not exists; the old setter is dropped only if present).
-- db/tests/79 proves a database finished by this file is identical, object for object, to one migrated normally. Run it in ONE transaction.
-- Never run against a persistent database without a verified backup and written approval.
begin;
'''
open('db/core/recovery/073_resume.sql', 'w').write(head + pre + body.rstrip() + "\ncommit;\n")
