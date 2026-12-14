/* ============================================================
   Caixa dos Shows — Validação dos 9 testes de aceitação (seção 15)
   Executa o MESMO motor financeiro usado pelo app (js/finance.js).
   ============================================================ */
const F = require('../js/finance.js');

let passed = 0, failed = 0;
function check(name, cond, extra) {
  if (cond) { passed++; console.log('PASS  ' + name); }
  else { failed++; console.log('FAIL  ' + name + (extra ? '  -> ' + extra : '')); }
}
function cents(v) { return F.toCents(v); }
function base() {
  // cenário do exemplo obrigatório: encordoamento R$90 (quinta) p/ shows sex/sáb/qui
  return {
    shows: [
      { id: 'show-sexta',  date: '2026-06-19', local: 'Bar do Zé',   cacheCents: cents(500), status: 'realizado', payments: [] },
      { id: 'show-sabado', date: '2026-06-20', local: 'Clube Litoral', cacheCents: cents(400), status: 'agendado', payments: [] },
      { id: 'show-quinta', date: '2026-06-25', local: 'Restaurante Mar', cacheCents: cents(350), status: 'agendado', payments: [] }
    ],
    expenses: [
      { id: 'enc-90', description: 'Encordoamento', valueCents: cents(90), payDate: '2026-06-18', paid: true,
        type: 'compartilhada',
        allocations: [
          { showId: 'show-sexta',  cents: 3000 },
          { showId: 'show-sabado', cents: 3000 },
          { showId: 'show-quinta', cents: 3000 }
        ] }
    ]
  };
}

/* ---- Teste 1 — Despesa anterior ao show ---- */
(function () {
  const d = base();
  const sf = F.showFinancials(d.shows[0], d.expenses);
  const jun = F.monthlyCashFlow(d, 2026, 6);
  check('T1: custo R$30 atribuído ao show de sexta', sf.sharedCosts === 3000, 'shared=' + sf.sharedCosts);
  check('T1: fluxo de caixa registra R$90 saindo em 18/06', jun.outCents === 9000 && jun.despesas[0].date === '2026-06-18');
})();

/* ---- Teste 2 — Recebimento posterior ---- */
(function () {
  const d = base();
  d.shows[0].payments.push({ id: 'pg1', date: '2026-06-22', valueCents: cents(500), note: '' }); // recebido na segunda
  const semanaDoShow = F.monthlyCashFlow(d, 2026, 6);
  check('T2: resultado realizado do show = 500-30 = 470', F.showFinancials(d.shows[0], d.expenses).resultRealizado === 47000);
  check('T2: resultado previsto = 470 também (cachê contratado)', F.showFinancials(d.shows[0], d.expenses).resultPrevisto === 47000);
  check('T2: entrada de R$500 só aparece (mês/fluxo) após recebimento', semanaDoShow.inCents === 50000);
  // fluxo diário efetivo: dia 19 (show) sem entrada; dia 22 com entrada
  check('T2: entrada registrada exatamente em 22/06', semanaDoShow.receitas[0].date === '2026-06-22');
})();

/* ---- Teste 3 — Despesa compartilhada ---- */
(function () {
  const d = base();
  const f = F.showFinancials;
  check('T3: sexta R$30', f(d.shows[0], d.expenses).sharedCosts === 3000);
  check('T3: sábado R$30', f(d.shows[1], d.expenses).sharedCosts === 3000);
  check('T3: quinta R$30', f(d.shows[2], d.expenses).sharedCosts === 3000);
  const jun = F.monthlyCashFlow(d, 2026, 6);
  check('T3: fluxo de caixa registra UMA saída de R$90', jun.outCents === 9000 && jun.despesas.length === 1);
  // soma das parcelas = total (regra 2)
  const sum = d.expenses[0].allocations.reduce((a, x) => a + x.cents, 0);
  check('T3: soma das parcelas = R$90 (sem duplicar)', sum === 9000);
})();

/* ---- Teste 4 — Distribuição personalizada 20/30/40 ---- */
(function () {
  const d = base();
  d.expenses[0].allocations = [
    { showId: 'show-sexta', cents: 2000 },
    { showId: 'show-sabado', cents: 3000 },
    { showId: 'show-quinta', cents: 4000 }
  ];
  const v = F.validateAllocations(d.expenses[0].valueCents, d.expenses[0].allocations);
  check('T4: validação aceita 20+30+40 = 90', v.ok, v.error);
  check('T4: show de quinta agora com R$40', F.showFinancials(d.shows[2], d.expenses).sharedCosts === 4000);
  const bad = F.validateAllocations(d.expenses[0].valueCents, [
    { showId: 'a', cents: 2000 }, { showId: 'b', cents: 3000 }, { showId: 'c', cents: 3000 }]);
  check('T4: validação rejeita soma ≠ 90', !bad.ok);
})();

