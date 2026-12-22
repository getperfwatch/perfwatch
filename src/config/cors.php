<?php

// Which addresses a page on another website may read from a browser. Laravel's default is all of
// /api, but the data API (/api/v1) is for servers only: its token must never be in a web page.
return [
    'paths' => ['api/beacon', 'api/heat', 'api/rum-status', 'api/deploys', 'api/checks', 'api/checks/*'],
    'allowed_methods' => ['*'],
    'allowed_origins' => ['*'],
    'allowed_origins_patterns' => [],
    'allowed_headers' => ['*'],
    'exposed_headers' => [],
    'max_age' => 0,
    'supports_credentials' => false,
];
