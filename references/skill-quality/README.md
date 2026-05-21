# Skill Quality

Quality checklist for reviewing agent skills before publishing or installing them.

## Metadata

- `name` is short, kebab-case, and action-oriented.
- `description` clearly says what the skill does and when an agent should use it.
- Tags include task, tool, role, and domain words users are likely to search.
- Provider metadata reflects real compatibility.

## Body

- The skill has clear Inputs, Steps, Output, and Guidelines sections.
- Steps are procedural and specific enough for an autonomous agent.
- The skill avoids generic advice that the model already knows.
- The output format is explicit enough to be reusable.
- Risky actions include validation or confirmation guidance.

## Discoverability

- The description includes likely trigger phrases.
- Category placement matches user expectations.
- Similar skills are differentiated by purpose.
- Long examples or domain references are split into reference files.

## Safety

- The skill does not instruct the agent to bypass user consent, exfiltrate data, hide actions, or run destructive commands without review.
- External network, shell, credential, and deployment steps are scoped and validated.
- Security-sensitive skills distinguish evidence from assumptions.

## Maintenance

- Version and source metadata are present when available.
- The skill can be updated without breaking local customizations.
- Examples and commands match the current repository or tool version.
