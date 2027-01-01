# SimpleGit

![Interface do SimpleGit](assets/screenshot.png)

**SimpleGit** é um cliente Git desktop minimalista, rápido e direto ao ponto para Linux, construído com **Tauri v2 + Rust** e interface web leve (HTML, CSS e JavaScript puro).

A proposta do projeto é simples: **zero "espaçonave" na tela.** Em vez de dezenas de menus técnicos, o SimpleGit separa claramente as responsabilidades:

* **No terminal (setup único):** `git init`, `git clone`, configuração de `remote`, chaves SSH, `.gitignore` e credenciais.
* **Na interface (uso diário):** explorar os arquivos do projeto, visualizar alterações e diffs, inspecionar o histórico de commits, escrever a mensagem, commitar e sincronizar (`Pull` / `Push`) e usar `Merge` na `main`: o app revisa todas as outras branches, traz o que falta para a `main` e apaga as que entrarem sem erro (no computador e no GitHub). As que derem erro ficam, com o motivo na tela.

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

Dentro da pasta `SimpleGit/`:

```bash
cargo build --release --manifest-path src-tauri/Cargo.toml
```

O executável será gerado em `src-tauri/target/release/SimpleGit`.

---

## Atalhos Úteis

* **`Ctrl + Enter`** no campo de mensagem: cria o commit rapidamente.
* **2 cliques** em qualquer arquivo: abre com o aplicativo padrão do sistema.
* **Clique no hash** no histórico: copia o hash curto do commit.
