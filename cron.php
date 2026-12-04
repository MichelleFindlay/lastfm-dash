<?php

/**
 * Pre-warms the insight-widget, Genre Breakdown, Favourite Tracks/Trending,
 * and lifetime-stats caches on a schedule, so visitors always get an
 * already-cached response instead of triggering a slow cold computation on
 * their own page load (some widgets sample deep into your library and can
 * take a minute or more on a cache miss — see lib/Widgets.php — Genre
 * Breakdown makes one artist.gettoptags call per top artist per period, and
 * each not-yet-seen track in Favourite Tracks/Trending costs a handful of
 * live lookups of its own — album art fallback via Spotify/Apple Music, a
 * Grammy Award check — multiplied across every period x panel combination).
 *
 * Also grows a local, compressed copy of your full scrobble history (see
 * lib/LibrarySync.php) a bounded batch at a time, so Favourite Tracks /
 * Trending / Genre Breakdown can eventually be computed for every period
 * from that local file — with exact calendar boundaries instead of Last.fm's
 * approximate rolling windows — rather than a live call on every request.
 * Genre Breakdown additionally scores every distinct artist you've
 * scrobbled once tagged (no "Other" bucket, unlike the live sampled
 * fallback), so a separate batch each run fetches tags for artists that
 * don't have any cached yet, and another looks up release years (see
 * lib/ReleaseYears.php) for Year in Review and the Time Machine widget.
 * A large library can take many runs to fully
 * backfill either one; that's the point: each run does a small, fixed
 * amount of work instead of one huge one.
 *
 * Run this every 15 minutes, matching the cache TTL used in widgets.php and
 * LastFm::getInfo(). Two ways to schedule it (crontab syntax: minute 0,15,
 * 30,45 of every hour — equivalent to the more common "star-slash-15" form,
 * written out here so it doesn't get parsed as the end of this comment):
 *
 *   Real system cron (preferred, if you have shell access):
 *     0,15,30,45 * * * * php /full/path/to/lastfm-dash/cron.php >/dev/null 2>&1
 *
 *   URL-based "cron" (common on shared hosting control panels):
 *     0,15,30,45 * * * * curl -s "https://yourdomain.com/path/cron.php?token=YOUR_CRON_SECRET" >/dev/null
 *
 * Once scheduled, set 'cron_enabled' => true in config.php so the app knows
 * background refresh is in place (shown as a small footer note).
 *
 * If you set 'cron_secret' in config.php, HTTP requests must include a
 * matching ?token= to run this — leaving it blank allows any HTTP request
 * to trigger it, which is fine for most setups but worth locking down if
 * this URL is easily guessable and you'd rather not have random hits
 * trigger a potentially expensive run.
 */

if (function_exists('set_time_limit')) {
    @set_time_limit(300);
}

require_once __DIR__ . '/lib/LastFm.php';
require_once __DIR__ . '/lib/Widgets.php';
require_once __DIR__ . '/lib/WidgetCache.php';
require_once __DIR__ . '/lib/WidgetRegistry.php';
require_once __DIR__ . '/lib/LibrarySync.php';

$isCli = PHP_SAPI === 'cli';

function respond(string $message, int $httpStatus = 200): void
{
    global $isCli;

    if ($isCli) {
        fwrite(STDOUT, $message . "\n");
        return;
    }

    http_response_code($httpStatus);
    header('Content-Type: text/plain');
    echo $message . "\n";
}

$configFile = __DIR__ . '/config.php';
if (!is_file($configFile)) {
    respond('cron.php: missing config.php', 500);
    exit(1);
}

$config = require $configFile;

if (!$isCli) {
    $secret = $config['cron_secret'] ?? '';
    if ($secret !== '' && ($_GET['token'] ?? '') !== $secret) {
        respond('cron.php: invalid or missing token', 403);
        exit(1);
    }
}

$lastfm = LastFm::fromConfig($config, (int) ($config['cache_ttl'] ?? 60));
$widgets = new Widgets($lastfm, $config);
$library = LibrarySync::fromConfig($lastfm, $config);
$handlers = WidgetRegistry::handlers($lastfm, $widgets, $config, $library);

$refreshed = [];
$failed = [];

// Local library sync — catch up on new scrobbles first (cheap), then spend
// a bounded amount of work continuing the historical backfill (expensive
// only in aggregate, across many runs).
try {
    $library->syncRecent();
    $refreshed[] = 'library_sync';
} catch (Throwable $e) {
    $failed[] = 'library_sync';
}

try {
    $pagesPerRun = max(1, (int) ($config['library_backfill_pages_per_run'] ?? 20));
    $backfill = $library->backfillBatch($pagesPerRun);
    $refreshed[] = 'library_backfill';
} catch (Throwable $e) {
    $failed[] = 'library_backfill';
}

// Imported listening history (ListenBrainz / Libre.fm, if configured — see
// lib/ScrobbleSources.php): same two steps as above, run independently per
// source, de-duplicated against what Last.fm (or another source) already
// recorded. Runs before the tag backfill so imported artists get tagged too.
// A failing source is reported here and just resumes next run.
try {
    $importSync = $library->syncImports();
    $importBackfill = $library->backfillImports(max(1, (int) ($config['library_backfill_pages_per_run'] ?? 20)));
    foreach (array_keys($importSync + $importBackfill) as $id) {
        if (isset($importSync[$id]['error']) || isset($importBackfill[$id]['error'])) {
            $failed[] = 'import_' . $id;
        }
    }
    if ($importSync || $importBackfill) {
        $refreshed[] = 'library_imports';
    }
} catch (Throwable $e) {
    $failed[] = 'library_imports';
}

