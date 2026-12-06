// 요청 검사기(Ajv) 설정. 7.4.2 검토 R3의 처리입니다(2026-11-11 사용자 결정).
// querystring과 params는 주소에 글자로만 오므로 숫자와 참·거짓으로 바꿔 받습니다(예: ?page=2).
// JSON 본문과 머리글은 바꾸지 않습니다. 화면이 숫자 대신 "2"를 보내는 실수를 서버가 조용히 넘기지 않게 합니다.
import AjvCompiler from '@fastify/ajv-compiler';
import type { FastifySchema, FastifyServerOptions } from 'fastify';

// 모르는 필드는 지우지 않고 거절하고(BR-ST-05), 첫 오류에서 멈춥니다.
// format: 'uuid' 같은 형식 검사(BR-ST-09)는 @fastify/ajv-compiler에 들어 있는 ajv-formats가 맡습니다.
const BASE = { removeAdditional: false, allErrors: false } as const;

const COERCED_PARTS = new Set(['querystring', 'params']);

interface RouteDefinition {
  schema: FastifySchema;
  method: string;
  url: string;
  httpPart?: string;
}

type ValidatorCompiler = (route: RouteDefinition) => unknown;

/**
 * @fastify/ajv-compiler의 타입 선언은 돌려받는 함수가 스키마를 받는다고 적었지만,
 * 실제로는 Fastify가 넘기는 경로 정의({ schema, method, url, httpPart })를 받습니다(buildValidatorFunction).
 */
type BuildCompiler = (
  externalSchemas: unknown,
  options: { customOptions: Record<string, unknown> },
) => ValidatorCompiler;

export function schemaController(): NonNullable<FastifyServerOptions['schemaController']> {
  const build = AjvCompiler() as unknown as BuildCompiler;
  return {
    compilersFactory: {
      buildValidator(externalSchemas: unknown) {
        const strict = build(externalSchemas, { customOptions: { ...BASE, coerceTypes: false } });
        const coercing = build(externalSchemas, { customOptions: { ...BASE, coerceTypes: true } });
        return (route: RouteDefinition) =>
          (COERCED_PARTS.has(route.httpPart ?? '') ? coercing : strict)(route);
      },
    },
  } as NonNullable<FastifyServerOptions['schemaController']>;
}
