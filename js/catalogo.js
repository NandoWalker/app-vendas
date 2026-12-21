/*
 * Catálogo do Caderninho: fichas técnicas, compras e produtos que chegam pela atualização do app,
 * e a importação de arquivo que "só adiciona".
 *
 * Regras (valem para o catálogo e para a importação):
 *  - Só ADICIONA o que não existe no aparelho. Nada é apagado.
 *  - Ficha técnica que já existe só é atualizada pelo catálogo se, no aparelho, ela ainda estiver
 *    igual a uma versão publicada antes (campo "anteriores"). Se alguém mexeu nela, fica como está.
 *  - Item do catálogo que o aparelho já recebeu e depois apagou não volta (lista "vistos").
 *
 * Funciona no navegador (window.Catalogo) e no Node (module.exports), para testes e geração.
 */
(function(root){
  "use strict";

  function txt(s){
    return String(s == null ? "" : s).normalize("NFD").replace(/[̀-ͯ]/g, "")
      .replace(/\s+/g, " ").trim().toLowerCase();
  }
  function n6(x){ x = Number(x); return isFinite(x) ? Math.round(x * 1e6) / 1e6 : 0; }
  function lista(o, k){ return (o && Array.isArray(o[k])) ? o[k].filter(function(x){ return x && typeof x === "object"; }) : []; }
  function porId(arr){ var m = {}; arr.forEach(function(x){ if(x.id) m[x.id] = x; }); return m; }
  function clone(o){ return JSON.parse(JSON.stringify(o)); }
  function uidPadrao(){ return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

  // Impressão digital do conteúdo de uma ficha (detecta se alguém mexeu nela)
  function hash(s){
    var h1 = 0x811c9dc5, h2 = 0x9e3779b9;
    for(var i = 0; i < s.length; i++){
      var c = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ c, 0x01000193);
      h2 = Math.imul(h2 ^ c, 0x5bd1e995); h2 ^= h2 >>> 15;
    }
    return ("0000000" + (h1 >>> 0).toString(16)).slice(-8) + ("0000000" + (h2 >>> 0).toString(16)).slice(-8);
  }
  function unidadesDe(r){ var u = Number(r && r.unidades); return (isFinite(u) && u > 0) ? u : 0; }
  function impressaoReceita(r){
    var partes = [
      txt(r.nome), txt(r.rendimento), n6(r.margem1 || 1.5), n6(r.margem2 || 2),
      (Array.isArray(r.itens) ? r.itens : []).filter(Boolean).map(function(it){ return [txt(it.etapa), txt(it.insumoNome), n6(it.quantidade)]; })
    ];
    // "unidades" só entra quando preenchido: fichas sem ele mantêm a mesma impressão de antes
    if(unidadesDe(r)) partes.push(n6(unidadesDe(r)));
    return hash(JSON.stringify(partes));
  }
  var RE_IMPRESSAO = /^[0-9a-f]{16}$/;
  function anterioresDe(r){
    return Array.isArray(r.anteriores) ? r.anteriores.filter(function(f){ return typeof f === "string" && RE_IMPRESSAO.test(f); }) : [];
  }

  function chaveReceita(r){ return txt(r.nome) + "|" + txt(r.rendimento); }
  function chaveCompra(c){ return [txt(c.insumoNome), c.data || "", n6(c.quantidade), n6(c.valorPago), txt(c.unidade)].join("|"); }
  function chaveProduto(p){ return txt(p.nome); }
  function chaveCliente(c){ return txt(c.nome); }

  function receitaLimpa(r, id){
    var out = {
      id: id, nome: String(r.nome || ""), rendimento: String(r.rendimento || ""),
      margem1: Number(r.margem1) || 1.5, margem2: Number(r.margem2) || 2,
      itens: (Array.isArray(r.itens) ? r.itens : []).filter(Boolean).map(function(it){
        return {etapa: String(it.etapa || ""), insumoNome: String(it.insumoNome || ""), quantidade: Number(it.quantidade) || 0};
      })
    };
    if(unidadesDe(r)) out.unidades = unidadesDe(r);
    return out;
  }
  function compraLimpa(c, id){
    return {id: id, data: c.data, insumoNome: String(c.insumoNome || ""), unidade: String(c.unidade || ""), quantidade: Number(c.quantidade) || 0, valorPago: Number(c.valorPago) || 0};
  }
  function produtoLimpo(p, id, receitaId){
    return {id: id, nome: String(p.nome || ""), categoria: String(p.categoria || ""), preco: Number(p.preco) || 0, receitaId: receitaId || ""};
  }

  /*
   * Junta em "alvo" (estado do aparelho, alterado no lugar) o que há de novo em "fonte".
   * opts.cats: {receitas, compras, produtos, clientes, vendas, encomendas} → true para incluir
   * opts.vistos: {id:true} dos itens de catálogo já recebidos antes (não voltam se foram apagados)
   * opts.atualizarReceitas: aplica alterações de fichas (só catálogo)
   * opts.comprasDasFichas: traz as compras dos ingredientes das fichas novas que não têm compra no aparelho
   */
  function mesclar(alvo, fonte, opts){
    opts = opts || {};
    var cats = opts.cats || {};
    var vistos = opts.vistos || {};
    var novoId = opts.uid || uidPadrao;
    var res = {receitas: 0, receitasAtualizadas: 0, compras: 0, produtos: 0, clientes: 0, vendas: 0, pagamentos: 0, encomendas: 0};
    ["receitas", "compras", "produtos", "clientes", "vendas", "pagamentos", "encomendas"].forEach(function(k){
      if(!Array.isArray(alvo[k])) alvo[k] = [];
    });

    // ---------- Fichas técnicas ----------
    var recId = porId(alvo.receitas), recChave = {};
    alvo.receitas.forEach(function(r){ recChave[chaveReceita(r)] = r; });
    var mapaRec = {};
    var receitasNovas = [];
    lista(fonte, "receitas").forEach(function(fr){
      var atual = fr.id ? recId[fr.id] : null;
      var anteriores = anterioresDe(fr);
      if(atual){
        mapaRec[fr.id] = atual.id;
        if(cats.receitas && opts.atualizarReceitas && anteriores.length){
          var fpAtual = impressaoReceita(atual);
          if(fpAtual !== impressaoReceita(fr) && anteriores.indexOf(fpAtual) > -1){
            var nova = receitaLimpa(fr, atual.id);
            atual.nome = nova.nome; atual.rendimento = nova.rendimento;
            atual.margem1 = nova.margem1; atual.margem2 = nova.margem2; atual.itens = nova.itens;
            atual.unidades = nova.unidades || 0;
            recChave[chaveReceita(atual)] = atual;
            res.receitasAtualizadas++;
          }
        }
        return;
      }
      var igual = recChave[chaveReceita(fr)];
      if(igual){ if(fr.id) mapaRec[fr.id] = igual.id; return; }
      if(!cats.receitas) return;
      if(fr.id && vistos[fr.id]) return;                         // já veio antes e foi apagada
      if(opts.atualizarReceitas && anteriores.length) return;    // alteração de uma ficha que não existe mais aqui
      var r = receitaLimpa(fr, fr.id || novoId());
      alvo.receitas.push(r);
      recId[r.id] = r; recChave[chaveReceita(r)] = r;
      if(fr.id) mapaRec[fr.id] = r.id;
      receitasNovas.push(r);
      res.receitas++;
    });

    // ---------- Compras (custos) ----------
    var compId = porId(alvo.compras), compChave = {}, insumoComCompra = {};
    alvo.compras.forEach(function(c){ compChave[chaveCompra(c)] = true; insumoComCompra[txt(c.insumoNome)] = true; });
    var insumoFaltando = {};
    if(opts.comprasDasFichas && !cats.compras){
      receitasNovas.forEach(function(r){
        r.itens.forEach(function(it){ var k = txt(it.insumoNome); if(k && !insumoComCompra[k]) insumoFaltando[k] = true; });
      });
    }
    lista(fonte, "compras").forEach(function(fc){
      if((fc.id && compId[fc.id]) || compChave[chaveCompra(fc)]) return;
      if(fc.id && vistos[fc.id]) return;
      if(!(cats.compras || insumoFaltando[txt(fc.insumoNome)])) return;
      var c = compraLimpa(fc, fc.id || novoId());
      alvo.compras.push(c);
      compId[c.id] = c; compChave[chaveCompra(c)] = true;
      res.compras++;
    });

    // ---------- Produtos ----------
    if(cats.produtos){
      var prodId = porId(alvo.produtos), prodChave = {};
      alvo.produtos.forEach(function(p){ prodChave[chaveProduto(p)] = true; });
      lista(fonte, "produtos").forEach(function(fp){
        if((fp.id && prodId[fp.id]) || prodChave[chaveProduto(fp)]) return;
        if(fp.id && vistos[fp.id]) return;
        var rid = fp.receitaId ? (mapaRec[fp.receitaId] || (recId[fp.receitaId] ? fp.receitaId : "")) : "";
        var p = produtoLimpo(fp, fp.id || novoId(), rid);
        alvo.produtos.push(p);
        prodId[p.id] = p; prodChave[chaveProduto(p)] = true;
        res.produtos++;
      });
    }

    // ---------- Clientes (e o vínculo de vendas, pagamentos e encomendas) ----------
    var cliId = porId(alvo.clientes), cliChave = {};
    alvo.clientes.forEach(function(c){ cliChave[chaveCliente(c)] = c; });
    var fonteCli = porId(lista(fonte, "clientes"));
    var mapaCli = {};
    function adicionarCliente(fc){
      var id = (fc.id && !cliId[fc.id]) ? fc.id : novoId();
      var c = {id: id, nome: String(fc.nome || "").trim(), telefone: String(fc.telefone || ""), obs: String(fc.obs || "")};
      alvo.clientes.push(c);
      cliId[c.id] = c; cliChave[chaveCliente(c)] = c;
      res.clientes++;
      return c;
    }
    function ligarCliente(fc){
      var id;
      if(fc.id && cliId[fc.id]) id = fc.id;
      else { var igual = cliChave[chaveCliente(fc)]; id = igual ? igual.id : adicionarCliente(fc).id; }
      if(fc.id) mapaCli[fc.id] = id;
      return id;
    }
    if(cats.clientes) lista(fonte, "clientes").forEach(function(fc){ if(String(fc.nome || "").trim()) ligarCliente(fc); });
    // Cliente de uma venda/encomenda/pagamento importado: usa o do aparelho; se faltar, traz junto
    function clienteDestino(clienteId, clienteNome){
      if(clienteId && mapaCli[clienteId]) return mapaCli[clienteId];
      if(clienteId && cliId[clienteId]) return clienteId;
      var fc = clienteId ? fonteCli[clienteId] : null;
      if(fc && String(fc.nome || "").trim()) return ligarCliente(fc);
      var igual = clienteNome ? cliChave[txt(clienteNome)] : null;
      if(igual) return igual.id;
      return clienteId || null;    // cliente apagado na origem: mantém só o nome gravado na venda
    }

    // ---------- Vendas e pagamentos ----------
    var venId = porId(alvo.vendas);
    if(cats.vendas){
      lista(fonte, "vendas").forEach(function(fv){
        if(fv.id && venId[fv.id]) return;
        var v = clone(fv);
        v.id = fv.id || novoId();
        v.clienteId = clienteDestino(fv.clienteId, fv.clienteNome);
        alvo.vendas.push(v);
        venId[v.id] = v;
        res.vendas++;
      });
      var pagId = porId(alvo.pagamentos);
      lista(fonte, "pagamentos").forEach(function(fp){
        if(fp.id && pagId[fp.id]) return;
        var p = clone(fp);
        p.id = fp.id || novoId();
        p.clienteId = clienteDestino(fp.clienteId, "");
        p.vendaId = (fp.vendaId && venId[fp.vendaId]) ? fp.vendaId : null;
        alvo.pagamentos.push(p);
        pagId[p.id] = p;
        res.pagamentos++;
      });
    }

    // ---------- Encomendas ----------
    if(cats.encomendas){
      var encId = porId(alvo.encomendas);
      lista(fonte, "encomendas").forEach(function(fe){
        if(fe.id && encId[fe.id]) return;
        var e = clone(fe);
        e.id = fe.id || novoId();
        e.clienteId = clienteDestino(fe.clienteId, fe.clienteNome);
        e.vendaGeradaId = (fe.vendaGeradaId && venId[fe.vendaGeradaId]) ? fe.vendaGeradaId : null;
        alvo.encomendas.push(e);
        encId[e.id] = e;
        res.encomendas++;
      });
    }
    return res;
  }

  /*
   * Gera o novo catálogo a publicar: catálogo atual + o que há de novo ou alterado em "pc"
   * (comparado com o que já foi publicado: seed + catálogo atual).
   * cats: {receitas, compras, produtos}
   */
  function gerarCatalogo(pc, seed, atual, cats, versao){
    cats = cats || {receitas: true, compras: true};
    var pubId = {receitas: {}, compras: {}, produtos: {}};
    var pubChave = {receitas: {}, compras: {}, produtos: {}};
    var impressoes = {};    // id da ficha → todas as versões já publicadas
    var chaveDe = {receitas: chaveReceita, compras: chaveCompra, produtos: chaveProduto};
    function anotarImpressao(r){
      var l = impressoes[r.id] || (impressoes[r.id] = []);
      [impressaoReceita(r)].concat(anterioresDe(r)).forEach(function(f){ if(l.indexOf(f) < 0) l.push(f); });
    }
    [seed, atual].forEach(function(src){
      ["receitas", "compras", "produtos"].forEach(function(k){
        lista(src, k).forEach(function(x){
          if(x.id) pubId[k][x.id] = true;
          pubChave[k][chaveDe[k](x)] = true;
          if(k === "receitas" && x.id) anotarImpressao(x);
        });
      });
    });

    var saida = {
      versao: versao || new Date().toISOString(),
      receitas: clone(lista(atual, "receitas")),
      compras: clone(lista(atual, "compras")),
      produtos: clone(lista(atual, "produtos"))
    };
    var res = {receitasNovas: [], receitasAlteradas: [], compras: [], produtos: []};

    if(cats.receitas) lista(pc, "receitas").forEach(function(r){
      if(r.id && pubId.receitas[r.id]){
        var fp = impressaoReceita(r);
        var publicadas = impressoes[r.id] || [];
        if(publicadas.indexOf(fp) > -1) return;          // igual a uma versão já publicada
        var entrada = receitaLimpa(r, r.id);
        entrada.anteriores = publicadas.slice();
        var i = saida.receitas.findIndex(function(x){ return x.id === r.id; });
        if(i > -1) saida.receitas[i] = entrada; else saida.receitas.push(entrada);
        res.receitasAlteradas.push(entrada);
        return;
      }
      if(pubChave.receitas[chaveReceita(r)]) return;
      var nova = receitaLimpa(r, r.id || uidPadrao());
      saida.receitas.push(nova);
      res.receitasNovas.push(nova);
    });
    if(cats.compras) lista(pc, "compras").forEach(function(c){
      if((c.id && pubId.compras[c.id]) || pubChave.compras[chaveCompra(c)]) return;
      var nova = compraLimpa(c, c.id || uidPadrao());
      saida.compras.push(nova);
      pubChave.compras[chaveCompra(nova)] = true;
      res.compras.push(nova);
    });
    if(cats.produtos) lista(pc, "produtos").forEach(function(p){
      if((p.id && pubId.produtos[p.id]) || pubChave.produtos[chaveProduto(p)]) return;
      var novo = produtoLimpo(p, p.id || uidPadrao(), p.receitaId);
      saida.produtos.push(novo);
      pubChave.produtos[chaveProduto(novo)] = true;
      res.produtos.push(novo);
    });
    return {catalogo: saida, novidades: res};
  }

  // "3 fichas técnicas novas, 2 fichas atualizadas e 4 compras"
  function plural(n, um, varios){ return n + " " + (n === 1 ? um : varios); }
  function juntar(partes){
    if(partes.length <= 1) return partes.join("");
    return partes.slice(0, -1).join(", ") + " e " + partes[partes.length - 1];
  }
  function resumo(res){
    var p = [];
    if(res.receitas) p.push(plural(res.receitas, "ficha técnica nova", "fichas técnicas novas"));
    if(res.receitasAtualizadas) p.push(plural(res.receitasAtualizadas, "ficha atualizada", "fichas atualizadas"));
    if(res.compras) p.push(plural(res.compras, "compra", "compras"));
    if(res.produtos) p.push(plural(res.produtos, "produto", "produtos"));
    if(res.clientes) p.push(plural(res.clientes, "cliente", "clientes"));
    if(res.vendas) p.push(plural(res.vendas, "venda", "vendas"));
    if(res.pagamentos) p.push(plural(res.pagamentos, "pagamento", "pagamentos"));
    if(res.encomendas) p.push(plural(res.encomendas, "encomenda", "encomendas"));
    return juntar(p);
  }

  var api = {
    mesclar: mesclar, gerarCatalogo: gerarCatalogo, resumo: resumo, juntar: juntar, plural: plural,
    impressaoReceita: impressaoReceita, chaveReceita: chaveReceita, chaveCompra: chaveCompra, chaveProduto: chaveProduto
  };
  if(typeof module === "object" && module.exports) module.exports = api;
  else root.Catalogo = api;
})(typeof window !== "undefined" ? window : this);
