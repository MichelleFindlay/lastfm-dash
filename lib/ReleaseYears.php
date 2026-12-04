<?php

require_once __DIR__ . '/Http.php';
require_once __DIR__ . '/Spotify.php';
require_once __DIR__ . '/FilmSoundtracks.php';
require_once __DIR__ . '/ScrobbleSources.php';

/**
 * The original release year of each track you've scrobbled — scrobbles
 * themselves only carry artist, track and timestamp, so this is looked up
 * separately and kept in one local file (cache/release_years.json), filled
 * in a bounded batch per cron run by backfill(), the same way
 * LibrarySync::backfillArtistTags() paces genre tags.
 *
 * Sources, in order:
 *  1. MusicBrainz — the earliest first-release-date across every recording
 *     of the song by that artist. The only one of the three that knows a
 *     song's *original* year: "Dreams - 2004 Remaster" is still 1977 here.
 *  2. Spotify (if configured) — the matched album's year, skipping
 *     compilations. Often a remaster's year, hence only a fallback.
 *  3. Apple Music — same caveat, last resort.
 *
 * Every real answer is stored, including "nobody knows" (year 0), which is
 * retried after RETRY_UNKNOWN_AFTER in case a catalog has since added it.
 * A failed request (network, rate limit) stores nothing, so it's simply
 * retried on the next run. Page requests only ever read the file
 * (yearFor() / allYears()); live lookups happen in cron only.
 */
class ReleaseYears
{
    private const MIN_INTERVAL = 1.1; // MusicBrainz: at most ~1 request/s per client
    private const RETRY_UNKNOWN_AFTER = 2592000; // 30 days

    private string $cacheDir;
    private string $file;
    private string $userAgent;
    private ?Spotify $spotify;
    private ?AppleMusic $appleMusic;
    private ?array $data = null;

    public function __construct(string $rootDir, string $githubRepo = '', ?Spotify $spotify = null, ?AppleMusic $appleMusic = null)
    {
        $this->cacheDir = $rootDir . '/cache';
        $this->file = $this->cacheDir . '/release_years.json';
        $this->spotify = ($spotify !== null && $spotify->isConfigured()) ? $spotify : null;
        $this->appleMusic = $appleMusic;

        $version = is_file($rootDir . '/VERSION') ? trim((string) file_get_contents($rootDir . '/VERSION')) : 'dev';
        $this->userAgent = 'lastfm-dash/' . $version
            . ($githubRepo !== '' ? ' ( https://github.com/' . $githubRepo . ' )' : '');
    }

    public static function key(string $artist, string $track): string
    {
        return ScrobbleSources::matchKey($artist, FilmSoundtracks::normalizeTitle($track));
    }

    /**
     * key => [year (0 = unknown), unix time it was checked]
     *
     * @return array<string, array{0:int, 1:int}>
     */
    private function load(): array
    {
        if ($this->data !== null) {
            return $this->data;
        }

        $decoded = is_file($this->file) ? json_decode((string) @file_get_contents($this->file), true) : null;
        $this->data = is_array($decoded) ? $decoded : [];

        return $this->data;
    }

    private function save(): void
    {
        if (!is_dir($this->cacheDir)) {
            @mkdir($this->cacheDir, 0775, true);
        }
        // Write-then-rename, so a page request reading mid-write never sees
        // a half-written file.
        $tmp = $this->file . '.' . getmypid() . '.tmp';
        if (@file_put_contents($tmp, json_encode($this->data)) !== false) {
            @rename($tmp, $this->file);
        }
    }

    /** The track's release year, or null if it isn't known (yet). Cache-only. */
    public function yearFor(string $artist, string $track): ?int
    {
        $year = (int) ($this->load()[self::key($artist, $track)][0] ?? 0);

        return $year > 0 ? $year : null;
    }

    /**
     * Every known year, keyed by self::key() — for callers scanning a whole
     * year of scrobbles, so they don't re-normalize per lookup.
     *
     * @return array<string, int>
     */
    public function allYears(): array
    {
        $years = [];
        foreach ($this->load() as $key => $entry) {
            if ((int) $entry[0] > 0) {
                $years[$key] = (int) $entry[0];
            }
        }

        return $years;
    }

