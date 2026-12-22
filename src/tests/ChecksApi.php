<?php

namespace Tests;

use App\Models\ApiToken;
use App\Models\Site;
use Illuminate\Support\Facades\Route;
use Illuminate\Testing\TestResponse;

/** Shared by the API's tests: tokens, every route, and a strict check of answers against resources/api/v1.json. */
trait ChecksApi
{
    private static ?array $spec = null;

    protected static function spec(): array
    {
        return self::$spec ??= json_decode(file_get_contents(resource_path('api/v1.json')), true, 512, JSON_THROW_ON_ERROR);
    }

    /** A token's header. For all sites unless some are given. */
    protected function token(array $attributes = [], ?array $sites = null): array
    {
        [, $plain] = ApiToken::issue($attributes + ['name' => 'Agency dashboard', 'all_sites' => $sites === null], array_map(fn (Site $s) => $s->id, $sites ?? []));

        return ['Authorization' => "Bearer $plain"];
    }

    /**
     * Every address under /api/v1, from the routes themselves, so a new one is tested without being listed here.
     *
     * @return array<string, string> path in the description => address for this site
     */
    protected function everyAddress(Site $site): array
    {
        $values = ['site' => $site->id, 'metric' => 'lcp', 'month' => now()->format('Y-m')];
        $out = [];
        foreach (Route::getRoutes() as $route) {
            if ($route->uri() !== 'api/v1' && ! str_starts_with($route->uri(), 'api/v1/')) {
                continue;
            }
            $url = preg_replace_callback('/\{(\w+)\}/', fn ($m) => $values[$m[1]] ?? $this->fail("No test value for {{$m[1]}} in {$route->uri()}: add one, and its hostile inputs."), $route->uri());
            $out['/'.ltrim(substr($route->uri(), strlen('api/v1')), '/')] = "/$url";
        }
        $this->assertNotEmpty($out);

        return $out;
    }

    /** The answer has exactly the fields the description lists: none missing, none undocumented. */
    protected function assertDescribed(TestResponse $response, string $path, int $status = 200): array
    {
        $this->assertSame($status, $response->status(), $path.' '.request()->getRequestUri().' '.substr($response->getContent(), 0, 300));
        $answer = self::spec()['paths'][$path]['get']['responses'][(string) $status] ?? $this->fail("$path has no $status in v1.json");
        $schema = self::resolve($answer)['content']['application/json']['schema'];
        // Decoded as objects, so {} and [] stay different.
        $problems = self::problems(json_decode($response->getContent(), false, 512, JSON_THROW_ON_ERROR), $schema, $path);
        $this->assertSame([], $problems, implode("\n", array_slice($problems, 0, 20)));

        return $response->json();
    }

    private static function resolve(array $schema): array
    {
        while (isset($schema['$ref'])) {
            $found = self::spec();
            foreach (explode('/', substr($schema['$ref'], 2)) as $part) {
                $found = $found[$part] ?? throw new \RuntimeException("Nothing at {$schema['$ref']}");
            }
            $schema = $found;
        }

        return $schema;
    }

    private static function problems(mixed $value, array $schema, string $at): array
    {
        $schema = self::resolve($schema);
        if (isset($schema['oneOf'])) {
            $tries = array_map(fn ($s) => self::problems($value, $s, $at), $schema['oneOf']);

            return in_array([], $tries, true) ? [] : ($value === null ? ["$at: null is not described"] : $tries[0]);
        }
        $type = match (true) {
            $value === null => 'null', is_bool($value) => 'boolean', is_int($value) => 'integer', is_float($value) => 'number',
            is_string($value) => 'string', is_array($value) => 'array', default => 'object',
        };
        $types = (array) ($schema['type'] ?? throw new \RuntimeException("$at has no type in the description"));
        if (! in_array($type, $types, true) && ! ($type === 'integer' && in_array('number', $types, true))) {
            return ["$at: $type, described as ".implode(' or ', $types)];
        }
        $out = [];
        if (isset($schema['enum']) && ! in_array($value, $schema['enum'], true)) {
            $out[] = "$at: ".json_encode($value).' is not one of the described values';
        }
        if ($type === 'string' && ($schema['format'] ?? '') === 'date-time' && ! preg_match('/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(Z|\+00:00)$/D', $value)) {
            $out[] = "$at: '$value' is not ISO 8601 in UTC";
        }
        if ($type === 'string' && ($schema['format'] ?? '') === 'uri' && ! preg_match('#^https?://#', $value)) {
            $out[] = "$at: '$value' is not a full address";
        }
        if ($type === 'array') {
            foreach ($value as $i => $item) {
                array_push($out, ...self::problems($item, $schema['items'], "{$at}[$i]"));
            }
        }
        if ($type === 'object') {
            $fields = get_object_vars($value);
            foreach (array_diff($schema['required'] ?? [], array_keys($fields)) as $missing) {
                $out[] = "$at.$missing: missing";
            }
            foreach ($fields as $k => $v) {
                $rule = $schema['properties'][$k] ?? $schema['additionalProperties'] ?? null;
                array_push($out, ...(is_array($rule) ? self::problems($v, $rule, "$at.$k") : ["$at.$k: not in the description"]));
            }
        }

        return $out;
    }
}
