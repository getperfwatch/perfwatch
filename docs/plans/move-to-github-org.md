# Plan: move PerfWatch from `benwake1` to a GitHub organisation

Status: organisation `getperfwatch` created (2026-12-05); repo not transferred yet.

Why: move the project off a personal account. Now is a cheap time: only one public release (v1.1.0), so few installs depend on the old names.

## What GitHub moves for us

Transfer ownership (repo Settings → Danger Zone) moves code, history, issues, pull requests, releases, tags, stars and Actions. Afterwards GitHub redirects the old web, git and API URLs to the new place, so:

- existing checkouts keep `git pull`-ing,
- the Upgrade page's release check (`api.github.com/repos/benwake1/perfwatch/releases`) keeps working on builds already out there.

The redirects only last while nothing new is created at `benwake1/perfwatch`, so don't reuse that name, and point everything at the new organisation rather than relying on them.

## What it doesn't move: the images

Container packages on `ghcr.io/benwake1` neither move nor redirect. `docker-compose.images.yml` defaults to `ghcr.io/benwake1/perfwatch-app` and `perfwatch-lab-worker`.

`.github/workflows/images.yml` publishes to `ghcr.io/${{ github.repository_owner }}`, so after the transfer new images go to `ghcr.io/getperfwatch` automatically. Existing installs then sit on the last `benwake1` image without any error. Pick one:

- **Announce the switch (simpler).** Leave the last `benwake1` images in place. The first release from the organisation says in its notes to `git pull` (which brings the new default registry) or set `PERFWATCH_REGISTRY=ghcr.io/getperfwatch`. The Upgrade page shows those notes to admins.
- **Publish to both for a release or two.** Add `ghcr.io/benwake1/...` as a second image name in the workflow. The organisation's `GITHUB_TOKEN` can't write to a personal account's packages, so this needs a personal access token with `write:packages` stored as an organisation secret. Remove it after the overlap.

## References to change

Point all of these at `getperfwatch`:

| File | What |
| --- | --- |
| `src/config/perf.php` | default `release_repo` the Upgrade page checks |
| `deploy/changelog.sh` | default repo for release links |
| `docker-compose.images.yml` | default `PERFWATCH_REGISTRY` (`ghcr.io/benwake1`) |
| `install.sh`, `deploy/setup-server.sh` | `org.opencontainers.image.source` label in the image prune filter |
| `README.md` | clone URLs, Releases link, Magento module link |
| `DEPLOY.md`, `docs/self-hosting.md` | clone URLs, `ghcr.io/benwake1` mention |

`git grep -i benwake1 -- ':!CHANGELOG.md'` finds them. Regenerate `CHANGELOG.md` with `./deploy/changelog.sh` afterwards for the new release links.

Note the image prune filter: images built before the move carry the old source label, so for one release prune both labels, or old images pile up on servers.

## Steps

1. ~~Create the organisation~~ Done: `getperfwatch`, free plan, created 2026-12-05.
2. Transfer `benwake1/perfwatch` to it. Transfer `benwake1/magento2-perfwatch-meta` too, so everything is in one place.
3. Check Actions are allowed in the organisation and that workflow permissions let `GITHUB_TOKEN` write packages.
4. On a branch: change the references above, and the workflow if publishing to both. Merge.
5. Cut a release. Check the images appear under `ghcr.io/getperfwatch` and make each package public (Package settings → Change visibility); new packages start private.
6. Update the release notes with how existing installs switch registry.
7. Check from a fresh server: `install.sh` pulls from the new registry, and the Upgrade page finds the release.

## Order with the `upgrade-page` branch

That branch moves with the repo. Point its `release_repo` default at `getperfwatch` before merging it, so the Upgrade page never depends on the redirect.
