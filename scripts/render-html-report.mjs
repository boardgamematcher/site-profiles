/**
 * Self-contained Proto A HTML report renderer for check-live-shops.mjs (--html-out).
 * Produces a standalone, offline-ready HTML sheet with KPI cards, country/status
 * filters, instant search, fixture transparency badges, and clickable misses drill-down.
 */

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeJsonForScript(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Render a Proto A standalone HTML report from a coverage report object
 * (as returned by buildCoverageReport in check-live-shops.mjs).
 */
export function formatHtmlReport(report) {
  const ranAt = String(report?.ran_at || new Date().toISOString());
  const dateLabel = ranAt.slice(0, 16).replace('T', ' ') + ' UTC';
  const shortCommit = report?.source_commit ? String(report.source_commit).slice(0, 8) : 'local';
  const entries = Array.isArray(report?.entries) ? report.entries : [];

  const regions = [...new Set(entries.map((e) => e.region || 'GLOBAL'))].sort();
  const payloadJson = safeJsonForScript({
    ran_at: ranAt,
    source_commit: shortCommit,
    summary: report?.summary || {},
    entries,
  });

  const regionPillsHtml = regions
    .map(
      (r) =>
        `<button class="pill" data-country="${escapeHtml(r)}">${escapeHtml(r)}</button>`
    )
    .join('\n          ');

  return `<!doctype html>
<html lang="fr">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Companion — Reconnaissance boutiques (${escapeHtml(dateLabel)})</title>
  <style>
    :root {
      --bg: #0e1114;
      --surface: #14181c;
      --surface-2: #1b2028;
      --border: rgba(255, 255, 255, 0.10);
      --ink: #e5e9ed;
      --muted: #8b9bad;
      --amber: #f5a623;
      --amber-soft: rgba(245, 166, 35, 0.14);
      --green: #22c55e;
      --green-soft: rgba(34, 197, 94, 0.14);
      --blue: #60a5fa;
      --blue-soft: rgba(96, 165, 250, 0.14);
      --red: #f87171;
      --red-soft: rgba(248, 113, 113, 0.14);
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--ink);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-size: 14px;
      line-height: 1.5;
    }
    .wrap { max-width: 1240px; margin: 0 auto; padding: 24px 18px 56px; }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 18px 20px;
    }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
      gap: 12px;
      margin: 16px 0 18px;
    }
    .kpi {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 14px 16px;
    }
    .kpi-label { font-size: 12px; color: var(--muted); font-weight: 600; }
    .kpi-val { font-size: 26px; font-weight: 800; margin-top: 4px; font-variant-numeric: tabular-nums; }
    .kpi-sub { font-size: 12px; color: var(--muted); margin-top: 4px; }
    .filters {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 14px;
    }
    .pill-row { display: flex; flex-wrap: wrap; gap: 6px; }
    .pill {
      background: var(--surface-2);
      border: 1px solid var(--border);
      color: var(--muted);
      border-radius: 999px;
      padding: 5px 12px;
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
    }
    .pill.active {
      background: var(--amber-soft);
      border-color: var(--amber);
      color: var(--amber);
    }
    .search {
      background: var(--surface-2);
      border: 1px solid var(--border);
      color: var(--ink);
      border-radius: 8px;
      padding: 6px 12px;
      font-size: 13px;
      min-width: 220px;
      outline: none;
    }
    .search:focus { border-color: var(--amber); }
    .table-wrap {
      overflow-x: auto;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
    }
    table { width: 100%; border-collapse: collapse; min-width: 860px; font-variant-numeric: tabular-nums; }
    th {
      text-align: left;
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--muted);
      background: var(--surface-2);
      padding: 10px 12px;
      border-bottom: 1px solid var(--border);
      white-space: nowrap;
    }
    td {
      padding: 10px 12px;
      border-bottom: 1px solid var(--border);
      vertical-align: middle;
    }
    tr:last-child td { border-bottom: none; }
    tr.data-row:hover td { background: rgba(255, 255, 255, 0.025); }
    tr.miss-row { background: rgba(245, 166, 35, 0.05); }
    .badge {
      display: inline-block;
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 11.5px;
      font-weight: 700;
      white-space: nowrap;
    }
    .b-ok { background: var(--green-soft); color: var(--green); }
    .b-warn { background: var(--amber-soft); color: var(--amber); }
    .b-low { background: var(--red-soft); color: var(--red); }
    .b-waf { background: var(--blue-soft); color: var(--blue); }
    .b-muted { background: var(--surface-2); color: var(--muted); border: 1px solid var(--border); }
    .bar-bg {
      width: 78px;
      height: 6px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.08);
      overflow: hidden;
      display: inline-block;
      vertical-align: middle;
      margin-right: 8px;
    }
    .bar-fill { height: 100%; border-radius: 999px; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 12px; color: var(--muted); }
    .miss-chip {
      display: inline-block;
      background: var(--surface-2);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 2px 7px;
      font-size: 11.5px;
      margin: 2px 4px 2px 0;
      color: var(--ink);
    }
    a.shop-link { color: var(--ink); text-decoration: none; }
    a.shop-link:hover { color: var(--amber); text-decoration: underline; }
  </style>
</head>
<body>
  <div class="wrap">
    <header class="card">
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px;align-items:flex-start;">
        <div>
          <div style="font-size:11.5px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:var(--amber);">BoardGameMatcher Companion · site-profiles</div>
          <h1 style="margin:4px 0 6px;font-size:21px;font-weight:800;">Reconnaissance Boutiques — Rapport du ${escapeHtml(dateLabel)}</h1>
          <p style="margin:0;color:var(--muted);max-width:780px;font-size:13.5px;">
            Mesure quotidienne du pourcentage de jeux reconnus sur chaque boutique afin de repérer immédiatement les chutes, les blocages WAF et les titres manqués à corriger.
          </p>
        </div>
        <div style="text-align:right;font-size:12px;color:var(--muted);">
          <div><strong>Cible :</strong> &ge; 90 % par boutique</div>
          <div><strong>Commit :</strong> <span class="mono">${escapeHtml(shortCommit)}</span></div>
          <div><strong>Clique sur une ligne</strong> pour déplier les <span class="mono">misses</span></div>
        </div>
      </div>
    </header>

    <section class="kpi-grid" id="kpis"></section>

    <section class="card" style="padding:14px 16px;">
      <div class="filters">
        <div class="pill-row" id="countryFilters">
          <button class="pill active" data-country="ALL">Tous pays</button>
          ${regionPillsHtml}
        </div>
        <div class="pill-row" id="statusFilters">
          <button class="pill active" data-status="ALL">Tous statuts</button>
          <button class="pill" data-status="ok">&ge; 90 %</button>
          <button class="pill" data-status="warn">70–89 %</button>
          <button class="pill" data-status="low">&lt; 70 %</button>
          <button class="pill" data-status="fixture">Fixture WAF</button>
          <button class="pill" data-status="blocked">WAF sans fixture</button>
        </div>
        <input id="searchInput" class="search" type="search" placeholder="Filtrer boutique, domaine, titre manqué..." />
      </div>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Pays</th>
              <th>Boutique</th>
              <th>Type</th>
              <th>Taux reco</th>
              <th>Échantillon</th>
              <th>Statut</th>
              <th>Misses</th>
            </tr>
          </thead>
          <tbody id="rowsBody"></tbody>
        </table>
      </div>
      <div id="emptyNote" style="display:none;padding:18px;text-align:center;color:var(--muted);">Aucune ligne ne correspond aux filtres.</div>
    </section>
  </div>

  <script>
    const REPORT = ${payloadJson};
    const ENTRIES = REPORT.entries || [];
    let activeCountry = 'ALL';
    let activeStatus = 'ALL';
    let query = '';

    function esc(s) {
      return String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function pctColor(p) {
      if (p === null || p === undefined) return 'var(--blue)';
      if (p >= 90) return 'var(--green)';
      if (p >= 70) return 'var(--amber)';
      return 'var(--red)';
    }

    function fmtPct(p) {
      return p === null || p === undefined ? '—' : Number(p).toFixed(1).replace('.', ',') + ' %';
    }

    function pageTypeLabel(t) {
      return ({ homepage: 'Accueil (HP)', catalog: 'Catalogue', promos: 'Promos', product: 'Fiche jeu (PDP)' })[t] || t;
    }

    function renderKpis() {
      const scored = ENTRIES.filter(e => e.discovery_pct !== null && e.discovery_pct !== undefined);
      const ge90 = scored.filter(e => e.discovery_pct >= 90).length;
      const mid = scored.filter(e => e.discovery_pct >= 70 && e.discovery_pct < 90).length;
      const low = scored.filter(e => e.discovery_pct < 70).length;
      const fixtureCount = ENTRIES.filter(e => e.sample_source === 'fixture').length;
      const blockedOnly = ENTRIES.filter(e => e.status === 'BLOCKED' && e.sample_source !== 'fixture').length;
      const overall = REPORT.summary && REPORT.summary.overall_discovery_pct !== null && REPORT.summary.overall_discovery_pct !== undefined
        ? fmtPct(REPORT.summary.overall_discovery_pct)
        : '—';

      document.getElementById('kpis').innerHTML = \`
        <div class="kpi">
          <div class="kpi-label">Global reconnu</div>
          <div class="kpi-val">\${overall}</div>
          <div class="kpi-sub">\${REPORT.summary?.matched_count ?? 0} / \${REPORT.summary?.candidate_count ?? 0} jeux · \${ENTRIES.length} checks</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">&ge; 90 % (Cible atteinte)</div>
          <div class="kpi-val" style="color:var(--green);">\${ge90}</div>
          <div class="kpi-sub">Surfaces au-dessus du seuil</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">70–89 % (En progrès)</div>
          <div class="kpi-val" style="color:var(--amber);">\${mid}</div>
          <div class="kpi-sub">Proches de la cible</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">&lt; 70 % (À renforcer)</div>
          <div class="kpi-val" style="color:var(--red);">\${low}</div>
          <div class="kpi-sub">Priorités alias / filtres</div>
        </div>
        <div class="kpi">
          <div class="kpi-label">WAF / Fixtures</div>
          <div class="kpi-val" style="color:var(--blue);">\${fixtureCount} / \${fixtureCount + blockedOnly}</div>
          <div class="kpi-sub">\${fixtureCount} rejouées sur fixture · \${blockedOnly} sans fixture</div>
        </div>
      \`;
    }

    function statusBadges(e) {
      const parts = [];
      if (e.status === 'BROKEN') {
        parts.push('<span class="badge b-low">BROKEN</span>');
      } else if (e.discovery_pct !== null && e.discovery_pct !== undefined) {
        if (e.discovery_pct >= 90) parts.push('<span class="badge b-ok">&ge; 90 %</span>');
        else if (e.discovery_pct >= 70) parts.push('<span class="badge b-warn">70–89 %</span>');
        else parts.push('<span class="badge b-low">&lt; 70 %</span>');
      } else {
        parts.push('<span class="badge b-waf">Bloqué WAF</span>');
      }
      if (e.sample_source === 'fixture') {
        parts.push(' <span class="badge b-waf" title="Live bloqué WAF — rejoué sur fixture HTML datée">fixture</span>');
      }
      if (e.is_public === false) {
        parts.push(' <span class="badge b-muted">extract-only</span>');
      }
      return parts.join('');
    }

    function renderRows() {
      const q = query.trim().toLowerCase();
      const filtered = ENTRIES.filter(e => {
        if (activeCountry !== 'ALL' && (e.region || 'GLOBAL') !== activeCountry) return false;
        if (activeStatus === 'ok' && !(e.discovery_pct !== null && e.discovery_pct >= 90)) return false;
        if (activeStatus === 'warn' && !(e.discovery_pct !== null && e.discovery_pct >= 70 && e.discovery_pct < 90)) return false;
        if (activeStatus === 'low' && !(e.discovery_pct !== null && e.discovery_pct < 70)) return false;
        if (activeStatus === 'fixture' && e.sample_source !== 'fixture') return false;
        if (activeStatus === 'blocked' && !(e.status === 'BLOCKED' && e.sample_source !== 'fixture')) return false;
        if (q) {
          const hay = [
            e.region, e.shop_name, e.domain, e.page_type, e.status, e.sample_source,
            ...(Array.isArray(e.misses) ? e.misses : [])
          ].join(' ').toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      const tbody = document.getElementById('rowsBody');
      const empty = document.getElementById('emptyNote');
      tbody.innerHTML = '';
      if (!filtered.length) {
        empty.style.display = 'block';
        return;
      }
      empty.style.display = 'none';

      filtered.forEach(e => {
        const misses = Array.isArray(e.misses) ? e.misses : [];
        const hasDetail = misses.length > 0 || Boolean(e.error_detail);
        const tr = document.createElement('tr');
        tr.className = 'data-row';
        tr.style.cursor = hasDetail ? 'pointer' : 'default';

        const pctCell = e.discovery_pct !== null && e.discovery_pct !== undefined
          ? \`<span class="bar-bg"><span class="bar-fill" style="width:\${Math.min(100, e.discovery_pct)}%;background:\${pctColor(e.discovery_pct)};"></span></span><strong>\${fmtPct(e.discovery_pct)}</strong>\`
          : '<span class="mono">—</span>';
        const sampleText = e.candidate_count > 0
          ? \`\${e.matched_count} / \${e.candidate_count}\${e.excluded_accessories > 0 ? \` <span class="mono">(-\${e.excluded_accessories} acc)</span>\` : ''}\`
          : '<span class="mono">0</span>';
        const missText = misses.length > 0
          ? \`<span style="color:var(--amber);font-weight:700;font-size:12px;">\${misses.length} détail ▾</span>\`
          : e.error_detail
            ? '<span style="color:var(--blue);font-size:12px;">info ▾</span>'
            : '<span class="mono">0</span>';

        tr.innerHTML = \`
          <td><strong>\${esc(e.region || 'GLOBAL')}</strong></td>
          <td>
            <a class="shop-link" href="\${esc(e.url)}" target="_blank" rel="noopener noreferrer"><strong>\${esc(e.shop_name)}</strong></a>
            <div class="mono">\${esc(e.domain)}</div>
          </td>
          <td>\${esc(pageTypeLabel(e.page_type))}</td>
          <td style="white-space:nowrap;">\${pctCell}</td>
          <td>\${sampleText}</td>
          <td>\${statusBadges(e)}</td>
          <td>\${missText}</td>
        \`;
        tbody.appendChild(tr);

        if (hasDetail) {
          const mtr = document.createElement('tr');
          mtr.className = 'miss-row';
          mtr.style.display = 'none';
          const detailParts = [];
          if (misses.length) {
            detailParts.push(\`<div><span class="mono" style="margin-right:8px;">Non reconnus (\${misses.length}) :</span>\${misses.map(m => \`<span class="miss-chip">\${esc(m)}</span>\`).join('')}</div>\`);
          }
          if (e.error_detail) {
            detailParts.push(\`<div class="mono" style="margin-top:4px;">Détail : \${esc(e.error_detail)}</div>\`);
          }
          mtr.innerHTML = \`<td colspan="7">\${detailParts.join('')}</td>\`;
          tbody.appendChild(mtr);
          tr.addEventListener('click', (ev) => {
            if (ev.target.closest('a')) return;
            mtr.style.display = mtr.style.display === 'none' ? 'table-row' : 'none';
          });
        }
      });
    }

    document.getElementById('countryFilters').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-country]');
      if (!btn) return;
      activeCountry = btn.dataset.country;
      document.querySelectorAll('#countryFilters .pill').forEach(b => b.classList.toggle('active', b === btn));
      renderRows();
    });

    document.getElementById('statusFilters').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-status]');
      if (!btn) return;
      activeStatus = btn.dataset.status;
      document.querySelectorAll('#statusFilters .pill').forEach(b => b.classList.toggle('active', b === btn));
      renderRows();
    });

    document.getElementById('searchInput').addEventListener('input', (e) => {
      query = e.target.value;
      renderRows();
    });

    renderKpis();
    renderRows();
  </script>
</body>
</html>
`;
}
