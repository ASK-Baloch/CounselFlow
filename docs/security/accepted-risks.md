# Accepted security risks

Known vulnerabilities that cannot be fixed without breaking the locked stack, with the reasoning and a review date. No dependency overrides are used to silence these.

## AR-001: PostCSS advisories in the copy pinned by Next.js

| Field                | Value                                                                                                                                                                                                                                                                                                  |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Advisories           | [GHSA-qx2v-qp2m-jg93](https://github.com/advisories/GHSA-qx2v-qp2m-jg93), [GHSA-6g55-p6wh-862q](https://github.com/advisories/GHSA-6g55-p6wh-862q), [GHSA-fxqj-rqcc-2cmp](https://github.com/advisories/GHSA-fxqj-rqcc-2cmp), [GHSA-r28c-9q8g-f849](https://github.com/advisories/GHSA-r28c-9q8g-f849) |
| `npm audit` severity | High (`postcss`), Moderate (`next`, via its PostCSS dependency)                                                                                                                                                                                                                                        |
| Affected package     | `postcss` 8.4.31, pinned inside `next` 15.5.29 (`node_modules/next/node_modules/postcss`)                                                                                                                                                                                                              |
| Not affected         | The project's own `postcss` 8.5.34 (used by Tailwind CSS and autoprefixer) is patched                                                                                                                                                                                                                  |
| Date accepted        | 2026-11-29                                                                                                                                                                                                                                                                                             |
| Review date          | 2027-01-31                                                                                                                                                                                                                                                                                             |

### Why exposure is low

- Next.js uses this PostCSS copy at build time only.
- It processes the project's own stylesheets. The application accepts no user-supplied CSS, so an attacker has no way to feed crafted CSS or `sourceMappingURL` comments into it.

### What would remove it

- A Next.js 15.x patch release that updates its pinned PostCSS, or
- An accepted ADR to upgrade to Next.js 16 (a major upgrade under the locked stack, see `CLAUDE.md` section 2).

`npm audit` currently offers only the Next.js 16 upgrade (`npm audit fix --force`), which is a breaking change.
