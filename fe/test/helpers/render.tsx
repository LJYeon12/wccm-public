// 운영과 같은 공급자로 그립니다(react-testing "Provider Wrapping", FR-TE-05).
// 시험마다 새 QueryClient(자동 재시도 끔)와 메모리 라우터를 씁니다.
import { QueryClientProvider } from '@tanstack/react-query';
import { render, type RenderResult } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router';
import { createQueryClient } from '../../src/app/App';

export function renderWithProviders(
  ui: ReactElement,
  { path = '/' }: { path?: string } = {},
): RenderResult & { user: ReturnType<typeof userEvent.setup> } {
  const routes: RouteObject[] = [{ path: '*', element: ui }];
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const user = userEvent.setup();
  const result = render(
    <QueryClientProvider client={createQueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { ...result, user };
}
