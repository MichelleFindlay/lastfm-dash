(function () {
    "use strict";

    var config = window.APP_CONFIG || { pollIntervalMs: 15000 };
    var lastImage = null;
    var activeLayer = "a";
    var lastCheckTime = Date.now();

    var els = {
        artImg: document.querySelector("[data-art-img]"),
        artFallback: document.querySelector("[data-art-fallback]"),
        name: document.querySelector("[data-track-name]"),
        artist: document.querySelector("[data-track-artist]"),
        album: document.querySelector("[data-track-album]"),
        badge: document.querySelector("[data-status-badge]"),
        updated: document.querySelector("[data-updated]"),
        bgA: document.querySelector("[data-bg-a]"),
        bgB: document.querySelector("[data-bg-b]"),
        listenSpotify: document.querySelector("[data-listen-spotify]"),
        listenYoutube: document.querySelector("[data-listen-youtube]"),
        listenApple: document.querySelector("[data-listen-apple]"),
        listenAmazon: document.querySelector("[data-listen-amazon]"),
        listenVideo: document.querySelector("[data-listen-video]"),
        prevWrap: document.querySelector("[data-prev-track]"),
        prevArtImg: document.querySelector("[data-prev-art-img]"),
        prevArtFallback: document.querySelector("[data-prev-art-fallback]"),
        prevName: document.querySelector("[data-prev-track-name]"),
        prevArtist: document.querySelector("[data-prev-track-artist]"),
        tooltip: document.querySelector("[data-art-tooltip]"),
        tooltipTrack: document.querySelector("[data-tooltip-track]"),
        tooltipArtist: document.querySelector("[data-tooltip-artist]"),
        tooltipAlbum: document.querySelector("[data-tooltip-album]"),
        prevTooltip: document.querySelector("[data-prev-art-tooltip]"),
        prevTooltipTrack: document.querySelector("[data-prev-tooltip-track]"),
        prevTooltipArtist: document.querySelector("[data-prev-tooltip-artist]"),
        prevTooltipAlbum: document.querySelector("[data-prev-tooltip-album]"),
        tooltipStats: document.querySelector("[data-tooltip-stats]"),
        tooltipYou: document.querySelector("[data-tooltip-you]"),
        prevTooltipStats: document.querySelector("[data-prev-tooltip-stats]"),
        prevTooltipYou: document.querySelector("[data-prev-tooltip-you]"),
        tooltipRank: document.querySelector("[data-tooltip-rank]"),
        tooltipFirst: document.querySelector("[data-tooltip-first]"),
        tooltipRecency: document.querySelector("[data-tooltip-recency]"),
        prevTooltipRank: document.querySelector("[data-prev-tooltip-rank]"),
        prevTooltipFirst: document.querySelector("[data-prev-tooltip-first]"),
        prevTooltipRecency: document.querySelector("[data-prev-tooltip-recency]"),
        lovedHeart: document.querySelector("[data-loved-heart]"),
        prevLovedHeart: document.querySelector("[data-prev-loved-heart]"),
        grammyBadge: document.querySelector("[data-grammy-badge]"),
        prevGrammyBadge: document.querySelector("[data-prev-grammy-badge]"),
        explicitBadge: document.querySelector("[data-explicit-badge]"),
        prevExplicitBadge: document.querySelector("[data-prev-explicit-badge]"),
        certBadge: document.querySelector("[data-cert-badge]"),
        prevCertBadge: document.querySelector("[data-prev-cert-badge]"),
        prevListenLinks: document.querySelector("[data-prev-listen-links]"),
    };

    function setText(el, value) {
        if (el) {
            el.textContent = value || "";
        }
    }

    // Last.fm's API sometimes lists an image URL that 404s on its own CDN
    // (seen in practice: it advertises a large size that's missing while
    // smaller sizes of the same image work fine). Rather than add a slow
    // server-side HEAD request per image to verify, fall back to the
    // existing letter-placeholder UI whenever a load actually fails.
    function fallBackToLetterOnError(imgEl, fallbackEl) {
        if (!imgEl || !fallbackEl) {
            return;
        }
        imgEl.addEventListener("error", function () {
            imgEl.style.display = "none";
            fallbackEl.style.display = "";
        });
    }

    fallBackToLetterOnError(els.artImg, els.artFallback);
    fallBackToLetterOnError(els.prevArtImg, els.prevArtFallback);

    function setArt(imgEl, fallbackEl, url) {
        if (!imgEl) {
            return;
        }
        if (url) {
            imgEl.src = url;
            imgEl.style.display = "";
            if (fallbackEl) {
                fallbackEl.style.display = "none";
            }
        } else {
            imgEl.style.display = "none";
            if (fallbackEl) {
                fallbackEl.style.display = "";
            }
        }
    }

    /**
     * Crossfade the blurred background to a new album art image.
     */
    function updateBackground(imageUrl) {
        if (!imageUrl || imageUrl === lastImage) {
            return;
        }
        lastImage = imageUrl;

        var incoming = activeLayer === "a" ? els.bgB : els.bgA;
        var outgoing = activeLayer === "a" ? els.bgA : els.bgB;

        incoming.style.backgroundImage = "url('" + imageUrl + "')";
        incoming.classList.add("visible");
        outgoing.classList.remove("visible");

        activeLayer = activeLayer === "a" ? "b" : "a";

        extractPalette(imageUrl);
    }

    // Once extractPalette() sets --accent via JS, it overrides the CSS
    // default indefinitely — there was previously no path back, so a track
    // with no art at all would keep showing whatever the last track with
    // art left behind. Reset everything to its CSS default when that
    // happens: fading out the background layer reveals the plain dark page
    // background, and removing the --accent overrides (rather than
    // hardcoding the default here too) lets them fall back to :root's
    // declared values, still through the same 5s --color-transition every
    // other accent change already uses.
    function resetTheme() {
        if (lastImage === null) {
            return; // already at the default; nothing to reset
        }
        lastImage = null;

        if (els.bgA) els.bgA.classList.remove("visible");
        if (els.bgB) els.bgB.classList.remove("visible");

        var root = document.documentElement.style;
        root.removeProperty("--accent");
        root.removeProperty("--accent-soft");
    }

    /**
     * Sample the album art on a canvas to derive an accent colour for the
     * theme. Falls back to the default accent if the image can't be read
     * (e.g. blocked by CORS), since the blurred background still updates
     * regardless.
     */
    function extractPalette(imageUrl) {
        var img = new Image();
        img.crossOrigin = "anonymous";

        img.onload = function () {
            try {
                var size = 24;
                var canvas = document.createElement("canvas");
                canvas.width = size;
                canvas.height = size;
                var ctx = canvas.getContext("2d");
                ctx.drawImage(img, 0, 0, size, size);
                var data = ctx.getImageData(0, 0, size, size).data;

                var r = 0, g = 0, b = 0, weight = 0;

                for (var i = 0; i < data.length; i += 4) {
                    var pr = data[i], pg = data[i + 1], pb = data[i + 2];
                    var max = Math.max(pr, pg, pb);
                    var min = Math.min(pr, pg, pb);
                    var sat = max === 0 ? 0 : (max - min) / max;
                    // Weight saturated, mid-brightness pixels more heavily so the
                    // accent isn't dragged towards a muddy grey average.
                    var w = 0.15 + sat;

                    r += pr * w;
                    g += pg * w;
                    b += pb * w;
                    weight += w;
                }

                r = Math.round(r / weight);
                g = Math.round(g / weight);
                b = Math.round(b / weight);

                // Keep the accent readable no matter what the album art
                // looks like: it's used both as white-text-on-accent
                // (active period buttons, art fallback tiles) and as
                // accent-text-on-the-page's-own-dark-background (status
                // badge, footer links). Both need the accent's own
                // brightness to sit in a safe middle band — and since
                // perceived brightness depends on hue (yellow reads much
                // brighter than blue at the same HSL lightness), the only
                // reliable way to do that is to target real WCAG relative
                // luminance directly, not raw HSL lightness. Hue and
                // saturation are left untouched, so the theme still
                // visibly follows the art's actual colour.
                var hsl = rgbToHsl(r, g, b);
                var safeRgb = ensureSafeLuminance(hsl[0], hsl[1], hsl[2]);

                applyAccent(safeRgb[0], safeRgb[1], safeRgb[2]);
            } catch (err) {
                // Canvas was tainted (no CORS headers) — keep the default accent.
            }
        };

        img.onerror = function () {};
        img.src = imageUrl;
    }

    function rgbToHsl(r, g, b) {
        r /= 255; g /= 255; b /= 255;
        var max = Math.max(r, g, b), min = Math.min(r, g, b);
        var h = 0, s = 0, l = (max + min) / 2;

        if (max !== min) {
            var d = max - min;
            s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
            switch (max) {
                case r: h = (g - b) / d + (g < b ? 6 : 0); break;
                case g: h = (b - r) / d + 2; break;
                default: h = (r - g) / d + 4;
            }
            h /= 6;
        }

        return [h * 360, s * 100, l * 100];
    }

    function hslToRgb(h, s, l) {
        h /= 360; s /= 100; l /= 100;
        var r, g, b;

        if (s === 0) {
            r = g = b = l;
        } else {
            var hue2rgb = function (p, q, t) {
                if (t < 0) t += 1;
                if (t > 1) t -= 1;
                if (t < 1 / 6) return p + (q - p) * 6 * t;
                if (t < 1 / 2) return q;
                if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
                return p;
            };
            var q = l < 0.5 ? l * (1 + s) : l + s - l * s;
            var p = 2 * l - q;
            r = hue2rgb(p, q, h + 1 / 3);
            g = hue2rgb(p, q, h);
            b = hue2rgb(p, q, h - 1 / 3);
        }

        return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
    }

    function relativeLuminance(r, g, b) {
        function linearize(c) {
            c /= 255;
            return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
        }
        return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
    }

    // Binary-searches lightness (at a fixed hue/saturation) until the
    // resulting colour's WCAG relative luminance lands in a band that
    // reads clearly both as white-text-on-accent and as accent-text on the
    // page's near-black background — see the call site for why luminance
    // rather than raw HSL lightness is the right thing to target.
    function ensureSafeLuminance(h, s, l) {
        var MIN_LUM = 0.12;
        var MAX_LUM = 0.16;

        var rgb = hslToRgb(h, s, l);
        var lum = relativeLuminance(rgb[0], rgb[1], rgb[2]);
        if (lum >= MIN_LUM && lum <= MAX_LUM) {
            return rgb;
        }

        var lo = 0, hi = 100, result = rgb;
        for (var i = 0; i < 18; i++) {
            var mid = (lo + hi) / 2;
            var testRgb = hslToRgb(h, s, mid);
            var testLum = relativeLuminance(testRgb[0], testRgb[1], testRgb[2]);
            result = testRgb;

            if (testLum < MIN_LUM) {
                lo = mid;
            } else if (testLum > MAX_LUM) {
                hi = mid;
            } else {
                break;
            }
        }

        return result;
    }

    function applyAccent(r, g, b) {
        var root = document.documentElement.style;
        root.setProperty("--accent", "rgb(" + r + ", " + g + ", " + b + ")");
        root.setProperty("--accent-soft", "rgba(" + r + ", " + g + ", " + b + ", 0.35)");
    }

    function setListenLink(linkEl, linkData, serviceName) {
        if (!linkEl) {
            return;
        }
        if (!linkData || !linkData.url) {
            linkEl.style.display = "none";
            return;
        }
        linkEl.href = linkData.url;
        linkEl.title = (linkData.verified ? "Listen on " : "Search on ") + serviceName;
        var label = linkEl.querySelector(".listen-label");
        if (label) {
            label.textContent = linkData.verified ? "Listen" : "Search";
        }
        linkEl.style.display = "";
    }

    // The music-video link is never a search fallback (see
    // ListenLinks::musicVideoLink()), so it's simply shown or hidden.
    function setVideoLink(linkEl, linkData) {
        if (!linkEl) {
            return;
        }
        if (!linkData || !linkData.url) {
            linkEl.style.display = "none";
            return;
        }
        linkEl.href = linkData.url;
        linkEl.style.display = "";
    }

    // Shows/hides one line of a hover tooltip (the album line is omitted
    // entirely rather than shown blank when Last.fm has no album match for
    // a track, same as the server-rendered markup).
    function setTooltipLine(el, value) {
        if (!el) {
            return;
        }
        el.textContent = value || "";
        el.style.display = value ? "" : "none";
    }

    function formatDuration(seconds) {
        seconds = Math.round(seconds);
        return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
    }

    // Updates a tooltip's global listen-count line and (optional) "your
    // plays / duration" line from a getTrackStats()-shaped object.
    function setTooltipStats(statsEl, youEl, stats) {
        if (statsEl) {
            var hasStats = stats && (stats.listeners || stats.playcount);
            statsEl.textContent = hasStats
                ? stats.listeners.toLocaleString() + " listeners · " + stats.playcount.toLocaleString() + " scrobbles"
                : "";
            statsEl.style.display = hasStats ? "" : "none";
        }
        if (youEl) {
            var parts = [];
            if (stats && stats.userplaycount) parts.push(stats.userplaycount.toLocaleString() + " of your plays");
            if (stats && stats.duration) parts.push(formatDuration(stats.duration));
            youEl.textContent = parts.join(" · ");
            youEl.style.display = parts.length ? "" : "none";
        }
    }

    function formatTooltipDate(ts) {
        return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" }).format(new Date(ts * 1000));
    }

    // Updates a tooltip's all-time rank / first-scrobbled / recency lines
    // from a LibrarySync::trackInsights()-shaped object — each piece is
    // independently hidden when local history doesn't cover it yet.
    function setTooltipInsights(rankEl, firstEl, recencyEl, insights) {
        if (rankEl) {
            var rankParts = [];
            if (insights && insights.track_rank) rankParts.push("#" + insights.track_rank.rank.toLocaleString() + " track all-time");
            if (insights && insights.artist_rank) rankParts.push("#" + insights.artist_rank.rank.toLocaleString() + " artist all-time");
            rankEl.textContent = rankParts.join(" · ");
            rankEl.style.display = rankParts.length ? "" : "none";
        }
        if (firstEl) {
            var firstText = insights && insights.first_scrobbled ? "First scrobbled " + formatTooltipDate(insights.first_scrobbled) : "";
            firstEl.textContent = firstText;
            firstEl.style.display = firstText ? "" : "none";
        }
        if (recencyEl) {
            var recencyText = insights && insights.recency ? (insights.recency.charAt(0).toUpperCase() + insights.recency.slice(1)) : "";
            recencyEl.textContent = recencyText;
            recencyEl.style.display = recencyText ? "" : "none";
        }
    }

    function setLovedHeart(el, loved) {
        if (el) {
            el.style.display = loved ? "" : "none";
        }
    }

    function setGrammyBadge(el, award) {
        if (!el) {
            return;
        }
        el.style.display = award ? "" : "none";
        if (award) {
            var title = "Grammy Award: " + award.category + " (" + award.year + ")";
            el.title = title;
            var svgTitle = el.querySelector(".grammy-icon title");
            if (svgTitle) svgTitle.textContent = title;
        }
    }

    // Mirrors renderCertBadge() in index.php — tier colour class, the
    // multiplier for multi-Platinum/Diamond, one tooltip line per region.
    function setCertBadge(badge, certs) {
        if (!badge) {
            return;
        }
        badge.style.display = certs ? "" : "none";
        if (!certs) {
            return;
        }
        badge.className = "cert-badge cert-" + certs.tier;
        badge.title = certs.lines.join("\n");
        badge.setAttribute("aria-label", certs.lines.join("; "));
        var mult = badge.querySelector(".cert-multiplier");
        if (mult) mult.textContent = certs.multiplier > 1 ? certs.multiplier + "\u00d7" : "";
    }

    function setExplicitBadge(el, explicit) {
        if (el) {
            el.style.display = explicit ? "" : "none";
        }
    }

    function renderTrack(track) {
        if (!track || !track.name) {
            return;
        }

        // The page's "Couldn't reach…" banner comes from a failed first
        // fetch at render time; a poll that brings back a track proves the
        // source is fine, so drop it rather than leave a stale error up.
        var apiError = document.querySelector("[data-api-error]");
        if (apiError) apiError.remove();

        setText(els.name, track.name);
        setText(els.artist, track.artist);
        setText(els.album, track.album);
        setLovedHeart(els.lovedHeart, track.loved);
        setGrammyBadge(els.grammyBadge, track.grammy);
        setCertBadge(els.certBadge, track.certs);
        setExplicitBadge(els.explicitBadge, track.explicit);

        setTooltipLine(els.tooltipTrack, track.name);
        setTooltipLine(els.tooltipArtist, track.artist);
        setTooltipLine(els.tooltipAlbum, track.album);
        setTooltipStats(els.tooltipStats, els.tooltipYou, track.track_stats);
        setTooltipInsights(els.tooltipRank, els.tooltipFirst, els.tooltipRecency, track.insights);
        if (els.tooltip) els.tooltip.style.display = "";

        var initial = (track.name || "?").charAt(0).toUpperCase();
        if (els.artFallback) els.artFallback.textContent = initial;

        setArt(els.artImg, els.artFallback, track.image);

        if (els.badge) {
            if (track.now_playing) {
                els.badge.classList.add("live");
                els.badge.innerHTML = '<span class="eq"><span></span><span></span><span></span></span> Now scrobbling';
            } else {
                els.badge.classList.remove("live");
                els.badge.textContent = "Last played";
            }
            // Live listening from ListenBrainz / Libre.fm: say where it came from.
            if (track.source && track.source !== "Last.fm") {
                var via = document.createElement("span");
                via.className = "status-source";
                via.textContent = " · via " + track.source;
                els.badge.appendChild(via);
            }
        }

        if (track.image) {
            updateBackground(track.image);
        } else {
            resetTheme();
        }

        if (track.listen) {
            setListenLink(els.listenSpotify, track.listen.spotify, "Spotify");
            setListenLink(els.listenYoutube, track.listen.youtube, "YouTube Music");
            setListenLink(els.listenApple, track.listen.apple, "Apple Music");
            setListenLink(els.listenAmazon, track.listen.amazon, "Amazon Music");
            setVideoLink(els.listenVideo, track.listen.video);
        }
    }

    function renderPreviousTrack(prev) {
        if (!els.prevWrap) {
            return;
        }
        if (!prev || !prev.name) {
            els.prevWrap.style.display = "none";
            return;
        }

        els.prevWrap.style.display = "";
        setText(els.prevName, prev.name);
        setText(els.prevArtist, prev.artist);
        setLovedHeart(els.prevLovedHeart, prev.loved);
        setGrammyBadge(els.prevGrammyBadge, prev.grammy);
        setCertBadge(els.prevCertBadge, prev.certs);
        setExplicitBadge(els.prevExplicitBadge, prev.explicit);
        if (els.prevListenLinks) renderHoverListenLinks(els.prevListenLinks, prev.listen || {});

        setTooltipLine(els.prevTooltipTrack, prev.name);
        setTooltipLine(els.prevTooltipArtist, prev.artist);
        setTooltipLine(els.prevTooltipAlbum, prev.album);
        setTooltipStats(els.prevTooltipStats, els.prevTooltipYou, prev.track_stats);
        setTooltipInsights(els.prevTooltipRank, els.prevTooltipFirst, els.prevTooltipRecency, prev.insights);
        if (els.prevTooltip) els.prevTooltip.style.display = "";

        var initial = (prev.name || "?").charAt(0).toUpperCase();
        if (els.prevArtFallback) els.prevArtFallback.textContent = initial;

        setArt(els.prevArtImg, els.prevArtFallback, prev.image);
    }

    function renderStats(stats) {
        if (!stats) {
            return;
        }
        Object.keys(stats).forEach(function (key) {
            var node = document.querySelector('[data-stat="' + key + '"]');
            if (node) {
                node.textContent = stats[key];
            }
        });
    }

    function poll() {
        fetch("api.php", { cache: "no-store" })
            .then(function (res) { return res.json(); })
            .then(function (data) {
                if (data && data.ok) {
                    renderTrack(data);
                    renderPreviousTrack(data.previous);
                    renderStats(data.stats);
                    lastCheckTime = Date.now();
                    updateElapsedLabel();
                }
            })
            .catch(function () {
                /* silently retry on next interval */
            });
    }

    function updateElapsedLabel() {
        if (!els.updated) {
            return;
        }
        var secs = Math.max(0, Math.round((Date.now() - lastCheckTime) / 1000));
        els.updated.textContent = secs < 1 ? "Updated just now" : "Updated " + secs + "s ago";
    }

    // Kick off background theming from the server-rendered initial track,
    // then keep polling for now-playing changes.
    if (window.INITIAL_TRACK && window.INITIAL_TRACK.image) {
        updateBackground(window.INITIAL_TRACK.image);
    }

    updateElapsedLabel();
    setInterval(updateElapsedLabel, 1000);
    setInterval(poll, config.pollIntervalMs);

    // --- Insight widget popups ---

    var modalOverlay = document.querySelector("[data-modal-overlay]");
    var modalBody = document.querySelector("[data-modal-body]");
    var modalClose = document.querySelector("[data-modal-close]");
    var widgetCache = {};

    function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    // The small heart icon marking a track as "loved" on Last.fm, built via
    // the same path data as the server-rendered version in index.php.
    function buildLovedHeart() {
        var span = document.createElement("span");
        span.className = "loved-heart-badge";
        span.innerHTML = '<svg class="loved-heart" viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">'
            + '<title>Loved</title>'
            + '<path fill="currentColor" d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>';
        return span;
    }

    // The small trophy icon marking a track as a Grammy Award winner, built
    // via the same path data as the server-rendered version in index.php.
    function buildGrammyBadge(award) {
        var span = document.createElement("span");
        span.className = "grammy-badge";
        span.title = "Grammy Award: " + award.category + " (" + award.year + ")";
        span.innerHTML = '<svg class="grammy-icon" viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">'
            + '<title>' + span.title + '</title>'
            + '<path fill="currentColor" d="M7 2a1 1 0 0 0-1 1v2H4a1 1 0 0 0-1 1v2c0 2.21 1.79 4 4 4 .34 1.6 1.63 2.86 3.25 3.17V18H9a1 1 0 0 0-1 1v2a1 1 0 0 0 1 1h6a1 1 0 0 0 1-1v-2a1 1 0 0 0-1-1h-1.25v-2.83c1.62-.31 2.91-1.57 3.25-3.17 2.21 0 4-1.79 4-4V6a1 1 0 0 0-1-1h-2V3a1 1 0 0 0-1-1H7zM5 7h1v1.83A2.5 2.5 0 0 1 5 7zm13 0v1.83A2.5 2.5 0 0 0 19 7h-1z"/></svg>';
        return span;
    }

    function buildCertBadge(certs) {
        var span = document.createElement("span");
        span.innerHTML = '<svg class="cert-icon" viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">'
            + '<path fill="currentColor" fill-rule="evenodd" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 6.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7zm0 2.5a1 1 0 1 0 0 2 1 1 0 0 0 0-2z"/></svg>'
            + '<span class="cert-multiplier"></span>';
        setCertBadge(span, certs);
        return span;
    }

    function buildExplicitBadge() {
        var span = el("span", "explicit-badge", "E");
        span.title = "Explicit";
        span.setAttribute("aria-label", "Explicit");
        return span;
    }

    function openModal() {
        if (!modalOverlay) return;
        modalOverlay.hidden = false;
    }

    function closeModal() {
        if (!modalOverlay) return;
        modalOverlay.hidden = true;
    }

    function loadWidget(id) {
        if (!modalBody) return;
        openModal();
        modalBody.innerHTML = "";
        modalBody.appendChild(el("div", "widget-loading", "Loading…"));

        if (widgetCache[id]) {
            renderWidget(id, widgetCache[id]);
            return;
        }

        fetch("widgets.php?id=" + encodeURIComponent(id), { cache: "no-store" })
            .then(function (res) { return res.json(); })
            .then(function (payload) {
                if (!payload || !payload.ok) {
                    modalBody.innerHTML = "";
                    modalBody.appendChild(el("div", "widget-empty", "Couldn't load this widget."));
                    return;
                }
                widgetCache[id] = payload.data;
                renderWidget(id, payload.data);
            })
            .catch(function () {
                modalBody.innerHTML = "";
                modalBody.appendChild(el("div", "widget-empty", "Couldn't load this widget."));
            });
    }

    var WIDGET_TITLES = {
        listening_clock: "Listening Clock",
        energy_curve: "Energy Curve",
        distance: "Distance Listened",
        festival: "If Your Year Were a Festival",
        mood: "Mood Weather",
        bpm: "BPM Average",
        before_famous: "Before They Were Famous",
        obscurity: "Obscurity Index",
        decade_mix: "Decade Mix",
        on_this_day: "On This Day",
        forgotten: "Forgotten Favourites",
        genre_drift: "Genre Drift",
    };

    var WIDGET_RENDERERS = {
        listening_clock: renderListeningClock,
        energy_curve: renderEnergyCurve,
        distance: renderDistance,
        festival: renderFestival,
        mood: renderMood,
        bpm: renderBpm,
        before_famous: renderBeforeFamous,
        obscurity: renderObscurity,
        decade_mix: renderDecadeMix,
        on_this_day: renderOnThisDay,
        forgotten: renderForgotten,
        genre_drift: renderGenreDrift,
    };

    function renderWidget(id, data) {
        modalBody.innerHTML = "";
        modalBody.appendChild(el("h3", "widget-title", WIDGET_TITLES[id] || ""));

        if (!data || data.available === false) {
            modalBody.appendChild(el("div", "widget-empty", (data && data.reason) || "Not enough listening history yet — check back after a few more scrobbles."));
            return;
        }

        var renderer = WIDGET_RENDERERS[id];
        if (renderer) {
            renderer(data);
        }
    }

    function renderListeningClock(data) {
        var max = Math.max.apply(null, data.hours);
        // Labels sit at rMax + 18 from center, so the viewBox needs enough
        // margin beyond that for the "0:00"-style text to not get clipped
        // at the edge — it was previously sized with almost none.
        var cx = 130, cy = 130, rMax = 90, rMin = 22;
        var svgNS = "http://www.w3.org/2000/svg";
        var svg = document.createElementNS(svgNS, "svg");
        svg.setAttribute("viewBox", "0 0 260 260");
        svg.setAttribute("class", "clock-svg");

        for (var h = 0; h < 24; h++) {
            var angle = (h / 24) * Math.PI * 2 - Math.PI / 2;
            var frac = max > 0 ? data.hours[h] / max : 0;
            var r = rMin + frac * (rMax - rMin);
            var line = document.createElementNS(svgNS, "line");
            line.setAttribute("x1", cx + Math.cos(angle) * rMin);
            line.setAttribute("y1", cy + Math.sin(angle) * rMin);
            line.setAttribute("x2", cx + Math.cos(angle) * r);
            line.setAttribute("y2", cy + Math.sin(angle) * r);
            line.setAttribute("stroke", "var(--accent)");
            line.setAttribute("stroke-width", "6");
            line.setAttribute("stroke-linecap", "round");
            svg.appendChild(line);
        }

        [0, 6, 12, 18].forEach(function (h) {
            var angle = (h / 24) * Math.PI * 2 - Math.PI / 2;
            var text = document.createElementNS(svgNS, "text");
            text.setAttribute("x", cx + Math.cos(angle) * (rMax + 18));
            text.setAttribute("y", cy + Math.sin(angle) * (rMax + 18));
            text.setAttribute("text-anchor", "middle");
            text.setAttribute("dominant-baseline", "middle");
            text.textContent = h + ":00";
            svg.appendChild(text);
        });

        modalBody.appendChild(el("div", "widget-headline", data.label));
        modalBody.appendChild(svg);
        modalBody.appendChild(el("div", "widget-subtext", data.sample_note || ""));
    }

    function renderEnergyCurve(data) {
        var max = Math.max.apply(null, data.days);
        var bars = el("div", "energy-bars");

        data.days.forEach(function (count, i) {
            var col = el("div", "energy-bar-col" + (data.labels[i] === data.peak_day ? " peak" : ""));
            var bar = el("div", "energy-bar");
            var pct = max > 0 ? Math.max(4, Math.round((count / max) * 100)) : 4;
            bar.style.height = pct + "%";
            col.appendChild(bar);
            col.appendChild(el("div", "energy-bar-label", data.labels[i]));
            bars.appendChild(col);
        });

        modalBody.appendChild(el("div", "widget-headline", "Peak day: " + data.peak_day));
        modalBody.appendChild(bars);
        modalBody.appendChild(el("div", "widget-subtext", "Based on scrobble volume through the week — scrobbles don't carry real audio tempo/energy data, so this measures how much you listen, not how “energetic” the tracks are."));
    }

    function renderDistance(data) {
        modalBody.appendChild(el("div", "widget-headline", data.total_hours.toLocaleString() + " hours listened"));
        modalBody.appendChild(el("div", "widget-subtext", "That's about " + data.total_days.toLocaleString() + " full days"));

        var list = el("ul", "distance-list");
        data.comparisons.forEach(function (c) {
            var li = document.createElement("li");
            li.className = "distance-row";

            var top = el("div", "distance-row-top");
            var left = document.createElement("span");
            left.appendChild(el("span", "distance-count", "~" + c.count.toLocaleString()));
            left.appendChild(document.createTextNode(" " + c.label));
            top.appendChild(left);
            top.appendChild(el("span", null, c.pct + "%"));
            li.appendChild(top);

            var bar = el("div", "distance-bar");
            var fill = el("div", "distance-bar-fill");
            fill.style.width = c.pct + "%";
            bar.appendChild(fill);
            li.appendChild(bar);

            list.appendChild(li);
        });
        modalBody.appendChild(list);
        modalBody.appendChild(el("div", "widget-subtext", "Estimated assuming ~3.5 minutes per track — scrobbles don't record real track durations."));
    }

    function renderFestival(data) {
        var poster = el("div", "festival-poster");
        poster.appendChild(el("div", "festival-poster-title", data.year + " Listening Festival"));
        poster.appendChild(el("div", "festival-poster-sub", "Presented by your scrobbles"));

        var tiers = { headliner: [], main: [], tent: [] };
        data.lineup.forEach(function (a) {
            tiers[a.tier].push(a.name);
        });

        if (tiers.headliner.length) {
            poster.appendChild(el("div", "festival-tier festival-tier-headliner", tiers.headliner.join("  •  ")));
        }
        if (tiers.main.length) {
            poster.appendChild(el("div", "festival-tier festival-tier-main", tiers.main.join("   ")));
        }
        if (tiers.tent.length) {
            poster.appendChild(el("div", "festival-tier festival-tier-tent", tiers.tent.join("   ")));
        }

        modalBody.appendChild(poster);
    }

    function renderMood(data) {
        modalBody.appendChild(el("div", "widget-headline", data.month + "'s Forecast"));

        data.forecast.forEach(function (m) {
            var row = el("div", "mood-row");
            row.appendChild(el("span", "mood-name", m.mood));
            var track = el("div", "mood-bar-track");
            var fill = el("div", "mood-bar-fill");
            fill.style.width = m.pct + "%";
            track.appendChild(fill);
            row.appendChild(track);
            row.appendChild(el("span", "mood-pct", m.pct + "%"));
            modalBody.appendChild(row);
        });

        var top = data.forecast[0];
        var second = data.forecast[1];
        var summary = top ? top.label : "";
        if (second) {
            summary += ", " + second.label;
        }
        modalBody.appendChild(el("div", "widget-subtext", summary + " — derived from your top artists' community tags."));
    }

    // One heartbeat "blip" (P bump, QRS spike, T bump), baseline at y=45,
    // drawn left-to-right within a 40-wide unit cell so units can repeat
    // edge to edge with no visible seam. ECG_UNIT_WIDTH must stay in sync
    // with the -40px shift in style.css's ecg-scroll keyframes.
    var ECG_UNIT_WIDTH = 40;
    var ECG_UNIT_HEIGHT = 90;
    var ECG_UNIT_POINTS = [
        [0, 45], [10, 45], [13, 40], [16, 45], [18, 45],
        [19, 50], [21, 8], [23, 60], [25, 45], [28, 45],
        [32, 34], [36, 45], [40, 45]
    ];

    function buildEcgPoints(units) {
        var pts = [];
        for (var u = 0; u < units; u++) {
            var offset = u * ECG_UNIT_WIDTH;
            ECG_UNIT_POINTS.forEach(function (p, idx) {
                if (u > 0 && idx === 0) return; // shared join point with the previous unit
                pts.push((p[0] + offset) + "," + p[1]);
            });
        }
        return pts.join(" ");
    }

    /**
     * A looping ECG-style trace, one beat-shape scrolling through per
     * 60/bpm seconds — the same real average-BPM figure as the headline
     * above, just shown as a classic heart-monitor sweep. Drawn many units
     * wide (well beyond any realistic modal width) so the CSS animation's
     * fixed one-unit translateX loops seamlessly regardless of how many
     * units actually fit in view.
     */
    function buildEcgMonitor(bpm) {
        var svgNS = "http://www.w3.org/2000/svg";
        var units = 12;
        var width = units * ECG_UNIT_WIDTH;

        var monitor = el("div", "ecg-monitor");
        var track = el("div", "ecg-track");
        track.style.width = width + "px";
        track.style.animationDuration = Math.max(200, Math.round(60000 / bpm)) + "ms";

        var svg = document.createElementNS(svgNS, "svg");
        svg.setAttribute("width", width);
        svg.setAttribute("height", ECG_UNIT_HEIGHT);
        svg.setAttribute("viewBox", "0 0 " + width + " " + ECG_UNIT_HEIGHT);

        var polyline = document.createElementNS(svgNS, "polyline");
        polyline.setAttribute("points", buildEcgPoints(units));
        polyline.setAttribute("class", "ecg-trace");
        svg.appendChild(polyline);

        track.appendChild(svg);
        monitor.appendChild(track);
        return monitor;
    }

    function renderBpm(data) {
        modalBody.appendChild(el("div", "widget-headline", data.avg_bpm + " BPM"));
        modalBody.appendChild(buildEcgMonitor(data.avg_bpm));
        modalBody.appendChild(el("div", "widget-subtext", data.pulse_label));
        modalBody.appendChild(el("div", "widget-subtext",
            "Averaged from " + data.sample_size + " of your top tracks via Deezer's BPM data — scrobble services don't record tempo themselves."));
    }

    function renderBeforeFamous(data) {
        var list = el("ul", "distance-list");
        data.artists.forEach(function (a) {
            var li = document.createElement("li");
            li.appendChild(el("span", null, a.name));
            li.appendChild(el("span", "distance-count", a.listeners.toLocaleString() + " listeners"));
            list.appendChild(li);
        });
        modalBody.appendChild(list);
        modalBody.appendChild(el("div", "widget-subtext",
            "Ranked by lowest current global " + (data.listener_source || "Last.fm") + " listener count — a real signal of how under-the-radar they are, though it can't tell us exactly when you first found them."));
    }

    function renderObscurity(data) {
        modalBody.appendChild(el("div", "widget-headline", data.median_listeners.toLocaleString() + " median listeners"));
        modalBody.appendChild(el("div", "widget-subtext",
            "Average " + data.avg_listeners.toLocaleString() + " " + (data.listener_source || "Last.fm") + " listeners across " + data.sample_size + " top artists"));
        modalBody.appendChild(el("div", "widget-subtext", data.label));
    }

    function renderDecadeMix(data) {
        modalBody.appendChild(el("div", "widget-headline", "Mostly the " + data.top_decade));
        modalBody.appendChild(el("div", "widget-subtext",
            "Your last " + data.days + " days of listening, by when each song was first released. Average release year: " + data.avg_year + "."));
        modalBody.appendChild(buildDecadeBars(data.decades));
        var stats = el("ul", "distance-list");
        [
            [data.ref_year_pct + "%", "released this year (" + data.ref_year + ")"],
            [data.avg_age + " years", "the average age of a song you played"],
        ].forEach(function (row) {
            var li = document.createElement("li");
            li.appendChild(el("span", null, row[1]));
            li.appendChild(el("span", "distance-count", row[0]));
            stats.appendChild(li);
        });
        modalBody.appendChild(stats);
        modalBody.appendChild(el("div", "widget-subtext",
            "Based on the " + data.coverage + "% of plays with a known release year. More are looked up on every cron run."));
    }

    function historyThumb(url) {
        var box = el("span", "history-thumb");
        if (url) {
            var img = document.createElement("img");
            img.src = url;
            img.alt = "";
            img.loading = "lazy";
            img.addEventListener("error", function () { img.remove(); });
            box.appendChild(img);
        }
        return box;
    }

    function renderOnThisDay(data) {
        modalBody.appendChild(el("div", "widget-headline", data.date_label));
        modalBody.appendChild(el("div", "widget-subtext", "What you were playing on this date in earlier years."));
        var list = el("ul", "history-list");
        data.years.forEach(function (y) {
            var li = el("li", "history-row");
            var when = el("div", "history-when");
            when.appendChild(el("div", "history-year", String(y.year)));
            when.appendChild(el("div", "history-ago", y.years_ago === 1 ? "1 year ago" : y.years_ago + " years ago"));
            li.appendChild(when);
            li.appendChild(historyThumb(y.track.art));
            var text = el("div", "history-text");
            text.appendChild(el("div", "history-name", y.track.name));
            text.appendChild(el("div", "history-meta", y.track.artist + " · " + y.track.plays + (y.track.plays === 1 ? " play" : " plays")));
            text.appendChild(el("div", "history-meta",
                y.weekday + ": " + y.plays + (y.plays === 1 ? " scrobble" : " scrobbles") + ", mostly " + y.artist.name));
            li.appendChild(text);
            list.appendChild(li);
        });
        modalBody.appendChild(list);
        if (!data.complete) {
            modalBody.appendChild(el("div", "widget-subtext", "Your full history is still being imported, so earlier years may be missing."));
        }
    }

    function renderForgotten(data) {
        modalBody.appendChild(el("div", "widget-subtext",
            "Songs you've played " + data.min_plays + "+ times but not in the last six months. Hover or tap one for listening links."));
        var list = el("ul", "history-list");
        data.tracks.forEach(function (t) {
            var li = el("li", "history-row");
            li.setAttribute("data-listen-row", "");
            li.setAttribute("data-artist", t.artist);
            li.setAttribute("data-track", t.name);
            li.appendChild(historyThumb(t.art));
            var text = el("div", "history-text");
            text.appendChild(el("div", "history-name", t.name));
            text.appendChild(el("div", "history-meta", t.artist + " · " + t.plays + " plays"));
            text.appendChild(el("div", "history-meta",
                "Last played " + t.last_played + " (" + t.ago + "). Peaked in " + t.peak_month + " with " + t.peak_plays + (t.peak_plays === 1 ? " play" : " plays") + "."));
            li.appendChild(text);
            var links = el("span", "history-listen");
            links.setAttribute("data-listen-links-hover", "");
            li.appendChild(links);
            list.appendChild(li);
        });
        modalBody.appendChild(list);
        if (!data.complete) {
            modalBody.appendChild(el("div", "widget-subtext", "Your full history is still being imported, so this only covers what's been imported so far."));
        }
    }

    function renderGenreDrift(data) {
        if (data.phase) {
            modalBody.appendChild(el("div", "widget-headline", "Your " + data.phase.genre + " phase: " + data.phase.month));
            modalBody.appendChild(el("div", "widget-subtext",
                data.phase.genre + " was " + data.phase.pct + "% of that month's listening, against a usual " + data.phase.usual_pct + "%."));
        } else {
            modalBody.appendChild(el("div", "widget-subtext", "Your top genres month by month over the last 12 months."));
        }

        var colors = {};
        data.genres.forEach(function (g, i) { colors[g] = periodColor(g, i); });
        colors.Other = periodColor("Other", 0);

        var chart = el("div", "drift-chart");
        data.months.forEach(function (m) {
            var col = el("div", "drift-col" + (m.coverage < 50 ? " drift-sparse" : ""));
            col.title = m.label + (m.top ? ": mostly " + m.top : "") + " · " + m.plays + " plays"
                + (m.plays ? " · " + m.coverage + "% of plays tagged" : "");
            var stack = el("div", "drift-stack");
            m.segments.forEach(function (seg) {
                if (seg.pct <= 0) return;
                var part = el("div", "drift-seg");
                part.style.height = seg.pct + "%";
                part.style.background = colors[seg.name];
                part.title = m.label + ": " + seg.name + " " + Math.round(seg.pct) + "%";
                stack.appendChild(part);
            });
            col.appendChild(stack);
            col.appendChild(el("div", "drift-label", m.short.charAt(0)));
            chart.appendChild(col);
        });
        modalBody.appendChild(chart);

        var legend = el("ul", "drift-legend");
        data.genres.concat(["Other"]).forEach(function (g) {
            var li = el("li", "drift-legend-item");
            var sw = el("span", "genre-swatch");
            sw.style.background = colors[g];
            li.appendChild(sw);
            li.appendChild(el("span", null, g));
            legend.appendChild(li);
        });
        modalBody.appendChild(legend);

        var sparse = data.months.filter(function (m) { return m.plays > 0 && m.coverage < 50; }).length;
        modalBody.appendChild(el("div", "widget-subtext",
            "Each bar is one month, from your artists' genre tags, with each play shared across an artist's genres."
            + (sparse ? " Faded months have fewer than half their plays tagged so far; cron.php tags more on every run." : "")));
    }

    // Decade bars for Wrapped's eras slide and the Decade Mix widget.
    function buildDecadeBars(decades) {
        var max = Math.max.apply(null, decades.map(function (d) { return d.pct; }));
        var list = el("ul", "decade-list");
        decades.forEach(function (d) {
            var li = el("li", "decade-row");
            li.appendChild(el("span", "decade-label", d.label));
            var bar = el("span", "decade-bar");
            var fill = el("span", "decade-bar-fill");
            fill.style.width = Math.max(2, Math.round(d.pct / max * 100)) + "%";
            bar.appendChild(fill);
            li.appendChild(bar);
            li.appendChild(el("span", "decade-pct", Math.round(d.pct) + "%"));
            list.appendChild(li);
        });
        return list;
    }

    // --- Period pickers (Favourite Tracks, Trending, Genre Breakdown) ---

    function periodColor(name, i) {
        return name === "Other" ? "rgba(255,255,255,0.15)" : "hsl(" + ((i * 137.508) % 360) + ", 65%, 55%)";
    }

    function renderGenreContent(container, genres) {
        container.innerHTML = "";

        if (!genres || !genres.length) {
            container.appendChild(el("p", "empty-state", "Not enough tagged artists yet."));
            return;
        }

        var bar = el("div", "genre-bar");
        genres.forEach(function (g, i) {
            var seg = el("div", "genre-segment");
            seg.style.width = g.pct + "%";
            seg.style.background = periodColor(g.name, i);
            seg.title = g.name + " — " + g.pct + "%";
            bar.appendChild(seg);
        });
        container.appendChild(bar);

        var legend = el("ul", "genre-legend");
        genres.forEach(function (g, i) {
            var li = el("li", "genre-legend-item");
            li.setAttribute("data-pct", g.pct);
            var swatch = el("span", "genre-swatch");
            swatch.style.background = periodColor(g.name, i);
            li.appendChild(swatch);
            li.appendChild(el("span", "genre-name", g.name));
            li.appendChild(el("span", "genre-pct", g.pct + "%"));
            legend.appendChild(li);
        });
        container.appendChild(legend);

        applyGenreThreshold();
    }

    // Hides legend rows below the selected percentage threshold so a genre
    // breakdown with many small slices doesn't make the page too long — the
    // bar above stays untouched (it's already compact and accurate), only
    // the list is filtered. Re-applied after every genre re-render (period
    // switch), so the selected threshold persists across periods.
    var genreThresholdSelect = document.querySelector("[data-genre-threshold]");

    function applyGenreThreshold() {
        if (!genreThresholdSelect) {
            return;
        }
        var min = parseFloat(genreThresholdSelect.value) || 0;
        document.querySelectorAll(".genre-legend-item").forEach(function (li) {
            var pct = parseFloat(li.getAttribute("data-pct")) || 0;
            li.classList.toggle("genre-hidden", pct < min);
        });
    }

    if (genreThresholdSelect) {
        genreThresholdSelect.addEventListener("change", applyGenreThreshold);
        applyGenreThreshold();
    }

    function renderTrackListContent(container, tracks) {
        container.innerHTML = "";

        if (!tracks || !tracks.length) {
            container.appendChild(el("p", "empty-state", "No tracks for this period yet."));
            return;
        }

        var ol = document.createElement("ol");
        ol.className = "track-list";

        tracks.forEach(function (t) {
            var li = el("li", "track-row");
            li.setAttribute("data-artist", t.artist || "");
            li.setAttribute("data-track", t.name || "");
            li.appendChild(el("span", "rank", String(t.rank)));

            var thumb = el("span", "thumb");
            var initial = (t.name || "?").charAt(0).toUpperCase();
            if (t.art) {
                var img = document.createElement("img");
                img.src = t.art;
                img.alt = "";
                img.loading = "lazy";
                // Last.fm's API occasionally lists an image URL that 404s on
                // its own CDN — fall back to the letter placeholder on load
                // failure rather than showing a broken image.
                img.addEventListener("error", function () {
                    img.style.display = "none";
                    thumb.textContent = initial;
                });
                thumb.appendChild(img);
            } else {
                thumb.textContent = initial;
            }

            var artHover = el("span", "art-hover");
            artHover.appendChild(thumb);

            var tooltip = el("div", "art-tooltip");
            tooltip.appendChild(el("div", "art-tooltip-track", t.name));
            tooltip.appendChild(el("div", "art-tooltip-artist", t.artist));
            if (t.album) {
                tooltip.appendChild(el("div", "art-tooltip-album", t.album));
            }
            if (t.listeners || t.global_playcount) {
                tooltip.appendChild(el("div", "art-tooltip-stats",
                    Number(t.listeners).toLocaleString() + " listeners · " + Number(t.global_playcount).toLocaleString() + " scrobbles"));
            }
            if (t.insights) {
                var rankParts = [];
                if (t.insights.track_rank) rankParts.push("#" + t.insights.track_rank.rank.toLocaleString() + " track all-time");
                if (t.insights.artist_rank) rankParts.push("#" + t.insights.artist_rank.rank.toLocaleString() + " artist all-time");
                if (rankParts.length) {
                    tooltip.appendChild(el("div", "art-tooltip-rank", rankParts.join(" · ")));
                }
                if (t.insights.first_scrobbled) {
                    tooltip.appendChild(el("div", "art-tooltip-first", "First scrobbled " + formatTooltipDate(t.insights.first_scrobbled)));
                }
                if (t.insights.recency) {
                    tooltip.appendChild(el("div", "art-tooltip-recency",
                        t.insights.recency.charAt(0).toUpperCase() + t.insights.recency.slice(1)));
                }
            }
            artHover.appendChild(tooltip);

            li.appendChild(artHover);

            var meta = el("span", "meta");
            var nameEl = el("div", "name");
            nameEl.appendChild(el("span", "track-name-text", t.name));
            if (t.loved) {
                nameEl.appendChild(buildLovedHeart());
            }
            if (t.grammy) {
                nameEl.appendChild(buildGrammyBadge(t.grammy));
            }
            if (t.certs) {
                nameEl.appendChild(buildCertBadge(t.certs));
            }
            if (t.explicit) {
                nameEl.appendChild(buildExplicitBadge());
            }
            meta.appendChild(nameEl);
            meta.appendChild(el("div", "artist", t.artist));
            li.appendChild(meta);

            var count = el("span", "count");
            count.appendChild(document.createTextNode(Number(t.playcount).toLocaleString() + " plays"));
            var bar = el("div", "bar");
            var fill = el("div", "bar-fill");
            fill.style.width = t.pct + "%";
            bar.appendChild(fill);
            count.appendChild(bar);
            li.appendChild(count);

            li.appendChild(el("span", "listen-links-hover"));

            ol.appendChild(li);
        });

        container.appendChild(ol);
    }

    var PERIOD_PICKERS = {
        genre: {
            url: function (period) { return "widgets.php?id=genre&period=" + encodeURIComponent(period); },
            render: function (container, data) { renderGenreContent(container, data.genres); },
        },
        favourites: {
            url: function (period) { return "widgets.php?id=tracks&panel=favourites&period=" + encodeURIComponent(period); },
            render: function (container, data) { renderTrackListContent(container, data.tracks); },
        },
        trending: {
            url: function (period) { return "widgets.php?id=tracks&panel=trending&period=" + encodeURIComponent(period); },
            render: function (container, data) { renderTrackListContent(container, data.tracks); },
        },
    };

    Object.keys(PERIOD_PICKERS).forEach(function (group) {
        var pickerConfig = PERIOD_PICKERS[group];
        var buttons = document.querySelectorAll('[data-period-group="' + group + '"]');
        var container = document.querySelector('[data-period-content="' + group + '"]');
        if (!buttons.length || !container) return;

        buttons.forEach(function (btn) {
            btn.addEventListener("click", function () {
                var period = btn.getAttribute("data-period");
                if (btn.classList.contains("active")) return;

                buttons.forEach(function (b) { b.classList.remove("active"); });
                btn.classList.add("active");

                container.innerHTML = "";
                container.appendChild(el("div", "widget-loading", "Loading…"));

                fetch(pickerConfig.url(period), { cache: "no-store" })
                    .then(function (res) { return res.json(); })
                    .then(function (payload) {
                        if (payload && payload.ok) {
                            pickerConfig.render(container, payload.data);
                        } else {
                            container.innerHTML = "";
                            container.appendChild(el("p", "empty-state", "Couldn't load this period."));
                        }
                    })
                    .catch(function () {
                        container.innerHTML = "";
                        container.appendChild(el("p", "empty-state", "Couldn't load this period."));
                    });
            });
        });
    });

    document.querySelectorAll("[data-widget-id]").forEach(function (card) {
        card.addEventListener("click", function () {
            loadWidget(card.getAttribute("data-widget-id"));
        });
    });

    if (modalClose) {
        modalClose.addEventListener("click", closeModal);
    }
    if (modalOverlay) {
        modalOverlay.addEventListener("click", function (evt) {
            if (evt.target === modalOverlay) {
                closeModal();
            }
        });
    }
    document.addEventListener("keydown", function (evt) {
        if (evt.key === "Escape") {
            closeModal();
        }
    });

    // --- Year in Review ("Wrapped") ---
    // A full-screen sequence of slides built from widgets.php?id=wrapped.
    // Tap the right side / → / swipe left for the next slide; left side / ←
    // / swipe right to go back; Escape closes.
    //
    // Each slide is described once as a list of blocks (buildWrappedSpecs),
    // then either rendered as DOM (renderBlockDom) or drawn onto a
    // 1080×1920 canvas for "Save slide" / "Save all slides"
    // (drawExportBlock), so the saved images match what's on screen without
    // needing a screenshot library (the page's CSP only allows its own
    // scripts). Blocks marked screenOnly (year picker, hints, buttons) are
    // left out of the images.

    var wrappedOverlay = document.querySelector("[data-wrapped]");
    var wrappedSlidesEl = document.querySelector("[data-wrapped-slides]");
    var wrappedProgressEl = document.querySelector("[data-wrapped-progress]");
    var wrappedExportEl = document.querySelector("[data-wrapped-export]");
    var wrappedCache = {};
    var wrappedSlides = [];
    var wrappedSpecs = [];
    var wrappedData = null;
    var wrappedIndex = 0;
    var wrappedYear = null;
    var wrappedSaving = false;
    var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    function fmt(n) {
        return Number(n).toLocaleString();
    }

    function plural(n, word) {
        return fmt(n) + " " + word + (n === 1 ? "" : "s");
    }

    // --- Slide descriptions ---

    function buildWrappedSpecs(data) {
        var specs = [];
        // opts.audio: {artist, track} to preview while the slide is shown;
        // opts.screenOnly: never saved as an image.
        function add(theme, blocks, opts) {
            opts = opts || {};
            specs.push({ theme: theme, blocks: blocks.filter(Boolean), audio: opts.audio || null, screenOnly: !!opts.screenOnly });
        }
        function song(name, artist) {
            return name && artist ? { track: name, artist: artist } : null;
        }

        // Intro
        var intro = [
            { type: "kicker", text: data.partial ? "So far this year" : "Your year in music" },
            { type: "heroYear", text: String(data.year) },
            { type: "title", text: "Wrapped" },
            data.available && data.partial ? { type: "sub", text: "1 January to " + data.through + ". The year isn't over, so neither is this." } : null,
            data.years && data.years.length > 1 ? { type: "picker", screenOnly: true } : null,
        ];
        if (!data.available) {
            intro.push({ type: "sub", text: data.reason || "Not enough listening history for this year yet." });
            add(1, intro);
            return specs;
        }
        intro.push({ type: "hint", text: "Tap, swipe or press → to start", screenOnly: true });
        add(1, intro);

        // First and last song of the year
        if (data.first_song && data.last_song) {
            add(3, [
                { type: "kicker", text: "Your year in two songs" },
                { type: "subhead", text: "It started with" },
                { type: "list", withArt: true, noRank: true, items: [
                    { name: data.first_song.name, meta: data.first_song.artist + " · " + data.first_song.when, art: data.first_song.art },
                ] },
                { type: "subhead", text: data.partial ? "And your latest play" : "And it ended with" },
                { type: "list", withArt: true, noRank: true, items: [
                    { name: data.last_song.name, meta: data.last_song.artist + " · " + data.last_song.when, art: data.last_song.art },
                ] },
            ], { audio: song(data.first_song.name, data.first_song.artist) });
        }

        // Minutes
        var change = null;
        if (data.previous_total) {
            var pct = Math.round((data.scrobbles - data.previous_total) / data.previous_total * 100);
            // A year still in progress is only compared once it's already ahead.
            if (!data.partial || pct > 0) {
                change = (pct >= 0 ? "+" : "") + pct + "% on " + (data.year - 1) + (data.partial ? " already" : "");
            }
        }
        add(2, [
            { type: "kicker", text: "You listened for" },
            { type: "big", value: data.minutes },
            { type: "title", text: "minutes" },
            { type: "sub", text: "That's about " + fmt(Math.round(data.minutes / 1440 * 10) / 10) + " full days, from "
                + plural(data.scrobbles, "scrobble") + " across " + plural(data.days_listened, "day") + "." },
            change ? { type: "chip", text: change } : null,
            { type: "footnote", text: "Estimated at ~3.5 minutes per scrobble." },
        ]);

        // Top artist
        var topArtist = data.top_artists[0];
        if (topArtist) {
            var artistSongs = data.top_artist_tracks || [];
            add(3, [
                { type: "kicker", text: "Your top artist" },
                { type: "art", url: data.top_artist_track && data.top_artist_track.art, round: true, small: artistSongs.length > 0 },
                { type: "name", text: topArtist.name },
                { type: "sub", text: plural(topArtist.plays, "play") + " on " + plural(topArtist.days, "different day") + "." },
                { type: "chip", text: topArtist.pct + "% of everything you played" },
                artistSongs.length ? { type: "subhead", text: artistSongs.length === 1 ? "Your favourite song of theirs" : "Your favourite songs of theirs" } : null,
                artistSongs.length ? { type: "list", compact: true, items: artistSongs.map(function (t) { return { name: t.name, meta: plural(t.plays, "play") }; }) } : null,
            ], { audio: data.top_artist_track ? song(data.top_artist_track.name, topArtist.name) : null });
            add(4, [
                { type: "kicker", text: "Your top artists" },
                { type: "list", items: data.top_artists.map(function (a) { return { name: a.name, meta: plural(a.plays, "play") }; }) },
                { type: "footnote", text: "Out of " + plural(data.artist_count, "artist") + " you played this year." },
            ]);
        }

        // Top song
        var topTrack = data.top_tracks[0];
        if (topTrack) {
            add(5, [
                { type: "kicker", text: "Your top song" },
                { type: "art", url: topTrack.art },
                { type: "name", text: topTrack.name },
                { type: "artist", text: topTrack.artist },
                { type: "sub", text: "You played it " + plural(topTrack.plays, "time") + "." },
            ], { audio: song(topTrack.name, topTrack.artist) });
            add(6, [
                { type: "kicker", text: "Your top songs" },
                { type: "list", withArt: true, items: data.top_tracks.map(function (t) {
                    return { name: t.name, meta: t.artist + " · " + plural(t.plays, "play"), art: t.art };
                }) },
                { type: "footnote", text: "Out of " + plural(data.track_count, "different track") + "." },
            ]);
        }

        // Biggest obsession: most plays in one week
        var obsession = data.obsession;
        if (obsession) {
            add(2, [
                { type: "kicker", text: "Your biggest obsession" },
                { type: "art", url: obsession.art },
                { type: "name", text: obsession.name },
                { type: "artist", text: obsession.artist },
                { type: "sub", text: "You played it " + plural(obsession.plays, "time") + " in the week of " + obsession.week_of + "." },
                { type: "chip", text: "That's " + fmt(Math.round(obsession.plays / 7 * 10) / 10) + " plays a day" },
            ], { audio: song(obsession.name, obsession.artist) });
        }

        // Late-night anthem
        var night = data.late_night;
        if (night) {
            add(6, [
                { type: "kicker", text: "Your late-night anthem" },
                { type: "art", url: night.art },
                { type: "name", text: night.name },
                { type: "artist", text: night.artist },
                { type: "sub", text: "You played it " + plural(night.plays, "time") + " between midnight and 4am." },
                { type: "chip", text: night.pct + "% of your listening happened after midnight" },
            ], { audio: song(night.name, night.artist) });
        }

        // Song of each season
        if (data.seasons && data.seasons.length >= 2) {
            add(4, [
                { type: "kicker", text: "Your year in seasons" },
                { type: "title", text: "The song of each season" },
                { type: "seasons", items: data.seasons },
                { type: "footnote", text: "Your most-played song in each season" + (data.partial ? " so far" : "") + "." },
            ], { audio: song(data.seasons[data.seasons.length - 1].name, data.seasons[data.seasons.length - 1].artist) });
        }

        // Genres
        if (data.genres && data.genres.length) {
            var maxGenre = data.genres[0].pct;
            add(1, [
                { type: "kicker", text: "Your top genres" },
                { type: "name", text: data.genres[0].name },
                { type: "bars", items: data.genres.map(function (g) { return { label: g.name, pct: g.pct / maxGenre * 100 }; }) },
                { type: "footnote", text: "From your artists' tags, weighted by plays." },
            ]);
        }

        // Discoveries
        if (data.discoveries && data.discoveries.count > 0) {
            add(2, [
                { type: "kicker", text: "You discovered" },
                { type: "big", value: data.discoveries.count },
                { type: "title", text: data.discoveries.count === 1 ? "new artist" : "new artists" },
                { type: "sub", text: data.discoveries.pct + "% of the artists you played this year were completely new to you." },
                data.discoveries.top.length ? { type: "subhead", text: "Your biggest finds" } : null,
                data.discoveries.top.length ? { type: "list", items: data.discoveries.top.map(function (a) { return { name: a.name, meta: plural(a.plays, "play") }; }) } : null,
            ]);
        }

        // Comeback artist
        var comeback = data.comeback;
        if (comeback) {
            add(5, [
                { type: "kicker", text: "Your comeback artist" },
                { type: "name", text: comeback.name },
                { type: "sub", text: "You hadn't played them since " + comeback.last_before + ", "
                    + (comeback.gap_years >= 2 ? "over " + comeback.gap_years + " years" : "more than a year")
                    + ", until you came back on " + comeback.back_on + "." },
                { type: "chip", text: plural(comeback.plays, "play") + " this year" },
                { type: "footnote", text: plural(comeback.previous_plays, "play") + " before they dropped off your radar." },
            ]);
        }

        // Most loyal artist
        var loyal = data.loyal;
        if (loyal) {
            var allMonths = loyal.months === loyal.months_so_far;
            var loyalSpan = allMonths
                ? (loyal.months_so_far === 12 ? "every single month of the year" : "every month so far this year")
                : loyal.months + " of " + (loyal.months_so_far === 12 ? "the 12 months" : "the " + loyal.months_so_far + " months so far");
            add(3, [
                { type: "kicker", text: "Your most loyal artist" },
                { type: "name", text: loyal.name },
                { type: "sub", text: loyal.is_top_artist
                    ? "Your top artist was also your most loyal: you played them in " + loyalSpan + "."
                    : "Not your most played, but the most constant: you played them in " + loyalSpan + "." },
                { type: "months", values: loyal.month_flags, peak: -1, flags: true },
                { type: "chip", text: plural(loyal.plays, "play") + " this year" },
            ]);
        }

        // Eras (release years)
        var eras = data.eras;
        if (eras) {
            var facts = [];
            if (eras.oldest && eras.oldest[0]) {
                facts.push("Oldest: " + eras.oldest[0].name + " by " + eras.oldest[0].artist + " (" + eras.oldest[0].year + ")");
            }
            facts.push(eras.ref_year_pct + "% came out in " + data.year);
            add(3, [
                { type: "kicker", text: "The average song you played was" },
                { type: "big", text: String(eras.avg_age) },
                { type: "title", text: "years old" },
                { type: "sub", text: "Average release year " + eras.avg_year + ". Your top decade: the " + eras.top_decade + "." },
                { type: "decades", items: eras.decades },
                { type: "footnote", text: facts.join(" · ") + ". Based on the " + eras.coverage + "% of plays with a known release year." },
            ]);
        }

        // Listening age — always a slide; says how close it is while release
        // years are still being looked up.
        if (eras && eras.listening_age) {
            add(2, [
                { type: "kicker", text: "Your listening age" },
                { type: "big", value: eras.listening_age },
                { type: "sub", text: "You listen like someone who was a teenager in " + eras.era.from + "–" + eras.era.to
                    + ". Music from those years made up " + eras.era.pct + "% of your plays." },
                { type: "chip", text: "Your most-played release years: " + eras.era.from + "–" + eras.era.to },
                { type: "footnote", text: "Based on the idea that the music of your late teens sticks with you most: "
                    + "the five years of releases you played most are treated as your formative years." },
            ]);
        } else {
            add(2, [
                { type: "kicker", text: "Your listening age" },
                { type: "big", text: "?" },
                { type: "sub", text: "Still being worked out. It's based on when the music you play was released, and release years are known for "
                    + (data.release_year_coverage || 0) + "% of this year's plays so far." },
                { type: "footnote", text: "It appears once that reaches 20%. cron.php looks more up on every run." },
            ]);
        }

        // Rhythm
        var stats = [
            { value: plural(data.streak.days, "day"), label: "Longest streak (" + data.streak.from + " – " + data.streak.to + ")" },
            { value: fmt(data.biggest_day.plays), label: "Scrobbles on your biggest day, " + data.biggest_day.label },
        ];
        if (data.on_repeat) {
            stats.push({ value: data.on_repeat.plays + "×", label: data.on_repeat.name + " on repeat, " + data.on_repeat.label });
        }
        add(4, [
            { type: "kicker", text: "Your listening rhythm" },
            { type: "name", text: data.peak_month.name },
            { type: "sub", text: "was your biggest month, with " + plural(data.peak_month.plays, "scrobble") + "." },
            { type: "months", values: data.months, peak: data.peak_month.index },
            { type: "stats", items: stats },
        ]);

        // Personality
        add(5, [
            { type: "kicker", text: "Your listening personality" },
            { type: "name", text: data.personality.title, big: true },
            { type: "sub", text: data.personality.description },
            { type: "chip", text: data.time_of_day.pct + "% of your listening happened in the " + data.time_of_day.range
                + ". " + data.peak_weekday + "s were your busiest day." },
        ]);

        // Compared with last year
        var prev = data.previous;
        if (prev) {
            var rows = [
                { label: "Minutes", prev: fmt(prev.minutes), cur: fmt(data.minutes) },
                { label: "Artists", prev: fmt(prev.artist_count), cur: fmt(data.artist_count) },
                { label: "Top artist", prev: prev.top_artist, cur: topArtist ? topArtist.name : "—" },
                { label: "Top song", prev: prev.top_track.name, cur: topTrack ? topTrack.name : "—" },
            ];
            if (prev.listening_age && eras && eras.listening_age) {
                rows.push({ label: "Listening age", prev: String(prev.listening_age), cur: String(eras.listening_age) });
            }
            var minutesChange = prev.minutes ? Math.round((data.minutes - prev.minutes) / prev.minutes * 100) : null;
            add(1, [
                { type: "kicker", text: "Compared with last year" },
                { type: "title", text: prev.year + " vs " + data.year },
                { type: "compare", prevYear: String(prev.year), curYear: String(data.year), rows: rows },
                minutesChange !== null && (!data.partial || minutesChange > 0)
                    ? { type: "chip", text: Math.abs(minutesChange) + "% " + (minutesChange >= 0 ? "more" : "less") + " listening than " + prev.year
                        + (data.partial ? " already" : "") }
                    : null,
                data.partial ? { type: "footnote", text: data.year + " only runs to " + data.through + " so far." } : null,
            ]);
        }

        // Summary
        add(6, [
            { type: "summary", data: {
                art: topTrack && topTrack.art,
                year: data.year + " Wrapped",
                personality: data.personality.title,
                artists: data.top_artists.slice(0, 5).map(function (a) { return a.name; }),
                songs: data.top_tracks.slice(0, 5).map(function (t) { return t.name; }),
                nums: [
                    { label: "Minutes", value: fmt(data.minutes) },
                    { label: "Artists", value: fmt(data.artist_count) },
                    { label: "Top genre", value: data.genres && data.genres.length ? data.genres[0].name : "—" },
                    eras ? { label: "Listening age", value: String(eras.listening_age) } : { label: "Days listened", value: fmt(data.days_listened) },
                ],
            } },
            { type: "replay", screenOnly: true },
        ]);

        return specs;
    }

    // --- On-screen rendering ---

    // A number that counts up from 0 when its slide is shown.
    function countUp(value) {
        var span = el("div", "wr-big", reduceMotion ? fmt(value) : "0");
        span.setAttribute("data-count", String(value));
        return span;
    }

    function runCountUps(slide) {
        slide.querySelectorAll("[data-count]").forEach(function (node) {
            var target = Number(node.getAttribute("data-count"));
            if (reduceMotion || !target) {
                node.textContent = fmt(target);
                return;
            }
            var start = null;
            var duration = 1400;
            function step(ts) {
                if (start === null) start = ts;
                var t = Math.min(1, (ts - start) / duration);
                var eased = 1 - Math.pow(1 - t, 3);
                node.textContent = fmt(Math.round(target * eased));
                if (t < 1) requestAnimationFrame(step);
            }
            requestAnimationFrame(step);
        });
    }

    function wrArt(url, className) {
        var box = el("div", className);
        if (url) {
            var img = document.createElement("img");
            img.src = url;
            img.alt = "";
            img.addEventListener("error", function () { img.remove(); });
            box.appendChild(img);
        }
        return box;
    }

    function yearPicker(data) {
        var wrap = el("label", "wr-year-picker");
        wrap.appendChild(el("span", null, "Year "));
        var select = document.createElement("select");
        data.years.forEach(function (y) {
            var opt = document.createElement("option");
            opt.value = String(y);
            opt.textContent = String(y);
            if (y === data.year) opt.selected = true;
            select.appendChild(opt);
        });
        select.addEventListener("change", function () {
            loadWrapped(Number(select.value));
        });
        wrap.appendChild(select);
        return wrap;
    }

    function renderBlockDom(b, data) {
        switch (b.type) {
            case "kicker": case "title": case "artist": case "sub": case "chip": case "footnote": case "hint": case "subhead":
                return el("div", "wr-" + b.type, b.text);
            case "heroYear":
                return el("div", "wr-hero-year", b.text);
            case "big":
                return b.value !== undefined ? countUp(b.value) : el("div", "wr-big", b.text);
            case "name":
                return el("div", "wr-name" + (b.big ? " wr-personality" : ""), b.text);
            case "art":
                return wrArt(b.url, "wr-art" + (b.round ? " wr-art-round" : "") + (b.small ? " wr-art-sm" : ""));
            case "picker":
                return yearPicker(data);
            case "list": {
                var list = el("ol", "wr-list" + (b.compact ? " wr-list-compact" : ""));
                b.items.forEach(function (item, i) {
                    var li = el("li", "wr-list-item");
                    li.style.animationDelay = (0.15 + i * 0.12) + "s";
                    if (!b.noRank) li.appendChild(el("span", "wr-list-rank", String(i + 1)));
                    if (b.withArt) li.appendChild(wrArt(item.art, "wr-thumb"));
                    var text = el("span", "wr-list-text");
                    text.appendChild(el("span", "wr-list-name", item.name));
                    text.appendChild(el("span", "wr-list-meta", item.meta));
                    li.appendChild(text);
                    list.appendChild(li);
                });
                return list;
            }
            case "bars": {
                var bars = el("ul", "wr-bars");
                b.items.forEach(function (g, i) {
                    var li = el("li", "wr-bar-row");
                    li.appendChild(el("span", "wr-bar-label", g.label));
                    var track = el("span", "wr-bar-track");
                    var fill = el("span", "wr-bar-fill");
                    fill.style.width = Math.max(3, Math.round(g.pct)) + "%";
                    fill.style.animationDelay = (0.2 + i * 0.12) + "s";
                    track.appendChild(fill);
                    li.appendChild(track);
                    bars.appendChild(li);
                });
                return bars;
            }
            case "decades":
                return buildDecadeBars(b.items);
            case "months": {
                var monthMax = Math.max.apply(null, b.values);
                var months = el("div", "wr-months" + (b.flags ? " wr-months-flags" : ""));
                b.values.forEach(function (count, i) {
                    var col = el("div", "wr-month" + (i === b.peak || (b.flags && count) ? " peak" : ""));
                    var bar = el("div", "wr-month-bar");
                    bar.style.height = (monthMax > 0 ? Math.max(3, Math.round(count / monthMax * 100)) : 3) + "%";
                    bar.style.animationDelay = (0.1 + i * 0.05) + "s";
                    col.appendChild(bar);
                    col.appendChild(el("div", "wr-month-label", "JFMAMJJASOND".charAt(i)));
                    months.appendChild(col);
                });
                return months;
            }
            case "stats": {
                var grid = el("div", "wr-stat-grid");
                b.items.forEach(function (st) {
                    var box = el("div", "wr-stat");
                    box.appendChild(el("div", "wr-stat-value", st.value));
                    box.appendChild(el("div", "wr-stat-label", st.label));
                    grid.appendChild(box);
                });
                return grid;
            }
            case "seasons": {
                var seasons = el("div", "wr-seasons");
                b.items.forEach(function (sn, i) {
                    var cell = el("div", "wr-season");
                    cell.style.animationDelay = (0.15 + i * 0.12) + "s";
                    cell.appendChild(wrArt(sn.art, "wr-season-art"));
                    cell.appendChild(el("div", "wr-season-label", sn.season));
                    cell.appendChild(el("div", "wr-season-name", sn.name));
                    cell.appendChild(el("div", "wr-season-artist", sn.artist));
                    seasons.appendChild(cell);
                });
                return seasons;
            }
            case "compare": {
                var table = el("div", "wr-compare");
                var headRow = el("div", "wr-compare-row wr-compare-head");
                headRow.appendChild(el("span", null, ""));
                headRow.appendChild(el("span", null, b.prevYear));
                headRow.appendChild(el("span", null, b.curYear));
                table.appendChild(headRow);
                b.rows.forEach(function (r) {
                    var row = el("div", "wr-compare-row");
                    row.appendChild(el("span", "wr-compare-label", r.label));
                    row.appendChild(el("span", "wr-compare-prev", r.prev));
                    row.appendChild(el("span", "wr-compare-cur", r.cur));
                    table.appendChild(row);
                });
                return table;
            }
            case "summary": {
                var d = b.data;
                var card = el("div", "wr-summary");
                var head = el("div", "wr-summary-head");
                head.appendChild(wrArt(d.art, "wr-thumb wr-thumb-lg"));
                var headText = el("div");
                headText.appendChild(el("div", "wr-summary-year", d.year));
                headText.appendChild(el("div", "wr-summary-personality", d.personality));
                head.appendChild(headText);
                card.appendChild(head);

                var cols = el("div", "wr-summary-cols");
                [["Top artists", d.artists], ["Top songs", d.songs]].forEach(function (c) {
                    var col = el("div");
                    col.appendChild(el("div", "wr-summary-label", c[0]));
                    var ol = el("ol", "wr-summary-list");
                    c[1].forEach(function (r) { ol.appendChild(el("li", null, r)); });
                    col.appendChild(ol);
                    cols.appendChild(col);
                });
                card.appendChild(cols);

                var nums = el("div", "wr-summary-nums");
                d.nums.forEach(function (n) {
                    var box = el("div");
                    box.appendChild(el("div", "wr-summary-label", n.label));
                    box.appendChild(el("div", "wr-summary-value", n.value));
                    nums.appendChild(box);
                });
                card.appendChild(nums);
                return card;
            }
            case "replay": {
                var replay = el("button", "wr-replay", "Watch again");
                replay.type = "button";
                replay.addEventListener("click", function (evt) {
                    evt.stopPropagation();
                    showWrappedSlide(0);
                });
                return replay;
            }
        }
        return null;
    }

    function renderSlideDom(spec, data) {
        var section = el("section", "wr-slide wr-theme-" + spec.theme);
        spec.blocks.forEach(function (b) {
            var node = renderBlockDom(b, data);
            if (node) section.appendChild(node);
        });
        return section;
    }

    function showWrappedSlide(i) {
        if (!wrappedSlides.length) return;
        wrappedIndex = Math.max(0, Math.min(wrappedSlides.length - 1, i));
        wrappedSlides.forEach(function (node, n) {
            node.classList.toggle("active", n === wrappedIndex);
        });
        wrappedProgressEl.querySelectorAll(".wr-progress-seg").forEach(function (seg, n) {
            seg.classList.toggle("done", n <= wrappedIndex);
        });
        runCountUps(wrappedSlides[wrappedIndex]);
        var spec = wrappedSpecs[wrappedIndex];
        if (wrappedExportEl) wrappedExportEl.hidden = !wrappedData || !wrappedData.available || !spec || spec.screenOnly;
        playPreview(spec ? spec.audio : null);
    }

    // --- 30-second song previews (Deezer, via preview.php) ---

    var wrappedSoundBtn = document.querySelector("[data-wrapped-sound]");
    var wrappedAudio = null;
    var wrappedMuted = false;
    var previewUrls = {};
    var previewToken = 0;
    try { wrappedMuted = localStorage.getItem("wrappedMuted") === "1"; } catch (err) { /* storage unavailable */ }

    function updateSoundButton() {
        if (!wrappedSoundBtn) return;
        wrappedSoundBtn.setAttribute("aria-pressed", wrappedMuted ? "false" : "true");
        wrappedSoundBtn.textContent = wrappedMuted ? "Sound off" : "Sound on";
        wrappedSoundBtn.classList.toggle("muted", wrappedMuted);
    }

    function stopPreview() {
        previewToken++;
        if (wrappedAudio) wrappedAudio.pause();
    }

    function playPreview(track) {
        stopPreview();
        if (wrappedMuted || !track || !wrappedOverlay || wrappedOverlay.hidden) return;
        var token = previewToken;
        var key = track.artist.toLowerCase() + "|" + track.track.toLowerCase();
        if (!previewUrls[key]) {
            previewUrls[key] = fetch("preview.php?artist=" + encodeURIComponent(track.artist) + "&track=" + encodeURIComponent(track.track), { cache: "no-store" })
                .then(function (res) { return res.json(); })
                .then(function (payload) { return payload && payload.ok ? payload.url : null; })
                .catch(function () { delete previewUrls[key]; return null; });
        }
        previewUrls[key].then(function (url) {
            if (token !== previewToken || !url) return;
            if (!wrappedAudio) {
                wrappedAudio = new Audio();
                wrappedAudio.volume = 0.6;
            }
            // Deezer's links expire, so a failed one is fetched fresh next time.
            wrappedAudio.onerror = function () { delete previewUrls[key]; };
            wrappedAudio.src = url;
            var playing = wrappedAudio.play();
            if (playing && playing.catch) playing.catch(function () { /* autoplay refused until the next tap */ });
        });
    }

    if (wrappedSoundBtn) {
        updateSoundButton();
        wrappedSoundBtn.addEventListener("click", function (evt) {
            evt.stopPropagation();
            wrappedMuted = !wrappedMuted;
            try { localStorage.setItem("wrappedMuted", wrappedMuted ? "1" : "0"); } catch (err) { /* storage unavailable */ }
            updateSoundButton();
            var spec = wrappedSpecs[wrappedIndex];
            playPreview(spec ? spec.audio : null);
        });
    }

    function renderWrapped(data) {
        wrappedData = data;
        wrappedSpecs = buildWrappedSpecs(data);
        wrappedSlidesEl.innerHTML = "";
        wrappedProgressEl.innerHTML = "";
        wrappedSlides = wrappedSpecs.map(function (spec) {
            var node = renderSlideDom(spec, data);
            wrappedSlidesEl.appendChild(node);
            wrappedProgressEl.appendChild(el("span", "wr-progress-seg"));
            return node;
        });
        showWrappedSlide(0);
    }

    function wrappedMessage(text) {
        wrappedSlidesEl.innerHTML = "";
        wrappedProgressEl.innerHTML = "";
        if (wrappedExportEl) wrappedExportEl.hidden = true;
        var s = el("section", "wr-slide wr-theme-1 active");
        s.appendChild(el("div", "wr-sub", text));
        wrappedSlidesEl.appendChild(s);
        wrappedSlides = [s];
        wrappedSpecs = [];
        wrappedData = null;
        wrappedIndex = 0;
        stopPreview();
    }

    // --- Image export (1080×1920 PNG per slide) ---

    var EXPORT_W = 1080;
    var EXPORT_H = 1920;
    var EXPORT_CW = 920; // content width
    var EXPORT_X0 = (EXPORT_W - EXPORT_CW) / 2;
    var EXPORT_CX = EXPORT_W / 2;
    var EXPORT_FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
    var EXPORT_THEMES = {
        1: { a: "#4c1d95", b: "#1e1b4b", glow: "#f472b6", gx: 0.2, gy: 0 },
        2: { a: "#ea580c", b: "#7c2d12", glow: "#fde047", gx: 0.8, gy: 0.1 },
        3: { a: "#1d4ed8", b: "#0f172a", glow: "#22d3ee", gx: 0.1, gy: 1 },
        4: { a: "#047857", b: "#022c22", glow: "#a3e635", gx: 0.9, gy: 0.9 },
        5: { a: "#be123c", b: "#3b0764", glow: "#fb7185", gx: 0.5, gy: 0 },
        6: { a: "#18181b", b: "#09090b", glow: null, gx: 0, gy: 0 },
    };

    function exportFont(ctx, size, weight) {
        ctx.font = (weight || 400) + " " + size + "px " + EXPORT_FONT;
    }

    function setSpacing(ctx, px) {
        if ("letterSpacing" in ctx) ctx.letterSpacing = px + "px";
    }

    function ellipsize(ctx, text, maxW) {
        if (ctx.measureText(text).width <= maxW) return text;
        var s = text;
        while (s.length > 1 && ctx.measureText(s + "…").width > maxW) s = s.slice(0, -1);
        return s.replace(/\s+$/, "") + "…";
    }

    function wrapLines(ctx, text, maxW, maxLines) {
        var words = String(text).split(/\s+/);
        var lines = [];
        var line = "";
        words.forEach(function (w) {
            var test = line ? line + " " + w : w;
            if (line && ctx.measureText(test).width > maxW) {
                lines.push(line);
                line = w;
            } else {
                line = test;
            }
        });
        if (line) lines.push(line);
        if (lines.length > maxLines) {
            lines = lines.slice(0, maxLines);
            lines[maxLines - 1] = ellipsize(ctx, lines[maxLines - 1] + "…", maxW);
        }
        return lines.map(function (l) { return ellipsize(ctx, l, maxW); });
    }

    function roundRect(ctx, x, y, w, h, r) {
        r = Math.min(r, w / 2, h / 2);
        ctx.beginPath();
        ctx.moveTo(x + r, y);
        ctx.arcTo(x + w, y, x + w, y + h, r);
        ctx.arcTo(x + w, y + h, x, y + h, r);
        ctx.arcTo(x, y + h, x, y, r);
        ctx.arcTo(x, y, x + w, y, r);
        ctx.closePath();
    }

    function drawCover(ctx, img, x, y, w, h) {
        var scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
        var sw = w / scale;
        var sh = h / scale;
        ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, x, y, w, h);
    }

    // Album art box: the image if it loaded with CORS, else a plain tile.
    function drawArtBox(ctx, imgs, url, x, y, size, radius) {
        ctx.save();
        roundRect(ctx, x, y, size, size, radius);
        ctx.clip();
        ctx.fillStyle = "rgba(0,0,0,0.25)";
        ctx.fillRect(x, y, size, size);
        if (url && imgs[url]) drawCover(ctx, imgs[url], x, y, size, size);
        ctx.restore();
    }

    // Centred, wrapped text. Returns its height; draws only when draw is true.
    function textBlock(ctx, text, y, draw, o) {
        exportFont(ctx, o.size, o.weight);
        setSpacing(ctx, o.spacing || 0);
        var lines = wrapLines(ctx, o.upper ? String(text).toUpperCase() : text, o.maxW || EXPORT_CW, o.maxLines || 4);
        var lineH = o.size * (o.lh || 1.25);
        if (draw) {
            ctx.globalAlpha = o.alpha || 1;
            ctx.fillStyle = "#fff";
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            lines.forEach(function (l, i) { ctx.fillText(l, EXPORT_CX, y + lineH * (i + 0.5)); });
            ctx.globalAlpha = 1;
        }
        setSpacing(ctx, 0);
        return lines.length * lineH;
    }

    function drawExportBlock(ctx, b, y, draw, imgs) {
        var i, h;
        switch (b.type) {
            case "kicker": return textBlock(ctx, b.text, y, draw, { size: 36, weight: 700, alpha: 0.85, spacing: 4, upper: true });
            case "subhead": return textBlock(ctx, b.text, y, draw, { size: 32, weight: 700, alpha: 0.75, spacing: 3, upper: true });
            case "heroYear": return textBlock(ctx, b.text, y, draw, { size: 280, weight: 900, lh: 0.95, maxLines: 1 });
            case "big": return textBlock(ctx, b.value !== undefined ? fmt(b.value) : b.text, y, draw, { size: 200, weight: 900, lh: 1.05, maxLines: 1 });
            case "title": return textBlock(ctx, b.text, y, draw, { size: 76, weight: 800, lh: 1.15, maxLines: 2 });
            case "name": return textBlock(ctx, b.text, y, draw, { size: b.text.length > 22 ? 84 : 104, weight: 900, lh: 1.08, maxLines: 3 });
            case "artist": return textBlock(ctx, b.text, y, draw, { size: 46, alpha: 0.85, maxLines: 2 });
            case "sub": return textBlock(ctx, b.text, y, draw, { size: 42, alpha: 0.92, lh: 1.45, maxW: 840, maxLines: 5 });
            case "footnote": return textBlock(ctx, b.text, y, draw, { size: 32, alpha: 0.7, lh: 1.4, maxW: 860, maxLines: 4 });
            case "chip": {
                exportFont(ctx, 36, 600);
                var lines = wrapLines(ctx, b.text, EXPORT_CW - 80, 3);
                var lineH = 48;
                h = lines.length * lineH + 40;
                if (draw) {
                    var w = Math.min(EXPORT_CW, Math.max.apply(null, lines.map(function (l) { return ctx.measureText(l).width; })) + 80);
                    roundRect(ctx, EXPORT_CX - w / 2, y, w, h, Math.min(h / 2, 50));
                    ctx.fillStyle = "rgba(0,0,0,0.25)";
                    ctx.fill();
                    ctx.fillStyle = "#fff";
                    ctx.textAlign = "center";
                    ctx.textBaseline = "middle";
                    lines.forEach(function (l, n) { ctx.fillText(l, EXPORT_CX, y + 20 + lineH * (n + 0.5)); });
                }
                return h;
            }
            case "art": {
                var size = b.small ? 380 : 540;
                if (draw) {
                    ctx.save();
                    ctx.shadowColor = "rgba(0,0,0,0.4)";
                    ctx.shadowBlur = 60;
                    ctx.shadowOffsetY = 30;
                    roundRect(ctx, EXPORT_CX - size / 2, y, size, size, b.round ? size / 2 : 34);
                    ctx.fillStyle = "rgba(0,0,0,0.3)";
                    ctx.fill();
                    ctx.restore();
                    drawArtBox(ctx, imgs, b.url, EXPORT_CX - size / 2, y, size, b.round ? size / 2 : 34);
                }
                return size;
            }
            case "list": {
                if (b.compact) return drawCompactList(ctx, b, y, draw);
                var rowH = 124, gap = 22;
                if (draw) {
                    b.items.forEach(function (item, n) {
                        var ry = y + n * (rowH + gap);
                        roundRect(ctx, EXPORT_X0, ry, EXPORT_CW, rowH, 28);
                        ctx.fillStyle = "rgba(0,0,0,0.2)";
                        ctx.fill();
                        ctx.fillStyle = "#fff";
                        ctx.textBaseline = "middle";
                        ctx.textAlign = "center";
                        var tx = EXPORT_X0 + 28;
                        if (!b.noRank) {
                            exportFont(ctx, 52, 900);
                            ctx.fillText(String(n + 1), EXPORT_X0 + 60, ry + rowH / 2);
                            tx = EXPORT_X0 + 116;
                        }
                        if (b.withArt) {
                            drawArtBox(ctx, imgs, item.art, tx, ry + 14, 96, 18);
                            tx += 120;
                        }
                        var maxW = EXPORT_X0 + EXPORT_CW - 28 - tx;
                        ctx.textAlign = "left";
                        exportFont(ctx, 42, 700);
                        ctx.fillText(ellipsize(ctx, item.name, maxW), tx, ry + 44);
                        exportFont(ctx, 32, 400);
                        ctx.globalAlpha = 0.75;
                        ctx.fillText(ellipsize(ctx, item.meta, maxW), tx, ry + 88);
                        ctx.globalAlpha = 1;
                    });
                }
                return b.items.length * rowH + (b.items.length - 1) * gap;
            }
            case "bars": {
                var barRow = 100;
                if (draw) {
                    b.items.forEach(function (g, n) {
                        var by = y + n * barRow;
                        ctx.fillStyle = "#fff";
                        ctx.textAlign = "left";
                        ctx.textBaseline = "middle";
                        exportFont(ctx, 38, 600);
                        ctx.fillText(ellipsize(ctx, g.label, EXPORT_CW), EXPORT_X0, by + 22);
                        roundRect(ctx, EXPORT_X0, by + 50, EXPORT_CW, 28, 14);
                        ctx.fillStyle = "rgba(0,0,0,0.25)";
                        ctx.fill();
                        roundRect(ctx, EXPORT_X0, by + 50, Math.max(28, EXPORT_CW * g.pct / 100), 28, 14);
                        ctx.fillStyle = "#fff";
                        ctx.fill();
                    });
                }
                return b.items.length * barRow - 22;
            }
            case "decades": {
                var dRow = 72;
                var dMax = Math.max.apply(null, b.items.map(function (d) { return d.pct; }));
                if (draw) {
                    b.items.forEach(function (d, n) {
                        var dy = y + n * dRow + dRow / 2 - 9;
                        ctx.fillStyle = "#fff";
                        ctx.textBaseline = "middle";
                        ctx.textAlign = "left";
                        exportFont(ctx, 36, 700);
                        ctx.fillText(d.label, EXPORT_X0, dy);
                        ctx.textAlign = "right";
                        exportFont(ctx, 34, 400);
                        ctx.globalAlpha = 0.8;
                        ctx.fillText(Math.round(d.pct) + "%", EXPORT_X0 + EXPORT_CW, dy);
                        ctx.globalAlpha = 1;
                        var bx = EXPORT_X0 + 160, bw = EXPORT_CW - 160 - 120;
                        roundRect(ctx, bx, dy - 13, bw, 26, 13);
                        ctx.fillStyle = "rgba(0,0,0,0.25)";
                        ctx.fill();
                        roundRect(ctx, bx, dy - 13, Math.max(26, bw * d.pct / dMax), 26, 13);
                        ctx.fillStyle = "#fff";
                        ctx.fill();
                    });
                }
                return b.items.length * dRow;
            }
            case "months": {
                var chartH = 260, labelH = 50, colGap = 12;
                var colW = (EXPORT_CW - 11 * colGap) / 12;
                var mMax = Math.max.apply(null, b.values) || 1;
                if (draw) {
                    b.values.forEach(function (count, n) {
                        var mx = EXPORT_X0 + n * (colW + colGap);
                        var mh = Math.max(8, chartH * count / mMax);
                        roundRect(ctx, mx, y + chartH - mh, colW, mh, 10);
                        ctx.fillStyle = n === b.peak || (b.flags && count) ? "#fff" : "rgba(255,255,255,0.45)";
                        ctx.fill();
                        ctx.fillStyle = "#fff";
                        ctx.globalAlpha = 0.75;
                        ctx.textAlign = "center";
                        ctx.textBaseline = "middle";
                        exportFont(ctx, 28, 400);
                        ctx.fillText("JFMAMJJASOND".charAt(n), mx + colW / 2, y + chartH + labelH / 2 + 4);
                        ctx.globalAlpha = 1;
                    });
                }
                return chartH + labelH;
            }
            case "stats": {
                var cols = Math.min(3, b.items.length), sGap = 24;
                var boxW = (EXPORT_CW - (cols - 1) * sGap) / cols;
                exportFont(ctx, 28, 400);
                var labels = b.items.map(function (st) { return wrapLines(ctx, st.label, boxW - 40, 4); });
                var maxLines = Math.max.apply(null, labels.map(function (l) { return l.length; }));
                h = 36 + 64 + 14 + maxLines * 38 + 32;
                if (draw) {
                    b.items.forEach(function (st, n) {
                        var sx = EXPORT_X0 + n * (boxW + sGap);
                        roundRect(ctx, sx, y, boxW, h, 28);
                        ctx.fillStyle = "rgba(0,0,0,0.22)";
                        ctx.fill();
                        ctx.fillStyle = "#fff";
                        ctx.textAlign = "center";
                        ctx.textBaseline = "middle";
                        exportFont(ctx, 52, 900);
                        ctx.fillText(ellipsize(ctx, st.value, boxW - 30), sx + boxW / 2, y + 36 + 32);
                        exportFont(ctx, 28, 400);
                        ctx.globalAlpha = 0.8;
                        labels[n].forEach(function (l, k) { ctx.fillText(l, sx + boxW / 2, y + 36 + 64 + 14 + 38 * (k + 0.5)); });
                        ctx.globalAlpha = 1;
                    });
                }
                return h;
            }
            case "seasons": return drawSeasons(ctx, b, y, draw, imgs);
            case "compare": return drawCompare(ctx, b, y, draw);
            case "summary": {
                var d = b.data, pad = 56, cardX = EXPORT_X0, cardW = EXPORT_CW;
                var innerX = cardX + pad, innerW = cardW - pad * 2;
                var headH = 170, rowsH = 5 * 54, numsRowH = 104;
                h = pad + headH + 48 + 44 + rowsH + 40 + numsRowH * 2 + 16 + pad;
                if (!draw) return h;
                roundRect(ctx, cardX, y, cardW, h, 40);
                ctx.fillStyle = "rgba(255,255,255,0.08)";
                ctx.fill();
                ctx.strokeStyle = "rgba(255,255,255,0.15)";
                ctx.lineWidth = 2;
                ctx.stroke();

                var cy = y + pad;
                drawArtBox(ctx, imgs, d.art, innerX, cy, headH, 24);
                ctx.fillStyle = "#fff";
                ctx.textAlign = "left";
                ctx.textBaseline = "middle";
                exportFont(ctx, 64, 900);
                ctx.fillText(ellipsize(ctx, d.year, innerW - headH - 36), innerX + headH + 36, cy + 60);
                exportFont(ctx, 38, 400);
                ctx.globalAlpha = 0.85;
                ctx.fillText(ellipsize(ctx, d.personality, innerW - headH - 36), innerX + headH + 36, cy + 122);
                ctx.globalAlpha = 1;
                cy += headH + 48;

                var colW2 = (innerW - 40) / 2;
                [["Top artists", d.artists], ["Top songs", d.songs]].forEach(function (c, n) {
                    var cx = innerX + n * (colW2 + 40);
                    exportFont(ctx, 28, 700);
                    setSpacing(ctx, 2);
                    ctx.globalAlpha = 0.7;
                    ctx.fillText(c[0].toUpperCase(), cx, cy + 16);
                    ctx.globalAlpha = 1;
                    setSpacing(ctx, 0);
                    exportFont(ctx, 36, 600);
                    c[1].forEach(function (r, k) {
                        ctx.fillText(ellipsize(ctx, (k + 1) + ". " + r, colW2), cx, cy + 44 + 54 * (k + 0.5));
                    });
                });
                cy += 44 + rowsH + 40;

                d.nums.forEach(function (num, n) {
                    var nx = innerX + (n % 2) * (colW2 + 40);
                    var ny = cy + Math.floor(n / 2) * (numsRowH + 16);
                    exportFont(ctx, 28, 700);
                    setSpacing(ctx, 2);
                    ctx.globalAlpha = 0.7;
                    ctx.fillText(num.label.toUpperCase(), nx, ny + 16);
                    ctx.globalAlpha = 1;
                    setSpacing(ctx, 0);
                    exportFont(ctx, 46, 800);
                    ctx.fillText(ellipsize(ctx, num.value, colW2), nx, ny + 68);
                });
                return h;
            }
        }
        return 0;
    }

    // Shorter rows, name on the left and plays on the right (top artist's songs).
    function drawCompactList(ctx, b, y, draw) {
        var rowH = 92, gap = 14;
        if (draw) {
            b.items.forEach(function (item, n) {
                var ry = y + n * (rowH + gap);
                roundRect(ctx, EXPORT_X0, ry, EXPORT_CW, rowH, 24);
                ctx.fillStyle = "rgba(0,0,0,0.2)";
                ctx.fill();
                ctx.fillStyle = "#fff";
                ctx.textBaseline = "middle";
                ctx.textAlign = "center";
                exportFont(ctx, 40, 900);
                ctx.fillText(String(n + 1), EXPORT_X0 + 50, ry + rowH / 2);
                exportFont(ctx, 30, 400);
                ctx.textAlign = "right";
                ctx.globalAlpha = 0.75;
                var metaW = ctx.measureText(item.meta).width;
                ctx.fillText(item.meta, EXPORT_X0 + EXPORT_CW - 32, ry + rowH / 2);
                ctx.globalAlpha = 1;
                exportFont(ctx, 38, 700);
                ctx.textAlign = "left";
                var tx = EXPORT_X0 + 96;
                ctx.fillText(ellipsize(ctx, item.name, EXPORT_X0 + EXPORT_CW - 32 - metaW - 28 - tx), tx, ry + rowH / 2);
            });
        }
        return b.items.length * rowH + (b.items.length - 1) * gap;
    }

    // 2×2 grid: artwork, season, song, artist.
    function drawSeasons(ctx, b, y, draw, imgs) {
        var gap = 24, cellW = (EXPORT_CW - gap) / 2, pad = 28, art = 200;
        var cellH = pad + art + 24 + 34 + 14 + 2 * 46 + 6 + 38 + pad;
        var rows = Math.ceil(b.items.length / 2);
        if (draw) {
            b.items.forEach(function (sn, n) {
                var cx = EXPORT_X0 + (n % 2) * (cellW + gap);
                var cy = y + Math.floor(n / 2) * (cellH + gap);
                var mid = cx + cellW / 2;
                roundRect(ctx, cx, cy, cellW, cellH, 30);
                ctx.fillStyle = "rgba(0,0,0,0.22)";
                ctx.fill();
                drawArtBox(ctx, imgs, sn.art, mid - art / 2, cy + pad, art, 20);
                var ty = cy + pad + art + 24;
                ctx.fillStyle = "#fff";
                ctx.textAlign = "center";
                ctx.textBaseline = "middle";
                exportFont(ctx, 28, 700);
                setSpacing(ctx, 3);
                ctx.globalAlpha = 0.75;
                ctx.fillText(sn.season.toUpperCase(), mid, ty + 17);
                ctx.globalAlpha = 1;
                setSpacing(ctx, 0);
                ty += 34 + 14;
                exportFont(ctx, 38, 800);
                wrapLines(ctx, sn.name, cellW - 2 * pad, 2).forEach(function (l, k) { ctx.fillText(l, mid, ty + 46 * (k + 0.5)); });
                ty += 2 * 46 + 6;
                exportFont(ctx, 30, 400);
                ctx.globalAlpha = 0.8;
                ctx.fillText(ellipsize(ctx, sn.artist, cellW - 2 * pad), mid, ty + 19);
                ctx.globalAlpha = 1;
            });
        }
        return rows * cellH + (rows - 1) * gap;
    }

    // Three columns: what's compared, last year, this year.
    function drawCompare(ctx, b, y, draw) {
        var headH = 64, rowH = 104, labelW = 260, colW = (EXPORT_CW - labelW) / 2;
        var h = headH + b.rows.length * rowH + 24;
        if (!draw) return h;
        roundRect(ctx, EXPORT_X0, y, EXPORT_CW, h, 32);
        ctx.fillStyle = "rgba(0,0,0,0.22)";
        ctx.fill();
        ctx.fillStyle = "#fff";
        ctx.textBaseline = "middle";
        ctx.textAlign = "left";
        exportFont(ctx, 30, 700);
        setSpacing(ctx, 3);
        ctx.globalAlpha = 0.7;
        ctx.fillText(b.prevYear, EXPORT_X0 + labelW, y + headH / 2 + 12);
        ctx.globalAlpha = 1;
        ctx.fillText(b.curYear, EXPORT_X0 + labelW + colW, y + headH / 2 + 12);
        setSpacing(ctx, 0);
        b.rows.forEach(function (r, n) {
            var ry = y + headH + n * rowH + rowH / 2 + 12;
            exportFont(ctx, 30, 600);
            ctx.globalAlpha = 0.75;
            ctx.fillText(ellipsize(ctx, r.label, labelW - 48), EXPORT_X0 + 36, ry);
            exportFont(ctx, 38, 500);
            ctx.globalAlpha = 0.7;
            ctx.fillText(ellipsize(ctx, r.prev, colW - 28), EXPORT_X0 + labelW, ry);
            ctx.globalAlpha = 1;
            exportFont(ctx, 40, 800);
            ctx.fillText(ellipsize(ctx, r.cur, colW - 36), EXPORT_X0 + labelW + colW, ry);
        });
        return h;
    }

    function drawExportBackground(ctx, theme) {
        var t = EXPORT_THEMES[theme] || EXPORT_THEMES[1];
        var lin = ctx.createLinearGradient(0, 0, EXPORT_W * 0.4, EXPORT_H);
        lin.addColorStop(0, t.a);
        lin.addColorStop(1, t.b);
        ctx.fillStyle = lin;
        ctx.fillRect(0, 0, EXPORT_W, EXPORT_H);

        var glow = t.glow || (getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#d51007");
        var gx = t.gx * EXPORT_W, gy = t.gy * EXPORT_H;
        var rad = ctx.createRadialGradient(gx, gy, 0, gx, gy, EXPORT_H * 0.7);
        rad.addColorStop(0, glow);
        rad.addColorStop(1, "rgba(0,0,0,0)");
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = rad;
        ctx.fillRect(0, 0, EXPORT_W, EXPORT_H);
        ctx.globalAlpha = 1;
    }

    function renderExportCanvas(spec, imgs) {
        var canvas = document.createElement("canvas");
        canvas.width = EXPORT_W;
        canvas.height = EXPORT_H;
        var ctx = canvas.getContext("2d");
        drawExportBackground(ctx, spec.theme);

        var blocks = spec.blocks.filter(function (b) { return !b.screenOnly; });
        var gap = 40;
        var heights = blocks.map(function (b) { return drawExportBlock(ctx, b, 0, false, imgs); });
        var total = heights.reduce(function (a, b) { return a + b; }, 0) + gap * Math.max(0, blocks.length - 1);

        // Vertically centred between a top and bottom margin, shrunk to fit if needed.
        var top = 150, bottom = 190, avail = EXPORT_H - top - bottom;
        var scale = Math.min(1, avail / total);
        ctx.save();
        ctx.translate(EXPORT_CX, top + (avail - total * scale) / 2);
        ctx.scale(scale, scale);
        ctx.translate(-EXPORT_CX, 0);
        var y = 0;
        blocks.forEach(function (b, n) {
            drawExportBlock(ctx, b, y, true, imgs);
            y += heights[n] + gap;
        });
        ctx.restore();

        // Footer
        ctx.fillStyle = "#fff";
        ctx.globalAlpha = 0.6;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        exportFont(ctx, 30, 600);
        ctx.fillText(ellipsize(ctx, (wrappedData ? wrappedData.year + " Wrapped · " : "") + document.title, EXPORT_CW), EXPORT_CX, EXPORT_H - 90);
        ctx.globalAlpha = 1;
        return canvas;
    }

    function specImageUrls(spec) {
        var urls = [];
        spec.blocks.forEach(function (b) {
            if (b.type === "art" && b.url) urls.push(b.url);
            if (b.type === "list" && b.withArt) b.items.forEach(function (it) { if (it.art) urls.push(it.art); });
            if (b.type === "summary" && b.data.art) urls.push(b.data.art);
            if (b.type === "seasons") b.items.forEach(function (sn) { if (sn.art) urls.push(sn.art); });
        });
        return urls;
    }

    // Loads album art with CORS so it can go into the canvas. Art whose host
    // doesn't allow that is simply left out (a plain tile is drawn instead)
    // rather than making the whole image unsaveable.
    var exportImageCache = {};
    function loadExportImages(urls) {
        return Promise.all(urls.map(function (url) {
            if (url in exportImageCache) return Promise.resolve();
            return new Promise(function (resolve) {
                var img = new Image();
                img.crossOrigin = "anonymous";
                img.onload = function () { exportImageCache[url] = img; resolve(); };
                img.onerror = function () { exportImageCache[url] = null; resolve(); };
                img.src = url;
            });
        })).then(function () { return exportImageCache; });
    }

    function canvasToBlob(canvas) {
        return new Promise(function (resolve, reject) {
            try {
                canvas.toBlob(function (blob) { blob ? resolve(blob) : reject(new Error("empty")); }, "image/png");
            } catch (err) {
                reject(err); // tainted canvas
            }
        });
    }

    // Slides that can be saved (not screen-only ones), as indexes into wrappedSpecs.
    function exportableIndexes() {
        var list = [];
        wrappedSpecs.forEach(function (spec, i) { if (!spec.screenOnly) list.push(i); });
        return list;
    }

    function exportSlide(index) {
        var spec = wrappedSpecs[index];
        if (!spec || spec.screenOnly) return Promise.resolve();
        var number = exportableIndexes().indexOf(index) + 1;
        return loadExportImages(specImageUrls(spec))
            .then(function (imgs) {
                return canvasToBlob(renderExportCanvas(spec, imgs))
                    .catch(function () { return canvasToBlob(renderExportCanvas(spec, {})); });
            })
            .then(function (blob) {
                var url = URL.createObjectURL(blob);
                var a = document.createElement("a");
                a.href = url;
                a.download = "wrapped-" + (wrappedData ? wrappedData.year : "") + "-" + String(number).padStart(2, "0") + ".png";
                document.body.appendChild(a);
                a.click();
                a.remove();
                setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
            });
    }

    function setExportBusy(btn, label) {
        if (!wrappedExportEl) return;
        wrappedExportEl.querySelectorAll("button").forEach(function (b) { b.disabled = label !== null; });
        if (label !== null) btn.textContent = label;
    }

    function saveOne(evt) {
        var btn = evt.currentTarget;
        if (wrappedSaving || !wrappedSpecs.length) return;
        wrappedSaving = true;
        var original = btn.textContent;
        setExportBusy(btn, "Saving…");
        exportSlide(wrappedIndex).catch(function () {}).then(function () {
            wrappedSaving = false;
            setExportBusy(btn, null);
            btn.textContent = original;
        });
    }

    // One PNG per slide, a moment apart (browsers may ask once to allow
    // several downloads from this page).
    function saveAll(evt) {
        var btn = evt.currentTarget;
        if (wrappedSaving || !wrappedSpecs.length) return;
        wrappedSaving = true;
        var original = btn.textContent;
        var indexes = exportableIndexes();
        var n = 0;
        function next() {
            if (n >= indexes.length) {
                wrappedSaving = false;
                setExportBusy(btn, null);
                btn.textContent = original;
                return;
            }
            setExportBusy(btn, "Saving " + (n + 1) + "/" + indexes.length + "…");
            exportSlide(indexes[n]).catch(function () {}).then(function () {
                n++;
                setTimeout(next, 400);
            });
        }
        next();
    }

    // --- Loading / opening ---

    function loadWrapped(year) {
        var key = year ? String(year) : "default";
        if (wrappedCache[key]) {
            wrappedYear = wrappedCache[key].year;
            renderWrapped(wrappedCache[key]);
            return;
        }
        wrappedMessage("Wrapping up your year…");
        fetch("widgets.php?id=wrapped" + (year ? "&year=" + encodeURIComponent(year) : ""), { cache: "no-store" })
            .then(function (res) { return res.json(); })
            .then(function (payload) {
                if (!payload || !payload.ok) {
                    wrappedMessage("Couldn't load your Year in Review.");
                    return;
                }
                wrappedCache[key] = payload.data;
                wrappedCache[String(payload.data.year)] = payload.data;
                wrappedYear = payload.data.year;
                renderWrapped(payload.data);
            })
            .catch(function () {
                wrappedMessage("Couldn't load your Year in Review.");
            });
    }

    // The December banner opens the default (current) year; the year-round
    // card names a finished year with data-wrapped-year.
    function openWrapped(evt) {
        if (!wrappedOverlay) return;
        var asked = evt && evt.currentTarget ? Number(evt.currentTarget.getAttribute("data-wrapped-year")) || null : null;
        wrappedOverlay.hidden = false;
        document.body.classList.add("wrapped-open");
        if (wrappedSlides.length > 1 && wrappedYear !== null && (asked === null || asked === wrappedYear)) {
            showWrappedSlide(0);
        } else {
            loadWrapped(asked !== null ? asked : wrappedYear);
        }
    }

    function closeWrapped() {
        if (!wrappedOverlay || wrappedOverlay.hidden) return;
        stopPreview();
        wrappedOverlay.hidden = true;
        document.body.classList.remove("wrapped-open");
    }

    if (wrappedOverlay) {
        document.querySelectorAll("[data-wrapped-open]").forEach(function (btn) {
            btn.addEventListener("click", openWrapped);
        });
        wrappedOverlay.querySelector("[data-wrapped-close]").addEventListener("click", closeWrapped);
        wrappedOverlay.querySelector("[data-wrapped-prev]").addEventListener("click", function (evt) {
            evt.stopPropagation();
            showWrappedSlide(wrappedIndex - 1);
        });
        wrappedOverlay.querySelector("[data-wrapped-next]").addEventListener("click", function (evt) {
            evt.stopPropagation();
            showWrappedSlide(wrappedIndex + 1);
        });
        if (wrappedExportEl) {
            wrappedExportEl.querySelector("[data-wrapped-save-one]").addEventListener("click", saveOne);
            wrappedExportEl.querySelector("[data-wrapped-save-all]").addEventListener("click", saveAll);
        }

        // Tap anywhere on a slide: left third goes back, the rest goes forward.
        wrappedSlidesEl.addEventListener("click", function (evt) {
            if (evt.target.closest("select, label, button, a")) return;
            var rect = wrappedSlidesEl.getBoundingClientRect();
            showWrappedSlide(wrappedIndex + (evt.clientX - rect.left < rect.width / 3 ? -1 : 1));
        });

        var touchX = null;
        wrappedSlidesEl.addEventListener("touchstart", function (evt) {
            touchX = evt.touches[0].clientX;
        }, { passive: true });
        wrappedSlidesEl.addEventListener("touchend", function (evt) {
            if (touchX === null) return;
            var dx = evt.changedTouches[0].clientX - touchX;
            touchX = null;
            if (Math.abs(dx) > 50) {
                evt.preventDefault(); // a swipe, not a tap — don't also fire the click handler
                showWrappedSlide(wrappedIndex + (dx < 0 ? 1 : -1));
            }
        });

        document.addEventListener("keydown", function (evt) {
            if (wrappedOverlay.hidden) return;
            if (evt.target && evt.target.tagName === "SELECT") return;
            if (evt.key === "Escape") closeWrapped();
            else if (evt.key === "ArrowRight" || evt.key === " ") { evt.preventDefault(); showWrappedSlide(wrappedIndex + 1); }
            else if (evt.key === "ArrowLeft") { evt.preventDefault(); showWrappedSlide(wrappedIndex - 1); }
        });
    }

    // --- Hover-triggered "listen on Spotify / YouTube Music" on track rows ---
    // Lazy: looked up once per unique track on first hover, not for every
    // row up front, since most of the 16+ rows across both lists will never
    // be hovered in a given visit.

    var listenLinksCache = {};

    var LISTEN_ICON_SVG = {
        spotify: '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z"/></svg>',
        youtube: '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M12 0C5.376 0 0 5.376 0 12s5.376 12 12 12 12-5.376 12-12S18.624 0 12 0zm0 19.104c-3.924 0-7.104-3.18-7.104-7.104S8.076 4.896 12 4.896s7.104 3.18 7.104 7.104-3.18 7.104-7.104 7.104zm0-13.332c-3.432 0-6.228 2.796-6.228 6.228S8.568 18.228 12 18.228s6.228-2.796 6.228-6.228S15.432 5.772 12 5.772zM9.684 15.54V8.46L15.816 12l-6.132 3.54z"/></svg>',
        apple: '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M23.994 6.124a9.23 9.23 0 0 0-.24-2.19c-.317-1.31-1.062-2.31-2.18-3.043A5.022 5.022 0 0 0 19.952.17 9.077 9.077 0 0 0 18.14 0H5.86l-.126.002c-.517.005-1.03.038-1.539.133-1.172.219-2.19.72-3.02 1.567C.414 2.616-.01 3.638 0 4.906c0 .064.014.128.014.192v13.814c0 .157.004.315.012.472.027.59.095 1.175.27 1.744.42 1.37 1.302 2.335 2.63 2.912.57.248 1.168.37 1.788.44.44.05.882.058 1.325.058h12.374c.51 0 1.014-.034 1.516-.11 1.202-.182 2.24-.67 3.052-1.59.65-.738 1.014-1.606 1.154-2.566.07-.483.093-.97.096-1.457.002-.12.008-.24.008-.36V6.124zM12.14 15.63c-.054.957-.724 1.682-1.68 1.788-.986.11-1.853-.512-2.058-1.48-.172-.82.287-1.69 1.09-2.05.26-.117.534-.15.814-.15.047 0 .093.003.14.005l.004-7.015c0-.286.102-.414.38-.47 1.396-.283 2.79-.567 4.187-.848.336-.067.49.047.49.39v6.58c0 .61-.013 1.22.002 1.828.028 1.102-.804 1.973-1.835 1.983-.98.01-1.766-.606-1.985-1.56-.14-.606.04-1.146.47-1.57.33-.327.75-.49 1.21-.46.236.014.46.075.67.19v-5.26c-1.167.237-2.333.472-3.5.71v6.389z"/></svg>',
        amazon: '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/></svg>',
        video: '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="M10 15l5.19-3L10 9v6m11.56-7.83c.13.47.22 1.1.28 1.9.07.8.1 1.49.1 2.09L22 12c0 2.19-.16 3.8-.44 4.83-.25.9-.83 1.48-1.73 1.73-.47.13-1.33.22-2.65.28-1.3.07-2.49.1-3.59.1L12 19c-4.19 0-6.8-.16-7.83-.44-.9-.25-1.48-.83-1.73-1.73-.13-.47-.22-1.1-.28-1.9-.07-.8-.1-1.49-.1-2.09L2 12c0-2.19.16-3.8.44-4.83.25-.9.83-1.48 1.73-1.73.47-.13 1.33-.22 2.65-.28 1.3-.07 2.49-.1 3.59-.1L12 5c4.19 0 6.8.16 7.83.44.9.25 1.48.83 1.73 1.73z"/></svg>',
    };

    function buildHoverListenIcon(service, serviceName, linkData) {
        var a = document.createElement("a");
        a.className = "listen-icon listen-" + service;
        a.href = linkData.url;
        a.target = "_blank";
        a.rel = "noopener";
        a.title = (linkData.verified ? "Listen on " : "Search on ") + serviceName;
        a.innerHTML = LISTEN_ICON_SVG[service];
        return a;
    }

    function renderHoverListenLinks(container, links) {
        container.innerHTML = "";
        if (links.spotify && links.spotify.url) {
            container.appendChild(buildHoverListenIcon("spotify", "Spotify", links.spotify));
        }
        if (links.youtube && links.youtube.url) {
            container.appendChild(buildHoverListenIcon("youtube", "YouTube Music", links.youtube));
        }
        if (links.apple && links.apple.url) {
            container.appendChild(buildHoverListenIcon("apple", "Apple Music", links.apple));
        }
        if (links.amazon && links.amazon.url) {
            container.appendChild(buildHoverListenIcon("amazon", "Amazon Music", links.amazon));
        }
        if (links.video && links.video.url) {
            var videoIcon = buildHoverListenIcon("video", "YouTube", links.video);
            videoIcon.title = "Watch the music video on YouTube";
            container.appendChild(videoIcon);
        }
    }

    function loadHoverListenLinks(row) {
        var container = row.querySelector("[data-listen-links-hover], .listen-links-hover");
        if (!container || container.getAttribute("data-loaded")) {
            return;
        }

        var artist = row.getAttribute("data-artist") || "";
        var track = row.getAttribute("data-track") || "";
        if (!artist || !track) {
            return;
        }

        container.setAttribute("data-loaded", "1");

        var cacheKey = artist.toLowerCase() + "|" + track.toLowerCase();
        if (listenLinksCache[cacheKey]) {
            renderHoverListenLinks(container, listenLinksCache[cacheKey]);
            return;
        }

        fetch("listen_links.php?artist=" + encodeURIComponent(artist) + "&track=" + encodeURIComponent(track), { cache: "no-store" })
            .then(function (res) { return res.json(); })
            .then(function (payload) {
                if (payload && payload.ok) {
                    listenLinksCache[cacheKey] = payload.links;
                    renderHoverListenLinks(container, payload.links);
                } else {
                    container.removeAttribute("data-loaded");
                }
            })
            .catch(function () {
                container.removeAttribute("data-loaded");
            });
    }

    // Track rows, plus rows elsewhere that opt in with data-listen-row
    // (Forgotten Favourites) — those also load on tap, as phones don't hover.
    document.addEventListener("mouseover", function (evt) {
        var row = evt.target.closest && evt.target.closest(".track-row, [data-listen-row]");
        if (row) {
            loadHoverListenLinks(row);
        }
    });
    document.addEventListener("click", function (evt) {
        var row = evt.target.closest && evt.target.closest("[data-listen-row]");
        if (row) {
            loadHoverListenLinks(row);
        }
    });

    // --- Flip art tooltips downward when there's no room above them ---
    // The default (.art-tooltip's base CSS) opens upward, which suits
    // track rows since there's always a page's worth of room above them.
    // The now-playing hero and previously-played thumb sit right at the
    // top of the page though, so opening upward there would push the
    // tooltip above the viewport and clip it — checked dynamically rather
    // than assumed, since the tooltip's height varies with how much
    // insights data a track has (rank/first-scrobbled/recency lines).
    function positionArtTooltip(wrapper) {
        var tooltip = wrapper.querySelector(".art-tooltip");
        if (!tooltip) {
            return;
        }
        var wrapperTop = wrapper.getBoundingClientRect().top;
        var fitsAbove = wrapperTop - tooltip.offsetHeight - 20 >= 0;
        wrapper.classList.toggle("art-hover-below", !fitsAbove);

        // When flipped downward inside the now-playing hero, the tooltip
        // overflows past the card's own bottom edge, overlapping the
        // Favourite Tracks / Trending panel below. Both cards use
        // backdrop-filter, and Chromium has a confirmed compositing bug
        // where the panel's content bleeds through the tooltip wherever
        // they overlap, regardless of z-index — not something CSS stacking
        // order can fix. Briefly suppressing backdrop-filter on both sides
        // while the tooltip is shown avoids it without moving anything.
        setBlurSuppressed(!fitsAbove);
    }

    function setBlurSuppressed(suppressed) {
        var hero = document.querySelector(".now-playing");
        if (hero) {
            hero.classList.toggle("blur-suppressed", suppressed);
        }
        document.querySelectorAll(".panels .panel").forEach(function (panel) {
            panel.classList.toggle("blur-suppressed", suppressed);
        });
    }

    document.addEventListener("mouseover", function (evt) {
        var artHover = evt.target.closest && evt.target.closest(".art-hover");
        if (artHover) {
            positionArtTooltip(artHover);
            loadTooltipFilms(artHover);
        }
    });

    // --- "In films: ..." line on track art tooltips ---
    // Looked up lazily on first hover via films.php (MusicBrainz soundtrack
    // albums — see lib/FilmSoundtracks.php), same reasoning as the hover
    // listen links above. Artist/track are read from the tooltip's own
    // lines rather than data attributes, so the one handler covers the
    // hero, previously-played and every track-row tooltip, and picks up
    // the hero/previous tooltips' new track after a poll swaps it in.

    var filmsCache = {};

    function renderTooltipFilms(filmsEl, films) {
        filmsEl.textContent = films.length ? "In films: " + films.join(", ") : "";
        filmsEl.style.display = films.length ? "" : "none";
    }

    function loadTooltipFilms(wrapper) {
        var tooltip = wrapper.querySelector(".art-tooltip");
        var trackEl = tooltip && tooltip.querySelector(".art-tooltip-track");
        var artistEl = tooltip && tooltip.querySelector(".art-tooltip-artist");
        if (!trackEl || !artistEl) {
            return;
        }

        var track = trackEl.textContent.trim();
        var artist = artistEl.textContent.trim();
        if (!artist || !track) {
            return;
        }

        var filmsEl = tooltip.querySelector(".art-tooltip-films");
        if (!filmsEl) {
            filmsEl = el("div", "art-tooltip-films");
            filmsEl.style.display = "none";
            tooltip.appendChild(filmsEl);
        }

        var cacheKey = artist.toLowerCase() + "|" + track.toLowerCase();
        if (filmsEl.getAttribute("data-films-key") === cacheKey) {
            return;
        }
        filmsEl.setAttribute("data-films-key", cacheKey);

        if (filmsCache[cacheKey]) {
            renderTooltipFilms(filmsEl, filmsCache[cacheKey]);
            return;
        }
        renderTooltipFilms(filmsEl, []);

        fetch("films.php?artist=" + encodeURIComponent(artist) + "&track=" + encodeURIComponent(track), { cache: "no-store" })
            .then(function (res) { return res.json(); })
            .then(function (payload) {
                if (!payload || !payload.ok) {
                    filmsEl.removeAttribute("data-films-key");
                    return;
                }
                filmsCache[cacheKey] = payload.films;
                // The hero/previous tooltip may have moved on to another
                // track while this was in flight.
                if (filmsEl.getAttribute("data-films-key") === cacheKey) {
                    renderTooltipFilms(filmsEl, payload.films);
                    if (wrapper.matches(":hover")) {
                        positionArtTooltip(wrapper);
                    }
                }
            })
            .catch(function () {
                filmsEl.removeAttribute("data-films-key");
            });
    }

    // Server-rendered row thumbnails fall back to their letter placeholder
    // when the art 404s. Done here rather than with an inline onerror
    // attribute, which the Content-Security-Policy blocks. Images that
    // already failed before this script loaded are caught by the sweep.
    function showThumbFallback(img) {
        img.style.display = "none";
        var fallback = img.nextElementSibling;
        if (fallback && fallback.classList.contains("thumb-fallback")) {
            fallback.style.display = "";
        }
    }
    document.addEventListener("error", function (ev) {
        if (ev.target instanceof HTMLImageElement && ev.target.hasAttribute("data-thumb-img")) {
            showThumbFallback(ev.target);
        }
    }, true);
    document.querySelectorAll("img[data-thumb-img]").forEach(function (img) {
        if (img.complete && img.naturalWidth === 0) {
            showThumbFallback(img);
        }
    });

    var heroSection = document.querySelector(".now-playing");
    if (heroSection) {
        heroSection.addEventListener("mouseleave", function () {
            setBlurSuppressed(false);
        });
    }
})();
