import { randomInt, randomUUID } from 'node:crypto';
import type { paths } from '@wccm/shared';
import {
  demoAdmin,
  demoCases,
  demoCommonValues,
  demoDate,
  demoNamesake,
  demoStaff,
} from './demo-data.js';
import { demoFieldRef, readDemoForms, writeDemoDocument } from './demo-hwp.js';
import { DemoError } from './demo-target.js';

export type DemoSession = 'admin' | 'staff';

export interface DemoRequest {
  action: string;
  path: string;
  method?: 'GET' | 'POST' | 'PUT';
  session?: DemoSession;
  status?: number;
  save?: boolean;
  body?: object;
}

interface SeedOptions {
  request: (request: DemoRequest) => Promise<unknown>;
  readCode: () => string | undefined;
  password: string;
  reserveStorage: () => Promise<void>;
}

type Progress =
  paths['/api/v1/cases/{caseId}/progress']['get']['responses'][200]['content']['application/json'];
type FormSettings =
  paths['/api/v1/forms/{formId}/settings']['get']['responses'][200]['content']['application/json'];
type DocumentJob =
  paths['/api/v1/document-jobs/{jobId}']['get']['responses'][200]['content']['application/json'];
type WrittenDocuments =
  paths['/api/v1/cases/{caseId}/documents']['get']['responses'][200]['content']['application/json'];

function multipart(meta: object, filename: string, bytes: Uint8Array): FormData {
  const body = new FormData();
  body.set('meta', JSON.stringify(meta));
  body.set('file', new Blob([Uint8Array.from(bytes)]), filename);
  return body;
}

const demoText = '시연';

