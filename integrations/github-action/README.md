# PerfWatch GitHub Action

Marks a release in PerfWatch, or lab-tests a staging build, comments the result on the pull request, and fails the job when it misses the site's lab budgets. It runs [`integrations/ci/perfwatch.sh`](../ci/README.md), the same script other CI systems use.

Save the site's deploy token (Site settings → Install) as a repository secret named `PERFWATCH_TOKEN`.

It's built for two points in a pipeline: `check` mode tests staging on a pull request, after your workflow has deployed the change there; `deploy` mode marks the release once it's merged and live, and PerfWatch's release verdict then measures what it did for real visitors. The check tests whatever staging serves when it runs, so it must come after your staging deploy. See [integrations/ci](../ci/README.md#how-it-fits-your-release).

## Mark a release

```yaml
- uses: getperfwatch/perfwatch/integrations/github-action@v1
  with:
    url: https://perfwatch.example.com
    token: ${{ secrets.PERFWATCH_TOKEN }}
    release: ${{ github.ref_name }}   # optional, defaults to the commit SHA
```

## Check staging before going live

The staging host must be listed on the site's **Staging checks** page.

```yaml
- uses: getperfwatch/perfwatch/integrations/github-action@v1
  id: perf
  with:
    url: https://perfwatch.example.com
    token: ${{ secrets.PERFWATCH_TOKEN }}
    mode: check
    base-url: https://staging.example.com
    paths: / /checkout/cart     # optional, defaults to the site's lab pages
    devices: mobile             # optional
    accessibility: true         # optional, also fail on new serious or critical accessibility issues
    timeout-minutes: 20         # optional
```

The job fails when any page misses a budget or gets noticeably slower than live. It prints a line per page, adds the result to the job summary, and sets two outputs: `status` (`passed` or `failed`) and `report-url`.

On a `pull_request` run it also comments a table of the results on the pull request, and updates that comment on later pushes. That needs `permissions: pull-requests: write` in the job. Pull requests from forks get no secrets, so the step skips and passes there.

With one shared staging, run this step in the same job as your staging deploy and give that job `concurrency: { group: staging, cancel-in-progress: false }`, so two pull requests can't deploy over each other before their checks run. A lock on a separate check job leaves the deploy outside it. GitHub keeps one run waiting, and a newer one replaces it; see [When it runs](../ci/README.md#when-it-runs).

## Inputs

| Input | Default | |
|---|---|---|
| `url` | required | Your PerfWatch address |
| `token` | required | The site's deploy token |
| `mode` | `deploy` | `deploy` or `check` |
| `release` | commit SHA | Release name shown in PerfWatch |
| `base-url` | | `check`: the staging address |
| `paths` | site's lab pages | `check`: paths separated by spaces |
| `devices` | site's lab devices | `check`: `mobile`, `desktop` or both |
| `accessibility` | `false` | `check`: also scan the pages on staging and production, and fail on serious or critical accessibility issues production doesn't have. `warn` reports them without failing. Issues a recent production scan found on other pages, or marked accepted or not a real problem, don't count. Guidance only, not legal advice. |
| `timeout-minutes` | `20` | `check`: how long to wait |
| `github-token` | the workflow's token | `check`: used to comment on the pull request |

Site settings in PerfWatch also shows a ready-made workflow with your address filled in.
