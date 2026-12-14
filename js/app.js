/* ============================================================
   Caixa dos Shows — interface (SPA mobile-first, PWA offline)
   Motor financeiro: window.CSFinance (js/finance.js)
   Persistência: window.CSDB (js/db.js, IndexedDB)
   ============================================================ */
(function () {
  'use strict';
  const F = window.CSFinance, DB = window.CSDB;

  const DEFAULT_CATEGORIES = ['Encordoamento', 'Equipamentos', 'Manutenção', 'Transporte', 'Alimentação', 'Acessórios', 'Divulgação', 'Outros'];
  const STATUS_LABELS = { agendado: 'Agendado', realizado: 'Realizado — aguardando pagamento', recebido: 'Recebido', cancelado: 'Cancelado' };
  const TYPE_LABELS = { exclusiva: 'Exclusiva', compartilhada: 'Compartilhada', geral: 'Geral' };

  let state = { shows: [], expenses: [], categories: [] };
  let currentView = 'painel';

  /* ---------------- utils ---------------- */
  const $ = sel => document.querySelector(sel);
  const $$ = sel => Array.from(document.querySelectorAll(sel));
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function fmtDate(d) {
    if (!d) return '—';
    const [y, m, day] = d.split('-');
    return `${day}/${m}/${y}`;
  }
  function todayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  function money(c) { return F.brl(c); }
  function parseMoneyInput(el) { return F.toCents(el.value); }

  function maskMoneyInput(el) {
    el.addEventListener('input', () => {
      let v = el.value.replace(/\D/g, '');
      if (v === '') { el.value = ''; return; }
      el.value = (Number(v) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    });
  }

  let toastTimer;
  function toast(msg, isError) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast' + (isError ? ' error' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add('hidden'), 2600);
  }

  /* ---------------- modal ---------------- */
  function openModal(title, bodyHTML) {
    $('#modal-title').textContent = title;
    $('#modal-body').innerHTML = bodyHTML;
    $('#modal-overlay').classList.remove('hidden');
  }
  function closeModal() { $('#modal-overlay').classList.add('hidden'); }
  $('#modal-overlay').addEventListener('click', e => { if (e.target === e.currentTarget) closeModal(); });

  /* ---------------- persistência ---------------- */
  async function loadState() {
    try {
      const [shows, expenses, categories, version] = await Promise.all([
        DB.getAll('shows'), DB.getAll('expenses'), DB.getAll('categories'), DB.getMeta('version')
      ]);
      state.shows = shows || [];
      state.expenses = expenses || [];
      state.categories = categories || [];
      if (!version) await DB.saveMeta('version', F.BACKUP_VERSION);
      if (state.categories.length === 0) {
        for (const name of DEFAULT_CATEGORIES) {
          const c = { id: uid(), name };
          state.categories.push(c);
          await DB.put('categories', c);
        }
      }
    } catch (err) {
      console.error(err);
      toast('Erro ao carregar dados: ' + err.message, true);
    }
  }
  async function saveShow(s) { await DB.put('shows', s); }
  async function saveExpense(e) { await DB.put('expenses', e); }
  async function removeExpense(id) { await DB.del('expenses', id); }
  async function removeShow(id) { await DB.del('shows', id); }

  /* ---------------- navegação ---------------- */
  window.switchView = function (view) {
    currentView = view;
    $$('.view').forEach(v => v.classList.add('hidden'));
    $('#view-' + view).classList.remove('hidden');
    $$('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.view === view));
    render();
  };
  window.switchReportTab = function (tab) {
    $$('.rtab').forEach(b => b.classList.toggle('active', b.dataset.rtab === tab));
    ['mensal', 'anual', 'backup'].forEach(t => $('#rtab-' + t).classList.toggle('hidden', t !== tab));
    if (tab !== 'backup') renderReports();
  };

  /* ================================================================
     PAINEL
     ================================================================ */
  function renderDashboard() {
    const now = new Date();
    const rep = F.monthlyReport(state, now.getFullYear(), now.getMonth() + 1);
    $('#dash-in').textContent = money(rep.inCents);
    $('#dash-out').textContent = money(rep.outCents);
    $('#dash-balance').textContent = money(rep.saldo);
    $('#dash-balance').style.color = rep.saldo >= 0 ? 'var(--green-bright)' : 'var(--red)';
    $('#dash-shows-count').textContent = rep.showsRealizados;

    let pendingIn = 0;
    for (const s of state.shows) {
      if (s.status === 'cancelado') continue;
      pendingIn += Math.max(0, (s.cacheCents || 0) - F.receivedOf(s));
    }
    $('#dash-pending-in').textContent = money(pendingIn);

    let pendingOut = 0;
    for (const e of state.expenses) if (e.paid === false) pendingOut += e.valueCents;
    $('#dash-pending-out').textContent = money(pendingOut);

    const today = todayStr();
    const next = state.shows
      .filter(s => s.status === 'agendado' && s.date >= today)
      .sort((a, b) => a.date.localeCompare(b.date))[0];
    const el = $('#dash-next-show');
    if (next) {
      el.innerHTML = `🎤 <strong>Próximo show:</strong> ${escapeHTML(next.local || 'Show')} — <strong>${fmtDate(next.date)}</strong>` +
        (next.cacheCents ? ` · Cachê ${money(next.cacheCents)}` : '');
    } else {
      el.innerHTML = '📅 Nenhum show agendado.';
    }
  }

  /* ================================================================
     GASTOS — lista + formulário
     ================================================================ */
  function renderExpenses() {
    const list = $('#expense-list');
    const sorted = [...state.expenses].sort((a, b) => b.payDate.localeCompare(a.payDate));
    if (!sorted.length) { list.innerHTML = '<p class="empty-msg">Nenhuma despesa registrada.</p>'; return; }
    list.innerHTML = sorted.map(e => {
      const cat = (state.categories.find(c => c.id === e.categoryId) || {}).name || 'Sem categoria';
      const extra = e.type === 'compartilhada'
        ? ` · ${(e.allocations || []).length} shows`
        : e.type === 'exclusiva' ? ' · 1 show' : '';
      return `<div class="item" onclick="openExpenseDetail('${e.id}')">
        <div class="item-top">
          <span class="item-title">${escapeHTML(e.description)}</span>
          <span class="item-amount out">${money(e.valueCents)}</span>
        </div>
        <div class="item-sub">
          <span class="tag">${escapeHTML(cat)}</span>
          <span class="tag t-${e.type}">${TYPE_LABELS[e.type]}${extra}</span>
          ${e.paid === false ? '<span class="tag status-realizado">A pagar</span>' : ''}
          <span>${fmtDate(e.payDate)}</span>
        </div>
      </div>`;
    }).join('');
  }

  function expenseFormHTML(e) {
    const isEdit = !!e;
    e = e || { description: '', valueCents: 0, categoryId: state.categories[0] && state.categories[0].id, payDate: todayStr(), paid: true, type: 'geral', showId: null, allocations: [], notes: '' };
    const catOptions = state.categories.map(c =>
      `<option value="${c.id}" ${c.id === e.categoryId ? 'selected' : ''}>${escapeHTML(c.name)}</option>`).join('') +
      `<option value="__new">+ Nova categoria…</option>`;
    const activeShows = state.shows.filter(s => s.status !== 'cancelado');
    const checkList = activeShows.map(s => {
      const alloc = (e.allocations || []).find(a => a.showId === s.id);
      return `<label class="show-check">
        <input type="checkbox" class="alloc-check" data-show="${s.id}" ${alloc ? 'checked' : ''}>
        <span>${fmtDate(s.date)} — ${escapeHTML(s.local || 'Show')}</span>
        <input type="text" class="alloc-input" data-show="${s.id}" placeholder="0,00" value="${alloc ? moneyInputValue(alloc.cents) : ''}" style="display:none">
      </label>`;
    }).join('');

    return `<div class="form-grid">
      <div class="field"><label>Descrição *</label>
        <input id="f-e-desc" type="text" value="${escapeAttr(e.description)}" placeholder="Ex.: Encordoamento"></div>
      <div class="field"><label>Valor (R$) *</label>
        <input id="f-e-value" type="text" inputmode="decimal" value="${moneyInputValue(e.valueCents)}" placeholder="0,00"></div>
      <div class="field"><label>Categoria *</label>
        <select id="f-e-cat">${catOptions}</select>
        <input id="f-e-newcat" type="text" placeholder="Nome da nova categoria" style="display:none"></div>
      <div class="field"><label>Data do pagamento *</label>
        <input id="f-e-date" type="date" value="${e.payDate}"></div>
      <div class="field"><label>Status do pagamento</label>
        <label class="show-check"><input type="checkbox" id="f-e-paid" ${e.paid !== false ? 'checked' : ''}> Já foi pago (entra no fluxo de caixa)</label></div>
      <div class="field"><label>Tipo de despesa *</label>
        <div class="radio-row" id="f-e-type">
          ${['exclusiva', 'compartilhada', 'geral'].map(t =>
            `<label><input type="radio" name="etype" value="${t}" ${e.type === t ? 'checked' : ''}><span>${TYPE_LABELS[t]}</span></label>`).join('')}
        </div></div>
      <div class="field" id="f-e-link-wrap" style="display:none"><label>Vínculo com apresentações</label>
        ${activeShows.length ? `<div class="show-check-list">${checkList}</div>` : '<p class="hint">Cadastre um show primeiro.</p>'}
        <div id="f-e-split-mode" style="display:none;margin-top:8px">
          <div class="radio-row">
            <label><input type="radio" name="splitmode" value="igual" checked><span>Dividir igualmente</span></label>
            <label><input type="radio" name="splitmode" value="custom"><span>Personalizar</span></label>
          </div>
          <p class="hint" id="f-e-split-preview" style="margin-top:6px"></p>
        </div></div>
      <div class="field"><label>Observações</label>
        <textarea id="f-e-notes">${escapeHTML(e.notes || '')}</textarea></div>
      <div class="form-actions">
        <button class="btn" onclick="closeModal()">Cancelar</button>
        <button class="btn btn-primary" onclick="saveExpenseForm('${isEdit ? e.id : ''}')">${isEdit ? 'Salvar' : 'Adicionar despesa'}</button>
      </div>
    </div>`;
  }

  function moneyInputValue(cents) {
    return cents ? (cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '';
  }

  function selectedExpenseType() {
    const r = document.querySelector('input[name="etype"]:checked');
    return r ? r.value : 'geral';
  }
  function selectedSplitMode() {
    const r = document.querySelector('input[name="splitmode"]:checked');
    return r ? r.value : 'igual';
  }

  window.openExpenseForm = function (expenseId) {
    const e = expenseId ? state.expenses.find(x => x.id === expenseId) : null;
    openModal(e ? 'Editar despesa' : 'Nova despesa', expenseFormHTML(e));
    maskMoneyInput($('#f-e-value'));
    $('#f-e-cat').addEventListener('change', ev => {
      $('#f-e-newcat').style.display = ev.target.value === '__new' ? 'block' : 'none';
    });
    $('#f-e-type').addEventListener('change', updateExpenseLinkUI);
    $('#f-e-split-mode').addEventListener('change', updateSplitPreview);
    $('#modal-body').addEventListener('input', ev => {
      if (ev.target.id === 'f-e-value') updateSplitPreview();
    });
    $('#modal-body').addEventListener('change', ev => {
      if (ev.target.classList.contains('alloc-check')) updateSplitPreview();
    });
    updateExpenseLinkUI();
  };

  function updateExpenseLinkUI() {
    const type = selectedExpenseType();
    const wrap = $('#f-e-link-wrap');
    if (!wrap) return;
    wrap.style.display = type === 'geral' ? 'none' : 'block';
    if (type === 'exclusiva') {
      wrap.querySelector('label').textContent = 'Apresentação vinculada';
      $$('.show-check .alloc-check').forEach(c => {
        c.onchange = () => { // radio behavior
          if (c.checked) $$('.show-check .alloc-check').forEach(o => { if (o !== c) o.checked = false; });
        };
      });
      $('#f-e-split-mode').style.display = 'none';
    } else {
      wrap.querySelector('label').textContent = 'Apresentações beneficiadas';
      $$('.show-check .alloc-check').forEach(c => { c.onchange = null; });
      $('#f-e-split-mode').style.display = 'block';
    }
    updateSplitPreview();
  }

  function updateSplitPreview() {
    const preview = $('#f-e-split-preview');
    if (!preview) return;
    const type = selectedExpenseType();
    if (type !== 'compartilhada') { preview.textContent = ''; return; }
    const value = parseMoneyInput($('#f-e-value'));
    const checked = $$('.alloc-check:checked');
    const mode = selectedSplitMode();
    $$('.alloc-input').forEach(i => { i.style.display = mode === 'custom' ? 'block' : 'none'; });
    if (!checked.length) { preview.textContent = 'Selecione as apresentações.'; return; }
    if (mode === 'igual' && value > 0) {
      const parts = F.splitEqually(value, checked.length);
      preview.textContent = 'Divisão: ' + parts.map(p => money(p)).join(' + ') + ' = ' + money(value);
      checked.forEach(c => {
        const input = document.querySelector(`.alloc-input[data-show="${c.dataset.show}"]`);
        if (input) input.value = moneyInputValue(parts[checked.indexOf(c)]);
      });
    } else {
      preview.textContent = 'Informe a parcela de cada apresentação (a soma deve ser ' + (value > 0 ? money(value) : 'o valor da despesa') + ').';
    }
  }

  window.saveExpenseForm = async function (editId) {
    const desc = $('#f-e-desc').value.trim();
    const value = parseMoneyInput($('#f-e-value'));
    let categoryId = $('#f-e-cat').value;
    const payDate = $('#f-e-date').value;
    const paid = $('#f-e-paid').checked;
    const type = selectedExpenseType();
    const notes = $('#f-e-notes').value.trim();

    if (!desc) return toast('Informe a descrição.', true);
    if (value <= 0) return toast('Informe um valor maior que zero.', true);
    if (!payDate) return toast('Informe a data do pagamento.', true);

    if (categoryId === '__new') {
      const name = $('#f-e-newcat').value.trim();
      if (!name) return toast('Informe o nome da nova categoria.', true);
      const cat = { id: uid(), name };
      state.categories.push(cat);
      await DB.put('categories', cat);
      categoryId = cat.id;
    }

    let showId = null, allocations = [];
    if (type === 'exclusiva') {
      const chk = $('.alloc-check:checked');
      if (!chk) return toast('Selecione a apresentação vinculada.', true);
      showId = chk.dataset.show;
    } else if (type === 'compartilhada') {
      const checked = $$('.alloc-check:checked');
      if (!checked.length) return toast('Selecione as apresentações beneficiadas.', true);
      if (selectedSplitMode() === 'igual') {
        const parts = F.splitEqually(value, checked.length);
        allocations = checked.map((c, i) => ({ showId: c.dataset.show, cents: parts[i] }));
      } else {
        allocations = checked.map(c => ({
          showId: c.dataset.show,
          cents: parseMoneyInput(document.querySelector(`.alloc-input[data-show="${c.dataset.show}"]`))
        }));
        const v = F.validateAllocations(value, allocations);
        if (!v.ok) return toast(v.error, true);
      }
    }

    // impedir duplicidade (regra de negócio da seção 4)
    const dup = state.expenses.find(x =>
      x.id !== editId && x.description.toLowerCase() === desc.toLowerCase() &&
      x.valueCents === value && x.payDate === payDate);
    if (dup && !confirm('Já existe uma despesa igual (mesma descrição, valor e data). Registrar mesmo assim?')) return;

    if (editId) {
      const e = state.expenses.find(x => x.id === editId);
      Object.assign(e, { description: desc, valueCents: value, categoryId, payDate, paid, type, showId, allocations, notes });
      await saveExpense(e);
      toast('Despesa atualizada.');
    } else {
      const e = { id: uid(), description: desc, valueCents: value, categoryId, payDate, paid, type, showId, allocations, notes, createdAt: Date.now() };
      state.expenses.push(e);
      await saveExpense(e);
      toast('Despesa adicionada.');
    }
    closeModal();
    render();
  };

  window.openExpenseDetail = function (id) {
    const e = state.expenses.find(x => x.id === id);
    if (!e) return;
    const cat = (state.categories.find(c => c.id === e.categoryId) || {}).name || '—';
    let linkHTML = '—';
    if (e.type === 'exclusiva') {
      const s = state.shows.find(x => x.id === e.showId);
      linkHTML = s ? `Exclusiva de ${escapeHTML(s.local || 'Show')} (${fmtDate(s.date)})` : 'Show removido';
    } else if (e.type === 'compartilhada') {
      linkHTML = '<div class="detail-rows">' + (e.allocations || []).map(a => {
        const s = state.shows.find(x => x.id === a.showId);
        return `<div class="detail-row"><span>${s ? escapeHTML(s.local || 'Show') + ' · ' + fmtDate(s.date) : 'Show removido'}</span><b>${money(a.cents)}</b></div>`;
      }).join('') + '</div>';
    }
    openModal('Despesa', `
      <div class="detail-rows">
        <div class="detail-row"><span>Descrição</span><b>${escapeHTML(e.description)}</b></div>
        <div class="detail-row"><span>Valor</span><b class="neg">${money(e.valueCents)}</b></div>
        <div class="detail-row"><span>Categoria</span><b>${escapeHTML(cat)}</b></div>
        <div class="detail-row"><span>Pagamento</span><b>${fmtDate(e.payDate)} ${e.paid === false ? '(a pagar)' : '(pago)'}</b></div>
        <div class="detail-row"><span>Tipo</span><b>${TYPE_LABELS[e.type]}</b></div>
      </div>
      <p class="sub">Vínculo com shows</p>
      ${linkHTML}
      ${e.notes ? `<p class="hint">📝 ${escapeHTML(e.notes)}</p>` : ''}
      <div class="form-actions">
        <button class="btn btn-danger" onclick="deleteExpense('${e.id}')">Excluir</button>
        <button class="btn btn-primary" onclick="openExpenseForm('${e.id}')">Editar</button>
      </div>`);
  };

  window.deleteExpense = async function (id) {
    const e = state.expenses.find(x => x.id === id);
    if (!e) return;
    if (!confirm(`Excluir a despesa "${e.description}" (${money(e.valueCents)})?`)) return;
    state.expenses = state.expenses.filter(x => x.id !== id);
    await removeExpense(id);
    closeModal();
    toast('Despesa excluída.');
    render();
  };

  /* ================================================================
     SHOWS — lista, formulário, detalhe financeiro
     ================================================================ */
  function renderShows() {
    const list = $('#show-list');
    const sorted = [...state.shows].sort((a, b) => b.date.localeCompare(a.date));
    if (!sorted.length) { list.innerHTML = '<p class="empty-msg">Nenhum show cadastrado.</p>'; return; }
    list.innerHTML = sorted.map(s => {
      const f = F.showFinancials(s, state.expenses);
      return `<div class="item" onclick="openShowDetail('${s.id}')">
        <div class="item-top">
          <span class="item-title">${escapeHTML(s.local || 'Show')}</span>
          <span class="item-amount in">${money(f.received)}</span>
        </div>
        <div class="item-sub">
          <span>${fmtDate(s.date)}</span>
          <span class="tag status-${s.status}">${STATUS_LABELS[s.status] || s.status}</span>
          <span>Cachê ${money(s.cacheCents || 0)}</span>
          ${f.pending > 0 ? `<span class="tag status-realizado">a receber ${money(f.pending)}</span>` : ''}
        </div>
      </div>`;
    }).join('');
  }

  window.openShowForm = function (showId) {
    const s = showId ? state.shows.find(x => x.id === showId) : null;
    const v = s || { date: todayStr(), local: '', cacheCents: 0, status: 'agendado', durationHours: '', notes: '' };
    openModal(s ? 'Editar show' : 'Novo show', `<div class="form-grid">
      <div class="field"><label>Data do show *</label>
        <input id="f-s-date" type="date" value="${v.date}"></div>
      <div class="field"><label>Estabelecimento / contratante *</label>
        <input id="f-s-local" type="text" value="${escapeAttr(v.local || '')}" placeholder="Ex.: Bar do Zé"></div>
      <div class="field"><label>Cachê combinado (R$) *</label>
        <input id="f-s-cache" type="text" inputmode="decimal" value="${moneyInputValue(v.cacheCents)}" placeholder="0,00"></div>
      <div class="field"><label>Status *</label>
        <select id="f-s-status">
          ${Object.keys(STATUS_LABELS).map(k => `<option value="${k}" ${v.status === k ? 'selected' : ''}>${STATUS_LABELS[k]}</option>`).join('')}
        </select></div>
      <div class="field"><label>Duração (horas, opcional)</label>
        <input id="f-s-duration" type="number" step="0.5" min="0" value="${v.durationHours || ''}"></div>
      <div class="field"><label>Observações</label>
        <textarea id="f-s-notes">${escapeHTML(v.notes || '')}</textarea></div>
      <div class="form-actions">
        <button class="btn" onclick="closeModal()">Cancelar</button>
        <button class="btn btn-primary" onclick="saveShowForm('${s ? s.id : ''}')">${s ? 'Salvar' : 'Adicionar show'}</button>
      </div>
    </div>`);
    maskMoneyInput($('#f-s-cache'));
  };

  window.saveShowForm = async function (editId) {
    const date = $('#f-s-date').value;
    const local = $('#f-s-local').value.trim();
    const cacheCents = parseMoneyInput($('#f-s-cache'));
    const status = $('#f-s-status').value;
    const durationHours = parseFloat($('#f-s-duration').value) || null;
    const notes = $('#f-s-notes').value.trim();
    if (!date) return toast('Informe a data do show.', true);
    if (!local) return toast('Informe o estabelecimento/contratante.', true);
    if (cacheCents < 0) return toast('Cachê inválido.', true);

    if (editId) {
      const s = state.shows.find(x => x.id === editId);
      Object.assign(s, { date, local, cacheCents, status, durationHours, notes });
      await saveShow(s);
      toast('Show atualizado.');
    } else {
      const s = { id: uid(), date, local, cacheCents, status, durationHours, notes, payments: [], createdAt: Date.now() };
      state.shows.push(s);
      await saveShow(s);
      toast('Show adicionado.');
    }
    closeModal();
    render();
  };

  window.openShowDetail = function (id) {
    const s = state.shows.find(x => x.id === id);
    if (!s) return;
    const f = F.showFinancials(s, state.expenses);
    const linked = state.expenses.filter(e =>
      (e.type === 'exclusiva' && e.showId === s.id) ||
      (e.type === 'compartilhada' && (e.allocations || []).some(a => a.showId === s.id)));
    const linkRows = linked.map(e => {
      const part = e.type === 'exclusiva' ? e.valueCents : (e.allocations || []).find(a => a.showId === s.id).cents;
      return `<div class="detail-row"><span>${escapeHTML(e.description)} <span class="tag t-${e.type}">${TYPE_LABELS[e.type]}</span></span><b class="neg">${money(part)}</b></div>`;
    }).join('');

    openModal(`Show · ${fmtDate(s.date)}`, `
      <p class="hint" style="margin-bottom:8px">📍 <strong>${escapeHTML(s.local)}</strong>
        <span class="tag status-${s.status}" style="margin-left:6px">${STATUS_LABELS[s.status]}</span>
        ${s.durationHours ? `<br>⏱ Duração: ${s.durationHours}h` : ''}
        ${s.notes ? `<br>📝 ${escapeHTML(s.notes)}` : ''}</p>
      <div class="detail-rows">
        <div class="detail-row"><span>Cachê contratado</span><b>${money(f.cacheContracted)}</b></div>
        <div class="detail-row"><span>Recebido</span><b class="pos">${money(f.received)}</b></div>
        <div class="detail-row"><span>A receber</span><b class="${f.pending > 0 ? 'neg' : ''}">${money(f.pending)}</b></div>
        <div class="detail-row"><span>Despesas exclusivas</span><b class="neg">${money(f.exclusiveCosts)}</b></div>
        <div class="detail-row"><span>Parcelas compartilhadas</span><b class="neg">${money(f.sharedCosts)}</b></div>
        <div class="detail-row"><span>Custo total atribuído</span><b class="neg">${money(f.totalCost)}</b></div>
        <div class="detail-row total"><span>Resultado previsto</span><b class="${f.resultPrevisto >= 0 ? 'pos' : 'neg'}">${money(f.resultPrevisto)}</b></div>
        <div class="detail-row total"><span>Resultado realizado (recebido)</span><b class="${f.resultRealizado >= 0 ? 'pos' : 'neg'}">${money(f.resultRealizado)}</b></div>
      </div>
      <p class="sub">Recebimentos (${(s.payments || []).length})</p>
      <div class="detail-rows">${(s.payments || []).map(p =>
        `<div class="detail-row"><span>${fmtDate(p.date)}${p.note ? ' · ' + escapeHTML(p.note) : ''}</span>
         <span><b class="pos">${money(p.valueCents)}</b>
         <button class="btn btn-small btn-danger" style="min-height:32px;padding:2px 8px" onclick="deletePayment('${s.id}','${p.id}')">✕</button></span></div>`).join('') || '<p class="empty-msg">Nenhum recebimento.</p>'}</div>
      <div class="payment-row">
        <input type="date" id="f-pay-date" value="${todayStr()}">
        <input type="text" id="f-pay-value" inputmode="decimal" placeholder="0,00" style="width:110px;padding:8px 10px;background:var(--bg-input);border:1px solid var(--border);border-radius:8px;color:var(--text)">
        <button class="btn btn-small btn-primary" onclick="addPayment('${s.id}')">+ Receb.</button>
      </div>
      <p class="sub">Despesas vinculadas a este show</p>
      <div class="detail-rows">${linkRows || '<p class="empty-msg">Nenhuma despesa vinculada.</p>'}</div>
      <div class="form-actions">
        <button class="btn btn-danger" onclick="askDeleteShow('${s.id}')">Excluir show</button>
        <button class="btn btn-primary" onclick="openShowForm('${s.id}')">Editar</button>
      </div>`);
    maskMoneyInput($('#f-pay-value'));
  };

  window.addPayment = async function (showId) {
    const s = state.shows.find(x => x.id === showId);
    const date = $('#f-pay-date').value;
    const value = parseMoneyInput($('#f-pay-value'));
    if (!date) return toast('Informe a data do recebimento.', true);
    if (value <= 0) return toast('Informe um valor maior que zero.', true);
    const newTotal = F.receivedOf(s) + value;
    if (s.cacheCents > 0 && newTotal > s.cacheCents) {
      if (!confirm(`Esse recebimento ultrapassa o cachê contratado (${money(s.cacheCents)}). Deseja aumentar o cachê contratado para ${money(newTotal)}?`)) return;
      s.cacheCents = newTotal;
    }
    if (!s.payments) s.payments = [];
    s.payments.push({ id: uid(), date, valueCents: value });
    if (s.status === 'agendado') s.status = 'realizado';
    if (F.receivedOf(s) >= s.cacheCents && s.cacheCents > 0) s.status = 'recebido';
    await saveShow(s);
    toast('Recebimento registrado.');
    openShowDetail(showId);
    render();
  };

  window.deletePayment = async function (showId, paymentId) {
    const s = state.shows.find(x => x.id === showId);
    if (!confirm('Excluir esse recebimento?')) return;
    s.payments = (s.payments || []).filter(p => p.id !== paymentId);
    if (s.status === 'recebido' && F.receivedOf(s) < s.cacheCents) s.status = 'realizado';
    await saveShow(s);
    openShowDetail(showId);
    render();
  };

  window.askDeleteShow = function (showId) {
    const s = state.shows.find(x => x.id === showId);
    const linked = state.expenses.filter(e =>
      (e.type === 'exclusiva' && e.showId === showId) ||
      (e.type === 'compartilhada' && (e.allocations || []).some(a => a.showId === showId)));
    if (!linked.length) {
      if (confirm(`Excluir o show "${s.local}" (${fmtDate(s.date)})? Os recebimentos dele também serão excluídos.`)) doDeleteShow(showId, 'unlink');
      return;
    }
    openModal('Excluir show — decisão sobre vínculos', `
      <p class="hint" style="margin-bottom:12px">Este show tem <strong>${linked.length} despesa(s) vinculada(s)</strong>. O que fazer com elas? Os recebimentos do show serão excluídos junto com ele.</p>
      <div class="detail-rows">
        <div class="detail-row" style="display:block">
          <button class="btn" style="width:100%" onclick="doDeleteShow('${showId}','unlink')">Manter despesas<br>
          <small class="hint">Exclusivas viram <em>gerais</em>; compartilhadas perdem a parcela deste show.</small></button>
        </div>
        <div class="detail-row" style="display:block">
          <button class="btn btn-danger" style="width:100%" onclick="doDeleteShow('${showId}','delete')">Excluir também as despesas<br>
          <small class="hint">Exclui as exclusivas; compartilhadas perdem apenas a parcela deste show.</small></button>
        </div>
        <div class="detail-row" style="display:block">
          <button class="btn" style="width:100%" onclick="closeModal()">Cancelar</button>
        </div>
      </div>`);
  };

  window.doDeleteShow = async function (showId, mode) {
    const linked = state.expenses.filter(e =>
      (e.type === 'exclusiva' && e.showId === showId) ||
      (e.type === 'compartilhada' && (e.allocations || []).some(a => a.showId === showId)));
    for (const e of linked) {
      if (e.type === 'exclusiva' && e.showId === showId) {
        if (mode === 'delete') {
          state.expenses = state.expenses.filter(x => x.id !== e.id);
          await removeExpense(e.id);
        } else {
          e.type = 'geral'; e.showId = null;
          await saveExpense(e);
        }
      } else {
        e.allocations = (e.allocations || []).filter(a => a.showId !== showId);
        if (e.allocations.length === 0) e.type = 'geral'; // sem shows restantes vira geral
        await saveExpense(e);
      }
    }
    state.shows = state.shows.filter(x => x.id !== showId);
    await removeShow(showId);
    closeModal();
    toast('Show excluído.');
    render();
  };

  /* ================================================================
     RELATÓRIOS
     ================================================================ */
  function yearsInData() {
    const years = new Set();
    const now = new Date();
    years.add(now.getFullYear());
    for (const s of state.shows) if (s.date) years.add(Number(s.date.slice(0, 4)));
    for (const e of state.expenses) if (e.payDate) years.add(Number(e.payDate.slice(0, 4)));
    return [...years].sort((a, b) => b - a);
  }

  function fillReportSelectors() {
    const months = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
    const now = new Date();
    const years = yearsInData();
    $('#report-month').innerHTML = months.map((m, i) =>
      `<option value="${i + 1}" ${i + 1 === now.getMonth() + 1 ? 'selected' : ''}>${m}</option>`).join('');
    $('#report-year').innerHTML = years.map(y => `<option ${y === now.getFullYear() ? 'selected' : ''}>${y}</option>`).join('');
    $('#report-year-only').innerHTML = years.map(y => `<option ${y === now.getFullYear() ? 'selected' : ''}>${y}</option>`).join('');
  }

  function renderReports() {
    fillReportSelectors();
    renderMonthlyReport();
    renderAnnualReport();
  }

  function reportCard(label, value, cls) {
    return `<div class="card"><span class="card-label">${label}</span><span class="card-value ${cls || ''}">${value}</span></div>`;
  }

  function renderMonthlyReport() {
    const y = Number($('#report-year').value), m = Number($('#report-month').value);
    const r = F.monthlyReport(state, y, m);
    const cards = [
      reportCard('Cachês recebidos', money(r.inCents), r.inCents > 0 ? 'card-in' : ''),
      reportCard('Despesas pagas', money(r.outCents), r.outCents > 0 ? 'card-out' : ''),
      reportCard('Resultado do fluxo de caixa', money(r.saldo), r.saldo >= 0 ? 'card-in' : 'card-out'),
      reportCard('Shows realizados', r.showsRealizados),
      reportCard('Cachês pendentes', r.cachesPendentes),
      reportCard('Despesas gerais', money(r.despesasGerais)),
      reportCard('Despesas de shows', money(r.despesasShows)),
      reportCard('Resultado operacional dos shows', money(r.resultadoOperacionalShows), r.resultadoOperacionalShows >= 0 ? 'card-in' : 'card-out')
    ];
    $('#month-report-cards').innerHTML = cards.join('');

    const sortByDate = (a, b) => a.date.localeCompare(b.date);
    $('#month-in-list').innerHTML = r.receitas.sort(sortByDate).map(x =>
      `<div class="item"><div class="item-top"><span class="item-title">${escapeHTML(x.desc)}</span>
       <span class="item-amount in">${money(x.valueCents)}</span></div>
       <div class="item-sub"><span>${fmtDate(x.date)}</span></div></div>`).join('')
      || '<p class="empty-msg">Nenhuma entrada neste mês.</p>';
    $('#month-out-list').innerHTML = r.despesas.sort(sortByDate).map(x =>
      `<div class="item"><div class="item-top"><span class="item-title">${escapeHTML(x.desc)}</span>
       <span class="item-amount out">${money(x.valueCents)}</span></div>
       <div class="item-sub"><span>${fmtDate(x.date)}</span><span class="tag t-${x.type}">${TYPE_LABELS[x.type]}</span></div></div>`).join('')
      || '<p class="empty-msg">Nenhuma saída neste mês.</p>';
  }

  function renderAnnualReport() {
    const y = Number($('#report-year-only').value);
    const r = F.annualReport(state, y);
    $('#year-report-cards').innerHTML = [
      reportCard('Receitas no ano', money(r.totalReceitas), 'card-in'),
      reportCard('Despesas no ano', money(r.totalDespesas), 'card-out'),
      reportCard('Resultado financeiro anual', money(r.resultadoAnual), r.resultadoAnual >= 0 ? 'card-in' : 'card-out'),
      reportCard('Apresentações realizadas', r.showsRealizados),
      reportCard('Média de receita por show', money(r.mediaReceitaPorShow)),
      reportCard('Média de resultado por show', money(r.mediaResultadoPorShow), r.mediaResultadoPorShow >= 0 ? 'card-in' : 'card-out'),
      reportCard('Despesas gerais', money(r.despesasGerais)),
      reportCard('Despesas vinculadas a shows', money(r.despesasShows))
    ].join('');
    drawYearChart(r);
  }

  function drawYearChart(r) {
    const canvas = $('#year-chart');
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    ctx.clearRect(0, 0, W, H);
    const padL = 60, padR = 12, padT = 30, padB = 30;
    const cw = W - padL - padR, ch = H - padT - padB;
    const maxV = Math.max(100, ...r.months.flatMap(m => [m.receitas, m.despesas]));
    const zeroY = padT + ch;
    // grade
    ctx.strokeStyle = '#2d333b'; ctx.fillStyle = '#8b949e'; ctx.font = '11px sans-serif'; ctx.textAlign = 'right';
    for (let i = 0; i <= 4; i++) {
      const val = maxV * i / 4;
      const y = zeroY - (val / maxV) * ch;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
      ctx.fillText('R$ ' + (val / 100).toLocaleString('pt-BR', { maximumFractionDigits: 0 }), padL - 6, y + 4);
    }
    const groupW = cw / 12;
    const barW = Math.max(6, groupW / 3.2);
    const monthNames = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
    r.months.forEach((m, i) => {
      const x0 = padL + i * groupW;
      const hRec = (m.receitas / maxV) * ch;
      const hDes = (m.despesas / maxV) * ch;
      ctx.fillStyle = '#2ea043';
      ctx.fillRect(x0 + groupW / 2 - barW - 2, zeroY - hRec, barW, hRec);
      ctx.fillStyle = '#f85149';
      ctx.fillRect(x0 + groupW / 2 + 2, zeroY - hDes, barW, hDes);
      ctx.fillStyle = '#8b949e'; ctx.textAlign = 'center';
      ctx.fillText(monthNames[i], x0 + groupW / 2, H - 10);
    });
    // legenda
    ctx.textAlign = 'left'; ctx.font = '12px sans-serif';
    ctx.fillStyle = '#2ea043'; ctx.fillRect(padL, 8, 12, 12);
    ctx.fillStyle = '#e6edf3'; ctx.fillText('Receitas', padL + 18, 18);
    ctx.fillStyle = '#f85149'; ctx.fillRect(padL + 90, 8, 12, 12);
    ctx.fillStyle = '#e6edf3'; ctx.fillText('Despesas', padL + 108, 18);
  }

  /* ---------------- backup ---------------- */
  window.exportBackupFile = function () {
    const json = F.exportBackup(state);
    const blob = new Blob([json], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `caixa-dos-shows-backup-${todayStr()}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast('Backup exportado.');
  };

  window.importBackupFile = async function () {
    const file = $('#import-file').files[0];
    const status = $('#import-status');
    if (!file) { status.textContent = 'Escolha um arquivo .json primeiro.'; return; }
    let text;
    try { text = await file.text(); }
    catch (e) { status.textContent = 'Não foi possível ler o arquivo.'; return; }
    const v = F.validateBackup(text);
    if (!v.ok) { status.textContent = '❌ ' + v.error; return; }
    if (v.obj.version > F.BACKUP_VERSION) {
      if (!confirm('Este backup é de uma versão mais nova do app (' + v.obj.version + '). Tentar importar mesmo assim?')) return;
    }
    if (!confirm(`Importar backup de ${new Date(v.obj.exportedAt).toLocaleString('pt-BR')}? Isso SUBSTITUI todos os dados atuais (${state.shows.length} shows, ${state.expenses.length} despesas).`)) return;
    try {
      const d = migrateBackup(v.obj);
      await Promise.all([DB.clear('shows'), DB.clear('expenses'), DB.clear('categories')]);
      await DB.putMany('shows', d.shows || []);
      await DB.putMany('expenses', d.expenses || []);
      const cats = d.categories && d.categories.length ? d.categories : DEFAULT_CATEGORIES.map(name => ({ id: uid(), name }));
      await DB.putMany('categories', cats);
      await DB.saveMeta('version', F.BACKUP_VERSION);
      await loadState();
      status.textContent = `✅ Importado: ${d.shows.length} shows, ${d.expenses.length} despesas.`;
      toast('Backup restaurado com sucesso.');
      render();
    } catch (err) {
      console.error(err);
      status.textContent = '❌ Erro ao importar: ' + err.message;
    }
  };

  function migrateBackup(obj) {
    // migração segura entre versões (hoje só existe v1; estrutura preservada)
    const d = JSON.parse(JSON.stringify(obj.data));
    d.shows = d.shows || [];
    d.expenses = d.expenses || [];
    d.categories = d.categories || [];
    for (const s of d.shows) if (!Array.isArray(s.payments)) s.payments = [];
    return d;
  }

  /* ---------------- helpers de escape ---------------- */
  function escapeHTML(str) {
    return String(str || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function escapeAttr(str) { return escapeHTML(str); }

  /* ---------------- eventos ---------------- */
  $('#report-month').addEventListener('change', renderMonthlyReport);
  $('#report-year').addEventListener('change', renderMonthlyReport);
  $('#report-year-only').addEventListener('change', renderAnnualReport);

  /* ---------------- render geral ---------------- */
  function render() {
    renderDashboard();
    renderExpenses();
    renderShows();
    if (currentView === 'relatorios') renderReports();
  }

  /* ---------------- init ---------------- */
  (async function init() {
    await loadState();
    render();
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js').catch(err => console.warn('SW:', err));
    }
  })();
})();
