/*
 * Ponte entre a Auditoria de Injeção e a extensão.
 * A página manda window.postMessage({ para: 'ext-faturas', acao, ... }) e recebe { de: 'ext-faturas', ... }.
 */
(function () {
  var VERSAO = chrome.runtime.getManifest().version;
  document.documentElement.setAttribute('data-ext-faturas', VERSAO);
  window.addEventListener('message', function (e) {
    if (e.source !== window || !e.data || e.data.para !== 'ext-faturas') return;
    var d = Object.assign({}, e.data); delete d.para;
    if (d.acao === 'versao') { window.postMessage({ de: 'ext-faturas', acao: 'versao', versao: VERSAO, pedido: d.pedido }, location.origin); return; }
    try {
      chrome.runtime.sendMessage(d, function (r) {
        var erro = chrome.runtime.lastError ? chrome.runtime.lastError.message : null;
        window.postMessage(Object.assign({ de: 'ext-faturas', pedido: d.pedido }, r || { ok: false, erro: erro || 'sem resposta da extensão' }), location.origin);
      });
    } catch (err) {
      window.postMessage({ de: 'ext-faturas', pedido: d.pedido, ok: false, erro: 'A extensão foi atualizada: recarregue a página (Ctrl+F5).' }, location.origin);
    }
  });
})();
