# Plano: Merge da aba Camadas em Mapas

**Data**: 2026-11-24
**Status**: Implementado em 2026-12-22 (branch `feat/camadas-em-mapas`). O que mudou em relação a este plano está em "Implementação" no fim do documento.
**Protótipo visual**: `frontend/admin-camadas-merge-prototype.html`

---

## Contexto Atual

| Componente | Rota | Responsabilidade |
|------------|------|------------------|
| **AdminMapas.jsx** | `/admin/mapas` | Lista de mapas (cards) à esquerda; painel direito com 3 abas: **Camadas** (ordem + "Adicionar camada"), **Acesso**, **Detalhes** |
| **AdminCamadas.jsx** | `/admin/camadas` | Workspace completo: lista TODAS camadas de TODOS mapas (com filtro por mapa) à esquerda; painel direito com 3 sub-abas: **Arquivo**, **Estilo**, **Atributos** + histórico de versões |
| **LayoutAdmin.jsx** | Menu lateral | Itens separados: "Mapas" e "Camadas" |

---

## Objetivo

Unificar: a aba **Camadas** dentro de **Mapas** vira o workspace completo de gerenciamento de camadas. Remove-se a rota `/admin/camadas` e o item "Camadas" do menu.

---

## Mudanças Detalhadas

### 1. Roteamento (`frontend/src/App.jsx`)

```diff
- <Route path="camadas" element={<AdminCamadas />} />
  <Route path="mapas" element={<AdminMapas />} />
```

**Deep links suportados**:
- `?mapaId=X` → seleciona mapa X + abre aba Camadas
- `?camada=Y` → seleciona mapa da camada Y + abre aba Camadas + seleciona camada Y

---

### 2. Menu Lateral (`frontend/src/components/LayoutAdmin.jsx`)

```diff
const itens = [
  { rota: "/admin", fim: true, rotulo: "Visão geral", Icone: IconeVisaoGeral, marca: atencao ? "ponto" : null },
  { rota: "/admin/mapas", rotulo: "Mapas", Icone: IconeMapas, contagem: resumo?.totais.mapas, alerta: auto?.atrasadas || null },
- { rota: "/admin/camadas", rotulo: "Camadas", Icone: IconeCamadas, alerta: auto?.atrasadas || null },
  { rota: "/admin/usuarios", rotulo: "Usuários e grupos", Icone: IconePessoas },
  { rota: "/admin/estatisticas", rotulo: "Estatísticas", Icone: IconeGrafico },
];
```

- Item "Mapas" absorve `alerta: auto?.atrasadas` (camadas atrasadas)
- Item "Camadas" removido

---

### 3. AdminMapas.jsx — Refatoração Principal (Nova Aba "Camadas")

#### Estrutura Visual

```
┌─ AdminMapas (/admin/mapas) ────────────────────────────────────────┐
│ Sidebar (esquerda, 320-380px): Lista de mapas (cards)              │
├─ Painel direito: Abas [Camadas] [Acesso] [Detalhes] ───────────────┤
│  Aba CAMADAS — Workspace mestre-detalhe:                           │
│  ┌─ Lista de Camadas (esquerda, 320-360px) ────┬─ Detalhe (dir)──┐ │
│  │ Header: "Camadas do 'Operacional'"           │  Sub-abas:       │ │
│  │ Dropdown filtro mapa (padrão: mapa atual)    │  [Arquivo]       │ │
│  │ Botão "+ Nova camada" (pré-preenche mapa)    │  [Estilo]        │ │
│  │ Grupos recolhíveis por mapa                  │  [Atributos]     │ │
│  │   ▼ Operacional (6)                          │  + Versões       │ │
│  │     🏠 Talhões (Base central) v2.5  ⚠       │                  │ │
│  │     🏠 Limites (Base central) v1.8  ✓       │  Banner espelho  │ │
│  │     🔗 Talhões (Temático) v2.5   ✓          │  (se for espelho)│ │
│  │     🔗 Limites (Irrigação) v1.8  ✓          │                  │ │
│  │     Malhas Viárias v1.0         ○           │                  │ │
│  └──────────────────────────────────────────────┴──────────────────┘ │
└──────────────────────────────────────────────────────────────────────┘
```

