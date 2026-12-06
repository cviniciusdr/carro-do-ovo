'use strict';

const { escapeHtml } = require('../renderer/lib/escape');

// HTML único, offline e sem JS. `secrets` são valores que nunca podem aparecer.
function toHtml(results, { target = '', startedAt = '', durationMs = 0, profileName = null, seed = null, secrets = [] } = {}) {
  const sorted = [...secrets].filter(Boolean).sort((a, b) => b.length - a.length);
  const text = (value) => {
    let out = String(value ?? '');
    for (const s of sorted) out = out.split(s).join('••••').split(encodeURIComponent(s)).join('••••');
    return escapeHtml(out);
  };
  const passed = results.filter((r) => r.ok).length;
  const rows = results
    .map((r) => {
      const failed = (r.assertions || []).filter((a) => !a.passed);
      const error = r.error ? (typeof r.error === 'string' ? r.error : r.error.message || r.error.code) : '';
      const details =
        r.ok || (!failed.length && !error)
          ? ''
          : `<details><summary>Detalhes</summary><ul>${failed
              .map((a) => `<li><code>${text(`${a.source} ${a.operator} ${a.target}`)}</code> → ${text(a.actual)}</li>`)
              .join('')}${error ? `<li>${text(error)}</li>` : ''}</ul></details>`;
      return `<tr><td>${text(r.iteration || '')}</td><td>${text(r.method)}</td><td>${text(r.name)}<br><code>${text(r.url)}</code></td><td>${text(r.status)}</td><td>${text(r.timeMs ?? '')}</td><td>${text(r.sizeBytes ?? '')}</td><td class="${r.ok ? 'ok' : 'fail'}">${r.ok ? 'Aprovada' : 'Falhou'}${details}</td></tr>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Relatório — ${text(target)}</title>
<style>
body{font-family:system-ui,-apple-system,Segoe UI,sans-serif;margin:32px;color:#1f2937;background:#fff}
table{border-collapse:collapse;width:100%;font-size:14px}
th,td{border:1px solid #e5e7eb;padding:8px;text-align:left;vertical-align:top}
code{font-family:ui-monospace,Menlo,monospace;font-size:12px;word-break:break-all}
.ok{color:#15803d}.fail{color:#b91c1c}
@media (prefers-color-scheme:dark){body{background:#111827;color:#e5e7eb}th,td{border-color:#374151}.ok{color:#4ade80}.fail{color:#f87171}}
</style>
</head>
<body>
<h1>${text(target)}</h1>
<p>${passed}/${results.length} aprovadas · ${text(startedAt)} · ${text(durationMs)} ms${profileName ? ` · Profile ${text(profileName)}` : ''}${seed !== null && seed !== undefined ? ` · Seed ${text(seed)}` : ''}</p>
<table>
<thead><tr><th>#</th><th>Método</th><th>Request</th><th>Status</th><th>ms</th><th>Bytes</th><th>Resultado</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>
</body>
</html>
`;
}

module.exports = { toHtml };
