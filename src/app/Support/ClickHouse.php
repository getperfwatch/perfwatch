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
    /** Seconds to wait for an answer. */
    private const TIMEOUT = 30;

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
        $body = $this->send(rtrim($sql, "; \n").' FORMAT JSONEachRow', $params, self::limits());

        $rows = [];
        foreach (preg_split("/\n/", trim($body)) as $line) {
            if ($line !== '') {
                $rows[] = json_decode($line, true, flags: JSON_THROW_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE);
            }
        }

        return $rows;
    }

    /**
     * Without limits ClickHouse finishes a query even after PerfWatch has stopped waiting
     * for it, so a few heavy ones could slow everything down. Only for SELECTs: clean-ups
     * and roll-ups run through statement() may take longer.
     */
    private static function limits(): array
    {
        $memory = (int) config('perf.clickhouse.query_memory_mb') * 1024 * 1024;

        // readonly: ClickHouse itself refuses to write, change settings or fetch a URL, whatever ends up in the query.
        return ['readonly' => 1, 'max_execution_time' => self::TIMEOUT - 5]
            // Large groupings move to disk at half the limit instead of failing.
            + ($memory > 0 ? ['max_memory_usage' => $memory, 'max_bytes_before_external_group_by' => intdiv($memory, 2)] : []);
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

    private function send(string $sql, array $params, array $settings = []): string
    {
        // Let "quantile(0.75)(lcp) AS lcp" sit next to "countIf(lcp > ...)".
        $query = ['database' => $this->database, 'prefer_column_name_to_alias' => 1] + $settings;
        foreach ($params as $name => $value) {
            $query['param_'.$name] = is_array($value) ? $this->arrayLiteral($value) : strtr((string) $value, self::ESCAPES);
        }

        $response = $this->client()
            ->withBody($sql, 'text/plain')
            ->post($this->url.'/?'.http_build_query($query));

        if ($response->failed()) {
            throw new RuntimeException('ClickHouse query failed: '.$response->body());
        }

        return $response->body();
    }

    /** ClickHouse reads a plain parameter as tab-separated text, where these mean something else unless escaped. */
    private const ESCAPES = ["\\" => '\\\\', "\t" => '\t', "\n" => '\n', "\r" => '\r', "\0" => '\0'];

    /**
     * Only PHP numbers go unquoted. Text that looks like one ("404" as a page type, "2.10" as a
     * release) must be quoted, or ClickHouse refuses the whole query.
     */
    private function arrayLiteral(array $values): string
    {
        return '['.implode(',', array_map(
            fn ($v) => is_int($v) || is_float($v) ? (string) $v : "'".str_replace(["\\", "'"], ["\\\\", "\\'"], (string) $v)."'",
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
        return Http::timeout(self::TIMEOUT)->setHandler(self::$handler ??= new CurlHandler)->withHeaders([
            'X-ClickHouse-User' => $this->user,
            'X-ClickHouse-Key' => $this->password,
        ]);
    }
}
