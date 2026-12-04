<?php

require_once __DIR__ . '/GrammyAwards.php';
require_once __DIR__ . '/Certifications.php';
require_once __DIR__ . '/ReleaseYears.php';
require_once __DIR__ . '/YearInReview.php';
require_once __DIR__ . '/HistoryWidgets.php';

/**
 * Builds the id => compute-closure map for every widget endpoint. Shared
 * between widgets.php (serves a widget on demand) and cron.php (pre-warms
 * them on a schedule) so the two definitions can't drift out of sync.
 */
class WidgetRegistry
{
    /**
     * Widget ids that take no extra query params — the set cron.php
     * pre-warms directly. "tracks" is excluded: it's parameterized by
     * period and panel, so pre-warming every combination is a separate
     * concern from "the insight widgets". "genre" is also parameterized by
     * period, but cron.php pre-warms it separately below, since it's the
     * main page's slowest cold-cache path (one artist.gettoptags call per
     * top artist, per period).
     */
    public const SIMPLE_IDS = [
        'listening_clock',
        'energy_curve',
        'distance',
        'festival',
        'mood',
        'bpm',
        'before_famous',
        'obscurity',
        'decade_mix',
        'on_this_day',
        'forgotten',
        'genre_drift',
    ];

    public static function handlers(LastFm $lastfm, Widgets $widgets, array $config, LibrarySync $library): array
    {
        $spotify = new Spotify($config['spotify_client_id'] ?? '', $config['spotify_client_secret'] ?? '');
        $appleMusic = new AppleMusic(__DIR__ . '/..');
        $grammyAwards = new GrammyAwards(__DIR__ . '/..');
        $certifications = new Certifications(__DIR__ . '/..', $config['github_repo'] ?? '');
        $yearInReview = self::yearInReview($lastfm, $config, $library, $spotify, $appleMusic);
        $history = new HistoryWidgets($library, $lastfm, $config);

        return [
            'listening_clock' => fn() => $widgets->listeningClock(),
            'energy_curve'    => fn() => $widgets->energyCurve(),
            'distance'        => fn() => $widgets->distanceListened(),
            'festival'        => fn() => $widgets->festivalPoster(),
            'mood'            => fn() => $widgets->moodWeather(),
            'bpm'             => fn() => $widgets->bpmPulse(),
            'before_famous'   => fn() => $widgets->beforeFamous(),
            'obscurity'       => fn() => $widgets->obscurityIndex(),
            'decade_mix'      => fn() => $yearInReview->decadeMix(),
            'on_this_day'     => fn() => $history->onThisDay(),
            'forgotten'       => fn() => $history->forgottenFavourites(),
            'genre_drift'     => fn() => $history->genreDrift(),
            // Not on the page — only the MCP server's widget_release_years tool asks for it.
            'release_years'   => fn() => $yearInReview->timeMachine(),
            // Year in Review — ?year=YYYY, defaulting to the latest covered year.
            'wrapped'         => function () use ($yearInReview) {
                $year = (int) ($_GET['year'] ?? 0);

                return $yearInReview->build($year > 0 ? $year : $yearInReview->defaultYear());
            },
            'genre'           => function () use ($lastfm, $library, $config) {
                $period = LastFm::validUiPeriod($_GET['period'] ?? '');
                $tz = LastFm::resolveTimezone($config['timezone'] ?? '');
                $artistLimit = (int) ($config['genre_artist_limit'] ?? 20);
                $genreLimit = (int) ($config['genre_limit'] ?? 8);
                $spotifyAvailable = !empty($config['spotify_client_id']) && !empty($config['spotify_client_secret']);

                $genres = $library->genresForUiPeriod($period, $tz, $spotifyAvailable)
                    ?? $lastfm->getGenresForUiPeriod($period, $artistLimit, $genreLimit, $tz, $spotifyAvailable);

                return ['available' => !empty($genres), 'period' => $period, 'genres' => $genres];
            },
            'tracks' => function () use ($lastfm, $library, $config, $spotify, $appleMusic, $grammyAwards, $certifications) {
                $period = LastFm::validUiPeriod($_GET['period'] ?? '');
                $panel = ($_GET['panel'] ?? '') === 'trending' ? 'trending' : 'favourites';
                $limit = (int) ($panel === 'trending' ? ($config['trend_limit'] ?? 8) : ($config['top_limit'] ?? 8));
                $tz = LastFm::resolveTimezone($config['timezone'] ?? '');

                $tracks = $library->tracksForPeriod($period, $limit, $tz)
                    ?? $lastfm->getTracksForUiPeriod($period, $limit, $tz);
                $maxPlaycount = max(array_map(fn($t) => (int) ($t['playcount'] ?? 0), $tracks ?: [['playcount' => 1]]));

                $items = [];
                foreach ($tracks as $i => $t) {
                    $playcount = (int) ($t['playcount'] ?? 0);
                    $artistName = $t['artist']['name'] ?? '';
                    $art = $lastfm->getTrackArt($artistName, $t['name'] ?? '') ?: LastFm::bestImage($t['image'] ?? []);
                    // Reuses the same cached track.getInfo lookup getTrackArt()
                    // just made, so this costs nothing extra.
                    if ($art === '') {
                        $match = $spotify->searchTrack($artistName, $t['name'] ?? '');
                        $art = $match['art'] ?? '';
                    }
                    if ($art === '') {
                        $appleMatch = $appleMusic->searchTrack($artistName, $t['name'] ?? '');
                        $art = $appleMatch['art'] ?? '';
                    }
                    $album = $lastfm->getTrackAlbum($artistName, $t['name'] ?? '');
                    $stats = $lastfm->getTrackStats($artistName, $t['name'] ?? '');
                    $insights = $library->trackInsights($artistName, $t['name'] ?? '', $tz);
                    $award = $grammyAwards->findAward($artistName, $t['name'] ?? '');
                    $explicit = $spotify->isExplicit($artistName, $t['name'] ?? '', $appleMusic);
                    $certs = $certifications->find($artistName, $t['name'] ?? '');

                    $items[] = [
                        'rank'      => $i + 1,
                        'name'      => $t['name'] ?? '',
                        'artist'    => $artistName,
                        'playcount' => $playcount,
                        'pct'       => max(4, round($playcount / $maxPlaycount * 100)),
                        'art'       => $art,
                        'album'     => $album,
                        'listeners' => $stats['listeners'],
                        'global_playcount' => $stats['playcount'],
                        'insights'  => $insights,
                        'loved'     => $stats['loved'],
                        'grammy'    => $award,
                        'explicit'  => $explicit,
                        'certs'     => $certs,
                    ];
                }

                return ['available' => !empty($items), 'period' => $period, 'panel' => $panel, 'tracks' => $items];
            },
        ];
    }

    /** Shared by handlers() and cron.php, which also uses it to pick which year to pre-warm. */
    public static function yearInReview(LastFm $lastfm, array $config, LibrarySync $library, ?Spotify $spotify = null, ?AppleMusic $appleMusic = null): YearInReview
    {
        $spotify = $spotify ?? new Spotify($config['spotify_client_id'] ?? '', $config['spotify_client_secret'] ?? '');
        $appleMusic = $appleMusic ?? new AppleMusic(__DIR__ . '/..');
        $releaseYears = new ReleaseYears(__DIR__ . '/..', $config['github_repo'] ?? '', $spotify, $appleMusic);

        return new YearInReview($library, $releaseYears, $lastfm, $config, $spotify->isConfigured() ? $spotify : null, $appleMusic);
    }
}
