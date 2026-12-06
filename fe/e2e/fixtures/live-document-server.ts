import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Readable } from 'node:stream';
import { buildApp, type AppInstance } from '../../../be/src/app';
import type { ChromiumPdfRenderer } from '../../../be/src/lib/chromium-pdf';
import { localStorage } from '../../../be/src/lib/local-storage';
import { objectStorageTimeout } from '../../../be/src/lib/object-storage';
import { inspectFormFile } from '../../../be/src/modules/forms/inspect-file';
import { createPrisma } from '../../../be/src/plugins/db';
import { CaseSeeds } from '../../../be/test/helpers/cases';
import { testDatabaseUrl } from '../../../be/test/helpers/db';
import { Fixtures, TEST_MIN_APP_VERSION, testEnv } from '../../../be/test/helpers/fixtures';

const formIds = ['02-certificate', '03-medical-care', '04-special-medical'];
const names = ['첫 시험 출력', '둘째 시험 출력', '셋째 시험 출력'];

async function readForms(allGroups: boolean) {
  const root = resolve(import.meta.dirname, '../../../docs/forms');
  const folders = allGroups
    ? readdirSync(root)
        .filter((name) => /^0[1-8]-/.test(name))
        .sort()
    : formIds;
  return await Promise.all(
    folders.map(async (folder, index) => {
      const directory = resolve(root, folder);
      const candidates = readdirSync(directory).filter((name) => name.endsWith('.hwp'));
      const fileName = candidates.find((name) => name.startsWith('기준-')) ?? candidates[0];
      if (!fileName) throw new Error('시험에 쓸 빈 HWP가 없습니다.');
      const path = resolve(directory, fileName);
      const bytes = readFileSync(path);
      const groupCode = Number(folder.slice(0, 2));
      return {
        id: randomUUID(),
        formName: '시험 출력 양식 ' + (allGroups ? groupCode : index + 1),
        name: allGroups ? '시험 출력 묶음 ' + groupCode : names[index]!,
        groupCode: allGroups ? groupCode : 3,
        path,
        bytes,
        pageCount: (await inspectFormFile(path)).pageCount,
      };
    }),
  );
}

