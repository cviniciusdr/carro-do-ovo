(function () {
  'use strict';

  let overlay = null;
  let lastFocused = null;

  const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

  function focusables(root) {
    return Array.from(root.querySelectorAll(FOCUSABLE)).filter((el) => !el.disabled && el.offsetParent !== null);
  }

  function confirm({ title = 'Confirmar', message = '', confirmLabel = 'Confirmar', danger = false, details = '' } = {}) {
    return new Promise((resolve) => {
      lastFocused = document.activeElement;

      const ov = document.createElement('div');
      ov.className = 'ui-dialog-overlay';
      const dlg = document.createElement('div');
      dlg.className = 'ui-dialog';
      dlg.setAttribute('role', 'alertdialog');
      dlg.setAttribute('aria-modal', 'true');
      dlg.setAttribute('aria-label', title);

      const h = document.createElement('h2');
      h.textContent = title;
      dlg.appendChild(h);

      const p = document.createElement('p');
      p.textContent = message;
      dlg.appendChild(p);

      if (details) {
        const d = document.createElement('p');
        d.className = 'ui-dialog-details';
        d.textContent = details;
        dlg.appendChild(d);
      }

      const actions = document.createElement('div');
      actions.className = 'ui-dialog-actions';

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.textContent = 'Cancelar';

      const okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.textContent = confirmLabel;
      okBtn.classList.add(danger ? 'ui-dialog-danger' : 'ui-dialog-confirm');

      actions.appendChild(cancelBtn);
      actions.appendChild(okBtn);
      dlg.appendChild(actions);
      ov.appendChild(dlg);
      document.body.appendChild(ov);
      overlay = ov;

      function done(result) {
        document.removeEventListener('keydown', onKey, true);
        ov.remove();
        if (overlay === ov) overlay = null;
        if (lastFocused && typeof lastFocused.focus === 'function') lastFocused.focus();
        resolve(result);
      }

      function onKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); return; }
        if (e.key === 'Tab') {
          const items = focusables(dlg);
          if (!items.length) return;
          const first = items[0];
          const last = items[items.length - 1];
          if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
          else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        }
      }
      document.addEventListener('keydown', onKey, true);
      ov.addEventListener('mousedown', (e) => { if (e.target === ov) done(false); });

      cancelBtn.addEventListener('click', () => done(false));
      okBtn.addEventListener('click', () => done(true));

      setTimeout(() => (danger ? cancelBtn : okBtn).focus(), 0);
    });
  }

  function prompt({ title = 'Informar valor', message = '', defaultValue = '', placeholder = '', confirmLabel = 'OK' } = {}) {
    return new Promise((resolve) => {
      lastFocused = document.activeElement;
      const ov = document.createElement('div');
      ov.className = 'ui-dialog-overlay';
      const dlg = document.createElement('div');
      dlg.className = 'ui-dialog';
      dlg.setAttribute('role', 'dialog');
      dlg.setAttribute('aria-modal', 'true');
      dlg.setAttribute('aria-label', title);

      const h = document.createElement('h2');
      h.textContent = title;
      dlg.appendChild(h);

      if (message) {
        const p = document.createElement('p');
        p.textContent = message;
        dlg.appendChild(p);
      }

      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'ui-dialog-input';
      input.value = String(defaultValue ?? '');
      if (placeholder) input.placeholder = placeholder;
      dlg.appendChild(input);

      const actions = document.createElement('div');
      actions.className = 'ui-dialog-actions';

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.textContent = 'Cancelar';

      const okBtn = document.createElement('button');
      okBtn.type = 'button';
      okBtn.textContent = confirmLabel;
      okBtn.classList.add('ui-dialog-confirm');

      actions.appendChild(cancelBtn);
      actions.appendChild(okBtn);
      dlg.appendChild(actions);
      ov.appendChild(dlg);
      document.body.appendChild(ov);
      overlay = ov;

      function done(val) {
        document.removeEventListener('keydown', onKey, true);
        ov.remove();
        if (overlay === ov) overlay = null;
        if (lastFocused && typeof lastFocused.focus === 'function') lastFocused.focus();
        resolve(val);
      }

      function onKey(e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(null); return; }
        if (e.key === 'Enter' && document.activeElement === input) { e.preventDefault(); done(input.value); return; }
        if (e.key === 'Tab') {
          const items = focusables(dlg);
          if (!items.length) return;
          const first = items[0];
          const last = items[items.length - 1];
          if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
          else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        }
      }
      document.addEventListener('keydown', onKey, true);
      ov.addEventListener('mousedown', (e) => { if (e.target === ov) done(null); });
      cancelBtn.addEventListener('click', () => done(null));
      okBtn.addEventListener('click', () => done(input.value));
      setTimeout(() => { input.focus(); input.select(); }, 0);
    });
  }

  window.CDO = window.CDO || {};
  window.CDO.dialog = { confirm, prompt };
})();
