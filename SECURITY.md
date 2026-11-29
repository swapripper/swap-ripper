# Security policy

Swap Ripper moves real money for AI agents, so security reports are taken seriously.

## Reporting a vulnerability

Please **do not open a public issue** for security problems. Report them privately:

- **GitHub private reporting:** [Report a vulnerability](https://github.com/swapripper/swap-ripper/security/advisories/new)
- **Email:** swapripperhq@gmail.com (put "SECURITY" in the subject)

Include what you found, how to reproduce it, and what an attacker could do with it. You'll get an acknowledgement within 72 hours, and we'll keep you updated until it's fixed. Please give us a reasonable time to fix the issue before disclosing it publicly.

## In scope

- The live service at `https://swap-ripper.szydlow45.workers.dev` (MCP, REST API, payment links, wallet links, paywalls, spending policies)
- The code in this repository

Especially interesting: anything that could send funds somewhere other than where the user asked, bypass spending limits or approvals, forge receipts or wallet links, or leak data.

## Out of scope

- The NEAR Intents and Relay networks themselves (please report those to their teams)
- Denial-of-service and rate-limit testing against the live service
- Reports from automated scanners without a demonstrated impact

## How Swap Ripper limits risk

- **Non-custodial:** Swap Ripper never holds funds. Each payment uses a one-time deposit address on the settlement network.
- **Signed artifacts:** receipts and wallet links are HMAC-signed, so they can't be altered.
- **Screening:** addresses on the U.S. Treasury OFAC sanctions list are refused.
- **Caps and controls:** $1,000 maximum per payment; optional spending policies with daily caps, allowed recipients and owner approval.
- **Open source:** every line that runs is in this repository.

Machine-readable contact details: [`/.well-known/security.txt`](https://swap-ripper.szydlow45.workers.dev/.well-known/security.txt)
