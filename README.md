# SimpleGit

![Interface do SimpleGit](assets/screenshot.png)

**SimpleGit** é um cliente Git desktop minimalista, rápido e direto ao ponto para Linux, construído com **Tauri v2 + Rust** e interface web leve (HTML, CSS e JavaScript puro).

A proposta do projeto é simples: **zero "espaçonave" na tela.** Em vez de dezenas de menus técnicos, o SimpleGit separa claramente as responsabilidades:

* **No terminal (setup único):** `git init`, `git clone`, configuração de `remote`, chaves SSH, `.gitignore` e credenciais.
* **Na interface (uso diário):** explorar os arquivos, ver alterações e diffs, consultar o histórico, commitar, sincronizar (`Pull` / `Push`) e juntar as branches na `main` (`Merge`).

---

> [!WARNING]
> **O botão `Merge` junta TODAS as outras branches na `main` e as apaga, no computador e no GitHub.**
> Foi feito para quem trabalha sozinho. Leia [Como funciona o Merge](#como-funciona-o-merge) antes de usar.

---

## O que cada botão faz

| Botão | O que acontece |
|---|---|
| **Abrir Repositório** | Abre uma pasta que já é um repositório Git. |
| **Atualizar** | Relê o repositório (isso também acontece sozinho quando os arquivos mudam). |
| **Commit** | Inclui **todos** os arquivos alterados e novos (`git add -A`) e cria o commit. |
| **Pull** | `git pull`. |
| **Push** | Envia a branch atual. No repositório do próprio SimpleGit, também cria a tag de versão. |
| **Merge** | Traz todas as branches para a `main` e apaga as que entrarem sem erro. |
| **↺ no arquivo** | Descarta a alteração. Arquivo novo é **apagado do disco**. |
| **↺ no commit ou no reflog** | `git reset --hard`: **descarta** as alterações locais e os commits posteriores. |
| **↗ / Abrir arquivo** | Abre o arquivo no app padrão do sistema. |
| **>_ Terminal** | Abre o terminal na pasta do repositório. |

---

## Como funciona o Merge

O botão só funciona com a `main` (ou `master`) selecionada.

1. **Revisão:** o app consulta o `origin` e lista todas as outras branches, com os commits e arquivos que faltam na `main`. Nada é alterado nesta etapa.
2. **Confirmação:** nada é mergeado nem apagado antes do clique em **Mergear tudo e apagar**.
3. **Execução:** uma branch por vez. O que falta entra na `main` e a branch é apagada **no computador e no `origin`**.
4. **Resultado:** a tela mostra o que foi apagado e o que ficou, com o motivo.

| Situação da branch | Resultado |
|---|---|
| Tem novidades e não há conflito | Entra na `main` e é apagada |
| Não tem nada que falte na `main` | É apagada direto (o histórico próprio dela, se houver, se perde) |
| Conflito | Fica como está; resolva pelo terminal |
| A local e a do GitHub divergiram | Fica como está; resolva pelo terminal |
| Há alterações sem commit | Branches com novidades ficam; as sem novidades são apagadas mesmo assim |
| Alguém enviou commits depois da revisão | Não é apagada no GitHub |
| Está aberta em outro worktree | É apagada no GitHub, mas a local fica e o erro aparece |

> [!CAUTION]
> * Branches com **trabalho pela metade** também entram na `main`. Se não quiser isso, não use o botão.
> * Em repositório **compartilhado**, isso apaga branches de outras pessoas no GitHub.
> * Não há botão de desfazer.
> * A `main` **não é enviada sozinha**: depois do Merge, clique em **Push**.

Remotos que não se chamam `origin` são ignorados.

---

## Principais Recursos

* **Layout em 4 colunas redimensionáveis e reordenáveis:**
  1. **Arquivos:** árvore completa de diretórios do repositório (respeitando `.gitignore`), com pastas recolhidas por padrão, bolinhas de status e contagem quando há alterações dentro.
  2. **Alterações & Commit:** lista dedicada com os arquivos que mudaram (`MOD`, `ADD`, `NOVO`, `DEL`, `REN`, `COP`), resumo no topo, descarte com confirmação (`↺`) e caixa de mensagem para commit automático (todos os arquivos alterados entram no commit sem precisar marcar um por um).
  3. **Histórico:** grafo SVG limpo com curvas de branch/merge, clique para inspecionar os arquivos de qualquer commit, clique no hash para copiar e botão `↺` no hover para reverter a branch atual para um commit específico (com confirmação).
  4. **Visualizador de Diff:** alternância entre modo **Inline** e **Lado a lado**, placar `+N`/`-N` e botão **Abrir arquivo** (ou 2 cliques na árvore) para abrir no app padrão do sistema via `xdg-open`.
* **Arrastar e soltar colunas:** segure pelo cabeçalho de qualquer coluna para mudar a ordem. A ordem e as larguras ficam salvas localmente.
* **Atualização em tempo real:** observador de arquivos (`notify`) + auto-refresh ao focar a janela.
* **Tema Claro e Escuro:** alternância instantânea com preferência salva localmente.
* **Botão de Terminal (`>_ Terminal`):** abre o emulador de terminal nativo do sistema (priorizando `$TERMINAL` ou terminais comuns como `ptyxis`, `kgx`, `gnome-terminal`, `kitty`, `alacritty`, etc.) já posicionado na pasta do repositório.
* **Herda suas configurações do Git:** como o backend em Rust chama o binário `git` do próprio sistema, ele utiliza automaticamente suas chaves SSH, `credential.helper` e remotes já configurados.

---

## Stack Utilizada

* **Backend Desktop:** Rust + Tauri v2 (`tauri-plugin-dialog`, `notify`)
* **Frontend:** HTML, CSS e JavaScript puro (sem frameworks nem bundler)
* **Integração Git:** chamadas diretas ao comando `git` via `std::process::Command`

---

## Estrutura do Projeto

```text
SimpleGit/
├── src-tauri/
│   ├── build.rs
│   ├── Cargo.toml
│   ├── tauri.conf.json
│   ├── capabilities/
│   │   └── default.json
│   ├── icons/
│   └── src/
│       ├── main.rs
│       └── lib.rs
└── src/
    ├── index.html
    ├── styles.css
    └── app.js
```

---

## Como compilar e rodar no Arch Linux / CachyOS

### 1. Dependências do sistema

```bash
sudo pacman -S --needed webkit2gtk-4.1 base-devel curl wget file openssl appmenu-gtk-module gtk3 libappindicator-gtk3 librsvg xdotool
```

### 2. Compilar o binário

Requer Rust e Node.js. Dentro da pasta `SimpleGit/`:

```bash
npx @tauri-apps/cli@2 build --no-bundle
```

O executável será gerado em `src-tauri/target/release/SimpleGit`.

---

## Versões e atualização

No repositório do próprio SimpleGit, o **Push** cria a tag `v0.9.N` quando o commit atual ainda não tem uma. A tag dispara a release no GitHub Actions, que exige o secret `TAURI_SIGNING_PRIVATE_KEY`. Em outros repositórios, o Push não cria tags.

O app procura atualizações ao abrir. Isso vale para a instalação por pacote da release (como o AppImage), não para o binário compilado localmente.

---

## Limitações conhecidas

* Nomes de arquivo com acento podem aparecer escapados e duplicados.
* `↺` não desfaz alterações que já estão preparadas (staged).
* Conflitos de merge não são resolvidos na interface.

---

## Atalhos Úteis

* **`Ctrl + Enter`** no campo de mensagem: cria o commit rapidamente.
* **2 cliques** em qualquer arquivo: abre com o aplicativo padrão do sistema.
* **Clique no hash** no histórico: copia o hash curto do commit.
