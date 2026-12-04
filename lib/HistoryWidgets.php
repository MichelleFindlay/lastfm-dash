<?php

require_once __DIR__ . '/LibrarySync.php';
require_once __DIR__ . '/ScrobbleSources.php';

/**
 * Widgets that look back through the local scrobble history
 * (lib/LibrarySync.php): On This Day, Forgotten Favourites and Genre Drift.
 * They use whatever has been imported so far and say when the history
 * isn't complete yet. Genre tags are cache-only, the same as the local
 * Genre Breakdown, so a widget never sets off a burst of tag lookups;
 * the only live calls are album art for the handful of tracks shown.
 */
class HistoryWidgets
{
    private const FORGOTTEN_MIN_PLAYS = 20;
    private const FORGOTTEN_AFTER_DAYS = 182; // about six months
    private const DRIFT_MONTHS = 12;
    private const DRIFT_GENRES = 6;
    private const DRIFT_ARTISTS = 300; // the year's most-played artists, which carry nearly all the plays

    private LibrarySync $library;
    private LastFm $lastfm;
    private array $config;
    private DateTimeZone $tz;

    public function __construct(LibrarySync $library, LastFm $lastfm, array $config)
    {
        $this->library = $library;
        $this->lastfm = $lastfm;
        $this->config = $config;
        $this->tz = LastFm::resolveTimezone($config['timezone'] ?? '');
    }

    /**
     * What you played on today's date in each earlier year: that day's top
     * song and artist and how many plays, newest year first.
     */
    public function onThisDay(): array
    {
        $all = $this->library->allScrobblesDesc(true);
        $today = new DateTime('now', $this->tz);
        $base = ['date_label' => $today->format('j F')];
        if (empty($all)) {
            return $base + ['available' => false, 'reason' => 'On This Day is built from your local listening history, which cron.php hasn\'t started importing yet.'];
        }

        $month = (int) $today->format('n');
        $day = (int) $today->format('j');
        $thisYear = (int) $today->format('Y');
        $firstYear = (int) (new DateTime('@' . $all[count($all) - 1][2]))->setTimezone($this->tz)->format('Y');

        // That date's start and end in every earlier year (29 February only in leap years).
        $ranges = [];
        for ($y = $thisYear - 1; $y >= $firstYear; $y--) {
            if (!checkdate($month, $day, $y)) {
                continue;
            }
            $date = new DateTime(sprintf('%04d-%02d-%02d', $y, $month, $day), $this->tz);
            $start = $date->getTimestamp();
            $ranges[$y] = [$start, $date->modify('+1 day')->getTimestamp() - 1];
        }

        $years = []; // year => [plays, tracks, artists]
        foreach ($all as [$artist, $name, $ts]) {
            foreach ($ranges as $y => [$start, $end]) {
                if ($ts >= $start && $ts <= $end) {
                    if (!isset($years[$y])) {
                        $years[$y] = [0, [], []];
                    }
                    $years[$y][0]++;
                    $trackKey = ScrobbleSources::matchKey($artist, $name);
                    $years[$y][1][$trackKey] = [$artist, $name, ($years[$y][1][$trackKey][2] ?? 0) + 1];
                    $artistKey = self::lower($artist);
                    $years[$y][2][$artistKey] = [$artist, ($years[$y][2][$artistKey][1] ?? 0) + 1];
                    break;
                }
            }
        }

        if (empty($years)) {
            return $base + [
                'available' => false,
                'reason'    => 'You haven\'t scrobbled anything on ' . $base['date_label'] . ' in an earlier year'
                    . ($this->complete() ? '.' : ' — at least not in the history imported so far.'),
            ];
        }

        krsort($years);
        $list = [];
        foreach ($years as $y => [$plays, $tracks, $artists]) {
            uasort($tracks, fn($a, $b) => $b[2] <=> $a[2]);
            uasort($artists, fn($a, $b) => $b[1] <=> $a[1]);
            [$trackArtist, $trackName, $trackPlays] = reset($tracks);
            [$artistName, $artistPlays] = reset($artists);
            $list[] = [
                'year'         => $y,
                'years_ago'    => $thisYear - $y,
                'weekday'      => (new DateTime('@' . $ranges[$y][0]))->setTimezone($this->tz)->format('l'),
                'plays'        => $plays,
                'track'        => ['name' => $trackName, 'artist' => $trackArtist, 'plays' => $trackPlays, 'art' => $this->lastfm->getTrackArt($trackArtist, $trackName)],
                'artist'       => ['name' => $artistName, 'plays' => $artistPlays],
            ];
        }

        return $base + ['available' => true, 'complete' => $this->complete(), 'years' => $list];
    }

