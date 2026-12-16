/* ClassiFlip real messages v2 (Dec 15, 2026 live-sync hardening) — Supabase (marketplace-dev).
   Real threads + sends; demo fallback preserved. Reuses window.CFAuth.client (no keys).
   RLS: messages_participants — only the two people in a chat can read; inserts require sender_id = auth.uid().
   Note: both parties need a profiles row (FK), so in testing state each tester needs the manual SQL row first. */
(function () {
  if (window.CFMessages) return;

  function getClient() {
    try {
      if (window.CFAuth && window.CFAuth.client) return window.CFAuth.client;
    } catch (e) {}
    return null;
  }

  /* Launch gate (Oct 31, 2026, Martin's call): the Messages PAGE is
     members-only. This module also loads on index, seller and
     dashboard pages, so the gate is scoped to messaging.html ONLY.
     With a live auth client and NO session, bounce to the homepage
     instead of serving the demo threads. No client yet never bounces
     — the check polls until the client appears; SIGNED_OUT bounces. */
  (function gateBoot() {
    var onMessagesPage = false;
    try { onMessagesPage = /(^|\/)messaging\.html$/.test(location.pathname); } catch (e) {}
    if (!onMessagesPage) return;
    var done = false;
    function bounce() {
      if (done) return;
      done = true;
      try { location.replace('index.html'); } catch (e) {}
    }
    function check() {
      var client = getClient();
      if (!client) return false;
      try {
        if (!check.subscribed && client.auth.onAuthStateChange) {
          check.subscribed = true;
          client.auth.onAuthStateChange(function (ev) { if (ev === 'SIGNED_OUT') bounce(); });
        }
      } catch (e) {}
      client.auth.getSession().then(function (s) {
        if (!(s && s.data && s.data.session)) bounce();
      }).catch(function () {});
      return true;
    }
    if (check()) return;
    var tries = 0;
    var iv = setInterval(function () {
      tries++;
      if (check() || tries > 20) clearInterval(iv);
    }, 250);
  })();

  async function getUser() {
    var client = getClient();
    if (!client) return null;
    try {
      var res = await client.auth.getUser();
      return res && res.data && res.data.user ? res.data.user : null;
    } catch (e) { return null; }
  }

  function relTime(iso) {
    try {
      var mins = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
      if (mins < 60) return mins + 'm';
      var hrs = Math.round(mins / 60);
      if (hrs < 24) return hrs + 'h';
      return Math.round(hrs / 24) + 'd';
    } catch (e) { return ''; }
  }

  /* Privacy (Martin, Oct 30, 2026): chat shows FIRST NAME ONLY —
     never a last name. Trims the profile display_name to its
     first word at display time; the stored name is untouched. */
  function firstName(dn) {
    var t = (dn || '').trim();
    if (!t) return '';
    return t.split(/\s+/)[0];
  }

  function clockTime(iso) {
    try {
      var d = new Date(iso);
      var h = d.getHours(), m = ('0' + d.getMinutes()).slice(-2);
      var ap = h >= 12 ? 'PM' : 'AM'; h = h % 12; if (!h) h = 12;
      return h + ':' + m + ' ' + ap;
    } catch (e) { return ''; }
  }

  function money(n) {
    try { return new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', maximumFractionDigits: 0 }).format(n); }
    catch (e) { return '$' + n; }
  }

  async function getSellerId(listingId) {
    var client = getClient();
    if (!client) return null;
    try {
      var res = await client.from('listings').select('seller_id').eq('id', listingId).maybeSingle();
      if (res.error || !res.data) return null;
      return res.data.seller_id || null;
    } catch (e) { return null; }
  }

  /* Threads for the logged-in user: one per (listing, other party).
     Returns null when logged out, [] when logged in with no real threads yet. */
  async function listThreads() {
    var client = getClient();
    var me = await getUser();
    if (!client || !me) return null;
    try {
      var res = await client.from('messages')
        .select('id,listing_id,sender_id,receiver_id,body,is_read,created_at')
        .or('sender_id.eq.' + me.id + ',receiver_id.eq.' + me.id)
        .order('created_at', { ascending: false })
        .limit(200);
      if (res.error || !res.data || !res.data.length) return [];
      var groups = {}, order = [];
      res.data.forEach(function (m) {
        var other = m.sender_id === me.id ? m.receiver_id : m.sender_id;
        var key = m.listing_id + '|' + other;
        if (!groups[key]) { groups[key] = { listingId: m.listing_id, otherId: other, lastBody: m.body, lastAt: m.created_at, unread: 0 }; order.push(key); }
        if (m.receiver_id === me.id && !m.is_read) groups[key].unread++;
      });
      var listingIds = order.map(function (k) { return groups[k].listingId; });
      var otherIds = order.map(function (k) { return groups[k].otherId; });
      var listingsById = {}, profilesById = {};
      try {
        var lr = await client.from('listings').select('id,title,price,photo_url').in('id', listingIds);
        (lr.data || []).forEach(function (r) { listingsById[r.id] = r; });
      } catch (e) {}
      try {
        var pr = await client.rpc('get_display_names', { ids: otherIds });
        (pr.data || []).forEach(function (r) { profilesById[r.id] = r; });
      } catch (e) {}
      return order.map(function (k) {
        var g = groups[k], l = listingsById[g.listingId] || {}, p = profilesById[g.otherId] || {};
        return {
          id: 'live:' + g.listingId + ':' + g.otherId,
          live: true, listingId: g.listingId, otherId: g.otherId,
          name: firstName(p.display_name) || 'Seller',
          ad: l.title || 'Listing',
          price: (l.price === undefined || l.price === null) ? '' : money(l.price),
          img: l.photo_url || '',
          time: relTime(g.lastAt),
          unread: g.unread > 0,
          qr: ['Is this still available?', 'Can I pick it up tomorrow?', 'What is your lowest price?'],
          msgs: []
        };
      });
    } catch (e) { return []; }
  }

  /* Full history for one (listing, other party) pair, oldest first.
     Shape matches the demo thread format: [[who, text, time], ...]. */
  async function getMessages(listingId, otherId) {
    var client = getClient();
    var me = await getUser();
    if (!client || !me) return null;
    try {
      var res = await client.from('messages')
        .select('sender_id,receiver_id,body,created_at')
        .eq('listing_id', listingId)
        .or('and(sender_id.eq.' + me.id + ',receiver_id.eq.' + otherId + '),and(sender_id.eq.' + otherId + ',receiver_id.eq.' + me.id + ')')
        .order('created_at', { ascending: true })
        .limit(200);
      if (res.error || !res.data) return [];
      try {
        await client.from('messages').update({ is_read: true })
          .eq('listing_id', listingId).eq('sender_id', otherId).eq('receiver_id', me.id).eq('is_read', false);
      } catch (e) {}
      return res.data.map(function (m) {
        return [m.sender_id === me.id ? 'me' : 'them', m.body, clockTime(m.created_at)];
      });
    } catch (e) { return []; }
  }

  async function send(listingId, receiverId, body) {
    var client = getClient();
    var me = await getUser();
    if (!client || !me) return { ok: false, error: 'Not signed in.' };
    if (!receiverId) return { ok: false, error: 'This seller has no account yet.' };
    try {
      var res = await client.from('messages').insert({ listing_id: listingId, sender_id: me.id, receiver_id: receiverId, body: body });
      if (res.error) return { ok: false, error: res.error.message || 'Send failed.' };
      return { ok: true };
    } catch (e) { return { ok: false, error: (e && e.message) || 'Send failed.' }; }
  }

  async function sendForListing(listingId, body) {
    var sellerId = await getSellerId(listingId);
    return send(listingId, sellerId, body);
  }

  /* For the marketplace detail thread: seller + history for one listing.
     Dec 15, 2026: also records the open ad-page thread so the auto-sync
     below can keep it live (that thread previously loaded once and never
     updated — replies only appeared after a refresh). The exact DOM
     element is remembered so a later demo/other thread is never touched. */
  async function loadThread(listingId) {
    var sellerId = await getSellerId(listingId);
    if (!sellerId) return { sellerId: null, msgs: [] };
    var msgs = await getMessages(listingId, sellerId);
    try {
      adThread = {
        listingId: listingId, otherId: sellerId,
        el: document.getElementById('threadMessages'),
        sig: sigOf(msgs || [])
      };
      startAdSync();
    } catch (e) {}
    return { sellerId: sellerId, msgs: msgs };
  }

  /* Ad-page thread auto-sync (Dec 15, 2026): every 4s, refetch the open
     ad thread through the same query as the initial load and re-render
     ONLY when the contents changed. The compose box lives outside
     #threadMessages, so typed text and focus are never touched; scroll
     position is preserved unless the reader is already near the bottom. */
  var adThread = null, adSyncIv = null;
  function sigOf(msgs) {
    if (!msgs || !msgs.length) return '0';
    var last = msgs[msgs.length - 1];
    return msgs.length + '|' + last[0] + '|' + last[1] + '|' + last[2];
  }
  function escHtml(t) {
    return String(t == null ? '' : t).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  async function syncAdThread() {
    if (!adThread || !adThread.el) return;
    if (document.getElementById('threadMessages') !== adThread.el) return;
    var msgs = await getMessages(adThread.listingId, adThread.otherId);
    if (!msgs) return;
    if (!msgs.length && adThread.sig !== '0') return; /* transient error: never blank a thread */
    var sig = sigOf(msgs);
    if (sig === adThread.sig) return;
    var el = adThread.el;
    if (document.getElementById('threadMessages') !== el) return;
    adThread.sig = sig;
    var nearBottom = (el.scrollHeight - el.scrollTop - el.clientHeight) < 120;
    var prevTop = el.scrollTop;
    el.innerHTML = msgs.length
      ? msgs.map(function (m) {
          return '<div class="message-bubble ' + (m[0] === 'me' ? 'you' : 'seller') + '"><small>' +
            (m[0] === 'me' ? 'You' : 'Seller') + '</small><p>' + escHtml(m[1]) + '</p></div>';
        }).join('')
      : '<div class="notice">No messages yet \u2014 say hello below.</div>';
    el.scrollTop = nearBottom ? el.scrollHeight : prevTop;
  }
  function startAdSync() {
    if (adSyncIv) return;
    adSyncIv = setInterval(function () { syncAdThread().catch(function () {}); }, 4000);
  }

  async function markRead(listingId, otherId) {
    var client = getClient();
    var me = await getUser();
    if (!client || !me) return;
    try {
      await client.from('messages').update({ is_read: true })
        .eq('listing_id', listingId).eq('sender_id', otherId).eq('receiver_id', me.id).eq('is_read', false);
    } catch (e) {}
  }

  /* Realtime (Nov 1, 2026) + live-sync hardening (Dec 15, 2026):
     live incoming messages without a refresh. Requires public.messages
     in the supabase_realtime publication (one-time SQL:
     cf-realtime-messages.sql — run and verified Nov 1, 2026). RLS still
     applies — each user only receives events for threads they are part of.
     handler(row, isMine): row is the inserted message; isMine is true
     when the same account sent it from another browser/device.

     Dec 15 hardening, after Martin's two-account test showed replies
     landing in the DB but not appearing until refresh:
     - subscribe() now WAITS for the auth client/session (retry up to
       ~20s) instead of giving up silently if called too early;
     - a dead/errored realtime channel is torn down and resubscribed;
     - a 4-second polling fallback refetches new rows through the same
       RLS query path as the initial load, so messages still appear
       live even if the realtime socket/publication is unavailable.
       Rows are deduped by id across both paths, so nothing doubles. */
  var rtChannel = null, rtHandler = null, rtMe = null, rtSeen = {},
      rtCursor = null, rtPollIv = null, rtRetryT = null, rtStarting = false;
  function fireRow(row) {
    if (!row || !row.id || rtSeen[row.id]) return;
    rtSeen[row.id] = 1;
    if (rtHandler) rtHandler(row, !!(rtMe && row.sender_id === rtMe));
  }
  async function pollNew() {
    var client = getClient();
    if (!client || !rtMe || !rtCursor) return;
    try {
      var res = await client.from('messages')
        .select('id,listing_id,sender_id,receiver_id,body,is_read,created_at')
        .or('sender_id.eq.' + rtMe + ',receiver_id.eq.' + rtMe)
        .gt('created_at', rtCursor)
        .order('created_at', { ascending: true })
        .limit(50);
      if (res.error || !res.data) return;
      res.data.forEach(function (row) {
        if (row.created_at > rtCursor) rtCursor = row.created_at;
        fireRow(row);
      });
    } catch (e) {}
  }
  function startChannel(client) {
    try {
      rtChannel = client.channel('cf-inbox-' + rtMe)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: 'receiver_id=eq.' + rtMe },
          function (p) { if (p && p.new) fireRow(p.new); })
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: 'sender_id=eq.' + rtMe },
          function (p) { if (p && p.new) fireRow(p.new); })
        .subscribe(function (status) {
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            var ch = rtChannel; rtChannel = null;
            try { if (ch) client.removeChannel(ch); } catch (e) {}
            clearTimeout(rtRetryT);
            rtRetryT = setTimeout(function () {
              if (rtHandler && !rtChannel) startChannel(client);
            }, 3000);
          }
        });
    } catch (e) { rtChannel = null; }
  }
  async function subscribe(handler) {
    rtHandler = handler;
    if (rtChannel || rtPollIv || rtStarting) return true;
    rtStarting = true;
    try {
      for (var i = 0; i < 40; i++) {
        var client = getClient();
        var me = client ? await getUser() : null;
        if (client && me) {
          rtMe = me.id;
          if (!rtCursor) rtCursor = new Date().toISOString();
          if (typeof client.channel === 'function' && !rtChannel) startChannel(client);
          if (!rtPollIv) rtPollIv = setInterval(function () { pollNew().catch(function () {}); }, 4000);
          return true;
        }
        await new Promise(function (r) { setTimeout(r, 500); });
      }
      return false;
    } finally { rtStarting = false; }
  }

  window.CFMessages = {
    listThreads: listThreads,
    getMessages: getMessages,
    send: send,
    sendForListing: sendForListing,
    loadThread: loadThread,
    getSellerId: getSellerId,
    getUser: getUser,
    markRead: markRead,
    subscribe: subscribe
  };
})();
