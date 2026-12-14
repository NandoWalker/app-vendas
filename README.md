# Caderninho Completo — app de vendas

App de vendas para confeitaria: vendas, encomendas, clientes (com fiado), produtos, compras de insumos e fichas técnicas com custo e preço sugerido.

É um **PWA** (Progressive Web App): abre no navegador, pode ser **instalado no celular** com ícone na tela inicial e **funciona sem internet**. Os dados ficam guardados no próprio aparelho.

## Estrutura

| Arquivo | Função |
|---|---|
| `index.html` | Tela do app |
| `css/app.css` | Visual (celular primeiro; vira layout com menu lateral em telas ≥ 960px) |
| `js/app.js` | Toda a lógica |
| `js/seed.js` | Fichas técnicas e compras iniciais (usadas só no primeiro acesso, se o aparelho estiver vazio) |
| `sw.js` | Service worker: guarda o app para uso offline e avisa quando há versão nova |
| `manifest.webmanifest` | Nome, ícones e cores para instalação |
| `fonts/`, `icons/` | Fontes (Fraunces e Karla, licença OFL) e ícones, hospedados no próprio app |
| `.github/workflows/pages.yml` | Publica no GitHub Pages a cada push na `main` |

## Publicar (uma vez só)

1. Faça o merge para a branch `main`.
2. No GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. Aguarde a action “Publicar app (GitHub Pages)” terminar. O endereço fica em `https://<usuario>.github.io/app-vendas/`.

A cada novo push na `main` o app é republicado; quem estiver com o app instalado vê o aviso **“Nova versão do app disponível → Atualizar”**.

## Instalar no celular

- **Android (Chrome):** abra o endereço → botão **Instalar** que aparece no Painel, ou menu ⋮ → **Instalar app**.
- **iPhone (Safari):** abra o endereço → Compartilhar (□↑) → **Adicionar à Tela de Início**.

## Levar os dados da versão antiga (HTML único) para o app

Os dados do navegador **não passam sozinhos** de um endereço para outro. Então:

1. Na versão antiga: Painel → “Como usar sem internet + backup” → **Copiar backup completo**.
2. Mande esse texto para você mesmo (WhatsApp, e-mail…).
3. No app novo: Painel → **Backup, restauração e instalação** → cole o texto → **Restaurar backup colado**.

## Backup

Os dados ficam só no aparelho. Use **Painel → Fazer backup agora** com frequência: no celular abre o compartilhamento (WhatsApp, Drive, e-mail); no computador baixa um arquivo `.json`. Para restaurar, use “Escolher arquivo de backup…” ou cole o texto.
Antes de qualquer restauração, o app guarda automaticamente uma cópia dos dados atuais.

## Rodar localmente

```bash
python3 -m http.server 8080
```

Abra `http://localhost:8080`. Sem o carimbo de versão do deploy, o service worker usa “rede primeiro”, então alterações aparecem ao recarregar.
