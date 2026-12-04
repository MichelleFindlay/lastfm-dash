<?php

require_once __DIR__ . '/LibrarySync.php';
require_once __DIR__ . '/ReleaseYears.php';
require_once __DIR__ . '/ScrobbleSources.php';

/**
 * Year in Review ("Wrapped") — a calendar year of listening summed up,
 * computed entirely from the local scrobble snapshot (lib/LibrarySync.php)
 * plus already-cached release years (lib/ReleaseYears.php) and genre tags,
 * so it never triggers a burst of live lookups. The only live calls are
 * album art for the handful of tracks shown, through the same cached
 * lookups Favourite Tracks already makes.
 *
 * Also builds the all-time "Time Machine" widget (release-decade profile),
 * since it shares the release-year analysis.
 */
class YearInReview
{
    private const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    private const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

    private LibrarySync $library;
    private ReleaseYears $releaseYears;
    private LastFm $lastfm;
    private ?Spotify $spotify;
    private ?AppleMusic $appleMusic;
    private array $config;
    private DateTimeZone $tz;

    public function __construct(LibrarySync $library, ReleaseYears $releaseYears, LastFm $lastfm, array $config, ?Spotify $spotify = null, ?AppleMusic $appleMusic = null)
    {
        $this->library = $library;
        $this->releaseYears = $releaseYears;
        $this->lastfm = $lastfm;
        $this->config = $config;
        $this->spotify = $spotify;
        $this->appleMusic = $appleMusic;
        $this->tz = LastFm::resolveTimezone($config['timezone'] ?? '');
    }

    /** The year to show when none is asked for: this year if covered, else the latest covered one. */
    public function defaultYear(): int
    {
        $years = $this->library->coveredYears($this->tz);

        return $years[0] ?? (int) (new DateTime('now', $this->tz))->format('Y');
    }

