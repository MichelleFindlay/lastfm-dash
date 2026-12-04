<?php

/**
 * JSON endpoint for Wrapped's 30-second song previews: returns a fresh
 * Deezer preview URL for one track (see lib/DeezerPreview.php), asked for
 * only when a song slide is shown with sound on.
 */

header('Content-Type: application/json');

require_once __DIR__ . '/lib/SecurityHeaders.php';
SecurityHeaders::sendForApi();

require_once __DIR__ . '/lib/DeezerPreview.php';

if (!is_file(__DIR__ . '/config.php')) {
    http_response_code(500);
    echo json_encode(['ok' => false, 'error' => 'missing config.php']);
    exit;
}

$artist = trim((string) ($_GET['artist'] ?? ''));
$track = trim((string) ($_GET['track'] ?? ''));

if ($artist === '' || $track === '' || strlen($artist) > 300 || strlen($track) > 300) {
    http_response_code(400);
    echo json_encode(['ok' => false, 'error' => 'artist and track are required']);
    exit;
}

$preview = new DeezerPreview(__DIR__);

echo json_encode(['ok' => true, 'url' => $preview->forTrack($artist, $track)]);
