// DashboardService — agrega KPIs do dashboard por setor (CEO-248 / EP05).
// Reutiliza repos e EstoqueService; sem SQL novo.
import type { IProdutoRepository } from "../interfaces/repository-interfaces/IProdutoRepo.js";
import type { ILoteRepository } from "../interfaces/repository-interfaces/ILoteRepo.js";
import type { IPedidoRepository } from "../interfaces/repository-interfaces/IPedidoRepo.js";
import type { ISetorRepository } from "../interfaces/repository-interfaces/ISetorRepo.js";
import type { IMovimentacaoRepository } from "../interfaces/repository-interfaces/IMovimentacaoRepo.js";
import type { EstoqueService } from "./EstoqueService.js";
import type { Lote, TipoMovimentacao } from "../entities/index.js";
import { diasParaVencer, loteEhAtivo } from "../domain/estoque.js";

export interface DemandaRepresadaItem {
  produtoId: number;
  nome: string;
  qtdSolicitadaTotal: number;
  numPedidos: number;
  // Nomes dos setores de origem dos pedidos que represaram o item (CEO-253 — AC
  // "setores envolvidos"). Distintos e ordenados, para o gestor saber de onde vem a demanda.
  setoresEnvolvidos: string[];
}

// CEO-253 — o painel mostra os itens com mais demanda represada; limitamos ao
// top N (AC "top 10") para a tabela do dashboard não crescer sem limite.
const TOP_DEMANDA_REPRESADA = 10;

export interface UltimaMovimentacao {
  id: string;
  tipo: TipoMovimentacao;
  produtoNome: string;
  quantidade: number;
  setorOrigemNome: string;
  setorDestinoNome: string | null;
  data: string;
  // CEO-267 — quem retirou fisicamente (só em saídas de expedição); null nas demais.
  retiradoPor: string | null;
}

export interface DashboardKpis {
  totalProdutos: number;
  produtosCriticos: number;
  lotesVencendo30: number;
  lotesVencendo60: number;
  pedidosPendentes: number;
  demandaRepresada: DemandaRepresadaItem[];
}

export class DashboardService {
  constructor(
    private produtoRepo: IProdutoRepository,
    private loteRepo: ILoteRepository,
    private pedidoRepo: IPedidoRepository,
    private estoqueService: EstoqueService,
    private setorRepo: ISetorRepository,
    private movimentacaoRepo: IMovimentacaoRepository,
  ) {}

  async kpis(setorId: number, hoje: Date = new Date()): Promise<DashboardKpis> {
    const [produtos, lotes, pedidos] = await Promise.all([
      this.produtoRepo.listar(),
      this.loteRepo.listarPorSetor(setorId),
      this.pedidoRepo.listarPorSetor(setorId),
    ]);

    const estoque = await this.estoqueService.estoqueDoSetor(setorId, {}, hoje);

    return {
      totalProdutos: produtos.length,
      produtosCriticos: estoque.filter((p) => p.status === "critico").length,
      lotesVencendo30: contarLotesVencendo(lotes, hoje, 30),
      lotesVencendo60: contarLotesVencendo(lotes, hoje, 60),
      // "Pendentes" = com trabalho por fazer, mesmo critério da fila do
      // almoxarife (listarPendentes): pendente + em_processamento. Contar só
      // 'pendente' fazia o KPI divergir da fila assim que um item era expedido.
      pedidosPendentes: pedidos.filter(
        (p) => p.status === "pendente" || p.status === "em_processamento",
      ).length,
      demandaRepresada: await this.enriquecerDemandaRepresada(pedidos),
    };
  }

