import type { Request, Response } from "express";
import type { ProdutoService } from "../services/ProdutoService.js";

// Erros do service são tipados (erros.ts) e tratados no middleware do app.ts:
// ErroValidacao → 400, ErroNaoEncontrado → 404, Error comum → 500 genérico.
export class ProdutoController {
  constructor(private produtoService: ProdutoService) {}

  async cadastrar(req: Request, res: Response): Promise<Response> {
    const { nome, categoria, unidade, estoqueMinimo, estoqueMaximo, localizacao, fornecedor } =
      req.body ?? {};
    const produto = await this.produtoService.cadastrar({
      nome,
      categoria,
      unidade,
      estoqueMinimo,
      estoqueMaximo,
      localizacao,
      fornecedor,
    });
    return res.status(201).json({ produto });
  }

  async editar(req: Request, res: Response): Promise<Response> {
    const id = Number(req.params.id);
    const produto = await this.produtoService.editar(id, req.body ?? {});
    return res.status(200).json({ produto });
  }

  async remover(req: Request, res: Response): Promise<Response> {
    const id = Number(req.params.id);
    await this.produtoService.remover(id);
    return res.status(204).send();
  }
}
