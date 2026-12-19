import { readFileSync } from 'node:fs';
import { Router } from 'express';

let cachedSpec: Buffer | undefined;

function readSpec(): Buffer {
  if (cachedSpec === undefined) {
    cachedSpec = readFileSync(new URL('../../openapi.json', import.meta.url));
  }
  return cachedSpec;
}

export function createDocsRouter(): Router {
  const router = Router();

  router.get('/docs', (_req, res) => {
    res.status(200).type('application/json').send(readSpec());
  });

  return router;
}
