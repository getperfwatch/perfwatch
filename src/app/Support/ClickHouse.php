<?php

namespace App\Support;

use GuzzleHttp\Handler\CurlHandler;
use Illuminate\Support\Facades\Http;
use RuntimeException;

/**
 * Minimal ClickHouse client over the HTTP interface.
 * Values are bound with ClickHouse query parameters: write {name:Type} in the
 * SQL and pass ['name' => value]; nothing is concatenated into the query.
 */
class ClickHouse
{
    public function __construct(
        private string $url,
        private string $database,
        private string $user,
        private string $password,
    ) {}

    public static function make(): self
    {
        $c = config('perf.clickhouse');

        return new self($c['url'], $c['database'], $c['user'], (string) $c['password']);
    }

    /** Run a SELECT and return rows as associative arrays. */
    public function select(string $sql, array $params = []): array
    {
        $body = $this->send(rtrim($sql, "; \n").' FORMAT JSONEachRow', $params);

        $rows = [];
        foreach (preg_split("/\n/", trim($body)) as $line) {
            if ($line !== '') {
                $rows[] = json_decode($line, true, flags: JSON_THROW_ON_ERROR);
            }
        }

        return $rows;
    }

    /** Run a statement that returns no rows, such as ALTER TABLE. */
    public function statement(string $sql, array $params = []): void
    {
        $this->send($sql, $params);
    }

    /** Insert rows (arrays keyed by column) into a table. */
    public function insert(string $table, array $rows): void
    {
        if ($rows === []) {
            return;
        }

        $payload = implode("\n", array_map(
            fn ($r) => json_encode($r, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE),
            $rows,
        ));

        $query = sprintf('INSERT INTO %s FORMAT JSONEachRow', $table);

        $response = $this->client()
            ->withBody($payload, 'application/x-ndjson')
            ->post($this->url.'/?'.http_build_query([
                'query' => $query,
                'database' => $this->database,
                'input_format_skip_unknown_fields' => 1,
                'date_time_input_format' => 'best_effort',
            ]));

        if ($response->failed()) {
            throw new RuntimeException('ClickHouse insert failed: '.$response->body());
        }
    }

    private function send(string $sql, array $params): string
    {
        // Let "quantile(0.75)(lcp) AS lcp" sit next to "countIf(lcp > ...)".
        $query = ['database' => $this->database, 'prefer_column_name_to_alias' => 1];
        foreach ($params as $name => $value) {
            $query['param_'.$name] = is_array($value) ? $this->arrayLiteral($value) : (string) $value;
        }

        $response = $this->client()
            ->withBody($sql, 'text/plain')
            ->post($this->url.'/?'.http_build_query($query));

        if ($response->failed()) {
            throw new RuntimeException('ClickHouse query failed: '.$response->body());
        }

        return $response->body();
    }

    private function arrayLiteral(array $values): string
    {
        return '['.implode(',', array_map(
            fn ($v) => is_numeric($v) ? (string) $v : "'".str_replace(["\\", "'"], ["\\\\", "\\'"], (string) $v)."'",
            $values,
        )).']';
    }

    /**
     * One curl handler per PHP worker. It keeps idle connections to ClickHouse open,
     * so queries reuse them instead of opening a new connection each time; under load,
     * closed connections pile up in TIME_WAIT until the container runs out of local
     * ports and queries fail with "Failed to connect". Http::fake() still applies on top.
     */
    private static ?CurlHandler $handler = null;

    private function client()
    {
        return Http::timeout(30)->setHandler(self::$handler ??= new CurlHandler)->withHeaders([
            'X-ClickHouse-User' => $this->user,
            'X-ClickHouse-Key' => $this->password,
        ]);
    }
}
