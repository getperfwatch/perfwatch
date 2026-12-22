<?php

namespace App\Http\Middleware;

use App\Models\ApiToken;
use App\Support\ApiError;
use App\Support\Audit;
use App\Support\ClientIp;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\RateLimiter;
use Symfony\Component\HttpFoundation\Response;

/**
 * The only way into /api/v1: an integration token in the Authorization header, not expired, from
 * an allowed address and within its rate limit. A dashboard session or an AI assistant's token
 * doesn't count. Never read from the URL, where it would end up in logs and browser history.
 */
class ApiAccess
{
    /** Refused requests a minute from one address before it's told to wait. Working tokens are never held up by this. */
    private const REFUSALS = 30;

    public function handle(Request $request, Closure $next): Response
    {
        $ip = ClientIp::of($request);
        $plain = (string) $request->bearerToken();
        $token = ApiToken::findByPlain($plain);

        if (! $token || $token->isExpired()) {
            return $this->refuse($ip, match (true) {
                $token !== null => ApiError::make(401, 'token_expired', 'This token has expired. Create a new one in PerfWatch.'),
                str_starts_with($plain, (string) config('sanctum.token_prefix')) || str_contains($plain, '|') => ApiError::make(401, 'wrong_token_type',
                    'This looks like a personal token for AI assistants. The API needs an integration token, which starts with '.ApiToken::PREFIX.'.'),
                default => ApiError::status(401),
            });
        }
        if (! $token->allowsIp($ip)) {
            // Either a server moved or the token leaked: worth a line in the audit log, once an hour per address
            // and at most 20 an hour, so someone switching addresses can't fill the log.
            if (Cache::add("api:blocked:{$token->id}:".sha1($ip), 1, 3600) && RateLimiter::attempt("api:blocked:{$token->id}", 20, fn () => true, 3600)) {
                Audit::record('api_token.blocked', $token, ['address' => $ip]);
            }

            return $this->refuse($ip, ApiError::make(403, 'ip_not_allowed', "This token can't be used from $ip."));
        }

        $key = "api:rate:{$token->id}";
        if (RateLimiter::tooManyAttempts($key, $token->rate_limit)) {
            return ApiError::status(429, ['Retry-After' => RateLimiter::availableIn($key), 'X-RateLimit-Limit' => $token->rate_limit, 'X-RateLimit-Remaining' => 0]);
        }
        RateLimiter::hit($key);

        // At most one write a minute, however busy the caller is.
        if ($token->last_used_at === null || $token->last_used_at->lt(now()->subMinute()) || $token->last_used_ip !== $ip) {
            ApiToken::whereKey($token->id)->toBase()->update(['last_used_at' => now(), 'last_used_ip' => $ip]);
        }

        $request->attributes->set('api_token', $token);
        $response = $next($request);
        foreach (ApiError::HEADERS as $name => $value) {
            $response->headers->set($name, $value);
        }
        $response->headers->set('X-RateLimit-Limit', (string) $token->rate_limit);
        $response->headers->set('X-RateLimit-Remaining', (string) RateLimiter::remaining($key, $token->rate_limit));

        return $response;
    }

    private function refuse(string $ip, Response $response): Response
    {
        $key = 'api:refused:'.sha1($ip);
        if (RateLimiter::tooManyAttempts($key, self::REFUSALS)) {
            return ApiError::status(429, ['Retry-After' => RateLimiter::availableIn($key)]);
        }
        RateLimiter::hit($key);

        return $response;
    }
}
