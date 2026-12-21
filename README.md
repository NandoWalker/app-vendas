# Caderninho Completo — app de vendas

App de vendas para confeitaria: vendas, encomendas, clientes (com fiado), produtos, compras de insumos e fichas técnicas com custo e preço sugerido. Abre com uma tela de abertura animada e tem uma aba ⚙️ Ajustes com backup, restauração, armazenamento, instalação e versão.

É um **PWA** (Progressive Web App): abre no navegador, pode ser **instalado no celular** com ícone na tela inicial e **funciona sem internet**. Os dados ficam guardados no próprio aparelho.

## Estrutura

| Arquivo | Função |
|---|---|
| `index.html` | Tela do app |
| `css/app.css` | Visual (celular primeiro; vira layout com menu lateral em telas ≥ 960px) |
| `js/app.js` | Toda a lógica |
| `js/seed.js` | Fichas técnicas e compras iniciais (usadas só no primeiro acesso, se o aparelho estiver vazio) |
| `js/catalogo.js` | Regras de “só adicionar o que é novo” (catálogo publicado e importação de arquivo) |
| `dados/catalogo.json` | Fichas técnicas, compras e produtos publicados: chegam aos aparelhos junto com a atualização do app |
| `sw.js` | Service worker: guarda o app para uso offline e avisa quando há versão nova |
| `manifest.webmanifest` | Nome, ícones e cores para instalação |
| `fonts/`, `icons/` | Fontes (Fraunces e Karla, licença OFL) e ícones, hospedados no próprio app |
| `.github/workflows/pages.yml` | Publica no GitHub Pages (branch `gh-pages`) a cada push na `main` |

## Publicação

O app está publicado em **https://nandowalker.github.io/app-vendas/**.

O GitHub Pages serve a branch `gh-pages`, que é gerada automaticamente: a cada push na `main`, o workflow
`.github/workflows/pages.yml` monta o site, carimba a versão no service worker e publica na `gh-pages`.
Em 1 a 3 minutos a versão nova está no ar, e quem estiver com o app instalado vê o aviso
**“Nova versão do app disponível → Atualizar”**.

Não edite a branch `gh-pages` à mão: ela é sobrescrita a cada publicação.

## Instalar no celular

- **Android (Chrome):** abra o endereço → botão **Instalar** que aparece no Painel, ou menu ⋮ → **Instalar app**.
- **iPhone (Safari):** abra o endereço → Compartilhar (□↑) → **Adicionar à Tela de Início**.

## Levar os dados da versão antiga (HTML único) para o app

Os dados do navegador **não passam sozinhos** de um endereço para outro. Então:

1. Na versão antiga: Painel → “Como usar sem internet + backup” → **Copiar backup completo**.
2. Mande esse texto para você mesmo (WhatsApp, e-mail…).
3. No app novo: aba **⚙️ Ajustes** → Importar ou restaurar → cole o texto → **Ler backup colado** → **Substituir TUDO deste aparelho por este backup**.

## Backup

Os dados ficam só no aparelho. Use **⚙️ Ajustes → Salvar backup em arquivo** com frequência (o Painel avisa quando o último backup tem mais de 7 dias): no celular abre o compartilhamento (WhatsApp, Drive, e-mail); no computador baixa um arquivo `.json`.

## Importar ou restaurar

Em **⚙️ Ajustes → Importar ou restaurar**, escolha o arquivo (ou cole o texto). O app mostra o que há de **novo** no backup, por tipo, e você escolhe:

- **Adicionar selecionados**: só entra o que ainda não existe no aparelho. Nada é apagado nem alterado.
  - Fichas técnicas, compras e produtos vêm marcados.
  - Clientes, vendas e encomendas vêm desmarcados.
  - Vendas e encomendas trazem junto os clientes que faltarem.
- **Substituir TUDO**: troca todos os dados do aparelho pelos do backup.

Antes de importar ou restaurar, o app guarda automaticamente uma cópia dos dados atuais.

## Mandar fichas técnicas e custos novos para o celular (pela atualização)

As fichas técnicas, compras e produtos publicados em `dados/catalogo.json` chegam aos aparelhos junto com a atualização do app.

- Só **entra o que é novo**: nada do que está no celular é apagado.
- Item que já chegou uma vez e foi apagado no celular **não volta**.
- Ficha técnica **alterada** só é atualizada no celular se lá ela ainda estiver igual à versão publicada antes. Se alguém mexeu nela no celular, a versão do celular fica.
- O campo **Rende (unidades)** da ficha vai junto: preencher ou mudar só ele já conta como ficha alterada.

Para publicar o que você criou no computador:

1. No app, no computador: **⚙️ Ajustes → Mandar fichas e custos para o celular → Gerar arquivo de atualização**. Baixa um `catalogo.json` com o que ainda não foi publicado.
2. Mande o arquivo para o Claude, ou envie-o em [github.com/NandoWalker/app-vendas/upload/main/dados](https://github.com/NandoWalker/app-vendas/upload/main/dados) → **Commit changes**.
3. Em poucos minutos a atualização sai. No celular, toque em **Atualizar** quando aparecer o aviso.

Clientes e vendas **nunca** vão por esse caminho: o repositório é público. Para eles use a importação de arquivo (acima), mandando o backup em particular.

## Rodar localmente

```bash
python3 -m http.server 8080
```

Abra `http://localhost:8080`. Sem o carimbo de versão do deploy, o service worker usa “rede primeiro”, então alterações aparecem ao recarregar.