    /**
     * Retorna consumo mensal por setor destinatário para os últimos `meses` meses
     * contado a partir do setor fornecedor (`setorId`, ex.: HO).
     * O formato é adequado para gráficos de barras: { meses: string[]; setores: { setorId?|nome|valores[] }[] }
     */
    async consumoMensalSetorFornecedor(
      setorFornecedorId: number,
      meses: number = 6,
      hoje: Date = new Date(),
    ): Promise<{ meses: string[]; setores: { setorId: number | null; nome: string; valores: number[] }[] }> {
      // Gera rótulos de mês YYYY-MM (UTC) dos últimos `meses` meses, ordem cronológica
      const labels: string[] = [];
      const base = new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth(), 1));
      for (let i = meses - 1; i >= 0; i--) {
        const d = new Date(base);
        d.setUTCMonth(base.getUTCMonth() - i);
        const y = d.getUTCFullYear();
        const m = String(d.getUTCMonth() + 1).padStart(2, "0");
        labels.push(`${y}-${m}`);
      }

      // Séries DINÂMICAS: todos os setores cadastrados exceto o próprio
      // fornecedor. Uma célula nova (novo setor no banco) passa a aparecer no
      // gráfico automaticamente, sem mudança de código — antes a lista era
      // hardcoded por nome e uma célula nova simplesmente sumia do consumo.
      const setoresCadastrados = await this.setorRepo.listar();
      const setores = setoresCadastrados
        .filter((s) => s.id !== setorFornecedorId)
        .map((s) => ({
          setorId: s.id as number | null,
          nome: s.nome,
          valores: Array.from({ length: labels.length }).map(() => 0),
        }));

      // Saídas físicas do período, já filtradas por tipo e data no SQL — não
      // carrega o histórico inteiro para descartar em JS.
      const inicioJanela = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() - (meses - 1), 1));
      const movimentos = await this.movimentacaoRepo.listarPorSetorFiltrado(setorFornecedorId, {
        tipo: "saida",
        dataInicio: inicioJanela,
      });

      for (const mov of movimentos) {
        // Considera apenas saídas cuja ORIGEM física é o fornecedor (o filtro
        // do repo traz também movimentações em que ele é destino).
        if (mov.setorOrigemId !== setorFornecedorId) continue;

        const dt = new Date(mov.data);
        const label = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
        const idx = labels.indexOf(label);
        if (idx === -1) continue; // fora do intervalo desejado

        const destId = mov.setorDestinoId ?? null;
        const s = setores.find((ss) => ss.setorId === destId);
        // Saídas são gravadas com quantidade NEGATIVA (ver PedidoService); consumo é
        // o módulo. idx já validado (>=0) e valores tem o length de labels.
        if (s) s.valores[idx] = (s.valores[idx] ?? 0) + Math.abs(mov.quantidade);
      }

      return { meses: labels, setores };
    }

  /**
   * Retorna as últimas movimentações de um setor, opcionalmente filtradas por
   * tipo e por intervalo de datas (US-EP05 — log filtrável). `dataInicio`/`dataFim`
   * são inclusivos: dataFim é tratada como o fim do dia (até 23:59:59.999) para
   * que filtrar por um único dia traga as movimentações daquele dia.
   */
  async ultimasMovimentacoes(
    setorId: number,
    limite: number = 10,
    tipo?: TipoMovimentacao,
    periodo?: { dataInicio?: Date | undefined; dataFim?: Date | undefined },
  ): Promise<UltimaMovimentacao[]> {
    // Filtro, ordenação e limite descem para o SQL (a tabela de movimentações
    // cresce sem parar; carregar tudo para filtrar em JS não escala).
    // dataFim inclusiva até o fim do dia — resolvida aqui, o repo é literal.
    const fim = periodo?.dataFim
      ? new Date(periodo.dataFim.getTime() + 24 * 60 * 60 * 1000 - 1)
      : undefined;
    const filtradas = await this.movimentacaoRepo.listarPorSetorFiltrado(setorId, {
      ...(tipo !== undefined ? { tipo } : {}),
      ...(periodo?.dataInicio !== undefined ? { dataInicio: periodo.dataInicio } : {}),
      ...(fim !== undefined ? { dataFim: fim } : {}),
      limite,
    });

    // Nomes de produto/setor resolvidos com duas listagens (uma de cada),
    // não uma busca por linha (N+1).
    const [produtos, setoresCadastrados] = await Promise.all([
      this.produtoRepo.listar(),
      this.setorRepo.listar(),
    ]);
    const produtosMap = new Map(produtos.map((p) => [p.id, p.nome]));
    const setoresMap = new Map(setoresCadastrados.map((s) => [s.id, s.nome]));

    return filtradas.map((mov) => ({
      id: mov.id,
      tipo: mov.tipo,
      produtoNome: produtosMap.get(mov.produtoId) ?? `Produto #${mov.produtoId}`,
      quantidade: mov.quantidade,
      setorOrigemNome: setoresMap.get(mov.setorOrigemId) ?? `Setor #${mov.setorOrigemId}`,
      setorDestinoNome: mov.setorDestinoId ? setoresMap.get(mov.setorDestinoId) ?? `Setor #${mov.setorDestinoId}` : null,
      data: mov.data.toISOString(),
      retiradoPor: mov.retiradoPor ?? null,
    }));
  }

  private async enriquecerDemandaRepresada(
    pedidos: Awaited<ReturnType<IPedidoRepository["listarPorSetor"]>>,
  ): Promise<DemandaRepresadaItem[]> {
    const agrupado = new Map<
      number,
      { qtdSolicitadaTotal: number; pedidos: Set<string>; setoresOrigem: Set<number> }
    >();

    for (const pedido of pedidos) {
      for (const item of pedido.itens) {
        if (item.statusItem !== "aguardando_reposicao" || item.produtoId === null) continue;
        const produtoId = item.produtoId;
        const atual =
          agrupado.get(produtoId) ??
          { qtdSolicitadaTotal: 0, pedidos: new Set<string>(), setoresOrigem: new Set<number>() };
        atual.qtdSolicitadaTotal += item.qtdSolicitada;
        atual.pedidos.add(pedido.id);
        atual.setoresOrigem.add(pedido.setorOrigemId);
        agrupado.set(produtoId, atual);
      }
    }

    // Nomes de produto/setor resolvidos com uma listagem de cada — não uma
    // busca por produto represado (N+1).
    const [produtos, setoresCadastrados] = await Promise.all([
      this.produtoRepo.listar(),
      this.setorRepo.listar(),
    ]);
    const nomeProduto = new Map(produtos.map((p) => [p.id, p.nome]));
    const nomeSetor = new Map(setoresCadastrados.map((s) => [s.id, s.nome]));

    const resultado: DemandaRepresadaItem[] = [];
    for (const [produtoId, dados] of agrupado) {
      const setoresEnvolvidos = [...dados.setoresOrigem]
        .map((id) => nomeSetor.get(id) ?? `Setor #${id}`)
        .sort((a, b) => a.localeCompare(b, "pt-BR"));
      resultado.push({
        produtoId,
        nome: nomeProduto.get(produtoId) ?? `Produto #${produtoId}`,
        qtdSolicitadaTotal: dados.qtdSolicitadaTotal,
        numPedidos: dados.pedidos.size,
        setoresEnvolvidos,
      });
    }

    return resultado
      .sort((a, b) => b.qtdSolicitadaTotal - a.qtdSolicitadaTotal)
      .slice(0, TOP_DEMANDA_REPRESADA);
  }
}

/** Conta lotes ativos com 0 < dias para vencer <= limiteDias. */
export function contarLotesVencendo(lotes: Lote[], hoje: Date, limiteDias: number): number {
  return lotes.filter((l) => {
    if (!loteEhAtivo(l)) return false;
    const dias = diasParaVencer(l.validade, hoje);
    return dias > 0 && dias <= limiteDias;
  }).length;
}