    public function build(int $year): array
    {
        $years = $this->library->coveredYears($this->tz);
        $currentYear = (int) (new DateTime('now', $this->tz))->format('Y');
        $base = ['year' => $year, 'years' => $years, 'current_year' => $currentYear];

        if (!in_array($year, $years, true)) {
            return $base + [
                'available' => false,
                'reason'    => empty($years)
                    ? 'Year in Review is built from your local listening history, which hasn\'t reached back to 1 January yet. It fills in as cron.php runs.'
                    : 'Your local listening history doesn\'t cover ' . $year . ' yet.',
            ];
        }

        $since = (new DateTime($year . '-01-01', $this->tz))->getTimestamp();
        $until = min(time(), (new DateTime(($year + 1) . '-01-01', $this->tz))->getTimestamp() - 1);
        $scrobbles = $this->library->scrobblesInRange($since, $until) ?? [];

        if (empty($scrobbles)) {
            return $base + ['available' => false, 'reason' => 'No scrobbles in ' . $year . '.'];
        }

        $total = count($scrobbles);
        $avgMinutes = (float) ($this->config['avg_track_minutes'] ?? 3.5);

        $artists = [];   // lowercased name => [display name, plays, days set, months set, first play ts]
        $tracks = [];    // matchKey => [artist, name, plays]
        $trackDays = []; // matchKey . date => plays
        $trackNight = [];   // matchKey => plays between midnight and 4am
        $trackSeasons = []; // season index => matchKey => plays
        $trackWeeks = [];   // matchKey . ISO week => plays
        $nightPlays = 0;
        $firstScrobble = null;
        $lastScrobble = null;
        $days = [];      // Y-m-d => plays
        $months = array_fill(0, 12, 0);
        $hours = array_fill(0, 24, 0);
        $weekdays = array_fill(0, 7, 0);

        $dt = new DateTime('now', $this->tz);
        foreach ($scrobbles as [$artist, $name, $ts]) {
            $dt->setTimestamp($ts);
            $date = $dt->format('Y-m-d');
            $month = (int) $dt->format('n') - 1;
            $hour = (int) $dt->format('G');
            $months[$month]++;
            $hours[$hour]++;
            $weekdays[(int) $dt->format('N') - 1]++;
            $days[$date] = ($days[$date] ?? 0) + 1;

            $artistKey = self::lower($artist);
            if (!isset($artists[$artistKey])) {
                $artists[$artistKey] = [$artist, 0, [], [], $ts];
            }
            $artists[$artistKey][1]++;
            $artists[$artistKey][2][$date] = true;
            $artists[$artistKey][3][$month] = true;
            $artists[$artistKey][4] = min($artists[$artistKey][4], $ts);

            $trackKey = ScrobbleSources::matchKey($artist, $name);
            if (!isset($tracks[$trackKey])) {
                $tracks[$trackKey] = [$artist, $name, 0];
            }
            $tracks[$trackKey][2]++;
            $trackDays[$trackKey . "\x02" . $date] = ($trackDays[$trackKey . "\x02" . $date] ?? 0) + 1;

            $weekKey = $trackKey . "\x02" . $dt->format('o-W');
            $trackWeeks[$weekKey] = ($trackWeeks[$weekKey] ?? 0) + 1;
            if ($firstScrobble === null || $ts < $firstScrobble[2]) {
                $firstScrobble = [$artist, $name, $ts];
            }
            if ($lastScrobble === null || $ts > $lastScrobble[2]) {
                $lastScrobble = [$artist, $name, $ts];
            }

            $season = intdiv(($month + 1) % 12, 3); // 0 = Jan/Feb/Dec, 1 = Mar–May, 2 = Jun–Aug, 3 = Sep–Nov
            $trackSeasons[$season][$trackKey] = ($trackSeasons[$season][$trackKey] ?? 0) + 1;
            if ($hour < 4) {
                $trackNight[$trackKey] = ($trackNight[$trackKey] ?? 0) + 1;
                $nightPlays++;
            }
        }

        uasort($artists, fn($a, $b) => $b[1] <=> $a[1]);
        uasort($tracks, fn($a, $b) => $b[2] <=> $a[2]);

        // --- Top artists / tracks ---
        $topArtists = [];
        foreach (array_slice($artists, 0, 5, true) as [$display, $plays, $artistDays]) {
            $topArtists[] = ['name' => $display, 'plays' => $plays, 'pct' => round($plays / $total * 100, 1), 'days' => count($artistDays)];
        }

        $topTracks = [];
        foreach (array_slice($tracks, 0, 5, true) as [$artist, $name, $plays]) {
            $topTracks[] = ['name' => $name, 'artist' => $artist, 'plays' => $plays, 'art' => $this->art($artist, $name)];
        }

        // The top artist's own most-played tracks this year: the first for
        // their slide's artwork, the top three listed under it.
        $topArtistTrack = null;
        $topArtistTracks = [];
        if (!empty($topArtists)) {
            $topArtistKey = self::lower($topArtists[0]['name']);
            foreach ($tracks as [$artist, $name, $plays]) {
                if (self::lower($artist) === $topArtistKey) {
                    $topArtistTracks[] = ['name' => $name, 'plays' => $plays];
                    if ($topArtistTrack === null) {
                        $topArtistTrack = ['name' => $name, 'plays' => $plays, 'art' => $this->art($artist, $name)];
                    }
                    if (count($topArtistTracks) === 3) {
                        break;
                    }
                }
            }
        }

        // --- Late-night anthem: most played between midnight and 4am ---
        $lateNight = null;
        if (!empty($trackNight)) {
            arsort($trackNight);
            $nightKey = (string) array_key_first($trackNight);
            if ($trackNight[$nightKey] >= 3) {
                [$artist, $name] = $tracks[$nightKey];
                $lateNight = [
                    'name'        => $name,
                    'artist'      => $artist,
                    'plays'       => $trackNight[$nightKey],
                    'art'         => $this->art($artist, $name),
                    'night_plays' => $nightPlays,
                    'pct'         => round($nightPlays / $total * 100),
                ];
            }
        }

        // --- Biggest obsession: most plays of one song in a single week ---
        $obsession = null;
        arsort($trackWeeks);
        $obsessionKey = (string) array_key_first($trackWeeks);
        if ($trackWeeks[$obsessionKey] >= 5) {
            [$trackKey, $week] = explode("\x02", $obsessionKey);
            [$isoYear, $isoWeek] = array_map('intval', explode('-', $week));
            [$artist, $name] = $tracks[$trackKey];
            $obsession = [
                'name'      => $name,
                'artist'    => $artist,
                'plays'     => $trackWeeks[$obsessionKey],
                'week_of'   => (new DateTime('now', $this->tz))->setISODate($isoYear, $isoWeek)->format('j F'),
                'art'       => $this->art($artist, $name),
            ];
        }

        // --- First and last song of the year ---
        $bookend = function (array $s): array {
            return [
                'name'   => $s[1],
                'artist' => $s[0],
                'when'   => (new DateTime('@' . $s[2]))->setTimezone($this->tz)->format('j F \a\t H:i'),
                'art'    => $this->art($s[0], $s[1]),
            ];
        };
        $firstSong = $bookend($firstScrobble);
        $lastSong = $bookend($lastScrobble);

        // --- Song of each season ---
        $seasons = $this->seasonSongs($trackSeasons, $tracks);

        // --- Most loyal artist: played in the most different months ---
        $loyal = null;
        $topKey = !empty($topArtists) ? self::lower($topArtists[0]['name']) : null;
        foreach ($artists as $key => [$display, $plays, , $artistMonths]) {
            $n = count($artistMonths);
            // Ties go to someone other than the top artist, who has a slide already.
            if ($loyal === null || $n > $loyal['months'] || ($n === $loyal['months'] && $loyal['key'] === $topKey && $key !== $topKey)) {
                $flags = array_fill(0, 12, 0);
                foreach (array_keys($artistMonths) as $m) {
                    $flags[$m] = 1;
                }
                $loyal = ['key' => $key, 'name' => $display, 'months' => $n, 'plays' => $plays, 'month_flags' => $flags];
            }
        }
        if ($loyal !== null) {
            $loyal['is_top_artist'] = $loyal['key'] === $topKey;
            $loyal['months_so_far'] = $year === $currentYear ? (int) (new DateTime('@' . $until))->setTimezone($this->tz)->format('n') : 12;
            unset($loyal['key']);
            if ($loyal['months'] < 3) {
                $loyal = null;
            }
        }

        // --- Genres (cache-only tags, same as the local Genre Breakdown) ---
        $artistPlaycounts = [];
        foreach ($artists as [$display, $plays]) {
            $artistPlaycounts[$display] = $plays;
        }
        $spotifyGenres = !empty($this->config['spotify_client_id']) && !empty($this->config['spotify_client_secret']);
        $genres = array_slice(LastFm::genresFromScores($this->lastfm->scoreGenreTags($artistPlaycounts, true, $spotifyGenres), 0, false), 0, 5);

        // --- Rhythm: months, biggest day, streak, on repeat ---
        $peakMonth = array_keys($months, max($months))[0];
        arsort($days);
        $biggestDate = (string) array_key_first($days);
        $biggestDay = ['date' => $biggestDate, 'label' => self::dayLabel($biggestDate, $this->tz), 'plays' => $days[$biggestDate]];
        $streak = self::longestStreak(array_keys($days), $this->tz);

        arsort($trackDays);
        $onRepeat = null;
        $repeatKey = (string) array_key_first($trackDays);
        if ($trackDays[$repeatKey] >= 3) {
            [$trackKey, $date] = explode("\x02", $repeatKey);
            $onRepeat = [
                'name'   => $tracks[$trackKey][1],
                'artist' => $tracks[$trackKey][0],
                'plays'  => $trackDays[$repeatKey],
                'date'   => $date,
                'label'  => self::dayLabel($date, $this->tz),
            ];
        }

        $timeOfDay = self::timeOfDay($hours);
        $peakWeekday = array_keys($weekdays, max($weekdays))[0];

        // --- Discoveries (needs the full history to know what's truly new) ---
        $discoveries = null;
        $newArtistPlays = 0;
        $firstPlays = $this->library->firstPlayByArtist();
        // Not for the year your history starts in, when every artist is "new".
        if ($firstPlays !== null && min($firstPlays) < $since) {
            $newArtists = [];
            foreach ($artists as $key => [$display, $plays]) {
                if (($firstPlays[$key] ?? 0) >= $since) {
                    $newArtists[] = ['name' => $display, 'plays' => $plays];
                    $newArtistPlays += $plays;
                }
            }
            $discoveries = [
                'count' => count($newArtists),
                'pct'   => round(count($newArtists) / max(1, count($artists)) * 100),
                'top'   => array_slice($newArtists, 0, 3), // already in play order
            ];
        }

        // --- Comeback artist (needs the full history, like discoveries) ---
        $comeback = null;
        $history = $firstPlays !== null ? $this->library->artistHistoryBefore($since) : null;
        if ($history !== null) {
            foreach ($artists as $key => [$display, $plays, , , $firstThisYear]) {
                $before = $history[$key] ?? null;
                if ($before === null || $before[0] < 15 || $plays < 10) {
                    continue;
                }
                $gapDays = intdiv($firstThisYear - $before[1], 86400);
                if ($gapDays < 365) {
                    continue;
                }
                if ($comeback === null || $plays > $comeback['plays']) {
                    $comeback = [
                        'name'           => $display,
                        'plays'          => $plays,
                        'previous_plays' => $before[0],
                        'gap_days'       => $gapDays,
                        'gap_years'      => intdiv($gapDays, 365),
                        'last_before'    => (new DateTime('@' . $before[1]))->setTimezone($this->tz)->format('F Y'),
                        'back_on'        => (new DateTime('@' . $firstThisYear))->setTimezone($this->tz)->format('j F'),
                    ];
                }
            }
        }

        // --- Release years ---
        $releaseCoverage = 0.0;
        $eras = $this->releaseProfile(array_values($tracks), $year, $releaseCoverage);

        // --- Year over year ---
        $previous = in_array($year - 1, $years, true) ? $this->yearSummary($year - 1, $avgMinutes) : null;
        $previousTotal = $previous['scrobbles'] ?? null;

        $top5Share = array_sum(array_column($topArtists, 'plays')) / $total;

        return $base + [
            'available'      => true,
            'partial'        => $year === $currentYear,
            'through'        => (new DateTime('@' . $until))->setTimezone($this->tz)->format('j F'),
            'scrobbles'      => $total,
            'minutes'        => (int) round($total * $avgMinutes),
            'days_listened'  => count($days),
            'artist_count'   => count($artists),
            'track_count'    => count($tracks),
            'previous_total' => $previousTotal,
            'top_artists'    => $topArtists,
            'top_artist_track' => $topArtistTrack,
            'top_artist_tracks' => $topArtistTracks,
            'top_tracks'     => $topTracks,
            'genres'         => $genres,
            'months'         => $months,
            'peak_month'     => ['index' => $peakMonth, 'name' => self::MONTHS[$peakMonth], 'plays' => $months[$peakMonth]],
            'peak_weekday'   => self::WEEKDAYS[$peakWeekday],
            'hours'          => $hours,
            'time_of_day'    => $timeOfDay,
            'biggest_day'    => $biggestDay,
            'streak'         => $streak,
            'on_repeat'      => $onRepeat,
            'discoveries'    => $discoveries,
            'late_night'     => $lateNight,
            'obsession'      => $obsession,
            'first_song'     => $firstSong,
            'last_song'      => $lastSong,
            'seasons'        => $seasons,
            'loyal'          => $loyal,
            'comeback'       => $comeback,
            'previous'       => $previous,
            'eras'           => $eras,
            // % of plays with a known release year — shown while eras /
            // listening age are still null, so the slide can say how close.
            'release_year_coverage' => round($releaseCoverage),
            'personality'    => self::personality($timeOfDay, $topArtists[0]['pct'] / 100, $top5Share, $total > 0 ? $newArtistPlays / $total : 0, $discoveries !== null, $eras, count($artists) / $total),
        ];
    }

