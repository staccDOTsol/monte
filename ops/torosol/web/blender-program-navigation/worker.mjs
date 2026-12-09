export const manifest = {
  cluster: 'mainnet-beta',
  programs: {
    vaults: '8gyrzcYivmXj4itFgTTbXbdnusVUQRQ6AyqhQvqo8XXQ',
    binary: '55U6wiXKCSjh8YzN1hmcaag2cEmRKW7NXGVpC15dKwen',
    venue: '9ENg28pf5XrzQb9syLZyb9VWmUT4widnNyR3aaCN43k7',
    poolRouter: 'CT4ZVhiZuqjRQLofof7yU78JFT6KeBSoDT8uc8eWYkua',
    tranches: '2U8HmKHiKFHrB6vxt2t81fkbH5PwRnkKzp6oy4krFW9R',
  },
  programStatus: {
    vaults: 'retired',
    binary: 'deployed',
    venue: 'retired',
    poolRouter: 'deployed',
    tranches: 'deployed',
  },
  links: {
    blender: 'https://torosol.fun/blender/',
    aichat: 'https://aichat.fyi/',
    surebets: 'https://surebets.fun/',
  },
};
export const manifestPath = '/.well-known/blender-programs.json';
const labels = { vaults: 'Vaults', binary: 'Binary', venue: 'Venue', poolRouter: 'Pool Router', tranches: 'Tranches' };
const uiGuard = String.raw`
(function () {
  'use strict';
  var legacyProducts = ['Vault', 'Leveraged pool', 'Lending bank'];
  function retiredForm(form) {
    if (!(form instanceof HTMLFormElement)) return false;
    if (form.closest('.trade-ticket-wrap') || form.closest('#credit-markets')) return true;
    var pane = form.closest('.bmx-ticket-col-inner');
    var label = pane && pane.querySelector('.bmx-pane-meta');
    var role = label && label.textContent.trim();
    if (role === 'Tokenized vault' || (role && role.startsWith('Spot AMM ·'))) return true;
    var product = form.querySelector('select[aria-label="Product"]');
    var section = form.closest('section.hero-card');
    var heading = section && section.querySelector('.hero-title');
    return !!(product && heading && heading.textContent.trim() === 'Launch a blend' && legacyProducts.includes(product.value));
  }
  function retiredButton(button) {
    if (!(button instanceof HTMLButtonElement)) return false;
    if (button.type === 'submit' && retiredForm(button.form)) return true;
    var label = button.textContent.trim();
    return !!(button.closest('#credit-markets') && (label === 'Freeze new borrowing' || label === 'Enable new borrowing'));
  }
  function update() {
    for (var button of document.querySelectorAll('button')) {
      var retired = retiredButton(button);
      if (retired !== button.hasAttribute('data-blender-retired-control')) {
        button.toggleAttribute('data-blender-retired-control', retired);
      }
    }
  }
  function cancel(e) { e.preventDefault(); e.stopImmediatePropagation(); }
  document.addEventListener('submit', function(e) { if (retiredForm(e.target)) cancel(e); }, true);
  document.addEventListener('click', function(e) { var b = e.target instanceof Element && e.target.closest('button'); if (b && retiredButton(b)) cancel(e); }, true);
  document.addEventListener('change', function() { queueMicrotask(update); }, true);
  new MutationObserver(update).observe(document.body, { childList: true, subtree: true, characterData: true });
  update();
})();
`;
const footer = '<style>[data-blender-retired-control]{display:none!important}</style><script>' + uiGuard + '</script><footer id="blender-program-navigation"><p><a href="/">toroSOL</a> · <a href="https://aichat.fyi/">AI Chat</a> · <a href="https://surebets.fun/">Surebets</a></p><p><strong>Legacy Vaults and Venue programs are retired.</strong> Do not submit transactions through the old Vaults or Venue controls. Binary, Pool Router and Tranches have deployed programs; this does not establish that every workflow is operational.</p><details><summary>Blender mainnet programs</summary><ul>' + Object.entries(manifest.programs).map(([role, id]) => '<li><a href="https://explorer.solana.com/address/' + id + '">' + labels[role] + '</a> (' + manifest.programStatus[role] + ')</li>').join('') + '</ul><a href="' + manifestPath + '">Program IDs (JSON)</a></details></footer>';
export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.hostname !== 'torosol.fun' || !['GET', 'HEAD'].includes(request.method)) return fetch(request);
    if (url.pathname === manifestPath) {
      return new Response(request.method === 'GET' ? JSON.stringify(manifest, null, 2) + '\n' : null, {
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'Access-Control-Allow-Origin': '*' },
      });
    }
    const response = await fetch(request);
    if (request.method !== 'GET' || !url.pathname.startsWith('/blender/') || response.status !== 200 || !(response.headers.get('Content-Type') || '').includes('text/html')) return response;
    return new HTMLRewriter().on('body', { element(body) { body.prepend(footer, { html: true }); } }).transform(response);
  },
};

