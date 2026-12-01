# Incident response

A first runbook built only from controls that exist. No on-call team or monitoring service exists yet; a person has to notice.

## First hour, any incident
1. Write down the time and what was seen. Keep screenshots.
2. Decide the kind: a stolen phone or code, a wrong payment, a suspected insider, a data leak, or the site is down.

## By kind
- **Stolen phone or leaked code:** the owner ends that seat's sessions and changes the code (registry screen). The person's old sessions stop working because the session generation moves on. If it was the owner's phone, use the owner recovery key (made in advance; not yet tested on a phone).
- **Payment looks wrong:** payments past approval are held by the protection rules; only the owner releases, with a reason, and the hold is never erased. Do not delete anything. The bank, not Oasward, stops money already sent.
- **Suspected insider:** open a case (a different person from the one who opened it must close it), keep evidence as it is, and do not confront anyone from a flag alone; a flag is a reason to look.
- **Site misbehaves after a change:** in Vercel, promote the previous deployment. Database changes are migrations applied by hand; none has a tested rollback script, so check before applying another.
- **Suspected secret leak:** rotate in Vercel and redeploy. Rotating `MAVREN_SESSION_SECRET` signs everyone out. Do not rotate `OASWARD_ACCOUNT_KEY` casually: sealed numbers need the old key to re-seal (script supports `OASWARD_ACCOUNT_KEY_OLD`).
- **Data leak affecting people:** the Nigeria Data Protection Act expects notice to the regulator and affected people within 72 hours of becoming aware. Ask the lawyer in advance who sends it.

## Gaps
No alerting on errors, no security contact page, no tested tabletop exercise, no audit-log export for a customer's own investigators.