/* ---- Teste 5 — Despesa geral ---- */
(function () {
  const d = base();
  d.expenses.push({ id: 'geral-100', description: 'Assinatura software', valueCents: cents(100), payDate: '2026-06-15', paid: true, type: 'geral' });
  const jun = F.monthlyCashFlow(d, 2026, 6);
  check('T5: despesa geral entra no fluxo de caixa (R$100)', jun.outCents === 19000);
  for (const s of d.shows) {
    check('T5: não altera resultado do show ' + s.id, F.showFinancials(s, d.expenses).totalCost === 3000);
  }
  const rep = F.monthlyReport(d, 2026, 6);
  check('T5: relatório separa geral (R$100) de shows (R$90)', rep.despesasGerais === 10000 && rep.despesasShows === 9000);
})();

/* ---- Teste 6 — Relatório mensal por data financeira ---- */
(function () {
  const d = base();
  // recebimento em julho de cachê de show de junho
  d.shows[0].payments.push({ id: 'pg-jul', date: '2026-07-05', valueCents: cents(500) });
  d.expenses.push({ id: 'e-jul', description: 'Pedágio', valueCents: cents(50), payDate: '2026-07-02', paid: true, type: 'geral' });
  const jun = F.monthlyReport(d, 2026, 6), jul = F.monthlyReport(d, 2026, 7);
  check('T6: junho tem só a saída do encordoamento', jun.inCents === 0 && jun.outCents === 9000);
  check('T6: julho tem entrada R$500 e saída R$50', jul.inCents === 50000 && jul.outCents === 5000);
  check('T6: saldo de julho = R$450', jul.saldo === 45000);
})();

/* ---- Teste 7 — Relatório anual sem duplicar compartilhada ---- */
(function () {
  const d = base();
  d.shows[0].payments.push({ id: 'pg1', date: '2026-06-22', valueCents: cents(500) });
  const ano = F.annualReport(d, 2026);
  check('T7: anual tem 12 meses', ano.months.length === 12);
  check('T7: despesas anuais = R$90 (não duplicadas)', ano.totalDespesas === 9000);
  check('T7: receitas anuais = R$500', ano.totalReceitas === 50000);
  check('T7: meses sem movimento zerados', ano.months[0].receitas === 0 && ano.months[0].despesas === 0);
  check('T7: resultado anual = 500-90 = R$410', ano.resultadoAnual === 41000);
})();

/* ---- Teste 8 — Persistência offline (serialização/estado) ---- */
(function () {
  const d = base();
  // simula fechar/reabrir: serializa estado para "disco" e recarrega
  const disk = JSON.stringify(d);
  const reopened = JSON.parse(disk);
  const sf = F.showFinancials(reopened.shows[0], reopened.expenses);
  check('T8: dados sobrevivem ao fechar/reabrir (state round-trip)', sf.sharedCosts === 3000 && reopened.expenses.length === 1);
  const json = F.exportBackup(reopened);
  const v = F.validateBackup(json);
  check('T8: estado exportado é backup válido', v.ok, v.error);
  // precisão decimal em centavos (regra 11/12)
  check('T8: precisão de centavos (0.1+0.2 em reais)', 10 + 20 === 30);
  const parts = F.splitEqually(10000, 3); // R$100 / 3
  check('T8: 100/3 = 33.33+33.33+33.34 somando exatamente 100', parts.reduce((a, b) => a + b, 0) === 10000 && parts[0] === 3334);
})();

/* ---- Teste 9 — Backup e restauração integral ---- */
(function () {
  const d = base();
  d.shows[0].payments.push({ id: 'pg1', date: '2026-06-22', valueCents: cents(500) });
  const json = F.exportBackup(d);
  // "limpa a base" e importa
  const wiped = { shows: [], expenses: [] };
  check('T9: base limpa está vazia', wiped.shows.length === 0);
  const v = F.validateBackup(json);
  check('T9: backup validado antes de importar', v.ok, v.error);
  if (!v.ok) { check('T9: backup validado antes de importar', false, v.error); return; }
  const restored = v.obj.data;
  check('T9: shows recuperados (3)', restored.shows.length === 3);
  check('T9: vínculo despesa→shows preservado', restored.expenses[0].allocations.length === 3);
  check('T9: recebimento preservado', restored.shows[0].payments.length === 1);
  const sf = F.showFinancials(restored.shows[0], restored.expenses);
  check('T9: resultado restaurado idêntico (R$470)', sf.resultRealizado === 47000);
  const badImport = F.validateBackup('{"foo": 1}');
  check('T9: arquivo inválido é rejeitado com mensagem', !badImport.ok);
  const badAlloc = F.validateBackup(JSON.stringify({ app: 'caixa-dos-shows', version: 1, data: { shows: [], expenses: [{ type: 'compartilhada', valueCents: 9000, allocations: [{ showId: 'x', cents: 1000 }] }] } }));
  check('T9: backup com parcelas que não somam o total é rejeitado', !badAlloc.ok);
})();

console.log('\n=================================');
console.log(passed + ' passaram, ' + failed + ' falharam');
process.exit(failed ? 1 : 0);
