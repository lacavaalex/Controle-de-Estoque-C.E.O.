import type { Request, Response } from "express";
import type { IUsuarioRepository } from "../interfaces/repository-interfaces/IUsuarioRepo.js";
import { randomBytes } from "crypto";
import bcrypt from "bcrypt";
import { ErroAcessoNegado, ErroNaoEncontrado, ErroValidacao } from "../erros.js";

// Erros tipados (erros.ts) são convertidos em resposta HTTP no middleware do
// app.ts; falhas do repositório (Error comum) viram 500 genérico.
export class UsuarioController {
  constructor(private usuarioRepo: IUsuarioRepository) {}

  // US-EP01-07 — Lista usuários do escopo do gestor
  async listar(req: Request, res: Response): Promise<Response> {
    const id = req.identidade!;
    const todos = await this.usuarioRepo.listar();

    // Gestor HO vê todos; gestor de outro setor vê só o seu setor
    const usuarios =
      id.setorTipo === "almoxarifado"
        ? todos
        : todos.filter((u) => u.setorId === id.setorId);

    // Nunca expõe senhaHash
    const seguros = usuarios.map(({ senhaHash, ...u }) => u);
    return res.status(200).json({ usuarios: seguros });
  }

  // US-EP01-07 — Desativa usuário (ativo = false)
  async desativar(req: Request, res: Response): Promise<Response> {
    const id = req.identidade!;
    const alvoId = Number(req.params.id);

    const alvo = await this.usuarioRepo.buscarPorId(alvoId);
    if (!alvo) throw new ErroNaoEncontrado("Usuário não encontrado.");

    // Gestor só pode desativar usuários do seu escopo
    if (id.setorTipo !== "almoxarifado" && alvo.setorId !== id.setorId) {
      throw new ErroAcessoNegado("Sem permissão para desativar este usuário.");
    }

    // Não pode desativar a si mesmo
    if (alvo.id === id.usuarioId) {
      throw new ErroValidacao("Você não pode desativar sua própria conta.");
    }

    await this.usuarioRepo.atualizar(alvoId, { ativo: false });
    return res.status(200).json({ mensagem: "Usuário desativado com sucesso." });
  }

  // US-EP01-07 — Reseta senha e força troca no próximo login
  async resetarSenha(req: Request, res: Response): Promise<Response> {
    const id = req.identidade!;
    const alvoId = Number(req.params.id);

    const alvo = await this.usuarioRepo.buscarPorId(alvoId);
    if (!alvo) throw new ErroNaoEncontrado("Usuário não encontrado.");

    // Gestor só pode resetar usuários do seu escopo
    if (id.setorTipo !== "almoxarifado" && alvo.setorId !== id.setorId) {
      throw new ErroAcessoNegado("Sem permissão para resetar a senha deste usuário.");
    }

    // Gera senha provisória legível (ex: "Ceo@Ab3x")
    const senhaProvisoria = "Ceo@" + randomBytes(3).toString("hex");
    const senhaHash = await bcrypt.hash(senhaProvisoria, 10);

    await this.usuarioRepo.atualizar(alvoId, { senhaHash, trocarSenha: true });

    return res.status(200).json({
      mensagem: "Senha resetada com sucesso.",
      senhaProvisoria, // enviada uma única vez; front deve exibir ao gestor
    });
  }
}