export async function seedDemo({ request, readCode, password, reserveStorage }: SeedOptions) {
  const setup = (await request({ action: 'A1', path: '/setup' })) as { installed: boolean };
  if (setup.installed !== false)
    throw new DemoError('이미 최초 설정을 마친 DB입니다. 빈 시연 DB에서 실행하세요.');

  // 환자·계정을 만들기 전에 양식 여덟 개를 모두 열고, 작성할 파일을 준비합니다.
  const templates = (await readDemoForms()).map((item) => ({
    ...item,
    id: randomUUID(),
    filled: writeDemoDocument(
      item.form,
      item.blank,
      item.form.sourceKey ? demoCases[1].patient.name : demoText,
    ),
  }));

  await reserveStorage();
  await request({
    action: 'A2',
    path: '/setup',
    status: 201,
    body: { id: randomUUID(), name: demoAdmin, password, passwordConfirm: password },
  });
  await request({
    action: 'A9',
    path: '/me/recovery-email/code',
    save: true,
    body: { email: 'demo-admin@example.test' },
  });
  const code = readCode();
  if (!code) throw new DemoError('시연 관리자 인증번호를 받지 못했습니다.');
  await request({ action: 'A10', path: '/me/recovery-email/verify', save: true, body: { code } });

  const initialPassword = String((Number(password) + randomInt(1, 10_000)) % 10_000).padStart(
    4,
    '0',
  );
  const staffNames = [demoStaff, demoNamesake, demoNamesake];
  for (const [index, name] of staffNames.entries()) {
    const staff = (await request({
      action: 'A15',
      path: '/staff-accounts',
      status: 201,
      save: true,
      body: { id: randomUUID(), name, initialPassword, initialPasswordConfirm: initialPassword },
    })) as { loginName: string };
    if (index === 0) {
      await request({
        action: 'A3',
        path: '/auth/login',
        session: 'staff',
        body: { loginName: staff.loginName, password: initialPassword },
      });
      await request({
        action: 'A6',
        path: '/me/initial-password',
        session: 'staff',
        save: true,
        body: { newPassword: password, newPasswordConfirm: password },
      });
    }
  }

  const caseIds: string[] = [];
  for (const { patient, name, diagnoses } of demoCases) {
    const patientId = randomUUID();
    const caseId = randomUUID();
    await request({
      action: 'B5',
      path: '/patients',
      session: 'staff',
      status: 201,
      save: true,
      body: { id: patientId, ...patient },
    });
    await request({
      action: 'B10',
      path: '/cases',
      session: 'staff',
      status: 201,
      save: true,
      body: {
        id: caseId,
        patientId,
        name,
        diagnoses: diagnoses.map((text) => ({ major: null, sub: null, text })),
      },
    });
    caseIds.push(caseId);
  }
  const progressPath = `/cases/${caseIds[0]}/progress`;
  const progress = (await request({
    action: 'B14',
    path: progressPath,
    session: 'staff',
  })) as Progress;
  const finishedStages: ReadonlySet<Progress['stages'][number]['code']> = new Set([
    'planned_documents',
    'claimed_special_exam',
    'claimed_committee',
  ]);
  await request({
    action: 'B15',
    path: progressPath,
    method: 'PUT',
    session: 'staff',
    save: true,
    body: {
      version: progress.version,
      stages: progress.stages.map(({ code }) => ({
        code,
        isDone: finishedStages.has(code),
        doneDate: finishedStages.has(code) ? demoDate : null,
        assigneeId: null,
        note: null,
      })),
    },
  });

  const common = (await request({ action: 'C1', path: '/common-items' })) as { version: number };
  const commonItems = demoCommonValues.map((item) => ({ ...item, id: randomUUID() }));
  await request({
    action: 'C2',
    path: '/common-items',
    method: 'PUT',
    save: true,
    body: { version: common.version, items: commonItems.map(({ id, name }) => ({ id, name })) },
  });

  for (const { form, id, filename, blank } of templates) {
    const { groupCode, name } = form;
    await request({
      action: 'C5',
      path: '/forms',
      status: 201,
      save: true,
      body: multipart({ id, groupCode, name, editionLabel: '시연용' }, filename, blank),
    });
    const settings = `/forms/${id}/settings`;
    const getBasis = async () =>
      ((await request({ action: 'C10', path: settings })) as FormSettings).basis;
    await request({
      action: 'C11',
      path: settings,
      method: 'PUT',
      save: true,
      body: {
        basis: await getBasis(),
        fields: [
          {
            fieldRef: demoFieldRef(form),
            label: form.sourceKey ? '환자 이름' : '시연 값',
            pageNo: 1,
            sortOrder: 0,
            mode: form.sourceKey ? 'value' : 'fixed',
            sourceKey: form.sourceKey ?? null,
            commonItemId: null,
            fixedText: form.sourceKey ? null : demoText,
            defaultChecked: null,
          },
        ],
      },
    });
    // 직원의 작성 흐름을 열기 위한 시연용 기록입니다.
    await request({
      action: 'C12',
      path: `${settings}/checks`,
      save: true,
      body: { basis: await getBasis(), kinds: ['preview', 'hwp', 'pdf', 'print'] },
    });
    const applied = (await request({
      action: 'C14',
      path: `${settings}/apply`,
      save: true,
      body: { basis: await getBasis() },
    })) as { status: string };
    if (applied.status !== 'active') throw new DemoError(`${name} 양식을 적용하지 못했습니다.`);
  }

  const casePath = `/cases/${caseIds[1]}`;
  const jobId = randomUUID();
  await request({
    action: 'C16',
    path: `${casePath}/document-jobs`,
    session: 'staff',
    status: 201,
    save: true,
    body: { id: jobId, formIds: templates.map(({ id }) => id) },
  });
  const job = (await request({
    action: 'C17',
    path: `/document-jobs/${jobId}`,
    session: 'staff',
  })) as DocumentJob;
  const values = new Map<string, string>(commonItems.map(({ id, value }) => [id, value]));
  const commonValues = job.commonItems.map(({ id }) => ({
    commonItemId: id,
    value: values.get(id) ?? '',
  }));
  const documentIds = new Set<string>();
  for (const { form, id: formId, filename, filled } of templates) {
    const id = randomUUID();
    await request({
      action: 'C24',
      path: `${casePath}/documents`,
      session: 'staff',
      status: 201,
      save: true,
      body: multipart(
        {
          id,
          formId,
          jobId,
          name: `시연 ${form.name}`,
          authorValue: demoStaff,
          writeDate: demoDate,
          commonValues,
        },
        filename,
        filled,
      ),
    });
    documentIds.add(id);
  }
  const documents = (await request({
    action: 'C20',
    path: `${casePath}/documents`,
    session: 'staff',
  })) as WrittenDocuments;
  if (
    documents.items.length !== documentIds.size ||
    documents.items.some(({ id }) => !documentIds.has(id))
  ) {
    throw new DemoError('저장한 시연 문서가 목록에 모두 보이지 않습니다.');
  }
  await request({
    action: 'A4',
    path: '/auth/logout',
    method: 'POST',
    status: 204,
    session: 'staff',
  });
  await request({ action: 'A4', path: '/auth/logout', method: 'POST', status: 204 });

  return {
    accounts: 1 + staffNames.length,
    patients: demoCases.length,
    cases: caseIds.length,
    items: commonItems.length,
    forms: templates.length,
    documents: documents.items.length,
  };
}