    /**
     * The most-played song of each season that has any plays, in the order
     * the seasons fall in the year. Northern-hemisphere names unless the
     * config sets 'hemisphere' => 'south'.
     *
     * @param array<int, array<string, int>> $trackSeasons season index => matchKey => plays
     * @param array<string, array{0:string, 1:string, 2:int}> $tracks
     */
    private function seasonSongs(array $trackSeasons, array $tracks): array
    {
        $south = strtolower((string) ($this->config['hemisphere'] ?? 'north')) === 'south';
        $names = $south ? ['Summer', 'Autumn', 'Winter', 'Spring'] : ['Winter', 'Spring', 'Summer', 'Autumn'];
        // Within one calendar year that "season" is January, February and December.
        $spans = ['Jan, Feb & Dec', 'Mar–May', 'Jun–Aug', 'Sep–Nov'];

        $songs = [];
        foreach ([0, 1, 2, 3] as $season) {
            if (empty($trackSeasons[$season])) {
                continue;
            }
            arsort($trackSeasons[$season]);
            $key = (string) array_key_first($trackSeasons[$season]);
            [$artist, $name] = $tracks[$key];
            $songs[] = [
                'season' => $names[$season],
                'months' => $spans[$season],
                'name'   => $name,
                'artist' => $artist,
                'plays'  => $trackSeasons[$season][$key],
                'art'    => $this->art($artist, $name),
            ];
        }

        return $songs;
    }

