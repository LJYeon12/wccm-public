// 보안 머리글(BR-SE-14)과 캐시 금지(BR-SE-05).
// 화면과 편집기의 CSP는 Caddy가 붙입니다(인프라 관리, rhwp 편집기 넣기 6절). 여기서는 API 응답만 다룹니다.
import helmet from '@fastify/helmet';
import fp from 'fastify-plugin';

export const securityPlugin = fp(
  async (app) => {
    await app.register(helmet, {
      // API는 JSON만 돌려주므로 모든 것을 막는 CSP를 둡니다.
      contentSecurityPolicy: {
        useDefaults: false,
        directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
      },
      crossOriginResourcePolicy: { policy: 'same-origin' },
      referrerPolicy: { policy: 'no-referrer' },
      // HTTPS는 Caddy가 맡습니다. 고객 도메인의 하위 도메인까지 묶는 includeSubDomains는 근거가 없어 넣지 않습니다.
      // 최종 HSTS 값은 배포 때 Caddy 설정과 함께 정합니다.
      strictTransportSecurity: { maxAge: 31_536_000, includeSubDomains: false },
    });
    app.addHook('onSend', async (req, reply) => {
      reply.header('Cache-Control', 'no-store');
      // 문의 번호를 모든 응답에 붙입니다(API 2절). 로그의 traceId와 같은 값입니다.
      reply.header('X-Wccm-Trace-Id', req.id);
    });
  },
  { name: 'security' },
);
