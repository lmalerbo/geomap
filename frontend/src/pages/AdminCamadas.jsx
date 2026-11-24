import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import { PMTiles } from "pmtiles";
import {
  listarCamadasAdmin,
  listarMapasAdmin,
  enviarCamadaAdmin,
  atualizarArquivoCamadaAdmin,
  removerCamadaAdmin,
  renomearCamadaAdmin,
  baixarCamadaAdmin,
  buscarConfigEstilo,
  salvarConfigEstilo,
  buscarConfigAtributos,
  salvarConfigAtributos,
  duplicarCamadaAdmin,
  atualizarEspelhoCamadaAdmin,
  listarVersoesCamadaAdmin,
  restaurarVersaoCamadaAdmin,
} from "../lib/api.js";
import { useResumoAdmin } from "../components/LayoutAdmin.jsx";
import { BlobSource } from "../lib/pmtilesBlobSource.js";
import { corDaCamada } from "../lib/paleta.js";
import { TIPOS_VOO_EDITAVEIS, corTipoVoo } from "../lib/coresTiposVoo.js";
import { Campo, Esboco, Voo, useOcupado } from "../components/movimento";
import { textoConversao, pousoDoResultado, vooDoPalco } from "../lib/jobsConversao.js";
import {
  normalizarEstiloConfig,
  gerarCategorias,
  gerarRampaClasses,
  gerarCategoriasForma,
  formatarValorCategoria,
  FORMAS_PONTO,
} from "../lib/estiloCamada.js";
import { lerValoresUnicos, lerValoresUnicosCombinados, lerMinMax, detectarTipoGeometria } from "../lib/pmtilesValores.js";
import { useAuth } from "../context/AuthContext.jsx";
import { useJobs } from "../context/JobsContext.jsx";
import IconeEstadoVazio from "../components/IconeEstadoVazio.jsx";
import { importarComRecarga } from "../lib/versaoNova.js";

// MapLibre só é baixado quando a prévia aparece de verdade.
const PreviaCamada = lazy(importarComRecarga(() => import("../components/PreviaCamada.jsx")));

const ABAS_EDITOR = [
  { id: "estilo", rotulo: "Estilo" },
  { id: "atributos", rotulo: "Atributos" },
  { id: "arquivo", rotulo: "Arquivo e nome" },
];

const FMT_VERSAO = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "America/Sao_Paulo",
});

const SITUACAO_CAMADA = {
  atrasada: { rotulo: "Atrasada", classe: "alerta" },
  erro: { rotulo: "Falhou na conversão", classe: "erro" },
  atualizando: { rotulo: "Atualizando…", classe: "andamento" },
  em_dia: { rotulo: "Automação em dia", classe: "ok" },
};

const CAMADA_ROTULOS = "rotulos";
const MAX_CATEGORIAS = 30;
// Campo principal + até 2 adicionais = 3 no total, mesmo teto do "Valores
// únicos, muitos campos" do ArcGIS Pro.
const MAX_CAMPOS_ADICIONAIS = 2;

// Junta os campos disponíveis no .pmtiles (fonte da verdade dos nomes) com
// a config já salva (visibilidade/ordem/rótulo) — campo novo entra visível
// no fim, com rótulo = próprio nome (até o admin renomear); campo que a
// config lembrava mas sumiu do dado é descartado.
function mesclarConfigAtributos(campos, salvos) {
  const porCampo = new Map(salvos.map((s) => [s.campo, s]));
  const ordenados = [...salvos].sort((a, b) => a.ordem - b.ordem).map((s) => s.campo);
  const restantes = campos.filter((c) => !porCampo.has(c));
  return [...ordenados, ...restantes]
    .filter((campo) => campos.includes(campo))
    .map((campo) => ({
      campo,
      visivel: porCampo.get(campo)?.visivel ?? true,
      rotulo: porCampo.get(campo)?.rotulo || campo,
    }));
}

const FORM_UPLOAD_VAZIO = { nome: "", versao: "1.0", categoria: "", mapaId: "" };