    /**
     * Looks up years for up to $maxTracks tracks that don't have one stored
     * yet, in the order given (callers pass the most important first), and
     * stops early once $maxSeconds have passed so cron's own time limit is
     * never at risk. Saved after every few lookups, so a run that's killed
     * part-way still keeps what it found.
     *
     * @param array<int, array{0:string, 1:string}> $tracks [artist, track] pairs, highest priority first
     * @return array{looked_up: int, found: int, known: int, pending: int}
     */
    public function backfill(array $tracks, int $maxTracks, int $maxSeconds = 90): array
    {
        $data = $this->load();
        $started = time();
        $lookedUp = 0;
        $found = 0;
        $pending = 0;
        $seen = [];

        foreach ($tracks as [$artist, $track]) {
            $key = self::key($artist, $track);
            if (isset($seen[$key])) {
                continue;
            }
            $seen[$key] = true;

            $entry = $data[$key] ?? null;
            if ($entry !== null && ((int) $entry[0] > 0 || time() - (int) $entry[1] < self::RETRY_UNKNOWN_AFTER)) {
                continue; // known, or recently confirmed unknown
            }

            if ($lookedUp >= $maxTracks || time() - $started >= $maxSeconds) {
                $pending++;
                continue;
            }

            $year = $this->lookup($artist, $track);
            $lookedUp++;
            if ($year === null) {
                continue; // a source couldn't be reached — retried next run
            }

            $data[$key] = [$year, time()];
            $this->data = $data;
            if ($year > 0) {
                $found++;
            }
            if ($lookedUp % 10 === 0) {
                $this->save();
            }
        }

        if ($lookedUp > 0) {
            $this->data = $data;
            $this->save();
        }

        $known = 0;
        foreach ($data as $entry) {
            if ((int) $entry[0] > 0) {
                $known++;
            }
        }

        return ['looked_up' => $lookedUp, 'found' => $found, 'known' => $known, 'pending' => $pending];
    }

    /**
     * @return int|null the year, 0 if no source knows it, or null if
     *     MusicBrainz couldn't be reached (so the answer isn't stored)
     */
    private function lookup(string $artist, string $track): ?int
    {
        $year = $this->musicBrainzYear($artist, $track);
        if ($year === null) {
            return null;
        }
        if ($year > 0) {
            return $year;
        }

        // Spotify/Apple failing just means no fallback this time — MusicBrainz
        // already gave a real answer, so 0 ("unknown for now") is still stored.
        if ($this->spotify !== null) {
            $year = self::plausible((int) ($this->spotify->searchTrack($artist, $track)['year'] ?? 0));
            if ($year > 0) {
                return $year;
            }
        }
        if ($this->appleMusic !== null) {
            $year = self::plausible((int) ($this->appleMusic->searchTrack($artist, $track)['year'] ?? 0));
            if ($year > 0) {
                return $year;
            }
        }

        return 0;
    }

    /** @return int|null earliest year (0 if none), or null on a failed request */
    private function musicBrainzYear(string $artist, string $track): ?int
    {
        $trackNorm = FilmSoundtracks::normalizeTitle($track);
        if ($artist === '' || $trackNorm === '') {
            return 0;
        }

        $query = 'recording:"' . FilmSoundtracks::escapePhrase($trackNorm) . '"'
            . ' AND artist:"' . FilmSoundtracks::escapePhrase($artist) . '"';
        $url = 'https://musicbrainz.org/ws/2/recording?fmt=json&limit=50&query=' . rawurlencode($query);

        $response = $this->throttle(fn() => Http::get($url, [
            'User-Agent: ' . $this->userAgent,
            'Accept: application/json',
        ], 10));

        $data = $response !== null ? json_decode($response, true) : null;
        if (!is_array($data) || !isset($data['recordings'])) {
            return null; // failed or rate-limited (a 503 with an error body)
        }

        $earliest = 0;
        foreach ($data['recordings'] as $recording) {
            if (FilmSoundtracks::normalizeTitle($recording['title'] ?? '') !== $trackNorm) {
                continue;
            }
            if (!FilmSoundtracks::creditMatches($recording['artist-credit'] ?? [], $artist)) {
                continue;
            }
            $year = self::plausible((int) substr((string) ($recording['first-release-date'] ?? ''), 0, 4));
            if ($year > 0 && ($earliest === 0 || $year < $earliest)) {
                $earliest = $year;
            }
        }

        return $earliest;
    }

    /** $year if it could be a real release year, else 0. */
    private static function plausible(int $year): int
    {
        return ($year >= 1890 && $year <= (int) date('Y') + 1) ? $year : 0;
    }

    /**
     * Same lock file as FilmSoundtracks and SourceUserApi, so every
     * MusicBrainz request from this host is paced together.
     */
    private function throttle(callable $request)
    {
        if (!is_dir($this->cacheDir)) {
            @mkdir($this->cacheDir, 0775, true);
        }
        $lock = @fopen($this->cacheDir . '/musicbrainz.lock', 'c+');
        if ($lock === false || !flock($lock, LOCK_EX)) {
            return $request();
        }

        $last = (float) stream_get_contents($lock);
        $wait = $last + self::MIN_INTERVAL - microtime(true);
        if ($wait > 0) {
            usleep((int) ($wait * 1000000));
        }

        try {
            return $request();
        } finally {
            ftruncate($lock, 0);
            rewind($lock);
            fwrite($lock, (string) microtime(true));
            fflush($lock);
            flock($lock, LOCK_UN);
            fclose($lock);
        }
    }
}
