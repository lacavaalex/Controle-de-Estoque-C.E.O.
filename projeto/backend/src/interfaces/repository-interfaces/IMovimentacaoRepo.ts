import type { Movimentacao, NovaMovimentacao } from "../../entities/index.js";

// `id` (MOV-NNN) é gerado pelo repositório a partir da sequência; por isso o
// payload de criação omite o id.
export type NovaMovimentacaoSemId = Omit<NovaMovimentacao, "id">;

// Filtros do log de movimentações, aplicados NO BANCO (WHERE/ORDER/LIMIT):
// a tabela de movimentações é a que mais cresce no sistema, e carregar tudo
// para filtrar em JS não escala com novas células/anos de histórico.
export interface FiltrosMovimentacao {
  tipo?: Movimentacao["tipo"];
  // Intervalo inclusivo sobre `data` (o chamador resolve semânticas como
  // "dataFim até o fim do dia" antes de chegar aqui).
  dataInicio?: Date;
  dataFim?: Date;
  limite?: number;
}

export interface IMovimentacaoRepository {
  // Cria uma movimentação, gerando o id MOV-NNN.
  registrar(mov: NovaMovimentacaoSemId): Promise<Movimentacao>;
  buscarPorId(id: string): Promise<Movimentacao | null>;
  listarPorLote(loteId: number): Promise<Movimentacao[]>;
  listarPorSetor(setorId: number): Promise<Movimentacao[]>;
  // Movimentações do setor (origem ou destino), filtradas e ordenadas por data
  // descendente no próprio SQL.
  listarPorSetorFiltrado(setorId: number, filtros: FiltrosMovimentacao): Promise<Movimentacao[]>;
}
