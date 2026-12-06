import { Type } from 'typebox';
import type { AppInstance } from '../../app.js';
import { isDatabaseHealthy } from './service.js';

const Healthy = Type.Object({ status: Type.Literal('ok') }, { additionalProperties: false });
const Unhealthy = Type.Object({ status: Type.Literal('error') }, { additionalProperties: false });

export function healthRoutes(app: AppInstance): void {
  app.get(
    '/health',
    {
      config: { public: true, allowNoAppVersion: true },
      schema: { response: { 200: Healthy, 503: Unhealthy } },
    },
    async (_request, reply) => {
      if (await isDatabaseHealthy(app)) return reply.code(200).send({ status: 'ok' });
      return reply.code(503).send({ status: 'error' });
    },
  );
}
