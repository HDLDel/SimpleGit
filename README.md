# SimpleGit


**SimpleGit** é um cliente Git desktop minimalista, rápido e amigável para o dia a dia, construído com **Tauri v2 + Rust** e interface web leve.

A proposta do projeto é simples: **zero "espaçonave" na tela.** Em vez de dezenas de menus técnicos e telas de configuração, o SimpleGit separa claramente as responsabilidades:

* **No terminal (setup único):** `git init`, `git clone`, configuração de `remote`, chaves SSH, `.gitignore` e credenciais.
* **Na interface (uso diário):** navegar na árvore de arquivos, visualizar o diff, inspecionar o histórico de commits, escrever a mensagem, fazer commit e sincronizar (`Pull` / `Push`).

---

## Principais Recursos

* **Layout em 4 colunas redimensionáveis:**
  1. **Arquivos:** árvore completa de diretórios do repositório (respeitando `.gitignore`), com pastas recolhidas por padrão, bolinhas de status e contagem quando há alterações dentro.
  2. **Alterações & Commit:** coluna separada só com os arquivos que mudaram (`MOD`, `ADD`, `NOVO`, `DEL`, `REN`, `COP`), resumo no topo, descarte com confirmação (`↺`) e caixa de mensagem para commit automático.
  3. **Histórico:** grafo SVG limpo com curvas de branch/merge e clique para inspecionar os arquivos de qualquer commit.
  4. **Visualizador de Diff:** alternância entre modo **Inline** e **Lado a lado**, placar `+N`/`-N` e botão **Abrir arquivo** (ou 2 cliques na árvore).
* **Tema Claro e Escuro:** alternância instantânea com preferência salva localmente.
* **Botão de Terminal (`>_ Terminal`):** abre o emulador de terminal nativo do sistema (priorizando `$TERMINAL` ou terminais comuns como `kgx`, `gnome-terminal`, `kitty`, `alacritty`, etc.) já posicionado na pasta do repositório.
* **Hereda suas configurações do Git:** como o backend em Rust chama o binário `git` do próprio sistema, ele utiliza automaticamente suas chaves SSH, `credential.helper` e remotes já configurados no terminal.

---

## Stack Utilizada

* **Backend Desktop:** Rust + Tauri v2 (`tauri-plugin-dialog`)
* **Frontend:** HTML, CSS e JavaScript puro (sem frameworks pesados)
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

## Como rodar no Arch Linux / CachyOS

### 1. Dependências do sistema
Certifique-se de ter as bibliotecas base do Tauri v2 instaladas:

```bash
sudo pacman -S --needed webkit2gtk-4.1 base-devel curl wget file openssl appmenu-gtk-module gtk3 libappindicator-gtk3 librsvg xdotool
```

### 2. Instalar o Tauri CLI (caso ainda não tenha)
```bash
cargo install tauri-cli --version "^2"
```

### 3. Executar em modo desenvolvimento
Dentro da pasta do projeto (`SimpleGit/`):

```bash
cargo tauri dev
```

### 4. Compilar versão final (release)
```bash
cargo tauri build
```

---

## Atalhos Úteis

* **`Ctrl + Enter`** no campo de mensagem: cria o commit rapidamente.
* **Hover nos arquivos:** exibe o botão para descartar alterações (`↺`), com modal de confirmação.
