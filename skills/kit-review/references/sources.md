# Research provenance and design decisions

Relevant sections reviewed 2026-12-08. This skill is an original synthesis; no third-party skill
package, script or instruction block is bundled. Linked works keep their own
licences. MIT in this package applies to its original instructions/helper code,
not to upstream documents. Research breadth is not a claim of security certification,
scientific validation, legal novelty or patent protection.

## Skill/workflow sources actually inspected

| Source | Version/evidence | Idea used; deliberate adaptation |
| --- | --- | --- |
| [Agent Skills specification](https://agentskills.io/specification) | Live specification, reviewed date above | Portable SKILL.md plus optional references; concise discoverable metadata |
| [OpenAI skill authoring](https://learn.chatgpt.com/docs/build-skills) | Official guide and locally supplied skill-creator | Progressive disclosure, scoped triggers, realistic validation; no universal workflow takeover |
| [GitHub Spec Kit SDD](https://github.com/github/spec-kit/blob/v1.4.8/docs/reference/agentic-sdd.md) | v1.4.8; file blob `cf1faaae0302aaa93ee3b793c3850a8db24da83c` | Requirement/plan/task reconciliation and implementation completeness; documents alone do not pass runtime checks |
| [Superpowers verification](https://github.com/obra/superpowers/blob/main/skills/verification-before-completion/SKILL.md) | File blob `7d45333cc4a49c57a80df6c1fe2fa777a207afbc` | Evidence for completion claims; permit justified same-source evidence reuse instead of repeating the full suite in every message |
| [Trail of Bits differential review](https://github.com/trailofbits/skills/blob/main/plugins/differential-review/skills/differential-review/SKILL.md) | File blob `536e9258092876017b098f1712a92e7d06bb1480` | Risk, affected callers and concrete impact; avoid size-only classification and automatic full-history/deep scans |
| [Community evidence-review](https://github.com/itsmostafa/agent-skills/blob/main/skills/evidence-review/SKILL.md) | File blob `2be2ddfc12fa7ce8c43da39c54ea7b40f4f73940` | Findings tied to reproducible behavior or labelled traces; critical unknowns get INCOMPLETE rather than a reassuring partial pass |
| [Community implementation-review](https://github.com/mqmalagris/agent-skills/blob/main/skills/implementation-review/SKILL.md) | File blob `15c286290c68ace22e396f0028961090d73eeaa8` | Acceptance-to-test traceability and test integrity; no mandatory seven-agent fan-out or model/vendor dependency |
| [Community testing-philosophy](https://github.com/mqmalagris/agent-skills/blob/main/skills/testing-philosophy/SKILL.md) | File blob `2081e321ac0eea098eb5be680aa9dc981c964c07` | User-observable contracts and meaningful tests; do not mandate new end-to-end tests for every reversible cosmetic change |
| [Anthropic webapp-testing](https://github.com/anthropics/skills/blob/main/skills/webapp-testing/SKILL.md) | File blob `4726215301db64a0cc4d41fc3219c61f37a30f4a` | Inspect actual rendered UI; reuse helper tools without flooding context. Prefer Playwright assertions over blanket network-idle/fixed waits |
| [OpenAI security best practices](https://github.com/openai/skills/blob/main/skills/.curated/security-best-practices/SKILL.md) | File blob `45ccbd8d671c4c4cc3e7e0645a16a3f80ec50de7` | Framework-aware security references and deployment context; no automatic full security report for unrelated work |
| [OpenAI threat-model skill](https://github.com/openai/skills/blob/main/skills/.curated/security-threat-model/SKILL.md) | Published file inspected via web | Concrete assets/boundaries/attacker capability; a full threat model is conditional, not a prerequisite for every kit |

GitHub blob identifiers record inspected content, not repository commit IDs. Branch
links may evolve; retrieve the recorded blob through GitHub's repository blob API
when comparing the researched version. No external skill was installed or executed.

## Engineering references

- [Google code-review guidance](https://google.github.io/eng-practices/review/reviewer/looking-for.html): design/functionality, relevant edge cases and test quality; avoid subjective style churn.
- [Playwright best practices](https://playwright.dev/docs/best-practices): user-visible behavior, isolation, stable locators and retrying assertions.
- [Playwright API testing](https://playwright.dev/docs/api-testing): request-level contracts and server postconditions; not proof of a browser journey by itself.
- [OWASP ASVS 5.0.0](https://asvs.owasp.org/): select verifiable security controls for the affected surface; no blanket compliance claim.
- [OWASP API Security Top 10 (2023)](https://api-security.owasp.org/editions/2023/en/0x11-t10/): object/property/function authorization, resource bounds and external API trust.
- [W3C WCAG 2.2 quick reference](https://www.w3.org/WAI/WCAG22/quickref/): relevant keyboard, focus, names/errors, layout and contrast checks; an automated scan alone is not conformance.
- [Codex code review](https://learn.chatgpt.com/docs/code-review): inspect the actual diff and latest evidence; reviews and posting/approving/merging are separate actions.
- [Nielsen's 10 usability heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/): inspected 2026-12-08; use task-centered interaction principles alongside the target's approved design, not a mandatory visual style.
- [Nielsen's severity guidance](https://www.nngroup.com/articles/how-to-rate-the-severity-of-usability-problems/): inspected 2026-12-08; prioritize by impact, observed frequency and persistence; do not invent unknown prevalence or a universal aggregate UX score.

## Maintenance refresh: 2026-12-08

The following upstream instructions and their licence files were inspected for
the evaluation upgrade. SHA-256 values identify UTF-8 text retrieved through the
connector, not a verified upstream Git commit/blob. Earlier blob IDs above retain
their historical meaning. No upstream scripts or instruction blocks are bundled.

| Source | Retrieved text SHA-256 | Licence inspected | Adaptation |
| --- | --- | --- | --- |
| [Anthropic skill-creator](https://github.com/anthropics/skills/blob/main/skills/skill-creator/SKILL.md) | `dcd4803e61e913e6fc27294184cd3a71f09f5e924ff20c8a9a20173e7b3c2bcf` | [Apache 2.0](https://github.com/anthropics/skills/blob/main/skills/skill-creator/LICENSE.txt) | Frozen baseline/candidate comparisons, explicit metrics and token/time limits; no mandatory agent fan-out on ordinary kits |
| [Trail of Bits differential review](https://github.com/trailofbits/skills/blob/main/plugins/differential-review/skills/differential-review/SKILL.md) | `f9af6a8193fc1a9f8ca3c54bb8d19095a5f20c9472ca6d014488bbde50b67da0` | [CC BY-SA 4.0](https://github.com/trailofbits/skills/blob/main/LICENSE) | Concrete call paths, authority and effect; no automatic whole-history audit or size-only risk classification |
| [Superpowers requesting review](https://github.com/obra/superpowers/blob/main/skills/requesting-code-review/SKILL.md) | `2180e14a448e9410bec88e6646a2d1f0ce7fdd58de27388c1e052e929679d2bc` | [MIT](https://github.com/obra/superpowers/blob/main/LICENSE) | Independent context containing requirements and exact source; verify findings instead of treating a reviewer's verdict as proof |

## Repository context

Project-specific rules are discovered from the target repository's own
instructions and relevant requirements during each review. This package does
not bundle a named project's rules, private data or credentials. The workflow
works without Spec Kit commands, a browser or a specific cloud tool; unavailable
critical checks remain explicit gaps rather than fabricated passes.
