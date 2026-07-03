import type { Request, Response } from "express";
import type { AuthService } from "../services/AuthService.js";
import { ErroNaoAutenticado } from "../erros.js";

// Sem try/catch: o service lança erros tipados (erros.ts) e o middleware
// central do app.ts os converte em status + { mensagem }. Um Error comum
// (banco fora, bug) vira 500 genérico — nunca 4xx com mensagem crua.
export class AuthController {
  constructor(private authService: AuthService) {}

  async login(req: Request, res: Response): Promise<Response> {
    const { email, senha } = req.body ?? {};
    const resultado = await this.authService.login({ email, senha });
    return res.status(200).json(resultado);
  }

  // Logout: com JWT stateless, o cliente descarta o token. Endpoint existe para
  // simetria e para futura denylist (ADR-0005).
  async logout(_req: Request, res: Response): Promise<Response> {
    return res.status(200).json({ mensagem: "Logout efetuado. Descarte o token no cliente." });
  }

  // Dados do usuário autenticado (a partir da Identidade do middleware).
  async eu(req: Request, res: Response): Promise<Response> {
    if (!req.identidade) throw new ErroNaoAutenticado("Não autenticado");
    return res.status(200).json({ identidade: req.identidade });
  }

  // Provisionamento de usuário por gestor (criação — sem cadastro público).
  async provisionar(req: Request, res: Response): Promise<Response> {
    if (!req.identidade) throw new ErroNaoAutenticado("Não autenticado");
    const { nome, email, cargo, perfil, setorId, senhaProvisoria } = req.body ?? {};
    const usuario = await this.authService.provisionarUsuario(req.identidade, {
      nome,
      email,
      cargo,
      perfil,
      setorId,
      senhaProvisoria,
    });
    return res.status(201).json({ mensagem: "Usuário provisionado com sucesso", usuario });
  }

  // Atualiza a senha do próprio usuário (PATCH /eu/senha)
  async mudarSenha(req: Request, res: Response): Promise<Response> {
    if (!req.identidade) throw new ErroNaoAutenticado("Não autenticado");
    const { novaSenha } = req.body ?? {};
    await this.authService.atualizarSenha(req.identidade, novaSenha);
    return res.status(200).json({ mensagem: "Senha atualizada com sucesso!" });
  }
}
