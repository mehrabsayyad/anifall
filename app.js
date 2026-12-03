/* ============================================================
   انی‌فال · منطق برنامه
   منابع داده: AniList (GraphQL) ← Kitsu (REST) ← حافظه‌ی محلی
   ============================================================ */
(function () {
  'use strict';

  const ANILIST_URL = 'https://graphql.anilist.co';
  const KITSU_URL = 'https://kitsu.io/api/edge';

  const MIN_GAP = 420;        // فاصله‌ی حداقلی بین درخواست‌ها
  const TIMEOUT = 9000;       // اگر منبعی جواب نداد، سریع سراغ منبع بعدی برو
  const FAV_KEY = 'animeland:saved:v2';   // کلید قدیمی؛ فقط برای مهاجرت
  const BOARDS_KEY = 'anifall:boards:v1';
  const DEFAULT_BOARD = 'default';
  const CACHE_KEY = 'animeland:cache:v3:';
  const SOURCES = ['anilist', 'kitsu'];

  let activeSource = null;

  const VIEWS = {
    airing: { label: 'در حال پخش', sub: 'انیمه‌هایی که همین حالا فصل جدیدشان پخش می‌شود' },
    upcoming: { label: 'به‌زودی', sub: 'آثاری که فصل آینده منتشر می‌شوند' },
    popular: { label: 'محبوب‌ترین‌ها', sub: 'پرمخاطب‌ترین انیمه‌های تاریخ' },
    movies: { label: 'فیلم‌ها', sub: 'بهترین فیلم‌های سینمایی انیمه' },
    series: { label: 'سریال‌ها', sub: 'سریال‌های تلویزیونی با بالاترین امتیاز' },
    classics: { label: 'کلاسیک‌ها', sub: 'آثار ماندگار پیش از سال ۲۰۰۵' },
    boards: { label: 'بوردها', sub: 'مجموعه‌های تصویری خودت' },
    shared: { label: 'بورد اشتراکی', sub: 'بوردی که با لینک برایت رسیده', chip: false },
  };

  const TYPE_LABELS = {
    tv: 'سریال', movie: 'فیلم', ova: 'OVA', ona: 'ONA',
    special: 'ویژه', music: 'موزیک', 'tv special': 'ویژه', unknown: 'انیمه',
  };

  const STATUS_LABELS = {
    airing: 'در حال پخش',
    finished: 'پایان‌یافته',
    upcoming: 'به‌زودی',
    hiatus: 'وقفه',
    cancelled: 'لغو شده',
  };

  const SEASON_LABELS = { winter: 'زمستان', spring: 'بهار', summer: 'تابستان', fall: 'پاییز' };

  const state = {
    view: 'airing',
    query: '',
    page: 0,
    items: [],
    painted: 0,
    hasNext: false,
    inflight: 0,
    token: 0,
    boards: [],
    boardId: DEFAULT_BOARD,
    sharedItems: [],
    sharedName: '',
    hero: null,
  };

  /* ---------- انتخابگرها ---------- */
  const $ = (id) => document.getElementById(id);
  const el = {
    chips: $('chips'),
    grid: $('grid'),
    sectionTitle: $('sectionTitle'),
    sectionSub: $('sectionSub'),
    loadMore: $('loadMore'),
    notice: $('notice'),
    noticeText: $('noticeText'),
    noticeRetry: $('noticeRetry'),
    searchInput: $('searchInput'),
    searchClear: $('searchClear'),
    favShortcut: $('favShortcut'),
    favCount: $('favCount'),
    heroTitle: $('heroTitle'),
    heroSub: $('heroSub'),
    heroChips: $('heroChips'),
    heroStack: $('heroStack'),
    heroDetails: $('heroDetails'),
    heroFav: $('heroFav'),
    modal: $('modal'),
    modalBody: $('modalBody'),
    boardBar: $('boardBar'),
    toastEl: $('toast'),
    brand: $('brand'),
  };

  /* ---------- ابزارها ---------- */
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function plain(value) {
    if (!value) return '';
    return String(value)
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/<\/?[a-z][^>]*>/gi, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&quot;/g, '"')
      .replace(/&#0?39;|&apos;/g, "'")
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function faNum(value) {
    if (typeof value !== 'number' || !isFinite(value)) return '—';
    try {
      return value.toLocaleString('fa-IR');
    } catch (err) {
      return String(value);
    }
  }

  const round1 = (n) => Math.round(n * 10) / 10;

  function shorten(text, max) {
    if (!text) return '';
    const clean = String(text).replace(/\s+/g, ' ').trim();
    if (clean.length <= max) return clean;
    return clean.slice(0, max).replace(/[\s،,.!?؛:]+\S*$/, '') + '…';
  }

  const typeLabel = (type) => (!type ? 'انیمه' : TYPE_LABELS[String(type).toLowerCase()] || String(type));
  const statusLabel = (status) => (!status ? '—' : STATUS_LABELS[String(status).toLowerCase()] || String(status));

  function ratingLabel(item) {
    if (!item) return '';
    if (item.adult) return 'بالای ۱۸ سال';
    const rating = String(item.rating || '').toLowerCase();
    if (!rating) return '';
    if (rating.indexOf('pg-13') === 0) return 'بالای ۱۳ سال';
    if (rating.indexOf('pg') === 0) return 'با نظارت والدین';
    if (rating.indexOf('r -') === 0 || rating.indexOf('r+') === 0 || rating.indexOf('r18') === 0) return 'بالای ۱۷ سال';
    if (rating.indexOf('rx') === 0) return 'بزرگسالان';
    if (rating.indexOf('g') === 0) return 'مناسب برای همه';
    return String(item.rating);
  }

  function durationLabel(minutes) {
    if (!minutes || typeof minutes !== 'number') return '—';
    return faNum(minutes) + ' دقیقه';
  }

  function airedLabel(item) {
    const from = item.startYear;
    const to = item.endYear;
    if (from && to && to !== from) return faNum(from) + ' تا ' + faNum(to);
    if (from) return faNum(from);
    return '—';
  }

  function seasonLabel(item) {
    if (!item || !item.season) return '';
    const name = SEASON_LABELS[String(item.season).toLowerCase()] || String(item.season);
    return item.seasonYear ? name + ' ' + faNum(item.seasonYear) : name;
  }

  /* ---------- صف درخواست با محدودیت نرخ و مهلت ---------- */
  let apiChain = Promise.resolve();
  let lastRequestAt = 0;

  function queuedFetch(url, options) {
    const run = async () => {
      const gap = MIN_GAP - (Date.now() - lastRequestAt);
      if (gap > 0) await sleep(gap);
      lastRequestAt = Date.now();

      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), TIMEOUT) : null;
      const opts = Object.assign({}, options || {});
      if (controller) opts.signal = controller.signal;

      try {
        return await fetch(url, opts);
      } finally {
        if (timer) clearTimeout(timer);
      }
    };

    const result = apiChain.then(run);
    apiChain = result.then(function () {}, function () {});
    return result;
  }

  async function fetchJSON(url, options) {
    let lastError = null;

    for (let attempt = 0; attempt < 2; attempt++) {
      let response = null;
      try {
        response = await queuedFetch(url, options);
      } catch (err) {
        lastError = err;
        if (err && err.name === 'AbortError') break;
        await sleep(600);
        continue;
      }

      if (response.ok) return response.json();

      lastError = new Error('HTTP ' + response.status);
      if (response.status === 429 || response.status >= 500) {
        await sleep(1200);
        continue;
      }
      break;
    }

    throw lastError || new Error('network');
  }

  /* ============================================================
     AniList
     ============================================================ */

  const ANI_FIELDS = [
    'id',
    'title { romaji english native }',
    'coverImage { extraLarge large color }',
    'bannerImage',
    'description(asHtml: false)',
    'averageScore', 'episodes', 'duration', 'status', 'format', 'season', 'seasonYear',
    'genres',
    'studios { nodes { name } }',
    'trailer { site id }',
    'popularity',
    'startDate { year month day }',
    'endDate { year month day }',
    'isAdult',
    'siteUrl',
  ].join(' ');

  const ANI_FILTERS = {
    airing: 'status: RELEASING, sort: POPULARITY_DESC',
    upcoming: 'status: NOT_YET_RELEASED, sort: POPULARITY_DESC',
    popular: 'sort: POPULARITY_DESC',
    movies: 'format: MOVIE, sort: SCORE_DESC, popularity_greater: 3000',
    series: 'format: TV, sort: SCORE_DESC, popularity_greater: 3000',
    classics: 'startDate_lesser: 20050101, sort: SCORE_DESC, popularity_greater: 1500',
  };

  const ANI_STATUS = {
    RELEASING: 'airing',
    FINISHED: 'finished',
    NOT_YET_RELEASED: 'upcoming',
    HIATUS: 'hiatus',
    CANCELLED: 'cancelled',
  };

  const ANI_FORMAT = {
    TV: 'tv', TV_SHORT: 'tv', MOVIE: 'movie', OVA: 'ova',
    ONA: 'ona', SPECIAL: 'special', MUSIC: 'music',
  };

  function fromAniList(media) {
    if (!media) return null;
    const title = media.title || {};
    const cover = media.coverImage || {};
    const start = media.startDate || {};
    const end = media.endDate || {};
    const studios = (media.studios && media.studios.nodes) || [];
    const trailer = media.trailer && media.trailer.site === 'youtube' && media.trailer.id
      ? 'https://www.youtube.com/watch?v=' + media.trailer.id
      : '';

    return {
      source: 'anilist',
      id: media.id,
      title: title.english || title.romaji || title.native || 'بدون عنوان',
      titleJp: title.native || title.romaji || '',
      image: cover.extraLarge || cover.large || '',
      banner: media.bannerImage || cover.extraLarge || '',
      score: typeof media.averageScore === 'number' ? media.averageScore / 10 : null,
      type: ANI_FORMAT[media.format] || 'unknown',
      status: ANI_STATUS[media.status] || '',
      year: start.year || null,
      startYear: start.year || null,
      endYear: end.year || null,
      episodes: media.episodes || null,
      durationMinutes: media.duration || null,
      rating: '',
      adult: Boolean(media.isAdult),
      synopsis: plain(media.description),
      genres: (media.genres || []).filter(Boolean),
      studios: studios.map((s) => s && s.name).filter(Boolean),
      trailer: trailer,
      members: media.popularity || null,
      rank: null,
      season: media.season ? String(media.season).toLowerCase() : '',
      seasonYear: media.seasonYear || null,
      siteUrl: media.siteUrl || '',
    };
  }

  function aniListQuery(body, variables) {
    return fetchJSON(ANILIST_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ query: body, variables: variables || {} }),
    }).then((json) => {
      if (!json || !json.data) throw new Error('anilist:empty');
      return json.data;
    });
  }

  const anilist = {
    key: 'anilist',

    async list(ctx) {
      if (ctx.query) {
        const query = 'query ($page: Int, $search: String) { Page(page: $page, perPage: 24) { pageInfo { hasNextPage } media(type: ANIME, isAdult: false, search: $search, sort: SEARCH_MATCH) { ' + ANI_FIELDS + ' } } }';
        const data = await aniListQuery(query, { page: ctx.page, search: ctx.query });
        const page = data.Page || {};
        return {
          items: (page.media || []).map(fromAniList).filter(Boolean),
          hasNext: Boolean(page.pageInfo && page.pageInfo.hasNextPage),
        };
      }

      const filters = ANI_FILTERS[ctx.view] || ANI_FILTERS.popular;
      const query = 'query ($page: Int) { Page(page: $page, perPage: 24) { pageInfo { hasNextPage } media(type: ANIME, isAdult: false, ' + filters + ') { ' + ANI_FIELDS + ' } } }';
      const data = await aniListQuery(query, { page: ctx.page });
      const page = data.Page || {};
      return {
        items: (page.media || []).map(fromAniList).filter(Boolean),
        hasNext: Boolean(page.pageInfo && page.pageInfo.hasNextPage),
      };
    },

    async detail(id) {
      const query = 'query ($id: Int) { Media(id: $id, type: ANIME) { ' + ANI_FIELDS + ' } }';
      const data = await aniListQuery(query, { id: Number(id) });
      return fromAniList(data.Media);
    },
  };

  /* ============================================================
     Kitsu
     ============================================================ */

  const KITSU_STATUS = {
    current: 'airing',
    finished: 'finished',
    upcoming: 'upcoming',
    tba: 'upcoming',
    unreleased: 'upcoming',
  };

  function fromKitsu(item, categories) {
    if (!item) return null;
    const a = item.attributes || {};
    const titles = a.titles || {};
    const poster = a.posterImage || {};
    const cover = a.coverImage || {};
    const refs = (item.relationships && item.relationships.categories && item.relationships.categories.data) || [];
    const genres = refs.map((ref) => categories[ref.id]).filter(Boolean);
    const startYear = a.startDate ? Number(String(a.startDate).slice(0, 4)) : null;
    const endYear = a.endDate ? Number(String(a.endDate).slice(0, 4)) : null;

    return {
      source: 'kitsu',
      id: Number(item.id),
      title: titles.en || titles.en_jp || a.canonicalTitle || 'بدون عنوان',
      titleJp: titles.ja_jp || titles.en_jp || '',
      image: poster.large || poster.medium || poster.original || '',
      banner: cover.large || cover.original || poster.large || '',
      score: a.averageRating ? Number(a.averageRating) / 10 : null,
      type: a.subtype ? String(a.subtype).toLowerCase() : 'unknown',
      status: KITSU_STATUS[a.status] || '',
      year: startYear,
      startYear: startYear,
      endYear: endYear,
      episodes: a.episodeCount || null,
      durationMinutes: a.episodeLength || null,
      rating: a.ageRating || '',
      adult: Boolean(a.nsfw),
      synopsis: plain(a.synopsis),
      genres: genres,
      studios: [],
      trailer: a.youtubeVideoId ? 'https://www.youtube.com/watch?v=' + a.youtubeVideoId : '',
      members: a.userCount || null,
      rank: a.ratingRank || null,
      season: '',
      seasonYear: null,
      siteUrl: a.slug ? 'https://kitsu.io/anime/' + a.slug : '',
    };
  }

  function kitsuCategories(included) {
    const map = {};
    (included || []).forEach((node) => {
      if (node && node.type === 'categories' && node.attributes) map[node.id] = node.attributes.title;
    });
    return map;
  }

  function kitsuListUrl(ctx) {
    const params = new URLSearchParams();
    params.set('page[limit]', '20');
    params.set('page[offset]', String((ctx.page - 1) * 20));
    params.set('include', 'categories');

    if (ctx.query) {
      params.set('filter[text]', ctx.query);
      params.set('sort', '-userCount');
    } else if (ctx.view === 'airing') {
      params.set('filter[status]', 'current');
      params.set('sort', 'popularityRank');
    } else if (ctx.view === 'upcoming') {
      params.set('filter[status]', 'upcoming');
      params.set('sort', 'popularityRank');
    } else if (ctx.view === 'movies') {
      params.set('filter[subtype]', 'movie');
      params.set('sort', 'ratingRank');
    } else if (ctx.view === 'series') {
      params.set('filter[subtype]', 'TV');
      params.set('sort', 'ratingRank');
    } else if (ctx.view === 'classics') {
      params.set('filter[subtype]', 'TV');
      params.set('filter[status]', 'finished');
      params.set('sort', 'ratingRank');
    } else {
      params.set('sort', 'popularityRank');
    }

    return KITSU_URL + '/anime?' + params.toString();
  }

  const kitsu = {
    key: 'kitsu',

    async list(ctx) {
      const json = await fetchJSON(kitsuListUrl(ctx), { headers: { Accept: 'application/vnd.api+json' } });
      const categories = kitsuCategories(json.included);
      const items = (json.data || []).map((item) => fromKitsu(item, categories)).filter(Boolean);
      const next = json.links && json.links.next;
      return { items: items, hasNext: Boolean(next) };
    },

    async detail(id) {
      const json = await fetchJSON(KITSU_URL + '/anime/' + Number(id) + '?include=categories', {
        headers: { Accept: 'application/vnd.api+json' },
      });
      if (!json || !json.data) throw new Error('kitsu:empty');
      return fromKitsu(json.data, kitsuCategories(json.included));
    },
  };

  const PROVIDERS = { anilist: anilist, kitsu: kitsu };

  /* ---------- انتخاب خودکار منبع ---------- */
  function sourceOrder(preferred) {
    const list = SOURCES.slice();
    const first = preferred || activeSource;
    if (!first || list.indexOf(first) < 0) return list;
    return [first].concat(list.filter((key) => key !== first));
  }

  async function withSources(task, preferred) {
    let lastError = null;
    const order = sourceOrder(preferred);
    for (let i = 0; i < order.length; i++) {
      const key = order[i];
      try {
        const result = await task(PROVIDERS[key], key);
        activeSource = key;
        return result;
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError || new Error('all-sources-failed');
  }

  /* ---------- حافظه‌ی محلی ---------- */
  function readStore(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (err) {
      return fallback;
    }
  }

  function writeStore(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (err) {
      /* حافظه پر است یا دسترسی نداریم */
    }
  }

  /* ---------- بوردها ---------- */
  function makeBoardId() {
    return 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  }

  function cleanItems(list) {
    return (Array.isArray(list) ? list : []).filter((item) =>
      item && typeof item.id === 'number' && item.title && PROVIDERS[item.source]
    );
  }

  function loadBoards() {
    const raw = readStore(BOARDS_KEY, null);
    let boards = [];

    if (Array.isArray(raw)) {
      boards = raw.map((board) => ({
        id: String((board && board.id) || makeBoardId()),
        name: String((board && board.name) || 'بورد بی‌نام').slice(0, 40),
        items: cleanItems(board && board.items),
      }));
    } else {
      const legacy = cleanItems(readStore(FAV_KEY, []));
      if (legacy.length) boards = [{ id: DEFAULT_BOARD, name: 'ذخیره‌شده‌ها', items: legacy }];
    }

    if (!boards.some((board) => board.id === DEFAULT_BOARD)) {
      boards.unshift({ id: DEFAULT_BOARD, name: 'ذخیره‌شده‌ها', items: [] });
    }
    return boards;
  }

  const saveBoards = () => writeStore(BOARDS_KEY, state.boards);

  function boardById(id) {
    return state.boards.find((board) => board.id === id) || state.boards[0];
  }

  const activeBoard = () => boardById(state.boardId);

  function boardOf(anime) {
    if (!anime) return null;
    return state.boards.find((board) =>
      board.items.some((item) => item.id === anime.id && item.source === anime.source)
    ) || null;
  }

  const isFav = (anime) => Boolean(boardOf(anime));

  function toggleInBoard(board, anime) {
    const index = board.items.findIndex((item) => item.id === anime.id && item.source === anime.source);
    if (index >= 0) {
      board.items.splice(index, 1);
      return false;
    }
    board.items.unshift(anime);
    return true;
  }

  function afterBoardChange(anime) {
    saveBoards();
    syncFavUI();
    updateBoardPicker(anime);
    refreshBoardView();
  }

  function toggleFavorite(anime) {
    if (!anime || typeof anime.id !== 'number' || !anime.source) return;
    const existing = boardOf(anime);
    const target = existing || activeBoard();
    const added = toggleInBoard(target, anime);
    afterBoardChange(anime);
    toast(added ? 'به «' + target.name + '» اضافه شد' : 'از «' + target.name + '» برداشته شد');
  }

  function toggleIn(id, anime) {
    const board = boardById(id);
    if (!board || !anime) return;
    const added = toggleInBoard(board, anime);
    afterBoardChange(anime);
    toast(added ? 'به «' + board.name + '» اضافه شد' : 'از «' + board.name + '» برداشته شد');
  }

  function createBoard(name) {
    const title = String(name || '').trim().slice(0, 40);
    if (!title) return null;
    const board = { id: makeBoardId(), name: title, items: [] };
    state.boards.push(board);
    saveBoards();
    return board;
  }

  function deleteBoard(id) {
    if (id === DEFAULT_BOARD) {
      toast('بورد پیش‌فرض پاک نمی‌شود');
      return;
    }
    state.boards = state.boards.filter((board) => board.id !== id);
    saveBoards();
    if (state.boardId === id) state.boardId = DEFAULT_BOARD;
    paintBoards();
    syncFavUI();
    updateHeading();
    toast('بورد پاک شد');
  }

  function findAnime(id, source) {
    const match = (item) => item && item.id === id && (!source || item.source === source);
    for (let i = 0; i < state.boards.length; i++) {
      const found = state.boards[i].items.find(match);
      if (found) return found;
    }
    return state.items.find(match) ||
      state.sharedItems.find(match) ||
      (match(state.hero) ? state.hero : null);
  }

  /* ---------- توست ---------- */
  let toastTimer = null;

  function toast(message) {
    if (!el.toastEl) return;
    el.toastEl.textContent = message;
    el.toastEl.hidden = false;
    requestAnimationFrame(() => el.toastEl.classList.add('is-on'));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.toastEl.classList.remove('is-on');
      setTimeout(() => { el.toastEl.hidden = true; }, 300);
    }, 2200);
  }

  function heartSVG() {
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.4 4.6 13a4.6 4.6 0 0 1 0-6.5 4.6 4.6 0 0 1 6.5 0l.9.9.9-.9a4.6 4.6 0 0 1 6.5 6.5Z"/></svg>';
  }

  const favAttrs = (anime) => 'data-fav="' + anime.id + '" data-src="' + esc(anime.source) + '"';

  function savedSomewhere(id, source) {
    return state.boards.some((board) =>
      board.items.some((item) => String(item.id) === String(id) && item.source === source)
    );
  }

  function syncFavUI() {
    const total = state.boards.reduce((sum, board) => sum + board.items.length, 0);
    el.favCount.textContent = faNum(total);

    Array.prototype.forEach.call(document.querySelectorAll('[data-fav]'), (button) => {
      const on = savedSomewhere(button.getAttribute('data-fav'), button.getAttribute('data-src'));
      button.classList.toggle('is-on', on);
      button.setAttribute('aria-pressed', on ? 'true' : 'false');
      button.setAttribute('aria-label', on ? 'حذف از بورد' : 'ذخیره در بورد');
    });

    if (state.hero) {
      const on = isFav(state.hero);
      el.heroFav.textContent = on ? 'حذف از بورد' : 'ذخیره در بورد';
      el.heroFav.classList.toggle('is-on', on);
    }
  }

  /* ---------- کارت ---------- */
  const ARTS = ['あ', 'ア', '梦', '光', '花', '星', '空', '桜'];

  function cardHTML(anime, index) {
    const delay = Math.min(index || 0, 16) * 34;
    const fav = isFav(anime);
    const art = anime.id % ARTS.length;
    const tall = index % 6 === 0 ? ' card--tall' : '';

    const meta = [];
    if (anime.year) meta.push(faNum(anime.year));
    if (anime.type && typeLabel(anime.type) !== 'انیمه') meta.push(typeLabel(anime.type));
    if (anime.episodes) meta.push(faNum(anime.episodes) + ' قسمت');

    return '' +
      '<article class="card' + tall + '" data-id="' + anime.id + '" data-src="' + esc(anime.source) + '" ' +
        'tabindex="0" role="button" aria-label="' + esc(anime.title) + '" style="animation-delay:' + delay + 'ms">' +
        '<div class="card__poster">' +
          '<div class="card__art art-' + art + '"><span>' + ARTS[art] + '</span></div>' +
          (anime.image ? '<img src="' + esc(anime.image) + '" alt="" loading="lazy" decoding="async" />' : '') +
          '<div class="card__sheen"></div>' +
          (anime.score ? '<span class="card__score">★ <b>' + esc(faNum(round1(anime.score))) + '</b></span>' : '') +
          '<span class="card__kind">' + esc(typeLabel(anime.type)) + '</span>' +
          '<button class="card__fav' + (fav ? ' is-on' : '') + '" type="button" ' + favAttrs(anime) + ' ' +
            'aria-pressed="' + (fav ? 'true' : 'false') + '" aria-label="' + (fav ? 'حذف از ذخیره‌شده‌ها' : 'ذخیره کردن') + '">' +
            heartSVG() +
          '</button>' +
        '</div>' +
        '<div class="card__body">' +
          '<h3 class="card__title" dir="auto">' + esc(anime.title) + '</h3>' +
          '<div class="card__row">' +
            '<span class="card__meta">' + esc(meta.join(' · ')) + '</span>' +
            '<span class="card__genres">' +
              (anime.genres || []).slice(0, 2).map((g) => '<span>' + esc(g) + '</span>').join('') +
            '</span>' +
          '</div>' +
        '</div>' +
      '</article>';
  }

  /* ---------- چیدمان ستونی ---------- */
  function columnCount() {
    const width = window.innerWidth;
    if (width < 520) return 2;
    if (width < 800) return 3;
    if (width < 1080) return 4;
    return 5;
  }

  function paintGrid(forceFull) {
    const want = columnCount();
    let cols = Array.prototype.slice.call(el.grid.children);
    const full = Boolean(forceFull) || cols.length !== want;

    if (full) {
      el.grid.innerHTML = '';
      for (let i = 0; i < want; i++) {
        const col = document.createElement('div');
        col.className = 'masonry__col';
        el.grid.appendChild(col);
      }
      cols = Array.prototype.slice.call(el.grid.children);
      state.painted = 0;
    }

    const start = state.painted;
    for (let i = start; i < state.items.length; i++) {
      cols.sort((a, b) => a.offsetHeight - b.offsetHeight);
      cols[0].insertAdjacentHTML('beforeend', cardHTML(state.items[i], i));
    }
    state.painted = state.items.length;
  }

  function renderSkeletons(count) {
    const want = columnCount();
    let html = '';
    for (let c = 0; c < want; c++) {
      html += '<div class="masonry__col">';
      for (let i = 0; i < Math.ceil((count || 15) / want); i++) {
        html += '<div class="skeleton"><div class="skeleton__poster"></div></div>';
      }
      html += '</div>';
    }
    el.grid.innerHTML = html;
    state.painted = 0;
  }

  function showNotice(text, withRetry) {
    el.noticeText.textContent = text;
    el.noticeRetry.hidden = !withRetry;
    el.notice.hidden = false;
  }

  const hideNotice = () => { el.notice.hidden = true; };

  /* ---------- چیپ‌ها و عنوان ---------- */
  function renderChips() {
    const discover = '<button class="tab tab--spark" type="button" data-action="discover">کشف</button>';
    const chips = Object.keys(VIEWS).filter((key) => VIEWS[key].chip !== false).map((key) =>
      '<button class="tab' + (key === state.view ? ' is-active' : '') + '" type="button" data-view="' + key + '">' +
        esc(VIEWS[key].label) +
      '</button>'
    ).join('');
    el.chips.innerHTML = discover + chips;
  }

  function markActiveChip() {
    Array.prototype.forEach.call(el.chips.querySelectorAll('.tab[data-view]'), (chip) => {
      chip.classList.toggle('is-active', chip.getAttribute('data-view') === state.view && !state.query);
    });
  }

  function updateHeading() {
    if (state.query) {
      el.sectionTitle.textContent = 'نتایج «' + state.query + '»';
      el.sectionSub.textContent = 'هر انیمه یا فیلمی که با این عبارت مطابقت دارد';
      return;
    }
    if (state.view === 'board') {
      const board = boardById(state.boardId);
      el.sectionTitle.textContent = 'بورد · ' + board.name;
      el.sectionSub.textContent = board.items.length ? faNum(board.items.length) + ' پین' : 'هنوز خالی است';
      return;
    }
    if (state.view === 'shared') {
      el.sectionTitle.textContent = 'بورد اشتراکی' + (state.sharedName ? ' · ' + state.sharedName : '');
      el.sectionSub.textContent = state.sharedItems.length
        ? faNum(state.sharedItems.length) + ' پین از یک دوست'
        : 'در حال خواندن لینک…';
      return;
    }
    const view = VIEWS[state.view];
    if (!view) return;
    el.sectionTitle.textContent = view.label;
    el.sectionSub.textContent = view.sub;
  }

  /* ---------- بارگذاری ---------- */
  function cacheKey() {
    return CACHE_KEY + (state.query ? 'q:' + state.query : state.view);
  }

  /* ---------- نمایش بوردها ---------- */
  function boardTileHTML(board) {
    const cover = board.items.filter((item) => item.image).slice(0, 4);
    let mosaic = '';
    for (let i = 0; i < 4; i++) {
      const item = cover[i];
      if (item) {
        mosaic += '<img src="' + esc(item.image) + '" alt="" loading="lazy" decoding="async" />';
      } else {
        const art = (board.id.length + i * 3) % ARTS.length;
        mosaic += '<div class="card__art art-' + art + '"><span>' + ARTS[art] + '</span></div>';
      }
    }
    return '' +
      '<article class="board-tile" data-board="' + esc(board.id) + '" tabindex="0" role="button" aria-label="' + esc(board.name) + '">' +
        '<div class="board-tile__mosaic">' + mosaic +
          '<span class="board-tile__count">' + esc(faNum(board.items.length)) + '</span>' +
          (board.items.length ? '' : '<span class="board-tile__empty">هنوز خالی</span>') +
        '</div>' +
        '<span class="board-tile__name">' + esc(board.name) + '</span>' +
      '</article>';
  }

  function paintBoards() {
    state.token += 1;
    state.items = [];
    state.painted = 0;
    state.hasNext = false;
    el.loadMore.hidden = true;
    el.boardBar.hidden = true;
    hideNotice();
    updateHeading();
    markActiveChip();

    const tiles = state.boards.map(boardTileHTML).join('');
    const creator = '' +
      '<div class="board-tile board-tile--new">' +
        '<span>بورد تازه بساز</span>' +
        '<input id="newBoardName" type="text" maxlength="40" placeholder="مثلاً گریه‌آور" aria-label="اسم بورد تازه" />' +
        '<button type="button" id="newBoardBtn">بساز</button>' +
      '</div>';
    el.grid.innerHTML = '<div class="boards">' + tiles + creator + '</div>';
  }

  function showBoardBar(board) {
    el.boardBar.hidden = false;
    el.boardBar.innerHTML =
      '<button class="boardbar__btn boardbar__btn--accent" type="button" data-bar="share">کپی لینک بورد</button>' +
      '<button class="boardbar__btn" type="button" data-bar="back">همه‌ی بوردها</button>' +
      (board.id === DEFAULT_BOARD
        ? ''
        : '<button class="boardbar__btn boardbar__btn--danger" type="button" data-bar="delete">حذف بورد</button>');
  }

  function paintBoard(id) {
    const board = boardById(id);
    state.token += 1;
    state.boardId = board.id;
    state.items = board.items.slice();
    state.painted = 0;
    state.hasNext = false;
    el.loadMore.hidden = true;
    hideNotice();
    updateHeading();
    showBoardBar(board);
    if (!state.items.length) {
      el.grid.innerHTML = '';
      showNotice('این بورد خالی است. روی قلبِ هر پین بزن تا اینجا جمع شود.', false);
      return;
    }
    paintGrid(true);
    syncFavUI();
  }

  function paintSharedView() {
    state.token += 1;
    state.items = state.sharedItems.slice();
    state.painted = 0;
    state.hasNext = false;
    el.loadMore.hidden = true;
    el.boardBar.hidden = true;
    hideNotice();
    updateHeading();
    if (!state.items.length) {
      el.grid.innerHTML = '';
      showNotice('این بورد خالی است.', false);
      return;
    }
    paintGrid(true);
    syncFavUI();
  }

  function refreshBoardView() {
    if (state.query) return;
    if (state.view === 'boards') paintBoards();
    else if (state.view === 'board') paintBoard(state.boardId);
  }

  /* ---------- لینک اشتراکی ---------- */
  function shareBoard(board) {
    if (!board.items.length) {
      toast('بورد خالی است؛ اول چند پین اضافه کن');
      return;
    }
    const pairs = board.items.map((item) => [item.source, item.id]);
    let payload;
    try {
      payload = btoa(encodeURIComponent(JSON.stringify({ n: board.name, i: pairs })));
    } catch (err) {
      toast('ساخت لینک ممکن نشد');
      return;
    }
    const url = location.origin + location.pathname + '#b=' + encodeURIComponent(payload);
    const done = () => toast('لینک بورد کپی شد');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(done, () => window.prompt('لینک بورد:', url));
    } else {
      window.prompt('لینک بورد:', url);
    }
  }

  function readSharedHash() {
    const hash = String(location.hash || '');
    const match = hash.match(/[#&]b=([^&]+)/);
    if (!match) return null;
    try {
      const data = JSON.parse(decodeURIComponent(atob(decodeURIComponent(match[1]))));
      if (!data || !Array.isArray(data.i)) return null;
      return {
        name: String(data.n || ''),
        pairs: data.i.filter((pair) => Array.isArray(pair) && pair.length === 2),
      };
    } catch (err) {
      return null;
    }
  }

  async function loadShared(shared) {
    state.view = 'shared';
    state.query = '';
    state.sharedName = shared.name || '';
    state.sharedItems = [];
    state.token += 1;
    el.boardBar.hidden = true;
    hideNotice();
    markActiveChip();
    updateHeading();
    renderSkeletons(9);

    const groups = { anilist: [], kitsu: [] };
    shared.pairs.forEach((pair) => {
      const source = String(pair[0]);
      const id = Number(pair[1]);
      if (groups[source] && id && groups[source].indexOf(id) < 0) groups[source].push(id);
    });

    const items = [];
    try {
      if (groups.anilist.length) {
        const data = await aniListQuery(
          'query ($ids: [Int]) { Page(perPage: 50) { media(id_in: $ids, type: ANIME) { ' + ANI_FIELDS + ' } } }',
          { ids: groups.anilist }
        );
        const page = data.Page || {};
        (page.media || []).map(fromAniList).filter(Boolean).forEach((item) => items.push(item));
      }
      if (groups.kitsu.length) {
        const json = await fetchJSON(
          KITSU_URL + '/anime?filter[id]=' + groups.kitsu.join(',') + '&page[limit]=20&include=categories',
          { headers: { Accept: 'application/vnd.api+json' } }
        );
        const cats = kitsuCategories(json.included);
        (json.data || []).map((item) => fromKitsu(item, cats)).filter(Boolean).forEach((item) => items.push(item));
      }
    } catch (err) {
      /* هر چه آمد را نشان می‌دهیم */
    }

    const byKey = {};
    items.forEach((item) => { byKey[item.source + ':' + item.id] = item; });
    state.sharedItems = shared.pairs
      .map((pair) => byKey[String(pair[0]) + ':' + Number(pair[1])])
      .filter(Boolean);

    paintSharedView();
    if (state.sharedItems.length) toast('بورد «' + (shared.name || 'اشتراکی') + '» بارگذاری شد');
  }

  async function openDiscoverDeck(filters, page) {
    const query = 'query ($page: Int) { Page(page: $page, perPage: 24) { media(type: ANIME, isAdult: false, ' + filters + ') { ' + ANI_FIELDS + ' } } }';
    const data = await aniListQuery(query, { page: page || 1 });
    const pageData = data.Page || {};
    return (pageData.media || []).map(fromAniList).filter(Boolean);
  }

  function buildHero(items) {
    if (state.hero || state.view !== 'airing' || state.query) return;
    const pool = items.filter((item) => item.image).slice();
    if (!pool.length) return;
    pool.sort((a, b) => (b.score || 0) - (a.score || 0));
    const top = pool.slice(0, 6);
    const withText = top.filter((item) => item.synopsis && item.synopsis.length > 60);
    const candidates = withText.length ? withText : top;
    const main = candidates[Math.floor(Math.random() * candidates.length)];
    const rest = candidates.filter((item) => item.id !== main.id || item.source !== main.source).slice(0, 2);
    renderHero(main, rest);
  }

  async function loadList(options) {
    const reset = !options || options.reset !== false;

    if (!state.query) {
      if (state.view === 'boards') { paintBoards(); return; }
      if (state.view === 'board') { paintBoard(state.boardId); return; }
      if (state.view === 'shared') { paintSharedView(); return; }
    }
    if (!reset && state.inflight > 0) return;

    const token = ++state.token;
    const page = reset ? 1 : state.page + 1;

    state.inflight += 1;
    if (reset) {
      renderSkeletons(15);
      hideNotice();
      el.loadMore.hidden = true;
    } else {
      el.loadMore.disabled = true;
      el.loadMore.textContent = 'در حال بارگذاری…';
    }

    try {
      const result = await withSources((provider) =>
        provider.list({ view: state.view, page: page, query: state.query })
      );

      if (token !== state.token) return;

      const items = result.items.filter((item) => item && item.id);
      state.page = page;
      state.hasNext = result.hasNext;

      if (reset) {
        state.items = items;
        paintGrid(true);
        if (items.length) writeStore(cacheKey(), items.slice(0, 60));
        buildHero(items);
      } else {
        state.items = state.items.concat(items);
        paintGrid(false);
      }

      el.loadMore.hidden = !state.hasNext || items.length === 0;

      if (!state.items.length) {
        showNotice(state.query
          ? 'برای «' + state.query + '» چیزی پیدا نشد. اسم انگلیسی اثر را امتحان کن.'
          : 'فعلاً داده‌ای برای این بخش در دسترس نیست.', false);
      }
    } catch (err) {
      if (token !== state.token) return;

      const cached = reset ? readStore(cacheKey(), null) : null;
      if (Array.isArray(cached) && cached.length) {
        state.items = cached;
        paintGrid(true);
        el.loadMore.hidden = true;
        showNotice('هر دو منبع داده در دسترس نبودند؛ آخرین نسخه‌ی ذخیره‌شده روی این دستگاه نشان داده می‌شود.', true);
      } else {
        if (reset) {
          state.items = [];
          el.grid.innerHTML = '';
          state.painted = 0;
        }
        showNotice('دریافت اطلاعات ممکن نشد. اتصال اینترنت را بررسی کن و دوباره تلاش کن.', true);
      }
    } finally {
      state.inflight = Math.max(0, state.inflight - 1);
      el.loadMore.disabled = false;
      el.loadMore.textContent = 'پین‌های بیشتر';
      syncFavUI();
    }
  }

  /* ---------- هیرو ---------- */
  function stackCard(anime, position) {
    if (!anime) return '';
    const art = anime.id % ARTS.length;
    return '' +
      '<div class="stack__card stack__card--' + position + '">' +
        '<div class="card__art art-' + art + '"><span>' + ARTS[art] + '</span></div>' +
        (anime.image ? '<img src="' + esc(anime.image) + '" alt="" loading="eager" />' : '') +
      '</div>';
  }

  function renderHero(anime, extras) {
    if (!anime) return;
    state.hero = anime;

    el.heroTitle.textContent = anime.title;
    el.heroSub.textContent = shorten(anime.synopsis, 220) || 'خلاصه‌ای برای این اثر ثبت نشده است.';

    const tags = [];
    if (anime.score) tags.push('<span class="tag tag--score">★ ' + esc(faNum(round1(anime.score))) + '</span>');
    if (anime.type) tags.push('<span class="tag">' + esc(typeLabel(anime.type)) + '</span>');
    if (anime.year) tags.push('<span class="tag">' + esc(faNum(anime.year)) + '</span>');
    if (anime.episodes) tags.push('<span class="tag">' + esc(faNum(anime.episodes)) + ' قسمت</span>');
    if (anime.status) tags.push('<span class="tag tag--live">' + esc(statusLabel(anime.status)) + '</span>');
    (anime.genres || []).slice(0, 2).forEach((g) => tags.push('<span class="tag">' + esc(g) + '</span>'));
    el.heroChips.innerHTML = tags.join('');

    const sides = extras || [];
    el.heroStack.innerHTML =
      stackCard(sides[0], 'c') +
      stackCard(sides[1], 'a') +
      stackCard(anime, 'b') +
      '<span class="stack__tape"></span>' +
      '<span class="stack__stamp">' + ARTS[anime.id % ARTS.length] + '</span>';

    el.heroDetails.hidden = false;
    el.heroFav.hidden = false;
    syncFavUI();
  }

  /* ============================================================
     ترجمه‌ی خلاصه به فارسی
     ============================================================ */

  const FA_CACHE_KEY = 'anifall:fa:v2';
  const FA_CACHE_MAX = 160;

  let faCache = null;
  let synopsisRun = 0;

  function faCacheLoad() {
    if (faCache) return faCache;
    faCache = {};
    try {
      const raw = localStorage.getItem(FA_CACHE_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed && typeof parsed === 'object') faCache = parsed;
    } catch (err) {
      faCache = {};
    }
    return faCache;
  }

  function faCacheSave() {
    if (!faCache) return;
    const keys = Object.keys(faCache);
    const extra = keys.length - FA_CACHE_MAX;
    if (extra > 0) keys.slice(0, extra).forEach((key) => { delete faCache[key]; });
    try {
      localStorage.setItem(FA_CACHE_KEY, JSON.stringify(faCache));
    } catch (err) {
      /* جای ذخیره نیست؛ ترجمه فقط در همین نشست می‌ماند */
    }
  }

  function faForget(key) {
    const cache = faCacheLoad();
    if (cache[key]) {
      delete cache[key];
      faCacheSave();
    }
  }

  const FA_PERSIAN = /[\u0600-\u06FF]/;
  const FA_LATIN_WORD = /[A-Za-z]{3,}/g;

  /* متن را برای ترجمه تمیز می‌کند: یادداشت منبع را جدا و امضای نویسنده را حذف می‌کند */
  function faPrepare(text) {
    let body = String(text || '').replace(/\s+/g, ' ').trim();
    let source = '';

    const note = body.match(/[([]\s*(?:source|adapted from)\s*:\s*([^)\]]{2,60})[)\]]\s*$/i);
    if (note) {
      source = note[1].trim();
      body = body.slice(0, note.index).trim();
    }

    body = body
      .replace(/\[\s*written by[^\]]*\]/gi, ' ')
      .replace(/\(\s*written by[^)]*\)/gi, ' ')
      .replace(/\[\s*from[^\]]{0,60}\]/gi, ' ')
      .replace(/^[\s*_#>-]+/, '')
      .replace(/\s{2,}/g, ' ')
      .trim();

    return { body: body, source: source };
  }

  /* تکه‌های جمله‌ای را بدون چسبیدن کلمه‌ها به هم می‌چسباند */
  function faJoin(parts) {
    let out = '';
    (parts || []).forEach((raw) => {
      const part = String(raw == null ? '' : raw);
      if (!part.trim()) return;
      if (out && !/\s$/.test(out) && !/^\s/.test(part)) out += ' ';
      out += part;
    });
    return out.replace(/[ \t]{2,}/g, ' ').trim();
  }

  /* نشانه‌های مارک‌داون و فاصله‌های خراب را از خروجی پاک می‌کند */
  function faPolish(text) {
    return String(text || '')
      .replace(/<[^>]*>/g, ' ')
      .replace(/[*_`#]+/g, '')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/\s+([،؛.!؟:])/g, '$1')
      .replace(/([،؛.!؟:])(?=[^\s\d])/g, '$1 ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /* انگلیسی‌مانده‌ی زیاد یعنی ترجمه ناقص بوده */
  function faQuality(persian, english) {
    const text = String(persian || '').trim();
    if (text.length < 4) return 0;
    if (!FA_PERSIAN.test(text)) return 0;

    const persianChars = (text.match(/[\u0600-\u06FF]/g) || []).length;
    const ratio = persianChars / text.length;
    if (ratio < 0.45) return 0;

    const leftovers = (text.match(FA_LATIN_WORD) || []).length;
    const sourceWords = (String(english || '').match(FA_LATIN_WORD) || []).length;
    if (sourceWords > 12 && leftovers > sourceWords * 0.5) return 0;

    if (text.length < String(english || '').length * 0.35) return 0;
    return 1;
  }

  /* جمله‌ها را طوری دسته می‌کند که هیچ جمله‌ای نصفه نماند */
  function faChunks(text, limit) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return [];

    const sentences = clean.match(/[^.!?…]+[.!?…]*/g) || [clean];
    const chunks = [];
    let current = '';

    sentences.forEach((raw) => {
      let piece = raw.trim();
      if (!piece) return;

      while (piece.length > limit) {
        if (current) {
          chunks.push(current);
          current = '';
        }
        let cut = piece.slice(0, limit);
        const space = cut.lastIndexOf(' ');
        if (space > limit * 0.6) cut = cut.slice(0, space);
        chunks.push(cut.trim());
        piece = piece.slice(cut.length).trim();
      }
      if (!piece) return;

      if (current && (current + ' ' + piece).length > limit) {
        chunks.push(current);
        current = piece;
      } else {
        current = current ? current + ' ' + piece : piece;
      }
    });

    if (current) chunks.push(current);
    return chunks;
  }

  /* سرویس اصلی: همان مترجم گوگل، با dj=1 تا جمله‌ها ساختارمند برگردند */
  function faGoogle(text) {
    const url = 'https://translate.googleapis.com/translate_a/single' +
      '?client=gtx&sl=en&tl=fa&dt=t&dj=1&q=' + encodeURIComponent(text);

    return faEndpoint(url);
  }

  /* همان سرویس روی میزبان دیگر، برای وقتی که اولی مسدود یا کند است */
  function faGoogleLite(text) {
    const url = 'https://clients5.google.com/translate_a/t' +
      '?client=dict-chrome-ex&sl=en&tl=fa&q=' + encodeURIComponent(text);

    return fetch(url).then((res) => {
      if (!res.ok) throw new Error('lite:http');
      return res.json();
    }).then((data) => {
      const out = Array.isArray(data) ? faJoin(data.filter((item) => typeof item === 'string')) : '';
      if (!out) throw new Error('lite:empty');
      return out;
    });
  }

  function faEndpoint(url) {
    return fetch(url).then((res) => {
      if (!res.ok) throw new Error('google:http');
      return res.json();
    }).then((data) => {
      if (data && Array.isArray(data.sentences)) {
        const out = faJoin(data.sentences.map((item) => (item && typeof item.trans === 'string' ? item.trans : '')));
        if (!out) throw new Error('google:empty');
        return out;
      }
      if (Array.isArray(data) && Array.isArray(data[0])) {
        const out = faJoin(data[0].map((part) => (part && typeof part[0] === 'string' ? part[0] : '')));
        if (!out) throw new Error('google:empty');
        return out;
      }
      throw new Error('google:shape');
    });
  }

  async function faTranslate(text) {
    const prepared = faPrepare(text);
    const body = prepared.body;
    if (!body) return { text: '', source: prepared.source };

    const chunks = faChunks(body, 3500);
    const parts = [];

    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      let part = '';

      try {
        part = await faGoogle(chunk);
      } catch (err) {
        part = '';
      }

      if (!faQuality(part, chunk)) {
        try {
          part = await faGoogleLite(chunk);
        } catch (err) {
          part = '';
        }
      }

      if (!faQuality(part, chunk)) return { text: '', source: prepared.source };
      parts.push(part);
      if (i < chunks.length - 1) await sleep(120);
    }

    return { text: faPolish(faJoin(parts)), source: prepared.source };
  }

  function bindSynopsisToggle(node, bar, original, persian, sourceNote, onRetry) {
    let showingOriginal = false;
    bar.hidden = false;
    bar.innerHTML =
      '<span class="detail__trans-badge">ترجمه‌ی ماشینی</span>' +
      (sourceNote ? '<span class="detail__trans-src">منبع: ' + esc(sourceNote) + '</span>' : '') +
      '<button class="detail__trans-btn" type="button" data-trans="toggle">متن اصلی</button>' +
      (onRetry ? '<button class="detail__trans-btn detail__trans-btn--ghost" type="button" data-trans="again">از نو ترجمه کن</button>' : '');

    const toggle = bar.querySelector('[data-trans="toggle"]');
    if (toggle) {
      toggle.addEventListener('click', () => {
        showingOriginal = !showingOriginal;
        node.textContent = showingOriginal ? original : persian;
        node.classList.toggle('is-original', showingOriginal);
        toggle.textContent = showingOriginal ? 'ترجمه‌ی فارسی' : 'متن اصلی';
      });
    }

    const again = bar.querySelector('[data-trans="again"]');
    if (again) {
      again.addEventListener('click', () => {
        if (onRetry) onRetry();
      });
    }
  }

  async function loadPersianSynopsis(anime) {
    const run = ++synopsisRun;
    const node = document.getElementById('detailSynopsis');
    const bar = document.getElementById('detailTrans');
    if (!node || !bar) return;

    const original = String((anime && anime.synopsis) || '').trim();
    if (original.length < 12) return;

    const key = anime.source + ':' + anime.id;
    const retry = () => {
      faForget(key);
      node.textContent = original;
      node.classList.add('is-original');
      loadPersianSynopsis(anime);
    };

    const cache = faCacheLoad();
    const known = cache[key];

    if (known && known.v && faQuality(known.v, original)) {
      node.textContent = known.v;
      node.classList.remove('is-original');
      bindSynopsisToggle(node, bar, original, known.v, known.s || '', retry);
      return;
    }

    bar.hidden = false;
    bar.innerHTML = '<span class="detail__trans-status">در حال ترجمه‌ی خلاصه…</span>';

    let result = { text: '', source: '' };
    try {
      result = await faTranslate(original);
    } catch (err) {
      result = { text: '', source: '' };
    }
    if (run !== synopsisRun) return;

    const liveNode = document.getElementById('detailSynopsis');
    const liveBar = document.getElementById('detailTrans');
    if (!liveBar) return;

    if (!liveNode || !result.text) {
      liveBar.hidden = false;
      liveBar.innerHTML =
        '<span class="detail__trans-badge">ترجمه نشد</span>' +
        '<button class="detail__trans-btn" type="button" data-trans="again">تلاش دوباره</button>';
      const again = liveBar.querySelector('[data-trans="again"]');
      if (again) again.addEventListener('click', retry);
      return;
    }

    cache[key] = { v: result.text, s: result.source, t: Date.now() };
    faCacheSave();
    liveNode.textContent = result.text;
    liveNode.classList.remove('is-original');
    bindSynopsisToggle(liveNode, liveBar, original, result.text, result.source, retry);
  }

  /* ---------- شیت جزئیات ---------- */
  let detailToken = 0;
  let currentDetail = null;

  function boardPickerHTML(anime) {
    if (!anime) return '';
    const chips = state.boards.map((board) => {
      const on = board.items.some((item) => item.id === anime.id && item.source === anime.source);
      return '<button class="boardchip' + (on ? ' is-on' : '') + '" type="button" data-board-pick="' + esc(board.id) + '">' +
        (on ? '✓ ' : '+ ') + esc(board.name) +
      '</button>';
    }).join('');
    return '<span class="detail__boards-label">در بوردها</span>' + chips;
  }

  function updateBoardPicker(anime) {
    const picker = document.getElementById('boardPicker');
    if (!picker || !anime) return;
    picker.innerHTML = boardPickerHTML(anime);
  }

  function openSheet() {
    el.modal.hidden = false;
    document.body.classList.add('is-locked');
  }

  function closeSheet() {
    el.modal.hidden = true;
    document.body.classList.remove('is-locked');
    const deckEl = document.getElementById('deck');
    if (deckEl && !deckEl.hidden) document.body.classList.add('is-locked');
    detailToken += 1;
    watchToken += 1;
    synopsisRun += 1;
    el.modalBody.innerHTML = '';
  }

  async function openDetails(id, source) {
    if (!id) return;
    openSheet();
    const token = ++detailToken;
    el.modalBody.innerHTML = '<div class="detail__loading">در حال دریافت جزئیات…</div>';

    try {
      const anime = await withSources((provider, key) => {
        if (source && key !== source) throw new Error('skip');
        return provider.detail(id);
      }, source);

      if (token !== detailToken) return;
      renderDetail(anime);
    } catch (err) {
      if (token !== detailToken) return;

      const fallback = findAnime(Number(id), source);
      if (fallback) {
        renderDetail(fallback);
        return;
      }
      el.modalBody.innerHTML = '<div class="detail__loading">دریافت جزئیات ممکن نشد. کمی بعد دوباره تلاش کن.</div>';
    }
  }

  function renderDetail(anime) {
    if (!anime) {
      el.modalBody.innerHTML = '<div class="detail__loading">اطلاعاتی برای این اثر پیدا نشد.</div>';
      return;
    }

    currentDetail = anime;
    const art = anime.id % ARTS.length;

    const stats = [];
    if (anime.score) stats.push('<div class="stat stat--score"><b>' + esc(faNum(round1(anime.score))) + '</b><span>امتیاز</span></div>');
    if (anime.rank) stats.push('<div class="stat"><b>' + esc(faNum(anime.rank)) + '</b><span>رتبه</span></div>');
    if (anime.members) stats.push('<div class="stat"><b>' + esc(faNum(anime.members)) + '</b><span>مخاطب</span></div>');
    if (anime.episodes) stats.push('<div class="stat"><b>' + esc(faNum(anime.episodes)) + '</b><span>قسمت</span></div>');

    const facts = [
      ['نوع', typeLabel(anime.type)],
      ['وضعیت', statusLabel(anime.status)],
      ['بازه‌ی پخش', airedLabel(anime)],
    ];
    if (anime.studios && anime.studios.length) facts.push(['استودیو', anime.studios.join('، ')]);
    if (anime.durationMinutes) facts.push(['مدت هر قسمت', durationLabel(anime.durationMinutes)]);
    const rating = ratingLabel(anime);
    if (rating) facts.push(['رده سنی', rating]);
    const season = seasonLabel(anime);
    if (season) facts.push(['فصل پخش', season]);

    const posterInner = anime.image
      ? '<img src="' + esc(anime.image) + '" alt="' + esc(anime.title) + '" />'
      : '<div class="card__art art-' + art + '"><span>' + ARTS[art] + '</span></div>';

    const bannerImage = anime.banner || anime.image;
    const banner = bannerImage
      ? '<div class="detail__banner"><img src="' + esc(bannerImage) + '" alt="" /></div>'
      : '<div class="detail__banner"><div class="card__art art-' + art + '"><span>' + ARTS[art] + '</span></div></div>';

    const site = anime.siteUrl
      ? '<a class="btn btn--line" href="' + esc(anime.siteUrl) + '" target="_blank" rel="noopener">صفحه‌ی ' +
        (anime.source === 'kitsu' ? 'Kitsu' : 'AniList') + '</a>'
      : '';

    el.modalBody.innerHTML = '' +
      banner +
      '<div class="detail__inner">' +
        '<div class="detail__poster">' + posterInner + '</div>' +
        '<div class="detail__main">' +
          '<h2 class="detail__title" id="sheetTitle" dir="auto">' + esc(anime.title) + '</h2>' +
          '<p class="detail__jp" dir="auto">' + esc(anime.titleJp) + '</p>' +
          '<div class="detail__stats">' + stats.join('') + '</div>' +
          '<div class="detail__genres">' +
            (anime.genres || []).slice(0, 6).map((g) => '<span class="tag">' + esc(g) + '</span>').join('') +
          '</div>' +
          '<div class="detail__synopsis-wrap">' +
            '<p class="detail__synopsis" id="detailSynopsis" dir="auto">' +
              esc(anime.synopsis || 'خلاصه‌ای برای این اثر ثبت نشده است.') +
            '</p>' +
            '<div class="detail__trans" id="detailTrans" hidden></div>' +
          '</div>' +
          '<dl class="detail__facts">' +
            facts.map((pair) => '<div><dt>' + esc(pair[0]) + '</dt><dd>' + esc(pair[1]) + '</dd></div>').join('') +
          '</dl>' +
          watchSiteHTML(anime) +
          '<div class="detail__watch" id="watchOrder" hidden></div>' +
          '<div class="detail__boards" id="boardPicker">' + boardPickerHTML(anime) + '</div>' +
          '<div class="detail__actions">' +
            (anime.trailer ? '<a class="btn btn--ink" href="' + esc(anime.trailer) + '" target="_blank" rel="noopener">تماشای تریلر</a>' : '') +
            site +
          '</div>' +
        '</div>' +
      '</div>';

    loadWatchOrder(anime);
    loadPersianSynopsis(anime);
    bindWatchSite();
  }

  /* ---------- سرویس تماشای دلخواه ---------- */

  const WATCH_SITE_KEY = 'anifall:watch-site';
  const WATCH_LINKS_KEY = 'anifall:watch-links';
  const WATCH_LINKS_MAX = 400;

  function watchSiteGet() {
    try {
      return String(localStorage.getItem(WATCH_SITE_KEY) || '').trim();
    } catch (err) {
      return '';
    }
  }

  function watchSiteSet(url) {
    try {
      if (url) localStorage.setItem(WATCH_SITE_KEY, url);
      else localStorage.removeItem(WATCH_SITE_KEY);
    } catch (err) {
      /* بی‌صدا */
    }
  }

  function watchLinksLoad() {
    try {
      const raw = localStorage.getItem(WATCH_LINKS_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (err) {
      return {};
    }
  }

  function watchLinksSave(map) {
    const keys = Object.keys(map);
    const extra = keys.length - WATCH_LINKS_MAX;
    if (extra > 0) keys.slice(0, extra).forEach((key) => { delete map[key]; });
    try {
      localStorage.setItem(WATCH_LINKS_KEY, JSON.stringify(map));
    } catch (err) {
      /* بی‌صدا */
    }
  }

  function watchAnimeKey(anime) {
    if (!anime || !anime.id) return '';
    return String(anime.source || '') + ':' + String(anime.id);
  }

  function watchLinkFor(anime) {
    const key = watchAnimeKey(anime);
    if (!key) return '';
    const map = watchLinksLoad();
    return String(map[key] || '').trim();
  }

  function watchLinkSet(anime, url) {
    const key = watchAnimeKey(anime);
    if (!key) return;
    const map = watchLinksLoad();
    if (url) map[key] = url;
    else delete map[key];
    watchLinksSave(map);
  }

  function watchSlug(title) {
    return String(title || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  function watchSiteHost(template) {
    const match = String(template || '').match(/^https?:\/\/([^/?#]+)/i);
    return match ? match[1].replace(/^www\./i, '') : '';
  }

  /* لینک یک انیمه را به الگویی تبدیل می‌کند که برای بقیه هم کار کند */
  function watchToPattern(url, anime) {
    const title = String((anime && anime.title) || '').trim();
    if (!url || !title) return '';

    const origin = (url.match(/^https?:\/\/[^/]+/i) || [''])[0];
    const slug = watchSlug(title);
    let out = url;

    if (slug.length > 2) {
      const safe = slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      out = out.replace(new RegExp(safe, 'gi'), '{slug}');
    }

    /* شماره‌ی داخلی چسبیده به اسلاگ مال همین انیمه است، حذفش می‌کنیم */
    out = out.replace(/\{slug\}[-_]?\d+/gi, '{slug}');

    if (/\{slug\}/.test(out)) return out;
    return origin ? origin + '/?q={title}' : '';
  }

  function watchSiteLink(template, anime) {
    const title = String((anime && anime.title) || '').trim();
    if (!template || !title) return '';

    if (/\{title\}|\{titleRaw\}|\{slug\}|\{id\}/.test(template)) {
      return template
        .replace(/\{title\}/g, encodeURIComponent(title))
        .replace(/\{titleRaw\}/g, title)
        .replace(/\{slug\}/g, watchSlug(title))
        .replace(/\{id\}/g, String((anime && anime.id) || ''));
    }

    /* جای‌نگهدار نگذاشته: عنوان را به‌عنوان پارامتر جست‌وجو می‌چسبانیم */
    const base = template.replace(/[?&]+$/, '');
    const separator = base.indexOf('?') > -1 ? '&' : '?';
    return base + separator + 'q=' + encodeURIComponent(title);
  }

  function watchSiteHTML(anime) {
    const key = watchAnimeKey(anime);
    const specific = watchLinkFor(anime);
    const template = watchSiteGet();
    const href = specific || watchSiteLink(template, anime);
    const host = watchSiteHost(href);
    const hasPattern = !!template;

    const open = href
      ? '<a class="watch-site" href="' + esc(href) + '" target="_blank" rel="noopener">' +
          '<span class="watch-site__icon" aria-hidden="true">▶</span>' +
          '<span class="watch-site__text">' +
            '<span class="watch-site__name" dir="auto">تماشا در ' + esc(host || 'سرویس من') + '</span>' +
            '<span class="watch-site__hint">' +
              (specific ? 'لینک همین انیمه' : 'با عنوان همین اثر باز می‌شود') +
            '</span>' +
          '</span>' +
        '</a>'
      : '';

    return '' +
      '<div class="detail__watchsite">' +
        open +
        '<div class="watch-site__form" id="watchSiteForm" hidden>' +
          '<label class="watch-site__label" for="watchLinkInput">لینک صفحه‌ی همین انیمه</label>' +
          '<input id="watchLinkInput" type="text" inputmode="url" spellcheck="false" dir="ltr" ' +
            'placeholder="https://example.com/watch/one-piece-81553" value="' + esc(specific) + '" />' +
          '<p class="watch-site__note">چیزی که اینجا می‌گذاری فقط برای همین انیمه ذخیره می‌شود.</p>' +
          '<button class="watch-site__convert" type="button" id="watchLinkToPattern">تبدیل این لینک به الگو</button>' +
          '<label class="watch-site__label watch-site__label--gap" for="watchSiteInput">الگوی عمومی برای بقیه</label>' +
          '<input id="watchSiteInput" type="text" inputmode="url" spellcheck="false" dir="ltr" ' +
            'placeholder="https://example.com/search?q={title}" value="' + esc(template) + '" />' +
          '<p class="watch-site__note">جای‌نگهدارها: <code>{title}</code>، <code>{slug}</code>، <code>{id}</code>. اگر هیچ‌کدام نباشد، عنوان به شکل <code>q=…</code> اضافه می‌شود.</p>' +
          '<div class="watch-site__actions">' +
            '<button class="btn btn--ink" type="button" id="watchSiteSave">ذخیره</button>' +
            (key && (specific || hasPattern)
              ? '<button class="btn btn--line" type="button" id="watchSiteClear">حذف</button>'
              : '') +
          '</div>' +
        '</div>' +
        '<button class="watch-site__edit" type="button" id="watchSiteEdit">' +
          (href ? 'تغییر لینک تماشا' : 'سرویس تماشایت را وصل کن') +
        '</button>' +
      '</div>';
  }

  function bindWatchSite() {
    const form = document.getElementById('watchSiteForm');
    const linkInput = document.getElementById('watchLinkInput');
    const siteInput = document.getElementById('watchSiteInput');
    const save = document.getElementById('watchSiteSave');
    const clear = document.getElementById('watchSiteClear');
    const edit = document.getElementById('watchSiteEdit');
    const convert = document.getElementById('watchLinkToPattern');
    if (!form || !linkInput || !siteInput) return;

    const tidy = (value) => {
      let url = String(value || '').trim();
      if (url && !/^https?:\/\//i.test(url) && url.indexOf('{') !== 0) url = 'https://' + url;
      return url;
    };

    if (edit) {
      edit.addEventListener('click', () => {
        form.hidden = !form.hidden;
        if (!form.hidden) (watchLinkFor(currentDetail) ? siteInput : linkInput).focus();
      });
    }

    if (convert) {
      convert.addEventListener('click', () => {
        const pattern = watchToPattern(tidy(linkInput.value), currentDetail);
        if (!pattern) {
          toast('از این لینک الگو ساخته نشد');
          return;
        }
        siteInput.value = pattern;
        siteInput.focus();
        toast('الگو ساخته شد؛ حالا «ذخیره» را بزن');
      });
    }

    if (save) {
      save.addEventListener('click', () => {
        const specific = tidy(linkInput.value);
        const template = tidy(siteInput.value);

        watchLinkSet(currentDetail, specific);
        watchSiteSet(template);

        if (specific) toast('لینک این انیمه ذخیره شد');
        else if (template) toast('الگوی عمومی ذخیره شد');
        else toast('لینک تماشا حذف شد');

        if (currentDetail) renderDetail(currentDetail);
      });
    }

    if (clear) {
      clear.addEventListener('click', () => {
        watchLinkSet(currentDetail, '');
        watchSiteSet('');
        toast('لینک تماشا حذف شد');
        if (currentDetail) renderDetail(currentDetail);
      });
    }
  }

  /* ============================================================
     نقشه‌ی تماشا · از کجا شروع کنم؟
     ترتیب تماشا از روی روابط AniList (پیش‌درآمد، ادامه، فرعی)
     ============================================================ */

  const WATCH_FIELDS = 'id format title { romaji english native } coverImage { large } startDate { year } episodes';
  const WATCH_TYPES = ['PREQUEL', 'SEQUEL', 'SIDE_STORY', 'PARENT', 'SPIN_OFF', 'ALTERNATIVE'];
  const WATCH_LIMIT = 16;   // بیشتر از این، نقشه شلوغ و درخواست‌ها سنگین می‌شود

  const FORMAT_LABELS = {
    TV: 'سریال', TV_SHORT: 'سریال کوتاه', MOVIE: 'فیلم', OVA: 'اووی‌ای',
    ONA: 'اونا', SPECIAL: 'ویژه', MUSIC: 'موزیک', UNKNOWN: 'انیمه',
  };

  let watchToken = 0;

  function watchBatch(ids) {
    const query = 'query ($ids: [Int]) { Page(page: 1, perPage: 50) { media(id_in: $ids, type: ANIME) { ' +
      WATCH_FIELDS + ' relations { edges { relationType node { id type } } } } } }';
    return aniListQuery(query, { ids: ids }).then((data) => (data.Page && data.Page.media) || []);
  }

  function toWatchNode(media) {
    const title = media.title || {};
    const cover = media.coverImage || {};
    return {
      id: Number(media.id),
      title: title.english || title.romaji || title.native || 'بدون عنوان',
      format: String(media.format || 'unknown').toUpperCase(),
      episodes: media.episodes || null,
      year: (media.startDate && media.startDate.year) || null,
      image: cover.large || '',
    };
  }

  async function fetchWatchGraph(rootId) {
    const nodes = {};
    const rels = {};
    const queued = {};
    const first = Number(rootId);
    if (!first) return { nodes: nodes, rels: rels };

    queued[first] = true;
    let frontier = [first];

    for (let hop = 0; hop < 3 && frontier.length; hop++) {
      let media;
      try {
        media = await watchBatch(frontier);
      } catch (err) {
        if (!hop) throw err;   // اگر همان پرسش اول شکست خورد، نقشه‌ای نمی‌سازیم
        break;
      }

      const next = [];
      media.forEach((item) => {
        const id = Number(item && item.id);
        if (!id || nodes[id]) return;
        nodes[id] = toWatchNode(item);

        const edges = (item.relations && item.relations.edges) || [];
        rels[id] = edges
          .filter((edge) => edge && edge.node && String(edge.node.type).toUpperCase() === 'ANIME')
          .map((edge) => ({ type: String(edge.relationType || '').toUpperCase(), id: Number(edge.node.id) }))
          .filter((edge) => edge.id > 0 && WATCH_TYPES.indexOf(edge.type) > -1);

        for (let i = 0; i < rels[id].length; i++) {
          const linkId = rels[id][i].id;
          if (queued[linkId] || nodes[linkId]) continue;
          if (Object.keys(nodes).length + next.length >= WATCH_LIMIT) break;
          queued[linkId] = true;
          next.push(linkId);
        }
      });

      frontier = next;
    }

    return { nodes: nodes, rels: rels };
  }

  /* زنجیره‌ی اصلی از روی sequel ها، بقیه به نزدیک‌ترین گره می‌چسبند */
  function watchSteps(graph) {
    const nodes = graph.nodes;
    const rels = graph.rels || {};
    const ids = Object.keys(nodes).map(Number).filter((id) => nodes[id]);
    if (ids.length < 2) return [];

    const links = (id, type) => (rels[id] || [])
      .filter((edge) => nodes[edge.id] && (!type || edge.type === type))
      .map((edge) => edge.id);

    const rank = (id) => {
      const format = nodes[id].format;
      if (format === 'TV') return 0;
      if (format === 'TV_SHORT') return 1;
      if (format === 'MOVIE') return 2;
      if (format === 'ONA') return 3;
      return 4;
    };
    const year = (id) => nodes[id].year || 9999;
    const byDate = (a, b) => year(a) - year(b) || rank(a) - rank(b) || a - b;

    const roots = ids.filter((id) => !links(id, 'PREQUEL').length).sort(byDate);
    const starts = roots.length ? roots : ids.slice().sort(byDate);

    const chains = [];
    const used = {};

    starts.forEach((start) => {
      if (used[start]) return;
      const chain = [];
      let cursor = start;
      while (cursor && !used[cursor] && chain.length < 20) {
        used[cursor] = true;
        chain.push(cursor);
        const nexts = links(cursor, 'SEQUEL').filter((id) => !used[id])
          .sort((a, b) => rank(a) - rank(b) || byDate(a, b));
        cursor = nexts.length ? nexts[0] : null;
      }
      chains.push(chain);
    });

    ids.forEach((id) => {
      if (used[id]) return;
      used[id] = true;
      chains.push([id]);
    });

    chains.sort((a, b) => b.length - a.length || byDate(a[0], b[0]));

    const timeline = chains.shift() || [];
    while (chains.length) {
      const chain = chains.shift();
      let at = -1;
      for (let i = 0; i < chain.length && at < 0; i++) {
        const near = links(chain[i], null);
        for (let k = 0; k < near.length; k++) {
          const found = timeline.indexOf(near[k]);
          if (found > -1) { at = found; break; }
        }
      }
      Array.prototype.splice.apply(timeline, [at > -1 ? at + 1 : timeline.length, 0].concat(chain));
    }

    const steps = timeline.map((id) => ({
      id: id,
      node: nodes[id],
      side: !links(id, 'PREQUEL').length && !links(id, 'SEQUEL').length,
    }));

    if (steps.length) steps[0].side = false;   // نقطه‌ی شروع همیشه اصلی است
    return steps;
  }

  function watchStepHTML(step, num, isStart) {
    const node = step.node || {};

    const bits = [];
    const format = FORMAT_LABELS[node.format] || '';
    if (format) bits.push(format);
    if (node.episodes) bits.push(faNum(node.episodes) + ' قسمت');
    if (node.year) bits.push(faNum(node.year));

    const flag = isStart
      ? '<span class="watch__flag">از اینجا شروع کن</span>'
      : (step.side ? '<span class="watch__flag watch__flag--side">فرعی</span>' : '');

    return '' +
      '<li class="watch__step' + (isStart ? ' is-start' : '') + (step.side ? ' is-side' : '') + '">' +
        '<span class="watch__dot" aria-hidden="true">' + (num ? esc(faNum(num)) : '·') + '</span>' +
        '<button class="watch__card" type="button" data-watch="' + esc(node.id) + '">' +
          '<span class="watch__thumb">' +
            (node.image
              ? '<img src="' + esc(node.image) + '" alt="" loading="lazy" decoding="async" />'
              : '<span class="watch__thumb-fill"></span>') +
          '</span>' +
          '<span class="watch__text">' +
            '<span class="watch__name" dir="auto">' + esc(node.title) + '</span>' +
            '<span class="watch__meta">' + esc(bits.join(' · ')) + '</span>' +
            flag +
          '</span>' +
        '</button>' +
      '</li>';
  }

  function renderWatch(steps) {
    let count = 0;
    let started = false;

    const items = steps.map((step) => {
      if (!step.side) count += 1;
      const isStart = !step.side && !started;
      if (isStart) started = true;
      return watchStepHTML(step, step.side ? 0 : count, isStart);
    }).join('');

    return '' +
      '<h3 class="watch__title">از کجا شروع کنم؟</h3>' +
      '<p class="watch__hint">ترتیب پیشنهادی تماشا، از فصل‌ها و فیلم‌های همین مجموعه. روی هر کارت بزن تا جزئیاتش باز شود.</p>' +
      '<ol class="watch__line">' + items + '</ol>';
  }

  async function loadWatchOrder(anime) {
    const token = ++watchToken;
    const box = document.getElementById('watchOrder');
    if (!box) return;

    if (!anime || anime.source !== 'anilist' || typeof anime.id !== 'number') {
      box.hidden = true;
      box.innerHTML = '';
      return;
    }

    box.hidden = false;
    box.innerHTML = '<h3 class="watch__title">از کجا شروع کنم؟</h3>' +
      '<p class="watch__hint">در حال خواندن فصل‌ها و فیلم‌های این مجموعه…</p>';

    let steps;
    try {
      steps = watchSteps(await fetchWatchGraph(anime.id));
    } catch (err) {
      steps = [];
    }
    if (token !== watchToken) return;

    const live = document.getElementById('watchOrder');
    if (!live) return;

    if (!steps || steps.length < 2) {
      live.hidden = true;
      live.innerHTML = '';
      return;
    }
    live.innerHTML = renderWatch(steps);
  }

  /* ---------- تعامل سه‌بعدی ---------- */
  const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)').matches;

  function bindTilt() {
    if (!finePointer) return;
    let frame = 0;
    let target = null;
    let px = 0;
    let py = 0;

    function reset(card) {
      card.classList.remove('is-tilting');
      card.style.transform = '';
    }

    function apply() {
      frame = 0;
      if (!target) return;
      const rect = target.getBoundingClientRect();
      const dx = (px - (rect.left + rect.width / 2)) / rect.width;
      const dy = (py - (rect.top + rect.height / 2)) / rect.height;
      target.style.transform =
        'perspective(900px) rotateX(' + (-dy * 7).toFixed(2) + 'deg) rotateY(' + (dx * 9).toFixed(2) +
        'deg) translateY(-8px) scale(1.015)';
      target.style.setProperty('--gx', ((dx + 0.5) * 100).toFixed(1) + '%');
      target.style.setProperty('--gy', ((dy + 0.5) * 100).toFixed(1) + '%');
    }

    el.grid.addEventListener('pointerover', (event) => {
      const card = event.target.closest('.card');
      if (!card) return;
      if (target && target !== card) reset(target);
      target = card;
      card.classList.add('is-tilting');
    });

    el.grid.addEventListener('pointermove', (event) => {
      const card = event.target.closest('.card');
      if (!card) return;
      if (card !== target) {
        if (target) reset(target);
        target = card;
        card.classList.add('is-tilting');
      }
      px = event.clientX;
      py = event.clientY;
      if (!frame) frame = requestAnimationFrame(apply);
    });

    el.grid.addEventListener('pointerout', (event) => {
      const card = event.target.closest('.card');
      if (!card || card !== target) return;
      if (card.contains(event.relatedTarget)) return;
      reset(card);
      target = null;
    });
  }

  /* ---------- رویدادها ---------- */
  function applySearch(value) {
    const next = String(value || '').trim();
    if (next === state.query) return;
    state.query = next;
    updateHeading();
    markActiveChip();
    el.searchClear.hidden = !next;
    loadList({ reset: true });
  }

  function selectView(key) {
    if (!VIEWS[key]) return;
    state.view = key;
    state.query = '';
    el.searchInput.value = '';
    el.searchClear.hidden = true;
    markActiveChip();
    updateHeading();
    loadList({ reset: true });
  }

  function bindEvents() {
    el.chips.addEventListener('click', (event) => {
      const chip = event.target.closest('.tab');
      if (!chip) return;
      if (chip.getAttribute('data-action') === 'discover') {
        if (window.ANIFALL && typeof window.ANIFALL.openDiscover === 'function') window.ANIFALL.openDiscover();
        else toast('بخش کشف در حال آماده‌سازی است');
        return;
      }
      selectView(chip.getAttribute('data-view'));
    });

    el.grid.addEventListener('click', (event) => {
      if (event.target.closest('#newBoardBtn')) {
        submitNewBoard();
        return;
      }

      const boardTile = event.target.closest('.board-tile[data-board]');
      if (boardTile) {
        const id = boardTile.getAttribute('data-board');
        state.view = 'board';
        state.boardId = id;
        markActiveChip();
        loadList({ reset: true });
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      const favBtn = event.target.closest('[data-fav]');
      if (favBtn) {
        event.stopPropagation();
        toggleFavorite(findAnime(Number(favBtn.getAttribute('data-fav')), favBtn.getAttribute('data-src')));
        return;
      }
      const card = event.target.closest('.card');
      if (card) openDetails(Number(card.getAttribute('data-id')), card.getAttribute('data-src'));
    });

    el.grid.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && event.target.id === 'newBoardName') {
        event.preventDefault();
        submitNewBoard();
        return;
      }
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const boardTile = event.target.closest('.board-tile[data-board]');
      if (boardTile) {
        event.preventDefault();
        state.view = 'board';
        state.boardId = boardTile.getAttribute('data-board');
        markActiveChip();
        loadList({ reset: true });
        return;
      }
      const card = event.target.closest('.card');
      if (!card || event.target.closest('[data-fav]')) return;
      event.preventDefault();
      openDetails(Number(card.getAttribute('data-id')), card.getAttribute('data-src'));
    });

    el.boardBar.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-bar]');
      if (!btn) return;
      const action = btn.getAttribute('data-bar');
      const board = boardById(state.boardId);

      if (action === 'share') {
        shareBoard(board);
        return;
      }
      if (action === 'back') {
        selectView('boards');
        return;
      }
      if (action === 'delete') {
        if (btn.classList.contains('is-armed')) {
          deleteBoard(board.id);
          selectView('boards');
          return;
        }
        btn.classList.add('is-armed');
        btn.textContent = 'مطمئنی؟ دوباره بزن';
        setTimeout(() => {
          if (!btn.isConnected) return;
          btn.classList.remove('is-armed');
          btn.textContent = 'حذف بورد';
        }, 3200);
      }
    });

    /* تصویر خراب → پوستر تایپوگرافی */
    el.grid.addEventListener('error', (event) => {
      const img = event.target;
      if (img && img.tagName === 'IMG') img.remove();
    }, true);

    el.loadMore.addEventListener('click', () => loadList({ reset: false }));
    el.noticeRetry.addEventListener('click', () => loadList({ reset: true }));

    let searchTimer = null;
    el.searchInput.addEventListener('input', () => {
      const value = el.searchInput.value.trim();
      el.searchClear.hidden = !value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => applySearch(value), 480);
    });

    el.searchInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        clearTimeout(searchTimer);
        applySearch(el.searchInput.value);
      }
      if (event.key === 'Escape') {
        el.searchInput.value = '';
        clearTimeout(searchTimer);
        applySearch('');
      }
    });

    el.searchClear.addEventListener('click', () => {
      el.searchInput.value = '';
      el.searchInput.focus();
      clearTimeout(searchTimer);
      applySearch('');
    });

    el.favShortcut.addEventListener('click', () => {
      selectView('boards');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    el.brand.addEventListener('click', (event) => {
      event.preventDefault();
      selectView('airing');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    el.heroDetails.addEventListener('click', () => {
      if (state.hero) openDetails(state.hero.id, state.hero.source);
    });

    el.heroFav.addEventListener('click', () => {
      if (state.hero) toggleFavorite(state.hero);
    });

    el.modal.addEventListener('click', (event) => {
      if (event.target.closest('[data-close]')) {
        closeSheet();
        return;
      }
      const watchBtn = event.target.closest('[data-watch]');
      if (watchBtn) {
        openDetails(Number(watchBtn.getAttribute('data-watch')), 'anilist');
        return;
      }
      const pick = event.target.closest('[data-board-pick]');
      if (pick) {
        if (currentDetail) toggleIn(pick.getAttribute('data-board-pick'), currentDetail);
        return;
      }
      const favBtn = event.target.closest('[data-fav]');
      if (favBtn) {
        toggleFavorite(findAnime(Number(favBtn.getAttribute('data-fav')), favBtn.getAttribute('data-src')));
      }
    });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !el.modal.hidden) closeSheet();
    });

    let resizeTimer = null;
    let lastCols = columnCount();
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        const cols = columnCount();
        if (cols === lastCols) return;
        lastCols = cols;
        if (state.items.length && el.grid.querySelector('.card')) paintGrid(true);
      }, 180);
    });

    bindTilt();
  }

  /* ---------- ساخت بورد ---------- */
  function submitNewBoard() {
    const input = document.getElementById('newBoardName');
    if (!input) return;
    const board = createBoard(input.value);
    if (!board) {
      toast('یک اسم برای بورد بنویس');
      input.focus();
      return;
    }
    paintBoards();
    toast('بورد «' + board.name + '» ساخته شد');
  }

  /* ---------- راه‌اندازی ---------- */
  function init() {
    state.boards = loadBoards();
    state.boardId = DEFAULT_BOARD;
    renderChips();
    bindEvents();
    updateHeading();
    syncFavUI();

    const shared = readSharedHash();
    if (shared) loadShared(shared);
    else loadList({ reset: true });

    window.addEventListener('hashchange', () => {
      const next = readSharedHash();
      if (next) {
        loadShared(next);
      } else if (state.view === 'shared') {
        selectView('airing');
      }
    });

    window.ANIFALL = {
      deckQuery: openDiscoverDeck,
      deckFallback: function (viewName, page) {
        return withSources((provider) => provider.list({ view: viewName, page: page || 1, query: '' }))
          .then((res) => (res && res.items) || []);
      },
      details: function (id, source) { openDetails(id, source); },
      isSaved: isFav,
      activeBoardName: function () { return activeBoard().name; },
      save: function (anime, boardIdValue) {
        if (!anime) return false;
        const board = boardIdValue ? boardById(boardIdValue) : activeBoard();
        if (!board) return false;
        const exists = board.items.some((item) => item.id === anime.id && item.source === anime.source);
        if (!exists) {
          board.items.unshift(anime);
          saveBoards();
          afterBoardChange(anime);
        }
        toast('به «' + board.name + '» اضافه شد');
        return true;
      },
      refresh: function () { refreshBoardView(); },
      toast: toast,
    };
  }

  init();
})();