export default function AdminCamadas() {
  const { sessao } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { resumo, recarregarResumo } = useResumoAdmin();

  const [camadas, setCamadas] = useState([]);
  const [mapas, setMapas] = useState([]);
  const [erroLista, setErroLista] = useState(null);
  // Quais seções (por mapaId) estão abertas — antes a lista era achatada
  // (todas as camadas de todos os mapas juntas, distinguidas só por um
  // subtítulo pequeno com o nome do mapa), o que virava uma bagunça com
  // vários mapas tendo camadas de mesmo nome (ex: "Talhões" repetido 3x).
  // Agrupado por mapa agora; chegando via "?mapaId=" (botão "Adicionar
  // camada" em Gerenciar Mapas) só esse mapa abre, os outros começam
  // recolhidos — senão todos abrem por padrão.
  const [secoesAbertas, setSecoesAbertas] = useState(() => {
    const mapaDaUrl = searchParams.get("mapaId");
    return mapaDaUrl ? new Set([mapaDaUrl]) : null; // null = "todas abertas"
  });

  const [mostrarUpload, setMostrarUpload] = useState(searchParams.get("mapaId") != null);
  const [formUpload, setFormUpload] = useState({
    ...FORM_UPLOAD_VAZIO,
    mapaId: searchParams.get("mapaId") || "",
  });
  const [arquivoUpload, setArquivoUpload] = useState([]);
  const [erroUpload, setErroUpload] = useState(null);

  const [camadaSelecionadaId, setCamadaSelecionadaId] = useState(null);
  // Redesenho fase 5: editor em abas, prévia real no mapa e versões
  // anteriores (restauráveis) da camada selecionada.
  const [abaEditor, setAbaEditor] = useState("estilo");
  const [previa, setPrevia] = useState(null); // { pmtiles, camadaPrincipal, temRotulos }
  const [versoes, setVersoes] = useState([]);
  const [restaurandoId, setRestaurandoId] = useState(null);
  const [recargaDetalhe, setRecargaDetalhe] = useState(0);
  const [estiloSalvoRef, setEstiloSalvoRef] = useState(null); // JSON do estilo como está salvo
  const camadaDaUrlRef = useRef(searchParams.get("camada"));
  const [carregandoDetalhe, setCarregandoDetalhe] = useState(false);
  const [erroDetalhe, setErroDetalhe] = useState(null);
  const [sujo, setSujo] = useState(false);

  const [arquivoForm, setArquivoForm] = useState(null); // { nome }
  const [novaVersao, setNovaVersao] = useState("");
  const [novoArquivo, setNovoArquivo] = useState([]);
  const [mapaDestinoDuplicar, setMapaDestinoDuplicar] = useState(null);
  const [duplicarComoEspelho, setDuplicarComoEspelho] = useState(true);
  const [origemSelecionadaParaVincular, setOrigemSelecionadaParaVincular] = useState("");

  // estiloForm guarda o objeto normalizado inteiro (preenchimento/contorno/
  // rotulo/visibilidade) — ver lib/estiloCamada.js.
  const [estiloForm, setEstiloForm] = useState(null);
  const [temRotulosNoDado, setTemRotulosNoDado] = useState(false);
  const [ehPontoAtual, setEhPontoAtual] = useState(false);
  const [camposDisponiveis, setCamposDisponiveis] = useState([]);
  const [numClassesGraduado, setNumClassesGraduado] = useState(5);
  const [avisoEstilo, setAvisoEstilo] = useState(null);
  // pmtiles/source-layer da camada selecionada — só usados pelos botões
  // "Gerar categorias"/"Calcular faixas" (leem os tiles sob demanda), não
  // precisam disparar re-render, por isso ref em vez de state.
  const detalheAtualRef = useRef({ pmtiles: null, sourceLayerId: null });

  // Identifica se uma camada é "base central": está no mapa "Geral", se chama
  // "Talhões" ou "Limites", e não tem origem (é atualizada pela automação diária)
  const ehBaseCentral = (c) => {
    const mapa = mapas.find((m) => m.id === c.mapa_id);
    return (
      !c.origem_id &&
      mapa?.nome === "Geral" &&
      (c.nome === "Talhões" || c.nome === "Limites")
    );
  };

  const [atributosLinhas, setAtributosLinhas] = useState(null);
  const [arrastandoIndice, setArrastandoIndice] = useState(null); // só o feedback visual (opacity)
  // Fonte de verdade pro onDrop — um ref, não o state acima. Eventos de
  // drag (dragstart/dragover/drop) são "continuous priority" no React 18,
  // então setState dentro deles não é garantido flush síncrono antes do
  // próximo evento da mesma sequência; ler `arrastandoIndice` (state) direto
  // no onDrop arriscava pegar o valor de ANTES do dragstart (closure velha),
  // fazendo o drop nunca reordenar nada. Ref não tem esse problema — sempre
  // lê o valor atual, não depende de re-render ter acontecido.
  const arrastandoIndiceRef = useRef(null);

  function carregarCamadas() {
    return listarCamadasAdmin(sessao.token).then(setCamadas);
  }

  // Esboço da lista até as camadas e os mapas chegarem.
  const [listaCarregada, setListaCarregada] = useState(false);
  useEffect(() => {
    Promise.all([
      carregarCamadas().catch((e) => setErroLista(e.message)),
      listarMapasAdmin(sessao.token)
        .then(setMapas)
        .catch((e) => setErroLista(e.message)),
    ]).finally(() => setListaCarregada(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessao.token]);

  // Criar/atualizar camada não trava mais esperando a conversão terminar
  // (pode levar minutos numa camada grande) — o polling em si e o toast de
  // "concluído"/"erro" vivem em JobsContext (montado uma vez em App.jsx,
  // fora das <Routes>), não aqui — sobrevive a sair desta tela ou recarregar
  // a página. `meusJobsRef` só guarda quais jobs ESTA tela disparou (jobId →
  // "criar"/"atualizar"), pra reagir localmente (selecionar a camada nova,
  // recarregar a lista) quando o resultado aparece em `resultadosRecentes`
  // — só tem efeito enquanto o usuário continuar nesta tela; se ele sair,
  // o toast global ainda avisa, só que sem esse extra de conveniência.
  const { jobsPendentes, resultadosRecentes, adicionarJob } = useJobs();
  const meusJobsRef = useRef(new Map());

  useEffect(() => {
    for (const resultado of resultadosRecentes) {
      const tipo = meusJobsRef.current.get(resultado.jobId);
      if (!tipo) continue;
      meusJobsRef.current.delete(resultado.jobId);
      if (resultado.status === "erro") {
        setErroLista(
          tipo === "criar"
            ? `Falha ao criar "${resultado.rotulo}": ${resultado.erro}`
            : `Falha ao atualizar arquivo de "${resultado.rotulo}": ${resultado.erro}`
        );
        continue;
      }
      carregarCamadas();
      if (tipo === "criar") setCamadaSelecionadaId(resultado.camadaId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resultadosRecentes]);

  const situacaoSelecionada = resumo?.automacao.camadas.find((c) => c.id === camadaSelecionadaId) || null;

  // Relógio do "Convertendo Talhões · 3:12" (voo e lista).
  const [agora, setAgora] = useState(() => Date.now());
  const temJobRodando = jobsPendentes.length > 0;
  useEffect(() => {
    if (!temJobRodando) return undefined;
    setAgora(Date.now());
    const t = setInterval(() => setAgora(Date.now()), 1000);
    return () => clearInterval(t);
  }, [temJobRodando]);

  // Voo do drone sobre o palco enquanto o servidor converte (docs/
  // movimento-esperas.md, sessão 4). Um job que terminou continua voando
  // até o pouso acabar (`pousados`). Calculado no render, não num efeito:
  // o job sai de `jobsPendentes` e entra em `resultadosRecentes` no mesmo
  // render, então o <Voo> (mesma key) nunca desmonta no meio. Resultados
  // que já existiam ao abrir a tela não pousam de novo.
  const [resultadosNaAbertura] = useState(() => new Set(resultadosRecentes.map((r) => r.jobId)));
  const [pousados, setPousados] = useState(() => new Set());
  const emPouso = resultadosRecentes.filter((r) => !resultadosNaAbertura.has(r.jobId) && !pousados.has(r.jobId));
  const vooAtual = vooDoPalco([...emPouso, ...jobsPendentes], camadaSelecionadaId);
  const voo = vooAtual && (
    <Voo
      key={vooAtual.jobId}
      texto={textoConversao(vooAtual, agora)}
      desde={vooAtual.inicio}
      pouso={vooAtual.status ? pousoDoResultado(vooAtual) : null}
      onFim={() => setPousados((atual) => new Set(atual).add(vooAtual.jobId))}
    />
  );

  const envioCamada = useOcupado();
  const envioArquivo = useOcupado();
  const botaoEspelho = useOcupado();
  const botaoNome = useOcupado();
  const botaoDuplicar = useOcupado();
  const botaoRemover = useOcupado();
  const botaoEstilo = useOcupado();
  const botaoAtributos = useOcupado();
  const botaoCategorias = useOcupado();
  const botaoCategoriasContorno = useOcupado();
  const botaoFormas = useOcupado();
  const botaoFaixas = useOcupado();
  const botaoGradiente = useOcupado();

  // Agrupa as camadas por mapa (ordenado pelo nome do mapa) — cada grupo vira
  // uma seção recolhível na lista, em vez da lista achatada de antes.
  const gruposPorMapa = useMemo(() => {
    const porMapa = new Map();
    for (const c of camadas) {
      const chave = String(c.mapa_id);
      if (!porMapa.has(chave)) porMapa.set(chave, []);
      porMapa.get(chave).push(c);
    }
    return mapas
      .map((m) => ({ mapaId: String(m.id), nomeMapa: m.nome, camadas: porMapa.get(String(m.id)) || [] }))
      .sort((a, b) => a.nomeMapa.localeCompare(b.nomeMapa, "pt-BR"));
  }, [camadas, mapas]);

  function secaoAberta(mapaId) {
    return secoesAbertas === null || secoesAbertas.has(String(mapaId));
  }

  function alternarSecao(mapaId) {
    setSecoesAbertas((atual) => {
      const base = atual === null ? new Set(mapas.map((m) => String(m.id))) : new Set(atual);
      const chave = String(mapaId);
      if (base.has(chave)) {
        base.delete(chave);
      } else {
        base.add(chave);
      }
      return base;
    });
  }

  function atualizarFormUpload(campo, valor) {
    setFormUpload((atual) => ({ ...atual, [campo]: valor }));
  }

  async function enviarNovaCamada(e) {
    e.preventDefault();
    if (arquivoUpload.length === 0) {
      setErroUpload("Selecione um .pmtiles ou os arquivos do shapefile (.shp/.dbf/.shx/.prj)");
      return;
    }
    if (!formUpload.mapaId) {
      setErroUpload("Selecione a qual mapa essa camada pertence");
      return;
    }
    setErroUpload(null);
    try {
      const { jobId } = await envioCamada.executar(
        () => enviarCamadaAdmin(sessao.token, { ...formUpload, arquivos: arquivoUpload }),
        { texto: "Enviando…" }
      );
      const nomeCamada = formUpload.nome;
      const versao = formUpload.versao;
      setFormUpload(FORM_UPLOAD_VAZIO);
      setArquivoUpload([]);
      document.getElementById("campo-arquivo-pmtiles").value = "";
      setMostrarUpload(false);
      meusJobsRef.current.set(jobId, "criar");
      adicionarJob(jobId, nomeCamada, { tipo: "criar", versao });
    } catch (err) {
      setErroUpload(err.message);
    }
  }

  // Ao trocar de camada selecionada com algo editado e não salvo em
  // qualquer uma das 3 seções, confirma antes de descartar — não existia
  // como risco nas telas separadas de antes; existe agora que tudo fica
  // na mesma tela.
  function selecionarCamada(id) {
    if (sujo && !window.confirm("Há alterações não salvas nesta camada — trocar mesmo assim?")) {
      return;
    }
    setCamadaSelecionadaId(id);
    const p = new URLSearchParams(searchParams);
    if (id == null) p.delete("camada");
    else p.set("camada", String(id));
    p.delete("mapaId");
    setSearchParams(p, { replace: true });
  }

  useEffect(() => {
    if (camadaSelecionadaId == null) {
      setArquivoForm(null);
      setEstiloForm(null);
      setAtributosLinhas(null);
      detalheAtualRef.current = { pmtiles: null, sourceLayerId: null };
      setPrevia(null);
      return;
    }

    let cancelado = false;
    setCarregandoDetalhe(true);
    setErroDetalhe(null);
    setAvisoEstilo(null);
    setSujo(false);

    (async () => {
      try {
        const camada = camadas.find((c) => c.id === camadaSelecionadaId);
        const [estiloSalvo, atributosSalvos, blob] = await Promise.all([
          buscarConfigEstilo(sessao.token, camadaSelecionadaId),
          buscarConfigAtributos(sessao.token, camadaSelecionadaId),
          baixarCamadaAdmin(sessao.token, camadaSelecionadaId),
        ]);

        // Um único PMTiles/metadata pro workspace inteiro — as 3 telas
        // separadas de antes baixavam o mesmo arquivo 3 vezes.
        const pmtiles = new PMTiles(new BlobSource(`admin-camada-${camadaSelecionadaId}`, blob));
        const metadata = await pmtiles.getMetadata();
        const todasCamadas = metadata?.vector_layers || [];
        const camadaPrincipal = todasCamadas.find((l) => l.id !== CAMADA_ROTULOS);
        const ehTalhao = "TALHAO" in (camadaPrincipal?.fields || {});
        const temRotulos = todasCamadas.some((l) => l.id === CAMADA_ROTULOS);
        const campos = Object.keys(camadaPrincipal?.fields || {});
        const ehPonto = camadaPrincipal ? (await detectarTipoGeometria(pmtiles, camadaPrincipal.id)) === 1 : false;

        if (cancelado) return;

        detalheAtualRef.current = { pmtiles, sourceLayerId: camadaPrincipal?.id || null };
        setPrevia(camadaPrincipal ? { pmtiles, camadaPrincipal, temRotulos } : null);

        setArquivoForm({ nome: camada?.nome || "" });
        setNovaVersao(camada?.versao || "");
        setNovoArquivo([]);

        setTemRotulosNoDado(temRotulos);
        setEhPontoAtual(ehPonto);
        setCamposDisponiveis(campos);
        setNumClassesGraduado(5);
        setEstiloForm(
          normalizarEstiloConfig(estiloSalvo, {
            ehTalhao,
            ehPonto,
            corPadrao: corDaCamada(camadaSelecionadaId),
          })
        );

        setAtributosLinhas(mesclarConfigAtributos(campos, atributosSalvos));
      } catch (e) {
        if (!cancelado) setErroDetalhe(e.message);
      } finally {
        if (!cancelado) setCarregandoDetalhe(false);
      }
    })();

    return () => {
      cancelado = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camadaSelecionadaId, sessao.token, recargaDetalhe]);

  // Estilo como está salvo (pra prévia dizer se há alteração pendente).
  useEffect(() => {
    if (estiloForm && !carregandoDetalhe && estiloSalvoRef === null) setEstiloSalvoRef(JSON.stringify(estiloForm));
  }, [estiloForm, carregandoDetalhe, estiloSalvoRef]);
  useEffect(() => {
    setEstiloSalvoRef(null);
  }, [camadaSelecionadaId, recargaDetalhe]);

  // ?camada=ID (link vindo da tela de Mapas): seleciona assim que a lista
  // de camadas chegou (o detalhe lê o nome dela).
  useEffect(() => {
    const id = Number(camadaDaUrlRef.current);
    if (!id || camadas.length === 0) return;
    camadaDaUrlRef.current = null;
    if (camadas.some((c) => c.id === id)) setCamadaSelecionadaId(id);
  }, [camadas]);

  useEffect(() => {
    if (camadaSelecionadaId == null) return setVersoes([]);
    let cancelado = false;
    listarVersoesCamadaAdmin(sessao.token, camadaSelecionadaId)
      .then((v) => !cancelado && setVersoes(v))
      .catch(() => !cancelado && setVersoes([]));
    return () => {
      cancelado = true;
    };
  }, [camadaSelecionadaId, sessao.token, recargaDetalhe]);

  async function restaurarVersao(v, botao) {
    if (
      !window.confirm(
        `Voltar esta camada para a versão "${v.versao}"? O arquivo atual vira uma versão anterior (dá para desfazer) e os aparelhos baixam de novo no próximo sincronismo.`
      )
    ) {
      return;
    }
    setRestaurandoId(v.id);
    setErroDetalhe(null);
    try {
      await botao.executar(() => restaurarVersaoCamadaAdmin(sessao.token, camadaSelecionadaId, v.id));
      await carregarCamadas();
      setRecargaDetalhe((n) => n + 1);
      recarregarResumo?.();
    } catch (e) {
      setErroDetalhe(e.message);
    } finally {
      setRestaurandoId(null);
    }
  }

  function atualizarArquivoFormCampo(valor) {
    setArquivoForm({ nome: valor });
    setSujo(true);
  }

  async function salvarArquivo() {
    setErroDetalhe(null);
    try {
      // `sujo` volta a false assim que o servidor responde, antes do ✓: uma
      // edição feita durante o ✓ continua contando como não salva.
      await botaoNome.executar(async () => {
        await renomearCamadaAdmin(sessao.token, camadaSelecionadaId, arquivoForm.nome);
        setSujo(false);
      });
      setCamadas((atual) =>
        atual.map((c) => (c.id === camadaSelecionadaId ? { ...c, nome: arquivoForm.nome } : c))
      );
    } catch (e) {
      setErroDetalhe(e.message);
    }
  }

  async function enviarNovoArquivo(e) {
    e.preventDefault();
    if (novoArquivo.length === 0) {
      setErroDetalhe("Selecione um .pmtiles ou os arquivos do shapefile (.shp/.dbf/.shx/.prj)");
      return;
    }
    setErroDetalhe(null);
    const camadaId = camadaSelecionadaId;
    const nomeCamada = camadas.find((c) => c.id === camadaId)?.nome || "camada";
    const versao = novaVersao;
    try {
      const { jobId } = await envioArquivo.executar(
        () => atualizarArquivoCamadaAdmin(sessao.token, camadaId, { versao, arquivos: novoArquivo }),
        { texto: "Enviando…" }
      );
      setNovoArquivo([]);
      setSujo(false);
      meusJobsRef.current.set(jobId, "atualizar");
      adicionarJob(jobId, nomeCamada, { tipo: "atualizar", camadaId, versao });
    } catch (e) {
      setErroDetalhe(e.message);
    }
  }

  async function removerCamadaSelecionada() {
    const camada = camadas.find((c) => c.id === camadaSelecionadaId);
    if (
      !window.confirm(
        `Remover "${camada?.nome}"? Os usuários que já baixaram continuam com a cópia local até o próximo sync, mas a camada some do catálogo.`
      )
    ) {
      return;
    }
    setErroDetalhe(null);
    try {
      // O ✓ aparece antes de a camada sair da tela (o painel some junto).
      await botaoRemover.executar(() => removerCamadaAdmin(sessao.token, camadaSelecionadaId));
      setCamadaSelecionadaId(null);
      await carregarCamadas();
    } catch (e) {
      setErroDetalhe(e.message);
    }
  }

  async function duplicarCamadaSelecionada() {
    const camada = camadas.find((c) => c.id === camadaSelecionadaId);
    const destino = mapaDestinoDuplicar ?? camada?.mapa_id;
    setErroDetalhe(null);
    try {
      await botaoDuplicar.executar(
        () => duplicarCamadaAdmin(sessao.token, camadaSelecionadaId, destino != null ? Number(destino) : undefined, duplicarComoEspelho),
        { texto: "Duplicando…" }
      );
      await carregarCamadas();
    } catch (e) {
      setErroDetalhe(e.message);
    }
  }

  async function vincularComoEspelho() {
    if (!origemSelecionadaParaVincular) return;
    const camada = camadas.find((c) => c.id === camadaSelecionadaId);
    const origem = camadas.find((c) => c.id === Number(origemSelecionadaParaVincular));
    if (
      !window.confirm(
        `Vincular "${camada?.nome}" como espelho de "${origem?.nome}"? O arquivo atual será substituído pelo arquivo da origem e passará a acompanhar futuras atualizações automaticamente.`
      )
    ) {
      return;
    }
    setErroDetalhe(null);
    try {
      await botaoEspelho.executar(async () => {
        const res = await atualizarEspelhoCamadaAdmin(
          sessao.token,
          camadaSelecionadaId,
          Number(origemSelecionadaParaVincular)
        );
        setCamadas((atual) =>
          atual.map((c) =>
            c.id === camadaSelecionadaId
              ? { ...c, origem_id: res.origemId, versao: res.versao }
              : c
          )
        );
        setNovaVersao(res.versao);
        setOrigemSelecionadaParaVincular("");
      });
      await carregarCamadas();
    } catch (e) {
      setErroDetalhe(e.message);
    }
  }

  async function desvincularEspelho() {
    const camada = camadas.find((c) => c.id === camadaSelecionadaId);
    if (
      !window.confirm(
        `Desvincular "${camada?.nome}" do espelho? Ela não receberá mais atualizações automáticas e você poderá enviar novos arquivos manuais.`
      )
    ) {
      return;
    }
    setErroDetalhe(null);
    try {
      await botaoEspelho.executar(async () => {
        await atualizarEspelhoCamadaAdmin(sessao.token, camadaSelecionadaId, null);
        setCamadas((atual) =>
          atual.map((c) => (c.id === camadaSelecionadaId ? { ...c, origem_id: null } : c))
        );
      });
      await carregarCamadas();
    } catch (e) {
      setErroDetalhe(e.message);
    }
  }

  function atualizarPreenchimento(campo, valor) {
    setEstiloForm((atual) => ({ ...atual, preenchimento: { ...atual.preenchimento, [campo]: valor } }));
    setSujo(true);
  }

  // Campo de nível superior do estilo (hoje só tipoDesenho) — mesmo padrão
  // dos outros atualizarX, sem sub-objeto.
  function atualizarEstiloFormCampo(campo, valor) {
    setEstiloForm((atual) => ({ ...atual, [campo]: valor }));
    setSujo(true);
  }

  // Categorizado combinando até 3 campos (igual "Valores únicos, muitos
  // campos" do ArcGIS Pro) — o principal fica em preenchimento.campo (select
  // de sempre), estes são os 0-2 extras. Mudar/remover não limpa categorias
  // sozinho (mesmo comportamento de sempre ao trocar o campo principal) —
  // usuário clica "Gerar categorias" de novo pra recalcular.
  function adicionarCampoAdicional() {
    if (estiloForm.preenchimento.camposAdicionais.length >= MAX_CAMPOS_ADICIONAIS) return;
    atualizarPreenchimento("camposAdicionais", [...estiloForm.preenchimento.camposAdicionais, ""]);
  }

  function atualizarCampoAdicional(indice, valor) {
    const campos = estiloForm.preenchimento.camposAdicionais.map((c, i) => (i === indice ? valor : c));
    atualizarPreenchimento("camposAdicionais", campos);
  }

  function removerCampoAdicional(indice) {
    atualizarPreenchimento(
      "camposAdicionais",
      estiloForm.preenchimento.camposAdicionais.filter((_, i) => i !== indice)
    );
  }

  function atualizarContorno(campo, valor) {
    setEstiloForm((atual) => ({ ...atual, contorno: { ...atual.contorno, [campo]: valor } }));
    setSujo(true);
  }

  function atualizarRotulo(campo, valor) {
    setEstiloForm((atual) => ({ ...atual, rotulo: { ...atual.rotulo, [campo]: valor } }));
    setSujo(true);
  }

  function atualizarVisibilidade(campo, valor) {
    setEstiloForm((atual) => ({ ...atual, visibilidade: { ...atual.visibilidade, [campo]: valor } }));
    setSujo(true);
  }

  function atualizarSimbolo(campo, valor) {
    setEstiloForm((atual) => ({ ...atual, simbolo: { ...atual.simbolo, [campo]: valor } }));
    setSujo(true);
  }

  function atualizarCategoriaForma(indice, forma) {
    setEstiloForm((atual) => {
      const categorias = atual.simbolo.categorias.map((c, i) => (i === indice ? { ...c, forma } : c));
      return { ...atual, simbolo: { ...atual.simbolo, categorias } };
    });
    setSujo(true);
  }

  function atualizarCategoria(indice, cor) {
    setEstiloForm((atual) => {
      const categorias = atual.preenchimento.categorias.map((c, i) => (i === indice ? { ...c, cor } : c));
      return { ...atual, preenchimento: { ...atual.preenchimento, categorias } };
    });
    setSujo(true);
  }

  function atualizarCategoriaContorno(indice, cor) {
    setEstiloForm((atual) => {
      const categorias = atual.contorno.categorias.map((c, i) => (i === indice ? { ...c, cor } : c));
      return { ...atual, contorno: { ...atual.contorno, categorias } };
    });
    setSujo(true);
  }

  function atualizarClasse(indice, campo, valor) {
    setEstiloForm((atual) => {
      const classes = atual.preenchimento.classes.map((c, i) =>
        i === indice ? { ...c, [campo]: valor } : c
      );
      return { ...atual, preenchimento: { ...atual.preenchimento, classes } };
    });
    setSujo(true);
  }

  // Ler valores dos tiles leva alguns segundos numa camada grande: o botão
  // fica vivo ("Lendo valores…") e termina em ✓, ou ✕ quando não deu para
  // gerar (nenhum valor, valores demais); o aviso explica.
  async function lerComBotao(botao, ler) {
    const fim = botao.iniciar({ texto: "Lendo valores…" });
    setAvisoEstilo(null);
    let ok = true;
    const avisar = (mensagem) => {
      ok = false;
      setAvisoEstilo(mensagem);
    };
    try {
      await ler(avisar);
    } catch (e) {
      avisar(e.message);
    }
    fim(ok);
  }

  async function gerarCategoriasParaCampo() {
    const { pmtiles, sourceLayerId } = detalheAtualRef.current;
    if (!pmtiles || !sourceLayerId || !estiloForm.preenchimento.campo) return;
    await lerComBotao(botaoCategorias, async (avisar) => {
      const campos = [estiloForm.preenchimento.campo, ...estiloForm.preenchimento.camposAdicionais];
      const valores =
        campos.length === 1
          ? await lerValoresUnicos(pmtiles, sourceLayerId, campos[0])
          : await lerValoresUnicosCombinados(pmtiles, sourceLayerId, campos);
      if (valores.length === 0) {
        avisar("Nenhum valor encontrado pra esse campo.");
      } else if (valores.length > MAX_CATEGORIAS) {
        avisar(
          `${valores.length} valores únicos encontrados — provavelmente não é um campo de categoria (ex: um ID). Escolha outro campo.`
        );
      } else {
        atualizarPreenchimento("categorias", gerarCategorias(valores));
      }
    });
  }

  async function gerarCategoriasParaCampoContorno() {
    const { pmtiles, sourceLayerId } = detalheAtualRef.current;
    if (!pmtiles || !sourceLayerId || !estiloForm.contorno.campo) return;
    await lerComBotao(botaoCategoriasContorno, async (avisar) => {
      const valores = await lerValoresUnicos(pmtiles, sourceLayerId, estiloForm.contorno.campo);
      if (valores.length === 0) {
        avisar("Nenhum valor encontrado pra esse campo.");
      } else if (valores.length > MAX_CATEGORIAS) {
        avisar(
          `${valores.length} valores únicos encontrados — provavelmente não é um campo de categoria (ex: um ID). Escolha outro campo.`
        );
      } else {
        atualizarContorno("categorias", gerarCategorias(valores));
      }
    });
  }

  async function gerarFormasParaCampo() {
    const { pmtiles, sourceLayerId } = detalheAtualRef.current;
    if (!pmtiles || !sourceLayerId || !estiloForm.simbolo.campo) return;
    await lerComBotao(botaoFormas, async (avisar) => {
      const valores = await lerValoresUnicos(pmtiles, sourceLayerId, estiloForm.simbolo.campo);
      if (valores.length === 0) {
        avisar("Nenhum valor encontrado pra esse campo.");
      } else if (valores.length > MAX_CATEGORIAS) {
        avisar(
          `${valores.length} valores únicos encontrados — provavelmente não é um campo de categoria (ex: um ID). Escolha outro campo.`
        );
      } else {
        atualizarSimbolo("categorias", gerarCategoriasForma(valores));
      }
    });
  }

  async function calcularFaixasParaCampo() {
    const { pmtiles, sourceLayerId } = detalheAtualRef.current;
    if (!pmtiles || !sourceLayerId || !estiloForm.preenchimento.campoNumerico) return;
    await lerComBotao(botaoFaixas, async (avisar) => {
      const minMax = await lerMinMax(pmtiles, sourceLayerId, estiloForm.preenchimento.campoNumerico);
      if (!minMax) {
        avisar("Nenhum valor numérico encontrado pra esse campo.");
      } else {
        const classes = gerarRampaClasses(
          minMax.min,
          minMax.max,
          Math.max(2, Number(numClassesGraduado) || 5),
          estiloForm.preenchimento.cor || corDaCamada(camadaSelecionadaId)
        );
        atualizarPreenchimento("classes", classes);
      }
    });
  }

  async function calcularFaixaGradiente() {
    const { pmtiles, sourceLayerId } = detalheAtualRef.current;
    if (!pmtiles || !sourceLayerId || !estiloForm.preenchimento.campoNumerico) return;
    await lerComBotao(botaoGradiente, async (avisar) => {
      const minMax = await lerMinMax(pmtiles, sourceLayerId, estiloForm.preenchimento.campoNumerico);
      if (!minMax) {
        avisar("Nenhum valor numérico encontrado pra esse campo.");
      } else {
        setEstiloForm((atual) => ({
          ...atual,
          preenchimento: { ...atual.preenchimento, min: minMax.min, max: minMax.max },
        }));
        setSujo(true);
      }
    });
  }

  async function salvarEstilo() {
    setErroDetalhe(null);
    try {
      await botaoEstilo.executar(async () => {
        await salvarConfigEstilo(sessao.token, camadaSelecionadaId, estiloForm);
        setEstiloSalvoRef(null); // a prévia passa a comparar com o que acabou de ser salvo
        setSujo(false);
      });
    } catch (e) {
      setErroDetalhe(e.message);
    }
  }

  function alternarAtributoVisivel(indice) {
    setAtributosLinhas((atual) =>
      atual.map((linha, i) => (i === indice ? { ...linha, visivel: !linha.visivel } : linha))
    );
    setSujo(true);
  }

  function marcarTodosAtributos(visivel) {
    setAtributosLinhas((atual) => atual.map((linha) => ({ ...linha, visivel })));
    setSujo(true);
  }

  function atualizarRotuloAtributo(indice, rotulo) {
    setAtributosLinhas((atual) => atual.map((linha, i) => (i === indice ? { ...linha, rotulo } : linha)));
    setSujo(true);
  }

  // Reordena via arrastar-e-soltar nativo (sem lib) — moverAtributoPara tira
  // o item de `origem` e insere na posição `destino`, empurrando o resto.
  // Resolve de 1 vez o caso "pegar o último e jogar pro primeiro", que com
  // botões ↑/↓ de 1 passo exigiria N cliques.
  function moverAtributoPara(origem, destino) {
    if (origem === destino) return;
    setAtributosLinhas((atual) => {
      const novo = [...atual];
      const [item] = novo.splice(origem, 1);
      novo.splice(destino, 0, item);
      return novo;
    });
    setSujo(true);
  }

  async function salvarAtributos() {
    setErroDetalhe(null);
    try {
      const atributos = atributosLinhas.map((l, ordem) => ({
        campo: l.campo,
        visivel: l.visivel,
        rotulo: l.rotulo,
        ordem,
      }));
      await botaoAtributos.executar(async () => {
        await salvarConfigAtributos(sessao.token, camadaSelecionadaId, atributos, estiloForm?.consultavel === true);
        setSujo(false);
      });
    } catch (e) {
      setErroDetalhe(e.message);
    }
  }

  return (
    <div className={`adm-pagina adm-camadas${camadaSelecionadaId != null ? " adm-camadas--detalhe" : ""}`}>
      <header className="adm-cabecalho">
        <div>
          <h1>Camadas</h1>
          <p>
            {camadas.length} camadas em {mapas.length} mapas · escolha uma para ver a prévia e editar
          </p>
        </div>
        <button type="button" className="botao-acao-primario" onClick={() => setMostrarUpload((v) => !v)}>
          {mostrarUpload ? "Cancelar nova camada" : "+ Nova camada"}
        </button>
      </header>

      <div className="workspace-camadas adm-camadas-grade">
        <aside className="lista-camadas-workspace adm-camadas-lista">

          {erroLista && <p className="erro">{erroLista}</p>}

          {jobsPendentes.length > 0 && (
            <ul className="lista-jobs-em-andamento">
              {jobsPendentes.map((job) => (
                <li key={job.jobId}>
                  <Campo tamanho="pequeno" />
                  <span>{textoConversao(job, agora)}</span>
                </li>
              ))}
            </ul>
          )}

          {mostrarUpload && (
            <form onSubmit={enviarNovaCamada} className="cartao-form-admin form-upload-camada">
              {erroUpload && <p className="erro">{erroUpload}</p>}
              <label className="campo-form-admin">
                Mapa
                <select
                  value={formUpload.mapaId}
                  onChange={(e) => atualizarFormUpload("mapaId", e.target.value)}
                  required
                >
                  <option value="">Selecione…</option>
                  {mapas.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.nome}
                    </option>
                  ))}
                </select>
              </label>
              <label className="campo-form-admin">
                Nome
                <input
                  type="text"
                  required
                  value={formUpload.nome}
                  onChange={(e) => atualizarFormUpload("nome", e.target.value)}
                />
              </label>
              <label className="campo-form-admin">
                Versão
                <input
                  type="text"
                  required
                  value={formUpload.versao}
                  onChange={(e) => atualizarFormUpload("versao", e.target.value)}
                />
              </label>
              <label className="campo-form-admin">
                Categoria
                <input
                  type="text"
                  value={formUpload.categoria}
                  onChange={(e) => atualizarFormUpload("categoria", e.target.value)}
                />
              </label>
              <label className="campo-form-admin">
                Arquivo (.pmtiles já convertido, ou os arquivos do shapefile)
                <input
                  id="campo-arquivo-pmtiles"
                  type="file"
                  multiple
                  accept=".pmtiles,.shp,.dbf,.shx,.prj,.cpg,.qmd"
                  required
                  onChange={(e) => setArquivoUpload(Array.from(e.target.files))}
                />
                <span className="ajuda-campo-form-admin">
                  Selecione um .pmtiles pronto, ou os arquivos soltos do shapefile de uma vez
                  (.shp/.dbf/.shx/.prj, sem precisar zipar) — converte e gera o rótulo/número no
                  mapa automaticamente quando a camada tiver os campos certos (TALHAO+SECAO ou
                  DESC_SECAO).
                </span>
              </label>
              <button {...envioCamada.propsBotao({ type: "submit" })}>
                {envioCamada.conteudo("Adicionar camada")}
              </button>
            </form>
          )}

          <Esboco carregando={!listaCarregada} className="lista-camadas-agrupada">
            {gruposPorMapa.map((grupo) => (
              <div key={grupo.mapaId} className="grupo-camadas-mapa">
                <button
                  type="button"
                  className="cabecalho-grupo-camadas"
                  onClick={() => alternarSecao(grupo.mapaId)}
                  aria-expanded={secaoAberta(grupo.mapaId)}
                >
                  <span className={`seta-grupo-camadas${secaoAberta(grupo.mapaId) ? " aberta" : ""}`} aria-hidden="true">
                    ▸
                  </span>
                  <strong>{grupo.nomeMapa}</strong>
                  <span className="contagem-grupo-camadas">{grupo.camadas.length}</span>
                </button>

                {secaoAberta(grupo.mapaId) && (
                  <ul className="lista-selecionavel-camadas">
                    {grupo.camadas.map((c) => (
                      <li key={c.id}>
                        <button
                          type="button"
                          className={`item-selecionavel-camada${camadaSelecionadaId === c.id ? " item-selecionavel-camada--ativo" : ""}`}
                          onClick={() => selecionarCamada(c.id)}
                        >
                          <span
                            className="swatch-camada"
                            style={{
                              backgroundColor:
                                c.estilo_config?.preenchimento?.cor || c.estilo_config?.cor || corDaCamada(c.id),
                            }}
                            aria-hidden="true"
                          />
                          <span className="info-item-camada">
                            <strong>{c.nome}</strong>
                            <span className="detalhe-mapa-admin">
                              v{c.versao}
                              {ehBaseCentral(c) && (
                                <span title="Base central (atualizada pela automação diária)" style={{ marginLeft: "4px", fontWeight: "600" }}>🏠</span>
                              )}
                              {c.origem_id && <span title="Camada espelho (sincronizada com a base central)" style={{ marginLeft: "4px" }}>🔗</span>}
                            </span>
                          </span>
                        </button>
                      </li>
                    ))}
                    {grupo.camadas.length === 0 && (
                      <p className="sem-dados-estatistica sem-dados-estatistica--compacto">
                        Nenhuma camada neste mapa ainda.
                      </p>
                    )}
                  </ul>
                )}
              </div>
            ))}
            {listaCarregada && gruposPorMapa.length === 0 && (
              <p className="sem-dados-estatistica">
                <IconeEstadoVazio /> Nenhum mapa cadastrado ainda.
              </p>
            )}
          </Esboco>
        </aside>

        <section className="adm-camadas-centro" aria-label="Prévia e versões">
          {/* Sempre no mesmo lugar da árvore: a camada nova que acabou de ser
              criada é selecionada e o mesmo drone continua o pouso. */}
          {voo && <div className="palco-conversao">{voo}</div>}
          {camadaSelecionadaId == null ? (
            <p className="adm-vazio adm-cartao">
              <IconeEstadoVazio /> Escolha uma camada na lista para ver a prévia no mapa e editar.
            </p>
          ) : (
            <>
              <button type="button" className="adm-voltar-lista" onClick={() => selecionarCamada(null)}>
                ← Camadas
              </button>
              <div className="adm-cartao adm-cartao-previa">
                {previa && estiloForm && !carregandoDetalhe ? (
                  <Suspense fallback={<div className="adm-previa adm-previa--carregando"><Campo tamanho="grande" /></div>}>
                    <PreviaCamada
                      chave={camadaSelecionadaId}
                      pmtiles={previa.pmtiles}
                      camadaPrincipal={previa.camadaPrincipal}
                      temRotulos={previa.temRotulos}
                      estilo={estiloForm}
                      ehPonto={ehPontoAtual}
                      alterado={estiloSalvoRef !== null && estiloSalvoRef !== JSON.stringify(estiloForm)}
                    />
                  </Suspense>
                ) : (
                  <div className="adm-previa adm-previa--carregando">
                    <Campo tamanho="grande" />
                    {carregandoDetalhe && <span className="mo-respira">Baixando a camada…</span>}
                  </div>
                )}
              </div>

              <div className="adm-cartao adm-versoes">
                <div className="adm-cartao-titulo">
                  <h2>Versões anteriores</h2>
                  <small>até 3 por camada</small>
                </div>
                {versoes.length === 0 ? (
                  <p className="adm-suave">
                    Nenhuma ainda. Cada vez que o arquivo for atualizado, o anterior fica guardado aqui para poder voltar.
                  </p>
                ) : (
                  <ul className="adm-lista-versoes">
                    {versoes.map((v) => (
                      <li key={v.id}>
                        <span className="adm-ordem-nome">
                          <span className="adm-forte">Versão {v.versao}</span>
                          <small className="adm-suave">
                            Substituída em {FMT_VERSAO.format(new Date(v.substituidaEm))}
                            {v.usuarioNome ? ` · por ${v.usuarioNome}` : ""}
                          </small>
                        </span>
                        <BotaoRestaurar
                          desabilitado={restaurandoId != null && restaurandoId !== v.id}
                          aoRestaurar={(botao) => restaurarVersao(v, botao)}
                        />
                      </li>
                    ))}
                  </ul>
                )}
                {situacaoSelecionada?.situacao && situacaoSelecionada.automacao && (
                  <p className="adm-suave adm-nota">
                    Esta camada é atualizada pela automação diária: uma versão restaurada vale até a próxima atualização automática.
                  </p>
                )}
              </div>
            </>
          )}
        </section>

        {/* Esboço enquanto a camada baixa; depois título, abas e editor entram em cascata. */}
        <Esboco
          as="section"
          carregando={carregandoDetalhe}
          className="detalhe-camada-workspace adm-camadas-editor"
          aria-label="Editar camada"
        >
          {erroDetalhe && <p className="erro">{erroDetalhe}</p>}

          {camadaSelecionadaId != null && !carregandoDetalhe && arquivoForm && (
            <>
              <div className="adm-editor-titulo">
                <h2>{camadas.find((c) => c.id === camadaSelecionadaId)?.nome}</h2>
                <p className="adm-suave">
                  {mapas.find((m) => m.id === camadas.find((c) => c.id === camadaSelecionadaId)?.mapa_id)?.nome} · versão {camadas.find((c) => c.id === camadaSelecionadaId)?.versao}
                </p>
                <span className="adm-chips">
                  {ehPontoAtual && <span className="adm-etiqueta">Pontos</span>}
                  {estiloForm?.tipoCamada === "voos" && <span className="adm-etiqueta">Apontamento de voo</span>}
                  {estiloForm?.tipoCamada === "excedente" && <span className="adm-etiqueta">Plantio excedente</span>}
                  {(() => {
                    const camadaSel = camadas.find((c) => c.id === camadaSelecionadaId);
                    if (!camadaSel) return null;
                    if (ehBaseCentral(camadaSel)) {
                      return (
                        <span className="adm-etiqueta" title="Base central — atualizada todo dia pela automação" style={{ background: "var(--cor-sucesso, #2a7)", color: "white" }}>
                          🏠 Base central (automação diária)
                        </span>
                      );
                    }
                    if (camadaSel.origem_id) {
                      const origem = camadas.find((c) => c.id === camadaSel.origem_id);
                      const isBaseCentral = origem && ehBaseCentral(origem);
                      return (
                        <span
                          className="adm-etiqueta"
                          title={isBaseCentral ? "Espelho da base central (atualizada pela automação diária)" : "Camada espelho sincronizada automaticamente"}
                        >
                          {isBaseCentral ? "🏠 Espelho da base central" : "🔗 Espelho"}
                        </span>
                      );
                    }
                    return null;
                  })()}
                  {situacaoSelecionada && SITUACAO_CAMADA[situacaoSelecionada.situacao] && (
                    <span className={`adm-chip adm-chip--${SITUACAO_CAMADA[situacaoSelecionada.situacao].classe}`}>
                      {SITUACAO_CAMADA[situacaoSelecionada.situacao].rotulo}
                      {situacaoSelecionada.situacao === "atrasada" ? ` · ${situacaoSelecionada.diasAtraso} dias` : ""}
                    </span>
                  )}
                </span>
              </div>
              <div className="segmentado adm-abas" role="tablist" aria-label="Partes da camada">
                {ABAS_EDITOR.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    role="tab"
                    aria-selected={abaEditor === a.id}
                    className={abaEditor === a.id ? "ativo" : ""}
                    onClick={() => setAbaEditor(a.id)}
                  >
                    {a.rotulo}
                  </button>
                ))}
              </div>
              {abaEditor === "arquivo" && (() => {
                const camadaAtual = camadas.find((c) => c.id === camadaSelecionadaId);
                const camadaOrigem = camadaAtual?.origem_id ? camadas.find((c) => c.id === camadaAtual.origem_id) : null;
                const mapaOrigem = camadaOrigem ? mapas.find((m) => m.id === camadaOrigem.mapa_id) : null;
                const camadasDisponiveisParaOrigem = camadas.filter(
                  (c) => c.id !== camadaSelecionadaId && !c.origem_id
                );

                const basesCentrais = camadasDisponiveisParaOrigem.filter(ehBaseCentral);
                const outrasOrigens = camadasDisponiveisParaOrigem.filter((c) => !ehBaseCentral(c));

                return (
                  <div className="cartao-form-admin">
                    <label className="campo-form-admin">
                      Nomenclatura
                      <input
                        type="text"
                        value={arquivoForm.nome}
                        onChange={(e) => atualizarArquivoFormCampo(e.target.value)}
                      />
                    </label>
                    <div className="acoes-admin-atributos">
                      <button {...botaoNome.propsBotao({ type: "button", onClick: salvarArquivo })}>
                        {botaoNome.conteudo("Salvar nome")}
                      </button>
                    </div>

                    {camadaAtual?.origem_id ? (
                      <div className="adm-faixa adm-faixa--ok" style={{ margin: "16px 0", padding: "14px", borderRadius: "8px" }}>
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "10px" }}>
                          <div>
                            <strong>
                              {ehBaseCentral(camadaOrigem)
                                ? "🏠 Camada espelho da base central (sincronizada)"
                                : "🔗 Camada espelho (sincronizada)"
                              }
                            </strong>
                            <p style={{ margin: "4px 0 0 0", fontSize: "0.9em", color: "var(--cor-texto-suave, #555)" }}>
                              Acompanha automaticamente: <strong>{camadaOrigem ? camadaOrigem.nome : `Camada #${camadaAtual.origem_id}`}</strong>
                              {mapaOrigem ? ` no mapa "${mapaOrigem.nome}"` : ""}.
                              {ehBaseCentral(camadaOrigem) && <br />}
                              {ehBaseCentral(camadaOrigem) && (
                                <span style={{ color: "var(--cor-sucesso, #2a7)" }}>
                                  🏠 Esta é a base central (Talhões/Limites do mapa Geral) — atualizada todo dia pela automação.
                                </span>
                              )}
                              {!ehBaseCentral(camadaOrigem) && (
                                <>
                                  <br />
                                  Sempre que a origem for atualizada, esta camada recebe o novo arquivo e versão sozinhos.
                                </>
                              )}
                            </p>
                          </div>
                          <button
                            {...botaoEspelho.propsBotao({
                              type: "button",
                              className: "botao-secundario",
                              onClick: desvincularEspelho,
                              title: "Desvincula esta camada para que ela possa receber uploads manuais independentes",
                            })}
                          >
                            {botaoEspelho.conteudo("Desvincular espelho")}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <form className="form-atualizar-arquivo form-atualizar-arquivo--workspace" onSubmit={enviarNovoArquivo}>
                          <input
                            type="text"
                            value={novaVersao}
                            onChange={(e) => {
                              setNovaVersao(e.target.value);
                              setSujo(true);
                            }}
                            aria-label="Nova versão"
                            placeholder="Versão"
                            required
                          />
                          <input
                            type="file"
                            multiple
                            accept=".pmtiles,.shp,.dbf,.shx,.prj,.cpg,.qmd"
                            onChange={(e) => {
                              setNovoArquivo(Array.from(e.target.files));
                              setSujo(true);
                            }}
                            aria-label="Novo arquivo (.pmtiles pronto ou os arquivos do shapefile)"
                          />
                          <button {...envioArquivo.propsBotao({ type: "submit", disabled: botaoNome.estado !== "parado" })}>
                            {envioArquivo.conteudo("Atualizar arquivo")}
                          </button>
                        </form>

<div className="cartao-vincular-espelho" style={{ margin: "16px 0", padding: "14px", border: "1px dashed var(--cor-borda, #ccc)", borderRadius: "8px" }}>
                          <label className="campo-form-admin" style={{ marginBottom: "8px" }}>
                            <strong>Vincular à base central (atualização automática diária)</strong>
                            <span style={{ fontSize: "0.85em", color: "var(--cor-texto-suave, #666)", display: "block", marginBottom: "6px" }}>
                              A base central (Talhões/Limites do mapa Geral) é atualizada todo dia pela automação.
                              Ao vincular, esta camada recebe o mesmo arquivo e versão automaticamente.
                            </span>
                            <div style={{ display: "flex", gap: "8px", alignItems: "center", flexWrap: "wrap" }}>
                              <select
                                value={origemSelecionadaParaVincular}
                                onChange={(e) => setOrigemSelecionadaParaVincular(e.target.value)}
                                style={{ flex: 1, minWidth: "220px" }}
                              >
                                <option value="">Selecione a base central…</option>
                                {basesCentrais.map((co) => {
                                  const mapa = mapas.find((m) => m.id === co.mapa_id);
                                  return (
                                    <option key={co.id} value={co.id} style={{ fontWeight: "600" }}>
                                      🏠 {co.nome} ({mapa ? mapa.nome : `Mapa ${co.mapa_id}`}) · v{co.versao} — Base central (automação diária)
                                    </option>
                                  );
                                })}
                                {outrasOrigens.length > 0 && (
                                  <optgroup label="Outras camadas (não são base central)">
                                    {outrasOrigens.map((co) => {
                                      const mapa = mapas.find((m) => m.id === co.mapa_id);
                                      return (
                                        <option key={co.id} value={co.id}>
                                          {co.nome} ({mapa ? mapa.nome : `Mapa ${co.mapa_id}`}) · v{co.versao}
                                        </option>
                                      );
                                    })}
                                  </optgroup>
                                )}
                              </select>
                              <button
                                {...botaoEspelho.propsBotao({
                                  type: "button",
                                  className: "botao-secundario",
                                  disabled: !origemSelecionadaParaVincular,
                                  onClick: vincularComoEspelho,
                                })}
                              >
                                {botaoEspelho.conteudo("Vincular à base central")}
                              </button>
</div>
                          </label>
                        </div>
                      </>
                    )}

                    <div className="bloco-duplicar-camada" style={{ marginTop: "16px", paddingTop: "14px", borderTop: "1px solid var(--cor-borda, #eee)" }}>
                      <div className="linha-duplicar-camada">
                        <select
                          aria-label="Mapa de destino da cópia"
                          value={mapaDestinoDuplicar ?? camadas.find((c) => c.id === camadaSelecionadaId)?.mapa_id ?? ""}
                          onChange={(e) => setMapaDestinoDuplicar(e.target.value)}
                        >
                          {mapas.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.nome}
                            </option>
                          ))}
                        </select>
                        <button
                          {...botaoDuplicar.propsBotao({
                            type: "button",
                            className: "botao-secundario",
                            onClick: duplicarCamadaSelecionada,
                            title: "Cria uma cópia desta camada (arquivo incluso) no mapa escolhido",
                          })}
                        >
                          {botaoDuplicar.conteudo("Duplicar camada")}
                        </button>
                      </div>
                      <label className="campo-form-admin campo-form-admin--checkbox" style={{ marginTop: "6px", fontSize: "0.9em" }}>
                        <input
                          type="checkbox"
                          checked={duplicarComoEspelho}
                          onChange={(e) => setDuplicarComoEspelho(e.target.checked)}
                        />
                        Manter sincronizada com a base central (receberá atualizações automáticas diárias)
                      </label>
                    </div>

                    <button
                      {...botaoRemover.propsBotao({
                        type: "button",
                        className: "botao-remover-mapa botao-remover-camada-workspace",
                        onClick: removerCamadaSelecionada,
                      })}
                    >
                      {botaoRemover.conteudo("Remover camada")}
                    </button>
                  </div>
                );
              })()}

              {abaEditor === "estilo" && (
              <div className="cartao-form-admin">

                {avisoEstilo && <p className="erro">{avisoEstilo}</p>}

                <label className="campo-form-admin campo-form-admin--checkbox">
                  <input
                    type="checkbox"
                    checked={estiloForm.tipoCamada === "voos"}
                    onChange={(e) => atualizarEstiloFormCampo("tipoCamada", e.target.checked ? "voos" : "padrao")}
                  />
                  Camada de apontamento de voo (integração DroneManagement)
                </label>

                <label className="campo-form-admin campo-form-admin--checkbox">
                  <input
                    type="checkbox"
                    checked={estiloForm.tipoCamada === "excedente"}
                    onChange={(e) => atualizarEstiloFormCampo("tipoCamada", e.target.checked ? "excedente" : "padrao")}
                  />
                  Camada de plantio excedente (pinta os talhões pela análise)
                </label>

                {estiloForm.tipoCamada === "voos" && (
                  <>
                    <h3 className="subtitulo-estilo">Cores dos tipos de voo</h3>
                    <ul className="lista-categorias-estilo">
                      {TIPOS_VOO_EDITAVEIS.map(([nome]) => (
                        <li key={nome} className="linha-categoria-estilo">
                          <label>
                            <input
                              type="color"
                              value={corTipoVoo(nome, estiloForm.coresTiposVoo || {})}
                              onChange={(e) =>
                                atualizarEstiloFormCampo("coresTiposVoo", {
                                  ...(estiloForm.coresTiposVoo || {}),
                                  [nome]: e.target.value,
                                })
                              }
                            />
                            <span>{nome}</span>
                          </label>
                          {estiloForm.coresTiposVoo?.[nome] && (
                            <button
                              type="button"
                              className="botao-secundario"
                              onClick={() => {
                                const restantes = { ...estiloForm.coresTiposVoo };
                                delete restantes[nome];
                                atualizarEstiloFormCampo("coresTiposVoo", restantes);
                              }}
                            >
                              Padrão
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  </>
                )}

                {!ehPontoAtual && (
                  <>
                    <h3 className="subtitulo-estilo">Tipo de desenho</h3>
                    <label className="campo-form-admin campo-form-admin--checkbox">
                      <input
                        type="radio"
                        name="tipo-desenho"
                        checked={estiloForm.tipoDesenho === "contorno"}
                        onChange={() => atualizarEstiloFormCampo("tipoDesenho", "contorno")}
                      />
                      Só contorno (linha)
                    </label>
                    <label className="campo-form-admin campo-form-admin--checkbox">
                      <input
                        type="radio"
                        name="tipo-desenho"
                        checked={estiloForm.tipoDesenho === "preenchimento"}
                        onChange={() => atualizarEstiloFormCampo("tipoDesenho", "preenchimento")}
                      />
                      Só preenchimento
                    </label>
                    <label className="campo-form-admin campo-form-admin--checkbox">
                      <input
                        type="radio"
                        name="tipo-desenho"
                        checked={estiloForm.tipoDesenho === "ambos"}
                        onChange={() => atualizarEstiloFormCampo("tipoDesenho", "ambos")}
                      />
                      Preenchimento + contorno
                    </label>
                  </>
                )}

                {(ehPontoAtual || estiloForm.tipoDesenho !== "contorno") && (
                  <>
                    <h3 className="subtitulo-estilo">Preenchimento</h3>
                <label className="campo-form-admin">
                  Modo
                  <select
                    value={estiloForm.preenchimento.modo}
                    onChange={(e) => atualizarPreenchimento("modo", e.target.value)}
                  >
                    <option value="simples">Cor única</option>
                    <option value="categorizado">Categorizado (1 cor por valor de um campo)</option>
                    <option value="graduado">Graduado (rampa de cor por faixa numérica)</option>
                    <option value="gradiente">Gradiente contínuo (2 cores por faixa numérica)</option>
                  </select>
                </label>

                {estiloForm.preenchimento.modo === "simples" && (
                  <label className="campo-form-admin campo-form-admin--cor">
                    Cor
                    <input
                      type="color"
                      value={estiloForm.preenchimento.cor}
                      onChange={(e) => atualizarPreenchimento("cor", e.target.value)}
                    />
                    <span className="valor-cor-atual">{estiloForm.preenchimento.cor}</span>
                  </label>
                )}

                {estiloForm.preenchimento.modo === "categorizado" && (
                  <>
                    <label className="campo-form-admin">
                      Campo
                      <select
                        value={estiloForm.preenchimento.campo || ""}
                        onChange={(e) => atualizarPreenchimento("campo", e.target.value)}
                      >
                        <option value="">Selecione…</option>
                        {camposDisponiveis.map((campo) => (
                          <option key={campo} value={campo}>
                            {campo}
                          </option>
                        ))}
                      </select>
                    </label>

                    {estiloForm.preenchimento.camposAdicionais.map((campoAdicional, i) => (
                      <label key={i} className="campo-form-admin campo-form-admin--combinado">
                        Combinar com
                        <span className="linha-campo-combinado">
                          <select
                            value={campoAdicional}
                            onChange={(e) => atualizarCampoAdicional(i, e.target.value)}
                          >
                            <option value="">Selecione…</option>
                            {camposDisponiveis.map((campo) => (
                              <option key={campo} value={campo}>
                                {campo}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            className="botao-remover-campo-combinado"
                            onClick={() => removerCampoAdicional(i)}
                            aria-label="Remover este campo da combinação"
                            title="Remover este campo da combinação"
                          >
                            ×
                          </button>
                        </span>
                      </label>
                    ))}
                    {estiloForm.preenchimento.camposAdicionais.length < MAX_CAMPOS_ADICIONAIS && (
                      <button type="button" className="botao-secundario" onClick={adicionarCampoAdicional}>
                        + Combinar com outro campo
                      </button>
                    )}

                    <button
                      {...botaoCategorias.propsBotao({
                        type: "button",
                        className: "botao-secundario",
                        onClick: gerarCategoriasParaCampo,
                        disabled:
                          !estiloForm.preenchimento.campo ||
                          estiloForm.preenchimento.camposAdicionais.some((c) => !c),
                      })}
                    >
                      {botaoCategorias.conteudo("Gerar categorias a partir dos dados")}
                    </button>
                    {estiloForm.preenchimento.categorias.length > 0 && (
                      <ul className="lista-categorias-estilo">
                        {estiloForm.preenchimento.categorias.map((cat, i) => (
                          <li key={cat.valor} className="linha-categoria-estilo">
                            <input
                              type="color"
                              value={cat.cor}
                              onChange={(e) => atualizarCategoria(i, e.target.value)}
                            />
                            <span>{formatarValorCategoria(cat.valor)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <label className="campo-form-admin campo-form-admin--cor">
                      Cor pros valores sem categoria
                      <input
                        type="color"
                        value={estiloForm.preenchimento.corSemCategoria}
                        onChange={(e) => atualizarPreenchimento("corSemCategoria", e.target.value)}
                      />
                    </label>
                  </>
                )}

                {estiloForm.preenchimento.modo === "graduado" && (
                  <>
                    <label className="campo-form-admin">
                      Campo numérico
                      <select
                        value={estiloForm.preenchimento.campoNumerico || ""}
                        onChange={(e) => atualizarPreenchimento("campoNumerico", e.target.value)}
                      >
                        <option value="">Selecione…</option>
                        {camposDisponiveis.map((campo) => (
                          <option key={campo} value={campo}>
                            {campo}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="campo-form-admin">
                      Número de faixas
                      <input
                        type="number"
                        min="2"
                        max="9"
                        value={numClassesGraduado}
                        onChange={(e) => setNumClassesGraduado(e.target.value)}
                      />
                    </label>
                    <button
                      {...botaoFaixas.propsBotao({
                        type: "button",
                        className: "botao-secundario",
                        onClick: calcularFaixasParaCampo,
                        disabled: !estiloForm.preenchimento.campoNumerico,
                      })}
                    >
                      {botaoFaixas.conteudo("Calcular faixas a partir dos dados")}
                    </button>
                    {estiloForm.preenchimento.classes.length > 0 && (
                      <ul className="lista-categorias-estilo">
                        {estiloForm.preenchimento.classes.map((classe, i) => (
                          <li key={i} className="linha-categoria-estilo">
                            <input
                              type="color"
                              value={classe.cor}
                              onChange={(e) => atualizarClasse(i, "cor", e.target.value)}
                            />
                            <span>até {classe.ate}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <label className="campo-form-admin campo-form-admin--cor">
                      Cor abaixo da primeira faixa
                      <input
                        type="color"
                        value={estiloForm.preenchimento.corAbaixoDoMinimo}
                        onChange={(e) => atualizarPreenchimento("corAbaixoDoMinimo", e.target.value)}
                      />
                    </label>
                  </>
                )}

                {estiloForm.preenchimento.modo === "gradiente" && (
                  <>
                    <label className="campo-form-admin">
                      Campo numérico
                      <select
                        value={estiloForm.preenchimento.campoNumerico || ""}
                        onChange={(e) => atualizarPreenchimento("campoNumerico", e.target.value)}
                      >
                        <option value="">Selecione…</option>
                        {camposDisponiveis.map((campo) => (
                          <option key={campo} value={campo}>
                            {campo}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="campo-form-admin campo-form-admin--cor">
                      Cor inicial
                      <input
                        type="color"
                        value={estiloForm.preenchimento.corInicial || "#ffffff"}
                        onChange={(e) => atualizarPreenchimento("corInicial", e.target.value)}
                      />
                    </label>
                    <label className="campo-form-admin campo-form-admin--cor">
                      Cor final
                      <input
                        type="color"
                        value={estiloForm.preenchimento.corFinal || "#000000"}
                        onChange={(e) => atualizarPreenchimento("corFinal", e.target.value)}
                      />
                    </label>
                    <button
                      {...botaoGradiente.propsBotao({
                        type: "button",
                        className: "botao-secundario",
                        onClick: calcularFaixaGradiente,
                        disabled: !estiloForm.preenchimento.campoNumerico,
                      })}
                    >
                      {botaoGradiente.conteudo("Calcular faixa automaticamente")}
                    </button>
                    <label className="campo-form-admin">
                      Valor mínimo (cor inicial)
                      <input
                        type="number"
                        value={estiloForm.preenchimento.min}
                        onChange={(e) => atualizarPreenchimento("min", Number(e.target.value))}
                      />
                    </label>
                    <label className="campo-form-admin">
                      Valor máximo (cor final)
                      <input
                        type="number"
                        value={estiloForm.preenchimento.max}
                        onChange={(e) => atualizarPreenchimento("max", Number(e.target.value))}
                      />
                    </label>
                  </>
                )}

                <label className="campo-form-admin">
                  Opacidade do preenchimento ({estiloForm.preenchimento.opacidade})
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={estiloForm.preenchimento.opacidade}
                    onChange={(e) => atualizarPreenchimento("opacidade", Number(e.target.value))}
                  />
                </label>
                  </>
                )}

                {(ehPontoAtual || estiloForm.tipoDesenho !== "preenchimento") && (
                  <>
                <h3 className="subtitulo-estilo">Contorno</h3>
                <label className="campo-form-admin">
                  Modo
                  <select
                    value={estiloForm.contorno.modo}
                    onChange={(e) => atualizarContorno("modo", e.target.value)}
                  >
                    <option value="simples">Cor única</option>
                    <option value="categorizado">Categorizado (1 cor por valor de um campo)</option>
                  </select>
                </label>

                {estiloForm.contorno.modo === "simples" && (
                  <label className="campo-form-admin campo-form-admin--cor">
                    Cor
                    <input
                      type="color"
                      value={estiloForm.contorno.cor}
                      onChange={(e) => atualizarContorno("cor", e.target.value)}
                    />
                  </label>
                )}

                {estiloForm.contorno.modo === "categorizado" && (
                  <>
                    <label className="campo-form-admin">
                      Campo
                      <select
                        value={estiloForm.contorno.campo || ""}
                        onChange={(e) => atualizarContorno("campo", e.target.value)}
                      >
                        <option value="">Selecione…</option>
                        {camposDisponiveis.map((campo) => (
                          <option key={campo} value={campo}>
                            {campo}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      {...botaoCategoriasContorno.propsBotao({
                        type: "button",
                        className: "botao-secundario",
                        onClick: gerarCategoriasParaCampoContorno,
                        disabled: !estiloForm.contorno.campo,
                      })}
                    >
                      {botaoCategoriasContorno.conteudo("Gerar categorias a partir dos dados")}
                    </button>
                    {estiloForm.contorno.categorias.length > 0 && (
                      <ul className="lista-categorias-estilo">
                        {estiloForm.contorno.categorias.map((cat, i) => (
                          <li key={cat.valor} className="linha-categoria-estilo">
                            <input
                              type="color"
                              value={cat.cor}
                              onChange={(e) => atualizarCategoriaContorno(i, e.target.value)}
                            />
                            <span>{formatarValorCategoria(cat.valor)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                    <label className="campo-form-admin campo-form-admin--cor">
                      Cor pros valores sem categoria
                      <input
                        type="color"
                        value={estiloForm.contorno.corSemCategoria}
                        onChange={(e) => atualizarContorno("corSemCategoria", e.target.value)}
                      />
                    </label>
                  </>
                )}

                <label className="campo-form-admin">
                  Largura ({estiloForm.contorno.largura}px)
                  <input
                    type="range"
                    min="0.5"
                    max="6"
                    step="0.5"
                    value={estiloForm.contorno.largura}
                    onChange={(e) => atualizarContorno("largura", Number(e.target.value))}
                  />
                </label>
                <label className="campo-form-admin">
                  Opacidade ({estiloForm.contorno.opacidade})
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={estiloForm.contorno.opacidade}
                    onChange={(e) => atualizarContorno("opacidade", Number(e.target.value))}
                  />
                </label>
                {!ehPontoAtual && (
                  <label className="campo-form-admin">
                    Estilo do traço
                    <select
                      value={estiloForm.contorno.estiloTraco}
                      onChange={(e) => atualizarContorno("estiloTraco", e.target.value)}
                    >
                      <option value="solido">Sólido</option>
                      <option value="tracejado">Tracejado</option>
                      <option value="pontilhado">Pontilhado</option>
                    </select>
                  </label>
                )}
                  </>
                )}

                {ehPontoAtual && (
                  <>
                    <h3 className="subtitulo-estilo">Símbolo (forma do ponto)</h3>
                    <label className="campo-form-admin campo-form-admin--checkbox">
                      <input
                        type="radio"
                        name="modo-simbolo"
                        checked={estiloForm.simbolo.modo === "fixo"}
                        onChange={() => atualizarSimbolo("modo", "fixo")}
                      />
                      1 forma pra camada toda
                    </label>
                    <label className="campo-form-admin campo-form-admin--checkbox">
                      <input
                        type="radio"
                        name="modo-simbolo"
                        checked={estiloForm.simbolo.modo === "categorizado"}
                        onChange={() => atualizarSimbolo("modo", "categorizado")}
                      />
                      Uma forma por categoria de atributo
                    </label>

                    {estiloForm.simbolo.modo === "fixo" ? (
                      <label className="campo-form-admin">
                        Forma
                        <select
                          value={estiloForm.simbolo.forma}
                          onChange={(e) => atualizarSimbolo("forma", e.target.value)}
                        >
                          {FORMAS_PONTO.map((f) => (
                            <option key={f.valor} value={f.valor}>
                              {f.rotulo}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : (
                      <>
                        <label className="campo-form-admin">
                          Campo
                          <select
                            value={estiloForm.simbolo.campo || ""}
                            onChange={(e) => atualizarSimbolo("campo", e.target.value || null)}
                          >
                            <option value="">Selecione um campo…</option>
                            {camposDisponiveis.map((campo) => (
                              <option key={campo} value={campo}>
                                {campo}
                              </option>
                            ))}
                          </select>
                        </label>
                        <button
                          {...botaoFormas.propsBotao({
                            type: "button",
                            className: "botao-secundario",
                            onClick: gerarFormasParaCampo,
                            disabled: !estiloForm.simbolo.campo,
                          })}
                        >
                          {botaoFormas.conteudo("Gerar formas a partir dos dados")}
                        </button>
                        {estiloForm.simbolo.categorias.length > 0 && (
                          <ul className="lista-categorias-estilo">
                            {estiloForm.simbolo.categorias.map((cat, i) => (
                              <li key={cat.valor} className="linha-categoria-estilo">
                                <select
                                  value={cat.forma}
                                  onChange={(e) => atualizarCategoriaForma(i, e.target.value)}
                                >
                                  {FORMAS_PONTO.map((f) => (
                                    <option key={f.valor} value={f.valor}>
                                      {f.rotulo}
                                    </option>
                                  ))}
                                </select>
                                <span>{formatarValorCategoria(cat.valor)}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                        <label className="campo-form-admin">
                          Forma pros valores fora da lista
                          <select
                            value={estiloForm.simbolo.formaSemCategoria}
                            onChange={(e) => atualizarSimbolo("formaSemCategoria", e.target.value)}
                          >
                            {FORMAS_PONTO.map((f) => (
                              <option key={f.valor} value={f.valor}>
                                {f.rotulo}
                              </option>
                            ))}
                          </select>
                        </label>
                      </>
                    )}

                    {(estiloForm.simbolo.modo === "categorizado" || estiloForm.simbolo.forma !== "circulo") && (
                      <span className="detalhe-mapa-admin">
                        Formas diferentes de círculo (ou por categoria) sempre aparecem
                        preenchidas — preenchimento e contorno não têm opacidade
                        independente nelas como têm no círculo.
                      </span>
                    )}
                  </>
                )}

                <h3 className="subtitulo-estilo">Rótulo</h3>
                <label className="campo-form-admin campo-form-admin--checkbox">
                  <input
                    type="checkbox"
                    checked={estiloForm.rotulo.mostrar}
                    onChange={(e) => atualizarRotulo("mostrar", e.target.checked)}
                  />
                  Mostrar rótulo
                </label>

                {estiloForm.rotulo.mostrar && (
                  <>
                    <label className="campo-form-admin campo-form-admin--checkbox">
                      <input
                        type="radio"
                        name="origem-rotulo"
                        checked={estiloForm.rotulo.origem === "pipeline"}
                        disabled={!temRotulosNoDado}
                        onChange={() => atualizarRotulo("origem", "pipeline")}
                      />
                      Camada de rótulos do pipeline
                      {!temRotulosNoDado && " (esta camada não tem rótulos gerados no pipeline)"}
                    </label>
                    <label className="campo-form-admin campo-form-admin--checkbox">
                      <input
                        type="radio"
                        name="origem-rotulo"
                        checked={estiloForm.rotulo.origem === "atributo"}
                        onChange={() => atualizarRotulo("origem", "atributo")}
                      />
                      Direto de um atributo do polígono
                    </label>

                    {estiloForm.rotulo.origem === "atributo" && (
                      <label className="campo-form-admin">
                        Campo do rótulo
                        <select
                          value={estiloForm.rotulo.campo || ""}
                          onChange={(e) => atualizarRotulo("campo", e.target.value)}
                        >
                          <option value="">Selecione…</option>
                          {camposDisponiveis.map((campo) => (
                            <option key={campo} value={campo}>
                              {campo}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}

                    <label className="campo-form-admin">
                      Tamanho da fonte ({estiloForm.rotulo.tamanhoFonte}px)
                      <input
                        type="range"
                        min="8"
                        max="24"
                        step="1"
                        value={estiloForm.rotulo.tamanhoFonte}
                        onChange={(e) => atualizarRotulo("tamanhoFonte", Number(e.target.value))}
                      />
                    </label>
                    <label className="campo-form-admin campo-form-admin--cor">
                      Cor do texto
                      <input
                        type="color"
                        value={estiloForm.rotulo.cor}
                        onChange={(e) => atualizarRotulo("cor", e.target.value)}
                      />
                    </label>
                    <label className="campo-form-admin">
                      Zoom mínimo do rótulo ({estiloForm.rotulo.zoomMinimo})
                      <input
                        type="range"
                        min="0"
                        max="20"
                        step="1"
                        value={estiloForm.rotulo.zoomMinimo}
                        onChange={(e) => atualizarRotulo("zoomMinimo", Number(e.target.value))}
                      />
                    </label>
                  </>
                )}

                <h3 className="subtitulo-estilo">Visibilidade da camada</h3>
                <label className="campo-form-admin">
                  Zoom mínimo ({estiloForm.visibilidade.zoomMinimo})
                  <input
                    type="range"
                    min="0"
                    max="24"
                    step="1"
                    value={estiloForm.visibilidade.zoomMinimo}
                    onChange={(e) => atualizarVisibilidade("zoomMinimo", Number(e.target.value))}
                  />
                </label>
                <label className="campo-form-admin">
                  Zoom máximo ({estiloForm.visibilidade.zoomMaximo})
                  <input
                    type="range"
                    min="0"
                    max="24"
                    step="1"
                    value={estiloForm.visibilidade.zoomMaximo}
                    onChange={(e) => atualizarVisibilidade("zoomMaximo", Number(e.target.value))}
                  />
                </label>

                <div className="acoes-admin-atributos">
                  <button {...botaoEstilo.propsBotao({ type: "button", onClick: salvarEstilo })}>
                    {botaoEstilo.conteudo("Salvar estilo")}
                  </button>
                </div>
              </div>
              )}

              {abaEditor === "atributos" && (
              <div className="cartao-form-admin">
                {/* Talhões e pontos sempre abrem os atributos no clique; os
                    demais polígonos/linhas só com esta caixa ligada. */}
                {estiloForm && !ehPontoAtual && !camposDisponiveis.includes("TALHAO") && (
                  <label className="campo-form-admin campo-form-admin--checkbox">
                    <input
                      type="checkbox"
                      checked={estiloForm.consultavel === true}
                      onChange={(e) => {
                        const marcado = e.target.checked;
                        setEstiloForm((atual) => ({ ...atual, consultavel: marcado }));
                        setSujo(true);
                      }}
                    />
                    Mostrar atributos ao clicar na camada no mapa
                  </label>
                )}
                <p className="contagem-atributos">
                  {atributosLinhas.filter((l) => l.visivel).length} de {atributosLinhas.length} visíveis
                </p>
                <div className="acoes-em-massa-atributos">
                  <button type="button" className="botao-secundario" onClick={() => marcarTodosAtributos(true)}>
                    Marcar todos visíveis
                  </button>
                  <button type="button" className="botao-secundario" onClick={() => marcarTodosAtributos(false)}>
                    Ocultar todos
                  </button>
                </div>
                <ul className="lista-atributos-admin">
                  {atributosLinhas.map((linha, i) => (
                    <li
                      key={linha.campo}
                      draggable
                      onDragStart={() => {
                        arrastandoIndiceRef.current = i;
                        setArrastandoIndice(i);
                      }}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={() => {
                        if (arrastandoIndiceRef.current !== null) moverAtributoPara(arrastandoIndiceRef.current, i);
                        arrastandoIndiceRef.current = null;
                        setArrastandoIndice(null);
                      }}
                      onDragEnd={() => {
                        arrastandoIndiceRef.current = null;
                        setArrastandoIndice(null);
                      }}
                      className={`linha-atributo-admin${linha.visivel ? "" : " linha-atributo-admin--oculto"}${
                        arrastandoIndice === i ? " linha-atributo-admin--arrastando" : ""
                      }`}
                    >
                      <span className="alca-arrastar" aria-hidden="true" title="Arraste pra reordenar">
                        ⠿
                      </span>
                      <input
                        type="checkbox"
                        checked={linha.visivel}
                        onChange={() => alternarAtributoVisivel(i)}
                        aria-label={`Mostrar ${linha.campo} no painel de atributos`}
                      />
                      <input
                        type="text"
                        className="campo-rotulo-atributo"
                        value={linha.rotulo}
                        onChange={(e) => atualizarRotuloAtributo(i, e.target.value)}
                        aria-label={`Nome exibido pro campo ${linha.campo}`}
                      />
                      {linha.rotulo !== linha.campo && <span className="nome-campo-bruto">{linha.campo}</span>}
                    </li>
                  ))}
                </ul>

                <div className="acoes-admin-atributos">
                  <button {...botaoAtributos.propsBotao({ type: "button", onClick: salvarAtributos })}>
                    {botaoAtributos.conteudo("Salvar atributos")}
                  </button>
                </div>
              </div>
              )}
            </>
          )}
        </Esboco>
      </div>
    </div>
  );
}

// Um botão vivo por versão: com um só, todos os Restaurar animariam juntos.
function BotaoRestaurar({ desabilitado, aoRestaurar }) {
  const botao = useOcupado();
  return (
    <button
      {...botao.propsBotao({
        type: "button",
        className: "botao-acao-secundario",
        onClick: () => aoRestaurar(botao),
        disabled: desabilitado,
      })}
    >
      {botao.conteudo("Restaurar")}
    </button>
  );
}
