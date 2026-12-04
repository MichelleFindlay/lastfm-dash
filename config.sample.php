<?php
/**
 * Copy this file to config.php and fill in your own values.
 * config.php is gitignored so your API key never gets committed.
 *
 * Get an API key at: https://www.last.fm/api/account/create
 */
return [
    // Last.fm account. Needed unless you set listenbrainz_username or
    // librefm_username below instead: the dashboard runs on any one of the
    // three. With no Last.fm username, the whole dashboard runs on
    // ListenBrainz (or Libre.fm). An api_key with no username still adds
    // Last.fm's global listener counts, album art and genre tags.
    'api_key'  => 'YOUR_LASTFM_API_KEY',
    'username' => 'YOUR_LASTFM_USERNAME',

    // Dashboard branding
    'app_name' => 'Last.fm Dashboard',

    // How often the browser polls for now-playing updates, in milliseconds
    'poll_interval_ms' => 10000,

    // How long server-side API responses are cached, in seconds
    'cache_ttl' => 60,

    // Favourite tracks panel: overall | 7day | 1month | 3month | 6month | 12month
    'top_period' => 'overall',
    'top_limit'  => 8,

    // Trending panel: top tracks scrobbled during the current chart week
    'trend_limit' => 8,

    // Recent tracks panel (shown when nothing is currently playing)
    'recent_limit' => 5,

    // Genre breakdown: how many top artists to sample tags from (each one
    // costs an extra Last.fm API call, cached a week — this is a real
    // ceiling on cost, not just a display limit, so raise it gradually if
    // your host can tolerate a slower first (cold-cache) load), and how
    // many genres to show before lumping the rest into "Other"
    'genre_artist_limit' => 200,
    'genre_limit'        => 8,

    // Insight widgets (Listening Clock, Energy Curve, Festival Poster, Mood
    // Weather, etc. — the clickable cards below Genre Breakdown)
    'avg_track_minutes'     => 3.5,   // used to estimate total listening time (Last.fm doesn't record real durations)
    'scrobble_sample_pages' => 200,   // safety ceiling on pages of 200 scrobbles fetched for Listening Clock/Energy Curve — pagination auto-stops once it reaches the end of your real history, so this only limits truly enormous accounts
    'festival_artist_limit' => 20,    // artists included in the festival poster lineup
    'timezone'              => '',    // IANA tz e.g. 'Europe/London' — leave blank to use the server's default
    'bpm_track_limit'       => 50,    // top tracks sampled for BPM lookup (2 Deezer calls each — Last.fm has no tempo data)
    'obscure_artist_sample' => 200,   // top artists sampled for "Before They Were Famous" / Obscurity Index (each costs an extra Last.fm call, cached a week)

    // How many pages of scrobble history (200/page) cron.php pulls per run
    // while building the local library snapshot (see "Local library sync"
    // in cron.php and lib/LibrarySync.php) — a large library backfills over
    // many runs rather than one huge one. Once a period is fully backfilled
    // locally, it's served from this file instead of a live Last.fm call.
    'library_backfill_pages_per_run' => 20,

    // How many not-yet-tagged distinct artists cron.php looks up per run
    // while building full tag coverage for Genre Breakdown's local ("scan
    // everything", no "Other" bucket) view — see lib/LibrarySync.php's
    // backfillArtistTags(). Heaviest-played artists are tagged first.
    'library_tag_backfill_per_run' => 50,

    // How many tracks cron.php looks up an original release year for per
    // run (see lib/ReleaseYears.php) — used by Year in Review ("Wrapped")
    // and the Decade Mix widget. MusicBrainz first (about one request a
    // second, so 40 takes roughly 45 seconds), then Spotify / Apple Music as
    // fallbacks. This year's most-played tracks go first. Each run stops
    // after 90 seconds of lookups regardless, to stay within cron's limit.
    'release_year_lookups_per_run' => 40,

    // How many songs Forgotten Favourites lists (lib/HistoryWidgets.php).
    'forgotten_limit' => 10,

    // Which names Wrapped's "song of each season" slide uses: 'north'
    // (Dec–Feb is winter) or 'south' (Dec–Feb is summer).
    'hemisphere' => 'north',

    // Import + live listening from other scrobble services (optional) —
    // see lib/ScrobbleSources.php and "Importing from ListenBrainz /
    // Libre.fm" in README.md. Set a username to enable that service:
    //  - cron.php imports its full history into the local library snapshot
    //    (same paced backfill as Last.fm's, sharing
    //    library_backfill_pages_per_run), de-duplicated against plays
    //    already recorded by Last.fm or another service, so scrobbling to
    //    several at once doesn't double-count anything.
    //  - The Now Playing card also checks it live, so a track playing there
    //    (but not on Last.fm) still shows up, marked "via ListenBrainz" etc.
    // Works alongside Last.fm, or on its own with Last.fm left blank. Leave
    // a username blank (the default) to disable that service.
    'listenbrainz_username' => '',
    // Optional ListenBrainz user token (https://listenbrainz.org/settings/)
    // — only needed if your listens aren't public. Server-side only.
    'listenbrainz_token'    => '',
    'librefm_username'      => '',
    // Two plays of the same artist + track from different services within
    // this many seconds of each other count as one play.
    'import_dedupe_seconds' => 180,

    // Which timeframe each period-picker panel shows on page load. Visitors
    // can still switch it themselves — this only sets the initial view.
    // Valid values: all_time | this_year | this_month | this_week | today
    // (Computed as exact calendar periods — real Jan 1, real 1st-of-month,
    // real Monday — from the local library snapshot once it's backfilled
    // that far back; until then, falls back to Last.fm's own approximate
    // rolling-window data for that period. "today" always comes from your
    // actual same-day scrobbles, one way or the other.)
    'favourites_default_period' => 'all_time',
    'trending_default_period'   => 'today',
    'genre_default_period'      => 'all_time',

    // Widget and Lifetime Stats data is cached for 15 minutes. cron.php can
    // pre-warm that cache on a schedule so visitors never trigger a slow
    // cold computation themselves — see cron.php for setup instructions.
    // Set cron_enabled to true once you've actually scheduled it (shown as
    // a small footer note); cron_secret, if set, is required as a ?token=
    // query param for HTTP-triggered runs of cron.php (not for CLI runs).
    // 
    // You can generate a random seed for the cron secret here - https://nexty.dev/tools/cron-secret-generator
    'cron_enabled' => false,
    'cron_secret'  => '',

    // Quick-listen links (Spotify / YouTube Music) on the current track and
    // on hover over any track row. Work out of the box as plain search
    // links with zero setup; adding credentials upgrades them to a
    // verified direct link to the exact track. See lib/ListenLinks.php for
    // where to get each one (both are free).
    //Spotify needs a free Client ID/Secret from
    //https://developer.spotify.com/dashboard (Client Credentials flow — no
    //user login involved, just app-level access to search). As of Spotify's
    //Current API policy, the account that owns the app also needs an active
    //Spotify Premium subscription for its Search endpoint to work in
    //Development Mode — without one, Spotify's API returns an error and this
    //silently falls back to the search link (confirmed in testing: token
    //exchange succeeds, but the search call itself is rejected with "Active
    //premium subscription required for the owner of the app").
    // *
    //YouTube needs a free API key from https://console.cloud.google.com
    //(enable "YouTube Data API v3"). Its free quota is limited (10,000
    //units/day by default, and a search costs 100 units — ~100 searches/day),
    //so this is genuinely optional — the search-link fallback is completely
    //serviceable on its own. youtube_daily_limit below caps live lookups to
    //stay clear of that quota rather than risking the key getting
    //rate-limited or suspended.
    //The same key also powers the "Video" (official music video) button,
    //which only appears with a key — it costs a second search per new track.
    // *
    'spotify_client_id'     => '',
    'spotify_client_secret' => '',
    'youtube_api_key'       => '',
    'youtube_daily_limit'   => 99,   // max live YouTube API calls per rolling 24h window; excess lookups fall back to the search link

    // MCP (Model Context Protocol) server at mcp.php — lets an AI client
    // (Claude, ChatGPT/OpenAI, or anything else speaking MCP) query this
    // account's full listening history, artists, tracks, genres, and
    // widgets as tools, including exact scrobble dates/times. Read-only,
    // but it's still your real listening data behind a single static key,
    // so keep it secret the same way you would an API key. Leave blank
    // (the default) to disable the endpoint entirely — it 404s until set.
    // Point your MCP client at this app's mcp.php URL with an
    // "Authorization: Bearer <this value>" header. See README.md.
    // "Authorization: Bearer <this value>" header. See README.md.
    // 
    // You can generate a random bearer token for the MCP here - https://nexty.dev/tools/cron-secret-generator
    'mcp_api_key' => '',

    // Footer "update available" check: compares the app's own version (the
    // VERSION file at the project root — not this config) against the
    // latest published release on this GitHub repo. Set github_repo to ''
    // to disable the check (and hide the GitHub link) entirely.
    'github_repo'      => 'MichelleFindlay/lastfm-dash',
    'update_check_ttl' => 3600,
];