#### Estados da Lista de Camadas (Lado Esquerdo)

| Tipo de Camada | Badge | Ícone | Situação |
|----------------|-------|-------|----------|
| Base central (IDs 5, 1) | 🏠 **Base central** (verde) | Polígono/Retângulo | Chip de automação (atrasada/em dia/erro) |
| Espelho da base central | 🔗 **Espelho da base central** (verde suave) | Mesmo da origem | "Sincronizado" |
| Espelho de outra camada | 🔗 **Espelho** (cinza) | Mesmo da origem | "Sincronizado" |
| Autônoma | (nenhum) | Conforme geometria | "Autônoma" |

#### Detalhe da Camada (Lado Direito) — Sub-abas

1. **Arquivo e nome**
   - Nome, Versão, Categoria (select)
   - Upload .pmtiles ou .zip (shapefile) — drag & drop
   - **Se espelho**: banner informativo + campos desabilitados + botão "Desvincular espelho"
   - **Se base central**: badge 🏠 "Base central (automação diária)"
   - **Se autônoma sem origem**: seção "Vincular à base central" com dropdown priorizando bases centrais

2. **Estilo**
   - Tipo de desenho: Preenchimento+Contorno / Só preenchimento / Só contorno (radio cards)
   - Preenchimento: Simples / Categorizado / Graduado / Gradiente
   - Contorno: Simples / Categorizado + Estilo de traço (Sólido/Tracejado/Pontilhado)
   - Rótulo: Pipeline / Atributo / Desligado + zoom
   - Visibilidade por zoom (min/max)

3. **Atributos**
   - Botões "Marcar todos" / "Ocultar todos"
   - Lista drag-and-drop (reordenar)
   - Por linha: checkbox visível + nome do campo + input rótulo personalizado + badge "(original: CAMPO)" + setas ↑↓
   - Salvar independente

4. **Versões anteriores** (sempre visível no rodapé do detalhe)
   - Lista com versão, data, origem (automação/manual)
   - Botões "Restaurar" / "Baixar"
   - Máximo 3 versões guardadas (política do backend)

---

### 4. Comportamentos e Regras

| Cenário | Comportamento |
|---------|---------------|
| **Entrada `/admin/mapas`** | Sidebar com lista; painel direito vazio "Escolha um mapa" |
| **Clique em mapa** | Aba Camadas abre com workspace filtrado por aquele mapa |
| **`?mapaId=X`** | Seleciona mapa X + abre aba Camadas |
| **`?camada=Y`** | Seleciona mapa da camada Y + abre aba Camadas + seleciona camada Y no detalhe |
| **Dropdown "Todos os mapas"** | Lista achatada agrupada por mapa (igual `AdminCamadas` atual) |
| **Camada espelho selecionada** | Banner informativo + campos desabilitados (exceto nome/versão) + botão "Desvincular" |
| **Unsaved changes** | Aviso `window.confirm` ao trocar de camada OU de mapa com edição pendente em qualquer sub-aba |
| **Reordenação drag-and-drop** | Só disponível quando **um mapa específico** selecionado na sidebar (ordem é por mapa) |
| **Carregamento .pmtiles** | Baixa uma vez por seleção de camada (cache em ref) — otimização já existente |

---

### 5. Responsivo (≤900px)

- Sidebar de mapas → **Gaveta lateral** (botão ☰ no `adm-topo-celular`)
- Workspace de camadas → **Grid 1fr** (lista empilhada acima do detalhe)
- Lista de camadas → `position: sticky; top: 70px; max-height: 50vh; overflow-y: auto`
- Detalhe → rola normalmente

---

### 6. Arquivos a Modificar

