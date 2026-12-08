# Ponte do DroneManagement (servidor geo)

Desde 07/10/2026 o DroneManagement não responde mais pela internet pública,
então o backend no Render não consegue mais chegar até ele. Ele só funciona
de dentro da rede da empresa. Este programa roda no servidor geo, que fica
dentro da rede. Ele busca no GeoMap os pedidos pendentes, como pendências de
voo, apontamentos e vínculo de piloto, executa cada um no DroneManagement e
devolve a resposta. A arquitetura completa está em
[docs/PONTE_DRONEMGMT.md](../../docs/PONTE_DRONEMGMT.md).

Enquanto a ponte estiver desligada, ninguém vê pendências novas nem consegue
apontar voo. O app mostra uma mensagem clara e a Visão geral do admin mostra
um alerta. Os apontamentos feitos sem conexão continuam na fila do aparelho.

## Configuração (uma vez só, no servidor geo)

A máquina e a pasta são as mesmas da automação diária
(`vigiar-talhoes-limites`), que já tem Node, git e o certificado do
FortiGate (`fortinet-ca.pem`).

1. **Gere um token** (texto longo e aleatório que o Render e a ponte
   compartilham). No Prompt de Comando (o PowerShell é bloqueado no
   servidor geo):

   ```bat
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

   Guarde o resultado. Ele vai em dois lugares: no Render e no `.env` abaixo.

2. **No Render** (serviço `geomap-docker` → Environment), adicione:
   - `PONTE_DM_TOKEN` = o token gerado;
   - `DM_VIA_PONTE` = `1`.

   Salve. O Render faz um novo deploy sozinho.

3. **No servidor geo**, na pasta do repositório (Prompt de Comando):

   ```bat
   git pull
   cd backend
   npm ci --omit=dev
   npx playwright install chromium
   cd ..\automacao\ponte-dronemgmt
   copy .env.example .env
   notepad .env
   ```

   Preencha o `.env` com o token e os mesmos valores de `DRONEMGMT_*` que
   estão no Render. O `.env` nunca vai para o git.

4. **Teste na mão** rodando `iniciar.cmd`. A janela deve mostrar
   `conectado ao GeoMap — aguardando pedidos`. Na Visão geral do admin deve aparecer "Ponte do
   DroneManagement (servidor geo) conectada". Feche a janela depois do teste.

5. **Deixe a ponte iniciando sozinha** sempre que o usuário entrar no
   Windows. A tarefa agendada "ao fazer login" (`schtasks /sc onlogon`)
   exige administrador e falha com "Acesso negado" no servidor geo (achado
   em 2026-10-22: ela nunca tinha sido criada, e a ponte só rodava enquanto
   alguém deixasse a janela aberta). Sem admin, use a pasta Inicializar
   do usuário e o vigia (seção "Vigia e atalhos"):

   ```bat
   echo @start "GeoMap - Ponte DroneManagement" /min "C:\Users\geotecnologia\Documents\geomap\automacao\ponte-dronemgmt\iniciar.cmd" > "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\GeoMap Ponte.cmd"
   schtasks /create /sc minute /mo 5 /tn "GeoMap - Vigia da ponte" /tr "C:\Users\geotecnologia\Documents\geomap\automacao\ponte-dronemgmt\vigia.cmd" /f
   ```

   Em outra máquina, troque o caminho pelo caminho real do repositório.
   O `iniciar.cmd` repete sem parar: se o programa cair, ele volta sozinho
   em 10 segundos; se travar ou a janela for fechada, o vigia religa.

## Quando der problema

- **Alerta "ponte desligada" no admin.** Confira se a janela
  "GeoMap - Ponte DroneManagement" está aberta no servidor geo e se o portal
  da rede (FortiGate) não expirou. Esse portal é o mesmo da automação
  diária.
- **"resposta não é do GeoMap (o portal de autenticação da rede
  expirou?)" no `log.txt`.** O portal da rede expirou. No servidor geo,
  abra **no navegador**, e não no terminal, o endereço
  `https://www.uspedra.com.br/suporte/module/commons/fechanet.jsp?fgNovaGuia=S`
  e entre com o usuário e a senha da rede (os mesmos do DroneManagement).
  A ponte reconecta sozinha em alguns segundos, sem reiniciar nada.
- **"o GeoMap recusou o token da ponte" (401) no `log.txt`.** O token do
  `.env` não é igual ao do Render. Confira se não há aspas no valor e se o
  deploy no Render já terminou (aba Events). Depois de mudar o `.env`,
  reinicie a ponte: ela só lê o `.env` quando começa.
