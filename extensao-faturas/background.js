/*
 * Lê as faturas de uma instalação no sistema da empresa (SmartBen ou WeGen), usando a aba do sistema que já está logada.
 * Tudo é leitura: a busca de faturas (Buscar Pix), o detalhe de cada fatura e o espelho da conta Cemig.
 */
var SISTEMAS = {
  SMARTBEN: 'https://plataforma.smartben.app.br',
  WEGEN: 'https://plataforma.wegen.app.br'
};

async function abaDoSistema(base) {
  var abas = await chrome.tabs.query({ url: base + '/*' });
  // prefere uma aba que não esteja na tela de login
  abas.sort(function (a, b) { return (/Login/i.test(a.url) ? 1 : 0) - (/Login/i.test(b.url) ? 1 : 0); });
  return abas[0] || null;
}

// confere, para cada empresa, se há aba do sistema aberta e se ela está logada
async function status() {
  var out = {};
  for (var emp in SISTEMAS) {
    var aba = await abaDoSistema(SISTEMAS[emp]);
    if (!aba) { out[emp] = { aba: false, logado: false }; continue; }
    try {
      var r = await chrome.scripting.executeScript({ target: { tabId: aba.id }, world: 'MAIN', func: async function () {
        try { var t = await (await fetch('/Admin/FrmBuscarFaturaPorFiltro.aspx', { credentials: 'include' })).text(); return /ddlTipoBusca/.test(t) && !/type="password"/i.test(t); } catch (e) { return false; }
      } });
      out[emp] = { aba: true, logado: !!(r && r[0] && r[0].result) };
    } catch (e) { out[emp] = { aba: true, logado: false, erro: String(e && e.message || e) }; }
  }
  return out;
}

chrome.runtime.onMessage.addListener(function (msg, sender, responder) {
  if (msg && msg.acao === 'status') { status().then(function (s) { responder({ ok: true, sistemas: s }); }, function (e) { responder({ ok: false, erro: String(e && e.message || e) }); }); return true; }
  if (!msg || msg.acao !== 'faturas') return false;
  (async function () {
    var base = SISTEMAS[String(msg.empresa || '').toUpperCase()];
    if (!base) return responder({ ok: false, erro: 'A extensão ainda não conhece o sistema da ' + msg.empresa + '.' });
    var aba = await abaDoSistema(base);
    if (!aba) return responder({ ok: false, motivo: 'aba', erro: 'Abra o sistema da ' + msg.empresa + ' (' + base.replace('https://', '') + ') numa aba do Chrome e faça login.' });
    try {
      var r = await chrome.scripting.executeScript({ target: { tabId: aba.id }, world: 'MAIN', func: lerFaturas, args: [String(msg.instalacao), msg.paralelo || 6] });
      var v = r && r[0] && r[0].result;
      if (!v) return responder({ ok: false, erro: 'O sistema não respondeu.' });
      responder(v);
    } catch (e) {
      responder({ ok: false, erro: 'Não consegui ler o sistema: ' + (e && e.message || e) });
    }
  })();
  return true; // resposta assíncrona
});

