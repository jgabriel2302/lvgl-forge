# Device Forge

Leia README.md para o comportamento atual e ARCHITECTURE.md para os planos.
Use Node.js 18+ e CommonJS. Use npm ci para instalar o parser TypeScript usado com JSX e TSX.
Mantenha a documentação pública e as mensagens do produto em inglês.

## Fluxo de desenvolvimento

- Mantenha os componentes e estilos de cada aplicação em components/ dentro do respectivo projeto UI. No Forge, implemente somente recursos genéricos do compilador e do editor.

- Comece em src/compiler.cjs. A CLI, a extensão e o MCP compartilham compile() e preview(). Mantenha a validação da linguagem nesse núcleo.
- Ao ampliar a linguagem, cubra um caso válido e um inválido em tests/compiler.test.cjs. Confira a saída C, a prévia HTML e a descrição do subconjunto no README.
- Rejeite recursos incompatíveis com diagnóstico claro. Trate o markup como dados. Preserve o escape específico de C e HTML e nunca execute scripts de entrada.
- Gere C para LVGL 9.1 independente da placa. Mantenha drivers, inicialização e handlers do usuário fora dos arquivos gerados.
- Em src/mcp.cjs, reserve stdout para JSON-RPC e mantenha as ferramentas em memória. Em src/extension.cjs, preserve a confirmação de sobrescrita.
- Edite os exemplos de origem. A CLI sobrescreve os artefatos em examples/generated/ ao executar npm run compile:example.

## Verificação

Execute na raiz após alterar código.

```sh
npm test
node src/cli.cjs validate examples/timer.html
node src/cli.cjs compile examples/timer.html "$(mktemp -d)"
```

O exemplo deve listar as fontes 20 e 24 e a ação timer.start. Confira ui.c, ui.h e preview.html no diretório temporário.
Para mudanças na extensão, use F5 no VS Code, abra o exemplo e teste Open Preview e Compile to C.
A prévia é estática e aproximada. Informe separadamente se compilou o C contra LVGL ou testou no dispositivo.

## Ferramentas locais

Abra a raiz do repositório como workspace. O servidor device-forge usa node src/mcp.cjs via stdio.
Envie o texto completo em html para lvgl_validate, lvgl_compile ou lvgl_preview.
Use a CLI se o cliente MCP estiver indisponível.

- .agents/skills/cli-creator orienta o desenho de comandos e saídas estruturadas. Evolua a CLI existente em src/cli.cjs.
- .agents/skills/playwright permite inspecionar a prévia no navegador. O script usa npx e pode baixar o CLI no primeiro uso.
