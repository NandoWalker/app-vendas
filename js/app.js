(function(){
  "use strict";

  // =====================================================================
  //  CONFIGURAÇÃO / ESTADO
  // =====================================================================
  var STORAGE_KEY = "confeitariaControleV1";        // mesma chave da versão antiga (dados continuam compatíveis)
  var OLD_KEY = "caderninhoVendasV1";
  var SAFETY_KEY = "confeitariaCopiaSeguranca";     // cópia automática antes de restaurar um backup
  var BACKUP_META_KEY = "confeitariaUltimoBackup";
  var INSTALL_DISMISS_KEY = "confeitariaInstalarDispensado";
  var SEED_DATA = window.SEED_DATA || {compras:[], receitas:[]};
  var PAGE_SIZE = 40;

  var state = emptyState();
  var editingVendaId = null, editingEncomendaId = null, editingClienteId = null, editingProdutoId = null, editingReceitaId = null;
  var linkEncomendaId = null;   // encomenda que está sendo lançada como venda
  var confirmDelete = {type:null, id:null};
  var cartVenda = [];
  var cartEncomenda = [];
  var cartReceita = [];
  var expandedClienteId = null;
  var vendasLimit = PAGE_SIZE;
  var STATUS_LABELS = {pendente:"Pendente", em_producao:"Em produção", pronto:"Pronto", entregue:"Entregue", cancelado:"Cancelado"};

  function emptyState(){ return {vendas:[], clientes:[], produtos:[], encomendas:[], compras:[], receitas:[], pagamentos:[]}; }

  // =====================================================================
  //  UTILITÁRIOS
  // =====================================================================
  function $(id){ return document.getElementById(id); }
  function uid(){ return Date.now().toString(36) + Math.random().toString(36).slice(2,8); }
  function isoFromDate(d){
    return d.getFullYear() + "-" + String(d.getMonth()+1).padStart(2,"0") + "-" + String(d.getDate()).padStart(2,"0");
  }
  function todayISO(){ return isoFromDate(new Date()); }
  function addDaysISO(n){ var d = new Date(); d.setDate(d.getDate()+n); return isoFromDate(d); }

  // Aceita "10", "10,5", "1.234,56", "1.000" (milhar), "R$ 12,00", "1.5"
  function parseValor(str){
    if(typeof str === "number") return isFinite(str) ? str : 0;
    if(typeof str !== "string" || str.trim()==="") return 0;
    var cleaned = str.trim().replace(/[^\d,.\-]/g,"");
    if(cleaned.indexOf(",") > -1 && cleaned.indexOf(".") > -1){ cleaned = cleaned.replace(/\./g,"").replace(",","."); }
    else if(cleaned.indexOf(",") > -1){ cleaned = cleaned.replace(",","."); }
    else if(/^\d{1,3}(\.\d{3})+$/.test(cleaned)){ cleaned = cleaned.replace(/\./g,""); }
    var n = parseFloat(cleaned);
    return isNaN(n) ? 0 : n;
  }
  function num(n){ n = (typeof n === "string") ? parseValor(n) : Number(n); return isFinite(n) ? n : 0; }
  function str(s){ return s == null ? "" : String(s); }
  function formatBRL(n){ return (n||0).toLocaleString("pt-BR",{style:"currency", currency:"BRL"}); }
  function formatQtd(n){ return (Number(n)||0).toLocaleString("pt-BR",{maximumFractionDigits:3}); }
  function formatInputNum(n){ return (n === "" || n == null) ? "" : String(n).replace(".",","); }
  function formatUnitCost(n){
    n = n || 0;
    if(Math.abs(n) >= 0.1 || n === 0) return formatBRL(n);
    var s = n.toFixed(4).replace(/0+$/,"").replace(/\.$/,"");
    var parts = s.split(".");
    var dec = parts[1] || "";
    while(dec.length < 2) dec += "0";
    return "R$ " + parts[0] + "," + dec;
  }
  function escapeHtml(s){
    return String(s==null?"":s).replace(/[&<>"']/g, function(c){ return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]; });
  }
  function formatDayLabel(iso){
    if(iso === todayISO()) return "Hoje";
    if(iso === addDaysISO(-1)) return "Ontem";
    var parts = iso.split("-").map(Number);
    var d = new Date(parts[0], parts[1]-1, parts[2]);
    var label = d.toLocaleDateString("pt-BR",{weekday:"short", day:"numeric", month:"short"});
    return label.charAt(0).toUpperCase() + label.slice(1);
  }
  function formatDateBR(iso){
    if(!iso) return "";
    return iso.split("-").reverse().join("/");
  }
  function entregaLabel(iso, aberta){
    var hoje = todayISO();
    if(iso === hoje) return '<span class="tag-hoje">Hoje</span>';
    if(iso === addDaysISO(1)) return 'Amanhã';
    if(aberta && iso < hoje) return '<span class="tag-atraso">'+formatDateBR(iso)+' · atrasada</span>';
    return formatDateBR(iso);
  }
  function attrFrom(e, name){
    var el = e.target && e.target.closest ? e.target.closest("["+name+"]") : null;
    return el ? el.getAttribute(name) : null;
  }
  function itensResumo(itens){
    return itens.map(function(it){ return formatQtd(it.quantidade)+'x '+escapeHtml(it.produto); }).join(", ");
  }

  var toastTimer = null;
  function showToast(msg, ms){
    var el = $("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function(){ el.classList.remove("show"); }, ms || 2200);
  }

  // =====================================================================
  //  NORMALIZAÇÃO (protege contra backups incompletos ou corrompidos)
  // =====================================================================
  var SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
  function normalizeState(src){
    var out = emptyState();
    if(!src || typeof src !== "object") return out;
    function arr(k){ return Array.isArray(src[k]) ? src[k].filter(function(x){ return x && typeof x === "object"; }) : []; }
    function isoOr(s, fb){ return (typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s)) ? s : fb; }
    var maps = {cli:{}, rec:{}, ven:{}};
    function fixId(map, id){
      var ok = (typeof id === "string" && SAFE_ID.test(id)) ? id : uid();
      if(id != null) map[String(id)] = ok;
      return ok;
    }
    function ref(map, id){
      if(id == null || id === "") return null;
      var k = String(id);
      if(map[k]) return map[k];
      return SAFE_ID.test(k) ? k : null;
    }
    function itensVenda(list){
      return (Array.isArray(list) ? list : []).filter(Boolean).map(function(it){
        return {produto:str(it.produto), quantidade:num(it.quantidade), precoUnit:num(it.precoUnit)};
      });
    }
    function somaItens(itens){ return itens.reduce(function(s,it){ return s + it.quantidade*it.precoUnit; },0); }

    out.clientes = arr("clientes").map(function(c){
      return Object.assign({}, c, {id:fixId(maps.cli, c.id), nome:str(c.nome), telefone:str(c.telefone), obs:str(c.obs)});
    });
    out.receitas = arr("receitas").map(function(r){
      return Object.assign({}, r, {
        id:fixId(maps.rec, r.id), nome:str(r.nome), rendimento:str(r.rendimento),
        margem1:num(r.margem1)||1.5, margem2:num(r.margem2)||2, unidades: num(r.unidades) > 0 ? num(r.unidades) : 0,
        itens:(Array.isArray(r.itens)?r.itens:[]).filter(Boolean).map(function(it){ return {etapa:str(it.etapa), insumoNome:str(it.insumoNome), quantidade:num(it.quantidade)}; })
      });
    });
    out.vendas = arr("vendas").map(function(v){
      var itens = itensVenda(v.itens);
      var forma = str(v.formaPagamento) || "Dinheiro";
      var status = (v.status === "fiado" || v.status === "pago") ? v.status : (forma === "Fiado" ? "fiado" : "pago");
      var total = (v.total != null && isFinite(Number(v.total))) ? Number(v.total) : somaItens(itens);
      return Object.assign({}, v, {id:fixId(maps.ven, v.id), data:isoOr(v.data, todayISO()), clienteId:ref(maps.cli, v.clienteId), clienteNome:str(v.clienteNome), itens:itens, total:total, formaPagamento:forma, status:status});
    });
    out.encomendas = arr("encomendas").map(function(e){
      var itens = itensVenda(e.itens);
      var total = (e.total != null && isFinite(Number(e.total))) ? Number(e.total) : somaItens(itens);
      return Object.assign({}, e, {
        id:fixId({}, e.id), clienteId:ref(maps.cli, e.clienteId), clienteNome:str(e.clienteNome), itens:itens, total:total,
        dataEntrega:isoOr(e.dataEntrega, todayISO()), status: STATUS_LABELS[e.status] ? e.status : "pendente",
        obs:str(e.obs), sinal:num(e.sinal), vendaGeradaId:ref(maps.ven, e.vendaGeradaId)
      });
    });
    out.pagamentos = arr("pagamentos").map(function(p){
      return Object.assign({}, p, {id:fixId({}, p.id), clienteId:ref(maps.cli, p.clienteId), data:isoOr(p.data, todayISO()), valor:num(p.valor), obs:str(p.obs), vendaId:ref(maps.ven, p.vendaId)});
    });
    out.produtos = arr("produtos").map(function(p){
      return Object.assign({}, p, {id:fixId({}, p.id), nome:str(p.nome), categoria:str(p.categoria), preco:num(p.preco), receitaId:ref(maps.rec, p.receitaId) || ""});
    });
    out.compras = arr("compras").map(function(c){
      return Object.assign({}, c, {id:fixId({}, c.id), data:isoOr(c.data, todayISO()), insumoNome:str(c.insumoNome), unidade:str(c.unidade), quantidade:num(c.quantidade), valorPago:num(c.valorPago)});
    });
    // Qual versão do catálogo (fichas/compras publicadas) estes dados já receberam
    var cat = src._catalogo;
    if(cat && typeof cat === "object" && !Array.isArray(cat)){
      out._catalogo = {
        versao: str(cat.versao).slice(0, 64),
        vistos: (Array.isArray(cat.vistos) ? cat.vistos : []).filter(function(id){ return typeof id === "string" && SAFE_ID.test(id); })
      };
    }
    return out;
  }
  function contarRegistros(s){
    return Object.keys(emptyState()).reduce(function(t,k){ return t + (Array.isArray(s[k]) ? s[k].length : 0); },0);
  }

  // =====================================================================
  //  PERSISTÊNCIA
  // =====================================================================
  function loadState(){
    var raw = null;
    try{ raw = localStorage.getItem(STORAGE_KEY); }catch(e){}
    if(raw){
      try{
        var parsed = JSON.parse(raw);
        if(parsed && typeof parsed === "object"){ state = normalizeState(parsed); return; }
      }catch(e){
        // Dados corrompidos: guarda o conteúdo original antes de qualquer coisa
        try{ localStorage.setItem(SAFETY_KEY + "_corrompido", raw); }catch(e2){}
      }
    }
    migrateOld();
    if(state.compras.length === 0 && state.receitas.length === 0){
      var seed = normalizeState(SEED_DATA);
      state.compras = seed.compras;
      state.receitas = seed.receitas;
    }
    saveState();
  }
  function migrateOld(){
    try{
      var raw = localStorage.getItem(OLD_KEY);
      if(!raw) return;
      var old = JSON.parse(raw);
      if(!Array.isArray(old) || old.length === 0) return;
      old.forEach(function(v){
        if(!v || !v.nome) return;
        var clienteId = findOrCreateCliente(v.nome);
        state.vendas.push({
          id: (typeof v.id === "string" && SAFE_ID.test(v.id)) ? v.id : uid(),
          data: v.data || todayISO(),
          clienteId: clienteId,
          clienteNome: String(v.nome),
          itens: [{produto: str(v.produto) || "Item", quantidade: 1, precoUnit: num(v.valor)}],
          total: num(v.valor),
          formaPagamento: "Dinheiro",
          status: "pago"
        });
        if(v.produto && !state.produtos.some(function(p){return p.nome.toLowerCase()===String(v.produto).toLowerCase();})){
          state.produtos.push({id:uid(), nome:String(v.produto), categoria:"", preco:num(v.valor), receitaId:""});
        }
      });
    }catch(e){}
  }

  var saveErrorShown = false;
  function saveState(){
    try{
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      saveErrorShown = false;
    }catch(e){
      if(!saveErrorShown){
        saveErrorShown = true;
        showToast("Atenção: não consegui salvar no aparelho! Faça um backup em arquivo agora.", 7000);
      }
    }
    if(fileHandle && fileStorageActive){ queueFileWrite(); }
  }

  // ---------- Armazenamento em arquivo (OneDrive, no computador) ----------
  var hasFS = (typeof window.showSaveFilePicker === "function" && typeof window.showOpenFilePicker === "function");
  var fileHandle = null;
  var fileStorageActive = false;
  var fileWriting = false, fileDirty = false;

  function idbOpen(){
    return new Promise(function(resolve, reject){
      var req = indexedDB.open("confeitariaFS", 1);
      req.onupgradeneeded = function(){ req.result.createObjectStore("kv"); };
      req.onsuccess = function(){ resolve(req.result); };
      req.onerror = function(){ reject(req.error); };
    });
  }
  function idbGet(key){
    return idbOpen().then(function(db){
      return new Promise(function(resolve){
        var g = db.transaction("kv","readonly").objectStore("kv").get(key);
        g.onsuccess = function(){ resolve(g.result || null); };
        g.onerror = function(){ resolve(null); };
      });
    }).catch(function(){ return null; });
  }
  function idbSet(key, value){
    return idbOpen().then(function(db){
      return new Promise(function(resolve){
        var tx = db.transaction("kv","readwrite");
        tx.objectStore("kv").put(value, key);
        tx.oncomplete = function(){ resolve(true); };
        tx.onerror = function(){ resolve(false); };
      });
    }).catch(function(){ return false; });
  }

  async function writeToFileHandle(){
    if(!fileHandle) return;
    try{
      var writable = await fileHandle.createWritable();
      await writable.write(JSON.stringify(state, null, 2));
      await writable.close();
    }catch(e){
      fileStorageActive = false;
      renderStorageCard();
      showToast("Não consegui gravar no arquivo conectado. Os dados continuam salvos no navegador.", 5000);
    }
  }
  // Grava em fila: nunca duas gravações ao mesmo tempo no mesmo arquivo
  async function queueFileWrite(){
    fileDirty = true;
    if(fileWriting) return;
    fileWriting = true;
    try{
      while(fileDirty && fileStorageActive){ fileDirty = false; await writeToFileHandle(); }
    } finally { fileWriting = false; }
  }
  async function loadFromFileHandle(){
    try{
      var file = await fileHandle.getFile();
      var text = await file.text();
      if(text && text.trim()){
        state = normalizeState(JSON.parse(text));
        try{ localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }catch(e){}
      } else {
        await writeToFileHandle();
      }
    }catch(e){
      showToast("Não consegui ler o arquivo conectado.");
    }
  }

  function renderStorageCard(){
    var statusEl = $("storage-status");
    var actionsEl = $("storage-actions");
    if(!hasFS){
      statusEl.textContent = "Os dados ficam salvos neste aparelho. No computador (Chrome ou Edge) também dá pra conectar um arquivo numa pasta do OneDrive para sincronizar.";
      actionsEl.innerHTML = "";
      return;
    }
    if(fileStorageActive && fileHandle){
      statusEl.innerHTML = 'Conectado — os dados salvam automaticamente em <strong>'+escapeHtml(fileHandle.name)+'</strong>. Se esse arquivo estiver numa pasta do OneDrive, ele sincroniza sozinho.';
      actionsEl.innerHTML = '<button type="button" class="btn-ghost" id="btn-storage-disconnect">Desconectar</button>';
    } else if(fileHandle && !fileStorageActive){
      statusEl.innerHTML = 'Havia um arquivo conectado (<strong>'+escapeHtml(fileHandle.name)+'</strong>), mas preciso que você autorize de novo.';
      actionsEl.innerHTML = '<button type="button" class="btn-primary" id="btn-storage-reconnect">Reconectar</button>';
    } else {
      statusEl.textContent = "Os dados estão salvos só neste navegador. Você pode conectar um arquivo dentro da sua pasta do OneDrive pra manter tudo sincronizado e com backup automático.";
      actionsEl.innerHTML = '<button type="button" class="btn-ghost" id="btn-storage-new">Criar arquivo novo</button><button type="button" class="btn-ghost" id="btn-storage-open">Usar arquivo existente</button>';
    }
  }
  $("storage-actions").addEventListener("click", async function(e){
    var btn = e.target.closest("button"); if(!btn) return;
    try{
      if(btn.id === "btn-storage-disconnect"){
        fileHandle = null; fileStorageActive = false;
        await idbSet("fileHandle", null);
        renderStorageCard();
        showToast("Desconectado. Voltando a salvar só neste navegador.");
      } else if(btn.id === "btn-storage-reconnect"){
        var perm = await fileHandle.requestPermission({mode:"readwrite"});
        if(perm === "granted"){
          fileStorageActive = true;
          await loadFromFileHandle();
          renderAll(); renderStorageCard();
          showToast("Reconectado!");
          aplicarCatalogo();
        } else { showToast("Permissão não concedida."); }
      } else if(btn.id === "btn-storage-new"){
        var handle = await window.showSaveFilePicker({suggestedName:"caderninho-dados.json", types:[{description:"JSON", accept:{"application/json":[".json"]}}]});
        fileHandle = handle; fileStorageActive = true;
        await idbSet("fileHandle", handle);
        await writeToFileHandle();
        renderStorageCard();
        showToast("Arquivo criado e conectado! Escolha uma pasta do OneDrive pra manter sincronizado.", 4000);
      } else if(btn.id === "btn-storage-open"){
        var handles = await window.showOpenFilePicker({types:[{description:"JSON", accept:{"application/json":[".json"]}}]});
        var h = handles[0];
        var p = await h.requestPermission({mode:"readwrite"});
        if(p !== "granted"){ showToast("Permissão não concedida."); return; }
        fileHandle = h; fileStorageActive = true;
        await idbSet("fileHandle", h);
        await loadFromFileHandle();
        resetAllForms();
        renderAll(); renderStorageCard();
        showToast("Conectado! Os dados desse arquivo foram carregados.");
        aplicarCatalogo();
      }
    }catch(err){
      if(err && err.name === "AbortError") return; // usuário cancelou a janela
      showToast("Não deu certo. Tente de novo.");
    }
  });

  async function initFileStorage(){
    if(!hasFS){ renderStorageCard(); return; }
    try{
      var handle = await idbGet("fileHandle");
      if(handle){
        fileHandle = handle;
        var perm = await handle.queryPermission({mode:"readwrite"});
        if(perm === "granted"){
          fileStorageActive = true;
          await loadFromFileHandle();
          renderAll();
        }
      }
    }catch(e){}
    renderStorageCard();
  }

  // Pede ao navegador para não apagar os dados sozinho (ex.: celular com pouco espaço)
  function requestPersistentStorage(){
    var el = $("storage-persist");
    if(!(navigator.storage && navigator.storage.persist && navigator.storage.persisted)) return;
    navigator.storage.persisted().then(function(p){ return p || navigator.storage.persist(); }).then(function(ok){
      el.textContent = ok
        ? "✓ Armazenamento protegido: o navegador não apaga os dados por conta própria."
        : "O navegador pode apagar os dados se o aparelho ficar sem espaço. Instale o app e faça backups.";
    }).catch(function(){});
  }

  // =====================================================================
  //  REGRAS DE NEGÓCIO
  // =====================================================================
  function idsClientes(){ var s = {}; state.clientes.forEach(function(c){ s[c.id] = true; }); return s; }
  // Cria cliente. Se existir histórico "órfão" (de um cliente removido) com o mesmo nome, reaproveita o vínculo.
  function createCliente(nome, telefone, obs){
    var key = nome.trim().toLowerCase();
    var ids = idsClientes();
    var orfa = state.vendas.concat(state.encomendas).find(function(v){
      return v.clienteId && !ids[v.clienteId] && (v.clienteNome||"").trim().toLowerCase() === key;
    });
    var novo = {id: orfa ? orfa.clienteId : uid(), nome:nome.trim(), telefone:telefone||"", obs:obs||""};
    state.clientes.push(novo);
    return novo;
  }
  function findClienteByNome(nome){
    var key = (nome||"").trim().toLowerCase();
    return state.clientes.find(function(c){ return c.nome.trim().toLowerCase() === key; });
  }
  function findOrCreateCliente(nome){
    var nomeTrim = (nome||"").trim();
    if(!nomeTrim) return null;
    var existing = findClienteByNome(nomeTrim);
    return existing ? existing.id : createCliente(nomeTrim).id;
  }
  function findProdutoByNome(nome){
    var key = (nome||"").trim().toLowerCase();
    if(!key) return null;
    return state.produtos.find(function(p){ return p.nome.trim().toLowerCase() === key; }) || null;
  }

  function computeSaldoCliente(clienteId){
    var deve = state.vendas.filter(function(v){return v.clienteId===clienteId && v.status==="fiado";}).reduce(function(s,v){return s+v.total;},0);
    var pago = state.pagamentos.filter(function(p){return p.clienteId===clienteId;}).reduce(function(s,p){return s+p.valor;},0);
    return deve - pago;
  }
  // Saldo de todos os clientes, inclusive de clientes removidos que ainda tinham fiado
  function listaSaldos(){
    var map = {};
    function get(id, nome){
      if(!map[id]) map[id] = {clienteId:id, nome:nome||"", saldo:0};
      else if(!map[id].nome && nome) map[id].nome = nome;
      return map[id];
    }
    state.clientes.forEach(function(c){ get(c.id, c.nome); });
    state.vendas.forEach(function(v){ if(v.status === "fiado" && v.clienteId) get(v.clienteId, v.clienteNome).saldo += v.total; });
    state.pagamentos.forEach(function(p){ if(p.clienteId) get(p.clienteId, "").saldo -= p.valor; });
    return Object.keys(map).map(function(k){ return map[k]; });
  }
  function totalAReceber(){
    return listaSaldos().reduce(function(s,c){ return s + (c.saldo > 0.004 ? c.saldo : 0); },0);
  }

  function insumoKey(nome){ return (nome||"").trim().toLowerCase(); }
  function computeInsumoStats(nome){
    var key = insumoKey(nome);
    var compras = state.compras.filter(function(c){ return insumoKey(c.insumoNome) === key; });
    if(compras.length === 0) return {custoUltimo:0, custoMedio:0, unidade:""};
    var withCusto = compras.map(function(c){ return {data:c.data||"", unidade:c.unidade, custo: c.quantidade>0 ? c.valorPago/c.quantidade : 0}; });
    var soma = withCusto.reduce(function(s,c){return s+c.custo;},0);
    var custoMedio = soma / withCusto.length;
    var ordenado = withCusto.slice().sort(function(a,b){ return a.data.localeCompare(b.data); });
    var ultimo = ordenado[ordenado.length-1];
    return {custoUltimo: ultimo.custo, custoMedio: custoMedio, unidade: ultimo.unidade};
  }
  function listaInsumosUnicos(){
    var vistos = {}, nomes = [];
    state.compras.forEach(function(c){ var k = insumoKey(c.insumoNome); if(k && !vistos[k]){ vistos[k] = true; nomes.push(c.insumoNome.trim()); } });
    return nomes.sort(function(a,b){return a.localeCompare(b, "pt-BR");});
  }
  function computeReceitaCustos(receita){
    var custoTotalUltimo = 0, custoTotalMedio = 0;
    (receita.itens||[]).forEach(function(it){
      var stats = computeInsumoStats(it.insumoNome);
      custoTotalUltimo += (it.quantidade||0) * stats.custoUltimo;
      custoTotalMedio += (it.quantidade||0) * stats.custoMedio;
    });
    var m1 = receita.margem1 || 1.5, m2 = receita.margem2 || 2;
    var u = Number(receita.unidades) > 0 ? Number(receita.unidades) : 0;
    return {custoTotalUltimo:custoTotalUltimo, custoTotalMedio:custoTotalMedio, precoSugerido1:custoTotalUltimo*m1, precoSugerido2:custoTotalUltimo*m2,
      unidades:u, custoUnidade: u ? custoTotalUltimo/u : 0, precoUnidade1: u ? custoTotalUltimo*m1/u : 0, precoUnidade2: u ? custoTotalUltimo*m2/u : 0};
  }
  // "Por unidade (14 un): custo R$ 3,06 · 1,5x R$ 4,60 · 2x R$ 6,13"
  function linhaPorUnidade(c, m1, m2){
    if(!c.unidades) return "";
    return '<div class="receita-unid">Por unidade ('+formatQtd(c.unidades)+' un): custo <b class="num">'+formatBRL(c.custoUnidade)+'</b> · '
      + formatQtd(m1)+'x <b class="num">'+formatBRL(c.precoUnidade1)+'</b> · '+formatQtd(m2)+'x <b class="num">'+formatBRL(c.precoUnidade2)+'</b></div>';
  }

  // Link do WhatsApp (formato brasileiro: DDD + número; adiciona o 55 se faltar)
  function whatsLink(telefone, msg){
    var d = String(telefone||"").replace(/\D/g,"").replace(/^0+/,"");
    if(d.length === 10 || d.length === 11) d = "55" + d;
    else if(!(d.length >= 12 && d.length <= 13 && d.indexOf("55") === 0)) return "";
    return "https://wa.me/" + d + (msg ? "?text=" + encodeURIComponent(msg) : "");
  }

  // =====================================================================
  //  NAVEGAÇÃO ENTRE ABAS (com suporte ao botão "voltar" do celular)
  // =====================================================================
  var TABS = ["painel","vendas","encomendas","clientes","produtos","custos","config"];
  var currentTab = "painel";
  function tabFromHash(){ var h = location.hash.replace("#",""); return TABS.indexOf(h) > -1 ? h : "painel"; }
  function showTab(tab){
    if(TABS.indexOf(tab) < 0) tab = "painel";
    var changed = tab !== currentTab;
    currentTab = tab;
    if(changed) confirmDelete = {type:null, id:null};
    TABS.forEach(function(t){ $("view-"+t).hidden = (t !== tab); });
    document.querySelectorAll("nav.bottomnav button").forEach(function(b){
      var on = b.getAttribute("data-tab") === tab;
      b.classList.toggle("active", on);
      if(on) b.setAttribute("aria-current","page"); else b.removeAttribute("aria-current");
    });
    renderAll();
    if(changed) window.scrollTo(0,0);
  }
  function navigateTo(tab){
    if(tab === currentTab){ window.scrollTo({top:0, behavior:"smooth"}); return; }
    var st = history.state || {};
    // Formulário aberto ocupa uma entrada no histórico: volta dela antes de trocar de aba (o rascunho fica guardado)
    if(st.form){ navPendente = tab; history.back(); return; }
    var url = tab === "painel" ? location.pathname + location.search : "#" + tab;
    if(tab === "painel" && st.fromPainel){ history.back(); return; } // o "popstate" mostra o painel
    try{
      if(currentTab === "painel") history.pushState({tab:tab, fromPainel:true}, "", url);
      else history.replaceState({tab:tab, fromPainel:!!st.fromPainel}, "", url);
    }catch(e){}
    showTab(tab);
    // Voltando para uma aba com formulário aberto: o "voltar" do celular volta a fechar o formulário
    var v = $("view-" + tab);
    if(v && v.classList.contains("editando")) marcarFormNoHistorico();
  }
  var navPendente = null, ignorarPop = 0;
  window.addEventListener("popstate", function(){
    if(ignorarPop > 0){ ignorarPop--; return; }
    if(navPendente){ var t = navPendente; navPendente = null; navigateTo(t); return; }
    var alvo = tabFromHash();
    // "Voltar" do celular com formulário aberto: fecha o formulário e continua na aba
    if(alvo === currentTab && !(history.state || {}).form) fecharFormDaAba(currentTab);
    showTab(alvo);
  });
  document.querySelectorAll("nav.bottomnav button").forEach(function(btn){
    btn.addEventListener("click", function(){ navigateTo(btn.getAttribute("data-tab")); });
  });
  document.querySelectorAll(".pill-nav button").forEach(function(btn){
    btn.addEventListener("click", function(){
      var sub = btn.getAttribute("data-sub");
      $("sub-compras").hidden = (sub !== "compras");
      $("sub-receitas").hidden = (sub !== "receitas");
      document.querySelectorAll(".pill-nav button").forEach(function(b){
        b.classList.toggle("active", b===btn);
        b.setAttribute("aria-selected", b===btn ? "true" : "false");
      });
    });
  });

  // Nos formulários com itens, "Enter"/"Ir" do teclado do celular passa para o próximo campo
  // em vez de registrar a venda sem querer.
  function preventEnterSubmit(form){
    form.addEventListener("keydown", function(e){
      if(e.key !== "Enter") return;
      var t = e.target;
      if(t.tagName !== "INPUT" || t.type === "submit" || t.type === "button") return;
      e.preventDefault();
      var els = Array.prototype.filter.call(form.querySelectorAll("input, select"), function(x){
        return !x.disabled && x.type !== "hidden" && x.type !== "file" && x.offsetParent !== null;
      });
      var i = els.indexOf(t);
      if(i > -1 && els[i+1]) els[i+1].focus(); else t.blur();
    });
  }
  // ---------- Formulários: abrem sob demanda e escondem a lista enquanto abertos ----------
  var FORM_VIEW = {venda:"view-vendas", encomenda:"view-encomendas", cliente:"view-clientes", produto:"view-produtos", receita:"view-custos", compra:"view-custos"};
  var FORM_PRIMEIRO = {venda:"venda-cliente", encomenda:"encomenda-cliente", cliente:"cliente-nome", produto:"produto-nome", receita:"receita-nome", compra:"compra-insumo"};
  var FORM_RESET = {};   // preenchido mais abaixo, quando as funções de cada formulário existem
  function marcarFormNoHistorico(){
    try{
      var st = history.state || {};
      if(!st.form) history.pushState(Object.assign({}, st, {form:true}), "", location.href);
    }catch(e){}
  }
  function abrirForm(tipo, focar){
    var v = $(FORM_VIEW[tipo]);
    v.classList.add("editando");
    v.setAttribute("data-form", tipo);
    confirmDelete = {type:null, id:null};
    marcarFormNoHistorico();
    if(focar){ var campo = $(FORM_PRIMEIRO[tipo]); if(campo) try{ campo.focus({preventScroll:true}); }catch(e){ campo.focus(); } }
    window.scrollTo(0, 0);
  }
  // Fecha (e limpa) o formulário. semHistorico: quando quem fechou foi o próprio "voltar".
  function fecharForm(tipo, semHistorico){
    var v = $(FORM_VIEW[tipo]);
    if(FORM_RESET[tipo]) FORM_RESET[tipo]();
    if(!v.classList.contains("editando") || v.getAttribute("data-form") !== tipo) return;
    v.classList.remove("editando");
    v.removeAttribute("data-form");
    if(!semHistorico && (history.state || {}).form){ ignorarPop++; history.back(); }
    window.scrollTo(0, 0);
  }
  function fecharFormDaAba(tab){
    var v = $("view-" + tab);
    var tipo = v && v.getAttribute("data-form");
    if(tipo) fecharForm(tipo, true);
  }
  function fecharTodosForms(){
    Object.keys(FORM_VIEW).forEach(function(t){
      var v = $(FORM_VIEW[t]);
      v.classList.remove("editando");
      v.removeAttribute("data-form");
    });
    try{ var st = history.state || {}; if(st.form) history.replaceState(Object.assign({}, st, {form:false}), "", location.href); }catch(e){}
  }
  document.addEventListener("click", function(e){
    var novo = attrFrom(e, "data-novo");
    if(novo && FORM_VIEW[novo]){ FORM_RESET[novo](); abrirForm(novo, true); return; }
    var fechar = attrFrom(e, "data-fechar");
    if(fechar && FORM_VIEW[fechar]) fecharForm(fechar);
  });
  // Atalhos do Painel: vão direto para o formulário (se já houver um rascunho, ele é mantido)
  document.addEventListener("click", function(e){
    var tipo = attrFrom(e, "data-atalho");
    if(!tipo || !FORM_VIEW[tipo]) return;
    var v = $(FORM_VIEW[tipo]);
    var temRascunho = v.classList.contains("editando") && v.getAttribute("data-form") === tipo;
    navigateTo(tipo === "venda" ? "vendas" : "encomendas");
    if(!temRascunho){ FORM_RESET[tipo](); abrirForm(tipo, true); }
  });
  // Busca sem diferenciar maiúsculas nem acentos ("maca" acha "Maçã")
  function norm(s){ return String(s == null ? "" : s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim(); }
  function termoBusca(id){ return norm($(id).value); }

  // =====================================================================
  //  LINHAS DE ITENS (compartilhado por venda e encomenda)
  // =====================================================================
  function newCartItem(){ return {produto:"", quantidade:1, precoUnit:0, autoPreco:false}; }
  function cloneItems(itens){ return itens.map(function(it){ return {produto:it.produto, quantidade:it.quantidade, precoUnit:it.precoUnit, autoPreco:false}; }); }
  function cleanItems(items){
    return items.filter(function(it){ return it.produto.trim() && (Number(it.quantidade)||0) > 0; })
      .map(function(it){ return {produto:it.produto.trim(), quantidade:Number(it.quantidade)||0, precoUnit:Number(it.precoUnit)||0}; });
  }
  function cartRowHtml(item, idx){
    return '<div class="cart-row" data-idx="'+idx+'">'
      + '<input class="c-prod" type="text" data-field="produto" value="'+escapeHtml(item.produto)+'" placeholder="Produto" list="lista-produtos-catalogo" autocomplete="off" autocapitalize="sentences" enterkeyhint="next" aria-label="Produto">'
      + '<div class="c-qtd valor-wrap"><span>Qtd</span><input type="text" data-field="quantidade" value="'+escapeHtml(formatInputNum(item.quantidade))+'" inputmode="decimal" placeholder="1" enterkeyhint="next" aria-label="Quantidade"></div>'
      + '<div class="c-preco valor-wrap"><span>R$</span><input type="text" data-field="precoUnit" value="'+(item.precoUnit?escapeHtml(formatInputNum(item.precoUnit)):"")+'" inputmode="decimal" placeholder="0,00" enterkeyhint="next" aria-label="Preço unitário"></div>'
      + '<button type="button" class="rm" data-rm="'+idx+'" aria-label="Remover item">✕</button>'
      + '</div>';
  }
  function renderCart(containerId, items){
    $(containerId).innerHTML = items.map(cartRowHtml).join("");
  }
  function cartTotal(items){
    return items.reduce(function(s,it){ return s + (Number(it.quantidade)||0) * (Number(it.precoUnit)||0); },0);
  }
  // Liga os eventos UMA vez só. getItems() sempre devolve o carrinho atual.
  function wireCart(containerId, totalId, getItems){
    var el = $(containerId);
    function refreshTotal(){ $(totalId).textContent = formatBRL(cartTotal(getItems())); }
    el.addEventListener("focusin", function(e){
      var field = e.target.getAttribute("data-field");
      if(field === "quantidade" || field === "precoUnit"){
        var t = e.target;
        setTimeout(function(){ try{ t.select(); }catch(_){} }, 0);
      }
    });
    el.addEventListener("input", function(e){
      var field = e.target.getAttribute("data-field");
      if(!field) return;
      var row = e.target.closest(".cart-row");
      if(!row) return;
      var items = getItems();
      var item = items[parseInt(row.getAttribute("data-idx"),10)];
      if(!item) return;
      if(field === "produto"){
        item.produto = e.target.value;
        var match = findProdutoByNome(e.target.value);
        // Preenche o preço do catálogo se o campo estiver vazio ou se o preço anterior também veio do catálogo
        if(match && (!item.precoUnit || item.autoPreco)){
          item.precoUnit = match.preco;
          item.autoPreco = true;
          row.querySelector('[data-field="precoUnit"]').value = formatInputNum(match.preco);
        }
      } else if(field === "quantidade"){
        item.quantidade = parseValor(e.target.value);
      } else if(field === "precoUnit"){
        item.precoUnit = parseValor(e.target.value);
        item.autoPreco = false;
      }
      refreshTotal();
    });
    el.addEventListener("click", function(e){
      var rm = attrFrom(e, "data-rm");
      if(rm == null) return;
      var items = getItems();
      items.splice(parseInt(rm,10),1);
      if(items.length === 0) items.push(newCartItem());
      renderCart(containerId, items);
      refreshTotal();
    });
  }
  wireCart("venda-itens","venda-total",function(){ return cartVenda; });
  wireCart("encomenda-itens","encomenda-total",function(){ return cartEncomenda; });

  function addCartRow(containerId, items){
    items.push(newCartItem());
    renderCart(containerId, items);
    var rows = $(containerId).querySelectorAll('[data-field="produto"]');
    if(rows.length) rows[rows.length-1].focus();
  }
  $("venda-add-item").addEventListener("click", function(){ addCartRow("venda-itens", cartVenda); });
  $("encomenda-add-item").addEventListener("click", function(){ addCartRow("encomenda-itens", cartEncomenda); });

  // =====================================================================
  //  VENDAS
  // =====================================================================
  var elVendaForm = $("venda-form");
  preventEnterSubmit(elVendaForm);
  function resetVendaForm(){
    editingVendaId = null;
    linkEncomendaId = null;
    elVendaForm.reset();
    $("venda-data").value = todayISO();
    cartVenda = [newCartItem()];
    renderCart("venda-itens", cartVenda);
    $("venda-total").textContent = formatBRL(0);
    $("venda-form-title").textContent = "Nova venda";
    $("venda-btn-submit").textContent = "Registrar venda";
    $("venda-link-note").hidden = true;
  }
  elVendaForm.addEventListener("submit", function(e){
    e.preventDefault();
    var nome = $("venda-cliente").value.trim();
    var itens = cleanItems(cartVenda);
    if(!nome || itens.length === 0){ showToast("Preencha o cliente e ao menos um item."); return; }
    var clienteId = findOrCreateCliente(nome);
    var forma = $("venda-pagamento").value;
    var total = cartTotal(itens);
    var data = $("venda-data").value || todayISO();
    var status = forma === "Fiado" ? "fiado" : "pago";
    if(editingVendaId){
      state.vendas = state.vendas.map(function(v){
        return v.id === editingVendaId ? Object.assign({}, v, {clienteId:clienteId, clienteNome:nome, itens:itens, total:total, formaPagamento:forma, status:status, data:data}) : v;
      });
      showToast("Venda atualizada.");
    } else {
      var venda = {id:uid(), data:data, clienteId:clienteId, clienteNome:nome, itens:itens, total:total, formaPagamento:forma, status:status};
      var enc = linkEncomendaId ? state.encomendas.find(function(x){ return x.id === linkEncomendaId; }) : null;
      if(enc){
        venda.encomendaId = enc.id;
        enc.vendaGeradaId = venda.id;
        enc.status = "entregue";
        // Se ficou no fiado, o sinal já recebido abate a dívida
        if(status === "fiado" && enc.sinal > 0){
          state.pagamentos.push({id:uid(), clienteId:clienteId, data:data, valor:Math.min(enc.sinal, total), obs:"Sinal da encomenda", vendaId:venda.id});
        }
      }
      state.vendas.push(venda);
      showToast(enc ? "Venda registrada e encomenda entregue!" : "Venda registrada!");
    }
    saveState();
    fecharForm("venda");
    renderAll();
  });
  $("venda-btn-cancel").addEventListener("click", function(){ fecharForm("venda"); });

  function sortVendasDesc(a,b){ return (b.data+b.id).localeCompare(a.data+a.id); }
  function filtrarVendas(){
    var termo = termoBusca("venda-busca");
    return state.vendas.filter(function(v){
      if(!termo) return true;
      return norm(v.clienteNome).indexOf(termo) > -1 || v.itens.some(function(it){ return norm(it.produto).indexOf(termo) > -1; });
    }).sort(sortVendasDesc);
  }
  function vendaBadge(v, saldos){
    if(v.status !== "fiado") return '<span class="badge pago">Pago</span>';
    var s = saldos[v.clienteId];
    if(s != null && s <= 0.004) return '<span class="badge pago">Fiado · quitado</span>';
    return '<span class="badge fiado">Fiado</span>';
  }
  function renderVendas(){
    var lista = filtrarVendas();
    var todayS = todayISO(), mesAtual = todayS.slice(0,7);
    $("v-stat-hoje").textContent = formatBRL(state.vendas.filter(function(v){return v.data===todayS;}).reduce(function(s,v){return s+v.total;},0));
    $("v-stat-mes").textContent = formatBRL(state.vendas.filter(function(v){return v.data.slice(0,7)===mesAtual;}).reduce(function(s,v){return s+v.total;},0));
    $("v-stat-qtd").textContent = String(state.vendas.length);
    $("v-stat-fiado").textContent = formatBRL(totalAReceber());

    var saldos = {};
    listaSaldos().forEach(function(c){ saldos[c.clienteId] = c.saldo; });
    var visiveis = lista.slice(0, vendasLimit);
    var grupos = {}, ordemDatas = [];
    visiveis.forEach(function(v){
      if(!grupos[v.data]){ grupos[v.data] = []; ordemDatas.push(v.data); }
      grupos[v.data].push(v);
    });
    var totaisDia = {};
    lista.forEach(function(v){ totaisDia[v.data] = (totaisDia[v.data]||0) + v.total; });

    var html = "";
    if(lista.length === 0) html = '<div class="empty-note">'+(state.vendas.length ? "Nenhuma venda encontrada." : "Nenhuma venda registrada ainda.")+'</div>';
    ordemDatas.forEach(function(dataKey){
      html += '<div class="day-group"><div class="day-head"><span>'+formatDayLabel(dataKey)+'</span><span class="day-total num">'+formatBRL(totaisDia[dataKey])+'</span></div>';
      grupos[dataKey].forEach(function(v){
        if(confirmDelete.type === "venda" && confirmDelete.id === v.id){
          html += confirmRowHtml("Excluir venda de "+v.clienteNome+"?", "venda:"+v.id, "Excluir");
          return;
        }
        html += '<div class="item-card">'
          + '<div class="item-top"><div class="who"><div class="nome">'+escapeHtml(v.clienteNome)+'</div><div class="sub">'+itensResumo(v.itens)+(v.encomendaId?' · 📦 encomenda':'')+'</div></div>'
          + '<div class="valor num">'+formatBRL(v.total)+'</div></div>'
          + '<div class="item-detail"><div><span>'+escapeHtml(v.formaPagamento)+'</span>'+vendaBadge(v, saldos)+'</div></div>'
          + '<div class="item-actions"><button type="button" class="icon-btn" data-edit-venda="'+v.id+'" aria-label="Editar venda">✎</button><button type="button" class="icon-btn" data-del="venda:'+v.id+'" aria-label="Excluir venda">✕</button></div>'
          + '</div>';
      });
      html += '</div>';
    });
    $("lista-vendas").innerHTML = html;
    renderVendasTable(lista, visiveis, saldos);
    $("vendas-more").hidden = lista.length <= vendasLimit;
  }
  function renderVendasTable(lista, visiveis, saldos){
    var html = '<table class="tabela-vendas"><thead><tr><th>Data</th><th>Cliente</th><th>Itens</th><th>Pagamento</th><th>Status</th><th class="num">Total</th><th></th></tr></thead><tbody>';
    if(visiveis.length === 0){
      html += '<tr><td colspan="7"><div class="empty-note">Nenhuma venda registrada ainda.</div></td></tr>';
    }
    var totalFiltrado = lista.reduce(function(s,v){ return s+v.total; },0);
    visiveis.forEach(function(v){
      if(confirmDelete.type === "venda" && confirmDelete.id === v.id){
        html += '<tr><td colspan="7">'+confirmRowHtml("Excluir venda de "+v.clienteNome+"?", "venda:"+v.id, "Excluir")+'</td></tr>';
        return;
      }
      html += '<tr>'
        + '<td class="num">'+formatDateBR(v.data)+'</td>'
        + '<td>'+escapeHtml(v.clienteNome)+'</td>'
        + '<td>'+itensResumo(v.itens)+'</td>'
        + '<td>'+escapeHtml(v.formaPagamento)+'</td>'
        + '<td>'+vendaBadge(v, saldos)+'</td>'
        + '<td class="num">'+formatBRL(v.total)+'</td>'
        + '<td style="white-space:nowrap; text-align:right;"><button type="button" class="icon-btn" data-edit-venda="'+v.id+'" aria-label="Editar venda">✎</button> <button type="button" class="icon-btn" data-del="venda:'+v.id+'" aria-label="Excluir venda">✕</button></td>'
        + '</tr>';
    });
    html += '</tbody>';
    if(lista.length > 0){
      html += '<tfoot><tr><td colspan="5" style="text-align:right; font-weight:700;">Total'+(lista.length>visiveis.length?' (todas as '+lista.length+' vendas filtradas)':'')+'</td><td class="num" style="font-weight:700;">'+formatBRL(totalFiltrado)+'</td><td></td></tr></tfoot>';
    }
    html += '</table>';
    $("lista-vendas-table").innerHTML = html;
  }
  $("venda-busca").addEventListener("input", function(){ vendasLimit = PAGE_SIZE; renderVendas(); });
  $("btn-vendas-more").addEventListener("click", function(){ vendasLimit += PAGE_SIZE; renderVendas(); });
  function onVendasListClick(e){
    var editId = attrFrom(e, "data-edit-venda");
    if(editId){
      var v = state.vendas.find(function(x){return x.id===editId;});
      if(!v) return;
      resetVendaForm();
      editingVendaId = v.id;
      $("venda-cliente").value = v.clienteNome;
      $("venda-pagamento").value = v.formaPagamento;
      $("venda-data").value = v.data;
      cartVenda = cloneItems(v.itens);
      if(cartVenda.length === 0) cartVenda.push(newCartItem());
      renderCart("venda-itens", cartVenda);
      $("venda-total").textContent = formatBRL(cartTotal(cartVenda));
      $("venda-form-title").textContent = "Editar venda";
      $("venda-btn-submit").textContent = "Salvar alteração";
      abrirForm("venda");
      return;
    }
    handleDeleteClicks(e);
  }
  $("lista-vendas").addEventListener("click", onVendasListClick);
  $("lista-vendas-table").addEventListener("click", onVendasListClick);

  // ---------- confirmação de exclusão (genérico) ----------
  function confirmRowHtml(texto, key, verbo){
    return '<div class="confirm-row"><span>'+escapeHtml(texto)+'</span><button type="button" class="yes" data-del-yes="'+key+'">'+verbo+'</button><button type="button" class="no" data-del-no="1">Cancelar</button></div>';
  }
  function handleDeleteClicks(e){
    var delKey = attrFrom(e, "data-del");
    var yesKey = attrFrom(e, "data-del-yes");
    var noKey = attrFrom(e, "data-del-no");
    if(delKey){
      var parts = delKey.split(":");
      confirmDelete = {type:parts[0], id:parts[1]};
      renderAll();
    } else if(yesKey){
      var p2 = yesKey.split(":");
      doDelete(p2[0], p2[1]);
      confirmDelete = {type:null, id:null};
      renderAll();
    } else if(noKey){
      confirmDelete = {type:null, id:null};
      renderAll();
    }
  }
  function doDelete(type, id){
    if(type === "venda"){
      state.vendas = state.vendas.filter(function(v){return v.id!==id;});
      state.pagamentos = state.pagamentos.filter(function(p){ return p.vendaId !== id; });
      state.encomendas.forEach(function(enc){ if(enc.vendaGeradaId === id) enc.vendaGeradaId = null; });
      if(editingVendaId===id) fecharForm("venda");
      showToast("Venda excluída.");
    }
    if(type === "encomenda"){ state.encomendas = state.encomendas.filter(function(v){return v.id!==id;}); if(editingEncomendaId===id) fecharForm("encomenda"); if(linkEncomendaId===id) fecharForm("venda"); showToast("Encomenda excluída."); }
    if(type === "cliente"){ state.clientes = state.clientes.filter(function(v){return v.id!==id;}); if(editingClienteId===id) fecharForm("cliente"); showToast("Cliente removido."); }
    if(type === "pagamento"){ state.pagamentos = state.pagamentos.filter(function(p){return p.id!==id;}); showToast("Pagamento excluído."); }
    if(type === "produto"){ state.produtos = state.produtos.filter(function(v){return v.id!==id;}); if(editingProdutoId===id) fecharForm("produto"); showToast("Produto removido."); }
    if(type === "receita"){
      state.receitas = state.receitas.filter(function(v){return v.id!==id;});
      state.produtos.forEach(function(p){ if(p.receitaId === id) p.receitaId = ""; });
      if(editingReceitaId===id) fecharForm("receita");
      showToast("Ficha técnica removida.");
    }
    if(type === "compra"){ state.compras = state.compras.filter(function(v){return v.id!==id;}); showToast("Compra removida."); }
    saveState();
  }

  // =====================================================================
  //  ENCOMENDAS
  // =====================================================================
  var elEncomendaForm = $("encomenda-form");
  preventEnterSubmit(elEncomendaForm);
  function resetEncomendaForm(){
    editingEncomendaId = null;
    elEncomendaForm.reset();
    $("encomenda-entrega").value = todayISO();
    cartEncomenda = [newCartItem()];
    renderCart("encomenda-itens", cartEncomenda);
    $("encomenda-total").textContent = formatBRL(0);
    $("encomenda-form-title").textContent = "Nova encomenda";
    $("encomenda-btn-submit").textContent = "Registrar encomenda";
  }
  elEncomendaForm.addEventListener("submit", function(e){
    e.preventDefault();
    var nome = $("encomenda-cliente").value.trim();
    var itens = cleanItems(cartEncomenda);
    if(!nome || itens.length === 0){ showToast("Preencha o cliente e ao menos um item."); return; }
    var clienteId = findOrCreateCliente(nome);
    var total = cartTotal(itens);
    var entrega = $("encomenda-entrega").value || todayISO();
    var sinal = parseValor($("encomenda-sinal").value);
    var obs = $("encomenda-obs").value.trim();
    if(editingEncomendaId){
      state.encomendas = state.encomendas.map(function(v){
        return v.id === editingEncomendaId ? Object.assign({}, v, {clienteId:clienteId, clienteNome:nome, itens:itens, total:total, dataEntrega:entrega, sinal:sinal, obs:obs}) : v;
      });
      showToast("Encomenda atualizada.");
    } else {
      state.encomendas.push({id:uid(), clienteId:clienteId, clienteNome:nome, itens:itens, total:total, dataEntrega:entrega, status:"pendente", obs:obs, sinal:sinal, vendaGeradaId:null});
      filtroEnc = "abertas";
      showToast("Encomenda registrada!");
    }
    saveState();
    fecharForm("encomenda");
    renderAll();
  });
  $("encomenda-btn-cancel").addEventListener("click", function(){ fecharForm("encomenda"); });

  function encomendaAberta(e){ return e.status !== "entregue" && e.status !== "cancelado"; }
  function vendaLancada(e){ return !!e.vendaGeradaId && state.vendas.some(function(x){ return x.id === e.vendaGeradaId; }); }
  // "Em aberto" inclui a entregue que ainda não virou venda, para não sumir antes de ser lançada
  function encomendaPendente(e){ return encomendaAberta(e) || (e.status === "entregue" && !vendaLancada(e)); }
  var filtroEnc = "abertas";
  function passaFiltroEnc(e, f){ return f === "todas" || (f === "abertas" ? encomendaPendente(e) : !encomendaPendente(e)); }
  function renderEncomendas(){
    // Abertas primeiro (da entrega mais próxima para a mais distante), depois as finalizadas (mais recentes primeiro)
    var abertas = state.encomendas.filter(encomendaAberta).sort(function(a,b){ return a.dataEntrega.localeCompare(b.dataEntrega); });
    var fechadas = state.encomendas.filter(function(e){ return !encomendaAberta(e); }).sort(function(a,b){ return b.dataEntrega.localeCompare(a.dataEntrega); });
    var termo = termoBusca("encomenda-busca");
    var achadas = abertas.concat(fechadas).filter(function(v){
      if(!termo) return true;
      return norm(v.clienteNome).indexOf(termo) > -1 || norm(v.obs).indexOf(termo) > -1 || v.itens.some(function(it){ return norm(it.produto).indexOf(termo) > -1; });
    });
    var lista = achadas.filter(function(v){ return passaFiltroEnc(v, filtroEnc); });
    var nAbertas = state.encomendas.filter(encomendaPendente).length;
    $("enc-n-abertas").textContent = nAbertas ? String(nAbertas) : "";
    document.querySelectorAll("[data-filtro-enc]").forEach(function(b){
      var on = b.getAttribute("data-filtro-enc") === filtroEnc;
      b.classList.toggle("active", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
    var html = "";
    if(lista.length === 0){
      var msg;
      if(!state.encomendas.length) msg = "Nenhuma encomenda registrada ainda.";
      else if(achadas.length) msg = (termo ? "Nenhuma encontrada aqui." : (filtroEnc === "abertas" ? "Nenhuma encomenda em aberto." : "Nenhuma encomenda finalizada.")) + ' <button type="button" class="link-btn" data-filtro-enc="todas">Ver todas</button>';
      else msg = "Nenhuma encomenda encontrada.";
      html = '<div class="empty-note">'+msg+'</div>';
    }
    lista.forEach(function(v){
      if(confirmDelete.type === "encomenda" && confirmDelete.id === v.id){
        html += confirmRowHtml("Excluir encomenda de "+v.clienteNome+"?", "encomenda:"+v.id, "Excluir");
        return;
      }
      var aberta = encomendaAberta(v);
      var vendaExiste = vendaLancada(v);
      html += '<div class="item-card'+(aberta?'':' done')+'">'
        + '<div class="item-top"><div class="who"><div class="nome">'+escapeHtml(v.clienteNome)+'</div><div class="sub">'+itensResumo(v.itens)+'</div></div>'
        + '<div class="valor num">'+formatBRL(v.total)+'</div></div>'
        + '<div class="item-detail"><div><span>Entrega: '+entregaLabel(v.dataEntrega, aberta)+'</span><span class="badge '+v.status+'">'+STATUS_LABELS[v.status]+'</span></div>';
      if(v.sinal) html += '<div><span>Sinal pago</span><span class="num">'+formatBRL(v.sinal)+'</span></div>';
      if(v.obs) html += '<div class="block">'+escapeHtml(v.obs)+'</div>';
      if(vendaExiste) html += '<div><span>✓ Venda lançada</span></div>';
      html += '</div>'
        + '<div class="item-actions">'
        + '<select data-status="'+v.id+'" class="btn-small grow" aria-label="Status da encomenda">'
        + Object.keys(STATUS_LABELS).map(function(s){ return '<option value="'+s+'"'+(s===v.status?" selected":"")+'>'+STATUS_LABELS[s]+'</option>'; }).join("")
        + '</select>'
        + '<button type="button" class="icon-btn" data-edit-encomenda="'+v.id+'" aria-label="Editar encomenda">✎</button>'
        + '<button type="button" class="icon-btn" data-del="encomenda:'+v.id+'" aria-label="Excluir encomenda">✕</button>'
        + '</div>';
      if(!vendaExiste && (v.status === "pronto" || v.status === "entregue")){
        html += '<div class="item-actions"><button type="button" class="btn-small grow" data-venda-encomenda="'+v.id+'">🛒 Lançar como venda</button></div>';
      }
      html += '</div>';
    });
    $("lista-encomendas").innerHTML = html;
  }
  $("lista-encomendas").addEventListener("click", function(e){
    var editId = attrFrom(e, "data-edit-encomenda");
    var vendaId = attrFrom(e, "data-venda-encomenda");
    if(editId){
      var v = state.encomendas.find(function(x){return x.id===editId;});
      if(!v) return;
      editingEncomendaId = v.id;
      $("encomenda-cliente").value = v.clienteNome;
      $("encomenda-entrega").value = v.dataEntrega;
      $("encomenda-sinal").value = v.sinal ? formatInputNum(v.sinal) : "";
      $("encomenda-obs").value = v.obs || "";
      cartEncomenda = cloneItems(v.itens);
      if(cartEncomenda.length === 0) cartEncomenda.push(newCartItem());
      renderCart("encomenda-itens", cartEncomenda);
      $("encomenda-total").textContent = formatBRL(cartTotal(cartEncomenda));
      $("encomenda-form-title").textContent = "Editar encomenda";
      $("encomenda-btn-submit").textContent = "Salvar alteração";
      abrirForm("encomenda");
      return;
    }
    if(vendaId){ lancarEncomendaComoVenda(vendaId); return; }
    handleDeleteClicks(e);
  });
  $("lista-encomendas").addEventListener("change", function(e){
    var id = e.target.getAttribute("data-status");
    if(!id) return;
    var novo = e.target.value;
    var enc = null;
    state.encomendas = state.encomendas.map(function(v){
      if(v.id !== id) return v;
      enc = Object.assign({}, v, {status:novo});
      return enc;
    });
    saveState();
    renderAll();
    if(enc && novo === "entregue" && !vendaLancada(enc)){
      showToast("Toque em “Lançar como venda” para somar o valor nas vendas.", 3500);
    } else if(enc && !passaFiltroEnc(enc, filtroEnc)){
      showToast(encomendaPendente(enc) ? "Encomenda voltou para “Em aberto”." : "Encomenda movida para “Finalizadas”.");
    }
  });
  // Preenche o formulário de venda com os itens da encomenda
  function lancarEncomendaComoVenda(id){
    var enc = state.encomendas.find(function(x){ return x.id === id; });
    if(!enc) return;
    navigateTo("vendas");
    resetVendaForm();
    linkEncomendaId = enc.id;
    $("venda-cliente").value = enc.clienteNome;
    cartVenda = cloneItems(enc.itens);
    if(cartVenda.length === 0) cartVenda.push(newCartItem());
    renderCart("venda-itens", cartVenda);
    $("venda-total").textContent = formatBRL(cartTotal(cartVenda));
    $("venda-form-title").textContent = "Venda da encomenda";
    $("venda-btn-submit").textContent = "Registrar venda";
    var note = "Encomenda de " + enc.clienteNome + " (entrega " + formatDateBR(enc.dataEntrega) + "). Ao registrar, ela é marcada como entregue.";
    if(enc.sinal > 0) note += " Sinal já pago: " + formatBRL(enc.sinal) + " — se escolher Fiado, o sinal é descontado do saldo.";
    $("venda-link-note").textContent = note;
    $("venda-link-note").hidden = false;
    abrirForm("venda");
  }

  // =====================================================================
  //  CLIENTES
  // =====================================================================
  var elClienteForm = $("cliente-form");
  function resetClienteForm(){
    editingClienteId = null;
    elClienteForm.reset();
    $("cliente-form-title").textContent = "Novo cliente";
    $("cliente-btn-submit").textContent = "Salvar cliente";
  }
  elClienteForm.addEventListener("submit", function(e){
    e.preventDefault();
    var nome = $("cliente-nome").value.trim();
    if(!nome){ showToast("Digite o nome do cliente."); return; }
    var telefone = $("cliente-telefone").value.trim();
    var obs = $("cliente-obs").value.trim();
    var dup = findClienteByNome(nome);
    if(dup && dup.id !== editingClienteId){ showToast("Já existe um cliente com esse nome."); return; }
    if(editingClienteId){
      var id = editingClienteId;
      state.clientes = state.clientes.map(function(c){ return c.id===id ? Object.assign({},c,{nome:nome, telefone:telefone, obs:obs}) : c; });
      // Atualiza o nome também nas vendas e encomendas desse cliente
      state.vendas.forEach(function(v){ if(v.clienteId === id) v.clienteNome = nome; });
      state.encomendas.forEach(function(v){ if(v.clienteId === id) v.clienteNome = nome; });
      showToast("Cliente atualizado.");
    } else {
      createCliente(nome, telefone, obs);
      showToast("Cliente cadastrado!");
    }
    saveState();
    fecharForm("cliente");
    renderAll();
  });
  $("cliente-btn-cancel").addEventListener("click", function(){ fecharForm("cliente"); });

  function renderClientes(){
    var termo = termoBusca("cliente-busca");
    var lista = state.clientes.filter(function(c){ return !termo || norm(c.nome).indexOf(termo) > -1 || (c.telefone||"").indexOf(termo) > -1; })
      .slice().sort(function(a,b){ return a.nome.localeCompare(b.nome, "pt-BR"); });
    var html = "";
    if(lista.length === 0) html = '<div class="empty-note">'+(state.clientes.length ? "Nenhum cliente encontrado." : "Nenhum cliente cadastrado ainda.")+'</div>';
    lista.forEach(function(c){
      var saldo = computeSaldoCliente(c.id);
      var vendasCli = state.vendas.filter(function(v){return v.clienteId===c.id;});
      if(confirmDelete.type === "cliente" && confirmDelete.id === c.id){
        var aviso = saldo > 0.004 ? " Ainda tem "+formatBRL(saldo)+" de fiado em aberto." : (vendasCli.length ? " As vendas continuam no histórico." : "");
        html += confirmRowHtml("Remover "+c.nome+"?"+aviso, "cliente:"+c.id, "Remover");
        return;
      }
      var primeiroNome = c.nome.split(/\s+/)[0];
      var msg = saldo > 0.004 ? "Olá, "+primeiroNome+"! Tudo bem? Passando para lembrar do valor em aberto de "+formatBRL(saldo)+". Qualquer dúvida, estou à disposição." : "";
      var wa = whatsLink(c.telefone, msg);
      html += '<div class="item-card">'
        + '<div class="item-top"><div class="who"><div class="nome">'+escapeHtml(c.nome)+'</div><div class="sub">'+(c.telefone?escapeHtml(c.telefone):"sem telefone")+'</div></div>'
        + (saldo > 0.004 ? '<span class="badge fiado num">Deve '+formatBRL(saldo)+'</span>' : '<span class="badge pago">Em dia</span>')
        + '</div>';
      if(c.obs) html += '<div class="item-detail">'+escapeHtml(c.obs)+'</div>';
      html += '<div class="item-actions">'
        + '<button type="button" class="btn-small" data-toggle-hist="'+c.id+'">'+(expandedClienteId===c.id?"Ocultar histórico":"Histórico ("+vendasCli.length+")")+'</button>'
        + (wa ? '<a class="btn-small btn-whats" href="'+escapeHtml(wa)+'" target="_blank" rel="noopener">'+(saldo > 0.004 ? "Cobrar no WhatsApp" : "WhatsApp")+'</a>' : '')
        + '<button type="button" class="icon-btn" data-edit-cliente="'+c.id+'" aria-label="Editar cliente">✎</button>'
        + '<button type="button" class="icon-btn" data-del="cliente:'+c.id+'" aria-label="Remover cliente">✕</button>'
        + '</div>';
      if(expandedClienteId === c.id){
        var eventos = vendasCli.map(function(v){ return {tipo:"venda", data:v.data, id:v.id, v:v}; })
          .concat(state.pagamentos.filter(function(p){ return p.clienteId === c.id; }).map(function(p){ return {tipo:"pag", data:p.data, id:p.id, p:p}; }))
          .sort(function(a,b){ return (b.data+b.id).localeCompare(a.data+a.id); });
        html += '<div class="item-detail" style="margin-top:10px;">';
        if(eventos.length === 0){
          html += '<div>Nenhuma compra registrada ainda.</div>';
        }
        eventos.forEach(function(ev){
          if(ev.tipo === "venda"){
            html += '<div><span>'+formatDateBR(ev.data)+' · '+ev.v.itens.map(function(it){return escapeHtml(it.produto);}).join(", ")+(ev.v.status==="fiado"?' <strong>(fiado)</strong>':'')+'</span><span class="num">'+formatBRL(ev.v.total)+'</span></div>';
          } else if(confirmDelete.type === "pagamento" && confirmDelete.id === ev.id){
            html += confirmRowHtml("Excluir pagamento de "+formatBRL(ev.p.valor)+"?", "pagamento:"+ev.id, "Excluir");
          } else {
            html += '<div><span>'+formatDateBR(ev.data)+' · Pagamento recebido'+(ev.p.obs?' ('+escapeHtml(ev.p.obs)+')':'')+'</span><span class="num" style="color:var(--good);">− '+formatBRL(ev.p.valor)+' <button type="button" class="icon-btn" style="width:32px;height:32px;" data-del="pagamento:'+ev.id+'" aria-label="Excluir pagamento">✕</button></span></div>';
          }
        });
        if(saldo > 0.004){
          html += '<form class="pag-form" data-pagamento-form="'+c.id+'">'
            + '<input type="text" inputmode="decimal" placeholder="Valor recebido" data-pagamento-valor aria-label="Valor recebido">'
            + '<button type="submit" class="btn-small">Registrar</button></form>'
            + '<div class="item-actions"><button type="button" class="btn-small grow" data-quitar="'+c.id+'">Recebi tudo ('+formatBRL(saldo)+')</button></div>';
        }
        html += '</div>';
      }
      html += '</div>';
    });
    $("lista-clientes-view").innerHTML = html;
    $("lista-clientes").innerHTML = state.clientes.map(function(c){ return '<option value="'+escapeHtml(c.nome)+'">'; }).join("");
  }
  $("cliente-busca").addEventListener("input", renderClientes);
  $("lista-clientes-view").addEventListener("click", function(e){
    var editId = attrFrom(e, "data-edit-cliente");
    var toggleId = attrFrom(e, "data-toggle-hist");
    var quitarId = attrFrom(e, "data-quitar");
    if(editId){
      var c = state.clientes.find(function(x){return x.id===editId;});
      if(!c) return;
      editingClienteId = c.id;
      $("cliente-nome").value = c.nome;
      $("cliente-telefone").value = c.telefone || "";
      $("cliente-obs").value = c.obs || "";
      $("cliente-form-title").textContent = "Editar cliente";
      $("cliente-btn-submit").textContent = "Salvar alteração";
      abrirForm("cliente");
      return;
    }
    if(toggleId){
      expandedClienteId = (expandedClienteId === toggleId) ? null : toggleId;
      renderClientes();
      return;
    }
    if(quitarId){
      var saldo = computeSaldoCliente(quitarId);
      if(saldo > 0.004) registrarPagamento(quitarId, saldo);
      return;
    }
    handleDeleteClicks(e);
  });
  function registrarPagamento(clienteId, valor){
    state.pagamentos.push({id:uid(), clienteId:clienteId, data:todayISO(), valor:Math.round(valor*100)/100, obs:""});
    saveState();
    showToast("Pagamento de "+formatBRL(valor)+" registrado.");
    renderAll();
  }
  $("lista-clientes-view").addEventListener("submit", function(e){
    var clienteId = e.target.getAttribute("data-pagamento-form");
    if(!clienteId) return;
    e.preventDefault();
    var valor = parseValor(e.target.querySelector("[data-pagamento-valor]").value);
    if(valor <= 0){ showToast("Digite um valor válido."); return; }
    registrarPagamento(clienteId, valor);
  });

  // =====================================================================
  //  PRODUTOS
  // =====================================================================
  var elProdutoForm = $("produto-form");
  function resetProdutoForm(){
    editingProdutoId = null;
    elProdutoForm.reset();
    $("produto-form-title").textContent = "Novo produto";
    $("produto-btn-submit").textContent = "Salvar produto";
  }
  elProdutoForm.addEventListener("submit", function(e){
    e.preventDefault();
    var nome = $("produto-nome").value.trim();
    var categoria = $("produto-categoria").value.trim();
    var preco = parseValor($("produto-preco").value);
    var receitaId = $("produto-receita").value;
    if(!nome){ showToast("Digite o nome do produto."); return; }
    var dup = findProdutoByNome(nome);
    if(dup && dup.id !== editingProdutoId){ showToast("Já existe um produto com esse nome."); return; }
    if(editingProdutoId){
      state.produtos = state.produtos.map(function(p){ return p.id===editingProdutoId ? Object.assign({},p,{nome:nome,categoria:categoria,preco:preco,receitaId:receitaId}) : p; });
      showToast("Produto atualizado.");
    } else {
      state.produtos.push({id:uid(), nome:nome, categoria:categoria, preco:preco, receitaId:receitaId});
      showToast("Produto cadastrado!");
    }
    saveState();
    fecharForm("produto");
    renderAll();
  });
  $("produto-btn-cancel").addEventListener("click", function(){ fecharForm("produto"); });

  function renderProdutos(){
    var selReceita = $("produto-receita");
    var currentVal = selReceita.value;
    selReceita.innerHTML = '<option value="">Nenhuma</option>' + state.receitas.slice().sort(function(a,b){ return a.nome.localeCompare(b.nome, "pt-BR"); }).map(function(r){
      return '<option value="'+r.id+'">'+escapeHtml(r.nome)+(r.rendimento?' — '+escapeHtml(r.rendimento):'')+'</option>';
    }).join("");
    selReceita.value = currentVal;

    var termo = termoBusca("produto-busca");
    var lista = state.produtos.filter(function(p){ return !termo || norm(p.nome).indexOf(termo) > -1 || norm(p.categoria).indexOf(termo) > -1; })
      .slice().sort(function(a,b){ return a.nome.localeCompare(b.nome, "pt-BR"); });
    var html = "";
    if(lista.length === 0) html = '<div class="empty-note">'+(state.produtos.length ? "Nenhum produto encontrado." : "Nenhum produto cadastrado ainda.")+'</div>';
    lista.forEach(function(p){
      if(confirmDelete.type === "produto" && confirmDelete.id === p.id){
        html += confirmRowHtml("Remover "+p.nome+"?", "produto:"+p.id, "Remover");
        return;
      }
      html += '<div class="item-card"><div class="item-top"><div class="who"><div class="nome">'+escapeHtml(p.nome)+'</div><div class="sub">'+(p.categoria?escapeHtml(p.categoria):"sem categoria")+'</div></div><div class="valor num">'+formatBRL(p.preco)+'</div></div>';
      if(p.receitaId){
        var receita = state.receitas.find(function(r){return r.id===p.receitaId;});
        if(receita){
          var custos = computeReceitaCustos(receita);
          var custo = custos.unidades ? custos.custoUnidade : custos.custoTotalUltimo;
          var margem = custo > 0 ? (p.preco / custo) : 0;
          var rotulo = custos.unidades ? 'Custo por unidade (ficha: '+escapeHtml(receita.nome)+' ÷ '+formatQtd(custos.unidades)+')' : 'Custo estimado (ficha: '+escapeHtml(receita.nome)+')';
          html += '<div class="item-detail"><div><span>'+rotulo+'</span><span class="num">'+formatBRL(custo)+'</span></div><div><span>Margem atual</span><span class="num">'+margem.toFixed(2).replace(".",",")+'x</span></div></div>';
        }
      }
      html += '<div class="item-actions"><button type="button" class="icon-btn" data-edit-produto="'+p.id+'" aria-label="Editar produto">✎</button><button type="button" class="icon-btn" data-del="produto:'+p.id+'" aria-label="Remover produto">✕</button></div></div>';
    });
    $("lista-produtos-view").innerHTML = html;
    var nomesProdutos = Array.from(new Set(state.produtos.map(function(p){return p.nome;})));
    var categorias = Array.from(new Set(state.produtos.map(function(p){return p.categoria;}).filter(Boolean)));
    $("lista-categorias").innerHTML = categorias.map(function(c){return '<option value="'+escapeHtml(c)+'">';}).join("");
    $("lista-produtos-catalogo").innerHTML = nomesProdutos.map(function(n){return '<option value="'+escapeHtml(n)+'">';}).join("");
  }
  $("produto-busca").addEventListener("input", renderProdutos);
  $("lista-produtos-view").addEventListener("click", function(e){
    var editId = attrFrom(e, "data-edit-produto");
    if(editId){
      var p = state.produtos.find(function(x){return x.id===editId;});
      if(!p) return;
      editingProdutoId = p.id;
      $("produto-nome").value = p.nome;
      $("produto-categoria").value = p.categoria || "";
      $("produto-preco").value = formatInputNum(p.preco);
      $("produto-receita").value = p.receitaId || "";
      $("produto-form-title").textContent = "Editar produto";
      $("produto-btn-submit").textContent = "Salvar alteração";
      abrirForm("produto");
      return;
    }
    handleDeleteClicks(e);
  });

  // =====================================================================
  //  COMPRAS (insumos)
  // =====================================================================
  var elCompraForm = $("compra-form");
  preventEnterSubmit(elCompraForm);
  function resetCompraForm(){
    elCompraForm.reset();
    $("compra-data").value = todayISO();
  }
  elCompraForm.addEventListener("submit", function(e){
    e.preventDefault();
    var insumo = $("compra-insumo").value.trim();
    var qtd = parseValor($("compra-qtd").value);
    var unidade = $("compra-unidade").value.trim().toUpperCase() || "UN";
    var valor = parseValor($("compra-valor").value);
    var data = $("compra-data").value || todayISO();
    if(!insumo || qtd <= 0){ showToast("Preencha o insumo e a quantidade."); return; }
    state.compras.push({id:uid(), data:data, insumoNome:insumo, unidade:unidade, quantidade:qtd, valorPago:valor});
    saveState();
    fecharForm("compra");
    showToast("Compra registrada!");
    renderAll();
  });
  $("compra-btn-cancel").addEventListener("click", function(){ fecharForm("compra"); });
  // Ao escolher um insumo já conhecido, sugere a última unidade usada
  $("compra-insumo").addEventListener("change", function(){
    var un = $("compra-unidade");
    if(un.value.trim()) return;
    var stats = computeInsumoStats(this.value);
    if(stats.unidade) un.value = stats.unidade;
  });

  function renderCompras(){
    var termo = termoBusca("compra-busca");
    function bate(nome){ return !termo || norm(nome).indexOf(termo) > -1; }
    var lista = state.compras.filter(function(c){ return bate(c.insumoNome); }).sort(function(a,b){ return (b.data+b.id).localeCompare(a.data+a.id); });
    var html = "";
    if(lista.length === 0) html = '<div class="empty-note">'+(state.compras.length ? "Nenhuma compra encontrada." : "Nenhuma compra registrada ainda.")+'</div>';
    lista.forEach(function(c){
      if(confirmDelete.type === "compra" && confirmDelete.id === c.id){
        html += confirmRowHtml("Excluir compra de "+c.insumoNome+"?", "compra:"+c.id, "Excluir");
        return;
      }
      var custoUn = c.quantidade>0 ? c.valorPago/c.quantidade : 0;
      html += '<div class="item-card"><div class="item-top"><div class="who"><div class="nome">'+escapeHtml(c.insumoNome)+'</div><div class="sub">'+formatDateBR(c.data)+' · '+formatQtd(c.quantidade)+' '+escapeHtml(c.unidade)+'</div></div>'
        + '<div class="valor num">'+formatBRL(c.valorPago)+'</div></div>'
        + '<div class="item-detail"><div><span>Custo por '+escapeHtml(c.unidade)+'</span><span class="num">'+formatUnitCost(custoUn)+'</span></div></div>'
        + '<div class="item-actions"><button type="button" class="icon-btn" data-del="compra:'+c.id+'" aria-label="Excluir compra">✕</button></div></div>';
    });
    $("lista-compras").innerHTML = html;

    var nomes = listaInsumosUnicos();
    var tbl = '<tr><th>Insumo</th><th>Un.</th><th class="num">Último</th><th class="num">Médio</th></tr>';
    nomes.filter(bate).forEach(function(n){
      var stats = computeInsumoStats(n);
      tbl += '<tr><td>'+escapeHtml(n)+'</td><td>'+escapeHtml(stats.unidade)+'</td><td class="num">'+formatUnitCost(stats.custoUltimo)+'</td><td class="num">'+formatUnitCost(stats.custoMedio)+'</td></tr>';
    });
    $("tabela-resumo-insumos").innerHTML = tbl;
    $("lista-insumos").innerHTML = nomes.map(function(n){return '<option value="'+escapeHtml(n)+'">';}).join("");
  }
  $("lista-compras").addEventListener("click", handleDeleteClicks);

  // =====================================================================
  //  FICHAS TÉCNICAS (receitas)
  // =====================================================================
  var elReceitaForm = $("receita-form");
  preventEnterSubmit(elReceitaForm);
  function receitaItemRowHtml(item, idx){
    var un = item.insumoNome ? computeInsumoStats(item.insumoNome).unidade : "";
    return '<div class="cart-row receita-row" data-idx="'+idx+'">'
      + '<input class="c-prod" type="text" data-field="insumoNome" value="'+escapeHtml(item.insumoNome)+'" placeholder="Insumo" list="lista-insumos" autocomplete="off" autocapitalize="sentences" enterkeyhint="next" aria-label="Insumo">'
      + '<input class="c-etapa" type="text" data-field="etapa" value="'+escapeHtml(item.etapa)+'" placeholder="Etapa (opcional)" autocapitalize="sentences" enterkeyhint="next" aria-label="Etapa">'
      + '<div class="c-qtd valor-wrap"><span data-un>'+escapeHtml(un || "Qtd")+'</span><input type="text" data-field="quantidade" value="'+escapeHtml(formatInputNum(item.quantidade || ""))+'" inputmode="decimal" placeholder="0" enterkeyhint="next" aria-label="Quantidade"></div>'
      + '<button type="button" class="rm" data-rm="'+idx+'" aria-label="Remover insumo">✕</button>'
      + '</div>';
  }
  function renderReceitaCart(){
    $("receita-itens").innerHTML = cartReceita.map(receitaItemRowHtml).join("");
    updateReceitaPreview();
  }
  $("receita-itens").addEventListener("input", function(e){
    var row = e.target.closest(".cart-row"); if(!row) return;
    var item = cartReceita[parseInt(row.getAttribute("data-idx"),10)];
    var field = e.target.getAttribute("data-field");
    if(!field || !item) return;
    if(field === "quantidade") item.quantidade = parseValor(e.target.value);
    else item[field] = e.target.value;
    if(field === "insumoNome"){
      var un = computeInsumoStats(e.target.value).unidade;
      row.querySelector("[data-un]").textContent = un || "Qtd";
    }
    updateReceitaPreview();
  });
  $("receita-itens").addEventListener("click", function(e){
    var rm = attrFrom(e, "data-rm");
    if(rm == null) return;
    cartReceita.splice(parseInt(rm,10),1);
    if(cartReceita.length === 0) cartReceita.push({etapa:"", insumoNome:"", quantidade:0});
    renderReceitaCart();
  });
  $("receita-add-item").addEventListener("click", function(){
    // Repete a etapa da última linha para agilizar
    var ultima = cartReceita[cartReceita.length-1];
    cartReceita.push({etapa: ultima ? ultima.etapa : "", insumoNome:"", quantidade:0});
    renderReceitaCart();
    var rows = $("receita-itens").querySelectorAll('[data-field="insumoNome"]');
    if(rows.length) rows[rows.length-1].focus();
  });
  function updateReceitaPreview(){
    var m1 = parseValor($("receita-margem1").value) || 1.5;
    var m2 = parseValor($("receita-margem2").value) || 2;
    var c = computeReceitaCustos({itens:cartReceita, margem1:m1, margem2:m2, unidades:parseValor($("receita-unidades").value)});
    $("receita-preview").innerHTML =
      '<div class="chip">Custo (últ. preço)<span class="v num">'+formatBRL(c.custoTotalUltimo)+'</span></div>'
      + '<div class="chip">Custo (preço médio)<span class="v num">'+formatBRL(c.custoTotalMedio)+'</span></div>'
      + '<div class="chip">Preço sugerido A ('+formatQtd(m1)+'x)<span class="v num">'+formatBRL(c.precoSugerido1)+'</span></div>'
      + '<div class="chip">Preço sugerido B ('+formatQtd(m2)+'x)<span class="v num">'+formatBRL(c.precoSugerido2)+'</span></div>'
      + linhaPorUnidade(c, m1, m2);
  }
  $("receita-unidades").addEventListener("input", updateReceitaPreview);
  $("receita-margem1").addEventListener("input", updateReceitaPreview);
  $("receita-margem2").addEventListener("input", updateReceitaPreview);

  function resetReceitaForm(){
    editingReceitaId = null;
    elReceitaForm.reset();
    $("receita-margem1").value = "1,5";
    $("receita-margem2").value = "2";
    cartReceita = [{etapa:"", insumoNome:"", quantidade:0}];
    renderReceitaCart();
    $("receita-form-title").textContent = "Nova ficha técnica";
    $("receita-btn-submit").textContent = "Salvar ficha técnica";
  }
  elReceitaForm.addEventListener("submit", function(e){
    e.preventDefault();
    var nome = $("receita-nome").value.trim();
    var rendimento = $("receita-rendimento").value.trim();
    var m1 = parseValor($("receita-margem1").value) || 1.5;
    var m2 = parseValor($("receita-margem2").value) || 2;
    var unidades = parseValor($("receita-unidades").value);
    if(!(unidades > 0)) unidades = 0;
    var itens = cartReceita.filter(function(it){ return it.insumoNome.trim() && it.quantidade > 0; })
      .map(function(it){ return {etapa:it.etapa.trim(), insumoNome:it.insumoNome.trim(), quantidade:it.quantidade}; });
    if(!nome || itens.length === 0){ showToast("Preencha o nome e ao menos um insumo."); return; }
    if(editingReceitaId){
      state.receitas = state.receitas.map(function(r){ return r.id===editingReceitaId ? Object.assign({},r,{nome:nome,rendimento:rendimento,margem1:m1,margem2:m2,unidades:unidades,itens:itens}) : r; });
      showToast("Ficha técnica atualizada.");
    } else {
      state.receitas.push({id:uid(), nome:nome, rendimento:rendimento, margem1:m1, margem2:m2, unidades:unidades, itens:itens});
      showToast("Ficha técnica salva!");
    }
    saveState();
    fecharForm("receita");
    renderAll();
  });
  $("receita-btn-cancel").addEventListener("click", function(){ fecharForm("receita"); });

  function renderReceitas(){
    var termo = termoBusca("receita-busca");
    var lista = state.receitas.filter(function(r){ return !termo || norm(r.nome).indexOf(termo) > -1 || norm(r.rendimento).indexOf(termo) > -1; })
      .sort(function(a,b){ return (a.nome+" "+a.rendimento).localeCompare(b.nome+" "+b.rendimento, "pt-BR"); });
    var html = "";
    if(lista.length === 0) html = '<div class="empty-note">'+(state.receitas.length ? "Nenhuma ficha encontrada." : "Nenhuma ficha técnica cadastrada ainda.")+'</div>';
    lista.forEach(function(r){
      if(confirmDelete.type === "receita" && confirmDelete.id === r.id){
        html += confirmRowHtml("Excluir ficha de "+r.nome+"?", "receita:"+r.id, "Excluir");
        return;
      }
      var c = computeReceitaCustos(r);
      html += '<div class="item-card"><div class="item-top"><div class="who"><div class="nome">'+escapeHtml(r.nome)+'</div><div class="sub">'+(r.rendimento?escapeHtml(r.rendimento)+' · ':'')+(r.unidades?formatQtd(r.unidades)+' un · ':'')+r.itens.length+' insumos</div></div>'
        + '<div class="valor num">'+formatBRL(c.custoTotalUltimo)+'</div></div>'
        + '<div class="receita-preco"><div class="chip">Sugerido '+formatQtd(r.margem1)+'x<span class="v num">'+formatBRL(c.precoSugerido1)+'</span></div><div class="chip">Sugerido '+formatQtd(r.margem2)+'x<span class="v num">'+formatBRL(c.precoSugerido2)+'</span></div></div>'
        + linhaPorUnidade(c, r.margem1, r.margem2)
        + '<div class="item-actions"><button type="button" class="icon-btn" data-edit-receita="'+r.id+'" aria-label="Editar ficha técnica">✎</button><button type="button" class="icon-btn" data-del="receita:'+r.id+'" aria-label="Excluir ficha técnica">✕</button></div></div>';
    });
    $("lista-receitas").innerHTML = html;
  }
  $("receita-busca").addEventListener("input", renderReceitas);
  $("encomenda-busca").addEventListener("input", renderEncomendas);
  $("view-encomendas").addEventListener("click", function(e){
    var f = attrFrom(e, "data-filtro-enc");
    if(!f) return;
    filtroEnc = f;
    renderEncomendas();
  });
  $("compra-busca").addEventListener("input", renderCompras);
  FORM_RESET = {venda:resetVendaForm, encomenda:resetEncomendaForm, cliente:resetClienteForm, produto:resetProdutoForm, receita:resetReceitaForm, compra:resetCompraForm};

  $("lista-receitas").addEventListener("click", function(e){
    var editId = attrFrom(e, "data-edit-receita");
    if(editId){
      var r = state.receitas.find(function(x){return x.id===editId;});
      if(!r) return;
      editingReceitaId = r.id;
      $("receita-nome").value = r.nome;
      $("receita-rendimento").value = r.rendimento || "";
      $("receita-margem1").value = formatInputNum(r.margem1);
      $("receita-margem2").value = formatInputNum(r.margem2);
      $("receita-unidades").value = r.unidades ? formatInputNum(r.unidades) : "";
      cartReceita = r.itens.map(function(it){ return {etapa:it.etapa, insumoNome:it.insumoNome, quantidade:it.quantidade}; });
      if(cartReceita.length === 0) cartReceita.push({etapa:"", insumoNome:"", quantidade:0});
      renderReceitaCart();
      $("receita-form-title").textContent = "Editar ficha técnica";
      $("receita-btn-submit").textContent = "Salvar alteração";
      abrirForm("receita");
      return;
    }
    handleDeleteClicks(e);
  });

  // =====================================================================
  //  PAINEL
  // =====================================================================
  function formatBRLShort(n){
    n = n||0;
    if(n >= 1000) return "R$ "+(n/1000).toFixed(1).replace(".",",")+"k";
    return "R$ "+Math.round(n);
  }
  function computeTopProdutos(limit){
    var map = {};
    state.vendas.forEach(function(v){
      v.itens.forEach(function(it){
        var nome = it.produto.trim();
        var key = nome.toLowerCase();
        if(!key) return;
        if(!map[key]) map[key] = {nome:nome, qtd:0, total:0};
        map[key].qtd += it.quantidade;
        map[key].total += it.quantidade*it.precoUnit;
      });
    });
    return Object.keys(map).map(function(k){return map[k];}).sort(function(a,b){return b.total-a.total;}).slice(0, limit||5);
  }
  function computeUltimos7Dias(){
    var dias = [];
    var porDia = {};
    state.vendas.forEach(function(v){ porDia[v.data] = (porDia[v.data]||0) + v.total; });
    for(var i=6;i>=0;i--){
      var d = new Date(); d.setDate(d.getDate()-i);
      var iso = isoFromDate(d);
      var label = d.toLocaleDateString("pt-BR",{weekday:"short"}).replace(".","");
      dias.push({iso:iso, total:porDia[iso]||0, label:label.charAt(0).toUpperCase()+label.slice(1)});
    }
    return dias;
  }
  // Gráfico desenhado na largura real da tela (antes ficava com letras minúsculas no celular)
  function renderChart7dias(dias){
    var el = $("painel-chart");
    var W = Math.round(el.clientWidth) || 320;
    if(W < 240) W = 240;
    var H = W < 500 ? 170 : 200, padTop=26, padBottom=26, padSide=4;
    var fs = W < 400 ? 11 : 12;
    var max = Math.max(1, Math.max.apply(null, dias.map(function(x){return x.total;})));
    var chartH = H-padTop-padBottom;
    var slot = (W - padSide*2) / dias.length;
    var barW = Math.min(56, slot*0.6);
    var desc = dias.map(function(d){ return d.label+": "+formatBRL(d.total); }).join("; ");
    var svg = '<svg viewBox="0 0 '+W+' '+H+'" width="'+W+'" height="'+H+'" role="img" aria-label="Vendas por dia: '+escapeHtml(desc)+'" style="width:100%; height:auto; display:block;">';
    svg += '<line x1="0" x2="'+W+'" y1="'+(padTop+chartH+0.5)+'" y2="'+(padTop+chartH+0.5)+'" style="stroke:var(--rule)"></line>';
    dias.forEach(function(d, idx){
      var h = d.total<=0 ? 0 : Math.max(3, (d.total/max)*chartH);
      var x = padSide + idx*slot + (slot-barW)/2;
      var y = padTop + (chartH - h);
      var hoje = idx === dias.length-1;
      svg += '<rect x="'+x.toFixed(1)+'" y="'+y.toFixed(1)+'" width="'+barW.toFixed(1)+'" height="'+h.toFixed(1)+'" rx="4" style="fill:var(--accent);'+(hoje?'':'opacity:0.78;')+'"></rect>';
      if(d.total>0){
        svg += '<text x="'+(x+barW/2).toFixed(1)+'" y="'+(y-6).toFixed(1)+'" text-anchor="middle" font-size="'+fs+'" font-weight="700" style="fill:var(--ink)">'+formatBRLShort(d.total)+'</text>';
      }
      svg += '<text x="'+(x+barW/2).toFixed(1)+'" y="'+(H-8).toFixed(1)+'" text-anchor="middle" font-size="'+fs+'" style="fill:var(--ink-muted);'+(hoje?'font-weight:700;':'')+'">'+(hoje?'Hoje':d.label)+'</text>';
    });
    svg += '</svg>';
    el.innerHTML = svg;
  }
  var ultimos7 = null;
  function renderPainel(){
    var todayS = todayISO();
    var mesAtual = todayS.slice(0,7);
    var vendasHoje = state.vendas.filter(function(v){return v.data===todayS;}).reduce(function(s,v){return s+v.total;},0);
    var vendasMes = state.vendas.filter(function(v){return v.data.slice(0,7)===mesAtual;}).reduce(function(s,v){return s+v.total;},0);
    var encomendasAbertas = state.encomendas.filter(encomendaAberta).length;
    $("p-vendas-hoje").textContent = formatBRL(vendasHoje);
    $("p-vendas-mes").textContent = formatBRL(vendasMes);
    $("p-a-receber").textContent = formatBRL(totalAReceber());
    $("p-encomendas-abertas").textContent = String(encomendasAbertas);

    ultimos7 = computeUltimos7Dias();
    $("p-vendas-7dias").textContent = formatBRL(ultimos7.reduce(function(s,d){return s+d.total;},0));
    $("p-ticket-medio").textContent = formatBRL(state.vendas.length ? (state.vendas.reduce(function(s,v){return s+v.total;},0) / state.vendas.length) : 0);
    $("p-clientes-total").textContent = String(state.clientes.length);
    if(currentTab === "painel") renderChart7dias(ultimos7);

    var topProdutos = computeTopProdutos(5);
    $("p-produto-top").textContent = topProdutos.length ? topProdutos[0].nome : "—";
    var tbl = '<tr><th>Produto</th><th class="num">Qtd.</th><th class="num">Faturamento</th></tr>';
    if(topProdutos.length === 0){
      tbl += '<tr><td colspan="3" class="empty-note">Ainda sem vendas registradas.</td></tr>';
    }
    topProdutos.forEach(function(p){
      tbl += '<tr><td>'+escapeHtml(p.nome)+'</td><td class="num">'+formatQtd(p.qtd)+'</td><td class="num">'+formatBRL(p.total)+'</td></tr>';
    });
    $("painel-top-produtos").innerHTML = tbl;

    var proximas = state.encomendas.filter(encomendaAberta)
      .slice().sort(function(a,b){return a.dataEntrega.localeCompare(b.dataEntrega);}).slice(0,5);
    var html = "";
    if(proximas.length === 0) html = '<div class="empty-note">Nenhuma encomenda em aberto.</div>';
    proximas.forEach(function(e){
      html += '<div class="mini-row"><div><div class="who">'+escapeHtml(e.clienteNome)+'</div><div class="sub">'+entregaLabel(e.dataEntrega, true)+' · '+formatBRL(e.total)+'</div></div><span class="badge '+e.status+'">'+STATUS_LABELS[e.status]+'</span></div>';
    });
    $("p-proximas-encomendas").innerHTML = html;

    var devedores = listaSaldos().filter(function(c){return c.saldo>0.004;}).sort(function(a,b){return b.saldo-a.saldo;}).slice(0,5);
    var htmlDev = "";
    if(devedores.length === 0) htmlDev = '<div class="empty-note">Ninguém devendo no momento.</div>';
    devedores.forEach(function(c){
      htmlDev += '<div class="mini-row"><div class="who">'+escapeHtml(c.nome || "(cliente removido)")+'</div><span class="badge fiado num">'+formatBRL(c.saldo)+'</span></div>';
    });
    $("p-top-devedores").innerHTML = htmlDev;
  }
  var resizeTimer = null;
  window.addEventListener("resize", function(){
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function(){ if(currentTab === "painel" && ultimos7) renderChart7dias(ultimos7); }, 150);
  });

  // =====================================================================
  //  BACKUP
  // =====================================================================
  function backupJson(){
    return JSON.stringify(Object.assign({}, state, {_backup:{app:"Caderninho Completo", criadoEm:new Date().toISOString()}}));
  }
  function marcarBackupFeito(){
    try{ localStorage.setItem(BACKUP_META_KEY, new Date().toISOString()); }catch(e){}
    renderBackupStatus();
  }
  function diasDesdeBackup(){
    var raw = null;
    try{ raw = localStorage.getItem(BACKUP_META_KEY); }catch(e){}
    if(!raw) return null;
    var t = Date.parse(raw);
    if(isNaN(t)) return null;
    return Math.floor((Date.now() - t) / 86400000);
  }
  function temDadosDoUsuario(){
    return state.vendas.length + state.clientes.length + state.encomendas.length + state.pagamentos.length > 0;
  }
  function renderBackupStatus(){
    var dias = diasDesdeBackup();
    var txt, velho;
    if(dias === null){ txt = "Nenhum backup feito neste aparelho ainda."; velho = temDadosDoUsuario(); }
    else if(dias === 0){ txt = "Último backup: hoje."; velho = false; }
    else if(dias === 1){ txt = "Último backup: ontem."; velho = false; }
    else { txt = "Último backup: há " + dias + " dias."; velho = dias > 7; }
    var el = $("backup-status");
    el.textContent = txt + (velho ? " Faça um backup!" : "");
    el.classList.toggle("old", velho);
    // Alerta no Painel só quando há dados lançados e o backup está atrasado
    var alerta = $("backup-alert");
    var mostrar = velho && temDadosDoUsuario();
    alerta.hidden = !mostrar;
    if(mostrar) $("backup-alert-text").textContent = dias === null ? "Você ainda não fez nenhum backup." : "Seu último backup foi há " + dias + " dias.";
  }
  function nomeArquivoBackup(){ return "caderninho-backup-" + todayISO() + ".json"; }
  function saveBackupFile(){
    var json = backupJson();
    var nome = nomeArquivoBackup();
    var podeCompartilhar = false;
    var file = null;
    try{
      file = new File([json], nome, {type:"application/json"});
      podeCompartilhar = !!(navigator.canShare && navigator.canShare({files:[file]})) && window.matchMedia("(pointer: coarse)").matches;
    }catch(e){}
    if(podeCompartilhar){
      navigator.share({files:[file], title:"Backup do Caderninho", text:"Backup do Caderninho (" + formatDateBR(todayISO()) + ")"})
        .then(function(){ marcarBackupFeito(); showToast("Backup compartilhado!"); })
        .catch(function(err){
          if(err && err.name === "AbortError") return;
          baixarBackup(json, nome);
        });
    } else {
      baixarBackup(json, nome);
    }
  }
  function baixarArquivo(conteudo, nome){
    try{
      var blob = new Blob([conteudo], {type:"application/json"});
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a");
      a.href = url; a.download = nome;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function(){ URL.revokeObjectURL(url); }, 4000);
      return true;
    }catch(e){ return false; }
  }
  function baixarBackup(json, nome){
    if(baixarArquivo(json, nome)){
      marcarBackupFeito();
      showToast("Backup salvo em " + nome, 3500);
    } else {
      showToast("Não consegui salvar o arquivo. Use “Copiar backup (texto)”.", 4000);
    }
  }
  $("btn-backup-file").addEventListener("click", saveBackupFile);
  $("btn-backup-alert").addEventListener("click", saveBackupFile);
  $("btn-export").addEventListener("click", function(){
    var texto = backupJson();
    var box = $("export-box");
    box.hidden = false;
    box.value = texto;
    function fallback(){
      try{ box.focus(); box.select(); var ok = document.execCommand("copy"); if(ok){ marcarBackupFeito(); showToast("Backup copiado! Cole num lugar seguro (WhatsApp, e-mail...)."); return; } }catch(err){}
      showToast("Selecione o texto abaixo e copie manualmente.", 3500);
    }
    if(navigator.clipboard && navigator.clipboard.writeText){
      navigator.clipboard.writeText(texto).then(function(){
        marcarBackupFeito();
        showToast("Backup copiado! Cole num lugar seguro (WhatsApp, e-mail...).", 3500);
      }, fallback);
    } else { fallback(); }
  });

  // ---------- Importar ou restaurar (mostra o que tem antes de mudar qualquer coisa) ----------
  var importPendente = null;
  var IMPORT_CATS = [
    {k:"receitas",   label:"Fichas técnicas",     marcado:true,  um:"nova", varios:"novas"},
    {k:"compras",    label:"Compras (custos)",    marcado:true,  um:"nova", varios:"novas"},
    {k:"produtos",   label:"Produtos",            marcado:true,  um:"novo", varios:"novos"},
    {k:"clientes",   label:"Clientes",            marcado:false, um:"novo", varios:"novos"},
    {k:"vendas",     label:"Vendas e pagamentos", marcado:false, extra:"traz junto os clientes delas"},
    {k:"encomendas", label:"Encomendas",          marcado:false, um:"nova", varios:"novas", extra:"traz junto os clientes delas"}
  ];
  function resumoTotais(d){
    var P = Catalogo.plural;
    return Catalogo.juntar([P(d.vendas.length, "venda", "vendas"), P(d.clientes.length, "cliente", "clientes"), P(d.encomendas.length, "encomenda", "encomendas"),
      P(d.produtos.length, "produto", "produtos"), P(d.receitas.length, "ficha técnica", "fichas técnicas"), P(d.compras.length, "compra", "compras")]);
  }
  function lerBackup(raw){
    raw = (raw || "").trim();
    if(!raw){ showToast("O backup está vazio."); return null; }
    var parsed;
    try{ parsed = JSON.parse(raw); }catch(err){
      showToast("Não consegui ler esse backup. Confira se copiou o texto todo.", 4000);
      return null;
    }
    var chaves = Object.keys(emptyState());
    var valido = parsed && typeof parsed === "object" && !Array.isArray(parsed) && chaves.some(function(k){ return Array.isArray(parsed[k]); });
    if(!valido){ showToast("Esse texto não parece um backup do Caderninho.", 4000); return null; }
    var criadoEm = parsed._backup && typeof parsed._backup.criadoEm === "string" ? Date.parse(parsed._backup.criadoEm) : NaN;
    return {dados: normalizeState(parsed), criadoEm: isNaN(criadoEm) ? null : isoFromDate(new Date(criadoEm))};
  }
  function abrirImportacao(raw){
    var lido = lerBackup(raw);
    if(!lido) return false;
    // Simula numa cópia para contar só o que ainda não existe aqui
    var copia = JSON.parse(JSON.stringify(state));
    var novos = Catalogo.mesclar(copia, lido.dados, {cats:{receitas:true, compras:true, produtos:true, clientes:true, vendas:true, encomendas:true}, uid:uid});
    importPendente = lido;
    var algum = false;
    $("import-resumo").textContent = "Este backup" + (lido.criadoEm ? " (de " + formatDateBR(lido.criadoEm) + ")" : "") + " tem: " + resumoTotais(lido.dados) + ".";
    $("import-cats").innerHTML = IMPORT_CATS.map(function(c){
      var n, desc;
      if(c.k === "vendas"){
        n = novos.vendas + novos.pagamentos;
        var partes = [];
        if(novos.vendas) partes.push(Catalogo.plural(novos.vendas, "venda", "vendas"));
        if(novos.pagamentos) partes.push(Catalogo.plural(novos.pagamentos, "pagamento", "pagamentos"));
        desc = partes.join(" e ");
      } else {
        n = novos[c.k];
        desc = n ? (n + " " + (n === 1 ? c.um : c.varios)) : "";
      }
      if(n) algum = true;
      return '<label class="check'+(n ? '' : ' is-zero')+'"><input type="checkbox" data-cat="'+c.k+'"'+(n && c.marcado ? ' checked' : '')+(n ? '' : ' disabled')+'>'
        + ' <span>'+c.label+' — <span class="qtd">'+(n ? desc : 'nada novo')+'</span>'+(n && c.extra ? ' <small>('+c.extra+')</small>' : '')+'</span></label>';
    }).join("");
    $("btn-import-add").disabled = !algum;
    if(!algum) $("import-resumo").textContent += " Tudo dele já está neste aparelho.";
    $("import-preview").hidden = false;
    $("import-preview").scrollIntoView({behavior:"smooth", block:"nearest"});
    return true;
  }
  function fecharImportacao(limparTexto){
    importPendente = null;
    $("import-preview").hidden = true;
    $("import-cats").innerHTML = "";
    if(limparTexto) $("import-box").value = "";
  }
  $("btn-import").addEventListener("click", function(){ abrirImportacao($("import-box").value); });
  $("import-file").addEventListener("change", function(){
    var input = this;
    var file = input.files && input.files[0];
    if(!file) return;
    var reader = new FileReader();
    reader.onload = function(){ abrirImportacao(String(reader.result || "")); input.value = ""; };
    reader.onerror = function(){ showToast("Não consegui abrir o arquivo."); input.value = ""; };
    reader.readAsText(file);
  });
  $("btn-import-cancel").addEventListener("click", function(){ fecharImportacao(false); });
  $("btn-import-add").addEventListener("click", function(){
    if(!importPendente) return;
    var cats = {};
    $("import-cats").querySelectorAll("input[data-cat]").forEach(function(i){ if(i.checked) cats[i.getAttribute("data-cat")] = true; });
    if(!Object.keys(cats).length){ showToast("Marque o que você quer adicionar."); return; }
    try{ localStorage.setItem(SAFETY_KEY, JSON.stringify(state)); }catch(e){}
    var res = Catalogo.mesclar(state, importPendente.dados, {cats:cats, uid:uid, comprasDasFichas:true});
    saveState();
    fecharImportacao(true);
    renderAll();
    var msg = Catalogo.resumo(res);
    showToast(msg ? "Adicionado: " + msg + "." : "Nada novo para adicionar.", 4500);
  });
  $("btn-import-replace").addEventListener("click", function(){
    if(!importPendente) return;
    var novo = importPendente.dados;
    if(!window.confirm("Substituir TUDO por este backup?\n\nEle tem: "+resumoTotais(novo)+".\n\nTodos os dados atuais deste aparelho serão APAGADOS e trocados pelos do backup.")) return;
    // Cópia de segurança do que existia antes
    try{ localStorage.setItem(SAFETY_KEY, JSON.stringify(state)); }catch(e){}
    state = novo;
    saveState();
    fecharImportacao(true);
    resetAllForms();
    renderAll();
    showToast("Backup restaurado!");
    aplicarCatalogo();
  });

  // =====================================================================
  //  CATÁLOGO: fichas técnicas, compras e produtos que chegam pela atualização
  // =====================================================================
  var CATALOGO_URL = "dados/catalogo.json";
  var REPO_UPLOAD_URL = "https://github.com/NandoWalker/app-vendas/upload/main/dados";
  var aplicandoCatalogo = null;
  // Junta no aparelho só o que é novo do catálogo publicado com esta versão do app
  function aplicarCatalogo(){
    if(!window.Catalogo || !window.fetch) return Promise.resolve(null);
    if(aplicandoCatalogo) return aplicandoCatalogo;
    aplicandoCatalogo = fetch(CATALOGO_URL).then(function(r){ return r.ok ? r.json() : null; }).then(function(cat){
      if(!cat || typeof cat !== "object" || Array.isArray(cat) || !cat.versao) return null;
      var versao = String(cat.versao).slice(0, 64);
      var info = state._catalogo || {versao:"", vistos:[]};
      if(info.versao === versao) return null;
      var fonte = normalizeState(cat);
      var vistos = {};
      info.vistos.forEach(function(id){ vistos[id] = true; });
      var res = Catalogo.mesclar(state, fonte, {cats:{receitas:true, compras:true, produtos:true}, vistos:vistos, atualizarReceitas:true, uid:uid});
      ["receitas","compras","produtos"].forEach(function(k){ fonte[k].forEach(function(x){ vistos[x.id] = true; }); });
      state._catalogo = {versao:versao, vistos:Object.keys(vistos)};
      saveState();
      var msg = Catalogo.resumo(res);
      if(msg){
        renderAll();
        setTimeout(function(){ showToast("Novidades da atualização: " + msg + ".", 5500); }, $("splash") ? 2000 : 0);
      }
      return res;
    }).catch(function(){ return null; }).then(function(r){ aplicandoCatalogo = null; return r; });
    return aplicandoCatalogo;
  }

  // Gera o catalogo.json para publicar (uso no computador)
  $("btn-gerar-catalogo").addEventListener("click", function(){
    var btn = this;
    var cats = {receitas:$("pub-receitas").checked, compras:$("pub-compras").checked, produtos:$("pub-produtos").checked};
    if(!cats.receitas && !cats.compras && !cats.produtos){ showToast("Marque o que você quer mandar."); return; }
    var out = $("pub-resultado");
    btn.disabled = true; btn.textContent = "Conferindo o que já foi publicado…";
    // "?rede" faz buscar direto da internet a versão publicada mais recente
    fetch(CATALOGO_URL + "?rede=" + Date.now(), {cache:"no-store"}).then(function(r){
      if(!r.ok) throw new Error("http " + r.status);
      return r.json();
    }).then(function(atual){
      var g = Catalogo.gerarCatalogo(state, SEED_DATA, atual, cats);
      var n = g.novidades, P = Catalogo.plural;
      var partes = [];
      if(n.receitasNovas.length) partes.push(P(n.receitasNovas.length, "ficha técnica nova", "fichas técnicas novas"));
      if(n.receitasAlteradas.length) partes.push(P(n.receitasAlteradas.length, "ficha alterada", "fichas alteradas"));
      if(n.compras.length) partes.push(P(n.compras.length, "compra nova", "compras novas"));
      if(n.produtos.length) partes.push(P(n.produtos.length, "produto novo", "produtos novos"));
      out.hidden = false;
      if(!partes.length){
        out.innerHTML = "<strong>Nada novo para publicar.</strong> Tudo o que está aqui já foi publicado.";
        return;
      }
      if(!baixarArquivo(JSON.stringify(g.catalogo, null, 1) + "\n", "catalogo.json")){
        out.textContent = "Não consegui baixar o arquivo. Tente de novo.";
        return;
      }
      var nomes = n.receitasNovas.concat(n.receitasAlteradas).map(function(r){ return r.nome + (r.rendimento ? " (" + r.rendimento + ")" : ""); });
      out.innerHTML = '<strong>Arquivo catalogo.json baixado</strong> com ' + escapeHtml(Catalogo.juntar(partes)) + '.'
        + (nomes.length ? '<div class="hint">' + escapeHtml(nomes.join(" · ")) + '</div>' : '')
        + 'Para publicar, escolha um jeito:<ol>'
        + '<li>mande o arquivo para o Claude no chat; ou</li>'
        + '<li><a href="' + REPO_UPLOAD_URL + '" target="_blank" rel="noopener">abra esta página do GitHub</a>, arraste o <strong>catalogo.json</strong> e clique em <strong>Commit changes</strong>.</li></ol>'
        + '<div class="hint">Em poucos minutos sai a atualização; o celular recebe as novidades quando atualizar o app.</div>';
    }).catch(function(){
      out.hidden = false;
      out.textContent = "Não consegui conferir o que já foi publicado. Precisa de internet: tente de novo.";
    }).then(function(){ btn.disabled = false; btn.textContent = "Gerar arquivo de atualização"; });
  });

  // =====================================================================
  //  INSTALAÇÃO (PWA) E ATUALIZAÇÕES
  // =====================================================================
  var deferredInstall = null;
  var isStandalone = (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) || window.navigator.standalone === true;
  var isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  function installDismissed(){ try{ return localStorage.getItem(INSTALL_DISMISS_KEY) === "1"; }catch(e){ return false; } }
  function renderInstallConfig(){
    var st = $("install-config-status"), btn = $("btn-install-config");
    btn.hidden = !deferredInstall || isStandalone;
    if(isStandalone) st.textContent = "✓ O Caderninho já está instalado neste aparelho.";
    else if(deferredInstall) st.textContent = "Toque em “Instalar agora” para colocar o ícone na tela inicial. Funciona sem internet.";
    else st.textContent = "Para instalar, abra este endereço no Chrome (Android) ou no Safari (iPhone) e siga os passos abaixo.";
  }
  function renderInstallCard(){
    renderInstallConfig();
    var card = $("install-card"), btn = $("btn-install"), hint = $("install-hint");
    if(isStandalone || installDismissed() || location.protocol === "file:"){ card.hidden = true; return; }
    if(deferredInstall){
      card.hidden = false; btn.hidden = false;
      hint.textContent = "Fica com ícone na tela inicial e funciona sem internet.";
    } else if(isIOS){
      card.hidden = false; btn.hidden = true;
      hint.textContent = "No Safari, toque em Compartilhar (□↑) e depois em “Adicionar à Tela de Início”.";
    } else {
      card.hidden = true;
    }
  }
  window.addEventListener("beforeinstallprompt", function(e){
    e.preventDefault();
    deferredInstall = e;
    renderInstallCard();
  });
  window.addEventListener("appinstalled", function(){
    deferredInstall = null;
    $("install-card").hidden = true;
    renderInstallConfig();
    showToast("App instalado! Procure o ícone do Caderninho na tela inicial.", 4000);
  });
  function pedirInstalacao(){
    if(!deferredInstall) return;
    deferredInstall.prompt();
    deferredInstall.userChoice.then(function(){ deferredInstall = null; renderInstallCard(); }).catch(function(){});
  }
  $("btn-install").addEventListener("click", pedirInstalacao);
  $("btn-install-config").addEventListener("click", pedirInstalacao);
  $("btn-install-close").addEventListener("click", function(){
    try{ localStorage.setItem(INSTALL_DISMISS_KEY, "1"); }catch(e){}
    $("install-card").hidden = true;
  });

  var swReg = null;
  function initServiceWorker(){
    if(!("serviceWorker" in navigator) || location.protocol === "file:") return;
    var updateRequested = false;
    function showUpdate(worker){
      $("update-bar").hidden = false;
      $("btn-update").onclick = function(){
        updateRequested = true;
        worker.postMessage({type:"SKIP_WAITING"});
      };
    }
    navigator.serviceWorker.addEventListener("controllerchange", function(){
      if(updateRequested) location.reload();
    });
    navigator.serviceWorker.ready.then(function(){ if(currentTab === "config") renderVersao(); }).catch(function(){});
    navigator.serviceWorker.register("sw.js").then(function(reg){
      swReg = reg;
      if(reg.waiting && navigator.serviceWorker.controller) showUpdate(reg.waiting);
      reg.addEventListener("updatefound", function(){
        var nw = reg.installing;
        if(!nw) return;
        nw.addEventListener("statechange", function(){
          if(nw.state === "installed" && navigator.serviceWorker.controller) showUpdate(nw);
        });
      });
      // Procura versão nova sempre que o app volta para a tela
      document.addEventListener("visibilitychange", function(){
        if(document.visibilityState === "visible") reg.update().catch(function(){});
      });
    }).catch(function(){});
  }

  function renderVersao(){
    var el = $("app-version");
    if(!window.caches || !caches.keys){ el.textContent = "—"; return; }
    caches.keys().then(function(keys){
      var k = keys.filter(function(x){ return x.indexOf("caderninho-") === 0; })[0];
      if(!k){ el.textContent = "—"; return; }
      var v = k.replace("caderninho-","");
      el.textContent = v.indexOf("__") === 0 ? "de teste" : v.slice(0,7);
    }).catch(function(){ el.textContent = "—"; });
  }
  $("btn-check-update").addEventListener("click", function(){
    var btn = this;
    if(!swReg){ showToast("Atualização automática indisponível neste navegador."); return; }
    if(!navigator.onLine){ showToast("Sem internet agora. Tente quando estiver conectado."); return; }
    btn.disabled = true; btn.textContent = "Procurando…";
    swReg.update().then(function(){
      // dá um tempinho para a versão nova (se houver) terminar de baixar
      setTimeout(function(){
        btn.disabled = false; btn.textContent = "Procurar atualização";
        if(swReg.waiting || swReg.installing) showToast("Versão nova encontrada! Toque em “Atualizar” no topo.", 3500);
        else showToast("Você já está na versão mais recente.");
      }, 1500);
    }).catch(function(){
      btn.disabled = false; btn.textContent = "Procurar atualização";
      showToast("Não consegui verificar agora. Tente de novo mais tarde.");
    });
  });

  function renderConfig(){
    renderBackupStatus();
    renderInstallConfig();
    if(currentTab === "config") renderVersao();
  }

  // =====================================================================
  //  TELA DE ABERTURA
  // =====================================================================
  function initSplash(){
    var sp = $("splash");
    var meta = $("meta-theme");
    function corNormal(){ if(meta) meta.setAttribute("content", "#FDF6F0"); }
    if(!sp || getComputedStyle(sp).display === "none"){ if(sp) sp.remove(); corNormal(); return; }
    var h = new Date().getHours();
    $("splash-hello").textContent = (h >= 5 && h < 12) ? "Bom dia! ☀️" : (h >= 12 && h < 18) ? "Boa tarde! 🌤️" : "Boa noite! 🌙";
    var hoje = todayISO();
    var entregasHoje = state.encomendas.filter(function(e){ return encomendaAberta(e) && e.dataEntrega === hoje; }).length;
    var atrasadas = state.encomendas.filter(function(e){ return encomendaAberta(e) && e.dataEntrega < hoje; }).length;
    var partes = [];
    if(entregasHoje) partes.push(entregasHoje === 1 ? "📦 1 encomenda para hoje" : "📦 " + entregasHoje + " encomendas para hoje");
    if(atrasadas) partes.push(atrasadas === 1 ? "1 atrasada" : atrasadas + " atrasadas");
    if(partes.length) $("splash-sub").textContent = partes.join(" · ");
    var reduzido = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var fechado = false;
    function fechar(){
      if(fechado) return;
      fechado = true;
      sp.classList.add("out");
      corNormal();
      setTimeout(function(){ sp.remove(); }, 480);
    }
    sp.addEventListener("click", fechar);
    setTimeout(fechar, reduzido ? 600 : 1700);
  }

  // =====================================================================
  //  RENDERIZAÇÃO GERAL / INICIALIZAÇÃO
  // =====================================================================
  function renderAll(){
    renderPainel();
    renderVendas();
    renderEncomendas();
    renderClientes();
    renderProdutos();
    renderCompras();
    renderReceitas();
    renderConfig();
  }
  function resetAllForms(){
    resetVendaForm();
    resetEncomendaForm();
    resetClienteForm();
    resetProdutoForm();
    resetReceitaForm();
    resetCompraForm();
    fecharTodosForms();
  }

  loadState();
  initSplash();
  resetAllForms();
  showTab(tabFromHash());
  initFileStorage().then(aplicarCatalogo);
  requestPersistentStorage();
  renderInstallCard();
  initServiceWorker();
})();
