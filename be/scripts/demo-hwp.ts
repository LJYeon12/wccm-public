import { readFile, readdir } from 'node:fs/promises';
import init, { HwpDocument } from '@rhwp/core';
import { formatFieldRef } from '@wccm/shared';
import { demoForms, type DemoForm } from './demo-data.js';
import { DemoError } from './demo-target.js';

export function demoFieldRef({
  cell: [paragraphIndex, controlIndex, cellIndex],
}: DemoForm): string {
  return formatFieldRef({
    sectionIndex: 0,
    paragraphIndex,
    cells: [{ controlIndex, cellIndex, cellParaIndex: 0 }],
  });
}

export async function readDemoForms() {
  const module_or_path = await readFile(new URL('rhwp_bg.wasm', import.meta.resolve('@rhwp/core')));
  await init({ module_or_path });
  return Promise.all(
    demoForms.map(async (form) => {
      const directory = new URL(`../../docs/forms/${form.folder}/`, import.meta.url);
      const names = (await readdir(directory, { withFileTypes: true })).filter(
        (entry) =>
          entry.isFile() &&
          entry.name.endsWith('.hwp') &&
          (form.groupCode > 2 || entry.name.startsWith('기준-')),
      );
      const file = names[0];
      if (!file || names.length !== 1)
        throw new DemoError(`${form.folder}에서 기준 HWP 한 개를 찾을 수 없습니다.`);
      const filename = file.name;
      const blank = await readFile(new URL(encodeURIComponent(filename), directory));
      return { form, filename, blank };
    }),
  );
}

export function writeDemoDocument(form: DemoForm, blank: Uint8Array, text: string): Uint8Array {
  const document = new HwpDocument(blank);
  try {
    const [paragraph, control, cell] = form.cell;
    const length = document.getCellParagraphLength(0, paragraph, control, cell, 0);
    if (document.getTextInCell(0, paragraph, control, cell, 0, 0, length).trim() !== '') {
      throw new DemoError(`${form.folder}의 시연 칸이 비어 있지 않습니다.`);
    }
    const fieldName = `wccm_${demoFieldRef(form)}`;
    const inserted: unknown = JSON.parse(
      document.insertClickHereFieldInCell(
        0,
        paragraph,
        control,
        cell,
        0,
        0,
        false,
        '',
        '',
        fieldName,
        true,
      ),
    );
    const filled: unknown = JSON.parse(document.setFieldValueByName(fieldName, text));
    if (!changed(inserted) || !changed(filled) || document.pageCount() !== form.pageCount) {
      throw new DemoError(`${form.folder}의 시연 칸을 채울 수 없습니다.`);
    }
    return document.exportHwp();
  } finally {
    document.free();
  }
}

function changed(result: unknown): boolean {
  return typeof result === 'object' && result !== null && 'ok' in result && result.ok === true;
}