- **Atualizar o programa.** Use o atalho `Atualizar GeoMap.cmd` e depois
  `Reiniciar ponte.cmd`. Se o `git pull` mudar o próprio `iniciar.cmd`,
  **feche a janela da ponte antes**: o `cmd` lê o `.cmd` aos pedaços
  enquanto roda, e trocar o arquivo por baixo quebra o laço (o vigia reabre
  em até 5 min, mas é melhor não depender disso).
- **O DroneManagement voltou a funcionar pela internet.** No Render, apague
  `DM_VIA_PONTE`. O backend volta a acessar a plataforma direto, e a ponte
  pode ser desligada.

O `log.txt` desta pasta só registra as mudanças de estado (conectou, caiu,
erro) e um resumo por hora.

## Vigia e atalhos

### O que o vigia faz

O `vigia.mjs` roda a cada 5 minutos (agendado pelo Windows). Ele não usa
PowerShell (bloqueado no servidor geo desde 2026-12); sabe o que está
rodando por dois arquivos:
- **`laco.lock`**: o `iniciar.cmd` segura esse arquivo aberto enquanto roda.
  Se o vigia não consegue abri-lo, o laço está vivo. Pela mesma trava, uma
  segunda cópia do `iniciar.cmd` avisa "Ja existe uma ponte rodando" e
  fecha: nunca há duas pontes.
- **`ponte.pid`**: gravado pelo `ponte.mjs` ao subir. O vigia confere com
  `tasklist` se esse PID ainda é um `node.exe`.

Com isso, e o sinal de vida do `estado.json` (gravado a cada consulta
bem-sucedida):
- **Sinal de vida com menos de 3 minutos:** nada a fazer.
- **Node rodando sem sinal de vida (travado), há mais de 3 min no ar:**
  encerra com `taskkill /F`; o laço do `iniciar.cmd` sobe a ponte de novo
  em 10 s.
- **Só o laço rodando:** está no intervalo de 10 s entre tentativas; espera.
- **Nada rodando (janela fechada, PC reiniciou):** abre o `iniciar.cmd`
  minimizado via `start /min`.

Isso cobre o caso "janela aberta mas ponte nunca conectou" (portal expirado):
o processo existe, o sinal de vida está velho, o vigia encerra e o laço religa
— tenta de novo automaticamente.

### Agendar o vigia (sem admin)

Rode no Prompt de Comando (cmd) no servidor geo:

```cmd
schtasks /create /sc minute /mo 5 /tn "GeoMap - Vigia da ponte" /tr "C:\Users\geotecnologia\Documents\geomap\automacao\ponte-dronemgmt\vigia.cmd" /f
```

Troque o caminho se o repositório estiver em outro lugar.

### Ponte no login (pasta Inicializar)

A tarefa "ao fazer login" do Agendador exige administrador. Para subir a ponte
sem admin, crie um atalho na pasta Inicializar do usuário:

```
%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\GeoMap Ponte.cmd
```

Conteúdo do atalho (`.cmd`):

```cmd
@echo off
cd /d "C:\Users\geotecnologia\Documents\geomap\automacao\ponte-dronemgmt"
set NODE_EXTRA_CA_CERTS=..\vigiar-talhoes-limites\fortinet-ca.pem
start "GeoMap - Ponte DroneManagement" /min iniciar.cmd
```

### Atalhos em `automacao/atalhos/`

| Atalho | Para que serve |
|--------|----------------|
| `Reiniciar ponte.cmd` | Encerra o Node da ponte (PID do `ponte.pid`); o laço sobe uma nova em 10 s. Se o laço não estiver rodando, abre o `iniciar.cmd` minimizado. |
| `Renovar portal da rede.cmd` | Abre no navegador a página de login do FortiGate (`fechanet.jsp`). |
| `Rodar automacao agora.cmd` | Dispara a tarefa agendada `GeoMap - Sincronizar Talhoes Limites` imediatamente. |
| `Ver log da ponte.cmd` | Mostra as últimas 40 linhas do `log.txt` e fica acompanhando (`tail -f`), via `ver-log.mjs` (Node, sem PowerShell). |
| `Atualizar GeoMap.cmd` | Faz `git pull` na raiz do repo; se `backend/package-lock.json` mudou, roda `npm ci --omit=dev` no backend. |

### `portal-ultima-resposta.html`

Quando a ponte recebe uma resposta que não é JSON (portal da rede expirado), o
texto da resposta (até 200.000 caracteres) é salvo neste arquivo com um
cabeçalho HTML contendo data, URL final e status HTTP. Útil para diagnosticar
o que o portal devolveu.