| Arquivo | Tipo de Mudança |
|---------|-----------------|
| `frontend/src/App.jsx` | Remover rota `camadas` |
| `frontend/src/components/LayoutAdmin.jsx` | Remover item "Camadas"; mover alerta pro item "Mapas" |
| `frontend/src/pages/AdminMapas.jsx` | **Refatoração maior** — integrar toda lógica do `AdminCamadas` na aba Camadas |
| `frontend/src/pages/AdminCamadas.jsx` | **Deletar** (ou manter stub redirect se houver links externos) |
| `frontend/src/lib/api.js` | Verificar `listarCamadasAdmin` (já suporta filtro por `mapaId`) |

---

### 7. CSS — Novas Classes (adicionar ao `index.css`)

```css
/* Workspace de camadas */
.adm-workspace-camadas { display: grid; grid-template-columns: minmax(280px, 360px) minmax(0, 1fr); gap: 16px; height: 100%; min-height: 500px; }
.adm-workspace-lista { display: flex; flex-direction: column; gap: 10px; min-width: 0; background: #fff; border: 1px solid var(--adm-borda); border-radius: 14px; overflow: hidden; }
.adm-workspace-lista-header { display: flex; align-items: center; gap: 8px; padding: 12px 16px; border-bottom: 1px solid var(--adm-linha); background: #fafbfc; }
.adm-filtro-mapa { flex: 1; min-width: 0; padding: 6px 10px; border: 1px solid var(--adm-borda); border-radius: 8px; background: #fff; font: inherit; font-size: 13px; }
.adm-btn-nova-camada { padding: 6px 12px; font-size: 12px; min-height: 32px; }

/* Grupos por mapa */
.adm-grupos-mapa { list-style: none; margin: 0; padding: 8px; display: flex; flex-direction: column; gap: 6px; overflow-y: auto; flex: 1; }
.adm-grupo-mapa { border: 1px solid var(--adm-borda); border-radius: 10px; background: #fff; overflow: hidden; }
.adm-grupo-mapa-header { display: flex; align-items: center; gap: 8px; padding: 10px 12px; background: #fafbfc; border-bottom: 1px solid var(--adm-linha); cursor: pointer; user-select: none; }
.adm-grupo-mapa-icone { width: 20px; height: 20px; color: var(--text-muted); flex-shrink: 0; transition: transform var(--dur-hover) var(--ease-padrao); }
.adm-grupo-mapa[aria-expanded="true"] .adm-grupo-mapa-icone { transform: rotate(90deg); }

/* Itens de camada */
.adm-camada-item { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-radius: 8px; background: #fff; border: 1px solid transparent; cursor: pointer; transition: all var(--dur-hover) var(--ease-padrao); font-size: 13px; }
.adm-camada-item:hover { background: #f5f7f8; border-color: var(--adm-borda); }
.adm-camada-item.selecionado { background: var(--accent-suave); border-color: var(--accent); }
.adm-camada-icone { width: 20px; height: 20px; color: var(--accent); flex-shrink: 0; }
.adm-camada-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.adm-camada-nome { font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.adm-camada-meta { display: flex; align-items: center; gap: 6px; font-size: 11px; color: var(--text-muted); }
.adm-badge { display: inline-flex; align-items: center; height: 18px; padding: 0 6px; border-radius: 4px; font-size: 10px; font-weight: 600; }
.adm-badge--base { background: var(--cor-sucesso); color: #fff; }
.adm-badge--espelho-base { background: var(--accent-suave); color: var(--accent-escuro); }
.adm-badge--espelho { background: #eef1f3; color: #475467; }

/* Detalhe */
.adm-workspace-detalhe { display: flex; flex-direction: column; gap: 16px; min-width: 0; background: #fff; border: 1px solid var(--adm-borda); border-radius: 14px; padding: 20px; overflow-y: auto; }
.adm-detalhe-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding-bottom: 16px; border-bottom: 1px solid var(--adm-linha); margin-bottom: 8px; }
.adm-detalhe-badges { display: flex; gap: 6px; flex-wrap: wrap; }
.adm-abas-editor { display: flex; gap: 4px; border-bottom: 1px solid var(--adm-linha); margin-bottom: 16px; }
.adm-aba-editor-btn { padding: 10px 16px; border: none; background: transparent; color: var(--text-muted); font: inherit; font-weight: 500; font-size: 13px; border-bottom: 2px solid transparent; margin-bottom: -1px; cursor: pointer; transition: all var(--dur-hover) var(--ease-padrao); }
.adm-aba-editor-btn.ativo { color: var(--accent); border-bottom-color: var(--accent); }

/* Banner espelho */
.adm-banner-espelho { display: flex; align-items: flex-start; gap: 12px; padding: 12px 16px; background: #f0f7ff; border: 1px solid #d6e8fb; border-radius: 10px; margin-bottom: 16px; }
.adm-banner-espelho-texto { flex: 1; min-width: 0; font-size: 13px; line-height: 1.5; }

/* Tipo de desenho (radio cards) */
.adm-tipo-desenho { display: flex; gap: 12px; flex-wrap: wrap; }
.adm-tipo-desenho-opcao { flex: 1; min-width: 140px; display: flex; flex-direction: column; gap: 8px; padding: 12px; border: 2px solid var(--adm-borda); border-radius: 10px; background: #fff; cursor: pointer; transition: all var(--dur-hover) var(--ease-padrao); }
.adm-tipo-desenho-opcao.selecionado { border-color: var(--accent); background: var(--accent-suave); }

/* Atributos drag-and-drop */
.adm-lista-atributos { list-style: none; margin: 0; padding: 0; border: 1px solid var(--adm-linha); border-radius: 10px; overflow: hidden; }
.adm-atributo-linha { display: flex; align-items: center; gap: 8px; padding: 10px 12px; background: #fff; border-bottom: 1px solid var(--adm-linha); }
.adm-atributo-drag { color: #98a2b3; cursor: grab; }
.adm-atributo-rotulo { flex: 1; min-width: 0; padding: 6px 10px; border: 1px solid var(--adm-borda); border-radius: 6px; background: #fff; font: inherit; font-size: 13px; }

/* Versões */
.adm-versoes { border-top: 1px solid var(--adm-linha); padding-top: 16px; margin-top: 8px; }
.adm-versoes-lista { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.adm-versao-item { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px; background: #fafbfc; border: 1px solid var(--adm-linha); border-radius: 10px; }

/* Mobile */
@media (max-width: 900px) {
  .adm-workspace-camadas { grid-template-columns: 1fr; }
  .adm-workspace-lista { position: sticky; top: 70px; max-height: 50vh; }
}
```

