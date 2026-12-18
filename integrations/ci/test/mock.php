<?php
// A stand-in for PerfWatch, GitHub and Bitbucket, for test/run.sh: php -S 127.0.0.1:PORT mock.php
// Every request is logged to $STATE/requests.log; $STATE/scenario picks passed, failed or refused.

$state = getenv('MOCK_STATE');
$scenario = trim((string) @file_get_contents("$state/scenario")) ?: 'passed';
$method = $_SERVER['REQUEST_METHOD'];
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
parse_str((string) parse_url($_SERVER['REQUEST_URI'], PHP_URL_QUERY), $query);
$body = file_get_contents('php://input');
file_put_contents("$state/requests.log", json_encode([
    'method' => $method, 'path' => $path, 'query' => (object) $query, 'body' => $body,
    'auth' => $_SERVER['HTTP_AUTHORIZATION'] ?? '', 'proxied' => isset($_SERVER['HTTP_PROXY_CONNECTION']),
])."\n", FILE_APPEND);

function out(int $code, $body, string $type = 'application/json'): never
{
    http_response_code($code);
    header("Content-Type: $type");
    echo is_string($body) ? $body : json_encode($body);
    exit;
}
function comments(string $state): array { return json_decode((string) @file_get_contents("$state/comments.json"), true) ?: []; }
function save(string $state, array $c): void { file_put_contents("$state/comments.json", json_encode($c)); }

$id = '0193aaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee';
$report = "http://perfwatch.test/sites/1-shop/checks/$id";
$failed = $scenario === 'failed';

// PerfWatch
if (str_starts_with($path, '/api/')) {
    if (($_SERVER['HTTP_AUTHORIZATION'] ?? '') !== 'Bearer deploy-token') {
        out(401, ['error' => 'Unknown deploy token']);
    }
    if ($method === 'POST' && $path === '/api/deploys') {
        out(201, ['ok' => true]);
    }
    if ($method === 'POST' && $path === '/api/checks') {
        if ($scenario === 'refused') {
            out(422, ['error' => 'That host isn’t allowed.']);
        }
        out(202, ['id' => $id, 'status' => 'running', 'report_url' => $report]);
    }
    if ($path === "/api/checks/$id" && $method === 'DELETE') {
        out(200, ['id' => $id, 'status' => 'failed', 'report_url' => $report]);
    }
    if ($path === "/api/checks/$id" && $scenario === 'stuck') {
        out(200, "running\nRunning\n", 'text/plain');
    }
    if ($path === "/api/checks/$id") {
        $polls = (int) @file_get_contents("$state/polls");
        file_put_contents("$state/polls", $polls + 1);
        $status = $polls === 0 && ($query['format'] ?? '') === 'text' ? 'running' : ($failed ? 'failed' : 'passed');
        $summary = $failed ? 'Failed: 1 of 2 pages passed' : 'Passed: 2 of 2 pages passed';
        $pages = [
            ['path' => '/', 'device' => 'mobile', 'passed' => true, 'problems' => [], 'values' => ['score' => 91]],
            ['path' => '/basket', 'device' => 'mobile', 'passed' => ! $failed, 'problems' => $failed ? ['LCP 4.20 s, production 2.00 s (110% worse)'] : [], 'values' => ['score' => 62]],
        ];
        out(200, match ($query['format'] ?? '') {
            'text' => $status === 'running' ? "running\nRunning\n" : "$status\n$summary\nPASS / (mobile)\n".($failed ? "FAIL /basket (mobile): LCP 4.20 s, production 2.00 s (110% worse)\n" : "PASS /basket (mobile)\n")."Report: $report\n",
            'markdown' => "[//]: # (perfwatch-check site=1-shop)\n\n### PerfWatch staging check $status\n\n$summary\n",
            'junit' => '<?xml version="1.0"?><testsuites tests="2" failures="'.($failed ? 1 : 0).'"></testsuites>',
            default => ['id' => $id, 'status' => $status, 'summary' => $summary, 'report_url' => $report, 'pages' => $pages,
                'accessibility' => $failed ? ['new_count' => 1, 'new' => [['rule' => 'link-name', 'impact' => 'serious', 'path' => '/basket', 'help' => 'Links must have discernible text', 'criteria' => ['2.4.4']]]] : null],
        }, ($query['format'] ?? '') === 'junit' ? 'application/xml' : (isset($query['format']) ? 'text/plain' : 'application/json'));
    }
    out(404, ['error' => 'No such route']);
}

// GitHub: /gh/repos/o/r/issues/5/comments, /gh/repos/o/r/issues/comments/{id}
if (preg_match('#^/gh/repos/o/r/issues/(\d+)/comments$#', $path, $m)) {
    if (($_SERVER['HTTP_AUTHORIZATION'] ?? '') !== 'Bearer gh-token') {
        out(403, ['message' => 'Resource not accessible by integration']);
    }
    $c = comments($state);
    if ($method === 'GET') {
        $page = (int) ($query['page'] ?? 1);
        // Page one is full of other people's comments, so the script has to page.
        out(200, $page === 1 ? array_map(fn ($i) => ['id' => 1000 + $i, 'body' => "comment $i"], range(1, 100)) : array_values($c));
    }
    $new = ['id' => count($c) + 1, 'body' => json_decode($body, true)['body']];
    $c[$new['id']] = $new;
    save($state, $c);
    out(201, $new);
}
if (preg_match('#^/gh/repos/o/r/issues/comments/(\d+)$#', $path, $m) && $method === 'PATCH') {
    $c = comments($state);
    $c[$m[1]]['body'] = json_decode($body, true)['body'];
    save($state, $c);
    out(200, $c[$m[1]]);
}

// Bitbucket comments: /bb/repositories/ws/repo/pullrequests/7/comments[/id]
if (preg_match('#^/bb/repositories/ws/repo/pullrequests/7/comments(?:/(\d+))?$#', $path, $m)) {
    $auth = $_SERVER['HTTP_AUTHORIZATION'] ?? '';
    if ($auth !== 'Bearer bb-token' && $auth !== 'Basic '.base64_encode('me@example.com:api-token')) {
        out(401, ['type' => 'error']);
    }
    $c = comments($state);
    if ($method === 'GET') {
        $values = array_map(fn ($x) => ['id' => $x['id'], 'deleted' => false, 'content' => ['raw' => $x['body']]], array_values($c));
        // A deleted earlier comment with the marker must be skipped.
        array_unshift($values, ['id' => 99, 'deleted' => true, 'content' => ['raw' => "[//]: # (perfwatch-check site=1-shop)\n\nold"]]);
        out(200, ['values' => $values]);
    }
    $raw = json_decode($body, true)['content']['raw'];
    if ($method === 'PUT') {
        $c[$m[1]]['body'] = $raw;
    } else {
        $n = count($c) + 1;
        $c[$n] = ['id' => $n, 'body' => $raw];
    }
    save($state, $c);
    out(201, ['ok' => true]);
}

// Bitbucket Code Insights (through the pipeline proxy in real life)
if (preg_match('#^/bbi/repositories/ws/repo/commit/abc123/reports/perfwatch-check(/annotations)?$#', $path)) {
    out(200, ['ok' => true]);
}

out(404, ['error' => "mock has no $method $path"]);