    /**
     * A previous year's headline numbers, for the "compared with last year"
     * slide — only asked for years coveredYears() already vouches for.
     */
    private function yearSummary(int $year, float $avgMinutes): ?array
    {
        $since = (new DateTime($year . '-01-01', $this->tz))->getTimestamp();
        $until = (new DateTime(($year + 1) . '-01-01', $this->tz))->getTimestamp() - 1;
        $scrobbles = $this->library->scrobblesInRange($since, $until);
        if (empty($scrobbles)) {
            return null;
        }

        $artists = [];
        $tracks = [];
        foreach ($scrobbles as [$artist, $name]) {
            $artistKey = self::lower($artist);
            $artists[$artistKey] = [$artist, ($artists[$artistKey][1] ?? 0) + 1];
            $trackKey = ScrobbleSources::matchKey($artist, $name);
            if (!isset($tracks[$trackKey])) {
                $tracks[$trackKey] = [$artist, $name, 0];
            }
            $tracks[$trackKey][2]++;
        }
        uasort($artists, fn($a, $b) => $b[1] <=> $a[1]);
        usort($tracks, fn($a, $b) => $b[2] <=> $a[2]);
        $topArtist = reset($artists);
        $profile = $this->releaseProfile($tracks, $year);

        return [
            'year'          => $year,
            'scrobbles'     => count($scrobbles),
            'minutes'       => (int) round(count($scrobbles) * $avgMinutes),
            'artist_count'  => count($artists),
            'top_artist'    => $topArtist[0],
            'top_track'     => ['name' => $tracks[0][1], 'artist' => $tracks[0][0]],
            'listening_age' => $profile['listening_age'] ?? null,
        ];
    }