---

### 8. Decisões Pendentes (Confirmar Antes de Implementar)

| # | Decisão | Opções | Recomendação |
|---|---------|--------|--------------|
| 1 | Estado inicial `/admin/mapas` | A) Painel vazio "Escolha um mapa"  B) Primeiro mapa auto-selecionado  C) Lista "Todos os mapas" | **A** (atual, consistente) |
| 2 | Redirect legado `/admin/camadas?...` | A) Redirect automático  B) Apenas 404/remover rota | **A** (melhor UX) |
| 3 | Reordenação drag-and-drop | Só quando mapa específico selecionado | **Sim** (ordem é por mapa) |
| 4 | Mobile workspace | Lista empilhada + sticky (protótipo) | **Sim** |
| 5 | Deletar `AdminCamadas.jsx` | Sim / Manter stub redirect | **Deletar** (sem links externos conhecidos) |

---

## Protótipo Visual

Arquivo: `frontend/admin-camadas-merge-prototype.html`

Estados cobertos:
1. 🖥️ **Desktop — Mapa selecionado** (workspace completo com Talhões base central)
2. 🖥️ **Desktop — Sem mapa** (estado vazio)
3. 📱 **Mobile — Mapa selecionado** (gaveta aberta + workspace empilhado)
4. 📱 **Mobile — Sem mapa** (barra topo + botão menu)
5. 📭 **Desktop — Filtro "Todos os mapas"** (camada autônoma)
6. 🔗 **Desktop — Espelho da base central** (banner informativo)
7. 📦 **Desktop — Histórico de versões** (lista restaurável)

---

## Estimativa de Esforço