    /**
     * Songs you once played a lot (FORGOTTEN_MIN_PLAYS or more) but haven't
     * played for about six months, most-played first, with when you last
     * heard each and the month it peaked.
     */
    public function forgottenFavourites(): array
    {
        $all = $this->library->allScrobblesDesc(true);
        if (empty($all)) {
            return ['available' => false, 'reason' => 'Forgotten Favourites is built from your local listening history, which cron.php hasn\'t started importing yet.'];
        }

        $cutoff = time() - self::FORGOTTEN_AFTER_DAYS * 86400;
        $tracks = []; // matchKey => [artist, name, plays, last ts, month => plays]
        $dt = new DateTime('now', $this->tz);
        foreach ($all as [$artist, $name, $ts]) {
            $key = ScrobbleSources::matchKey($artist, $name);
            if (!isset($tracks[$key])) {
                // Newest first, so the first scrobble seen is the latest play.
                $tracks[$key] = [$artist, $name, 0, $ts, []];
            }
            $tracks[$key][2]++;
            if ($tracks[$key][3] < $cutoff) {
                $month = $dt->setTimestamp($ts)->format('Y-m');
                $tracks[$key][4][$month] = ($tracks[$key][4][$month] ?? 0) + 1;
            }
        }

        $forgotten = array_filter($tracks, fn($t) => $t[2] >= self::FORGOTTEN_MIN_PLAYS && $t[3] < $cutoff);
        if (empty($forgotten)) {
            return [
                'available' => false,
                'reason'    => 'Nothing forgotten: every song you\'ve played ' . self::FORGOTTEN_MIN_PLAYS . '+ times has had a play in the last six months'
                    . ($this->complete() ? '.' : ', at least in the history imported so far.'),
            ];
        }

        uasort($forgotten, fn($a, $b) => $b[2] <=> $a[2]);
        $limit = max(1, (int) ($this->config['forgotten_limit'] ?? 10));
        $now = new DateTime('now', $this->tz);
        $list = [];
        foreach (array_slice($forgotten, 0, $limit) as [$artist, $name, $plays, $last, $months]) {
            arsort($months);
            $peak = (string) array_key_first($months);
            $lastDt = (new DateTime('@' . $last))->setTimezone($this->tz);
            $list[] = [
                'name'        => $name,
                'artist'      => $artist,
                'plays'       => $plays,
                'last_played' => $lastDt->format('j F Y'),
                'ago'         => self::ago($lastDt, $now),
                'peak_month'  => (new DateTime($peak . '-01', $this->tz))->format('F Y'),
                'peak_plays'  => $months[$peak],
                'art'         => $this->lastfm->getTrackArt($artist, $name),
            ];
        }

        return ['available' => true, 'complete' => $this->complete(), 'min_plays' => self::FORGOTTEN_MIN_PLAYS, 'tracks' => $list];
    }

