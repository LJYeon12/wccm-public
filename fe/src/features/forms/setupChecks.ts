import type { CheckKind } from '../../api/formSetup';

export const setupCheckKinds = ['preview', 'hwp', 'pdf'] as const satisfies readonly CheckKind[];
export type SetupCheckKind = (typeof setupCheckKinds)[number];
export type SetupOutputKind = Exclude<SetupCheckKind, 'preview'>;
