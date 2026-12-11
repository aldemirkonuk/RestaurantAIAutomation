# Security policy

## Reporting a vulnerability

Please report suspected vulnerabilities **privately**. Do not open a public
issue, pull request or discussion for a security problem, and do not post
credentials, tokens or personal data anywhere public.

- Email: **<SECURITY_CONTACT_EMAIL>** (placeholder: the maintainers have not
  yet published the address; until they do, use the option below).
- Or use GitHub's private reporting: the repository's **Security** tab,
  **Report a vulnerability**, when it is enabled.

Include what you found, the steps or request that reproduce it, what an attacker
gains, and the affected URL, route or file. A short proof of concept is enough.

## What to expect

- We acknowledge a report within 3 business days.
- We tell you whether we can reproduce it, and keep you updated while we fix it.
- We aim to fix confirmed high and critical issues within 30 days, and will tell
  you if that will not hold.
- We credit you in the fix notes if you want to be named.

## Scope

In scope: the production web app (mudavym.com), the API gateway, the agent
orchestrator, and the code in this repository.

Out of scope: denial-of-service or volumetric testing, social engineering or
physical attacks against staff or restaurants, spam, findings that need a
rooted device or a compromised browser, and third-party services (Supabase,
Vercel, Railway and others) beyond how this project configures them.

## Rules for testing

Test only against accounts you own. Do not read, change or delete another
tenant's data, and stop as soon as you have shown the issue. We will not take
legal action against good-faith research that follows these rules.

## Secrets found in this repository

If you find a credential in the code or in git history, report it the same way
and do not use it. Removing a secret from the history does not make it safe;
the credential is rotated.
