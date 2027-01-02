// Canonical BoardGameMatcher shop profile engine (zero-dependency UMD).
// Consumed directly by:
// - bgm-companion-extension MV3 content_scripts & background importScripts() (globalThis.ProfileEngine)
// - Jest + jsdom CommonJS tests (require('./profile-engine.js'))
// - site-profiles Node ESM scripts & Playwright canary via page.addScriptTag()
(function (global) {
  if (global.ProfileEngine) {
    if (typeof module !== 'undefined' && module.exports) {
      module.exports = global.ProfileEngine;
    }
    return;
  }

  // ---------------------------------------------------------------------------
  // 1. Retail Title Normalization & Accessory Filtering
  // ---------------------------------------------------------------------------

  function normalizeName(name) {
    if (typeof name !== 'string') return '';
    return name
      .toLowerCase()
      .replace(/['’`]/g, '')
      .replace(/[^\w\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function foldForFilter(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  }

  function normalizeExactTitle(name) {
    return String(name || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/['’`]/g, '')
      .replace(/[^a-z0-9+]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  const RETAIL_ACCESSORY_RE =
    /\b(?:sleeves?|protege[ -]cartes?|boosters?|deck box|play[ -]?mat|acrylic standees pack|premium first player token|tapis de jeu|boite de rangement|(?:insert|rangement) (?:[\w-]+ )?compatible|rangement pour boite|supply set|trial deck|starter deck|deck de demarrage|figurine pop)\b/;
  const RETAIL_CASES_AND_COMPONENTS_RE =
    /\b(?:accessory pack|deck case|deluxe upgrade|dice (?:trays?|cups?|towers?|sets?)|token (?:silos?|trays?|box(?:es)?)|board game (?:backpack|shoulder bag|organizer)|spielmatten?|kartenhullen|sortier(?:kasten|einsatz)|aufbewahrungsbox|ersatz(?:block|teile)|stickerpack|wurfel(?:turm|tablett|becher))\b/;
  const RETAIL_PL_IT_TCG_ACCESSORY_RE =
    /\b(?:koszulki (?:na karty|ochronne)|wyprask[ai]|insert (?:do |dla |kompatybiln\w*)|organizer do gry|segregator(?:y)? na karty|pude[lł]k[oa] na karty|mata do gry|zestaw kosci|kosci do gry|(?:znaczniki|zetony) akrylowe|bustine (?:protettive|(?:per )?carte)|inserto (?:per |compatibile)|tappetino (?:da gioco|neoprene)|portamazzo|portadadi|raccoglitore (?:per )?carte|set di dadi|(?:torre|vassoio) lanciadadi|segnalini (?:in legno|acrilici)|elite trainer box|pokebox|tripack|coffret dresseur|deck de structure|structure deck|carte a l[' ]unite|single cards?)\b|\[(?:common|uncommon|rare|mythic(?: rare)?|foil|galaxy foil|showcase|borderless|extended art|full art)\]|\b(?:cardfight!!\s*vanguard|yu-gi-oh!?|pokemon\s+tcg)\b.*\b(?:booster|random\s+master\s+decks?|starter\s+deck|structure\s+deck|single\s+cards?)\b/;
  const RETAIL_NON_GAME_RE =
    /^(?:puzzles?|livres?)\b|\b\d+\s*(?:pieces|pcs)\b|\b(?:card\s*board\s+card\s+box(?:es)?|\d+ct\s+[^|\n]*\bcard\s+box(?:es)?|counter\s+sheets?|murdoku|escape\s+book|puzzle\s+book|activity\s+book|gamebook|livre[- ]jeu|cahier\s+d[' ]?activites?)\b|\b(?:pack|lot|bundle|coffret)\s+(?:de\s+)?\d+\s+(?:jeux?|games?|spiele)\b|\b\d+[- ]?(?:game|jeux?)\s+(?:pack|bundle|lot|set)\b|\bpack\s+multi[- ]?jeux\b|\blot\s+of\s+\d+\s+[^|\n]*\bdisplays?\b/;
  const TCG_CARD_CODE_RE = /^[a-z0-9]+\/[a-z0-9]+-[a-z]*\d+[a-z]*\b/;

  const EXPANSION_TITLE_RE =
    /\b(?:extensions?|expansions?|ext\.?|erweiterung(?:en)?|eweiterung|espansion[ei]|dodat(?:ek|ki)|rozszerze[nń]\w*|expansi[oó]n(?:es)?|promos?|promo\s+pack|carte\s+promo|carte\s+promozionali|hero\s+pack|scenario\s+pack|character\s+pack|campaign\s+expansion|investigator\s+expansion|deluxe\s+expansion|update\s+pack|upgrade\s+pack|expansion\s+pack)\b/i;
  const ACCESSORY_CATEGORY_RE =
    /\b(?:accessoires?|accessories|accesorios?|zubeh(?:o|ö|oe)r|spielematten?|spiele?zubeh(?:o|ö|oe)r|akcesoria|koszulki|wypraski|inserty?|accessori|bustine|portamazzi|organizers?|sleeves?|deck\s*boxes?|play\s*mats?|dice\s+(?:sets?|trays?|towers?|bags?|cups?)|rpg\s+dice|puzzles?|livres?|books?|painting|paint\s+sets?|miniature\s+paints?|tcg\s+singles?|single\s+cards?)\b/i;

  const AMAZON_FR_ACCESSORY_RE =
    /\b(?:tapis (?:multijeux|(?:de )?jeux?|de cartes)|bloc de score|porte[ -]cartes a jouer|accessoires? (?:de jeux?|et protection|et fournitures)|sac (?:a dos )?jeux? de societe|kit de jeu de societe|rehausseur de cartes|plateau de cartes a jouer|etui a des|des? vierges?|jetons numerotes|pochettes zippees|distributeur de cartes|support a cartes|pions dada)\b/;
  const AMAZON_ACCESSORY_RE =
    /\b(?:pochettes? de protection|play[ -]?mats?|cartes? de remplacement|accessoires? pour|housses? de rangement|metal coins upgrade pack|puzzle (?:board|table)|(?:mahjong|battle|chipping) mat|token (?:keep|holder)|card (?:shuffler|tray|storage box)|board game (?:carrying bag|bag|storage bowls)|t-shirt|spielkartenstander|(?:spiel)?kartenhalter|brettspiel (?:rucksack|zubehor)|brettspielbander|brettspielmarken|puzzle sortier\w*|wurfel(?:matte|bretter|teller)|spielfiguren fur brettspiele|metallmunzen fur brettspiele|ratselbuch|spielbuch)\b/;
  const AMAZON_HOST_RE =
    /^(?:www\.)?amazon\.(?:com|fr|de|co\.uk|es|it|nl|se|pl|ca|com\.au|co\.jp|be|com\.be|at|com\.mx|com\.br|in|sg)$/i;
  const RETAIL_BUNDLE_RE =
    /\b(?:pack|lot|bundle|coffret|zestaw|combo)\s+(?:de\s+)?\d+\s+(?:jeux?|games?|spiele|giochi|juegos|gry)\b|\b\d+[- ]?(?:game|jeux?|spiele)\s+(?:pack|bundle|lot|set)\b|\bpack\s+multi[- ]?jeux\b|^(?:bundle|pack|lot|coffret|zestaw)\s*[:\-–—]?\s+.+\s+\+\s+.+|\b(?:base\s+game|jeu\s+de\s+base|grundspiel|gioco\s+base|juego\s+base)\s*\+\s*|\+\s*(?:\d+\s+)?(?:extension|expansion|erweiterung|espansione|expansi[oó]n|seefahrer|oceania|oceanie|sleeves?|protege[- ]cartes?|h[uü]llen|bustine|koszulki|organizer|insert|wypraska|inserto|playmat|tapis)\b|\+\s*(?:5[-–]6\s+(?:player|spieler|joueurs?)|extension\s+\d+[-–]\d+)\b|\b(?:2[- ]game\s+bundle|lot\s+de\s+\d+|pack\s+de\s+\d+|multi[- ]?pack)\b/i;
  const AMAZON_NON_GAME_CATEGORY_RE =
    /\b(?:livres?|books?|b[uü]cher|libri|libros|kindle|ebooks?|audible|audiobooks?|prime\s+video|dvd|blu-?ray|movies?|films?|tv\s+shows?|series|music|musique|musik|musica|cd\s*&\s*vinyl|vinyles?|jeux\s+vid[eé]o|video\s*games?|videospiele|videogiochi|videojuegos|high[- ]?tech|electronics?|informatique|computers?|elektronik|informatica|electr[oó]nica|cuisine|maison|kitchen|home|k[uü]che|haushalt|casa|cucina|hogar|cocina|v[eê]tements|clothing|fashion|bekleidung|abbigliamento|ropa|apparel|shoes|chaussures|beaut[eé]|beauty|health|sant[eé]|sport|fitness|bricolage|diy|tools|jardin|garden|auto|automotive|pet\s+supplies|animalerie|grocery|[eé]picerie)\b/;
  const AMAZON_BOARDGAME_CATEGORY_RE =
    /\b(?:jeux et jouets|jeux de soci[eé]t[eé]|jeux de plateau|jeux de cartes|jeux de d[eé]s|jeux de strat[eé]gie|jeux familiaux|jeux d[' ]ambiance|toys\s*(?:&|and)\s*games|board\s*games?|card\s*games?|dice\s*games?|party\s*games?|strategy\s*games?|family\s*games?|tabletop|spielzeug|brettspiele|gesellschaftsspiele|kartenspiele|partyspiele|strategiespiele|familienspiele|w[uü]rfelspiele|spiele|giochi e giocattoli|giochi da tavolo|giochi di societ[aà]|giochi di carte|giochi di strategia|juguetes y juegos|juegos de mesa|juegos de tablero|juegos de cartas|juegos de estrategia|speelgoed|bordspellen|kaartspellen|gezelschapsspellen|zabawki|gry planszowe|gry towarzyskie|gry karciane)\b/;
  const AMAZON_SEARCH_NON_GAME_FORMAT_RE =
    /\b(?:kindle(?:\s+edition)?|ebook\s+kindle|formato\s+kindle|format\s+kindle|prime\s+video|audible|audiobook|broch[eé]|format\s+poche|paperback|hardcover|taschenbuch|gebundene\s+ausgabe|tapa\s+blanda|tapa\s+dura|copertina\s+flessibile|copertina\s+rigida|mass\s+market\s+paperback|blu-?ray)\b/;
  const AMAZON_SEARCH_BOARDGAME_CONTEXT_RE =
    /\b(?:board\s*game|jeu(?:x)?\s+de\s+(?:soci[eé]t[eé]|plateau)|brettspiel|gesellschaftsspiel|gioco\s+da\s+tavolo|juego\s+de\s+mesa|gra\s+planszowa|extension|expansion|erweiterung|espansione|expansi[oó]n)\b/;
  const AMAZON_NON_GAME_DEPT_PARAMS = new Set([
    'stripbooks',
    'digital-text',
    'dvd',
    'movies-tv',
    'popular',
    'electronics',
    'kitchen',
    'fashion',
    'videogames',
    'audible',
    'automotive',
    'sports',
    'garden',
    'beauty',
    'hpc',
    'grocery',
  ]);
  const AMAZON_GAME_DEPT_PARAMS = new Set(['toys', 'toys-and-games']);
  const AMAZON_IMPRINT_RE =
    /^(?:Catch Up Games|Lucky Egg|Unstable Games|Educational Insights|Stonemaier Games|USAopoly|Spin Master(?: Games)?|Dynamite Games|Big Potato|ATM Gaming|ThinkFun|Hasbro(?!\s+(?:Gaming|Games)\b)|Jumbo(?!\s+Spiele\b)|Gigamic|Iello|Matagot|Days of Wonder|Repos Production|Libellud|Space Cowboys|Super Meeple|Pixie Games|Bombyx|Lumberjacks(?:\s+Studio)?|Game Factory|Piatnik|Pegasus(?: Spiele)?|NSV|Asmodee(?:\s+Italia)?|Rebel|CMYK|CGE|Czech Games Edition|Z-Man Games|Devir|Portal Games|Lucky Duck Games|Cranio Creations|Ghenos Games|DV Giochi|Hans im Gl[üu]ck|Feuerland|Queen Games|Lookout(?: Spiele)?|Exploding Kittens)(?:\s*[-–—|:,]\s*|\s+)(?:\d{4,}[a-z]?(?:\s*[-–—|:]\s*|\s+))?/i;
  const AMAZON_BLURB_RE =
    /(?:\s*[,;|]\s*|\s+[-–—]\s+|\s+I\s+)(?:version fran[çc]aise\s*\||[ée]dition fran[çc]aise\s*\||versione italiana|edici[oó]n(?: en)? espa[nñ]ol[a]?|versi[oó]n(?: en)? espa[nñ]ol[a]?|collection\s+[^-–—|]+?\s+pour\s+\d+\s*[àa]\s*\d+\s+joueurs|pour\s+\d+\s*[àa]\s*\d+\s+joueurs|ages?\s+\d+\+|\d+\s*[-–]\s*\d+\s+players?|jeu(?:x)? (?:de soci[ée]t[ée]|de cartes|de plateau|de strat[ée]gie|de dessin|[àa] identit[ée] secr[èe]te|d['’]ambiance)|[àa] partir de \d+ ans|d[eè]s \d+ ans|(?:(?:r[eé]compens[eé]|nomm[ée](?:\s+(?:pour|à)\s+l['’])?)\s+)?as\s+d['’]or(?:\s+\d{4})?|(?:nominiert\s+zum\s+)?(?:kenner)?spiel\s+des\s+jahres(?:\s+\d{4})?|game of the year(?:\s+\d{4})?|family board game|familien quizspiel|aktionsspiel|der spieleklassiker|(?:das (?:\p{L}+ )?)?(?:partyspiel|familienspiel|kartenspiel|strategiespiel|brettspiel|gesellschaftsspiel|w[uü]rfelspiel)|a trivia game|gra planszowa|gra rodzinna|wiek \d+\+|\d+-\d+ graczy|czas rozgrywki|gioco da tavolo|gioco di societ[àa]|juego(?:s)? (?:de mesa|de cartas|de tablero|familiar)|the beautifully [^\n|]+board game)(?!\p{L})/iu;
  const AMAZON_GAME_TYPE_RE =
    /\s+(?:(?:party classic |classic |party |base |(?:mosaic tile-placement )?strategy )?board game|(?:fast family )?card game|base game|kinderspiel|ratespiel|rasantes kartenspiel|brettspiel|gesellschaftsspiel|strategiespiel|familienspiel|kartenspiel|partyspiel|w[uü]rfelspiel|jeu de cartes (?:science-fiction|tactique)|jeu de soci[ée]t[ée]|gra planszowa|gioco da tavolo|juego de mesa)(?=\s*(?:$|[,;|]|for\b|f[uü]r\b|pour\b|avec\b|para\b|with classic characters\b|family and kids\b|\d+\s*[-–]\s*\d+\s+joueurs\b))/i;
  const AMAZON_EDITION_PAREN_RE =
    /\s+\((?:edycja polska|polska edycja|nowa edycja|edizione italiana|nuova edizione|deutsche ausgabe|version fran[çc]aise|[ée]dition fran[çc]aise|edici[oó]n espa[nñ]ola|versi[oó]n espa[nñ]ola|english edition|french edition|german edition|italian edition|spanish edition|polish edition)\)\s*$/i;

  const CATALOG_PUBLISHER_RE =
    /^(?:Official\s+)?(?:Blackrock Games|Blue Orange|Mattel Games|Kosmos|Jumbo Spiele(?: Original)?|Schmidt Spiele(?:\s+\d{4,})?|CGE|Czech Games Edition|Stonemaier Games|Asmodee|CMYK|Hasbro (?:Gaming|Games)|Ravensburger(?:\s+(?:Gesellschaftsspiel|Brettspiel|Kartenspiel))?(?:\s+\d{4,})?|Matagot|Iello|Gigamic|Repos Production|Space Cowboys|Libellud|Days of Wonder|Super Meeple|Pixie Games|Lucky Duck Games|Catch Up Games|Bombyx|Lumberjacks(?:\s+Studio)?)(?:\s*[,|:]\s*|\s*[-–—]\s+|\s+)/i;
  const CATALOG_NOTE_RE =
    /\s+(?:[-–—|]\s*|[[(]\s*)?(?:en stock|rupture de stock|pr[ée]commande|hors stock|pre[- ]?order|see price in cart|deutsche version|version fran[çc]aise|version anglaise|english version|german edition|edycja polska|polska edycja|nowa edycja|edycja jubileuszowa|edizione italiana|nuova edizione|deutsche ausgabe|franz[öo]sische ausgabe)[)\]]?$|\s+[[(](?:fr|en|de|it|pl|es|vf|vo|uk|ita|eng|engl\.?|dt\.?|frz\.?|ital\.?|poln\.?|englisch|deutsch|fran[çc]ais|polski|polska|italiano|multilingual|(?:\d+\.|2nd|3rd|revised|deluxe|retail)\s+edition)[)\]]$|(?:\s*[-–—]\s*|\s+)(?:engl|de|dt|fr|it|pl)\.$|\s*(?::|[-–—])\s*gra planszowa$|\s+\+\s+[^+]+\bomaggio$|\s+\(UK\)\s+The Official Board Game$/i;
  const CATALOG_MARKETING_RE =
    /\s*(?:[,;]|\s[-–—|])\s*(?:(?:board games?|party games?|family games?|familienspiel|gesellschaftsspiel|brettspiel|kartenspiel|partyspiel|w[uü]rfelspiel|silvesterspiel|schnelles partyspiel|digital die)\b|(?:award[- ]winning|preisgekr[oö]nt\p{L}*|(?:nomm[ée]|recommand[ée]) (?:à l['’]|au\s+)\p{L}+|spiel des jahres|d[eè]s \d+ ans|a mind reading|vibrant color guessing)\b).*$/iu;
  const CATALOG_GAME_DESCRIPTOR_RE =
    /(?:\s+|\s*,\s*)(?:(?:classic )?board game|game(?=\s*\|)|(?:interaktives quizshow-)?brettspiel|karten-?spiel|w[uü]rfelspiel|strategiespiel|gesellschaftsspiel)(?=\s*(?:$|[,;|]|\([^)]*\)\s*(?:$|[-–—,;|])|[-–—]\s|for\b|f[uü]r\b|ages?\b|ab\b|aus der\b|in (?:der|einer|dose)\b|mit\b|\d+\b|:\s*(?:#\d+|award[- ]winning|gleich gedacht)\b)).*$/i;
  const CATALOG_PLAYERS_RE =
    /(?:\s*[,;|]\s*|\s+)(?:(?:for|f[uü]r|pour)\s+)?\d+(?:\s*(?:[-–—]|to|bis|[àa])\s*\d+)?\+?\s+(?:players?|spieler|joueurs?)\s*$/i;
  const EDITION_SUFFIX_RE =
    /(?:\s*[,;|]\s*|\s+[-–—:]\s*|\s+)(?:\[(?:(?:\d+(?:st|nd|rd|th|\.)|second|third|fourth|fifth|new|revised|anniversary)\s+edition|(?:\d+[eè]me|\d+e|nouvelle)\s+[eé]dition)\]|[(](?:(?:\d+(?:st|nd|rd|th|\.)|second|third|fourth|fifth|new|revised|anniversary)\s+edition|(?:\d+[eè]me|\d+e|nouvelle)\s+[eé]dition)[)]|(?:(?:\d+(?:st|nd|rd|th|\.)|second|third|fourth|fifth|new|revised)\s+edition|(?:\d+[eè]me|\d+e|nouvelle)\s+[eé]dition|(?:\d+\.|neue)\s+(?:auflage|edition)|(?:\d+\.|nowa)\s+edycja))$/iu;

  function escapeRegExp(str) {
    return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function stripDynamicBrandPrefix(title, brandHints) {
    let out = String(title || '').trim();
    if (!out || !Array.isArray(brandHints) || brandHints.length === 0) return out;
    const unique = [...new Set(brandHints.map((b) => cleanSpecText(b)).filter((b) => b.length >= 2))];
    unique.sort((a, b) => b.length - a.length);
    for (const brand of unique) {
      if (/^hasbro$/i.test(brand) && /^hasbro\s+(?:gaming|games)\b/i.test(out)) continue;
      if (/^jumbo$/i.test(brand) && /^jumbo\s+spiele\b/i.test(out)) continue;
      const re = new RegExp(
        `^${escapeRegExp(brand)}(?:\\s*[-–—|:,]\\s*|\\s+)(?:\\d{4,}[a-z]?(?:\\s*[-–—|:]\\s*|\\s+))?`,
        'i'
      );
      if (re.test(out)) {
        const candidate = out.replace(re, '').trim();
        if (
          candidate.length >= 2 &&
          /[\p{L}\p{N}]{2}/u.test(candidate) &&
          !/^(?:game|board game|jeu|spiel|edition|ausgabe)$/i.test(candidate)
        ) {
          out = candidate;
          break;
        }
      }
    }
    return out;
  }

  function resolveBrandHints(options = {}) {
    if (Array.isArray(options.brandHints)) return options.brandHints;
    return options.publisher ? [options.publisher] : [];
  }

  function stripBrandPrefix(title, staticRe, brandHints) {
    const afterStatic = title.replace(staticRe, '').trim();
    if (afterStatic !== title.trim()) return afterStatic;
    return stripDynamicBrandPrefix(afterStatic, brandHints);
  }

  function extractSpacedText(root, selector) {
    if (!root) return '';
    const parts = root.querySelectorAll
      ? [...root.querySelectorAll(selector)].map((el) => cleanSpecText(el.textContent)).filter(Boolean)
      : [];
    return parts.length > 0 ? parts.join(' ') : cleanSpecText(root.textContent || '');
  }

  function isAmazonContext(hostname, profile = null) {
    return AMAZON_HOST_RE.test(String(hostname || '')) || profile?.domain === 'amazon.com';
  }

  function cleanAmazonTitle(name, brandHints = []) {
    const title = stripBrandPrefix(name, AMAZON_IMPRINT_RE, brandHints)
      .replace(AMAZON_EDITION_PAREN_RE, '')
      .replace(/\s+by\s+\p{Lu}\p{L}+\s+\p{Lu}\p{L}+$/u, '')
      .replace(/\s+spiel(?=,\s*partyspiel\b)/i, '')
      .replace(/\s+I\s+kompetitives kommunikations-spiel$/i, '')
      .replace(/,\s*c-rahmenlos$/i, '')
      .replace(/\s+[-–—]\s+(?:Kosmos|Unexpected Games)(?=$|\s+[-–—]\s+jeu de )/i, '');
    const suffix = title.search(AMAZON_BLURB_RE);
    const type = title.search(AMAZON_GAME_TYPE_RE);
    const cut = Math.min(...[suffix, type].filter((i) => i > 0));
    const trimmed = Number.isFinite(cut)
      ? /(?<!\p{L})(?:expansion|extension|erweiterung|[ée]dition|ausgabe|deluxe|collector|bundle|pack)\b/iu.test(
          title.slice(cut)
        )
        ? title
        : title
            .slice(0, cut)
            .replace(/[\s,\-–—:|]+$/, '')
            .trim()
      : title;
    return trimmed.replace(AMAZON_EDITION_PAREN_RE, '').trim();
  }

  function detectIsBundle(rawTitle, hostname = '') {
    const raw = String(rawTitle || '').trim();
    if (!raw) return false;
    const host = String(hostname || '');
    if (/(?:^|\.)parkage\.com$/i.test(host) && /^PKGamePack\b/i.test(raw)) {
      return false;
    }
    const folded = foldForFilter(raw);
    if (RETAIL_BUNDLE_RE.test(folded)) return true;
    if (AMAZON_HOST_RE.test(host) && !/\bomaggio\b/.test(folded)) {
      const outsideParens = folded.replace(/\([^)]*\)/g, ' ').trim();
      if (/[a-z]{2,}[^|]*\s+\+\s+[^|]*[a-z]{2,}/.test(outsideParens)) {
        return true;
      }
    }
    return false;
  }

  function detectIsBoardgameCategory(rootDoc, pageUrl = '', hostname = '', profile = null) {
    const host = String(hostname || extractHostname(pageUrl));
    if (!isAmazonContext(host, profile)) return null;
    const bcEl =
      rootDoc?.getElementById?.('wayfinding-breadcrumbs_feature_div') ||
      rootDoc?.querySelector?.('#wayfinding-breadcrumbs_feature_div');
    const bcText = extractSpacedText(bcEl, 'a, li');
    if (bcText) {
      const foldedBc = foldForFilter(bcText);
      if (AMAZON_NON_GAME_CATEGORY_RE.test(foldedBc)) return false;
      if (AMAZON_BOARDGAME_CATEGORY_RE.test(foldedBc)) return true;
    }
    if (typeof pageUrl === 'string' && pageUrl) {
      try {
        const dept = (new URL(pageUrl).searchParams.get('i') || '').trim().toLowerCase();
        if (AMAZON_GAME_DEPT_PARAMS.has(dept)) return true;
        if (AMAZON_NON_GAME_DEPT_PARAMS.has(dept)) return false;
      } catch {
        // ignore invalid URL
      }
    }
    return null;
  }

  function cleanTitle(rawTitle, hostname = '', options = {}) {
    const product = String(rawTitle || '')
      .trim()
      .replace(/\s+\(eco[- ]sleeve\)$/i, '');
    if (!product) return null;

    const host = String(hostname || '');
    const name = /(?:^|\.)parkage\.com$/i.test(host)
      ? product
          .replace(
            /\s+(?:[-–—]\s*|[[(]\s*)?(?:en stock|rupture de stock|precommande|précommande|hors stock|retour pr[ée]vu en [\p{L}]+ \d{4})[)\]]?$/iu,
            ''
          )
          .replace(/\s+[-–—]\s+nomm[ée] pour l['’]as d['’]or(?: expert)? \d{4}$/i, '')
          .replace(/^PKGamePack\s+(.+?)(?:\s+\(jeux?\b[^()]*\))?$/i, '$1')
          .trim()
      : product;

    if (detectIsBundle(name, host)) {
      return null;
    }

    const folded = foldForFilter(name);
    if (
      RETAIL_ACCESSORY_RE.test(folded) ||
      RETAIL_CASES_AND_COMPONENTS_RE.test(folded) ||
      RETAIL_PL_IT_TCG_ACCESSORY_RE.test(folded) ||
      RETAIL_NON_GAME_RE.test(folded) ||
      TCG_CARD_CODE_RE.test(folded)
    ) {
      return null;
    }

    if (AMAZON_HOST_RE.test(host)) {
      if (AMAZON_ACCESSORY_RE.test(folded) || AMAZON_FR_ACCESSORY_RE.test(folded)) return null;
      return cleanAmazonTitle(name, resolveBrandHints(options));
    }

    return name;
  }

  function stripCatalogNotes(title) {
    let cleaned = String(title || '').trim();
    while (CATALOG_NOTE_RE.test(cleaned)) {
      cleaned = cleaned.replace(CATALOG_NOTE_RE, '').trim();
    }
    return cleaned;
  }

  function stripEditionSuffix(title) {
    const raw = String(title || '').trim();
    if (!raw) return raw;
    const stripped = raw.replace(EDITION_SUFFIX_RE, '').trim();
    return stripped.length >= 2 && /[\p{L}\p{N}]{2}/u.test(stripped) ? stripped : raw;
  }

  function buildTitleVariants(title, options = {}) {
    const trimmed = String(title || '').trim();
    if (!trimmed) return [];
    const withoutNotes = stripCatalogNotes(trimmed);
    const brandHints = resolveBrandHints(options);
    const withoutPublisher = stripBrandPrefix(withoutNotes, CATALOG_PUBLISHER_RE, brandHints);
    const withoutMarketing = withoutPublisher
      .replace(/[©™®]/g, '')
      .replace(CATALOG_MARKETING_RE, '')
      .replace(CATALOG_GAME_DESCRIPTOR_RE, '')
      .replace(/[,;]\s*ab \d+ jahren?\b.*$/i, '')
      .replace(CATALOG_PLAYERS_RE, '')
      .replace(/^(.+?) Game$/i, /^Official Hasbro Games\b/i.test(withoutNotes) ? '$1' : '$&')
      .trim();
    // An expansion needs a distinctive subtitle before we discard its product type.
    const withoutExpansion = /\S\s*[：:]\s+\S|\S\s+[-–—|]\s+\S/.test(withoutMarketing)
      ? withoutMarketing.replace(/(?:\s+[-–—|])?\s+(?:expansion|erweiterung)\s*$/i, '').trim()
      : withoutMarketing;
    const withoutReleaseYear = withoutExpansion.replace(/\s+\((?:19|20)\d{2}\)$/, '').trim();
    const amazonClean = AMAZON_HOST_RE.test(String(options.hostname || ''))
      ? cleanAmazonTitle(trimmed, brandHints)
      : null;
    const withoutReleaseYearEdition = stripEditionSuffix(withoutReleaseYear);
    const withoutEdition = stripEditionSuffix(amazonClean || withoutReleaseYear);
    const candidates = [
      trimmed,
      withoutNotes,
      withoutPublisher,
      withoutMarketing,
      withoutExpansion,
      withoutReleaseYear,
      withoutReleaseYearEdition,
      amazonClean,
      withoutEdition,
    ];
    return [...new Set(candidates.filter(Boolean))];
  }

  // ---------------------------------------------------------------------------
  // 2. Profile Matching & Manifest Domain Derivation (WeakMap-memoized)
  // ---------------------------------------------------------------------------

  const compiledProfilesCache = new WeakMap();

  function safeRegex(pattern, flags = 'i') {
    if (!pattern || typeof pattern !== 'string') return null;
    try {
      return new RegExp(pattern, flags);
    } catch {
      return null;
    }
  }

  function getCompiledProfiles(profiles) {
    if (!Array.isArray(profiles)) return [];
    let compiled = compiledProfilesCache.get(profiles);
    if (compiled) return compiled;
    compiled = profiles.map((profile) => {
      const domains = Array.isArray(profile?.domains) && profile.domains.length > 0
        ? profile.domains.map((d) => String(d).toLowerCase())
        : profile?.domain
          ? [String(profile.domain).toLowerCase()]
          : [];
      return {
        profile,
        urlRegex: safeRegex(profile?.url_pattern, 'i'),
        domains,
      };
    });
    compiledProfilesCache.set(profiles, compiled);
    return compiled;
  }

  function extractHostname(url, fallbackDomain = '') {
    if (typeof url === 'string' && url) {
      try {
        return new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
      } catch {
        // fall through
      }
    }
    return String(fallbackDomain || '').replace(/^www\./i, '').toLowerCase();
  }

  function hasRequiredFeature(profile, feature) {
    if (!feature) return true;
    if (feature === 'product_overlay') return Boolean(profile?.product_overlay);
    if (feature === 'catalog_badges') return Boolean(profile?.catalog_badges);
    if (feature === 'next_data') return profile?.data_source === 'next_data';
    return true;
  }

  function matchProfile(profiles, url, options = {}) {
    const compiled = getCompiledProfiles(profiles);
    if (compiled.length === 0) return null;

    const targetUrl = typeof url === 'string' ? url : '';
    const requireFeature = options.requireFeature || null;
    const allowDomainFallback = Boolean(options.allowDomainFallback);

    if (targetUrl) {
      for (const entry of compiled) {
        if (!hasRequiredFeature(entry.profile, requireFeature)) continue;
        if (entry.urlRegex && entry.urlRegex.test(targetUrl)) {
          return entry.profile;
        }
      }
    }

    if (allowDomainFallback) {
      const host = extractHostname(targetUrl, options.domain);
      if (host) {
        for (const entry of compiled) {
          if (!hasRequiredFeature(entry.profile, requireFeature)) continue;
          if (entry.domains.some((d) => host === d || host.endsWith('.' + d))) {
            return entry.profile;
          }
        }
      }
    }

    return null;
  }

  function getProfileDomains(profile) {
    if (Array.isArray(profile?.domains) && profile.domains.length > 0) {
      return profile.domains.map((d) => String(d).toLowerCase());
    }
    if (profile?.domain) {
      return [String(profile.domain).toLowerCase()];
    }
    return [];
  }

  function domainsToMatchPatterns(domains) {
    return [...domains].sort().map((d) => `*://*.${d}/*`);
  }

  function deriveManifestDomains(profiles) {
    const allDomains = new Set();
    const wildcardDomains = new Set();
    const catalogBadgeDomains = new Set();
    const productOverlayDomains = new Set();

    for (const profile of Array.isArray(profiles) ? profiles : []) {
      const profileDomains = getProfileDomains(profile);
      for (const d of profileDomains) {
        allDomains.add(d);
        if (profile.wildcard_subdomains) wildcardDomains.add(d);
        if (profile.catalog_badges) catalogBadgeDomains.add(d);
        if (profile.product_overlay) productOverlayDomains.add(d);
      }
    }

    const sortedDomains = [...allDomains].sort();
    const sortedWildcard = [...wildcardDomains].sort();
    const hostPermissions = [];
    for (const d of sortedDomains) {
      if (wildcardDomains.has(d)) {
        hostPermissions.push(`*://*.${d}/*`);
      } else {
        hostPermissions.push(`https://${d}/*`, `https://www.${d}/*`);
      }
    }

    return {
      domains: sortedDomains,
      wildcardDomains: sortedWildcard,
      matchPatterns: domainsToMatchPatterns(sortedDomains),
      catalogBadgesMatches: domainsToMatchPatterns(catalogBadgeDomains),
      productOverlayMatches: domainsToMatchPatterns(productOverlayDomains),
      hostPermissions,
    };
  }

  // ---------------------------------------------------------------------------
  // 3. DOM / __NEXT_DATA__ / JSON-LD / GTIN-14 Extraction
  // ---------------------------------------------------------------------------

  function walkPath(obj, path) {
    if (!path || typeof path !== 'string' || obj == null) return undefined;
    const parts = path.split('.');
    let cur = obj;
    for (const part of parts) {
      const m = part.match(/^([^[\]]*)((?:\[\d+\])*)$/);
      if (!m || (!m[1] && !m[2])) return undefined;
      if (m[1]) {
        cur = cur == null ? undefined : cur[m[1]];
      }
      if (m[2]) {
        const indexes = m[2].match(/\d+/g) || [];
        for (const idx of indexes) {
          if (!Array.isArray(cur)) return undefined;
          cur = cur[parseInt(idx, 10)];
        }
      }
      if (cur === undefined) return undefined;
    }
    return cur;
  }

  function findReactReduxState(rootDoc = typeof document !== 'undefined' ? document : null) {
    if (!rootDoc || typeof rootDoc.getElementById !== 'function') return null;
    const root = rootDoc.getElementById('__next');
    if (!root) return null;
    const fiberKey = Object.keys(root).find(
      (k) => k.startsWith('__reactFiber') || k.startsWith('__reactInternalInstance')
    );
    if (!fiberKey) return null;
    let fiber = root[fiberKey];
    for (let i = 0; fiber && i < 200; i++, fiber = fiber.return) {
      const store =
        fiber.memoizedProps?.store ||
        fiber.pendingProps?.store ||
        fiber.memoizedProps?.value?.store ||
        fiber.pendingProps?.value?.store;
      if (store && typeof store.getState === 'function') {
        return store.getState();
      }
    }
    return null;
  }

  function cleanGameTitle(rawName, cleanupConfig) {
    if (!cleanupConfig || typeof rawName !== 'string') return rawName;
    let cleaned = rawName;
    // Strip suffix before prefix so a trailing descriptor ("Ark Nova - de 2 à 4 joueurs")
    // is removed before prefix matching ("Publisher - ...") can swallow the game title.
    if (cleanupConfig.strip_suffix_pattern) {
      const re = safeRegex(cleanupConfig.strip_suffix_pattern, cleanupConfig.flags || '');
      if (re) cleaned = cleaned.replace(re, '');
    }
    if (cleanupConfig.strip_prefix_pattern) {
      const re = safeRegex(cleanupConfig.strip_prefix_pattern, cleanupConfig.flags || '');
      if (re) cleaned = cleaned.replace(re, '');
    }
    return cleaned.trim();
  }

  function formatPrice(value, currency) {
    if (value == null || value === '') return null;
    return currency ? `${value} ${currency}` : String(value);
  }

  function getImageUrl(img) {
    if (!img) return null;
    const hasAttrFn = typeof img.getAttribute === 'function';
    const srcAttr = hasAttrFn ? img.getAttribute('src') : img.src;
    const src = srcAttr ? img.src || srcAttr : '';
    const lazy = hasAttrFn
      ? img.getAttribute('data-src') ||
        img.getAttribute('data-lazy-src') ||
        (img.getAttribute('srcset') || '').split(',')[0].trim().split(/\s+/)[0]
      : '';
    return src || lazy || null;
  }

  function compileRegexList(patterns, flags = '') {
    if (!Array.isArray(patterns) || patterns.length === 0) return [];
    return patterns.map((pat) => safeRegex(pat, flags)).filter(Boolean);
  }

  function compileFilterConfig(filters = {}, options = {}) {
    return {
      shouldTrim: filters.trim !== false,
      excludeRegexes: compileRegexList(filters.exclude),
      includeRegexes: compileRegexList(filters.include),
      shouldDedupe:
        options.deduplicate !== undefined ? options.deduplicate : filters.deduplicate !== false,
    };
  }

  function applyProfileFilters(rawName, cleanup, filterCfg) {
    if (typeof rawName !== 'string') return { accepted: false, reason: 'empty', name: null };
    const cleaned = cleanGameTitle(rawName, cleanup);
    const name = filterCfg.shouldTrim ? cleaned.trim() : cleaned;
    if (!name) return { accepted: false, reason: 'empty', name: null };
    if (filterCfg.excludeRegexes.some((re) => re.test(name))) {
      return { accepted: false, reason: 'excluded', name: null };
    }
    if (
      filterCfg.includeRegexes.length > 0 &&
      !filterCfg.includeRegexes.some((re) => re.test(name))
    ) {
      return { accepted: false, reason: 'excluded', name: null };
    }
    return { accepted: true, reason: null, name };
  }

  function isbn10ToGtin14(code) {
    if (!/^\d{9}[\dX]$/.test(code) || /^0+$/.test(code)) return null;
    let sum = 0;
    for (let i = 0; i < 10; i++) {
      const val = code[i] === 'X' ? 10 : Number(code[i]);
      sum += val * (10 - i);
    }
    if (sum % 11 !== 0) return null;
    const ean12 = `978${code.slice(0, 9)}`;
    let gs1Sum = 0;
    for (let i = 0; i < 12; i++) {
      gs1Sum += Number(ean12[i]) * (i % 2 === 0 ? 1 : 3);
    }
    const checkDigit = (10 - (gs1Sum % 10)) % 10;
    return `${ean12}${checkDigit}`.padStart(14, '0');
  }

  function normalizeGtin14(raw) {
    if (raw == null) return null;
    const code = String(raw)
      .replace(/[\u200e\u200f\u200b\ufeff\s-]+/g, '')
      .trim()
      .toUpperCase();
    if (/^\d{9}[\dX]$/.test(code)) {
      return isbn10ToGtin14(code);
    }
    if (!/^(?:\d{8}|\d{12,14})$/.test(code) || /^0+$/.test(code)) return null;
    let sum = 0;
    for (let i = 0; i < code.length; i++) {
      const digit = Number(code[code.length - 1 - i]);
      sum += digit * (i % 2 ? 3 : 1);
    }
    return sum % 10 === 0 ? code.padStart(14, '0') : null;
  }

  function extractGtinFromUrl(url) {
    if (typeof url !== 'string' || !url) return null;
    try {
      const parsed = new URL(url);
      if (!/(?:^|\.)philibertnet\.com$/i.test(parsed.hostname)) return null;
      const m = parsed.pathname.match(/-(\d{8}|\d{12,14})\.html$/i);
      return m ? normalizeGtin14(m[1]) : null;
    } catch {
      return null;
    }
  }

  function collectJsonLdNodes(data) {
    if (Array.isArray(data)) return data.flatMap(collectJsonLdNodes);
    if (!data || typeof data !== 'object') return [];
    return [
      data,
      ...collectJsonLdNodes(data['@graph']),
      ...collectJsonLdNodes(data.mainEntity),
      ...collectJsonLdNodes(data.hasVariant),
    ];
  }

  function isJsonLdProduct(item) {
    const types = Array.isArray(item?.['@type']) ? item['@type'] : [item?.['@type']];
    return types.includes('Product') || types.includes('ProductGroup');
  }

  function collectTopLevelProductNodes(data) {
    if (Array.isArray(data)) return data.flatMap(collectTopLevelProductNodes);
    if (!data || typeof data !== 'object') return [];
    if (isJsonLdProduct(data)) return [data];
    return [
      ...collectTopLevelProductNodes(data['@graph']),
      ...collectTopLevelProductNodes(data.mainEntity),
    ];
  }

  function normalizeJsonLdPath(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
    try {
      const parsed = new URL(rawUrl, 'https://placeholder.invalid');
      const path = parsed.pathname.replace(/\/+$/, '') || '/';
      return { path: path.toLowerCase(), full: `${path}${parsed.search}`.toLowerCase() };
    } catch {
      return null;
    }
  }

  function extractJsonLdUrls(item) {
    const candidates = [item?.url, item?.['@id']];
    const offers = Array.isArray(item?.offers) ? item.offers : item?.offers ? [item.offers] : [];
    for (const offer of offers) {
      if (offer?.url) candidates.push(offer.url);
    }
    return candidates.map(normalizeJsonLdPath).filter(Boolean);
  }

  function collectPrimaryProductJsonLd(rootDoc, pageUrl) {
    if (!rootDoc || typeof rootDoc.querySelectorAll !== 'function') return null;
    const products = [];
    for (const el of rootDoc.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        products.push(...collectTopLevelProductNodes(JSON.parse(el.textContent)));
      } catch {
        // skip malformed JSON-LD
      }
    }
    if (products.length === 0) return null;
    if (products.length === 1) return products[0];

    const canonicalHref = rootDoc.querySelector?.('link[rel="canonical"]')?.getAttribute?.('href');
    const targetUrls = [canonicalHref, pageUrl, rootDoc?.location?.href]
      .map(normalizeJsonLdPath)
      .filter(Boolean);

    if (targetUrls.length > 0) {
      const urlMatched = products.filter((p) => {
        const pUrls = extractJsonLdUrls(p);
        return pUrls.some((pu) =>
          targetUrls.some((tu) => pu.full === tu.full || pu.path === tu.path)
        );
      });
      if (urlMatched.length >= 1) {
        const firstNorm = urlMatched[0]?.name ? normalizeExactTitle(String(urlMatched[0].name)) : '';
        if (
          urlMatched.length === 1 ||
          urlMatched.every((p) => !p?.name || normalizeExactTitle(String(p.name)) === firstNorm)
        ) {
          return urlMatched[0];
        }
      }
    }

    const headingEl =
      rootDoc.querySelector?.('#productTitle') || rootDoc.querySelector?.('h1');
    const h1Text = headingEl?.textContent || '';
    const h1Norm = normalizeExactTitle(h1Text);
    if (h1Norm) {
      const h1IsExpansion = EXPANSION_TITLE_RE.test(foldForFilter(h1Text));
      const exactMatches = products.filter(
        (p) => p?.name && normalizeExactTitle(String(p.name)) === h1Norm
      );
      if (exactMatches.length === 1) return exactMatches[0];

      const prefixMatches = products.filter((p) => {
        const pName = p?.name ? String(p.name) : '';
        const pNorm = normalizeExactTitle(pName);
        if (pNorm.length < 3) return false;
        if (h1IsExpansion && !EXPANSION_TITLE_RE.test(foldForFilter(pName))) return false;
        return h1Norm.startsWith(pNorm) || pNorm.startsWith(h1Norm);
      });
      if (prefixMatches.length === 1) return prefixMatches[0];
    }

    return null;
  }

  function collectSingleProductJsonLd(rootDoc) {
    return collectPrimaryProductJsonLd(rootDoc);
  }

  const GTIN_LABEL_RE =
    /^(?:ean(?:-?1[234])?|gtin(?:-?1[234])?|upc(?:-?a)?|isbn(?:-?(?:10|13))?|code[- ]?barres?|kod ean|codice ean|barcode|strichcode)\s*:?$/i;

  function extractExternalId(url, el, profile) {
    const asinAttr = el?.getAttribute?.('data-asin');
    if (typeof asinAttr === 'string' && /^[A-Z0-9]{10}$/.test(asinAttr.trim())) {
      return asinAttr.trim();
    }
    if (profile?.external_id_pattern && typeof url === 'string' && url) {
      const re = safeRegex(profile.external_id_pattern, 'i');
      if (re) {
        const m = url.match(re);
        if (m) {
          const captured = m.slice(1).find((g) => g != null);
          const val = String(captured ?? m[0] ?? '')
            .replace(/\/+$/, '')
            .trim();
          if (val) return val;
        }
      }
    }
    if (typeof url === 'string' && url) {
      try {
        const parsed = new URL(url);
        if (AMAZON_HOST_RE.test(parsed.hostname)) {
          const m = parsed.pathname.match(
            /\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})(?:[/?#]|$)/
          );
          if (m) return m[1];
        }
      } catch {
        // ignore invalid URL
      }
    }
    return null;
  }

  function resolveCardProductUrl(card, nameEl, baseUrl, profile) {
    const rawCandidates = [];
    const pushLink = (linkEl) => {
      const href =
        (typeof linkEl?.getAttribute === 'function' ? linkEl.getAttribute('href') : '') ||
        linkEl?.href ||
        '';
      if (!href || href.startsWith('#') || href.startsWith('javascript:')) return;
      let resolved = href;
      try {
        resolved = new URL(href, baseUrl).href;
      } catch {
        // keep raw href
      }
      if (/^https?:\/\//i.test(resolved)) {
        rawCandidates.push(resolved);
      }
    };
    if (nameEl) {
      if (nameEl.matches?.('a[href]')) pushLink(nameEl);
      pushLink(nameEl.querySelector?.('a[href]'));
      pushLink(nameEl.closest?.('a[href]'));
    }
    if (card?.matches?.('a[href]')) pushLink(card);
    for (const a of card?.querySelectorAll?.('a[href]') || []) {
      pushLink(a);
    }
    if (rawCandidates.length === 0) return '';
    if (profile?.external_id_pattern) {
      const re = safeRegex(profile.external_id_pattern, 'i');
      if (re) {
        const matched = rawCandidates.find((u) => re.test(u));
        if (matched) return matched;
      }
    }
    return rawCandidates[0];
  }

  function addProductGtins(product, found) {
    if (!product || typeof product !== 'object') return;
    for (const field of ['gtin14', 'gtin13', 'gtin12', 'gtin8', 'gtin', 'ean', 'isbn']) {
      const vals = Array.isArray(product[field])
        ? product[field]
        : product[field] != null
          ? [product[field]]
          : [];
      for (const v of vals) {
        const code = normalizeGtin14(v);
        if (code) found.add(code);
      }
    }
  }

  function extractGtinsFromDoc(rootDoc, url) {
    const found = new Set();
    if (rootDoc && typeof rootDoc.querySelectorAll === 'function') {
      const product = collectPrimaryProductJsonLd(rootDoc, url);
      if (product) {
        addProductGtins(product, found);
        if (Array.isArray(product.hasVariant)) {
          for (const variant of product.hasVariant) {
            addProductGtins(variant, found);
          }
        }
      }
      if (found.size === 0) {
        for (const el of rootDoc.querySelectorAll(
          '[itemprop="gtin14"], [itemprop="gtin13"], [itemprop="gtin12"], [itemprop="gtin8"], [itemprop="gtin"], [itemprop="isbn"]'
        )) {
          const raw = el.getAttribute?.('content') || el.textContent;
          const code = normalizeGtin14(raw);
          if (code) found.add(code);
        }
      }
      if (product || found.size === 0) {
        for (const [label, value] of extractSpecPairs(rootDoc)) {
          if (!GTIN_LABEL_RE.test(label)) continue;
          const code = normalizeGtin14(value);
          if (code) found.add(code);
        }
      }
    }
    const urlCode = extractGtinFromUrl(url || rootDoc?.location?.href);
    if (urlCode) found.add(urlCode);
    return [...found];
  }

  function extractGtinFromDoc(rootDoc, url) {
    return extractGtinsFromDoc(rootDoc, url)[0] || null;
  }

  const DESIGNER_LABEL_RE =
    /^(?:auteur(?:\(?s?\)?)?|author(?:\(?s?\)?)?|designer(?:\(?s?\)?)?|cr[eé]ateur(?:\(?s?\)?)?|autor(?:en)?|autori|autores)\s*:?$/i;
  const PLAYERS_LABEL_RE =
    /^(?:nombre de joueurs?|joueurs?|number\s+of\s+players?|players?|player count|spieler(?:anzahl)?|anzahl\s+(?:der\s+)?spieler|n[uú]mero\s+de\s+jugadores|jugadores?|numero\s+(?:di\s+)?giocatori|giocatori)\s*:?$/i;
  const SKU_LABEL_RE =
    /^(?:r[eé]f[eé]rence(?:\s+(?:fabricant|fournisseur|produit))?|num[eé]ro\s+du\s+mod[eè]le(?:\s+de\s+l['’]article)?|item\s+model\s+number|model\s+number|manufacturer\s+reference|modellnummer|hersteller(?:nummer|referenz)|artikelnummer|n[uú]mero\s+de\s+modelo(?:\s+del\s+producto)?|referencia\s+del\s+fabricante|codice\s+articolo|numero\s+modello(?:\s+articolo)?|riferimento\s+produttore|kod\s+producenta|mpn|sku|part\s+number)\s*:?$/i;
  const PUBLISHER_LABEL_RE =
    /^(?:[eé]diteur|publisher|marque|brand|fabricant|fabricante|manufacturer|verlag|herausgeber|hersteller|marke|editore|produttore|wydawca|wydawnictwo|editorial|marca)\s*:?$/i;

  function cleanSpecText(raw) {
    return String(raw || '')
      .replace(/[\u200e\u200f\u200b\ufeff]/g, '')
      .replace(/[\u00a0\u202f\s]+/g, ' ')
      .trim();
  }

  function extractBylineBrand(rootDoc) {
    if (!rootDoc) return null;
    const el =
      rootDoc.getElementById?.('bylineInfo') || rootDoc.querySelector?.('#bylineInfo');
    if (!el) return null;
    let text = cleanSpecText(el.textContent);
    if (!text) return null;
    text = text
      .replace(
        /^(?:visiter la boutique(?:\s+de)?|visit the|besuchen sie den|besuche den|visita la tienda(?:\s+de)?|visita lo store(?:\s+di)?|bezoek de|odwied[źz] sklep(?:\s+marki)?|brand\s*:|marque\s*:|marke\s*:|marca\s*:|merk\s*:|marka\s*:)\s+/i,
        ''
      )
      .replace(/(?:[-–—]\s*(?:store|boutique)|(?:\s+(?:store|boutique|tienda|sklep)))$/i, '')
      .trim();
    if (!text || text.length > 100) return null;
    return text;
  }

  function formatNamedEntities(value) {
    const items = Array.isArray(value) ? value : value != null ? [value] : [];
    const names = [];
    const seen = new Set();
    for (const item of items) {
      const raw = typeof item === 'string' ? item : item?.name;
      const cleaned = typeof raw === 'string' ? cleanSpecText(raw) : '';
      if (cleaned && cleaned.length <= 120 && !seen.has(cleaned.toLowerCase())) {
        seen.add(cleaned.toLowerCase());
        names.push(cleaned);
      }
    }
    return names.length ? names.join(', ') : null;
  }

  function extractSpecPairs(rootDoc) {
    if (!rootDoc || typeof rootDoc.querySelectorAll !== 'function') return [];
    const pairs = [];
    const seenRows = new Set();
    const pushTableRow = (row, allowTwoTd = false) => {
      if (!row || seenRows.has(row)) return;
      seenRows.add(row);
      const labelEl = row.querySelector('th');
      const valueEl = row.querySelector('td');
      if (labelEl && valueEl) {
        const label = cleanSpecText(labelEl.textContent);
        const value = cleanSpecText(valueEl.textContent);
        if (label && value) pairs.push([label, value]);
        return;
      }
      if (allowTwoTd) {
        const tds = [...(row.querySelectorAll('td') || [])];
        if (tds.length === 2) {
          const label = cleanSpecText(tds[0].textContent);
          const value = cleanSpecText(tds[1].textContent);
          if (label && value) pairs.push([label, value]);
        }
      }
    };

    for (const row of rootDoc.querySelectorAll(
      '#productDetails_techSpec_section_1 tr, #productDetails_detailBullets_sections1 tr, #productDetails_db_sections tr'
    )) {
      pushTableRow(row, true);
    }
    for (const row of rootDoc.querySelectorAll('tr')) {
      pushTableRow(row, false);
    }
    for (const dt of rootDoc.querySelectorAll('dt')) {
      const dd = dt.nextElementSibling;
      if (dd && dd.tagName === 'DD') {
        pairs.push([cleanSpecText(dt.textContent), cleanSpecText(dd.textContent)]);
      }
    }
    for (const li of rootDoc.querySelectorAll('.product-features li, .data-sheet li')) {
      const labelEl = li.querySelector('.name, strong, span:first-child');
      const valueEl = li.querySelector('.value, span:last-child');
      if (labelEl && valueEl && labelEl !== valueEl) {
        pairs.push([cleanSpecText(labelEl.textContent), cleanSpecText(valueEl.textContent)]);
      }
    }
    const seenBullets = new Set();
    const pushBulletItem = (container) => {
      if (!container || seenBullets.has(container)) return;
      seenBullets.add(container);
      const labelEl =
        container.querySelector('span.a-text-bold') ||
        container.querySelector('strong, b');
      if (!labelEl) return;
      const valueEl = labelEl.nextElementSibling;
      const cleanLabel = cleanSpecText(labelEl.textContent);
      let cleanValue = valueEl ? cleanSpecText(valueEl.textContent) : '';
      if (!cleanValue) {
        const full = cleanSpecText(container.textContent);
        if (cleanLabel && full.startsWith(cleanLabel)) {
          cleanValue = full.slice(cleanLabel.length).replace(/^[\s:]+/, '').trim();
        }
      }
      if (cleanLabel && cleanValue) {
        pairs.push([cleanLabel, cleanValue]);
      }
    };
    for (const li of rootDoc.querySelectorAll(
      '#detailBullets_feature_div li .a-list-item, .detail-bullet-list li .a-list-item'
    )) {
      pushBulletItem(li);
    }
    for (const li of rootDoc.querySelectorAll('#detailBullets_feature_div li, .detail-bullet-list li')) {
      const listItem = li.querySelector('.a-list-item');
      pushBulletItem(listItem || li);
    }
    return pairs;
  }

  function cleanSkuValue(raw) {
    if (raw == null) return null;
    const cleaned = cleanSpecText(raw).replace(/\s+/g, ' ');
    if (!cleaned || cleaned.length > 80 || /^(?:n\/a|none|-+)$/i.test(cleaned)) return null;
    return cleaned;
  }

  function pickPreferredSku(candidates) {
    const unique = [];
    const seen = new Set();
    for (const c of candidates) {
      const val = cleanSkuValue(c);
      if (val && !seen.has(val.toLowerCase())) {
        seen.add(val.toLowerCase());
        unique.push(val);
      }
    }
    if (unique.length === 0) return null;
    const nonGtinAlpha = unique.find((v) => /[a-z]/i.test(v));
    if (nonGtinAlpha) return nonGtinAlpha;
    const nonGtin = unique.find((v) => !normalizeGtin14(v));
    return nonGtin || unique[0];
  }

  function extractSkuFromDoc(rootDoc, url) {
    if (!rootDoc) return null;
    const candidates = [];
    const product = collectPrimaryProductJsonLd(rootDoc, url);
    if (product) {
      if (product.mpn != null) candidates.push(product.mpn);
      if (product.sku != null) candidates.push(product.sku);
      if (Array.isArray(product.additionalProperty)) {
        for (const prop of product.additionalProperty) {
          if (typeof prop?.name === 'string' && SKU_LABEL_RE.test(prop.name.trim())) {
            candidates.push(prop.value);
          }
        }
      }
    }
    if (typeof rootDoc.querySelectorAll === 'function') {
      for (const el of rootDoc.querySelectorAll('[itemprop="mpn"], [itemprop="sku"]')) {
        if (el.closest?.('[itemprop="review"], [itemtype*="/Review"]')) continue;
        candidates.push(el.getAttribute?.('content') || el.textContent);
      }
    }
    for (const [label, value] of extractSpecPairs(rootDoc)) {
      if (SKU_LABEL_RE.test(label)) candidates.push(value);
    }
    return pickPreferredSku(candidates);
  }

  function extractLabeledFieldFromDoc(rootDoc, url, { jsonLdKeys, itemprops, labelRe }) {
    if (!rootDoc) return null;
    const product = collectPrimaryProductJsonLd(rootDoc, url);
    if (product) {
      for (const key of jsonLdKeys) {
        const formatted = formatNamedEntities(product[key]);
        if (formatted) return formatted;
      }
      if (Array.isArray(product.additionalProperty)) {
        for (const prop of product.additionalProperty) {
          if (typeof prop?.name === 'string' && labelRe.test(prop.name.trim())) {
            const val = formatNamedEntities(prop.value);
            if (val) return val;
          }
        }
      }
    }
    if (typeof rootDoc.querySelectorAll === 'function') {
      const microValues = [];
      for (const el of rootDoc.querySelectorAll(itemprops)) {
        if (el.closest?.('[itemprop="review"], [itemtype*="/Review"]')) continue;
        const nestedName = el.querySelector?.('[itemprop="name"]');
        const raw =
          el.getAttribute?.('content') ||
          nestedName?.getAttribute?.('content') ||
          nestedName?.textContent ||
          el.textContent;
        const cleaned = cleanSpecText(raw);
        if (cleaned) microValues.push(cleaned);
      }
      const fromMicro = formatNamedEntities(microValues);
      if (fromMicro) return fromMicro;
    }
    for (const [label, value] of extractSpecPairs(rootDoc)) {
      if (labelRe.test(label) && value && value.length <= 120) {
        return value;
      }
    }
    return null;
  }

  function extractPublisherFromDoc(rootDoc, url) {
    return (
      extractLabeledFieldFromDoc(rootDoc, url, {
        jsonLdKeys: ['publisher', 'brand'],
        itemprops: '[itemprop="publisher"], [itemprop="brand"]',
        labelRe: PUBLISHER_LABEL_RE,
      }) || extractBylineBrand(rootDoc)
    );
  }

  function extractDesignerFromDoc(rootDoc, url) {
    return extractLabeledFieldFromDoc(rootDoc, url, {
      jsonLdKeys: ['author', 'creator'],
      itemprops: '[itemprop="author"], [itemprop="creator"]',
      labelRe: DESIGNER_LABEL_RE,
    });
  }

  function parsePlayerRangeText(raw) {
    if (typeof raw !== 'string') return null;
    const rangeMatch = raw.trim().match(/(\d+)\s*(?:à|to|[-–—]|bis)\s*(\d+)/i);
    if (rangeMatch) {
      const min = Number(rangeMatch[1]);
      const max = Number(rangeMatch[2]);
      if (min >= 1 && max >= min && max <= 99) return { min, max };
      return null;
    }
    const singleMatch = raw
      .trim()
      .match(/^(\d+)\s*(?:joueurs?|players?|spieler|jugadores?|giocatori)?$/i);
    if (singleMatch) {
      const n = Number(singleMatch[1]);
      if (n >= 1 && n <= 99) return { min: n, max: n };
    }
    return null;
  }

  function extractPlayerRangeFromDoc(rootDoc, url) {
    if (!rootDoc) return null;
    if (typeof rootDoc.querySelectorAll === 'function') {
      for (const el of rootDoc.querySelectorAll('.product-top-features__item-label')) {
        const text = el.textContent.trim();
        if (/(?:joueurs?|players?)$/i.test(text)) {
          const parsed = parsePlayerRangeText(text);
          if (parsed) return parsed;
        }
      }
    }

    const product = collectPrimaryProductJsonLd(rootDoc, url);
    if (product) {
      const nop = product.numberOfPlayers;
      if (nop && typeof nop === 'object') {
        const min = Number(nop.minValue);
        const max = Number(nop.maxValue);
        if (
          Number.isSafeInteger(min) &&
          Number.isSafeInteger(max) &&
          min >= 1 &&
          max >= min &&
          max <= 99
        ) {
          return { min, max };
        }
      } else if (typeof nop === 'string') {
        const parsed = parsePlayerRangeText(nop);
        if (parsed) return parsed;
      }
      if (Array.isArray(product.additionalProperty)) {
        for (const prop of product.additionalProperty) {
          if (typeof prop?.name === 'string' && PLAYERS_LABEL_RE.test(prop.name.trim())) {
            const parsed = parsePlayerRangeText(String(prop.value ?? ''));
            if (parsed) return parsed;
          }
        }
      }
    }

    for (const [label, value] of extractSpecPairs(rootDoc)) {
      if (PLAYERS_LABEL_RE.test(label)) {
        const parsed = parsePlayerRangeText(value);
        if (parsed) return parsed;
      }
    }
    return null;
  }

  function extractJsonLdTitle(rootDoc, selector = 'script[type="application/ld+json"]') {
    if (!rootDoc || typeof rootDoc.querySelectorAll !== 'function') return null;
    for (const el of rootDoc.querySelectorAll(selector)) {
      try {
        const data = JSON.parse(el.textContent);
        const nodes = collectJsonLdNodes(data);
        for (const item of nodes) {
          const types = Array.isArray(item?.['@type']) ? item['@type'] : [item?.['@type']];
          if ((types.includes('Product') || types.includes('Game')) && item.name) {
            const name = String(item.name).trim();
            if (name) return name;
          }
        }
      } catch {
        // skip malformed JSON-LD blocks
      }
    }
    return null;
  }

  function extractFallbackTitle(rootDoc, fallbacks) {
    for (const fb of fallbacks || []) {
      if (typeof fb === 'string') {
        const text = rootDoc.querySelector?.(fb)?.textContent?.trim();
        if (text) return text;
      } else if (fb && typeof fb === 'object') {
        if (fb.type === 'json_ld') {
          const name = extractJsonLdTitle(rootDoc, fb.selector || 'script[type="application/ld+json"]');
          if (name) return name;
        } else if (fb.type === 'meta' && fb.selector) {
          const el = rootDoc.querySelector?.(fb.selector);
          const raw = el?.getAttribute?.(fb.attr || 'content')?.trim() || '';
          if (raw) {
            const cleaned = cleanGameTitle(raw, {
              strip_suffix_pattern: fb.strip_suffix_pattern,
              strip_prefix_pattern: fb.strip_prefix_pattern,
              flags: fb.flags || 'i',
            });
            if (cleaned) return cleaned;
          }
        } else if (fb.selector) {
          const text = rootDoc.querySelector?.(fb.selector)?.textContent?.trim();
          if (text) return text;
        }
      }
    }
    return '';
  }

  function extractBggId(scope, rootDoc, bggSelector) {
    if (!bggSelector) return null;
    const bggEl = scope?.querySelector?.(bggSelector) || rootDoc?.querySelector?.(bggSelector);
    if (!bggEl) return null;
    const href =
      bggEl.href ||
      (typeof bggEl.getAttribute === 'function' ? bggEl.getAttribute('href') : '') ||
      '';
    const m = String(href).match(/\/boardgame\/(\d+)/i);
    return m ? parseInt(m[1], 10) : null;
  }

  function collectScopedTexts(scope, rootDoc, selector, isPdp = false) {
    if (!selector) return [];
    const roots = isPdp && rootDoc && rootDoc !== scope ? [scope, rootDoc] : [scope];
    const results = [];
    for (const root of roots) {
      if (!root || typeof root.querySelectorAll !== 'function') continue;
      for (const el of root.querySelectorAll(selector)) {
        const text =
          extractSpacedText(el, 'a, li') ||
          el.getAttribute?.('title') ||
          el.getAttribute?.('aria-label') ||
          '';
        results.push({ el, folded: foldForFilter(text).trim() });
      }
    }
    return results;
  }

  function detectIsExpansion(title, scope, rootDoc, profile, isPdp = false) {
    if (title && EXPANSION_TITLE_RE.test(foldForFilter(title))) {
      return true;
    }
    for (const { el, folded } of collectScopedTexts(
      scope,
      rootDoc,
      profile?.expansion_indicator_selector,
      isPdp
    )) {
      const isTab =
        el.getAttribute?.('aria-controls') != null || el.getAttribute?.('role') === 'tab';
      if (isTab) {
        if (/\b(?:est l[' ]extension de|is an expansion)\b/i.test(folded)) return true;
        continue;
      }
      if (!folded) return true;
      if (
        /\b(?:est l[' ]extension de|is an expansion|extension|expansion|erweiterung|espansione|dodatek|rozszerzen)\b/i.test(
          folded
        )
      ) {
        return true;
      }
    }
    return false;
  }

  function isAccessoryCategory(scope, rootDoc, profile, isPdp = false, hostname = '') {
    const isAmazon = isAmazonContext(hostname, profile);
    return collectScopedTexts(
      scope,
      rootDoc,
      profile?.accessory_category_selector,
      isPdp
    ).some(({ folded }) => {
      if (!folded) return false;
      if (!isAmazon) return ACCESSORY_CATEGORY_RE.test(folded);
      // On Amazon, "Games & Accessories" is the parent category of "Board Games"
      // and top-level non-game departments (Books/Livres) are handled via is_boardgame_category.
      const normalized = folded
        .replace(/\bgames\s*(?:&|and)\s*accessories\b/g, ' ')
        .replace(/\b(?:livres?|books?|b[uü]cher)\b/g, ' ')
        .trim();
      return Boolean(normalized) && ACCESSORY_CATEGORY_RE.test(normalized);
    });
  }

  function isInvalidOrSponsoredAmazonCard(card) {
    if (!card) return true;
    const asin = card.getAttribute?.('data-asin');
    if (typeof asin !== 'string' || !/^[A-Z0-9]{10}$/.test(asin.trim())) {
      return true;
    }
    if (
      card.getAttribute?.('data-component-type') === 'sp-sponsored-result' ||
      card.matches?.('[data-component-type="sp-sponsored-result"]') ||
      card.querySelector?.(
        '.puis-sponsored-label-text, [data-component-type="sp-sponsored-result"], a[href*="/sspa/click"]'
      )
    ) {
      return true;
    }
    return false;
  }

  function hasNonGameAmazonFormat(card) {
    if (!card) return false;
    const cardFolded = foldForFilter(extractSpacedText(card, 'a, span'));
    if (!cardFolded) return false;
    if (
      AMAZON_SEARCH_NON_GAME_FORMAT_RE.test(cardFolded) &&
      !AMAZON_SEARCH_BOARDGAME_CONTEXT_RE.test(cardFolded)
    ) {
      return true;
    }
    return false;
  }

  function isPhilibertAccessory(card) {
    const raw = card?.getAttribute?.('data-datalayer-event');
    if (!raw) return false;
    try {
      return Object.entries(JSON.parse(raw)).some(
        ([key, value]) =>
          /^item_category\d*$/.test(key) &&
          /^(?:accessoires|accessories|box organizer|rangement jeux de société)$/i.test(value)
      );
    } catch {
      return false;
    }
  }

  function philibertExpansionTitle(rootDoc, title) {
    const parts = title.split(/\s+[-–—]\s+/);
    if (parts.length !== 2 || !parts[1]) return title;
    const tab = Array.from(rootDoc.querySelectorAll('#linked-products-tabs [aria-controls]')).find(
      (el) => /^est l['’]extension de$/i.test(el.textContent.trim())
    );
    if (!tab) return title;
    const panel = rootDoc.getElementById(tab.getAttribute('aria-controls'));
    const bases = panel?.querySelectorAll('.product-card__title');
    if (bases?.length !== 1) return title;
    const base = bases[0].textContent.trim();
    const [name, edition, extra] = base.split(/\s+[-–—]\s+/);
    if (
      name.toLowerCase() !== parts[0].toLowerCase() ||
      !/^(?:première|seconde|deuxième|\d+(?:e|ème|ère)) édition$/i.test(edition) ||
      extra !== undefined
    ) {
      return title;
    }
    return base + ' - ' + parts[1] + ' : Extension';
  }

  function philibertProduct(rootDoc, title) {
    if (!title || /^(?:access denied|403 forbidden)$/i.test(title)) return null;
    const accessory = Array.from(rootDoc.querySelectorAll('.breadcrumb a')).some((link) =>
      /^(?:accessoires?|accessories)\b/i.test(link.textContent.trim())
    );
    if (accessory || /\b(?:wooden resources|plateau zoo \d+ recto[ -]verso)\b/i.test(title)) {
      return null;
    }
    const product = { name: philibertExpansionTitle(rootDoc, title) };
    const playerRange = extractPlayerRangeFromDoc(rootDoc);
    if (playerRange) product.playerRange = playerRange;
    return product;
  }

  function resolveNextDataState(rootDoc, itemsPaths, warnings = []) {
    const script = rootDoc.getElementById?.('__NEXT_DATA__');
    let data = null;

    if (!script) {
      warnings.push('__NEXT_DATA__ script tag not found');
    } else {
      try {
        data = JSON.parse(script.textContent || '');
      } catch (e) {
        warnings.push(`Failed to parse __NEXT_DATA__: ${e.message}`);
        data = null;
      }
    }

    const hasItems = data != null && itemsPaths.some((p) => Array.isArray(walkPath(data, p)));
    if (!hasItems) {
      const reduxState = findReactReduxState(rootDoc);
      if (reduxState) {
        data = { props: { initialState: reduxState } };
      }
    }

    return data;
  }

  function recordLink(el, baseUrl, linkSet) {
    if (!el || !linkSet) return;
    const a = el.matches?.('a[href]') ? el : el.querySelector?.('a[href]');
    const href = a?.getAttribute?.('href');
    if (!href || href.startsWith('#') || href.startsWith('javascript:')) return;
    try {
      linkSet.add(new URL(href, baseUrl).href);
    } catch {
      // ignore malformed URL
    }
  }

  function normalizeGtinsList(gtins, gtin) {
    if (Array.isArray(gtins)) return gtins;
    return gtin ? [gtin] : [];
  }

  function extractPdpMetadata(rootDoc, pageUrl) {
    const gtins = extractGtinsFromDoc(rootDoc, pageUrl);
    const publisher = extractPublisherFromDoc(rootDoc, pageUrl);
    const bylineBrand = extractBylineBrand(rootDoc);
    const brandHints = [bylineBrand, publisher].filter(Boolean);
    return {
      gtins,
      gtin: gtins[0] || null,
      sku: extractSkuFromDoc(rootDoc, pageUrl),
      publisher,
      ...(brandHints.length ? { brandHints } : {}),
      designer: extractDesignerFromDoc(rootDoc, pageUrl),
      playerRange: extractPlayerRangeFromDoc(rootDoc, pageUrl),
    };
  }

  function finalizeItem(rawRecord, { filterAccessories, hostname, filterCfg, seen, includeRawName }) {
    const baseName = rawRecord.name;
    let finalName = baseName;
    const brandHints = resolveBrandHints(rawRecord);

    if (filterAccessories) {
      const retailClean = cleanTitle(baseName, hostname, { brandHints });
      if (!retailClean) {
        return { accepted: false, excludedAccessory: true, item: null };
      }
      finalName = retailClean;
    }

    if (filterCfg.shouldDedupe) {
      const dedupeKey = rawRecord.bgg_id
        ? `bgg:${rawRecord.bgg_id}`
        : rawRecord.gtin
          ? `gtin:${rawRecord.gtin}`
          : normalizeExactTitle(finalName);
      if (dedupeKey && seen.has(dedupeKey)) {
        return { accepted: false, excludedAccessory: false, item: null };
      }
      if (dedupeKey) seen.add(dedupeKey);
    }

    const gtins = normalizeGtinsList(rawRecord.gtins, rawRecord.gtin);
    const item = {
      name: finalName,
      titleVariants: buildTitleVariants(finalName, { brandHints, hostname }),
      image: rawRecord.image ?? null,
      price: rawRecord.price ?? null,
      sale_price: rawRecord.sale_price ?? null,
      bgg_id: rawRecord.bgg_id ?? null,
      gtin: gtins[0] || null,
      gtins,
      sku: rawRecord.sku ?? null,
      publisher: rawRecord.publisher ?? null,
      external_id: rawRecord.external_id ?? null,
      is_expansion: Boolean(rawRecord.is_expansion),
      is_bundle: Boolean(rawRecord.is_bundle),
      is_boardgame_category:
        rawRecord.is_boardgame_category === undefined ? null : rawRecord.is_boardgame_category,
      is_primary: Boolean(rawRecord.is_primary),
    };
    if (rawRecord.is_accessory) item.is_accessory = true;
    if (brandHints.length > 0) item.brandHints = brandHints;
    if (includeRawName) item.rawName = rawRecord.rawName ?? baseName;
    if (rawRecord.product_url) item.product_url = rawRecord.product_url;
    if (rawRecord.playerRange) item.playerRange = rawRecord.playerRange;
    if (rawRecord.designer) item.designer = rawRecord.designer;
    if (rawRecord.element) item.element = rawRecord.element;
    if (rawRecord.titleElement) item.titleElement = rawRecord.titleElement;
    if (rawRecord.imageElement !== undefined) item.imageElement = rawRecord.imageElement;

    return { accepted: true, excludedAccessory: false, item };
  }

  function resolveProfileArg(profilesOrProfile, url, options) {
    if (Array.isArray(profilesOrProfile)) {
      return matchProfile(profilesOrProfile, url, options);
    }
    return profilesOrProfile || null;
  }

  function extractPage(rootDoc, url, profilesOrProfile, options = {}) {
    const warnings = [];
    const profile = resolveProfileArg(profilesOrProfile, url, options);
    const empty = {
      profile,
      items: [],
      count: 0,
      excludedAccessories: 0,
      links: [],
      stats: { strategy: 'none', cards: 0, titleMatches: 0, rawCount: 0 },
      warnings,
    };
    if (!rootDoc || !profile) return empty;

    const pageUrl = url || rootDoc.location?.href || '';
    const hostname = options.hostname || extractHostname(pageUrl, profile.domain);
    const filterAccessories = options.filterAccessories !== false;
    const includeElements = Boolean(options.includeElements);
    const includeLinks = Boolean(options.includeLinks);
    const includeRawName = Boolean(options.includeRawName);
    const requireImage = Boolean(options.requireImage);
    const baseUrl = pageUrl || rootDoc.baseURI || `https://${profile.domain}/`;
    const is_boardgame_category = detectIsBoardgameCategory(rootDoc, pageUrl, hostname, profile);
    const linkSet = includeLinks ? new Set() : null;
    const filterCfg = compileFilterConfig(profile.filters, options);
    const seen = new Set();
    const items = [];
    let excludedAccessories = 0;
    let rawCount = 0;
    let cardsCount = 0;
    let titleMatchesCount = 0;
    let strategy = 'none';

    const pushCandidate = (rawName, extra = {}) => {
      const cleanup = extra.cleanup !== undefined ? extra.cleanup : profile.name_cleanup;
      const filtered = applyProfileFilters(rawName, cleanup, filterCfg);
      if (!filtered.accepted) {
        if (filtered.reason === 'excluded') excludedAccessories += 1;
        return;
      }
      rawCount += 1;

      const record = { ...extra, name: filtered.name, rawName: filtered.name };
      if (profile.domain === 'philibertnet.com' && (profile.product_overlay || profile.page_type === 'product')) {
        const product = philibertProduct(rootDoc, filtered.name);
        if (!product) {
          excludedAccessories += 1;
          return;
        }
        Object.assign(record, product);
      }

      const finalized = finalizeItem(record, {
        filterAccessories,
        hostname,
        filterCfg,
        seen,
        includeRawName,
      });
      if (finalized.excludedAccessory) excludedAccessories += 1;
      if (finalized.accepted) items.push(finalized.item);
    };

    try {
      if (profile.data_source === 'next_data') {
        strategy = 'next_data';
        const cfg = profile.next_data;
        if (!cfg || !cfg.items_path) {
          warnings.push('data_source=next_data requires next_data.items_path');
          return { ...empty, stats: { strategy, cards: 0, titleMatches: 0, rawCount: 0 } };
        }
        const itemsPaths = Array.isArray(cfg.items_path) ? cfg.items_path : [cfg.items_path];
        const data = resolveNextDataState(rootDoc, itemsPaths, warnings);
        if (data) {
          const fields = cfg.fields || {};
          const cleanup = cfg.name_cleanup || profile.name_cleanup || null;
          for (const itemsPath of itemsPaths) {
            const list = walkPath(data, itemsPath);
            if (!Array.isArray(list)) continue;
            cardsCount += list.length;
            titleMatchesCount += list.length;
            for (const item of list) {
              const rawName = fields.name ? walkPath(item, fields.name) : null;
              const currency = fields.currency ? walkPath(item, fields.currency) : null;
              const price = fields.price ? formatPrice(walkPath(item, fields.price), currency) : null;
              const sale_price = fields.sale_price
                ? formatPrice(walkPath(item, fields.sale_price), currency)
                : null;
              const image = fields.image ? walkPath(item, fields.image) : null;
              pushCandidate(rawName, { cleanup, image: image || null, price, sale_price });
            }
          }
        }
      } else if (profile.page_type === 'product' && !profile.card_selector) {
        strategy = 'product';
        const bggSel = profile.bgg_id_selector || profile.product_overlay?.bgg_link_selector || null;
        let nameEl = profile.primary_selector ? rootDoc.querySelector?.(profile.primary_selector) : null;
        let rawName = nameEl?.textContent?.trim() || '';
        if (!rawName && profile.selector) {
          nameEl = rootDoc.querySelector?.(profile.selector);
          rawName = nameEl?.textContent?.trim() || '';
        }
        if (!rawName && profile.product_overlay?.title_fallbacks) {
          rawName = extractFallbackTitle(rootDoc, profile.product_overlay.title_fallbacks);
        }
        if (rawName) titleMatchesCount = 1;
        const bgg_id = extractBggId(rootDoc, rootDoc, bggSel);
        const pdpMeta = extractPdpMetadata(rootDoc, pageUrl);
        const external_id = extractExternalId(pageUrl, nameEl, profile);
        const is_accessory = isAccessoryCategory(rootDoc, rootDoc, profile, true, hostname);
        const is_bundle = detectIsBundle(rawName, hostname);
        if ((is_accessory || is_boardgame_category === false) && filterAccessories) {
          excludedAccessories += 1;
        } else if (rawName) {
          const is_expansion = detectIsExpansion(rawName, rootDoc, rootDoc, profile, true);
          pushCandidate(rawName, {
            bgg_id,
            ...pdpMeta,
            external_id,
            product_url: /^https?:\/\//i.test(pageUrl) ? pageUrl : null,
            is_expansion,
            is_bundle,
            is_boardgame_category,
            ...(is_accessory ? { is_accessory: true } : {}),
            is_primary: true,
            ...(includeElements ? { element: nameEl || null, titleElement: nameEl || null } : {}),
          });
        }
      } else if (profile.card_selector) {
        strategy = 'cards';
        const cards = [...(rootDoc.querySelectorAll?.(profile.card_selector) || [])];
        cardsCount = cards.length;
        const imgSel = profile.image_selector || 'img';
        const bggSel = profile.bgg_id_selector || profile.product_overlay?.bgg_link_selector || null;
        const isPdp = Boolean(profile.product_overlay || profile.page_type === 'product');
        const pdpMeta = isPdp ? extractPdpMetadata(rootDoc, pageUrl) : null;

        const isAmazonSearch =
          isAmazonContext(hostname, profile) &&
          profile.page_type === 'catalog' &&
          String(profile.card_selector || '').includes('s-search-result');

        for (const card of cards) {
          if (profile.domain === 'philibertnet.com' && isPhilibertAccessory(card)) {
            excludedAccessories += 1;
            continue;
          }
          if (isAmazonSearch && isInvalidOrSponsoredAmazonCard(card)) {
            continue;
          }
          const cardIsNonGame = isAmazonSearch && hasNonGameAmazonFormat(card);
          if (cardIsNonGame && filterAccessories) {
            excludedAccessories += 1;
            continue;
          }
          const is_accessory = isAccessoryCategory(card, rootDoc, profile, isPdp, hostname);
          if (is_accessory && filterAccessories) {
            excludedAccessories += 1;
            continue;
          }
          const nameEl = profile.selector ? card.querySelector?.(profile.selector) : null;
          let rawName = nameEl ? nameEl.textContent : null;
          if ((!rawName || !rawName.trim()) && Array.isArray(profile.product_overlay?.title_fallbacks)) {
            rawName = extractFallbackTitle(rootDoc, profile.product_overlay.title_fallbacks);
          }
          if (rawName && rawName.trim()) titleMatchesCount += 1;

          const imgRoot = profile.image_in_previous_sibling ? card.previousElementSibling : card;
          const imgEl = profile.image_selector && imgRoot
            ? imgRoot.querySelector?.(profile.image_selector)
            : requireImage && imgRoot
              ? imgRoot.querySelector?.(imgSel)
              : null;
          const image = getImageUrl(imgEl);
          if (requireImage && !image) continue;

          const priceEl = profile.price_selector ? card.querySelector?.(profile.price_selector) : null;
          const priceText = priceEl ? priceEl.textContent.trim() : null;
          const price = cleanGameTitle(priceText, profile.price_cleanup);

          const salePriceEl = profile.sale_price_selector
            ? card.querySelector?.(profile.sale_price_selector)
            : null;
          const sale_price = salePriceEl ? salePriceEl.textContent.trim() : null;

          const cardUrl = resolveCardProductUrl(card, nameEl, baseUrl, profile);
          const bgg_id = extractBggId(card, rootDoc, bggSel);
          const external_id = isPdp
            ? extractExternalId(pageUrl, nameEl || card, profile) ||
              extractExternalId(cardUrl, card, profile)
            : extractExternalId(cardUrl, card, profile);
          let gtins = pdpMeta ? pdpMeta.gtins : [];
          if (!pdpMeta && profile.domain === 'philibertnet.com' && cardUrl) {
            const urlGtin = extractGtinFromUrl(cardUrl);
            if (urlGtin) gtins = [urlGtin];
          }
          const gtin = gtins[0] || null;
          const is_expansion = detectIsExpansion(rawName, card, rootDoc, profile, isPdp);
          const is_bundle = detectIsBundle(rawName, hostname);

          if (includeLinks) {
            recordLink(nameEl, baseUrl, linkSet);
            recordLink(card, baseUrl, linkSet);
          }

          pushCandidate(rawName, {
            image,
            price,
            sale_price,
            bgg_id,
            ...(pdpMeta || {}),
            gtin,
            gtins,
            external_id,
            product_url: (isPdp && /^https?:\/\//i.test(pageUrl) ? pageUrl : cardUrl) || null,
            is_expansion,
            is_bundle,
            is_boardgame_category: cardIsNonGame ? false : is_boardgame_category,
            ...(is_accessory ? { is_accessory: true } : {}),
            is_primary: isPdp,
            ...(includeElements
              ? { element: card, titleElement: nameEl, imageElement: imgEl || null }
              : {}),
          });
        }
      } else if (profile.selector) {
        strategy = 'flat';
        const elements = [...(rootDoc.querySelectorAll?.(profile.selector) || [])];
        titleMatchesCount = elements.length;
        for (const el of elements) {
          if (includeLinks) recordLink(el, baseUrl, linkSet);
          pushCandidate(el.textContent, {
            product_url: resolveCardProductUrl(null, el, baseUrl, profile) || null,
            is_expansion: detectIsExpansion(el.textContent, el, rootDoc, profile, false),
            ...(includeElements ? { element: el, titleElement: el } : {}),
          });
        }
      } else {
        warnings.push(`Profile "${profile.name}" missing selector`);
      }

      if (includeLinks && linkSet && linkSet.size < 25) {
        for (const a of rootDoc.querySelectorAll?.('a[href]') || []) {
          recordLink(a, baseUrl, linkSet);
          if (linkSet.size >= 150) break;
        }
      }
    } catch (err) {
      warnings.push(`Extraction error: ${err?.message || String(err)}`);
    }

    return {
      profile,
      items,
      count: items.length,
      excludedAccessories,
      links: linkSet ? [...linkSet] : [],
      stats: {
        strategy,
        cards: cardsCount,
        titleMatches: titleMatchesCount,
        rawCount,
      },
      warnings,
    };
  }

  function countItems(rootDoc, url, profilesOrProfile, options = {}) {
    const profile = resolveProfileArg(profilesOrProfile, url, options);
    if (!rootDoc || !profile) return 0;

    try {
      if (profile.data_source === 'next_data') {
        const itemsPath = profile.next_data?.items_path;
        if (!itemsPath) return 0;
        const paths = Array.isArray(itemsPath) ? itemsPath : [itemsPath];
        const data = resolveNextDataState(rootDoc, paths);
        if (!data) return 0;
        let total = 0;
        for (const p of paths) {
          const items = walkPath(data, p);
          if (Array.isArray(items)) total += items.length;
        }
        return total;
      }

      if (profile.domain === 'philibertnet.com') {
        return extractPage(rootDoc, url, profile, { filterAccessories: false }).count;
      }

      const selector = profile.card_selector || profile.selector;
      if (!selector) return 0;
      return rootDoc.querySelectorAll?.(selector)?.length || 0;
    } catch {
      return 0;
    }
  }

  const ProfileEngine = {
    // Primary entry points
    extractPage,
    matchProfile,
    deriveManifestDomains,
    countItems,

    // String & retail normalization
    cleanTitle,
    buildTitleVariants,
    detectIsExpansion,
    detectIsBundle,
    detectIsBoardgameCategory,
    normalizeName,
    normalizeExactTitle,
    cleanGameTitle,

    // Structured metadata & low-level helpers
    normalizeGtin14,
    normalizeGtinsList,
    extractExternalId,
    extractGtinFromUrl,
    extractGtinsFromDoc,
    extractGtinFromDoc,
    collectPrimaryProductJsonLd,
    collectSingleProductJsonLd,
    extractDesignerFromDoc,
    extractPublisherFromDoc,
    extractBylineBrand,
    extractSkuFromDoc,
    extractPlayerRangeFromDoc,
    extractJsonLdTitle,
    philibertProduct,
    walkPath,
    findReactReduxState,
  };

  global.ProfileEngine = ProfileEngine;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = ProfileEngine;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
