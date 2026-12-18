<?php

namespace App\Support;

/**
 * How this PerfWatch was installed, so the Upgrade page can put the right
 * command first. The scripts record it in .env (PERFWATCH_INSTALL); for an
 * install from before they did, the compose files in COMPOSE_FILE give it away.
 */
class InstallMethod
{
    /** The values PERFWATCH_INSTALL takes; Upgrade.tsx has the steps for each. */
    public const METHODS = ['setup-server', 'install', 'deploy', 'portainer', 'coolify'];

    /**
     * method: one of METHODS, or null when there's nothing to go on.
     * recorded: PERFWATCH_INSTALL says so, rather than worked out.
     * build: it builds its images from the code instead of downloading them.
     *
     * @return array{method: ?string, recorded: bool, build: bool}
     */
    public static function detect(): array
    {
        $recorded = strtolower(trim((string) config('perf.install.method')));
        $files = array_map(fn ($f) => basename(trim($f)), explode(':', (string) config('perf.install.compose_file')));
        $build = in_array('docker-compose.yml', $files, true);
        $images = in_array('docker-compose.images.yml', $files, true);

        if (in_array($recorded, self::METHODS, true)) {
            return ['method' => $recorded, 'recorded' => true, 'build' => $build];
        }

        $method = match (true) {
            (bool) config('perf.install.coolify') => 'coolify',
            // Only setup-server.sh adds the production file; install.sh runs one of the other two without it.
            in_array('docker-compose.prod.yml', $files, true) => 'setup-server',
            $build || $images => 'install',
            default => null,
        };

        return ['method' => $method, 'recorded' => false, 'build' => $build];
    }
}
