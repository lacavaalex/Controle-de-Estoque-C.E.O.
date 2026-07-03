// Erros tipados da aplicação — a ÚNICA fonte do mapeamento erro → status HTTP.
//
// Services e domínio lançam estes erros; o middleware central (app.ts) os
// converte em `{ mensagem }` com o status certo. Antes, cada controller tinha
// um try/catch próprio que mapeava QUALQUER Error para 400 e decidia 404 por
// substring da mensagem ("não encontrado") — frágil e espalhado em ~20 lugares.
//
// Um Error comum (bug, driver do banco, config faltando) NUNCA vira 4xx com a
// mensagem crua: cai no 500 genérico do middleware, com log no servidor.

export class ErroDeAplicacao extends Error {
  constructor(
    mensagem: string,
    readonly status: number,
  ) {
    super(mensagem);
    this.name = new.target.name;
  }
}

/** 400 — entrada inválida ou regra de negócio violada (RN*). */
export class ErroValidacao extends ErroDeAplicacao {
  constructor(mensagem: string) {
    super(mensagem, 400);
  }
}

/** 401 — credenciais inválidas ou sessão ausente/expirada. */
export class ErroNaoAutenticado extends ErroDeAplicacao {
  constructor(mensagem: string) {
    super(mensagem, 401);
  }
}

/** 403 — autenticado, mas sem permissão para a ação (RN11/RN12). */
export class ErroAcessoNegado extends ErroDeAplicacao {
  constructor(mensagem: string) {
    super(mensagem, 403);
  }
}

/** 404 — o recurso referenciado não existe. */
export class ErroNaoEncontrado extends ErroDeAplicacao {
  constructor(mensagem: string) {
    super(mensagem, 404);
  }
}

/** 409 — estado já decidido por outra ação (conflito de concorrência, não input ruim). */
export class ErroConflito extends ErroDeAplicacao {
  constructor(mensagem: string) {
    super(mensagem, 409);
  }
}
