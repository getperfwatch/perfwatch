<?php

namespace App\Support;

use App\Models\Site;

/**
 * Ready-made CI configs for Site settings → Install. Each is a whole deploy
 * pipeline with the user's own deploy steps as placeholders and PerfWatch's
 * step right after each: the staging check after the pull request's staging
 * deploy, the release marker after the live deploy. The check is always in,
 * with a placeholder address until the site has a staging host. The deploy
 * token is never in them; each says which secret to create.
 */
class CiTemplates
{
    /** @return array<string, string> provider => config file */
    public static function all(Site $site, string $base): array
    {
        return ['github' => self::github($site, $base), 'bitbucket' => self::bitbucket($site, $base)];
    }

    /** The staging address, and a note to put after it while it's a placeholder. */
    private static function staging(Site $site): array
    {
        $host = $site->staging_hosts[0] ?? null;

        return $host
            ? ['https://'.$host, '']
            : ['https://staging.example.com', '   # your staging address; also list its host under Staging checks in PerfWatch'];
    }

    public static function github(Site $site, string $base): string
    {
        [$staging, $note] = self::staging($site);

        return <<<YAML
# Your deploy workflow, with PerfWatch added. Keep your own deploy steps (the
# "Deploy to ..." placeholders) and add the PerfWatch step after each one.
# Add the site's deploy token as a repository secret named PERFWATCH_TOKEN.
name: Deploy
on:
  push:
    branches: [main]   # your live branch
  pull_request:
jobs:
  staging:
    # Pull requests from this repository only: a fork's has no secrets to deploy with.
    if: github.event_name == 'pull_request' && github.event.pull_request.head.repo.full_name == github.repository
    runs-on: ubuntu-latest
    timeout-minutes: 45   # your deploy plus the check (20); a hung deploy holds the lock until then
    # Runs when a pull request is opened and on each push to it. One at a time,
    # so another pull request can't deploy over staging before this one's check.
    # Give any other job that deploys to this staging the same group. GitHub keeps
    # one run waiting, so a newer one replaces it; that pull request's next push
    # (or Re-run) checks it. With a staging per pull request, leave this out.
    concurrency:
      group: staging
      cancel-in-progress: false
    permissions:
      contents: read
      pull-requests: write   # for PerfWatch's comment on the pull request
      # Add any your deploy needs, such as id-token: write for cloud sign-in.
    steps:
      - uses: actions/checkout@v4
      - name: Deploy to staging
        run: ./deploy.sh staging   # your staging deploy
      # Before release: lab-tests what staging now serves, comments the result
      # on the pull request and fails the job if a page misses your budgets.
      - name: PerfWatch staging check
        uses: getperfwatch/perfwatch/integrations/github-action@v1
        with:
          url: $base
          token: \${{ secrets.PERFWATCH_TOKEN }}
          mode: check
          base-url: $staging$note

  live:
    if: github.event_name == 'push'
    runs-on: ubuntu-latest
    concurrency:   # one live deploy at a time
      group: production
      cancel-in-progress: false
    steps:
      - uses: actions/checkout@v4
      - name: Deploy to live
        run: ./deploy.sh production   # your live deploy
      # On release: marks it in PerfWatch, whose release verdict then compares
      # real visitors before and after.
      - name: Mark the release in PerfWatch
        uses: getperfwatch/perfwatch/integrations/github-action@v1
        with:
          url: $base
          token: \${{ secrets.PERFWATCH_TOKEN }}

YAML;
    }

    public static function bitbucket(Site $site, string $base): string
    {
        [$staging, $note] = self::staging($site);

        return <<<YAML
# bitbucket-pipelines.yml: your pipeline, with PerfWatch added. Keep your own
# deploy steps (the "Deploy to ..." placeholders) and add the PerfWatch step
# after each one.
# Repository settings → Repository variables: add PERFWATCH_TOKEN, the site's
# deploy token, and tick Secured. Optional, for a comment on the pull request:
# PERFWATCH_BITBUCKET_TOKEN, an access token with pull requests: write.
pipelines:
  # Runs when a pull request is opened and on each push to it. The stage holds
  # the staging environment through the deploy and the check, so another
  # pipeline can't deploy over staging in between: Bitbucket halts it until
  # someone presses Resume (on the newest push only). Steps in the stage can't
  # have their own deployment, trigger: manual or condition, and Staging
  # deployment variables apply to both steps. With a staging per pull request,
  # use the two steps without the stage.
  pull-requests:
    '**':
      - stage:
          name: Staging
          deployment: staging
          steps:
            - step:
                name: Deploy to staging
                max-time: 30   # minutes; a hung deploy holds staging until then
                script:
                  - ./deploy.sh staging   # your staging deploy
            # Before release: lab-tests what staging now serves. The result shows in
            # the pull request's Reports panel and Tests tab, and the step fails if a
            # page misses your budgets.
            - step:
                name: PerfWatch staging check
                image: ghcr.io/getperfwatch/perfwatch-ci:1
                max-time: 30
                script:
                  - export PERFWATCH_URL=$base
                  - export PERFWATCH_BASE_URL=$staging$note
                  - perfwatch check

  branches:
    main:   # your live branch
      - step:
          name: Deploy to live
          deployment: production
          script:
            - ./deploy.sh production   # your live deploy
      # On release: marks it in PerfWatch, whose release verdict then compares
      # real visitors before and after.
      - step:
          name: Mark the release in PerfWatch
          image: ghcr.io/getperfwatch/perfwatch-ci:1
          script:
            - export PERFWATCH_URL=$base
            - perfwatch deploy

YAML;
    }
}
