<?php

namespace App\Support;

use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\JsonResponse;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;
use Throwable;

/**
 * Every error the API returns: {"error": {"code", "message"}}. Messages are written here, never
 * taken from the exception, so no query, path or class name can get out, even with APP_DEBUG on.
 */
class ApiError
{
    private const BY_STATUS = [
        401 => ['unauthorized', 'Send a valid integration token: "Authorization: Bearer pwi_...".'],
        403 => ['forbidden', 'This token may not do that.'],
        404 => ['not_found', 'Nothing here, or this token has no access to it.'],
        405 => ['method_not_allowed', 'The API is read-only: use GET.'],
        503 => ['unavailable', 'PerfWatch is being updated. Try again shortly.'],
        429 => ['rate_limited', 'Too many requests. Wait for the number of seconds in Retry-After.'],
    ];

    public static function make(int $status, string $code, string $message, array $extra = [], array $headers = []): JsonResponse
    {
        return response()->json(['error' => ['code' => $code, 'message' => $message] + $extra], $status, $headers + self::HEADERS);
    }

    /** Answers depend on the token, so nothing between here and the caller may keep one. */
    public const HEADERS = ['Cache-Control' => 'no-store, private', 'Vary' => 'Authorization'];

    public static function status(int $status, array $headers = []): JsonResponse
    {
        [$code, $message] = self::BY_STATUS[$status] ?? ($status >= 500
            ? ['server_error', 'Something went wrong in PerfWatch. The details are in its own log.']
            : ['bad_request', 'PerfWatch could not read this request.']);

        return self::make($status, $code, $message, headers: $headers);
    }

    public static function from(Throwable $e): JsonResponse
    {
        if ($e instanceof ValidationException) {
            return self::make(422, 'invalid_parameters', 'Some parameters are not valid.', ['fields' => $e->errors()]);
        }
        if ($e instanceof ConnectionException) {
            return self::make(503, 'unavailable', 'PerfWatch could not reach its database. Try again shortly.', headers: ['Retry-After' => 30]);
        }
        if ($e instanceof HttpExceptionInterface) {
            return self::status($e->getStatusCode(), array_intersect_key($e->getHeaders(), ['Allow' => 1, 'Retry-After' => 1]));
        }

        return self::status(500);
    }
}