    /**
     * Release decades of the last 30 days' listening, for the Decade Mix
     * widget — plus how much of it came out this calendar year.
     */
    public function decadeMix(): array
    {
        $days = 30;
        $scrobbles = $this->library->scrobblesInRange(time() - $days * 86400, time());
        if ($scrobbles === null) {
            return ['available' => false, 'reason' => 'Decade Mix is built from your local listening history, which doesn\'t reach back ' . $days . ' days yet. It fills in as cron.php runs.'];
        }
        if (empty($scrobbles)) {
            return ['available' => false, 'reason' => 'No scrobbles in the last ' . $days . ' days.'];
        }

        $tracks = [];
        foreach ($scrobbles as [$artist, $name]) {
            $key = ScrobbleSources::matchKey($artist, $name);
            if (!isset($tracks[$key])) {
                $tracks[$key] = [$artist, $name, 0];
            }
            $tracks[$key][2]++;
        }
        usort($tracks, fn($a, $b) => $b[2] <=> $a[2]);

        $currentYear = (int) (new DateTime('now', $this->tz))->format('Y');
        $coverage = 0.0;
        $profile = $this->releaseProfile($tracks, $currentYear, $coverage);
        if ($profile === null) {
            return ['available' => false, 'reason' => 'Release years are still being looked up: known for ' . round($coverage) . '% of your last ' . $days . ' days\' plays so far, and Decade Mix appears at 20%. cron.php looks more up on every run.'];
        }

        return ['available' => true, 'days' => $days, 'scrobbles' => count($scrobbles)] + $profile;
    }

    /**
     * All-time release-decade profile, for the "Time Machine" widget —
     * whatever's been imported so far, since it's a proportion, not a total.
     */
    public function timeMachine(): array
    {
        $all = $this->library->allScrobblesDesc(true);
        if (empty($all)) {
            return ['available' => false];
        }

        $tracks = [];
        foreach ($all as [$artist, $name]) {
            $key = ScrobbleSources::matchKey($artist, $name);
            if (!isset($tracks[$key])) {
                $tracks[$key] = [$artist, $name, 0];
            }
            $tracks[$key][2]++;
        }
        usort($tracks, fn($a, $b) => $b[2] <=> $a[2]); // releaseProfile() expects most-played first

        $profile = $this->releaseProfile($tracks, (int) (new DateTime('now', $this->tz))->format('Y'));
        if ($profile === null) {
            return ['available' => false, 'reason' => 'Release years are still being looked up — cron.php fills them in a batch at a time.'];
        }

        return ['available' => true] + $profile;
    }

