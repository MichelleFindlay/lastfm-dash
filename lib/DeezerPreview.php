<?php

require_once __DIR__ . '/Http.php';
require_once __DIR__ . '/FilmSoundtracks.php';

/**
 * 30-second song previews from Deezer's free API, for Wrapped's song
 * slides. Deezer's preview links are signed and expire, so only the
 * matched Deezer track id is cached (30 days); the link itself is fetched
 * fresh each time it's asked for.
 */
class DeezerPreview
{
    private const ID_TTL = 2592000; // 30 days

    private string $cacheDir;

    public function __construct(string $rootDir)
    {
        $this->cacheDir = $rootDir . '/cache';
    }

    /** A playable preview URL on Deezer's CDN, or null if there isn't one. */
    public function forTrack(string $artist, string $track): ?string
    {
        $cacheFile = $this->cacheDir . '/deezer_preview_' . md5(strtolower($artist . "\x01" . $track)) . '.json';
        if (is_file($cacheFile) && time() - filemtime($cacheFile) < self::ID_TTL) {
            $id = (int) @file_get_contents($cacheFile);
            if ($id <= 0) {
                return null; // looked up recently; Deezer had no match
            }
            $body = Http::get('https://api.deezer.com/track/' . $id, ['User-Agent: lastfm-dash/1.0'], 8);
            $data = $body !== null ? json_decode($body, true) : null;

            return self::validUrl((string) ($data['preview'] ?? ''));
        }

        $body = Http::get('https://api.deezer.com/search?limit=10&q=' . rawurlencode($artist . ' ' . $track), ['User-Agent: lastfm-dash/1.0'], 8);
        $data = $body !== null ? json_decode($body, true) : null;
        if (!is_array($data) || !isset($data['data'])) {
            return null; // request failed: not cached, so it's retried next time
        }

        $match = self::bestMatch($data['data'], $artist, $track);
        if (!is_dir($this->cacheDir)) {
            @mkdir($this->cacheDir, 0775, true);
        }
        @file_put_contents($cacheFile, (string) (int) ($match['id'] ?? 0));

        return $match !== null ? self::validUrl((string) ($match['preview'] ?? '')) : null;
    }

    /**
     * The result whose artist matches and whose title matches once
     * remaster/version suffixes are stripped. No loose fallback: playing
     * the wrong song is worse than playing nothing.
     */
    private static function bestMatch(array $results, string $artist, string $track): ?array
    {
        $wantArtist = mb_strtolower(trim($artist), 'UTF-8');
        $wantTitle = FilmSoundtracks::normalizeTitle($track);
        foreach ($results as $r) {
            if (empty($r['preview'])) {
                continue;
            }
            if (mb_strtolower(trim((string) ($r['artist']['name'] ?? '')), 'UTF-8') !== $wantArtist) {
                continue;
            }
            $title = FilmSoundtracks::normalizeTitle((string) ($r['title'] ?? ''));
            $short = FilmSoundtracks::normalizeTitle((string) ($r['title_short'] ?? ''));
            if ($title === $wantTitle || $short === $wantTitle) {
                return $r;
            }
        }

        return null;
    }

    /** Only https links on Deezer's own CDN, matching the page's media-src. */
    private static function validUrl(string $url): ?string
    {
        $host = (string) parse_url($url, PHP_URL_HOST);
        if (parse_url($url, PHP_URL_SCHEME) !== 'https' || !preg_match('/(^|\.)dzcdn\.net$/', $host)) {
            return null;
        }

        return $url;
    }
}
