/* ============================================================
   Caixa dos Shows — Motor financeiro (núcleo puro, sem I/O)
   Todas as quantias são inteiras em CENTAVOS (evita erro de
   ponto flutuante nas regras 11 e 12 de integridade).
   ============================================================ */
(function (global) {
  'use strict';

  /* ---------- utilidades monetárias ---------- */

  function toCents(value) {
    // aceita número (reais) ou string "1234,56" / "1234.56"
    if (typeof value === 'number') return Math.round(value * 100);
    if (typeof value === 'string') {
      const s = value.trim().replace(/R\$\s?/g, '').replace(/\./g, '').replace(',', '.');
      const n = parseFloat(s);
      return isNaN(n) ? 0 : Math.round(n * 100);
    }
    return 0;
  }

  function brl(cents) {
    return 'R$ ' + (cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  /* ---------- Regra 12: divisão em centavos com soma exata ----------
     Distribui o total em partes iguais; o resto (centavos que não
     dividem de forma exata) é acrescentado às primeiras parcelas,
     garantindo que a soma seja EXATAMENTE igual ao total.          */
  function splitEqually(totalCents, n) {
    if (!Number.isInteger(n) || n <= 0) return [];
    if (!Number.isInteger(totalCents) || totalCents < 0) throw new Error('Valor inválido para distribuição.');
    const base = Math.floor(totalCents / n);
    let resto = totalCents - base * n;
    const parts = [];
    for (let i = 0; i < n; i++) {
      parts.push(base + (resto > 0 ? 1 : 0));
      if (resto > 0) resto--;
    }
    return parts;
  }

  /* Valida distribuição personalizada (regra 2). */
  function validateAllocations(totalCents, allocations) {
    if (!Array.isArray(allocations) || allocations.length === 0) {
      return { ok: false, error: 'Selecione ao menos uma apresentação.' };
    }
    const sum = allocations.reduce((a, x) => a + (x.cents || 0), 0);
    if (sum !== totalCents) {
      return { ok: false, error: 'A soma das parcelas (' + brl(sum) + ') deve ser exatamente ' + brl(totalCents) + '.' };
    }
    const ids = allocations.map(a => a.showId);
    if (new Set(ids).size !== ids.length) return { ok: false, error: 'Apresentação duplicada na distribuição.' };
    return { ok: true };
  }

  /* ---------- acesso ---------- */

  function receivedOf(show) {
    return (show.payments || []).reduce((a, p) => a + (p.valueCents || 0), 0);
  }

  function expenseStatus(exp) { return exp.paid === false ? 'a_pagar' : 'pago'; }

  /* Custo atribuído a um show (regras 1, 3 e 4):
     - exclusiva: valor integral vai ao show vinculado
     - compartilhada: soma das parcelas deste show
     - geral: zero                                                                */
  function costAttributedToShow(expenses, showId) {
    let total = 0;
    for (const e of expenses) {
      if (e.type === 'exclusiva' && e.showId === showId) total += e.valueCents;
      else if (e.type === 'compartilhada') {
        for (const a of (e.allocations || [])) if (a.showId === showId) total += a.cents;
      }
    }
    return total;
  }

  /* ---------- resultado por apresentação (seção 6.A) ---------- */
  function showFinancials(show, expenses) {
    const cacheContracted = show.cacheCents || 0;
    const received = receivedOf(show);
    const pending = Math.max(0, cacheContracted - received);
    let exclusive = 0, shared = 0;
    for (const e of expenses) {
      if (e.type === 'exclusiva' && e.showId === show.id) exclusive += e.valueCents;
      else if (e.type === 'compartilhada') {
        for (const a of (e.allocations || [])) if (a.showId === show.id) shared += a.cents;
      }
    }
    const totalCost = exclusive + shared;
    return {
      cacheContracted,
      received,
      pending,
      exclusiveCosts: exclusive,
      sharedCosts: shared,
      totalCost,
      resultPrevisto: cacheContracted - totalCost,     // cachê contratado
      resultRealizado: received - totalCost          // somente o efetivamente recebido
    };
  }

  function inMonth(dateStr, y, m) {
    if (!dateStr) return false;
    const [yy, mm] = dateStr.split('-').map(Number);
    return yy === y && mm === m;
  }

  /* ---------- fluxo de caixa mensal (regras 6, 7, 10) ----------
     Receita na data efetiva do recebimento; despesa integral
     (uma única vez, regra 3) na data do pagamento.                 */
  function monthlyCashFlow(data, y, m) {
    const receitas = [], despesas = [];
    let inCents = 0, outCents = 0;
    for (const s of data.shows || []) {
      for (const p of (s.payments || [])) {
        if (inMonth(p.date, y, m)) {
          receitas.push({ date: p.date, desc: 'Cachê — ' + (s.local || 'Show'), valueCents: p.valueCents, showId: s.id });
          inCents += p.valueCents;
        }
      }
    }
    for (const e of data.expenses || []) {
      if (e.paid === false) continue;          // regra 7: não paga não entra
      if (!inMonth(e.payDate, y, m)) continue; // regra 10
      despesas.push({ date: e.payDate, desc: e.description, valueCents: e.valueCents, type: e.type, id: e.id });
      outCents += e.valueCents;
    }
    return { inCents, outCents, saldo: inCents - outCents, receitas, despesas };
  }

  /* ---------- relatório mensal completo (seção 8) ---------- */
  function monthlyReport(data, y, m) {
    const cf = monthlyCashFlow(data, y, m);
    let despesasGerais = 0, despesasShows = 0;
    for (const e of data.expenses || []) {
      if (e.paid === false || !inMonth(e.payDate, y, m)) continue;
      if (e.type === 'geral') despesasGerais += e.valueCents; else despesasShows += e.valueCents;
    }
    const showsRealizados = (data.shows || []).filter(s => inMonth(s.date, y, m) && s.status !== 'cancelado' && s.status !== 'agendado').length;
    const cachesPendentes = (data.shows || []).filter(s => {
      if (s.status === 'cancelado') return false;
      return receivedOf(s) < (s.cacheCents || 0);
    }).length;
    // resultado operacional atribuído aos shows (mês): recebido dos shows - custos atribuídos pagos
    let recShows = 0, custoShows = 0;
    for (const s of data.shows || []) for (const p of (s.payments || [])) if (inMonth(p.date, y, m)) recShows += p.valueCents;
    for (const e of data.expenses || []) {
      if (e.paid === false || e.type === 'geral' || !inMonth(e.payDate, y, m)) continue;
      custoShows += e.valueCents;
    }
    return Object.assign(cf, {
      despesasGerais, despesasShows,
      showsRealizados,
      cachesPendentes,
      resultadoOperacionalShows: recShows - custoShows
    });
  }

  /* ---------- relatório anual (seção 9): 12 meses, zeros inclusos ---------- */
  function annualReport(data, y) {
    const months = [];
    let totIn = 0, totOut = 0, geral = 0, shows = 0, showsRealizados = 0;
    for (let m = 1; m <= 12; m++) {
      const r = monthlyReport(data, y, m);
      months.push({ month: m, receitas: r.inCents, despesas: r.outCents, saldo: r.saldo });
      totIn += r.inCents; totOut += r.outCents; geral += r.despesasGerais; shows += r.despesasShows;
      showsRealizados += r.showsRealizados;
    }
    const mediaRecShow = showsRealizados > 0 ? Math.round(totIn / showsRealizados) : 0;
    return {
      year: y, months,
      totalReceitas: totIn, totalDespesas: totOut,
      resultadoAnual: totIn - totOut,
      showsRealizados,
      mediaReceitaPorShow: mediaRecShow,
      mediaResultadoPorShow: showsRealizados > 0 ? Math.round((totIn - totOut) / showsRealizados) : 0,
      despesasGerais: geral, despesasShows: shows
    };
  }

  /* ---------- validação / backup (seções 12 e 9 dos testes) ---------- */
  const BACKUP_VERSION = 1;

  function exportBackup(data) {
    return JSON.stringify({ app: 'caixa-dos-shows', version: BACKUP_VERSION, exportedAt: new Date().toISOString(), data }, null, 2);
  }

  function validateBackup(json) {
    try {
      const obj = typeof json === 'string' ? JSON.parse(json) : json;
      if (!obj || obj.app !== 'caixa-dos-shows') return { ok: false, error: 'Arquivo não é um backup do Caixa dos Shows.' };
      if (typeof obj.version !== 'number' || obj.version < 1) return { ok: false, error: 'Versão do backup não identificada.' };
      if (!obj.data || !Array.isArray(obj.data.shows) || !Array.isArray(obj.data.expenses)) {
        return { ok: false, error: 'Estrutura de dados inválida (shows/expenses ausentes).' };
      }
      for (const e of obj.data.expenses) {
        if (e.type === 'compartilhada') {
          const v = validateAllocations(e.valueCents, e.allocations || []);
          if (!v.ok) return { ok: false, error: 'Despesa compartilhada "' + (e.description || '') + '" inválida: ' + v.error };
        }
      }
      return { ok: true, obj };
    } catch (err) {
      return { ok: false, error: 'JSON inválido: ' + err.message };
    }
  }

  const api = {
    toCents, brl, splitEqually, validateAllocations,
    receivedOf, costAttributedToShow, showFinancials,
    monthlyCashFlow, monthlyReport, annualReport,
    exportBackup, validateBackup, BACKUP_VERSION
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.CSFinance = api;
})(typeof window !== 'undefined' ? window : globalThis);