    /**
     * Release-year analysis of a set of tracks, weighted by plays. Null
     * until enough of them have a known year to say anything meaningful.
     *
     * @param array<int, array{0:string, 1:string, 2:int}> $tracks [artist, name, plays], most-played first
     */
    private function releaseProfile(array $tracks, int $refYear, ?float &$coverage = null): ?array
    {
        $known = $this->releaseYears->allYears();
        $totalPlays = 0;
        $knownPlays = 0;
        $yearSum = 0;
        $decades = [];
        $decadeTop = [];
        $refYearPlays = 0;
        $oldest = [];
        $knownTracks = 0;
        $yearPlays = [];

        foreach ($tracks as [$artist, $name, $plays]) {
            $totalPlays += $plays;
            $year = $known[ReleaseYears::key($artist, $name)] ?? null;
            if ($year === null) {
                continue;
            }
            $knownTracks++;
            $knownPlays += $plays;
            $yearSum += $year * $plays;
            $yearPlays[$year] = ($yearPlays[$year] ?? 0) + $plays;
            $decade = intdiv($year, 10) * 10;
            $decades[$decade] = ($decades[$decade] ?? 0) + $plays;
            if (!isset($decadeTop[$decade])) {
                $decadeTop[$decade] = ['name' => $name, 'artist' => $artist, 'year' => $year, 'plays' => $plays];
            }
            if ($year === $refYear) {
                $refYearPlays += $plays;
            }
            $oldest[] = ['name' => $name, 'artist' => $artist, 'year' => $year, 'plays' => $plays];
        }

        $coverage = $totalPlays > 0 ? $knownPlays / $totalPlays * 100 : 0.0;
        if ($knownPlays < 10 || $knownPlays < $totalPlays * 0.2) {
            return null;
        }

        usort($oldest, fn($a, $b) => [$a['year'], $b['plays']] <=> [$b['year'], $a['plays']]);
        ksort($decades);
        $topDecade = array_keys($decades, max($decades))[0];

        $decadeList = [];
        foreach ($decades as $decade => $plays) {
            $decadeList[] = ['decade' => $decade, 'label' => $decade . 's', 'pct' => round($plays / $knownPlays * 100, 1), 'top' => $decadeTop[$decade]];
        }

        $avgYear = $yearSum / $knownPlays;

        // Listening age: people tend to stay most attached to the music of
        // their late teens, so whichever 5-year stretch of release years you
        // played most is treated as your "formative" era, and you "listen
        // like" someone who was 17 in the middle of it. Playing mostly this
        // year's releases therefore makes you 17; a 1990-94 habit, 50-ish.
        $window = null;
        foreach (array_keys($yearPlays) as $start) {
            $plays = 0;
            for ($y = $start; $y < $start + 5; $y++) {
                $plays += $yearPlays[$y] ?? 0;
            }
            if ($window === null || $plays > $window[1]) {
                $window = [$start, $plays];
            }
        }
        $eraStart = min($window[0], $refYear - 4); // a window can't run past the reference year
        $eraPlays = 0;
        for ($y = $eraStart; $y <= $eraStart + 4; $y++) {
            $eraPlays += $yearPlays[$y] ?? 0;
        }
        $listeningAge = max(13, $refYear - ($eraStart + 2) + 17);

        return [
            'avg_year'      => (int) round($avgYear),
            'avg_age'       => round(max(0, $refYear - $avgYear), 1),
            'listening_age' => $listeningAge,
            'era'           => ['from' => $eraStart, 'to' => $eraStart + 4, 'pct' => round($eraPlays / $knownPlays * 100)],
            'ref_year'      => $refYear,
            'decades'       => $decadeList,
            'top_decade'    => $topDecade . 's',
            'oldest'        => array_slice($oldest, 0, 3),
            'ref_year_pct'  => round($refYearPlays / $knownPlays * 100),
            'coverage'      => round($knownPlays / $totalPlays * 100),
            'known_tracks'  => $knownTracks,
            'total_tracks'  => count($tracks),
        ];
    }

