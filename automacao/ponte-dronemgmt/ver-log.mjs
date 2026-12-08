// Mostra as últimas linhas de um log e fica acompanhando o que é acrescentado
// (como `tail -f`). Substitui o `Get-Content -Wait` do PowerShell, bloqueado
// no servidor geo. Uso: node ver-log.mjs [arquivo] [linhas]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const arquivo = process.argv[2] || path.join(DIR, "log.txt");
const linhas = Number(process.argv[3]) || 40;

let posicao = 0;
try {
  const texto = fs.readFileSync(arquivo, "utf8");
  console.log(texto.split(/\r?\n/).filter(Boolean).slice(-linhas).join("\n"));
  posicao = fs.statSync(arquivo).size;
} catch {
  console.log(`(${arquivo} ainda não existe; aguardando)`);
}
console.log(`--- acompanhando ${arquivo} (feche a janela para sair) ---`);

setInterval(() => {
  let tamanho;
  try {
    tamanho = fs.statSync(arquivo).size;
  } catch {
    return;
  }
  if (tamanho < posicao) posicao = 0; // arquivo recriado
  if (tamanho === posicao) return;
  const fd = fs.openSync(arquivo, "r");
  const buf = Buffer.alloc(tamanho - posicao);
  fs.readSync(fd, buf, 0, buf.length, posicao);
  fs.closeSync(fd);
  posicao = tamanho;
  process.stdout.write(buf.toString("utf8"));
}, 1000);
