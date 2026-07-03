import express from "express";
import { router } from "./routes/routes.js";
import { ErroDeAplicacao } from "./erros.js";

// Monta o app Express (rotas + middlewares) SEM abrir porta. Separado de
// server.ts para que os testes de HTTP (supertest) exercitem o app real sem
// subir um listener — e para o server.ts ter um único ponto de boot.
export function criarApp() {
  const app = express();

  // Dev (WSL + browser no Windows): permite o front chamar :3000 direto quando o
  // proxy do Vite falha. Em produção o proxy reverso / mesma origem cobre isso.
  if (process.env.NODE_ENV !== "production") {
    app.use((req, res, next) => {
      const origin = req.headers.origin;
      if (origin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
        res.setHeader("Access-Control-Allow-Origin", origin);
        res.setHeader("Vary", "Origin");
        res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
        res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,PUT,DELETE,OPTIONS");
      }
      if (req.method === "OPTIONS") {
        res.status(204).end();
        return;
      }
      next();
    });
  }

  app.use(express.json());
  app.use(router);

  // Tratador central de erros (erros.ts). O Express 5 encaminha para cá a
  // rejeição de qualquer handler async — os controllers não têm try/catch.
  app.use(
    (err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      if (res.headersSent) return;

      // Erro tipado da aplicação: mensagem segura para o cliente + status próprio.
      if (err instanceof ErroDeAplicacao) {
        res.status(err.status).json({ mensagem: err.message });
        return;
      }

      // Corpo JSON malformado (express.json) é culpa do cliente, não do servidor.
      if (err instanceof SyntaxError && "type" in err && err.type === "entity.parse.failed") {
        res.status(400).json({ mensagem: "JSON do corpo da requisição é inválido" });
        return;
      }

      // Qualquer outro Error (bug, driver do banco, config) NUNCA vaza a mensagem
      // crua para o cliente: log no servidor, 500 genérico na resposta.
      console.error("[api] Erro não tratado:", err);
      res.status(500).json({ error: "Erro interno do servidor" });
    },
  );

  return app;
}