export async function startOutputServer({
  render,
  origin,
  password,
  patientName,
  minAppVersion = TEST_MIN_APP_VERSION,
  role = 'staff',
  withSetupDraft = false,
  localOutputDir,
  port = 3000,
}: {
  render: ChromiumPdfRenderer;
  origin: string;
  password: string;
  patientName?: string;
  minAppVersion?: string;
  role?: 'staff' | 'admin';
  withSetupDraft?: boolean;
  /** 주면 로컬 저장소로 8개 기준 양식을 쓰고, 생략하면 기존 3개 양식 시험을 준비합니다. */
  localOutputDir?: string;
  port?: number;
}) {
  const envPath = resolve(import.meta.dirname, '../../../be/.env');
  if (existsSync(envPath)) process.loadEnvFile(envPath);
  const databaseUrl = testDatabaseUrl();
  const db = createPrisma(databaseUrl);
  const fixture = new Fixtures();
  let connected = false;
  let seededForms = false;
  let createdDateItem: string | undefined;
  let createdCommonItemList = false;
  let app: AppInstance | undefined;
  const seeds = new CaseSeeds(db, () => app!);
  const stored = new Map<string, Buffer>();
  const templates = new Map<string, Buffer>();
  const storage = localOutputDir ? localStorage(localOutputDir) : undefined;

  async function close() {
    try {
      if (app) {
        const closing = app.close();
        app.server.closeAllConnections();
        await closing;
      }
      if (seededForms) {
        // 적용 판 보호 트리거 때문에 행 단위 삭제는 막힙니다. 시작할 때 양식 표가 비었는지 확인했습니다.
        await fixture.q('TRUNCATE form_fields, form_revisions, forms CASCADE');
      }
      if (connected) await seeds.cleanup();
      if (createdDateItem) await db.commonItem.delete({ where: { id: createdDateItem } });
      if (createdCommonItemList) await db.commonItemList.delete({ where: { id: 1 } });
    } finally {
      try {
        if (connected) await fixture.cleanup();
      } finally {
        await db.$disconnect();
      }
    }
  }

  try {
    if (await db.form.count()) throw new Error('시험 DB의 양식 표가 비어 있어야 합니다.');
    const forms = await readForms(storage !== undefined);
    await fixture.connect();
    connected = true;
    await fixture.ensureInstalled();
    const employee = await fixture.account({ password, role });
    const created = new Date();
    const audit = {
      createdBy: employee.id,
      lastSavedBy: employee.id,
      lastSavedByName: employee.loginName,
      lastSavedAt: created,
    };
    app = await buildApp({
      env: { ...testEnv(), APP_ORIGIN: origin, MIN_APP_VERSION: minAppVersion },
      prisma: db,
      formStorage: storage?.formStorage ?? {
        get(key) {
          const bytes = templates.get(key);
          return bytes ? Promise.resolve(bytes) : Promise.reject(new Error('시험 양식 없음'));
        },
        async put() {},
        async remove() {},
      },
      documentStorage: storage?.documentStorage ?? {
        get(key) {
          const bytes = stored.get(key);
          return bytes
            ? Promise.resolve(Readable.from([bytes]))
            : Promise.reject(new Error('시험 문서 없음'));
        },
        async put({ key, body }) {
          stored.set(key, Buffer.concat((await body.toArray()) as Buffer[]));
        },
        remove(key) {
          stored.delete(key);
          return Promise.resolve();
        },
      },
      documentDiskCopy: storage?.documentDiskCopy ?? {
        async put(_key, body) {
          await body.toArray();
        },
      },
      pdfRenderer: render,
    });
    const baseUrl = await app.listen({ host: '127.0.0.1', port });
    const patientId = await seeds.patient(employee.id, patientName);
    const incident = await db.case.create({
      data: {
        ...audit,
        patientId,
        assigneeId: employee.id,
        name: '시험 출력 사건',
        status: 'in_progress',
        lastChangedAt: created,
      },
    });
    if (!(await db.commonItemList.findUnique({ where: { id: 1 } }))) {
      await db.commonItemList.create({ data: { ...audit, id: 1 } });
      createdCommonItemList = true;
    }
    const dateItem = await db.commonItem.findFirst({ where: { kind: 'date' } });
    if (!dateItem) {
      const item = await db.commonItem.create({
        data: { ...audit, name: '작성 날짜', kind: 'date', sortOrder: 0 },
      });
      createdDateItem = item.id;
    }
    seededForms = true;
    for (const form of forms) {
      const fileKey = 'forms/' + form.id;
      if (storage)
        await storage.formStorage.put(
          {
            key: fileKey,
            path: form.path,
            size: form.bytes.length,
            contentType: 'application/x-hwp',
          },
          objectStorageTimeout(),
        );
      else templates.set(fileKey, form.bytes);
      await db.form.create({
        data: {
          ...audit,
          id: form.id,
          name: form.formName,
          groupCode: form.groupCode,
          editionLabel: '시험 판',
          fileFormat: 'hwp',
          fileKey,
          fileSize: form.bytes.length,
          fileSha256: createHash('sha256').update(form.bytes).digest(),
          pageCount: form.pageCount,
        },
      });
      const revision = await db.formRevision.create({
        data: {
          ...audit,
          formId: form.id,
          revisionNo: 1,
          checkPreviewAt: created,
          checkHwpAt: created,
          checkPdfAt: created,
          checkPrintAt: created,
        },
      });
      await db.formRevision.update({
        where: { id: revision.id },
        data: { appliedAt: created, appliedBy: employee.id },
      });
      await db.form.update({ where: { id: form.id }, data: { appliedRevisionId: revision.id } });
    }

    if (withSetupDraft) {
      const formId = forms[0]!.id;
      const draft = await db.formRevision.create({ data: { ...audit, formId, revisionNo: 2 } });
      await db.form.update({ where: { id: formId }, data: { draftRevisionId: draft.id } });
    }

    return { baseUrl, forms, caseId: incident.id, patientId, loginName: employee.loginName, close };
  } catch (error) {
    await close();
    throw error;
  }
}