    /**
     * Your top genres month by month over the last twelve months (this one
     * included, so far). Each artist's play is shared across their genre
     * tags, so a month's segments are shares of its tagged plays.
     */
    public function genreDrift(): array
    {
        $now = new DateTime('now', $this->tz);
        $firstMonth = (new DateTime($now->format('Y-m-01'), $this->tz))->modify('-' . (self::DRIFT_MONTHS - 1) . ' months');
        $scrobbles = $this->library->scrobblesInRange($firstMonth->getTimestamp(), time());
        if ($scrobbles === null) {
            return ['available' => false, 'reason' => 'Genre Drift is built from your local listening history, which doesn\'t reach back to ' . $firstMonth->format('F Y') . ' yet. It fills in as cron.php runs.'];
        }
        if (empty($scrobbles)) {
            return ['available' => false, 'reason' => 'No scrobbles in the last ' . self::DRIFT_MONTHS . ' months.'];
        }

        // Plays per month per artist, and across the whole stretch.
        $monthKeys = [];
        $cursor = clone $firstMonth;
        for ($i = 0; $i < self::DRIFT_MONTHS; $i++) {
            $monthKeys[] = $cursor->format('Y-m');
            $cursor->modify('+1 month');
        }
        $monthArtists = array_fill_keys($monthKeys, []);
        $artistTotals = [];
        $displayNames = [];
        $dt = new DateTime('now', $this->tz);
        foreach ($scrobbles as [$artist, , $ts]) {
            $month = $dt->setTimestamp($ts)->format('Y-m');
            if (!isset($monthArtists[$month])) {
                continue;
            }
            $key = self::lower($artist);
            $displayNames[$key] = $artist;
            $monthArtists[$month][$key] = ($monthArtists[$month][$key] ?? 0) + 1;
            $artistTotals[$key] = ($artistTotals[$key] ?? 0) + 1;
        }

        // Each artist's genre mix (shares summing to 1), from cached tags only.
        arsort($artistTotals);
        $spotifyGenres = !empty($this->config['spotify_client_id']) && !empty($this->config['spotify_client_secret']);
        $artistGenres = [];
        foreach (array_slice(array_keys($artistTotals), 0, self::DRIFT_ARTISTS) as $key) {
            $scores = $this->lastfm->scoreGenreTags([$displayNames[$key] => 1], true, $spotifyGenres);
            $sum = array_sum($scores);
            if ($sum > 0) {
                $artistGenres[$key] = array_map(fn($s) => $s / $sum, $scores);
            }
        }

        // Each month's genre shares, and which genres lead across the year
        // (each month counts equally, so a quiet month's phase still shows).
        $monthShares = [];
        $overall = [];
        $monthStats = [];
        foreach ($monthArtists as $month => $artists) {
            $plays = array_sum($artists);
            $tagged = 0;
            $scores = [];
            foreach ($artists as $key => $n) {
                if (!isset($artistGenres[$key])) {
                    continue;
                }
                $tagged += $n;
                foreach ($artistGenres[$key] as $genre => $share) {
                    $scores[$genre] = ($scores[$genre] ?? 0) + $share * $n;
                }
            }
            $shares = $tagged > 0 ? array_map(fn($s) => $s / $tagged, $scores) : [];
            arsort($shares);
            $monthShares[$month] = $shares;
            $monthStats[$month] = [$plays, $tagged];
            foreach ($shares as $genre => $share) {
                $overall[$genre] = ($overall[$genre] ?? 0) + $share;
            }
        }

        if (empty($overall)) {
            return ['available' => false, 'reason' => 'None of the artists you played in the last ' . self::DRIFT_MONTHS . ' months have genre tags cached yet. cron.php tags more on every run.'];
        }

        arsort($overall);
        $topGenres = array_slice(array_keys($overall), 0, self::DRIFT_GENRES);
        $activeMonths = count(array_filter($monthStats, fn($s) => $s[1] > 0));

        $months = [];
        $phase = null;
        foreach ($monthKeys as $month) {
            [$plays, $tagged] = $monthStats[$month];
            $shares = $monthShares[$month];
            $segments = [];
            $shown = 0.0;
            foreach ($topGenres as $genre) {
                $pct = round(($shares[$genre] ?? 0) * 100, 1);
                $segments[] = ['name' => ucwords($genre), 'pct' => $pct];
                $shown += $pct;
            }
            if ($tagged > 0) {
                $segments[] = ['name' => 'Other', 'pct' => round(max(0, 100 - $shown), 1)];
            }

            // The month a genre ran furthest above its usual share: a "phase".
            if ($tagged >= 20 && $activeMonths >= 3) {
                foreach ($topGenres as $genre) {
                    $share = $shares[$genre] ?? 0;
                    $usual = $overall[$genre] / $activeMonths;
                    if ($share - $usual >= 0.1 && ($phase === null || $share - $usual > $phase['lift'])) {
                        $phase = ['genre' => ucwords($genre), 'month' => $month, 'lift' => $share - $usual, 'pct' => round($share * 100), 'usual_pct' => round($usual * 100)];
                    }
                }
            }

            $monthDt = new DateTime($month . '-01', $this->tz);
            $months[] = [
                'key'      => $month,
                'label'    => $monthDt->format('F Y'),
                'short'    => $monthDt->format('M'),
                'plays'    => $plays,
                'coverage' => $plays > 0 ? round($tagged / $plays * 100) : 0,
                'top'      => !empty($shares) ? ucwords((string) array_key_first($shares)) : null,
                'segments' => $segments,
            ];
        }

        if ($phase !== null) {
            $phase['month'] = (new DateTime($phase['month'] . '-01', $this->tz))->format('F Y');
            unset($phase['lift']);
        }

        return [
            'available' => true,
            'genres'    => array_map('ucwords', $topGenres),
            'months'    => $months,
            'phase'     => $phase,
        ];
    }

    private function complete(): bool
    {
        return (bool) ($this->library->coverage()['backfill_complete'] ?? false);
    }

    private static function lower(string $s): string
    {
        return function_exists('mb_strtolower') ? mb_strtolower($s, 'UTF-8') : strtolower($s);
    }

    /** "7 months ago", "2 years ago" — whole units, rounded down. */
    private static function ago(DateTime $then, DateTime $now): string
    {
        $diff = $then->diff($now);
        if ($diff->y >= 1) {
            return $diff->y . ' year' . ($diff->y === 1 ? '' : 's') . ' ago';
        }

        return $diff->m . ' month' . ($diff->m === 1 ? '' : 's') . ' ago';
    }
}
