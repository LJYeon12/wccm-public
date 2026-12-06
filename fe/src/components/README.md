# 디자인 시스템 부품

[부품과 화면 나누기](../../../docs/design/frontend/03-components-screens.md) 3절의 부품을 디자인 시스템 CSS(`../styles/ds/`) 이름만 붙이는 얇은 껍질로 만듭니다(FR-UI-01~04). 파일을 직접 가져오고, 모아서 다시 내보내는 파일은 두지 않습니다(FR-SY-09).

2026-11-12 ROOT8.1.3에서 공통 틀(8.1.4)이 쓰는 묶음만 만들었습니다. 나머지 부품(표, 탭, 단계, 비교 보기, 선택 목록 등)은 그 화면을 만들 때 더합니다.

| 파일                 | 부품                                                                                          | 디자인 시스템 이름                                                                             |
| -------------------- | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `Button.tsx`         | `Button` (`primary`, `secondary`, `ghost`, `quiet`, `danger`, `size="sm"`, `busy`, `blocked`) | `.btn .btn-*`                                                                                  |
| `DisabledReason.tsx` | `DisabledReason`                                                                              | `.btn-row .reason`                                                                             |
| `Dialog.tsx`         | `Dialog`                                                                                      | `.dialog-backdrop .dialog .dialog-head .dialog-kicker .dialog-body .dialog-foot .dialog-close` |
| `UnsavedDialog.tsx`  | `UnsavedDialog` (미저장 이동 창, 결과 확인 중 이동 창)                                        | `Dialog`                                                                                       |
| `Notice.tsx`         | `Notice` (`error`, `warning`, `info`, `success`, `neutral`)                                   | `.notice .notice-*`                                                                            |
| `Toast.tsx`          | `ToastProvider`, `useToast`                                                                   | `.toast-layer .toast`                                                                          |
| `ProgressText.tsx`   | `ProgressText`                                                                                | `.progress-text`                                                                               |
| `TopNav.tsx`         | `TopNav`                                                                                      | `.top-nav .top-nav-*`                                                                          |
| `BrandMark.tsx`      | `BrandMark`                                                                                   | `.brand-mark`                                                                                  |
| `Page.tsx`           | `Page`, `PageHeader`                                                                          | `.page .page-head`                                                                             |
| `TextInput.tsx`      | `Field`, `TextInput`, `PasswordInput`                                                         | `.field .field-* .input`                                                                       |
| `Highlight.tsx`      | `Highlight`                                                                                   | `.hit`                                                                                         |

시험은 `fe/test/components/`에 있습니다. 모양은 `fe/ds-sample/` 견본을 [디자인 시스템 견본](../../../docs/design/system/index.html)과 나란히 캡처해 비교합니다.
