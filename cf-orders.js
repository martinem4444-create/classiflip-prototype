/* ClassiFlip Interac orders v1.1 (step 4) — Supabase (marketplace-dev).
 *
 * WHAT IT DOES:
 * - Wires the "Reserve with Interac e-Transfer" links on advertise-pay.html:
 *   clicking one preselects that package in the Interac order form and
 *   scrolls to it.
 * - Submitting the form creates one row in public.orders (status defaults
 *   to 'Pending'; order_number defaults to the sequential CF-1001+ value
 *   from the database) and shows the buyer their order number plus the
 *   Interac instructions (e-Transfer to hello@classiflip.com with the
 *   order number in the message). Martin activates the order from the
 *   dashboard admin queue; activation sets 30-day expiry.
 * - Boost Interac reserve (Oct 26, option 1): the boost card's
 *   "Reserve with Interac e-Transfer →" link opens an inline panel
 *   with a picker of the buyer's own ACTIVE ads (signed-in only) and
 *   inserts a Pending row in public.boosts (BST code from the
 *   database), mirroring the dashboard real boost flow. NOT a
 *   package: it never touches public.orders or the PACKAGES map.
 *
 * SECURITY NOTES:
 * - No keys in this file. It reuses window.CFAuth.client (the live
 *   keyed copy on the live site; the local placeholder copy means no
 *   client here, and the form then explains it needs the live site).
 * - Orders insert is allowed by the existing orders_create policy (the
 *   schema's design: anyone may create an order; only the buyer or an
 *   admin may read/update it). The buyer_id is attached when signed in;
 *   logged-out reservations have buyer_id null and are claimed by their
 *   order number — they appear in the admin queue either way.
 */