    private function art(string $artist, string $name): string
    {
        $art = $this->lastfm->getTrackArt($artist, $name);
        if ($art === '' && $this->spotify !== null) {
            $art = $this->spotify->searchTrack($artist, $name)['art'] ?? '';
        }
        if ($art === '' && $this->appleMusic !== null) {
            $art = $this->appleMusic->searchTrack($artist, $name)['art'] ?? '';
        }

        return $art;
    }

    private static function lower(string $s): string
    {
        return function_exists('mb_strtolower') ? mb_strtolower($s, 'UTF-8') : strtolower($s);
    }

    private static function dayLabel(string $date, DateTimeZone $tz): string
    {
        return (new DateTime($date, $tz))->format('l j F');
    }

    /**
     * @param string[] $dates Y-m-d dates with at least one scrobble
     * @return array{days:int, from:string, to:string}
     */
    private static function longestStreak(array $dates, DateTimeZone $tz): array
    {
        $dayNumbers = array_map(fn($d) => intdiv((new DateTime($d, new DateTimeZone('UTC')))->getTimestamp(), 86400), $dates);
        sort($dayNumbers);

        $best = [1, $dayNumbers[0], $dayNumbers[0]];
        $run = 1;
        for ($i = 1, $n = count($dayNumbers); $i < $n; $i++) {
            $run = $dayNumbers[$i] === $dayNumbers[$i - 1] + 1 ? $run + 1 : 1;
            if ($run > $best[0]) {
                $best = [$run, $dayNumbers[$i] - $run + 1, $dayNumbers[$i]];
            }
        }

        $fmt = fn(int $day) => (new DateTime('@' . ($day * 86400)))->format('j F');

        return ['days' => $best[0], 'from' => $fmt($best[1]), 'to' => $fmt($best[2])];
    }

    /** @param int[] $hours plays per hour 0-23 */
    private static function timeOfDay(array $hours): array
    {
        $buckets = [
            'morning'   => ['label' => 'Early Bird', 'prefix' => 'Early-Bird', 'range' => 'mornings', 'hours' => [5, 6, 7, 8, 9, 10, 11]],
            'afternoon' => ['label' => 'Daytime Listener', 'prefix' => 'Daytime', 'range' => 'afternoons', 'hours' => [12, 13, 14, 15, 16]],
            'evening'   => ['label' => 'Evening Unwinder', 'prefix' => 'Twilight', 'range' => 'evenings', 'hours' => [17, 18, 19, 20, 21]],
            'night'     => ['label' => 'Night Owl', 'prefix' => 'Night-Owl', 'range' => 'late nights', 'hours' => [22, 23, 0, 1, 2, 3, 4]],
        ];

        $total = max(1, array_sum($hours));
        $best = null;
        foreach ($buckets as $id => $b) {
            $plays = array_sum(array_map(fn($h) => $hours[$h], $b['hours']));
            if ($best === null || $plays > $best['plays']) {
                $best = ['id' => $id, 'label' => $b['label'], 'prefix' => $b['prefix'], 'range' => $b['range'], 'plays' => $plays];
            }
        }
        $best['pct'] = round($best['plays'] / $total * 100);
        $best['peak_hour'] = array_keys($hours, max($hours))[0];

        return $best;
    }

    private static function personality(array $timeOfDay, float $topArtistShare, float $top5Share, float $newShare, bool $knowsNew, ?array $eras, float $variety): array
    {
        if ($knowsNew && $newShare >= 0.3) {
            $type = ['Explorer', round($newShare * 100) . '% of your listening was artists you\'d never played before this year.'];
        } elseif ($topArtistShare >= 0.15 || $top5Share >= 0.45) {
            $type = ['Devotee', 'You know exactly who you love, and you kept coming back to them.'];
        } elseif ($eras !== null && $eras['avg_age'] >= 20) {
            $type = ['Time Traveller', 'The average song you played was older than ' . (int) $eras['avg_age'] . ' years.'];
        } elseif ($eras !== null && $eras['ref_year_pct'] >= 35) {
            $type = ['Trendsetter', 'You were all over new releases this year.'];
        } elseif ($variety >= 0.12) {
            $type = ['Eclectic', 'A huge spread of artists, never stuck on one for long.'];
        } else {
            $type = ['All-Rounder', 'A bit of everything: favourites, discoveries and deep cuts.'];
        }

        return [
            'title'       => 'The ' . $timeOfDay['prefix'] . ' ' . $type[0],
            'type'        => $type[0],
            'description' => $type[1],
        ];
    }
}