| Parte | Esforço |
|-------|---------|
| Backend | 0 (rotas já existem) |
| Frontend - Roteamento/Menu | ~30 min |
| Frontend - AdminMapas.jsx (integração) | ~4-6h |
| Frontend - CSS novo | ~1h |
| Testes (deep links, unsaved, mobile, espelhos) | ~2h |
| **Total** | **~1 dia** |

---

## Checklist de Validação Pós-Implementação

Conferido em 2026-12-22 com Playwright no dev local (38 checagens, zero erro de console). Os itens sem marca não puderam ser exercitados no banco local, que não tem espelho nem versão guardada; o código deles não mudou, só passou de tela.

- [x] `/admin/mapas` carrega → sidebar com mapas, painel vazio
- [x] Clique em mapa → aba Camadas abre workspace filtrado
- [x] `/admin/camadas?mapaId=X` → seleciona mapa + abre aba Camadas com o formulário de nova camada
- [x] `?camada=Y` → seleciona mapa da camada + abre aba + seleciona camada
- [x] Dropdown "Todos os mapas" → lista agrupada por mapa
- [ ] Base central → etiqueta "base central" + chip automação
- [ ] Espelho da base → etiqueta "espelho" + faixa + campos desabilitados
- [ ] Espelho de outra → etiqueta "espelho" + faixa
- [ ] Autônoma sem origem → seção "Vincular à base central" com dropdown priorizando bases
- [x] Sub-abas Arquivo/Estilo/Atributos carregam (com o `.pmtiles` real)
- [ ] Versões anteriores listadas + restaurar/baixar (só a lista vazia foi vista)
- [x] Alteração não salva → aviso ao trocar de aba ou de mapa
- [x] Reordenação por setas e por arrastar só no modo "Este mapa"
- [x] Celular ≤900px → uma coisa de cada vez, sem rolagem horizontal
- [x] Build passa sem erros
- [x] Lint sem erros (3 avisos antigos de `only-export-components`)

---

## Implementação (2026-12-22)

Decisões da seção 8 aplicadas como recomendado (1A, 2A, 3 sim), com dois desvios (itens 4 e 5 abaixo). Layout escolhido pelo Leo: ao abrir a aba Camadas, **a lista de mapas recolhe** e entram as 3 colunas de sempre (lista de camadas · prévia + versões · editor). O botão "Mapas" no título reabre a lista; com ela aberta, a área de camadas cai para 2 colunas, com o editor embaixo.

O que ficou diferente do plano:

1. **O workspace virou componente, não foi apagado.** `pages/AdminCamadas.jsx` foi movido para `components/WorkspaceCamadas.jsx` e é montado dentro da aba Camadas (`key={mapa.id}`, então trocar de mapa recomeça o componente). Mapas e camadas são carregados só em `AdminMapas.jsx` e descem por props.
2. **A ordem das camadas entrou na lista do workspace** (setas e arrastar, com "Desfazer"/"Salvar ordem"), em vez de continuar numa lista separada. Só existe no modo "Este mapa" e não aparece em mapa de voos (lá a ordem é fixa).
3. **A camada nova é sempre do mapa aberto.** O seletor de mapa saiu do formulário de envio.
4. **Celular**: continua "uma coisa de cada vez" (lista → camada, com "← Camadas"), que já estava testado. Não foi feita a lista empilhada fixa do protótipo. Com uma camada aberta, o título e as abas do mapa somem para sobrar espaço.
5. **Classes CSS**: reaproveitei as `adm-camadas-*` que já existiam, em vez das `adm-workspace-*` do plano. A grade de 3 colunas passou a depender da largura da própria área (container query), não da tela, porque agora ela divide espaço com a lista de mapas.
6. **Rota antiga**: `/admin/camadas?camada=Y` vai para `/admin/mapas?camada=Y`; `?mapaId=X` vai para `/admin/mapas?mapa=X&nova=1`. O menu perdeu o item Camadas e o selo de camadas atrasadas passou para o item Mapas.
4. **Commit + Push** → deploy automático (Render + GitHub Pages)