import type { Request, Response } from "express";
import type { RascunhoService, DadosAprovacao } from "../services/RascunhoService.js";
import { ErroValidacao } from "../erros.js";

// Erros do service são tipados (erros.ts) e tratados no middleware do app.ts:
// ErroValidacao → 400, ErroNaoEncontrado → 404, ErroConflito → 409 (rascunho
// já decidido por outro operador). Erros do driver Postgres (Error com `code`)
// não são tipados e caem no 500 genérico — a mensagem crua, que expõe nomes de
// constraint/tabela, fica só no log do servidor.
export class RascunhoController {
  constructor(private rascunhoService: RascunhoService) {}

  // POST /rascunhos — chamado pelo agente (Bearer AGENTE_TOKEN; auth de serviço
  // no middleware da rota). Idempotente: 201 se gravou agora, 200 se o
  // messageId já existia (não é erro — inbox pattern, ADR-0004).
  async receber(req: Request, res: Response): Promise<Response> {
    const { messageId, emailCru, remetenteEmail, remetenteNome, jsonExtraido, confiancaGeral, temAnexo } =
      req.body ?? {};
    const { rascunho, criado } = await this.rascunhoService.registrar({
      messageId,
      emailCru,
      remetenteEmail,
      remetenteNome,
      jsonExtraido,
      confiancaGeral,
      temAnexo,
    });
    return res.status(criado ? 201 : 200).json({ rascunho, criado });
  }

  // Triagem (CEO-276) — almoxarife/gestor HO (RBAC na rota)

  // GET /rascunhos?status=pendente — fila da triagem.
  async listar(req: Request, res: Response): Promise<Response> {
    // No MVP só a fila pendente é exposta; o filtro fica explícito na query.
    const status = (req.query.status as string) ?? "pendente";
    if (status !== "pendente") {
      throw new ErroValidacao("Filtro suportado: status=pendente");
    }
    const rascunhos = await this.rascunhoService.listarPendentes();
    return res.status(200).json({ rascunhos });
  }

  // POST /rascunhos/:id/aprovar — promove o rascunho a pedido (em transação).
  async aprovar(req: Request, res: Response): Promise<Response> {
    const id = Number(req.params.id);
    // Sem este guard, um :id não-numérico vira NaN e chega ao Postgres como
    // parâmetro int4 inválido (erro cru), e "1e3" viraria 1000 silenciosamente.
    if (!Number.isInteger(id)) {
      throw new ErroValidacao("id do rascunho inválido");
    }
    const { setorOrigemId, setorDestinoId, justificativa, itens } = req.body ?? {};
    const dados: DadosAprovacao = {
      setorOrigemId: Number(setorOrigemId),
      setorDestinoId: Number(setorDestinoId),
      justificativa,
      itens,
    };
    const pedido = await this.rascunhoService.promover(id, dados);
    return res.status(201).json({ pedido });
  }

  // POST /rascunhos/:id/descartar — marca descartado (spam/duplicado/não-pedido).
  async descartar(req: Request, res: Response): Promise<Response> {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      throw new ErroValidacao("id do rascunho inválido");
    }
    await this.rascunhoService.descartar(id);
    return res.status(204).send();
  }
}
