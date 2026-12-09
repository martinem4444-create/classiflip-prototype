/* ClassiFlip real listings v1.22 — Supabase (marketplace-dev). Preview restored + multi-photo upload + post lands on View All + real rows marked LIVE LISTING + demo filler merged below real ads + step 5 Boost pinning + FCFS boost ordering (v1.9) + marketplace real boost button (v1.9) + package-default (v1.10) + dealer pages (v1.11) + dealer-choice gate (v1.12) + holder postNotice hide (v1.13) + v1.14 small-fix batch: fail message survives the modal reopen (was overwritten by the form updater) + business stats (v1.15): per-ad impressions/clicks recorded for the dashboard. + v1.17: mapRow passes created_at through for the marketplace fair-rotation ordering (Nov 8, 2026).
 * Step 4: new posts insert as status='pending' (approval gate — hidden from the public fetch until an admin approves) + admin email notification via the notify-admin-pending-ad Edge Function (no key in site code).
 * v1.21 (Nov 25, 2026): package-holder auto-approve — a seller holding an Active, unexpired package for the ad's category (dashboard label map, see pkgCategoryOf) with quota left inserts as status='active' instead and gets no admin email; the success UI says the ad is live. The step-4 guard trigger permits that one transition for matching package holders once cf-pkg-autoapprove-migration.sql has run (ships with this version).
 * v1.22 (Dec 8, 2026): marketplace boost modal matches the dashboard — Pay by card button (Stripe $2.99 Payment Link, reserve-first) + Interac label shortened and both buttons grow to fit two lines + buyer-facing Interac address hello@classiflip.com (was mm905media@gmail.com) + stale admin-email comment corrected.
 *
 * WHAT IT DOES:
 * - On page load, fetches listings with status 'active' (newest first)
 *   from Supabase and renders them through the page's EXISTING card
 *   markup: the page's own listings array is replaced in place and its
 *   own render() / renderFeatured() / renderHeroCarousel() run, so the
 *   grid, featured row and hero carousel all show the same rows.
 * - Preview restored (v1.2): the post form's submit is no longer
 *   intercepted, so every user gets the page's own preview modal
 *   first. For a logged-in user, clicking Post in the preview inserts
 *   one row into public.listings and refreshes the list. On failure
 *   the real error message is shown in the post modal's notice and
 *   the form is reopened with its values intact for retry — errors
 *   are never swallowed (a missing profile row, for example,
 *   surfaces as the database's foreign-key error, verbatim).
 * - Multi-photo upload (v1.7): when a logged-in user posts with picked
 *   photos, EVERY photo uploads to the listing-photos bucket and gets
 *   one row in listing_photos (position 0 = cover = the starred photo
 *   the picker moved to index 0). listings.photo_url still gets the
 *   cover URL, so cards and old queries keep working. Cap: 8 photos
 *   (the picker already caps at 8; the post flow enforces it with a
 *   clear message as a backstop). All-or-nothing: uploads happen
 *   before the listing insert, and any failure rolls back what was
 *   already created (uploaded objects removed, listing row deleted),
 *   so a failed post never leaves partial photos or orphaned rows.
 *   Requires the cf-multiphoto-migration.sql to have been run first;
 *   until then, photo fetches fail silently and ads render via
 *   photo_url exactly as before.
 *
 * - Step 5 Boost (v1.8): alongside the listings fetch, the public
 *   cf_effective_boosts() RPC returns listing_id + expires_at for
 *   Active boosts (no buyer, no payment data — privacy-safe for
 *   logged-out visitors). A row counts as boosted-effective ONLY
 *   when its boost is Active AND expires_at is in the future, so a
 *   stale listings.boosted flag alone can never pin an ad. The flag
 *   travels on each mapped row (boostedEffective) for the page's
 *   render() (pin-first sort) and renderFeatured() (boosted rows
 *   fill featured slots first), and for the detail view badge.
 *   If the RPC fails (step-5 SQL not run yet), the set is empty
 *   and the page renders exactly as before — no pins, no badges.
 *
 * - Dealer pages (v1.11): alongside the listings fetch, the public
 *   business_profiles table is read for the fetched sellers' ids, and
 *   window.__cfStorefronts marks which sellers have a public page.
 *   The page's card + detail templates show a "Visit dealer's page"
 *   button only for those sellers; private sellers never have rows
 *   (the migration's trigger enforces advertiser-only), so they get
 *   no button. If the read fails (migration not run yet), the set
 *   stays empty and the page renders exactly as before.
 *   Deep link: seller.html cards link back here as
 *   index.html?listing=<id>; maybeOpenDeepLink opens that ad's
 *   detail once its rows exist (real rows via openRealDetail, demo
 *   rows via the page's own openListingDetail).
 *
 * SAFETY / FALLBACK RULES:
 * - This file contains NO API key or secret. It only reuses
 *   window.CFAuth.client, which cf-auth.js already created. If that
 *   client is absent (key never pasted, library failed to load), this
 *   module does nothing at all and the page keeps its demo behaviour.
 * - If the listings fetch fails, or the table is empty, the existing
 *   demo listings are left exactly as they are (silent fallback).
 * - Logged-out users are untouched: their preview Post click keeps
 *   the page's original demo flow (local unshift). Only the preview
 *   Post click of a logged-in user is intercepted. The
 *   business-posting redirect (advertise.html) still happens in the
 *   page's own submit handler before any preview opens, with a
 *   defensive copy of the check in the interceptor. The one
 *   exception is package-default (v1.10): when
 *   window.__cfPkgDefault carries an orderId, both the page's
 *   submit handler and the interceptor let the post through instead
 *   of redirecting, because the poster already owns a package.
 *
 * KNOWN LIMITS (forced by the page's existing code, not this module):
 * - The page's card template hardcodes a SAMPLE tag and render()
 *   labels the count "prototype listings", so real rows rendered
 *   through it still carry that wording until index.html's template
 *   is edited in a later pass. After a fresh load this module
 *   relabels the count to "N live listings"; the next filter/search
 *   render reverts it to the page's wording.
 * - The page's click handlers coerce listing ids with Number(), so
 *   Save / Share / Boost / map-pin clicks on real rows (whose ids are
 *   UUID strings) are no-ops, and View-details would throw. This
 *   module therefore intercepts View-details clicks on non-numeric
 *   ids (capture phase, before the page's handler) and renders the
 *   detail view with the page's own galleryMarkup / safe /
 *   displayPrice / listingContactMarkup helpers instead of crashing.
 *   Save on real rows still cannot work from outside: render() reads
 *   the page's own saved Set, which only ever holds numbers.
 */

