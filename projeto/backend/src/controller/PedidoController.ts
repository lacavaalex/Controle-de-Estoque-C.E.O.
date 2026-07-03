import type { Request, Response } from "express";
import type { PedidoService, DadosNovoPedido } from "../services/PedidoService.js";
import { podeVerSetor, podeProcessarPedidos } from "../auth/rbac.js";
import { ErroAcessoNegado, ErroNaoEncontrado } from "../erros.js";

// Erros do service são tipados (erros.ts) e tratados no middleware do app.ts:
// ErroValidacao → 400, ErroNaoEncontrado → 404, ErroConflito → 409,
// Error comum → 500 genérico.
export class PedidoController {
  constructor(private pedidoService: PedidoService) {}

  // POST /pedidos — cria um pedido (solicitante/gestor do setor de origem).
  // O solicitante autenticado é a fonte da verdade de solicitanteId/origem.
  async criar(req: Request, res: Response): Promise<Response> {
    const id = req.identidade!;
    const { setorDestinoId, justificativa, itens } = req.body ?? {};
    const dados: DadosNovoPedido = {
      // origem e solicitante derivam da identidade (não confiar no corpo).
      setorOrigemId: Number(req.body?.setorOrigemId ?? id.setorId),
      setorDestinoId: Number(setorDestinoId),
      solicitanteId: id.usuarioId,
      justificativa,
      itens,
    };
    const pedido = await this.pedidoService.criar(dados);
    return res.status(201).json({ pedido });
  }

  // GET /pedidos/:id — detalha um pedido com seus itens.
  async detalhar(req: Request, res: Response): Promise<Response> {
    const id = req.identidade!;
    const pedido = await this.pedidoService.buscarPorId(req.params.id as string);
    if (pedido === null) throw new ErroNaoEncontrado("Pedido não encontrado");
    // RN12 — escopo de setor: só HO (global) ou quem participa do pedido
    // (setor de origem OU destino) pode vê-lo.
    if (!podeVerSetor(id, pedido.setorOrigemId) && !podeVerSetor(id, pedido.setorDestinoId)) {
      throw new ErroAcessoNegado("Acesso negado para o seu perfil/setor");
    }
    return res.status(200).json({ pedido });
  }

  // GET /setores/:setorId/pedidos — lista pedidos do setor (origem ou destino).
  async listarPorSetor(req: Request, res: Response): Promise<Response> {
    const setorId = Number(req.params.setorId);
    const pedidos = await this.pedidoService.listarPorSetor(setorId);
    return res.status(200).json({ pedidos });
  }

  // GET /pedidos/pendentes — fila do almoxarife (CEO-251): pedidos com itens
  // por processar, de todos os setores, FIFO. Acesso restrito na rota (RN11).
  async filaPendentes(_req: Request, res: Response): Promise<Response> {
    const pedidos = await this.pedidoService.listarFilaPendentes();
    return res.status(200).json({ pedidos });
  }

  // POST /pedidos/:id/itens/:itemId/expedir — processa um item (almoxarife/gestor HO).
  // Corpo: { retiradoPor } — nome de quem retira fisicamente (CEO-267 / RF05.5).
  async expedir(req: Request, res: Response): Promise<Response> {
    const id = req.identidade!;
    const resultado = await this.pedidoService.expedir(
      req.params.id as string,
      Number(req.params.itemId),
      id.usuarioId,
      String(req.body?.retiradoPor ?? ""),
    );
    return res.status(200).json(resultado);
  }

  async listar(req: Request, res: Response): Promise<Response> {
    const id = req.identidade!;
    // ?status= — as abas da página Pedidos mandam este filtro desde o CEO-247,
    // mas ele era ignorado aqui (as abas não filtravam nada).
    const status = typeof req.query.status === "string" ? req.query.status : undefined;
    let pedidos;
    if (podeProcessarPedidos(id)) {
      pedidos = await this.pedidoService.listarTodos();
    } else {
      pedidos = await this.pedidoService.listarPorSetor(id.setorId);
    }
    if (status) {
      pedidos = pedidos.filter((p) => p.status === status);
    }
    return res.status(200).json({ pedidos });
  }
}
