# PerfWatch in CI

`perfwatch.sh` marks a release, or lab-tests a staging build and fails the job when a page misses the site's budgets or gets noticeably slower than production. It needs only `sh`, `curl` and `jq`.

| | How to run it | Result on the pull request | Token for that |
|---|---|---|---|
| GitHub | `getperfwatch/perfwatch/integrations/github-action@v1` | A comment, updated on each push, plus the job summary and error annotations | The workflow's own token, with `pull-requests: write` |
| Bitbucket | A step with `image: ghcr.io/getperfwatch/perfwatch-ci:1` | A Code Insights report and the Tests tab, with no token; a comment too if you add a token | `PERFWATCH_BITBUCKET_TOKEN` (optional) |
| Anything else | The image, or the script from `APP_URL/ci/perfwatch.sh` | `perfwatch-report/junit.xml` for your CI's test report | |

Site settings → Install in PerfWatch shows each config with your address filled in, and your staging host once it's listed under Staging checks.

## How it fits your release

It's two steps, at two points in your pipeline:

1. **Before release: check staging.** On a pull request, your pipeline deploys the change to staging, then runs `perfwatch.sh check`. PerfWatch lab-tests whatever staging is serving at that moment and compares it with production. It doesn't deploy anything itself and can't tell which code staging is running, so run the check after your staging deploy has finished, and don't let anything else deploy to the same staging in between: another pull request, another branch's pipeline or a person (see [When it runs](#when-it-runs)).
2. **On release: mark it.** When the change is merged to `main` (or `master`) and deployed to live, run `perfwatch.sh deploy`. That puts a release marker on PerfWatch's charts, and its release verdict then compares real visitors before and after. That is the measure of what the change did to live; the staging check is a lab prediction made before it.

## When it runs

The check runs when a pull request is opened and again on each push to it, so the result on the pull request follows its latest code, except where a lock below drops or holds a run. On GitHub that's `on: pull_request`, and the comment is updated in place; on Bitbucket it's the `pull-requests` pipeline. Bitbucket runs that pipeline only for branches in the same repository, not forks.

With one shared staging, nothing else may deploy to it during a check, or the check measures the other code. The configs below lock staging from the deploy until the check has finished. The lock only covers jobs that take part in it, so give any other pipeline that deploys to this staging (a `develop` branch, say) the same group on GitHub, or `deployment: staging` on Bitbucket.

- **GitHub:** `concurrency: { group: staging, cancel-in-progress: false }` on the job that deploys and checks. Keep the deploy and the check in that one job: a lock on a separate check job leaves the deploy outside it. While one run holds staging, one more can wait. A newer run, from any pull request, replaces the waiting one, which is then cancelled without a check or comment; that pull request's next push, or **Re-run jobs**, checks it. Pull requests from forks don't run the job, as they get no secrets.
- **Bitbucket:** a `stage` with `deployment: staging` around both steps. Bitbucket doesn't queue deployments: any later pipeline that deploys to staging is **halted**, including the same pull request's next push, and someone presses **Resume** on it once the first has finished. Resume only the newest push of each pull request, or staging (and the result) ends on older code. Steps inside the stage can't set their own `deployment`, `trigger: manual` or `condition`, so take those off your deploy step when you move it in. Staging's deployment variables now apply to the check too, and win over repository variables of the same name, such as `PERFWATCH_TOKEN`. A step in the stage can be rerun only while no newer deployment to staging has happened; after one, rerun the whole pipeline or push again.

Both configs also set a time limit, so a hung deploy can't hold staging for hours. If the check gives up waiting (`PERFWATCH_TIMEOUT`) or the job is cancelled, it's stopped in PerfWatch too, so its remaining tests don't run later against the next deploy.

If each pull request gets its own staging (a preview environment), it needs no lock: leave out the `concurrency` block on GitHub, and on Bitbucket use the two steps on their own, without the `stage`. PerfWatch only tests hosts listed exactly under Staging checks, so per-pull-request addresses each have to be listed there first.

## Setting it up

1. Copy the site's deploy token from Site settings → Install, and save it in your CI as a secret named `PERFWATCH_TOKEN`.
2. To check staging, list its host on the site's **Staging checks** page.
3. Add PerfWatch's steps to your existing deploy pipeline, each right after the deploy it depends on: the check after the pull request's staging deploy, the release marker after the live deploy. The examples below show where; the `Deploy to ...` steps stand in for your own. Site settings → Install has the same configs with your addresses filled in (staging once its host is listed).

### GitHub

```yaml
# your deploy workflow
on:
  push:
    branches: [main]
  pull_request:
jobs:
  staging:
    if: github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository
    runs-on: ubuntu-latest
    timeout-minutes: 45
    concurrency:
      group: staging
      cancel-in-progress: false
    permissions:
      contents: read
      pull-requests: write
    steps:
      - uses: actions/checkout@v4
      - name: Deploy to staging
        run: ./deploy.sh staging   # your staging deploy
      - name: PerfWatch staging check
        uses: getperfwatch/perfwatch/integrations/github-action@v1
        with:
          url: https://perfwatch.example.com
          token: ${{ secrets.PERFWATCH_TOKEN }}
          mode: check
          base-url: https://staging.example.com

  live:
    if: github.event_name == 'push'
    runs-on: ubuntu-latest
    concurrency:
      group: production
      cancel-in-progress: false
    steps:
      - uses: actions/checkout@v4
      - name: Deploy to live
        run: ./deploy.sh production   # your live deploy
      - name: Mark the release in PerfWatch
        uses: getperfwatch/perfwatch/integrations/github-action@v1
        with:
          url: https://perfwatch.example.com
          token: ${{ secrets.PERFWATCH_TOKEN }}
```

If your deploys are separate jobs, the release marker can go in its own job with `needs:` on the live deploy job. Keep the staging check in the same job as the staging deploy, so the lock covers both.

See [the action's README](../github-action/README.md) for every input.

### Bitbucket Pipelines

```yaml
# bitbucket-pipelines.yml
pipelines:
  pull-requests:
    '**':
      - stage:
          name: Staging
          deployment: staging
          steps:
            - step:
                name: Deploy to staging
                max-time: 30
                script:
                  - ./deploy.sh staging   # your staging deploy
            - step:
                name: PerfWatch staging check
                image: ghcr.io/getperfwatch/perfwatch-ci:1
                max-time: 30
                script:
                  - export PERFWATCH_URL=https://perfwatch.example.com
                  - export PERFWATCH_BASE_URL=https://staging.example.com
                  - perfwatch check

  branches:
    main:
      - step:
          name: Deploy to live
          deployment: production
          script:
            - ./deploy.sh production   # your live deploy
      - step:
          name: Mark the release in PerfWatch
          image: ghcr.io/getperfwatch/perfwatch-ci:1
          script:
            - export PERFWATCH_URL=https://perfwatch.example.com
            - perfwatch deploy
```

- Add `PERFWATCH_TOKEN` under Repository settings → Repository variables, and tick **Secured**.
- The result shows in the pull request's **Reports** panel (Code Insights) and the step's **Tests** tab. Neither needs a token.
- For a comment on the pull request too, add one of these as a secured variable:
  - `PERFWATCH_BITBUCKET_TOKEN`: a repository or workspace access token with pull request write access.
  - Or, on plans without access tokens, an Atlassian API token with Bitbucket's `write:pullrequest` scope in `PERFWATCH_BITBUCKET_TOKEN`, and its account's email in `PERFWATCH_BITBUCKET_USER`.

### Other CI systems

```sh
curl -fsS https://perfwatch.example.com/ci/perfwatch.sh -o perfwatch.sh

# after your staging deploy
PERFWATCH_URL=https://perfwatch.example.com PERFWATCH_BASE_URL=https://staging.example.com sh perfwatch.sh check

# after your live deploy
PERFWATCH_URL=https://perfwatch.example.com sh perfwatch.sh deploy
```

Point your CI's test report at `perfwatch-report/junit.xml`. It doesn't comment on pull requests outside GitHub and Bitbucket. GitLab support is planned.

## Variables

| Variable | Default | |
|---|---|---|
| `PERFWATCH_URL` | required | Your PerfWatch address |
| `PERFWATCH_TOKEN` | required | The site's deploy token. Without it the script skips and exits 0, as on pull requests from forks, which don't get secrets. |
| `PERFWATCH_RELEASE` | the commit SHA | Release name shown in PerfWatch |
| `PERFWATCH_BASE_URL` | | `check`: the staging address |
| `PERFWATCH_PATHS` | the site's lab pages | `check`: paths, separated by spaces |
| `PERFWATCH_DEVICES` | the site's lab devices | `check`: `mobile`, `desktop` or both |
| `PERFWATCH_A11Y` | `false` | `check`: `true` also fails on new serious or critical accessibility issues; `warn` reports them only |
| `PERFWATCH_TIMEOUT` | `20` | `check`: minutes to wait |
| `PERFWATCH_REPORT_DIR` | `perfwatch-report` | `check`: where `report.md`, `junit.xml` and `check.json` go |

Exit codes: 0 passed, 1 failed, 2 PerfWatch refused the request or the check timed out. After a 2, push again or rerun the job (on Bitbucket, the whole pipeline if staging has been deployed since).

## Tests

`test/run.sh` runs the script against a stand-in for PerfWatch, GitHub and Bitbucket (`test/mock.php`). It needs `php`, `curl` and `jq`. Set `TEST_SH=dash` to try another shell.