(function () {
  'use strict';

  /* Dealer pages (v1.11): seller ids with a public storefront.
     Filled by refreshListings from business_profiles; the page's
     card + detail templates read it. Empty until then, so no
     dealer buttons render before the first successful fetch. */
  window.__cfStorefronts = new Set();

  /* The page's own Supabase client, or null. Never a key of our own. */
  function getClient() {
    try {
      if (window.CFAuth && window.CFAuth.client) return window.CFAuth.client;
    } catch (e) {}
    return null;
  }

  /* Business stats (v1.15): record a view or click for a live
     listing. Fire-and-forget: never blocks the UI, never shows
     an error, never stores personal data — just the ad id, the
     event type, and the time. Impressions count once per browser
     session per ad (scrolling past twice doesn't double-count);
     clicks count every detail open. The seller's own views and
     clicks on their own ads are skipped at the call sites. */
  function recordListingEvent(listingId, type) {
    try {
      if (!listingId) return;
      if (type === 'impression') {
        var k = 'cf_imp_' + listingId;
        try { if (sessionStorage.getItem(k)) return; sessionStorage.setItem(k, '1'); } catch (e) {}
      }
      var c = getClient();
      if (!c) return;
      c.from('listing_events').insert({ listing_id: listingId, event_type: type }).then(function () {}, function () {});
    } catch (e) {}
  }

  /* Impression observer: watch marketplace grid cards; when a
     countable card scrolls at least halfway into view, record
     one impression and stop watching it. Called by the page's
     render() after every grid render (filters and pagination
     re-render, so re-observation is required — disconnect first
     so detached cards from the last render don't linger). */
  var __cfImpObserver = null;
  function observeListingImpressions() {
    try {
      if (typeof IntersectionObserver === 'undefined') return;
      if (!__cfImpObserver) {
        __cfImpObserver = new IntersectionObserver(function (entries) {
          entries.forEach(function (en) {
            if (!en.isIntersecting) return;
            var id = en.target.getAttribute('data-listing-id');
            __cfImpObserver.unobserve(en.target);
            if (id) recordListingEvent(id, 'impression');
          });
        }, { threshold: 0.5 });
      }
      __cfImpObserver.disconnect();
      var cards = document.querySelectorAll('.listing[data-listing-id]');
      for (var i = 0; i < cards.length; i++) __cfImpObserver.observe(cards[i]);
    } catch (e) {}
  }
  window.__cfObserveImpressions = observeListingImpressions;

  /* The page's own logged-in flag (set by cf-auth.js on sign-in). */
  function isLoggedIn() {
    try {
      return typeof loggedIn !== 'undefined' && !!loggedIn;
    } catch (e) {
      return false;
    }
  }

  /* Step 4 admin email (fire-and-forget): after a successful pending
     insert, ping the notify-admin-pending-ad Edge Function, which
     verifies the caller's Supabase JWT server-side and emails ONLY the
     fixed admin address (hello@classiflip.com) via Resend. No key lives
     in this file, and the browser never calls api.resend.com directly
     (Resend blocks browser calls; the repo is public). Email failure
     is silent by design — the ad is pending regardless. */
  function notifyAdminPendingAd(listing) {
    try {
      var client = getClient();
      if (!client) return;
      client.auth.getSession().then(function (s) {
        var token = s && s.data && s.data.session && s.data.session.access_token;
        if (!token) return;
        fetch('https://dbgmyvjaavpmernaxnav.functions.supabase.co/notify-admin-pending-ad', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
          body: JSON.stringify({ listing_id: listing.id, title: listing.title, category: listing.category, price: listing.price })
        }).catch(function () {});
      }).catch(function () {});
    } catch (e) {}
  }

  /* Data URL (canvas JPEG from the picker's pendingPhotos) -> Blob.
     Manual decode: no fetch dependency, works in every webview. */
  function dataUrlToBlob(dataUrl) {
    try {
      var parts = String(dataUrl).split(',');
      if (parts.length < 2) return null;
      var header = parts[0];
      var mime = 'image/jpeg';
      var mimeMatch = header.match(/data:([^;]+)/);
      if (mimeMatch) mime = mimeMatch[1];
      var binary;
      if (header.indexOf('base64') !== -1) {
        binary = atob(parts[1]);
      } else {
        binary = decodeURIComponent(parts[1]);
      }
      var len = binary.length;
      var bytes = new Uint8Array(len);
      for (var i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
      return new Blob([bytes], { type: mime });
    } catch (e) {
      return null;
    }
  }


  /* Thumbnails (Nov 13, 2026): every uploaded photo also gets a
     640x480 sibling object named <file>-t.jpg. Cards, the carousel
     and other small renders use the thumb; the detail gallery keeps
     the full-size original. Server-side image transforms are not
     enabled on this Supabase plan (403 FeatureNotEnabled), so thumbs
     are made in the browser at upload time. */
  function thumbUrlFor(url) {
    try {
      var u = String(url || '');
      if (u.indexOf('/listing-photos/') === -1) return url;
      if (/-t\.(jpe?g|png)$/i.test(u)) return url;
      return u.replace(/\.(jpe?g|png)$/i, '-t.$1');
    } catch (e) { return url; }
  }
  window.CFThumbUrl = thumbUrlFor;
  function thumbPathFor(path) {
    return String(path).replace(/\.(jpe?g|png)$/i, '-t.$1');
  }
  /* 1200x900 cropper data URL -> 640x480 JPEG blob (null on failure).
     Best-effort by design: a failed thumb never fails a post. */
  function makeThumbBlob(dataUrl) {
    return new Promise(function (resolve) {
      try {
        var img = new Image();
        img.onload = function () {
          try {
            var c = document.createElement('canvas');
            c.width = 640; c.height = 480;
            var ctx = c.getContext('2d');
            ctx.drawImage(img, 0, 0, 640, 480);
            if (c.toBlob) { c.toBlob(function (b) { resolve(b || null); }, 'image/jpeg', 0.8); }
            else { resolve(dataUrlToBlob(c.toDataURL('image/jpeg', 0.8))); }
          } catch (e) { resolve(null); }
        };
        img.onerror = function () { resolve(null); };
        img.src = dataUrl;
      } catch (e) { resolve(null); }
    });
  }
  /* Fallback: an <img> pointed at a thumb that does not exist (photos
     posted before thumbs) swaps ONCE to the full-size original.
     Capture phase because img error events do not bubble. */
  try {
    if (!window.__cfThumbFallback) {
      window.__cfThumbFallback = true;
      document.addEventListener('error', function (ev) {
        var t = ev && ev.target;
        if (!t || t.tagName !== 'IMG' || t.__cfFullTried) return;
        var s = t.getAttribute('src') || '';
        if (s.indexOf('/listing-photos/') === -1 || !/-t\.(jpe?g|png)$/i.test(s)) return;
        t.__cfFullTried = true;
        t.src = s.replace(/-t(\.(?:jpe?g|png))$/i, '$1');
      }, true);
    }
  } catch (e) {}

  /* Same category -> icon mapping the page's own collectAdForm uses,
     so a real row renders through the card template without a photo. */
  var ICON_MAP = {
    Cars: 'monitor', Clothes: 'chair', Computers: 'laptop',
    Electronics: 'phone', Home: 'chair', Rentals: 'apartment',
    Homes: 'house', Free: 'chair', Services: 'drill',
    Tools: 'drill', Sports: 'bike'
  };

  /* Database row -> the page's listing-item shape. A row's photo_url
     becomes the item's photo, so the page's own card markup (which
     shows x.photo when set, else the category icon) shows the real
     photo. Rows without photo_url keep photo '' and render exactly
     as before. photos is the full ordered photo list from
     listing_photos when available, else [photo_url] as a fallback —
     so single-photo ads (and ads posted before the multi-photo
     migration) render exactly as before. */
  /* boostedEffective travels on the mapped row for the page's
     render() / renderFeatured() / detail view (step 5, v1.8).
     boostedIds maps listing_id -> latest future expires_at ms.
     FCFS (v1.9): boostSort maps listing_id -> the listing's
     EARLIEST live boost { ms: activated_at ms, bst: BST number },
     which the page's render() / renderFeatured() sort the boosted
     block by (activation ASC, BST ASC). */
  function parseBstNum(ref) {
    if (!ref) return Number.MAX_SAFE_INTEGER;
    var m = String(ref).match(/(\d+)/);
    return m ? parseInt(m[1], 10) : Number.MAX_SAFE_INTEGER;
  }
  /* Tags (Oct 29, 2026): max 5 per ad, free for every ad — private
     or business, any category, no package gate. Input is a comma
     list; normalise to lowercase, strip a leading '#', drop empties
     and duplicates, cap at 5. Anything the DB check would reject
     never leaves the client. */
  function parseTags(raw) {
    var out = [];
    try {
      String(raw || '').split(',').forEach(function (t) {
        var s = String(t || '').trim().toLowerCase().replace(/^#+/, '').replace(/\s+/g, ' ').trim();
        if (!s || s.length > 30) return;
        if (!/^[a-z0-9][a-z0-9\- ]*$/.test(s)) return;
        if (out.indexOf(s) === -1) out.push(s);
      });
    } catch (e) { return []; }
    return out.slice(0, 5);
  }
  function tagsMarkup(x) {
    var tags = (x && x.tags) || [];
    if (!tags.length) return '';
    return '<div style="display:flex;gap:6px;flex-wrap:wrap;margin:10px 0">' + tags.map(function (t) {
      return '<button type="button" data-cf-tag="' + escAttr(t) + '" style="border:1px solid var(--line);background:var(--surface);color:var(--ink);border-radius:999px;padding:4px 10px;font-size:13px;cursor:pointer">#' + safe(t) + '</button>';
    }).join('') + '</div>';
  }
  function mapRow(r, photosById, boostedIds, boostSort) {
    var price = Number(r.price);
    if (isNaN(price)) price = 0;
    /* Category aliases (Nov 15, 2026): the dashboard post form
       saves its own category names; the marketplace chips,
       icons and displayPrice speak the marketplace names.
       Normalize at load so a dashboard-posted ad files under
       the right chip — most importantly Free Stuff -> Free,
       which also makes its price render FREE instead of $0. */
    var CAT_ALIAS = { 'Free Stuff': 'Free', 'Fashion': 'Clothes', 'Home & Garden': 'Home', 'Sports & Outdoors': 'Sports' };
    var rowCat = CAT_ALIAS[r.category] || r.category;
    var photos = (photosById && photosById[r.id]) || (r.photo_url ? [r.photo_url] : []);
    var sp = parseSpecs(r.specs);
    return {
      id: r.id,
      title: r.title || '',
      price: price,
      category: rowCat || 'General',
      condition: r.condition || ((rowCat === 'Cars' && sp.vehicle_type) ? (CAR_LABELS.vehicle_type[sp.vehicle_type] || 'Good') : 'Good'),
      specs: sp,
      carSearch: carSearchOf(sp),
      homeSearch: homeSearchOf(sp),
      location: r.location || 'Mississauga, ON',
      address_text: r.address_text || '',
      latitude: (r.latitude != null ? Number(r.latitude) : null),
      longitude: (r.longitude != null ? Number(r.longitude) : null),
      show_area_only: !!r.show_area_only,
      desc: r.description || '',
      icon: ICON_MAP[rowCat] || 'laptop',
      tags: Array.isArray(r.tags) ? r.tags.slice(0, 5) : [],
      photo: r.photo_url || '',
      photos: photos,
      verified: false,
      live: true,
      seller_id: r.seller_id || null,
      created_at: r.created_at || null,
      boostedEffective: !!(boostedIds && boostedIds[r.id]),
      boostExpires: (boostedIds && boostedIds[r.id]) || null,
      boostActivatedMs: (boostSort && boostSort[r.id]) ? boostSort[r.id].ms : null,
      bstNum: (boostSort && boostSort[r.id]) ? boostSort[r.id].bst : null,
      /* Reskin v1 (Nov 25, 2026): previous price before the most recent
         drop (listings.prev_price, maintained by a BEFORE UPDATE
         trigger). The card renderer turns it into the orange
         %-drop badge; null whenever there is no live drop. */
      prevPrice: (r.prev_price != null && !isNaN(Number(r.prev_price))) ? Number(r.prev_price) : null
    };
  }

  /* SITE PAUSE SWITCH (v1.17, admin-only): one row in site_settings.
     Browsing stays open for everyone; non-admins cannot post, boost,
     or reserve while paused. Admins can still post/test. Until the
     pause SQL runs, a missing table means "not paused" — the site
     works exactly as before. */
  async function readSitePause(client) {
    try {
      var r = await client.from('site_settings').select('paused,paused_note').eq('id', 1).maybeSingle();
      if (r && !r.error && r.data) return { paused: !!r.data.paused, note: r.data.paused_note || 'Site is under maintenance — posting ads is disabled at the moment. Feel free to browse.' };
    } catch (e) {}
    return { paused: false, note: '' };
  }
  async function isPausedForNonAdmin(client, user) {
    var s = await readSitePause(client);
    if (!s.paused) return null;
    try {
      var pr = await client.from('profiles').select('is_admin').eq('id', user.id).maybeSingle();
      if (pr && !pr.error && pr.data && pr.data.is_admin) return null;
    } catch (e) {}
    return s;
  }
  function showPauseBanner(note, isAdmin) {
    if (document.getElementById('cfPauseBanner')) return;
    var main = document.querySelector('main') || document.body;
    var d = document.createElement('div');
    d.id = 'cfPauseBanner';
    d.className = 'notice';
    d.style.cssText = 'margin:16px 0;border-color:var(--orange);font-weight:700';
    d.textContent = (isAdmin ? 'ADMIN — site is paused, you can still post. Visitors see: ' : '') + note;
    if (main.firstChild) main.insertBefore(d, main.firstChild); else main.appendChild(d);
  }
  async function refreshPauseBanner() {
    try {
      var client = getClient(); if (!client) return;
      var s = await readSitePause(client);
      window.__cfSitePaused = s.paused;
      var old = document.getElementById('cfPauseBanner');
      if (!s.paused) { if (old) old.remove(); return; }
      var isAdmin = false;
      try { var u = await client.auth.getUser(); var uid = u && u.data && u.data.user && u.data.user.id; if (uid) { var pr = await client.from('profiles').select('is_admin').eq('id', uid).maybeSingle(); isAdmin = !!(pr && !pr.error && pr.data && pr.data.is_admin); } } catch (e) {}
      if (!old) showPauseBanner(s.note, isAdmin);
    } catch (e) {}
  }

  /* Reskin v1 (Nov 25, 2026): "Just flipped" ticker. Populates the
     #cfTicker strip (index.html, under the hero) with the newest
     active listings from the fetch that just succeeded — rows arrive
     ordered created_at DESC, so the first 10 ARE the newest; no
     extra query. The track content is duplicated once so the CSS
     tick animation (translateX 0 -> -50%) loops seamlessly; it
     pauses on hover and is disabled under prefers-reduced-motion
     (CSS lives in the index.html reskin style block). No listings
     (or no strip on the page) = the strip stays hidden. */
  function renderTicker(rows) {
    var strip = document.getElementById('cfTicker');
    if (!strip) return;
    var esc = function (s) {
      return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    };
    var items = (rows || []).filter(function (r) { return r && r.title; }).slice(0, 10);
    if (!items.length) { strip.hidden = true; return; }
    var html = items.map(function (r) {
      var priceTxt;
      if (typeof displayPrice === 'function') { try { priceTxt = displayPrice(r); } catch (e) { priceTxt = ''; } }
      if (!priceTxt) { var p = Number(r.price); priceTxt = p > 0 ? ('$' + (p % 1 ? p.toFixed(2) : String(p))) : 'FREE'; }
      var city = String(r.location || '').split(',')[0].trim();
      return '<span class="cf-tick-item">' + esc(r.title) + ' \u00b7 ' + esc(priceTxt) + (city ? ' \u00b7 ' + esc(city) : '') + '</span>';
    }).join('');
    strip.innerHTML = '<span class="cf-tick-label">JUST FLIPPED</span>' +
      '<div class="cf-tick-viewport"><div class="cf-tick-track" style="animation-duration:' + Math.max(20, items.length * 4) + 's">' + html + html + '</div></div>';
    strip.hidden = false;
  }

  /* Fetch active listings, newest first. Returns true only when the
     page was actually switched to database rows; false means "leave
     the demo listings exactly as they are". */
  async function refreshListings() {
    var client = getClient();
    if (!client) return false;
    /* v1.18 (Nov 11, 2026): hero carousel painted late — Martin timed
       the first slide at 1s+. The old chain ran getUser, the listings
       query, the photos query and the boosts RPC strictly one after
       another. The boosts RPC depends on none of them, so it now
       fires HERE, in parallel with everything else, and is only
       awaited where its result is consumed below. getUser likewise
       no longer blocks the listings query: it resolves into
       window.__cfMyId whenever it lands, exactly as render() gates
       on it. Behaviour is otherwise identical. */
    var boostsPromise = null;
    try { boostsPromise = Promise.resolve(client.rpc('cf_effective_boosts')).catch(function () { return null; }); }
    catch (e) { boostsPromise = null; }
    /* Marketplace real boost button (v1.9): the signed-in owner id,
       so the page's render() can gate the real Boost button on own
       listings. getUser() resolves the stored session even when the
       page's loggedIn flag has not flipped yet. */
    try {
      Promise.resolve(client.auth.getUser()).then(function (uRes) {
        window.__cfMyId = (uRes && uRes.data && uRes.data.user) ? uRes.data.user.id : null;
      }).catch(function () { window.__cfMyId = null; });
    } catch (e) { window.__cfMyId = null; }
    try { refreshPauseBanner(); } catch (e2) {}
    try {
      var res = await client
        .from('listings')
        .select('id,title,description,price,prev_price,category,condition,location,status,boosted,photo_url,created_at,seller_id,tags,specs,address_text,latitude,longitude,show_area_only')
        .eq('status', 'active')
        .order('created_at', { ascending: false });
      if (res.error) {
        /* Cars fields v1: listings.specs exists only after Martin
           pastes the migration. Retry spec-less so the marketplace
           NEVER breaks before the SQL lands — rows just have no
           specs and render exactly as before. */
        try { console.warn('[ClassiFlip] listings.specs read failed - retrying without specs (Cars migration not pasted yet).'); } catch (e) {}
        res = await client
          .from('listings')
          .select('id,title,description,price,prev_price,category,condition,location,status,boosted,photo_url,created_at,seller_id,tags')
          .eq('status', 'active')
          .order('created_at', { ascending: false });
        if (res.error) {
          /* Reskin v1 (Nov 25, 2026): prev_price exists only after the
             cf-prev-price migration. Retry once more with the original
             spec-less, prev_price-less select so the marketplace NEVER
             breaks before that SQL lands — rows just carry no
             prevPrice and price-drop badges stay hidden. */
          res = await client
            .from('listings')
            .select('id,title,description,price,category,condition,location,status,boosted,photo_url,created_at,seller_id,tags')
            .eq('status', 'active')
            .order('created_at', { ascending: false });
        }
      }
      if (res.error || !res.data || !res.data.length) return false;
      /* Multi-photo (v1.7): one extra read for every fetched ad's
         photos, ordered by position. v1.19 (Nov 11, 2026): this read
         no longer BLOCKS the first paint — Martin still timed a
         carousel delay after v1.18 because the whole chain (photos
         read + storefront read) had to finish before any slide
         existed. Card and carousel covers all come from photo_url,
         which is exactly the position-0 photo (mapRow: photo =
         r.photo_url; gallery falls back to [photo_url]), so rows
         now paint from the listings query alone and the photos read
         runs in the background, filling each row's gallery (row
         .photos) when it lands. Detail views opened after it lands
         see the full gallery, exactly as before; one opened in the
         first fraction of a second shows the cover only until the
         next refresh. If this read fails, galleries simply stay
         [photo_url] — the page works exactly as before. */
      var photosPromise = null;
      try {
        var ids = res.data.map(function (r) { return r.id; });
        photosPromise = Promise.resolve(client.from('listing_photos')
          .select('listing_id,photo_url,position')
          .in('listing_id', ids).order('position', { ascending: true })).catch(function () { return null; });
      } catch (e) { photosPromise = null; }
      /* Step 5 Boost (v1.8): effective-boost set from the public RPC.
         Render-time enforcement lives here: only Active rows with
         expires_at in the future count, and the latest expiry wins
         per listing (re-boost extends). If the RPC fails (step-5
         SQL not run yet), boostedIds stays empty and nothing pins
         — the page works exactly as before. */
      var boostedIds = {};
      var boostSort = {};
      try {
        var br = boostsPromise ? await boostsPromise : await client.rpc('cf_effective_boosts');
        if (br && !br.error && br.data) {
          var nowMs = Date.now();
          br.data.forEach(function (b) {
            if (!b.listing_id || !b.expires_at) return;
            var ms = new Date(b.expires_at).getTime();
            if (!(ms > nowMs)) return;
            if (!boostedIds[b.listing_id] || ms > boostedIds[b.listing_id]) boostedIds[b.listing_id] = ms;
            /* FCFS (v1.9): this listing's queue position is its
               EARLIEST live boost — activation ASC, BST number
               breaking same-timestamp ties. A listing with several
               live boosts keeps its first place (re-boost extends,
               it never jumps the queue). Pre-FCFS-SQL rows carry no
               activated_at/payment_ref and tie at (0, MAX): stable
               order, pins and badges still work until the FCFS
               migration runs. */
            var actMs = b.activated_at ? new Date(b.activated_at).getTime() : 0;
            if (isNaN(actMs)) actMs = 0;
            var bstNum = parseBstNum(b.payment_ref);
            var prev = boostSort[b.listing_id];
            if (!prev || actMs < prev.ms || (actMs === prev.ms && bstNum < prev.bst)) {
              boostSort[b.listing_id] = { ms: actMs, bst: bstNum };
            }
          });
        }
      } catch (e) { boostedIds = {}; boostSort = {}; }
      var rows = res.data.map(function (r) { return mapRow(r, null, boostedIds, boostSort); });
      /* Dealer pages (v1.11): which fetched sellers have a public
         storefront? business_profiles is publicly readable by
         policy, so this works logged-out too. A seller with no row
         gets no dealer button — private sellers never have rows
         (the migration's trigger enforces advertiser-only). If the
         query fails (migration not run yet), the set stays empty
         and the page renders exactly as before. */
      /* v1.19: fired, not awaited — the dealer buttons this feeds are
         a grid detail, not worth delaying first paint for. When the
         read lands and actually adds storefronts, the grid re-renders
         once so the buttons appear (same pattern as the photos fill
         below). */
      var storefrontsPromise = null;
      try {
        var sellerIds = [];
        res.data.forEach(function (r) {
          if (r.seller_id && sellerIds.indexOf(r.seller_id) === -1) sellerIds.push(r.seller_id);
        });
        if (sellerIds.length) {
          storefrontsPromise = Promise.resolve(client.from('business_profiles').select('id').in('id', sellerIds)).catch(function () { return null; });
        }
      } catch (e) { storefrontsPromise = null; }
      // v1.16 (Nov 6, 2026): demo merge RETIRED. The v1.5 behaviour
      // (snapshot the page's prototype samples and re-append them
      // below the real ads) made the marketplace flash demo ads on
      // every refresh and kept fake filler parked under the real
      // listings. Martin caught it on refresh. index.html now ships
      // with an empty listings array and real rows stand alone.
      listings.length = 0;
      rows.forEach(function (r) { listings.push(r); });
      if (typeof render === 'function') render();
      if (typeof renderFeatured === 'function') renderFeatured();
      if (typeof renderHeroCarousel === 'function') renderHeroCarousel();
      try { renderTicker(rows); } catch (e) {}
      var rn = document.getElementById('resultsNote');
      if (rn) rn.textContent = rows.length + (rows.length === 1 ? ' live listing' : ' live listings');
      try { maybeOpenDeepLink(); } catch (e) {}
      /* v1.19 background fills: when the photos read lands, swap each
         painted row's gallery for the full listing_photos set — no
         re-render, covers never come from .photos, so nothing on
         screen moves. When the storefront read lands with new ids,
         re-render once so dealer buttons appear. */
      if (photosPromise) {
        photosPromise.then(function (ph) {
          if (!ph || ph.error || !ph.data) return;
          var byId = {};
          ph.data.forEach(function (p) {
            if (!byId[p.listing_id]) byId[p.listing_id] = [];
            if (p.photo_url) byId[p.listing_id].push(p.photo_url);
          });
          rows.forEach(function (row) { if (byId[row.id]) row.photos = byId[row.id]; });
        }).catch(function () {});
      }
      if (storefrontsPromise) {
        storefrontsPromise.then(function (sp) {
          if (!sp || sp.error || !sp.data || !sp.data.length) return;
          var before = window.__cfStorefronts ? window.__cfStorefronts.size : 0;
          if (!window.__cfStorefronts) window.__cfStorefronts = new Set();
          sp.data.forEach(function (b) { window.__cfStorefronts.add(String(b.id)); });
          if (window.__cfStorefronts.size !== before && typeof render === 'function') render();
        }).catch(function () {});
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  /* Real post: insert one row, then refresh. On failure the real
     error is shown and the user is returned to the post form with
     their values intact for retry: the preview modal closes, the
     post modal reopens, and the message lands in the post modal's
     notice. Nothing is reset and no row is inserted on failure. */
  async function postAd() {
    var noticeEl = document.getElementById('postNotice');
    function fail(msg) {
      if (noticeEl) noticeEl.textContent = msg;
      /* Return the user to the form they just previewed, values
         intact (this function never resets on failure). If the modal
         helpers are missing, pin the message to the top of the
         preview instead so it is still visible. */
      var reopened = false;
      try {
        if (typeof closeModals === 'function' && typeof openModal === 'function') {
          closeModals();
          openModal('postModal');
          /* v1.14: the form updater runs synchronously on modal open
             and overwrites the notice text (and hides it for package
             holders) — re-apply the error AFTER the reopen so the
             user actually sees it. */
          if (noticeEl) { noticeEl.textContent = msg; noticeEl.style.display = ''; }
          reopened = true;
        }
      } catch (e) {}
      if (!reopened) {
        try {
          var db = document.getElementById('detailBody');
          if (db) {
            var warn = document.createElement('div');
            warn.className = 'notice';
            warn.textContent = msg;
            db.insertBefore(warn, db.firstChild);
          }
        } catch (e2) {}
      }
    }
    try {
      var client = getClient();
      if (!client) {
        fail('Could not post your ad: not connected. Please reload the page and try again.');
        return;
      }
      var userRes = await client.auth.getUser();
      var user = userRes && userRes.data && userRes.data.user;
      if (!user) {
        fail('Could not post your ad: you are not signed in. Please log in again.');
        return;
      }
      var pauseCheck = await isPausedForNonAdmin(client, user);
      if (pauseCheck) { fail(pauseCheck.note); return; }
      var title = document.getElementById('adTitle').value.trim();
      var price = Number(document.getElementById('adPrice').value);
      if (!title) {
        fail('Enter a title for your ad.');
        return;
      }
      if (isNaN(price)) price = 0;
      /* Cars fields v1: collect + validate the structured specs
         BEFORE any upload, so a bad car post fails with the form
         intact and no orphaned photos in storage. */
      var carCategory = document.getElementById('adCategory').value;
      var carSpecs = null;
      if (carCategory === 'Cars') {
        carSpecs = collectCarSpecs();
        var carErr = validateCarSpecs(carSpecs);
        if (carErr) { fail(carErr); return; }
      }
      var homeSpecs = null;
      if (carCategory === 'Homes' || carCategory === 'Rentals') {
        homeSpecs = collectHomeSpecs();
        var homeErr = validateHomeSpecs(homeSpecs, carCategory);
        if (homeErr) { fail(homeErr); return; }
      }
      var svcSpecs = null;
      if (carCategory === 'Services') {
        svcSpecs = collectSvcSpecs();
      }
      /* Boost-at-post (v1.12): the Cars form's private-seller option
         is now Boost $2.99 (replacing the stale '$5 bump to top',
         which bought nothing — the real path never read the plan).
         Read BEFORE any reset below. The option only exists on the
         Cars form; package holders never see the dropdown, so they
         reach this only if a value lingered — a paid boost on top
         of a package post is coherent, not contradictory. The boost
         is reserved only AFTER the listing insert succeeds, and the
         live-listing gate in canRealBoost deliberately does NOT
         apply here: this is a pending ad, and the Pending boost
         waits for admin activation (7 days from activation),
         ideally when the ad is approved. */
      var wantBoost = false, boostCode = null, boostErr = null;
      try {
        var _planEl = document.getElementById('carPostingPlan');
        var _catEl = document.getElementById('adCategory');
        wantBoost = !!(_planEl && _catEl && _catEl.value === 'Cars' && _planEl.value === 'boost');
      } catch (e) {}
      /* Multi-photo (v1.7): pendingPhotos[0] is the cover photo — the
         picker moves a starred photo to index 0. EVERY picked photo
         uploads to the listing-photos bucket, in picker order, BEFORE
         the listing insert, so a failed upload stops the post (real
         error shown, form kept) instead of posting photo-less or
         partial by accident. Caps by category (Cars 20, Homes 40,
         everything else 8) — the picker already caps, this is the
         backstop with a clear message. */
      var _capEl = document.getElementById('adCategory');
      var MAX_PHOTOS = (_capEl && _capEl.value === 'Cars') ? 20 : (_capEl && _capEl.value === 'Homes') ? 40 : 8;
      var picked = [];
      try {
        if (typeof pendingPhotos !== 'undefined' && pendingPhotos.length) picked = pendingPhotos.slice();
      } catch (e) {}
      if (picked.length > MAX_PHOTOS) {
        fail('You can add up to ' + MAX_PHOTOS + ' photos per ad — please remove ' + (picked.length - MAX_PHOTOS) + ' and try again.');
        return;
      }
      var uploaded = []; /* [{ path, url }] in picker order (0 = cover) */
      var thumbPaths = []; /* -t.jpg siblings; same rollback fate as uploaded */
      try {
        for (var pi = 0; pi < picked.length; pi++) {
          var blob = dataUrlToBlob(picked[pi]);
          if (!blob) throw new Error('Could not read photo ' + (pi + 1) + '. Please pick it again.');
          var photoPath = user.id + '/' + Date.now() + '-' + pi + '.jpg';
          var up = await client.storage.from('listing-photos').upload(photoPath, blob, { contentType: 'image/jpeg', upsert: false });
          if (up.error) throw up.error;
          var pub = client.storage.from('listing-photos').getPublicUrl(photoPath);
          var purl = pub && pub.data && pub.data.publicUrl ? pub.data.publicUrl : null;
          if (!purl) throw new Error('Could not get a public link for photo ' + (pi + 1) + '.');
          uploaded.push({ path: photoPath, url: purl });
          /* Thumbnail sibling (best-effort; never fails the post). */
          try {
            var tBlob = await makeThumbBlob(picked[pi]);
            if (tBlob) {
              var tPath = thumbPathFor(photoPath);
              var tup = await client.storage.from('listing-photos').upload(tPath, tBlob, { contentType: 'image/jpeg', upsert: false });
              if (!tup.error) thumbPaths.push(tPath);
            }
          } catch (te) {}
        }
      } catch (upErr) {
        /* Roll back any objects already uploaded, then surface the
           real error through the outer catch (form kept for retry). */
        try {
          if (uploaded.length) await client.storage.from('listing-photos').remove(uploaded.map(function (u) { return u.path; }).concat(thumbPaths));
        } catch (e) {}
        throw upErr;
      }
      /* Cover URL for backward compat: cards and old queries read
         photo_url, so it still gets the cover even though every
         photo also gets a listing_photos row below. */
      var photoUrl = uploaded.length ? uploaded[0].url : null;
      var newRow = {
        seller_id: user.id,
        title: title,
        description: document.getElementById('adDescription').value.trim(),
        price: price,
        category: document.getElementById('adCategory').value,
        location: document.getElementById('adLocation').value.trim() || 'Mississauga, ON',
        /* Step 4 approval gate: pending, NOT active. The public fetch
           reads only status='active' rows (and the seller's own rows),
           so a pending ad stays hidden until an admin approves it.
           The package-holder check right before the insert flips
           this to 'active' when the seller's package covers the
           category (v1.21). */
        status: 'pending'
      };
      if (photoUrl) newRow.photo_url = photoUrl;
      /* Cars: the generic Condition select is hidden for Cars (spec
         section 1.5) — the key stays out of the row and the vehicle
         type carries the meaning. Every other category keeps the
         select value exactly as before. Specs ride in the same row. */
      if (carCategory !== 'Cars' && carCategory !== 'Homes' && carCategory !== 'Rentals') newRow.condition = document.getElementById('adCondition').value;
      if (carSpecs) newRow.specs = carSpecs;
      if (homeSpecs) newRow.specs = homeSpecs;
      if (svcSpecs) newRow.specs = svcSpecs;
      /* Tags (Oct 29): free, max 5, any seller. Omit when empty so
         pre-migration rows (no tags column yet) still insert. */
      /* Photon address (Nov 22, 2026): Homes & Rentals only. The
         columns ride only when the seller picked a suggestion
         (window.__cfAddrPick, set by the Photon wiring at the bottom
         of this file); show_area_only always rides for these two
         categories. The graceful retry after the insert strips all
         four if the migration has not been pasted yet. */
      try {
        if (newRow.category === 'Homes' || newRow.category === 'Rentals') {
          var _aoEl = document.getElementById('adAreaOnly');
          newRow.show_area_only = !!(_aoEl && _aoEl.checked);
          var _pk2 = window.__cfAddrPick;
          if (_pk2 && _pk2.text) { newRow.address_text = _pk2.text; newRow.latitude = _pk2.lat; newRow.longitude = _pk2.lng; }
        }
      } catch (e) {}
      try {
        var _tagsEl = document.getElementById('adTags');
        var _tags = _tagsEl ? parseTags(_tagsEl.value) : [];
        if (_tags.length) newRow.tags = _tags;
      } catch (e) {}
      /* Package-default (v1.10): attach the defaulted order when one
         is active for this category (the form refresh validated it —
         the quota read proving the order_id column exists). A stale
         or absent state posts exactly as before, without order_id. */
      try {
        var pd = window.__cfPkgDefault;
        if (pd && pd.orderId && pd.category === newRow.category) newRow.order_id = pd.orderId;
      } catch (e) {}
      /* Package-holder auto-approve (v1.21, Nov 25, 2026 — Martin's
         ruling: package holders post straight to live). When the
         seller holds an Active, unexpired package whose category —
         per pkgCategoryOf (the dashboard's label map) — matches this
         ad's category, AND that package still has quota (the same
         order_id count pkgRefresh runs), the row inserts as
         'active' instead of 'pending'. pkgFetchOrders is the same
         orders read the form default uses (Active + expires_at in
         the future, newest first). The step-4 guard trigger allows
         exactly this transition for matching package holders once
         cf-pkg-autoapprove-migration.sql has run — this file ships
         with that migration. Any check failure or no-match leaves
         the ad pending, exactly as today. Categories with no
         packages (Clothes, Computers, Electronics, Home, Sports,
         Tools, Free) can never match a label, so they always queue. */
      var pkgAutoApproved = false;
      try {
        var myOrders = await pkgFetchOrders(client, user.id);
        var matchOrder = null;
        for (var moi = 0; moi < myOrders.length; moi++) {
          if (pkgCategoryOf(myOrders[moi].package) === newRow.category) { matchOrder = myOrders[moi]; break; }
        }
        if (matchOrder) {
          var mLimit = pkgQuotaOf(matchOrder.package);
          if (mLimit === Infinity) {
            pkgAutoApproved = true;
          } else {
            var mCnt = await client.from('listings')
              .select('id', { count: 'exact', head: true })
              .eq('order_id', matchOrder.id)
              .in('status', ['active', 'pending']);
            if (mCnt.error) throw mCnt.error;
            pkgAutoApproved = (typeof mCnt.count === 'number' && mCnt.count < mLimit);
          }
        }
      } catch (e) { pkgAutoApproved = false; }
      if (pkgAutoApproved) newRow.status = 'active';
      var ins = await client.from('listings').insert([newRow]).select().single();
      if (ins.error && newRow.specs && /specs/i.test(ins.error.message || '')) {
        /* Specs column missing (Cars migration not pasted yet):
           retry without specs — a post must never hard-fail on the
           new column (same graceful pattern as tags). */
        try { console.warn('[ClassiFlip] listings.specs insert failed - posting without specs. Paste the Cars fields migration to store car details.'); } catch (e) {}
        delete newRow.specs;
        ins = await client.from('listings').insert([newRow]).select().single();
      }
      if (ins.error && (newRow.address_text !== undefined || newRow.show_area_only !== undefined) && /address_text|latitude|longitude|show_area_only/i.test(ins.error.message || '')) {
        /* Photon columns missing (migration not pasted yet): retry
           without them - a post must never hard-fail on new columns. */
        try { console.warn('[ClassiFlip] listings address columns insert failed - posting without address. Paste the Photon migration to store addresses.'); } catch (e) {}
        delete newRow.address_text; delete newRow.latitude; delete newRow.longitude; delete newRow.show_area_only;
        ins = await client.from('listings').insert([newRow]).select().single();
      }
      if (ins.error && carSpecs && !('condition' in newRow) && /condition/i.test(ins.error.message || '')) {
        /* If condition turns out to be NOT NULL with no default,
           fall back to the vehicle-type label so the post lands. */
        newRow.condition = carSpecs.vehicle_type === 'new' ? 'New' : (carSpecs.vehicle_type === 'certified' ? 'Certified pre-owned' : 'Used');
        ins = await client.from('listings').insert([newRow]).select().single();
      }
      if (ins.error || !ins.data || !ins.data.id) {
        /* Listing insert failed after uploads: remove the objects so
           no orphaned storage is left behind. */
        try {
          if (uploaded.length) await client.storage.from('listing-photos').remove(uploaded.map(function (u) { return u.path; }).concat(thumbPaths));
        } catch (e) {}
        if (ins.error) throw ins.error;
        throw new Error('Could not create your ad. Please try again.');
      }
      /* Photo rows (one per picked photo, position = picker order).
         If this fails, roll the whole post back: delete the listing
         (CASCADE removes any photo rows already written) + remove
         the uploaded objects — no partial post ever survives. */
      if (uploaded.length) {
        var photoRows = uploaded.map(function (u, idx) {
          return { listing_id: ins.data.id, photo_url: u.url, position: idx };
        });
        var phIns = await client.from('listing_photos').insert(photoRows);
        if (phIns.error) {
          try { await client.from('listings').delete().eq('id', ins.data.id); } catch (e) {}
          try { await client.storage.from('listing-photos').remove(uploaded.map(function (u) { return u.path; }).concat(thumbPaths)); } catch (e) {}
          throw phIns.error;
        }
      }
      /* A package-holder ad (v1.21) was already inserted active —
         it skips the safety net entirely. Otherwise the auto-
         moderation safety net (cf-auto-moderate.js v1, OFF by
         default) gets its chance: if the switch is on and this is a
         clean trusted-seller ad, flip it to active now; otherwise
         it stays pending and the admin email below fires exactly as
         before. A failed check or update always leaves the ad
         pending — never live. */
      var autoApproved = pkgAutoApproved;
      try {
        if (!autoApproved && window.CFAutoMod && typeof window.CFAutoMod.tryAutoApprove === 'function') {
          autoApproved = await window.CFAutoMod.tryAutoApprove(client, user, ins.data.id, {
            title: title,
            description: document.getElementById('adDescription').value.trim(),
            category: newRow.category, price: price, photo_url: photoUrl
          });
        }
      } catch (e) { if (!pkgAutoApproved) autoApproved = false; }
      /* Admin email: fire-and-forget, never blocks the post flow.
         Skipped for auto-approved ads — there is nothing pending. */
      try {
        if (ins.data && ins.data.id && !autoApproved) {
          notifyAdminPendingAd({ id: ins.data.id, title: title, category: newRow.category, price: price });
        }
      } catch (e) {}
      /* Boost-at-post reserve: a Pending boosts row for the new
         listing, mirroring reserveRealBoost (same $2.99 Interac
         reserve, same DB-generated BST code, same rollback on a
         code-less row). RLS boosts_create allows own-listing
         inserts regardless of listing status, so no migration is
         needed. Failure here must NOT fail the post: the ad is
         already pending, and the seller can still boost it from
         the ad once it goes live. */
      if (wantBoost) {
        try {
          var bins = await client.from('boosts').insert([{
            listing_id: ins.data.id, buyer_id: user.id,
            amount: 2.99, payment_method: 'etransfer', status: 'Pending'
          }]).select('id').single();
          if (bins.error || !bins.data || !bins.data.id) throw bins.error || new Error('Could not reserve the boost.');
          var bcode = await client.from('boosts').select('payment_ref').eq('id', bins.data.id).maybeSingle();
          boostCode = bcode && bcode.data && bcode.data.payment_ref;
          if (bcode.error || !boostCode) {
            try { await client.from('boosts').delete().eq('id', bins.data.id); } catch (e2) {}
            throw new Error('The step-5 SQL has not been run yet — boosts need it first (BST codes).');
          }
        } catch (berr) {
          boostErr = berr && berr.message ? berr.message : 'Something went wrong.';
        }
      }
      /* Consume the preview ad, mirroring the page's own preview-post
         handler (which nulls window._pendingAd before unshifting). */
      try { window._pendingAd = null; } catch (e) {}

      var form = document.getElementById('postForm');
      if (form) form.reset();
      try {
        if (typeof pendingPhotos !== 'undefined') pendingPhotos = [];
        if (typeof renderPhotoStrip === 'function') renderPhotoStrip();
      } catch (e) {}
      if (typeof closeModals === 'function') closeModals();

      var refreshed = await refreshListings();
      /* No local fallback unshift for pending ads: a pending ad is not
         public, so it must not appear in the grid even locally. If the
         re-fetch failed, the ad is still safely pending in the database
         and the dashboard shows it under the seller's own listings. */
      /* Land on View All (v1.3): the real post never reset the filter
         (the page's demo post did), so a stale category could leave
         the grid empty after posting. Clicking the page's own All chip
         resets category, search and Saved through its own handler.
         Note: a pending ad will NOT appear here until an admin
         approves it — that is the approval gate working as intended.
         A package-holder's auto-approved ad is already active, so
         the refresh above lands it in the grid right away. */
      try {
        var allChip = document.querySelector('[data-category="All"]');
        if (allChip) allChip.click();
      } catch (e) {}
      var mp = document.getElementById('marketplace');
      if (mp) mp.scrollIntoView({ behavior: 'smooth' });
      var rn = document.getElementById('resultsNote');
      if (boostCode) {
        if (rn) rn.textContent = autoApproved ? 'Your ad is live now — and your Boost is reserved (see the Boost instructions).' : 'Your ad is pending approval — and your Boost is reserved (see the Boost instructions).';
        if (noticeEl) noticeEl.textContent = autoApproved ? 'Your ad is live now. Boost reserved — see the instructions.' : 'Your ad was posted and is awaiting approval. Boost reserved — see the instructions.';
        /* Boost instructions modal, mirroring reserveRealBoost's
           success screen: the seller needs the BST code and the
           Interac address before anything else. Opens last, on
           top of the refreshed grid. */
        try {
          document.getElementById('detailTitle').textContent = 'Boost reserved';
          document.getElementById('detailBody').innerHTML =
            '<div style="max-width:440px;margin:0 auto;text-align:center">' +
            '<div style="font-size:44px;line-height:1"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="width:44px;height:44px;vertical-align:middle"><path d="M3 17l6-6 4 4 8-8"/><path d="M14 7h7v7"/></svg></div>' +
            '<h3 style="margin:10px 0 6px">Boost reserved — send $2.99 to activate it</h3>' +
            '<p>Send <b>$2.99</b> by Interac e-Transfer to <b>hello@classiflip.com</b> with <b>' + safe(boostCode) + '</b> in the message.<br>' +
            (autoApproved ? 'Your ad is live now — Martin activates your boost, and it then runs 7 days, pinned first in its category.</p>' : 'Your ad is still pending approval — Martin activates your boost once the ad is approved, and it then runs 7 days, pinned first in its category.</p>') +
            '<p>Boost ref: <b>' + safe(boostCode) + '</b> · Ad: ' + safe(title) + '</p>' +
            '<div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:14px"><button class="primary" id="cfPostBoostDone">Done</button><button class="ghost" id="cfPostBoostAnother">Post another ad</button></div>' +
            '</div>';
          if (typeof closeModals === 'function') closeModals();
          if (typeof openModal === 'function') openModal('detailModal');
          var _bd = document.getElementById('cfPostBoostDone');
          if (_bd && typeof closeModals === 'function') _bd.addEventListener('click', function () { closeModals(); });
          var _ba = document.getElementById('cfPostBoostAnother');
          if (_ba && typeof openModal === 'function') _ba.addEventListener('click', function () { if (typeof closeModals === 'function') closeModals(); openModal('postModal'); });
          try { playMarketplaceBoostSound(); } catch (e4) {}
        } catch (e) {}
      } else {
        if (rn) rn.textContent = autoApproved ? 'Your ad is live now.' : (boostErr ? 'Your ad is pending approval — it will appear once Martin approves it. (The Boost reservation failed: ' + boostErr + ' — you can still boost the ad once it is live.)' : 'Your ad is pending approval — it will appear once Martin approves it.');
        if (noticeEl) noticeEl.textContent = autoApproved ? 'Your ad is live now.' : (boostErr ? 'Your ad was posted and is awaiting approval. Boost reservation failed — boost it from the ad once live.' : 'Your ad was posted and is awaiting approval.');
        /* Clear success box (Nov 1, 2026 — Martin's call): the no-boost
           path used to end on just that small results note, which was
           easy to miss. Now every real post ends on a proper box: a big
           PENDING APPROVAL badge for queued ads (green LIVE NOW when a
           trusted seller auto-approves), what happens next, and the ad
           title for confirmation. Mirrors the Boost modal's shape. */
        try {
          var cfIsLive = !!autoApproved;
          document.getElementById('detailTitle').textContent = cfIsLive ? 'Your ad is live' : 'Your ad is posted';
          document.getElementById('detailBody').innerHTML =
            '<div style="max-width:440px;margin:0 auto;text-align:center">' +
            '<div style="line-height:1">' + (cfIsLive
              ? '<svg viewBox="0 0 24 24" width="52" height="52" fill="none" stroke="var(--green)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M8 12.5l2.6 2.6L16 9.5"/></svg>'
              : '<svg viewBox="0 0 24 24" width="52" height="52" fill="none" stroke="#D97706" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 6.5V12l3.5 2"/></svg>') + '</div>' +
            '<div style="margin:12px 0 6px"><span style="display:inline-block;padding:7px 16px;border-radius:999px;font-weight:800;font-size:13px;letter-spacing:.5px;color:#fff;background:' + (cfIsLive ? 'var(--green)' : '#D97706') + '">' + (cfIsLive ? 'LIVE NOW' : 'PENDING APPROVAL') + '</span></div>' +
            '<h3 style="margin:8px 0 6px">' + (cfIsLive ? 'Your ad is live now' : 'Posted — now in the approval queue') + '</h3>' +
            (cfIsLive
              ? '<p>It is on the marketplace — buyers can find it and message you right away.</p>'
              : '<p>Every ad gets a quick human check before it goes public — that is how ClassiFlip stays free of spam and scams. Once your ad is approved it appears on the marketplace, and we will email you. There is nothing else you need to do.</p>') +
            (boostErr ? '<p style="color:var(--muted)">Note: the Boost reservation did not go through — you can boost the ad from your dashboard once it is live.</p>' : '') +
            '<p>Ad: <b>' + safe(title) + '</b></p>' +
            '<div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:14px"><button class="primary" id="cfPostAnotherBtn">Post another ad</button><button class="ghost" id="cfPostDashBtn">Back to dashboard</button><button class="ghost" id="cfPostDoneBtn">Done</button></div>' +
            '</div>';
          if (typeof closeModals === 'function') closeModals();
          if (typeof openModal === 'function') openModal('detailModal');
          var _pd = document.getElementById('cfPostDoneBtn');
          if (_pd && typeof closeModals === 'function') _pd.addEventListener('click', function () { closeModals(); });
          var _pa = document.getElementById('cfPostAnotherBtn');
          if (_pa && typeof openModal === 'function') _pa.addEventListener('click', function () { if (typeof closeModals === 'function') closeModals(); openModal('postModal'); });
          var _pg = document.getElementById('cfPostDashBtn');
          if (_pg) _pg.addEventListener('click', function () { location.href = 'dashboard.html'; });
        } catch (e) {}
      }
    } catch (err) {
      fail('Could not post your ad: ' + (err && err.message ? err.message : 'Something went wrong. Please try again.'));
    }
  }


  /* Save draft (Nov 26, 2026 - Martin's ask after losing a
     half-typed Services ad to the Enter-key bounce): the post form
     used to save NOTHING until Post, so any interruption lost the
     ad. saveDraft() is postAd()'s lenient twin: no title, price or
     spec validation (a draft is allowed to be half done - title
     defaults to 'Untitled draft', price to 0, specs ride only when
     their collector returns cleanly), photos upload exactly like a
     real post, and the row inserts with status='draft' (needs
     cf-drafts-migration.sql - the status check constraint). No
     package attach, no boost, no auto-approve, no admin email: a
     draft is private to the seller until they finish it from
     Dashboard -> My Ads (Continue -> Post ad), where the editor's
     save runs the normal post rules. The self-approve guard
     trigger only blocks transitions INTO 'active', so a draft
     insert passes untouched, and the public fetch is active-only,
     so a draft can never leak onto the marketplace. */
  async function saveDraft() {
    var noticeEl = document.getElementById('postNotice');
    function fail(msg) {
      if (noticeEl) { noticeEl.textContent = msg; noticeEl.style.display = ''; }
    }
    try {
      var client = getClient();
      if (!client) { fail('Could not save your draft: not connected. Please reload the page and try again.'); return; }
      var userRes = await client.auth.getUser();
      var user = userRes && userRes.data && userRes.data.user;
      if (!user) { fail('Could not save your draft: you are not signed in. Please log in again.'); return; }
      var title = document.getElementById('adTitle').value.trim() || 'Untitled draft';
      var price = Number(document.getElementById('adPrice').value);
      if (isNaN(price) || price < 0) price = 0;
      var category = document.getElementById('adCategory').value;
      /* Specs: collect-only, never validated - a half-filled Cars /
         Homes / Services section still drafts; the editor enforces
         the required fields later, when the draft is posted. */
      var specs = null;
      try { if (category === 'Cars') specs = collectCarSpecs(); } catch (e) { specs = null; }
      try { if (category === 'Homes' || category === 'Rentals') specs = collectHomeSpecs(); } catch (e) { specs = null; }
      try { if (category === 'Services') specs = collectSvcSpecs(); } catch (e) { specs = null; }
      var _capEl2 = document.getElementById('adCategory');
      var MAX_PHOTOS = (_capEl2 && _capEl2.value === 'Cars') ? 20 : (_capEl2 && _capEl2.value === 'Homes') ? 40 : 8;
      var picked = [];
      try {
        if (typeof pendingPhotos !== 'undefined' && pendingPhotos.length) picked = pendingPhotos.slice();
      } catch (e) {}
      if (picked.length > MAX_PHOTOS) {
        fail('You can add up to ' + MAX_PHOTOS + ' photos per ad - please remove ' + (picked.length - MAX_PHOTOS) + ' and try again.');
        return;
      }
      var uploaded = [];
      var thumbPaths = [];
      try {
        for (var pi = 0; pi < picked.length; pi++) {
          var blob = dataUrlToBlob(picked[pi]);
          if (!blob) throw new Error('Could not read photo ' + (pi + 1) + '. Please pick it again.');
          var photoPath = user.id + '/' + Date.now() + '-' + pi + '.jpg';
          var up = await client.storage.from('listing-photos').upload(photoPath, blob, { contentType: 'image/jpeg', upsert: false });
          if (up.error) throw up.error;
          var pub = client.storage.from('listing-photos').getPublicUrl(photoPath);
          var purl = pub && pub.data && pub.data.publicUrl ? pub.data.publicUrl : null;
          if (!purl) throw new Error('Could not get a public link for photo ' + (pi + 1) + '.');
          uploaded.push({ path: photoPath, url: purl });
          try {
            var tBlob = await makeThumbBlob(picked[pi]);
            if (tBlob) {
              var tPath = thumbPathFor(photoPath);
              var tup = await client.storage.from('listing-photos').upload(tPath, tBlob, { contentType: 'image/jpeg', upsert: false });
              if (!tup.error) thumbPaths.push(tPath);
            }
          } catch (te) {}
        }
      } catch (upErr) {
        try {
          if (uploaded.length) await client.storage.from('listing-photos').remove(uploaded.map(function (u) { return u.path; }).concat(thumbPaths));
        } catch (e) {}
        throw upErr;
      }
      var photoUrl = uploaded.length ? uploaded[0].url : null;
      var newRow = {
        seller_id: user.id,
        title: title,
        description: document.getElementById('adDescription').value.trim(),
        price: price,
        category: category,
        location: document.getElementById('adLocation').value.trim() || 'Mississauga, ON',
        status: 'draft'
      };
      if (photoUrl) newRow.photo_url = photoUrl;
      if (category !== 'Cars' && category !== 'Homes' && category !== 'Rentals') newRow.condition = document.getElementById('adCondition').value;
      if (specs) newRow.specs = specs;
      try {
        if (category === 'Homes' || category === 'Rentals') {
          var _aoEl2 = document.getElementById('adAreaOnly');
          newRow.show_area_only = !!(_aoEl2 && _aoEl2.checked);
          var _pk3 = window.__cfAddrPick;
          if (_pk3 && _pk3.text) { newRow.address_text = _pk3.text; newRow.latitude = _pk3.lat; newRow.longitude = _pk3.lng; }
        }
      } catch (e) {}
      try {
        var _tagsEl2 = document.getElementById('adTags');
        var _tags2 = _tagsEl2 ? parseTags(_tagsEl2.value) : [];
        if (_tags2.length) newRow.tags = _tags2;
      } catch (e) {}
      var ins = await client.from('listings').insert([newRow]).select().single();
      if (ins.error && newRow.specs && /specs/i.test(ins.error.message || '')) {
        delete newRow.specs;
        ins = await client.from('listings').insert([newRow]).select().single();
      }
      if (ins.error && (newRow.address_text !== undefined || newRow.show_area_only !== undefined) && /address_text|latitude|longitude|show_area_only/i.test(ins.error.message || '')) {
        delete newRow.address_text; delete newRow.latitude; delete newRow.longitude; delete newRow.show_area_only;
        ins = await client.from('listings').insert([newRow]).select().single();
      }
      if (ins.error || !ins.data || !ins.data.id) {
        try {
          if (uploaded.length) await client.storage.from('listing-photos').remove(uploaded.map(function (u) { return u.path; }).concat(thumbPaths));
        } catch (e) {}
        if (ins.error) throw ins.error;
        throw new Error('Could not save your draft. Please try again.');
      }
      if (uploaded.length) {
        var photoRows = uploaded.map(function (u, idx) {
          return { listing_id: ins.data.id, photo_url: u.url, position: idx };
        });
        var phIns = await client.from('listing_photos').insert(photoRows);
        if (phIns.error) {
          try { await client.from('listings').delete().eq('id', ins.data.id); } catch (e) {}
          try { await client.storage.from('listing-photos').remove(uploaded.map(function (u) { return u.path; }).concat(thumbPaths)); } catch (e) {}
          throw phIns.error;
        }
      }
      var form = document.getElementById('postForm');
      if (form) form.reset();
      try {
        if (typeof pendingPhotos !== 'undefined') pendingPhotos = [];
        if (typeof renderPhotoStrip === 'function') renderPhotoStrip();
      } catch (e) {}
      if (typeof closeModals === 'function') closeModals();
      var rn2 = document.getElementById('resultsNote');
      if (rn2) rn2.textContent = 'Draft saved - find it any time in Dashboard -> My Ads.';
      try {
        document.getElementById('detailTitle').textContent = 'Draft saved';
        document.getElementById('detailBody').innerHTML =
          '<div style="max-width:440px;margin:0 auto;text-align:center">' +
          '<div style="line-height:1"><svg viewBox="0 0 24 24" width="52" height="52" fill="none" stroke="var(--navy-2)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8M7 3v5h8"/></svg></div>' +
          '<div style="margin:12px 0 6px"><span style="display:inline-block;padding:7px 16px;border-radius:999px;font-weight:800;font-size:13px;letter-spacing:.5px;color:#fff;background:var(--navy-2)">DRAFT SAVED</span></div>' +
          '<h3 style="margin:8px 0 6px">Your draft is saved</h3>' +
          '<p>It is private - only you can see it. Finish it any time from <b>Dashboard -&gt; My Ads</b>: tap <b>Continue</b>, polish it, then hit <b>Post ad</b>.</p>' +
          '<p>Ad: <b>' + title.replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</b></p>' +
          '<div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:14px"><button class="primary" id="cfDraftDashBtn">Go to My Ads</button><button class="ghost" id="cfDraftDoneBtn">Done</button></div>' +
          '</div>';
        if (typeof openModal === 'function') openModal('detailModal');
        var _dd = document.getElementById('cfDraftDoneBtn');
        if (_dd && typeof closeModals === 'function') _dd.addEventListener('click', function () { closeModals(); });
        var _dg = document.getElementById('cfDraftDashBtn');
        if (_dg) _dg.addEventListener('click', function () { location.href = 'dashboard.html'; });
      } catch (e) {}
    } catch (err) {
      fail('Could not save your draft: ' + (err && err.message ? err.message : 'Something went wrong. Please try again.'));
    }
  }

  /* Package-default (v1.10): when a signed-in user has a bought
     Active package for the form's category, the form shows it as a
     label line (no dropdown) and the post attaches
     listings.order_id. Only status='Active' with a future
     expires_at counts; Pending reserves and expired orders NEVER
     default. Newest Active wins (latest expires_at, then latest
     created_at). At quota the form falls back to today's behaviour
     WITH a notice — never a hard block. The quota read doubles as
     the migration probe: if listings.order_id does not exist yet,
     the read fails and the feature stays silent (posts work
     exactly as before) until
     supabase/cf-package-default-migration.sql runs. Jobs is in
     the family map, but the Jobs flow lives in the job modal
     (follow-up), so no jobs default is wired in v1. Founding
     packages match no family in v1 (spec families only) — a
     flagged open question for Martin, not a silent decision. */
  var PKG_FAMILY = {
    Cars: 'dealer', Homes: 'agent', Rentals: 'agent',
    Services: 'services', Jobs: 'jobs'
  };
  function pkgFamilyOf(pkgLabel) {
    if (!pkgLabel) return null;
    var l = String(pkgLabel);
    if (l.indexOf('Dealer') === 0) return 'dealer';
    if (l.indexOf('Agent') === 0) return 'agent';
    if (l.indexOf('Services') === 0) return 'services';
    if (l.indexOf('Jobs') === 0) return 'jobs';
    return null; /* Founding + anything else: no family in v1 */
  }
  /* Package-holder auto-approve (Nov 25, 2026): package label ->
     listing category, mirroring cf-dashboard.js categoryOfPackageD
     regex-for-regex so the post flow, the dashboard and the
     cf_block_self_approve trigger all agree on which package covers
     which category: Dealer->Cars, Agent->Homes, Rentals->Rentals,
     Services->Services, Jobs->Jobs. Founding labels carry the same
     lead words, so they map too. (pkgFamilyOf above is the older
     family map the form-default flow uses; the two differ in the
     Agent/Rentals corner — for auto-approval the dashboard map
     wins, per Martin's ruling: Homes packages cover Homes,
     Rentals packages cover Rentals.) */
  function pkgCategoryOf(pkgLabel) {
    var n = String(pkgLabel || '');
    if (/dealer/i.test(n)) return 'Cars';
    if (/agent/i.test(n)) return 'Homes';
    if (/rental/i.test(n)) return 'Rentals';
    if (/service/i.test(n)) return 'Services';
    if (/job/i.test(n)) return 'Jobs';
    return null;
  }
  function pkgQuotaOf(pkgLabel) {
    var l = String(pkgLabel || '');
    if (l.indexOf('Unlimited') !== -1) return Infinity;
    if (l.indexOf('5-Pack') !== -1) return 5;
    if (l.indexOf('Lot Pack') !== -1) return 25;
    return 1; /* every Single tier */
  }
  function pkgMoney(n) {
    try {
      return new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: 0 }).format(n);
    } catch (e) { return '$' + n; }
  }
  function pkgDate(s) {
    try {
      return new Date(s).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
    } catch (e) { return ''; }
  }
  /* Shared state the page's submit handler reads: orderId is set
     ONLY when a default is active and quota allows (null = today's
     form, including the business -> Advertise redirect). */
  function pkgClearState() {
    window.__cfPkgDefault = { orderId: null, category: null };
    var f = document.getElementById('pkgDefaultField');
    if (f) f.hidden = true;
    /* No package: the page's own postNotice text stands, so make
       sure it is visible again (a previous holder state hid it). */
    var pn0 = document.getElementById('postNotice');
    if (pn0) pn0.style.display = '';
    _gateDealerChoice();
  }
  function pkgShowLine(text) {
    var f = document.getElementById('pkgDefaultField');
    var l = document.getElementById('pkgDefaultLine');
    if (!f || !l) return;
    l.textContent = text;
    f.hidden = false;
  }
  /* Dealer/business-choice gate (v1.21, Martin's ruling Oct 29 — supersedes
     v1.12's keep-both behaviour): the Cars form's 'Car seller'
     select is baked HTML with a dealer option anyone could pick,
     with no role check, and it DEFAULTS to 'Private seller' — so
     a package holder opening the top 'Post an ad' button saw the
     pink 'Posting under Dealer Unlimited' banner AND 'Private
     seller' at once. Rule, for every entry path (top Post button
     AND dealer quick-post): while an Active dealer package is
     defaulted for Cars, the select shows 'Automotive dealer' ONLY
     — the Private option is removed and the value is forced to
     'dealer'. Everyone else sees 'Private seller' only (dealer
     option removed; if it was selected, value falls back to
     'private' and the function returns true so the caller can
     re-run the page's updater). Restores the Private option when
     the category leaves Cars, so a later non-holder Cars visit
     is never left dealer-only. Never throws; a missing select
     is a no-op. Logged-out users have no package, so they see
     'Private seller' only (their posts are demo previews only).
     v1.21 BUG FIX: v1.18-v1.20's business code sat after the
     Cars-only branch, so it NEVER ran for Services/Rentals/Homes
     — Martin caught Services still showing Private. The business
     part now runs for every category, car part only for Cars.
     v1.18: same rule for 'Posting as' on Rentals/Homes/Services —
     a package defaulted for the CURRENT category forces Business
     only, so a two-package client sees the dropdown change as
     they switch categories. */
  function _gateDealerChoice() {
    try {
      var catEl = document.getElementById('adCategory');
      if (!catEl) return false;
      var cat = catEl.value;
      var st = window.__cfPkgDefault;
      var hasAnyPkg = !!(window.__cfAnyPkg) || (typeof pkgCache !== 'undefined' && pkgCache && pkgCache.orders && pkgCache.orders.length > 0);
      var changed = false;
      /* CAR part — only when category is Cars. Off-Cars, restore
         Private so a later Cars visit never inherits dealer-only. */
      var sel = document.getElementById('carSellerType');
      if (sel) {
        var privOpt = null, dealerOpt = null;
        for (var i = 0; i < sel.options.length; i++) {
          if (sel.options[i].value === 'private') privOpt = sel.options[i];
          if (sel.options[i].value === 'dealer') dealerOpt = sel.options[i];
        }
        if (cat !== 'Cars') {
          if (!privOpt) {
            var rp = document.createElement('option');
            rp.value = 'private'; rp.textContent = 'Private seller';
            sel.insertBefore(rp, sel.firstChild);
          }
        } else if (!!(st && st.orderId && st.category === 'Cars')) {
          if (!dealerOpt) {
            var o = document.createElement('option');
            o.value = 'dealer'; o.textContent = 'Automotive dealer';
            sel.appendChild(o);
          }
          if (privOpt) { sel.removeChild(privOpt); changed = true; }
          if (sel.value !== 'dealer') { sel.value = 'dealer'; changed = true; }
        } else {
          if (!privOpt) {
            var np = document.createElement('option');
            np.value = 'private'; np.textContent = 'Private seller';
            sel.insertBefore(np, sel.firstChild);
          }
          if (dealerOpt) {
            var wasDealer = (sel.value === 'dealer');
            if (wasDealer) { sel.value = 'private'; changed = true; }
            sel.removeChild(dealerOpt);
          }
        }
      }
      /* BUSINESS part — runs for EVERY category (v1.21 fix: v1.18-
         v1.20 put this code after the Cars-only branch, so it
         never ran for Rentals/Homes/Services at all — the early
         'not Cars' return skipped it, which is exactly the bug
         Martin just caught: Services still showed Private).
         Services = Business only ALWAYS (no free private path).
         Rentals/Homes = Business only when a matching package
         OR any package is held; otherwise Private restored and
         Business stays offered (Advertise redirect path).
         Off paid families the field is hidden; restore Private
         so a later paid visit is never stuck business-only. */
      var bizSel = document.getElementById('bizType');
      if (bizSel) {
        var bPriv = null, bBiz = null;
        for (var j = 0; j < bizSel.options.length; j++) {
          if (bizSel.options[j].value === 'private') bPriv = bizSel.options[j];
          if (bizSel.options[j].value === 'business') bBiz = bizSel.options[j];
        }
        var paidBiz = (cat === 'Rentals' || cat === 'Homes' || cat === 'Services');
        var hasBizPkg = !!(st && st.orderId && st.category === cat);
        if (paidBiz && (cat === 'Services' || hasBizPkg || hasAnyPkg)) {
          if (!bBiz) {
            var bo = document.createElement('option');
            bo.value = 'business'; bo.textContent = 'Business / professional';
            bizSel.appendChild(bo);
          }
          if (bPriv) { bizSel.removeChild(bPriv); changed = true; }
          if (bizSel.value !== 'business') { bizSel.value = 'business'; changed = true; }
        } else {
          if (!bPriv) {
            var bp = document.createElement('option');
            bp.value = 'private'; bp.textContent = 'Private — my own listing';
            bizSel.insertBefore(bp, bizSel.firstChild);
          }
        }
      }
      return changed;
    } catch (e) { return false; }
  }
  var pkgFetch = null; /* in-flight orders fetch, deduped */
  var pkgCache = null; /* { userId, orders } */
  async function pkgFetchOrders(client, userId) {
    if (pkgCache && pkgCache.userId === userId) return pkgCache.orders;
    if (!pkgFetch) {
      pkgFetch = (async function () {
        var nowIso = new Date().toISOString();
        var res = await client.from('orders')
          .select('id,package,amount,status,expires_at,created_at')
          .eq('buyer_id', userId).eq('status', 'Active')
          .gt('expires_at', nowIso)
          .order('expires_at', { ascending: false })
          .order('created_at', { ascending: false });
        if (res.error) throw res.error;
        return res.data || [];
      })().then(function (orders) {
        pkgCache = { userId: userId, orders: orders };
        pkgFetch = null;
        return orders;
      }, function (err) {
        pkgFetch = null;
        throw err;
      });
    }
    return pkgFetch;
  }
  async function pkgRefresh() {
    /* Runs after every updateCarPostingFields() (wrapped below), so
       it always sees the form's current category. Any failure is
       silent by design: the form keeps today's behaviour and the
       post still goes through. */
    try {
      var catEl = document.getElementById('adCategory');
      var cat = catEl ? catEl.value : '';
      var fam = PKG_FAMILY[cat];
      if (!fam) { pkgClearState(); return; }
      var client = getClient();
      if (!client || !isLoggedIn()) { window.__cfAnyPkg = false; pkgClearState(); return; }
      var userRes = await client.auth.getUser();
      var user = userRes && userRes.data && userRes.data.user;
      if (!user) { window.__cfAnyPkg = false; pkgClearState(); return; }
      var orders = await pkgFetchOrders(client, user.id);
      /* v1.19: any-package flag — a client holding ANY Active
         package (any family) is a business account, even when
         the current category has no matching package. This is
         what the business gate below reads; pkgClearState must
         NOT wipe it on a no-match, or the Services-with-an-Agent-
         package case falls back to Private again. */
      window.__cfAnyPkg = !!(orders && orders.length);
      var match = null;
      for (var i = 0; i < orders.length; i++) {
        if (pkgFamilyOf(orders[i].package) === fam) { match = orders[i]; break; }
      }
      if (!match) { pkgClearState(); return; }
      /* Quota read — also the migration probe. If order_id does
         not exist yet this errors and the feature stays off. */
      /* Quota (Oct 29, Mark sold): only live-or-awaiting ads count.
         A sold car must free its slot for a replacement, and a
         rejected ad never went live — counting either would block
         a Lot Pack dealer at 25 sold cars with an empty lot. */
      var cnt = await client.from('listings')
        .select('id', { count: 'exact', head: true })
        .eq('order_id', match.id)
        .in('status', ['active', 'pending']);
      if (cnt.error) throw cnt.error;
      var used = (typeof cnt.count === 'number') ? cnt.count : 0;
      var limit = pkgQuotaOf(match.package);
      if (limit !== Infinity && used >= limit) {
        /* At quota: fallback to today's form WITH a notice. The
           state keeps orderId null, so the business redirect and
           the page's own button text both behave as before. */
        window.__cfPkgDefault = { orderId: null, category: cat };
        pkgShowLine('Your ' + match.package + ' has used ' + used + '/' + limit + ' posts — renew or upgrade on Advertise.');
        var pnQ = document.getElementById('postNotice');
        if (pnQ) pnQ.style.display = '';
        _gateDealerChoice();
        return;
      }
      window.__cfPkgDefault = { orderId: match.id, category: cat };
      pkgShowLine('Posting under your ' + match.package + ' — ' + pkgMoney(match.amount) + '/mo, active until ' + pkgDate(match.expires_at) + '.');
      /* Holder: hide the page's own postNotice (v1.13). It carries
         pre-package prototype copy — e.g. the Cars dealer rule
         '$49 single / $149 lot / $249/mo' — which contradicts the bought
         package. The pkgDefaultLine above already says the true
         plan, so the stale box just goes away. Same for agent /
         services holders, whose notices quote prototype prices. */
      var pnH = document.getElementById('postNotice');
      if (pnH) pnH.style.display = 'none';
      _gateDealerChoice();
      /* The package owner already bought: hide the business pitch
         and keep the submit button on 'Preview listing' (the page's
         own updateCarPostingFields just set it to 'See business
         packages' for business posters — that text + redirect no
         longer apply once a package defaults). Also hide the stale
         'Listing option' dropdown (carPlanField): for Cars the page
         shows pre-package dealer options ('$49 single',
         '$249/mo unlimited') that contradict the bought package —
         the package IS the listing option, so holders never see it. */
      try {
        var pitch = document.getElementById('bizPitchField');
        if (pitch) pitch.classList.remove('show');
        var planField = document.getElementById('carPlanField');
        if (planField) planField.classList.remove('show');
        var sb = document.querySelector('#postForm .form-actions .primary');
        if (sb) sb.textContent = 'Preview listing';
      } catch (e) {}
    } catch (e) {
      pkgClearState();
    }
  }
  /* Wrap the page's own field updater: every path that touches the
     post form (modal open, category change, seller-type change,
     business-type change, quick-post buttons) flows through it, so
     the package lookup refreshes with the form's current category.
     The wrap installs after the page script defined it (this file
     loads after the page's inline script). */
  try {
    if (typeof updateCarPostingFields === 'function' && !updateCarPostingFields.__cfPkgWrapped) {
      var _ucpf = updateCarPostingFields;
      /* Synchronous re-assert (belt-and-braces): the page's
         own updater just set the button to 'See business packages'
         and re-showed the pitch for business posters (and, for Cars,
         re-showed the stale 'Listing option' dropdown). If a package
         is currently defaulted for THIS category, put them back at
         once — pkgRefresh() below re-verifies async, but the button
         must not lie in the meantime. If no package is defaulted
         (or the stored default is for another category — e.g. the
         user just changed category), leave the page's behaviour
         alone; pkgRefresh() will set the correct new state. */
      var _pkgReassert = function () {
        try {
          var st = window.__cfPkgDefault;
          if (!st || !st.orderId) return;
          var catEl = document.getElementById('adCategory');
          if (catEl && st.category && catEl.value !== st.category) return;
          var pitch = document.getElementById('bizPitchField');
          if (pitch) pitch.classList.remove('show');
          var planField = document.getElementById('carPlanField');
          if (planField) planField.classList.remove('show');
          var sb = document.querySelector('#postForm .form-actions .primary');
          if (sb) sb.textContent = 'Preview listing';
          /* v1.13: hide the page's stale postNotice too — the page's
             updater just rewrote it (e.g. the dealer rule) and the
             package line already carries the true plan. */
          var pn = document.getElementById('postNotice');
          if (pn) pn.style.display = 'none';
        } catch (e) {}
      };
      var _ucpfWrapped = function () {
        _ucpf();
        _pkgReassert();
        /* Dealer-choice gate (v1.12): the page's updater just
           rendered the plan options for whatever seller value is
           showing. If the gate just flipped a non-holder off the
           dealer choice, re-run the page's updater once so the
           plan options + notice match 'private' instead of still
           showing dealer plans, then re-assert the package hides. */
        if (_gateDealerChoice()) {
          try { _ucpf(); } catch (e) {}
          _pkgReassert();
        }
        pkgRefresh();
        svcRefresh();
      };
      _ucpfWrapped.__cfPkgWrapped = true;
      updateCarPostingFields = _ucpfWrapped;
      /* Re-bind the two listeners the page script attached DIRECTLY
         to the original function reference at page-script time
         (index.html:809 #carSellerType, :866 #bizType 'change').
         Reassigning the global does not move those listeners, so
         without this they would keep calling the original updater
         forever — resetting the button to 'See business packages'
         and re-showing the pitch without re-running the package
         refresh. Runs once (inside the not-yet-wrapped branch) and
         never throws if the elements are absent. The page's other
         call sites (adCategory change, quick-post buttons, modal
         open) call updateCarPostingFields by name, so they already
         pick up the wrapped version and need no re-bind. */
      try {
        var _cs = document.getElementById('carSellerType');
        if (_cs) { _cs.removeEventListener('change', _ucpf); _cs.addEventListener('change', _ucpfWrapped); }
        var _bt = document.getElementById('bizType');
        if (_bt) { _bt.removeEventListener('change', _ucpf); _bt.addEventListener('change', _ucpfWrapped); }
      } catch (e) {}
    }
  } catch (e) {}

  /* Real post on the preview's Post click (v1.2), but only for
     logged-in users with a live client. The form's submit is no
     longer intercepted, so the page's own submit handler always runs
     first: business users are redirected to advertise.html there,
     and everyone else gets the preview modal. This capture-phase
     document click listener runs before the page's own bubble-phase
     click handler, so stopping the event here keeps the page's demo
     preview-post (local unshift) from running for real posts.
     Logged-out Post clicks pass through untouched: preview -> demo
     unshift, exactly as today. */
  var posting = false;
  document.addEventListener('click', function (e) {
    var pp = e.target && e.target.closest ? e.target.closest('[data-preview-post]') : null;
    if (!pp) return;
    if (!getClient() || !isLoggedIn()) return;
    /* Defensive business check: the page's submit handler normally
       redirects business users before any preview opens, so this
       should never trigger — but if one ever reaches this button,
       redirect instead of inserting (the page's demo handler would
       otherwise post a demo ad for them). */
    var bizField = document.getElementById('bizTypeField');
    var bizType = document.getElementById('bizType');
    if (bizField && bizField.classList.contains('show') &&
        bizType && bizType.value === 'business' &&
        !(window.__cfPkgDefault && window.__cfPkgDefault.orderId)) {
      e.preventDefault();
      e.stopPropagation();
      location.href = 'advertise.html';
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    if (posting) return;
    posting = true;
    postAd().then(function () { posting = false; }, function () { posting = false; });
  }, true);


  /* Save draft wiring (Nov 26, 2026): the form's Save draft button
     runs saveDraft() - never the preview, never a post. Logged-out
     clicks just get the notice (the form is a signed-in tool). */
  var drafting = false;
  document.addEventListener('click', function (e) {
    var db = e.target && e.target.closest ? e.target.closest('#saveDraftBtn') : null;
    if (!db) return;
    e.preventDefault();
    e.stopPropagation();
    var noticeEl = document.getElementById('postNotice');
    if (!getClient() || !isLoggedIn()) {
      if (noticeEl) { noticeEl.textContent = 'Please log in to save a draft.'; noticeEl.style.display = ''; }
      return;
    }
    if (drafting) return;
    drafting = true;
    saveDraft().then(function () { drafting = false; }, function () { drafting = false; });
  }, true);

  /* Enter-key guard (Nov 26, 2026 - Martin's catch): pressing
     Enter inside a single-line input of the post form (he hit it
     in Service areas) implicitly submits the form, throwing the
     poster into the preview and making the half-filled ad look
     lost. Enter is now swallowed on inputs/selects inside the
     form; textareas keep their newline and buttons keep their
     click. */
  try {
    var _pf = document.getElementById('postForm');
    if (_pf && !_pf.__cfEnterGuard) {
      _pf.__cfEnterGuard = true;
      _pf.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter') return;
        var t = e.target;
        if (!t || !t.tagName) return;
        if (t.tagName === 'TEXTAREA' || t.tagName === 'BUTTON') return;
        if (t.tagName === 'INPUT' || t.tagName === 'SELECT') e.preventDefault();
      });
    }
  } catch (e) {}

  /* Cancel clears the form (Nov 26, 2026 - Martin's catch): the
     post modal's Cancel button and x only closed the modal, so
     reopening Post an ad brought back everything the seller had
     typed - Cancel read as "close", not "throw it away". Now a
     genuine close of the post modal (Cancel, x, or a backdrop
     click) also resets the form and drops any staged photos, so
     the next Post an ad starts blank. Editing an existing ad is
     untouched: that lives in the dashboard editor, not this form.
     Posting and Save draft keep their own resets. */
  try {
    var _pm = document.getElementById('postModal');
    if (_pm && !_pm.__cfCancelClear) {
      _pm.__cfCancelClear = true;
      _pm.addEventListener('click', function (e) {
        var t = e.target;
        var viaClose = t && t.closest ? t.closest('[data-close]') : null;
        if (!viaClose && t !== _pm) return;
        var f = document.getElementById('postForm');
        if (f) f.reset();
        try {
          if (typeof pendingPhotos !== 'undefined') pendingPhotos = [];
          if (typeof renderPhotoStrip === 'function') renderPhotoStrip();
        } catch (e2) {}
        var pf = document.getElementById('pkgDefaultField');
        if (pf) pf.hidden = true;
        var pl = document.getElementById('pkgDefaultLine');
        if (pl) pl.textContent = '';
        var as = document.getElementById('addrSuggest');
        if (as) as.hidden = true;
      });
    }
  } catch (e) {}

  /* Enter adds a comma in Service areas (Nov 26, 2026 - Martin's
     ask): the field is a comma-separated list of up to 6 areas, so
     pressing Enter after an area drops in the ", " separator and
     keeps the cursor in the field, ready for the next area -
     instead of making the seller type commas by hand. The post
     form's Enter guard still swallows the submit; this handler
     just adds the separator. */
  try {
    var _sa = document.getElementById('svcAreas');
    if (_sa && !_sa.__cfAreaComma) {
      _sa.__cfAreaComma = true;
      _sa.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        var v = _sa.value;
        if (v.length + 2 > 160) return;
        var s = (typeof _sa.selectionStart === 'number') ? _sa.selectionStart : v.length;
        var en = (typeof _sa.selectionEnd === 'number') ? _sa.selectionEnd : s;
        var before = v.slice(0, s), after = v.slice(en);
        if (!/,\s*$/.test(before)) before = before.replace(/\s+$/, '') + ', ';
        _sa.value = before + after;
        try { _sa.setSelectionRange(before.length, before.length); } catch (e2) {}
      });
    }
  } catch (e) {}

  /* Dashboard deep link (Nov 14, 2026 — Steve's catch): the dashboard
     Post button lands on index.html?post=1, so open the post form
     directly once the signed-in session is live instead of leaving
     the seller on the marketplace home to hunt for the button. A
     logged-out arrival gets the account modal, mirroring the
     quick-post buttons. The param is stripped as soon as it fires
     so a refresh never reopens the form. */
  try {
    if (/[?&]post=1(&|$)/.test(location.search)) {
      var cfPostTries = 0;
      var cfPostTimer = setInterval(function () {
        cfPostTries++;
        var cfReady = false;
        try { cfReady = !!(getClient() && isLoggedIn()); } catch (e) {}
        if (cfReady) {
          clearInterval(cfPostTimer);
          try { history.replaceState(null, '', location.pathname + location.hash); } catch (e) {}
          if (typeof openModal === 'function') openModal('postModal');
        } else if (cfPostTries >= 30) {
          clearInterval(cfPostTimer);
          try { history.replaceState(null, '', location.pathname + location.hash); } catch (e) {}
          try {
            if (typeof setAccountMode === 'function') setAccountMode('create');
            var cfAn = document.getElementById('accountNotice');
            if (cfAn) cfAn.textContent = 'Log in or create an account to post your ad.';
          } catch (e) {}
          if (typeof openModal === 'function') openModal('accountModal');
        }
      }, 300);
    }
  } catch (e) {}

  /* Detail gallery (v1.7): multi-photo ads render every real photo
     as a thumb. The page's own gallery-thumb handler swaps the main
     image — it reads data-gallery-image / data-gallery-photo off the
     clicked thumb — so no new click wiring is needed; the thumbs
     below carry exactly the attributes it expects. No-photo ads use
     the page's galleryMarkup exactly as before: byte-identical
     output, no behaviour change. Single-photo ads (Nov 5 fix,
     Martin's catch): the galleryMarkup fallback repeated the one
     photo in all five thumb slots and labelled it "Image 1 of 5" —
     a single photo now renders on its own with no thumb strip,
     matching the post-ad preview. Note (v1.14): the
     page's thumb handler now counts the real thumbs for its
     "Image N of M" label (index.html fix); the images were always right. */
  function escAttr(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function detailGalleryMarkup(x) {
    var photos = (x.photos && x.photos.length) ? x.photos : [];
    if (photos.length === 1) {
      return '<div class="detail-gallery"><div class="detail-visual gallery-tone-1" id="galleryMain" aria-label="Image 1 of 1"><img src="' + escAttr(photos[0]) + '" alt="" loading="eager"></div></div>';
    }
    if (photos.length === 0) return (typeof cfNoPhotoGallery === 'function') ? cfNoPhotoGallery() : galleryMarkup(x);
    var thumbs = photos.map(function (p, i) {
      return '<button class="gallery-thumb gallery-tone-' + ((i % 5) + 1) + (i === 0 ? ' active' : '') + (i >= 5 ? ' gal-hidden' : '') + '" data-gallery-image="' + (i + 1) + '" data-gallery-icon="' + escAttr(x.icon) + '" data-gallery-photo="' + escAttr(p) + '" aria-label="Show image ' + (i + 1) + ' of ' + photos.length + '"><img src="' + escAttr(thumbUrlFor(p)) + '" alt="" loading="eager"></button>';
    }).join('');
    return '<div class="detail-gallery"><div class="detail-visual-wrap"><div class="detail-visual gallery-tone-1" id="galleryMain" aria-label="Image 1 of ' + photos.length + '"><img src="' + escAttr(photos[0]) + '" alt="" loading="eager"></div><button type="button" class="gal-arrow prev" data-gal-nav="-1" aria-label="Previous photo">&#8249;</button><button type="button" class="gal-arrow next" data-gal-nav="1" aria-label="Next photo">&#8250;</button><span class="gal-count" id="galleryCount">1 / ' + photos.length + '</span></div><div class="gallery-thumbs" aria-label="Listing image gallery">' + thumbs + '</div></div>';
  }

  /* Dealer-page detail opener (v1.11): the same real-row detail
     the View-details guard renders, as a callable function, so the
     ?listing= deep link from seller.html can open an ad directly.
     Kept beside the guard on purpose: both render through the
     page's own helpers, so the two paths can never drift apart in
     markup — only the entry point differs (click vs. deep link). */
  /* More from this seller (Oct 29): real detail only. After the
     detail renders, fetch up to 4 other ACTIVE ads from the same
     seller (never the current ad, never pending) and inject them
     into #cfMoreSeller. Clicking a card re-opens that ad via the
     same detail guard (data-view UUID). Empty = section stays
     hidden. No new table, no RLS change — listings read policy
     already covers active rows. */
  async function loadMoreFromSeller(x) {
    try {
      var box = document.getElementById('cfMoreSeller');
      if (!box || !x || !x.seller_id) return;
      var client = getClient();
      if (!client) return;
      var res = await client.from('listings')
        .select('id,title,price,photo_url,category,location')
        .eq('seller_id', x.seller_id).eq('status', 'active')
        .neq('id', x.id).order('created_at', { ascending: false }).limit(4);
      var rows = (res && res.data) || [];
      if (!rows.length) return;
      var cards = rows.map(function (r) {
        return '<button type="button" data-view="' + String(r.id) + '" style="text-align:left;background:#fff;border:1px solid var(--line);border-radius:12px;padding:0;cursor:pointer;overflow:hidden">' +
          (r.photo_url ? '<img src="' + escAttr(thumbUrlFor(r.photo_url)) + '" alt="" style="width:100%;height:110px;object-fit:cover;display:block">' : '<div style="height:110px;background:#E9EDF4;display:grid;place-items:center;font-size:28px">🛒</div>') +
          '<div style="padding:10px"><div style="font-weight:700;font-size:14px;line-height:1.3">' + safe(r.title) + '</div>' +
          '<div style="color:var(--orange);font-weight:800;margin-top:4px">' + displayPrice({ price: r.price }) + '</div>' +
          '<div style="color:var(--muted);font-size:12px;margin-top:2px">' + safe(r.location || '') + '</div></div></button>';
      }).join('');
      box.innerHTML = '<h3 style="margin:22px 0 10px">More from this seller</h3><div style="display:grid;grid-template-columns:repeat(2,1fr);gap:10px">' + cards + '</div>' +
        (window.__cfStorefronts && window.__cfStorefronts[String(x.seller_id)] ? '<p style="margin-top:12px"><a href="seller.html?id=' + encodeURIComponent(String(x.seller_id)) + '">Visit seller\'s page →</a></p>' : '');
    } catch (e) {}
  }
  function openRealDetail(x) {
    try {
      activeListingId = x.id;
      window.__cfActiveListing = x;
      document.getElementById('detailTitle').textContent = x.__pendingPreview ? 'Pending ad \u2014 how users will see it' : 'Listing details';
      document.getElementById('detailBody').innerHTML =
        '<div class="detail">' + galleryWithBrand(x) + '<div class="detail-info">' +
                (x.boostedEffective ? '<div class="prototype-tag"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="width:1em;height:1em;vertical-align:-0.15em"><path d="M3 17l6-6 4 4 8-8"/><path d="M14 7h7v7"/></svg> BOOSTED</div>' : '') +
        '<h3>' + safe(x.title) + '</h3>' +
        '<div class="detail-price">' + displayPrice(x) + '</div>' + carAvailPill(x) + rentalAvailPill(x) +
        (canRealBoost(x) ? '<div style="margin-top:12px;margin-bottom:10px"><button class="primary" data-cf-real-boost="' + x.id + '">Boost · $2.99</button></div>' : '') +
        listingContactMarkup(x) +
        reportMarkup(x) +
        '<div class="meta"><span>' + safe(x.condition) + '</span><span>•</span><span>' + safe(x.location) + '</span></div>' +
        tagsMarkup(x) +
        carSectionsHtml(x) + homeSectionsHtml(x) + addressSectionHtml(x) + svcSectionsHtml(x) +
        '<p>' + safe(x.desc) + '</p>' +
                ((x.category === 'Homes' || x.category === 'Rentals') ? locationCardMarkup(x) : '') +
        carSellerBlockHtml(x) + svcContactSlotHtml(x) +
        '<div id="cfMoreSeller"></div>' +
        '</div></div>';
      if (typeof closeModals === 'function') closeModals();
      if (typeof openModal === 'function') openModal('detailModal');
      try { (x.photos || []).forEach(function (p) { var im = new Image(); im.src = p; }); } catch (e) {}
      try { loadMoreFromSeller(x); } catch (e) {}
      try { fillDealerCall(x); } catch (e) {}
      try { fillSvcExtras(x); } catch (e) {}
      try { fillDealerBrand(x); } catch (e) {}
    } catch (err) { /* Never crash the page from a deep link. */ }
  }

  /* Dealer-page deep link (v1.11): seller.html cards link back as
     index.html?listing=<id>. Runs once per id, only when the row
     is already in the listings array — real rows open via
     openRealDetail, demo rows via the page's own openListingDetail.
     Called after a successful refresh (real rows) and once at init
     (demo rows, when there is no live client at all). */
  function maybeOpenDeepLink() {
    try {
      var m = /[?&]listing=([^&]+)/.exec(location.search || '');
      if (!m) return;
      var raw = decodeURIComponent(m[1]);
      if (window.__cfDeepLinkDone === raw) return;
      var x = null;
      try { x = listings.find(function (y) { return String(y.id) === raw; }); } catch (e) { x = null; }
      if (!x) {
        /* Not in the loaded array: a pending (or otherwise unloaded)
           ad opened from the admin queue's View ad link. Fetch the
           row directly — RLS lets the owner/admin read it; anon gets
           nothing and this fails soft. Once per id. (Nov 15, 2026) */
        if (window.__cfDeepLinkFetch === raw) return;
        window.__cfDeepLinkFetch = raw;
        var dlClient = null;
        try { dlClient = getClient(); } catch (e) { dlClient = null; }
        if (!dlClient) return;
        (async function () {
          try {
            var r = await dlClient.from('listings').select('*').eq('id', raw).maybeSingle();
            if (!r || r.error || !r.data) return;
            var photosById = {};
            try {
              var pr = await dlClient.from('listing_photos').select('listing_id,photo_url,position').eq('listing_id', raw).order('position', { ascending: true });
              (pr.data || []).forEach(function (p) {
                if (!photosById[p.listing_id]) photosById[p.listing_id] = [];
                if (p.photo_url) photosById[p.listing_id].push(p.photo_url);
              });
            } catch (e2) {}
            var nx = mapRow(r.data, photosById, null, null);
            if (r.data.status && r.data.status !== 'active') nx.__pendingPreview = true;
            listings.push(nx);
            window.__cfDeepLinkDone = raw;
            try { openRealDetail(nx); } catch (e3) {}
          } catch (e4) {}
        })();
        return;
      }
      window.__cfDeepLinkDone = raw;
      if (x.live) { try { openRealDetail(x); } catch (e) {} }
      else if (typeof openListingDetail === 'function') { try { openListingDetail(x); } catch (e) {} }
    } catch (e) {}
  }

  /* View-details guard for real rows. The page's own handler does
     listings.find(y => y.id === Number(dataset.view)) with no
     not-found check, which throws for UUID ids. Non-numeric ids are
     ours: render the detail with the page's own helpers instead. */
  document.addEventListener('click', function (e) {
    var v = e.target && e.target.closest ? e.target.closest('[data-view]') : null;
    if (!v) return;
    /* Save hearts sit INSIDE the photo's [data-view] area: a heart
       click is a save, never a view (fix Nov 1, 2026 — hearts on
       live ads were opening the ad instead of saving). */
    if (e.target && e.target.closest && e.target.closest('[data-save]')) return;
    var raw = v.dataset.view;
    if (!raw || !isNaN(Number(raw))) return;
    var x = null;
    try {
      x = listings.find(function (y) { return String(y.id) === raw; });
    } catch (err) {
      x = null;
    }
    if (!x) return;
    try { if (x.live && String(x.seller_id || '') !== String(window.__cfMyId || '')) recordListingEvent(x.id, 'click'); } catch (err2) {}
    e.preventDefault();
    e.stopPropagation();
    try {
      activeListingId = x.id;
      document.getElementById('detailTitle').textContent = 'Listing details';
      document.getElementById('detailBody').innerHTML =
        '<div class="detail">' + galleryWithBrand(x) + '<div class="detail-info">' +
                (x.boostedEffective ? '<div class="prototype-tag"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="width:1em;height:1em;vertical-align:-0.15em"><path d="M3 17l6-6 4 4 8-8"/><path d="M14 7h7v7"/></svg> BOOSTED</div>' : '') +
        '<h3>' + safe(x.title) + '</h3>' +
        '<div class="detail-price">' + displayPrice(x) + '</div>' + carAvailPill(x) + rentalAvailPill(x) +
        (canRealBoost(x) ? '<div style="margin-top:12px;margin-bottom:10px"><button class="primary" data-cf-real-boost="' + x.id + '">Boost · $2.99</button></div>' : '') +
        /* Messages move-up (Oct 26, 2026): contact (Message seller + Share) sits under the price, mirroring the v1.10 Boost move — the bottom of a tall modal hides behind the mobile tab bar. */
        listingContactMarkup(x) +
        reportMarkup(x) +
        '<div class="meta"><span>' + safe(x.condition) + '</span><span>•</span><span>' + safe(x.location) + '</span></div>' +
        tagsMarkup(x) +
        carSectionsHtml(x) + homeSectionsHtml(x) + addressSectionHtml(x) + svcSectionsHtml(x) +
        '<p>' + safe(x.desc) + '</p>' +
                ((x.category === 'Homes' || x.category === 'Rentals') ? locationCardMarkup(x) : '') +
        carSellerBlockHtml(x) + svcContactSlotHtml(x) +
        '<div id="cfMoreSeller"></div>' +
        '</div></div>';
      if (typeof closeModals === 'function') closeModals();
      if (typeof openModal === 'function') openModal('detailModal');
      try { (x.photos || []).forEach(function (p) { var im = new Image(); im.src = p; }); } catch (e) {}
      try { loadMoreFromSeller(x); } catch (e) {}
      try { fillDealerCall(x); } catch (e) {}
      try { fillSvcExtras(x); } catch (e) {}
      try { fillDealerBrand(x); } catch (e) {}
    } catch (err) {
      /* Never crash the page from this guard. */
    }
  }, true);

  /* Report this ad (Oct 31, 2026): a small text button under the
     contact row on real ad details (never on your own ads). One
     report flags the ad in the admin cockpit; at 3 open reports
     from different users the DATABASE auto-pauses it (trigger in
     supabase/cf-reports-migration.sql) until the admin rules.
     Signed-in only — the RLS insert policy requires reporter =
     the signed-in user, and a unique index stops double reports. */
  function reportMarkup(x) {
    if (!x || !x.id) return '';
    if (String(x.seller_id || '') === String(window.__cfMyId || '')) return '';
    return '<div style="margin-top:12px"><button type="button" data-cf-report="' + escAttr(x.id) + '" style="background:none;border:none;color:#B3261E;cursor:pointer;font-size:13px;padding:4px 0;text-decoration:underline">Report this ad</button><div id="cfReportBox"></div></div>';
  }
  document.addEventListener('click', async function (e) {
    var open = e.target && e.target.closest ? e.target.closest('[data-cf-report]') : null;
    var cancel = e.target && e.target.closest ? e.target.closest('[data-cf-report-cancel]') : null;
    var submit = e.target && e.target.closest ? e.target.closest('[data-cf-report-submit]') : null;
    var box = document.getElementById('cfReportBox');
    if (cancel) { if (box) { box.innerHTML = ''; } return; }
    if (open) {
      if (!box) return;
      if (!isLoggedIn()) {
        box.innerHTML = '<div style="margin-top:8px;font-size:13.5px;color:var(--mu)">Please sign in to report an ad — signed-in reports keep the system honest.</div>';
        return;
      }
      box.innerHTML =
        '<div style="margin-top:10px;border:1px solid var(--ln);border-radius:12px;padding:12px">' +
        '<div style="font-weight:700;font-size:14px;margin-bottom:8px">Report this ad</div>' +
        '<select id="cfReportReason" style="width:100%;padding:8px;border:1px solid var(--ln);border-radius:8px;margin-bottom:8px">' +
        '<option>Scam or fraud</option><option>Prohibited item</option><option>Wrong category</option><option>Already sold</option><option>Offensive content</option><option>Other</option></select>' +
        '<textarea id="cfReportDetails" rows="2" placeholder="Anything the admin should know? (optional)" style="width:100%;padding:8px;border:1px solid var(--ln);border-radius:8px;margin-bottom:8px"></textarea>' +
        '<div style="display:flex;gap:8px"><button type="button" class="primary" data-cf-report-submit="' + escAttr(open.dataset.cfReport) + '">Send report</button>' +
        '<button type="button" data-cf-report-cancel style="background:none;border:1px solid var(--ln);border-radius:8px;padding:8px 12px;cursor:pointer">Cancel</button></div></div>';
      return;
    }
    if (submit) {
      var client = getClient();
      if (!client || !box) return;
      var reasonEl = document.getElementById('cfReportReason');
      var detEl = document.getElementById('cfReportDetails');
      submit.disabled = true; submit.textContent = 'Sending…';
      try {
        var uRes = await client.auth.getUser();
        var uid = uRes && uRes.data && uRes.data.user ? uRes.data.user.id : null;
        var ins = await client.from('listing_reports').insert([{
          listing_id: submit.dataset.cfReportSubmit,
          reporter_id: uid,
          reason: reasonEl ? reasonEl.value : 'Other',
          details: detEl && detEl.value.trim() ? detEl.value.trim() : null
        }]);
        if (ins.error) throw ins.error;
        box.innerHTML = '<div style="margin-top:10px;font-size:13.5px;color:#137333;font-weight:600">Thanks — reported. The admin will review this ad.</div>';
      } catch (err) {
        submit.disabled = false; submit.textContent = 'Send report';
        var msg = (err && err.message) || '';
        if ((err && err.code === '23505') || /duplicate|unique/i.test(msg)) {
          box.innerHTML = '<div style="margin-top:10px;font-size:13.5px;color:var(--mu)">You have already reported this ad — it is in the review queue.</div>';
        } else if (/listing_reports|relation|schema cache/i.test(msg)) {
          box.innerHTML = '<div style="margin-top:10px;font-size:13.5px;color:#B3261E">Reporting is not switched on yet — please try again soon.</div>';
        } else {
          box.innerHTML = '<div style="margin-top:10px;font-size:13.5px;color:#B3261E">Could not send the report: ' + safe(msg || 'unknown error') + '</div>';
        }
      }
    }
  });

  /* Tag click (Oct 29): clicking a #tag chip on an ad detail puts
     that tag in the single search bar and filters the marketplace
     to it — tags are a search tool, not decoration. */
  document.addEventListener('click', function (e) {
    var tg = e.target && e.target.closest ? e.target.closest('[data-cf-tag]') : null;
    if (!tg) return;
    try {
      var si = document.getElementById('searchInput');
      if (si) si.value = tg.getAttribute('data-cf-tag') || '';
      if (typeof savedOnly !== 'undefined') savedOnly = false;
      if (typeof closeModals === 'function') closeModals();
      if (typeof render === 'function') render();
      var mp = document.getElementById('marketplace');
      if (mp) mp.scrollIntoView({ behavior: 'smooth' });
    } catch (err) {}
  });

  /* Marketplace real boost button (v1.9): signed-in owners see a
     REAL "Boost · $2.99" on their own marketplace cards / detail
     view (rendered by the page's render() and the detail guard
     below). It opens the REAL Interac reserve flow — a Pending
     boosts row with a DB-generated BST code — mirroring the
     dashboard real flow's copy and behaviour. Logged-out viewers
     never see this button: they keep the page's EXISTING demo
     boost modal (fake Apple Pay/card, fanfare, fake boosted
     state), untouched. Gate, enforced at render AND at click
     time: signed-in + own listing + active listing. The boosts
     table's own-listing-only insert policy is the server-side
     backstop. cf-dashboard.js is never touched from here.
     Nov 6 (Martin's catch, same rule as the dashboard): an ad with
     a LIVE boost never offers this button — canRealBoost refuses
     boosted ads, so neither the detail view nor the marketplace
     card can invite an accidental second $2.99. The click handler
     also re-checks canRealBoost before opening the reserve modal. */
  function canRealBoost(x) {
    try {
      if (!x || !x.live) return false;
      if (x.boostedEffective) return false;
      if (!window.__cfMyId) return false;
      if (typeof loggedIn !== 'undefined' && !loggedIn) return false;
      return String(x.seller_id || '') !== '' && String(x.seller_id) === String(window.__cfMyId);
    } catch (e) {
      return false;
    }
  }
  /* Boost card checkout (Dec 8, 2026 — v1.22, ported from v1.19):
     the $2.99 Ad Boost Payment Link. The card button in
     openRealBoostModal only renders while this is a real link,
     mirroring the dashboard's stripeLinkReady() gate. */
  var CF_BOOST_PAYMENT_LINK = 'https://buy.stripe.com/8x26oA5vi8bMfLBfDM7wA01';
  function cfBoostCardReady() { return CF_BOOST_PAYMENT_LINK.indexOf('REPLACE_WITH') === -1; }
  function openRealBoostModal(x) {
    try {
      document.getElementById('detailTitle').textContent = 'Boost your ad';
      document.getElementById('detailBody').innerHTML =
        '<div style="max-width:440px;margin:0 auto">' +
        '<p>Boost <b>' + safe(x.title) + '</b> for <b>$2.99</b> — it jumps to the top of search and category pages for <b>7 days</b>, wearing a BOOSTED badge buyers cannot miss.</p>' +
        '<div class="notice" id="cfRealBoostErr" style="display:none"></div>' +
        (cfBoostCardReady() ? '<button class="primary" id="cfRealBoostCard" style="width:100%;line-height:1.35;height:auto;padding:12px 14px">Pay by card · $2.99</button>' : '') +
        '<button class="primary" id="cfRealBoostPay" style="width:100%;margin-top:10px;line-height:1.35;height:auto;padding:12px 14px">Reserve with Interac · $2.99</button>' +
        '<p style="color:#7a8499;font-size:13px;margin:12px 0 2px">Pay by card on Stripe, or reserve with Interac e-Transfer — card payments activate automatically</p>' +
        '</div>';
      if (typeof closeModals === 'function') closeModals();
      if (typeof openModal === 'function') openModal('detailModal');
      var cardBtn = document.getElementById('cfRealBoostCard');
      if (cardBtn) cardBtn.addEventListener('click', function () { payRealBoostByCard(x, cardBtn); });
      var payBtn = document.getElementById('cfRealBoostPay');
      if (payBtn) payBtn.addEventListener('click', function () { reserveRealBoost(x, payBtn); });
    } catch (err) {}
  }
  /* Marketplace boost sound: self-contained (same coin tones
     as the demo), resume-first so repeat plays on phones
     cannot be scheduled while the audio context is asleep. */
  function playMarketplaceBoostSound() {
    try {
      var C = window._cfMktBoostAc;
      if (!C || C.state === 'closed') C = window._cfMktBoostAc = new (window.AudioContext || window.webkitAudioContext)();
      var run = function () {
        try {
          var t0 = C.currentTime;
          function ping(at, fq, peak, dur) {
            var o = C.createOscillator(), o2 = C.createOscillator(), g = C.createGain();
            o.type = 'square'; o.frequency.value = fq; o2.type = 'square'; o2.frequency.value = fq * 1.007;
            g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(peak, at + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
            o.connect(g); o2.connect(g); g.connect(C.destination); o.start(at); o.stop(at + dur + 0.02); o2.start(at); o2.stop(at + dur + 0.02);
          }
          var gaps = [0.055, 0.065, 0.075, 0.085, 0.1, 0.115, 0.13], tt = t0;
          gaps.forEach(function (gp, i) { tt += gp; ping(tt, i % 2 ? 2093 : 1568, 0.05, 0.05); });
          ping(t0 + 0.80, 2637, 0.16, 0.5); ping(t0 + 0.80, 3520, 0.07, 0.4); ping(t0 + 0.80, 1046.5, 0.06, 0.5);
        } catch (e) {}
      };
      if (C.state === 'suspended') { try { C.resume().then(run).catch(run); } catch (e) { run(); } }
      else run();
    } catch (e) {}
  }
  async function reserveRealBoost(x, btn) {
    var orig = btn.textContent;
    var errEl = document.getElementById('cfRealBoostErr');
    function showErr(msg) {
      if (errEl) { errEl.textContent = msg; errEl.style.display = ''; }
    }
    try {
      /* Re-check the gate at click time: the button only renders
         for own active ads, but never trust render-time state for
         a money-adjacent insert. */
      if (!canRealBoost(x)) {
        showErr('This boost option is only available for your own active ads. Please reload the page and try again.');
        return;
      }
      var client = getClient();
      if (!client) {
        showErr('Could not reserve the boost: not connected. Please reload the page and try again.');
        return;
      }
      var userRes = await client.auth.getUser();
      var user = userRes && userRes.data && userRes.data.user;
      if (!user) {
        showErr('Please log in again to reserve a boost.');
        return;
      }
      var pauseCheck2 = await isPausedForNonAdmin(client, user);
      if (pauseCheck2) { showErr(pauseCheck2.note); return; }
      btn.disabled = true;
      btn.textContent = 'Reserving…';
      /* Mirror of the dashboard real reserve: the database
         generates the BST code (step-5 SQL default); the row is
         read back, and a code-less row is rolled back — Martin
         could never match its payment. No Stripe path exists here
         by design (Interac only in this build). */
      var ins = await client.from('boosts').insert([{
        listing_id: x.id, buyer_id: user.id,
        amount: 2.99, payment_method: 'etransfer', status: 'Pending'
      }]).select('id').single();
      if (ins.error || !ins.data || !ins.data.id) throw ins.error || new Error('Could not reserve the boost.');
      var codeRes = await client.from('boosts').select('payment_ref').eq('id', ins.data.id).maybeSingle();
      var bst = codeRes && codeRes.data && codeRes.data.payment_ref;
      if (codeRes.error || !bst) {
        try { await client.from('boosts').delete().eq('id', ins.data.id); } catch (e2) {}
        throw new Error('The step-5 SQL has not been run yet — boosts need it first (BST codes). Run supabase/cf-boost-migration.sql, then try again.');
      }
      document.getElementById('detailBody').innerHTML =
        '<div style="max-width:440px;margin:0 auto;text-align:center">' +
        '<div style="font-size:44px;line-height:1"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="width:44px;height:44px;vertical-align:middle"><path d="M3 17l6-6 4 4 8-8"/><path d="M14 7h7v7"/></svg></div>' +
        '<h3 style="margin:10px 0 6px">Payment sent — Martin activates your boost</h3>' +
        '<p>Send <b>$2.99</b> by Interac e-Transfer to <b>hello@classiflip.com</b> with <b>' + safe(bst) + '</b> in the message.<br>' +
        'Martin activates your boost, usually the same day — it then runs 7 days, pinned first in its category.</p>' +
        '<p>Boost ref: <b>' + safe(bst) + '</b> · Ad: ' + safe(x.title) + '</p>' +
        '<button class="primary" id="cfRealBoostDone">Done</button>' +
        '</div>';
      try { playMarketplaceBoostSound(); } catch (e3) {}
      var doneBtn = document.getElementById('cfRealBoostDone');
      if (doneBtn && typeof closeModals === 'function') doneBtn.addEventListener('click', function () { closeModals(); });
    } catch (err) {
      btn.disabled = false;
      btn.textContent = orig;
      showErr('Could not reserve the boost: ' + (err && err.message ? err.message : 'Something went wrong.'));
    }
  }
  async function payRealBoostByCard(x, btn) {
    var orig = btn.textContent;
    var errEl = document.getElementById('cfRealBoostErr');
    function showErr(msg) {
      if (errEl) { errEl.textContent = msg; errEl.style.display = ''; }
    }
    try {
      /* Same click-time gate as the Interac path: own active ads only. */
      if (!canRealBoost(x)) {
        showErr('This boost option is only available for your own active ads. Please reload the page and try again.');
        return;
      }
      var client = getClient();
      if (!client) {
        showErr('Could not reserve the boost: not connected. Please reload the page and try again.');
        return;
      }
      var userRes = await client.auth.getUser();
      var user = userRes && userRes.data && userRes.data.user;
      if (!user) {
        showErr('Please log in again to boost.');
        return;
      }
      var pauseCheck = await isPausedForNonAdmin(client, user);
      if (pauseCheck) { showErr(pauseCheck.note); return; }
      btn.disabled = true;
      btn.textContent = 'Opening secure checkout…';
      var ins = await client.from('boosts').insert([{
        listing_id: x.id, buyer_id: user.id,
        amount: 2.99, payment_method: 'stripe', status: 'Pending'
      }]).select('id').single();
      if (ins.error || !ins.data || !ins.data.id) throw ins.error || new Error('Could not reserve the boost.');
      var boostId = ins.data.id;
      var codeRes = await client.from('boosts').select('payment_ref').eq('id', boostId).maybeSingle();
      var bst = codeRes && codeRes.data && codeRes.data.payment_ref;
      if (codeRes.error || !bst) {
        try { await client.from('boosts').delete().eq('id', boostId); } catch (e2) {}
        throw new Error('The step-5 SQL has not been run yet — boosts need it first (BST codes). Run supabase/cf-boost-migration.sql, then try again.');
      }
      var payUrl = CF_BOOST_PAYMENT_LINK + '?client_reference_id=' + encodeURIComponent(boostId);
      var win = null;
      try { win = window.open(payUrl, '_blank'); } catch (e4) {}
      if (!win) window.location.href = payUrl;
      document.getElementById('detailBody').innerHTML =
        '<div style="max-width:440px;margin:0 auto;text-align:center">' +
        '<div style="font-size:44px;line-height:1"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="width:44px;height:44px;vertical-align:middle"><path d="M3 17l6-6 4 4 8-8"/><path d="M14 7h7v7"/></svg></div>' +
        '<h3 style="margin:10px 0 6px">Payment sent — Martin activates your boost</h3>' +
        '<p>You paid by card on Stripe — if the payment went through, your boost is in the queue as <b>' + safe(bst) + '</b>.<br>' +
        'Your boost activates automatically once payment clears — it then runs 7 days, pinned first in its category.</p>' +
        '<p>Boost ref: <b>' + safe(bst) + '</b> · Ad: ' + safe(x.title) + '</p>' +
        '<p style="color:#7a8499;font-size:13px">If you closed the checkout without paying, nothing was charged — your boost stays Pending until paid.</p>' +
        '<button class="primary" id="cfRealBoostDone">Done</button>' +
        '</div>';
      try { playMarketplaceBoostSound(); } catch (e3) {}
      var doneBtn = document.getElementById('cfRealBoostDone');
      if (doneBtn && typeof closeModals === 'function') doneBtn.addEventListener('click', function () { closeModals(); });
    } catch (err) {
      btn.disabled = false;
      btn.textContent = orig;
      showErr('Could not reserve the boost: ' + (err && err.message ? err.message : 'Something went wrong.'));
    }
  }
  document.addEventListener('click', function (e) {
    var rb = e.target && e.target.closest ? e.target.closest('[data-cf-real-boost]') : null;
    if (!rb) return;
    var raw = rb.dataset.cfRealBoost;
    if (!raw) return;
    var x = null;
    try {
      x = listings.find(function (y) { return String(y.id) === raw; });
    } catch (err) {
      x = null;
    }
    if (!x) return;
    if (!canRealBoost(x)) return;
    e.preventDefault();
    e.stopPropagation();
    openRealBoostModal(x);
  }, true);

  /* Keep the owner id fresh across sign-in/sign-out without a
     reload, so the real Boost button appears/disappears exactly
     with the session. Demo-preview sign-in (page flag only, no
     Supabase session) yields no id, so no real button — correctly,
     since no insert could succeed. Re-renders only when the id
     actually changes (INITIAL_SESSION fires once here). */
  try {
    var _authSubClient = getClient();
    if (_authSubClient && _authSubClient.auth && typeof _authSubClient.auth.onAuthStateChange === 'function') {
      _authSubClient.auth.onAuthStateChange(function (event, session) {
        var newId = (session && session.user) ? session.user.id : null;
        if (newId !== window.__cfMyId) {
          window.__cfMyId = newId;
          try { if (typeof render === 'function') render(); } catch (e) {}
          try { if (typeof renderFeatured === 'function') renderFeatured(); } catch (e) {}
        }
      });
    }
  } catch (e) {}


  /* ================================================================
     CARS FIELDS v1 (Nov 11, 2026) — spec:
     goals/classiflip-classifieds-marketplace/files/
     ClassiFlip_Cars_Fields_Spec.md. Structured car data lives in
     listings.specs (jsonb; migration pasted separately by Martin).
     Everything here is fail-soft: before the migration lands, rows
     simply have no specs and render exactly as before. The VIN is
     NEVER rendered on a public surface — only the seller's own
     dashboard editor and the admin approval queue may show it.
     ================================================================ */
  var CAR_LABELS = {
    body_type: { sedan: 'Sedan', coupe: 'Coupe', hatchback: 'Hatchback', wagon: 'Wagon', suv: 'SUV', crossover: 'Crossover', truck: 'Pickup truck', van: 'Van', minivan: 'Minivan', convertible: 'Convertible', other: 'Other' },
    vehicle_type: { used: 'Used', new: 'New', certified: 'Certified pre-owned' },
    transmission: { automatic: 'Automatic', manual: 'Manual', cvt: 'CVT', single: 'Single-speed (EV)', unknown: 'Don\'t know' },
    drivetrain: { fwd: 'FWD', rwd: 'RWD', awd: 'AWD', '4x4': '4x4', unknown: 'Don\'t know' },
    fuel: { gas: 'Gasoline', diesel: 'Diesel', hybrid: 'Hybrid', phev: 'Plug-in hybrid', ev: 'Electric', other: 'Other' },
    accidents: { none: 'None reported', reported: 'Reported - ask the seller', unsure: 'Not sure' },
    warranty: { factory: 'Factory warranty remaining', dealer: 'Dealer warranty', none: 'No warranty / as-is' },
    availability: { now: 'Available now', soon: 'Arriving soon', ordered: 'On order' }
  };
  var CAR_KEYS = ['year', 'make', 'model', 'trim', 'body_type', 'km', 'vehicle_type', 'colour', 'seats', 'doors', 'availability', 'transmission', 'drivetrain', 'fuel', 'engine_l', 'cylinders', 'accidents', 'safety_certified', 'warranty', 'report_url', 'report_available', 'stock_number', 'vin'];
  var HOME_KEYS = ['property_type', 'bedrooms', 'bathrooms', 'sqft', 'parking', 'laundry', 'lot_sqft', 'year_built', 'basement', 'heating', 'cooling', 'tour_url', 'taxes_annual', 'condo_fee_monthly', 'mls_number', 'available_date', 'lease_term', 'furnished', 'utilities_included', 'pets', 'viewings_ok'];
  var SVC_KEYS = ['svc_licensed', 'svc_insured', 'svc_years', 'svc_emergency', 'svc_certs', 'svc_avail_note', 'svc_booking_url', 'svc_areas', 'svc_payments', 'svc_price_list'];
  function parseSpecs(v) {
    var o = null;
    if (v && typeof v === 'object') o = v;
    else if (typeof v === 'string' && v) { try { o = JSON.parse(v); } catch (e) { o = null; } }
    if (!o || typeof o !== 'object') return {};
    var out = {};
    CAR_KEYS.concat(HOME_KEYS, SVC_KEYS).forEach(function (k) { if (o[k] !== undefined && o[k] !== null && o[k] !== '') out[k] = o[k]; });
    return out;
  }
  function carLabel(group, slug) {
    var m = CAR_LABELS[group] || {};
    return m[slug] || String(slug == null ? '' : slug);
  }
  function fmtKm(n) {
    var x = Number(n);
    return isNaN(x) ? '' : x.toLocaleString('en-CA');
  }
  /* Search text (spec 3.2): make/model/trim/labels/year/colour and
     the dealer stock number. The VIN is deliberately NEVER here. */
  function carSearchOf(sp) {
    if (!sp || !Object.keys(sp).length) return '';
    var parts = [sp.year, sp.make, sp.model, sp.trim, sp.colour, sp.stock_number,
      carLabel('body_type', sp.body_type), carLabel('transmission', sp.transmission),
      carLabel('drivetrain', sp.drivetrain), carLabel('fuel', sp.fuel),
      carLabel('vehicle_type', sp.vehicle_type), sp.body_type, sp.transmission, sp.drivetrain, sp.fuel];
    return parts.filter(Boolean).join(' ').toLowerCase();
  }
  function specRow(k, v) {
    return '<div class="spec-row"><span class="k">' + safe(k) + '</span><span class="v">' + safe(v) + '</span></div>';
  }
  function specGroup(title, rows) {
    if (!rows.length) return '';
    return '<div class="spec-card"><h4>' + safe(title) + '</h4><div class="spec-rows">' + rows.join('') + '</div></div>';
  }
  /* Detail spec sections (spec 4.2): rows only for present values,
     groups hidden when empty. report_url becomes the View-history-
     report link row; report_available (no URL) adds the request
     button under the sections (live rows only — never in preview). */
  function carSectionsHtml(x) {
    if (!x || x.category !== 'Cars') return '';
    var sp = x.specs || {};
    if (!Object.keys(sp).length) return '';
    var b = [], g = [], h = [];
    if (sp.year) b.push(specRow('Year', sp.year));
    var mm = [sp.make, sp.model].filter(Boolean).join(' ');
    if (mm) b.push(specRow('Make & model', mm + (sp.trim ? ' ' + sp.trim : '')));
    if (sp.body_type) b.push(specRow('Body type', carLabel('body_type', sp.body_type)));
    if (sp.km != null && sp.km !== '') b.push(specRow('Kilometres', fmtKm(sp.km) + ' km'));
    if (sp.vehicle_type) b.push(specRow('Vehicle type', carLabel('vehicle_type', sp.vehicle_type)));
    if (sp.colour) b.push(specRow('Colour', sp.colour));
    if (sp.seats) b.push(specRow('Seats', sp.seats));
    if (sp.doors) b.push(specRow('Doors', sp.doors));
    if (sp.transmission && sp.transmission !== 'unknown') g.push(specRow('Transmission', carLabel('transmission', sp.transmission)));
    if (sp.drivetrain && sp.drivetrain !== 'unknown') g.push(specRow('Drivetrain', carLabel('drivetrain', sp.drivetrain)));
    if (sp.fuel) g.push(specRow('Fuel', carLabel('fuel', sp.fuel)));
    if (sp.engine_l) g.push(specRow('Engine', sp.engine_l + ' L'));
    if (sp.cylinders) g.push(specRow('Cylinders', sp.cylinders === 'none' ? 'None (electric)' : sp.cylinders));
    if (sp.accidents) h.push(specRow('Accident history', carLabel('accidents', sp.accidents)));
    if (sp.safety_certified) h.push(specRow('Safety certified', '\u2713 Certified (Ontario)'));
    if (sp.warranty) h.push(specRow('Warranty', carLabel('warranty', sp.warranty)));
    if (sp.report_url) h.push('<div class="spec-row"><span class="k">History report</span><span class="v"><a href="' + escAttr(sp.report_url) + '" target="_blank" rel="noopener">View history report</a></span></div>');
    else if (sp.report_available) h.push(specRow('History report', 'Available on request'));
    var out = specGroup('The Basics', b) + specGroup('Running Gear', g) + specGroup('History & Honesty', h);
    if (sp.report_available && !sp.report_url && x.id && x.live) {
      out += '<button type="button" class="rr-btn" data-cf-rr-open="' + escAttr(x.id) + '">Request history report</button>';
    }
    return out;
  }
  /* Availability pill (spec 4.2): now/soon only; "On order" gets
     no pill by design. */
  function carAvailPill(x) {
    if (!x || x.category !== 'Cars' || !x.specs) return '';
    if (x.specs.availability === 'now') return '<div><span class="avail-pill now">\u25cf Available now</span></div>';
    if (x.specs.availability === 'soon') return '<div><span class="avail-pill soon">Arriving soon</span></div>';
    return '';
  }
  /* Card chips (spec 4.1): km, transmission, drivetrain — max 3,
     in that priority order, hidden entirely when empty. */
  function carChipsHtml(x) {
    if (!x || x.category !== 'Cars' || !x.specs) return '';
    var sp = x.specs, chips = [];
    if (sp.km != null && sp.km !== '') chips.push(fmtKm(sp.km) + ' km');
    if (sp.transmission && sp.transmission !== 'unknown') chips.push(carLabel('transmission', sp.transmission));
    if (sp.drivetrain && sp.drivetrain !== 'unknown') chips.push(carLabel('drivetrain', sp.drivetrain));
    if (!chips.length) return '';
    return '<div class="car-chips">' + chips.map(function (c) { return '<span>' + safe(c) + '</span>'; }).join('') + '</div>';
  }
  /* Seller-block extras (spec 4.2 item 10): the Stock # line for
     dealer ads, plus the slot the Call-dealership button fills
     asynchronously (number comes ONLY from the business's own
     published business_profiles row — never scraped from the ad). */
  function carSellerBlockHtml(x) {
    if (!x || x.category !== 'Cars') return '';
    var sp = x.specs || {}, out = '';
    if (sp.stock_number) out += '<div class="meta" style="margin-top:10px"><span>Stock # ' + safe(sp.stock_number) + '</span></div>';
    out += '<span id="cfCallSlot"></span>';
    return out;
  }
  async function fillDealerCall(x) {
    var slot = document.getElementById('cfCallSlot');
    if (!slot || !x || x.category !== 'Cars' || !x.seller_id) return;
    var client = getClient();
    if (!client) return;
    try {
      var res = await client.from('business_profiles').select('business_phone').eq('id', x.seller_id).maybeSingle();
      if (!res || res.error || !res.data || !res.data.business_phone) return;
      var tel = String(res.data.business_phone).replace(/[^+\d]/g, '');
      if (!tel) return;
      slot.innerHTML = '<a class="primary" href="tel:' + escAttr(tel) + '" style="display:inline-block;margin-top:10px;text-decoration:none;padding:10px 16px">Call dealership</a>';
    } catch (e) {}
  }

  /* ---- Services Pro Unlimited extras (Nov 14, 2026) ----
     Spec: ClassiFlip_Services_Fields_Spec.md. Pro holders get
     ad-level extras in listings.specs (svc_* keys) plus their
     published business contact surfaced on the ad itself. Gating:
     post time reads the poster's OWN orders (pkgFetchOrders); read
     time reads the public cf_seller_pro view, so a lapsed month
     hides the extras everywhere and a renewal restores them — the
     data in specs is never deleted. */
  function svcIsProOrder(o) {
    return !!o && pkgFamilyOf(o.package) === 'services';
  }
  function _chk(id) { var n = document.getElementById(id); return !!(n && n.checked); }
  function svcRefresh() {
    /* Post-form reveal; runs beside pkgRefresh in the same wrap. */
    try {
      var box = document.getElementById('svcSpecsField');
      if (!box) return;
      var catEl = document.getElementById('adCategory');
      if (!catEl || catEl.value !== 'Services' || !isLoggedIn()) {
        box.classList.remove('show'); window.__cfSvcPro = false; return;
      }
      var client = getClient(); if (!client) { box.classList.remove('show'); return; }
      client.auth.getUser().then(function (ur) {
        var u = ur && ur.data && ur.data.user;
        if (!u) { box.classList.remove('show'); window.__cfSvcPro = false; return; }
        pkgFetchOrders(client, u.id).then(function (orders) {
          var pro = (orders || []).some(svcIsProOrder);
          window.__cfSvcPro = pro;
          var c2 = document.getElementById('adCategory');
          box.classList.toggle('show', pro && !!c2 && c2.value === 'Services');
          if (pro) svcEnsureRows();
        }).catch(function () {});
      }).catch(function () {});
    } catch (e) {}
  }
  function svcRowHtml(name, price) {
    return '<div class="svc-row" style="display:flex;gap:8px;margin-bottom:6px"><input class="svc-name" maxlength="60" placeholder="Service" value="' + escAttr(name || '') + '" style="flex:1.4;min-width:0"><input class="svc-price" maxlength="24" placeholder="Price" value="' + escAttr(price || '') + '" style="flex:1;min-width:0"></div>';
  }
  function svcEnsureRows() {
    var wrap = document.getElementById('svcPriceRows');
    if (!wrap || wrap.children.length) return;
    wrap.innerHTML = svcRowHtml('', '') + svcRowHtml('', '');
    var add = document.getElementById('svcAddRow');
    if (add && !add.__cfSvcBound) {
      add.__cfSvcBound = true;
      add.addEventListener('click', function () {
        if (wrap.children.length >= 8) return;
        var d = document.createElement('div');
        d.innerHTML = svcRowHtml('', '');
        wrap.appendChild(d.firstChild);
        if (wrap.children.length >= 8) add.style.display = 'none';
      });
    }
  }
  function collectSvcSpecs() {
    if (!window.__cfSvcPro) return null;
    var sp = {};
    var rows = [];
    document.querySelectorAll('#svcPriceRows .svc-row').forEach(function (r) {
      var n = r.querySelector('.svc-name'), pr = r.querySelector('.svc-price');
      var name = n ? n.value.trim() : '', price = pr ? pr.value.trim() : '';
      if (name) rows.push({ service: name.slice(0, 60), price: price.slice(0, 24) });
    });
    if (rows.length) sp.svc_price_list = rows.slice(0, 8);
    if (_chk('svcLicensed')) sp.svc_licensed = true;
    if (_chk('svcInsured')) sp.svc_insured = true;
    var yrs = _cn('svcYears'); if (yrs != null && yrs >= 0) sp.svc_years = yrs;
    var certs = _cv('svcCerts'); if (certs) sp.svc_certs = certs.slice(0, 80);
    var areas = _cv('svcAreas').split(',').map(function (a) { return a.trim(); }).filter(Boolean).slice(0, 6);
    if (areas.length) sp.svc_areas = areas;
    if (_chk('svcEmergency')) sp.svc_emergency = true;
    var note = _cv('svcAvailNote'); if (note) sp.svc_avail_note = note.slice(0, 60);
    var url = _cv('svcBookingUrl');
    if (url) { if (!/^https?:\/\//i.test(url)) url = 'https://' + url; sp.svc_booking_url = url; }
    var pays = [];
    document.querySelectorAll('.svc-pay:checked').forEach(function (c) { pays.push(c.value); });
    if (pays.length) sp.svc_payments = pays;
    return Object.keys(sp).length ? sp : null;
  }
  function svcSectionsHtml(x) {
    if (!x || x.category !== 'Services') return '';
    return '<div id="cfSvcSlot"></div>';
  }
  function svcContactSlotHtml(x) {
    if (!x || x.category !== 'Services') return '';
    return '<span id="cfSvcContactSlot"></span>';
  }
  async function fillSvcExtras(x) {
    var slot = document.getElementById('cfSvcSlot');
    if (!slot || !x || x.category !== 'Services' || !x.seller_id) return;
    var client = getClient();
    if (!client) return;
    try {
      var pr = await client.from('cf_seller_pro').select('svc_pro').eq('seller_id', x.seller_id).maybeSingle();
      if (!pr || pr.error || !pr.data || !pr.data.svc_pro) return;
      var sp = x.specs || {};
      var inner = '';
      var badges = [];
      if (sp.svc_licensed) badges.push('Licensed \u2713');
      if (sp.svc_insured) badges.push('Insured \u2713');
      if (sp.svc_years != null && sp.svc_years !== '') badges.push(sp.svc_years + ' yrs in business');
      if (sp.svc_emergency) badges.push('Emergency / 24-7');
      if (badges.length) inner += '<div class="car-chips" style="margin:0 0 10px">' + badges.map(function (b) { return '<span>' + safe(b) + '</span>'; }).join('') + '</div>';
      if (Array.isArray(sp.svc_price_list)) {
        sp.svc_price_list.forEach(function (r) {
          if (r && r.service) inner += specRow(r.service, r.price || '');
        });
      }
      if (sp.svc_certs) inner += specRow('Certifications', sp.svc_certs);
      if (sp.svc_avail_note) inner += specRow('Availability', sp.svc_avail_note);
      if (Array.isArray(sp.svc_areas) && sp.svc_areas.length) {
        inner += '<div style="margin-top:10px"><div style="font-size:12px;color:var(--muted);margin-bottom:4px">Service area</div><div class="car-chips">' + sp.svc_areas.map(function (a) { return '<span>' + safe(a) + '</span>'; }).join('') + '</div></div>';
      }
      if (Array.isArray(sp.svc_payments) && sp.svc_payments.length) {
        inner += '<div style="margin-top:10px"><div style="font-size:12px;color:var(--muted);margin-bottom:4px">Payment methods</div><div class="car-chips">' + sp.svc_payments.map(function (a) { return '<span>' + safe(a) + '</span>'; }).join('') + '</div></div>';
      }
      if (inner) {
        slot.innerHTML = '<div class="spec-card"><h4>Service details</h4><div class="spec-rows">' + inner + '</div></div>';
      }
      var cslot = document.getElementById('cfSvcContactSlot');
      if (cslot) {
        var out = '';
        var bp = await client.from('business_profiles').select('business_phone,website,hours').eq('id', x.seller_id).maybeSingle();
        var d = (bp && !bp.error && bp.data) ? bp.data : null;
        if (d && d.business_phone) {
          var tel = String(d.business_phone).replace(/[^+\d]/g, '');
          if (tel) out += '<a class="primary" href="tel:' + escAttr(tel) + '" style="display:inline-block;margin-top:10px;text-decoration:none;padding:10px 16px">Call business</a> ';
        }
        if (sp.svc_booking_url) {
          out += '<a class="primary" href="' + escAttr(sp.svc_booking_url) + '" target="_blank" rel="noopener" style="display:inline-block;margin-top:10px;text-decoration:none;padding:10px 16px;background:var(--surface-2);color:var(--ink);border:1px solid var(--line)">Book / Get a quote</a>';
        }
        if (d && d.website) {
          var w = String(d.website);
          var wref = /^https?:\/\//i.test(w) ? w : 'https://' + w;
          out += '<div class="meta" style="margin-top:10px"><span>Website: <a href="' + escAttr(wref) + '" target="_blank" rel="noopener">' + safe(w) + '</a></span></div>';
        }
        if (d && typeof d.hours === 'string' && d.hours) {
          out += '<div class="meta" style="margin-top:6px"><span>Hours: ' + safe(d.hours) + '</span></div>';
        }
        cslot.innerHTML = out;
      }
    } catch (e) {}
  }

  /* Dealer brand block (Nov 11): the seller's logo + name + tagline in a card
     inside the gallery column, under the photos - fills the white space and
     gives business sellers visible branding on every ad page. Business
     sellers only: private sellers have no business_profiles row, so the
     slot simply stays empty. Styles are self-injected (same pattern as the
     report modal) so markup and CSS can never be separated by an upload. */
  function galleryWithBrand(x) {
    var gal = detailGalleryMarkup(x);
    if (gal && gal.slice(-6) === '</div>') gal = gal.slice(0, -6) + '<div id="cfBrandSlot"></div></div>';
    return gal;
  }
  async function fillDealerBrand(x) {
    var slot = document.getElementById('cfBrandSlot');
    if (!slot || !x || !x.seller_id) return;
    if (!document.getElementById('cfBrandStyle')) { var st = document.createElement('style'); st.id = 'cfBrandStyle'; st.textContent = '.dealer-brand{display:flex;gap:12px;align-items:center;margin-top:14px;padding:12px 14px;border:1px solid var(--line);border-radius:14px;background:var(--surface-2)}.dealer-brand img{max-width:118px;max-height:54px;object-fit:contain;flex:0 0 auto}.dealer-brand .db-name{font-weight:800;font-size:15px;line-height:1.25}.dealer-brand .db-tag{color:var(--muted);font-size:12.5px;margin-top:2px}'; document.head.appendChild(st); }
    var client = getClient();
    if (!client) return;
    try {
      var res = await client.from('business_profiles').select('display_name,tagline,logo_url').eq('id', x.seller_id).maybeSingle();
      if (!res || res.error || !res.data || !res.data.logo_url) return;
      var d = res.data;
      slot.innerHTML = '<div class="dealer-brand"><img src="' + escAttr(d.logo_url) + '" alt="">' + '<div><div class="db-name">' + safe(d.display_name || '') + '</div>' + (d.tagline ? '<div class="db-tag">' + safe(d.tagline) + '</div>' : '') + '</div></div>';
    } catch (e) {}
  }

  /* ---- Post-form collection + validation (spec sections 1-2) ---- */
  function _cv(id) { var el = document.getElementById(id); return el ? String(el.value).trim() : ''; }
  function _cn(id) { var v = _cv(id).replace(/[,\s]/g, ''); if (v === '') return null; var n = Number(v); return isNaN(n) ? null : n; }
  function collectCarSpecs() {
    var sp = {};
    var year = _cn('car_year'); if (year != null) sp.year = Math.round(year);
    var make = _cv('car_make'); if (make) sp.make = make.slice(0, 40);
    var model = _cv('car_model'); if (model) sp.model = model.slice(0, 40);
    var trim = _cv('car_trim'); if (trim) sp.trim = trim.slice(0, 30);
    var bt = _cv('car_body_type'); if (bt) sp.body_type = bt;
    var km = _cn('car_km'); if (km != null) sp.km = Math.round(km);
    sp.vehicle_type = _cv('car_vehicle_type') || 'used';
    sp.availability = _cv('car_availability') || 'now';
    var colour = _cv('car_colour'); if (colour) sp.colour = colour.slice(0, 30);
    var seats = _cn('car_seats'); if (seats != null) sp.seats = Math.round(seats);
    var doors = _cn('car_doors'); if (doors != null) sp.doors = Math.round(doors);
    var tr = _cv('car_transmission'); if (tr) sp.transmission = tr;
    var dr = _cv('car_drivetrain'); if (dr) sp.drivetrain = dr;
    var fu = _cv('car_fuel'); if (fu) sp.fuel = fu;
    var eng = _cv('car_engine_l'); if (eng !== '') { var en = Number(eng); if (!isNaN(en)) sp.engine_l = en; }
    var cyl = _cv('car_cylinders'); if (cyl) sp.cylinders = (cyl === 'none') ? 'none' : (parseInt(cyl, 10) || cyl);
    var acc = _cv('car_accidents'); if (acc) sp.accidents = acc;
    var safetyEl = document.getElementById('car_safety'); if (safetyEl && safetyEl.checked) sp.safety_certified = true;
    var war = _cv('car_warranty'); if (war) sp.warranty = war;
    var rurl = _cv('car_report_url'); if (rurl) sp.report_url = rurl;
    var raEl = document.getElementById('car_report_available'); if (raEl && raEl.checked) sp.report_available = true;
    var stock = _cv('car_stock_number'); if (stock) sp.stock_number = stock.slice(0, 20);
    var vin = _cv('car_vin').toUpperCase(); if (vin) sp.vin = vin;
    return sp;
  }
  function validateCarSpecs(sp) {
    if (!sp) return 'Car details are missing - please reopen the form and try again.';
    var maxYear = new Date().getFullYear() + 1;
    if (!sp.year || sp.year < 1930 || sp.year > maxYear) return 'Add the car\'s year (1930-' + maxYear + ') - it is required for Cars.';
    if (!sp.make) return 'Add the make (e.g. Ford) - it is required for Cars.';
    if (!sp.model) return 'Add the model (e.g. F-150) - it is required for Cars.';
    if (!sp.body_type) return 'Pick a body type - it is required for Cars.';
    if (sp.km == null || sp.km < 0 || sp.km > 2000000) return 'Add the kilometres (0-2,000,000) - it is required for Cars.';
    if (sp.engine_l != null && (sp.engine_l < 0.5 || sp.engine_l > 10)) return 'Engine size must be between 0.5 and 10.0 litres.';
    if (sp.seats != null && (sp.seats < 1 || sp.seats > 12)) return 'Seats must be between 1 and 12.';
    if (sp.doors != null && (sp.doors < 2 || sp.doors > 6)) return 'Doors must be between 2 and 6.';
    if (sp.vin && !/^[A-HJ-NPR-Z0-9]{17}$/.test(sp.vin)) return 'The VIN must be exactly 17 characters (the letters I, O and Q are never used in a VIN).';
    if (sp.report_url && !/^https?:\/\//i.test(sp.report_url)) return 'The history report link must start with http:// or https://.';
    return '';
  }
  /* Form sync: Dealer Desk + the dealer report nudge show only when
     posting as a dealer. Chains onto the package-aware form updater
     (the package section above already wrapped it once). */
  function syncCarForm() {
    try {
      var cat = document.getElementById('adCategory');
      var isCar = !!(cat && cat.value === 'Cars');
      var sellerEl = document.getElementById('carSellerType');
      var isDealer = isCar && !!sellerEl && sellerEl.value === 'dealer';
      var desk = document.getElementById('dealerDeskField');
      if (desk) desk.hidden = !isDealer;
      var nudge = document.getElementById('carDealerNudge');
      if (nudge) nudge.hidden = !isDealer;
    } catch (e) {}
  }
  try {
    if (typeof updateCarPostingFields === 'function') {
      var _ucpfCars = updateCarPostingFields;
      updateCarPostingFields = function () { _ucpfCars(); syncCarForm(); };
    }
    var _sellerSel = document.getElementById('carSellerType');
    if (_sellerSel) _sellerSel.addEventListener('change', syncCarForm);
    var _kmEl = document.getElementById('car_km');
    if (_kmEl) _kmEl.addEventListener('input', function () {
      var hint = document.getElementById('carKmHint');
      if (!hint) return;
      var v = Number(String(_kmEl.value).replace(/[,\s]/g, ''));
      if (v > 0 && v < 100) { hint.textContent = 'That\'s very low - double-check the odometer.'; hint.hidden = false; }
      else hint.hidden = true;
    });
    syncCarForm();
  } catch (e) {}
  /* Required-five gate at the PREVIEW step too (the logged-out demo
     flow included): this capture-phase listener runs before the
     page's own submit handler, so an incomplete car never reaches
     the preview. postAd() re-validates on the real post. */
  document.addEventListener('submit', function (e) {
    if (!e.target || e.target.id !== 'postForm') return;
    var cat = document.getElementById('adCategory');
    if (!cat) return;
    var err = null;
    if (cat.value === 'Cars') err = validateCarSpecs(collectCarSpecs());
    else if (cat.value === 'Homes' || cat.value === 'Rentals') err = validateHomeSpecs(collectHomeSpecs(), cat.value);
    else return;
    if (!err) return;
    e.preventDefault();
    e.stopPropagation();
    var notice = document.getElementById('postNotice');
    if (notice) { notice.textContent = err; notice.style.display = ''; }
  }, true);
  /* Public surface for the page's own renders (preview, grid cards,
     search text): window.CFCars. */
  window.CFCars = {
    collect: collectCarSpecs,
    validate: validateCarSpecs,
    sectionsHtml: carSectionsHtml,
    chipsHtml: carChipsHtml,
    availPill: carAvailPill,
    vehicleTypeLabel: function () { return carLabel('vehicle_type', _cv('car_vehicle_type') || 'used'); },
    labels: CAR_LABELS
  };

  /* ---- Homes & Rentals structured specs (spec Nov 11, 2026) ----
     Same architecture as Cars: values live in listings.specs under
     HOME_KEYS; labels map client-side via HOME_LABELS. Required cores:
     Homes = property type, bedrooms, bathrooms, interior size;
     Rentals = bedrooms, bathrooms, available date. */
  var HOME_LABELS = {
    property_type: { detached: 'Detached house', semi: 'Semi-detached', townhouse: 'Townhouse', condo: 'Condo / Apartment', duplex: 'Duplex / Multi-unit', other: 'Other' },
    parking: { garage: 'Garage', driveway: 'Driveway', underground: 'Underground', street: 'Street', none: 'None' },
    laundry: { in_unit: 'In-unit', in_building: 'In building', none: 'None' },
    basement: { finished: 'Finished', partial: 'Partly finished', unfinished: 'Unfinished', none: 'None' },
    heating: { forced_air_gas: 'Forced air (natural gas)', electric: 'Electric / baseboard', radiant: 'Radiant / hot water', heat_pump: 'Heat pump', oil: 'Oil', other: 'Other' },
    cooling: { central: 'Central air', window: 'Window unit(s)', none: 'No A/C' },
    lease_term: { '12_plus': '12 months or longer', short: 'Short term (under 12 months)', month_to_month: 'Month-to-month', flexible: 'Flexible' },
    furnished: { unfurnished: 'Unfurnished', partly: 'Partly furnished', furnished: 'Furnished' },
    pets: { welcome: 'Pets welcome', cats: 'Cats only', dogs: 'Dogs only', no: 'No pets', ask: 'Ask the landlord' },
    utilities: { heat: 'Heat', water: 'Water', hydro: 'Hydro', internet: 'Internet', parking: 'Parking' }
  };
  function homeLabel(group, slug) {
    if (!slug) return '';
    var m = HOME_LABELS[group];
    return (m && m[slug]) || String(slug);
  }
  function collectHomeSpecs() {
    var catEl = document.getElementById('adCategory');
    var cat = catEl ? catEl.value : '';
    var sp = {};
    var pt = _cv('home_property_type'); if (pt) sp.property_type = pt;
    var bd = _cn('home_bedrooms'); if (bd != null) sp.bedrooms = Math.round(bd);
    var ba = _cn('home_bathrooms'); if (ba != null) sp.bathrooms = ba;
    var sq = _cn('home_sqft'); if (sq != null) sp.sqft = Math.round(sq);
    var pk = _cv('home_parking'); if (pk) sp.parking = pk;
    var ld = _cv('home_laundry'); if (ld) sp.laundry = ld;
    if (cat === 'Homes') {
      var lot = _cn('home_lot_sqft'); if (lot != null) sp.lot_sqft = Math.round(lot);
      var yb = _cn('home_year_built'); if (yb != null) sp.year_built = Math.round(yb);
      var bs = _cv('home_basement'); if (bs) sp.basement = bs;
      var ht = _cv('home_heating'); if (ht) sp.heating = ht;
      var cl = _cv('home_cooling'); if (cl) sp.cooling = cl;
      var tu = _cv('home_tour_url'); if (tu) sp.tour_url = tu.slice(0, 300);
      var tx = _cn('home_taxes_annual'); if (tx != null) sp.taxes_annual = Math.round(tx);
      if (pt === 'condo') { var cf = _cn('home_condo_fee_monthly'); if (cf != null) sp.condo_fee_monthly = Math.round(cf); }
      var mls = _cv('home_mls_number').toUpperCase(); if (mls) sp.mls_number = mls.slice(0, 12);
    }
    if (cat === 'Rentals') {
      var ad = _cv('home_available_date'); if (ad) sp.available_date = ad;
      sp.lease_term = _cv('home_lease_term') || '12_plus';
      sp.furnished = _cv('home_furnished') || 'unfurnished';
      var utils = [];
      var boxes = document.querySelectorAll('input[name="home_util"]:checked');
      var known = HOME_LABELS.utilities;
      for (var i = 0; i < boxes.length; i++) { if (known[boxes[i].value]) utils.push(boxes[i].value); }
      if (utils.length) sp.utilities_included = utils;
      var pets = _cv('home_pets'); if (pets) sp.pets = pets;
    }
    var vok = document.getElementById('home_viewings_ok');
    sp.viewings_ok = vok ? !!vok.checked : true;
    return sp;
  }
  function validateHomeSpecs(sp, cat) {
    if (!sp) return 'Property details are missing - please reopen the form and try again.';
    if (cat === 'Homes' && !sp.property_type) return 'Pick a property type - it is required for Homes.';
    if (sp.bedrooms == null) return 'Add the bedrooms - it is required.';
    if (sp.bedrooms < 0 || sp.bedrooms > 10) return 'Bedrooms must be between 0 (bachelor) and 10.';
    if (sp.bathrooms == null) return 'Add the bathrooms - it is required.';
    if (sp.bathrooms < 1 || sp.bathrooms > 10 || (sp.bathrooms * 2) % 1 !== 0) return 'Bathrooms must be 1 to 10, in half steps (e.g. 2.5).';
    if (cat === 'Homes') {
      if (sp.sqft == null) return 'Add the interior size in square feet - it is required for Homes.';
      if (sp.sqft < 100 || sp.sqft > 50000) return 'Interior size must be between 100 and 50,000 sq ft.';
      if (sp.lot_sqft != null && (sp.lot_sqft < 200 || sp.lot_sqft > 1000000)) return 'Lot size must be between 200 and 1,000,000 sq ft.';
      var maxYB = new Date().getFullYear() + 1;
      if (sp.year_built != null && (sp.year_built < 1800 || sp.year_built > maxYB)) return 'Year built must be between 1800 and ' + maxYB + '.';
      if (sp.taxes_annual != null && (sp.taxes_annual < 0 || sp.taxes_annual > 250000)) return 'Property taxes must be between $0 and $250,000 per year.';
      if (sp.condo_fee_monthly != null && (sp.condo_fee_monthly < 0 || sp.condo_fee_monthly > 10000)) return 'Condo fee must be between $0 and $10,000 per month.';
      if (sp.mls_number && !/^[A-Z0-9-]{1,12}$/.test(sp.mls_number)) return 'The MLS # should be letters, numbers or dashes, up to 12 characters - or leave it blank.';
      if (sp.tour_url && !/^https?:\/\//i.test(sp.tour_url)) return 'The virtual tour link must start with http:// or https:// - or leave it blank.';
    }
    if (cat === 'Rentals') {
      if (sp.sqft != null && (sp.sqft < 100 || sp.sqft > 50000)) return 'Interior size must be between 100 and 50,000 sq ft.';
      if (!sp.available_date) return 'Add the available date - it is required for Rentals.';
      var d = new Date(sp.available_date + 'T00:00:00');
      if (isNaN(d.getTime())) return 'The available date does not look right.';
      var maxD = new Date(); maxD.setMonth(maxD.getMonth() + 18);
      if (d > maxD) return 'The available date is more than 18 months out - please check it.';
    }
    return null;
  }
  /* Search text: property type / beds / baths words buyers type. */
  function homeSearchOf(sp) {
    if (!sp || !Object.keys(sp).length) return '';
    var parts = [homeLabel('property_type', sp.property_type), sp.property_type,
      homeLabel('basement', sp.basement), homeLabel('heating', sp.heating),
      homeLabel('cooling', sp.cooling), homeLabel('parking', sp.parking),
      homeLabel('furnished', sp.furnished), homeLabel('pets', sp.pets), sp.mls_number];
    if (sp.bedrooms != null) { parts.push(sp.bedrooms + ' bed'); parts.push(sp.bedrooms + ' bedroom'); parts.push(sp.bedrooms + ' bedrooms'); if (Number(sp.bedrooms) === 0) parts.push('bachelor studio'); }
    if (sp.bathrooms != null) { parts.push(sp.bathrooms + ' bath'); parts.push(sp.bathrooms + ' bathroom'); }
    return parts.filter(Boolean).join(' ');
  }
  /* Card chips (spec 5.1): beds, baths, size - max 3, in that order. */
  function homeChipsHtml(x) {
    if (!x || (x.category !== 'Homes' && x.category !== 'Rentals') || !x.specs) return '';
    var sp = x.specs, chips = [];
    if (sp.bedrooms != null && sp.bedrooms !== '') chips.push(Number(sp.bedrooms) === 0 ? 'Bachelor' : sp.bedrooms + ' bd');
    if (sp.bathrooms != null && sp.bathrooms !== '') chips.push(sp.bathrooms + ' ba');
    if (sp.sqft) chips.push(fmtKm(sp.sqft) + ' sq ft');
    if (!chips.length) return '';
    return '<div class="car-chips">' + chips.map(function (c) { return '<span>' + safe(c) + '</span>'; }).join('') + '</div>';
  }
  function homeAvailText(dstr) {
    var d = new Date(dstr + 'T00:00:00');
    if (isNaN(d.getTime())) return '';
    var today = new Date(); today.setHours(0, 0, 0, 0);
    if (d <= today) return 'Available now';
    return 'Available ' + d.toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });
  }
  /* Rental availability pill beside the price (spec 5.2 item 3). */
  function rentalAvailPill(x) {
    if (!x || x.category !== 'Rentals' || !x.specs || !x.specs.available_date) return '';
    var d = new Date(x.specs.available_date + 'T00:00:00');
    if (isNaN(d.getTime())) return '';
    var today = new Date(); today.setHours(0, 0, 0, 0);
    if (d <= today) return '<div><span class="avail-pill now">\u25cf Available now</span></div>';
    return '<div><span class="avail-pill soon">' + safe(homeAvailText(x.specs.available_date)) + '</span></div>';
  }
  /* Detail facts (spec 5.2): Basics + Property/Costs (Homes) or
     The Lease (Rentals); groups with no values hide entirely. */
  /* Location section (Photon, Nov 22, 2026): sits right after the
     Facts & features groups in the detail view. Exact address shows
     only when the seller stored one and did not choose area-only. */
  function addressSectionHtml(x) {
    if (!x || (x.category !== 'Homes' && x.category !== 'Rentals')) return '';
    if (x.show_area_only) return '<div class="spec-card"><div style="font-size:13.5px;padding:4px 0"><div style="color:var(--mu);margin-bottom:2px">Location</div><div style="font-weight:600">' + safe(x.location || 'Mississauga') + ' \u2014 exact address hidden by the seller (area only)</div></div></div>';
    if (x.address_text) { var _at = String(x.address_text); var _ci = _at.indexOf(', '); var _l1 = _ci > 0 ? _at.slice(0, _ci) : _at; var _l2 = _ci > 0 ? _at.slice(_ci + 2) : ''; return '<div class="spec-card"><div style="font-size:13.5px;padding:4px 0"><div style="color:var(--mu);margin-bottom:2px">Address</div><div style="font-weight:700">' + safe(_l1) + '</div>' + (_l2 ? '<div style="font-weight:600">' + safe(_l2) + '</div>' : '') + '</div></div>'; }
    return '';
  }
  function homeSectionsHtml(x) {
    if (!x || (x.category !== 'Homes' && x.category !== 'Rentals') || !x.specs) return '';
    var sp = x.specs;
    if (!Object.keys(sp).length) return '';
    var b = [];
    if (sp.property_type) b.push(specRow('Property type', homeLabel('property_type', sp.property_type)));
    if (sp.bedrooms != null && sp.bedrooms !== '') b.push(specRow('Bedrooms', Number(sp.bedrooms) === 0 ? 'Bachelor / studio' : sp.bedrooms));
    if (sp.bathrooms != null && sp.bathrooms !== '') b.push(specRow('Bathrooms', sp.bathrooms));
    if (sp.sqft) b.push(specRow('Interior size', fmtKm(sp.sqft) + ' sq ft'));
    if (sp.parking) b.push(specRow('Parking', homeLabel('parking', sp.parking)));
    if (sp.laundry) b.push(specRow('Laundry', homeLabel('laundry', sp.laundry)));
    var out = specGroup('The Basics', b);
    if (x.category === 'Homes') {
      var p = [];
      if (sp.lot_sqft) p.push(specRow('Lot size', fmtKm(sp.lot_sqft) + ' sq ft'));
      if (sp.year_built) p.push(specRow('Year built', sp.year_built));
      if (sp.basement) p.push(specRow('Basement', homeLabel('basement', sp.basement)));
      if (sp.heating) p.push(specRow('Heating', homeLabel('heating', sp.heating)));
      if (sp.cooling) p.push(specRow('Cooling', homeLabel('cooling', sp.cooling)));
      out += specGroup('The Property', p);
      if (sp.tour_url && /^https?:\/\//i.test(sp.tour_url)) out += '<div class="spec-card"><div class="spec-rows"><div class="spec-row"><span class="k">Virtual tour</span><span class="v"><a href="' + escAttr(sp.tour_url) + '" target="_blank" rel="noopener">View virtual tour</a></span></div></div></div>';
      var c = [];
      if (sp.taxes_annual != null && sp.taxes_annual !== '') c.push(specRow('Property taxes', '$' + fmtKm(sp.taxes_annual) + ' / year'));
      if (sp.condo_fee_monthly != null && sp.condo_fee_monthly !== '') c.push(specRow('Condo fee', '$' + fmtKm(sp.condo_fee_monthly) + ' / month'));
      var px = Number(x.price);
      if (px > 0 && sp.sqft) c.push(specRow('Price per sq ft', '$' + fmtKm(Math.round(px / Number(sp.sqft))) + ' / sq ft'));
      out += specGroup('Costs & Paperwork', c);
      if (sp.mls_number) out += '<div class="mls-line">MLS\u00ae # ' + safe(sp.mls_number) + '</div>';
    } else {
      var l = [];
      if (sp.available_date) l.push(specRow('Available', homeAvailText(sp.available_date) || sp.available_date));
      if (sp.lease_term) l.push(specRow('Lease term', homeLabel('lease_term', sp.lease_term)));
      if (sp.furnished) l.push(specRow('Furnished', homeLabel('furnished', sp.furnished)));
      if (sp.utilities_included && sp.utilities_included.length) l.push(specRow('Utilities included', sp.utilities_included.map(function (u) { return homeLabel('utilities', u); }).join(', ')));
      if (sp.pets) l.push(specRow('Pets', homeLabel('pets', sp.pets)));
      out += specGroup('The Lease', l);
    }
    if (x.live && sp.viewings_ok && x.id) {
      out += '<div style="margin-top:12px"><button type="button" class="rr-btn" data-cf-vw-open="' + escAttr(x.id) + '">Request a viewing</button></div>';
    }
    return out;
  }
  /* ---- Viewing requests (spec 5.5) ----
     Same window pattern as history reports: name + email under a
     plain consent line; the row in viewing_requests is the record;
     signed-in buyers ALSO get a message in the listing's thread
     (Martin's Nov 11 wiring from the report flow). */
  var vwListing = null;
  function vwModalBuild() {
    var m = document.getElementById('cfVwModal');
    if (!document.getElementById('cfRrStyle')) { var st = document.createElement('style'); st.id = 'cfRrStyle'; st.textContent = '.mback{position:fixed;inset:0;z-index:80;background:rgba(7,14,25,.58);display:none;align-items:flex-start;justify-content:center;padding:18px;overflow-y:auto}.mback.on{display:flex}.mcard{position:relative;background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:16px;box-shadow:var(--shadow);padding:22px;width:min(460px,100%);margin:5vh auto 0}.mcard h3{margin:0 24px 6px 0;font-size:19px}.mcard .sub{color:var(--muted);font-size:13.5px;margin:0 0 12px}.mcard .field{margin-bottom:12px}.mcard .field label{display:block;font-weight:600;font-size:13px;margin-bottom:5px}.mx{position:absolute;top:10px;right:12px;width:32px;height:32px;border-radius:50%;border:1px solid var(--line);background:var(--surface-2);color:var(--ink);font-size:17px;cursor:pointer;line-height:1}'; document.head.appendChild(st); }
    if (m && !document.getElementById('cfVwSend')) { m.remove(); m = null; }
    if (m) return m;
    m = document.createElement('div');
    m.id = 'cfVwModal';
    m.className = 'mback';
    m.innerHTML = '<div class="mcard" style="max-width:460px">' +
      '<button class="mx" type="button" data-cf-vw-close>&times;</button>' +
      '<h3>Request a viewing</h3>' +
      '<p class="sub" id="cfVwContext"></p>' +
      '<div id="cfVwForm">' +
      '<div class="field"><label for="cfVwName">Your name *</label><input id="cfVwName" autocomplete="name" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px"></div>' +
      '<div class="field"><label for="cfVwEmail">Your email *</label><input id="cfVwEmail" type="email" autocomplete="email" placeholder="you@example.com" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px"></div>' +
      '<div class="field"><label for="cfVwPhone">Your phone (optional)</label><input id="cfVwPhone" type="tel" autocomplete="tel" placeholder="416-555-0123 - sellers call back faster" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px"></div>' +
      '<div class="field"><label for="cfVwDate">Preferred date (optional)</label><input id="cfVwDate" type="date" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px"></div>' +
      '<div class="field"><label for="cfVwTime">Preferred time (optional)</label><select id="cfVwTime" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px"><option value="">No preference</option><option>Morning</option><option>Afternoon</option><option>Evening</option></select></div>' +
      '<div class="field"><label for="cfVwNote">Note (optional)</label><textarea id="cfVwNote" rows="2" placeholder="Anything to add?" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px"></textarea></div>' +
      '<p style="font-size:12.5px;color:var(--muted)">Send my name, email and phone (if added) to this seller so they can arrange my viewing.</p>' +
      '<div id="cfVwMsg" style="font-size:13.5px;margin:8px 0"></div>' +
      '<button type="button" class="primary" id="cfVwSend" style="width:100%">Send request</button>' +
      '</div></div>';
    document.body.appendChild(m);
    m.addEventListener('click', function (e) { if (e.target === m) closeVw(); });
    return m;
  }
  function closeVw() { var m = document.getElementById('cfVwModal'); if (m) m.classList.remove('on'); }
  async function openVw(listingId) {
    var x = null;
    try { if (window.__cfActiveListing && String(window.__cfActiveListing.id) === String(listingId)) x = window.__cfActiveListing; } catch (e) {}
    if (!x) { try { x = listings.find(function (y) { return String(y.id) === String(listingId); }); } catch (e) {} }
    if (!x) return;
    vwListing = x;
    var m = vwModalBuild();
    document.getElementById('cfVwContext').textContent = 'For: ' + (x.title || 'this home') + ' - the seller arranges the viewing with you directly.';
    var msgEl = document.getElementById('cfVwMsg'); if (msgEl) msgEl.textContent = '';
    var sendBtn = document.getElementById('cfVwSend');
    if (sendBtn) { sendBtn.disabled = false; sendBtn.textContent = 'Send request'; }
    try {
      var client = getClient();
      if (client) {
        var uRes = await client.auth.getUser();
        var u = uRes && uRes.data && uRes.data.user;
        if (u) {
          var em = document.getElementById('cfVwEmail'); if (em && !em.value) em.value = u.email || '';
          try {
            var pr = await client.from('profiles').select('display_name').eq('id', u.id).maybeSingle();
            var nm = document.getElementById('cfVwName');
            if (nm && !nm.value && pr && pr.data && pr.data.display_name) nm.value = pr.data.display_name;
          } catch (e2) {}
        }
      }
    } catch (e) {}
    m.classList.add('on');
  }
  document.addEventListener('click', async function (e) {
    var openBtn = e.target && e.target.closest ? e.target.closest('[data-cf-vw-open]') : null;
    if (openBtn) { e.preventDefault(); openVw(openBtn.getAttribute('data-cf-vw-open')); return; }
    var closeBtn = e.target && e.target.closest ? e.target.closest('[data-cf-vw-close]') : null;
    if (closeBtn) { closeVw(); return; }
    var sendBtn = e.target && e.target.closest ? e.target.closest('#cfVwSend') : null;
    if (!sendBtn || !vwListing) return;
    var nameEl = document.getElementById('cfVwName');
    var emailEl = document.getElementById('cfVwEmail');
    var phoneEl = document.getElementById('cfVwPhone');
    var dateEl = document.getElementById('cfVwDate');
    var timeEl = document.getElementById('cfVwTime');
    var noteEl = document.getElementById('cfVwNote');
    var msgEl = document.getElementById('cfVwMsg');
    var name = nameEl ? nameEl.value.trim() : '';
    var email = emailEl ? emailEl.value.trim() : '';
    if (!name) { if (msgEl) { msgEl.textContent = 'Please add your name.'; msgEl.style.color = '#B3261E'; } return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { if (msgEl) { msgEl.textContent = 'Please add a valid email - the seller arranges the viewing there.'; msgEl.style.color = '#B3261E'; } return; }
    var phoneVal = phoneEl ? phoneEl.value.trim() : '';
    if (phoneVal && phoneVal.replace(/\D/g, '').length < 7) { if (msgEl) { msgEl.textContent = 'That phone number looks too short - check it, or leave it blank.'; msgEl.style.color = '#B3261E'; } return; }
    var client = getClient();
    if (!client) { if (msgEl) { msgEl.textContent = 'Not connected - please reload and try again.'; msgEl.style.color = '#B3261E'; } return; }
    sendBtn.disabled = true; sendBtn.textContent = 'Sending\u2026';
    try {
      var ins = await client.from('viewing_requests').insert([{
        listing_id: vwListing.id,
        seller_id: vwListing.seller_id,
        buyer_name: name.slice(0, 80),
        buyer_email: email.slice(0, 120),
        buyer_phone: phoneEl && phoneEl.value.trim() ? phoneEl.value.trim().slice(0, 30) : null,
        preferred_date: dateEl && dateEl.value ? dateEl.value : null,
        preferred_time: timeEl && timeEl.value ? timeEl.value : null,
        note: noteEl && noteEl.value.trim() ? noteEl.value.trim().slice(0, 500) : null,
        status: 'open'
      }]);
      if (ins.error) throw ins.error;
      var msgSent = false;
      try {
        if (window.CFMessages && window.CFMessages.getUser && window.CFMessages.sendForListing) {
          var cu = await window.CFMessages.getUser();
          if (cu) {
            var pref = '';
            if (dateEl && dateEl.value) { var dd = new Date(dateEl.value + 'T00:00:00'); if (!isNaN(dd.getTime())) pref = dd.toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' }); }
            if (timeEl && timeEl.value) pref = pref ? pref + ', ' + timeEl.value.toLowerCase() : timeEl.value;
            var noteTxt = noteEl && noteEl.value.trim() ? noteEl.value.trim().slice(0, 300) : '';
            var vwText = 'Hi - I would like to arrange a viewing of "' + (vwListing.title || 'your listing') + '". You can reach me at ' + email + (phoneVal ? ' or ' + phoneVal : '') + '.' + (pref ? ' Preferred: ' + pref + '.' : '') + (noteTxt ? ' Note: ' + noteTxt : '') + ' - ' + name;
            var sr = await window.CFMessages.sendForListing(vwListing.id, vwText);
            msgSent = !!(sr && sr.ok);
          }
        }
      } catch (mErr) {}
      document.getElementById('cfVwForm').innerHTML = '<div style="font-size:15px;font-weight:700;color:#137333">Request sent \u2713</div><p style="font-size:13.5px;color:var(--muted)">The seller has your email and can arrange your viewing.' + (msgSent ? ' They also got a message here on ClassiFlip about this home.' : '') + ' Sellers usually reply within a day or two.</p><button type="button" class="primary" data-cf-vw-close style="width:100%">Done</button>';
    } catch (err) {
      var em2 = (err && err.message) || '';
      if ((err && err.code === '23505') || /duplicate|unique/i.test(em2)) {
        /* Repeat request (same email, one open request per ad - the spam
           guard keeps ONE row). But people change plans (Martin, Nov 11):
           a signed-in buyer re-sending with new details - a new viewing
           time, a phone, a note - gets an UPDATE into the seller's thread
           as a safety net, instead of a dead end. */
        var vwUpdSent = false;
        try {
          if (window.CFMessages && window.CFMessages.getUser && window.CFMessages.sendForListing && vwListing.seller_id) {
            var uu2 = await window.CFMessages.getUser();
            if (uu2 && uu2.id !== vwListing.seller_id) {
              var uParts = [];
              var uPref = '';
              if (dateEl && dateEl.value) { var udd = new Date(dateEl.value + 'T00:00:00'); if (!isNaN(udd.getTime())) uPref = udd.toLocaleDateString('en-CA', { weekday: 'short', month: 'short', day: 'numeric' }); }
              if (timeEl && timeEl.value) uPref = uPref ? uPref + ', ' + timeEl.value.toLowerCase() : timeEl.value;
              if (uPref) uParts.push('I need to change my viewing time to ' + uPref);
              if (phoneVal) uParts.push('you can reach me at ' + phoneVal);
              var uNote = noteEl && noteEl.value.trim() ? noteEl.value.trim().slice(0, 300) : '';
              if (uNote) uParts.push(uNote);
              if (uParts.length) {
                var ur2 = await window.CFMessages.sendForListing(vwListing.id, 'Update on my viewing request for "' + (vwListing.title || 'your listing') + '": ' + uParts.join('. ') + ' - ' + name);
                vwUpdSent = !!(ur2 && ur2.ok);
              }
            }
          }
        } catch (uErr2) {}
        if (vwUpdSent) {
          document.getElementById('cfVwForm').innerHTML = '<div style="font-size:15px;font-weight:700;color:#137333">Update sent \u2713</div><p style="font-size:13.5px;color:var(--muted)">Your first request is still open - the seller now has your new details and can lock in the new time.</p><button type="button" class="primary" data-cf-vw-close style="width:100%">Done</button>';
        } else {
          document.getElementById('cfVwForm').innerHTML = '<div style="font-size:15px;font-weight:700">Already requested</div><p style="font-size:13.5px;color:var(--muted)">You already have an open viewing request for this home - the seller has your email. Need to change your time? Send the request again with the new details - if you are signed in, the seller gets an update automatically.</p><button type="button" class="primary" data-cf-vw-close style="width:100%">Done</button>';
        }
      } else {
        sendBtn.disabled = false; sendBtn.textContent = 'Send request';
        if (msgEl) { msgEl.textContent = 'Something went wrong - please try again.'; msgEl.style.color = '#B3261E'; }
      }
    }
  });


  /* Public surface for the page's own renders: window.CFHomes. */
  window.CFHomes = {
    collect: collectHomeSpecs,
    validate: validateHomeSpecs,
    sectionsHtml: homeSectionsHtml,
    chipsHtml: homeChipsHtml,
    availPill: rentalAvailPill,
    labels: HOME_LABELS
  };

  /* ---- History report requests (spec 4.4) ----
     The request window: a buyer (logged in or out) sends their name
     + email so the SELLER can email them the report. Rows land in
     report_requests (public INSERT, seller + admin SELECT only -
     never publicly readable). The seller sees requests on the ad in
     My Ads (cf-dashboard.js); there is deliberately NO email path in
     v1 - the Resend notify functions are not deployed yet. */
  var rrListing = null;
  function rrModalBuild() {
    var m = document.getElementById('cfRrModal');
    if (!document.getElementById('cfRrStyle')) { var st = document.createElement('style'); st.id = 'cfRrStyle'; st.textContent = '.mback{position:fixed;inset:0;z-index:80;background:rgba(7,14,25,.58);display:none;align-items:flex-start;justify-content:center;padding:18px;overflow-y:auto}.mback.on{display:flex}.mcard{position:relative;background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:16px;box-shadow:var(--shadow);padding:22px;width:min(460px,100%);margin:5vh auto 0}.mcard h3{margin:0 24px 6px 0;font-size:19px}.mcard .sub{color:var(--muted);font-size:13.5px;margin:0 0 12px}.mcard .field{margin-bottom:12px}.mcard .field label{display:block;font-weight:600;font-size:13px;margin-bottom:5px}.mx{position:absolute;top:10px;right:12px;width:32px;height:32px;border-radius:50%;border:1px solid var(--line);background:var(--surface-2);color:var(--ink);font-size:17px;cursor:pointer;line-height:1}'; document.head.appendChild(st); }
    if (m && !document.getElementById('cfRrSend')) { m.remove(); m = null; }
    if (m) return m;
    m = document.createElement('div');
    m.id = 'cfRrModal';
    m.className = 'mback';
    m.innerHTML = '<div class="mcard" style="max-width:460px">' +
      '<button class="mx" type="button" data-cf-rr-close>&times;</button>' +
      '<h3>Request history report</h3>' +
      '<p class="sub" id="cfRrContext"></p>' +
      '<div id="cfRrForm">' +
      '<div class="field"><label for="cfRrName">Your name *</label><input id="cfRrName" autocomplete="name" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px"></div>' +
      '<div class="field"><label for="cfRrEmail">Your email *</label><input id="cfRrEmail" type="email" autocomplete="email" placeholder="you@example.com" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px"></div>' +
      '<div class="field"><label for="cfRrNote">Note (optional)</label><textarea id="cfRrNote" rows="2" placeholder="Anything to add?" style="width:100%;padding:9px;border:1px solid var(--line);border-radius:8px"></textarea></div>' +
      '<p style="font-size:12.5px;color:var(--mu)">Send my name and email to this seller so they can email me the report.</p>' +
      '<div id="cfRrMsg" style="font-size:13.5px;margin:8px 0"></div>' +
      '<button type="button" class="primary" id="cfRrSend" style="width:100%">Send request</button>' +
      '</div></div>';
    document.body.appendChild(m);
    m.addEventListener('click', function (e) { if (e.target === m) closeRr(); });
    return m;
  }
  function closeRr() { var m = document.getElementById('cfRrModal'); if (m) m.classList.remove('on'); }
  async function openRr(listingId) {
    var x = null;
    try { if (window.__cfActiveListing && String(window.__cfActiveListing.id) === String(listingId)) x = window.__cfActiveListing; } catch (e) {}
    if (!x) { try { x = listings.find(function (y) { return String(y.id) === String(listingId); }); } catch (e) {} }
    if (!x) return;
    rrListing = x;
    var m = rrModalBuild();
    document.getElementById('cfRrContext').textContent = 'For: ' + (x.title || 'this car') + ' - the seller emails you the history report directly.';
    var msgEl = document.getElementById('cfRrMsg'); if (msgEl) msgEl.textContent = '';
    var sendBtn = document.getElementById('cfRrSend');
    if (sendBtn) { sendBtn.disabled = false; sendBtn.textContent = 'Send request'; }
    /* Logged-in prefill (name + email); logged-out buyers just type. */
    try {
      var client = getClient();
      if (client) {
        var uRes = await client.auth.getUser();
        var u = uRes && uRes.data && uRes.data.user;
        if (u) {
          var em = document.getElementById('cfRrEmail'); if (em && !em.value) em.value = u.email || '';
          try {
            var pr = await client.from('profiles').select('display_name').eq('id', u.id).maybeSingle();
            var nm = document.getElementById('cfRrName');
            if (nm && !nm.value && pr && pr.data && pr.data.display_name) nm.value = pr.data.display_name;
          } catch (e2) {}
        }
      }
    } catch (e) {}
    m.classList.add('on');
  }
  document.addEventListener('click', async function (e) {
    var openBtn = e.target && e.target.closest ? e.target.closest('[data-cf-rr-open]') : null;
    if (openBtn) { e.preventDefault(); openRr(openBtn.getAttribute('data-cf-rr-open')); return; }
    var closeBtn = e.target && e.target.closest ? e.target.closest('[data-cf-rr-close]') : null;
    if (closeBtn) { closeRr(); return; }
    var sendBtn = e.target && e.target.closest ? e.target.closest('#cfRrSend') : null;
    if (!sendBtn || !rrListing) return;
    var nameEl = document.getElementById('cfRrName');
    var emailEl = document.getElementById('cfRrEmail');
    var noteEl = document.getElementById('cfRrNote');
    var msgEl = document.getElementById('cfRrMsg');
    var name = nameEl ? nameEl.value.trim() : '';
    var email = emailEl ? emailEl.value.trim() : '';
    if (!name) { if (msgEl) { msgEl.textContent = 'Please add your name.'; msgEl.style.color = '#B3261E'; } return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { if (msgEl) { msgEl.textContent = 'Please add a valid email - the seller sends the report there.'; msgEl.style.color = '#B3261E'; } return; }
    var client = getClient();
    if (!client) { if (msgEl) { msgEl.textContent = 'Not connected - please reload and try again.'; msgEl.style.color = '#B3261E'; } return; }
    sendBtn.disabled = true; sendBtn.textContent = 'Sending\u2026';
    try {
      var ins = await client.from('report_requests').insert([{
        listing_id: rrListing.id,
        seller_id: rrListing.seller_id,
        buyer_name: name.slice(0, 80),
        buyer_email: email.slice(0, 120),
        note: noteEl && noteEl.value.trim() ? noteEl.value.trim().slice(0, 500) : null,
        status: 'open'
      }]);
      if (ins.error) throw ins.error;
      /* Martin (Nov 11): the request ALSO shoots the seller a message
         about this car, in the listing's own message thread, when the
         buyer is signed in. The report_requests row stays the record;
         this is best-effort and never blocks the request. Signed-out
         buyers have no account to message from - record only. */
      var msgSent = false;
      try {
        if (window.CFMessages && window.CFMessages.getUser && window.CFMessages.sendForListing) {
          var cu = await window.CFMessages.getUser();
          if (cu) {
            var noteTxt = noteEl && noteEl.value.trim() ? noteEl.value.trim().slice(0, 300) : '';
            var rrText = 'Hi - I would like the history report for this car (' + (rrListing.title || 'your listing') + '), please. You can email it to me at ' + email + '.' + (noteTxt ? ' Note: ' + noteTxt : '') + ' - ' + name;
            var sr = await window.CFMessages.sendForListing(rrListing.id, rrText);
            msgSent = !!(sr && sr.ok);
          }
        }
      } catch (mErr) {}
      document.getElementById('cfRrForm').innerHTML = '<div style="font-size:15px;font-weight:700;color:#137333">Request sent \u2713</div><p style="font-size:13.5px;color:var(--mu)">The seller has your email and can send you the report.' + (msgSent ? ' They also got a message here on ClassiFlip about this car.' : '') + ' If they have one on file, you will usually hear back within a day or two.</p><button type="button" class="primary" data-cf-rr-close style="width:100%">Done</button>';
    } catch (err) {
      var em = (err && err.message) || '';
      if ((err && err.code === '23505') || /duplicate|unique/i.test(em)) {
        /* Same safety net as viewing requests: a signed-in buyer who
           re-sends WITH a note gets the note into the seller's thread
           as an update; the original request row stays the record. */
        var rrUpdSent = false;
        try {
          var rNote = noteEl && noteEl.value.trim() ? noteEl.value.trim().slice(0, 300) : '';
          if (rNote && window.CFMessages && window.CFMessages.getUser && window.CFMessages.sendForListing && rrListing.seller_id) {
            var ru = await window.CFMessages.getUser();
            if (ru && ru.id !== rrListing.seller_id) {
              var rur = await window.CFMessages.sendForListing(rrListing.id, 'Update on my history report request for this car (' + (rrListing.title || 'your listing') + '): ' + rNote + ' - ' + name);
              rrUpdSent = !!(rur && rur.ok);
            }
          }
        } catch (rErr) {}
        if (rrUpdSent) {
          document.getElementById('cfRrForm').innerHTML = '<div style="font-size:15px;font-weight:700;color:#137333">Update sent \u2713</div><p style="font-size:13.5px;color:var(--mu)">Your first request is still open - the seller has your note.</p><button type="button" class="primary" data-cf-rr-close style="width:100%">Done</button>';
        } else {
          document.getElementById('cfRrForm').innerHTML = '<div style="font-size:15px;font-weight:700">Already requested</div><p style="font-size:13.5px;color:var(--mu)">You already have an open request for this car - the seller has your email. Anything to add? Send again with a note - if you are signed in, the seller gets it as an update.</p><button type="button" class="primary" data-cf-rr-close style="width:100%">Done</button>';
        }
      } else {
        sendBtn.disabled = false; sendBtn.textContent = 'Send request';
        if (msgEl) {
          msgEl.style.color = '#B3261E';
          msgEl.textContent = /report_requests|relation|schema cache/i.test(em)
            ? 'Report requests are not switched on yet - message the seller instead.'
            : 'Could not send the request: ' + (em || 'unknown error');
        }
      }
    }
  });

  /* Page load: switch to database rows when possible, demo otherwise. */
  refreshListings();
  /* Dealer-page deep link for demo rows (no live client): real rows
     are covered by the post-refresh call above. */
  try { maybeOpenDeepLink(); } catch (e) {}
})();

/* ============================================================
   Photon address autocomplete (Nov 22, 2026)
   Homes & Rentals post form: #adAddress type-ahead via Photon
   (photon.komoot.io, free, no key, GTA-biased). Picking a
   suggestion stores window.__cfAddrPick = {text, lat, lng},
   which the submit handler in this file reads. Typing over a
   pick clears it, so a hand-typed address never inherits stale
   coordinates. Dealers/agents default to exact pins; the
   #adAreaOnly checkbox is the privacy valve.
   ============================================================ */
(function () {
  function wire() {
    var inp = document.getElementById('adAddress');
    var box = document.getElementById('addrSuggest');
    if (!inp || !box || inp.__cfPhotonWired) return;
    inp.__cfPhotonWired = true;
    var timer = null;
    function hide() { box.hidden = true; box.innerHTML = ''; }
    function labelOf(pr) {
      var line1 = ((pr.housenumber ? pr.housenumber + ' ' : '') + (pr.street || pr.name || '')).trim();
      var parts = [line1, pr.city || pr.county || '', pr.postcode || ''].filter(Boolean);
      return parts.join(', ');
    }
    inp.addEventListener('input', function () {
      if (window.__cfAddrPick && inp.value.trim() !== window.__cfAddrPick.text) window.__cfAddrPick = null;
      clearTimeout(timer);
      var v = inp.value.trim();
      if (v.length < 3) { hide(); return; }
      timer = setTimeout(function () {
        fetch('https://photon.komoot.io/api/?q=' + encodeURIComponent(v) + '&lat=43.5890&lon=-79.6441&limit=5&lang=en')
          .then(function (r) { return r.json(); })
          .then(function (j) {
            var feats = (j && j.features) || [];
            if (!feats.length) { hide(); return; }
            box.innerHTML = '';
            feats.forEach(function (f) {
              var pr = f.properties || {};
              var co = (f.geometry && f.geometry.coordinates) || [];
              if (co.length < 2) return;
              var lab = labelOf(pr);
              if (!lab) return;
              var b = document.createElement('button');
              b.type = 'button';
              b.textContent = lab;
              b.addEventListener('mousedown', function (ev) {
                ev.preventDefault();
                inp.value = lab;
                window.__cfAddrPick = { text: lab, lat: co[1], lng: co[0] };
                hide();
              });
              box.appendChild(b);
            });
            box.hidden = !box.children.length;
          })
          .catch(function () { hide(); });
      }, 300);
    });
    inp.addEventListener('blur', function () { setTimeout(hide, 150); });
    document.addEventListener('click', function (e) { if (e.target !== inp && !box.contains(e.target)) hide(); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire); else wire();
})();
