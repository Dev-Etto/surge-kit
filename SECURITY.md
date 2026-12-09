# Security policy

## Supported versions

Only the latest minor version receives fixes.

| Version | Supported |
| ------- | --------- |
| 0.7.x   | Yes       |
| < 0.7   | No        |

## Reporting a vulnerability

Please do not open a public issue for a security problem. Report it privately through [GitHub's private vulnerability reporting](https://github.com/Dev-Etto/surge-kit/security/advisories/new) instead.

Include what you can:

- the version of surge-kit and of Node.js;
- a minimal snippet or configuration that triggers the problem;
- what happens and what you expected.

You will get an answer within 7 days. Once the problem is confirmed, a fix is released as soon as possible, and the advisory is published with credit to you, unless you prefer otherwise.

## Scope

surge-kit runs inside your process and wraps your own calls. Problems in how it does that are in scope, for example a configuration or input that makes a relay, queue or cache grow without bound, leak timers, or stop recovering.