/* Roda dentro da aba do sistema (mesma origem, com o login da pessoa). Não clica em nada: só faz as mesmas leituras da tela. */
async function lerFaturas(instalacao, paralelo) {
  var t0 = Date.now();
  var parser = new DOMParser();
  function html(t) { return parser.parseFromString(t, 'text/html'); }
  function form2fd(d) {
    var f = d.querySelector('form'), fd = new URLSearchParams();
    if (!f) return fd;
    Array.prototype.forEach.call(f.elements, function (e) {
      if (!e.name || ['submit', 'image', 'button', 'file'].indexOf(e.type) >= 0) return;
      if ((e.type === 'checkbox' || e.type === 'radio') && !e.checked) return;
      fd.append(e.name, e.value);
    });
    return fd;
  }
  function num(s) { if (s == null) return null; s = String(s).replace(/[^\d,.\-]/g, ''); if (!s) return null; if (s.indexOf(',') >= 0) s = s.replace(/\./g, '').replace(',', '.'); var n = Number(s); return isNaN(n) ? null : n; }
  function texto(d) { return (d.body ? d.body.textContent : '').replace(/\u00a0/g, ' ').replace(/[ \t\r]+/g, ' ').replace(/\s*\n\s*/g, '\n'); }
  function campo(t, rotulo) { var m = t.match(new RegExp(rotulo + '[^\\n]*\\n(?:R\\$\\s*\\n?)?\\s*(-?[\\d.,]+)')); return m ? num(m[1]) : null; }
  function login(d) { return !!d.querySelector('input[type=password]') || /FrmLogin/i.test(d.querySelector('form') && d.querySelector('form').getAttribute('action') || ''); }

  var U = '/Admin/FrmBuscarFaturaPorFiltro.aspx';
  var r0 = await fetch(U, { credentials: 'include' }), d0 = html(await r0.text());
  if (login(d0) || !d0.getElementById('ContentPlaceHolder1_ddlTipoBusca')) return { ok: false, motivo: 'login', erro: 'O sistema pediu login. Entre no sistema nessa aba e tente de novo.' };
  var fd = form2fd(d0);
  fd.set('ctl00$ContentPlaceHolder1$ddlTipoBusca', 'instalacao');
  fd.set('ctl00$ContentPlaceHolder1$txtFiltroRecebido', instalacao);
  fd.set('ctl00$ContentPlaceHolder1$btnBuscar', 'Buscar');
  var acao0 = (d0.querySelector('form') && d0.querySelector('form').getAttribute('action')) || U;
  var d1 = html(await (await fetch(new URL(acao0, location.origin + '/Admin/'), { method: 'POST', credentials: 'include', body: fd })).text());
  var lista = [];
  Array.prototype.forEach.call(d1.querySelectorAll('tr'), function (tr) {
    var c = tr.cells; if (!c || c.length < 9) return;
    var id = (c[0].textContent || '').trim(); if (!/^\d+$/.test(id)) return;
    var inst = (c[3].textContent || '').replace(/\D/g, '');
    if (inst && inst !== instalacao) return;
    lista.push({ id: id, ref: (c[6].textContent || '').replace(/\s+/g, ' ').trim(), status: (c[7].textContent || '').trim(), valor: num(c[5].textContent) });
  });

  async function detalhe(f) {
    var DU = '/Admin/FrmVisualizarFaturaUnicaDetalhada.aspx?idconta=' + f.id;
    var d = html(await (await fetch(DU, { credentials: 'include' })).text()), t = texto(d);
    if (/Exceção sem tratamento|Server Error/i.test(t)) { f.erro = 'detalhe com erro no sistema'; return f; }
    f.injetada = campo(t, 'Energia Injetada');
    f.adicional = campo(t, 'Energia Adicional');
    f.distribuidora = campo(t, 'Energia Distribuidora');
    f.saldoGeracao = campo(t, 'Saldo Gera');
    var st = t.match(/\n(Quitada|Cancelada|Vencida|Aguardando Pagamento|Zerada|Em Análise)\n/); if (st) f.situacao = st[1];
    // espelho da conta Cemig (consumo total e energia isenta)
    var b = d.querySelector('input[id$="btnEspelhoCemig_0"]');
    if (b) {
      try {
        var fd2 = form2fd(d); fd2.set(b.name, b.value);
        var acao = d.querySelector('form').getAttribute('action') || DU;
        var re = await fetch(new URL(acao, location.origin + '/Admin/'), { method: 'POST', credentials: 'include', body: fd2 });
        var de = html(await re.text()), te = texto(de);
        var mc = te.match(/Consumo KWh\s*\n\s*([\d.,]+)/i); f.consumo = mc ? num(mc[1]) : null;
        var mr = te.match(/Referente a\s*\n\s*([A-Z]{3}\/\d{4})/i); if (mr) f.refCemig = mr[1];
        var ms = te.match(/SALDO ATUAL DE GERAÇÃO:\s*\n?\s*([\d.,]+)/i); if (ms) f.saldoCemig = num(ms[1]);
        var cab = Array.prototype.filter.call(de.querySelectorAll('strong'), function (s) { return s.textContent.trim() === 'Descrição'; })[0];
        if (cab) {
          var cols = Array.prototype.map.call(cab.parentElement.parentElement.children, function (c) {
            return c.innerHTML.replace(/<br\s*\/?>|<\/div>|<\/p>/gi, '\n').replace(/<[^>]+>/g, '').split('\n').map(function (s) { return s.replace(/&nbsp;/g, ' ').trim(); }).filter(Boolean).slice(1);
          });
          var desc = cols[0] || [], qtd = cols[1] || [];
          f.isenta = 0; f.compensadaCemig = 0; f.itens = [];
          desc.forEach(function (ds, i) {
            var q = num(qtd[i]) || 0; f.itens.push([ds, q]);
            if (/isent/i.test(ds)) f.isenta += q;
            if (/compensad/i.test(ds)) f.compensadaCemig += q;
          });
        }
      } catch (e) { f.erroEspelho = String(e && e.message || e); }
    } else f.semEspelho = true;
    return f;
  }

  var fila = lista.slice(), feitas = [];
  async function trabalhador() { while (fila.length) { var f = fila.shift(); try { feitas.push(await detalhe(f)); } catch (e) { f.erro = String(e && e.message || e); feitas.push(f); } } }
  var ts = []; for (var i = 0; i < Math.max(1, Math.min(paralelo || 6, 10)); i++) ts.push(trabalhador());
  await Promise.all(ts);
  return { ok: true, instalacao: instalacao, faturas: feitas, ms: Date.now() - t0 };
}