// Genre tag backfill — so the local, uncapped ("no Other") Genre Breakdown
// gradually gains full coverage of every distinct artist you've scrobbled,
// instead of needing a lookup burst covering potentially thousands of
// artists on a single request.
try {
    $tagsPerRun = max(1, (int) ($config['library_tag_backfill_per_run'] ?? 50));
    $tagBackfill = $library->backfillArtistTags($tagsPerRun);
    $refreshed[] = 'library_tags';
} catch (Throwable $e) {
    $failed[] = 'library_tags';
}

// Release years — looked up a bounded batch per run (MusicBrainz allows
// about one request a second), this year's most-played tracks first so the
// current Year in Review fills in soonest. Stops after 90 seconds whatever
// the batch size, so the rest of this run still fits cron's time limit.
try {
    $releaseYears = new ReleaseYears(
        __DIR__,
        $config['github_repo'] ?? '',
        new Spotify($config['spotify_client_id'] ?? '', $config['spotify_client_secret'] ?? ''),
        new AppleMusic(__DIR__)
    );
    $yearBackfill = $releaseYears->backfill(
        $library->tracksByImportance(LastFm::resolveTimezone($config['timezone'] ?? '')),
        max(1, (int) ($config['release_year_lookups_per_run'] ?? 40)),
        90
    );
    $refreshed[] = 'release_years';
} catch (Throwable $e) {
    $failed[] = 'release_years';
}

foreach (WidgetRegistry::SIMPLE_IDS as $id) {
    try {
        WidgetCache::remember($id, ['id' => $id], 900, $handlers[$id]);
        $refreshed[] = $id;
    } catch (Throwable $e) {
        $failed[] = $id;
    }
}

// Genre Breakdown — pre-warm every period the picker offers. The handler
// reads its period from $_GET (matching how widgets.php's on-demand
// requests are shaped), so it's faked here for each period in turn; the
// cache key WidgetCache derives from $params matches what widgets.php will
// look up on a real request with the same ?id=genre&period=... .
foreach (['all_time', 'this_year', 'this_month', 'this_week', 'today'] as $period) {
    $params = ['id' => 'genre', 'period' => $period];
    try {
        $_GET = $params;
        WidgetCache::remember('genre', $params, 900, $handlers['genre']);
        $refreshed[] = 'genre_' . $period;
    } catch (Throwable $e) {
        $failed[] = 'genre_' . $period;
    }
}

// Favourite Tracks / Trending — pre-warm every period x panel combination
// the picker offers, same reasoning as Genre Breakdown above: each track
// not seen before costs a handful of live lookups (album art fallback via
// Spotify/Apple Music, Grammy Award lookup), so this keeps that cost in the
// background instead of on whoever's page load happens to hit a new track
// first — index.php's own server-rendered Favourite Tracks/Trending panels
// share these same underlying per-artist/per-track caches (keyed by artist
// and track name, not by this widget wrapper), so warming them here speeds
// up that direct render path too, not just the AJAX period-switch endpoint.
foreach (['all_time', 'this_year', 'this_month', 'this_week', 'today'] as $period) {
    foreach (['favourites', 'trending'] as $panel) {
        $params = ['id' => 'tracks', 'period' => $period, 'panel' => $panel];
        try {
            $_GET = $params;
            WidgetCache::remember('tracks', $params, 900, $handlers['tracks']);
            $refreshed[] = 'tracks_' . $period . '_' . $panel;
        } catch (Throwable $e) {
            $failed[] = 'tracks_' . $period . '_' . $panel;
        }
    }
}

// Year in Review — the default (latest) year, i.e. what the Wrapped button
// opens with. Other years are built on demand when picked.
try {
    $_GET = ['id' => 'wrapped'];
    WidgetCache::remember('wrapped', $_GET, 900, $handlers['wrapped']);
    $refreshed[] = 'wrapped';
} catch (Throwable $e) {
    $failed[] = 'wrapped';
}

// Lifetime Stats — shown on the main page and used by the Distance widget.
try {
    $lastfm->getInfo();
    $refreshed[] = 'lifetime_stats';
} catch (Throwable $e) {
    $failed[] = 'lifetime_stats';
}

$summary = sprintf(
    '[%s] lastfm-dash cron: refreshed %d/%d (%s)',
    date('c'),
    count($refreshed),
    count($refreshed) + count($failed),
    $failed ? 'failed: ' . implode(', ', $failed) : 'all ok'
);

if (isset($backfill) && $lastfm->hasUser()) {
    $summary .= $backfill['complete']
        ? ' — library backfill complete'
        : sprintf(' — library backfill: +%d pages, +%d scrobbles this run', $backfill['pages'], $backfill['scrobbles']);
}

foreach ($importBackfill ?? [] as $id => $r) {
    $synced = $importSync[$id]['scrobbles'] ?? 0;
    if (isset($r['error']) || isset($importSync[$id]['error'])) {
        $summary .= sprintf(' — %s: %s', $r['label'], $r['error'] ?? $importSync[$id]['error']);
    } elseif ($r['complete']) {
        $summary .= sprintf(' — %s import complete (+%d new)', $r['label'], $synced);
    } else {
        $summary .= sprintf(' — %s import%s: +%d pages, +%d scrobbles this run (+%d new)', $r['label'], !empty($r['rescan']) ? ' (re-scanning: the service has listens we missed)' : '', $r['pages'], $r['scrobbles'], $synced);
    }
}

if (isset($tagBackfill)) {
    $summary .= sprintf(' — artist tags: +%d this run (%d distinct artists)', $tagBackfill['tagged'], $tagBackfill['total_artists']);
}

if (isset($yearBackfill)) {
    $summary .= sprintf(' — release years: +%d looked up this run, %d known, %d still to look up', $yearBackfill['looked_up'], $yearBackfill['known'], $yearBackfill['pending']);
}

respond($summary, $failed ? 500 : 200);
