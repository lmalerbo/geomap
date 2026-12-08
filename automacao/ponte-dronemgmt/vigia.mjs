// Vigia da ponte: roda a cada 5 min (tarefa agendada por horário, que não
// exige administrador; a "ao fazer login" exige). Nunca abre uma segunda
// ponte, e não usa PowerShell (bloqueado no servidor geo):
// - o laço do iniciar.cmd segura o arquivo laco.lock aberto enquanto roda;
//   se não dá pra abri-lo, o laço está vivo;
// - o Node da ponte grava ponte.pid ao subir; `tasklist` confere se esse PID
//   ainda é um node.exe.
// Decisão:
// - sinal de vida (estado.json) com menos de 3 min: tudo certo;
// - Node da ponte rodando mas sem sinal de vida (travada, ou presa no portal
//   da rede) depois de 3 min no ar: encerra o Node; o laço sobe de novo em 10 s;
// - só o laço (no intervalo de 10 s entre tentativas): espera;
// - nada rodando (janela fechada, PC reiniciado): abre o iniciar.cmd.
// `node vigia.mjs --reiniciar` (atalho "Reiniciar ponte") encerra o Node da
// ponte; o laço sobe uma nova em 10 s (ou o vigia abre o laço, se não houver).
import fs from "node:fs/promises";
import { openSync, closeSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, execFileSync } from "node:child_process";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const LIMITE_MS = 3 * 60 * 1000;
const reiniciar = process.argv.includes("--reiniciar");
const agora = new Date();

async function registrar(msg) {
  await fs.appendFile(path.join(DIR, "log.txt"), `[${agora.toISOString()}] vigia: ${msg}\n`).catch(() => {});
}

async function lerJson(nome) {
  try {
    return JSON.parse(await fs.readFile(path.join(DIR, nome), "utf8"));
  } catch {
    return null;
  }
}

// O iniciar.cmd abre laco.lock sem permitir escrita por outros; se a
// abertura pra escrita falha com EBUSY/EPERM, o laço está rodando.
function lacoRodando() {
  try {
    closeSync(openSync(path.join(DIR, "laco.lock"), "a"));
    return false;
  } catch (erro) {
    return erro.code === "EBUSY" || erro.code === "EPERM" || erro.code === "EACCES";
  }
}

// tasklist não é PowerShell e não exige administrador.
function ehNodeRodando(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    const saida = execFileSync("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], {
      encoding: "utf8",
      windowsHide: true,
    });
    return saida.toLowerCase().includes(`"node.exe","${pid}"`);
  } catch {
    return false;
  }
}

function encerrar(pid) {
  try {
    execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
  } catch {
    // já tinha saído
  }
}

function abrirPonte() {
  // Linha de comando literal: sem windowsVerbatimArguments o Node escapa as
  // aspas do título e o `start` não abre o iniciar.cmd.
  const comando = `start "GeoMap - Ponte DroneManagement" /min "${path.join(DIR, "iniciar.cmd")}"`;
  spawn("cmd.exe", ["/d", "/s", "/c", `"${comando}"`], {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    windowsVerbatimArguments: true,
    cwd: DIR,
  }).unref();
}

const infoPid = await lerJson("ponte.pid");
const pidPonte = infoPid && ehNodeRodando(infoPid.pid) ? infoPid.pid : null;
const laco = lacoRodando();

if (reiniciar) {
  await registrar(`reinício pedido pelo atalho (ponte ${pidPonte ? `pid ${pidPonte}` : "não estava rodando"})`);
  if (pidPonte) encerrar(pidPonte);
  if (!laco) abrirPonte();
  process.exit(0);
}

if (pidPonte) {
  const estado = await lerJson("estado.json");
  const idade = estado?.pid === pidPonte ? agora - new Date(estado.ultimaConsultaOk) : Infinity;
  if (idade <= LIMITE_MS) process.exit(0); // ponte viva

  // Recém-subida ainda sem a primeira consulta: dá o mesmo prazo.
  const noAr = agora - new Date(infoPid.inicio);
  if (noAr <= LIMITE_MS) process.exit(0);

  const desde = Number.isFinite(idade) ? `há ${Math.round(idade / 60000)} min` : "desde que subiu";
  await registrar(`sem sinal de vida ${desde}; encerrando a ponte travada para o laço religar`);
  encerrar(pidPonte);
  if (!laco) abrirPonte(); // Node solto, sem o laço: abre o laço
  process.exit(0);
}

if (laco) process.exit(0); // laço no intervalo entre tentativas

await registrar("ponte não está rodando; abrindo de novo");
abrirPonte();
