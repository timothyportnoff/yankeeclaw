# Secret Agent Santa — working agreement

## Working agreement

- Check the project root (`/srv/secret-agent-santa/app`), applicable instructions, working changes and current phase (`docs/ROADMAP.md`).
- Read only relevant docs.
- Run existing safe checks first: `npm run check`, `npm run build`, tests when present.
- Inspect scripts before invoking them.
- Preserve user work and repository conventions. npm only; one lockfile.
- Implement one scoped change.
- Verify versions, APIs, assets and permissions before relying on them.
- Keep secrets, raw assets, reports and temporary work out of public builds (`../secrets`, `../assets`, `reports/`, `scratch/` are ignored).
- Update existing docs in place.

## Play

- Support 4–64 seats in a single exchange.
- Keep human and agent moves equivalent.
- Spectators observe.
- Explain the next choice.
- Protect surprises and keep turns finite.
- Make core actions usable without 3D.
- Server rules determine ownership.
- Rendering, chat and model output never authorize moves.

## Protect

- Check membership, role, current controller, state version and legality for every action.
- Limit each audience to its own data, including streams, recovery and logs.
- Never print tokens.
- Bound agent tools, time and cost.
- Disable hosted admission if isolation fails.
- Humans approve all purchases.
- Use disposable test resources.
- Never reset a real database, overwrite unrelated work or deploy as part of a coding task.

## Finish

- Test the changed behavior and its failure cases.
- Inspect the final diff.
- Report any unverified assumptions.
- Keep the README accurate.
- Record the next dependency once in the roadmap.