(function () {
  'use strict';

  /* key -> [display label, amount CAD]. Matches the prices printed on
     advertise-pay.html. Boost ($2.99) is deliberately NOT here: it is
     not an Interac package and must never create an orders row. The
     boost Interac reserve lives in its own section below and writes
     to public.boosts, not public.orders. */
  var PACKAGES = {
    'founding-dealer-single': ['Dealer Founding Single Ad', 5.00],
    'founding-dealer-lot-pack': ['Dealer Founding Lot Pack', 25.00],
    'founding-dealer-unlimited': ['Dealer Founding Unlimited', 50.00],
    'founding-agent-single': ['Agent Founding Single Listing', 10.00],
    'founding-agent-5-pack': ['Agent Founding 5-Pack', 25.00],
    'founding-agent-unlimited': ['Agent Founding Unlimited', 45.00],
    'founding-rentals-single': ['Rentals Founding Single Listing', 4.50],
    'founding-rentals-unlimited': ['Rentals Founding Landlord Unlimited', 25.00],
    'founding-services-single': ['Services Founding Solo Operator', 10.00],
    'founding-jobs-single': ['Jobs Founding Single Job Post', 4.50],
    'founding-jobs-unlimited': ['Jobs Founding Employer Unlimited', 25.00],
    'dealer-single': ['Dealer Single Ad', 9.99],
    'dealer-lot-pack': ['Dealer Lot Pack', 49.99],
    'dealer-unlimited': ['Dealer Unlimited', 99.99],
    'agent-single': ['Agent Single Listing', 19.99],
    'agent-5-pack': ['Agent 5-Pack', 49.99],
    'agent-unlimited': ['Agent Unlimited', 89.99],
    'rentals-single': ['Rentals Single Listing', 8.99],
    'rentals-unlimited': ['Rentals Landlord Unlimited', 49.99],
    'services-single': ['Services Solo Operator', 19.99],
    'jobs-single': ['Jobs Single Job Post', 8.99],
    'jobs-unlimited': ['Jobs Employer Unlimited', 49.99]
  };

  /* Package-card button -> order-form option (the founding card has one
     button for three tiers, so it preselects the entry tier; the buyer
     can switch tiers in the dropdown). */
  var CARD_TO_OPTION = {
    'founding-advertiser': 'founding-dealer-single',
    'dealer-single': 'dealer-single',
    'dealer-lot-pack': 'dealer-lot-pack',
    'dealer-unlimited': 'dealer-unlimited',
    'agent-single': 'agent-single',
    'agent-5-pack': 'agent-5-pack',
    'agent-unlimited': 'agent-unlimited',
    'rentals-single': 'rentals-single',
    'rentals-unlimited': 'rentals-unlimited',
    'services-single': 'services-single',
    'jobs-single': 'jobs-single',
    'jobs-unlimited': 'jobs-unlimited'
  };

  /* Founding lock-in (Nov 3, 2026 — Martin's call): founding reserves
     carry explicit Founding Member terms — billed monthly, price
     locked for 12 months, first month free — CHOSEN by the buyer via
     the lock-in checkbox in the order form (the consent anchor for
     the early-exit settle-up: cancel early, repay the discounts
     received). The choice is recorded on orders.term (migration:
     supabase/cf-orders-term-migration.sql). The package LABEL is
     deliberately untouched — dashboard package matching keys off it. */
  var FOUNDING_TERM = 'founding-lock-12-monthly';
  var FOUNDING_TERM_TEXT = 'Founding Member — 12-month price lock · billed monthly · first month free';

  function getClient() {
    try {
      if (window.CFAuth && window.CFAuth.client) return window.CFAuth.client;
    } catch (e) {}
    return null;
  }

  /* Auth gate helpers (Dec 2, 2026 — Martin's QA catch). isSignedIn
     mirrors cf-listings.js isLoggedIn(): the shared `loggedIn` flag
     cf-auth.js sets on sign-in (and clears on sign-out). */
  function isSignedIn() {
    try { return typeof loggedIn !== 'undefined' && !!loggedIn; }
    catch (e) { return false; }
  }

  /* Stash the pending Pay click so the sign-in round-trip can bring
     the buyer straight back to this package. sessionStorage (not
     localStorage) so an abandoned trip never pops the modal days
     later; index.html only honours stashes younger than 30 min. */
  function stashPendingPay(pkgKey) {
    try {
      var lockin = document.getElementById('orderLockin');
      sessionStorage.setItem('cfPendingPay', JSON.stringify({
        pkg: pkgKey,
        label: (PACKAGES[pkgKey] && PACKAGES[pkgKey][0]) || pkgKey,
        lockin: !!(lockin && lockin.checked),
        at: Date.now()
      }));
    } catch (e) {}
  }

  function el(id) { return document.getElementById(id); }

  function money(n) {
    try {
      /* Always two decimals (e.g. $9.99, $5.00) so the amount shown
         here matches the founding/standard rates printed on the page. */
      return new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);
    } catch (e) { return '$' + n; }
  }

  function notice(t) {
    var n = el('orderNotice');
    if (n) n.textContent = t;
  }

  function updateAmount() {
    var sel = el('orderPackage'), amt = el('orderAmount');
    if (sel && amt && PACKAGES[sel.value]) amt.textContent = money(PACKAGES[sel.value][1]);
    var lt = el('orderLockinTerms');
    if (sel && lt && PACKAGES[sel.value]) lt.textContent = money(PACKAGES[sel.value][1]) + '/mo · Billed monthly · Price locked for 12 months · First month free';
  }

  /* Founding cap (Oct 31, 2026): founding spots are capped at 10 per
     category, so a founding reserve must name its category — it is
     stored on orders.category and the database trigger refuses an
     11th founding order in a category. The category row in the form
     only shows while a founding tier is selected. */
  function isFounding(key) { return typeof key === 'string' && key.indexOf('founding-') === 0; }

  /* Founding prices are per-category (50% off that category's standard
     price — Martin's ruling, Nov 5, 2026), so each founding package key
     carries its category: selecting one sets (and locks) the category
     picker to match, and the cap counts the right category. */
  var FOUNDING_CAT = {
    'founding-dealer-single': 'dealers', 'founding-dealer-lot-pack': 'dealers', 'founding-dealer-unlimited': 'dealers',
    'founding-agent-single': 'agents', 'founding-agent-5-pack': 'agents', 'founding-agent-unlimited': 'agents',
    'founding-rentals-single': 'rentals', 'founding-rentals-unlimited': 'rentals',
    'founding-services-single': 'services',
    'founding-jobs-single': 'jobs', 'founding-jobs-unlimited': 'jobs'
  };

  function updateCategoryRow() {
    var row = el('orderCategoryRow'), sel = el('orderPackage');
    if (row && sel) row.style.display = isFounding(sel.value) ? 'block' : 'none';
    var catSel = el('orderCategory');
    if (catSel && sel) {
      var cat = FOUNDING_CAT[sel.value];
      if (cat) { catSel.value = cat; catSel.disabled = true; }
      else { catSel.disabled = false; }
    }
  }

  /* The Founding Member lock-in panel shows only while a founding
     tier is selected — standard packages have no lock-in to choose. */
  function updateLockinRow() {
    var row = el('orderLockinRow'), sel = el('orderPackage');
    if (row && sel) row.style.display = isFounding(sel.value) ? 'block' : 'none';
  }

  /* Founding lock-in checkboxes (Dec 1, 2026): the lock-in lives in
     three places now — the hero card, the founding section, and the
     order form — and they all mirror each other, so ticking any one
     satisfies the guard for every founding Pay button. Setting
     .checked in code fires no change event, so this cannot loop. */
  (function syncLockins() {
    var ids = ['orderLockin', 'orderLockinHero', 'orderLockinTop'];
    var boxes = ids.map(function (id) { return document.getElementById(id); }).filter(Boolean);
    boxes.forEach(function (box) {
      box.addEventListener('change', function () {
        boxes.forEach(function (b) { b.checked = box.checked; });
      });
    });
  })();

  document.addEventListener('click', function (e) {
    var r = e.target.closest ? e.target.closest('[data-order-package]') : null;
    if (!r) return;
    e.preventDefault();
    var key = CARD_TO_OPTION[r.dataset.orderPackage] || r.dataset.orderPackage;
    var sel = el('orderPackage');
    if (sel && PACKAGES[key]) { sel.value = key; updateAmount(); updateCategoryRow(); updateLockinRow(); }
    var form = el('orderForm');
    if (form) form.scrollIntoView({ behavior: 'smooth' });
    var biz = el('orderBusiness');
    if (biz) { try { biz.focus({ preventScroll: true }); } catch (err) { biz.focus(); } }
  });

  var sel0 = el('orderPackage');
  if (sel0) sel0.addEventListener('change', function () { updateAmount(); updateCategoryRow(); updateLockinRow(); });
  updateAmount();
  updateCategoryRow();
  updateLockinRow();

  /* Founding-claim carry-over (Nov 8, 2026): the Advertise page's
     claim modal stashes the visitor's details + chosen founding
     package in sessionStorage ('cfClaimLead') and lands here.
     Prefill the order form and preselect their package so the
     claim becomes a real reserve (order row + admin email) with
     no retyping. Consumed once; anything missing is left alone. */
  try {
    var leadRaw = sessionStorage.getItem('cfClaimLead');
    if (leadRaw) {
      sessionStorage.removeItem('cfClaimLead');
      var lead = JSON.parse(leadRaw);
      if (lead) {
        var lb = el('orderBusiness'); if (lb && lead.business) lb.value = String(lead.business).slice(0, 80);
        var ln = el('orderName'); if (ln && lead.name) ln.value = String(lead.name).slice(0, 80);
        var le = el('orderEmail'); if (le && lead.email) le.value = String(lead.email).slice(0, 120);
        var lp = el('orderPhone'); if (lp && lead.phone) lp.value = String(lead.phone).slice(0, 40);
        var lsel = el('orderPackage');
        if (lsel && lead.pkg && PACKAGES[lead.pkg]) { lsel.value = lead.pkg; updateAmount(); updateCategoryRow(); updateLockinRow(); }
        notice('Your founding claim came with you — check the details and press Reserve to lock your spot.');
        var lf = el('orderForm'); if (lf) lf.scrollIntoView({ behavior: 'smooth' });
      }
    }
  } catch (e) {}

  /* Pending-pay return (Dec 2, 2026): a buyer sent to sign in from a
     Pay click lands back here with their package still picked. */
  try {
    var ppRaw = sessionStorage.getItem('cfPendingPay');
    if (ppRaw) {
      sessionStorage.removeItem('cfPendingPay');
      var pp = JSON.parse(ppRaw);
      if (pp && pp.pkg && PACKAGES[pp.pkg]) {
        var ppSel = el('orderPackage');
        if (ppSel) { ppSel.value = pp.pkg; updateAmount(); updateCategoryRow(); updateLockinRow(); }
        if (pp.lockin) {
          ['orderLockin', 'orderLockinHero', 'orderLockinTop'].forEach(function (id) {
            var b = document.getElementById(id);
            if (b) b.checked = true;
          });
        }
        notice('Welcome back — your ' + (pp.label || pp.pkg) + ' is still picked. Press Pay to finish.');
        var ppForm = el('orderForm');
        if (ppForm) ppForm.scrollIntoView({ behavior: 'smooth' });
      }
    }
  } catch (e) {}

  var submit = el('orderSubmit');
  if (submit) submit.addEventListener('click', async function () {
    var business = el('orderBusiness').value.trim();
    var name = el('orderName').value.trim();
    var email = el('orderEmail').value.trim();
    var phone = el('orderPhone').value.trim();
    var pkgKey = el('orderPackage').value;
    if (!business || !name || !email || !PACKAGES[pkgKey]) {
      notice('Please fill in business name, your name, email, and a package.');
      return;
    }
    var category = null;
    if (isFounding(pkgKey)) {
      var catEl = el('orderCategory');
      category = catEl ? catEl.value : '';
      if (!category) {
        notice('Pick your business category — founding spots are held per category (10 each).');
        return;
      }
      if (window.CFFounding && window.CFFounding.isSoldOut(category)) {
        notice('Founding spots for that category just sold out — pick another category, or choose a standard package.');
        return;
      }
      var lockin = el('orderLockin');
      if (!lockin || !lockin.checked) {
        notice('Tick the Founding Member lock-in — that checkbox is what locks your price for 12 months.');
        return;
      }
    }
    var client = getClient();
    if (!client) {
      notice('Checkout needs the live site connection — please open the live site to reserve.');
      return;
    }
    /* Site pause switch: non-admin package reserves are blocked
       while paused (admins can still reserve/test). Missing table
       = not paused, as before. */
    try {
      var ps = await client.from('site_settings').select('paused').eq('id', 1).maybeSingle();
      if (ps && !ps.error && ps.data && ps.data.paused) {
        var isAdm = false;
        try { var uu = await client.auth.getUser(); var uid2 = uu && uu.data && uu.data.user && uu.data.user.id; if (uid2) { var pr2 = await client.from('profiles').select('is_admin').eq('id', uid2).maybeSingle(); isAdm = !!(pr2 && !pr2.error && pr2.data && pr2.data.is_admin); } } catch (e2) {}
        if (!isAdm) { notice('Site is under maintenance — posting ads is disabled at the moment. Feel free to browse.'); return; }
      }
    } catch (e3) {}
    submit.disabled = true;
    var orig = submit.textContent;
    submit.textContent = 'Reserving…';
    try {
      var buyerId = null;
      try {
        var u = await client.auth.getUser();
        if (u && u.data && u.data.user) buyerId = u.data.user.id;
      } catch (e) {}
      var row = {
        business_name: business,
        package: PACKAGES[pkgKey][0],
        amount: PACKAGES[pkgKey][1],
        buyer_name: name,
        buyer_email: email,
        buyer_phone: phone || null,
        buyer_id: buyerId,
        payment_method: 'etransfer',
        category: category,
        term: isFounding(pkgKey) ? FOUNDING_TERM : null
      };
      var res = await client.from('orders').insert([row]).select('order_number').single();
      if (res.error && row.term && /term/i.test(res.error.message || '')) {
        /* The orders.term migration has not been run yet — reserve
           anyway; the lock-in just isn't recorded until the SQL lands. */
        delete row.term;
        res = await client.from('orders').insert([row]).select('order_number').single();
      }
      if (res.error) throw res.error;
      var num = (res.data && res.data.order_number) ? res.data.order_number : 'CF-????';
      el('orderNumberBig').textContent = num;
      el('orderNumberBig2').textContent = num;
      el('orderAmountBig').textContent = money(PACKAGES[pkgKey][1]) + ' CAD';
      el('orderSummary').textContent = PACKAGES[pkgKey][0] + ' · ' + business + ' · reserved as ' + num + ' (status: Pending).' + (isFounding(pkgKey) ? ' ' + FOUNDING_TERM_TEXT + '.' : '');
      el('orderDone').style.display = 'block';
      notice('');
      el('orderDone').scrollIntoView({ behavior: 'smooth' });
      /* Package-reserve admin email (Oct 26, 2026): fire-and-forget,
         mirroring the pending-ad email — the Edge Function verifies the
         caller's JWT server-side and emails ONLY hello@classiflip.com
         via Resend. Silent on failure by design — the reserve stands
         regardless. Logged-out reserves send no email (no token). */
      notifyAdminNewOrder({ order_number: num, package: PACKAGES[pkgKey][0], amount: PACKAGES[pkgKey][1], business_name: business, buyer_name: name, buyer_email: email, buyer_phone: phone, term: isFounding(pkgKey) ? FOUNDING_TERM_TEXT : '' });
      notifyBuyerReserveConfirmation({ order_number: num });
    } catch (err) {
      notice('Could not reserve: ' + (err && err.message ? err.message : 'Something went wrong.'));
    }
    submit.disabled = false;
    submit.textContent = orig;
  });

  /* Package-reserve admin email (Oct 26, 2026): fire-and-forget ping
     to the notify-admin-new-order Edge Function after a successful
     reserve. Same rules as the pending-ad email: signed-in callers
     only (JWT bearer), recipient hardcoded server-side to
     hello@classiflip.com, no key in this file, browser never calls
     api.resend.com directly. Failures are swallowed on purpose. */
  function notifyAdminNewOrder(order) {
    try {
      var client = getClient();
      if (!client) return;
      client.auth.getSession().then(function (s) {
        var token = s && s.data && s.data.session && s.data.session.access_token;
        if (!token) return;
        fetch('https://dbgmyvjaavpmernaxnav.functions.supabase.co/notify-admin-new-order', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
          body: JSON.stringify(order)
        }).catch(function () {});
      }).catch(function () {});
    } catch (e) {}
  }


  /* Buyer reserve-confirmation email (Dec 5, 2026 — restored; the call
     was lost in the Dec 2 cf-orders rebuild): fire-and-forget ping to
     the notify-buyer-reserve-confirmation Edge Function right after a
     successful reserve, beside the admin alert. The function reads the
     order row itself and emails the BUYER their safety-net confirmation
     (spot reserved, order number, create-your-account with this email).
     Signed-in callers only (JWT bearer); failures are swallowed on
     purpose — the reserve stands regardless. */
  function notifyBuyerReserveConfirmation(order) {
    try {
      var client = getClient();
      if (!client) return;
      client.auth.getSession().then(function (s) {
        var token = s && s.data && s.data.session && s.data.session.access_token;
        if (!token) return;
        fetch('https://dbgmyvjaavpmernaxnav.functions.supabase.co/notify-buyer-reserve-confirmation', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
          body: JSON.stringify(order)
        }).catch(function () {});
      }).catch(function () {});
    } catch (e) {}
  }

  /* ---------- Advertise-pay boost Interac reserve (Oct 26, 2026) ----
   * Option 1, approved Oct 26: the boost card on advertise-pay.html
   * has only a placeholder Stripe button, so this adds the working
   * Interac path WITHOUT touching that button (a known launch gate).
   * A boost requires a listing, so the flow is:
   *   1. Buyer clicks "Reserve with Interac e-Transfer →" on the
   *      boost card -> the #boostReserve panel opens.
   *   2. Signed-out buyers see a sign-in notice (this page and the
   *      Dashboard have no sign-in form; index.html does) and are
   *      sent to sign in / Dashboard. No picker, no insert.
   *   3. Signed-in buyers get a picker of their own ACTIVE ads
   *      (seller_id = auth.uid(), status = 'active' — the same
   *      rule the boosts_create policy enforces, so the insert
   *      cannot target someone else's ad).
   *   4. Reserve inserts a Pending row in public.boosts
   *      (payment_method 'etransfer', amount 2.99; payment_ref is
   *      the DB-generated BST code) and shows the BST code plus the
   *      Interac instructions, mirroring the dashboard real boost
   *      flow's honest copy ("Payment sent — Martin activates your
   *      boost"). NO fake "Ad boosted!" state: the boost only goes
   *      live when Martin activates it.
   *   5. If the BST code cannot be read back, the row is rolled
   *      back and the step-5 SQL error is shown — a code-less
   *      Pending boost is never left behind (same rule as the
   *      dashboard flow).
   * This section never touches PACKAGES, the order form, or the
   * placeholder Stripe button. */
  var BOOST_PRICE = 2.99;
  var BOOST_ADMIN_EMAIL = 'hello@classiflip.com';
  var boostAdsById = {};

  function boostNotice(t) {
    var n = el('boostReserveNotice');
    if (n) n.textContent = t;
  }

  function boostShow(id) {
    ['boostReserveSignedOut', 'boostReserveForm', 'boostReserveDone'].forEach(function (x) {
      var d = el(x);
      if (d) d.style.display = (x === id) ? 'block' : 'none';
    });
  }

  async function loadBoostPicker() {
    boostShow(null);
    boostNotice('');
    var client = getClient();
    if (!client) {
      boostNotice('Checkout needs the live site connection — please open the live site to reserve.');
      return;
    }
    var user = null;
    try {
      var u = await client.auth.getUser();
      if (u && u.data && u.data.user) user = u.data.user;
    } catch (e) {}
    if (!user) {
      boostShow('boostReserveSignedOut');
      return;
    }
    var sel = el('boostListing');
    if (sel) sel.innerHTML = '';
    boostAdsById = {};
    var res;
    try {
      res = await client.from('listings')
        .select('id,title,price')
        .eq('seller_id', user.id).eq('status', 'active')
        .order('created_at', { ascending: false }).limit(100);
    } catch (e) { res = { error: e }; }
    if (!res || res.error) {
      boostNotice('Could not load your ads: ' + (res && res.error && res.error.message ? res.error.message : 'Something went wrong.'));
      return;
    }
    var ads = res.data || [];
    if (!ads.length) {
      boostNotice('You have no active ads yet — post an ad from your Dashboard first.');
      return;
    }
    ads.forEach(function (a) {
      boostAdsById[a.id] = a.title || 'This ad';
      if (sel) {
        var opt = document.createElement('option');
        opt.value = a.id;
        opt.textContent = (a.title || 'Untitled ad') + ' — ' + money(a.price || 0);
        sel.appendChild(opt);
      }
    });
    boostShow('boostReserveForm');
  }

  var boostLink = document.querySelector('[data-boost-interac]');
  if (boostLink) boostLink.addEventListener('click', async function (e) {
    e.preventDefault();
    var panel = el('boostReserve');
    if (!panel) return;
    panel.style.display = 'block';
    panel.scrollIntoView({ behavior: 'smooth' });
    await loadBoostPicker();
  });

  var boostSubmit = el('boostReserveSubmit');
  if (boostSubmit) boostSubmit.addEventListener('click', async function () {
    var sel = el('boostListing');
    var listingId = sel ? sel.value : '';
    if (!listingId) {
      boostNotice('Pick an ad to boost.');
      return;
    }
    var client = getClient();
    if (!client) {
      boostNotice('Checkout needs the live site connection — please open the live site to reserve.');
      return;
    }
    var user = null;
    try {
      var u = await client.auth.getUser();
      if (u && u.data && u.data.user) user = u.data.user;
    } catch (e) {}
    if (!user) {
      boostShow('boostReserveSignedOut');
      return;
    }
    try {
      var psb = await client.from('site_settings').select('paused').eq('id', 1).maybeSingle();
      if (psb && !psb.error && psb.data && psb.data.paused) {
        var isAdmB = false;
        try { var prb = await client.from('profiles').select('is_admin').eq('id', user.id).maybeSingle(); isAdmB = !!(prb && !prb.error && prb.data && prb.data.is_admin); } catch (eB) {}
        if (!isAdmB) { boostNotice('Site is under maintenance — posting ads is disabled at the moment. Feel free to browse.'); return; }
      }
    } catch (eC) {}
    boostSubmit.disabled = true;
    var orig = boostSubmit.textContent;
    boostSubmit.textContent = 'Reserving…';
    try {
      var ins = await client.from('boosts').insert([{
        listing_id: listingId, buyer_id: user.id,
        amount: BOOST_PRICE, payment_method: 'etransfer', status: 'Pending'
      }]).select('id').single();
      if (ins.error || !ins.data || !ins.data.id) throw ins.error || new Error('Could not reserve the boost.');
      var codeRes = await client.from('boosts').select('payment_ref').eq('id', ins.data.id).maybeSingle();
      var bst = codeRes && codeRes.data && codeRes.data.payment_ref;
      if (codeRes.error || !bst) {
        try { await client.from('boosts').delete().eq('id', ins.data.id); } catch (e2) {}
        throw new Error('The step-5 SQL has not been run yet — boosts need it first (BST codes). Run supabase/cf-boost-migration.sql, then try again.');
      }
      el('boostBstBig').textContent = bst;
      el('boostBstBig2').textContent = bst;
      el('boostAdTitle').textContent = boostAdsById[listingId] || 'This ad';
      boostShow('boostReserveDone');
      boostNotice('');
      el('boostReserveDone').scrollIntoView({ behavior: 'smooth' });
    } catch (err) {
      boostNotice('Could not reserve the boost: ' + (err && err.message ? err.message : 'Something went wrong.'));
    }
    boostSubmit.disabled = false;
    boostSubmit.textContent = orig;
  });

  /* ---------- Stripe card checkout (Nov 30, 2026 — Phase 1 wiring) ----
   * The "Pay securely" buttons on advertise-pay.html now carry the real
   * Stripe Payment Links in their hrefs (one link per package). This
   * section adds the order code to the ride, reserve-first, exactly
   * like the Interac flow above and the boost flow in cf-dashboard.js:
   *   1. Buyer clicks "Pay securely" -> we insert a Pending row in
   *      public.orders (payment_method 'stripe') and the database
   *      hands back the sequential CF-XXXX order number.
   *   2. We open the button's Stripe link with
   *      ?client_reference_id=CF-XXXX appended, so the payment is
   *      traceable to its order in the Stripe dashboard and the
   *      webhook (Stage 2) can auto-activate the right order.
   *   3. Martin activates from the admin queue as usual — Phase 1 is
   *      still MANUAL activation; no webhook exists yet to consume
   *      the code, so the code's job today is matching in Stripe.
   * FAIL-SAFE: any failure (no live client, insert error, popup
   * blocked) opens the PLAIN link — the buyer can always pay; the
   * code is a bonus, never a gate. Buttons whose href is still a
   * REPLACE_WITH placeholder are never intercepted, and neither is
   * the boost button (boosts are not orders — see cf-dashboard.js).
   * Amounts below are the LIVE Stripe prices (Nov 21 pricing), and
   * the PACKAGES map above now matches them too (fixed Nov 30, 2026).
   * Founding amounts + links added Dec 1, 2026 (50% off, 30-day trial
   * on the link); the founding card pays the form-picked tier.
   * Labels are reused from PACKAGES on purpose:
   * posting matches packages by label prefix (pkgFamilyOf /
   * pkgQuotaOf in cf-listings.js), so a card-bought order must carry
   * the same label as its Interac twin. */
  var STRIPE_AMOUNTS = {
    'dealer-single': 9.99, 'dealer-lot-pack': 49.99, 'dealer-unlimited': 99.99,
    'agent-single': 19.99, 'agent-5-pack': 49.99, 'agent-unlimited': 89.99,
    'rentals-single': 8.99, 'rentals-unlimited': 49.99,
    'services-single': 19.99,
    'jobs-single': 8.99, 'jobs-unlimited': 49.99,
    /* Founding (Dec 1, 2026 — 30-day trial on the link; $0 due day 1,
       founding rate bills from day 31). Amounts match PACKAGES. */
    'founding-dealer-single': 5.00, 'founding-dealer-lot-pack': 25.00, 'founding-dealer-unlimited': 50.00,
    'founding-agent-single': 10.00, 'founding-agent-5-pack': 25.00, 'founding-agent-unlimited': 45.00,
    'founding-rentals-single': 4.50, 'founding-rentals-unlimited': 25.00,
    'founding-services-single': 10.00,
    'founding-jobs-single': 4.50, 'founding-jobs-unlimited': 25.00
  };

  /* Founding Payment Links (Dec 1, 2026 — all 11 verified live with
     30-day trial). The founding card has ONE Pay button for all 11
     tiers, so the button pays for the tier picked in the order form
     (#orderPackage) — see wireStripePay below. */
  var FOUNDING_STRIPE_LINKS = {
    'founding-dealer-single': 'https://buy.stripe.com/dRmfZa5vigIiarh0IS7wA0d',
    'founding-dealer-lot-pack': 'https://buy.stripe.com/3cI14g4re0Jk6b18bk7wA0e',
    'founding-dealer-unlimited': 'https://buy.stripe.com/3cIbIU8Hu0JkdDt0IS7wA0f',
    'founding-agent-single': 'https://buy.stripe.com/cNi4gs5viajU2YPfDM7wA0g',
    'founding-agent-5-pack': 'https://buy.stripe.com/9B6dR2bTGcs28j9fDM7wA0h',
    'founding-agent-unlimited': 'https://buy.stripe.com/aFa00cbTG63EgPFdvE7wA0i',
    'founding-rentals-single': 'https://buy.stripe.com/00w9AMcXK3Vw7f52R07wA0j',
    'founding-rentals-unlimited': 'https://buy.stripe.com/9B6dR2cXK4ZA0QH63c7wA0k',
    'founding-services-single': 'https://buy.stripe.com/aFa14g3na4ZA56XezI7wA0l',
    'founding-jobs-single': 'https://buy.stripe.com/14AaEQcXK1NogPF0IS7wA0m',
    'founding-jobs-unlimited': 'https://buy.stripe.com/fZu00c0aYgIi9nd1MW7wA0n'
  };

  function stripePayUrl(base, code) {
    return base + (base.indexOf('?') === -1 ? '?' : '&') + 'client_reference_id=' + encodeURIComponent(code);
  }

  function wireStripePay(btn) {
    btn.addEventListener('click', function (ev) {
      var href = btn.getAttribute('href') || '';
      var pkgKey = btn.dataset.package || '';
      if (href.indexOf('buy.stripe.com/') === -1 || href.indexOf('REPLACE_WITH') !== -1) return;
      /* Founding card (Dec 1, 2026): one Pay button for all 11 founding
         tiers — it pays for the tier picked in the order form. The
         claim flow preselects the tier; a direct visitor gets the
         form's default (founding-dealer-single) and can switch tiers
         in the dropdown. */
      if (pkgKey === 'founding-advertiser') {
        /* Intercept every founding click up front: a failed guard must
           never fall through to the href (the entry-tier fallback
           link) — the buyer stays on the page and sees the notice. */
        ev.preventDefault();
        var formSel = document.getElementById('orderPackage');
        var realKey = formSel ? formSel.value : '';
        if (!isFounding(realKey) || !FOUNDING_STRIPE_LINKS[realKey]) {
          var form0 = document.getElementById('orderForm');
          if (form0) form0.scrollIntoView({ behavior: 'smooth' });
          notice('Pick a founding package in the form first — then the Pay button charges that tier.');
          return;
        }
        href = FOUNDING_STRIPE_LINKS[realKey];
        pkgKey = realKey;
      }
      /* Any founding button (Dec 1, 2026): same guards as the Interac
         reserve — the lock-in checkbox must be ticked and the category
         must not be sold out. Intercepted up front so a failed guard
         never falls through to the button's href. */
      if (isFounding(pkgKey)) {
        /* Unknown founding key (Dec 1, 2026 — the services-solo typo):
           never block the plain link. Bail out before preventDefault
           so the button still opens its Stripe href. */
        if (!STRIPE_AMOUNTS[pkgKey] || !PACKAGES[pkgKey]) return;
        ev.preventDefault();
        /* Failed guard scrolls to the founding section — the lock-in
           box is right there now, not buried in the form below. */
        var lockSpot = document.getElementById('foundingSection') || document.getElementById('orderForm');
        var lockin = document.getElementById('orderLockin');
        if (!lockin || !lockin.checked) {
          if (lockSpot) lockSpot.scrollIntoView({ behavior: 'smooth' });
          notice('Tick the Founding Member lock-in — that checkbox is what locks your price for 12 months.');
          return;
        }
        var cat = FOUNDING_CAT[pkgKey];
        if (cat && window.CFFounding && window.CFFounding.isSoldOut(cat)) {
          if (lockSpot) lockSpot.scrollIntoView({ behavior: 'smooth' });
          notice('Founding spots for that category just sold out — pick another category, or choose a standard package.');
          return;
        }
      }
      if (!STRIPE_AMOUNTS[pkgKey] || !PACKAGES[pkgKey]) return;
      /* Auth gate (Dec 2, 2026 — Martin's QA catch): a Stripe payment
         needs an account to attach the order to, so a signed-out
         buyer goes to sign-up / sign-in on the Marketplace first.
         Their package is stashed (see stashPendingPay); index.html
         brings them straight back here after sign-in. Placed AFTER
         every unknown-key fail-safe above, so a bad key still bails
         to the plain link untouched. */
      if (!isSignedIn()) {
        ev.preventDefault();
        stashPendingPay(pkgKey);
        window.location.href = 'index.html';
        return;
      }
      ev.preventDefault();
      if (btn.dataset.cfStripeBusy) return;
      btn.dataset.cfStripeBusy = '1';
      var orig = btn.textContent;
      btn.textContent = 'Reserving…';
      /* Open the tab synchronously inside the click (popup blockers
         allow it here, not after awaits), then steer it once the
         reserve answers. If the tab could not open, fall back to
         same-tab navigation. */
      var win = null;
      try { win = window.open('about:blank', '_blank'); } catch (e) { win = null; }
      var go = function (url) {
        if (win && !win.closed) { try { win.location.href = url; return; } catch (e2) {} }
        window.location.href = url;
      };
      var done = function () {
        delete btn.dataset.cfStripeBusy;
        btn.textContent = orig;
      };
      (async function () {
        var client = getClient();
        if (!client) throw new Error('no live client');
        var user = null, buyerId = null, email = null, name = null, biz = null;
        try { var u = await client.auth.getUser(); if (u && u.data && u.data.user) user = u.data.user; } catch (e3) {}
        if (user) {
          buyerId = user.id;
          email = user.email || null;
          try { var pr = await client.from('profiles').select('display_name').eq('id', user.id).maybeSingle(); if (pr && !pr.error && pr.data) name = pr.data.display_name || null; } catch (e4) {}
          try { var bp = await client.from('business_profiles').select('display_name').eq('id', user.id).maybeSingle(); if (bp && !bp.error && bp.data) biz = bp.data.display_name || null; } catch (e5) {}
        }
        var row = {
          business_name: biz || name || null,
          package: PACKAGES[pkgKey][0],
          amount: STRIPE_AMOUNTS[pkgKey],
          buyer_name: name || null,
          buyer_email: email,
          buyer_phone: null,
          buyer_id: buyerId,
          payment_method: 'stripe',
          /* Founding card orders carry their category (the cap counts
             it) and the 12-month lock-in term — same as the Interac
             reserve. Standard orders stay null. */
          category: isFounding(pkgKey) ? (FOUNDING_CAT[pkgKey] || null) : null,
          term: isFounding(pkgKey) ? FOUNDING_TERM : null
        };
        var res = await client.from('orders').insert([row]).select('order_number').single();
        if (res.error && row.term && /term/i.test(res.error.message || '')) {
          /* Same retry as the Interac reserve: the orders.term
             migration may not have run yet. */
          delete row.term;
          res = await client.from('orders').insert([row]).select('order_number').single();
        }
        if (res.error) throw res.error;
        var num = res.data && res.data.order_number;
        if (!num) throw new Error('no order number');
        done();
        go(stripePayUrl(href, num));
      })().catch(function () {
        /* Fail-safe: plain link, no code — the payment still works. */
        done();
        go(href);
      });
    });
  }
  document.querySelectorAll('a.pay[data-package], a.fpay[data-package]').forEach(wireStripePay);
})();
