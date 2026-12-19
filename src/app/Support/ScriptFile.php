<?php

namespace App\Support;

use Illuminate\Http\Request;

/** Serves the scripts visitors' browsers load (rum.js, heat.js), with caching and revalidation. */
class ScriptFile
{
    /** Browsers and CDNs may keep a script for five minutes, so a change reaches visitors within about that. */
    public const MAX_AGE = 300;

    /** A built script, read once per PHP process. Null when it isn't there. */
    public static function read(?string $path): ?string
    {
        static $files = [];
        if ($path === null || $path === '') {
            return null;
        }
        $files[$path] ??= is_file($path) ? (string) file_get_contents($path) : false;

        return $files[$path] === false ? null : $files[$path];
    }

    public static function respond(Request $request, string $body)
    {
        $etag = '"'.md5($body).'"';
        $headers = [
            'Content-Type' => 'text/javascript; charset=utf-8',
            'Cache-Control' => 'public, max-age='.self::MAX_AGE.', stale-while-revalidate=3600',
            'ETag' => $etag,
            // Lets a page load it with crossorigin (for error details or SRI) too.
            'Access-Control-Allow-Origin' => '*',
        ];
        if (trim((string) $request->header('If-None-Match')) === $etag) {
            return response('', 304, $headers);
        }

        return response($body, 200, $headers);
    }
}
