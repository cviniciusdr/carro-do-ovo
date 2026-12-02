(function () {
  'use strict';

  function renderPerfSparkline() {
    const metaEl = document.getElementById('responseMeta');
    if (!metaEl) return;

    const existing = document.getElementById('perfTrendBadge');
    if (existing) existing.remove();

    const app = window.CDO?.app;
    const perfTrend = window.CDO?.perfTrend;
    const tab = app?.getActiveTab?.();
    if (!tab || !tab.response || !perfTrend) return;

    const validHistory = Array.isArray(tab.history)
      ? tab.history.filter((entry) => entry && entry.status !== 0)
      : [];

    const trend = perfTrend.analyzeHistoryTrend(validHistory, tab.response, { windowSize: 10 });
    if (!trend || !Array.isArray(trend.points) || trend.points.length < 1) return;

    const badge = document.createElement('span');
    badge.id = 'perfTrendBadge';
    badge.className = 'perf-trend-badge';
    badge.style.cssText = 'display:inline-flex; align-items:center; gap:8px; margin-left:8px; vertical-align:middle;';

    const titleText = trend.regressed
      ? `Regressão de latência! Mediana: ${trend.medianMs}ms | P95: ${trend.p95Ms}ms | Δ +${trend.deltaPct}%`
      : `Tendência (últimas ${trend.points.length}): Mediana ${trend.medianMs}ms | P95 ${trend.p95Ms}ms`;

    badge.title = titleText;
    if (trend.regressed) {
      badge.setAttribute('data-regression', 'true');
      badge.style.color = 'var(--status-warn)';
    }

    const svgHtml = perfTrend.renderSparklineSvg(trend.points, {
      width: 68,
      height: 18,
      strokeColor: trend.regressed ? 'var(--status-warn)' : 'currentColor'
    });
    badge.innerHTML = svgHtml;

    const svgEl = badge.querySelector('svg');
    if (svgEl) {
      svgEl.setAttribute('title', titleText);
      const ns = 'http://www.w3.org/2000/svg';
      let titleNode = svgEl.querySelector('title');
      if (!titleNode) {
        titleNode = document.createElementNS(ns, 'title');
        svgEl.insertBefore(titleNode, svgEl.firstChild);
      }
      titleNode.textContent = titleText;
      if (trend.regressed) {
        svgEl.setAttribute('data-regression', 'true');
      }
    }

    if (trend.regressed) {
      const warn = document.createElement('span');
      warn.className = 'perf-regression-label';
      warn.style.cssText = 'font-size:var(--text-2xs); font-weight:600; color:var(--status-warn);';
      warn.textContent = `+${trend.deltaPct}%`;
      badge.appendChild(warn);
    }

    metaEl.appendChild(badge);
  }

  function initPerfBudgetUi() {
    const actionsHost = document.querySelector('#req-tab-tests .tests-col .pane-header .chain-actions');
    if (actionsHost && !document.getElementById('btnAddSlaBudget')) {
      const btn = document.createElement('button');
      btn.id = 'btnAddSlaBudget';
      btn.type = 'button';
      btn.className = 'btn-small';
      btn.textContent = '+ SLA Budget';
      btn.title = 'Adicionar assertions padrão de SLA (timeMs <= 500 e sizeBytes <= 204800)';
      actionsHost.insertBefore(btn, actionsHost.firstChild);

      btn.addEventListener('click', () => {
        const app = window.CDO?.app;
        const tab = app?.getActiveTab?.();
        if (!tab) return;
        tab.assertions = Array.isArray(tab.assertions) ? tab.assertions : [];
        tab.assertions.push(
          { enabled: true, source: 'timeMs', operator: '<=', target: '500' },
          { enabled: true, source: 'sizeBytes', operator: '<=', target: '204800' }
        );
        app.renderAll?.();
        app.saveSessionState?.();
      });
    }

    if (window.CDO?.hookBus) {
      window.CDO.hookBus.on('response:rendered', renderPerfSparkline);
      window.CDO.hookBus.on('tab:activated', renderPerfSparkline);
    }
    renderPerfSparkline();
  }

  if (window.CDO?.hookBus) {
    window.CDO.hookBus.on('app:ready', initPerfBudgetUi);
  } else {
    window.addEventListener('DOMContentLoaded', initPerfBudgetUi);
  }
})();
